use futures_util::StreamExt;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, RANGE};
use reqwest::{Client, Proxy};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::RwLock;

const MAX_CACHE_BYTES: u64 = 256 * 1024 * 1024; // 256 MB LRU disk cache
const MAX_SINGLE_FILE_BYTES: u64 = 80 * 1024 * 1024; // Skip caching >80 MB streams
const STREAM_TTL: Duration = Duration::from_secs(6 * 3600);
const MAX_REGISTERED_STREAMS: usize = 1024;
const COPY_BUF_SIZE: usize = 128 * 1024; // 128 KB chunks

#[derive(Debug, Clone, Deserialize)]
struct RegisterPayload {
    url: String,
    #[serde(default)]
    headers: HashMap<String, String>,
    #[serde(default)]
    cache_key: Option<String>,
    #[serde(default)]
    proxy_url: Option<String>,
    #[serde(default)]
    mime_type: Option<String>,
    #[serde(default)]
    extra_headers: HashMap<String, String>,
}

#[derive(Debug, Clone)]
struct RegisteredStream {
    url: String,
    headers: HashMap<String, String>,
    cache_hash: Option<String>,
    proxy_url: Option<String>,
    mime_type: String,
    extra_headers: HashMap<String, String>,
    created_at: Instant,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CacheMeta {
    mime_type: String,
    size: u64,
    #[serde(default)]
    last_access_unix: u64,
}

#[derive(Debug, Serialize)]
struct StatsResponse {
    hits: u64,
    misses: u64,
    warm_hits: u64,
    bytes_served: u64,
    bytes_cached: u64,
    files_count: usize,
    cache_size_bytes: u64,
    registered_streams: usize,
}

struct ProxyState {
    token: String,
    port: u16,
    engine_origin: String,
    cache_dir: PathBuf,
    streams: RwLock<HashMap<String, RegisteredStream>>,
    clients: RwLock<HashMap<String, Client>>,
    inflight_warm: RwLock<HashSet<String>>,
    hits: AtomicU64,
    misses: AtomicU64,
    warm_hits: AtomicU64,
    bytes_served: AtomicU64,
    bytes_cached: AtomicU64,
}

pub struct ProxyHandle {
    pub port: u16,
    pub token: String,
}

fn hex_encode(bytes: &[u8]) -> String {
    const LUT: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        s.push(LUT[(b >> 4) as usize] as char);
        s.push(LUT[(b & 0x0f) as usize] as char);
    }
    s
}

fn random_hex(n_bytes: usize) -> String {
    let mut buf = vec![0u8; n_bytes];
    let _ = getrandom::fill(&mut buf);
    hex_encode(&buf)
}

fn hash_key(key: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(key.as_bytes());
    let digest = hasher.finalize();
    hex_encode(&digest[..16])
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn ct_eq(a: &str, b: &str) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.bytes().zip(b.bytes()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn validate_upstream_url(raw: &str) -> bool {
    let u = raw.trim().to_ascii_lowercase();
    u.starts_with("https://") || u.starts_with("http://")
}

async fn get_http_client(state: &ProxyState, proxy_url: Option<&str>) -> Result<Client, String> {
    let key = proxy_url.unwrap_or("").trim().to_string();
    if let Some(c) = state.clients.read().await.get(&key) {
        return Ok(c.clone());
    }
    let mut builder = Client::builder()
        .connect_timeout(Duration::from_secs(12))
        .pool_max_idle_per_host(8)
        .pool_idle_timeout(Duration::from_secs(90))
        .redirect(reqwest::redirect::Policy::limited(10));
    if !key.is_empty() {
        let proxy = Proxy::all(&key).map_err(|e| format!("bad proxy: {e}"))?;
        builder = builder.proxy(proxy);
    }
    let client = builder.build().map_err(|e| format!("client build: {e}"))?;
    state.clients.write().await.insert(key, client.clone());
    Ok(client)
}

fn audio_path(dir: &Path, hash: &str) -> PathBuf {
    dir.join(format!("{hash}.audio"))
}

fn meta_path(dir: &Path, hash: &str) -> PathBuf {
    dir.join(format!("{hash}.meta"))
}

async fn read_cache_meta(dir: &Path, hash: &str) -> Option<(PathBuf, CacheMeta)> {
    let ap = audio_path(dir, hash);
    let mp = meta_path(dir, hash);
    let raw = tokio::fs::read_to_string(&mp).await.ok()?;
    let meta: CacheMeta = serde_json::from_str(&raw).ok()?;
    let fmeta = tokio::fs::metadata(&ap).await.ok()?;
    if fmeta.len() != meta.size || meta.size == 0 {
        return None;
    }
    Some((ap, meta))
}

async fn touch_cache_meta(dir: &Path, hash: &str, mut meta: CacheMeta) {
    meta.last_access_unix = unix_now();
    if let Ok(raw) = serde_json::to_string(&meta) {
        let _ = tokio::fs::write(meta_path(dir, hash), raw).await;
    }
}

async fn enforce_lru_limit(dir: &Path) {
    let Ok(mut rd) = tokio::fs::read_dir(dir).await else {
        return;
    };
    let mut entries: Vec<(String, u64, u64)> = Vec::new();
    let mut total: u64 = 0;
    while let Ok(Some(entry)) = rd.next_entry().await {
        let name = entry.file_name().to_string_lossy().to_string();
        if let Some(hash) = name.strip_suffix(".audio") {
            let Ok(fm) = entry.metadata().await else {
                continue;
            };
            let size = fm.len();
            let ts = match tokio::fs::read_to_string(meta_path(dir, hash)).await {
                Ok(raw) => serde_json::from_str::<CacheMeta>(&raw)
                    .map(|m| m.last_access_unix)
                    .unwrap_or(0),
                Err(_) => fm
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0),
            };
            total += size;
            entries.push((hash.to_string(), size, ts));
        }
    }
    if total <= MAX_CACHE_BYTES {
        return;
    }
    entries.sort_by_key(|e| e.2);
    for (hash, size, _) in entries {
        if total <= MAX_CACHE_BYTES {
            break;
        }
        let _ = tokio::fs::remove_file(audio_path(dir, &hash)).await;
        let _ = tokio::fs::remove_file(meta_path(dir, &hash)).await;
        total = total.saturating_sub(size);
    }
}

async fn cache_stats(dir: &Path) -> (usize, u64) {
    let Ok(mut rd) = tokio::fs::read_dir(dir).await else {
        return (0, 0);
    };
    let mut count = 0usize;
    let mut total = 0u64;
    while let Ok(Some(entry)) = rd.next_entry().await {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.ends_with(".audio") {
            if let Ok(fm) = entry.metadata().await {
                count += 1;
                total += fm.len();
            }
        }
    }
    (count, total)
}

async fn clear_cache_dir(dir: &Path) -> (usize, u64) {
    let Ok(mut rd) = tokio::fs::read_dir(dir).await else {
        return (0, 0);
    };
    let mut removed = 0usize;
    let mut freed = 0u64;
    while let Ok(Some(entry)) = rd.next_entry().await {
        let p = entry.path();
        if let Ok(fm) = entry.metadata().await {
            if fm.is_file() {
                let sz = fm.len();
                if tokio::fs::remove_file(&p).await.is_ok() {
                    removed += 1;
                    freed += sz;
                }
            }
        }
    }
    (removed, freed)
}

fn parse_range_header(raw: &str, total: u64) -> Option<(u64, u64)> {
    let s = raw.trim().strip_prefix("bytes=")?;
    let (start_s, end_s) = s.split_once('-')?;
    if start_s.is_empty() {
        let suffix = end_s.parse::<u64>().ok()?;
        if suffix == 0 || total == 0 {
            return None;
        }
        let start = total.saturating_sub(suffix);
        return Some((start, total - 1));
    }
    let start = start_s.parse::<u64>().ok()?;
    if start >= total {
        return None;
    }
    let end = if end_s.is_empty() {
        total - 1
    } else {
        end_s.parse::<u64>().ok()?.min(total - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

async fn read_http_request(
    stream: &mut TcpStream,
) -> Result<(String, String, HashMap<String, String>, Vec<u8>), String> {
    let mut buf = Vec::with_capacity(4096);
    let mut tmp = [0u8; 4096];
    let header_end;
    loop {
        let n = stream.read(&mut tmp).await.map_err(|e| e.to_string())?;
        if n == 0 {
            return Err("eof".into());
        }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            header_end = pos;
            break;
        }
        if buf.len() > 64 * 1024 {
            return Err("headers too large".into());
        }
    }

    let header_str = String::from_utf8_lossy(&buf[..header_end]);
    let mut lines = header_str.split("\r\n");
    let req_line = lines.next().ok_or("empty request")?;
    let mut parts = req_line.split_whitespace();
    let method = parts.next().ok_or("no method")?.to_string();
    let path = parts.next().ok_or("no path")?.to_string();

    let mut headers = HashMap::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    let content_len = headers
        .get("content-length")
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or(0)
        .min(1024 * 1024);
    let mut body = buf[(header_end + 4)..].to_vec();
    while body.len() < content_len {
        let n = stream.read(&mut tmp).await.map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&tmp[..n]);
    }
    body.truncate(content_len);
    Ok((method, path, headers, body))
}

async fn write_simple_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &[u8],
    extra: &[(String, String)],
) {
    let mut resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n",
        body.len()
    );
    for (k, v) in extra {
        resp.push_str(k);
        resp.push_str(": ");
        resp.push_str(v);
        resp.push_str("\r\n");
    }
    resp.push_str("\r\n");
    let _ = stream.write_all(resp.as_bytes()).await;
    if !body.is_empty() {
        let _ = stream.write_all(body).await;
    }
}

fn cors_headers(state: &ProxyState) -> Vec<(String, String)> {
    vec![
        ("Access-Control-Allow-Origin".into(), state.engine_origin.clone()),
        ("Access-Control-Allow-Methods".into(), "GET, HEAD, OPTIONS".into()),
        ("Access-Control-Allow-Headers".into(), "Range, Content-Type".into()),
        (
            "Access-Control-Expose-Headers".into(),
            "Content-Length, Content-Range, Accept-Ranges, X-Unison-Cache, X-Unison-Preview, X-Unison-Bitrate, X-Unison-Matched-From, X-Unison-Matched-Via".into(),
        ),
        ("Vary".into(), "Origin".into()),
    ]
}

async fn register_stream(state: &ProxyState, payload: RegisterPayload) -> Result<String, String> {
    if !validate_upstream_url(&payload.url) {
        return Err("invalid upstream url".into());
    }
    let id = random_hex(12);
    let cache_hash = payload.cache_key.as_deref().filter(|s| !s.is_empty()).map(hash_key);
    let mime_type = payload
        .mime_type
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "audio/mpeg".into());
    let entry = RegisteredStream {
        url: payload.url,
        headers: payload.headers,
        cache_hash,
        proxy_url: payload.proxy_url.filter(|s| !s.trim().is_empty()),
        mime_type,
        extra_headers: payload.extra_headers,
        created_at: Instant::now(),
    };

    let mut map = state.streams.write().await;
    if map.len() >= MAX_REGISTERED_STREAMS {
        let now = Instant::now();
        map.retain(|_, v| now.duration_since(v.created_at) < STREAM_TTL);
        if map.len() >= MAX_REGISTERED_STREAMS {
            if let Some(oldest_key) = map
                .iter()
                .min_by_key(|(_, v)| v.created_at)
                .map(|(k, _)| k.clone())
            {
                map.remove(&oldest_key);
            }
        }
    }
    map.insert(id.clone(), entry);
    Ok(id)
}

async fn warm_cache_task(state: Arc<ProxyState>, entry: RegisteredStream) {
    let Some(hash) = entry.cache_hash.clone() else {
        return;
    };
    if read_cache_meta(&state.cache_dir, &hash).await.is_some() {
        return;
    }
    {
        let mut inf = state.inflight_warm.write().await;
        if !inf.insert(hash.clone()) {
            return;
        }
    }
    let result = download_to_cache(&state, &entry, &hash).await;
    if result.is_ok() {
        state.warm_hits.fetch_add(1, Ordering::Relaxed);
    }
    state.inflight_warm.write().await.remove(&hash);
}

async fn download_to_cache(
    state: &ProxyState,
    entry: &RegisteredStream,
    hash: &str,
) -> Result<(), String> {
    let client = get_http_client(state, entry.proxy_url.as_deref()).await?;
    let mut req = client.get(&entry.url);
    let mut hm = HeaderMap::new();
    for (k, v) in &entry.headers {
        let kl = k.to_ascii_lowercase();
        if kl == "host" || kl == "content-length" || kl == "accept-encoding" || kl == "range" {
            continue;
        }
        if let (Ok(hn), Ok(hv)) = (HeaderName::from_bytes(k.as_bytes()), HeaderValue::from_str(v)) {
            hm.insert(hn, hv);
        }
    }
    req = req.headers(hm);
    let resp = req.send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("http {}", resp.status().as_u16()));
    }
    if let Some(cl) = resp.content_length() {
        if cl > MAX_SINGLE_FILE_BYTES {
            return Err("too large".into());
        }
    }
    let mime = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or(&entry.mime_type)
        .to_string();

    let tmp_path = state.cache_dir.join(format!("{hash}.{}.tmp", random_hex(4)));
    let mut file = tokio::fs::File::create(&tmp_path)
        .await
        .map_err(|e| e.to_string())?;
    let mut written: u64 = 0;
    let mut body = resp.bytes_stream();
    while let Some(chunk) = body.next().await {
        let data = match chunk {
            Ok(d) => d,
            Err(e) => {
                drop(file);
                let _ = tokio::fs::remove_file(&tmp_path).await;
                return Err(e.to_string());
            }
        };
        written += data.len() as u64;
        if written > MAX_SINGLE_FILE_BYTES {
            drop(file);
            let _ = tokio::fs::remove_file(&tmp_path).await;
            return Err("exceeded cap".into());
        }
        if let Err(e) = file.write_all(&data).await {
            drop(file);
            let _ = tokio::fs::remove_file(&tmp_path).await;
            return Err(e.to_string());
        }
    }
    let _ = file.flush().await;
    drop(file);
    if written == 0 {
        let _ = tokio::fs::remove_file(&tmp_path).await;
        return Err("empty".into());
    }

    let final_audio = audio_path(&state.cache_dir, hash);
    let _ = tokio::fs::rename(&tmp_path, &final_audio).await;
    let meta = CacheMeta {
        mime_type: mime,
        size: written,
        last_access_unix: unix_now(),
    };
    if let Ok(raw) = serde_json::to_string(&meta) {
        let _ = tokio::fs::write(meta_path(&state.cache_dir, hash), raw).await;
    }
    state.bytes_cached.fetch_add(written, Ordering::Relaxed);
    enforce_lru_limit(&state.cache_dir).await;
    Ok(())
}

async fn serve_from_cache(
    stream: &mut TcpStream,
    state: &ProxyState,
    entry: &RegisteredStream,
    hash: &str,
    path: PathBuf,
    meta: CacheMeta,
    range_hdr: Option<&str>,
    is_head: bool,
) -> Result<(), String> {
    let total = meta.size;
    let mut headers = cors_headers(state);
    headers.push(("Accept-Ranges".into(), "bytes".into()));
    headers.push(("X-Unison-Cache".into(), "HIT".into()));
    for (k, v) in &entry.extra_headers {
        headers.push((k.clone(), v.clone()));
    }

    let (status, start, end) = if let Some(rh) = range_hdr {
        match parse_range_header(rh, total) {
            Some((s, e)) => {
                headers.push(("Content-Range".into(), format!("bytes {s}-{e}/{total}")));
                ("206 Partial Content", s, e)
            }
            None => {
                headers.push(("Content-Range".into(), format!("bytes */{total}")));
                write_simple_response(stream, "416 Range Not Satisfiable", "text/plain", b"", &headers).await;
                return Ok(());
            }
        }
    } else {
        ("200 OK", 0, total - 1)
    };

    let len = end - start + 1;
    let mut head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {}\r\nContent-Length: {len}\r\nConnection: close\r\n",
        meta.mime_type
    );
    for (k, v) in &headers {
        head.push_str(k);
        head.push_str(": ");
        head.push_str(v);
        head.push_str("\r\n");
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes()).await.map_err(|e| e.to_string())?;

    if !is_head {
        let mut file = tokio::fs::File::open(&path).await.map_err(|e| e.to_string())?;
        file.seek(std::io::SeekFrom::Start(start))
            .await
            .map_err(|e| e.to_string())?;
        let mut remaining = len;
        let mut buf = vec![0u8; COPY_BUF_SIZE];
        while remaining > 0 {
            let to_read = (remaining as usize).min(buf.len());
            let n = file.read(&mut buf[..to_read]).await.map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            stream.write_all(&buf[..n]).await.map_err(|e| e.to_string())?;
            remaining -= n as u64;
        }
        state.bytes_served.fetch_add(len - remaining, Ordering::Relaxed);
    }

    state.hits.fetch_add(1, Ordering::Relaxed);
    touch_cache_meta(&state.cache_dir, hash, meta).await;
    Ok(())
}

async fn handle_stream_request(
    stream: &mut TcpStream,
    state: Arc<ProxyState>,
    id: &str,
    req_headers: &HashMap<String, String>,
    is_head: bool,
) {
    let entry = {
        let map = state.streams.read().await;
        map.get(id).cloned()
    };
    let Some(entry) = entry else {
        write_simple_response(stream, "404 Not Found", "text/plain", b"stream expired", &cors_headers(&state)).await;
        return;
    };

    let range_hdr = req_headers.get("range").map(|s| s.as_str());

    // Fast path: serve instantaneously from local LRU disk cache
    if let Some(hash) = entry.cache_hash.as_deref() {
        if let Some((ap, meta)) = read_cache_meta(&state.cache_dir, hash).await {
            let _ = serve_from_cache(stream, &state, &entry, hash, ap, meta, range_hdr, is_head).await;
            return;
        }
    }

    state.misses.fetch_add(1, Ordering::Relaxed);
    let client = match get_http_client(&state, entry.proxy_url.as_deref()).await {
        Ok(c) => c,
        Err(_) => {
            write_simple_response(stream, "502 Bad Gateway", "text/plain", b"proxy client error", &cors_headers(&state)).await;
            return;
        }
    };

    let mut req = if is_head {
        client.head(&entry.url)
    } else {
        client.get(&entry.url)
    };
    let mut hm = HeaderMap::new();
    for (k, v) in &entry.headers {
        let kl = k.to_ascii_lowercase();
        if kl == "host" || kl == "content-length" || kl == "accept-encoding" {
            continue;
        }
        if let (Ok(hn), Ok(hv)) = (HeaderName::from_bytes(k.as_bytes()), HeaderValue::from_str(v)) {
            hm.insert(hn, hv);
        }
    }
    if let Some(rh) = range_hdr {
        if let Ok(hv) = HeaderValue::from_str(rh) {
            hm.insert(RANGE, hv);
        }
    }
    req = req.headers(hm);

    let resp = match req.send().await {
        Ok(r) => r,
        Err(_) => {
            write_simple_response(stream, "502 Bad Gateway", "text/plain", b"upstream error", &cors_headers(&state)).await;
            return;
        }
    };

    let code = resp.status().as_u16();
    if code >= 400 {
        let st = format!("{code} {}", resp.status().canonical_reason().unwrap_or("Error"));
        write_simple_response(stream, &st, "text/plain", b"", &cors_headers(&state)).await;
        return;
    }

    let status_line = format!("{code} {}", resp.status().canonical_reason().unwrap_or("OK"));
    let content_type = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or(&entry.mime_type)
        .to_string();
    let content_length = resp.content_length();
    let content_range = resp
        .headers()
        .get("content-range")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    let can_cache = !is_head
        && range_hdr.is_none()
        && code == 200
        && entry.cache_hash.is_some()
        && content_length.map(|l| l <= MAX_SINGLE_FILE_BYTES).unwrap_or(true);

    let mut head = format!(
        "HTTP/1.1 {status_line}\r\nContent-Type: {content_type}\r\nAccept-Ranges: bytes\r\nX-Unison-Cache: MISS\r\nConnection: close\r\n"
    );
    if let Some(cl) = content_length {
        head.push_str(&format!("Content-Length: {cl}\r\n"));
    }
    if let Some(cr) = content_range {
        head.push_str(&format!("Content-Range: {cr}\r\n"));
    }
    for (k, v) in cors_headers(&state) {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    for (k, v) in &entry.extra_headers {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    head.push_str("\r\n");
    if stream.write_all(head.as_bytes()).await.is_err() {
        return;
    }
    if is_head {
        return;
    }

    let cache_setup = if can_cache {
        let hash = entry.cache_hash.clone().unwrap();
        let tmp_path = state.cache_dir.join(format!("{hash}.{}.tmp", random_hex(4)));
        tokio::fs::File::create(&tmp_path).await.ok().map(|f| (hash, tmp_path, f))
    } else {
        None
    };

    let mut cache_file = cache_setup;
    let mut written: u64 = 0;
    let mut complete = true;
    let mut body = resp.bytes_stream();
    while let Some(chunk) = body.next().await {
        let data = match chunk {
            Ok(d) => d,
            Err(_) => {
                complete = false;
                break;
            }
        };
        if stream.write_all(&data).await.is_err() {
            complete = false;
            break;
        }
        written += data.len() as u64;
        if let Some((_, _, ref mut f)) = cache_file {
            if written <= MAX_SINGLE_FILE_BYTES {
                if f.write_all(&data).await.is_err() {
                    complete = false;
                }
            } else {
                complete = false;
            }
        }
    }
    state.bytes_served.fetch_add(written, Ordering::Relaxed);

    if let Some((hash, tmp_path, mut f)) = cache_file {
        let expected_ok = content_length.map(|l| l == written).unwrap_or(true);
        if complete && written > 0 && expected_ok {
            let _ = f.flush().await;
            drop(f);
            let final_audio = audio_path(&state.cache_dir, &hash);
            if tokio::fs::rename(&tmp_path, &final_audio).await.is_ok() {
                let meta = CacheMeta {
                    mime_type: content_type,
                    size: written,
                    last_access_unix: unix_now(),
                };
                if let Ok(raw) = serde_json::to_string(&meta) {
                    let _ = tokio::fs::write(meta_path(&state.cache_dir, &hash), raw).await;
                }
                state.bytes_cached.fetch_add(written, Ordering::Relaxed);
                let dir_clone = state.cache_dir.clone();
                tokio::spawn(async move {
                    enforce_lru_limit(&dir_clone).await;
                });
            }
        } else {
            drop(f);
            let _ = tokio::fs::remove_file(&tmp_path).await;
        }
    }
}

async fn handle_conn(mut stream: TcpStream, state: Arc<ProxyState>) {
    let Ok((method, raw_path, headers, body)) = read_http_request(&mut stream).await else {
        return;
    };
    let path = raw_path.split('?').next().unwrap_or(&raw_path);

    if method == "OPTIONS" {
        write_simple_response(&mut stream, "204 No Content", "text/plain", b"", &cors_headers(&state)).await;
        return;
    }

    if let Some(id) = path.strip_prefix("/s/") {
        if method == "GET" || method == "HEAD" {
            handle_stream_request(&mut stream, state, id, &headers, method == "HEAD").await;
            return;
        }
    }

    // Internal endpoints require the random per-launch token
    if path.starts_with("/internal/") {
        let provided = headers
            .get("x-unison-proxy-token")
            .map(|s| s.as_str())
            .unwrap_or("");
        if !ct_eq(provided, &state.token) {
            write_simple_response(&mut stream, "403 Forbidden", "application/json", br#"{"error":"forbidden"}"#, &[]).await;
            return;
        }

        if path == "/internal/register" && method == "POST" {
            match serde_json::from_slice::<RegisterPayload>(&body) {
                Ok(payload) => match register_stream(&state, payload).await {
                    Ok(id) => {
                        let resp = serde_json::json!({
                            "id": id,
                            "stream_url": format!("http://127.0.0.1:{}/s/{id}", state.port),
                        });
                        write_simple_response(&mut stream, "200 OK", "application/json", resp.to_string().as_bytes(), &[]).await;
                    }
                    Err(e) => {
                        let resp = serde_json::json!({ "error": e });
                        write_simple_response(&mut stream, "400 Bad Request", "application/json", resp.to_string().as_bytes(), &[]).await;
                    }
                },
                Err(_) => {
                    write_simple_response(&mut stream, "400 Bad Request", "application/json", br#"{"error":"invalid json"}"#, &[]).await;
                }
            }
            return;
        }

        if path == "/internal/warm" && method == "POST" {
            if let Ok(payload) = serde_json::from_slice::<RegisterPayload>(&body) {
                if let Ok(id) = register_stream(&state, payload).await {
                    if let Some(entry) = state.streams.read().await.get(&id).cloned() {
                        let st = state.clone();
                        tokio::spawn(async move {
                            warm_cache_task(st, entry).await;
                        });
                    }
                    let resp = serde_json::json!({ "ok": true, "id": id });
                    write_simple_response(&mut stream, "200 OK", "application/json", resp.to_string().as_bytes(), &[]).await;
                    return;
                }
            }
            write_simple_response(&mut stream, "400 Bad Request", "application/json", br#"{"ok":false}"#, &[]).await;
            return;
        }

        if path == "/internal/cache" && method == "DELETE" {
            let (removed, freed) = clear_cache_dir(&state.cache_dir).await;
            let resp = serde_json::json!({ "ok": true, "removed_files": removed, "freed_bytes": freed });
            write_simple_response(&mut stream, "200 OK", "application/json", resp.to_string().as_bytes(), &[]).await;
            return;
        }

        if path == "/internal/stats" && method == "GET" {
            let (files_count, cache_size_bytes) = cache_stats(&state.cache_dir).await;
            let resp = StatsResponse {
                hits: state.hits.load(Ordering::Relaxed),
                misses: state.misses.load(Ordering::Relaxed),
                warm_hits: state.warm_hits.load(Ordering::Relaxed),
                bytes_served: state.bytes_served.load(Ordering::Relaxed),
                bytes_cached: state.bytes_cached.load(Ordering::Relaxed),
                files_count,
                cache_size_bytes,
                registered_streams: state.streams.read().await.len(),
            };
            let json = serde_json::to_string(&resp).unwrap_or_else(|_| "{}".into());
            write_simple_response(&mut stream, "200 OK", "application/json", json.as_bytes(), &[]).await;
            return;
        }
    }

    write_simple_response(&mut stream, "404 Not Found", "text/plain", b"not found", &[]).await;
}

pub fn start(state_dir: PathBuf, engine_port: u16) -> Option<ProxyHandle> {
    let cache_dir = state_dir.join("audio_cache");
    let _ = std::fs::create_dir_all(&cache_dir);
    let token = random_hex(24);
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).ok()?;
    let port = listener.local_addr().ok()?.port();
    listener.set_nonblocking(true).ok()?;

    let state = Arc::new(ProxyState {
        token: token.clone(),
        port,
        engine_origin: format!("http://127.0.0.1:{engine_port}"),
        cache_dir,
        streams: RwLock::new(HashMap::new()),
        clients: RwLock::new(HashMap::new()),
        inflight_warm: RwLock::new(HashSet::new()),
        hits: AtomicU64::new(0),
        misses: AtomicU64::new(0),
        warm_hits: AtomicU64::new(0),
        bytes_served: AtomicU64::new(0),
        bytes_cached: AtomicU64::new(0),
    });

    std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build();
        let Ok(rt) = rt else {
            return;
        };
        rt.block_on(async move {
            let Ok(tokio_listener) = TcpListener::from_std(listener) else {
                return;
            };
            loop {
                let Ok((stream, _)) = tokio_listener.accept().await else {
                    continue;
                };
                let st = state.clone();
                tokio::spawn(async move {
                    handle_conn(stream, st).await;
                });
            }
        });
    });

    Some(ProxyHandle { port, token })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn range_header_cases() {
        assert_eq!(parse_range_header("bytes=0-99", 1000), Some((0, 99)));
        assert_eq!(parse_range_header("bytes=500-", 1000), Some((500, 999)));
        assert_eq!(parse_range_header("bytes=-100", 1000), Some((900, 999)));
        assert_eq!(parse_range_header("bytes=0-5000", 1000), Some((0, 999)));
        assert_eq!(parse_range_header("bytes=1000-1001", 1000), None);
        assert_eq!(parse_range_header("bytes=500-400", 1000), None);
    }

    #[test]
    fn token_and_url_validation() {
        assert!(ct_eq("abc123", "abc123"));
        assert!(!ct_eq("abc123", "abc124"));
        assert!(!ct_eq("abc", "abcd"));
        assert!(validate_upstream_url("https://cdn.example.com/a.mp3"));
        assert!(validate_upstream_url("http://cdn.example.com/a.mp3"));
        assert!(!validate_upstream_url("file:///etc/passwd"));
        assert!(!validate_upstream_url("javascript:alert(1)"));
    }
}

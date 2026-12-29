//! Native Windows named-pipe Discord Rich Presence client.
//! Speaks Discord IPC v1 directly over all active `\\.\pipe\discord-ipc-0..9` pipes
//! with crisp album artwork, corner Unison icon badge, Russian platform labels,
//! clickable track/app buttons, and millisecond progress bar timestamps.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs::OpenOptions;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::mpsc::{self, Receiver, Sender};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const DEFAULT_CLIENT_ID: &str = "1587137287060324444";
const UNISON_ICON_URL: &str =
    "https://cdn.discordapp.com/app-icons/1587137287060324444/1cf85b1196abb5a4d17bb7f399b09343.png";
const UNISON_REPO_URL: &str = "https://github.com/trytof1y/unison";

fn log_line(_path: &PathBuf, _msg: &str) {}

fn provider_label(provider: &str) -> &'static str {
    let en = crate::is_en();
    match provider {
        "yandex" => if en { "Yandex Music" } else { "Яндекс Музыка" },
        "spotify" => "Spotify",
        "youtube" => "YouTube",
        "soundcloud" => "SoundCloud",
        "vk" => if en { "VK Music" } else { "VK Музыка" },
        _ => "Unison",
    }
}

fn clamp_discord_str(input: &str, fallback: &str) -> String {
    let trimmed = input.trim();
    let s = if trimmed.is_empty() { fallback } else { trimmed };
    let mut out: String = s.chars().take(120).collect();
    if out.chars().count() < 2 {
        out.push(' ');
    }
    out
}

#[derive(Debug, Clone)]
pub enum RpcCommand {
    Update {
        enabled: bool,
        title: String,
        artist: String,
        album: String,
        artwork_url: Option<String>,
        external_url: Option<String>,
        provider: String,
        is_playing: bool,
        position_ms: u64,
        duration_ms: u64,
    },
    Clear,
    Shutdown,
}

#[derive(Clone)]
pub struct DiscordRpcHandle {
    tx: Sender<RpcCommand>,
}

impl DiscordRpcHandle {
    pub fn spawn(log_path: PathBuf) -> Self {
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || run_loop(rx, log_path));
        Self { tx }
    }

    pub fn send(&self, cmd: RpcCommand) {
        let _ = self.tx.send(cmd);
    }
}

#[cfg(windows)]
fn open_pipe_idx(idx: u8) -> Result<std::fs::File, std::io::Error> {
    let path = format!(r"\\.\pipe\discord-ipc-{idx}");
    OpenOptions::new().read(true).write(true).open(&path)
}

#[cfg(not(windows))]
fn open_pipe_idx(_idx: u8) -> Result<std::fs::File, std::io::Error> {
    Err(std::io::Error::new(
        std::io::ErrorKind::Unsupported,
        "unsupported OS",
    ))
}

fn send_frame(pipe: &mut std::fs::File, opcode: u32, payload: &Value) -> std::io::Result<()> {
    let body = serde_json::to_vec(payload).unwrap_or_default();
    let mut header = [0u8; 8];
    header[0..4].copy_from_slice(&opcode.to_le_bytes());
    header[4..8].copy_from_slice(&(body.len() as u32).to_le_bytes());
    pipe.write_all(&header)?;
    pipe.write_all(&body)?;
    pipe.flush()?;
    Ok(())
}

fn read_frame(pipe: &mut std::fs::File) -> std::io::Result<String> {
    let mut header = [0u8; 8];
    pipe.read_exact(&mut header)?;
    let len = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
    if len > 0 && len < 65536 {
        let mut buf = vec![0u8; len];
        pipe.read_exact(&mut buf)?;
        Ok(String::from_utf8_lossy(&buf).into_owned())
    } else {
        Ok(String::new())
    }
}

#[allow(clippy::too_many_arguments)]
fn build_activity(
    title: &str,
    artist: &str,
    album: &str,
    artwork_url: Option<&str>,
    external_url: Option<&str>,
    provider: &str,
    is_playing: bool,
    position_ms: u64,
    duration_ms: u64,
) -> Value {
    let prov_name = provider_label(provider);
    let details = clamp_discord_str(title, "Unison");
    let en = crate::is_en();
    let state = if is_playing {
        clamp_discord_str(artist, prov_name)
    } else {
        let paused_word = if en { "Paused" } else { "На паузе" };
        let base = if artist.trim().is_empty() {
            paused_word.to_string()
        } else if en {
            format!("{} · paused", artist.trim())
        } else {
            format!("{} · на паузе", artist.trim())
        };
        clamp_discord_str(&base, paused_word)
    };

    let mut activity = json!({
        "type": 2, // Listening
        "details": details,
        "state": state,
        "status_display_type": 2, // Show details (track name) nicely in status list
    });

    if is_playing && duration_ms > 0 {
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64;
        let clamped_pos = position_ms.min(duration_ms) as i64;
        let start_ms = now_ms - clamped_pos;
        let end_ms = start_ms + duration_ms as i64;
        if end_ms > start_ms {
            activity["timestamps"] = json!({
                "start": start_ms,
                "end": end_ms,
            });
        }
    }

    let large_image = artwork_url
        .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
        .unwrap_or(UNISON_ICON_URL);

    let large_text = if !album.trim().is_empty() {
        clamp_discord_str(album, prov_name)
    } else {
        clamp_discord_str(&format!("Unison · {prov_name}"), "Unison")
    };

    let small_text = if is_playing {
        format!("Unison · {prov_name}")
    } else if en {
        format!("Paused · {prov_name}")
    } else {
        format!("Пауза · {prov_name}")
    };

    activity["assets"] = json!({
        "large_image": large_image,
        "large_text": large_text,
        "small_image": UNISON_ICON_URL,
        "small_text": small_text,
    });

    // Clickable link buttons (Discord allows up to 2 buttons)
    let mut buttons: Vec<Value> = Vec::new();
    if let Some(url) = external_url {
        if url.starts_with("http://") || url.starts_with("https://") {
            let label = match provider {
                "yandex" => if en { "Open in Yandex Music" } else { "Открыть в Яндекс Музыке" },
                "spotify" => if en { "Open in Spotify" } else { "Открыть в Spotify" },
                "youtube" => if en { "Open on YouTube" } else { "Открыть на YouTube" },
                "soundcloud" => if en { "Open in SoundCloud" } else { "Открыть в SoundCloud" },
                "vk" => if en { "Open in VK" } else { "Открыть в VK" },
                _ => if en { "Open track" } else { "Открыть трек" },
            };
            buttons.push(json!({ "label": label, "url": url }));
        }
    }
    buttons.push(json!({
        "label": if en { "Get Unison" } else { "Скачать Unison" },
        "url": UNISON_REPO_URL
    }));
    activity["buttons"] = Value::Array(buttons);

    activity
}

fn clear_all(pipes: &mut HashMap<u8, std::fs::File>) {
    let pid = std::process::id();
    let payload = json!({
        "cmd": "SET_ACTIVITY",
        "args": { "pid": pid, "activity": Value::Null },
        "nonce": "clear"
    });
    for (_, mut f) in pipes.drain() {
        let _ = send_frame(&mut f, 1, &payload);
    }
}

fn run_loop(rx: Receiver<RpcCommand>, log_path: PathBuf) {
    let mut pipes: HashMap<u8, std::fs::File> = HashMap::new();
    let mut nonce_seq: u64 = 1;
    let _ = std::fs::write(&log_path, "");
    log_line(&log_path, "discord_rpc worker started");

    while let Ok(cmd) = rx.recv() {
        match cmd {
            RpcCommand::Shutdown => {
                log_line(&log_path, "shutdown");
                clear_all(&mut pipes);
                break;
            }
            RpcCommand::Clear => {
                log_line(&log_path, "clear");
                clear_all(&mut pipes);
            }
            RpcCommand::Update {
                enabled,
                title,
                artist,
                album,
                artwork_url,
                external_url,
                provider,
                is_playing,
                position_ms,
                duration_ms,
            } => {
                if !enabled || title.trim().is_empty() {
                    log_line(&log_path, &format!("skip/clear enabled={enabled} title={title:?}"));
                    clear_all(&mut pipes);
                    continue;
                }

                for idx in 0u8..10 {
                    if pipes.contains_key(&idx) {
                        continue;
                    }
                    if let Ok(mut p) = open_pipe_idx(idx) {
                        let hs = json!({ "v": 1, "client_id": DEFAULT_CLIENT_ID });
                        match send_frame(&mut p, 0, &hs).and_then(|_| read_frame(&mut p)) {
                            Ok(resp) => {
                                let short: String = resp.chars().take(180).collect();
                                log_line(&log_path, &format!("pipe-{idx} handshake ok: {short}"));
                                pipes.insert(idx, p);
                            }
                            Err(e) => {
                                log_line(&log_path, &format!("pipe-{idx} handshake err: {e}"));
                            }
                        }
                    }
                }

                if pipes.is_empty() {
                    log_line(&log_path, "no discord pipes available");
                    thread::sleep(Duration::from_millis(40));
                    continue;
                }

                let act = build_activity(
                    &title,
                    &artist,
                    &album,
                    artwork_url.as_deref(),
                    external_url.as_deref(),
                    &provider,
                    is_playing,
                    position_ms,
                    duration_ms,
                );
                let mut dead: Vec<u8> = Vec::new();
                for (idx, p) in pipes.iter_mut() {
                    nonce_seq = nonce_seq.wrapping_add(1);
                    let req = json!({
                        "cmd": "SET_ACTIVITY",
                        "args": {
                            "pid": std::process::id(),
                            "activity": act,
                        },
                        "nonce": format!("unison-{nonce_seq}")
                    });
                    match send_frame(p, 1, &req).and_then(|_| read_frame(p)) {
                        Ok(resp) => {
                            let short: String = resp.chars().take(260).collect();
                            log_line(&log_path, &format!("pipe-{idx} SET_ACTIVITY ok (play={is_playing} title={title:?}): {short}"));
                        }
                        Err(e) => {
                            log_line(&log_path, &format!("pipe-{idx} SET_ACTIVITY err: {e}"));
                            dead.push(*idx);
                        }
                    }
                }
                for idx in dead {
                    pipes.remove(&idx);
                }
            }
        }
    }
}

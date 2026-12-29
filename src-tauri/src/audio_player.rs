use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::Serialize;
use std::collections::VecDeque;
use std::f32::consts::PI;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymphError;
use symphonia::core::formats::{FormatOptions, SeekMode, SeekTo};
use symphonia::core::io::{MediaSource, MediaSourceStream};
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use symphonia::core::units::Time;
use tauri::AppHandle;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const EQ_FREQUENCIES: [f32; 10] = [
    32.0, 64.0, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0,
];
const EQ_Q: f32 = 1.15;
const RING_SECONDS: usize = 3;
const INITIAL_BUFFER_BYTES: u64 = 96 * 1024;
const ANALYSER_LEN: usize = 1024;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize)]
pub struct AudioStateSnapshot {
    pub position_ms: u64,
    pub duration_ms: u64,
    pub playing: bool,
    pub buffering: bool,
    pub loaded: bool,
    pub ended: bool,
    pub error: Option<String>,
    pub generation: u64,
}

#[derive(Clone, Copy)]
struct BiquadCoeffs {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
}

impl BiquadCoeffs {
    const IDENTITY: Self = Self {
        b0: 1.0,
        b1: 0.0,
        b2: 0.0,
        a1: 0.0,
        a2: 0.0,
    };

    fn low_shelf(sample_rate: f32, freq: f32, gain_db: f32) -> Self {
        let f = freq.clamp(10.0, sample_rate * 0.45);
        let a = 10.0_f32.powf(gain_db / 40.0);
        let w0 = 2.0 * PI * f / sample_rate;
        let cos_w = w0.cos();
        let sin_w = w0.sin();
        let alpha = sin_w * 0.5 * 2.0_f32.sqrt();
        let two_sqrt_a_alpha = 2.0 * a.sqrt() * alpha;
        let a0 = (a + 1.0) + (a - 1.0) * cos_w + two_sqrt_a_alpha;
        Self {
            b0: (a * ((a + 1.0) - (a - 1.0) * cos_w + two_sqrt_a_alpha)) / a0,
            b1: (2.0 * a * ((a - 1.0) - (a + 1.0) * cos_w)) / a0,
            b2: (a * ((a + 1.0) - (a - 1.0) * cos_w - two_sqrt_a_alpha)) / a0,
            a1: (-2.0 * ((a - 1.0) + (a + 1.0) * cos_w)) / a0,
            a2: ((a + 1.0) + (a - 1.0) * cos_w - two_sqrt_a_alpha) / a0,
        }
    }

    fn high_shelf(sample_rate: f32, freq: f32, gain_db: f32) -> Self {
        let f = freq.clamp(10.0, sample_rate * 0.45);
        let a = 10.0_f32.powf(gain_db / 40.0);
        let w0 = 2.0 * PI * f / sample_rate;
        let cos_w = w0.cos();
        let sin_w = w0.sin();
        let alpha = sin_w * 0.5 * 2.0_f32.sqrt();
        let two_sqrt_a_alpha = 2.0 * a.sqrt() * alpha;
        let a0 = (a + 1.0) - (a - 1.0) * cos_w + two_sqrt_a_alpha;
        Self {
            b0: (a * ((a + 1.0) + (a - 1.0) * cos_w + two_sqrt_a_alpha)) / a0,
            b1: (-2.0 * a * ((a - 1.0) + (a + 1.0) * cos_w)) / a0,
            b2: (a * ((a + 1.0) + (a - 1.0) * cos_w - two_sqrt_a_alpha)) / a0,
            a1: (2.0 * ((a - 1.0) - (a + 1.0) * cos_w)) / a0,
            a2: ((a + 1.0) - (a - 1.0) * cos_w - two_sqrt_a_alpha) / a0,
        }
    }

    fn peaking(sample_rate: f32, freq: f32, q: f32, gain_db: f32) -> Self {
        let f = freq.clamp(10.0, sample_rate * 0.45);
        let a = 10.0_f32.powf(gain_db / 40.0);
        let w0 = 2.0 * PI * f / sample_rate;
        let cos_w = w0.cos();
        let alpha = w0.sin() / (2.0 * q);
        let a0 = 1.0 + alpha / a;
        Self {
            b0: (1.0 + alpha * a) / a0,
            b1: (-2.0 * cos_w) / a0,
            b2: (1.0 - alpha * a) / a0,
            a1: (-2.0 * cos_w) / a0,
            a2: (1.0 - alpha / a) / a0,
        }
    }
}

#[derive(Clone, Copy, Default)]
struct BiquadState {
    z1_l: f32,
    z2_l: f32,
    z1_r: f32,
    z2_r: f32,
}

impl BiquadState {
    #[inline(always)]
    fn process(&mut self, c: &BiquadCoeffs, l: f32, r: f32) -> (f32, f32) {
        let out_l = c.b0 * l + self.z1_l;
        self.z1_l = c.b1 * l - c.a1 * out_l + self.z2_l;
        self.z2_l = c.b2 * l - c.a2 * out_l;

        let out_r = c.b0 * r + self.z1_r;
        self.z1_r = c.b1 * r - c.a1 * out_r + self.z2_r;
        self.z2_r = c.b2 * r - c.a2 * out_r;
        (out_l, out_r)
    }

    fn reset(&mut self) {
        *self = Self::default();
    }
}

struct DspState {
    sample_rate: f32,
    eq_enabled: bool,
    gains: [f32; 10],
    coeffs: [BiquadCoeffs; 10],
    active_band: [bool; 10],
    states: [BiquadState; 10],
    preamp_lin: f32,
    balance: f32,
    volume: f32,
    smoothed_vol: f32,
    fade_target: f32,
    smoothed_fade: f32,
    normalize: bool,
    comp_env: f32,
}

impl DspState {
    fn new(sample_rate: f32) -> Self {
        Self {
            sample_rate,
            eq_enabled: true,
            gains: [0.0; 10],
            coeffs: [BiquadCoeffs::IDENTITY; 10],
            active_band: [false; 10],
            states: [BiquadState::default(); 10],
            preamp_lin: 1.0,
            balance: 0.0,
            volume: 0.8,
            smoothed_vol: 0.8,
            fade_target: 1.0,
            smoothed_fade: 1.0,
            normalize: false,
            comp_env: 0.0,
        }
    }

    fn set_eq(&mut self, enabled: bool, gains: &[f32], preamp_db: f32, balance: f32) {
        self.eq_enabled = enabled;
        self.preamp_lin = if enabled {
            10.0_f32.powf(preamp_db.clamp(-18.0, 18.0) / 20.0)
        } else {
            1.0
        };
        self.balance = balance.clamp(-1.0, 1.0);
        for i in 0..10 {
            let g = gains.get(i).copied().unwrap_or(0.0).clamp(-12.0, 12.0);
            self.gains[i] = g;
            let active = enabled && g.abs() >= 0.01;
            self.active_band[i] = active;
            if active {
                self.coeffs[i] = if i == 0 {
                    BiquadCoeffs::low_shelf(self.sample_rate, EQ_FREQUENCIES[i], g)
                } else if i == 9 {
                    BiquadCoeffs::high_shelf(self.sample_rate, EQ_FREQUENCIES[i], g)
                } else {
                    BiquadCoeffs::peaking(self.sample_rate, EQ_FREQUENCIES[i], EQ_Q, g)
                };
            } else {
                self.coeffs[i] = BiquadCoeffs::IDENTITY;
                self.states[i].reset();
            }
        }
    }

    fn reset_filters(&mut self) {
        for s in &mut self.states {
            s.reset();
        }
        self.comp_env = 0.0;
    }

    #[inline(always)]
    fn process_stereo(&mut self, mut l: f32, mut r: f32) -> (f32, f32) {
        // Preamp + 10-band EQ (zero cost bypass per flat band)
        if self.eq_enabled {
            l *= self.preamp_lin;
            r *= self.preamp_lin;
            for i in 0..10 {
                if self.active_band[i] {
                    let (nl, nr) = self.states[i].process(&self.coeffs[i], l, r);
                    l = nl;
                    r = nr;
                }
            }
        }

        // Equal-power stereo balance
        if self.balance.abs() > 0.001 {
            let pan = (self.balance + 1.0) * 0.5;
            let angle = pan * (PI * 0.5);
            l *= angle.cos() * 1.414_213_5;
            r *= angle.sin() * 1.414_213_5;
        }

        // Soft envelope compressor (completely skipped when normalize == false)
        if self.normalize {
            let peak = l.abs().max(r.abs());
            let coeff = if peak > self.comp_env { 0.004 } else { 0.00025 };
            self.comp_env += (peak - self.comp_env) * coeff;
            let thresh = 0.125_892_5; // -18 dB
            let mut comp_gain = 1.25_f32;
            if self.comp_env > thresh {
                let over = self.comp_env / thresh;
                let reduced = over.powf(1.0 / 4.5 - 1.0);
                comp_gain *= reduced;
            }
            l *= comp_gain;
            r *= comp_gain;
        }

        // Smooth volume & fade to avoid zipper noise
        self.smoothed_vol += (self.volume - self.smoothed_vol) * 0.005;
        self.smoothed_fade += (self.fade_target - self.smoothed_fade) * 0.004;
        let master = self.smoothed_vol * self.smoothed_fade;
        ((l * master).clamp(-1.0, 1.0), (r * master).clamp(-1.0, 1.0))
    }
}

struct AnalyserBuf {
    ring: [f32; ANALYSER_LEN],
    write_pos: usize,
}

impl Default for AnalyserBuf {
    fn default() -> Self {
        Self {
            ring: [0.0; ANALYSER_LEN],
            write_pos: 0,
        }
    }
}

struct SharedAudio {
    app: Mutex<Option<AppHandle>>,
    ring: Mutex<VecDeque<f32>>,
    dsp: Mutex<DspState>,
    analyser: Mutex<AnalyserBuf>,
    error: Mutex<Option<String>>,
    generation: AtomicU64,
    playing: AtomicBool,
    buffering: AtomicBool,
    loaded: AtomicBool,
    ended: AtomicBool,
    decoder_eof: AtomicBool,
    analyser_active: AtomicBool,
    duration_ms: AtomicU64,
    played_frames: AtomicU64,
    seek_target_ms: AtomicI64,
    out_sample_rate: AtomicU32,
}

impl SharedAudio {
    fn new(out_sr: u32) -> Self {
        Self {
            app: Mutex::new(None),
            ring: Mutex::new(VecDeque::with_capacity(out_sr as usize * 2 * RING_SECONDS)),
            dsp: Mutex::new(DspState::new(out_sr as f32)),
            analyser: Mutex::new(AnalyserBuf::default()),
            error: Mutex::new(None),
            generation: AtomicU64::new(0),
            playing: AtomicBool::new(false),
            buffering: AtomicBool::new(false),
            loaded: AtomicBool::new(false),
            ended: AtomicBool::new(false),
            decoder_eof: AtomicBool::new(false),
            analyser_active: AtomicBool::new(false),
            duration_ms: AtomicU64::new(0),
            played_frames: AtomicU64::new(0),
            seek_target_ms: AtomicI64::new(-1),
            out_sample_rate: AtomicU32::new(out_sr),
        }
    }

    fn snapshot(&self) -> AudioStateSnapshot {
        let sr = self.out_sample_rate.load(Ordering::Relaxed).max(1) as u64;
        let frames = self.played_frames.load(Ordering::Relaxed);
        let pos_ms = frames.saturating_mul(1000) / sr;
        let dur_ms = self.duration_ms.load(Ordering::Relaxed);
        AudioStateSnapshot {
            position_ms: if dur_ms > 0 { pos_ms.min(dur_ms) } else { pos_ms },
            duration_ms: dur_ms,
            playing: self.playing.load(Ordering::Relaxed),
            buffering: self.buffering.load(Ordering::Relaxed),
            loaded: self.loaded.load(Ordering::Relaxed),
            ended: self.ended.load(Ordering::Relaxed),
            error: self.error.lock().ok().and_then(|g| g.clone()),
            generation: self.generation.load(Ordering::Relaxed),
        }
    }

    fn emit_state(&self) {
        let app_opt = self.app.lock().ok().and_then(|g| g.clone());
        if let Some(app) = app_opt {
            let snap = self.snapshot();
            let _ = tauri::Emitter::emit(&app, "unison-audio-state", snap);
        }
    }

    fn clear_ring(&self) {
        if let Ok(mut q) = self.ring.lock() {
            q.clear();
        }
        if let Ok(mut d) = self.dsp.lock() {
            d.reset_filters();
        }
    }
}

static SHARED: OnceLock<Arc<SharedAudio>> = OnceLock::new();
static OUTPUT_STARTED: OnceLock<()> = OnceLock::new();

fn temp_audio_dir() -> PathBuf {
    let dir = std::env::temp_dir().join("unison_native_audio");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn cleanup_old_temp_files(keep_gen: u64) {
    let dir = temp_audio_dir();
    let keep_name = format!("stream_{keep_gen}.tmp");
    if let Ok(entries) = fs::read_dir(&dir) {
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if name != keep_name && name.starts_with("stream_") && name.ends_with(".tmp") {
                let _ = fs::remove_file(e.path());
            }
        }
    }
}

fn find_ffmpeg() -> Option<PathBuf> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            for rel in ["ffmpeg.exe", "../ffmpeg.exe", "engine/ffmpeg.exe"] {
                let cand = parent.join(rel);
                if cand.is_file() {
                    return Some(cand);
                }
            }
        }
    }
    let fallback = PathBuf::from(r"D:\Projects\unison\pyinstaller_dist\UnisonPackage\ffmpeg.exe");
    if fallback.is_file() {
        return Some(fallback);
    }
    // Check PATH via `where ffmpeg`
    let mut cmd = Command::new("where");
    cmd.arg("ffmpeg");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    if let Ok(out) = cmd.output() {
        if out.status.success() {
            if let Ok(s) = String::from_utf8(out.stdout) {
                if let Some(first) = s.lines().next() {
                    let p = PathBuf::from(first.trim());
                    if p.is_file() {
                        return Some(p);
                    }
                }
            }
        }
    }
    None
}

fn init_engine(app: Option<&AppHandle>) -> Arc<SharedAudio> {
    let shared = SHARED
        .get_or_init(|| Arc::new(SharedAudio::new(48_000)))
        .clone();
    if let Some(a) = app {
        if let Ok(mut g) = shared.app.lock() {
            if g.is_none() {
                *g = Some(a.clone());
            }
        }
    }
    OUTPUT_STARTED.get_or_init(|| {
        let s_thread = shared.clone();
        thread::Builder::new()
            .name("unison-wasapi-out".into())
            .spawn(move || run_output_loop(s_thread))
            .ok();

        let s_tick = shared.clone();
        thread::Builder::new()
            .name("unison-audio-tick".into())
            .spawn(move || {
                let mut last_ended = false;
                let mut last_state_emit = Instant::now();
                loop {
                    let playing = s_tick.playing.load(Ordering::Relaxed);
                    let active_vis = s_tick.analyser_active.load(Ordering::Relaxed)
                        && !crate::WEBVIEW_SUSPENDED.load(Ordering::Relaxed);
                    let sleep_ms = if playing && active_vis { 40 } else { 200 };
                    thread::sleep(Duration::from_millis(sleep_ms));

                    let playing = s_tick.playing.load(Ordering::Relaxed);
                    let ended = s_tick.ended.load(Ordering::Relaxed);
                    if ended && !last_ended {
                        last_ended = true;
                        // Wake WebView2 briefly if it was suspended in tray so queue advances cleanly
                        if let Some(app) = s_tick.app.lock().ok().and_then(|g| g.clone()) {
                            crate::resume_webview_for_event(&app);
                        }
                        s_tick.emit_state();
                        last_state_emit = Instant::now();
                    } else if !ended {
                        last_ended = false;
                        if playing && last_state_emit.elapsed() >= Duration::from_millis(240) {
                            s_tick.emit_state();
                            last_state_emit = Instant::now();
                        }
                    }

                    // Push lightweight 3-byte [sub, kick, mid] energy ONLY while playing & analyser active
                    // (eliminates 33Hz JS->Rust invoke() IPC polling overhead!)
                    if playing
                        && s_tick.analyser_active.load(Ordering::Relaxed)
                        && !crate::WEBVIEW_SUSPENDED.load(Ordering::Relaxed)
                    {
                        let bins = compute_spectrum_bins(&s_tick, 18);
                        if bins.len() >= 18 {
                            let sub = ((bins[1] as f32 + bins[2] as f32) * 0.5).clamp(0.0, 255.0) as u8;
                            let kick = ((bins[1] as f32 * 0.6
                                + bins[2] as f32
                                + bins[3] as f32
                                + bins[4] as f32 * 0.6)
                                / 3.2)
                                .clamp(0.0, 255.0) as u8;
                            let mut m_sum = 0u32;
                            for i in 5..18 {
                                m_sum += bins[i] as u32;
                            }
                            let mid = (m_sum / 13).min(255) as u8;
                            if let Some(app) = s_tick.app.lock().ok().and_then(|g| g.clone()) {
                                let _ = tauri::Emitter::emit(
                                    &app,
                                    "unison-audio-energy",
                                    [sub, kick, mid],
                                );
                            }
                        }
                    }
                }
            })
            .ok();
    });
    shared
}

fn run_output_loop(shared: Arc<SharedAudio>) {
    let host = cpal::default_host();
    let Some(device) = host.default_output_device() else {
        if let Ok(mut e) = shared.error.lock() {
            *e = Some(if crate::is_en() { "No audio output device available" } else { "Нет доступного аудиоустройства вывода" }.into());
        }
        shared.emit_state();
        return;
    };
    let Ok(default_cfg) = device.default_output_config() else {
        if let Ok(mut e) = shared.error.lock() {
            *e = Some(if crate::is_en() { "Failed to get audio output configuration" } else { "Не удалось получить конфигурацию аудиовыхода" }.into());
        }
        shared.emit_state();
        return;
    };

    let out_sr = default_cfg.sample_rate().0;
    let out_ch = default_cfg.channels().max(1) as usize;
    shared.out_sample_rate.store(out_sr, Ordering::Relaxed);
    if let Ok(mut d) = shared.dsp.lock() {
        d.sample_rate = out_sr as f32;
    }

    let config: cpal::StreamConfig = default_cfg.clone().into();
    let err_fn = |err| {
        let _ = err;
    };

    let shared_cb = shared.clone();
    let write_frame = move |out: &mut [f32], ch_count: usize| {
        let playing = shared_cb.playing.load(Ordering::Relaxed);
        if !playing {
            out.fill(0.0);
            return;
        }
        let frames = out.len() / ch_count;
        let Ok(mut ring) = shared_cb.ring.try_lock() else {
            out.fill(0.0);
            return;
        };
        let Ok(mut dsp) = shared_cb.dsp.try_lock() else {
            out.fill(0.0);
            return;
        };
        let want_analyser = shared_cb.analyser_active.load(Ordering::Relaxed);
        let mut an_guard = if want_analyser {
            shared_cb.analyser.try_lock().ok()
        } else {
            None
        };

        let mut consumed_frames = 0u64;
        for f in 0..frames {
            let (raw_l, raw_r) = if ring.len() >= 2 {
                consumed_frames += 1;
                (ring.pop_front().unwrap_or(0.0), ring.pop_front().unwrap_or(0.0))
            } else {
                (0.0, 0.0)
            };

            if let Some(an) = an_guard.as_deref_mut() {
                let idx = an.write_pos;
                an.ring[idx] = (raw_l + raw_r) * 0.5;
                an.write_pos = (idx + 1) & (ANALYSER_LEN - 1);
            }

            let (l, r) = dsp.process_stereo(raw_l, raw_r);
            let base = f * ch_count;
            if ch_count == 1 {
                out[base] = (l + r) * 0.5;
            } else {
                out[base] = l;
                out[base + 1] = r;
                for c in 2..ch_count {
                    out[base + c] = 0.0;
                }
            }
        }

        if consumed_frames > 0 {
            shared_cb
                .played_frames
                .fetch_add(consumed_frames, Ordering::Relaxed);
        } else if shared_cb.decoder_eof.load(Ordering::Relaxed)
            && ring.len() < 2
            && shared_cb.loaded.load(Ordering::Relaxed)
        {
            shared_cb.playing.store(false, Ordering::Relaxed);
            shared_cb.buffering.store(false, Ordering::Relaxed);
            shared_cb.ended.store(true, Ordering::Relaxed);
        }
    };

    let stream = match default_cfg.sample_format() {
        cpal::SampleFormat::F32 => device.build_output_stream(
            &config,
            move |data: &mut [f32], _| write_frame(data, out_ch),
            err_fn,
            None,
        ),
        cpal::SampleFormat::I16 => {
            let mut scratch = vec![0.0_f32; 4096];
            device.build_output_stream(
                &config,
                move |data: &mut [i16], _| {
                    if scratch.len() < data.len() {
                        scratch.resize(data.len(), 0.0);
                    }
                    write_frame(&mut scratch[..data.len()], out_ch);
                    for (dst, &src) in data.iter_mut().zip(scratch.iter()) {
                        *dst = (src.clamp(-1.0, 1.0) * i16::MAX as f32) as i16;
                    }
                },
                err_fn,
                None,
            )
        }
        cpal::SampleFormat::U16 => {
            let mut scratch = vec![0.0_f32; 4096];
            device.build_output_stream(
                &config,
                move |data: &mut [u16], _| {
                    if scratch.len() < data.len() {
                        scratch.resize(data.len(), 0.0);
                    }
                    write_frame(&mut scratch[..data.len()], out_ch);
                    for (dst, &src) in data.iter_mut().zip(scratch.iter()) {
                        *dst = ((src.clamp(-1.0, 1.0) * 0.5 + 0.5) * u16::MAX as f32) as u16;
                    }
                },
                err_fn,
                None,
            )
        }
        _ => return,
    };

    let Ok(stream) = stream else {
        if let Ok(mut e) = shared.error.lock() {
            *e = Some(if crate::is_en() { "Failed to open WASAPI audio stream" } else { "Не удалось открыть аудиопоток WASAPI" }.into());
        }
        shared.emit_state();
        return;
    };
    let _ = stream.play();

    // Keep cpal::Stream alive for the lifetime of the app
    loop {
        thread::sleep(Duration::from_secs(3600));
    }
}

struct DownloadState {
    written: AtomicU64,
    total_len: AtomicU64,
    finished: AtomicBool,
    failed: AtomicBool,
    mu: Mutex<()>,
    cv: Condvar,
}

struct ProgressiveSource {
    file: File,
    pos: u64,
    dl: Arc<DownloadState>,
    shared: Arc<SharedAudio>,
    my_gen: u64,
}

impl ProgressiveSource {
    fn aborted(&self) -> bool {
        self.shared.generation.load(Ordering::Relaxed) != self.my_gen
    }
}

impl Read for ProgressiveSource {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        loop {
            if self.aborted() {
                return Ok(0);
            }
            let written = self.dl.written.load(Ordering::Acquire);
            if self.pos < written {
                let n = self.file.read(buf)?;
                self.pos += n as u64;
                if n > 0 {
                    return Ok(n);
                }
            }
            if self.dl.finished.load(Ordering::Acquire) {
                return Ok(0);
            }
            if self.dl.failed.load(Ordering::Acquire) {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "download failed"));
            }
            let guard = self.dl.mu.lock().unwrap();
            let _ = self.dl.cv.wait_timeout(guard, Duration::from_millis(80));
        }
    }
}

impl Seek for ProgressiveSource {
    fn seek(&mut self, style: SeekFrom) -> io::Result<u64> {
        let written = self.dl.written.load(Ordering::Acquire);
        let total = self.dl.total_len.load(Ordering::Acquire);
        let known_len = if total > 0 { total } else { written };
        let target = match style {
            SeekFrom::Start(n) => n as i64,
            SeekFrom::Current(n) => self.pos as i64 + n,
            SeekFrom::End(n) => known_len as i64 + n,
        };
        if target < 0 {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "negative seek"));
        }
        let target_u = target as u64;
        // Wait if seeking slightly ahead while downloading
        while target_u > self.dl.written.load(Ordering::Acquire) {
            if self.aborted() || self.dl.finished.load(Ordering::Acquire) || self.dl.failed.load(Ordering::Acquire) {
                break;
            }
            let guard = self.dl.mu.lock().unwrap();
            let _ = self.dl.cv.wait_timeout(guard, Duration::from_millis(80));
        }
        let new_pos = self.file.seek(SeekFrom::Start(target_u))?;
        self.pos = new_pos;
        Ok(new_pos)
    }
}

impl MediaSource for ProgressiveSource {
    fn is_seekable(&self) -> bool {
        true
    }

    fn byte_len(&self) -> Option<u64> {
        let total = self.dl.total_len.load(Ordering::Acquire);
        if total > 0 {
            Some(total)
        } else if self.dl.finished.load(Ordering::Acquire) {
            Some(self.dl.written.load(Ordering::Acquire))
        } else {
            None
        }
    }
}

fn push_resampled(
    shared: &SharedAudio,
    my_gen: u64,
    src_l: &[f32],
    src_r: &[f32],
    src_sr: u32,
    out_sr: u32,
    phase: &mut f64,
) -> bool {
    let ratio = src_sr as f64 / out_sr.max(1) as f64;
    let max_ring = out_sr as usize * 2 * RING_SECONDS;
    let n = src_l.len();
    if n == 0 {
        return true;
    }

    let mut out_samples = Vec::with_capacity(((n as f64 / ratio) as usize + 8) * 2);
    while (*phase as usize) < n {
        let idx = *phase as usize;
        let frac = (*phase - idx as f64) as f32;
        let next = (idx + 1).min(n - 1);
        let l = src_l[idx] + (src_l[next] - src_l[idx]) * frac;
        let r = src_r[idx] + (src_r[next] - src_r[idx]) * frac;
        out_samples.push(l);
        out_samples.push(r);
        *phase += ratio;
    }
    *phase -= n as f64;
    if *phase < 0.0 {
        *phase = 0.0;
    }

    let mut offset = 0;
    while offset < out_samples.len() {
        if shared.generation.load(Ordering::Relaxed) != my_gen {
            return false;
        }
        // Check pending seek
        if shared.seek_target_ms.load(Ordering::Relaxed) >= 0 {
            return true;
        }
        let pushed = {
            let Ok(mut ring) = shared.ring.lock() else {
                return false;
            };
            let room = max_ring.saturating_sub(ring.len());
            if room >= 2 {
                let take = room.min(out_samples.len() - offset) & !1;
                ring.extend(out_samples[offset..offset + take].iter().copied());
                take
            } else {
                0
            }
        };
        if pushed > 0 {
            offset += pushed;
        } else {
            thread::sleep(Duration::from_millis(12));
        }
    }
    true
}

fn decode_with_ffmpeg(
    shared: &SharedAudio,
    my_gen: u64,
    url: &str,
    mut start_ms: u64,
    autoplay: bool,
) -> Result<(), String> {
    let ffmpeg = find_ffmpeg().ok_or_else(|| {
        if crate::is_en() {
            "ffmpeg not found for stream".to_string()
        } else {
            "ffmpeg не найден для потока".to_string()
        }
    })?;
    let out_sr = shared.out_sample_rate.load(Ordering::Relaxed).max(44_100);
    let max_ring = out_sr as usize * 2 * RING_SECONDS;

    loop {
        if shared.generation.load(Ordering::Relaxed) != my_gen {
            return Ok(());
        }
        shared.buffering.store(true, Ordering::Relaxed);
        shared.decoder_eof.store(false, Ordering::Relaxed);
        shared.emit_state();

        let mut cmd = Command::new(&ffmpeg);
        cmd.arg("-hide_banner")
            .arg("-loglevel")
            .arg("error")
            .arg("-reconnect")
            .arg("1")
            .arg("-reconnect_streamed")
            .arg("1");
        if start_ms > 0 {
            cmd.arg("-ss").arg(format!("{:.3}", start_ms as f64 / 1000.0));
        }
        cmd.arg("-i")
            .arg(url)
            .arg("-vn")
            .arg("-f")
            .arg("f32le")
            .arg("-ac")
            .arg("2")
            .arg("-ar")
            .arg(out_sr.to_string())
            .arg("pipe:1")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let mut child: Child = cmd.spawn().map_err(|e| format!("ffmpeg spawn: {e}"))?;
        let Some(mut stdout) = child.stdout.take() else {
            let _ = child.kill();
            let _ = child.wait();
            return Err("ffmpeg stdout unavailable".into());
        };

        let frames_start = start_ms.saturating_mul(out_sr as u64) / 1000;
        shared.played_frames.store(frames_start, Ordering::Relaxed);
        shared.loaded.store(true, Ordering::Relaxed);
        shared.buffering.store(false, Ordering::Relaxed);
        if autoplay {
            shared.playing.store(true, Ordering::Relaxed);
        }
        shared.emit_state();

        let mut buf = vec![0u8; 32 * 1024];
        let mut restart_for_seek = false;

        loop {
            if shared.generation.load(Ordering::Relaxed) != my_gen {
                let _ = child.kill();
                let _ = child.wait();
                return Ok(());
            }
            let seek_ms = shared.seek_target_ms.swap(-1, Ordering::Relaxed);
            if seek_ms >= 0 {
                start_ms = seek_ms as u64;
                shared.clear_ring();
                restart_for_seek = true;
                let _ = child.kill();
                let _ = child.wait();
                break;
            }
            let n = match stdout.read(&mut buf) {
                Ok(0) => {
                    let _ = child.wait();
                    break;
                }
                Ok(n) => n & !7, // align to stereo f32 (8 bytes)
                Err(_) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    break;
                }
            };
            if n == 0 {
                continue;
            }
            let float_count = n / 4;
            let mut samples = Vec::with_capacity(float_count);
            for chunk in buf[..n].chunks_exact(4) {
                samples.push(f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
            }
            let mut off = 0;
            while off < samples.len() {
                if shared.generation.load(Ordering::Relaxed) != my_gen {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Ok(());
                }
                if shared.seek_target_ms.load(Ordering::Relaxed) >= 0 {
                    break;
                }
                let pushed = {
                    let Ok(mut ring) = shared.ring.lock() else {
                        let _ = child.kill();
                        let _ = child.wait();
                        return Ok(());
                    };
                    let room = max_ring.saturating_sub(ring.len());
                    if room >= 2 {
                        let take = room.min(samples.len() - off) & !1;
                        ring.extend(samples[off..off + take].iter().copied());
                        take
                    } else {
                        0
                    }
                };
                if pushed > 0 {
                    off += pushed;
                } else {
                    thread::sleep(Duration::from_millis(12));
                }
            }
        }

        if !restart_for_seek {
            shared.decoder_eof.store(true, Ordering::Relaxed);
            shared.emit_state();
            return Ok(());
        }
    }
}

fn load_and_decode_worker(
    shared: Arc<SharedAudio>,
    my_gen: u64,
    url: String,
    autoplay: bool,
    start_ms: u64,
) {
    cleanup_old_temp_files(my_gen);
    let client = match reqwest::blocking::Client::builder()
        .timeout(None)
        .connect_timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::limited(10))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            if shared.generation.load(Ordering::Relaxed) == my_gen {
                if let Ok(mut g) = shared.error.lock() {
                    *g = Some(format!("HTTP error: {e}"));
                }
                shared.buffering.store(false, Ordering::Relaxed);
                shared.emit_state();
            }
            return;
        }
    };

    let resp = match client.get(&url).send() {
        Ok(r) => r,
        Err(e) => {
            if shared.generation.load(Ordering::Relaxed) == my_gen {
                if let Ok(mut g) = shared.error.lock() {
                    *g = Some(if crate::is_en() {
                        format!("Failed to open stream: {e}")
                    } else {
                        format!("Не удалось открыть поток: {e}")
                    });
                }
                shared.buffering.store(false, Ordering::Relaxed);
                shared.emit_state();
            }
            return;
        }
    };

    if !resp.status().is_success() {
        if shared.generation.load(Ordering::Relaxed) == my_gen {
            if let Ok(mut g) = shared.error.lock() {
                *g = Some(if crate::is_en() {
                    format!("Stream returned HTTP {}", resp.status().as_u16())
                } else {
                    format!("Поток вернул HTTP {}", resp.status().as_u16())
                });
            }
            shared.buffering.store(false, Ordering::Relaxed);
            shared.emit_state();
        }
        return;
    }

    let final_url = resp.url().to_string();
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let total_len = resp.content_length().unwrap_or(0);

    // WebM/Opus or non-seekable live streams go directly to ffmpeg pipe
    if content_type.contains("webm") || content_type.contains("opus") || total_len == 0 {
        drop(resp);
        if let Err(e) = decode_with_ffmpeg(&shared, my_gen, &final_url, start_ms, autoplay) {
            if shared.generation.load(Ordering::Relaxed) == my_gen {
                if let Ok(mut g) = shared.error.lock() {
                    *g = Some(e);
                }
                shared.buffering.store(false, Ordering::Relaxed);
                shared.emit_state();
            }
        }
        return;
    }

    let tmp_path = temp_audio_dir().join(format!("stream_{my_gen}.tmp"));
    let mut writer = match OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(&tmp_path)
    {
        Ok(f) => f,
        Err(e) => {
            if shared.generation.load(Ordering::Relaxed) == my_gen {
                if let Ok(mut g) = shared.error.lock() {
                    *g = Some(format!("Temp file error: {e}"));
                }
                shared.buffering.store(false, Ordering::Relaxed);
                shared.emit_state();
            }
            return;
        }
    };

    let reader = match File::open(&tmp_path) {
        Ok(f) => f,
        Err(e) => {
            if shared.generation.load(Ordering::Relaxed) == my_gen {
                if let Ok(mut g) = shared.error.lock() {
                    *g = Some(format!("Temp read error: {e}"));
                }
                shared.buffering.store(false, Ordering::Relaxed);
                shared.emit_state();
            }
            return;
        }
    };

    let dl = Arc::new(DownloadState {
        written: AtomicU64::new(0),
        total_len: AtomicU64::new(total_len),
        finished: AtomicBool::new(false),
        failed: AtomicBool::new(false),
        mu: Mutex::new(()),
        cv: Condvar::new(),
    });

    let dl_w = dl.clone();
    let shared_w = shared.clone();
    let mut resp_move = resp;
    thread::Builder::new()
        .name(format!("unison-dl-{my_gen}"))
        .spawn(move || {
            let mut buf = vec![0u8; 64 * 1024];
            let mut written = 0u64;
            loop {
                if shared_w.generation.load(Ordering::Relaxed) != my_gen {
                    dl_w.failed.store(true, Ordering::Release);
                    dl_w.cv.notify_all();
                    return;
                }
                match resp_move.read(&mut buf) {
                    Ok(0) => {
                        let _ = writer.flush();
                        dl_w.finished.store(true, Ordering::Release);
                        dl_w.cv.notify_all();
                        return;
                    }
                    Ok(n) => {
                        if writer.write_all(&buf[..n]).is_err() {
                            dl_w.failed.store(true, Ordering::Release);
                            dl_w.cv.notify_all();
                            return;
                        }
                        written += n as u64;
                        dl_w.written.store(written, Ordering::Release);
                        dl_w.cv.notify_all();
                    }
                    Err(_) => {
                        dl_w.failed.store(true, Ordering::Release);
                        dl_w.cv.notify_all();
                        return;
                    }
                }
            }
        })
        .ok();

    // Wait briefly until enough initial bytes arrive for instant probing
    let start_wait = Instant::now();
    while dl.written.load(Ordering::Acquire) < INITIAL_BUFFER_BYTES.min(total_len) {
        if shared.generation.load(Ordering::Relaxed) != my_gen {
            return;
        }
        if dl.finished.load(Ordering::Acquire) || dl.failed.load(Ordering::Acquire) {
            break;
        }
        if start_wait.elapsed() > Duration::from_secs(12) {
            break;
        }
        let guard = dl.mu.lock().unwrap();
        let _ = dl.cv.wait_timeout(guard, Duration::from_millis(50));
    }

    let source = ProgressiveSource {
        file: reader,
        pos: 0,
        dl: dl.clone(),
        shared: shared.clone(),
        my_gen,
    };

    let mut hint = Hint::new();
    if content_type.contains("mpeg") || content_type.contains("mp3") {
        hint.with_extension("mp3");
    } else if content_type.contains("mp4") || content_type.contains("m4a") || content_type.contains("aac") {
        hint.with_extension("m4a");
    } else if content_type.contains("flac") {
        hint.with_extension("flac");
    } else if content_type.contains("ogg") {
        hint.with_extension("ogg");
    } else if content_type.contains("wav") {
        hint.with_extension("wav");
    }

    let mss = MediaSourceStream::new(Box::new(source), Default::default());
    let probed = match symphonia::default::get_probe().format(
        &hint,
        mss,
        &FormatOptions::default(),
        &MetadataOptions::default(),
    ) {
        Ok(p) => p,
        Err(_) => {
            // Fall back seamlessly to ffmpeg pipe for exotic containers/codecs
            if let Err(e) = decode_with_ffmpeg(&shared, my_gen, &final_url, start_ms, autoplay) {
                if shared.generation.load(Ordering::Relaxed) == my_gen {
                    if let Ok(mut g) = shared.error.lock() {
                        *g = Some(e);
                    }
                    shared.buffering.store(false, Ordering::Relaxed);
                    shared.emit_state();
                }
            }
            return;
        }
    };

    let mut format = probed.format;
    let Some(track) = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .cloned()
    else {
        let _ = decode_with_ffmpeg(&shared, my_gen, &final_url, start_ms, autoplay);
        return;
    };

    let track_id = track.id;
    let src_sr = track.codec_params.sample_rate.unwrap_or(44_100);
    let out_sr = shared.out_sample_rate.load(Ordering::Relaxed).max(44_100);

    if let (Some(tb), Some(n_frames)) = (track.codec_params.time_base, track.codec_params.n_frames) {
        let t = tb.calc_time(n_frames);
        let dur_ms = (t.seconds as u64).saturating_mul(1000) + (t.frac * 1000.0) as u64;
        shared.duration_ms.store(dur_ms, Ordering::Relaxed);
    }

    let Ok(mut decoder) =
        symphonia::default::get_codecs().make(&track.codec_params, &DecoderOptions::default())
    else {
        let _ = decode_with_ffmpeg(&shared, my_gen, &final_url, start_ms, autoplay);
        return;
    };

    if start_ms > 0 {
        let target = Time::from(Duration::from_millis(start_ms));
        let _ = format.seek(
            SeekMode::Coarse,
            SeekTo::Time {
                time: target,
                track_id: Some(track_id),
            },
        );
        shared
            .played_frames
            .store(start_ms.saturating_mul(out_sr as u64) / 1000, Ordering::Relaxed);
    } else {
        shared.played_frames.store(0, Ordering::Relaxed);
    }

    shared.loaded.store(true, Ordering::Relaxed);
    shared.buffering.store(false, Ordering::Relaxed);
    shared.decoder_eof.store(false, Ordering::Relaxed);
    if autoplay {
        shared.playing.store(true, Ordering::Relaxed);
    }
    shared.emit_state();

    let mut sample_buf: Option<SampleBuffer<f32>> = None;
    let mut left_vec = Vec::<f32>::with_capacity(4096);
    let mut right_vec = Vec::<f32>::with_capacity(4096);
    let mut resample_phase = 0.0_f64;

    loop {
        if shared.generation.load(Ordering::Relaxed) != my_gen {
            return;
        }
        let seek_ms = shared.seek_target_ms.swap(-1, Ordering::Relaxed);
        if seek_ms >= 0 {
            let target = Time::from(Duration::from_millis(seek_ms as u64));
            let _ = format.seek(
                SeekMode::Coarse,
                SeekTo::Time {
                    time: target,
                    track_id: Some(track_id),
                },
            );
            decoder.reset();
            shared.clear_ring();
            resample_phase = 0.0;
            shared
                .played_frames
                .store((seek_ms as u64).saturating_mul(out_sr as u64) / 1000, Ordering::Relaxed);
            shared.decoder_eof.store(false, Ordering::Relaxed);
            shared.ended.store(false, Ordering::Relaxed);
            shared.emit_state();
        }

        let packet = match format.next_packet() {
            Ok(p) => p,
            Err(SymphError::ResetRequired) => {
                decoder.reset();
                continue;
            }
            Err(SymphError::IoError(_)) => {
                // Reached end of stream cleanly
                break;
            }
            Err(_) => break,
        };

        if packet.track_id() != track_id {
            continue;
        }

        match decoder.decode(&packet) {
            Ok(decoded) => {
                let spec = *decoded.spec();
                let frames = decoded.frames();
                let ch = spec.channels.count().max(1);
                if sample_buf.is_none() || sample_buf.as_ref().unwrap().capacity() < frames * ch {
                    sample_buf = Some(SampleBuffer::<f32>::new(frames as u64, spec));
                }
                let sbuf = sample_buf.as_mut().unwrap();
                sbuf.copy_interleaved_ref(decoded);
                let data = sbuf.samples();
                left_vec.clear();
                right_vec.clear();
                if ch == 1 {
                    for &s in data {
                        left_vec.push(s);
                        right_vec.push(s);
                    }
                } else {
                    for frame in data.chunks_exact(ch) {
                        left_vec.push(frame[0]);
                        right_vec.push(frame[1]);
                    }
                }
                if !push_resampled(
                    &shared,
                    my_gen,
                    &left_vec,
                    &right_vec,
                    src_sr,
                    out_sr,
                    &mut resample_phase,
                ) {
                    return;
                }
            }
            Err(SymphError::DecodeError(_)) => continue,
            Err(_) => break,
        }
    }

    if shared.generation.load(Ordering::Relaxed) == my_gen {
        shared.decoder_eof.store(true, Ordering::Relaxed);
        shared.emit_state();
    }
}

pub fn load(app: &AppHandle, url: String, autoplay: bool, start_ms: u64) -> AudioStateSnapshot {
    let shared = init_engine(Some(app));
    let my_gen = shared.generation.fetch_add(1, Ordering::SeqCst) + 1;
    shared.playing.store(false, Ordering::Relaxed);
    shared.loaded.store(false, Ordering::Relaxed);
    shared.ended.store(false, Ordering::Relaxed);
    shared.decoder_eof.store(false, Ordering::Relaxed);
    shared.buffering.store(true, Ordering::Relaxed);
    shared.duration_ms.store(0, Ordering::Relaxed);
    shared.played_frames.store(0, Ordering::Relaxed);
    shared.seek_target_ms.store(-1, Ordering::Relaxed);
    if let Ok(mut e) = shared.error.lock() {
        *e = None;
    }
    shared.clear_ring();
    shared.emit_state();

    let s_clone = shared.clone();
    thread::Builder::new()
        .name(format!("unison-dec-{my_gen}"))
        .spawn(move || load_and_decode_worker(s_clone, my_gen, url, autoplay, start_ms))
        .ok();
    shared.snapshot()
}

pub fn play(app: &AppHandle) -> AudioStateSnapshot {
    let shared = init_engine(Some(app));
    if shared.loaded.load(Ordering::Relaxed) {
        if shared.ended.load(Ordering::Relaxed) {
            shared.ended.store(false, Ordering::Relaxed);
            shared.seek_target_ms.store(0, Ordering::Relaxed);
        }
        shared.playing.store(true, Ordering::Relaxed);
        shared.emit_state();
    }
    shared.snapshot()
}

pub fn pause(app: &AppHandle) -> AudioStateSnapshot {
    let shared = init_engine(Some(app));
    shared.playing.store(false, Ordering::Relaxed);
    shared.emit_state();
    shared.snapshot()
}

pub fn toggle_play_pause_headless() -> bool {
    let shared = init_engine(None);
    if !shared.loaded.load(Ordering::Relaxed) {
        return false;
    }
    let next = !shared.playing.load(Ordering::Relaxed);
    shared.playing.store(next, Ordering::Relaxed);
    shared.emit_state();
    next
}

pub fn stop(app: &AppHandle) -> AudioStateSnapshot {
    let shared = init_engine(Some(app));
    let my_gen = shared.generation.fetch_add(1, Ordering::SeqCst) + 1;
    shared.playing.store(false, Ordering::Relaxed);
    shared.loaded.store(false, Ordering::Relaxed);
    shared.buffering.store(false, Ordering::Relaxed);
    shared.ended.store(false, Ordering::Relaxed);
    shared.decoder_eof.store(false, Ordering::Relaxed);
    shared.played_frames.store(0, Ordering::Relaxed);
    shared.duration_ms.store(0, Ordering::Relaxed);
    shared.clear_ring();
    cleanup_old_temp_files(my_gen);
    shared.emit_state();
    shared.snapshot()
}

pub fn seek(app: &AppHandle, ms: u64) -> AudioStateSnapshot {
    let shared = init_engine(Some(app));
    shared.seek_target_ms.store(ms as i64, Ordering::Relaxed);
    shared.emit_state();
    shared.snapshot()
}

pub fn set_volume(volume: f32) {
    let shared = init_engine(None);
    if let Ok(mut d) = shared.dsp.lock() {
        d.volume = volume.clamp(0.0, 1.0);
    };
}

pub fn set_eq(enabled: bool, gains: &[f32], preamp_db: f32, balance: f32) {
    let shared = init_engine(None);
    if let Ok(mut d) = shared.dsp.lock() {
        d.set_eq(enabled, gains, preamp_db, balance);
    };
}

pub fn set_normalize(enabled: bool) {
    let shared = init_engine(None);
    if let Ok(mut d) = shared.dsp.lock() {
        d.normalize = enabled;
        if !enabled {
            d.comp_env = 0.0;
        }
    };
}

pub fn set_fade(value: f32) {
    let shared = init_engine(None);
    if let Ok(mut d) = shared.dsp.lock() {
        d.fade_target = value.clamp(0.0, 1.0);
    };
}

pub fn set_analyser_active(active: bool) {
    let shared = init_engine(None);
    shared.analyser_active.store(active, Ordering::Relaxed);
}

pub fn get_state() -> AudioStateSnapshot {
    init_engine(None).snapshot()
}

fn get_spectrum_lut() -> &'static (Vec<f32>, Vec<(f32, f32, f32)>) {
    static LUT: OnceLock<(Vec<f32>, Vec<(f32, f32, f32)>)> = OnceLock::new();
    LUT.get_or_init(|| {
        const M: usize = ANALYSER_LEN / 2;
        let hann: Vec<f32> = (0..M)
            .map(|i| 0.5 * (1.0 - (2.0 * PI * i as f32 / (M - 1) as f32).cos()))
            .collect();
        let trig: Vec<(f32, f32, f32)> = (0..128)
            .map(|k| {
                let w = 2.0 * PI * k as f32 / M as f32;
                let cw = w.cos();
                let sw = w.sin();
                (cw, sw, 2.0 * cw)
            })
            .collect();
        (hann, trig)
    })
}

fn compute_spectrum_bins(shared: &SharedAudio, bins: usize) -> Vec<u8> {
    let count = bins.clamp(1, 128);
    let mut samples = [0.0_f32; ANALYSER_LEN];
    {
        let Ok(an) = shared.analyser.lock() else {
            return Vec::new();
        };
        let wp = an.write_pos;
        for i in 0..ANALYSER_LEN {
            samples[i] = an.ring[(wp + i) & (ANALYSER_LEN - 1)];
        }
    }

    const M: usize = ANALYSER_LEN / 2;
    let (hann, trig) = get_spectrum_lut();
    let mut win = [0.0_f32; M];
    for i in 0..M {
        win[i] = samples[i * 2] * hann[i];
    }

    let mut out = Vec::with_capacity(count);
    let norm = 2.0 / M as f32;
    for k in 0..count {
        let (cw, sw, coeff) = trig[k];
        let mut s0;
        let mut s1 = 0.0_f32;
        let mut s2 = 0.0_f32;
        for &x in &win {
            s0 = x + coeff * s1 - s2;
            s2 = s1;
            s1 = s0;
        }
        let re = s1 - s2 * cw;
        let im = s2 * sw;
        let mag = (re * re + im * im).sqrt() * norm;
        let db = 20.0 * (mag.max(1e-6)).log10();
        let scaled = ((db + 92.0) / 68.0).clamp(0.0, 1.0) * 255.0;
        out.push(scaled as u8);
    }
    out
}

/// Ultra-fast Hann-windowed DFT using precomputed trig LUT matching Web Audio's ~46.9 Hz/bin spacing.
pub fn get_spectrum(bins: usize) -> Vec<u8> {
    let shared = init_engine(None);
    if !shared.analyser_active.load(Ordering::Relaxed) || !shared.playing.load(Ordering::Relaxed) {
        return Vec::new();
    }
    compute_spectrum_bins(&shared, bins)
}

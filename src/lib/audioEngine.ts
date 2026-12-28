import { isTauriRuntime, subscribeTauriEvent } from './desktopBridge';

export const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

export function formatFreqLabel(hz: number): string {
  return hz >= 1000 ? `${hz / 1000}k` : `${hz}`;
}

export interface NativeAudioState {
  position_ms: number;
  duration_ms: number;
  playing: boolean;
  buffering: boolean;
  loaded: boolean;
  ended: boolean;
  error?: string | null;
  generation: number;
}

export interface AudioEngineCallbacks {
  onState?: (s: NativeAudioState) => void;
  onEnded?: () => void;
  onError?: (msg: string) => void;
}

function toAbsoluteUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}${url.startsWith('/') ? '' : '/'}${url}`;
  }
  return url;
}

/**
 * Dual-mode audio engine:
 *  - Inside Tauri v2 desktop shell: routes ALL playback, 10-band EQ, balance,
 *    normalization compressor, fade & FFT spectrum directly to native Rust (cpal/WASAPI + symphonia/ffmpeg),
 *    leaving WebView2 with zero audio decoding or Web Audio graph overhead.
 *  - Inside web/pywebview fallback: keeps HTMLAudioElement + Web Audio API graph.
 */
export class AudioEngine {
  private audio: HTMLAudioElement;
  public readonly isNative: boolean;
  private callbacks: AudioEngineCallbacks = {};

  // Web Audio fallback nodes
  private ctx: AudioContext | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private preampNode: GainNode | null = null;
  private filters: BiquadFilterNode[] = [];
  private panner: StereoPannerNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private normGain: GainNode | null = null;
  private fadeNode: GainNode | null = null;
  private volumeNode: GainNode | null = null;
  private analyser: AnalyserNode | null = null;

  private eqEnabled = true;
  private gains: number[] = new Array(10).fill(0);
  private preampDb = 0;
  private balance = 0;
  private volume = 0.8;
  private normalizeEnabled = false;
  private compressorConnected = false;
  private analyserWanted = false;
  private analyserSynced = false;
  private analyserConnected = false;

  // Native Rust mirror state (for synchronous 60fps UI clock & spectrum)
  private nativeState: NativeAudioState = {
    position_ms: 0,
    duration_ms: 0,
    playing: false,
    buffering: false,
    loaded: false,
    ended: false,
    error: null,
    generation: 0,
  };
  private nativeSyncTs = 0;
  private nativeLastEndedGen = 0;
  private nativeLastErrorGen = 0;
  private nativeSpec = new Uint8Array(64);
  private nativeEnergy: [number, number, number] = [0, 0, 0];
  private nativeSpecInflight = false;
  private nativeSpecLastFetch = 0;
  private unlistenState: (() => void) | null = null;
  private unlistenEnergy: (() => void) | null = null;

  constructor(audioElement: HTMLAudioElement, callbacks?: AudioEngineCallbacks) {
    this.audio = audioElement;
    this.audio.crossOrigin = 'anonymous';
    this.isNative = isTauriRuntime();
    if (callbacks) this.callbacks = callbacks;

    if (this.isNative) {
      this.unlistenState = subscribeTauriEvent('unison-audio-state', (payload) => {
        if (!payload || typeof payload !== 'object') return;
        const s = payload as NativeAudioState;
        this.nativeState = s;
        this.nativeSyncTs = performance.now();
        this.callbacks.onState?.(s);
        if (s.ended && s.generation !== this.nativeLastEndedGen) {
          this.nativeLastEndedGen = s.generation;
          this.callbacks.onEnded?.();
        }
        if (s.error && s.generation !== this.nativeLastErrorGen) {
          this.nativeLastErrorGen = s.generation;
          this.callbacks.onError?.(s.error);
        }
      });
      this.unlistenEnergy = subscribeTauriEvent('unison-audio-energy', (payload) => {
        if (Array.isArray(payload) && payload.length >= 3) {
          this.nativeEnergy[0] = Number(payload[0]) || 0;
          this.nativeEnergy[1] = Number(payload[1]) || 0;
          this.nativeEnergy[2] = Number(payload[2]) || 0;
        }
      });
    }
  }

  public setCallbacks(callbacks: AudioEngineCallbacks): void {
    this.callbacks = callbacks;
  }

  public dispose(): void {
    this.unlistenState?.();
    this.unlistenState = null;
    this.unlistenEnergy?.();
    this.unlistenEnergy = null;
  }

  private invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T | null> {
    const fn = window.__TAURI_INTERNALS__?.invoke;
    if (!fn) return Promise.resolve(null);
    return fn<T>(cmd, args).catch(() => null);
  }

  public ensureGraph(): void {
    if (this.isNative) return;
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      this.audio.volume = 1.0;
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.source = this.ctx.createMediaElementSource(this.audio);
    this.preampNode = this.ctx.createGain();
    this.panner = this.ctx.createStereoPanner();
    this.compressor = this.ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -18;
    this.compressor.knee.value = 18;
    this.compressor.ratio.value = 3;
    this.compressor.attack.value = 0.015;
    this.compressor.release.value = 0.2;
    this.normGain = this.ctx.createGain();
    this.normGain.gain.value = 1.0;
    this.fadeNode = this.ctx.createGain();
    this.fadeNode.gain.value = 1.0;
    this.volumeNode = this.ctx.createGain();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.45;

    this.filters = EQ_FREQUENCIES.map((freq, idx) => {
      const f = this.ctx!.createBiquadFilter();
      f.type = idx === 0 ? 'lowshelf' : idx === EQ_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking';
      f.frequency.value = freq;
      f.Q.value = 1.15;
      f.gain.value = 0;
      return f;
    });

    if (this.analyserWanted) {
      this.source.connect(this.analyser);
      this.analyserConnected = true;
    }

    let last: AudioNode = this.source;
    last.connect(this.preampNode);
    last = this.preampNode;
    for (const filter of this.filters) {
      last.connect(filter);
      last = filter;
    }
    last.connect(this.panner);
    if (this.normalizeEnabled) {
      this.panner.connect(this.compressor);
      this.compressor.connect(this.normGain);
      this.compressorConnected = true;
    } else {
      this.panner.connect(this.normGain);
      this.compressorConnected = false;
    }
    this.normGain.connect(this.fadeNode);
    this.fadeNode.connect(this.volumeNode);
    this.volumeNode.connect(this.ctx.destination);

    this.audio.volume = 1.0;
    this.applyAll();
  }

  public async load(url: string, autoplay = true, startMs = 0): Promise<void> {
    if (this.isNative) {
      // Keep HTMLAudioElement completely empty in Tauri mode
      if (this.audio.getAttribute('src')) {
        this.audio.pause();
        this.audio.removeAttribute('src');
        this.audio.load();
      }
      this.nativeState = {
        ...this.nativeState,
        position_ms: Math.max(0, startMs),
        buffering: true,
        loaded: false,
        ended: false,
        playing: false,
        error: null,
      };
      this.nativeSyncTs = performance.now();
      const s = await this.invoke<NativeAudioState>('audio_load', {
        url: toAbsoluteUrl(url),
        autoplay,
        startMs: Math.max(0, Math.round(startMs)),
      });
      if (s) {
        this.nativeState = s;
        this.nativeSyncTs = performance.now();
        this.callbacks.onState?.(s);
      }
      return;
    }
    this.ensureGraph();
    this.audio.src = url;
    this.audio.load();
    if (startMs > 0) {
      const onMeta = () => {
        this.audio.currentTime = Math.max(0, startMs / 1000);
      };
      this.audio.addEventListener('loadedmetadata', onMeta, { once: true });
    }
    if (autoplay) {
      await this.audio.play();
    }
  }

  public async play(): Promise<void> {
    if (this.isNative) {
      this.nativeState.playing = true;
      this.nativeSyncTs = performance.now();
      const s = await this.invoke<NativeAudioState>('audio_play');
      if (s) {
        this.nativeState = s;
        this.nativeSyncTs = performance.now();
        this.callbacks.onState?.(s);
      }
      return;
    }
    this.ensureGraph();
    await this.audio.play();
  }

  public pause(): void {
    if (this.isNative) {
      this.nativeState.playing = false;
      void this.invoke<NativeAudioState>('audio_pause').then((s) => {
        if (s) {
          this.nativeState = s;
          this.nativeSyncTs = performance.now();
          this.callbacks.onState?.(s);
        }
      });
      return;
    }
    this.audio.pause();
  }

  public seekMs(ms: number): void {
    const safeMs = Math.max(0, ms);
    if (this.isNative) {
      this.nativeState.position_ms = safeMs;
      this.nativeSyncTs = performance.now();
      void this.invoke('audio_seek', { ms: Math.round(safeMs) });
      return;
    }
    this.audio.currentTime = safeMs / 1000;
  }

  public hasLoaded(): boolean {
    if (this.isNative) return this.nativeState.loaded || this.nativeState.buffering;
    return Boolean(this.audio.getAttribute('src'));
  }

  public isPaused(): boolean {
    if (this.isNative) return !this.nativeState.playing;
    return this.audio.paused;
  }

  public getCurrentTimeMs(): number {
    if (this.isNative) {
      if (!this.nativeState.playing) return this.nativeState.position_ms;
      const elapsed = Math.max(0, performance.now() - this.nativeSyncTs);
      const est = this.nativeState.position_ms + Math.min(elapsed, 600);
      return this.nativeState.duration_ms > 0 ? Math.min(est, this.nativeState.duration_ms) : est;
    }
    return this.audio.getAttribute('src') ? this.audio.currentTime * 1000 : 0;
  }

  public getDurationMs(): number {
    if (this.isNative) return this.nativeState.duration_ms;
    return isFinite(this.audio.duration) && this.audio.duration > 0 ? this.audio.duration * 1000 : 0;
  }

  private syncAnalyserConnection(): void {
    if (this.isNative || !this.source || !this.analyser) return;
    if (this.analyserWanted && !this.analyserConnected) {
      try {
        this.source.connect(this.analyser);
        this.analyserConnected = true;
      } catch {
        // ignore
      }
    } else if (!this.analyserWanted && this.analyserConnected) {
      try {
        this.source.disconnect(this.analyser);
      } catch {
        // ignore
      }
      this.analyserConnected = false;
    }
  }

  private syncCompressorRouting(): void {
    if (this.isNative || !this.panner || !this.compressor || !this.normGain) return;
    if (this.normalizeEnabled && !this.compressorConnected) {
      try {
        this.panner.disconnect(this.normGain);
      } catch {
        // ignore
      }
      this.panner.connect(this.compressor);
      this.compressor.connect(this.normGain);
      this.compressorConnected = true;
    } else if (!this.normalizeEnabled && this.compressorConnected) {
      try {
        this.panner.disconnect(this.compressor);
        this.compressor.disconnect(this.normGain);
      } catch {
        // ignore
      }
      this.panner.connect(this.normGain);
      this.compressorConnected = false;
    }
  }

  private applyAll(): void {
    if (this.isNative) return;
    if (!this.ctx || !this.preampNode || !this.panner || !this.volumeNode) return;
    const now = this.ctx.currentTime;
    const linPreamp = this.eqEnabled ? Math.pow(10, this.preampDb / 20) : 1;
    this.preampNode.gain.setTargetAtTime(linPreamp, now, 0.02);
    this.panner.pan.setTargetAtTime(this.balance, now, 0.02);
    this.volumeNode.gain.setTargetAtTime(Math.max(0, Math.min(1, this.volume)), now, 0.015);
    this.syncCompressorRouting();
    if (this.compressor && this.normGain) {
      this.compressor.ratio.setTargetAtTime(this.normalizeEnabled ? 4.5 : 1.0, now, 0.08);
      this.compressor.threshold.setTargetAtTime(this.normalizeEnabled ? -20 : 0, now, 0.08);
      this.normGain.gain.setTargetAtTime(this.normalizeEnabled ? 1.25 : 1.0, now, 0.08);
    }
    this.filters.forEach((f, idx) => {
      const g = this.eqEnabled ? (this.gains[idx] ?? 0) : 0;
      f.gain.setTargetAtTime(g, now, 0.02);
    });
  }

  public setAnalyserActive(active: boolean): void {
    if (this.analyserSynced && this.analyserWanted === active) return;
    this.analyserSynced = true;
    this.analyserWanted = active;
    if (this.isNative) {
      if (!active) {
        this.nativeSpec.fill(0);
        this.nativeEnergy[0] = 0;
        this.nativeEnergy[1] = 0;
        this.nativeEnergy[2] = 0;
      }
      void this.invoke('audio_set_analyser_active', { active });
      return;
    }
    this.syncAnalyserConnection();
  }

  public setNormalize(enabled: boolean): void {
    this.normalizeEnabled = enabled;
    if (this.isNative) {
      void this.invoke('audio_set_normalize', { enabled });
      return;
    }
    this.applyAll();
  }

  public setFadeMultiplier(value: number, rampSec = 0.04): void {
    const clamped = Math.max(0, Math.min(1, value));
    if (this.isNative) {
      void this.invoke('audio_set_fade', { value: clamped, rampSec });
      return;
    }
    if (!this.ctx || !this.fadeNode) return;
    this.fadeNode.gain.setTargetAtTime(clamped, this.ctx.currentTime, Math.max(0.01, rampSec));
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.isNative) {
      void this.invoke('audio_set_volume', { volume: this.volume });
      return;
    }
    if (this.ctx && this.volumeNode) {
      this.audio.volume = 1.0;
      this.volumeNode.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.015);
    } else {
      this.audio.volume = this.volume;
    }
  }

  public setEq(enabled: boolean, gains: number[], preampDb: number, balance: number): void {
    this.eqEnabled = enabled;
    this.gains = [...gains];
    this.preampDb = preampDb;
    this.balance = balance;
    if (this.isNative) {
      void this.invoke('audio_set_eq', {
        enabled,
        gains: this.gains,
        preampDb,
        balance,
      });
      return;
    }
    this.applyAll();
  }

  /**
   * Zero-IPC energy reader for BlackHoleCanvas (sub, kick, mid in 0..1).
   * Inside Tauri, reads the 3-byte Rust push buffer with zero JS->Rust round-trips.
   */
  public getEnergy(out: [number, number, number]): boolean {
    if (this.isNative) {
      if (!this.analyserWanted || !this.nativeState.playing) return false;
      out[0] = this.nativeEnergy[0] / 255;
      out[1] = this.nativeEnergy[1] / 255;
      out[2] = this.nativeEnergy[2] / 255;
      return true;
    }
    if (!this.analyser || !this.analyserConnected) return false;
    const tmp = new Uint8Array(new ArrayBuffer(32));
    this.analyser.getByteFrequencyData(tmp);
    out[0] = (tmp[1] + tmp[2]) / (2 * 255);
    out[1] = (tmp[1] * 0.6 + tmp[2] + tmp[3] + tmp[4] * 0.6) / (3.2 * 255);
    let mSum = 0;
    for (let i = 5; i < 18; i++) mSum += tmp[i];
    out[2] = mSum / (13 * 255);
    return true;
  }

  public getSpectrum(target: Uint8Array<ArrayBuffer>): boolean {
    if (this.isNative) {
      if (!this.analyserWanted || !this.nativeState.playing) return false;
      const now = performance.now();
      if (!this.nativeSpecInflight && now - this.nativeSpecLastFetch >= 45) {
        this.nativeSpecInflight = true;
        this.nativeSpecLastFetch = now;
        void this.invoke<number[]>('audio_get_spectrum', { bins: 64 }).then((arr) => {
          this.nativeSpecInflight = false;
          if (arr && arr.length > 0) {
            const n = Math.min(arr.length, this.nativeSpec.length);
            for (let i = 0; i < n; i++) this.nativeSpec[i] = arr[i];
          }
        });
      }
      const n = Math.min(target.length, this.nativeSpec.length);
      for (let i = 0; i < n; i++) target[i] = this.nativeSpec[i];
      for (let i = n; i < target.length; i++) target[i] = 0;
      return true;
    }
    if (!this.analyser || !this.analyserConnected) return false;
    this.analyser.getByteFrequencyData(target);
    return true;
  }
}

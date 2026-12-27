export const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

export function formatFreqLabel(hz: number): string {
  return hz >= 1000 ? `${hz / 1000}k` : `${hz}`;
}

/**
 * Real-time Web Audio API audio chain:
 * HTMLAudioElement (volume=1.0) -> MediaElementSource
 *   ├── (pre-fader tap) -> Analyser (completely independent of volume slider & EQ/preamp)
 *   └── Preamp Gain -> 10x BiquadFilter -> StereoPanner -> Output Volume Gain -> Destination
 */
export class AudioEngine {
  private audio: HTMLAudioElement;
  private ctx: AudioContext | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private preampNode: GainNode | null = null;
  private filters: BiquadFilterNode[] = [];
  private panner: StereoPannerNode | null = null;
  private volumeNode: GainNode | null = null;
  private analyser: AnalyserNode | null = null;

  private eqEnabled = true;
  private gains: number[] = new Array(10).fill(0);
  private preampDb = 0;
  private balance = 0;
  private volume = 0.8;

  constructor(audioElement: HTMLAudioElement) {
    this.audio = audioElement;
    this.audio.crossOrigin = 'anonymous';
  }

  public ensureGraph(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      // Keep native element volume at 1.0 so the pre-fader analyser tap always sees full signal
      this.audio.volume = 1.0;
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.source = this.ctx.createMediaElementSource(this.audio);
    this.preampNode = this.ctx.createGain();
    this.panner = this.ctx.createStereoPanner();
    this.volumeNode = this.ctx.createGain();
    this.analyser = this.ctx.createAnalyser();
    // 1024 FFT -> ~47 Hz/bin at 48kHz so sustained 808 sub-bass separates cleanly from kick transients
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

    // Pre-fader tap for visualizer (independent from volume slider, preamp, and EQ)
    this.source.connect(this.analyser);

    let last: AudioNode = this.source;
    last.connect(this.preampNode);
    last = this.preampNode;
    for (const filter of this.filters) {
      last.connect(filter);
      last = filter;
    }
    last.connect(this.panner);
    this.panner.connect(this.volumeNode);
    this.volumeNode.connect(this.ctx.destination);

    // Move volume control strictly to the post-EQ GainNode
    this.audio.volume = 1.0;
    this.applyAll();
  }

  private applyAll(): void {
    if (!this.ctx || !this.preampNode || !this.panner || !this.volumeNode) return;
    const now = this.ctx.currentTime;
    const linPreamp = this.eqEnabled ? Math.pow(10, this.preampDb / 20) : 1;
    this.preampNode.gain.setTargetAtTime(linPreamp, now, 0.02);
    this.panner.pan.setTargetAtTime(this.balance, now, 0.02);
    this.volumeNode.gain.setTargetAtTime(Math.max(0, Math.min(1, this.volume)), now, 0.015);
    this.filters.forEach((f, idx) => {
      const g = this.eqEnabled ? (this.gains[idx] ?? 0) : 0;
      f.gain.setTargetAtTime(g, now, 0.02);
    });
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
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
    this.applyAll();
  }

  public getSpectrum(target: Uint8Array<ArrayBuffer>): boolean {
    if (!this.analyser) return false;
    this.analyser.getByteFrequencyData(target);
    return true;
  }
}

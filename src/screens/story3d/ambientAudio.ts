import type { WeatherMood } from '../../lib/atmosphere';
import type { DayPhase } from './CycleStoryScene';

export interface AmbientSoundState {
  dayPhase: DayPhase;
  weather: WeatherMood;
  chapter: number;
}

/**
 * 100% procedural Web Audio API valley soundscape for Maxie's 3D Cycle Story.
 * Zero external audio assets, muted by default, smoothly fades in/out on user toggle,
 * and adapts gently to live weather (rain), time of day (morning birds vs night crickets),
 * and active chapter (campfire crackle near Campfire).
 */
export class ValleyAmbientAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private breezeGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private noiseSource: AudioBufferSourceNode | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private eventTimer: number | null = null;
  private enabled = false;
  private disposed = false;
  private state: AmbientSoundState;

  constructor(initial: AmbientSoundState) {
    this.state = { ...initial };
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(next: boolean): boolean {
    if (this.disposed) return false;
    if (next === this.enabled) return this.enabled;

    if (next) {
      if (!this.ensureGraph()) return false;
      this.enabled = true;
      void this.ctx?.resume();
      this.applyMix(0.45);
      this.scheduleAccent();
    } else {
      this.enabled = false;
      if (this.eventTimer !== null) {
        window.clearTimeout(this.eventTimer);
        this.eventTimer = null;
      }
      if (this.ctx && this.master) {
        const now = this.ctx.currentTime;
        this.master.gain.cancelScheduledValues(now);
        this.master.gain.setTargetAtTime(0.0001, now, 0.14);
      }
    }
    return this.enabled;
  }

  public update(next: AmbientSoundState): void {
    this.state = { ...next };
    if (this.enabled) {
      this.applyMix(0.5);
    }
  }

  /** Play a soft, cheerful two-note wooden chime when tossing a treat to Maxie (only if audio is enabled). */
  public playTreatChime(): void {
    if (!this.enabled || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25];
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.master) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.08);
      g.gain.setValueAtTime(0.0001, now + idx * 0.08);
      g.gain.linearRampToValueAtTime(0.055, now + idx * 0.08 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.08 + 0.28);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.32);
    });
  }

  private ensureGraph(): boolean {
    if (this.ctx) return true;
    if (typeof window === 'undefined') return false;
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      const ctx = new AudioCtx();
      const master = ctx.createGain();
      master.gain.value = 0.0001;
      master.connect(ctx.destination);

      // Build a 3-second seamless pink-ish noise buffer for warm valley breeze & rain patter
      const sampleRate = ctx.sampleRate;
      const len = sampleRate * 3;
      const noiseBuf = ctx.createBuffer(1, len, sampleRate);
      const data = noiseBuf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.95 * b2 + white * 0.048;
        data[i] = (b0 + b1 + b2 + white * 0.015) * 0.65;
      }

      // 1. Soft mountain breeze (low-passed warm air)
      const breezeSrc = ctx.createBufferSource();
      breezeSrc.buffer = noiseBuf;
      breezeSrc.loop = true;
      const breezeFilter = ctx.createBiquadFilter();
      breezeFilter.type = 'lowpass';
      breezeFilter.frequency.value = 340;
      breezeFilter.Q.value = 0.7;
      const breezeGain = ctx.createGain();
      breezeGain.gain.value = 0.04;
      breezeSrc.connect(breezeFilter);
      breezeFilter.connect(breezeGain);
      breezeGain.connect(master);
      breezeSrc.start();

      // 2. Soft rain patter (band-passed gentle rainfall)
      const rainSrc = ctx.createBufferSource();
      rainSrc.buffer = noiseBuf;
      rainSrc.loop = true;
      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = 'bandpass';
      rainFilter.frequency.value = 1450;
      rainFilter.Q.value = 0.65;
      const rainGain = ctx.createGain();
      rainGain.gain.value = 0.0001;
      rainSrc.connect(rainFilter);
      rainFilter.connect(rainGain);
      rainGain.connect(master);
      rainSrc.start();

      this.ctx = ctx;
      this.master = master;
      this.breezeGain = breezeGain;
      this.rainGain = rainGain;
      this.noiseSource = breezeSrc;
      this.rainSource = rainSrc;
      return true;
    } catch {
      return false;
    }
  }

  private applyMix(fadeSeconds: number): void {
    if (!this.ctx || !this.master || !this.breezeGain || !this.rainGain) return;
    const now = this.ctx.currentTime;
    const isRain = this.state.weather === 'rain' || this.state.weather === 'storm';

    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(0.42, now, fadeSeconds * 0.35);

    this.breezeGain.gain.cancelScheduledValues(now);
    this.breezeGain.gain.setTargetAtTime(isRain ? 0.055 : 0.038, now, 0.4);

    this.rainGain.gain.cancelScheduledValues(now);
    this.rainGain.gain.setTargetAtTime(isRain ? 0.075 : 0.0001, now, 0.45);
  }

  private scheduleAccent(): void {
    if (!this.enabled || this.disposed) return;
    const isCamp = this.state.chapter === 2;
    const delayMs = isCamp ? 700 + Math.random() * 1400 : 2200 + Math.random() * 3400;
    this.eventTimer = window.setTimeout(() => {
      if (!this.enabled || this.disposed) return;
      this.playOrganicAccent();
      this.scheduleAccent();
    }, delayMs);
  }

  private playOrganicAccent(): void {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const { dayPhase, weather, chapter } = this.state;
    const isStorm = weather === 'storm';

    // Gentle hearth crackle near Campfire (chapter 2)
    if (chapter === 2) {
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(160 + Math.random() * 240, now);
      osc.frequency.exponentialRampToValueAtTime(55, now + 0.035);
      filter.type = 'highpass';
      filter.frequency.value = 900;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.045, now + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
      osc.connect(filter);
      filter.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.055);
      return;
    }

    // Soft night cricket shimmer when clear/cloudy at night
    if (dayPhase === 'night' && !isStorm) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      const baseFreq = 3200 + Math.random() * 380;
      osc.frequency.setValueAtTime(baseFreq, now);
      g.gain.setValueAtTime(0.0001, now);
      for (let i = 0; i < 3; i++) {
        const t0 = now + i * 0.075;
        g.gain.linearRampToValueAtTime(0.009, t0 + 0.02);
        g.gain.linearRampToValueAtTime(0.0001, t0 + 0.06);
      }
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.28);
      return;
    }

    // Gentle distant woodland bird chirp in morning/afternoon
    if ((dayPhase === 'morning' || dayPhase === 'afternoon') && !isStorm) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      const f0 = 1850 + Math.random() * 600;
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.exponentialRampToValueAtTime(f0 * 1.24, now + 0.07);
      osc.frequency.exponentialRampToValueAtTime(f0 * 0.96, now + 0.16);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.014, now + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.22);
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.enabled = false;
    if (this.eventTimer !== null) {
      window.clearTimeout(this.eventTimer);
      this.eventTimer = null;
    }
    try {
      this.noiseSource?.stop();
      this.rainSource?.stop();
    } catch {
      // Ignore already-stopped nodes
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.master = null;
    this.breezeGain = null;
    this.rainGain = null;
  }
}

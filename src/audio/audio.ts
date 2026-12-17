import type { GameEvent } from '../sim/entities';

export type Sfx =
  | 'sentinel'
  | 'longshot'
  | 'explosion'
  | 'pulse'
  | 'kill'
  | 'build'
  | 'upgrade'
  | 'brownout'
  | 'sell'
  | 'destroyed'
  | 'alarm'
  | 'leak'
  | 'linkLost'
  | 'linkRestored'
  | 'waveClear'
  | 'click'
  | 'error'
  | 'siege'
  | 'victory'
  | 'defeat';

/**
 * Procedural sound effects synthesized with the Web Audio API (no audio assets).
 * Each effect is rate-limited so dense combat does not clip.
 */
export class AudioSystem {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfxBus!: GainNode;
  private ambBus!: GainNode;
  private noise!: AudioBuffer;
  private last = new Map<Sfx, number>();
  private hum: OscillatorNode[] = [];
  volume = { master: 0.7, sfx: 0.8, ambience: 0.4 };
  muted = false;

  /** Must be called from a user gesture (browser autoplay policy). */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.sfxBus = this.ctx.createGain();
    this.ambBus = this.ctx.createGain();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 6;
    this.sfxBus.connect(this.master);
    this.ambBus.connect(this.master);
    this.master.connect(comp).connect(this.ctx.destination);
    const len = this.ctx.sampleRate;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.startAmbience();
    this.applyVolume();
  }

  applyVolume(): void {
    if (!this.ctx) return;
    this.master.gain.value = this.muted ? 0 : this.volume.master;
    this.sfxBus.gain.value = this.volume.sfx;
    this.ambBus.gain.value = this.volume.ambience * 0.25;
  }

  private startAmbience(): void {
    const ctx = this.ctx!;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 220;
    lp.connect(this.ambBus);
    for (const f of [55, 55.7, 82.4]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = 0.12;
      o.connect(g).connect(lp);
      o.start();
      this.hum.push(o);
    }
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 120;
    lfo.connect(lfoGain).connect(lp.frequency);
    lfo.start();
  }

  private tone(freq: number, dur: number, type: OscillatorType, gain: number, slideTo?: number, delay = 0): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.sfxBus);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private burst(dur: number, gain: number, filter: number, type: BiquadFilterType = 'lowpass', sweep?: number): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(filter, t);
    if (sweep) f.frequency.exponentialRampToValueAtTime(sweep, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.sfxBus);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  play(s: Sfx): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const gap: Partial<Record<Sfx, number>> = { sentinel: 0.06, explosion: 0.08, kill: 0.05, longshot: 0.1, pulse: 0.12, siege: 0.15 };
    if (now - (this.last.get(s) ?? -1) < (gap[s] ?? 0.03)) return;
    this.last.set(s, now);
    switch (s) {
      case 'sentinel':
        this.burst(0.05, 0.12, 3200, 'bandpass');
        this.tone(900, 0.04, 'square', 0.03, 400);
        break;
      case 'longshot':
        this.burst(0.35, 0.5, 900, 'lowpass', 120);
        this.tone(90, 0.3, 'sine', 0.35, 40);
        break;
      case 'explosion':
        this.burst(0.5, 0.35, 1400, 'lowpass', 90);
        break;
      case 'siege':
        this.burst(0.3, 0.25, 600, 'lowpass', 100);
        this.tone(140, 0.25, 'sawtooth', 0.06, 60);
        break;
      case 'pulse':
        this.tone(1400, 0.35, 'sine', 0.08, 180);
        this.tone(700, 0.35, 'triangle', 0.05, 90);
        break;
      case 'kill':
        this.tone(520, 0.12, 'square', 0.035, 160);
        this.burst(0.15, 0.1, 2500, 'highpass');
        break;
      case 'build':
        this.tone(440, 0.09, 'triangle', 0.12);
        this.tone(660, 0.09, 'triangle', 0.12, undefined, 0.08);
        this.tone(880, 0.14, 'triangle', 0.12, undefined, 0.16);
        break;
      case 'upgrade':
        this.tone(220, 0.6, 'sawtooth', 0.05, 880);
        [523, 784, 1046, 1568].forEach((f, i) => this.tone(f, 0.22, 'triangle', 0.1, undefined, 0.1 + i * 0.07));
        this.burst(0.5, 0.12, 4000, 'highpass');
        break;
      case 'brownout':
        this.tone(120, 0.5, 'sawtooth', 0.09, 55);
        this.tone(60, 0.5, 'square', 0.05, 40, 0.05);
        break;
      case 'sell':
        this.tone(660, 0.1, 'triangle', 0.1, 330);
        break;
      case 'destroyed':
        this.burst(0.9, 0.6, 800, 'lowpass', 50);
        this.tone(110, 0.7, 'sawtooth', 0.12, 30);
        break;
      case 'alarm':
        for (let i = 0; i < 3; i++) this.tone(780, 0.18, 'square', 0.06, 520, i * 0.24);
        break;
      case 'leak':
        this.tone(200, 0.4, 'sawtooth', 0.15, 70);
        this.burst(0.3, 0.2, 500);
        break;
      case 'linkLost':
        this.tone(1200, 0.06, 'square', 0.05, undefined, 0);
        this.tone(600, 0.12, 'square', 0.05, undefined, 0.07);
        break;
      case 'linkRestored':
        this.tone(600, 0.06, 'sine', 0.06);
        this.tone(1200, 0.1, 'sine', 0.06, undefined, 0.07);
        break;
      case 'waveClear':
        [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.25, 'triangle', 0.09, undefined, i * 0.1));
        break;
      case 'click':
        this.tone(1800, 0.03, 'sine', 0.05);
        break;
      case 'error':
        this.tone(160, 0.15, 'square', 0.07);
        break;
      case 'victory':
        [392, 523, 659, 784, 1046, 1318].forEach((f, i) => this.tone(f, 0.5, 'triangle', 0.1, undefined, i * 0.14));
        break;
      case 'defeat':
        [392, 330, 262, 196].forEach((f, i) => this.tone(f, 0.6, 'sawtooth', 0.08, f * 0.8, i * 0.25));
        break;
    }
  }

  /** Maps simulation events to sounds. */
  handleEvents(events: GameEvent[]): void {
    for (const e of events) {
      switch (e.t) {
        case 'shot':
          if (e.source === 'sentinel') this.play('sentinel');
          else if (e.source === 'longshot') this.play('longshot');
          else if (e.source === 'siege') this.play('siege');
          break;
        case 'impact':
          if (e.kind === 'shell' || e.kind === 'siege') this.play('explosion');
          break;
        case 'pulse':
          this.play('pulse');
          break;
        case 'kill':
          this.play(e.boss ? 'destroyed' : 'kill');
          break;
        case 'built':
          this.play('build');
          break;
        case 'upgraded':
          this.play('upgrade');
          break;
        case 'bossSpawn':
          this.play('alarm');
          break;
        case 'emp':
          this.play('linkLost');
          break;
        case 'power':
          if (e.state === 'brownout') this.play('brownout');
          else if (e.state === 'overcharge') this.play('linkRestored');
          break;
        case 'earlyCall':
          this.play('waveClear');
          break;
        case 'sold':
          this.play('sell');
          break;
        case 'destroyed':
          this.play('destroyed');
          break;
        case 'leak':
          this.play('leak');
          break;
        case 'uplink':
          this.play(e.lost > 0 ? 'linkLost' : 'linkRestored');
          break;
        case 'waveStart':
          this.play('alarm');
          break;
        case 'waveClear':
          this.play('waveClear');
          break;
        case 'victory':
          this.play('victory');
          break;
        case 'defeat':
          this.play('defeat');
          break;
        default:
          break;
      }
    }
  }
}

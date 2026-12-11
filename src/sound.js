// Synthesised sounds (Web Audio): a hushed "shh" for a whisper, bright bells for the Sun,
// glassy chimes for the Moon, a soft puff for a Cloud, a low gong for the Eclipse.
// Everything goes through Play's voice duck (voice-duck.js) and a gentle limiter.
import { createDuckGain } from './voice-duck.js';

export class Sound {
  constructor(enabled = true) { this.enabled = enabled; this.ctx = null; this.noiseBuffer = null; }
  unlock() {
    if (!this.enabled) return;
    if (!this.ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext; if (!AC) return;
      this.ctx = new AC();
      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -14; limiter.ratio.value = 6; limiter.attack.value = 0.004; limiter.release.value = 0.2;
      this.master = this.ctx.createGain(); this.master.gain.value = 0.7;
      this.duck = createDuckGain(this.ctx);
      this.master.connect(this.duck).connect(limiter).connect(this.ctx.destination);
      const n = this.ctx.sampleRate, buffer = this.ctx.createBuffer(1, n, n), data = buffer.getChannelData(0);
      for (let i = 0; i < n; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buffer;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }
  setEnabled(on) { this.enabled = on; if (on) this.unlock(); }
  get ready() { return this.enabled && this.ctx && this.ctx.state === 'running'; }
  tone(freq, { at = 0, dur = 0.3, type = 'sine', gain = 0.2, attack = 0.008, bend = 0 } = {}) {
    if (!this.ready) return;
    const t = this.ctx.currentTime + at, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (bend) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq * bend), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + dur + 0.05);
  }
  noise({ at = 0, dur = 0.4, gain = 0.15, from = 3000, to = 3000, q = 0.8, type = 'bandpass', attack = 0.05 } = {}) {
    if (!this.ready) return;
    const t = this.ctx.currentTime + at, s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    s.buffer = this.noiseBuffer; f.type = type; f.Q.value = q; f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.master); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
  }
  tap() { this.tone(660, { dur: 0.06, type: 'triangle', gain: 0.08 }); }
  point() { this.tone(880, { dur: 0.09, type: 'sine', gain: 0.09 }); this.tone(1320, { at: 0.04, dur: 0.08, gain: 0.05 }); }
  // A whisper: a breathy "shhh" that rises and falls, then a soft bell.
  whisper() {
    this.noise({ dur: 0.55, gain: 0.16, from: 2600, to: 5200, q: 1.4, attack: 0.12 });
    this.tone(1046, { at: 0.42, dur: 0.9, gain: 0.07 }); this.tone(1568, { at: 0.46, dur: 0.7, gain: 0.04 });
  }
  yourTurn() { this.tone(784, { dur: 0.25, type: 'triangle', gain: 0.1 }); this.tone(1175, { at: 0.12, dur: 0.4, type: 'triangle', gain: 0.1 }); }
  reveal(kind, good) {
    if (kind === 'sun') [523, 659, 784, 1046].forEach((f, i) => this.tone(f, { at: i * 0.06, dur: 0.5, type: 'triangle', gain: 0.13 }));
    else if (kind === 'moon') [988, 1319, 1480, 1976].forEach((f, i) => this.tone(f, { at: i * 0.08, dur: 1.1, gain: 0.08 }));
    else if (kind === 'cloud') { this.noise({ dur: 0.5, gain: 0.2, from: 900, to: 300, type: 'lowpass', q: 0.5, attack: 0.03 }); this.tone(196, { dur: 0.4, gain: 0.09, bend: 0.8 }); }
    else if (kind === 'eclipse') {
      this.tone(55, { dur: 2.2, type: 'sine', gain: 0.35, attack: 0.02 }); this.tone(82, { dur: 1.8, type: 'triangle', gain: 0.12 });
      this.noise({ dur: 1.6, gain: 0.12, from: 4000, to: 200, type: 'lowpass', q: 0.7, attack: 0.4 });
      [440, 415, 392, 370].forEach((f, i) => this.tone(f, { at: 0.3 + i * 0.18, dur: 0.5, type: 'triangle', gain: 0.06 }));
    }
    if (good === false && (kind === 'sun' || kind === 'moon')) this.tone(233, { at: 0.2, dur: 0.35, type: 'triangle', gain: 0.07, bend: 0.85 });
  }
  tick(low = false) { this.tone(low ? 1500 : 1200, { dur: 0.05, type: 'square', gain: 0.03 }); }
  win() { [523, 659, 784, 1046, 1319].forEach((f, i) => this.tone(f, { at: i * 0.1, dur: 0.6, type: 'triangle', gain: 0.12 })); this.tone(1568, { at: 0.55, dur: 1.2, gain: 0.08 }); }
  lose() { [392, 349, 311, 262].forEach((f, i) => this.tone(f, { at: i * 0.16, dur: 0.5, type: 'triangle', gain: 0.1 })); }
  react() { this.tone(1046, { dur: 0.1, gain: 0.05 }); }
}

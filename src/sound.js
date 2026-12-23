// The sounds: short CC0 recordings (tools/sounds/build.py packs them into one file), played
// through one gain that ducks under voice chat. No more than a few at a time.
import { createDuckGain } from './voice-duck.js';
import MAP from './sounds/sfx.json';
import ogg from './sounds/sfx.ogg?url';
import m4a from './sounds/sfx.m4a?url';

export class Sound {
  constructor(enabled) { this.enabled = enabled; this.playing = 0; }
  setEnabled(on) { this.enabled = on; if (this.master) this.master.gain.setTargetAtTime(on ? 0.9 : 0, this.ctx.currentTime, 0.02); }
  // Browsers allow sound only after a touch or a key; every handler calls this.
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      try { this.ctx = new AC(); } catch { return; }
      this.master = this.ctx.createGain(); this.master.gain.value = this.enabled ? 0.9 : 0;
      this.master.connect(createDuckGain(this.ctx)).connect(this.ctx.destination);
      this.load();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }
  async load() {
    for (const url of [ogg, m4a]) try { this.buffer = await this.ctx.decodeAudioData(await (await fetch(url)).arrayBuffer()); return; } catch {}
  }
  play(name, { gain = 1, rate = 1, pan = 0, variant, delay = 0 } = {}) {
    const list = MAP[name]; if (!this.buffer || !this.enabled || !list || document.hidden || this.playing > 7) return;
    const [at, dur] = list[variant === undefined ? Math.floor(Math.random() * list.length) : variant % list.length];
    const src = this.ctx.createBufferSource(), g = this.ctx.createGain(); src.buffer = this.buffer; src.playbackRate.value = rate; g.gain.value = gain;
    let out = src.connect(g); if (this.ctx.createStereoPanner) { const p = this.ctx.createStereoPanner(); p.pan.value = pan; out = out.connect(p); }
    out.connect(this.master); this.playing++; src.onended = () => { this.playing--; };
    src.start(this.ctx.currentTime + delay, at, dur);
  }
}
// Every player's bird chirps at its own pitch, so you hear who marks.
export const pitchOf = i => 0.8 * 2 ** (([0, 2, 4, 7, 9, 12, 14, 16, 5, 11][Math.max(0, i)]) / 12 * 0.8);

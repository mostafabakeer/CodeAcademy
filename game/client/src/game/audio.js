// مؤثرات صوتية مولّدة بـ WebAudio — بدون ملفات صوت.
import { SETTINGS_KEY } from './config.js';

export class AudioFX {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.lastShot = 0;
    try {
      const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      this.muted = !!s.muted;
    } catch {
      this.muted = false;
    }
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.5;
      this.master.connect(this.ctx.destination);
      // ضجيج أبيض مُعاد استخدامه
      const len = Math.floor(this.ctx.sampleRate * 0.5);
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      return true;
    } catch {
      return false;
    }
  }

  setMuted(v) {
    this.muted = v;
    if (this.master) this.master.gain.value = v ? 0 : 0.5;
    try {
      const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      s.muted = v;
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
    } catch {
      /* ignore */
    }
  }

  toggle() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  tone({ freq = 440, to = null, dur = 0.12, type = 'sine', vol = 0.2, delay = 0, attack = 0.005 }) {
    if (!this.ensure() || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  noise({ dur = 0.1, vol = 0.2, freq = 1200, q = 1, delay = 0, type = 'bandpass' }) {
    if (!this.ensure() || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, t0);
    filter.frequency.exponentialRampToValueAtTime(Math.max(80, freq * 0.4), t0 + dur);
    filter.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  shoot(weapon = 'plasma') {
    const now = performance.now();
    if (now - this.lastShot < 45) return;
    this.lastShot = now;
    if (weapon === 'rail') {
      this.noise({ dur: 0.16, vol: 0.3, freq: 2400, q: 2 });
      this.tone({ freq: 190, to: 70, dur: 0.2, type: 'sawtooth', vol: 0.14 });
    } else if (weapon === 'scatter') {
      this.noise({ dur: 0.16, vol: 0.32, freq: 900, q: 0.7, type: 'lowpass' });
      this.tone({ freq: 120, to: 60, dur: 0.18, type: 'square', vol: 0.12 });
    } else if (weapon === 'gauntlet') {
      this.tone({ freq: 300, to: 90, dur: 0.14, type: 'sawtooth', vol: 0.18 });
      this.noise({ dur: 0.09, vol: 0.2, freq: 1800, q: 1.2 });
    } else if (weapon === 'grenade') {
      this.tone({ freq: 170, to: 60, dur: 0.22, type: 'triangle', vol: 0.16 });
      this.noise({ dur: 0.12, vol: 0.16, freq: 700, q: 0.6, type: 'lowpass' });
    } else if (weapon === 'arc') {
      this.tone({ freq: 1200, to: 640, dur: 0.07, type: 'square', vol: 0.08 });
      this.noise({ dur: 0.05, vol: 0.08, freq: 4200, q: 2 });
    } else {
      this.tone({ freq: 880, to: 380, dur: 0.09, type: 'square', vol: 0.1 });
      this.noise({ dur: 0.05, vol: 0.1, freq: 3000, q: 1.5 });
    }
  }

  dash() {
    this.noise({ dur: 0.18, vol: 0.16, freq: 2600, q: 0.8 });
    this.tone({ freq: 420, to: 1200, dur: 0.16, type: 'sine', vol: 0.1 });
  }

  hit() {
    this.noise({ dur: 0.07, vol: 0.24, freq: 1500, q: 0.8 });
    this.tone({ freq: 240, to: 120, dur: 0.07, type: 'triangle', vol: 0.12 });
  }
  hurt() {
    this.tone({ freq: 160, to: 80, dur: 0.22, type: 'sawtooth', vol: 0.2 });
    this.noise({ dur: 0.14, vol: 0.18, freq: 500, q: 0.6, type: 'lowpass' });
  }
  kill() {
    this.tone({ freq: 320, to: 160, dur: 0.18, type: 'square', vol: 0.16 });
    this.tone({ freq: 480, to: 960, dur: 0.3, type: 'triangle', vol: 0.16, delay: 0.08 });
  }
  death() {
    this.tone({ freq: 300, to: 60, dur: 0.6, type: 'sawtooth', vol: 0.2 });
    this.noise({ dur: 0.5, vol: 0.16, freq: 600, q: 0.4, type: 'lowpass' });
  }
  correct() {
    [523, 659, 784, 1047].forEach((f, i) =>
      this.tone({ freq: f, dur: 0.14, type: 'triangle', vol: 0.16, delay: i * 0.07 }),
    );
  }
  wrong() {
    [330, 262, 196].forEach((f, i) =>
      this.tone({ freq: f, dur: 0.18, type: 'sawtooth', vol: 0.14, delay: i * 0.1 }),
    );
  }
  pickup() {
    this.tone({ freq: 660, to: 990, dur: 0.1, type: 'sine', vol: 0.12 });
  }
  bank() {
    [392, 523, 659, 880].forEach((f, i) =>
      this.tone({ freq: f, dur: 0.18, type: 'sine', vol: 0.16, delay: i * 0.06 }),
    );
  }
  ui() {
    this.tone({ freq: 720, dur: 0.05, type: 'sine', vol: 0.08 });
  }
  open() {
    this.tone({ freq: 420, to: 720, dur: 0.16, type: 'sine', vol: 0.12 });
  }
  arena() {
    [220, 330, 440, 660].forEach((f, i) =>
      this.tone({ freq: f, dur: 0.5, type: 'sawtooth', vol: 0.12, delay: i * 0.12 }),
    );
  }
  levelUp() {
    [523, 659, 784, 1047, 1319].forEach((f, i) =>
      this.tone({ freq: f, dur: 0.2, type: 'triangle', vol: 0.15, delay: i * 0.07 }),
    );
  }
}

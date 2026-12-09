/**
 * 零依赖 Web Audio API 音效合成器
 */

class SoundManager {
  constructor() {
    this.enabled = true;
    this.ctx = null;
  }

  _ensureCtx() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  _tone(freq, duration, type = 'sine', volume = 0.12, delay = 0) {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  select() {
    this._tone(700, 0.04, 'triangle', 0.075);
  }

  play() {
    this._tone(430, 0.07, 'triangle', 0.11, 0);
    this._tone(600, 0.08, 'triangle', 0.095, 0.04);
  }

  pass() {
    this._tone(250, 0.09, 'sine', 0.075);
  }

  tribute() {
    this._tone(520, 0.09, 'sine', 0.1, 0);
    this._tone(680, 0.12, 'triangle', 0.1, 0.08);
  }

  jiefeng() {
    this._tone(587, 0.1, 'triangle', 0.11, 0);
    this._tone(880, 0.16, 'triangle', 0.11, 0.09);
  }

  bomb() {
    this._tone(135, 0.26, 'sawtooth', 0.17, 0);
    this._tone(92, 0.34, 'square', 0.14, 0.08);
    this._tone(58, 0.4, 'sawtooth', 0.17, 0.16);
  }

  straightFlush() {
    [523, 659, 784, 1046, 1318].forEach((f, i) => {
      this._tone(f, 0.14, 'triangle', 0.12, i * 0.055);
    });
  }

  win() {
    [523, 659, 784, 1046].forEach((f, idx) => {
      this._tone(f, 0.18, 'triangle', 0.12, idx * 0.09);
    });
  }

  lose() {
    [392, 349, 311, 261].forEach((f, idx) => {
      this._tone(f, 0.2, 'sine', 0.1, idx * 0.11);
    });
  }
}

export const sound = new SoundManager();

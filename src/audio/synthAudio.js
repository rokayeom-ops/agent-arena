// Studio AudioBuffer BGM Crossfade + Polyphonic SFX Engine
// Plays locally rendered stereo WAV tracks (zero external API / zero extra cost)

const BGM_TRACKS = {
  lobby: { url: './assets/audio/bgm/bgm_lobby.wav', loop: true, title: 'Protocol Nexus (Lobby)' },
  battle: { url: './assets/audio/bgm/bgm_battle.wav', loop: true, title: 'Neon Overdrive (Battle)' },
  pinch: { url: './assets/audio/bgm/bgm_pinch.wav', loop: true, title: 'Critical Overclock (Pinch)' },
  victory: { url: './assets/audio/bgm/bgm_victory.wav', loop: false, title: 'Protocol Dominated' },
  defeat: { url: './assets/audio/bgm/bgm_defeat.wav', loop: false, title: 'System Offline' }
};

const SFX_FILES = {
  hover: './assets/audio/sfx/sfx_hover.wav',
  click: './assets/audio/sfx/sfx_click.wav',
  error: './assets/audio/sfx/sfx_error.wav',
  battle_start: './assets/audio/sfx/sfx_battle_start.wav',
  skill_lock: './assets/audio/sfx/sfx_skill_lock.wav',
  ult_cutin: './assets/audio/sfx/sfx_ult_cutin.wav',
  cast_charge: './assets/audio/sfx/sfx_cast_charge.wav',
  phone_ring: './assets/audio/sfx/sfx_phone_ring.wav',
  guard_shield: './assets/audio/sfx/sfx_guard_shield.wav',
  hit_light: './assets/audio/sfx/sfx_hit_light.wav',
  hit_heavy: './assets/audio/sfx/sfx_hit_heavy.wav',
  hit_ult: './assets/audio/sfx/sfx_hit_ult.wav',
  slash: './assets/audio/sfx/sfx_slash.wav',
  beam: './assets/audio/sfx/sfx_beam.wav',
  super_eff: './assets/audio/sfx/sfx_super_eff.wav',
  crit: './assets/audio/sfx/sfx_crit.wav',
  buff_heal: './assets/audio/sfx/sfx_buff_heal.wav',
  debuff_glitch: './assets/audio/sfx/sfx_debuff_glitch.wav',
  ko: './assets/audio/sfx/sfx_ko.wav',
  synergy: './assets/audio/sfx/sfx_synergy.wav'
};

class GameAudioEngine {
  constructor() {
    this.ctx = null;
    this.masterLimiter = null;
    this.bgmBus = null;
    this.bgmDuckGain = null;
    this.sfxBus = null;
    this.muted = false;
    this.bgmVol = this._readStoredVol('aa_bgm_vol', 0.48);
    this.sfxVol = this._readStoredVol('aa_sfx_vol', 0.80);

    this.buffers = new Map();
    this.loadingPromises = new Map();

    this.currentBgmKey = null;
    this.currentBgmNode = null;
    this.currentBgmGain = null;
    this.desiredBgmKey = 'lobby';
    this.bgmSeq = 0;
    this.pinchLocked = false;
    this.unlocked = false;
    this.lastHoverAt = 0;

    this._installUnlockHook();
    this._installVisibilityHook();
  }

  _readStoredVol(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return fallback;
      const n = Number(raw);
      return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fallback;
    } catch {
      return fallback;
    }
  }

  _installVisibilityHook() {
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) {
        if (this.ctx.state === 'running') {
          this.ctx.suspend().catch(() => {});
        }
      } else if (!this.muted && (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted')) {
        this.ctx.resume().catch(() => {});
      }
    });
  }

  _installUnlockHook() {
    const unlock = () => {
      if (this.unlocked) return;
      const ctx = this._ensureContext();
      if (!ctx) return;
      this.unlocked = true;
      this.preloadAll();
      if (!this.muted && this.desiredBgmKey) {
        this.playBgm(this.desiredBgmKey);
      }
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('touchend', unlock);
      window.removeEventListener('click', unlock);
      window.removeEventListener('keydown', unlock);
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('touchend', unlock, { passive: true });
    window.addEventListener('click', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
  }

  _ensureContext() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.masterLimiter = this.ctx.createDynamicsCompressor();
      this.masterLimiter.threshold.value = -6;
      this.masterLimiter.knee.value = 12;
      this.masterLimiter.ratio.value = 8;
      this.masterLimiter.attack.value = 0.003;
      this.masterLimiter.release.value = 0.15;
      this.masterLimiter.connect(this.ctx.destination);

      this.bgmBus = this.ctx.createGain();
      this.bgmDuckGain = this.ctx.createGain();
      this.sfxBus = this.ctx.createGain();
      this.bgmBus.gain.value = this.muted ? 0 : this.bgmVol;
      this.bgmDuckGain.gain.value = 1.0;
      this.sfxBus.gain.value = this.muted ? 0 : this.sfxVol;
      this.bgmBus.connect(this.bgmDuckGain);
      this.bgmDuckGain.connect(this.masterLimiter);
      this.sfxBus.connect(this.masterLimiter);
    }
    if (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  duckBgm(targetGain = 0.45, holdSec = 0.45, releaseSec = 0.35) {
    if (!this.ctx || !this.bgmDuckGain || this.muted) return;
    const now = this.ctx.currentTime;
    try {
      this.bgmDuckGain.gain.cancelScheduledValues(now);
      this.bgmDuckGain.gain.setValueAtTime(this.bgmDuckGain.gain.value, now);
      this.bgmDuckGain.gain.linearRampToValueAtTime(targetGain, now + 0.04);
      this.bgmDuckGain.gain.setValueAtTime(targetGain, now + 0.04 + holdSec);
      this.bgmDuckGain.gain.linearRampToValueAtTime(1.0, now + 0.04 + holdSec + releaseSec);
    } catch {}
  }

  async _loadBuffer(key, url) {
    if (this.buffers.has(key)) return this.buffers.get(key);
    if (this.loadingPromises.has(key)) return this.loadingPromises.get(key);

    const ctx = this._ensureContext();
    if (!ctx) return null;

    const p = (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arr);
        this.buffers.set(key, decoded);
        return decoded;
      } catch {
        return null;
      } finally {
        this.loadingPromises.delete(key);
      }
    })();

    this.loadingPromises.set(key, p);
    return p;
  }

  preloadAll() {
    // Preload lightweight SFX lazily; BGM tracks load on demand to avoid decoding spike on first click
    for (const [k, url] of Object.entries(SFX_FILES)) {
      this._loadBuffer(`sfx:${k}`, url);
    }
  }

  setBgmVolume(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return;
    this.bgmVol = Math.max(0, Math.min(1, n));
    try { localStorage.setItem('aa_bgm_vol', String(this.bgmVol)); } catch {}
    if (this.bgmBus && !this.muted) {
      this.bgmBus.gain.setTargetAtTime(this.bgmVol, this.ctx.currentTime, 0.04);
    }
  }

  setSfxVolume(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return;
    this.sfxVol = Math.max(0, Math.min(1, n));
    try { localStorage.setItem('aa_sfx_vol', String(this.sfxVol)); } catch {}
    if (this.sfxBus && !this.muted) {
      this.sfxBus.gain.setTargetAtTime(this.sfxVol, this.ctx.currentTime, 0.04);
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.ctx) {
      const now = this.ctx.currentTime;
      this.bgmBus.gain.setTargetAtTime(this.muted ? 0 : this.bgmVol, now, 0.05);
      this.sfxBus.gain.setTargetAtTime(this.muted ? 0 : this.sfxVol, now, 0.05);
    }
    if (!this.muted && this.desiredBgmKey && !this.currentBgmNode) {
      this.playBgm(this.desiredBgmKey);
    }
    return this.muted;
  }

  getTrackLabel() {
    return BGM_TRACKS[this.currentBgmKey || this.desiredBgmKey]?.title || 'Protocol Nexus';
  }

  async playBgm(key, fadeSec = 0.85) {
    const seq = ++this.bgmSeq;
    this.desiredBgmKey = key;
    if (!this.unlocked) return;
    const info = BGM_TRACKS[key];
    if (!info) return;
    if (this.currentBgmKey === key && this.currentBgmNode) return;

    const ctx = this._ensureContext();
    if (!ctx) return;

    const buf = await this._loadBuffer(`bgm:${key}`, info.url);
    // Abort if desired track or newer playBgm call superseded us while decoding
    if (!buf || seq !== this.bgmSeq || this.desiredBgmKey !== key) return;

    const now = ctx.currentTime;

    // Fade out previous BGM cleanly
    if (this.currentBgmNode && this.currentBgmGain) {
      const oldNode = this.currentBgmNode;
      const oldGain = this.currentBgmGain;
      try {
        oldGain.gain.cancelScheduledValues(now);
        oldGain.gain.setValueAtTime(oldGain.gain.value, now);
        oldGain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
        oldNode.stop(now + fadeSec + 0.05);
      } catch {}
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = info.loop;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(1.0, now + Math.min(fadeSec, info.loop ? fadeSec : 0.08));

    src.connect(gain).connect(this.bgmBus);
    src.start(now);

    this.currentBgmKey = key;
    this.currentBgmNode = src;
    this.currentBgmGain = gain;

    if (!info.loop) {
      src.onended = () => {
        if (this.currentBgmNode === src) {
          this.currentBgmNode = null;
          this.currentBgmKey = null;
        }
      };
    }

    window.dispatchEvent(new CustomEvent('aa-bgm-changed', { detail: { key, title: info.title } }));
  }

  stopBgm(fadeSec = 0.45) {
    this.bgmSeq += 1;
    this.desiredBgmKey = null;
    this.pinchLocked = false;
    if (!this.ctx || !this.currentBgmNode || !this.currentBgmGain) return;
    const now = this.ctx.currentTime;
    const oldNode = this.currentBgmNode;
    const oldGain = this.currentBgmGain;
    this.currentBgmNode = null;
    this.currentBgmKey = null;
    try {
      oldGain.gain.cancelScheduledValues(now);
      oldGain.gain.setValueAtTime(oldGain.gain.value, now);
      oldGain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
      oldNode.stop(now + fadeSec + 0.05);
    } catch {}
  }

  _playSfx(key, { vol = 1.0, rate = 1.0, jitter = 0 } = {}) {
    if (this.muted) return;
    const ctx = this._ensureContext();
    if (!ctx) return;

    const playBuf = (buf) => {
      if (!buf || this.muted) return;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rate + (jitter ? (Math.random() - 0.5) * jitter : 0);
      const g = ctx.createGain();
      g.gain.value = vol;
      src.connect(g).connect(this.sfxBus);
      src.start();
    };

    const cached = this.buffers.get(`sfx:${key}`);
    if (cached) {
      playBuf(cached);
    } else if (SFX_FILES[key]) {
      this._loadBuffer(`sfx:${key}`, SFX_FILES[key]).then(playBuf);
    }
  }

  // ==================== PUBLIC SFX & BGM API ====================

  playHover() {
    const now = performance.now();
    if (now - this.lastHoverAt < 55) return;
    this.lastHoverAt = now;
    this._playSfx('hover', { vol: 0.55, jitter: 0.06 });
  }

  playClick() {
    this._playSfx('click', { vol: 0.78, jitter: 0.04 });
  }

  playError() {
    this._playSfx('error', { vol: 0.85 });
  }

  playBattleStart() {
    this._playSfx('battle_start', { vol: 0.92 });
  }

  playSkillLock(isUltimate = false) {
    if (isUltimate) this._playSfx('ult_cutin', { vol: 0.95 });
    else this._playSfx('skill_lock', { vol: 0.82 });
  }

  playCast(isUltimate = false, vfx = '') {
    if (isUltimate) {
      this.duckBgm(0.42, 0.55, 0.35);
      this._playSfx('ult_cutin', { vol: 0.95 });
    } else if (vfx === 'BEAM') {
      this._playSfx('beam', { vol: 0.82 });
    } else if (vfx === 'DASH_SLASH') {
      this._playSfx('slash', { vol: 0.86, jitter: 0.08 });
    } else {
      this._playSfx('cast_charge', { vol: 0.72, jitter: 0.06 });
    }
  }

  playPhoneRing() {
    this._playSfx('phone_ring', { vol: 0.85 });
  }

  playHit(typeMult = 1.0, crit = false, isUlt = false, vfx = '') {
    if (isUlt) {
      this.duckBgm(0.48, 0.42, 0.32);
      this._playSfx('hit_ult', { vol: 0.98 });
    } else if (vfx === 'DASH_SLASH') {
      this._playSfx('slash', { vol: 0.85, jitter: 0.08 });
      this._playSfx('hit_heavy', { vol: 0.75, jitter: 0.06 });
    } else if (vfx === 'BEAM') {
      this._playSfx('beam', { vol: 0.78 });
      this._playSfx('hit_heavy', { vol: 0.80 });
    } else if (typeMult >= 1.5 || crit) {
      this._playSfx('hit_heavy', { vol: 0.92, jitter: 0.05 });
    } else {
      this._playSfx('hit_light', { vol: 0.85, jitter: 0.08 });
    }

    if (crit) {
      setTimeout(() => this._playSfx('crit', { vol: 0.92 }), 35);
    } else if (typeMult > 1) {
      setTimeout(() => this._playSfx('super_eff', { vol: 0.88 }), 55);
    }
  }

  playShield() {
    this._playSfx('guard_shield', { vol: 0.85 });
  }

  playBuff() {
    this._playSfx('buff_heal', { vol: 0.82 });
  }

  playSynergy() {
    if (this.muted) return;
    this.duckBgm(0.58, 0.45, 0.30);
    this._playSfx('synergy', { vol: 0.90 });
  }

  playDebuff() {
    this._playSfx('debuff_glitch', { vol: 0.85 });
  }

  playKo() {
    this.duckBgm(0.32, 0.75, 0.45);
    this._playSfx('ko', { vol: 1.0 });
  }

  playVictory(won = true) {
    this.playBgm(won ? 'victory' : 'defeat', 0.35);
  }

  startBgm(pinch = false) {
    this.pinchLocked = !!pinch;
    this.playBgm(pinch ? 'pinch' : 'battle', 0.75);
  }

  setBgmPinch(pinch) {
    if (this.pinchLocked) return;
    if (pinch && this.desiredBgmKey === 'battle') {
      this.playBgm('pinch', 0.95);
    } else if (!pinch && this.desiredBgmKey === 'pinch') {
      this.playBgm('battle', 0.95);
    }
  }
}

export const audio = new GameAudioEngine();

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const bgmDir = path.join(rootDir, 'assets', 'audio', 'bgm');
const sfxDir = path.join(rootDir, 'assets', 'audio', 'sfx');
fs.mkdirSync(bgmDir, { recursive: true });
fs.mkdirSync(sfxDir, { recursive: true });

// ==================== DSP CORE UTILITIES ====================

function midiToFreq(m) {
  return 440 * Math.pow(2, (m - 69) / 12);
}

function createStereoBuffer(seconds, sampleRate) {
  const len = Math.max(1, Math.round(seconds * sampleRate));
  return {
    sampleRate,
    length: len,
    L: new Float32Array(len),
    R: new Float32Array(len)
  };
}

function addSample(buf, idx, l, r, loop = false) {
  let i = idx;
  if (loop) {
    i = ((i % buf.length) + buf.length) % buf.length;
  } else if (i < 0 || i >= buf.length) {
    return;
  }
  buf.L[i] += l;
  buf.R[i] += r;
}

// Deterministic PRNG for clean reproducible percussion/noise
let seed = 133742;
function rand() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
function noise() {
  return rand() * 2 - 1;
}

// ADSR envelope
function envADSR(t, dur, a, d, s, r) {
  if (t < 0) return 0;
  if (t < a) return t / Math.max(0.0005, a);
  if (t < a + d) return 1 - (1 - s) * ((t - a) / Math.max(0.0005, d));
  if (t < dur) return s;
  const rt = t - dur;
  if (rt < r) return s * (1 - rt / Math.max(0.0005, r));
  return 0;
}

// PolyBLEP residual for anti-aliased saw/square transitions
function polyBlep(t, dt) {
  if (dt <= 0) return 0;
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

// Band-limited PolyBLEP saw / square / tri oscillators
function oscSaw(phase, dt = 0) {
  const p = phase - Math.floor(phase);
  let v = 2 * p - 1;
  if (dt > 0) v -= polyBlep(p, dt);
  return v;
}
function oscSquare(phase, pw = 0.5, dt = 0) {
  const p = phase - Math.floor(phase);
  let v = p < pw ? 1 : -1;
  if (dt > 0) {
    v += polyBlep(p, dt);
    const p2 = p - pw < 0 ? p - pw + 1 : p - pw;
    v -= polyBlep(p2, dt);
  }
  return v;
}
function oscTri(phase) {
  const p = phase - Math.floor(phase);
  return 1 - 4 * Math.abs(p - 0.5);
}

// Rich Stereo Supersaw / Pad / Lead voice with 2-pole Cytomic SVF low-pass filter
function addSynthNote(buf, startSec, durSec, midi, opts = {}) {
  const {
    vol = 0.22,
    pan = 0,
    voices = 3,
    detuneCents = 10,
    wave = 'saw',
    attack = 0.015,
    decay = 0.14,
    sustain = 0.65,
    release = 0.18,
    cutoffStart = 4200,
    cutoffEnd = 1200,
    filterQ = 0.82,
    sidechainBeat = 0, // beat duration in sec if sidechained
    sidechainAmt = 0,
    loop = false
  } = opts;

  const sr = buf.sampleRate;
  const totalSec = durSec + release;
  const nSamples = Math.floor(totalSec * sr);
  const startIdx = Math.floor(startSec * sr);
  const baseFreq = midiToFreq(midi);

  const phases = new Float64Array(voices);
  const freqs = new Float64Array(voices);
  const panL = new Float32Array(voices);
  const panR = new Float32Array(voices);

  for (let v = 0; v < voices; v++) {
    const norm = voices === 1 ? 0 : (v / (voices - 1)) * 2 - 1; // -1..+1
    freqs[v] = baseFreq * Math.pow(2, (norm * detuneCents) / 1200);
    phases[v] = rand(); // smooth phase spread avoids huge initial spike
    const vp = Math.max(-1, Math.min(1, pan + norm * 0.45));
    panL[v] = Math.cos(((vp + 1) * Math.PI) / 4);
    panR[v] = Math.sin(((vp + 1) * Math.PI) / 4);
  }

  // 2-pole State Variable Filter (SVF) integrator states per stereo channel
  let ic1eqL = 0, ic2eqL = 0;
  let ic1eqR = 0, ic2eqR = 0;
  const kDamp = 1 / Math.max(0.5, filterQ);
  const invV = 1 / Math.sqrt(voices);

  for (let i = 0; i < nSamples; i++) {
    const t = i / sr;
    const e = envADSR(t, durSec, attack, decay, sustain, release);
    if (e <= 0.0001) continue;

    // Smooth sidechain ducking with 5ms down-ramp (eliminates beat-boundary clicks)
    let sc = 1.0;
    if (sidechainBeat > 0 && sidechainAmt > 0) {
      const absT = startSec + t;
      const tInBeat = absT % sidechainBeat;
      const attackSec = Math.min(0.005, sidechainBeat * 0.05);
      const releaseEnd = sidechainBeat * 0.38;
      if (tInBeat < attackSec) {
        const r = 0.5 - 0.5 * Math.cos((tInBeat / attackSec) * Math.PI);
        sc = 1.0 - sidechainAmt * r;
      } else if (tInBeat < releaseEnd) {
        const u = (tInBeat - attackSec) / Math.max(0.001, releaseEnd - attackSec);
        const duck = Math.sin(u * (Math.PI / 2));
        sc = (1 - sidechainAmt) + sidechainAmt * duck;
      }
    }

    let sL = 0, sR = 0;
    for (let v = 0; v < voices; v++) {
      const dtPhase = freqs[v] / sr;
      phases[v] += dtPhase;
      let s = 0;
      if (wave === 'saw') s = oscSaw(phases[v], dtPhase);
      else if (wave === 'square') s = oscSquare(phases[v], 0.42, dtPhase);
      else if (wave === 'tri') s = oscTri(phases[v]);
      else s = Math.sin(phases[v] * Math.PI * 2);
      sL += s * panL[v];
      sR += s * panR[v];
    }

    // 2-pole TPT State Variable Filter (lowpass output)
    const frac = Math.min(1, t / Math.max(0.05, durSec));
    const cutoff = Math.max(90, Math.min(sr * 0.42, cutoffStart + (cutoffEnd - cutoffStart) * frac));
    const gFilt = Math.tan((Math.PI * cutoff) / sr);
    const a1 = 1 / (1 + gFilt * (gFilt + kDamp));
    const a2 = gFilt * a1;
    const a3 = gFilt * a2;

    const v3L = sL - ic2eqL;
    const v1L = a1 * ic1eqL + a2 * v3L;
    const v2L = ic2eqL + a2 * ic1eqL + a3 * v3L;
    ic1eqL = 2 * v1L - ic1eqL;
    ic2eqL = 2 * v2L - ic2eqL;

    const v3R = sR - ic2eqR;
    const v1R = a1 * ic1eqR + a2 * v3R;
    const v2R = ic2eqR + a2 * ic1eqR + a3 * v3R;
    ic1eqR = 2 * v1R - ic1eqR;
    ic2eqR = 2 * v2R - ic2eqR;

    const g = e * vol * invV * sc;
    addSample(buf, startIdx + i, v2L * g, v2R * g, loop);
  }
}

// Punchy 909/EDM Kick
function addKick(buf, startSec, vol = 0.62, loop = false) {
  const sr = buf.sampleRate;
  const dur = 0.30;
  const n = Math.floor(dur * sr);
  const startIdx = Math.floor(startSec * sr);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const freq = 46 + 135 * Math.exp(-t * 36);
    phase += freq / sr;
    const amp = Math.exp(-t * 9.5);
    const click = t < 0.008 ? (1 - t / 0.008) * 0.45 * noise() : 0;
    const s = (Math.sin(phase * Math.PI * 2) * amp + click) * vol;
    addSample(buf, startIdx + i, s, s, loop);
  }
}

// Layered Cyberpunk Snare / Clap
function addSnare(buf, startSec, vol = 0.36, loop = false) {
  const sr = buf.sampleRate;
  const dur = 0.24;
  const n = Math.floor(dur * sr);
  const startIdx = Math.floor(startSec * sr);
  let phase = 0;
  let hp = 0;
  let prevN = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const bodyFreq = 185 + 95 * Math.exp(-t * 40);
    phase += bodyFreq / sr;
    const body = Math.sin(phase * Math.PI * 2) * Math.exp(-t * 22) * 0.55;
    const rawN = noise();
    hp = 0.72 * (hp + rawN - prevN);
    prevN = rawN;
    const snap = hp * Math.exp(-t * 14) * 0.85;
    const s = (body + snap) * vol;
    addSample(buf, startIdx + i, s * 0.98, s * 1.02, loop);
  }
}

// Soft Rimshot for Lobby
function addRim(buf, startSec, vol = 0.22, loop = false) {
  const sr = buf.sampleRate;
  const n = Math.floor(0.08 * sr);
  const startIdx = Math.floor(startSec * sr);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const s = (Math.sin(t * 2 * Math.PI * 820) * 0.6 + noise() * 0.4) * Math.exp(-t * 65) * vol;
    addSample(buf, startIdx + i, s * 0.9, s * 1.1, loop);
  }
}

// Crisp Hi-Hat (Closed / Open)
function addHat(buf, startSec, vol = 0.14, open = false, pan = 0.15, loop = false) {
  const sr = buf.sampleRate;
  const dur = open ? 0.22 : 0.055;
  const n = Math.floor(dur * sr);
  const startIdx = Math.floor(startSec * sr);
  let prev = 0;
  const pL = Math.cos(((pan + 1) * Math.PI) / 4);
  const pR = Math.sin(((pan + 1) * Math.PI) / 4);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const wn = noise();
    const hp = wn - prev * 0.85;
    prev = wn;
    const amp = Math.exp(-t * (open ? 12 : 55));
    const s = hp * amp * vol;
    addSample(buf, startIdx + i, s * pL, s * pR, loop);
  }
}

// Crash Cymbal on major transitions
function addCrash(buf, startSec, vol = 0.18, loop = false) {
  const sr = buf.sampleRate;
  const dur = 1.4;
  const n = Math.floor(dur * sr);
  const startIdx = Math.floor(startSec * sr);
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const wn = noise();
    const hp = wn - prev * 0.8;
    prev = wn;
    const s = hp * Math.exp(-t * 2.6) * vol;
    addSample(buf, startIdx + i, s * 0.9, s * 1.1, loop);
  }
}

// Stereo Ping-Pong Delay + Schroeder Comb Reverb (Seamless wrap for loopable BGM!)
function applyStereoSpace(buf, { delaySec = 0.28, delayMix = 0.18, reverbMix = 0.20, loop = false } = {}) {
  const sr = buf.sampleRate;
  const len = buf.length;
  const outL = new Float32Array(buf.L);
  const outR = new Float32Array(buf.R);

  // Ping-pong delay taps
  if (delayMix > 0) {
    const d1 = Math.round(delaySec * sr);
    const d2 = Math.round(delaySec * 2 * sr);
    for (let i = 0; i < len; i++) {
      const idx1 = loop ? (i + d1) % len : i + d1;
      const idx2 = loop ? (i + d2) % len : i + d2;
      if (idx1 < len) {
        outL[idx1] += buf.R[i] * delayMix;
        outR[idx1] += buf.L[i] * delayMix * 0.92;
      }
      if (idx2 < len) {
        outL[idx2] += buf.L[i] * delayMix * 0.45;
        outR[idx2] += buf.R[i] * delayMix * 0.45;
      }
    }
  }

  // Lush stereo comb reverb with 2-pass wrap-around tail for seamless looping BGM
  if (reverbMix > 0) {
    const tapsL = [0.0297, 0.0371, 0.0411, 0.0437].map(s => Math.max(1, Math.round(s * sr)));
    const tapsR = [0.0311, 0.0389, 0.0427, 0.0463].map(s => Math.max(1, Math.round(s * sr)));
    const revL = new Float32Array(len);
    const revR = new Float32Array(len);
    const passes = loop ? 2 : 1;

    for (let k = 0; k < tapsL.length; k++) {
      const dL = tapsL[k];
      const dR = tapsR[k];
      const decay = 0.56 - k * 0.04;
      const ringL = new Float32Array(dL);
      const ringR = new Float32Array(dR);
      let pL = 0, pR = 0;

      for (let pass = 0; pass < passes; pass++) {
        const record = pass === passes - 1;
        for (let i = 0; i < len; i++) {
          const yL = ringL[pL];
          const yR = ringR[pR];
          ringL[pL] = buf.L[i] + yL * decay;
          ringR[pR] = buf.R[i] + yR * decay;
          pL = (pL + 1) % dL;
          pR = (pR + 1) % dR;
          if (record) {
            revL[i] += yL * 0.25;
            revR[i] += yR * 0.25;
          }
        }
      }
    }
    for (let i = 0; i < len; i++) {
      outL[i] += revL[i] * reverbMix;
      outR[i] += revR[i] * reverbMix;
    }
  }

  buf.L = outL;
  buf.R = outR;
}

// Soft mastering limiter + Peak normalize + Write 16-bit Stereo WAV
function writeWav(filePath, buf, targetPeak = 0.88) {
  let maxAbs = 0.0001;
  for (let i = 0; i < buf.length; i++) {
    // Gentle analog warm soft-clip
    buf.L[i] = Math.tanh(buf.L[i] * 1.15);
    buf.R[i] = Math.tanh(buf.R[i] * 1.15);
    const a = Math.max(Math.abs(buf.L[i]), Math.abs(buf.R[i]));
    if (a > maxAbs) maxAbs = a;
  }
  const norm = targetPeak / maxAbs;

  const numChannels = 2;
  const bitsPerSample = 16;
  const dataBytes = buf.length * numChannels * 2;
  const out = Buffer.alloc(44 + dataBytes);

  out.write('RIFF', 0);
  out.writeUInt32LE(36 + dataBytes, 4);
  out.write('WAVE', 8);
  out.write('fmt ', 12);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20); // PCM
  out.writeUInt16LE(numChannels, 22);
  out.writeUInt32LE(buf.sampleRate, 24);
  out.writeUInt32LE(buf.sampleRate * numChannels * 2, 28);
  out.writeUInt16LE(numChannels * 2, 32);
  out.writeUInt16LE(bitsPerSample, 34);
  out.write('data', 36);
  out.writeUInt32LE(dataBytes, 40);

  let ptr = 44;
  for (let i = 0; i < buf.length; i++) {
    const l = Math.max(-1, Math.min(1, buf.L[i] * norm));
    const r = Math.max(-1, Math.min(1, buf.R[i] * norm));
    out.writeInt16LE(Math.round(l * 32767), ptr);
    out.writeInt16LE(Math.round(r * 32767), ptr + 2);
    ptr += 4;
  }
  fs.writeFileSync(filePath, out);
  console.log(`Rendered ${path.basename(filePath)} (${(out.length / 1024).toFixed(1)} KB, ${(buf.length / buf.sampleRate).toFixed(2)}s)`);
}

// ==================== BGM 1: PROTOCOL NEXUS (Lobby, 108 BPM, D Minor) ====================
function renderBgmLobby() {
  const sr = 32000;
  const bpm = 108;
  const beat = 60 / bpm;
  const bar = beat * 4;
  const totalBars = 16;
  const buf = createStereoBuffer(bar * totalBars, sr);

  // D minor atmospheric progression (4 bars per cycle × 4 = 16 bars)
  const chords = [
    { root: 38, notes: [50, 57, 60, 64, 65] }, // Dm9
    { root: 34, notes: [46, 53, 57, 60, 62] }, // Bbmaj9
    { root: 43, notes: [55, 58, 62, 65, 69] }, // Gm9
    { root: 45, notes: [57, 61, 64, 67, 69] }  // A7
  ];

  // Atmospheric cyber melody for bars 8..15
  const melody = [
    // bar 0 (Dm)
    [0, 1.5, 74], [1.5, 0.5, 76], [2, 1.0, 77], [3, 1.0, 76],
    // bar 1 (Bb)
    [4, 1.5, 74], [5.5, 0.5, 72], [6, 2.0, 69],
    // bar 2 (Gm)
    [8, 1.0, 70], [9, 1.0, 72], [10, 1.0, 74], [11, 1.0, 77],
    // bar 3 (A7)
    [12, 2.5, 76], [14.5, 0.75, 74], [15.25, 0.75, 73]
  ];

  for (let b = 0; b < totalBars; b++) {
    const ch = chords[b % 4];
    const tBar = b * bar;

    // Lush Stereo Cyber Pad
    for (const n of ch.notes) {
      addSynthNote(buf, tBar, bar * 0.96, n, {
        vol: 0.085, voices: 4, detuneCents: 14, wave: 'saw',
        attack: 0.28, decay: 0.4, sustain: 0.72, release: 0.55,
        cutoffStart: 1400, cutoffEnd: 900, sidechainBeat: beat, sidechainAmt: 0.35, loop: true
      });
    }

    // Deep pulsing 8th-note sub-bass
    for (let e = 0; e < 8; e++) {
      const oct = (e === 3 || e === 7) ? 12 : 0;
      addSynthNote(buf, tBar + e * (beat / 2), beat * 0.44, ch.root + oct, {
        vol: 0.24, voices: 2, detuneCents: 6, wave: 'saw',
        attack: 0.008, decay: 0.12, sustain: 0.45, release: 0.06,
        cutoffStart: 620, cutoffEnd: 240, sidechainBeat: beat, sidechainAmt: 0.45, loop: true
      });
    }

    // Shimmering 16th-note Cyber Arp
    const arpPool = [ch.notes[0] + 12, ch.notes[1] + 12, ch.notes[2] + 12, ch.notes[3] + 12, ch.notes[4] + 12];
    for (let s = 0; s < 16; s++) {
      if (s % 4 === 2 && b < 4) continue;
      const n = arpPool[(s + b) % arpPool.length];
      addSynthNote(buf, tBar + s * (beat / 4), beat * 0.22, n, {
        vol: 0.075, pan: ((s % 2 === 0 ? -1 : 1) * 0.48), voices: 2, detuneCents: 7, wave: 'tri',
        attack: 0.005, decay: 0.10, sustain: 0.2, release: 0.14,
        cutoffStart: 4200, cutoffEnd: 1600, loop: true
      });
    }

    // Subtle heartbeat Cyber Drums
    addKick(buf, tBar + 0 * beat, 0.45, true);
    addKick(buf, tBar + 2.5 * beat, 0.36, true);
    if (b >= 4) {
      addRim(buf, tBar + 1 * beat, 0.18, true);
      addRim(buf, tBar + 3 * beat, 0.20, true);
      for (let h = 0; h < 8; h++) {
        addHat(buf, tBar + h * (beat / 2), h % 2 === 0 ? 0.07 : 0.11, h === 6, 0.25, true);
      }
    }
  }

  // Add ethereal melody in bars 8..15
  for (let rep = 0; rep < 2; rep++) {
    const baseBeat = (8 + rep * 4) * 4;
    for (const [bOff, durB, note] of melody) {
      addSynthNote(buf, (baseBeat + bOff) * beat, durB * beat * 0.92, note + (rep === 1 ? 0 : 0), {
        vol: 0.14, pan: -0.12, voices: 3, detuneCents: 11, wave: 'saw',
        attack: 0.03, decay: 0.18, sustain: 0.65, release: 0.28,
        cutoffStart: 3200, cutoffEnd: 1400, loop: true
      });
    }
  }

  applyStereoSpace(buf, { delaySec: beat * 0.75, delayMix: 0.24, reverbMix: 0.28, loop: true });
  writeWav(path.join(bgmDir, 'bgm_lobby.wav'), buf, 0.84);
}

// ==================== BGM 2: NEON OVERDRIVE (Battle, 136 BPM, F Minor) ====================
function renderBgmBattle() {
  const sr = 32000;
  const bpm = 136;
  const beat = 60 / bpm;
  const bar = beat * 4;
  const totalBars = 16;
  const buf = createStereoBuffer(bar * totalBars, sr);

  // 16-bar Epic Battle Progression (Section A: 0-7, Section B Chorus: 8-15)
  const prog = [
    { root: 41, chord: [53, 56, 60, 65] }, // Fm
    { root: 37, chord: [49, 53, 56, 61] }, // Db
    { root: 39, chord: [51, 55, 58, 63] }, // Eb
    { root: 36, chord: [48, 51, 55, 60] }, // Cm
    { root: 41, chord: [53, 56, 60, 65] }, // Fm
    { root: 37, chord: [49, 53, 56, 61] }, // Db
    { root: 34, chord: [46, 49, 53, 58] }, // Bbm
    { root: 36, chord: [48, 52, 55, 58] }, // C7

    // Section B: Soaring Hero Chorus
    { root: 37, chord: [49, 53, 56, 61] }, // Db
    { root: 39, chord: [51, 55, 58, 63] }, // Eb
    { root: 41, chord: [53, 56, 60, 65] }, // Fm
    { root: 44, chord: [56, 60, 63, 68] }, // Ab
    { root: 37, chord: [49, 53, 56, 61] }, // Db
    { root: 39, chord: [51, 55, 58, 63] }, // Eb
    { root: 36, chord: [48, 53, 55, 60] }, // Csus4
    { root: 36, chord: [48, 52, 55, 60] }  // C7
  ];

  // Heroic Supersaw Lead Melody (beat offset, duration in beats, midi)
  const leadA = [
    [0, 0.75, 77], [0.75, 0.75, 75], [1.5, 0.5, 72], [2, 1.0, 77], [3, 0.5, 79], [3.5, 0.5, 80],
    [4, 1.5, 80], [5.5, 0.5, 79], [6, 1.0, 77], [7, 1.0, 75],
    [8, 0.75, 75], [8.75, 0.75, 74], [9.5, 0.5, 70], [10, 1.0, 75], [11, 1.0, 77],
    [12, 2.0, 72], [14, 1.0, 70], [15, 1.0, 72],

    [16, 0.75, 77], [16.75, 0.75, 75], [17.5, 0.5, 72], [18, 1.0, 80], [19, 1.0, 82],
    [20, 1.5, 84], [21.5, 0.5, 82], [22, 1.0, 80], [23, 1.0, 77],
    [24, 1.0, 77], [25, 0.5, 79], [25.5, 0.5, 80], [26, 1.0, 77], [27, 1.0, 74],
    [28, 2.0, 76], [30, 0.5, 72], [30.5, 0.5, 76], [31, 1.0, 79]
  ];

  const leadB = [
    [32, 1.5, 80], [33.5, 0.5, 82], [34, 1.0, 84], [35, 1.0, 80],
    [36, 1.5, 82], [37.5, 0.5, 84], [38, 1.0, 85], [39, 1.0, 82],
    [40, 1.5, 84], [41.5, 0.5, 80], [42, 1.0, 77], [43, 1.0, 80],
    [44, 1.5, 87], [45.5, 0.5, 85], [46, 1.0, 84], [47, 1.0, 82],

    [48, 1.5, 80], [49.5, 0.5, 82], [50, 1.0, 84], [51, 1.0, 85],
    [52, 1.5, 82], [53.5, 0.5, 80], [54, 1.0, 79], [55, 1.0, 75],
    [56, 2.0, 77], [58, 1.0, 79], [59, 1.0, 80],
    [60, 1.5, 79], [61.5, 0.5, 76], [62, 1.0, 72], [63, 1.0, 76]
  ];

  for (let b = 0; b < totalBars; b++) {
    const ch = prog[b];
    const tBar = b * bar;
    const isChorus = b >= 8;

    // Crash on section starts
    if (b === 0 || b === 8) addCrash(buf, tBar, 0.16, true);

    // Driving Drum Pattern
    addKick(buf, tBar + 0 * beat, 0.58, true);
    addKick(buf, tBar + 1 * beat, isChorus ? 0.52 : 0.44, true);
    addKick(buf, tBar + 2 * beat, 0.56, true);
    addKick(buf, tBar + 3 * beat, isChorus ? 0.52 : 0.44, true);
    if (b % 2 === 1) addKick(buf, tBar + 3.5 * beat, 0.42, true);

    addSnare(buf, tBar + 1 * beat, 0.36, true);
    addSnare(buf, tBar + 3 * beat, 0.38, true);
    if (b === 7 || b === 15) {
      // Energetic Snare Fill into next section!
      addSnare(buf, tBar + 3.25 * beat, 0.25, true);
      addSnare(buf, tBar + 3.5 * beat, 0.30, true);
      addSnare(buf, tBar + 3.75 * beat, 0.36, true);
    }

    for (let h = 0; h < 16; h++) {
      if (h % 2 === 0 || isChorus) {
        addHat(buf, tBar + h * (beat / 4), h % 4 === 2 ? 0.14 : 0.08, h === 14, h % 2 === 0 ? -0.2 : 0.25, true);
      }
    }

    // Pumping Sidechained Octave Synth Bass (16th notes)
    for (let s = 0; s < 16; s++) {
      const oct = (s % 4 === 2 || s % 4 === 3) ? 12 : 0;
      addSynthNote(buf, tBar + s * (beat / 4), beat * 0.21, ch.root + oct, {
        vol: 0.26, voices: 2, detuneCents: 8, wave: 'saw',
        attack: 0.004, decay: 0.08, sustain: 0.4, release: 0.03,
        cutoffStart: isChorus ? 1600 : 1150, cutoffEnd: 350,
        sidechainBeat: beat, sidechainAmt: 0.62, loop: true
      });
    }

    // Epic Supersaw Brass Chord Stabs
    const stabBeats = isChorus ? [0, 1.5, 3] : [0, 2.5];
    for (const sb of stabBeats) {
      for (const n of ch.chord) {
        addSynthNote(buf, tBar + sb * beat, beat * (isChorus ? 0.85 : 0.65), n, {
          vol: isChorus ? 0.095 : 0.075, voices: 4, detuneCents: 15, wave: 'saw',
          attack: 0.012, decay: 0.16, sustain: 0.55, release: 0.16,
          cutoffStart: isChorus ? 3800 : 2400, cutoffEnd: 1100,
          sidechainBeat: beat, sidechainAmt: 0.45, loop: true
        });
      }
    }

    // High-Tech 16th-Note Arpeggiator
    for (let s = 0; s < 16; s++) {
      const n = ch.chord[s % ch.chord.length] + 12;
      addSynthNote(buf, tBar + s * (beat / 4), beat * 0.18, n, {
        vol: isChorus ? 0.075 : 0.055, pan: (s % 2 === 0 ? -0.55 : 0.55), voices: 1, wave: 'square',
        attack: 0.004, decay: 0.06, sustain: 0.2, release: 0.06,
        cutoffStart: 3200, cutoffEnd: 1200, loop: true
      });
    }
  }

  // Render Lead Melodies A + B
  for (const [bOff, durB, note] of [...leadA, ...leadB]) {
    const isB = bOff >= 32;
    addSynthNote(buf, bOff * beat, durB * beat * 0.9, note, {
      vol: isB ? 0.21 : 0.18, pan: 0.06, voices: 5, detuneCents: 13, wave: 'saw',
      attack: 0.01, decay: 0.12, sustain: 0.72, release: 0.14,
      cutoffStart: isB ? 5600 : 4400, cutoffEnd: 2200, loop: true
    });
  }

  applyStereoSpace(buf, { delaySec: beat * 0.5, delayMix: 0.16, reverbMix: 0.18, loop: true });
  writeWav(path.join(bgmDir, 'bgm_battle.wav'), buf, 0.90);
}

// ==================== BGM 3: CRITICAL OVERCLOCK (Pinch HP <= 30%, 152 BPM, F# Minor) ====================
function renderBgmPinch() {
  const sr = 32000;
  const bpm = 152;
  const beat = 60 / bpm;
  const bar = beat * 4;
  const totalBars = 8;
  const buf = createStereoBuffer(bar * totalBars, sr);

  const prog = [
    { root: 42, chord: [54, 57, 61, 66] }, // F#m
    { root: 38, chord: [50, 54, 57, 62] }, // D
    { root: 40, chord: [52, 56, 59, 64] }, // E
    { root: 37, chord: [49, 53, 56, 61] }  // C#7
  ];

  const riff = [
    [0, 0.5, 78], [0.5, 0.5, 81], [1, 0.5, 85], [1.5, 0.5, 83], [2, 0.5, 81], [2.5, 0.5, 78], [3, 1.0, 81],
    [4, 0.5, 81], [4.5, 0.5, 85], [5, 0.5, 86], [5.5, 0.5, 85], [6, 1.0, 81], [7, 1.0, 78],
    [8, 0.5, 80], [8.5, 0.5, 83], [9, 0.5, 88], [9.5, 0.5, 86], [10, 1.0, 83], [11, 1.0, 80],
    [12, 0.75, 85], [12.75, 0.75, 83], [13.5, 0.5, 81], [14, 1.0, 80], [15, 1.0, 77]
  ];

  for (let b = 0; b < totalBars; b++) {
    const ch = prog[b % 4];
    const tBar = b * bar;
    if (b === 0 || b === 4) addCrash(buf, tBar, 0.17, true);

    // Urgent Fast Drums
    for (let k = 0; k < 4; k++) addKick(buf, tBar + k * beat, 0.60, true);
    addKick(buf, tBar + 2.5 * beat, 0.45, true);
    addSnare(buf, tBar + 1 * beat, 0.38, true);
    addSnare(buf, tBar + 3 * beat, 0.40, true);
    for (let h = 0; h < 16; h++) addHat(buf, tBar + h * (beat / 4), h % 4 === 2 ? 0.14 : 0.08, h === 14, 0.15, true);

    // Acid Resonant 16th Bass
    for (let s = 0; s < 16; s++) {
      const oct = (s % 2 === 1) ? 12 : 0;
      const sweep = 900 + Math.sin((b * 16 + s) * 0.25) * 650;
      addSynthNote(buf, tBar + s * (beat / 4), beat * 0.2, ch.root + oct, {
        vol: 0.28, voices: 2, detuneCents: 9, wave: 'saw',
        attack: 0.003, decay: 0.07, sustain: 0.35, release: 0.02,
        cutoffStart: sweep + 700, cutoffEnd: sweep * 0.4,
        sidechainBeat: beat, sidechainAmt: 0.6, loop: true
      });
    }

    // Tension Cyber Alarm Pulse
    for (const n of ch.chord) {
      addSynthNote(buf, tBar, bar * 0.45, n, {
        vol: 0.08, voices: 3, detuneCents: 14, wave: 'saw',
        attack: 0.01, decay: 0.15, sustain: 0.4, release: 0.1,
        cutoffStart: 3200, cutoffEnd: 1000, loop: true
      });
    }
  }

  for (let rep = 0; rep < 2; rep++) {
    for (const [bOff, durB, note] of riff) {
      addSynthNote(buf, (rep * 16 + bOff) * beat, durB * beat * 0.85, note + (rep === 1 ? 0 : 0), {
        vol: 0.20, voices: 5, detuneCents: 14, wave: 'saw',
        attack: 0.008, decay: 0.1, sustain: 0.65, release: 0.12,
        cutoffStart: 5800, cutoffEnd: 2400, loop: true
      });
    }
  }

  applyStereoSpace(buf, { delaySec: beat * 0.5, delayMix: 0.15, reverbMix: 0.16, loop: true });
  writeWav(path.join(bgmDir, 'bgm_pinch.wav'), buf, 0.90);
}

// ==================== BGM 4 & 5: VICTORY FANFARE & DEFEAT JINGLE ====================
function renderBgmVictory() {
  const sr = 32000;
  const buf = createStereoBuffer(5.2, sr);
  const fanfare = [
    [0.00, 0.18, 72], [0.20, 0.18, 77], [0.40, 0.18, 79], [0.60, 0.24, 81],
    [0.92, 0.20, 79], [1.16, 2.40, 84] // C6 Triumph!
  ];
  addCrash(buf, 0.0, 0.22);
  addCrash(buf, 1.16, 0.26);
  addKick(buf, 0.0, 0.55);
  addKick(buf, 0.60, 0.50);
  addKick(buf, 1.16, 0.65);

  for (const [t, d, n] of fanfare) {
    addSynthNote(buf, t, d, n, {
      vol: 0.28, voices: 5, detuneCents: 12, wave: 'saw',
      attack: 0.012, decay: 0.15, sustain: 0.75, release: 0.7,
      cutoffStart: 5200, cutoffEnd: 2400
    });
  }
  // Fmaj9 Glorious Chord at 1.16s
  for (const n of [41, 53, 57, 60, 64, 67, 72]) {
    addSynthNote(buf, 1.16, 2.6, n, {
      vol: 0.11, voices: 4, detuneCents: 14, wave: 'saw',
      attack: 0.04, decay: 0.4, sustain: 0.65, release: 1.2,
      cutoffStart: 3600, cutoffEnd: 1100
    });
  }
  // Sparkling ascending cyber arp
  [65, 69, 72, 76, 77, 81, 84, 88, 89].forEach((n, i) => {
    addSynthNote(buf, 1.22 + i * 0.09, 0.22, n, {
      vol: 0.11, pan: -0.6 + (i / 8) * 1.2, voices: 2, wave: 'tri',
      attack: 0.005, decay: 0.1, sustain: 0.3, release: 0.35
    });
  });

  applyStereoSpace(buf, { delaySec: 0.22, delayMix: 0.22, reverbMix: 0.30 });
  writeWav(path.join(bgmDir, 'bgm_victory.wav'), buf, 0.88);
}

function renderBgmDefeat() {
  const sr = 32000;
  const buf = createStereoBuffer(3.8, sr);
  const notes = [[0.0, 0.45, 69], [0.48, 0.45, 65], [0.96, 0.45, 64], [1.45, 1.6, 62]];
  for (const [t, d, n] of notes) {
    addSynthNote(buf, t, d, n, {
      vol: 0.22, voices: 4, detuneCents: 16, wave: 'saw',
      attack: 0.03, decay: 0.2, sustain: 0.55, release: 0.65,
      cutoffStart: 1800, cutoffEnd: 420
    });
  }
  for (const n of [38, 50, 53, 57, 60]) {
    addSynthNote(buf, 1.45, 1.5, n, {
      vol: 0.10, voices: 3, detuneCents: 14, wave: 'saw',
      attack: 0.08, decay: 0.3, sustain: 0.5, release: 0.8,
      cutoffStart: 900, cutoffEnd: 260
    });
  }
  applyStereoSpace(buf, { delaySec: 0.32, delayMix: 0.18, reverbMix: 0.34 });
  writeWav(path.join(bgmDir, 'bgm_defeat.wav'), buf, 0.80);
}

// Clean 15-30ms raised-cosine tail fade-out to eliminate buffer-end pop/click artifacts
function applyTailFade(buf, fadeSec = 0.022) {
  const maxFade = Math.floor(buf.length * 0.35);
  const fadeSamples = Math.min(maxFade, Math.max(1, Math.round(fadeSec * buf.sampleRate)));
  const start = buf.length - fadeSamples;
  for (let i = 0; i < fadeSamples; i++) {
    const u = (i + 1) / fadeSamples;
    const g = 0.5 * (1 + Math.cos(u * Math.PI));
    buf.L[start + i] *= g;
    buf.R[start + i] *= g;
  }
}

function writeSfxWav(filename, buf, targetPeak = 0.85, fadeSec = 0.024) {
  applyTailFade(buf, fadeSec);
  writeWav(path.join(sfxDir, filename), buf, targetPeak);
}

// ==================== 22 STUDIO SFX RENDERERS (44.1kHz Stereo) ====================
function renderAllSfx() {
  const sr = 44100;

  // 1. sfx_hover
  {
    const b = createStereoBuffer(0.06, sr);
    for (let i = 0; i < b.length; i++) {
      const t = i / sr;
      const f = 1480 + t * 5000;
      const s = Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 95) * 0.45;
      addSample(b, i, s, s);
    }
    writeSfxWav('sfx_hover.wav', b, 0.45, 0.016);
  }

  // 2. sfx_click (2-layer cyber confirm)
  {
    const b = createStereoBuffer(0.14, sr);
    for (let i = 0; i < b.length; i++) {
      const t = i / sr;
      const s1 = Math.sin(2 * Math.PI * (920 + t * 2800) * t) * Math.exp(-t * 48) * 0.55;
      const s2 = t > 0.025 ? Math.sin(2 * Math.PI * 1380 * (t - 0.025)) * Math.exp(-(t - 0.025) * 32) * 0.42 : 0;
      addSample(b, i, s1 + s2, (s1 + s2) * 0.98);
    }
    writeSfxWav('sfx_click.wav', b, 0.72, 0.020);
  }

  // 3. sfx_error (PolyBLEP + smoothed gates + tail fade)
  {
    const b = createStereoBuffer(0.24, sr);
    const dtPhase = 175 / sr;
    const smoothGate = (t, a, end, ramp = 0.005) => {
      if (t < a || t > end) return 0;
      if (t < a + ramp) return (t - a) / ramp;
      if (t > end - ramp) return (end - t) / ramp;
      return 1;
    };
    for (let i = 0; i < b.length; i++) {
      const t = i / sr;
      const gate = Math.max(smoothGate(t, 0.0, 0.092), smoothGate(t, 0.11, 0.215));
      const s = oscSaw(t * 175, dtPhase) * 0.45 * gate * Math.exp(-t * 6);
      addSample(b, i, s, s);
    }
    writeSfxWav('sfx_error.wav', b, 0.72, 0.024);
  }

  // 4. sfx_battle_start (Cinematic Cyber Arena Warp Drop)
  {
    const b = createStereoBuffer(1.15, sr);
    let ph = 0;
    for (let i = 0; i < b.length; i++) {
      const t = i / sr;
      const f = t < 0.35 ? 110 + (t / 0.35) * 520 : 630 * Math.exp(-(t - 0.35) * 4.5) + 55;
      const dtPhase = f / sr;
      ph += dtPhase;
      const drop = t >= 0.35 ? Math.sin(2 * Math.PI * (140 * Math.exp(-(t - 0.35) * 14) + 42) * (t - 0.35)) * Math.exp(-(t - 0.35) * 3.2) * 0.85 : 0;
      const s = (oscSaw(ph, dtPhase) * 0.28 * Math.exp(-t * 2.2) + drop);
      addSample(b, i, s, s);
    }
    addSynthNote(b, 0.35, 0.55, 65, { vol: 0.24, voices: 4, detuneCents: 16, cutoffStart: 4200, cutoffEnd: 900 });
    addSynthNote(b, 0.35, 0.55, 72, { vol: 0.20, voices: 4, detuneCents: 16, cutoffStart: 4200, cutoffEnd: 900 });
    applyStereoSpace(b, { delayMix: 0.12, reverbMix: 0.24 });
    writeSfxWav('sfx_battle_start.wav', b, 0.88, 0.028);
  }

  // 5. sfx_skill_lock
  {
    const b = createStereoBuffer(0.22, sr);
    addSynthNote(b, 0.0, 0.06, 76, { vol: 0.32, voices: 2, wave: 'tri', attack: 0.003, release: 0.04 });
    addSynthNote(b, 0.055, 0.09, 83, { vol: 0.35, voices: 2, wave: 'tri', attack: 0.003, release: 0.08 });
    writeSfxWav('sfx_skill_lock.wav', b, 0.78, 0.022);
  }

  // 6. sfx_ult_cutin (Cinematic Braaam + High Cyber Shutter Slash!)
  {
    const b = createStereoBuffer(1.05, sr);
    let ph = 0;
    for (let i = 0; i < b.length; i++) {
      const t = i / sr;
      // High shimmer slash
      const slash = t < 0.22 ? Math.sin(2 * Math.PI * (2400 - t * 6500) * t) * Math.exp(-t * 14) * 0.45 : 0;
      // Deep sci-fi brass BRAAAM
      const f = 58 + Math.sin(t * 24) * 1.5;
      const dtPhase = f / sr;
      ph += dtPhase;
      const braam = (oscSaw(ph, dtPhase) * 0.55 + Math.sin(ph * Math.PI * 2) * 0.6) * Math.exp(-t * 2.2) * (t < 0.04 ? t / 0.04 : 1);
      addSample(b, i, slash + braam * 0.75, slash * 0.9 + braam * 0.75);
    }
    addSynthNote(b, 0.04, 0.55, 41, { vol: 0.35, voices: 5, detuneCents: 20, wave: 'saw', cutoffStart: 2800, cutoffEnd: 450 });
    addSynthNote(b, 0.04, 0.55, 53, { vol: 0.25, voices: 4, detuneCents: 18, wave: 'saw', cutoffStart: 3400, cutoffEnd: 600 });
    applyStereoSpace(b, { delayMix: 0.1, reverbMix: 0.26 });
    writeSfxWav('sfx_ult_cutin.wav', b, 0.92, 0.028);
  }

  // 7. sfx_cast_charge
  {
    const b = createStereoBuffer(0.42, sr);
    let ph = 0;
    for (let i = 0; i < b.length; i++) {
      const t = i / sr;
      const f = 220 * Math.pow(4.8, t / 0.42);
      const dtPhase = f / sr;
      ph += dtPhase;
      const s = (oscTri(ph) * 0.5 + oscSaw(ph * 1.005, dtPhase * 1.005) * 0.25) * Math.sin((t / 0.42) * Math.PI) * 0.7;
      addSample(b, i, s, s * 0.96);
    }
    applyStereoSpace(b, { delayMix: 0.14, reverbMix: 0.16 });
    writeSfxWav('sfx_cast_charge.wav', b, 0.78, 0.024);
  }

  // 8. sfx_phone_ring (Pickle Cyber Retro Telephone Ring!)
  {
    const b = createStereoBuffer(0.62, sr);
    for (let i = 0; i < b.length; i++) {
      const t = i / sr;
      const mod = Math.sin(2 * Math.PI * 22 * t) > 0 ? 1 : 0.25;
      const bell = (Math.sin(2 * Math.PI * 1050 * t) + Math.sin(2 * Math.PI * 1420 * t) * 0.85) * 0.42;
      const env = (t < 0.26 || (t > 0.32 && t < 0.58)) ? 1 : 0;
      const s = bell * mod * env;
      addSample(b, i, s * 0.95, s * 1.05);
    }
    applyStereoSpace(b, { delayMix: 0.1, reverbMix: 0.14 });
    writeSfxWav('sfx_phone_ring.wav', b, 0.80, 0.026);
  }

  // 9. sfx_guard_shield (Hex Hologram Dome Deploy)
  {
    const b = createStereoBuffer(0.55, sr);
    for (const [idx, n] of [69, 76, 81, 88].entries()) {
      addSynthNote(b, idx * 0.025, 0.28, n, {
        vol: 0.20, pan: -0.4 + idx * 0.26, voices: 2, wave: 'sine',
        attack: 0.008, decay: 0.12, sustain: 0.4, release: 0.22
      });
    }
    applyStereoSpace(b, { delayMix: 0.16, reverbMix: 0.26 });
    writeSfxWav('sfx_guard_shield.wav', b, 0.82, 0.026);
  }

  // 10. sfx_hit_light
  {
    const b = createStereoBuffer(0.24, sr);
    addKick(b, 0, 0.75);
    for (let i = 0; i < Math.floor(0.14 * sr); i++) {
      const t = i / sr;
      const s = noise() * Math.exp(-t * 28) * 0.45;
      addSample(b, i, s, s);
    }
    writeSfxWav('sfx_hit_light.wav', b, 0.84, 0.022);
  }

  // 11. sfx_hit_heavy
  {
    const b = createStereoBuffer(0.42, sr);
    addKick(b, 0, 0.9);
    for (let i = 0; i < b.length; i++) {
      const t = i / sr;
      const sub = Math.sin(2 * Math.PI * (120 * Math.exp(-t * 16) + 38) * t) * Math.exp(-t * 7.5) * 0.8;
      const cr = noise() * Math.exp(-t * 14) * 0.62;
      addSample(b, i, sub + cr * 0.95, sub + cr * 1.05);
    }
    applyStereoSpace(b, { delayMix: 0.08, reverbMix: 0.18 });
    writeSfxWav('sfx_hit_heavy.wav', b, 0.90, 0.026);
  }

  // 12. sfx_hit_ult (Massive Cyber Shockwave Explosion)
  {
    const b = createStereoBuffer(0.95, sr);
    addKick(b, 0, 1.0);
    for (let i = 0; i < b.length; i++) {
      const t = i / sr;
      const sub = Math.sin(2 * Math.PI * (150 * Math.exp(-t * 11) + 32) * t) * Math.exp(-t * 3.4) * 0.95;
      const blast = noise() * Math.exp(-t * 5.2) * 0.75;
      const zap = Math.sin(2 * Math.PI * (900 * Math.exp(-t * 9) + 120) * t) * Math.exp(-t * 7) * 0.35;
      addSample(b, i, sub + blast * 0.95 + zap, sub + blast * 1.05 - zap * 0.8);
    }
    applyStereoSpace(b, { delayMix: 0.12, reverbMix: 0.28 });
    writeSfxWav('sfx_hit_ult.wav', b, 0.94, 0.028);
  }

  // 13. sfx_slash (High-speed Cyber Blade Slash with PolyBLEP metallic sheen)
  {
    const b = createStereoBuffer(0.32, sr);
    let prev = 0;
    let ph = 0;
    for (let i = 0; i < b.length; i++) {
      const t = i / sr;
      const wn = noise();
      const hp = wn - prev * 0.7;
      prev = wn;
      const f = 2400 * Math.exp(-t * 12) + 420;
      const dtPhase = f / sr;
      ph += dtPhase;
      const swoosh = hp * Math.sin(Math.min(1, t / 0.16) * Math.PI) * Math.exp(-t * 10) * 0.62;
      const zing = (Math.sin(ph * Math.PI * 2) * 0.42 + oscSaw(ph * 0.5, dtPhase * 0.5) * 0.18) * Math.exp(-t * 14);
      addSample(b, i, swoosh + zing, swoosh * 0.85 + zing * 1.1);
    }
    writeSfxWav('sfx_slash.wav', b, 0.86, 0.024);
  }

  // 14. sfx_beam (High-Power Plasma Laser Beam — PolyBLEP anti-aliased)
  {
    const b = createStereoBuffer(0.62, sr);
    let ph1 = 0, ph2 = 0;
    for (let i = 0; i < b.length; i++) {
      const t = i / sr;
      const f = 540 * Math.exp(-t * 2.2) + 190 + Math.sin(t * 75) * 28;
      const dt1 = f / sr;
      const dt2 = (f * 1.503) / sr;
      ph1 += dt1;
      ph2 += dt2;
      const env = (t < 0.03 ? t / 0.03 : 1) * Math.exp(-t * 3.8);
      const s = (oscSaw(ph1, dt1) * 0.5 + oscSquare(ph2, 0.4, dt2) * 0.3 + noise() * 0.2) * env;
      addSample(b, i, s, s * 0.96);
    }
    applyStereoSpace(b, { delayMix: 0.12, reverbMix: 0.2 });
    writeSfxWav('sfx_beam.wav', b, 0.88, 0.026);
  }

  // 15. sfx_super_eff ("효과가 굉장했다!")
  {
    const b = createStereoBuffer(0.46, sr);
    addSynthNote(b, 0.0, 0.12, 74, { vol: 0.30, voices: 3, wave: 'saw', cutoffStart: 5000, cutoffEnd: 2400 });
    addSynthNote(b, 0.08, 0.24, 81, { vol: 0.34, voices: 3, wave: 'saw', cutoffStart: 5800, cutoffEnd: 2800 });
    addSynthNote(b, 0.16, 0.26, 86, { vol: 0.30, voices: 2, wave: 'tri' });
    applyStereoSpace(b, { delayMix: 0.15, reverbMix: 0.22 });
    writeSfxWav('sfx_super_eff.wav', b, 0.86, 0.026);
  }

  // 16. sfx_crit ("CRITICAL!" — PolyBLEP square + 2-pole SVF)
  {
    const b = createStereoBuffer(0.45, sr);
    addKick(b, 0, 0.95);
    addSynthNote(b, 0.02, 0.16, 88, { vol: 0.32, voices: 3, wave: 'square', cutoffStart: 6200, cutoffEnd: 2400 });
    addSynthNote(b, 0.07, 0.22, 95, { vol: 0.30, voices: 2, wave: 'tri' });
    writeSfxWav('sfx_crit.wav', b, 0.92, 0.026);
  }

  // 17. sfx_buff_heal
  {
    const b = createStereoBuffer(0.55, sr);
    [64, 68, 71, 76, 80].forEach((n, i) => {
      addSynthNote(b, i * 0.055, 0.16, n, {
        vol: 0.22, pan: -0.45 + i * 0.22, voices: 2, wave: 'tri',
        attack: 0.005, release: 0.18
      });
    });
    applyStereoSpace(b, { delayMix: 0.18, reverbMix: 0.26 });
    writeSfxWav('sfx_buff_heal.wav', b, 0.82, 0.026);
  }

  // 18. sfx_debuff_glitch (PolyBLEP + clean tail fade)
  {
    const b = createStereoBuffer(0.44, sr);
    let hold = 0;
    for (let i = 0; i < b.length; i++) {
      const t = i / sr;
      if (i % 14 === 0) {
        const f = Math.max(60, 520 - t * 750 + (Math.floor(t * 28) % 2 === 0 ? 180 : -90));
        hold = oscSquare(t * f, 0.35, f / sr) * 0.65 + noise() * 0.35;
      }
      const s = hold * Math.exp(-t * 4.5);
      addSample(b, i, s, s * (i % 28 < 14 ? 1 : -0.7));
    }
    writeSfxWav('sfx_debuff_glitch.wav', b, 0.80, 0.026);
  }

  // 19. sfx_ko (System Shutdown + Data Shatter Explosion)
  {
    const b = createStereoBuffer(1.25, sr);
    addKick(b, 0, 1.0);
    let ph = 0;
    for (let i = 0; i < b.length; i++) {
      const t = i / sr;
      const f = 460 * Math.exp(-t * 3.2) + 28;
      const dtPhase = f / sr;
      ph += dtPhase;
      const down = (oscSaw(ph, dtPhase) * 0.55 + Math.sin(ph * Math.PI * 2) * 0.5) * Math.exp(-t * 1.9);
      const shatter = noise() * Math.exp(-t * 3.8) * 0.65;
      addSample(b, i, down + shatter * 0.95, down + shatter * 1.05);
    }
    applyStereoSpace(b, { delayMix: 0.14, reverbMix: 0.3 });
    writeSfxWav('sfx_ko.wav', b, 0.94, 0.030);
  }

  // 20. sfx_synergy (3vs3 Team Protocol Resonance: Ascending Fifth/Ninth Shimmer + Sub Swell)
  {
    const dur = 0.72;
    const b = createStereoBuffer(dur, sr);

    // Warm sub-bass swell (D2 -> A2 fifth resonance)
    for (let i = 0; i < b.length; i++) {
      const t = i / sr;
      const swell = Math.sin(Math.min(1, t / 0.22) * (Math.PI / 2)) * Math.exp(-Math.max(0, t - 0.18) * 4.2);
      const sub = (Math.sin(2 * Math.PI * 73.42 * t) * 0.75 + Math.sin(2 * Math.PI * 110.0 * t) * 0.28) * swell * 0.52;
      addSample(b, i, sub, sub);
    }

    // Ascending cyber synth fifth/ninth arpeggio (D4, A4, D5, E5, A5, E6)
    const arpNotes = [62, 69, 74, 76, 81, 88];
    arpNotes.forEach((n, idx) => {
      const t0 = idx * 0.048;
      const pan = -0.62 + (idx / (arpNotes.length - 1)) * 1.24;
      addSynthNote(b, t0, 0.22, n, {
        vol: 0.18,
        pan,
        voices: 3,
        detuneCents: 12,
        wave: 'saw',
        attack: 0.008,
        decay: 0.10,
        sustain: 0.45,
        release: 0.22,
        cutoffStart: 6200,
        cutoffEnd: 2200
      });
      // Pure crystalline shimmer harmonic layer
      addSynthNote(b, t0 + 0.006, 0.18, n + 12, {
        vol: 0.09,
        pan: -pan * 0.7,
        voices: 2,
        detuneCents: 8,
        wave: 'tri',
        attack: 0.006,
        decay: 0.08,
        sustain: 0.28,
        release: 0.20,
        cutoffStart: 7200,
        cutoffEnd: 3200
      });
    });

    // Warm resonant chord sustain swell at apex
    for (const n of [62, 69, 76, 81]) {
      addSynthNote(b, 0.22, 0.26, n, {
        vol: 0.085,
        voices: 3,
        detuneCents: 14,
        wave: 'tri',
        attack: 0.04,
        decay: 0.12,
        sustain: 0.40,
        release: 0.20,
        cutoffStart: 4200,
        cutoffEnd: 1800
      });
    }

    applyStereoSpace(b, { delaySec: 0.11, delayMix: 0.20, reverbMix: 0.30 });
    writeSfxWav('sfx_synergy.wav', b, 0.88, 0.030);
  }

  // 21. sfx_plugin_install (MCP Cyber Chip Latch Click + Ascending Crystal PolyBLEP Arp C5->E5->G5->B5->C6)
  {
    const dur = 0.55;
    const b = createStereoBuffer(dur, sr);

    // Layer 1: Crisp dual-stage mechanical/cyber chip latch click (0.000s + 0.028s lock-in)
    let prevN = 0;
    for (let i = 0; i < Math.floor(0.095 * sr); i++) {
      const t = i / sr;
      const wn = noise();
      const hp = wn - prevN * 0.82;
      prevN = wn;
      // Initial socket engagement snap + housing thud
      const snap1 = (hp * 0.55 + Math.sin(2 * Math.PI * (2450 - t * 18000) * t) * 0.45) * Math.exp(-t * 140);
      const thud = Math.sin(2 * Math.PI * (165 * Math.exp(-t * 48) + 65) * t) * Math.exp(-t * 58) * 0.42;
      // Secondary micro-latch click at 28ms
      const t2 = t - 0.028;
      const snap2 = t2 >= 0
        ? (hp * 0.45 + Math.sin(2 * Math.PI * 3320 * t2) * 0.50) * Math.exp(-t2 * 165) * 0.85
        : 0;
      const sL = (snap1 + thud + snap2 * 0.92) * 0.78;
      const sR = (snap1 * 0.94 + thud + snap2 * 1.08) * 0.78;
      addSample(b, i, sL, sR);
    }

    // Layer 2: Ascending crystal PolyBLEP arpeggio (C5 -> E5 -> G5 -> B5 -> C6) through 2-pole SVF
    const arpMidi = [72, 76, 79, 83, 84];
    arpMidi.forEach((n, idx) => {
      const isApex = idx === arpMidi.length - 1;
      const t0 = 0.036 + idx * 0.052;
      const pan = -0.46 + (idx / (arpMidi.length - 1)) * 0.92;
      addSynthNote(b, t0, isApex ? 0.19 : 0.10, n, {
        vol: isApex ? 0.28 : 0.21,
        pan,
        voices: 3,
        detuneCents: 9,
        wave: 'saw',
        attack: 0.004,
        decay: 0.06,
        sustain: 0.48,
        release: isApex ? 0.16 : 0.11,
        cutoffStart: isApex ? 7600 : 6200,
        cutoffEnd: 2400,
        filterQ: 1.15
      });
      // Subtle high crystal shimmer (+1 octave tri/sine harmonic)
      addSynthNote(b, t0 + 0.004, isApex ? 0.17 : 0.08, n + 12, {
        vol: isApex ? 0.14 : 0.095,
        pan: -pan * 0.65,
        voices: 2,
        detuneCents: 6,
        wave: 'tri',
        attack: 0.003,
        decay: 0.05,
        sustain: 0.30,
        release: isApex ? 0.15 : 0.09,
        cutoffStart: 8600,
        cutoffEnd: 3800,
        filterQ: 0.95
      });
    });

    // Layer 3: Subtle crystalline confirmation triad shimmer on C6 lock-in
    for (const n of [72, 79, 84]) {
      addSynthNote(b, 0.244, 0.16, n, {
        vol: 0.085,
        voices: 2,
        detuneCents: 8,
        wave: 'sine',
        attack: 0.012,
        decay: 0.08,
        sustain: 0.35,
        release: 0.12,
        cutoffStart: 5800,
        cutoffEnd: 2800
      });
    }

    applyStereoSpace(b, { delaySec: 0.082, delayMix: 0.16, reverbMix: 0.22 });
    writeSfxWav('sfx_plugin_install.wav', b, 0.88, 0.024);
  }

  // 22. sfx_counter_ready (Punchy Sub-Bass Thump + Metallic Rising Resonant Ping)
  {
    const dur = 0.34;
    const b = createStereoBuffer(dur, sr);

    // Layer 1: Punchy sub-bass thump + inharmonic metallic rising resonant ping
    let subPh = 0;
    let mPh1 = 0;
    let mPh2 = 0;
    let mPh3 = 0;
    for (let i = 0; i < b.length; i++) {
      const t = i / sr;

      // Sub-bass kinetic thump (155Hz -> 48Hz drop)
      const subF = 48 + 108 * Math.exp(-t * 42);
      subPh += subF / sr;
      const subEnv = (t < 0.004 ? t / 0.004 : 1) * Math.exp(-t * 16.5);
      const click = t < 0.007 ? (1 - t / 0.007) * 0.32 * noise() : 0;
      const subSig = (Math.sin(subPh * Math.PI * 2) * subEnv * 0.82 + click);

      // Metallic rising resonant ping (starts at 12ms, sweeps up cleanly with steel overtones)
      let pingL = 0;
      let pingR = 0;
      if (t >= 0.012) {
        const tp = t - 0.012;
        const rise = 1 - Math.exp(-tp * 14);
        const fBase = 560 + rise * 480;
        const dt1 = fBase / sr;
        const dt2 = (fBase * 1.504) / sr;
        const dt3 = (fBase * 2.756) / sr;
        mPh1 += dt1;
        mPh2 += dt2;
        mPh3 += dt3;

        const env = (tp < 0.006 ? tp / 0.006 : 1) * Math.exp(-tp * 10.5);
        const p1 = Math.sin(mPh1 * Math.PI * 2) * 0.46 + oscSaw(mPh1, dt1) * 0.14;
        const p2 = Math.sin(mPh2 * Math.PI * 2) * 0.28;
        const p3 = Math.sin(mPh3 * Math.PI * 2) * 0.18 * Math.exp(-tp * 6.0);
        pingL = (p1 + p2 * 1.08 + p3 * 0.92) * env * 0.62;
        pingR = (p1 + p2 * 0.92 + p3 * 1.08) * env * 0.62;
      }

      addSample(b, i, subSig + pingL, subSig + pingR);
    }

    // Layer 2: Crisp PolyBLEP + resonant 2-pole SVF counter lock-in accent (G5 -> D6)
    addSynthNote(b, 0.016, 0.065, 79, {
      vol: 0.22,
      pan: -0.25,
      voices: 2,
      detuneCents: 7,
      wave: 'square',
      attack: 0.003,
      decay: 0.04,
      sustain: 0.25,
      release: 0.07,
      cutoffStart: 5400,
      cutoffEnd: 2200,
      filterQ: 1.65
    });
    addSynthNote(b, 0.068, 0.115, 86, {
      vol: 0.26,
      pan: 0.25,
      voices: 3,
      detuneCents: 8,
      wave: 'tri',
      attack: 0.003,
      decay: 0.06,
      sustain: 0.35,
      release: 0.12,
      cutoffStart: 7400,
      cutoffEnd: 3200,
      filterQ: 1.45
    });

    applyStereoSpace(b, { delaySec: 0.062, delayMix: 0.12, reverbMix: 0.18 });
    writeSfxWav('sfx_counter_ready.wav', b, 0.88, 0.022);
  }
}

console.log('Composing & rendering AGENT ARENA soundtrack and SFX...');
renderBgmLobby();
renderBgmBattle();
renderBgmPinch();
renderBgmVictory();
renderBgmDefeat();
renderAllSfx();
console.log('Done! All 27 WAV audio assets generated cleanly.');

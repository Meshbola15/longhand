// Writes the alarm songs. Every song is an original piece, played here by a few small instruments, so there is nothing to license.
// Run `node sounds/make.mjs` after changing one. It needs a Mac, for afconvert.
import { writeFile, mkdir, rm, copyFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 44100, TAU = Math.PI * 2, hz = m => 440 * 2 ** ((m - 69) / 12);
const N = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }, note = s => { const [, l, a, o] = /^([A-G])([#b]?)(\d)$/.exec(s); return N[l] + (a === '#' ? 1 : a === 'b' ? -1 : 0) + 12 * (+o + 1); };
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

// ---------- instruments: each returns the samples of one note
const ring = (sec, f) => { const a = new Float32Array(Math.ceil(sec * RATE)); for (let i = 0; i < a.length; i++) a[i] = f(i / RATE, i); const e = Math.min(a.length, 900); for (let i = 0; i < e; i++) a[a.length - 1 - i] *= i / e; return a; };
const parts = (f, list) => t => list.reduce((s, [r, g, d]) => (f * r < 16000 ? s + g * Math.sin(TAU * f * r * t) * Math.exp(-t * d) : s), 0);
const I = {
  marimba: (m, len) => { const f = hz(m), k = 1 + (m - 60) / 40, p = parts(f, [[1, 1, 4.2 * k], [3.93, 0.28, 13 * k], [9.6, 0.09, 34]]); return ring(1.5, (t, i) => (p(t) + (i < 260 ? rnd() * 0.1 * (1 - i / 260) : 0)) * Math.min(1, t * 900)); },
  box: m => { const f = hz(m), p = parts(f, [[1, 0.8, 2.3], [2.005, 0.3, 3.4], [3.01, 0.16, 5.2], [5.42, 0.13, 11], [8.2, 0.05, 22]]); return ring(2.6, t => p(t) * Math.min(1, t * 1500)); },
  vibes: m => { const f = hz(m), p = parts(f, [[1, 1, 1.05], [4, 0.2, 3.6], [10, 0.05, 13]]); return ring(4.2, t => p(t) * Math.min(1, t * 420) * (1 - 0.2 * (0.5 - 0.5 * Math.cos(TAU * 4.6 * t)))); },
  // an electric piano, by frequency modulation
  keys: (m, len) => { const f = hz(m), hold = len + 0.05; return ring(len + 0.7, t => { const e = Math.exp(-t * 1.15) * Math.min(1, t * 260) * (t > hold ? Math.exp(-(t - hold) * 9) : 1); return e * (Math.sin(TAU * f * t + 1.15 * Math.exp(-t * 2.4) * Math.sin(TAU * f * t)) + 0.22 * Math.sin(TAU * f * 1.003 * t + 0.7 * Math.exp(-t * 15) * Math.sin(TAU * f * 14 * t))); }); },
  // a plucked string
  string: (m, len, v) => { const f = hz(m), P = RATE / f - 0.5, L = Math.floor(P), fr = P - L, b = new Float32Array(L + 1); let lp = 0; for (let i = 0; i <= L; i++) { lp += (rnd() - lp) * (0.34 + v * 0.3); b[i] = lp; } const avg = b.reduce((a, x) => a + x, 0) / b.length; for (let i = 0; i <= L; i++) b[i] -= avg; let k = 0, z = 0; const loss = 0.9972 - Math.max(0, m - 55) * 0.00006; return ring(Math.min(3.4, len + 1.8), () => { const a = b[k], n = b[(k + 1) % (L + 1)], y = a * (1 - fr) + n * fr; z = (y + z) * 0.5 * loss; b[k] = z; k = (k + 1) % (L + 1); return y * 2.4; }); },
  // a breathy, whistled lead
  air: (m, len) => { const f = hz(m); let ph = 0, n = 0; return ring(len + 0.28, t => { const vib = 1 + 0.0055 * Math.min(1, Math.max(0, t - 0.18) * 3) * Math.sin(TAU * 5.1 * t), e = Math.min(1, t * 14) * (t > len ? Math.exp(-(t - len) * 16) : 1); ph += (TAU * f * vib) / RATE; n += (rnd() - n) * 0.25; return e * (Math.sin(ph) + 0.18 * Math.sin(2 * ph) + 0.06 * Math.sin(3 * ph) + n * 0.05); }); },
  pad: (m, len) => { const f = hz(m), d = [0.994, 1, 1.0062], ph = [0.1, 0.4, 0.8]; let a = 0, b = 0; return ring(len + 1.1, t => { let s = 0; for (let i = 0; i < 3; i++) { ph[i] = (ph[i] + (f * d[i]) / RATE) % 1; s += ph[i] * 2 - 1; } const c = 0.045 + 0.03 * Math.sin(TAU * 0.13 * t); a += (s / 3 - a) * c; b += (a - b) * c; return b * 1.5 * Math.min(1, t / 0.55) * (t > len ? Math.exp(-(t - len) * 3.6) : 1); }); },
  bass: (m, len) => { const f = hz(m); return ring(len + 0.14, t => Math.tanh(1.5 * (Math.sin(TAU * f * t) + 0.32 * Math.sin(TAU * f * 2 * t) * Math.exp(-t * 5))) * 0.8 * Math.min(1, t * 130) * Math.exp(-t * 1.1) * (t > len ? Math.exp(-(t - len) * 40) : 1)); },
  // a bright synth, plucked: the filter closes as the note fades
  synth: (m, len) => { const f = hz(m), ph = [0, 0.33]; let a = 0, b = 0; return ring(len + 0.4, t => { ph[0] = (ph[0] + (f * 0.997) / RATE) % 1; ph[1] = (ph[1] + (f * 1.004) / RATE) % 1; const s = ph[0] + ph[1] - 1, c = 0.05 + 0.42 * Math.exp(-t * 9); a += (s - a) * c; b += (a - b) * c; return b * 1.2 * Math.min(1, t * 500) * Math.exp(-t * 3.2) * (t > len ? Math.exp(-(t - len) * 18) : 1); }); },
  kick: () => { let ph = 0; return ring(0.34, t => { ph += (TAU * (46 + 105 * Math.exp(-t * 34))) / RATE; return Math.sin(ph) * Math.exp(-t * 10.5) * 1.1; }); },
  shaker: () => { let l = 0; return ring(0.09, t => { const n = rnd(), h = n - l; l = n; return h * 0.5 * Math.min(1, t * 90) * Math.exp(-t * 46); }); },
  clap: () => { let l = 0, b = 0; return ring(0.24, t => { const n = rnd(); l += (n - l) * 0.5; b += (l - b) * 0.12; const e = t < 0.026 ? 0.4 + 0.6 * Math.abs(Math.sin(t * 360)) : Math.exp(-(t - 0.026) * 21); return (l - b) * e * 0.9; }); }
};

// ---------- the desk: places notes in stereo, adds a room, and evens out the loudness
class Mix {
  constructor(sec) { const n = Math.ceil(sec * RATE); this.d = [new Float32Array(n), new Float32Array(n)]; this.w = [new Float32Array(n), new Float32Array(n)]; }
  put(inst, at, m, len, vol, pan = 0, wet = 0.3) { const a = I[inst](m, len, vol), s = Math.round(at * RATE), g = [Math.cos((pan + 1) * Math.PI / 4) * vol, Math.sin((pan + 1) * Math.PI / 4) * vol]; for (let c = 0; c < 2; c++) { const d = this.d[c], w = this.w[c]; for (let i = 0; i < a.length && s + i < d.length; i++) { d[s + i] += a[i] * g[c]; w[s + i] += a[i] * g[c] * wet; } } }
  room(size = 1, damp = 0.32) { // eight delays feeding each other
    const T = [1427, 1621, 1787, 2003, 2203, 2447, 2689, 2917].map(x => Math.round(x * size)), B = T.map(n => new Float32Array(n)), k = T.map(() => 0), z = T.map(() => 0), n = this.d[0].length;
    for (let i = 0; i < n; i++) { const o = T.map((_, j) => B[j][k[j]]), sum = o.reduce((a, b) => a + b, 0) / 4; let L = 0, R = 0; for (let j = 0; j < 8; j++) { z[j] += (o[j] - sum - z[j]) * (1 - damp); B[j][k[j]] = this.w[j & 1][i] * 0.5 + z[j] * 0.83; k[j] = (k[j] + 1) % T[j]; if (j & 1) R += o[j]; else L += o[j]; } this.d[0][i] += L * 0.42; this.d[1][i] += R * 0.42; }
  }
  done(rise) { // starts gently and reaches full strength after `rise` seconds
    const n = this.d[0].length, end = Math.round(0.5 * RATE); for (const d of this.d) { let lp = 0; for (let i = 0; i < n; i++) { lp += (d[i] - lp) * 0.0035; d[i] = (d[i] - lp) * (0.5 + 0.5 * Math.min(1, i / RATE / rise)) * Math.min(1, (n - i) / end); } }
    let e = 0, c = 0; for (const d of this.d) for (let i = Math.round(rise * RATE); i < n - RATE * 3; i++) { e += d[i] * d[i]; c++; } const g = 0.17 / Math.sqrt(e / c); for (const d of this.d) for (let i = 0; i < n; i++) d[i] = Math.tanh(d[i] * g * 1.05) * 0.93; return this.d;
  }
}
const wav = ([L, R]) => { const b = Buffer.alloc(44 + L.length * 4); b.write('RIFF', 0); b.writeUInt32LE(36 + L.length * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(L.length * 4, 40); for (let i = 0; i < L.length; i++) { b.writeInt16LE(Math.round(L[i] * 32767), 44 + i * 4); b.writeInt16LE(Math.round(R[i] * 32767), 46 + i * 4); } return b; };

// ---------- writing music: 'F#5:1.5 A5:.5 -:2' is notes with their lengths in beats, '-' is a rest
const line = s => { let b = 0; return s.trim().split(/\s+/).filter(x => x !== '|').map(x => { const [p, l] = x.split(':'), o = { b, l: +l, m: p === '-' ? null : note(p) }; b += +l; return o; }).filter(o => o.m != null); };
const chords = s => s.trim().split(/\s*\|\s*/).map(c => c.split(' ').map(note));
function song({ bpm, bars, beats = 4, tail = 2, rise = 7, room }, play) { const q = 60 / bpm, M = new Mix(bars * beats * q + tail); play({ M, q, bar: beats, put: (inst, b, m, l, v, pan, wet) => M.put(inst, Math.max(0, b * q + rnd() * 0.004), m, l * q, v * (1 + rnd() * 0.06), pan, wet), tune: (inst, s, from, v, o = {}) => line(s).forEach(n => M.put(inst, (from + n.b) * q, n.m + (o.up || 0), n.l * q, v * (1 + rnd() * 0.05), o.pan || 0, o.wet == null ? 0.4 : o.wet)) }); M.room(room); return M.done(rise); }

const SONGS = {
  // warm keys and a harp, rising with the light
  daybreak: () => song({ bpm: 92, bars: 10, room: 1.15 }, ({ put, tune }) => {
    const C = chords('D3 A3 D4 F#4 | C#3 A3 C#4 E4 | B2 F#3 A3 D4 | G2 D3 B3 F#4 | F#2 A3 D4 F#4 | G2 D3 B3 F#4 | E2 B3 D4 G4 | A2 A3 C#4 E4 | D3 A3 D4 F#4');
    C.forEach((c, i) => { const b = i * 4, last = i === 8; c.slice(1).forEach((m, j) => put('keys', b + j * 0.03, m, last ? 6 : 3.7, 0.2, -0.25 + j * 0.2)); put('bass', b, c[0], last ? 5 : 1.9, 0.34, 0, 0.05); if (!last) put('bass', b + 2.5, c[0], 1.3, 0.24, 0, 0.05); c.slice(1).forEach(m => put('pad', b, m, last ? 5 : 4, i > 1 ? 0.13 : 0.07, 0, 0.5)); if (!last) [1, 2, 3, 2, 1, 2, 3, 2].forEach((k, j) => put('string', b + j / 2, c[k] + 12, 0.8, 0.16 + (j % 4 === 0 ? 0.05 : 0), j % 2 ? 0.5 : -0.5, 0.45)); });
    tune('box', 'F#5:1.5 A5:.5 D6:1.5 C#6:.5 | A5:2 E5:1 A5:1 | B5:1.5 A5:.5 F#5:1 D5:1 | D5:1 E5:1 F#5:2 | F#5:1.5 A5:.5 D6:1.5 E6:.5 | F#6:1.5 D6:.5 B5:2 | G5:1 B5:1 E6:1 D6:1 | C#6:1.5 B5:.5 A5:2 | D6:4', 0, 0.42);
    tune('air', 'F#5:1.5 A5:.5 D6:1.5 E6:.5 | F#6:1.5 D6:.5 B5:2 | G5:1 B5:1 E6:1 D6:1 | C#6:1.5 B5:.5 A5:2 | D6:4', 16, 0.13, { up: -12, wet: 0.6 });
  }),
  // a bouncing marimba that picks up a band
  marimba: () => song({ bpm: 116, bars: 13, tail: 1.6, rise: 6, room: 0.8 }, ({ put, tune }) => {
    const R = ['A4 C5 F5 C5 A5 G5', 'A4 D5 F5 D5 A5 F5', 'Bb4 D5 F5 D5 Bb5 A5', 'G4 C5 E5 C5 G5 A5'].map(s => s.split(' ').map(note)), at = [0, 0.75, 1.5, 2, 2.75, 3.5], B = ['F2', 'D2', 'Bb1', 'C2'].map(note), T = chords('C4 F4 | D4 F4 | D4 F4 | C4 E4');
    for (let i = 0; i < 12; i++) { const b = i * 4, c = i % 4; R[c].forEach((m, j) => { put('marimba', b + at[j], m, 1, 0.42 + (j % 3 === 0 ? 0.08 : 0), 0.18, 0.25); if (i > 7) put('marimba', b + at[j], m - 12, 1, 0.2, -0.35, 0.2); }); T[c].forEach((m, j) => [0.5, 2.5].forEach(o => put('marimba', b + o, m, 1, 0.2, -0.4 - j * 0.1))); if (i > 3) { [0, 1.5, 2.5].forEach((o, j) => put('bass', b + o, B[c], j ? 0.8 : 1.3, 0.36, 0, 0.03)); for (let k = 0; k < 8; k++) put('shaker', b + k / 2, 0, 0.1, k % 2 ? 0.3 : 0.16, 0.45, 0.1); } if (i > 7) { [0, 2].forEach(o => put('kick', b + o, 0, 0.3, 0.5, 0, 0)); [1, 3].forEach(o => put('clap', b + o, 0, 0.2, 0.2, -0.1, 0.3)); } }
    tune('box', 'C6:3 A5:1 | D6:2 C6:2 | Bb5:1.5 C6:.5 D6:2 | E6:2 C6:2', 32, 0.3); tune('box', 'A5:2 F5:2', 48, 0.24); ['F2', 'F3', 'A4', 'C5', 'F5'].forEach((n, j) => put('marimba', 48 + j * 0.04, note(n), 2, 0.38));
  }),
  // a music box in three
  waltz: () => song({ bpm: 132, bars: 17, beats: 3, tail: 2.4, rise: 6, room: 1.1 }, ({ put, tune }) => {
    chords('G3 B3 D4 | F#3 A3 D4 | E3 B3 G4 | B2 B3 F#4 | C3 C4 E4 | B2 B3 G4 | A2 C4 G4 | D3 C4 F#4 | G3 B3 D4 | F#3 A3 D4 | E3 B3 G4 | B2 B3 F#4 | C3 C4 E4 | D3 C4 F#4 | G3 B3 D4 | G2 B3 D4').forEach((c, i) => { const b = i * 3; put('string', b, c[0], 2.6, 0.44, -0.2, 0.3); if (i < 15) [1, 2].forEach(o => c.slice(1).forEach((m, j) => put('string', b + o, m, 0.8, 0.2, 0.2 + j * 0.2, 0.35))); if (i > 3) c.slice(1).forEach(m => put('pad', b, m, i > 14 ? 4 : 3, i > 7 ? 0.14 : 0.08, 0, 0.5)); });
    const A = 'B5:1 D6:1 G6:1 | F#6:2 D6:1 | E6:1 G6:1 B6:1 | F#6:3 | E6:1 C6:1 E6:1 | D6:2 B5:1 | C6:1 E6:1 A5:1 | D6:2 A5:1', Z = 'B5:1 D6:1 G6:1 | A6:2 F#6:1 | G6:1 E6:1 B5:1 | D6:2 F#6:1 | E6:1 G6:1 E6:1 | D6:1 C6:1 A5:1 | B5:3 | G5:3'; tune('box', A, 0, 0.46); tune('box', Z, 24, 0.46); tune('vibes', Z, 24, 0.17, { up: -12, wet: 0.5 });
  }),
  // fingerpicked strings and a whistled tune
  window: () => song({ bpm: 104, bars: 11, tail: 2.2, rise: 6 }, ({ put, tune }) => {
    chords('A2 E3 A3 C#4 E4 | G#2 E3 B3 E4 G#4 | F#2 E3 A3 C#4 F#4 | D3 A3 C#4 F#4 A4 | C#3 E3 A3 C#4 E4 | D3 A3 C#4 F#4 A4 | B2 F#3 A3 D4 F#4 | E2 E3 B3 E4 G#4 | A2 E3 A3 C#4 E4 | A2 E3 A3 C#4 A4').forEach((c, i) => { const b = i * 4; if (i === 9) { c.forEach((m, j) => put('string', b + j * 0.07, m, 5, 0.34, j * 0.15 - 0.3, 0.4)); return; } [0, 3, 2, 4, 1, 3, 2, 4].forEach((k, j) => put('string', b + j / 2, c[k], k ? 1 : 2.4, k ? 0.27 : 0.42, k ? (j % 2 ? 0.45 : -0.2) : 0, 0.3)); if (i > 3) { [0, 2].forEach(o => put('kick', b + o, 0, 0.3, 0.24, 0, 0)); for (let k = 0; k < 8; k++) put('shaker', b + k / 2, 0, 0.1, k % 2 ? 0.2 : 0.1, -0.4, 0.1); } if (i > 3) c.slice(2).forEach(m => put('pad', b, m, 4, 0.08, 0, 0.5)); });
    tune('air', 'E5:1 A5:1 C#6:2 | B5:1.5 A5:.5 G#5:2 | A5:1 C#6:1 E6:2 | D6:1.5 C#6:.5 A5:2 | E6:1 C#6:1 A5:1 C#6:1 | F#6:2 E6:1 D6:1 | D6:1 C#6:1 B5:1 D6:1 | B5:2 G#5:1 B5:1 | A5:3.6', 0, 0.26, { wet: 0.5 });
  }),
  // drums, bass and a bright hook, for heavy sleepers
  rise: () => song({ bpm: 126, bars: 13, tail: 1.6, rise: 4, room: 0.75 }, ({ put }) => {
    const H = ['E6 C6 A5 C6 E6', 'F6 C6 A5 C6 F6', 'E6 C6 G5 C6 G6', 'D6 B5 G5 B5 D6'].map(s => s.split(' ').map(note)), at = [0, 0.75, 1.5, 2.5, 3.25], C = chords('A3 C4 E4 | A3 C4 F4 | G3 C4 E4 | G3 B3 D4'), B = ['A1', 'F1', 'C2', 'G1'].map(note);
    for (let i = 0; i < 12; i++) { const b = i * 4, c = i % 4; H[c].forEach((m, j) => { put('synth', b + at[j], m, 0.6, 0.4, 0.2, 0.4); put('box', b + at[j], m, 0.6, i > 3 ? 0.2 : 0.12, -0.3, 0.4); }); [0.5, 1.5, 2.5, 3.5].forEach(o => C[c].forEach((m, j) => put('synth', b + o, m, 0.3, 0.24, j * 0.4 - 0.4, 0.3))); C[c].forEach(m => put('pad', b, m, 4, 0.1, 0, 0.4)); if (i > 1) { for (let k = 0; k < 4; k++) put('kick', b + k, 0, 0.3, 0.72, 0, 0); for (let k = 0; k < 8; k++) put('bass', b + k / 2, B[c] + (k % 2 ? 12 : 0), 0.42, k % 2 ? 0.26 : 0.32, 0, 0); } if (i > 3) { [1, 3].forEach(o => put('clap', b + o, 0, 0.2, 0.44, 0, 0.25)); for (let k = 0; k < 8; k++) put('shaker', b + k / 2, 0, 0.1, k % 2 ? 0.42 : 0.2, 0.35, 0.05); } if (i > 7) for (let k = 0; k < 16; k++) put('synth', b + k / 4, C[c][k % 3] + 12, 0.2, 0.15, k % 2 ? 0.7 : -0.7, 0.35); }
    ['C2', 'G3', 'C4', 'E4', 'G4', 'C6'].forEach((n, j) => put(j ? 'synth' : 'bass', 48, note(n), 2, 0.4, j * 0.2 - 0.5, 0.5)); put('kick', 48, 0, 0.3, 0.72, 0, 0);
  }),
  // slow vibraphone over soft strings, the gentlest one
  still: () => song({ bpm: 66, bars: 7, tail: 2.6, rise: 9, room: 1.3 }, ({ put, tune }) => {
    chords('Eb3 G3 Bb3 D4 | C3 G3 Bb3 Eb4 | Ab2 Eb3 G3 C4 | Bb2 F3 Bb3 Eb4 | G2 Eb3 Bb3 D4 | Ab2 Eb3 G3 C4 | Eb2 Eb3 Bb3 G4').forEach((c, i) => { const b = i * 4; c.forEach(m => put('pad', b, m, 4, 0.2, 0, 0.6)); put('bass', b, c[0], 3.4, 0.2, 0, 0.1); [0.5, 1, 1.5, 2.5, 3, 3.5].forEach((o, j) => { if (i < 6) put('vibes', b + o, c[1 + j % 3] + 12, 1, 0.13, j % 2 ? 0.5 : -0.5, 0.6); }); });
    tune('vibes', 'G5:2 Bb5:2 | Eb6:3 D6:1 | C6:2 Eb6:2 | F6:3 Eb6:1 | Bb5:2 G6:2 | F6:1 Eb6:1 C6:2 | Bb5:4', 0, 0.5, { wet: 0.55 });
  })
};

// The app plays the .m4a files, Android's alarm channel needs its own copy, and iPhone notifications need a .caf next to the page.
const root = join(dirname(fileURLToPath(import.meta.url)), '..'), pick = process.argv[2], app = join(root, 'src/sounds'), droid = join(root, 'android/app/src/main/res/raw');
await mkdir(app, { recursive: true }); await mkdir(droid, { recursive: true });
for (const [id, make] of Object.entries(SONGS)) {
  if (pick && pick !== id) continue; seed = 7; const pcm = make(), tmp = join(tmpdir(), `lh-${id}.wav`); await writeFile(tmp, wav(pcm));
  execFileSync('afconvert', ['-f', 'm4af', '-d', 'aac', '-b', '96000', '-q', '127', tmp, join(app, id + '.m4a')]); await copyFile(join(app, id + '.m4a'), join(droid, 'alarm_' + id + '.m4a'));
  execFileSync('afconvert', ['-f', 'caff', '-d', 'ima4@32000', '-c', '1', '--mix', tmp, join(root, 'src', `alarm-${id}.caf`)]); await rm(tmp);
  console.log(id.padEnd(9), (pcm[0].length / RATE).toFixed(1) + ' s');
}

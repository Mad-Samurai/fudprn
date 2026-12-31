// A tiny synthesizer for test songs: harmonic tones from a wavetable, drums from noise and sine sweeps, and whole
// made-up songs with known tempo, key, sections and vocals. Plus WAV and AIFF writers.
function synth(SR) {
  const TABLE = new Float32Array(4096);
  for (let i = 0; i < 4096; i++) { let v = 0; for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * h * i / 4096) / h; TABLE[i] = v * 0.6; }
  const midiF = (n, cents = 0) => 440 * Math.pow(2, (n - 69) / 12 + cents / 1200);
  function tone(x, f, t0, t1, amp) {
    const a = Math.floor(t0 * SR), b = Math.min(x.length, Math.floor(t1 * SR)), step = f * 4096 / SR;
    let ph = 0;
    for (let i = a; i < b; i++) {
      const env = Math.min(1, (i - a) / (0.01 * SR)) * Math.min(1, (b - i) / (0.03 * SR));
      x[i] += amp * env * TABLE[ph | 0];
      ph += step; if (ph >= 4096) ph -= 4096;
    }
  }
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296) * 2 - 1;
  function kick(x, t, amp) { const a = Math.floor(t * SR); let ph = 0; for (let i = 0; i < 0.16 * SR && a + i < x.length; i++) { const f = 50 + 90 * Math.exp(-i / (0.02 * SR)); ph += 2 * Math.PI * f / SR; x[a + i] += amp * Math.exp(-i / (0.06 * SR)) * Math.sin(ph); } }
  function hat(x, t, amp) { const a = Math.floor(t * SR); let p = 0; for (let i = 0; i < 0.03 * SR && a + i < x.length; i++) { const n = rnd(); x[a + i] += amp * Math.exp(-i / (0.008 * SR)) * (n - p); p = n; } }
  function snare(x, t, amp) { const a = Math.floor(t * SR); for (let i = 0; i < 0.12 * SR && a + i < x.length; i++) x[a + i] += amp * Math.exp(-i / (0.04 * SR)) * (0.7 * rnd() + 0.3 * Math.sin(2 * Math.PI * 200 * i / SR)); }
  const MAJ = [0, 4, 7], MIN = [0, 3, 7];
  function chord(x, root, kind, t0, t1, amp) { for (const iv of kind) tone(x, midiF(root + iv), t0, t1, amp); }
  // A song: a 2-beat pickup, then sections of bars (intro, main, break, peak, outro), a chord a bar from prog
  // ([root, MAJ|MIN] ...). With vocal: [[fromBar, toBar], ...], a melody "voice" in those bars, kept in its own part.
  // With only: 'vocals', the song is just that part (an acapella).
  // Returns { mix, parts: { vocals, drums, bass, melody }, bar0, beat, bars }.
  function song(o) {
    const beat = 60 / o.bpm, first = o.first != null ? o.first : 0.3, bar0 = first + 2 * beat;
    const plan = o.sections || [['intro', 8], ['main', 16], ['break', 8], ['peak', 8], ['outro', 8]];
    const bars = plan.reduce((s, p) => s + p[1], 0), secs = bar0 + bars * 4 * beat + 1, n = Math.round(secs * SR);
    const P = { vocals: new Float32Array(n), drums: new Float32Array(n), bass: new Float32Array(n), melody: new Float32Array(n) };
    hat(P.drums, first, 0.05); hat(P.drums, first + beat, 0.05);
    const kindAt = (m) => { let k = 0; for (const [name, len] of plan) { if (m < k + len) return name; k += len; } return 'outro'; };
    for (let m = 0; m < bars; m++) {
      const t = bar0 + m * 4 * beat, [root, kind] = o.prog[m % o.prog.length], part = kindAt(m);
      const chordAmp = { intro: 0.03, main: 0.07, break: 0.05, peak: 0.1, outro: 0 }[part];
      if (chordAmp) chord(P.melody, root, kind, t, t + 4 * beat, chordAmp);
      for (let b = 0; b < 4; b++) {
        const tb = t + b * beat;
        if (part === 'main' || part === 'peak') { kick(P.drums, tb, part === 'peak' ? 0.6 : 0.45); if (b % 2) snare(P.drums, tb, part === 'peak' ? 0.3 : 0.2); tone(P.bass, midiF(root - 24), tb, tb + beat * 0.9, part === 'peak' ? 0.3 : 0.22); }
        if (part === 'outro') kick(P.drums, tb, 0.12);
        if (part !== 'break') for (let h = 0; h < (part === 'peak' ? 4 : 2); h++) hat(P.drums, tb + h * beat / (part === 'peak' ? 4 : 2), part === 'intro' || part === 'outro' ? 0.05 : 0.08);
      }
    }
    for (const [a, b] of o.vocal || []) for (let m = a; m < b; m++) {
      const t = bar0 + m * 4 * beat, [root] = o.prog[m % o.prog.length];
      for (let q = 0; q < 4; q++) tone(P.vocals, midiF(root + 12 + [0, 4, 7, 4][q]), t + q * beat + 0.02, t + (q + 0.9) * beat, 0.16);
    }
    for (let i = 0; i < n; i++) P.vocals[i] += 0.0002 * rnd();
    if (o.only) for (const k of Object.keys(P)) if (k !== o.only) P[k].fill(0); // (only: 'vocals' makes an acapella)
    const mix = new Float32Array(n);
    for (const k of Object.keys(P)) for (let i = 0; i < n; i++) mix[i] += P[k][i];
    return { mix, parts: P, bar0, beat, bars };
  }
  return { SR, tone, kick, hat, snare, chord, midiF, rnd, song, MAJ, MIN };
}

// 16-bit WAV (mono)
function wav(x, sr) {
  const n = x.length, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))), 44 + i * 2);
  return b;
}
// 16-bit AIFF (mono) with an ID3 chunk holding text tags, like { TIT2: 'Title', TPE1: 'Artist', TKEY: 'Em' }
function aiff(x, sr, tags) {
  const n = x.length, ssnd = Buffer.alloc(8 + n * 2);
  for (let i = 0; i < n; i++) ssnd.writeInt16BE(Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))), 8 + i * 2);
  const comm = Buffer.alloc(18);
  comm.writeUInt16BE(1, 0); comm.writeUInt32BE(n, 2); comm.writeUInt16BE(16, 6);
  let e = 16383, m = sr; while (m < 0x80000000) { m *= 2; e--; } // sample rate as an 80-bit float
  comm.writeUInt16BE(e + 31, 8); comm.writeUInt32BE(Math.floor(m) >>> 0, 10); comm.writeUInt32BE(0, 14);
  const frames = Object.entries(tags || {}).map(([id, v]) => { const t = Buffer.from('\u0003' + v, 'utf8'), h = Buffer.alloc(10); h.write(id, 0); h.writeUInt32BE(t.length, 4); return Buffer.concat([h, t]); });
  const body = Buffer.concat(frames), id3 = Buffer.alloc(10);
  id3.write('ID3', 0); id3[3] = 3; id3[4] = 0; id3[5] = 0;
  const sz = body.length; id3[6] = (sz >> 21) & 127; id3[7] = (sz >> 14) & 127; id3[8] = (sz >> 7) & 127; id3[9] = sz & 127;
  const chunk = (id, data) => { const h = Buffer.alloc(8); h.write(id, 0); h.writeUInt32BE(data.length, 4); return Buffer.concat([h, data, data.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]); };
  const all = Buffer.concat([Buffer.from('AIFF'), chunk('COMM', comm), chunk('SSND', ssnd), chunk('ID3 ', Buffer.concat([id3, body]))]);
  const head = Buffer.alloc(8); head.write('FORM', 0); head.writeUInt32BE(all.length, 4);
  return Buffer.concat([head, all]);
}

module.exports = { synth, wav, aiff };

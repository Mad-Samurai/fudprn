// Tests for the lyrics code (the src-lyrics block in index.html): LRC files, lyrics inside song tags, finding where
// the voice is, and timing words by matching the speech AI's words to known lyrics. Runs in Node.
// Usage: node tests/lyrics-core.test.js index.html
// The lyrics here are made up for the tests.
const fs = require('fs');
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
};
const html = fs.readFileSync(process.argv[2] || 'index.html', 'utf8');
const src = html.match(/<script type="text\/plain" id="src-lyrics">([\s\S]*?)<\/script>/)[1];
const L = new Function(src + '\nreturn { lrcTime, lrcStamp, parseLRC, toLRC, isOurs, lyricsFromID3, lyricsFromVorbis, parseYAML, lrcFromLyricsfile, speechRegions, cleanAIWords, linesFromWords, alignWords, retimeLine, normWord };')();
const near = (a, b, t = 0.011) => Math.abs(a - b) <= t;

// ---------- LRC
check('times: mm:ss.xx, mm:ss:xx, mm:ss and h:mm:ss.xxx', near(L.lrcTime('01:02.50'), 62.5) && near(L.lrcTime('01:02:50'), 62.5) && near(L.lrcTime('3:07'), 187) && near(L.lrcTime('1:00:01.250'), 3601.25) && isNaN(L.lrcTime('ab:cd')));
check('stamps come out as mm:ss.xx', L.lrcStamp(62.5) === '01:02.50' && L.lrcStamp(0.004) === '00:00.00' && L.lrcStamp(599.999) === '10:00.00');
const lrc = `[ti:Test Song]
[ar:Test Artist]
[offset:+500]
[00:12.00]First line here
[00:15.50][01:15.50]A repeated chorus line

[00:20.00]<00:20.00>Words <00:20.40>with <00:20.80>their <00:21.30>own <00:21.70>times <00:22.10>
[00:25.00]Last line`;
const p = L.parseLRC(lrc);
check('LRC: tags read (title, artist)', p.meta.ti === 'Test Song' && p.meta.ar === 'Test Artist');
check('LRC: lines sorted, a line with two times shows up twice', p.timed && p.lines.length === 5 && p.lines.map((l) => l.text)[4] === 'A repeated chorus line');
check('LRC: [offset:+500] moves everything 0.5 s earlier', near(p.lines[0].t, 11.5) && near(p.lines[2].words[0].t, 19.5));
check('LRC: word times read, the last word ends at the closing tag', p.lines[2].words.length === 5 && p.lines[2].words.every((w) => !w.est) && near(p.lines[2].words[4].end, 21.6));
check('LRC: lines without word times get estimated words inside the line', p.lines[0].words.length === 3 && p.lines[0].words.every((w) => w.est) && p.lines[0].words[2].end <= p.lines[1].t + 1e-9);
check('LRC: "words" is only set when every word has its own time', p.words === false);
const plain = L.parseLRC('Just some words\nwithout any times\n');
check('plain lyrics: untimed lines', !plain.timed && plain.lines.length === 2 && plain.lines[1].words.length === 3);
// write and read back
const lyr = { timed: true, words: true, lines: [{ t: 1, end: 2, text: 'Hello there', words: [{ w: 'Hello', t: 1, end: 1.4 }, { w: 'there', t: 1.5, end: 2 }] }, { t: 3.25, end: 4, text: 'Again', words: [{ w: 'Again', t: 3.25, end: 4 }] }] };
const out = L.toLRC(lyr, { ti: 'T', ar: 'A', length: 200 });
const back = L.parseLRC(out);
check('writing LRC marks it as the app\'s, with word times', L.isOurs(out) && /\[00:01\.00\]<00:01\.00>Hello <00:01\.50>there <00:02\.00>/.test(out) && !L.isOurs(lrc));
check('LRC written and read back gives the same words and times', back.words && back.lines.length === 2 && near(back.lines[0].words[1].t, 1.5) && near(back.lines[0].words[1].end, 2) && near(back.lines[1].t, 3.25));

// ---------- lyrics inside song files
const enc = new TextEncoder();
function id3(frames) { // ID3v2.3 with the given [id, bytes] frames
  const body = [];
  for (const [id, b] of frames) { const h = new Uint8Array(10); h.set(enc.encode(id)); h[4] = (b.length >>> 24) & 255; h[5] = (b.length >>> 16) & 255; h[6] = (b.length >>> 8) & 255; h[7] = b.length & 255; body.push(h, b); }
  const size = body.reduce((s, x) => s + x.length, 0), head = new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, (size >> 21) & 127, (size >> 14) & 127, (size >> 7) & 127, size & 127]);
  const all = new Uint8Array(10 + size); all.set(head); let o = 10; for (const x of body) { all.set(x, o); o += x.length; } return all;
}
const cat = (...a) => { const r = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let o = 0; for (const x of a) { r.set(x, o); o += x.length; } return r; };
const uslt = cat(new Uint8Array([3]), enc.encode('eng'), enc.encode('desc'), new Uint8Array([0]), enc.encode('Line one\nLine two'));
check('MP3 tag: plain lyrics (USLT, UTF-8)', JSON.stringify(L.lyricsFromID3(id3([['TIT2', cat(new Uint8Array([3]), enc.encode('x'))], ['USLT', uslt]]))) === JSON.stringify({ text: 'Line one\nLine two' }));
const syltLine = (t, s) => cat(enc.encode(s), new Uint8Array([0, (t >>> 24) & 255, (t >>> 16) & 255, (t >>> 8) & 255, t & 255]));
const sylt = cat(new Uint8Array([3]), enc.encode('eng'), new Uint8Array([2, 1]), new Uint8Array([0]), syltLine(1500, 'First line'), syltLine(4250, 'Second line'));
const sy = L.lyricsFromID3(id3([['SYLT', sylt]]));
const syp = sy && L.parseLRC(sy.lrc);
check('MP3 tag: timed lyrics (SYLT, milliseconds)', syp && syp.timed && near(syp.lines[0].t, 1.5) && near(syp.lines[1].t, 4.25) && syp.lines[1].text === 'Second line', sy);
const syltW = cat(new Uint8Array([3]), enc.encode('eng'), new Uint8Array([2, 1, 0]), syltLine(1000, 'Hey'), syltLine(1400, ' you'), syltLine(3000, '\nNew'), syltLine(3300, ' line'));
const syw = L.parseLRC((L.lyricsFromID3(id3([['SYLT', syltW]])) || {}).lrc);
check('MP3 tag: word-by-word SYLT becomes lines with word times', syw.lines.length === 2 && syw.words && near(syw.lines[0].words[1].t, 1.4) && near(syw.lines[1].t, 3), syw.lines.map((l) => l.text));
function flac(comments) {
  const vendor = enc.encode('test'), parts = [new Uint8Array(new Uint32Array([vendor.length]).buffer), vendor, new Uint8Array(new Uint32Array([comments.length]).buffer)];
  for (const c of comments) { const b = enc.encode(c); parts.push(new Uint8Array(new Uint32Array([b.length]).buffer), b); }
  const body = cat(...parts), info = new Uint8Array(4 + 34); info[0] = 0; info[3] = 34;
  const vc = cat(new Uint8Array([0x84, (body.length >> 16) & 255, (body.length >> 8) & 255, body.length & 255]), body);
  return cat(enc.encode('fLaC'), info, vc);
}
check('FLAC tag: LYRICS with times', /\[00:02\.00\]Hi/.test((L.lyricsFromVorbis(flac(['TITLE=x', 'LYRICS=[00:02.00]Hi there'])) || {}).lrc || ''));
check('FLAC tag: UNSYNCEDLYRICS without times', (L.lyricsFromVorbis(flac(['UNSYNCEDLYRICS=Plain words'])) || {}).text === 'Plain words');
// LRCLIB's Lyricsfile (YAML), with a time for each word
const yaml = `version: '1.0'
metadata:
  title: Made Up Song
  duration_ms: 200000
lines:
- text: Hello there
  start_ms: 13530
  end_ms: 14961
  words:
  - text: 'Hello '
    start_ms: 13569
  - text: there
    start_ms: 14100
    end_ms: 14900
- text: It's a "test" line
  start_ms: 27150
  end_ms: 28248
  words:
  - text: 'It''s '
    start_ms: 27189
  - text: 'a '
    start_ms: 27578
  - text: '"test" '
    start_ms: 27869
  - text: line
    start_ms: 28180
- text: No words here
  start_ms: 30000
  end_ms: 31000
`;
const y = L.parseYAML(yaml);
check('YAML: nested lists and maps, quoted text', y.metadata.title === 'Made Up Song' && y.lines.length === 3 && y.lines[1].words[0].text === "It's " && y.lines[1].words[2].text === '"test" ' && y.lines[0].words[1].end_ms === 14900);
const lf = L.parseLRC(L.lrcFromLyricsfile(yaml));
check('Lyricsfile: word times kept, a line without words still timed', lf.timed && lf.lines.length === 3 && near(lf.lines[0].words[1].t, 14.1) && near(lf.lines[0].words[1].end, 14.9) && near(lf.lines[1].words[3].t, 28.18) && lf.lines[1].text === 'It\'s a "test" line' && near(lf.lines[2].t, 30), lf.lines.map((l) => [l.text, l.t]));
check('Lyricsfile: nothing usable gives null', L.lrcFromLyricsfile('version: 1\nlines:\n') === null && L.lrcFromLyricsfile('') === null);
check('songs without lyrics give nothing', L.lyricsFromID3(id3([['TIT2', cat(new Uint8Array([3]), enc.encode('x'))]])) === null && L.lyricsFromVorbis(flac(['TITLE=x'])) === null);

// ---------- where the voice is
{
  const sr = 16000, pcm = new Float32Array(sr * 20);
  let seed = 3; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296) * 2 - 1;
  for (let i = 0; i < pcm.length; i++) { const t = i / sr; const on = (t > 2 && t < 6) || (t > 6.8 && t < 9) || (t > 15 && t < 17.5); pcm[i] = (on ? 0.2 * Math.sin(2 * Math.PI * 220 * t) : 0) + 0.0003 * rnd(); }
  const r = L.speechRegions(pcm, sr).regions;
  check('voice found in 2 stretches (a short gap joins, a long one splits)', r.length === 2 && near(r[0][0], 1.7, 0.05) && near(r[0][1], 9.3, 0.05) && near(r[1][0], 14.7, 0.05), r);
  // one minute of voice with a short breath every 2.5 s: cut into pieces of at most 28 s, each cut in a breath
  const long = new Float32Array(sr * 64);
  for (let i = 0; i < long.length; i++) { const t = i / sr; long[i] = (t > 2 && t < 62 && (t % 2.5) > 0.2 ? 0.2 * Math.sin(2 * Math.PI * 180 * t) : 0) + 0.0003 * rnd(); }
  const lr = L.speechRegions(long, sr);
  const okCuts = lr.regions.slice(0, -1).every(([, b]) => (b % 2.5) < 0.25);
  check('long voice is cut into pieces of 28 s or less, in the breaths', lr.regions.length === 3 && lr.regions.every(([a, b]) => b - a <= 28.001) && okCuts && near(lr.regions[0][0], 1.7, 0.05) && near(lr.regions[2][1], 62.3, 0.05), lr.regions);
  check('voiced() tells voice from silence', lr.voiced(11, 11.1) && !lr.voiced(0.2, 1.0));
  const quiet = L.speechRegions(new Float32Array(sr * 5), sr).regions;
  check('silent vocals: nothing to listen to', quiet.length === 0);
}

// ---------- the AI's words
const chunks = [{ text: ' Hello', timestamp: [1, 1.3] }, { text: ' world', timestamp: [1.35, 1.8] }, { text: ',', timestamp: [1.8, 1.8] }, { text: ' [Music]', timestamp: [2, 5] }, { text: ' ♪', timestamp: [5, 6] }, { text: ' ghost', timestamp: [8, 8.4] }, { text: ' again', timestamp: [10, null] }];
const ai = L.cleanAIWords(chunks, (t) => t < 9 || t >= 10);
check('AI words: no [Music] or notes, punctuation joins its word', ai.map((w) => w.w).join(' ') === 'Hello world, ghost again' && near(ai[3].end, 10.3), ai);
check('AI words: words where the vocals are silent are dropped', L.cleanAIWords(chunks, (t) => t < 8 || t >= 10).map((w) => w.w).join(' ') === 'Hello world, again');
check('AI words: a piece without a space joins the word before it', L.cleanAIWords([{ text: ' ex', timestamp: [1.06, 1.38] }, { text: '-girls', timestamp: [1.38, 1.66] }, { text: ' ok', timestamp: [2, 2.2] }]).map((w) => w.w + '@' + w.t + '-' + w.end).join(' ') === 'ex-girls@1.06-1.66 ok@2-2.2');
const stuck = [{ text: ' Hey', timestamp: [1, 1.4] }].concat(Array.from({ length: 12 }, (_, k) => ({ text: k % 2 ? ' you.' : ' Thank', timestamp: [29.9 + k * 0.005, 29.9 + k * 0.005] })));
const sung = Array.from({ length: 8 }, (_, k) => ({ text: k % 2 ? ' stop' : ' never', timestamp: [10 + k * 0.4, 10.3 + k * 0.4] }));
check('AI words: a phrase repeated in a crammed moment (the AI got stuck) is cut back to once', L.cleanAIWords(stuck).map((w) => w.w).join(' ') === 'Hey Thank you.', L.cleanAIWords(stuck).map((w) => w.w));
check('AI words: a phrase sung over and over is kept', L.cleanAIWords(sung).length === 8);
const lines = L.linesFromWords([{ w: 'one', t: 0, end: 0.3 }, { w: 'two', t: 0.35, end: 0.6 }, { w: 'three', t: 2, end: 2.3 }, { w: 'four.', t: 2.35, end: 2.6 }]);
check('lines from AI words break at pauses, first word capitalised', lines.lines.length === 2 && lines.lines[0].text === 'One two' && lines.lines[1].text === 'Three four.' && lines.words);

// ---------- matching AI words to known lyrics
{
  const known = L.parseLRC('[00:10.00]Walk with me to the river\n[00:14.00]Under silver moonlight we dance\n[00:20.00]Never stop never stop\n');
  // the AI heard most words, misheard two, missed one and added a stray word
  const heard = [['walk', 10.1], ['with', 10.4], ['me', 10.6], ['to', 10.8], ['the', 10.95], ['rivers', 11.2], ['uh', 12.5], ['under', 14.2], ['silva', 14.6], ['moonlight', 15.1], ['dance', 16.0], ['never', 20.1], ['stop', 20.5], ['never', 21.0], ['stop', 21.4]].map(([w, t]) => ({ w, t, end: t + 0.25 }));
  const r = L.alignWords(known, heard);
  const ws = r.lyrics.lines.flatMap((l) => l.words);
  const at = (w, i = 0) => ws.filter((x) => x.w === w)[i];
  check('matching: most known words found', r.matched > 0.85, r.matched);
  check('matching: the known words are kept (not the AI\'s spellings)', r.lyrics.lines[1].text === 'Under silver moonlight we dance' && ws.length === 15);
  check('matching: matched and misheard words take the AI\'s times', near(at('rivers') ? 0 : at('river').t, 11.2) && near(at('silver').t, 14.6) && near(at('dance').t, 16.0));
  check('matching: a missed word goes between its neighbours', at('we').t > at('moonlight').t && at('we').t < at('dance').t && at('we').est === true);
  check('matching: repeated words keep their order', at('stop', 0).t < at('stop', 1).t && near(at('stop', 1).t, 21.4));
  check('matching: line times come from their first word', near(r.lyrics.lines[0].t, 10.1) && near(r.lyrics.lines[2].t, 20.1) && r.lyrics.words);
  const wrong = L.alignWords(known, [{ w: 'completely', t: 1, end: 1.2 }, { w: 'different', t: 1.3, end: 1.6 }, { w: 'song', t: 2, end: 2.2 }]);
  check('matching: lyrics for a different song barely match', wrong.matched < 0.2, wrong.matched);
  const unt = L.alignWords(L.parseLRC('walk with me\nnever stop'), heard);
  // ("never stop" is sung twice but written once: either time is a fair match)
  check('matching works for untimed lyrics too', unt.lyrics.lines.length === 2 && (near(unt.lyrics.lines[1].t, 20.1) || near(unt.lyrics.lines[1].t, 21.0)) && unt.matched === 1, unt.lyrics.lines.map((l) => [l.text, l.t]));
}
{
  // the file's times are 2 s early (another edit of the song); the AI missed a whole line
  const known = L.parseLRC('[00:10.00]First line of words\n[00:15.00]Second line nobody heard\n[00:20.00]Third line of words\n');
  const heard = [['first', 12.0], ['line', 12.3], ['of', 12.6], ['words', 12.9], ['third', 22.0], ['line', 22.3], ['of', 22.6], ['words', 22.9]].map(([w, t]) => ({ w, t, end: t + 0.25 }));
  const r = L.alignWords(known, heard);
  const l2 = r.lyrics.lines[1];
  check('matching: the gap between the file\'s times and the AI\'s is found', near(r.offset, 2, 0.01), r.offset);
  check('matching: a line the AI missed keeps its own time, moved by that gap', near(l2.t, 17, 0.01) && l2.words.every((w) => w.est) && l2.words[3].end <= 22.0 + 1e-9, l2.words.map((w) => [w.w, +w.t.toFixed(2)]));
  // a run that crosses a line break doesn't spread across the pause between the lines
  const k2 = L.parseLRC('[00:10.00]one two three four\n[00:30.00]five six seven\n');
  const h2 = [['one', 10.0], ['two', 10.4], ['six', 30.4], ['seven', 30.8]].map(([w, t]) => ({ w, t, end: t + 0.3 }));
  const r2 = L.alignWords(k2, h2).lyrics, w2 = r2.lines.flatMap((l) => l.words);
  check('matching: missed words at a line\'s end follow the line, not the pause', w2[2].t < 11.5 && w2[3].t < 12 && w2[4].t > 29 && w2[4].t < 30.4, w2.map((w) => [w.w, +w.t.toFixed(2)]));
  check('matching: every word stays in time order', w2.every((w, k) => k === 0 || w.t >= w2[k - 1].t));
}
{
  // fixing a line: "a range real" was one word, "arrangement"
  const old = [['if', 117.0], ['you', 117.3], ["talkin'", 117.5], ['money,', 117.9], ['I', 118.4], ['can', 118.6], ['make', 118.9], ['a', 119.2], ['range', 119.4], ['real', 119.8]].map(([w, t]) => ({ w, t, end: t + 0.2 }));
  const ws = L.retimeLine(old, "If you talkin' money, I can make arrangement");
  const arr = ws[ws.length - 1];
  check('fixing a line: matched words keep their times', ws.length === 8 && ws[0].t === 117.0 && ws[6].t === 118.9 && !ws[6].est, ws);
  check('fixing a line: a new word takes the place of the words it replaces', arr.w === 'arrangement' && near(arr.t, 119.1, 0.001) && near(arr.end, 120.0, 0.001) && arr.est, arr);
  const mid = L.retimeLine(old, "If you talking money I can make a range real");
  check('fixing a line: a changed word in the middle stays between its neighbours', mid.length === 10 && mid[2].t >= old[1].end - 1e-9 && mid[2].end <= old[3].t + 1e-9, mid.slice(1, 4));
  check('fixing a line: clearing it removes it', L.retimeLine(old, '   ').length === 0);
}
check('normalising words: case, accents and punctuation', L.normWord("Café,") === 'cafe' && L.normWord("Don't") === 'dont');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

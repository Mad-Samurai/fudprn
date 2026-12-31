// End-to-end test of reading songs' titles and artists, in real headless Chrome: the Names setting ("Artist - Title" or
// "Title - Artist" file names, for songs whose tags don't say), and tags in WAV files (an ID3 chunk, or RIFF LIST INFO).
// Usage: node tests/names.browser.test.js index.html [output folder]
const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright');
const { FAKES } = require('./fakes');
const { wav } = require('./synth');

const file = process.argv[2], out = path.resolve(process.argv[3] || 'test-output');
const url = 'file://' + path.resolve(file);
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
};

// ---------- WAV files with tags added as chunks at the end, the way tag editors add them
const SR = 8000, tone = new Float32Array(SR * 2);
for (let i = 0; i < tone.length; i++) tone[i] = 0.2 * Math.sin(2 * Math.PI * 440 * i / SR);
const chunk = (id, data) => { const h = Buffer.alloc(8); h.write(id, 0, 'latin1'); h.writeUInt32LE(data.length, 4); return Buffer.concat([h, data, data.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]); };
function withChunks(chunks) {
  const b = Buffer.concat([wav(tone, SR), ...chunks]);
  b.writeUInt32LE(b.length - 8, 4); // (the RIFF size covers the new chunks)
  return b;
}
function infoList(tags) { // RIFF LIST INFO: INAM title, IART artist, IPRD album
  return chunk('LIST', Buffer.concat([Buffer.from('INFO'), ...Object.entries(tags).map(([id, v]) => chunk(id, Buffer.concat([Buffer.from(v, 'utf8'), Buffer.alloc(1)])))]));
}
function id3(tags) { // an ID3v2.3 tag with text frames
  const frames = Object.entries(tags).map(([id, v]) => { const t = Buffer.from('\u0003' + v, 'utf8'), h = Buffer.alloc(10); h.write(id, 0); h.writeUInt32BE(t.length, 4); return Buffer.concat([h, t]); });
  const body = Buffer.concat(frames), head = Buffer.alloc(10), sz = body.length;
  head.write('ID3', 0); head[3] = 3; head[6] = (sz >> 21) & 127; head[7] = (sz >> 14) & 127; head[8] = (sz >> 7) & 127; head[9] = sz & 127;
  return chunk('id3 ', Buffer.concat([head, body]));
}
const root = path.join(out, 'names'), songsDir = path.join(root, 'Music');
fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(songsDir, { recursive: true });
const FILES = {
  'Oh No - Girl Talk.wav': withChunks([]),                                                                                  // no tags
  'Song - Radio Edit - Some Artist.wav': withChunks([]),                                                                    // " - " in the title
  '07 - Get It Get It - Girl Talk.wav': withChunks([]),                                                                     // a track number in front
  'Let It Out - Girl Talk.wav': withChunks([infoList({ INAM: 'Let It Out', IART: 'Girl Talk', IPRD: 'All Day', ITRK: '2' })]), // LIST INFO
  'track3.wav': withChunks([infoList({ ISFT: 'Lavf' }), id3({ TIT2: "That's Right", TPE1: 'Girl Talk', TALB: 'All Day', TSRC: 'USABC1000003' })]) // an ID3 chunk
};
for (const [n, b] of Object.entries(FILES)) fs.writeFileSync(path.join(songsDir, n), b);

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const f = p.startsWith('/songs/') ? path.join(songsDir, p.slice(7)) : null;
  if (!f || !f.startsWith(songsDir) || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
  const body = fs.readFileSync(f);
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': body.length, 'Access-Control-Allow-Origin': '*' });
  res.end(body);
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--autoplay-policy=no-user-gesture-required', '--no-first-run'] });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx.addInitScript(FAKES);
  async function open() {
    const page = await ctx.newPage(), errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    await page.goto(url);
    await page.waitForTimeout(300);
    await page.evaluate(async ([b, names]) => {
      const dir = window.__fakeDir('Music');
      for (const n of names) {
        const bytes = new Uint8Array(await (await fetch(`${b}/songs/${encodeURIComponent(n)}`)).arrayBuffer());
        const w = await (await dir.getFileHandle(n, { create: true })).createWritable(); await w.write(bytes); await w.close();
      }
      window.showDirectoryPicker = async () => dir;
      document.getElementById('btnFolder').click();
    }, [base, Object.keys(FILES)]);
    await page.waitForFunction((k) => window.__app.Lib.items.length === k && /ready/.test(document.getElementById('libStatus').textContent), Object.keys(FILES).length, { timeout: 15000 });
    return { page, errs };
  }
  const songs = (page) => page.evaluate(() => Object.fromEntries(window.__app.Lib.items.map((it) => [it.name, { title: it.title, artist: it.artist, album: it.album || '', isrc: it.isrc || '' }])));
  const rowsShown = (page) => page.evaluate(() => [...document.querySelectorAll('#list .row')].map((r) => r.children[0].textContent.replace(/\d+$/, '').trim() + ' / ' + r.children[1].textContent));

  let { page, errs } = await open();
  let S = await songs(page);
  check('the library has a Names setting, "Artist - Title" to start with', (await page.evaluate(() => [document.getElementById('nameOrder').value, [...document.querySelectorAll('#nameOrder option')].map((o) => o.textContent).join('|')])).join(' ') === 'artist-title Artist - Title|Title - Artist');
  check('to start with, an untagged "Oh No - Girl Talk" reads as the artist "Oh No"', S['Oh No - Girl Talk.wav'].title === 'Girl Talk' && S['Oh No - Girl Talk.wav'].artist === 'Oh No', S['Oh No - Girl Talk.wav']);
  check('WAV tags in a LIST INFO chunk: title, artist and album', S['Let It Out - Girl Talk.wav'].title === 'Let It Out' && S['Let It Out - Girl Talk.wav'].artist === 'Girl Talk' && S['Let It Out - Girl Talk.wav'].album === 'All Day', S['Let It Out - Girl Talk.wav']);
  check('WAV tags in an ID3 chunk (with its ISRC), after another chunk', S['track3.wav'].title === "That's Right" && S['track3.wav'].artist === 'Girl Talk' && S['track3.wav'].album === 'All Day' && S['track3.wav'].isrc === 'USABC1000003', S['track3.wav']);
  await page.selectOption('#nameOrder', 'title-artist');
  await page.waitForTimeout(200);
  S = await songs(page);
  check('"Title - Artist": "Oh No" by Girl Talk, shown that way in the list', S['Oh No - Girl Talk.wav'].title === 'Oh No' && S['Oh No - Girl Talk.wav'].artist === 'Girl Talk' && (await rowsShown(page)).includes('Oh No / Girl Talk'), [S['Oh No - Girl Talk.wav'], await rowsShown(page)]);
  check('…a title with " - " in it keeps it (the artist is after the last one)', S['Song - Radio Edit - Some Artist.wav'].title === 'Song - Radio Edit' && S['Song - Radio Edit - Some Artist.wav'].artist === 'Some Artist', S['Song - Radio Edit - Some Artist.wav']);
  check('…a track number in front is dropped', S['07 - Get It Get It - Girl Talk.wav'].title === 'Get It Get It' && S['07 - Get It Get It - Girl Talk.wav'].artist === 'Girl Talk', S['07 - Get It Get It - Girl Talk.wav']);
  check('…songs whose tags say stay as their tags say', S['Let It Out - Girl Talk.wav'].title === 'Let It Out' && S['track3.wav'].title === "That's Right" && S['track3.wav'].artist === 'Girl Talk');
  check('…it says so, and the setting is kept', /now read as "Title - Artist"/.test(await page.textContent('#toast')) && JSON.parse(await page.evaluate(() => localStorage.getItem('fudprn.settings'))).nameOrder === 'title-artist');
  await page.selectOption('#nameOrder', 'artist-title');
  await page.waitForTimeout(150);
  check('back to "Artist - Title"', (await songs(page))['Oh No - Girl Talk.wav'].title === 'Girl Talk');
  await page.selectOption('#nameOrder', 'title-artist');
  await page.waitForTimeout(150);
  check('no errors', errs.length === 0, errs);
  await page.close();

  // ---- opened again: the setting is still on, and names kept in the app don't override it
  ({ page, errs } = await open());
  S = await songs(page);
  check('opened again: still "Title - Artist", and the songs read that way (not as the app kept them before)', (await page.evaluate(() => document.getElementById('nameOrder').value)) === 'title-artist' && S['Oh No - Girl Talk.wav'].title === 'Oh No' && S['Oh No - Girl Talk.wav'].artist === 'Girl Talk', S['Oh No - Girl Talk.wav']);
  await page.selectOption('#nameOrder', 'artist-title');
  await page.waitForTimeout(150);
  check('…and switching back still works from what the app kept', (await songs(page))['Oh No - Girl Talk.wav'].title === 'Girl Talk');
  check('no errors after opening again', errs.length === 0, errs);

  await browser.close();
  server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

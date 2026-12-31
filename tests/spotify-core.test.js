// Tests of matching Spotify songs to the songs in the music folder (the src-spotify block), in Node.
// Usage: node tests/spotify-core.test.js index.html
const fs = require('fs');
const html = fs.readFileSync(process.argv[2] || 'index.html', 'utf8');
const m = /<script type="text\/plain" id="src-spotify">([\s\S]*?)<\/script>/.exec(html);
const S = new Function(m[1] + '\nreturn { spFold, spCoreTitle, spArtists, normIsrc, spIndex, spFind, spShopLinks };')();
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
};

const core = S.spCoreTitle;
check('titles: brackets, feat. and prod. tails go', core('Arrangement (ft Gonage) prod Childish Gambino') === 'arrangement' && core('Arrangement (feat. Gonage)') === 'arrangement', [core('Arrangement (ft Gonage) prod Childish Gambino'), core('Arrangement (feat. Gonage)')]);
check('titles: " - 2011 Remaster", " - Radio Edit" and [Explicit] endings go', core('Here Comes the Sun - Remastered 2019') === 'here comes the sun' && core('One More Time - Radio Edit') === 'one more time' && core('HUMBLE. [Explicit]') === 'humble', [core('Here Comes the Sun - Remastered 2019'), core('One More Time - Radio Edit'), core('HUMBLE. [Explicit]')]);
check('titles: accents, case, apostrophes and & don\'t matter', core("Beyoncé's Déjà Vu") === core('beyonces deja vu') && core('Rock & Roll') === core('rock and roll'), [core("Beyoncé's Déjà Vu"), core('Rock & Roll')]);
check('titles: "feat" inside a word stays ("Defeated")', core('Defeated') === 'defeated' && core('Feather') === 'feather', [core('Defeated'), core('Feather')]);
check('titles: a title that is only brackets keeps its words', core('(Untitled)') === 'untitled', core('(Untitled)'));
const arts = (a) => [...S.spArtists(a)].sort().join(' ');
check('artists: "Simon & Garfunkel" the same as ["Simon & Garfunkel"] and "Simon and Garfunkel"', arts('Simon & Garfunkel') === 'garfunkel simon' && arts(['Simon & Garfunkel']) === 'garfunkel simon' && arts('Simon and Garfunkel') === 'garfunkel simon');
check('artists: feat., ft., x, vs and commas split; "The" is dropped', arts('Kendrick Lamar feat. SZA, Drake x The Weeknd vs. Rihanna') === 'drake kendricklamar rihanna sza weeknd', arts('Kendrick Lamar feat. SZA, Drake x The Weeknd vs. Rihanna'));
check('ISRCs: dashes and case don\'t matter; bad ones are ignored', S.normIsrc('us-rc1-76-07839') === 'USRC17607839' && S.normIsrc('nope') === '');

const lib = [
  { path: 'Childish Gambino - Arrangement (ft Gonage).mp3', title: 'Arrangement (ft Gonage)', artist: 'Childish Gambino', duration: 275 },
  { path: 'Daft Punk - One More Time (Radio Edit).mp3', title: 'One More Time (Radio Edit)', artist: 'Daft Punk' },
  { path: 'Simon & Garfunkel - The Boxer.flac', title: 'The Boxer', artist: 'Simon & Garfunkel' },
  { path: 'Beyonce - Halo.mp3', title: 'Halo', artist: 'Beyonce', duration: 261 },
  { path: 'Track 01.aiff', title: 'Track 01', artist: '', isrc: 'USRC17607839' },
  { path: 'Adele - Hello.mp3', title: 'Hello', artist: 'Adele', duration: 295 },
  { path: 'Unknown - Intro.wav', title: 'Intro', artist: '' },
  { path: 'Some Band - Song.mp3', title: 'Song', artist: 'Some Band', duration: 200 }
];
const idx = S.spIndex(lib);
const find = (t) => { const h = S.spFind(idx, t); return h ? `${h.item.path}|${h.how}|${h.sure}` : null; };
check('match: same title (feat. written differently) and artist, length within 8 s', find({ name: 'Arrangement (feat. Gonage)', artists: ['Childish Gambino'], duration: 276 }) === 'Childish Gambino - Arrangement (ft Gonage).mp3|title and artist|true');
check('match: "One More Time" finds the radio edit file', find({ name: 'One More Time', artists: ['Daft Punk'], duration: 320 }) === 'Daft Punk - One More Time (Radio Edit).mp3|title and artist|true');
check('match: a group written as one name on Spotify', find({ name: 'The Boxer', artists: ['Simon & Garfunkel'] }) === 'Simon & Garfunkel - The Boxer.flac|title and artist|true');
check('match: an accent in the artist doesn\'t matter (Beyoncé)', find({ name: 'Halo', artists: ['Beyoncé'], duration: 261 }) === 'Beyonce - Halo.mp3|title and artist|true');
check('match: by ISRC, whatever the file is called', find({ name: 'Smells Like Teen Spirit', artists: ['Nirvana'], isrc: 'USRC17607839' }) === 'Track 01.aiff|isrc|true');
check('no match: same title, a different artist (Lionel Richie\'s "Hello")', find({ name: 'Hello', artists: ['Lionel Richie'], duration: 247 }) === null);
check('no match: same title and artist, but 2 minutes longer (a different version)', find({ name: 'Halo', artists: ['Beyoncé'], duration: 380 }) === null);
check('"probably": the only song with that title, no artist and no length to check', find({ name: 'Intro', artists: ['The xx'] }) === 'Unknown - Intro.wav|title|false');
check('match: the only song with that title and the same length, artist written another way', find({ name: 'Song', artists: ['Some Band Official'], duration: 201 }) === 'Some Band - Song.mp3|title and length|true');
check('no match: a song you don\'t have', find({ name: 'Get Lucky', artists: ['Daft Punk'], duration: 369 }) === null);
const shop = S.spShopLinks({ name: 'Get Lucky (feat. Pharrell Williams)', artists: ['Daft Punk', 'Pharrell Williams'] });
check('shop links search Bandcamp, Beatport and Amazon for "artist title"', shop.map((s) => s[0]).join(',') === 'Bandcamp,Beatport,Amazon' && shop.every((s) => s[1].includes('Daft%20Punk%20get%20lucky')), shop);
// speed: a big library against a big playlist
const big = Array.from({ length: 5000 }, (_, i) => ({ path: `a${i}`, title: `Song number ${i} (Remix)`, artist: `Artist ${i % 300}` }));
const t0 = Date.now(), bidx = S.spIndex(big);
let hits = 0;
for (let i = 0; i < 2000; i++) if (S.spFind(bidx, { name: `Song Number ${i * 2}`, artists: [`Artist ${(i * 2) % 300}`] })) hits++;
const ms = Date.now() - t0;
check(`speed: 2000 Spotify songs against 5000 of yours in ${ms} ms`, hits === 2000 && ms < 1500, [hits, ms]);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

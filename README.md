# Füd Prn DJ

A free, open-source DJ and beat-making app that runs in Chrome or Edge. No account, no subscription and no time limit. Your songs, mixes and beats stay on your own drive.

It's built step by step for the **Pioneer DJ DDJ-FLX4** controller on Windows. Füd Prn DJ is a working name.

## Where it stands

| Step | What it adds | Status |
|---|---|---|
| 1 | Controller Lab: tests the controller, its lights and the speaker/headphone split | Done |
| 2 | Song library and one deck | Done |
| 3 | Two decks, mixer, sync, key lock and recording | Done, tried on a DDJ-FLX4 |
| 4 | Beat maker on the 16 pads | Done, tried on a DDJ-FLX4 |
| 5 | Song splitting into vocals, drums, bass and melody | Done, tried on a DDJ-FLX4 |
| 6 | Timed lyrics: jump to a line or word, and set loops by lyrics | Done, tried on the PC |
| 7 | Match score for picking songs and mashups | Done |
| + | Spotify playlists, matched to the songs in your music folder | Done |
| 8 | DJ score with live hints, a report after each mix and a DJ's set to compare with | Done |
| + | The FLX4 on screen, full window: every control lights up when used, with hover help, a tour, and BEAT FX, PAD FX, SMART CFX, SMART FADER, KEY SHIFT, master CUE and the mic input working | Done |
| 9 | Trend fit: coaching toward what's popular now, for mixing and picking songs | Planned |
| 10 | Beat coach and song mode for making instrumentals | Planned |

Details are in [docs/ROADMAP.md](docs/ROADMAP.md).

## Try it

1. Download [`index.html`](index.html), the app.
2. Close rekordbox, Serato and other DJ apps, since Windows usually lets only one app use the controller at a time.
3. Plug in the DDJ-FLX4, open `index.html` in Chrome or Edge, and allow MIDI when asked.
4. Press **Choose music folder** and pick the folder with your songs.

For headphone cueing, make the DDJ-FLX4 your sound output. The app plays the main mix on its speaker output and the cue on its headphone output.

Press **● REC** in the top bar to record your mix. The first time, the browser asks for permission to save into your music folder; allow it, and the mix goes into a **Mixes** folder there as a WAV file. If you don't allow it, the app asks where to save instead, right away or on your next press of REC.

While it records, a red **● REC** light with the time shows at the top of the page, and the text next to the button shows the time, size and file name. If recording can't start, that text turns red and says why.

Press **■ STOP** to finish the file. Until then, Chrome writes to a temporary file whose name ends in `.crswap`, and it renames it to the `.wav` when you press STOP. A recording that isn't stopped (because the tab or the browser closed) is lost, so the app warns you before you close the tab.

### The FLX4 on screen

The middle of the screen is your FLX4, drawn to its real shape, with each deck's screen beside it. **Fullscreen** (or the F key) fills the whole screen; Esc leaves.

- **It follows the controller.** Every button, knob, fader and pad you touch on the FLX4 lights up on screen. Hold **SHIFT** and the small boxed labels swap in, so you see each control's second job. On screen, click SHIFT to keep it on. The pads show what they do in each pad mode.
- **Hover help:** point at any control for what it does here.
- **Take the tour** (top bar): each step lights up one part and moves on when you try it on the FLX4. It also learns MIC LEVEL, MASTER LEVEL, the headphones LEVEL and the master CUE, which no public map of the FLX4 lists. **Settings → Learn them now** runs just that part again.
- **The buttons do what their labels say.** 4 BEAT/EXIT loops 4 beats and leaves a loop; SHIFT + it (ACTIVE) turns the last loop back on. While a loop plays, IN and OUT let the jog wheel move its start or end, and CUE/LOOP CALL ◀ ▶ halve and double it; otherwise ◀ ▶ jump between hot cues, SHIFT + ◀ deletes the last one used and SHIFT + ▶ saves this spot on the first empty pad. Pressing BROWSE switches it to the Next song list; SHIFT + LOAD on deck 1 jumps there, and on deck 2 (VIEW) makes the song list big.
- **BEAT FX:** echo, ping pong, reverb, flanger, phaser, filter, trans and roll, on deck 1, deck 2 or the whole mix (the channel switch), with BEAT ◀ ▶ for the length, LEVEL/DEPTH and ON/OFF. SHIFT + ON/OFF lets echoes and reverb ring out, SHIFT + BEAT ▶ taps a tempo and SHIFT + BEAT ◀ follows the deck again.
- **PAD FX1 and PAD FX2:** hold a pad for an effect on that deck; let go and it stops. 16 effects per mode with SHIFT.
- **SMART CFX** turns the CFX knobs into a mix of effects (SHIFT + it picks one of five). **SMART FADER** glides the tempo from one song to the other and swaps the bass as you crossfade.
- **KEY SHIFT** (SHIFT + SAMPLER): the pads move the song's key up to 4 semitones up or 3 down, at the same tempo. A new song starts in its own key.
- **The mic:** the FLX4 mixes its mic into its own output, so your audience hears it without the app. **Settings → Listen to the FLX4's mic input** lets the app hear it too (Windows lists it as an input of the FLX4): the ring around MIC LEVEL shows its level, and it goes into your recordings. If Windows blocks it, turn on microphone access for your browser in Windows Settings → Privacy & security → Microphone.

**Using Brave?** Brave keeps its File System Access feature off unless you turn it on, so the app can't remember your music folder or save mixes into it. REC still works: the mix downloads as a WAV file when you press STOP, and it shows up in the library until you close the tab. To turn the feature on, type `brave://flags` in the address bar, search for **File System Access**, set it to **Enabled** and relaunch Brave. Firefox and Safari don't have this feature, so they work the same way as Brave with it off.

### Making beats

Press **Beat maker** at the top. A beat is one loop of 1, 2 or 4 bars: 16 drum rows with 16 steps per bar, plus three note tracks (808, Keys and Lead). Pick a kit (Trap, Boom bap or House / EDM), click squares to place hits, and press ▶ Play or the left PLAY button. **New beat…** has a starter groove for each kit.

- Rows can hold any sound, from any kit or the soundboard. Accents, swing and rolls (×2, ×3, ×4 hits inside a step, for trap hi-hats) are built in.
- The note tracks play the 808 and 11 other instruments: strings, violin, cello, pizzicato, harp, flute, clarinet, oboe, synth keys, bells and synth lead. The rows show only the notes in the beat's key, and on the 808, overlapping notes slide.
- On the FLX4, the pad mode buttons choose what the pads do: **HOT CUE** = step buttons, **SAMPLER** = 16 drum pads, **BEAT JUMP** = soundboard, **SHIFT + HOT CUE** = notes in the beat's key, **SHIFT + BEAT JUMP** = note repeat. With **● Rec** on, what you play is recorded in time. The app takes out the output delay so hits land where you played them.
- **Save** keeps beats in the app, and **My beats** opens them again. **Export WAV** renders the loop (1, 2, 4 or 8 times) into a **Beats** folder in your music folder and adds it to the library with its BPM, ready for a deck. In Brave with its default settings, the WAV downloads instead.
- Every sound is generated in code, so beats you export are yours to use and share.

### Splitting songs

Press **✂ Split** in the library to split the selected song into four parts: vocals, drums, bass and melody. Melody is everything else, such as keys, guitars, synths and strings. **Split all** splits every song that isn't split yet, one after another, while you keep DJing. The bar under the library shows how far it is and about how long is left.

- The first time, the app asks before it downloads the AI model: HTDemucs by Meta, 172 MB, from Hugging Face. The browser keeps it, so it downloads only once. The engine that runs it (ONNX Runtime Web) also loads from the internet.
- Splitting runs on your graphics card (WebGPU) when the browser can use it, and on the processor otherwise, which is much slower. The split bar says which one it's using.
- The parts are saved as lossless FLAC files in a **Stems** folder inside your music folder: `Stems/<song>/vocals.flac`, `drums.flac`, `bass.flac` and `melody.flac`. Songs that have parts show **✂ parts** in the library. The Stems folder isn't listed as songs.
- In Brave with File System Access off, the parts are kept inside the browser instead. They show up again the next time you open the same folder.
- On a deck, the **PARTS** row switches parts on and off: Vocals, Drums, Bass and Melody, plus **Acapella** (vocals only), **Instrumental** (everything but the vocals) and **All**. Shift-click a part to hear only that part. A song that isn't split yet has a **✂ Split** button there.
- On the FLX4, press **SHIFT + HOT CUE** once for KEYBOARD mode, then let go of SHIFT. Tap pads 1–4 to switch vocals, drums, bass and melody on and off, so you can build any mix of parts. Hold SHIFT on a pad to hear only that part. Pad 5 is acapella, 6 instrumental, 7 drums and bass, and 8 all. The pads light for the parts that are on, and blink while the deck's song is being split.
- Switching a part fades over about 20 ms, so it doesn't click. It works with key lock, loops and scratching. With all parts on, the deck plays the original song.
- **Clean vocals** (in the library bar, on to start with) turns down melody that leaks into the vocals. At each moment and pitch where the melody part is much louder than the vocals, what the vocals have there is turned down, and whatever comes out goes into the melody part, so the four parts still add up to the song. Songs split before it was on show **✂ raw vocals** in the library: ✂ Split, Split all or the deck's **Clean vocals** button cleans them in a few seconds, without the AI. Switching it off only changes songs you split afterwards.

### Timed lyrics

Each deck shows its song's lyrics under its buttons: the line before, the line being sung and the next line, with each word lighting up as it's sung. **Click a word** to jump there. **Drag across words** to loop exactly those words; RELOOP (or L) leaves the loop. Press **Y** (or ⤢ Big view) for the big view: every line, the current one kept in the middle, tabs for both decks (Tab switches), and a loop bar that moves the loop's start or end by 10 ms (Shift: 50 ms), lines it up with the beats, or leaves it. **⧉ Pop out** puts the big view in a window of its own, to move anywhere, such as a second screen; everything works there, keys included, and closing that window (or **⧈ Back in the app**) puts the view back. The app remembers where the window was. If the browser blocks it, allow pop-ups for the page.

- The app looks for lyrics in this order: an **.lrc file** next to the song (same name), lyrics stored **inside the song file** (MP3 and FLAC tags), then **LRCLIB**, a free online lyrics library, which often has a time for every line and sometimes for every word. LRCLIB gets the song's title and artist, and only songs with an artist are looked up (a title alone matches too many songs). **Find lyrics…** in the big view searches LRCLIB by hand, or takes lyrics you paste. The switch for looking up online is there too.
- With **Time words** on (in the library bar, on to start with), every song you split also gets its words timed: a speech AI (Whisper by OpenAI) listens to the song's vocals part and gives each word the moment it's sung. It times the lyrics the app found, or, when there are none, writes down what it hears, a new line at each pause. Songs split before get their words timed by Split all, or by **⏱ Time words** on the deck or in the big view.
- The first time, the app asks before it downloads the speech AI from Hugging Face. With a graphics card it uses Whisper large-v3 turbo (about 540 MB, or 725 MB on graphics cards without 16-bit maths); on the processor it uses the smaller Whisper small (240 MB), which is slower. The browser keeps it, so it downloads only once. The engine (transformers.js) loads from the internet.
- The AI listens for English words, only where the vocals have a voice, and it keeps what it heard. Lyrics you find or paste later are timed from that right away, without listening again.
- **Double-click a word** in the big view to fix it (an empty word is removed; several words share its time), or **double-click a line's time** to fix the whole line: the words you keep keep their times, and new words take the place of the ones they replace. When a whole song's words are off, **Find lyrics… → Paste lyrics** is quicker: the AI's earlier listen times the pasted words right away.
- Lyrics the app finds or makes are kept in the browser and saved as an `.lrc` file next to the song when the app may save into your music folder (after you allow it for splitting, or with **Save .lrc**). Those files hold the word times too. Your own .lrc files are never changed, unless Save .lrc asks and you say yes.

### Match score

The app measures each song's tempo, key, energy (1 to 10) and sections, and, for split songs, which bars have vocals. No AI listens; it's plain measuring. A song is measured when it loads on a deck, and the rest of your songs when you press **Analyze all** in the library: a few seconds a song, in the background, with a Stop button. Your recordings (Mixes) and exported beats (Beats) are left out. The results are kept in the app, so each song is measured once.

- The library shows each song's **Key** as a Camelot code, the key wheel DJs use: the same code, a number next to it (8A and 9A) or the other letter (8A and 8B) mix well. A **?** means the app isn't sure of the key. **Energy** is 1 (calm) to 10 (peak time). **Match** scores from 0 to 100 how well a song mixes after the one that's playing (or on the deck the keyboard is on). Click a column to sort by it. A key in a song's tags (from rekordbox, Mixed In Key or a store) is used instead of the measured one.
- The **Match** panel next to the library lists the best songs to play next, each with a **Load** button for the other deck. Its **Mashups** tab finds pairs where one song's vocals go over another's beat: tempos within 8% of each other and keys that agree. **Load both** puts the vocals on deck 1 and the beat on deck 2, synced and lined up. Songs that aren't split yet have a **✂ Split** button instead.
- With a song on each deck, the **pair card** shows their score and why (tempo, key, energy, vocals over vocals), and a blend plan. The plan says when to start the next song, when to swap the bass and how long the blend takes, on 8-bar phrases. Pick the blend length under it: 8, 16 (to start with) or 32 bars. The next song starts at the playing song's outro, or right after its last words when its vocals are known, or earlier when the song hasn't that long left. **Cue it** puts the next song on its first bar and turns on its SYNC. **⇄** plans the mix the other way round.
- **Acapellas** (songs that are only a voice) aren't suggested to play after a song: they go over its beat. The app knows one by its name, like "Song (Acapella)", "[A Cappella]", "(Vocals Only)" or "Song Acapella", or by its split parts when nearly all of the song is in the vocals part. A song called just "Acapella" is a song. They get their own part under the next songs, "Acapellas over this beat", with a 🎤 on their score; the 🎤 button in the list's header jumps there. **Load** puts the acapella on the other deck, cued where its singing starts and synced. The pair card then plans it: start the acapella on one of the playing song's 8-bar phrases, and take that song's own vocals out if it's split. The countdown counts you in to the next phrase. With an acapella on a deck, the list shows **beats** for it instead; a split song loads without its vocals. In **Mashups**, an acapella only ever gives the vocals, needs no splitting, and two acapellas never pair. If an acapella isn't spotted, add "(Acapella)" to its name, or split it.
- The plan shows on the waveforms: **▶ IN**, **BASS ⇄** and **OUT** on the playing deck, and **▶ START**, **BASS ⇄** and **FULL** on the other. While the playing deck plays, a countdown under the waveforms says what's next. First comes "Start deck 2 in 12 bars" with a list for getting deck 2 ready that ticks itself off: cued on its first bar, SYNC, LOW all the way down, and listening in your headphones. The bar fills up over the last 8 bars, then counts 4, 3, 2, 1, GO. After that it says "Swap the bass in 8 bars" and "Fade out deck 1".

### Spotify playlists

**Library → Spotify** shows your Spotify playlists and liked songs, matched to the songs in your music folder. Songs you have load on a deck with **▸ 1** or **▸ 2**, and show their Match score. Songs you don't have are marked, with links to search for them on Bandcamp, Beatport and Amazon. Spotify songs themselves don't play in the app, because Spotify's developer rules don't let apps built on its public tools mix its songs with other audio. (rekordbox, Serato and djay stream Spotify through partner integrations that Spotify launched with them in September 2025; the developer platform doesn't offer that.)

Connecting takes about 5 minutes, once. Spotify allows this for personal projects when the developer app's owner has Spotify Premium.

1. Open [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard), log in and press **Create app**.
2. Give it a name and description. Under **Redirect URIs**, add `https://mad-samurai.github.io/fudprn/spotify/` exactly, with the `/` at the end. Tick **Web API**, agree to the terms and save.
3. Copy the app's **Client ID**, paste it into the app's Spotify tab and press **Connect Spotify**, then sign in to Spotify in the window that opens.

The sign-in comes back to a small page on this project's GitHub Pages ([`spotify/`](spotify/index.html), live at https://mad-samurai.github.io/fudprn/spotify/), which hands it to the app. If the browser has cut the link between the two windows, that page shows a code to paste into the app instead.

- A song counts as yours when its ISRC matches (from MP3, FLAC, AIFF and WAV tags), or its title and an artist match, ignoring "feat.", brackets, "Remastered" and "Radio Edit" endings, accents and case. A title alone counts only when one of your songs has it and the lengths match. A title with nothing to check against shows as **✓?**.
- **In my folder** and **Missing** filter the list, and **Copy missing** copies the songs you don't have as Artist - Title, one per line. Click a matched song's name to find it in the Songs tab.
- The app keeps each playlist once it has it, and asks Spotify again only when the playlist has changed or you press **↻ Refresh**. Spotify limits how much personal apps can ask for without saying how much; if the app hits that limit, it stops and says when to try again.
- The sign-in stays in this browser, and the app talks to Spotify directly. **Disconnect** removes the sign-in and the playlists the app kept.

### DJ score

While you mix, the app watches what the decks do and scores your blends on three things. **Smooth transitions:** beats lined up, one bass at a time, no vocals over vocals, steady levels. **Phrasing:** the new song coming in on the phrase, so the two songs' sections line up. **Song choice & flow:** keys, tempo and energy from song to song. It's plain arithmetic on what the decks did and what the app measured in your songs, so the same mix always gets the same score. The DJ score box is next to REC in the top bar.

- **Hints** show under the waveforms while you mix. **Coach me** (to start with) says what's going well and what to fix, plus tips: a minute left on the playing song with nothing loaded, or the next deck's beats not lined up yet in your headphones. **Problems only** says just what to fix: tempos apart, beats out of line, two basses at once, vocals over vocals, coming in off the phrase, the mix too loud (the limiter squashing it) or a dip in the sound. **Off** turns them off. When a blend ends, Coach gives its score and the one thing to work on.
- **The report:** press **● REC**, mix, and press **■ STOP**. For a mix of a minute or more the report opens over the app, and **Last report** opens it any time. It shows the score out of 100 and its three parts, what went well and what to work on, each song's energy through the mix, the set list, and every blend with its own scores and notes. It's saved next to the mix as `<mix> - DJ score.html`, a page that opens in any browser. In Brave with File System Access off, it downloads with the mix.
- **The listening AI** (tick **Listening AI**) is a small AI, YAMNet by Google, that listens to each song once, on your computer: when it loads on a deck, or with **Analyze all**. That takes about 3 seconds a song. It hears each song's style, so song choice & flow can count changes of vibe, and it notices where it hears a voice. The first time, the app asks before downloading it (7.5 MB from Hugging Face), and the browser keeps it.
- **Compare with a DJ's set…** measures a mix you have as an audio file (WAV, MP3, M4A, FLAC and others) from its sound alone. It works out about how many songs there are, how long the blends take, how clearly the beats line up in them, how steady the level stays, the keys and tempo steps, the energy and, with the listening AI, the vibe from song to song. Your recordings are then measured the same way, and the report puts the two side by side. Measuring from the sound alone is rough (a drop inside a song can count as a new song), but it's rough the same way for both.

[`labs/controller_lab.html`](labs/controller_lab.html) checks a controller before you use the app. It names every control you touch, runs a light show and tests the speaker and headphone outputs.

## What works so far

- A song library read from a folder on your drive, subfolders included, with title, artist and BPM tags from MP3, FLAC, AIFF and WAV files (WAV tags in an ID3 chunk or a LIST INFO chunk). Songs can be MP3, WAV, FLAC, AIFF, M4A/AAC, OGG or Opus. Chrome can't decode AIFF, so the app reads AIFF files itself. For songs whose tags don't give a title or artist, **Names** in the library says how file names read: "Artist - Title" (to start with) or "Title - Artist". Tags always win.
- Automatic BPM and first-beat detection. Both decks' zoomed waveforms share one time scale, so beats that line up by ear line up on screen too.
- Two decks: play, cue, hot cues, loops, beat loops, beat jump, tempo, and jog-wheel scratching and nudging.
- Beat sync: a deck follows the other deck's tempo, at half or double time when that's closer, and keeps its beats lined up.
- Key lock: change the tempo without changing the key. The app time-stretches the audio itself (WSOLA), using under 1% of one CPU core per deck.
- A two-channel mixer: trim, a 3-band EQ that can cut a band out completely, a filter, volume faders, a crossfader, and headphone cue on the FLX4's headphone output.
- Mix recording to a WAV file, written to disk as you play.
- Every FLX4 control for both decks and the mixer, with pad, button and level-meter lights, and DJ-software mode (the keepalive message DJ apps send).
- A beat maker: three drum kits and 16 soundboard effects, plus an 808 and 11 other instruments, all synthesized without sample files. It has a step grid with accents, rolls and swing, notes locked to a key and scale, recording from the FLX4's pads in time, note repeat, undo, beats saved in the app, and WAV export into the library.
- Sampler pads on the decks: the beat maker's drum rows 1–8 on the left deck and soundboard pads R1–R8 on the right.
- Song splitting into vocals, drums, bass and melody with the HTDemucs AI model, on the graphics card when there is one. Parts are saved as FLAC files next to your music and switched on and off from the decks, the screen or the FLX4's pads.
- Timed lyrics from .lrc files, song tags, LRCLIB and the Whisper speech AI, shown under the decks and in a big view. Click a word to jump there, drag across words to loop them, and fix words by hand.
- A match score from measured tempo, key, energy, sections and vocals, with no AI: Key, Energy and Match columns, a next-song list, a mashup finder, and blend plans drawn on the waveforms with a countdown while you mix. Acapellas are suggested over the playing song's beat, not after it.
- Spotify playlists and liked songs matched to the songs in your music folder, with the missing ones marked.
- The FLX4 on screen, full window or fullscreen: controls that light up when used, SHIFT labels, hover help and a guided tour that learns the level knobs no public map lists.
- Every FLX4 control does what its label says: BEAT FX (8 effects, on either deck or the whole mix, with TAP), PAD FX1 and PAD FX2 (32 effects), SMART CFX, SMART FADER, KEY SHIFT, the master CUE and the loop and cue buttons' SHIFT jobs. Echo and roll repeats stay exactly on the beat.
- The FLX4's mic input: its level on screen and its sound in your recordings.
- A DJ score for each mix: smooth transitions, phrasing, and song choice & flow, with hints while you mix (Coach me, Problems only or Off), a report saved next to each recording, a small listening AI for each song's style, and a DJ's set measured the same way to compare with.

## Controllers

Only the DDJ-FLX4 so far. Its MIDI map is in [`controllers/ddj-flx4.json`](controllers/ddj-flx4.json).

## Tests

The tests run the pages in headless Chrome with a simulated FLX4 and generated test songs. They need Node.js, Python 3 with numpy, and ffmpeg. The song-splitting tests use a tiny stand-in for the AI model with the same inputs and outputs ([`tests/mock-model.js`](tests/mock-model.js)), and run ONNX Runtime Web from `node_modules`, so they don't download anything. The lyrics tests use a stand-in LRCLIB server and a stand-in speech AI that "hears" given words, with made-up lyrics. The match tests use made-up songs with known tempos, keys, sections and vocals. The Spotify tests use a stand-in Spotify, with the real sign-in page. The DJ score tests play out blends on simulated decks, use a tiny stand-in for the listening AI ([`tests/mock-yamnet.js`](tests/mock-yamnet.js)) and made-up songs and sets. The on-screen FLX4 test uses Chrome's fake microphone as the FLX4's input and renders the effects offline to check what they do to the sound.

```
npm install
npx playwright install chromium   # or set CHROME_PATH to your own Chrome
npm test
```

## License

[GPL-3.0-or-later](LICENSE). Anyone can use, study, change and share this app. Any version someone shares has to stay open source under the same license.

## Credits

The DDJ-FLX4 MIDI numbers come from the [Mixxx](https://github.com/mixxxdj/mixxx) project's open-source DDJ-FLX4 mapping (GPL-2.0-or-later). SMART CFX, SMART FADER and a few other details were confirmed on a real FLX4 with Controller Lab. The on-screen FLX4 follows the DDJ-FLX4 drawing in the [Mixxx user manual](https://manual.mixxx.org/) for where each control sits, and Pioneer DJ's rekordbox guide for the FLX4 for what each button does.

Song splitting uses these open-source projects, all under the MIT license:

- [Demucs](https://github.com/facebookresearch/demucs) (HTDemucs, the Hybrid Transformer Demucs model) by Alexandre Défossez, Simon Rouard and Francisco Massa at Meta AI.
- [demucs-web](https://github.com/timcsy/demucs-web) by timcsy, whose ONNX conversion of HTDemucs the app downloads ([timcsy/demucs-web-onnx](https://huggingface.co/timcsy/demucs-web-onnx), pinned to one version and checked by its SHA-256). The app's code that prepares the model's input and puts its output back together follows demucs-web's.
- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) by Microsoft, which runs the model in the browser.

Timed lyrics use:

- [LRCLIB](https://lrclib.net), a free, open lyrics database. The app names itself to it in each request, as LRCLIB asks, and sends one request at a time.
- [Whisper](https://github.com/openai/whisper) by OpenAI (MIT license), the speech AI, as the ONNX versions with word timing published by onnx-community on Hugging Face ([whisper-large-v3-turbo_timestamped](https://huggingface.co/onnx-community/whisper-large-v3-turbo_timestamped) and [whisper-small_timestamped](https://huggingface.co/onnx-community/whisper-small_timestamped)), each pinned to one version.
- [transformers.js](https://github.com/huggingface/transformers.js) by Hugging Face (Apache-2.0), which runs Whisper in the browser with ONNX Runtime Web.

The app doesn't come with any lyrics.

The match score finds keys by comparing a song's notes with David Temperley's key profiles (from the Kostka-Payne corpus), and measures loudness the way ITU-R BS.1770 does.

The DJ score's listening AI is [YAMNet](https://github.com/tensorflow/models/tree/master/research/audioset/yamnet) by Google (Apache-2.0), trained on Google's AudioSet, as the ONNX export by audiojs ([audiojs/yamnet](https://huggingface.co/audiojs/yamnet), Apache-2.0), pinned to one version and checked by its SHA-256. ONNX Runtime Web runs it. Its input is computed the way YAMNet's own code does it.

The Spotify tab gets playlist and song details from the [Spotify Web API](https://developer.spotify.com/documentation/web-api), and every song links back to Spotify. Spotify is a trademark of Spotify AB; this project isn't made or endorsed by Spotify.

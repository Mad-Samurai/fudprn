# Roadmap

## Ground rules

- **Free for good.** GPL-3.0-or-later, with no accounts, trials or paid tiers.
- **Your files stay yours.** Songs, mixes, beats, song splits and lyrics live as ordinary files in folders you choose.
- **Runs in Chrome or Edge on Windows.** A desktop version is a fallback if a feature ever needs one.
- **AI does four jobs only:** the DJ score, the match score, song splitting and timing lyrics. Everything else is plain code. The AI runs on your PC, and the scoring math is fixed, so the same mix always gets the same score.

## Hardware results so far (DDJ-FLX4, Chrome on Windows)

- Chrome connects to the FLX4 from a file on the PC, and every control is mapped.
- The app can light the FLX4's pads, buttons, jog rings and level meters.
- The FLX4 shows up as a 4-channel sound output. Channels 1–2 play only in the speakers and 3–4 only in the headphones, so headphone cueing works in the browser.
- Reported audio latency is about 50 ms. That's fine for mixing. The pads didn't feel late in step 3, and the beat maker takes the delay out when it records pad hits.

## Steps

1. **Controller Lab** (done). Names every control, tests the lights and checks the speaker and headphone outputs.
2. **Song library and one deck** (done). Covers the folder library, BPM and first-beat detection, cue, hot cues, loops, tempo, scratching, EQ and headphone cue.
3. **Two decks, mixer, sync, key lock and recording** (done, tried on a DDJ-FLX4 in Brave on Windows).
   - **Sync:** BEAT SYNC makes a deck follow the other deck's tempo, picking half or double time when that's closer. Its beats line up when it starts, and small speed nudges (at most 1%) keep them lined up. After SYNC goes off, the deck keeps its tempo until the FLX4's tempo slider passes through it, so nothing jumps. A long press on BEAT SYNC makes that deck the leader.
   - **Key lock:** WSOLA time-stretching inside the deck player, with 2048-sample grains and a ±256-sample alignment search. In tests, half the kicks land within 3 ms of the beat, it holds the pitch at ±10% tempo, and it uses under 1% of one CPU core per deck. Scratching bypasses it.
   - **Recording:** the main mix is written to a 16-bit WAV in a Mixes folder inside the music folder as it records. Without folder access, the app asks where to save. Chrome shows its permission prompt and save box only during a click, and a prompt can use up the click, so when it does, the app asks for one more press instead of failing. Every failure is explained next to the REC button and in a message at the bottom of the window, and a recorder that stops getting sound is rebuilt. In browsers without File System Access (Brave until it's turned on in brave://flags, Firefox, Safari), the mix is handed to the browser in 4 MB pieces as it records (the browser keeps big ones on disk), downloaded at STOP and added to the library; the limit there is 2 GB, about 3 hours.
   - **Also:** AIFF and AIFF-C files decoded by the app itself, and a 5 ms crossfade on every jump (hot cues, loops, sync), so jumps don't click.
4. **Beat maker** (done, tried on a DDJ-FLX4 in Brave on Windows: the sounds play as soon as a pad is pressed, and recorded hits land on the steps where they were played). A 1-, 2- or 4-bar loop with 16 drum rows and three note tracks.
   - **Sounds:** Trap, Boom bap and House / EDM kits (16 sounds each), 16 soundboard effects, and 12 instruments: 808 (with slides), strings, violin, cello, pizzicato and harp (Karplus-Strong plucks), flute, clarinet, oboe, synth keys, bells (FM) and synth lead. All are synthesized, so there are no sample files or licenses to worry about. A room reverb and a gentle compressor sit on the beat's mix.
   - **Timing:** a worker clock schedules sounds 120 ms ahead on the audio clock. Swing delays every other 16th (50–75%, MPC-style), and rolls split a step into 2–4 hits. Recorded pad hits are placed by what you heard: the browser's output timestamp minus the beat mixer's look-ahead (measured, about 12 ms), snapped to the nearest step. In tests, hits land on the grid within 0.5 ms.
   - **FLX4:** HOT CUE pads are 16 step buttons with lights, SAMPLER pads are drums, BEAT JUMP is the soundboard, KEYBOARD (SHIFT + HOT CUE) plays notes in the beat's scale, and BEAT LOOP (SHIFT + BEAT JUMP) is note repeat. PLAY and CUE run the transport, CALL ◀ ▶ changes bars, and the browse knob picks rows and tracks. The level meters follow the beat.
   - **Export:** rendered offline in half-second chunks after a 2-second settle-in (so the first hit isn't squashed), trimmed so beat 1 is at 0:00, and saved as a 16-bit WAV in a Beats folder (or downloaded in Brave). It's added to the library with its BPM.
   - **Saving:** beats are kept in the browser's storage (IndexedDB) with undo, autosave and a My beats list.
5. **Song splitting** (done; ready to try on a PC). Splits a song into vocals, drums, bass and melody, once, in the background, and saves the parts next to it.
   - **Model:** HTDemucs (Demucs v4, the Hybrid Transformer Demucs by Meta AI, MIT license), as the ONNX file converted by the demucs-web project. The app downloads it once (172 MB) after asking, pinned to one version and checked against its SHA-256, and keeps it in the browser's storage (IndexedDB). A model file can also be chosen by hand.
   - **Engine:** ONNX Runtime Web 1.31.1 in a background worker, on the graphics card (WebGPU) when the browser has one and on the processor (WebAssembly) otherwise. The processor version runs on one thread, because using several needs web-server headers that a file opened from the PC can't have. If the graphics card fails part way (a driver reset, or out of memory), the app tries once more, then switches to the processor.
   - **Processing:** the song is read at 44.1 kHz and split in 7.8-second windows that overlap by a quarter, blended with linear fades. The spectrogram going into the model and the one coming out are computed in JavaScript exactly as HTDemucs does it (4096-point FFT, hop 1024, its padding), following demucs-web's code. With the real model, the app's parts match a Python version built from HTDemucs's own code to within 16-bit rounding (64–74 dB). On a synthetic test song, drums and bass came out at 19–20 dB SDR. The synthetic "singing" (a buzzy vowel synth) mostly went into melody, so the vocals still need a listen on real songs.
   - **Saving:** the app writes the parts itself as lossless 16-bit FLAC files, in `Stems/<song>/` inside the music folder, with a parts.json that records the song's size (a changed song gets split again). The Stems folder is left out of the library. In Brave with File System Access off, the parts go into IndexedDB instead.
   - **Decks:** when a song loads, its parts are decoded and handed to the deck player as 16-bit audio (about 180 MB per deck for a 4-minute song). The player adds up the parts that are on, sample by sample, with gains that fade over about 20 ms. All parts on plays the original file, so nothing changes until you switch a part off. Key lock, loops and scratching all work on the parts.
   - **FLX4:** KEYBOARD mode (SHIFT + HOT CUE) on the decks: pads 1–4 switch vocals, drums, bass and melody (SHIFT + pad solos one), 5 acapella, 6 instrumental, 7 drums and bass, 8 all. The pads light for the parts that are on and blink while the deck's song is being split.
6. **Lyrics.** Timed lyrics under each deck's waveform, with the current line highlighted and each word lighting up as it's sung when word timings exist.
   - **Find and loop by lyrics:** tap a line or word to jump there, or search for a word to see every line that has it. Pick a start word and an end word to set a loop; it snaps to the nearest beat so it stays in time, unless you choose word-exact.
   - **Lyrics from files:** an .lrc file next to the song, or synced lyrics stored inside the song file. This works offline.
   - **Lyrics from LRCLIB:** a free, open-source lyrics database with a time for each line. It needs the internet. A nudge control lines the lyrics up when your copy of a song is timed differently, for example with a longer intro.
   - **Lyrics from AI listening:** speech recognition (Whisper) runs on your PC and listens to the vocals that song splitting separates out. It gives a time for each word, so it covers songs with no lyrics online.
   - Lyrics the app looks up or makes are saved as .lrc files next to the song, so they're there offline next time. The app itself doesn't come with any lyrics.
7. **Match score.** Rates any two songs on tempo, key, energy and vocal clashes. It suggests your next song, finds mashup pairs and explains how to blend them: where to start, which EQ to swap and how long to mix.
8. **DJ score.** Rates smooth transitions, phrasing, and song choice and flow. You get live hints while you play and a full report after each mix. It can also compare your mix with a set by a DJ you rate, measured the same way.

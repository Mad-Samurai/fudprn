# Roadmap

## Ground rules

- **Free for good.** GPL-3.0-or-later, with no accounts, trials or paid tiers.
- **Your files stay yours.** Songs, mixes, beats and song splits live as ordinary files in folders you choose.
- **Runs in Chrome or Edge on Windows.** A desktop version is a fallback if a feature ever needs one.
- **AI does three jobs only:** the DJ score, the match score and song splitting. Everything else is plain code. The AI runs on your PC, and the scoring math is fixed, so the same mix always gets the same score.

## Hardware results so far (DDJ-FLX4, Chrome on Windows)

- Chrome connects to the FLX4 from a file on the PC, and every control is mapped.
- The app can light the FLX4's pads, buttons, jog rings and level meters.
- The FLX4 shows up as a 4-channel sound output. Channels 1–2 play only in the speakers and 3–4 only in the headphones, so headphone cueing works in the browser.
- Reported audio latency is about 50 ms. That's fine for mixing but may feel a little late for finger drumming, so step 4 will measure it.

## Steps

1. **Controller Lab** (done). Names every control, tests the lights and checks the speaker and headphone outputs.
2. **Song library and one deck** (done). Covers the folder library, BPM and first-beat detection, cue, hot cues, loops, tempo, scratching, EQ and headphone cue.
3. **Two decks, mixer, sync, key lock and recording** (done, tried on a DDJ-FLX4 in Brave on Windows).
   - **Sync:** BEAT SYNC makes a deck follow the other deck's tempo, picking half or double time when that's closer. Its beats line up when it starts, and small speed nudges (at most 1%) keep them lined up. After SYNC goes off, the deck keeps its tempo until the FLX4's tempo slider passes through it, so nothing jumps. A long press on BEAT SYNC makes that deck the leader.
   - **Key lock:** WSOLA time-stretching inside the deck player, with 2048-sample grains and a ±256-sample alignment search. In tests, half the kicks land within 3 ms of the beat, it holds the pitch at ±10% tempo, and it uses under 1% of one CPU core per deck. Scratching bypasses it.
   - **Recording:** the main mix is written to a 16-bit WAV in a Mixes folder inside the music folder as it records. Without folder access, the app asks where to save. Chrome shows its permission prompt and save box only during a click, and a prompt can use up the click, so when it does, the app asks for one more press instead of failing. Every failure is explained next to the REC button and in a message at the bottom of the window, and a recorder that stops getting sound is rebuilt. In browsers without File System Access (Brave until it's turned on in brave://flags, Firefox, Safari), the mix is handed to the browser in 4 MB pieces as it records (the browser keeps big ones on disk), downloaded at STOP and added to the library; the limit there is 2 GB, about 3 hours.
   - **Also:** AIFF and AIFF-C files decoded by the app itself, and a 5 ms crossfade on every jump (hot cues, loops, sync), so jumps don't click.
4. **Beat maker** (next). A 16-step sequencer with the FLX4 pads as drum pads or a soundboard, and beats exported as WAV into your library.
5. **Song splitting.** An open-source separation model, such as Demucs, splits a song into vocals, drums, bass and melody. Each song is split once, in the background, and the parts are saved next to it. On the decks, the pads switch parts on and off in Keyboard mode (SHIFT + HOT CUE), as Mixxx does. That gives instrumentals, acapellas and mashups.
6. **Match score.** Rates any two songs on tempo, key, energy and vocal clashes. It suggests your next song, finds mashup pairs and explains how to blend them: where to start, which EQ to swap and how long to mix.
7. **DJ score.** Rates smooth transitions, phrasing, and song choice and flow. You get live hints while you play and a full report after each mix. It can also compare your mix with a set by a DJ you rate, measured the same way.

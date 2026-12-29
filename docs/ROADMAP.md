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
2. **Song library and one deck** (done, being tried out). Covers the folder library, BPM and first-beat detection, cue, hot cues, loops, tempo, scratching, EQ and headphone cue.
3. **Two decks, mixer, sync and recording.** Adds the crossfader, beat sync, keylock and recording mixes to files in your library. Also adds AIFF songs, which need the app's own decoder because Chrome can't read them.
4. **Beat maker.** A 16-step sequencer with the FLX4 pads as drum pads or a soundboard, and beats exported as WAV into your library.
5. **Song splitting.** An open-source separation model, such as Demucs, splits a song into vocals, drums, bass and melody. Each song is split once, in the background, and the parts are saved next to it. On the decks, the pads switch parts on and off in Keyboard mode (SHIFT + HOT CUE), as Mixxx does. That gives instrumentals, acapellas and mashups.
6. **Match score.** Rates any two songs on tempo, key, energy and vocal clashes. It suggests your next song, finds mashup pairs and explains how to blend them: where to start, which EQ to swap and how long to mix.
7. **DJ score.** Rates smooth transitions, phrasing, and song choice and flow. You get live hints while you play and a full report after each mix. It can also compare your mix with a set by a DJ you rate, measured the same way.

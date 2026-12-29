# Füd Prn DJ

A free, open-source DJ and beat-making app that runs in Chrome or Edge. No account, no subscription and no time limit. Your songs, mixes and beats stay on your own drive.

It's built step by step for the **Pioneer DJ DDJ-FLX4** controller on Windows. Füd Prn DJ is a working name.

## Where it stands

| Step | What it adds | Status |
|---|---|---|
| 1 | Controller Lab: tests the controller, its lights and the speaker/headphone split | Done |
| 2 | Song library and one deck | Done, being tried out |
| 3 | Two decks, mixer, sync and recording | Next |
| 4 | Beat maker on the 16 pads | Planned |
| 5 | Song splitting into vocals, drums, bass and melody | Planned |
| 6 | Match score for picking songs and mashups | Planned |
| 7 | DJ score with live hints and a report after each mix | Planned |

Details are in [docs/ROADMAP.md](docs/ROADMAP.md).

## Try it

1. Download [`index.html`](index.html), the app.
2. Close rekordbox, Serato and other DJ apps, since Windows usually lets only one app use the controller at a time.
3. Plug in the DDJ-FLX4, open `index.html` in Chrome or Edge, and allow MIDI when asked.
4. Press **Choose music folder** and pick the folder with your songs.

For headphone cueing, make the DDJ-FLX4 your sound output. The app plays the main mix on its speaker output and the cue on its headphone output.

[`labs/controller_lab.html`](labs/controller_lab.html) checks a controller before you use the app. It names every control you touch, runs a light show and tests the speaker and headphone outputs.

## What works so far

- A song library read from a folder on your drive, subfolders included, with title, artist and BPM tags from MP3 and FLAC files. Songs can be MP3, WAV, FLAC, M4A/AAC, OGG or Opus. AIFF isn't supported yet, because Chrome can't decode it.
- Automatic BPM and first-beat detection, plus a zoomed waveform.
- One deck: play, cue, hot cues, loops, beat loops, beat jump, tempo, and jog-wheel scratching and nudging.
- A mixer channel with trim, a 3-band EQ that can cut a band out completely, a filter, a volume fader and headphone cue.
- The FLX4's deck 1 and mixer controls, the browse knob and LOAD, pad lights, and DJ-software mode (the keepalive message DJ apps send).
- Sampler pads: drums on the left deck and a soundboard on the right, made from synthesized sounds without sample files.

## Controllers

Only the DDJ-FLX4 so far. Its MIDI map is in [`controllers/ddj-flx4.json`](controllers/ddj-flx4.json).

## Tests

The tests run the pages in headless Chrome with a simulated FLX4 and generated test songs. They need Node.js, Python 3 with numpy, and ffmpeg.

```
npm install
npx playwright install chromium   # or set CHROME_PATH to your own Chrome
npm test
```

## License

[GPL-3.0-or-later](LICENSE). Anyone can use, study, change and share this app. Any version someone shares has to stay open source under the same license.

## Credits

The DDJ-FLX4 MIDI numbers come from the [Mixxx](https://github.com/mixxxdj/mixxx) project's open-source DDJ-FLX4 mapping (GPL-2.0-or-later). SMART CFX, SMART FADER and a few other details were confirmed on a real FLX4 with Controller Lab.

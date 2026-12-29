# Füd Prn DJ

A free, open-source DJ and beat-making app that runs in Chrome or Edge. No account, no subscription and no time limit. Your songs, mixes and beats stay on your own drive.

It's built step by step for the **Pioneer DJ DDJ-FLX4** controller on Windows. Füd Prn DJ is a working name.

## Where it stands

| Step | What it adds | Status |
|---|---|---|
| 1 | Controller Lab: tests the controller, its lights and the speaker/headphone split | Done |
| 2 | Song library and one deck | Done |
| 3 | Two decks, mixer, sync, key lock and recording | Done, tried on a DDJ-FLX4 |
| 4 | Beat maker on the 16 pads | Next |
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

Press **● REC** in the mixer to record your mix. The first time, the browser asks for permission to save into your music folder; allow it, and the mix goes into a **Mixes** folder there as a WAV file. If you don't allow it, the app asks where to save instead, right away or on your next press of REC.

While it records, a red **● REC** light with the time shows at the top of the page, and the text next to the button shows the time, size and file name. If recording can't start, that text turns red and says why.

Press **■ STOP** to finish the file. Until then, Chrome writes to a temporary file whose name ends in `.crswap`, and it renames it to the `.wav` when you press STOP. A recording that isn't stopped (because the tab or the browser closed) is lost, so the app warns you before you close the tab.

**Using Brave?** Brave keeps its File System Access feature off unless you turn it on, so the app can't remember your music folder or save mixes into it. REC still works: the mix downloads as a WAV file when you press STOP, and it shows up in the library until you close the tab. To turn the feature on, type `brave://flags` in the address bar, search for **File System Access**, set it to **Enabled** and relaunch Brave. Firefox and Safari don't have this feature, so they work the same way as Brave with it off.

[`labs/controller_lab.html`](labs/controller_lab.html) checks a controller before you use the app. It names every control you touch, runs a light show and tests the speaker and headphone outputs.

## What works so far

- A song library read from a folder on your drive, subfolders included, with title, artist and BPM tags from MP3, FLAC and AIFF files. Songs can be MP3, WAV, FLAC, AIFF, M4A/AAC, OGG or Opus. Chrome can't decode AIFF, so the app reads AIFF files itself.
- Automatic BPM and first-beat detection. Both decks' zoomed waveforms share one time scale, so beats that line up by ear line up on screen too.
- Two decks: play, cue, hot cues, loops, beat loops, beat jump, tempo, and jog-wheel scratching and nudging.
- Beat sync: a deck follows the other deck's tempo, at half or double time when that's closer, and keeps its beats lined up.
- Key lock: change the tempo without changing the key. The app time-stretches the audio itself (WSOLA), using under 1% of one CPU core per deck.
- A two-channel mixer: trim, a 3-band EQ that can cut a band out completely, a filter, volume faders, a crossfader, and headphone cue on the FLX4's headphone output.
- Mix recording to a WAV file, written to disk as you play.
- Every FLX4 control for both decks and the mixer, with pad, button and level-meter lights, and DJ-software mode (the keepalive message DJ apps send).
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

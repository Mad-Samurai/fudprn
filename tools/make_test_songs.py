# Makes short test songs with known tempos and first-beat times, for the app's tests.
# Usage: python3 tools/make_test_songs.py <output folder>   (needs numpy; ffmpeg for the MP3 and FLAC)
import numpy as np, wave, sys, os, shutil, subprocess
SR = 44100
def song(bpm, first, secs, seed):
    rng = np.random.default_rng(seed)
    n = int(SR * secs); x = np.zeros((n, 2))
    beat = 60.0 / bpm
    t = np.arange(int(SR * 0.35)) / SR
    kick = np.sin(2 * np.pi * (45 * t + (150 - 45) * 0.04 * (1 - np.exp(-t / 0.04)))) * np.exp(-t / 0.12)
    th = np.arange(int(SR * 0.05)) / SR
    hat = rng.standard_normal(th.size) * np.exp(-th / 0.012)
    hat = np.diff(np.concatenate([[0], hat]))  # brighter
    k = 0
    while True:
        tb = first + k * beat
        if tb >= secs - 0.4: break
        i = int(round(tb * SR))
        x[i:i + kick.size, :] += 0.8 * kick[:, None][: n - i]
        j = int(round((tb + beat / 2) * SR))
        if j + hat.size < n: x[j:j + hat.size, :] += 0.25 * hat[:, None]
        # bass note each beat and a chord pad every bar for mid content
        bt = np.arange(int(SR * beat * 0.8)) / SR
        f = [55, 55, 65.4, 49][k % 4]
        bass = 0.25 * np.sin(2 * np.pi * f * bt) * np.exp(-bt / 0.3)
        x[i:i + bass.size, :] += bass[:, None][: n - i]
        if k % 4 == 0:
            ct = np.arange(int(SR * beat * 3.5)) / SR
            pad = sum(np.sin(2 * np.pi * fr * ct) for fr in (220, 261.6, 329.6)) * 0.05 * np.minimum(1, ct / 0.05)
            x[i:i + pad.size, :] += pad[:, None][: n - i]
        k += 1
    x /= max(1e-9, np.abs(x).max()) / 0.9
    return (x * 32767).astype(np.int16)
def write(path, data):
    with wave.open(path, 'wb') as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(data.tobytes())
out = sys.argv[1]
os.makedirs(os.path.join(out, 'sub'), exist_ok=True)
write(os.path.join(out, 'Test Groove 124.wav'), song(124, 0.25, 40, 1))
write(os.path.join(out, '07 - DJ Test - Name Parse.wav'), song(98, 0.40, 30, 2))
tmp = os.path.join(out, 'tmp_140.wav')
write(tmp, song(140, 0.10, 30, 3))
if shutil.which('ffmpeg'):
    ff = ['ffmpeg', '-y', '-loglevel', 'error', '-i']
    subprocess.run(ff + [tmp, '-codec:a', 'libmp3lame', '-b:a', '192k', '-metadata', 'title=Trap Test',
                         '-metadata', 'artist=F\u00fcd Prn', '-metadata', 'TBPM=140', os.path.join(out, 'trap_test.mp3')], check=True)
    subprocess.run(ff + [os.path.join(out, '07 - DJ Test - Name Parse.wav'), '-metadata', 'TITLE=Flac Title',
                         '-metadata', 'ARTIST=Flac Artist', '-metadata', 'BPM=98', os.path.join(out, 'sub', 'flac_test.flac')], check=True)
    os.remove(tmp)
    # AIFF: a 126 BPM groove with ID3 tags (for sync with the 124 BPM song), and a 32-bit float AIFF-C at 48 kHz
    tmp2 = os.path.join(out, 'tmp_126.wav')
    write(tmp2, song(126, 0.15, 40, 4))
    subprocess.run(ff + [tmp2, '-c:a', 'pcm_s16be', '-write_id3v2', '1', '-metadata', 'title=AIFF Groove',
                         '-metadata', 'artist=F\u00fcd Prn', '-metadata', 'TBPM=126', os.path.join(out, 'AIFF Groove.aiff')], check=True)
    subprocess.run(ff + [os.path.join(out, 'Test Groove 124.wav'), '-ar', '48000', '-c:a', 'pcm_f32be',
                         os.path.join(out, 'sub', 'float_test.aifc')], check=True)
    os.remove(tmp2)
else:
    print('ffmpeg not found: skipped the MP3 and FLAC test songs')
print('ok')

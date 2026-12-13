# RateHive overlay sound cues

Five events make noise, and every one of them is a row in `js/audio.js`. The
overlay calls `playSound(kind)` and nothing else knows how the sound is made —
sample or oscillator, that is the cue table's business.

| Cue | Fires on | Sample | What the sample is | Synth fallback |
| --- | --- | --- | --- | --- |
| `start` | prediction opens | `sounds/start.wav` | Rising stepped sci-fi alert: 40ms to full level, sweeping 150 Hz → 1.3 kHz in ~0.9s, stuttered every ~40ms | C5–E5–G5 triangle arpeggio |
| `locked` | prediction locks | `sounds/locked.wav` | Bright descending cyber whoosh — the door shutting | 392 → 330 Hz square |
| `paid` | resolved, paid | `sounds/paid.wav` | Slow-blooming sci-fi confirm, +23 semitones over ~1s | Four-note arpeggio to C6 |
| `refunded` | canceled | `sounds/refunded.wav` | Descending deny bleep | 392 → 311 Hz sine |
| `whale` | big bet popup | — | Deliberately none | 880 / 1175 / 1568 Hz sparkle |

## Routing

Four modes per cue, set in the dashboard's **Sound Cues** section and carried
in the URL as `sound_start`, `sound_locked`, `sound_paid`, `sound_refunded`:

- `sample` — the pack file only
- `synth` — the original oscillator recipe only
- `both` — the file **and** the synth, for a transient plus a bloom
- `off` — silence

`start` ships on `sample`; the other three ship on `synth`, which is the
behaviour they had before samples existed. That split is deliberate: the start
cue was chosen against the panel entry and measured for it, while the other
three have only been picked by analysis, so they stay one dropdown away from
the sound the overlay has always made.

`whale` has no sample on purpose. It belongs to a bet popup, not to a
prediction state, and the synthesized sparkle is already timed to the confetti
that fires with it.

## Why `<audio>` and not WebAudio buffers

The samples have to play in OBS, in the dashboard preview, and from a plain
`file://` double-click. `new Audio()` with `preload="auto"` needs no fetch, no
`decodeAudioData`, and no CORS — `fetch()` on `file://` fails outright, which
would have made samples silently unavailable in exactly the case a streamer
tests first. The pool holds two elements per cue so a rapid fire (start, lock,
resolve in a burst) restarts cleanly instead of cutting the previous tail.

The synthesized cues stay on WebAudio because that is the only way to build
them with no assets.

## Fallback

- A sample that fails to load (missing file, bad deploy) is added to
  `failed`, and its cue degrades to the synth recipe. A partial deploy sounds
  different, not silent.
- `volume: 0` returns before touching anything.
- `off` returns before touching anything.
- A rejected `play()` (browser autoplay policy in a preview tab) is swallowed.
  OBS does not block it, and there is no useful fallback once the browser has
  decided the page may not make noise.

## Levels

The pack files arrive peak-normalised to −12 dBFS, which is far hotter than the
synth cues at `0.18` gain, so each sample carries its own trim in `CUES`
(`start` 0.62, `locked` 0.5, `paid` 0.6, `refunded` 0.55). Effective gain is:

```
element.volume = master * sampleLevel * cue.gain
```

- **Sound Effects Volume** (0–100%) is the master dial and applies to both
  kinds.
- **Sample Level** (0–2×) trims the sampled half only, so the two can be
  balanced without making the synth cues louder.
- Per-cue gains are constants in the table, not dashboard controls: four more
  sliders for a stream overlay is more surface than the problem deserves. Edit
  the number and rebuild.

## Provenance

Samples are from **Modern UI Vol.1** by Romain Raynal (Open Sounds,
romainraynal.fr/opensounds), used under its free licence: commercial use
including streams is permitted, credit is not required for sound design but is
appreciated. Each file was trimmed of its ~37ms lead-in (with a 2ms fade so the
trim cannot click) and converted from 48 kHz/24-bit to 44.1 kHz/16-bit — the
four cues total 656 KB instead of 1.1 MB.

Do not commit the whole pack: the licence allows use inside a project, not
redistribution of the library. Only the four files this overlay plays belong in
`sounds/`.

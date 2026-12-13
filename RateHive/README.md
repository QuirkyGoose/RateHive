# RateHive

A multi-option Twitch predictions overlay for OBS, with a settings dashboard,
live preview, and a generated Browser Source URL.

Dynamic outcome bars are tinted by your top bettors' Twitch chat colors,
animated bettor popups show who is betting and how much, and results are
celebrated with sparkle confetti.

## Features

- 2–10 option predictions with proportional live bars, percentages, voter counts, and countdown timer
- Live "who is betting" popups with viewer avatar, name, points, and backed option
- A "Voting is live" alert when a prediction opens, and an optional frosted reading backdrop for bright gameplay
- Sampled sound cues for start, lock, payout and refund — each can play the pack sound, the original synthesized tone, both, or nothing
- Compact mode: capsules and bet popups only — no title bar, timer, results cards or panel
- Top-predictor chat-color tinting, or curated color themes (Neon Cyber, Sunset Gold, Royal Amethyst, Emerald Mint)
- Lock and result animations with confetti (paid / refunded states)
- Extensive dashboard customization: overlay design (RateHive / Classic), layout, fonts, corner radius, popups, and confetti — every setting updates the preview and OBS URL in real time

## Rendering engines

The overlay is drawn by two independent, purely CSS/SVG engines — no WebGL, no
canvas — so it stays light enough for OBS. The only per-frame JavaScript is the
liquid physics integrator, and it shuts itself off when every capsule is at rest:

- **Luminous Rendering Engine** (`css/luminous-engine.css`) — light and material:
  the glass panel, specular rims, grain, environment blobs, vote pulses and
  resolution ripples, and the refraction inside the liquid capsules.
- **Laminar Flow Engine** (`css/laminar-engine.css`, `js/laminar-engine.js`) —
  physics and fluidity: the spring curves and their tempo tiers, the wave
  surface and meniscus, the gooey surface tension, the damped-oscillator slosh,
  and the entry/exit choreography.

A third file sits above both: **Design Presets** (`css/presets.css`). It is the
only sheet allowed to override either engine, and it holds nothing on its own —
delete it and the overlay degrades cleanly to the RateHive design. The
dashboard's **Overlay Design** select switches between:

- **RateHive** (default) — glass panel, fixed-width capsules, a clipped liquid
  fill inside each one.
- **Classic** — the original overlay: no panel, no haze or grain, and capsule
  width itself carries the share, so the level is the whole capsule. It also
  seeds liquid off, light pulses off and the `classic-rise` entry.

A preset is a starting point, not a lock: every value it writes stays editable,
and nothing is read back out of it afterwards.

**Display modes** sit above the design, and compose with any of it. *Compact
mode* keeps the capsules and the bet popups and removes the title bar, the
timer, the results cards, the panel and the haze. The *reading backdrop* fades a
frosted scrim behind the whole stack for gameplay that is too bright to read
capsules against — in OBS its wash does the work, because a browser source has
no in-page backdrop for the blur to sample. The *voting-is-live alert* is a tab
that straddles the stack's top edge for 2.6s when a prediction opens, and never
fires on a mid-stream reconnect.

The dashboard's **Engine Status** panel reports both engines as *Active* only
after verifying their assets actually loaded, so a partial upload is visible
instead of showing up as a flat-looking overlay mid-stream.

## Quick start

1. Host this folder on any static host (for example GitHub Pages) and open `index.html`.
2. Try the interactive sandbox on the dashboard — no login needed to preview predictions and change settings.
3. Click **Connect with Twitch** and authorize.
4. Customize your overlay in the dashboard, then copy the generated **OBS Browser Source URL** (keep it private — it contains your access token).
5. In OBS Studio add a Browser Source with width `1920` and height `1080`, paste the URL, and uncheck **"Shutdown source when not visible"** so the connection stays alive across scene switches.

## Local preview

Serve the folder with any static file server (opening via `file://` will not work for Twitch login), for example:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000/index.html`. The sandbox preview works without logging in.

## Deployment

This is a plain static site (`index.html` at the root, plus `css/` and `js/`).
For GitHub Pages: push these files to a branch and select **Settings → Pages → Deploy from a branch → `(root)`**.
The included `.nojekyll` file keeps Pages serving the files exactly as-is.

## Setup guide

See `README.html` (linked as **Setup Tutorial & Features Guide** in the dashboard) for full OBS setup instructions.

## Credits

The multi-option prediction overlay concept — and the original design the
**Classic** preset restores — comes from
[GXPreds](https://graveyard420woo.com/GXPreds/). Thanks to its creator for the
idea this is built on.

The sampled sound cues are from **Modern UI Vol.1** by
[Romain Raynal](https://romainraynal.fr/opensounds), used under its free
licence. Sounds by Romain Raynal — see `SOUND.md` for the cue map, the
routing and the licence terms.

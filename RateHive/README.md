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
- Spring Intensity and Motion Tempo as independent dials, so overshoot and duration are tuned separately; ambient motion (drifting water, timer streak) is exempt from tempo
- Top-predictor chat-color tinting, or curated color themes (Neon Cyber, Sunset Gold, Royal Amethyst, Emerald Mint)
- Lock and result animations with confetti (paid / refunded states)
- Extensive dashboard customization: overlay design (RateHive / Classic), layout, fonts, corner radius, popups, and confetti — every setting updates the preview and OBS URL in real time
- Five bar layouts: horizontal capsules, stacked progress rows, floating grid pills, vertical columns and vertical rows — the last two put the level on the vertical axis, growing up from the floor. Vertical columns is the compact one: roughly 1:2 portrait capsules, so the whole stack stays narrow enough to sit in a corner without a panel behind it
- Named saved looks: save the whole dashboard as a look ("Compact", "Starting Soon"), switch between them in one click, and each one produces its own OBS URL — so a single dashboard can feed several browser sources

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

## Testing in OBS

Run `obs-test.bat` from the project root. It builds the site, serves it on port
8090, and prints the URL to paste into an OBS Browser Source:

```
http://127.0.0.1:8090/obs-test.html
```

Add it as a **Browser** source at 1920 × 1080, uncheck *Shutdown source when not
visible*, and optionally check *Control audio via OBS* to route the cues through
the OBS mixer instead of your speakers.

`obs-test.html` renders the real overlay — same engines, same markup — with two
differences: it forces preview mode with a transparent background so your scene
shows through, and it drives a scripted cycle (start → bets → lock → resolve)
that alternates **paid** and **refunded** each pass, so both stamps and both
cues get exercised without touching anything.

Drive it by hand from **Interact** (right-click the source, then click the
preview): `1` start, `2` two-option, `B` bet, `W` whale, `L` lock, `P` paid,
`R` refund, `C` clear, `A` resume the automatic loop. Any keypress stops the
loop so it cannot fight you.

Flags:

| Flag | Effect |
|---|---|
| `?hud=0` | hide the debug legend for a clean look |
| `?loop=0` | start idle; drive it entirely by hand |
| `?bg_mode=checker` | checkerboard behind the overlay, for checking transparency in a normal browser |

Every other overlay parameter works here too, so you can test a specific design
inside OBS: `obs-test.html?design_preset=classic&compact_mode=true&hud=0`.

Note that `locked`, `paid` and `refunded` default to the synthesized tone, so
out of the box only the start cue plays from the sample pack. To exercise all
four sampled files, add
`&sound_locked=sample&sound_paid=sample&sound_refunded=sample`.

`obs-test.html` and `js/obs-test.js` are part of the build output. They contain
no credentials and no data, but if you would rather not publish a test page on
your live site, leave those two files out when uploading.

## Saved looks

The dashboard holds one working copy of every dial, and on top of that you can
save named looks. **Save As…** stores the current state under a name; picking a
look from the dropdown applies all of it at once and rebuilds the OBS URL, so a
single dashboard can feed several browser sources — a full look for the
prediction segment, a compact one for gameplay.

The label under the heading is honest about state: a look you have edited since
saving reads *modified* (amber) until you press **Save**, and the saved copy is
not touched until then. Looks live in `localStorage`, per browser, so they are
not synced anywhere.

A look can also be addressed by name:

```
overlay.html?preview=true&preset=Compact
```

This reads the same `localStorage` store, so it only resolves in the profile
that saved it — the dashboard's own preview, or a dashboard opened inside OBS's
browser. OBS's Browser Source keeps a separate profile and will not see your
looks, which is why the URL box stays the reliable path. A name that does not
resolve is announced on screen rather than silently rendering the defaults.
Explicit parameters still win over the look, so one dial can be overridden on
top of a saved configuration.

## Token security

The OBS URL contains a Twitch token that can read your channel's predictions.
Two things are done to keep it contained, and one thing is left to you.

- **The token travels in the fragment** (`#access_token=…`), never the query
  string. Fragments are not sent to the server, so the token stays out of
  access logs and out of the `Referer` header. The client id stays in the query
  because it is public and `js/twitch.js` reads it from there.
- **The dashboard scrubs it from the address bar** after the OAuth round-trip
  and holds it for the tab (`sessionStorage`). A reload keeps you connected;
  closing the tab logs you out. Nothing is written to `localStorage`.
- **You keep the URL private.** Anyone holding it can use that token until it
  expires. Avoid screenshots of the source properties and shared scene
  collections. If it leaks, revoke it at
  [twitch.tv/settings/connections](https://www.twitch.tv/settings/connections)
  and reconnect.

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

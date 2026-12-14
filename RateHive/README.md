# RateHive

A multi-option Twitch predictions overlay for OBS, with a settings dashboard,
live preview, and a generated Browser Source URL.

Dynamic outcome bars are tinted by your top bettors' Twitch chat colors,
animated bettor popups show who is betting and how much, and results are
celebrated with sparkle confetti.

## Features

- 2–10 option predictions with proportional live bars, percentages, voter counts, and countdown timer
- Live "who is betting" popups with viewer avatar, name, points, and backed option — with optional avatars, a per-viewer cooldown, and a drain-rate dial (1–10 popups/sec) so a raid cannot flood the stack
- A "Voting is live" alert when a prediction opens, and an optional frosted reading backdrop for bright gameplay
- Sampled sound cues for start, lock, payout and refund — each can play the pack sound, the original synthesized tone, both, or nothing — plus an optional glass-sparkle sample for whale bets; every cue has a **▶ Test** button in the dashboard that plays exactly what OBS will play
- Compact mode: capsules and bet popups only — no title bar, timer, results cards or panel
- Spring Intensity and Motion Tempo as independent dials, so overshoot and duration are tuned separately; ambient motion (drifting water, timer streak) is exempt from tempo
- Top-predictor chat-color tinting, or curated color themes (Neon Cyber, Sunset Gold, Royal Amethyst, Emerald Mint)
- Lock and result animations with confetti (paid / refunded states), staged as a beat: stamp → losers dim → winner surge → crown → confetti in the winner's colour → results cards
- Extensive dashboard customization: overlay design (RateHive / Classic), layout, fonts, corner radius, popups, and confetti — every setting updates the preview and OBS URL in real time
- Nine bar layouts: horizontal capsules, stacked progress rows, floating grid pills, vertical columns and vertical rows (level grows up from the floor), **tug-of-war** (one capsule split between the options by share), **leaderboard** (ranked rows with rank badges that reorder as the lead changes), **spotlight** (the leader gets a tall row, the chasers sit as chips underneath) and the **edge strip** — the default layout, a super compact single-row ticker docked flush against the page border picked by Screen Anchor Position, where status, title, pot, voters and timer lead the strip and every option keeps its title, share, points and a hairline liquid fill, and bet popups are drawn at strip scale and float just outside it. The two vertical layouts are the compact ones: roughly 1:2 portrait capsules, narrow enough to sit in a corner without a panel behind them
- Live race feedback: an **overtake** moment when the lead changes hands (new leader pulses with a light sweep, the dethroned row flashes cold), and a **photo finish** in the last 15 seconds when the top two are within 8 points of share (both rows breathe, the runner-up warms to amber)
- Timer options: **clock** (`01:30`, `00:45`) or **short** (`1:30`, `45s` under a minute), an optional **countdown ring** that drains around the pill and turns amber then red, and a blinking **CLOSING SOON** note in the final 15 seconds
- Named saved looks: save the whole dashboard as a look ("Compact", "Starting Soon"), switch between them in one click, and each one produces its own OBS URL — so a single dashboard can feed several browser sources. Looks can be **exported / imported** as a JSON file, and any overlay URL can be pasted back into the dashboard to restore its settings
- Self-hosted Outfit font (the default family) with system fallbacks, so the overlay never depends on Google Fonts being reachable
- Resilient Twitch bridge: an expired or revoked token is reported and stops retrying instead of hammering Twitch; transient failures and dropped sockets back off exponentially (3s → 30s) before giving up with an on-screen notice; and several overlays can share one token without deleting each other's subscriptions
- Optional **GPU effects layer** (WebGL, off by default): real shader fluid in the bars, shader post effects (bloom, chromatic aberration, heat haze, film grain), 3D confetti and a 3D crown — with an `auto` mode that stays on the CSS path under a software rasteriser, render-on-demand loops that stop at rest, and automatic fallback on context loss. See `GPU-EFFECTS.md`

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

### Optional GPU layer (WebGL)

Everything above is the baseline and needs no GPU. On top of it sits an
optional WebGL 1 layer (`js/gl-effects.js`, `css/gl-effects.css`) for four
heavier effects, all **off by default**:

- **Real fluid** — shader-drawn liquid in the bars (wave surface, caustics,
  bubbles, meniscus) with a per-bar slosh spring kicked by vote deltas.
- **Shader post effects** — a real FBO post chain over the GL layer: bloom,
  chromatic aberration, heat haze and film grain. It only grades pixels the
  GL layer drew, so transparent areas over gameplay stay clean. Offsets scale
  with bar height and the result is clipped to the fluid's own silhouette, so
  the 22px edge-strip capsules get a proportional grade (no bloom halo in the
  gutter, no rainbow fringe on the liquid edge). The loop reads layout once
  per update (never per animation frame) and the full-viewport FX pass is
  scissored to the crown/confetti box, keeping animation cheap.
- **3D confetti** — perspective-tumbling GPU pieces with two-sided lighting,
  replacing the 2D canvas bursts in `full` mode.
- **3D crown** — a lit crown mesh that springs between leaders, replacing the
  SVG flyer in `full` mode. It only spins for a real move (a new leader or a
  larger relocation); a plain vote's 1–2px title nudge is a silent glide, and
  the spin decays out in about a second, so the full-viewport FX canvas is not
  redrawn for seconds after every vote.

The GPU loop also settles a vote in roughly 0.4s of animation (about 31 fluid
frames) and steps at most ~80 fps on 120/144Hz displays, skipping vsyncs when
nothing asked for a redraw; an empty FX canvas leaves the compositor until
something is drawn. While the GPU fluid owns the bars, the CSS slosh oscillator
stands down entirely — including mid-oscillation if the GPU fluid switches on —
and the CSS slosh itself writes inline transforms on the fluid's leaf layers
instead of custom properties on the row, so the overlay no longer restyles its
whole subtree on every frame the surface moves. On the dashboard preview this
cut main-thread style recalc by roughly 3–5×, the GL loop's per-frame cost to
~0.15 ms, and iframe rAF callbacks in a quiet 2s window from 485 to 162.

The dashboard's **GPU Effects (WebGL)** section picks the mode
(`off` / `auto` / `lite` / `full`), trims each effect, sets the effect
strength, and shows a live readout of the mode and renderer the preview frame
actually reports. `auto` probes the renderer and stays on the CSS path under
SwiftShader/llvmpipe; `lite` (fluid + post) and `full` (all four) are explicit
overrides. Votes animate at full rate and the settled fluid keeps a low-rate
(~30fps) ambient shimmer — waves, caustics and bubbles keep drifting, as on the
CSS path — instead of freezing on its last frame; with the GPU layer off (or no
bars on screen) idle cost is zero rAF callbacks. It falls back to the CSS path
by itself on missing WebGL,
shader failure or context loss. Full details: [`GPU-EFFECTS.md`](GPU-EFFECTS.md).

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

## Tests

From the project root (the folder holding `build.mjs`), `npm test` builds `dist`,
serves it on `127.0.0.1:8055`, and runs every suite in `tests/` against the
built output — the bridge unit tests in Node, and headless-browser suites for
the overlay, the dashboard and `obs-test.html`. `npm test -- vert` runs only the
suites whose name contains "vert". It needs Node 22+ and a Chromium-based
browser (Edge or Chrome; point `RH_BROWSER` at one if it is somewhere else) and
has no npm dependencies. The `tests/` folder is not part of the published site.

Suites: `twitch-unit` (bridge, Node only), `final-check`, `features-check`,
`vert-check`, `presets-check`, `new-features`, `dash-features`, `dash-audio`,
`dash-vert`, `dash-new`, `gl-effects` (optional WebGL layer, overlay +
dashboard) and `obs-check`.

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

To watch the optional GPU layer in OBS, append `&gl_effects=lite` or
`&gl_effects=full` to the test URL (or `&gl_effects=auto`). The HUD's config
line reports the live mode and renderer string, so you can see at a glance
whether OBS handed the source a hardware GPU or SwiftShader.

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
not synced anywhere — use **Export…** to download every saved look as
`ratehive-looks.json` (a backup that survives clearing site data, or a way to
move them to another machine), and **Import…** to read one back. An imported
look is untrusted input: only ids that exist as dashboard controls, and only
primitive values, are kept.

**Importing settings from a URL.** Paste any overlay URL into the box under the
URL builder and press **Load Settings**. A `?preset=Name` that resolves in this
browser is loaded first, then every dial whose id appears in the query or the
fragment is applied on top — the same "explicit parameters win" rule the overlay
itself uses. Transport keys (`preview`, `client_id`, `access_token`) are ignored,
and an unknown select value is skipped rather than blanking the control, so a
hand-edited URL cannot leave the dashboard in a state the overlay would reject.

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

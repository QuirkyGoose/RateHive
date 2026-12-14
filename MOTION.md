# RateHive overlay motion system

ColorOS-inspired motion on the self-lit liquid-glass material. One spring
family, light as feedback. Overlay animates **only `transform` and
`opacity`** (streaks/ripples are transformed pseudo-elements, reflow is a JS
FLIP on `transform`, and ranked-layout reordering is a FLIP on the independent
`translate` property) — never `width`, `height`, `box-shadow`, or
`backdrop-filter`. Two documented exceptions, both confined to the fill:
the Liquid Capsule Physics surface is clipped with `clip-path: inset(...)`
instead of a `scaleX`, and the fluid mass carries an SVG goo `filter`.
Both are static except while a fill level is changing. Pointer-following
specular exists in the dashboard only; no pointer logic ships to OBS.

## Two engines

The sheet is split along one seam: **light** vs **motion**. Load order is
base → luminous → laminar → presets, and nothing in the base sheet emits light
or moves.

| File | Engine | Owns |
| --- | --- | --- |
| `css/overlay.css` | — (base) | Structure, layout, typography, `color-scheme: dark`. Geometry tokens only. |
| `css/luminous-engine.css` | **Luminous Rendering** | Glass panel (`backdrop-filter`, specular rims, inset shadows), SVG grain, environment blobs + preview backdrop, the light pillar (vote pulses, resolution ripples, timer chase streaks, timer urgency, status-dot glows), the liquid capsules' internal refraction. Dials: `--blob-opacity`, `--glass-tint`, `--rim-brightness`, `--light-pulses`. |
| `css/laminar-engine.css` | **Laminar Flow** | The `linear()` spring tokens, their intensity tiers and the `--dur-*` tempo tiers, the SVG wave surface + meniscus, the gooey `feGaussianBlur` filter, progressive reveal choreography, entry/exit shell transitions. |
| `js/laminar-engine.js` | **Laminar Flow** | The geometry and triggering half: wave tiles, goo `<defs>`, spring-tier selection, `enter`/`beginExit`/`finishExit`/`replay`, the FLIP height reflow and the slosh integrator. Exposes exactly one global, `window.RateHiveLaminar`. |
| `css/presets.css` | **Design Presets** | A layer *above* both engines. It may override Luminous material or Laminar motion, and it is the only file allowed to. Nothing is defined only here — delete it and the overlay degrades to the RateHive design. |

`engine.js` renders data and decides *what* to show; `laminar-engine.js`
decides *how it arrives*. Anything that would have been a magic number shared
between a CSS transition and a JS cleanup timer lives in `laminar-engine.js`
(`EXIT_MS`, `REFLOW_MS`) so the two cannot drift.

Neither engine uses WebGL or canvas. Luminous animates only
`opacity` and `transform`; Laminar animates only `transform` and custom
properties. The wave loop is a `translate` on one 2000px track per bar.

## Design presets

`#rh-root[data-preset="classic"]` restores the original overlay, and the
dashboard's **Overlay Design** select seeds the settings that make it work
(liquid off, light pulses off, `classic-rise` entry). A preset is a starting
point, not a lock: every value it writes stays editable, and nothing is read
back out of the preset afterwards.

It cannot be a bundle of settings, because the two designs differ
structurally rather than cosmetically:

| | RateHive | Classic |
| --- | --- | --- |
| Panel | one glass panel around everything | none — the stage is a bare layout box |
| Capsules | fixed width, shared row | width proportional to share |
| Level | a fill inside the capsule | the capsule's own width |
| Fill | clipped pill with a liquid surface | full-bleed flat gradient |
| Haze / grain | environment blobs + SVG grain | neither |

The width model reuses the original's formula —
`flex-grow: 0.35 + fill * count * 1.45` — but computes it in CSS from
`--fill-ratio` (per bar) and `--rh-weight-k` (once per render on `.rh-bars`),
so restoring it needed no per-bar JavaScript. `--bar-weight` stays deleted.

**Known deviation:** with identical `flex-grow` values (2.96 / 2.09 / 1.28 /
0.87) the classic row measures 284 / 272 / 253 / 240 where the original
measured 313 / 281 / 244 / 212. Same total, same mechanism, gentler ramp: the
row is `flex-basis: auto`, so only the leftover space is distributed, and v2's
chips and titles are intrinsically wider than v1's, leaving less of it. A
`flex-basis: 0` would be strictly proportional but pushes the smaller options
onto their `min-content` floor and collapses the row into one large capsule
plus three equal ones — measured 343 / 243 / 236 / 228. The gentle ramp was the
better of the two.

Classic also suppresses the liquid stack entirely (`display: none`) rather than
just turning the toggle off. The fluid body is seated below the wave surface,
so leaving it in place paints a dark band across the top of a capsule that has
no surface to justify it.

The one piece of per-frame JavaScript is the liquid physics integrator
(below). It is a **bounded** rAF loop: it starts when a capsule is disturbed
and cancels itself the moment every capsule is at rest, so an idle overlay
runs no loop at all.

## Display modes

Three settings change *what is on screen* rather than how it moves. They
compose with any layout and any design preset, and none of them introduces a
duration that is not a tempo tier.

### Compact

`data-compact="on"` keeps the capsules and the bet popups and drops everything
else: title bar, floating timer, results cards, preview hint, the panel itself
and the environment haze. Two files share the work, because the seam still
applies — `overlay.css` hides the chrome, `luminous-engine.css` dissolves the
glass, and the base sheet never overrides an engine.

The haze goes with the panel. Vote pulses are light pooling *behind glass*; with
no glass in front of them the same blobs read as coloured fog hanging off the
bars. The capsules keep their own background, border and shadow, so they stand
on their own — and the reading backdrop below is the answer when they do not.

### Reading backdrop

`--rh-frost` (0..1; the dashboard slider is 0–100) fades in a `.rh-scrim`: one
rounded layer behind the whole stack, overhanging it by 16px on every side. It
is the only layer in the system whose job is to *remove* light instead of add
it.

It drives two mechanisms because they do different work. The wash — a static
`rgba(6, 8, 14, 0.62)` at `opacity: var(--rh-frost)` — is what raises contrast,
and it is the only half that does anything in OBS: the page is transparent
there, so `backdrop-filter` has no in-page backdrop to sample and the blur is a
no-op. The blur bites only in the dashboard preview, where the simulated
gameplay is painted by the same page. That is a real limitation rather than a
bug — a browser source cannot blur the game behind it, because the game is not
in the page — and the wash is why the feature still works on stream.

The ramp is a transition on `opacity`, so switching it on or off never cuts a
material. The blur radius tracks the same dial and steps rather than ramps;
under a fading wash that step is invisible.

### Voting-is-live alert

`.rh-live-alert` is a tab that straddles the stack's top edge, fired 620ms after
a prediction opens — long enough for the entry to land, short enough to still
read as "this just started". It holds 2.6s and leaves.

It is a **shell** child, not a stage child, so compact mode cannot hide it: an
alert that vanishes when you strip the chrome is missing at the one moment it
matters. Centring uses the individual `translate` property and the entrance uses
`transform`, so the two never fight over one property — the same split the wave
drift uses.

It does not fire on `isMidstreamResume` or on the sandbox's silent first render:
a reconnecting overlay must not announce a prediction that has been open for
minutes. In compact there is no top edge to straddle, so the alert centres over
the capsules instead — above the stack is not an option, because the shell
scales from its top-left corner and anything parked outside it is pushed off the
viewport at any scale above 1.

## Layouts: tug-of-war, leaderboard, spotlight, edge strip

Four layouts go beyond moving the level around a capsule — they change what
the stack *is*. All four are pure CSS, so neither engine's JS had to learn
about them. Tug-of-war, leaderboard and spotlight are geometry in `overlay.css`
with one section of `presets.css` restating the fill for the Classic preset.
The edge strip spans the three sheets — geometry in `overlay.css`, the
docked-tab material in `luminous-engine.css`, the alert and stamp placement in
`laminar-engine.css` — plus Classic §3d in `presets.css` and two rules in
`gl-effects.css`.

- **Tug-of-war** (`data-layout="tug"`): `.rh-bars` becomes one row and each
  `.rh-bar` is a segment whose `flex-grow` *is* `--fill-ratio` (floored at
  0.04 so a zero-point option keeps a visible stub). The bar itself is the
  fill, so the inner `.rh-bar-fill` and the flying crown are switched off and
  the labels sit centred inside their segment. No new motion: the same
  `--spring-soft` flex interpolation that animates every other layout carries
  the split.
- **Leaderboard** (`data-layout="leaderboard"`): full-width rows sorted by
  points, with a `.rh-rank` badge (`#1`…`#4`) the engine writes from the live
  standings. Fill stays the pot share, as stacked.
- **Spotlight** (`data-layout="spotlight"`): the leader takes a full-width row
  at `--rh-spot-height` (2.15 × bar height) and the chasers become equal chips
  in one row underneath. With no votes there is no leader, so every option
  sits as an equal chip.
- **Edge strip** (`data-layout="edge"`): the super compact preset and the
  default layout, docked flush to the page border picked by Screen Anchor
  Position. `#rh-root` drops
  its padding so the shell touches the viewport edge; `.rh-stage` becomes one
  wrapped row where a micro header (status, title, pot + voters, timer) leads
  and each `.rh-bar` is a hairline capsule at `--rh-edge-h` (~22.5px at
  defaults) that keeps its clipped liquid fill, title, share and points. The
  strip grows by wrapping to a second row rather than clipping, and micro
  liquid tokens (`--rh-wave-amp: 1.5px`, `--slosh-travel: 2px`) keep the fill
  from looking noisy inside the thin capsule. Geometry lives in `overlay.css`;
  the docked-tab radius (`--rh-edge-radius`, per anchor) and shorter shadow are
  material and live in `luminous-engine.css`; the live alert hangs outside the
  strip and the stamp is pinned to the strip row in `laminar-engine.css`;
  Classic restates its width encoding in `presets.css` §3d; `gl-effects.css`
  keeps the flat row shadow and swaps the inline crown for the 3D one (scaled
  0.62 in `flyCrown()`). Inline bet popups are `position: absolute` just
  outside the stage (below, or above for bottom anchors) so they never resize
  the strip; they are also drawn at strip scale (10.8px type, 16px avatar
  ring, ~25px tall against the standard 44px, halved rise) and, while the
  live alert hangs under the strip, the popup row steps below it
  (`#rh-root:has(.rh-live-alert.is-in) .rh-popups-inline`). The per-option
  voter label is dropped because the header already shows the total.

**Reordering is a FLIP on `translate`, not `transform`.** The DOM order *is*
the display order — flexbox does the rest — so `syncRankOrder()` measures every
row, re-appends them in the new order, inverts the move with
`el.style.translate`, then releases it to zero under `.is-reordering`
(`transition: translate`). The independent `translate` property is deliberate:
`transform` is owned by the vote pulse, the overtake pulse and the winner pop,
and a FLIP sharing it would cancel those mid-flight.

Because bars are addressed by `data-outcome-id` rather than DOM index, the rest
of the engine (crown, winner classes, whale surge, popups) still finds the
right row after a reorder. `barForOutcome(id, fallbackIndex)` is the lookup.

Two traps this exposed, both fixed:

- **`.rh-bars.is-entering` has to come off when the entrance ends.** While it
  stays on, `appendChild` removes and re-inserts the moved row, which restarts
  `rh-bar-in` (a 450ms delay with `backwards` fill) — rows blinked out and
  dropped back in instead of gliding. `armEntering()` in `laminar-engine.js`
  removes the class on the last child's `animationend` (fallback timer for
  reduced motion), and `syncRankOrder()` clears it before moving nodes so a
  rank change inside the entrance window still glides.
- **The crown has to re-anchor after the winner pop.** `flyCrown()` measures
  the title's bounding rect, which includes the winner pop's scale; landing
  the crown at 520ms mid-pop left it a few pixels off once the pop settled.
  `endPrediction()` listens for the winner bar's `rh-winner-pop`
  `animationend` and calls `flyCrown()` again — the drift branch glides it to
  the corrected anchor instead of snapping.

## Springs

Generated once from the damped-oscillator step response
`p(t) = 1 - e^(-ζωt)·(cos(ωd·t) + ζ/√(1-ζ²)·sin(ωd·t))`, `ωd = ω√(1-ζ²)`,
sampled at equal stops with `ω·T = 9` (settles by t=1), emitted as CSS
`linear()` custom properties in `laminar-engine.css`:

| Token | Source | Character |
| --- | --- | --- |
| `--spring-soft` | ζ = 0.75 | ~2.8% overshoot, calm settle. Pair with 600–800ms. |
| `--spring-elastic` | ζ = 0.45 | ~20% overshoot, trough ≈0.96, rebound. Pair with 900–1100ms. |
| `--spring-viscous` | ζ = 0.95, ωT = 7.5 | Overdamped, no overshoot. The liquid fill only. |
| `--ease-urgency` | cubic-bezier(0.85, 0, 0.95, 0.35) | Sharp, non-spring urgency character. |

**Spring Intensity** (dashboard) re-damps the two overshooting springs by
setting `data-spring` on `#rh-root`: `gentle` (ζ 0.90 soft / 0.68 elastic),
`balanced` (the `:root` default, no attribute), `intense` (0.58 / 0.38).
`--spring-viscous` is deliberately **not** tiered — fluid does not get
bouncier because the UI was asked to be snappier.

`linear()` carries no duration; every use below states its fixed time.
Light decay uses `cubic-bezier(.22,1,.36,1)` (not ease-out) so it holds
briefly before falling.

## Liquid physics

The capsule surface is not animated — it is **simulated**. Each capsule owns a
damped harmonic oscillator whose state is integrated in
`laminar-engine.js`, and the only thing that ever writes a non-zero state is a
change in that capsule's fill ratio:

```
a = -ω²x - 2ζωv        ω = 6.0 rad/s   ζ = 0.20
```

That is a ~1.05s period with ~2.5 visible swings and a ~4s settle. Three
consequences matter for how it reads on stream:

- **The impulse is a fill delta, not a vote.** `LAMINAR.impulse(bar, delta)` is
  called from `refresh()` with `fill - previousFill`. A vote that does not move
  a level does not move a surface — which is why one large bet on a single
  outcome rocks *every* capsule (it shifts every fill ratio) while a small bet
  in a wide field barely stirs them.
- **Impulses superpose.** A second vote mid-settle adds to the live velocity
  instead of restarting the animation, so a burst builds rather than stuttering.
  There is one record per capsule, found by element identity.
- **The loop is bounded.** `frame()` cancels its own rAF when the last record
  settles, and `impulse()` restarts it. An overlay showing a static prediction
  runs **zero** per-frame JavaScript. Records whose element left the DOM are
  dropped mid-loop.

The two physics values are written straight onto the leaf layers as inline
transforms — `translate3d(0, <x · travel>px, 0)` on `.rh-liquid-goo`,
`.rh-liquid-sheen` and `.rh-liquid-surface`, and `scaleY(<flatness>)` on
`.rh-wave-track`:

| Value | Range | Meaning |
| --- | --- | --- |
| surge (`x · --slosh-travel`) | −3.75 … 3.75px (edge strip: ±2.5px) | Vertical displacement. Positive = the level rose, so the translate is negated. |
| flatness | 0.12 … 1 | Flatness of the wave tile, mapped from `abs(v) / 4`. 0.12 at rest is the idle ripple; 1 is fully agitated. |

`--slosh-travel` is still the layout-owned dial (3px standard, 2px in the edge
strip): the integrator reads it once per impulse and multiplies in JS. Both
values are rounded (2 / 3 decimals) so a settled capsule lands on exactly `0`
and `0.12` rather than drifting on float noise. `.rh-bar { --slosh: 0;
--wave-scale: 0.12 }` stays as the CSS resting default for a capsule that has
never been disturbed.

**Why inline transforms, not custom properties.** Writing `--slosh` and
`--wave-scale` onto `.rh-bar` was an inherited custom-property change on a row
with ~40 descendants, and with the sheets' `:has()` rules reaching up to the
stage Chromium restyled ~240 elements on every frame the spring moved. In the
dashboard preview the oscillator never fully rests (demo votes arrive every
4.2s), so that was a style recalculation of most of the overlay every frame —
the main-thread cost behind the preview's stutter. An inline transform on each
leaf layer restyles only that layer (four elements per bar) and produces the
same computed value the custom property resolved to. While the GPU fluid is
driving the bars (`data-gl-fluid="on"`) the oscillator stands down entirely:
the CSS fill is `display:none` and the shader runs its own slosh, so
`impulse()` returns `false` and no loop starts. If the GPU fluid switches on
while a spring is still settling, `frame()` parks the record and drops it on
its next frame rather than finishing the oscillation on a hidden subtree.

**Why the surge and the flatness live on different elements.** They compose
badly on one node: a `scaleY` keyed to `--wave-scale` with
`transform-origin: 50% 100%` and a `translateY` keyed to `--slosh` would
overwrite each other in a single `transform`, and anchoring the scale at the
bottom made the surface *dip* on a positive impulse. So the surge is a
`translate3d` on `.rh-liquid-surface` (and the goo wrapper and sheen), and the
flatness is a `scaleY` on the inner `.rh-wave-track`. The drift keyframes are
written against the **individual `translate` property**, not `transform`, so the
travelling wave and the static `scaleY` coexist instead of racing.

**Geometry budget.** A positive impulse raises the surface, so the fluid mass
must have somewhere to go without exposing the capsule or breaking the rim:

```
--slosh-travel:   3px
--slosh-overhang: calc(var(--slosh-travel) * 1.25 + 2px)   /* 5.75px */
--rh-wave-pad:    6px    /* wave amplitude + max surge */
```

`.rh-liquid-body` and `.rh-liquid-sheen` overhang the fill clip by
`--slosh-overhang`, and `--rh-wave-pad` is sized for the wave *plus* the surge at
the clamp. Measured at `--slosh: 1.25`: crest clearance 3.64px below the capsule
rim, body base 3.39px below the clip — no gap, no clipping.

`prefers-reduced-motion` short-circuits the integrator at the entry point:
`impulse()` returns `false` and starts no loop, leaving the surface parked at
`--slosh: 0`, `--wave-scale: 0.12`.

## Tempo

Character and tempo are separate dials, and they are deliberately not the same
control. **Spring Intensity** changes *how* something moves (which damping the
spring has); **Motion Tempo** changes *how long* it takes. A system that only
has the first can be snappy but cannot be slow, and vice versa.

Every interaction duration is one of seven tiers multiplied by one variable:

| Token | At scale 1 | Used for |
| --- | --- | --- |
| `--dur-instant` | 0.18s | class toggles |
| `--dur-micro` | 0.3s | bumps, chip/state exits, urgency ramp |
| `--dur-quick` | 0.45s | small reveals, light pulses |
| `--dur-base` | 0.65s | the default — reveals, stamps, pulses, glides |
| `--dur-slow` | 0.9s | fill sweeps, settles |
| `--dur-hero` | 1s | pop, winner |
| `--dur-celebration` | 1.1s | the long sheen sweep |

`--motion-scale` multiplies all seven at once (dashboard range 0.6–1.6). At `1`
every tier equals the duration it replaced, so the default is
behaviour-preserving; the dial only ever deviates from the shipped timing.
Verified live: `.rh-bar`'s transition computes to `0.702s` at scale 1, `0.9828s`
at 1.4 and `0.5265s` at 0.75 — proportional and reversible.

**What is deliberately NOT on the scale:** every ambient loop — wave drift
(18s), caustics (7.5s), rising bubbles (11s), blob drift (28–36s), the timer
chase (3.2 / 2.2 / 0.9s) and the wave's agitated speed (2.8 / 1.8s). A slower
stream must not make the water flow slower or the countdown streak languid.
Those are the only bare durations left in the sheets, which makes "a raw `s`
inside a `transition:` or `animation:` declaration" a useful audit query.

Stagger offsets are scaled too (`calc(0.09s * var(--motion-scale))`), so the
choreography spreads proportionally instead of the delays staying fixed while
the durations move — otherwise a slow tempo would collapse a stagger into a
simultaneous move.

## Motion spec

> Every duration in the table below is a tier at `--motion-scale: 1`. The
> column states the shipped value; multiply by the scale for the live one.

> **The Classic preset overrides three rows here** and nothing else: *Bar fill
> change* becomes a full-bleed flat gradient with no clip, wave, rim or bubbles;
> *Resolution winner* drops the elastic pop for a 2px lift and a 300ms
> `box-shadow` bloom; *Resolution loser* stops compressing (no `scale(0.98)`).
> Every **duration** still applies, because the preset changes what the capsule
> looks like, not how long anything takes.

| Trigger | Property | Easing token | Duration | What changes visually |
| --- | --- | --- | --- | --- |
| Panel entry | shell `transform` + `opacity` | `--spring-soft` (slide) / `--spring-elastic` (pop) | 700ms / 1000ms | Style from dashboard (`data-transition`): Slide Up `translateY(120%)`, Slide Down `translateY(-120%)`, Spring Pop `scale(0.6)`, Soft Fade opacity-only 400ms ease-in-out; transitions OFF crossfades 300ms linear with no transform |
| Panel exit (resolved) | shell `transform` + `opacity` | same as entry style | 5s hold, then style duration | Panel holds 5s after resolution for read-time, then retraces the chosen entry in reverse; on completion the shell gets `visibility:hidden` |
| Panel exit (locked/refunded/clear) | shell `transform` + `opacity` | `--spring-soft` | 700ms | Same retrace; then `visibility:hidden` |
| Header reveal | `opacity`, `transform` | `--spring-soft` | 650ms, delay 450ms | Triggers as the shell finishes sliding in; question strip rises 8px |
| Option rows reveal | `opacity`, `transform` | `--spring-soft` | 650ms, 450ms + 40ms stagger | Rows rise in expansion direction as the shell settles |
| Timer/meta reveal | `opacity`, `transform` | `--spring-soft` | 650ms, delay 630ms | Timer arrives last (lowest urgency first) |
| Vote (single) | capsule `transform` | `--spring-soft` | 650ms | Capsule pulses to scale 1.03 |
| Vote burst (≥3 in 2s) | capsule `transform` | `--spring-soft` | 500ms | Harder pulse (1.055), faster settle — intensity maps to rebound |
| Vote light | blob `::after` `opacity` | cubic-bezier(.22,1,.36,1) | 780ms (180 rise / 600 decay) | Option's env blob glows (+0.55), holds, decays |
| Vote burst light | blob `::after` `opacity` | cubic-bezier(.22,1,.36,1) | 550ms | Brighter (+0.8), faster decay |
| Number count | JS text (rAF) | easeOutCubic in JS | 280ms | Points count without jitter (tabular figures) |
| Bar fill change | fill `clip-path: inset()` (rounded, Liquid ON) / `transform: scaleX` (OFF) | `--spring-viscous` (ζ=0.95, overdamped) | 900ms | Text counts first (280ms); the liquid lags, then settles into its new level with no overshoot. Liquid ON clips the fill to a pill of the current ratio instead of scaling it, so the leading edge stays a true circular cap and the surface/bubbles are never squashed. The surface is an SVG sine tile (200px, two humps) drawn as the fill's actual top edge: the strip's troughs land on the body's top, and both are painted with the same gradient stop, so the silhouette is the wave. The tile drifts one tile per **18s** at rest — a barely-there shimmer, because at rest the strip is flattened to `--wave-scale: 0.12` — and the drift is not the slosh: the slosh is the physics integrator above, which swings the whole surface up and down. A 1.6px non-scaling white rim traces the curve as the meniscus; caustics drift inside and bubbles rise one 96×48 tile per 11s. The goo filter (blur 2.6 + alpha contrast) merges bubbles into the fluid mass; the chip gets a gentler 1.1px goo so its glyphs thicken without smearing. OFF reverts to the flat standard gradient fill with no wave, rim, bubbles or filter. Under the Classic preset the fill is neither clipped nor scaled — it is full-bleed at `opacity: var(--rh-bar-opacity)`, and the *level* is carried by the capsule's own width instead (see **Design presets**). In the two vertical layouts (`columns`, `vertical-rows`) the growth axis flips to the floor: Liquid ON drives the fill box's `height` rather than a right-hand `clip-path`, because a top-clip would slice the free surface off the moment the level dropped — the wave, goo and bubbles are positioned inside that box, so they follow the surface for free. Liquid OFF becomes `transform: scaleY` from `transform-origin: 50% 100%`. Same spring, same 900ms, same physics |
| Timer chase (open) | pill `::after` `transform` | linear | 3.2s loop | Specular streak travels the timer pill, then rests |
| Timer ≤15s | chase duration | linear | 2.2s loop | Streak quickens; rim warms |
| Timer ≤5s | chase + pill `opacity` | `--ease-urgency` | 0.9s chase / 0.83s pulse (~1.2Hz) | Amber rim pulses; urgency is easing character, no new element |
| Countdown ring | `.rh-timer-ring` `background` (`conic-gradient` from `--timer-progress`) | — | 500ms tick | Ring drains in proportion to time left; colour is amber ≤15s, red ≤5s. No animation — the engine rewrites the progress variable on each countdown tick |
| Closing note | `.rh-timer-note` `opacity` | ease-in-out | 1s loop | CLOSING SOON blinks beside the timer while urgent or critical (hidden when the option is off) |
| Lead change — new leader | capsule `transform` | `--spring-soft` | 600ms (0.92 × base) | Pulses to scale 1.02 as it takes the lead |
| Lead change — light sweep | new leader `.rh-bar-glow` `opacity` + inset rim | cubic-bezier(.22,1,.36,1) | 750ms (1.15 × base) | White sweep across the glow layer, `both` fill |
| Lead change — dethroned row | row `filter` | cubic-bezier(.22,1,.36,1) | 585ms (0.9 × base) | Flashes cold (saturate 0.5 / brightness 0.82) as the crown leaves, class cleared at 950ms |
| Photo finish | leader + challenger `.rh-bar-glow` `opacity` | ease-in-out | 0.9s alternate, infinite | Both rows breathe 0.2 → 0.95; challenger rim and inset glow warm to amber. Derived state, not a timer — off on lock, resolve, clear or new prediction |
| Whale surge | capsule `transform`, sheen `transform`/`opacity` | `--spring-soft` / cubic-bezier(.22,1,.36,1) | 680ms (1.05 × base) / 990ms (1.1 × slow) | Capsule bumps to 1.045, sheen sweeps the row; class cleared at 1250ms |
| Ranked reorder (FLIP) | row `translate` | `--spring-soft` | 650ms (base), cleaned up at 720ms | Moved rows glide to their new rank; unmoved rows are not touched |
| Lock | status/rim/fills only | — | — | Panel size/opacity unchanged; light shifts to locked state |
| Resolution winner | capsule `transform` | `--spring-elastic` | 1000ms, delay 300ms (× tempo) | Overshoots to scale 1.04, rebounds to rest. Starts at 0.3s so the stamp lands first |
| Resolution crown | crown `transform` | `--spring-soft` | 650ms | Springs to the winning row at 520ms; re-anchors on the winner pop's `animationend` |
| Resolution confetti | canvas burst | — | at 760ms | Burst in the winner's colour, anchored to the winning row |
| Resolution results | results cards in | `--spring-soft` | at 1150ms | Results arrive last, after crown and confetti |
| Resolution ripple | winner blob `::after` | ease-out | 500ms | Ring scales 1→1.6, opacity 0.6→0 |
| Resolution loser blob | blob `opacity` | ease | 500ms | Fades to 0.16 (desaturates into the panel) |
| Resolution loser | capsule `transform` + `opacity` | `--spring-soft` | 700ms | Compresses to 0.98, fades — never bounces |
| Bet popup | `opacity`, `transform` | `--spring-soft` | 600ms | Tag springs in from its anchor side |
| Status stamp | `opacity`, `transform` | `--spring-soft` | 650ms | LOCKED/PAID caption settles with the family |
| Voting-is-live alert | `opacity`, `transform` | `--spring-soft` | 650ms in / 300ms out, holds 2.6s | A tab straddles the top edge 620ms after a prediction opens; never on a mid-stream resume |
| Option-count change | shell `transform` (JS FLIP) | `--spring-soft` | 350ms | Panel height reflows via scaleY compensation, rows stagger |

Open → Closing → Result never replaces the panel: same shell, same size,
same opacity — only light, rim, fills and blob colours change.

## Material never cuts

A state change may move geometry instantly, but it must never switch light on
or off in a single frame. Four places broke that rule and are now ramped:

| Where | Was | Now |
| --- | --- | --- |
| Winner rim + glow | `box-shadow` swapped on class add | `.rh-bar-glow` element, `opacity` 0→1; the rim is `border-color`, which `.rh-bar` transitions |
| Loser desaturation | `filter: grayscale` outside the transition list | `filter` added to `.rh-bar`'s list |
| Winner/loser blob | `.rh-blob` had no `transition`; only losers ramped opacity | `opacity` **and** `filter` on the base, so brightness ramps too |
| Timer urgency | white → amber in a single frame, twice per prediction | `border-color` + `color` ramped; the glow is `::before` opacity |

Three traps worth remembering:

**Do not animate `box-shadow` to fix a snapping glow.** The rule against it
still holds — it is paint work. The fix is a dedicated element whose shadow is
static and whose `opacity` ramps, which is what `.rh-bar-glow` is (z-1: above
the fluid, below the z-2 content).

**The urgency chase never actually quickened.** `.rh-stage:has(...)
.rh-timer-pill::after` carries a `:has()` selector, so it outranks any
`[data-state="urgent"]::after` rule on specificity — the `animation-duration`
override had been dead since it was written, while this document claimed the
streak sped up at 15s. The chase now reads `var(--chase-dur, 3.2s)` from the
animation shorthand and the state rules set that variable, which the
pseudo-element inherits. Specificity stops mattering. Verified live:
3.2s → 2.2s (urgent) → 0.9s (critical).

**A staggered dim must be a transition, not an animation.** The loser settle was
a `@keyframes` animation while its stagger was a `transition-delay`; the delay
only ever applied to the opacity, so every row shrank at once while the fades
arrived one by one. It is a transition now, and one delay value covers all three
properties because `transition-delay` applies to the whole list.

**One sanctioned exception: the Classic preset's winner bloom.** The original's
halo is an *outer* shadow, and an outer shadow cannot be rebuilt as an inset
layer inside an `overflow: hidden` capsule — a child cannot paint outside it. So
Classic ramps `box-shadow` over `--dur-micro` (0.3s) rather than using a glow
element. That is paint work, which is why it is one one-shot at resolution,
confined to a single rule in `presets.css`, and never used by the RateHive
design. The rule it preserves is the one that matters: the bloom *ramps*, it does
not cut. If a second `box-shadow` transition ever shows up in the **overlay**
sheets, that is the signal to stop and find another mechanism. (`dashboard.css`
has one of its own on a focus ring; it never reaches OBS.)

## OBS browser source positioning (entry/exit visibility)

> ⚠️ **Warning:** when adding this overlay as an OBS Browser Source,
> ensure the source **bounds extend slightly past the bottom of the
> screen** (or at minimum well below the panel's resting position).
> The shell slides in from / out to `translateY(120%)` below its anchor
> point. If you crop the source bounds tightly to the panel, the
> slide-in/out will clip abruptly at the crop edge instead of smoothly
> entering from off-screen. The panel also sets `visibility:hidden`
> after exiting, so a cropped source can additionally hide it entirely
> on re-entry in some OBS versions — leave the extra room below.

## GPU effects layer (optional, WebGL)

`js/gl-effects.js` is an optional layer above the CSS/SVG engines, off by
default (`gl_effects=off`). It never edits the sheets above; it replaces two
pieces of DOM paint while its contexts are alive, via `data-gl-*` attributes on
`#rh-root`:

- **Fluid** (`data-gl-fluid="on"`) — `.rh-bar-fill` is hidden and `.rh-bar` goes
  transparent; the shader draws the dark glass track and the liquid body on
  `.rh-gl-fluid-canvas`, inserted inside `.rh-stage` before `.rh-bars` so the
  DOM text stays above it. Fill ratios are read from the same inline
  `--fill-ratio` / `--leader-ratio` variables the CSS path uses (tug segments
  are full fill; `columns` / `vertical-rows` fill bottom-up). Each bar runs a
  slosh spring kicked by fill deltas, and the GL fill eases toward its target
  with the same viscous feel as the CSS transition. The slosh loop stops when
  the fill has caught up and the slosh has settled: the spring is zeroed below
  0.0016 (velocity 0.02), the fill snaps to target below 0.0012, and `_tick`
  skips vsyncs closer than 12ms apart unless a kick/resize asked for a redraw
  (so 120/144Hz displays step at 60/72Hz). One vote settles in ~0.4s
  (~31 rendered frames) instead of ~1s at display rate. After settling the
  fluid does not freeze: its ambient wave, caustic and bubble drift (driven by
  `uTime`, the GPU counterpart of the CSS rest animations) keeps running as an
  idle shimmer at ~30fps (`AMBIENT_FRAME_MS = 33`, `state.ambient === true`),
  with the FX canvas left idle; no bars / hidden tab / reduced motion drops
  back to zero rAF.
- **Post** (`gl_post`) — after the fluid (or FX) pass renders to an FBO, a post
  shader applies heat haze, chromatic aberration, bloom and film grain before
  presenting. It only grades GL pixels, so alpha stays 0 over gameplay. Every
  offset is multiplied by `uScale` (mean bar height ÷ 50px, clamped 0.22–1),
  chromatic aberration fades out below full bar height, and on the fluid pass
  the output is clipped to the fluid's own coverage (`uMask`) — so the 22px
  edge-strip capsules grade proportionally and nothing paints into the gutter
  around them; full-size bars run at scale 1 as before. The FX pass (crown /
  confetti on a full-viewport canvas) scissors both its content pass and its
  post chain to the padded content box, so the grade only runs where something
  was drawn.
- **CSS liquid goo chip vs. GPU fluid** — the CSS liquid's `#rh-goo-text`
  filter (blur + alpha threshold) is tuned for 50px bars; in the edge strip's
  10px percentage it smears the glyphs, and with the GPU fluid on the CSS
  liquid it belongs to is hidden anyway. `gl-effects.css` turns it off for
  `[data-layout="edge"]` and `[data-gl-fluid="on"]`.
- **3D confetti** (`data-gl-confetti="on"`, `full` only) — `fireConfetti()` in
  `engine.js` routes start/win/whale bursts to GPU particles instead of the 2D
  canvas. Each piece is a quad rotated on three axes in the vertex shader,
  perspective-projected and two-sided lit; the loop ends when the last piece
  dies or leaves the viewport.
- **3D crown** (`data-gl-objects="on"`, `full` only) — `.rh-crown-fly` is hidden
  and `flyCrown()` hands the target bar to `crownTo()`. The module re-measures
  the title rect on layout frames and every fourth in-flight frame (so the
  crown follows the stage entry and reflows without a forced layout per frame),
  springs toward it, spins fast only when the leader really moves and settles
  to a static 3/4 view — the spin decays at 4.2/s and cuts at 0.06 rad/s
  (~1.05s). `crownTo()` marks the FX canvas dirty only when the anchor moved
  more than 0.05px or changed colour, and an empty FX canvas gets `is-idle`
  (`visibility: hidden`) so the full-viewport layer leaves the compositor.
  `hideCrown()` fades it out.

Motion rules preserved: everything renders on demand; the GPU fluid settles
into a ~30fps ambient shimmer at rest (zero rAF callbacks while idle with the
GPU layer off, or with no bars on screen); `prefers-reduced-motion: reduce` resolves any
non-off request to `reduced` and keeps the CSS path; `auto` stays on the CSS
path under software rasterisers; context loss flips the datasets off, which
restores the CSS fill and the SVG crown immediately. Details and the full dial
table: [`GPU-EFFECTS.md`](GPU-EFFECTS.md).

## Reduced motion

`prefers-reduced-motion`: springs collapse to short linear fades (shell
rests at final transform, stage fades 250ms linear), entrance/pulse/
winner/loser elastic animations are dropped, chasing light and ripple
are removed, blob drift stops — but the vote light decay is kept
(600ms linear), since light-as-feedback is information, not decoration.

The overtake, photo-finish, whale-surge and closing-note additions follow the
same rule: `.is-new-leader`, `.is-dethroned`, `.is-whale-surge`, the photo
finish glow pulse, the sheen sweeps and the blinking note are all switched off
under reduced motion, and a ranked reorder lands in place
(`.is-reordering { transition: none }`) instead of gliding. The countdown ring
is a static gradient, so it stays — it is information, not motion.

## Tuning notes (adjust on real gameplay footage first)

1. **Env opacity per material** (`--env-opacity`: smoked .4 / luminous
   .55 / edge .48) and vote-pulse peak (0.55 / burst 0.8). Over bright,
   busy scenes the luminous blob can wash the capsule edges out — watch
   the leader capsule's left fill edge; lower luminous env opacity or
   pulse peak before touching anything else.
2. **Chasing streak opacity/duration** (3.2s, peak 0.55). At stream
   bitrates a thin specular streak can band or vanish entirely; look at
   the timer pill at 6000kbps — raise peak opacity or widen the streak
   if it shimmers, shorten the loop if it reads as a distraction.
3. **Soft-spring overshoot** (peak 1.028 at 700ms). On small bar heights
   the fill overshoot clips visibly at the capsule's right edge; if that
   reads as a glitch rather than liquid, regenerate `--spring-soft`
   with ζ=0.85 (peak ≈1.01) — every soft usage inherits it at once.
4. **Wave amplitude** (`--rh-wave-amp`, 7% of bar height, clamped 2.5–5.5px).
   Raise it and the surface reads as a sloshing wave but starts cutting into
   the option title on two-line layouts; lower it and the capsule looks like
   a fill with a wobbly edge. `--rh-wave-pad` (6px) is the glass gap above the
   crests and it budgets for the wave **plus** the maximum surge
   (`--slosh-travel * PHYSICS.maxX`) — if you raise `--slosh-travel` or
   `maxX`, raise the pad by the same amount or a whale bet pushes the crest
   into the capsule rim and gets clipped flat. The 1.6px rim width is the floor
   for legibility on 720p streams.
5. **Slosh travel** (`--slosh-travel`, 3px) is the displacement per unit of
   `--slosh`. Too small and the surface barely moves at the settle peak; too
   large and the surge outruns `--rh-wave-pad` and the overhang budget. Raise
   it together with `PHYSICS.kick` only if a 4000-point bet on a four-outcome
   market does not visibly rock the bars.
6. **Spring damping** (`PHYSICS.zeta`, 0.20) trades ring for readability.
   Below ~0.12 the surface never settles between votes on a busy market and the
   rAF loop runs permanently; above ~0.35 it stops reading as liquid at all.
   `omega` (6.0) is the period — lower it for a heavier, slower fluid.
7. **Rim Brightness** (`--rim-brightness`, 0.4–1.6) multiplies every specular
   alpha at once: `--glass-rim`, `--rim-edge`, `--rim-top`, `--rim-hairline`,
   and the three `data-glass` presets. It is the correct dial for scene
   brightness — do not raise `--glass-rim` per preset instead, or the presets
   stop being interchangeable. Below 0.7 the panel loses its edge over dark
   gameplay and reads as a floating shadow.
8. **Glass Tint** (`--glass-tint`, −1 cool → 0 neutral → +1 warm) is split
   into two non-negative halves (`--tint-warm` / `--tint-cool`) with `max()`,
   so one signed dial drives both washes without a conditional. Each wash is
   `color-mix(... calc(var(--tint-*) * 42%), transparent)` in the stage's
   `background-image`; at 0 both gradients are fully transparent and cost
   nothing to paint. Above ~0.7 the wash starts competing with the outcome
   colours in the bars.
9. **Engine Status** in the dashboard is a live probe of the preview frame,
   not a label: it checks that `--rim-brightness` resolves (proving
   `luminous-engine.css` loaded) and that `window.RateHiveLaminar` exists
   (proving `laminar-engine.js` loaded). A half-copied deploy shows an amber
   "Offline" row instead of silently rendering a flat overlay mid-stream.
   If the frame is opaque (`file://`) it keeps the optimistic default rather
   than reporting a false failure.
10. **Motion Tempo** (`--motion-scale`, 0.6–1.6) is the only dial that should
   ever change a duration. If you find yourself editing a `transition:` time
   directly, either it belongs to a tier or it is an ambient loop that must
   stay off the scale — there is no third case. Below ~0.75 the entry
   choreography starts overlapping itself (rows still rising as the timer
   arrives); above ~1.35 the panel feels like it is buffering. The default 1
   is the timing every value in this document was tuned at.
11. **Crown continuity.** `flyCrown` glides when the leader changes *and* when
   the leader's anchor drifts more than 0.75px while keeping the lead — a
   reflow, a two-line toggle or a font swap moves the row, and snapping there
   teleports the crown mid-stream. The sub-pixel threshold exists so ordinary
   layout noise does not trigger a pointless glide.
12. **Design Preset** (`data-preset`) is the only control that changes *what a
   capsule is*, not how it moves. RateHive seats a fill inside a fixed-width
   capsule; Classic makes the capsule itself the level. Do not tune one by
   editing the other's values — a width that looks right in Classic (where the
   row is `flex-grow`-weighted) is a fixed width in RateHive, and the same
   `--rh-weight-k` reads as a gentle ramp in one and a collapse in the other.
   If you add a third preset, add it to `DESIGN_PRESETS` in `dashboard.js` *and*
   to `presets.css`; the select is seeded from the settings it writes, so a
   preset with no CSS silently renders as RateHive.
13. **Reading Backdrop** (`--rh-frost`) is the wrong dial for a *dark* scene.
   The wash is near-black, so over an already dark game it removes contrast
   instead of adding it: raise Glass Tint warm or Rim Brightness first, and
   only reach for frost when the gameplay behind the capsules is bright or
   busy. Above ~0.75 the scrim's edge starts to read as a card sitting on the
   game rather than as depth — which is fine if that is the intent, and wrong
   if you wanted the capsules to look like they are floating in the scene.


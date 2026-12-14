# GPU effects layer (optional WebGL)

RateHive's baseline renderer is the two CSS/SVG engines. The GPU layer is a
separate, optional WebGL 1 module that adds four heavier effects on top — and
can be switched off at any moment without touching the CSS engines. It is
**off by default**.

| Effect | What it does | Canvas | On in |
| --- | --- | --- | --- |
| **Real fluid** | Shader-drawn liquid in every option bar: a free surface with a wave, caustics, bubbles and a meniscus highlight, driven by a per-bar slosh spring that is kicked by the same fill deltas the CSS path uses. Draws the dark glass track too, so the row can stay transparent over it. | `.rh-gl-fluid-canvas` (inside `.rh-stage`, behind `.rh-bars`) | `lite`, `full` |
| **Shader post effects** | A real post chain on the GL layer: the fluid (and separately the FX canvas) renders to an FBO texture, then heat haze, chromatic aberration, bloom and film grain grade it on the way to the screen. | both | `lite`, `full` |
| **3D confetti** | GPU particles: perspective quads tumbling on three axes with two-sided lighting, replacing the 2D canvas bursts while on. | `.rh-gl-fx-canvas` (fixed, full viewport) | `full` |
| **3D crown** | A lit crown mesh (band, five spikes, gem tips) that glides between leaders on a spring and tracks its leader's title rect, replacing the SVG flyer while on. | `.rh-gl-fx-canvas` | `full` |

Everything else — layout, typography, glass, borders, timers, popups, stamps,
results — stays on the CSS/SVG path in every mode.

The fluid pass carries the full Twitch prediction range (2–10 outcomes): the
shader's per-bar uniform arrays are sized for ten, so every row gets its own
track and liquid. Predictions with 9–10 options are not truncated just because
the GPU layer is on.

## Dials

All dials live in the dashboard's **GPU Effects (WebGL)** section and in the
OBS URL under the same names:

| URL parameter | Dashboard control | Values | Default |
| --- | --- | --- | --- |
| `gl_effects` | GPU Effects Layer | `off`, `auto`, `lite`, `full` | `off` |
| `gl_fluid` | Real Fluid Bars | `true` / `false` | `true` |
| `gl_post` | Shader Post Effects | `true` / `false` | `true` |
| `gl_confetti` | 3D Confetti | `true` / `false` | `true` |
| `gl_objects` | 3D Crown | `true` / `false` | `true` |
| `gl_strength` | Effect Strength | `0` – `1.5` | `1` |

Mode semantics:

- **`off`** — no WebGL context is created. The CSS/SVG path runs exactly as it
  did before the module existed.
- **`auto`** — probes the renderer in the overlay. On a hardware GPU it selects
  `full`. Under a software rasteriser (`SwiftShader`, `llvmpipe`, Microsoft
  Basic Render, …) it stays on the CSS path and reports `fallback`, because
  WebGL on a CPU rasteriser is slower than the DOM path.
- **`lite`** — forces the GPU path with fluid + post only. No FX canvas is
  created.
- **`full`** — forces the GPU path with all four effects. `lite` and `full` are
  explicit overrides: they run even on a software rasteriser (useful for
  testing, or for a machine whose GPU is fine but whose renderer string is
  masked).
- The four switches trim what an active mode may draw. In `lite` the two 3D
  switches are disabled in the dashboard because lite never draws them.

`gl_strength` scales fluid surface amplitude and the post chain (bloom
radius/weight, aberration, haze, grain). `0` makes post a passthrough and
flattens the surface.

## Performance model

The layer is built around "render on demand, ambient shimmer at rest":

- **One rAF loop**, owned by `RateHiveGL`. While a vote lands the fluid loop
  runs at full rate until every bar's fill has caught its target and every
  slosh spring has settled, and the FX loop runs until the crown is at rest
  and the last confetti piece has died or left the screen. After that the
  fluid does **not** freeze: the shader's ambient waves, caustics and bubbles
  (the same rest drift the CSS liquid gets from its wave/bubble/caustic
  animations) keep running as a low-rate **idle shimmer at ~30fps**
  (`AMBIENT_FRAME_MS = 33`), while the FX pass stays fully idle. With the GPU
  layer off, or with no bars on screen, the tab hidden, or reduced motion,
  there are **zero** rAF callbacks. `state.ambient` reports the shimmer-only
  state.
- **Idle shimmer, not a freeze.** With the GPU fluid on, a settled prediction
  used to sit on its last slosh frame as a still image until the next vote,
  while the CSS path kept drifting. `_stepFluid` now keeps presenting the
  fluid while `_ambientOk()` holds (bars exist, document visible, no reduced
  motion): moving frames stay at full rate, ambient-only frames are throttled
  to ~30fps, and the FX canvas is not redrawn. Measured at rest in the
  preview: ~29 fluid frames/s, 0 FX frames/s. `clear()` drops the cached bar
  list so an exited prediction's shimmer stops instead of drawing stale
  geometry.
- **Two contexts, not more.** The fluid context draws only the bars; the FX
  context draws only the crown, confetti and their post pass. Neither is
  created until a mode needs it.
- **DPR capped at 1.5** for both canvases, so a 4K/150% display does not
  quadruple fragment cost.
- **Lite post is cheaper**: 4 bloom taps instead of 8 and reduced aberration
  and haze weights (the `uFull` uniform in `POST_FS`).
- **Post scales with bar height.** Every post offset is multiplied by
  `uScale` = mean bar height ÷ 50px (clamped 0.22–1): haze displacement,
  bloom tap radius/weight and grain shrink with the target, and chromatic
  aberration fades out below full bar height (`smoothstep(0.55, 0.95, uScale)`)
  because a sub-pixel RGB split on a 22px capsule just tints its 1px surface
  highlight green. The 22px edge-strip capsules therefore get a proportional
  grade (scale ≈ 0.46) instead of a 4–10px bloom halo and a rainbow fringe;
  full-size bars (≥50px) run at scale 1, unchanged.
- **Post stays inside the silhouette.** On the fluid pass `POST_FS` clips its
  output to the fluid's own coverage (`uMask = 1`, `smoothstep(0.03, 0.25,
  cover)`), so bloom, aberration and haze never leak into the transparent
  gutter around the capsules. The FX canvas (full-viewport crown/confetti)
  keeps `uScale = 1, uMask = 0`.
- **No per-frame layout reads.** The fluid loop used to read
  `clientWidth`/`getBoundingClientRect` and computed styles on every animation
  frame, forcing a synchronous style+layout flush 60 times a second. Now
  `_resizeFluid`/`_collectBars` only measure on *layout frames* — a `kick()`
  (every engine render), a window resize, or the canvas `ResizeObserver` (stage
  entry/reflow/wrap) — and animation frames reuse the cached canvas box, bar
  rects, fill targets and colours. The crown anchor is re-measured on layout
  frames plus every fourth in-flight frame (the title element is cached on the
  crown, so no `querySelector` per sample), never once the crown has settled.
  Measured in headless Chrome: fluid tick 1.4–1.6 ms → **0.07 ms/frame**;
  `_collectBars` once per update instead of once per frame; `_crownAnchor`
  0.92 ms → ~0.25 ms/call and 284 → 47 calls per 6s in the preview.
- **Ranked layouts follow the FLIP.** Leaderboard and spotlight reorders glide
  rows to their new slots with a ~720ms CSS transition. A single `kick()` would
  sample the rows before that glide starts and leave the liquid (and the crown
  anchor) parked at the old coordinates. `syncRankOrder()` opens
  `followLayout(780)` whenever rows actually move: for that window every frame
  is treated as a layout frame, so bar rects are re-read and the fluid is
  re-presented until the DOM transition has landed.
- **The crown spins only for a real move.** The engine calls `crownTo()` on
  every refresh for the leader, and a plain vote nudges the title by a pixel or
  two (the points text grows). Re-spinning on every nudge kept the
  full-viewport FX canvas redrawing ~2s out of every 4s in the preview. A
  drift under 6px (same leader) is a silent glide that settles in a few
  frames; only a new leader element or a larger relocation earns the spin
  (`spinVel ≥ 5`), which matches the SVG flyer's snap-or-glide behaviour.
- **No CSS slosh under the GPU fluid.** With `data-gl-fluid="on"` the CSS fill
  is `display:none`, so `laminar-engine.js` stands down: `impulse()` returns
  `false` and the slosh spring starts no rAF loop. If the GPU fluid switches on
  while a spring is still settling, `frame()` parks and drops those records on
  its very next frame instead of finishing the oscillation on a hidden subtree.
  (Without this the oscillator kept writing style into a hidden subtree every
  frame — the preview's demo votes arrive every 4.2s, so it never rested.)
- **Short tails, capped step rate.** A vote does not keep the GPU busy for a
  second at display refresh rate. The slosh spring is zeroed below 0.0016
  (velocity 0.02), the fill snaps to its target below 0.0012, and the reign
  spin decays at 4.2/s and cuts at 0.06 rad/s — about 1.05s of spin instead of
  ~2.1s. `_tick` also skips vsyncs when nothing explicitly asked for a redraw
  (`MIN_FRAME_MS = 12`), so 120/144Hz displays step the loop at 60/72Hz instead
  of 120/144Hz. `crownTo()` only marks the FX canvas dirty when the anchor
  really moved (> 0.05px) or changed colour, and an empty FX canvas carries
  `is-idle` (`visibility: hidden`) so the full-viewport layer leaves the
  compositor until something is drawn again. Measured in the preview (`full`,
  2s quiet window): iframe rAF callbacks 485 → **162**, the laminar spring's
  `frame` callbacks 287 → **0**, and one vote now renders ~31 fluid frames
  (~0.43s) instead of 60+.
- **Scissored FX pass.** The FX canvas is full-viewport, but the content pass
  and its post chain are scissored (`gl.SCISSOR_TEST`) to the padded bounding
  box of the crown/confetti, unioned with the previous frame's box so pixels
  the content left behind are cleared. A settled crown shades ~103×67 px of a
  1400×900 canvas (~0.5%) instead of grading all 1.3–2.8M pixels every frame.
  `state.fxBox` reports the last box's `[width, height]`.
- **No always-on grain over the screen.** Post effects only grade pixels the
  GL layer itself drew; transparent areas stay transparent, so nothing tints
  the gameplay behind a transparent OBS Browser Source.
- **Reduced motion wins.** With `prefers-reduced-motion: reduce`, any non-off
  request resolves to `reduced` and the CSS path (with its own reduced-motion
  rules) runs instead.

What this means for OBS: on a hardware GPU the WebGL layer is usually cheaper
than the SVG goo filter + `backdrop-filter` it replaces for the bars, and the
main cost is the frames spent animating. On a software rasteriser (or a VM with
no GPU passthrough) the cost is much higher, which is why `auto` refuses to
enable there.

## OBS and transparency

Both canvases are created with `alpha: true, premultipliedAlpha: true` and every
shader writes premultiplied alpha, leaving pixels outside its own geometry at
alpha 0. The fluid canvas sits inside `.rh-stage` before `.rh-bars`, so DOM text
and row chrome paint above the liquid; the FX canvas is `position: fixed` at
`z-index: 950`, above the overlay and the 2D confetti canvas.

A WebGL canvas cannot sample the gameplay behind a transparent Browser Source,
so the fluid is lit procedurally (gradient + caustics + meniscus), not by
refracting real scene pixels. That is the same trade-off the CSS path makes.

## Fallbacks

The module never leaves the overlay worse than the CSS path:

- **No WebGL** → mode `fallback`; no canvases; CSS fill and SVG crown.
- **Shader/program/FBO failure** → the failing context is destroyed, features
  switch off, `data-gl="fallback"`, and the error is exposed on
  `rateHiveGL.state.error` and in the dashboard readout.
- **Context loss** (`webglcontextlost`) → `data-gl="lost"` and the feature
  attributes flip off immediately, which restores the CSS fill and the SVG
  crown by stylesheet rule alone. On `webglcontextrestored` the layer rebuilds
  its contexts and returns to the requested mode.
- **Reduced motion** → mode `reduced`; CSS path.
- Turning `gl_effects` to `off` (or switching fluid/objects off) destroys the
  contexts and removes the canvases; nothing needs a reload.

All of this is driven by `data-gl*` attributes on `#rh-root`, set only by
`js/gl-effects.js`:

```
data-gl            off | auto-resolved (lite/full) | fallback | reduced | lost
data-gl-fluid      on | off
data-gl-post       on | off
data-gl-confetti   on | off
data-gl-objects    on | off
```

`css/gl-effects.css` is loaded last and keys only off those attributes:

- `[data-gl-fluid="on"]` — rows transparent with the rim highlight kept, CSS
  `.rh-bar-fill` hidden, `.rh-bars` raised above the fluid canvas.
- `[data-gl-objects="on"]` — `.rh-crown-fly` hidden.
- `[data-gl-fluid="on"][data-layout="edge"]` — the edge strip's row shadow is
  reduced to a flat hairline (no deep drop shadow around a 22px capsule).
- `[data-gl-objects="on"][data-layout="edge"]` — the inline `.rh-winner-crown`
  is hidden too, because the strip shows the crown in that inline slot rather
  than the flyer; `flyCrown()` passes `scale: 0.62` (and shifts the anchor by
  `15 × scale`) so the 3D crown matches the micro type.

## Engine seam

`js/engine.js` treats the module as optional (`this.gl`, fourth constructor
argument, set by `js/overlay.js`):

- `attach(engine)` — called at the end of `build()`, gives the module the stage
  and bars container.
- `configure(config)` — called from `applyStyles()` on every config change;
  resolves the mode, creates/destroys canvases and updates the datasets.
- `kick()` — called from `refresh()` (and `replayEntry`); asks for one render
  pass. The module decides whether anything is still moving afterwards.
- `fireConfetti(kind, intensity, bounds, color)` — routes to `burstStart` /
  `burstWin` on the GPU layer when `wantsConfetti()`, otherwise to the 2D
  canvas as before. `clearAll()` calls `clearConfetti()` + `clear()`.
- `flyCrown(bar)` / `hideCrown()` — when `wantsObjects()`, the engine hides the
  SVG flyer and calls `crownTo({ el, x, y, scale, color })`; the module tracks
  the title element's rect (layout frames + every fourth in-flight frame) so
  the crown follows the stage entry and reflows, and springs between leaders.
  A same-leader refresh that only nudges the title glides without re-spinning.
  `scale` is `0.62` in the edge strip layout (1 everywhere else).
  `hideCrown()` calls `crownHide()`.
- `clear()` — empties both canvases, drops particles and the crown, resets
  fluid sims; called on new predictions, `clearAll()` and after exit.

The CSS engines (`luminous-engine.css`, `laminar-engine.css`, `presets.css`)
are not modified by this layer.

## Files

| File | Role |
| --- | --- |
| `js/gl-effects.js` | `RateHiveGL`: GPU probe, shaders, meshes, simulation, render loop, fallback, test helpers (`capture`, `capturePost`, `probe`, `simulateContextLoss/Restore`). Exposes `window.RateHiveGL` and `window.rateHiveGL`. |
| `css/gl-effects.css` | The two replacement rules and canvas positioning. |
| `overlay.html`, `obs-test.html` | Load the stylesheet last and the script before `overlay.js`. |
| `js/overlay.js` | URL parameters (`gl_effects`, `gl_fluid`, `gl_post`, `gl_confetti`, `gl_objects`, `gl_strength`), constructs `RateHiveGL` and passes it to the engine. |
| `js/engine.js` | Defaults, `applyStyles` hook, `fireConfetti`, crown routing, kick/clear. |
| `index.html`, `js/dashboard.js`, `css/dashboard.css` | GPU Effects section, defaults, readouts, dependent-switch disabling, live GPU readout, URL round-trip. |

## Testing

`tests/gl-effects.cjs` (in the default `npm test` set) drives the built overlay
and dashboard in headless Chromium:

- default off: no canvases, no frames, CSS fill still painted;
- `lite`: fluid + post datasets, canvas placement ahead of `.rh-bars`, backing
  store matches the CSS box, fluid pixels inside bars, liquid vs dark track
  across the fill edge, alpha 0 outside bars, settles to the low-rate ambient
  shimmer at rest (frames advance ~30/s with `state.ambient === true`),
  per-effect toggles through `updateConfig`;
- vertical (`columns`) layout: liquid at the base, track at the top;
- edge strip layout (`layout_mode=edge`, covered by `tests/new-features.cjs`):
  fluid canvas backing store matches the thin strip, shader liquid paints
  inside each micro capsule while `.rh-bar-fill` stays hidden, and the post
  chain stays inside the capsule silhouettes (`capturePost('fluid')`: zero
  pixels with alpha where the fluid left alpha 0) at a strip-scale offset
  factor (< 0.6), while full-size bars keep scale 1;
- performance guards (in `new-features.cjs`): bar geometry is collected once
  per update, not once per frame (wraps `_collectBars`, expects 1 call over
  60+ fluid frames); the full-viewport FX post pass is scissored to the
  content box (`state.fxBox` ≤ 12% of the canvas area with a settled crown);
  the percentage chip drops the CSS goo filter in the strip and with the GPU
  fluid on; the CSS slosh oscillator refuses impulses while the GPU fluid owns
  the bars (`RateHiveLaminar.impulse()` → `false`, no `--slosh` inline style);
  the 3D crown glides without re-spinning on a same-leader call and spins on a
  new leader element; the crown spin settles within ~1.1s (≤ 80 frames at
  1/60s) and zeroes `spinVel`; the fluid slosh settles within ~0.7s and parks
  exactly at target; the fluid keeps an ambient shimmer (~30fps, 0 FX frames)
  at rest; an empty FX canvas gets `is-idle`/`visibility:hidden` and returns
  when drawn; the CSS spring parks and stops writing when `data-gl-fluid`
  flips to `on` mid-oscillation;
- `full`: both canvases, 3D crown pixels at the leader title anchor, SVG flyer
  hidden, win burst on the GPU layer with the 2D canvas left empty, confetti
  dies out and the FX pass stops with the crown retained (fluid remains in its
  ambient shimmer), `clearAll()` empties both canvases;
- `auto` against the detected renderer (hardware → `full`, software →
  `fallback`);
- reduced motion → `reduced`, CSS path;
- context loss → `lost` with CSS fill restored, restore → rebuilt GL layer;
- dashboard: controls/defaults, dependent disabling, OBS URL contains
  `gl_effects=full`, live status line, preview frame sync, strength slider,
  lite drop, reset, URL import.

Test-only helpers on the instance: `capture('fluid'|'fx')` reads the offscreen
target and returns coverage stats; `capturePost('fluid'|'fx')` re-runs the post
chain into a scratch target and returns coverage stats, the `uScale` it ran at,
and how many pixels gained alpha where the pre-post target was transparent
(`outside`); `probe('fluid'|'fx', x, y)` returns RGBA at
a canvas-local CSS pixel; `state` returns mode, renderer, software flag,
features, frame counters, particle count, crown visibility and `fxBox` (last
scissored FX box size in backing pixels).

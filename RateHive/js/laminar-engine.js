/* ==========================================================================
   THE LAMINAR FLOW ENGINE  -  physics & fluidity
   --------------------------------------------------------------------------
   The JavaScript half of the Laminar engine. The CSS half (laminar-engine.css)
   knows what motion *looks* like; this module decides *when* it happens and
   builds the geometry the CSS animates.

   Owns:
     - the SVG wave surface (tile geometry + mounting into each capsule)
     - the gooey filter <defs> (feGaussianBlur + alpha-contrast)
     - the spring tiers behind "Spring Intensity"
     - entry / exit / replay choreography and the height reflow spring

   Animates nothing itself: it only sets classes, attributes and the inline
   transforms of the fluid's leaf layers. Every frame is still produced by the
   compositor from CSS, so this stays OBS-safe (no WebGL, no canvas beyond the
   short spring loop that parks itself once the surface is calm).

   Exposes exactly one global: window.RateHiveLaminar.
   ========================================================================== */
(function (global) {
    'use strict';

    // ---------------------------------------------------------------- waves --
    // One tile is a 200px-wide sine with two humps (100px period). The track
    // repeats it TILES times and slides by exactly one tile per cycle, so the
    // loop is seamless at any width. The rim path draws the meniscus that
    // follows the curve; it uses non-scaling-stroke so the 1.6px line survives
    // the vertical squash of preserveAspectRatio="none".
    const WAVE_PATH = 'M0 14 Q25 -10 50 14 T100 14 T150 14 T200 14';
    const WAVE_TILE_PX = 200;

    // 10 tiles = 2000px of surface, enough for the widest allowed overlay
    // (1880px) with room for the fill's own inset.
    const WAVE_TILES = 10;

    const WAVE_TILE_HTML = [
        '<svg viewBox="0 0 200 28" preserveAspectRatio="none" aria-hidden="true" focusable="false">',
        `<path class="rh-wave-fill" d="${WAVE_PATH} L200 28 L0 28 Z"/>`,
        `<path class="rh-wave-bloom" d="${WAVE_PATH}"/>`,
        `<path class="rh-wave-rim" d="${WAVE_PATH}"/>`,
        '</svg>'
    ].join('');

    // -------------------------------------------------------------- filters --
    // Gooey surface tension. The alpha-contrast matrix (threshold 18 / -7)
    // pushes the blurred silhouette back to a hard edge, which is what makes
    // two nearby blobs merge like liquid instead of fading into a halo.
    // stdDeviation is deliberately small: at 50-60px bar heights a literal
    // 6px blur erased the meniscus and smeared the chip text.
    const FILTER_DEFS = `<defs>
                <filter id="rh-goo" x="-30%" y="-30%" width="160%" height="160%" color-interpolation-filters="sRGB">
                    <feGaussianBlur in="SourceGraphic" stdDeviation="2.6" result="blur" />
                    <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -7" result="goo" />
                    <feBlend in="SourceGraphic" in2="goo" />
                </filter>
                <filter id="rh-goo-text" x="-20%" y="-45%" width="140%" height="190%" color-interpolation-filters="sRGB">
                    <feGaussianBlur in="SourceGraphic" stdDeviation="1.1" result="blur" />
                    <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -7" result="goo" />
                    <feBlend in="SourceGraphic" in2="goo" />
                </filter>
            </defs>`;

    // The fluid body. Three stacked layers, back to front:
    //   .rh-liquid-goo     the mass that gets the goo filter (never the fill
    //                      itself - filtering the fill smeared the leading cap)
    //   .rh-liquid-sheen   screen-blended caustics travelling inside the mass
    //   .rh-liquid-surface the wave strip whose troughs sit on the mass top,
    //                      so the silhouette *is* the wave
    const LIQUID_STACK = [
        '<div class="rh-liquid-goo"><div class="rh-liquid-body">',
        '<span class="rh-liquid-bubbles" aria-hidden="true"></span>',
        '</div></div>',
        '<div class="rh-liquid-sheen" aria-hidden="true"></div>',
        '<div class="rh-liquid-surface" aria-hidden="true"><div class="rh-wave-track"></div></div>'
    ].join('');

    // ----------------------------------------------------------------- time --
    // Shared so the CSS transitions and the JS cleanup timers cannot drift.
    const EXIT_MS = 700;      // shell slide-out, matches .rh-shell transition
    const REFLOW_MS = 380;    // height reflow settle, 350ms transition + slack
    const REFLOW_TRANSITION_MS = 350;

    // -------------------------------------------------------------- physics --
    // The free surface is a damped harmonic oscillator, not a looping animation.
    // Each capsule carries a displacement x and velocity v; the only thing that
    // ever puts energy in is an impulse (a fill level change, a vote, a
    // resolution). Between impulses the oscillation decays and the surface goes
    // still, so nothing sloshes without a cause.
    //
    //   a = -w^2 * x - 2*z*w * v
    //
    // w = 6.0 rad/s  -> ~1.05s natural period, the tempo of liquid in a
    //                   container roughly this shallow.
    // z = 0.20       -> underdamped but not silly: about 2.5 visible swings,
    //                   settling in ~4s. Real slosh is underdamped, but a very
    //                   low z (0.11 was the first cut) rings for 7s and, with
    //                   votes arriving every few seconds, never comes to rest.
    //
    // Impulses arrive as a fill-ratio delta (-1..1). kick converts that into
    // velocity: a 1% swing is a faint 0.6px shudder, a 3% swing a clear 1.7px
    // surge, and anything past 7% saturates near the 4px ceiling. maxV is what
    // stops a whale bet from flinging the surface.
    const PHYSICS = {
        omega: 6.0,
        zeta: 0.20,
        maxX: 1.25,        // clamp so a huge impulse cannot fling the surface
        maxV: 7,
        kick: 100,         // fill-ratio delta -> velocity
        kickCeiling: 0.3,  // deltas beyond this are all "a big move"
        settleX: 0.002,    // ~0.007px of travel: below one device pixel
        settleV: 0.008,
        maxDt: 1 / 30,     // never integrate a long tab-switch gap in one step
        energyRef: 4       // |v| that counts as "fully agitated"
    };

    // Displacement -> px of vertical surge. Lives in CSS as --slosh-travel.
    const REST_WAVE_SCALE = 0.12;   // the idle ripple: ~12% of full amplitude
    const FULL_WAVE_SCALE = 1;

    let records = [];
    let rafId = 0;
    let lastTs = 0;
    let reducedMotion = null;

    function prefersReducedMotion() {
        if (reducedMotion === null) {
            reducedMotion = global.matchMedia
                ? global.matchMedia('(prefers-reduced-motion: reduce)')
                : { matches: false };
        }
        return Boolean(reducedMotion.matches);
    }

    function liquidEnabled(barEl) {
        const root = barEl.closest ? barEl.closest('#rh-root') : null;
        if (!root) return true;
        if (root.dataset.liquid === 'off') return false;
        // The GPU fluid paints its own slosh and hides the CSS fill outright
        // (.rh-bar-fill { display: none }); running the CSS oscillator would
        // spend a style recalculation per frame animating a hidden subtree.
        return root.dataset.glFluid !== 'on';
    }

    function clamp(v, lo, hi) {
        return v < lo ? lo : (v > hi ? hi : v);
    }

    // The layers that consume the two physics values. Resolved once per bar:
    // writing `--slosh` / `--wave-scale` on .rh-bar (an inherited custom
    // property on a row with ~40 descendants, under :has() rules that reach
    // up to the stage) restyled the whole overlay subtree every frame the
    // spring moved. An inline transform on each leaf layer only restyles
    // that leaf, and it is the same value the CSS custom property resolved to.
    function surfaceNodes(barEl) {
        const fill = barEl.querySelector ? barEl.querySelector('.rh-bar-fill') : null;
        if (!fill) return null;
        const goo = fill.querySelector('.rh-liquid-goo');
        const sheen = fill.querySelector('.rh-liquid-sheen');
        const surface = fill.querySelector('.rh-liquid-surface');
        const track = fill.querySelector('.rh-wave-track');
        if (!goo && !sheen && !surface && !track) return null;
        return { fill, goo, sheen, surface, track, travel: 0 };
    }

    function readTravel(rec) {
        const n = rec.nodes;
        if (!n || !global.getComputedStyle) return;
        n.travel = parseFloat(global.getComputedStyle(n.fill).getPropertyValue('--slosh-travel')) || 0;
    }

    function writeSurface(rec, x, energy) {
        const n = rec.nodes;
        if (!n) return;
        // Same geometry as translate3d(0, calc(var(--slosh) * var(--slosh-travel) * -1), 0).
        const dy = (0 - x * n.travel).toFixed(2);
        const shift = `translate3d(0, ${dy}px, 0)`;
        if (n.goo) n.goo.style.transform = shift;
        if (n.sheen) n.sheen.style.transform = shift;
        if (n.surface) n.surface.style.transform = shift;
        if (n.track) {
            n.track.style.transform =
                `scaleY(${(REST_WAVE_SCALE + (FULL_WAVE_SCALE - REST_WAVE_SCALE) * energy).toFixed(3)})`;
        }
    }

    function frame(ts) {
        if (!rafId) return;
        const dt = lastTs ? Math.min((ts - lastTs) / 1000, PHYSICS.maxDt) : PHYSICS.maxDt;
        lastTs = ts;

        const k = PHYSICS.omega * PHYSICS.omega;
        const c = 2 * PHYSICS.zeta * PHYSICS.omega;

        for (let i = records.length - 1; i >= 0; i -= 1) {
            const rec = records[i];
            // Bars are rebuilt on every render; drop states whose element left.
            if (!rec.el.isConnected) {
                records.splice(i, 1);
                continue;
            }
            // GPU fluid took over (or liquid was switched off) while the
            // spring was still settling: stand down at once. The CSS surface
            // is hidden under data-gl-fluid="on", so every further write is an
            // invisible style invalidation at display refresh rate.
            if (!liquidEnabled(rec.el)) {
                writeSurface(rec, 0, 0);
                records.splice(i, 1);
                continue;
            }
            const accel = -k * rec.x - c * rec.v;
            rec.v = clamp(rec.v + accel * dt, -PHYSICS.maxV, PHYSICS.maxV);
            rec.x += rec.v * dt;
            if (Math.abs(rec.x) > PHYSICS.maxX) {
                rec.x = rec.x > 0 ? PHYSICS.maxX : -PHYSICS.maxX;
                rec.v *= 0.4;   // the wall takes most of the energy
            }

            if (Math.abs(rec.x) < PHYSICS.settleX && Math.abs(rec.v) < PHYSICS.settleV) {
                writeSurface(rec, 0, 0);   // park it exactly at rest
                records.splice(i, 1);
                continue;
            }

            writeSurface(rec, rec.x, clamp(Math.abs(rec.v) / PHYSICS.energyRef, 0, 1));
        }

        if (!records.length) {
            rafId = 0;
            lastTs = 0;
            return;
        }
        rafId = global.requestAnimationFrame(frame);
    }

    function start() {
        if (rafId) return;
        lastTs = 0;
        rafId = global.requestAnimationFrame(frame);
    }

    // delta is the fill-ratio change that caused this (-1..1). Nothing else
    // ever moves the surface, which is the whole point: no level change, no
    // slosh.
    function impulse(barEl, delta) {
        if (!barEl || prefersReducedMotion() || !liquidEnabled(barEl)) return false;
        const change = clamp(Number(delta) || 0, -PHYSICS.kickCeiling, PHYSICS.kickCeiling);
        if (Math.abs(change) < 0.002) return false;

        let rec = null;
        for (let i = 0; i < records.length; i += 1) {
            if (records[i].el === barEl) { rec = records[i]; break; }
        }
        if (!rec) {
            rec = { el: barEl, x: 0, v: 0, nodes: surfaceNodes(barEl) };
            if (!rec.nodes) return false;   // no fluid stack mounted: nothing to move
            records.push(rec);
        } else if (!rec.nodes || !rec.nodes.fill.isConnected) {
            // Bars are rebuilt on every render; re-bind to the fresh layers.
            rec.nodes = surfaceNodes(barEl);
            if (!rec.nodes) return false;
        }
        readTravel(rec);
        // Impulses add to whatever motion is already there, so a second vote
        // mid-settle builds on the first instead of restarting it.
        rec.v = clamp(rec.v + change * PHYSICS.kick, -PHYSICS.maxV, PHYSICS.maxV);
        start();
        return true;
    }

    // Called when the bars are torn down so no stale element is integrated.
    // Anything still attached is parked first, so a reset never leaves a
    // capsule frozen mid-surge.
    function reset() {
        records.forEach(rec => {
            if (!rec.el.isConnected) return;
            if (!rec.nodes || !rec.nodes.fill.isConnected) rec.nodes = surfaceNodes(rec.el);
            if (rec.nodes) {
                readTravel(rec);
                writeSurface(rec, 0, 0);
            }
        });
        records = [];
        if (rafId) global.cancelAnimationFrame(rafId);
        rafId = 0;
        lastTs = 0;
    }

    // --------------------------------------------------------------- spring --
    // "Spring Intensity" only re-damps the two overshooting springs. Viscous
    // is fixed on purpose: fluid does not get bouncier because the UI got
    // snappier. Balanced is the :root default, so it needs no attribute.
    const SPRING_TIERS = ['gentle', 'balanced', 'intense'];

    function resolveSpringTier(value) {
        const tier = String(value || '').toLowerCase();
        return SPRING_TIERS.indexOf(tier) === -1 ? 'balanced' : tier;
    }

    function applySpringTier(rootEl, value) {
        if (!rootEl) return 'balanced';
        const tier = resolveSpringTier(value);
        if (tier === 'balanced') {
            delete rootEl.dataset.spring;
        } else {
            rootEl.dataset.spring = tier;
        }
        return tier;
    }

    // --------------------------------------------------------------- mount ---
    // Prepended to #rh-root so the filters exist before any bar paints.
    function mountFilters(rootEl) {
        if (!rootEl) return null;
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'rh-svg-defs');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('focusable', 'false');
        svg.innerHTML = FILTER_DEFS;
        rootEl.prepend(svg);
        return svg;
    }

    function mountWave(trackEl) {
        if (!trackEl || trackEl.childElementCount) return trackEl;
        trackEl.innerHTML = WAVE_TILE_HTML.repeat(WAVE_TILES);
        return trackEl;
    }

    // Fills the .rh-bar-fill placeholder with the fluid stack. Idempotent so a
    // re-decorate (e.g. a live settings change) never doubles the layers.
    function decorateBar(barEl) {
        if (!barEl) return null;
        const fill = barEl.querySelector('.rh-bar-fill');
        if (!fill) return null;
        if (!fill.querySelector('.rh-liquid-goo')) fill.innerHTML = LIQUID_STACK;
        mountWave(fill.querySelector('.rh-wave-track'));
        return fill;
    }

    // The entrance class has to come off once the bars have arrived. While it
    // stays on, any DOM move (the ranked layouts reorder rows with appendChild
    // on every lead change) removes and re-inserts the row, which restarts
    // rh-bar-in - the row would blink out and drop in again instead of gliding.
    // The last child has the longest stagger delay, so its animationend is the
    // end of the whole entrance; a fallback timer covers reduced motion and
    // tabs where animations never run.
    let enteringTimer = null;
    function endEntering(bars) {
        if (enteringTimer) { clearTimeout(enteringTimer); enteringTimer = null; }
        if (bars) bars.classList.remove('is-entering');
    }
    function armEntering(bars) {
        if (!bars) return;
        if (enteringTimer) { clearTimeout(enteringTimer); enteringTimer = null; }
        const done = event => {
            if (event && (event.animationName !== 'rh-bar-in' || event.target !== bars.lastElementChild)) return;
            bars.removeEventListener('animationend', done);
            endEntering(bars);
        };
        bars.addEventListener('animationend', done);
        enteringTimer = global.setTimeout(() => {
            bars.removeEventListener('animationend', done);
            endEntering(bars);
        }, 3000);
    }

    // --------------------------------------------------------- choreography --
    // Entering: drop is-exited so the shell can transition in, then flip
    // is-visible. Removing and re-adding is-visible in the same frame would be
    // collapsed by the style engine, so force a reflow between them.
    function enter(shell, stage, bars, animate) {
        if (shell) shell.classList.remove('is-exited');
        if (bars) {
            bars.classList.toggle('is-entering', Boolean(animate));
            if (animate) armEntering(bars); else endEntering(null);
        }
        if (!stage) return;
        stage.classList.remove('is-dimmed');
        if (!animate) {
            stage.classList.add('is-visible');
            return;
        }
        stage.classList.remove('is-visible');
        void stage.offsetWidth;
        stage.classList.add('is-visible');
    }

    // Exiting is two beats: drop is-visible now so the shell slides out on its
    // own transition, then park it (is-exited) once that transition is over.
    function beginExit(stage) {
        if (stage) stage.classList.remove('is-visible', 'is-dimmed');
    }

    function finishExit(shell, stage) {
        if (shell) shell.classList.add('is-exited');
        if (stage) stage.classList.remove('is-visible', 'is-dimmed');
    }

    // Replay the entry in place, for the dashboard: snap back to the start
    // state with transitions off, flush, then restore and run the real thing.
    function replay(shell, stage, bars) {
        if (!shell || !stage || !stage.classList.contains('is-visible')) return false;
        shell.classList.remove('is-exited');
        shell.style.transition = 'none';
        stage.classList.remove('is-visible');
        void shell.offsetWidth;
        shell.style.transition = '';
        stage.classList.add('is-visible');
        if (bars) {
            bars.classList.remove('is-entering');
            void bars.offsetWidth;
            bars.classList.add('is-entering');
            armEntering(bars);
        }
        return true;
    }

    // Height reflow spring. When the option count changes the shell's height
    // jumps; measuring before and after lets us rewind with scaleY and let the
    // spring carry it back, so the panel breathes instead of snapping.
    function reflow(shell, fromHeight, position) {
        if (!shell || !(fromHeight > 0)) return false;
        const toHeight = shell.offsetHeight;
        if (!(toHeight > 0) || Math.abs(toHeight - fromHeight) <= 4) return false;

        shell.style.transformOrigin = String(position || '').startsWith('bottom') ? 'bottom center' : 'top center';
        shell.style.transform = `scale(var(--rh-scale)) scaleY(${(fromHeight / toHeight).toFixed(4)})`;
        void shell.offsetWidth;
        shell.style.transition = `transform ${REFLOW_TRANSITION_MS}ms var(--spring-soft)`;
        shell.style.transform = 'scale(var(--rh-scale)) scaleY(1)';
        global.setTimeout(() => {
            shell.style.transform = '';
            shell.style.transition = '';
            shell.style.transformOrigin = '';
        }, REFLOW_MS);
        return true;
    }

    global.RateHiveLaminar = {
        // geometry
        WAVE_PATH,
        WAVE_TILE_PX,
        WAVE_TILES,
        // timing
        EXIT_MS,
        REFLOW_MS,
        // springs
        SPRING_TIERS,
        resolveSpringTier,
        applySpringTier,
        // physics
        PHYSICS,
        impulse,
        reset,
        // mounting
        mountFilters,
        mountWave,
        decorateBar,
        // choreography
        enter,
        beginExit,
        finishExit,
        replay,
        reflow
    };
}(window));

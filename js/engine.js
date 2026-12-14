/* Prediction overlay renderer: bars, countdown, popups and result cards. */
(function (global) {
    'use strict';

    const PALETTES = {
        twitch: ['#38bdf8', '#ec4899', '#a855f7', '#10b981', '#f59e0b', '#f43f5e', '#6366f1', '#14b8a6', '#eab308', '#fb7185'],
        cyber: ['#00f0ff', '#ec008c', '#8b5cf6', '#22d3ee', '#f43f5e', '#38bdf8', '#a855f7', '#2dd4bf', '#facc15', '#fb7185'],
        sunset: ['#f97316', '#ec4899', '#eab308', '#f43f5e', '#a855f7', '#fb923c', '#f472b6', '#fbbf24', '#e11d48', '#c084fc'],
        amethyst: ['#a855f7', '#ec4899', '#6366f1', '#c084fc', '#f472b6', '#818cf8', '#d946ef', '#38bdf8', '#e879f9', '#7c3aed'],
        emerald: ['#10b981', '#06b6d4', '#84cc16', '#34d399', '#22d3ee', '#14b8a6', '#4ade80', '#38bdf8', '#a3e635', '#059669'],
        sandals: ['#06b6d4', '#f4a261', '#ff6b6b', '#2ec4b6', '#e9c46a', '#fb8500', '#38bdf8', '#f472b6', '#3b82f6', '#e76f51'],
        druid: ['#4d7c0f', '#15803d', '#a16207', '#0f766e', '#65a30d', '#92400e', '#16a34a', '#7c3aed', '#0d9488', '#ca8a04'],
        sakura: ['#f472b6', '#c084fc', '#fb7185', '#38bdf8', '#ec4899', '#a78bfa', '#fda4af', '#34d399', '#e879f9', '#60a5fa'],
        vaporwave: ['#ff2a85', '#00f0ff', '#9d4edd', '#ff7b00', '#3a86ff', '#ff006e', '#06d6a0', '#8338ec', '#ffbe0b', '#fb5607'],
        crimson: ['#ef4444', '#f97316', '#eab308', '#3b82f6', '#ec4899', '#dc2626', '#fb923c', '#facc15', '#6366f1', '#14b8a6'],
        pastel: ['#34d399', '#fb7185', '#60a5fa', '#fbbf24', '#c084fc', '#fb923c', '#2dd4bf', '#f472b6', '#818cf8', '#a3e635'],
        midnight: ['#6366f1', '#ec4899', '#06b6d4', '#8b5cf6', '#f59e0b', '#3b82f6', '#d946ef', '#14b8a6', '#f43f5e', '#38bdf8'],
        caras_pantones: ['#BB2649', '#FF6F61', '#6667AB', '#45B8AC', '#DD4124', '#88B04B', '#D65076', '#5F4B8B', '#009B77', '#E1A822']
    };

    const CORNER_POSITIONS = new Set(['corner', 'bottom-right', 'bottom-left', 'top-left', 'top-right']);

    // Environment blob origins (percent of panel), cycled per outcome.
    const ENV_POSITIONS = [['-8%', '-14%'], ['52%', '-20%'], ['16%', '56%'], ['60%', '46%'], ['30%', '14%'], ['68%', '68%']];

    // The Laminar Flow Engine (js/laminar-engine.js) owns every piece of motion
    // geometry and choreography: the wave surface, the gooey filter defs, the
    // spring tiers and the entry/exit sequence. It must load before this file.
    const LAMINAR = global.RateHiveLaminar;
    if (!LAMINAR) {
        throw new Error('RateHive: js/laminar-engine.js must load before js/engine.js');
    }

    // The cue engine owns every sound, sampled or synthesized, and must load
    // before this file for the same reason the Laminar engine must.
    const AUDIO = global.RateHiveAudio;
    if (!AUDIO) {
        throw new Error('RateHive: js/audio.js must load before js/engine.js');
    }

    // Numeric coercion for the dials. Number() || fallback would swallow a
    // legitimate 0 (blob opacity 0 means "hide the blobs"), so test finiteness.
    function num(value, fallback) {
        const n = Number(value);
        return Number.isFinite(n) ? n : fallback;
    }

    function clamp(n, lo, hi) {
        return n < lo ? lo : (n > hi ? hi : n);
    }

    // Self-lit liquid glass presets. The material owns blur/opacity/glow so
    // streamers never tune translucency per scene; legacy URL params for
    // those values are still parsed but overridden here.
    const GLASS_PRESETS = {
        smoked: { blur: 24, glow: 0.5, opacity: 0.92 },
        luminous: { blur: 30, glow: 0.85, opacity: 0.95 },
        edge: { blur: 28, glow: 0.65, opacity: 0.94 }
    };

    const DEFAULTS = {
        previewMode: false,
        includeTwoOptions: false,
        showTitle: true,
        layoutMode: 'edge',
        optionLines: 'two-line',
        position: 'top-left',
        overlayWidth: 1080,
        scale: 1.0,
        barHeight: 50,
        barGap: 10,
        fontFamily: 'Outfit',
        fontSize: 18,
        textStyle: 'shadow',
        cornerRadius: 14,
        cornerStyle: 'signature',
        barOpacity: 0.94,
        glassBlur: 8,
        glowIntensity: 1.0,
        colorMode: 'predictor',
        showPercentages: true,
        showVoterCount: true,
        numberFormat: 'full',
        showTimer: true,
        timerFormat: 'clock',
        timerRing: false,
        timerClosingNote: false,
        enableBetPopups: true,
        popupStyle: 'glass',
        popupPosition: 'below',
        popupDuration: 4.2,
        maxPopups: 4,
        minBetPopup: 0,
        popupAvatars: true,
        popupCooldown: 0,
        popupRate: 6,
        confettiMode: 'both',
        confettiIntensity: 'balanced',
        showResultsShowcase: true,
        resultsHoldSeconds: 40,
        soundVolume: 0.7,
        soundStart: 'sample',
        soundLocked: 'synth',
        soundPaid: 'synth',
        soundRefunded: 'synth',
        soundWhale: 'synth',
        soundLevel: 1,
        glassMaterial: 'smoked',
        enableTransitions: true,
        transitionStyle: 'slide-up',
        enableLiquid: true,
        springIntensity: 'balanced',
        motionTempo: 1,
        designPreset: 'ratehive',
        compactMode: false,
        backdropFrost: 0,
        enableLiveAlert: true,
        enableLightPulses: true,
        glassTint: 0,
        rimBrightness: 1,
        blobOpacity: 1,
        bgMode: 'transparent',
        showPreviewBg: false,
        // Optional WebGL layer (js/gl-effects.js). Off by default.
        glEffects: 'off',
        glFluid: true,
        glPost: true,
        glConfetti: true,
        glObjects: true,
        glStrength: 1
    };

    // Outfit is self-hosted (fonts/, declared in overlay.css) with system
    // faces behind it, so the default family never renders as a bare generic
    // sans even if every web font request fails.
    const FONT_STACKS = {
        'Outfit': "'Outfit', 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
        'Francois One': "'Francois One', sans-serif",
        'Space Grotesk': "'Space Grotesk', sans-serif",
        'Chakra Petch': "'Chakra Petch', sans-serif",
        'Bebas Neue': "'Bebas Neue', sans-serif",
        'Poppins': "'Poppins', sans-serif",
        'Montserrat': "'Montserrat', sans-serif",
        'Fredoka': "'Fredoka', sans-serif",
        'Rubik': "'Rubik', sans-serif",
        'Rajdhani': "'Rajdhani', sans-serif",
        'Righteous': "'Righteous', sans-serif",
        'Anton': "'Anton', sans-serif",
        'Bangers': "'Bangers', sans-serif",
        'Orbitron': "'Orbitron', sans-serif",
        'Wallpoet': "'Wallpoet', monospace",
        'Silkscreen': "'Silkscreen', monospace",
        'Press Start 2P': "'Press Start 2P', monospace",
        'JetBrains Mono': "'JetBrains Mono', monospace"
    };

    class RateHiveOverlay {
        constructor(root, effects, config, gl) {
            this.root = root;
            this.effects = effects;
            this.gl = gl || null;
            this.config = Object.assign({}, DEFAULTS, config || {});

            this.prediction = null;
            this.currentValues = new Map();
            this.numberFrames = new Map();
            this.timeouts = [];
            this.countdown = null;
            this.popupQueue = [];
            this.activePopups = [];
            this.popupDrain = null;
            this.popupCounter = 0;
            this._popupLastByUser = new Map();
            this._voteTimes = new Map();
            this._photoFinish = false;
            this._reorderTimers = new WeakMap();
            // Last fill ratio per outcome, so the Laminar engine can be kicked
            // by how far a level actually moved rather than by every refresh.
            this._fillRatios = new Map();
            // One audio owner for every cue (js/audio.js). It preloads on
            // construction so the first prediction is not the silent one.
            this.audio = new AUDIO();

            this.build();
            this.applyStyles();
        }

        build() {
            this.root.innerHTML = '';

            this.stage = document.createElement('div');
            this.stage.className = 'rh-stage';

            this.header = document.createElement('div');
            this.header.className = 'rh-header hidden';
            this.header.innerHTML = `
                <div class="rh-title-wrap">
                    <span class="rh-status-pill">
                        <span class="rh-status-dot"></span>
                        <span class="rh-status-text">LIVE</span>
                    </span>
                    <span class="rh-title-text"></span>
                </div>
                <div class="rh-meta-wrap">
                    <span class="rh-total-pot"></span>
                    <span class="rh-timer-pill"><span class="rh-timer-ring" aria-hidden="true"></span><span class="rh-timer-note" aria-hidden="true"></span><span class="rh-timer-value">00:00</span></span>
                </div>
            `;

            this.floatingTimer = document.createElement('div');
            this.floatingTimer.className = 'rh-floating-timer hidden';
            this.floatingTimer.innerHTML = '<span class="rh-timer-ring" aria-hidden="true"></span><span class="rh-timer-note" aria-hidden="true"></span><span class="rh-timer-value">00:00</span>';

            this.bars = document.createElement('div');
            this.bars.className = 'rh-bars';

            this.stampLayer = document.createElement('div');
            this.stampLayer.className = 'rh-stamp-layer';

            this.results = document.createElement('div');
            this.results.className = 'rh-results hidden';

            this.inlinePopups = document.createElement('div');
            this.inlinePopups.className = 'rh-popups-inline';

            this.cornerPopups = document.createElement('div');
            this.cornerPopups.className = 'rh-popups-corner';

            this.previewHint = document.createElement('div');
            this.previewHint.className = 'rh-preview-hint hidden';

            this.crownFly = document.createElement('div');
            this.crownFly.className = 'rh-crown-fly';
            this.crownFly.setAttribute('aria-hidden', 'true');
            this.crownFly.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 7l4 4 5-6 5 6 4-4-1.5 11h-15L3 7z"/></svg>';

            this.envLayer = document.createElement('div');
            this.envLayer.className = 'rh-env';
            this.envLayer.setAttribute('aria-hidden', 'true');

            // Reading backdrop. Sits behind the haze and the panel, overhangs
            // the stack on every side, and is the only layer whose job is to
            // *remove* light rather than add it. Hidden at frost 0.
            this.scrim = document.createElement('div');
            this.scrim.className = 'rh-scrim';
            this.scrim.setAttribute('aria-hidden', 'true');

            // Voting-is-live announcement. A shell child, not a stage child:
            // it has to survive compact mode, where the stage has no chrome.
            this.liveAlert = document.createElement('div');
            this.liveAlert.className = 'rh-live-alert';
            this.liveAlert.innerHTML = '<span class="rh-live-dot" aria-hidden="true"></span><span class="rh-live-text">Voting is live</span>';

            this.shell = document.createElement('div');
            this.shell.className = 'rh-shell is-exited';
            this.shell.append(this.scrim, this.envLayer, this.stage, this.liveAlert);

            this.stage.append(this.header, this.floatingTimer, this.bars, this.crownFly, this.stampLayer, this.results, this.inlinePopups, this.previewHint);

            // The gooey filter <defs> belong to the Laminar engine; it prepends
            // them to #rh-root so they exist before any bar paints.
            this.gooSvg = LAMINAR.mountFilters(this.root);
            this.root.append(this.shell, this.cornerPopups);

            // The optional WebGL layer needs the stage and the bars container
            // to place its canvas and measure rows. Attach before
            // applyStyles(), which is what configures it.
            if (this.gl && typeof this.gl.attach === 'function') this.gl.attach(this);

            this.titleText = this.header.querySelector('.rh-title-text');
            this.statusPill = this.header.querySelector('.rh-status-pill');
            this.statusText = this.header.querySelector('.rh-status-text');
            this.potText = this.header.querySelector('.rh-total-pot');
            this.headerTimer = this.header.querySelector('.rh-timer-pill');
        }

        applyStyles() {
            const c = this.config;
            const style = document.documentElement.style;

            style.setProperty('--rh-font', FONT_STACKS[c.fontFamily] || FONT_STACKS.Outfit);
            style.setProperty('--rh-font-size', `${c.fontSize}px`);
            style.setProperty('--rh-bar-height', `${c.barHeight}px`);
            style.setProperty('--rh-bar-gap', `${c.barGap}px`);
            style.setProperty('--rh-width', `${c.overlayWidth}px`);
            style.setProperty('--rh-scale', `${c.scale}`);
            const glass = GLASS_PRESETS[c.glassMaterial] || GLASS_PRESETS.smoked;
            this.root.dataset.glass = GLASS_PRESETS[c.glassMaterial] ? c.glassMaterial : 'smoked';
            const TRANSITIONS = ['slide-up', 'slide-down', 'spring-pop', 'soft-fade', 'classic-rise'];
            this.root.dataset.transition = c.enableTransitions
                ? (TRANSITIONS.includes(c.transitionStyle) ? c.transitionStyle : 'slide-up')
                : 'none';
            // A design preset is a structural choice, not a colour: css/presets.css
            // reads this and may override either engine. Absent means RateHive.
            this.root.dataset.preset = c.designPreset === 'classic' ? 'classic' : 'ratehive';

            // Compact mode keeps only the capsules and the bet popups. The
            // chrome is hidden by the base sheet, the panel itself dissolved
            // by luminous-engine.css - both keyed off this one attribute.
            this.root.dataset.compact = c.compactMode ? 'on' : 'off';

            // Reading backdrop, 0..1. One dial drives two mechanisms because
            // they do different work: --rh-frost is the wash's opacity (which
            // is what raises contrast in OBS, where the page is transparent
            // and there is nothing in-page to blur) and --rh-scrim-blur is the
            // blur radius (which only has a backdrop to bite in the dashboard
            // preview, where the simulated gameplay lives in the same page).
            const frost = clamp(num(c.backdropFrost, 0), 0, 1);
            style.setProperty('--rh-frost', frost.toFixed(2));
            style.setProperty('--rh-scrim-blur', `${(frost * 14).toFixed(1)}px`);

            this.root.dataset.liquid = c.enableLiquid === false ? 'off' : 'on';
            style.setProperty('--rh-bar-opacity', `${glass.opacity}`);
            style.setProperty('--rh-blur', `${glass.blur}px`);
            style.setProperty('--rh-glow', `${glass.glow}`);

            // ---- Luminous dials (read by luminous-engine.css) ----
            // Signed tint: -1 cool ... 0 neutral ... 1 warm. The sheet splits it
            // into two non-negative halves so one dial drives both washes.
            style.setProperty('--glass-tint', String(clamp(num(c.glassTint, 0), -1, 1)));
            style.setProperty('--rim-brightness', String(clamp(num(c.rimBrightness, 1), 0.4, 1.6)));
            style.setProperty('--blob-opacity', String(clamp(num(c.blobOpacity, 1), 0, 2)));
            this.root.dataset.lightPulses = c.enableLightPulses === false ? 'off' : 'on';

            // ---- Laminar dials (read by laminar-engine.css) ----
            // Tempo is independent of character: Spring Intensity re-damps the
            // springs, this retimes every interaction duration at once. Ambient
            // loops (wave drift, caustics, chase) are deliberately excluded.
            style.setProperty('--motion-scale', String(clamp(num(c.motionTempo, 1), 0.6, 1.6)));
            LAMINAR.applySpringTier(this.root, c.springIntensity);

            // ---- Sound cues (js/audio.js) ----
            // Volume is the master dial. The four modes pick sample vs synth per
            // event, and sampleLevel trims the sampled half only: the pack files
            // arrive peak-normalised far hotter than the synth recipes.
            this.audio.setConfig({
                volume: clamp(num(c.soundVolume, 0.7), 0, 1),
                sampleLevel: clamp(num(c.soundLevel, 1), 0, 2),
                modes: {
                    start: c.soundStart,
                    locked: c.soundLocked,
                    paid: c.soundPaid,
                    refunded: c.soundRefunded,
                    whale: c.soundWhale
                }
            });

            const radius = Number(c.cornerRadius) || 0;
            const radiusCss = c.cornerStyle === 'signature'
                ? `${Math.round(radius * 0.78)}px ${Math.round(radius * 0.78)}px ${Math.round(radius * 1.85)}px ${Math.round(radius * 0.78)}px`
                : `${radius}px`;
            style.setProperty('--rh-radius', radiusCss);

            this.root.dataset.position = c.position;
            this.root.dataset.layout = c.layoutMode;
            this.root.dataset.optionLines = c.optionLines;
            this.root.dataset.textStyle = c.textStyle;
            this.root.dataset.popupPos = c.popupPosition;
            this.root.dataset.popupStyle = c.popupStyle;
            this.root.dataset.popupAvatars = c.popupAvatars === false ? 'off' : 'on';
            this.root.dataset.timerRing = c.timerRing ? 'on' : 'off';
            this.root.dataset.timerNote = c.timerClosingNote ? 'on' : 'off';

            // Preview backdrops exist only inside the dashboard preview;
            // in OBS the page stays transparent and the panel's own
            // environment layer carries the glass.
            const bgMode = !c.previewMode
                ? 'transparent'
                : (c.bgMode || (c.showPreviewBg ? 'gameplay' : 'transparent'));
            document.body.classList.toggle('show-preview-bg', bgMode === 'gameplay');
            document.body.classList.toggle('preview-checker', bgMode === 'checker');

            if (c.popupPosition === 'above') {
                this.stage.insertBefore(this.inlinePopups, this.header);
            } else {
                this.stage.insertBefore(this.inlinePopups, this.previewHint);
            }

            const target = CORNER_POSITIONS.has(c.popupPosition) ? this.cornerPopups : this.inlinePopups;
            this.activePopups.forEach(entry => {
                if (entry.el.parentNode !== target) target.appendChild(entry.el);
            });

            // ---- Optional GPU layer (js/gl-effects.js) ----
            // The module owns the data-gl-* attributes and creates/destroys
            // its canvases. Without the module the root still advertises
            // data-gl="off" so the CSS path is always the documented default.
            if (this.gl && typeof this.gl.configure === 'function') {
                this.gl.configure(c);
            } else {
                this.root.dataset.gl = 'off';
            }

            this.updateHeaderVisibility();
        }

        updateConfig(partial) {
            const previous = this.config.includeTwoOptions;
            const prevEnable = this.config.enableTransitions;
            const prevStyle = this.config.transitionStyle;
            const prevSpring = this.config.springIntensity;
            const prevTempo = this.config.motionTempo;
            Object.assign(this.config, partial || {});
            this.applyStyles();
            if (this.prediction) {
                if (previous !== this.config.includeTwoOptions) {
                    this.renderPrediction(false);
                } else {
                    // Dashboard style/enable change: replay the entry in
                    // the live preview so the new motion is visible at once.
                    // Spring intensity counts - the curve is the thing you are
                    // tuning, and you can only feel it by watching it run.
                    // Tempo counts too, but it is a range slider, so it is
                    // throttled: replaying on every 0.05 step would restart the
                    // entry dozens of times during one drag.
                    const tempoChanged = Number(prevTempo) !== Number(this.config.motionTempo)
                        && performance.now() - (this._tempoReplayAt || 0) > 400;
                    if (tempoChanged) this._tempoReplayAt = performance.now();
                    const styleChanged = prevStyle !== this.config.transitionStyle
                        || prevSpring !== this.config.springIntensity
                        || tempoChanged
                        || (!prevEnable && this.config.enableTransitions);
                    if (styleChanged && this.config.enableTransitions && this.stage.classList.contains('is-visible')) {
                        this.replayEntry();
                    }
                    this.refresh();
                }
            }
        }

        replayEntry() {
            if (!this.prediction) return;
            LAMINAR.replay(this.shell, this.stage, this.bars);
            if (this.gl && this.gl.kick) this.gl.kick();
        }

        // One routing point for celebration particles. When the optional GPU
        // layer is active with confetti enabled, the 3D WebGL burst replaces
        // the 2D canvas burst; otherwise the original 2D path runs unchanged.
        fireConfetti(kind, intensity, bounds, color) {
            if (this.gl && this.gl.wantsConfetti && this.gl.wantsConfetti()) {
                if (kind === 'win') this.gl.burstWin(intensity, bounds, color);
                else this.gl.burstStart(intensity, bounds);
                return;
            }
            if (kind === 'win') this.effects.burstWin(intensity, bounds, color);
            else this.effects.burstStart(intensity, bounds);
        }

        updateHeaderVisibility() {
            const visible = Boolean(this.prediction && this.isDisplayable(this.prediction) && this.stage.classList.contains('is-visible'));
            if (!visible) {
                this.header.classList.add('hidden');
                this.floatingTimer.classList.add('hidden');
                return;
            }
            if (this.config.showTitle) {
                this.header.classList.remove('hidden');
                this.headerTimer.classList.toggle('hidden', !this.config.showTimer);
                this.floatingTimer.classList.add('hidden');
            } else {
                this.header.classList.add('hidden');
                this.floatingTimer.classList.toggle('hidden', !this.config.showTimer);
            }
        }

        isDisplayable(prediction) {
            if (!prediction || !Array.isArray(prediction.outcomes)) return false;
            return prediction.outcomes.length > 2 || this.config.includeTwoOptions || prediction.id === this._forcedPredictionId;
        }

        normalize(input) {
            const outcomes = (input.outcomes || []).map((outcome, index) => ({
                id: outcome.id || `outcome-${index}`,
                title: outcome.title || `Option ${index + 1}`,
                color: outcome.color || '',
                channel_points: Math.max(0, Number(outcome.channel_points) || 0),
                users: Math.max(0, Number(outcome.users) || 0),
                top_predictors: Array.isArray(outcome.top_predictors) ? outcome.top_predictors : [],
                resolvedColor: outcome.resolvedColor || ''
            }));

            let locksAt = 0;
            let startedAt = 0;
            if (input.created_at) startedAt = new Date(input.created_at).getTime();
            if (input.locks_at) {
                locksAt = new Date(input.locks_at).getTime();
            } else if (input.created_at && input.prediction_window) {
                locksAt = new Date(input.created_at).getTime() + Number(input.prediction_window) * 1000;
            } else if (input.durationSeconds) {
                if (!startedAt) startedAt = Date.now();
                locksAt = startedAt + Number(input.durationSeconds) * 1000;
            }
            if (!Number.isFinite(startedAt)) startedAt = 0;

            return {
                id: input.id || 'prediction-1',
                title: input.title || 'Channel Prediction',
                status: String(input.status || 'ACTIVE').toUpperCase(),
                winning_outcome_id: input.winning_outcome_id || null,
                locksAt,
                startedAt,
                totalMs: locksAt > startedAt && startedAt > 0 ? locksAt - startedAt : 0,
                outcomes
            };
        }

        clearTimers() {
            while (this.timeouts.length) clearTimeout(this.timeouts.pop());
            if (this.countdown) {
                clearInterval(this.countdown);
                this.countdown = null;
            }
            this.numberFrames.forEach(frame => cancelAnimationFrame(frame));
            this.numberFrames.clear();
        }

        later(fn, ms) {
            const id = setTimeout(() => {
                const index = this.timeouts.indexOf(id);
                if (index >= 0) this.timeouts.splice(index, 1);
                fn();
            }, ms);
            this.timeouts.push(id);
            return id;
        }

        playSound(kind) {
            // One contract for the whole overlay: kind in, sound out. Whether
            // that is a sample or an oscillator is js/audio.js's business.
            this.audio.play(kind);
        }

        startPrediction(input, options) {
            const opts = options || {};
            this.clearTimers();
            this.currentValues.clear();
            this._voteTimes = new Map();
            this.stampLayer.innerHTML = '';
            this.results.innerHTML = '';
            this.results.classList.add('hidden');
            this.previewHint.classList.add('hidden');

            this.prediction = this.normalize(input);
            // Sandbox test buttons can force-display a 2-option prediction
            // (opts.force) even when the setting excludes them; track its id
            // so progress/lock/end updates for it are not filtered out.
            this._forcedPredictionId = opts.force ? this.prediction.id : null;

            if (!opts.force && !this.isDisplayable(this.prediction)) {
                this.hideNow();
                if (this.config.previewMode) {
                    this.previewHint.textContent = '2-option prediction skipped (enable "Include 2-Option Predictions" in Settings to display)';
                    this.previewHint.classList.remove('hidden');
                }
                return;
            }

            this.renderPrediction(true);
            this.startCountdown();
            // `silent` means exactly that: the sandbox's first render and a
            // mid-stream reconcile both pass it, and neither should sound a cue
            // for a prediction that may have been open for minutes. A real
            // begin event (and a mid-stream id change) arrives without it.
            if (!opts.silent) this.playSound('start');

            // Announce the open, but not on a mid-stream resume or the
            // sandbox's silent first render: a reconnecting overlay must not
            // announce a prediction that has already been live for minutes.
            // Delayed past the entry so the alert lands on a settled stack
            // instead of racing the rows in.
            if (this.config.enableLiveAlert && !opts.silent && !opts.isMidstreamResume) {
                this.later(() => this.showLiveAlert(), 620);
            }

            if (!opts.silent && !opts.isMidstreamResume) {
                if (this.config.confettiMode === 'both' || this.config.confettiMode === 'start') {
                    this.later(() => this.fireConfetti('start', this.config.confettiIntensity, this.bars.getBoundingClientRect()), 120);
                }
            }
        }

        updateProgress(input) {
            if (!input) return;
            const next = this.normalize(input);
            if (!this.prediction || this.prediction.id !== next.id) {
                this.startPrediction(next, { isMidstreamResume: true });
                return;
            }
            this.prediction = next;
            if (!this.isDisplayable(this.prediction)) {
                this.hideNow();
                return;
            }
            this.refresh();
        }

        lockPrediction(input) {
            if (input) {
                this.prediction = this.normalize(Object.assign({}, this.prediction || {}, input, { status: 'LOCKED' }));
            } else if (this.prediction) {
                this.prediction.status = 'LOCKED';
            }
            if (!this.prediction || !this.isDisplayable(this.prediction)) return;

            this.clearTimers();
            this.hideLiveAlert();
            this.setStatus('LOCKED');
            this.setTimer('LOCKED', 'locked');
            this.updatePhotoFinish();
            this.bars.classList.add('is-locked');
            this.bars.classList.remove('is-resolved');
            this.playSound('locked');
            this.showStamp('LOCKED!', 'locked', 3400);

            this.later(() => {
                if (this.prediction && this.prediction.status === 'LOCKED') this.stage.classList.add('is-dimmed');
            }, 12000);
            this.later(() => {
                if (this.prediction && this.prediction.status === 'LOCKED') this.fadeOut();
            }, Math.max(20000, this.config.resultsHoldSeconds * 1000));
        }

        endPrediction(input) {
            if (!input) return;
            const merged = this.normalize(Object.assign({}, this.prediction || {}, input));
            this.prediction = merged;
            if (!this.isDisplayable(this.prediction)) {
                this.hideNow();
                return;
            }

            this.clearTimers();
            this.hideLiveAlert();
            this.stage.classList.remove('is-dimmed');
            this.stage.classList.add('is-visible');
            this.bars.classList.remove('is-locked');

            const status = String(merged.status || '').toUpperCase();
            this.refresh();

            if (status === 'CANCELED') {
                this.setStatus('CANCELED');
                this.setTimer('REFUNDED', 'canceled');
                this.playSound('refunded');
                this.showStamp('REFUNDED!', 'refunded', 3600);
                this.hideCrown();
                this.later(() => this.fadeOut(), 9000);
                return;
            }

            this.setStatus('RESOLVED');
            this.setTimer('PAID', 'resolved');
            this.bars.classList.add('is-resolved');
            this.playSound('paid');
            this.showStamp('PAID!', 'paid', 3400);

            const winner = merged.outcomes.find(outcome => outcome.id === merged.winning_outcome_id);
            const winnerColor = winner ? this.colorFor(winner, merged.outcomes.indexOf(winner)) : '';
            // Rows are addressed by outcome id: ranked layouts may have
            // reordered the DOM away from the outcome order.
            const barById = new Map();
            this.bars.querySelectorAll('.rh-bar').forEach(el => barById.set(el.dataset.outcomeId, el));

            merged.outcomes.forEach((outcome, index) => {
                const bar = barById.get(outcome.id) || this.bars.children[index];
                if (!bar) return;
                const won = outcome.id === merged.winning_outcome_id;
                bar.classList.toggle('is-winner', won);
                bar.classList.toggle('is-loser', !won);
                const blob = this.envLayer.children[index];
                if (blob) {
                    blob.classList.toggle('is-winner', won);
                    blob.classList.toggle('is-loser', !won);
                }
            });

            // Winner choreography: the stamp lands first, the losers dim on
            // their existing stagger, then the winner surges (CSS animation
            // delay), the crown springs over, the confetti fires in the
            // winner's colour, and only then do the results cards arrive.
            // Same elements, same classes as before - only the beat is staged.
            const winnerBarEl = winner ? (barById.get(winner.id) || this.bars.children[merged.outcomes.indexOf(winner)]) : null;
            if (winnerBarEl) {
                this.later(() => this.flyCrown(winnerBarEl), 520);
                // The winner pop scales the row while the crown is landing, so
                // that first anchor is measured mid-surge. Re-anchor once the
                // pop has settled: flyCrown glides on a drift instead of
                // snapping, so the crown just corrects itself by a few pixels.
                const settleCrown = event => {
                    if (event.target !== winnerBarEl || event.animationName !== 'rh-winner-pop') return;
                    winnerBarEl.removeEventListener('animationend', settleCrown);
                    if (this.prediction && this.prediction.id === merged.id && this.prediction.status === 'RESOLVED') {
                        this.flyCrown(winnerBarEl);
                    }
                };
                winnerBarEl.addEventListener('animationend', settleCrown);
            }

            if (this.config.confettiMode === 'both' || this.config.confettiMode === 'win') {
                this.later(() => {
                    const rect = winnerBarEl && winnerBarEl.getBoundingClientRect().width > 0
                        ? winnerBarEl.getBoundingClientRect()
                        : this.bars.getBoundingClientRect();
                    this.fireConfetti('win', this.config.confettiIntensity, rect, winnerColor);
                }, 760);
            }

            if (this.config.showResultsShowcase) {
                this.later(() => this.renderResults(merged), 1150);
            }

            // Resolution read-time: the shell holds for 5s so viewers can
            // read the result, then slides out along the entry path.
            // (resultsHoldSeconds still governs the locked-state linger
            // in lockPrediction; resolved exit is fixed at 5s + 700ms out.)
            this.later(() => this.stage.classList.add('is-dimmed'), 4000);
            this.later(() => this.fadeOut(), 5000);
        }

        clearAll() {
            this.clearTimers();
            this.prediction = null;
            this.popupQueue = [];
            this.activePopups.forEach(entry => entry.el.remove());
            this.activePopups = [];
            this.inlinePopups.innerHTML = '';
            this.cornerPopups.innerHTML = '';
            this.previewHint.classList.add('hidden');
            this.hideCrown();
            if (this.gl) {
                if (this.gl.clearConfetti) this.gl.clearConfetti();
                if (this.gl.clear) this.gl.clear();
            }
            this.effects.clear();
            this.updatePhotoFinish();
            this.hideNow();
        }

        fadeOut() {
            // Crown and confetti live on the fixed FX canvas, so they leave
            // now; the fluid canvas is a child of the stage and slides out
            // with it, then clears once the bars are removed below.
            if (this.gl) {
                if (this.gl.crownHide) this.gl.crownHide();
                if (this.gl.clearConfetti) this.gl.clearConfetti();
            }
            LAMINAR.beginExit(this.stage);
            this.later(() => {
                if (!this.stage.classList.contains('is-visible')) {
                    LAMINAR.finishExit(this.shell, this.stage);
                    this.bars.innerHTML = '';
                    this.envLayer.innerHTML = '';
                    this.results.innerHTML = '';
                    this.results.classList.add('hidden');
                    this.header.classList.add('hidden');
                    this.floatingTimer.classList.add('hidden');
                    this.liveAlert.classList.remove('is-in', 'is-out');
                    if (this.gl && this.gl.clear) this.gl.clear();
                }
            }, LAMINAR.EXIT_MS);
        }

        hideNow() {
            this._crownShown = false;
            this._photoFinish = false;
            this.root.dataset.photoFinish = 'off';
            if (this.liveAlert) this.liveAlert.classList.remove('is-in', 'is-out');
            LAMINAR.finishExit(this.shell, this.stage);
            this.bars.innerHTML = '';
            this.envLayer.innerHTML = '';
            this.results.innerHTML = '';
            this.results.classList.add('hidden');
            this.header.classList.add('hidden');
            this.floatingTimer.classList.add('hidden');
            if (this.gl && this.gl.clear) this.gl.clear();
        }

        renderPrediction(animateIn) {
            const prediction = this.prediction;
            if (!prediction) return;
            this._leaderId = null;
            this._crownShown = false;
            if (this.gl && this.gl.crownHide) this.gl.crownHide();
            if (this.crownFly) {
                this.crownFly.style.opacity = '0';
                this.crownFly.classList.remove('is-gliding');
            }
            // Present the shell before measuring/rebuilding so the FLIP capture
            // below reads a real box. LAMINAR.enter() repeats this at the end
            // (idempotent) - that call owns the visible-state choreography.
            this.shell.classList.remove('is-exited');

            // FLIP capture for option-count changes: measure the shell
            // before rebuild so height reflows on a transform spring
            // instead of snapping (transform-only, ~350ms).
            const prevShellHeight = this.shell.offsetHeight;
            const prevCount = this.bars.children.length;

            this.bars.innerHTML = '';
            this.bars.classList.remove('is-locked', 'is-resolved', 'is-entering');
            this._photoFinish = false;
            this.root.dataset.photoFinish = 'off';
            // The Classic preset sizes each capsule by its share, using the
            // original's weight formula. One value for the whole row, so no
            // per-bar write is needed; the preset turns it into flex-grow.
            this.bars.style.setProperty('--rh-weight-k', String(prediction.outcomes.length * 1.45));
            // The bar elements are gone, so any oscillator state attached to
            // them is dead weight; the next refresh pours the new bars in.
            LAMINAR.reset();
            this._fillRatios.clear();
            if (this.gl && this.gl.clear) this.gl.clear();

            this.envLayer.innerHTML = '';
            prediction.outcomes.forEach((outcome, index) => {
                const blob = document.createElement('span');
                blob.className = 'rh-blob';
                const pos = ENV_POSITIONS[index % ENV_POSITIONS.length];
                blob.style.left = pos[0];
                blob.style.top = pos[1];
                blob.style.animationDelay = `${-index * 6}s`;
                this.envLayer.appendChild(blob);
            });

            prediction.outcomes.forEach((outcome, index) => {
                const bar = document.createElement('div');
                bar.className = 'rh-bar';
                bar.dataset.outcomeId = outcome.id;
                bar.dataset.index = String(index);
                bar.innerHTML = `
                    <div class="rh-bar-fill"></div>
                    <div class="rh-bar-sheen"></div>
                    <div class="rh-bar-glow" aria-hidden="true"></div>
                    <div class="rh-bar-content">
                        <div class="rh-bar-left">
                            <span class="rh-rank" aria-hidden="true"></span>
                            <span class="rh-winner-crown" aria-hidden="true"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 7l4 4 5-6 5 6 4-4-1.5 11h-15L3 7z"/></svg></span>
                            <span class="rh-outcome-title"></span>
                        </div>
                        <div class="rh-bar-right">
                            <span class="rh-outcome-pct"></span>
                            <span class="rh-outcome-users"></span>
                            <span class="rh-outcome-points">0</span>
                        </div>
                    </div>
                `;
                // The Laminar engine turns the empty .rh-bar-fill into a fluid
                // body: goo layer, caustic sheen and the travelling wave.
                LAMINAR.decorateBar(bar);
                bar.querySelector('.rh-outcome-title').textContent = outcome.title;
                this.bars.appendChild(bar);
            });

            if (prevCount && prevCount !== prediction.outcomes.length) {
                LAMINAR.reflow(this.shell, prevShellHeight, this.config.position);
            }

            this.titleText.textContent = prediction.title;
            this.setStatus(prediction.status);
            this.refresh();

            this.stage.classList.remove('is-dimmed');
            LAMINAR.enter(this.shell, this.stage, this.bars, animateIn);
            this.updateHeaderVisibility();
        }

        hideCrown() {
            this._crownShown = false;
            if (this.gl && this.gl.crownHide) this.gl.crownHide();
            if (this.crownFly) {
                this.crownFly.style.opacity = '0';
                this.crownFly.classList.remove('is-gliding');
            }
        }

        flyCrown(targetBar) {
            if (!targetBar || !this.crownFly) return;
            const scale = Number(this.config.scale) || 1;
            const stageRect = this.stage.getBoundingClientRect();
            // Anchor to the title text: crown sits 6px left of it, centred
            // on the title row (correct in both one-line and two-line modes).
            const crownPos = bar => {
                const titleEl = bar.querySelector('.rh-outcome-title');
                const rect = titleEl ? titleEl.getBoundingClientRect() : bar.getBoundingClientRect();
                return {
                    x: (rect.left - stageRect.left) / scale - 24,
                    y: (rect.top - stageRect.top) / scale + (rect.height / scale / 2) - 9
                };
            };
            const toPos = crownPos(targetBar);
            const toX = toPos.x;
            const toY = toPos.y;

            let prevBar = null;
            if (this._crownShown && this._leaderId) {
                for (const child of this.bars.children) {
                    if (child.dataset.outcomeId === this._leaderId) { prevBar = child; break; }
                }
            }

            // GPU objects path: the 3D crown lives on the fixed FX canvas in
            // viewport pixels, so it takes the title's real screen rect rather
            // than the stage-local coordinates the SVG flyer uses. The spring
            // between leaders is owned by js/gl-effects.js.
            if (this.gl && this.gl.wantsObjects && this.gl.wantsObjects()) {
                const titleEl = targetBar.querySelector('.rh-outcome-title');
                const rect = titleEl ? titleEl.getBoundingClientRect() : targetBar.getBoundingClientRect();
                const stageRect = this.stage.getBoundingClientRect();
                const sf = (this.stage.offsetWidth > 0 ? stageRect.width / this.stage.offsetWidth : 1) || 1;
                // The edge strip's crown slot is micro (0.62em), so the 3D
                // crown scales down with it; anchor scale also drives the
                // 15px slot offset in js/gl-effects.js, so both stay in step.
                const crownScale = sf * (this.config.layoutMode === 'edge' ? 0.62 : 1);
                this.crownFly.style.opacity = '0';
                this.crownFly.classList.remove('is-gliding');
                this.gl.crownTo({
                    el: targetBar,
                    x: rect.left - 15 * crownScale,
                    y: rect.top + rect.height / 2,
                    scale: crownScale,
                    color: targetBar.style.getPropertyValue('--bar-color') || '#facc15'
                });
                this._crownXY = { x: toX, y: toY };
                this._crownShown = true;
                return;
            }

            if (!prevBar || prevBar === targetBar) {
                // The leader kept the lead. If its row moved anyway - a reflow,
                // a two-line toggle, a font swap - snapping would teleport the
                // crown mid-stream, so glide to the new anchor instead. Only a
                // sub-pixel drift is allowed to snap, since a glide there would
                // be invisible work.
                const shown = this._crownShown && this._crownXY;
                const drifted = shown
                    && (Math.abs(this._crownXY.x - toX) > 0.75 || Math.abs(this._crownXY.y - toY) > 0.75);
                if (drifted) {
                    this.crownFly.style.transition = 'transform var(--dur-base) var(--spring-soft)';
                    this.crownFly.style.transform = `translate(${toX}px, ${toY}px)`;
                    this.crownFly.style.opacity = '1';
                    this._crownXY = { x: toX, y: toY };
                    this._crownShown = true;
                    return;
                }
                this.crownFly.style.transition = 'none';
                this.crownFly.style.transform = `translate(${toX}px, ${toY}px)`;
                this.crownFly.style.opacity = '1';
                this._crownXY = { x: toX, y: toY };
                this._crownShown = true;
                return;
            }

            const fromPos = crownPos(prevBar);
            const fromX = fromPos.x;
            const fromY = fromPos.y;
            this.crownFly.style.transition = 'none';
            this.crownFly.style.transform = `translate(${fromX}px, ${fromY}px)`;
            this.crownFly.style.opacity = '1';
            void this.crownFly.offsetWidth;
            this.crownFly.classList.remove('is-gliding');
            this.crownFly.style.transition = 'transform var(--dur-base) var(--spring-soft)';
            this.crownFly.style.transform = `translate(${toX}px, ${toY}px)`;
            this.crownFly.classList.add('is-gliding');
            this._crownXY = { x: toX, y: toY };
            this._crownShown = true;
            setTimeout(() => this.crownFly.classList.remove('is-gliding'), 680);
        }

        refresh() {
            const prediction = this.prediction;
            if (!prediction || !this.isDisplayable(prediction)) return;

            this.titleText.textContent = prediction.title;
            this.updateHeaderVisibility();

            const totalPoints = prediction.outcomes.reduce((sum, outcome) => sum + outcome.channel_points, 0);
            const totalUsers = prediction.outcomes.reduce((sum, outcome) => sum + outcome.users, 0);
            const maxPoints = Math.max(0, ...prediction.outcomes.map(outcome => outcome.channel_points));

            this.potText.textContent = totalPoints > 0
                ? `${this.formatNumber(totalPoints)} pts \u2022 ${totalUsers} ${totalUsers === 1 ? 'voter' : 'voters'}`
                : 'Waiting for bets\u2026';

            // Bars are addressed by outcome id, not DOM position: the
            // leaderboard and spotlight layouts reorder the rows as the ranks
            // change, so DOM order and outcome order drift apart.
            const barById = new Map();
            this.bars.querySelectorAll('.rh-bar').forEach(el => barById.set(el.dataset.outcomeId, el));

            // Rank map: 1 = most points; ties keep the original option order.
            const ranked = prediction.outcomes
                .map((outcome, index) => ({ outcome, index }))
                .sort((a, b) => (b.outcome.channel_points - a.outcome.channel_points) || (a.index - b.index));
            const rankById = new Map(ranked.map((entry, position) => [entry.outcome.id, position + 1]));

            const liveStatus = prediction.status === 'ACTIVE' || prediction.status === 'LOCKED';
            const leaderOutcome = liveStatus && maxPoints > 0
                ? prediction.outcomes.find(outcome => outcome.channel_points === maxPoints)
                : null;
            const leaderId = leaderOutcome ? leaderOutcome.id : null;
            const prevLeaderId = this._leaderId;
            const leaderChanged = Boolean(leaderId && prevLeaderId && prevLeaderId !== leaderId);

            prediction.outcomes.forEach((outcome, index) => {
                const bar = barById.get(outcome.id) || this.bars.children[index];
                if (!bar) return;

                const rankEl = bar.querySelector('.rh-rank');
                if (rankEl) rankEl.textContent = String(rankById.get(outcome.id) || index + 1);

                const pct = totalPoints > 0 ? Math.round((outcome.channel_points / totalPoints) * 100) : 0;
                const fill = totalPoints > 0 ? outcome.channel_points / totalPoints : 0;
                // Only the two ratios are read by CSS (--fill-ratio drives the
                // clip, --leader-ratio the stacked layout). --bar-weight and
                // --fill-pct were written here on every refresh and read by
                // nothing: 20 dead style writes per vote, all of them landing
                // before the forced layout in flyCrown below.
                bar.style.setProperty('--fill-ratio', fill.toFixed(4));
                bar.style.setProperty('--leader-pct', `${maxPoints > 0 ? Math.round((outcome.channel_points / maxPoints) * 100) : 0}%`);
                bar.style.setProperty('--leader-ratio', (maxPoints > 0 ? outcome.channel_points / maxPoints : 0).toFixed(4));

                // Kick the liquid. The only thing that disturbs the free surface
                // is a change in its own level, so the impulse is proportional to
                // how far the level actually moved - a 2% nudge barely ripples, a
                // 20% swing sloshes hard. First render compares against 0, so the
                // bars surge in as they fill.
                const prevFill = this._fillRatios.get(outcome.id) || 0;
                this._fillRatios.set(outcome.id, fill);
                const fillDelta = fill - prevFill;
                if (Math.abs(fillDelta) > 0.002) {
                    LAMINAR.impulse(bar, fillDelta);
                }

                const color = this.colorFor(outcome, index);
                const blob = this.envLayer.children[index];
                if (blob) blob.style.setProperty('--blob-color', color);
                bar.style.setProperty('--bar-color', color);
                bar.style.setProperty('--bar-color-dark', this.shade(color, -26));
                bar.style.setProperty('--bar-color-light', this.shade(color, 16));

                const pointsEl = bar.querySelector('.rh-outcome-points');
                const previous = this.currentValues.get(outcome.id) || 0;
                if (previous !== outcome.channel_points) {
                    if (outcome.channel_points > previous) {
                        // Velocity-adaptive feedback: track votes per outcome
                        // in a 2s window; a burst pulses harder/faster, a
                        // single vote gets the soft spring. The same event
                        // lights the capsule and its environment blob.
                        const nowTs = performance.now();
                        const times = (this._voteTimes.get(outcome.id) || []).filter(t => nowTs - t < 2000);
                        times.push(nowTs);
                        this._voteTimes.set(outcome.id, times);
                        const burst = times.length >= 3;

                        bar.classList.remove('is-pulsing', 'is-burst');
                        pointsEl.classList.remove('is-bumped');
                        if (blob) blob.classList.remove('is-pulsing', 'is-burst');
                        void bar.offsetWidth;
                        bar.classList.add('is-pulsing');
                        if (burst) bar.classList.add('is-burst');
                        pointsEl.classList.add('is-bumped');
                        if (blob) {
                            blob.classList.add('is-pulsing');
                            if (burst) blob.classList.add('is-burst');
                        }
                        // Pulse classes also drive wave speed — clear them
                        // when the pulse settles so the wave calms back down.
                        if (bar._pulseTimer) clearTimeout(bar._pulseTimer);
                        bar._pulseTimer = setTimeout(() => {
                            bar.classList.remove('is-pulsing', 'is-burst');
                            if (blob) blob.classList.remove('is-pulsing', 'is-burst');
                        }, burst ? 750 : 900);
                    }
                    this.animateNumber(outcome.id, pointsEl, previous, outcome.channel_points);
                } else {
                    pointsEl.textContent = outcome.channel_points > 0 ? this.formatNumber(outcome.channel_points) : '0';
                }

                const isLeader = outcome.id === leaderId;
                bar.classList.toggle('is-leader', isLeader);
                if (isLeader && leaderChanged && outcome.channel_points > previous) {
                    bar.classList.remove('is-new-leader');
                    void bar.offsetWidth;
                    bar.classList.add('is-new-leader');
                }
                if (isLeader) this.flyCrown(bar);

                const pctEl = bar.querySelector('.rh-outcome-pct');
                pctEl.textContent = `${pct}%`;
                pctEl.classList.toggle('hidden', !this.config.showPercentages);

                const usersEl = bar.querySelector('.rh-outcome-users');
                usersEl.textContent = `${outcome.users} ${outcome.users === 1 ? 'voter' : 'voters'}`;
                usersEl.classList.toggle('hidden', !this.config.showVoterCount);
            });

            // Overtake moment: the dethroned row flashes as the crown leaves
            // it, while the new leader runs its pulse (is-new-leader above).
            if (leaderChanged && prevLeaderId) {
                this.flashClass(barById.get(prevLeaderId), 'is-dethroned', 950);
            }

            this._leaderId = leaderId;
            // Ranked layouts (leaderboard, spotlight) reorder the rows to
            // match the standings, with a FLIP glide for rows that moved.
            this.syncRankOrder(prediction);
            // Photo finish: last 15s with the top two within 8 points of share.
            this.updatePhotoFinish();
            // Optional GPU layer: one render pass after every data change. The
            // module stops on its own once the fill and slosh springs settle.
            if (this.gl && this.gl.kick) this.gl.kick();
        }

        // Adds a class for a fixed time, restarting the animation if the
        // class is already there. Used for one-shot event flashes.
        flashClass(el, cls, ms) {
            if (!el) return;
            el.classList.remove(cls);
            void el.offsetWidth;
            el.classList.add(cls);
            const key = '_flash_' + cls;
            if (el[key]) clearTimeout(el[key]);
            el[key] = setTimeout(() => {
                el.classList.remove(cls);
                el[key] = 0;
            }, ms);
        }

        // Photo finish. On while a prediction is ACTIVE, inside its last 15
        // seconds, and the top two options are within 8 points of share with
        // at least one voter on second place. Everything is derived from the
        // prediction, so it also switches off by itself on lock, resolve or
        // a new prediction.
        updatePhotoFinish() {
            const prediction = this.prediction;
            let on = false;
            let challengerId = null;
            if (prediction && prediction.status === 'ACTIVE' && prediction.outcomes.length >= 2) {
                const remainingMs = prediction.locksAt - Date.now();
                const total = prediction.outcomes.reduce((sum, outcome) => sum + outcome.channel_points, 0);
                if (remainingMs > 0 && remainingMs <= 15000 && total > 0) {
                    const sorted = prediction.outcomes.slice().sort((a, b) => b.channel_points - a.channel_points);
                    const gap = (sorted[0].channel_points - sorted[1].channel_points) / total;
                    if (sorted[1].channel_points > 0 && gap <= 0.08) {
                        on = true;
                        challengerId = sorted[1].id;
                    }
                }
            }
            this._photoFinish = on;
            const flag = on ? 'on' : 'off';
            if (this.root.dataset.photoFinish !== flag) this.root.dataset.photoFinish = flag;
            if (this.bars) {
                for (const el of this.bars.children) {
                    el.classList.toggle('is-challenger', Boolean(challengerId) && el.dataset.outcomeId === challengerId);
                }
            }
        }

        // Ranked layouts reorder the rows to match the standings. The DOM
        // order IS the display order (flexbox does the rest), and rows that
        // change position are glided with FLIP: measure, reorder, invert with
        // the independent `translate` property, then release to zero. Using
        // `translate` rather than `transform` keeps a running pulse or winner
        // pop (which own `transform`) undisturbed.
        syncRankOrder(prediction) {
            const mode = this.config.layoutMode;
            if (mode !== 'leaderboard' && mode !== 'spotlight') return;
            const bars = Array.from(this.bars.children).filter(el => el.classList.contains('rh-bar'));
            if (bars.length < 2) return;

            const order = prediction.outcomes
                .map((outcome, index) => ({ outcome, index }))
                .sort((a, b) => (b.outcome.channel_points - a.outcome.channel_points) || (a.index - b.index));
            let display = order;
            if (mode === 'spotlight' && this._leaderId) {
                const leader = prediction.outcomes.find(outcome => outcome.id === this._leaderId);
                // `order` holds {outcome, index} entries, so the leader has to be
                // wrapped the same way before it can lead the display list.
                if (leader) {
                    const rest = order.filter(entry => entry.outcome.id !== leader.id);
                    display = [{ outcome: leader, index: prediction.outcomes.indexOf(leader) }].concat(rest);
                }
            }
            const desired = display.map(entry => entry.outcome.id);
            const current = bars.map(el => el.dataset.outcomeId);
            if (desired.length === current.length && desired.every((id, i) => id === current[i])) return;

            // A reorder while the entrance stagger is still playing would
            // restart rh-bar-in on every moved row (appendChild re-inserts the
            // node), so settle the entrance first - the glide is the motion
            // that matters at this moment.
            this.bars.classList.remove('is-entering');
            const first = new Map();
            bars.forEach(el => first.set(el.dataset.outcomeId, el.getBoundingClientRect()));
            const byId = new Map(bars.map(el => [el.dataset.outcomeId, el]));
            desired.forEach(id => { const el = byId.get(id); if (el) this.bars.appendChild(el); });

            const moved = [];
            desired.forEach(id => {
                const el = byId.get(id);
                if (!el) return;
                const before = first.get(id);
                const after = el.getBoundingClientRect();
                const dx = before.left - after.left;
                const dy = before.top - after.top;
                if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
                el.style.transition = 'none';
                el.style.translate = `${dx.toFixed(1)}px ${dy.toFixed(1)}px`;
                moved.push(el);
            });
            if (!moved.length) return;
            // The fluid layer samples row geometry once per kick; the FLIP
            // below keeps the rows moving for another 720ms. Follow the
            // glide so the liquid (and the crown anchor) stays under its row.
            if (this.gl && typeof this.gl.followLayout === 'function') this.gl.followLayout(780);
            void this.bars.offsetWidth;
            requestAnimationFrame(() => {
                moved.forEach(el => {
                    el.classList.add('is-reordering');
                    el.style.transition = '';
                    el.style.translate = '0px 0px';
                    clearTimeout(this._reorderTimers.get(el));
                    const timer = setTimeout(() => {
                        el.classList.remove('is-reordering');
                        el.style.translate = '';
                        this._reorderTimers.delete(el);
                    }, 720);
                    this._reorderTimers.set(el, timer);
                });
            });
        }

        animateNumber(outcomeId, el, from, to) {
            if (this.numberFrames.has(outcomeId)) cancelAnimationFrame(this.numberFrames.get(outcomeId));
            const start = performance.now();
            const duration = 280;

            const step = now => {
                const t = Math.max(0, Math.min(1, (now - start) / duration));
                const eased = 1 - Math.pow(1 - t, 3);
                const value = Math.round(from + (to - from) * eased);
                this.currentValues.set(outcomeId, value);
                el.textContent = this.formatNumber(value);
                if (t < 1) {
                    this.numberFrames.set(outcomeId, requestAnimationFrame(step));
                } else {
                    this.currentValues.set(outcomeId, to);
                    el.textContent = this.formatNumber(to);
                    this.numberFrames.delete(outcomeId);
                }
            };

            this.numberFrames.set(outcomeId, requestAnimationFrame(step));
        }

        startCountdown() {
            if (this.countdown) clearInterval(this.countdown);
            this.tickCountdown();
            this.countdown = setInterval(() => this.tickCountdown(), 500);
        }

        tickCountdown() {
            if (!this.prediction) return;
            const remainingMs = Math.max(0, this.prediction.locksAt - Date.now());
            const remaining = Math.round(remainingMs / 1000);
            // "short" shows bare seconds under a minute (45s), then m:ss.
            const short = this.config.timerFormat === 'short' && remaining < 60;
            const text = short
                ? `${remaining}s`
                : `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
            const state = remaining <= 5 ? 'critical' : (remaining <= 15 ? 'urgent' : '');
            const total = Number(this.prediction.totalMs) || 0;
            const progress = total > 0 ? clamp(remainingMs / total, 0, 1) : 1;
            this.setTimer(text, state, progress);
            this.updatePhotoFinish();

            // Final-seconds heartbeat: beat once per second change.
            if (state === 'critical' && remaining > 0 && remaining !== this._lastCountSecond) {
                [this.headerTimer, this.floatingTimer].forEach(timerEl => {
                    timerEl.classList.remove('is-beating');
                    void timerEl.offsetWidth;
                    timerEl.classList.add('is-beating');
                    setTimeout(() => timerEl.classList.remove('is-beating'), 520);
                });
            }
            this._lastCountSecond = remaining;
        }

        setTimer(text, state, progress) {
            const closing = Boolean(this.config.timerClosingNote) && (state === 'urgent' || state === 'critical');
            [this.headerTimer, this.floatingTimer].forEach(timerEl => {
                // Skip no-op writes: this runs every 500ms, and assigning the
                // same textContent/style still mutates the DOM and dirties
                // layout for no visual change.
                const valueEl = timerEl.querySelector('.rh-timer-value');
                if (valueEl) {
                    if (valueEl.textContent !== text) valueEl.textContent = text;
                } else if (timerEl.textContent !== text) {
                    timerEl.textContent = text;
                }
                const noteEl = timerEl.querySelector('.rh-timer-note');
                if (noteEl) {
                    const note = closing ? 'CLOSING SOON' : '';
                    if (noteEl.textContent !== note) noteEl.textContent = note;
                    noteEl.classList.toggle('is-on', closing);
                }
                if (state) {
                    if (timerEl.dataset.state !== state) timerEl.dataset.state = state;
                } else if (timerEl.dataset.state !== undefined) {
                    delete timerEl.dataset.state;
                }
                if (progress !== undefined) {
                    const next = clamp(Number(progress) || 0, 0, 1).toFixed(3);
                    if (timerEl.style.getPropertyValue('--timer-progress') !== next) {
                        timerEl.style.setProperty('--timer-progress', next);
                    }
                }
            });
        }

        setStatus(status) {
            const map = {
                ACTIVE: { text: 'LIVE', state: 'live' },
                LOCKED: { text: 'LOCKED', state: 'locked' },
                RESOLVED: { text: 'PAID', state: 'resolved' },
                CANCELED: { text: 'REFUNDED', state: 'canceled' }
            };
            const info = map[status] || map.ACTIVE;
            this.statusText.textContent = info.text;
            this.statusPill.dataset.state = info.state;
        }

        showLiveAlert() {
            if (!this.liveAlert) return;
            // A prediction that is already locked or gone must not announce
            // itself; the timer only fires while the state still says ACTIVE.
            if (!this.prediction || this.prediction.status !== 'ACTIVE') return;
            this.liveAlert.classList.remove('is-out');
            void this.liveAlert.offsetWidth;
            this.liveAlert.classList.add('is-in');
            this.later(() => this.hideLiveAlert(), 2600);
        }

        hideLiveAlert() {
            if (!this.liveAlert) return;
            this.liveAlert.classList.remove('is-in');
            this.liveAlert.classList.add('is-out');
        }

        showStamp(label, kind, duration) {
            this.stampLayer.innerHTML = '';
            const stamp = document.createElement('div');
            stamp.className = `rh-stamp rh-stamp-${kind}`;
            stamp.textContent = label;
            this.stampLayer.appendChild(stamp);
            requestAnimationFrame(() => stamp.classList.add('is-active'));
            this.later(() => {
                stamp.classList.remove('is-active');
                stamp.classList.add('is-exiting');
                this.later(() => stamp.remove(), 340);
            }, duration || 3400);
        }

        renderResults(prediction) {
            const winners = [];
            const losers = [];
            prediction.outcomes.forEach(outcome => {
                const list = outcome.id === prediction.winning_outcome_id ? winners : losers;
                (outcome.top_predictors || []).forEach(predictor => {
                    list.push({
                        name: predictor.user_name || 'Viewer',
                        delta: Number(predictor.channel_points_won || predictor.channel_points_used || 0)
                    });
                });
            });

            let chipIndex = 0;
            const chip = (entry, win) => {
                const el = document.createElement('span');
                el.className = `rh-result-chip ${win ? 'is-win' : 'is-loss'}`;
                el.style.animationDelay = `${Math.min(chipIndex++ * 70, 560)}ms`;
                el.innerHTML = `
                    <span class="rh-result-icon">${win ? '\u25B2' : '\u25BC'}</span>
                    <span class="rh-result-name"></span>
                    <span class="rh-result-delta"></span>
                `;
                el.querySelector('.rh-result-name').textContent = entry.name;
                el.querySelector('.rh-result-delta').textContent = `${win ? '+' : '-'}${this.formatNumber(entry.delta)}`;
                return el;
            };

            const column = (title, items, win) => {
                const col = document.createElement('div');
                col.className = `rh-results-col ${win ? 'rh-winners-col' : 'rh-losers-col'}`;
                const heading = document.createElement('div');
                heading.className = 'rh-results-heading';
                heading.textContent = title;
                const list = document.createElement('div');
                list.className = 'rh-results-list';
                items.forEach(entry => list.appendChild(chip(entry, win)));
                col.append(heading, list);
                return col;
            };

            this.results.innerHTML = '';
            if (winners.length) this.results.appendChild(column('Top Winners', winners, true));
            if (losers.length) this.results.appendChild(column('Top Losers', losers, false));
            this.results.classList.toggle('hidden', !this.results.children.length);
        }

        spawnBetPopup(bet) {
            if (!this.config.enableBetPopups) return;
            if (!this.prediction || !this.isDisplayable(this.prediction)) return;
            const amount = Number(bet.amount) || 0;
            if (amount < (Number(this.config.minBetPopup) || 0)) return;

            // Per-viewer cooldown: one person spamming small bets cannot flood
            // the stack. 0 (the default) turns it off.
            const cooldown = Math.max(0, Number(this.config.popupCooldown) || 0) * 1000;
            const key = String(bet.userName || '').trim().toLowerCase();
            if (cooldown > 0 && key) {
                const now = Date.now();
                const last = this._popupLastByUser.get(key) || 0;
                if (now - last < cooldown) return;
                this._popupLastByUser.set(key, now);
                if (this._popupLastByUser.size > 400) {
                    for (const [k, t] of this._popupLastByUser) {
                        if (now - t > 600000) this._popupLastByUser.delete(k);
                    }
                }
            }

            this.popupQueue.push(bet);
            // Brief delay so the popup lands in sync with the bar's
            // sheen/points-bump from updateProgress(). The drain pace is the
            // popup rate dial (default 6/s, the pace this always had).
            if (!this.popupDrain) this.popupDrain = setTimeout(() => this.drainPopups(), Math.max(40, this.popupIntervalMs()));
        }

        popupIntervalMs() {
            const rate = clamp(Number(this.config.popupRate) || 6, 1, 10);
            return Math.round(1000 / rate);
        }

        drainPopups() {
            if (!this.popupQueue.length) {
                this.popupDrain = null;
                return;
            }
            this.renderPopup(this.popupQueue.shift());
            this.popupDrain = this.popupQueue.length
                ? setTimeout(() => this.drainPopups(), this.popupIntervalMs())
                : null;
        }

        renderPopup(bet) {
            const maxVisible = Math.max(1, Number(this.config.maxPopups) || 4);
            const target = CORNER_POSITIONS.has(this.config.popupPosition) ? this.cornerPopups : this.inlinePopups;

            while (this.activePopups.length >= maxVisible) {
                this.dismissPopup(this.activePopups.shift());
            }

            const outcomeIndex = this.prediction
                ? this.prediction.outcomes.findIndex(outcome => outcome.id === bet.outcomeId || outcome.title === bet.outcomeTitle)
                : 0;
            const outcome = (this.prediction && outcomeIndex >= 0) ? this.prediction.outcomes[outcomeIndex] : null;
            const outcomeColor = bet.outcomeColor || (outcome ? this.colorFor(outcome, outcomeIndex) : '#c08a2d');
            const userColor = bet.userColor || outcomeColor || '#c08a2d';

            const topPredictor = outcome && Array.isArray(outcome.top_predictors) ? outcome.top_predictors[0] : null;
            const isWhaleMoment = Boolean(
                topPredictor &&
                Number(bet.amount) >= 5000 &&
                String(topPredictor.user_name || '').toLowerCase() === String(bet.userName || '').toLowerCase()
            );

            const el = document.createElement('div');
            el.className = 'rh-bet-popup';
            if (isWhaleMoment) el.classList.add('is-whale');
            el.style.setProperty('--user-color', userColor);
            el.style.setProperty('--outcome-color', outcomeColor);

            const avatar = bet.avatarUrl
                ? `<img class="rh-bet-avatar" src="${this.escapeAttr(bet.avatarUrl)}" alt="">`
                : `<span class="rh-bet-avatar rh-bet-avatar-fallback">${this.escapeHtml((bet.userName || '?').charAt(0).toUpperCase())}</span>`;

            const prefix = bet.isAddition ? '+' : '';
            el.innerHTML = `
                <div class="rh-bet-avatar-ring">${avatar}</div>
                <div class="rh-bet-body">
                    <span class="rh-bet-user"></span>
                    <span class="rh-bet-action">bet</span>
                    <span class="rh-bet-amount">
                        <svg class="rh-cp-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2L4.5 9.5L12 22L19.5 9.5L12 2ZM12 5.4L16.3 9.7L12 17.5L7.7 9.7L12 5.4Z"/></svg>
                        <span>${this.escapeHtml(prefix + this.formatNumber(bet.amount))}</span>
                    </span>
                    <span class="rh-bet-on">on</span>
                    <span class="rh-bet-outcome"></span>
                </div>
            `;

            el.querySelector('.rh-bet-user').textContent = bet.userName || 'Viewer';
            el.querySelector('.rh-bet-outcome').textContent = bet.outcomeTitle || (outcome ? outcome.title : 'Option');

            target.appendChild(el);
            requestAnimationFrame(() => el.classList.add('is-in'));

            if (isWhaleMoment) {
                this.playSound('whale');
                this.later(() => {
                    const bar = this.barForOutcome(bet.outcomeId, outcomeIndex);
                    if (!bar) return;
                    // Whale surge: a ripple runs up the affected bar as its
                    // fill jumps, alongside the subtle sparkle burst.
                    this.flashClass(bar, 'is-whale-surge', 1250);
                    this.fireConfetti('win', 'subtle', bar.getBoundingClientRect(), outcomeColor);
                }, 180);
            }

            const entry = { el, timer: null };
            entry.timer = setTimeout(() => {
                const index = this.activePopups.indexOf(entry);
                if (index >= 0) this.activePopups.splice(index, 1);
                this.dismissPopup(entry);
            }, Math.max(1800, (Number(this.config.popupDuration) || 4.2) * 1000));

            this.activePopups.push(entry);
        }

        // Bars can be reordered by ranked layouts, so look a bar up by its
        // outcome id and only fall back to DOM position when it is missing.
        barForOutcome(outcomeId, fallbackIndex) {
            if (!this.bars) return null;
            if (outcomeId) {
                for (const el of this.bars.children) {
                    if (el.dataset && el.dataset.outcomeId === outcomeId) return el;
                }
            }
            return this.bars.children[fallbackIndex] || null;
        }

        dismissPopup(entry) {
            if (!entry || !entry.el) return;
            if (entry.timer) clearTimeout(entry.timer);
            entry.el.classList.remove('is-in');
            entry.el.classList.add('is-out');
            setTimeout(() => entry.el.remove(), 420);
        }

        colorFor(outcome, index) {
            const mode = this.config.colorMode;
            if (mode === 'predictor' && outcome.resolvedColor) return outcome.resolvedColor;
            if (mode === 'twitch') {
                if (outcome.color === 'BLUE') return '#38bdf8';
                if (outcome.color === 'PINK') return '#ec4899';
                return PALETTES.twitch[index % PALETTES.twitch.length];
            }
            const palette = PALETTES[mode] || PALETTES.cyber;
            return palette[index % palette.length];
        }

        formatNumber(value) {
            const number = Math.round(Number(value) || 0);
            if (this.config.numberFormat === 'compact') {
                if (number >= 1000000) return `${(number / 1000000).toFixed(number % 1000000 === 0 ? 0 : 1)}M`;
                if (number >= 1000) return `${(number / 1000).toFixed(number % 1000 === 0 ? 0 : 1)}K`;
            }
            return number.toLocaleString('en-US');
        }

        shade(hex, percent) {
            if (!hex || !hex.startsWith('#') || (hex.length !== 7 && hex.length !== 4)) {
                return hex || '#ec4899';
            }
            let value = hex.slice(1);
            if (value.length === 3) value = value.split('').map(ch => ch + ch).join('');
            const channels = [0, 2, 4].map(offset => {
                const part = parseInt(value.substring(offset, offset + 2), 16);
                return Math.max(0, Math.min(255, Math.round(part * (100 + percent) / 100)));
            });
            return `#${channels.map(part => part.toString(16).padStart(2, '0')).join('')}`;
        }

        escapeHtml(value) {
            return String(value)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;');
        }

        escapeAttr(value) {
            return this.escapeHtml(value).replace(/'/g, '&#39;');
        }
    }

    global.RateHiveOverlay = RateHiveOverlay;
})(window);

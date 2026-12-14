/* Overlay bootstrap: reads display settings and runs the local demo sandbox. */
(function () {
    'use strict';

    const urlParams = new URLSearchParams(window.location.search);
    const hash = window.location.hash && window.location.hash.length > 1
        ? new URLSearchParams(window.location.hash.slice(1))
        : new URLSearchParams();

    // A saved look can be addressed by name instead of by forty parameters.
    // The store lives in localStorage, so this only resolves in the profile
    // that saved it - the dashboard's own preview, or a dashboard opened
    // inside OBS's browser. OBS's Browser Source keeps a separate profile and
    // will not see it, which is why the dashboard's URL box stays the reliable
    // path. A name that does not resolve is reported rather than silently
    // rendering the defaults, because a wrong-looking overlay with no
    // explanation is the worst possible failure here.
    const presetName = urlParams.get('preset') || '';
    let presetBase = null;
    if (presetName) {
        try {
            const store = JSON.parse(localStorage.getItem('ratehive_presets_v1') || 'null');
            presetBase = store && store.presets ? store.presets[presetName] || null : null;
        } catch (error) {
            /* Storage unavailable (private window, blocked origin). */
        }
    }

    // One merged set, explicit URL parameters winning, so a single dial can be
    // overridden on top of a saved look without duplicating the whole config
    // into the query string. Everything below reads `params` as before.
    const params = (() => {
        const merged = new URLSearchParams(presetBase || {});
        urlParams.forEach((value, key) => merged.set(key, value));
        return merged;
    })();

    const bool = (key, fallback) => {
        if (!params.has(key)) return fallback;
        return params.get(key) !== 'false' && params.get(key) !== '0';
    };

    const num = (key, fallback, min, max) => {
        if (!params.has(key)) return fallback;
        const value = parseFloat(params.get(key));
        if (!Number.isFinite(value)) return fallback;
        if (min !== undefined && value < min) return min;
        if (max !== undefined && value > max) return max;
        return value;
    };

    const config = {
        accessToken: params.get('access_token') || hash.get('access_token') || '',
        previewMode: bool('preview', false),

        includeTwoOptions: bool('include_two_options', false),
        showTitle: bool('show_title', true),
        layoutMode: params.get('layout_mode') || 'edge',
        optionLines: params.get('option_lines') || 'two-line',
        position: params.get('position') || 'top-left',
        overlayWidth: num('overlay_width', 1080, 480, 1880),
        scale: num('scale', 1.0, 0.5, 1.8),
        barHeight: num('bar_height', 50, 32, 84),
        barGap: num('bar_gap', 10, 2, 28),

        fontFamily: params.get('font_family') || 'Outfit',
        fontSize: num('font_size', 18, 12, 34),
        textStyle: params.get('text_style') || 'shadow',
        cornerRadius: num('corner_radius', 14, 0, 36),
        cornerStyle: params.get('corner_style') || 'signature',
        barOpacity: num('bar_opacity', 0.94, 0.35, 1.0),
        glassBlur: num('glass_blur', 8, 0, 28),
        glowIntensity: num('glow_intensity', 1.0, 0, 2.0),
        colorMode: params.get('color_mode') || 'predictor',

        showPercentages: bool('show_percentages', true),
        showVoterCount: bool('show_voters', true),
        numberFormat: params.get('number_format') || 'full',
        showTimer: bool('show_timer', true),

        enableBetPopups: bool('enable_popups', true),
        popupStyle: params.get('popup_style') || 'glass',
        popupPosition: params.get('popup_position') || 'below',
        popupDuration: num('popup_duration', 4.2, 1.8, 9.0),
        maxPopups: Math.round(num('max_popups', 4, 1, 8)),
        minBetPopup: num('min_bet_popup', 0, 0, 1000000),
        popupAvatars: bool('show_popup_avatars', true),
        popupCooldown: num('popup_cooldown', 0, 0, 60),
        popupRate: num('popup_rate', 6, 1, 10),
        timerFormat: params.get('timer_format') || 'clock',
        timerRing: bool('timer_ring', false),
        timerClosingNote: bool('timer_closing_note', false),

        confettiMode: params.get('confetti_mode') || 'both',
        confettiIntensity: params.get('confetti_intensity') || 'balanced',
        showResultsShowcase: bool('show_results', true),
        resultsHoldSeconds: num('results_hold', 40, 8, 120),
        soundVolume: num('sound_volume', 0.7, 0, 1.0),
        soundStart: params.get('sound_start') || 'sample',
        soundLocked: params.get('sound_locked') || 'synth',
        soundPaid: params.get('sound_paid') || 'synth',
        soundRefunded: params.get('sound_refunded') || 'synth',
        soundWhale: params.get('sound_whale') || 'synth',
        soundLevel: num('sound_level', 1, 0, 2),
        glassMaterial: params.get('glass_material') || 'smoked',
        glassTint: num('glass_tint', 0, -1, 1),
        rimBrightness: num('rim_brightness', 1, 0.4, 1.6),
        enableLightPulses: bool('enable_light_pulses', true),
        enableTransitions: bool('enable_transitions', true),
        transitionStyle: params.get('transition_style') || 'slide-up',
        enableLiquid: bool('enable_liquid', true),
        springIntensity: params.get('spring_intensity') || 'balanced',
        motionTempo: num('motion_tempo', 1, 0.6, 1.6),
        designPreset: params.get('design_preset') || 'ratehive',
        compactMode: bool('compact_mode', false),
        // The dashboard slider is 0-100 (it reads as a percentage in the UI),
        // the engine wants 0-1. Convert at the boundary rather than letting a
        // clamp silently pin every non-zero value to full frost.
        backdropFrost: num('backdrop_frost', 0, 0, 100) / 100,
        enableLiveAlert: bool('enable_live_alert', true),
        bgMode: params.get('bg_mode') || (params.get('show_bg') === 'true' ? 'gameplay' : params.get('show_bg') === 'false' ? 'transparent' : 'gameplay'),
        showPreviewBg: bool('show_bg', false),

        // Optional WebGL layer. Off by default: the CSS/SVG path is the
        // baseline. 'auto' probes the renderer and stays on CSS under a
        // software rasteriser; 'lite' (fluid + post) and 'full' (+ 3D
        // confetti + 3D crown) are explicit overrides. The four switches trim
        // what an active mode is allowed to draw.
        glEffects: params.get('gl_effects') || 'off',
        glFluid: bool('gl_fluid', true),
        glPost: bool('gl_post', true),
        glConfetti: bool('gl_confetti', true),
        glObjects: bool('gl_objects', true),
        glStrength: num('gl_strength', 1, 0, 1.5)
    };

    const effects = new window.CelebrationCanvas(document.getElementById('confetti-canvas'));
    const glEffects = window.RateHiveGL ? new window.RateHiveGL(document.getElementById('rh-root')) : null;
    const engine = new window.RateHiveOverlay(document.getElementById('rh-root'), effects, config, glEffects);
    window.rateHiveOverlay = engine;
    window.celebrationCanvas = effects;
    window.rateHiveGL = glEffects;

    if (typeof engine.showStatusNotice !== 'function') {
        engine.showStatusNotice = function (text) {
            let el = document.getElementById('status-notice');
            if (!text) {
                if (el) el.remove();
                return;
            }
            if (!el) {
                el = document.createElement('div');
                el.id = 'status-notice';
                document.body.appendChild(el);
            }
            el.textContent = text;
            requestAnimationFrame(() => el.classList.add('visible'));
        };
    }

    if (config.previewMode) {
        startSandbox(engine);
    } else if (config.accessToken && window.TwitchPredictionsBridge) {
        const bridge = new window.TwitchPredictionsBridge(engine, config);
        window.predictionsBridge = bridge;
        bridge.start();
    } else {
        const notice = document.createElement('div');
        notice.id = 'status-notice';
        notice.textContent = 'Open the dashboard and generate an overlay URL to go live.';
        document.body.appendChild(notice);
        requestAnimationFrame(() => notice.classList.add('visible'));
    }

    if (presetName && !presetBase) {
        engine.showStatusNotice('Saved look "' + presetName + '" is not in this browser.');
    }

    function startSandbox(overlay) {
        const DEMO_BETTORS = [
            { userName: 'StreamSage', userColor: '#ec008c' },
            { userName: 'NeonSpark', userColor: '#00f0ff' },
            { userName: 'CosmicCat', userColor: '#a855f7' },
            { userName: 'PixelWizard', userColor: '#10b981' },
            { userName: 'VelvetFox', userColor: '#f97316' },
            { userName: 'StarlightGG', userColor: '#38bdf8' },
            { userName: 'LunaWave', userColor: '#f43f5e' },
            { userName: 'TurboKnight', userColor: '#facc15' }
        ];

        let demoPredictions = null;

        function makeSample(count) {
            const two = count === 2;
            const outcomes = two
                ? [
                    { id: 'o-0', title: 'BELIEVERS', color: 'BLUE', channel_points: 18500, users: 14, resolvedColor: '#00f0ff', top_predictors: [{ user_id: 'u1', user_name: 'NeonSpark', channel_points_used: 9500 }] },
                    { id: 'o-1', title: 'DOUBTERS', color: 'PINK', channel_points: 14200, users: 11, resolvedColor: '#ec008c', top_predictors: [{ user_id: 'u2', user_name: 'StreamSage', channel_points_used: 8000 }] }
                ]
                : [
                    { id: 'o-0', title: '1st Place Clutch', color: 'BLUE', channel_points: 24500, users: 12, resolvedColor: '#ec008c', top_predictors: [{ user_id: 'u1', user_name: 'StreamSage', channel_points_used: 12000 }] },
                    { id: 'o-1', title: 'Top 5 Finish', color: 'PINK', channel_points: 16800, users: 18, resolvedColor: '#00f0ff', top_predictors: [{ user_id: 'u2', user_name: 'NeonSpark', channel_points_used: 6500 }] },
                    { id: 'o-2', title: 'Hilarious Throw', color: 'BLUE', channel_points: 9400, users: 9, resolvedColor: '#a855f7', top_predictors: [{ user_id: 'u3', user_name: 'CosmicCat', channel_points_used: 4800 }] },
                    { id: 'o-3', title: 'Instant Respawn', color: 'PINK', channel_points: 4100, users: 5, resolvedColor: '#10b981', top_predictors: [{ user_id: 'u4', user_name: 'PixelWizard', channel_points_used: 2500 }] }
                ];

            return {
                id: `demo-${Date.now()}`,
                title: two ? 'Will the streamer beat the boss first try?' : 'How does this chaotic run end?',
                status: 'ACTIVE',
                durationSeconds: 120,
                outcomes
            };
        }

        function placeBet(whale) {
            if (!demoPredictions || demoPredictions.status !== 'ACTIVE') {
                demoPredictions = makeSample(4);
                overlay.startPrediction(demoPredictions, { silent: true });
            }

            const index = Math.floor(Math.random() * demoPredictions.outcomes.length);
            const outcome = demoPredictions.outcomes[index];
            const bettor = DEMO_BETTORS[Math.floor(Math.random() * DEMO_BETTORS.length)];
            const amount = whale
                ? 15000 + Math.floor(Math.random() * 35000)
                : 500 + Math.floor(Math.random() * 4500);

            outcome.channel_points += amount;
            outcome.users += 1;

            const top = outcome.top_predictors[0];
            if (!top || amount >= top.channel_points_used) {
                outcome.top_predictors.unshift({
                    user_id: `demo-${bettor.userName}`,
                    user_name: bettor.userName,
                    channel_points_used: amount
                });
                outcome.top_predictors = outcome.top_predictors.slice(0, 5);
                outcome.resolvedColor = bettor.userColor;
            }

            overlay.updateProgress(demoPredictions);
            overlay.spawnBetPopup({
                userName: bettor.userName,
                userColor: bettor.userColor,
                avatarUrl: '',
                amount,
                isAddition: false,
                outcomeId: outcome.id,
                outcomeTitle: outcome.title
            });
        }

        demoPredictions = makeSample(4);
        overlay.startPrediction(demoPredictions, { silent: true });

        setTimeout(() => placeBet(false), 900);
        setInterval(() => {
            if (demoPredictions && demoPredictions.status === 'ACTIVE') placeBet(false);
        }, 4200);

        window.addEventListener('message', event => {
            if (event.origin !== window.location.origin) return;
            if (!event.data || typeof event.data !== 'object') return;
            const type = event.data.type;

            if (type === 'rh_config') {
                overlay.updateConfig(event.data.config);
                return;
            }
            if (type !== 'rh_action') return;

            const action = event.data.action;
            if (action === 'start_multi') {
                demoPredictions = makeSample(4);
                overlay.startPrediction(demoPredictions);
            } else if (action === 'start_two') {
                demoPredictions = makeSample(2);
                // Force-display for this test button regardless of the
                // include-two-options setting, so the button always works.
                overlay.startPrediction(demoPredictions, { force: true });
            } else if (action === 'bet') {
                placeBet(false);
            } else if (action === 'whale') {
                placeBet(true);
            } else if (action === 'lock') {
                if (demoPredictions) {
                    demoPredictions.status = 'LOCKED';
                    overlay.lockPrediction(demoPredictions);
                }
            } else if (action === 'win') {
                if (!demoPredictions) demoPredictions = makeSample(4);
                const winner = demoPredictions.outcomes[0];
                demoPredictions.status = 'RESOLVED';
                demoPredictions.winning_outcome_id = winner.id;
                winner.top_predictors = [
                    { user_name: 'StreamSage', channel_points_used: 12000, channel_points_won: 31400 },
                    { user_name: 'StarlightGG', channel_points_used: 6200, channel_points_won: 16200 },
                    { user_name: 'LunaWave', channel_points_used: 3100, channel_points_won: 8100 }
                ];
                overlay.endPrediction(demoPredictions);
            } else if (action === 'refund') {
                if (!demoPredictions) demoPredictions = makeSample(4);
                demoPredictions.status = 'CANCELED';
                overlay.endPrediction(demoPredictions);
            } else if (action === 'clear') {
                demoPredictions = null;
                overlay.clearAll();
            }
        });
    }
})();

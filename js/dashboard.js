/* Dashboard behaviour: settings, local preview sync and OBS URL builder. */
(function () {
    'use strict';

    const STORAGE_KEY = 'ratehive_settings_v1';
    // Named looks: { active, presets: { name: { fieldId: value } } }. Kept
    // apart from the working copy above so "unsaved changes" is a real state
    // rather than something inferred from a single blob.
    const PRESETS_KEY = 'ratehive_presets_v1';
    // The OAuth token lives for the tab, not the browser: it survives a reload
    // but not closing the tab, and it is kept out of the address bar, which is
    // the most-screenshotted thing on a streamer's desktop.
    const TOKEN_KEY = 'ratehive_token_v1';
    const CLIENT_ID_KEY = 'ratehive_twitch_client_id';
    const DEMO_TOKEN = 'demo-preview-token';
    // Public Twitch application Client ID (not a secret). A ?client_id= URL
    // param or a saved localStorage value overrides this default.
    // Keep in sync with DEFAULT_CLIENT_ID in js/twitch.js.
    const DEFAULT_CLIENT_ID = 'im40nfup99isxrfastl436fnuhqu6x';

    function resolveClientId() {
        const params = new URLSearchParams(window.location.search);
        const fromUrl = (params.get('client_id') || '').trim();
        if (fromUrl) {
            try { localStorage.setItem(CLIENT_ID_KEY, fromUrl); } catch (_) { /* ignore */ }
            return fromUrl;
        }
        try {
            const saved = (localStorage.getItem(CLIENT_ID_KEY) || '').trim();
            if (saved) return saved;
        } catch (_) { /* ignore */ }
        return DEFAULT_CLIENT_ID;
    }

    const CLIENT_ID = resolveClientId();
    const REDIRECT_URI = window.location.origin + window.location.pathname;
    // Read-only: the overlay only reads predictions (Helix GET + EventSub),
    // it never creates/manages them, so the manage scope is not requested.
    const SCOPES = 'channel:read:predictions';

    let accessToken = '';

    const DEFAULTS = {
        include_two_options: 'false',
        show_title: 'true',
        show_timer: 'true',
        timer_format: 'clock',
        timer_ring: 'false',
        timer_closing_note: 'false',
        show_percentages: 'true',
        show_voters: 'true',
        number_format: 'full',

        layout_mode: 'edge',
        option_lines: 'two-line',
        position: 'top-left',
        overlay_width: '1080',
        scale: '1.0',
        bar_height: '50',
        bar_gap: '10',

        font_family: 'Outfit',
        font_size: '18',
        text_style: 'shadow',
        corner_style: 'signature',
        corner_radius: '14',
        color_mode: 'predictor',
        bar_opacity: '0.94',
        glass_blur: '8',
        glow_intensity: '1.0',

        enable_popups: 'true',
        popup_style: 'glass',
        popup_position: 'below',
        popup_duration: '4.2',
        max_popups: '4',
        min_bet_popup: '0',
        show_popup_avatars: 'true',
        popup_cooldown: '0',
        popup_rate: '6',

        glass_material: 'smoked',
        glass_tint: '0',
        rim_brightness: '1',
        enable_light_pulses: 'true',
        enable_transitions: 'true',
        transition_style: 'slide-up',
        enable_liquid: 'true',
        spring_intensity: 'balanced',
        motion_tempo: '1',
        design_preset: 'ratehive',
        compact_mode: 'false',
        backdrop_frost: '0',
        enable_live_alert: 'true',

        confetti_mode: 'both',
        confetti_intensity: 'balanced',
        show_results: 'true',
        results_hold: '40',
        sound_volume: '0.7',
        sound_start: 'sample',
        sound_locked: 'synth',
        sound_paid: 'synth',
        sound_refunded: 'synth',
        sound_whale: 'synth',
        sound_level: '1',
        show_bg: 'gameplay',

        gl_effects: 'off',
        gl_fluid: 'true',
        gl_post: 'true',
        gl_confetti: 'true',
        gl_objects: 'true',
        gl_strength: '1'
    };

    document.addEventListener('DOMContentLoaded', () => {
        const loginButton = document.getElementById('twitch-login-btn');
        const loginPanel = document.getElementById('login-panel');
        const dashboardPanel = document.getElementById('dashboard-panel');
        const copyButton = document.getElementById('copy-btn');
        const resetButton = document.getElementById('reset-btn');
        const obsInput = document.getElementById('obs-url');
        const obsHeading = document.getElementById('obs-heading');
        const obsHint = document.getElementById('obs-hint');
        const tokenNote = document.getElementById('token-note');
        const presetSelect = document.getElementById('preset-select');
        const presetState = document.getElementById('preset-state');
        const presetSave = document.getElementById('preset-save');
        const presetSaveAs = document.getElementById('preset-saveas');
        const presetDelete = document.getElementById('preset-delete');
        const presetExport = document.getElementById('preset-export');
        const presetImport = document.getElementById('preset-import');
        const presetImportFile = document.getElementById('preset-import-file');
        const urlImportInput = document.getElementById('url-import-input');
        const urlImportBtn = document.getElementById('url-import-btn');
        const urlImportStatus = document.getElementById('url-import-status');
        const dashboardFrame = document.getElementById('dash-preview-frame');
        const loginFrame = document.getElementById('login-preview-frame');

        restoreSettings();
        updateReadouts();

        function showDashboard() {
            loginPanel.classList.add('hidden');
            dashboardPanel.classList.remove('hidden');

            if (dashboardFrame) {
                dashboardFrame.src = 'overlay.html?preview=true&bg_mode=gameplay&show_bg=true';
                // Not {once}: the probe ignores about:blank and re-runs on every
                // real navigation, so a reload cannot leave a stale verdict.
                dashboardFrame.addEventListener('load', probeEngines);
                dashboardFrame.addEventListener('load', () => syncDashboard(), { once: true });
            }

            const nameEl = document.getElementById('user-name');
            if (nameEl) nameEl.textContent = 'Demo Channel';

            if (accessToken && accessToken !== DEMO_TOKEN && CLIENT_ID) {
                fetch('https://api.twitch.tv/helix/users', {
                    headers: {
                        'Client-ID': CLIENT_ID,
                        'Authorization': `Bearer ${accessToken}`
                    }
                })
                    .then(r => {
                        if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
                        return r.json();
                    })
                    .then(data => {
                        const user = data && data.data && data.data[0];
                        if (user && nameEl) nameEl.textContent = user.display_name || user.login || 'Connected Channel';
                    })
                    .catch(err => {
                        if (err && (err.status === 401 || err.status === 403)) {
                            // Token expired/revoked: fall back to the login panel
                            // instead of masquerading as a demo session.
                            accessToken = '';
                            try { sessionStorage.removeItem(TOKEN_KEY); } catch (error) { /* ignore */ }
                            dashboardPanel.classList.add('hidden');
                            loginPanel.classList.remove('hidden');
                            window.scrollTo(0, 0);
                        }
                        /* other failures (e.g. offline): keep demo label */
                    });
            }

            generateUrl();
            window.scrollTo(0, 0);
        }

        if (CLIENT_ID) {
            loginButton.href = `https://id.twitch.tv/oauth2/authorize?client_id=${encodeURIComponent(CLIENT_ID)}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&response_type=token&scope=${encodeURIComponent(SCOPES)}`;
        } else {
            loginButton.addEventListener('click', event => {
                event.preventDefault();
                if (!accessToken) accessToken = DEMO_TOKEN;
                showDashboard();
            });
        }

        // Token intake. A fresh OAuth round-trip arrives in the fragment;
        // a reload falls back to the tab's session so you do not have to
        // reconnect mid-stream. Either way the token is then scrubbed out of
        // the address bar - it is a full streamer-scope credential and the
        // address bar is the easiest thing to leak in a screenshot.
        (function intakeToken() {
            let fromHash = '';
            if (window.location.hash && window.location.hash.length > 1) {
                fromHash = new URLSearchParams(window.location.hash.slice(1)).get('access_token') || '';
            }
            let token = fromHash;
            if (!token) {
                try { token = sessionStorage.getItem(TOKEN_KEY) || ''; } catch (error) { /* ignore */ }
            }
            if (!token) return;
            accessToken = token;
            try { sessionStorage.setItem(TOKEN_KEY, token); } catch (error) { /* ignore */ }
            if (fromHash) {
                try {
                    window.history.replaceState(null, '', window.location.pathname + window.location.search);
                } catch (error) { /* ignore */ }
            }
            showDashboard();
        })();

        // A preset is a starting point, not a lock. It seeds the controls and
        // then gets out of the way - every value below stays editable, and
        // nothing is read back from the preset once chosen.
        const DESIGN_PRESETS = {
            ratehive: {
                enable_liquid: 'true',
                enable_light_pulses: 'true',
                rim_brightness: '1',
                glass_tint: '0',
                glass_material: 'smoked',
                enable_transitions: 'true',
                transition_style: 'slide-up',
                motion_tempo: '1',
                spring_intensity: 'balanced'
            },
            // The original: no panel, per-capsule glass, width-proportional
            // capsules. Its material is flat, so the liquid and the light
            // pulses are off - the haze layer is hidden by the preset sheet.
            classic: {
                enable_liquid: 'false',
                enable_light_pulses: 'false',
                rim_brightness: '1',
                glass_tint: '0',
                glass_material: 'smoked',
                enable_transitions: 'true',
                transition_style: 'classic-rise',
                motion_tempo: '1',
                spring_intensity: 'balanced'
            }
        };

        function applyDesignPreset(name) {
            const preset = DESIGN_PRESETS[name];
            if (!preset) return;
            Object.entries(preset).forEach(([id, val]) => {
                const el = document.getElementById(id);
                if (!el) return;
                if (el.type === 'checkbox') el.checked = val === 'true';
                else el.value = val;
            });
        }

        document.querySelectorAll('#settings-form input, #settings-form select').forEach(input => {
            const onChange = () => {
                // Seed the dependent dials before anything reads them, so the
                // readouts, the saved state and the preview all agree.
                if (input.id === 'design_preset') applyDesignPreset(input.value);
                updateReadouts();
                saveSettings();
                markPresetDirty();
                syncDashboard();
                generateUrl();
            };
            input.addEventListener('input', onChange);
            input.addEventListener('change', onChange);
        });

        if (resetButton) {
            resetButton.addEventListener('click', () => {
                Object.entries(DEFAULTS).forEach(([id, value]) => {
                    const el = document.getElementById(id);
                    if (!el) return;
                    if (el.type === 'checkbox') el.checked = value === 'true';
                    else el.value = value;
                });
                updateReadouts();
                saveSettings();
                markPresetDirty();
                syncDashboard();
                generateUrl();
            });
        }

        /* ---- Saved looks: wiring ---------------------------------------- */
        (function wirePresets() {
            renderPresetOptions(readPresets());
            markPresetDirty();
            if (!presetSelect) return;

            presetSelect.addEventListener('change', () => {
                const name = presetSelect.value;
                if (!name) {
                    // Choosing "unsaved" detaches the name but leaves the
                    // controls alone: you are still editing the same look, it
                    // is just no longer tied to one.
                    const detached = readPresets();
                    detached.active = '';
                    writePresets(detached);
                    setPresetState('Unsaved look', false);
                    return;
                }
                loadPreset(name);
            });

            if (presetSave) presetSave.addEventListener('click', saveActivePreset);
            if (presetSaveAs) presetSaveAs.addEventListener('click', savePresetAs);
            if (presetDelete) presetDelete.addEventListener('click', deleteActivePreset);
            if (presetExport) presetExport.addEventListener('click', exportLooks);
            if (presetImport && presetImportFile) {
                presetImport.addEventListener('click', () => presetImportFile.click());
                presetImportFile.addEventListener('change', importLooksFile);
            }
        })();

        /* ---- Audition cues ------------------------------------------------
           The dashboard runs the same js/audio.js cue engine as the overlay,
           so a Test button plays exactly what OBS will play with the current
           selects. The click is the user gesture browsers require before
           audio may start, which is why auditioning belongs here and not as
           an automatic preview. */
        let cueAudio = null;
        document.querySelectorAll('.cue-test').forEach(button => {
            button.addEventListener('click', () => {
                const kind = button.getAttribute('data-cue');
                if (!kind || !window.RateHiveAudio) return;
                if (!cueAudio) cueAudio = new window.RateHiveAudio();
                cueAudio.setConfig({
                    volume: parseFloat(value('sound_volume')) || 0,
                    sampleLevel: parseFloat(value('sound_level')) || 1,
                    modes: {
                        start: value('sound_start'),
                        locked: value('sound_locked'),
                        paid: value('sound_paid'),
                        refunded: value('sound_refunded'),
                        whale: value('sound_whale')
                    }
                });
                cueAudio.play(kind);
                const original = button.textContent;
                button.textContent = '\u266A Playing';
                setTimeout(() => { button.textContent = original; }, 900);
            });
        });

        /* ---- Import settings from an overlay URL --------------------------
           The reverse of the URL builder. The overlay merges a saved look
           with explicit URL params (params win), so the import mirrors that:
           a ?preset=Name that resolves here is loaded first, then every
           control whose id appears in the query or fragment is applied on
           top. Transport keys (preview, client_id, access_token) are not
           dials and are ignored. */
        function importSettingsFromUrl(raw) {
            const text = String(raw || '').trim();
            if (!text) return { ok: false, reason: 'Paste an overlay URL first.' };
            let url;
            try {
                url = new URL(text, window.location.href);
            } catch (error) {
                return { ok: false, reason: 'That does not look like a URL.' };
            }
            const params = new URLSearchParams(url.search);
            if (url.hash && url.hash.length > 1) {
                const hashParams = new URLSearchParams(url.hash.slice(1));
                hashParams.forEach((val, key) => { if (!params.has(key)) params.set(key, val); });
            }

            const store = readPresets();
            const presetName = params.get('preset') || '';
            let presetApplied = '';
            if (presetName && store.presets[presetName]) {
                applyValues(DEFAULTS);
                applyValues(store.presets[presetName]);
                store.active = presetName;
                writePresets(store);
                renderPresetOptions(store);
                presetApplied = presetName;
            }

            const data = {};
            let matched = 0;
            document.querySelectorAll('#settings-form input, #settings-form select').forEach(el => {
                if (!el.id || !params.has(el.id)) return;
                const val = params.get(el.id);
                if (el.type === 'checkbox') {
                    data[el.id] = (val === 'true' || val === '1' || val === 'on') ? 'true' : 'false';
                    matched += 1;
                } else if (el.tagName === 'SELECT') {
                    // Only accept a value the select actually offers, so a
                    // typo in a hand-edited URL cannot blank a control.
                    if (Array.from(el.options).some(opt => opt.value === val)) {
                        data[el.id] = val;
                        matched += 1;
                    }
                } else {
                    data[el.id] = val;
                    matched += 1;
                }
            });
            if (!matched && !presetApplied) {
                return { ok: false, reason: 'No RateHive settings found in that URL.' };
            }
            applyValues(data);
            updateReadouts();
            saveSettings();
            markPresetDirty();
            syncDashboard();
            generateUrl();
            return {
                ok: true,
                reason: (presetApplied ? 'Look "' + presetApplied + '" loaded; ' : '')
                    + (matched ? matched + ' setting' + (matched === 1 ? '' : 's') + ' loaded from the URL.' : 'no URL overrides.')
            };
        }

        if (urlImportBtn && urlImportInput) {
            const runImport = () => {
                const result = importSettingsFromUrl(urlImportInput.value);
                if (urlImportStatus) {
                    urlImportStatus.textContent = result.reason;
                    urlImportStatus.classList.toggle('is-error', !result.ok);
                }
            };
            urlImportBtn.addEventListener('click', runImport);
            urlImportInput.addEventListener('keydown', event => {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    runImport();
                }
            });
        }

        copyButton.addEventListener('click', async () => {
            const text = obsInput.value;
            try {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    await navigator.clipboard.writeText(text);
                } else {
                    obsInput.select();
                    document.execCommand('copy');
                }
            } catch (error) {
                obsInput.select();
                document.execCommand('copy');
            }
            const original = copyButton.textContent;
            copyButton.textContent = 'Copied!';
            setTimeout(() => { copyButton.textContent = original; }, 2000);
        });

        document.querySelectorAll('.test-toolbar').forEach(toolbar => {
            const targetId = toolbar.getAttribute('data-target');
            toolbar.addEventListener('click', event => {
                const button = event.target.closest('button[data-action]');
                if (!button) return;
                const frame = document.getElementById(targetId);
                if (!frame || !frame.contentWindow) return;
                frame.contentWindow.postMessage({ type: 'rh_action', action: button.getAttribute('data-action') }, window.location.origin);
            });
        });

        // Pointer-following specular for dashboard panels only (rAF-throttled).
        // Deliberately NOT in the overlay engine — OBS gets no pointer logic.
        let specRaf = 0;
        document.addEventListener('pointermove', event => {
            if (specRaf) return;
            const x = event.clientX;
            const y = event.clientY;
            const target = event.target;
            specRaf = requestAnimationFrame(() => {
                specRaf = 0;
                const el = target && target.closest ? target.closest('.glass-panel, .preview-card, .setting-group') : null;
                if (!el) return;
                const rect = el.getBoundingClientRect();
                if (!rect.width || !rect.height) return;
                el.style.setProperty('--px', `${((x - rect.left) / rect.width) * 100}%`);
                el.style.setProperty('--py', `${((y - rect.top) / rect.height) * 100}%`);
            });
        });

        if (loginFrame) {
            loginFrame.addEventListener('load', () => {
                if (!loginFrame.contentWindow) return;
                loginFrame.contentWindow.postMessage({
                    type: 'rh_config',
                    config: Object.assign(readConfig(), { showPreviewBg: true, showBgMode: 'gameplay', bgMode: 'gameplay' })
                }, window.location.origin);
            });
        }

        function value(id) {
            const el = document.getElementById(id);
            return el ? el.value : DEFAULTS[id];
        }

        function checked(id, fallback) {
            const el = document.getElementById(id);
            return el ? el.checked : fallback;
        }

        function readConfig() {
            return {
                includeTwoOptions: value('include_two_options') === 'true',
                showTitle: value('show_title') === 'true',
                showTimer: value('show_timer') === 'true',
                timerFormat: value('timer_format'),
                timerRing: checked('timer_ring', false),
                timerClosingNote: checked('timer_closing_note', false),
                showPercentages: value('show_percentages') === 'true',
                showVoterCount: value('show_voters') === 'true',
                numberFormat: value('number_format'),

                layoutMode: value('layout_mode'),
                optionLines: value('option_lines'),
                position: value('position'),
                overlayWidth: parseInt(value('overlay_width'), 10) || 1080,
                scale: parseFloat(value('scale')) || 1.0,
                barHeight: parseInt(value('bar_height'), 10) || 50,
                barGap: parseInt(value('bar_gap'), 10) || 10,

                fontFamily: value('font_family'),
                fontSize: parseInt(value('font_size'), 10) || 18,
                textStyle: value('text_style'),
                cornerStyle: value('corner_style'),
                cornerRadius: parseInt(value('corner_radius'), 10) || 14,
                colorMode: value('color_mode'),
                barOpacity: parseFloat(value('bar_opacity')) || 0.94,
                glassBlur: parseInt(value('glass_blur'), 10) || 8,
                glowIntensity: parseFloat(value('glow_intensity')) || 1.0,

                enableBetPopups: value('enable_popups') === 'true',
                popupStyle: value('popup_style'),
                popupPosition: value('popup_position'),
                popupDuration: parseFloat(value('popup_duration')) || 4.2,
                maxPopups: parseInt(value('max_popups'), 10) || 4,
                minBetPopup: parseInt(value('min_bet_popup'), 10) || 0,
                popupAvatars: checked('show_popup_avatars', true),
                popupCooldown: parseFloat(value('popup_cooldown')) || 0,
                popupRate: parseFloat(value('popup_rate')) || 6,

                confettiMode: value('confetti_mode'),
                confettiIntensity: value('confetti_intensity'),
                showResultsShowcase: value('show_results') === 'true',
                resultsHoldSeconds: parseInt(value('results_hold'), 10) || 40,
                soundVolume: parseFloat(value('sound_volume')) || 0,
                soundStart: value('sound_start'),
                soundLocked: value('sound_locked'),
                soundPaid: value('sound_paid'),
                soundRefunded: value('sound_refunded'),
                soundWhale: value('sound_whale'),
                soundLevel: parseFloat(value('sound_level')) || 1,
                glassMaterial: value('glass_material'),
                glassTint: parseFloat(value('glass_tint')) || 0,
                rimBrightness: parseFloat(value('rim_brightness')) || 1,
                enableLightPulses: (() => { const t = document.getElementById('enable_light_pulses'); return t ? t.checked : DEFAULTS.enable_light_pulses === 'true'; })(),
                enableTransitions: (() => { const t = document.getElementById('enable_transitions'); return t ? t.checked : DEFAULTS.enable_transitions === 'true'; })(),
                transitionStyle: value('transition_style'),
                enableLiquid: (() => { const t = document.getElementById('enable_liquid'); return t ? t.checked : DEFAULTS.enable_liquid === 'true'; })(),
                springIntensity: value('spring_intensity'),
                motionTempo: parseFloat(value('motion_tempo')) || 1,
                designPreset: value('design_preset'),
                compactMode: (() => { const t = document.getElementById('compact_mode'); return t ? t.checked : false; })(),
                backdropFrost: (parseFloat(value('backdrop_frost')) || 0) / 100,
                enableLiveAlert: (() => { const t = document.getElementById('enable_live_alert'); return t ? t.checked : true; })(),
                showBgMode: value('show_bg'),
                bgMode: value('show_bg'),
                showPreviewBg: value('show_bg') !== 'false',

                glEffects: value('gl_effects'),
                glFluid: checked('gl_fluid', true),
                glPost: checked('gl_post', true),
                glConfetti: checked('gl_confetti', true),
                glObjects: checked('gl_objects', true),
                glStrength: parseFloat(value('gl_strength')) || 1
            };
        }

        // The preview frame owns the real WebGL contexts, so the only honest
        // status readout is the one read back from it. Called after every
        // config push (debounced by the caller) and on frame load.
        function updateGlStatus() {
            const el = document.getElementById('gl_status');
            if (!el) return;
            try {
                const win = dashboardFrame && dashboardFrame.contentWindow;
                const gl = win && win.RateHiveGL ? win.rateHiveGL : null;
                if (!gl || !gl.state) {
                    el.textContent = 'Waiting for preview\u2026';
                    return;
                }
                const st = gl.state;
                const names = {
                    off: 'Off \u2014 CSS / SVG path',
                    lite: 'Lite \u2014 fluid + post',
                    full: 'Full \u2014 fluid, post, 3D confetti, 3D crown',
                    fallback: 'Fallback \u2014 no hardware GPU, CSS path kept',
                    reduced: 'Paused \u2014 reduced motion, CSS path kept',
                    lost: 'Context lost \u2014 CSS path restored'
                };
                const head = names[st.mode] || st.mode;
                const renderer = st.renderer ? ' \u00b7 ' + st.renderer : '';
                const err = st.error ? ' \u00b7 ' + st.error : '';
                el.textContent = head + renderer + err;
            } catch (error) {
                el.textContent = 'Preview not inspectable';
            }
        }

        function syncDashboard() {
            if (!dashboardFrame || !dashboardFrame.contentWindow) return;
            dashboardFrame.contentWindow.postMessage({ type: 'rh_config', config: readConfig() }, window.location.origin);
            setTimeout(updateGlStatus, 160);
        }

        // Engine Status is a readout, not decoration: it inspects the preview
        // frame for each engine's assets, so a half-copied deploy shows up here
        // instead of as a silently flat-looking overlay mid-stream. If the
        // frame cannot be inspected (file:// makes it opaque) the rows keep
        // their optimistic default rather than crying wolf.
        function probeEngines() {
            const panel = document.getElementById('engine_status');
            const badge = document.getElementById('engine_status_badge');
            const rows = Array.prototype.slice.call(document.querySelectorAll('.engine-status-row'));
            if (!rows.length) return;

            let win = null;
            let doc = null;
            try {
                win = dashboardFrame && dashboardFrame.contentWindow;
                doc = win && win.document;
                // about:blank has a document but no overlay in it yet.
                if (doc && !doc.querySelector('#rh-root')) doc = null;
            } catch (error) {
                return;
            }
            if (!doc) return;

            let active = 0;
            rows.forEach(row => {
                const engine = row.getAttribute('data-engine');
                let ok;
                try {
                    if (engine === 'luminous') {
                        // --rim-brightness is declared only by luminous-engine.css.
                        const dial = win.getComputedStyle(doc.documentElement).getPropertyValue('--rim-brightness');
                        ok = Boolean(dial && dial.trim());
                    } else if (engine === 'laminar') {
                        ok = Boolean(win.RateHiveLaminar);
                    }
                } catch (error) {
                    return;
                }
                if (typeof ok !== 'boolean') return;
                row.classList.toggle('is-down', !ok);
                const tag = row.querySelector('.engine-tag');
                if (tag) tag.textContent = ok ? 'Active' : 'Offline';
                if (ok) active += 1;
            });

            if (panel) panel.classList.toggle('is-degraded', active < rows.length);
            if (badge) badge.textContent = `${active} / ${rows.length} Active`;
            updateGlStatus();
        }

        function updateReadouts() {
            const glassEl = document.getElementById('glass_material');
            if (glassEl) document.body.dataset.glass = glassEl.value || 'smoked';
            const transEl = document.getElementById('enable_transitions');
            const styleEl = document.getElementById('transition_style');
            if (transEl && styleEl) styleEl.disabled = !transEl.checked;
            const stateEl = document.getElementById('enable_transitions_state');
            if (transEl && stateEl) stateEl.textContent = transEl.checked ? 'On' : 'Off';
            const liquidEl = document.getElementById('enable_liquid');
            const liquidStateEl = document.getElementById('enable_liquid_state');
            if (liquidEl && liquidStateEl) liquidStateEl.textContent = liquidEl.checked ? 'On' : 'Off';
            const pulseEl = document.getElementById('enable_light_pulses');
            const pulseStateEl = document.getElementById('enable_light_pulses_state');
            if (pulseEl && pulseStateEl) pulseStateEl.textContent = pulseEl.checked ? 'On' : 'Off';
            const compactEl = document.getElementById('compact_mode');
            const compactStateEl = document.getElementById('compact_mode_state');
            if (compactEl && compactStateEl) compactStateEl.textContent = compactEl.checked ? 'On' : 'Off';
            const alertEl = document.getElementById('enable_live_alert');
            const alertStateEl = document.getElementById('enable_live_alert_state');
            if (alertEl && alertStateEl) alertStateEl.textContent = alertEl.checked ? 'On' : 'Off';
            // Newer switches share one readout rule: the state span next to the
            // knob mirrors the checkbox.
            ['timer_ring', 'timer_closing_note', 'show_popup_avatars', 'gl_fluid', 'gl_post', 'gl_confetti', 'gl_objects'].forEach(id => {
                const el = document.getElementById(id);
                const stateEl = document.getElementById(id + '_state');
                if (el && stateEl) stateEl.textContent = el.checked ? 'On' : 'Off';
            });
            // GPU effects: the four toggles only mean something inside an
            // active mode, and the two 3D ones only exist in full. Disabling
            // them keeps the UI honest about what lite will actually draw.
            const glMode = value('gl_effects');
            const glOn = glMode !== 'off';
            const glFull = glMode === 'full' || glMode === 'auto';
            ['gl_fluid', 'gl_post'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.disabled = !glOn;
            });
            ['gl_confetti', 'gl_objects'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.disabled = !glFull;
            });
            const set = (id, text) => {
                const el = document.getElementById(id);
                if (el) el.textContent = text;
            };
            const cooldown = parseFloat(value('popup_cooldown')) || 0;
            set('val_popup_cooldown', cooldown > 0 ? `${cooldown}s` : 'Off');
            set('val_popup_rate', `${parseInt(value('popup_rate'), 10) || 6} / sec`);
            // Signed tint reads better as a direction than as a raw -1..1.
            const tint = parseFloat(value('glass_tint')) || 0;
            const tintPct = Math.round(Math.abs(tint) * 100);
            set('val_glass_tint', tintPct === 0 ? 'Neutral' : `${tint < 0 ? 'Cool' : 'Warm'} ${tintPct}%`);
            set('val_rim_brightness', `${(parseFloat(value('rim_brightness')) || 1).toFixed(2)}x`);
            // Tempo reads better as a named band than as a raw multiplier.
            const tempo = parseFloat(value('motion_tempo')) || 1;
            const tempoPct = Math.round((tempo - 1) * 100);
            set('val_motion_tempo', tempoPct === 0
                ? 'Standard'
                : `${tempo < 1 ? 'Brisk' : 'Languid'} ${Math.abs(tempoPct)}%`);
            set('val_overlay_width', `${value('overlay_width')}px`);
            set('val_scale', `${parseFloat(value('scale')).toFixed(2)}x`);
            set('val_bar_height', `${value('bar_height')}px`);
            set('val_bar_gap', `${value('bar_gap')}px`);
            set('val_font_size', `${value('font_size')}px`);
            set('val_corner_radius', `${value('corner_radius')}px`);
            set('val_bar_opacity', `${Math.round(parseFloat(value('bar_opacity')) * 100)}%`);
            set('val_backdrop_frost', Number(value('backdrop_frost')) === 0 ? 'Off' : `${value('backdrop_frost')}%`);
            set('val_glass_blur', `${value('glass_blur')}px`);
            set('val_glow_intensity', `${parseFloat(value('glow_intensity')).toFixed(2)}x`);
            set('val_popup_duration', `${parseFloat(value('popup_duration')).toFixed(1)}s`);
            set('val_results_hold', `${value('results_hold')}s`);
            set('val_sound_volume', `${Math.round(parseFloat(value('sound_volume')) * 100)}%`);
            set('val_sound_level', `${(parseFloat(value('sound_level')) || 1).toFixed(2)}x`);
            set('val_gl_strength', `${(parseFloat(value('gl_strength')) || 1).toFixed(2)}x`);
        }

        // One read of the form, shared by the working copy, the OBS URL and
        // the named-look store, so the three can never disagree about what is
        // currently on screen.
        function formValues() {
            const data = {};
            document.querySelectorAll('#settings-form input, #settings-form select').forEach(el => {
                data[el.id] = el.type === 'checkbox' ? (el.checked ? 'true' : 'false') : el.value;
            });
            return data;
        }

        function applyValues(data) {
            Object.entries(data).forEach(([id, stored]) => {
                const el = document.getElementById(id);
                if (!el) return;
                if (el.type === 'checkbox') el.checked = stored === 'true' || stored === true;
                else el.value = stored;
            });
        }

        function saveSettings() {
            try {
                localStorage.setItem(STORAGE_KEY, JSON.stringify(formValues()));
            } catch (error) {
                /* Storage can be unavailable in private windows. */
            }
        }

        function restoreSettings() {
            try {
                const raw = localStorage.getItem(STORAGE_KEY);
                if (!raw) return;
                applyValues(JSON.parse(raw));
            } catch (error) {
                /* Ignore malformed or unavailable storage. */
            }
        }

        /* ---- Saved looks --------------------------------------------------
           A look is a name plus a full copy of the form. Nothing here touches
           the overlay: switching a look just drives the controls and lets the
           existing change pipeline rebuild the URL, so there is one code path
           for "the settings changed" whether a human or a look caused it. */
        function readPresets() {
            const empty = { version: 1, active: '', presets: {} };
            try {
                const raw = localStorage.getItem(PRESETS_KEY);
                if (!raw) return empty;
                const data = JSON.parse(raw);
                return {
                    version: 1,
                    active: typeof data.active === 'string' ? data.active : '',
                    presets: data.presets && typeof data.presets === 'object' ? data.presets : {}
                };
            } catch (error) {
                return empty;
            }
        }

        function writePresets(store) {
            try {
                localStorage.setItem(PRESETS_KEY, JSON.stringify(store));
            } catch (error) {
                /* Storage can be unavailable in private windows. */
            }
        }

        function renderPresetOptions(store) {
            if (!presetSelect) return;
            const names = Object.keys(store.presets).sort((a, b) => a.localeCompare(b));
            presetSelect.textContent = '';
            const none = document.createElement('option');
            none.value = '';
            none.textContent = names.length ? '\u2014 Unsaved look \u2014' : '\u2014 No saved looks yet \u2014';
            presetSelect.appendChild(none);
            names.forEach(name => {
                const opt = document.createElement('option');
                opt.value = name;
                opt.textContent = name;
                presetSelect.appendChild(opt);
            });
            presetSelect.value = store.presets[store.active] ? store.active : '';
        }

        function setPresetState(text, dirty) {
            if (!presetState) return;
            presetState.textContent = text;
            presetState.classList.toggle('is-dirty', Boolean(dirty));
        }

        // Compares the form against the active look. Cheap enough to run on
        // every input event, and it is the only thing that makes the label
        // honest - a look you have since edited is not "saved".
        function markPresetDirty() {
            const store = readPresets();
            const name = store.active;
            if (!store.presets[name]) {
                setPresetState('Unsaved look', false);
                return;
            }
            const current = formValues();
            const saved = store.presets[name];
            const dirty = Object.keys(current).some(key => String(current[key]) !== String(saved[key]));
            setPresetState(name + (dirty ? ' \u2014 modified' : ' \u2014 saved'), dirty);
        }

        function loadPreset(name) {
            const store = readPresets();
            const data = store.presets[name];
            if (!data) return;
            // Defaults first, then the look. A look saved by an older build is
            // missing any dial added since, and those must start from their
            // default rather than from whatever happened to be on screen.
            applyValues(DEFAULTS);
            applyValues(data);
            store.active = name;
            writePresets(store);
            renderPresetOptions(store);
            updateReadouts();
            saveSettings();
            syncDashboard();
            generateUrl();
            markPresetDirty();
        }

        function saveActivePreset() {
            const store = readPresets();
            if (!store.presets[store.active]) {
                savePresetAs();
                return;
            }
            store.presets[store.active] = formValues();
            writePresets(store);
            renderPresetOptions(store);
            markPresetDirty();
        }

        function savePresetAs() {
            const store = readPresets();
            const answer = window.prompt('Name this look:', store.active || 'My Look');
            if (answer === null) return;
            const name = answer.trim();
            if (!name) return;
            if (store.presets[name] && !window.confirm('"' + name + '" already exists. Overwrite it?')) return;
            store.presets[name] = formValues();
            store.active = name;
            writePresets(store);
            renderPresetOptions(store);
            markPresetDirty();
        }

        function deleteActivePreset() {
            const store = readPresets();
            const name = store.active;
            if (!store.presets[name]) return;
            if (!window.confirm('Delete the saved look "' + name + '"?')) return;
            delete store.presets[name];
            store.active = '';
            writePresets(store);
            renderPresetOptions(store);
            markPresetDirty();
        }

        // Looks are stored in localStorage, per browser. Export/import moves
        // them between machines and gives them a backup that survives clearing
        // site data. A look from a file is untrusted input, so only ids that
        // exist as controls, and only primitive values, are kept.
        function sanitizeLook(raw) {
            const clean = {};
            if (!raw || typeof raw !== 'object') return clean;
            document.querySelectorAll('#settings-form input, #settings-form select').forEach(el => {
                if (!el.id || !(el.id in raw)) return;
                const val = raw[el.id];
                if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
                    clean[el.id] = String(val);
                }
            });
            return clean;
        }

        function exportLooks() {
            const store = readPresets();
            const names = Object.keys(store.presets);
            if (!names.length) {
                window.alert('No saved looks to export yet. Save one first.');
                return;
            }
            const payload = JSON.stringify({
                app: 'ratehive',
                kind: 'looks',
                version: 1,
                exportedAt: new Date().toISOString(),
                presets: store.presets
            }, null, 2);
            const blob = new Blob([payload], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = 'ratehive-looks.json';
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1500);
        }

        function importLooksFile() {
            const input = presetImportFile;
            const file = input && input.files && input.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => {
                input.value = '';
                let parsed = null;
                try { parsed = JSON.parse(String(reader.result || '')); } catch (error) { parsed = null; }
                const incoming = parsed && parsed.presets && typeof parsed.presets === 'object' ? parsed.presets : null;
                if (!incoming) {
                    window.alert('That file does not contain RateHive looks.');
                    return;
                }
                const store = readPresets();
                let added = 0;
                let skipped = 0;
                Object.keys(incoming).forEach(name => {
                    const cleanName = String(name).trim();
                    if (!cleanName) return;
                    if (store.presets[cleanName] && !window.confirm('"' + cleanName + '" already exists here. Overwrite it?')) {
                        skipped += 1;
                        return;
                    }
                    store.presets[cleanName] = sanitizeLook(incoming[name]);
                    added += 1;
                });
                writePresets(store);
                renderPresetOptions(store);
                markPresetDirty();
                window.alert('Imported ' + added + ' look' + (added === 1 ? '' : 's')
                    + (skipped ? ' (' + skipped + ' kept as they were)' : '') + '.');
            };
            reader.onerror = () => {
                input.value = '';
                window.alert('Could not read that file.');
            };
            reader.readAsText(file);
        }

        // A real token is one Twitch actually issued. The demo session sets a
        // placeholder so the dashboard can be used without an account, and that
        // placeholder must never end up in a URL the overlay reads as live.
        function hasLiveToken() {
            return Boolean(accessToken) && accessToken !== DEMO_TOKEN;
        }

        function generateUrl() {
            let base = window.location.href.split('#')[0].split('?')[0];
            base = base.substring(0, base.lastIndexOf('/')) + '/overlay.html';

            const params = new URLSearchParams();
            let fragment = '';
            if (hasLiveToken()) {
                // The token rides in the fragment, never the query string.
                // Fragments are not sent to the server, so it stays out of
                // access logs and out of the Referer header, and overlay.js
                // already reads it from there. The client id is public and has
                // to stay in the query: twitch.js reads it from location.search.
                const secret = new URLSearchParams();
                secret.append('access_token', accessToken);
                fragment = '#' + secret.toString();
                if (CLIENT_ID) params.append('client_id', CLIENT_ID);
            } else {
                // Without Twitch there is no live feed to point at, but the
                // look still has to be settable in OBS. Emit a preview URL
                // rather than leaving the box empty: identical settings,
                // running the sandbox, so the source renders what was designed.
                params.append('preview', 'true');
            }
            Object.entries(formValues()).forEach(([id, val]) => params.append(id, val));
            obsInput.value = `${base}?${params.toString()}${fragment}`;
            updateObsCopy();
        }

        function updateObsCopy() {
            if (!obsHeading || !obsHint) return;
            if (tokenNote) tokenNote.hidden = !hasLiveToken();
            if (hasLiveToken()) {
                obsHeading.textContent = 'Your OBS Browser Source URL';
                obsHint.innerHTML = 'Paste this into an OBS <strong>Browser Source</strong> (Width: <strong>1920</strong>, Height: <strong>1080</strong>). Uncheck "Shutdown source when not visible" so active predictions stay connected smoothly.';
            } else {
                obsHeading.textContent = 'Your OBS Preview URL';
                obsHint.innerHTML = 'Not connected to Twitch, so this URL runs the built-in demo instead of live predictions &mdash; use it to set the source up and style it in OBS. It plays a prediction cycle on a loop, including the payouts and cancels. Connect Twitch above and this box becomes your live URL with the same settings.';
            }
        }
    });
})();

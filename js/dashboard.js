/* Dashboard behaviour: settings, local preview sync and OBS URL builder. */
(function () {
    'use strict';

    const STORAGE_KEY = 'ratehive_settings_v1';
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
        show_percentages: 'true',
        show_voters: 'true',
        number_format: 'full',

        layout_mode: 'horizontal',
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

        confetti_mode: 'both',
        confetti_intensity: 'balanced',
        show_results: 'true',
        results_hold: '40',
        sound_volume: '0.7',
        show_bg: 'false'
    };

    document.addEventListener('DOMContentLoaded', () => {
        const loginButton = document.getElementById('twitch-login-btn');
        const loginPanel = document.getElementById('login-panel');
        const dashboardPanel = document.getElementById('dashboard-panel');
        const copyButton = document.getElementById('copy-btn');
        const resetButton = document.getElementById('reset-btn');
        const obsInput = document.getElementById('obs-url');
        const dashboardFrame = document.getElementById('dash-preview-frame');
        const loginFrame = document.getElementById('login-preview-frame');

        restoreSettings();
        updateReadouts();

        function showDashboard() {
            loginPanel.classList.add('hidden');
            dashboardPanel.classList.remove('hidden');

            if (dashboardFrame) {
                dashboardFrame.src = 'overlay.html?preview=true&show_bg=true';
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

        if (window.location.hash && window.location.hash.length > 1) {
            const parsed = new URLSearchParams(window.location.hash.slice(1));
            const token = parsed.get('access_token');
            if (token) {
                accessToken = token;
                showDashboard();
            }
        }

        document.querySelectorAll('#settings-form input, #settings-form select').forEach(input => {
            const onChange = () => {
                updateReadouts();
                saveSettings();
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
                    if (el) el.value = value;
                });
                updateReadouts();
                saveSettings();
                syncDashboard();
                generateUrl();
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

        if (loginFrame) {
            loginFrame.addEventListener('load', () => {
                if (!loginFrame.contentWindow) return;
                loginFrame.contentWindow.postMessage({
                    type: 'rh_config',
                    config: Object.assign(readConfig(), { showPreviewBg: true })
                }, window.location.origin);
            });
        }

        function value(id) {
            const el = document.getElementById(id);
            return el ? el.value : DEFAULTS[id];
        }

        function readConfig() {
            return {
                includeTwoOptions: value('include_two_options') === 'true',
                showTitle: value('show_title') === 'true',
                showTimer: value('show_timer') === 'true',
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

                confettiMode: value('confetti_mode'),
                confettiIntensity: value('confetti_intensity'),
                showResultsShowcase: value('show_results') === 'true',
                resultsHoldSeconds: parseInt(value('results_hold'), 10) || 40,
                soundVolume: parseFloat(value('sound_volume')) || 0,
                showPreviewBg: value('show_bg') === 'true'
            };
        }

        function syncDashboard() {
            if (!dashboardFrame || !dashboardFrame.contentWindow) return;
            dashboardFrame.contentWindow.postMessage({ type: 'rh_config', config: readConfig() }, window.location.origin);
        }

        function updateReadouts() {
            const set = (id, text) => {
                const el = document.getElementById(id);
                if (el) el.textContent = text;
            };
            set('val_overlay_width', `${value('overlay_width')}px`);
            set('val_scale', `${parseFloat(value('scale')).toFixed(2)}x`);
            set('val_bar_height', `${value('bar_height')}px`);
            set('val_bar_gap', `${value('bar_gap')}px`);
            set('val_font_size', `${value('font_size')}px`);
            set('val_corner_radius', `${value('corner_radius')}px`);
            set('val_bar_opacity', `${Math.round(parseFloat(value('bar_opacity')) * 100)}%`);
            set('val_glass_blur', `${value('glass_blur')}px`);
            set('val_glow_intensity', `${parseFloat(value('glow_intensity')).toFixed(2)}x`);
            set('val_popup_duration', `${parseFloat(value('popup_duration')).toFixed(1)}s`);
            set('val_results_hold', `${value('results_hold')}s`);
            set('val_sound_volume', `${Math.round(parseFloat(value('sound_volume')) * 100)}%`);
        }

        function saveSettings() {
            try {
                const data = {};
                document.querySelectorAll('#settings-form input, #settings-form select').forEach(el => {
                    data[el.id] = el.value;
                });
                localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
            } catch (error) {
                /* Storage can be unavailable in private windows. */
            }
        }

        function restoreSettings() {
            try {
                const raw = localStorage.getItem(STORAGE_KEY);
                if (!raw) return;
                const saved = JSON.parse(raw);
                Object.entries(saved).forEach(([id, stored]) => {
                    const el = document.getElementById(id);
                    if (el) el.value = stored;
                });
            } catch (error) {
                /* Ignore malformed or unavailable storage. */
            }
        }

        function generateUrl() {
            if (!accessToken) return;
            let base = window.location.href.split('#')[0].split('?')[0];
            base = base.substring(0, base.lastIndexOf('/')) + '/overlay.html';

            const params = new URLSearchParams();
            params.append('access_token', accessToken);
            if (CLIENT_ID) params.append('client_id', CLIENT_ID);
            document.querySelectorAll('#settings-form input, #settings-form select').forEach(el => {
                params.append(el.id, el.value);
            });
            obsInput.value = `${base}?${params.toString()}`;
        }
    });
})();

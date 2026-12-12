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

    const DEFAULTS = {
        previewMode: false,
        includeTwoOptions: false,
        showTitle: true,
        layoutMode: 'horizontal',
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
        enableBetPopups: true,
        popupStyle: 'glass',
        popupPosition: 'below',
        popupDuration: 4.2,
        maxPopups: 4,
        minBetPopup: 0,
        confettiMode: 'both',
        confettiIntensity: 'balanced',
        showResultsShowcase: true,
        resultsHoldSeconds: 40,
        soundVolume: 0.7,
        showPreviewBg: false
    };

    const FONT_STACKS = {
        'Outfit': "'Outfit', sans-serif",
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
        constructor(root, effects, config) {
            this.root = root;
            this.effects = effects;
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
                    <span class="rh-timer-pill">00:00</span>
                </div>
            `;

            this.floatingTimer = document.createElement('div');
            this.floatingTimer.className = 'rh-floating-timer hidden';
            this.floatingTimer.textContent = '00:00';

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

            this.stage.append(this.header, this.floatingTimer, this.bars, this.stampLayer, this.results, this.inlinePopups, this.previewHint);
            this.root.append(this.stage, this.cornerPopups);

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
            style.setProperty('--rh-bar-opacity', `${c.barOpacity}`);
            style.setProperty('--rh-blur', `${c.glassBlur}px`);
            style.setProperty('--rh-glow', `${c.glowIntensity}`);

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

            document.body.classList.toggle('show-preview-bg', Boolean(c.showPreviewBg));

            if (c.popupPosition === 'above') {
                this.stage.insertBefore(this.inlinePopups, this.header);
            } else {
                this.stage.insertBefore(this.inlinePopups, this.previewHint);
            }

            const target = CORNER_POSITIONS.has(c.popupPosition) ? this.cornerPopups : this.inlinePopups;
            this.activePopups.forEach(entry => {
                if (entry.el.parentNode !== target) target.appendChild(entry.el);
            });

            this.updateHeaderVisibility();
        }

        updateConfig(partial) {
            const previous = this.config.includeTwoOptions;
            Object.assign(this.config, partial || {});
            this.applyStyles();
            if (this.prediction) {
                if (previous !== this.config.includeTwoOptions) {
                    this.renderPrediction(false);
                } else {
                    this.refresh();
                }
            }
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
                channel_points: Number(outcome.channel_points) || 0,
                users: Number(outcome.users) || 0,
                top_predictors: Array.isArray(outcome.top_predictors) ? outcome.top_predictors : [],
                resolvedColor: outcome.resolvedColor || ''
            }));

            let locksAt = 0;
            if (input.locks_at) {
                locksAt = new Date(input.locks_at).getTime();
            } else if (input.created_at && input.prediction_window) {
                locksAt = new Date(input.created_at).getTime() + Number(input.prediction_window) * 1000;
            } else if (input.durationSeconds) {
                locksAt = Date.now() + Number(input.durationSeconds) * 1000;
            }

            return {
                id: input.id || 'prediction-1',
                title: input.title || 'Channel Prediction',
                status: String(input.status || 'ACTIVE').toUpperCase(),
                winning_outcome_id: input.winning_outcome_id || null,
                locksAt,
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
            const volume = Math.min(1, Math.max(0, Number(this.config.soundVolume) || 0));
            if (!volume) return;
            try {
                const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
                if (!AudioContextCtor) return;
                if (!this._audioContext) this._audioContext = new AudioContextCtor();
                const ctx = this._audioContext;
                if (ctx.state === 'suspended') ctx.resume().catch(() => { /* ignored */ });

                const cues = {
                    start: { type: 'triangle', notes: [[523.25, 0], [659.25, 0.09], [783.99, 0.18]] },
                    locked: { type: 'square', notes: [[392.0, 0], [329.63, 0.12]] },
                    paid: { type: 'triangle', notes: [[523.25, 0], [659.25, 0.1], [783.99, 0.2], [1046.5, 0.3]] },
                    refunded: { type: 'sine', notes: [[392.0, 0], [311.13, 0.14]] },
                    whale: { type: 'triangle', notes: [[880.0, 0], [1174.66, 0.08], [1567.98, 0.16]] }
                };
                const cue = cues[kind] || cues.start;
                const now = ctx.currentTime;
                cue.notes.forEach(([frequency, offset]) => {
                    const osc = ctx.createOscillator();
                    const gain = ctx.createGain();
                    const at = now + offset;
                    osc.type = cue.type;
                    osc.frequency.value = frequency;
                    gain.gain.setValueAtTime(volume * 0.18, at);
                    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.22);
                    osc.connect(gain);
                    gain.connect(ctx.destination);
                    osc.start(at);
                    osc.stop(at + 0.24);
                });
            } catch (_) {
                /* Audio is best-effort (autoplay policies vary, e.g. in OBS). */
            }
        }

        startPrediction(input, options) {
            const opts = options || {};
            this.clearTimers();
            this.currentValues.clear();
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
            this.playSound('start');

            if (!opts.silent && !opts.isMidstreamResume) {
                if (this.config.confettiMode === 'both' || this.config.confettiMode === 'start') {
                    this.later(() => this.effects.burstStart(this.config.confettiIntensity, this.bars.getBoundingClientRect()), 120);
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
            this.setStatus('LOCKED');
            this.setTimer('LOCKED', 'locked');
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
            const barEls = this.bars.querySelectorAll('.rh-bar');

            merged.outcomes.forEach((outcome, index) => {
                const bar = barEls[index];
                if (!bar) return;
                const won = outcome.id === merged.winning_outcome_id;
                bar.classList.toggle('is-winner', won);
                bar.classList.toggle('is-loser', !won);
            });

            if (this.config.confettiMode === 'both' || this.config.confettiMode === 'win') {
                const winnerBar = winner ? barEls[merged.outcomes.indexOf(winner)] : null;
                const bounds = winnerBar && winnerBar.getBoundingClientRect().width > 0
                    ? winnerBar.getBoundingClientRect()
                    : this.bars.getBoundingClientRect();
                this.later(() => this.effects.burstWin(this.config.confettiIntensity, bounds, winnerColor), 140);
            }

            if (this.config.showResultsShowcase) {
                this.later(() => this.renderResults(merged), 950);
            }

            const hold = Math.max(10, Number(this.config.resultsHoldSeconds) || 40) * 1000;
            this.later(() => this.stage.classList.add('is-dimmed'), Math.max(4000, hold - 6000));
            this.later(() => this.fadeOut(), hold);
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
            this.effects.clear();
            this.hideNow();
        }

        fadeOut() {
            this.stage.classList.remove('is-visible', 'is-dimmed');
            this.later(() => {
                if (!this.stage.classList.contains('is-visible')) {
                    this.bars.innerHTML = '';
                    this.results.innerHTML = '';
                    this.results.classList.add('hidden');
                    this.header.classList.add('hidden');
                    this.floatingTimer.classList.add('hidden');
                }
            }, 700);
        }

        hideNow() {
            this.stage.classList.remove('is-visible', 'is-dimmed');
            this.bars.innerHTML = '';
            this.results.innerHTML = '';
            this.results.classList.add('hidden');
            this.header.classList.add('hidden');
            this.floatingTimer.classList.add('hidden');
        }

        renderPrediction(animateIn) {
            const prediction = this.prediction;
            if (!prediction) return;
            this._leaderId = null;

            this.bars.innerHTML = '';
            this.bars.classList.remove('is-locked', 'is-resolved');
            this.bars.classList.toggle('is-entering', Boolean(animateIn));

            prediction.outcomes.forEach((outcome, index) => {
                const bar = document.createElement('div');
                bar.className = 'rh-bar';
                bar.dataset.outcomeId = outcome.id;
                bar.dataset.index = String(index);
                bar.innerHTML = `
                    <div class="rh-bar-fill"></div>
                    <div class="rh-bar-sheen"></div>
                    <div class="rh-bar-content">
                        <div class="rh-bar-left">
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
                bar.querySelector('.rh-outcome-title').textContent = outcome.title;
                this.bars.appendChild(bar);
            });

            this.titleText.textContent = prediction.title;
            this.setStatus(prediction.status);
            this.refresh();

            this.stage.classList.remove('is-dimmed');
            if (animateIn) {
                this.stage.classList.remove('is-visible');
                void this.stage.offsetWidth;
                this.stage.classList.add('is-visible');
            } else {
                this.stage.classList.add('is-visible');
            }
            this.updateHeaderVisibility();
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

            const barEls = this.bars.querySelectorAll('.rh-bar');
            const count = prediction.outcomes.length;

            const liveStatus = prediction.status === 'ACTIVE' || prediction.status === 'LOCKED';
            const leaderOutcome = liveStatus && maxPoints > 0
                ? prediction.outcomes.find(outcome => outcome.channel_points === maxPoints)
                : null;
            const leaderId = leaderOutcome ? leaderOutcome.id : null;
            const leaderChanged = Boolean(leaderId && this._leaderId && this._leaderId !== leaderId);

            prediction.outcomes.forEach((outcome, index) => {
                const bar = barEls[index];
                if (!bar) return;

                const pct = totalPoints > 0 ? Math.round((outcome.channel_points / totalPoints) * 100) : 0;
                const fill = totalPoints > 0 ? outcome.channel_points / totalPoints : 0;
                const weight = totalPoints > 0
                    ? Math.max(0.35, 0.35 + fill * (count * 1.45))
                    : 1;

                bar.style.setProperty('--bar-weight', weight.toFixed(3));
                bar.style.setProperty('--fill-pct', `${Math.round(fill * 100)}%`);
                bar.style.setProperty('--leader-pct', `${maxPoints > 0 ? Math.round((outcome.channel_points / maxPoints) * 100) : 0}%`);

                const color = this.colorFor(outcome, index);
                bar.style.setProperty('--bar-color', color);
                bar.style.setProperty('--bar-color-dark', this.shade(color, -26));
                bar.style.setProperty('--bar-color-light', this.shade(color, 16));

                const pointsEl = bar.querySelector('.rh-outcome-points');
                const previous = this.currentValues.get(outcome.id) || 0;
                if (previous !== outcome.channel_points) {
                    if (outcome.channel_points > previous) {
                        bar.classList.remove('is-pulsing');
                        pointsEl.classList.remove('is-bumped');
                        void bar.offsetWidth;
                        bar.classList.add('is-pulsing');
                        pointsEl.classList.add('is-bumped');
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

                const pctEl = bar.querySelector('.rh-outcome-pct');
                pctEl.textContent = `${pct}%`;
                pctEl.classList.toggle('hidden', !this.config.showPercentages);

                const usersEl = bar.querySelector('.rh-outcome-users');
                usersEl.textContent = `${outcome.users} ${outcome.users === 1 ? 'voter' : 'voters'}`;
                usersEl.classList.toggle('hidden', !this.config.showVoterCount);
            });

            this._leaderId = leaderId;
        }

        animateNumber(outcomeId, el, from, to) {
            if (this.numberFrames.has(outcomeId)) cancelAnimationFrame(this.numberFrames.get(outcomeId));
            const start = performance.now();
            const duration = 550;

            const step = now => {
                const t = Math.min(1, (now - start) / duration);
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
            const remaining = Math.max(0, Math.round((this.prediction.locksAt - Date.now()) / 1000));
            const text = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
            const state = remaining <= 5 ? 'critical' : (remaining <= 15 ? 'urgent' : '');
            this.setTimer(text, state);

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

        setTimer(text, state) {
            this.headerTimer.textContent = text;
            this.floatingTimer.textContent = text;
            if (state) {
                this.headerTimer.dataset.state = state;
                this.floatingTimer.dataset.state = state;
            } else {
                delete this.headerTimer.dataset.state;
                delete this.floatingTimer.dataset.state;
            }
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

            this.popupQueue.push(bet);
            // Brief delay so the popup lands in sync with the bar's
            // sheen/points-bump from updateProgress().
            if (!this.popupDrain) this.popupDrain = setTimeout(() => this.drainPopups(), 120);
        }

        drainPopups() {
            if (!this.popupQueue.length) {
                this.popupDrain = null;
                return;
            }
            this.renderPopup(this.popupQueue.shift());
            this.popupDrain = this.popupQueue.length
                ? setTimeout(() => this.drainPopups(), 170)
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
            const outcomeColor = bet.outcomeColor || (outcome ? this.colorFor(outcome, outcomeIndex) : '#ec4899');
            const userColor = bet.userColor || outcomeColor || '#38bdf8';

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
                    const bar = this.bars.children[outcomeIndex];
                    if (bar) this.effects.burstWin('subtle', bar.getBoundingClientRect(), outcomeColor);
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

/* Sound cues: sampled one-shots, with the synthesized cues kept as both an
   option and a fallback.

   Every cue in this file is one row of CUES. A row owns three things: the
   sample it can play, the trim that sample needs, and the oscillator recipe
   the cue used before samples existed. Nothing else in the overlay knows how
   a cue is produced - engine.js calls playSound(kind) and gets on with it.

   Why HTMLAudio and not WebAudio buffers: the samples have to work in OBS, in
   the dashboard preview, and from a plain file:// double-click. <audio> needs
   no fetch, no decode, no CORS, and preload="auto" gets the first play down to
   a few milliseconds. The synthesized cues still use WebAudio because that is
   the only way to build them without assets. */
(function (global) {
    'use strict';

    const SAMPLE_BASE = 'sounds/';
    // Two elements per cue so a rapid fire (start, lock, resolve in a burst)
    // restarts cleanly instead of cutting the previous tail.
    const POOL_SIZE = 2;
    const MODES = new Set(['off', 'synth', 'sample', 'both']);

    // The pack files arrive peak-normalised to -12 dBFS, which is much hotter
    // than the synth cues at 0.18 gain, so each sample carries its own trim.
    const CUES = {
        start: {
            file: 'start.wav',
            gain: 0.62,
            // Rising stepped sci-fi alert: 40ms attack, 150Hz -> 1.3kHz.
            synth: { type: 'triangle', notes: [[523.25, 0], [659.25, 0.09], [783.99, 0.18]] }
        },
        locked: {
            file: 'locked.wav',
            gain: 0.5,
            // Bright descending cyber whoosh: the door shutting.
            synth: { type: 'square', notes: [[392.0, 0], [329.63, 0.12]] }
        },
        paid: {
            file: 'paid.wav',
            gain: 0.6,
            // Slow-blooming sci-fi confirm, +23 semitones.
            synth: { type: 'triangle', notes: [[523.25, 0], [659.25, 0.1], [783.99, 0.2], [1046.5, 0.3]] }
        },
        refunded: {
            file: 'refunded.wav',
            gain: 0.55,
            // Descending deny bleep: no sample needed, but it is one select away.
            synth: { type: 'sine', notes: [[392.0, 0], [311.13, 0.14]] }
        },
        whale: {
            // Belongs to a popup rather than a prediction state. The sample is
            // RateHive's own four-note glass sparkle (A5-D6-G6-D7, stereo),
            // so routing it to `sample` needs no third-party asset; the synth
            // recipe below stays the default and the fallback.
            file: 'whale.wav',
            gain: 0.5,
            synth: { type: 'triangle', notes: [[880.0, 0], [1174.66, 0.08], [1567.98, 0.16]] }
        }
    };

    function clamp(value, lo, hi) {
        return value < lo ? lo : (value > hi ? hi : value);
    }

    class RateHiveAudio {
        constructor() {
            this.volume = 1;        // dashboard "Sound Effects Volume"
            this.sampleLevel = 1;   // trim shared by every sampled cue
            this.modes = {};        // kind -> 'off' | 'synth' | 'sample' | 'both'
            this.ctx = null;
            this.pools = new Map();
            this.failed = new Set();
            this.preload();
        }

        preload() {
            Object.keys(CUES).forEach(kind => {
                const cue = CUES[kind];
                if (!cue.file) return;
                const pool = [];
                for (let i = 0; i < POOL_SIZE; i += 1) {
                    const el = new global.Audio();
                    el.preload = 'auto';
                    el.src = SAMPLE_BASE + cue.file;
                    // A missing or unplayable file must not leave the overlay
                    // silent: the cue falls back to its synth recipe instead.
                    el.addEventListener('error', () => this.failed.add(kind));
                    pool.push(el);
                }
                this.pools.set(kind, pool);
            });
        }

        setConfig(cfg) {
            const c = cfg || {};
            if (c.volume !== undefined) this.volume = clamp(Number(c.volume) || 0, 0, 1);
            if (c.sampleLevel !== undefined) this.sampleLevel = clamp(Number(c.sampleLevel) || 0, 0, 2);
            if (c.modes) {
                Object.keys(c.modes).forEach(kind => {
                    const mode = c.modes[kind];
                    if (MODES.has(mode)) this.modes[kind] = mode;
                });
            }
        }

        mode(kind) {
            return this.modes[kind] || 'synth';
        }

        play(kind) {
            const cue = CUES[kind];
            if (!cue || !this.volume) return;
            const mode = this.mode(kind);
            if (mode === 'off') return;

            const sampleReady = Boolean(cue.file) && !this.failed.has(kind);
            const wantsSample = mode === 'sample' || mode === 'both';
            const playSample = wantsSample && sampleReady;
            // A sample that failed to load, or an explicit 'sample' mode with no
            // asset behind it, degrades to the synth rather than to silence.
            const playSynth = mode === 'synth' || mode === 'both' || (wantsSample && !playSample);

            if (playSample) this.playSample(kind);
            if (playSynth) this.playSynth(kind);
        }

        playSample(kind) {
            const cue = CUES[kind];
            const pool = this.pools.get(kind);
            if (!cue || !pool || !pool.length) return;
            const el = pool.find(audio => audio.paused || audio.ended) || pool[0];
            try {
                el.currentTime = 0;
            } catch (_) {
                /* Not seekable until metadata arrives; play() restarts anyway. */
            }
            el.volume = clamp(this.volume * this.sampleLevel * cue.gain, 0, 1);
            const started = el.play();
            if (started && typeof started.catch === 'function') {
                // Autoplay policy in a browser preview. Nothing useful to do but
                // stay quiet - OBS does not block it.
                started.catch(() => {});
            }
        }

        playSynth(kind) {
            const cue = CUES[kind];
            if (!cue || !cue.synth) return;
            try {
                const Ctor = global.AudioContext || global.webkitAudioContext;
                if (!Ctor) return;
                if (!this.ctx) this.ctx = new Ctor();
                const ctx = this.ctx;
                if (ctx.state === 'suspended') ctx.resume().catch(() => { /* ignored */ });

                const now = ctx.currentTime;
                const level = this.volume * 0.18;
                cue.synth.notes.forEach(([frequency, offset]) => {
                    const osc = ctx.createOscillator();
                    const gain = ctx.createGain();
                    const at = now + offset;
                    osc.type = cue.synth.type;
                    osc.frequency.value = frequency;
                    gain.gain.setValueAtTime(level, at);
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
    }

    global.RateHiveAudio = RateHiveAudio;
    global.RateHiveAudio.CUES = CUES;
})(window);

/* OBS test driver.
 *
 * Drives the preview sandbox through a full prediction lifecycle on a loop, so
 * the overlay can be watched inside OBS without the dashboard open. It speaks
 * the same postMessage vocabulary the dashboard uses (`rh_action`), which means
 * it exercises exactly the code paths a real prediction does — no special-case
 * rendering, no fake DOM.
 *
 * The sandbox is already running by the time this loads (overlay.js is included
 * before it), so the overlay instance exists synchronously.
 *
 * Query flags:
 *   ?loop=0   do not auto-run; drive it by hand from the OBS "Interact" window
 *   ?hud=0    hide the debug legend for a clean look
 *
 * Keys (OBS: right-click the source > Interact, then click the preview):
 *   1 start 4-option   2 start 2-option   B bet      W whale
 *   L lock             P resolve paid     R refund   C clear
 *   A resume the auto loop
 */
(function () {
    'use strict';

    const params = new URLSearchParams(window.location.search);
    const flag = (key, fallback) => {
        if (!params.has(key)) return fallback;
        return params.get(key) !== 'false' && params.get(key) !== '0';
    };

    const overlay = window.rateHiveOverlay;
    if (!overlay) return;

    // Same origin, same channel the dashboard posts on.
    const send = action => window.postMessage({ type: 'rh_action', action }, window.location.origin);

    // One cycle. `RESOLVE` is swapped for win/refund by cycle parity, so both
    // resolution states get seen without waiting for the next one.
    const SCRIPT = [
        [600, 'start_multi'],
        [3200, 'whale'],
        [5200, 'bet'],
        [7400, 'bet'],
        [9600, 'lock'],
        [11600, 'RESOLVE'],
        [19000, 'clear']
    ];
    const CYCLE = 21000;

    const hud = document.getElementById('obs-hud');
    const showHud = flag('hud', true);
    if (!showHud) document.body.classList.add('hud-off');

    let auto = flag('loop', true);
    let cycle = 0;
    let status = 'idle';
    let timers = [];

    function configLine() {
        const c = overlay.config || {};
        const fixed = value => (typeof value === 'number' ? value.toFixed(2) : String(value));
        let gpu = '';
        const gl = window.rateHiveGL && window.rateHiveGL.state;
        if (gl) {
            gpu = ' gl=' + gl.mode + (gl.renderer ? ' (' + String(gl.renderer).slice(0, 42) + ')' : '') + (gl.error ? ' ERR ' + gl.error : '');
        }
        return 'design=' + c.designPreset +
            ' compact=' + (c.compactMode ? 'on' : 'off') +
            ' frost=' + fixed(c.backdropFrost) +
            ' tempo=' + fixed(c.motionTempo) +
            gpu;
    }

    function paint() {
        if (!hud || !showHud) return;
        hud.textContent =
            'RateHive OBS test · cycle ' + (cycle || '-') + ' · ' + status + '\n' +
            '1 start · 2 two-option · B bet · W whale · L lock · P paid · R refund · C clear\n' +
            configLine();
    }

    function stopAuto() {
        auto = false;
        timers.forEach(clearTimeout);
        timers = [];
    }

    function runCycle() {
        cycle += 1;
        const mode = cycle % 2 === 1 ? 'paid' : 'refunded';

        timers = [];
        SCRIPT.forEach(entry => {
            const at = entry[0];
            const action = entry[1];
            timers.push(setTimeout(() => {
                const real = action === 'RESOLVE' ? (mode === 'paid' ? 'win' : 'refund') : action;
                send(real);
                status = real;
                paint();
            }, at));
        });

        if (auto) timers.push(setTimeout(runCycle, CYCLE));
        status = 'running (' + mode + ' next)';
        paint();
    }

    const KEYS = {
        '1': 'start_multi',
        '2': 'start_two',
        'b': 'bet',
        'w': 'whale',
        'l': 'lock',
        'p': 'win',
        'r': 'refund',
        'c': 'clear'
    };

    window.addEventListener('keydown', event => {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        const key = event.key.toLowerCase();

        if (key === 'a') {
            event.preventDefault();
            stopAuto();
            auto = true;
            runCycle();
            return;
        }

        const action = KEYS[key];
        if (!action) return;
        event.preventDefault();
        stopAuto();
        send(action);
        status = action + ' (manual)';
        paint();
    });

    // Debug handle, for poking from the Interact window's devtools.
    window.obsTest = {
        send: send,
        run: runCycle,
        stop: stopAuto,
        get cycle() { return cycle; }
    };

    paint();
    // `loop=0` means manual only: nothing is fired until a key is pressed.
    if (auto) setTimeout(runCycle, 400);
})();

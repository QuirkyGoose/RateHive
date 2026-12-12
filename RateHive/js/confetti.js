/* Canvas celebration particles: lightweight ribbons, discs and twinkling stars. */
(function (global) {
    'use strict';

    const COUNTS = { subtle: 35, balanced: 80, party: 120 };

    class CelebrationCanvas {
        constructor(canvas) {
            this.canvas = canvas;
            this.ctx = canvas.getContext('2d');
            this.pieces = [];
            this.running = false;
            this.frame = null;
            this.last = 0;

            this.resize = this.resize.bind(this);
            this.tick = this.tick.bind(this);
            this.resize();
            window.addEventListener('resize', this.resize);
        }

        resize() {
            const dpr = Math.min(2, window.devicePixelRatio || 1);
            this.canvas.width = Math.floor(window.innerWidth * dpr);
            this.canvas.height = Math.floor(window.innerHeight * dpr);
            this.canvas.style.width = window.innerWidth + 'px';
            this.canvas.style.height = window.innerHeight + 'px';
            this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            this.width = window.innerWidth;
            this.height = window.innerHeight;
        }

        countFor(intensity) {
            return COUNTS[intensity] || COUNTS.balanced;
        }

        burstStart(intensity, bounds) {
            this.burst(intensity, bounds, '#ec4899', 0.55);
        }

        burstWin(intensity, bounds, color) {
            this.burst(intensity, bounds, color || '#38bdf8', 1);
        }

        burst(intensity, bounds, color, energy) {
            const box = bounds && bounds.width > 0
                ? bounds
                : { left: 0, top: 0, width: this.width, height: this.height * 0.5 };
            const count = this.countFor(intensity);
            const palette = [color, color, color, '#ffffff', '#facc15'];
            for (let i = 0; i < count; i++) {
                const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.4;
                const speed = (3 + Math.random() * 7) * (0.7 + energy * 0.6);
                this.pieces.push({
                    x: box.left + box.width * (0.15 + Math.random() * 0.7),
                    y: box.top + box.height * (0.1 + Math.random() * 0.35),
                    vx: Math.cos(angle) * speed,
                    vy: Math.sin(angle) * speed,
                    gravity: 0.13 + Math.random() * 0.07,
                    drag: 0.988,
                    size: 3 + Math.random() * 7,
                    spin: (Math.random() - 0.5) * 0.3,
                    rotation: Math.random() * Math.PI,
                    color: palette[Math.floor(Math.random() * palette.length)],
                    shape: (() => { const r = Math.random(); return r < 0.15 ? 'star' : r < 0.35 ? 'hex' : r < 0.65 ? 'ribbon' : 'disc'; })(),
                    life: 0,
                    maxLife: 110 + Math.random() * 90
                });
            }
            this.startLoop();
        }

        startLoop() {
            if (this.running) return;
            this.running = true;
            this.last = performance.now();
            this.frame = requestAnimationFrame(this.tick);
        }

        tick(now) {
            const dt = Math.min(2.5, (now - this.last) / 16.67);
            this.last = now;
            const ctx = this.ctx;
            ctx.clearRect(0, 0, this.width, this.height);

            for (let i = this.pieces.length - 1; i >= 0; i--) {
                const p = this.pieces[i];
                p.life += dt;
                p.vx *= Math.pow(p.drag, dt);
                p.vy = p.vy * Math.pow(p.drag, dt) + p.gravity * dt;
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                p.rotation += p.spin * dt;

                const fade = Math.max(0, 1 - p.life / p.maxLife);
                if (fade <= 0 || p.y > this.height + 40) {
                    this.pieces.splice(i, 1);
                    continue;
                }

                ctx.save();
                ctx.globalAlpha = Math.min(1, fade * 1.4);
                ctx.translate(p.x, p.y);
                ctx.rotate(p.rotation);
                ctx.fillStyle = p.color;

                if (p.shape === 'star') {
                    const s = p.size * 0.8;
                    ctx.beginPath();
                    ctx.moveTo(0, -s);
                    ctx.quadraticCurveTo(0, 0, s, 0);
                    ctx.quadraticCurveTo(0, 0, 0, s);
                    ctx.quadraticCurveTo(0, 0, -s, 0);
                    ctx.quadraticCurveTo(0, 0, 0, -s);
                    ctx.fill();
                } else if (p.shape === 'ribbon') {
                    ctx.fillRect(-p.size * 0.35, -p.size, p.size * 0.7, p.size * 2);
                } else if (p.shape === 'hex') {
                    ctx.beginPath();
                    for (let i = 0; i < 6; i++) {
                        const a = (Math.PI / 3) * i + Math.PI / 6;
                        const hx = Math.cos(a) * p.size * 0.75;
                        const hy = Math.sin(a) * p.size * 0.75;
                        if (i === 0) ctx.moveTo(hx, hy); else ctx.lineTo(hx, hy);
                    }
                    ctx.closePath();
                    ctx.fill();
                } else {
                    ctx.beginPath();
                    ctx.arc(0, 0, p.size * 0.45, 0, Math.PI * 2);
                    ctx.fill();
                }
                ctx.restore();
            }

            if (this.pieces.length > 0) {
                this.frame = requestAnimationFrame(this.tick);
            } else {
                this.running = false;
                ctx.clearRect(0, 0, this.width, this.height);
            }
        }

        clear() {
            this.pieces = [];
            if (this.frame) cancelAnimationFrame(this.frame);
            this.frame = null;
            this.running = false;
            this.ctx.clearRect(0, 0, this.width, this.height);
        }
    }

    global.CelebrationCanvas = CelebrationCanvas;
})(window);

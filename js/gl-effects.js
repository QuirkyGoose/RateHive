/* RateHive optional GPU effects layer (WebGL 1).
 *
 * Four effects, all off by default and all additive to the CSS/SVG engines:
 *
 *   fluid     real fluid in the option bars. One shader draws every bar's
 *             dark glass track and a liquid body with a wave surface, caustics
 *             and bubbles, driven by a per-bar slosh spring that is kicked by
 *             the same fill deltas the CSS path uses. The canvas sits inside
 *             .rh-stage behind .rh-bars, so DOM text stays on top and legible.
 *   post      a real post chain on the GL layer: the fluid (or the FX canvas)
 *             renders to an FBO texture, then bloom, chromatic aberration,
 *             heat haze and film grain grade it on the way to the screen.
 *   confetti  GPU 3D confetti: perspective quads tumbling on three axes with
 *             two-sided lighting, replacing the 2D canvas bursts when on.
 *   objects   a real 3D crown mesh (band, five spikes, gem tips) with diffuse
 *             and specular lighting that glides between leaders on a spring,
 *             replacing the SVG crown while on.
 *
 * Design rules (see GPU-EFFECTS.md):
 *   - Render on demand. Nothing runs at rest: the fluid loop stops once the
 *     fill and slosh springs have settled, and the FX loop stops once the
 *     crown is at rest and the last confetti piece is gone. Idle cost is zero
 *     rAF callbacks, not a low-frame-rate loop.
 *   - `auto` probes the renderer and stays on the CSS path under software
 *     rasterisers (SwiftShader / llvmpipe), where WebGL is slower than the
 *     DOM path. `lite` and `full` are explicit overrides that force the GPU
 *     path even there, which is also how the test suite exercises it.
 *   - Transparent by construction: every shader writes premultiplied alpha
 *     and leaves pixels outside its own geometry at alpha 0, so a transparent
 *     OBS Browser Source never gets a full-screen tint over the gameplay.
 *   - Any failure (no WebGL, shader error, context loss) flips the root's
 *     data-gl-* attributes back off, which restores the CSS fill and the SVG
 *     crown instantly. The CSS engines are never modified.
 *
 * Public surface: window.RateHiveGL (class), window.rateHiveGL (instance,
 * set by overlay.js). The engine drives it through attach(), configure(),
 * kick(), crownTo()/crownHide(), burstStart()/burstWin()/clearConfetti(),
 * clear(), and reads wantsConfetti()/wantsObjects().
 */
(function (global) {
    'use strict';

    // Twitch predictions carry 2-10 outcomes. The fluid shader draws one
    // track/liquid pair per outcome, so the cap has to cover all ten or the
    // last rows lose their GPU fill while CSS hides the DOM fill.
    const MAX_BARS = 10;
    const MAX_ATTRIBS = 8;
    const FX_MAX_PARTICLES = 320;
    const FX_STRIDE = 15;               // center3 + corner2 + dims3 + rot3 + color4
    const COUNTS = { subtle: 55, balanced: 130, party: 230 };
    // Minimum wall-clock gap between two GPU animation frames when nothing
    // explicitly asked for a redraw (see _tick). 12ms caps the loop at ~80Hz,
    // so 120/144Hz panels step every second vsync instead of every one.
    const MIN_FRAME_MS = 12;
    // Idle shimmer cadence: once the slosh has settled the fluid keeps its
    // ambient wave / caustic / bubble drift alive (as the CSS liquid does at
    // rest) instead of stopping dead on the last slosh frame. The drift is
    // slow (wave tile 18s, bubbles 11s), so 15fps reads identical to 30fps -
    // and every idle present of a stage-sized WebGL canvas costs the OBS
    // compositor a full-screen texture copy + blend, which was the source of
    // the steady-state stuttering with the GPU layer on.
    const AMBIENT_FRAME_MS = 66;
    // Hard budget for the idle shimmer: after this many ambient-only frames
    // the loop parks entirely (zero rAF callbacks until the next kick /
    // resize / visibility change). uTime only advances on presented frames,
    // so the drift simply resumes where it stopped - nothing jumps.
    const AMBIENT_MAX_FRAMES = 240;
    const SOFTWARE_RE = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|mesa offscreen/i;
    const MODES = ['off', 'auto', 'lite', 'full'];

    /* ---------------------------------------------------------------------
       Small helpers
       --------------------------------------------------------------------- */

    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

    function parseColor(str) {
        const s = String(str || '').trim();
        let m = /^#([0-9a-f]{3})$/i.exec(s);
        if (m) {
            return [
                parseInt(m[1][0], 16) * 17 / 255,
                parseInt(m[1][1], 16) * 17 / 255,
                parseInt(m[1][2], 16) * 17 / 255
            ];
        }
        m = /^#([0-9a-f]{6})$/i.exec(s);
        if (m) {
            const n = parseInt(m[1], 16);
            return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
        }
        m = /^rgba?\(([^)]+)\)/i.exec(s);
        if (m) {
            const parts = m[1].split(',').map(v => parseFloat(v));
            return [
                clamp((parts[0] || 0) / 255, 0, 1),
                clamp((parts[1] || 0) / 255, 0, 1),
                clamp((parts[2] || 0) / 255, 0, 1)
            ];
        }
        return [0.925, 0.286, 0.6];
    }

    function createGL(canvas) {
        const opts = {
            alpha: true,
            premultipliedAlpha: true,
            antialias: false,
            depth: false,
            stencil: false,
            preserveDrawingBuffer: false,
            powerPreference: 'high-performance',
            failIfMajorPerformanceCaveat: false
        };
        try {
            return canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts) || null;
        } catch (error) {
            return null;
        }
    }

    // Probe on a throwaway canvas, then release the context immediately: a
    // probe must not eat one of the browser's few WebGL context slots.
    function probeGPU() {
        const canvas = document.createElement('canvas');
        canvas.width = 2;
        canvas.height = 2;
        const gl = createGL(canvas);
        if (!gl) return { ok: false, renderer: '', software: false, reason: 'no-webgl' };
        let renderer = '';
        try {
            const ext = gl.getExtension('WEBGL_debug_renderer_info');
            if (ext) renderer = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '';
            if (!renderer) renderer = gl.getParameter(gl.RENDERER) || '';
        } catch (error) {
            /* Renderer strings are best-effort only. */
        }
        renderer = String(renderer || 'Unknown renderer');
        const software = SOFTWARE_RE.test(renderer);
        try {
            const lose = gl.getExtension('WEBGL_lose_context');
            if (lose) lose.loseContext();
        } catch (error) {
            /* Not every build ships WEBGL_lose_context. */
        }
        return { ok: true, renderer, software, reason: '' };
    }

    function compileShader(gl, type, source) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            const log = gl.getShaderInfoLog(shader) || 'unknown compile error';
            gl.deleteShader(shader);
            throw new Error('RateHiveGL shader compile failed: ' + log);
        }
        return shader;
    }

    function makeProgram(gl, vsSource, fsSource) {
        const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
        const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
        const program = gl.createProgram();
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            const log = gl.getProgramInfoLog(program) || 'unknown link error';
            gl.deleteProgram(program);
            throw new Error('RateHiveGL program link failed: ' + log);
        }
        const aCache = {};
        const uCache = {};
        return {
            program,
            a(name) {
                if (!(name in aCache)) aCache[name] = gl.getAttribLocation(program, name);
                return aCache[name];
            },
            u(name) {
                if (!(name in uCache)) uCache[name] = gl.getUniformLocation(program, name);
                return uCache[name];
            }
        };
    }

    function resetAttribs(gl) {
        for (let i = 0; i < MAX_ATTRIBS; i += 1) {
            try { gl.disableVertexAttribArray(i); } catch (error) { /* ignore */ }
        }
    }

    function makeQuad(gl) {
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        return buf;
    }

    function bindQuad(gl, prog, buf) {
        const loc = prog.a('aPos');
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        if (loc >= 0) {
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
        }
    }

    function ensureTarget(gl, owner, w, h) {
        if (!owner.tex) {
            owner.tex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, owner.tex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        }
        if (!owner.fbo) {
            owner.fbo = gl.createFramebuffer();
        }
        gl.bindTexture(gl.TEXTURE_2D, owner.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, owner.fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, owner.tex, 0);
        const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        if (status !== gl.FRAMEBUFFER_COMPLETE) {
            throw new Error('RateHiveGL framebuffer incomplete: 0x' + status.toString(16));
        }
        owner.w = w;
        owner.h = h;
    }

    /* ---------------------------------------------------------------------
       Shaders
       --------------------------------------------------------------------- */

    const QUAD_VS = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
    vUv = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos, 0.0, 1.0);
}`;

    // Fluid bars. px is top-left-origin canvas pixels, matching DOM rects.
    const FLUID_FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 uRes;
uniform float uTime;
uniform float uCount;
uniform float uStrength;
uniform vec4 uRect[10];   // x, y, w, h
uniform vec3 uColor[10];  // base colour
uniform vec4 uState[10];  // fill 0..1, slosh -1..1, seed, vertical flag

float sdRoundBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + vec2(r);
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

void main() {
    vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
    vec4 acc = vec4(0.0);
    for (int i = 0; i < 10; i++) {
        if (float(i) < uCount) {
            vec4 rect = uRect[i];
            if (rect.z >= 2.0 && rect.w >= 2.0) {
                vec2 halfSize = rect.zw * 0.5;
                float radius = min(halfSize.x, halfSize.y);
                float dBox = sdRoundBox(px - (rect.xy + halfSize), halfSize, radius);
                float inBox = 1.0 - smoothstep(-1.0, 0.75, dBox);
                if (inBox > 0.002) {
                    vec3 baseCol = uColor[i];
                    vec4 st = uState[i];
                    float fill = clamp(st.x, 0.0, 1.0);
                    float slosh = clamp(st.y, -1.5, 1.5);
                    float seed = st.z;
                    float vertical = st.w;

                    float s;        // > 0 inside the liquid, < 0 on the empty side
                    float extent;   // distance from the surface to the far end
                    if (vertical > 0.5) {
                        float x = (px.x - rect.x) / rect.z;
                        float amp = (1.6 + rect.z * 0.022) * (0.35 + abs(slosh) * 1.1) * uStrength;
                        float level = rect.y + rect.w - rect.w * fill;
                        float surf = level
                            + amp * sin(x * 8.5 + uTime * 2.1 + seed * 6.0)
                            + amp * 0.45 * sin(x * 17.0 - uTime * 1.35 + seed * 2.7)
                            + slosh * rect.w * 0.16 * (x - 0.5) * 2.0;
                        s = px.y - surf;
                        extent = rect.w * fill;
                    } else {
                        float y = (px.y - rect.y) / rect.w;
                        float amp = (1.6 + rect.w * 0.055) * (0.35 + abs(slosh) * 1.1) * uStrength;
                        float level = rect.x + rect.z * fill;
                        float surf = level
                            + amp * sin(y * 7.5 + uTime * 2.0 + seed * 5.0)
                            + amp * 0.45 * sin(y * 15.0 - uTime * 1.3 + seed * 2.1)
                            + slosh * rect.z * 0.035 * (y - 0.5) * 2.0;
                        s = surf - px.x;
                        extent = rect.z * fill;
                    }

                    float liquid = smoothstep(-0.9, 0.9, s);
                    float depth = clamp(s / max(extent, 1.0), 0.0, 1.0);
                    float band = exp(-abs(s) * 0.55) * uStrength;
                    float glow = exp(-abs(s) * 0.10) * 0.28 * uStrength;

                    float caust = 0.5 + 0.5 * sin(px.x * 0.047 + px.y * 0.029 + uTime * 1.7 + seed * 9.0)
                                      * sin(px.y * 0.053 - uTime * 1.15 + px.x * 0.017 + seed * 3.1);
                    float bubble = pow(max(sin(px.x * 0.08 + px.y * 0.13 + uTime * 1.6 + seed * 11.0), 0.0), 22.0)
                                 * (1.0 - depth);

                    vec3 light = min(baseCol * 1.32 + vec3(0.10), vec3(1.0));
                    vec3 dark = baseCol * 0.46;
                    vec3 body = mix(light, dark, depth);
                    body += baseCol * caust * 0.20 * (1.0 - depth * 0.55);
                    body += vec3(1.0) * bubble * 0.35;
                    body = mix(body, vec3(1.0), clamp(band, 0.0, 1.0) * 0.55);
                    float rim = smoothstep(0.0, 6.0, -dBox);
                    body *= 0.74 + 0.26 * rim;

                    // The dark glass track the CSS capsule painted, now in the
                    // shader so the row itself can stay transparent.
                    vec3 track = vec3(0.039, 0.047, 0.063);
                    float trackA = 0.58;

                    vec3 liquidRgb = mix(baseCol * 0.9, body, liquid);
                    float liquidA = clamp(liquid * 0.94 + glow * (1.0 - liquid), 0.0, 1.0);
                    vec4 prem = vec4(liquidRgb * liquidA + track * trackA * (1.0 - liquidA),
                                     liquidA + trackA * (1.0 - liquidA));
                    prem *= inBox;
                    acc = acc + prem * (1.0 - acc.a);
                }
            }
        }
    }
    gl_FragColor = clamp(acc, 0.0, 1.0);
}`;

    // Post chain: heat haze -> chromatic aberration -> bloom -> grain.
    // Samples premultiplied RGBA, outputs premultiplied RGBA. uStrength = 0
    // makes it an exact passthrough (the "post off" path reuses it).
    // uScale shrinks every offset with the target (1 = full-size 50px bars,
    // ~0.45 = the 22px edge-strip capsules) so the same chain does not turn
    // into a rainbow fringe + bloom halo on tiny bars. uMask = 1 clips the
    // result to the source silhouette so nothing paints outside the capsules.
    const POST_FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D uTex;
uniform vec2 uRes;
uniform float uTime;
uniform float uStrength;
uniform float uFull;
uniform float uScale;
uniform float uMask;
varying vec2 vUv;

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

void main() {
    vec2 uv = vUv;
    vec2 centered = uv - 0.5;
    float dist = length(centered * vec2(uRes.x / uRes.y, 1.0)) * 1.2;
    float s2 = uScale * uScale;

    float haze = sin(uv.y * 46.0 + uTime * 2.3) * sin(uv.x * 31.0 - uTime * 1.7);
    float haze2 = cos(uv.x * 38.0 + uTime * 1.9);
    vec2 huv = uv + vec2(haze * 0.0009, haze2 * 0.0007) * uStrength * (0.4 + 0.6 * uFull) * uScale;

    // RGB split needs a few pixels of room to read as refraction; on 22px
    // capsules even a sub-pixel split tints the 1px surface highlight green,
    // so it fades out below full bar height.
    float caFade = smoothstep(0.55, 0.95, uScale);
    float ca = (0.0012 + 0.0022 * dist) * uStrength * (0.25 + 0.75 * uFull) * caFade;
    vec2 dir = normalize(centered + vec2(1e-5));
    vec4 c0 = texture2D(uTex, huv);
    vec4 cR = texture2D(uTex, huv + dir * ca);
    vec4 cB = texture2D(uTex, huv - dir * ca);
    vec4 base = vec4(cR.r, c0.g, cB.b, max(c0.a, max(cR.a, cB.a)));

    vec4 bloom = vec4(0.0);
    float taps = 0.0;
    for (int i = 0; i < 8; i++) {
        float w = 1.0;
        if (i >= 4 && uFull < 0.5) w = 0.0;
        if (w > 0.5) {
            float a = float(i) * 0.785398 + 0.4;
            float r = (4.0 + 2.0 * float(i - (i / 2) * 2)) * (1.0 + uStrength * 0.5) * uScale;
            vec2 off = vec2(cos(a), sin(a)) * vec2(1.0 / uRes.x, 1.0 / uRes.y) * r;
            vec4 s = texture2D(uTex, huv + off);
            bloom += vec4(max(s.rgb - 0.16, 0.0), s.a * 0.35);
            taps += 1.0;
        }
    }
    bloom /= max(taps, 1.0);
    vec4 col = base + bloom * (0.55 * uStrength) * mix(0.35, 1.0, uScale);

    float grain = (hash21(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * 0.10 * uStrength * s2;
    col.rgb += vec3(grain) * col.a;

    // Clip to the fluid's own coverage: bloom / CA / haze must never leak into
    // the transparent gutter around the capsules (that was the halo "frame").
    if (uMask > 0.5) {
        float cover = texture2D(uTex, uv).a;
        col *= smoothstep(0.03, 0.25, cover);
    }
    gl_FragColor = clamp(col, 0.0, 1.0);
}`;

    // 3D confetti: each particle is a quad rotated on three axes in the vertex
    // shader, perspective-projected, and lit two-sided so tumbling pieces flash.
    const CONFETTI_VS = `
attribute vec3 aCenter;
attribute vec2 aCorner;
attribute vec3 aDims;   // halfW, halfH, shape
attribute vec3 aRot;    // rx, ry, rz
attribute vec4 aColor;
uniform vec2 uRes;
uniform float uFocal;
varying vec2 vCorner;
varying vec4 vColor;
varying float vShade;
varying float vShape;

mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1., 0., 0., 0., c, -s, 0., s, c); }
mat3 rotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0., s, 0., 1., 0., -s, 0., c); }
mat3 rotZ(float a) { float c = cos(a), s = sin(a); return mat3(c, -s, 0., s, c, 0., 0., 0., 1.); }

void main() {
    vec3 local = vec3(aCorner.x * aDims.x, aCorner.y * aDims.y, 0.0);
    mat3 R = rotZ(aRot.z) * rotY(aRot.y) * rotX(aRot.x);
    vec3 world = R * local;
    vec3 n = R * vec3(0.0, 0.0, 1.0);
    float persp = uFocal / (uFocal + aCenter.z);
    vec2 screen = aCenter.xy + world.xy * persp;
    vec2 clip = (screen / uRes) * 2.0 - 1.0;
    gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
    vCorner = aCorner;
    vShape = aDims.z;
    float light = dot(n, normalize(vec3(-0.35, -0.5, 0.78)));
    vShade = 0.42 + 0.58 * abs(light);
    vColor = aColor;
}`;

    const CONFETTI_FS = `
precision mediump float;
varying vec2 vCorner;
varying vec4 vColor;
varying float vShade;
varying float vShape;
void main() {
    vec2 p = vCorner;
    float mask = 0.0;
    if (vShape < 0.5) {
        mask = 1.0;
    } else if (vShape < 1.5) {
        mask = 1.0 - smoothstep(0.75, 1.0, length(p));
    } else if (vShape < 2.5) {
        vec2 q = abs(p);
        float h = max(q.x * 0.866 + q.y * 0.5, q.y);
        mask = 1.0 - smoothstep(0.78, 0.98, h);
    } else {
        vec2 q = abs(p);
        float d = sqrt(q.x) + sqrt(q.y);
        mask = 1.0 - smoothstep(1.02, 1.22, d);
    }
    if (mask <= 0.01) discard;
    vec3 col = vColor.rgb * vShade;
    gl_FragColor = vec4(col * vColor.a * mask, vColor.a * mask);
}`;

    // 3D crown: band, five spikes and gem tips, lit with a key light and a
    // tight specular. Local space is roughly x/z in [-0.4, 0.4], y in [-0.32, 0.36].
    const CROWN_VS = `
attribute vec3 aPos;
attribute vec3 aNorm;
uniform vec2 uRes;
uniform vec2 uAnchor;
uniform float uScale;
uniform float uSpin;
uniform float uTilt;
uniform float uAlpha;
uniform vec3 uLight;
varying float vShade;
varying float vSpec;
varying float vAlpha;
varying float vUp;

mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1., 0., 0., 0., c, -s, 0., s, c); }
mat3 rotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0., s, 0., 1., 0., -s, 0., c); }

void main() {
    mat3 R = rotX(uTilt) * rotY(uSpin);
    vec3 p = R * aPos;
    vec3 n = normalize(R * aNorm);
    float persp = 1.0 / (1.0 + p.z * 0.35);
    vec2 screen = uAnchor + vec2(p.x, -p.y) * uScale * persp;
    vec2 clip = (screen / uRes) * 2.0 - 1.0;
    gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
    float d = abs(dot(n, normalize(uLight)));
    vShade = 0.30 + 0.70 * d;
    vec3 h = normalize(normalize(uLight) + vec3(0.0, 0.0, 1.0));
    vSpec = pow(abs(dot(n, h)), 26.0);
    vAlpha = uAlpha;
    vUp = clamp((aPos.y + 0.32) / 0.68, 0.0, 1.0);
}`;

    const CROWN_FS = `
precision mediump float;
uniform vec3 uGem;
varying float vShade;
varying float vSpec;
varying float vAlpha;
varying float vUp;
void main() {
    vec3 gold = mix(vec3(0.66, 0.40, 0.08), vec3(1.0, 0.86, 0.42), vShade);
    vec3 col = mix(gold, uGem, smoothstep(0.80, 1.0, vUp) * 0.6);
    col += vec3(1.0, 0.96, 0.82) * vSpec * 0.85;
    gl_FragColor = vec4(col * vAlpha, vAlpha);
}`;

    /* ---------------------------------------------------------------------
       3D crown mesh (built once)
       --------------------------------------------------------------------- */

    function buildCrownMesh() {
        const verts = [];
        const tri = (a, b, c) => {
            const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
            const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
            let nx = uy * vz - uz * vy;
            let ny = uz * vx - ux * vz;
            let nz = ux * vy - uy * vx;
            const len = Math.hypot(nx, ny, nz) || 1;
            nx /= len; ny /= len; nz /= len;
            verts.push(
                a[0], a[1], a[2], nx, ny, nz,
                b[0], b[1], b[2], nx, ny, nz,
                c[0], c[1], c[2], nx, ny, nz
            );
        };

        const R = 0.36;
        const segs = 16;
        const y0 = -0.32;
        const y1 = -0.08;
        for (let i = 0; i < segs; i += 1) {
            const a0 = (i / segs) * Math.PI * 2;
            const a1 = ((i + 1) / segs) * Math.PI * 2;
            const p0 = [Math.cos(a0) * R, y0, Math.sin(a0) * R];
            const p1 = [Math.cos(a1) * R, y0, Math.sin(a1) * R];
            const p2 = [Math.cos(a1) * R, y1, Math.sin(a1) * R];
            const p3 = [Math.cos(a0) * R, y1, Math.sin(a0) * R];
            tri(p0, p1, p2);
            tri(p0, p2, p3);
            tri([0, y0, 0], p1, p0);
            tri([0, y1, 0], p3, p2);
        }

        const spikes = 5;
        for (let k = 0; k < spikes; k += 1) {
            const a = (k / spikes) * Math.PI * 2;
            const w = 0.20;
            const b0 = [Math.cos(a - w) * R, y1, Math.sin(a - w) * R];
            const b1 = [Math.cos(a + w) * R, y1, Math.sin(a + w) * R];
            const mid = [Math.cos(a) * R * 1.02, y1, Math.sin(a) * R * 1.02];
            const apex = [Math.cos(a) * R * 0.95, 0.30, Math.sin(a) * R * 0.95];
            tri(b0, apex, mid);
            tri(mid, apex, b1);
            tri(b0, b1, apex);

            const g = 0.055;
            const top = [apex[0], apex[1] + g, apex[2]];
            const bot = [apex[0], apex[1] - g * 0.4, apex[2]];
            const ring = [];
            for (let j = 0; j < 4; j += 1) {
                const ja = (j / 4) * Math.PI * 2 + 0.4;
                ring.push([apex[0] + Math.cos(ja) * g, apex[1] + g * 0.2, apex[2] + Math.sin(ja) * g]);
            }
            for (let j = 0; j < 4; j += 1) {
                const r0 = ring[j];
                const r1 = ring[(j + 1) % 4];
                tri(top, r0, r1);
                tri(bot, r1, r0);
            }
        }

        return { data: new Float32Array(verts), count: verts.length / 6 };
    }

    /* ---------------------------------------------------------------------
       RateHiveGL
       --------------------------------------------------------------------- */

    class RateHiveGL {
        constructor(root) {
            this.root = root || null;
            this.engine = null;
            this.fluid = null;
            this.fx = null;
            this.requested = 'off';
            this.mode = 'off';
            this.strength = 1;
            this.features = { fluid: false, post: false, confetti: false, objects: false };
            this.frames = 0;
            this._probeInfo = null;
            this._contextLost = false;
            this._lastConfig = null;
            this._running = false;
            this._raf = 0;
            this._last = 0;
            this._lastDraw = 0;
            this._fluidAmbient = false;
            this._ambientOnly = false;
            this._ambientFrames = 0;
            this._reducedMotion = null;
            this._tickCount = 0;
            this._fluidDirty = false;
            this._fxDirty = false;
            this._measureDirty = true;
            // End timestamp of the ranked-layout follow window (see
            // followLayout). 0 = not following.
            this._followUntil = 0;
            this._error = '';

            this._onVisibility = () => {
                if (global.document && !global.document.hidden) this.kick();
            };
            this._onResize = () => {
                this._fluidDirty = true;
                this._fxDirty = true;
                this._measureDirty = true;
                if (this.isActive) this._ensureLoop();
            };
            if (global.document && global.document.addEventListener) {
                global.document.addEventListener('visibilitychange', this._onVisibility);
            }
            if (global.addEventListener) {
                global.addEventListener('resize', this._onResize);
            }
        }

        static probe() {
            return probeGPU();
        }

        get isActive() {
            return this.mode === 'lite' || this.mode === 'full';
        }

        get state() {
            const info = this._probeInfo;
            return {
                requested: this.requested,
                mode: this.mode,
                active: this.isActive,
                renderer: info ? info.renderer : '',
                software: info ? info.software : false,
                features: Object.assign({}, this.features),
                running: this._running,
                // True while only the low-rate idle fluid shimmer is running
                // (slosh settled, no FX motion): the loop is alive at ~30fps.
                ambient: this._ambientOnly,
                frames: this.frames,
                fluidFrames: this.fluid ? this.fluid.frames : 0,
                fxFrames: this.fx ? this.fx.frames : 0,
                fluidRunning: !!(this.fluid && this.fluid.wasMoving),
                particles: this.fx ? this.fx.particles.length : 0,
                crownVisible: !!(this.fx && this.fx.crown.visible),
                // Size of the scissored FX box (backing px) last presented.
                fxBox: this.fx && this.fx.lastBox
                    ? [this.fx.lastBox.x1 - this.fx.lastBox.x0, this.fx.lastBox.y1 - this.fx.lastBox.y0]
                    : null,
                bars: this.fluid ? this.fluid.barCount : 0,
                contextLost: this._contextLost,
                error: this._error
            };
        }

        attach(engine) {
            this.engine = engine;
        }

        wantsConfetti() {
            return Boolean(this.isActive && this.features.confetti && this.fx);
        }

        wantsObjects() {
            return Boolean(this.isActive && this.features.objects && this.fx);
        }

        /* ---- configuration ------------------------------------------- */

        configure(config) {
            const c = config || {};
            const requested = MODES.includes(c.glEffects) ? c.glEffects : 'off';
            const strength = clamp(Number(c.glStrength) || 0, 0, 1.5);
            const fluidPref = c.glFluid !== false;
            const postPref = c.glPost !== false;
            const confettiPref = c.glConfetti !== false;
            const objectsPref = c.glObjects !== false;
            const reduced = Boolean(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);

            this._lastConfig = {
                glEffects: requested,
                glStrength: strength,
                glFluid: fluidPref,
                glPost: postPref,
                glConfetti: confettiPref,
                glObjects: objectsPref
            };

            let mode = 'off';
            if (requested !== 'off') {
                if (reduced) {
                    mode = 'reduced';
                } else {
                    if (!this._probeInfo) this._probeInfo = probeGPU();
                    if (!this._probeInfo.ok) mode = 'fallback';
                    else if (requested === 'auto') mode = this._probeInfo.software ? 'fallback' : 'full';
                    else mode = requested;
                }
            }
            if (this._contextLost && mode !== 'off') mode = 'lost';

            const active = mode === 'lite' || mode === 'full';
            const features = {
                fluid: active && fluidPref,
                post: active && postPref,
                confetti: active && mode === 'full' && confettiPref,
                objects: active && mode === 'full' && objectsPref
            };

            const sameMode = this.mode === mode
                && this.features.fluid === features.fluid
                && this.features.post === features.post
                && this.features.confetti === features.confetti
                && this.features.objects === features.objects;

            this.requested = requested;
            this.mode = mode;
            this.strength = strength;
            this.features = features;
            this._error = '';

            if (features.fluid) {
                if (!this._ensureFluid()) {
                    features.fluid = false;
                    this.features = features;
                }
            } else {
                this._destroyFluid();
            }

            if (features.confetti || features.objects) {
                if (!this._ensureFx()) {
                    features.confetti = false;
                    features.objects = false;
                    this.features = features;
                }
            } else {
                this._destroyFx();
            }

            if (active && !this.fluid && !this.fx) {
                this.mode = 'fallback';
                this.features = { fluid: false, post: false, confetti: false, objects: false };
            }

            this._applyDatasets();

            if (sameMode && !this._fluidDirty && !this._fxDirty && this._running) {
                // Strength changed only: force one redraw with the new value.
                this._fluidDirty = true;
                this._fxDirty = true;
                return;
            }
            this._fluidDirty = true;
            this._fxDirty = true;
            this._measureDirty = true;
            if (this.isActive) this._ensureLoop();
        }

        _applyDatasets() {
            const r = this.root;
            if (!r || !r.dataset) return;
            r.dataset.gl = this.mode;
            r.dataset.glFluid = this.features.fluid ? 'on' : 'off';
            r.dataset.glPost = this.features.post ? 'on' : 'off';
            r.dataset.glConfetti = this.features.confetti ? 'on' : 'off';
            r.dataset.glObjects = this.features.objects ? 'on' : 'off';
        }

        _fail(error) {
            this._error = String((error && error.message) || error || 'unknown error');
            this._running = false;
            if (this._raf) {
                cancelAnimationFrame(this._raf);
                this._raf = 0;
            }
            this._destroyFluid();
            this._destroyFx();
            this.mode = 'fallback';
            this.features = { fluid: false, post: false, confetti: false, objects: false };
            this._applyDatasets();
        }

        _onContextLost() {
            this._contextLost = true;
            this._running = false;
            if (this._raf) {
                cancelAnimationFrame(this._raf);
                this._raf = 0;
            }
            // Fall back to the CSS path immediately: the DOM fill and SVG
            // crown reappear because their data-gl attributes switch off.
            this.features = { fluid: false, post: false, confetti: false, objects: false };
            this.mode = 'lost';
            this._applyDatasets();
        }

        _onContextRestored() {
            this._contextLost = false;
            this._destroyFluid();
            this._destroyFx();
            this.mode = 'off';
            if (this._lastConfig) this.configure(this._lastConfig);
        }

        /* ---- context / canvas lifecycle ------------------------------ */

        _ensureFluid() {
            if (this.fluid) return true;
            if (!this.engine || !this.engine.stage) return false;
            const canvas = document.createElement('canvas');
            canvas.className = 'rh-gl-fluid-canvas';
            canvas.setAttribute('aria-hidden', 'true');
            const gl = createGL(canvas);
            if (!gl) return false;
            try {
                const prog = makeProgram(gl, QUAD_VS, FLUID_FS);
                const postProg = makeProgram(gl, QUAD_VS, POST_FS);
                const owner = {
                    canvas,
                    gl,
                    loseExt: gl.getExtension('WEBGL_lose_context'),
                    prog,
                    postProg,
                    quadBuf: makeQuad(gl),
                    tex: null,
                    fbo: null,
                    w: 0,
                    h: 0,
                    dpr: 1,
                    cssW: 0,
                    cssH: 0,
                    bars: null,
                    recollect: true,
                    ro: null,
                    time: 0,
                    frames: 0,
                    barCount: 0,
                    hasContent: false,
                    wasMoving: false,
                    sims: new Map(),
                    rects: new Float32Array(MAX_BARS * 4),
                    colors: new Float32Array(MAX_BARS * 3),
                    states: new Float32Array(MAX_BARS * 4)
                };
                canvas.addEventListener('webglcontextlost', event => {
                    event.preventDefault();
                    // A context we deliberately released in _destroyFluid must
                    // not flip the overlay into the lost state.
                    if (this.fluid !== owner) return;
                    this._onContextLost();
                });
                canvas.addEventListener('webglcontextrestored', () => {
                    if (this.fluid !== owner) return;
                    this._onContextRestored();
                });
                const stage = this.engine.stage;
                stage.insertBefore(canvas, this.engine.bars && this.engine.bars.parentNode === stage ? this.engine.bars : stage.firstChild);
                this.fluid = owner;
                this._fluidDirty = true;
                this._measureDirty = true;
                // The stage reflows (entry slide, wrap to a second row, layout
                // change) without a kick: watch the canvas box so the cached
                // geometry is refreshed instead of re-reading layout every frame.
                if (typeof global.ResizeObserver === 'function') {
                    try {
                        owner.ro = new global.ResizeObserver(() => {
                            if (this.fluid !== owner) return;
                            this._measureDirty = true;
                            this._fluidDirty = true;
                            if (this.isActive) this._ensureLoop();
                        });
                        owner.ro.observe(canvas);
                    } catch (error) { owner.ro = null; }
                }
                return true;
            } catch (error) {
                this._error = String((error && error.message) || error);
                try { canvas.remove(); } catch (e) { /* ignore */ }
                return false;
            }
        }

        _destroyFluid() {
            if (!this.fluid) return;
            const owner = this.fluid;
            this.fluid = null;
            if (owner.ro) {
                try { owner.ro.disconnect(); } catch (error) { /* ignore */ }
                owner.ro = null;
            }
            try {
                const gl = owner.gl;
                if (owner.tex) gl.deleteTexture(owner.tex);
                if (owner.fbo) gl.deleteFramebuffer(owner.fbo);
                if (owner.quadBuf) gl.deleteBuffer(owner.quadBuf);
                if (owner.prog) gl.deleteProgram(owner.prog.program);
                if (owner.postProg) gl.deleteProgram(owner.postProg.program);
                const lose = gl.getExtension('WEBGL_lose_context');
                if (lose) lose.loseContext();
            } catch (error) { /* context already gone */ }
            try { owner.canvas.remove(); } catch (error) { /* ignore */ }
        }

        _ensureFx() {
            if (this.fx) return true;
            const canvas = document.createElement('canvas');
            canvas.className = 'rh-gl-fx-canvas';
            canvas.setAttribute('aria-hidden', 'true');
            const gl = createGL(canvas);
            if (!gl) return false;
            try {
                const postProg = makeProgram(gl, QUAD_VS, POST_FS);
                const confettiProg = makeProgram(gl, CONFETTI_VS, CONFETTI_FS);
                const crownProg = makeProgram(gl, CROWN_VS, CROWN_FS);
                const mesh = buildCrownMesh();
                const crownBuf = gl.createBuffer();
                gl.bindBuffer(gl.ARRAY_BUFFER, crownBuf);
                gl.bufferData(gl.ARRAY_BUFFER, mesh.data, gl.STATIC_DRAW);
                const vbo = gl.createBuffer();
                gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
                gl.bufferData(gl.ARRAY_BUFFER, FX_MAX_PARTICLES * 4 * FX_STRIDE * 4, gl.DYNAMIC_DRAW);
                const ibo = gl.createBuffer();
                gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
                gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, FX_MAX_PARTICLES * 6 * 2, gl.DYNAMIC_DRAW);

                const owner = {
                    canvas,
                    gl,
                    loseExt: gl.getExtension('WEBGL_lose_context'),
                    postProg,
                    confettiProg,
                    crownProg,
                    crownBuf,
                    crownCount: mesh.count,
                    vbo,
                    ibo,
                    quadBuf: makeQuad(gl),
                    vertData: new Float32Array(FX_MAX_PARTICLES * 4 * FX_STRIDE),
                    indexData: new Uint16Array(FX_MAX_PARTICLES * 6),
                    tex: null,
                    fbo: null,
                    w: 0,
                    h: 0,
                    dpr: 1,
                    cssW: 0,
                    cssH: 0,
                    lastBox: null,
                    time: 0,
                    frames: 0,
                    hasContent: false,
                    idle: false,
                    particles: [],
                    crown: {
                        visible: false,
                        hiding: false,
                        flying: false,
                        x: 0,
                        y: 0,
                        vx: 0,
                        vy: 0,
                        tx: 0,
                        ty: 0,
                        scale: 1,
                        sv: 0,
                        spin: 0,
                        spinVel: 0,
                        alpha: 0,
                        anchorScale: 1,
                        el: null,
                        titleEl: null,
                        color: [1, 0.8, 0.25]
                    }
                };
                canvas.addEventListener('webglcontextlost', event => {
                    event.preventDefault();
                    if (this.fx !== owner) return;
                    this._onContextLost();
                });
                canvas.addEventListener('webglcontextrestored', () => {
                    if (this.fx !== owner) return;
                    this._onContextRestored();
                });
                (global.document.body || global.document.documentElement).appendChild(canvas);
                this.fx = owner;
                this._fxDirty = true;
                return true;
            } catch (error) {
                this._error = String((error && error.message) || error);
                try { canvas.remove(); } catch (e) { /* ignore */ }
                return false;
            }
        }

        _destroyFx() {
            if (!this.fx) return;
            const owner = this.fx;
            this.fx = null;
            try {
                const gl = owner.gl;
                if (owner.tex) gl.deleteTexture(owner.tex);
                if (owner.fbo) gl.deleteFramebuffer(owner.fbo);
                if (owner.quadBuf) gl.deleteBuffer(owner.quadBuf);
                if (owner.crownBuf) gl.deleteBuffer(owner.crownBuf);
                if (owner.vbo) gl.deleteBuffer(owner.vbo);
                if (owner.ibo) gl.deleteBuffer(owner.ibo);
                if (owner.postProg) gl.deleteProgram(owner.postProg.program);
                if (owner.confettiProg) gl.deleteProgram(owner.confettiProg.program);
                if (owner.crownProg) gl.deleteProgram(owner.crownProg.program);
                const lose = gl.getExtension('WEBGL_lose_context');
                if (lose) lose.loseContext();
            } catch (error) { /* context already gone */ }
            try { owner.canvas.remove(); } catch (error) { /* ignore */ }
        }

        /* ---- public actions ------------------------------------------ */

        kick() {
            if (!this.isActive) return;
            this._fluidDirty = true;
            this._fxDirty = true;
            this._measureDirty = true;
            this._ensureLoop();
        }

        // Ranked layouts glide rows to their new positions with a FLIP
        // transition (~720ms). kick() captures geometry once, before the
        // glide starts, so the fluid would otherwise stay parked under the
        // rows' old positions. Keep re-measuring and re-rendering for the
        // duration of the transition so the liquid travels with its row.
        followLayout(durationMs) {
            if (!this.isActive) return;
            const span = clamp(Number(durationMs) || 0, 0, 5000);
            if (span <= 0) return;
            const until = performance.now() + span;
            if (until > this._followUntil) this._followUntil = until;
            this._ensureLoop();
        }

        clearConfetti() {
            if (!this.fx) return;
            this.fx.particles.length = 0;
            this._fxDirty = true;
            if (this.isActive) this._ensureLoop();
        }

        clear() {
            if (this.fluid) {
                this.fluid.sims.clear();
                // Drop the cached bar list too: if the bars are gone (exit)
                // the next tick must re-collect and find none, not keep
                // shimmering a stale geometry.
                this.fluid.bars = null;
                this.fluid.recollect = true;
                this._clearFluidCanvas(this.fluid);
                this.fluid.hasContent = false;
                this.fluid.wasMoving = false;
                this._fluidAmbient = false;
            }
            if (this.fx) {
                this.fx.particles.length = 0;
                const c = this.fx.crown;
                c.visible = false;
                c.hiding = false;
                c.alpha = 0;
                this._clearFxCanvas(this.fx);
                this.fx.hasContent = false;
                this._fxIdle(this.fx, true);
            }
            this._fluidDirty = false;
            this._fxDirty = false;
        }

        burstStart(intensity, bounds) {
            return this._burst(intensity, bounds, '#ec4899', 0.55);
        }

        burstWin(intensity, bounds, color) {
            return this._burst(intensity, bounds, color || '#38bdf8', 1);
        }

        _burst(intensity, bounds, color, energy) {
            if (!this.fx || !this.features.confetti) return false;
            const fx = this.fx;
            const vw = global.innerWidth || 1280;
            const vh = global.innerHeight || 720;
            const box = bounds && bounds.width > 0
                ? bounds
                : { left: 0, top: 0, width: vw, height: vh * 0.5 };
            const count = COUNTS[intensity] || COUNTS.balanced;
            const palette = [color, color, color, '#ffffff', '#facc15'].map(parseColor);
            for (let i = 0; i < count; i += 1) {
                const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.4;
                const speed = (3.2 + Math.random() * 7.5) * (0.7 + energy * 0.6);
                // A little larger than the 2D pieces: perspective shrinks the
                // far ones, so the burst still reads at OBS scale.
                const size = 4 + Math.random() * 8;
                const r = Math.random();
                const shape = r < 0.15 ? 3 : r < 0.35 ? 2 : r < 0.68 ? 0 : 1;
                fx.particles.push({
                    x: box.left + box.width * (0.15 + Math.random() * 0.7),
                    y: box.top + box.height * (0.1 + Math.random() * 0.35),
                    z: Math.random() * 300,
                    vx: Math.cos(angle) * speed,
                    vy: Math.sin(angle) * speed,
                    vz: (Math.random() - 0.5) * 1.6,
                    gravity: 0.12 + Math.random() * 0.07,
                    drag: 0.988,
                    hw: shape === 0 ? size * 0.48 : size * 0.92,
                    hh: shape === 0 ? size * 1.1 : size * 0.92,
                    shape,
                    rx: Math.random() * Math.PI * 2,
                    ry: Math.random() * Math.PI * 2,
                    rz: Math.random() * Math.PI,
                    vrx: (Math.random() - 0.5) * 0.42,
                    vry: (Math.random() - 0.5) * 0.48,
                    vrz: (Math.random() - 0.5) * 0.34,
                    color: palette[Math.floor(Math.random() * palette.length)],
                    alpha: 1,
                    life: 0,
                    maxLife: 110 + Math.random() * 80
                });
            }
            if (fx.particles.length > FX_MAX_PARTICLES) {
                fx.particles.splice(0, fx.particles.length - FX_MAX_PARTICLES);
            }
            this._fxDirty = true;
            this._ensureLoop();
            return true;
        }

        crownTo(anchor) {
            if (!this.fx || !this.features.objects || !anchor) return;
            const fx = this.fx;
            const c = fx.crown;
            const dpr = fx.dpr || 1;
            const prevEl = c.el;
            const prevTx = c.tx;
            const prevTy = c.ty;
            c.anchorScale = anchor.scale || 1;
            if (c.el !== (anchor.el || null) || !c.titleEl || !c.titleEl.isConnected) {
                c.el = anchor.el || null;
                c.titleEl = c.el ? (c.el.querySelector('.rh-outcome-title') || c.el) : null;
            }
            const pt = this._crownAnchor(c, dpr) || { x: (anchor.x || 0) * dpr, y: (anchor.y || 0) * dpr };
            const nx = pt.x;
            const ny = pt.y;
            const wasVisible = c.visible && !c.hiding;
            // The engine calls crownTo on every refresh for the leader. A plain
            // vote nudges the title by a pixel or two (the points text grows),
            // which is a glide, not a new reign: only a new leader or a real
            // relocation earns the spin. Spinning on every nudge kept the
            // full-viewport FX canvas redrawing for ~2s out of every 4s.
            const drift = Math.max(Math.abs(nx - prevTx), Math.abs(ny - prevTy));
            const relocated = !wasVisible || prevEl !== c.el || drift > 6;
            if (!wasVisible) {
                c.x = nx;
                c.y = ny;
                c.vx = 0;
                c.vy = 0;
                c.scale = 0.35;
                c.sv = 0;
                c.alpha = 0;
                c.spin = -0.5;
                c.spinVel = 7.5;
            } else if (relocated) {
                c.spinVel = Math.max(c.spinVel, 5.0);
            }
            c.tx = nx;
            c.ty = ny;
            let colorChanged = false;
            if (anchor.color) {
                const next = parseColor(anchor.color);
                if (!c.color || next[0] !== c.color[0] || next[1] !== c.color[1] || next[2] !== c.color[2]) {
                    colorChanged = true;
                }
                c.color = next;
            }
            c.visible = true;
            c.hiding = false;
            if (relocated || drift > 0.5) c.flying = true;
            // Only ask for a redraw when the crown actually changed. The
            // engine calls crownTo on every refresh for the leader, and a
            // refresh that leaves the title where it was is not a new frame.
            if (relocated || drift > 0.05 || colorChanged) {
                this._fxDirty = true;
                this._ensureLoop();
            }
        }

        // Target anchor in canvas pixels. When the engine hands over the bar
        // element we re-measure its title every frame instead of trusting the
        // first reading: the stage is still sliding in (or reflowing) when the
        // crown first appears, and a fixed-viewport canvas has to follow it.
        _crownAnchor(c, dpr) {
            if (!c.el || !c.el.isConnected) return null;
            if (!c.titleEl || !c.titleEl.isConnected) {
                c.titleEl = c.el.querySelector('.rh-outcome-title') || c.el;
            }
            const rect = c.titleEl.getBoundingClientRect();
            if (rect.width < 1 && rect.height < 1) return null;
            const sf = c.anchorScale || 1;
            return {
                x: (rect.left - 15 * sf) * dpr,
                y: (rect.top + rect.height / 2) * dpr
            };
        }

        crownHide() {
            const c = this.fx && this.fx.crown;
            if (!c || !c.visible) return;
            c.hiding = true;
            this._ensureLoop();
        }

        /* ---- render loop --------------------------------------------- */

        _ensureLoop() {
            if (this._running) return;
            if (global.document && global.document.hidden) return;
            this._running = true;
            // Fresh activity: restart the shimmer budget from zero.
            this._ambientOnly = false;
            this._ambientFrames = 0;
            this._last = performance.now();
            this._raf = requestAnimationFrame(t => this._tick(t));
        }

        _tick(now) {
            if (!this._running) return;
            // Lite has no FX owner, but configure()/kick() still raise the
            // shared redraw flag. Left set, it would defeat the ambient
            // frame-rate cap forever, so drop it when there is no FX pass.
            if (!this.fx || !(this.features.confetti || this.features.objects)) {
                this._fxDirty = false;
            }
            // Ranked-layout FLIP: the DOM rows keep moving under a CSS
            // translate transition after kick(), so cached geometry and the
            // crown anchor go stale. While the follow window is open treat
            // every frame as a layout frame and force a present; the last
            // frame just past the deadline lets the loop settle normally.
            const following = now < this._followUntil;
            if (following) {
                this._measureDirty = true;
                this._fluidDirty = true;
                this._fxDirty = true;
            }
            // High-refresh displays: stepping the shaders at 144Hz for a slosh
            // that reads identically at 60 just doubles the WebGL submits and
            // the compositor work on the overlay's canvases. Unless a kick or
            // resize explicitly asked for a redraw, wait for the next vsync so
            // the loop runs at <= ~80Hz (60 on 120Hz panels, 72 on 144Hz).
            // When only the idle shimmer is left the gap widens to ~30fps.
            const gap = this._ambientOnly ? AMBIENT_FRAME_MS : MIN_FRAME_MS;
            if (!this._fluidDirty && !this._fxDirty && !this._measureDirty
                && now - this._lastDraw < gap) {
                this._raf = requestAnimationFrame(t => this._tick(t));
                return;
            }
            this._lastDraw = now;
            // Clamp the step so a hitch (GC, OBS capture hiccup) cannot make
            // the springs jump a huge dt. Ambient frames keep their exact
            // elapsed time: uTime only advances on presented frames, so a
            // slow shimmer cadence slows the drift instead of skipping it.
            const rawMs = now - this._last;
            const dtMs = this._ambientOnly ? Math.max(1, rawMs) : clamp(rawMs, 1, 80);
            this._last = now;
            const dt = dtMs / 1000;
            const dtF = Math.min(2.5, dtMs / 16.667);
            let need = false;
            // Layout is only read on frames where the DOM may have changed
            // (a kick, a resize, the canvas ResizeObserver) - never per frame.
            const measure = this._measureDirty;
            this._measureDirty = false;
            this._tickCount += 1;
            this._fluidAmbient = false;
            try {
                if (this.fluid && this.features.fluid) {
                    need = this._stepFluid(dt, measure) || need;
                }
                if (this.fx && (this.features.confetti || this.features.objects)) {
                    need = this._stepFx(dt, dtF, now, measure) || need;
                }
            } catch (error) {
                this._fail(error);
                return;
            }
            this.frames += 1;
            if (following) need = true;
            const wasAmbient = this._ambientOnly;
            this._ambientOnly = !need && this._fluidAmbient;
            if (this._ambientOnly) {
                // Count consecutive shimmer frames and park the loop once the
                // budget is spent: an idle overlay then costs zero rAF
                // callbacks and zero compositor presents until something
                // actually changes. Any real activity resets the counter.
                this._ambientFrames = wasAmbient ? this._ambientFrames + 1 : 1;
                if (this._ambientFrames > AMBIENT_MAX_FRAMES) {
                    this._ambientOnly = false;
                    this._ambientFrames = 0;
                    this._running = false;
                    this._raf = 0;
                    return;
                }
            } else {
                this._ambientFrames = 0;
            }
            if (need || this._ambientOnly) {
                this._raf = requestAnimationFrame(t => this._tick(t));
            } else {
                this._running = false;
                this._raf = 0;
            }
        }

        // The shader's waves, caustics and bubbles are all driven by uTime -
        // the GPU counterpart of the CSS liquid's rest drift (wave tile 18s,
        // bubbles 11s, caustics 7.5s). Keeping them alive at a low idle rate
        // stops the fluid from freezing into a still image between votes.
        _ambientOk() {
            if (global.document && global.document.hidden) return false;
            if (this._reducedMotion === null) {
                this._reducedMotion = global.matchMedia
                    ? global.matchMedia('(prefers-reduced-motion: reduce)')
                    : { matches: false };
            }
            return !this._reducedMotion.matches;
        }

        /* ---- fluid ---------------------------------------------------- */

        _resizeFluid(f, measure) {
            const canvas = f.canvas;
            // clientWidth/clientHeight force a synchronous style+layout flush;
            // read them only when the DOM may have changed (measure) or when
            // we have no cached size yet. Between kicks the CSS box is stable.
            if (measure || !f.cssW) {
                f.cssW = canvas.clientWidth;
                f.cssH = canvas.clientHeight;
                f.recollect = true;
            }
            const cw = f.cssW;
            const ch = f.cssH;
            if (cw < 2 || ch < 2) {
                f.cssW = 0;
                return false;
            }
            const dpr = Math.min(global.devicePixelRatio || 1, 1.5);
            const w = Math.max(2, Math.round(cw * dpr));
            const h = Math.max(2, Math.round(ch * dpr));
            if (f.w !== w || f.h !== h) {
                // Resize the drawing buffer too, not just the FBO: the post
                // pass draws to the default framebuffer, and a canvas left at
                // its default 300x150 gets stretched over the CSS box.
                f.canvas.width = w;
                f.canvas.height = h;
                ensureTarget(f.gl, f, w, h);
                f.dpr = dpr;
                this._fluidDirty = true;
                f.recollect = true;
            }
            return true;
        }

        _collectBars(f) {
            const canvasRect = f.canvas.getBoundingClientRect();
            if (canvasRect.width < 2 || canvasRect.height < 2) return [];
            const sx = f.w / canvasRect.width;
            const sy = f.h / canvasRect.height;
            const layout = (this.root && this.root.dataset.layout) || 'horizontal';
            const vertical = layout === 'columns' || layout === 'vertical-rows';
            const stacked = layout === 'stacked';
            const tug = layout === 'tug';
            const els = this.engine.bars ? this.engine.bars.querySelectorAll('.rh-bar') : [];
            const out = [];
            const seen = new Set();
            for (let i = 0; i < els.length && out.length < MAX_BARS; i += 1) {
                const bar = els[i];
                const r = bar.getBoundingClientRect();
                if (r.width < 2 || r.height < 2) continue;
                const id = bar.dataset.outcomeId || ('idx-' + i);
                let targetFill;
                if (tug) {
                    targetFill = 1;
                } else {
                    targetFill = parseFloat(bar.style.getPropertyValue(stacked ? '--leader-ratio' : '--fill-ratio'));
                    if (!Number.isFinite(targetFill)) targetFill = 0;
                    targetFill = clamp(targetFill, 0, 1);
                }
                let sim = f.sims.get(id);
                if (!sim) {
                    sim = { fill: 0, target: 0, slosh: 0, vel: 0 };
                    f.sims.set(id, sim);
                }
                const dTarget = targetFill - sim.target;
                if (Math.abs(dTarget) > 0.0005) {
                    sim.vel = clamp(sim.vel + dTarget * 9.0, -6, 6);
                    sim.target = targetFill;
                }
                seen.add(id);
                out.push({
                    sim,
                    x: (r.left - canvasRect.left) * sx,
                    y: (r.top - canvasRect.top) * sy,
                    w: r.width * sx,
                    h: r.height * sy,
                    seed: out.length * 1.37 + 0.42,
                    vertical: vertical ? 1 : 0,
                    color: parseColor(bar.style.getPropertyValue('--bar-color') || '#ec4899')
                });
            }
            for (const key of Array.from(f.sims.keys())) {
                if (!seen.has(key)) f.sims.delete(key);
            }
            return out;
        }

        _stepFluid(dt, measure) {
            const f = this.fluid;
            this._fluidAmbient = false;
            if (!f) return false;
            if (!this.engine || !this.engine.bars) return false;
            if (!this._resizeFluid(f, measure)) return false;
            // Bar rects, fill targets and colours only change when the engine
            // re-renders (kick) or the stage reflows (ResizeObserver), so the
            // collected geometry is reused across animation frames instead of
            // forcing getBoundingClientRect + style reads 60 times a second.
            let bars = f.bars;
            if (!bars || f.recollect) {
                bars = this._collectBars(f);
                f.bars = bars;
                f.recollect = false;
            }
            f.barCount = bars.length;
            if (!bars.length) {
                if (f.hasContent) {
                    this._clearFluidCanvas(f);
                    f.hasContent = false;
                }
                f.sims.clear();
                f.wasMoving = false;
                return false;
            }
            let moving = false;
            const ease = 1 - Math.exp(-dt * 10);
            for (const b of bars) {
                const sim = b.sim;
                sim.fill += (sim.target - sim.fill) * ease;
                sim.vel += (-sim.slosh * 60 - sim.vel * 6.5) * dt;
                sim.slosh += sim.vel * dt;
                if (Math.abs(sim.slosh) < 0.0016 && Math.abs(sim.vel) < 0.02) {
                    sim.slosh = 0;
                    sim.vel = 0;
                }
                if (Math.abs(sim.target - sim.fill) < 0.0012) sim.fill = sim.target;
                if (Math.abs(sim.target - sim.fill) > 0.0004 || Math.abs(sim.slosh) > 0.0012) moving = true;
            }
            f.time += dt;
            // At rest the CSS liquid keeps drifting (wave tile 18s, bubbles
            // 11s, caustics 7.5s). The shader carries the same ambient motion
            // in uTime, so once the slosh has settled keep presenting the
            // fluid at a low idle rate (AMBIENT_FRAME_MS) instead of freezing
            // on the last slosh frame until the next vote.
            const ambient = this._ambientOk();
            if (!moving && !this._fluidDirty && !f.wasMoving && !ambient) return false;
            this._renderFluid(f, bars);
            this._fluidDirty = false;
            f.frames += 1;
            f.hasContent = true;
            f.wasMoving = moving;
            this._fluidAmbient = !moving && ambient;
            return moving;
        }

        _renderFluid(f, bars) {
            const gl = f.gl;
            const count = Math.min(bars.length, MAX_BARS);
            for (let i = 0; i < count; i += 1) {
                const b = bars[i];
                f.rects[i * 4] = b.x;
                f.rects[i * 4 + 1] = b.y;
                f.rects[i * 4 + 2] = b.w;
                f.rects[i * 4 + 3] = b.h;
                f.colors[i * 3] = b.color[0];
                f.colors[i * 3 + 1] = b.color[1];
                f.colors[i * 3 + 2] = b.color[2];
                f.states[i * 4] = b.sim.fill;
                f.states[i * 4 + 1] = b.sim.slosh;
                f.states[i * 4 + 2] = b.seed;
                f.states[i * 4 + 3] = b.vertical;
            }

            gl.bindFramebuffer(gl.FRAMEBUFFER, f.fbo);
            gl.viewport(0, 0, f.w, f.h);
            gl.disable(gl.BLEND);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.useProgram(f.prog.program);
            resetAttribs(gl);
            bindQuad(gl, f.prog, f.quadBuf);
            gl.uniform2f(f.prog.u('uRes'), f.w, f.h);
            gl.uniform1f(f.prog.u('uTime'), f.time);
            gl.uniform1f(f.prog.u('uCount'), count);
            gl.uniform1f(f.prog.u('uStrength'), this.strength);
            gl.uniform4fv(f.prog.u('uRect[0]'), f.rects);
            gl.uniform3fv(f.prog.u('uColor[0]'), f.colors);
            gl.uniform4fv(f.prog.u('uState[0]'), f.states);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

            // Post offsets are tuned for full-size 50px bars; scale them with
            // the actual bar height so the 22px edge-strip capsules get a
            // proportional (not oversized) haze/CA/bloom/grain.
            let sumH = 0;
            for (let i = 0; i < count; i += 1) sumH += bars[i].h;
            const meanH = count ? sumH / count : 0;
            f.postScale = clamp(meanH / 50, 0.22, 1);

            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, f.w, f.h);
            gl.clear(gl.COLOR_BUFFER_BIT);
            this._drawPost(f, this.features.post ? this.strength : 0);
        }

        _clearFluidCanvas(f) {
            try {
                const gl = f.gl;
                gl.bindFramebuffer(gl.FRAMEBUFFER, f.fbo);
                gl.viewport(0, 0, f.w, f.h);
                gl.clearColor(0, 0, 0, 0);
                gl.clear(gl.COLOR_BUFFER_BIT);
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                gl.clear(gl.COLOR_BUFFER_BIT);
            } catch (error) { /* context lost */ }
        }

        /* ---- fx: crown + confetti ------------------------------------ */

        _resizeFx(fx) {
            const cw = global.innerWidth || 0;
            const ch = global.innerHeight || 0;
            if (cw < 2 || ch < 2) return false;
            const dpr = Math.min(global.devicePixelRatio || 1, 1.5);
            const w = Math.max(2, Math.round(cw * dpr));
            const h = Math.max(2, Math.round(ch * dpr));
            fx.cssW = cw;
            fx.cssH = ch;
            if (fx.w !== w || fx.h !== h) {
                fx.canvas.width = w;
                fx.canvas.height = h;
                ensureTarget(fx.gl, fx, w, h);
                fx.dpr = dpr;
                this._fxDirty = true;
            }
            return true;
        }

        _stepCrown(c, dt, dpr, measure) {
            if (!c.visible) return false;
            let moving = false;
            if (c.hiding) {
                c.alpha -= dt * 5;
                if (c.alpha <= 0.01) {
                    c.alpha = 0;
                    c.visible = false;
                    c.hiding = false;
                    c.flying = false;
                    return false;
                }
                return true;
            }
            // Follow the title while the crown is in flight (entry slide-in,
            // reflow, leader change) but do not force a getBoundingClientRect
            // layout flush on every settled frame: layout frames (kick /
            // resize / ResizeObserver) always re-measure, and in-flight frames
            // re-measure every fourth frame - the crown spring chases the
            // target anyway, so a 36Hz anchor is indistinguishable from a 144Hz
            // one while halving the forced layouts during a flight.
            if (c.el && (measure || (c.flying && (this._tickCount & 3) === 0))) {
                const pt = this._crownAnchor(c, dpr || 1);
                if (pt) {
                    c.tx = pt.x;
                    c.ty = pt.y;
                }
            }
            if (c.alpha < 1) {
                c.alpha = Math.min(1, c.alpha + dt * 6);
                moving = true;
            }
            c.vx += ((c.tx - c.x) * 190 - c.vx * 16) * dt;
            c.vy += ((c.ty - c.y) * 190 - c.vy * 16) * dt;
            c.x += c.vx * dt;
            c.y += c.vy * dt;
            if (Math.abs(c.tx - c.x) > 0.2 || Math.abs(c.vx) > 0.6 || Math.abs(c.ty - c.y) > 0.2 || Math.abs(c.vy) > 0.6) {
                moving = true;
            } else {
                c.x = c.tx;
                c.y = c.ty;
                c.vx = 0;
                c.vy = 0;
            }
            c.sv += ((1 - c.scale) * 220 - c.sv * 15) * dt;
            c.scale += c.sv * dt;
            if (Math.abs(1 - c.scale) > 0.004 || Math.abs(c.sv) > 0.02) {
                moving = true;
            } else {
                c.scale = 1;
                c.sv = 0;
            }
            c.spin += c.spinVel * dt;
            // Decay the reign spin faster and cut it once it is below ~3 deg/s:
            // the old 0.02 rad/s floor kept the full-viewport FX canvas
            // redrawing for ~2s after every lead change for a rotation nobody
            // can see.
            c.spinVel *= Math.exp(-dt * 4.2);
            if (Math.abs(c.spinVel) > 0.06) {
                moving = true;
            } else {
                c.spinVel = 0;
            }
            c.flying = moving;
            return moving;
        }

        _stepFx(dt, dtF, now, measure) {
            const fx = this.fx;
            if (!fx) return false;
            if (!this._resizeFx(fx)) return false;
            fx.time += dt;

            const c = fx.crown;
            const crownMoving = this._stepCrown(c, dt, fx.dpr, measure);

            const list = fx.particles;
            for (let i = list.length - 1; i >= 0; i -= 1) {
                const p = list[i];
                p.life += dtF;
                const drag = Math.pow(p.drag, dtF);
                p.vx *= drag;
                p.vy = p.vy * drag + p.gravity * dtF;
                p.vz *= drag;
                p.x += p.vx * dtF;
                p.y += p.vy * dtF;
                p.z += p.vz * dtF;
                if (p.z < -40) {
                    p.z = -40;
                    p.vz = Math.abs(p.vz) * 0.3;
                }
                p.rx += p.vrx * dtF;
                p.ry += p.vry * dtF;
                p.rz += p.vrz * dtF;
                const fade = 1 - p.life / p.maxLife;
                if (fade <= 0 || p.y > fx.cssH + 120 || p.x < -220 || p.x > fx.cssW + 220) {
                    list.splice(i, 1);
                    continue;
                }
                p.alpha = Math.min(1, fade * 1.6);
            }
            const particlesAlive = list.length > 0;
            const wantsClear = fx.hasContent && !c.visible && !particlesAlive;
            if (!crownMoving && !particlesAlive && !this._fxDirty && !wantsClear) return false;

            this._renderFx(fx);
            this._fxDirty = false;
            fx.frames += 1;
            fx.hasContent = c.visible || particlesAlive;
            this._fxIdle(fx, !fx.hasContent);
            return crownMoving || particlesAlive;
        }

        // The FX canvas is a fixed full-viewport transparent layer above the
        // overlay. Between celebrations it has nothing to show, so take it out
        // of the compositor's layer tree (visibility:hidden) until something
        // is drawn again: an empty full-screen WebGL layer still gets
        // re-composited every time anything underneath it changes.
        _fxIdle(fx, idle) {
            if (!fx || fx.idle === idle) return;
            fx.idle = idle;
            fx.canvas.classList.toggle('is-idle', idle);
        }

        // Bounding box (canvas backing pixels, top-left origin) of everything
        // the FX pass draws, padded for the post chain's bloom radius. Null
        // when the canvas should be empty.
        _fxBox(fx) {
            const c = fx.crown;
            const hasCrown = c.visible && c.alpha > 0.01;
            const list = fx.particles;
            if (!hasCrown && !list.length) return null;
            let x0 = Infinity;
            let y0 = Infinity;
            let x1 = -Infinity;
            let y1 = -Infinity;
            const add = (px, py, r) => {
                if (px - r < x0) x0 = px - r;
                if (py - r < y0) y0 = py - r;
                if (px + r > x1) x1 = px + r;
                if (py + r > y1) y1 = py + r;
            };
            if (hasCrown) {
                // uScale is 34 * scale * dpr * anchorScale; mesh radius ~0.45
                // and perspective adds up to ~16% - pad generously.
                const uScale = 34 * c.scale * fx.dpr * (c.anchorScale || 1);
                add(c.x, c.y, uScale * 0.85 + 10);
            }
            for (let i = 0; i < list.length; i += 1) {
                const p = list[i];
                const r = Math.max(p.hw, p.hh) * 2 * fx.dpr + 10;
                add(p.x * fx.dpr, p.y * fx.dpr, r);
            }
            // Post taps reach ~10px (bloom) + ~3px (CA) + haze; 24px covers it.
            const pad = 24;
            x0 = Math.max(0, Math.floor(x0 - pad));
            y0 = Math.max(0, Math.floor(y0 - pad));
            x1 = Math.min(fx.w, Math.ceil(x1 + pad));
            y1 = Math.min(fx.h, Math.ceil(y1 + pad));
            if (x1 <= x0 || y1 <= y0) return null;
            return { x0, y0, x1, y1 };
        }

        _renderFx(fx) {
            const gl = fx.gl;
            const box = this._fxBox(fx);
            // Union with the previous frame's box so pixels the content has
            // left behind are cleared too.
            let x0 = box ? box.x0 : Infinity;
            let y0 = box ? box.y0 : Infinity;
            let x1 = box ? box.x1 : -Infinity;
            let y1 = box ? box.y1 : -Infinity;
            const prev = fx.lastBox;
            if (prev) {
                x0 = Math.min(x0, prev.x0);
                y0 = Math.min(y0, prev.y0);
                x1 = Math.max(x1, prev.x1);
                y1 = Math.max(y1, prev.y1);
            }
            if (!(x1 > x0 && y1 > y0)) {
                fx.lastBox = null;
                return;
            }
            this._fxIdle(fx, false);
            // Scissor both the content pass and the post pass to that box. The
            // FX canvas is full-viewport, and grading all 2-3M pixels every
            // frame for an 80px crown was what dragged the frame rate down:
            // the post quad still spans the viewport, but only the box's
            // fragments run.
            gl.enable(gl.SCISSOR_TEST);
            gl.scissor(x0, fx.h - y1, x1 - x0, y1 - y0);

            gl.bindFramebuffer(gl.FRAMEBUFFER, fx.fbo);
            gl.viewport(0, 0, fx.w, fx.h);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

            if (fx.crown.visible && fx.crown.alpha > 0.01) this._drawCrown(fx);
            if (fx.particles.length) this._drawConfetti(fx);

            gl.disable(gl.BLEND);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, fx.w, fx.h);
            gl.clear(gl.COLOR_BUFFER_BIT);
            this._drawPost(fx, this.features.post ? this.strength : 0);
            gl.disable(gl.SCISSOR_TEST);
            fx.lastBox = box;
        }

        _drawCrown(fx) {
            const gl = fx.gl;
            const p = fx.crownProg;
            const c = fx.crown;
            gl.useProgram(p.program);
            resetAttribs(gl);
            const aPos = p.a('aPos');
            const aNorm = p.a('aNorm');
            gl.bindBuffer(gl.ARRAY_BUFFER, fx.crownBuf);
            if (aPos >= 0) {
                gl.enableVertexAttribArray(aPos);
                gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 24, 0);
            }
            if (aNorm >= 0) {
                gl.enableVertexAttribArray(aNorm);
                gl.vertexAttribPointer(aNorm, 3, gl.FLOAT, false, 24, 12);
            }
            gl.uniform2f(p.u('uRes'), fx.w, fx.h);
            gl.uniform2f(p.u('uAnchor'), c.x, c.y);
            gl.uniform1f(p.u('uScale'), 34 * c.scale * fx.dpr * (c.anchorScale || 1));
            gl.uniform1f(p.u('uSpin'), c.spin);
            gl.uniform1f(p.u('uTilt'), -0.28);
            gl.uniform1f(p.u('uAlpha'), c.alpha);
            gl.uniform3f(p.u('uGem'), c.color[0], c.color[1], c.color[2]);
            gl.uniform3f(p.u('uLight'), -0.35, 0.55, 0.76);
            gl.drawArrays(gl.TRIANGLES, 0, fx.crownCount);
        }

        _drawConfetti(fx) {
            const gl = fx.gl;
            const p = fx.confettiProg;
            const list = fx.particles;
            const n = Math.min(list.length, FX_MAX_PARTICLES);
            if (!n) return;
            list.sort((a, b) => b.z - a.z);

            const data = fx.vertData;
            const idx = fx.indexData;
            const dpr = fx.dpr;
            const corners = [-1, -1, 1, -1, -1, 1, 1, 1];
            let v = 0;
            let ii = 0;
            for (let i = 0; i < n; i += 1) {
                const q = list[i];
                const base = v / FX_STRIDE;
                for (let c = 0; c < 4; c += 1) {
                    data[v] = q.x * dpr;
                    data[v + 1] = q.y * dpr;
                    data[v + 2] = q.z * dpr;
                    data[v + 3] = corners[c * 2];
                    data[v + 4] = corners[c * 2 + 1];
                    data[v + 5] = q.hw * dpr;
                    data[v + 6] = q.hh * dpr;
                    data[v + 7] = q.shape;
                    data[v + 8] = q.rx;
                    data[v + 9] = q.ry;
                    data[v + 10] = q.rz;
                    data[v + 11] = q.color[0];
                    data[v + 12] = q.color[1];
                    data[v + 13] = q.color[2];
                    data[v + 14] = q.alpha;
                    v += FX_STRIDE;
                }
                idx[ii] = base;
                idx[ii + 1] = base + 1;
                idx[ii + 2] = base + 2;
                idx[ii + 3] = base + 2;
                idx[ii + 4] = base + 1;
                idx[ii + 5] = base + 3;
                ii += 6;
            }

            gl.useProgram(p.program);
            resetAttribs(gl);
            gl.bindBuffer(gl.ARRAY_BUFFER, fx.vbo);
            gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, v));
            const stride = FX_STRIDE * 4;
            const bind = (name, size, offset) => {
                const loc = p.a(name);
                if (loc >= 0) {
                    gl.enableVertexAttribArray(loc);
                    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset);
                }
            };
            bind('aCenter', 3, 0);
            bind('aCorner', 2, 12);
            bind('aDims', 3, 20);
            bind('aRot', 3, 32);
            bind('aColor', 4, 44);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, fx.ibo);
            gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, idx.subarray(0, ii));
            gl.uniform2f(p.u('uRes'), fx.w, fx.h);
            gl.uniform1f(p.u('uFocal'), 900 * dpr);
            gl.drawElements(gl.TRIANGLES, ii, gl.UNSIGNED_SHORT, 0);
        }

        _clearFxCanvas(fx) {
            try {
                const gl = fx.gl;
                gl.disable(gl.SCISSOR_TEST);
                gl.bindFramebuffer(gl.FRAMEBUFFER, fx.fbo);
                gl.viewport(0, 0, fx.w, fx.h);
                gl.clearColor(0, 0, 0, 0);
                gl.clear(gl.COLOR_BUFFER_BIT);
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                gl.clear(gl.COLOR_BUFFER_BIT);
                fx.lastBox = null;
            } catch (error) { /* context lost */ }
        }

        _drawPost(owner, strength, target) {
            const gl = owner.gl;
            const p = owner.postProg;
            gl.bindFramebuffer(gl.FRAMEBUFFER, target || null);
            if (target) {
                gl.viewport(0, 0, owner.w, owner.h);
                gl.disable(gl.BLEND);
                gl.clearColor(0, 0, 0, 0);
                gl.clear(gl.COLOR_BUFFER_BIT);
            }
            gl.useProgram(p.program);
            resetAttribs(gl);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, owner.tex);
            gl.uniform1i(p.u('uTex'), 0);
            gl.uniform2f(p.u('uRes'), owner.w, owner.h);
            gl.uniform1f(p.u('uTime'), owner.time || 0);
            gl.uniform1f(p.u('uStrength'), strength);
            gl.uniform1f(p.u('uFull'), this.mode === 'full' ? 1 : 0);
            gl.uniform1f(p.u('uScale'), owner.postScale || 1);
            gl.uniform1f(p.u('uMask'), owner === this.fluid ? 1 : 0);
            bindQuad(gl, p, owner.quadBuf);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        /* ---- test / diagnostics -------------------------------------- */

        // Read back the offscreen target (pre-post). Stats only, so the test
        // suite can assert coverage and transparency without shipping pixels.
        capture(kind) {
            const owner = kind === 'fx' ? this.fx : this.fluid;
            if (!owner || !owner.fbo || !owner.w || !owner.h) return null;
            const gl = owner.gl;
            const w = owner.w;
            const h = owner.h;
            const buf = new Uint8Array(w * h * 4);
            gl.bindFramebuffer(gl.FRAMEBUFFER, owner.fbo);
            gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            let nonZero = 0;
            let maxAlpha = 0;
            let x0 = w;
            let y0 = h;
            let x1 = -1;
            let y1 = -1;
            let sr = 0;
            let sg = 0;
            let sb = 0;
            for (let y = 0; y < h; y += 1) {
                for (let x = 0; x < w; x += 1) {
                    const o = (y * w + x) * 4;
                    const a = buf[o + 3];
                    if (a > 8) {
                        nonZero += 1;
                        if (a > maxAlpha) maxAlpha = a;
                        if (x < x0) x0 = x;
                        if (x > x1) x1 = x;
                        if (y < y0) y0 = y;
                        if (y > y1) y1 = y;
                        sr += buf[o];
                        sg += buf[o + 1];
                        sb += buf[o + 2];
                    }
                }
            }
            return {
                w,
                h,
                dpr: owner.dpr,
                nonZero,
                maxAlpha,
                bbox: nonZero ? [x0, y0, x1, y1] : null,
                mean: nonZero ? [Math.round(sr / nonZero), Math.round(sg / nonZero), Math.round(sb / nonZero)] : [0, 0, 0]
            };
        }

        // Read back the post-processed image: re-runs the post chain into a
        // scratch target and diffs it against the pre-post FBO. Lets the test
        // suite prove the chain stays inside the fluid silhouette (no halo in
        // the transparent gutter) and reports the scale it ran at.
        capturePost(kind) {
            const owner = kind === 'fx' ? this.fx : this.fluid;
            if (!owner || !owner.fbo || !owner.w || !owner.h) return null;
            const gl = owner.gl;
            const w = owner.w;
            const h = owner.h;
            if (!owner.postView) owner.postView = {};
            if (owner.postView.w !== w || owner.postView.h !== h || !owner.postView.fbo) {
                ensureTarget(gl, owner.postView, w, h);
            }
            gl.disable(gl.SCISSOR_TEST);
            this._drawPost(owner, this.features.post ? this.strength : 0, owner.postView.fbo);
            const pre = new Uint8Array(w * h * 4);
            const post = new Uint8Array(w * h * 4);
            gl.bindFramebuffer(gl.FRAMEBUFFER, owner.fbo);
            gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pre);
            gl.bindFramebuffer(gl.FRAMEBUFFER, owner.postView.fbo);
            gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, post);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            let nonZero = 0;
            let maxAlpha = 0;
            let outside = 0;
            let maxOutsideAlpha = 0;
            let bleed = 0;
            let diffSum = 0;
            let diffN = 0;
            let maxDiff = 0;
            for (let i = 0, n = w * h; i < n; i += 1) {
                const o = i * 4;
                const aPre = pre[o + 3];
                const aPost = post[o + 3];
                if (aPost > 8) {
                    nonZero += 1;
                    if (aPost > maxAlpha) maxAlpha = aPost;
                }
                // Pixels the fluid shader left fully transparent (the gutter
                // around the capsules) must stay transparent after post.
                if (aPre <= 8 && aPost > 8) {
                    outside += 1;
                    if (aPost > maxOutsideAlpha) maxOutsideAlpha = aPost;
                }
                if (aPost > aPre + 24) bleed += 1;
                if (aPre > 48) {
                    const d = Math.max(
                        Math.abs(post[o] - pre[o]),
                        Math.abs(post[o + 1] - pre[o + 1]),
                        Math.abs(post[o + 2] - pre[o + 2])
                    );
                    diffSum += d;
                    diffN += 1;
                    if (d > maxDiff) maxDiff = d;
                }
            }
            return {
                w,
                h,
                dpr: owner.dpr,
                scale: owner.postScale || 1,
                nonZero,
                maxAlpha,
                outside,
                maxOutsideAlpha,
                bleed,
                meanDiff: diffN ? Math.round((diffSum / diffN) * 10) / 10 : 0,
                maxDiff
            };
        }

        // Alpha/RGB at a CSS-pixel point (top-left origin, viewport coords).
        probe(kind, cssX, cssY) {
            const owner = kind === 'fx' ? this.fx : this.fluid;
            if (!owner || !owner.fbo || !owner.w) return null;
            const gl = owner.gl;
            const px = Math.round(cssX * owner.dpr);
            const py = Math.round(cssY * owner.dpr);
            const fx = Math.floor(px / owner.w);
            const fy = Math.floor(py / owner.h);
            if (fx < 0 || fy < 0 || fx >= 1 || fy >= 1) return [0, 0, 0, 0];
            const buf = new Uint8Array(4);
            gl.bindFramebuffer(gl.FRAMEBUFFER, owner.fbo);
            gl.readPixels(px, owner.h - 1 - py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            return [buf[0], buf[1], buf[2], buf[3]];
        }

        simulateContextLoss() {
            const owner = this.fluid || this.fx;
            if (!owner) return false;
            try {
                // getExtension() returns null on a lost context, so the
                // extension is cached on the owner at creation time.
                if (!owner.loseExt) return false;
                owner.loseExt.loseContext();
                return true;
            } catch (error) {
                return false;
            }
        }

        simulateContextRestore() {
            const owner = this.fluid || this.fx;
            if (!owner) return false;
            try {
                if (!owner.loseExt) return false;
                owner.loseExt.restoreContext();
                return true;
            } catch (error) {
                return false;
            }
        }

        destroy() {
            this._running = false;
            if (this._raf) {
                cancelAnimationFrame(this._raf);
                this._raf = 0;
            }
            if (global.document && global.document.removeEventListener) {
                global.document.removeEventListener('visibilitychange', this._onVisibility);
            }
            if (global.removeEventListener) {
                global.removeEventListener('resize', this._onResize);
            }
            this._destroyFluid();
            this._destroyFx();
            this.mode = 'off';
            this.features = { fluid: false, post: false, confetti: false, objects: false };
            this._applyDatasets();
        }
    }

    RateHiveGL.probeGPU = probeGPU;
    RateHiveGL.COUNTS = COUNTS;
    RateHiveGL.MAX_BARS = MAX_BARS;

    global.RateHiveGL = RateHiveGL;
})(window);

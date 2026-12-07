// High-detail procedural 5-layer orbital parallax backdrop & hand-inked
// aerospace station terrain renderer (ceramic cap, cyan seam, gold-foil MLI,
// hex-plated gunmetal hull with 4-block depth-fog, underside trusses & thrusters)
// for the "satellite" level. Static layers & terrain chunks are pre-rendered
// onto offscreen canvases on level load for locked 60 FPS.
const satelliteRenderer = (() => {
    "use strict";

    // ---------- Deterministic PRNG & 2D Simplex Noise ----------
    function mulberry32(seed) {
        let a = seed >>> 0;
        return function () {
            a |= 0;
            a = (a + 0x6d2b79f5) | 0;
            let t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    function hash2(ix, iy, seed) {
        let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
        h = (h ^ (h >>> 13)) | 0;
        h = Math.imul(h, 1274126177);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    }

    const F2 = 0.5 * (Math.sqrt(3) - 1);
    const G2 = (3 - Math.sqrt(3)) / 6;
    const GRAD2 = [
        [1, 1], [-1, 1], [1, -1], [-1, -1],
        [1, 0], [-1, 0], [0, 1], [0, -1],
    ];

    function makeSimplex(seed) {
        const rand = mulberry32(seed);
        const p = new Uint8Array(256);
        for (let i = 0; i < 256; i++) p[i] = i;
        for (let i = 255; i > 0; i--) {
            const j = (rand() * (i + 1)) | 0;
            const tmp = p[i];
            p[i] = p[j];
            p[j] = tmp;
        }
        const perm = new Uint8Array(512);
        const permMod8 = new Uint8Array(512);
        for (let i = 0; i < 512; i++) {
            perm[i] = p[i & 255];
            permMod8[i] = perm[i] & 7;
        }
        return function noise2D(xin, yin) {
            let n0 = 0, n1 = 0, n2 = 0;
            const s = (xin + yin) * F2;
            const i = Math.floor(xin + s);
            const j = Math.floor(yin + s);
            const t = (i + j) * G2;
            const x0 = xin - (i - t);
            const y0 = yin - (j - t);
            const i1 = x0 > y0 ? 1 : 0;
            const j1 = x0 > y0 ? 0 : 1;
            const x1 = x0 - i1 + G2;
            const y1 = y0 - j1 + G2;
            const x2 = x0 - 1 + 2 * G2;
            const y2 = y0 - 1 + 2 * G2;
            const ii = i & 255;
            const jj = j & 255;
            let t0 = 0.5 - x0 * x0 - y0 * y0;
            if (t0 >= 0) {
                const g0 = GRAD2[permMod8[ii + perm[jj]]];
                t0 *= t0;
                n0 = t0 * t0 * (g0[0] * x0 + g0[1] * y0);
            }
            let t1 = 0.5 - x1 * x1 - y1 * y1;
            if (t1 >= 0) {
                const g1 = GRAD2[permMod8[ii + i1 + perm[jj + j1]]];
                t1 *= t1;
                n1 = t1 * t1 * (g1[0] * x1 + g1[1] * y1);
            }
            let t2 = 0.5 - x2 * x2 - y2 * y2;
            if (t2 >= 0) {
                const g2 = GRAD2[permMod8[ii + 1 + perm[jj + 1]]];
                t2 *= t2;
                n2 = t2 * t2 * (g2[0] * x2 + g2[1] * y2);
            }
            return 70 * (n0 + n1 + n2);
        };
    }

    function fbm(noiseFn, x, y, octaves = 4, lacunarity = 2.04, gain = 0.5) {
        let sum = 0;
        let amp = 0.5;
        let freq = 1;
        let norm = 0;
        for (let o = 0; o < octaves; o++) {
            sum += amp * noiseFn(x * freq, y * freq);
            norm += amp;
            freq *= lacunarity;
            amp *= gain;
        }
        return sum / norm;
    }

    function clamp01(v) {
        return v < 0 ? 0 : v > 1 ? 1 : v;
    }

    function smoothstep(e0, e1, x) {
        const t = clamp01((x - e0) / (e1 - e0));
        return t * t * (3 - 2 * t);
    }

    function makeCanvas(w, h) {
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(w));
        c.height = Math.max(1, Math.round(h));
        return c;
    }

    // ---------- Palette Constants (matching image_01265842 & image_6ac41422) ----------
    const PAL = {
        space: "#070b14",
        spaceMid: "#0d1424",
        moonBase: "#cfd4dc",
        moonWarm: "#dad8cf",
        moonShadow: "#7b828e",
        moonDark: "#4e5563",
        oceanDeep: [29, 78, 137],    // #1d4e89
        oceanMid: [43, 123, 186],    // #2b7bba
        oceanLight: [68, 158, 212],
        landGreen: [92, 141, 78],    // #5c8d4e
        landForest: [62, 102, 56],
        landOchre: [154, 184, 104],  // #9ab868
        landGold: [176, 168, 84],
        landPolar: [192, 198, 188],
        cloudWhite: "#f4f8fb",
        atmoCyan: "#64dfdf",
        solarBlue: "#1b365d",
        solarCell: "#264b7d",
        solarGrid: "#7ba7d4",
        trussDark: "#1a202c",
        trussMid: "#2d3748",
        trussLight: "#4a5568",
        ink: "#0b0e14",
        ceramicBright: "#f2f6fa",
        ceramicMid: "#d8e0ea",
        ceramicTrim: "#8d99ae",
        hullCore: "#151a24",
        hullPlate: "#1e2533",
        hullSeam: "#0e121a",
        hullBevel: "#323d4f",
        goldDark: "#705008",
        goldMid: "#c79616",
        goldBright: "#f6d860",
        goldHot: "#fff3b0",
    };

    // =========================================================================
    // PART A: 5-LAYER PROCEDURAL ORBITAL PARALLAX BACKDROP
    // =========================================================================
    const bgCache = {
        w: 0,
        h: 0,
        padW: 0,
        padH: 0,
        starLayer: null,       // Layer 1 (0.02x)
        twinkleStars: [],
        moonSprite: null,      // Layer 2 (0.05x)
        earthSprite: null,     // Layer 3 (0.08x)
        relayLayer: null,      // Layer 4 (0.15x)
        driftingDebris: [],
        trussLayer: null,      // Layer 5 (0.25x)
        beacons: [],
    };

    // Layer 1: Pitch-navy deep space (#070b14) + multi-tier stars & faint clusters
    function buildStarfieldLayer(cw, ch) {
        const c = makeCanvas(cw, ch);
        const g = c.getContext("2d");
        const rand = mulberry32(41903);

        // Subtle vertical + radial pitch-navy gradient
        const bg = g.createRadialGradient(cw * 0.42, ch * 0.48, ch * 0.05, cw * 0.5, ch * 0.5, Math.max(cw, ch) * 0.78);
        bg.addColorStop(0, "#10192b");
        bg.addColorStop(0.45, "#0a101d");
        bg.addColorStop(1, PAL.space);
        g.fillStyle = bg;
        g.fillRect(0, 0, cw, ch);

        // Very faint cool sapphire/indigo starlight dust clusters
        g.save();
        g.globalCompositeOperation = "screen";
        const clusterCenters = [
            [cw * 0.18, ch * 0.24, cw * 0.19, "rgba(43, 92, 156, 0.065)"],
            [cw * 0.68, ch * 0.28, cw * 0.24, "rgba(64, 130, 190, 0.055)"],
            [cw * 0.78, ch * 0.72, cw * 0.22, "rgba(32, 68, 128, 0.055)"],
            [cw * 0.26, ch * 0.78, cw * 0.20, "rgba(48, 86, 138, 0.045)"],
        ];
        for (let i = 0; i < clusterCenters.length; i++) {
            const [cx, cy, r, col] = clusterCenters[i];
            const cg = g.createRadialGradient(cx, cy, 0, cx, cy, r);
            cg.addColorStop(0, col);
            cg.addColorStop(1, "rgba(7, 11, 20, 0)");
            g.fillStyle = cg;
            g.beginPath();
            g.arc(cx, cy, r, 0, Math.PI * 2);
            g.fill();
        }
        g.restore();

        const areaScale = (cw * ch) / (1920 * 1080);
        const tints = ["#ffffff", "#e6f2ff", "#cfe7ff", "#b8e0ff", "#d4f7f7", "#f0f4ff", "#ffeeda"];

        // Tier 1: Hundreds of crisp 1px white/blue stars
        const t1 = Math.round(780 * areaScale);
        for (let i = 0; i < t1; i++) {
            const x = Math.floor(rand() * cw);
            const y = Math.floor(rand() * ch);
            const sz = rand() < 0.78 ? 1 : 1.5;
            g.globalAlpha = 0.24 + rand() * 0.56;
            g.fillStyle = tints[(rand() * tints.length) | 0];
            g.fillRect(x, y, sz, sz);
        }

        // Faint localized star clusters (tiny sparkling groupings)
        for (let cl = 0; cl < 9; cl++) {
            const bx = rand() * cw;
            const by = rand() * ch;
            const spread = 28 + rand() * 56;
            const cnt = 14 + ((rand() * 18) | 0);
            for (let k = 0; k < cnt; k++) {
                const ang = rand() * Math.PI * 2;
                const rad = Math.pow(rand(), 1.4) * spread;
                const sx = bx + Math.cos(ang) * rad;
                const sy = by + Math.sin(ang) * rad;
                g.globalAlpha = 0.20 + rand() * 0.52;
                g.fillStyle = rand() < 0.55 ? "#d8efff" : "#ffffff";
                g.fillRect(sx, sy, 1.15, 1.15);
            }
        }

        // Tier 2: Crisp medium circular stars (like image_01265842.png)
        const t2 = Math.round(240 * areaScale);
        for (let i = 0; i < t2; i++) {
            const x = rand() * cw;
            const y = rand() * ch;
            const r = 0.9 + rand() * 1.15;
            g.globalAlpha = 0.55 + rand() * 0.42;
            g.fillStyle = tints[(rand() * tints.length) | 0];
            g.beginPath();
            g.arc(x, y, r, 0, Math.PI * 2);
            g.fill();
        }

        // Tier 3: Soft-glowing distant hero stars
        const t3 = Math.round(48 * areaScale);
        const twinkleStars = [];
        for (let i = 0; i < t3; i++) {
            const x = rand() * cw;
            const y = rand() * ch;
            const r = 1.4 + rand() * 1.3;
            const col = tints[(rand() * 5) | 0];
            const hr = r * (3.8 + rand() * 2.4);
            const hg = g.createRadialGradient(x, y, 0, x, y, hr);
            hg.addColorStop(0, "rgba(255, 255, 255, 0.8)");
            hg.addColorStop(0.35, "rgba(130, 212, 255, 0.25)");
            hg.addColorStop(1, "rgba(7, 11, 20, 0)");
            g.globalAlpha = 0.85;
            g.fillStyle = hg;
            g.beginPath();
            g.arc(x, y, hr, 0, Math.PI * 2);
            g.fill();

            g.globalAlpha = 0.98;
            g.fillStyle = "#ffffff";
            g.beginPath();
            g.arc(x, y, r, 0, Math.PI * 2);
            g.fill();

            if (i < 24) {
                twinkleStars.push({
                    x, y, r, col,
                    phase: rand() * Math.PI * 2,
                    speed: 0.9 + rand() * 1.8,
                });
            }
        }
        g.globalAlpha = 1;
        bgCache.twinkleStars = twinkleStars;
        return c;
    }

    // Layer 2: Hand-inked cratered pale-gray Moon (#cfd4dc, #7b828e inner rims, dusty halo)
    function buildMoonSprite(radius) {
        const pad = Math.round(radius * 0.65);
        const size = Math.ceil((radius + pad) * 2);
        const c = makeCanvas(size, size);
        const g = c.getContext("2d");
        const cx = size * 0.5;
        const cy = size * 0.5;
        const rand = mulberry32(28411);

        // Soft dusty outer halo
        const halo = g.createRadialGradient(cx - radius * 0.1, cy - radius * 0.08, radius * 0.72, cx, cy, radius * 1.58);
        halo.addColorStop(0, "rgba(218, 224, 232, 0.28)");
        halo.addColorStop(0.45, "rgba(190, 200, 214, 0.10)");
        halo.addColorStop(1, "rgba(7, 11, 20, 0)");
        g.fillStyle = halo;
        g.beginPath();
        g.arc(cx, cy, radius * 1.58, 0, Math.PI * 2);
        g.fill();

        g.save();
        g.beginPath();
        g.arc(cx, cy, radius, 0, Math.PI * 2);
        g.clip();

        // Pale-gray base lit from the upper-left
        const baseGrad = g.createRadialGradient(
            cx - radius * 0.34, cy - radius * 0.28, radius * 0.08,
            cx, cy, radius * 1.15
        );
        baseGrad.addColorStop(0, "#eef1f5");
        baseGrad.addColorStop(0.48, PAL.moonBase);
        baseGrad.addColorStop(0.82, "#a7aeb8");
        baseGrad.addColorStop(1, "#6f7785");
        g.fillStyle = baseGrad;
        g.fillRect(cx - radius - 2, cy - radius - 2, radius * 2 + 4, radius * 2 + 4);

        // Subtle lunar maria blotches (dusty gray plains)
        const maria = [
            [-0.28, -0.18, 0.34, 0.26, 0.25],
            [0.24, -0.22, 0.32, 0.24, -0.3],
            [0.14, 0.24, 0.38, 0.25, 0.15],
            [-0.32, 0.32, 0.25, 0.20, -0.2],
        ];
        for (let i = 0; i < maria.length; i++) {
            const [mx, my, rx, ry, rot] = maria[i];
            g.save();
            g.translate(cx + mx * radius, cy + my * radius);
            g.rotate(rot);
            g.fillStyle = "rgba(123, 130, 142, 0.22)";
            g.beginPath();
            g.ellipse(0, 0, rx * radius, ry * radius, 0, 0, Math.PI * 2);
            g.fill();
            g.restore();
        }

        // Layered hand-inked circular craters with inner rim shadows (#7b828e) & sunlit left rims
        const craters = [];
        // Hero craters
        const heroSpecs = [
            [-0.42, 0.12, 0.155],
            [0.10, 0.08, 0.20],
            [0.05, -0.40, 0.135],
            [0.52, -0.16, 0.14],
            [-0.24, -0.44, 0.12],
            [0.44, 0.34, 0.15],
            [-0.56, -0.24, 0.11],
            [-0.08, 0.56, 0.115],
            [-0.36, 0.54, 0.095],
            [0.34, -0.56, 0.10],
        ];
        for (let i = 0; i < heroSpecs.length; i++) {
            craters.push({ x: heroSpecs[i][0], y: heroSpecs[i][1], r: heroSpecs[i][2], big: true });
        }
        // Medium & small pockmarks
        for (let i = 0; i < 42; i++) {
            const ang = rand() * Math.PI * 2;
            const d = Math.sqrt(rand()) * 0.90;
            craters.push({
                x: Math.cos(ang) * d,
                y: Math.sin(ang) * d,
                r: 0.025 + rand() * 0.062,
                big: false,
            });
        }

        for (let i = 0; i < craters.length; i++) {
            const cr = craters[i];
            const x = cx + cr.x * radius;
            const y = cy + cr.y * radius;
            const dNorm = Math.hypot(cr.x, cr.y);
            // Foreshorten craters near the spherical limb
            const foreshorten = Math.max(0.45, Math.sqrt(Math.max(0.08, 1 - dNorm * dNorm * 0.72)));
            const radialAng = Math.atan2(cr.y, cr.x);
            const rMaj = cr.r * radius;
            const rMin = rMaj * foreshorten;

            g.save();
            g.translate(x, y);
            g.rotate(radialAng + Math.PI * 0.5);

            // Outer dusty ejecta rim (sunlit left side brighter)
            g.beginPath();
            g.ellipse(0, 0, rMaj * 1.12, rMin * 1.12, 0, 0, Math.PI * 2);
            g.fillStyle = "rgba(238, 242, 248, 0.34)";
            g.fill();

            // Crater basin fill
            g.beginPath();
            g.ellipse(0, 0, rMaj, rMin, 0, 0, Math.PI * 2);
            g.fillStyle = cr.big ? "#a9b0bc" : "#b5bcc6";
            g.fill();

            // Inner rim shadow (#7b828e) shifted toward upper-left cavity wall
            g.save();
            g.clip();
            g.beginPath();
            g.ellipse(rMaj * 0.22, rMin * 0.20, rMaj * 0.95, rMin * 0.95, 0, 0, Math.PI * 2);
            g.fillStyle = cr.big ? "#c4c9d1" : "#c8cdd5";
            g.fill();

            g.beginPath();
            g.ellipse(-rMaj * 0.08, -rMin * 0.06, rMaj * 0.98, rMin * 0.98, 0, 0, Math.PI * 2);
            g.strokeStyle = PAL.moonShadow;
            g.lineWidth = Math.max(1.1, rMaj * 0.28);
            g.stroke();

            // Subtle bright inner lower-right catchlight
            g.beginPath();
            g.ellipse(0, 0, rMaj * 0.88, rMin * 0.88, 0, 0.15, Math.PI * 0.85);
            g.strokeStyle = "rgba(244, 247, 252, 0.45)";
            g.lineWidth = Math.max(0.7, rMaj * 0.12);
            g.stroke();
            g.restore();

            // Crisp hand-inked crater outline
            g.beginPath();
            g.ellipse(0, 0, rMaj, rMin, 0, 0, Math.PI * 2);
            g.strokeStyle = cr.big ? "rgba(48, 54, 66, 0.68)" : "rgba(64, 70, 82, 0.48)";
            g.lineWidth = cr.big ? 1.15 : 0.75;
            g.stroke();

            g.restore();
        }

        // Fine grainy rock stipple
        for (let i = 0; i < 160; i++) {
            const ang = rand() * Math.PI * 2;
            const d = Math.sqrt(rand()) * radius;
            g.fillStyle = rand() < 0.5 ? "rgba(78, 85, 99, 0.24)" : "rgba(250, 252, 255, 0.22)";
            g.fillRect(cx + Math.cos(ang) * d, cy + Math.sin(ang) * d, 1.2, 1.2);
        }

        // Right/bottom-right crescent terminator shadow
        const term = g.createRadialGradient(
            cx - radius * 0.42, cy - radius * 0.22, radius * 0.48,
            cx - radius * 0.10, cy - radius * 0.05, radius * 1.12
        );
        term.addColorStop(0, "rgba(7, 11, 20, 0)");
        term.addColorStop(0.65, "rgba(20, 26, 38, 0.16)");
        term.addColorStop(0.88, "rgba(12, 18, 28, 0.48)");
        term.addColorStop(1, "rgba(7, 11, 20, 0.68)");
        g.fillStyle = term;
        g.fillRect(cx - radius - 2, cy - radius - 2, radius * 2 + 4, radius * 2 + 4);

        // Sunlit left rim highlight
        g.beginPath();
        g.arc(cx, cy, radius - 0.8, Math.PI * 0.62, Math.PI * 1.48);
        g.strokeStyle = "rgba(248, 251, 255, 0.78)";
        g.lineWidth = Math.max(1.4, radius * 0.032);
        g.stroke();

        g.restore();

        // Thin dark outer ink contour
        g.beginPath();
        g.arc(cx, cy, radius, 0, Math.PI * 2);
        g.strokeStyle = "rgba(18, 24, 34, 0.65)";
        g.lineWidth = 1.2;
        g.stroke();

        return c;
    }

    // Layer 3: Glowing hand-inked Earth sphere (cerulean-cobalt oceans, green/ochre continents,
    // swirling wispy white clouds with faint drop shadows, bright cyan #64dfdf Fresnel rim glow,
    // soft dark terminator shadow across lower-right)
    function buildEarthSprite(radius) {
        const pad = Math.round(radius * 0.40);
        const size = Math.ceil((radius + pad) * 2);
        const c = makeCanvas(size, size);
        const g = c.getContext("2d");
        const cx = size * 0.5;
        const cy = size * 0.5;

        // 1. Multi-stop bright cyan atmospheric outer Fresnel halo (#64dfdf)
        const outerHalo = g.createRadialGradient(
            cx - radius * 0.06, cy - radius * 0.05, radius * 0.80,
            cx, cy, radius * 1.36
        );
        outerHalo.addColorStop(0, "rgba(100, 223, 223, 0.62)");
        outerHalo.addColorStop(0.38, "rgba(100, 223, 223, 0.28)");
        outerHalo.addColorStop(0.72, "rgba(43, 123, 186, 0.10)");
        outerHalo.addColorStop(1, "rgba(7, 11, 20, 0)");
        g.fillStyle = outerHalo;
        g.beginPath();
        g.arc(cx, cy, radius * 1.36, 0, Math.PI * 2);
        g.fill();

        // 2. Pixel-synthesized spherical Earth with organic Americas-inspired continents
        const pxRad = Math.min(250, Math.max(130, Math.round(radius)));
        const dSize = pxRad * 2 + 4;
        const sc = makeCanvas(dSize, dSize);
        const sg = sc.getContext("2d");
        const img = sg.createImageData(dSize, dSize);
        const data = img.data;
        const half = dSize * 0.5;

        const nLand = makeSimplex(12041);
        const nBiome = makeSimplex(33719);
        const nWarp1 = makeSimplex(59113);
        const nWarp2 = makeSimplex(84221);
        const nCloud = makeSimplex(97301);
        const nGrain = makeSimplex(6109);

        // Light from upper-left so lower-right receives the soft dark terminator shadow
        const lx = -0.58, ly = -0.52, lz = 0.63;

        function landField(nx, ny, nz) {
            const lon = Math.atan2(nx, nz);
            const lat = Math.asin(Math.max(-1, Math.min(1, ny)));
            const su = lon * 1.25;
            const sv = lat * 1.35;

            // Domain warp for hand-inked organic coastlines
            const wx = fbm(nWarp1, su * 1.5 + 1.2, sv * 1.5 - 0.8, 3);
            const wy = fbm(nWarp2, su * 1.5 + 4.7, sv * 1.5 + 2.1, 3);
            const detail = fbm(nLand, su * 2.1 + wx * 0.72, sv * 2.1 + wy * 0.72, 4);

            // Soft sculpted continental basins evoking image_01265842 (North & South America + Greenland + tip of Europe/Africa)
            const na = Math.exp(-((nx + 0.14) * (nx + 0.14) * 5.2 + (ny + 0.42) * (ny + 0.42) * 5.5)) * 0.76;
            const ca = Math.exp(-((nx + 0.30) * (nx + 0.30) * 18.0 + (ny + 0.08) * (ny + 0.08) * 9.0)) * 0.42;
            const sa = Math.exp(-((nx + 0.18) * (nx + 0.18) * 6.8 + (ny - 0.52) * (ny - 0.52) * 4.8)) * 0.80;
            const gl = Math.exp(-((nx - 0.28) * (nx - 0.28) * 16.0 + (ny + 0.62) * (ny + 0.62) * 14.0)) * 0.64;
            const af = Math.exp(-((nx - 0.82) * (nx - 0.82) * 5.5 + (ny - 0.14) * (ny - 0.14) * 4.2)) * 0.78;
            const eu = Math.exp(-((nx - 0.66) * (nx - 0.66) * 6.5 + (ny + 0.48) * (ny + 0.48) * 7.5)) * 0.66;
            const arctic = Math.exp(-((ny + 0.90) * (ny + 0.90) * 24.0)) * 0.45;

            const shape = Math.max(na, ca, sa, gl, af, eu, arctic);
            return shape + detail * 0.48 - 0.36;
        }

        function cloudField(nx, ny, nz) {
            const lon = Math.atan2(nx, nz);
            const lat = Math.asin(Math.max(-1, Math.min(1, ny)));
            const u = lon * 1.85;
            const v = lat * 2.15;
            const swirl = fbm(nWarp2, u * 1.35 + 2.4, v * 1.35 - 1.1, 3) * 3.4;
            const sx = u + Math.cos(swirl) * 0.68;
            const sy = v + Math.sin(swirl) * 0.52;
            const band = fbm(nCloud, sx * 1.45, sy * 1.15, 4);
            // Boost dramatic swirling cloud ribbons near equator, west coast, and southern arc (matching reference)
            const eq = Math.exp(-((ny - 0.04) * (ny - 0.04) * 6.5)) * 0.16;
            const west = Math.exp(-((nx + 0.58) * (nx + 0.58) * 7.0 + (ny + 0.05) * (ny + 0.05) * 4.5)) * 0.18;
            const south = Math.exp(-((ny - 0.72) * (ny - 0.72) * 10.0)) * 0.22;
            return band + eq + west + south;
        }

        for (let y = 0; y < dSize; y++) {
            const ny = (y - half) / pxRad;
            for (let x = 0; x < dSize; x++) {
                const nx = (x - half) / pxRad;
                const r2 = nx * nx + ny * ny;
                if (r2 > 1.0) continue;
                const nz = Math.sqrt(Math.max(0, 1 - r2));
                const dist = Math.sqrt(r2);
                const aa = clamp01((1 - dist) * pxRad * 1.2);

                const lf = landField(nx, ny, nz);
                const bio = fbm(nBiome, nx * 4.2 + 2.1, ny * 4.2 - 1.7, 3) * 0.5 + 0.5;
                const tex = fbm(nGrain, nx * 18.0, ny * 18.0, 2) * 0.08;

                let r, gr, b;
                if (lf < 0.0) {
                    // Deep cerulean-cobalt oceans (#1d4e89 -> #2b7bba) with painterly depth mottling
                    const shelf = smoothstep(-0.18, 0.0, lf);
                    const wave = fbm(nGrain, nx * 7.5 - 3.1, ny * 7.5 + 1.4, 3) * 0.5 + 0.5;
                    const mix = clamp01(shelf * 0.65 + wave * 0.35);
                    r = PAL.oceanDeep[0] + (PAL.oceanMid[0] - PAL.oceanDeep[0]) * mix;
                    gr = PAL.oceanDeep[1] + (PAL.oceanMid[1] - PAL.oceanDeep[1]) * mix;
                    b = PAL.oceanDeep[2] + (PAL.oceanMid[2] - PAL.oceanDeep[2]) * mix;
                    // Subtle turquoise-cyan coastal shelf
                    if (lf > -0.055) {
                        const cMix = smoothstep(-0.055, 0.0, lf) * 0.55;
                        r += (PAL.oceanLight[0] - r) * cMix;
                        gr += (PAL.oceanLight[1] - gr) * cMix;
                        b += (PAL.oceanLight[2] - b) * cMix;
                    }
                } else if (lf < 0.018) {
                    // Crisp hand-inked dark shoreline contour
                    r = 26; gr = 44; b = 52;
                } else {
                    // Organic green (#5c8d4e) & ochre (#9ab868) landmasses + polar tundra
                    const polar = smoothstep(0.58, 0.84, Math.abs(ny) + bio * 0.14);
                    const arid = smoothstep(0.42, 0.72, bio + (lf > 0.25 ? 0.14 : 0));
                    const forest = smoothstep(0.38, 0.15, bio);
                    r = PAL.landGreen[0] + (PAL.landOchre[0] - PAL.landGreen[0]) * arid;
                    gr = PAL.landGreen[1] + (PAL.landOchre[1] - PAL.landGreen[1]) * arid;
                    b = PAL.landGreen[2] + (PAL.landOchre[2] - PAL.landGreen[2]) * arid;

                    // Subtle golden ochre peaks
                    const warmPeak = smoothstep(0.64, 0.88, bio) * 0.55;
                    r += (PAL.landGold[0] - r) * warmPeak;
                    gr += (PAL.landGold[1] - gr) * warmPeak;
                    b += (PAL.landGold[2] - b) * warmPeak;

                    // Deeper forest pockets
                    r += (PAL.landForest[0] - r) * forest * 0.45;
                    gr += (PAL.landForest[1] - gr) * forest * 0.45;
                    b += (PAL.landForest[2] - b) * forest * 0.45;

                    // Boreal / polar ice & pale tundra
                    r += (PAL.landPolar[0] - r) * polar * 0.72;
                    gr += (PAL.landPolar[1] - gr) * polar * 0.72;
                    b += (PAL.landPolar[2] - b) * polar * 0.72;
                }

                // Painterly subtle hand-drawn texture grain
                r = clamp01(r / 255 + tex) * 255;
                gr = clamp01(gr / 255 + tex) * 255;
                b = clamp01(b / 255 + tex) * 255;

                // Soft cloud drop shadow offset toward lower-right
                const shNz = Math.sqrt(Math.max(0.01, 1 - Math.min(0.99, (nx - 0.028) * (nx - 0.028) + (ny - 0.025) * (ny - 0.025))));
                const cSh = cloudField(nx - 0.028, ny - 0.025, shNz);
                if (cSh > 0.30) {
                    const sAmt = smoothstep(0.30, 0.36, cSh) * 0.28;
                    r *= (1 - sAmt);
                    gr *= (1 - sAmt);
                    b *= (1 - sAmt * 0.82);
                }

                // Crisp stylized wispy white cloud bands (#f4f8fb)
                const cf = cloudField(nx, ny, nz);
                if (cf > 0.295) {
                    const cEdge = smoothstep(0.295, 0.335, cf);
                    const cr = cf < 0.325 ? 210 : 244;
                    const cg = cf < 0.325 ? 226 : 248;
                    const cb = cf < 0.325 ? 238 : 251;
                    r += (cr - r) * cEdge;
                    gr += (cg - gr) * cEdge;
                    b += (cb - b) * cEdge;
                }

                // Subtle directional lighting + soft dark terminator across lower-right side
                const ndl = nx * lx + ny * ly + nz * lz;
                const lit = 0.19 + 0.86 * smoothstep(-0.34, 0.58, ndl);
                r *= lit;
                gr *= lit * (0.98 + 0.04 * (1 - lit));
                b *= lit * (0.96 + 0.16 * (1 - lit));

                // Solar specular glint reflected off the sunlit cobalt ocean (Blinn-Phong half vector)
                if (lf < -0.01 && cf <= 0.305 && ndl > 0.15) {
                    const hx = lx, hy = ly, hz = lz + 1.0;
                    const hLen = Math.hypot(hx, hy, hz);
                    const ndh = Math.max(0, (nx * hx + ny * hy + nz * hz) / hLen);
                    const spec = Math.pow(ndh, 26) * 0.62 + Math.pow(ndh, 8) * 0.14;
                    r = Math.min(255, r + (235 - r) * spec);
                    gr = Math.min(255, gr + (248 - gr) * spec);
                    b = Math.min(255, b + (255 - b) * spec);
                }

                // Warm golden-amber night-side city lights along shadowed continental coastlines & hubs
                const nightMask = smoothstep(0.10, -0.18, ndl);
                if (nightMask > 0.02 && lf > 0.015 && cf < 0.31 && Math.abs(ny) < 0.72) {
                    const coastWeight = smoothstep(0.32, 0.02, lf) * 0.75 + 0.25;
                    const cityCluster = fbm(nBiome, nx * 16.0 - 4.2, ny * 16.0 + 3.1, 2) * 0.5 + 0.5;
                    const spark = hash2(x, y, 7919);
                    if (cityCluster > 0.50 && spark > (0.945 - coastWeight * 0.045)) {
                        const br = nightMask * smoothstep(0.50, 0.76, cityCluster) * (0.65 + (spark - 0.90) * 3.5);
                        const intensity = clamp01(br * 1.15);
                        r = Math.min(255, r + 255 * intensity);
                        gr = Math.min(255, gr + 206 * intensity);
                        b = Math.min(255, b + 112 * intensity);
                    } else if (cityCluster > 0.60 && coastWeight > 0.55) {
                        // Faint warm metropolitan haze halo around dense coastal corridors
                        const haze = nightMask * smoothstep(0.60, 0.85, cityCluster) * 0.20;
                        r = Math.min(255, r + 255 * haze);
                        gr = Math.min(255, gr + 178 * haze);
                        b = Math.min(255, b + 78 * haze);
                    }
                }

                // Soft upper-left solar atmospheric scatter
                const sunLift = Math.pow(clamp01(ndl), 2.2) * 0.24;
                r = Math.min(255, r + (228 - r) * sunLift);
                gr = Math.min(255, gr + (248 - gr) * sunLift);
                b = Math.min(255, b + (255 - b) * sunLift);

                // Crisp bright cyan atmospheric Fresnel rim glow (#64dfdf) wrapping around the sphere
                const fresnel = Math.pow(1 - nz, 2.55);
                const sunSideBoost = 0.55 + 0.65 * smoothstep(-0.45, 0.55, ndl);
                const rim = clamp01(fresnel * sunSideBoost * 0.96);
                r = Math.min(255, r + (100 - r) * rim);
                gr = Math.min(255, gr + (223 - gr) * rim);
                b = Math.min(255, b + (223 - b) * rim);

                // Ultra-bright inner cyan-white top-left arc
                if (ndl > 0.05) {
                    const hotRim = Math.pow(1 - nz, 5.0) * smoothstep(0.05, 0.7, ndl) * 0.85;
                    r = Math.min(255, r + (225 - r) * hotRim);
                    gr = Math.min(255, gr + (255 - gr) * hotRim);
                    b = Math.min(255, b + (255 - b) * hotRim);
                }

                const idx = (y * dSize + x) * 4;
                data[idx] = Math.round(r);
                data[idx + 1] = Math.round(gr);
                data[idx + 2] = Math.round(b);
                data[idx + 3] = Math.round(aa * 255);
            }
        }
        sg.putImageData(img, 0, 0);

        g.save();
        g.imageSmoothingEnabled = true;
        g.drawImage(sc, cx - radius, cy - radius, radius * 2, radius * 2);

        // Hand-inked stylized curled cloud accents (evoking the sweeping curls in image_01265842.png)
        g.beginPath();
        g.arc(cx, cy, radius - 1, 0, Math.PI * 2);
        g.clip();
        const curls = [
            [-0.56, -0.10, 0.16, -0.4],
            [-0.08, 0.04, 0.19, 0.25],
            [0.02, 0.34, 0.17, -0.18],
            [0.48, 0.30, 0.15, 0.55],
            [-0.22, 0.72, 0.22, 0.12],
        ];
        for (let i = 0; i < curls.length; i++) {
            const [ux, uy, scR, rot] = curls[i];
            const px = cx + ux * radius;
            const py = cy + uy * radius;
            const cr = scR * radius;
            g.save();
            g.translate(px, py);
            g.rotate(rot);
            // Faint drop shadow
            g.fillStyle = "rgba(10, 26, 48, 0.22)";
            g.beginPath();
            g.moveTo(-cr, 3);
            g.bezierCurveTo(-cr * 0.4, -cr * 0.52, cr * 0.45, -cr * 0.34, cr * 0.95, 2);
            g.bezierCurveTo(cr * 0.42, cr * 0.22, -cr * 0.2, cr * 0.45, -cr, 3);
            g.fill();
            // Bright wispy cloud stroke
            g.fillStyle = "rgba(244, 248, 251, 0.86)";
            g.beginPath();
            g.moveTo(-cr, 0);
            g.bezierCurveTo(-cr * 0.42, -cr * 0.55, cr * 0.45, -cr * 0.36, cr * 0.92, -2);
            g.bezierCurveTo(cr * 0.38, cr * 0.18, -cr * 0.22, cr * 0.40, -cr, 0);
            g.fill();
            g.restore();
        }
        // Soft glowing emerald-cyan aurora ribbon near Earth's northern polar night limb
        g.save();
        g.globalCompositeOperation = "screen";
        g.beginPath();
        g.moveTo(cx - radius * 0.10, cy - radius * 0.83);
        g.bezierCurveTo(
            cx + radius * 0.16, cy - radius * 0.90,
            cx + radius * 0.42, cy - radius * 0.78,
            cx + radius * 0.60, cy - radius * 0.62
        );
        g.strokeStyle = "rgba(86, 240, 198, 0.28)";
        g.lineWidth = Math.max(4, radius * 0.055);
        g.lineCap = "round";
        g.stroke();
        g.strokeStyle = "rgba(140, 255, 224, 0.42)";
        g.lineWidth = Math.max(1.8, radius * 0.018);
        g.stroke();

        // Faint southern polar aurora whisper
        g.beginPath();
        g.moveTo(cx + radius * 0.08, cy + radius * 0.86);
        g.quadraticCurveTo(cx + radius * 0.34, cy + radius * 0.82, cx + radius * 0.54, cy + radius * 0.68);
        g.strokeStyle = "rgba(86, 226, 240, 0.22)";
        g.lineWidth = Math.max(3, radius * 0.042);
        g.stroke();
        g.restore();

        g.restore();

        // Crisp atmospheric cyan outer rim stroke
        g.beginPath();
        g.arc(cx, cy, radius - 0.5, 0, Math.PI * 2);
        g.strokeStyle = "rgba(100, 223, 223, 0.45)";
        g.lineWidth = Math.max(1.5, radius * 0.012);
        g.stroke();

        g.beginPath();
        g.arc(cx, cy, radius - 0.5, Math.PI * 0.68, Math.PI * 1.78);
        g.strokeStyle = "rgba(186, 252, 252, 0.85)";
        g.lineWidth = Math.max(2.2, radius * 0.018);
        g.lineCap = "round";
        g.stroke();

        return c;
    }

    // Helper: draw a hand-inked solar panel wing (#1b365d with crisp metallic grid lines)
    function drawSolarWing(g, x, y, w, h, rot, alpha) {
        g.save();
        g.translate(x, y);
        g.rotate(rot);
        g.globalAlpha = alpha;

        // Backing frame
        g.fillStyle = PAL.trussDark;
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.2;
        g.fillRect(-w * 0.5 - 3, -h * 0.5 - 3, w + 6, h + 6);
        g.strokeRect(-w * 0.5 - 3, -h * 0.5 - 3, w + 6, h + 6);

        // Photovoltaic cell gradient (#1b365d -> #264b7d)
        const sg = g.createLinearGradient(-w * 0.5, -h * 0.5, w * 0.5, h * 0.5);
        sg.addColorStop(0, "#2f5d96");
        sg.addColorStop(0.45, PAL.solarBlue);
        sg.addColorStop(1, "#10223d");
        g.fillStyle = sg;
        g.fillRect(-w * 0.5, -h * 0.5, w, h);

        // Diagonal specular sheen
        g.fillStyle = "rgba(160, 216, 255, 0.14)";
        g.beginPath();
        g.moveTo(-w * 0.5, -h * 0.5);
        g.lineTo(w * 0.08, -h * 0.5);
        g.lineTo(-w * 0.24, h * 0.5);
        g.lineTo(-w * 0.5, h * 0.5);
        g.closePath();
        g.fill();

        // Crisp solar grid lines
        const cols = Math.max(3, Math.round(w / 22));
        const rows = Math.max(4, Math.round(h / 18));
        g.strokeStyle = "rgba(130, 178, 224, 0.45)";
        g.lineWidth = 1.0;
        g.beginPath();
        for (let c = 1; c < cols; c++) {
            const gx = -w * 0.5 + (w * c) / cols;
            g.moveTo(gx, -h * 0.5);
            g.lineTo(gx, h * 0.5);
        }
        for (let r = 1; r < rows; r++) {
            const gy = -h * 0.5 + (h * r) / rows;
            g.moveTo(-w * 0.5, gy);
            g.lineTo(w * 0.5, gy);
        }
        g.stroke();

        // Center structural spine
        g.strokeStyle = "#8a99ad";
        g.lineWidth = 2.4;
        g.beginPath();
        g.moveTo(0, -h * 0.5 - 4);
        g.lineTo(0, h * 0.5 + 4);
        g.stroke();

        // Outer crisp highlight rim
        g.strokeStyle = "rgba(195, 220, 245, 0.5)";
        g.lineWidth = 1.2;
        g.strokeRect(-w * 0.5, -h * 0.5, w, h);

        g.restore();
    }

    // Helper: draw a hand-inked parabolic dish antenna
    function drawParabolicDish(g, x, y, r, rot, colorBody, colorRim) {
        g.save();
        g.translate(x, y);
        g.rotate(rot);

        // Support pedestal
        g.fillStyle = "#2b3442";
        g.strokeStyle = PAL.ink;
        g.lineWidth = 1.8;
        g.fillRect(-r * 0.14, 0, r * 0.28, r * 0.42);
        g.strokeRect(-r * 0.14, 0, r * 0.28, r * 0.42);

        // Parabolic bowl
        g.beginPath();
        g.ellipse(0, 0, r, r * 0.42, 0, 0, Math.PI);
        g.closePath();
        g.fillStyle = colorBody || "#5c6878";
        g.fill();
        g.stroke();

        // Inner dish face
        g.beginPath();
        g.ellipse(0, 0, r, r * 0.34, 0, 0, Math.PI * 2);
        const dg = g.createLinearGradient(-r, 0, r, 0);
        dg.addColorStop(0, colorRim || "#c8d2de");
        dg.addColorStop(0.55, "#6e7b8b");
        dg.addColorStop(1, "#374151");
        g.fillStyle = dg;
        g.fill();
        g.stroke();

        // Dish ribbing lines
        g.strokeStyle = "rgba(11, 14, 20, 0.38)";
        g.lineWidth = 0.9;
        for (let a = -2; a <= 2; a++) {
            g.beginPath();
            g.moveTo(0, 0);
            g.lineTo(Math.sin(a * 0.48) * r * 0.95, Math.cos(a * 0.48) * r * 0.30);
            g.stroke();
        }

        // Feed-horn tripod & tip
        g.strokeStyle = PAL.ink;
        g.lineWidth = 1.6;
        g.beginPath();
        g.moveTo(-r * 0.55, 0);
        g.lineTo(0, -r * 0.68);
        g.lineTo(r * 0.55, 0);
        g.moveTo(0, 0);
        g.lineTo(0, -r * 0.72);
        g.stroke();

        g.fillStyle = "#cfd8e3";
        g.beginPath();
        g.arc(0, -r * 0.72, Math.max(2, r * 0.08), 0, Math.PI * 2);
        g.fill();
        g.stroke();

        g.restore();
    }

    // Helper: draw a cylindrical orbital relay module
    function drawStationModule(g, x, y, w, h, rot, alpha) {
        g.save();
        g.translate(x, y);
        g.rotate(rot);
        g.globalAlpha = alpha;

        const mg = g.createLinearGradient(-w * 0.5, 0, w * 0.5, 0);
        mg.addColorStop(0, "#7c8999");
        mg.addColorStop(0.32, "#4a5566");
        mg.addColorStop(0.75, "#232a36");
        mg.addColorStop(1, "#141922");

        g.fillStyle = mg;
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.0;
        g.fillRect(-w * 0.5, -h * 0.5, w, h);
        g.strokeRect(-w * 0.5, -h * 0.5, w, h);

        // Cyan telemetry band + warm illuminated cabin viewport dots
        g.fillStyle = "rgba(100, 223, 223, 0.42)";
        g.fillRect(-w * 0.5 + 1, -h * 0.14, w - 2, h * 0.14);
        g.fillStyle = "rgba(255, 232, 168, 0.85)";
        const winCount = Math.max(2, Math.floor(w / 14));
        for (let wi = 0; wi < winCount; wi++) {
            const wx = -w * 0.32 + (wi / Math.max(1, winCount - 1)) * w * 0.64;
            g.fillRect(wx - 2, h * 0.08, 4, 2.5);
        }

        // Rib rings
        const ribs = [-0.35, -0.14, 0.0, 0.28];
        for (let i = 0; i < ribs.length; i++) {
            const ry = ribs[i] * h;
            g.fillStyle = "#2d3748";
            g.fillRect(-w * 0.55, ry - 2.5, w * 1.1, 5);
            g.strokeRect(-w * 0.55, ry - 2.5, w * 1.1, 5);
        }

        // Docking collar nozzle at bottom
        g.beginPath();
        g.moveTo(-w * 0.34, h * 0.5);
        g.lineTo(-w * 0.44, h * 0.62);
        g.lineTo(w * 0.44, h * 0.62);
        g.lineTo(w * 0.34, h * 0.5);
        g.closePath();
        g.fillStyle = "#3c4656";
        g.fill();
        g.stroke();

        g.restore();
    }

    // Layer 4: Distant Orbital Relay Modules, Solar Arrays & Debris (0.15x parallax)
    function buildRelayAndDebrisLayer(cw, ch) {
        const c = makeCanvas(cw, ch);
        const g = c.getContext("2d");
        const rand = mulberry32(77315);

        // Upper-left angled solar relay satellite (matching image_6ac41422.png)
        drawSolarWing(g, cw * 0.15, ch * 0.20, Math.min(115, cw * 0.068), Math.min(280, ch * 0.27), 0.56, 0.88);
        drawSolarWing(g, cw * 0.08, ch * 0.52, Math.min(108, cw * 0.064), Math.min(250, ch * 0.24), -0.44, 0.82);
        drawStationModule(g, cw * 0.11, ch * 0.31, Math.min(44, cw * 0.025), Math.min(110, ch * 0.10), -0.92, 0.88);
        drawParabolicDish(g, cw * 0.065, ch * 0.275, Math.min(30, cw * 0.018), -0.82, "#465161", "#9aa6b5");

        // Upper-center angled orbital probe module peeking above Earth
        drawStationModule(g, cw * 0.44, ch * 0.19, Math.min(40, cw * 0.024), Math.min(125, ch * 0.12), 0.32, 0.86);
        drawSolarWing(g, cw * 0.415, ch * 0.275, Math.min(48, cw * 0.028), Math.min(22, ch * 0.022), 0.32, 0.82);

        // Right-side distant relay modules & solar wing silhouettes
        drawStationModule(g, cw * 0.62, ch * 0.24, Math.min(46, cw * 0.026), Math.min(138, ch * 0.13), 0.30, 0.78);
        drawSolarWing(g, cw * 0.78, ch * 0.26, Math.min(54, cw * 0.032), Math.min(125, ch * 0.12), 0.28, 0.66);
        drawSolarWing(g, cw * 0.82, ch * 0.64, Math.min(84, cw * 0.05), Math.min(200, ch * 0.20), 0.36, 0.74);
        drawParabolicDish(g, cw * 0.88, ch * 0.36, Math.min(24, cw * 0.015), 2.25, "#333d4b", "#778596");

        // Distant silhouetted floating hull plates (static layer)
        for (let i = 0; i < 16; i++) {
            const dx = cw * (0.14 + rand() * 0.76);
            const dy = ch * (0.20 + rand() * 0.66);
            // Keep right over Earth's center clean so the planet shines dramatically
            if (Math.hypot((dx - cw * 0.39) / (cw * 0.17), (dy - ch * 0.50) / (ch * 0.24)) < 1.0) continue;
            const sz = 10 + rand() * 28;
            const rot = rand() * Math.PI * 2;
            g.save();
            g.translate(dx, dy);
            g.rotate(rot);
            g.globalAlpha = 0.48 + rand() * 0.32;
            g.beginPath();
            g.moveTo(-sz, -sz * 0.28);
            g.lineTo(sz * 0.7, -sz * 0.42);
            g.lineTo(sz, sz * 0.15);
            g.lineTo(sz * 0.2, sz * 0.45);
            g.lineTo(-sz * 0.85, sz * 0.22);
            g.closePath();
            g.fillStyle = i % 3 === 0 ? "#475363" : "#2b3442";
            g.fill();
            g.strokeStyle = PAL.ink;
            g.lineWidth = 1.4;
            g.stroke();
            g.restore();
        }

        // Animated slowly drifting hull debris fragments (drawn live with tiny cost)
        const debris = [];
        for (let i = 0; i < 22; i++) {
            const pts = [];
            const verts = 4 + ((rand() * 3) | 0);
            const r = 3.5 + rand() * 9.5;
            for (let v = 0; v < verts; v++) {
                const a = (v / verts) * Math.PI * 2 + (rand() - 0.5) * 0.4;
                const rr = r * (0.55 + rand() * 0.65);
                pts.push([Math.cos(a) * rr, Math.sin(a) * rr]);
            }
            debris.push({
                x: rand() * cw,
                y: rand() * ch,
                rot: rand() * Math.PI * 2,
                rotSpd: (rand() - 0.5) * 0.18,
                vx: (rand() - 0.5) * 4.5,
                vy: (rand() - 0.5) * 3.0,
                col: rand() < 0.4 ? "#5a6678" : "#343e4e",
                rim: rand() < 0.5 ? "rgba(160, 212, 235, 0.35)" : "rgba(218, 224, 232, 0.25)",
                pts,
            });
        }
        bgCache.driftingDebris = debris;
        return c;
    }

    // Helper: draw a hand-inked steel cross-bracing truss girder (#1a202c with #0b0e14 ink outlines)
    function drawTrussBeam(g, x0, y0, x1, y1, thickness, bayLen) {
        const dx = x1 - x0;
        const dy = y1 - y0;
        const len = Math.hypot(dx, dy);
        if (len < 10) return;
        const ang = Math.atan2(dy, dx);
        const hw = thickness * 0.5;
        const bays = Math.max(2, Math.round(len / (bayLen || thickness * 1.15)));
        const step = len / bays;

        g.save();
        g.translate(x0, y0);
        g.rotate(ang);

        // Diagonal X-bracing struts
        g.lineCap = "round";
        for (let i = 0; i < bays; i++) {
            const bx = i * step;
            g.strokeStyle = PAL.ink;
            g.lineWidth = Math.max(4.5, thickness * 0.17);
            g.beginPath();
            g.moveTo(bx, -hw + 2);
            g.lineTo(bx + step, hw - 2);
            g.moveTo(bx, hw - 2);
            g.lineTo(bx + step, -hw + 2);
            g.moveTo(bx, -hw);
            g.lineTo(bx, hw);
            g.stroke();

            g.strokeStyle = PAL.trussMid;
            g.lineWidth = Math.max(2.0, thickness * 0.085);
            g.stroke();
        }

        // Top & bottom main gunmetal steel chord rails
        const railH = Math.max(5, thickness * 0.20);
        for (const ry of [-hw, hw - railH]) {
            g.fillStyle = PAL.trussDark;
            g.strokeStyle = PAL.ink;
            g.lineWidth = 2.0;
            g.fillRect(0, ry, len, railH);
            g.strokeRect(0, ry, len, railH);

            // Subtle sunlit steel bevel highlight
            g.fillStyle = "rgba(148, 168, 194, 0.26)";
            g.fillRect(1, ry + 1, len - 2, Math.max(1.2, railH * 0.28));
        }

        g.restore();
    }

    // Helper: draw dangling catenary cable
    function drawCable(g, x0, y0, x1, y1, sag, width) {
        const mx = (x0 + x1) * 0.5;
        const my = Math.max(y0, y1) + sag;
        g.save();
        g.lineCap = "round";
        g.strokeStyle = PAL.ink;
        g.lineWidth = (width || 2.5) + 2.2;
        g.beginPath();
        g.moveTo(x0, y0);
        g.quadraticCurveTo(mx, my, x1, y1);
        g.stroke();

        g.strokeStyle = "#2b3442";
        g.lineWidth = width || 2.5;
        g.stroke();
        g.restore();
    }

    // Layer 5: Midground Space Station Superstructure Trusses & Cables (0.25x parallax)
    function buildSuperstructureLayer(cw, ch) {
        const c = makeCanvas(cw, ch);
        const g = c.getContext("2d");

        // Left vertical framing tower truss
        const leftX = cw * 0.095;
        drawTrussBeam(g, leftX, 0, leftX, ch * 0.92, Math.min(34, cw * 0.022), 36);
        drawTrussBeam(g, 0, ch * 0.16, leftX + 24, ch * 0.22, 22, 26);

        // Sweeping upper diagonal gantry truss (iconic diagonal beam in image_6ac41422.png)
        drawTrussBeam(g, cw * 0.28, -10, cw * 0.94, ch * 0.34, Math.min(44, ch * 0.044), 48);

        // Right vertical twin gantry towers & horizontal cross-bridge
        const rx1 = cw * 0.67;
        const rx2 = cw * 0.785;
        drawTrussBeam(g, rx1, 0, rx1, ch * 0.78, Math.min(32, cw * 0.020), 34);
        drawTrussBeam(g, rx2, 0, rx2, ch * 0.86, Math.min(32, cw * 0.020), 34);
        drawTrussBeam(g, rx1 - 22, ch * 0.16, cw, ch * 0.16, 20, 28);
        drawTrussBeam(g, rx1 - 14, ch * 0.39, rx2 + 14, ch * 0.39, 18, 24);

        // Secondary far-right angled docking strut
        drawTrussBeam(g, rx2, ch * 0.54, cw * 0.96, ch * 0.72, 24, 30);

        // Lower-left docking tie-beam framing bottom edge
        drawTrussBeam(g, cw * 0.08, ch * 0.78, cw * 0.44, ch * 0.78, 22, 26);

        // Dangling catenary cables between upper truss bays & towers
        drawCable(g, cw * 0.44, ch * 0.09, cw * 0.59, ch * 0.18, ch * 0.085, 2.4);
        drawCable(g, cw * 0.46, ch * 0.10, cw * 0.56, ch * 0.16, ch * 0.055, 1.8);
        drawCable(g, cw * 0.67, ch * 0.22, cw * 0.785, ch * 0.24, ch * 0.05, 2.0);
        drawCable(g, cw * 0.70, ch * 0.41, cw * 0.785, ch * 0.44, ch * 0.075, 2.2);
        drawCable(g, leftX, ch * 0.32, leftX + cw * 0.055, ch * 0.44, ch * 0.045, 2.0);

        // Small red/cyan navigation beacon LEDs on the right gantry cross-beam
        bgCache.beacons = [
            { x: rx1 - 6, y: ch * 0.16, col: "#ff5c6c", phase: 0.2 },
            { x: rx1 + 8, y: ch * 0.16, col: "#64dfdf", phase: 1.8 },
            { x: rx2 - 8, y: ch * 0.16, col: "#ff5c6c", phase: 3.1 },
            { x: rx2 + 6, y: ch * 0.16, col: "#64dfdf", phase: 4.5 },
            { x: leftX, y: ch * 0.19, col: "#64dfdf", phase: 2.4 },
        ];

        return c;
    }

    function ensureBackdrop(w, h) {
        if (bgCache.w === w && bgCache.h === h && bgCache.earthSprite) return;
        bgCache.w = w;
        bgCache.h = h;
        const padW = Math.round(w * 0.28);
        const padH = Math.round(h * 0.24);
        bgCache.padW = padW;
        bgCache.padH = padH;
        const cw = w + padW * 2;
        const ch = h + padH * 2;

        bgCache.starLayer = buildStarfieldLayer(cw, ch);
        const moonR = Math.max(32, Math.min(w, h) * 0.078);
        bgCache.moonSprite = buildMoonSprite(moonR);
        const earthR = Math.max(125, Math.min(w, h) * 0.305);
        bgCache.earthSprite = buildEarthSprite(earthR);
        bgCache.relayLayer = buildRelayAndDebrisLayer(cw, ch);
        bgCache.trussLayer = buildSuperstructureLayer(cw, ch);
    }

    function softOffset(val, maxShift) {
        return maxShift * Math.tanh(val / Math.max(1, maxShift));
    }

    // Strict canvas state isolation: wraps everything in ctx.save()/ctx.restore()
    // and resets globalAlpha = 1.0 & globalCompositeOperation = 'source-over'.
    function renderBackdrop(g, w, h, cam, animTime) {
        ensureBackdrop(w, h);
        const cx = (cam && cam.x) || 0;
        const cy = (cam && cam.y) || 0;
        const pw = bgCache.padW;
        const ph = bgCache.padH;
        const cw = w + pw * 2;
        const ch = h + ph * 2;
        const t = animTime || 0;

        g.save();
        g.globalAlpha = 1.0;
        g.globalCompositeOperation = "source-over";

        // Solid pitch-navy base
        g.fillStyle = PAL.space;
        g.fillRect(0, 0, w, h);

        // Layer 1: Deep Space & Multi-Tier Starfield (0.02x parallax)
        const ox1 = softOffset(cx * 0.02, pw * 0.9);
        const oy1 = softOffset(cy * 0.02 * 0.6, ph * 0.85);
        g.drawImage(bgCache.starLayer, -pw + ox1, -ph + oy1);

        // Subtle live star twinkle
        const stars = bgCache.twinkleStars;
        g.save();
        for (let i = 0; i < stars.length; i++) {
            const s = stars[i];
            const sx = s.x - pw + ox1;
            const sy = s.y - ph + oy1;
            if (sx < -10 || sx > w + 10 || sy < -10 || sy > h + 10) continue;
            const pulse = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * s.speed + s.phase));
            const len = s.r * (2.2 + pulse * 2.5);
            g.globalAlpha = 0.25 * pulse;
            g.strokeStyle = s.col;
            g.lineWidth = 0.85;
            g.beginPath();
            g.moveTo(sx - len, sy);
            g.lineTo(sx + len, sy);
            g.moveTo(sx, sy - len);
            g.lineTo(sx, sy + len);
            g.stroke();
        }
        g.restore();

        // Layer 1b: Distant upper-left orbital Sun rim bloom (physical light source illuminating Moon & Earth)
        const sunOx = softOffset(cx * 0.035, pw * 0.9);
        const sunOy = softOffset(cy * 0.035 * 0.5, ph * 0.85);
        const sunX = w * 0.04 + sunOx;
        const sunY = h * 0.05 + sunOy;
        const sunR = Math.max(w, h) * 0.46;
        g.save();
        g.globalCompositeOperation = "screen";
        const sunBloom = g.createRadialGradient(sunX, sunY, 2, sunX, sunY, sunR);
        const sunBreath = 0.92 + 0.08 * Math.sin(t * 0.7);
        sunBloom.addColorStop(0.0, `rgba(255, 250, 234, ${(0.58 * sunBreath).toFixed(3)})`);
        sunBloom.addColorStop(0.09, `rgba(218, 240, 255, ${(0.28 * sunBreath).toFixed(3)})`);
        sunBloom.addColorStop(0.32, "rgba(100, 196, 235, 0.09)");
        sunBloom.addColorStop(0.68, "rgba(43, 123, 186, 0.025)");
        sunBloom.addColorStop(1.0, "rgba(7, 11, 20, 0)");
        g.fillStyle = sunBloom;
        g.fillRect(0, 0, w, h);
        // Subtle crisp horizontal solar anamorphic flare streak
        const flareW = w * 0.34;
        const fg = g.createLinearGradient(sunX - flareW * 0.3, sunY, sunX + flareW, sunY + h * 0.08);
        fg.addColorStop(0, "rgba(255, 255, 255, 0)");
        fg.addColorStop(0.22, "rgba(220, 246, 255, 0.24)");
        fg.addColorStop(0.55, "rgba(100, 223, 223, 0.07)");
        fg.addColorStop(1, "rgba(100, 223, 223, 0)");
        g.fillStyle = fg;
        g.fillRect(0, Math.max(0, sunY - 12), sunX + flareW, 24);
        g.restore();

        // Layer 2: Cratered Pale-Gray Moon (0.05x parallax — upper-left sky)
        const ox2 = softOffset(cx * 0.05, pw * 0.92);
        const oy2 = softOffset(cy * 0.05 * 0.55, ph * 0.88);
        const ms = bgCache.moonSprite;
        const mx = w * 0.195 + ox2;
        const my = h * 0.255 + oy2;
        g.drawImage(ms, mx - ms.width * 0.5, my - ms.height * 0.5);

        // Layer 3: Glowing Earth Sphere (0.08x parallax — center-left)
        const ox3 = softOffset(cx * 0.08, pw * 0.94);
        const oy3 = softOffset(cy * 0.08 * 0.55, ph * 0.90);
        const es = bgCache.earthSprite;
        const ex = w * 0.375 + ox3;
        const ey = h * 0.525 + oy3;
        g.drawImage(es, ex - es.width * 0.5, ey - es.height * 0.5);

        // Live subtle breathing atmospheric Earthshine pulse around Earth
        g.save();
        g.globalCompositeOperation = "screen";
        const er = es.width * 0.44;
        const ep = 0.045 + 0.02 * Math.sin(t * 0.85);
        const eg = g.createRadialGradient(ex - er * 0.14, ey - er * 0.12, er * 0.52, ex, ey, er * 1.25);
        eg.addColorStop(0, `rgba(100, 223, 223, ${ep.toFixed(3)})`);
        eg.addColorStop(0.55, `rgba(64, 180, 220, ${(ep * 0.45).toFixed(3)})`);
        eg.addColorStop(1, "rgba(7, 11, 20, 0)");
        g.fillStyle = eg;
        g.beginPath();
        g.arc(ex, ey, er * 1.25, 0, Math.PI * 2);
        g.fill();
        g.restore();

        // Layer 4: Distant Orbital Relay & Slowly Drifting Debris (0.15x parallax)
        const ox4 = softOffset(cx * 0.15, pw * 0.96);
        const oy4 = softOffset(cy * 0.15 * 0.55, ph * 0.92);
        g.drawImage(bgCache.relayLayer, -pw + ox4, -ph + oy4);

        const debris = bgCache.driftingDebris;
        g.save();
        for (let i = 0; i < debris.length; i++) {
            const d = debris[i];
            const px = (((d.x + d.vx * t) % cw) + cw) % cw - pw + ox4;
            const py = (((d.y + d.vy * t) % ch) + ch) % ch - ph + oy4;
            if (px < -24 || px > w + 24 || py < -24 || py > h + 24) continue;
            g.save();
            g.translate(px, py);
            g.rotate(d.rot + d.rotSpd * t);
            g.beginPath();
            const pts = d.pts;
            g.moveTo(pts[0][0], pts[0][1]);
            for (let k = 1; k < pts.length; k++) g.lineTo(pts[k][0], pts[k][1]);
            g.closePath();
            g.fillStyle = d.col;
            g.fill();
            g.strokeStyle = PAL.ink;
            g.lineWidth = 1.2;
            g.stroke();
            g.strokeStyle = d.rim;
            g.lineWidth = 0.8;
            g.beginPath();
            g.moveTo(pts[0][0], pts[0][1]);
            g.lineTo(pts[1][0], pts[1][1]);
            g.stroke();
            g.restore();
        }
        g.restore();

        // Layer 5: Midground Space Station Superstructure Trusses & Cables (0.25x parallax)
        const ox5 = softOffset(cx * 0.25, pw * 0.98);
        const oy5 = softOffset(cy * 0.25 * 0.58, ph * 0.95);
        g.drawImage(bgCache.trussLayer, -pw + ox5, -ph + oy5);

        // Blinking navigation beacon LEDs on superstructure trusses
        const beacons = bgCache.beacons;
        g.save();
        for (let i = 0; i < beacons.length; i++) {
            const b = beacons[i];
            const bx = b.x - pw + ox5;
            const by = b.y - ph + oy5;
            if (bx < -16 || bx > w + 16 || by < -16 || by > h + 16) continue;
            const glow = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(t * 2.4 + b.phase));
            g.globalAlpha = 0.35 * glow;
            g.fillStyle = b.col;
            g.beginPath();
            g.arc(bx, by, 7, 0, Math.PI * 2);
            g.fill();
            g.globalAlpha = 0.92 * glow;
            g.fillRect(bx - 4, by - 1.5, 8, 3);
        }
        g.restore();

        g.restore();
        // Guaranteed post-restore state reset
        g.globalAlpha = 1.0;
        g.globalCompositeOperation = "source-over";
    }

    // Optional helper for rendering sleek dark gunmetal cross-braced tower shafts in level.custom
    function drawTowerShaft(ctx, x, y, w, h) {
        ctx.save();
        // Translucent dark orbital core behind trusses so Earth glow peeks slightly at edges
        const grad = ctx.createLinearGradient(x, y, x + w, y);
        grad.addColorStop(0, "rgba(13, 18, 28, 0.84)");
        grad.addColorStop(0.5, "rgba(22, 30, 44, 0.72)");
        grad.addColorStop(1, "rgba(10, 14, 22, 0.88)");
        ctx.fillStyle = grad;
        ctx.fillRect(x, y, w, h);

        // Internal cross-bracing steel diagonals
        const bay = Math.max(110, w * 0.48);
        const count = Math.ceil(h / bay);
        ctx.strokeStyle = "rgba(52, 66, 86, 0.55)";
        ctx.lineWidth = 4;
        ctx.beginPath();
        for (let i = 0; i < count; i++) {
            const by = y + i * bay;
            const ny = Math.min(y + h, by + bay);
            ctx.moveTo(x + 14, by);
            ctx.lineTo(x + w - 14, ny);
            ctx.moveTo(x + w - 14, by);
            ctx.lineTo(x + 14, ny);
            ctx.moveTo(x, by);
            ctx.lineTo(x + w, by);
        }
        ctx.stroke();

        // Outer vertical titanium framing rails + subtle cyan inner strips
        ctx.fillStyle = "#1a2230";
        ctx.fillRect(x, y, 16, h);
        ctx.fillRect(x + w - 16, y, 16, h);
        ctx.fillStyle = "rgba(100, 223, 223, 0.18)";
        ctx.fillRect(x + 16, y, 3, h);
        ctx.fillRect(x + w - 19, y, 3, h);

        ctx.strokeStyle = PAL.ink;
        ctx.lineWidth = 3.5;
        ctx.strokeRect(x, y, w, h);
        ctx.restore();
    }

    // =========================================================================
    // PART B: HAND-INKED AEROSPACE STATION TERRAIN & OFFSCREEN CHUNK CACHING
    // =========================================================================
    const terrainCache = {
        hullTileCanvas: null,
        goldFoilCanvas: null,
        blockTiles: null,
        sig: "",
        chunks: null,
        chunkSize: 1024,
        chunkPad: 110,
        bakeScale: 0.75,
    };

    // Seamlessly tileable dark gunmetal hex-plated hull interior texture
    function ensureHullTileAtlas() {
        if (!terrainCache.hullTileCanvas) {
            const R = 30;
            const dx = 1.5 * R;
            const dy = Math.sqrt(3) * R;
            const cols = 6;
            const rows = 6;
            const tw = Math.round(cols * dx);
            const th = Math.round(rows * dy);
            const c = makeCanvas(tw, th);
            const g = c.getContext("2d");

            g.fillStyle = PAL.hullCore;
            g.fillRect(0, 0, tw, th);

            const sx = tw / (cols * dx);
            const sy = th / (rows * dy);

            for (let col = -1; col <= cols + 1; col++) {
                const wc = ((col % cols) + cols) % cols;
                const yOff = (wc & 1) ? dy * 0.5 : 0;
                for (let row = -1; row <= rows + 1; row++) {
                    const wr = ((row % rows) + rows) % rows;
                    const cx = col * dx * sx;
                    const cy = (row * dy + yOff) * sy;
                    const h = hash2(wc, wr, 409);
                    const shade = 24 + Math.round(h * 12);

                    g.beginPath();
                    for (let i = 0; i < 6; i++) {
                        const a = (i * Math.PI) / 3;
                        const vx = cx + Math.cos(a) * R * sx * 0.96;
                        const vy = cy + Math.sin(a) * R * sy * 0.96;
                        if (i === 0) g.moveTo(vx, vy);
                        else g.lineTo(vx, vy);
                    }
                    g.closePath();
                    g.fillStyle = `rgb(${shade}, ${shade + 6}, ${shade + 16})`;
                    g.fill();
                    g.strokeStyle = PAL.hullSeam;
                    g.lineWidth = 2.0;
                    g.stroke();

                    // Subtle top-left bevel highlight inside hex plate
                    g.beginPath();
                    const a3 = Math.PI, a4 = (4 * Math.PI) / 3, a5 = (5 * Math.PI) / 3;
                    g.moveTo(cx + Math.cos(a3) * (R - 2.5) * sx, cy + Math.sin(a3) * (R - 2.5) * sy);
                    g.lineTo(cx + Math.cos(a4) * (R - 2.5) * sx, cy + Math.sin(a4) * (R - 2.5) * sy);
                    g.lineTo(cx + Math.cos(a5) * (R - 2.5) * sx, cy + Math.sin(a5) * (R - 2.5) * sy);
                    g.strokeStyle = "rgba(130, 155, 185, 0.14)";
                    g.lineWidth = 1.0;
                    g.stroke();
                }
            }

            // Occasional riveted armor panel seams
            g.strokeStyle = "rgba(8, 11, 18, 0.65)";
            g.lineWidth = 2.4;
            g.beginPath();
            g.moveTo(0, th * 0.5);
            g.lineTo(tw, th * 0.5);
            g.moveTo(tw * 0.5, 0);
            g.lineTo(tw * 0.5, th);
            g.stroke();

            terrainCache.hullTileCanvas = c;
        }
        return terrainCache.hullTileCanvas;
    }

    // Seamlessly tileable crumpled gold-foil MLI thermal insulation texture
    function ensureGoldFoilTile() {
        if (!terrainCache.goldFoilCanvas) {
            const sz = 160;
            const c = makeCanvas(sz, sz);
            const g = c.getContext("2d");
            const noise = makeSimplex(60413);
            const img = g.createImageData(sz, sz);
            const d = img.data;

            for (let y = 0; y < sz; y++) {
                for (let x = 0; x < sz; x++) {
                    // Periodic crinkled facet sampling
                    const ax = (x / sz) * Math.PI * 2;
                    const ay = (y / sz) * Math.PI * 2;
                    const u = Math.cos(ax) * 1.4 + Math.sin(ay) * 0.6;
                    const v = Math.sin(ax) * 1.4 + Math.cos(ay) * 0.6;
                    const n1 = Math.abs(noise(u * 3.1, v * 3.1));
                    const n2 = Math.abs(noise(u * 6.5 + 3.2, v * 6.5 - 1.9));
                    // Sharp ridged metallic foil creases
                    const crinkle = clamp01(1.0 - (n1 * 0.65 + n2 * 0.35) * 1.35);
                    const spec = Math.pow(crinkle, 2.4);
                    const idx = (y * sz + x) * 4;
                    d[idx] = Math.min(255, Math.round(115 + crinkle * 115 + spec * 35));
                    d[idx + 1] = Math.min(255, Math.round(80 + crinkle * 102 + spec * 52));
                    d[idx + 2] = Math.min(255, Math.round(12 + crinkle * 38 + spec * 95));
                    d[idx + 3] = 255;
                }
            }
            g.putImageData(img, 0, 0);
            terrainCache.goldFoilCanvas = c;
        }
        return terrainCache.goldFoilCanvas;
    }

    // Movable physics block textures matching reference tileset (ceramic, gold-foil, steel truss)
    function getBlockTileCanvases() {
        if (!terrainCache.blockTiles) {
            // Variant 0: White ceramic & titanium armored crate with cyan seam
            const c0 = makeCanvas(128, 128);
            const g0 = c0.getContext("2d");
            g0.fillStyle = "#5c6675";
            g0.fillRect(0, 0, 128, 128);
            g0.fillStyle = "#7a8596";
            g0.fillRect(6, 6, 116, 116);
            g0.strokeStyle = PAL.ink;
            g0.lineWidth = 4;
            g0.strokeRect(2, 2, 124, 124);
            g0.lineWidth = 2.5;
            g0.strokeRect(14, 14, 100, 100);
            g0.beginPath();
            g0.moveTo(64, 14); g0.lineTo(64, 114);
            g0.moveTo(14, 64); g0.lineTo(114, 64);
            g0.stroke();
            g0.fillStyle = "rgba(100, 223, 223, 0.65)";
            g0.fillRect(20, 8, 88, 3);

            // Variant 1: Crumpled gold-foil MLI thermal cube
            const c1 = makeCanvas(128, 128);
            const g1 = c1.getContext("2d");
            const foil = ensureGoldFoilTile();
            g1.drawImage(foil, 0, 0, 128, 128);
            g1.strokeStyle = PAL.ink;
            g1.lineWidth = 5;
            g1.strokeRect(2.5, 2.5, 123, 123);
            g1.strokeStyle = "rgba(255, 243, 176, 0.55)";
            g1.lineWidth = 2;
            g1.strokeRect(7, 7, 114, 114);

            // Variant 2: Beveled dark gunmetal cargo crate with titanium ribs
            const c2 = makeCanvas(128, 128);
            const g2 = c2.getContext("2d");
            g2.fillStyle = "#262f3d";
            g2.fillRect(0, 0, 128, 128);
            g2.strokeStyle = "#48566b";
            g2.lineWidth = 5;
            g2.beginPath();
            g2.moveTo(12, 12); g2.lineTo(116, 116);
            g2.moveTo(116, 12); g2.lineTo(12, 116);
            g2.stroke();
            g2.strokeStyle = PAL.ink;
            g2.lineWidth = 5;
            g2.strokeRect(2.5, 2.5, 123, 123);
            g2.strokeStyle = "#8d99ae";
            g2.lineWidth = 2;
            g2.strokeRect(10, 10, 108, 108);

            terrainCache.blockTiles = [c0, c1, c2];
        }
        return terrainCache.blockTiles;
    }

    function pointInBody(x, y, body) {
        const b = body.bounds;
        if (x < b.min.x || x > b.max.x || y < b.min.y || y > b.max.y) return false;
        const verts = body.vertices;
        let inside = false;
        for (let i = 0, j = verts.length - 1; i < verts.length; j = i++) {
            const xi = verts[i].x, yi = verts[i].y;
            const xj = verts[j].x, yj = verts[j].y;
            if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi)) {
                inside = !inside;
            }
        }
        return inside;
    }

    // Use Matter.Query.point to detect whether a sample point sits inside another solid map body
    function isInsideOtherMapBody(x, y, bodies, selfBody, skipIdx) {
        if (typeof Matter !== "undefined" && Matter.Query && typeof Matter.Query.point === "function") {
            const hits = Matter.Query.point(bodies, { x, y });
            for (let i = 0; i < hits.length; i++) {
                const h = hits[i];
                if (!h || h.isRay) continue;
                if (h !== selfBody && h.parent !== selfBody) return true;
            }
            return false;
        }
        for (let i = 0; i < bodies.length; i++) {
            if (i === skipIdx) continue;
            if (pointInBody(x, y, bodies[i])) return true;
        }
        return false;
    }

    function isEdgeSampleExposed(mx, my, nx, ny, bodies, selfBody, skipIdx) {
        // Sample 6px outside along the outward normal (and 2px to catch tight kissing overlaps)
        if (isInsideOtherMapBody(mx + nx * 6, my + ny * 6, bodies, selfBody, skipIdx)) return false;
        if (isInsideOtherMapBody(mx + nx * 2, my + ny * 2, bodies, selfBody, skipIdx)) return false;
        return true;
    }

    function mapSignature(mapList) {
        if (!mapList || !mapList.length) return "empty";
        const n = mapList.length;
        const a = mapList[0].position;
        const m = mapList[n >> 1].position;
        const z = mapList[n - 1].position;
        return `${n}|${Math.round(a.x)},${Math.round(a.y)}|${Math.round(m.x)},${Math.round(m.y)}|${Math.round(z.x)},${Math.round(z.y)}`;
    }

    function invalidateTerrain() {
        terrainCache.chunks = null;
        terrainCache.sig = "";
    }

    function getOrCreateChunk(mapObj, cx, cy) {
        const key = `${cx},${cy}`;
        let ch = mapObj.get(key);
        if (!ch) {
            ch = {
                cx, cy,
                minX: cx * terrainCache.chunkSize,
                minY: cy * terrainCache.chunkSize,
                maxX: (cx + 1) * terrainCache.chunkSize,
                maxY: (cy + 1) * terrainCache.chunkSize,
                bodyIndices: new Set(),
                topSegs: [],
                sideSegs: [],
                botSegs: [],
                allExposedSegs: [],
                props: [],
                underTrusses: [],
                thrusters: [],
                cables: [],
                mapPath: null,
                exposedOutlinePath: null,
                canvas: null,
                bakedDetail: null,
            };
            mapObj.set(key, ch);
        }
        return ch;
    }

    function buildTerrainChunks(mapList) {
        const CS = terrainCache.chunkSize;
        const PAD = terrainCache.chunkPad;
        const chunkMap = new Map();

        if (typeof gravitronRenderer !== "undefined" && gravitronRenderer.ensureDepthFog) {
            gravitronRenderer.ensureDepthFog(mapList);
        }

        for (let bi = 0; bi < mapList.length; bi++) {
            const body = mapList[bi];
            if (!body || body.isRay || !body.vertices || body.vertices.length < 3) continue;
            const b = body.bounds;
            const cMinX = Math.floor((b.min.x - PAD) / CS);
            const cMaxX = Math.floor((b.max.x + PAD) / CS);
            const cMinY = Math.floor((b.min.y - PAD) / CS);
            const cMaxY = Math.floor((b.max.y + PAD) / CS);
            for (let cx = cMinX; cx <= cMaxX; cx++) {
                for (let cy = cMinY; cy <= cMaxY; cy++) {
                    getOrCreateChunk(chunkMap, cx, cy).bodyIndices.add(bi);
                }
            }

            const verts = body.vertices;
            let area2 = 0;
            for (let i = 0; i < verts.length; i++) {
                const v0 = verts[i];
                const v1 = verts[(i + 1) % verts.length];
                area2 += v0.x * v1.y - v1.x * v0.y;
            }
            const sign = area2 >= 0 ? 1 : -1;

            for (let i = 0; i < verts.length; i++) {
                const v0 = verts[i];
                const v1 = verts[(i + 1) % verts.length];
                const ex = v1.x - v0.x;
                const ey = v1.y - v0.y;
                const len = Math.hypot(ex, ey);
                if (len < 14) continue;

                const nx = (ey / len) * sign;
                const ny = (-ex / len) * sign;

                const step = 24;
                const subCount = Math.max(1, Math.min(280, Math.ceil(len / step)));
                let runStart = -1;

                const flushRun = (sIdx, eIdx) => {
                    const t0 = sIdx / subCount;
                    const t1 = eIdx / subCount;
                    const ax = v0.x + ex * t0;
                    const ay = v0.y + ey * t0;
                    const bx = v0.x + ex * t1;
                    const by = v0.y + ey * t1;
                    const rLen = Math.hypot(bx - ax, by - ay);
                    if (rLen < 8) return;

                    const seg = { ax, ay, bx, by, nx, ny, len: rLen, bodyH: b.max.y - b.min.y };
                    const sMinX = Math.floor((Math.min(ax, bx) - PAD) / CS);
                    const sMaxX = Math.floor((Math.max(ax, bx) + PAD) / CS);
                    const sMinY = Math.floor((Math.min(ay, by) - PAD) / CS);
                    const sMaxY = Math.floor((Math.max(ay, by) + PAD) / CS);

                    for (let cx = sMinX; cx <= sMaxX; cx++) {
                        for (let cy = sMinY; cy <= sMaxY; cy++) {
                            const ch = getOrCreateChunk(chunkMap, cx, cy);
                            ch.allExposedSegs.push(seg);
                            if (ny < -0.42) {
                                ch.topSegs.push(seg);
                            } else if (ny > 0.55) {
                                ch.botSegs.push(seg);
                            } else {
                                ch.sideSegs.push(seg);
                            }
                        }
                    }
                };

                for (let s = 0; s < subCount; s++) {
                    const tm = (s + 0.5) / subCount;
                    const mx = v0.x + ex * tm;
                    const my = v0.y + ey * tm;
                    const exposed = isEdgeSampleExposed(mx, my, nx, ny, mapList, body, bi);
                    if (exposed) {
                        if (runStart === -1) runStart = s;
                    } else if (runStart !== -1) {
                        flushRun(runStart, s);
                        runStart = -1;
                    }
                }
                if (runStart !== -1) flushRun(runStart, subCount);
            }
        }

        for (const ch of chunkMap.values()) {
            const mp = new Path2D();
            for (const bi of ch.bodyIndices) {
                const verts = mapList[bi].vertices;
                mp.moveTo(verts[0].x, verts[0].y);
                for (let k = 1; k < verts.length; k++) mp.lineTo(verts[k].x, verts[k].y);
                mp.closePath();
            }
            ch.mapPath = mp;

            // Build exterior-only outline path (zero shared interior polygon seams!)
            const ep = new Path2D();
            for (let i = 0; i < ch.allExposedSegs.length; i++) {
                const s = ch.allExposedSegs[i];
                ep.moveTo(s.ax, s.ay);
                ep.lineTo(s.bx, s.by);
            }
            ch.exposedOutlinePath = ep;

            // Surface props on wide flat horizontal top decks (mini parabolic dish antennas & crate stacks)
            for (const s of ch.topSegs) {
                if (Math.abs(s.ny) < 0.92 || s.len < 220) continue;
                let x0 = s.ax, y0 = s.ay, x1 = s.bx;
                if (x1 < x0) { x0 = s.bx; y0 = s.by; x1 = s.ax; }
                const span = x1 - x0;
                const slots = Math.min(4, Math.floor(span / 420));
                for (let k = 0; k < slots; k++) {
                    const roll = hash2(Math.round(x0 * 0.05) + k * 13, Math.round(y0 * 0.05), 881);
                    if (roll > 0.52) continue;
                    const px = x0 + 95 + ((k + 0.35 + roll * 0.35) / Math.max(1, slots)) * (span - 190);
                    const py = y0;
                    if (px < ch.minX - PAD || px > ch.maxX + PAD || py < ch.minY - PAD || py > ch.maxY + PAD) continue;
                    if (roll < 0.24) {
                        ch.props.push({ kind: "dish", x: px, y: py, r: 22 + roll * 28, flip: (k & 1) ? -1 : 1 });
                    } else {
                        ch.props.push({ kind: "crates", x: px, y: py, s: 0.85 + (roll - 0.24) * 1.1 });
                    }
                }
            }

            // Underside steel support trusses, thrusters & dangling cables beneath exposed flat bottom edges
            for (const s of ch.botSegs) {
                if (Math.abs(s.ny) < 0.90 || s.len < 110) continue;
                let x0 = s.ax, y0 = s.ay, x1 = s.bx;
                if (x1 < x0) { x0 = s.bx; y0 = s.by; x1 = s.ax; }
                const span = x1 - x0;
                const inset = Math.min(28, span * 0.12);
                const tx0 = x0 + inset;
                const tx1 = x1 - inset;
                const tLen = tx1 - tx0;
                if (tLen < 60) continue;

                const trussH = Math.min(28, Math.max(18, s.bodyH * 0.22));
                ch.underTrusses.push({ x0: tx0, x1: tx1, y: y0 + trussH * 0.5, h: trussH });

                // Flared RCS thruster nozzles mounted beneath truss
                const thrCount = Math.max(1, Math.min(4, Math.floor(tLen / 340)));
                for (let k = 0; k < thrCount; k++) {
                    const roll = hash2(Math.round(tx0 * 0.05) + k * 19, Math.round(y0 * 0.05), 1123);
                    if (tLen < 220 && roll > 0.65) continue;
                    const px = tx0 + ((k + 0.5) / thrCount) * tLen + (roll - 0.5) * Math.min(40, tLen * 0.2);
                    if (px < ch.minX - PAD || px > ch.maxX + PAD || y0 < ch.minY - PAD || y0 > ch.maxY + PAD) continue;
                    ch.thrusters.push({ x: px, y: y0 + trussH, s: 0.85 + (roll * 0.35) });
                }

                // Dangling underside cables
                if (tLen > 160) {
                    const cCount = Math.min(3, Math.floor(tLen / 280));
                    for (let k = 0; k < cCount; k++) {
                        const r = hash2(Math.round(tx0 * 0.07) + k * 7, Math.round(y0 * 0.07), 1499);
                        if (r > 0.68) continue;
                        const cx0 = tx0 + (k / Math.max(1, cCount)) * tLen * 0.8 + 18;
                        const cx1 = Math.min(tx1 - 12, cx0 + 75 + r * 95);
                        if (cx1 < ch.minX - PAD || cx0 > ch.maxX + PAD) continue;
                        ch.cables.push({ x0: cx0, x1: cx1, y: y0 + trussH - 2, sag: 18 + r * 28 });
                    }
                }
            }
        }

        terrainCache.chunks = chunkMap;
    }

    function drawThrusterNozzle(g, x, y, s) {
        g.save();
        g.translate(x, y);
        g.scale(s, s);
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.0;

        // Mounting collar
        g.fillStyle = "#3a4556";
        g.fillRect(-14, 0, 28, 8);
        g.strokeRect(-14, 0, 28, 8);

        // Bell nozzle
        g.beginPath();
        g.moveTo(-10, 8);
        g.lineTo(-16, 30);
        g.lineTo(16, 30);
        g.lineTo(10, 8);
        g.closePath();
        const ng = g.createLinearGradient(-16, 0, 16, 0);
        ng.addColorStop(0, "#7c8999");
        ng.addColorStop(0.35, "#485364");
        ng.addColorStop(0.8, "#1e2530");
        ng.addColorStop(1, "#12161e");
        g.fillStyle = ng;
        g.fill();
        g.stroke();

        // Cooling bands
        g.strokeStyle = PAL.ink;
        g.lineWidth = 1.4;
        g.beginPath();
        g.moveTo(-12.5, 16); g.lineTo(12.5, 16);
        g.moveTo(-14.5, 24); g.lineTo(14.5, 24);
        g.stroke();

        // Tiny dim cyan ion rim inside nozzle exit
        g.fillStyle = "rgba(100, 223, 223, 0.25)";
        g.fillRect(-13, 30, 26, 3);
        g.restore();
    }

    function drawSurfaceProp(g, p) {
        g.save();
        if (p.kind === "dish") {
            g.translate(p.x, p.y - 2);
            g.scale(p.flip, 1);
            // Pedestal base bolted to white ceramic deck
            g.fillStyle = "#6c7888";
            g.strokeStyle = PAL.ink;
            g.lineWidth = 2.0;
            g.beginPath();
            g.moveTo(-14, 0);
            g.lineTo(-9, -18);
            g.lineTo(9, -18);
            g.lineTo(14, 0);
            g.closePath();
            g.fill();
            g.stroke();
            drawParabolicDish(g, 2, -28, p.r, -0.58, "#6e7a8a", "#dce4ee");
        } else if (p.kind === "crates") {
            g.translate(p.x, p.y);
            g.scale(p.s, p.s);
            const boxes = [
                [-26, -24, 24, 24, "#5c6675"],
                [-1, -24, 24, 24, "#4b5563"],
                [-14, -48, 24, 24, "#6b7686"],
            ];
            for (let i = 0; i < boxes.length; i++) {
                const [bx, by, bw, bh, col] = boxes[i];
                g.fillStyle = col;
                g.strokeStyle = PAL.ink;
                g.lineWidth = 2.0;
                g.fillRect(bx, by, bw, bh);
                g.strokeRect(bx, by, bw, bh);
                g.strokeStyle = "rgba(11, 14, 20, 0.45)";
                g.lineWidth = 1.2;
                g.strokeRect(bx + 4, by + 4, bw - 8, bh - 8);
                g.fillStyle = "rgba(220, 232, 245, 0.25)";
                g.fillRect(bx + 2, by + 2, bw - 4, 3);
            }
        }
        g.restore();
    }

    // Draw an inward-offset bevel ribbon along an exposed edge (stroke only longitudinal rails, never end-cap seams)
    function strokeInwardStrip(g, seg, offsetA, offsetB, fillStyle, strokeRails) {
        const { ax, ay, bx, by, nx, ny } = seg;
        const ix = -nx, iy = -ny;
        g.beginPath();
        g.moveTo(ax + ix * offsetA, ay + iy * offsetA);
        g.lineTo(bx + ix * offsetA, by + iy * offsetA);
        g.lineTo(bx + ix * offsetB, by + iy * offsetB);
        g.lineTo(ax + ix * offsetB, ay + iy * offsetB);
        g.closePath();
        g.fillStyle = fillStyle;
        g.fill();
        if (strokeRails) {
            g.strokeStyle = PAL.ink;
            g.lineWidth = 1.8;
            g.beginPath();
            g.moveTo(ax + ix * offsetB, ay + iy * offsetB);
            g.lineTo(bx + ix * offsetB, by + iy * offsetB);
            g.stroke();
        }
    }

    function bakeChunkCanvas(ch, mapList, showDetail) {
        const CS = terrainCache.chunkSize;
        const scale = terrainCache.bakeScale;
        const pxSize = Math.max(64, Math.round(CS * scale));
        const c = ch.canvas || makeCanvas(pxSize, pxSize);
        if (c.width !== pxSize || c.height !== pxSize) {
            c.width = pxSize;
            c.height = pxSize;
        }
        const g = c.getContext("2d");
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, pxSize, pxSize);

        g.save();
        g.scale(scale, scale);
        g.translate(-ch.minX, -ch.minY);
        g.globalAlpha = 1.0;
        g.lineJoin = "round";
        g.lineCap = "round";

        const hullTile = ensureHullTileAtlas();
        const goldTile = ensureGoldFoilTile();
        const hullPat = g.createPattern(hullTile, "repeat");
        const goldPat = g.createPattern(goldTile, "repeat");

        // Pass 1: Underside steel cross-bracing support trusses, dangling cables & RCS thrusters
        if (showDetail) {
            for (let i = 0; i < ch.cables.length; i++) {
                const cb = ch.cables[i];
                drawCable(g, cb.x0, cb.y, cb.x1, cb.y, cb.sag, 2.6);
            }
            for (let i = 0; i < ch.underTrusses.length; i++) {
                const tr = ch.underTrusses[i];
                drawTrussBeam(g, tr.x0, tr.y, tr.x1, tr.y, tr.h, tr.h * 1.25);
            }
            for (let i = 0; i < ch.thrusters.length; i++) {
                const th = ch.thrusters[i];
                drawThrusterNozzle(g, th.x, th.y, th.s);
            }
            // Surface decor props (mini dishes & cargo crates resting on top decks)
            for (let i = 0; i < ch.props.length; i++) {
                drawSurfaceProp(g, ch.props[i]);
            }
        }

        // Pass 2: Seamless interior texture fill for ALL map bodies FIRST (NO individual polygon strokes!)
        g.fillStyle = hullPat || PAL.hullCore;
        g.fill(ch.mapPath);

        // Pass 3: Clipped interior 4-block Terraria depth-fog + exposed-only edge AO & armor trim
        g.save();
        g.clip(ch.mapPath);

        if (typeof gravitronRenderer !== "undefined" && gravitronRenderer.drawDepthFog) {
            gravitronRenderer.drawDepthFog(g, mapList, {
                minX: ch.minX - 16,
                maxX: ch.maxX + 16,
                minY: ch.minY - 16,
                maxY: ch.maxY + 16,
            });
        }

        if (showDetail) {
            // Subtle inner dark AO along EXPOSED exterior edges only (never across shared interior seams!)
            g.strokeStyle = "rgba(7, 11, 20, 0.42)";
            g.lineWidth = 18;
            g.stroke(ch.exposedOutlinePath);

            // Exposed bottom hull plates: titanium underside bevel + dim cyan edge strip
            for (let i = 0; i < ch.botSegs.length; i++) {
                const s = ch.botSegs[i];
                const thin = s.bodyH < 60;
                strokeInwardStrip(g, s, 0, thin ? 7 : 12, "#2f3a4a", true);
                strokeInwardStrip(g, s, thin ? 2 : 3, thin ? 4.5 : 6, "rgba(100, 223, 223, 0.35)", false);
            }

            // Exposed side hull edges: beveled titanium-ceramic shell + cyan seam + gold-foil thermal strip
            for (let i = 0; i < ch.sideSegs.length; i++) {
                const s = ch.sideSegs[i];
                const sunlit = s.nx < -0.2;
                strokeInwardStrip(g, s, 0, 10, sunlit ? PAL.ceramicMid : "#7f8c9e", true);
                strokeInwardStrip(g, s, 10, 13.5, "rgba(100, 223, 223, 0.80)", false);
                strokeInwardStrip(g, s, 13.5, 24, goldPat || PAL.goldMid, true);
            }

            // Exposed top surfaces: iconic White Ceramic Cap + glowing Cyan Seam + Crumpled Gold-Foil Band!
            for (let i = 0; i < ch.topSegs.length; i++) {
                const s = ch.topSegs[i];
                const thin = s.bodyH < 56;
                const capH = thin ? 10 : 14;
                const seamH = thin ? 3 : 4;
                const foilH = thin ? 10 : 15;

                // Soft shadow under the gold-foil band into the dark hex hull
                strokeInwardStrip(g, s, capH + seamH + foilH, capH + seamH + foilH + 10, "rgba(5, 8, 14, 0.55)", false);
                // Crumpled gold-foil thermal MLI insulation band
                strokeInwardStrip(g, s, capH + seamH, capH + seamH + foilH, goldPat || PAL.goldMid, true);
                // Highlight glint along top of gold foil
                strokeInwardStrip(g, s, capH + seamH + 1, capH + seamH + 3.2, "rgba(255, 245, 190, 0.55)", false);
                // Glowing cyan aerospace seam strip (#64dfdf)
                strokeInwardStrip(g, s, capH, capH + seamH, PAL.atmoCyan, false);
                // White ceramic top deck plate (#f2f6fa -> #d8e0ea)
                strokeInwardStrip(g, s, 0, capH, PAL.ceramicMid, true);
                strokeInwardStrip(g, s, 0, capH * 0.52, PAL.ceramicBright, false);
            }
        }
        g.restore();

        // Pass 4: Outer dark ink contour on EXPOSED exterior edges ONLY + sunlit top crown highlight
        g.strokeStyle = PAL.ink;
        g.lineWidth = showDetail ? 4.4 : 2.8;
        g.stroke(ch.exposedOutlinePath);

        if (showDetail) {
            g.strokeStyle = "rgba(255, 255, 255, 0.88)";
            g.lineWidth = 2.0;
            g.beginPath();
            for (let i = 0; i < ch.topSegs.length; i++) {
                const s = ch.topSegs[i];
                g.moveTo(s.ax, s.ay + 1.5);
                g.lineTo(s.bx, s.by + 1.5);
            }
            g.stroke();
        }

        g.restore();
        ch.canvas = c;
        ch.bakedDetail = showDetail;
    }

    function prebake(mapList, showDetail, viewW, viewH) {
        if (viewW > 0 && viewH > 0) {
            ensureBackdrop(Math.round(viewW), Math.round(viewH));
        }
        if (!mapList || !mapList.length) return;
        const sig = mapSignature(mapList);
        if (!terrainCache.chunks || terrainCache.sig !== sig) {
            terrainCache.sig = sig;
            buildTerrainChunks(mapList);
        }
        const detail = showDetail !== false;
        for (const ch of terrainCache.chunks.values()) {
            if (!ch.canvas || ch.bakedDetail !== detail) {
                bakeChunkCanvas(ch, mapList, detail);
            }
        }
    }

    function drawTerrain(ctx, mapList, showDetail) {
        if (!mapList || !mapList.length) return false;
        const sig = mapSignature(mapList);
        if (!terrainCache.chunks || terrainCache.sig !== sig) {
            terrainCache.sig = sig;
            buildTerrainChunks(mapList);
        }

        const CS = terrainCache.chunkSize;
        const rawVb = (typeof simulation !== "undefined" && simulation.draw && simulation.draw.updateViewBounds)
            ? simulation.draw.updateViewBounds(260)
            : null;
        const vMinX = rawVb && Number.isFinite(rawVb.left) ? rawVb.left : (rawVb && Number.isFinite(rawVb.minX) ? rawVb.minX : -8000);
        const vMaxX = rawVb && Number.isFinite(rawVb.right) ? rawVb.right : (rawVb && Number.isFinite(rawVb.maxX) ? rawVb.maxX : 8000);
        const vMinY = rawVb && Number.isFinite(rawVb.top) ? rawVb.top : (rawVb && Number.isFinite(rawVb.minY) ? rawVb.minY : -6000);
        const vMaxY = rawVb && Number.isFinite(rawVb.bottom) ? rawVb.bottom : (rawVb && Number.isFinite(rawVb.maxY) ? rawVb.maxY : 6000);

        const cMinX = Math.max(-24, Math.floor(vMinX / CS));
        const cMaxX = Math.min(24, Math.floor(vMaxX / CS));
        const cMinY = Math.max(-24, Math.floor(vMinY / CS));
        const cMaxY = Math.min(24, Math.floor(vMaxY / CS));

        let drewAny = false;
        ctx.save();
        ctx.globalAlpha = 1.0;
        ctx.globalCompositeOperation = "source-over";
        ctx.imageSmoothingEnabled = true;

        for (let cx = cMinX; cx <= cMaxX; cx++) {
            for (let cy = cMinY; cy <= cMaxY; cy++) {
                const ch = terrainCache.chunks.get(`${cx},${cy}`);
                if (!ch) continue;
                drewAny = true;
                if (!ch.canvas || ch.bakedDetail !== showDetail) {
                    bakeChunkCanvas(ch, mapList, showDetail);
                }
                ctx.drawImage(ch.canvas, ch.minX - 0.75, ch.minY - 0.75, CS + 1.5, CS + 1.5);
            }
        }

        ctx.restore();
        ctx.globalAlpha = 1.0;
        ctx.globalCompositeOperation = "source-over";
        return drewAny;
    }

    return {
        renderBackdrop,
        drawTerrain,
        drawTowerShaft,
        prebake,
        invalidateTerrain,
        getBlockTileCanvases,
    };
})();

// High-detail procedural 5-layer space parallax backdrop & hand-inked
// contoured asteroid rock / alien turf terrain renderer for the "gravitron" level.
const gravitronRenderer = (() => {
    "use strict";

    // ---------- Deterministic PRNG & 2D Simplex / Value Noise ----------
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

    // Fast 2D Simplex Noise (Gustavson)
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
            const X0 = i - t;
            const Y0 = j - t;
            const x0 = xin - X0;
            const y0 = yin - Y0;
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
            return 70 * (n0 + n1 + n2); // approx [-1, 1]
        };
    }

    function fbm(noiseFn, x, y, octaves = 4, lacunarity = 2.05, gain = 0.5) {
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

    function makeCanvas(w, h) {
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(w));
        c.height = Math.max(1, Math.round(h));
        return c;
    }

    // ---------- Palette Constants (matching references) ----------
    const PAL = {
        space: "#07090d",
        nebulaRust: "#5c280e",
        sunPrimary: "#ffb703",
        sunCyan: "#a8dadc",
        sunGold: "#ffd166",
        oceanDeep: [24, 56, 64],
        oceanMid: [42, 92, 102],     // #2a5c66
        oceanShallow: [60, 118, 126],
        landDark: [52, 74, 38],
        landOlive: [79, 109, 58],    // #4f6d3a
        landBright: [110, 142, 76],
        cloudSage: [207, 214, 184],  // #cfd6b8
        cloudShade: [158, 168, 138],
        sunHighlight: [217, 237, 146], // #d9ed92
        limeMid: [168, 206, 46],
        rimCyan: "#48cae4",
        ink: "#0d0f12",
        rockCore: "#1c1e21",
        rockMid1: "#2d312e",
        rockMid2: "#383d38",
        rockMid3: "#4a4e4d",
        rockLight: "#5a6156",
        rockRimSun: "#b5b07a",
        mossDark: "#354b25",
        mossMid: "#4f6d3a",
        mossLight: "#7a9456",
        mossSun: "#d9ed92",
        tealRim: "#2a5c66",
    };

    // =========================================================================
    // PART A: 5-LAYER PROCEDURAL SPACE PARALLAX BACKDROP
    // =========================================================================
    const bgCache = {
        w: 0,
        h: 0,
        starNebula: null,
        twinkleStars: [],
        sunsCanvas: null,
        planetCanvas: null,
        farRingCanvas: null,
        nearRingCanvas: null,
        padW: 0,
        padH: 0,
    };

    function buildStarNebulaLayer(cw, ch) {
        const c = makeCanvas(cw, ch);
        const g = c.getContext("2d");
        const noiseA = makeSimplex(104729);
        const noiseB = makeSimplex(224737);
        const rand = mulberry32(99173);

        // Deep space base (#07090d)
        const baseGrad = g.createLinearGradient(0, 0, cw, ch);
        baseGrad.addColorStop(0, "#120c08");
        baseGrad.addColorStop(0.28, "#09090d");
        baseGrad.addColorStop(0.68, "#07090d");
        baseGrad.addColorStop(1, "#05070b");
        g.fillStyle = baseGrad;
        g.fillRect(0, 0, cw, ch);

        // Low-res domain-warped diagonal warm rust-amber cosmic dust bands (#5c280e)
        const nw = 320;
        const nh = Math.max(180, Math.round((nw * ch) / cw));
        const nc = makeCanvas(nw, nh);
        const ng = nc.getContext("2d");
        const img = ng.createImageData(nw, nh);
        const d = img.data;

        for (let y = 0; y < nh; y++) {
            const v = y / nh;
            for (let x = 0; x < nw; x++) {
                const u = x / nw;
                // Diagonal coordinates (tilted dust bands flowing top-left -> mid-right)
                const diag1 = (u * 0.85 + v * 0.62) - 0.36;
                const band1 = Math.exp(-diag1 * diag1 * 8.5);
                // Secondary warm streak sweeping upper-left -> lower-right
                const diag2 = (u * 0.65 - v * 0.72) + 0.14;
                const band2 = Math.exp(-diag2 * diag2 * 14.0) * (1 - v * 0.45);
                // Subtle cool deep-space teal wisp opposite the suns
                const diag3 = (u - 0.65) * (u - 0.65) + (v - 0.52) * (v - 0.52);
                const coolPocket = Math.exp(-diag3 * 5.0);

                // Domain-warped FBM along the diagonal direction
                const sx = u * 3.8 + v * 1.4;
                const sy = v * 3.8 - u * 1.2;
                const wx = fbm(noiseA, sx, sy, 3);
                const wy = fbm(noiseB, sx + 4.3, sy - 2.1, 3);
                const cloud = clamp01(fbm(noiseA, sx + wx * 1.45, sy + wy * 1.45, 4) * 0.58 + 0.48);
                const streak = clamp01(fbm(noiseB, sx * 2.6 + wx, sy * 0.65 + wy, 3) * 0.55 + 0.45);

                // Rust-amber intensity (#5c280e = 92, 40, 14) + subtle upper-left warmth
                const upperLeftGlow = Math.exp(-(u * u * 3.2 + v * v * 3.6));
                const dust = (band1 * 0.62 + band2 * 0.48) * (cloud * 0.72 + streak * 0.45);
                const rich = clamp01(dust * 0.82 + upperLeftGlow * 0.42);
                const fineCore = Math.pow(clamp01(dust * cloud), 1.8) * 0.65;

                // Blend rust-amber dust + hint of amber gold core + very faint teal abyss
                const r = Math.min(255, Math.round(92 * rich * 1.35 + 178 * fineCore + 12 * coolPocket * cloud));
                const gr = Math.min(255, Math.round(40 * rich * 1.25 + 92 * fineCore + 28 * coolPocket * cloud));
                const b = Math.min(255, Math.round(14 * rich * 1.1 + 32 * fineCore + 38 * coolPocket * cloud));
                const a = Math.min(255, Math.round(clamp01(rich * 0.68 + fineCore * 0.45 + coolPocket * 0.16) * 255));

                const idx = (y * nw + x) * 4;
                d[idx] = r;
                d[idx + 1] = gr;
                d[idx + 2] = b;
                d[idx + 3] = a;
            }
        }
        ng.putImageData(img, 0, 0);

        g.save();
        g.imageSmoothingEnabled = true;
        g.globalCompositeOperation = "screen";
        g.drawImage(nc, 0, 0, cw, ch);
        g.restore();

        // Subtle diagonal volumetric rust-amber dust streaks across upper half
        g.save();
        g.globalCompositeOperation = "screen";
        for (let i = 0; i < 14; i++) {
            const x0 = rand() * cw * 0.75;
            const y0 = rand() * ch * 0.42;
            const len = cw * (0.28 + rand() * 0.36);
            const ang = 0.56 + (rand() - 0.5) * 0.14;
            const thickness = 14 + rand() * 34;
            g.save();
            g.translate(x0, y0);
            g.rotate(ang);
            const sg = g.createLinearGradient(0, 0, len, 0);
            sg.addColorStop(0, "rgba(124, 52, 18, 0)");
            sg.addColorStop(0.35, `rgba(138, 62, 22, ${(0.04 + rand() * 0.045).toFixed(3)})`);
            sg.addColorStop(0.7, `rgba(92, 40, 14, ${(0.025 + rand() * 0.03).toFixed(3)})`);
            sg.addColorStop(1, "rgba(92, 40, 14, 0)");
            g.fillStyle = sg;
            g.fillRect(0, -thickness * 0.5, len, thickness);
            g.restore();
        }
        g.restore();

        // 3 Tiers of Crisp Stars
        const areaScale = (cw * ch) / (1920 * 1080);
        const tier1Count = Math.round(520 * areaScale); // faint dust pinholes
        const tier2Count = Math.round(210 * areaScale); // crisp medium stars
        const tier3Count = Math.round(46 * areaScale);  // bright hero stars

        const starTints = ["#ffffff", "#fff4dc", "#ffe5b4", "#d8f3ff", "#c8e6ff", "#ffd6a5"];

        // Tier 1: Tiny distant stars
        for (let i = 0; i < tier1Count; i++) {
            const x = rand() * cw;
            const y = rand() * ch;
            const r = 0.45 + rand() * 0.65;
            const a = 0.18 + rand() * 0.42;
            g.fillStyle = starTints[(rand() * starTints.length) | 0];
            g.globalAlpha = a;
            g.fillRect(x, y, r * 1.4, r * 1.4);
        }

        // Tier 2: Crisp medium stars
        for (let i = 0; i < tier2Count; i++) {
            const x = rand() * cw;
            const y = rand() * ch;
            const r = 0.8 + rand() * 0.85;
            const a = 0.48 + rand() * 0.42;
            g.fillStyle = starTints[(rand() * starTints.length) | 0];
            g.globalAlpha = a;
            g.beginPath();
            g.arc(x, y, r, 0, Math.PI * 2);
            g.fill();
        }

        // Tier 3: Bright hero stars with soft radial glow & subtle cross spikes
        const twinkleStars = [];
        for (let i = 0; i < tier3Count; i++) {
            const x = rand() * cw;
            const y = rand() * ch;
            const r = 1.3 + rand() * 1.35;
            const col = starTints[(rand() * starTints.length) | 0];
            const haloR = r * (3.6 + rand() * 2.5);
            const hg = g.createRadialGradient(x, y, 0, x, y, haloR);
            hg.addColorStop(0, "rgba(255,255,255,0.75)");
            hg.addColorStop(0.35, col === "#d8f3ff" ? "rgba(168,218,220,0.28)" : "rgba(255,220,160,0.24)");
            hg.addColorStop(1, "rgba(0,0,0,0)");
            g.globalAlpha = 0.85;
            g.fillStyle = hg;
            g.beginPath();
            g.arc(x, y, haloR, 0, Math.PI * 2);
            g.fill();

            g.globalAlpha = 0.96;
            g.fillStyle = "#ffffff";
            g.beginPath();
            g.arc(x, y, r, 0, Math.PI * 2);
            g.fill();

            if (i < 22) {
                twinkleStars.push({
                    x, y, r,
                    col,
                    phase: rand() * Math.PI * 2,
                    speed: 1.1 + rand() * 2.1,
                });
            }
        }
        g.globalAlpha = 1;
        bgCache.twinkleStars = twinkleStars;
        return c;
    }

    function buildTrinarySunsLayer(cw, ch) {
        const c = makeCanvas(cw, ch);
        const g = c.getContext("2d");
        const noise = makeSimplex(55109);
        const minDim = Math.min(cw, ch);

        // Positions matching image_7d7f5baa.png (top-left trinary cluster)
        const px = cw * 0.145;
        const py = ch * 0.21;
        const pr = Math.max(26, minDim * 0.068);

        const c1x = px - pr * 0.72;
        const c1y = py - pr * 1.48;
        const c1r = pr * 0.34;

        const c2x = px + pr * 1.15;
        const c2y = py - pr * 1.24;
        const c2r = pr * 0.44;

        // Wide multi-stop radial atmospheric bloom spilling into deep space
        const outerR = Math.max(cw, ch) * 0.62;
        const bloom = g.createRadialGradient(px, py - pr * 0.25, pr * 0.2, px, py - pr * 0.25, outerR);
        bloom.addColorStop(0.0, "rgba(255, 224, 102, 0.96)");
        bloom.addColorStop(0.11, "rgba(255, 183, 3, 0.86)");
        bloom.addColorStop(0.24, "rgba(232, 128, 8, 0.46)");
        bloom.addColorStop(0.42, "rgba(148, 62, 10, 0.20)");
        bloom.addColorStop(0.68, "rgba(92, 40, 14, 0.065)");
        bloom.addColorStop(1.0, "rgba(7, 9, 13, 0)");
        g.fillStyle = bloom;
        g.fillRect(0, 0, cw, ch);

        // Soft diagonal solar rays radiating from the primary sun
        g.save();
        g.translate(px, py);
        g.globalCompositeOperation = "screen";
        const rayAngles = [-0.45, 0.12, 0.58, 0.76, 1.04, 1.42, 2.15, -2.5];
        for (let i = 0; i < rayAngles.length; i++) {
            g.save();
            g.rotate(rayAngles[i]);
            const len = outerR * (0.45 + (i % 3) * 0.16);
            const spread = pr * (0.5 + (i % 2) * 0.35);
            const rg = g.createLinearGradient(0, 0, len, 0);
            rg.addColorStop(0, "rgba(255, 214, 102, 0.14)");
            rg.addColorStop(0.45, "rgba(255, 162, 24, 0.045)");
            rg.addColorStop(1, "rgba(255, 140, 0, 0)");
            g.fillStyle = rg;
            g.beginPath();
            g.moveTo(0, -spread * 0.22);
            g.lineTo(len, -spread * 1.4);
            g.lineTo(len, spread * 1.4);
            g.lineTo(0, spread * 0.22);
            g.closePath();
            g.fill();
            g.restore();
        }
        g.restore();

        // Companion Sun 1: Pale Cyan (#a8dadc) upper-left
        const g1 = g.createRadialGradient(c1x, c1y, c1r * 0.1, c1x, c1y, c1r * 3.1);
        g1.addColorStop(0, "rgba(235, 252, 252, 0.95)");
        g1.addColorStop(0.32, "rgba(168, 218, 220, 0.58)");
        g1.addColorStop(1, "rgba(168, 218, 220, 0)");
        g.fillStyle = g1;
        g.beginPath();
        g.arc(c1x, c1y, c1r * 3.1, 0, Math.PI * 2);
        g.fill();

        const d1 = g.createRadialGradient(c1x - c1r * 0.2, c1y - c1r * 0.2, c1r * 0.05, c1x, c1y, c1r);
        d1.addColorStop(0, "#effcfc");
        d1.addColorStop(0.65, "#b9e8ea");
        d1.addColorStop(1, "#8cccd0");
        g.fillStyle = d1;
        g.beginPath();
        g.arc(c1x, c1y, c1r, 0, Math.PI * 2);
        g.fill();

        // Companion Sun 2: Warm Gold (#ffd166) upper-right
        const g2 = g.createRadialGradient(c2x, c2y, c2r * 0.1, c2x, c2y, c2r * 3.0);
        g2.addColorStop(0, "rgba(255, 240, 190, 0.92)");
        g2.addColorStop(0.36, "rgba(255, 209, 102, 0.45)");
        g2.addColorStop(1, "rgba(255, 183, 3, 0)");
        g.fillStyle = g2;
        g.beginPath();
        g.arc(c2x, c2y, c2r * 3.0, 0, Math.PI * 2);
        g.fill();

        const d2 = g.createRadialGradient(c2x - c2r * 0.22, c2y - c2r * 0.22, c2r * 0.05, c2x, c2y, c2r);
        d2.addColorStop(0, "#fff4d2");
        d2.addColorStop(0.6, "#f7dc96");
        d2.addColorStop(1, "#e6be6a");
        g.fillStyle = d2;
        g.beginPath();
        g.arc(c2x, c2y, c2r, 0, Math.PI * 2);
        g.fill();

        // Primary Golden-Orange Sun (#ffb703) with subtle solar granulation
        const pg = g.createRadialGradient(px, py, pr * 0.72, px, py, pr * 2.4);
        pg.addColorStop(0, "rgba(255, 246, 204, 0.92)");
        pg.addColorStop(0.35, "rgba(255, 196, 36, 0.56)");
        pg.addColorStop(1, "rgba(255, 183, 3, 0)");
        g.fillStyle = pg;
        g.beginPath();
        g.arc(px, py, pr * 2.4, 0, Math.PI * 2);
        g.fill();

        const sunSize = Math.ceil(pr * 2 + 4);
        const sc = makeCanvas(sunSize, sunSize);
        const sg = sc.getContext("2d");
        const simg = sg.createImageData(sunSize, sunSize);
        const sd = simg.data;
        const half = sunSize * 0.5;
        for (let y = 0; y < sunSize; y++) {
            for (let x = 0; x < sunSize; x++) {
                const dx = (x - half) / pr;
                const dy = (y - half) / pr;
                const r2 = dx * dx + dy * dy;
                if (r2 > 1.0) continue;
                const dist = Math.sqrt(r2);
                const nz = Math.sqrt(Math.max(0, 1 - r2));
                const gran = fbm(noise, dx * 3.8 + 1.2, dy * 3.8 - 0.7, 3) * 0.5 + 0.5;
                const limb = Math.pow(nz, 0.35);
                const edgeAA = clamp01((1.0 - dist) * pr * 0.85);
                const idx = (y * sunSize + x) * 4;
                sd[idx] = Math.round(248 + 7 * limb);
                sd[idx + 1] = Math.round(218 + 26 * limb - (1 - gran) * 18);
                sd[idx + 2] = Math.round(145 + 62 * limb * gran);
                sd[idx + 3] = Math.round(edgeAA * 255);
            }
        }
        sg.putImageData(simg, 0, 0);
        g.drawImage(sc, px - half, py - half);

        return c;
    }

    function buildPlanetSprite(radius) {
        const pad = Math.round(radius * 0.38);
        const size = Math.ceil((radius + pad) * 2);
        const c = makeCanvas(size, size);
        const g = c.getContext("2d");
        const cx = size * 0.5;
        const cy = size * 0.5;

        // 1. Outer atmospheric glows (warm amber top-left, soft cyan right)
        const sunRimGlow = g.createRadialGradient(
            cx - radius * 0.24, cy - radius * 0.20, radius * 0.72,
            cx - radius * 0.12, cy - radius * 0.10, radius * 1.28
        );
        sunRimGlow.addColorStop(0, "rgba(255, 224, 118, 0.55)");
        sunRimGlow.addColorStop(0.55, "rgba(232, 134, 34, 0.22)");
        sunRimGlow.addColorStop(1, "rgba(232, 134, 34, 0)");
        g.fillStyle = sunRimGlow;
        g.beginPath();
        g.arc(cx, cy, radius * 1.32, 0, Math.PI * 2);
        g.fill();

        const cyanGlow = g.createRadialGradient(
            cx + radius * 0.26, cy + radius * 0.10, radius * 0.70,
            cx + radius * 0.14, cy + radius * 0.06, radius * 1.26
        );
        cyanGlow.addColorStop(0, "rgba(72, 202, 228, 0.56)");
        cyanGlow.addColorStop(0.52, "rgba(42, 157, 184, 0.20)");
        cyanGlow.addColorStop(1, "rgba(72, 202, 228, 0)");
        g.fillStyle = cyanGlow;
        g.beginPath();
        g.arc(cx, cy, radius * 1.32, 0, Math.PI * 2);
        g.fill();

        // 2. Pixel-synthesized domain-warped Simplex sphere
        const pxRad = Math.min(260, Math.max(120, Math.round(radius)));
        const dSize = pxRad * 2 + 4;
        const sc = makeCanvas(dSize, dSize);
        const sg = sc.getContext("2d");
        const img = sg.createImageData(dSize, dSize);
        const data = img.data;
        const half = dSize * 0.5;

        const nLand = makeSimplex(7331);
        const nWarp1 = makeSimplex(19421);
        const nWarp2 = makeSimplex(42899);
        const nCloud = makeSimplex(88211);
        const nDither = makeSimplex(31337);

        // Light from top-left trinary suns
        const lx = -0.71, ly = -0.60, lz = 0.37;

        for (let y = 0; y < dSize; y++) {
            const ny = (y - half) / pxRad;
            for (let x = 0; x < dSize; x++) {
                const nx = (x - half) / pxRad;
                const r2 = nx * nx + ny * ny;
                if (r2 > 1.0) continue;
                const nz = Math.sqrt(Math.max(0, 1 - r2));
                const dist = Math.sqrt(r2);
                const aa = clamp01((1 - dist) * pxRad * 1.15);

                // Spherical projection coordinates for organic wrapping
                const lon = Math.atan2(nx, nz);
                const lat = Math.asin(Math.max(-1, Math.min(1, ny)));
                const su = lon * 1.45;
                const sv = lat * 1.65;

                // Two-stage domain warping for swirling, organic hand-drawn continents
                const qx = fbm(nWarp1, su * 1.15 + 0.8, sv * 1.15 - 0.5, 3);
                const qy = fbm(nWarp2, su * 1.15 + 5.2, sv * 1.15 + 1.3, 3);
                const rx = fbm(nWarp1, su * 1.65 + 1.9 * qx + 1.7, sv * 1.65 + 1.9 * qy + 9.2, 3);
                const ry = fbm(nWarp2, su * 1.65 + 1.9 * qx + 8.3, sv * 1.65 + 1.9 * qy + 2.8, 3);

                const cont = fbm(nLand, su * 1.25 + 1.15 * rx, sv * 1.25 + 1.15 * ry, 4);

                // Stylized swirling cream-sage clouds / highlands
                const cAng = fbm(nWarp2, su * 2.1 + 3.1, sv * 2.1 - 1.4, 2) * 3.8;
                const swirlX = su * 2.3 + Math.cos(cAng) * 0.95;
                const swirlY = sv * 2.3 + Math.sin(cAng) * 0.95;
                const cloudVal = fbm(nCloud, swirlX + qx * 0.85, swirlY + qy * 0.85, 3);

                // Cel-shaded graphic-novel biome colors
                let r, gr, b;
                if (cont < -0.10) {
                    // Deep teal ocean
                    r = PAL.oceanDeep[0]; gr = PAL.oceanDeep[1]; b = PAL.oceanDeep[2];
                } else if (cont < 0.04) {
                    // Mid teal ocean (#2a5c66)
                    r = PAL.oceanMid[0]; gr = PAL.oceanMid[1]; b = PAL.oceanMid[2];
                } else if (cont < 0.095) {
                    // Coastal shelf / subtle dark ink shoreline
                    if (cont > 0.075) {
                        r = 22; gr = 42; b = 36; // subtle crisp ink coast line
                    } else {
                        r = PAL.oceanShallow[0]; gr = PAL.oceanShallow[1]; b = PAL.oceanShallow[2];
                    }
                } else if (cont < 0.24) {
                    // Olive-green continent (#4f6d3a)
                    r = PAL.landOlive[0]; gr = PAL.landOlive[1]; b = PAL.landOlive[2];
                } else if (cont < 0.36) {
                    // Deep forest olive
                    r = PAL.landDark[0]; gr = PAL.landDark[1]; b = PAL.landDark[2];
                } else {
                    // Highland olive-sage
                    r = PAL.landBright[0]; gr = PAL.landBright[1]; b = PAL.landBright[2];
                }

                // Swirling cream-sage cloud/continent curls (#cfd6b8)
                const isCloud = cloudVal > 0.275;
                if (isCloud) {
                    const edge = cloudVal < 0.30;
                    const src = edge ? PAL.cloudShade : PAL.cloudSage;
                    r = src[0]; gr = src[1]; b = src[2];
                }

                // Directional sun lighting with rough noise-dithered terminator!
                const ndl = nx * lx + ny * ly + nz * lz;
                const grain = fbm(nDither, nx * 28, ny * 28, 3) * 0.14 + (hash2(x, y, 17) - 0.5) * 0.08;
                const term = ndl + grain;

                if (term > 0.46) {
                    // Intense lime-yellow sunlit crescent highlight (#d9ed92)
                    const hot = clamp01((ndl - 0.56) * 2.8);
                    const isOcean = cont < 0.095 && !isCloud;
                    if (isOcean) {
                        r = Math.round(178 + (244 - 178) * hot);
                        gr = Math.round(238 + (254 - 238) * hot);
                        b = Math.round(188 + (192 - 188) * hot);
                    } else if (isCloud) {
                        r = Math.round(238 + 16 * hot);
                        gr = Math.round(250 + 5 * hot);
                        b = Math.round(196 + 20 * hot);
                    } else {
                        r = Math.round(184 + (PAL.sunHighlight[0] - 184) * 0.65 + 34 * hot);
                        gr = Math.round(220 + (PAL.sunHighlight[1] - 220) * 0.7 + 28 * hot);
                        b = Math.round(62 + (PAL.sunHighlight[2] - 62) * 0.6 + 68 * hot);
                    }
                } else if (term > 0.27) {
                    // Rough dithered sunlit lime transition band
                    const t = clamp01((term - 0.27) / 0.19);
                    const shade = 0.62 + 0.38 * t;
                    r = Math.round(r * shade + PAL.limeMid[0] * 0.36 * t);
                    gr = Math.round(gr * shade + PAL.limeMid[1] * 0.42 * t);
                    b = Math.round(b * shade + PAL.limeMid[2] * 0.12 * t);
                } else if (term > 0.18) {
                    // Dithered shadow edge ink band (gives the dramatic stippled terminator)
                    r = Math.round(r * 0.42);
                    gr = Math.round(gr * 0.46);
                    b = Math.round(b * 0.40);
                } else {
                    // Dark hemisphere — keep stylized teal/olive legible like the reference!
                    const deep = clamp01((0.18 - ndl) * 0.9);
                    const mult = 0.78 - 0.28 * deep;
                    r = Math.round(r * mult * 0.88);
                    gr = Math.round(gr * mult * 0.96);
                    b = Math.round(b * mult * 1.04);

                    // Night-side bioluminescent cyan coastal blooms & warm amber alien settlement nodes
                    if (!isCloud && ndl < 0.08) {
                        const nightStrength = clamp01((0.08 - ndl) * 2.2);
                        const cluster = fbm(nWarp2, nx * 14.0 + 2.3, ny * 14.0 - 3.7, 2) * 0.5 + 0.5;
                        const spark = hash2(x, y, 4217);
                        if (cont > 0.09 && cluster > 0.56 && spark > 0.942) {
                            const br = nightStrength * clamp01((cluster - 0.56) * 3.2);
                            r = Math.min(255, Math.round(r + 255 * br * 0.95));
                            gr = Math.min(255, Math.round(gr + 214 * br * 0.90));
                            b = Math.min(255, Math.round(b + 120 * br * 0.72));
                        } else if (cont < 0.085 && cont > -0.06 && cluster > 0.54 && spark > 0.91) {
                            const bio = nightStrength * clamp01((cluster - 0.54) * 2.8) * 0.72;
                            r = Math.min(255, Math.round(r + 72 * bio));
                            gr = Math.min(255, Math.round(gr + 225 * bio));
                            b = Math.min(255, Math.round(b + 240 * bio));
                        }
                    }
                }

                // Solar specular glint on sunlit teal oceans facing the trinary suns
                if (cont < 0.08 && !isCloud && ndl > 0.28) {
                    const hx = lx, hy = ly, hz = lz + 1.0;
                    const hLen = Math.hypot(hx, hy, hz);
                    const ndh = Math.max(0, (nx * hx + ny * hy + nz * hz) / hLen);
                    const spec = Math.pow(ndh, 22) * 0.55;
                    if (spec > 0.01) {
                        r = Math.min(255, Math.round(r + (248 - r) * spec));
                        gr = Math.min(255, Math.round(gr + (255 - gr) * spec));
                        b = Math.min(255, Math.round(b + (205 - b) * spec));
                    }
                }

                // Bright sunlit crescent outer rim hugging top-left limb
                const fresnel = Math.pow(1 - nz, 2.5);
                if (ndl > 0.12) {
                    const rimHot = fresnel * clamp01((ndl - 0.12) * 2.4);
                    r = Math.min(255, Math.round(r + (248 - r) * rimHot * 0.92));
                    gr = Math.min(255, Math.round(gr + (255 - gr) * rimHot * 0.94));
                    b = Math.min(255, Math.round(b + (175 - b) * rimHot * 0.88));
                }

                // Soft cyan atmospheric rim glow (#48cae4) along the dark right limb
                const rightMask = clamp01((nx * 0.85 + ny * 0.38) * 1.15);
                const cyanRim = Math.pow(1 - nz, 3.0) * rightMask * 0.82;
                if (cyanRim > 0.005) {
                    r = Math.min(255, Math.round(r + (72 - r) * cyanRim));
                    gr = Math.min(255, Math.round(gr + (202 - gr) * cyanRim));
                    b = Math.min(255, Math.round(b + (228 - b) * cyanRim));
                }

                const idx = (y * dSize + x) * 4;
                data[idx] = r;
                data[idx + 1] = gr;
                data[idx + 2] = b;
                data[idx + 3] = Math.round(aa * 255);
            }
        }
        sg.putImageData(img, 0, 0);

        g.save();
        g.imageSmoothingEnabled = true;
        g.drawImage(sc, cx - radius, cy - radius, radius * 2, radius * 2);

        // Crisp subtle crescent atmosphere arc & cyan right edge stroke
        g.beginPath();
        g.arc(cx, cy, radius - 0.5, Math.PI * 0.78, Math.PI * 1.66);
        g.strokeStyle = "rgba(248, 255, 190, 0.75)";
        g.lineWidth = Math.max(2, radius * 0.022);
        g.lineCap = "round";
        g.stroke();

        g.beginPath();
        g.arc(cx, cy, radius - 0.5, -Math.PI * 0.25, Math.PI * 0.52);
        g.strokeStyle = "rgba(72, 202, 228, 0.55)";
        g.lineWidth = Math.max(1.5, radius * 0.012);
        g.lineCap = "round";
        g.stroke();
        g.restore();

        return c;
    }

    // Draw a stylized jagged asteroid polygon with concentric topographic contour rings
    function drawContouredAsteroid(g, x, y, rx, ry, rot, seed, isForeground, sunBias) {
        const rand = mulberry32(seed);
        const verts = isForeground ? 11 : 8;
        const pts = [];
        for (let i = 0; i < verts; i++) {
            const a = (i / verts) * Math.PI * 2;
            const jag = 0.72 + rand() * 0.44;
            pts.push({ x: Math.cos(a) * rx * jag, y: Math.sin(a) * ry * jag });
        }

        function traceScaled(scale, ox, oy) {
            g.beginPath();
            for (let i = 0; i < pts.length; i++) {
                const p0 = pts[i];
                const p1 = pts[(i + 1) % pts.length];
                const mx = ((p0.x + p1.x) * 0.5) * scale + ox;
                const my = ((p0.y + p1.y) * 0.5) * scale + oy;
                if (i === 0) {
                    const pPrev = pts[pts.length - 1];
                    g.moveTo(((pPrev.x + p0.x) * 0.5) * scale + ox, ((pPrev.y + p0.y) * 0.5) * scale + oy);
                }
                g.quadraticCurveTo(p0.x * scale + ox, p0.y * scale + oy, mx, my);
            }
            g.closePath();
        }

        g.save();
        g.translate(x, y);
        g.rotate(rot);

        // Outer ink outline + base midtone
        traceScaled(1.0, 0, 0);
        g.fillStyle = isForeground ? "#2d312d" : "#262929";
        g.fill();
        g.strokeStyle = PAL.ink;
        g.lineWidth = isForeground ? 2.4 : 1.1;
        g.stroke();

        // Warm sunlit rim on top-left face (#b5b07a / #d9ed92)
        if (sunBias > 0.15) {
            g.save();
            traceScaled(0.98, 0, 0);
            g.clip();
            traceScaled(0.96, rx * 0.11, ry * 0.14);
            g.fillStyle = isForeground
                ? (sunBias > 0.65 ? "#b5b07a" : "#7e7e5c")
                : "#b5b07a";
            g.globalCompositeOperation = "source-atop";
            // Inverse highlight: fill outer then punch interior
            g.fillRect(-rx * 1.5, -ry * 1.5, rx * 3, ry * 3);
            g.globalCompositeOperation = "source-over";
            traceScaled(0.90, rx * 0.08, ry * 0.12);
            g.fillStyle = isForeground ? "#3b403c" : "#2d3130";
            g.fill();
            g.restore();
        }

        // Concentric topographic contour rings & dark crater core (#1c1e21)
        const rings = isForeground ? [0.80, 0.62, 0.44, 0.28] : [0.68, 0.40];
        const fills = isForeground
            ? ["#4a4e4d", "#333734", "#242725", "#1c1e21"]
            : ["#3b403e", "#1c1e21"];
        for (let r = 0; r < rings.length; r++) {
            const ox = (rand() - 0.5) * rx * 0.08;
            const oy = (rand() - 0.5) * ry * 0.08;
            traceScaled(rings[r], ox, oy);
            g.fillStyle = fills[r];
            g.fill();
            g.strokeStyle = r === 0 && isForeground ? "rgba(181, 176, 122, 0.34)" : "rgba(13, 15, 18, 0.72)";
            g.lineWidth = isForeground ? 1.3 : 0.7;
            g.stroke();
        }

        g.restore();
    }

    // Ring geometry helper (tilted -28° elliptical belt centered near the planet)
    function ringPoint(theta, cx, cy, rx, ry, tiltRad) {
        const ex = Math.cos(theta) * rx;
        const ey = Math.sin(theta) * ry;
        const ct = Math.cos(tiltRad);
        const st = Math.sin(tiltRad);
        return {
            x: cx + ex * ct - ey * st,
            y: cy + ex * st + ey * ct,
            depth: Math.sin(theta), // < 0 is far (behind planet), > 0 is near (foreground)
        };
    }

    function buildRingLayers(cw, ch) {
        const farC = makeCanvas(cw, ch);
        const fg = farC.getContext("2d");
        const nearC = makeCanvas(cw, ch);
        const ng = nearC.getContext("2d");

        const tiltRad = (-28 * Math.PI) / 180;
        const cx = cw * 0.49;
        const cy = ch * 0.53;
        const rx = cw * 0.61;
        const ry = ch * 0.19;

        // ---- FAR RING ARC (behind upper-right limb, wrapping around left) ----
        const randFar = mulberry32(44117);

        // Secondary faint inner orbital ribbon (matches image_7d7f5baa.png)
        fg.save();
        fg.strokeStyle = "rgba(56, 62, 62, 0.42)";
        fg.lineWidth = Math.max(3, ch * 0.008);
        fg.beginPath();
        for (let i = 0; i <= 140; i++) {
            const th = Math.PI * 1.02 + (i / 140) * Math.PI * 0.99;
            const p = ringPoint(th, cx, cy + ch * 0.025, rx * 0.96, ry * 0.88, tiltRad);
            if (i === 0) fg.moveTo(p.x, p.y);
            else fg.lineTo(p.x, p.y);
        }
        fg.stroke();
        fg.restore();

        // Main far rocky ribbon silhouette
        fg.save();
        const farSteps = 160;
        fg.beginPath();
        for (let i = 0; i <= farSteps; i++) {
            const th = Math.PI * 0.98 + (i / farSteps) * Math.PI * 1.04;
            const spread = 12 + (1 - Math.abs(Math.cos(th))) * 8;
            const p = ringPoint(th, cx, cy, rx + spread, ry + spread * 0.5, tiltRad);
            const jag = (randFar() - 0.5) * 4;
            if (i === 0) fg.moveTo(p.x, p.y + jag);
            else fg.lineTo(p.x, p.y + jag);
        }
        for (let i = farSteps; i >= 0; i--) {
            const th = Math.PI * 0.98 + (i / farSteps) * Math.PI * 1.04;
            const spread = 10 + (1 - Math.abs(Math.cos(th))) * 6;
            const p = ringPoint(th, cx, cy, rx - spread, ry - spread * 0.5, tiltRad);
            const jag = (randFar() - 0.5) * 4;
            fg.lineTo(p.x, p.y + jag);
        }
        fg.closePath();
        fg.fillStyle = "#1d2020";
        fg.fill();
        fg.strokeStyle = "rgba(181, 176, 122, 0.55)";
        fg.lineWidth = 1.6;
        fg.stroke();
        fg.restore();

        // Jagged asteroid fragments along the far arc with warm sunlit upper rims
        for (let i = 0; i < 165; i++) {
            const t = i / 165;
            const th = Math.PI * 0.96 + t * Math.PI * 1.08;
            const lane = (randFar() - 0.5) * 28;
            const p = ringPoint(th, cx, cy, rx + lane, ry + lane * 0.45, tiltRad);
            const sizeScale = 0.55 + (1 - Math.abs(t - 0.5) * 1.1) * 0.7;
            const arx = (8 + randFar() * 14) * sizeScale;
            const ary = (3.5 + randFar() * 6.5) * sizeScale;
            const rot = tiltRad + (randFar() - 0.5) * 0.45;
            const sunBias = 0.45 + 0.5 * (1 - t * 0.4);
            drawContouredAsteroid(fg, p.x, p.y, arx, ary, rot, 10000 + i * 37, false, sunBias);
        }

        // ---- FOREGROUND ASTEROID RING (sweeping bottom-left -> massive bottom-right) ----
        const randNear = mulberry32(88321);

        // Continuous dark contoured bedrock band for the sweeping foreground ring
        const nearSteps = 180;
        ng.save();
        ng.beginPath();
        for (let i = 0; i <= nearSteps; i++) {
            const t = i / nearSteps;
            const th = -0.05 + t * (Math.PI + 0.14);
            // Dramatically wider across the bottom-right foreground (t ~ 0.08..0.52)
            const perspective = Math.pow(Math.max(0, Math.sin(th)), 0.72);
            const rightBoost = 1.0 + Math.max(0, Math.cos(th)) * 1.45;
            const bandW = (18 + ch * 0.125 * perspective) * rightBoost;
            const p = ringPoint(th, cx, cy, rx + bandW, ry + bandW * 0.62, tiltRad);
            const jag = (randNear() - 0.5) * 8;
            if (i === 0) ng.moveTo(p.x, p.y + jag);
            else ng.lineTo(p.x, p.y + jag);
        }
        for (let i = nearSteps; i >= 0; i--) {
            const t = i / nearSteps;
            const th = -0.05 + t * (Math.PI + 0.14);
            const perspective = Math.pow(Math.max(0, Math.sin(th)), 0.72);
            const rightBoost = 1.0 + Math.max(0, Math.cos(th)) * 1.2;
            const bandW = (12 + ch * 0.075 * perspective) * rightBoost;
            const p = ringPoint(th, cx, cy, rx - bandW, ry - bandW * 0.52, tiltRad);
            const jag = (randNear() - 0.5) * 7;
            ng.lineTo(p.x, p.y + jag);
        }
        ng.closePath();
        const bandGrad = ng.createLinearGradient(0, ch, cw, ch * 0.55);
        bandGrad.addColorStop(0, "#2c2f28");
        bandGrad.addColorStop(0.38, "#1e2120");
        bandGrad.addColorStop(0.72, "#252925");
        bandGrad.addColorStop(1, "#181b1c");
        ng.fillStyle = bandGrad;
        ng.fill();
        ng.strokeStyle = PAL.ink;
        ng.lineWidth = 3;
        ng.stroke();
        ng.restore();

        // Dense overlapping contoured cratered asteroids across the foreground band
        const fgRocks = [];
        for (let i = 0; i < 190; i++) {
            const t = randNear();
            const th = -0.02 + t * (Math.PI + 0.08);
            const perspective = 0.28 + Math.pow(Math.max(0, Math.sin(th)), 0.85) * 1.15;
            const rightBoost = 0.85 + Math.max(0, Math.cos(th)) * 1.25;
            const laneSpan = (22 + ch * 0.14 * perspective) * rightBoost;
            const lane = (randNear() - 0.45) * laneSpan;
            const p = ringPoint(th, cx, cy, rx + lane, ry + lane * 0.58, tiltRad);
            const scale = perspective * rightBoost * (0.65 + randNear() * 0.7);
            fgRocks.push({
                x: p.x,
                y: p.y,
                rx: (16 + randNear() * 26) * scale,
                ry: (9 + randNear() * 16) * scale,
                rot: tiltRad + (randNear() - 0.5) * 0.55,
                seed: 50000 + i * 73,
                // Left side & upper edge catch golden sun (#b5b07a)
                sunBias: clamp01((t > 0.6 ? 0.82 : 0.45) - (lane / (laneSpan + 1)) * 0.55),
                order: lane,
            });
        }
        // Sort back-to-front by lane offset for realistic overlapping depth
        fgRocks.sort((a, b) => a.order - b.order);
        for (let i = 0; i < fgRocks.length; i++) {
            const r = fgRocks[i];
            drawContouredAsteroid(ng, r.x, r.y, r.rx, r.ry, r.rot, r.seed, true, r.sunBias);
        }

        // Subtle sunlit upper rim line & dim teal underside bounce on the foreground ring
        ng.save();
        ng.beginPath();
        for (let i = 0; i <= 120; i++) {
            const t = i / 120;
            const th = 0.04 + t * (Math.PI - 0.06);
            const perspective = Math.pow(Math.max(0, Math.sin(th)), 0.72);
            const rightBoost = 1.0 + Math.max(0, Math.cos(th)) * 1.2;
            const bandW = (12 + ch * 0.075 * perspective) * rightBoost;
            const p = ringPoint(th, cx, cy, rx - bandW, ry - bandW * 0.52, tiltRad);
            if (i === 0) ng.moveTo(p.x, p.y);
            else ng.lineTo(p.x, p.y);
        }
        ng.strokeStyle = "rgba(181, 176, 122, 0.36)";
        ng.lineWidth = 2.0;
        ng.stroke();
        ng.restore();

        return { farC, nearC };
    }

    function ensureBackdrop(w, h) {
        if (bgCache.w === w && bgCache.h === h && bgCache.planetCanvas) return;
        bgCache.w = w;
        bgCache.h = h;
        const padW = Math.round(w * 0.26);
        const padH = Math.round(h * 0.22);
        bgCache.padW = padW;
        bgCache.padH = padH;
        const cw = w + padW * 2;
        const ch = h + padH * 2;

        bgCache.starNebula = buildStarNebulaLayer(cw, ch);
        bgCache.sunsCanvas = buildTrinarySunsLayer(cw, ch);
        const planetR = Math.max(105, Math.min(w, h) * 0.285);
        bgCache.planetCanvas = buildPlanetSprite(planetR);
        const rings = buildRingLayers(cw, ch);
        bgCache.farRingCanvas = rings.farC;
        bgCache.nearRingCanvas = rings.nearC;
    }

    function softOffset(val, maxShift) {
        return maxShift * Math.tanh(val / Math.max(1, maxShift));
    }

    function renderBackdrop(g, w, h, cam, animTime) {
        ensureBackdrop(w, h);
        const cx = (cam && cam.x) || 0;
        const cy = (cam && cam.y) || 0;
        const pw = bgCache.padW;
        const ph = bgCache.padH;
        const t = animTime || 0;

        g.save();
        g.globalAlpha = 1.0;
        g.globalCompositeOperation = "source-over";

        // Solid fallback void
        g.fillStyle = PAL.space;
        g.fillRect(0, 0, w, h);

        // Layer 1: Starfield & Warm Rust-Amber Nebula (0.05x parallax)
        const ox1 = softOffset(cx * 0.05, pw * 0.9);
        const oy1 = softOffset(cy * 0.05 * 0.5, ph * 0.85);
        g.drawImage(bgCache.starNebula, -pw + ox1, -ph + oy1);

        // Live subtle twinkle on hero stars
        const stars = bgCache.twinkleStars;
        g.save();
        for (let i = 0; i < stars.length; i++) {
            const s = stars[i];
            const sx = s.x - pw + ox1;
            const sy = s.y - ph + oy1;
            if (sx < -12 || sx > w + 12 || sy < -12 || sy > h + 12) continue;
            const pulse = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * s.speed + s.phase));
            const len = s.r * (2.6 + pulse * 3.0);
            g.globalAlpha = 0.28 * pulse;
            g.strokeStyle = s.col;
            g.lineWidth = 0.9;
            g.beginPath();
            g.moveTo(sx - len, sy);
            g.lineTo(sx + len, sy);
            g.moveTo(sx, sy - len);
            g.lineTo(sx, sy + len);
            g.stroke();
        }
        g.restore();

        // Layer 2: Trinary Suns (0.08x parallax)
        const ox2 = softOffset(cx * 0.08, pw * 0.92);
        const oy2 = softOffset(cy * 0.08 * 0.5, ph * 0.88);
        g.save();
        g.globalCompositeOperation = "screen";
        g.drawImage(bgCache.sunsCanvas, -pw + ox2, -ph + oy2);
        // Subtle live corona breathing
        const sunPulse = 0.055 + 0.025 * Math.sin(t * 0.9);
        const sunX = (w + pw * 2) * 0.145 - pw + ox2;
        const sunY = (h + ph * 2) * 0.21 - ph + oy2;
        const sr = Math.min(w, h) * 0.26;
        const pg = g.createRadialGradient(sunX, sunY, sr * 0.1, sunX, sunY, sr);
        pg.addColorStop(0, `rgba(255, 232, 138, ${sunPulse.toFixed(3)})`);
        pg.addColorStop(1, "rgba(255, 183, 3, 0)");
        g.fillStyle = pg;
        g.beginPath();
        g.arc(sunX, sunY, sr, 0, Math.PI * 2);
        g.fill();
        g.restore();

        // Layer 3: Far Ring Arc (0.12x parallax — behind upper-right limb of planet)
        const ox3 = softOffset(cx * 0.12, pw * 0.95);
        const oy3 = softOffset(cy * 0.12 * 0.52, ph * 0.9);
        g.drawImage(bgCache.farRingCanvas, -pw + ox3, -ph + oy3);

        // Layer 4: Detailed Ringed Planet (0.15x parallax — single central sphere)
        const ox4 = softOffset(cx * 0.15, pw * 0.96);
        const oy4 = softOffset(cy * 0.15 * 0.55, ph * 0.92);
        const pc = bgCache.planetCanvas;
        const pCenterX = w * 0.42 + ox4;
        const pCenterY = h * 0.555 + oy4;
        g.drawImage(pc, pCenterX - pc.width * 0.5, pCenterY - pc.height * 0.5);

        // Layer 5: Foreground Asteroid Ring (0.25x parallax — sweeping bottom-right)
        const ox5 = softOffset(cx * 0.25, pw * 0.98);
        const oy5 = softOffset(cy * 0.25 * 0.6, ph * 0.95);
        g.drawImage(bgCache.nearRingCanvas, -pw + ox5, -ph + oy5);

        g.restore();
        g.globalAlpha = 1.0;
        g.globalCompositeOperation = "source-over";
    }

    // =========================================================================
    // PART B: PROCEDURAL HEX-ROCK TILE ATLAS & BITMASKED ALIEN TURF TERRAIN
    // =========================================================================
    const terrainCache = {
        rockTileCanvas: null,
        rockPattern: null,
        blockTiles: null,
        version: -1,
        mapCount: -1,
        sig: "",
        chunks: null,
        chunkSize: 1024,
        chunkPad: 96,
        bakeScale: 0.75,
        depthFog: null,      // { sig, canvas, minX, minY, maxX, maxY, w, h, cell }
    };

    // ---------- Terraria-Style 4-Block Interior Distance-to-Air Depth Fog ----------
    const FOG_BLOCK_PX = 76; // 1 block = 1 hex/tile unit (~1.35 * R)
    const FOG_RGB = [7, 9, 13]; // #07090d abyssal subterranean shadow

    function smoothstep(edge0, edge1, x) {
        const t = clamp01((x - edge0) / (edge1 - edge0));
        return t * t * (3 - 2 * t);
    }

    // 4-step interior light falloff:
    //   0..1 block:  0% fog (100% outer surface ring visibility)
    //   1..2 blocks: 28% #07090d fog
    //   2..3 blocks: 55% #07090d fog
    //   3..4 blocks: 80% #07090d fog
    //   4+   blocks: 96% #07090d abyssal shadow
    function depthFogAlpha(depthBlocks) {
        if (depthBlocks <= 0.62) return 0;
        if (depthBlocks >= 4.15) return 0.96;
        const s1 = smoothstep(0.62, 1.08, depthBlocks);
        const s2 = smoothstep(1.60, 2.08, depthBlocks);
        const s3 = smoothstep(2.60, 3.08, depthBlocks);
        const s4 = smoothstep(3.60, 4.12, depthBlocks);
        return s1 * 0.28 + s2 * (0.55 - 0.28) + s3 * (0.80 - 0.55) + s4 * (0.96 - 0.80);
    }

    function ensureDepthFog(mapList) {
        if (!mapList || !mapList.length) return null;
        const sig = mapSignature(mapList);
        if (terrainCache.depthFog && terrainCache.depthFog.sig === sig) {
            return terrainCache.depthFog;
        }

        // Compute tight bounding box covering exposed playable surfaces + 5-block depth margin
        let allMinX = Infinity, allMaxX = -Infinity, allMinY = Infinity, allMaxY = -Infinity;
        let innerMinX = Infinity, innerMaxX = -Infinity, innerMinY = Infinity, innerMaxY = -Infinity;
        let hasInner = false;

        for (let i = 0; i < mapList.length; i++) {
            const body = mapList[i];
            if (!body || body.isRay || !body.bounds || !body.vertices || body.vertices.length < 3) continue;
            const b = body.bounds;
            if (b.min.x < allMinX) allMinX = b.min.x;
            if (b.max.x > allMaxX) allMaxX = b.max.x;
            if (b.min.y < allMinY) allMinY = b.min.y;
            if (b.max.y > allMaxY) allMaxY = b.max.y;

            const bw = b.max.x - b.min.x;
            const bh = b.max.y - b.min.y;
            if (bw < 4800 && bh < 2600) {
                hasInner = true;
                if (b.min.x < innerMinX) innerMinX = b.min.x;
                if (b.max.x > innerMaxX) innerMaxX = b.max.x;
                if (b.min.y < innerMinY) innerMinY = b.min.y;
                if (b.max.y > innerMaxY) innerMaxY = b.max.y;
            }
        }
        if (!Number.isFinite(allMinX)) return null;

        // Include inward-facing boundaries of massive outer void walls so their first 4 blocks shade properly
        if (hasInner) {
            for (let i = 0; i < mapList.length; i++) {
                const body = mapList[i];
                if (!body || body.isRay || !body.bounds) continue;
                const b = body.bounds;
                const bw = b.max.x - b.min.x;
                const bh = b.max.y - b.min.y;
                if (bw >= 4800 || bh >= 2600) {
                    if (b.max.x <= innerMinX + 600 && b.max.x > allMinX) innerMinX = Math.min(innerMinX, b.max.x);
                    if (b.min.x >= innerMaxX - 600 && b.min.x < allMaxX) innerMaxX = Math.max(innerMaxX, b.min.x);
                    if (b.max.y <= innerMinY + 600 && b.max.y > allMinY) innerMinY = Math.min(innerMinY, b.max.y);
                    if (b.min.y >= innerMaxY - 600 && b.min.y < allMaxY) innerMaxY = Math.max(innerMaxY, b.min.y);
                }
            }
        } else {
            innerMinX = allMinX; innerMaxX = allMaxX;
            innerMinY = allMinY; innerMaxY = allMaxY;
        }

        const margin = FOG_BLOCK_PX * 5.2;
        const minX = Math.max(allMinX - 48, Math.floor(innerMinX - margin));
        const maxX = Math.min(allMaxX + 48, Math.ceil(innerMaxX + margin));
        const minY = Math.max(allMinY - 48, Math.floor(innerMinY - margin));
        const maxY = Math.min(allMaxY + 48, Math.ceil(innerMaxY + margin));
        const spanW = Math.max(64, maxX - minX);
        const spanH = Math.max(64, maxY - minY);

        // Adaptive grid cell size (max 480px along longest axis -> <3ms distance transform)
        const cell = Math.max(18, Math.ceil(Math.max(spanW, spanH) / 480));
        const gw = Math.max(4, Math.ceil(spanW / cell));
        const gh = Math.max(4, Math.ceil(spanH / cell));

        // 1. Hardware-rasterize union of all solid Matter.js map bodies into occupancy grid
        const occC = makeCanvas(gw, gh);
        const og = occC.getContext("2d", { willReadFrequently: true });
        og.clearRect(0, 0, gw, gh);
        og.setTransform(1 / cell, 0, 0, 1 / cell, -minX / cell, -minY / cell);
        og.fillStyle = "#ffffff";
        og.beginPath();
        for (let i = 0; i < mapList.length; i++) {
            const body = mapList[i];
            if (!body || body.isRay || !body.vertices || body.vertices.length < 3) continue;
            const b = body.bounds;
            if (b.max.x < minX || b.min.x > maxX || b.max.y < minY || b.min.y > maxY) continue;
            const verts = body.vertices;
            og.moveTo(verts[0].x, verts[0].y);
            for (let k = 1; k < verts.length; k++) og.lineTo(verts[k].x, verts[k].y);
            og.closePath();
        }
        og.fill();

        const occData = og.getImageData(0, 0, gw, gh).data;
        const total = gw * gh;
        const dist = new Float32Array(total);
        const INF = 1e5;

        for (let i = 0; i < total; i++) {
            dist[i] = occData[(i << 2) + 3] < 128 ? 0 : INF;
        }

        // 2. Two-pass Chamfer Euclidean distance-to-air transform (solid borders stay INF -> deep shadow)
        const ORTH = 1.0;
        const DIAG = 1.41421356;

        // Forward pass (top-left -> bottom-right)
        for (let y = 0; y < gh; y++) {
            const row = y * gw;
            const prevRow = row - gw;
            for (let x = 0; x < gw; x++) {
                const idx = row + x;
                let d = dist[idx];
                if (d === 0) continue;
                if (x > 0) {
                    const dl = dist[idx - 1] + ORTH;
                    if (dl < d) d = dl;
                }
                if (y > 0) {
                    const du = dist[prevRow + x] + ORTH;
                    if (du < d) d = du;
                    if (x > 0) {
                        const dul = dist[prevRow + x - 1] + DIAG;
                        if (dul < d) d = dul;
                    }
                    if (x + 1 < gw) {
                        const dur = dist[prevRow + x + 1] + DIAG;
                        if (dur < d) d = dur;
                    }
                }
                dist[idx] = d;
            }
        }

        // Backward pass (bottom-right -> top-left)
        for (let y = gh - 1; y >= 0; y--) {
            const row = y * gw;
            const nextRow = row + gw;
            for (let x = gw - 1; x >= 0; x--) {
                const idx = row + x;
                let d = dist[idx];
                if (d === 0) continue;
                if (x + 1 < gw) {
                    const dr = dist[idx + 1] + ORTH;
                    if (dr < d) d = dr;
                }
                if (y + 1 < gh) {
                    const dd = dist[nextRow + x] + ORTH;
                    if (dd < d) d = dd;
                    if (x + 1 < gw) {
                        const ddr = dist[nextRow + x + 1] + DIAG;
                        if (ddr < d) d = ddr;
                    }
                    if (x > 0) {
                        const ddl = dist[nextRow + x - 1] + DIAG;
                        if (ddl < d) d = ddl;
                    }
                }
                dist[idx] = d;
            }
        }

        // 3. Encode 4-block Terraria depth-fog alpha into #07090d offscreen canvas
        const fogC = makeCanvas(gw, gh);
        const fg = fogC.getContext("2d");
        const fImg = fg.createImageData(gw, gh);
        const fd = fImg.data;
        const pxToBlock = cell / FOG_BLOCK_PX;
        const fr = FOG_RGB[0], fgr = FOG_RGB[1], fb = FOG_RGB[2];

        for (let y = 0; y < gh; y++) {
            const row = y * gw;
            for (let x = 0; x < gw; x++) {
                const i = row + x;
                const d = dist[i];
                const p = i << 2;
                if (d <= 0) {
                    fd[p + 3] = 0;
                    continue;
                }
                // Subtle organic contour perturbation so shadow bands hug rock strata
                const wobble = (Math.sin(x * 0.42 + y * 0.27) * 0.5 + Math.cos(x * 0.19 - y * 0.51) * 0.5) * 0.085;
                const depthBlocks = Math.max(0, (d - 0.35) * pxToBlock + wobble);
                const alpha = depthFogAlpha(depthBlocks);
                fd[p] = fr;
                fd[p + 1] = fgr;
                fd[p + 2] = fb;
                fd[p + 3] = Math.round(alpha * 255);
            }
        }
        fg.putImageData(fImg, 0, 0);

        terrainCache.depthFog = {
            sig,
            canvas: fogC,
            minX,
            minY,
            maxX: minX + gw * cell,
            maxY: minY + gh * cell,
            w: gw * cell,
            h: gh * cell,
            cell,
        };
        return terrainCache.depthFog;
    }

    // Draw the precomputed 4-block interior depth-fog inside an already-active ctx.clip(terrainPath)
    function drawDepthFog(targetCtx, mapList, region) {
        const fog = ensureDepthFog(mapList);
        if (!fog || !fog.canvas) return;

        const rMinX = region ? region.minX : -16000;
        const rMaxX = region ? region.maxX : 16000;
        const rMinY = region ? region.minY : -16000;
        const rMaxY = region ? region.maxY : 16000;

        targetCtx.save();
        targetCtx.imageSmoothingEnabled = true;

        // Fill deep outer subterranean walls beyond the fog grid with seamless 96% #07090d shadow
        targetCtx.fillStyle = "rgba(7, 9, 13, 0.96)";
        if (rMinY < fog.minY) {
            targetCtx.fillRect(rMinX, rMinY, rMaxX - rMinX, Math.min(rMaxY, fog.minY) - rMinY + 2);
        }
        if (rMaxY > fog.maxY) {
            const sy = Math.max(rMinY, fog.maxY) - 2;
            targetCtx.fillRect(rMinX, sy, rMaxX - rMinX, rMaxY - sy);
        }
        const midTop = Math.max(rMinY, fog.minY);
        const midBot = Math.min(rMaxY, fog.maxY);
        if (midBot > midTop) {
            if (rMinX < fog.minX) {
                targetCtx.fillRect(rMinX, midTop, Math.min(rMaxX, fog.minX) - rMinX + 2, midBot - midTop);
            }
            if (rMaxX > fog.maxX) {
                const sx = Math.max(rMinX, fog.maxX) - 2;
                targetCtx.fillRect(sx, midTop, rMaxX - sx, midBot - midTop);
            }
        }

        // Blit smoothly upscaled distance-to-air fog canvas over intersecting area
        if (rMaxX > fog.minX && rMinX < fog.maxX && rMaxY > fog.minY && rMinY < fog.maxY) {
            targetCtx.drawImage(fog.canvas, fog.minX, fog.minY, fog.w, fog.h);
        }
        targetCtx.restore();
    }

    // Draw a single flat-top hand-inked contoured asteroid rock hex cell (matching image_75ccb67d.png)
    function drawHexRockCell(g, cx, cy, R, seed, variant) {
        const rand = mulberry32(seed);
        const wobbleAmp = R * 0.042;
        const phase = rand() * Math.PI * 2;
        const shadeShift = variant === 0 ? -4 : variant === 2 ? 5 : 0;

        function hexVertex(i, r) {
            const a = (i * Math.PI) / 3; // flat-top hex (0, 60, 120, 180, 240, 300)
            return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
        }

        function adjColor(hex, delta) {
            const n = parseInt(hex.slice(1), 16);
            const r = Math.max(0, Math.min(255, ((n >> 16) & 255) + delta));
            const gr = Math.max(0, Math.min(255, ((n >> 8) & 255) + delta));
            const b = Math.max(0, Math.min(255, (n & 255) + delta));
            return `rgb(${r},${gr},${b})`;
        }

        // Outer hex base fill
        g.beginPath();
        for (let i = 0; i < 6; i++) {
            const v = hexVertex(i, R);
            if (i === 0) g.moveTo(v.x, v.y);
            else g.lineTo(v.x, v.y);
        }
        g.closePath();
        g.fillStyle = adjColor(PAL.rockMid2, shadeShift);
        g.fill();

        // Subtle directional bevel shading inside hex (top-left warm light, bottom-right cool shadow)
        const bgGrad = g.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
        bgGrad.addColorStop(0, "rgba(181, 176, 122, 0.14)");
        bgGrad.addColorStop(0.5, "rgba(0, 0, 0, 0)");
        bgGrad.addColorStop(1, "rgba(14, 28, 34, 0.36)");
        g.fillStyle = bgGrad;
        g.fill();

        // Concentric wavy topographic rock rings (#5a6156, #383d38, #1c1e21)
        const ringScales = [0.87, 0.72, 0.56, 0.40, 0.24];
        const ringColors = [PAL.rockLight, PAL.rockMid2, PAL.rockMid3, PAL.rockMid1, PAL.rockCore];
        const coreOx = (rand() - 0.5) * R * 0.14;
        const coreOy = (rand() - 0.5) * R * 0.14;

        for (let ri = 0; ri < ringScales.length; ri++) {
            const sc = ringScales[ri];
            const rr = R * sc;
            const steps = 24;
            const shiftFactor = (1 - sc);
            const ox = coreOx * shiftFactor;
            const oy = coreOy * shiftFactor;
            // Blend from hexagonal outer contour to organic rounded core ring!
            const roundMix = clamp01((ri - 0.5) / 3.5);

            g.beginPath();
            for (let s = 0; s <= steps; s++) {
                const a = (s / steps) * Math.PI * 2;
                // Flat-top hex radius formula at angle a
                const sec = ((a % (Math.PI / 3)) + Math.PI / 3) % (Math.PI / 3) - Math.PI / 6;
                const hexR = (rr * Math.cos(Math.PI / 6)) / Math.cos(sec);
                const circR = rr * 0.90;
                const baseR = hexR * (1 - roundMix) + circR * roundMix;
                const wave = Math.sin(a * 5 + phase + ri * 1.4) * wobbleAmp * sc
                    + Math.cos(a * 3 - phase * 0.7 + ri) * wobbleAmp * 0.65 * sc;
                const px = cx + ox + Math.cos(a) * (baseR + wave);
                const py = cy + oy + Math.sin(a) * (baseR + wave);
                if (s === 0) g.moveTo(px, py);
                else g.lineTo(px, py);
            }
            g.closePath();
            g.fillStyle = adjColor(ringColors[ri], shadeShift + (ri % 2 === 0 ? 2 : -2));
            g.fill();
            g.strokeStyle = PAL.ink;
            g.lineWidth = ri === 0 ? 1.8 : 1.35;
            g.stroke();
        }

        // Top-left subtle sunlit bevel highlight along upper hex edges
        g.beginPath();
        const v3 = hexVertex(3, R - 1.5);
        const v4 = hexVertex(4, R - 1.5);
        const v5 = hexVertex(5, R - 1.5);
        g.moveTo(v3.x, v3.y);
        g.lineTo(v4.x, v4.y);
        g.lineTo(v5.x, v5.y);
        g.strokeStyle = "rgba(181, 176, 122, 0.30)";
        g.lineWidth = 1.6;
        g.stroke();

        // Bottom-right dim teal ambient seam along lower hex edges
        g.beginPath();
        const v0 = hexVertex(0, R - 1.5);
        const v1 = hexVertex(1, R - 1.5);
        const v2 = hexVertex(2, R - 1.5);
        g.moveTo(v0.x, v0.y);
        g.lineTo(v1.x, v1.y);
        g.lineTo(v2.x, v2.y);
        g.strokeStyle = "rgba(42, 92, 102, 0.32)";
        g.lineWidth = 1.4;
        g.stroke();

        // Fine hand-inked rock speckle/cracks
        g.strokeStyle = "rgba(13, 15, 18, 0.55)";
        g.lineWidth = 0.95;
        for (let k = 0; k < 2; k++) {
            const a = rand() * Math.PI * 2;
            const r1 = R * (0.45 + rand() * 0.25);
            const r2 = r1 + R * (0.12 + rand() * 0.14);
            g.beginPath();
            g.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
            g.lineTo(cx + Math.cos(a + 0.12) * r2, cy + Math.sin(a + 0.12) * r2);
            g.stroke();
        }

        // Crisp outer dark ink outline (#0d0f12)
        g.beginPath();
        for (let i = 0; i < 6; i++) {
            const v = hexVertex(i, R);
            if (i === 0) g.moveTo(v.x, v.y);
            else g.lineTo(v.x, v.y);
        }
        g.closePath();
        g.strokeStyle = PAL.ink;
        g.lineWidth = 3.0;
        g.stroke();
    }

    // Build seamlessly tileable procedural hex contoured rock atlas
    function ensureRockTileAtlas(ctx) {
        if (!terrainCache.rockTileCanvas) {
            const R = 56;
            const dx = 1.5 * R;            // 84
            const dy = Math.sqrt(3) * R;   // ~96.995
            const cols = 4; // even number for exact horizontal tiling
            const rows = 4; // exact vertical tiling
            const tw = Math.round(cols * dx);
            const th = Math.round(rows * dy);
            const c = makeCanvas(tw, th);
            const g = c.getContext("2d");
            g.fillStyle = PAL.rockCore;
            g.fillRect(0, 0, tw, th);

            const scaleX = tw / (cols * dx);
            const scaleY = th / (rows * dy);

            for (let col = -1; col <= cols + 1; col++) {
                const wrapCol = ((col % cols) + cols) % cols;
                const yOff = (wrapCol & 1) ? dy * 0.5 : 0;
                for (let row = -1; row <= rows + 1; row++) {
                    const wrapRow = ((row % rows) + rows) % rows;
                    const cx = col * dx * scaleX;
                    const cy = (row * dy + yOff) * scaleY;
                    const seed = 7001 + wrapCol * 313 + wrapRow * 977;
                    const variant = (wrapCol + wrapRow * 2) % 3;
                    drawHexRockCell(g, cx, cy, R * Math.max(scaleX, scaleY) * 1.008, seed, variant);
                }
            }
            terrainCache.rockTileCanvas = c;
            terrainCache.rockPattern = null;
        }
        if (!terrainCache.rockPattern && ctx && typeof ctx.createPattern === "function") {
            terrainCache.rockPattern = ctx.createPattern(terrainCache.rockTileCanvas, "repeat");
        }
        return terrainCache.rockPattern;
    }

    // Expose matching contoured rock tile canvases for movable physics blocks
    function getBlockTileCanvases() {
        if (!terrainCache.blockTiles) {
            terrainCache.blockTiles = [0, 1, 2].map((variant) => {
                const sz = 128;
                const c = makeCanvas(sz, sz);
                const g = c.getContext("2d");
                g.fillStyle = PAL.rockCore;
                g.fillRect(0, 0, sz, sz);
                const R = 36;
                const dx = 1.5 * R;
                const dy = Math.sqrt(3) * R;
                for (let col = -1; col <= 3; col++) {
                    for (let row = -1; row <= 3; row++) {
                        const cx = col * dx;
                        const cy = row * dy + ((col & 1) ? dy * 0.5 : 0);
                        drawHexRockCell(g, cx, cy, R, 9100 + variant * 500 + col * 37 + row * 91, variant);
                    }
                }
                return c;
            });
        }
        return terrainCache.blockTiles;
    }

    // ---------- Point-in-Map helper & Neighbor Bitmasking ----------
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

    function isSolidAt(x, y, bodies, skipIdx) {
        if (skipIdx === -1 && typeof Matter !== "undefined" && Matter.Query && typeof Matter.Query.point === "function") {
            const hits = Matter.Query.point(bodies, { x, y });
            for (let i = 0; i < hits.length; i++) {
                if (hits[i] && !hits[i].isRay) return true;
            }
            return false;
        }
        for (let i = 0; i < bodies.length; i++) {
            if (i === skipIdx) continue;
            if (pointInBody(x, y, bodies[i])) return true;
        }
        return false;
    }

    // Use Matter.Query.point to check whether a point sits inside another solid map body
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
        return isSolidAt(x, y, bodies, skipIdx);
    }

    function isEdgeSampleExposed(mx, my, nx, ny, bodies, selfBody, skipIdx) {
        if (isInsideOtherMapBody(mx + nx * 6, my + ny * 6, bodies, selfBody, skipIdx)) return false;
        if (isInsideOtherMapBody(mx + nx * 2, my + ny * 2, bodies, selfBody, skipIdx)) return false;
        return true;
    }

    // Compute 8-neighbor occupancy bitmask around a surface point (N, NE, E, SE, S, SW, W, NW)
    function computeNeighborMask(x, y, step, bodies) {
        const dirs = [
            [0, -1], [1, -1], [1, 0], [1, 1],
            [0, 1], [-1, 1], [-1, 0], [-1, -1],
        ];
        let mask = 0;
        for (let d = 0; d < 8; d++) {
            if (isSolidAt(x + dirs[d][0] * step, y + dirs[d][1] * step, bodies, -1)) {
                mask |= (1 << d);
            }
        }
        return mask;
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
        terrainCache.depthFog = null;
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
                topSegs: [],    // exposed top edges (overhanging moss + tufts/ferns/crystals)
                botSegs: [],    // exposed bottom edges (craggy stalactites + teal rim)
                sunSegs: [],    // exposed left/top-left sunlit edges (#d9ed92)
                shadeSegs: [],  // exposed right/bottom-right shaded edges (#2a5c66)
                allExposedSegs: [], // all verified exterior edges (for seam-free outer outline & AO)
                props: [],      // procedural tufts, curled alien fronds, cyan crystal shards
                stalactites: [],// precomputed stalactite polygons
                mapPath: null,
                exposedOutlinePath: null,
                mossShadowPath: null,
                mossDarkPath: null,
                mossMidPath: null,
                mossLightPath: null,
                sunRimPath: null,
                tealRimPath: null,
                canvas: null,       // offscreen cached terrain tile
                bakedDetail: null,
                isDeepSolid: false, // 100% solid deep subterranean wall (>= 4 blocks deep)
            };
            mapObj.set(key, ch);
        }
        return ch;
    }

    // Build chunked, neighbor-bitmasked terrain edge & surface detail geometry
    function buildTerrainChunks(mapList) {
        const CS = terrainCache.chunkSize;
        const PAD = terrainCache.chunkPad;
        const chunkMap = new Map();

        // Precompute 4-block interior distance-to-air fog field before classifying chunks
        const fog = ensureDepthFog(mapList);

        // Skip absurdly distant outer solid void bounds past the playable arena edge when generating props
        const PLAY_MIN_X = -4300, PLAY_MAX_X = 4300;
        const PLAY_MIN_Y = -1400, PLAY_MAX_Y = 1400;

        for (let bi = 0; bi < mapList.length; bi++) {
            const body = mapList[bi];
            if (!body || !body.vertices || body.vertices.length < 3) continue;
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

            // Compute signed area to orient outward edge normals reliably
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
                if (len < 12) continue;

                // Outward unit normal in screen/world coords (y down)
                const nx = (ey / len) * sign;
                const ny = (-ex / len) * sign;

                // Clamp long outer boundary edges to playable window so we don't sample 12,000px of hidden wall
                const segMinX = Math.min(v0.x, v1.x);
                const segMaxX = Math.max(v0.x, v1.x);
                const segMinY = Math.min(v0.y, v1.y);
                const segMaxY = Math.max(v0.y, v1.y);
                if (segMaxX < PLAY_MIN_X || segMinX > PLAY_MAX_X || segMaxY < PLAY_MIN_Y || segMinY > PLAY_MAX_Y) {
                    continue;
                }

                // Sample along edge using Matter.Query.point (6px & 2px outward) to filter shared interior seams
                const step = 24;
                const subCount = Math.max(1, Math.ceil(len / step));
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
                    if (Math.max(ax, bx) < PLAY_MIN_X || Math.min(ax, bx) > PLAY_MAX_X ||
                        Math.max(ay, by) < PLAY_MIN_Y || Math.min(ay, by) > PLAY_MAX_Y) return;

                    // Assign sub-segment to chunks it spans (with bleed padding so moss/props never clip at borders)
                    const sMinX = Math.floor((Math.min(ax, bx) - PAD) / CS);
                    const sMaxX = Math.floor((Math.max(ax, bx) + PAD) / CS);
                    const sMinY = Math.floor((Math.min(ay, by) - PAD) / CS);
                    const sMaxY = Math.floor((Math.max(ay, by) + PAD) / CS);

                    // 8-neighbor bitmask at start & end for rounded/weathered corner caps
                    const maskStart = computeNeighborMask(ax - nx * 10, ay - ny * 10, 22, mapList);
                    const maskEnd = computeNeighborMask(bx - nx * 10, by - ny * 10, 22, mapList);
                    const seg = { ax, ay, bx, by, nx, ny, len: rLen, maskStart, maskEnd };

                    for (let cx = sMinX; cx <= sMaxX; cx++) {
                        for (let cy = sMinY; cy <= sMaxY; cy++) {
                            const ch = getOrCreateChunk(chunkMap, cx, cy);
                            ch.allExposedSegs.push(seg);
                            if (ny < -0.48) {
                                ch.topSegs.push(seg);
                            } else if (ny > 0.52) {
                                ch.botSegs.push(seg);
                            }
                            // Directional sun light from top-left (-0.71, -0.60)
                            const sunDot = nx * -0.71 + ny * -0.60;
                            if (sunDot > 0.25) {
                                ch.sunSegs.push(seg);
                            } else if (sunDot < -0.25) {
                                ch.shadeSegs.push(seg);
                            }
                        }
                    }
                };

                for (let s = 0; s < subCount; s++) {
                    const tm = (s + 0.5) / subCount;
                    const mx = v0.x + ex * tm;
                    const my = v0.y + ey * tm;
                    const inArena = mx >= PLAY_MIN_X && mx <= PLAY_MAX_X && my >= PLAY_MIN_Y && my <= PLAY_MAX_Y;
                    const exposed = inArena && isEdgeSampleExposed(mx, my, nx, ny, mapList, body, bi);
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

        // Deduplicate segments & bake Path2D + procedural surface details per chunk
        for (const ch of chunkMap.values()) {
            const mp = new Path2D();
            for (const bi of ch.bodyIndices) {
                const verts = mapList[bi].vertices;
                mp.moveTo(verts[0].x, verts[0].y);
                for (let k = 1; k < verts.length; k++) mp.lineTo(verts[k].x, verts[k].y);
                mp.closePath();
            }
            ch.mapPath = mp;

            const ep = new Path2D();
            for (let i = 0; i < ch.allExposedSegs.length; i++) {
                const s = ch.allExposedSegs[i];
                ep.moveTo(s.ax, s.ay);
                ep.lineTo(s.bx, s.by);
            }
            ch.exposedOutlinePath = ep;

            // Sunlit top-left rim path (#d9ed92)
            const srp = new Path2D();
            for (const s of ch.sunSegs) {
                srp.moveTo(s.ax, s.ay);
                srp.lineTo(s.bx, s.by);
            }
            ch.sunRimPath = srp;

            // Shadowed bottom-right teal ambient rim path (#2a5c66)
            const trp = new Path2D();
            for (const s of ch.shadeSegs) {
                trp.moveTo(s.ax, s.ay);
                trp.lineTo(s.bx, s.by);
            }
            ch.tealRimPath = trp;

            // Overhanging scalloped alien moss top-cap paths + surface props (tufts, curled fronds, cyan crystals)
            const mShadow = new Path2D();
            const mDark = new Path2D();
            const mMid = new Path2D();
            const mLight = new Path2D();

            for (const s of ch.topSegs) {
                // Ensure left-to-right orientation along top surface
                let x0 = s.ax, y0 = s.ay, x1 = s.bx, y1 = s.by;
                if (x1 < x0) {
                    x0 = s.bx; y0 = s.by; x1 = s.ax; y1 = s.ay;
                }
                const dx = x1 - x0;
                const dy = y1 - y0;
                const len = Math.hypot(dx, dy);
                if (len < 16) continue;
                const ux = dx / len;
                const uy = dy / len;
                // Only build props once per segment (in the chunk containing segment midpoint)
                const midX = (x0 + x1) * 0.5;
                const midY = (y0 + y1) * 0.5;
                const ownsMid = Math.floor(midX / CS) === ch.cx && Math.floor(midY / CS) === ch.cy;

                const lobeW = 24;
                const lobes = Math.max(2, Math.round(len / lobeW));
                const buildScallop = (path, topLift, baseDrop, dropAmp, extraShiftY) => {
                    // Slight rounded overhang on exposed corners using neighbor bitmask
                    const padL = (s.maskStart & (1 << 6)) ? 0 : 4;
                    const padR = (s.maskEnd & (1 << 2)) ? 0 : 4;
                    const sx = x0 - ux * padL;
                    const sy = y0 - uy * padL;
                    const ex2 = x1 + ux * padR;
                    const ey2 = y1 + uy * padR;
                    const totalL = Math.hypot(ex2 - sx, ey2 - sy);

                    path.moveTo(sx, sy - topLift + extraShiftY);
                    // Slightly wavy upper moss crown
                    for (let i = 1; i <= lobes; i++) {
                        const t = i / lobes;
                        const px = sx + (ex2 - sx) * t;
                        const py = sy + (ey2 - sy) * t;
                        const h = hash2(Math.round(px * 0.1), Math.round(py * 0.1), 301);
                        const mx = sx + (ex2 - sx) * ((i - 0.5) / lobes);
                        const my = sy + (ey2 - sy) * ((i - 0.5) / lobes);
                        path.quadraticCurveTo(mx, my - topLift - 1.5 - h * 4.5 + extraShiftY, px, py - topLift + extraShiftY);
                    }
                    // Overhanging scalloped bottom edge drooping down over the rock
                    for (let i = lobes; i >= 1; i--) {
                        const tPrev = (i - 1) / lobes;
                        const tMid = (i - 0.5) / lobes;
                        const px = sx + (ex2 - sx) * tPrev;
                        const py = sy + (ey2 - sy) * tPrev;
                        const mx = sx + (ex2 - sx) * tMid;
                        const my = sy + (ey2 - sy) * tMid;
                        const h = hash2(Math.round(mx * 0.09), Math.round(my * 0.09), 509);
                        const cornerPinch = (i === 1 || i === lobes) ? 0.72 : 1.0;
                        const drop = (baseDrop + h * dropAmp) * cornerPinch;
                        if (totalL > 20) {
                            path.quadraticCurveTo(mx, my + drop + extraShiftY, px, py + baseDrop * 0.42 + extraShiftY);
                        } else {
                            path.lineTo(px, py + drop * 0.6 + extraShiftY);
                        }
                    }
                    path.closePath();
                };

                buildScallop(mShadow, 2, 16, 15, 7);
                buildScallop(mDark, 5, 14, 15, 0);
                buildScallop(mMid, 6, 9, 10, 0);
                buildScallop(mLight, 6.5, 4.5, 4.5, 0);

                // Scatter procedural grass tufts, curled alien fronds, and tiny cyan crystal shards
                // Include any prop overlapping this chunk's padded tile bounds so offscreen tiles stay seamless
                const propStep = 36;
                const count = Math.floor(len / propStep);
                for (let p = 0; p < count; p++) {
                    const t = (p + 0.18 + hash2(p, Math.round(x0), 701) * 0.64) / Math.max(1, count);
                    const px = x0 + dx * t;
                    const py = y0 + dy * t - 5;
                    if (px < ch.minX - PAD || px > ch.maxX + PAD || py < ch.minY - PAD || py > ch.maxY + PAD) continue;
                    const roll = hash2(Math.round(px * 0.17), Math.round(py * 0.17), 919);
                    const seed = (Math.abs(Math.round(px * 13 + py * 29)) + 17) >>> 0;
                    if (roll < 0.44) {
                        ch.props.push({ kind: "tuft", x: px, y: py, s: 0.75 + (roll / 0.44) * 0.65, seed });
                    } else if (roll < 0.60) {
                        ch.props.push({ kind: "frond", x: px, y: py, s: 0.8 + ((roll - 0.44) / 0.16) * 0.55, flip: seed & 1 ? 1 : -1, seed });
                    } else if (roll < 0.71) {
                        ch.props.push({ kind: "crystal", x: px, y: py, s: 0.75 + ((roll - 0.60) / 0.11) * 0.65, seed });
                    }
                }
            }

            ch.mossShadowPath = mShadow;
            ch.mossDarkPath = mDark;
            ch.mossMidPath = mMid;
            ch.mossLightPath = mLight;

            // Craggy rock stalactites under exposed bottom edges
            for (const s of ch.botSegs) {
                let x0 = s.ax, y0 = s.ay, x1 = s.bx, y1 = s.by;
                if (x1 < x0) {
                    x0 = s.bx; y0 = s.by; x1 = s.ax; y1 = s.ay;
                }
                const dx = x1 - x0;
                const dy = y1 - y0;
                const len = Math.hypot(dx, dy);
                if (len < 32) continue;

                const spacing = 46;
                const count = Math.floor(len / spacing);
                for (let k = 0; k < count; k++) {
                    const roll = hash2(Math.round(x0 * 0.1) + k * 7, Math.round(y0 * 0.1), 1301);
                    if (roll > 0.62) continue;
                    const t = (k + 0.25 + roll * 0.5) / Math.max(1, count);
                    const sx = x0 + dx * t;
                    const sy = y0 + dy * t - 2;
                    if (sx < ch.minX - PAD || sx > ch.maxX + PAD || sy < ch.minY - PAD || sy > ch.maxY + PAD) continue;
                    const w = 14 + hash2(k, Math.round(sx), 1409) * 20;
                    const h = 18 + hash2(k, Math.round(sy), 1511) * 38;
                    const tipOff = (hash2(k * 3, Math.round(sx), 1607) - 0.5) * w * 0.45;
                    const isSub = h > 34;
                    ch.stalactites.push({ x: sx, y: sy, w, h, tipOff, isSub });
                }
            }

            // Detect 100% solid deep subterranean chunks (>= 4 blocks outside the lit fog grid)
            // so outer boundary void walls render with a single fillRect instead of an offscreen canvas
            const outsideFog = !fog ||
                ch.maxX <= fog.minX || ch.minX >= fog.maxX ||
                ch.maxY <= fog.minY || ch.minY >= fog.maxY;
            if (outsideFog && !ch.topSegs.length && !ch.botSegs.length && !ch.sunSegs.length && !ch.shadeSegs.length) {
                const eps = 2;
                const allSolid =
                    isSolidAt(ch.minX + eps, ch.minY + eps, mapList, -1) &&
                    isSolidAt(ch.maxX - eps, ch.minY + eps, mapList, -1) &&
                    isSolidAt(ch.minX + eps, ch.maxY - eps, mapList, -1) &&
                    isSolidAt(ch.maxX - eps, ch.maxY - eps, mapList, -1) &&
                    isSolidAt((ch.minX + ch.maxX) * 0.5, (ch.minY + ch.maxY) * 0.5, mapList, -1);
                ch.isDeepSolid = allSolid;
            }
        }

        terrainCache.chunks = chunkMap;
    }

    function drawSurfaceProp(ctx, p) {
        ctx.save();
        ctx.translate(p.x, p.y);
        if (p.kind === "tuft") {
            const s = p.s;
            ctx.fillStyle = PAL.mossLight;
            ctx.strokeStyle = PAL.ink;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(-7 * s, 3);
            ctx.quadraticCurveTo(-10 * s, -7 * s, -12 * s, -12 * s);
            ctx.quadraticCurveTo(-5 * s, -6 * s, -3 * s, 1);
            ctx.quadraticCurveTo(-1 * s, -11 * s, 1 * s, -16 * s);
            ctx.quadraticCurveTo(4 * s, -8 * s, 4 * s, 1);
            ctx.quadraticCurveTo(8 * s, -6 * s, 11 * s, -10 * s);
            ctx.quadraticCurveTo(8 * s, -2 * s, 6 * s, 3);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();

            // Tiny sunlit lime tip highlight
            ctx.strokeStyle = PAL.mossSun;
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.moveTo(-10 * s, -10 * s);
            ctx.lineTo(-7 * s, -5 * s);
            ctx.moveTo(1 * s, -15 * s);
            ctx.lineTo(1 * s, -8 * s);
            ctx.stroke();
        } else if (p.kind === "frond") {
            // Hand-inked curled alien fern / fiddlehead frond (matching image_75ccb67d.png)
            const s = p.s;
            ctx.scale(p.flip * s, s);
            ctx.lineCap = "round";
            // Stem ink outline
            ctx.strokeStyle = PAL.ink;
            ctx.lineWidth = 4.6;
            ctx.beginPath();
            ctx.moveTo(0, 3);
            ctx.bezierCurveTo(-2, -14, 1, -28, 10, -29);
            ctx.bezierCurveTo(17, -29, 18, -20, 12, -19);
            ctx.bezierCurveTo(8, -19, 8, -23, 11, -23);
            ctx.stroke();

            // Inner moss stem
            ctx.strokeStyle = PAL.mossLight;
            ctx.lineWidth = 2.1;
            ctx.stroke();

            // Paired tiny leaflets along lower stem
            ctx.fillStyle = PAL.mossMid;
            ctx.strokeStyle = PAL.ink;
            ctx.lineWidth = 1.2;
            const leaves = [
                [-1, -8, -7, -11], [1, -9, 6, -12],
                [-1, -15, -7, -19], [1, -16, 7, -19],
                [1, -22, -4, -26],
            ];
            for (let i = 0; i < leaves.length; i++) {
                const lv = leaves[i];
                ctx.beginPath();
                ctx.ellipse((lv[0] + lv[2]) * 0.5, (lv[1] + lv[3]) * 0.5, 3.6, 1.8, Math.atan2(lv[3] - lv[1], lv[2] - lv[0]), 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke();
            }

            // Lime highlight on top curve
            ctx.strokeStyle = PAL.mossSun;
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.moveTo(-1, -12);
            ctx.quadraticCurveTo(0, -26, 9, -28.5);
            ctx.stroke();
        } else if (p.kind === "crystal") {
            // Glowing faceted cyan crystal shard cluster (#48cae4)
            const s = p.s;
            ctx.scale(s, s);
            // Soft cyan aura
            const cg = ctx.createRadialGradient(0, -9, 1, 0, -9, 18);
            cg.addColorStop(0, "rgba(72, 202, 228, 0.42)");
            cg.addColorStop(1, "rgba(72, 202, 228, 0)");
            ctx.fillStyle = cg;
            ctx.beginPath();
            ctx.arc(0, -9, 18, 0, Math.PI * 2);
            ctx.fill();

            // Small side shard
            ctx.fillStyle = "#2ba8c4";
            ctx.strokeStyle = PAL.ink;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(2, 2);
            ctx.lineTo(8, -11);
            ctx.lineTo(11, -7);
            ctx.lineTo(8, 2);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();

            // Main shard
            ctx.fillStyle = PAL.rimCyan;
            ctx.beginPath();
            ctx.moveTo(-5, 3);
            ctx.lineTo(-4, -13);
            ctx.lineTo(0, -21);
            ctx.lineTo(5, -12);
            ctx.lineTo(4, 3);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();

            // Bright left sunlit facet (#caf0f8)
            ctx.fillStyle = "#caf0f8";
            ctx.beginPath();
            ctx.moveTo(-3.5, 1);
            ctx.lineTo(-3, -12.5);
            ctx.lineTo(0, -19);
            ctx.lineTo(0, 1);
            ctx.closePath();
            ctx.fill();
        }
        ctx.restore();
    }

    function drawStalactite(ctx, st) {
        const { x, y, w, h, tipOff, isSub } = st;
        const hw = w * 0.5;
        ctx.beginPath();
        ctx.moveTo(x - hw, y);
        ctx.lineTo(x - hw * 0.62, y + h * 0.42);
        ctx.lineTo(x + tipOff, y + h);
        ctx.lineTo(x + hw * 0.55, y + h * 0.48);
        ctx.lineTo(x + hw, y);
        ctx.closePath();
        ctx.fillStyle = PAL.rockCore;
        ctx.fill();

        // Mid rock facet
        ctx.beginPath();
        ctx.moveTo(x - hw * 0.45, y);
        ctx.lineTo(x - hw * 0.18, y + h * 0.52);
        ctx.lineTo(x + tipOff, y + h * 0.92);
        ctx.lineTo(x + hw * 0.16, y + h * 0.44);
        ctx.lineTo(x + hw * 0.3, y);
        ctx.closePath();
        ctx.fillStyle = PAL.rockMid2;
        ctx.fill();

        // Dim teal-blue ambient rim on right/bottom underside (#2a5c66 / #48cae4)
        ctx.beginPath();
        ctx.moveTo(x + tipOff, y + h);
        ctx.lineTo(x + hw * 0.55, y + h * 0.48);
        ctx.lineTo(x + hw * 0.92, y + 2);
        ctx.strokeStyle = "rgba(72, 202, 228, 0.48)";
        ctx.lineWidth = 2.0;
        ctx.stroke();

        // Crisp dark ink outline
        ctx.beginPath();
        ctx.moveTo(x - hw, y);
        ctx.lineTo(x - hw * 0.62, y + h * 0.42);
        ctx.lineTo(x + tipOff, y + h);
        ctx.lineTo(x + hw * 0.55, y + h * 0.48);
        ctx.lineTo(x + hw, y);
        ctx.strokeStyle = PAL.ink;
        ctx.lineWidth = 2.6;
        ctx.stroke();

        if (isSub) {
            // Secondary small hanging spike beside the main stalactite
            const sx = x + hw * 0.95;
            const sw = w * 0.44;
            const sh = h * 0.48;
            ctx.beginPath();
            ctx.moveTo(sx - sw * 0.5, y);
            ctx.lineTo(sx, y + sh);
            ctx.lineTo(sx + sw * 0.5, y);
            ctx.closePath();
            ctx.fillStyle = PAL.rockMid1;
            ctx.fill();
            ctx.strokeStyle = PAL.ink;
            ctx.lineWidth = 2.0;
            ctx.stroke();
        }
    }

    // Pre-render a single terrain chunk + 4-block interior depth fog onto its own offscreen canvas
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
        g.globalAlpha = 1;
        g.lineJoin = "round";
        g.lineCap = "round";

        ensureRockTileAtlas(g);
        const localPattern = terrainCache.rockTileCanvas
            ? g.createPattern(terrainCache.rockTileCanvas, "repeat")
            : null;

        // Pass 1: Hanging craggy rock stalactites beneath exposed bottom edges (behind outer ink)
        if (showDetail && ch.stalactites.length) {
            for (let k = 0; k < ch.stalactites.length; k++) {
                drawStalactite(g, ch.stalactites[k]);
            }
        }

        // Pass 2: Seamless interior Hex Contoured Asteroid Rock fill FIRST (NO individual polygon strokes!)
        g.fillStyle = localPattern || PAL.rockCore;
        g.fill(ch.mapPath);

        // Pass 3: Clipped interior 4-block Terraria depth-fog + exposed-only edge AO & directional rims
        g.save();
        g.clip(ch.mapPath);

        // 4-block interior light falloff (0% outer ring -> 28% -> 55% -> 80% -> 96% #07090d)
        drawDepthFog(g, mapList, {
            minX: ch.minX - 16,
            maxX: ch.maxX + 16,
            minY: ch.minY - 16,
            maxY: ch.maxY + 16,
        });

        if (showDetail) {
            // Subtle inner edge AO along EXPOSED exterior edges only (never across shared interior seams!)
            g.strokeStyle = "rgba(7, 9, 13, 0.36)";
            g.lineWidth = 16;
            g.stroke(ch.exposedOutlinePath);

            // Dim teal-blue ambient rim on shadowed bottom-right undersides (#2a5c66 + faint #48cae4)
            g.strokeStyle = "rgba(42, 92, 102, 0.78)";
            g.lineWidth = 14;
            g.stroke(ch.tealRimPath);
            g.strokeStyle = "rgba(72, 202, 228, 0.42)";
            g.lineWidth = 4.2;
            g.stroke(ch.tealRimPath);

            // Warm sunlit lime-yellow rim along top and left-facing edges (#d9ed92)
            g.strokeStyle = "rgba(181, 176, 122, 0.42)";
            g.lineWidth = 11;
            g.stroke(ch.sunRimPath);
            g.strokeStyle = "rgba(217, 237, 146, 0.88)";
            g.lineWidth = 3.8;
            g.stroke(ch.sunRimPath);

            // Soft drop shadow cast underneath overhanging olive-moss turf
            g.fillStyle = "rgba(5, 8, 10, 0.58)";
            g.fill(ch.mossShadowPath);
        }
        g.restore();

        // Pass 4: Crisp dark ink outer contour on EXPOSED exterior edges ONLY (zero shared interior seams)
        g.strokeStyle = PAL.ink;
        g.lineWidth = showDetail ? 4.8 : 2.8;
        g.stroke(ch.exposedOutlinePath);

        if (showDetail) {
            // Pass 5: Procedural Surface Props (grass tufts, curled alien fronds, cyan crystals)
            for (let k = 0; k < ch.props.length; k++) {
                drawSurfaceProp(g, ch.props[k]);
            }

            // Pass 6: Layered Overhanging Scalloped Olive-Moss Top-Cap (#4f6d3a, #7a9456, #d9ed92)
            g.fillStyle = PAL.mossDark;
            g.strokeStyle = PAL.ink;
            g.lineWidth = 3.4;
            g.fill(ch.mossDarkPath);
            g.stroke(ch.mossDarkPath);

            g.fillStyle = PAL.mossMid;
            g.fill(ch.mossMidPath);

            g.fillStyle = PAL.mossLight;
            g.fill(ch.mossLightPath);

            g.strokeStyle = PAL.mossSun;
            g.lineWidth = 2.6;
            for (let s = 0; s < ch.topSegs.length; s++) {
                const seg = ch.topSegs[s];
                g.beginPath();
                g.moveTo(seg.ax, seg.ay - 5.5);
                g.lineTo(seg.bx, seg.by - 5.5);
                g.stroke();
            }
        }

        g.restore();
        ch.canvas = c;
        ch.bakedDetail = showDetail;
    }

    // Pre-render the static terrain + depth fog and multi-layer background onto offscreen canvases on level load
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
            if (ch.isDeepSolid) continue;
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
        const vMinX = rawVb && Number.isFinite(rawVb.left) ? rawVb.left : (rawVb && Number.isFinite(rawVb.minX) ? rawVb.minX : -6500);
        const vMaxX = rawVb && Number.isFinite(rawVb.right) ? rawVb.right : (rawVb && Number.isFinite(rawVb.maxX) ? rawVb.maxX : 6500);
        const vMinY = rawVb && Number.isFinite(rawVb.top) ? rawVb.top : (rawVb && Number.isFinite(rawVb.minY) ? rawVb.minY : -4500);
        const vMaxY = rawVb && Number.isFinite(rawVb.bottom) ? rawVb.bottom : (rawVb && Number.isFinite(rawVb.maxY) ? rawVb.maxY : 4500);

        const cMinX = Math.max(-20, Math.floor(vMinX / CS));
        const cMaxX = Math.min(20, Math.floor(vMaxX / CS));
        const cMinY = Math.max(-20, Math.floor(vMinY / CS));
        const cMaxY = Math.min(20, Math.floor(vMaxY / CS));

        let drewAny = false;
        ctx.save();
        ctx.globalAlpha = 1;
        ctx.imageSmoothingEnabled = true;

        for (let cx = cMinX; cx <= cMaxX; cx++) {
            for (let cy = cMinY; cy <= cMaxY; cy++) {
                const ch = terrainCache.chunks.get(`${cx},${cy}`);
                if (!ch) continue;
                drewAny = true;
                if (ch.isDeepSolid) {
                    // 96% #07090d fog over #1c1e21 rock core = #080a0e
                    ctx.fillStyle = "#080a0e";
                    ctx.fillRect(ch.minX - 1, ch.minY - 1, CS + 2, CS + 2);
                    continue;
                }
                if (!ch.canvas || ch.bakedDetail !== showDetail) {
                    bakeChunkCanvas(ch, mapList, showDetail);
                }
                // 0.75px overlap prevents fractional-zoom subpixel seams between adjacent tiles
                ctx.drawImage(ch.canvas, ch.minX - 0.75, ch.minY - 0.75, CS + 1.5, CS + 1.5);
            }
        }

        ctx.restore();
        return drewAny;
    }

    return {
        renderBackdrop,
        drawTerrain,
        drawDepthFog,
        ensureDepthFog,
        prebake,
        invalidateTerrain,
        getBlockTileCanvases,
    };
})();

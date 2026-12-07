// High-detail procedural 4-layer chemical purification treatment basin parallax
// backdrop, hand-inked pitted concrete & hex-mesh grating terrain with 4-block
// Terraria depth-fog, dripping bio-teal chemical crust (Matter.Query.point seam
// filtering), riveted underside I-beams/trusses, and animated flocculated
// chemical vat pool for the "flocculation" level.
// Static layers & terrain chunks are pre-rendered onto offscreen canvases at
// level load for locked 60 FPS.
const flocculationRenderer = (() => {
    "use strict";

    // ---------- Palette ----------
    const PAL = {
        ink: "#0a0f12",
        pipeInk: "#0b0e12",
        bgDeep: "#081216",
        bgMid: "#0d1b21",
        bgLight: "#122229",
        cavernRock: "#101e24",
        cavernEdge: "#1c333b",
        tankGlass: "#1b3b44",
        tankGlow: "#64dfdf",
        tankMist: "#b8f2e6",
        pipeBody: "#2b363b",
        pipeLight: "#4b5c63",
        pipeDark: "#171f23",
        pipeRust: "#5a4636",
        concreteBase: "#22292d",
        concreteMid: "#2c353a",
        concreteLight: "#3f4b51",
        concretePit: "#0d1215",
        grateBg: "#14191c",
        grateHole: "#080b0d",
        grateRim: "#333f45",
        depthFog: "#070b0d",
        crustMid: "#2c5e54",
        crustDark: "#1c4039",
        crustLight: "#3f7e71",
        crustRim: "#64dfdf",
        crustSpec: "#b8f2e6",
        vatTop: "#48cae4",
        vatUpper: "#2da896",
        vatMid: "#1f6e63",
        vatDeep: "#1b4d47",
        vatAbyss: "#091f1d",
        foam: "#b8f2e6",
        foamBright: "#e8fff9",
        sludgeDark: "#1a2a27",
        sludgeMid: "#2d433e",
        sludgeRim: "#4d7068",
    };

    // ---------- Deterministic PRNG & Hashing ----------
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

    function valueNoise(x, y, seed) {
        const ix = Math.floor(x);
        const iy = Math.floor(y);
        const fx = x - ix;
        const fy = y - iy;
        const u = fx * fx * (3 - 2 * fx);
        const v = fy * fy * (3 - 2 * fy);
        const a = hash2(ix, iy, seed);
        const b = hash2(ix + 1, iy, seed);
        const c = hash2(ix, iy + 1, seed);
        const d = hash2(ix + 1, iy + 1, seed);
        return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    }

    function makeCanvas(w, h) {
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.ceil(w));
        c.height = Math.max(1, Math.ceil(h));
        return c;
    }

    function wrapMod(val, period) {
        return ((val % period) + period) % period;
    }

    // ---------- Reusable Drawing Helpers ----------
    function drawFlangedPipeSegment(g, x0, y0, x1, y1, radius, withRust) {
        const dx = x1 - x0;
        const dy = y1 - y0;
        const len = Math.hypot(dx, dy);
        if (len < 2) return;
        const ang = Math.atan2(dy, dx);
        g.save();
        g.translate(x0, y0);
        g.rotate(ang);

        const grad = g.createLinearGradient(0, -radius, 0, radius);
        grad.addColorStop(0, PAL.pipeLight);
        grad.addColorStop(0.24, "#3b494f");
        grad.addColorStop(0.58, PAL.pipeBody);
        grad.addColorStop(0.88, PAL.pipeDark);
        grad.addColorStop(1, "#0f1518");

        g.fillStyle = grad;
        g.fillRect(0, -radius, len, radius * 2);

        // Subtle cyan sheen along upper rim
        g.fillStyle = "rgba(100, 223, 223, 0.14)";
        g.fillRect(0, -radius + 2, len, Math.max(2, radius * 0.22));

        // Optional weathered rust-ochre patches
        if (withRust) {
            g.fillStyle = "rgba(96, 70, 48, 0.34)";
            const patches = Math.floor(len / 95);
            for (let i = 0; i < patches; i++) {
                const px = 28 + i * 95 + (hash2(i, Math.round(radius), 401) - 0.5) * 36;
                const pw = 18 + hash2(i, 7, 401) * 30;
                const py = (hash2(i, 13, 401) - 0.3) * radius;
                g.beginPath();
                g.ellipse(px, py, pw * 0.5, radius * 0.34, 0.15, 0, Math.PI * 2);
                g.fill();
            }
        }

        // Hand-inked pipe borders
        g.strokeStyle = PAL.pipeInk;
        g.lineWidth = 2.6;
        g.beginPath();
        g.moveTo(0, -radius);
        g.lineTo(len, -radius);
        g.moveTo(0, radius);
        g.lineTo(len, radius);
        g.stroke();

        g.restore();
    }

    function drawPipeFlange(g, x, y, radius, vertical) {
        g.save();
        g.translate(x, y);
        if (!vertical) g.rotate(Math.PI * 0.5);
        const fw = 12;
        const fh = radius * 2 + 16;

        const fg = g.createLinearGradient(0, -fh * 0.5, 0, fh * 0.5);
        fg.addColorStop(0, PAL.pipeLight);
        fg.addColorStop(0.5, PAL.pipeBody);
        fg.addColorStop(1, PAL.pipeDark);

        g.fillStyle = fg;
        g.strokeStyle = PAL.pipeInk;
        g.lineWidth = 2.2;
        g.beginPath();
        g.roundRect(-fw * 0.5, -fh * 0.5, fw, fh, 3);
        g.fill();
        g.stroke();

        // Center seam line
        g.beginPath();
        g.moveTo(0, -fh * 0.5);
        g.lineTo(0, fh * 0.5);
        g.lineWidth = 1.4;
        g.stroke();

        // Bolts
        const bolts = 4;
        g.fillStyle = "#5b6d75";
        for (let b = 0; b < bolts; b++) {
            const by = -fh * 0.38 + (b / (bolts - 1)) * fh * 0.76;
            g.fillRect(-fw * 0.38, by - 1.5, fw * 0.76, 3);
        }
        g.restore();
    }

    function drawValveWheel(g, x, y, r) {
        g.save();
        g.translate(x, y);
        g.strokeStyle = PAL.pipeInk;
        g.fillStyle = "#36454b";
        g.lineWidth = 2.2;

        // Outer rim
        g.beginPath();
        g.arc(0, 0, r, 0, Math.PI * 2);
        g.lineWidth = 6.5;
        g.strokeStyle = PAL.pipeInk;
        g.stroke();
        g.lineWidth = 3.6;
        g.strokeStyle = "#46585f";
        g.stroke();

        // Spokes
        for (let s = 0; s < 4; s++) {
            const a = (s * Math.PI) / 4 + 0.3;
            g.beginPath();
            g.moveTo(-Math.cos(a) * (r - 2), -Math.sin(a) * (r - 2));
            g.lineTo(Math.cos(a) * (r - 2), Math.sin(a) * (r - 2));
            g.lineWidth = 4.2;
            g.strokeStyle = PAL.pipeInk;
            g.stroke();
            g.lineWidth = 2.1;
            g.strokeStyle = "#52666e";
            g.stroke();
        }

        // Center nut
        g.fillStyle = "#5e727a";
        g.strokeStyle = PAL.pipeInk;
        g.lineWidth = 1.8;
        g.beginPath();
        g.arc(0, 0, r * 0.24, 0, Math.PI * 2);
        g.fill();
        g.stroke();

        g.restore();
    }

    function drawSlimeIcicle(g, x, y, width, len) {
        g.save();
        g.beginPath();
        g.moveTo(x - width * 0.5, y);
        g.bezierCurveTo(
            x - width * 0.35, y + len * 0.38,
            x - width * 0.24, y + len * 0.85,
            x, y + len
        );
        g.bezierCurveTo(
            x + width * 0.24, y + len * 0.85,
            x + width * 0.35, y + len * 0.38,
            x + width * 0.5, y
        );
        g.closePath();
        const sg = g.createLinearGradient(x, y, x, y + len);
        sg.addColorStop(0, PAL.crustMid);
        sg.addColorStop(0.65, PAL.crustRim);
        sg.addColorStop(1, PAL.crustSpec);
        g.fillStyle = sg;
        g.fill();
        g.strokeStyle = PAL.ink;
        g.lineWidth = 1.8;
        g.stroke();
        g.restore();
    }

    function drawVerticalTruss(g, x, y, w, h, alpha) {
        g.save();
        g.globalAlpha = alpha;
        g.fillStyle = "#0e171b";
        g.strokeStyle = PAL.pipeInk;
        g.lineWidth = 2.0;

        // Rails
        g.fillRect(x, y, 5, h);
        g.fillRect(x + w - 5, y, 5, h);
        g.strokeRect(x, y, 5, h);
        g.strokeRect(x + w - 5, y, 5, h);

        const step = Math.max(24, w * 0.92);
        g.beginPath();
        for (let yy = y; yy < y + h; yy += step) {
            const ny = Math.min(y + h, yy + step);
            g.moveTo(x + 4, yy);
            g.lineTo(x + w - 4, yy);
            g.moveTo(x + 4, yy);
            g.lineTo(x + w - 4, ny);
            g.moveTo(x + w - 4, yy);
            g.lineTo(x + 4, ny);
        }
        g.lineWidth = 3.2;
        g.strokeStyle = PAL.pipeInk;
        g.stroke();
        g.lineWidth = 1.4;
        g.strokeStyle = "#2b3b42";
        g.stroke();
        g.restore();
    }

    // ---------- Offscreen Backdrop Cache (4 Parallax Layers) ----------
    const bgCache = {
        w: 0,
        h: 0,
        period1: 1600,
        period2: 1800,
        period3: 1800,
        layer1: null, // 0.05x deep subterranean concrete & cavern walls
        layer2: null, // 0.12x backlit frosted-glass chemical tanks
        layer3Pipes: null, // 0.20x overhead flanged pipes & valves
        paddleWheel: null, // 0.20x rotating spoked flocculator wheel sprite
        mistTile: null, // drifting low-lying mist band
        dripAnchors: [], // live valve drip coordinates in layer3 space
        particles: null,
    };

    function buildLayer1Cavern(pw, h) {
        const c = makeCanvas(pw, h);
        const g = c.getContext("2d");
        const rand = mulberry32(91203);

        // Deep murky teal-slate base gradient (#081216 -> #122229 -> #0a161b)
        const base = g.createLinearGradient(0, 0, 0, h);
        base.addColorStop(0, "#0b191f");
        base.addColorStop(0.28, PAL.bgLight);
        base.addColorStop(0.72, "#0d1c22");
        base.addColorStop(1, PAL.bgDeep);
        g.fillStyle = base;
        g.fillRect(0, 0, pw, h);

        // Subtle overhead skylight atmospheric bloom pools
        const skylights = [pw * 0.24, pw * 0.62, pw * 0.88];
        for (let i = 0; i < skylights.length; i++) {
            const sx = skylights[i];
            const sg = g.createRadialGradient(sx, h * 0.04, 12, sx, h * 0.18, h * 0.62);
            sg.addColorStop(0, "rgba(100, 223, 223, 0.20)");
            sg.addColorStop(0.45, "rgba(44, 114, 118, 0.09)");
            sg.addColorStop(1, "rgba(8, 18, 22, 0)");
            g.fillStyle = sg;
            g.fillRect(0, 0, pw, h);
        }

        // Architectural recessed vertical subterranean concrete bays (like reference 2)
        const bayPositions = [85, 510, 990, 1340];
        for (let bi = 0; bi < bayPositions.length; bi++) {
            const bx = bayPositions[bi];
            const bw = 240 + (bi % 2) * 55;
            const by = h * 0.14 + (bi % 2) * 32;
            const bh = h * 0.68;

            // Concrete monolith frame
            const mg = g.createLinearGradient(bx, by, bx + bw, by);
            mg.addColorStop(0, "#192d34");
            mg.addColorStop(0.5, "#14252b");
            mg.addColorStop(1, "#0d1a1f");
            g.fillStyle = mg;
            g.strokeStyle = "rgba(8, 14, 17, 0.85)";
            g.lineWidth = 2.6;
            g.beginPath();
            g.roundRect(bx, by, bw, bh, 8);
            g.fill();
            g.stroke();

            // 3 vertical recessed pill slots inside each concrete monolith
            const slots = 3;
            const padX = 24;
            const gap = 16;
            const slotW = (bw - padX * 2 - gap * (slots - 1)) / slots;
            const slotH = bh * 0.72;
            const slotY = by + 30;
            for (let s = 0; s < slots; s++) {
                const sx = bx + padX + s * (slotW + gap);
                const sg = g.createLinearGradient(sx, slotY, sx + slotW, slotY + slotH);
                sg.addColorStop(0, "#091317");
                sg.addColorStop(0.65, "#0f2026");
                sg.addColorStop(1, "#18323a");
                g.fillStyle = sg;
                g.beginPath();
                g.roundRect(sx, slotY, slotW, slotH, 5);
                g.fill();
                g.strokeStyle = "rgba(7, 12, 15, 0.75)";
                g.lineWidth = 1.8;
                g.stroke();

                // Faint right-side inner bevel highlight
                g.strokeStyle = "rgba(100, 223, 223, 0.11)";
                g.lineWidth = 1.2;
                g.beginPath();
                g.moveTo(sx + slotW - 1.5, slotY + 6);
                g.lineTo(sx + slotW - 1.5, slotY + slotH - 6);
                g.stroke();
            }

            // Subtle vertical concrete cracks & damp water streaks
            g.strokeStyle = "rgba(7, 12, 15, 0.5)";
            g.lineWidth = 1.2;
            for (let k = 0; k < 4; k++) {
                const cx = bx + 16 + rand() * (bw - 32);
                const cy = by + bh * 0.76 + rand() * 30;
                g.beginPath();
                g.moveTo(cx, cy);
                g.lineTo(cx + (rand() - 0.5) * 18, cy + 20 + rand() * 28);
                g.lineTo(cx + (rand() - 0.5) * 26, cy + 44 + rand() * 35);
                g.stroke();
            }
        }

        // Horizontal subterranean structural wainscoting / bulkhead seam line
        const wainscotY = h * 0.54;
        g.fillStyle = "rgba(10, 20, 24, 0.55)";
        g.fillRect(0, wainscotY, pw, h - wainscotY);
        g.strokeStyle = "rgba(7, 13, 16, 0.85)";
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(0, wainscotY);
        g.lineTo(pw, wainscotY);
        g.stroke();
        g.strokeStyle = "rgba(100, 223, 223, 0.08)";
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(0, wainscotY + 3);
        g.lineTo(pw, wainscotY + 3);
        g.stroke();

        // Far background vertical shaft truss columns
        drawVerticalTruss(g, 34, 0, 28, h, 0.58);
        drawVerticalTruss(g, 835, 0, 26, h, 0.45);

        // Craggy hand-inked cavern arch pillars & ceiling stalactites (seamless wrap)
        const arches = [
            { x: 0, w: 190, hFrac: 0.72 },
            { x: 760, w: 155, hFrac: 0.46 },
            { x: pw, w: 190, hFrac: 0.72 },
        ];
        for (let ai = 0; ai < arches.length; ai++) {
            const a = arches[ai];
            g.save();
            g.fillStyle = PAL.cavernRock;
            g.strokeStyle = PAL.ink;
            g.lineWidth = 2.8;
            g.beginPath();
            g.moveTo(a.x - a.w * 0.55, 0);
            g.lineTo(a.x + a.w * 0.65, 0);
            g.bezierCurveTo(
                a.x + a.w * 0.35, h * 0.14,
                a.x + a.w * 0.42, h * a.hFrac * 0.5,
                a.x + a.w * 0.18, h * a.hFrac
            );
            g.lineTo(a.x + a.w * 0.28, h);
            g.lineTo(a.x - a.w * 0.35, h);
            g.lineTo(a.x - a.w * 0.26, h * a.hFrac * 0.6);
            g.closePath();
            g.fill();
            g.stroke();

            // Rim light along cavern contour
            g.strokeStyle = "rgba(100, 223, 223, 0.12)";
            g.lineWidth = 1.8;
            g.beginPath();
            g.moveTo(a.x + a.w * 0.62, 2);
            g.bezierCurveTo(
                a.x + a.w * 0.32, h * 0.14,
                a.x + a.w * 0.39, h * a.hFrac * 0.5,
                a.x + a.w * 0.15, h * a.hFrac
            );
            g.stroke();
            g.restore();
        }

        // Ceiling stalactite clusters
        g.fillStyle = PAL.cavernRock;
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.2;
        const stalCount = 16;
        for (let i = 0; i < stalCount; i++) {
            const sx = (i + 0.35) * (pw / stalCount) + (rand() - 0.5) * 35;
            const sw = 18 + rand() * 34;
            const sh = 28 + rand() * 88;
            g.beginPath();
            g.moveTo(sx - sw * 0.5, 0);
            g.lineTo(sx - sw * 0.16, sh * 0.65);
            g.lineTo(sx, sh);
            g.lineTo(sx + sw * 0.2, sh * 0.55);
            g.lineTo(sx + sw * 0.5, 0);
            g.closePath();
            g.fill();
            g.stroke();
        }

        // Subtle concrete grain speckle
        g.fillStyle = "rgba(0, 0, 0, 0.16)";
        for (let i = 0; i < 650; i++) {
            g.fillRect(rand() * pw, rand() * h, 1 + rand() * 2.2, 1 + rand() * 2.2);
        }
        return c;
    }

    function drawChemicalTank(g, cx, topY, w, h, seed) {
        const rand = mulberry32(seed);
        const x = cx - w * 0.5;
        const capH = w * 0.22;
        const baseY = topY + h;

        g.save();
        // Soft exterior backlit mist halo (#64dfdf)
        const halo = g.createRadialGradient(cx, topY + h * 0.45, w * 0.25, cx, topY + h * 0.45, w * 1.35);
        halo.addColorStop(0, "rgba(100, 223, 223, 0.26)");
        halo.addColorStop(0.55, "rgba(72, 190, 196, 0.09)");
        halo.addColorStop(1, "rgba(8, 18, 22, 0)");
        g.fillStyle = halo;
        g.fillRect(cx - w * 1.4, topY - w * 0.6, w * 2.8, h + w * 1.2);

        // Frosted-glass cylindrical tank body (#1b3b44 -> bright misty core)
        const bodyG = g.createLinearGradient(x, 0, x + w, 0);
        bodyG.addColorStop(0, "#142f37");
        bodyG.addColorStop(0.16, PAL.tankGlass);
        bodyG.addColorStop(0.38, "#6cb9ba");
        bodyG.addColorStop(0.52, "#a8e6e2");
        bodyG.addColorStop(0.72, "#3f7e85");
        bodyG.addColorStop(0.88, PAL.tankGlass);
        bodyG.addColorStop(1, "#10252b");

        g.fillStyle = bodyG;
        g.fillRect(x, topY + capH * 0.5, w, h - capH * 0.5);

        // Clipped internal billowing mist & rising flocculated silhouettes
        g.save();
        g.beginPath();
        g.rect(x + 2, topY + capH * 0.5, w - 4, h - capH * 0.5);
        g.clip();

        // Vertical internal brightness falloff
        const vg = g.createLinearGradient(0, topY, 0, baseY);
        vg.addColorStop(0, "rgba(12, 34, 40, 0.45)");
        vg.addColorStop(0.35, "rgba(184, 242, 230, 0.16)");
        vg.addColorStop(0.78, "rgba(100, 223, 223, 0.24)");
        vg.addColorStop(1, "rgba(11, 28, 33, 0.65)");
        g.fillStyle = vg;
        g.fillRect(x, topY, w, h);

        // Soft swirling mist puffs inside glass
        for (let m = 0; m < 10; m++) {
            const mx = x + w * (0.2 + rand() * 0.6);
            const my = topY + h * (0.25 + rand() * 0.65);
            const mr = w * (0.22 + rand() * 0.26);
            const mg = g.createRadialGradient(mx, my, 2, mx, my, mr);
            mg.addColorStop(0, "rgba(210, 252, 246, 0.24)");
            mg.addColorStop(1, "rgba(100, 223, 223, 0)");
            g.fillStyle = mg;
            g.beginPath();
            g.arc(mx, my, mr, 0, Math.PI * 2);
            g.fill();
        }

        // Tiny internal bubble dots
        g.fillStyle = "rgba(232, 255, 250, 0.42)";
        for (let b = 0; b < 18; b++) {
            g.beginPath();
            g.arc(x + 12 + rand() * (w - 24), topY + capH + rand() * (h - capH - 12), 1 + rand() * 2.4, 0, Math.PI * 2);
            g.fill();
        }

        // Vertical frosted glass specular streak
        g.fillStyle = "rgba(230, 255, 252, 0.22)";
        g.fillRect(x + w * 0.18, topY + capH * 0.5, w * 0.08, h);
        g.fillStyle = "rgba(230, 255, 252, 0.10)";
        g.fillRect(x + w * 0.30, topY + capH * 0.5, w * 0.035, h);
        g.restore();

        // Tank vertical ink borders
        g.strokeStyle = PAL.pipeInk;
        g.lineWidth = 2.6;
        g.strokeRect(x, topY + capH * 0.5, w, h - capH * 0.5);

        // Domed industrial steel top cap
        const capG = g.createLinearGradient(x, topY, x + w, topY);
        capG.addColorStop(0, "#1e2d32");
        capG.addColorStop(0.35, "#3d545b");
        capG.addColorStop(0.75, "#24353b");
        capG.addColorStop(1, "#131e22");
        g.fillStyle = capG;
        g.beginPath();
        g.ellipse(cx, topY + capH * 0.65, w * 0.52, capH * 0.65, 0, Math.PI, Math.PI * 2);
        g.closePath();
        g.fill();
        g.stroke();

        // Top collar flange ring
        g.fillStyle = "#26383e";
        g.beginPath();
        g.roundRect(x - 6, topY + capH * 0.45, w + 12, 13, 3);
        g.fill();
        g.stroke();

        // Mid-height steel reinforcement strap bands
        const bands = [0.42, 0.72];
        for (let i = 0; i < bands.length; i++) {
            const by = topY + h * bands[i];
            g.fillStyle = "rgba(26, 40, 46, 0.86)";
            g.fillRect(x - 4, by - 4, w + 8, 8);
            g.strokeRect(x - 4, by - 4, w + 8, 8);
        }

        // Heavy concrete/steel pedestal housing at bottom
        const pedY = baseY - h * 0.22;
        const pedG = g.createLinearGradient(x - 14, 0, x + w + 14, 0);
        pedG.addColorStop(0, "#152328");
        pedG.addColorStop(0.35, "#283d44");
        pedG.addColorStop(1, "#0f1a1e");
        g.fillStyle = pedG;
        g.beginPath();
        g.roundRect(x - 14, pedY, w + 28, h * 0.28 + 180, 5);
        g.fill();
        g.stroke();

        // Rivets on pedestal top band
        g.fillStyle = "#4c6770";
        for (let rx = x - 6; rx <= x + w + 6; rx += 18) {
            g.beginPath();
            g.arc(rx, pedY + 9, 1.8, 0, Math.PI * 2);
            g.fill();
        }

        // Vertical feeder conduit running up left side of tank
        drawFlangedPipeSegment(g, x - 20, topY + 12, x - 20, baseY + 60, 6, false);
        g.restore();
    }

    function buildLayer2Tanks(pw, h) {
        const c = makeCanvas(pw, h);
        const g = c.getContext("2d");

        // Horizontal background steel service framing / cross-girders connecting tanks
        const beamY1 = h * 0.47;
        const beamY2 = h * 0.63;
        g.fillStyle = "rgba(18, 31, 36, 0.85)";
        g.strokeStyle = PAL.pipeInk;
        g.lineWidth = 2;
        g.fillRect(0, beamY1, pw, 12);
        g.strokeRect(0, beamY1, pw, 12);
        g.fillRect(0, beamY2, pw, 10);
        g.strokeRect(0, beamY2, pw, 10);

        // Giant backlit frosted-glass chemical tanks (spaced seamlessly across period)
        drawChemicalTank(g, pw * 0.19, h * 0.27, 132, h * 0.56, 301);
        drawChemicalTank(g, pw * 0.29, h * 0.30, 118, h * 0.53, 302);
        drawChemicalTank(g, pw * 0.57, h * 0.24, 152, h * 0.60, 303);
        drawChemicalTank(g, pw * 0.84, h * 0.28, 138, h * 0.55, 304);

        // Slender vertical structural columns framing tank bays
        const cols = [pw * 0.08, pw * 0.41, pw * 0.71, pw * 0.96];
        for (let i = 0; i < cols.length; i++) {
            g.fillStyle = "#16262c";
            g.strokeStyle = PAL.pipeInk;
            g.lineWidth = 2;
            g.fillRect(cols[i] - 7, 0, 14, h);
            g.strokeRect(cols[i] - 7, 0, 14, h);
        }
        return c;
    }

    function buildPaddleWheelSprite(radius) {
        const pad = 42;
        const size = (radius + pad) * 2;
        const c = makeCanvas(size, size);
        const g = c.getContext("2d");
        const cx = size * 0.5;
        const cy = size * 0.5;

        g.save();
        g.translate(cx, cy);

        const spokeCount = 10;
        const outerR = radius;
        const innerR = radius * 0.74;
        const hubR = radius * 0.16;

        // Protruding paddle blades + radial spokes
        for (let i = 0; i < spokeCount; i++) {
            const ang = (i / spokeCount) * Math.PI * 2;
            g.save();
            g.rotate(ang);

            // Paddle blade extending past outer rim
            g.fillStyle = "#263338";
            g.strokeStyle = PAL.pipeInk;
            g.lineWidth = 2.6;
            g.beginPath();
            g.roundRect(outerR - 6, -9, 34, 18, 3);
            g.fill();
            g.stroke();

            // Subtle cyan rim reflection on leading paddle edge
            g.fillStyle = "rgba(100, 223, 223, 0.20)";
            g.fillRect(outerR - 4, -7, 30, 3);

            // Main radial spoke beam
            g.fillStyle = "#2b383e";
            g.fillRect(hubR - 4, -6.5, outerR - hubR + 6, 13);
            g.strokeRect(hubR - 4, -6.5, outerR - hubR + 6, 13);

            // Spoke highlight strip
            g.fillStyle = "rgba(130, 170, 178, 0.18)";
            g.fillRect(hubR, -4.5, outerR - hubR - 4, 2.5);

            // Cross-brace bracket bolts
            g.fillStyle = "#52666e";
            g.beginPath();
            g.arc(innerR, 0, 2.4, 0, Math.PI * 2);
            g.arc(outerR - 8, 0, 2.4, 0, Math.PI * 2);
            g.fill();

            g.restore();
        }

        // Secondary inner steel truss ring
        g.beginPath();
        g.arc(0, 0, innerR, 0, Math.PI * 2);
        g.strokeStyle = PAL.pipeInk;
        g.lineWidth = 14;
        g.stroke();
        g.strokeStyle = "#233036";
        g.lineWidth = 9;
        g.stroke();

        // Primary outer heavy wheel rim
        g.beginPath();
        g.arc(0, 0, outerR, 0, Math.PI * 2);
        g.strokeStyle = PAL.pipeInk;
        g.lineWidth = 22;
        g.stroke();
        g.strokeStyle = "#314046";
        g.lineWidth = 16;
        g.stroke();

        // Outer rim rivets & subtle cyan glint arc
        g.fillStyle = "#53676f";
        for (let r = 0; r < spokeCount * 2; r++) {
            const a = (r / (spokeCount * 2)) * Math.PI * 2;
            g.beginPath();
            g.arc(Math.cos(a) * outerR, Math.sin(a) * outerR, 2.1, 0, Math.PI * 2);
            g.fill();
        }
        g.beginPath();
        g.arc(0, 0, outerR + 6, 0, Math.PI * 2);
        g.strokeStyle = "rgba(100, 223, 223, 0.16)";
        g.lineWidth = 2;
        g.stroke();

        // Center riveted axle hub
        g.fillStyle = "#27353b";
        g.strokeStyle = PAL.pipeInk;
        g.lineWidth = 3;
        g.beginPath();
        g.arc(0, 0, hubR, 0, Math.PI * 2);
        g.fill();
        g.stroke();

        g.fillStyle = "#182226";
        g.beginPath();
        g.arc(0, 0, hubR * 0.45, 0, Math.PI * 2);
        g.fill();
        g.stroke();

        g.restore();
        return c;
    }

    function buildLayer3Pipes(pw, h) {
        const c = makeCanvas(pw, h);
        const g = c.getContext("2d");
        const dripAnchors = [];

        // Main overhead flanged trunk pipe running seamlessly across the top
        const yMain = Math.max(46, Math.min(86, h * 0.085));
        const yStep = yMain + 52;
        const rMain = 18;

        // Upper pipe run
        drawFlangedPipeSegment(g, 0, yMain, pw * 0.28, yMain, rMain, true);
        // Elbow down
        drawFlangedPipeSegment(g, pw * 0.28, yMain - rMain * 0.5, pw * 0.28, yStep + rMain * 0.5, rMain, true);
        // Lower middle run (matches reference 2 overhead valve cluster)
        drawFlangedPipeSegment(g, pw * 0.28, yStep, pw * 0.58, yStep, rMain, true);
        // Elbow back up
        drawFlangedPipeSegment(g, pw * 0.58, yStep + rMain * 0.5, pw * 0.58, yMain - rMain * 0.5, rMain, true);
        // Continuing right run to wrap cleanly to x=0
        drawFlangedPipeSegment(g, pw * 0.58, yMain, pw, yMain, rMain, true);

        // Secondary high vertical risers feeding into ceiling
        const risers = [pw * 0.14, pw * 0.36, pw * 0.49, pw * 0.78, pw * 0.91];
        for (let i = 0; i < risers.length; i++) {
            const rx = risers[i];
            const ry = (rx > pw * 0.28 && rx < pw * 0.58) ? yStep : yMain;
            drawFlangedPipeSegment(g, rx, 0, rx, ry, 12, true);
            drawPipeFlange(g, rx, ry - 18, 12, false);
        }

        // Flanges along main horizontal runs
        const flangeXs = [
            [pw * 0.08, yMain], [pw * 0.21, yMain],
            [pw * 0.33, yStep], [pw * 0.41, yStep], [pw * 0.46, yStep], [pw * 0.54, yStep],
            [pw * 0.66, yMain], [pw * 0.74, yMain], [pw * 0.85, yMain], [pw * 0.95, yMain],
        ];
        for (let i = 0; i < flangeXs.length; i++) {
            const [fx, fy] = flangeXs[i];
            drawPipeFlange(g, fx, fy, rMain, true);
            if (i % 2 === 1) {
                drawSlimeIcicle(g, fx, fy + rMain + 7, 10, 18 + (i % 3) * 8);
                dripAnchors.push({ x: fx, y: fy + rMain + 26, phase: i * 0.73 });
            }
        }

        // T-drain nozzle + dangling valve wheels with dripping bio-teal icicles
        const nozzles = [
            { x: pw * 0.14, y: yMain, hasWheel: false },
            { x: pw * 0.435, y: yStep, hasWheel: false },
            { x: pw * 0.78, y: yMain, hasWheel: false },
        ];
        for (let i = 0; i < nozzles.length; i++) {
            const nz = nozzles[i];
            drawFlangedPipeSegment(g, nz.x, nz.y, nz.x, nz.y + 38, 12, false);
            drawPipeFlange(g, nz.x, nz.y + 34, 13, false);
            drawSlimeIcicle(g, nz.x, nz.y + 40, 14, 24);
            dripAnchors.push({ x: nz.x, y: nz.y + 62, phase: i * 1.15 + 0.3 });
        }

        // Handwheel valves (like reference 1 & 2)
        const valves = [
            { x: pw * 0.37, y: yStep, r: 22 },
            { x: pw * 0.50, y: yStep, r: 21 },
            { x: pw * 0.70, y: yMain, r: 24 },
            { x: pw * 0.89, y: yMain, r: 20 },
        ];
        for (let i = 0; i < valves.length; i++) {
            const v = valves[i];
            drawValveWheel(g, v.x, v.y, v.r);
            drawSlimeIcicle(g, v.x, v.y + v.r, 11, 20 + (i % 2) * 10);
            dripAnchors.push({ x: v.x, y: v.y + v.r + 22, phase: i * 0.91 });
        }

        // Corner joint elbows so bends look cleanly bolted
        const elbows = [
            [pw * 0.28, yMain], [pw * 0.28, yStep],
            [pw * 0.58, yStep], [pw * 0.58, yMain],
        ];
        g.fillStyle = PAL.pipeBody;
        g.strokeStyle = PAL.pipeInk;
        g.lineWidth = 2.6;
        for (let i = 0; i < elbows.length; i++) {
            const [ex, ey] = elbows[i];
            g.beginPath();
            g.arc(ex, ey, rMain + 1, 0, Math.PI * 2);
            g.fill();
            g.stroke();
        }

        // Secondary slender overhead cable / conduit loop
        g.strokeStyle = PAL.pipeInk;
        g.lineWidth = 3.2;
        g.beginPath();
        g.moveTo(pw * 0.59, yMain + 20);
        g.quadraticCurveTo(pw * 0.67, yMain + 72, pw * 0.76, yMain + 20);
        g.moveTo(pw * 0.04, yMain + 20);
        g.quadraticCurveTo(pw * 0.14, yMain + 64, pw * 0.26, yMain + 20);
        g.stroke();

        return { canvas: c, dripAnchors };
    }

    function buildMistTile(w, h) {
        const c = makeCanvas(w, h);
        const g = c.getContext("2d");
        const rand = mulberry32(55109);
        for (let i = 0; i < 24; i++) {
            const mx = (i / 24) * w + (rand() - 0.5) * 40;
            const my = h * (0.48 + rand() * 0.34);
            const rx = 110 + rand() * 145;
            const ry = h * (0.28 + rand() * 0.24);
            for (const ox of [-w, 0, w]) {
                const mg = g.createRadialGradient(mx + ox, my, 8, mx + ox, my, rx);
                mg.addColorStop(0, "rgba(154, 224, 222, 0.20)");
                mg.addColorStop(0.55, "rgba(86, 178, 180, 0.08)");
                mg.addColorStop(1, "rgba(18, 42, 48, 0)");
                g.save();
                g.translate(mx + ox, my);
                g.scale(1, ry / rx);
                g.fillStyle = mg;
                g.beginPath();
                g.arc(0, 0, rx, 0, Math.PI * 2);
                g.fill();
                g.restore();
            }
        }
        return c;
    }

    function ensureBackdrop(w, h) {
        const bw = Math.max(640, Math.round(w));
        const bh = Math.max(400, Math.round(h));
        if (bgCache.layer1 && Math.abs(bgCache.h - bh) < 40) return;

        bgCache.w = bw;
        bgCache.h = bh;
        bgCache.layer1 = buildLayer1Cavern(bgCache.period1, bh);
        bgCache.layer2 = buildLayer2Tanks(bgCache.period2, bh);
        const pipesBuilt = buildLayer3Pipes(bgCache.period3, bh);
        bgCache.layer3Pipes = pipesBuilt.canvas;
        bgCache.dripAnchors = pipesBuilt.dripAnchors;
        bgCache.paddleWheel = buildPaddleWheelSprite(Math.max(150, Math.min(240, bh * 0.26)));
        bgCache.mistTile = buildMistTile(1024, Math.max(180, Math.round(bh * 0.34)));

        const rand = mulberry32(88421);
        bgCache.particles = [];
        for (let i = 0; i < 64; i++) {
            bgCache.particles.push({
                x: rand(),
                y: rand(),
                r: 0.9 + rand() * 2.1,
                speedY: 0.008 + rand() * 0.018,
                speedX: (rand() - 0.5) * 0.008,
                phase: rand() * Math.PI * 2,
                bright: rand() > 0.45,
            });
        }
    }

    function renderBackdrop(g, w, h, cam, animTime) {
        ensureBackdrop(w, h);
        const t = animTime || 0;
        const cx = cam && Number.isFinite(cam.x) ? cam.x : 0;
        const cy = cam && Number.isFinite(cam.y) ? cam.y : 0;

        g.save();
        try {
            g.globalAlpha = 1.0;
            g.globalCompositeOperation = "source-over";

            // Layer 1 (0.05x parallax): Deep subterranean concrete & cavern walls
            const p1 = bgCache.period1;
            const x1 = -wrapMod(cx * 0.05, p1);
            const y1 = Math.max(-h * 0.06, Math.min(h * 0.06, -cy * 0.012));
            g.fillStyle = PAL.bgDeep;
            g.fillRect(0, 0, w, h);
            for (let xx = x1; xx < w; xx += p1) {
                g.drawImage(bgCache.layer1, xx, y1, p1, h);
            }

            // Layer 2 (0.12x parallax): Giant backlit frosted-glass vertical chemical tanks
            const p2 = bgCache.period2;
            const x2 = -wrapMod(cx * 0.12, p2);
            const y2 = Math.max(-h * 0.08, Math.min(h * 0.08, -cy * 0.025));
            for (let xx = x2; xx < w; xx += p2) {
                g.drawImage(bgCache.layer2, xx, y2, p2, h);
            }

            // Soft mid-layer mist behind the paddle wheel so the tanks feel recessed
            const mistW = bgCache.mistTile.width;
            const mistH = bgCache.mistTile.height;
            const mxBack = -wrapMod(cx * 0.15 + t * 14, mistW);
            g.globalAlpha = 0.62;
            for (let xx = mxBack; xx < w; xx += mistW) {
                g.drawImage(bgCache.mistTile, xx, h - mistH * 1.38, mistW, mistH);
            }
            g.globalAlpha = 1.0;

            // Layer 3 (0.20x parallax): Slow-rotating spoked flocculator paddle wheels + overhead flanged pipes
            const p3 = bgCache.period3;
            const x3 = -wrapMod(cx * 0.20, p3);
            const y3 = Math.max(-h * 0.07, Math.min(h * 0.07, -cy * 0.032));
            const wheel = bgCache.paddleWheel;
            const wheelY = h * 0.64 + y3;
            const wheelAngle = t * 0.14;
            const wheelOffsets = [p3 * 0.36, p3 * 0.86];
            for (let xx = x3; xx < w + wheel.width; xx += p3) {
                for (let wi = 0; wi < wheelOffsets.length; wi++) {
                    const wx = xx + wheelOffsets[wi];
                    if (wx + wheel.width * 0.5 < -20 || wx - wheel.width * 0.5 > w + 20) continue;
                    g.save();
                    g.translate(wx, wheelY);
                    g.rotate(wi % 2 === 0 ? wheelAngle : -wheelAngle * 0.82);
                    g.globalAlpha = 0.88;
                    g.drawImage(wheel, -wheel.width * 0.5, -wheel.height * 0.5);
                    g.restore();
                }
            }

            // Overhead flanged pipes & valves (0.20x parallax)
            for (let xx = x3; xx < w; xx += p3) {
                g.drawImage(bgCache.layer3Pipes, xx, y3 * 0.45, p3, h);
                // Live slowly falling bio-teal droplets from valve mouths
                for (let di = 0; di < bgCache.dripAnchors.length; di++) {
                    const da = bgCache.dripAnchors[di];
                    const dx = xx + da.x;
                    if (dx < -10 || dx > w + 10) continue;
                    const cycle = (t * 0.42 + da.phase) % 1;
                    if (cycle < 0.78) {
                        const fall = cycle / 0.78;
                        const dy = da.y + y3 * 0.45 + fall * fall * 240;
                        const alpha = (1 - fall * 0.85) * 0.85;
                        g.fillStyle = `rgba(140, 240, 232, ${alpha.toFixed(3)})`;
                        g.beginPath();
                        g.ellipse(dx, dy, 2.2, 4.4, 0, 0, Math.PI * 2);
                        g.fill();
                    }
                }
            }

            // Layer 4 (Animated Overlay): Diagonal volumetric light shafts, drifting low-lying mist & floating micro-particles
            g.save();
            g.globalCompositeOperation = "screen";
            const shaftDefs = [
                { u: 0.22, wTop: 95, wBot: 260, lean: 140, alpha: 0.11 },
                { u: 0.41, wTop: 120, wBot: 310, lean: 165, alpha: 0.13 },
                { u: 0.64, wTop: 80, wBot: 230, lean: 125, alpha: 0.09 },
                { u: 0.83, wTop: 110, wBot: 280, lean: 150, alpha: 0.10 },
            ];
            for (let si = 0; si < shaftDefs.length; si++) {
                const sd = shaftDefs[si];
                const sx = wrapMod(sd.u * (w + 420) - cx * 0.08, w + 420) - 210;
                const pulse = 0.82 + 0.18 * Math.sin(t * 0.55 + si * 1.9);
                const sg = g.createLinearGradient(sx, 0, sx + sd.lean, h * 0.92);
                sg.addColorStop(0, `rgba(184, 242, 230, ${(sd.alpha * pulse).toFixed(3)})`);
                sg.addColorStop(0.5, `rgba(100, 223, 223, ${(sd.alpha * 0.55 * pulse).toFixed(3)})`);
                sg.addColorStop(1, "rgba(100, 223, 223, 0)");
                g.fillStyle = sg;
                g.beginPath();
                g.moveTo(sx - sd.wTop * 0.5, -10);
                g.lineTo(sx + sd.wTop * 0.5, -10);
                g.lineTo(sx + sd.lean + sd.wBot * 0.5, h);
                g.lineTo(sx + sd.lean - sd.wBot * 0.5, h);
                g.closePath();
                g.fill();
            }
            g.restore();

            // Drifting foreground low-lying mist band
            const mxFront = -wrapMod(cx * 0.24 - t * 22, mistW);
            g.globalAlpha = 0.78;
            for (let xx = mxFront; xx < w; xx += mistW) {
                g.drawImage(bgCache.mistTile, xx, h - mistH * 0.92, mistW, mistH);
            }
            g.globalAlpha = 1.0;

            // Gently floating luminous micro-particles / spores
            if (bgCache.particles) {
                for (let i = 0; i < bgCache.particles.length; i++) {
                    const pt = bgCache.particles[i];
                    const px = wrapMod((pt.x + t * pt.speedX - cx * 0.00018) * w, w);
                    const py = wrapMod((pt.y - t * pt.speedY - cy * 0.00008) * h, h);
                    const tw = 0.45 + 0.55 * Math.sin(t * 1.8 + pt.phase);
                    g.fillStyle = pt.bright
                        ? `rgba(198, 252, 246, ${(tw * 0.62).toFixed(3)})`
                        : `rgba(100, 223, 223, ${(tw * 0.40).toFixed(3)})`;
                    g.beginPath();
                    g.arc(px, py, pt.r, 0, Math.PI * 2);
                    g.fill();
                }
            }
        } finally {
            g.restore();
            g.globalAlpha = 1.0;
            g.globalCompositeOperation = "source-over";
        }
    }

    // ---------- Procedural Terrain Tile Atlas (Pitted Concrete & Hex Grating) ----------
    let concreteTile = null;
    let hexGrateTile = null;
    let blockTiles = null;

    function buildConcreteTile() {
        const S = 256;
        const c = makeCanvas(S, S);
        const g = c.getContext("2d");
        const rand = mulberry32(44112);

        g.fillStyle = PAL.concreteBase;
        g.fillRect(0, 0, S, S);

        // Mottled weathered concrete mineral blotches (seamless wrap)
        for (let i = 0; i < 65; i++) {
            const x = rand() * S;
            const y = rand() * S;
            const r = 14 + rand() * 34;
            const light = rand() > 0.48;
            const col = light ? "rgba(68, 82, 88, 0.16)" : "rgba(10, 15, 18, 0.22)";
            for (const ox of [-S, 0, S]) {
                for (const oy of [-S, 0, S]) {
                    if (x + ox + r < 0 || x + ox - r > S || y + oy + r < 0 || y + oy - r > S) continue;
                    g.fillStyle = col;
                    g.beginPath();
                    g.arc(x + ox, y + oy, r, 0, Math.PI * 2);
                    g.fill();
                }
            }
        }

        // Subtle damp bio-teal concrete staining patches
        for (let i = 0; i < 16; i++) {
            const x = rand() * S;
            const y = rand() * S;
            const r = 18 + rand() * 32;
            const sg = g.createRadialGradient(x, y, 2, x, y, r);
            sg.addColorStop(0, "rgba(44, 94, 84, 0.13)");
            sg.addColorStop(1, "rgba(44, 94, 84, 0)");
            g.fillStyle = sg;
            g.beginPath();
            g.arc(x, y, r, 0, Math.PI * 2);
            g.fill();
        }

        // Fine aggregate speckle
        for (let i = 0; i < 1400; i++) {
            const x = rand() * S;
            const y = rand() * S;
            const sz = rand() < 0.78 ? 1.1 : 1.9;
            g.fillStyle = rand() < 0.56 ? "rgba(9, 13, 16, 0.42)" : "rgba(92, 108, 114, 0.24)";
            g.fillRect(x, y, sz, sz);
        }

        // Hand-inked dark concrete pits / air pockets (with tiny lower rim catchlight)
        for (let i = 0; i < 120; i++) {
            const x = rand() * S;
            const y = rand() * S;
            const rx = 1.2 + rand() * 3.8;
            const ry = 0.9 + rand() * 2.8;
            const rot = rand() * Math.PI;
            g.save();
            g.translate(x, y);
            g.rotate(rot);
            // Tiny catchlight lip
            g.fillStyle = "rgba(90, 108, 114, 0.32)";
            g.beginPath();
            g.ellipse(0.6, 0.8, rx, ry, 0, 0, Math.PI * 2);
            g.fill();
            // Dark pit core
            g.fillStyle = PAL.concretePit;
            g.beginPath();
            g.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
            g.fill();
            g.restore();
        }

        // Crisp hairline weathering cracks
        g.strokeStyle = "rgba(8, 12, 15, 0.68)";
        g.lineCap = "round";
        for (let i = 0; i < 14; i++) {
            let x = rand() * S;
            let y = rand() * S;
            g.lineWidth = 0.8 + rand() * 0.9;
            g.beginPath();
            g.moveTo(x, y);
            const segs = 3 + ((rand() * 4) | 0);
            for (let s = 0; s < segs; s++) {
                x += (rand() - 0.5) * 26;
                y += (rand() - 0.35) * 22;
                g.lineTo(x, y);
            }
            g.stroke();
        }

        return c;
    }

    function buildHexGrateTile() {
        const hexR = 13;
        const dx = hexR * 1.5;
        const dy = hexR * Math.sqrt(3);
        const cols = 10;
        const rows = 8;
        const W = Math.round(cols * dx);
        const H = Math.round(rows * dy);
        const c = makeCanvas(W, H);
        const g = c.getContext("2d");

        g.fillStyle = PAL.grateBg;
        g.fillRect(0, 0, W, H);

        for (let col = -1; col <= cols + 1; col++) {
            for (let row = -1; row <= rows + 1; row++) {
                const cx = col * dx;
                const cy = row * dy + (col & 1 ? dy * 0.5 : 0);
                const r = hexR - 2.3;

                g.beginPath();
                for (let k = 0; k < 6; k++) {
                    const a = (k * Math.PI) / 3;
                    const px = cx + Math.cos(a) * r;
                    const py = cy + Math.sin(a) * r;
                    if (k === 0) g.moveTo(px, py);
                    else g.lineTo(px, py);
                }
                g.closePath();

                g.fillStyle = PAL.grateHole;
                g.fill();
                g.strokeStyle = PAL.grateRim;
                g.lineWidth = 1.4;
                g.stroke();

                // Inner subtle depth bevel
                g.beginPath();
                for (let k = 0; k < 3; k++) {
                    const a = (k * Math.PI) / 3 + Math.PI;
                    const px = cx + Math.cos(a) * (r - 0.8);
                    const py = cy + Math.sin(a) * (r - 0.8);
                    if (k === 0) g.moveTo(px, py);
                    else g.lineTo(px, py);
                }
                g.strokeStyle = "rgba(100, 223, 223, 0.14)";
                g.lineWidth = 0.9;
                g.stroke();
            }
        }
        return c;
    }

    function ensureTiles() {
        if (!concreteTile) concreteTile = buildConcreteTile();
        if (!hexGrateTile) hexGrateTile = buildHexGrateTile();
    }

    function getBlockTileCanvases() {
        if (blockTiles) return blockTiles;
        ensureTiles();
        const mkBlock = (isGrate) => {
            const S = 128;
            const c = makeCanvas(S, S);
            const g = c.getContext("2d");
            g.drawImage(isGrate ? hexGrateTile : concreteTile, 0, 0, S, S);
            g.strokeStyle = PAL.ink;
            g.lineWidth = 4;
            g.strokeRect(2, 2, S - 4, S - 4);
            g.strokeStyle = isGrate ? "rgba(100, 223, 223, 0.25)" : "rgba(110, 130, 136, 0.28)";
            g.lineWidth = 1.6;
            g.strokeRect(5, 5, S - 10, S - 10);
            return c;
        };
        blockTiles = [mkBlock(false), mkBlock(true), mkBlock(false)];
        return blockTiles;
    }

    // ---------- Self-Contained 4-Block Interior Depth Fog ----------
    const fogCache = {
        sig: "",
        canvas: null,
        minX: 0,
        minY: 0,
        width: 0,
        height: 0,
        cell: 56, // 1 block unit (~56px => 4 blocks ~224px into pitch-black #070b0d)
    };

    function mapSignature(mapList) {
        let s = `${mapList.length}|`;
        const step = Math.max(1, Math.floor(mapList.length / 24));
        for (let i = 0; i < mapList.length; i += step) {
            const b = mapList[i];
            if (!b || !b.bounds) continue;
            s += `${Math.round(b.bounds.min.x)},${Math.round(b.bounds.min.y)},${Math.round(b.bounds.max.x)},${Math.round(b.bounds.max.y)};`;
        }
        return s;
    }

    function ensureDepthFog(mapList, sig) {
        if (fogCache.canvas && fogCache.sig === sig) return;
        fogCache.sig = sig;
        if (!mapList || !mapList.length) {
            fogCache.canvas = null;
            return;
        }
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (let i = 0; i < mapList.length; i++) {
            const b = mapList[i].bounds;
            if (!b) continue;
            if (b.min.x < minX) minX = b.min.x;
            if (b.min.y < minY) minY = b.min.y;
            if (b.max.x > maxX) maxX = b.max.x;
            if (b.max.y > maxY) maxY = b.max.y;
        }
        if (!Number.isFinite(minX)) return;

        const CELL = fogCache.cell;
        const pad = CELL * 2;
        minX = Math.floor((minX - pad) / CELL) * CELL;
        minY = Math.floor((minY - pad) / CELL) * CELL;
        maxX = Math.ceil((maxX + pad) / CELL) * CELL;
        maxY = Math.ceil((maxY + pad) / CELL) * CELL;

        const cols = Math.max(4, Math.min(260, Math.ceil((maxX - minX) / CELL)));
        const rows = Math.max(4, Math.min(200, Math.ceil((maxY - minY) / CELL)));
        const stepX = (maxX - minX) / cols;
        const stepY = (maxY - minY) / rows;

        const total = cols * rows;
        const solid = new Uint8Array(total);
        const dist = new Uint8Array(total);
        dist.fill(255);

        const queue = new Int32Array(total);
        let qHead = 0, qTail = 0;

        const samplePt = { x: 0, y: 0 };
        for (let r = 0; r < rows; r++) {
            samplePt.y = minY + (r + 0.5) * stepY;
            const rowOff = r * cols;
            for (let c = 0; c < cols; c++) {
                samplePt.x = minX + (c + 0.5) * stepX;
                const hit = Matter.Query.point(mapList, samplePt).length > 0;
                const idx = rowOff + c;
                if (hit) {
                    solid[idx] = 1;
                } else {
                    dist[idx] = 0;
                    queue[qTail++] = idx;
                }
            }
        }

        // Multi-source BFS up to depth 5 for crisp 4-block falloff
        const dirs = [-1, 1, -cols, cols];
        while (qHead < qTail) {
            const idx = queue[qHead++];
            const nd = dist[idx] + 1;
            if (nd > 5) continue;
            const c = idx % cols;
            const r = (idx / cols) | 0;
            for (let d = 0; d < 4; d++) {
                const ni = idx + dirs[d];
                if (d === 0 && c === 0) continue;
                if (d === 1 && c === cols - 1) continue;
                if (d === 2 && r === 0) continue;
                if (d === 3 && r === rows - 1) continue;
                if (nd < dist[ni]) {
                    dist[ni] = nd;
                    queue[qTail++] = ni;
                }
            }
        }

        // 4-block Terraria falloff table: surface (1) = 0%, 2 = 28%, 3 = 55%, 4 = 80%, 5+ = 96% #070b0d
        const alphaByDepth = [0, 0, 71, 140, 204, 245];
        const fc = makeCanvas(cols, rows);
        const fg = fc.getContext("2d");
        const img = fg.createImageData(cols, rows);
        const data = img.data;
        for (let i = 0; i < total; i++) {
            if (!solid[i]) continue;
            const d = Math.min(5, dist[i]);
            const a = alphaByDepth[d];
            const o = i * 4;
            data[o] = 7;     // #07
            data[o + 1] = 11; // #0b
            data[o + 2] = 13; // #0d
            data[o + 3] = a;
        }
        fg.putImageData(img, 0, 0);

        fogCache.canvas = fc;
        fogCache.minX = minX;
        fogCache.minY = minY;
        fogCache.width = maxX - minX;
        fogCache.height = maxY - minY;
    }

    // ---------- Offscreen Chunked Terrain Cache ----------
    const terrainCache = {
        sig: "",
        chunkSize: 960,
        pad: 64,
        chunks: null,
    };

    function invalidateTerrain() {
        terrainCache.sig = "";
        terrainCache.chunks = null;
        fogCache.sig = "";
        fogCache.canvas = null;
    }

    function isPointInOtherBody(mapList, ownerBody, x, y) {
        const hits = Matter.Query.point(mapList, { x, y });
        for (let i = 0; i < hits.length; i++) {
            const h = hits[i];
            if (h !== ownerBody && h.parent !== ownerBody) return true;
        }
        return false;
    }

    function getPolygonParts(body) {
        if (body.parts && body.parts.length > 1) return body.parts.slice(1);
        return [body];
    }

    function signedArea(verts) {
        let a = 0;
        for (let i = 0; i < verts.length; i++) {
            const v0 = verts[i];
            const v1 = verts[(i + 1) % verts.length];
            a += v0.x * v1.y - v1.x * v0.y;
        }
        return a * 0.5;
    }

    function buildTerrainChunks(mapList) {
        const CS = terrainCache.chunkSize;
        const pad = terrainCache.pad;
        const chunks = new Map();

        function getOrCreate(cx, cy) {
            const key = `${cx},${cy}`;
            let ch = chunks.get(key);
            if (!ch) {
                ch = {
                    cx, cy,
                    minX: cx * CS,
                    minY: cy * CS,
                    maxX: (cx + 1) * CS,
                    maxY: (cy + 1) * CS,
                    bodies: [],
                    topSpans: [],      // merged exposed exterior top/sloped runs
                    botSpans: [],      // merged exposed exterior underside runs
                    sideSegs: [],      // exposed exterior vertical/steep side segments
                    gratePanels: [],   // recessed hex-mesh grating boxes inside thick lower bodies
                    mapPath: null,
                    exposedOutlinePath: null,
                    canvas: null,
                    bakedDetail: null,
                };
                chunks.set(key, ch);
            }
            return ch;
        }

        // 1. Register bodies into overlapping chunks
        for (let bi = 0; bi < mapList.length; bi++) {
            const body = mapList[bi];
            if (!body || !body.bounds || !body.vertices || body.vertices.length < 3) continue;
            const b = body.bounds;
            const c0x = Math.floor((b.min.x - pad) / CS);
            const c1x = Math.floor((b.max.x + pad) / CS);
            const c0y = Math.floor((b.min.y - pad) / CS);
            const c1y = Math.floor((b.max.y + pad) / CS);
            for (let cx = c0x; cx <= c1x; cx++) {
                for (let cy = c0y; cy <= c1y; cy++) {
                    getOrCreate(cx, cy).bodies.push(body);
                }
            }
        }

        // 2. For each body edge, filter out shared interior seams using Matter.Query.point (6px & 2px outward)
        const allTopSpans = [];
        const allBotSpans = [];
        const allSideSegs = [];
        const allGratePanels = [];

        for (let bi = 0; bi < mapList.length; bi++) {
            const body = mapList[bi];
            if (!body || !body.vertices || body.vertices.length < 3) continue;
            const bw = body.bounds.max.x - body.bounds.min.x;
            const bh = body.bounds.max.y - body.bounds.min.y;

            // Add recessed dark steel hex-mesh grating panels inside large wide lower blocks
            if (bw >= 320 && bh >= 160 && body.bounds.min.y >= 1100) {
                const panelW = Math.min(480, bw - 88);
                const panelH = Math.min(260, bh - 76);
                if (panelW >= 180 && panelH >= 90) {
                    const count = Math.min(3, Math.floor((bw - 60) / 560) + 1);
                    for (let pi = 0; pi < count; pi++) {
                        if (hash2(bi, pi, 709) < 0.35 && count === 1) continue;
                        const px = body.bounds.min.x + 44 + pi * ((bw - 88) / count);
                        const pw = Math.min(panelW, (bw - 88) / count - 28);
                        if (pw < 150) continue;
                        const py = body.bounds.min.y + 42;
                        allGratePanels.push({ x: px, y: py, w: pw, h: panelH });
                    }
                }
            }

            const parts = getPolygonParts(body);
            for (let pi = 0; pi < parts.length; pi++) {
                const verts = parts[pi].vertices;
                if (!verts || verts.length < 3) continue;
                // In canvas Y-down coords, positive signedArea is clockwise; outward normal is (dy, -dx)/len
                const cw = signedArea(verts) >= 0;
                for (let ei = 0; ei < verts.length; ei++) {
                    const v0 = verts[ei];
                    const v1 = verts[(ei + 1) % verts.length];
                    const dx = v1.x - v0.x;
                    const dy = v1.y - v0.y;
                    const len = Math.hypot(dx, dy);
                    if (len < 4) continue;
                    const nx = cw ? dy / len : -dy / len;
                    const ny = cw ? -dx / len : dx / len;

                    const steps = Math.max(1, Math.ceil(len / 24));
                    let runStart = -1;

                    const flushRun = (sIdx, eIdx) => {
                        const t0 = sIdx / steps;
                        const t1 = eIdx / steps;
                        const ax = v0.x + dx * t0;
                        const ay = v0.y + dy * t0;
                        const bx = v0.x + dx * t1;
                        const by = v0.y + dy * t1;
                        const spanLen = Math.hypot(bx - ax, by - ay);
                        if (spanLen < 4) return;
                        const seg = { x0: ax, y0: ay, x1: bx, y1: by, nx, ny, len: spanLen, seed: bi * 131 + ei * 17 + sIdx };
                        if (ny < -0.22) {
                            allTopSpans.push(seg);
                        } else if (ny > 0.48) {
                            allBotSpans.push(seg);
                        } else {
                            allSideSegs.push(seg);
                        }
                    };

                    for (let s = 0; s < steps; s++) {
                        const tm = (s + 0.5) / steps;
                        const mx = v0.x + dx * tm;
                        const my = v0.y + dy * tm;
                        // Sample 6px and 2px along outward normal using Matter.Query.point
                        const occluded =
                            isPointInOtherBody(mapList, body, mx + nx * 6.0, my + ny * 6.0) ||
                            isPointInOtherBody(mapList, body, mx + nx * 2.0, my + ny * 2.0);
                        if (!occluded) {
                            if (runStart < 0) runStart = s;
                        } else if (runStart >= 0) {
                            flushRun(runStart, s);
                            runStart = -1;
                        }
                    }
                    if (runStart >= 0) flushRun(runStart, steps);
                }
            }
        }

        // 3. Distribute exterior spans & grate panels into overlapping chunks
        const distributeSeg = (arr, field) => {
            for (let i = 0; i < arr.length; i++) {
                const s = arr[i];
                const minX = Math.min(s.x0, s.x1) - pad;
                const maxX = Math.max(s.x0, s.x1) + pad;
                const minY = Math.min(s.y0, s.y1) - pad;
                const maxY = Math.max(s.y0, s.y1) + pad;
                const c0x = Math.floor(minX / CS);
                const c1x = Math.floor(maxX / CS);
                const c0y = Math.floor(minY / CS);
                const c1y = Math.floor(maxY / CS);
                for (let cx = c0x; cx <= c1x; cx++) {
                    for (let cy = c0y; cy <= c1y; cy++) {
                        const ch = chunks.get(`${cx},${cy}`);
                        if (ch) ch[field].push(s);
                    }
                }
            }
        };
        distributeSeg(allTopSpans, "topSpans");
        distributeSeg(allBotSpans, "botSpans");
        distributeSeg(allSideSegs, "sideSegs");

        for (let i = 0; i < allGratePanels.length; i++) {
            const p = allGratePanels[i];
            const c0x = Math.floor((p.x - 16) / CS);
            const c1x = Math.floor((p.x + p.w + 16) / CS);
            const c0y = Math.floor((p.y - 16) / CS);
            const c1y = Math.floor((p.y + p.h + 16) / CS);
            for (let cx = c0x; cx <= c1x; cx++) {
                for (let cy = c0y; cy <= c1y; cy++) {
                    const ch = chunks.get(`${cx},${cy}`);
                    if (ch) ch.gratePanels.push(p);
                }
            }
        }

        // 4. Build chunk Path2Ds
        chunks.forEach((ch) => {
            const mp = new Path2D();
            for (let i = 0; i < ch.bodies.length; i++) {
                const v = ch.bodies[i].vertices;
                mp.moveTo(v[0].x, v[0].y);
                for (let k = 1; k < v.length; k++) mp.lineTo(v[k].x, v[k].y);
                mp.closePath();
            }
            ch.mapPath = mp;

            const ep = new Path2D();
            const addArr = (a) => {
                for (let i = 0; i < a.length; i++) {
                    ep.moveTo(a[i].x0, a[i].y0);
                    ep.lineTo(a[i].x1, a[i].y1);
                }
            };
            addArr(ch.sideSegs);
            addArr(ch.botSpans);
            ch.exposedOutlinePath = ep;
        });

        terrainCache.chunks = chunks;
    }

    // Draw thick scalloped dripping bio-teal chemical crust along a true exterior top/sloped span
    function drawBioTealCrustSpan(g, span) {
        const dx = span.x1 - span.x0;
        const dy = span.y1 - span.y0;
        const len = span.len;
        if (len < 6) return;

        // Ensure left-to-right traversal for consistent overhang & drip shading
        const flip = dx < 0;
        const x0 = flip ? span.x1 : span.x0;
        const y0 = flip ? span.y1 : span.y0;
        const x1 = flip ? span.x0 : span.x1;
        const y1 = flip ? span.y0 : span.y1;
        const tx = (x1 - x0) / len;
        const ty = (y1 - y0) / len;
        const nx = span.nx;
        const ny = span.ny;

        const step = 12;
        const nPts = Math.max(2, Math.ceil(len / step));
        const topPts = [];
        const botPts = [];

        for (let i = 0; i <= nPts; i++) {
            const u = i / nPts;
            const d = u * len;
            const bx = x0 + tx * d;
            const by = y0 + ty * d;

            // Slight organic crown mound above surface edge (1.5 -> 5.5px)
            const edgeFade = Math.min(1, d / 16, (len - d) / 16);
            const mound = (2.2 + 3.0 * Math.sin(bx * 0.055 + by * 0.02) + 1.8 * valueNoise(bx * 0.03, by * 0.03, 901)) * (0.45 + 0.55 * edgeFade);
            topPts.push({ x: bx + nx * mound, y: by + ny * mound });

            // Thick scalloped coagulated overhang + viscous hanging teardrop drips
            const wave1 = Math.sin(bx * 0.048 + 1.1) * 5.2;
            const wave2 = Math.cos(bx * 0.115 + 0.4) * 2.8;
            let drop = 13.5 + wave1 + wave2;

            // Deterministic hanging viscous drips (matching reference 1 & 2)
            const cell = Math.floor(bx / 78);
            const cellFrac = (bx - cell * 78) / 78;
            const dripRoll = hash2(cell, Math.floor(by / 60), 613);
            if (dripRoll > 0.34) {
                const center = 0.25 + hash2(cell, 3, 613) * 0.5;
                const dist = Math.abs(cellFrac - center);
                const width = 0.08 + hash2(cell, 9, 613) * 0.06;
                if (dist < width && d > 10 && len - d > 10) {
                    const k = Math.cos((dist / width) * Math.PI * 0.5);
                    const dripLen = 14 + dripRoll * 30;
                    drop += k * k * dripLen;
                }
            }
            // Extra rounded corner drip right at platform ledge ends
            if ((i === 0 || i === nPts) && len > 42) {
                drop += 14 * hash2(Math.round(bx / 12), Math.round(by / 12), 817);
            }

            // Drips hang downward vertically + slightly inward along surface normal
            botPts.push({
                x: bx - nx * (drop * 0.18),
                y: by + drop * 0.96,
            });
        }

        // Build closed crust silhouette Path2D
        const crustPath = new Path2D();
        crustPath.moveTo(topPts[0].x, topPts[0].y);
        for (let i = 1; i < topPts.length; i++) {
            crustPath.lineTo(topPts[i].x, topPts[i].y);
        }
        for (let i = botPts.length - 1; i >= 0; i--) {
            crustPath.lineTo(botPts[i].x, botPts[i].y);
        }
        crustPath.closePath();

        // 1. Soft drop shadow underneath the overhanging crust on the concrete wall
        g.save();
        g.translate(0, 5.5);
        g.fillStyle = "rgba(5, 9, 12, 0.52)";
        g.fill(crustPath);
        g.restore();

        // 2. Main coagulated bio-teal chemical crust gradient (#2c5e54 -> #1c4039)
        const midX = (x0 + x1) * 0.5;
        const midY = (y0 + y1) * 0.5;
        const cg = g.createLinearGradient(midX, midY - 6, midX, midY + 34);
        cg.addColorStop(0, PAL.crustRim);
        cg.addColorStop(0.22, PAL.crustLight);
        cg.addColorStop(0.58, PAL.crustMid);
        cg.addColorStop(1, PAL.crustDark);
        g.fillStyle = cg;
        g.fill(crustPath);

        // 3. Hand-inked crisp dark outline (#0a0f12)
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.6;
        g.lineJoin = "round";
        g.lineCap = "round";
        g.stroke(crustPath);

        // 4. Bright cyan-teal sunlit rim (#64dfdf) + specular crest (#b8f2e6) along top edge
        g.beginPath();
        g.moveTo(topPts[0].x, topPts[0].y + 2.0);
        for (let i = 1; i < topPts.length; i++) {
            g.lineTo(topPts[i].x, topPts[i].y + 2.0);
        }
        g.strokeStyle = PAL.crustRim;
        g.lineWidth = 3.2;
        g.stroke();

        g.beginPath();
        g.moveTo(topPts[0].x, topPts[0].y + 1.0);
        for (let i = 1; i < topPts.length; i++) {
            g.lineTo(topPts[i].x, topPts[i].y + 1.0);
        }
        g.strokeStyle = PAL.crustSpec;
        g.lineWidth = 1.35;
        g.stroke();

        // 5. Tiny detached glossy droplet beads under the longest drips
        for (let i = 2; i < botPts.length - 2; i += 3) {
            const dropDepth = botPts[i].y - (y0 + ty * ((i / nPts) * len));
            if (dropDepth > 33 && botPts[i].y >= botPts[i - 1].y && botPts[i].y >= botPts[i + 1].y) {
                g.fillStyle = PAL.crustRim;
                g.strokeStyle = PAL.ink;
                g.lineWidth = 1.4;
                g.beginPath();
                g.ellipse(botPts[i].x, botPts[i].y + 8, 2.6, 3.8, 0, 0, Math.PI * 2);
                g.fill();
                g.stroke();
            }
        }
    }

    // Draw riveted steel I-beams, X-braced support trusses, hanging pipes & ceiling drips on exposed undersides
    function drawUndersideHardware(g, span) {
        const len = span.len;
        if (len < 48 || Math.abs(span.ny) < 0.88) return; // mostly flat undersides
        const x0 = Math.min(span.x0, span.x1);
        const x1 = Math.max(span.x0, span.x1);
        const y = (span.y0 + span.y1) * 0.5;

        // Skip very bottom world boundary floor slab
        if (y > 3200) return;

        // 1. Small hanging bio-teal slime drips clinging to concrete overhangs
        const dripSpacing = 145;
        const firstDrip = Math.ceil((x0 + 28) / dripSpacing) * dripSpacing;
        for (let dx = firstDrip; dx < x1 - 28; dx += dripSpacing) {
            const roll = hash2(Math.round(dx / 20), Math.round(y / 20), 521);
            if (roll > 0.36) {
                const dw = 14 + roll * 16;
                const dl = 14 + roll * 22;
                drawSlimeIcicle(g, dx, y, dw, dl);
            }
        }

        // 2. Riveted steel I-beam flange & X-braced support truss on long elevated undersides
        if (len < 160) return;
        const inset = 18;
        const bx = x0 + inset;
        const bw = len - inset * 2;
        const beamH = 10;

        g.save();
        // Top riveted I-beam bar
        g.fillStyle = "#222b30";
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.0;
        g.fillRect(bx, y, bw, beamH);
        g.strokeRect(bx, y, bw, beamH);

        // Rivets along I-beam
        g.fillStyle = "#4b5c63";
        for (let rx = bx + 12; rx < bx + bw - 8; rx += 26) {
            g.beginPath();
            g.arc(rx, y + beamH * 0.5, 1.5, 0, Math.PI * 2);
            g.fill();
        }

        // X-braced steel truss bay on selected elevated spans (not every ceiling to keep composition clean)
        const trussRoll = hash2(Math.round(x0 / 80), Math.round(y / 80), 991);
        if (len >= 220 && trussRoll > 0.42) {
            const trussH = 26;
            const ty = y + beamH;
            const step = 36;

            g.beginPath();
            for (let tx = bx; tx < bx + bw - 6; tx += step) {
                const nx = Math.min(bx + bw, tx + step);
                g.moveTo(tx, ty);
                g.lineTo(tx, ty + trussH);
                g.moveTo(tx, ty);
                g.lineTo(nx, ty + trussH);
                g.moveTo(nx, ty);
                g.lineTo(tx, ty + trussH);
            }
            g.lineWidth = 3.6;
            g.strokeStyle = PAL.ink;
            g.stroke();
            g.lineWidth = 1.6;
            g.strokeStyle = "#36444b";
            g.stroke();

            // Bottom chord rail
            g.fillStyle = "#1c2428";
            g.strokeStyle = PAL.ink;
            g.lineWidth = 1.8;
            g.fillRect(bx, ty + trussH - 3, bw, 6);
            g.strokeRect(bx, ty + trussH - 3, bw, 6);

            // Occasional hanging flanged pipe underneath truss
            if (len >= 340 && trussRoll > 0.62) {
                const py = ty + trussH + 10;
                drawFlangedPipeSegment(g, bx + 24, py, bx + bw - 24, py, 6, true);
                drawPipeFlange(g, bx + bw * 0.35, py, 6, true);
                drawPipeFlange(g, bx + bw * 0.68, py, 6, true);
            }
        }
        g.restore();
    }

    function bakeChunkCanvas(ch, mapList, showDetail) {
        ensureTiles();
        const CS = terrainCache.chunkSize;
        const pad = terrainCache.pad;
        const full = CS + pad * 2;
        const c = makeCanvas(full, full);
        const g = c.getContext("2d");

        g.save();
        g.translate(-(ch.minX - pad), -(ch.minY - pad));

        // 1. Underside hardware drawn BEHIND main solid body edge
        if (showDetail) {
            for (let i = 0; i < ch.botSpans.length; i++) {
                drawUndersideHardware(g, ch.botSpans[i]);
            }
        }

        // 2. Unified Interior Concrete Fill (NO ctx.stroke() with dark ink on individual polygons!)
        const concPat = g.createPattern(concreteTile, "repeat");
        g.fillStyle = concPat || PAL.concreteBase;
        // Seal ~0.5px AA hairline between flush touching polygons with identical aligned texture
        g.strokeStyle = concPat || PAL.concreteBase;
        g.lineWidth = 1.5;
        g.lineJoin = "miter";
        g.stroke(ch.mapPath);
        g.fill(ch.mapPath);

        if (showDetail) {
            // 3. Clipped interior details: recessed hex-mesh grating panels + 4-block depth fog + inner edge AO
            g.save();
            g.clip(ch.mapPath);

            // Recessed dark steel hex-mesh grating panels (matching reference 1)
            if (ch.gratePanels.length) {
                const gratePat = g.createPattern(hexGrateTile, "repeat");
                for (let i = 0; i < ch.gratePanels.length; i++) {
                    const p = ch.gratePanels[i];
                    g.fillStyle = gratePat || PAL.grateBg;
                    g.fillRect(p.x, p.y, p.w, p.h);

                    // Heavy bolted dark steel recessed frame
                    g.strokeStyle = PAL.ink;
                    g.lineWidth = 4.5;
                    g.strokeRect(p.x, p.y, p.w, p.h);
                    g.strokeStyle = "#3a474d";
                    g.lineWidth = 2.0;
                    g.strokeRect(p.x + 3.5, p.y + 3.5, p.w - 7, p.h - 7);
                    g.strokeStyle = "rgba(0, 0, 0, 0.55)";
                    g.lineWidth = 8;
                    g.strokeRect(p.x + 8, p.y + 8, p.w - 16, p.h - 16);
                }
            }

            // 4-block Terraria interior depth fog (#070b0d)
            if (fogCache.canvas) {
                g.imageSmoothingEnabled = true;
                g.drawImage(fogCache.canvas, fogCache.minX, fogCache.minY, fogCache.width, fogCache.height);
            }

            // Subtle cold inner ambient occlusion near exposed side/bottom edges
            g.lineCap = "round";
            g.lineJoin = "round";
            g.strokeStyle = "rgba(6, 10, 12, 0.34)";
            g.lineWidth = 16;
            g.stroke(ch.exposedOutlinePath);
            g.strokeStyle = "rgba(95, 120, 128, 0.22)";
            g.lineWidth = 3.2;
            g.stroke(ch.exposedOutlinePath);

            g.restore();

            // 4. Crisp hand-inked outer outlines on EXPOSED side & underside edges ONLY
            g.lineCap = "round";
            g.lineJoin = "round";
            g.strokeStyle = PAL.ink;
            g.lineWidth = 3.4;
            g.stroke(ch.exposedOutlinePath);

            // 5. Thick scalloped dripping bio-teal chemical crust along all true exterior top & sloped surfaces
            for (let i = 0; i < ch.topSpans.length; i++) {
                drawBioTealCrustSpan(g, ch.topSpans[i]);
            }
        }

        g.restore();
        ch.canvas = c;
        ch.bakedDetail = showDetail;
    }

    function prebake(mapList, showDetail, vw, vh) {
        if (vw > 0 && vh > 0) ensureBackdrop(vw, vh);
        ensureTiles();
        if (!mapList || !mapList.length) return;
        const sig = mapSignature(mapList);
        ensureDepthFog(mapList, sig);
        if (!terrainCache.chunks || terrainCache.sig !== sig) {
            terrainCache.sig = sig;
            buildTerrainChunks(mapList);
        }
        // Pre-bake chunks around spawn area immediately; remaining chunks bake lazily on demand
        let baked = 0;
        terrainCache.chunks.forEach((ch) => {
            if (baked < 16 && (!ch.canvas || ch.bakedDetail !== showDetail)) {
                bakeChunkCanvas(ch, mapList, showDetail);
                baked++;
            }
        });
    }

    function drawTerrain(ctx, mapList, showDetail) {
        if (!mapList || !mapList.length) return false;
        const sig = mapSignature(mapList);
        ensureDepthFog(mapList, sig);
        if (!terrainCache.chunks || terrainCache.sig !== sig) {
            terrainCache.sig = sig;
            buildTerrainChunks(mapList);
        }

        const CS = terrainCache.chunkSize;
        const pad = terrainCache.pad;
        const rawVb = (typeof simulation !== "undefined" && simulation.draw && simulation.draw.updateViewBounds)
            ? simulation.draw.updateViewBounds(280)
            : null;
        const vMinX = rawVb && Number.isFinite(rawVb.left) ? rawVb.left : -9000;
        const vMaxX = rawVb && Number.isFinite(rawVb.right) ? rawVb.right : 10000;
        const vMinY = rawVb && Number.isFinite(rawVb.top) ? rawVb.top : -4000;
        const vMaxY = rawVb && Number.isFinite(rawVb.bottom) ? rawVb.bottom : 5000;

        const cMinX = Math.max(-24, Math.floor(vMinX / CS));
        const cMaxX = Math.min(24, Math.floor(vMaxX / CS));
        const cMinY = Math.max(-24, Math.floor(vMinY / CS));
        const cMaxY = Math.min(24, Math.floor(vMaxY / CS));

        let drewAny = false;
        ctx.save();
        try {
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
                    // Blit the exact inner CS x CS slice (padded slightly by 0.75px to prevent chunk border lines)
                    // while letting overhanging crusts/trusses near the chunk edge draw cleanly.
                    ctx.drawImage(
                        ch.canvas,
                        pad - 0.75, pad - 0.75, CS + 1.5, CS + 1.5,
                        ch.minX - 0.75, ch.minY - 0.75, CS + 1.5, CS + 1.5
                    );
                }
            }
        } finally {
            ctx.restore();
            ctx.globalAlpha = 1.0;
            ctx.globalCompositeOperation = "source-over";
        }
        return drewAny;
    }

    // ---------- Animated Chemical Vat Pool (Reference 1 Left Basin) ----------
    function drawSludgeClump(g, x, y, radius, seed, rot) {
        g.save();
        g.translate(x, y);
        g.rotate(rot);

        const lobes = 5 + ((seed * 7) % 3);
        const pts = [];
        for (let i = 0; i < lobes; i++) {
            const a = (i / lobes) * Math.PI * 2;
            const r = radius * (0.58 + hash2(i, seed, 313) * 0.55);
            pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r, lr: radius * (0.36 + hash2(seed, i, 317) * 0.25) });
        }

        // Dark ink outer silhouette
        g.fillStyle = PAL.ink;
        g.beginPath();
        for (let i = 0; i < pts.length; i++) {
            g.moveTo(pts[i].x + pts[i].lr + 2, pts[i].y);
            g.arc(pts[i].x, pts[i].y, pts[i].lr + 2, 0, Math.PI * 2);
        }
        g.fill();

        // Dark flocculated sludge body
        g.fillStyle = PAL.sludgeDark;
        g.beginPath();
        for (let i = 0; i < pts.length; i++) {
            g.moveTo(pts[i].x + pts[i].lr, pts[i].y);
            g.arc(pts[i].x, pts[i].y, pts[i].lr, 0, Math.PI * 2);
        }
        g.fill();

        // Subtle midtone & top rim catchlight
        g.fillStyle = PAL.sludgeMid;
        for (let i = 0; i < pts.length; i++) {
            g.beginPath();
            g.arc(pts[i].x - 1.2, pts[i].y - 1.6, pts[i].lr * 0.62, 0, Math.PI * 2);
            g.fill();
        }
        g.fillStyle = PAL.sludgeRim;
        g.beginPath();
        g.arc(pts[0].x - 1.5, pts[0].y - 2.2, pts[0].lr * 0.28, 0, Math.PI * 2);
        g.fill();

        g.restore();
    }

    function drawChemicalVat(ctx, x, y, width, height) {
        if (!(width > 0 && height > 0)) return false;

        const now = (typeof levelBackdrop !== "undefined" && Number.isFinite(levelBackdrop.animTime))
            ? levelBackdrop.animTime
            : performance.now() * 0.001;
        const bobOffset = 4.0 * Math.sin(now * 1.1);
        const surfY = y + bobOffset;
        const bottomY = y + height;
        if (bottomY <= surfY) return true;

        // Exact world-space viewport culling (flip-safe & zoom-safe)
        const vb = (typeof simulation !== "undefined" && simulation.draw && simulation.draw.updateViewBounds)
            ? simulation.draw.updateViewBounds(140)
            : null;
        const visL = vb && Number.isFinite(vb.left) ? Math.max(x, vb.left) : x;
        const visR = vb && Number.isFinite(vb.right) ? Math.min(x + width, vb.right) : x + width;
        const visT = vb && Number.isFinite(vb.top) ? Math.max(surfY - 26, vb.top) : surfY - 26;
        const visB = vb && Number.isFinite(vb.bottom) ? Math.min(bottomY, vb.bottom) : bottomY;
        if (visR <= visL || visB <= visT) return true;

        const hasSurface = surfY >= visT - 30 && surfY <= visB + 30;
        const step = 22;
        const waveY = (wx) => surfY + Math.sin(wx * 0.018 + now * 2.1) * 4.2 + Math.cos(wx * 0.043 - now * 1.5) * 2.1;

        ctx.save();
        try {
            // 1. Build wavy pool clip polygon
            ctx.beginPath();
            if (hasSurface) {
                ctx.moveTo(visL, waveY(visL));
                for (let wx = visL + step; wx < visR; wx += step) {
                    ctx.lineTo(wx, waveY(wx));
                }
                ctx.lineTo(visR, waveY(visR));
            } else {
                ctx.moveTo(visL, visT);
                ctx.lineTo(visR, visT);
            }
            ctx.lineTo(visR, visB);
            ctx.lineTo(visL, visB);
            ctx.closePath();

            // Rich translucent-to-deep bio-teal chemical gradient (#48cae4 -> #1b4d47)
            const gradH = Math.min(height, 760);
            const vg = ctx.createLinearGradient(0, surfY, 0, surfY + gradH);
            vg.addColorStop(0, "rgba(72, 202, 228, 0.72)");
            vg.addColorStop(0.14, "rgba(52, 184, 162, 0.68)");
            vg.addColorStop(0.45, "rgba(27, 108, 96, 0.70)");
            vg.addColorStop(0.82, "rgba(27, 77, 71, 0.78)");
            vg.addColorStop(1, "rgba(11, 38, 36, 0.84)");
            ctx.fillStyle = vg;
            ctx.fill();

            ctx.save();
            ctx.clip();

            // 2. Subtle diagonal underwater caustic light shafts near surface
            if (visT < surfY + 540) {
                ctx.globalCompositeOperation = "screen";
                const rayStep = 190;
                const rStart = Math.floor(visL / rayStep) * rayStep - rayStep;
                for (let rx = rStart; rx < visR + rayStep; rx += rayStep) {
                    const sway = Math.sin(now * 0.75 + rx * 0.01) * 22;
                    const rw = 42 + hash2(Math.round(rx / rayStep), 5, 223) * 48;
                    const rg = ctx.createLinearGradient(rx + sway, surfY, rx + sway - 70, surfY + 420);
                    rg.addColorStop(0, "rgba(184, 242, 230, 0.22)");
                    rg.addColorStop(0.6, "rgba(72, 202, 228, 0.07)");
                    rg.addColorStop(1, "rgba(27, 77, 71, 0)");
                    ctx.fillStyle = rg;
                    ctx.beginPath();
                    ctx.moveTo(rx + sway - rw * 0.5, surfY - 8);
                    ctx.lineTo(rx + sway + rw * 0.5, surfY - 8);
                    ctx.lineTo(rx + sway - 95 + rw * 0.9, surfY + 420);
                    ctx.lineTo(rx + sway - 95 - rw * 0.4, surfY + 420);
                    ctx.closePath();
                    ctx.fill();
                }
                ctx.globalCompositeOperation = "source-over";
            }

            // 3. Drifting dark flocculated sludge clumps suspended in the liquid
            const cellX = 165;
            const cellY = 165;
            const c0x = Math.floor(visL / cellX);
            const c1x = Math.floor(visR / cellX);
            const c0y = Math.floor(Math.max(surfY + 34, visT) / cellY);
            const c1y = Math.floor(visB / cellY);

            for (let gx = c0x; gx <= c1x; gx++) {
                for (let gy = c0y; gy <= c1y; gy++) {
                    const h = hash2(gx, gy, 771);
                    if (h < 0.44) continue;
                    const baseX = (gx + 0.15 + hash2(gx, gy, 772) * 0.7) * cellX;
                    const baseY = (gy + 0.15 + hash2(gx, gy, 773) * 0.7) * cellY;
                    const dx = Math.sin(now * (0.45 + h * 0.35) + gx * 1.7 + gy) * 14;
                    const dy = Math.cos(now * (0.38 + h * 0.25) + gy * 2.1) * 10;
                    const sx = baseX + dx;
                    const sy = baseY + dy;
                    if (sy < surfY + 26 || sy > visB + 20) continue;
                    const rad = 11 + (h - 0.44) * 28;
                    const rot = Math.sin(now * 0.3 + gx + gy) * 0.25 + h * 6;
                    ctx.globalAlpha = 0.84;
                    drawSludgeClump(ctx, sx, sy, rad, Math.abs(gx * 31 + gy * 17) | 0, rot);
                }
            }
            ctx.globalAlpha = 1.0;

            // 4. Slowly rising bubbles
            const bCellX = 92;
            const b0x = Math.floor(visL / bCellX);
            const b1x = Math.floor(visR / bCellX);
            const spanH = Math.max(220, Math.min(height, 680));
            for (let bx = b0x; bx <= b1x; bx++) {
                for (let k = 0; k < 2; k++) {
                    const seed = hash2(bx, k, 905);
                    if (seed < 0.22) continue;
                    const speed = 18 + seed * 32;
                    const phase = hash2(bx, k, 909);
                    const depth = spanH - wrapMod(now * speed + phase * spanH, spanH);
                    const py = surfY + 12 + depth;
                    if (py < visT - 10 || py > visB + 10) continue;
                    const px = (bx + 0.15 + hash2(bx, k, 913) * 0.7) * bCellX + Math.sin(now * 2.0 + depth * 0.04 + bx) * 6;
                    const br = 2.0 + seed * 4.8;

                    ctx.fillStyle = "rgba(184, 242, 230, 0.22)";
                    ctx.strokeStyle = "rgba(218, 255, 246, 0.72)";
                    ctx.lineWidth = 1.2;
                    ctx.beginPath();
                    ctx.arc(px, py, br, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.stroke();

                    // Tiny specular glint dot
                    ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
                    ctx.beginPath();
                    ctx.arc(px - br * 0.32, py - br * 0.32, Math.max(0.8, br * 0.26), 0, Math.PI * 2);
                    ctx.fill();
                }
            }

            ctx.restore(); // end pool clip

            // 5. Bright frothy surface meniscus line (#b8f2e6) with organic foam bubbles
            if (hasSurface) {
                // Soft glow under meniscus
                ctx.beginPath();
                ctx.moveTo(visL, waveY(visL) + 6);
                for (let wx = visL + step; wx < visR; wx += step) {
                    ctx.lineTo(wx, waveY(wx) + 6);
                }
                ctx.lineTo(visR, waveY(visR) + 6);
                ctx.strokeStyle = "rgba(184, 242, 230, 0.45)";
                ctx.lineWidth = 14;
                ctx.lineCap = "round";
                ctx.stroke();

                // Main thick frothy meniscus band
                ctx.beginPath();
                ctx.moveTo(visL, waveY(visL));
                for (let wx = visL + step; wx < visR; wx += step) {
                    ctx.lineTo(wx, waveY(wx));
                }
                ctx.lineTo(visR, waveY(visR));
                ctx.strokeStyle = PAL.foam;
                ctx.lineWidth = 7.5;
                ctx.stroke();

                // Overlapping frothy foam bubble clusters along surface
                const fStep = 28;
                const fStart = Math.floor(visL / fStep) * fStep;
                for (let fx = fStart; fx <= visR + fStep; fx += fStep) {
                    const fh = hash2(Math.round(fx / fStep), 1, 419);
                    const fy = waveY(fx) + 3 + Math.sin(now * 1.9 + fx * 0.05) * 1.5;
                    const fr = 4.2 + fh * 6.5;
                    ctx.fillStyle = fh > 0.5 ? PAL.foamBright : PAL.foam;
                    ctx.beginPath();
                    ctx.arc(fx, fy, fr, 0, Math.PI * 2);
                    ctx.fill();
                    // Inner teal foam hole cutout for classic hand-inked froth look
                    if (fh > 0.42) {
                        ctx.fillStyle = "rgba(62, 188, 174, 0.72)";
                        ctx.beginPath();
                        ctx.arc(fx + 0.5, fy + 1.2, fr * 0.48, 0, Math.PI * 2);
                        ctx.fill();
                    }
                }

                // Crisp white-mint top rim highlight
                ctx.beginPath();
                ctx.moveTo(visL, waveY(visL) - 2.2);
                for (let wx = visL + step; wx < visR; wx += step) {
                    ctx.lineTo(wx, waveY(wx) - 2.2);
                }
                ctx.lineTo(visR, waveY(visR) - 2.2);
                ctx.strokeStyle = PAL.foamBright;
                ctx.lineWidth = 2.4;
                ctx.stroke();
            }
        } finally {
            ctx.restore();
            ctx.globalAlpha = 1.0;
            ctx.globalCompositeOperation = "source-over";
        }
        return true;
    }

    return {
        renderBackdrop,
        drawTerrain,
        drawChemicalVat,
        prebake,
        invalidateTerrain,
        getBlockTileCanvases,
    };
})();

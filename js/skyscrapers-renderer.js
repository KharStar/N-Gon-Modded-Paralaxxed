// High-detail procedural 5-layer stormy overgrown skyscraper/rooftop parallax
// backdrop and strict flat 2D orthographic hand-inked brutalist concrete
// terrain renderer for the "skyscrapers" and "rooftops" levels.
// All static backdrop layers and terrain chunks are pre-rendered onto offscreen
// canvases at level load for locked 60 FPS, with strict canvas state isolation,
// Terraria-style 4-block interior depth fog (#090c0e), Matter.Query.point
// (6px & 2px) exterior-only edge filtering, weathered concrete slab lips,
// diagonal yellow/black hazard stripes, overgrown olive-moss cushions, ragged
// grass blades, reflective rainwater puddles, non-colliding rooftop props
// (HVAC units, cellular antenna masts with blinking red beacons, satellite
// dishes, junction boxes), and exposed underside I-beams, X-braced trusses,
// hanging flanged pipes, and dangling power cables.
const skyscrapersRenderer = (() => {
    "use strict";

    // ---------- Palette ----------
    const PAL = {
        ink: "#0b0e12",
        inkDeep: "#090c0e",
        skyTop: "#525d66",
        skyMid: "#39434c",
        skyLow: "#2a333b",
        skyBottom: "#182026",
        cloudDark: "#38424b",
        cloudDeep: "#252e36",
        cloudLight: "#6c7882",
        cloudRim: "#909da8",
        godRay: "rgba(210, 225, 235, 0.12)",
        farTowerA: "#263038",
        farTowerB: "#313d47",
        farTowerHi: "#3d4b57",
        midTower: "#1c2329",
        midTowerAlt: "#20282f",
        midTowerHi: "#2b353e",
        midOutline: "#0d1114",
        windowFrame: "#141a1f",
        amberWin: "#e09f3e",
        serverWarm: "#b57c38",
        serverBright: "#d99b4e",
        serverCore: "#f0c884",
        lattice: "#181e24",
        beaconRed: "#ef233c",
        beaconCore: "#ffd6dc",
        cable: "#0d1014",
        concBase: "#363e42",
        concDark: "#2b3236",
        concDeep: "#21272b",
        concLip: "#4a5358",
        concLipHi: "#616c73",
        concCrack: "#161b1e",
        rebarPanel: "#1c2226",
        hazardYellow: "#c99a2e",
        hazardYellowHi: "#dfb54f",
        hazardBlack: "#14181c",
        mossDark: "#3d5a35",
        mossMid: "#5c8047",
        mossLight: "#82a663",
        puddleBase: "#6c8899",
        puddleDeep: "#4b6473",
        puddleHi: "#a8c5d6",
        hvacBody: "#525c63",
        hvacDark: "#353d42",
        hvacHi: "#6c7880",
        rustBox: "#594338",
        rustHi: "#75594b",
        ibeam: "#1d2328",
        ibeamHi: "#323b42",
        ibeamInk: "#0a0d10",
        pipe: "#283036",
        pipeHi: "#404c54",
    };

    // ---------- Deterministic PRNG & Helpers ----------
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

    function makeCanvas(w, h) {
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.ceil(w));
        c.height = Math.max(1, Math.ceil(h));
        return c;
    }

    function wrapMod(val, period) {
        return ((val % period) + period) % period;
    }

    function drawBeacon(g, x, y, radius, pulse) {
        const glowR = radius * (5.2 + pulse * 2.4);
        const rg = g.createRadialGradient(x, y, 0, x, y, glowR);
        rg.addColorStop(0, `rgba(255, 190, 200, ${0.85 * (0.65 + 0.35 * pulse)})`);
        rg.addColorStop(0.22, `rgba(239, 35, 60, ${0.72 * (0.55 + 0.45 * pulse)})`);
        rg.addColorStop(0.55, `rgba(239, 35, 60, ${0.22 * (0.45 + 0.55 * pulse)})`);
        rg.addColorStop(1, "rgba(239, 35, 60, 0)");
        g.fillStyle = rg;
        g.beginPath();
        g.arc(x, y, glowR, 0, Math.PI * 2);
        g.fill();

        g.fillStyle = PAL.beaconRed;
        g.beginPath();
        g.arc(x, y, radius, 0, Math.PI * 2);
        g.fill();

        g.fillStyle = PAL.beaconCore;
        g.beginPath();
        g.arc(x - radius * 0.2, y - radius * 0.2, radius * 0.45, 0, Math.PI * 2);
        g.fill();
    }

    function drawCatenaryCable(g, x0, y0, x1, y1, sag, width, color) {
        const mx = (x0 + x1) * 0.5;
        const my = (y0 + y1) * 0.5 + sag;
        g.strokeStyle = color || PAL.cable;
        g.lineWidth = width || 2.2;
        g.lineCap = "round";
        g.beginPath();
        g.moveTo(x0, y0);
        g.quadraticCurveTo(mx, my, x1, y1);
        g.stroke();
    }

    function drawXTrussHorizontal(g, x, y, w, h, bayW, fillColor, strokeColor) {
        g.save();
        g.fillStyle = fillColor || PAL.lattice;
        g.strokeStyle = strokeColor || PAL.ink;
        // Top and bottom rails
        const railH = Math.max(3, Math.min(6, h * 0.22));
        g.fillRect(x, y, w, railH);
        g.fillRect(x, y + h - railH, w, railH);
        g.lineWidth = 1.6;
        g.strokeRect(x, y, w, railH);
        g.strokeRect(x, y + h - railH, w, railH);

        const bays = Math.max(1, Math.round(w / bayW));
        const bw = w / bays;
        const topY = y + railH;
        const botY = y + h - railH;
        g.lineWidth = 2.0;
        g.beginPath();
        for (let i = 0; i <= bays; i++) {
            const bx = x + i * bw;
            g.moveTo(bx, topY);
            g.lineTo(bx, botY);
            if (i < bays) {
                g.moveTo(bx, topY);
                g.lineTo(bx + bw, botY);
                g.moveTo(bx + bw, topY);
                g.lineTo(bx, botY);
            }
        }
        g.strokeStyle = strokeColor || PAL.ink;
        g.stroke();
        g.lineWidth = 1.0;
        g.strokeStyle = "#2d3740";
        g.stroke();
        g.restore();
    }

    function drawLatticeTowerVertical(g, cx, topY, botY, topW, botW, bayH) {
        const totalH = botY - topY;
        if (totalH < 20) return;
        const bays = Math.max(3, Math.round(totalH / bayH));
        g.save();
        // Faint internal dark backing tint for crisp readability against bright god-rays
        g.beginPath();
        g.moveTo(cx - topW * 0.5, topY);
        g.lineTo(cx + topW * 0.5, topY);
        g.lineTo(cx + botW * 0.5, botY);
        g.lineTo(cx - botW * 0.5, botY);
        g.closePath();
        g.fillStyle = "rgba(18, 24, 30, 0.22)";
        g.fill();

        // Cross-bracing and horizontal struts
        g.lineCap = "square";
        for (let i = 0; i < bays; i++) {
            const t0 = i / bays;
            const t1 = (i + 1) / bays;
            const y0 = topY + totalH * t0;
            const y1 = topY + totalH * t1;
            const hw0 = (topW + (botW - topW) * t0) * 0.5;
            const hw1 = (topW + (botW - topW) * t1) * 0.5;

            g.strokeStyle = PAL.ink;
            g.lineWidth = 3.2;
            g.beginPath();
            g.moveTo(cx - hw0, y0);
            g.lineTo(cx + hw0, y0);
            g.moveTo(cx - hw0, y0);
            g.lineTo(cx + hw1, y1);
            g.moveTo(cx + hw0, y0);
            g.lineTo(cx - hw1, y1);
            g.stroke();

            g.strokeStyle = "#2c3640";
            g.lineWidth = 1.3;
            g.stroke();
        }

        // Main outer steel leg chords
        g.strokeStyle = PAL.ink;
        g.lineWidth = 5.2;
        g.beginPath();
        g.moveTo(cx - topW * 0.5, topY);
        g.lineTo(cx - botW * 0.5, botY);
        g.moveTo(cx + topW * 0.5, topY);
        g.lineTo(cx + botW * 0.5, botY);
        g.stroke();

        g.strokeStyle = "#313c46";
        g.lineWidth = 2.0;
        g.stroke();

        // Top cap plate & central antenna mast
        g.fillStyle = PAL.lattice;
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.0;
        g.fillRect(cx - topW * 0.58, topY - 4, topW * 1.16, 6);
        g.strokeRect(cx - topW * 0.58, topY - 4, topW * 1.16, 6);

        const mastH = Math.min(92, totalH * 0.28);
        g.fillStyle = PAL.lattice;
        g.fillRect(cx - 2.2, topY - mastH, 4.4, mastH);
        g.strokeRect(cx - 2.2, topY - mastH, 4.4, mastH);

        // Small horizontal crossbar dipoles
        g.lineWidth = 2.0;
        g.beginPath();
        g.moveTo(cx - 10, topY - mastH * 0.55);
        g.lineTo(cx + 10, topY - mastH * 0.55);
        g.moveTo(cx - 7, topY - mastH * 0.78);
        g.lineTo(cx + 7, topY - mastH * 0.78);
        g.stroke();

        g.restore();
        return { x: cx, y: topY - mastH };
    }

    // ---------- 5-Layer Offscreen Backdrop Cache ----------
    const bgCache = {
        w: 0,
        h: 0,
        skyCanvas: null,       // Layer 1 (0.03x)
        skyPeriod: 0,
        farCanvas: null,       // Layer 2 (0.08x)
        farPeriod: 0,
        midCanvas: null,       // Layer 3 (0.16x)
        midPeriod: 0,
        nearCanvas: null,      // Layer 4 (0.24x)
        nearPeriod: 0,
        nearBeacons: [],       // Live pulsing crimson beacons on Layer 4
        farBeacons: [],        // Subtle distant red spire beacons on Layer 2
        rainDrops: [],         // Layer 5 animated fine diagonal rain
    };

    function paintCloudCluster(g, cx, cy, rx, ry, color, alpha, rand) {
        g.save();
        const lobes = 5 + Math.floor(rand() * 4);
        for (let i = 0; i < lobes; i++) {
            const ox = (rand() - 0.5) * rx * 1.5;
            const oy = (rand() - 0.5) * ry * 0.7;
            const lr = (0.45 + rand() * 0.55) * Math.max(rx * 0.42, ry * 0.9);
            const cg = g.createRadialGradient(cx + ox, cy + oy, lr * 0.08, cx + ox, cy + oy, lr);
            cg.addColorStop(0, color);
            cg.addColorStop(0.58, color);
            cg.addColorStop(1, "rgba(42, 51, 59, 0)");
            g.globalAlpha = alpha * (0.55 + rand() * 0.45);
            g.fillStyle = cg;
            g.beginPath();
            g.ellipse(cx + ox, cy + oy, lr * 1.45, lr * 0.62, 0, 0, Math.PI * 2);
            g.fill();
        }
        g.restore();
    }

    function buildLayer1Sky(period, h) {
        const c = makeCanvas(period, h);
        const g = c.getContext("2d");
        const rand = mulberry32(90101);

        // Moody desaturated storm-slate sky gradient (#525d66 -> #2a333b -> #182026)
        const sg = g.createLinearGradient(0, 0, 0, h);
        sg.addColorStop(0, "#3a444d");
        sg.addColorStop(0.16, PAL.skyTop);
        sg.addColorStop(0.44, "#4b5761");
        sg.addColorStop(0.72, PAL.skyLow);
        sg.addColorStop(1, PAL.skyBottom);
        g.fillStyle = sg;
        g.fillRect(0, 0, period, h);

        // Soft upper bright cloud breaks behind the vertical god-rays
        const raySpecs = [
            { x: period * 0.14, w: period * 0.065, alpha: 0.11, topY: h * 0.18 },
            { x: period * 0.41, w: period * 0.135, alpha: 0.15, topY: h * 0.06 },
            { x: period * 0.55, w: period * 0.085, alpha: 0.10, topY: h * 0.11 },
            { x: period * 0.84, w: period * 0.095, alpha: 0.09, topY: h * 0.14 },
        ];
        for (let i = 0; i < raySpecs.length; i++) {
            const rs = raySpecs[i];
            const br = g.createRadialGradient(rs.x, rs.topY, 8, rs.x, rs.topY, rs.w * 2.2);
            br.addColorStop(0, "rgba(216, 228, 236, 0.34)");
            br.addColorStop(0.45, "rgba(155, 172, 184, 0.14)");
            br.addColorStop(1, "rgba(82, 93, 102, 0)");
            g.fillStyle = br;
            g.fillRect(rs.x - rs.w * 2.4, 0, rs.w * 4.8, h * 0.55);
        }

        // Layered soft-edged volumetric storm clouds (wrap-safe across period)
        const drawWrappedCloud = (cx, cy, rx, ry, col, alpha) => {
            paintCloudCluster(g, cx, cy, rx, ry, col, alpha, rand);
            if (cx - rx * 1.8 < 0) paintCloudCluster(g, cx + period, cy, rx, ry, col, alpha, rand);
            if (cx + rx * 1.8 > period) paintCloudCluster(g, cx - period, cy, rx, ry, col, alpha, rand);
        };

        // Light silver-slate mid clouds
        for (let i = 0; i < 16; i++) {
            drawWrappedCloud(
                rand() * period,
                h * (0.08 + rand() * 0.36),
                120 + rand() * 160,
                38 + rand() * 44,
                PAL.cloudLight,
                0.28 + rand() * 0.16
            );
        }
        // Heavy dark storm cloud underbellies
        for (let i = 0; i < 18; i++) {
            drawWrappedCloud(
                rand() * period,
                h * (0.02 + rand() * 0.28),
                110 + rand() * 175,
                34 + rand() * 48,
                PAL.cloudDark,
                0.42 + rand() * 0.22
            );
        }
        // Darkest brooding ceiling banks at very top
        for (let i = 0; i < 12; i++) {
            drawWrappedCloud(
                rand() * period,
                h * (0.0 + rand() * 0.14),
                130 + rand() * 150,
                30 + rand() * 32,
                PAL.cloudDeep,
                0.48 + rand() * 0.2
            );
        }

        // Crisp subtle pale-silver cloud break edges near god-ray origins
        for (let i = 0; i < raySpecs.length; i++) {
            const rs = raySpecs[i];
            const rimG = g.createRadialGradient(rs.x, rs.topY + 6, 4, rs.x, rs.topY + 6, rs.w * 0.95);
            rimG.addColorStop(0, "rgba(232, 240, 246, 0.38)");
            rimG.addColorStop(0.6, "rgba(184, 198, 208, 0.12)");
            rimG.addColorStop(1, "rgba(108, 120, 130, 0)");
            g.fillStyle = rimG;
            g.beginPath();
            g.ellipse(rs.x, rs.topY + 6, rs.w * 0.95, 22, 0, 0, Math.PI * 2);
            g.fill();
        }

        // Tall vertical shafts of pale silver-blue sunlight (god-rays) piercing straight down
        for (let i = 0; i < raySpecs.length; i++) {
            const rs = raySpecs[i];
            // Soft outer shaft
            const rg = g.createLinearGradient(rs.x - rs.w, 0, rs.x + rs.w, 0);
            rg.addColorStop(0, "rgba(210, 225, 235, 0)");
            rg.addColorStop(0.28, `rgba(210, 225, 235, ${rs.alpha * 0.55})`);
            rg.addColorStop(0.5, `rgba(224, 236, 244, ${rs.alpha})`);
            rg.addColorStop(0.72, `rgba(210, 225, 235, ${rs.alpha * 0.55})`);
            rg.addColorStop(1, "rgba(210, 225, 235, 0)");

            const vg = g.createLinearGradient(0, rs.topY, 0, h * 0.96);
            vg.addColorStop(0, "rgba(255,255,255,0.0)");
            vg.addColorStop(0.14, "rgba(255,255,255,1.0)");
            vg.addColorStop(0.75, "rgba(255,255,255,0.55)");
            vg.addColorStop(1, "rgba(255,255,255,0.0)");

            const rayBuf = makeCanvas(rs.w * 2.2, h);
            const rctx = rayBuf.getContext("2d");
            rctx.fillStyle = rg;
            rctx.save();
            rctx.translate(-(rs.x - rs.w * 1.1), 0);
            rctx.fillRect(rs.x - rs.w, rs.topY, rs.w * 2, h - rs.topY);
            rctx.restore();
            rctx.globalCompositeOperation = "destination-in";
            rctx.fillStyle = vg;
            rctx.fillRect(0, 0, rayBuf.width, h);

            g.drawImage(rayBuf, rs.x - rs.w * 1.1, 0);
        }

        // Subtle atmospheric horizon mist wash
        const mistG = g.createLinearGradient(0, h * 0.52, 0, h);
        mistG.addColorStop(0, "rgba(130, 146, 158, 0.0)");
        mistG.addColorStop(0.55, "rgba(110, 126, 138, 0.14)");
        mistG.addColorStop(1, "rgba(24, 32, 38, 0.42)");
        g.fillStyle = mistG;
        g.fillRect(0, h * 0.52, period, h * 0.48);

        return c;
    }

    function buildLayer2FarTowers(period, h) {
        const c = makeCanvas(period, h);
        const g = c.getContext("2d");
        const rand = mulberry32(90207);
        const beacons = [];

        // Distant faintest haze tier
        const ultraFar = [
            { x: 0.05, w: 0.048, top: 0.44, crown: "step" },
            { x: 0.13, w: 0.036, top: 0.50, crown: "flat" },
            { x: 0.18, w: 0.042, top: 0.42, crown: "spire" },
            { x: 0.34, w: 0.058, top: 0.46, crown: "step" },
            { x: 0.48, w: 0.045, top: 0.48, crown: "flat" },
            { x: 0.60, w: 0.040, top: 0.30, crown: "spire" },
            { x: 0.66, w: 0.054, top: 0.44, crown: "step" },
            { x: 0.79, w: 0.062, top: 0.38, crown: "step" },
            { x: 0.91, w: 0.050, top: 0.45, crown: "spire" },
        ];
        for (let i = 0; i < ultraFar.length; i++) {
            const b = ultraFar[i];
            const bx = Math.round(b.x * period);
            const bw = Math.round(b.w * period);
            const by = Math.round(b.top * h);
            const bh = h - by;
            const fg = g.createLinearGradient(0, by, 0, h);
            fg.addColorStop(0, "rgba(58, 71, 82, 0.56)");
            fg.addColorStop(0.65, "rgba(49, 61, 71, 0.38)");
            fg.addColorStop(1, "rgba(28, 36, 43, 0.15)");
            g.fillStyle = fg;
            g.fillRect(bx, by, bw, bh);
            if (b.crown === "step") {
                g.fillRect(bx + bw * 0.18, by - 22, bw * 0.64, 22);
                g.fillRect(bx + bw * 0.36, by - 38, bw * 0.28, 16);
            } else if (b.crown === "spire") {
                g.fillRect(bx + bw * 0.25, by - 26, bw * 0.5, 26);
                g.fillRect(bx + bw * 0.48, by - 78, Math.max(2, bw * 0.05), 52);
            }
        }

        // Main distant brutalist megastructures (including stepped-crown monolith matching reference)
        const monoliths = [
            { x: 0.02, w: 0.095, top: 0.36, style: "stepped", windows: true, spire: 0.28 },
            { x: 0.22, w: 0.132, top: 0.065, style: "colossus", windows: false, spire: 0.68 },
            { x: 0.44, w: 0.088, top: 0.42, style: "stepped", windows: true, spire: 0.5 },
            { x: 0.58, w: 0.072, top: 0.34, style: "notch", windows: false, spire: 0.42 },
            { x: 0.72, w: 0.108, top: 0.22, style: "colossus", windows: true, spire: 0.35 },
            { x: 0.87, w: 0.092, top: 0.32, style: "stepped", windows: true, spire: 0.62 },
        ];

        for (let i = 0; i < monoliths.length; i++) {
            const m = monoliths[i];
            const bx = Math.round(m.x * period);
            const bw = Math.round(m.w * period);
            const by = Math.round(m.top * h);
            const bh = h - by;

            const mg = g.createLinearGradient(0, by, 0, h);
            mg.addColorStop(0, i % 2 === 0 ? PAL.farTowerA : PAL.farTowerB);
            mg.addColorStop(0.55, "#2b3640");
            mg.addColorStop(1, "#1e272e");
            g.fillStyle = mg;

            if (m.style === "colossus") {
                // Wide brutalist overhanging upper crown (strictly flat 2D orthographic)
                const crownH = Math.round(h * 0.17);
                const shaftInset = Math.round(bw * 0.12);
                g.fillRect(bx, by + 16, bw, crownH);
                g.fillRect(bx + Math.round(bw * 0.08), by, Math.round(bw * 0.84), 18);
                // Tapered orthographic bevel brackets under crown
                g.beginPath();
                g.moveTo(bx, by + 16 + crownH);
                g.lineTo(bx + shaftInset, by + 16 + crownH + 20);
                g.lineTo(bx + bw - shaftInset, by + 16 + crownH + 20);
                g.lineTo(bx + bw, by + 16 + crownH);
                g.closePath();
                g.fill();
                // Main monolithic shaft
                g.fillRect(bx + shaftInset, by + 16 + crownH + 18, bw - shaftInset * 2, bh - crownH);

                // Subtle vertical architectural rib flutes
                g.fillStyle = "rgba(14, 19, 24, 0.22)";
                const ribs = 5;
                for (let r = 1; r < ribs; r++) {
                    const rx = bx + shaftInset + ((bw - shaftInset * 2) * r) / ribs;
                    g.fillRect(Math.round(rx), by + crownH + 40, 2, bh - crownH - 40);
                }
                // Faint rooftop parapet ducts
                g.fillStyle = PAL.farTowerA;
                g.fillRect(bx + bw * 0.2, by - 14, bw * 0.16, 14);
                g.fillRect(bx + bw * 0.56, by - 20, bw * 0.14, 20);
            } else if (m.style === "stepped") {
                g.fillRect(bx, by + 24, bw, bh - 24);
                g.fillRect(bx + bw * 0.1, by + 10, bw * 0.8, 16);
                g.fillRect(bx + bw * 0.22, by, bw * 0.44, 12);
                // Mechanical penthouse
                g.fillRect(bx + bw * 0.3, by - 16, bw * 0.24, 16);
            } else {
                // Notched/ruined flat crown
                g.fillRect(bx, by + 26, bw, bh - 26);
                g.fillRect(bx, by + 8, bw * 0.55, 20);
                g.fillRect(bx + bw * 0.68, by + 16, bw * 0.32, 12);
                g.fillRect(bx + bw * 0.12, by, bw * 0.26, 10);
            }

            // Narrow vertical spire antenna
            const sx = Math.round(bx + bw * m.spire);
            const spireH = 44 + Math.round(rand() * 52);
            g.fillStyle = PAL.farTowerA;
            g.fillRect(sx - 1.5, by - spireH, 3, spireH + 4);
            g.fillRect(sx - 6, by - spireH * 0.48, 12, 2);
            if (i === 0 || i === 3 || i === 5) {
                beacons.push({ x: sx, y: by - spireH, phase: rand() * Math.PI * 2 });
            }

            // Subtle faint silver rim along sunlit top edge
            g.fillStyle = "rgba(180, 198, 212, 0.14)";
            g.fillRect(bx + bw * 0.08, by, bw * 0.84, 2);

            // Sparse clusters of tiny warm amber-orange lit windows (#e09f3e at ~0.65)
            if (m.windows) {
                const marginX = Math.max(10, Math.round(bw * 0.14));
                const colW = 10;
                const rowH = 14;
                const cols = Math.max(2, Math.floor((bw - marginX * 2) / colW));
                const rows = Math.max(4, Math.floor((bh - 70) / rowH));
                for (let r = 0; r < rows; r++) {
                    if (rand() < 0.42) continue;
                    const wy = by + 48 + r * rowH;
                    if (wy > h - 24) break;
                    for (let col = 0; col < cols; col++) {
                        if (rand() < 0.78) continue;
                        const wx = bx + marginX + col * colW;
                        const a = 0.32 + rand() * 0.36;
                        g.fillStyle = `rgba(224, 159, 62, ${a.toFixed(2)})`;
                        g.fillRect(wx, wy, 4.5, 6);
                    }
                }
            }
        }

        bgCache.farBeacons = beacons;
        return c;
    }

    function drawServerRoomWindow(g, x, y, w, h, rand, hasIvy) {
        g.save();
        // Recessed dark frame shadow
        g.fillStyle = PAL.windowFrame;
        g.fillRect(x - 3, y - 3, w + 6, h + 6);

        // Warm amber-lit interior room backdrop (#b57c38 -> #d99b4e)
        const wg = g.createLinearGradient(0, y, 0, y + h);
        wg.addColorStop(0, PAL.serverCore);
        wg.addColorStop(0.22, PAL.serverBright);
        wg.addColorStop(0.68, PAL.serverWarm);
        wg.addColorStop(1, "#5c3d1b");
        g.fillStyle = wg;
        g.fillRect(x, y, w, h);

        // Clip interior contents strictly inside window pane
        g.beginPath();
        g.rect(x, y, w, h);
        g.clip();

        // Subtle dark ceiling soffit & hanging fluorescent/pendant ceiling lights
        g.fillStyle = "#2b2015";
        g.fillRect(x, y, w, Math.max(4, h * 0.08));
        const lampCount = Math.max(1, Math.floor(w / 48));
        for (let l = 0; l < lampCount; l++) {
            const lx = x + ((l + 0.5) * w) / lampCount;
            const lw = Math.min(26, w / (lampCount * 1.9));
            const ly = y + Math.max(6, h * 0.13);
            g.strokeStyle = "#1a140e";
            g.lineWidth = 1.2;
            g.beginPath();
            g.moveTo(lx - lw * 0.35, y);
            g.lineTo(lx - lw * 0.35, ly);
            g.moveTo(lx + lw * 0.35, y);
            g.lineTo(lx + lw * 0.35, ly);
            g.stroke();

            // Warm lamp cone glow
            const lg = g.createRadialGradient(lx, ly + 2, 2, lx, ly + 10, lw * 2.1);
            lg.addColorStop(0, "rgba(255, 236, 190, 0.55)");
            lg.addColorStop(1, "rgba(217, 155, 78, 0)");
            g.fillStyle = lg;
            g.fillRect(lx - lw * 2.2, y, lw * 4.4, h * 0.7);

            g.fillStyle = "#fff1cc";
            g.fillRect(lx - lw * 0.5, ly, lw, 3);
            g.fillStyle = "#1b1610";
            g.fillRect(lx - lw * 0.55, ly - 2, lw * 1.1, 2);
        }

        // Silhouetted server racks along the floor of the room
        const rackW = 18;
        const rackGap = 6;
        const numRacks = Math.max(1, Math.floor((w - 10) / (rackW + rackGap)));
        for (let r = 0; r < numRacks; r++) {
            if (rand() < 0.24) continue;
            const rx = x + 6 + r * (rackW + rackGap);
            const rh = h * (0.56 + rand() * 0.24);
            const ry = y + h - rh;
            g.fillStyle = "rgba(38, 28, 18, 0.72)";
            g.fillRect(rx, ry, rackW, rh);
            g.strokeStyle = "rgba(20, 14, 9, 0.8)";
            g.lineWidth = 1.0;
            g.strokeRect(rx, ry, rackW, rh);

            // Horizontal blade slots & tiny amber/pale LEDs
            for (let sy = ry + 4; sy < y + h - 4; sy += 6) {
                g.fillStyle = "rgba(24, 18, 12, 0.7)";
                g.fillRect(rx + 2, sy, rackW - 4, 2);
                if (rand() < 0.55) {
                    g.fillStyle = rand() < 0.75 ? "rgba(255, 214, 130, 0.8)" : "rgba(130, 220, 210, 0.7)";
                    g.fillRect(rx + 3 + Math.floor(rand() * (rackW - 8)), sy, 2, 1.5);
                }
            }
        }

        // Faint diagonal dirty glass reflection sheen
        g.fillStyle = "rgba(180, 204, 218, 0.08)";
        g.beginPath();
        g.moveTo(x + w * 0.12, y);
        g.lineTo(x + w * 0.34, y);
        g.lineTo(x + w * 0.08, y + h);
        g.lineTo(x - w * 0.08, y + h);
        g.closePath();
        g.fill();

        // Dark vertical window mullions (strictly orthographic)
        const panes = Math.max(2, Math.round(w / 38));
        g.fillStyle = PAL.windowFrame;
        for (let p = 1; p < panes; p++) {
            const mx = Math.round(x + (w * p) / panes);
            g.fillRect(mx - 2.5, y, 5, h);
        }
        // Optional horizontal transom bar
        if (h > 64) {
            g.fillRect(x, Math.round(y + h * 0.36), w, 3.5);
        }

        // Creeping ivy vines hanging across top/sides of the glass
        if (hasIvy) {
            const vineCount = 2 + Math.floor(rand() * 3);
            for (let v = 0; v < vineCount; v++) {
                let vx = x + (0.08 + rand() * 0.84) * w;
                let vy = y - 1;
                const segs = 4 + Math.floor(rand() * 5);
                g.strokeStyle = "#1b2818";
                g.lineWidth = 1.6;
                g.beginPath();
                g.moveTo(vx, vy);
                for (let s = 0; s < segs; s++) {
                    vx += (rand() - 0.5) * 14;
                    vy += 7 + rand() * 11;
                    g.lineTo(vx, vy);
                    // Tiny silhouetted ivy leaf pair
                    g.fillStyle = s % 2 === 0 ? "#24361f" : "#314a2a";
                    g.beginPath();
                    g.ellipse(vx - 3, vy, 3.8, 2.2, -0.5, 0, Math.PI * 2);
                    g.ellipse(vx + 3, vy + 2, 3.5, 2.0, 0.5, 0, Math.PI * 2);
                    g.fill();
                    g.beginPath();
                    g.moveTo(vx, vy);
                }
                g.stroke();
            }
        }

        g.restore();

        // Crisp hand-inked outer window frame & concrete sill
        g.strokeStyle = PAL.midOutline;
        g.lineWidth = 2.2;
        g.strokeRect(x, y, w, h);
        g.fillStyle = "#2b343c";
        g.fillRect(x - 4, y + h, w + 8, 4);
        g.strokeRect(x - 4, y + h, w + 8, 4);
    }

    function buildLayer3MidTowers(period, h) {
        const c = makeCanvas(period, h);
        const g = c.getContext("2d");
        const rand = mulberry32(90313);

        // Midground ruined towers including prominent right-hand server-room facade
        const towers = [
            { x: 0.04, w: 0.12, top: 0.56, kind: "apt" },
            { x: 0.25, w: 0.095, top: 0.64, kind: "ruin" },
            { x: 0.44, w: 0.115, top: 0.50, kind: "apt" },
            { x: 0.66, w: 0.09, top: 0.60, kind: "ruin" },
            { x: 0.77, w: 0.20, top: 0.12, kind: "server" },
        ];

        for (let i = 0; i < towers.length; i++) {
            const t = towers[i];
            const bx = Math.round(t.x * period);
            const bw = Math.round(t.w * period);
            const by = Math.round(t.top * h);
            const bh = h - by;

            // Main flat orthographic facade
            const tg = g.createLinearGradient(bx, by, bx + bw, by);
            tg.addColorStop(0, PAL.midTowerAlt);
            tg.addColorStop(0.75, PAL.midTower);
            tg.addColorStop(1, "#151b20");
            g.fillStyle = tg;
            g.fillRect(bx, by, bw, bh);

            // Subtle concrete floor-slab seam bands
            g.fillStyle = "rgba(10, 14, 18, 0.34)";
            const floorH = t.kind === "server" ? 86 : 44;
            for (let fy = by + floorH; fy < h; fy += floorH) {
                g.fillRect(bx, fy, bw, 3);
                g.fillStyle = "rgba(95, 112, 124, 0.08)";
                g.fillRect(bx, fy + 3, bw, 2);
                g.fillStyle = "rgba(10, 14, 18, 0.34)";
            }

            // Subtle vertical rainwater stain streaks
            for (let s = 0; s < 14; s++) {
                const sx = bx + 6 + rand() * (bw - 12);
                const sh = 40 + rand() * Math.min(260, bh * 0.55);
                const sy = by + rand() * Math.max(10, bh - sh);
                g.fillStyle = "rgba(8, 12, 15, 0.18)";
                g.fillRect(sx, sy, 2 + rand() * 3, sh);
            }

            if (t.kind === "server") {
                // Stepped rooftop parapet & mechanical hut
                g.fillStyle = "#181f24";
                g.fillRect(bx + bw * 0.18, by - 26, bw * 0.62, 26);
                g.strokeStyle = PAL.midOutline;
                g.lineWidth = 2.4;
                g.strokeRect(bx + bw * 0.18, by - 26, bw * 0.62, 26);

                // Large recessed amber-lit server/office windows with server racks & creeping ivy
                const padX = Math.round(bw * 0.09);
                const winW = bw - padX * 2;
                const bays = [
                    { yOff: 0.08, hFrac: 0.13, lit: true, ivy: true },
                    { yOff: 0.32, hFrac: 0.17, lit: true, ivy: true },
                    { yOff: 0.59, hFrac: 0.16, lit: true, ivy: false },
                ];
                for (let b = 0; b < bays.length; b++) {
                    const bay = bays[b];
                    const wy = Math.round(by + bh * bay.yOff);
                    const wh = Math.max(46, Math.round(bh * bay.hFrac));
                    if (wy + wh > h - 10) continue;
                    if (b === 1) {
                        // Wide twin-section glowing server bay (hero midground focal point)
                        const leftW = Math.round(winW * 0.24);
                        const rightW = winW - leftW - 14;
                        // Dark dimly-lit left corridor pane with small distant amber light
                        g.fillStyle = PAL.windowFrame;
                        g.fillRect(bx + padX, wy, leftW, wh);
                        const dimG = g.createRadialGradient(bx + padX + leftW * 0.65, wy + wh * 0.72, 2, bx + padX + leftW * 0.65, wy + wh * 0.72, leftW * 0.9);
                        dimG.addColorStop(0, "rgba(217, 155, 78, 0.42)");
                        dimG.addColorStop(1, "rgba(20, 26, 31, 0)");
                        g.fillStyle = dimG;
                        g.fillRect(bx + padX, wy, leftW, wh);
                        g.strokeStyle = PAL.midOutline;
                        g.lineWidth = 2.0;
                        g.strokeRect(bx + padX, wy, leftW, wh);
                        drawServerRoomWindow(g, bx + padX + leftW + 14, wy, rightW, wh, rand, true);
                    } else {
                        drawServerRoomWindow(g, bx + padX + Math.round(winW * 0.12), wy, Math.round(winW * 0.84), wh, rand, bay.ivy);
                    }
                }

                // Rooftop overgrown moss fringe silhouette along server tower roof
                g.fillStyle = "#263822";
                for (let mx = bx + 4; mx < bx + bw - 8; mx += 12) {
                    const mh = 5 + rand() * 9;
                    g.fillRect(mx, by - mh * 0.4, 11, mh);
                }
            } else if (t.kind === "apt") {
                // Apartment / office tower with warm amber-orange lit orthographic windows
                const padX = 14;
                const ww = 14;
                const wh = 10;
                const gx = 24;
                const gy = 26;
                const cols = Math.max(2, Math.floor((bw - padX * 2) / gx));
                for (let wy = by + 28; wy < h - 30; wy += gy) {
                    for (let col = 0; col < cols; col++) {
                        const wx = bx + padX + col * gx;
                        if (rand() < 0.38) {
                            const warm = rand() < 0.5 ? "rgba(224, 159, 62, 0.78)" : "rgba(181, 124, 56, 0.58)";
                            // Subtle outer warm bloom
                            g.fillStyle = "rgba(224, 159, 62, 0.14)";
                            g.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);
                            g.fillStyle = warm;
                            g.fillRect(wx, wy, ww, wh);
                        } else {
                            g.fillStyle = PAL.windowFrame;
                            g.fillRect(wx, wy, ww, wh);
                        }
                        g.strokeStyle = PAL.midOutline;
                        g.lineWidth = 1.1;
                        g.strokeRect(wx, wy, ww, wh);
                    }
                }
            } else {
                // Ruined high-rise roof stubs & silhouetted crane/rebar vents
                g.fillStyle = PAL.midTower;
                for (let r = 0; r < 5; r++) {
                    const rx = bx + 8 + r * (bw / 5.4);
                    const rh = 10 + rand() * 26;
                    g.fillRect(rx, by - rh, 4, rh);
                }
                // Sparse glowing maintenance window
                for (let wy = by + 40; wy < h - 40; wy += 42) {
                    if (rand() < 0.35) {
                        const wx = bx + 12 + Math.floor(rand() * Math.max(1, bw - 38));
                        g.fillStyle = "rgba(217, 155, 78, 0.62)";
                        g.fillRect(wx, wy, 12, 16);
                        g.strokeStyle = PAL.midOutline;
                        g.lineWidth = 1.2;
                        g.strokeRect(wx, wy, 12, 16);
                    }
                }
            }

            // Crisp hand-inked architectural outline
            g.strokeStyle = PAL.midOutline;
            g.lineWidth = 2.4;
            g.strokeRect(bx, by, bw, bh);

            // Faint upper atmospheric rim line
            g.fillStyle = "rgba(155, 174, 188, 0.16)";
            g.fillRect(bx + 1, by + 1, bw - 2, 2);
        }

        return c;
    }

    function buildLayer4NearStructures(period, h) {
        const c = makeCanvas(period, h);
        const g = c.getContext("2d");
        const beacons = [];

        // Tall X-braced steel radio lattice towers with beacon coordinates
        const t1Tip = drawLatticeTowerVertical(g, period * 0.06, h * 0.37, h * 0.96, 30, 52, 26);
        const t2Tip = drawLatticeTowerVertical(g, period * 0.42, h * 0.68, h * 0.99, 20, 34, 22);
        const t3Tip = drawLatticeTowerVertical(g, period * 0.69, h * 0.44, h * 0.98, 26, 44, 24);
        if (t1Tip) beacons.push({ x: t1Tip.x, y: t1Tip.y, r: 3.4, phase: 0.2 });
        if (t2Tip) beacons.push({ x: t2Tip.x, y: t2Tip.y, r: 2.8, phase: 2.4 });
        if (t3Tip) beacons.push({ x: t3Tip.x, y: t3Tip.y, r: 3.2, phase: 4.1 });

        // Secondary rooftop cell mast in midground
        const m1x = period * 0.255;
        const m1Top = h * 0.34;
        const m1Bot = h * 0.72;
        g.fillStyle = PAL.lattice;
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.0;
        g.fillRect(m1x - 4, m1Top, 8, m1Bot - m1Top);
        g.strokeRect(m1x - 4, m1Top, 8, m1Bot - m1Top);
        // Side cellular panel arrays
        const panels = [
            { dx: -18, dy: 28, w: 9, h: 36 },
            { dx: 9, dy: 24, w: 9, h: 38 },
            { dx: -14, dy: 76, w: 7, h: 24 },
        ];
        for (let i = 0; i < panels.length; i++) {
            const p = panels[i];
            g.fillStyle = "#2b353d";
            g.fillRect(m1x + p.dx, m1Top + p.dy, p.w, p.h);
            g.strokeRect(m1x + p.dx, m1Top + p.dy, p.w, p.h);
            g.beginPath();
            g.moveTo(m1x, m1Top + p.dy + p.h * 0.5);
            g.lineTo(m1x + p.dx + (p.dx < 0 ? p.w : 0), m1Top + p.dy + p.h * 0.5);
            g.stroke();
        }
        beacons.push({ x: m1x, y: m1Top - 2, r: 3.2, phase: 1.3 });
        beacons.push({ x: m1x + 13.5, y: m1Top + 22, r: 2.2, phase: 3.6 });

        // Horizontal steel truss sky-bridges connecting midground silhouettes
        drawXTrussHorizontal(g, period * 0.08, h * 0.58, period * 0.20, 22, 22, PAL.lattice, PAL.ink);
        drawXTrussHorizontal(g, period * 0.24, h * 0.73, period * 0.28, 24, 24, PAL.lattice, PAL.ink);
        drawXTrussHorizontal(g, period * 0.54, h * 0.80, period * 0.22, 22, 22, PAL.lattice, PAL.ink);

        // Sweeping catenary black power cables sagging gracefully between masts
        const drawCableBundle = (x0, y0, x1, y1, sagBase) => {
            drawCatenaryCable(g, x0, y0, x1, y1, sagBase, 2.5, PAL.cable);
            drawCatenaryCable(g, x0, y0 + 8, x1, y1 + 6, sagBase + 22, 2.0, PAL.cable);
            drawCatenaryCable(g, x0, y0 + 16, x1, y1 + 14, sagBase + 40, 1.7, "#13181d");
        };
        drawCableBundle(period * 0.06 + 15, h * 0.44, m1x - 4, m1Top + 72, 66);
        drawCableBundle(m1x + 4, m1Top + 68, period * 0.69 - 13, h * 0.49, 108);
        // Wrap-around cable from right lattice tower to left lattice tower
        drawCableBundle(period * 0.69 + 13, h * 0.51, period * 1.06 - 15, h * 0.45, 92);
        drawCableBundle(period * -0.31 + 13, h * 0.51, period * 0.06 - 15, h * 0.45, 92);

        bgCache.nearBeacons = beacons;
        return c;
    }

    function ensureBackdrop(w, h) {
        const cw = Math.max(640, Math.ceil(w));
        const ch = Math.max(400, Math.ceil(h));
        if (bgCache.skyCanvas && bgCache.w === cw && bgCache.h === ch) return;

        bgCache.w = cw;
        bgCache.h = ch;
        bgCache.skyPeriod = Math.max(1280, Math.ceil(cw * 1.15));
        bgCache.farPeriod = Math.max(1500, Math.ceil(cw * 1.35));
        bgCache.midPeriod = Math.max(1620, Math.ceil(cw * 1.45));
        bgCache.nearPeriod = Math.max(1680, Math.ceil(cw * 1.50));

        bgCache.skyCanvas = buildLayer1Sky(bgCache.skyPeriod, ch);
        bgCache.farCanvas = buildLayer2FarTowers(bgCache.farPeriod, ch);
        bgCache.midCanvas = buildLayer3MidTowers(bgCache.midPeriod, ch);
        bgCache.nearCanvas = buildLayer4NearStructures(bgCache.nearPeriod, ch);

        const rand = mulberry32(90517);
        bgCache.rainDrops = [];
        const count = Math.min(110, Math.max(55, Math.floor((cw * ch) / 14000)));
        for (let i = 0; i < count; i++) {
            bgCache.rainDrops.push({
                x: rand() * cw,
                y: rand() * ch,
                len: 16 + rand() * 24,
                speed: 440 + rand() * 260,
                alpha: 0.045 + rand() * 0.055,
            });
        }
    }

    function drawTiledLayer(g, canvas, period, scrollX, scrollY, w, h) {
        const ox = -wrapMod(scrollX, period);
        for (let dx = ox; dx < w; dx += period) {
            g.drawImage(canvas, Math.floor(dx), Math.floor(scrollY));
        }
    }

    function renderBackdrop(g, w, h, cam, animTime) {
        ensureBackdrop(w, h);
        const cx = (cam && Number.isFinite(cam.x)) ? cam.x : 0;
        const cy = (cam && Number.isFinite(cam.y)) ? cam.y : 0;
        const t = Number.isFinite(animTime) ? animTime : 0;

        g.save();
        try {
            g.globalAlpha = 1.0;
            g.shadowBlur = 0;
            g.globalCompositeOperation = "source-over";
            g.imageSmoothingEnabled = true;

            // Layer 1 — Overcast Storm Sky & God-Rays (0.03x parallax)
            drawTiledLayer(g, bgCache.skyCanvas, bgCache.skyPeriod, -cx * 0.03, 0, w, h);

            // Subtle living shimmer on vertical god-rays
            const shimmer = 0.018 + 0.012 * Math.sin(t * 0.55);
            const rayX = wrapMod(bgCache.skyPeriod * 0.41 + cx * 0.03, bgCache.skyPeriod);
            for (let rx = rayX - bgCache.skyPeriod; rx < w + 260; rx += bgCache.skyPeriod) {
                const srg = g.createLinearGradient(rx - 120, 0, rx + 120, 0);
                srg.addColorStop(0, "rgba(218, 232, 240, 0)");
                srg.addColorStop(0.5, `rgba(218, 232, 240, ${shimmer.toFixed(4)})`);
                srg.addColorStop(1, "rgba(218, 232, 240, 0)");
                g.fillStyle = srg;
                g.fillRect(rx - 120, 0, 240, h * 0.88);
            }

            // Layer 2 — Distant Brutalist Megastructures (0.08x parallax)
            const farY = Math.max(-28, Math.min(28, cy * 0.012));
            drawTiledLayer(g, bgCache.farCanvas, bgCache.farPeriod, -cx * 0.08, farY, w, h);
            const farOx = -wrapMod(-cx * 0.08, bgCache.farPeriod);
            for (let dx = farOx; dx < w + 40; dx += bgCache.farPeriod) {
                for (let i = 0; i < bgCache.farBeacons.length; i++) {
                    const b = bgCache.farBeacons[i];
                    const bx = dx + b.x;
                    if (bx < -20 || bx > w + 20) continue;
                    const pulse = 0.5 + 0.5 * Math.sin(t * 1.9 + b.phase);
                    drawBeacon(g, bx, b.y + farY, 1.9, pulse * 0.7);
                }
            }

            // Layer 3 — Midground Ruined Towers & Glowing Server Rooms (0.16x parallax)
            const midY = Math.max(-42, Math.min(42, cy * 0.022));
            drawTiledLayer(g, bgCache.midCanvas, bgCache.midPeriod, -cx * 0.16, midY, w, h);

            // Layer 4 — Midground Lattice Towers, Bridges & Catenary Power Cables (0.24x parallax)
            const nearY = Math.max(-54, Math.min(54, cy * 0.03));
            drawTiledLayer(g, bgCache.nearCanvas, bgCache.nearPeriod, -cx * 0.24, nearY, w, h);

            // Live pulsing crimson aviation warning beacons on Layer 4 masts
            const nearOx = -wrapMod(-cx * 0.24, bgCache.nearPeriod);
            for (let dx = nearOx; dx < w + 60; dx += bgCache.nearPeriod) {
                for (let i = 0; i < bgCache.nearBeacons.length; i++) {
                    const b = bgCache.nearBeacons[i];
                    const bx = dx + b.x;
                    if (bx < -40 || bx > w + 40) continue;
                    const pulse = 0.5 + 0.5 * Math.sin(t * 2.4 + b.phase);
                    drawBeacon(g, bx, b.y + nearY, b.r, pulse);
                }
            }

            // Layer 5 — Subtle Atmospheric Rain & Low-Lying Mist (Animated Overlay)
            g.lineWidth = 1.05;
            g.lineCap = "round";
            const slant = -0.18;
            for (let i = 0; i < bgCache.rainDrops.length; i++) {
                const d = bgCache.rainDrops[i];
                const ry = wrapMod(d.y + t * d.speed, h + 40) - 20;
                const rx = wrapMod(d.x + t * d.speed * slant + cx * 0.12, w + 40) - 20;
                g.strokeStyle = `rgba(200, 215, 225, ${d.alpha.toFixed(3)})`;
                g.beginPath();
                g.moveTo(rx, ry);
                g.lineTo(rx + d.len * slant, ry + d.len);
                g.stroke();
            }

            // Soft low-lying fog gradient grounding the megastructures in deep altitude
            const lowFog = g.createLinearGradient(0, h * 0.68, 0, h);
            lowFog.addColorStop(0, "rgba(24, 32, 38, 0)");
            lowFog.addColorStop(0.65, "rgba(24, 32, 38, 0.22)");
            lowFog.addColorStop(1, "rgba(24, 32, 38, 0.42)");
            g.fillStyle = lowFog;
            g.fillRect(0, h * 0.68, w, h * 0.32);

            // Subtle dark edge vignette to keep gameplay silhouettes crisp
            const vig = g.createRadialGradient(w * 0.5, h * 0.46, Math.min(w, h) * 0.34, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
            vig.addColorStop(0, "rgba(9, 12, 14, 0)");
            vig.addColorStop(1, "rgba(9, 12, 14, 0.32)");
            g.fillStyle = vig;
            g.fillRect(0, 0, w, h);
        } finally {
            g.restore();
            g.globalAlpha = 1.0;
            g.shadowBlur = 0;
            g.globalCompositeOperation = "source-over";
        }
    }

    // ---------- Seamless Concrete & Dynamic Block Textures ----------
    let concreteTile = null;
    let blockTiles = null;

    function buildConcreteTile() {
        const S = 256;
        const c = makeCanvas(S, S);
        const g = c.getContext("2d");
        const rand = mulberry32(91042);

        g.fillStyle = PAL.concBase;
        g.fillRect(0, 0, S, S);

        // Soft mottled concrete weathering patches
        for (let i = 0; i < 48; i++) {
            const px = rand() * S;
            const py = rand() * S;
            const pr = 18 + rand() * 44;
            const col = rand() < 0.55 ? "rgba(31, 37, 41, 0.24)" : "rgba(86, 98, 105, 0.14)";
            g.fillStyle = col;
            g.beginPath();
            g.arc(px, py, pr, 0, Math.PI * 2);
            g.fill();
        }

        // Inset brutalist formwork panels (horizontal seams + tie-rod pinholes)
        const panelH = 64;
        for (let row = 0; row < 4; row++) {
            const y0 = row * panelH;
            const tone = row % 2 === 0 ? "rgba(43, 50, 54, 0.28)" : "rgba(62, 71, 76, 0.16)";
            g.fillStyle = tone;
            g.fillRect(0, y0, S, panelH);

            // Horizontal formwork seam line
            g.fillStyle = "rgba(18, 22, 25, 0.72)";
            g.fillRect(0, y0, S, 1.8);
            g.fillStyle = "rgba(110, 122, 130, 0.15)";
            g.fillRect(0, y0 + 2, S, 1.2);

            // Staggered vertical formwork joint
            const vx = (row % 2 === 0 ? 128 : 64);
            g.fillStyle = "rgba(18, 22, 25, 0.55)";
            g.fillRect(vx, y0, 1.6, panelH);
            if (row % 2 === 1) {
                g.fillRect(192, y0, 1.6, panelH);
            }

            // Tie-rod pinholes with tiny drip stain
            const pinXs = row % 2 === 0 ? [28, 100, 156, 228] : [24, 96, 160, 224];
            for (let p = 0; p < pinXs.length; p++) {
                const px = pinXs[p];
                const py = y0 + 18;
                g.fillStyle = "rgba(14, 18, 21, 0.22)";
                g.fillRect(px - 1, py + 2, 2.2, 14 + rand() * 14);
                g.fillStyle = "#161b1e";
                g.beginPath();
                g.arc(px, py, 2.1, 0, Math.PI * 2);
                g.fill();
            }
        }

        // Occasional dark steel hex-mesh / rebar reinforcement panel embedded in concrete
        const rx = 140;
        const ry = 138;
        const rw = 96;
        const rh = 44;
        g.fillStyle = PAL.rebarPanel;
        g.fillRect(rx, ry, rw, rh);
        g.strokeStyle = "#101417";
        g.lineWidth = 1.6;
        g.strokeRect(rx, ry, rw, rh);
        g.strokeStyle = "rgba(72, 84, 92, 0.35)";
        g.lineWidth = 0.9;
        const hexR = 6;
        const dx = hexR * 1.5;
        const dy = hexR * Math.sqrt(3);
        g.save();
        g.beginPath();
        g.rect(rx + 2, ry + 2, rw - 4, rh - 4);
        g.clip();
        g.beginPath();
        for (let hx = rx; hx < rx + rw + dx; hx += dx) {
            const colIdx = Math.round((hx - rx) / dx);
            const offY = (colIdx % 2) * (dy * 0.5);
            for (let hy = ry - dy; hy < ry + rh + dy; hy += dy) {
                const cy = hy + offY;
                for (let k = 0; k < 6; k++) {
                    const a0 = (Math.PI / 3) * k;
                    const a1 = (Math.PI / 3) * (k + 1);
                    if (k === 0) g.moveTo(hx + Math.cos(a0) * hexR, cy + Math.sin(a0) * hexR);
                    g.lineTo(hx + Math.cos(a1) * hexR, cy + Math.sin(a1) * hexR);
                }
            }
        }
        g.stroke();
        g.restore();

        // Subtle vertical rainwater streaks
        for (let i = 0; i < 34; i++) {
            const sx = rand() * S;
            const sy = rand() * S;
            const sh = 24 + rand() * 72;
            g.fillStyle = rand() < 0.7 ? "rgba(15, 20, 23, 0.16)" : "rgba(105, 118, 125, 0.08)";
            g.fillRect(sx, sy, 1.2 + rand() * 2.2, sh);
        }

        // Pitted aggregate speckle noise
        for (let i = 0; i < 420; i++) {
            const px = rand() * S;
            const py = rand() * S;
            const sz = 0.8 + rand() * 1.9;
            g.fillStyle = rand() < 0.65 ? "rgba(14, 18, 20, 0.36)" : "rgba(122, 134, 140, 0.18)";
            g.fillRect(px, py, sz, sz);
        }

        // Hand-inked hairline cracks (#161b1e)
        g.strokeStyle = PAL.concCrack;
        g.lineWidth = 1.05;
        for (let i = 0; i < 10; i++) {
            let x = rand() * S;
            let y = rand() * S;
            g.beginPath();
            g.moveTo(x, y);
            const segs = 3 + Math.floor(rand() * 3);
            for (let s = 0; s < segs; s++) {
                x += (rand() - 0.5) * 24;
                y += (rand() - 0.25) * 20;
                g.lineTo(x, y);
            }
            g.stroke();
        }

        return c;
    }

    function buildDynamicBlockTile(variant) {
        const S = 128;
        const c = makeCanvas(S, S);
        const g = c.getContext("2d");
        const rand = mulberry32(91200 + variant * 57);

        if (variant === 0) {
            // Weathered galvanized steel crate / utility box
            const bg = g.createLinearGradient(0, 0, 0, S);
            bg.addColorStop(0, "#505a61");
            bg.addColorStop(0.5, "#3d464c");
            bg.addColorStop(1, "#2a3136");
            g.fillStyle = bg;
            g.fillRect(0, 0, S, S);

            // Recessed panel
            g.fillStyle = "#31393e";
            g.fillRect(14, 14, S - 28, S - 28);
            g.strokeStyle = PAL.ink;
            g.lineWidth = 1.8;
            g.strokeRect(14, 14, S - 28, S - 28);

            // Diagonal reinforcement rib
            g.strokeStyle = "#4c565d";
            g.lineWidth = 6;
            g.beginPath();
            g.moveTo(20, 20);
            g.lineTo(S - 20, S - 20);
            g.stroke();
            g.strokeStyle = PAL.ink;
            g.lineWidth = 1.4;
            g.beginPath();
            g.moveTo(16, 22);
            g.lineTo(S - 22, S - 16);
            g.moveTo(22, 16);
            g.lineTo(S - 16, S - 22);
            g.stroke();

            // Corner rivets
            g.fillStyle = "#161b1f";
            const pts = [[8, 8], [S - 8, 8], [8, S - 8], [S - 8, S - 8]];
            for (let i = 0; i < pts.length; i++) {
                g.beginPath();
                g.arc(pts[i][0], pts[i][1], 2.5, 0, Math.PI * 2);
                g.fill();
            }
        } else {
            // Chipped reinforced concrete barrier block with thin hazard strip
            g.fillStyle = "#414a4f";
            g.fillRect(0, 0, S, S);
            for (let i = 0; i < 90; i++) {
                g.fillStyle = rand() < 0.6 ? "rgba(18, 22, 25, 0.3)" : "rgba(120, 132, 138, 0.16)";
                g.fillRect(rand() * S, rand() * S, 2, 2);
            }
            // Subtle yellow/black hazard trim band along top
            g.save();
            g.beginPath();
            g.rect(4, 4, S - 8, 12);
            g.clip();
            g.fillStyle = PAL.hazardYellow;
            g.fillRect(4, 4, S - 8, 12);
            g.fillStyle = PAL.hazardBlack;
            for (let sx = -16; sx < S + 16; sx += 18) {
                g.beginPath();
                g.moveTo(sx, 16);
                g.lineTo(sx + 8, 16);
                g.lineTo(sx + 16, 4);
                g.lineTo(sx + 8, 4);
                g.closePath();
                g.fill();
            }
            g.restore();
            g.strokeStyle = PAL.ink;
            g.lineWidth = 1.6;
            g.strokeRect(4, 4, S - 8, 12);
        }

        g.strokeStyle = PAL.ink;
        g.lineWidth = 3.2;
        g.strokeRect(1.5, 1.5, S - 3, S - 3);
        return c;
    }

    function ensureTiles() {
        if (!concreteTile) concreteTile = buildConcreteTile();
    }

    function getBlockTileCanvases() {
        if (blockTiles) return blockTiles;
        blockTiles = [buildDynamicBlockTile(0), buildDynamicBlockTile(1), buildDynamicBlockTile(0)];
        return blockTiles;
    }

    // ---------- Terraria-Style 4-Block Interior Depth Fog (#090c0e) ----------
    const fogCache = {
        sig: "",
        canvas: null,
        minX: 0,
        minY: 0,
        width: 0,
        height: 0,
        cell: 56,
    };

    function mapSignature(mapList) {
        let s = `${mapList.length}|`;
        const step = Math.max(1, Math.floor(mapList.length / 28));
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

        const cols = Math.max(4, Math.min(320, Math.ceil((maxX - minX) / CELL)));
        const rows = Math.max(4, Math.min(220, Math.ceil((maxY - minY) / CELL)));
        const stepX = (maxX - minX) / cols;
        const stepY = (maxY - minY) / rows;

        const total = cols * rows;
        const solid = new Uint8Array(total);
        const dist = new Uint8Array(total);
        dist.fill(255);
        const queue = new Int32Array(total);
        let qHead = 0, qTail = 0;

        const pt = { x: 0, y: 0 };
        for (let r = 0; r < rows; r++) {
            pt.y = minY + (r + 0.5) * stepY;
            const rowOff = r * cols;
            for (let c = 0; c < cols; c++) {
                pt.x = minX + (c + 0.5) * stepX;
                const idx = rowOff + c;
                if (Matter.Query.point(mapList, pt).length > 0) {
                    solid[idx] = 1;
                } else {
                    dist[idx] = 0;
                    queue[qTail++] = idx;
                }
            }
        }

        const dirs = [-1, 1, -cols, cols];
        while (qHead < qTail) {
            const idx = queue[qHead++];
            const nd = dist[idx] + 1;
            if (nd > 5) continue;
            const c = idx % cols;
            const r = (idx / cols) | 0;
            for (let d = 0; d < 4; d++) {
                if (d === 0 && c === 0) continue;
                if (d === 1 && c === cols - 1) continue;
                if (d === 2 && r === 0) continue;
                if (d === 3 && r === rows - 1) continue;
                const ni = idx + dirs[d];
                if (nd < dist[ni]) {
                    dist[ni] = nd;
                    queue[qTail++] = ni;
                }
            }
        }

        // 4-block falloff: outer 1 block 0%, then 28%, 55%, 80%, 96% (#090c0e)
        const alphaByDepth = [0, 0, 71, 140, 204, 245];
        const fc = makeCanvas(cols, rows);
        const fg = fc.getContext("2d");
        const img = fg.createImageData(cols, rows);
        const data = img.data;
        for (let i = 0; i < total; i++) {
            if (!solid[i]) continue;
            const a = alphaByDepth[Math.min(5, dist[i])];
            const o = i * 4;
            data[o] = 9;      // #09
            data[o + 1] = 12; // #0c
            data[o + 2] = 14; // #0e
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
        chunkSize: 1024,
        pad: 132, // Generous padding for rooftop antenna masts & underside trusses
        chunks: null,
        liveBeacons: [],
    };

    function invalidateTerrain() {
        terrainCache.sig = "";
        terrainCache.chunks = null;
        terrainCache.liveBeacons = [];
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
        const liveBeacons = [];

        function getOrCreateChunk(cx, cy) {
            const key = `${cx},${cy}`;
            let ch = chunks.get(key);
            if (!ch) {
                ch = {
                    cx,
                    cy,
                    minX: cx * CS,
                    minY: cy * CS,
                    bodies: [],
                    rimSegs: [],
                    topSpans: [],
                    botSpans: [],
                    sideSpans: [],
                    canvas: null,
                    bakedDetail: null,
                };
                chunks.set(key, ch);
            }
            return ch;
        }

        // Assign bodies to overlapping chunks (including padding margin)
        for (let i = 0; i < mapList.length; i++) {
            const body = mapList[i];
            if (!body || !body.bounds) continue;
            const b = body.bounds;
            const cMinX = Math.floor((b.min.x - pad) / CS);
            const cMaxX = Math.floor((b.max.x + pad) / CS);
            const cMinY = Math.floor((b.min.y - pad) / CS);
            const cMaxY = Math.floor((b.max.y + pad) / CS);
            for (let cx = cMinX; cx <= cMaxX; cx++) {
                for (let cy = cMinY; cy <= cMaxY; cy++) {
                    getOrCreateChunk(cx, cy).bodies.push(body);
                }
            }
        }

        // Extract true exterior-only edges filtered with Matter.Query.point (6px & 2px)
        const SUB_STEP = 44;
        for (let bi = 0; bi < mapList.length; bi++) {
            const body = mapList[bi];
            if (!body) continue;
            const parts = getPolygonParts(body);
            for (let pi = 0; pi < parts.length; pi++) {
                const verts = parts[pi].vertices;
                if (!verts || verts.length < 3) continue;
                const area = signedArea(verts);
                const cwSign = area >= 0 ? 1 : -1;

                for (let vi = 0; vi < verts.length; vi++) {
                    const a = verts[vi];
                    const b = verts[(vi + 1) % verts.length];
                    const dx = b.x - a.x;
                    const dy = b.y - a.y;
                    const len = Math.hypot(dx, dy);
                    if (len < 2) continue;

                    // Outward normal (in screen coords y-down, CW area > 0 -> outward is (dy, -dx))
                    const nx = (dy / len) * cwSign;
                    const ny = (-dx / len) * cwSign;

                    const steps = Math.max(1, Math.ceil(len / SUB_STEP));
                    let runStart = -1;

                    const flushRun = (sIdx, eIdx) => {
                        const t0 = sIdx / steps;
                        const t1 = eIdx / steps;
                        const x0 = a.x + dx * t0;
                        const y0 = a.y + dy * t0;
                        const x1 = a.x + dx * t1;
                        const y1 = a.y + dy * t1;
                        const segLen = Math.hypot(x1 - x0, y1 - y0);
                        if (segLen < 3) return;

                        // Normalize top/bottom spans left-to-right for deterministic decoration
                        let lx0 = x0, ly0 = y0, lx1 = x1, ly1 = y1;
                        if (lx1 < lx0) {
                            lx0 = x1; ly0 = y1; lx1 = x0; ly1 = y0;
                        }
                        const seg = { x0: lx0, y0: ly0, x1: lx1, y1: ly1, nx, ny, len: segLen };

                        const sMinX = Math.min(x0, x1) - pad;
                        const sMaxX = Math.max(x0, x1) + pad;
                        const sMinY = Math.min(y0, y1) - pad;
                        const sMaxY = Math.max(y0, y1) + pad;
                        const cMinX = Math.floor(sMinX / CS);
                        const cMaxX = Math.floor(sMaxX / CS);
                        const cMinY = Math.floor(sMinY / CS);
                        const cMaxY = Math.floor(sMaxY / CS);

                        const isTop = ny < -0.58;
                        const isBot = ny > 0.65;
                        const isSide = !isTop && !isBot && Math.abs(nx) > 0.65;

                        // Register blinking red beacon positions for wide flat rooftop ledges
                        if (isTop && Math.abs(ny) > 0.96 && segLen >= 210) {
                            const hSeed = Math.floor(lx0 * 0.13) + Math.floor(ly0 * 0.17) * 31;
                            const count = segLen > 520 ? 2 : 1;
                            for (let k = 0; k < count; k++) {
                                const rPick = hash2(hSeed, k, 701);
                                if (rPick < 0.62) {
                                    const frac = count === 1 ? (0.28 + hash2(hSeed, k, 702) * 0.44) : (k === 0 ? 0.24 : 0.74);
                                    const mx = lx0 + (lx1 - lx0) * frac;
                                    const my = ly0 + (ly1 - ly0) * frac;
                                    // Ensure headroom above antenna mast
                                    if (Matter.Query.point(mapList, { x: mx, y: my - 90 }).length === 0) {
                                        const mastH = 74 + Math.round(hash2(hSeed, k, 703) * 30);
                                        liveBeacons.push({
                                            x: mx,
                                            y: my - mastH,
                                            phase: hash2(hSeed, k, 704) * Math.PI * 2,
                                        });
                                    }
                                }
                            }
                        }

                        for (let cx = cMinX; cx <= cMaxX; cx++) {
                            for (let cy = cMinY; cy <= cMaxY; cy++) {
                                const ch = chunks.get(`${cx},${cy}`);
                                if (!ch) continue;
                                ch.rimSegs.push(seg);
                                if (isTop) ch.topSpans.push(seg);
                                else if (isBot) ch.botSpans.push(seg);
                                else if (isSide) ch.sideSpans.push(seg);
                            }
                        }
                    };

                    for (let s = 0; s < steps; s++) {
                        const tm = (s + 0.5) / steps;
                        const mx = a.x + dx * tm;
                        const my = a.y + dy * tm;
                        // Filter out shared interior seams with both 6px and 2px outward samples
                        const blocked =
                            isPointInOtherBody(mapList, body, mx + nx * 6, my + ny * 6) ||
                            isPointInOtherBody(mapList, body, mx + nx * 2, my + ny * 2);
                        if (!blocked) {
                            if (runStart === -1) runStart = s;
                        } else if (runStart !== -1) {
                            flushRun(runStart, s);
                            runStart = -1;
                        }
                    }
                    if (runStart !== -1) flushRun(runStart, steps);
                }
            }
        }

        terrainCache.chunks = chunks;
        terrainCache.liveBeacons = liveBeacons;
    }

    // ---------- Rooftop Non-Colliding Props (Strict 2D Orthographic) ----------
    function drawHVACUnit(g, x, y, w, h) {
        g.save();
        // Base rubber mounting feet
        g.fillStyle = "#161b1f";
        g.fillRect(x + 4, y - 3, 7, 3);
        g.fillRect(x + w - 11, y - 3, 7, 3);

        const topY = y - h - 2;
        const bg = g.createLinearGradient(x, topY, x, y - 2);
        bg.addColorStop(0, PAL.hvacHi);
        bg.addColorStop(0.25, PAL.hvacBody);
        bg.addColorStop(1, PAL.hvacDark);
        g.fillStyle = bg;
        g.fillRect(x, topY, w, h);

        // Top overhanging lid lip
        g.fillStyle = "#6e7a82";
        g.fillRect(x - 1.5, topY - 2, w + 3, 4);
        g.strokeStyle = PAL.ink;
        g.lineWidth = 1.8;
        g.strokeRect(x, topY, w, h);
        g.strokeRect(x - 1.5, topY - 2, w + 3, 4);

        // Circular fan grille on left side
        const fanR = Math.min(h * 0.36, w * 0.24);
        const fcx = x + w * 0.34;
        const fcy = topY + h * 0.53;
        g.fillStyle = "#1a2024";
        g.beginPath();
        g.arc(fcx, fcy, fanR, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = PAL.ink;
        g.lineWidth = 1.6;
        g.stroke();

        // Fan blades
        g.fillStyle = "#2f383e";
        for (let b = 0; b < 4; b++) {
            const ang = b * (Math.PI * 0.5) + 0.35;
            g.beginPath();
            g.moveTo(fcx, fcy);
            g.arc(fcx, fcy, fanR * 0.85, ang, ang + 0.55);
            g.closePath();
            g.fill();
        }
        // Concentric grille rings & crossbars
        g.strokeStyle = "#5c676e";
        g.lineWidth = 0.9;
        g.beginPath();
        g.arc(fcx, fcy, fanR * 0.62, 0, Math.PI * 2);
        g.moveTo(fcx - fanR, fcy);
        g.lineTo(fcx + fanR, fcy);
        g.moveTo(fcx, fcy - fanR);
        g.lineTo(fcx, fcy + fanR);
        g.stroke();
        g.fillStyle = "#252c31";
        g.beginPath();
        g.arc(fcx, fcy, fanR * 0.24, 0, Math.PI * 2);
        g.fill();

        // Right-side dark louver vents
        const lx = x + w * 0.68;
        const lw = w * 0.24;
        g.fillStyle = "#1a2024";
        for (let ly = topY + 6; ly < y - 8; ly += 4.5) {
            g.fillRect(lx, ly, lw, 2.2);
        }

        // Subtle weathering moss bit at bottom corner
        g.fillStyle = PAL.mossDark;
        g.beginPath();
        g.arc(x + 3, y - 3, 4.5, 0, Math.PI * 2);
        g.arc(x + 9, y - 2, 3.2, 0, Math.PI * 2);
        g.fill();

        g.restore();
    }

    function drawCellularMast(g, cx, baseY, mastH) {
        g.save();
        // Bolted base plate
        g.fillStyle = "#2d353b";
        g.strokeStyle = PAL.ink;
        g.lineWidth = 1.8;
        g.fillRect(cx - 11, baseY - 5, 22, 5);
        g.strokeRect(cx - 11, baseY - 5, 22, 5);

        // Central galvanized pole
        const pg = g.createLinearGradient(cx - 3.5, 0, cx + 3.5, 0);
        pg.addColorStop(0, "#68747c");
        pg.addColorStop(0.5, "#424c52");
        pg.addColorStop(1, "#20262a");
        g.fillStyle = pg;
        g.fillRect(cx - 3.2, baseY - mastH, 6.4, mastH - 4);
        g.strokeRect(cx - 3.2, baseY - mastH, 6.4, mastH - 4);

        // Upper mounting crossbar
        const barY = baseY - mastH + 22;
        g.fillStyle = "#313a40";
        g.fillRect(cx - 22, barY - 2, 44, 4);
        g.strokeRect(cx - 22, barY - 2, 44, 4);

        // Side rectangular cellular sector antennas
        const sectors = [
            { x: cx - 23, y: barY - 12, w: 8, h: 28 },
            { x: cx + 15, y: barY - 10, w: 8, h: 26 },
        ];
        for (let i = 0; i < sectors.length; i++) {
            const s = sectors[i];
            g.fillStyle = "#5c6870";
            g.fillRect(s.x, s.y, s.w, s.h);
            g.strokeRect(s.x, s.y, s.w, s.h);
            g.fillStyle = "#818e96";
            g.fillRect(s.x + 1, s.y + 1, 2.2, s.h - 2);
        }

        // Small drum microwave dish mid-mast
        const dy = baseY - mastH * 0.48;
        g.fillStyle = "#485259";
        g.beginPath();
        g.arc(cx - 9, dy, 6.5, 0, Math.PI * 2);
        g.fill();
        g.stroke();
        g.fillStyle = "#6c7880";
        g.beginPath();
        g.arc(cx - 10.5, dy - 1.5, 2.5, 0, Math.PI * 2);
        g.fill();

        // Lower junction collar & tiny coiled cable
        g.fillStyle = "#2b3338";
        g.fillRect(cx + 3, baseY - 26, 7, 11);
        g.strokeRect(cx + 3, baseY - 26, 7, 11);

        // Static red beacon bulb housing at tip (live animated glow drawn in drawTerrain)
        g.fillStyle = PAL.beaconRed;
        g.beginPath();
        g.arc(cx, baseY - mastH, 2.8, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = PAL.ink;
        g.lineWidth = 1.2;
        g.stroke();

        g.restore();
    }

    function drawSatelliteDish(g, cx, baseY, flip) {
        g.save();
        g.translate(cx, baseY);
        if (flip) g.scale(-1, 1);

        // Tripod mounting bracket
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.6;
        g.beginPath();
        g.moveTo(-9, 0);
        g.lineTo(0, -14);
        g.lineTo(9, 0);
        g.moveTo(0, 0);
        g.lineTo(0, -16);
        g.stroke();

        // Parabolic dish profile (flat 2D side silhouette)
        g.translate(0, -18);
        g.rotate(-0.62);
        g.fillStyle = "#5b666e";
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.0;
        g.beginPath();
        g.ellipse(0, 0, 15, 7, 0, 0, Math.PI);
        g.closePath();
        g.fill();
        g.stroke();

        // Inner dish light highlight
        g.fillStyle = "#7a8790";
        g.beginPath();
        g.ellipse(0, 0, 14, 3.2, 0, 0, Math.PI * 2);
        g.fill();
        g.stroke();

        // LNB feed horn arm
        g.lineWidth = 1.6;
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(0, -15);
        g.moveTo(-8, 0);
        g.lineTo(0, -13);
        g.moveTo(8, 0);
        g.lineTo(0, -13);
        g.stroke();
        g.fillStyle = "#2b3238";
        g.fillRect(-2.5, -18, 5, 5);
        g.strokeRect(-2.5, -18, 5, 5);

        g.restore();
    }

    function drawJunctionBox(g, x, y) {
        g.save();
        const w = 18;
        const h = 22;
        g.fillStyle = PAL.rustBox;
        g.strokeStyle = PAL.ink;
        g.lineWidth = 1.8;
        g.fillRect(x, y - h, w, h);
        g.strokeRect(x, y - h, w, h);
        g.fillStyle = PAL.rustHi;
        g.fillRect(x + 2, y - h + 2, w - 4, 4);
        // Latch & hazard sticker
        g.fillStyle = PAL.hazardYellow;
        g.fillRect(x + 5, y - h + 9, 6, 5);
        g.fillStyle = "#181d21";
        g.fillRect(x + w - 4, y - h + 10, 2, 5);
        // Short conduit stub
        g.fillStyle = "#313a40";
        g.fillRect(x + 4, y - h - 7, 3.5, 7);
        g.strokeRect(x + 4, y - h - 7, 3.5, 7);
        g.restore();
    }

    // ---------- Strict Flat 2D Orthographic Top Cap, Hazard Trim, Moss & Puddles ----------
    function drawTopSurfaceCap(g, span, mapList) {
        const dx = span.x1 - span.x0;
        const dy = span.y1 - span.y0;
        const len = span.len;
        if (len < 6) return;
        const ang = Math.atan2(dy, dx);
        const isFlat = Math.abs(span.ny) > 0.96;
        const seed = Math.floor(span.x0 * 0.13) + Math.floor(span.y0 * 0.17) * 31;

        // Non-colliding rooftop props along wide flat exterior ledges (drawn behind grass tips)
        if (isFlat && len >= 96) {
            // Cellular antenna mast (matches liveBeacons positions exactly)
            if (len >= 210) {
                const count = len > 520 ? 2 : 1;
                for (let k = 0; k < count; k++) {
                    const rPick = hash2(seed, k, 701);
                    if (rPick < 0.62) {
                        const frac = count === 1 ? (0.28 + hash2(seed, k, 702) * 0.44) : (k === 0 ? 0.24 : 0.74);
                        const mx = span.x0 + dx * frac;
                        const my = span.y0 + dy * frac;
                        if (Matter.Query.point(mapList, { x: mx, y: my - 90 }).length === 0) {
                            const mastH = 74 + Math.round(hash2(seed, k, 703) * 30);
                            drawCellularMast(g, mx, my, mastH);
                        }
                    }
                }
            }
            // HVAC / AC unit
            if (len >= 130 && hash2(seed, 1, 710) < 0.68) {
                const hFrac = 0.14 + hash2(seed, 2, 711) * 0.68;
                const hx = span.x0 + dx * hFrac;
                const hy = span.y0;
                const hw = 38 + Math.round(hash2(seed, 3, 712) * 14);
                const hh = 26 + Math.round(hash2(seed, 4, 713) * 8);
                if (hx > span.x0 + 14 && hx + hw < span.x1 - 14 &&
                    Matter.Query.point(mapList, { x: hx + hw * 0.5, y: hy - hh - 10 }).length === 0) {
                    drawHVACUnit(g, hx, hy, hw, hh);
                }
            }
            // Small parabolic satellite dish
            if (len >= 170 && hash2(seed, 5, 720) < 0.56) {
                const sFrac = hash2(seed, 6, 721) < 0.5 ? 0.14 : 0.84;
                const sx = span.x0 + dx * sFrac;
                const sy = span.y0;
                if (Matter.Query.point(mapList, { x: sx, y: sy - 38 }).length === 0) {
                    drawSatelliteDish(g, sx, sy, sFrac > 0.5);
                }
            }
            // Rusted junction box
            if (len >= 260 && hash2(seed, 7, 730) < 0.55) {
                const jx = span.x0 + dx * (0.42 + hash2(seed, 8, 731) * 0.25);
                if (Matter.Query.point(mapList, { x: jx + 9, y: span.y0 - 30 }).length === 0) {
                    drawJunctionBox(g, jx, span.y0);
                }
            }
        }

        g.save();
        g.translate(span.x0, span.y0);
        g.rotate(ang);

        const lipH = 12;
        const hazH = 7.5;

        // 1. Weathered concrete slab lip (#4a5358, strictly flat 2D orthographic band)
        const lg = g.createLinearGradient(0, 0, 0, lipH);
        lg.addColorStop(0, PAL.concLipHi);
        lg.addColorStop(0.35, PAL.concLip);
        lg.addColorStop(1, "#353d42");
        g.fillStyle = lg;
        g.fillRect(0, 0, len, lipH);

        // Expansion joint seams along concrete slab lip
        g.strokeStyle = "rgba(11, 14, 18, 0.72)";
        g.lineWidth = 1.4;
        for (let jx = 54; jx < len - 18; jx += 58 + Math.floor(hash2(seed, jx, 740) * 32)) {
            g.beginPath();
            g.moveTo(jx, 0);
            g.lineTo(jx + (hash2(seed, jx, 741) - 0.5) * 3, lipH);
            g.stroke();
        }

        // 2. Yellow-and-black diagonal hazard stripe band (#c99a2e / #14181c, tucked under slab lip)
        if (len >= 24) {
            g.save();
            g.beginPath();
            g.rect(0, lipH, len, hazH);
            g.clip();

            g.fillStyle = PAL.hazardYellow;
            g.fillRect(0, lipH, len, hazH);
            // Subtle sunlit top highlight on yellow paint
            g.fillStyle = PAL.hazardYellowHi;
            g.fillRect(0, lipH, len, 2);

            g.fillStyle = PAL.hazardBlack;
            const stripePeriod = 18;
            for (let sx = -stripePeriod; sx < len + stripePeriod; sx += stripePeriod) {
                g.beginPath();
                g.moveTo(sx, lipH + hazH);
                g.lineTo(sx + 9, lipH + hazH);
                g.lineTo(sx + 16, lipH);
                g.lineTo(sx + 7, lipH);
                g.closePath();
                g.fill();
            }

            // Light weathering scuffs over hazard stripes
            for (let sc = 0; sc < len; sc += 32) {
                if (hash2(seed, sc, 745) < 0.42) {
                    g.fillStyle = "rgba(42, 49, 53, 0.48)";
                    g.fillRect(sc + 4, lipH + 1, 6 + hash2(seed, sc, 746) * 8, hazH - 2);
                }
            }
            g.restore();

            // Crisp ink borders around hazard strip
            g.strokeStyle = PAL.ink;
            g.lineWidth = 1.8;
            g.beginPath();
            g.moveTo(0, lipH);
            g.lineTo(len, lipH);
            g.moveTo(0, lipH + hazH);
            g.lineTo(len, lipH + hazH);
            g.stroke();
        }

        // Crisp upper slab ink border
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.2;
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(len, 0);
        g.stroke();

        // 3. Determine puddle intervals (on flat ledges >= 76px wide) so moss leaves open pools
        const puddles = [];
        if (isFlat && len >= 76) {
            for (let px = 28; px < len - 54; px += 92) {
                if (hash2(seed, px, 750) < 0.48) {
                    const pw = Math.min(len - px - 18, 34 + hash2(seed, px, 751) * 44);
                    if (pw >= 26) {
                        puddles.push({ x0: px, x1: px + pw });
                        px += pw * 0.7;
                    }
                }
            }
        }

        const inPuddle = (x) => {
            for (let i = 0; i < puddles.length; i++) {
                if (x >= puddles[i].x0 - 3 && x <= puddles[i].x1 + 3) return true;
            }
            return false;
        };

        // 4. Flat reflective rainwater puddles (#6c8899 + #a8c5d6 sky reflection)
        for (let i = 0; i < puddles.length; i++) {
            const pd = puddles[i];
            const pw = pd.x1 - pd.x0;
            g.fillStyle = PAL.puddleDeep;
            g.beginPath();
            g.roundRect(pd.x0, -2.2, pw, 5.2, 2.5);
            g.fill();

            g.fillStyle = PAL.puddleBase;
            g.beginPath();
            g.roundRect(pd.x0 + 2, -2.5, pw - 4, 3.6, 1.8);
            g.fill();

            // Crisp pale sky highlight streaks
            g.fillStyle = PAL.puddleHi;
            g.fillRect(pd.x0 + pw * 0.14, -2.0, pw * 0.34, 1.4);
            g.fillRect(pd.x0 + pw * 0.62, -1.8, pw * 0.18, 1.2);

            g.strokeStyle = PAL.ink;
            g.lineWidth = 1.4;
            g.beginPath();
            g.moveTo(pd.x0, 0.5);
            g.lineTo(pd.x0 + pw, 0.5);
            g.stroke();
        }

        // 5. Overgrown wild olive-moss cushions & ragged grass blades
        const step = 11;
        for (let mx = 2; mx < len - 4; mx += step) {
            if (inPuddle(mx + step * 0.5)) continue;
            const r = hash2(seed, mx, 760);
            if (r < 0.18) continue; // Expose occasional bare weathered concrete patches

            const mw = Math.min(len - mx, step + 6 + hash2(seed, mx, 761) * 8);
            const mh = 3.5 + hash2(seed, mx, 762) * 5.0;

            // Moss cushion dark base with crisp ink outline
            g.fillStyle = PAL.mossDark;
            g.strokeStyle = PAL.ink;
            g.lineWidth = 1.7;
            g.beginPath();
            g.moveTo(mx, 2.5);
            g.quadraticCurveTo(mx + mw * 0.25, -mh, mx + mw * 0.52, -mh * 0.78);
            g.quadraticCurveTo(mx + mw * 0.8, -mh * 1.05, mx + mw, 2.5);
            // Occasional overhanging moss drape dipping over the concrete lip
            if (hash2(seed, mx, 763) < 0.28) {
                const drape = 6 + hash2(seed, mx, 764) * 11;
                g.quadraticCurveTo(mx + mw * 0.65, drape, mx + mw * 0.38, drape * 0.65);
                g.quadraticCurveTo(mx + mw * 0.18, 4, mx, 2.5);
            } else {
                g.lineTo(mx, 2.5);
            }
            g.closePath();
            g.fill();
            g.stroke();

            // Midtone olive cushion highlight
            g.fillStyle = PAL.mossMid;
            g.beginPath();
            g.ellipse(mx + mw * 0.48, -mh * 0.35, mw * 0.36, mh * 0.42, 0, Math.PI, Math.PI * 2);
            g.fill();

            // Ragged wild grass blades sprouting upward
            const blades = 2 + Math.floor(hash2(seed, mx, 765) * 3);
            for (let b = 0; b < blades; b++) {
                const bx = mx + (b + 0.5) * (mw / blades);
                const bh = 6 + hash2(seed, mx + b * 7, 766) * 12;
                const lean = (hash2(seed, mx + b * 13, 767) - 0.46) * 10;

                g.strokeStyle = PAL.ink;
                g.lineWidth = 2.6;
                g.lineCap = "round";
                g.beginPath();
                g.moveTo(bx, -1);
                g.quadraticCurveTo(bx + lean * 0.4, -bh * 0.6, bx + lean, -bh);
                g.stroke();

                g.strokeStyle = b % 2 === 0 ? PAL.mossLight : PAL.mossMid;
                g.lineWidth = 1.25;
                g.stroke();
            }
        }

        g.restore();
    }

    // ---------- Exposed Underside I-Beams, Trusses, Flanged Pipes & Dangling Cables ----------
    function drawUndersideHardware(g, span, mapList) {
        const dx = span.x1 - span.x0;
        const dy = span.y1 - span.y0;
        const len = span.len;
        if (len < 22) return;
        const isFlat = Math.abs(span.ny) > 0.94;
        if (!isFlat) return;

        const seed = Math.floor(span.x0 * 0.19) + Math.floor(span.y0 * 0.23) * 37;
        const y = span.y0;

        g.save();
        // 1. Structural steel I-beam flange directly beneath floating overhang
        const beamH = 12;
        g.fillStyle = PAL.ibeam;
        g.fillRect(span.x0, y, len, beamH);
        // Upper and lower flange lips
        g.fillStyle = PAL.ibeamHi;
        g.fillRect(span.x0, y, len, 3);
        g.fillRect(span.x0, y + beamH - 3, len, 3);
        g.strokeStyle = PAL.ibeamInk;
        g.lineWidth = 1.8;
        g.strokeRect(span.x0, y, len, beamH);

        // Vertical web stiffeners & rivets along I-beam
        for (let rx = span.x0 + 26; rx < span.x1 - 14; rx += 42) {
            g.fillStyle = "#12161a";
            g.fillRect(rx, y + 3, 3, beamH - 6);
            g.fillStyle = "#48545c";
            g.fillRect(rx - 7, y + beamH * 0.5 - 1, 2, 2);
            g.fillRect(rx + 8, y + beamH * 0.5 - 1, 2, 2);
        }

        // 2. Check open space below before adding deeper underside truss / pipes / cables
        const midX = (span.x0 + span.x1) * 0.5;
        const hasDropRoom = Matter.Query.point(mapList, { x: midX, y: y + 48 }).length === 0;
        if (hasDropRoom && len >= 140 && hash2(seed, 1, 801) < 0.62) {
            // X-braced underside steel truss
            const margin = Math.min(24, len * 0.1);
            drawXTrussHorizontal(g, span.x0 + margin, y + beamH, len - margin * 2, 16, 22, PAL.ibeam, PAL.ibeamInk);
        }

        // 3. Hanging flanged water pipe underneath overhang
        if (hasDropRoom && len >= 110 && hash2(seed, 2, 810) < 0.72) {
            const pStart = span.x0 + 16 + hash2(seed, 3, 811) * Math.min(40, len * 0.15);
            const pEnd = span.x1 - 16 - hash2(seed, 4, 812) * Math.min(40, len * 0.15);
            if (pEnd - pStart > 50) {
                const py = y + beamH + 14;
                const pr = 4.2;
                // Hanger brackets up to I-beam
                g.strokeStyle = PAL.ibeamInk;
                g.lineWidth = 2.0;
                for (let hx = pStart + 18; hx < pEnd - 12; hx += 64) {
                    g.beginPath();
                    g.moveTo(hx, y + beamH);
                    g.lineTo(hx, py - pr);
                    g.stroke();
                }
                // Pipe barrel
                const pg = g.createLinearGradient(0, py - pr, 0, py + pr);
                pg.addColorStop(0, PAL.pipeHi);
                pg.addColorStop(0.5, PAL.pipe);
                pg.addColorStop(1, "#14181c");
                g.fillStyle = pg;
                g.fillRect(pStart, py - pr, pEnd - pStart, pr * 2);
                g.strokeStyle = PAL.ibeamInk;
                g.lineWidth = 1.6;
                g.strokeRect(pStart, py - pr, pEnd - pStart, pr * 2);
                // Bolted pipe flanges
                for (let fx = pStart + 38; fx < pEnd - 24; fx += 78) {
                    g.fillStyle = "#364047";
                    g.fillRect(fx - 2.5, py - pr - 2.5, 5, pr * 2 + 5);
                    g.strokeRect(fx - 2.5, py - pr - 2.5, 5, pr * 2 + 5);
                }
                // Vertical elbow returns up into slab
                g.fillStyle = PAL.pipe;
                g.fillRect(pStart - pr, y + beamH, pr * 2, py - (y + beamH) + pr * 0.5);
                g.strokeRect(pStart - pr, y + beamH, pr * 2, py - (y + beamH) + pr * 0.5);
                g.fillRect(pEnd - pr, y + beamH, pr * 2, py - (y + beamH) + pr * 0.5);
                g.strokeRect(pEnd - pr, y + beamH, pr * 2, py - (y + beamH) + pr * 0.5);
            }
        }

        // 4. Sagging multi-strand power cables & dangling cut wires
        if (hasDropRoom && len >= 70) {
            const loopCount = Math.min(3, Math.floor(len / 130) + 1);
            for (let l = 0; l < loopCount; l++) {
                if (hash2(seed, l, 820) > 0.72) continue;
                const x0 = span.x0 + (l / loopCount) * len + 10;
                const x1 = Math.min(span.x1 - 10, x0 + 62 + hash2(seed, l, 821) * 78);
                if (x1 - x0 < 34) continue;
                const sag = 18 + hash2(seed, l, 822) * 26;
                drawCatenaryCable(g, x0, y + beamH - 1, x1, y + beamH - 1, sag, 2.0, PAL.cable);
                if (hash2(seed, l, 823) < 0.65) {
                    drawCatenaryCable(g, x0 + 6, y + beamH - 1, x1 - 4, y + beamH - 1, sag + 10, 1.4, "#161c21");
                }
            }
            // Occasional dangling cut wire
            if (hash2(seed, 9, 830) < 0.45) {
                const wx = span.x0 + len * (0.25 + hash2(seed, 10, 831) * 0.5);
                const wLen = 22 + hash2(seed, 11, 832) * 32;
                g.strokeStyle = PAL.cable;
                g.lineWidth = 1.8;
                g.beginPath();
                g.moveTo(wx, y + beamH);
                g.quadraticCurveTo(wx + 6, y + beamH + wLen * 0.55, wx - 2, y + beamH + wLen);
                g.stroke();
            }
        }

        // 5. Corner gusset brackets anchoring overhang edges
        if (len >= 64) {
            const gw = 14;
            const gh = 16;
            g.fillStyle = PAL.ibeam;
            g.strokeStyle = PAL.ibeamInk;
            g.lineWidth = 1.6;
            g.beginPath();
            g.moveTo(span.x0 + 2, y + beamH);
            g.lineTo(span.x0 + 2 + gw, y + beamH);
            g.lineTo(span.x0 + 2, y + beamH + gh);
            g.closePath();
            g.fill();
            g.stroke();

            g.beginPath();
            g.moveTo(span.x1 - 2, y + beamH);
            g.lineTo(span.x1 - 2 - gw, y + beamH);
            g.lineTo(span.x1 - 2, y + beamH + gh);
            g.closePath();
            g.fill();
            g.stroke();
        }

        g.restore();
    }

    // ---------- Chunk Baking ----------
    function bakeChunkCanvas(ch, mapList, showDetail) {
        ensureTiles();
        const CS = terrainCache.chunkSize;
        const pad = terrainCache.pad;
        const c = makeCanvas(CS + pad * 2, CS + pad * 2);
        const g = c.getContext("2d");

        g.save();
        g.translate(pad - ch.minX, pad - ch.minY);

        // Unified merged silhouette Path2D of all solid map bodies in chunk
        const unified = new Path2D();
        for (let i = 0; i < ch.bodies.length; i++) {
            const parts = getPolygonParts(ch.bodies[i]);
            for (let pi = 0; pi < parts.length; pi++) {
                const verts = parts[pi].vertices;
                if (!verts || verts.length < 3) continue;
                unified.moveTo(verts[0].x, verts[0].y);
                for (let vi = 1; vi < verts.length; vi++) {
                    unified.lineTo(verts[vi].x, verts[vi].y);
                }
                unified.closePath();
            }
        }

        // 1. Seamless concrete interior fill (NO stroke on individual touching polygons)
        const pat = g.createPattern(concreteTile, "repeat");
        g.fillStyle = pat || PAL.concBase;
        g.fill(unified);

        // Tiny hairline seam-seal stroke in matching concrete base to avoid 0.5px AA cracks
        g.strokeStyle = PAL.concBase;
        g.lineWidth = 1.1;
        g.stroke(unified);

        // 2. Clipped 4-block Terraria interior depth fog (#090c0e) + subtle inner AO
        g.save();
        g.clip(unified);
        if (fogCache.canvas) {
            g.imageSmoothingEnabled = true;
            g.drawImage(
                fogCache.canvas,
                fogCache.minX,
                fogCache.minY,
                fogCache.width,
                fogCache.height
            );
        }
        // Subtle inward ambient occlusion along exterior-only rim segments
        if (ch.rimSegs.length) {
            g.lineCap = "round";
            g.strokeStyle = "rgba(9, 12, 14, 0.28)";
            g.lineWidth = 10;
            g.beginPath();
            for (let i = 0; i < ch.rimSegs.length; i++) {
                const s = ch.rimSegs[i];
                g.moveTo(s.x0, s.y0);
                g.lineTo(s.x1, s.y1);
            }
            g.stroke();
        }
        g.restore();

        // 3. Exposed exterior-only hand-inked architectural edge outlines
        if (ch.rimSegs.length) {
            g.strokeStyle = PAL.ink;
            g.lineWidth = 2.6;
            g.lineCap = "square";
            g.beginPath();
            for (let i = 0; i < ch.rimSegs.length; i++) {
                const s = ch.rimSegs[i];
                g.moveTo(s.x0, s.y0);
                g.lineTo(s.x1, s.y1);
            }
            g.stroke();
        }

        if (showDetail) {
            // Subtle pale storm-sky highlight along exposed vertical exterior walls
            if (ch.sideSpans.length) {
                g.strokeStyle = "rgba(154, 170, 180, 0.16)";
                g.lineWidth = 1.6;
                g.beginPath();
                for (let i = 0; i < ch.sideSpans.length; i++) {
                    const s = ch.sideSpans[i];
                    g.moveTo(s.x0 - s.nx * 2, s.y0);
                    g.lineTo(s.x1 - s.nx * 2, s.y1);
                }
                g.stroke();
            }

            // 4. Exposed exterior underside I-beams, X-braced trusses, flanged pipes & cables
            for (let i = 0; i < ch.botSpans.length; i++) {
                drawUndersideHardware(g, ch.botSpans[i], mapList);
            }

            // 5. Exposed exterior top concrete slab lip, hazard stripes, puddles, moss, grass & rooftop props
            for (let i = 0; i < ch.topSpans.length; i++) {
                drawTopSurfaceCap(g, ch.topSpans[i], mapList);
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
            ? simulation.draw.updateViewBounds(360)
            : null;
        const vMinX = rawVb && Number.isFinite(rawVb.left) ? rawVb.left : -16000;
        const vMaxX = rawVb && Number.isFinite(rawVb.right) ? rawVb.right : 18000;
        const vMinY = rawVb && Number.isFinite(rawVb.top) ? rawVb.top : -8000;
        const vMaxY = rawVb && Number.isFinite(rawVb.bottom) ? rawVb.bottom : 6000;

        const cMinX = Math.max(-32, Math.floor(vMinX / CS));
        const cMaxX = Math.min(32, Math.floor(vMaxX / CS));
        const cMinY = Math.max(-24, Math.floor(vMinY / CS));
        const cMaxY = Math.min(24, Math.floor(vMaxY / CS));

        let drewAny = false;
        ctx.save();
        try {
            ctx.globalAlpha = 1.0;
            ctx.shadowBlur = 0;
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
                    ctx.drawImage(
                        ch.canvas,
                        pad - 0.75, pad - 0.75, CS + 1.5, CS + 1.5,
                        ch.minX - 0.75, ch.minY - 0.75, CS + 1.5, CS + 1.5
                    );
                }
            }

            // Live blinking crimson aviation beacons atop rooftop cellular antenna masts
            if (showDetail && terrainCache.liveBeacons.length) {
                const t = (typeof levelBackdrop !== "undefined" && Number.isFinite(levelBackdrop.animTime))
                    ? levelBackdrop.animTime
                    : performance.now() * 0.001;
                for (let i = 0; i < terrainCache.liveBeacons.length; i++) {
                    const b = terrainCache.liveBeacons[i];
                    if (b.x < vMinX || b.x > vMaxX || b.y < vMinY || b.y > vMaxY) continue;
                    const pulse = 0.5 + 0.5 * Math.sin(t * 2.8 + b.phase);
                    drawBeacon(ctx, b.x, b.y, 3.0, pulse);
                }
            }
        } finally {
            ctx.restore();
            ctx.globalAlpha = 1.0;
            ctx.shadowBlur = 0;
            ctx.globalCompositeOperation = "source-over";
        }
        return drewAny;
    }

    return {
        renderBackdrop,
        drawTerrain,
        prebake,
        invalidateTerrain,
        getBlockTileCanvases,
    };
})();

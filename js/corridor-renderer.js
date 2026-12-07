// High-detail procedural 4-layer quantum-industrial corridor parallax backdrop
// and hand-inked stone-concrete terrain renderer for the "corridor" level.
// Static layers & terrain chunks are pre-rendered onto offscreen canvases at
// level load for locked 60 FPS, with strict canvas state isolation, 4-block
// Terraria interior depth fog (#06090b), Matter.Query.point (6px & 2px)
// shared-seam filtering, riveted rusted-iron walkway caps, tangled copper
// wiring scraps, glowing bioluminescent cyan mushrooms, small brass gear
// decals, underside steel gussets & vertical vent grates with condensation
// drips, and warm brown wooden crate dynamic block textures.
const corridorRenderer = (() => {
    "use strict";

    // ---------- Palette ----------
    const PAL = {
        ink: "#0a0d0f",
        seamInk: "#090d0f",
        panelDark: "#141b1e",
        panelMid: "#182024",
        panelLight: "#1c2529",
        panelHi: "#28343a",
        rivet: "#2f3d44",
        cobaltDeep: "#1d4ed8",
        cobalt: "#2563eb",
        cobaltLight: "#3b82f6",
        arcCyan: "#60a5fa",
        arcCore: "#dbeafe",
        pipeDark: "#1a2226",
        pipeMid: "#2c363b",
        pipeHi: "#48565e",
        brassLight: "#b08e58",
        brassMid: "#8c6d3f",
        brassDark: "#594322",
        brassDeep: "#382a15",
        stoneBase: "#2c3336",
        stoneAlt: "#262c2f",
        stoneHi: "#3c4549",
        stoneMortar: "#181d1f",
        depthFog: "#06090b",
        rustHi: "#7d5139",
        rustMid: "#5c3a28",
        rustDark: "#3b2317",
        copper: "#9c5a36",
        copperHi: "#c97d50",
        shroomGlow: "#64dfdf",
        shroomSpec: "#c8fff8",
        shroomStem: "#9adbd6",
        ventDark: "#14181a",
        ventSlot: "#060809",
        drip: "#a8e6e2",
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
    function drawConduit(g, x0, y0, x1, y1, r) {
        const dx = x1 - x0;
        const dy = y1 - y0;
        const len = Math.hypot(dx, dy);
        if (len < 1) return;
        const ang = Math.atan2(dy, dx);
        g.save();
        g.translate(x0, y0);
        g.rotate(ang);
        const pg = g.createLinearGradient(0, -r, 0, r);
        pg.addColorStop(0, PAL.pipeHi);
        pg.addColorStop(0.35, PAL.pipeMid);
        pg.addColorStop(1, PAL.pipeDark);
        g.fillStyle = pg;
        g.fillRect(0, -r, len, r * 2);
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.0;
        g.beginPath();
        g.moveTo(0, -r);
        g.lineTo(len, -r);
        g.moveTo(0, r);
        g.lineTo(len, r);
        g.stroke();
        g.restore();
    }

    function drawBrassGear(g, cx, cy, outerR, teeth, spokeCount, alpha) {
        const rootR = outerR * 0.84;
        const innerR = outerR * 0.66;
        const hubR = outerR * 0.24;

        g.save();
        g.translate(cx, cy);
        if (alpha !== undefined) g.globalAlpha = alpha;

        // Outer toothed silhouette
        g.beginPath();
        const step = (Math.PI * 2) / teeth;
        for (let i = 0; i < teeth; i++) {
            const a0 = i * step;
            const a1 = a0 + step * 0.16;
            const a2 = a0 + step * 0.44;
            const a3 = a0 + step * 0.60;
            const p0x = Math.cos(a0) * rootR, p0y = Math.sin(a0) * rootR;
            const p1x = Math.cos(a1) * outerR, p1y = Math.sin(a1) * outerR;
            const p2x = Math.cos(a2) * outerR, p2y = Math.sin(a2) * outerR;
            const p3x = Math.cos(a3) * rootR, p3y = Math.sin(a3) * rootR;
            if (i === 0) g.moveTo(p0x, p0y);
            else g.lineTo(p0x, p0y);
            g.lineTo(p1x, p1y);
            g.lineTo(p2x, p2y);
            g.lineTo(p3x, p3y);
        }
        g.closePath();

        // Cutout inner openings between spokes if large enough
        if (spokeCount > 0 && outerR >= 28) {
            const spStep = (Math.PI * 2) / spokeCount;
            const gapHalf = spStep * 0.34;
            for (let s = 0; s < spokeCount; s++) {
                const sc = s * spStep;
                const b0 = sc - gapHalf;
                const b1 = sc + gapHalf;
                g.moveTo(Math.cos(b1) * innerR, Math.sin(b1) * innerR);
                g.arc(0, 0, innerR, b1, b0, true);
                g.arc(0, 0, hubR * 1.18, b0, b1, false);
                g.closePath();
            }
        }

        // Tarnished brass metallic gradient (#8c6d3f with #594322 shading)
        const bg = g.createLinearGradient(-outerR, -outerR, outerR, outerR);
        bg.addColorStop(0, PAL.brassLight);
        bg.addColorStop(0.38, PAL.brassMid);
        bg.addColorStop(0.76, PAL.brassDark);
        bg.addColorStop(1, PAL.brassDeep);
        g.fillStyle = bg;
        g.fill("evenodd");

        g.strokeStyle = PAL.ink;
        g.lineWidth = Math.max(1.4, Math.min(3.2, outerR * 0.025));
        g.lineJoin = "round";
        g.stroke();

        // Recessed rim groove ring
        if (outerR >= 24) {
            g.beginPath();
            g.arc(0, 0, (rootR + innerR) * 0.5, 0, Math.PI * 2);
            g.strokeStyle = "rgba(32, 22, 10, 0.52)";
            g.lineWidth = Math.max(1.2, outerR * 0.025);
            g.stroke();

            // Rim rivets
            const rCount = Math.max(6, spokeCount * 2);
            g.fillStyle = PAL.brassLight;
            for (let r = 0; r < rCount; r++) {
                const a = (r / rCount) * Math.PI * 2;
                const rx = Math.cos(a) * ((rootR + innerR) * 0.5);
                const ry = Math.sin(a) * ((rootR + innerR) * 0.5);
                g.beginPath();
                g.arc(rx, ry, Math.max(1.1, outerR * 0.018), 0, Math.PI * 2);
                g.fill();
            }
        }

        // Center axle hub & bore hole
        g.beginPath();
        g.arc(0, 0, hubR, 0, Math.PI * 2);
        g.fillStyle = PAL.brassDark;
        g.fill();
        g.strokeStyle = PAL.ink;
        g.lineWidth = Math.max(1.2, outerR * 0.02);
        g.stroke();

        g.beginPath();
        g.arc(0, 0, hubR * 0.48, 0, Math.PI * 2);
        g.fillStyle = "#12171a";
        g.fill();
        g.stroke();

        g.restore();
    }

    function drawTurbineFlywheel(g, cx, cy, r) {
        g.save();
        g.translate(cx, cy);

        // Outer flanged cast-steel casing ring
        g.beginPath();
        g.arc(0, 0, r, 0, Math.PI * 2);
        const cg = g.createLinearGradient(-r, -r, r, r);
        cg.addColorStop(0, "#3b474d");
        cg.addColorStop(0.5, "#232b2f");
        cg.addColorStop(1, "#12171a");
        g.fillStyle = cg;
        g.fill();
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.6;
        g.stroke();

        // Recessed inner turbine cavity
        const innerR = r * 0.78;
        g.beginPath();
        g.arc(0, 0, innerR, 0, Math.PI * 2);
        g.fillStyle = "#0e1316";
        g.fill();
        g.stroke();

        // Radial turbine vanes / spokes
        const vanes = 16;
        for (let i = 0; i < vanes; i++) {
            const a = (i / vanes) * Math.PI * 2;
            g.beginPath();
            g.moveTo(Math.cos(a) * r * 0.24, Math.sin(a) * r * 0.24);
            g.lineTo(Math.cos(a + 0.12) * innerR, Math.sin(a + 0.12) * innerR);
            g.strokeStyle = "#313c42";
            g.lineWidth = Math.max(3.5, r * 0.08);
            g.stroke();
            g.strokeStyle = PAL.ink;
            g.lineWidth = 1.4;
            g.stroke();
        }

        // Rivets on outer rim
        g.fillStyle = "#52626a";
        for (let i = 0; i < 12; i++) {
            const a = (i / 12) * Math.PI * 2;
            g.beginPath();
            g.arc(Math.cos(a) * r * 0.89, Math.sin(a) * r * 0.89, 2.1, 0, Math.PI * 2);
            g.fill();
        }

        // Center hub
        g.beginPath();
        g.arc(0, 0, r * 0.27, 0, Math.PI * 2);
        g.fillStyle = "#2b353a";
        g.fill();
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.2;
        g.stroke();
        g.beginPath();
        g.arc(0, 0, r * 0.11, 0, Math.PI * 2);
        g.fillStyle = "#101518";
        g.fill();

        g.restore();
    }

    // ---------- Offscreen Backdrop Cache (4 High-Fidelity Hand-Inked Parallax Layers) ----------
    const bgCache = {
        h: 0,
        period1: 1600,
        period2: 1600,
        period3: 1600,
        layer1: null,       // 0.05x matte weathered olive-charcoal riveted steel bulkhead & cobalt viewport slits
        layer2: null,       // 0.12x 4-tube high-voltage plasma containment bank, ceramic insulators & overhead conduits
        layer3Static: null, // 0.20x dark spoked turbine flywheels, horizontal slatted conveyor & suspension struts
        gearBig: null,      // rotating antique tarnished-brass gear sprite (large)
        gearMid: null,      // rotating antique tarnished-brass gear sprite (medium)
        gearSmall: null,    // rotating antique tarnished-brass gear sprite (back small)
        plasmaTubes: [],    // coordinates inside period2 for live jagged forked electric-blue arcs
        slitGlows: [],      // coordinates inside period1 for subtle cobalt shimmer
        dustMotes: null,
    };

    function drawRivetRow(g, x0, x1, y, step, r, withGrime) {
        for (let rx = x0; rx <= x1; rx += step) {
            if (withGrime) {
                const gg = g.createLinearGradient(rx, y, rx, y + 20);
                gg.addColorStop(0, "rgba(7, 10, 10, 0.36)");
                gg.addColorStop(1, "rgba(7, 10, 10, 0)");
                g.fillStyle = gg;
                g.fillRect(rx - r * 0.7, y, r * 1.4, 20);
            }
            g.fillStyle = "#333c3b";
            g.strokeStyle = "#080b0b";
            g.lineWidth = 1.25;
            g.beginPath();
            g.arc(rx, y, r, 0, Math.PI * 2);
            g.fill();
            g.stroke();
            // Tiny upper-left catchlight dot
            g.fillStyle = "rgba(138, 154, 152, 0.42)";
            g.beginPath();
            g.arc(rx - r * 0.32, y - r * 0.32, Math.max(0.7, r * 0.28), 0, Math.PI * 2);
            g.fill();
        }
    }

    function buildLayer1Bulkhead(pw, h) {
        const c = makeCanvas(pw, h);
        const g = c.getContext("2d");
        const rand = mulberry32(20419);
        const slitGlows = [];

        // Matte weathered industrial olive-charcoal steel base (matching download_c683a37f.jpg)
        const base = g.createLinearGradient(0, 0, 0, h);
        base.addColorStop(0, "#1d2323");
        base.addColorStop(0.28, "#252c2b");
        base.addColorStop(0.62, "#1f2525");
        base.addColorStop(1, "#141819");
        g.fillStyle = base;
        g.fillRect(0, 0, pw, h);

        // Exact horizontal riveted girder bands: top band (12%..15.5%) & middle datum band (49%..53%)
        const yTop0 = Math.round(h * 0.115);
        const yTop1 = Math.round(h * 0.152);
        const yMid0 = Math.round(h * 0.488);
        const yMid1 = Math.round(h * 0.526);
        const seamXs = [0, pw * 0.16, pw * 0.32, pw * 0.48, pw * 0.62, pw * 0.76, pw * 0.89, pw];

        const drawSteelBayRow = (y0, y1, rowIdx) => {
            const bh = y1 - y0;
            for (let i = 0; i < seamXs.length - 1; i++) {
                const x0 = seamXs[i];
                const bw = seamXs[i + 1] - x0;
                const v = hash2(i, rowIdx, 137);
                const pg = g.createLinearGradient(x0, y0, x0, y1);
                if (v < 0.33) {
                    pg.addColorStop(0, "#1f2525");
                    pg.addColorStop(0.5, "#262d2c");
                    pg.addColorStop(1, "#1a1f20");
                } else if (v < 0.68) {
                    pg.addColorStop(0, "#232a29");
                    pg.addColorStop(0.5, "#2a3130");
                    pg.addColorStop(1, "#1d2223");
                } else {
                    pg.addColorStop(0, "#1c2222");
                    pg.addColorStop(0.5, "#232929");
                    pg.addColorStop(1, "#171c1d");
                }
                g.fillStyle = pg;
                g.fillRect(x0, y0, bw, bh);

                // Subtle vertical oil/water stain wash inside each steel plate
                for (let s = 0; s < 3; s++) {
                    const sx = x0 + 18 + hash2(i, s + rowIdx * 7, 151) * Math.max(10, bw - 36);
                    const sw = 24 + hash2(i, s, 152) * 58;
                    const sg = g.createLinearGradient(0, y0, 0, y1);
                    sg.addColorStop(0, "rgba(8, 11, 11, 0.24)");
                    sg.addColorStop(0.55, "rgba(12, 16, 16, 0.08)");
                    sg.addColorStop(1, "rgba(8, 11, 11, 0.22)");
                    g.fillStyle = sg;
                    g.fillRect(sx - sw * 0.5, y0, sw, bh);
                }

                // Crisp left highlight & right dark shadow along plate seam
                g.fillStyle = "rgba(128, 146, 144, 0.07)";
                g.fillRect(x0 + 1.5, y0, 2, bh);
                g.fillStyle = "rgba(6, 9, 9, 0.32)";
                g.fillRect(x0 + bw - 3, y0, 2.5, bh);

                // Top & bottom plate ambient occlusion lip against girder bands
                const topAO = g.createLinearGradient(0, y0, 0, y0 + 22);
                topAO.addColorStop(0, "rgba(5, 8, 8, 0.44)");
                topAO.addColorStop(1, "rgba(5, 8, 8, 0)");
                g.fillStyle = topAO;
                g.fillRect(x0, y0, bw, 22);

                const botAO = g.createLinearGradient(0, y1 - 18, 0, y1);
                botAO.addColorStop(0, "rgba(5, 8, 8, 0)");
                botAO.addColorStop(1, "rgba(5, 8, 8, 0.36)");
                g.fillStyle = botAO;
                g.fillRect(x0, y1 - 18, bw, 18);

                // Hand-inked plate border seam (#090d0f)
                g.strokeStyle = "#090c0c";
                g.lineWidth = 2.0;
                g.strokeRect(x0, y0, bw, bh);

                // Subtle corner rivets flanking each vertical seam (matching reference)
                if (bh > 110) {
                    drawRivetRow(g, x0 + 14, x0 + bw - 14, y0 + 13, 62, 2.1, true);
                    drawRivetRow(g, x0 + 14, x0 + bw - 14, y1 - 13, 62, 2.1, false);
                }
            }
        };

        drawSteelBayRow(0, yTop0, 0);
        drawSteelBayRow(yTop1, yMid0, 1);
        drawSteelBayRow(yMid1, h, 2);

        // Draw the two horizontal riveted steel girder bands (top & mid)
        const drawGirderBand = (y0, y1) => {
            const bh = y1 - y0;
            const gg = g.createLinearGradient(0, y0, 0, y1);
            gg.addColorStop(0, "#2f3736");
            gg.addColorStop(0.25, "#232a2a");
            gg.addColorStop(0.85, "#191e1e");
            gg.addColorStop(1, "#101414");
            g.fillStyle = gg;
            g.fillRect(0, y0, pw, bh);

            // Top chamfer highlight line
            g.fillStyle = "rgba(155, 172, 168, 0.14)";
            g.fillRect(0, y0 + 1.5, pw, 2);

            // Outer double ink borders
            g.strokeStyle = "#080b0b";
            g.lineWidth = 2.4;
            g.beginPath();
            g.moveTo(0, y0);
            g.lineTo(pw, y0);
            g.moveTo(0, y1);
            g.lineTo(pw, y1);
            g.stroke();

            // Vertical splice joints aligned with bulkhead seams
            for (let i = 0; i < seamXs.length; i++) {
                g.beginPath();
                g.moveTo(seamXs[i], y0);
                g.lineTo(seamXs[i], y1);
                g.stroke();
            }

            // Crisp horizontal rivet strip centered inside girder band
            drawRivetRow(g, 18, pw - 14, y0 + bh * 0.5, 42, 2.6, false);

            // Drop shadow cast downward onto the lower wall bay
            const sh = g.createLinearGradient(0, y1, 0, y1 + 14);
            sh.addColorStop(0, "rgba(4, 6, 7, 0.52)");
            sh.addColorStop(1, "rgba(4, 6, 7, 0)");
            g.fillStyle = sh;
            g.fillRect(0, y1, pw, 14);
        };
        drawGirderBand(yTop0, yTop1);
        drawGirderBand(yMid0, yMid1);

        // Fine gritty brushed steel patina & faint hand-inked surface scratches
        for (let i = 0; i < 950; i++) {
            const px = rand() * pw;
            const py = rand() * h;
            g.fillStyle = rand() < 0.6 ? "rgba(6, 9, 9, 0.20)" : "rgba(128, 142, 140, 0.08)";
            g.fillRect(px, py, 1.3, 1.3);
        }
        g.strokeStyle = "rgba(7, 10, 10, 0.25)";
        g.lineWidth = 1;
        for (let i = 0; i < 45; i++) {
            const sx = rand() * pw;
            const sy = rand() * h;
            g.beginPath();
            g.moveTo(sx, sy);
            g.lineTo(sx + (rand() - 0.5) * 4, sy + 18 + rand() * 55);
            g.stroke();
        }

        // Focused asymmetrical glowing cobalt-blue vertical slit viewports (matching download_c683a37f.jpg)
        const slits = [
            { x: pw * 0.455, y: h * 0.30, w: 12, h: h * 0.24 }, // single slender lower-left slit
            { x: pw * 0.555, y: h * 0.22, w: 17, h: h * 0.24 }, // twin center pair L
            { x: pw * 0.608, y: h * 0.22, w: 17, h: h * 0.24 }, // twin center pair R
            { x: pw * 0.775, y: h * 0.27, w: 30, h: h * 0.21 }, // twin upper-right wider pair L
            { x: pw * 0.818, y: h * 0.27, w: 21, h: h * 0.21 }, // twin upper-right wider pair R
            { x: pw * 0.896, y: h * 0.31, w: 15, h: h * 0.35 }, // tall far-right accent slit
        ];
        for (let i = 0; i < slits.length; i++) {
            const s = slits[i];
            const scx = s.x + s.w * 0.5;
            const scy = s.y + s.h * 0.5;
            slitGlows.push({ cx: scx, cy: scy, r: Math.max(s.w * 3.5, s.h * 0.52), phase: i * 1.41 });

            // Focused royal-cobalt light spill right around each slit
            const hg = g.createRadialGradient(scx, scy, s.w * 0.2, scx, scy, Math.max(s.w * 3.6, s.h * 0.55));
            hg.addColorStop(0, "rgba(59, 130, 246, 0.38)");
            hg.addColorStop(0.45, "rgba(37, 99, 235, 0.14)");
            hg.addColorStop(1, "rgba(20, 25, 26, 0)");
            g.fillStyle = hg;
            g.fillRect(s.x - s.h * 0.5, s.y - s.h * 0.35, s.w + s.h, s.h * 1.7);

            // Recessed dark iron bezel frame
            g.fillStyle = "#0b0f12";
            g.strokeStyle = "#07090b";
            g.lineWidth = 2.4;
            g.fillRect(s.x - 4, s.y - 4, s.w + 8, s.h + 8);
            g.strokeRect(s.x - 4, s.y - 4, s.w + 8, s.h + 8);

            // Deep saturated cobalt-blue glass interior
            const vg = g.createLinearGradient(s.x, 0, s.x + s.w, 0);
            vg.addColorStop(0, "#173aa8");
            vg.addColorStop(0.32, "#2563eb");
            vg.addColorStop(0.54, "#60a5fa");
            vg.addColorStop(0.76, "#2563eb");
            vg.addColorStop(1, "#132f8a");
            g.fillStyle = vg;
            g.fillRect(s.x, s.y, s.w, s.h);

            // Subtle vertical pale-blue plasma filament / reflection wisp inside glass
            g.strokeStyle = "rgba(219, 234, 254, 0.58)";
            g.lineWidth = 1.6;
            g.beginPath();
            g.moveTo(scx - s.w * 0.08, s.y + 8);
            g.bezierCurveTo(scx + s.w * 0.18, s.y + s.h * 0.36, scx - s.w * 0.2, s.y + s.h * 0.68, scx + s.w * 0.05, s.y + s.h - 8);
            g.stroke();

            // Inner top/bottom shadow vignette inside slit
            const iv = g.createLinearGradient(0, s.y, 0, s.y + s.h);
            iv.addColorStop(0, "rgba(8, 16, 48, 0.55)");
            iv.addColorStop(0.18, "rgba(8, 16, 48, 0)");
            iv.addColorStop(0.82, "rgba(8, 16, 48, 0)");
            iv.addColorStop(1, "rgba(8, 16, 48, 0.55)");
            g.fillStyle = iv;
            g.fillRect(s.x, s.y, s.w, s.h);
        }

        return { canvas: c, slitGlows };
    }

    function drawInsulatorCoil(g, cx, topY, botY, r) {
        g.save();
        // Finial knob on top
        g.fillStyle = "#3a4344";
        g.strokeStyle = PAL.ink;
        g.lineWidth = 1.8;
        g.beginPath();
        g.arc(cx, topY, r * 0.45, 0, Math.PI * 2);
        g.fill();
        g.stroke();

        // Central threaded shaft
        g.fillStyle = "#22292b";
        g.fillRect(cx - r * 0.38, topY, r * 0.76, botY - topY);
        g.strokeRect(cx - r * 0.38, topY, r * 0.76, botY - topY);

        // Tightly stacked hand-inked ceramic insulator rings
        const discs = Math.max(6, Math.floor((botY - topY) / 7.5));
        for (let d = 0; d < discs; d++) {
            const y = topY + 6 + (d / discs) * (botY - topY - 10);
            const rw = r * (d % 2 === 0 ? 1.05 : 0.88);
            g.fillStyle = d % 2 === 0 ? "#434f52" : "#2b3335";
            g.beginPath();
            g.roundRect(cx - rw, y - 2.3, rw * 2, 4.6, 1.8);
            g.fill();
            g.strokeStyle = PAL.ink;
            g.lineWidth = 1.3;
            g.stroke();
        }
        g.restore();
    }

    function buildLayer2PlasmaChamber(pw, h) {
        const c = makeCanvas(pw, h);
        const g = c.getContext("2d");
        const plasmaTubes = [];

        // Detailed 4-tube high-voltage plasma containment bank (left-center matching download_c683a37f.jpg)
        const bankX = pw * 0.34;
        const tubeTop = h * 0.275;
        const tubeH = Math.max(135, h * 0.195);
        const tubeSpecs = [
            { ox: -102, w: 22, coilH: 68 },
            { ox: -34, w: 30, coilH: 82 },
            { ox: 0, w: 24, coilH: 74 },
            { ox: 34, w: 28, coilH: 78 },
        ];

        // Focused deep royal-blue ambient spill around containment bank
        const glowCy = tubeTop + tubeH * 0.5;
        const glowR = Math.max(210, tubeH * 1.45);
        const bg = g.createRadialGradient(bankX - 18, glowCy, 14, bankX - 18, glowCy, glowR);
        bg.addColorStop(0, "rgba(37, 99, 235, 0.44)");
        bg.addColorStop(0.42, "rgba(29, 78, 216, 0.16)");
        bg.addColorStop(1, "rgba(20, 26, 26, 0)");
        g.fillStyle = bg;
        g.fillRect(bankX - 18 - glowR, glowCy - glowR, glowR * 2, glowR * 2);

        // Two heavy dark vertical steel conduits descending from ceiling beside the bank
        drawConduit(g, bankX + 16, 0, bankX + 16, h * 0.68, 7.5);
        drawConduit(g, bankX + 68, 0, bankX + 68, h * 0.28, 12);
        // Bottom flanged pipe elbow looping left under the tubes
        const elbowY = tubeTop + tubeH + 86;
        drawConduit(g, bankX - 120, elbowY, bankX - 24, elbowY, 9.5);
        drawConduit(g, bankX - 24, tubeTop + tubeH + 8, bankX - 24, elbowY, 9.5);
        // Flanged collar bands on bottom pipe
        g.fillStyle = "#343e40";
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.0;
        g.beginPath();
        g.arc(bankX - 24, elbowY, 10.5, 0, Math.PI * 2);
        g.fill();
        g.stroke();
        g.fillRect(bankX - 36, tubeTop + tubeH + 34, 24, 9);
        g.strokeRect(bankX - 36, tubeTop + tubeH + 34, 24, 9);
        g.fillRect(bankX - 74, elbowY - 12, 9, 24);
        g.strokeRect(bankX - 74, elbowY - 12, 9, 24);

        // Curved secondary feeder pipe sweeping down into the turbine flywheel bay
        g.save();
        g.strokeStyle = PAL.ink;
        g.lineWidth = 24;
        g.lineCap = "round";
        g.beginPath();
        g.moveTo(bankX + 16, tubeTop + tubeH + 85);
        g.quadraticCurveTo(bankX + 16, h * 0.69, bankX + 42, h * 0.74);
        g.stroke();
        g.strokeStyle = "#2b3335";
        g.lineWidth = 18;
        g.stroke();
        g.restore();

        // Graceful drooping multi-strand high-voltage catenary cables above & between tubes
        const drawCable = (x0, y0, cx, cy, x1, y1, lw) => {
            g.strokeStyle = PAL.ink;
            g.lineWidth = lw + 1.6;
            g.beginPath();
            g.moveTo(x0, y0);
            g.quadraticCurveTo(cx, cy, x1, y1);
            g.stroke();
            g.strokeStyle = "#2b3539";
            g.lineWidth = lw;
            g.stroke();
        };
        drawCable(bankX - 110, tubeTop - 52, bankX - 68, tubeTop - 78, bankX - 34, tubeTop - 82, 2.2);
        drawCable(bankX - 102, tubeTop - 44, bankX - 66, tubeTop - 22, bankX - 34, tubeTop - 68, 1.8);
        drawCable(bankX - 34, tubeTop - 82, bankX + 18, tubeTop - 62, bankX + 74, tubeTop - 94, 2.2);
        drawCable(bankX - 102, tubeTop - 2, bankX - 68, tubeTop + 26, bankX - 34, tubeTop - 2, 1.8);
        drawCable(bankX - 102, tubeTop + 10, bankX - 68, tubeTop + 36, bankX - 34, tubeTop + 10, 1.5);
        // Clean slim vertical drop suspension rods across right expanse (matching download_c683a37f.jpg)
        drawConduit(g, pw * 0.495, 0, pw * 0.495, h * 0.36, 3.2);
        drawConduit(g, pw * 0.725, 0, pw * 0.725, h * 0.36, 3.2);

        // Dark steel mounting crossbars behind the 3 main tubes
        g.fillStyle = "#20272a";
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.2;
        g.fillRect(bankX - 58, tubeTop - 9, 114, 15);
        g.strokeRect(bankX - 58, tubeTop - 9, 114, 15);
        g.fillRect(bankX - 58, tubeTop + tubeH - 6, 114, 15);
        g.strokeRect(bankX - 58, tubeTop + tubeH - 6, 114, 15);

        // Draw each glowing containment cylinder + ribbed ceramic insulator stack
        for (let i = 0; i < tubeSpecs.length; i++) {
            const ts = tubeSpecs[i];
            const tx = bankX + ts.ox;
            const tw = ts.w;
            drawInsulatorCoil(g, tx, tubeTop - ts.coilH, tubeTop - 8, Math.max(6.5, tw * 0.28));

            // Glowing cobalt-indigo glass cylinder
            const tg = g.createLinearGradient(tx - tw * 0.5, 0, tx + tw * 0.5, 0);
            tg.addColorStop(0, "#0f2363");
            tg.addColorStop(0.22, "#1e40af");
            tg.addColorStop(0.5, "#3b82f6");
            tg.addColorStop(0.78, "#1e40af");
            tg.addColorStop(1, "#0c1b4d");
            g.fillStyle = tg;
            g.fillRect(tx - tw * 0.5, tubeTop, tw, tubeH);

            // Inner vertical glass specular highlight
            g.fillStyle = "rgba(219, 234, 254, 0.26)";
            g.fillRect(tx - tw * 0.35, tubeTop + 4, 3.2, tubeH - 8);

            // Crisp dark ink frame & heavy bolted end-collars
            g.strokeStyle = PAL.ink;
            g.lineWidth = 2.2;
            g.strokeRect(tx - tw * 0.5, tubeTop, tw, tubeH);

            const capW = tw * 1.26;
            const capG = g.createLinearGradient(tx - capW * 0.5, 0, tx + capW * 0.5, 0);
            capG.addColorStop(0, "#1c2224");
            capG.addColorStop(0.4, "#3e4a4e");
            capG.addColorStop(1, "#161b1d");
            g.fillStyle = capG;
            g.beginPath();
            g.roundRect(tx - capW * 0.5, tubeTop - 8, capW, 13, 2);
            g.roundRect(tx - capW * 0.5, tubeTop + tubeH - 5, capW, 13, 2);
            g.fill();
            g.stroke();

            plasmaTubes.push({ x: tx, y0: tubeTop + 7, y1: tubeTop + tubeH - 7, w: tw * 0.38, seed: i * 41 + 13 });
        }

        // Subtle curved cable dropping on right bulkhead
        g.strokeStyle = "rgba(9, 13, 14, 0.78)";
        g.lineWidth = 2.0;
        g.beginPath();
        g.moveTo(pw * 0.785, h * 0.47);
        g.bezierCurveTo(pw * 0.775, h * 0.54, pw * 0.798, h * 0.58, pw * 0.788, h * 0.72);
        g.stroke();

        return { canvas: c, plasmaTubes };
    }

    function buildLayer3FloorMachinery(pw, h) {
        const c = makeCanvas(pw, h);
        const g = c.getContext("2d");

        const trackY = Math.round(h * 0.775);
        const wheelR = Math.min(74, h * 0.10);

        // Two dark spoked turbine flywheels flanking lower-left corridor (matching download_c683a37f.jpg)
        drawTurbineFlywheel(g, pw * 0.29, trackY - wheelR * 0.48, wheelR * 0.96);
        drawTurbineFlywheel(g, pw * 0.415, trackY - wheelR * 0.52, wheelR * 1.04);

        // Horizontal steel damper rod & junction box above right flywheel
        const rodY = trackY - wheelR * 1.98;
        drawConduit(g, pw * 0.34, rodY, pw * 0.485, rodY, 4.0);
        g.fillStyle = "#262e30";
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.2;
        g.fillRect(pw * 0.482, rodY - 17, 28, 34);
        g.strokeRect(pw * 0.482, rodY - 17, 28, 34);

        // Horizontal slatted conveyor track spanning across lower floor
        const trackX0 = 0;
        const trackX1 = pw * 0.74;
        const trackH = 34;

        // Top rail bar
        g.fillStyle = "#2c3436";
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.4;
        g.fillRect(trackX0, trackY, trackX1 - trackX0, 7);
        g.strokeRect(trackX0, trackY, trackX1 - trackX0, 7);

        // Dark recessed roller channel
        g.fillStyle = "#121718";
        g.fillRect(trackX0, trackY + 7, trackX1 - trackX0, 15);
        g.strokeRect(trackX0, trackY + 7, trackX1 - trackX0, 15);

        // Crisp vertical conveyor slats
        g.fillStyle = "#313a3d";
        g.lineWidth = 1.6;
        for (let rx = trackX0 + 8; rx < trackX1 - 6; rx += 18) {
            g.fillRect(rx, trackY + 7, 8, 15);
            g.strokeRect(rx, trackY + 7, 8, 15);
        }

        // Heavy riveted bottom flange girder
        g.fillStyle = "#242b2d";
        g.lineWidth = 2.4;
        g.fillRect(trackX0, trackY + 22, trackX1 - trackX0, 12);
        g.strokeRect(trackX0, trackY + 22, trackX1 - trackX0, 12);
        drawRivetRow(g, trackX0 + 18, trackX1 - 14, trackY + 28, 44, 1.8, false);

        // Recessed shadow & heavy stanchion columns supporting conveyor track
        const sh = g.createLinearGradient(0, trackY + trackH, 0, trackY + trackH + 18);
        sh.addColorStop(0, "rgba(4, 6, 7, 0.56)");
        sh.addColorStop(1, "rgba(4, 6, 7, 0)");
        g.fillStyle = sh;
        g.fillRect(trackX0, trackY + trackH, trackX1 - trackX0, 18);

        const piers = [pw * 0.14, pw * 0.30, pw * 0.425, pw * 0.58];
        for (let i = 0; i < piers.length; i++) {
            const px = piers[i];
            const pg = g.createLinearGradient(px - 24, 0, px + 24, 0);
            pg.addColorStop(0, "#1d2324");
            pg.addColorStop(0.5, "#151a1b");
            pg.addColorStop(1, "#0d1112");
            g.fillStyle = pg;
            g.strokeStyle = PAL.ink;
            g.lineWidth = 2.2;
            g.fillRect(px - 24, trackY + trackH, 48, h - trackY);
            g.strokeRect(px - 24, trackY + trackH, 48, h - trackY);
            // Flanged collar right under rail
            g.fillStyle = "#252d2f";
            g.fillRect(px - 30, trackY + trackH, 60, 10);
            g.strokeRect(px - 30, trackY + trackH, 60, 10);
        }

        return c;
    }

    function buildGearSprite(radius, teeth, spokes) {
        const pad = 12;
        const size = (radius + pad) * 2;
        const c = makeCanvas(size, size);
        const g = c.getContext("2d");
        drawBrassGear(g, size * 0.5, size * 0.5, radius, teeth, spokes, 1.0);
        // Subtle antique grime/wear speckle directly on brass face
        const rand = mulberry32(radius * 31 + teeth);
        g.save();
        g.globalCompositeOperation = "source-atop";
        for (let i = 0; i < 110; i++) {
            const a = rand() * Math.PI * 2;
            const d = rand() * radius;
            g.fillStyle = rand() < 0.65 ? "rgba(28, 20, 10, 0.24)" : "rgba(210, 178, 120, 0.14)";
            g.fillRect(size * 0.5 + Math.cos(a) * d, size * 0.5 + Math.sin(a) * d, 2.2, 2.2);
        }
        g.restore();
        return c;
    }

    function drawActuatorHousing(g, x, y, w, h) {
        g.save();
        // Horizontal lower press body
        const mg = g.createLinearGradient(x, y, x, y + h);
        mg.addColorStop(0, "#414b4f");
        mg.addColorStop(0.45, "#282f32");
        mg.addColorStop(1, "#14181a");
        g.fillStyle = mg;
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.6;
        g.beginPath();
        g.roundRect(x, y + h * 0.42, w, h * 0.58, 3);
        g.fill();
        g.stroke();

        // Hydraulic cylinder barrel + steel piston shaft reaching left over medium gear
        const py = y + h * 0.60;
        g.fillStyle = "#57646a";
        g.fillRect(x - 46, py, 48, 14);
        g.strokeRect(x - 46, py, 48, 14);
        g.fillStyle = "rgba(215, 232, 238, 0.25)";
        g.fillRect(x - 44, py + 2, 44, 3);

        g.fillStyle = "#2b3337";
        g.fillRect(x - 58, py - 9, 15, 32);
        g.strokeRect(x - 58, py - 9, 15, 32);
        g.fillRect(x + 12, py - 8, 56, 30);
        g.strokeRect(x + 12, py - 8, 56, 30);

        // Tall vertical right turret shaft + bolted cap
        const tx = x + w * 0.62;
        const tw = w * 0.34;
        g.fillStyle = mg;
        g.fillRect(tx, y + 10, tw, h - 10);
        g.strokeRect(tx, y + 10, tw, h - 10);
        g.fillStyle = "#3a4448";
        g.fillRect(tx + tw * 0.22, y - 12, tw * 0.56, 24);
        g.strokeRect(tx + tw * 0.22, y - 12, tw * 0.56, 24);

        // Rotary lever dial on lower-right housing
        const dx = tx + tw * 0.5;
        const dy = y + h * 0.76;
        g.beginPath();
        g.arc(dx, dy, 17, 0, Math.PI * 2);
        g.fillStyle = "#30393d";
        g.fill();
        g.stroke();
        g.lineWidth = 3.2;
        g.beginPath();
        g.moveTo(dx - 12, dy + 11);
        g.lineTo(dx + 12, dy - 11);
        g.stroke();

        // Corner bolts
        drawRivetRow(g, x + 10, x + w * 0.56, y + h * 0.49, 24, 1.9, false);
        g.restore();
    }

    function ensureBackdrop(w, h) {
        const bh = Math.max(400, Math.round(h));
        if (bgCache.layer1 && Math.abs(bgCache.h - bh) < 40) return;
        bgCache.h = bh;

        const b1 = buildLayer1Bulkhead(bgCache.period1, bh);
        bgCache.layer1 = b1.canvas;
        bgCache.slitGlows = b1.slitGlows;

        const b2 = buildLayer2PlasmaChamber(bgCache.period2, bh);
        bgCache.layer2 = b2.canvas;
        bgCache.plasmaTubes = b2.plasmaTubes;

        bgCache.layer3Static = buildLayer3FloorMachinery(bgCache.period3, bh);
        const scale = Math.max(0.75, Math.min(1.3, bh / 720));
        bgCache.gearBig = buildGearSprite(Math.round(176 * scale), 18, 6);
        bgCache.gearMid = buildGearSprite(Math.round(142 * scale), 16, 5);
        bgCache.gearSmall = buildGearSprite(Math.round(86 * scale), 12, 4);

        const rand = mulberry32(61097);
        bgCache.dustMotes = [];
        for (let i = 0; i < 42; i++) {
            bgCache.dustMotes.push({
                x: rand(),
                y: rand(),
                r: 0.8 + rand() * 1.6,
                vx: (rand() - 0.5) * 0.004,
                vy: -0.003 - rand() * 0.008,
                phase: rand() * Math.PI * 2,
                blue: rand() > 0.45,
            });
        }
    }

    function drawLivePlasmaArc(g, x, y0, y1, maxOffset, time, seed) {
        const segs = 12;
        const flicker = Math.floor(time * 18 + seed);
        const pts = [{ x, y: y0 }];
        for (let i = 1; i < segs; i++) {
            const u = i / segs;
            const y = y0 + (y1 - y0) * u;
            const env = Math.sin(u * Math.PI);
            const j = (hash2(i, flicker, seed) - 0.5) * 2.1 * maxOffset * env;
            pts.push({ x: x + j, y });
        }
        pts.push({ x, y: y1 });

        g.beginPath();
        g.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);

        // Outer saturated blue bloom
        g.strokeStyle = "rgba(59, 130, 246, 0.78)";
        g.lineWidth = 6.2;
        g.lineCap = "round";
        g.lineJoin = "round";
        g.stroke();

        // Mid electric-cyan arc (#60a5fa)
        g.strokeStyle = "rgba(96, 165, 250, 0.92)";
        g.lineWidth = 3.0;
        g.stroke();

        // Hot white-blue inner filament
        g.strokeStyle = "#eff6ff";
        g.lineWidth = 1.4;
        g.stroke();

        // Tiny electric side branch fork
        const fi = 3 + ((flicker + seed) % 6);
        const fp = pts[fi];
        if (fp) {
            const dir = ((flicker + fi) & 1) ? 1 : -1;
            g.beginPath();
            g.moveTo(fp.x, fp.y);
            g.lineTo(fp.x + dir * maxOffset * 0.55, fp.y + 8);
            g.lineTo(fp.x + dir * maxOffset * 0.85, fp.y + 18);
            g.strokeStyle = "rgba(147, 197, 253, 0.75)";
            g.lineWidth = 1.2;
            g.stroke();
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

            // Layer 1 (0.05x parallax): Matte weathered riveted steel bulkhead & cobalt viewport slits
            const p1 = bgCache.period1;
            const x1 = -wrapMod(cx * 0.05, p1);
            const y1 = Math.max(-h * 0.04, Math.min(h * 0.04, -cy * 0.008));
            g.fillStyle = "#161b1b";
            g.fillRect(0, 0, w, h);
            for (let xx = x1; xx < w; xx += p1) {
                g.drawImage(bgCache.layer1, xx, y1, p1, h);
            }

            // Layer 2 (0.12x parallax): 4-tube high-voltage plasma containment chamber & flanged overhead conduits
            const p2 = bgCache.period2;
            const x2 = -wrapMod(cx * 0.12, p2);
            const y2 = Math.max(-h * 0.05, Math.min(h * 0.05, -cy * 0.016));
            for (let xx = x2; xx < w; xx += p2) {
                g.drawImage(bgCache.layer2, xx, y2, p2, h);
                g.save();
                g.globalCompositeOperation = "lighter";
                for (let ti = 0; ti < bgCache.plasmaTubes.length; ti++) {
                    const pt = bgCache.plasmaTubes[ti];
                    const tx = xx + pt.x;
                    if (tx < -40 || tx > w + 40) continue;
                    drawLivePlasmaArc(g, tx, pt.y0 + y2, pt.y1 + y2, pt.w, t, pt.seed);
                }
                g.restore();
            }

            // Layer 3 (0.20x parallax): Spoked turbine flywheels, horizontal conveyor & interlocking brass gears
            const p3 = bgCache.period3;
            const x3 = -wrapMod(cx * 0.20, p3);
            const y3 = Math.max(-h * 0.05, Math.min(h * 0.05, -cy * 0.022));
            const gBig = bgCache.gearBig;
            const gMid = bgCache.gearMid;
            const gSmall = bgCache.gearSmall;

            for (let xx = x3; xx < w + 460; xx += p3) {
                g.drawImage(bgCache.layer3Static, xx, y3, p3, h);

                const baseGx = xx + p3 * 0.80;
                const baseGy = h * 0.78 + y3;
                if (baseGx > -450 && baseGx < w + 480) {
                    // Recessed back small brass gear
                    g.save();
                    g.translate(baseGx + gBig.width * 0.44, baseGy + gMid.height * 0.18);
                    g.rotate(-t * 0.22);
                    g.drawImage(gSmall, -gSmall.width * 0.5, -gSmall.height * 0.5);
                    g.restore();

                    // Large upper-right tarnished-brass gear
                    g.save();
                    g.translate(baseGx + gBig.width * 0.44, baseGy - gBig.height * 0.22);
                    g.rotate(t * 0.11);
                    g.drawImage(gBig, -gBig.width * 0.5, -gBig.height * 0.5);
                    g.restore();

                    // Interlocking medium lower-left tarnished-brass gear (counter-rotating)
                    g.save();
                    g.translate(baseGx - gMid.width * 0.04, baseGy + gMid.height * 0.14);
                    g.rotate(-t * 0.124 + 0.2);
                    g.drawImage(gMid, -gMid.width * 0.5, -gMid.height * 0.5);
                    g.restore();

                    // Foreground compact gunmetal hydraulic press / actuator
                    drawActuatorHousing(g, baseGx + gMid.width * 0.20, baseGy - 28, 178, Math.min(190, h * 0.27));
                }
            }

            // Layer 4 (Animated Overlay): Subtle blue glow pulses, drifting dust motes & soft moody corner vignette
            g.save();
            g.globalCompositeOperation = "screen";
            for (let xx = x1; xx < w; xx += p1) {
                for (let i = 0; i < bgCache.slitGlows.length; i++) {
                    const sg = bgCache.slitGlows[i];
                    const gx = xx + sg.cx;
                    if (gx < -140 || gx > w + 140) continue;
                    const pulse = 0.045 + 0.025 * Math.sin(t * 1.4 + sg.phase);
                    const rg = g.createRadialGradient(gx, sg.cy + y1, 4, gx, sg.cy + y1, sg.r);
                    rg.addColorStop(0, `rgba(96, 165, 250, ${pulse.toFixed(3)})`);
                    rg.addColorStop(1, "rgba(37, 99, 235, 0)");
                    g.fillStyle = rg;
                    g.fillRect(gx - sg.r, sg.cy + y1 - sg.r, sg.r * 2, sg.r * 2);
                }
            }
            for (let xx = x2; xx < w; xx += p2) {
                const px = xx + p2 * 0.34;
                if (px < -300 || px > w + 300) continue;
                const py = h * 0.37 + y2;
                const pr = Math.max(200, h * 0.30);
                const pulse = 0.08 + 0.035 * Math.sin(t * 8.4) * Math.cos(t * 3.3);
                const pg = g.createRadialGradient(px, py, 10, px, py, pr);
                pg.addColorStop(0, `rgba(96, 165, 250, ${pulse.toFixed(3)})`);
                pg.addColorStop(0.5, `rgba(29, 78, 216, ${(pulse * 0.45).toFixed(3)})`);
                pg.addColorStop(1, "rgba(0, 0, 0, 0)");
                g.fillStyle = pg;
                g.fillRect(px - pr, py - pr, pr * 2, pr * 2);
            }
            g.restore();

            // Subtle drifting dust motes
            if (bgCache.dustMotes) {
                for (let i = 0; i < bgCache.dustMotes.length; i++) {
                    const dm = bgCache.dustMotes[i];
                    const mx = wrapMod((dm.x + t * dm.vx - cx * 0.00014) * w, w);
                    const my = wrapMod((dm.y + t * dm.vy - cy * 0.00007) * h, h);
                    const a = 0.16 + 0.24 * (0.5 + 0.5 * Math.sin(t * 1.5 + dm.phase));
                    g.fillStyle = dm.blue
                        ? `rgba(147, 197, 253, ${a.toFixed(3)})`
                        : `rgba(176, 196, 194, ${(a * 0.65).toFixed(3)})`;
                    g.beginPath();
                    g.arc(mx, my, dm.r, 0, Math.PI * 2);
                    g.fill();
                }
            }

            // Soft moody edge vignette so the corridor feels grounded & atmospheric like the reference
            const vig = g.createRadialGradient(w * 0.5, h * 0.48, Math.min(w, h) * 0.32, w * 0.5, h * 0.5, Math.hypot(w, h) * 0.58);
            vig.addColorStop(0, "rgba(0, 0, 0, 0)");
            vig.addColorStop(1, "rgba(5, 8, 9, 0.46)");
            g.fillStyle = vig;
            g.fillRect(0, 0, w, h);
        } finally {
            g.restore();
            g.globalAlpha = 1.0;
            g.globalCompositeOperation = "source-over";
        }
    }

    // ---------- Procedural Tile Atlas (Stone-Concrete Blocks & Wooden Crates) ----------
    let stoneConcreteTile = null;
    let crateTiles = null;

    function buildStoneConcreteTile() {
        const S = 256;
        const c = makeCanvas(S, S);
        const g = c.getContext("2d");
        const rand = mulberry32(84211);

        // Base stone-concrete (#2c3336)
        g.fillStyle = PAL.stoneBase;
        g.fillRect(0, 0, S, S);

        // Subtle large cut stone-concrete block courses with #181d1f mortar lines
        const rows = 4;
        const bh = S / rows; // 64px tall blocks
        const cols = 4;
        const bw = S / cols; // 64px wide blocks

        for (let r = 0; r < rows; r++) {
            const y = r * bh;
            const stagger = (r & 1) ? bw * 0.5 : 0;
            for (let col = -1; col <= cols; col++) {
                const x = col * bw + stagger;
                const wc = ((col % cols) + cols) % cols;
                const h1 = hash2(wc, r, 303);
                g.fillStyle = h1 < 0.35 ? PAL.stoneAlt : (h1 < 0.78 ? PAL.stoneBase : "#31393d");
                g.fillRect(x + 1, y + 1, bw - 2, bh - 2);

                // Very subtle top bevel
                g.fillStyle = "rgba(116, 134, 142, 0.08)";
                g.fillRect(x + 1, y + 1, bw - 2, 2);

                // Crisp subtle block mortar line (#181d1f)
                g.strokeStyle = PAL.stoneMortar;
                g.lineWidth = 1.6;
                g.strokeRect(x, y, bw, bh);
            }
        }

        // Subtle mottled weathering blotches
        for (let i = 0; i < 48; i++) {
            const bx = rand() * S;
            const by = rand() * S;
            const br = 12 + rand() * 28;
            g.fillStyle = rand() > 0.5 ? "rgba(18, 23, 26, 0.16)" : "rgba(74, 86, 92, 0.11)";
            g.beginPath();
            g.arc(bx, by, br, 0, Math.PI * 2);
            g.fill();
        }

        // Surface pitting & aggregate speckles
        for (let i = 0; i < 820; i++) {
            const px = rand() * S;
            const py = rand() * S;
            g.fillStyle = rand() < 0.62 ? "rgba(12, 16, 18, 0.34)" : "rgba(96, 110, 118, 0.18)";
            g.fillRect(px, py, rand() < 0.8 ? 1.2 : 2.0, rand() < 0.8 ? 1.2 : 2.0);
        }
        for (let i = 0; i < 60; i++) {
            const px = rand() * S;
            const py = rand() * S;
            const pr = 1.0 + rand() * 2.4;
            g.fillStyle = "rgba(10, 13, 15, 0.55)";
            g.beginPath();
            g.arc(px, py, pr, 0, Math.PI * 2);
            g.fill();
        }

        // Subtle hairline cracks
        g.strokeStyle = "rgba(14, 18, 20, 0.6)";
        g.lineWidth = 1.0;
        for (let i = 0; i < 9; i++) {
            let x = rand() * S;
            let y = rand() * S;
            g.beginPath();
            g.moveTo(x, y);
            for (let s = 0; s < 3; s++) {
                x += (rand() - 0.5) * 22;
                y += (rand() - 0.3) * 18;
                g.lineTo(x, y);
            }
            g.stroke();
        }

        return c;
    }

    // Warm brown wooden crate texture for dynamic physics blocks / boxes (matching reference)
    function buildWoodCrateTile(variant) {
        const S = 128;
        const c = makeCanvas(S, S);
        const g = c.getContext("2d");
        const rand = mulberry32(5182 + variant * 43);

        const baseG = g.createLinearGradient(0, 0, 0, S);
        baseG.addColorStop(0, variant === 0 ? "#6b4b32" : "#5e412c");
        baseG.addColorStop(0.5, variant === 0 ? "#563b26" : "#4b3322");
        baseG.addColorStop(1, "#3d291a");
        g.fillStyle = baseG;
        g.fillRect(0, 0, S, S);

        // Wood grain streaks
        for (let i = 0; i < 36; i++) {
            const y = rand() * S;
            g.strokeStyle = rand() < 0.55 ? "rgba(26, 15, 8, 0.28)" : "rgba(148, 108, 72, 0.18)";
            g.lineWidth = 1.0 + rand() * 1.2;
            g.beginPath();
            g.moveTo(0, y);
            g.lineTo(S, y + (rand() - 0.5) * 3);
            g.stroke();
        }

        // Horizontal crate plank seams
        g.strokeStyle = PAL.ink;
        g.lineWidth = 1.8;
        for (let y = 32; y < S; y += 32) {
            g.beginPath();
            g.moveTo(0, y);
            g.lineTo(S, y);
            g.stroke();
        }

        // Staggered vertical crate framing joints + iron corner nails
        g.beginPath();
        g.moveTo(64, 0);
        g.lineTo(64, 64);
        g.moveTo(32, 64);
        g.lineTo(32, 128);
        g.moveTo(96, 64);
        g.lineTo(96, 128);
        g.stroke();

        g.fillStyle = "#2b2522";
        const nails = [[8, 8], [S - 8, 8], [8, S - 8], [S - 8, S - 8], [58, 16], [70, 48]];
        for (let i = 0; i < nails.length; i++) {
            g.beginPath();
            g.arc(nails[i][0], nails[i][1], 2.2, 0, Math.PI * 2);
            g.fill();
        }

        g.strokeStyle = PAL.ink;
        g.lineWidth = 3.2;
        g.strokeRect(1.5, 1.5, S - 3, S - 3);
        return c;
    }

    function ensureTiles() {
        if (!stoneConcreteTile) stoneConcreteTile = buildStoneConcreteTile();
    }

    function getBlockTileCanvases() {
        if (crateTiles) return crateTiles;
        crateTiles = [buildWoodCrateTile(0), buildWoodCrateTile(1), buildWoodCrateTile(0)];
        return crateTiles;
    }

    // ---------- 4-Block Terraria Interior Depth Fog (#06090b) ----------
    const fogCache = {
        sig: "",
        canvas: null,
        minX: 0,
        minY: 0,
        width: 0,
        height: 0,
        cell: 60,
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

        const cols = Math.max(4, Math.min(300, Math.ceil((maxX - minX) / CELL)));
        const rows = Math.max(4, Math.min(200, Math.ceil((maxY - minY) / CELL)));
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

        // 4-block falloff: 0% -> 28% -> 55% -> 80% -> 96% (#06090b)
        const alphaByDepth = [0, 0, 71, 140, 204, 245];
        const fc = makeCanvas(cols, rows);
        const fg = fc.getContext("2d");
        const img = fg.createImageData(cols, rows);
        const data = img.data;
        for (let i = 0; i < total; i++) {
            if (!solid[i]) continue;
            const a = alphaByDepth[Math.min(5, dist[i])];
            const o = i * 4;
            data[o] = 6;     // #06
            data[o + 1] = 9; // #09
            data[o + 2] = 11;// #0b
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
        pad: 72,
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
                    topSpans: [],
                    botSpans: [],
                    sideSegs: [],
                    mapPath: null,
                    exposedOutlinePath: null,
                    canvas: null,
                    bakedDetail: null,
                };
                chunks.set(key, ch);
            }
            return ch;
        }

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

        const allTopSpans = [];
        const allBotSpans = [];
        const allSideSegs = [];

        for (let bi = 0; bi < mapList.length; bi++) {
            const body = mapList[bi];
            if (!body || !body.vertices || body.vertices.length < 3) continue;
            const parts = getPolygonParts(body);
            for (let pi = 0; pi < parts.length; pi++) {
                const verts = parts[pi].vertices;
                if (!verts || verts.length < 3) continue;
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

                    const steps = Math.max(1, Math.ceil(len / 26));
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
                        const seg = { x0: ax, y0: ay, x1: bx, y1: by, nx, ny, len: spanLen };
                        if (ny < -0.25) {
                            allTopSpans.push(seg);
                        } else if (ny > 0.55) {
                            allBotSpans.push(seg);
                        } else {
                            allSideSegs.push(seg);
                        }
                    };

                    for (let s = 0; s < steps; s++) {
                        const tm = (s + 0.5) / steps;
                        const mx = v0.x + dx * tm;
                        const my = v0.y + dy * tm;
                        // Filter out shared internal seams using Matter.Query.point (6px & 2px outward)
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

        const distribute = (arr, field) => {
            for (let i = 0; i < arr.length; i++) {
                const s = arr[i];
                const c0x = Math.floor((Math.min(s.x0, s.x1) - pad) / CS);
                const c1x = Math.floor((Math.max(s.x0, s.x1) + pad) / CS);
                const c0y = Math.floor((Math.min(s.y0, s.y1) - pad) / CS);
                const c1y = Math.floor((Math.max(s.y0, s.y1) + pad) / CS);
                for (let cx = c0x; cx <= c1x; cx++) {
                    for (let cy = c0y; cy <= c1y; cy++) {
                        const ch = chunks.get(`${cx},${cy}`);
                        if (ch) ch[field].push(s);
                    }
                }
            }
        };
        distribute(allTopSpans, "topSpans");
        distribute(allBotSpans, "botSpans");
        distribute(allSideSegs, "sideSegs");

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
            for (let i = 0; i < ch.sideSegs.length; i++) {
                ep.moveTo(ch.sideSegs[i].x0, ch.sideSegs[i].y0);
                ep.lineTo(ch.sideSegs[i].x1, ch.sideSegs[i].y1);
            }
            for (let i = 0; i < ch.botSpans.length; i++) {
                ep.moveTo(ch.botSpans[i].x0, ch.botSpans[i].y0);
                ep.lineTo(ch.botSpans[i].x1, ch.botSpans[i].y1);
            }
            ch.exposedOutlinePath = ep;
        });

        terrainCache.chunks = chunks;
    }

    // ---------- Glowing Cyan Bioluminescent Mushrooms (#64dfdf) ----------
    function drawMushroom(g, x, y, stemH, capR, lean) {
        const topX = x + lean * stemH;
        const topY = y - stemH;

        const gr = capR * 3.0;
        const glow = g.createRadialGradient(topX, topY - capR * 0.2, capR * 0.2, topX, topY - capR * 0.2, gr);
        glow.addColorStop(0, "rgba(100, 223, 223, 0.36)");
        glow.addColorStop(0.55, "rgba(100, 223, 223, 0.11)");
        glow.addColorStop(1, "rgba(100, 223, 223, 0)");
        g.fillStyle = glow;
        g.beginPath();
        g.arc(topX, topY - capR * 0.2, gr, 0, Math.PI * 2);
        g.fill();

        g.lineCap = "round";
        g.strokeStyle = PAL.ink;
        g.lineWidth = Math.max(3.2, capR * 0.42) + 2.2;
        g.beginPath();
        g.moveTo(x, y + 1);
        g.quadraticCurveTo(x + lean * stemH * 0.35, y - stemH * 0.55, topX, topY);
        g.stroke();
        g.strokeStyle = PAL.shroomStem;
        g.lineWidth = Math.max(2.0, capR * 0.38);
        g.stroke();

        g.save();
        g.translate(topX, topY);
        g.rotate(lean * 0.45);
        g.beginPath();
        g.moveTo(-capR, 1.5);
        g.bezierCurveTo(-capR * 1.05, -capR * 1.05, capR * 1.05, -capR * 1.05, capR, 1.5);
        g.quadraticCurveTo(0, -1.6, -capR, 1.5);
        g.closePath();

        const cg = g.createRadialGradient(-capR * 0.22, -capR * 0.52, capR * 0.1, 0, -capR * 0.15, capR * 1.2);
        cg.addColorStop(0, PAL.shroomSpec);
        cg.addColorStop(0.45, PAL.shroomGlow);
        cg.addColorStop(1, "#27a5a1");
        g.fillStyle = cg;
        g.fill();
        g.strokeStyle = PAL.ink;
        g.lineWidth = 1.6;
        g.stroke();

        g.fillStyle = "rgba(235, 255, 252, 0.86)";
        g.beginPath();
        g.ellipse(-capR * 0.25, -capR * 0.44, capR * 0.22, capR * 0.11, -0.35, 0, Math.PI * 2);
        g.fill();
        g.restore();
    }

    function drawMushroomCluster(g, x, y, seed) {
        const big = hash2(seed, 2, 417) > 0.45;
        drawMushroom(g, x - 11, y + 1, 9 + hash2(seed, 3, 417) * 6, 4.8 + hash2(seed, 4, 417) * 2.8, -0.26);
        drawMushroom(g, x, y, (big ? 16 : 12) + hash2(seed, 5, 417) * 8, (big ? 9.5 : 7.2) + hash2(seed, 6, 417) * 3.5, (hash2(seed, 7, 417) - 0.5) * 0.2);
        drawMushroom(g, x + 11, y + 1, 8 + hash2(seed, 8, 417) * 6, 4.5 + hash2(seed, 9, 417) * 2.8, 0.28);
    }

    // ---------- Tangled Copper Wiring Scraps ----------
    function drawCopperWireScrap(g, x, y, seed) {
        g.save();
        g.translate(x, y);
        g.lineCap = "round";
        for (let k = 0; k < 3; k++) {
            const w = 16 + hash2(seed, k, 619) * 18;
            const h = 4 + hash2(seed, k + 5, 619) * 7;
            const ox = (k - 1) * 7;
            g.beginPath();
            g.moveTo(ox - w * 0.5, 0);
            g.bezierCurveTo(ox - w * 0.2, -h, ox + w * 0.2, h * 0.35, ox + w * 0.5, -1);
            g.strokeStyle = PAL.ink;
            g.lineWidth = 4.0;
            g.stroke();
            g.strokeStyle = k === 1 ? PAL.copperHi : PAL.copper;
            g.lineWidth = 1.9;
            g.stroke();
        }
        g.restore();
    }

    // ---------- Exterior Riveted Rusted-Iron Walkway Cap + Props ----------
    function drawRustedWalkwayCap(g, span) {
        const len = span.len;
        if (len < 8) return;

        const flip = (span.x1 - span.x0) < 0;
        const x0 = flip ? span.x1 : span.x0;
        const y0 = flip ? span.y1 : span.y0;
        const x1 = flip ? span.x0 : span.x1;
        const y1 = flip ? span.y0 : span.y1;
        const ang = Math.atan2(y1 - y0, x1 - x0);
        const capH = 11.5;
        const overhang = Math.min(3.5, len * 0.08);
        const isFlat = span.ny < -0.88;

        // 1. Props sitting right ON TOP of the walkway cap (drawn before cap lip overlaps bottom 1px)
        if (len >= 68) {
            const mSpacing = 290;
            const mStart = Math.ceil((x0 + 48) / mSpacing) * mSpacing;
            for (let mx = mStart; mx < x1 - 48; mx += mSpacing) {
                const cell = Math.round(mx / mSpacing);
                const roll = hash2(cell, Math.round(y0 / 50), 331);
                const u = (mx - x0) / Math.max(1, x1 - x0);
                if (u < 0.08 || u > 0.92) continue;
                const my = y0 + (y1 - y0) * u - 1.5;

                if (roll > 0.54) {
                    drawMushroomCluster(g, mx, my, Math.abs(cell * 47 + Math.round(y0)) | 0);
                } else if (roll > 0.28 && isFlat) {
                    drawCopperWireScrap(g, mx, my, cell);
                } else if (roll < 0.16 && isFlat) {
                    // Half-buried small tarnished brass gear resting on ledge
                    g.save();
                    g.beginPath();
                    g.rect(mx - 22, my - 24, 44, 25);
                    g.clip();
                    drawBrassGear(g, mx, my + 2, 13 + roll * 32, 10, 4, 0.95);
                    g.restore();
                }
            }
        }

        // 2. Riveted rusted-iron walkway cap plate (#5c3a28 with #3b2317 rivets & #0a0d0f ink outline)
        g.save();
        g.translate(x0, y0);
        g.rotate(ang);

        // Soft drop shadow underneath plate lip onto the concrete wall
        g.fillStyle = "rgba(4, 7, 9, 0.56)";
        g.fillRect(-overhang, capH - 1, len + overhang * 2, 6);

        // Plate body gradient
        const rg = g.createLinearGradient(0, -2, 0, capH);
        rg.addColorStop(0, PAL.rustHi);
        rg.addColorStop(0.32, PAL.rustMid);
        rg.addColorStop(0.78, "#472b1d");
        rg.addColorStop(1, PAL.rustDark);
        g.fillStyle = rg;
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.4;
        g.beginPath();
        g.roundRect(-overhang, -2, len + overhang * 2, capH, 2);
        g.fill();
        g.stroke();

        // Subtle metallic worn sheen patches along the top lip
        g.fillStyle = "rgba(165, 128, 104, 0.28)";
        g.fillRect(-overhang + 2, -0.8, len + overhang * 2 - 4, 2.2);

        // Plate expansion seam lines + rivets (#3b2317)
        const plateStep = 84;
        for (let px = plateStep; px < len - 18; px += plateStep) {
            g.strokeStyle = PAL.ink;
            g.lineWidth = 1.4;
            g.beginPath();
            g.moveTo(px, -2);
            g.lineTo(px, capH - 2);
            g.stroke();
        }
        g.fillStyle = PAL.rustDark;
        for (let rx = 14; rx < len - 10; rx += 32) {
            g.beginPath();
            g.arc(rx, capH * 0.42, 1.8, 0, Math.PI * 2);
            g.fill();
        }
        g.restore();

        // 3. Occasional small brass gear decals bolted right below the walkway cap on flat edges
        if (isFlat && len >= 140) {
            const gSpacing = 420;
            const gStart = Math.ceil((x0 + 55) / gSpacing) * gSpacing;
            for (let gx = gStart; gx < x1 - 55; gx += gSpacing) {
                const cell = Math.round(gx / gSpacing);
                const roll = hash2(cell, Math.round(y0 / 40), 757);
                if (roll < 0.45) continue;
                const r1 = 10 + (roll - 0.45) * 14;
                const r2 = r1 * 0.68;
                drawBrassGear(g, gx, y0 + capH + r1 * 0.68, r1, 9, 4, 0.88);
                drawBrassGear(g, gx + r1 + r2 * 0.85, y0 + capH + r1 * 0.85, r2, 7, 0, 0.85);
            }
        }
    }

    // ---------- Underside Triangular Steel Gussets, Recessed Vent Grates & Condensation Drips ----------
    function drawCondensationDrip(g, x, y, len) {
        g.save();
        g.beginPath();
        g.moveTo(x - 3.2, y);
        g.quadraticCurveTo(x - 1.2, y + len * 0.72, x, y + len);
        g.quadraticCurveTo(x + 1.2, y + len * 0.72, x + 3.2, y);
        g.closePath();
        g.fillStyle = "rgba(168, 230, 226, 0.42)";
        g.fill();
        g.strokeStyle = "rgba(10, 13, 15, 0.65)";
        g.lineWidth = 1.0;
        g.stroke();

        if (len > 14) {
            g.fillStyle = "rgba(195, 242, 240, 0.55)";
            g.beginPath();
            g.arc(x, y + len + 7, 1.5, 0, Math.PI * 2);
            g.fill();
        }
        g.restore();
    }

    function drawUndersideDetails(g, span) {
        const len = span.len;
        if (len < 48 || span.ny < 0.88) return;
        const x0 = Math.min(span.x0, span.x1);
        const x1 = Math.max(span.x0, span.x1);
        const y = (span.y0 + span.y1) * 0.5;
        if (y > 2200) return;

        // 1. Triangular steel support gussets hanging beneath elevated underside spans (like image_6cf40783.png)
        if (len >= 160) {
            const sSpacing = 320;
            const sStart = Math.ceil((x0 + 80) / sSpacing) * sSpacing;
            for (let sx = sStart; sx < x1 - 80; sx += sSpacing) {
                const cell = Math.round(sx / sSpacing);
                const roll = hash2(cell, Math.round(y / 50), 823);
                if (roll < 0.40) continue;

                const gw = 64 + (roll - 0.4) * 32;
                const gh = 26 + (roll - 0.4) * 14;
                g.save();
                g.beginPath();
                g.moveTo(sx - gw * 0.5, y);
                g.lineTo(sx + gw * 0.5, y);
                g.lineTo(sx, y + gh);
                g.closePath();
                g.fillStyle = "#3f291d";
                g.fill();
                g.strokeStyle = PAL.ink;
                g.lineWidth = 2.2;
                g.stroke();

                // Vertical rusted steel stiffening ribs inside triangular gusset
                g.strokeStyle = PAL.ink;
                g.lineWidth = 2.2;
                const ribs = 6;
                for (let r = 1; r < ribs; r++) {
                    const u = r / ribs;
                    const rx = sx - gw * 0.5 + u * gw;
                    const rBot = y + gh * (1 - Math.abs(u - 0.5) * 2);
                    g.beginPath();
                    g.moveTo(rx, y);
                    g.lineTo(rx, rBot);
                    g.stroke();
                }
                // Condensation drop hanging from gusset apex
                drawCondensationDrip(g, sx, y + gh, 12 + roll * 10);
                g.restore();
            }
        }

        // 2. Recessed vertical vent grates (#14181a) embedded right above exposed bottom edge
        if (len >= 120) {
            const vSpacing = 290;
            const vStart = Math.ceil((x0 + 60) / vSpacing) * vSpacing;
            for (let vx = vStart; vx < x1 - 60; vx += vSpacing) {
                const cell = Math.round(vx / vSpacing);
                const roll = hash2(cell, Math.round(y / 50), 877);
                if (roll < 0.46) continue;
                const vw = 54;
                const vh = 20;
                const rx = vx - vw * 0.5;
                const ry = y - vh + 1;

                g.save();
                g.fillStyle = PAL.ventDark;
                g.strokeStyle = PAL.ink;
                g.lineWidth = 2.2;
                g.fillRect(rx, ry, vw, vh);
                g.strokeRect(rx, ry, vw, vh);
                g.strokeStyle = PAL.rustDark;
                g.lineWidth = 1.4;
                g.strokeRect(rx + 2, ry + 2, vw - 4, vh - 4);

                const slots = 6;
                const sw = (vw - 14 - (slots - 1) * 3) / slots;
                g.fillStyle = PAL.ventSlot;
                for (let s = 0; s < slots; s++) {
                    g.fillRect(rx + 7 + s * (sw + 3), ry + 4, sw, vh - 8);
                }
                g.restore();
            }
        }

        // 3. Subtle dripping condensation droplets along exposed ledges
        const dSpacing = 155;
        const dStart = Math.ceil((x0 + 26) / dSpacing) * dSpacing;
        for (let dx = dStart; dx < x1 - 26; dx += dSpacing) {
            const roll = hash2(Math.round(dx / 24), Math.round(y / 24), 929);
            if (roll > 0.56) {
                drawCondensationDrip(g, dx, y, 9 + (roll - 0.56) * 26);
            }
        }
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

        // 1. Unified Stone-Concrete Interior Fill — NO individual polygon outlines!
        const pat = g.createPattern(stoneConcreteTile, "repeat");
        g.fillStyle = pat || PAL.stoneBase;
        g.strokeStyle = pat || PAL.stoneBase;
        g.lineWidth = 1.5;
        g.lineJoin = "miter";
        g.stroke(ch.mapPath); // seals ~0.5px AA hairlines between flush blocks
        g.fill(ch.mapPath);

        if (showDetail) {
            // 2. Clipped 4-block Terraria interior depth fog (#06090b) & subtle edge AO
            g.save();
            g.clip(ch.mapPath);
            if (fogCache.canvas) {
                g.imageSmoothingEnabled = true;
                g.drawImage(fogCache.canvas, fogCache.minX, fogCache.minY, fogCache.width, fogCache.height);
            }
            g.lineCap = "round";
            g.lineJoin = "round";
            g.strokeStyle = "rgba(4, 7, 9, 0.36)";
            g.lineWidth = 14;
            g.stroke(ch.exposedOutlinePath);
            g.strokeStyle = "rgba(110, 128, 138, 0.16)";
            g.lineWidth = 3.0;
            g.stroke(ch.exposedOutlinePath);
            g.restore();

            // 3. Exterior-only crisp dark ink outline on side & underside edges
            g.lineCap = "round";
            g.lineJoin = "round";
            g.strokeStyle = PAL.ink;
            g.lineWidth = 3.2;
            g.stroke(ch.exposedOutlinePath);

            // 4. Underside steel gussets, recessed vertical vent grates & condensation drips
            for (let i = 0; i < ch.botSpans.length; i++) {
                drawUndersideDetails(g, ch.botSpans[i]);
            }

            // 5. Exterior-only riveted rusted-iron walkway caps, copper wires, mushrooms & brass gear decals
            for (let i = 0; i < ch.topSpans.length; i++) {
                drawRustedWalkwayCap(g, ch.topSpans[i]);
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
            ? simulation.draw.updateViewBounds(320)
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
        } finally {
            ctx.restore();
            ctx.globalAlpha = 1.0;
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

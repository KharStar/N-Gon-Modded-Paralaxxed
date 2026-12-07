// High-detail procedural 4-layer subterranean aqueduct parallax backdrop and
// hand-inked mossy stone masonry terrain renderer for the "sewers" level.
// Features offscreen-cached static parallax layers & terrain chunks for locked
// 60 FPS, strict canvas state isolation, 4-block Terraria interior depth fog,
// Matter.Query.point (6px & 2px) shared-seam filtering, exterior-only olive
// moss caps, reflective cyan puddles, glowing bioluminescent cyan mushrooms,
// underside recessed iron drainage grates with translucent drips, and worn
// wood-and-iron-bolt dynamic block/seesaw textures.
const sewersRenderer = (() => {
    "use strict";

    // ---------- Palette ----------
    const PAL = {
        ink: "#0a0f0e",
        archInk: "#090e0d",
        bgDeep: "#0b1312",
        bgLight: "#13201e",
        archStone: "#182624",
        archStoneLight: "#213330",
        archTunnel: "#070c0b",
        gateRim: "#1a2221",
        gateBar: "#3a2e28",
        gateBarLight: "#534239",
        pipeBody: "#2a3533",
        pipeLight: "#445450",
        pipeDark: "#151c1b",
        pipeRust: "#4f3629",
        brickA: "#24312d",
        brickB: "#1d2824",
        brickC: "#2a3833",
        brickRim: "#3a4d47",
        depthFog: "#070b0a",
        mossDark: "#27402c",
        mossMid: "#3c5e41",
        mossTip: "#5f8a5b",
        mossSpec: "#7ba872",
        puddle: "#48cae4",
        puddleSpec: "#b8f2e6",
        shroomGlow: "#64dfdf",
        shroomCap: "#52e3db",
        shroomSpec: "#c8fff8",
        shroomStem: "#9adbd6",
        grateDark: "#141918",
        grateSlot: "#060908",
        grateRust: "#3c3029",
        drip: "#80ffdb",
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

    // ---------- Pipe & Hardware Helpers ----------
    function drawCorrodedPipe(g, x0, y0, x1, y1, r, seed) {
        const dx = x1 - x0;
        const dy = y1 - y0;
        const len = Math.hypot(dx, dy);
        if (len < 2) return;
        const ang = Math.atan2(dy, dx);
        g.save();
        g.translate(x0, y0);
        g.rotate(ang);

        const grad = g.createLinearGradient(0, -r, 0, r);
        grad.addColorStop(0, PAL.pipeLight);
        grad.addColorStop(0.28, PAL.pipeBody);
        grad.addColorStop(0.68, "#1f2927");
        grad.addColorStop(1, PAL.pipeDark);
        g.fillStyle = grad;
        g.fillRect(0, -r, len, r * 2);

        // Corroded rust blotches (#4f3629)
        const count = Math.max(1, Math.floor(len / 72));
        for (let i = 0; i < count; i++) {
            const px = (i + 0.3 + hash2(i, seed, 101) * 0.45) * (len / count);
            const pw = 16 + hash2(i, seed, 102) * 32;
            const py = (hash2(i, seed, 103) - 0.4) * r * 1.1;
            g.fillStyle = "rgba(86, 56, 40, 0.46)";
            g.beginPath();
            g.ellipse(px, py, pw * 0.5, r * 0.42, 0.12, 0, Math.PI * 2);
            g.fill();
        }

        // Subtle cyan overhead specular edge
        g.fillStyle = "rgba(100, 223, 223, 0.12)";
        g.fillRect(0, -r + 1.8, len, Math.max(1.8, r * 0.2));

        // Crisp dark ink borders
        g.strokeStyle = PAL.archInk;
        g.lineWidth = 2.4;
        g.beginPath();
        g.moveTo(0, -r);
        g.lineTo(len, -r);
        g.moveTo(0, r);
        g.lineTo(len, r);
        g.stroke();
        g.restore();
    }

    function drawPipeFlange(g, x, y, r, vertical) {
        g.save();
        g.translate(x, y);
        if (!vertical) g.rotate(Math.PI * 0.5);
        const fw = 11;
        const fh = r * 2 + 12;
        g.fillStyle = "#2b3532";
        g.strokeStyle = PAL.archInk;
        g.lineWidth = 2.1;
        g.beginPath();
        g.roundRect(-fw * 0.5, -fh * 0.5, fw, fh, 2.5);
        g.fill();
        g.stroke();
        g.fillStyle = "rgba(86, 56, 40, 0.45)";
        g.fillRect(-fw * 0.4, -fh * 0.2, fw * 0.8, fh * 0.4);
        g.beginPath();
        g.moveTo(0, -fh * 0.5);
        g.lineTo(0, fh * 0.5);
        g.lineWidth = 1.2;
        g.stroke();
        g.restore();
    }

    function drawValveWheel(g, x, y, r) {
        g.save();
        g.translate(x, y);
        // Outer iron wheel rim with rust tint
        g.beginPath();
        g.arc(0, 0, r, 0, Math.PI * 2);
        g.lineWidth = 6.2;
        g.strokeStyle = PAL.archInk;
        g.stroke();
        g.lineWidth = 3.2;
        g.strokeStyle = "#4d3a30";
        g.stroke();

        // Cross spokes
        for (let s = 0; s < 4; s++) {
            const a = (s * Math.PI) / 4 + 0.25;
            g.beginPath();
            g.moveTo(-Math.cos(a) * (r - 2), -Math.sin(a) * (r - 2));
            g.lineTo(Math.cos(a) * (r - 2), Math.sin(a) * (r - 2));
            g.lineWidth = 3.8;
            g.strokeStyle = PAL.archInk;
            g.stroke();
            g.lineWidth = 1.8;
            g.strokeStyle = "#5c453a";
            g.stroke();
        }
        g.fillStyle = "#3a4542";
        g.strokeStyle = PAL.archInk;
        g.lineWidth = 1.6;
        g.beginPath();
        g.arc(0, 0, r * 0.24, 0, Math.PI * 2);
        g.fill();
        g.stroke();
        g.restore();
    }

    function drawTranslucentDrip(g, x, y, w, len, alpha) {
        g.save();
        g.beginPath();
        g.moveTo(x - w * 0.5, y);
        g.bezierCurveTo(
            x - w * 0.34, y + len * 0.38,
            x - w * 0.22, y + len * 0.85,
            x, y + len
        );
        g.bezierCurveTo(
            x + w * 0.22, y + len * 0.85,
            x + w * 0.34, y + len * 0.38,
            x + w * 0.5, y
        );
        g.closePath();
        g.fillStyle = `rgba(128, 255, 219, ${(alpha || 0.36).toFixed(3)})`;
        g.fill();
        g.strokeStyle = `rgba(10, 15, 14, ${((alpha || 0.36) * 1.45).toFixed(3)})`;
        g.lineWidth = 1.25;
        g.stroke();
        // Tiny bead highlight near tip
        if (len > 14) {
            g.fillStyle = `rgba(220, 255, 246, ${((alpha || 0.36) * 1.15).toFixed(3)})`;
            g.beginPath();
            g.arc(x - w * 0.08, y + len * 0.72, Math.max(0.8, w * 0.12), 0, Math.PI * 2);
            g.fill();
        }
        g.restore();
    }

    // ---------- Offscreen Backdrop Cache (4 Parallax Layers) ----------
    const bgCache = {
        h: 0,
        period1: 1200,
        period2: 1600,
        period3: 1600,
        layer1: null, // 0.05x deep slate-teal brick cavern walls
        layer2: null, // 0.12x recessed semicircular brick archways & circular sluice gates
        layer3: null, // 0.20x overhead corroded pipes, valves & dark vertical pillars
        mistTile: null,
        dripAnchors: [],
        spores: null,
    };

    function buildLayer1Wall(pw, h) {
        const c = makeCanvas(pw, h);
        const g = c.getContext("2d");
        const rand = mulberry32(60123);

        // Deep cavern slate-teal base gradient (#0b1312 -> #13201e)
        const base = g.createLinearGradient(0, 0, 0, h);
        base.addColorStop(0, PAL.bgDeep);
        base.addColorStop(0.35, PAL.bgLight);
        base.addColorStop(0.75, "#0f1a18");
        base.addColorStop(1, "#080e0d");
        g.fillStyle = base;
        g.fillRect(0, 0, pw, h);

        // Subtle hand-inked distant masonry brick rows
        const bw = 60;
        const bh = 28;
        const rows = Math.ceil(h / bh) + 1;
        const cols = Math.ceil(pw / bw) + 1;
        for (let r = 0; r < rows; r++) {
            const ox = (r & 1) ? bw * 0.5 : 0;
            const y = r * bh;
            for (let col = -1; col < cols; col++) {
                const x = col * bw + ox;
                const v = hash2(col & 15, r, 41);
                if (v > 0.62) {
                    g.fillStyle = "rgba(32, 54, 50, 0.22)";
                    g.fillRect(x + 1, y + 1, bw - 2, bh - 2);
                } else if (v < 0.25) {
                    g.fillStyle = "rgba(5, 10, 9, 0.26)";
                    g.fillRect(x + 1, y + 1, bw - 2, bh - 2);
                }
                // Faint damp moss smudge in occasional distant joints
                if (v > 0.88) {
                    g.fillStyle = "rgba(52, 86, 60, 0.14)";
                    g.fillRect(x + 2, y + 1, bw * 0.6, 5);
                }
            }
        }

        // Masonry mortar lines
        g.strokeStyle = "rgba(6, 11, 10, 0.58)";
        g.lineWidth = 1.4;
        g.beginPath();
        for (let r = 0; r <= rows; r++) {
            const y = r * bh;
            g.moveTo(0, y);
            g.lineTo(pw, y);
            const ox = (r & 1) ? bw * 0.5 : 0;
            for (let col = 0; col <= cols; col++) {
                const x = col * bw + ox;
                g.moveTo(x, y);
                g.lineTo(x, y + bh);
            }
        }
        g.stroke();

        // Subtle vertical water-stain seepage gradients
        for (let i = 0; i < 14; i++) {
            const sx = rand() * pw;
            const sw = 38 + rand() * 88;
            const sh = h * (0.35 + rand() * 0.55);
            const sy = rand() * (h * 0.25);
            const sg = g.createLinearGradient(0, sy, 0, sy + sh);
            sg.addColorStop(0, "rgba(7, 13, 12, 0.42)");
            sg.addColorStop(0.5, "rgba(18, 36, 33, 0.18)");
            sg.addColorStop(1, "rgba(7, 13, 12, 0)");
            g.fillStyle = sg;
            g.fillRect(sx - sw * 0.5, sy, sw, sh);
        }

        // Subtle bioluminescent teal atmospheric damp glows far back
        for (let i = 0; i < 5; i++) {
            const gx = (i + 0.5) * (pw / 5);
            const gy = h * (0.34 + (i % 2) * 0.22);
            const gr = h * 0.34;
            const gg = g.createRadialGradient(gx, gy, 8, gx, gy, gr);
            gg.addColorStop(0, "rgba(100, 223, 223, 0.08)");
            gg.addColorStop(1, "rgba(11, 19, 18, 0)");
            g.fillStyle = gg;
            g.fillRect(gx - gr, gy - gr, gr * 2, gr * 2);
        }

        return c;
    }

    function drawBrickArchway(g, cx, springY, innerR, footY, kind, seed) {
        const outerR = innerR + 34;

        g.save();
        // Dark tunnel cavity interior
        g.beginPath();
        g.moveTo(cx - innerR, footY);
        g.lineTo(cx - innerR, springY);
        g.arc(cx, springY, innerR, Math.PI, 0, false);
        g.lineTo(cx + innerR, footY);
        g.closePath();

        if (kind === "tunnel") {
            // Deep receding vaulted dark tunnel with concentric fade arches
            const tg = g.createRadialGradient(cx, springY + innerR * 0.22, innerR * 0.12, cx, springY, innerR * 1.35);
            tg.addColorStop(0, "#1d2d2b");
            tg.addColorStop(0.45, "#0d1615");
            tg.addColorStop(1, PAL.archTunnel);
            g.fillStyle = tg;
            g.fill();

            g.save();
            g.clip();
            // Concentric receding inner brick rings
            for (let k = 1; k <= 3; k++) {
                const rr = innerR * (1 - k * 0.22);
                const sy = springY + k * 14;
                g.fillStyle = `rgba(6, 11, 10, ${(0.24 + k * 0.16).toFixed(2)})`;
                g.beginPath();
                g.moveTo(cx - rr, footY);
                g.lineTo(cx - rr, sy);
                g.arc(cx, sy, rr, Math.PI, 0, false);
                g.lineTo(cx + rr, footY);
                g.closePath();
                g.fill();
                g.strokeStyle = "rgba(9, 14, 13, 0.55)";
                g.lineWidth = 1.6;
                g.stroke();
            }
            // Faint radial masonry lines inside vault
            g.strokeStyle = "rgba(9, 14, 13, 0.45)";
            g.lineWidth = 1.2;
            for (let r = 1; r <= 7; r++) {
                const yy = springY - innerR + (r / 7) * (footY - (springY - innerR));
                g.beginPath();
                g.moveTo(cx - innerR, yy);
                g.lineTo(cx + innerR, yy);
                g.stroke();
            }
            g.restore();
        } else if (kind === "archedGate") {
            // Double iron-barred arched sluice gate (matching image_c530a91a.png)
            g.fillStyle = "#080d0c";
            g.fill();

            g.save();
            g.clip();

            // Rusted vertical iron bars (#3a2e28)
            const barSpacing = 22;
            for (let bx = cx - innerR + 14; bx <= cx + innerR - 14; bx += barSpacing) {
                const bg = g.createLinearGradient(bx - 4, 0, bx + 4, 0);
                bg.addColorStop(0, PAL.gateBarLight);
                bg.addColorStop(0.5, PAL.gateBar);
                bg.addColorStop(1, "#1e1714");
                g.fillStyle = bg;
                g.fillRect(bx - 4, springY - innerR, 8, footY - (springY - innerR));
                g.strokeStyle = PAL.archInk;
                g.lineWidth = 1.4;
                g.strokeRect(bx - 4, springY - innerR, 8, footY - (springY - innerR));
            }

            // Center double-door vertical stiles
            g.fillStyle = "#2b2522";
            g.strokeStyle = PAL.archInk;
            g.lineWidth = 2.2;
            g.fillRect(cx - 11, springY - innerR, 10, footY - (springY - innerR));
            g.strokeRect(cx - 11, springY - innerR, 10, footY - (springY - innerR));
            g.fillRect(cx + 1, springY - innerR, 10, footY - (springY - innerR));
            g.strokeRect(cx + 1, springY - innerR, 10, footY - (springY - innerR));

            // Horizontal iron crossbar strap with rivets
            const crossY = springY + (footY - springY) * 0.28;
            g.fillStyle = "#332924";
            g.fillRect(cx - innerR, crossY - 12, innerR * 2, 24);
            g.strokeRect(cx - innerR, crossY - 12, innerR * 2, 24);
            g.fillStyle = "#5c4a40";
            for (let rx = cx - innerR + 18; rx < cx + innerR - 14; rx += 28) {
                g.beginPath();
                g.arc(rx, crossY, 2.2, 0, Math.PI * 2);
                g.fill();
            }

            // Inner iron gate frame ring
            g.beginPath();
            g.moveTo(cx - innerR + 6, footY);
            g.lineTo(cx - innerR + 6, springY);
            g.arc(cx, springY, innerR - 6, Math.PI, 0, false);
            g.lineTo(cx + innerR - 6, footY);
            g.strokeStyle = PAL.gateRim;
            g.lineWidth = 12;
            g.stroke();
            g.strokeStyle = PAL.archInk;
            g.lineWidth = 2.2;
            g.stroke();

            g.restore();
        } else {
            // Back brick wall inside archway with a recessed circular iron-barred sluice gate (matching image_08728fed.png)
            g.fillStyle = "#111c1a";
            g.fill();

            g.save();
            g.clip();
            // Subtle back bricks
            g.strokeStyle = "rgba(8, 13, 12, 0.55)";
            g.lineWidth = 1.2;
            for (let yy = springY - innerR; yy < footY; yy += 22) {
                g.beginPath();
                g.moveTo(cx - innerR, yy);
                g.lineTo(cx + innerR, yy);
                g.stroke();
            }

            const gr = innerR * 0.52;
            const gy = springY + (footY - springY) * 0.22;
            // Circular sluice cavity
            g.fillStyle = "#060a09";
            g.beginPath();
            g.arc(cx, gy, gr, 0, Math.PI * 2);
            g.fill();

            g.save();
            g.beginPath();
            g.arc(cx, gy, gr, 0, Math.PI * 2);
            g.clip();
            const bStep = Math.max(12, gr * 0.28);
            for (let bx = cx - gr + bStep * 0.5; bx < cx + gr; bx += bStep) {
                g.fillStyle = PAL.gateBar;
                g.fillRect(bx - 3.2, gy - gr, 6.4, gr * 2);
                g.strokeStyle = PAL.archInk;
                g.lineWidth = 1.2;
                g.strokeRect(bx - 3.2, gy - gr, 6.4, gr * 2);
            }
            g.restore();

            // Thick circular cast-iron rim (#1a2221)
            g.beginPath();
            g.arc(cx, gy, gr + 5, 0, Math.PI * 2);
            g.strokeStyle = PAL.archInk;
            g.lineWidth = 15;
            g.stroke();
            g.strokeStyle = PAL.gateRim;
            g.lineWidth = 10;
            g.stroke();
            g.beginPath();
            g.arc(cx, gy, gr + 9, Math.PI * 1.05, Math.PI * 1.95);
            g.strokeStyle = "rgba(100, 223, 223, 0.14)";
            g.lineWidth = 1.8;
            g.stroke();
            g.restore();
        }

        // Semicircular brick archway voussoir stone ring (#182624 with #090e0d ink outlines)
        const stones = 15;
        for (let i = 0; i < stones; i++) {
            const a0 = Math.PI + (i / stones) * Math.PI;
            const a1 = Math.PI + ((i + 1) / stones) * Math.PI;
            const isKey = i === Math.floor(stones / 2);
            const rOut = isKey ? outerR + 6 : outerR + (hash2(i, seed, 211) - 0.5) * 4;
            g.beginPath();
            g.arc(cx, springY, rOut, a0, a1, false);
            g.arc(cx, springY, innerR, a1, a0, true);
            g.closePath();
            g.fillStyle = (i % 2 === 0) ? PAL.archStone : PAL.archStoneLight;
            g.fill();
            g.strokeStyle = PAL.archInk;
            g.lineWidth = 2.0;
            g.stroke();

            // Occasional mossy patch on upper arch stones
            if (hash2(i, seed, 215) > 0.68 && i > 2 && i < stones - 3) {
                g.fillStyle = "rgba(60, 94, 65, 0.42)";
                g.fill();
            }
        }

        // Side pier ashlar blocks extending down to footY
        const pierW = outerR - innerR;
        const blockH = 26;
        for (const side of [-1, 1]) {
            const px = side < 0 ? cx - outerR : cx + innerR;
            for (let y = springY; y < footY; y += blockH) {
                const bh = Math.min(blockH, footY - y);
                g.fillStyle = (((y / blockH) | 0) % 2 === 0) ? PAL.archStone : "#14211f";
                g.fillRect(px, y, pierW, bh);
                g.strokeStyle = PAL.archInk;
                g.lineWidth = 1.9;
                g.strokeRect(px, y, pierW, bh);
                if (hash2(side + 2, (y / blockH) | 0, seed) > 0.78) {
                    g.fillStyle = "rgba(60, 94, 65, 0.36)";
                    g.fillRect(px + 2, y + 1, pierW * 0.55, 6);
                }
            }
        }

        g.restore();
    }

    function buildLayer2Archways(pw, h) {
        const c = makeCanvas(pw, h);
        const g = c.getContext("2d");

        // Primary main-gallery aqueduct arches
        const span = pw / 4; // 400px per bay
        const innerR = Math.min(148, Math.max(96, span * 0.35));
        const springY = h * 0.44;
        const footY = h * 0.77;
        const kinds = ["tunnel", "circularGate", "tunnel", "archedGate"];
        for (let i = 0; i < 4; i++) {
            const cx = (i + 0.5) * span;
            drawBrickArchway(g, cx, springY, innerR, footY, kinds[i], 500 + i * 19);
        }

        // Horizontal cornice stone ledge dividing upper & lower sub-aqueduct gallery
        g.fillStyle = "#15211f";
        g.strokeStyle = PAL.archInk;
        g.lineWidth = 2.4;
        g.fillRect(0, footY - 4, pw, 16);
        g.strokeRect(0, footY - 4, pw, 16);

        // Lower sub-tier smaller sluice arches peeking along the bottom (like image_08728fed.png)
        const lowSpan = pw / 5;
        const lowR = Math.min(92, lowSpan * 0.34);
        const lowSpring = footY + 76;
        for (let i = 0; i < 5; i++) {
            const cx = (i + 0.5) * lowSpan;
            const kind = (i % 3 === 1) ? "tunnel" : "circularGate";
            drawBrickArchway(g, cx, lowSpring, lowR, h + 12, kind, 700 + i * 13);
        }

        return c;
    }

    function buildLayer3PipesAndPillars(pw, h) {
        const c = makeCanvas(pw, h);
        const g = c.getContext("2d");
        const dripAnchors = [];

        // Dark vertical support pillars behind gameplay framing arch bays
        const pillarXs = [pw * 0.25, pw * 0.75];
        for (let i = 0; i < pillarXs.length; i++) {
            const px = pillarXs[i];
            const pwCol = 22;
            const pg = g.createLinearGradient(px - pwCol * 0.5, 0, px + pwCol * 0.5, 0);
            pg.addColorStop(0, "#1c2624");
            pg.addColorStop(0.4, "#121a18");
            pg.addColorStop(1, "#090e0d");
            g.fillStyle = pg;
            g.fillRect(px - pwCol * 0.5, 0, pwCol, h);
            g.strokeStyle = PAL.archInk;
            g.lineWidth = 2.2;
            g.strokeRect(px - pwCol * 0.5, 0, pwCol, h);
            // Horizontal collar bands
            for (let by = h * 0.22; by < h; by += h * 0.28) {
                g.fillStyle = "#222e2b";
                g.fillRect(px - pwCol * 0.65, by - 4, pwCol * 1.3, 8);
                g.strokeRect(px - pwCol * 0.65, by - 4, pwCol * 1.3, 8);
            }
        }

        // Overhead corroded industrial water pipes (#2a3533 with rust, flanged joints & wheel valves)
        const yTop = Math.max(44, Math.min(76, h * 0.08));
        const yLow = yTop + 44;

        // Primary continuous ceiling trunk pipe
        drawCorrodedPipe(g, 0, yTop, pw * 0.36, yTop, 16, 11);
        drawCorrodedPipe(g, pw * 0.36, yTop - 8, pw * 0.36, yLow + 8, 16, 12);
        drawCorrodedPipe(g, pw * 0.36, yLow, pw * 0.68, yLow, 16, 13);
        drawCorrodedPipe(g, pw * 0.68, yLow + 8, pw * 0.68, yTop - 8, 16, 14);
        drawCorrodedPipe(g, pw * 0.68, yTop, pw, yTop, 16, 15);

        // Secondary thinner parallel return pipe on right half
        drawCorrodedPipe(g, pw * 0.56, yTop + 18, pw * 0.94, yTop + 18, 10, 21);
        drawCorrodedPipe(g, pw * 0.56, 0, pw * 0.56, yTop + 20, 10, 22);
        drawCorrodedPipe(g, pw * 0.94, 0, pw * 0.94, yTop + 20, 10, 23);

        // Vertical ceiling risers & downpipes
        const risers = [pw * 0.12, pw * 0.44, pw * 0.62, pw * 0.84];
        for (let i = 0; i < risers.length; i++) {
            const rx = risers[i];
            const ry = (rx > pw * 0.36 && rx < pw * 0.68) ? yLow : yTop;
            drawCorrodedPipe(g, rx, 0, rx, ry, 11, 30 + i);
            drawPipeFlange(g, rx, ry - 18, 11, false);
        }

        // Single side drop pipe going down into the aqueduct (like image_c530a91a.png)
        drawCorrodedPipe(g, pw * 0.52, yLow, pw * 0.52, h * 0.75, 9, 44);
        drawPipeFlange(g, pw * 0.52, h * 0.42, 9, false);

        // Elbow joints
        const elbows = [
            [pw * 0.36, yTop], [pw * 0.36, yLow],
            [pw * 0.68, yLow], [pw * 0.68, yTop],
        ];
        g.fillStyle = PAL.pipeBody;
        g.strokeStyle = PAL.archInk;
        g.lineWidth = 2.4;
        for (let i = 0; i < elbows.length; i++) {
            g.beginPath();
            g.arc(elbows[i][0], elbows[i][1], 17, 0, Math.PI * 2);
            g.fill();
            g.stroke();
        }

        // Flanged joints + translucent slime/water drips
        const flanges = [
            [pw * 0.06, yTop], [pw * 0.22, yTop],
            [pw * 0.41, yLow], [pw * 0.56, yLow], [pw * 0.64, yLow],
            [pw * 0.76, yTop], [pw * 0.90, yTop],
        ];
        for (let i = 0; i < flanges.length; i++) {
            const [fx, fy] = flanges[i];
            drawPipeFlange(g, fx, fy, 16, true);
            if (i % 2 === 0) {
                drawTranslucentDrip(g, fx, fy + 21, 9, 16 + (i % 3) * 6, 0.38);
                dripAnchors.push({ x: fx, y: fy + 38, phase: i * 0.67 });
            }
        }

        // Wheel valves (matching image_08728fed.png)
        const valves = [
            { x: pw * 0.17, y: yTop + 16, r: 19 },
            { x: pw * 0.48, y: yLow + 16, r: 21 },
            { x: pw * 0.81, y: yTop + 16, r: 20 },
        ];
        for (let i = 0; i < valves.length; i++) {
            const v = valves[i];
            drawValveWheel(g, v.x, v.y, v.r);
            drawTranslucentDrip(g, v.x, v.y + v.r - 1, 8, 15, 0.34);
            dripAnchors.push({ x: v.x, y: v.y + v.r + 14, phase: i * 1.13 + 0.25 });
        }

        return { canvas: c, dripAnchors };
    }

    function buildMistTile(w, h) {
        const c = makeCanvas(w, h);
        const g = c.getContext("2d");
        const rand = mulberry32(31907);
        for (let i = 0; i < 22; i++) {
            const mx = (i / 22) * w + (rand() - 0.5) * 40;
            const my = h * (0.52 + rand() * 0.3);
            const rx = 115 + rand() * 140;
            const ry = h * (0.26 + rand() * 0.22);
            for (const ox of [-w, 0, w]) {
                const mg = g.createRadialGradient(mx + ox, my, 8, mx + ox, my, rx);
                mg.addColorStop(0, "rgba(124, 188, 182, 0.16)");
                mg.addColorStop(0.55, "rgba(72, 136, 130, 0.06)");
                mg.addColorStop(1, "rgba(11, 19, 18, 0)");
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

    function drawCeilingStormGrate(g, cx, topW, botW, gh) {
        g.save();
        // Sloped perspective metallic grate frame along top edge
        g.beginPath();
        g.moveTo(cx - topW * 0.5, 0);
        g.lineTo(cx + topW * 0.5, 0);
        g.lineTo(cx + botW * 0.5, gh);
        g.lineTo(cx - botW * 0.5, gh);
        g.closePath();
        g.fillStyle = "#22302e";
        g.fill();
        g.strokeStyle = PAL.archInk;
        g.lineWidth = 2.4;
        g.stroke();

        // Glowing cyan-teal backlit cutout inside grate
        const pad = 7;
        g.beginPath();
        g.moveTo(cx - topW * 0.5 + pad, 2);
        g.lineTo(cx + topW * 0.5 - pad, 2);
        g.lineTo(cx + botW * 0.5 - pad - 2, gh - 5);
        g.lineTo(cx - botW * 0.5 + pad + 2, gh - 5);
        g.closePath();
        const lg = g.createLinearGradient(0, 0, 0, gh);
        lg.addColorStop(0, "#b8fff6");
        lg.addColorStop(0.65, "#64dfdf");
        lg.addColorStop(1, "#3baea8");
        g.fillStyle = lg;
        g.fill();
        g.strokeStyle = PAL.archInk;
        g.lineWidth = 1.6;
        g.stroke();

        // Dark vertical iron grate bars in slight perspective
        const bars = 7;
        g.strokeStyle = "#162120";
        g.lineWidth = 4.2;
        g.beginPath();
        for (let b = 1; b < bars; b++) {
            const u = b / bars;
            const xTop = (cx - topW * 0.5 + pad) + u * (topW - pad * 2);
            const xBot = (cx - botW * 0.5 + pad + 2) + u * (botW - pad * 2 - 4);
            g.moveTo(xTop, 2);
            g.lineTo(xBot, gh - 5);
        }
        g.stroke();
        g.restore();
    }

    function ensureBackdrop(w, h) {
        const bh = Math.max(400, Math.round(h));
        if (bgCache.layer1 && Math.abs(bgCache.h - bh) < 40) return;
        bgCache.h = bh;
        bgCache.layer1 = buildLayer1Wall(bgCache.period1, bh);
        bgCache.layer2 = buildLayer2Archways(bgCache.period2, bh);
        const built3 = buildLayer3PipesAndPillars(bgCache.period3, bh);
        bgCache.layer3 = built3.canvas;
        bgCache.dripAnchors = built3.dripAnchors;
        bgCache.mistTile = buildMistTile(1024, Math.max(160, Math.round(bh * 0.30)));

        const rand = mulberry32(49281);
        bgCache.spores = [];
        for (let i = 0; i < 68; i++) {
            bgCache.spores.push({
                x: rand(),
                y: rand(),
                r: 0.9 + rand() * 2.2,
                speedY: 0.007 + rand() * 0.016,
                driftX: (rand() - 0.5) * 0.006,
                phase: rand() * Math.PI * 2,
                bright: rand() > 0.38,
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

            // Layer 1 (0.05x parallax): Deep slate-teal brick cavern walls
            const p1 = bgCache.period1;
            const x1 = -wrapMod(cx * 0.05, p1);
            const y1 = Math.max(-h * 0.06, Math.min(h * 0.06, -cy * 0.012));
            g.fillStyle = PAL.bgDeep;
            g.fillRect(0, 0, w, h);
            for (let xx = x1; xx < w; xx += p1) {
                g.drawImage(bgCache.layer1, xx, y1, p1, h);
            }

            // Layer 2 (0.12x parallax): Recessed semicircular brick archways & iron-barred sluice gates
            const p2 = bgCache.period2;
            const x2 = -wrapMod(cx * 0.12, p2);
            const y2 = Math.max(-h * 0.08, Math.min(h * 0.08, -cy * 0.025));
            for (let xx = x2; xx < w; xx += p2) {
                g.drawImage(bgCache.layer2, xx, y2, p2, h);
            }

            // Soft low-lying background mist hugging the archway floors
            const mistW = bgCache.mistTile.width;
            const mistH = bgCache.mistTile.height;
            const mxBack = -wrapMod(cx * 0.16 + t * 12, mistW);
            g.globalAlpha = 0.65;
            for (let xx = mxBack; xx < w; xx += mistW) {
                g.drawImage(bgCache.mistTile, xx, h * 0.74 - mistH * 0.65, mistW, mistH);
            }
            g.globalAlpha = 1.0;

            // Layer 3 (0.20x parallax): Overhead corroded water pipes, wheel valves & dark vertical support pillars
            const p3 = bgCache.period3;
            const x3 = -wrapMod(cx * 0.20, p3);
            const y3 = Math.max(-h * 0.06, Math.min(h * 0.06, -cy * 0.028));
            for (let xx = x3; xx < w; xx += p3) {
                g.drawImage(bgCache.layer3, xx, y3 * 0.5, p3, h);
                // Live slowly falling droplets from valve/flange mouths
                for (let di = 0; di < bgCache.dripAnchors.length; di++) {
                    const da = bgCache.dripAnchors[di];
                    const dx = xx + da.x;
                    if (dx < -10 || dx > w + 10) continue;
                    const cyc = (t * 0.38 + da.phase) % 1;
                    if (cyc < 0.75) {
                        const fall = cyc / 0.75;
                        const dy = da.y + y3 * 0.5 + fall * fall * 230;
                        const a = (1 - fall * 0.85) * 0.45;
                        g.fillStyle = `rgba(128, 255, 219, ${a.toFixed(3)})`;
                        g.beginPath();
                        g.ellipse(dx, dy, 1.9, 3.8, 0, 0, Math.PI * 2);
                        g.fill();
                    }
                }
            }

            // Layer 4 (Animated Overlay): Ceiling storm grates casting soft volumetric cyan-teal light shafts
            const gratePeriod = 540;
            const gStart = -wrapMod(cx * 0.10, gratePeriod);
            for (let gx = gStart + 210; gx < w + 260; gx += gratePeriod) {
                const idx = Math.round((gx + cx * 0.10) / gratePeriod);
                const pulse = 0.86 + 0.14 * Math.sin(t * 0.65 + idx * 1.7);
                const topW = 148;
                const botW = 176;
                const gh = 26;

                // Soft volumetric cyan-teal shaft (rgba(100, 223, 223, 0.08))
                g.save();
                g.globalCompositeOperation = "screen";
                const lean = 28;
                const sg = g.createLinearGradient(gx, gh, gx + lean, h * 0.82);
                sg.addColorStop(0, `rgba(100, 223, 223, ${(0.14 * pulse).toFixed(3)})`);
                sg.addColorStop(0.28, `rgba(100, 223, 223, ${(0.08 * pulse).toFixed(3)})`);
                sg.addColorStop(0.75, `rgba(100, 223, 223, ${(0.03 * pulse).toFixed(3)})`);
                sg.addColorStop(1, "rgba(100, 223, 223, 0)");
                g.fillStyle = sg;
                g.beginPath();
                g.moveTo(gx - botW * 0.46, gh - 2);
                g.lineTo(gx + botW * 0.46, gh - 2);
                g.lineTo(gx + lean + botW * 1.15, h * 0.86);
                g.lineTo(gx + lean - botW * 1.05, h * 0.86);
                g.closePath();
                g.fill();

                // Individual subtle grate-slat light streaks near top of shaft
                const slatAlpha = (0.065 * pulse).toFixed(3);
                g.fillStyle = `rgba(184, 242, 230, ${slatAlpha})`;
                for (let s = -2; s <= 2; s++) {
                    const sx = gx + s * 22;
                    g.beginPath();
                    g.moveTo(sx - 6, gh);
                    g.lineTo(sx + 6, gh);
                    g.lineTo(sx + s * 16 + lean * 0.5 + 14, h * 0.46);
                    g.lineTo(sx + s * 16 + lean * 0.5 - 14, h * 0.46);
                    g.closePath();
                    g.fill();
                }
                g.restore();

                // Draw the ceiling storm grate frame itself
                drawCeilingStormGrate(g, gx, topW, botW, gh);
            }

            // Drifting foreground low-lying mist
            const mxFront = -wrapMod(cx * 0.24 - t * 18, mistW);
            g.globalAlpha = 0.55;
            for (let xx = mxFront; xx < w; xx += mistW) {
                g.drawImage(bgCache.mistTile, xx, h - mistH * 0.82, mistW, mistH);
            }
            g.globalAlpha = 1.0;

            // Tiny glowing cyan fungal spores floating gently in the air
            if (bgCache.spores) {
                for (let i = 0; i < bgCache.spores.length; i++) {
                    const sp = bgCache.spores[i];
                    const px = wrapMod((sp.x + t * sp.driftX + Math.sin(t * 0.9 + sp.phase) * 0.008 - cx * 0.00016) * w, w);
                    const py = wrapMod((sp.y - t * sp.speedY - cy * 0.00008) * h, h);
                    const tw = 0.35 + 0.65 * Math.sin(t * 2.1 + sp.phase);
                    if (sp.bright) {
                        g.fillStyle = `rgba(100, 223, 223, ${(tw * 0.24).toFixed(3)})`;
                        g.beginPath();
                        g.arc(px, py, sp.r * 2.8, 0, Math.PI * 2);
                        g.fill();
                    }
                    g.fillStyle = sp.bright
                        ? `rgba(198, 255, 248, ${(tw * 0.82).toFixed(3)})`
                        : `rgba(100, 223, 223, ${(tw * 0.52).toFixed(3)})`;
                    g.beginPath();
                    g.arc(px, py, sp.r, 0, Math.PI * 2);
                    g.fill();
                }
            }
        } finally {
            g.restore();
            g.globalAlpha = 1.0;
            g.globalCompositeOperation = "source-over";
        }
    }

    // ---------- Procedural Tile Atlas (Mossy Stone Masonry & Worn Wood Beams) ----------
    let stoneTile = null;
    let blockTiles = null;

    function buildStoneMasonryTile() {
        const S = 256;
        const c = makeCanvas(S, S);
        const g = c.getContext("2d");
        const rand = mulberry32(73311);

        // Dark mortar background (#0a0f0e)
        g.fillStyle = PAL.ink;
        g.fillRect(0, 0, S, S);

        const rows = 8;
        const bh = S / rows; // 32px tall stone courses
        const cols = 4;
        const bw = S / cols; // 64px wide weathered stone blocks

        for (let r = 0; r < rows; r++) {
            const y = r * bh;
            const stagger = (r & 1) ? bw * 0.5 : 0;
            for (let col = -1; col <= cols; col++) {
                const x = col * bw + stagger;
                const wCol = ((col % cols) + cols) % cols;
                const h1 = hash2(wCol, r, 801);
                const h2 = hash2(wCol, r, 802);

                const pad = 1.6;
                const bx = x + pad;
                const by = y + pad;
                const ww = bw - pad * 2;
                const hh = bh - pad * 2;

                // Weathered mossy stone base color (#24312d / #1d2824 / #2a3833)
                const baseCol = h1 < 0.36 ? PAL.brickB : (h1 < 0.78 ? PAL.brickA : PAL.brickC);
                g.fillStyle = baseCol;
                g.beginPath();
                g.roundRect(bx, by, ww, hh, 2.5);
                g.fill();

                // Top-left subtle stone bevel catchlight
                g.fillStyle = "rgba(88, 114, 106, 0.22)";
                g.fillRect(bx + 1.5, by + 1, ww - 3, 2.6);
                g.fillStyle = "rgba(88, 114, 106, 0.12)";
                g.fillRect(bx + 1, by + 1, 2.2, hh - 3);

                // Bottom-right stone shadow lip
                g.fillStyle = "rgba(5, 9, 8, 0.34)";
                g.fillRect(bx + 1, by + hh - 3.2, ww - 2, 2.6);

                // Occasional damp olive-moss patch creeping from mortar joint
                if (h2 > 0.64) {
                    const mx = bx + (h1 * 0.55) * ww;
                    const mw = 10 + (h2 - 0.64) * 56;
                    g.fillStyle = "rgba(60, 94, 65, 0.40)";
                    g.beginPath();
                    g.roundRect(mx, by, Math.min(mw, ww - (mx - bx)), 5 + (h2 - 0.64) * 14, 3);
                    g.fill();
                }

                // Subtle hand-inked chip / hairline crack on select stones
                if (h2 < 0.26) {
                    const cx = bx + 12 + h1 * (ww - 24);
                    const fromTop = h1 > 0.5;
                    g.strokeStyle = "rgba(8, 12, 11, 0.72)";
                    g.lineWidth = 1.05;
                    g.beginPath();
                    g.moveTo(cx, fromTop ? by : by + hh);
                    g.lineTo(cx + (h1 - 0.5) * 12, by + hh * 0.45);
                    g.lineTo(cx + (h2 - 0.12) * 18, by + hh * (fromTop ? 0.72 : 0.25));
                    g.stroke();
                }

                // Stone outline in crisp mortar ink (#0a0f0e)
                g.strokeStyle = PAL.ink;
                g.lineWidth = 1.6;
                g.strokeRect(bx, by, ww, hh);
            }
        }

        // Fine weathered stone speckle & pits
        for (let i = 0; i < 620; i++) {
            const px = rand() * S;
            const py = rand() * S;
            g.fillStyle = rand() < 0.6 ? "rgba(7, 11, 10, 0.32)" : "rgba(96, 124, 114, 0.16)";
            g.fillRect(px, py, 1.3, 1.3);
        }

        return c;
    }

    // Worn wood-and-iron-bolt plank texture for dynamic seesaws, rotors & physics blocks
    function buildWornWoodTile(variant) {
        const S = 128;
        const c = makeCanvas(S, S);
        const g = c.getContext("2d");
        const rand = mulberry32(9201 + variant * 77);

        const woodGrad = g.createLinearGradient(0, 0, 0, S);
        if (variant === 0) {
            woodGrad.addColorStop(0, "#68442c");
            woodGrad.addColorStop(0.5, "#523421");
            woodGrad.addColorStop(1, "#3b2416");
        } else {
            woodGrad.addColorStop(0, "#5b3d2b");
            woodGrad.addColorStop(0.5, "#462d1f");
            woodGrad.addColorStop(1, "#321f15");
        }
        g.fillStyle = woodGrad;
        g.fillRect(0, 0, S, S);

        // Horizontal wood grain fibers
        for (let i = 0; i < 42; i++) {
            const gy = rand() * S;
            g.strokeStyle = rand() < 0.55 ? "rgba(24, 13, 8, 0.34)" : "rgba(138, 96, 62, 0.22)";
            g.lineWidth = 0.8 + rand() * 1.4;
            g.beginPath();
            g.moveTo(0, gy);
            g.bezierCurveTo(S * 0.33, gy + (rand() - 0.5) * 4, S * 0.66, gy + (rand() - 0.5) * 4, S, gy);
            g.stroke();
        }

        // Plank seam lines
        g.strokeStyle = PAL.ink;
        g.lineWidth = 1.6;
        for (let py = 32; py < S; py += 32) {
            g.beginPath();
            g.moveTo(0, py);
            g.lineTo(S, py);
            g.stroke();
        }

        // Rusted iron strap band with rivets/bolts
        const strapX = variant === 0 ? 54 : 24;
        g.fillStyle = "#2b2826";
        g.fillRect(strapX, 0, 14, S);
        g.fillStyle = "rgba(110, 66, 40, 0.42)";
        g.fillRect(strapX + 2, 0, 10, S);
        g.strokeStyle = PAL.ink;
        g.lineWidth = 1.6;
        g.strokeRect(strapX, 0, 14, S);

        // Iron bolt heads
        for (let by = 14; by < S; by += 32) {
            g.fillStyle = "#6c655f";
            g.beginPath();
            g.arc(strapX + 7, by, 2.8, 0, Math.PI * 2);
            g.fill();
            g.strokeStyle = PAL.ink;
            g.lineWidth = 1.1;
            g.stroke();
        }

        // Outer crisp hand-inked border
        g.strokeStyle = PAL.ink;
        g.lineWidth = 3.2;
        g.strokeRect(1.5, 1.5, S - 3, S - 3);
        return c;
    }

    function ensureTiles() {
        if (!stoneTile) stoneTile = buildStoneMasonryTile();
    }

    function getBlockTileCanvases() {
        if (blockTiles) return blockTiles;
        blockTiles = [buildWornWoodTile(0), buildWornWoodTile(1), buildWornWoodTile(0)];
        return blockTiles;
    }

    // ---------- 4-Block Terraria Interior Depth Fog (#070b0a) ----------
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

        // 4-block falloff: 0% -> 28% -> 55% -> 80% -> 96% (#070b0a)
        const alphaByDepth = [0, 0, 71, 140, 204, 245];
        const fc = makeCanvas(cols, rows);
        const fg = fc.getContext("2d");
        const img = fg.createImageData(cols, rows);
        const data = img.data;
        for (let i = 0; i < total; i++) {
            if (!solid[i]) continue;
            const a = alphaByDepth[Math.min(5, dist[i])];
            const o = i * 4;
            data[o] = 7;     // #07
            data[o + 1] = 11; // #0b
            data[o + 2] = 10; // #0a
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
        pad: 72, // enough margin for glowing mushroom halos & hanging grate drips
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

    // ---------- Bioluminescent Cyan Mushroom Cluster (#64dfdf) ----------
    function drawMushroom(g, x, y, stemH, capR, lean) {
        const topX = x + lean * stemH;
        const topY = y - stemH;

        // Soft cyan glow bloom behind cap
        const gr = capR * 3.1;
        const glow = g.createRadialGradient(topX, topY - capR * 0.2, capR * 0.2, topX, topY - capR * 0.2, gr);
        glow.addColorStop(0, "rgba(100, 223, 223, 0.34)");
        glow.addColorStop(0.5, "rgba(100, 223, 223, 0.10)");
        glow.addColorStop(1, "rgba(100, 223, 223, 0)");
        g.fillStyle = glow;
        g.beginPath();
        g.arc(topX, topY - capR * 0.2, gr, 0, Math.PI * 2);
        g.fill();

        // Stem with crisp ink outline
        g.strokeStyle = PAL.ink;
        g.lineWidth = Math.max(3.6, capR * 0.44) + 2.2;
        g.lineCap = "round";
        g.beginPath();
        g.moveTo(x, y + 1);
        g.quadraticCurveTo(x + lean * stemH * 0.35, y - stemH * 0.55, topX, topY);
        g.stroke();

        g.strokeStyle = PAL.shroomStem;
        g.lineWidth = Math.max(2.0, capR * 0.40);
        g.stroke();

        // Dome cap
        g.save();
        g.translate(topX, topY);
        g.rotate(lean * 0.45);
        g.beginPath();
        g.moveTo(-capR, 1.5);
        g.bezierCurveTo(-capR * 1.05, -capR * 1.05, capR * 1.05, -capR * 1.05, capR, 1.5);
        g.quadraticCurveTo(0, -1.8, -capR, 1.5);
        g.closePath();

        const cg = g.createRadialGradient(-capR * 0.22, -capR * 0.52, capR * 0.1, 0, -capR * 0.15, capR * 1.2);
        cg.addColorStop(0, PAL.shroomSpec);
        cg.addColorStop(0.45, PAL.shroomGlow);
        cg.addColorStop(1, "#2aa8a4");
        g.fillStyle = cg;
        g.fill();
        g.strokeStyle = PAL.ink;
        g.lineWidth = 1.6;
        g.stroke();

        // Tiny bright specular highlight spots on cap
        g.fillStyle = "rgba(235, 255, 252, 0.85)";
        g.beginPath();
        g.ellipse(-capR * 0.28, -capR * 0.44, capR * 0.22, capR * 0.12, -0.4, 0, Math.PI * 2);
        g.fill();
        g.restore();
    }

    function drawMushroomCluster(g, x, y, seed) {
        const count = 2 + ((hash2(seed, 1, 881) * 3) | 0); // 2 to 4 mushrooms
        const big = hash2(seed, 2, 881) > 0.5;
        if (count >= 3) {
            drawMushroom(g, x - 12, y + 1, 9 + hash2(seed, 3, 881) * 7, 5 + hash2(seed, 4, 881) * 3, -0.25);
        }
        drawMushroom(g, x, y, (big ? 16 : 12) + hash2(seed, 5, 881) * 9, (big ? 9.5 : 7) + hash2(seed, 6, 881) * 4, (hash2(seed, 7, 881) - 0.5) * 0.22);
        drawMushroom(g, x + 11, y + 1, 8 + hash2(seed, 8, 881) * 6, 4.5 + hash2(seed, 9, 881) * 3.2, 0.28);
        if (count >= 4) {
            drawMushroom(g, x + 20, y + 2, 6 + hash2(seed, 10, 881) * 4, 3.6 + hash2(seed, 11, 881) * 2, 0.35);
        }
        // Tiny glowing spore motes hovering above cluster
        g.fillStyle = "rgba(184, 255, 246, 0.78)";
        for (let s = 0; s < 3; s++) {
            const sx = x + (hash2(seed, 20 + s, 881) - 0.5) * 34;
            const sy = y - 22 - hash2(seed, 30 + s, 881) * 22;
            g.beginPath();
            g.arc(sx, sy, 1.0 + hash2(seed, 40 + s, 881) * 1.1, 0, Math.PI * 2);
            g.fill();
        }
    }

    // ---------- Exterior Olive-Moss Turf Cap + Puddles + Mushrooms ----------
    function drawMossCapSpan(g, span) {
        const dx = span.x1 - span.x0;
        const len = span.len;
        if (len < 6) return;

        const flip = dx < 0;
        const x0 = flip ? span.x1 : span.x0;
        const y0 = flip ? span.y1 : span.y0;
        const x1 = flip ? span.x0 : span.x1;
        const y1 = flip ? span.y0 : span.y1;
        const tx = (x1 - x0) / len;
        const ty = (y1 - y0) / len;
        const nx = span.nx;
        const ny = span.ny;
        const isFlat = ny < -0.88;

        const step = 11;
        const nPts = Math.max(2, Math.ceil(len / step));
        const topPts = [];
        const botPts = [];

        for (let i = 0; i <= nPts; i++) {
            const d = (i / nPts) * len;
            const bx = x0 + tx * d;
            const by = y0 + ty * d;
            const edgeFade = Math.min(1, d / 14, (len - d) / 14);

            // Organic grassy/mossy bumpy crest
            const tuft = (2.8 + 2.6 * Math.sin(bx * 0.085) + 1.8 * Math.cos(bx * 0.21 + 0.7)) * (0.4 + 0.6 * edgeFade);
            topPts.push({ x: bx + nx * tuft, y: by + ny * tuft });

            // Scalloped hanging olive-moss overhang with occasional longer moss tendrils
            let drop = 11.5 + Math.sin(bx * 0.062 + 0.8) * 4.4 + Math.cos(bx * 0.145) * 2.4;
            const cell = Math.floor(bx / 88);
            const frac = (bx - cell * 88) / 88;
            const roll = hash2(cell, Math.floor(by / 60), 511);
            if (roll > 0.56 && d > 12 && len - d > 12) {
                const dist = Math.abs(frac - 0.5);
                if (dist < 0.12) {
                    const k = Math.cos((dist / 0.12) * Math.PI * 0.5);
                    drop += k * k * (10 + (roll - 0.56) * 28);
                }
            }
            botPts.push({ x: bx - nx * (drop * 0.14), y: by + drop * 0.96 });
        }

        const mossPath = new Path2D();
        mossPath.moveTo(topPts[0].x, topPts[0].y);
        for (let i = 1; i < topPts.length; i++) mossPath.lineTo(topPts[i].x, topPts[i].y);
        for (let i = botPts.length - 1; i >= 0; i--) mossPath.lineTo(botPts[i].x, botPts[i].y);
        mossPath.closePath();

        // 1. Drop shadow under moss lip on the stone bricks
        g.save();
        g.translate(0, 4.5);
        g.fillStyle = "rgba(4, 8, 7, 0.54)";
        g.fill(mossPath);
        g.restore();

        // 2. Olive-moss turf gradient (#5f8a5b sunlit top -> #3c5e41 mid -> #27402c dark underside)
        const midX = (x0 + x1) * 0.5;
        const midY = (y0 + y1) * 0.5;
        const mg = g.createLinearGradient(midX, midY - 6, midX, midY + 20);
        mg.addColorStop(0, PAL.mossTip);
        mg.addColorStop(0.42, PAL.mossMid);
        mg.addColorStop(1, PAL.mossDark);
        g.fillStyle = mg;
        g.fill(mossPath);

        // 3. Hand-inked crisp dark outline (#0a0f0e)
        g.strokeStyle = PAL.ink;
        g.lineWidth = 2.4;
        g.lineJoin = "round";
        g.lineCap = "round";
        g.stroke(mossPath);

        // 4. Sunlit olive-green crest highlight (#5f8a5b -> #7ba872)
        g.beginPath();
        g.moveTo(topPts[0].x, topPts[0].y + 1.8);
        for (let i = 1; i < topPts.length; i++) g.lineTo(topPts[i].x, topPts[i].y + 1.8);
        g.strokeStyle = PAL.mossSpec;
        g.lineWidth = 2.0;
        g.stroke();

        if (!isFlat || len < 52) return;

        // 5. Shallow reflective cyan water puddles (#48cae4) on flat top surfaces
        const pSpacing = 220;
        const pStart = Math.ceil((x0 + 48) / pSpacing) * pSpacing;
        for (let px = pStart; px < x1 - 48; px += pSpacing) {
            const pCell = Math.round(px / pSpacing);
            const roll = hash2(pCell, Math.round(y0 / 40), 621);
            if (roll < 0.42) continue;
            const pw = 34 + (roll - 0.42) * 58;
            if (px - pw * 0.5 < x0 + 16 || px + pw * 0.5 > x1 - 16) continue;
            const py = y0 + 1.5;

            g.save();
            g.beginPath();
            g.ellipse(px, py, pw * 0.5, 4.4, 0, 0, Math.PI * 2);
            const pg = g.createLinearGradient(px - pw * 0.5, py, px + pw * 0.5, py);
            pg.addColorStop(0, "#247d8c");
            pg.addColorStop(0.45, PAL.puddle);
            pg.addColorStop(0.7, "#76e4f2");
            pg.addColorStop(1, "#1e6875");
            g.fillStyle = pg;
            g.fill();
            g.strokeStyle = PAL.ink;
            g.lineWidth = 1.4;
            g.stroke();

            // Specular highlight ripple line
            g.strokeStyle = PAL.puddleSpec;
            g.lineWidth = 1.2;
            g.beginPath();
            g.moveTo(px - pw * 0.26, py - 0.8);
            g.lineTo(px + pw * 0.18, py - 0.8);
            g.stroke();
            g.restore();
        }

        // 6. Small clusters of glowing bioluminescent cyan mushrooms (#64dfdf)
        const mSpacing = 185;
        const mStart = Math.ceil((x0 + 36) / mSpacing) * mSpacing;
        for (let mx = mStart; mx < x1 - 36; mx += mSpacing) {
            const mCell = Math.round(mx / mSpacing);
            const roll = hash2(mCell, Math.round(y0 / 40), 733);
            if (roll < 0.46) continue;
            const ox = (hash2(mCell, 5, 733) - 0.5) * 42;
            const fx = Math.max(x0 + 28, Math.min(x1 - 28, mx + ox));
            drawMushroomCluster(g, fx, y0 - 1, Math.abs(mCell * 53 + Math.round(y0)) | 0);
        }
    }

    // ---------- Underside Recessed Iron Drainage Grates & Hanging Drips ----------
    function drawUndersideGrateAndDrips(g, span) {
        const len = span.len;
        if (len < 42 || span.ny < 0.88) return;
        const x0 = Math.min(span.x0, span.x1);
        const x1 = Math.max(span.x0, span.x1);
        const y = (span.y0 + span.y1) * 0.5;
        if (y > 3150) return; // skip world bottom boundary

        // 1. Recessed iron drainage grates (#141918) embedded right above exposed bottom edge
        if (len >= 110) {
            const gSpacing = 280;
            const gStart = Math.ceil((x0 + 68) / gSpacing) * gSpacing;
            for (let gx = gStart; gx < x1 - 68; gx += gSpacing) {
                const cell = Math.round(gx / gSpacing);
                const roll = hash2(cell, Math.round(y / 50), 911);
                if (roll < 0.32) continue;

                const gw = 76;
                const gh = 22;
                const rx = gx - gw * 0.5;
                const ry = y - gh + 2;

                g.save();
                // Outer rusted iron housing frame (#141918 with #3c3029 tint)
                g.fillStyle = PAL.grateDark;
                g.strokeStyle = PAL.ink;
                g.lineWidth = 2.4;
                g.beginPath();
                g.roundRect(rx, ry, gw, gh, 2.5);
                g.fill();
                g.stroke();

                // Inner rusted metal lip
                g.strokeStyle = PAL.grateRust;
                g.lineWidth = 1.6;
                g.strokeRect(rx + 2.5, ry + 2.5, gw - 5, gh - 5);

                // Vertical dark drainage slots
                const slots = 7;
                const padX = 7;
                const gap = 3.5;
                const slotW = (gw - padX * 2 - gap * (slots - 1)) / slots;
                g.fillStyle = PAL.grateSlot;
                for (let s = 0; s < slots; s++) {
                    const sx = rx + padX + s * (slotW + gap);
                    g.beginPath();
                    g.roundRect(sx, ry + 5, slotW, gh - 9, 1.2);
                    g.fill();
                }

                // Hanging translucent cyan-mint water/slime drips (#80ffdb at low opacity) from grate bottom
                const drips = [0.16, 0.42, 0.68, 0.88];
                for (let d = 0; d < drips.length; d++) {
                    const dh = hash2(cell, d, 919);
                    if (dh < 0.22) continue;
                    const dx = rx + gw * drips[d];
                    const dLen = 10 + dh * 20;
                    drawTranslucentDrip(g, dx, y + 1, 5 + dh * 4, dLen, 0.34);
                    if (dh > 0.68) {
                        g.fillStyle = "rgba(128, 255, 219, 0.38)";
                        g.beginPath();
                        g.arc(dx, y + dLen + 7, 1.8, 0, Math.PI * 2);
                        g.fill();
                    }
                }
                g.restore();
            }
        }

        // 2. Subtle occasional hanging water/slime drips along bare concrete/stone undersides
        const dSpacing = 125;
        const dStart = Math.ceil((x0 + 24) / dSpacing) * dSpacing;
        for (let dx = dStart; dx < x1 - 24; dx += dSpacing) {
            const roll = hash2(Math.round(dx / 25), Math.round(y / 25), 947);
            if (roll > 0.48) {
                drawTranslucentDrip(g, dx, y + 1, 6 + (roll - 0.48) * 10, 10 + (roll - 0.48) * 28, 0.28);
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

        // 1. Unified Stone Masonry Fill — NO green outlines or strokes on individual polygons!
        const pat = g.createPattern(stoneTile, "repeat");
        g.fillStyle = pat || PAL.brickA;
        g.strokeStyle = pat || PAL.brickA;
        g.lineWidth = 1.5;
        g.lineJoin = "miter";
        g.stroke(ch.mapPath); // seals ~0.5px AA hairline between flush rects
        g.fill(ch.mapPath);

        if (showDetail) {
            // 2. Clipped 4-block Terraria interior depth fog (#070b0a) & subtle edge AO
            g.save();
            g.clip(ch.mapPath);
            if (fogCache.canvas) {
                g.imageSmoothingEnabled = true;
                g.drawImage(fogCache.canvas, fogCache.minX, fogCache.minY, fogCache.width, fogCache.height);
            }
            g.lineCap = "round";
            g.lineJoin = "round";
            g.strokeStyle = "rgba(4, 8, 7, 0.36)";
            g.lineWidth = 14;
            g.stroke(ch.exposedOutlinePath);
            g.restore();

            // 3. Exterior-only crisp dark ink outline on side & underside edges
            g.lineCap = "round";
            g.lineJoin = "round";
            g.strokeStyle = PAL.ink;
            g.lineWidth = 3.2;
            g.stroke(ch.exposedOutlinePath);

            // 4. Recessed underside iron drainage grates + hanging translucent drips
            for (let i = 0; i < ch.botSpans.length; i++) {
                drawUndersideGrateAndDrips(g, ch.botSpans[i]);
            }

            // 5. Exterior-only olive-moss turf caps, reflective cyan puddles & glowing mushrooms
            for (let i = 0; i < ch.topSpans.length; i++) {
                drawMossCapSpan(g, ch.topSpans[i]);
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
            ? simulation.draw.updateViewBounds(280)
            : null;
        const vMinX = rawVb && Number.isFinite(rawVb.left) ? rawVb.left : -10000;
        const vMaxX = rawVb && Number.isFinite(rawVb.right) ? rawVb.right : 11000;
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

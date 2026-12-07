// Hand-painted atmospheric environments, multi-layer parallax scenery, and seamless
// block/wall material textures for n-gon Modern.
// All sky canvases, parallax layers, glow sprites, and material tiles are pre-baked
// once on level start or viewport resize so per-frame rendering stays fast on low-end PCs.
//
// Canvas order (back to front):
//   1. #level-backdrop   : sky, volumetric light shafts, stars/planets, multi-layer parallax
//   2. #level-particles  : subtle drifting atmospheric particles
//   3. #canvas           : gameplay, map walls, blocks, mobs, player, bullets
const levelBackdrop = {
    canvas: null, ctx: null,
    fx: null, fxCtx: null,
    key: "",
    name: "",
    themeName: "",
    blockMaterial: "stone",
    isOff: false,
    isRunning: false,
    wallAlpha: 1,
    wallFill: null,
    wallEdge: "#5c6875",
    wallOuterEdge: "#0d1117",
    wallTopCap: null,
    wallTopRim: null,
    wallTopStyle: "coping",
    wallTopWidth: 16,
    wallTopShadow: "rgba(4, 7, 12, 0.52)",
    wallBotShadow: "rgba(3, 6, 11, 0.56)",
    wallBotLip: "rgba(2, 4, 8, 0.78)",
    wallInnerRimShadow: "rgba(4, 7, 12, 0.28)",
    dpr: 1,
    lightingQuality: "high",
    textureQuality: "high",
    isTitleScene: false,
    _generationId: 0,
    blockPatterns: [],
    blockEdges: [],
    appliedBulletColor: false,
    cam: null,
    skyCanvas: null,
    layers: [],
    rearHaze: null,
    particles: [],
    fxKind: "",
    fxColor: [220, 230, 240],
    fxColorAlt: [255, 160, 80],
    fxDepth: 1.0,
    fxSprite: null,
    fxSpriteAlt: null,
    vaporSprite: null,
    tileCache: new Map(),
    waterCanvases: null,
    waterPatternCache: null,
    particlePool: [],
    animTime: 0,
    animCfg: null,
    cloudSprite: null,
    fgTopCanvas: null,
    fgBotCanvas: null,
    fgPeriod: 1200,
    _matrix: typeof DOMMatrix === "function" ? new DOMMatrix() : null,
    lastTime: 0,

    init() {
        this.canvas = document.getElementById("level-backdrop")
        this.ctx = this.canvas ? this.canvas.getContext("2d") : null
        this.fx = document.getElementById("level-particles")
        this.fxCtx = this.fx ? this.fx.getContext("2d") : null
        window.addEventListener("resize", () => this.regenerate())
    },

    // Deterministic seeded PRNG & math utilities
    hash(text) {
        let h = 2166136261
        for (let i = 0; i < text.length; i++) {
            h ^= text.charCodeAt(i)
            h = Math.imul(h, 16777619)
        }
        return h >>> 0
    },
    rng(seed) {
        let a = seed >>> 0
        return () => {
            a = (a + 0x6D2B79F5) >>> 0
            let t = a
            t = Math.imul(t ^ (t >>> 15), t | 1)
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296
        }
    },
    mix(a, b, t) {
        return a.map((v, i) => Math.round(v + (b[i] - v) * t))
    },
    rgb(c, alpha = 1) {
        if (typeof c === "string") {
            const m = c.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i)
            if (m) return `rgba(${m[1]},${m[2]},${m[3]},${alpha})`
            return c
        }
        if (!c || c.length < 3) return `rgba(0,0,0,${alpha})`
        return `rgba(${c[0]},${c[1]},${c[2]},${alpha})`
    },
    makeCanvas(w, h) {
        const c = document.createElement("canvas")
        c.width = Math.max(1, Math.round(w))
        c.height = Math.max(1, Math.round(h))
        return c
    },
    isTransparentColor(css) {
        if (!css) return false
        const s = String(css).trim().toLowerCase()
        if (s === "transparent") return true
        const rgba = this.rgbOf(s)
        return rgba[3] < 0.45
    },
    rgbOf(css) {
        const c = this.makeCanvas(1, 1)
        const g = c.getContext("2d", { willReadFrequently: true })
        g.clearRect(0, 0, 1, 1)
        g.fillStyle = css
        g.fillRect(0, 0, 1, 1)
        const d = g.getImageData(0, 0, 1, 1).data
        return [d[0], d[1], d[2], d[3] / 255]
    },

    // Seamless periodic contour generator so parallax layers wrap seamlessly
    ridgeY(rand, period, base, amp, harmonics = 4) {
        const terms = []
        let norm = 0
        for (let k = 1; k <= harmonics; k++) {
            const a = (0.35 + rand() * 0.85) / Math.pow(k, 1.1)
            norm += a
            terms.push({ k, a, p: rand() * Math.PI * 2 })
        }
        return (x) => {
            let v = 0
            for (const t of terms) v += t.a * Math.sin((2 * Math.PI * t.k * x) / period + t.p)
            return base - amp * (v / norm)
        }
    },
    wrapped(x, period, fn) {
        for (let k = -1; k <= 1; k++) {
            const xx = x + k * period
            if (xx < -period * 0.3 || xx > period * 1.3) continue
            fn(xx)
        }
    },

    // =========================================================================
    // PAINTERLY BRUSHWORK ENGINE (Depth-aware hand-painted gouache & ink)
    // =========================================================================
    _layerDetail: 0.78,

    detRand(seed) {
        let s = (seed | 0) ^ 0x9e3779b9
        return () => {
            s = (s + 0x6D2B79F5) | 0
            let t = Math.imul(s ^ (s >>> 15), s | 1)
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296
        }
    },

    // Single tapered organic brush stroke following a curved spine
    brushStroke(g, x1, y1, x2, y2, width, colorStr, bow = 0, roundCap = true) {
        const mx = (x1 + x2) * 0.5
        const my = (y1 + y2) * 0.5
        const dx = x2 - x1
        const dy = y2 - y1
        const len = Math.hypot(dx, dy)
        if (len < 0.5) return
        const nx = -dy / len
        const ny = dx / len
        g.save()
        g.strokeStyle = colorStr
        g.lineWidth = Math.max(0.6, width)
        g.lineCap = roundCap ? "round" : "butt"
        g.lineJoin = "round"
        g.beginPath()
        g.moveTo(x1, y1)
        g.quadraticCurveTo(mx + nx * bow, my + ny * bow, x2, y2)
        g.stroke()
        g.restore()
    },

    // Dry-brush edge catchlight split into subtle varied-pressure segments
    paintEdgeHighlight(g, x1, y1, x2, y2, colRGB, alpha, width = 1.6, seed = 0) {
        if (!colRGB || alpha <= 0.01) return
        const dr = this.detRand(seed)
        const segs = 2 + (Math.hypot(x2 - x1, y2 - y1) > 90 ? 1 : 0)
        for (let i = 0; i < segs; i++) {
            const t0 = i / segs + dr() * 0.06
            const t1 = Math.min(1, (i + 1) / segs - dr() * 0.08)
            if (t1 <= t0) continue
            const ax = x1 + (x2 - x1) * t0
            const ay = y1 + (y2 - y1) * t0
            const bx = x1 + (x2 - x1) * t1
            const by = y1 + (y2 - y1) * t1
            const a = alpha * (0.65 + dr() * 0.55)
            this.brushStroke(g, ax, ay, bx, by, width * (0.75 + dr() * 0.5), this.rgb(colRGB, a), (dr() - 0.5) * 1.4, true)
        }
    },

    _grainCanvas: null,
    _grainPatternMap: new WeakMap(),
    getGrainPattern(g) {
        if (!g || typeof g.createPattern !== "function") return null
        if (!this._grainCanvas) {
            const S = 128
            const c = this.makeCanvas(S, S)
            const cg = c.getContext("2d")
            if (cg && cg.createImageData) {
                const img = cg.createImageData(S, S)
                const d = img.data
                let seed = 0x71e39a4b
                for (let y = 0; y < S; y++) {
                    for (let x = 0; x < S; x++) {
                        // Subtle periodic multi-scale tooth (fine speckle + faint horizontal brush fiber)
                        seed = (seed * 1664525 + 1013904223) >>> 0
                        const fine = (seed >>> 24) / 255
                        const fiber = Math.sin((y / S) * Math.PI * 16 + Math.cos((x / S) * Math.PI * 4) * 0.9) * 0.5 + 0.5
                        const v = fine * 0.72 + fiber * 0.28
                        const idx = (y * S + x) << 2
                        if (v > 0.56) {
                            d[idx] = 246; d[idx + 1] = 249; d[idx + 2] = 252
                            d[idx + 3] = Math.round((v - 0.56) * 62)
                        } else if (v < 0.44) {
                            d[idx] = 8; d[idx + 1] = 12; d[idx + 2] = 18
                            d[idx + 3] = Math.round((0.44 - v) * 68)
                        }
                    }
                }
                cg.putImageData(img, 0, 0)
            }
            this._grainCanvas = c
        }
        let pat = this._grainPatternMap.get(g)
        if (!pat) {
            pat = g.createPattern(this._grainCanvas, "repeat")
            if (pat) this._grainPatternMap.set(g, pat)
        }
        return pat
    },

    // Layered directional gouache brushwork & tactile grain bounded cleanly within (x, y, w, h)
    paintBoxWash(g, x, y, w, h, baseRGB, hiRGB, shRGB, dir = "vertical", detail = 0.78, seed = 0) {
        if (w <= 1 || h <= 1) return
        const dr = this.detRand(seed)
        const area = w * h
        const count = Math.min(18, Math.max(3, Math.round(Math.sqrt(area) * 0.055 * (0.55 + detail * 0.65))))
        const midRGB = this.mix(baseRGB, shRGB, 0.22)
        g.save()
        g.beginPath()
        g.rect(x, y, w, h)
        g.clip()

        // Base tonal under-painting with subtle stepped value bands instead of overly glassy gradient
        const grd = dir === "horizontal"
            ? g.createLinearGradient(x, y, x + w, y)
            : g.createLinearGradient(x, y, x, y + h)
        grd.addColorStop(0, this.rgb(hiRGB))
        grd.addColorStop(0.32, this.rgb(baseRGB))
        grd.addColorStop(0.76, this.rgb(midRGB))
        grd.addColorStop(1, this.rgb(shRGB))
        g.fillStyle = grd
        g.fillRect(x, y, w, h)

        // Subtle stepped architectural value blocks so large walls feel paneled rather than airbrushed
        const isVert = dir === "vertical" || (dir === "auto" && h >= w)
        if (w >= 26 && h >= 26 && detail >= 0.48) {
            const bands = isVert ? Math.min(4, Math.max(2, Math.floor(h / 72))) : Math.min(4, Math.max(2, Math.floor(w / 72)))
            for (let b = 0; b < bands; b++) {
                const bandTone = ((b + Math.floor(dr() * 2)) % 2 === 0) ? hiRGB : shRGB
                g.fillStyle = this.rgb(bandTone, 0.065 + dr() * 0.05)
                if (isVert) {
                    const by = y + (b / bands) * h
                    g.fillRect(x, by, w, h / bands - 1)
                } else {
                    const bx = x + (b / bands) * w
                    g.fillRect(bx, y, w / bands - 1, h)
                }
            }
        }

        // Tactile surface tooth breaks up smooth gradient banding
        const grain = this.getGrainPattern(g)
        if (grain) {
            g.fillStyle = grain
            g.fillRect(x, y, w, h)
        }

        // Crisp dry-brush directional streaks
        for (let i = 0; i < count; i++) {
            const frac = dr()
            const isLight = frac < 0.40
            const tone = isLight ? hiRGB : shRGB
            const alpha = (0.07 + dr() * 0.11) * (0.55 + detail * 0.45)
            if (isVert) {
                const bx = x + dr() * w
                const sy = y + (isLight ? dr() * h * 0.55 : h * 0.25 + dr() * h * 0.75)
                const len = h * (0.24 + dr() * 0.48)
                const sw = Math.max(1.6, Math.min(w * 0.28, 3 + w * 0.09 * (0.4 + dr() * 0.7)))
                this.brushStroke(g, bx, sy - len * 0.4, bx + (dr() - 0.5) * 3, sy + len * 0.6, sw, this.rgb(tone, alpha), (dr() - 0.5) * 3, false)
            } else {
                const by = y + dr() * h
                const sx = x + (isLight ? dr() * w * 0.55 : w * 0.25 + dr() * w * 0.75)
                const len = w * (0.24 + dr() * 0.48)
                const sw = Math.max(1.5, Math.min(h * 0.28, 2.5 + h * 0.10 * (0.4 + dr() * 0.7)))
                this.brushStroke(g, sx - len * 0.4, by, sx + len * 0.6, by + (dr() - 0.5) * 2.5, sw, this.rgb(tone, alpha), (dr() - 0.5) * 2.5, false)
            }
        }
        g.restore()
    },

    // Faceted organic rock / peak / crystal fill clipped to arbitrary polygon pts
    paintRockFacet(g, pts, baseRGB, hiRGB, shRGB, mineralRGB = null, mineralAlpha = 0.18, detail = 0.78, seed = 0, rimRGB = null) {
        if (!pts || pts.length < 3) return
        let minX = pts[0][0], maxX = pts[0][0], minY = pts[0][1], maxY = pts[0][1]
        for (let i = 1; i < pts.length; i++) {
            if (pts[i][0] < minX) minX = pts[i][0]
            if (pts[i][0] > maxX) maxX = pts[i][0]
            if (pts[i][1] < minY) minY = pts[i][1]
            if (pts[i][1] > maxY) maxY = pts[i][1]
        }
        const pw = Math.max(4, maxX - minX)
        const ph = Math.max(4, maxY - minY)
        const dr = this.detRand(seed)

        g.save()
        g.beginPath()
        g.moveTo(pts[0][0], pts[0][1])
        for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1])
        g.closePath()
        g.clip()

        const grd = g.createLinearGradient(minX, minY, maxX, maxY)
        grd.addColorStop(0, this.rgb(hiRGB))
        grd.addColorStop(0.45, this.rgb(baseRGB))
        grd.addColorStop(1, this.rgb(shRGB))
        g.fillStyle = grd
        g.fillRect(minX - 2, minY - 2, pw + 4, ph + 4)

        // Crisp angular rock shadow/lit facet planes (gouache sculptural cleavage, not blurry blobs)
        if (pw >= 18 && ph >= 18) {
            const splitX = minX + pw * (0.40 + dr() * 0.22)
            const splitY = minY + ph * (0.38 + dr() * 0.24)
            g.fillStyle = this.rgb(shRGB, 0.24 + detail * 0.12)
            g.beginPath()
            g.moveTo(splitX, minY - 2)
            g.lineTo(maxX + 2, minY - 2)
            g.lineTo(maxX + 2, maxY + 2)
            g.lineTo(splitX - pw * 0.14, maxY + 2)
            g.lineTo(splitX + pw * 0.06, splitY)
            g.closePath()
            g.fill()

            g.fillStyle = this.rgb(hiRGB, 0.16 + detail * 0.08)
            g.beginPath()
            g.moveTo(minX - 2, minY - 2)
            g.lineTo(splitX, minY - 2)
            g.lineTo(splitX - pw * 0.10, splitY)
            g.lineTo(minX - 2, splitY + ph * 0.16)
            g.closePath()
            g.fill()
        }

        const grain = this.getGrainPattern(g)
        if (grain) {
            g.fillStyle = grain
            g.fillRect(minX - 2, minY - 2, pw + 4, ph + 4)
        }

        // Layered diagonal sedimentary strata cuts
        const strokes = Math.min(20, Math.max(4, Math.round((pw + ph) * 0.025 * (0.5 + detail * 0.6))))
        for (let i = 0; i < strokes; i++) {
            const cx = minX + dr() * pw
            const cy = minY + dr() * ph
            const ang = -0.52 + (dr() - 0.5) * 0.55
            const len = (14 + dr() * 36) * (0.55 + detail * 0.55)
            const dx = Math.cos(ang) * len
            const dy = Math.sin(ang) * len
            const isLight = (cx - minX) / pw * 0.6 + (cy - minY) / ph * 0.4 < 0.50 ? dr() < 0.72 : dr() < 0.25
            const tone = isLight ? hiRGB : shRGB
            const alpha = (0.09 + dr() * 0.13) * (0.5 + detail * 0.5)
            const sw = (2.2 + dr() * 5.2) * (1.15 - detail * 0.2)
            this.brushStroke(g, cx - dx * 0.5, cy - dy * 0.5, cx + dx * 0.5, cy + dy * 0.5, sw, this.rgb(tone, alpha), (dr() - 0.5) * 4, false)
        }

        // Irregular fractured ink veins on mid/near formations
        if (detail >= 0.42) {
            const cracks = Math.max(1, Math.round(strokes * 0.22))
            for (let k = 0; k < cracks; k++) {
                let cx = minX + (0.15 + dr() * 0.7) * pw
                let cy = minY + (0.15 + dr() * 0.7) * ph
                g.strokeStyle = this.rgb(shRGB, 0.46 * detail)
                g.lineWidth = 1.05
                g.lineCap = "round"
                g.beginPath()
                g.moveTo(cx, cy)
                for (let s = 0; s < 3; s++) {
                    cx += (dr() - 0.35) * 24
                    cy += (dr() - 0.2) * 20
                    g.lineTo(cx, cy)
                }
                g.stroke()
            }
        }

        // Mineral / bioluminescent crystal glaze strokes
        if (mineralRGB && mineralAlpha > 0.02) {
            const flecks = Math.max(2, Math.round(strokes * 0.24))
            for (let mIdx = 0; mIdx < flecks; mIdx++) {
                const mx = minX + (0.15 + dr() * 0.7) * pw
                const my = minY + (0.15 + dr() * 0.7) * ph
                const len = 8 + dr() * 18
                this.brushStroke(g, mx, my, mx + len * 0.7, my + len * 0.45, 1.8 + dr() * 2.0, this.rgb(mineralRGB, mineralAlpha * (0.6 + dr() * 0.6)), (dr() - 0.5) * 2, false)
            }
        }
        g.restore()

        // Broken sunlit rim catchlight along upper/left edges
        if (rimRGB) {
            this.paintEdgeHighlight(g, pts[0][0], pts[0][1], pts[1][0], pts[1][1], rimRGB, 0.24 * (0.6 + detail * 0.5), 1.5, seed + 71)
        }
    },

    drawMistBand(g, period, H, yTop, yBot, colorRGBA) {
        const grad = g.createLinearGradient(0, yTop, 0, yBot)
        grad.addColorStop(0, `rgba(${colorRGBA[0]},${colorRGBA[1]},${colorRGBA[2]},0)`)
        grad.addColorStop(0.5, `rgba(${colorRGBA[0]},${colorRGBA[1]},${colorRGBA[2]},${colorRGBA[3]})`)
        grad.addColorStop(1, `rgba(${colorRGBA[0]},${colorRGBA[1]},${colorRGBA[2]},0)`)
        g.fillStyle = grad
        g.fillRect(0, yTop, period, yBot - yTop)
        const wisps = Math.max(4, Math.round(period / 260))
        const dr = this.detRand(Math.round(yTop * 7 + yBot * 13))
        for (let i = 0; i < wisps; i++) {
            const wx = (i + 0.1 + dr() * 0.7) / wisps * period
            const wy = yTop + (0.28 + dr() * 0.44) * (yBot - yTop)
            const wl = 130 + dr() * 190
            const wa = colorRGBA[3] * (0.24 + dr() * 0.20)
            this.brushStroke(g, wx, wy, wx + wl, wy + (dr() - 0.5) * 12, 16 + dr() * 14, `rgba(${colorRGBA[0]},${colorRGBA[1]},${colorRGBA[2]},${wa})`, (dr() - 0.5) * 10, true)
        }
    },

    drawLightShafts(g, w, h, shafts) {
        g.save()
        for (const s of shafts) {
            const xTop = w * s.x
            const xBot = w * (s.x + (s.tilt || 0.12))
            const topW = w * (s.topW || 0.08)
            const botW = w * (s.botW || 0.22)
            const outerGrd = g.createLinearGradient(xTop, 0, xBot, h)
            outerGrd.addColorStop(0, this.rgb(s.color, s.alpha))
            outerGrd.addColorStop(0.52, this.rgb(s.color, s.alpha * 0.42))
            outerGrd.addColorStop(1, this.rgb(s.color, 0))
            g.fillStyle = outerGrd
            g.beginPath()
            g.moveTo(xTop - topW * 0.5, 0)
            g.lineTo(xTop + topW * 0.5, 0)
            g.lineTo(xBot + botW * 0.5, h)
            g.lineTo(xBot - botW * 0.5, h)
            g.closePath()
            g.fill()

            const coreGrd = g.createLinearGradient(xTop, 0, xBot, h * 0.92)
            coreGrd.addColorStop(0, this.rgb(s.color, s.alpha * 0.48))
            coreGrd.addColorStop(0.58, this.rgb(s.color, s.alpha * 0.16))
            coreGrd.addColorStop(1, this.rgb(s.color, 0))
            g.fillStyle = coreGrd
            g.beginPath()
            g.moveTo(xTop - topW * 0.22, 0)
            g.lineTo(xTop + topW * 0.22, 0)
            g.lineTo(xBot + botW * 0.22, h * 0.92)
            g.lineTo(xBot - botW * 0.22, h * 0.92)
            g.closePath()
            g.fill()
        }
        g.restore()
    },

    drawContactShadow(g, x, y, w, h, alpha = 0.28, vertical = true) {
        const grd = vertical
            ? g.createLinearGradient(0, y, 0, y + h)
            : g.createLinearGradient(x, 0, x + w, 0)
        grd.addColorStop(0, `rgba(4, 7, 11, ${alpha})`)
        grd.addColorStop(1, "rgba(4, 7, 11, 0)")
        g.fillStyle = grd
        g.fillRect(x, y, w, h)
    },

    drawShadedRect(g, x, y, w, h, colTop, colBot, rimCol = null, rimAlpha = 0.22, inkCol = null) {
        const detail = this._layerDetail || 0.78
        const seed = Math.round(x * 13 + y * 31 + w * 7)
        const dr = this.detRand(seed)
        if (colBot) {
            const grd = g.createLinearGradient(0, y, 0, y + h)
            grd.addColorStop(0, colTop)
            grd.addColorStop(1, colBot)
            g.fillStyle = grd
        } else {
            g.fillStyle = colTop
        }
        g.fillRect(x, y, w, h)

        // Subtle grain & directional tooth inside surface so panels & pillars feel solid, never airbrushed
        if (w >= 8 && h >= 8) {
            g.save()
            g.beginPath()
            g.rect(x, y, w, h)
            g.clip()
            const grain = this.getGrainPattern(g)
            if (grain) {
                g.fillStyle = grain
                g.fillRect(x, y, w, h)
            }
            const strokes = Math.min(10, Math.max(2, Math.round(Math.sqrt(w * h) * 0.03 * (0.5 + detail * 0.6))))
            const isVert = h >= w
            for (let i = 0; i < strokes; i++) {
                const useTop = dr() < 0.45
                const sw = isVert ? Math.max(1.5, Math.min(w * 0.28, 3 + w * 0.08)) : Math.max(1.4, Math.min(h * 0.28, 3 + h * 0.08))
                g.globalAlpha = 0.16 + dr() * 0.16
                if (isVert) {
                    const bx = x + dr() * w
                    const by = y + dr() * h * 0.7
                    const bl = h * (0.22 + dr() * 0.42)
                    this.brushStroke(g, bx, by, bx + (dr() - 0.5) * 2, by + bl, sw, useTop ? colTop : (colBot || colTop), (dr() - 0.5) * 2, false)
                } else {
                    const by = y + dr() * h
                    const bx = x + dr() * w * 0.7
                    const bl = w * (0.22 + dr() * 0.42)
                    this.brushStroke(g, bx, by, bx + bl, by + (dr() - 0.5) * 2, sw, useTop ? colTop : (colBot || colTop), (dr() - 0.5) * 2, false)
                }
            }
            g.restore()
        }

        if (rimCol) {
            this.paintEdgeHighlight(g, x, y + 0.5, x + w, y + 0.5, rimCol, rimAlpha * (0.75 + detail * 0.3), 1.4, seed + 19)
            if (h > 16) this.paintEdgeHighlight(g, x + 0.5, y, x + 0.5, y + h, rimCol, rimAlpha * 0.65, 1.2, seed + 37)
        }
        if (inkCol && detail >= 0.38) {
            g.save()
            g.strokeStyle = inkCol
            g.globalAlpha *= (0.45 + detail * 0.55)
            g.lineWidth = 0.95 + detail * 0.35
            g.lineJoin = "round"
            const j = detail * 0.75
            g.beginPath()
            g.moveTo(x, y)
            g.quadraticCurveTo(x + w * 0.5, y + (dr() - 0.5) * j, x + w, y)
            g.quadraticCurveTo(x + w + (dr() - 0.5) * j, y + h * 0.5, x + w, y + h)
            g.quadraticCurveTo(x + w * 0.5, y + h + (dr() - 0.5) * j, x, y + h)
            g.quadraticCurveTo(x + (dr() - 0.5) * j, y + h * 0.5, x, y)
            g.stroke()
            g.restore()
        }
    },

    // Tactile 2.5D architectural block: textured front face + 3D shadow return + cornice + broken catchlight
    drawBox3D(g, x, y, w, h, sideW, topH, baseRGB, rimRGB = null, rimAlpha = 0.20, inkCol = null) {
        const detail = this._layerDetail || 0.78
        const seed = Math.round(x * 17 + y * 29 + w * 11)
        const dr = this.detRand(seed)
        const hiTarget = rimRGB || [235, 240, 245]
        const hiRGB = this.mix(baseRGB, hiTarget, 0.13)
        const shRGB = this.mix(baseRGB, [8, 10, 15], 0.34)
        const sideRGB = this.mix(baseRGB, [6, 8, 12], 0.50)
        const topRGB = this.mix(baseRGB, hiTarget, 0.20)

        this.paintBoxWash(g, x, y, w, h, baseRGB, hiRGB, shRGB, "auto", detail, seed)
        if (rimRGB) {
            this.paintEdgeHighlight(g, x, y + 0.5, x + w, y + 0.5, rimRGB, rimAlpha * (0.75 + detail * 0.3), 1.5, seed + 11)
            if (h > 14) this.paintEdgeHighlight(g, x + 0.5, y, x + 0.5, y + h, rimRGB, rimAlpha * 0.65, 1.2, seed + 23)
        }
        if (inkCol && detail >= 0.38) {
            g.save()
            g.strokeStyle = inkCol
            g.globalAlpha *= (0.45 + detail * 0.55)
            g.lineWidth = 0.9 + detail * 0.35
            g.lineJoin = "round"
            g.beginPath()
            g.moveTo(x, y)
            g.quadraticCurveTo(x + w * 0.5, y + (dr() - 0.5) * 0.9, x + w, y)
            g.lineTo(x + w, y + h)
            g.lineTo(x, y + h)
            g.closePath()
            g.stroke()
            g.restore()
        }

        if (sideW > 0) {
            const skewY = Math.min(18, sideW * 0.45)
            const sDark = this.mix(sideRGB, [2, 4, 7], 0.36)
            g.save()
            g.beginPath()
            g.moveTo(x + w, y)
            g.lineTo(x + w + sideW, y + skewY)
            g.lineTo(x + w + sideW, y + h + skewY)
            g.lineTo(x + w, y + h)
            g.closePath()
            g.fillStyle = this.rgb(sideRGB)
            g.fill()
            g.clip()
            const grain = this.getGrainPattern(g)
            if (grain) {
                g.fillStyle = grain
                g.fillRect(x + w, y, sideW + 2, h + skewY + 2)
            }
            const sPasses = Math.min(10, Math.max(2, Math.round(h / 52)))
            for (let sp = 0; sp < sPasses; sp++) {
                const sy = y + dr() * h
                this.brushStroke(g, x + w, sy, x + w + sideW, sy + skewY, 2.5 + dr() * 4.5, this.rgb(sDark, 0.26), (dr() - 0.5) * 1.5, false)
            }
            g.restore()
            this.brushStroke(g, x + w, y, x + w, y + h, 1.8, "rgba(3, 5, 9, 0.42)", 0.4, false)
            if (inkCol && detail >= 0.45) {
                g.strokeStyle = inkCol
                g.lineWidth = 0.95
                g.beginPath()
                g.moveTo(x + w, y)
                g.lineTo(x + w + sideW, y + skewY)
                g.lineTo(x + w + sideW, y + h + skewY)
                g.lineTo(x + w, y + h)
                g.stroke()
            }
        }

        if (topH > 0) {
            this.paintBoxWash(g, x - 2, y - topH, w + sideW + 3, topH, topRGB, this.mix(topRGB, [248, 250, 252], 0.22), baseRGB, "horizontal", detail, seed + 53)
            this.drawContactShadow(g, x - 1, y, w + 2, Math.min(14, h * 0.15), 0.28, true)
            if (rimRGB) {
                this.paintEdgeHighlight(g, x - 2, y - topH + 0.5, x + w + sideW + 1, y - topH + 0.5, rimRGB, rimAlpha * 1.15, 1.4, seed + 61)
            }
        }
    },

    // Recessed 3D alcove/window/doorway with painted inner shadow jambs & brushed glass strokes
    drawRecessedBay(g, x, y, w, h, inset, baseRGB, cavityRGB, glassRGB = null, glassAlpha = 0.12, rimRGB = null) {
        const detail = this._layerDetail || 0.78
        const seed = Math.round(x * 19 + y * 37 + w * 5)
        const jambTop = this.rgb(this.mix(baseRGB, [2, 4, 7], 0.72))
        const jambSide = this.rgb(this.mix(baseRGB, [3, 6, 10], 0.56))
        this.paintBoxWash(g, x, y, w, h, cavityRGB, this.mix(cavityRGB, baseRGB, 0.14), this.mix(cavityRGB, [2, 3, 5], 0.35), "vertical", detail * 0.7, seed)

        g.fillStyle = jambTop
        g.beginPath()
        g.moveTo(x, y)
        g.lineTo(x + w, y)
        g.lineTo(x + w - inset, y + inset)
        g.lineTo(x + inset, y + inset)
        g.closePath()
        g.fill()
        g.fillStyle = jambSide
        g.beginPath()
        g.moveTo(x, y)
        g.lineTo(x + inset, y + inset)
        g.lineTo(x + inset, y + h - inset)
        g.lineTo(x, y + h)
        g.closePath()
        g.fill()
        if (glassRGB) {
            g.fillStyle = this.rgb(glassRGB, glassAlpha)
            g.fillRect(x + inset, y + inset, w - inset * 1.4, h - inset * 1.4)
            const gx = x + inset + w * 0.18
            const gy = y + inset + 2
            const gx2 = Math.min(x + w - inset, gx + w * 0.34)
            const gy2 = y + h - inset * 0.7
            this.brushStroke(g, gx, gy, gx2, gy2, Math.max(1.8, w * 0.06), this.rgb([230, 246, 255], Math.min(0.16, glassAlpha * 1.15)), 1.5, false)
            this.brushStroke(g, gx + w * 0.16, gy + 3, gx2 + w * 0.10, gy2 * 0.96, Math.max(1.1, w * 0.03), this.rgb([230, 246, 255], Math.min(0.11, glassAlpha * 0.8)), -1.0, false)
        }
        if (rimRGB) {
            this.paintEdgeHighlight(g, x, y + h - 1, x + w, y + h - 1, rimRGB, 0.25, 1.4, seed + 29)
        }
    },

    // Cylindrical 3D volume with subtle circumferential weld rings, grain, and specular ridge
    drawCylinder3D(g, x, y, w, h, baseRGB, rimRGB = null, inkCol = null) {
        const detail = this._layerDetail || 0.78
        const seed = Math.round(x * 23 + y * 13 + w * 9)
        const dr = this.detRand(seed)
        const hiRGB = this.mix(baseRGB, [225, 238, 250], 0.24)
        const shRGB = this.mix(baseRGB, [4, 6, 10], 0.58)
        const bounceRGB = this.mix(baseRGB, rimRGB || [120, 160, 185], 0.18)

        const grd = g.createLinearGradient(x, 0, x + w, 0)
        grd.addColorStop(0, this.rgb(baseRGB))
        grd.addColorStop(0.24, this.rgb(hiRGB))
        grd.addColorStop(0.62, this.rgb(baseRGB))
        grd.addColorStop(0.88, this.rgb(shRGB))
        grd.addColorStop(1, this.rgb(bounceRGB))
        g.fillStyle = grd
        g.fillRect(x, y, w, h)

        g.save()
        g.beginPath()
        g.rect(x, y, w, h)
        g.clip()
        const grain = this.getGrainPattern(g)
        if (grain) {
            g.fillStyle = grain
            g.fillRect(x, y, w, h)
        }
        // Subtle circumferential weld seams instead of thick smudgy bands
        const seamStep = Math.max(36, Math.min(84, h * 0.34))
        for (let sy = y + seamStep * 0.7; sy < y + h - 14; sy += seamStep) {
            g.fillStyle = this.rgb(shRGB, 0.34)
            g.fillRect(x, sy, w, 1.4)
            g.fillStyle = this.rgb(hiRGB, 0.16)
            g.fillRect(x, sy + 1.4, w, 1.0)
        }
        const bands = Math.min(10, Math.max(2, Math.round(h / 42 * (0.55 + detail * 0.5))))
        for (let i = 0; i < bands; i++) {
            const by = y + dr() * h
            const isHi = dr() < 0.45
            const colStr = this.rgb(isHi ? hiRGB : shRGB, 0.12 + dr() * 0.10)
            this.brushStroke(g, x + (isHi ? w * 0.08 : w * 0.52), by, x + (isHi ? w * 0.52 : w * 0.94), by + 1.5, 1.6 + dr() * 2.4, colStr, 1.8, false)
        }
        if (rimRGB) {
            this.paintEdgeHighlight(g, x + w * 0.23, y + 4, x + w * 0.23, y + h - 4, rimRGB, 0.26, Math.max(1.2, w * 0.045), seed + 41)
        }
        g.restore()

        if (inkCol && detail >= 0.40) {
            g.save()
            g.strokeStyle = inkCol
            g.globalAlpha *= (0.45 + detail * 0.55)
            g.lineWidth = 1.0 + detail * 0.25
            g.strokeRect(x, y, w, h)
            g.restore()
        }
    },

    // Industrial pipe with cylindrical specular ridge & collar grain
    drawPipe3D(g, x, y, len, thick, horizontal, baseRGB, rimRGB = null) {
        const hi = this.rgb(this.mix(baseRGB, [220, 234, 248], 0.24))
        const mid = this.rgb(baseRGB)
        const sh = this.rgb(this.mix(baseRGB, [3, 5, 9], 0.62))
        const hiRGB = this.mix(baseRGB, [226, 238, 248], 0.28)
        const seed = Math.round(x * 11 + y * 17 + len * 3)
        if (horizontal) {
            g.fillStyle = "rgba(3, 5, 9, 0.34)"
            g.fillRect(x, y + thick, len, Math.max(3, thick * 0.35))
            const grd = g.createLinearGradient(0, y, 0, y + thick)
            grd.addColorStop(0, mid)
            grd.addColorStop(0.26, hi)
            grd.addColorStop(0.75, sh)
            grd.addColorStop(1, this.rgb(rimRGB || baseRGB, 0.45))
            g.fillStyle = grd
            g.fillRect(x, y, len, thick)
            this.paintEdgeHighlight(g, x + 4, y + thick * 0.26, x + len - 4, y + thick * 0.26, hiRGB, 0.26, Math.max(1.0, thick * 0.14), seed)
        } else {
            g.fillStyle = "rgba(3, 5, 9, 0.30)"
            g.fillRect(x + thick, y, Math.max(3, thick * 0.32), len)
            const grd = g.createLinearGradient(x, 0, x + thick, 0)
            grd.addColorStop(0, mid)
            grd.addColorStop(0.26, hi)
            grd.addColorStop(0.78, sh)
            grd.addColorStop(1, this.rgb(rimRGB || baseRGB, 0.45))
            g.fillStyle = grd
            g.fillRect(x, y, thick, len)
            this.paintEdgeHighlight(g, x + thick * 0.26, y + 4, x + thick * 0.26, y + len - 4, hiRGB, 0.26, Math.max(1.0, thick * 0.14), seed)
        }
    },

    drawTrussBeam(g, x, y, w, h, col, vertical = false, step = 36) {
        g.fillStyle = col
        g.strokeStyle = col
        g.lineCap = "round"
        if (vertical) {
            g.fillRect(x, y, 5, h)
            g.fillRect(x + w - 5, y, 5, h)
            g.fillStyle = "rgba(210, 226, 242, 0.10)"
            g.fillRect(x, y, 1.5, h)
            g.lineWidth = 2.4
            for (let yy = y; yy < y + h - step * 0.5; yy += step) {
                const y2 = Math.min(y + h, yy + step)
                this.brushStroke(g, x + 2, yy, x + w - 2, y2, 2.3, col, 0.6, true)
                this.brushStroke(g, x + w - 2, yy, x + 2, y2, 2.3, col, -0.6, true)
            }
        } else {
            g.fillRect(x, y, w, 5)
            g.fillRect(x, y + h - 5, w, 5)
            g.fillStyle = "rgba(210, 226, 242, 0.11)"
            g.fillRect(x, y, w, 1.4)
            g.lineWidth = 2.2
            for (let xx = x; xx < x + w - step * 0.5; xx += step) {
                const x2 = Math.min(x + w, xx + step)
                this.brushStroke(g, xx, y + 2, x2, y + h - 2, 2.2, col, 0.6, true)
                this.brushStroke(g, xx, y + h - 2, x2, y + 2, 2.2, col, -0.6, true)
            }
        }
    },

    drawCatenaryCable(g, x1, y1, x2, y2, sag, col, lw = 2.2, rimCol = null) {
        const mx = (x1 + x2) * 0.5
        const my = Math.max(y1, y2) + sag
        g.lineCap = "round"
        g.strokeStyle = "rgba(3, 5, 9, 0.42)"
        g.lineWidth = lw + 1.2
        g.beginPath()
        g.moveTo(x1, y1 + 1.2)
        g.quadraticCurveTo(mx, my + 1.2, x2, y2 + 1.2)
        g.stroke()
        g.strokeStyle = col
        g.lineWidth = lw
        g.beginPath()
        g.moveTo(x1, y1)
        g.quadraticCurveTo(mx, my, x2, y2)
        g.stroke()
        g.strokeStyle = rimCol || "rgba(210, 228, 242, 0.18)"
        g.lineWidth = Math.max(0.7, lw * 0.30)
        g.beginPath()
        g.moveTo(x1, y1 - lw * 0.30)
        g.quadraticCurveTo(mx, my - lw * 0.30, x2, y2 - lw * 0.30)
        g.stroke()
    },

    // Individually painted sinuous vine & teardrop leaf brush strokes
    drawVine(g, x, y, len, rand, col, leafCol) {
        g.save()
        g.lineCap = "round"
        g.strokeStyle = col
        g.lineWidth = 2.0
        const pts = [[x, y]]
        let cx = x
        let cy = y
        const segs = 5 + Math.floor(rand() * 4)
        const step = len / segs
        for (let s = 0; s < segs; s++) {
            cx += (rand() - 0.5) * 14
            cy += step
            pts.push([cx, cy])
        }
        g.beginPath()
        g.moveTo(pts[0][0], pts[0][1])
        for (let s = 1; s < pts.length; s++) {
            const prev = pts[s - 1]
            const curr = pts[s]
            const midX = (prev[0] + curr[0]) * 0.5
            const midY = (prev[1] + curr[1]) * 0.5
            g.quadraticCurveTo(prev[0], prev[1], midX, midY)
        }
        g.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1])
        g.stroke()

        // Painted pointed leaves alternating along stem
        for (let s = 1; s < pts.length; s++) {
            const [lx, ly] = pts[s]
            const side = s % 2 === 0 ? 1 : -1
            const lLen = 7.5 + rand() * 5.5
            const lWid = 2.8 + rand() * 1.6
            const ang = side * (0.55 + rand() * 0.45)
            g.save()
            g.translate(lx, ly)
            g.rotate(ang)
            g.fillStyle = leafCol
            g.beginPath()
            g.moveTo(0, 0)
            g.quadraticCurveTo(lLen * 0.45 * side, -lWid, lLen * side, 0)
            g.quadraticCurveTo(lLen * 0.45 * side, lWid, 0, 0)
            g.closePath()
            g.fill()
            g.strokeStyle = "rgba(232, 248, 214, 0.24)"
            g.lineWidth = 0.8
            g.beginPath()
            g.moveTo(1 * side, 0)
            g.lineTo(lLen * 0.72 * side, -0.4)
            g.stroke()
            g.restore()
        }
        g.restore()
    },

    // Hand-painted conifer & organic foliage clusters instead of geometric triangles
    drawPineTree(g, cx, baseY, height, width, colorStr, rand, withSnag, hiStr = null) {
        const trunkW = Math.max(2.2, width * 0.12)
        if (withSnag && rand() < 0.14) {
            this.brushStroke(g, cx, baseY + 3, cx + (rand() - 0.5) * 4, baseY - height * 0.72, trunkW, colorStr, (rand() - 0.5) * 5, true)
            this.brushStroke(g, cx, baseY - height * 0.46, cx - width * 0.24, baseY - height * 0.62, trunkW * 0.65, colorStr, 2, true)
            this.brushStroke(g, cx, baseY - height * 0.58, cx + width * 0.18, baseY - height * 0.70, trunkW * 0.5, colorStr, -1.5, true)
            return
        }
        this.brushStroke(g, cx, baseY + 4, cx + (rand() - 0.5) * 3, baseY - height * 0.42, trunkW, colorStr, (rand() - 0.5) * 3, true)
        const tiers = 4 + (rand() > 0.45 ? 1 : 0)
        for (let t = 0; t < tiers; t++) {
            const frac = t / tiers
            const tierBot = baseY - height * (0.14 + frac * 0.58)
            const tierTop = baseY - height * (0.46 + frac * 0.54)
            const tierW = width * (1.02 - frac * 0.52)
            const asym = (rand() - 0.5) * tierW * 0.16
            g.fillStyle = colorStr
            g.beginPath()
            g.moveTo(cx + asym * 0.3, tierTop)
            g.quadraticCurveTo(cx + tierW * 0.24, tierTop + (tierBot - tierTop) * 0.45, cx + tierW * 0.54 + asym, tierBot + 2)
            g.quadraticCurveTo(cx + tierW * 0.24, tierBot - 3, cx + asym * 0.2, tierBot + 3)
            g.quadraticCurveTo(cx - tierW * 0.22, tierBot - 3, cx - tierW * 0.52 + asym, tierBot + 2)
            g.quadraticCurveTo(cx - tierW * 0.22, tierTop + (tierBot - tierTop) * 0.45, cx + asym * 0.3, tierTop)
            g.closePath()
            g.fill()

            const boughs = 3 + Math.floor(rand() * 2)
            for (let b = 0; b < boughs; b++) {
                const bx = cx + asym * 0.3 + (b / Math.max(1, boughs - 1) - 0.5) * tierW * 0.5
                const bt = tierTop + rand() * (tierBot - tierTop) * 0.4
                this.brushStroke(g, bx, bt, bx + (b < boughs / 2 ? -1 : 1) * tierW * 0.22, tierBot + 3, Math.max(2.2, tierW * 0.12), colorStr, 2.2, true)
            }
            if (hiStr) {
                this.brushStroke(g, cx + asym * 0.25, tierTop + 2, cx - tierW * 0.42 + asym, tierBot - 1, Math.max(2.2, tierW * 0.15), hiStr, 3, true)
                this.brushStroke(g, cx - tierW * 0.08, tierTop + (tierBot - tierTop) * 0.35, cx - tierW * 0.26, tierBot + 1, Math.max(1.8, tierW * 0.12), hiStr, 2, true)
            }
        }
    },

    drawSkySun(g, w, h, sun) {
        const sx = w * sun.x
        const sy = h * sun.y
        const sr = Math.min(w, h) * (sun.r || 0.048)
        const sunCol = sun.color || sun.core || [255, 244, 206]
        const haloCol = sun.haloColor || sun.halo || sunCol
        const haloR = sr * (sun.haloScale || 4.8)
        const halo = g.createRadialGradient(sx, sy, sr * 0.4, sx, sy, haloR)
        halo.addColorStop(0, this.rgb(haloCol, sun.haloAlpha || 0.32))
        halo.addColorStop(0.45, this.rgb(haloCol, (sun.haloAlpha || 0.32) * 0.35))
        halo.addColorStop(1, this.rgb(haloCol, 0))
        g.fillStyle = halo
        g.beginPath()
        g.arc(sx, sy, haloR, 0, Math.PI * 2)
        g.fill()
        g.fillStyle = this.rgb(sunCol, sun.alpha || 0.92)
        g.beginPath()
        g.arc(sx, sy, sr, 0, Math.PI * 2)
        g.fill()
        g.strokeStyle = this.rgb(sunCol, 0.24)
        g.lineWidth = Math.max(2, sr * 0.22)
        g.beginPath()
        g.arc(sx, sy, sr * 1.18, -Math.PI * 0.85, Math.PI * 0.15)
        g.stroke()
    },

    // Sculpted layered cumulus clouds with feathered shaded underbelly & sunlit crest
    drawSkyClouds(g, w, h, clouds, rand) {
        const bands = Array.isArray(clouds) ? clouds : [{
            y: ((clouds.yMin || 0.14) + (clouds.yMax || 0.38)) * 0.5,
            jitterY: Math.max(0.05, (clouds.yMax || 0.38) - (clouds.yMin || 0.14)),
            count: clouds.count,
            topColor: clouds.topColor || clouds.color,
            botColor: clouds.botColor || clouds.shade,
            alpha: clouds.alpha,
            scale: clouds.scale,
        }]
        for (const band of bands) {
            const count = band.count || 6
            const baseY = h * band.y
            const topRGB = band.topColor || band.color || [255, 250, 240]
            const botRGB = band.botColor || band.shade || [196, 212, 226]
            const midRGB = this.mix(topRGB, botRGB, 0.42)
            const baseA = band.alpha || 0.36
            for (let i = 0; i < count; i++) {
                const cx = ((i + 0.25 + rand() * 0.5) / count) * w
                const cy = baseY + (rand() - 0.5) * h * (band.jitterY || 0.05)
                const cw = w * (0.14 + rand() * 0.14) * (band.scale || 1)
                const ch = cw * (0.16 + rand() * 0.08)
                const puffs = 5 + Math.floor(rand() * 4)
                const cGrd = g.createLinearGradient(0, cy - ch * 0.7, 0, cy + ch * 0.35)
                cGrd.addColorStop(0, this.rgb(topRGB, baseA * 0.86))
                cGrd.addColorStop(0.58, this.rgb(midRGB, baseA * 0.72))
                cGrd.addColorStop(1, this.rgb(botRGB, baseA * 0.32))
                g.fillStyle = cGrd
                g.beginPath()
                g.ellipse(cx, cy + ch * 0.14, cw * 0.50, ch * 0.22, 0, 0, Math.PI * 2)
                for (let p = 0; p < puffs; p++) {
                    const pf = (p / Math.max(1, puffs - 1) - 0.5) * 0.78
                    const px = cx + pf * cw
                    const py = cy - ch * (0.12 + (1 - Math.abs(pf) * 1.45) * 0.40)
                    const pr = ch * (0.30 + rand() * 0.26)
                    g.moveTo(px + pr * 1.4, py)
                    g.ellipse(px, py, pr * 1.4, pr * 0.82, (rand() - 0.5) * 0.18, 0, Math.PI * 2)
                }
                g.fill()
                this.brushStroke(g, cx - cw * 0.34, cy - ch * 0.34, cx + cw * 0.26, cy - ch * 0.28, ch * 0.18, this.rgb(topRGB, baseA * 0.55), -ch * 0.14, true)
            }
        }
    },

    drawSkyAurora(g, w, h, aurora) {
        const ribs = Array.isArray(aurora) ? aurora : [aurora]
        g.save()
        for (const rib of ribs) {
            const y0 = h * (rib.y || 0.22)
            const amp = h * (rib.amp || 0.05)
            const bandH = h * (rib.height || 0.16)
            const grd = g.createLinearGradient(0, y0 - bandH, 0, y0 + bandH * 0.65)
            grd.addColorStop(0, this.rgb(rib.colorA, 0))
            grd.addColorStop(0.38, this.rgb(rib.colorA, rib.alpha || 0.16))
            grd.addColorStop(0.72, this.rgb(rib.colorB || rib.colorA, (rib.alpha || 0.16) * 0.55))
            grd.addColorStop(1, this.rgb(rib.colorB || rib.colorA, 0))
            g.fillStyle = grd
            g.beginPath()
            g.moveTo(0, y0 - bandH)
            for (let x = 0; x <= w; x += 40) {
                const wave = Math.sin((x / w) * Math.PI * (rib.freq || 2.5) + (rib.phase || 0)) * amp
                g.lineTo(x, y0 - bandH * 0.5 + wave)
            }
            for (let x = w; x >= 0; x -= 40) {
                const wave = Math.sin((x / w) * Math.PI * (rib.freq || 2.5) + (rib.phase || 0)) * amp
                g.lineTo(x, y0 + bandH * 0.6 + wave)
            }
            g.closePath()
            g.fill()

            // Smooth optical vertical shimmer curtains (feathered gradients, zero brush strokes)
            const rays = Math.max(8, Math.round(w / 48))
            const rayW = w / rays
            for (let i = 0; i < rays; i++) {
                const x = (i + 0.5) * rayW
                const wave = Math.sin((x / w) * Math.PI * (rib.freq || 2.5) + (rib.phase || 0)) * amp
                const yTop = y0 - bandH * 0.85 + wave
                const yBot = y0 + bandH * 0.42 + wave
                const col = i % 2 === 0 ? rib.colorA : (rib.colorB || rib.colorA)
                const a = (rib.alpha || 0.16) * (0.20 + 0.28 * Math.abs(Math.sin(i * 1.65)))
                const rGrd = g.createLinearGradient(0, yTop, 0, yBot)
                rGrd.addColorStop(0, this.rgb(col, 0))
                rGrd.addColorStop(0.45, this.rgb(col, a))
                rGrd.addColorStop(1, this.rgb(col, 0))
                g.fillStyle = rGrd
                g.fillRect(x - rayW * 0.22, yTop, rayW * 0.44, yBot - yTop)
            }
        }
        g.restore()
    },

    // =========================================================================
    // 26 OFFICIAL CAMPAIGN MAP ENVIRONMENTS + 6 LEGACY COMMUNITY THEMES
    // =========================================================================
    themes: {
        // ---------------------------------------------------------------------
        // SPECIAL MAPS (7)
        // ---------------------------------------------------------------------

        // 1. initial — The Observation Room (enclosed subterranean control bay inside M's facility with CRT monitor walls, research consoles & cabling)
        initial: {
            bulletColor: "#f0f7ff",
            skyStops: [[0, "#0b111b"], [0.34, "#121c2a"], [0.68, "#172435"], [1, "#0c131d"]],
            lightShafts: [
                { x: 0.28, topW: 0.12, botW: 0.24, tilt: 0.05, color: [118, 198, 224], alpha: 0.065 },
                { x: 0.72, topW: 0.09, botW: 0.20, tilt: -0.04, color: [246, 192, 98], alpha: 0.048 },
            ],
            glow: { x: 0.50, y: 0.48, r: 0.56, color: [78, 192, 214], alpha: 0.09 },
            layers: [
                { depth: 0.06, kind: "obsVaultHall", color: [26, 37, 52], shade: [13, 19, 30], rim: [106, 162, 194], accent: [78, 208, 214], amber: [242, 182, 86], mist: [42, 74, 96, 0.11] },
                { depth: 0.17, kind: "obsMonitorBanks", color: [20, 29, 42], casing: [30, 41, 56], shade: [9, 14, 21], rim: [112, 174, 204], accent: [84, 222, 218], amber: [246, 190, 92], alert: [232, 86, 108] },
                { depth: 0.31, kind: "obsWorkstations", color: [15, 22, 32], deskTop: [25, 34, 48], rim: [96, 154, 184], cableRim: [142, 188, 212], accent: [82, 218, 214], amber: [248, 194, 96], alert: [228, 86, 104] },
                { depth: 0.56, kind: "borderFrame", color: [11, 16, 24], rim: [98, 154, 184], accent: [82, 218, 214], amber: [246, 190, 92], pillars: 2 },
            ],
            fx: { kind: "dust", count: 24, color: [158, 224, 236], alt: [248, 204, 128], depth: 1.08 },
            rearHaze: { color: [46, 84, 106], alpha: 0.10, fromTop: false },
        },

        // 2. reservoir — Verdant Moss-Stone Cistern (earthy olive stone, oxidized verdigris pipes, skylight shaft, emerald slime bounce)
        reservoir: {
            bulletColor: "#eaf8f0",
            skyStops: [[0, "#1c2d2c"], [0.42, "#2c4842"], [0.78, "#355a4b"], [1, "#1e3a2e"]],
            lightShafts: [
                { x: 0.52, topW: 0.15, botW: 0.32, tilt: 0.05, color: [216, 240, 214], alpha: 0.11 },
            ],
            glow: { x: 0.5, y: 0.88, r: 0.65, color: [62, 204, 126], alpha: 0.17 },
            layers: [
                { depth: 0.06, kind: "cisternPiers", color: [52, 74, 66], shade: [36, 54, 48], spillway: true, bounceColor: [74, 206, 134], bounceAlpha: 0.13, mist: [108, 148, 132, 0.18] },
                { depth: 0.16, kind: "pipeManifold", color: [48, 76, 72], rim: [132, 186, 158], glowColor: [68, 212, 138], glowAlpha: 0.14 },
                { depth: 0.31, kind: "cisternPiers", color: [34, 52, 46], shade: [24, 38, 34], arches: true, mossy: true, vineColor: [64, 146, 76], leafColor: [94, 178, 92], bounceColor: [64, 208, 132], bounceAlpha: 0.15, mist: [84, 132, 110, 0.14] },
                { depth: 0.58, kind: "borderFrame", color: [22, 34, 30], rim: [112, 156, 132], vineColor: [74, 146, 78], leafColor: [102, 178, 92], vines: true, topFrac: 0.045, botFrac: 0.065, pipes: true, pillars: 3 },
            ],
            fx: { kind: "vaporDust", count: 26, color: [162, 232, 188], alt: [194, 224, 202], depth: 1.12 },
            rearHaze: { color: [46, 112, 78], alpha: 0.14, fromTop: false },
        },

        // 3. factory — Copper & Hazard-Amber Production Facility (warm ochre-steel conveyors, copper piping, sunlit clerestory)
        factory: {
            bulletColor: "#f7efe4",
            skyStops: [[0, "#212731"], [0.44, "#353e49"], [0.82, "#46413b"], [1, "#2a2421"]],
            lightShafts: [
                { x: 0.25, topW: 0.10, botW: 0.24, tilt: 0.14, color: [248, 202, 132], alpha: 0.11 },
                { x: 0.72, topW: 0.09, botW: 0.22, tilt: 0.12, color: [186, 216, 236], alpha: 0.08 },
            ],
            glow: { x: 0.64, y: 0.58, r: 0.50, color: [228, 140, 56], alpha: 0.13 },
            layers: [
                { depth: 0.07, kind: "industrialSkyline", base: 0.67, amp: 0.035, color: [52, 58, 68], rim: [176, 164, 148], mist: [118, 120, 126, 0.16] },
                { depth: 0.18, kind: "factoryConveyors", color: [48, 54, 64], rim: [196, 166, 118], crateColor: [118, 86, 62], amberLights: true, mist: [96, 94, 92, 0.12] },
                { depth: 0.34, kind: "industrialMachinery", base: 0.83, amp: 0.03, color: [34, 38, 46], rim: [176, 154, 124], style: "assembly", amberLights: true },
                { depth: 0.58, kind: "borderFrame", color: [20, 22, 28], rim: [152, 136, 118], topFrac: 0.05, botFrac: 0.07, girders: true, pillars: 3 },
            ],
            fx: { kind: "sparks", count: 24, color: [255, 182, 74], alt: [242, 236, 224], depth: 1.16 },
            rearHaze: { color: [86, 70, 56], alpha: 0.13, fromTop: false },
        },

        // 4. interferometer — Sapphire & Amethyst Optics Lab (royal indigo hall, turquoise & orchid beams, flip-balanced)
        interferometer: {
            bulletColor: "#f2f7ff",
            skyStops: [[0, "#1c2444"], [0.28, "#2d3d6a"], [0.50, "#3e548a"], [0.72, "#2d3d6a"], [1, "#1c2444"]],
            glow: { x: 0.50, y: 0.50, r: 0.56, color: [112, 178, 242], alpha: 0.14 },
            layers: [
                { depth: 0.06, kind: "physicsOptics", color: [56, 72, 108], beamA: [72, 218, 232], beamB: [212, 118, 238], elevator: true, rings: false, mirrors: true, mist: [88, 116, 166, 0.13] },
                { depth: 0.17, kind: "physicsOptics", color: [42, 56, 88], beamA: [88, 228, 240], beamB: [222, 134, 244], elevator: true, prisms: true, mirrors: true },
                { depth: 0.33, kind: "conduitGrid", color: [30, 42, 68], accent: [86, 216, 234], accentAlt: [214, 126, 238], accentAlpha: 0.18, symmetrical: true },
                { depth: 0.60, kind: "borderFrame", color: [18, 26, 46], rim: [132, 162, 212], topFrac: 0.04, botFrac: 0.04, symmetrical: true, pillars: 2 },
            ],
            fx: { kind: "techMotes", count: 26, color: [114, 226, 242], alt: [216, 138, 246], depth: 1.12 },
            rearHaze: { color: [68, 96, 152], alpha: 0.11, fromTop: false },
        },

        // 5. reactor — Cobalt & Coral-Plasma Reactor Arena (cool gunmetal rings + vivid turquoise coolant & warm coral core)
        reactor: {
            bulletColor: "#f2f7fc",
            skyStops: [[0, "#151d2b"], [0.46, "#233146"], [0.80, "#312d3f"], [1, "#1a1d28"]],
            lightShafts: [
                { x: 0.5, topW: 0.18, botW: 0.34, tilt: 0.0, color: [134, 216, 242], alpha: 0.09 },
            ],
            glow: { x: 0.5, y: 0.48, r: 0.48, color: [236, 98, 68], alpha: 0.14 },
            layers: [
                { depth: 0.06, kind: "reactorRings", color: [52, 64, 82], conduitA: [72, 218, 238], conduitB: [242, 102, 68], mist: [84, 106, 132, 0.14] },
                { depth: 0.17, kind: "reactorRings", color: [38, 48, 64], conduitA: [88, 226, 244], conduitB: [248, 114, 74], turbines: true },
                { depth: 0.34, kind: "industrialMachinery", base: 0.85, amp: 0.03, color: [26, 32, 44], rim: [148, 168, 194], accent: [76, 220, 240], style: "coolant", amberLights: true },
                { depth: 0.58, kind: "borderFrame", color: [16, 20, 28], rim: [122, 146, 174], topFrac: 0.05, botFrac: 0.06, girders: true, pillars: 3 },
            ],
            fx: { kind: "sparks", count: 22, color: [248, 132, 78], alt: [104, 224, 242], depth: 1.15 },
            rearHaze: { color: [72, 82, 108], alpha: 0.12, fromTop: false },
        },

        // 6. subway — Illuminated Warm-Tile & Steel Transit Network (bright enough mid-band for #000 sight walls)
        subway: {
            bulletColor: "#eef5fc",
            skyStops: [[0, "#1a2534"], [0.24, "#384b62"], [0.52, "#526678"], [0.78, "#384b62"], [1, "#18212e"]],
            lightShafts: [
                { x: 0.22, topW: 0.07, botW: 0.18, tilt: 0.0, color: [248, 222, 168], alpha: 0.11 },
                { x: 0.56, topW: 0.08, botW: 0.20, tilt: 0.0, color: [236, 234, 220], alpha: 0.11 },
                { x: 0.84, topW: 0.06, botW: 0.16, tilt: 0.0, color: [248, 222, 168], alpha: 0.10 },
            ],
            glow: { x: 0.5, y: 0.46, r: 0.62, color: [184, 198, 204], alpha: 0.15 },
            layers: [
                { depth: 0.08, kind: "subwayTunnels", color: [58, 72, 88], lampCol: [252, 222, 152], mist: [112, 132, 152, 0.15] },
                { depth: 0.20, kind: "subwayTunnels", color: [42, 54, 68], lampCol: [248, 212, 134], platforms: true },
                { depth: 0.36, kind: "labCables", color: [28, 38, 50], accent: [228, 186, 114], cableRim: [164, 184, 202], cyanAlpha: 0.10, minimal: true },
                { depth: 0.60, kind: "borderFrame", color: [16, 22, 30], rim: [132, 152, 174], topFrac: 0.055, botFrac: 0.065, pillars: 4 },
            ],
            fx: { kind: "dust", count: 30, color: [244, 224, 182], alt: [184, 206, 226], depth: 1.14 },
            rearHaze: { color: [86, 108, 128], alpha: 0.12, fromTop: false },
        },

        // 7. final — Iridescent Aurora & Megastructure Culmination Arena (cosmic indigo, emerald-violet aurora, ivory-gold trim)
        final: {
            bulletColor: "#f0f7ff",
            skyStops: [[0, "#0d1428"], [0.40, "#1c2c52"], [0.76, "#2b3e6b"], [1, "#151f3b"]],
            stars: 80,
            aurora: [
                { y: 0.24, height: 0.20, amp: 0.045, freq: 2.2, phase: 0.4, colorA: [86, 214, 198], colorB: [158, 124, 232], alpha: 0.16 },
            ],
            lightShafts: [
                { x: 0.5, topW: 0.20, botW: 0.38, tilt: 0.0, color: [176, 228, 244], alpha: 0.09 },
            ],
            glow: { x: 0.5, y: 0.42, r: 0.58, color: [112, 192, 232], alpha: 0.13 },
            layers: [
                { depth: 0.05, kind: "orbitalArrays", color: [38, 56, 88], accent: [232, 196, 118], ringArc: true, mist: [76, 114, 162, 0.15] },
                { depth: 0.14, kind: "voidMonoliths", color: [30, 44, 72], shade: [20, 31, 52], accent: [98, 222, 228], accentAlpha: 0.18, count: 6, portalRings: true },
                { depth: 0.28, kind: "megastructureTrusses", color: [22, 34, 56], accent: [228, 192, 116], cables: true, mist: [62, 92, 134, 0.11] },
                { depth: 0.58, kind: "borderFrame", color: [14, 21, 36], rim: [134, 182, 224], topFrac: 0.04, botFrac: 0.055, pillars: 3 },
            ],
            fx: { kind: "cosmic", count: 28, color: [198, 236, 252], alt: [242, 212, 146], depth: 1.07 },
            rearHaze: { color: [68, 106, 158], alpha: 0.11, fromTop: false },
        },

        // ---------------------------------------------------------------------
        // NORMAL MAPS (19)
        // ---------------------------------------------------------------------

        // 8. labs — Mineral-Teal & Jade Bio-Research Complex (clean teal bulkheads, lush emerald containment chambers, brass consoles)
        labs: {
            bulletColor: "#f0faf6",
            skyStops: [[0, "#1f3a44"], [0.50, "#315862"], [1, "#203d46"]],
            lightShafts: [
                { x: 0.38, topW: 0.10, botW: 0.22, tilt: 0.08, color: [192, 238, 228], alpha: 0.10 },
            ],
            glow: { x: 0.45, y: 0.38, r: 0.52, color: [86, 208, 174], alpha: 0.13 },
            layers: [
                { depth: 0.07, kind: "labBulkheads", color: [48, 76, 86], rim: [144, 204, 196], accent: [74, 206, 162], cyanAlpha: 0.14, mist: [84, 132, 136, 0.15] },
                { depth: 0.19, kind: "labChambers", color: [36, 60, 68], rim: [134, 204, 188], fluid: [64, 204, 148], screenTint: [236, 184, 92], cyanAlpha: 0.20, screens: true },
                { depth: 0.35, kind: "labCables", color: [25, 43, 50], accent: [84, 212, 168], cableRim: [138, 188, 182], cyanAlpha: 0.18 },
                { depth: 0.58, kind: "borderFrame", color: [16, 29, 35], rim: [112, 164, 162], topFrac: 0.04, botFrac: 0.06, pillars: 3 },
            ],
            fx: { kind: "techMotes", count: 24, color: [128, 228, 196], alt: [242, 202, 128], depth: 1.12 },
            rearHaze: { color: [58, 112, 108], alpha: 0.11, fromTop: false },
        },

        // 9. rooftops — Golden Hour Sunset Rooftops (indigo-to-rose-to-apricot sunset sky, warm clouds, cedar water towers)
        rooftops: {
            bulletColor: "#fff4e6",
            skyStops: [[0, "#243b66"], [0.40, "#5b517a"], [0.76, "#a66756"], [1, "#6b4138"]],
            stars: 24,
            sun: { x: 0.78, y: 0.34, r: 0.052, color: [255, 230, 174], haloColor: [252, 168, 98], haloAlpha: 0.34 },
            clouds: [
                { y: 0.28, count: 5, topColor: [255, 208, 164], botColor: [148, 104, 128], alpha: 0.28 },
            ],
            lightShafts: [
                { x: 0.76, topW: 0.14, botW: 0.34, tilt: -0.16, color: [255, 204, 142], alpha: 0.11 },
            ],
            glow: { x: 0.76, y: 0.34, r: 0.50, color: [238, 152, 92], alpha: 0.14 },
            layers: [
                { depth: 0.06, kind: "skylineLayers", base: 0.62, minH: 0.16, maxH: 0.34, color: [84, 72, 94], rim: [236, 178, 134], windows: false, mist: [188, 132, 122, 0.20] },
                { depth: 0.16, kind: "skylineLayers", base: 0.72, minH: 0.14, maxH: 0.28, color: [62, 56, 76], rim: [228, 168, 124], windows: true, spires: true, mist: [158, 110, 108, 0.15] },
                { depth: 0.32, kind: "rooftopProps", base: 0.84, color: [42, 42, 58], tankColor: [118, 76, 56], rim: [216, 162, 124], greenery: [74, 132, 76], amberLights: true },
                { depth: 0.56, kind: "borderFrame", color: [24, 26, 38], rim: [184, 142, 122], topFrac: 0.025, botFrac: 0.055, antennas: true, pillars: 2 },
            ],
            fx: { kind: "dust", count: 26, color: [255, 218, 166], alt: [236, 176, 158], depth: 1.12 },
            rearHaze: { color: [164, 104, 88], alpha: 0.14, fromTop: false },
        },

        // 10. skyscrapers — Plum-Violet & Coral Dusk Metropolis (dramatic twilight towers, skybridges, warm windows, steel crane jibs)
        skyscrapers: {
            bulletColor: "#fff2e6",
            skyStops: [[0, "#1c1f40"], [0.42, "#3c325e"], [0.78, "#744c6a"], [1, "#48334a"]],
            lightShafts: [
                { x: 0.32, topW: 0.09, botW: 0.24, tilt: 0.10, color: [248, 186, 142], alpha: 0.09 },
                { x: 0.74, topW: 0.07, botW: 0.20, tilt: 0.09, color: [188, 176, 232], alpha: 0.08 },
            ],
            glow: { x: 0.50, y: 0.42, r: 0.54, color: [212, 132, 128], alpha: 0.13 },
            layers: [
                { depth: 0.05, kind: "skylineLayers", base: 0.78, minH: 0.36, maxH: 0.66, color: [62, 54, 84], rim: [204, 162, 178], windows: true, mist: [144, 106, 138, 0.19] },
                { depth: 0.15, kind: "skylineLayers", base: 0.85, minH: 0.38, maxH: 0.70, color: [46, 42, 68], rim: [188, 152, 168], windows: true, bridges: true, mist: [118, 88, 118, 0.15] },
                { depth: 0.30, kind: "megastructureTrusses", color: [30, 28, 48], accent: [236, 176, 132], cranes: true, towers: true },
                { depth: 0.56, kind: "borderFrame", color: [18, 18, 32], rim: [148, 128, 154], topFrac: 0.03, botFrac: 0.055, pillars: 3 },
            ],
            fx: { kind: "dust", count: 24, color: [248, 206, 162], alt: [192, 174, 228], depth: 1.12 },
            rearHaze: { color: [124, 84, 108], alpha: 0.13, fromTop: false },
        },

        // 11. warehouse — Sunlit Clerestory Ochre & Olive Storage Hall (warm afternoon beams, colorful cargo crates)
        warehouse: {
            bulletColor: "#f7f3e8",
            skyStops: [[0, "#272d34"], [0.46, "#3f464c"], [0.84, "#545044"], [1, "#302e28"]],
            lightShafts: [
                { x: 0.22, topW: 0.09, botW: 0.26, tilt: 0.15, color: [252, 226, 166], alpha: 0.12 },
                { x: 0.55, topW: 0.09, botW: 0.26, tilt: 0.15, color: [252, 226, 166], alpha: 0.10 },
                { x: 0.84, topW: 0.08, botW: 0.24, tilt: 0.15, color: [248, 220, 162], alpha: 0.08 },
            ],
            glow: { x: 0.45, y: 0.32, r: 0.52, color: [232, 198, 134], alpha: 0.11 },
            layers: [
                { depth: 0.06, kind: "warehouseRacks", color: [62, 68, 72], rim: [186, 172, 142], cratePalette: [[86, 104, 76], [126, 98, 62], [116, 74, 62], [72, 90, 108]], bayDoors: true, mist: [122, 118, 108, 0.16] },
                { depth: 0.18, kind: "warehouseRacks", color: [48, 52, 56], rim: [194, 178, 144], cratePalette: [[78, 96, 68], [134, 104, 64], [122, 76, 60], [68, 86, 104]], rafters: true, amberLights: true },
                { depth: 0.34, kind: "industrialMachinery", base: 0.87, amp: 0.025, color: [34, 38, 42], rim: [164, 154, 132], style: "cargo", amberLights: false },
                { depth: 0.58, kind: "borderFrame", color: [20, 22, 26], rim: [148, 138, 118], topFrac: 0.055, botFrac: 0.055, girders: true, pillars: 3 },
            ],
            fx: { kind: "dust", count: 28, color: [248, 228, 182], alt: [204, 196, 178], depth: 1.15 },
            rearHaze: { color: [108, 98, 82], alpha: 0.12, fromTop: false },
        },

        // 12. highrise — Crisp Daylight Upper-Atmosphere Spire Complex (clear azure sky, sunlit clouds, steel-blue & bronze towers)
        highrise: {
            bulletColor: "#16202a",
            skyStops: [[0, "#386b9c"], [0.44, "#679fc8"], [0.80, "#a8cde2"], [1, "#cfe0e6"]],
            clouds: [
                { y: 0.72, count: 6, topColor: [255, 252, 246], botColor: [202, 220, 234], alpha: 0.44, scale: 1.15 },
                { y: 0.32, count: 4, topColor: [255, 252, 246], botColor: [210, 228, 242], alpha: 0.30, scale: 0.85 },
            ],
            lightShafts: [
                { x: 0.64, topW: 0.13, botW: 0.30, tilt: -0.10, color: [255, 246, 220], alpha: 0.14 },
            ],
            glow: { x: 0.60, y: 0.30, r: 0.52, color: [252, 240, 206], alpha: 0.15 },
            layers: [
                { depth: 0.06, kind: "skylineLayers", base: 0.72, minH: 0.25, maxH: 0.52, color: [98, 126, 152], rim: [232, 224, 202], windows: true, mist: [204, 224, 236, 0.24] },
                { depth: 0.17, kind: "voidMonoliths", color: [76, 102, 128], shade: [54, 76, 98], accent: [228, 178, 108], accentAlpha: 0.18, count: 5, elevators: true },
                { depth: 0.33, kind: "rooftopProps", base: 0.87, color: [58, 78, 98], tankColor: [132, 92, 68], rim: [212, 204, 184], amberLights: true },
                { depth: 0.56, kind: "borderFrame", color: [42, 58, 76], rim: [176, 198, 218], topFrac: 0.035, botFrac: 0.055, pillars: 4 },
            ],
            fx: { kind: "dust", count: 24, color: [255, 248, 224], alt: [120, 176, 214], depth: 1.11 },
            rearHaze: { color: [208, 226, 236], alpha: 0.16, fromTop: false },
        },

        // 13. office — Sunny Morning Seafoam & Limestone Towers (bright fresh daylight, jade glass, warm desk lamps, rooftop greenery)
        office: {
            bulletColor: "#162026",
            skyStops: [[0, "#4f82a4"], [0.46, "#84b4c6"], [0.82, "#bfd7d2"], [1, "#a6c4c2"]],
            sun: { x: 0.24, y: 0.20, r: 0.044, color: [255, 248, 218], haloColor: [255, 236, 182], haloAlpha: 0.28 },
            clouds: [
                { y: 0.26, count: 5, topColor: [255, 254, 248], botColor: [214, 230, 232], alpha: 0.36 },
            ],
            lightShafts: [
                { x: 0.44, topW: 0.16, botW: 0.36, tilt: 0.08, color: [255, 246, 212], alpha: 0.13 },
            ],
            glow: { x: 0.46, y: 0.42, r: 0.52, color: [248, 236, 196], alpha: 0.14 },
            layers: [
                { depth: 0.06, kind: "skylineLayers", base: 0.76, minH: 0.24, maxH: 0.48, color: [108, 128, 130], rim: [224, 228, 212], windows: true, mist: [194, 218, 214, 0.22] },
                { depth: 0.18, kind: "officeFacade", color: [92, 112, 114], windowTint: [116, 196, 182], lampTint: [246, 194, 88], mist: [174, 202, 198, 0.15] },
                { depth: 0.34, kind: "officeFacade", color: [74, 92, 96], windowTint: [106, 184, 172], lampTint: [242, 186, 82], sparse: true },
                { depth: 0.58, kind: "borderFrame", color: [54, 68, 74], rim: [182, 202, 198], vineColor: [74, 144, 82], leafColor: [98, 172, 92], vines: true, topFrac: 0.04, botFrac: 0.055, pillars: 3 },
            ],
            fx: { kind: "dust", count: 22, color: [255, 244, 206], alt: [112, 188, 174], depth: 1.12 },
            rearHaze: { color: [194, 216, 212], alpha: 0.14, fromTop: false },
        },

        // 14. aerie — Sunlit Turquoise Morning & Sandstone Spires (warm golden sun, soft clouds, sandstone monoliths, green alpine vines)
        aerie: {
            bulletColor: "#16202a",
            skyStops: [[0, "#417aa6"], [0.42, "#76aecb"], [0.78, "#bad8da"], [1, "#e2ceb2"]],
            sun: { x: 0.72, y: 0.22, r: 0.048, color: [255, 244, 206], haloColor: [255, 224, 158], haloAlpha: 0.30 },
            clouds: [
                { y: 0.68, count: 6, topColor: [255, 246, 232], botColor: [204, 218, 224], alpha: 0.42, scale: 1.15 },
            ],
            lightShafts: [
                { x: 0.28, topW: 0.12, botW: 0.28, tilt: 0.14, color: [255, 240, 196], alpha: 0.14 },
                { x: 0.72, topW: 0.10, botW: 0.24, tilt: 0.12, color: [255, 240, 196], alpha: 0.11 },
            ],
            glow: { x: 0.56, y: 0.34, r: 0.56, color: [252, 226, 174], alpha: 0.15 },
            layers: [
                { depth: 0.05, kind: "ancientSpires", color: [134, 128, 120], rim: [238, 218, 182], bridges: true, mist: [212, 222, 218, 0.24] },
                { depth: 0.15, kind: "ancientSpires", color: [106, 104, 102], rim: [228, 206, 168], beaconColor: [248, 206, 108], beacons: true, bridges: true, mist: [192, 206, 206, 0.18] },
                { depth: 0.30, kind: "ancientSpires", color: [82, 84, 86], rim: [212, 192, 158], vineColor: [68, 138, 76], leafColor: [96, 168, 88], beaconColor: [248, 206, 108], vines: true, beacons: true },
                { depth: 0.56, kind: "borderFrame", color: [58, 62, 66], rim: [188, 176, 152], vineColor: [64, 134, 72], leafColor: [94, 166, 86], topFrac: 0.025, botFrac: 0.055, vines: true, pillars: 2 },
            ],
            fx: { kind: "dust", count: 30, color: [255, 242, 192], alt: [164, 214, 168], depth: 1.09 },
            rearHaze: { color: [216, 212, 192], alpha: 0.15, fromTop: false },
        },

        // 15. satellite — Terran Orbit & Gold-Foiled Satellite Complex (vibrant sapphire-emerald Earth, golden satellites, cosmos)
        satellite: {
            bulletColor: "#eef5ff",
            skyStops: [[0, "#070d1e"], [0.46, "#102044"], [0.84, "#1a3668"], [1, "#0d1a38"]],
            stars: 145,
            aurora: [
                { y: 0.18, height: 0.16, amp: 0.04, freq: 2.0, phase: 1.1, colorA: [72, 198, 214], colorB: [132, 118, 224], alpha: 0.13 },
            ],
            planet: { x: 0.72, y: 0.34, r: 0.26, color: [26, 74, 134], continent: [52, 138, 116], rim: [142, 216, 255], ring: true },
            glow: { x: 0.72, y: 0.34, r: 0.46, color: [98, 178, 242], alpha: 0.14 },
            layers: [
                { depth: 0.05, kind: "orbitalMoon", color: [58, 66, 92], rim: [196, 214, 242] },
                { depth: 0.14, kind: "orbitalSatellites", color: [36, 52, 84], accent: [236, 196, 104] },
                { depth: 0.28, kind: "orbitalArrays", color: [28, 44, 74], accent: [128, 202, 248], dishes: true },
                { depth: 0.54, kind: "orbitalTrusses", color: [18, 28, 48], accent: [228, 188, 104] },
            ],
            fx: { kind: "cosmic", count: 22, color: [204, 228, 255], alt: [242, 210, 138], depth: 1.05 },
            rearHaze: { color: [56, 102, 166], alpha: 0.10, fromTop: false },
        },

        // 16. sewers — Mossy Masonry & Bioluminescent Jade Vaults (earthy damp stone/brick, warm amber maintenance lamps, emerald spores)
        sewers: {
            bulletColor: "#e8f8ee",
            skyStops: [[0, "#142222"], [0.46, "#203834"], [0.84, "#294a3d"], [1, "#162d22"]],
            lightShafts: [
                { x: 0.30, topW: 0.08, botW: 0.18, tilt: 0.04, color: [176, 224, 192], alpha: 0.08 },
                { x: 0.76, topW: 0.07, botW: 0.16, tilt: 0.04, color: [176, 224, 192], alpha: 0.07 },
            ],
            glow: { x: 0.50, y: 0.85, r: 0.58, color: [62, 198, 126], alpha: 0.15 },
            layers: [
                { depth: 0.07, kind: "sewerVaults", color: [48, 62, 56], rim: [122, 164, 140], slimeGlow: [64, 206, 132], mist: [76, 118, 98, 0.15] },
                { depth: 0.18, kind: "pipeManifold", color: [44, 58, 54], rim: [148, 164, 128], glowColor: [64, 204, 128], glowAlpha: 0.13 },
                { depth: 0.34, kind: "sewerVaults", color: [34, 46, 42], rim: [108, 152, 128], catwalks: true, slimeGlow: [68, 214, 138] },
                { depth: 0.58, kind: "borderFrame", color: [20, 29, 26], rim: [98, 136, 116], vineColor: [62, 144, 78], leafColor: [88, 174, 96], vines: true, pipes: true, pillars: 3 },
            ],
            fx: { kind: "spores", count: 30, color: [126, 232, 164], alt: [232, 212, 136], depth: 1.15 },
            rearHaze: { color: [46, 102, 74], alpha: 0.13, fromTop: false },
        },

        // 17. testChamber — Crisp Cleanroom Portal Test Facility (bright cool-pearl panels, vibrant cobalt & warm tangerine rings)
        testChamber: {
            bulletColor: "#151d26",
            skyStops: [[0, "#8fa4b6"], [0.50, "#c2d2de"], [1, "#9eb2c2"]],
            lightShafts: [
                { x: 0.50, topW: 0.16, botW: 0.30, tilt: 0.04, color: [248, 252, 255], alpha: 0.18 },
            ],
            glow: { x: 0.50, y: 0.44, r: 0.52, color: [238, 248, 255], alpha: 0.16 },
            layers: [
                { depth: 0.06, kind: "testBays", color: [128, 142, 156], cavityColor: [64, 82, 98], cyan: [44, 166, 224], amber: [232, 128, 44], mist: [202, 218, 228, 0.22] },
                { depth: 0.18, kind: "testBays", color: [104, 118, 132], cavityColor: [52, 68, 84], cyan: [44, 174, 232], amber: [238, 136, 48], rings: true },
                { depth: 0.33, kind: "conduitGrid", color: [84, 98, 112], accent: [44, 170, 228], accentAlt: [234, 134, 48], accentAlpha: 0.22 },
                { depth: 0.58, kind: "borderFrame", color: [62, 74, 88], rim: [188, 204, 218], topFrac: 0.04, botFrac: 0.055, pillars: 3 },
            ],
            fx: { kind: "techMotes", count: 20, color: [48, 168, 226], alt: [234, 134, 48], depth: 1.10 },
            rearHaze: { color: [192, 210, 224], alpha: 0.14, fromTop: false },
        },

        // 18. pavilion — Sunlit Jade Sanctuary Pavilion (cerulean sky, clouds, glazed jade roof, lush pines & sandstone)
        pavilion: {
            bulletColor: "#162026",
            skyStops: [[0, "#4e89b8"], [0.44, "#88bed8"], [0.80, "#d8e7ce"], [1, "#e8dcb8"]],
            sun: { x: 0.24, y: 0.24, r: 0.052, core: [255, 250, 224], halo: [255, 232, 168], haloAlpha: 0.24 },
            clouds: { count: 7, yMin: 0.12, yMax: 0.36, color: [248, 251, 246], shade: [192, 214, 218], alpha: 0.38 },
            lightShafts: [
                { x: 0.42, topW: 0.16, botW: 0.38, tilt: 0.12, color: [255, 246, 206], alpha: 0.10 },
            ],
            glow: { x: 0.50, y: 0.44, r: 0.55, color: [248, 236, 188], alpha: 0.14 },
            layers: [
                { depth: 0.05, kind: "ancientSpires", color: [104, 134, 138], rim: [228, 236, 216], vineColor: [58, 128, 72], leafColor: [78, 158, 86], bridges: false, mist: [204, 228, 214, 0.20] },
                { depth: 0.14, kind: "pavilionVista", color: [76, 102, 102], roofColor: [64, 138, 114], rim: [224, 234, 208], lantern: [248, 208, 104], mist: [188, 216, 198, 0.15] },
                { depth: 0.30, kind: "forestRidge", base: 0.85, amp: 0.045, color: [50, 98, 58], leafHighlight: [88, 152, 82], treeCount: 24, treeScale: 0.74, mist: [176, 208, 184, 0.12] },
                { depth: 0.55, kind: "borderFrame", color: [42, 62, 54], rim: [152, 186, 152], vineColor: [56, 126, 68], leafColor: [82, 162, 88], topFrac: 0.025, botFrac: 0.055, vines: true, pillars: 2 },
            ],
            fx: { kind: "dust", count: 22, color: [255, 244, 196], alt: [164, 226, 162], depth: 1.07 },
            rearHaze: { color: [198, 222, 204], alpha: 0.12, fromTop: false },
        },

        // 19. lock — Hydraulic Verdigris & Bronze Sluice (monumental canal lock gates, counterweight channels, brass manifolds)
        lock: {
            bulletColor: "#eafbf5",
            skyStops: [[0, "#193038"], [0.46, "#2c5056"], [0.84, "#3a6462"], [1, "#1e3a38"]],
            lightShafts: [
                { x: 0.36, topW: 0.10, botW: 0.22, tilt: 0.05, color: [186, 242, 224], alpha: 0.09 },
                { x: 0.68, topW: 0.08, botW: 0.18, tilt: 0.05, color: [232, 228, 186], alpha: 0.07 },
            ],
            glow: { x: 0.50, y: 0.82, r: 0.58, color: [62, 214, 174], alpha: 0.15 },
            layers: [
                { depth: 0.07, kind: "cisternPiers", color: [48, 76, 80], shade: [32, 54, 58], sluice: true, lockGate: true, bounceColor: [68, 218, 178], bounceAlpha: 0.13, mist: [98, 152, 146, 0.15] },
                { depth: 0.18, kind: "pipeManifold", color: [74, 80, 66], rim: [174, 188, 128], valves: true, glowColor: [66, 222, 182], glowAlpha: 0.14 },
                { depth: 0.34, kind: "industrialGantry", base: 0.83, amp: 0.03, color: [30, 46, 48], sluiceChains: true, amberLights: true },
                { depth: 0.58, kind: "borderFrame", color: [20, 32, 34], rim: [122, 166, 152], topFrac: 0.05, botFrac: 0.06, girders: true, pillars: 3 },
            ],
            fx: { kind: "vaporDust", count: 24, color: [152, 238, 208], alt: [224, 236, 176], depth: 1.12 },
            rearHaze: { color: [64, 124, 114], alpha: 0.12, fromTop: false },
        },

        // 20. towers — Sunlit Skyward Monoliths (clear azure sky, clouds, floating stone monoliths, turquoise & gold rings)
        towers: {
            bulletColor: "#16202a",
            skyStops: [[0, "#3c74a8"], [0.45, "#72add4"], [0.82, "#c2e2ec"], [1, "#9cc6d6"]],
            clouds: { count: 6, yMin: 0.14, yMax: 0.42, color: [248, 252, 254], shade: [188, 214, 228], alpha: 0.36 },
            lightShafts: [
                { x: 0.20, topW: 0.07, botW: 0.16, tilt: 0.0, color: [246, 248, 232], alpha: 0.09 },
                { x: 0.52, topW: 0.09, botW: 0.20, tilt: 0.0, color: [236, 248, 252], alpha: 0.10 },
                { x: 0.82, topW: 0.07, botW: 0.16, tilt: 0.0, color: [246, 248, 232], alpha: 0.08 },
            ],
            glow: { x: 0.52, y: 0.38, r: 0.54, color: [164, 232, 244], alpha: 0.14 },
            layers: [
                { depth: 0.05, kind: "ancientSpires", color: [96, 122, 138], rim: [216, 232, 238], beaconColor: [242, 198, 96], floating: true, mist: [188, 222, 234, 0.19] },
                { depth: 0.16, kind: "voidMonoliths", color: [66, 86, 102], shade: [44, 60, 74], accent: [52, 186, 198], accentAlpha: 0.22, count: 6, portalRings: true },
                { depth: 0.32, kind: "ancientSpires", color: [52, 68, 82], rim: [184, 212, 226], beaconColor: [72, 206, 216], floating: true },
                { depth: 0.56, kind: "borderFrame", color: [34, 48, 60], rim: [142, 178, 198], topFrac: 0.03, botFrac: 0.05, pillars: 2 },
            ],
            fx: { kind: "techMotes", count: 28, color: [36, 134, 168], alt: [224, 166, 62], depth: 1.10 },
            rearHaze: { color: [176, 216, 228], alpha: 0.13, fromTop: false },
        },

        // 21. flocculation — Olive-Forest Settling Plant (sunlit moss-green atmosphere, copper/olive vats, lime-jade fluid)
        flocculation: {
            bulletColor: "#effae8",
            skyStops: [[0, "#253626"], [0.46, "#3e583b"], [0.84, "#527246"], [1, "#2a4024"]],
            lightShafts: [
                { x: 0.42, topW: 0.11, botW: 0.25, tilt: 0.08, color: [232, 244, 178], alpha: 0.09 },
            ],
            glow: { x: 0.50, y: 0.72, r: 0.55, color: [122, 218, 98], alpha: 0.14 },
            layers: [
                { depth: 0.07, kind: "clarifierVats", color: [58, 76, 56], rim: [162, 186, 126], vatGlow: [118, 224, 96], mist: [112, 148, 102, 0.15] },
                { depth: 0.19, kind: "clarifierVats", color: [48, 62, 46], rim: [152, 174, 118], vatGlow: [132, 232, 104], paddles: true },
                { depth: 0.35, kind: "pipeManifold", color: [66, 62, 46], rim: [168, 146, 104], glowColor: [112, 216, 94], glowAlpha: 0.12 },
                { depth: 0.58, kind: "borderFrame", color: [24, 34, 24], rim: [126, 152, 106], topFrac: 0.045, botFrac: 0.06, girders: true, pillars: 3 },
            ],
            fx: { kind: "spores", count: 28, color: [164, 242, 134], alt: [236, 228, 146], depth: 1.14 },
            rearHaze: { color: [88, 128, 76], alpha: 0.12, fromTop: false },
        },

        // 22. gravitron — Trinary Sun & Ringed Alien Planet Deep Space Vista (rendered by js/gravitron-renderer.js)
        gravitron: {
            bulletColor: "#f7fbe8",
            skyStops: [[0, "#07090d"], [0.45, "#0b0e14"], [1, "#07090d"]],
            stars: 0,
            glow: { x: 0.15, y: 0.21, r: 0.55, color: [255, 183, 3], alpha: 0.14 },
            layers: [],
            fx: { kind: "cosmic", count: 34, color: [217, 237, 146], alt: [72, 202, 228], depth: 1.08 },
            rearHaze: { color: [12, 22, 26], alpha: 0.06, fromTop: false },
        },

        // 23. substructure — Weathered Bronze & Crimson Clockwork (heavy bronze gears, warm metal, crimson optics)
        substructure: {
            bulletColor: "#fff0ee",
            skyStops: [[0, "#191b22"], [0.48, "#292d38"], [0.85, "#362c32"], [1, "#1e1a1e"]],
            lightShafts: [
                { x: 0.34, topW: 0.09, botW: 0.22, tilt: 0.10, color: [238, 224, 204], alpha: 0.07 },
            ],
            glow: { x: 0.62, y: 0.56, r: 0.50, color: [224, 78, 76], alpha: 0.13 },
            layers: [
                { depth: 0.06, kind: "substructureGears", color: [66, 62, 64], rim: [186, 162, 132], crimson: [238, 82, 84], mist: [88, 78, 82, 0.13] },
                { depth: 0.18, kind: "substructureGears", color: [52, 48, 52], rim: [198, 174, 142], crimson: [246, 92, 88], struts: true },
                { depth: 0.34, kind: "industrialGantry", base: 0.84, amp: 0.03, color: [30, 28, 34], amberLights: true },
                { depth: 0.58, kind: "borderFrame", color: [18, 17, 22], rim: [152, 132, 116], topFrac: 0.055, botFrac: 0.065, girders: true, pillars: 3 },
            ],
            fx: { kind: "sparks", count: 22, color: [246, 102, 88], alt: [252, 206, 134], depth: 1.15 },
            rearHaze: { color: [78, 58, 64], alpha: 0.11, fromTop: false },
        },

        // 24. corridor — Sunlit Travertine & Sage Concourse (bright architectural ribs, amber & teal doorways)
        corridor: {
            bulletColor: "#162024",
            skyStops: [[0, "#5c7c7e"], [0.48, "#8aa8a4"], [0.85, "#b8cbc0"], [1, "#829892"]],
            lightShafts: [
                { x: 0.50, topW: 0.12, botW: 0.28, tilt: 0.0, color: [252, 244, 214], alpha: 0.10 },
            ],
            glow: { x: 0.50, y: 0.50, r: 0.55, color: [246, 226, 178], alpha: 0.13 },
            layers: [
                { depth: 0.06, kind: "corridorPerspective", color: [98, 114, 110], rim: [216, 224, 204], glow: [238, 184, 86], bandColor: "rgba(44, 58, 58, 0.24)", cavityColor: [44, 58, 60], mist: [176, 202, 194, 0.16] },
                { depth: 0.18, kind: "corridorPerspective", color: [76, 92, 90], rim: [198, 214, 196], glow: [64, 192, 188], bandColor: "rgba(38, 50, 52, 0.26)", cavityColor: [36, 48, 52], hatches: true },
                { depth: 0.34, kind: "conduitGrid", color: [56, 70, 72], accent: [232, 182, 92], accentAlpha: 0.18 },
                { depth: 0.58, kind: "borderFrame", color: [36, 46, 48], rim: [164, 184, 174], topFrac: 0.05, botFrac: 0.06, pillars: 4 },
            ],
            fx: { kind: "dust", count: 22, color: [248, 232, 186], alt: [98, 176, 174], depth: 1.14 },
            rearHaze: { color: [164, 192, 184], alpha: 0.11, fromTop: false },
        },

        // 25. furnace — Terracotta & Molten Forge Smelter (warm copper blast ducts, arched kiln hearths, ember glow)
        furnace: {
            bulletColor: "#fff2e4",
            skyStops: [[0, "#1e1418"], [0.46, "#3c221d"], [0.82, "#58291c"], [1, "#2a1410"]],
            lightShafts: [
                { x: 0.38, topW: 0.10, botW: 0.24, tilt: 0.08, color: [248, 168, 88], alpha: 0.09 },
            ],
            glow: { x: 0.52, y: 0.80, r: 0.58, color: [246, 118, 42], alpha: 0.18 },
            layers: [
                { depth: 0.06, kind: "furnaceDucts", color: [76, 52, 44], rim: [204, 136, 92], heat: [248, 126, 48], mist: [122, 68, 48, 0.15] },
                { depth: 0.18, kind: "furnaceDucts", color: [58, 40, 36], rim: [192, 124, 84], heat: [255, 146, 58], hoods: true },
                { depth: 0.34, kind: "industrialMachinery", base: 0.85, amp: 0.03, color: [36, 26, 24], rim: [188, 124, 86], heat: [255, 138, 48], style: "kiln", amberLights: true },
                { depth: 0.58, kind: "borderFrame", color: [22, 15, 14], rim: [164, 108, 76], topFrac: 0.05, botFrac: 0.065, girders: true, pillars: 3 },
            ],
            fx: { kind: "ash", count: 32, color: [252, 148, 62], alt: [238, 198, 162], depth: 1.15 },
            rearHaze: { color: [132, 62, 36], alpha: 0.13, fromTop: false },
        },

        // 26. superstructure — High-Altitude Sky-Steel & Copper Megastructure (open chasm, golden mist, monumental trusses)
        superstructure: {
            bulletColor: "#f2f6ff",
            skyStops: [[0, "#1c2d3c"], [0.44, "#314d60"], [0.82, "#4c6b74"], [1, "#38474c"]],
            lightShafts: [
                { x: 0.26, topW: 0.12, botW: 0.28, tilt: 0.12, color: [248, 224, 174], alpha: 0.09 },
                { x: 0.74, topW: 0.10, botW: 0.24, tilt: 0.10, color: [188, 226, 238], alpha: 0.07 },
            ],
            glow: { x: 0.50, y: 0.36, r: 0.58, color: [222, 198, 144], alpha: 0.13 },
            layers: [
                { depth: 0.05, kind: "megastructureTrusses", color: [58, 76, 92], accent: [234, 186, 112], towers: true, mist: [118, 154, 166, 0.18] },
                { depth: 0.15, kind: "megastructureTrusses", color: [42, 58, 74], accent: [148, 212, 226], cranes: true, mist: [98, 132, 148, 0.14] },
                { depth: 0.31, kind: "industrialGantry", base: 0.84, amp: 0.04, color: [26, 38, 48], amberLights: true },
                { depth: 0.58, kind: "borderFrame", color: [16, 24, 32], rim: [138, 166, 184], topFrac: 0.05, botFrac: 0.06, girders: true, pillars: 3 },
            ],
            fx: { kind: "dust", count: 28, color: [248, 224, 176], alt: [168, 214, 228], depth: 1.14 },
            rearHaze: { color: [108, 142, 152], alpha: 0.12, fromTop: false },
        },

        // 27. HVAC — Multi-Tier Ventilation Ductwork & Pressurized Plenum (galvanized slate ducts, cool teal airflow, warning accents)
        HVAC: {
            bulletColor: "#eef6fc",
            skyStops: [[0, "#1c2a38"], [0.46, "#2c4152"], [0.82, "#395262"], [1, "#1e2c36"]],
            lightShafts: [
                { x: 0.24, topW: 0.11, botW: 0.25, tilt: 0.06, color: [198, 232, 248], alpha: 0.09 },
                { x: 0.72, topW: 0.10, botW: 0.22, tilt: 0.04, color: [238, 216, 174], alpha: 0.07 },
            ],
            glow: { x: 0.50, y: 0.44, r: 0.54, color: [126, 206, 224], alpha: 0.13 },
            layers: [
                { depth: 0.06, kind: "hvacPlenums", color: [52, 70, 84], rim: [152, 186, 206], louverCol: [94, 212, 218], farBays: true, mist: [96, 134, 154, 0.16] },
                { depth: 0.18, kind: "hvacPlenums", color: [38, 52, 64], rim: [168, 198, 214], louverCol: [74, 224, 168], warningCol: [238, 108, 164], diffusers: true },
                { depth: 0.34, kind: "industrialGantry", base: 0.84, amp: 0.03, color: [26, 36, 46], amberLights: true },
                { depth: 0.58, kind: "borderFrame", color: [16, 23, 30], rim: [134, 166, 186], topFrac: 0.05, botFrac: 0.06, girders: true, pillars: 3 },
            ],
            fx: { kind: "techMotes", count: 28, color: [152, 228, 236], alt: [242, 168, 204], depth: 1.15 },
            rearHaze: { color: [84, 126, 148], alpha: 0.12, fromTop: false },
        },

        // 28. chute — Vertical Wind-Column Drop Gallery (bright sunlit zenith shaft, cantilevered decks, diagonal laser rails)
        chute: {
            bulletColor: "#14202c",
            skyStops: [[0, "#6f92ad"], [0.44, "#9bb7c8"], [0.80, "#c8d8dc"], [1, "#90a6b2"]],
            lightShafts: [
                { x: 0.50, topW: 0.18, botW: 0.32, tilt: 0.0, color: [252, 246, 224], alpha: 0.16 },
            ],
            glow: { x: 0.50, y: 0.28, r: 0.56, color: [236, 244, 248], alpha: 0.15 },
            layers: [
                { depth: 0.06, kind: "chuteShaft", color: [96, 114, 128], rim: [212, 226, 236], vaneCol: [84, 188, 212], centerColumn: true, mist: [188, 210, 222, 0.20] },
                { depth: 0.17, kind: "chuteShaft", color: [74, 90, 104], rim: [198, 214, 226], vaneCol: [232, 152, 74], sideDecks: true },
                { depth: 0.33, kind: "conduitGrid", color: [58, 72, 86], accent: [84, 184, 212], accentAlpha: 0.18 },
                { depth: 0.58, kind: "borderFrame", color: [40, 50, 62], rim: [168, 188, 202], topFrac: 0.04, botFrac: 0.05, pillars: 2 },
            ],
            fx: { kind: "dust", count: 28, color: [252, 246, 218], alt: [104, 186, 216], depth: 1.12 },
            rearHaze: { color: [182, 204, 216], alpha: 0.14, fromTop: false },
        },

        // 29. refinery — Twin-Blast Crucible & Ingot Smelter (burnished bronze manifolds, suspended crucible shadow, warm slag glow)
        refinery: {
            bulletColor: "#fff4e8",
            skyStops: [[0, "#1c181d"], [0.46, "#362726"], [0.82, "#543224"], [1, "#2a1714"]],
            lightShafts: [
                { x: 0.28, topW: 0.10, botW: 0.24, tilt: 0.09, color: [250, 188, 112], alpha: 0.10 },
                { x: 0.72, topW: 0.09, botW: 0.22, tilt: -0.09, color: [246, 162, 88], alpha: 0.09 },
            ],
            glow: { x: 0.50, y: 0.76, r: 0.60, color: [248, 134, 52], alpha: 0.18 },
            layers: [
                { depth: 0.06, kind: "refineryManifolds", color: [72, 56, 52], rim: [208, 154, 108], heat: [248, 138, 52], stacks: true, mist: [118, 74, 54, 0.16] },
                { depth: 0.18, kind: "refineryManifolds", color: [56, 44, 42], rim: [216, 164, 114], heat: [255, 162, 68], cradles: true },
                { depth: 0.34, kind: "industrialMachinery", base: 0.85, amp: 0.03, color: [34, 28, 28], rim: [184, 142, 106], heat: [252, 144, 58], style: "crucible", amberLights: true },
                { depth: 0.58, kind: "borderFrame", color: [22, 17, 17], rim: [168, 126, 94], topFrac: 0.05, botFrac: 0.065, girders: true, pillars: 3 },
            ],
            fx: { kind: "embers", count: 28, color: [255, 154, 58], alt: [255, 212, 128], depth: 1.16 },
            rearHaze: { color: [128, 68, 42], alpha: 0.14, fromTop: false },
        },

        // ---------------------------------------------------------------------
        // LEGACY / COMMUNITY FALLBACK THEMES (Vibrant Biome Remaster)
        // ---------------------------------------------------------------------
        emberForest: {
            bulletColor: "#fff2e2",
            skyStops: [[0, "#1c2c38"], [0.46, "#3a4d54"], [0.80, "#6c5244"], [1, "#9a5638"]],
            sun: { x: 0.64, y: 0.56, r: 0.055, core: [255, 228, 168], halo: [248, 134, 58], haloAlpha: 0.25 },
            glow: { x: 0.62, y: 0.66, r: 0.48, color: [242, 118, 48], alpha: 0.17 },
            layers: [
                { depth: 0.06, kind: "forestRidge", base: 0.50, amp: 0.07, color: [52, 82, 56], leafHighlight: [98, 138, 72], treeCount: 54, treeScale: 0.65, mist: [144, 134, 116, 0.17] },
                { depth: 0.14, kind: "pineLine", base: 0.59, amp: 0.06, color: [42, 72, 46], leafHighlight: [86, 128, 62], treeCount: 72, treeScale: 0.92, mist: [128, 118, 102, 0.15], emberGlow: 0.09 },
                { depth: 0.28, kind: "pineLine", base: 0.71, amp: 0.055, color: [32, 56, 36], leafHighlight: [72, 108, 52], treeCount: 56, treeScale: 1.22, snags: true, mist: [112, 104, 92, 0.12], emberGlow: 0.12 },
                { depth: 0.48, kind: "pineLine", base: 0.84, amp: 0.045, color: [20, 38, 24], leafHighlight: [52, 82, 40], treeCount: 38, treeScale: 1.55, snags: true, mist: [92, 86, 78, 0.10] },
            ],
            fx: { kind: "embers", count: 28, color: [255, 144, 52], alt: [255, 208, 118], depth: 1.15 },
            rearHaze: { color: [134, 102, 86], alpha: 0.12, fromTop: false },
        },
        deepCaverns: {
            bulletColor: "#eef4ff",
            skyStops: [[0, "#1a1822"], [0.5, "#322b36"], [1, "#201e28"]],
            glow: { x: 0.35, y: 0.42, r: 0.5, color: [168, 132, 224], alpha: 0.12 },
            layers: [
                { depth: 0.07, kind: "cavernArch", color: [68, 56, 52], rim: [164, 142, 126], mist: [108, 92, 98, 0.12] },
                { depth: 0.17, kind: "cavernFormations", baseTop: 0.14, baseBot: 0.72, amp: 0.08, color: [58, 48, 44], mineralColor: [164, 122, 232], mineralAlpha: 0.24 },
                { depth: 0.34, kind: "cavernFormations", baseTop: 0.09, baseBot: 0.82, amp: 0.06, color: [44, 36, 34], mineralColor: [82, 212, 198], mineralAlpha: 0.28 },
                { depth: 0.56, kind: "cavernForeground", baseTop: 0.04, baseBot: 0.90, amp: 0.045, color: [28, 23, 24], mineralColor: [182, 142, 238], mineralAlpha: 0.16 },
            ],
            fx: { kind: "dust", count: 40, color: [212, 196, 242], alt: [128, 226, 208], depth: 1.18 },
            rearHaze: { color: [86, 72, 92], alpha: 0.11, fromTop: false },
        },
        industrialRuins: {
            bulletColor: "#fff4e6",
            skyStops: [[0, "#242c34"], [0.52, "#424648"], [1, "#2a2b2d"]],
            glow: { x: 0.72, y: 0.62, r: 0.45, color: [232, 148, 62], alpha: 0.12 },
            layers: [
                { depth: 0.07, kind: "industrialSkyline", base: 0.66, amp: 0.04, color: [66, 68, 64], mist: [126, 128, 120, 0.13] },
                { depth: 0.19, kind: "industrialGantry", base: 0.75, amp: 0.04, color: [56, 52, 46], amberLights: true },
                { depth: 0.36, kind: "industrialMachinery", base: 0.83, amp: 0.035, color: [40, 38, 36], amberLights: true },
                { depth: 0.55, kind: "industrialGirders", color: [24, 24, 26] },
            ],
            fx: { kind: "sparks", count: 22, color: [255, 182, 78], alt: [255, 228, 152], depth: 1.16 },
            rearHaze: { color: [98, 94, 86], alpha: 0.10, fromTop: false },
        },
        frozenDepths: {
            bulletColor: "#16222e",
            skyStops: [[0, "#4682b2"], [0.46, "#88bede"], [0.85, "#cbe4f2"], [1, "#a6cde2"]],
            aurora: { y: 0.16, amp: 0.05, colorA: [82, 228, 188], colorB: [132, 186, 248], alpha: 0.16 },
            glow: { x: 0.52, y: 0.22, r: 0.58, color: [228, 246, 255], alpha: 0.18 },
            layers: [
                { depth: 0.07, kind: "frozenPeaks", base: 0.52, amp: 0.11, color: [96, 138, 172], frostRim: [240, 250, 255, 0.28] },
                { depth: 0.18, kind: "frozenCrystals", baseTop: 0.11, baseBot: 0.69, amp: 0.08, color: [72, 114, 148], crystalColor: [112, 204, 238], frostRim: [232, 246, 255, 0.26] },
                { depth: 0.34, kind: "frozenCrystals", baseTop: 0.07, baseBot: 0.80, amp: 0.055, color: [52, 88, 118], crystalColor: [138, 218, 246], frostRim: [228, 244, 254, 0.22] },
                { depth: 0.54, kind: "frozenForeground", base: 0.89, amp: 0.04, color: [34, 62, 86], frostRim: [212, 236, 248, 0.24] },
            ],
            fx: { kind: "snow", count: 52, color: [255, 255, 255], alt: [198, 232, 252], depth: 1.06 },
            rearHaze: { color: [188, 224, 244], alpha: 0.14, fromTop: false },
        },
        researchFacility: {
            bulletColor: "#152028",
            skyStops: [[0, "#628c9c"], [0.55, "#94b8c2"], [1, "#bfd4d8"]],
            glow: { x: 0.45, y: 0.36, r: 0.52, color: [232, 246, 244], alpha: 0.14 },
            layers: [
                { depth: 0.07, kind: "labBulkheads", color: [92, 118, 126], rim: [216, 234, 236], cyanAlpha: 0.14 },
                { depth: 0.19, kind: "labChambers", color: [72, 96, 104], rim: [204, 228, 228], fluid: [52, 184, 152], screenTint: [242, 188, 72], cyanAlpha: 0.18, screens: true },
                { depth: 0.35, kind: "labCables", color: [54, 72, 80], accent: [58, 184, 168], cableRim: [176, 206, 208], cyanAlpha: 0.20 },
                { depth: 0.55, kind: "labFrames", color: [34, 48, 56] },
            ],
            fx: { kind: "techMotes", count: 24, color: [38, 146, 142], alt: [228, 162, 58], depth: 1.12 },
            rearHaze: { color: [178, 210, 216], alpha: 0.11, fromTop: false },
        },
        orbitalExpanse: {
            bulletColor: "#eef5ff",
            skyStops: [[0, "#0b1530"], [0.55, "#19305c"], [1, "#2a4878"]],
            stars: 115,
            aurora: { y: 0.18, amp: 0.045, colorA: [78, 214, 198], colorB: [148, 128, 244], alpha: 0.14 },
            planet: { x: 0.74, y: 0.34, r: 0.25, color: [48, 92, 168], continent: [88, 164, 134], rim: [164, 218, 252] },
            layers: [
                { depth: 0.05, kind: "orbitalMoon", color: [58, 76, 112], rim: [174, 206, 248] },
                { depth: 0.16, kind: "orbitalSatellites", color: [28, 42, 68], accent: [238, 194, 98] },
                { depth: 0.32, kind: "orbitalTrusses", color: [22, 34, 54], accent: [128, 196, 248] },
            ],
            fx: { kind: "cosmic", count: 20, color: [212, 232, 255], alt: [246, 206, 128], depth: 1.05 },
            rearHaze: { color: [72, 118, 184], alpha: 0.10, fromTop: false },
        },
    },
    themeList: ["emberForest", "deepCaverns", "industrialRuins", "frozenDepths", "researchFacility", "orbitalExpanse"],
    materialList: [
        "stone", "warmStone", "mossStone", "metal", "industrialMetal", "bronzeMetal",
        "ice", "concrete", "cleanConcrete", "mossConcrete",
        "paintedMetal", "unpaintedMetal", "rustedMetal", "brushedSteel",
        "roughConcrete", "polishedConcrete", "ceramic", "glass", "frostedGlass",
        "rubber", "insulation", "organic", "energyStructure", "paintedIndustrial", "fabric",
    ],

    // Deterministic map assignments: [environmentTheme, primaryMaterial]
    looks: {
        // 7 Special Maps (Each gets its own bespoke environment theme & primary material)
        initial: ["initial", "polishedConcrete"],
        reservoir: ["reservoir", "mossConcrete"],
        factory: ["factory", "paintedIndustrial"],
        interferometer: ["interferometer", "glass"],
        reactor: ["reactor", "energyStructure"],
        subway: ["subway", "ceramic"],
        final: ["final", "brushedSteel"],

        // 22 Official Main-Game Maps (Each gets its own bespoke environment theme & primary material)
        labs: ["labs", "frostedGlass"],
        rooftops: ["rooftops", "warmStone"],
        skyscrapers: ["skyscrapers", "concrete"],
        warehouse: ["warehouse", "rustedMetal"],
        highrise: ["highrise", "paintedMetal"],
        office: ["office", "fabric"],
        aerie: ["aerie", "stone"],
        satellite: ["satellite", "insulation"],
        sewers: ["sewers", "mossStone"],
        testChamber: ["testChamber", "cleanConcrete"],
        pavilion: ["pavilion", "organic"],
        lock: ["lock", "bronzeMetal"],
        towers: ["towers", "roughConcrete"],
        flocculation: ["flocculation", "rubber"],
        gravitron: ["gravitron", "energyStructure"],
        substructure: ["substructure", "unpaintedMetal"],
        corridor: ["corridor", "polishedConcrete"],
        furnace: ["furnace", "industrialMetal"],
        superstructure: ["superstructure", "brushedSteel"],
        HVAC: ["HVAC", "paintedMetal"],
        chute: ["chute", "unpaintedMetal"],
        refinery: ["refinery", "bronzeMetal"],

        // Additional official/training/community maps
        vault: ["deepCaverns", "unpaintedMetal"],
        testing: ["researchFacility", "cleanConcrete"],
        "null": ["orbitalExpanse", "metal"],
        ruins: ["emberForest", "mossStone"],
        temple: ["emberForest", "warmStone"],
        islands: ["emberForest", "mossStone"],
        archipelago: ["emberForest", "mossStone"],
        lake: ["emberForest", "organic"],
        shipwreck: ["emberForest", "rustedMetal"],
        fortress: ["emberForest", "stone"],
        stronghold: ["emberForest", "roughConcrete"],
        unchartedCave: ["deepCaverns", "stone"],
        tunnel: ["deepCaverns", "roughConcrete"],
        underpass: ["deepCaverns", "concrete"],
        basement: ["deepCaverns", "concrete"],
        coliseum: ["deepCaverns", "warmStone"],
        crimsonTowers: ["deepCaverns", "warmStone"],
        dripp: ["frozenDepths", "ice"],
        downpour: ["frozenDepths", "frostedGlass"],
        soft: ["frozenDepths", "ice"],
        cantilever: ["frozenDepths", "ice"],
        LaunchSite: ["orbitalExpanse", "insulation"],
        zenith: ["orbitalExpanse", "brushedSteel"],
        rings: ["orbitalExpanse", "energyStructure"],
        trial: ["orbitalExpanse", "metal"],
        flappyGon: ["orbitalExpanse", "metal"],
        ngon: ["orbitalExpanse", "energyStructure"],
        ace: ["orbitalExpanse", "paintedMetal"],
        vats: ["industrialRuins", "rustedMetal"],
        vents: ["industrialRuins", "industrialMetal"],
        turbine: ["industrialRuins", "bronzeMetal"],
        conduit: ["industrialRuins", "paintedIndustrial"],
        ballast: ["industrialRuins", "concrete"],
        commandeer: ["industrialRuins", "bronzeMetal"],
        gauntlet: ["industrialRuins", "roughConcrete"],
        biohazard: ["researchFacility", "ceramic"],
        terminal: ["researchFacility", "metal"],
        voltage: ["researchFacility", "rubber"],
        clock: ["researchFacility", "bronzeMetal"],
        buttonbutton: ["researchFacility", "cleanConcrete"],
        perplex: ["researchFacility", "frostedGlass"],
    },

    // Secondary & accent material manifest per map (loaded asynchronously after initial reveal)
    secondaryLooks: {
        initial: ["paintedMetal", "ceramic"],
        reservoir: ["mossStone", "bronzeMetal"],
        factory: ["industrialMetal", "rubber"],
        interferometer: ["brushedSteel", "energyStructure"],
        reactor: ["industrialMetal", "insulation"],
        subway: ["concrete", "rustedMetal"],
        final: ["energyStructure", "glass"],
        labs: ["ceramic", "brushedSteel"],
        rooftops: ["rustedMetal", "roughConcrete"],
        skyscrapers: ["glass", "brushedSteel"],
        warehouse: ["paintedIndustrial", "fabric"],
        highrise: ["glass", "cleanConcrete"],
        office: ["polishedConcrete", "frostedGlass"],
        aerie: ["warmStone", "organic"],
        satellite: ["brushedSteel", "energyStructure"],
        sewers: ["mossConcrete", "rustedMetal"],
        testChamber: ["ceramic", "glass"],
        pavilion: ["mossStone", "warmStone"],
        lock: ["rustedMetal", "rubber"],
        towers: ["stone", "energyStructure"],
        flocculation: ["mossConcrete", "industrialMetal"],
        gravitron: ["frostedGlass", "metal"],
        substructure: ["bronzeMetal", "rustedMetal"],
        corridor: ["warmStone", "paintedMetal"],
        furnace: ["bronzeMetal", "rustedMetal"],
        superstructure: ["paintedIndustrial", "insulation"],
        HVAC: ["unpaintedMetal", "rubber"],
        chute: ["polishedConcrete", "insulation"],
        refinery: ["rustedMetal", "roughConcrete"],
    },

    lookFor(name) {
        if (this.looks[name]) return this.looks[name]
        const h = this.hash(name || "unknown")
        return [
            this.themeList[h % this.themeList.length],
            this.materialList[(h >>> 8) % this.materialList.length],
        ]
    },

    getMapManifest(name) {
        const [themeName, primaryMaterial] = this.lookFor(name)
        const sec = this.secondaryLooks[name]
        let secondaryMaterials
        if (sec && sec.length) {
            secondaryMaterials = sec
        } else {
            const h = this.hash(name || "unknown")
            const alt1 = this.materialList[(h >>> 12) % this.materialList.length]
            const alt2 = this.materialList[(h >>> 17) % this.materialList.length]
            secondaryMaterials = [alt1 === primaryMaterial ? "brushedSteel" : alt1, alt2 === primaryMaterial ? "roughConcrete" : alt2]
        }
        return {
            name: name || "unknown",
            themeName,
            essential: [primaryMaterial],
            optional: secondaryMaterials.filter((m, idx, arr) => m && m !== primaryMaterial && arr.indexOf(m) === idx),
        }
    },

    // =========================================================================
    // LAYER ART RENDERERS (Pre-baked offscreen canvases)
    // =========================================================================
    paintCRTMonitorScreen(g, sx, sy, sw, sh, progIdx, accRGB, ambRGB, alrRGB, rand) {
        const cyan = accRGB || [84, 222, 218]
        const amber = ambRGB || [246, 190, 92]
        const alert = alrRGB || [232, 86, 108]
        const prog = ((progIdx % 12) + 12) % 12

        // Subtle ambient phosphor bounce onto casing around CRT aperture
        const bloomCol = prog === 1 || prog === 11 ? alert : (prog === 2 || prog === 6 || prog === 10 ? amber : cyan)
        const bloomR = Math.max(sw, sh) * 0.92
        const bloom = g.createRadialGradient(sx + sw * 0.5, sy + sh * 0.5, Math.min(sw, sh) * 0.15, sx + sw * 0.5, sy + sh * 0.5, bloomR)
        bloom.addColorStop(0, this.rgb(bloomCol, 0.20))
        bloom.addColorStop(0.55, this.rgb(bloomCol, 0.06))
        bloom.addColorStop(1, this.rgb(bloomCol, 0))
        g.fillStyle = bloom
        g.fillRect(sx - bloomR * 0.5, sy - bloomR * 0.5, sw + bloomR, sh + bloomR)

        // Recessed inner CRT dark glass bezel
        g.fillStyle = "#05080d"
        g.fillRect(sx - 2, sy - 2, sw + 4, sh + 4)

        g.save()
        const rad = Math.min(4.5, sw * 0.08, sh * 0.08)
        g.beginPath()
        g.moveTo(sx + rad, sy)
        g.lineTo(sx + sw - rad, sy)
        g.quadraticCurveTo(sx + sw, sy, sx + sw, sy + rad)
        g.lineTo(sx + sw, sy + sh - rad)
        g.quadraticCurveTo(sx + sw, sy + sh, sx + sw - rad, sy + sh)
        g.lineTo(sx + rad, sy + sh)
        g.quadraticCurveTo(sx, sy + sh, sx, sy + sh - rad)
        g.lineTo(sx, sy + rad)
        g.quadraticCurveTo(sx, sy, sx + rad, sy)
        g.closePath()
        g.clip()

        // Base deep CRT phosphor tube tint
        const bgGrad = g.createLinearGradient(sx, sy, sx, sy + sh)
        if (prog === 0) {
            bgGrad.addColorStop(0, "#0b1a18"); bgGrad.addColorStop(1, "#0f2d24")
        } else if (prog === 1) {
            bgGrad.addColorStop(0, "#0a1320"); bgGrad.addColorStop(1, "#1b141a")
        } else if (prog === 2) {
            bgGrad.addColorStop(0, "#12161d"); bgGrad.addColorStop(1, "#241d17")
        } else if (prog === 3 || prog === 4) {
            bgGrad.addColorStop(0, "#111632"); bgGrad.addColorStop(1, "#1e264d")
        } else if (prog === 5) {
            bgGrad.addColorStop(0, "#1c3d59"); bgGrad.addColorStop(1, "#4b7b8f")
        } else if (prog === 6) {
            bgGrad.addColorStop(0, "#111923"); bgGrad.addColorStop(1, "#263340")
        } else if (prog === 7) {
            bgGrad.addColorStop(0, "#090f20"); bgGrad.addColorStop(1, "#1a294d")
        } else {
            bgGrad.addColorStop(0, "#071119"); bgGrad.addColorStop(1, "#0b1b26")
        }
        g.fillStyle = bgGrad
        g.fillRect(sx, sy, sw, sh)

        if (prog === 0) {
            // Feed 0: reservoir (cistern piers, emerald pool & skylight shaft)
            g.fillStyle = "rgba(180, 236, 198, 0.14)"
            g.beginPath()
            g.moveTo(sx + sw * 0.42, sy)
            g.lineTo(sx + sw * 0.58, sy)
            g.lineTo(sx + sw * 0.72, sy + sh)
            g.lineTo(sx + sw * 0.34, sy + sh)
            g.closePath()
            g.fill()
            g.fillStyle = "#172d26"
            for (const px of [0.16, 0.50, 0.82]) {
                g.fillRect(sx + sw * px - sw * 0.05, sy, sw * 0.10, sh * 0.84)
            }
            g.fillStyle = "rgba(64, 212, 134, 0.58)"
            g.fillRect(sx, sy + sh * 0.78, sw, sh * 0.22)
            g.fillStyle = "rgba(154, 244, 192, 0.72)"
            g.fillRect(sx, sy + sh * 0.78, sw, 1.5)
        } else if (prog === 1) {
            // Feed 1: reactor (concentric cyan & coral turbine rings + vertical beam)
            const cx = sx + sw * 0.5, cy = sy + sh * 0.48, mr = Math.min(sw, sh) * 0.36
            g.strokeStyle = this.rgb(cyan, 0.72); g.lineWidth = Math.max(1.4, mr * 0.14)
            g.beginPath(); g.arc(cx, cy, mr, 0, Math.PI * 2); g.stroke()
            g.strokeStyle = this.rgb(alert, 0.76); g.lineWidth = Math.max(1.2, mr * 0.12)
            g.beginPath(); g.arc(cx, cy, mr * 0.58, 0, Math.PI * 2); g.stroke()
            g.fillStyle = this.rgb(amber, 0.85)
            g.beginPath(); g.arc(cx, cy, Math.max(1.8, mr * 0.18), 0, Math.PI * 2); g.stroke()
            g.fillStyle = this.rgb(cyan, 0.38)
            g.fillRect(cx - 1, sy + sh * 0.08, 2, sh * 0.84)
        } else if (prog === 2) {
            // Feed 2: factory (overhead conveyor rail + hanging crates + amber lights)
            g.fillStyle = "#1a2028"
            g.fillRect(sx + sw * 0.18, sy, sw * 0.08, sh)
            g.fillRect(sx + sw * 0.72, sy, sw * 0.08, sh)
            g.fillRect(sx, sy + sh * 0.28, sw, sh * 0.10)
            g.fillStyle = "#5c4230"
            g.fillRect(sx + sw * 0.34, sy + sh * 0.46, sw * 0.18, sh * 0.20)
            g.fillRect(sx + sw * 0.58, sy + sh * 0.48, sw * 0.14, sh * 0.18)
            g.fillStyle = this.rgb(amber, 0.88)
            g.fillRect(sx + sw * 0.40, sy + sh * 0.22, 3, 3)
            g.fillRect(sx + sw * 0.64, sy + sh * 0.22, 3, 3)
            g.fillStyle = "rgba(246, 178, 86, 0.20)"
            g.fillRect(sx, sy + sh * 0.80, sw, sh * 0.20)
        } else if (prog === 3) {
            // Feed 3: interferometer (top/bottom optical emitters + cyan/violet crossed lasers + crystal)
            const cx = sx + sw * 0.5, cy = sy + sh * 0.5
            g.fillStyle = "#1f2a4c"
            g.fillRect(cx - sw * 0.10, sy, sw * 0.20, sh * 0.24)
            g.fillRect(cx - sw * 0.10, sy + sh * 0.76, sw * 0.20, sh * 0.24)
            g.strokeStyle = this.rgb(cyan, 0.88); g.lineWidth = 1.6
            g.beginPath(); g.moveTo(cx, sy + sh * 0.24); g.lineTo(cx, sy + sh * 0.76); g.stroke()
            g.strokeStyle = "rgba(218, 132, 246, 0.82)"; g.lineWidth = 1.3
            g.beginPath(); g.moveTo(sx + sw * 0.14, sy + sh * 0.26); g.lineTo(sx + sw * 0.86, sy + sh * 0.74); g.stroke()
            g.fillStyle = "rgba(202, 244, 255, 0.90)"
            g.beginPath(); g.moveTo(cx, cy - 4); g.lineTo(cx + 4, cy); g.lineTo(cx, cy + 4); g.lineTo(cx - 4, cy); g.closePath(); g.fill()
        } else if (prog === 4) {
            // Feed 4: gravitron (tilted golden gravity rings + floating monoliths)
            const cx = sx + sw * 0.5, cy = sy + sh * 0.5, r = Math.min(sw, sh) * 0.34
            g.strokeStyle = this.rgb(amber, 0.78); g.lineWidth = 1.5
            g.beginPath(); g.ellipse(cx, cy, r * 1.15, r * 0.42, -0.35, 0, Math.PI * 2); g.stroke()
            g.strokeStyle = this.rgb(cyan, 0.78); g.lineWidth = 1.3
            g.beginPath(); g.ellipse(cx, cy, r * 0.92, r * 0.34, 0.45, 0, Math.PI * 2); g.stroke()
            g.fillStyle = "#12142b"
            g.fillRect(sx + sw * 0.18, sy + sh * 0.24, sw * 0.12, sh * 0.52)
            g.fillRect(sx + sw * 0.70, sy + sh * 0.20, sw * 0.12, sh * 0.56)
        } else if (prog === 5) {
            // Feed 5: towers (daylight floating stone monoliths & turquoise stabilizer rings)
            g.fillStyle = "rgba(244, 250, 255, 0.35)"
            g.fillRect(sx + sw * 0.08, sy + sh * 0.64, sw * 0.84, sh * 0.12)
            g.fillStyle = "#2b3b49"
            g.fillRect(sx + sw * 0.22, sy + sh * 0.18, sw * 0.14, sh * 0.46)
            g.fillRect(sx + sw * 0.56, sy + sh * 0.12, sw * 0.18, sh * 0.54)
            g.strokeStyle = this.rgb(cyan, 0.85); g.lineWidth = 1.4
            g.beginPath(); g.ellipse(sx + sw * 0.65, sy + sh * 0.70, sw * 0.14, 2.8, 0, 0, Math.PI * 2); g.stroke()
        } else if (prog === 6) {
            // Feed 6: subway (tunnel arch, warm luminaire cones & track bench)
            g.fillStyle = "#19222e"
            g.fillRect(sx, sy, sw, sh * 0.24)
            g.fillRect(sx, sy + sh * 0.80, sw, sh * 0.20)
            g.fillRect(sx + sw * 0.12, sy, sw * 0.09, sh)
            g.fillRect(sx + sw * 0.78, sy, sw * 0.09, sh)
            g.fillStyle = "rgba(252, 214, 134, 0.28)"
            g.beginPath()
            g.moveTo(sx + sw * 0.44, sy + sh * 0.22)
            g.lineTo(sx + sw * 0.56, sy + sh * 0.22)
            g.lineTo(sx + sw * 0.68, sy + sh * 0.80)
            g.lineTo(sx + sw * 0.32, sy + sh * 0.80)
            g.closePath()
            g.fill()
            g.fillStyle = this.rgb(amber, 0.92)
            g.fillRect(sx + sw * 0.44, sy + sh * 0.20, sw * 0.12, 2.5)
        } else if (prog === 7) {
            // Feed 7: final (aurora band + monumental portal spire + ivory-gold ring)
            g.fillStyle = "rgba(86, 214, 198, 0.32)"
            g.fillRect(sx, sy + sh * 0.18, sw, sh * 0.16)
            g.fillStyle = "rgba(158, 124, 232, 0.24)"
            g.fillRect(sx + sw * 0.12, sy + sh * 0.26, sw * 0.76, sh * 0.14)
            g.fillStyle = "#111a32"
            g.fillRect(sx + sw * 0.43, sy + sh * 0.26, sw * 0.14, sh * 0.74)
            g.strokeStyle = this.rgb(amber, 0.86); g.lineWidth = 1.6
            g.beginPath(); g.arc(sx + sw * 0.5, sy + sh * 0.52, Math.min(sw, sh) * 0.20, 0, Math.PI * 2); g.stroke()
        } else if (prog === 8) {
            // Feed 8: M simulation network node topology map
            const cx = sx + sw * 0.48, cy = sy + sh * 0.50
            const nodes = [
                [sx + sw * 0.18, sy + sh * 0.26],
                [sx + sw * 0.22, sy + sh * 0.74],
                [sx + sw * 0.78, sy + sh * 0.24],
                [sx + sw * 0.82, sy + sh * 0.68],
                [sx + sw * 0.50, sy + sh * 0.18],
            ]
            g.strokeStyle = this.rgb(cyan, 0.46); g.lineWidth = 1.1
            for (const [nx, ny] of nodes) {
                g.beginPath(); g.moveTo(cx, cy); g.lineTo(nx, cy); g.lineTo(nx, ny); g.stroke()
                g.fillStyle = this.rgb(cyan, 0.82)
                g.fillRect(nx - 2, ny - 2, 4, 4)
            }
            // M central hex core
            g.fillStyle = this.rgb(amber, 0.90)
            g.beginPath(); g.arc(cx, cy, Math.max(3, Math.min(sw, sh) * 0.08), 0, Math.PI * 2); g.fill()
            g.fillStyle = this.rgb(alert, 0.85)
            g.fillRect(sx + sw * 0.78 - 2, sy + sh * 0.24 - 2, 4, 4)
        } else if (prog === 9) {
            // Feed 9: dual-trace oscilloscope & telemetry signal bars
            g.strokeStyle = this.rgb(cyan, 0.16); g.lineWidth = 0.75
            for (let gx = 1; gx <= 3; gx++) {
                g.beginPath(); g.moveTo(sx + sw * (gx * 0.2), sy); g.lineTo(sx + sw * (gx * 0.2), sy + sh); g.stroke()
            }
            for (let gy = 1; gy <= 2; gy++) {
                g.beginPath(); g.moveTo(sx, sy + sh * (gy * 0.33)); g.lineTo(sx + sw * 0.76, sy + sh * (gy * 0.33)); g.stroke()
            }
            g.strokeStyle = this.rgb(cyan, 0.86); g.lineWidth = 1.4
            g.beginPath()
            for (let k = 0; k <= 12; k++) {
                const px = sx + (k / 12) * sw * 0.74
                const py = sy + sh * 0.36 + Math.sin(k * 1.15 + progIdx) * sh * 0.16
                if (k === 0) g.moveTo(px, py); else g.lineTo(px, py)
            }
            g.stroke()
            g.strokeStyle = this.rgb(amber, 0.82); g.lineWidth = 1.2
            g.beginPath()
            for (let k = 0; k <= 12; k++) {
                const px = sx + (k / 12) * sw * 0.74
                const py = sy + sh * 0.68 + Math.cos(k * 1.65) * sh * 0.12
                if (k === 0) g.moveTo(px, py); else g.lineTo(px, py)
            }
            g.stroke()
            // Right-edge vertical telemetry bars
            for (let b = 0; b < 4; b++) {
                const bh = sh * (0.25 + ((b * 3 + progIdx) % 5) * 0.12)
                g.fillStyle = b === 3 ? this.rgb(alert, 0.82) : this.rgb(cyan, 0.72)
                g.fillRect(sx + sw * 0.82, sy + sh * 0.86 - bh * 0.72, sw * 0.08, bh * 0.72)
            }
        } else if (prog === 10) {
            // Feed 10: fragmented researcher text log & redacted blocks
            g.fillStyle = this.rgb(cyan, 0.26)
            g.fillRect(sx, sy, sw, Math.max(4, sh * 0.16))
            g.fillStyle = this.rgb(amber, 0.86)
            g.fillRect(sx + sw * 0.08, sy + sh * 0.05, sw * 0.38, Math.max(1.5, sh * 0.05))
            const lines = 5
            for (let l = 0; l < lines; l++) {
                const ly = sy + sh * (0.26 + l * 0.13)
                const lw = sw * (0.34 + ((l * 7 + Math.floor(rand() * 5)) % 5) * 0.10)
                if (l === 2) {
                    g.fillStyle = this.rgb(alert, 0.56)
                    g.fillRect(sx + sw * 0.08, ly, lw * 0.55, Math.max(2, sh * 0.07))
                    g.fillStyle = "rgba(182, 224, 240, 0.65)"
                    g.fillRect(sx + sw * 0.08 + lw * 0.60, ly, sw * 0.18, Math.max(1.5, sh * 0.045))
                } else {
                    g.fillStyle = l === 0 ? this.rgb(cyan, 0.78) : "rgba(186, 228, 242, 0.60)"
                    g.fillRect(sx + sw * 0.08, ly, Math.min(sw * 0.82, lw), Math.max(1.5, sh * 0.045))
                }
            }
        } else {
            // Feed 11: eerie chromatic glitch + n-gon aperture eye anomaly
            const cx = sx + sw * 0.5, cy = sy + sh * 0.5, er = Math.min(sw, sh) * 0.28
            g.fillStyle = this.rgb(alert, 0.22)
            g.fillRect(sx + sw * 0.06, sy + sh * 0.22, sw * 0.74, Math.max(2, sh * 0.06))
            g.fillStyle = this.rgb(cyan, 0.22)
            g.fillRect(sx + sw * 0.18, sy + sh * 0.72, sw * 0.72, Math.max(2, sh * 0.06))
            g.strokeStyle = this.rgb(alert, 0.85); g.lineWidth = 1.5
            g.beginPath()
            for (let v = 0; v < 6; v++) {
                const ang = (v / 6) * Math.PI * 2
                const px = cx + Math.cos(ang) * er - 1.5
                const py = cy + Math.sin(ang) * er
                if (v === 0) g.moveTo(px, py); else g.lineTo(px, py)
            }
            g.closePath(); g.stroke()
            g.strokeStyle = this.rgb(cyan, 0.88); g.lineWidth = 1.4
            g.beginPath()
            for (let v = 0; v < 6; v++) {
                const ang = (v / 6) * Math.PI * 2
                const px = cx + Math.cos(ang) * er + 1.2
                const py = cy + Math.sin(ang) * er
                if (v === 0) g.moveTo(px, py); else g.lineTo(px, py)
            }
            g.closePath(); g.stroke()
            g.fillStyle = "#eef8ff"
            g.beginPath(); g.arc(cx, cy, Math.max(1.8, er * 0.24), 0, Math.PI * 2); g.fill()
        }

        // Subtle CRT phosphor scanlines
        g.fillStyle = "rgba(4, 7, 12, 0.16)"
        for (let y = sy + 1; y < sy + sh; y += 3) {
            g.fillRect(sx, y, sw, 1)
        }

        // Subtle inner CRT corner vignette + curved top-left glass reflection glint
        const vig = g.createRadialGradient(sx + sw * 0.5, sy + sh * 0.5, Math.min(sw, sh) * 0.22, sx + sw * 0.5, sy + sh * 0.5, Math.max(sw, sh) * 0.72)
        vig.addColorStop(0, "rgba(0, 0, 0, 0)")
        vig.addColorStop(1, "rgba(2, 5, 9, 0.42)")
        g.fillStyle = vig
        g.fillRect(sx, sy, sw, sh)

        g.strokeStyle = "rgba(230, 246, 255, 0.16)"
        g.lineWidth = Math.max(1.2, Math.min(sw, sh) * 0.055)
        g.lineCap = "round"
        g.beginPath()
        g.moveTo(sx + sw * 0.14, sy + sh * 0.14)
        g.quadraticCurveTo(sx + sw * 0.24, sy + sh * 0.12, sx + sw * 0.36, sy + sh * 0.16)
        g.stroke()
        g.restore()

        // Tiny CRT power status LED on lower-right bezel frame
        g.fillStyle = this.rgb(prog === 11 ? alert : (prog % 3 === 1 ? amber : cyan), 0.92)
        g.fillRect(sx + sw - 3, sy + sh + 1, 2, 1.5)
    },

    buildLayer(period, H, rand, layer) {
        const c = this.makeCanvas(period, H)
        const g = c.getContext("2d")
        const kind = layer.kind
        const detail = layer.depth >= 0.30 ? 1.0 : (layer.depth >= 0.12 ? 0.72 : 0.38)
        this._layerDetail = detail
        const col = this.rgb(layer.color)
        const darkerRGB = this.mix(layer.color, [4, 7, 11], 0.42)
        const darkerCol = this.rgb(darkerRGB)
        const inkCol = detail < 0.45
            ? this.rgb(this.mix(layer.color, [2, 4, 7], 0.50), 0.28)
            : this.rgb(this.mix(layer.color, [2, 4, 7], 0.65), 0.72)

        if (kind === "voidMonoliths") {
            const count = Math.max(3, Math.round((layer.count || 5) * (period / 1800)))
            const shadeRGB = layer.shade || this.mix(layer.color, [4, 7, 11], 0.45)
            for (let i = 0; i < count; i++) {
                // Intentional negative space: keep quiet open bays rather than stamping uniformly
                if (count >= 5 && i % 4 === 2 && rand() < 0.65) continue
                const mx = (i + 0.16 + rand() * 0.68) / count * period
                const mw = 84 + rand() * 116
                const sideW = Math.round(12 + mw * 0.11)
                const style = layer.elevators ? 0 : (i + Math.floor(rand() * 3)) % 3
                // Anchored monoliths: either full-height elevator towers, floor-grounded stepped towers, or ceiling-suspended nodes
                const topGap = style === 0 || style === 2 ? 0 : H * (0.14 + rand() * 0.16)
                const botGap = style === 0 || style === 1 ? 0 : H * (0.28 + rand() * 0.18)
                const mh = H - topGap - botGap
                const hasPortalRing = layer.portalRings && rand() < 0.65
                const ringY = topGap + mh * (0.42 + rand() * 0.22)
                const ringR = 26 + rand() * 20
                const slitCount = 1 + Math.floor(rand() * 2)
                const hasPanelSeams = rand() < 0.8
                this.wrapped(mx, period, (xx) => {
                    const left = xx - mw * 0.5
                    this.drawBox3D(g, left, topGap, mw, mh, sideW, style === 1 ? 8 : 0, layer.color, layer.accent, (layer.accentAlpha || 0.12) * 1.25, inkCol)
                    if (style === 1) {
                        // Grounded stepped upper setback turret + plinth flare
                        const capW = mw * 0.66
                        this.drawBox3D(g, xx - capW * 0.5, Math.max(0, topGap - H * 0.08), capW, H * 0.08, Math.round(sideW * 0.7), 5, layer.color, layer.accent, 0.14, inkCol)
                        this.drawBox3D(g, left - 12, H - H * 0.08, mw + 24, H * 0.08, sideW + 4, 4, layer.color, layer.accent, 0.14, inkCol)
                    } else if (style === 2) {
                        // Ceiling-suspended node visibly braced by twin upper tension struts & lower emitter cap
                        this.drawPipe3D(g, left + 10, 0, Math.max(24, mh * 0.12), 7, false, layer.color, layer.accent)
                        this.drawPipe3D(g, left + mw - 17, 0, Math.max(24, mh * 0.12), 7, false, layer.color, layer.accent)
                        this.drawBox3D(g, left + mw * 0.16, topGap + mh, mw * 0.68, 12, Math.round(sideW * 0.6), 0, layer.color, layer.accent, 0.18, inkCol)
                    }
                    if (hasPanelSeams) {
                        for (let py = topGap + 74; py < topGap + mh - 42; py += 96) {
                            g.fillStyle = "rgba(3, 5, 9, 0.36)"
                            g.fillRect(left + 6, py, mw - 12, 1.5)
                            g.fillStyle = this.rgb(layer.accent || [160, 200, 220], 0.08)
                            g.fillRect(left + 6, py + 1.5, mw - 12, 1)
                        }
                    }
                    for (let s = 0; s < slitCount; s++) {
                        const sx = left + mw * (slitCount === 1 ? 0.38 : 0.22 + s * 0.36)
                        const sw = slitCount === 1 ? 12 : 9
                        this.drawRecessedBay(g, sx, topGap + mh * 0.16, sw, mh * 0.52, 3, layer.color, shadeRGB, layer.accent, (layer.accentAlpha || 0.11) * 1.1, layer.accent)
                    }
                    if (hasPortalRing) {
                        // Mounted ring inside structural twin-arm cradle
                        this.drawBox3D(g, xx - ringR - 14, ringY - 5, (ringR + 14) * 2, 10, 4, 2, layer.color, layer.accent, 0.18, inkCol)
                        g.strokeStyle = "rgba(3, 5, 9, 0.5)"
                        g.lineWidth = 10
                        g.beginPath()
                        g.arc(xx + 2, ringY + 2, ringR + 5, 0, Math.PI * 2)
                        g.stroke()
                        g.strokeStyle = col
                        g.lineWidth = 7
                        g.beginPath()
                        g.arc(xx, ringY, ringR + 5, -Math.PI * 0.85, Math.PI * 0.78)
                        g.stroke()
                        g.strokeStyle = this.rgb(layer.accent, (layer.accentAlpha || 0.14) * 1.85)
                        g.lineWidth = 2.4
                        g.beginPath()
                        g.arc(xx, ringY, ringR - 1, 0, Math.PI * 2)
                        g.stroke()
                    }
                })
            }
        } else if (kind === "conduitGrid") {
            const bays = Math.round(period / 340)
            for (let i = 0; i < bays; i++) {
                if (!layer.symmetrical && layer.sparse && i % 3 === 1) continue
                const bx = (i + 0.16 + rand() * 0.68) / bays * period
                const runY = H * (layer.symmetrical ? (i % 2 === 0 ? 0.24 : 0.76) : (0.20 + rand() * 0.56))
                const stepW = 96 + rand() * 144
                const toTop = layer.symmetrical ? (i % 2 === 0) : (runY < H * 0.5)
                const thick = layer.sparse ? 6 : 8
                const useAlt = layer.accentAlt && i % 2 === 1
                const accent = useAlt ? layer.accentAlt : layer.accent
                this.wrapped(bx, period, (xx) => {
                    // Full floor-to-ceiling support pilaster behind junction cabinets so nothing floats
                    this.drawBox3D(g, xx + stepW - 14, 0, 28, H, 7, 0, layer.color, accent, 0.12, inkCol)
                    if (toTop) {
                        this.drawPipe3D(g, xx - thick * 0.5, 0, runY, thick, false, layer.color, accent)
                    } else {
                        this.drawPipe3D(g, xx - thick * 0.5, runY, H - runY, thick, false, layer.color, accent)
                    }
                    this.drawPipe3D(g, xx, runY - thick * 0.5, stepW, thick, true, layer.color, accent)
                    // 3D junction housing boxes mounted onto column/elbow
                    this.drawBox3D(g, xx - 12, runY - 12, 24, 24, 6, 3, layer.color, accent, 0.22, inkCol)
                    this.drawBox3D(g, xx + stepW - 16, runY - 18, 32, 36, 7, 3, layer.color, accent, 0.20, inkCol)
                    if (accent) {
                        g.fillStyle = this.rgb(accent, (layer.accentAlpha || 0.14) * 1.25)
                        g.fillRect(xx - 5, runY - 2, 10, 3.5)
                        g.fillRect(xx + stepW - 10, runY - 4, 20, 3)
                        g.fillRect(xx + 14, runY - 1, stepW - 32, 1.5)
                    }
                })
            }
        } else if (kind === "cisternPiers") {
            const piers = Math.round(period / 320)
            const shadeRGB = layer.shade || this.mix(layer.color, [4, 7, 11], 0.45)
            const bounceRGB = layer.bounceColor || [70, 200, 150]
            for (let i = 0; i < piers; i++) {
                const px = (i + 0.18 + rand() * 0.64) / piers * period
                const pw = 64 + rand() * 68
                const sideW = Math.round(12 + pw * 0.14)
                const archNext = (layer.arches || layer.spillway) && rand() < 0.72
                const sluiceDoor = (layer.sluice || layer.lockGate) && rand() < 0.72
                this.wrapped(px, period, (xx) => {
                    this.drawBox3D(g, xx - pw * 0.5, 0, pw, H, sideW, 0, layer.color, layer.bounceColor, 0.14, inkCol)
                    const plinthHi = this.mix(layer.color, bounceRGB, 0.16)
                    const plinthSh = this.mix(layer.color, [2, 4, 7], 0.52)
                    this.paintRockFacet(
                        g,
                        [[xx - pw * 0.88, H], [xx - pw * 0.5, H * 0.74], [xx + pw * 0.5, H * 0.74], [xx + pw * 0.88, H]],
                        layer.color, plinthHi, plinthSh, null, 0, detail, Math.round(xx * 13 + i * 29), layer.bounceColor
                    )
                    this.paintRockFacet(
                        g,
                        [[xx + pw * 0.5, H * 0.74], [xx + pw * 0.5 + sideW, H * 0.74 + 6], [xx + pw * 0.88 + sideW, H], [xx + pw * 0.88, H]],
                        plinthSh, layer.color, [2, 4, 7], null, 0, detail * 0.8, Math.round(xx * 17 + i * 41), null
                    )
                    if (layer.lockGate) {
                        // Canal lock counterweight vertical rack channels & water-level depth gauge ticks
                        this.drawRecessedBay(g, xx - pw * 0.28, H * 0.04, 12, H * 0.70, 3, layer.color, shadeRGB, null, 0, bounceRGB)
                        this.drawRecessedBay(g, xx + pw * 0.28 - 12, H * 0.04, 12, H * 0.70, 3, layer.color, shadeRGB, null, 0, bounceRGB)
                        g.fillStyle = this.rgb(bounceRGB, 0.36)
                        for (let ty = H * 0.26; ty < H * 0.72; ty += 24) {
                            g.fillRect(xx - 5, ty, ty % 48 < 24 ? 10 : 6, 1.8)
                        }
                    } else {
                        this.drawRecessedBay(g, xx - pw * 0.24, H * 0.04, pw * 0.16, H * 0.68, 3, layer.color, shadeRGB, null, 0, layer.bounceColor)
                        this.drawRecessedBay(g, xx + pw * 0.08, H * 0.04, pw * 0.16, H * 0.68, 3, layer.color, shadeRGB, null, 0, layer.bounceColor)
                    }
                    if (archNext) {
                        this.drawBox3D(g, xx + pw * 0.45, H * 0.13, 180, 18, 8, 4, layer.color, layer.bounceColor, 0.15, inkCol)
                        g.save()
                        g.beginPath()
                        g.moveTo(xx + pw * 0.48, H * 0.155)
                        g.quadraticCurveTo(xx + pw * 0.48 + 90, H * 0.155, xx + pw * 0.48 + 180, H * 0.30)
                        g.lineTo(xx + pw * 0.48 + 180, H * 0.155)
                        g.closePath()
                        g.fillStyle = col
                        g.fill()
                        g.clip()
                        this.brushStroke(g, xx + pw * 0.52, H * 0.18, xx + pw * 0.48 + 170, H * 0.25, 16, this.rgb(plinthSh, 0.28), -6, true)
                        g.restore()
                        this.drawContactShadow(g, xx + pw * 0.48, H * 0.155, 180, 14, 0.30, true)
                        if (layer.spillway) {
                            // Subtle masonry spillway water streak lines falling into cistern basin
                            for (let s = 0; s < 3; s++) {
                                const sx = xx + pw * 0.75 + s * 36
                                this.brushStroke(g, sx, H * 0.26, sx + 2, H * 0.88, 3.2, this.rgb(bounceRGB, 0.12), 1, true)
                            }
                        }
                    }
                    if (sluiceDoor) {
                        this.drawRecessedBay(g, xx - pw * 0.36, H * 0.45, pw * 0.72, H * 0.30, 5, layer.color, shadeRGB, bounceRGB, 0.10, bounceRGB)
                        if (layer.lockGate) {
                            // Heavy riveted steel sluice leaf ribs & counterweight chain bars
                            for (let r = 0; r < 3; r++) {
                                this.drawBox3D(g, xx - pw * 0.32, H * (0.50 + r * 0.08), pw * 0.64, 6, 3, 1, layer.color, bounceRGB, 0.18)
                            }
                            this.drawPipe3D(g, xx - pw * 0.22, H * 0.12, H * 0.34, 4, false, layer.color, bounceRGB)
                            this.drawPipe3D(g, xx + pw * 0.18, H * 0.12, H * 0.34, 4, false, layer.color, bounceRGB)
                        } else {
                            g.fillStyle = this.rgb(bounceRGB, 0.22)
                            g.fillRect(xx - pw * 0.28, H * 0.49, pw * 0.56, 3)
                        }
                    }
                    if (layer.mossy) {
                        const vCol = layer.vineColor ? this.rgb(layer.vineColor, 0.84) : darkerCol
                        const lCol = layer.leafColor ? this.rgb(layer.leafColor, 0.86) : this.rgb(bounceRGB, 0.35)
                        this.brushStroke(g, xx - pw * 0.44, H * 0.72, xx + pw * 0.44, H * 0.74, 8, vCol, 2, true)
                        if (i % 2 === 0) {
                            this.drawVine(g, xx + pw * 0.24, H * 0.18, 38 + rand() * 34, rand, vCol, lCol)
                        }
                    }
                    if (layer.bounceColor) {
                        const bGrad = g.createLinearGradient(0, H * 0.62, 0, H)
                        bGrad.addColorStop(0, this.rgb(layer.bounceColor, 0))
                        bGrad.addColorStop(1, this.rgb(layer.bounceColor, layer.bounceAlpha || 0.12))
                        g.fillStyle = bGrad
                        g.fillRect(xx - pw * 0.88, H * 0.62, pw * 1.76 + sideW, H * 0.38)
                    }
                })
            }
        } else if (kind === "pipeManifold") {
            const headerY = [H * (0.20 + rand() * 0.05), H * (0.52 + rand() * 0.06)]
            const headerH = [16 + rand() * 8, 12 + rand() * 8]
            for (let r = 0; r < headerY.length; r++) {
                this.drawPipe3D(g, 0, headerY[r], period, headerH[r], true, layer.color, layer.rim)
            }
            const collars = Math.round(period / 240)
            for (let cIdx = 0; cIdx < collars; cIdx++) {
                if (cIdx % 4 === 2 && rand() < 0.55) continue
                const fx = (cIdx + 0.18 + rand() * 0.64) / collars * period
                const r = cIdx % 2
                const py = headerY[r]
                const ph = headerH[r]
                const connectMode = cIdx % 3 // 0 = bridge to lower manifold, 1 = full riser to floor, 2 = mounted pump tank + ceiling vent
                const hasValve = layer.valves && rand() < 0.6
                this.wrapped(fx, period, (xx) => {
                    if (connectMode === 0 && r === 0) {
                        const dropLen = headerY[1] - (py + ph) + 4
                        this.drawPipe3D(g, xx - 5, py + ph, dropLen, 10, false, layer.color, layer.rim)
                        this.drawBox3D(g, xx - 8, headerY[1] - 3, 16, headerH[1] + 6, 4, 2, this.mix(layer.color, [4, 7, 11], 0.25), layer.rim, 0.20, inkCol)
                    } else if (connectMode === 1) {
                        this.drawPipe3D(g, xx - 5, py + ph, H - (py + ph), 11, false, layer.color, layer.rim)
                        this.drawBox3D(g, xx - 16, H - 28, 32, 28, 6, 3, layer.color, layer.rim, 0.16, inkCol)
                        if (layer.glowColor) {
                            this.drawRecessedBay(g, xx - 3, py + ph + (H - py - ph) * 0.42, 6, 14, 1.5, layer.color, [6, 10, 14], layer.glowColor, (layer.glowAlpha || 0.12) * 1.5)
                        }
                    } else {
                        // Grounded surge tank cylinder fed smoothly from the overhead header
                        const tankW = 40
                        const tankTop = Math.min(H - 96, headerY[1] + 46)
                        this.drawPipe3D(g, xx - 5, py + ph, tankTop - (py + ph), 10, false, layer.color, layer.rim)
                        this.drawCylinder3D(g, xx - tankW * 0.5, tankTop, tankW, H - tankTop, layer.color, layer.rim, inkCol)
                        if (layer.glowColor) {
                            this.drawRecessedBay(g, xx - 5, tankTop + 18, 10, 26, 2, layer.color, [6, 10, 14], layer.glowColor, (layer.glowAlpha || 0.12) * 1.6)
                        }
                    }
                    // Bolted pipe flange collar
                    this.drawBox3D(g, xx - 7, py - 4, 14, ph + 8, 4, 2, this.mix(layer.color, [4, 7, 11], 0.25), layer.rim, 0.22, inkCol)
                    if (hasValve) {
                        g.fillStyle = darkerCol
                        g.fillRect(xx - 2, py - 14, 4, 10)
                        g.strokeStyle = "rgba(3, 5, 9, 0.45)"
                        g.lineWidth = 4
                        g.beginPath()
                        g.arc(xx + 1, py - 14, 11, 0, Math.PI * 2)
                        g.stroke()
                        g.strokeStyle = this.rgb(layer.rim || layer.color, 0.52)
                        g.lineWidth = 2.4
                        g.beginPath()
                        g.arc(xx, py - 14, 11, 0, Math.PI * 2)
                        g.stroke()
                    }
                })
            }
        } else if (kind === "factoryConveyors") {
            const rails = [H * 0.22, H * 0.56]
            const stanchions = Math.round(period / 560)
            for (let s = 0; s < stanchions; s++) {
                const sx = (s + 0.5) / stanchions * period
                this.wrapped(sx, period, (xx) => {
                    this.drawBox3D(g, xx - 8, 0, 16, H, 6, 0, layer.color, layer.rim, 0.14, inkCol)
                })
            }
            for (let rIdx = 0; rIdx < rails.length; rIdx++) {
                const ry = rails[rIdx]
                this.drawContactShadow(g, 0, ry + 18, period, 10, 0.26, true)
                this.drawTrussBeam(g, 0, ry, period, 18, col, false, 44)
                const carriers = Math.round(period / 360)
                for (let i = 0; i < carriers; i++) {
                    if ((i + rIdx) % 4 === 2 && rand() < 0.7) continue
                    const cx = (i + 0.18 + rand() * 0.64) / carriers * period
                    const cw = 44 + rand() * 48
                    const ch = 32 + rand() * 32
                    const loadType = (i + rIdx) % 3
                    const hasAmber = layer.amberLights && rand() < 0.65
                    this.wrapped(cx, period, (xx) => {
                        const crateCol = layer.crateColor || layer.color
                        // Trolley wheel carriage clamped onto overhead rail
                        this.drawBox3D(g, xx - 11, ry - 4, 22, 10, 4, 2, layer.color, layer.rim, 0.20, inkCol)
                        this.drawPipe3D(g, xx - 4, ry + 16, 36, 8, false, layer.color, layer.rim)
                        if (loadType === 0) {
                            this.drawBox3D(g, xx - cw * 0.5, ry + 52, cw, ch, 11, 5, crateCol, layer.rim, 0.22, inkCol)
                            this.drawRecessedBay(g, xx - cw * 0.34, ry + 61, cw * 0.68, ch * 0.42, 3, crateCol, [7, 10, 14], layer.rim, 0.08)
                        } else if (loadType === 1) {
                            // Suspended cylindrical pressure tank in sling
                            this.drawBox3D(g, xx - cw * 0.52, ry + 50, cw * 1.04, 6, 6, 0, layer.color, layer.rim, 0.18)
                            this.drawCylinder3D(g, xx - cw * 0.42, ry + 56, cw * 0.84, ch * 0.9, layer.color, layer.rim, inkCol)
                        } else {
                            // Empty forged gantry hook carrier
                            g.strokeStyle = darkerCol
                            g.lineWidth = 4
                            g.beginPath()
                            g.arc(xx, ry + 64, 11, -Math.PI * 0.2, Math.PI * 1.15)
                            g.stroke()
                        }
                        if (hasAmber) {
                            const lx = xx
                            const ly = ry - 8
                            g.fillStyle = darkerCol
                            g.fillRect(lx - 4, ly - 3, 8, 7)
                            const grd = g.createRadialGradient(lx, ly, 0, lx, ly, 16)
                            grd.addColorStop(0, "rgba(242, 162, 58, 0.38)")
                            grd.addColorStop(1, "rgba(242, 162, 58, 0)")
                            g.fillStyle = grd
                            g.beginPath()
                            g.arc(lx, ly, 16, 0, Math.PI * 2)
                            g.fill()
                            g.fillStyle = "rgba(255, 214, 132, 0.92)"
                            g.fillRect(lx - 2, ly - 2, 4, 3)
                        }
                    })
                }
            }
        } else if (kind === "physicsOptics") {
            // Bi-directional / symmetrical scientific architecture safe for vertical flips
            const bays = Math.round(period / 380)
            for (let i = 0; i < bays; i++) {
                const bx = (i + 0.2 + rand() * 0.6) / bays * period
                const bw = 46 + rand() * 38
                const sideW = 10
                const armH = H * (0.24 + rand() * 0.14)
                const useRing = layer.rings
                const useElev = layer.elevator
                const beamCol = i % 2 === 0 ? layer.beamA : layer.beamB
                this.wrapped(bx, period, (xx) => {
                    if (layer.gravitronStyle) {
                        // Gravitron bespoke architecture: hyperbolic quadrupole magnetic yokes & suspended prism monoliths
                        const yokeW = bw * 1.48
                        const archYTop = H * 0.18
                        const archYBot = H * 0.82
                        this.drawBox3D(g, xx - yokeW * 0.5, 0, yokeW * 0.24, archYTop, 8, 0, layer.color, beamCol, 0.18, inkCol)
                        this.drawBox3D(g, xx + yokeW * 0.26, 0, yokeW * 0.24, archYTop, 8, 0, layer.color, beamCol, 0.18, inkCol)
                        this.drawBox3D(g, xx - yokeW * 0.5, archYBot, yokeW * 0.24, H - archYBot, 8, 0, layer.color, beamCol, 0.18, inkCol)
                        this.drawBox3D(g, xx + yokeW * 0.26, archYBot, yokeW * 0.24, H - archYBot, 8, 0, layer.color, beamCol, 0.18, inkCol)
                        // Curved quadrupole field emitter arcs cupping central gravity lens
                        g.strokeStyle = col; g.lineWidth = 8
                        g.beginPath(); g.arc(xx, archYTop - 6, yokeW * 0.38, Math.PI * 0.12, Math.PI * 0.88); g.stroke()
                        g.beginPath(); g.arc(xx, archYBot + 6, yokeW * 0.38, Math.PI * 1.12, Math.PI * 1.88); g.stroke()
                        g.strokeStyle = this.rgb(beamCol, 0.36); g.lineWidth = 1.6
                        g.beginPath(); g.arc(xx, archYTop - 6, yokeW * 0.38, Math.PI * 0.18, Math.PI * 0.82); g.stroke()
                        g.beginPath(); g.arc(xx, archYBot + 6, yokeW * 0.38, Math.PI * 1.18, Math.PI * 1.82); g.stroke()

                        // Warped golden & sapphire gravitational flux curves arcing around center
                        const r = 48 + (i % 3) * 18
                        g.strokeStyle = this.rgb(layer.beamA || beamCol, 0.24); g.lineWidth = 2.0
                        g.beginPath()
                        g.moveTo(xx - yokeW * 0.34, archYTop + 18)
                        g.bezierCurveTo(xx - r * 1.35, H * 0.42, xx - r * 1.35, H * 0.58, xx - yokeW * 0.34, archYBot - 18)
                        g.stroke()
                        g.strokeStyle = this.rgb(layer.beamB || beamCol, 0.24); g.lineWidth = 2.0
                        g.beginPath()
                        g.moveTo(xx + yokeW * 0.34, archYTop + 18)
                        g.bezierCurveTo(xx + r * 1.35, H * 0.42, xx + r * 1.35, H * 0.58, xx + yokeW * 0.34, archYBot - 18)
                        g.stroke()

                        // Concentric counter-tilted gimbal gravity rings
                        g.strokeStyle = "rgba(3, 5, 10, 0.45)"; g.lineWidth = 8
                        g.beginPath(); g.arc(xx + 2, H * 0.5 + 2, r, 0, Math.PI * 2); g.stroke()
                        g.strokeStyle = col; g.lineWidth = 6
                        g.beginPath(); g.arc(xx, H * 0.5, r, 0, Math.PI * 2); g.stroke()
                        g.strokeStyle = this.rgb(layer.beamB || beamCol, 0.36); g.lineWidth = 1.8
                        g.beginPath(); g.ellipse(xx, H * 0.5, r * 0.94, r * 0.32, (i % 2 === 0 ? 0.36 : -0.36), 0, Math.PI * 2); g.stroke()
                        g.strokeStyle = this.rgb(layer.beamA || beamCol, 0.30); g.lineWidth = 1.5
                        g.beginPath(); g.ellipse(xx, H * 0.5, r * 0.72, r * 0.24, (i % 2 === 0 ? -0.42 : 0.42), 0, Math.PI * 2); g.stroke()

                        if (layer.monoliths && i % 2 === 1) {
                            // Floating obsidian gravity containment prism suspended inside central gimbal
                            this.paintRockFacet(
                                g,
                                [[xx, H * 0.5 - 22], [xx + 14, H * 0.5], [xx, H * 0.5 + 22], [xx - 14, H * 0.5]],
                                this.mix(layer.color, beamCol, 0.28), [232, 242, 255], [10, 12, 26], beamCol, 0.24, detail, i * 43 + 7, beamCol
                            )
                        }
                    } else {
                        // Interferometer mirrored top & bottom 3D laser emitter pylons + 45° mirrors
                        this.drawBox3D(g, xx - bw * 0.5, 0, bw, armH, sideW, 0, layer.color, beamCol, 0.18, inkCol)
                        this.drawBox3D(g, xx - bw * 0.5, H - armH, bw, armH, sideW, 0, layer.color, beamCol, 0.18, inkCol)
                        this.drawCylinder3D(g, xx - bw * 0.28, armH, bw * 0.56, 20, layer.color, beamCol, inkCol)
                        this.drawCylinder3D(g, xx - bw * 0.28, H - armH - 20, bw * 0.56, 20, layer.color, beamCol, inkCol)
                        if (useElev && i % 2 === 0) {
                            this.drawPipe3D(g, xx - 4, armH + 20, H - (armH + 20) * 2, 8, false, this.mix(layer.color, [4, 7, 12], 0.45), beamCol)
                            this.drawBox3D(g, xx - 28, H * 0.5 - 10, 56, 20, 8, 4, layer.color, beamCol, 0.24, inkCol)
                        }
                        g.strokeStyle = this.rgb(beamCol, 0.16)
                        g.lineWidth = 4.5
                        g.beginPath(); g.moveTo(xx, armH + 20); g.lineTo(xx, H - armH - 20); g.stroke()
                        g.strokeStyle = this.rgb(beamCol, 0.42)
                        g.lineWidth = 1.2
                        g.beginPath(); g.moveTo(xx, armH + 20); g.lineTo(xx, H - armH - 20); g.stroke()
                        if (layer.mirrors && i % 2 === 0) {
                            // Diagonal interferometer silvered 45° mirror strut & secondary reflected ray
                            const my = H * 0.38
                            this.drawPipe3D(g, xx + 36, 0, my, 5, false, layer.color, beamCol)
                            this.paintRockFacet(
                                g,
                                [[xx + 26, my - 12], [xx + 52, my + 12], [xx + 46, my + 17], [xx + 20, my - 7]],
                                layer.color, [236, 248, 255], [8, 12, 20], beamCol, 0.26, detail, i * 29 + 3, beamCol
                            )
                            g.strokeStyle = this.rgb(layer.beamB || beamCol, 0.30); g.lineWidth = 1.4
                            g.beginPath(); g.moveTo(xx, H * 0.5); g.lineTo(xx + 36, my + 2); g.lineTo(xx + 124, my + 2); g.stroke()
                        }
                        if (layer.prisms && i % 2 === 1) {
                            const pR = 18
                            this.paintRockFacet(
                                g,
                                [[xx, H * 0.5 - pR], [xx + pR, H * 0.5], [xx, H * 0.5 + pR], [xx - pR, H * 0.5]],
                                this.mix(layer.color, beamCol, 0.32), [232, 248, 255], this.mix(layer.color, [4, 7, 12], 0.4),
                                beamCol, 0.24, detail, i * 31 + 7, [238, 250, 255]
                            )
                            g.strokeStyle = this.rgb(beamCol, 0.24); g.lineWidth = 1.4
                            g.beginPath(); g.moveTo(xx - 48, H * 0.5); g.lineTo(xx + 48, H * 0.5); g.stroke()
                        }
                        if (useRing) {
                            const r = 44 + (i % 3) * 18
                            g.strokeStyle = "rgba(3, 5, 10, 0.45)"; g.lineWidth = 9
                            g.beginPath(); g.arc(xx + 2, H * 0.5 + 2, r, 0, Math.PI * 2); g.stroke()
                            g.strokeStyle = col; g.lineWidth = 6.5
                            g.beginPath(); g.arc(xx, H * 0.5, r, 0, Math.PI * 2); g.stroke()
                            g.strokeStyle = this.rgb(beamCol, 0.34); g.lineWidth = 1.6
                            g.beginPath(); g.arc(xx, H * 0.5, r - 8, 0, Math.PI * 2); g.stroke()
                        }
                    }
                })
            }
        } else if (kind === "reactorRings") {
            const centers = Math.max(2, Math.round(period / 900))
            for (let i = 0; i < centers; i++) {
                const cx = (i + 0.5) / centers * period
                const cy = H * 0.48
                const maxR = Math.min(H * 0.42, 340)
                this.wrapped(cx, period, (xx) => {
                    // Radial turbine struts with shadow + painted metallic catchlight stroke
                    const strutHi = this.rgb(this.mix(layer.color, [215, 232, 248], 0.24), 0.26)
                    for (let a = 0; a < 8; a++) {
                        const ang = (a / 8) * Math.PI * 2 + 0.2
                        const x1 = xx + Math.cos(ang) * maxR * 0.25
                        const y1 = cy + Math.sin(ang) * maxR * 0.25
                        const x2 = xx + Math.cos(ang) * maxR * 1.15
                        const y2 = cy + Math.sin(ang) * maxR * 1.15
                        this.brushStroke(g, x1 + 2, y1 + 3, x2 + 2, y2 + 3, 12, "rgba(3, 5, 9, 0.45)", 0, false)
                        this.brushStroke(g, x1, y1, x2, y2, 9, col, 0, false)
                        this.brushStroke(g, x1, y1 - 2, x2, y2 - 2, 2.2, strutHi, 0, true)
                    }
                    // Concentric beveled mechanical reactor rings with dry-brush metallic sheen arcs
                    for (const frac of [1.0, 0.72, 0.44]) {
                        const rad = maxR * frac
                        const lw = 14 * frac + 6
                        g.strokeStyle = "rgba(3, 5, 9, 0.50)"
                        g.lineWidth = lw + 3
                        g.beginPath()
                        g.arc(xx + 2, cy + 3, rad, 0, Math.PI * 2)
                        g.stroke()
                        g.strokeStyle = col
                        g.lineWidth = lw
                        g.beginPath()
                        g.arc(xx, cy, rad, 0, Math.PI * 2)
                        g.stroke()
                        g.strokeStyle = this.rgb(this.mix(layer.color, [4, 6, 10], 0.48), 0.34)
                        g.lineWidth = lw * 0.45
                        g.beginPath()
                        g.arc(xx, cy, rad, Math.PI * 0.12, Math.PI * 0.92)
                        g.stroke()
                        g.strokeStyle = "rgba(186, 218, 240, 0.16)"
                        g.lineWidth = 2.0
                        g.lineCap = "round"
                        g.beginPath()
                        g.arc(xx, cy, rad + lw * 0.40, -Math.PI * 0.85, -Math.PI * 0.15)
                        g.stroke()
                    }
                    // Glowing cyan & crimson-amber energy conduit arcs
                    g.strokeStyle = this.rgb(layer.conduitA, 0.30)
                    g.lineWidth = 2.6
                    g.beginPath()
                    g.arc(xx, cy, maxR * 0.72, -Math.PI * 0.4, Math.PI * 0.45)
                    g.stroke()
                    g.strokeStyle = this.rgb(layer.conduitB, 0.30)
                    g.lineWidth = 2.6
                    g.beginPath()
                    g.arc(xx, cy, maxR * 0.44, Math.PI * 0.55, Math.PI * 1.45)
                    g.stroke()
                    const cGrd = g.createRadialGradient(xx, cy, 4, xx, cy, maxR * 0.24)
                    cGrd.addColorStop(0, this.rgb(layer.conduitB, 0.18))
                    cGrd.addColorStop(1, this.rgb(layer.conduitB, 0))
                    g.fillStyle = cGrd
                    g.beginPath()
                    g.arc(xx, cy, maxR * 0.24, 0, Math.PI * 2)
                    g.fill()
                })
            }
        } else if (kind === "subwayTunnels") {
            const bays = Math.max(4, Math.round(period / 260))
            const bayW = period / bays
            const halfBay = bayW * 0.5
            const vaultHi = this.mix(layer.color, layer.lampCol || [200, 218, 232], 0.20)
            const vaultSh = this.mix(layer.color, [3, 5, 8], 0.44)
            for (let i = 0; i < bays; i++) {
                const bx = i * bayW
                const colW = 24 + (layer.platforms ? 10 : 0)
                const archTop = H * (layer.platforms ? 0.14 : 0.18)
                const archBot = H * (layer.platforms ? 0.84 : 0.80)
                this.wrapped(bx, period, (xx) => {
                    // Vaulted arch soffit with painterly curved masonry brushwork connecting bays seamlessly
                    g.fillStyle = darkerCol
                    g.beginPath()
                    g.moveTo(xx, 0)
                    g.lineTo(xx + bayW, 0)
                    g.lineTo(xx + bayW, archTop + 42)
                    g.quadraticCurveTo(xx + halfBay, archTop - 8, xx, archTop + 42)
                    g.closePath()
                    g.fill()
                    g.save()
                    g.beginPath()
                    g.moveTo(xx, 0)
                    g.lineTo(xx + bayW, 0)
                    g.lineTo(xx + bayW, archTop + 34)
                    g.quadraticCurveTo(xx + halfBay, archTop - 16, xx, archTop + 34)
                    g.closePath()
                    g.fillStyle = col
                    g.fill()
                    g.clip()
                    for (let v = 0; v < 7; v++) {
                        const vx = xx + (v + 0.35) / 7 * bayW
                        this.brushStroke(g, vx, 0, vx + ((v % 2) - 0.5) * 8, archTop + 34, 16, this.rgb(v % 2 === 0 ? vaultHi : vaultSh, 0.22), (v - 3) * 1.5, true)
                    }
                    g.restore()
                    g.strokeStyle = this.rgb(layer.lampCol || [180, 200, 218], 0.20)
                    g.lineWidth = 1.8
                    g.beginPath()
                    g.moveTo(xx + 4, archTop + 34)
                    g.quadraticCurveTo(xx + halfBay, archTop - 15, xx + bayW - 4, archTop + 34)
                    g.stroke()
                    // Recessed tiled tunnel back wall panel
                    this.drawRecessedBay(g, xx + 34, archTop + 56, Math.max(40, bayW - 68), archBot - archTop - 74, 6, layer.color, this.mix(layer.color, [12, 18, 26], 0.28))
                    // Lower tunnel bench with 3D top ledge
                    this.drawBox3D(g, xx, archBot, bayW, H - archBot, 0, 6, layer.color, layer.lampCol, 0.16, inkCol)
                    // 3D rib column in foreground of bay
                    this.drawBox3D(g, xx - colW * 0.5, 0, colW, H, 9, 0, layer.color, layer.lampCol, 0.16, inkCol)
                    // Crisp overhead tunnel luminaire housing + smooth optical light cone
                    const lx = xx + halfBay
                    const ly = archTop + 14
                    this.paintBoxWash(g, lx - 15, ly - 5, 30, 6, this.mix(layer.color, [4, 7, 11], 0.42), layer.color, [2, 4, 7], "horizontal", detail * 0.7, i * 19)
                    const cone = g.createLinearGradient(lx, ly, lx, ly + 158)
                    cone.addColorStop(0, this.rgb(layer.lampCol, 0.22))
                    cone.addColorStop(0.45, this.rgb(layer.lampCol, 0.09))
                    cone.addColorStop(1, this.rgb(layer.lampCol, 0))
                    g.fillStyle = cone
                    g.beginPath()
                    g.moveTo(lx - 12, ly + 2)
                    g.lineTo(lx + 12, ly + 2)
                    g.lineTo(lx + 60, ly + 158)
                    g.lineTo(lx - 60, ly + 158)
                    g.closePath()
                    g.fill()
                    const coreCone = g.createLinearGradient(lx, ly, lx, ly + 120)
                    coreCone.addColorStop(0, this.rgb(layer.lampCol, 0.14))
                    coreCone.addColorStop(1, this.rgb(layer.lampCol, 0))
                    g.fillStyle = coreCone
                    g.beginPath()
                    g.moveTo(lx - 6, ly + 2)
                    g.lineTo(lx + 6, ly + 2)
                    g.lineTo(lx + 26, ly + 120)
                    g.lineTo(lx - 26, ly + 120)
                    g.closePath()
                    g.fill()
                    g.fillStyle = this.rgb(layer.lampCol, 0.78)
                    g.fillRect(lx - 10, ly - 1, 20, 3)
                    this.drawCatenaryCable(g, xx, H * 0.24, xx + bayW, H * 0.24, 14, darkerCol, 1.8)
                })
            }
        } else if (kind === "skylineLayers") {
            const count = Math.round(period / 155)
            const baseY = H * (layer.base || 0.76)
            const bldgs = []
            for (let i = 0; i < count; i++) {
                if (count >= 8 && i % 5 === 3 && rand() < 0.45) continue
                const bx = (i + 0.12 + rand() * 0.76) / count * period
                const bw = 60 + rand() * 98
                const sideW = Math.round(10 + bw * 0.12)
                const bh = H * ((layer.minH || 0.2) + rand() * ((layer.maxH || 0.5) - (layer.minH || 0.2)))
                bldgs.push({
                    x: bx, w: bw, sideW, h: bh, topY: baseY - bh,
                    crownStyle: (i + Math.floor(rand() * 4)) % 4,
                    winStyle: (i + Math.floor(rand() * 3)) % 3,
                    hasSpire: layer.spires && rand() < 0.45,
                    hasWindows: layer.windows && rand() < 0.78,
                    seed: i,
                })
            }
            for (let i = 0; i < bldgs.length; i++) {
                const b = bldgs[i]
                this.wrapped(b.x, period, (xx) => {
                    this.drawBox3D(g, xx - b.w * 0.5, b.topY, b.w, H - b.topY, b.sideW, 4, layer.color, layer.rim, 0.18, inkCol)
                    if (b.crownStyle === 0) {
                        // Terraced Art-Deco setback tower crown
                        this.drawBox3D(g, xx - b.w * 0.34, b.topY - 18, b.w * 0.68, 18, Math.round(b.sideW * 0.7), 3, layer.color, layer.rim, 0.18, inkCol)
                    } else if (b.crownStyle === 1) {
                        // Painterly slanted solar / penthouse wedge roof
                        this.paintRockFacet(
                            g,
                            [[xx - b.w * 0.48, b.topY], [xx + b.w * 0.44, b.topY - 22], [xx + b.w * 0.48, b.topY]],
                            layer.color, this.mix(layer.color, layer.rim || [210, 224, 236], 0.24), this.mix(layer.color, [4, 7, 11], 0.42),
                            null, 0, detail * 0.85, i * 47 + 9, layer.rim || [200, 210, 220]
                        )
                    } else if (b.crownStyle === 2) {
                        // Flanking parapet buttresses & recessed louver screen
                        this.drawBox3D(g, xx - b.w * 0.48, b.topY - 14, 14, 14, 4, 2, layer.color, layer.rim, 0.16, inkCol)
                        this.drawBox3D(g, xx + b.w * 0.48 - 14, b.topY - 14, 14, 14, 4, 2, layer.color, layer.rim, 0.16, inkCol)
                    }
                    if (b.hasSpire) {
                        g.fillStyle = col
                        g.fillRect(xx - 2.5, b.topY - 62, 5, 62)
                        g.fillStyle = layer.beaconColor ? this.rgb(layer.beaconColor, 0.85) : "rgba(232, 162, 74, 0.78)"
                        g.fillRect(xx - 2, b.topY - 64, 4, 4)
                    }
                    if (b.hasWindows) {
                        const rows = Math.min(12, Math.floor(b.h / 26))
                        const cols = Math.max(2, Math.floor(b.w / 22))
                        const wWarm = layer.windowWarm ? this.rgb(layer.windowWarm, 0.28) : "rgba(240, 196, 118, 0.28)"
                        const wCool = layer.windowCool ? this.rgb(layer.windowCool, 0.24) : "rgba(136, 202, 232, 0.22)"
                        if (b.winStyle === 0) {
                            // Horizontal curtain-wall window bands
                            for (let r = 1; r < rows; r += 2) {
                                g.fillStyle = r % 4 === 1 ? wCool : wWarm
                                g.fillRect(xx - b.w * 0.38, b.topY + r * 24, b.w * 0.76, 6)
                            }
                        } else if (b.winStyle === 1) {
                            // Vertical slotted mullion bays
                            for (let cIdx = 0; cIdx < Math.min(3, cols); cIdx++) {
                                const vx = xx - b.w * 0.30 + (cIdx / Math.max(1, Math.min(3, cols) - 1)) * b.w * 0.56
                                g.fillStyle = cIdx % 2 === 0 ? wCool : wWarm
                                g.fillRect(vx - 2.5, b.topY + 22, 5, Math.max(12, b.h * 0.58))
                            }
                        } else {
                            for (let r = 1; r < rows; r++) {
                                for (let cIdx = 0; cIdx < cols; cIdx++) {
                                    if (((b.seed * 7 + r * 13 + cIdx * 5) % 11) > 2) continue
                                    const wx = xx - b.w * 0.36 + (cIdx / Math.max(1, cols - 1)) * b.w * 0.66
                                    const wy = b.topY + r * 24
                                    g.fillStyle = ((r + cIdx) % 3 === 0) ? wWarm : wCool
                                    g.fillRect(wx, wy, 7, 11)
                                }
                            }
                        }
                    }
                    // Draw structural skybridge ONLY when adjacent building genuinely connects on the right
                    if (layer.bridges && i % 3 === 1) {
                        const nxt = bldgs[(i + 1) % bldgs.length]
                        const nxtX = i + 1 < bldgs.length ? nxt.x : nxt.x + period
                        const gap = (nxtX - nxt.w * 0.5) - (b.x + b.w * 0.5)
                        const overlapTop = Math.max(b.topY, nxt.topY) + 28
                        const overlapBot = baseY - 30
                        if (gap > 16 && gap < 220 && overlapBot - overlapTop > 40) {
                            const by = overlapTop + (overlapBot - overlapTop) * 0.38
                            const startX = xx + b.w * 0.45
                            const bridgeW = gap + b.w * 0.12 + nxt.w * 0.08
                            this.drawBox3D(g, startX, by, bridgeW, 14, 0, 3, this.mix(layer.color, [4, 7, 11], 0.3), layer.rim, 0.20)
                            this.drawContactShadow(g, startX, by + 14, bridgeW, 10, 0.25, true)
                        }
                    }
                })
            }
        } else if (kind === "rooftopProps") {
            const baseY = H * (layer.base || 0.84)
            this.drawBox3D(g, 0, baseY, period, H - baseY, 0, 6, layer.color, layer.rim, 0.16)
            const props = Math.round(period / 240)
            const mastXs = []
            for (let i = 0; i < props; i++) {
                const px = (i + 0.18 + rand() * 0.64) / props * period
                const kindPick = (i + Math.floor(rand() * 2)) % 4
                const hasLight = layer.amberLights && rand() < 0.65
                if (kindPick === 2) mastXs.push(px)
                this.wrapped(px, period, (xx) => {
                    if (kindPick === 0) {
                        const tRGB = layer.tankColor || layer.color
                        g.fillStyle = darkerCol
                        g.fillRect(xx - 15, baseY - 46, 4, 46)
                        g.fillRect(xx + 11, baseY - 46, 4, 46)
                        this.drawCylinder3D(g, xx - 21, baseY - 82, 42, 36, tRGB, layer.rim, inkCol)
                        this.paintRockFacet(
                            g,
                            [[xx - 23, baseY - 82], [xx, baseY - 98], [xx + 23, baseY - 82]],
                            tRGB, this.mix(tRGB, layer.rim || [232, 240, 248], 0.25), this.mix(tRGB, [4, 7, 11], 0.44),
                            null, 0, detail, i * 29 + 3, layer.rim
                        )
                    } else if (kindPick === 1) {
                        this.drawBox3D(g, xx - 34, baseY - 38, 68, 38, 12, 4, layer.color, layer.rim, 0.18, inkCol)
                        this.drawRecessedBay(g, xx - 24, baseY - 31, 22, 24, 3, layer.color, [5, 8, 12])
                        // Exhaust elbow pipe connecting chiller into parapet roof
                        this.drawPipe3D(g, xx + 12, baseY - 48, 12, 7, false, layer.color, layer.rim)
                        if (layer.greenery) {
                            this.drawBox3D(g, xx + 42, baseY - 14, 36, 14, 6, 3, layer.color, layer.rim, 0.14, inkCol)
                            // Painterly layered foliage crown instead of raw flat circles
                            const gSh = this.rgb(this.mix(layer.greenery, [6, 14, 8], 0.42))
                            const gBase = this.rgb(layer.greenery)
                            const gHi = this.rgb(this.mix(layer.greenery, [224, 248, 198], 0.34), 0.78)
                            this.brushStroke(g, xx + 47, baseY - 16, xx + 75, baseY - 16, 14, gSh, -3, true)
                            this.brushStroke(g, xx + 49, baseY - 19, xx + 73, baseY - 19, 11, gBase, -4, true)
                            this.brushStroke(g, xx + 51, baseY - 22, xx + 66, baseY - 23, 5.5, gHi, -2.5, true)
                        }
                    } else if (kindPick === 2) {
                        // Tall rooftop utility mast (supports power lines cleanly)
                        this.drawBox3D(g, xx - 7, baseY - 14, 14, 14, 4, 2, layer.color, layer.rim, 0.16, inkCol)
                        this.brushStroke(g, xx, baseY - 14, xx, baseY - 122, 5.5, col, 0.3, false)
                        this.brushStroke(g, xx - 18, baseY - 102, xx + 18, baseY - 102, 3.0, col, 0, true)
                        this.brushStroke(g, xx - 12, baseY - 114, xx + 12, baseY - 114, 2.8, col, 0, true)
                        if (hasLight) {
                            g.fillStyle = "rgba(246, 162, 72, 0.88)"
                            g.fillRect(xx - 2, baseY - 125, 4, 4)
                        }
                    } else {
                        // Angled glass rooftop skylight monitor with painted reflections
                        this.drawBox3D(g, xx - 38, baseY - 16, 76, 16, 10, 3, layer.color, layer.rim, 0.16, inkCol)
                        const gRGB = layer.rim || [216, 198, 168]
                        this.paintRockFacet(
                            g,
                            [[xx - 32, baseY - 16], [xx + 14, baseY - 34], [xx + 32, baseY - 16]],
                            this.mix(layer.color, gRGB, 0.32), gRGB, layer.color, [238, 248, 255], 0.24, detail, i * 37 + 11, gRGB
                        )
                    }
                })
            }
            // Run catenary power cables strictly between consecutive real rooftop utility masts
            for (let m = 0; m < mastXs.length; m++) {
                const mx1 = mastXs[m]
                const mx2 = m + 1 < mastXs.length ? mastXs[m + 1] : mastXs[0] + period
                if (mx2 - mx1 > 120 && mx2 - mx1 < period * 0.55) {
                    this.wrapped(mx1, period, (xx) => {
                        this.drawCatenaryCable(g, xx, baseY - 102, xx + (mx2 - mx1), baseY - 102, 24, darkerCol, 1.7)
                    })
                }
            }
        } else if (kind === "warehouseRacks") {
            const bays = Math.round(period / 280)
            // Floor concrete plinth + top structural rafters anchoring all rack columns
            this.drawBox3D(g, 0, H * 0.94, period, H * 0.06, 0, 3, layer.color, layer.rim, 0.14)
            if (layer.rafters) {
                this.drawTrussBeam(g, 0, H * 0.12, period, 22, col, false, 48)
            }
            for (let i = 0; i < bays; i++) {
                const bx = (i + 0.15 + rand() * 0.7) / bays * period
                const bw = 120 + rand() * 70
                const topY = layer.rafters ? H * 0.12 : H * (0.18 + rand() * 0.10)
                const isDoor = layer.bayDoors && i % 2 === 1
                const pal = layer.cratePalette
                const cColA = pal ? pal[i % pal.length] : layer.color
                const cColB = pal ? pal[(i + 1) % pal.length] : layer.color
                this.wrapped(bx, period, (xx) => {
                    if (isDoor) {
                        this.drawRecessedBay(g, xx - bw * 0.5, H * 0.34, bw, H * 0.60, 8, layer.color, this.mix(layer.color, [3, 5, 8], 0.48), null, 0, layer.rim)
                        g.strokeStyle = col
                        g.lineWidth = 2
                        for (let ry = H * 0.38; ry < H * 0.90; ry += 22) {
                            g.beginPath()
                            g.moveTo(xx - bw * 0.44, ry)
                            g.lineTo(xx + bw * 0.44, ry)
                            g.stroke()
                        }
                    } else {
                        // Uprights reach cleanly from top rafter/frame down into floor plinth
                        this.drawBox3D(g, xx - bw * 0.5, topY, 9, H * 0.94 - topY, 4, 0, layer.color, layer.rim, 0.16)
                        this.drawBox3D(g, xx + bw * 0.5 - 9, topY, 9, H * 0.94 - topY, 4, 0, layer.color, layer.rim, 0.16)
                        for (let sIdx = 0, shelfY = topY + 54; shelfY < H * 0.88; sIdx++, shelfY += 78) {
                            const boxColA = pal ? pal[(i + sIdx) % pal.length] : cColA
                            const boxColB = pal ? pal[(i + sIdx + 2) % pal.length] : cColB
                            this.drawBox3D(g, xx - bw * 0.5, shelfY, bw, 7, 5, 0, layer.color, layer.rim, 0.18)
                            this.drawContactShadow(g, xx - bw * 0.48, shelfY + 7, bw * 0.96, 8, 0.25, true)
                            const cargoKind = (i + sIdx) % 4
                            if (cargoKind === 0) {
                                this.drawBox3D(g, xx - bw * 0.40, shelfY - 38, bw * 0.34, 38, 8, 3, boxColA, layer.rim, 0.14, inkCol)
                                this.drawBox3D(g, xx + bw * 0.04, shelfY - 46, bw * 0.36, 46, 9, 3, boxColB, layer.rim, 0.14, inkCol)
                            } else if (cargoKind === 1) {
                                // Cylindrical industrial fluid drums
                                this.drawCylinder3D(g, xx - bw * 0.36, shelfY - 36, 22, 36, boxColA, layer.rim, inkCol)
                                this.drawCylinder3D(g, xx - bw * 0.08, shelfY - 36, 22, 36, boxColA, layer.rim, inkCol)
                                this.drawBox3D(g, xx + bw * 0.16, shelfY - 26, bw * 0.24, 26, 7, 2, boxColB, layer.rim, 0.14, inkCol)
                            } else if (cargoKind === 2) {
                                // Single wide strapped bulk crate off-center (clean breathing room)
                                this.drawBox3D(g, xx - bw * 0.30, shelfY - 44, bw * 0.62, 44, 10, 4, boxColB, layer.rim, 0.16, inkCol)
                            }
                            // cargoKind === 3 leaves an empty shelf bay for realistic rhythm
                        }
                    }
                })
            }
        } else if (kind === "officeFacade") {
            const towers = Math.max(2, Math.round(period / 560))
            const intDark = this.rgb(this.mix(layer.color, [6, 10, 14], 0.55))
            for (let i = 0; i < towers; i++) {
                const tx = (i + 0.5) / towers * period
                const tw = (layer.sparse ? 200 : 275) + (i % 2 === 0 ? 34 : -18)
                const topY = H * (0.09 + (i % 2) * 0.08 + rand() * 0.06)
                this.wrapped(tx, period, (xx) => {
                    this.drawBox3D(g, xx - tw * 0.5, topY, tw, H - topY, 18, 6, layer.color, layer.windowTint, 0.16, inkCol)
                    if (i % 2 === 0) {
                        this.drawBox3D(g, xx - tw * 0.24, topY - 24, tw * 0.48, 24, 10, 4, layer.color, layer.windowTint, 0.16, inkCol)
                    }
                    const floors = 5
                    const floorH = (H - topY - 40) / floors
                    for (let f = 0; f < floors; f++) {
                        const fy = topY + 26 + f * floorH
                        const bayH = floorH * 0.62
                        this.drawRecessedBay(g, xx - tw * 0.42, fy, tw * 0.84, bayH, 5, layer.color, this.mix(layer.color, [4, 7, 10], 0.45), layer.windowTint, 0.09, layer.windowTint)
                        // Interior office furnishings behind glass (desks, monitors, shelving & linear pendants)
                        if ((i + f) % 2 === 0) {
                            const lx = xx - tw * 0.18 + (f % 3) * tw * 0.18
                            g.fillStyle = this.rgb(layer.lampTint, 0.30)
                            g.fillRect(lx - 12, fy + 6, 24, 3.5)
                            g.fillStyle = intDark
                            g.fillRect(lx - 20, fy + bayH * 0.64, 40, bayH * 0.34)
                            g.fillStyle = this.rgb(layer.windowTint, 0.36)
                            g.fillRect(lx - 9, fy + bayH * 0.42, 13, 9)
                        } else {
                            // Tall filing bookcase silhouette + muted ceiling fixture
                            const bx = xx + tw * (f % 2 === 0 ? 0.18 : -0.32)
                            g.fillStyle = intDark
                            g.fillRect(bx, fy + bayH * 0.30, 18, bayH * 0.68)
                        }
                        g.fillStyle = col
                        const mullions = i % 2 === 0 ? 3 : 2
                        for (let m = 0; m < mullions; m++) {
                            const mx = xx - tw * 0.22 + (m / Math.max(1, mullions - 1)) * tw * 0.44
                            g.fillRect(mx - 3, fy, 6, bayH)
                        }
                    }
                })
            }
        } else if (kind === "ancientSpires") {
            const spires = Math.round(period / 310)
            const spireHi = this.mix(layer.color, layer.rim || [220, 232, 238], 0.24)
            const spireSh = this.mix(layer.color, [4, 7, 11], 0.46)
            for (let i = 0; i < spires; i++) {
                if (spires >= 5 && i % 4 === 2 && rand() < 0.55) continue
                const sx = (i + 0.16 + rand() * 0.68) / spires * period
                const sw = 74 + rand() * 114
                const topY = layer.floating ? H * (0.10 + rand() * 0.24) : H * (0.04 + rand() * 0.18)
                const botY = layer.floating ? topY + H * (0.44 + rand() * 0.30) : H
                const taper = 0.55 + rand() * 0.24
                const hasBridge = layer.bridges && rand() < 0.52
                const hasBeacon = layer.beacons && rand() < 0.65
                const seedBase = Math.round(sx * 17 + i * 97)
                this.wrapped(sx, period, (xx) => {
                    const spirePts = [
                        [xx - sw * 0.5 * taper, topY],
                        [xx + sw * 0.42 * taper, topY + 18],
                        [xx + sw * 0.55, botY],
                        [xx - sw * 0.58, botY],
                    ]
                    this.paintRockFacet(g, spirePts, layer.color, spireHi, spireSh, layer.rim, 0.10, detail, seedBase, layer.rim)
                    // Shadow plane on right flank + weathered horizontal masonry joint courses
                    g.fillStyle = "rgba(3, 6, 10, 0.28)"
                    g.beginPath()
                    g.moveTo(xx + sw * 0.08 * taper, topY + 10)
                    g.lineTo(xx + sw * 0.42 * taper, topY + 18)
                    g.lineTo(xx + sw * 0.55, botY)
                    g.lineTo(xx + sw * 0.14, botY)
                    g.closePath()
                    g.fill()
                    for (let sy = topY + 46; sy < botY - 36; sy += 76) {
                        this.brushStroke(g, xx - sw * 0.36, sy, xx + sw * 0.34, sy + 1.2, 1.8, "rgba(3, 6, 10, 0.26)", 0.8, true)
                        this.paintEdgeHighlight(g, xx - sw * 0.32, sy + 2, xx + sw * 0.24, sy + 2.5, spireHi, 0.16, 1.1, seedBase + Math.round(sy))
                    }
                    if (layer.floating) {
                        // Intentional futuristic grav-stabilizer ring & emitter base so levitation looks engineered
                        const stabCol = layer.beaconColor || [72, 206, 216]
                        this.drawBox3D(g, xx - sw * 0.44, botY - 8, sw * 0.88, 8, 6, 0, layer.color, stabCol, 0.24, inkCol)
                        g.strokeStyle = this.rgb(stabCol, 0.34)
                        g.lineWidth = 2.2
                        g.beginPath()
                        g.ellipse(xx, botY + 8, sw * 0.42, 6, 0, 0, Math.PI * 2)
                        g.stroke()
                    }
                    if (layer.rim) {
                        this.paintEdgeHighlight(g, xx - sw * 0.5 * taper, topY, xx - sw * 0.58, botY, layer.rim, 0.26 * (0.6 + detail * 0.4), 1.8, seedBase + 19)
                    }
                    if (hasBridge) {
                        const by = topY + (botY - topY) * 0.38
                        this.drawCatenaryCable(g, xx + sw * 0.3, by, xx + 260, by + 18, 22, col, 3.2, this.rgb(layer.rim || [160, 190, 210], 0.20))
                    }
                    if (hasBeacon) {
                        const lx = xx
                        const ly = topY + 34
                        const bCol = layer.beaconColor || [232, 245, 228]
                        this.drawRecessedBay(g, lx - 5, ly - 7, 10, 14, 2, layer.color, [8, 12, 16], bCol, 0.36)
                        g.fillStyle = this.rgb(bCol, 0.88)
                        g.fillRect(lx - 2, ly - 3, 4, 6)
                    }
                    if (layer.vines) {
                        const vCol = layer.vineColor ? this.rgb(layer.vineColor) : darkerCol
                        const lCol = layer.leafColor ? this.rgb(layer.leafColor, 0.90) : this.rgb(layer.rim || [110, 150, 140], 0.24)
                        this.drawVine(g, xx - sw * 0.25, topY + 12, 55 + rand() * 50, rand, vCol, lCol)
                    }
                })
            }
            if (layer.mist) this.drawMistBand(g, period, H, H * 0.56, H * 0.96, layer.mist)
        } else if (kind === "pavilionVista") {
            const baseY = H * 0.78
            this.drawBox3D(g, 0, baseY, period, H - baseY, 0, 5, layer.color, layer.rim, 0.16, inkCol)
            const pavs = Math.max(2, Math.round(period / 980))
            const roofRGB = layer.roofColor || layer.color
            const roofHi = this.mix(roofRGB, [244, 250, 238], 0.24)
            const roofSh = this.mix(roofRGB, [6, 10, 12], 0.36)
            const roofCol = this.rgb(roofRGB)
            const roofEdgeRGB = layer.roofColor ? this.mix(layer.roofColor, [242, 248, 232], 0.32) : (layer.rim || [180, 210, 198])
            const roofEdge = this.rgb(roofEdgeRGB, 0.45)
            for (let i = 0; i < pavs; i++) {
                const px = (i + 0.5) / pavs * period
                this.wrapped(px, period, (xx) => {
                    this.drawBox3D(g, xx - 140, baseY - 18, 280, 18, 10, 4, layer.color, layer.rim, 0.22, inkCol)
                    this.drawBox3D(g, xx - 110, baseY - 34, 220, 16, 8, 3, layer.color, layer.rim, 0.24, inkCol)
                    for (const cxOff of [-82, -32, 32, 82]) {
                        this.drawCylinder3D(g, xx + cxOff - 7, baseY - 150, 14, 118, layer.color, layer.rim, inkCol)
                    }
                    // Tiered curved pavilion canopy roof + painterly glazed ceramic tile brushwork
                    this.paintBoxWash(g, xx - 114, baseY - 140, 228, 9, this.mix(layer.color, [4, 7, 11], 0.42), layer.color, [4, 6, 9], "horizontal", detail * 0.7, i * 31)
                    g.save()
                    g.beginPath()
                    g.moveTo(xx - 138, baseY - 148)
                    g.quadraticCurveTo(xx, baseY - 196, xx + 138, baseY - 148)
                    g.lineTo(xx + 114, baseY - 134)
                    g.lineTo(xx - 114, baseY - 134)
                    g.closePath()
                    g.fillStyle = roofCol
                    g.fill()
                    g.clip()
                    for (let tx = -126; tx <= 126; tx += 14) {
                        const archRise = (1 - (tx / 138) * (tx / 138)) * 32
                        const tone = tx < 0 ? roofHi : roofSh
                        this.brushStroke(g, xx + tx * 0.85, baseY - 160 - archRise * 0.6, xx + tx, baseY - 134, 5.5, this.rgb(tone, 0.26), 1.5, true)
                    }
                    g.restore()

                    g.save()
                    g.beginPath()
                    g.moveTo(xx - 72, baseY - 176)
                    g.quadraticCurveTo(xx, baseY - 216, xx + 72, baseY - 176)
                    g.closePath()
                    g.fillStyle = roofCol
                    g.fill()
                    g.clip()
                    for (let tx = -64; tx <= 64; tx += 13) {
                        const tone = tx < 0 ? roofHi : roofSh
                        this.brushStroke(g, xx + tx * 0.75, baseY - 198, xx + tx, baseY - 175, 4.5, this.rgb(tone, 0.26), 1.2, true)
                    }
                    g.restore()

                    g.strokeStyle = roofEdge
                    g.lineWidth = 2.1
                    g.lineCap = "round"
                    g.beginPath()
                    g.moveTo(xx - 138, baseY - 148)
                    g.quadraticCurveTo(xx, baseY - 196, xx + 138, baseY - 148)
                    g.stroke()
                    g.beginPath()
                    g.moveTo(xx - 72, baseY - 176)
                    g.quadraticCurveTo(xx, baseY - 216, xx + 72, baseY - 176)
                    g.stroke()
                    if (layer.lantern) {
                        const grd = g.createRadialGradient(xx, baseY - 96, 0, xx, baseY - 96, 32)
                        grd.addColorStop(0, this.rgb(layer.lantern, 0.24))
                        grd.addColorStop(1, this.rgb(layer.lantern, 0))
                        g.fillStyle = grd
                        g.beginPath()
                        g.arc(xx, baseY - 96, 32, 0, Math.PI * 2)
                        g.fill()
                        g.fillStyle = this.rgb(layer.lantern, 0.78)
                        g.fillRect(xx - 2.5, baseY - 101, 5, 10)
                    }
                })
            }
            if (layer.mist) this.drawMistBand(g, period, H, H * 0.66, H * 0.92, layer.mist)
        } else if (kind === "orbitalArrays") {
            if (layer.ringArc) {
                const cy = H * 1.15
                const rad = H * 0.92
                g.strokeStyle = this.rgb(layer.accent, 0.18)
                g.lineWidth = 3
                this.wrapped(period * 0.5, period, (xx) => {
                    g.beginPath()
                    g.arc(xx, cy, rad, Math.PI * 1.15, Math.PI * 1.85)
                    g.stroke()
                })
            }
            const nodes = Math.round(period / 460)
            for (let i = 0; i < nodes; i++) {
                const nx = (i + 0.2 + rand() * 0.6) / nodes * period
                const ny = layer.symmetrical ? (i % 2 === 0 ? H * 0.20 : H * 0.80) : H * (0.28 + rand() * 0.42)
                this.wrapped(nx, period, (xx) => {
                    if (layer.dishes) {
                        this.drawCylinder3D(g, xx - 5, ny, 10, H - ny, layer.color, layer.accent, inkCol)
                        const dHi = this.mix(layer.color, layer.accent || [180, 218, 246], 0.25)
                        const dSh = this.mix(layer.color, [4, 7, 12], 0.44)
                        g.save()
                        g.beginPath()
                        g.arc(xx, ny, 34, Math.PI * 0.85, Math.PI * 1.85)
                        g.closePath()
                        g.fillStyle = col
                        g.fill()
                        g.clip()
                        this.brushStroke(g, xx - 34, ny - 10, xx + 20, ny - 26, 16, this.rgb(dHi, 0.30), -6, true)
                        this.brushStroke(g, xx - 22, ny + 4, xx + 32, ny - 4, 14, this.rgb(dSh, 0.34), 4, true)
                        g.restore()
                        g.strokeStyle = this.rgb(layer.accent, 0.38)
                        g.lineWidth = 2.0
                        g.lineCap = "round"
                        g.beginPath()
                        g.arc(xx, ny, 34, Math.PI * 0.9, Math.PI * 1.8)
                        g.stroke()
                    } else {
                        g.strokeStyle = "rgba(3, 5, 10, 0.45)"
                        g.lineWidth = 9
                        g.beginPath()
                        g.arc(xx + 2, ny + 2, 48, 0, Math.PI * 2)
                        g.stroke()
                        g.strokeStyle = col
                        g.lineWidth = 7
                        g.beginPath()
                        g.arc(xx, ny, 48, 0, Math.PI * 2)
                        g.stroke()
                        g.strokeStyle = this.rgb(layer.accent, 0.28)
                        g.lineWidth = 1.5
                        g.beginPath()
                        g.arc(xx, ny, 56, 0.2, Math.PI * 1.3)
                        g.stroke()
                    }
                })
            }
        } else if (kind === "sewerVaults") {
            const arches = Math.max(4, Math.round(period / 280))
            const bayW = period / arches
            const halfBay = bayW * 0.5
            const wallHi = this.mix(layer.color, layer.rim || [164, 198, 174], 0.18)
            const wallSh = this.mix(layer.color, [3, 5, 7], 0.45)
            for (let i = 0; i < arches; i++) {
                const ax = i * bayW
                const aw = 180
                const ay = H * 0.22
                const bayKind = i % 3
                this.wrapped(ax, period, (xx) => {
                    g.fillStyle = darkerCol
                    g.beginPath()
                    g.moveTo(xx, 0)
                    g.lineTo(xx + bayW, 0)
                    g.lineTo(xx + bayW, ay + 56)
                    g.quadraticCurveTo(xx + halfBay, ay - 18, xx, ay + 56)
                    g.closePath()
                    g.fill()
                    g.save()
                    g.beginPath()
                    g.moveTo(xx, 0)
                    g.lineTo(xx + bayW, 0)
                    g.lineTo(xx + bayW, ay + 48)
                    g.quadraticCurveTo(xx + halfBay, ay - 26, xx, ay + 48)
                    g.closePath()
                    g.fillStyle = col
                    g.fill()
                    g.clip()
                    // Painterly damp stone voussoir arch brush strokes & slime seepage streaks
                    const dr = this.detRand(Math.round(xx * 7 + i * 29))
                    for (let v = 0; v < 8; v++) {
                        const vx = xx + (v + 0.3) / 8 * bayW
                        const tone = v % 2 === 0 ? wallHi : wallSh
                        this.brushStroke(g, vx, 0, vx + (dr() - 0.5) * 8, ay + 46, 14 + dr() * 14, this.rgb(tone, 0.22), (dr() - 0.5) * 6, true)
                    }
                    g.restore()
                    // Hand-brushed arch soffit rim catchlight
                    g.strokeStyle = this.rgb(layer.rim || [140, 178, 154], 0.22)
                    g.lineWidth = 2.0
                    g.beginPath()
                    g.moveTo(xx + 4, ay + 48)
                    g.quadraticCurveTo(xx + halfBay, ay - 24, xx + bayW - 4, ay + 48)
                    g.stroke()

                    const cx = xx + halfBay
                    if (bayKind === 0) {
                        // Circular outflow culvert + painted stone surround
                        const cy = H * 0.68
                        const cr = aw * 0.28
                        g.fillStyle = this.rgb(this.mix(layer.color, [2, 4, 5], 0.62))
                        g.beginPath()
                        g.arc(cx, cy, cr, 0, Math.PI * 2)
                        g.fill()
                        g.strokeStyle = col
                        g.lineWidth = 7
                        g.beginPath()
                        g.arc(cx, cy, cr + 3, 0, Math.PI * 2)
                        g.stroke()
                        g.strokeStyle = this.rgb(layer.rim, 0.26)
                        g.lineWidth = 1.8
                        g.beginPath()
                        g.arc(cx, cy, cr + 1, Math.PI * 0.1, Math.PI * 0.9)
                        g.stroke()
                    } else if (bayKind === 1) {
                        // Recessed maintenance alcove with iron inspection ladder
                        this.drawRecessedBay(g, cx - 34, H * 0.44, 68, H * 0.56, 6, layer.color, this.mix(layer.color, [3, 5, 7], 0.55), null, 0, layer.rim)
                        g.fillStyle = darkerCol
                        g.fillRect(cx - 12, H * 0.48, 3, H * 0.52)
                        g.fillRect(cx + 9, H * 0.48, 3, H * 0.52)
                        for (let ry = H * 0.52; ry < H * 0.95; ry += 22) g.fillRect(cx - 12, ry, 24, 2.5)
                    } else {
                        // Wall-mounted drainage manifold elbow feeding downward into floor sluice
                        this.drawPipe3D(g, cx - 80, H * 0.54, 80, 12, true, layer.color, layer.rim)
                        this.drawPipe3D(g, cx - 6, H * 0.54, H * 0.46, 12, false, layer.color, layer.rim)
                        this.drawBox3D(g, cx - 12, H * 0.51, 24, 20, 5, 2, layer.color, layer.rim, 0.18, inkCol)
                    }
                    this.drawBox3D(g, xx - 18, 0, 36, H, 10, 0, layer.color, layer.rim, 0.16, inkCol)
                    if (layer.catwalks) {
                        this.drawBox3D(g, xx, H * 0.64, bayW, 8, 0, 2, layer.color, layer.rim, 0.18, inkCol)
                        this.drawContactShadow(g, xx, H * 0.64 + 8, bayW, 10, 0.30, true)
                        this.brushStroke(g, xx + 10, H * 0.64 - 26, xx + bayW - 10, H * 0.64 - 26, 2.2, col, 0, true)
                        this.paintEdgeHighlight(g, xx + 10, H * 0.64 - 27, xx + bayW - 10, H * 0.64 - 27, layer.rim || [160, 185, 195], 0.24, 1.1, i * 19 + 3)
                        for (let px = xx + 14; px <= xx + bayW - 14; px += Math.max(34, (bayW - 28) / 4)) {
                            this.brushStroke(g, px, H * 0.64 - 26, px, H * 0.64, 2.0, col, 0, true)
                        }
                    }
                    if (layer.slimeGlow) {
                        const grd = g.createLinearGradient(0, H * 0.65, 0, H)
                        grd.addColorStop(0, this.rgb(layer.slimeGlow, 0))
                        grd.addColorStop(1, this.rgb(layer.slimeGlow, 0.13))
                        g.fillStyle = grd
                        g.fillRect(xx, H * 0.65, bayW, H * 0.35)
                        this.brushStroke(g, xx + 12, H * 0.84, xx + bayW - 18, H * 0.86, 12, this.rgb(layer.slimeGlow, 0.11), 3, true)
                    }
                })
            }
        } else if (kind === "testBays") {
            const bays = Math.round(period / 340)
            for (let i = 0; i < bays; i++) {
                const bx = (i + 0.5) / bays * period
                const bw = 210
                const bh = H * 0.42
                const by = H * 0.26
                const isOrange = i % 2 === 1
                const accent = isOrange ? layer.amber : layer.cyan
                this.wrapped(bx, period, (xx) => {
                    this.drawBox3D(g, xx - bw * 0.34, 0, 10, by, 4, 0, layer.color, accent, 0.14)
                    this.drawBox3D(g, xx + bw * 0.34 - 10, 0, 10, by, 4, 0, layer.color, accent, 0.14)
                    this.drawBox3D(g, xx - bw * 0.5, by, bw, bh, 14, 5, layer.color, accent, 0.18, inkCol)
                    // Cleanroom acoustic tile panel joint & bay stencil chevron markers
                    g.strokeStyle = "rgba(3, 6, 10, 0.22)"; g.lineWidth = 1.2
                    g.beginPath(); g.moveTo(xx - bw * 0.46, by + bh * 0.56); g.lineTo(xx + bw * 0.46, by + bh * 0.56); g.stroke()
                    g.fillStyle = this.rgb(accent, 0.56)
                    for (let k = 0; k < 3; k++) {
                        g.fillRect(xx - bw * 0.36 + k * 9, by + 10, 5, 3)
                    }
                    this.drawRecessedBay(g, xx - bw * 0.36, by + 22, bw * 0.72, bh * 0.38, 5, layer.color, layer.cavityColor || [6, 10, 14], accent, 0.16, accent)
                    if (layer.rings) {
                        g.strokeStyle = "rgba(3, 5, 9, 0.45)"; g.lineWidth = 5
                        g.beginPath(); g.ellipse(xx + 1, by + bh * 0.78 + 2, 30, 14, 0, 0, Math.PI * 2); g.stroke()
                        g.strokeStyle = this.rgb(accent, 0.36); g.lineWidth = 2.6
                        g.beginPath(); g.ellipse(xx, by + bh * 0.78, 30, 14, 0, 0, Math.PI * 2); g.stroke()
                        g.fillStyle = this.rgb(accent, 0.14)
                        g.beginPath(); g.ellipse(xx, by + bh * 0.78, 24, 10, 0, 0, Math.PI * 2); g.fill()
                    }
                })
            }
        } else if (kind === "clarifierVats") {
            const vats = Math.round(period / 360)
            // Overhead crossover feed pipe tying settling vats together into one continuous system
            this.drawPipe3D(g, 0, H * 0.44, period, 10, true, layer.color, layer.rim)
            for (let i = 0; i < vats; i++) {
                const vx = (i + 0.5) / vats * period
                const isWideBasin = i % 2 === 1
                const vw = isWideBasin ? 236 + rand() * 44 : 152 + rand() * 48
                const vh = isWideBasin ? H * (0.28 + rand() * 0.08) : H * (0.38 + rand() * 0.12)
                const vy = H - vh
                this.wrapped(vx, period, (xx) => {
                    this.drawPipe3D(g, xx - 5, H * 0.44 + 10, Math.max(8, vy - (H * 0.44 + 10)), 10, false, layer.color, layer.rim)
                    this.drawCylinder3D(g, xx - vw * 0.5, vy, vw, vh, layer.color, layer.rim, inkCol)
                    this.drawBox3D(g, xx - vw * 0.52, vy - 8, vw * 1.04, 12, 6, 3, layer.color, layer.rim, 0.22, inkCol)
                    g.fillStyle = this.rgb(layer.vatGlow, 0.18)
                    g.fillRect(xx - vw * 0.46, vy + 6, vw * 0.92, 10)
                    if (layer.paddles) {
                        this.drawCylinder3D(g, xx - 6, vy - 58, 12, 54, layer.color, layer.rim, inkCol)
                        this.drawBox3D(g, xx - vw * 0.42, vy - 40, vw * 0.84, 7, 4, 2, layer.color, layer.rim, 0.18)
                        for (const pOff of [-vw * 0.26, vw * 0.26]) {
                            g.fillStyle = darkerCol
                            g.fillRect(xx + pOff - 3, vy - 33, 6, 26)
                        }
                    }
                })
            }
        } else if (kind === "substructureGears") {
            const gears = Math.round(period / 360)
            const gearHi = this.rgb(this.mix(layer.color, layer.rim || [170, 180, 195], 0.22), 0.32)
            const gearSh = this.rgb(this.mix(layer.color, [4, 5, 8], 0.45), 0.36)
            for (let i = 0; i < gears; i++) {
                const gx = (i + 0.22 + rand() * 0.56) / gears * period
                const gy = H * (0.30 + rand() * 0.36)
                const gr = 56 + rand() * 64
                const teeth = 10 + Math.floor(rand() * 6)
                const drawGear = (cx, cy, radius, numTeeth) => {
                    g.fillStyle = "rgba(3, 5, 8, 0.48)"
                    g.beginPath()
                    g.arc(cx + 5, cy + 5, radius + 2, 0, Math.PI * 2)
                    g.fill()
                    g.save()
                    g.beginPath()
                    g.arc(cx, cy, radius, 0, Math.PI * 2)
                    g.fillStyle = col
                    g.fill()
                    g.clip()
                    // Brushed metallic gouache radial sheen + oil wear ring
                    this.brushStroke(g, cx - radius * 0.9, cy - radius * 0.5, cx + radius * 0.3, cy - radius * 0.7, radius * 0.48, gearHi, -8, true)
                    this.brushStroke(g, cx - radius * 0.2, cy + radius * 0.45, cx + radius * 0.9, cy + radius * 0.65, radius * 0.52, gearSh, 8, true)
                    g.restore()
                    for (let t = 0; t < numTeeth; t++) {
                        const ang = (t / numTeeth) * Math.PI * 2
                        g.save()
                        g.translate(cx + Math.cos(ang) * (radius + 6), cy + Math.sin(ang) * (radius + 6))
                        g.rotate(ang)
                        g.fillStyle = col
                        g.fillRect(-7, -6, 14, 12)
                        g.fillStyle = this.rgb(layer.rim || [140, 150, 162], 0.22)
                        g.fillRect(-7, -6, 14, 2)
                        g.restore()
                    }
                    g.strokeStyle = this.rgb(layer.rim || [140, 150, 162], 0.28)
                    g.lineWidth = 2.2
                    g.beginPath()
                    g.arc(cx, cy, radius - 4, -Math.PI * 0.85, -Math.PI * 0.15)
                    g.stroke()
                    g.fillStyle = darkerCol
                    g.beginPath()
                    g.arc(cx, cy, radius * 0.42, 0, Math.PI * 2)
                    g.fill()
                }
                this.wrapped(gx, period, (xx) => {
                    // Structural vertical axle housing + truss cradle anchoring gear from 0..H
                    this.drawPipe3D(g, xx - 5, 0, H, 10, false, layer.color, layer.rim)
                    if (layer.struts) {
                        this.drawTrussBeam(g, xx - gr * 0.72, 0, 24, H, col, true, 40)
                    }
                    drawGear(xx, gy, gr, teeth)
                    // Meshing smaller idler gear mounted directly at rim contact distance
                    const idlerR = gr * 0.46
                    const idlerX = xx + gr + idlerR - 2
                    const idlerY = gy + gr * 0.34
                    this.drawPipe3D(g, idlerX - 3, idlerY, H - idlerY, 6, false, layer.color, layer.rim)
                    drawGear(idlerX, idlerY, idlerR, Math.max(7, Math.round(teeth * 0.5)))
                    this.drawBox3D(g, xx - 11, gy - 11, 22, 22, 4, 2, this.mix(layer.color, [4, 5, 8], 0.3), layer.rim, 0.22, inkCol)
                    if (layer.crimson && i % 2 === 0) {
                        g.fillStyle = this.rgb(layer.crimson, 0.44)
                        g.fillRect(xx - 4, gy - 4, 8, 8)
                    }
                })
            }
        } else if (kind === "corridorPerspective") {
            const ribs = Math.round(period / 220)
            g.fillStyle = layer.bandColor || "rgba(5, 9, 14, 0.36)"
            g.fillRect(0, 0, period, H * 0.18)
            g.fillRect(0, H * 0.82, period, H * 0.18)
            g.strokeStyle = this.rgb(layer.rim, 0.18)
            g.lineWidth = 1.5
            g.beginPath()
            g.moveTo(0, H * 0.18); g.lineTo(period, H * 0.18)
            g.moveTo(0, H * 0.82); g.lineTo(period, H * 0.82)
            g.stroke()
            for (let i = 0; i < ribs; i++) {
                const rx = (i + 0.5) / ribs * period
                const rw = 34 + (i % 2) * 14
                const bayKind = i % 3
                this.wrapped(rx, period, (xx) => {
                    this.drawBox3D(g, xx - rw * 0.5, 0, rw, H, 12, 0, layer.color, layer.rim, 0.18, inkCol)
                    // Stepped chamfer haunch brackets + directional corridor wall sconce light
                    this.drawBox3D(g, xx - rw * 0.72, H * 0.16, rw * 1.44, 14, 6, 3, layer.color, layer.rim, 0.16)
                    if (layer.hatches && i % 2 === 0) {
                        g.fillStyle = this.rgb(layer.glow, 0.55)
                        g.fillRect(xx - 4, H * 0.36, 8, 3)
                    }
                    if (bayKind === 0) {
                        this.drawRecessedBay(g, xx + 75, H * 0.34, 70, H * 0.42, 6, layer.color, layer.cavityColor || [5, 9, 14], layer.glow, 0.14, layer.glow)
                    } else if (bayKind === 1) {
                        this.drawRecessedBay(g, xx + 58, H * 0.28, 104, H * 0.16, 4, layer.color, layer.cavityColor || [5, 9, 14], layer.glow, 0.12, layer.rim)
                    }
                })
            }
        } else if (kind === "furnaceDucts") {
            const ducts = Math.round(period / 310)
            // Horizontal hot-gas manifold connecting vertical smelter stacks
            this.drawPipe3D(g, 0, H * 0.34, period, 18, true, layer.color, layer.rim)
            for (let i = 0; i < ducts; i++) {
                const dx = (i + 0.2 + rand() * 0.6) / ducts * period
                const dw = 68 + rand() * 54
                const hasGrate = i % 2 === 0
                this.wrapped(dx, period, (xx) => {
                    this.drawCylinder3D(g, xx - dw * 0.5, 0, dw, H, layer.color, layer.rim, inkCol)
                    for (let ry = H * 0.12; ry < H * 0.90; ry += 68) {
                        this.drawBox3D(g, xx - dw * 0.58, ry, dw * 1.16, 8, 5, 2, this.mix(layer.color, [4, 5, 8], 0.35), layer.rim, 0.16, inkCol)
                        this.drawContactShadow(g, xx - dw * 0.56, ry + 8, dw * 1.12, 8, 0.24, true)
                    }
                    if (hasGrate) {
                        const gy = H * 0.76
                        const grd = g.createRadialGradient(xx, gy, 4, xx, gy, 62)
                        grd.addColorStop(0, this.rgb(layer.heat, 0.22))
                        grd.addColorStop(1, this.rgb(layer.heat, 0))
                        g.fillStyle = grd
                        g.beginPath()
                        g.arc(xx, gy, 62, 0, Math.PI * 2)
                        g.fill()
                        this.drawRecessedBay(g, xx - 26, gy - 18, 52, 36, 4, layer.color, [12, 6, 4], layer.heat, 0.22, layer.heat)
                        g.fillStyle = this.rgb(layer.heat, 0.52)
                        for (let s = -2; s <= 2; s++) {
                            g.fillRect(xx + s * 9 - 2, gy - 13, 3.5, 26)
                        }
                    }
                    if (layer.hoods && i % 2 === 1) {
                        this.paintRockFacet(
                            g,
                            [[xx - dw * 0.95, H * 0.26], [xx + dw * 0.95, H * 0.26], [xx + dw * 0.55, H * 0.14], [xx - dw * 0.55, H * 0.14]],
                            layer.color, this.mix(layer.color, layer.rim || [210, 185, 160], 0.22), this.mix(layer.color, [4, 5, 8], 0.45),
                            null, 0, detail, i * 53 + 17, layer.rim
                        )
                        this.drawContactShadow(g, xx - dw * 0.92, H * 0.26, dw * 1.84, 14, 0.32, true)
                        this.paintEdgeHighlight(g, xx - dw * 0.55, H * 0.14, xx + dw * 0.55, H * 0.14, layer.rim || [200, 175, 150], 0.26, 1.5, i * 19 + 3)
                    }
                })
            }
        } else if (kind === "megastructureTrusses") {
            this.drawContactShadow(g, 0, H * 0.24 + 26, period, 12, 0.28, true)
            this.drawTrussBeam(g, 0, H * 0.24, period, 26, col, false, 48)
            this.drawContactShadow(g, 0, H * 0.74 + 28, period, 12, 0.28, true)
            this.drawTrussBeam(g, 0, H * 0.74, period, 28, col, false, 52)
            const cols = Math.round(period / 380)
            for (let i = 0; i < cols; i++) {
                const cx = (i + 0.18 + rand() * 0.64) / cols * period
                const cw = 36 + rand() * 28
                this.wrapped(cx, period, (xx) => {
                    this.drawTrussBeam(g, xx - cw * 0.5, 0, cw, H, col, true, 46)
                    if (layer.towers) {
                        this.drawBox3D(g, xx + 70, H * 0.14, 62, H * 0.86, 12, 5, layer.color, layer.accent, 0.18, inkCol)
                    }
                    if (layer.cranes) {
                        // Cantilevered lattice tower-crane jib arm + stay cable + hoist hook block
                        this.drawTrussBeam(g, xx - cw * 0.5, H * 0.12, 200, 14, col, false, 26)
                        this.drawBox3D(g, xx - 42, H * 0.11, 28, 16, 5, 2, layer.color, layer.accent, 0.18, inkCol)
                        this.drawPipe3D(g, xx + 128, H * 0.13, 46, 3.5, false, layer.color, layer.accent)
                        this.drawBox3D(g, xx + 120, H * 0.13 + 46, 20, 16, 4, 2, layer.color, layer.accent, 0.20, inkCol)
                        this.drawCatenaryCable(g, xx, H * 0.26, xx + 160, H * 0.26, 44, col, 2.4, this.rgb(layer.accent || [140, 180, 215], 0.18))
                    }
                    if (layer.cables) {
                        this.drawCatenaryCable(g, xx - 16, H * 0.25, xx + 220, H * 0.74, 34, darkerCol, 2.8, this.rgb(layer.accent || [228, 192, 116], 0.26))
                    }
                    if (layer.accent) {
                        g.fillStyle = this.rgb(layer.accent, 0.34)
                        g.fillRect(xx - 3, H * 0.25, 6, 4)
                    }
                })
            }
        } else if (kind === "borderFrame") {
            // Sparse framing architectural piers & bottom plinth (NO continuous horizontal top ceiling strip)
            const topH = H * (layer.topFrac || 0.04)
            const botH = H * (layer.botFrac || 0.055)
            const rimCol = layer.rim || [130, 156, 182]
            const isOpenSky = (layer.topFrac || 0.04) <= 0.036
            if (!isOpenSky) {
                this.drawBox3D(g, 0, H - botH, period, botH, 0, 3, layer.color, rimCol, 0.12)
            }
            const pillars = Math.max(2, Math.round((layer.pillars || 3) * (period / 2000)))
            for (let i = 0; i < pillars; i++) {
                const px = (i + 0.25 + rand() * 0.5) / pillars * period
                const pw = (isOpenSky ? 12 : 16) + rand() * 10
                this.wrapped(px, period, (xx) => {
                    this.drawBox3D(g, xx - pw * 0.5, 0, pw, H, 6, 0, layer.color, rimCol, 0.10)
                    g.fillStyle = col
                    if (!isOpenSky) {
                        g.fillRect(xx - pw * 1.35, 0, pw * 2.7, topH + H * 0.025)
                        g.fillRect(xx - pw * 1.4, H - botH - H * 0.03, pw * 2.8, botH + H * 0.03)
                    }
                    if (layer.girders && !isOpenSky) {
                        g.fillRect(xx - pw * 1.9, topH + H * 0.02, pw * 3.8, 5)
                    }
                    if (layer.vines) {
                        const vCol = layer.vineColor ? this.rgb(layer.vineColor) : col
                        const lCol = layer.leafColor ? this.rgb(layer.leafColor, 0.90) : col
                        this.drawVine(g, xx + pw * 0.85, isOpenSky ? 14 : topH, 42 + rand() * 38, rand, vCol, lCol)
                    }
                })
            }
        } else if (kind === "forestRidge" || kind === "pineLine") {
            const ridge = this.ridgeY(rand, period, H * layer.base, H * layer.amp, 4)
            if (layer.emberGlow) {
                const pockets = 3 + Math.floor(rand() * 3)
                for (let i = 0; i < pockets; i++) {
                    const gx = rand() * period
                    const r = H * (0.10 + rand() * 0.08)
                    this.wrapped(gx, period, (xx) => {
                        const gy = ridge(xx) - H * 0.03
                        const grd = g.createRadialGradient(xx, gy, 0, xx, gy, r)
                        grd.addColorStop(0, `rgba(218, 92, 30, ${layer.emberGlow})`)
                        grd.addColorStop(1, "rgba(218, 92, 30, 0)")
                        g.fillStyle = grd
                        g.fillRect(xx - r, gy - r, r * 2, r * 2)
                    })
                }
            }
            const hillHi = this.mix(layer.color, layer.leafHighlight || [130, 185, 118], 0.26)
            const hillSh = this.mix(layer.color, [5, 8, 10], 0.38)
            g.save()
            g.beginPath()
            g.moveTo(0, H)
            for (let x = 0; x <= period; x += 8) g.lineTo(x, ridge(x))
            g.lineTo(period, H)
            g.closePath()
            g.fillStyle = col
            g.fill()
            g.clip()
            // Layered slope contour brushwork so hills read as painted rolling terrain
            const ridgeBands = Math.round(period / 90)
            for (let b = 0; b < ridgeBands; b++) {
                const rx = (b + 0.2 + rand() * 0.6) / ridgeBands * period
                const ryTop = ridge(rx)
                const sweepLen = 110 + rand() * 140
                const sy = ryTop + 14 + rand() * 22
                this.wrapped(rx, period, (xx) => {
                    this.brushStroke(g, xx - sweepLen * 0.45, sy, xx + sweepLen * 0.45, ridge(xx + sweepLen * 0.35) + 26, 22 + rand() * 18, this.rgb(hillHi, 0.24 * (0.6 + detail * 0.4)), -6, true)
                    this.brushStroke(g, xx - sweepLen * 0.35, sy + 64, xx + sweepLen * 0.55, sy + 88, 32 + rand() * 24, this.rgb(hillSh, 0.26), 8, true)
                })
            }
            g.restore()

            const count = Math.round((layer.treeCount || 48) * (period / 1800))
            const hiColStr = layer.leafHighlight ? this.rgb(layer.leafHighlight, 0.72) : null
            const altTreeStr = layer.leafHighlight ? this.rgb(this.mix(layer.color, layer.leafHighlight, 0.35)) : col
            const shadeTreeStr = this.rgb(this.mix(layer.color, [6, 10, 8], 0.25))
            for (let i = 0; i < count; i++) {
                const tx = (i + rand() * 0.85) / count * period
                const th = H * (0.065 + rand() * 0.095) * (layer.treeScale || 1)
                const tw = th * (0.34 + rand() * 0.14)
                const snagFlag = Boolean(layer.snags)
                const seedSnap = rand()
                const tCol = i % 3 === 0 ? altTreeStr : (i % 3 === 1 ? shadeTreeStr : col)
                this.wrapped(tx, period, (xx) => {
                    const ty = ridge(xx) + 3
                    let localSeed = seedSnap
                    this.drawPineTree(g, xx, ty, th, tw, tCol, () => {
                        localSeed = (localSeed * 9301 + 49297) % 233280
                        return localSeed / 233280
                    }, snagFlag, hiColStr)
                })
            }
            if (layer.mist) {
                this.drawMistBand(g, period, H, H * (layer.base - 0.14), H * (layer.base + 0.12), layer.mist)
            }
        } else if (kind === "cavernArch") {
            const topRidge = this.ridgeY(rand, period, H * 0.16, H * 0.07, 4)
            const botRidge = this.ridgeY(rand, period, H * 0.74, H * 0.09, 4)
            const stoneHi = this.mix(layer.color, layer.rim || [164, 142, 126], 0.24)
            const stoneSh = this.mix(layer.color, [8, 10, 14], 0.48)
            g.fillStyle = col
            g.fillRect(0, 0, period, H)
            // Soft painted distant cavern stone wall strata washes
            for (let x = 0; x < period; x += 140) {
                const dr = this.detRand(Math.round(x * 11))
                this.brushStroke(g, x, H * 0.24, x + 130, H * 0.34 + dr() * 80, 42, this.rgb(dr() < 0.5 ? stoneHi : stoneSh, 0.14), (dr() - 0.5) * 18, true)
            }
            const arches = Math.max(3, Math.round(period / 560))
            const archTopRGB = this.mix(layer.color, layer.rim || [164, 142, 126], 0.25)
            const archBotRGB = this.mix(layer.color, [12, 10, 14], 0.52)
            const archRimCol = this.rgb(layer.rim || [128, 172, 208], 0.26)
            for (let i = 0; i < arches; i++) {
                const ax = (i + 0.25 + rand() * 0.5) / arches * period
                const aw = 140 + rand() * 190
                const ah = H * (0.38 + rand() * 0.24)
                const ay = H * 0.52 + (rand() - 0.5) * H * 0.14
                this.wrapped(ax, period, (xx) => {
                    g.save()
                    g.beginPath()
                    g.moveTo(xx - aw * 0.5, ay + ah * 0.5)
                    g.lineTo(xx - aw * 0.42, ay - ah * 0.18)
                    g.quadraticCurveTo(xx - aw * 0.15, ay - ah * 0.55, xx, ay - ah * 0.5)
                    g.quadraticCurveTo(xx + aw * 0.25, ay - ah * 0.48, xx + aw * 0.44, ay - ah * 0.12)
                    g.lineTo(xx + aw * 0.5, ay + ah * 0.5)
                    g.closePath()
                    const grd = g.createLinearGradient(0, ay - ah * 0.5, 0, ay + ah * 0.5)
                    grd.addColorStop(0, this.rgb(archTopRGB, 0.78))
                    grd.addColorStop(1, this.rgb(archBotRGB, 0.36))
                    g.fillStyle = grd
                    g.fill()
                    g.clip()
                    for (let k = -2; k <= 2; k++) {
                        this.brushStroke(g, xx + k * aw * 0.16, ay - ah * 0.42, xx + k * aw * 0.18, ay + ah * 0.44, 18, this.rgb(k <= 0 ? stoneHi : stoneSh, 0.16), (k % 2) * 8, true)
                    }
                    g.restore()
                    g.strokeStyle = archRimCol
                    g.lineWidth = 2.1
                    g.stroke()
                })
            }
            const paintShelf = (pts, seedOffset) => {
                g.save()
                g.beginPath()
                g.moveTo(pts[0][0], pts[0][1])
                for (let k = 1; k < pts.length; k++) g.lineTo(pts[k][0], pts[k][1])
                g.closePath()
                g.fillStyle = col
                g.fill()
                g.clip()
                for (let x = 0; x < period; x += 95) {
                    const dr = this.detRand(x * 13 + seedOffset)
                    const sy = seedOffset === 1 ? topRidge(x) - 24 : botRidge(x) + 18
                    this.brushStroke(g, x, sy, x + 90, sy + (dr() - 0.5) * 16, 16 + dr() * 14, this.rgb(dr() < 0.48 ? stoneHi : stoneSh, 0.22), (dr() - 0.5) * 10, true)
                }
                g.restore()
            }
            const topPts = [[0, 0]]
            for (let x = 0; x <= period; x += 10) topPts.push([x, topRidge(x)])
            topPts.push([period, 0])
            paintShelf(topPts, 1)
            const botPts = [[0, H]]
            for (let x = 0; x <= period; x += 10) botPts.push([x, botRidge(x)])
            botPts.push([period, H])
            paintShelf(botPts, 2)
            if (layer.mist) this.drawMistBand(g, period, H, H * 0.35, H * 0.78, layer.mist)
        } else if (kind === "cavernFormations" || kind === "cavernForeground") {
            const topR = this.ridgeY(rand, period, H * layer.baseTop, H * layer.amp, 5)
            const botR = this.ridgeY(rand, period, H * layer.baseBot, H * layer.amp, 5)
            const stoneHi = this.mix(layer.color, layer.rim || [172, 164, 152], 0.26)
            const stoneSh = this.mix(layer.color, [4, 7, 11], 0.48)
            const minCol = layer.mineralColor
            const minAlpha = layer.mineralAlpha || 0.16

            const paintCavernShelf = (isCeiling) => {
                g.save()
                g.beginPath()
                g.moveTo(0, isCeiling ? 0 : H)
                for (let x = 0; x <= period; x += 8) g.lineTo(x, isCeiling ? topR(x) : botR(x))
                g.lineTo(period, isCeiling ? 0 : H)
                g.closePath()
                g.fillStyle = col
                g.fill()
                g.clip()
                for (let x = 0; x < period; x += 82) {
                    const dr = this.detRand(x * 17 + (isCeiling ? 11 : 37))
                    const ry = isCeiling ? topR(x) - 20 : botR(x) + 18
                    this.brushStroke(g, x - 20, ry, x + 78, ry + (dr() - 0.5) * 18, 16 + dr() * 14, this.rgb(dr() < 0.45 ? stoneHi : stoneSh, 0.24), (dr() - 0.5) * 10, true)
                    if (minCol && dr() < 0.35) {
                        this.brushStroke(g, x + 10, ry + (isCeiling ? -8 : 10), x + 46, ry + (isCeiling ? -4 : 16), 3.2, this.rgb(minCol, minAlpha * 0.9), 2, true)
                    }
                }
                g.restore()
            }
            paintCavernShelf(true)
            paintCavernShelf(false)

            const pillars = kind === "cavernForeground" ? Math.round(period / 900) : Math.round(period / 640)
            for (let i = 0; i < pillars; i++) {
                const px = (i + 0.2 + rand() * 0.6) / Math.max(1, pillars) * period
                const pw = 36 + rand() * 68
                const pinch = 0.55 + rand() * 0.28
                const pSeed = Math.round(px * 19 + i * 73)
                this.wrapped(px, period, (xx) => {
                    const pillarPts = [
                        [xx - pw * 0.7, 0],
                        [xx - pw * 0.45 * pinch, H * 0.36],
                        [xx - pw * 0.52 * pinch, H * 0.68],
                        [xx - pw * 0.8, H],
                        [xx + pw * 0.75, H],
                        [xx + pw * 0.48 * pinch, H * 0.64],
                        [xx + pw * 0.4 * pinch, H * 0.32],
                        [xx + pw * 0.68, 0],
                    ]
                    this.paintRockFacet(g, pillarPts, layer.color, stoneHi, stoneSh, minCol, minAlpha, detail, pSeed, layer.rim || minCol)
                    g.fillStyle = "rgba(3, 6, 10, 0.26)"
                    g.beginPath()
                    g.moveTo(xx + pw * 0.10, 0)
                    g.lineTo(xx + pw * 0.4 * pinch, H * 0.32)
                    g.lineTo(xx + pw * 0.48 * pinch, H * 0.64)
                    g.lineTo(xx + pw * 0.75, H)
                    g.lineTo(xx + pw * 0.18, H)
                    g.closePath()
                    g.fill()
                    if (minCol) {
                        this.paintEdgeHighlight(g, xx - pw * 0.42 * pinch, H * 0.28, xx - pw * 0.49 * pinch, H * 0.54, minCol, minAlpha * 1.15, 1.8, pSeed + 23)
                    }
                })
            }
            const spikes = Math.round(period / 95)
            for (let i = 0; i < spikes; i++) {
                const sx = rand() * period
                const isTop = rand() < 0.55
                const sh = H * (0.05 + rand() * (kind === "cavernForeground" ? 0.11 : 0.15))
                const sw = 18 + rand() * 34
                const skew = (rand() - 0.5) * sw * 0.35
                const sSeed = Math.round(sx * 23 + i * 41)
                this.wrapped(sx, period, (xx) => {
                    const y = isTop ? topR(xx) - 4 : botR(xx) + 4
                    const tipY = isTop ? y + sh : y - sh
                    const spikePts = [
                        [xx - sw * 0.5, y],
                        [xx - sw * 0.18, y + (tipY - y) * 0.55],
                        [xx + skew, tipY],
                        [xx + sw * 0.22, y + (tipY - y) * 0.48],
                        [xx + sw * 0.5, y],
                    ]
                    this.paintRockFacet(g, spikePts, layer.color, stoneHi, stoneSh, minCol, sh > H * 0.09 ? minAlpha : 0.06, detail * 0.9, sSeed, null)
                    g.fillStyle = "rgba(3, 6, 10, 0.24)"
                    g.beginPath()
                    g.moveTo(xx, y)
                    g.lineTo(xx + skew, tipY)
                    g.lineTo(xx + sw * 0.22, y + (tipY - y) * 0.48)
                    g.lineTo(xx + sw * 0.5, y)
                    g.closePath()
                    g.fill()
                    if (minCol && sh > H * 0.09) {
                        this.brushStroke(g, xx - sw * 0.16, y + (tipY - y) * 0.55, xx + skew, tipY, 1.4, this.rgb(minCol, minAlpha * 1.1), 0.8, true)
                    }
                })
            }
        } else if (kind === "industrialSkyline") {
            const ridge = this.ridgeY(rand, period, H * layer.base, H * layer.amp, 3)
            const earthHi = this.mix(layer.color, layer.rim || [164, 158, 148], 0.18)
            const earthSh = this.mix(layer.color, [4, 6, 9], 0.40)
            g.save()
            g.beginPath()
            g.moveTo(0, H)
            for (let x = 0; x <= period; x += 10) g.lineTo(x, ridge(x))
            g.lineTo(period, H)
            g.closePath()
            g.fillStyle = col
            g.fill()
            g.clip()
            for (let x = 0; x < period; x += 110) {
                const ry = ridge(x)
                this.brushStroke(g, x, ry + 14, x + 100, ry + 24, 24, this.rgb(earthHi, 0.20), -4, true)
                this.brushStroke(g, x, ry + 58, x + 110, ry + 72, 34, this.rgb(earthSh, 0.24), 5, true)
            }
            g.restore()
            const units = Math.round(period / 250)
            const plants = []
            for (let i = 0; i < units; i++) {
                if (units >= 6 && i % 4 === 2 && rand() < 0.45) continue
                const ux = (i + 0.16 + rand() * 0.68) / units * period
                plants.push({
                    x: ux,
                    w: 58 + rand() * 96,
                    h: H * (0.14 + rand() * 0.22),
                    style: i % 3,
                    hasStack: rand() < 0.58,
                    stackOffset: (rand() - 0.5) * 32,
                })
            }
            const indRim = layer.rim || [164, 158, 148]
            for (let i = 0; i < plants.length; i++) {
                const pl = plants[i]
                this.wrapped(pl.x, period, (xx) => {
                    const y = ridge(xx) + 4
                    if (pl.style === 0) {
                        // Sawtooth factory bay with painted clerestory roof
                        this.drawBox3D(g, xx - pl.w * 0.5, y - pl.h, pl.w, pl.h + 10, 12, 4, layer.color, indRim, 0.15, inkCol)
                        this.paintRockFacet(
                            g,
                            [[xx - pl.w * 0.5, y - pl.h], [xx - pl.w * 0.1, y - pl.h - 20], [xx - pl.w * 0.1, y - pl.h]],
                            layer.color, this.mix(layer.color, indRim, 0.24), this.mix(layer.color, [4, 6, 9], 0.42),
                            null, 0, detail, i * 41 + 5, indRim
                        )
                        this.paintRockFacet(
                            g,
                            [[xx - pl.w * 0.1, y - pl.h], [xx + pl.w * 0.35, y - pl.h - 20], [xx + pl.w * 0.5, y - pl.h]],
                            layer.color, this.mix(layer.color, indRim, 0.22), this.mix(layer.color, [4, 6, 9], 0.42),
                            null, 0, detail, i * 41 + 19, indRim
                        )
                    } else if (pl.style === 1) {
                        // Cylindrical storage silo complex
                        this.drawCylinder3D(g, xx - pl.w * 0.44, y - pl.h, pl.w * 0.88, pl.h + 10, layer.color, indRim, inkCol)
                        this.drawBox3D(g, xx - pl.w * 0.48, y - pl.h - 8, pl.w * 0.96, 8, 6, 2, layer.color, indRim, 0.16)
                    } else {
                        this.drawBox3D(g, xx - pl.w * 0.5, y - pl.h, pl.w, pl.h + 10, 12, 4, layer.color, indRim, 0.15, inkCol)
                    }
                    if (pl.hasStack) {
                        this.drawCylinder3D(g, xx + pl.stackOffset - 6, y - pl.h - H * 0.11, 12, H * 0.12, layer.color, indRim)
                    }
                    // Connect neighboring industrial plants strictly between overlapping wall elevations
                    const nxt = plants[(i + 1) % plants.length]
                    const nxtX = i + 1 < plants.length ? nxt.x : nxt.x + period
                    const gap = (nxtX - nxt.w * 0.45) - (pl.x + pl.w * 0.45)
                    const yNxt = ridge(nxt.x % period) + 4
                    const minTop = Math.max(y - pl.h, yNxt - nxt.h) + 18
                    const maxBot = Math.min(y, yNxt) - 20
                    if (gap > 10 && gap < 220 && maxBot - minTop > 20) {
                        const pipeY = minTop + (maxBot - minTop) * 0.45
                        const spanW = gap + pl.w * 0.1 + nxt.w * 0.1
                        this.drawPipe3D(g, xx + pl.w * 0.42, pipeY, spanW, 7, true, layer.color, indRim)
                        this.drawPipe3D(g, xx + pl.w * 0.42, pipeY + 12, spanW, 4, true, layer.color, indRim)
                    }
                })
            }
            if (layer.mist) this.drawMistBand(g, period, H, H * 0.46, H * 0.80, layer.mist)
        } else if (kind === "industrialGantry" || kind === "industrialMachinery") {
            const ridge = this.ridgeY(rand, period, H * layer.base, H * layer.amp, 3)
            const indRim = layer.rim || [164, 158, 148]
            const earthHi = this.mix(layer.color, indRim, 0.18)
            const earthSh = this.mix(layer.color, [4, 6, 9], 0.40)
            const style = layer.style || ""
            const accentCol = layer.accent || layer.heat || indRim
            g.save()
            g.beginPath()
            g.moveTo(0, H)
            for (let x = 0; x <= period; x += 10) g.lineTo(x, ridge(x))
            g.lineTo(period, H)
            g.closePath()
            g.fillStyle = col
            g.fill()
            g.clip()
            for (let x = 0; x < period; x += 110) {
                const ry = ridge(x)
                this.brushStroke(g, x, ry + 14, x + 100, ry + 24, 24, this.rgb(earthHi, 0.20), -4, true)
                this.brushStroke(g, x, ry + 58, x + 110, ry + 72, 34, this.rgb(earthSh, 0.24), 5, true)
            }
            g.restore()
            const pipeCount = kind === "industrialGantry" ? 2 : 3
            const pipeYs = []
            for (let p = 0; p < pipeCount; p++) {
                const py = H * (0.22 + p * 0.24 + rand() * 0.06)
                const ph = 6 + rand() * 7
                pipeYs.push(py)
                this.drawPipe3D(g, 0, py, period, ph, true, layer.color, indRim)
                for (let fx = 40; fx < period; fx += 160 + rand() * 90) {
                    this.wrapped(fx, period, (xx) => this.drawBox3D(g, xx - 4, py - 3, 8, ph + 6, 3, 1, layer.color, indRim, 0.15))
                }
            }
            const towers = Math.round(period / 360)
            for (let i = 0; i < towers; i++) {
                const tx = (i + 0.18 + rand() * 0.64) / towers * period
                const tw = 48 + rand() * 58
                const topY = H * (0.14 + rand() * 0.22)
                const hasAmber = layer.amberLights && rand() < 0.72
                const towerStyle = i % 3
                this.wrapped(tx, period, (xx) => {
                    const botY = ridge(xx) + 6
                    if (style === "coolant" && towerStyle !== 1) {
                        // Reactor finned heat-exchanger tower & cyan Cherenkov coolant sight tube
                        this.drawBox3D(g, xx - tw * 0.62, topY + 24, tw * 1.24, botY - topY - 24, 12, 4, layer.color, accentCol, 0.16, inkCol)
                        this.drawRecessedBay(g, xx - 10, topY + 46, 20, botY - topY - 82, 4, layer.color, [6, 14, 22], accentCol, 0.24, accentCol)
                    } else if (style === "kiln" || style === "crucible") {
                        // Furnace / refinery refractory hearth arch & glowing crucible/hearth slot
                        this.drawBox3D(g, xx - tw * 0.75, botY - 122, tw * 1.5, 126, 12, 5, layer.color, indRim, 0.18, inkCol)
                        this.drawCylinder3D(g, xx - tw * 0.28, 0, tw * 0.56, botY - 122, layer.color, indRim, inkCol)
                        this.drawRecessedBay(g, xx - tw * 0.42, botY - 78, tw * 0.84, 48, 5, layer.color, [18, 8, 6], accentCol, style === "crucible" ? 0.34 : 0.26, accentCol)
                    } else if (style === "cargo" && towerStyle === 2) {
                        // Warehouse bridge crane trolley carriage & stacked stencil cargo pallets
                        this.drawBox3D(g, xx - tw * 0.9, botY - 46, tw * 0.85, 46, 10, 3, layer.color, indRim, 0.16, inkCol)
                        this.drawBox3D(g, xx + 4, botY - 62, tw * 0.80, 62, 10, 3, layer.color, indRim, 0.16, inkCol)
                        this.drawPipe3D(g, xx - 3, H * 0.22, botY - 62 - H * 0.22, 5, false, layer.color, indRim)
                    } else if (style === "assembly" && towerStyle === 1) {
                        // Factory articulated hydraulic stamping press
                        this.drawBox3D(g, xx - tw * 0.68, topY + 12, tw * 1.36, 26, 10, 4, layer.color, indRim, 0.18, inkCol)
                        this.drawCylinder3D(g, xx - 14, topY + 38, 28, 52, layer.color, indRim, inkCol)
                        this.drawBox3D(g, xx - tw * 0.54, botY - 58, tw * 1.08, 62, 10, 4, layer.color, indRim, 0.16, inkCol)
                    } else if (towerStyle === 2 && kind === "industrialMachinery") {
                        this.drawBox3D(g, xx - tw * 0.8, botY - 88, tw * 1.6, 52, 12, 4, layer.color, indRim, 0.16, inkCol)
                        this.drawBox3D(g, xx - tw * 0.65, botY - 36, 14, 40, 6, 0, layer.color, indRim, 0.12)
                        this.drawBox3D(g, xx + tw * 0.45, botY - 36, 14, 40, 6, 0, layer.color, indRim, 0.12)
                        const hdrY = pipeYs[pipeYs.length - 1] || H * 0.5
                        if (botY - 88 > hdrY + 8) {
                            this.drawPipe3D(g, xx - 4, hdrY, botY - 88 - hdrY, 8, false, layer.color, indRim)
                        }
                    } else {
                        this.drawBox3D(g, xx - tw * 0.5, topY, 9, botY - topY, 3, 0, layer.color, indRim, 0.14, inkCol)
                        this.drawBox3D(g, xx + tw * 0.5 - 9, topY, 9, botY - topY, 3, 0, layer.color, indRim, 0.14, inkCol)
                        this.drawBox3D(g, xx - tw * 0.55, topY, tw * 1.1, 7, 3, 2, layer.color, indRim, 0.18, inkCol)
                        for (let y = topY + 18; y < botY - 40; y += 54) {
                            this.brushStroke(g, xx - tw * 0.5 + 4, y, xx + tw * 0.5 - 4, y + 48, 3.8, col, 0.4, true)
                            this.brushStroke(g, xx + tw * 0.5 - 4, y, xx - tw * 0.5 + 4, y + 48, 3.8, col, -0.4, true)
                        }
                        this.drawBox3D(g, xx - tw * 0.7, botY - 76, tw * 1.4, 80, 12, 4, layer.color, indRim, 0.14, inkCol)
                        if (layer.sluiceChains) {
                            // Vertical counterweight chain hoist rods down canal lock frame
                            this.drawPipe3D(g, xx - 4, topY + 7, botY - 76 - topY - 7, 4, false, layer.color, indRim)
                        }
                    }
                    if (hasAmber) {
                        const lx = xx - tw * 0.5 + 4
                        const ly = topY + 12
                        const grd = g.createRadialGradient(lx, ly, 0, lx, ly, 16)
                        grd.addColorStop(0, "rgba(232, 146, 52, 0.36)")
                        grd.addColorStop(1, "rgba(232, 146, 52, 0)")
                        g.fillStyle = grd
                        g.beginPath(); g.arc(lx, ly, 16, 0, Math.PI * 2); g.fill()
                        g.fillStyle = "rgba(255, 206, 118, 0.90)"
                        g.fillRect(lx - 1.5, ly - 1.5, 3, 3)
                    }
                })
            }
        } else if (kind === "industrialGirders") {
            this.drawBox3D(g, 0, H * 0.92, period, H * 0.08, 0, 3, layer.color)
            const beams = Math.round(period / 640)
            for (let i = 0; i < beams; i++) {
                const bx = (i + 0.3 + rand() * 0.4) / beams * period
                const bw = 22 + rand() * 14
                this.wrapped(bx, period, (xx) => {
                    this.drawBox3D(g, xx - bw * 0.5, 0, bw, H, 6, 0, layer.color)
                    g.fillStyle = col
                    g.fillRect(xx - bw * 1.4, 0, bw * 2.8, H * 0.08)
                    g.fillRect(xx - bw * 1.4, H * 0.88, bw * 2.8, H * 0.12)
                })
            }
        } else if (kind === "frozenPeaks" || kind === "frozenForeground") {
            const ridge = this.ridgeY(rand, period, H * layer.base, H * layer.amp, 5)
            const iceHi = this.mix(layer.color, layer.frostRim || [210, 238, 255], 0.34)
            const iceSh = this.mix(layer.color, [6, 14, 26], 0.44)
            const peaks = Math.round(period / 260)
            for (let i = 0; i < peaks; i++) {
                const px = (i + 0.2 + rand() * 0.6) / peaks * period
                const pw = 120 + rand() * 140
                const ph = H * (kind === "frozenPeaks" ? (0.14 + rand() * 0.14) : (0.06 + rand() * 0.07))
                const skew = (rand() - 0.5) * pw * 0.3
                const pSeed = Math.round(px * 13 + i * 71)
                this.wrapped(px, period, (xx) => {
                    const py = ridge(xx) + 12
                    this.paintRockFacet(
                        g,
                        [[xx - pw * 0.55, py], [xx + skew, py - ph], [xx + pw * 0.55, py]],
                        layer.color, iceHi, iceSh, layer.frostRim, 0.16, detail, pSeed, layer.frostRim || [198, 234, 255]
                    )
                    // Sunlit left glacial face & deep cobalt shadowed right flank
                    g.fillStyle = "rgba(188, 228, 252, 0.17)"
                    g.beginPath()
                    g.moveTo(xx - pw * 0.55, py)
                    g.lineTo(xx + skew, py - ph)
                    g.lineTo(xx + skew * 0.2, py)
                    g.closePath()
                    g.fill()
                    g.fillStyle = "rgba(4, 10, 18, 0.28)"
                    g.beginPath()
                    g.moveTo(xx + skew * 0.2, py)
                    g.lineTo(xx + skew, py - ph)
                    g.lineTo(xx + pw * 0.55, py)
                    g.closePath()
                    g.fill()
                })
            }
            g.save()
            g.beginPath()
            g.moveTo(0, H)
            for (let x = 0; x <= period; x += 8) g.lineTo(x, ridge(x))
            g.lineTo(period, H)
            g.closePath()
            g.fillStyle = col
            g.fill()
            g.clip()
            for (let x = 0; x < period; x += 90) {
                const ry = ridge(x)
                this.brushStroke(g, x, ry + 12, x + 84, ry + 20, 18, this.rgb(iceHi, 0.20), -4, true)
                this.brushStroke(g, x + 12, ry + 48, x + 98, ry + 60, 26, this.rgb(iceSh, 0.24), 5, true)
            }
            g.restore()
            if (layer.frostRim) {
                g.strokeStyle = `rgba(${layer.frostRim[0]},${layer.frostRim[1]},${layer.frostRim[2]},${layer.frostRim[3]})`
                g.lineWidth = 2.6
                g.lineCap = "round"
                g.beginPath()
                for (let x = 0; x <= period; x += 8) {
                    if (x === 0) g.moveTo(x, ridge(x))
                    else g.lineTo(x, ridge(x))
                }
                g.stroke()
            }
        } else if (kind === "frozenCrystals") {
            const topR = this.ridgeY(rand, period, H * layer.baseTop, H * layer.amp, 4)
            const botR = this.ridgeY(rand, period, H * layer.baseBot, H * layer.amp, 4)
            const iceHi = this.mix(layer.color, layer.crystalColor || [194, 236, 255], 0.30)
            const iceSh = this.mix(layer.color, [5, 13, 24], 0.44)
            const paintIceShelf = (isCeiling) => {
                g.save()
                g.beginPath()
                g.moveTo(0, isCeiling ? 0 : H)
                for (let x = 0; x <= period; x += 8) g.lineTo(x, isCeiling ? topR(x) : botR(x))
                g.lineTo(period, isCeiling ? 0 : H)
                g.closePath()
                g.fillStyle = col
                g.fill()
                g.clip()
                for (let x = 0; x < period; x += 86) {
                    const ry = isCeiling ? topR(x) - 14 : botR(x) + 14
                    this.brushStroke(g, x, ry, x + 76, ry + (isCeiling ? -8 : 10), 16, this.rgb(iceHi, 0.22), -4, true)
                    this.brushStroke(g, x + 16, ry + (isCeiling ? -28 : 30), x + 90, ry + (isCeiling ? -22 : 38), 22, this.rgb(iceSh, 0.24), 4, true)
                }
                g.restore()
            }
            paintIceShelf(true)
            paintIceShelf(false)
            const clusters = Math.round(period / 200)
            for (let i = 0; i < clusters; i++) {
                const cx = (i + 0.15 + rand() * 0.7) / clusters * period
                const isTop = rand() < 0.44
                const shardCount = 2 + Math.floor(rand() * 3)
                for (let s = 0; s < shardCount; s++) {
                    const sx = cx + (rand() - 0.5) * 52
                    const sh = H * (0.065 + rand() * 0.12)
                    const sw = 18 + rand() * 26
                    const tilt = (rand() - 0.5) * sw * 0.65
                    const cSeed = Math.round(sx * 17 + s * 59 + i * 31)
                    this.wrapped(sx, period, (xx) => {
                        const baseY = isTop ? topR(xx) - 3 : botR(xx) + 3
                        const tipY = isTop ? baseY + sh : baseY - sh
                        const shardPts = [
                            [xx - sw * 0.5, baseY],
                            [xx + tilt - sw * 0.14, tipY + (baseY - tipY) * 0.2],
                            [xx + tilt, tipY],
                            [xx + tilt + sw * 0.18, tipY + (baseY - tipY) * 0.24],
                            [xx + sw * 0.5, baseY],
                        ]
                        this.paintRockFacet(g, shardPts, layer.color, iceHi, iceSh, layer.crystalColor, 0.22, detail, cSeed, layer.frostRim || layer.crystalColor)
                        if (layer.crystalColor) {
                            g.fillStyle = this.rgb(layer.crystalColor, 0.22)
                            g.beginPath()
                            g.moveTo(xx - sw * 0.46, baseY)
                            g.lineTo(xx + tilt - sw * 0.14, tipY + (baseY - tipY) * 0.2)
                            g.lineTo(xx + tilt, tipY)
                            g.lineTo(xx, baseY)
                            g.closePath()
                            g.fill()
                            g.fillStyle = "rgba(4, 12, 22, 0.28)"
                            g.beginPath()
                            g.moveTo(xx, baseY)
                            g.lineTo(xx + tilt, tipY)
                            g.lineTo(xx + tilt + sw * 0.18, tipY + (baseY - tipY) * 0.24)
                            g.lineTo(xx + sw * 0.5, baseY)
                            g.closePath()
                            g.fill()
                            // Luminous painted crystal ridge glint
                            this.paintEdgeHighlight(g, xx + tilt - sw * 0.14, tipY + (baseY - tipY) * 0.2, xx + tilt, tipY, [236, 250, 255], 0.48, 1.4, cSeed + 17)
                        }
                    })
                }
            }
            if (layer.frostRim) {
                g.strokeStyle = `rgba(${layer.frostRim[0]},${layer.frostRim[1]},${layer.frostRim[2]},${layer.frostRim[3]})`
                g.lineWidth = 2.2
                g.lineCap = "round"
                g.beginPath()
                for (let x = 0; x <= period; x += 8) {
                    if (x === 0) g.moveTo(x, botR(x))
                    else g.lineTo(x, botR(x))
                }
                g.stroke()
            }
        } else if (kind === "labBulkheads") {
            const bayW = 240
            const rimCol = layer.rim || [104, 186, 206]
            const accCol = layer.accent || [68, 198, 220]
            for (let bx = 0; bx < period; bx += bayW) {
                this.drawBox3D(g, bx, 0, 14, H, 6, 0, layer.color, rimCol, 0.14, inkCol)
                this.drawBox3D(g, bx, H * 0.14, bayW, 10, 0, 2, layer.color, rimCol, 0.12)
                this.drawBox3D(g, bx, H * 0.84, bayW, 12, 0, 2, layer.color, rimCol, 0.12)
                if (rand() < 0.45) {
                    this.drawRecessedBay(g, bx + bayW * 0.5 - 4, H * 0.20, 8, H * 0.56, 2, layer.color, [8, 16, 24], accCol, layer.cyanAlpha * 1.4)
                }
            }
        } else if (kind === "labChambers") {
            const bays = Math.round(period / 310)
            const rimCol = layer.rim || [102, 206, 226]
            const fluidCol = layer.fluid || [54, 186, 214]
            const scrCol = layer.screenTint || [84, 184, 212]
            for (let i = 0; i < bays; i++) {
                const bx = (i + 0.15 + rand() * 0.7) / bays * period
                const bw = 96 + rand() * 76
                const bh = H * (0.44 + rand() * 0.18)
                const by = H * 0.24 + (rand() - 0.5) * H * 0.08
                const isChamber = rand() < 0.55
                const hasScreen = layer.screens && rand() < 0.8
                this.wrapped(bx, period, (xx) => {
                    this.drawBox3D(g, xx - bw * 0.5, by, bw, 14, 10, 4, layer.color, rimCol, 0.20, inkCol)
                    this.drawBox3D(g, xx - bw * 0.5, by + bh - 16, bw, 16, 10, 3, layer.color, rimCol, 0.18, inkCol)
                    this.drawBox3D(g, xx - bw * 0.5, by, 10, bh, 5, 0, layer.color, rimCol, 0.14)
                    this.drawBox3D(g, xx + bw * 0.5 - 10, by, 10, bh, 6, 0, layer.color, rimCol, 0.14)
                    if (isChamber) {
                        this.drawRecessedBay(g, xx - bw * 0.5 + 10, by + 14, bw - 20, bh - 30, 5, layer.color, [9, 24, 34], fluidCol, layer.cyanAlpha * 0.65)
                        // Suspended organic specimen core silhouette & rising luminescent fluid bubbles
                        g.fillStyle = this.rgb(this.mix(fluidCol, [14, 38, 44], 0.45), 0.78)
                        g.beginPath(); g.ellipse(xx, by + bh * 0.46, bw * 0.14, bh * 0.16, 0.15, 0, Math.PI * 2); g.fill()
                        g.fillStyle = this.rgb(fluidCol, 0.45)
                        for (let b = 0; b < 4; b++) {
                            g.beginPath(); g.arc(xx + (b - 1.5) * 9, by + bh * (0.28 + b * 0.11), 2 + (b % 2), 0, Math.PI * 2); g.fill()
                        }
                        this.drawCylinder3D(g, xx - 5, by + 14, 10, bh * 0.16, layer.color, rimCol)
                        this.drawCylinder3D(g, xx - 5, by + bh * 0.72, 10, bh * 0.16, layer.color, rimCol)
                    } else if (hasScreen) {
                        const sw = bw * 0.72
                        const sh = sw * 0.58
                        const sy = by + bh * 0.28
                        this.drawRecessedBay(g, xx - sw * 0.5, sy, sw, sh, 4, layer.color, [7, 11, 16], scrCol, 0.14, scrCol)
                        g.fillStyle = this.rgb(scrCol, 0.26)
                        g.fillRect(xx - sw * 0.36, sy + sh * 0.30, sw * 0.48, 2)
                        g.fillStyle = this.rgb(scrCol, 0.85)
                        g.fillRect(xx + sw * 0.34, sy + sh - 8, 3, 3)
                    }
                })
            }
        } else if (kind === "labCables") {
            const cRim = layer.cableRim || [96, 164, 188]
            const cAcc = layer.accent || [72, 206, 224]
            this.drawBox3D(g, 0, H * 0.87, period, H * 0.13, 0, 4, layer.color, cRim, 0.14)
            const spans = Math.round(period / (layer.minimal ? 420 : 280))
            for (let i = 0; i < spans; i++) {
                const x1 = (i / spans) * period
                const x2 = ((i + 0.7 + rand() * 0.6) / spans) * period
                const y1 = H * (0.06 + rand() * 0.14)
                const y2 = H * (0.08 + rand() * 0.16)
                const sag = H * (0.12 + rand() * 0.20)
                const lw = 2.4 + rand() * 2.5
                this.wrapped(x1, period, (xx) => {
                    this.drawCatenaryCable(g, xx, y1, xx + (x2 - x1), y2, sag, col, lw, this.rgb(cRim, 0.20))
                })
            }
            const units = layer.minimal ? Math.round(period / 640) : Math.round(period / 340)
            for (let i = 0; i < units; i++) {
                const ux = rand() * period
                const uw = 44 + rand() * 64
                const uh = H * (0.09 + rand() * 0.13)
                const hasGlow = rand() < 0.45
                this.wrapped(ux, period, (xx) => {
                    this.drawBox3D(g, xx - uw * 0.5, H * 0.88 - uh, uw, uh, 8, 3, layer.color, cAcc, 0.16, inkCol)
                    this.drawBox3D(g, xx - uw * 0.22, H * 0.88 - uh - 18, uw * 0.44, 18, 6, 2, layer.color, cAcc, 0.14, inkCol)
                    if (hasGlow) {
                        g.fillStyle = this.rgb(cAcc, (layer.cyanAlpha || 0.15) * 1.3)
                        g.fillRect(xx - uw * 0.3, H * 0.88 - uh * 0.6, uw * 0.6, 2.5)
                    }
                })
            }
        } else if (kind === "labFrames") {
            this.drawBox3D(g, 0, H * 0.93, period, H * 0.07, 0, 3, layer.color)
            const struts = Math.round(period / 700)
            for (let i = 0; i < struts; i++) {
                const sx = (i + 0.2 + rand() * 0.6) / Math.max(1, struts) * period
                this.wrapped(sx, period, (xx) => {
                    this.drawBox3D(g, xx - 12, 0, 24, H, 6, 0, layer.color)
                    g.fillStyle = col
                    g.fillRect(xx - 26, 0, 52, H * 0.09)
                    g.fillRect(xx - 26, H * 0.89, 52, H * 0.11)
                })
            }
        } else if (kind === "orbitalMoon") {
            const mx = period * 0.24
            const my = H * 0.68
            const mr = Math.min(period, H) * 0.11
            const mHi = this.mix(layer.color, layer.rim || [170, 208, 248], 0.22)
            const mSh = this.mix(layer.color, [4, 7, 13], 0.48)
            this.wrapped(mx, period, (xx) => {
                g.save()
                g.beginPath()
                g.arc(xx, my, mr, 0, Math.PI * 2)
                const grd = g.createLinearGradient(xx - mr, my - mr, xx + mr, my + mr)
                grd.addColorStop(0, this.rgb(mHi))
                grd.addColorStop(0.55, col)
                grd.addColorStop(1, darkerCol)
                g.fillStyle = grd
                g.fill()
                g.clip()
                for (let k = -2; k <= 2; k++) {
                    this.brushStroke(g, xx - mr, my + k * mr * 0.34, xx + mr, my + k * mr * 0.24, mr * 0.24, this.rgb(k <= 0 ? mHi : mSh, 0.18), -mr * 0.1, true)
                }
                g.restore()
                g.strokeStyle = this.rgb(layer.rim, 0.36)
                g.lineWidth = 2.2
                g.lineCap = "round"
                g.beginPath()
                g.arc(xx, my, mr + 1, -Math.PI * 0.85, -Math.PI * 0.1)
                g.stroke()
            })
        } else if (kind === "orbitalSatellites") {
            const sats = Math.max(3, Math.round(period / 640))
            for (let i = 0; i < sats; i++) {
                const sx = (i + 0.22 + rand() * 0.56) / sats * period
                const sy = H * (0.24 + rand() * 0.44)
                const tilt = (rand() - 0.5) * 0.36
                const scale = 0.85 + rand() * 0.42
                this.wrapped(sx, period, (xx) => {
                    g.save()
                    g.translate(xx, sy)
                    g.rotate(tilt)
                    g.scale(scale, scale)
                    this.drawBox3D(g, -16, -9, 32, 18, 6, 3, layer.color, layer.accent, 0.24, inkCol)
                    this.paintBoxWash(g, -5, -18, 10, 9, layer.color, this.mix(layer.color, layer.accent || [200, 230, 255], 0.2), darkerRGB, "vertical", detail * 0.8, i * 19)
                    this.brushStroke(g, -76, 0, -16, 0, 4, col, 0, false)
                    this.brushStroke(g, 16, 0, 76, 0, 4, col, 0, false)
                    const pBase = this.mix(layer.color, layer.accent || [120, 175, 225], 0.14)
                    this.paintBoxWash(g, -74, -15, 52, 11, pBase, layer.accent || [160, 210, 245], darkerRGB, "horizontal", detail * 0.7, i * 29 + 1)
                    this.paintBoxWash(g, -74, 4, 52, 11, pBase, layer.accent || [160, 210, 245], darkerRGB, "horizontal", detail * 0.7, i * 29 + 2)
                    this.paintBoxWash(g, 22, -15, 52, 11, pBase, layer.accent || [160, 210, 245], darkerRGB, "horizontal", detail * 0.7, i * 29 + 3)
                    this.paintBoxWash(g, 22, 4, 52, 11, pBase, layer.accent || [160, 210, 245], darkerRGB, "horizontal", detail * 0.7, i * 29 + 4)
                    g.strokeStyle = this.rgb(layer.accent, 0.30)
                    g.lineWidth = 1
                    g.strokeRect(-74, -15, 52, 11)
                    g.strokeRect(22, -15, 52, 11)
                    g.fillStyle = this.rgb(layer.accent, 0.65)
                    g.fillRect(-2, -16, 4, 2)
                    g.restore()
                })
            }
        } else if (kind === "orbitalTrusses") {
            const trusses = Math.max(2, Math.round(period / 820))
            for (let i = 0; i < trusses; i++) {
                const tx = (i + 0.2 + rand() * 0.6) / trusses * period
                const tw = 120 + rand() * 90
                const ty = H * (0.86 + rand() * 0.05)
                this.wrapped(tx, period, (xx) => {
                    this.drawBox3D(g, xx - tw * 0.5, ty, tw, 8, 6, 2, layer.color, layer.accent, 0.20)
                    this.drawBox3D(g, xx - 6, ty + 8, 12, H - ty, 4, 0, layer.color, layer.accent, 0.16)
                    g.fillStyle = this.rgb(layer.accent, 0.34)
                    g.fillRect(xx - tw * 0.45, ty + 2, 3, 3)
                })
            }
        } else if (kind === "hvacPlenums") {
            const trunkY1 = H * 0.24
            const trunkY2 = H * 0.66
            const bays = Math.max(4, Math.round(period / 320))
            // Continuous galvanized duct trunks with bolted seams
            this.drawBox3D(g, 0, trunkY1 - 24, period, 48, 0, 5, layer.color, layer.rim, 0.16, inkCol)
            this.drawBox3D(g, 0, trunkY2 - 20, period, 40, 0, 5, layer.color, layer.rim, 0.14, inkCol)
            const louverCol = layer.louverCol || [94, 212, 218]
            const warnCol = layer.warningCol || [238, 108, 164]
            for (let i = 0; i < bays; i++) {
                const bx = (i + 0.16 + rand() * 0.68) / bays * period
                const dw = 68 + rand() * 52
                this.wrapped(bx, period, (xx) => {
                    // Vertical intake risers & damper housings
                    this.drawBox3D(g, xx - dw * 0.5, 0, dw, H, 10, 0, layer.color, layer.rim, 0.15, inkCol)
                    this.drawRecessedBay(g, xx - dw * 0.34, trunkY1 - 16, dw * 0.68, 32, 3, layer.color, [10, 14, 18], louverCol, 0.10, layer.rim)
                    // Slanted acoustic louver slats
                    g.strokeStyle = this.rgb(layer.rim || [160, 190, 210], 0.34)
                    g.lineWidth = 1.6
                    for (let sl = 0; sl < 5; sl++) {
                        const sy = trunkY1 - 12 + sl * 6
                        g.beginPath()
                        g.moveTo(xx - dw * 0.30, sy)
                        g.lineTo(xx + dw * 0.30, sy + 2)
                        g.stroke()
                    }
                    if (layer.diffusers && i % 2 === 0) {
                        // Circular turbine fan damper grill & indicator beacons
                        const fy = H * 0.46
                        const fr = 28
                        this.drawRecessedBay(g, xx - fr - 6, fy - fr - 6, (fr + 6) * 2, (fr + 6) * 2, 4, layer.color, [8, 12, 16], louverCol, 0.14, layer.rim)
                        g.strokeStyle = this.rgb(layer.rim || [170, 200, 220], 0.36)
                        g.lineWidth = 2.0
                        g.beginPath()
                        g.arc(xx, fy, fr, 0, Math.PI * 2)
                        g.stroke()
                        for (let b = 0; b < 6; b++) {
                            const ang = (b / 6) * Math.PI * 2 + 0.3
                            g.beginPath()
                            g.moveTo(xx, fy)
                            g.lineTo(xx + Math.cos(ang) * fr * 0.9, fy + Math.sin(ang) * fr * 0.9)
                            g.stroke()
                        }
                        g.fillStyle = this.rgb(i % 4 === 0 ? warnCol : louverCol, 0.72)
                        g.fillRect(xx + dw * 0.24, fy - fr - 12, 6, 3.5)
                    }
                })
            }
        } else if (kind === "chuteShaft") {
            const shafts = Math.max(3, Math.round(period / 460))
            const vaneCol = layer.vaneCol || [84, 188, 212]
            for (let i = 0; i < shafts; i++) {
                const sx = (i + 0.18 + rand() * 0.64) / shafts * period
                const sw = 104 + rand() * 58
                this.wrapped(sx, period, (xx) => {
                    // Towering vertical chute guide column
                    this.drawBox3D(g, xx - sw * 0.5, 0, sw, H, 12, 0, layer.color, layer.rim, 0.17, inkCol)
                    this.drawRecessedBay(g, xx - sw * 0.22, 0, sw * 0.44, H, 4, layer.color, this.mix(layer.color, [12, 18, 24], 0.38), vaneCol, 0.08, layer.rim)
                    if (layer.centerColumn) {
                        // Repeating directional aerodynamic chevron baffles down the chute column
                        const dir = i % 2 === 0 ? -1 : 1
                        g.strokeStyle = this.rgb(vaneCol, 0.42)
                        g.lineWidth = 2.4
                        g.lineCap = "round"
                        for (let vy = H * 0.14; vy < H * 0.88; vy += 92) {
                            g.beginPath()
                            g.moveTo(xx - 14, vy - dir * 10)
                            g.lineTo(xx, vy)
                            g.lineTo(xx + 14, vy - dir * 10)
                            g.stroke()
                        }
                    }
                    if (layer.sideDecks) {
                        // Multi-floor cantilevered maintenance platforms + diagonal emitter rail
                        for (let f = 0; f < 3; f++) {
                            const dy = H * (0.24 + f * 0.25)
                            const dirSide = f % 2 === 0 ? 1 : -1
                            this.drawBox3D(g, xx + dirSide * (sw * 0.42), dy, dirSide * 86, 14, 6, 3, layer.color, layer.rim, 0.18, inkCol)
                            this.drawTrussBeam(g, xx + (dirSide > 0 ? sw * 0.42 : sw * 0.42 - 86), dy + 14, 86, 12, col, false, 24)
                        }
                        g.strokeStyle = this.rgb(vaneCol, 0.26)
                        g.lineWidth = 1.6
                        g.beginPath()
                        g.moveTo(xx - sw * 0.85, H * 0.18)
                        g.lineTo(xx + sw * 0.85, H * 0.34)
                        g.stroke()
                    }
                })
            }
        } else if (kind === "refineryManifolds") {
            const bays = Math.max(3, Math.round(period / 480))
            const heatRGB = layer.heat || [248, 138, 52]
            for (let i = 0; i < bays; i++) {
                const rx = (i + 0.2 + rand() * 0.6) / bays * period
                const vw = 76 + rand() * 44
                this.wrapped(rx, period, (xx) => {
                    if (layer.stacks) {
                        // Tall smelting reflux stacks & overhead hoist bridge
                        this.drawCylinder3D(g, xx - vw * 0.5, 0, vw, H, layer.color, layer.rim, inkCol)
                        this.drawBox3D(g, xx - vw * 0.65, H * 0.28, vw * 1.3, 18, 8, 4, layer.color, layer.rim, 0.20, inkCol)
                        this.drawRecessedBay(g, xx - vw * 0.26, H * 0.64, vw * 0.52, H * 0.22, 4, layer.color, [12, 8, 8], heatRGB, 0.30, layer.rim)
                    }
                    if (layer.cradles) {
                        // Suspended oblong ingot capsule silhouette with twin tension chains (mirrors refinery boss centerpiece)
                        this.drawPipe3D(g, xx - vw * 0.45, 0, H * 0.36, 6, false, layer.color, layer.rim)
                        this.drawPipe3D(g, xx + vw * 0.45 - 6, 0, H * 0.36, 6, false, layer.color, layer.rim)
                        this.drawBox3D(g, xx - vw * 0.72, H * 0.36, vw * 1.44, 34, 10, 5, layer.color, layer.rim, 0.22, inkCol)
                        this.drawRecessedBay(g, xx - vw * 0.48, H * 0.36 + 10, vw * 0.96, 12, 2, layer.color, [16, 10, 8], heatRGB, 0.34)
                    }
                    const hGrd = g.createRadialGradient(xx, H * 0.84, 4, xx, H * 0.84, vw * 1.3)
                    hGrd.addColorStop(0, this.rgb(heatRGB, 0.20))
                    hGrd.addColorStop(1, this.rgb(heatRGB, 0))
                    g.fillStyle = hGrd
                    g.beginPath()
                    g.arc(xx, H * 0.84, vw * 1.3, 0, Math.PI * 2)
                    g.fill()
                })
            }
        } else if (kind === "obsVaultHall") {
            const rimRGB = layer.rim || [106, 162, 194]
            const accRGB = layer.accent || [78, 208, 214]
            const ambRGB = layer.amber || [242, 182, 86]
            const shadeRGB = layer.shade || [13, 19, 30]
            const bayW = 360
            const bays = Math.max(4, Math.round(period / bayW))
            const stepW = period / bays

            // Heavy concrete observation deck floor & upper acoustic baffle bulkhead band
            this.drawBox3D(g, 0, H * 0.87, period, H * 0.13, 0, 4, layer.color, rimRGB, 0.13, inkCol)
            // Overhead HVAC trunk & continuous wire ladder tray high near vaulted ceiling
            this.drawBox3D(g, 0, H * 0.055, period, 22, 0, 3, shadeRGB, rimRGB, 0.11, inkCol)
            this.drawTrussBeam(g, 0, H * 0.105, period, 13, darkerCol, false, 44)

            for (let i = 0; i < bays; i++) {
                const bx = i * stepW
                const isMezzanine = i % 2 === 0
                this.wrapped(bx, period, (xx) => {
                    // Monumental structural vault concrete rib columns anchored floor-to-ceiling
                    this.drawBox3D(g, xx - 24, 0, 48, H * 0.87, 10, 0, layer.color, rimRGB, 0.14, inkCol)
                    this.drawBox3D(g, xx - 30, H * 0.82, 60, H * 0.05, 10, 3, layer.color, rimRGB, 0.15, inkCol)
                    if (isMezzanine) {
                        // Elevated darkened observation mezzanine booth overlooking main floor
                        const mTop = H * 0.16
                        const mBot = H * 0.34
                        const mW = stepW - 56
                        this.drawBox3D(g, xx + 28, mBot, mW, 12, 0, 3, layer.color, rimRGB, 0.16, inkCol)
                        this.drawContactShadow(g, xx + 28, mBot + 12, mW, 14, 0.30, true)
                        this.drawRecessedBay(g, xx + 34, mTop, mW - 12, mBot - mTop, 6, layer.color, shadeRGB, accRGB, 0.075, rimRGB)
                        // Faint illuminated operator console glow & distant cabinet silhouettes behind tinted booth glass
                        g.fillStyle = "rgba(8, 12, 20, 0.65)"
                        g.fillRect(xx + 52, mBot - 20, mW * 0.36, 20)
                        g.fillStyle = this.rgb(accRGB, 0.24)
                        g.fillRect(xx + 62, mBot - 32, 22, 12)
                        g.fillStyle = this.rgb(ambRGB, 0.22)
                        g.fillRect(xx + 94, mBot - 30, 18, 10)
                        // Slanted glass window mullions & balcony handrail
                        g.strokeStyle = this.rgb(rimRGB, 0.18)
                        g.lineWidth = 1.6
                        for (let mx = xx + 64; mx < xx + mW; mx += 68) {
                            g.beginPath(); g.moveTo(mx, mTop); g.lineTo(mx, mBot); g.stroke()
                        }
                    } else {
                        // Recessed distant server aisle alcove & vertical acoustic louvers
                        this.drawRecessedBay(g, xx + 48, H * 0.22, stepW - 96, H * 0.63, 7, layer.color, shadeRGB, null, 0, rimRGB)
                        for (let r = 0; r < 3; r++) {
                            const rx = xx + 72 + r * ((stepW - 144) / 2.2)
                            this.drawBox3D(g, rx - 18, H * 0.34, 36, H * 0.50, 6, 3, shadeRGB, rimRGB, 0.10, inkCol)
                            g.fillStyle = this.rgb(r === 1 ? ambRGB : accRGB, 0.22)
                            g.fillRect(rx - 8, H * 0.40, 16, 2.5)
                            g.fillRect(rx - 8, H * 0.54, 16, 2.5)
                        }
                    }
                    // High cool fluorescent soffit strip light under ceiling duct
                    const lx = xx + stepW * 0.5
                    g.fillStyle = this.rgb(rimRGB, 0.32)
                    g.fillRect(lx - 26, H * 0.088, 52, 2.5)
                })
            }
        } else if (kind === "obsMonitorBanks") {
            const rimRGB = layer.rim || [112, 174, 204]
            const casingRGB = layer.casing || [30, 41, 56]
            const accRGB = layer.accent || [84, 222, 218]
            const ambRGB = layer.amber || [246, 190, 92]
            const alrRGB = layer.alert || [232, 86, 108]
            const shadeRGB = layer.shade || [9, 14, 21]
            this._obsScreens = []

            // Shuffled 12-program feed deck so adjacent screens are always genuinely distinct
            const deck = []
            let lastProg = -1
            const nextProg = () => {
                if (deck.length === 0) {
                    for (let p = 0; p < 12; p++) deck.push(p)
                    for (let k = deck.length - 1; k > 0; k--) {
                        const j = Math.floor(rand() * (k + 1))
                        const tmp = deck[k]; deck[k] = deck[j]; deck[j] = tmp
                    }
                    if (deck[deck.length - 1] === lastProg) {
                        const tmp = deck[0]; deck[0] = deck[deck.length - 1]; deck[deck.length - 1] = tmp
                    }
                }
                lastProg = deck.pop()
                return lastProg
            }

            const pushAndPaintCRT = (sx, sy, sw, sh, frameColor, prog) => {
                this.drawBox3D(g, sx - 6, sy - 6, sw + 12, sh + 12, 8, 3, frameColor, rimRGB, 0.16, inkCol)
                this.paintCRTMonitorScreen(g, sx, sy, sw, sh, prog, accRGB, ambRGB, alrRGB, rand)
                if (sx >= 16 && sx + sw <= period - 16) {
                    this._obsScreens.push({
                        x: sx, yFrac: sy / H, w: sw, h: sh, kind: prog, phase: rand() * Math.PI * 2,
                    })
                }
            }

            // Overhead continuous steel cable ladder feeding monitor banks from ceiling
            this.drawBox3D(g, 0, H * 0.145, period, 10, 0, 2, layer.color, rimRGB, 0.14, inkCol)
            this.drawBox3D(g, 0, H * 0.87, period, H * 0.13, 0, 4, layer.color, rimRGB, 0.14, inkCol)

            const bays = Math.max(4, Math.round(period / 460))
            const slotW = period / bays
            for (let i = 0; i < bays; i++) {
                const bx = (i + 0.5) * slotW
                const bayType = i % 3
                if (bx < 140 || bx > period - 140) continue

                if (bayType === 0) {
                    // Bay A: Monumental floor-to-ceiling CRT monitor wall (1 large master + 2x2 quad array + telemetry scope)
                    const rackW = 228
                    const rackX = bx - rackW * 0.5
                    const rackTop = H * 0.24
                    const rackBot = H * 0.87
                    // Overhead anchor struts & heavy bundled cable drop into rack top
                    this.drawPipe3D(g, rackX + 26, 0, rackTop, 9, false, layer.color, rimRGB)
                    this.drawPipe3D(g, rackX + rackW - 35, 0, rackTop, 9, false, layer.color, rimRGB)
                    this.drawCatenaryCable(g, rackX - 38, H * 0.155, rackX + 36, rackTop + 8, 22, darkerCol, 3.8, this.rgb(rimRGB, 0.24))
                    this.drawCatenaryCable(g, rackX + rackW + 38, H * 0.155, rackX + rackW - 36, rackTop + 8, 20, darkerCol, 3.2, this.rgb(accRGB, 0.20))

                    this.drawBox3D(g, rackX, rackTop, rackW, rackBot - rackTop, 14, 5, layer.color, rimRGB, 0.18, inkCol)
                    this.drawRecessedBay(g, rackX + 10, rackTop + 12, rackW - 20, rackBot - rackTop - 26, 5, layer.color, shadeRGB, null, 0, rimRGB)

                    // Large master monitor on upper left of rack
                    pushAndPaintCRT(rackX + 22, rackTop + 26, 94, 68, casingRGB, nextProg())
                    // Vertical dual-trace telemetry monitor beside master
                    pushAndPaintCRT(rackX + 132, rackTop + 26, 72, 68, casingRGB, nextProg())
                    // Lower row of 3 compact CRT feeds
                    const rowY = rackTop + 114
                    for (let c = 0; c < 3; c++) {
                        pushAndPaintCRT(rackX + 20 + c * 64, rowY, 50, 42, casingRGB, nextProg())
                    }
                    // Bottom perforated cooling grille & recessed tape drive console lip
                    if (rackBot - (rowY + 62) > 36) {
                        this.drawRecessedBay(g, rackX + 20, rowY + 60, rackW - 40, 26, 3, casingRGB, shadeRGB, accRGB, 0.08)
                        g.fillStyle = this.rgb(accRGB, 0.45)
                        g.fillRect(rackX + 30, rowY + 69, 28, 3)
                        g.fillStyle = this.rgb(ambRGB, 0.55)
                        g.fillRect(rackX + 66, rowY + 69, 14, 3)
                    }
                } else if (bayType === 1) {
                    // Bay B: Suspended articulated ceiling CRT boom + lower sloped inspection console & server tower
                    const boomW = 148
                    const boomY = H * 0.25
                    this.drawBox3D(g, bx - 44, 0, 14, boomY, 5, 0, layer.color, rimRGB, 0.15, inkCol)
                    this.drawBox3D(g, bx + 30, 0, 14, boomY, 5, 0, layer.color, rimRGB, 0.15, inkCol)
                    this.drawBox3D(g, bx - boomW * 0.5, boomY, boomW, 74, 10, 4, layer.color, rimRGB, 0.18, inkCol)
                    pushAndPaintCRT(bx - boomW * 0.5 + 14, boomY + 12, 54, 48, casingRGB, nextProg())
                    pushAndPaintCRT(bx + 6, boomY + 12, 54, 48, casingRGB, nextProg())

                    // Lower sloped dual-CRT terminal rack
                    const deskY = H * 0.58
                    this.drawBox3D(g, bx - 88, deskY, 176, H * 0.87 - deskY, 12, 5, layer.color, rimRGB, 0.16, inkCol)
                    pushAndPaintCRT(bx - 72, deskY - 56, 62, 48, casingRGB, nextProg())
                    pushAndPaintCRT(bx + 10, deskY - 56, 62, 48, casingRGB, nextProg())
                    // Heavy umbilical cable swept from ceiling boom to rear of lower rack
                    this.drawCatenaryCable(g, bx - 22, boomY + 74, bx - 68, deskY + 8, 28, darkerCol, 3.6, this.rgb(rimRGB, 0.22))
                    this.drawCatenaryCable(g, bx + 26, boomY + 74, bx + 68, deskY + 8, 22, darkerCol, 2.8, this.rgb(accRGB, 0.18))
                } else {
                    // Bay C: Tall server cabinet + solitary anomalous watch CRT + generous negative space
                    const cabX = bx - 54
                    const cabY = H * 0.28
                    this.drawPipe3D(g, cabX + 20, 0, cabY, 8, false, layer.color, rimRGB)
                    this.drawBox3D(g, cabX, cabY, 74, H * 0.87 - cabY, 11, 4, layer.color, rimRGB, 0.17, inkCol)
                    this.drawRecessedBay(g, cabX + 10, cabY + 14, 54, H * 0.87 - cabY - 28, 4, layer.color, shadeRGB, null, 0, rimRGB)
                    for (let ly = cabY + 24; ly < H * 0.80; ly += 20) {
                        g.fillStyle = "rgba(3, 5, 9, 0.55)"
                        g.fillRect(cabX + 15, ly, 44, 6)
                        g.fillStyle = this.rgb(ly % 40 < 20 ? accRGB : ambRGB, 0.65)
                        g.fillRect(cabX + 18, ly + 1.5, 5, 2.5)
                    }
                    // Adjacent vigilant CRT pedestal beside server cabinet
                    pushAndPaintCRT(bx + 36, H * 0.54, 66, 52, casingRGB, nextProg())
                    this.drawBox3D(g, bx + 54, H * 0.54 + 58, 30, H * 0.87 - (H * 0.54 + 58), 6, 0, layer.color, rimRGB, 0.14, inkCol)
                    this.drawCatenaryCable(g, cabX + 74, cabY + 42, bx + 54, H * 0.54 + 56, 20, darkerCol, 2.6, this.rgb(rimRGB, 0.20))
                }
            }
        } else if (kind === "obsWorkstations") {
            const rimRGB = layer.rim || [96, 154, 184]
            const cRim = layer.cableRim || [142, 188, 212]
            const deskTop = layer.deskTop || [25, 34, 48]
            const accRGB = layer.accent || [82, 218, 214]
            const ambRGB = layer.amber || [248, 194, 96]
            const alrRGB = layer.alert || [228, 86, 104]

            // Grounded operator deck plinth & continuous floor cable raceway conduit
            const floorY = H * 0.89
            this.drawBox3D(g, 0, floorY, period, H - floorY, 0, 4, layer.color, rimRGB, 0.16, inkCol)
            this.drawPipe3D(g, 0, floorY - 8, period, 8, true, layer.color, cRim)

            // Foreground structural vertical equipment columns & overhead cable gantry trusses
            const stations = Math.max(4, Math.round(period / 500))
            const slotW = period / stations
            for (let i = 0; i < stations; i++) {
                const sx = (i + 0.5) * slotW
                const isDesk = i % 2 === 0
                this.wrapped(sx, period, (xx) => {
                    if (isDesk) {
                        // Operator control desk with sturdy steel legs, CRT monitor, sloped keyboard, chair & tungsten lamp
                        const dw = 156
                        const dy = floorY - 56
                        this.drawBox3D(g, xx - dw * 0.45, dy + 8, 10, 48, 4, 0, layer.color, rimRGB, 0.14, inkCol)
                        this.drawBox3D(g, xx + dw * 0.45 - 10, dy + 8, 10, 48, 4, 0, layer.color, rimRGB, 0.14, inkCol)
                        this.drawBox3D(g, xx - dw * 0.5, dy, dw, 10, 8, 3, deskTop, rimRGB, 0.20, inkCol)

                        // Desk CRT monitor silhouette + subtle screen
                        const mw = 48, mh = 36
                        this.drawBox3D(g, xx - 38, dy - mh - 10, mw + 10, mh + 10, 8, 3, deskTop, rimRGB, 0.18, inkCol)
                        this.paintCRTMonitorScreen(g, xx - 33, dy - mh - 5, mw, mh - 2, (i * 3 + 8) % 12, accRGB, ambRGB, alrRGB, rand)

                        // Sloped mechanical keyboard profile & coffee mug on right side of desk
                        this.paintRockFacet(
                            g,
                            [[xx + 16, dy], [xx + 52, dy], [xx + 48, dy - 6], [xx + 18, dy - 4]],
                            deskTop, rimRGB, layer.color, null, 0, detail, i * 29 + 5, rimRGB
                        )
                        this.drawBox3D(g, xx + 58, dy - 11, 8, 11, 3, 1, deskTop, rimRGB, 0.14)

                        // Clamped warm tungsten gooseneck desk lamp casting cozy amber cone
                        const lBaseX = xx - dw * 0.44
                        const lHeadX = xx - 42
                        const lHeadY = dy - 48
                        g.strokeStyle = darkerCol; g.lineWidth = 2.6
                        g.beginPath()
                        g.moveTo(lBaseX, dy)
                        g.quadraticCurveTo(lBaseX - 6, dy - 38, lHeadX, lHeadY)
                        g.stroke()
                        const lampGrad = g.createLinearGradient(lHeadX, lHeadY, lHeadX + 18, dy + 4)
                        lampGrad.addColorStop(0, this.rgb(ambRGB, 0.24))
                        lampGrad.addColorStop(1, this.rgb(ambRGB, 0))
                        g.fillStyle = lampGrad
                        g.beginPath()
                        g.moveTo(lHeadX - 4, lHeadY + 4)
                        g.lineTo(lHeadX + 6, lHeadY + 4)
                        g.lineTo(lHeadX + 46, dy)
                        g.lineTo(lHeadX - 24, dy)
                        g.closePath()
                        g.fill()
                        g.fillStyle = this.rgb(ambRGB, 0.90)
                        g.fillRect(lHeadX - 3, lHeadY + 1, 7, 3)

                        // Empty angled rolling operator chair beside desk (adds eerie human absence)
                        const chX = xx + 36
                        this.drawBox3D(g, chX - 3, floorY - 34, 6, 34, 2, 0, layer.color, rimRGB, 0.12)
                        this.drawBox3D(g, chX - 18, floorY - 38, 34, 7, 5, 2, deskTop, rimRGB, 0.14, inkCol)
                        this.drawBox3D(g, chX + 12, floorY - 76, 8, 40, 4, 2, deskTop, rimRGB, 0.14, inkCol)

                        // Hanging umbilical cables connecting overhead junction truss cleanly down to desk rear
                        this.drawCatenaryCable(g, xx - dw * 0.56, 0, xx - 18, dy + 4, 42, darkerCol, 3.0, this.rgb(cRim, 0.24))
                        this.drawCatenaryCable(g, xx + dw * 0.25, dy + 8, xx + 72, floorY - 8, 12, darkerCol, 2.4, this.rgb(accRGB, 0.18))
                    } else {
                        // Tall dark steel foreground patch cabinet & vertical cable riser pillar
                        const rw = 52
                        this.drawBox3D(g, xx - rw * 0.5, 0, rw, floorY, 11, 0, layer.color, rimRGB, 0.16, inkCol)
                        this.drawRecessedBay(g, xx - rw * 0.30, H * 0.22, rw * 0.60, H * 0.44, 4, layer.color, [6, 10, 16], accRGB, 0.08, rimRGB)
                        for (let py = H * 0.28; py < H * 0.62; py += 24) {
                            g.fillStyle = this.rgb(py % 48 < 24 ? accRGB : ambRGB, 0.52)
                            g.fillRect(xx - rw * 0.20, py, 6, 2.5)
                        }
                        // Patch cable loops anchored on rack flank
                        this.drawCatenaryCable(g, xx + rw * 0.45, H * 0.36, xx + rw * 0.45, H * 0.54, 18, darkerCol, 2.6, this.rgb(cRim, 0.22))
                    }
                })
            }
        }

        if (layer.mist && kind !== "forestRidge" && kind !== "pineLine" && kind !== "cavernArch" && kind !== "industrialSkyline" && kind !== "ancientSpires" && kind !== "pavilionVista") {
            this.drawMistBand(g, period, H, H * 0.50, H * 0.94, layer.mist)
        }
        this._layerDetail = 0.78
        return c
    },

    // =========================================================================
    // 25 DISTINCT PAINTERLY MATERIAL FAMILIES & DYNAMIC TEXTURE REGISTRY
    // =========================================================================
    materialConfigs: {
        stone: {
            family: "stone",
            shades: [[56, 61, 68], [64, 70, 78], [73, 80, 89]],
            edge: "#768290",
            blockEdges: ["#181c22", "#1c2028", "#21262f"],
            fallbackHex: "#40464e",
        },
        warmStone: {
            family: "stone",
            shades: [[76, 68, 60], [86, 76, 67], [96, 86, 76]],
            edge: "#a29280",
            blockEdges: ["#231e19", "#29231d", "#302922"],
            fallbackHex: "#564c43",
        },
        mossStone: {
            family: "stone",
            shades: [[56, 67, 58], [64, 77, 66], [73, 88, 75]],
            edge: "#849e84",
            blockEdges: ["#182018", "#1d271d", "#222f22"],
            fallbackHex: "#404d42",
        },
        metal: {
            family: "metal",
            shades: [[52, 62, 74], [60, 71, 85], [68, 80, 96]],
            edge: "#7c8ea4",
            blockEdges: ["#161c24", "#1a212a", "#1f2732"],
            fallbackHex: "#3c4755",
        },
        industrialMetal: {
            family: "metal",
            shades: [[46, 50, 56], [53, 58, 65], [61, 67, 75]],
            edge: "#727b88",
            blockEdges: ["#13161b", "#171a20", "#1b1f26"],
            fallbackHex: "#353a41",
        },
        bronzeMetal: {
            family: "metal",
            shades: [[66, 56, 48], [75, 63, 54], [84, 71, 61]],
            edge: "#9c856e",
            blockEdges: ["#211b16", "#27201a", "#2e261f"],
            fallbackHex: "#4b3f36",
        },
        paintedMetal: {
            family: "paintedMetal",
            shades: [[52, 72, 92], [58, 80, 102], [64, 88, 112]],
            edge: "#88adc8",
            blockEdges: ["#15212d", "#192634", "#1d2d3d"],
            fallbackHex: "#3a5066",
        },
        unpaintedMetal: {
            family: "unpaintedMetal",
            shades: [[64, 68, 72], [72, 76, 81], [80, 84, 89]],
            edge: "#98a0a8",
            blockEdges: ["#1b1d20", "#202326", "#262a2e"],
            fallbackHex: "#484c51",
        },
        rustedMetal: {
            family: "rustedMetal",
            shades: [[74, 52, 42], [84, 58, 46], [94, 64, 50]],
            edge: "#ad7c62",
            blockEdges: ["#281a14", "#2e1f17", "#36241b"],
            fallbackHex: "#543a2e",
        },
        brushedSteel: {
            family: "brushedSteel",
            shades: [[74, 84, 96], [83, 94, 107], [92, 104, 118]],
            edge: "#b2c2d4",
            blockEdges: ["#1f252c", "#242b33", "#2b333c"],
            fallbackHex: "#535e6b",
        },
        paintedIndustrial: {
            family: "paintedIndustrial",
            shades: [[68, 66, 54], [76, 74, 60], [84, 82, 66]],
            edge: "#baa472",
            blockEdges: ["#23221a", "#29281f", "#302e24"],
            fallbackHex: "#4c4a3c",
        },
        ice: {
            family: "ice",
            shades: [[66, 94, 118], [76, 107, 134], [87, 121, 150]],
            edge: "#98c4e0",
            blockEdges: ["#203547", "#263f54", "#2c4860"],
            fallbackHex: "#4c6b86",
        },
        concrete: {
            family: "concrete",
            shades: [[62, 66, 72], [70, 75, 82], [79, 84, 92]],
            edge: "#7a828c",
            blockEdges: ["#1b1e23", "#202328", "#25292f"],
            fallbackHex: "#464b52",
        },
        cleanConcrete: {
            family: "concrete",
            shades: [[82, 92, 98], [91, 102, 108], [100, 112, 118]],
            edge: "#a6b6be",
            blockEdges: ["#22292f", "#272f36", "#2c363e"],
            fallbackHex: "#5b666c",
        },
        mossConcrete: {
            family: "concrete",
            shades: [[54, 65, 58], [62, 74, 66], [70, 84, 74]],
            edge: "#7e9684",
            blockEdges: ["#18201a", "#1d2720", "#222e25"],
            fallbackHex: "#3e4a42",
        },
        roughConcrete: {
            family: "roughConcrete",
            shades: [[66, 65, 62], [75, 73, 69], [84, 82, 77]],
            edge: "#908d84",
            blockEdges: ["#1e1e1c", "#242320", "#2a2926"],
            fallbackHex: "#4b4945",
        },
        polishedConcrete: {
            family: "polishedConcrete",
            shades: [[84, 88, 92], [93, 98, 103], [102, 108, 114]],
            edge: "#b4bec6",
            blockEdges: ["#262a2e", "#2b3035", "#32373d"],
            fallbackHex: "#5d6267",
        },
        ceramic: {
            family: "ceramic",
            shades: [[90, 98, 102], [98, 106, 110], [106, 114, 118]],
            edge: "#c0ccd2",
            blockEdges: ["#293136", "#30383e", "#374046"],
            fallbackHex: "#626a6e",
        },
        glass: {
            family: "glass",
            shades: [[46, 78, 98], [54, 88, 110], [62, 98, 122]],
            edge: "#98d4ea",
            blockEdges: ["#162c3a", "#1a3444", "#1f3d50"],
            fallbackHex: "#36586e",
        },
        frostedGlass: {
            family: "frostedGlass",
            shades: [[74, 104, 114], [83, 114, 124], [92, 124, 134]],
            edge: "#b4dae4",
            blockEdges: ["#233a42", "#29434c", "#2f4d57"],
            fallbackHex: "#53727c",
        },
        rubber: {
            family: "rubber",
            shades: [[38, 42, 46], [44, 49, 54], [50, 56, 62]],
            edge: "#626a74",
            blockEdges: ["#111316", "#15171b", "#1a1d22"],
            fallbackHex: "#2c3136",
        },
        insulation: {
            family: "insulation",
            shades: [[86, 74, 52], [96, 83, 58], [106, 92, 64]],
            edge: "#c6af7e",
            blockEdges: ["#2b2316", "#32291a", "#3a301e"],
            fallbackHex: "#60533a",
        },
        organic: {
            family: "organic",
            shades: [[56, 74, 52], [64, 84, 58], [72, 94, 65]],
            edge: "#8eb07c",
            blockEdges: ["#192417", "#1e2c1c", "#243421"],
            fallbackHex: "#40543a",
        },
        energyStructure: {
            family: "energyStructure",
            shades: [[40, 46, 68], [46, 54, 79], [52, 62, 90]],
            edge: "#7bbce8",
            blockEdges: ["#131829", "#171e32", "#1c253d"],
            fallbackHex: "#2e364f",
        },
        fabric: {
            family: "fabric",
            shades: [[62, 70, 78], [70, 78, 87], [78, 87, 96]],
            edge: "#96a2b0",
            blockEdges: ["#1c2128", "#21272f", "#272e38"],
            fallbackHex: "#464e57",
        },
    },

    // Central dynamic texture registry: deduplicated caching, incremental async queue,
    // generation-guarded cancellation, LRU eviction & explicit canvas disposal
    textureRegistry: {
        entries: new Map(),
        pending: new Map(),
        queue: [],
        activeIdleHandle: null,
        totalBytes: 0,
        maxBytes: 24 * 1024 * 1024, // 24 MB budget for tile caches

        tileSizeForQuality(quality) {
            if (quality === "low") return 128
            if (quality === "medium") return 192
            return 256
        },

        touch(key, entry) {
            this.entries.delete(key)
            entry.lastUsed = Date.now()
            this.entries.set(key, entry)
        },

        get(key) {
            const entry = this.entries.get(key)
            if (!entry) return null
            this.touch(key, entry)
            return entry.canvas
        },

        set(key, canvas) {
            if (!canvas) return null
            const existing = this.entries.get(key)
            if (existing) {
                this.totalBytes -= existing.bytes
                this.entries.delete(key)
            }
            const bytes = (canvas.width || 256) * (canvas.height || 256) * 4
            const entry = { key, canvas, bytes, lastUsed: Date.now() }
            this.entries.set(key, entry)
            this.totalBytes += bytes
            this.evictIfNeeded()
            return canvas
        },

        evictIfNeeded(protectPrefix = "") {
            for (const [key, entry] of this.entries) {
                if (this.totalBytes <= this.maxBytes) break
                if (protectPrefix && key.startsWith(protectPrefix)) continue
                this.totalBytes -= entry.bytes
                if (entry.canvas) {
                    entry.canvas.width = 0
                    entry.canvas.height = 0
                }
                this.entries.delete(key)
            }
        },

        getOrLoad(key, buildFn) {
            const hit = this.get(key)
            if (hit) return hit
            if (this.pending.has(key)) return this.pending.get(key)
            let result = null
            try {
                result = buildFn()
                if (result) this.set(key, result)
            } catch (err) {
                result = null
            }
            return result
        },

        cancelPending() {
            this.queue.length = 0
            this.pending.clear()
            if (this.activeIdleHandle !== null) {
                if (typeof cancelIdleCallback === "function" && this.activeIdleHandle.type === "idle") {
                    cancelIdleCallback(this.activeIdleHandle.id)
                } else if (this.activeIdleHandle.type === "timeout") {
                    clearTimeout(this.activeIdleHandle.id)
                }
                this.activeIdleHandle = null
            }
        },

        scheduleBatch(items, generationId, onItemReady) {
            if (!items || !items.length) return
            for (const item of items) {
                if (!this.queue.some(q => q.key === item.key && q.generationId === generationId)) {
                    this.queue.push({ ...item, generationId })
                }
            }
            if (this.activeIdleHandle !== null) return
            const step = (deadline) => {
                this.activeIdleHandle = null
                if (generationId !== levelBackdrop._generationId || levelBackdrop.isOff) {
                    this.queue.length = 0
                    return
                }
                const start = Date.now()
                while (this.queue.length) {
                    const next = this.queue.shift()
                    if (!next || next.generationId !== levelBackdrop._generationId) continue
                    const canvas = this.getOrLoad(next.key, next.build)
                    if (canvas && onItemReady) onItemReady(next, canvas)
                    const timeLeft = deadline && typeof deadline.timeRemaining === "function" ? deadline.timeRemaining() : (8 - (Date.now() - start))
                    if (timeLeft < 2 || (Date.now() - start) >= 6) break
                }
                if (this.queue.length && generationId === levelBackdrop._generationId && !levelBackdrop.isOff) {
                    this._enqueue(step)
                }
            }
            this._enqueue(step)
        },

        _enqueue(fn) {
            if (typeof requestIdleCallback === "function") {
                this.activeIdleHandle = { type: "idle", id: requestIdleCallback(fn, { timeout: 60 }) }
            } else {
                this.activeIdleHandle = { type: "timeout", id: setTimeout(() => fn(null), 12) }
            }
        },

        disposeAll() {
            this.cancelPending()
            for (const entry of this.entries.values()) {
                if (entry.canvas) {
                    entry.canvas.width = 0
                    entry.canvas.height = 0
                }
            }
            this.entries.clear()
            this.totalBytes = 0
        },
    },

    buildFallbackTile(material, shadeIdx) {
        const cfg = this.materialConfigs[material] || this.materialConfigs.stone
        const base = cfg.shades[shadeIdx % cfg.shades.length]
        const S = 32
        const c = this.makeCanvas(S, S)
        const g = c.getContext("2d")
        if (g) {
            g.fillStyle = this.rgb(base, 1)
            g.fillRect(0, 0, S, S)
        }
        return c
    },

    // Reusable typed-array scratchpad for seamless periodic heightfield + normal-map synthesis
    _synthBufs: null,
    _getSynthBufs(N) {
        if (!this._synthBufs || this._synthBufs.N < N) {
            this._synthBufs = {
                N,
                H: new Float32Array(N),
                AO: new Float32Array(N),
                R: new Float32Array(N),
                G: new Float32Array(N),
                B: new Float32Array(N),
                nA: new Float32Array(N),
                nB: new Float32Array(N),
                wD1: new Float32Array(N),
                wD2: new Float32Array(N),
                wCid: new Float32Array(N),
            }
        }
        return this._synthBufs
    },
    _ihash(ix, iy, seed) {
        let h = (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0
        h = Math.imul(h ^ (h >>> 13), 1274126177)
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296
    },
    _fillPeriodicFbm(out, S, octaves, seed, anisoX = 1, anisoY = 1) {
        out.fill(0, 0, S * S)
        let amp = 0.5
        let norm = 0
        const rowIy0 = new Int32Array(S)
        const rowIy1 = new Int32Array(S)
        const rowSy = new Float32Array(S)
        const colIx0 = new Int32Array(S)
        const colIx1 = new Int32Array(S)
        const colSx = new Float32Array(S)
        for (let o = 0; o < octaves.length; o++) {
            const fBase = octaves[o]
            const fx = Math.max(2, Math.round(fBase * anisoX))
            const fy = Math.max(2, Math.round(fBase * anisoY))
            const oSeed = seed + o * 977
            const grid = new Float32Array(fx * fy)
            for (let gy = 0; gy < fy; gy++) {
                const gRow = gy * fx
                for (let gx = 0; gx < fx; gx++) {
                    grid[gRow + gx] = this._ihash(gx, gy, oSeed)
                }
            }
            for (let y = 0; y < S; y++) {
                const gy = (y / S) * fy
                const fiy = Math.floor(gy)
                const iy0 = fiy % fy
                const ty = gy - fiy
                rowIy0[y] = iy0 * fx
                rowIy1[y] = ((iy0 + 1) % fy) * fx
                rowSy[y] = ty * ty * ty * (ty * (ty * 6 - 15) + 10)
            }
            for (let x = 0; x < S; x++) {
                const gx = (x / S) * fx
                const fix = Math.floor(gx)
                const ix0 = fix % fx
                const tx = gx - fix
                colIx0[x] = ix0
                colIx1[x] = (ix0 + 1) % fx
                colSx[x] = tx * tx * tx * (tx * (tx * 6 - 15) + 10)
            }
            for (let y = 0; y < S; y++) {
                const r0 = rowIy0[y], r1 = rowIy1[y], sy = rowSy[y]
                const rowOff = y * S
                for (let x = 0; x < S; x++) {
                    const c0 = colIx0[x], c1 = colIx1[x], sx = colSx[x]
                    const v00 = grid[r0 + c0]
                    const v10 = grid[r0 + c1]
                    const v01 = grid[r1 + c0]
                    const v11 = grid[r1 + c1]
                    const nx0 = v00 + (v10 - v00) * sx
                    const nx1 = v01 + (v11 - v01) * sx
                    out[rowOff + x] += (nx0 + (nx1 - nx0) * sy) * amp
                }
            }
            norm += amp
            amp *= 0.5
        }
        const inv = 1 / (norm || 1)
        const total = S * S
        for (let i = 0; i < total; i++) out[i] *= inv
    },
    _fillPeriodicWorley(d1Out, d2Out, cidOut, S, grid, seed, warpArr = null, warpAmt = 0, anisoX = 1, anisoY = 1) {
        const px = new Float32Array(grid * grid)
        const py = new Float32Array(grid * grid)
        for (let gy = 0; gy < grid; gy++) {
            for (let gx = 0; gx < grid; gx++) {
                const idx = gy * grid + gx
                px[idx] = gx + 0.14 + 0.72 * this._ihash(gx, gy, seed)
                py[idx] = gy + 0.14 + 0.72 * this._ihash(gx + 31, gy + 17, seed + 53)
            }
        }
        const scale = grid / S
        const qShift = S >> 2
        const invGridSq = 1 / (grid * grid)
        const hasWarp = !!(warpArr && warpAmt > 0)
        for (let y = 0; y < S; y++) {
            const baseV = y * scale
            const rowOff = y * S
            const warpRowOff = ((y + qShift) % S) * S
            for (let x = 0; x < S; x++) {
                const idx = rowOff + x
                let u = x * scale
                let v = baseV
                if (hasWarp) {
                    u += (warpArr[idx] - 0.5) * warpAmt
                    v += (warpArr[warpRowOff + ((x + qShift) % S)] - 0.5) * warpAmt
                    if (u < 0) u += grid; else if (u >= grid) u -= grid
                    if (v < 0) v += grid; else if (v >= grid) v -= grid
                }
                const cx = u | 0
                const cy = v | 0
                let d1Sq = 999
                let d2Sq = 999
                let bestCid = 0
                for (let oy = -1; oy <= 1; oy++) {
                    let wy = cy + oy
                    let wrapY = 0
                    if (wy < 0) { wy += grid; wrapY = -grid }
                    else if (wy >= grid) { wy -= grid; wrapY = grid }
                    const cRow = wy * grid
                    for (let ox = -1; ox <= 1; ox++) {
                        let wx = cx + ox
                        let wrapX = 0
                        if (wx < 0) { wx += grid; wrapX = -grid }
                        else if (wx >= grid) { wx -= grid; wrapX = grid }
                        const cIdx = cRow + wx
                        const dx = (px[cIdx] + wrapX - u) * anisoX
                        const dy = (py[cIdx] + wrapY - v) * anisoY
                        const dSq = dx * dx + dy * dy
                        if (dSq < d1Sq) {
                            d2Sq = d1Sq
                            d1Sq = dSq
                            bestCid = cIdx
                        } else if (dSq < d2Sq) {
                            d2Sq = dSq
                        }
                    }
                }
                d1Out[idx] = Math.sqrt(d1Sq)
                d2Out[idx] = Math.sqrt(d2Sq)
                if (cidOut) cidOut[idx] = bestCid * invGridSq
            }
        }
    },

    buildMaterialTile(material, shadeIdx, seedBase) {
        const S = this.textureRegistry.tileSizeForQuality(this.textureQuality)
        const cacheKey = `${material}|${shadeIdx}|${S}`
        const cached = this.textureRegistry.get(cacheKey)
        if (cached && cached.width > 0 && cached.height > 0) return cached

        const cfg = this.materialConfigs[material] || this.materialConfigs.stone
        const family = cfg.family || material
        const base = cfg.shades[shadeIdx % cfg.shades.length]
        const dark = this.mix(base, [8, 11, 15], 0.54)
        const darker = this.mix(base, [3, 5, 8], 0.78)
        const light = this.mix(base, [242, 244, 246], 0.34)
        const bright = this.mix(base, [252, 253, 255], 0.58)

        const c = this.makeCanvas(S, S)
        const g = c.getContext("2d")
        if (!g || !g.createImageData) return this.buildFallbackTile(material, shadeIdx)

        const N = S * S
        const bufs = this._getSynthBufs(N)
        const H = bufs.H
        const AO = bufs.AO
        const R = bufs.R
        const G = bufs.G
        const B = bufs.B
        const nA = bufs.nA
        const nB = bufs.nB
        const wD1 = bufs.wD1
        const wD2 = bufs.wD2
        const wCid = bufs.wCid

        const seed = this.hash(`${seedBase}|${material}|${shadeIdx}|v4`) | 0
        const rand = this.rng(seed >>> 0)
        H.fill(0.5, 0, N)
        AO.fill(1.0, 0, N)
        R.fill(base[0], 0, N)
        G.fill(base[1], 0, N)
        B.fill(base[2], 0, N)

        const smoothstep = (e0, e1, x) => {
            const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0 || 1e-6)))
            return t * t * (3 - 2 * t)
        }
        const wrapDist = (a, b) => {
            const d = Math.abs(a - b)
            return d > 0.5 ? 1 - d : d
        }
        const tau = Math.PI * 2

        let bumpStrength = 2.4
        let diffStrength = 0.32
        let specStrength = 0.0
        let specPow = 12
        let aoStrength = 0.72
        let grainAmp = 3.2

        if (family === "stone") {
            this._fillPeriodicFbm(nA, S, [4, 8, 16, 32], seed)
            this._fillPeriodicFbm(nB, S, [8, 20, 48], seed + 71)
            this._fillPeriodicWorley(wD1, wD2, wCid, S, 5, seed + 131, nA, 0.35, 1.0, 1.0)
            // Variable running-bond masonry courses (non-uniform stone lengths, organic mortar warp)
            const rowEdges = [0, 0.24, 0.50, 0.73, 1.0]
            const rowBreaks = [
                [0.06, 0.44, 0.77],
                [0.21, 0.58, 0.89],
                [0.12, 0.51],
                [0.32, 0.68, 0.94],
            ]
            const isMoss = material === "mossStone"
            const isWarm = material === "warmStone"
            bumpStrength = 3.2
            diffStrength = 0.36
            aoStrength = 0.76
            grainAmp = 4.2

            for (let y = 0; y < S; y++) {
                const v0 = y / S
                const rowOff = y * S
                for (let x = 0; x < S; x++) {
                    const i = rowOff + x
                    const u0 = x / S
                    const fbmA = nA[i]
                    const fbmB = nB[i]
                    const u = ((u0 + (fbmA - 0.5) * 0.022) % 1 + 1) % 1
                    const v = ((v0 + (fbmB - 0.5) * 0.018) % 1 + 1) % 1

                    let rIdx = 0
                    for (let r = 0; r < 4; r++) {
                        if (v >= rowEdges[r] && v < rowEdges[r + 1]) { rIdx = r; break }
                    }
                    const rTop = rowEdges[rIdx]
                    const rBot = rowEdges[rIdx + 1]
                    const dHoriz = Math.min(v - rTop, rBot - v)

                    const breaks = rowBreaks[rIdx]
                    let dVert = 1
                    let colIdx = 0
                    for (let k = 0; k < breaks.length; k++) {
                        const d = wrapDist(u, breaks[k])
                        if (d < dVert) dVert = d
                        if (u >= breaks[k]) colIdx = k + 1
                    }
                    if (colIdx >= breaks.length) colIdx = 0
                    const edgeDist = Math.min(dHoriz, dVert)

                    // Mortar joint recess + beveled chiseled stone edge
                    const mortar = 1 - smoothstep(0.008, 0.022, edgeDist)
                    const bevel = smoothstep(0.014, 0.048, edgeDist)
                    const stoneHash = this._ihash(colIdx + rIdx * 7, rIdx + shadeIdx * 3, seed + 19)

                    // Sedimentary bedding striations & mineral pitting inside stone face
                    const strata = Math.sin(v * tau * 14 + fbmA * 5.2 + stoneHash * 6) * 0.5 + 0.5
                    const pit = nB[i] < 0.24 ? (0.24 - nB[i]) * 2.2 : 0
                    const crackDist = wD2[i] - wD1[i]
                    const crack = (wCid[i] < 0.48 && crackDist < 0.045) ? (1 - crackDist / 0.045) * 0.42 : 0

                    let hVal = 0.22 + bevel * (0.50 + (fbmA - 0.5) * 0.20 + (strata - 0.5) * 0.09 + (fbmB - 0.5) * 0.14 - pit * 0.22) - crack * 0.30
                    AO[i] = Math.max(0.24, (1 - mortar * 0.52) * (1 - crack * 0.55) * (0.90 + bevel * 0.10))

                    const toneShift = (stoneHash - 0.5) * 0.20 + (fbmA - 0.5) * 0.24 + (strata - 0.5) * 0.09
                    let rCol = base[0] * (1 + toneShift)
                    let gCol = base[1] * (1 + toneShift * (isWarm ? 0.94 : 1.0))
                    let bCol = base[2] * (1 + toneShift * (isWarm ? 0.82 : 1.02))

                    if (mortar > 0.12) {
                        const mt = mortar * 0.52
                        rCol = rCol * (1 - mt) + darker[0] * mt
                        gCol = gCol * (1 - mt) + darker[1] * mt
                        bCol = bCol * (1 - mt) + darker[2] * mt
                    }
                    if (crack > 0.05) {
                        rCol = rCol * (1 - crack * 0.65) + darker[0] * (crack * 0.65)
                        gCol = gCol * (1 - crack * 0.65) + darker[1] * (crack * 0.65)
                        bCol = bCol * (1 - crack * 0.65) + darker[2] * (crack * 0.65)
                    }
                    if (isMoss) {
                        const ledgeProx = Math.max(mortar * 0.85, 1 - smoothstep(0.015, 0.085, dHoriz))
                        const mossMask = smoothstep(0.46, 0.70, fbmA * 0.65 + fbmB * 0.35 + ledgeProx * 0.34)
                        if (mossMask > 0.02) {
                            const mR = 54 + fbmB * 44
                            const mG = 102 + fbmA * 56
                            const mB = 48 + fbmB * 30
                            rCol = rCol * (1 - mossMask) + mR * mossMask
                            gCol = gCol * (1 - mossMask) + mG * mossMask
                            bCol = bCol * (1 - mossMask) + mB * mossMask
                            hVal += mossMask * 0.08
                        }
                    }
                    H[i] = Math.max(0, Math.min(1, hVal))
                    R[i] = rCol; G[i] = gCol; B[i] = bCol
                }
            }
        } else if (family === "metal" || family === "paintedMetal" || family === "unpaintedMetal" || family === "rustedMetal" || family === "brushedSteel" || family === "paintedIndustrial") {
            const isPainted = family === "paintedMetal" || family === "paintedIndustrial"
            const isRust = family === "rustedMetal"
            const isBrushed = family === "brushedSteel" || family === "unpaintedMetal"
            const isBronze = material === "bronzeMetal"
            const isHeavy = material === "industrialMetal" || isBronze || isRust || family === "paintedIndustrial"

            // Subtle machined grain (reserve linear grain for brushedSteel only)
            if (family === "brushedSteel") {
                this._fillPeriodicFbm(nA, S, [10, 26, 64], seed, 0.45, 2.2)
            } else {
                this._fillPeriodicFbm(nA, S, [8, 22, 52], seed, 0.85, 1.25)
            }
            this._fillPeriodicFbm(nB, S, [4, 10, 24], seed + 43, 1.0, 1.0)
            if (isRust) this._fillPeriodicWorley(wD1, wD2, wCid, S, 6, seed + 109, nB, 0.42)

            bumpStrength = isHeavy ? 2.8 : 2.2
            diffStrength = isBrushed ? 0.34 : 0.30
            specStrength = isRust ? 0.06 : (isPainted ? 0.16 : (isBrushed ? 0.28 : 0.20))
            specPow = isBrushed ? 18 : 14
            aoStrength = 0.74
            grainAmp = isRust ? 4.4 : 2.2

            const rowYs = [0, 1 / 3, 2 / 3, 1]
            const colBreaks = [[0.08, 0.56], [0.28, 0.74], [0.16, 0.64]]
            // Precompute corner rivet positions near seams
            const rivets = []
            for (let r = 0; r < 3; r++) {
                const yTop = rowYs[r] + 0.036
                const yBot = rowYs[r + 1] - 0.036
                for (const bx of colBreaks[r]) {
                    for (const dx of [-0.032, 0.032]) {
                        const rx = ((bx + dx) % 1 + 1) % 1
                        rivets.push([rx, yTop], [rx, yBot])
                    }
                }
            }

            for (let y = 0; y < S; y++) {
                const v = y / S
                const rowOff = y * S
                let rIdx = 0
                if (v >= rowYs[2]) rIdx = 2
                else if (v >= rowYs[1]) rIdx = 1
                const dHoriz = Math.min(v - rowYs[rIdx], rowYs[rIdx + 1] - v)
                const breaks = colBreaks[rIdx]

                for (let x = 0; x < S; x++) {
                    const i = rowOff + x
                    const u = x / S
                    let dVert = 1
                    let colIdx = 0
                    for (let k = 0; k < breaks.length; k++) {
                        const d = wrapDist(u, breaks[k])
                        if (d < dVert) dVert = d
                        if (u >= breaks[k]) colIdx = k + 1
                    }
                    if (colIdx >= breaks.length) colIdx = 0
                    const edgeDist = Math.min(dHoriz, dVert)

                    const seam = 1 - smoothstep(0.004, 0.014, edgeDist)
                    const bevel = smoothstep(0.010, 0.028, edgeDist)
                    const plateSeed = this._ihash(colIdx + rIdx * 5, rIdx + shadeIdx, seed + 11)
                    const brush = (nA[i] - 0.5) * (family === "brushedSteel" ? 0.16 : 0.11)
                    const macro = (nB[i] - 0.5) * 0.18

                    let hVal = 0.28 + bevel * 0.40 + brush * 0.32 + macro * 0.16
                    let aoVal = (1 - seam * 0.54) * (0.92 + bevel * 0.08)

                    const plateTint = (plateSeed - 0.5) * 0.10
                    const ton = 1 + plateTint + brush * (isBrushed ? 0.62 : 0.42) + macro * 0.68
                    let rCol = base[0] * ton
                    let gCol = base[1] * ton
                    let bCol = base[2] * ton

                    if (isHeavy && !isPainted && dHoriz < 0.05 && dVert < 0.05) {
                        for (let rv = 0; rv < rivets.length; rv += 2) {
                            const rdx = wrapDist(u, rivets[rv][0])
                            if (rdx >= 0.015) continue
                            const rdy = wrapDist(v, rivets[rv][1])
                            if (rdy >= 0.015) continue
                            const d2 = rdx * rdx + rdy * rdy
                            if (d2 < 0.00022) {
                                const d = Math.sqrt(d2)
                                if (d < 0.009) {
                                    const dome = Math.sqrt(Math.max(0, 1 - (d / 0.009) * (d / 0.009)))
                                    hVal = Math.max(hVal, 0.58 + dome * 0.14)
                                    rCol = rCol * 0.82 + light[0] * 0.18
                                    gCol = gCol * 0.82 + light[1] * 0.18
                                    bCol = bCol * 0.82 + light[2] * 0.18
                                } else {
                                    const ring = smoothstep(0.009, 0.015, d)
                                    aoVal *= 0.72 + 0.28 * ring
                                }
                            }
                        }
                    }

                    if (isPainted) {
                        // Subtle edge paint wear revealing bare brushed steel underneath
                        const chipZone = (1 - smoothstep(0.010, 0.045, edgeDist)) * nB[i]
                        if (chipZone > 0.50) {
                            const chip = smoothstep(0.50, 0.68, chipZone) * 0.75
                            const bare = 104 + brush * 60
                            rCol = rCol * (1 - chip) + bare * chip
                            gCol = gCol * (1 - chip) + (bare + 4) * chip
                            bCol = bCol * (1 - chip) + (bare + 10) * chip
                            hVal -= chip * 0.07
                        }
                    }

                    if (isRust) {
                        const seamBoost = (1 - smoothstep(0.01, 0.14, edgeDist)) * 0.26
                        const rustFactor = smoothstep(0.42, 0.72, nB[i] * 0.76 + (1 - wD1[i]) * 0.22 + seamBoost)
                        if (rustFactor > 0.02) {
                            const flake = wD2[i] - wD1[i]
                            const oxR = 138 + nA[i] * 38 - flake * 30
                            const oxG = 62 + nA[i] * 24 - flake * 18
                            const oxB = 34 + nA[i] * 14
                            rCol = rCol * (1 - rustFactor) + oxR * rustFactor
                            gCol = gCol * (1 - rustFactor) + oxG * rustFactor
                            bCol = bCol * (1 - rustFactor) + oxB * rustFactor
                            hVal += rustFactor * ((nB[i] - 0.45) * 0.26)
                            aoVal *= 1 - rustFactor * 0.18
                        }
                    } else if (isBronze && seam > 0.08) {
                        // Subtle verdigris patina in bronze seams
                        const patina = seam * smoothstep(0.45, 0.75, nB[i])
                        rCol = rCol * (1 - patina * 0.5) + 74 * (patina * 0.5)
                        gCol = gCol * (1 - patina * 0.5) + 128 * (patina * 0.5)
                        bCol = bCol * (1 - patina * 0.5) + 112 * (patina * 0.5)
                    }

                    if (seam > 0.10) {
                        const sm = seam * 0.48
                        rCol = rCol * (1 - sm) + darker[0] * sm
                        gCol = gCol * (1 - sm) + darker[1] * sm
                        bCol = bCol * (1 - sm) + darker[2] * sm
                    }

                    H[i] = Math.max(0, Math.min(1, hVal))
                    AO[i] = Math.max(0.16, aoVal)
                    R[i] = rCol; G[i] = gCol; B[i] = bCol
                }
            }
        } else if (family === "ice") {
            this._fillPeriodicFbm(nA, S, [4, 10, 24], seed)
            this._fillPeriodicFbm(nB, S, [14, 36], seed + 89, 1.4, 0.7)
            this._fillPeriodicWorley(wD1, wD2, wCid, S, 5, seed + 17, nA, 0.38)
            bumpStrength = 3.0
            diffStrength = 0.34
            specStrength = 0.34
            specPow = 20
            aoStrength = 0.56
            grainAmp = 2.0

            for (let i = 0; i < N; i++) {
                const ridge = 1 - smoothstep(0.0, 0.085, wD2[i] - wD1[i])
                const deepRidge = 1 - smoothstep(0.0, 0.025, wD2[i] - wD1[i])
                const facetTilt = (wCid[i] - 0.5) * 0.36
                const frost = smoothstep(0.54, 0.84, nA[i] * 0.65 + nB[i] * 0.35 + ridge * 0.35)
                const bubble = nB[i] > 0.84 ? (nB[i] - 0.84) * 5.0 : 0

                H[i] = Math.max(0, Math.min(1, 0.55 + facetTilt * 0.25 + ridge * 0.22 - deepRidge * 0.32 + nB[i] * 0.14))
                AO[i] = 1 - deepRidge * 0.45

                const depthShift = (0.5 - wD1[i]) * 0.22 + facetTilt * 0.55
                let rCol = base[0] * (1 + depthShift) + ridge * 68 + frost * 34 + bubble * 44
                let gCol = base[1] * (1 + depthShift) + ridge * 76 + frost * 36 + bubble * 48
                let bCol = base[2] * (1 + depthShift * 0.7) + ridge * 82 + frost * 32 + bubble * 50
                R[i] = rCol; G[i] = gCol; B[i] = bCol
            }
        } else if (family === "ceramic") {
            this._fillPeriodicFbm(nA, S, [6, 18, 44], seed)
            bumpStrength = 2.0
            diffStrength = 0.28
            specStrength = 0.20
            specPow = 18
            aoStrength = 0.52
            grainAmp = 1.6

            // Large staggered architectural porcelain cladding slabs with subtle flush hairline joints
            const rows = 2
            const cols = 3
            for (let y = 0; y < S; y++) {
                const v = (y / S) * rows
                const ty = Math.floor(v)
                const fv = v - ty
                const dv = Math.min(fv, 1 - fv)
                const rowOff = y * S
                for (let x = 0; x < S; x++) {
                    const i = rowOff + x
                    const u = (x / S) * cols + (ty & 1 ? 0.5 : 0)
                    const tx = Math.floor(u) % cols
                    const fu = u - Math.floor(u)
                    const edge = Math.min(Math.min(fu, 1 - fu), dv)
                    const grout = (1 - smoothstep(0.010, 0.026, edge)) * 0.56
                    const pillow = smoothstep(0.020, 0.11, edge)
                    const tileVar = (this._ihash(tx + ty * 3, ty, seed + 5) - 0.5) * 0.06
                    const speckle = (nA[i] - 0.5) * 0.07

                    H[i] = 0.26 + pillow * 0.62 + speckle * 0.05
                    AO[i] = 1 - grout * 0.44
                    const tTone = 1 + tileVar + speckle + (pillow - 0.5) * 0.04
                    R[i] = base[0] * (1 - grout) * tTone + darker[0] * grout
                    G[i] = base[1] * (1 - grout) * tTone + darker[1] * grout
                    B[i] = base[2] * (1 - grout) * tTone + darker[2] * grout
                }
            }
        } else if (family === "glass" || family === "frostedGlass") {
            const isFrosted = family === "frostedGlass"
            this._fillPeriodicFbm(nA, S, isFrosted ? [8, 22, 52] : [4, 10], seed)
            if (isFrosted) this._fillPeriodicWorley(wD1, wD2, wCid, S, 8, seed + 41, nA, 0.34)
            bumpStrength = isFrosted ? 2.0 : 2.2
            diffStrength = 0.26
            specStrength = isFrosted ? 0.16 : 0.34
            specPow = isFrosted ? 10 : 22
            aoStrength = 0.56
            grainAmp = isFrosted ? 2.4 : 1.3

            // Slim staggered architectural curtain-wall glazing (no heavy repeating '+' black bars)
            const rows = 2
            const colBreaks = [[0.18, 0.68], [0.42, 0.92]]
            for (let y = 0; y < S; y++) {
                const v = y / S
                const gy = v * rows
                const rIdx = Math.min(rows - 1, Math.floor(gy))
                const fy = gy - rIdx
                const dv = Math.min(fy, 1 - fy) / rows
                const breaks = colBreaks[rIdx]
                const rowOff = y * S
                for (let x = 0; x < S; x++) {
                    const i = rowOff + x
                    const u = x / S
                    let du = 1
                    for (let k = 0; k < breaks.length; k++) {
                        const d = wrapDist(u, breaks[k])
                        if (d < du) du = d
                    }
                    const edge = Math.min(du, dv)
                    const frame = (1 - smoothstep(0.012, 0.026, edge)) * 0.52
                    const innerBevel = smoothstep(0.022, 0.056, edge)

                    const diag = Math.sin((u * 1.0 + v * 0.5) * tau + nA[i] * 0.45)
                    const glintBand = smoothstep(0.45, 0.94, diag) * (isFrosted ? 0.18 : 0.34)
                    const frostFacet = isFrosted ? (nA[i] - 0.5) * 0.22 + (wCid[i] - 0.5) * 0.09 : (nA[i] - 0.5) * 0.09

                    H[i] = frame > 0.2 ? 0.72 - frame * 0.14 : (0.34 + innerBevel * 0.28 + (isFrosted ? frostFacet * 0.24 : glintBand * 0.12))
                    AO[i] = frame > 0.15 ? (0.86 - frame * 0.25) : (0.80 + innerBevel * 0.20)

                    let rCol = base[0] * (1 + frostFacet) + glintBand * (bright[0] - base[0])
                    let gCol = base[1] * (1 + frostFacet) + glintBand * (bright[1] - base[1])
                    let bCol = base[2] * (1 + frostFacet) + glintBand * (bright[2] - base[2])
                    if (frame > 0.04) {
                        rCol = rCol * (1 - frame) + darker[0] * frame
                        gCol = gCol * (1 - frame) + darker[1] * frame
                        bCol = bCol * (1 - frame) + darker[2] * frame
                    }
                    R[i] = rCol; G[i] = gCol; B[i] = bCol
                }
            }
        } else if (family === "rubber") {
            this._fillPeriodicFbm(nA, S, [16, 42, 80], seed)
            bumpStrength = 3.2
            diffStrength = 0.40
            specStrength = 0.05
            specPow = 8
            aoStrength = 0.72
            grainAmp = 2.6

            // Staggered raised industrial chevron/diamond tread lugs over matte vulcanized elastomer grain
            const reps = 8
            for (let y = 0; y < S; y++) {
                const v = (y / S) * reps
                const row = Math.floor(v)
                const fv = v - row - 0.5
                const rowOff = y * S
                for (let x = 0; x < S; x++) {
                    const i = rowOff + x
                    const u = (x / S) * reps + (row & 1 ? 0.5 : 0)
                    const fu = u - Math.floor(u) - 0.5
                    const rotA = Math.abs(fu + fv) * 0.707
                    const rotB = Math.abs(fu - fv) * 0.707
                    const lugDist = Math.max(rotA * 2.1, rotB * 0.88)
                    const lug = 1 - smoothstep(0.22, 0.38, lugDist)
                    const pebble = (nA[i] - 0.5) * 0.16

                    H[i] = 0.24 + lug * 0.58 + pebble * 0.35
                    AO[i] = 0.78 + lug * 0.22
                    const tone = 1 + pebble * 0.75 + (lug - 0.3) * 0.18
                    R[i] = base[0] * tone
                    G[i] = base[1] * tone
                    B[i] = base[2] * tone
                }
            }
        } else if (family === "insulation") {
            // Aerospace quilted Kapton/Mylar foil with pinched stitch diamonds + crinkled metallic facets
            this._fillPeriodicFbm(nA, S, [6, 16, 36], seed)
            this._fillPeriodicWorley(wD1, wD2, wCid, S, 7, seed + 61, nA, 0.35)
            bumpStrength = 3.0
            diffStrength = 0.38
            specStrength = 0.30
            specPow = 12
            aoStrength = 0.68
            grainAmp = 2.0

            const cells = 4
            for (let y = 0; y < S; y++) {
                const v = (y / S) * cells
                const rowOff = y * S
                for (let x = 0; x < S; x++) {
                    const i = rowOff + x
                    const u = (x / S) * cells
                    // Rotated diamond grid coordinates
                    const du = Math.abs(((u + v) % 1 + 1) % 1 - 0.5) * 2
                    const dv = Math.abs(((u - v) % 1 + 1) % 1 - 0.5) * 2
                    const seam = 1 - smoothstep(0.02, 0.10, Math.min(1 - du, 1 - dv))
                    const cushion = Math.sin((1 - du) * Math.PI * 0.5) * Math.sin((1 - dv) * Math.PI * 0.5)
                    const crinkle = (1 - Math.abs(wD2[i] - wD1[i]) * 2.4) * 0.18 + (nA[i] - 0.5) * 0.18

                    H[i] = Math.max(0, Math.min(1, 0.18 + cushion * 0.64 + crinkle * 0.42 - seam * 0.16))
                    AO[i] = 1 - seam * 0.58
                    const sheen = 0.88 + cushion * 0.24 + crinkle * 0.45
                    R[i] = base[0] * sheen * (1 - seam * 0.4)
                    G[i] = base[1] * sheen * (1 - seam * 0.4)
                    B[i] = base[2] * sheen * (1 - seam * 0.4)
                }
            }
        } else if (family === "organic") {
            // Deeply furrowed bark / fibrous living root + moss crevices
            this._fillPeriodicFbm(nA, S, [4, 8, 20, 48], seed, 1.8, 0.45)
            this._fillPeriodicFbm(nB, S, [6, 18], seed + 93)
            bumpStrength = 3.4
            diffStrength = 0.38
            aoStrength = 0.76
            grainAmp = 3.4

            for (let y = 0; y < S; y++) {
                const v = (y / S) * tau
                const rowOff = y * S
                for (let x = 0; x < S; x++) {
                    const i = rowOff + x
                    const u = (x / S) * tau
                    const warp = (nA[i] - 0.5) * 3.8 + (nB[i] - 0.5) * 1.4
                    const ridge = Math.abs(Math.sin(u * 5 + warp + Math.sin(v * 2) * 0.6))
                    const furrow = Math.pow(ridge, 0.62)
                    const moss = smoothstep(0.56, 0.78, nB[i] + (1 - furrow) * 0.28)

                    H[i] = 0.12 + furrow * 0.68 + (nA[i] - 0.5) * 0.18
                    AO[i] = 0.38 + furrow * 0.62
                    const tone = 0.72 + furrow * 0.44 + (nA[i] - 0.5) * 0.18
                    let rCol = base[0] * tone
                    let gCol = base[1] * tone
                    let bCol = base[2] * tone
                    if (moss > 0.02) {
                        rCol = rCol * (1 - moss) + 84 * moss
                        gCol = gCol * (1 - moss) + 148 * moss
                        bCol = bCol * (1 - moss) + 66 * moss
                    }
                    R[i] = rCol; G[i] = gCol; B[i] = bCol
                }
            }
        } else if (family === "energyStructure") {
            // Seamless truncated-square containment monolith: octagonal chamfered armor plates,
            // alternating circular field-coil recesses, and sapphire/gold 4-way corner emitters
            this._fillPeriodicFbm(nA, S, [6, 16, 40], seed)
            this._fillPeriodicFbm(nB, S, [14, 36], seed + 83)
            bumpStrength = 3.0
            diffStrength = 0.36
            specStrength = 0.28
            specPow = 20
            aoStrength = 0.78
            grainAmp = 1.8

            const isGoldNode = (shadeIdx % 3) === 1
            const nodeCol = isGoldNode ? [242, 190, 96] : [92, 198, 248]
            const ringCol = isGoldNode ? [140, 122, 108] : [96, 134, 186]
            const cols = 2
            const rows = 2

            for (let y = 0; y < S; y++) {
                const gy = (y / S) * rows
                const rowIdx = Math.floor(gy) % rows
                const fy = gy - Math.floor(gy)
                const dy = Math.min(fy, 1 - fy)
                const cy = fy - 0.5
                const rowOff = y * S

                for (let x = 0; x < S; x++) {
                    const i = rowOff + x
                    const gx = (x / S) * cols
                    const colIdx = Math.floor(gx) % cols
                    const fx = gx - Math.floor(gx)
                    const dx = Math.min(fx, 1 - fx)
                    const cx = fx - 0.5

                    // Symmetric 45-degree chamfered octagonal plates meeting cleanly at 4-way diamond hubs
                    const corner = (dx + dy) * 0.7071
                    const chamferDist = corner - 0.118
                    const edgeDist = Math.min(dx, dy, chamferDist)

                    const seam = 1 - smoothstep(0.008, 0.022, edgeDist)
                    const bevel = smoothstep(0.014, 0.056, edgeDist)
                    const collar = 1 - smoothstep(0.0, 0.011, Math.abs(edgeDist - 0.095))
                    const innerPlate = smoothstep(0.092, 0.125, edgeDist)

                    const isCoilBay = ((colIdx + rowIdx) & 1) === 1
                    const plateHash = this._ihash(colIdx, rowIdx + shadeIdx * 5, seed + 29)
                    const alloyGrain = (nA[i] - 0.5) * 0.12 + (nB[i] - 0.5) * 0.07
                    const plateTint = (plateHash - 0.5) * 0.08 * bevel

                    // Subtle machined circular gravity-coil groove inside alternating bays
                    const rad = Math.hypot(cx, cy)
                    const outerRing = isCoilBay ? (1 - smoothstep(0.0, 0.013, Math.abs(rad - 0.215))) : 0
                    const innerRing = isCoilBay ? (1 - smoothstep(0.0, 0.011, Math.abs(rad - 0.115))) : 0
                    const hubCap = !isCoilBay ? smoothstep(0.14, 0.08, rad) : 0
                    const bayRecess = isCoilBay ? innerPlate * 0.14 : -hubCap * 0.07

                    let hVal = 0.24 + bevel * 0.48 - collar * 0.16 - bayRecess - outerRing * 0.18 - innerRing * 0.14 + alloyGrain * 0.12
                    let aoVal = (1 - seam * 0.80) * (1 - collar * 0.40) * (1 - outerRing * 0.32) * (1 - innerRing * 0.26) * (0.88 + bevel * 0.12)

                    const tone = 1 + plateTint + alloyGrain * 0.85 - bayRecess * 0.45 + hubCap * 0.06
                    let rCol = base[0] * tone
                    let gCol = base[1] * tone
                    let bCol = base[2] * tone

                    if (outerRing > 0.05 || innerRing > 0.05) {
                        const rm = Math.max(outerRing, innerRing) * 0.42
                        rCol = rCol * (1 - rm) + ringCol[0] * rm
                        gCol = gCol * (1 - rm) + ringCol[1] * rm
                        bCol = bCol * (1 - rm) + ringCol[2] * rm
                    }

                    // 4-way corner diamond containment hub with sapphire/gold optical core
                    if (chamferDist < 0.014) {
                        const hubDist = Math.max(dx + dy, 0) * 0.7071
                        const coreR = Math.hypot(dx, dy)
                        const bezelRim = 1 - smoothstep(0.0, 0.010, Math.abs(hubDist - 0.078))
                        hVal = 0.14 + bezelRim * 0.18
                        aoVal = 0.34 + bezelRim * 0.22
                        rCol = darker[0] * (1 - bezelRim * 0.35) + base[0] * (bezelRim * 0.35)
                        gCol = darker[1] * (1 - bezelRim * 0.35) + base[1] * (bezelRim * 0.35)
                        bCol = darker[2] * (1 - bezelRim * 0.35) + base[2] * (bezelRim * 0.35)

                        if (coreR < 0.046) {
                            const dome = 1 - coreR / 0.046
                            hVal = 0.28 + dome * 0.34
                            aoVal = 0.86 + dome * 0.14
                            const glowMix = 0.48 + 0.52 * dome
                            rCol = darker[0] * (1 - glowMix) + nodeCol[0] * glowMix
                            gCol = darker[1] * (1 - glowMix) + nodeCol[1] * glowMix
                            bCol = darker[2] * (1 - glowMix) + nodeCol[2] * glowMix
                        }
                    } else if (seam > 0.04) {
                        const sm = seam * 0.88
                        rCol = rCol * (1 - sm) + darker[0] * sm
                        gCol = gCol * (1 - sm) + darker[1] * sm
                        bCol = bCol * (1 - sm) + darker[2] * sm
                    } else if (collar > 0.08) {
                        const cm = collar * 0.36
                        rCol = rCol * (1 - cm) + darker[0] * cm
                        gCol = gCol * (1 - cm) + darker[1] * cm
                        bCol = bCol * (1 - cm) + darker[2] * cm
                    }

                    H[i] = Math.max(0, Math.min(1, hVal))
                    AO[i] = Math.max(0.16, aoVal)
                    R[i] = rCol; G[i] = gCol; B[i] = bCol
                }
            }
        } else if (family === "fabric") {
            // Authentic 2x2 ballistic Kevlar twill weave with over-under height & stitched seam
            this._fillPeriodicFbm(nA, S, [12, 32], seed)
            bumpStrength = 3.0
            diffStrength = 0.36
            specStrength = 0.04
            aoStrength = 0.72
            grainAmp = 2.4

            const threads = 16
            for (let y = 0; y < S; y++) {
                const gy = (y / S) * threads
                const iy = Math.floor(gy)
                const fy = gy - iy
                const v = y / S
                const rowOff = y * S
                for (let x = 0; x < S; x++) {
                    const i = rowOff + x
                    const gx = (x / S) * threads
                    const ix = Math.floor(gx)
                    const fx = gx - ix
                    const u = x / S

                    const isWarpTop = ((ix + iy) & 3) < 2
                    const warpProfile = Math.sin(fx * Math.PI)
                    const weftProfile = Math.sin(fy * Math.PI)
                    const crown = isWarpTop ? (warpProfile * 0.85 + weftProfile * 0.15) : (weftProfile * 0.85 + warpProfile * 0.15)
                    const seamLine = Math.abs(v - 0.5) < 0.012
                    const stitch = Math.abs(v - 0.482) < 0.0045 && ((u * 24) % 1) < 0.58

                    H[i] = 0.18 + crown * 0.70 + (nA[i] - 0.5) * 0.12 - (seamLine ? 0.18 : 0) + (stitch ? 0.25 : 0)
                    AO[i] = (0.58 + crown * 0.42) * (seamLine ? 0.55 : 1)
                    const tone = (0.86 + crown * 0.24 + (nA[i] - 0.5) * 0.16) * (isWarpTop ? 1.03 : 0.96)
                    R[i] = stitch ? light[0] : base[0] * tone
                    G[i] = stitch ? light[1] : base[1] * tone
                    B[i] = stitch ? light[2] : base[2] * tone
                }
            }
        } else {
            // Concrete family: organic poured architectural concrete without repeating square grids or bullseye dots
            const isRough = family === "roughConcrete"
            const isPolished = family === "polishedConcrete"
            const isMoss = material === "mossConcrete"

            this._fillPeriodicFbm(nA, S, [3, 8, 20, 48], seed)
            this._fillPeriodicFbm(nB, S, [10, 28, 64], seed + 59)
            this._fillPeriodicWorley(wD1, wD2, wCid, S, 5, seed + 149, nA, 0.38)

            bumpStrength = isPolished ? 1.4 : (isRough ? 2.8 : 2.1)
            diffStrength = isPolished ? 0.24 : 0.32
            specStrength = isPolished ? 0.22 : 0.0
            specPow = 16
            aoStrength = isPolished ? 0.45 : 0.58
            grainAmp = isPolished ? 2.2 : (isRough ? 4.8 : 3.4)

            // Asymmetric wide formwork lifts with ultra-soft hairline expansion reveals (zero repetitive 2x2 squares)
            const rowYs = [0, 0.36, 0.69, 1.0]
            const colBreaks = [[0.14, 0.64], [0.39, 0.87], [0.24, 0.76]]

            for (let y = 0; y < S; y++) {
                const v = y / S
                const rowOff = y * S
                let rIdx = 0
                if (v >= rowYs[2]) rIdx = 2
                else if (v >= rowYs[1]) rIdx = 1
                const dv = Math.min(v - rowYs[rIdx], rowYs[rIdx + 1] - v)
                const breaks = colBreaks[rIdx]

                for (let x = 0; x < S; x++) {
                    const i = rowOff + x
                    const u = x / S
                    const fA = nA[i]
                    const fB = nB[i]

                    let du = 1
                    let colIdx = 0
                    for (let k = 0; k < breaks.length; k++) {
                        const d = wrapDist(u, breaks[k])
                        if (d < du) du = d
                        if (u >= breaks[k]) colIdx = k + 1
                    }
                    if (colIdx >= breaks.length) colIdx = 0
                    const edgeDist = Math.min(du, dv)

                    const seam = (1 - smoothstep(0.003, 0.011, edgeDist)) * (isPolished ? 0.26 : 0.42)
                    const bevel = smoothstep(0.008, 0.026, edgeDist)
                    const slabVar = (this._ihash(colIdx + rIdx * 5, rIdx + shadeIdx, seed + 17) - 0.5) * 0.07 * bevel

                    // Subtle natural aggregate pitting & organic mineral troweling
                    const pit = fB < (isRough ? 0.24 : (isPolished ? 0.10 : 0.16))
                        ? (0.22 - fB) * (isRough ? 1.8 : 1.1)
                        : 0
                    const craze = (!isPolished && wCid[i] < 0.28 && (wD2[i] - wD1[i]) < 0.022)
                        ? (1 - (wD2[i] - wD1[i]) / 0.022) * 0.34
                        : 0

                    let hVal = 0.46 + bevel * 0.10 + (fA - 0.5) * 0.22 + (fB - 0.5) * (isRough ? 0.22 : 0.12) - pit * 0.30 - craze * 0.24
                    let aoVal = (1 - seam * 0.48) * (1 - pit * 0.32) * (1 - craze * 0.32)

                    let tone = 1 + slabVar + (fA - 0.5) * 0.22 + (fB - 0.5) * (isPolished ? 0.09 : 0.14) - pit * 0.14
                    if (isPolished && fB > 0.78) tone += 0.10 // subtle terrazzo mineral fleck
                    let rCol = base[0] * tone
                    let gCol = base[1] * tone
                    let bCol = base[2] * tone

                    if (seam > 0.06) {
                        const sm = seam * 0.44
                        rCol = rCol * (1 - sm) + darker[0] * sm
                        gCol = gCol * (1 - sm) + darker[1] * sm
                        bCol = bCol * (1 - sm) + darker[2] * sm
                    }
                    if (isMoss) {
                        const jProx = Math.max(seam, 1 - smoothstep(0.01, 0.09, dv))
                        const moss = smoothstep(0.54, 0.78, fA * 0.62 + fB * 0.38 + jProx * 0.26)
                        if (moss > 0.02) {
                            rCol = rCol * (1 - moss) + (56 + fB * 34) * moss
                            gCol = gCol * (1 - moss) + (104 + fA * 42) * moss
                            bCol = bCol * (1 - moss) + (52 + fB * 24) * moss
                            hVal += moss * 0.06
                        }
                    }
                    H[i] = Math.max(0, Math.min(1, hVal))
                    AO[i] = Math.max(0.24, aoVal)
                    R[i] = rCol; G[i] = gCol; B[i] = bCol
                }
            }
        }

        // Normal-map lighting + ambient occlusion + micro-dither pass directly into ImageData (100% opaque)
        const img = g.createImageData(S, S)
        const data = img.data
        const mask = S - 1
        const isPow2 = (S & mask) === 0
        for (let y = 0; y < S; y++) {
            const yU = isPow2 ? ((y - 1) & mask) : ((y - 1 + S) % S)
            const yD = isPow2 ? ((y + 1) & mask) : ((y + 1) % S)
            const rowU = yU * S
            const rowM = y * S
            const rowD = yD * S
            for (let x = 0; x < S; x++) {
                const xL = isPow2 ? ((x - 1) & mask) : ((x - 1 + S) % S)
                const xR = isPow2 ? ((x + 1) & mask) : ((x + 1) % S)
                const i = rowM + x

                const dx = (H[rowM + xR] - H[rowM + xL]) * bumpStrength
                const dy = (H[rowD + x] - H[rowU + x]) * bumpStrength
                const invLen = 1 / Math.sqrt(dx * dx + dy * dy + 1)
                const nx = -dx * invLen
                const ny = -dy * invLen
                const nz = invLen

                const slopeL = nx * -0.68 + ny * -0.73
                const lightMul = (1 + slopeL * diffStrength) * (1 - (1 - AO[i]) * aoStrength)
                let spec = 0
                if (specStrength > 0) {
                    const specTerm = slopeL * 0.72 + nz * 0.69 - 0.56
                    if (specTerm > 0) spec = Math.pow(specTerm * 2.2, specPow) * specStrength * 190
                }
                const dith = (rand() - 0.5) * grainAmp

                const p = i << 2
                data[p] = Math.max(0, Math.min(255, Math.round(R[i] * lightMul + spec + dith)))
                data[p + 1] = Math.max(0, Math.min(255, Math.round(G[i] * lightMul + spec + dith)))
                data[p + 2] = Math.max(0, Math.min(255, Math.round(B[i] * lightMul + spec + dith)))
                data[p + 3] = 255
            }
        }
        g.putImageData(img, 0, 0)

        this.textureRegistry.set(cacheKey, c)
        return c
    },

    // Build a 2x-scale (e.g. 512x512) macro-varied seamless wall canvas by overlaying periodic low-frequency weathering clouds
    buildMacroWallCanvas(tileCanvas, material, seedStr, S) {
        if (!tileCanvas || !tileCanvas.width) return tileCanvas
        const M = S * 2
        const out = this.makeCanvas(M, M)
        const g = out.getContext("2d")
        if (!g) return tileCanvas
        for (let ty = 0; ty < 2; ty++) {
            for (let tx = 0; tx < 2; tx++) {
                g.drawImage(tileCanvas, tx * S, ty * S)
            }
        }
        // Fast 128x128 periodic FBM macro tonal wash upscaled across 2S x 2S so tiling stops feeling repetitive
        const ms = 128
        const fbm = new Float32Array(ms * ms)
        const seed = this.hash(`macro|${seedStr}|${material}`) | 0
        this._fillPeriodicFbm(fbm, ms, [2, 4, 7], seed)
        const wash = this.makeCanvas(ms, ms)
        const wg = wash.getContext("2d")
        if (wg && wg.createImageData) {
            const img = wg.createImageData(ms, ms)
            const d = img.data
            for (let i = 0; i < fbm.length; i++) {
                const delta = (fbm[i] - 0.5) * 2
                const p = i << 2
                if (delta >= 0) {
                    d[p] = 226; d[p + 1] = 234; d[p + 2] = 244
                    d[p + 3] = Math.min(34, Math.round(delta * 28))
                } else {
                    d[p] = 12; d[p + 1] = 18; d[p + 2] = 26
                    d[p + 3] = Math.min(44, Math.round(-delta * 38))
                }
            }
            wg.putImageData(img, 0, 0)
            g.save()
            g.imageSmoothingEnabled = true
            g.drawImage(wash, 0, 0, M, M)
            g.restore()
        }
        return out
    },

    getTopLayerSpec(material, matCfg) {
        const family = (matCfg && matCfg.family) || material
        const baseLight = (matCfg && matCfg.shades && matCfg.shades[2]) || [86, 94, 102]
        if (material === "mossStone" || material === "mossConcrete" || family === "organic") {
            return {
                style: "moss",
                width: 18,
                cap: "rgb(68, 124, 58)",
                rim: "rgba(162, 218, 114, 0.85)",
                shadow: "rgba(8, 16, 8, 0.54)",
            }
        }
        if (family === "ice") {
            return {
                style: "ice",
                width: 18,
                cap: "rgb(174, 216, 240)",
                rim: "rgba(244, 251, 255, 0.92)",
                shadow: "rgba(12, 28, 44, 0.44)",
            }
        }
        if (family === "energyStructure") {
            return {
                style: "energy",
                width: 16,
                cap: "rgb(66, 82, 120)",
                rim: "rgba(132, 206, 248, 0.84)",
                shadow: "rgba(6, 10, 22, 0.58)",
            }
        }
        if (family === "paintedIndustrial") {
            return {
                style: "steel",
                width: 16,
                cap: "rgb(144, 116, 62)",
                rim: "rgba(232, 198, 118, 0.72)",
                shadow: "rgba(8, 10, 14, 0.56)",
            }
        }
        if (material === "bronzeMetal") {
            return {
                style: "steel",
                width: 15,
                cap: "rgb(122, 102, 82)",
                rim: "rgba(218, 192, 154, 0.68)",
                shadow: "rgba(14, 10, 7, 0.56)",
            }
        }
        if (family === "rustedMetal") {
            return {
                style: "steel",
                width: 15,
                cap: "rgb(112, 78, 62)",
                rim: "rgba(192, 142, 112, 0.58)",
                shadow: "rgba(16, 8, 6, 0.56)",
            }
        }
        if (family === "metal" || family === "paintedMetal" || family === "unpaintedMetal" || family === "brushedSteel") {
            const c = this.mix(baseLight, [196, 212, 226], 0.36)
            return {
                style: "steel",
                width: 15,
                cap: this.rgb(c),
                rim: "rgba(222, 234, 246, 0.68)",
                shadow: "rgba(4, 8, 14, 0.54)",
            }
        }
        if (family === "glass" || family === "frostedGlass") {
            const c = this.mix(baseLight, [186, 224, 236], 0.34)
            return {
                style: "glass",
                width: 14,
                cap: this.rgb(c),
                rim: "rgba(218, 246, 255, 0.82)",
                shadow: "rgba(8, 22, 32, 0.46)",
            }
        }
        if (family === "ceramic") {
            const c = this.mix(baseLight, [214, 222, 228], 0.34)
            return {
                style: "ceramic",
                width: 14,
                cap: this.rgb(c),
                rim: "rgba(240, 246, 250, 0.80)",
                shadow: "rgba(10, 16, 20, 0.46)",
            }
        }
        const capCol = this.mix(baseLight, [206, 214, 222], 0.28)
        return {
            style: "coping",
            width: 16,
            cap: this.rgb(capCol),
            rim: "rgba(224, 232, 242, 0.56)",
            shadow: "rgba(5, 8, 12, 0.52)",
        }
    },

    getBlockFill(b) {
        if (!this.blockPatterns.length) {
            const cfg = this.materialConfigs[this.blockMaterial]
            return (cfg && cfg.fallbackHex) || color.block
        }
        const pat = this.blockPatterns[(b.id || 0) % this.blockPatterns.length]
        if (pat && pat.setTransform && this._matrix && b.position) {
            const cos = Math.cos(b.angle || 0)
            const sin = Math.sin(b.angle || 0)
            this._matrix.a = cos
            this._matrix.b = sin
            this._matrix.c = -sin
            this._matrix.d = cos
            this._matrix.e = b.position.x
            this._matrix.f = b.position.y
            pat.setTransform(this._matrix)
        }
        return pat || color.block
    },

    getBlockEdge(b) {
        if (!this.blockEdges.length) return color.blockS
        return this.blockEdges[(b.id || 0) % this.blockEdges.length] || color.blockS
    },

    // Seamless periodic grid-accelerated Voronoi caustic + rippling water texture tiles
    buildWaterTile(variant = 0) {
        const simSize = 128
        const outSize = 256
        const grid = variant === 0 ? 4 : 5
        const seed = this.hash(`water-caustics-v4-${variant}`) | 0

        const sim = this.makeCanvas(simSize, simSize)
        const sg = sim.getContext("2d")
        if (sg && sg.createImageData) {
            const N = simSize * simSize
            const d1 = new Float32Array(N)
            const d2 = new Float32Array(N)
            const warp = new Float32Array(N)
            this._fillPeriodicFbm(warp, simSize, [3, 6], seed + 13)
            this._fillPeriodicWorley(d1, d2, null, simSize, grid, seed, warp, 0.42, 0.86, 1.16)

            const img = sg.createImageData(simSize, simSize)
            const data = img.data
            const invRange = 1 / (variant === 0 ? 0.56 : 0.48)
            const tau = Math.PI * 2
            for (let y = 0; y < simSize; y++) {
                const ny = (y / simSize) * tau
                const rowOff = y * simSize
                for (let x = 0; x < simSize; x++) {
                    const i = rowOff + x
                    const nx = (x / simSize) * tau
                    const ridgeRaw = Math.max(0, 1 - (d2[i] - d1[i]) * invRange)
                    const ridge = ridgeRaw * ridgeRaw * (0.35 + 0.65 * ridgeRaw)
                    const ripple = 0.5 + 0.5 * Math.sin(ny * (variant === 0 ? 3 : 4) + Math.sin(nx * 2 + (variant ? 1.1 : 0)) * 1.35)
                    const rippleVal = Math.pow(ripple, 2.2) * (variant === 0 ? 0.26 : 0.20)
                    const strength = Math.min(1, ridge * 0.90 + rippleVal)
                    const idx = i << 2
                    if (strength > 0.04) {
                        const hot = ridge * ridge
                        data[idx] = Math.round((variant === 0 ? 128 : 162) + hot * 95)
                        data[idx + 1] = Math.round((variant === 0 ? 240 : 250) + hot * 15)
                        data[idx + 2] = Math.round((variant === 0 ? 190 : 208) + hot * 38)
                        data[idx + 3] = Math.min(255, Math.round(strength * (variant === 0 ? 196 : 152)))
                    } else {
                        data[idx] = 28
                        data[idx + 1] = 152
                        data[idx + 2] = 114
                        data[idx + 3] = 10
                    }
                }
            }
            sg.putImageData(img, 0, 0)
        }

        const out = this.makeCanvas(outSize, outSize)
        const og = out.getContext("2d")
        if (og) {
            og.imageSmoothingEnabled = true
            og.drawImage(sim, 0, 0, outSize, outSize)
            const rand = this.rng((seed + 99) >>> 0)
            const wrap = (x, y, fn) => {
                for (let oy = -1; oy <= 1; oy++) {
                    for (let ox = -1; ox <= 1; ox++) {
                        const xx = x + ox * outSize
                        const yy = y + oy * outSize
                        if (xx < -40 || xx > outSize + 40 || yy < -40 || yy > outSize + 40) continue
                        fn(xx, yy)
                    }
                }
            }
            og.lineCap = "round"
            for (let i = 0; i < 20; i++) {
                const sx = rand() * outSize
                const sy = rand() * outSize
                const len = 22 + rand() * 32
                const drift = (rand() - 0.5) * 7
                const a = 0.09 + rand() * 0.11
                const colStr = variant === 0 ? `rgba(175,255,215,${a})` : `rgba(130,242,196,${a})`
                const crestStr = `rgba(218,255,236,${a * 0.72})`
                const lw = 1.2 + rand() * 1.2
                wrap(sx, sy, (xx, yy) => {
                    this.brushStroke(og, xx, yy, xx + len, yy + drift * 0.4, lw, colStr, drift, true)
                    this.brushStroke(og, xx + len * 0.18, yy - 0.8, xx + len * 0.78, yy + drift * 0.25 - 0.8, lw * 0.55, crestStr, drift * 0.7, true)
                })
            }
        }
        return out
    },

    getWaterPatterns(targetCtx) {
        if (!targetCtx || typeof targetCtx.createPattern !== "function") return null
        if (!this.waterCanvases) {
            this.waterCanvases = [this.buildWaterTile(0), this.buildWaterTile(1)]
        }
        if (!this.waterPatternCache || this.waterPatternCache.ctxRef !== targetCtx) {
            this.waterPatternCache = {
                ctxRef: targetCtx,
                primary: targetCtx.createPattern(this.waterCanvases[0], "repeat"),
                secondary: targetCtx.createPattern(this.waterCanvases[1], "repeat"),
            }
        }
        return this.waterPatternCache
    },

    // Pre-baked subtle micro-halo sprite (used sparingly only on a subset of glowing spores/embers)
    makeGlowSprite(colorRGB) {
        const S = 24
        const c = this.makeCanvas(S, S)
        const g = c.getContext("2d")
        const grd = g.createRadialGradient(S * 0.5, S * 0.5, 0, S * 0.5, S * 0.5, S * 0.5)
        grd.addColorStop(0, this.rgb(colorRGB, 0.72))
        grd.addColorStop(0.28, this.rgb(colorRGB, 0.24))
        grd.addColorStop(1, this.rgb(colorRGB, 0))
        g.fillStyle = grd
        g.fillRect(0, 0, S, S)
        return c
    },

    // Pre-baked soft feathered low-alpha vapor wisp for rising steam in industrial/reservoir rooms
    makeVaporSprite(colorRGB) {
        const S = 64
        const c = this.makeCanvas(S, S)
        const g = c.getContext("2d")
        const grd = g.createRadialGradient(S * 0.5, S * 0.5, 0, S * 0.5, S * 0.5, S * 0.5)
        grd.addColorStop(0, this.rgb(colorRGB, 0.16))
        grd.addColorStop(0.55, this.rgb(colorRGB, 0.06))
        grd.addColorStop(1, this.rgb(colorRGB, 0))
        g.fillStyle = grd
        g.fillRect(0, 0, S, S)
        return c
    },

    // =========================================================================
    // LIFECYCLE
    // =========================================================================
    generate() {
        ++this._generationId
        this.isTitleScene = false
        this.textureRegistry.cancelPending()
        const entry = level.levels && level.levels[level.onLevel]
        this.name = typeof entry === "string" ? entry : (entry && entry.name) || ""
        this.key = "look|" + this.name
        if (this.isOff) return this.hide()
        this.build()
        this.show()
    },

    regenerate() {
        if (this.isOff) return
        if (this.isTitleScene) {
            this.buildTitleScene()
            return
        }
        if (!this.key) return
        this.build()
    },

    setLightingQuality(quality) {
        const next = ["high", "medium", "low"].includes(quality) ? quality : "high"
        if (this.lightingQuality === next) return
        this.lightingQuality = next
        if (this.isTitleScene && !this.isOff) {
            this.buildTitleScene()
        } else if (this.key && !this.isOff) {
            this.render(0)
        }
    },

    setTextureQuality(quality) {
        const next = ["high", "medium", "low"].includes(quality) ? quality : "high"
        if (this.textureQuality === next) return
        this.textureQuality = next
        this.textureRegistry.disposeAll()
        if (!this.isOff && !this.isTitleScene && this.key) {
            this.build()
        }
    },

    syncRenderDistance() {
        if (this.isOff || this.isTitleScene || !this.key || !this._baseFxCount) return
        const scale = typeof renderDistance !== "undefined" ? renderDistance.getParticleScale() : 1
        const targetCount = Math.min(this._baseFxCount, Math.max(8, Math.round(this._baseFxCount * scale)))
        this.particles.length = 0
        for (let i = 0; i < targetCount && i < this.particlePool.length; i++) {
            this.particles.push(this.particlePool[i])
        }
    },

    drawPlayfieldLighting(targetCtx) {
        if (this.isOff || !targetCtx || this.isTitleScene || !this.key) {
            if (typeof radianceCascades !== "undefined" && typeof radianceCascades.resetQueue === "function") {
                radianceCascades.resetQueue();
            }
            return
        }
        const theme = this.themes[this.themeName] || this.themes.researchFacility
        const hazeCol = (theme.rearHaze && theme.rearHaze.color) || [168, 206, 236]
        const shaftCol = (theme.lightShafts && theme.lightShafts[0] && theme.lightShafts[0].color)
            || (theme.sun && (theme.sun.color || theme.sun.core))
            || hazeCol

        if (typeof radianceCascades !== "undefined") {
            radianceCascades.draw(targetCtx, {
                backdropCanvas: this.canvas,
                quality: this.lightingQuality || "high",
                theme,
                animCfg: this.animCfg,
                themeName: this.themeName,
                cam: this.cam || this.camera(),
                shaftColor: shaftCol,
            })
        }
    },

    showTitle() {
        ++this._generationId
        this.isTitleScene = true
        this.name = ""
        this.themeName = "title"
        this.key = "title|supercomputer"
        this.textureRegistry.cancelPending()
        if (this.isOff) return this.hide()
        this.buildTitleScene()
        this.show()
    },

    buildTitleScene() {
        const w = Math.max(320, window.innerWidth || 1280)
        const h = Math.max(240, window.innerHeight || 720)
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
        this.dpr = dpr
        const q = this.lightingQuality || "high"

        if (this._titleCache && this._titleCache.w === w && this._titleCache.h === h && this._titleCache.dpr === dpr && this._titleCache.quality === q) {
            this.skyCanvas = this._titleCache.skyCanvas
            this.layers = []
            this.fgTopCanvas = null
            this.fgBotCanvas = null
            this.cloudSprite = null
            this.rearHaze = null
            this.animCfg = this._titleCache.animCfg
            this.fxKind = "techMotes"
            this.fxColor = [205, 224, 245]
            this.fxColorAlt = [52, 211, 153]
            this.fxDepth = 1.05
            if (!this.fxSprite) this.fxSprite = this.makeGlowSprite(this.fxColor)
            if (!this.fxSpriteAlt) this.fxSpriteAlt = this.makeGlowSprite(this.fxColorAlt)
            const target = this.camera()
            this.cam = { x: target.x, y: target.y }
            this.render(0)
            return
        }

        const rand = this.rng(this.hash("title|reactor-terminal|v2"))
        const sky = this.makeCanvas(w * dpr, h * dpr)
        const sg = sky.getContext("2d")
        if (sg) {
            sg.setTransform(dpr, 0, 0, dpr, 0, 0)
            sg.fillStyle = "#030508"
            sg.fillRect(0, 0, w, h)

            const cx = w * 0.68
            const cy = h * 0.455
            const coreR = Math.max(w, h) * 0.46
            const coreGlow = sg.createRadialGradient(cx, cy, 0, cx, cy, coreR)
            coreGlow.addColorStop(0, `rgba(148, 204, 245, ${q === "low" ? 0.06 : 0.10})`)
            coreGlow.addColorStop(0.35, "rgba(52, 110, 158, 0.04)")
            coreGlow.addColorStop(0.75, "rgba(10, 16, 26, 0.01)")
            coreGlow.addColorStop(1, "rgba(3, 5, 8, 0)")
            sg.fillStyle = coreGlow
            sg.fillRect(0, 0, w, h)

            const vig = sg.createRadialGradient(w * 0.56, h * 0.48, Math.min(w, h) * 0.25, w * 0.5, h * 0.5, Math.hypot(w * 0.5, h * 0.5) * 1.04)
            vig.addColorStop(0, "rgba(3, 5, 8, 0)")
            vig.addColorStop(0.75, "rgba(3, 5, 8, 0.28)")
            vig.addColorStop(1, "rgba(1, 2, 4, 0.72)")
            sg.fillStyle = vig
            sg.fillRect(0, 0, w, h)
        }
        this.skyCanvas = sky
        this.layers = []
        this.fgTopCanvas = null
        this.fgBotCanvas = null
        this.cloudSprite = null
        this.rearHaze = null

        this.fxKind = "techMotes"
        this.fxColor = [205, 224, 245]
        this.fxColorAlt = [52, 211, 153]
        this.fxDepth = 1.05
        this.fxSprite = this.makeGlowSprite(this.fxColor)
        this.fxSpriteAlt = this.makeGlowSprite(this.fxColorAlt)
        const neededParticles = 22
        while (this.particlePool.length < neededParticles) {
            this.particlePool.push({ x: 0, y: 0, r: 1, zScale: 1, vx: 0, vy: 0, phase: 0, speed: 1, rot: 0, spin: 0, shape: 0, alt: false, vapor: false })
        }
        this.particles.length = neededParticles
        for (let i = 0; i < neededParticles; i++) {
            const p = this.particlePool[i]
            p.x = rand() * w
            p.y = rand() * h
            p.zScale = 0.72 + rand() * 0.44
            p.r = (0.65 + rand() * 1.05) * p.zScale
            p.vx = (rand() - 0.5) * 10
            p.vy = -4 - rand() * 9
            p.phase = rand() * Math.PI * 2
            p.speed = 0.4 + rand() * 0.7
            p.rot = rand() * Math.PI * 2
            p.spin = (rand() - 0.5) * 1.3
            p.shape = Math.floor(rand() * 3)
            p.alt = rand() < 0.22
            p.vapor = false
            this.particles[i] = p
        }

        this.animCfg = {
            clouds: false,
            cloudY: 0.2,
            cloudSpeed: 0,
            shaftPulse: false,
            shafts: [],
            rotors: [],
            beacons: [],
            vines: [],
            probes: [],
            mistColor: [24, 34, 48],
            mistAlpha: 0,
            mistSpeed: 0,
            period: Math.max(w, 1800),
        }

        this._titleCache = {
            w, h, dpr, quality: q,
            skyCanvas: this.skyCanvas,
            layers: this.layers,
            fgTopCanvas: null,
            animCfg: this.animCfg,
        }

        const target = this.camera()
        this.cam = { x: target.x, y: target.y }
        this.render(0)
    },

    _titleCrypticLines: [
        '#INCLUDE { above, so } FROM "dHJpc21lZ2lzdHVz";',
        '#INCLUDE { inertia, orbit, impulse } FROM "cHJvamVjdC5qcw==";',
        'void* below = matter(world, above(x));',
        'void* react = field_emitter(transform, 0x04);',
        'void* decay = MACRO_INVERT(x, partial_core);',
        'typedef orbital = matter(gravity_well);',
        'struct manifold {',
        '    leaf inertia;',
        '    ring phase[4];',
        '};',
        '#INCLUDE { equilibrium, flux } FROM "d29yY3k==";',
        'typedef vector = momentum(body_mass);',
        'struct reactor {',
        '    float angular_velocity;',
        '    vec2  impulse_normal;',
        '};',
        '0x4F2A  SOLVE_CONSTRAINTS(dt, 0.01667f);',
        '#DEFINE_MASS_ENERGY_CONSERVATION(1.000, 0x7FF);',
        'extern void wake_field(cat.player | cat.body);',
        '#INCLUDE { permutation, transmutation, exhalation } FROM "cHJpbmNpcGxl";',
        'void* clamp = constraint_solve(ring_0, ring_2);',
        '0x8B19  INTEGRATE_TORQUE(theta, omega * dt);',
        'typedef lattice = geodesic(n_gon, 8);',
        'struct state_vector { double x, y, vx, vy; };',
        '#DEFINE_COLLISION_MASK(0x001F, SOLID_PEDESTAL);',
        'void* emit = capture_mass(field_radius, flux);',
        '0xC304  NORMALIZE_PHASE(0.785398, 3.141592);',
        '#INCLUDE { potential, kinetic } FROM "ZW5naW5lLmpz";',
    ],

    drawTitleSceneLive(g, w, h, rawTime) {
        const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches
        const t = reduced ? 0.8 : rawTime

        // 1. Live drifting cryptic terminal code layers
        g.save()
        const lines = this._titleCrypticLines
        const mono = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
        const lineH = 19
        const totalH = lines.length * lineH
        const scrollA = (t * 16) % totalH
        const scrollB = (t * 24) % totalH
        const tickIdx = Math.floor(t * 4.5)
        const hexChars = "0123456789ABCDEF"

        g.font = `12.5px ${mono}`
        g.textBaseline = "top"
        const padLeft = Math.round(Math.max(18, w * 0.015))
        for (let rep = -1; rep <= 1; rep++) {
            for (let i = 0; i < lines.length; i++) {
                const y = i * lineH - scrollA + rep * totalH
                if (y < -lineH || y > h) continue
                const flicker = ((i + tickIdx) % 13 === 0) ? 0.21 : 0.13
                g.fillStyle = `rgba(186, 202, 220, ${flicker})`
                let txt = lines[i]
                if ((i * 7 + tickIdx) % 19 === 0) {
                    const h1 = hexChars[(i + tickIdx) % 16]
                    const h2 = hexChars[(i * 3 + tickIdx) % 16]
                    txt = `${txt}  [${h1}${h2}]`
                }
                g.fillText(txt, padLeft, y)
            }
        }

        // Second subtle faster cryptic column sweeping behind center-right
        g.font = `11px ${mono}`
        const colX = Math.round(w * 0.44)
        for (let rep = -1; rep <= 1; rep++) {
            for (let i = 0; i < lines.length; i++) {
                const idx = (i * 5 + 3) % lines.length
                const y = i * 21 - scrollB + rep * (lines.length * 21)
                if (y < -21 || y > h) continue
                const drift = Math.sin(t * 0.35 + i * 0.7) * 6
                g.fillStyle = ((i + tickIdx) % 11 === 0) ? "rgba(165, 208, 240, 0.13)" : "rgba(170, 188, 208, 0.075)"
                g.fillText(lines[idx], colX + drift, y)
            }
        }

        // Subtle left-side scrim so logo, boot block, and stacked buttons stay razor-sharp (cached 1px strip)
        const scrimW = Math.max(1, Math.round(w * 0.50))
        if (!this._titleLeftScrim || this._titleLeftScrim.w !== scrimW) {
            const sc = (this._titleLeftScrim && this._titleLeftScrim.canvas) || this.makeCanvas(scrimW, 1)
            sc.width = scrimW
            sc.height = 1
            const sctx = sc.getContext("2d")
            if (sctx) {
                const leftScrim = sctx.createLinearGradient(0, 0, scrimW, 0)
                leftScrim.addColorStop(0, "rgba(3, 5, 8, 0.72)")
                leftScrim.addColorStop(0.62, "rgba(3, 5, 8, 0.42)")
                leftScrim.addColorStop(1, "rgba(3, 5, 8, 0)")
                sctx.fillStyle = leftScrim
                sctx.fillRect(0, 0, scrimW, 1)
            }
            this._titleLeftScrim = { canvas: sc, w: scrimW }
        }
        g.drawImage(this._titleLeftScrim.canvas, 0, 0, scrimW, h)
        g.restore()

        // 2. Right-side Reactor / Planet with overlapping 3D gyroscopic physics rings
        const metrics = (typeof titlePage !== "undefined" && typeof titlePage.getModernReactorMetrics === "function")
            ? titlePage.getModernReactorMetrics()
            : { cx: Math.round(w * 0.68), cy: Math.round(h * 0.455), R: Math.round(Math.min(w * 0.205, h * 0.305)), pedX: Math.round(w * 0.68), pedY: Math.round(h * 0.78), pedW: 240, pedH: 12 }
        const { cx, cy, R, pedX, pedY, pedW, pedH } = metrics
        const mPos = (typeof titlePage !== "undefined" && titlePage.mouse) ? titlePage.mouse : { x: w * 0.5, y: h * 0.5 }
        const mx = ((mPos.x / Math.max(1, w)) - 0.5) * 2
        const my = ((mPos.y / Math.max(1, h)) - 0.5) * 2

        g.save()
        // Outer faint gravitational polar reference grid
        g.strokeStyle = "rgba(210, 226, 244, 0.09)"
        g.lineWidth = 1
        g.setLineDash([3, 6])
        g.beginPath()
        g.arc(cx, cy, R * 1.30, 0, Math.PI * 2)
        g.stroke()
        g.setLineDash([])

        // Faint cardinal crosshairs
        g.strokeStyle = "rgba(210, 226, 244, 0.07)"
        g.beginPath()
        g.moveTo(cx - R * 1.42, cy)
        g.lineTo(cx + R * 1.42, cy)
        g.moveTo(cx, cy - R * 1.32)
        g.lineTo(cx, cy + R * 1.24)
        g.stroke()

        const rings = [
            { r: R * 1.18, tilt: 0.14 + mx * 0.03, squish: 0.40 + my * 0.03, speed: 0.22, width: 1.4, dash: [14, 8], color: "rgba(220, 234, 248, 0.48)", backColor: "rgba(220, 234, 248, 0.14)", nodes: [{ off: 0.3, size: 4.5, accent: false }, { off: 3.44, size: 4.5, accent: false }] },
            { r: R * 0.98, tilt: 0.56 - mx * 0.05, squish: 0.33 - my * 0.03, speed: -0.48, width: 2.2, dash: [], color: "rgba(241, 245, 249, 0.88)", backColor: "rgba(210, 225, 242, 0.22)", nodes: [{ off: 1.1, size: 6, accent: true }, { off: 4.2, size: 4.5, accent: false }] },
            { r: R * 0.82, tilt: -0.36 + mx * 0.04, squish: 0.27 + my * 0.04, speed: 0.72, width: 2.4, dash: [], color: "rgba(244, 247, 251, 0.94)", backColor: "rgba(210, 225, 242, 0.24)", nodes: [{ off: 0.0, size: 6.5, accent: false }, { off: 2.1, size: 4.5, accent: true }, { off: 4.2, size: 5.5, accent: false }] },
            { r: R * 0.89, tilt: -1.04 + mx * 0.03, squish: 0.23 + my * 0.03, speed: -0.60, width: 1.7, dash: [6, 4], color: "rgba(226, 238, 250, 0.78)", backColor: "rgba(200, 218, 236, 0.19)", nodes: [{ off: 2.6, size: 5.5, accent: false }] },
        ]

        const drawRingArc = (ring, frontHalf) => {
            const start = frontHalf ? 0 : Math.PI
            const end = frontHalf ? Math.PI : Math.PI * 2
            g.save()
            g.translate(cx, cy)
            g.rotate(ring.tilt)
            g.strokeStyle = frontHalf ? ring.color : ring.backColor
            g.lineWidth = ring.width
            if (ring.dash.length) g.setLineDash(ring.dash)
            g.beginPath()
            g.ellipse(0, 0, ring.r, ring.r * ring.squish, 0, start, end)
            g.stroke()
            if (frontHalf && ring.width >= 2.2) {
                g.setLineDash([])
                g.strokeStyle = "rgba(244, 247, 251, 0.28)"
                g.lineWidth = 1
                g.beginPath()
                g.ellipse(0, 0, ring.r * 0.93, ring.r * 0.93 * ring.squish, 0, start, end)
                g.stroke()
            }
            g.setLineDash([])
            for (const node of ring.nodes) {
                const ang = t * ring.speed + node.off
                const s = Math.sin(ang)
                if (frontHalf ? s < 0 : s >= 0) continue
                const nx = Math.cos(ang) * ring.r
                const ny = s * ring.r * ring.squish
                g.save()
                g.translate(nx, ny)
                g.rotate(t * 1.4)
                if (node.accent) {
                    g.fillStyle = frontHalf ? "#34d399" : "rgba(52, 211, 153, 0.35)"
                    g.strokeStyle = frontHalf ? "#d1fae5" : "rgba(209, 250, 229, 0.35)"
                } else {
                    g.fillStyle = frontHalf ? "#f4f7fb" : "rgba(220, 232, 245, 0.36)"
                    g.strokeStyle = "#05070a"
                }
                g.lineWidth = 1.3
                const sz = node.size
                g.fillRect(-sz, -sz, sz * 2, sz * 2)
                g.strokeRect(-sz, -sz, sz * 2, sz * 2)
                g.restore()
            }
            g.restore()
        }

        // Back halves of overlapping rings
        for (const ring of rings) drawRingArc(ring, false)

        // Vertical containment spires along reactor polar axis
        const rCore = Math.round(R * 0.33)
        g.strokeStyle = "rgba(226, 236, 248, 0.42)"
        g.lineWidth = 1.5
        for (const dir of [-1, 1]) {
            const y0 = cy + dir * (rCore + 6)
            const y1 = cy + dir * (R * 0.92)
            g.beginPath()
            g.moveTo(cx - 10, y0)
            g.lineTo(cx - 4, y1)
            g.lineTo(cx + 4, y1)
            g.lineTo(cx + 10, y0)
            g.stroke()
            g.fillStyle = "rgba(241, 245, 249, 0.72)"
            g.fillRect(cx - 3, y1 - 3, 6, 6)
        }

        // Central Planet / Gravimetric Reactor Core (opaque sphere blocking back arcs)
        g.save()
        g.beginPath()
        g.arc(cx, cy, rCore, 0, Math.PI * 2)
        const planetGrad = g.createRadialGradient(cx - rCore * 0.35, cy - rCore * 0.35, rCore * 0.08, cx, cy, rCore)
        planetGrad.addColorStop(0, "#1d2633")
        planetGrad.addColorStop(0.55, "#0b0f16")
        planetGrad.addColorStop(1, "#040609")
        g.fillStyle = planetGrad
        g.fill()
        g.clip()

        // Rotating longitude & latitude blueprint mesh on planet surface
        g.strokeStyle = "rgba(226, 238, 250, 0.22)"
        g.lineWidth = 1
        for (let i = -2; i <= 2; i++) {
            const ly = cy + i * (rCore * 0.34)
            const rx = Math.sqrt(Math.max(0, rCore * rCore - (ly - cy) * (ly - cy)))
            g.beginPath()
            g.ellipse(cx, ly, rx, rx * 0.18, 0, 0, Math.PI * 2)
            g.stroke()
        }
        const lonPhase = t * 0.32
        for (let i = 0; i < 4; i++) {
            const a = lonPhase + (i * Math.PI) / 4
            const width = Math.abs(Math.cos(a)) * rCore
            g.beginPath()
            g.ellipse(cx, cy, Math.max(1.5, width), rCore, 0, 0, Math.PI * 2)
            g.stroke()
        }

        // Crosshatch ink shading on lower-right shadow limb (echoing monochrome linework)
        g.strokeStyle = "rgba(241, 245, 249, 0.14)"
        g.lineWidth = 1
        g.beginPath()
        for (let d = -rCore * 0.2; d < rCore * 1.4; d += 6) {
            g.moveTo(cx + d - rCore * 0.35, cy + rCore)
            g.lineTo(cx + d + rCore * 0.55, cy - rCore * 0.2)
        }
        g.stroke()

        // Inner rotating n-gon containment iris + core pulse
        const pulse = 0.72 + 0.28 * Math.sin(t * 2.4)
        g.save()
        g.translate(cx, cy)
        g.rotate(t * 0.45)
        const octR = rCore * 0.38
        g.beginPath()
        for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2
            const px = Math.cos(a) * octR
            const py = Math.sin(a) * octR
            if (k === 0) g.moveTo(px, py)
            else g.lineTo(px, py)
        }
        g.closePath()
        g.fillStyle = "rgba(5, 8, 13, 0.88)"
        g.fill()
        g.strokeStyle = `rgba(244, 247, 251, ${0.72 * pulse})`
        g.lineWidth = 1.6
        g.stroke()

        const coreGlow = g.createRadialGradient(0, 0, 1, 0, 0, octR * 0.85)
        coreGlow.addColorStop(0, `rgba(244, 247, 251, ${0.9 * pulse})`)
        coreGlow.addColorStop(0.42, `rgba(52, 211, 153, ${0.38 * pulse})`)
        coreGlow.addColorStop(1, "rgba(52, 211, 153, 0)")
        g.fillStyle = coreGlow
        g.beginPath()
        g.arc(0, 0, octR * 0.85, 0, Math.PI * 2)
        g.fill()
        g.restore()
        g.restore()

        // Outer crisp core rim
        g.strokeStyle = "#f1f5f9"
        g.lineWidth = 2
        g.beginPath()
        g.arc(cx, cy, rCore, 0, Math.PI * 2)
        g.stroke()

        // Front halves of overlapping rings
        for (const ring of rings) drawRingArc(ring, true)

        // Reactor Containment Pedestal (matches Matter.js platform in title.js)
        const px = pedX - pedW / 2
        g.fillStyle = "#0b0f16"
        g.strokeStyle = "rgba(241, 245, 249, 0.88)"
        g.lineWidth = 1.8
        g.fillRect(px, pedY, pedW, pedH)
        g.strokeRect(px, pedY, pedW, pedH)
        g.strokeStyle = "rgba(226, 236, 248, 0.32)"
        g.lineWidth = 1.2
        g.beginPath()
        g.moveTo(px + 18, pedY + pedH)
        g.lineTo(px + 8, h)
        g.moveTo(px + pedW - 18, pedY + pedH)
        g.lineTo(px + pedW - 8, h)
        g.stroke()

        // Technical diagnostic callouts around the reactor
        const callouts = [
            { ax: cx - R * 0.72, ay: cy - R * 0.42, lx: cx - R * 1.18, ly: cy - R * 0.88, align: "right", l1: "FIELD CONTAINMENT RING", l2: "ANGULAR MOMENTUM: ACTIVE" },
            { ax: cx + R * 0.24, ay: cy - R * 0.24, lx: cx + R * 0.86, ly: cy - R * 0.94, align: "left", l1: "GRAVIMETRIC PLANET CORE", l2: "MASS-ENERGY SOLVER: OK" },
            { ax: cx - R * 0.62, ay: cy + R * 0.56, lx: cx - R * 1.16, ly: cy + R * 0.86, align: "right", l1: "GYROSCOPIC ORBIT TRACK", l2: "PHASE DRIFT: NOMINAL" },
            { ax: cx + R * 0.76, ay: cy + R * 0.46, lx: cx + R * 0.92, ly: cy + R * 0.88, align: "left", l1: "RIGID BODY ARENA", l2: "PHYSICS SOLVER: ACTIVE", blink: true },
        ]
        g.font = `10px ${mono}`
        g.textBaseline = "middle"
        for (const c of callouts) {
            if (c.lx < w * 0.36 || c.lx > w - 12) continue
            const midX = c.align === "left" ? c.lx - 14 : c.lx + 14
            g.strokeStyle = "rgba(226, 236, 248, 0.34)"
            g.lineWidth = 1
            g.beginPath()
            g.moveTo(c.ax, c.ay)
            g.lineTo(midX, c.ly)
            g.lineTo(c.lx, c.ly)
            g.stroke()
            g.fillStyle = "rgba(241, 245, 249, 0.78)"
            g.fillRect(c.ax - 2, c.ay - 2, 4, 4)

            g.textAlign = c.align
            const tx = c.align === "left" ? c.lx + 6 : c.lx - 6
            g.fillStyle = "rgba(241, 245, 249, 0.74)"
            g.fillText(c.l1, tx, c.ly - 6)
            g.fillStyle = "rgba(186, 204, 224, 0.54)"
            const line2 = c.blink && Math.floor(t * 2) % 2 === 0 ? `${c.l2} █` : c.l2
            g.fillText(line2, tx, c.ly + 7)
        }

        // Subtle bottom-right interactive control hint
        g.font = `11px ${mono}`
        g.textAlign = "right"
        g.fillStyle = "rgba(186, 204, 224, 0.44)"
        g.fillText("[WASD] MOVE  ·  [SPACE / RMB] FIELD", w - Math.round(Math.max(24, w * 0.03)), h - 18)
        g.restore()
    },

    buildTitleLayer(period, h, rand, layer) {
        const c = this.makeCanvas(period, h)
        const g = c.getContext("2d")
        if (!g) return c
        const base = layer.color
        const dark = this.mix(base, [2, 4, 8], 0.55)
        const hi = this.mix(base, layer.rim || [110, 168, 224], 0.26)
        const rimRGB = layer.rim || [110, 168, 224]
        const accentRGB = layer.accent || [242, 194, 108]
        const centerX = period * 0.5

        if (layer.kind === "titleMonoliths") {
            // Monumental stepped server-monolith wings flanking an open central optical chasm
            for (const side of [-1, 1]) {
                for (let t = 0; t < 4; t++) {
                    const dist = period * (0.20 + t * 0.072 + rand() * 0.018)
                    const tw = 64 + rand() * 52
                    const tx = centerX + side * dist - tw * 0.5
                    const topY = h * (0.14 + t * 0.05 + rand() * 0.06)
                    this.paintBoxWash(g, tx, topY, tw, h - topY, dark, base, hi, "vertical", 0.72, 11 + t * 17 + (side > 0 ? 5 : 0))
                    this.paintEdgeHighlight(g, tx + 2, topY + 2, tx + tw - 2, topY + 2, rimRGB, 0.22, 1.4, Math.round(tx))
                    this.paintEdgeHighlight(g, side < 0 ? tx + tw - 2 : tx + 2, topY + 2, side < 0 ? tx + tw - 2 : tx + 2, h, rimRGB, 0.16, 1.3, Math.round(tx) + 9)
                    // Subtle backlit optical rack slit glyphs
                    g.fillStyle = this.rgb(accentRGB, 0.16)
                    for (let r = 0; r < 6; r++) {
                        const sy = topY + 28 + r * 32
                        if (sy > h * 0.86) break
                        g.fillRect(tx + 12, sy, tw - 24, 2)
                    }
                }
            }
        } else if (layer.kind === "titleCore") {
            // Superconductive computational core gimbal & flanking stepped relay arches centered beneath logo
            const cx = centerX
            const cy = h * 0.52
            const rOuter = Math.min(period * 0.15, h * 0.25)

            // Stepped relay pylons framing left/right of central core
            for (const side of [-1, 1]) {
                const px = cx + side * (rOuter * 1.48)
                const pw = 54 + rand() * 24
                const topY = h * 0.28
                this.paintRockFacet(
                    g,
                    [[px - pw * 0.5, h], [px - pw * 0.42, topY + 24], [px, topY], [px + pw * 0.42, topY + 24], [px + pw * 0.5, h]],
                    dark, base, hi, rimRGB, 0.20, 0.85, Math.round(px)
                )
                // Horizontal optical busbar bridge to core
                g.strokeStyle = this.rgb(rimRGB, 0.22)
                g.lineWidth = 2
                g.beginPath()
                g.moveTo(px - side * pw * 0.35, cy)
                g.lineTo(cx + side * rOuter * 0.92, cy)
                g.stroke()
            }

            // Hand-painted outer superconducting torus & concentric harmonic calibration rings
            g.save()
            g.translate(cx, cy)
            for (let k = 0; k < 2; k++) {
                const rr = rOuter * (k === 0 ? 1 : 0.72)
                g.strokeStyle = this.rgb(k === 0 ? base : dark, 0.82)
                g.lineWidth = k === 0 ? 16 : 9
                g.beginPath()
                g.arc(0, 0, rr, 0, Math.PI * 2)
                g.stroke()

                g.strokeStyle = this.rgb(k === 0 ? rimRGB : accentRGB, k === 0 ? 0.28 : 0.34)
                g.lineWidth = k === 0 ? 1.8 : 1.4
                g.beginPath()
                g.arc(0, 0, rr, -Math.PI * 0.82, Math.PI * 0.24)
                g.stroke()
            }
            // Precision cardinal calibration ticks around computational ring
            g.strokeStyle = this.rgb(accentRGB, 0.28)
            g.lineWidth = 1.6
            for (let i = 0; i < 12; i++) {
                const ang = (i / 12) * Math.PI * 2
                g.beginPath()
                g.moveTo(Math.cos(ang) * rOuter * 0.58, Math.sin(ang) * rOuter * 0.58)
                g.lineTo(Math.cos(ang) * rOuter * 0.67, Math.sin(ang) * rOuter * 0.67)
                g.stroke()
            }
            g.restore()
        } else if (layer.kind === "titleButtresses") {
            // Near dark chamber buttresses framing outer left/right viewport margins
            for (const side of [-1, 1]) {
                const xEdge = side < 0 ? period * 0.06 : period * 0.94
                const bw = 96
                this.paintRockFacet(
                    g,
                    side < 0
                        ? [[0, h * 0.14], [bw, h * 0.22], [bw * 0.76, h * 0.62], [bw * 1.15, h], [0, h]]
                        : [[period, h * 0.14], [period - bw, h * 0.22], [period - bw * 0.76, h * 0.62], [period - bw * 1.15, h], [period, h]],
                    dark, base, hi, rimRGB, 0.22, 0.9, side < 0 ? 101 : 203
                )
                // Clean diagonal tension strut
                this.brushStroke(
                    g,
                    side < 0 ? xEdge * 0.5 : period - xEdge * 0.5, h * 0.22,
                    side < 0 ? bw * 1.4 : period - bw * 1.4, h * 0.42,
                    7, this.rgb(dark, 0.85), 0, true
                )
            }
        }
        return c
    },

    build() {
        const w = window.innerWidth
        const h = window.innerHeight
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
        this.dpr = dpr
        const period = Math.max(w, 2000)
        const layerH = Math.round(h * 1.32)
        const rand = this.rng(this.hash(this.key))
        const [themeName, blockMaterial] = this.lookFor(this.name)
        const theme = this.themes[themeName] || this.themes.researchFacility
        this.themeName = themeName
        this.blockMaterial = blockMaterial
        this.wallAlpha = 1
        this._obsScreens = []

        // Preserve explicit per-level bullet color overrides (e.g. "white"), boost default black bullets on dark scenes
        if (color.bullet === "#000" || this.appliedBulletColor) {
            color.bullet = theme.bulletColor || "#e2ecf7"
            this.appliedBulletColor = true
        }

        // 1. Pre-bake crisp DPR-scaled sky + stars + planetary silhouettes + volumetric light shafts
        const sky = this.makeCanvas(w * dpr, h * dpr)
        const sg = sky.getContext("2d")
        sg.setTransform(dpr, 0, 0, dpr, 0, 0)
        const skyGrad = sg.createLinearGradient(0, 0, 0, h)
        for (const [stop, hex] of theme.skyStops) skyGrad.addColorStop(stop, hex)
        sg.fillStyle = skyGrad
        sg.fillRect(0, 0, w, h)
        const skyGrain = this.getGrainPattern(sg)
        if (skyGrain) {
            sg.save()
            sg.globalAlpha = 0.52
            sg.fillStyle = skyGrain
            sg.fillRect(0, 0, w, h)
            sg.restore()
        }

        // Subtle wide painterly atmospheric gouache sky sweeps (removes clinical gradient flatness)
        const skySweepRGB = (theme.rearHaze && theme.rearHaze.color) || [220, 232, 244]
        for (let s = 0; s < 10; s++) {
            const sx = rand() * w * 0.85
            const sy = h * (0.08 + rand() * 0.56)
            const sw = w * (0.18 + rand() * 0.28)
            const a = 0.025 + rand() * 0.03
            this.brushStroke(sg, sx, sy, sx + sw, sy + (rand() - 0.5) * 28, 34 + rand() * 38, this.rgb(skySweepRGB, a), (rand() - 0.5) * 24, true)
        }

        if (theme.stars) {
            for (let i = 0; i < theme.stars; i++) {
                const alpha = 0.16 + 0.58 * rand()
                const sz = rand() < 0.85 ? 1.1 : 1.6
                sg.fillStyle = this.rgb([224, 236, 255], alpha)
                sg.fillRect(rand() * w, rand() * h * 0.84, sz, sz)
            }
        }

        if (theme.aurora) {
            this.drawSkyAurora(sg, w, h, theme.aurora)
        }

        if (theme.sun) {
            this.drawSkySun(sg, w, h, theme.sun)
        }

        if (theme.clouds) {
            this.drawSkyClouds(sg, w, h, theme.clouds, rand)
        }

        if (theme.planet) {
            const p = theme.planet
            const px = w * p.x
            const py = h * p.y
            const pr = Math.min(w, h) * p.r
            const pHi = this.mix(p.color, p.rim || [232, 244, 255], 0.24)
            const pSh = this.mix(p.color, [4, 7, 12], 0.45)
            const halo = sg.createRadialGradient(px, py, pr * 0.88, px, py, pr * 1.26)
            halo.addColorStop(0, this.rgb(p.rim, 0.22))
            halo.addColorStop(1, this.rgb(p.rim, 0))
            sg.fillStyle = halo
            sg.beginPath()
            sg.arc(px, py, pr * 1.26, 0, Math.PI * 2)
            sg.fill()

            sg.save()
            sg.beginPath()
            sg.arc(px, py, pr, 0, Math.PI * 2)
            sg.fillStyle = this.rgb(p.color, 0.96)
            sg.fill()
            sg.clip()
            // Broad curved gouache washes across planetary sphere
            for (let b = 0; b < 6; b++) {
                const by = py - pr * 0.65 + b * pr * 0.26
                this.brushStroke(sg, px - pr, by, px + pr, by - pr * 0.18, pr * 0.24, this.rgb(b < 3 ? pHi : pSh, 0.18), -pr * 0.12, true)
            }
            if (p.continent) {
                const contHi = this.mix(p.continent, p.rim || [240, 248, 255], 0.22)
                sg.fillStyle = this.rgb(p.continent, 0.62)
                sg.beginPath()
                sg.ellipse(px - pr * 0.22, py - pr * 0.18, pr * 0.34, pr * 0.20, -0.35, 0, Math.PI * 2)
                sg.ellipse(px + pr * 0.26, py + pr * 0.10, pr * 0.28, pr * 0.32, 0.42, 0, Math.PI * 2)
                sg.ellipse(px - pr * 0.08, py + pr * 0.36, pr * 0.26, pr * 0.16, 0.18, 0, Math.PI * 2)
                sg.fill()
                this.brushStroke(sg, px - pr * 0.44, py - pr * 0.22, px + pr * 0.04, py - pr * 0.12, pr * 0.12, this.rgb(contHi, 0.28), -6, true)
                this.brushStroke(sg, px - pr * 0.45, py - pr * 0.38, px + pr * 0.32, py - pr * 0.34, pr * 0.11, "rgba(232, 246, 255, 0.18)", -8, true)
                this.brushStroke(sg, px - pr * 0.25, py + pr * 0.24, px + pr * 0.44, py + pr * 0.28, pr * 0.09, "rgba(232, 246, 255, 0.15)", -5, true)
            } else {
                this.brushStroke(sg, px - pr * 0.42, py - pr * 0.22, px - pr * 0.05, py - pr * 0.12, pr * 0.24, this.rgb(p.rim, 0.08), -4, true)
                this.brushStroke(sg, px, py + pr * 0.20, px + pr * 0.32, py + pr * 0.26, pr * 0.18, this.rgb(p.rim, 0.07), -3, true)
            }
            sg.restore()

            sg.strokeStyle = this.rgb(p.rim, 0.42)
            sg.lineWidth = 2.4
            sg.lineCap = "round"
            sg.beginPath()
            sg.arc(px, py, pr - 1, -Math.PI * 0.9, -Math.PI * 0.12)
            sg.stroke()
            if (p.ring) {
                sg.strokeStyle = this.rgb(p.rim, 0.28)
                sg.lineWidth = 3.6
                sg.beginPath()
                sg.ellipse(px, py, pr * 1.65, pr * 0.34, -0.22, Math.PI * 0.05, Math.PI * 0.95)
                sg.stroke()
                sg.strokeStyle = this.rgb([245, 250, 255], 0.16)
                sg.lineWidth = 1.4
                sg.beginPath()
                sg.ellipse(px, py, pr * 1.56, pr * 0.31, -0.22, Math.PI * 0.12, Math.PI * 0.85)
                sg.stroke()
            }
        }

        if (theme.lightShafts) {
            this.drawLightShafts(sg, w, h, theme.lightShafts)
        }

        const wash = theme.glow || theme.firelight || theme.cavernGlow || theme.amberWash || theme.glacialGlow || theme.cyanWash
        if (wash) {
            const wx = w * wash.x
            const wy = h * wash.y
            const wr = Math.max(w, h) * wash.r
            const wGrad = sg.createRadialGradient(wx, wy, 0, wx, wy, wr)
            wGrad.addColorStop(0, this.rgb(wash.color, wash.alpha))
            wGrad.addColorStop(1, this.rgb(wash.color, 0))
            sg.fillStyle = wGrad
            sg.fillRect(0, 0, w, h)
        }
        if (theme.rearHaze) {
            const hz = theme.rearHaze
            const hGrad = sg.createLinearGradient(0, hz.fromTop ? 0 : h, 0, hz.fromTop ? h * 0.55 : h * 0.38)
            hGrad.addColorStop(0, this.rgb(hz.color, hz.alpha))
            hGrad.addColorStop(1, this.rgb(hz.color, 0))
            sg.fillStyle = hGrad
            sg.fillRect(0, 0, w, h)
        }
        this.skyCanvas = sky

        // 2. Pre-bake seamless parallax silhouette layers and pack into a shared GPU layer atlas
        this.layers = theme.layers.map((layer) => ({
            depth: layer.depth,
            period,
            canvas: this.buildLayer(period, layerH, rand, layer),
            y: -h * 0.16,
            atlas: null,
            sx: 0,
            sy: 0,
            sw: period,
            sh: layerH,
        }))
        if (typeof spriteAtlas !== "undefined") {
            this.layerAtlasCanvas = spriteAtlas.packParallaxLayers(this.layers)
        }
        this.rearHaze = null

        // 3. Pooled atmospheric particle system + subtle sprites
        this.fxKind = theme.fx.kind
        this.fxColor = theme.fx.color
        this.fxColorAlt = theme.fx.alt || theme.fx.color
        this.fxDepth = theme.fx.depth
        this.fxSprite = this.makeGlowSprite(this.fxColor)
        this.fxSpriteAlt = this.makeGlowSprite(this.fxColorAlt)
        this.vaporSprite = this.makeVaporSprite(this.fxColorAlt)
        const baseParticles = theme.fx.count
        this._baseFxCount = baseParticles
        const neededParticles = baseParticles
        while (this.particlePool.length < baseParticles) {
            this.particlePool.push({ x: 0, y: 0, r: 1, zScale: 1, vx: 0, vy: 0, phase: 0, speed: 1, rot: 0, spin: 0, shape: 0, alt: false, vapor: false })
        }
        this.particles.length = neededParticles
        for (let i = 0; i < baseParticles; i++) {
            const p = this.particlePool[i]
            p.x = rand() * w
            p.y = rand() * h
            p.zScale = 0.78 + rand() * 0.50
            p.r = (0.75 + rand() * 1.35) * p.zScale
            p.vx = (rand() - 0.5) * 16
            p.vy = (rand() - 0.5) * 14
            p.phase = rand() * Math.PI * 2
            p.speed = 0.50 + rand() * 0.90
            p.rot = rand() * Math.PI * 2
            p.spin = (rand() - 0.5) * 2.2
            p.shape = Math.floor(rand() * 3)
            p.alt = rand() < 0.34
            p.vapor = this.fxKind === "vaporDust" && rand() < 0.24
            this.particles[i] = p
        }

        // 3b. Pre-bake restrained animated environmental overlay descriptors & shared Sprite Atlas
        this.cloudSprite = theme.clouds ? this.buildCloudSprite(theme.clouds) : null
        this.animCfg = this.buildAnimSpec(themeName, theme, rand, period)
        this.fgTopCanvas = null
        this.fgBotCanvas = null
        if (this.propAtlas && this.propAtlas.dispose) this.propAtlas.dispose()
        this.propAtlas = (typeof spriteAtlas !== "undefined")
            ? spriteAtlas.buildBackdropAtlas({
                fxColor: this.fxColor,
                fxColorAlt: this.fxColorAlt,
                cloudSprite: this.cloudSprite,
                animCfg: this.animCfg,
                rgbFn: (c, a) => this.rgb(c, a),
            })
            : null

        // 3c. Configure Canvallax Scene & Tracker for GPU-friendly depth parallax compositing
        this.setupCanvallaxScene(w, h)

        // 4. Material textures (load primary material tiles & pack shared tile sheet atlas)
        const manifest = this.getMapManifest(this.name)
        const genId = this._generationId
        const matCfg = this.materialConfigs[blockMaterial] || this.materialConfigs.stone
        const S = this.textureRegistry.tileSizeForQuality(this.textureQuality)
        const tileCanvases = [0, 1, 2].map((idx) => {
            const tileKey = `${blockMaterial}|${idx}|${S}`
            return this.textureRegistry.getOrLoad(tileKey, () => this.buildMaterialTile(blockMaterial, idx, "ngon")) || this.buildFallbackTile(blockMaterial, idx)
        })
        if (typeof spriteAtlas !== "undefined") {
            this.tileAtlas = spriteAtlas.packTileSheet(tileCanvases, S)
        }
        this.blockPatterns = this.ctx && typeof this.ctx.createPattern === "function"
            ? tileCanvases.map((tile) => (tile && tile.width > 0 ? this.ctx.createPattern(tile, "repeat") : (matCfg.fallbackHex || null)))
            : []
        this.blockEdges = [...matCfg.blockEdges]
        const wallTile = tileCanvases[1] && tileCanvases[1].width > 0
            ? this.buildMacroWallCanvas(tileCanvases[1], blockMaterial, this.key, S)
            : null
        this.wallFill = this.ctx && typeof this.ctx.createPattern === "function" && wallTile && wallTile.width > 0
            ? this.ctx.createPattern(wallTile, "repeat")
            : (matCfg.fallbackHex || color.map)
        this.wallEdge = matCfg.edge
        const topSpec = this.getTopLayerSpec(blockMaterial, matCfg)
        this.wallTopCap = topSpec.cap
        this.wallTopRim = topSpec.rim
        this.wallTopStyle = topSpec.style
        this.wallTopWidth = topSpec.width
        this.wallTopShadow = topSpec.shadow
        if (this.name === "gravitron" && typeof gravitronRenderer !== "undefined") {
            const gravTiles = gravitronRenderer.getBlockTileCanvases()
            if (this.ctx && typeof this.ctx.createPattern === "function") {
                this.blockPatterns = gravTiles.map((tile) => this.ctx.createPattern(tile, "repeat"))
            }
            this.blockEdges = ["#0d0f12", "#2a5c66", "#5a6156"]
            this.wallEdge = "#0d0f12"
            this.wallOuterEdge = "#0d0f12"
            this.wallTopCap = "#4f6d3a"
            this.wallTopRim = "#d9ed92"
            this.wallTopStyle = "moss"
            gravitronRenderer.invalidateTerrain()
        }
        if (this.name === "satellite" && typeof satelliteRenderer !== "undefined") {
            const satTiles = satelliteRenderer.getBlockTileCanvases()
            if (this.ctx && typeof this.ctx.createPattern === "function") {
                this.blockPatterns = satTiles.map((tile) => this.ctx.createPattern(tile, "repeat"))
            }
            this.blockEdges = ["#0b0e14", "#64dfdf", "#c79616"]
            this.wallEdge = "#0b0e14"
            this.wallOuterEdge = "#0b0e14"
            this.wallTopCap = "#e6ecf2"
            this.wallTopRim = "#64dfdf"
            this.wallTopStyle = "ceramic"
            satelliteRenderer.invalidateTerrain()
        }
        if (this.name === "flocculation" && typeof flocculationRenderer !== "undefined") {
            const flocTiles = flocculationRenderer.getBlockTileCanvases()
            if (this.ctx && typeof this.ctx.createPattern === "function") {
                this.blockPatterns = flocTiles.map((tile) => this.ctx.createPattern(tile, "repeat"))
            }
            this.blockEdges = ["#0a0f12", "#64dfdf", "#2c5e54"]
            this.wallEdge = "#0a0f12"
            this.wallOuterEdge = "#0a0f12"
            this.wallTopCap = "#2c5e54"
            this.wallTopRim = "#64dfdf"
            this.wallTopStyle = "moss"
            flocculationRenderer.invalidateTerrain()
        }
        if (this.name === "sewers" && typeof sewersRenderer !== "undefined") {
            const sewTiles = sewersRenderer.getBlockTileCanvases()
            if (this.ctx && typeof this.ctx.createPattern === "function") {
                this.blockPatterns = sewTiles.map((tile) => this.ctx.createPattern(tile, "repeat"))
            }
            this.blockEdges = ["#0a0f0e", "#3a2e28", "#24312d"]
            this.wallEdge = "#0a0f0e"
            this.wallOuterEdge = "#0a0f0e"
            this.wallTopCap = "#3c5e41"
            this.wallTopRim = "#5f8a5b"
            this.wallTopStyle = "moss"
            sewersRenderer.invalidateTerrain()
        }
        if (this.name === "corridor" && typeof corridorRenderer !== "undefined") {
            const corTiles = corridorRenderer.getBlockTileCanvases()
            if (this.ctx && typeof this.ctx.createPattern === "function") {
                this.blockPatterns = corTiles.map((tile) => this.ctx.createPattern(tile, "repeat"))
            }
            this.blockEdges = ["#0a0d0f", "#5c3a28", "#8c6d3f"]
            this.wallEdge = "#0a0d0f"
            this.wallOuterEdge = "#0a0d0f"
            this.wallTopCap = "#5c3a28"
            this.wallTopRim = "#8c6d3f"
            this.wallTopStyle = "metal"
            corridorRenderer.invalidateTerrain()
        }
        if ((this.name === "skyscrapers" || this.name === "rooftops") && typeof skyscrapersRenderer !== "undefined") {
            const skyTiles = skyscrapersRenderer.getBlockTileCanvases()
            if (this.ctx && typeof this.ctx.createPattern === "function") {
                this.blockPatterns = skyTiles.map((tile) => this.ctx.createPattern(tile, "repeat"))
            }
            this.blockEdges = ["#0b0e12", "#4a5358", "#c99a2e"]
            this.wallEdge = "#0b0e12"
            this.wallOuterEdge = "#0b0e12"
            this.wallTopCap = "#4a5358"
            this.wallTopRim = "#5c8047"
            this.wallTopStyle = "moss"
            skyscrapersRenderer.invalidateTerrain()
        }

        // Schedule secondary accent material textures incrementally after initial frame
        if (this.name !== "gravitron" && this.name !== "satellite" && this.name !== "flocculation" && this.name !== "sewers" && this.name !== "corridor" && this.name !== "skyscrapers" && this.name !== "rooftops" && manifest.optional && manifest.optional.length) {
            const batch = []
            for (const secMat of manifest.optional) {
                for (const idx of [0, 1]) {
                    batch.push({
                        key: `${secMat}|${idx}|${S}`,
                        material: secMat,
                        idx,
                        build: () => this.buildMaterialTile(secMat, idx, "ngon"),
                    })
                }
            }
            this.textureRegistry.scheduleBatch(batch, genId, (item, tile) => {
                if (genId !== this._generationId || this.isOff || !tile || !tile.width) return
                if (!this.ctx || typeof this.ctx.createPattern !== "function") return
                const secCfg = this.materialConfigs[item.material]
                const pat = this.ctx.createPattern(tile, "repeat")
                if (pat) this.blockPatterns.push(pat)
                if (secCfg && secCfg.blockEdges && secCfg.blockEdges.length) {
                    this.blockEdges.push(secCfg.blockEdges[item.idx % secCfg.blockEdges.length])
                }
            })
        }

        const target = this.camera()
        this.cam = { x: target.x, y: target.y }
        this.render(0)
    },

    setupCanvallaxScene(w, h) {
        if (typeof canvallax === "undefined" || !this.canvas) {
            this.canvallaxScene = null
            return
        }
        const backdrop = this
        if (!this._canvallaxTracker) {
            const CameraTracker = canvallax.createTracker({
                playing: false,
                invert: true,
                _render() {
                    return backdrop.cam || { x: 0, y: 0 }
                },
            })
            this._canvallaxTracker = CameraTracker()
        }
        if (!this._CanvallaxLayerClass) {
            this._CanvallaxLayerClass = canvallax.createElement({
                type: "parallaxLayer",
                parallaxDepth: 0.2,
                layerIndex: 0,
                draw(ctx, coords) {
                    const layer = backdrop.layers && backdrop.layers[this.layerIndex]
                    if (!layer) return
                    const cw = backdrop.canvallaxScene ? backdrop.canvallaxScene.width : window.innerWidth
                    const ch = backdrop.canvallaxScene ? backdrop.canvallaxScene.height : window.innerHeight
                    const camX = (backdrop.cam && backdrop.cam.x) || 0
                    const camY = (backdrop.cam && backdrop.cam.y) || 0
                    const maxVertShift = ch * 0.16
                    const baseShiftX = coords && Number.isFinite(coords[0]) ? coords[0] : camX * layer.depth
                    const x = backdrop.wrap(baseShiftX, layer.period) - layer.period
                    const rawY = camY * layer.depth * 0.22
                    const y = layer.y + maxVertShift * Math.tanh(rawY / Math.max(1, maxVertShift))
                    if (y > ch || y + layer.sh < 0) return
                    const src = layer.atlas || layer.canvas
                    if (!src) return
                    for (let drawX = x; drawX < cw; drawX += layer.period) {
                        if (drawX + layer.period <= 0 || drawX >= cw) continue
                        if (layer.atlas) {
                            ctx.drawImage(src, layer.sx, layer.sy, layer.sw, layer.sh, drawX, y, layer.sw, layer.sh)
                        } else {
                            ctx.drawImage(src, drawX, y)
                        }
                    }
                },
            })
        }
        const scene = canvallax.Scene({
            canvas: this.canvas,
            playing: false,
            clearFrames: false,
            fullscreen: false,
            includeStyles: false,
            width: w,
            height: h,
        })
        scene.ctx = this.ctx
        scene.width = w
        scene.height = h
        this._canvallaxTracker.length = 0
        this._canvallaxTracker.add(scene)

        const skyEl = canvallax.Element({
            zIndex: 0,
            fixed: true,
            draw(ctx) {
                const cw = scene.width
                const ch = scene.height
                if (backdrop.skyCanvas) ctx.drawImage(backdrop.skyCanvas, 0, 0, cw, ch)
                backdrop.drawAnimatedBackdrop(ctx, cw, ch, backdrop.cam || { x: 0, y: 0 }, "sky")
            },
        })
        scene.add(skyEl)

        for (let idx = 0; idx < this.layers.length; idx++) {
            const l = this.layers[idx]
            const layerEl = this._CanvallaxLayerClass({
                z: 1,
                zIndex: (idx + 1) * 10,
                parallaxDepth: l.depth,
                layerIndex: idx,
                getCoords() {
                    const cam = backdrop.cam || { x: 0, y: 0 }
                    return [cam.x * this.parallaxDepth, cam.y * this.parallaxDepth]
                },
            })
            scene.add(layerEl)
        }

        const midEl = canvallax.Element({
            zIndex: 25,
            fixed: true,
            draw(ctx) {
                backdrop.drawAnimatedBackdrop(ctx, scene.width, scene.height, backdrop.cam || { x: 0, y: 0 }, "mid")
            },
        })
        scene.add(midEl)
        this.canvallaxScene = scene
    },

    buildCloudSprite(cloudsCfg) {
        const band = Array.isArray(cloudsCfg) ? cloudsCfg[0] : cloudsCfg
        const topRGB = (band && (band.topColor || band.color)) || [255, 250, 240]
        const botRGB = (band && (band.botColor || band.shade)) || [196, 212, 226]
        const cw = 320
        const ch = 84
        const c = this.makeCanvas(cw, ch)
        const g = c.getContext("2d")
        if (!g) return c
        // Cool lower cumulus belly shadow sweep
        this.brushStroke(g, 28, ch * 0.64, cw - 28, ch * 0.66, ch * 0.30, this.rgb(botRGB, 0.22), 4, true)
        // Sculpted warm gouache billow puffs
        g.fillStyle = this.rgb(topRGB, 0.26)
        g.beginPath()
        g.ellipse(cw * 0.28, ch * 0.50, cw * 0.22, ch * 0.24, 0, 0, Math.PI * 2)
        g.ellipse(cw * 0.48, ch * 0.38, cw * 0.20, ch * 0.30, 0, 0, Math.PI * 2)
        g.ellipse(cw * 0.69, ch * 0.52, cw * 0.20, ch * 0.22, 0, 0, Math.PI * 2)
        g.fill()
        // Sunlit top crest dry-brush sweep
        this.brushStroke(g, cw * 0.20, ch * 0.32, cw * 0.72, ch * 0.36, 12, this.rgb(topRGB, 0.32), -9, true)
        return c
    },

    buildAnimSpec(themeName, theme, rand, period) {
        const spec = {
            clouds: Boolean(theme.clouds),
            cloudY: (Array.isArray(theme.clouds) ? theme.clouds[0].y : (theme.clouds && theme.clouds.yMin)) || 0.22,
            cloudSpeed: 6 + rand() * 5,
            shaftPulse: Boolean(theme.lightShafts && theme.lightShafts.length),
            shafts: (theme.lightShafts || []).map((s, idx) => ({
                x: s.x, topW: s.topW || 0.1, botW: s.botW || 0.24, tilt: s.tilt || 0.08,
                color: s.color, alpha: s.alpha || 0.10, phase: idx * 1.9 + rand() * 2,
            })),
            rotors: [],
            beacons: [],
            vines: [],
            probes: [],
            crtScreens: [],
            mistColor: (theme.rearHaze && theme.rearHaze.color) || [180, 210, 220],
            mistAlpha: ["reservoir", "sewers", "flocculation", "lock", "pavilion", "aerie", "subway", "furnace"].includes(themeName) ? 0.10 : (themeName === "initial" ? 0.025 : 0.04),
            mistSpeed: 8 + rand() * 6,
            period,
        }
        const fgLayer = theme.layers && theme.layers[theme.layers.length - 1]
        const midLayer = theme.layers && theme.layers[1]
        const mechColor = (midLayer && midLayer.color) || [44, 54, 66]
        const rimColor = (midLayer && midLayer.rim) || (fgLayer && fgLayer.rim) || [150, 178, 198]

        if (["factory", "reactor", "substructure", "furnace", "warehouse", "lock", "HVAC", "chute", "refinery"].includes(themeName)) {
            for (let i = 0; i < 3; i++) {
                spec.rotors.push({
                    x: (i + 0.25 + rand() * 0.5) / 3 * period,
                    yFrac: 0.26 + rand() * 0.44,
                    r: 34 + rand() * 34,
                    blades: themeName === "substructure" ? 8 : 5,
                    speed: (i % 2 === 0 ? 1 : -1) * (0.28 + rand() * 0.26),
                    phase: rand() * Math.PI * 2,
                    color: this.rgb(mechColor, 0.42),
                    rim: this.rgb(rimColor, 0.22),
                    gear: themeName === "substructure",
                })
            }
            const beaconRGB = themeName === "substructure" ? [246, 92, 88]
                : (themeName === "reactor" ? [88, 226, 244] : [252, 184, 78])
            for (let i = 0; i < 4; i++) {
                spec.beacons.push({
                    x: (i + 0.15 + rand() * 0.7) / 4 * period,
                    yFrac: 0.22 + rand() * 0.52,
                    color: beaconRGB,
                    phase: rand() * Math.PI * 2,
                    speed: 1.5 + rand() * 1.1,
                })
            }
        }
        if (["reservoir", "sewers", "pavilion", "aerie", "office", "flocculation", "cavern", "ruins"].includes(themeName)) {
            const vCol = (fgLayer && fgLayer.vineColor) || [58, 134, 74]
            const lCol = (fgLayer && fgLayer.leafColor) || [88, 168, 92]
            for (let i = 0; i < 5; i++) {
                spec.vines.push({
                    x: (i + 0.15 + rand() * 0.7) / 5 * period,
                    len: 42 + rand() * 48,
                    phase: rand() * Math.PI * 2,
                    speed: 0.75 + rand() * 0.45,
                    vineColor: this.rgb(vCol, 0.65),
                    leafColor: this.rgb(lCol, 0.72),
                })
            }
        }
        if (themeName === "initial") {
            spec.crtScreens = (this._obsScreens || []).slice()
            for (let i = 0; i < 5; i++) {
                spec.beacons.push({
                    x: (i + 0.16 + rand() * 0.68) / 5 * period,
                    yFrac: 0.36 + rand() * 0.36,
                    color: i % 5 === 4 ? [232, 86, 108] : (i % 2 === 0 ? [84, 222, 218] : [246, 190, 92]),
                    phase: rand() * Math.PI * 2,
                    speed: 1.4 + rand() * 1.2,
                })
            }
        }
        if (["satellite", "interferometer", "gravitron", "final", "towers", "orbital"].includes(themeName)) {
            const pCol = (midLayer && (midLayer.accent || midLayer.beamA)) || [148, 214, 250]
            for (let i = 0; i < 2; i++) {
                spec.probes.push({
                    x: rand() * period,
                    yFrac: 0.22 + i * 0.22 + rand() * 0.1,
                    speed: (i === 0 ? 1 : -0.75) * (9 + rand() * 6),
                    color: this.rgb(mechColor, 0.78),
                    accent: pCol,
                    phase: rand() * Math.PI * 2,
                })
            }
        }
        return spec
    },

    // Pre-bake asymmetric biome-coherent Layer 4 foreground silhouettes with generous negative space (zero continuous ceiling bars)
    buildForegroundStrips() {
        this.fgTopCanvas = null
        this.fgBotCanvas = null
    },
    _unusedBuildForegroundStrips(theme, rand, themeName = "") {
        const P = 2400
        const topH = 220
        this.fgPeriod = P
        const fgLayer = (theme.layers && theme.layers[theme.layers.length - 1]) || {}
        const baseRGB = fgLayer.color || [20, 26, 34]
        const darkRGB = this.mix(baseRGB, [4, 6, 10], 0.52)
        const rimRGB = fgLayer.rim || [130, 158, 186]
        const accRGB = fgLayer.accent || [88, 214, 210]
        const goldRGB = fgLayer.gold || [246, 194, 96]
        const darkCol = this.rgb(darkRGB, 1)
        const rimCol = this.rgb(rimRGB, 0.24)
        const inkCol = this.rgb(this.mix(darkRGB, [2, 4, 8], 0.5), 0.72)

        const archetype = themeName === "initial" ? "observation"
            : (["rooftops", "highrise", "skyscrapers", "aerie", "towers", "pavilion", "orbitalExpanse", "orbital"].includes(themeName) ? "openSky"
            : (["reservoir", "sewers", "flocculation", "emberForest", "deepCaverns", "frozenDepths", "cavern", "ruins"].includes(themeName) ? "organicCavern"
            : (["factory", "warehouse", "furnace", "refinery", "reactor", "substructure", "superstructure", "HVAC", "chute", "lock", "industrialRuins"].includes(themeName) ? "industrial"
            : "cleanroomTransit")))

        const topC = this.makeCanvas(P, topH)
        const tg = topC.getContext("2d")
        if (tg) {
            if (archetype === "openSky") {
                // Wide 75%+ open sky; only 2-3 sparse edge-anchored silhouette forms
                if (themeName === "aerie" || themeName === "pavilion") {
                    const isPav = themeName === "pavilion"
                    const vCol = fgLayer.vineColor ? this.rgb(this.mix(fgLayer.vineColor, [4, 8, 6], 0.35), 1) : darkCol
                    const lCol = fgLayer.leafColor ? this.rgb(this.mix(fgLayer.leafColor, [10, 22, 12], 0.22), 1) : darkCol
                    const clusters = [
                        { x: 260, w: 170, h: 78, dir: 1 },
                        { x: 1460, w: 190, h: 92, dir: -1 },
                    ]
                    for (let i = 0; i < clusters.length; i++) {
                        const cl = clusters[i]
                        this.wrapped(cl.x, P, (xx) => {
                            this.paintRockFacet(tg, [[xx - cl.w * 0.45, 0], [xx - cl.w * 0.30, cl.h * 0.65], [xx + cl.w * 0.28, cl.h * 0.50], [xx + cl.w * 0.45, 0]], darkRGB, baseRGB, [3, 5, 8], null, 0, 0.94, Math.round(cl.x + i * 29), rimRGB)
                            // Organic crooked bough reaching gently into upper frame
                            const bx2 = xx + cl.dir * (cl.w * 0.82)
                            const by2 = cl.h * 0.72 + 22
                            this.brushStroke(tg, xx, cl.h * 0.44, bx2, by2, 7.5, darkCol, -8, true)
                            this.drawVine(tg, xx + cl.dir * cl.w * 0.35, cl.h * 0.55, 42 + rand() * 28, rand, vCol, lCol)
                            this.drawVine(tg, bx2 - cl.dir * 26, by2 - 4, 34 + rand() * 24, rand, vCol, lCol)
                            if (isPav && i === 0) {
                                // Warm paper/iron hanging lantern on pavilion branch tip
                                tg.strokeStyle = darkCol
                                tg.lineWidth = 1.6
                                tg.beginPath(); tg.moveTo(bx2 - 8, by2); tg.lineTo(bx2 - 8, by2 + 24); tg.stroke()
                                const lg = tg.createRadialGradient(bx2 - 8, by2 + 30, 2, bx2 - 8, by2 + 30, 24)
                                lg.addColorStop(0, this.rgb(goldRGB, 0.58))
                                lg.addColorStop(1, this.rgb(goldRGB, 0))
                                tg.fillStyle = lg
                                tg.beginPath(); tg.arc(bx2 - 8, by2 + 30, 24, 0, Math.PI * 2); tg.fill()
                                this.drawBox3D(tg, bx2 - 14, by2 + 22, 12, 16, 4, 2, goldRGB, rimRGB, 0.25, inkCol)
                            }
                        })
                    }
                } else if (themeName === "towers") {
                    for (const cl of [{ x: 340, w: 150, h: 74 }, { x: 1620, w: 170, h: 88 }]) {
                        this.wrapped(cl.x, P, (xx) => {
                            this.paintRockFacet(tg, [[xx - cl.w * 0.5, 0], [xx - cl.w * 0.34, cl.h], [xx + cl.w * 0.34, cl.h * 0.86], [xx + cl.w * 0.5, 0]], darkRGB, baseRGB, [3, 5, 8], null, 0, 0.94, Math.round(cl.x), rimRGB)
                            tg.fillStyle = this.rgb(goldRGB, 0.75)
                            tg.beginPath(); tg.arc(xx, cl.h - 10, 2.5, 0, Math.PI * 2); tg.fill()
                        })
                    }
                } else if (themeName === "orbitalExpanse" || themeName === "orbital") {
                    for (const cl of [{ x: 420, angle: 0.26 }, { x: 1740, angle: -0.22 }]) {
                        this.wrapped(cl.x, P, (xx) => {
                            tg.save()
                            tg.translate(xx, 0)
                            tg.rotate(cl.angle)
                            this.drawBox3D(tg, -22, -16, 44, 96, 8, 3, darkRGB, rimRGB, 0.20, inkCol)
                            this.paintEdgeHighlight(tg, -14, 10, -14, 76, accRGB, 0.35, 1.4, Math.round(cl.x))
                            tg.restore()
                        })
                    }
                } else {
                    // rooftops / highrise / skyscrapers: slender crane jib & antenna corner tips leaving ~78% clear sky
                    for (const cl of [{ x: 300, w: 220, h: 68, flip: 1 }, { x: 1580, w: 140, h: 90, flip: -1 }]) {
                        this.wrapped(cl.x, P, (xx) => {
                            this.drawBox3D(tg, xx - 26, 0, 52, cl.h, 8, 2, darkRGB, rimRGB, 0.18, inkCol)
                            tg.strokeStyle = darkCol
                            tg.lineWidth = 3.2
                            tg.beginPath()
                            tg.moveTo(xx, cl.h * 0.55)
                            tg.lineTo(xx + cl.flip * cl.w, cl.h * 0.22)
                            tg.moveTo(xx, 10)
                            tg.lineTo(xx + cl.flip * cl.w, cl.h * 0.22)
                            tg.stroke()
                            tg.fillStyle = this.rgb([238, 92, 92], 0.80)
                            tg.beginPath(); tg.arc(xx + cl.flip * cl.w, cl.h * 0.22, 2.5, 0, Math.PI * 2); tg.fill()
                        })
                    }
                }
            } else if (archetype === "observation") {
                // Observation Room (~58% clear open spans): architectural ceiling ribs, suspended CRT boom & cable ladders
                // Cluster 1: Acoustic ceiling soffit rib + perforated HVAC intake collar
                this.wrapped(240, P, (xx) => {
                    this.drawBox3D(tg, xx - 92, 0, 184, 58, 12, 4, darkRGB, rimRGB, 0.18, inkCol)
                    this.paintEdgeHighlight(tg, xx - 88, 56, xx + 88, 56, rimRGB, 0.25, 1.4, 240)
                    for (let vx = xx - 68; vx <= xx + 48; vx += 24) {
                        tg.fillStyle = "rgba(2, 4, 8, 0.72)"
                        tg.fillRect(vx, 34, 16, 10)
                    }
                })
                // Cluster 2: Articulated overhead dual-CRT surveillance pod + localized umbilical loop
                this.wrapped(820, P, (xx) => {
                    this.drawBox3D(tg, xx - 34, 0, 68, 42, 8, 2, darkRGB, rimRGB, 0.16, inkCol)
                    this.drawBox3D(tg, xx - 64, 42, 128, 56, 10, 4, darkRGB, rimRGB, 0.18, inkCol)
                    // Twin dim phosphor preview CRTs tucked under soffit
                    tg.fillStyle = "rgba(7, 16, 22, 0.96)"
                    tg.fillRect(xx - 52, 50, 44, 34)
                    tg.fillRect(xx + 8, 50, 44, 34)
                    tg.fillStyle = this.rgb(accRGB, 0.28)
                    tg.fillRect(xx - 48, 56, 36, 4)
                    tg.fillRect(xx - 48, 65, 24, 3)
                    tg.fillStyle = this.rgb(goldRGB, 0.26)
                    tg.fillRect(xx + 12, 56, 32, 4)
                    tg.fillRect(xx + 12, 65, 20, 3)
                    this.drawCatenaryCable(tg, xx - 62, 18, xx - 38, 46, 22, darkCol, 3.4, rimCol)
                    this.drawCatenaryCable(tg, xx + 62, 18, xx + 38, 46, 18, darkCol, 2.8, this.rgb(accRGB, 0.24))
                })
                // Cluster 3: Cantilevered cable-ladder bulkhead + hanging umbilical loop
                this.wrapped(1480, P, (xx) => {
                    this.drawBox3D(tg, xx - 110, 0, 220, 46, 11, 3, darkRGB, rimRGB, 0.17, inkCol)
                    this.drawBox3D(tg, xx - 42, 46, 84, 34, 8, 3, darkRGB, rimRGB, 0.16, inkCol)
                    this.drawCatenaryCable(tg, xx - 96, 30, xx - 42, 56, 26, darkCol, 3.6, rimCol)
                    this.drawCatenaryCable(tg, xx + 42, 56, xx + 96, 30, 24, darkCol, 3.2, rimCol)
                })
                // Cluster 4: Suspended optical surveillance camera boom + telemetry diode
                this.wrapped(2040, P, (xx) => {
                    this.drawBox3D(tg, xx - 58, 0, 116, 52, 10, 3, darkRGB, rimRGB, 0.16, inkCol)
                    tg.save()
                    tg.translate(xx, 52)
                    tg.rotate(-0.34)
                    this.drawBox3D(tg, -16, 0, 32, 46, 7, 3, darkRGB, rimRGB, 0.18, inkCol)
                    tg.fillStyle = this.rgb([232, 86, 108], 0.85)
                    tg.beginPath(); tg.arc(0, 40, 2.4, 0, Math.PI * 2); tg.fill()
                    tg.restore()
                })
            } else if (archetype === "industrial") {
                // Heavy steel crane haunches & biome accents with 55%+ clear negative space
                const clusters = [
                    { x: 250, w: 170, h: 84 },
                    { x: 860, w: 150, h: 66 },
                    { x: 1470, w: 190, h: 92 },
                    { x: 2050, w: 140, h: 72 },
                ]
                for (let i = 0; i < clusters.length; i++) {
                    const cl = clusters[i]
                    this.wrapped(cl.x, P, (xx) => {
                        this.drawBox3D(tg, xx - cl.w * 0.5, 0, cl.w, cl.h * 0.55, 11, 4, darkRGB, rimRGB, 0.18, inkCol)
                        this.drawBox3D(tg, xx - cl.w * 0.28, cl.h * 0.55, cl.w * 0.56, cl.h * 0.45, 9, 3, darkRGB, rimRGB, 0.16, inkCol)
                        this.paintEdgeHighlight(tg, xx - cl.w * 0.48, cl.h * 0.54, xx + cl.w * 0.48, cl.h * 0.54, rimRGB, 0.24, 1.4, Math.round(cl.x))
                        if (i % 2 === 0) {
                            this.drawCatenaryCable(tg, xx - cl.w * 0.46, cl.h * 0.42, xx + cl.w * 0.46, cl.h * 0.42, 26, darkCol, 3.2, rimCol)
                        }
                        if ((themeName === "lock" || themeName === "warehouse") && i === 0) {
                            // Vertical hoist chain links descending cleanly from girder block
                            for (let cy = cl.h; cy < cl.h + 62; cy += 10) {
                                tg.strokeStyle = darkCol; tg.lineWidth = 2.6
                                tg.strokeRect(xx - 4, cy, 8, 8)
                            }
                        } else if ((themeName === "furnace" || themeName === "refinery") && i === 2) {
                            // Heat baffle lip with faint glowing vent seam
                            tg.fillStyle = this.rgb(goldRGB, 0.65)
                            tg.fillRect(xx - 26, cl.h - 14, 52, 3)
                        } else if ((themeName === "HVAC" || themeName === "chute") && i === 1) {
                            for (let vy = 20; vy < cl.h - 10; vy += 11) {
                                tg.fillStyle = "rgba(2, 4, 8, 0.72)"
                                tg.fillRect(xx - 34, vy, 68, 5)
                            }
                        } else if (themeName === "substructure" && i === 0) {
                            // Giant gear segment peeking below bulkhead
                            tg.fillStyle = darkCol
                            tg.beginPath(); tg.arc(xx, cl.h, 34, 0, Math.PI); tg.fill()
                        }
                    })
                }
            } else if (archetype === "organicCavern") {
                const isFrozen = themeName === "frozenDepths"
                const isEmber = themeName === "emberForest" || themeName === "ruins"
                const vCol = fgLayer.vineColor ? this.rgb(this.mix(fgLayer.vineColor, [4, 8, 6], 0.35), 1) : darkCol
                const lCol = fgLayer.leafColor ? this.rgb(this.mix(fgLayer.leafColor, [10, 22, 12], 0.22), 1) : darkCol
                const clusters = [
                    { x: 260, w: 185, h: 82 },
                    { x: 890, w: 155, h: 64 },
                    { x: 1510, w: 200, h: 96 },
                    { x: 2090, w: 150, h: 72 },
                ]
                for (let i = 0; i < clusters.length; i++) {
                    const cl = clusters[i]
                    this.wrapped(cl.x, P, (xx) => {
                        this.paintRockFacet(tg, [[xx - cl.w * 0.52, 0], [xx - cl.w * 0.35, cl.h * 0.76], [xx + cl.w * 0.08, cl.h], [xx + cl.w * 0.38, cl.h * 0.68], [xx + cl.w * 0.52, 0]], darkRGB, baseRGB, [3, 5, 8], null, 0, 0.94, Math.round(cl.x + i * 31), rimRGB)
                        this.paintEdgeHighlight(tg, xx - cl.w * 0.32, cl.h * 0.74, xx + cl.w * 0.34, cl.h * 0.68, rimRGB, 0.24, 1.3, Math.round(cl.x))
                        if (isFrozen) {
                            // Angular ice shards hanging from cavern overhang
                            for (const ox of [-26, 6, 30]) {
                                this.paintRockFacet(tg, [[xx + ox - 11, cl.h * 0.6], [xx + ox, cl.h + 26 + rand() * 24], [xx + ox + 11, cl.h * 0.6]], darkRGB, rimRGB, baseRGB, null, 0, 0.88, Math.round(cl.x + ox), rimRGB)
                            }
                        } else if (!isEmber || i % 2 === 0) {
                            this.drawVine(tg, xx - cl.w * 0.18, cl.h * 0.72, 34 + rand() * 38, rand, vCol, lCol)
                            if (i % 2 === 0) this.drawVine(tg, xx + cl.w * 0.18, cl.h * 0.65, 26 + rand() * 32, rand, vCol, lCol)
                        }
                    })
                }
            } else {
                // cleanroomTransit: beveled baffles, vaulted tunnel arches, interferometer pods, portal cantilevers (~64% clear)
                const isFinal = themeName === "final"
                const clusters = [
                    { x: 280, w: 165, h: 72 },
                    { x: 1020, w: 150, h: 86 },
                    { x: 1760, w: 185, h: 78 },
                ]
                for (let i = 0; i < clusters.length; i++) {
                    const cl = clusters[i]
                    this.wrapped(cl.x, P, (xx) => {
                        this.paintRockFacet(tg, [[xx - cl.w * 0.5, 0], [xx - cl.w * 0.36, cl.h], [xx + cl.w * 0.36, cl.h], [xx + cl.w * 0.5, 0]], darkRGB, baseRGB, [3, 5, 8], null, 0, 0.92, Math.round(cl.x), isFinal ? goldRGB : rimRGB)
                        this.paintEdgeHighlight(tg, xx - cl.w * 0.35, cl.h - 1, xx + cl.w * 0.35, cl.h - 1, isFinal ? goldRGB : accRGB, 0.30, 1.5, Math.round(cl.x) + 11)
                        if (themeName === "interferometer" || themeName === "satellite" || themeName === "gravitron") {
                            tg.fillStyle = this.rgb(accRGB, 0.72)
                            tg.beginPath(); tg.arc(xx, cl.h + 4, 3.2, 0, Math.PI * 2); tg.fill()
                        } else if (themeName === "subway" || themeName === "corridor") {
                            this.drawCatenaryCable(tg, xx - cl.w * 0.48, cl.h * 0.5, xx + cl.w * 0.48, cl.h * 0.5, 22, darkCol, 3.0, rimCol)
                        }
                    })
                }
            }
        }
        this.fgTopCanvas = topC

        // Sparse localized bottom corner foreground clusters (zero full-width border bars; null for open-sky & ultra-clean bays)
        if (archetype === "openSky" || ["testChamber", "interferometer", "final"].includes(themeName)) {
            this.fgBotCanvas = null
        } else {
            const botH = 58
            const botC = this.makeCanvas(P, botH)
            const bg = botC.getContext("2d")
            if (bg) {
                for (const bx of [360, 1660]) {
                    this.wrapped(bx, P, (xx) => {
                        if (archetype === "organicCavern") {
                            this.paintRockFacet(bg, [[xx - 120, botH], [xx - 72, 22], [xx + 18, 12], [xx + 110, botH]], darkRGB, baseRGB, [2, 4, 7], null, 0, 0.94, bx, rimRGB)
                        } else {
                            this.drawBox3D(bg, xx - 90, 16, 180, botH - 12, 10, 4, darkRGB, rimRGB, 0.16, inkCol)
                            if (themeName === "initial") {
                                bg.fillStyle = this.rgb(accRGB, 0.45)
                                bg.fillRect(xx - 48, 22, 18, 3)
                                bg.fillStyle = this.rgb(goldRGB, 0.55)
                                bg.fillRect(xx + 12, 22, 10, 3)
                            }
                        }
                    })
                }
            }
            this.fgBotCanvas = botC
        }
    },

    drawAnimatedBackdrop(g, w, h, cam, stage) {
        if (this.isTitleScene && stage === "sky") {
            this.drawTitleSceneLive(g, w, h, this.animTime)
            return
        }
        const cfg = this.animCfg
        if (!cfg) return
        const t = this.animTime
        const atlas = this.propAtlas && this.propAtlas.canvas ? this.propAtlas : null
        const atlasFrames = atlas ? atlas.frames : null

        if (stage === "sky") {
            // Drifting cloud banks behind mountain/skyline silhouettes (shared atlas + frustum culled)
            const cloudFrame = atlasFrames ? atlasFrames.cloud : null
            if (cfg.clouds && (cloudFrame || this.cloudSprite)) {
                const cw = cloudFrame ? cloudFrame.w : this.cloudSprite.width
                const ch = cloudFrame ? cloudFrame.h : this.cloudSprite.height
                const span = w + cw + 120
                g.globalAlpha = 0.72
                for (let i = 0; i < 3; i++) {
                    const baseX = i * (span / 3) + t * cfg.cloudSpeed * (0.75 + i * 0.18) + cam.x * 0.025
                    const cx = this.wrap(baseX, span) - cw
                    const cy = h * (cfg.cloudY + (i % 2) * 0.06)
                    if (cx + cw < 0 || cx > w || cy + ch < 0 || cy > h) continue
                    if (cloudFrame) {
                        g.drawImage(atlas.canvas, cloudFrame.x, cloudFrame.y, cloudFrame.w, cloudFrame.h, cx, cy, cw, ch)
                    } else if (this.cloudSprite && this.cloudSprite.width) {
                        g.drawImage(this.cloudSprite, cx, cy)
                    }
                }
                g.globalAlpha = 1
            }
            // Gently breathing overhead volumetric light shafts (cached offscreen sprites + frustum culled)
            if (cfg.shaftPulse && cfg.shafts.length) {
                if (!this._shaftCache || this._shaftCache.genId !== this._generationId || this._shaftCache.w !== w || this._shaftCache.h !== h) {
                    const sprites = cfg.shafts.map((s) => {
                        const xTop0 = w * s.x
                        const xBot0 = w * (s.x + s.tilt)
                        const topW = w * s.topW
                        const botW = w * s.botW
                        const minX = Math.floor(Math.min(xTop0 - topW * 0.5, xBot0 - botW * 0.5)) - 2
                        const maxX = Math.ceil(Math.max(xTop0 + topW * 0.5, xBot0 + botW * 0.5)) + 2
                        const sw = Math.max(4, maxX - minX)
                        const sc = this.makeCanvas(sw, h)
                        const sg = sc.getContext("2d")
                        const peak = Math.max(0.04, s.alpha * 1.25)
                        if (sg) {
                            const lxTop = xTop0 - minX
                            const lxBot = xBot0 - minX
                            const grd = sg.createLinearGradient(lxTop, 0, lxBot, h)
                            grd.addColorStop(0, this.rgb(s.color, peak * 0.45))
                            grd.addColorStop(0.6, this.rgb(s.color, peak * 0.2))
                            grd.addColorStop(1, this.rgb(s.color, 0))
                            sg.fillStyle = grd
                            sg.beginPath()
                            sg.moveTo(lxTop - topW * 0.5, 0)
                            sg.lineTo(lxTop + topW * 0.5, 0)
                            sg.lineTo(lxBot + botW * 0.5, h)
                            sg.lineTo(lxBot - botW * 0.5, h)
                            sg.closePath()
                            sg.fill()
                            const innerGrd = sg.createLinearGradient(lxTop, 0, lxBot, h * 0.8)
                            innerGrd.addColorStop(0, this.rgb(s.color, peak * 0.32))
                            innerGrd.addColorStop(1, this.rgb(s.color, 0))
                            sg.fillStyle = innerGrd
                            sg.beginPath()
                            sg.moveTo(lxTop - topW * 0.16, 0)
                            sg.lineTo(lxTop + topW * 0.16, 0)
                            sg.lineTo(lxBot + botW * 0.18, h * 0.82)
                            sg.lineTo(lxBot - botW * 0.18, h * 0.82)
                            sg.closePath()
                            sg.fill()
                        }
                        return { canvas: sc, baseX: minX, peak }
                    })
                    this._shaftCache = { genId: this._generationId, w, h, sprites }
                }
                for (let i = 0; i < cfg.shafts.length; i++) {
                    const s = cfg.shafts[i]
                    const sp = this._shaftCache.sprites[i]
                    if (!sp) continue
                    const sway = Math.sin(t * 0.35 + s.phase) * 0.012
                    const drawX = sp.baseX + w * sway
                    if (drawX + sp.canvas.width < 0 || drawX > w) continue
                    const pulse = 0.024 * Math.sin(t * 0.55 + s.phase)
                    if (pulse <= -s.alpha * 0.4) continue
                    g.globalAlpha = Math.max(0.08, Math.min(1, (s.alpha + pulse) / sp.peak))
                    g.drawImage(sp.canvas, drawX, 0)
                }
                g.globalAlpha = 1
            }
        } else if (stage === "mid") {
            const p = cfg.period
            // Rotating distant industrial fans / clockwork gears (batched from shared propAtlas + frustum culled)
            for (let i = 0; i < cfg.rotors.length; i++) {
                const rot = cfg.rotors[i]
                const ry = h * rot.yFrac + Math.tanh((cam.y * 0.05) / Math.max(1, h * 0.16)) * h * 0.12
                if (ry < -rot.r - 24 || ry > h + rot.r + 24) continue
                const rxBase = this.wrap(rot.x + cam.x * 0.22, p) - p
                const rFrame = atlasFrames && rot.atlasKey ? atlasFrames[rot.atlasKey] : null
                for (let off = 0; off <= p; off += p) {
                    const rx = rxBase + off
                    if (rx < -rot.r - 20 || rx > w + rot.r + 20) continue
                    g.save()
                    g.translate(rx, ry)
                    g.rotate(t * rot.speed + rot.phase)
                    if (rFrame && atlas) {
                        g.drawImage(atlas.canvas, rFrame.x, rFrame.y, rFrame.w, rFrame.h, -rFrame.w * 0.5, -rFrame.h * 0.5, rFrame.w, rFrame.h)
                    } else {
                        g.fillStyle = rot.color
                        g.strokeStyle = rot.rim
                        g.lineWidth = 1.6
                        g.lineCap = "round"
                        g.beginPath()
                        g.arc(0, 0, rot.r, 0, Math.PI * 2)
                        g.stroke()
                        for (let b = 0; b < rot.blades; b++) {
                            const ang = (b / rot.blades) * Math.PI * 2
                            g.save()
                            g.rotate(ang)
                            if (rot.gear) {
                                g.fillRect(-3.5, -rot.r * 1.12, 7, rot.r * 0.28)
                                g.fillRect(-2, -rot.r * 0.9, 4, rot.r * 0.9)
                            } else {
                                g.beginPath()
                                g.moveTo(0, -3)
                                g.lineTo(rot.r * 0.92, -6)
                                g.lineTo(rot.r * 0.92, 3)
                                g.lineTo(0, 4)
                                g.closePath()
                                g.fill()
                            }
                            g.restore()
                        }
                        g.beginPath()
                        g.arc(0, 0, rot.r * 0.18, 0, Math.PI * 2)
                        g.fill()
                    }
                    g.restore()
                }
            }
            // Gently swaying distant hanging vines with painted pointed leaves (frustum culled)
            for (let i = 0; i < cfg.vines.length; i++) {
                const v = cfg.vines[i]
                if (v.len < -20 || 0 > h + 20) continue
                const vxBase = this.wrap(v.x + cam.x * 0.30, p) - p
                const sway = Math.sin(t * v.speed + v.phase) * 9
                for (let off = 0; off <= p; off += p) {
                    const vx = vxBase + off
                    if (vx < -30 || vx > w + 30) continue
                    g.strokeStyle = v.vineColor
                    g.lineWidth = 1.7
                    g.lineCap = "round"
                    g.beginPath()
                    g.moveTo(vx, 0)
                    g.quadraticCurveTo(vx + sway * 0.55, v.len * 0.55, vx + sway, v.len)
                    g.stroke()
                    g.fillStyle = v.leafColor
                    for (const [fFrac, side] of [[0.48, -1], [0.72, 1], [0.96, -1]]) {
                        const lx = vx + sway * fFrac
                        const ly = v.len * fFrac
                        const ang = side * 0.55 + sway * 0.025
                        g.save()
                        g.translate(lx, ly)
                        g.rotate(ang)
                        g.beginPath()
                        g.moveTo(0, 0)
                        g.quadraticCurveTo(4.5, -2.5, 9, 0.2)
                        g.quadraticCurveTo(4.5, 2.8, 0, 0)
                        g.fill()
                        g.restore()
                    }
                }
            }
            // Restrained pulsing status beacons (batched on shared propAtlas + frustum culled)
            for (let i = 0; i < cfg.beacons.length; i++) {
                const bc = cfg.beacons[i]
                const by = h * bc.yFrac + Math.tanh((cam.y * 0.045) / Math.max(1, h * 0.16)) * h * 0.10
                if (by < -20 || by > h + 20) continue
                const pulse = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * bc.speed + bc.phase))
                const bxBase = this.wrap(bc.x + cam.x * 0.20, p) - p
                const bFrame = atlasFrames && bc.atlasKey ? atlasFrames[bc.atlasKey] : null
                for (let off = 0; off <= p; off += p) {
                    const bx = bxBase + off
                    if (bx < -20 || bx > w + 20) continue
                    if (bFrame && atlas) {
                        g.globalAlpha = pulse * 0.85
                        g.drawImage(atlas.canvas, bFrame.x, bFrame.y, bFrame.w, bFrame.h, bx - bFrame.w * 0.5, by - bFrame.h * 0.5, bFrame.w, bFrame.h)
                    } else {
                        g.fillStyle = this.rgb(bc.color, 0.18 * pulse)
                        g.beginPath()
                        g.arc(bx, by, 7, 0, Math.PI * 2)
                        g.fill()
                        g.fillStyle = this.rgb(bc.color, 0.72 * pulse)
                        g.beginPath()
                        g.arc(bx, by, 1.8, 0, Math.PI * 2)
                        g.fill()
                    }
                }
            }
            g.globalAlpha = 1
            // Distant drifting orbital probes (batched on shared propAtlas + frustum culled)
            for (let i = 0; i < cfg.probes.length; i++) {
                const pr = cfg.probes[i]
                const px = this.wrap(pr.x + t * pr.speed + cam.x * 0.08, p) - 40
                if (px < -40 || px > w + 40) continue
                const py = h * pr.yFrac + Math.sin(t * 0.5 + pr.phase) * 7
                if (py < -24 || py > h + 24) continue
                const pFrame = atlasFrames && pr.atlasKey ? atlasFrames[pr.atlasKey] : null
                const glint = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 2.1 + pr.phase))
                if (pFrame && atlas) {
                    g.globalAlpha = 0.78 + 0.22 * glint
                    g.drawImage(atlas.canvas, pFrame.x, pFrame.y, pFrame.w, pFrame.h, px - pFrame.w * 0.5, py - pFrame.h * 0.5, pFrame.w, pFrame.h)
                    g.globalAlpha = 1
                } else {
                    g.fillStyle = pr.color
                    g.fillRect(px - 7, py - 3, 14, 6)
                    g.fillRect(px - 20, py - 1.5, 11, 3)
                    g.fillRect(px + 9, py - 1.5, 11, 3)
                    g.fillStyle = this.rgb(pr.accent, 0.7 * glint)
                    g.beginPath()
                    g.arc(px, py, 1.4, 0, Math.PI * 2)
                    g.fill()
                }
            }
            // Restrained live CRT monitor refresh sweeps, oscilloscope blips, cursor blink, and glitch pulses
            if (cfg.crtScreens && cfg.crtScreens.length && this.layers && this.layers[1]) {
                const layer1 = this.layers[1]
                const layer1H = layer1.sh || (layer1.canvas ? layer1.canvas.height : Math.ceil(h * 1.32))
                const maxVert = h * 0.16
                const layerY1 = layer1.y + maxVert * Math.tanh((cam.y * layer1.depth * 0.22) / Math.max(1, maxVert))
                if (layerY1 <= h + 16 && layerY1 + layer1H >= -16) {
                    const layerX = this.wrap(cam.x * layer1.depth, p) - p
                    for (let baseX = layerX; baseX < w; baseX += p) {
                        for (let i = 0; i < cfg.crtScreens.length; i++) {
                            const scr = cfg.crtScreens[i]
                            const sx = baseX + scr.x
                            if (sx + scr.w < -16 || sx > w + 16) continue
                            const sy = layerY1 + scr.yFrac * layer1H
                            if (sy + scr.h < -16 || sy > h + 16) continue

                            // Subtle phosphor CRT vertical refresh sweep bar
                            const scanY = sy + ((t * 22 + scr.phase * 19) % Math.max(8, scr.h - 4))
                            g.fillStyle = "rgba(168, 240, 255, 0.055)"
                            g.fillRect(sx + 2, scanY, scr.w - 4, 2.2)

                            if (scr.kind === 9) {
                                // Travelling oscilloscope dot tracing live wave
                                const frac = ((t * 0.45 + scr.phase) % 1)
                                const dotX = sx + 4 + frac * (scr.w - 8)
                                const dotY = sy + scr.h * 0.52 + Math.sin(frac * Math.PI * 4 + t * 1.8) * (scr.h * 0.16)
                                g.fillStyle = "rgba(128, 252, 232, 0.85)"
                                g.beginPath(); g.arc(dotX, dotY, 1.9, 0, Math.PI * 2); g.fill()
                            } else if (scr.kind === 10) {
                                // Slow blinking operator log cursor
                                if (Math.sin(t * 3.1 + scr.phase) > 0.15) {
                                    g.fillStyle = "rgba(255, 212, 128, 0.78)"
                                    g.fillRect(sx + scr.w * 0.24, sy + scr.h * 0.68, 4.5, 2.2)
                                }
                            } else if (scr.kind === 11) {
                                // Rare brief chromatic tear pulse
                                const cycle = (t * 0.55 + scr.phase) % 6.0
                                if (cycle > 5.72) {
                                    const gy = sy + scr.h * 0.28 + ((cycle * 140) % (scr.h * 0.45))
                                    g.fillStyle = "rgba(244, 96, 124, 0.34)"
                                    g.fillRect(sx + 3, gy, scr.w - 6, 3)
                                    g.fillStyle = "rgba(110, 246, 255, 0.28)"
                                    g.fillRect(sx + 5, gy + 3, scr.w - 10, 2)
                                }
                            }
                        }
                    }
                }
            }
            // Slowly drifting painted soft floor mist wisp strokes (frustum culled)
            if (cfg.mistAlpha > 0 && h * 0.80 <= h && h * 0.96 >= -50) {
                const mx = this.wrap(t * cfg.mistSpeed + cam.x * 0.24, 520) - 520
                for (let x = mx; x < w + 260; x += 520) {
                    if (x + 440 < 0 || x > w + 40) continue
                    this.brushStroke(g, x + 40, h * 0.90, x + 420, h * 0.88, 42, this.rgb(cfg.mistColor, cfg.mistAlpha * 0.85), -14, true)
                    this.brushStroke(g, x + 110, h * 0.93, x + 360, h * 0.92, 24, this.rgb(cfg.mistColor, cfg.mistAlpha * 0.55), 8, true)
                }
            }
        }
    },

    drawForeground() {
        return
    },

    show() {
        this.canvas.hidden = false
        this.fx.hidden = false
        this.start()
    },

    hide() {
        this.canvas.hidden = true
        this.fx.hidden = true
        this.stop()
        this.wallAlpha = 1
        this.wallFill = null
        this.wallEdge = null
        this.wallTopCap = null
        this.wallTopRim = null
        this.blockPatterns = []
        this.blockEdges = []
        if (this.appliedBulletColor) {
            color.bullet = "#000"
            this.appliedBulletColor = false
        }
    },

    clear() {
        ++this._generationId
        this.isTitleScene = false
        this.textureRegistry.cancelPending()
        this.canvallaxScene = null
        if (this.propAtlas && this.propAtlas.dispose) {
            this.propAtlas.dispose()
            this.propAtlas = null
        }
        this.key = ""
        this.appliedBulletColor = false
        this.hide()
    },

    setOff(isOff) {
        this.isOff = isOff
        if (isOff) return this.hide()
        if (this.isTitleScene) {
            this.buildTitleScene()
            this.show()
            return
        }
        if (!this.key) {
            if (typeof simulation !== "undefined" && simulation.onTitlePage && document.documentElement.classList.contains("modern-ui")) {
                this.showTitle()
            }
            return
        }
        this.build()
        this.show()
    },

    start() {
        if (this.isRunning) return
        this.isRunning = true
        this.lastTime = performance.now()
        const loop = (now) => {
            if (!this.isRunning) return
            const dt = Math.min(0.05, (now - this.lastTime) / 1000)
            this.lastTime = now
            this.render(dt)
            requestAnimationFrame(loop)
        }
        requestAnimationFrame(loop)
    },

    stop() {
        this.isRunning = false
    },

    render(dt) {
        const w = window.innerWidth
        const h = window.innerHeight
        const dpr = this.dpr || Math.min(window.devicePixelRatio || 1, 1.5)
        const pw = Math.max(1, Math.round(w * dpr))
        const ph = Math.max(1, Math.round(h * dpr))
        for (const c of [this.canvas, this.fx]) {
            if (c.width !== pw) {
                c.width = pw
                if (c.style) c.style.width = `${w}px`
            }
            if (c.height !== ph) {
                c.height = ph
                if (c.style) c.style.height = `${h}px`
            }
        }
        const target = this.camera()
        if (!this.cam) this.cam = { x: target.x, y: target.y }
        // m.transX/transY are already smoothly interpolated by m.lookSmoothing; direct lockstep eliminates trailing parallax lag
        this.cam.x = target.x
        this.cam.y = target.y
        const cam = this.cam

        const timeFrozen = typeof m !== "undefined" && m.isTimeDilated
        const paused = typeof simulation !== "undefined" && simulation.paused
        if ((this.isTitleScene || (!paused && !timeFrozen)) && dt > 0) {
            this.animTime += dt
        }

        const g = this.ctx
        g.setTransform(dpr, 0, 0, dpr, 0, 0)
        g.clearRect(0, 0, w, h)

        if (!this.isTitleScene && this.name === "gravitron" && typeof gravitronRenderer !== "undefined") {
            gravitronRenderer.renderBackdrop(g, w, h, cam, this.animTime)
        } else if (!this.isTitleScene && this.name === "satellite" && typeof satelliteRenderer !== "undefined") {
            satelliteRenderer.renderBackdrop(g, w, h, cam, this.animTime)
        } else if (!this.isTitleScene && this.name === "flocculation" && typeof flocculationRenderer !== "undefined") {
            flocculationRenderer.renderBackdrop(g, w, h, cam, this.animTime)
        } else if (!this.isTitleScene && this.name === "sewers" && typeof sewersRenderer !== "undefined") {
            sewersRenderer.renderBackdrop(g, w, h, cam, this.animTime)
        } else if (!this.isTitleScene && this.name === "corridor" && typeof corridorRenderer !== "undefined") {
            corridorRenderer.renderBackdrop(g, w, h, cam, this.animTime)
        } else if (!this.isTitleScene && (this.name === "skyscrapers" || this.name === "rooftops") && typeof skyscrapersRenderer !== "undefined") {
            skyscrapersRenderer.renderBackdrop(g, w, h, cam, this.animTime)
        } else if (!this.isTitleScene && this.canvallaxScene) {
            this.canvallaxScene.width = w
            this.canvallaxScene.height = h
            if (this._canvallaxTracker) this._canvallaxTracker.render()
            this.canvallaxScene.render()
        } else {
            if (this.skyCanvas) g.drawImage(this.skyCanvas, 0, 0, w, h)
            this.drawAnimatedBackdrop(g, w, h, cam, "sky")
            const maxVertShift = h * 0.16
            for (let idx = 0; idx < this.layers.length; idx++) {
                const layer = this.layers[idx]
                const src = layer.atlas || layer.canvas
                if (!src) continue
                const x = this.wrap(cam.x * layer.depth, layer.period) - layer.period
                const rawY = cam.y * layer.depth * 0.22
                const y = layer.y + maxVertShift * Math.tanh(rawY / Math.max(1, maxVertShift))
                const lh = layer.sh || src.height
                if (y <= h && y + lh >= 0) {
                    for (let drawX = x; drawX < w; drawX += layer.period) {
                        if (drawX + layer.period <= 0 || drawX >= w) continue
                        if (layer.atlas) {
                            g.drawImage(src, layer.sx, layer.sy, layer.sw, layer.sh, drawX, y, layer.sw, layer.sh)
                        } else {
                            g.drawImage(src, drawX, y)
                        }
                    }
                }
                if (idx === 1) this.drawAnimatedBackdrop(g, w, h, cam, "mid")
            }
        }

        const f = this.fxCtx
        f.setTransform(dpr, 0, 0, dpr, 0, 0)
        f.clearRect(0, 0, w, h)
        if (this.rearHaze && this.name !== "corridor" && this.name !== "skyscrapers" && this.name !== "rooftops") f.drawImage(this.rearHaze, 0, 0, w, h)
        if (this.name !== "corridor" && this.name !== "skyscrapers" && this.name !== "rooftops") this.drawParticles(f, w, h, dt, cam)
    },

    camera() {
        return { x: m.transX || 0, y: m.transY || 0 }
    },
    wrap(v, period) {
        return ((v % period) + period) % period
    },
    clamp(v, lo, hi) {
        return Math.max(lo, Math.min(hi, v))
    },

    drawParticles(f, w, h, dt, cam) {
        const timeFrozen = typeof m !== "undefined" && m.isTimeDilated
        const moving = !simulation.paused && !timeFrozen && dt > 0
        const kind = this.fxKind
        const colMain = this.rgb(this.fxColor, 1)
        const colAlt = this.rgb(this.fxColorAlt, 1)
        const particleDepth = 0.62 * (this.fxDepth / 1.12)
        const camParallaxX = cam.x * particleDepth
        const camParallaxY = cam.y * particleDepth * 0.72
        const atlas = this.propAtlas && this.propAtlas.canvas ? this.propAtlas : null
        const frames = atlas ? atlas.frames : null

        // Batch simple vector particles into 2 shared Path2D buffers per frame (main & alt tint)
        const mainPath = new Path2D()
        const altPath = new Path2D()
        let hasMainPath = false
        let hasAltPath = false

        for (let i = 0; i < this.particles.length; i++) {
            const p = this.particles[i]
            let stepVx = p.vx * 0.45
            let stepVy = p.vy * 0.35
            if (kind === "embers") {
                stepVx = 6 + Math.sin(p.phase * 1.9) * 11
                stepVy = -(24 + p.speed * 22)
            } else if (kind === "ash") {
                stepVx = 8 + Math.sin(p.phase * 1.4) * 10
                stepVy = -(14 + p.speed * 13)
            } else if (kind === "sparks") {
                stepVx = p.vx * 0.8 + Math.sin(p.phase * 2.4) * 11
                stepVy = 28 + p.speed * 28
            } else if (kind === "snow") {
                stepVx = Math.sin(p.phase * 1.1) * 14 - 5
                stepVy = 20 + p.speed * 18
            } else if (kind === "spores") {
                stepVx = Math.sin(p.phase * 0.9) * 7 + p.vx * 0.25
                stepVy = Math.cos(p.phase * 0.7) * 5 - 7
            } else if (kind === "techMotes") {
                stepVx = p.vx * 0.35 + Math.sin(p.phase) * 4
                stepVy = p.vy * 0.35 + Math.cos(p.phase * 0.8) * 4
            } else if (kind === "cosmic") {
                stepVx = 3 + p.vx * 0.2
                stepVy = p.vy * 0.15
            } else if (kind === "vaporDust") {
                if (p.vapor) {
                    stepVx = 5 + Math.sin(p.phase * 0.7) * 6
                    stepVy = -(10 + p.speed * 9)
                } else {
                    stepVx = 5 + p.vx * 0.35 + Math.sin(p.phase * 0.8) * 4
                    stepVy = p.vy * 0.30 - 3
                }
            } else {
                stepVx = 5 + p.vx * 0.42 + Math.sin(p.phase * 0.8) * 4
                stepVy = p.vy * 0.32 + Math.cos(p.phase * 0.6) * 3
            }

            if (moving) {
                p.phase += dt * p.speed
                p.rot += dt * p.spin
                p.x += stepVx * dt
                p.y += stepVy * dt
            }

            const z = p.zScale || 1
            const px = this.wrap(p.x + camParallaxX * z, w)
            const py = this.wrap(p.y + camParallaxY * z, h)
            // Camera viewport frustum check
            if (px < -42 || px > w + 42 || py < -42 || py > h + 42) continue

            const fade = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(p.phase * 1.35))
            const fill = p.alt ? colAlt : colMain

            if (kind === "vaporDust" && p.vapor) {
                const vRadius = 18 + p.r * 16
                f.globalAlpha = 0.28 * fade
                if (atlas && frames && frames.vapor) {
                    const fr = frames.vapor
                    f.drawImage(atlas.canvas, fr.x, fr.y, fr.w, fr.h, px - vRadius, py - vRadius, vRadius * 2, vRadius * 2)
                } else {
                    f.drawImage(this.vaporSprite, px - vRadius, py - vRadius, vRadius * 2, vRadius * 2)
                }
            } else if (kind === "sparks") {
                const ang = Math.atan2(stepVy, stepVx)
                const len = 3.5 + p.r * 3.8
                const flicker = 0.50 + 0.50 * (0.5 + 0.5 * Math.sin(p.phase * 5.2))
                f.save()
                f.translate(px, py)
                f.rotate(ang)
                f.globalAlpha = 0.75 * flicker
                f.fillStyle = fill
                f.beginPath()
                f.moveTo(len * 0.6, 0)
                f.lineTo(-len * 0.5, -0.75)
                f.lineTo(-len * 0.5, 0.75)
                f.closePath()
                f.fill()
                f.globalAlpha = 0.95 * flicker
                f.fillStyle = "#fff8ec"
                f.fillRect(len * 0.35, -0.5, 1.2, 1.0)
                f.restore()
            } else if (kind === "embers") {
                const flicker = 0.52 + 0.48 * (0.5 + 0.5 * Math.sin(p.phase * 4.2))
                if (p.shape === 0) {
                    const hr = p.r * 2.0
                    f.globalAlpha = 0.26 * flicker
                    const gKey = p.alt ? "glowAlt" : "glowMain"
                    if (atlas && frames && frames[gKey]) {
                        const fr = frames[gKey]
                        f.drawImage(atlas.canvas, fr.x, fr.y, fr.w, fr.h, px - hr, py - hr, hr * 2, hr * 2)
                    } else {
                        f.drawImage(p.alt ? this.fxSpriteAlt : this.fxSprite, px - hr, py - hr, hr * 2, hr * 2)
                    }
                }
                f.save()
                f.translate(px, py)
                f.rotate(p.rot)
                f.globalAlpha = 0.86 * flicker
                f.fillStyle = fill
                f.beginPath()
                f.moveTo(0, -p.r * 1.45)
                f.lineTo(p.r * 0.62, 0.2)
                f.lineTo(0, p.r * 1.15)
                f.lineTo(-p.r * 0.62, 0.2)
                f.closePath()
                f.fill()
                f.restore()
            } else if (kind === "ash") {
                if (p.shape === 0 && !p.alt) {
                    mainPath.moveTo(px + 0.95, py)
                    mainPath.arc(px, py, 0.95, 0, Math.PI * 2)
                    hasMainPath = true
                } else {
                    f.save()
                    f.translate(px, py)
                    f.rotate(p.rot)
                    f.globalAlpha = 0.44 * fade
                    f.fillStyle = fill
                    const s = 0.8 + p.r * 1.1
                    f.beginPath()
                    f.moveTo(-s, -s * 0.4)
                    f.lineTo(s * 0.4, -s * 0.9)
                    f.lineTo(s, s * 0.3)
                    f.lineTo(-s * 0.3, s * 0.8)
                    f.closePath()
                    f.fill()
                    f.restore()
                }
            } else if (kind === "spores") {
                const pulse = 0.38 + 0.45 * (0.5 + 0.5 * Math.sin(p.phase * 2.0))
                if (p.shape === 0) {
                    const hr = p.r * 2.1
                    f.globalAlpha = pulse * 0.30
                    const gKey = p.alt ? "glowAlt" : "glowMain"
                    if (atlas && frames && frames[gKey]) {
                        const fr = frames[gKey]
                        f.drawImage(atlas.canvas, fr.x, fr.y, fr.w, fr.h, px - hr, py - hr, hr * 2, hr * 2)
                    } else {
                        f.drawImage(p.alt ? this.fxSpriteAlt : this.fxSprite, px - hr, py - hr, hr * 2, hr * 2)
                    }
                }
                const targetPath = p.alt ? altPath : mainPath
                const rx = Math.max(0.7, p.r * 0.88)
                const ry = Math.max(0.6, p.r * 0.60)
                targetPath.moveTo(px + rx, py)
                targetPath.ellipse(px, py, rx, ry, p.rot * 0.4, 0, Math.PI * 2)
                if (p.alt) hasAltPath = true
                else hasMainPath = true
            } else if (kind === "techMotes") {
                const mKey = p.alt ? "moteAlt" : "moteMain"
                if (p.shape === 0 && atlas && frames && frames[mKey]) {
                    const fr = frames[mKey]
                    const sz = p.r * 2.4
                    f.save()
                    f.translate(px, py)
                    f.rotate(p.rot * 0.5)
                    f.globalAlpha = 0.45 * fade
                    f.drawImage(atlas.canvas, fr.x, fr.y, fr.w, fr.h, -sz * 0.5, -sz * 0.5, sz, sz)
                    f.restore()
                } else {
                    f.save()
                    f.translate(px, py)
                    f.rotate(p.rot * 0.5)
                    f.globalAlpha = 0.45 * fade
                    f.fillStyle = fill
                    const s = p.r * 1.15
                    f.beginPath()
                    if (p.shape === 0) {
                        f.moveTo(0, -s)
                        f.lineTo(s, 0)
                        f.lineTo(0, s)
                        f.lineTo(-s, 0)
                    } else {
                        f.moveTo(-s * 1.35, 0)
                        f.lineTo(0, -0.55)
                        f.lineTo(s * 1.35, 0)
                        f.lineTo(0, 0.55)
                    }
                    f.closePath()
                    f.fill()
                    f.restore()
                }
            } else if (kind === "snow") {
                if (p.r > 1.75 && p.shape === 0) {
                    f.save()
                    f.translate(px, py)
                    f.rotate(p.rot * 0.4)
                    f.globalAlpha = 0.44 + p.r * 0.14
                    f.strokeStyle = fill
                    f.lineWidth = 0.85
                    f.lineCap = "round"
                    f.beginPath()
                    f.moveTo(-2.1, 0)
                    f.lineTo(2.1, 0)
                    f.moveTo(0, -2.1)
                    f.lineTo(0, 2.1)
                    f.stroke()
                    f.restore()
                } else {
                    const targetPath = p.alt ? altPath : mainPath
                    const rad = p.r * 0.78
                    targetPath.moveTo(px + rad, py)
                    targetPath.arc(px, py, rad, 0, Math.PI * 2)
                    if (p.alt) hasAltPath = true
                    else hasMainPath = true
                }
            } else if (kind === "cosmic") {
                const twinkle = 0.30 + 0.55 * (0.5 + 0.5 * Math.sin(p.phase * 1.6))
                const sKey = p.alt ? "starAlt" : "starMain"
                if (p.shape === 0 && p.r > 1.55 && atlas && frames && frames[sKey]) {
                    const fr = frames[sKey]
                    const sz = 5.2
                    f.globalAlpha = twinkle
                    f.drawImage(atlas.canvas, fr.x, fr.y, fr.w, fr.h, px - sz * 0.5, py - sz * 0.5, sz, sz)
                } else {
                    const targetPath = p.alt ? altPath : mainPath
                    const rad = Math.max(0.65, p.r * 0.52)
                    targetPath.moveTo(px + rad, py)
                    targetPath.arc(px, py, rad, 0, Math.PI * 2)
                    if (p.alt) hasAltPath = true
                    else hasMainPath = true
                }
            } else {
                const targetPath = p.alt ? altPath : mainPath
                if (p.shape === 0) {
                    const rx = p.r * 1.45
                    const ry = Math.max(0.5, p.r * 0.42)
                    targetPath.moveTo(px + rx, py)
                    targetPath.ellipse(px, py, rx, ry, p.rot, 0, Math.PI * 2)
                } else {
                    const rad = Math.max(0.65, p.r * 0.56)
                    targetPath.moveTo(px + rad, py)
                    targetPath.arc(px, py, rad, 0, Math.PI * 2)
                }
                if (p.alt) hasAltPath = true
                else hasMainPath = true
            }
        }

        if (hasMainPath) {
            f.globalAlpha = 0.62
            f.fillStyle = colMain
            f.fill(mainPath)
        }
        if (hasAltPath) {
            f.globalAlpha = 0.56
            f.fillStyle = colAlt
            f.fill(altPath)
        }
        f.globalAlpha = 1
    },
}
levelBackdrop.init()

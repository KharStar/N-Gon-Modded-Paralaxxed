"use strict";
// Camera Frustum Culling & Lazy Spatial Chunk Geometry System
// Culls rendering and off-frustum object updates against the exact left, right, top, and bottom
// edges of the camera viewport while streaming map geometry chunks lazily on demand.

const cameraFrustum = {
    bounds: {
        left: -Infinity,
        right: Infinity,
        top: -Infinity,
        bottom: Infinity,
        width: Infinity,
        height: Infinity,
    },
    _lastCycle: -1,
    _lastMargin: -1,
    _lastA: NaN,
    _lastD: NaN,
    _lastE: NaN,
    _lastF: NaN,
    _lastW: 0,
    _lastH: 0,

    // Computes world-space left/right/top/bottom camera frustum edges from ctx.getTransform()
    update(targetCtx, targetCanvas, margin = 120) {
        if (!targetCanvas || !targetCtx || typeof targetCtx.getTransform !== "function") return null;
        const tr = targetCtx.getTransform();
        const cw = targetCanvas.width || 1280;
        const ch = targetCanvas.height || 720;
        const det = tr.a * tr.d - tr.b * tr.c;
        if (!(Math.abs(det) > 1e-6)) return null;

        const cyc = (typeof simulation !== "undefined") ? simulation.cycle : -1;
        if (cyc === this._lastCycle && margin === this._lastMargin &&
            tr.a === this._lastA && tr.d === this._lastD &&
            tr.e === this._lastE && tr.f === this._lastF &&
            cw === this._lastW && ch === this._lastH) {
            return this.bounds;
        }

        const invA = tr.d / det;
        const invB = -tr.b / det;
        const invC = -tr.c / det;
        const invD = tr.a / det;
        const dx0 = -tr.e, dy0 = -tr.f;
        const dx1 = cw - tr.e, dy1 = -tr.f;
        const dx2 = -tr.e, dy2 = ch - tr.f;
        const dx3 = cw - tr.e, dy3 = ch - tr.f;
        const x0 = invA * dx0 + invC * dy0, y0 = invB * dx0 + invD * dy0;
        const x1 = invA * dx1 + invC * dy1, y1 = invB * dx1 + invD * dy1;
        const x2 = invA * dx2 + invC * dy2, y2 = invB * dx2 + invD * dy2;
        const x3 = invA * dx3 + invC * dy3, y3 = invB * dx3 + invD * dy3;

        const left = Math.min(x0, x1, x2, x3) - margin;
        const right = Math.max(x0, x1, x2, x3) + margin;
        const top = Math.min(y0, y1, y2, y3) - margin;
        const bottom = Math.max(y0, y1, y2, y3) + margin;

        this.bounds.left = left;
        this.bounds.right = right;
        this.bounds.top = top;
        this.bounds.bottom = bottom;
        this.bounds.width = right - left;
        this.bounds.height = bottom - top;

        this._lastCycle = cyc;
        this._lastMargin = margin;
        this._lastA = tr.a;
        this._lastD = tr.d;
        this._lastE = tr.e;
        this._lastF = tr.f;
        this._lastW = cw;
        this._lastH = ch;
        return this.bounds;
    },

    intersectsBounds(bounds, vb = this.bounds, pad = 0) {
        if (!vb || !bounds) return true;
        return !(bounds.max.x < vb.left - pad ||
            bounds.min.x > vb.right + pad ||
            bounds.max.y < vb.top - pad ||
            bounds.min.y > vb.bottom + pad);
    },

    intersectsRect(minX, minY, maxX, maxY, vb = this.bounds, pad = 0) {
        if (!vb) return true;
        return !(maxX < vb.left - pad ||
            minX > vb.right + pad ||
            maxY < vb.top - pad ||
            minY > vb.bottom + pad);
    },

    intersectsPoint(x, y, pad = 0, vb = this.bounds) {
        if (!vb) return true;
        return !(x + pad < vb.left ||
            x - pad > vb.right ||
            y + pad < vb.top ||
            y - pad > vb.bottom);
    },

    intersectsSegment(x0, y0, x1, y1, pad = 20, vb = this.bounds) {
        if (!vb) return true;
        const minX = x0 < x1 ? x0 : x1;
        const maxX = x0 > x1 ? x0 : x1;
        const minY = y0 < y1 ? y0 : y1;
        const maxY = y0 > y1 ? y0 : y1;
        return !(maxX + pad < vb.left ||
            minX - pad > vb.right ||
            maxY + pad < vb.top ||
            minY - pad > vb.bottom);
    },
};

const renderDistance = {
    CHUNK_SIZE: 512,
    UNLIMITED_VALUE: 17,
    DEFAULT_CHUNKS: 17,
    chunks: 17,

    // Spatial chunk grid for static map walls
    _chunks: new Map(),
    _activeList: [],
    _allMapHulls: [],
    _mapVersion: 0,
    _dirty: true,

    setChunks(value) {
        const n = Math.round(Number(value));
        const clamped = Number.isFinite(n)
            ? Math.max(2, Math.min(this.UNLIMITED_VALUE, n))
            : this.UNLIMITED_VALUE;
        this.chunks = clamped;
        return clamped;
    },

    isUnlimited() {
        return true;
    },

    getRadiusPx() {
        return Infinity;
    },

    getLabelText() {
        return "frustum";
    },

    getCenter() {
        if (typeof cameraSystem !== "undefined" && cameraSystem.state && Number.isFinite(cameraSystem.state.x) && Number.isFinite(cameraSystem.state.y)) {
            return { x: cameraSystem.state.x, y: cameraSystem.state.y };
        }
        if (typeof m !== "undefined" && m.pos && Number.isFinite(m.pos.x) && Number.isFinite(m.pos.y)) {
            return { x: m.pos.x, y: m.pos.y };
        }
        return { x: 0, y: 0 };
    },

    // Camera frustum pass-through: culls strictly against camera left/right/top/bottom edges without cutting off background
    intersectWithRange(vb) {
        return vb;
    },

    isBoundsVisible(bounds, vb) {
        return cameraFrustum.intersectsBounds(bounds, vb);
    },

    isPointVisible(x, y, pad, vb) {
        return cameraFrustum.intersectsPoint(x, y, pad, vb);
    },

    getParticleScale() {
        return 1;
    },

    shouldPreloadOptionalTextures() {
        return true;
    },

    // Build spatial chunk index for static map geometry without running global O(N^2) clipping up front
    indexMap(mapPolys) {
        this._chunks.clear();
        this._activeList.length = 0;
        this._allMapHulls = [];
        this._mapVersion++;
        this._dirty = false;

        const S = this.CHUNK_SIZE;
        const fullMapPath = new Path2D();

        for (let i = 0, len = mapPolys.length; i < len; ++i) {
            const poly = mapPolys[i];
            if (!poly || poly.isRay || !poly.vertices || poly.vertices.length < 3) continue;

            const vertices = poly.vertices;
            fullMapPath.moveTo(vertices[0].x, vertices[0].y);
            for (let j = 1; j < vertices.length; j += 1) {
                fullMapPath.lineTo(vertices[j].x, vertices[j].y);
            }
            fullMapPath.lineTo(vertices[0].x, vertices[0].y);

            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
            for (let j = 0; j < vertices.length; j++) {
                const vx = vertices[j].x, vy = vertices[j].y;
                if (vx < minX) minX = vx;
                if (vx > maxX) maxX = vx;
                if (vy < minY) minY = vy;
                if (vy > maxY) maxY = vy;
            }
            const centerX = (minX + maxX) * 0.5;
            const centerY = (minY + maxY) * 0.5;
            const cx = Math.floor(centerX / S);
            const cy = Math.floor(centerY / S);
            const key = `${cx},${cy}`;

            let chunk = this._chunks.get(key);
            if (!chunk) {
                chunk = {
                    key,
                    cx,
                    cy,
                    minX: Infinity,
                    maxX: -Infinity,
                    minY: Infinity,
                    maxY: -Infinity,
                    polyIndices: [],
                    built: false,
                    mapPath: null,
                    rimPath: null,
                    topPath: null,
                    topShadowPath: null,
                    botPath: null,
                    tuftPath: null,
                };
                this._chunks.set(key, chunk);
                this._activeList.push(chunk);
            }
            chunk.polyIndices.push(i);
            if (minX - 24 < chunk.minX) chunk.minX = minX - 24;
            if (maxX + 24 > chunk.maxX) chunk.maxX = maxX + 24;
            if (minY - 24 < chunk.minY) chunk.minY = minY - 24;
            if (maxY + 24 > chunk.maxY) chunk.maxY = maxY + 24;

            this._allMapHulls[i] = {
                cx,
                cy,
                minX: minX - 4,
                maxX: maxX + 4,
                minY: minY - 4,
                maxY: maxY + 4,
                poly,
                parts: null,
            };
        }

        return fullMapPath;
    },

    _ensurePartHulls(record) {
        if (!record || record.parts !== null) return record ? record.parts : null;
        const poly = record.poly;
        const subParts = (poly.parts && poly.parts.length > 1) ? poly.parts.slice(1) : [poly];
        const partHulls = [];
        for (let p = 0; p < subParts.length; p++) {
            const pv = subParts[p].vertices;
            if (!pv || pv.length < 3) continue;
            let cx = 0, cy = 0;
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
            for (let j = 0; j < pv.length; j++) {
                const vx = pv[j].x, vy = pv[j].y;
                cx += vx; cy += vy;
                if (vx < minX) minX = vx;
                if (vx > maxX) maxX = vx;
                if (vy < minY) minY = vy;
                if (vy > maxY) maxY = vy;
            }
            cx /= pv.length; cy /= pv.length;
            const edges = [];
            for (let j = 0; j < pv.length; j++) {
                const v0 = pv[j];
                const v1 = pv[(j + 1) % pv.length];
                const dx = v1.x - v0.x;
                const dy = v1.y - v0.y;
                const len2 = Math.hypot(dx, dy);
                if (len2 < 0.5) continue;
                let nx = dy / len2;
                let ny = -dx / len2;
                const mx = (v0.x + v1.x) * 0.5;
                const my = (v0.y + v1.y) * 0.5;
                if ((mx - cx) * nx + (my - cy) * ny < 0) {
                    nx = -nx; ny = -ny;
                }
                edges.push({ x0: v0.x, y0: v0.y, x1: v1.x, y1: v1.y, nx, ny, len: len2 });
            }
            partHulls.push({
                minX: minX - 4,
                maxX: maxX + 4,
                minY: minY - 4,
                maxY: maxY + 4,
                edges,
            });
        }
        record.parts = partHulls;
        return partHulls;
    },

    buildChunkGeometry(chunk, mapPolys) {
        if (!chunk || chunk.built) return;
        chunk.built = true;

        const mapPath = new Path2D();
        const rimPath = new Path2D();
        const topPath = new Path2D();
        const topShadowPath = new Path2D();
        const botPath = new Path2D();
        const tuftPath = new Path2D();

        const localNeighbors = [];
        for (let i = 0; i < this._allMapHulls.length; i++) {
            const rec = this._allMapHulls[i];
            if (!rec) continue;
            if (rec.maxX < chunk.minX || rec.minX > chunk.maxX || rec.maxY < chunk.minY || rec.minY > chunk.maxY) continue;
            this._ensurePartHulls(rec);
            localNeighbors.push({ idx: i, rec });
        }

        for (let k = 0; k < chunk.polyIndices.length; k++) {
            const hi = chunk.polyIndices[k];
            const poly = mapPolys[hi];
            if (!poly || !poly.vertices || poly.vertices.length < 3) continue;

            const vertices = poly.vertices;
            mapPath.moveTo(vertices[0].x, vertices[0].y);
            for (let j = 1; j < vertices.length; j += 1) {
                mapPath.lineTo(vertices[j].x, vertices[j].y);
            }
            mapPath.lineTo(vertices[0].x, vertices[0].y);

            const ownerRec = this._allMapHulls[hi];
            if (!ownerRec) continue;
            const ownerParts = this._ensurePartHulls(ownerRec);

            for (let pi = 0; pi < ownerParts.length; pi++) {
                const edges = ownerParts[pi].edges;
                for (let ei = 0; ei < edges.length; ei++) {
                    const e = edges[ei];
                    const ax = e.x0 + e.nx * 2.0;
                    const ay = e.y0 + e.ny * 2.0;
                    const bx = e.x1 + e.nx * 2.0;
                    const by = e.y1 + e.ny * 2.0;
                    const dx = bx - ax;
                    const dy = by - ay;
                    const segMinX = Math.min(ax, bx), segMaxX = Math.max(ax, bx);
                    const segMinY = Math.min(ay, by), segMaxY = Math.max(ay, by);

                    let segs = [[0, 1]];
                    for (let ni = 0; ni < localNeighbors.length && segs.length; ni++) {
                        const nb = localNeighbors[ni];
                        if (nb.idx === hi) continue;
                        const otherParts = nb.rec.parts;
                        for (let pj = 0; pj < otherParts.length && segs.length; pj++) {
                            const q = otherParts[pj];
                            if (segMaxX < q.minX - 1.5 || segMinX > q.maxX + 1.5 || segMaxY < q.minY - 1.5 || segMinY > q.maxY + 1.5) continue;
                            let tEnter = 0, tLeave = 1, hit = true;
                            for (let qei = 0; qei < q.edges.length; qei++) {
                                const qe = q.edges[qei];
                                const rhs = 1.5 - ((ax - qe.x0) * qe.nx + (ay - qe.y0) * qe.ny);
                                const den = dx * qe.nx + dy * qe.ny;
                                if (Math.abs(den) < 1e-8) {
                                    if (rhs < 0) { hit = false; break; }
                                } else if (den > 0) {
                                    const t = rhs / den;
                                    if (t < tLeave) tLeave = t;
                                } else {
                                    const t = rhs / den;
                                    if (t > tEnter) tEnter = t;
                                }
                                if (tEnter >= tLeave) { hit = false; break; }
                            }
                            if (hit && tLeave > tEnter + 0.002) {
                                const nextSegs = [];
                                for (let si = 0; si < segs.length; si++) {
                                    const s0 = segs[si][0], s1 = segs[si][1];
                                    if (tLeave <= s0 || tEnter >= s1) {
                                        nextSegs.push([s0, s1]);
                                    } else {
                                        if (tEnter > s0 + 0.002) nextSegs.push([s0, tEnter]);
                                        if (tLeave < s1 - 0.002) nextSegs.push([tLeave, s1]);
                                    }
                                }
                                segs = nextSegs;
                            }
                        }
                    }

                    if (!segs.length) continue;
                    const isTop = e.ny < -0.35;
                    const isBot = e.ny > 0.35;
                    const isFlatTop = e.ny < -0.72;
                    const ex = e.x1 - e.x0;
                    const ey = e.y1 - e.y0;
                    for (let si = 0; si < segs.length; si++) {
                        const t0 = segs[si][0], t1 = segs[si][1];
                        if ((t1 - t0) * e.len < 4) continue;
                        const px0 = e.x0 + ex * t0;
                        const py0 = e.y0 + ey * t0;
                        const px1 = e.x0 + ex * t1;
                        const py1 = e.y0 + ey * t1;
                        rimPath.moveTo(px0, py0);
                        rimPath.lineTo(px1, py1);
                        if (isTop) {
                            topPath.moveTo(px0, py0);
                            topPath.lineTo(px1, py1);
                            topShadowPath.moveTo(px0, py0 + 5.5);
                            topShadowPath.lineTo(px1, py1 + 5.5);
                            if (isFlatTop) {
                                const segLen = (t1 - t0) * e.len;
                                const count = Math.floor(segLen / 34);
                                for (let ti = 1; ti <= count; ti++) {
                                    const u = ti / (count + 1);
                                    const tx = px0 + (px1 - px0) * u;
                                    const ty = py0 + (py1 - py0) * u;
                                    const rx = 5.5 + ((Math.abs(Math.sin(tx * 0.13 + ty * 0.07)) * 5) | 0);
                                    const ry = 2.6 + (Math.abs(Math.cos(tx * 0.19)) * 2.4);
                                    tuftPath.moveTo(tx + rx, ty + 1);
                                    tuftPath.ellipse(tx, ty + 1, rx, ry, 0, 0, Math.PI * 2);
                                }
                            }
                        } else if (isBot) {
                            botPath.moveTo(px0, py0);
                            botPath.lineTo(px1, py1);
                        }
                    }
                }
            }
        }

        chunk.mapPath = mapPath;
        chunk.rimPath = rimPath;
        chunk.topPath = topPath;
        chunk.topShadowPath = topShadowPath;
        chunk.botPath = botPath;
        chunk.tuftPath = tuftPath;
    },

    // Returns only chunks intersecting the camera frustum (left, right, top, bottom edges) and builds them lazily
    getVisibleChunks(vb, mapPolys) {
        const visible = [];
        for (let i = 0; i < this._activeList.length; i++) {
            const chunk = this._activeList[i];
            if (vb && (chunk.maxX < vb.left || chunk.minX > vb.right || chunk.maxY < vb.top || chunk.minY > vb.bottom)) {
                continue;
            }
            if (!chunk.built) {
                this.buildChunkGeometry(chunk, mapPolys);
            }
            visible.push(chunk);
        }
        return visible;
    },

    drawHorizonFog() {
        // Horizon cutoff disabled: Camera Frustum Culling handles visibility cleanly without obscuring distant scenery
    },
};

"use strict";
/**
 * Hybrid Rust/WebAssembly physics bridge for n-gon.
 * Moves Matter.js engine step, broadphase/narrowphase collision, constraints,
 * solver, sleeping, and spatial queries (Query.*, Collision.collides, vertexCollision)
 * into compiled Rust WASM (`wasm/ngon_physics.wasm`) while keeping original
 * lib/matter.min.js intact as an automatic fallback if WASM fails to load.
 */
(function (root, factory) {
    const api = factory(root);
    if (typeof module === "object" && module.exports) {
        module.exports = api;
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
    const FLAG_STATIC = 1 << 0;
    const FLAG_SENSOR = 1 << 1;
    const FLAG_SLEEPING = 1 << 2;

    const PHYS_HZ = 120;
    const PHYS_DT = 1000 / PHYS_HZ;
    const EVENT_STRIDE = 16;
    const SAT_STRIDE = 14;

    const MatterWasm = {
        active: false,
        failed: false,
        loading: false,
        error: null,
        ready: null,
        physHz: PHYS_HZ,
        physDt: PHYS_DT,
        renderAlpha: 1,
        useSubstepInterpolation: true,

        // Internal runtime state
        _wasm: null,
        _memory: null,
        _memBuf: null,
        _f64: null,
        _u32: null,
        _engine: null,
        _idToBody: [null],
        _cidToConstraint: [null],
        _bodyRegistry: typeof FinalizationRegistry === "function"
            ? new FinalizationRegistry(id => {
                if (MatterWasm._wasm && id > 0) {
                    try { MatterWasm._wasm.body_destroy(id); } catch (_) { }
                }
            })
            : null,
        _constraintRegistry: typeof FinalizationRegistry === "function"
            ? new FinalizationRegistry(cid => {
                if (MatterWasm._wasm && cid > 0) {
                    try { MatterWasm._wasm.constraint_destroy(cid); } catch (_) { }
                }
            })
            : null,

        // Reusable JS event/scratch structures (avoid per-frame GC)
        _syncDynIds: [],
        _exportDynIds: [],
        _eventPairsScratch: [],
        _activePairRecords: [],
        _eventObj: { pairs: [] },
        _stepPairsScratch: [],
        _cachedBestHit: { x: null, y: null, dist2: Infinity, who: null, v1: null, v2: null },
        _orig: null,
        _installedHooks: false,
        _renderPoseScratch: { ox: 0, oy: 0, oa: 0, active: false },
    };

    function refreshViews() {
        const buf = MatterWasm._memory.buffer;
        if (MatterWasm._memBuf !== buf) {
            MatterWasm._memBuf = buf;
            MatterWasm._f64 = new Float64Array(buf);
            MatterWasm._u32 = new Uint32Array(buf);
        }
    }

    function f64InView(needed) {
        const ptr = MatterWasm._wasm.ensure_f64_in_cap(needed);
        refreshViews();
        return ptr >>> 3;
    }

    function f64OutView(needed) {
        const ptr = MatterWasm._wasm.ensure_f64_out_cap(needed);
        refreshViews();
        return ptr >>> 3;
    }

    function u32InView(needed) {
        const ptr = MatterWasm._wasm.ensure_u32_in_cap(needed);
        refreshViews();
        return ptr >>> 2;
    }

    function u32OutOffset() {
        const ptr = MatterWasm._wasm.get_u32_out_ptr();
        refreshViews();
        return ptr >>> 2;
    }

    function computeFlags(b) {
        let flags = 0;
        if (b.isStatic) flags |= FLAG_STATIC;
        if (b.isSensor) flags |= FLAG_SENSOR;
        if (b.isSleeping) flags |= FLAG_SLEEPING;
        return flags;
    }

    function registerSingleBody(b) {
        if (!MatterWasm.active || !b) return 0;
        if (b._wasmId > 0) return b._wasmId;

        const verts = b.vertices || [];
        const vlen = verts.length;
        const off = f64InView(17 + vlen * 2);
        const f64 = MatterWasm._f64;

        f64[off] = b.position ? b.position.x : 0;
        f64[off + 1] = b.position ? b.position.y : 0;
        f64[off + 2] = b.angle || 0;
        f64[off + 3] = b.mass !== undefined ? b.mass : 1;
        f64[off + 4] = b.inertia !== undefined ? b.inertia : Infinity;
        f64[off + 5] = b.density !== undefined ? b.density : 0.001;
        f64[off + 6] = b.restitution !== undefined ? b.restitution : 0;
        f64[off + 7] = b.friction !== undefined ? b.friction : 0.1;
        f64[off + 8] = b.frictionStatic !== undefined ? b.frictionStatic : 0.5;
        f64[off + 9] = b.frictionAir !== undefined ? b.frictionAir : 0.01;
        f64[off + 10] = b.slop !== undefined ? b.slop : 0.05;
        f64[off + 11] = b.timeScale !== undefined ? b.timeScale : 1;
        f64[off + 12] = b.sleepThreshold !== undefined ? b.sleepThreshold : 60;
        const cf = b.collisionFilter || {};
        f64[off + 13] = cf.category !== undefined ? cf.category : 1;
        f64[off + 14] = cf.mask !== undefined ? cf.mask : 0xFFFFFFFF;
        f64[off + 15] = cf.group !== undefined ? cf.group : 0;
        f64[off + 16] = computeFlags(b);

        for (let i = 0; i < vlen; i++) {
            const base = off + 17 + i * 2;
            f64[base] = verts[i].x;
            f64[base + 1] = verts[i].y;
        }

        const id = MatterWasm._wasm.body_create((b.id >>> 0) || 0, vlen);
        b._wasmId = id;
        stampVertSig(b);
        b._renderPrevX = b.position ? b.position.x : 0;
        b._renderPrevY = b.position ? b.position.y : 0;
        b._renderPrevAngle = b.angle || 0;
        b._wasmOwned = true;
        MatterWasm._idToBody[id] = b;
        if (MatterWasm._bodyRegistry) {
            MatterWasm._bodyRegistry.register(b, id, b);
        }
        return id;
    }

    function stampVertSig(b) {
        const verts = b.vertices;
        const vlen = verts ? verts.length : 0;
        let sx = 0, sy = 0;
        for (let i = 0; i < vlen; i++) {
            const w = i + 1;
            sx += verts[i].x * w;
            sy += verts[i].y * w;
        }
        b._svlen = vlen;
        b._svSx = sx;
        b._svSy = sy;
    }

    function vertsDirty(b) {
        const verts = b.vertices;
        const vlen = verts ? verts.length : 0;
        if (vlen === 0) return false;
        if (vlen !== b._svlen) return true;
        let sx = 0, sy = 0;
        for (let i = 0; i < vlen; i++) {
            const w = i + 1;
            sx += verts[i].x * w;
            sy += verts[i].y * w;
        }
        return sx !== b._svSx || sy !== b._svSy;
    }

    function ensureBodyRegistered(b) {
        if (!b || !MatterWasm.active) return 0;
        if (b._wasmId > 0) {
            if (vertsDirty(b)) {
                pushRawVerticesToWasm(b);
            }
            return b._wasmId;
        }
        const id = registerSingleBody(b);
        if (b.parts && b.parts.length > 1) {
            const uOff = u32InView(b.parts.length);
            const u32 = MatterWasm._u32;
            let count = 0;
            for (let i = 1; i < b.parts.length; i++) {
                const part = b.parts[i];
                const pid = registerSingleBody(part);
                if (vertsDirty(part)) {
                    pushRawVerticesToWasm(part);
                }
                u32[uOff + count++] = pid;
            }
            MatterWasm._wasm.body_set_parts(id, count);
        }
        // Preserve velocity/angularVelocity if body was pre-moved before migration
        if (b.velocity && (b.velocity.x !== 0 || b.velocity.y !== 0)) {
            MatterWasm._wasm.body_set_velocity(id, b.velocity.x, b.velocity.y);
        }
        if (b.angularVelocity) {
            MatterWasm._wasm.body_set_angular_velocity(id, b.angularVelocity);
        }
        return id;
    }

    function pushVerticesToWasm(b) {
        if (!MatterWasm.active || !b || !b._wasmId) return;
        const verts = b.vertices;
        if (!verts || verts.length === 0) return;
        const off = f64InView(verts.length * 2);
        const f64 = MatterWasm._f64;
        for (let i = 0; i < verts.length; i++) {
            f64[off + i * 2] = verts[i].x;
            f64[off + i * 2 + 1] = verts[i].y;
        }
        MatterWasm._wasm.body_set_vertices(b._wasmId, verts.length);
        stampVertSig(b);
    }

    function pushRawVerticesToWasm(b) {
        if (!MatterWasm.active || !b || !b._wasmId) return;
        const verts = b.vertices;
        if (!verts || verts.length === 0) return;
        const off = f64InView(verts.length * 2);
        const f64 = MatterWasm._f64;
        for (let i = 0; i < verts.length; i++) {
            f64[off + i * 2] = verts[i].x;
            f64[off + i * 2 + 1] = verts[i].y;
        }
        MatterWasm._wasm.body_set_raw_vertices(b._wasmId, verts.length);
        stampVertSig(b);
    }

    function ensureConstraintRegistered(c) {
        if (!c || !MatterWasm.active) return 0;
        if (c._wasmCid > 0) return c._wasmCid;
        const idA = c.bodyA ? ensureBodyRegistered(c.bodyA) : 0;
        const idB = c.bodyB ? ensureBodyRegistered(c.bodyB) : 0;
        const pA = c.pointA || { x: 0, y: 0 };
        const pB = c.pointB || { x: 0, y: 0 };
        const cid = MatterWasm._wasm.constraint_create(
            idA,
            idB,
            pA.x || 0,
            pA.y || 0,
            pB.x || 0,
            pB.y || 0,
            c.length !== undefined ? c.length : 0,
            c.stiffness !== undefined ? c.stiffness : 1,
            c.damping !== undefined ? c.damping : 0,
            c.angularStiffness !== undefined ? c.angularStiffness : 0
        );
        c._wasmCid = cid;
        MatterWasm._cidToConstraint[cid] = c;
        if (MatterWasm._constraintRegistry) {
            MatterWasm._constraintRegistry.register(c, cid, c);
        }
        return cid;
    }

    function addCompositeObjectToWasm(obj) {
        if (!MatterWasm.active || !obj) return;
        if (Array.isArray(obj)) {
            for (let i = 0; i < obj.length; i++) addCompositeObjectToWasm(obj[i]);
            return;
        }
        if (obj.type === "body") {
            const id = ensureBodyRegistered(obj);
            if (id) MatterWasm._wasm.world_add_body(id);
        } else if (obj.type === "constraint") {
            const cid = ensureConstraintRegistered(obj);
            if (cid) MatterWasm._wasm.world_add_constraint(cid);
        } else if (obj.type === "composite") {
            const bodies = obj.bodies || [];
            for (let i = 0; i < bodies.length; i++) addCompositeObjectToWasm(bodies[i]);
            const constraints = obj.constraints || [];
            for (let i = 0; i < constraints.length; i++) addCompositeObjectToWasm(constraints[i]);
            const composites = obj.composites || [];
            for (let i = 0; i < composites.length; i++) addCompositeObjectToWasm(composites[i]);
        }
    }

    function removeCompositeObjectFromWasm(obj) {
        if (!MatterWasm.active || !obj) return;
        if (Array.isArray(obj)) {
            for (let i = 0; i < obj.length; i++) removeCompositeObjectFromWasm(obj[i]);
            return;
        }
        if (obj.type === "body") {
            if (obj._wasmId > 0) MatterWasm._wasm.world_remove_body(obj._wasmId);
        } else if (obj.type === "constraint") {
            if (obj._wasmCid > 0) MatterWasm._wasm.world_remove_constraint(obj._wasmCid);
        } else if (obj.type === "composite") {
            const bodies = obj.bodies || [];
            for (let i = 0; i < bodies.length; i++) removeCompositeObjectFromWasm(bodies[i]);
            const constraints = obj.constraints || [];
            for (let i = 0; i < constraints.length; i++) removeCompositeObjectFromWasm(constraints[i]);
            const composites = obj.composites || [];
            for (let i = 0; i < composites.length; i++) removeCompositeObjectFromWasm(composites[i]);
        }
    }

    function pullFullBodiesFromWasm(ids) {
        if (!ids.length) return;
        const count = ids.length;
        const uOff = u32InView(count);
        const u32 = MatterWasm._u32;
        for (let i = 0; i < count; i++) u32[uOff + i] = ids[i];
        const written = MatterWasm._wasm.export_bodies_out_batch(count);
        const fOff = f64OutView(written);
        const f64 = MatterWasm._f64;
        const idToBody = MatterWasm._idToBody;

        let cursor = fOff;
        for (let i = 0; i < count; i++) {
            const id = f64[cursor] | 0;
            if (!id) {
                cursor += 23;
                continue;
            }
            const b = idToBody[id];
            const vlen = f64[cursor + 22] | 0;
            if (!b) {
                cursor += 23 + vlen * 2;
                continue;
            }
            b.position.x = f64[cursor + 1];
            b.position.y = f64[cursor + 2];
            b.positionPrev.x = f64[cursor + 3];
            b.positionPrev.y = f64[cursor + 4];
            b.velocity.x = f64[cursor + 5];
            b.velocity.y = f64[cursor + 6];
            b.angle = f64[cursor + 7];
            b.anglePrev = f64[cursor + 8];
            b.angularVelocity = f64[cursor + 9];
            b.speed = f64[cursor + 10];
            b.angularSpeed = f64[cursor + 11];
            b.bounds.min.x = f64[cursor + 12];
            b.bounds.min.y = f64[cursor + 13];
            b.bounds.max.x = f64[cursor + 14];
            b.bounds.max.y = f64[cursor + 15];
            b._renderPrevX = f64[cursor + 16];
            b._renderPrevY = f64[cursor + 17];
            b._renderPrevAngle = f64[cursor + 18];
            const flags = f64[cursor + 19] | 0;
            b.isStatic = (flags & FLAG_STATIC) !== 0;
            b.isSensor = (flags & FLAG_SENSOR) !== 0;
            b.isSleeping = (flags & FLAG_SLEEPING) !== 0;
            b.mass = f64[cursor + 20];
            b.inverseMass = (b.mass === 0 || !Number.isFinite(b.mass)) ? 0 : 1 / b.mass;
            b.inertia = f64[cursor + 21];
            b.inverseInertia = (b.inertia === 0 || !Number.isFinite(b.inertia)) ? 0 : 1 / b.inertia;

            let vBase = cursor + 23;
            const verts = b.vertices;
            if (verts && verts.length === vlen) {
                for (let k = 0; k < vlen; k++) {
                    verts[k].x = f64[vBase];
                    verts[k].y = f64[vBase + 1];
                    vBase += 2;
                }
            } else if (vlen > 0) {
                const arr = new Array(vlen);
                for (let k = 0; k < vlen; k++) {
                    arr[k] = { x: f64[vBase], y: f64[vBase + 1] };
                    vBase += 2;
                }
                b.vertices = arr;
            }
            if (vlen > 0) {
                stampVertSig(b);
            }
            cursor += 23 + vlen * 2;
        }
    }

    function syncSingleBodyWithParts(b) {
        if (!b || !b._wasmId) return;
        if (b.parts && b.parts.length > 1) {
            const ids = new Array(b.parts.length);
            for (let i = 0; i < b.parts.length; i++) ids[i] = b.parts[i]._wasmId;
            pullFullBodiesFromWasm(ids);
        } else {
            pullFullBodiesFromWasm([b._wasmId]);
        }
    }

    function collectWorldBodiesAndConstraints(engine) {
        const dynIds = MatterWasm._syncDynIds;
        const exportIds = MatterWasm._exportDynIds;
        dynIds.length = 0;
        exportIds.length = 0;

        const world = engine.world;
        const visitComposite = comp => {
            const bodies = comp.bodies;
            for (let i = 0; i < bodies.length; i++) {
                const b = bodies[i];
                const id = ensureBodyRegistered(b);
                if (!id) continue;
                if (!b.isStatic) {
                    dynIds.push(id);
                    if (b.parts && b.parts.length > 1) {
                        for (let p = 0; p < b.parts.length; p++) {
                            const pid = ensureBodyRegistered(b.parts[p]);
                            if (pid) exportIds.push(pid);
                        }
                    } else {
                        exportIds.push(id);
                    }
                } else if (b.parts && b.parts.length > 1) {
                    for (let p = 1; p < b.parts.length; p++) ensureBodyRegistered(b.parts[p]);
                }
            }
            const constraints = comp.constraints;
            for (let i = 0; i < constraints.length; i++) {
                const c = constraints[i];
                const cid = ensureConstraintRegistered(c);
                if (cid) {
                    const idA = c.bodyA ? ensureBodyRegistered(c.bodyA) : 0;
                    const idB = c.bodyB ? ensureBodyRegistered(c.bodyB) : 0;
                    MatterWasm._wasm.constraint_update(
                        cid,
                        idA,
                        idB,
                        c.length !== undefined ? c.length : 0,
                        c.stiffness !== undefined ? c.stiffness : 1,
                        c.damping !== undefined ? c.damping : 0,
                        c.pointA ? c.pointA.x : 0,
                        c.pointA ? c.pointA.y : 0,
                        c.pointB ? c.pointB.x : 0,
                        c.pointB ? c.pointB.y : 0
                    );
                }
            }
            const subs = comp.composites;
            for (let i = 0; i < subs.length; i++) visitComposite(subs[i]);
        };
        visitComposite(world);
    }

    function syncDynBodiesToWasm(dynIds) {
        const count = dynIds.length;
        if (count === 0) return;
        const uOff = u32InView(count);
        const fOff = f64InView(count * 12);
        const u32 = MatterWasm._u32;
        const f64 = MatterWasm._f64;
        const idToBody = MatterWasm._idToBody;

        for (let i = 0; i < count; i++) {
            const id = dynIds[i];
            const b = idToBody[id];
            u32[uOff + i] = id;
            const base = fOff + i * 12;
            const cf = b.collisionFilter || {};
            f64[base] = b.force ? b.force.x : 0;
            f64[base + 1] = b.force ? b.force.y : 0;
            f64[base + 2] = b.torque || 0;
            f64[base + 3] = b.timeScale !== undefined ? b.timeScale : 1;
            f64[base + 4] = b.frictionAir !== undefined ? b.frictionAir : 0.01;
            f64[base + 5] = b.friction !== undefined ? b.friction : 0.1;
            f64[base + 6] = b.restitution !== undefined ? b.restitution : 0;
            f64[base + 7] = cf.category !== undefined ? cf.category : 1;
            f64[base + 8] = cf.mask !== undefined ? cf.mask : 0xFFFFFFFF;
            f64[base + 9] = cf.group !== undefined ? cf.group : 0;
            f64[base + 10] = b.isSensor ? 1 : 0;
            f64[base + 11] = b.isSleeping ? 1 : 0;
        }
        MatterWasm._wasm.sync_bodies_in_batch(count);
    }

    function syncConstraintsFromWasm(comp) {
        const constraints = comp.constraints;
        for (let i = 0; i < constraints.length; i++) {
            const c = constraints[i];
            if (!c._wasmCid) continue;
            if (MatterWasm._wasm.constraint_export(c._wasmCid)) {
                const off = f64OutView(6);
                const f64 = MatterWasm._f64;
                if (c.pointA) {
                    c.pointA.x = f64[off];
                    c.pointA.y = f64[off + 1];
                }
                if (c.pointB) {
                    c.pointB.x = f64[off + 2];
                    c.pointB.y = f64[off + 3];
                }
                c.angleA = f64[off + 4];
                c.angleB = f64[off + 5];
            }
        }
        const subs = comp.composites;
        for (let i = 0; i < subs.length; i++) syncConstraintsFromWasm(subs[i]);
    }

    function readCollisionEvents(kind, outList) {
        const count = MatterWasm._wasm.export_events(kind);
        outList.length = 0;
        if (!count) return outList;
        const off = f64OutView(count * EVENT_STRIDE);
        const f64 = MatterWasm._f64;
        const idToBody = MatterWasm._idToBody;

        for (let i = 0; i < count; i++) {
            const base = off + i * EVENT_STRIDE;
            const pairIdx = f64[base] | 0;
            const bodyA = idToBody[f64[base + 1] | 0];
            const bodyB = idToBody[f64[base + 2] | 0];
            if (!bodyA || !bodyB) continue;
            const parentA = idToBody[f64[base + 3] | 0] || bodyA;
            const parentB = idToBody[f64[base + 4] | 0] || bodyB;
            const isSensor = f64[base + 5] !== 0;
            const isActive = f64[base + 6] !== 0;
            const depth = f64[base + 7];
            const nx = f64[base + 8];
            const ny = f64[base + 9];
            const numC = f64[base + 10] | 0;
            const contacts = [];
            if (numC > 0) contacts.push({ vertex: { x: f64[base + 11], y: f64[base + 12] } });
            if (numC > 1) contacts.push({ vertex: { x: f64[base + 13], y: f64[base + 14] } });

            outList.push({
                _pairIdx: pairIdx,
                _origSensor: isSensor,
                _origActive: isActive,
                bodyA,
                bodyB,
                isSensor,
                isActive,
                activeContacts: contacts,
                collision: {
                    bodyA,
                    bodyB,
                    parentA,
                    parentB,
                    depth,
                    normal: { x: nx, y: ny },
                    supports: contacts.map(c => c.vertex),
                },
            });
        }
        return outList;
    }

    function packBodyIds(bodies) {
        const len = bodies ? bodies.length : 0;
        if (!len) return 0;
        const uOff = u32InView(len);
        const u32 = MatterWasm._u32;
        let count = 0;
        for (let i = 0; i < len; i++) {
            const b = bodies[i];
            if (!b) continue;
            const id = ensureBodyRegistered(b);
            if (id) u32[uOff + count++] = id;
        }
        return count;
    }

    function decodeSatHits(count) {
        if (!count) return [];
        const off = f64OutView(count * SAT_STRIDE);
        const f64 = MatterWasm._f64;
        const idToBody = MatterWasm._idToBody;
        const hits = new Array(count);

        for (let i = 0; i < count; i++) {
            const base = off + i * SAT_STRIDE;
            const bodyA = idToBody[f64[base] | 0] || null;
            const bodyB = idToBody[f64[base + 1] | 0] || null;
            const parentA = idToBody[f64[base + 2] | 0] || bodyA;
            const parentB = idToBody[f64[base + 3] | 0] || bodyB;
            const depth = f64[base + 4];
            const nx = f64[base + 5];
            const ny = f64[base + 6];
            const tx = f64[base + 7];
            const ty = f64[base + 8];
            const sLen = f64[base + 9] | 0;
            const supports = [];
            if (sLen > 0) supports.push({ x: f64[base + 10], y: f64[base + 11] });
            if (sLen > 1) supports.push({ x: f64[base + 12], y: f64[base + 13] });

            hits[i] = {
                collided: true,
                bodyA,
                bodyB,
                parentA,
                parentB,
                depth,
                normal: { x: nx, y: ny },
                tangent: { x: tx, y: ty },
                penetration: { x: nx * depth, y: ny * depth },
                supports,
            };
        }
        return hits;
    }

    function clearForceJS(comp) {
        const bodies = comp.bodies;
        for (let i = 0; i < bodies.length; i++) {
            const b = bodies[i];
            if (b.force) { b.force.x = 0; b.force.y = 0; }
            b.torque = 0;
        }
        const subs = comp.composites;
        for (let i = 0; i < subs.length; i++) clearForceJS(subs[i]);
    }

    function installHooks(Matter) {
        if (MatterWasm._installedHooks || !Matter) return;
        MatterWasm._installedHooks = true;

        const orig = {
            EngineCreate: Matter.Engine.create,
            EngineClear: Matter.Engine.clear,
            EngineUpdate: Matter.Engine.update,
            CompositeAdd: Matter.Composite.add,
            CompositeRemove: Matter.Composite.remove,
            CompositeClear: Matter.Composite.clear,
            BodyCreate: Matter.Body.create,
            BodySet: Matter.Body.set,
            BodySetStatic: Matter.Body.setStatic,
            BodySetMass: Matter.Body.setMass,
            BodySetDensity: Matter.Body.setDensity,
            BodySetInertia: Matter.Body.setInertia,
            BodySetVertices: Matter.Body.setVertices,
            BodySetParts: Matter.Body.setParts,
            BodySetPosition: Matter.Body.setPosition,
            BodySetAngle: Matter.Body.setAngle,
            BodySetVelocity: Matter.Body.setVelocity,
            BodySetAngularVelocity: Matter.Body.setAngularVelocity,
            BodyTranslate: Matter.Body.translate,
            BodyRotate: Matter.Body.rotate,
            BodyScale: Matter.Body.scale,
            SleepingSet: Matter.Sleeping.set,
            ConstraintCreate: Matter.Constraint.create,
            QueryPoint: Matter.Query.point,
            QueryRegion: Matter.Query.region,
            QueryCollides: Matter.Query.collides,
            QueryRay: Matter.Query.ray,
            QueryRayAny: Matter.Query.rayAny,
            QuerySegmentAny: Matter.Query.segmentAny,
            CollisionCollides: Matter.Collision.collides,
            vertexCollision: typeof root.vertexCollision === "function" ? root.vertexCollision : null,
        };
        MatterWasm._orig = orig;

        Matter.Engine.create = function (options) {
            const engine = orig.EngineCreate.call(this, options);
            MatterWasm._engine = engine;
            if (MatterWasm.active) {
                MatterWasm.migrateExistingWorld(engine);
            }
            return engine;
        };

        Matter.Engine.clear = function (engine) {
            orig.EngineClear.call(this, engine);
            if (MatterWasm.active && engine === MatterWasm._engine) {
                MatterWasm._wasm.engine_clear();
            }
        };

        Matter.Composite.add = function (composite, object) {
            const res = orig.CompositeAdd.apply(this, arguments);
            if (MatterWasm.active && MatterWasm._engine && composite === MatterWasm._engine.world) {
                addCompositeObjectToWasm(object);
            }
            return res;
        };

        Matter.Composite.remove = function (composite, object, deep) {
            if (MatterWasm.active && MatterWasm._engine && composite === MatterWasm._engine.world) {
                removeCompositeObjectFromWasm(object);
            }
            return orig.CompositeRemove.apply(this, arguments);
        };

        Matter.Composite.clear = function (composite, keepStatic, deep) {
            const res = orig.CompositeClear.apply(this, arguments);
            if (MatterWasm.active && MatterWasm._engine && composite === MatterWasm._engine.world) {
                MatterWasm._wasm.world_clear(keepStatic ? 1 : 0);
            }
            return res;
        };

        let _bodyMutatorDepth = 0;

        Matter.Body.create = function (options) {
            _bodyMutatorDepth++;
            let b;
            try {
                b = orig.BodyCreate.call(this, options);
            } finally {
                _bodyMutatorDepth--;
            }
            if (MatterWasm.active && _bodyMutatorDepth === 0) {
                ensureBodyRegistered(b);
            }
            return b;
        };

        Matter.Body.set = function (body, settings, value) {
            _bodyMutatorDepth++;
            let res;
            try {
                res = orig.BodySet.apply(this, arguments);
            } finally {
                _bodyMutatorDepth--;
            }
            if (!MatterWasm.active || _bodyMutatorDepth > 0 || !body || !body._wasmId) return res;
            const cf = body.collisionFilter || {};
            MatterWasm._wasm.body_set_filter(
                body._wasmId,
                cf.category !== undefined ? cf.category : 1,
                cf.mask !== undefined ? cf.mask : 0xFFFFFFFF,
                cf.group !== undefined ? cf.group : 0,
                body.isSensor ? 1 : 0
            );
            MatterWasm._wasm.body_set_material(
                body._wasmId,
                body.restitution !== undefined ? body.restitution : 0,
                body.friction !== undefined ? body.friction : 0.1,
                body.frictionStatic !== undefined ? body.frictionStatic : 0.5,
                body.frictionAir !== undefined ? body.frictionAir : 0.01,
                body.slop !== undefined ? body.slop : 0.05,
                body.timeScale !== undefined ? body.timeScale : 1
            );
            return res;
        };

        Matter.Body.setStatic = function (body, isStatic) {
            if (_bodyMutatorDepth > 0 || !MatterWasm.active || !body) {
                return orig.BodySetStatic.call(this, body, isStatic);
            }
            const id = ensureBodyRegistered(body);
            _bodyMutatorDepth++;
            try {
                orig.BodySetStatic.call(this, body, isStatic);
            } finally {
                _bodyMutatorDepth--;
            }
            MatterWasm._wasm.body_set_static(id, isStatic ? 1 : 0);
            syncSingleBodyWithParts(body);
        };

        Matter.Body.setMass = function (body, mass) {
            if (_bodyMutatorDepth > 0 || !MatterWasm.active || !body) {
                return orig.BodySetMass.call(this, body, mass);
            }
            const id = ensureBodyRegistered(body);
            _bodyMutatorDepth++;
            try {
                orig.BodySetMass.call(this, body, mass);
            } finally {
                _bodyMutatorDepth--;
            }
            MatterWasm._wasm.body_set_mass(id, mass);
        };

        Matter.Body.setDensity = function (body, density) {
            if (_bodyMutatorDepth > 0 || !MatterWasm.active || !body) {
                return orig.BodySetDensity.call(this, body, density);
            }
            const id = ensureBodyRegistered(body);
            _bodyMutatorDepth++;
            try {
                orig.BodySetDensity.call(this, body, density);
            } finally {
                _bodyMutatorDepth--;
            }
            MatterWasm._wasm.body_set_density(id, density);
        };

        Matter.Body.setInertia = function (body, inertia) {
            if (_bodyMutatorDepth > 0 || !MatterWasm.active || !body) {
                return orig.BodySetInertia.call(this, body, inertia);
            }
            const id = ensureBodyRegistered(body);
            _bodyMutatorDepth++;
            try {
                orig.BodySetInertia.call(this, body, inertia);
            } finally {
                _bodyMutatorDepth--;
            }
            MatterWasm._wasm.body_set_inertia(id, inertia);
        };

        Matter.Body.setVertices = function (body, vertices) {
            if (_bodyMutatorDepth > 0 || !MatterWasm.active || !body) {
                return orig.BodySetVertices.call(this, body, vertices);
            }
            ensureBodyRegistered(body);
            _bodyMutatorDepth++;
            try {
                orig.BodySetVertices.call(this, body, vertices);
            } finally {
                _bodyMutatorDepth--;
            }
            pushVerticesToWasm(body);
            syncSingleBodyWithParts(body);
        };

        Matter.Body.setParts = function (body, parts, autoHull) {
            if (_bodyMutatorDepth > 0 || !MatterWasm.active || !body) {
                return orig.BodySetParts.call(this, body, parts, autoHull);
            }
            const id = ensureBodyRegistered(body);
            _bodyMutatorDepth++;
            try {
                orig.BodySetParts.call(this, body, parts, autoHull);
            } finally {
                _bodyMutatorDepth--;
            }
            MatterWasm._wasm.body_set_position(id, body.position.x, body.position.y);
            const uOff = u32InView(body.parts.length);
            const u32 = MatterWasm._u32;
            let count = 0;
            for (let i = 1; i < body.parts.length; i++) {
                u32[uOff + count++] = registerSingleBody(body.parts[i]);
            }
            MatterWasm._wasm.body_set_parts(id, count);
        };

        Matter.Body.setPosition = function (body, position) {
            if (_bodyMutatorDepth > 0 || !MatterWasm.active || !body) {
                return orig.BodySetPosition.call(this, body, position);
            }
            const id = ensureBodyRegistered(body);
            MatterWasm._wasm.body_set_position(id, position.x, position.y);
            syncSingleBodyWithParts(body);
            if (body.parent && body.parent !== body) {
                syncSingleBodyWithParts(body.parent);
            }
        };

        Matter.Body.setAngle = function (body, angle) {
            if (_bodyMutatorDepth > 0 || !MatterWasm.active || !body) {
                return orig.BodySetAngle.call(this, body, angle);
            }
            const id = ensureBodyRegistered(body);
            MatterWasm._wasm.body_set_angle(id, angle);
            syncSingleBodyWithParts(body);
            if (body.parent && body.parent !== body) {
                syncSingleBodyWithParts(body.parent);
            }
        };

        Matter.Body.setVelocity = function (body, velocity) {
            if (_bodyMutatorDepth > 0 || !MatterWasm.active || !body) {
                return orig.BodySetVelocity.call(this, body, velocity);
            }
            const id = ensureBodyRegistered(body);
            MatterWasm._wasm.body_set_velocity(id, velocity.x, velocity.y);
            body.velocity.x = velocity.x;
            body.velocity.y = velocity.y;
            body.speed = Math.hypot(velocity.x, velocity.y);
            body.positionPrev.x = body.position.x - velocity.x;
            body.positionPrev.y = body.position.y - velocity.y;
        };

        Matter.Body.setAngularVelocity = function (body, velocity) {
            if (_bodyMutatorDepth > 0 || !MatterWasm.active || !body) {
                return orig.BodySetAngularVelocity.call(this, body, velocity);
            }
            const id = ensureBodyRegistered(body);
            MatterWasm._wasm.body_set_angular_velocity(id, velocity);
            body.angularVelocity = velocity;
            body.angularSpeed = Math.abs(velocity);
            body.anglePrev = body.angle - velocity;
        };

        Matter.Body.translate = function (body, translation) {
            if (_bodyMutatorDepth > 0 || !MatterWasm.active || !body) {
                return orig.BodyTranslate.call(this, body, translation);
            }
            const id = ensureBodyRegistered(body);
            MatterWasm._wasm.body_set_position(id, body.position.x + translation.x, body.position.y + translation.y);
            syncSingleBodyWithParts(body);
        };

        Matter.Body.rotate = function (body, rotation, point) {
            if (_bodyMutatorDepth > 0 || !MatterWasm.active || !body) {
                return orig.BodyRotate.call(this, body, rotation, point);
            }
            if (!point) {
                const id = ensureBodyRegistered(body);
                MatterWasm._wasm.body_set_angle(id, body.angle + rotation);
                syncSingleBodyWithParts(body);
            } else {
                const id = ensureBodyRegistered(body);
                _bodyMutatorDepth++;
                try {
                    orig.BodyRotate.call(this, body, rotation, point);
                } finally {
                    _bodyMutatorDepth--;
                }
                MatterWasm._wasm.body_set_position(id, body.position.x, body.position.y);
                MatterWasm._wasm.body_set_angle(id, body.angle);
                for (let i = 0; i < (body.parts ? body.parts.length : 1); i++) {
                    pushVerticesToWasm(body.parts ? body.parts[i] : body);
                }
            }
        };

        Matter.Body.scale = function (body, scaleX, scaleY, point) {
            if (_bodyMutatorDepth > 0 || !MatterWasm.active || !body) {
                return orig.BodyScale.call(this, body, scaleX, scaleY, point);
            }
            const id = ensureBodyRegistered(body);
            const hasPoint = point !== undefined && point !== null;
            MatterWasm._wasm.body_scale(
                id,
                scaleX,
                scaleY,
                hasPoint ? point.x : 0,
                hasPoint ? point.y : 0,
                hasPoint ? 1 : 0
            );
            syncSingleBodyWithParts(body);
            const factor = scaleX * scaleY;
            if (body.parts && body.parts.length > 1) {
                let totalArea = 0;
                for (let i = 1; i < body.parts.length; i++) {
                    body.parts[i].area = (body.parts[i].area || 0) * factor;
                    totalArea += body.parts[i].area;
                }
                body.area = totalArea;
            } else {
                body.area = (body.area || 0) * factor;
            }
            if (!body.isStatic && body.area > 0) {
                body.density = body.mass / body.area;
            }
            if (body.circleRadius) {
                body.circleRadius = (scaleX === scaleY) ? body.circleRadius * scaleX : null;
            }
        };

        Matter.Sleeping.set = function (body, isSleeping) {
            orig.SleepingSet.call(this, body, isSleeping);
            if (MatterWasm.active && body && body._wasmId) {
                MatterWasm._wasm.body_set_sleeping(body._wasmId, isSleeping ? 1 : 0);
            }
        };

        Matter.Constraint.create = function (options) {
            const c = orig.ConstraintCreate.call(this, options);
            if (MatterWasm.active) {
                ensureConstraintRegistered(c);
            }
            return c;
        };

        Matter.Engine.update = function (engine, delta, correction, stepOpts) {
            if (!MatterWasm.active) {
                return orig.EngineUpdate.call(this, engine, delta, correction);
            }
            if (!MatterWasm._engine) {
                MatterWasm.migrateExistingWorld(engine);
            } else if (engine !== MatterWasm._engine) {
                return orig.EngineUpdate.call(this, engine, delta, correction);
            }

            const dt = delta !== undefined ? delta : 1000 / 60;
            const corr = correction !== undefined ? correction : 1;
            const opts = stepOpts || {};
            const forceFraction = opts.forceFraction !== undefined ? opts.forceFraction : 1.0;
            const clearForcesNow = opts.clearForcesNow !== undefined ? !!opts.clearForcesNow : true;
            const clearForcesAfter = opts.clearForcesAfter !== undefined ? !!opts.clearForcesAfter : true;
            const captureRenderPrev = opts.captureRenderPrev !== undefined ? !!opts.captureRenderPrev : true;
            const runEvents = opts.fireEvents !== undefined ? !!opts.fireEvents : true;
            const timeScale = engine.timing && engine.timing.timeScale !== undefined ? engine.timing.timeScale : 1;

            // Sync engine config
            const g = engine.world.gravity;
            MatterWasm._wasm.engine_set_gravity(g.x, g.y, g.scale);
            MatterWasm._wasm.engine_set_enable_sleeping(engine.enableSleeping ? 1 : 0);

            if (runEvents) {
                MatterWasm._eventObj.timestamp = engine.timing ? engine.timing.timestamp : 0;
                MatterWasm._eventObj.source = engine;
                MatterWasm._eventObj.name = "beforeUpdate";
                Matter.Events.trigger(engine, "beforeUpdate", { timestamp: engine.timing.timestamp });
            }

            // Collect & sync dynamic state + constraint mutations
            collectWorldBodiesAndConstraints(engine);
            syncDynBodiesToWasm(MatterWasm._syncDynIds);

            const startCount = MatterWasm._wasm.step_phase_a(
                dt,
                timeScale,
                corr,
                engine.constraintIterations !== undefined ? engine.constraintIterations : 2,
                forceFraction,
                clearForcesNow ? 1 : 0,
                captureRenderPrev ? 1 : 0
            );

            // Export intermediate poses before collisionStart callbacks (callbacks inspect body.position, player.velocity, etc.)
            pullFullBodiesFromWasm(MatterWasm._exportDynIds);

            // Process collisionStart callbacks (allows surfacePortals / passesSlowBlocks to override pair.isActive / pair.isSensor!)
            if (startCount > 0) {
                const startPairs = readCollisionEvents(0, MatterWasm._eventPairsScratch);
                if (startPairs.length > 0) {
                    Matter.Events.trigger(engine, "collisionStart", { pairs: startPairs });
                    // Detect any pair flag overrides or spliced entries
                    const uOff = u32InView(startPairs.length * 3);
                    const u32 = MatterWasm._u32;
                    let overrides = 0;
                    // Check for spliced entries (e.g., level.surfacePortals sets pair.isActive = false and splices it from event.pairs)
                    for (let i = 0; i < startPairs.length; i++) {
                        const p = startPairs[i];
                        if (p.isActive !== p._origActive || p.isSensor !== p._origSensor) {
                            u32[uOff + overrides * 3] = p._pairIdx;
                            u32[uOff + overrides * 3 + 1] = p.isActive ? 1 : 0;
                            u32[uOff + overrides * 3 + 2] = p.isSensor ? 1 : 0;
                            overrides++;
                        }
                    }
                    if (overrides > 0) {
                        MatterWasm._wasm.apply_pair_overrides(overrides);
                    }
                }
            }

            MatterWasm._wasm.step_phase_b(
                dt,
                timeScale,
                engine.positionIterations !== undefined ? engine.positionIterations : 6,
                engine.velocityIterations !== undefined ? engine.velocityIterations : 4,
                engine.constraintIterations !== undefined ? engine.constraintIterations : 2,
                clearForcesAfter ? 1 : 0
            );

            pullFullBodiesFromWasm(MatterWasm._exportDynIds);
            syncConstraintsFromWasm(engine.world);

            if (clearForcesAfter) {
                clearForceJS(engine.world);
            }

            // Fire collisionActive & collisionEnd
            const activePairs = readCollisionEvents(1, MatterWasm._activePairRecords);
            if (engine.pairs) {
                engine.pairs.list = activePairs;
            }
            if (activePairs.length > 0) {
                Matter.Events.trigger(engine, "collisionActive", { pairs: activePairs });
            }
            const endPairs = readCollisionEvents(2, MatterWasm._stepPairsScratch);
            if (endPairs.length > 0) {
                Matter.Events.trigger(engine, "collisionEnd", { pairs: endPairs });
            }

            if (engine.timing) {
                engine.timing.timestamp += dt * timeScale;
            }

            if (runEvents) {
                Matter.Events.trigger(engine, "afterUpdate", { timestamp: engine.timing ? engine.timing.timestamp : 0 });
            }
            return engine;
        };

        // Spatial Queries
        Matter.Query.point = function (bodies, point) {
            if (!MatterWasm.active || !bodies || bodies.length === 0) {
                return orig.QueryPoint.call(this, bodies, point);
            }
            const count = packBodyIds(bodies);
            if (!count) return [];
            const hitCount = MatterWasm._wasm.query_point_wasm(count, point.x, point.y);
            if (!hitCount) return [];
            const off = u32OutOffset();
            const u32 = MatterWasm._u32;
            const idToBody = MatterWasm._idToBody;
            const out = new Array(hitCount);
            for (let i = 0; i < hitCount; i++) out[i] = idToBody[u32[off + i]];
            return out;
        };

        Matter.Query.region = function (bodies, bounds, outside) {
            if (!MatterWasm.active || !bodies || bodies.length === 0) {
                return orig.QueryRegion.call(this, bodies, bounds, outside);
            }
            const count = packBodyIds(bodies);
            if (!count) return [];
            const hitCount = MatterWasm._wasm.query_region_wasm(
                count,
                bounds.min.x,
                bounds.min.y,
                bounds.max.x,
                bounds.max.y,
                outside ? 1 : 0
            );
            if (!hitCount) return [];
            const off = u32OutOffset();
            const u32 = MatterWasm._u32;
            const idToBody = MatterWasm._idToBody;
            const out = new Array(hitCount);
            for (let i = 0; i < hitCount; i++) out[i] = idToBody[u32[off + i]];
            return out;
        };

        Matter.Query.segmentAny = function (bodies, start, end) {
            if (!MatterWasm.active || !bodies || bodies.length === 0) {
                return orig.QuerySegmentAny.call(this, bodies, start, end);
            }
            const count = packBodyIds(bodies);
            if (!count) return false;
            return MatterWasm._wasm.query_segment_any_wasm(count, start.x, start.y, end.x, end.y) !== 0;
        };

        Matter.Query.rayAny = function (bodies, start, end, rayWidth) {
            if (!MatterWasm.active || !bodies || bodies.length === 0) {
                return orig.QueryRayAny.call(this, bodies, start, end, rayWidth);
            }
            const count = packBodyIds(bodies);
            if (!count) return false;
            return MatterWasm._wasm.query_ray_any_wasm(count, start.x, start.y, end.x, end.y, rayWidth || 1e-100) !== 0;
        };

        Matter.Query.ray = function (bodies, startPoint, endPoint, rayWidth) {
            if (!MatterWasm.active || !bodies || bodies.length === 0) {
                return orig.QueryRay.call(this, bodies, startPoint, endPoint, rayWidth);
            }
            const count = packBodyIds(bodies);
            if (!count) return [];
            const hitCount = MatterWasm._wasm.query_ray_wasm(count, startPoint.x, startPoint.y, endPoint.x, endPoint.y, rayWidth || 1e-100);
            return decodeSatHits(hitCount);
        };

        Matter.Query.collides = function (body, bodies) {
            if (!MatterWasm.active || !body || !bodies || bodies.length === 0) {
                return orig.QueryCollides.call(this, body, bodies);
            }
            const tid = ensureBodyRegistered(body);
            const count = packBodyIds(bodies);
            if (!tid || !count) return [];
            const hitCount = MatterWasm._wasm.query_collides_wasm(tid, count);
            return decodeSatHits(hitCount);
        };

        Matter.Collision.collides = function (bodyA, bodyB, pairs) {
            if (!MatterWasm.active || !bodyA || !bodyB || pairs) {
                return orig.CollisionCollides.call(this, bodyA, bodyB, pairs);
            }
            const idA = ensureBodyRegistered(bodyA);
            const idB = ensureBodyRegistered(bodyB);
            if (!idA || !idB) return null;
            const hit = MatterWasm._wasm.collision_collides_wasm(idA, idB);
            if (!hit) return null;
            return decodeSatHits(1)[0];
        };

        MatterWasm.vertexCollision = function (v1, v1End, domains, minHitDistance2 = 0) {
            if (!MatterWasm.active) {
                return orig.vertexCollision
                    ? orig.vertexCollision(v1, v1End, domains, minHitDistance2)
                    : { x: null, y: null, dist2: Infinity, who: null, v1: null, v2: null };
            }
            let total = 0;
            for (let d = 0; d < domains.length; d++) {
                if (domains[d]) total += domains[d].length;
            }
            if (total === 0) {
                return { x: null, y: null, dist2: Infinity, who: null, v1: null, v2: null };
            }
            const uOff = u32InView(total);
            const u32 = MatterWasm._u32;
            let count = 0;
            for (let d = 0; d < domains.length; d++) {
                const dom = domains[d];
                if (!dom) continue;
                for (let i = 0; i < dom.length; i++) {
                    const b = dom[i];
                    if (!b || (b.mob && !b.alive)) continue;
                    const id = ensureBodyRegistered(b);
                    if (id) u32[uOff + count++] = id;
                }
            }
            if (count === 0) {
                return { x: null, y: null, dist2: Infinity, who: null, v1: null, v2: null };
            }
            const ok = MatterWasm._wasm.vertex_collision_wasm(count, v1.x, v1.y, v1End.x, v1End.y, minHitDistance2);
            if (!ok) {
                return { x: null, y: null, dist2: Infinity, who: null, v1: null, v2: null };
            }
            const fOff = f64OutView(8);
            const f64 = MatterWasm._f64;
            return {
                x: f64[fOff],
                y: f64[fOff + 1],
                dist2: f64[fOff + 2],
                who: MatterWasm._idToBody[f64[fOff + 3] | 0] || null,
                v1: { x: f64[fOff + 4], y: f64[fOff + 5] },
                v2: { x: f64[fOff + 6], y: f64[fOff + 7] },
            };
        };

        if (typeof root.vertexCollision === "function") {
            root.vertexCollision = MatterWasm.vertexCollision;
        }
    }

    MatterWasm.installVertexCollisionHook = function () {
        if (typeof root.vertexCollision === "function" && root.vertexCollision !== MatterWasm.vertexCollision) {
            if (!MatterWasm._orig) MatterWasm._orig = {};
            MatterWasm._orig.vertexCollision = root.vertexCollision;
            root.vertexCollision = MatterWasm.vertexCollision;
        }
    };

    MatterWasm.migrateExistingWorld = function (engine) {
        if (!MatterWasm.active || !engine) return;
        MatterWasm._engine = engine;
        MatterWasm._wasm.engine_reset();
        MatterWasm._idToBody.length = 1;
        MatterWasm._cidToConstraint.length = 1;

        const clearIds = comp => {
            for (let i = 0; i < comp.bodies.length; i++) {
                const b = comp.bodies[i];
                b._wasmId = 0;
                if (b.parts) {
                    for (let p = 0; p < b.parts.length; p++) b.parts[p]._wasmId = 0;
                }
            }
            for (let i = 0; i < comp.constraints.length; i++) {
                comp.constraints[i]._wasmCid = 0;
            }
            for (let i = 0; i < comp.composites.length; i++) clearIds(comp.composites[i]);
        };
        clearIds(engine.world);
        addCompositeObjectToWasm(engine.world);
        if (engine.world.gravity) {
            MatterWasm._wasm.engine_set_gravity(engine.world.gravity.x, engine.world.gravity.y, engine.world.gravity.scale);
        }
        MatterWasm._wasm.engine_set_enable_sleeping(engine.enableSleeping ? 1 : 0);
        MatterWasm._wasm.snapshot_render_prev();
    };

    MatterWasm.snapshotRenderPrev = function () {
        if (MatterWasm.active) {
            MatterWasm._wasm.snapshot_render_prev();
        }
        if (MatterWasm._engine && MatterWasm._engine.world) {
            const stamp = comp => {
                const bodies = comp.bodies;
                for (let i = 0; i < bodies.length; i++) {
                    const b = bodies[i];
                    b._renderPrevX = b.position.x;
                    b._renderPrevY = b.position.y;
                    b._renderPrevAngle = b.angle;
                }
                for (let i = 0; i < comp.composites.length; i++) stamp(comp.composites[i]);
            };
            stamp(MatterWasm._engine.world);
        }
    };

    /**
     * Pure read-only JS render interpolation offset for any body relative to its
     * authoritative current physics pose. Does NOT mutate any physics state.
     */
    MatterWasm.getRenderOffset = function (body, alpha, out) {
        const res = out || MatterWasm._renderPoseScratch;
        if (!body || alpha === undefined || alpha >= 0.9999 || body._renderPrevX === undefined) {
            res.ox = 0;
            res.oy = 0;
            res.oa = 0;
            res.active = false;
            return res;
        }
        const back = 1 - alpha;
        const dx = body._renderPrevX - body.position.x;
        const dy = body._renderPrevY - body.position.y;
        // Skip interpolation across teleports / huge discontinuities
        if (dx * dx + dy * dy > 40000) {
            res.ox = 0;
            res.oy = 0;
            res.oa = 0;
            res.active = false;
            return res;
        }
        res.ox = dx * back;
        res.oy = dy * back;
        let da = (body._renderPrevAngle !== undefined ? body._renderPrevAngle : body.angle) - body.angle;
        if (da > Math.PI) da -= Math.PI * 2;
        else if (da < -Math.PI) da += Math.PI * 2;
        res.oa = Math.abs(da) > 1.2 ? 0 : da * back;
        res.active = Math.abs(res.ox) > 0.005 || Math.abs(res.oy) > 0.005 || Math.abs(res.oa) > 0.0002;
        return res;
    };

    MatterWasm.getInterpolatedPosition = function (body, alpha, out) {
        const res = out || { x: 0, y: 0 };
        if (!body || !body.position) return res;
        const off = MatterWasm.getRenderOffset(body, alpha, MatterWasm._renderPoseScratch);
        res.x = body.position.x + off.ox;
        res.y = body.position.y + off.oy;
        return res;
    };

    MatterWasm.setFallbackMode = function (reason) {
        MatterWasm.active = false;
        MatterWasm.failed = !!reason;
        MatterWasm.error = reason || null;
        if (typeof root.vertexCollision === "function" && MatterWasm._orig && MatterWasm._orig.vertexCollision) {
            root.vertexCollision = MatterWasm._orig.vertexCollision;
        }
    };

    MatterWasm.initFromBytes = async function (bytes, MatterNamespace) {
        try {
            const MatterObj = MatterNamespace || root.Matter;
            installHooks(MatterObj);
            const result = await WebAssembly.instantiate(bytes, {});
            const instance = result.instance || result;
            MatterWasm._wasm = instance.exports;
            MatterWasm._memory = instance.exports.memory;
            MatterWasm._memBuf = null;
            refreshViews();
            MatterWasm.active = true;
            MatterWasm.failed = false;
            MatterWasm.error = null;
            // Attach to existing engine if Engine.create already ran before async WASM load completed
            const activeEngine = MatterWasm._engine || (typeof root.engine !== "undefined" ? root.engine : null);
            if (activeEngine) {
                MatterWasm.migrateExistingWorld(activeEngine);
            }
            MatterWasm.installVertexCollisionHook();
            return true;
        } catch (err) {
            MatterWasm.setFallbackMode(err);
            return false;
        }
    };

    MatterWasm.init = function (url = "wasm/ngon_physics.wasm", MatterNamespace) {
        if (MatterWasm.ready) return MatterWasm.ready;
        const search = root.location && root.location.search ? root.location.search : "";
        const isFileProtocol = root.location && root.location.protocol === "file:";
        if (isFileProtocol || search.includes("physics=js") || typeof WebAssembly !== "object") {
            MatterWasm.ready = Promise.resolve(false);
            return MatterWasm.ready;
        }
        if (MatterNamespace || root.Matter) {
            installHooks(MatterNamespace || root.Matter);
        }
        MatterWasm.loading = true;
        MatterWasm.ready = (async () => {
            try {
                const resp = await fetch(url);
                if (!resp.ok) throw new Error(`HTTP ${resp.status} loading ${url}`);
                const buf = await resp.arrayBuffer();
                return await MatterWasm.initFromBytes(buf, MatterNamespace || root.Matter);
            } catch (err) {
                MatterWasm.setFallbackMode(err);
                return false;
            } finally {
                MatterWasm.loading = false;
            }
        })();
        return MatterWasm.ready;
    };

    // Auto-start async WASM initialization when running in a browser document
    if (typeof root.fetch === "function" && typeof root.document !== "undefined" && root.Matter) {
        MatterWasm.init("wasm/ngon_physics.wasm", root.Matter);
    }

    root.MatterWasm = MatterWasm;
    return MatterWasm;
});

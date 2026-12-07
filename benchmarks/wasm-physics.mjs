// Rust/WASM counterpart to baseline-matter.mjs.
// Runs the identical scenarios through the same Matter.js API. js/physics-wasm.js
// intercepts those calls and routes them into the Rust engine, so this file only
// differs from the baseline in how it loads the engine. It refuses to run if the
// WASM engine is not active, so a silent JS fallback can never be reported as a Rust result.
import fs from 'node:fs';
import vm from 'node:vm';
import { performance } from 'node:perf_hooks';

const sandbox = { Math, Number, Array, Object, Boolean, String, RegExp, Date, console, performance, WebAssembly, Float64Array, Uint32Array };
sandbox.globalThis = sandbox;
sandbox.window = sandbox;
sandbox.self = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(new URL('../lib/matter.min.js', import.meta.url), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(new URL('../js/query-ray-any.js', import.meta.url), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(new URL('../js/physics-wasm.js', import.meta.url), 'utf8'), sandbox);

let wasmBytes;
try {
  wasmBytes = fs.readFileSync(new URL('../wasm/ngon_physics.wasm', import.meta.url));
} catch {
  console.error('wasm/ngon_physics.wasm not found. Run `npm run build:wasm` first.');
  process.exit(1);
}
const ok = await sandbox.MatterWasm.initFromBytes(wasmBytes, sandbox.Matter);
if (!ok || !sandbox.MatterWasm.active) {
  console.error('Rust engine did not activate:', String(sandbox.MatterWasm.error));
  process.exit(1);
}
const Matter = sandbox.Matter;

const { Engine, Composite, Bodies, Body, Constraint, Query, Vertices } = Matter;

// Deterministic PRNG so JS baseline and Rust/WASM benchmark run identical scenes
function makeRng(seed = 1337) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildArena(world, width = 2400, height = 1600) {
  const staticWalls = [
    Bodies.rectangle(width / 2, height + 100, width + 400, 200, { isStatic: true }),
    Bodies.rectangle(width / 2, -100, width + 400, 200, { isStatic: true }),
    Bodies.rectangle(-100, height / 2, 200, height + 400, { isStatic: true }),
    Bodies.rectangle(width + 100, height / 2, 200, height + 400, { isStatic: true }),
  ];
  for (let i = 0; i < 16; i++) {
    const px = 220 + (i % 4) * 520;
    const py = 260 + Math.floor(i / 4) * 320;
    staticWalls.push(Bodies.rectangle(px, py, 240, 28, { isStatic: true }));
  }
  Composite.add(world, staticWalls);
  return staticWalls;
}

function createPlayerCompound(x, y) {
  const playerBody = Bodies.fromVertices(x, y, Vertices.fromPath('0,40, 50,40, 50,115, 30,130, 20,130, 0,115, 0,40'));
  const jumpSensor = Bodies.rectangle(x, y + 46, 36, 6, { isSensor: true });
  const playerHead = Bodies.fromVertices(x, y - 55, Vertices.fromPath('16 -82  2 -66  2 -37  43 -37  43 -66  30 -82'));
  const headSensor = Bodies.rectangle(x, y - 57, 48, 45, { isSensor: true });
  return Body.create({
    parts: [playerBody, playerHead, jumpSensor, headSensor],
    inertia: Infinity,
    friction: 0.002,
    frictionAir: 0.001,
    restitution: 0,
  });
}

function benchTypicalGameplay() {
  const rng = makeRng(42);
  const engine = Engine.create();
  engine.world.gravity.scale = 0;
  engine.constraintIterations = 1;
  const map = buildArena(engine.world);
  const player = createPlayerCompound(1200, 500);
  Composite.add(engine.world, player);

  const bodies = [];
  for (let i = 0; i < 30; i++) {
    const b = Bodies.polygon(200 + rng() * 2000, 150 + rng() * 1100, 3 + Math.floor(rng() * 5), 22 + rng() * 18, {
      friction: 0.05,
      frictionAir: 0.005,
      restitution: 0.3,
    });
    Body.setVelocity(b, { x: (rng() - 0.5) * 14, y: (rng() - 0.5) * 14 });
    bodies.push(b);
  }
  const bullets = [];
  for (let i = 0; i < 80; i++) {
    const b = Bodies.rectangle(300 + rng() * 1800, 200 + rng() * 1000, 18, 6, {
      frictionAir: 0,
      restitution: 0.9,
    });
    Body.setVelocity(b, { x: (rng() - 0.5) * 35, y: (rng() - 0.5) * 35 });
    bullets.push(b);
  }
  const cons = [];
  for (let i = 0; i < 10; i++) {
    cons.push(Constraint.create({
      bodyA: bodies[i],
      bodyB: bodies[i + 10],
      stiffness: 0.7,
      damping: 0.02,
    }));
  }
  Composite.add(engine.world, [...bodies, ...bullets, ...cons]);

  const dt = 1000 / 60;
  const dyn = [player, ...bodies, ...bullets];
  const t0 = performance.now();
  const steps = 600;
  let hits = 0;
  for (let s = 0; s < steps; s++) {
    for (let i = 0; i < dyn.length; i++) dyn[i].force.y += dyn[i].mass * 0.0024;
    Engine.update(engine, dt);
    for (let i = 0; i < 20; i++) {
      if (Query.rayAny(map, player.position, bodies[i].position)) hits++;
    }
    if (Query.region(bodies, { min: { x: 400, y: 300 }, max: { x: 1600, y: 1100 } }).length) hits++;
  }
  const elapsed = performance.now() - t0;
  return { name: 'typical_gameplay_600_steps', steps, bodies: dyn.length + map.length, ms: elapsed, msPerStep: elapsed / steps, hits };
}

function benchCollisionHeavy(count = 350, steps = 300) {
  const rng = makeRng(99);
  const engine = Engine.create();
  engine.world.gravity.scale = 0.001;
  engine.constraintIterations = 1;
  const map = buildArena(engine.world, 1800, 1400);
  const dyn = [];
  for (let i = 0; i < count; i++) {
    const col = i % 20;
    const row = Math.floor(i / 20);
    const b = i % 3 === 0
      ? Bodies.polygon(260 + col * 62, 160 + row * 56, 6, 22, { restitution: 0.2, friction: 0.1 })
      : Bodies.rectangle(260 + col * 62, 160 + row * 56, 38, 38, { restitution: 0.2, friction: 0.1 });
    Body.setVelocity(b, { x: (rng() - 0.5) * 4, y: (rng() - 0.5) * 2 });
    dyn.push(b);
  }
  Composite.add(engine.world, dyn);

  const dt = 1000 / 60;
  const t0 = performance.now();
  for (let s = 0; s < steps; s++) {
    Engine.update(engine, dt);
  }
  const elapsed = performance.now() - t0;
  return {
    name: `collision_heavy_${count}_bodies_${steps}_steps`,
    steps,
    bodies: count + map.length,
    ms: elapsed,
    msPerStep: elapsed / steps,
    pairs: engine.pairs.list.length,
  };
}

function benchHighBodyCount(count = 600, steps = 200) {
  return { ...benchCollisionHeavy(count, steps), name: `high_body_${count}_bodies_${steps}_steps` };
}

function benchSpatialQueries() {
  const rng = makeRng(2026);
  const map = [];
  for (let i = 0; i < 120; i++) {
    map.push(Bodies.rectangle(rng() * 3000, rng() * 3000, 40 + rng() * 140, 20 + rng() * 120, { isStatic: true, angle: rng() * Math.PI }));
  }
  const probe = Bodies.polygon(1500, 1500, 6, 35);
  const starts = [];
  const ends = [];
  for (let i = 0; i < 2000; i++) {
    starts.push({ x: rng() * 3000, y: rng() * 3000 });
    ends.push({ x: rng() * 3000, y: rng() * 3000 });
  }

  let acc = 0;
  const tRayAny0 = performance.now();
  for (let i = 0; i < 2000; i++) if (Query.rayAny(map, starts[i], ends[i])) acc++;
  const rayAnyMs = performance.now() - tRayAny0;

  const tSeg0 = performance.now();
  for (let i = 0; i < 2000; i++) if (Query.segmentAny(map, starts[i], ends[i])) acc++;
  const segAnyMs = performance.now() - tSeg0;

  const tRay0 = performance.now();
  for (let i = 0; i < 1000; i++) acc += Query.ray(map, starts[i], ends[i]).length;
  const rayMs = performance.now() - tRay0;

  const tPt0 = performance.now();
  for (let i = 0; i < 2000; i++) acc += Query.point(map, starts[i]).length;
  const pointMs = performance.now() - tPt0;

  const tCol0 = performance.now();
  for (let i = 0; i < 1000; i++) acc += Query.collides(probe, map).length;
  const collidesMs = performance.now() - tCol0;

  return {
    name: 'spatial_queries_120_bodies',
    rayAny2000_ms: rayAnyMs,
    segmentAny2000_ms: segAnyMs,
    ray1000_ms: rayMs,
    point2000_ms: pointMs,
    collides1000_ms: collidesMs,
    acc,
  };
}

// Warmup JIT
benchCollisionHeavy(60, 20);

const results = {
  runtime: `node ${process.version}`,
  engine: "rust-wasm",
  typical: benchTypicalGameplay(),
  collisionHeavy350: benchCollisionHeavy(350, 300),
  highBody600: benchHighBodyCount(600, 200),
  queries: benchSpatialQueries(),
};
console.log(JSON.stringify(results, null, 2));

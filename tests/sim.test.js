// Run with:  node --test tests/
// Exercises the Arena and Match through their interfaces, with no browser, WebGL or audio.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { CFG, WEAPONS, BOT_ROSTER, helixYard, createArena, createMatch } = require("../sim.js");

const arena = createArena(helixYard());
function seeded(seed) {                       // mulberry32: repeatable "random" numbers
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const bots = (n, skill = 0.6) => BOT_ROSTER.slice(0, n).map(([name, color]) => ({ name, color, skill }));
// A match with one target fighter standing still at p, ready to be hit.
function targetAt(p) {
  const events = [];
  const m = createMatch({ arena, player: { name: "Target", color: 0 }, bots: [], random: seeded(1), emit: (t, e) => events.push([t, e]) });
  const t = m.player;
  t.p = p.slice(); t.v = [0, 0, 0]; t.protect = 0;
  return { m, t, events };
}
const shooter = () => ({ name: "Shooter", frags: 0, color: 0 });

test("every pickup and spawn point can be reached by bots from the arena floor", () => {
  const start = arena.nearestNode([0, 0, -20]);
  for (const [kind, x, y, z] of arena.pickupDefs) assert.ok(arena.findPath(start, arena.nearestNode([x, y, z])), `${kind} at ${x},${y},${z}`);
  for (const s of arena.spawns) assert.ok(arena.findPath(start, arena.nearestNode(s)), `spawn ${s}`);
});

test("armor absorbs 66% of damage", () => {
  const { m, t } = targetAt([0, 0, -20]);
  t.armor = 50;
  m.damage(t, 30, shooter(), "Needler");
  assert.ok(Math.abs(t.armor - 30.2) < 1e-9);   // 19.8 of 30 taken by armor
  assert.ok(Math.abs(t.hp - 89.8) < 1e-9);
});

test("self-damage is halved and spawn protection blocks enemies only", () => {
  const { m, t } = targetAt([0, 0, -20]);
  m.damage(t, 40, t, "Concussor");
  assert.equal(t.hp, 80);
  t.protect = 1;
  m.damage(t, 40, shooter(), "Needler");
  assert.equal(t.hp, 80);
});

test("a self-frag costs one frag", () => {
  const { m, t, events } = targetAt([0, 0, -20]);
  m.damage(t, 500, t, "Concussor");
  assert.equal(t.alive, false);
  assert.equal(t.frags, -1);
  assert.deepEqual(events.filter(([k]) => k === "frag").map(([, e]) => e.attacker), [null]);
});

test(`the ${CFG.fragLimit}th frag ends the match`, () => {
  const { m, t, events } = targetAt([0, 0, -20]);
  const a = shooter(); a.frags = CFG.fragLimit - 1;
  m.damage(t, 500, a, "Lance");
  assert.equal(m.over, true);
  assert.equal(events.at(-1)[0], "end");
});

test("rocket splash is blocked by a wall but not in the open", () => {
  // Rocket flies -x along z=-8.5 into the cover block spanning x -16..-13; the target hides right behind it.
  function blast(targetX, rocketZ) {
    const { m, t } = targetAt([targetX, 0, rocketZ]);
    m.rockets.push({ p: [-10, 1.5, rocketZ], v: [-30, 0, 0], owner: shooter(), life: 0.5 });
    for (let i = 0; i < 60 && m.rockets.length; i++) m.step(1 / 120);
    assert.equal(m.rockets.length, 0, "rocket exploded");
    return t.hp;
  }
  assert.equal(blast(-16.5, -8.5), 100, "behind cover: no damage");
  // In the open: the rocket hits the floor 1.5 m from the target, with nothing in between.
  const { m, t } = targetAt([-16.5, 0, -20]);
  m.rockets.push({ p: [-15, 1.5, -20], v: [0, -30, 0], owner: shooter(), life: 0.5 });
  for (let i = 0; i < 60 && m.rockets.length; i++) m.step(1 / 120);
  assert.ok(t.hp < 100, "splash in the open hurts");
  assert.ok(t.v[0] < 0, "and knocks the target away from the blast");
});

test("a seeded 60-second bot match stays sane and produces frags", () => {
  const m = createMatch({ arena, player: null, bots: bots(6), random: seeded(42) });
  let topY = 0;
  for (let i = 0; i < 60 * 120 && !m.over; i++) {
    m.step(1 / 120);
    for (const f of m.fighters) { assert.ok(f.p.every(Number.isFinite), `${f.name} position is finite`); topY = Math.max(topY, f.p[1]); }
  }
  const frags = m.fighters.reduce((s, f) => s + f.deaths, 0);
  assert.ok(frags > 5, `expected fights, got ${frags} deaths`);
  assert.ok(topY > 3.5, "someone reached the tower or a deck");
});

test("the same seed replays the same match", () => {
  const run = () => {
    const m = createMatch({ arena, player: null, bots: bots(4), random: seeded(7) });
    for (let i = 0; i < 20 * 120; i++) m.step(1 / 120);
    return m.fighters.map(f => [f.frags, f.deaths, f.p.map(v => v.toFixed(3))]);
  };
  assert.deepEqual(run(), run());
});

test("a player given a bot brain plays a whole match on its own", () => {
  const m = createMatch({ arena, player: { name: "Auto", color: 0, bot: { skill: 0.85 } }, bots: bots(5), random: seeded(3) });
  const p = m.player;
  let fired = 0, moved = 0, last = p.p.slice();
  for (let i = 0; i < 60 * 60 && !m.over; i++) {
    m.step(1 / 60);
    if (p.in.fire) fired++;
    if (p.alive && Math.hypot(p.p[0] - last[0], p.p[2] - last[2]) > 0.01) moved++;
    last = p.p.slice();
  }
  assert.ok(moved > 600, `moved on ${moved} steps`);
  assert.ok(fired > 0, "fired");
  assert.ok(p.frags > 0, `frags ${p.frags}`);
});

// ---- The larger map ----
test("the map is 96 m across, every spawn has room to stand, and every jump pad lands on its target", () => {
  assert.equal(arena.size, 96);
  for (const s of arena.spawns) assert.ok(!arena.overlap([s[0], s[1] + 0.01, s[2]]), `spawn ${s} is clear`);
  for (const [kind, x, y, z] of arena.pickupDefs) assert.ok(!arena.overlap([x, y + 0.01, z]), `${kind} at ${x},${y},${z} is clear`);
  for (const pad of arena.pads) {
    const { m, t } = targetAt([pad.x, 0.01, pad.z]);
    let flew = false;
    for (let i = 0; i < 4 * 120 && !(flew && t.ground); i++) { m.step(1 / 120); flew = flew || t.p[1] > pad.ty; }
    assert.ok(Math.abs(t.p[1] - pad.ty) < 0.1 && Math.hypot(t.p[0] - pad.tx, t.p[2] - pad.tz) < 1.5, `pad ${pad.x},${pad.z} landed at ${t.p.map(v => v.toFixed(1))}`);
  }
});

test("a match has three computer opponents, and they keep meeting on the larger map", () => {
  assert.equal(CFG.bots, 3);
  let deaths = 0;
  for (const seed of [1, 2, 3]) {
    const m = createMatch({ arena, player: { name: "Auto", color: 0, bot: { skill: 0.6 } }, bots: bots(CFG.bots), random: seeded(seed) });
    for (let i = 0; i < 60 * 120 && !m.over; i++) m.step(1 / 120);
    deaths += m.fighters.reduce((s, f) => s + f.deaths, 0);
  }
  assert.ok(deaths >= 30, `at least 10 frags a minute, got ${deaths} in 3 minutes`);
});

// ---- Weapons ----
const slot = name => WEAPONS.findIndex(w => w.name === name);
// The player stands at the west end of a clear strip and fires `name` once at a still target `dist` metres east.
function duel(name, dist, { seed = 5, pitch = 0, steps = 1 } = {}) {
  const events = [];
  const m = createMatch({ arena, player: { name: "P", color: 0 }, bots: bots(1), random: seeded(seed), emit: (t, e) => events.push([t, e]) });
  const [p, t] = m.fighters;
  t.bot = null; t.in.f = t.in.s = 0;                        // a dummy, not a fighter
  p.p = [-18, 0, -23]; t.p = [-18 + dist, 0, -23]; p.v = [0, 0, 0]; t.v = [0, 0, 0];
  p.protect = t.protect = 0; p.yaw = -Math.PI / 2; p.pitch = pitch; p.cool = 0;
  p.weapon = slot(name);
  const ammo = p.ammo[p.weapon];
  p.in.fire = true; m.step(1 / 120); p.in.fire = false;
  for (let i = 1; i < steps; i++) m.step(1 / 120);
  return { m, p, t, events, used: ammo - p.ammo[slot(name)] };
}

test("Shredder: one shell deals heavy damage up close and little at range, as a single hit", () => {
  const near = duel("Shredder", 2.5), far = duel("Shredder", 25);
  assert.equal(near.used, 1);
  assert.equal(near.events.filter(([k]) => k === "damage").length, 1);
  assert.equal(near.events.find(([k]) => k === "shot")[1].ends.length, 10);
  assert.ok(near.t.hp <= 40, `near: ${near.t.hp} health left`);
  assert.ok(far.t.hp >= 80, `far: ${far.t.hp} health left`);
});

test("Arc: hits every time inside its reach and never beyond it", () => {
  assert.equal(duel("Arc", 12).t.hp, 93);
  assert.equal(duel("Arc", 15.4).t.hp, 93);
  const out = duel("Arc", 18);
  assert.equal(out.t.hp, 100);
  assert.equal(out.events.find(([k]) => k === "shot")[1].ends[0].miss, true);
});

test("Bouncer: grenades bounce, stay inside the map, and go off on contact or when the fuse runs out", () => {
  const free = duel("Bouncer", 36, { pitch: 0.1, steps: 185 });
  assert.ok(free.events.some(([k]) => k === "bounce"), "bounced");
  assert.equal(free.events.filter(([k]) => k === "explode").length, 0, "still live before 1.6 s");
  assert.ok(free.m.rockets[0].p[1] > 0, "above the floor");
  for (let i = 0; i < 20; i++) free.m.step(1 / 120);
  assert.equal(free.events.filter(([k]) => k === "explode").length, 1, "fuse ran out");
  const hit = duel("Bouncer", 6, { pitch: 0.05, steps: 60 });
  assert.ok(hit.t.hp <= 10, `direct hit: ${hit.t.hp} health left`);
});

test("bots use every weapon, and new ammo is picked up up to its limit", () => {
  const used = new Set();
  for (const seed of [1, 2, 3]) {
    const m = createMatch({ arena, player: null, bots: bots(4), random: seeded(seed), emit: (t, e) => { if (t === "shot") used.add(e.weapon); } });
    for (let i = 0; i < 60 * 120 && !m.over; i++) m.step(1 / 120);
  }
  assert.deepEqual([...used].sort(), [...WEAPONS.keys()]);
  for (const name of ["Shredder", "Arc", "Bouncer"]) {
    const i = slot(name), [, x, y, z] = arena.pickupDefs.find(([k]) => k === "ammo" + i);
    const { m, t } = targetAt([x, y, z]);
    t.ammo[i] = WEAPONS[i].max - 1; m.step(1 / 120);
    assert.equal(t.ammo[i], WEAPONS[i].max, name);
  }
});

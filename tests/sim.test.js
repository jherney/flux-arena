// Run with:  node --test tests/
// Exercises the Arena and Match through their interfaces, with no browser, WebGL or audio.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { CFG, BOT_ROSTER, helixYard, createArena, createMatch } = require("../sim.js");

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

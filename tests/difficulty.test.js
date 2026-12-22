// How hard each level is, measured with a simulated beginner, and what aim assistance may do.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { CFG, LEVELS, BOT_ROSTER, helixYard, createArena, createMatch } = require("../sim.js");
const { playBeginner } = require("./beginner.js");

const arena = createArena(helixYard());
function seeded(seed) {                       // mulberry32: repeatable "random" numbers
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const bots = (n, skill = 0.6) => BOT_ROSTER.slice(0, n).map(([name, color]) => ({ name, color, skill }));

// Four 90-second matches: enough to tell Easy and Normal from Hard every time, but not from each other.
function beginnerTotals(level) {
  const runs = [1, 2, 3, 4].map(seed => playBeginner({ arena, random: seeded(seed), seconds: 90, assist: CFG.assist,
    bots: BOT_ROSTER.slice(0, CFG.bots).map(([name, color]) => ({ ...level, name, color })) }));
  const sum = k => runs.reduce((s, r) => s + r[k] * r.minutes, 0);
  return { frags: sum("frags"), deaths: sum("deaths") };
}

test("a beginner does far better on Easy and Normal than on Hard, and wins more than they lose on Easy", () => {
  const [easy, normal, hard] = LEVELS.map(beginnerTotals), seen = JSON.stringify({ easy, normal, hard });
  for (const r of [easy, normal]) assert.ok(r.frags > hard.frags * 2 && r.deaths < hard.deaths * 0.7, seen);
  assert.ok(easy.frags > easy.deaths, seen);
});

test("every bot setting on Easy is gentler than on Normal, and skill rises with each level", () => {
  const [easy, normal] = LEVELS;
  assert.ok(easy.sway > normal.sway && easy.pace < normal.pace && easy.slow > normal.slow && easy.burst < normal.burst && easy.rest > normal.rest);
  for (let i = 1; i < LEVELS.length; i++) assert.ok(LEVELS[i].skill > LEVELS[i - 1].skill);
});

test("bots on Easy still fight: they win frags against each other and the player", () => {
  const m = createMatch({ arena, player: null, bots: BOT_ROSTER.slice(0, 4).map(([name, color]) => ({ ...LEVELS[0], name, color })), random: seeded(4) });
  for (let i = 0; i < 120 * 120 && !m.over; i++) m.step(1 / 120);
  assert.ok(m.fighters.reduce((s, f) => s + f.frags, 0) >= 4);
});

test("aim assistance helps a near miss only: not a wide miss, not through a wall, never the view or a rocket", () => {
  // Fires once at a dummy 15 m east, `off` radians to the side of its centre.
  const shoot = (assist, off, weapon = 0, p = [-18, 0, -23], q = [-3, 0, -23]) => {
    const m = createMatch({ arena, player: { name: "P", color: 0, assist }, bots: bots(1), random: () => 0.5 });
    const [a, t] = m.fighters; m.step(1 / 120);
    t.bot = null; t.in.f = t.in.s = 0; a.p = p.slice(); t.p = q.slice(); a.v = [0, 0, 0]; t.v = [0, 0, 0]; a.protect = t.protect = a.cool = 0;
    const yaw = Math.atan2(-(q[0] - p[0]), -(q[2] - p[2])) + off; a.yaw = yaw; a.pitch = -0.03; a.weapon = weapon; a.in.fire = true;
    m.step(1 / 120);
    assert.equal(a.yaw, yaw, "the view does not move");
    return { hurt: t.hp < 100, rocket: m.rockets[0], yaw };
  };
  assert.equal(shoot(0, 0.05).hurt, false, "a near miss without assistance");
  assert.equal(shoot(CFG.assist, 0.05).hurt, true, "the same shot with assistance");
  assert.equal(shoot(CFG.assist, 0.12).hurt, false, "a wide miss");
  assert.equal(shoot(CFG.assist, 0.03, 0, [-12, 0, 0], [12, 0, 0]).hurt, false, "the tower is in the way");
  const r = shoot(CFG.assist, 0.05, 1);
  assert.ok(Math.abs(Math.atan2(-r.rocket.v[0], -r.rocket.v[2]) - r.yaw) < 1e-9, "a rocket flies where you aim");
});

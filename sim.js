// Flux Arena simulation: the Arena (map, collision, sight lines, bot navigation) and the Match
// (movement, weapons, damage, frags, pickups, bots, win condition).
// No DOM, Three.js or audio in here. A Match reports what happened through emit(type, data);
// the page draws and plays sound in response. Runs in the browser and in Node (tests).
"use strict";
(function (root) {

// ================= Tuning =================
// Movement follows the classic arena-shooter model: ground friction + acceleration toward a wish direction,
// and weak air acceleration whose speed cap applies only along the wish direction, which makes air-strafing gain speed.
const CFG = {
  gravity: 24, jumpV: 8.2, groundSpeed: 9.5, groundAccel: 12, friction: 7,
  airAccel: 8, airCap: 1.3, dodgeSpeed: 13, dodgeUp: 4.5, dodgeCool: 0.7,
  stepUp: 0.55, half: 0.4, height: 1.8, eye: 1.6,
  fragLimit: 20, timeLimit: 480, respawn: 2, spawnProtect: 1.2,
};
const WEAPONS = [
  { name: "Needler",   rate: 0.085, dmg: 8,   spread: 0.018, hitscan: true, ammo: 120, max: 250, pickup: 60, color: 0x33ccff, css: "#3cf" },
  { name: "Concussor", rate: 0.85,  dmg: 100, splash: 3.8, splashDmg: 85, speed: 30, knock: 13, ammo: 12, max: 30, pickup: 8, color: 0xff7a1a, css: "#f82" },
  { name: "Lance",     rate: 1.25,  dmg: 80,  spread: 0, hitscan: true, ammo: 6, max: 20, pickup: 5, color: 0xc050ff, css: "#c5f" },
];
const SKILL = [0.3, 0.6, 0.88];
const BOT_ROSTER = [["Vex", 0xff4466], ["Kestrel", 0x44ff88], ["Bramble", 0xffcc33], ["Nyx", 0xaa66ff],
  ["Torque", 0x33ddff], ["Sable", 0xff8844], ["Quill", 0x88aaff]];
const RESPAWN_TIME = { mega: 35, armor: 25, health: 15, ammo0: 12, ammo1: 15, ammo2: 18 };
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const eyeOf = f => [f.p[0], f.p[1] + CFG.eye, f.p[2]];
function dirFrom(yaw, pitch) { const c = Math.cos(pitch); return [-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c]; }

// ================= Map definition: "Helix Yard" (axis-aligned boxes, y up) =================
function helixYard() {
  const boxes = [];
  const box = (x0, y0, z0, x1, y1, z1, kind) =>
    boxes.push({ min: [Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)], max: [Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1)], kind });
  // Stairs along x from x0 going in direction dir, 0.5 m rises, descending from `top`.
  const stairsX = (x0, dir, z0, z1, top) => {
    const n = Math.round(top / 0.5) - 1;
    for (let i = 0; i < n; i++) { const a = x0 + dir * 0.5 * i; box(a, 0, z0, a + dir * 0.5, top - 0.5 * (i + 1), z1, "step"); }
  };
  box(-32, -1, -32, 32, 0, 32, "floor");
  box(-33, 0, -33, 33, 14, -32, "wall"); box(-33, 0, 32, 33, 14, 33, "wall");
  box(-33, 0, -32, -32, 14, 32, "wall"); box(32, 0, -32, 33, 14, 32, "wall");
  box(-5, 0, -5, 5, 4, 5, "plat"); stairsX(5, 1, -2, 2, 4); stairsX(-5, -1, -2, 2, 4);          // central tower
  box(-24, 0, -32, 24, 6, -26, "plat"); stairsX(24, 1, -32, -28, 6);                             // north deck
  box(-24, 0, 26, 24, 6, 32, "plat"); stairsX(-24, -1, 28, 32, 6);                               // south deck
  box(-16, 0, -10, -13, 3, -7, "cover"); box(13, 0, 7, 16, 3, 10, "cover");
  box(-16, 0, 7, -13, 3, 10, "cover"); box(13, 0, -10, 16, 3, -7, "cover");
  box(-22, 0, -2, -20, 1.2, 2, "cover"); box(20, 0, -2, 22, 1.2, 2, "cover");                    // hop-over walls
  box(-28, 0, -12, -26, 14, -10, "wall"); box(26, 0, 10, 28, 14, 12, "wall");                    // pillars
  return {
    name: "Helix Yard", size: 64, boxes,
    pads: [
      { x: 0, z: -17, tx: 0, ty: 6, tz: -29, apex: 9 }, { x: 0, z: 17, tx: 0, ty: 6, tz: 29, apex: 9 },
      { x: -14, z: 0, tx: -2.5, ty: 4, tz: 0, apex: 7 }, { x: 14, z: 0, tx: 2.5, ty: 4, tz: 0, apex: 7 },
    ],
    pickups: [
      ["mega", 0, 4, 0], ["armor", 0, 6, -29], ["armor", 0, 6, 29],
      ["health", -25, 0, -15], ["health", 25, 0, 15], ["health", -25, 0, 15], ["health", 25, 0, -15],
      ["ammo1", -10, 0, -20], ["ammo1", 10, 0, 20], ["ammo2", -29, 0, 0], ["ammo2", 29, 0, 0],
      ["ammo0", -10, 0, 20], ["ammo0", 10, 0, -20], ["ammo2", 18, 6, -29],
    ],
    spawns: [[-28, 0, -18], [28, 0, 18], [-28, 0, 18], [28, 0, -18], [-10, 6, -29], [10, 6, 29],
      [-18, 0, 4], [18, 0, -4], [0, 0, -22], [0, 0, 22], [-29, 0, -29], [29, 0, 29]],
  };
}

// ================= Arena: a map plus everything derived from it =================
function createArena(def) {
  const boxes = def.boxes, size = def.size, off = size / 2 - 0.25;
  const pads = def.pads.map(p => {          // launch velocity that lands on the target via the apex height
    const g = CFG.gravity, vy = Math.sqrt(2 * g * p.apex), T = vy / g + Math.sqrt(2 * (p.apex - p.ty) / g);
    return { ...p, v: [(p.tx - p.x) / T, vy, (p.tz - p.z) / T] };
  });

  function overlapsBox(p, b, half = CFG.half, h = CFG.height) {
    return p[0] + half > b.min[0] && p[0] - half < b.max[0] && p[1] + h > b.min[1] && p[1] < b.max[1] &&
           p[2] + half > b.min[2] && p[2] - half < b.max[2];
  }
  function overlap(p, half, h) { for (const b of boxes) if (overlapsBox(p, b, half, h)) return true; return false; }
  // Move one axis, resolving against every box. Grounded fighters step up ledges up to CFG.stepUp.
  function moveAxis(f, a, d) {
    if (!d) return;
    const p = f.p; p[a] += d;
    let hit = false;
    for (const b of boxes) {
      if (!overlapsBox(p, b)) continue;
      if (a !== 1 && f.canStep && b.max[1] - p[1] <= CFG.stepUp) {
        const oy = p[1]; p[1] = b.max[1] + 1e-4;
        if (!overlap(p)) continue;
        p[1] = oy;
      }
      hit = true;
      if (a === 1) { if (d < 0) { p[1] = b.max[1]; f.ground = true; } else p[1] = b.min[1] - CFG.height - 1e-4; }
      else p[a] = d > 0 ? b.min[a] - CFG.half - 1e-4 : b.max[a] + CFG.half + 1e-4;
    }
    if (hit) f.v[a] = 0;
  }
  function raySlab(o, d, b) {
    let tmin = 0, tmax = 1e9;
    for (let a = 0; a < 3; a++) {
      if (Math.abs(d[a]) < 1e-9) { if (o[a] < b.min[a] || o[a] > b.max[a]) return -1; continue; }
      let t1 = (b.min[a] - o[a]) / d[a], t2 = (b.max[a] - o[a]) / d[a];
      if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
      if (t1 > tmin) tmin = t1; if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return -1;
    }
    return tmin;
  }
  // Distance along the ray to the first box, or maxT if nothing is closer.
  function ray(o, d, maxT) { let best = maxT; for (const b of boxes) { const t = raySlab(o, d, b); if (t >= 0 && t < best) best = t; } return best; }
  function canSee(a, b) {
    const o = eyeOf(a), t = [b.p[0], b.p[1] + 1.2, b.p[2]];
    const d = [t[0] - o[0], t[1] - o[1], t[2] - o[2]], len = Math.hypot(...d);
    return ray(o, [d[0] / len, d[1] / len, d[2] / len], len) >= len - 0.05;
  }

  // Navigation graph for bots: 1 m grid sampled on every walkable top surface; edges link neighbours
  // that can be walked, stepped (<= 1.1 m up) or dropped, plus one-way jump-pad edges.
  const nodes = [], grid = new Map();
  const colClear = (x, y, z) => !overlap([x, y, z], 0.15, 1.7);
  for (let i = 0; i < size; i++) for (let j = 0; j < size; j++) {
    const x = -off + i, z = -off + j, tops = new Set();
    for (const b of boxes) if (b.kind !== "wall" && x > b.min[0] && x < b.max[0] && z > b.min[2] && z < b.max[2]) tops.add(b.max[1]);
    for (const y of tops) if (colClear(x, y + 0.01, z)) {
      const n = { p: [x, y, z], adj: [], idx: nodes.length };
      nodes.push(n); const k = i * size + j; (grid.get(k) || grid.set(k, []).get(k)).push(n);
    }
  }
  for (const n of nodes) {
    const i = Math.round(n.p[0] + off), j = Math.round(n.p[2] + off);
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      if (!di && !dj) continue;
      for (const m of grid.get((i + di) * size + (j + dj)) || []) {
        if (m.p[1] - n.p[1] > 1.1) continue;
        if (colClear((n.p[0] + m.p[0]) / 2, Math.max(n.p[1], m.p[1]) + 0.01, (n.p[2] + m.p[2]) / 2)) n.adj.push(m.idx);
      }
    }
  }
  function nearestNode(p) {
    let best = null, bd = 1e9;
    for (const n of nodes) {
      const d = (n.p[0] - p[0]) ** 2 + (n.p[2] - p[2]) ** 2 + 4 * (n.p[1] - p[1]) ** 2;
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }
  for (const p of pads) nearestNode([p.x, 0, p.z]).adj.push(nearestNode([p.tx, p.ty, p.tz]).idx);
  // Breadth-first path between two nodes, or null when unreachable.
  function findPath(from, to) {
    const prev = new Int32Array(nodes.length).fill(-2), q = [from.idx]; prev[from.idx] = -1;
    for (let h = 0; h < q.length; h++) {
      const c = q[h];
      if (c === to.idx) { const path = []; for (let k = c; k !== -1; k = prev[k]) path.push(nodes[k]); return path.reverse(); }
      for (const nb of nodes[c].adj) if (prev[nb] === -2) { prev[nb] = c; q.push(nb); }
    }
    return null;
  }
  // The jump pad a grounded fighter at p stands on, if any.
  const padAt = p => pads.find(pd => Math.hypot(p[0] - pd.x, p[2] - pd.z) < 1.1 && p[1] < 0.3) || null;

  return { name: def.name, boxes, pads, spawns: def.spawns, pickupDefs: def.pickups, nodes,
    overlap, moveAxis, ray, canSee, nearestNode, findPath, padAt };
}

// ================= Match =================
// opts: { arena, player: {name, color} | null, bots: [{name, color, skill}], random?, emit? }
// Events: jump, pad, shot, damage, frag, explode, pickup, end.
function createMatch(opts) {
  const arena = opts.arena, emit = opts.emit || (() => {}), random = opts.random || Math.random;
  const rand = (a, b) => a + random() * (b - a);
  const M = { arena, fighters: [], player: null, rockets: [], time: CFG.timeLimit, over: false, ranked: null };
  M.pickups = arena.pickupDefs.map(([kind, x, y, z]) => ({ kind, p: [x, y, z], t: 0, node: arena.nearestNode([x, y, z]) }));

  function newFighter(name, color, bot) {
    return {
      name, color, p: [0, 0, 0], v: [0, 0, 0], yaw: 0, pitch: 0, hp: 0, armor: 0, alive: false, respawnT: 0.3,
      frags: 0, deaths: 0, ammo: [], weapon: 0, lastWeapon: 1, cool: 0, ground: false, canStep: false, dodgeT: 0, protect: 0,
      in: { f: 0, s: 0, jump: false, dodge: false, fire: false },
      bot: bot ? { skill: bot.skill, think: 0, target: null, seen: 0, strafe: 1, strafeT: 0, path: null, pi: 0,
        stuck: 0, lastD: 1e9, errY: 0, errP: 0, attacker: null } : null,
    };
  }
  function spawn(f) {
    const enemies = M.fighters.filter(o => o.alive && o !== f);
    const scored = arena.spawns.map(s => ({ s, d: enemies.length ? Math.min(...enemies.map(e => Math.hypot(e.p[0] - s[0], e.p[2] - s[2]))) : rand(0, 50) }))
      .sort((a, b) => b.d - a.d);
    const s = scored[Math.floor(random() * 3)].s;
    f.p = [s[0], s[1], s[2]]; f.v = [0, 0, 0];
    f.yaw = Math.atan2(s[0], s[2]); f.pitch = 0;               // face the arena centre
    f.hp = 100; f.armor = 0; f.alive = true; f.protect = CFG.spawnProtect; f.cool = 0.3;
    f.ammo = WEAPONS.map(w => w.ammo); f.weapon = 0; f.lastWeapon = 1;
    if (f.bot) { f.bot.path = null; f.bot.target = null; f.bot.attacker = null; }
  }

  // ---- Combat ----
  // Fighters are hit-tested as two body spheres plus a head sphere.
  function raySphere(o, d, c, r) {
    const ox = o[0] - c[0], oy = o[1] - c[1], oz = o[2] - c[2];
    const b = ox * d[0] + oy * d[1] + oz * d[2], cc = ox * ox + oy * oy + oz * oz - r * r, disc = b * b - cc;
    if (disc < 0) return -1;
    const s = Math.sqrt(disc); return -b - s >= 0 ? -b - s : (-b + s >= 0 ? 0 : -1);
  }
  function rayFighters(o, d, maxT, skip) {
    let best = maxT, hit = null, head = false;
    for (const f of M.fighters) {
      if (!f.alive || f === skip) continue;
      for (const [y, r, hd] of [[0.55, 0.45, false], [1.15, 0.42, false], [1.62, 0.27, true]]) {
        const t = raySphere(o, d, [f.p[0], f.p[1] + y, f.p[2]], r);
        if (t >= 0 && t < best) { best = t; hit = f; head = hd; }
      }
    }
    return { f: hit, t: best, head };
  }
  function damage(t, amount, a, weapon, fromPos) {
    if (!t.alive || M.over) return;
    if (t.protect > 0 && a !== t) return;
    if (a === t) amount *= 0.5;                                    // rocket jumps cost half
    const toArmor = Math.min(t.armor, amount * 0.66);
    t.armor -= toArmor; t.hp -= amount - toArmor;
    if (t.bot && a && a !== t) t.bot.attacker = a;
    const fatal = t.hp <= 0;
    emit("damage", { target: t, attacker: a, amount, fromPos, fatal });
    if (fatal) kill(t, a, weapon);
  }
  function kill(t, a, weapon) {
    t.alive = false; t.hp = 0; t.deaths++; t.respawnT = CFG.respawn;
    const self = !a || a === t;
    if (self) t.frags--; else a.frags++;
    emit("frag", { target: t, attacker: self ? null : a, weapon });
    if (!self && a.frags >= CFG.fragLimit) end();
  }
  function fire(f) {
    const w = WEAPONS[f.weapon];
    if (f.cool > 0) return;
    if (f.ammo[f.weapon] <= 0) { autoSwitch(f); return; }
    f.cool = w.rate; f.ammo[f.weapon]--;
    const o = eyeOf(f), d = dirFrom(f.yaw, f.pitch);
    // Visual muzzle point: right of and below the eye.
    const rx = Math.cos(f.yaw), rz = -Math.sin(f.yaw);
    const muzzle = [o[0] + rx * 0.25 + d[0] * 0.6, o[1] - 0.2 + d[1] * 0.6, o[2] + rz * 0.25 + d[2] * 0.6];
    if (w.hitscan) {
      if (w.spread) { for (let i = 0; i < 3; i++) d[i] += rand(-w.spread, w.spread); const l = Math.hypot(...d); for (let i = 0; i < 3; i++) d[i] /= l; }
      const tw = arena.ray(o, d, 250), h = rayFighters(o, d, tw, f);
      const end = [o[0] + d[0] * h.t, o[1] + d[1] * h.t, o[2] + d[2] * h.t];
      emit("shot", { shooter: f, weapon: f.weapon, muzzle, end, hit: h.f });
      if (h.f) damage(h.f, w.dmg * (h.head && f.weapon === 2 ? 1.4 : 1), f, w.name, o);
    } else {
      const r = { p: [o[0] + d[0] * 0.5, o[1] + d[1] * 0.5 - 0.1, o[2] + d[2] * 0.5], v: d.map(c => c * w.speed), owner: f, life: 0 };
      M.rockets.push(r);
      emit("shot", { shooter: f, weapon: f.weapon, muzzle, rocket: r });
    }
  }
  function autoSwitch(f) {
    for (const i of [2, 1, 0]) if (f.ammo[i] > 0 && i !== f.weapon) { selectWeapon(f, i); return; }
  }
  function selectWeapon(f, i) {
    if (i === f.weapon || f.ammo[i] <= 0) return;
    f.lastWeapon = f.weapon; f.weapon = i; f.cool = Math.max(f.cool, 0.2);
  }
  function updateRockets(dt) {
    const w = WEAPONS[1];
    for (let i = M.rockets.length - 1; i >= 0; i--) {
      const r = M.rockets[i]; r.life += dt;
      const sp = Math.hypot(...r.v), d = r.v.map(c => c / sp), step = sp * dt;
      const tw = arena.ray(r.p, d, step), h = rayFighters(r.p, d, tw, r.life < 0.08 ? r.owner : null);
      if (h.f || tw < step || r.life > 4) {
        const t = h.f ? h.t : tw;
        M.rockets.splice(i, 1);
        explode([r.p[0] + d[0] * (t - 0.05), r.p[1] + d[1] * (t - 0.05), r.p[2] + d[2] * (t - 0.05)], r.owner, h.f, w);
        continue;
      }
      for (let a = 0; a < 3; a++) r.p[a] += r.v[a] * dt;
    }
  }
  function explode(p, owner, direct, w) {
    emit("explode", { p, weapon: w });
    if (direct) damage(direct, w.dmg, owner, w.name, p);
    for (const f of M.fighters) {
      if (!f.alive || f === direct) continue;
      const c = [f.p[0], f.p[1] + 0.9, f.p[2]], dv = [c[0] - p[0], c[1] - p[1], c[2] - p[2]], dist = Math.hypot(...dv);
      if (dist > w.splash) continue;
      const n = dist > 1e-3 ? dv.map(x => x / dist) : [0, 1, 0];
      if (arena.ray(p, n, dist) < dist - 0.3) continue;           // splash is blocked by walls
      const k = 1 - dist / w.splash;
      f.v[0] += n[0] * w.knock * k; f.v[1] += (n[1] * 0.7 + 0.45) * w.knock * k; f.v[2] += n[2] * w.knock * k;
      if (f.v[1] > 0) f.ground = false;
      damage(f, w.splashDmg * k, owner, w.name, p);
    }
  }

  // ---- Movement ----
  function accelerate(v, wx, wz, wish, acc, cap, dt) {
    const cur = v[0] * wx + v[2] * wz, add = Math.min(wish, cap) - cur;
    if (add <= 0) return;
    const a = Math.min(acc * wish * dt, add);
    v[0] += a * wx; v[2] += a * wz;
  }
  function physics(f, dt) {
    const I = f.in, sy = Math.sin(f.yaw), cy = Math.cos(f.yaw), v = f.v;
    let wx = -sy * I.f + cy * I.s, wz = -cy * I.f - sy * I.s;
    const wl = Math.hypot(wx, wz); if (wl > 1e-6) { wx /= wl; wz /= wl; }
    const wasGround = f.ground; let jumped = false;
    if (wasGround && I.dodge && f.dodgeT <= 0) {
      const dx = wl > 1e-6 ? wx : -sy, dz = wl > 1e-6 ? wz : -cy;
      v[0] = dx * CFG.dodgeSpeed; v[2] = dz * CFG.dodgeSpeed; v[1] = CFG.dodgeUp; f.dodgeT = CFG.dodgeCool; jumped = true;
      emit("jump", { fighter: f });
    } else if (wasGround && I.jump) { v[1] = CFG.jumpV; jumped = true; emit("jump", { fighter: f }); }   // jumping before friction keeps bunny-hop speed
    I.dodge = false;
    if (wasGround && !jumped) {
      const sp = Math.hypot(v[0], v[2]);
      if (sp > 0) { const k = Math.max(0, sp - Math.max(sp, 3) * CFG.friction * dt) / sp; v[0] *= k; v[2] *= k; }
      if (wl > 1e-6) accelerate(v, wx, wz, CFG.groundSpeed, CFG.groundAccel, 1e9, dt);
    } else if (wl > 1e-6) accelerate(v, wx, wz, CFG.groundSpeed, CFG.airAccel, CFG.airCap, dt);
    v[1] -= CFG.gravity * dt;
    f.canStep = wasGround && !jumped; f.ground = false;
    arena.moveAxis(f, 0, v[0] * dt); arena.moveAxis(f, 2, v[2] * dt); arena.moveAxis(f, 1, v[1] * dt);
    const pad = f.ground && arena.padAt(f.p);
    if (pad) { f.v = pad.v.slice(); f.ground = false; emit("pad", { fighter: f }); }
  }
  function touchPickups(f) {
    for (const k of M.pickups) {
      if (k.t > 0) continue;
      const dy = k.p[1] - f.p[1];
      if ((k.p[0] - f.p[0]) ** 2 + (k.p[2] - f.p[2]) ** 2 > 1.4 || dy < -0.6 || dy > 1.6) continue;
      let took = false;
      if (k.kind === "health" && f.hp < 100) { f.hp = Math.min(100, f.hp + 25); took = true; }
      else if (k.kind === "mega" && f.hp < 200) { f.hp = Math.min(200, f.hp + 100); took = true; }
      else if (k.kind === "armor" && f.armor < 100) { f.armor = Math.min(100, f.armor + 50); took = true; }
      else if (k.kind.startsWith("ammo")) {
        const i = +k.kind[4], w = WEAPONS[i];
        if (f.ammo[i] < w.max) { f.ammo[i] = Math.min(w.max, f.ammo[i] + w.pickup); took = true; }
      }
      if (took) { k.t = RESPAWN_TIME[k.kind]; emit("pickup", { fighter: f, pickup: k }); }
    }
  }

  // ---- Bot brain: fills f.in exactly like the keyboard does for the player ----
  function botThink(f, dt) {
    const B = f.bot, I = f.in, sk = B.skill;
    I.f = I.s = 0; I.jump = false; I.fire = false;
    if ((B.think -= dt) <= 0) {
      B.think = rand(0.12, 0.25);
      let best = null, bd = 1e9;
      for (const e of M.fighters) {
        if (e === f || !e.alive) continue;
        let d = Math.hypot(e.p[0] - f.p[0], e.p[1] - f.p[1], e.p[2] - f.p[2]);
        if (e === B.attacker) d *= 0.5;                               // retaliate first
        if (d < bd && d < 60 && arena.canSee(f, e)) { bd = d; best = e; }
      }
      if (best !== B.target) B.seen = 0;
      B.target = best;
      B.errY += rand(-1, 1) * (1 - sk) * 0.05; B.errP += rand(-1, 1) * (1 - sk) * 0.03;
      B.errY *= 0.8; B.errP *= 0.8;
    }
    const T = B.target && B.target.alive ? B.target : null;
    if (T) {
      B.seen += dt;
      const dist = Math.hypot(T.p[0] - f.p[0], T.p[2] - f.p[2]);
      const want = dist < 9 ? 0 : dist < 26 ? 1 : 2;
      if (f.ammo[want] > 0) selectWeapon(f, want); else if (f.ammo[f.weapon] <= 0) autoSwitch(f);
      const w = WEAPONS[f.weapon], o = eyeOf(f);
      const lead = w.hitscan ? 0 : dist / w.speed * sk;
      const tx = T.p[0] + T.v[0] * lead, tz = T.p[2] + T.v[2] * lead;
      const ty = w.hitscan ? T.p[1] + 1.15 : T.p[1] + (T.ground ? 0.25 : 0.9);
      const dx = tx - o[0], dy = ty - o[1], dz = tz - o[2];
      const yaw = Math.atan2(-dx, -dz) + B.errY, pitch = Math.atan2(dy, Math.hypot(dx, dz)) + B.errP;
      const rate = 3 + sk * 9, m = rate * dt;
      const ey = wrap(yaw - f.yaw); f.yaw += clamp(ey, -m, m); f.pitch += clamp(pitch - f.pitch, -m, m);
      const tol = (w.hitscan && f.weapon === 2 ? 0.03 : 0.08) + 0.6 / Math.max(dist, 1);
      if (B.seen > 0.55 - sk * 0.4 && Math.abs(wrap(yaw - f.yaw)) < tol) I.fire = true;
      if ((B.strafeT -= dt) <= 0) { B.strafeT = rand(0.35, 1.2); B.strafe = random() < 0.5 ? -1 : 1; }
      I.s = B.strafe; I.f = dist > 18 ? 1 : dist < 6 ? -1 : 0;
      I.jump = random() < dt * (0.3 + sk);
      if (random() < dt * 0.3 * sk) I.dodge = true;
      B.path = null;
      return;
    }
    // Roam along the navigation graph toward something useful.
    if (!B.path || B.pi >= B.path.length) {
      const avail = M.pickups.filter(k => k.t <= 0);
      let goal = null;
      const wantHealth = f.hp < 70 && avail.filter(k => k.kind === "health" || k.kind === "mega");
      const wantArmor = f.armor < 50 && avail.filter(k => k.kind === "armor");
      const pool = (wantHealth && wantHealth.length) ? wantHealth : (wantArmor && wantArmor.length && random() < 0.6) ? wantArmor : null;
      if (pool) goal = pool.sort((a, b) => Math.hypot(a.p[0] - f.p[0], a.p[2] - f.p[2]) - Math.hypot(b.p[0] - f.p[0], b.p[2] - f.p[2]))[0].node;
      else if (avail.length && random() < 0.6) goal = avail[Math.floor(random() * avail.length)].node;
      else goal = arena.nodes[Math.floor(random() * arena.nodes.length)];
      B.path = arena.findPath(arena.nearestNode(f.p), goal) || [goal]; B.pi = 0; B.stuck = 0; B.lastD = 1e9;
    }
    let n = B.path[B.pi];
    let hd = Math.hypot(n.p[0] - f.p[0], n.p[2] - f.p[2]);
    while (hd < 0.8 && B.pi < B.path.length - 1) { n = B.path[++B.pi]; hd = Math.hypot(n.p[0] - f.p[0], n.p[2] - f.p[2]); }
    if (hd < 0.8) { B.path = null; return; }
    const yaw = Math.atan2(-(n.p[0] - f.p[0]), -(n.p[2] - f.p[2])), m = 8 * dt;
    f.yaw += clamp(wrap(yaw - f.yaw), -m, m); f.pitch *= 0.9;
    I.f = Math.abs(wrap(yaw - f.yaw)) < 1.2 ? 1 : 0.2;
    if (n.p[1] - f.p[1] > 0.6 && f.ground && hd < 1.6) I.jump = true;
    // Stuck detection: if the next node is not getting closer, hop, then re-plan.
    if (hd < B.lastD - 0.05) { B.lastD = hd; B.stuck = 0; } else if ((B.stuck += dt) > 0.8) { I.jump = true; if (B.stuck > 2.5) B.path = null; }
  }

  // ---- Match flow ----
  function end() {
    if (M.over) return;
    M.over = true;
    M.ranked = [...M.fighters].sort((a, b) => b.frags - a.frags);
    emit("end", { ranked: M.ranked });
  }
  // Advance one fixed step. The page fills M.player.in before calling this; bots fill their own.
  function step(dt) {
    if (M.over) return;
    M.time -= dt;
    if (M.time <= 0) { M.time = 0; end(); return; }
    for (const f of M.fighters) {
      if (!f.alive) { if ((f.respawnT -= dt) <= 0) spawn(f); continue; }
      if (f.bot) botThink(f, dt);
      physics(f, dt);
      touchPickups(f);
      f.cool -= dt; f.dodgeT -= dt; f.protect -= dt;
      if (f.hp > 100) f.hp = Math.max(100, f.hp - dt);             // overcharge drains back to 100
      if (f.in.fire) fire(f);
      if (f.p[1] < -20) kill(f, null, "void");
      if (M.over) return;
    }
    updateRockets(dt);
    for (const k of M.pickups) if (k.t > 0) k.t -= dt;
  }

  if (opts.player) M.player = newFighter(opts.player.name, opts.player.color, opts.player.bot || null);   // bot: autopilot brain
  M.fighters = [...(M.player ? [M.player] : []), ...opts.bots.map(b => newFighter(b.name, b.color, b))];
  for (const f of M.fighters) spawn(f);
  Object.assign(M, { step, selectWeapon, damage });
  return M;
}

const api = { CFG, WEAPONS, SKILL, BOT_ROSTER, clamp, wrap, eyeOf, dirFrom, helixYard, createArena, createMatch };
if (typeof module !== "undefined" && module.exports) module.exports = api; else Object.assign(root, api);
})(typeof globalThis !== "undefined" ? globalThis : this);

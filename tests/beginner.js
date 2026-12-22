// A simulated beginner, for measuring difficulty: fills player.in and turns the view the way a new player would.
// Sees only what is in front, reacts late, corrects the aim in jerky steps that miss a little, and keeps the first weapon.
"use strict";
const { CFG, WEAPONS, createMatch, wrap, clamp, eyeOf } = require("../sim.js");

const HUMAN = {
  delay: 0.25,          // seconds between something moving and the hand following
  notice: 0.45,         // seconds to notice an enemy that comes into view, or a hit from out of view
  correct: 0.28,        // seconds between aim corrections
  overshoot: 0.22,      // each correction misses by about this share of the turn...
  shake: 0.035,         // ...plus this much, in radians (2 degrees)
  view: 50 * Math.PI / 180,   // half the default field of view
  turn: 5,              // fastest turn, radians a second
  trigger: 0.12,        // fires when the aim looks this close, in radians
};
function normal(random) { return Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()); }

function beginner(m, random) {
  const f = m.player, H = HUMAN, past = [];
  let target = null, since = 0, nextFix = 0, goalYaw = f.yaw, goalPitch = 0, path = null, pi = 0, strafe = 1, strafeT = 0, alarm = null, stuck = 0;
  const offAngle = e => Math.abs(wrap(Math.atan2(-(e.p[0] - f.p[0]), -(e.p[2] - f.p[2])) - f.yaw));
  return {
    hurtBy(a) { if (a && a !== f && !target && !alarm) alarm = { a, t: H.notice }; },
    step(dt) {
      const I = f.in; I.fire = I.jump = false; I.f = I.s = 0;
      past.push(m.fighters.map(e => e.p.slice())); if (past.length > H.delay / dt) past.shift();
      if (!f.alive) { target = alarm = path = null; goalYaw = f.yaw; return; }
      const seen = m.fighters.filter(e => e !== f && e.alive && offAngle(e) < H.view && m.arena.canSee(f, e));
      if (!seen.includes(target)) {
        target = seen.sort((a, b) => Math.hypot(a.p[0] - f.p[0], a.p[2] - f.p[2]) - Math.hypot(b.p[0] - f.p[0], b.p[2] - f.p[2]))[0] || null; since = 0;
      }
      if (target) {
        alarm = null; path = null; since += dt;
        const p = past[0][m.fighters.indexOf(target)], o = eyeOf(f);
        const yaw = Math.atan2(-(p[0] - o[0]), -(p[2] - o[2])), dist = Math.hypot(p[0] - o[0], p[2] - o[2]), pitch = Math.atan2(p[1] + 1.1 - o[1], dist);
        if (since > H.notice && (nextFix -= dt) <= 0) {
          nextFix = H.correct * (0.7 + 0.6 * random());
          const dy = wrap(yaw - f.yaw), dp = pitch - f.pitch;
          goalYaw = f.yaw + dy * (1 + H.overshoot * normal(random)) + H.shake * normal(random);
          goalPitch = clamp(f.pitch + dp * (1 + H.overshoot * normal(random)) + H.shake * 0.6 * normal(random), -1.5, 1.5);
        }
        I.fire = since > H.notice && Math.hypot(wrap(yaw - f.yaw), pitch - f.pitch) < H.trigger + 0.5 / Math.max(dist, 1);
        if ((strafeT -= dt) <= 0) { strafeT = 0.6 + random(); strafe = Math.floor(random() * 3) - 1; }
        I.s = strafe; I.f = dist > 15 ? 1 : 0;
      } else if (alarm) {
        if ((alarm.t -= dt) <= 0) { goalYaw = Math.atan2(-(alarm.a.p[0] - f.p[0]), -(alarm.a.p[2] - f.p[2])); goalPitch = 0; if (alarm.t < -0.8) alarm = null; }
        I.f = 1;
      } else {
        // Walk toward a random pickup, looking where they are going.
        if (!path || pi >= path.length || (stuck += dt) > 3) {
          path = m.arena.findPath(m.arena.nearestNode(f.p), m.pickups[Math.floor(random() * m.pickups.length)].node); pi = 0; stuck = 0;
        }
        if (path) {
          const n = path[pi].p, d = Math.hypot(n[0] - f.p[0], n[2] - f.p[2]);
          if (d < 0.8) { pi++; stuck = 0; }
          else { goalYaw = Math.atan2(-(n[0] - f.p[0]), -(n[2] - f.p[2])); goalPitch = 0; I.f = Math.abs(wrap(goalYaw - f.yaw)) < 0.6 ? 1 : 0; I.jump = n[1] - f.p[1] > 0.6 && d < 1.6; }
        }
      }
      if (f.ammo[f.weapon] <= 0 && f.ammo.some(n => n > 0)) m.selectWeapon(f, WEAPONS.findIndex((w, i) => f.ammo[i] > 0));
      const k = H.turn * dt;
      f.yaw += clamp(wrap(goalYaw - f.yaw), -k, k); f.pitch += clamp(goalPitch - f.pitch, -k, k);
    },
  };
}

// Plays one match with a beginner against `bots` and returns what happened, per minute where it says so.
function playBeginner({ arena, bots, random, seconds = CFG.timeLimit, assist = 0 }) {
  let shots = 0, hits = 0, me = null, firstHurt = null, clock = 0, fights = [];
  const m = createMatch({ arena, player: { name: "Beginner", color: 0, assist }, bots, random, emit(type, e) {
    if (type === "shot" && e.shooter === m?.player) { shots++; if (e.ends && e.ends.some(x => x.hit)) hits++; }
    if (type === "damage" && e.target === m?.player && e.attacker !== m.player) {
      me.hurtBy(e.attacker); if (firstHurt === null) firstHurt = clock;
      if (e.fatal) fights.push(clock - firstHurt);
    }
    if (type === "frag" && e.target === m?.player) firstHurt = null;
  } });
  me = beginner(m, random);
  let alive = 0; const dt = 1 / 120;
  while (clock < seconds && !m.over) { me.step(dt); m.step(dt); clock += dt; if (m.player.alive) alive += dt; }
  const min = clock / 60, p = m.player, rank = 1 + m.fighters.filter(f => f.frags > p.frags).length;
  return { minutes: min, frags: (p.frags) / min, deaths: p.deaths / min, hitRate: shots ? hits / shots : 0, life: alive / Math.max(1, p.deaths),
    toDie: fights.length ? fights.sort((a, b) => a - b)[fights.length >> 1] : null, rank, best: Math.max(...m.fighters.slice(1).map(f => f.frags)) / min, shotsPerMin: shots / min };
}
module.exports = { playBeginner };

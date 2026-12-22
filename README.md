# Flux Arena

A fast free-for-all arena shooter prototype against bots, in one HTML file (Three.js r149 bundled, no build step).

## Run

Open `index.html` in a current desktop Chrome, Firefox or Edge. It works offline: Three.js r149 is bundled as `three.min.js` (MIT). Or serve it:

```bash
cd ~/flux-arena && python3 -m http.server 8000   # then open http://localhost:8000
```

Click **FIGHT**. The mouse is captured; press Esc to pause.

## Controls

| Action | Key |
|---|---|
| Move | W A S D |
| Look | Mouse |
| Jump (hold to bunny-hop) | Space |
| Dodge (on the ground) | Shift while moving |
| Fire | Left mouse |
| Weapons | 1 Needler, 2 Concussor, 3 Lance, 4 Shredder, 5 Arc, 6 Bouncer; wheel cycles; Q = last weapon |
| Scoreboard | Tab |
| Pause | Esc |

## Rules

- Free-for-all against 3 bots on the map Helix Yard. First to 20 frags wins; otherwise the leader when the 8-minute clock runs out.
- Killing yourself costs one frag. You respawn after 2 s, about 28 m from the nearest enemy where possible, with a short spawn shield.
- Armor absorbs 66% of damage. The mega pickup on the central tower gives +100 health (up to 200), which then decays back to 100.

## Map

Helix Yard is 96 m across. The original yard (tower, two decks and their ramps) is the middle 64 m. Around it runs an outer ring: a back lane behind each deck, a 4 m terrace on each flank, two 6 m corner towers bridged to the decks, and two open corners with containers. The map is the same from both ends, with 8 jump pads.

## Weapons

| Key | Weapon | Use it for |
|---|---|---|
| 1 | Needler | Steady fire at any range; good against airborne targets. |
| 2 | Concussor | Rockets: splash damage and rocket jumps. |
| 3 | Lance | One precise long-range shot; extra damage to the head. |
| 4 | Shredder | Ten pellets at once: strongest up close, weak at range. |
| 5 | Arc | A continuous beam that reaches 16 m; rewards staying on target. |
| 6 | Bouncer | Grenades that bounce off walls and floors, for corners and enemies below you. They explode on contact with an enemy or after 1.6 s. |

You carry all six from the start. Each has its own ammo pickup on the map, in the weapon's colour.

## Movement tips

- Strafe while turning in the air to gain speed (air-strafing). Jumping again on landing keeps that speed (bunny-hopping).
- Dodge for a sudden sideways burst.
- Rocket-jump with the Concussor: aim at your feet and jump. Self-damage is halved.
- Jump pads launch you to the decks and the tower.

## Settings

The menu sets difficulty, aim assistance, mouse sensitivity and FOV. They are saved in localStorage.

- **Easy** (default): bots aim loosely, react late, move slowly and pause between bursts. Made for a first match.
- **Normal**: the same, but less so.
- **Hard** and **Expert**: bots move at full speed and aim well.
- **Aim assistance** bends bullets that would pass just outside an enemy onto it. It does not turn your view, steer rockets or grenades, or give free headshots. Untick it to turn it off.

The numbers behind each level are in `LEVELS` at the top of `sim.js`.

## Files

| File | What it holds |
|---|---|
| `index.html` | The page: 3D drawing, sound, HUD, menus and input. It reacts to events from the match. |
| `sim.js` | The game rules, with no browser code: the Arena (map, collision, line of sight, bot navigation) and the Match (movement, weapons, damage, frags, pickups, bots, win condition). |
| `arena-runtime.js` | Pause on focus loss and automatic resolution scaling. Shared with Neon Arena (`../fps-shooter`), which keeps an identical copy: after editing it, copy it there too. |
| `vfx.js` | Visual effects: bloom post-processing and pooled particle effects (shots, explosions, shields, respawns). |
| `art.js` | Procedural art: textures, decals, lighting, the arena kit and backdrop, bots, weapon viewmodels, pickups and pads. |
| `three.min.js` | Three.js r149 (MIT), bundled so the game works offline. |

Keep all six next to each other.

## Tests

```bash
node --test
```

The tests run the rules in Node, with no browser: armor, self-damage, spawn protection, the frag limit, rocket splash being blocked by walls, map size, reachability of every pickup and spawn point, the 3-bot count and pace of fights, difficulty (played by the simulated beginner in `tests/beginner.js`), aim assistance, each new weapon, bots using every weapon, and a seeded bot-only match.

## Type checking

```bash
npm install          # once
npm run typecheck
```

TypeScript checks the four script files (`sim.js`, `arena-runtime.js`, `vfx.js`, `art.js`) for mistakes such as wrong Three.js calls or arguments. It only reads them: the game stays plain JavaScript with no build step. The script inside `index.html` and the tests are not checked. Settings are in `tsconfig.json`.

## Visual QA

Open `index.html?bot` and press START to watch an AI play as you: the player gets the same bot brain the opponents use (skill 0.85), and keyboard and mouse input is ignored. It combines with `?test`.

Open `index.html?test` to enable the screenshot hooks (`window.__THREE_GAME_TEST_HOOKS__`: `seed`, `setState("active-play" | "overview")`, `setPausedForScreenshot`) and `window.__THREE_GAME_DIAGNOSTICS__`. Run `npm install`, then `npm run serve`, then run the canvas inspector with `--url "http://127.0.0.1:5188/?test"`. Captures and reports go in `artifacts/`, which git ignores; the inspector's `--manifest` file belongs there too.

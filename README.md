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
| Weapons | 1 Needler, 2 Concussor, 3 Lance; wheel cycles; Q = last weapon |
| Scoreboard | Tab |
| Pause | Esc |

## Rules

- Free-for-all on the map Helix Yard. First to 20 frags wins; otherwise the leader when the 8-minute clock runs out.
- Killing yourself costs one frag. You respawn after 2 s, far from enemies, with a short spawn shield.
- Armor absorbs 66% of damage. The mega pickup on the central tower gives +100 health (up to 200), which then decays back to 100.

## Movement tips

- Strafe while turning in the air to gain speed (air-strafing). Jumping again on landing keeps that speed (bunny-hopping).
- Dodge for a sudden sideways burst.
- Rocket-jump with the Concussor: aim at your feet and jump. Self-damage is halved.
- Jump pads launch you to the decks and the tower.

## Settings

The menu sets bot skill, bot count (3 to 7), mouse sensitivity and FOV. They are saved in localStorage.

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

The tests run the rules in Node, with no browser: armor, self-damage, spawn protection, the frag limit, rocket splash being blocked by walls, map reachability, and a seeded bot-only match.

## Visual QA

Open `index.html?bot` and press START to watch an AI play as you: the player gets the same bot brain the opponents use (skill 0.85), and keyboard and mouse input is ignored. It combines with `?test`.

Open `index.html?test` to enable the screenshot hooks (`window.__THREE_GAME_TEST_HOOKS__`: `seed`, `setState("active-play" | "overview")`, `setPausedForScreenshot`) and `window.__THREE_GAME_DIAGNOSTICS__`. Run `npm install`, then `npm run serve`, then run the canvas inspector with `--url "http://127.0.0.1:5188/?test"`. Captures and reports go in `artifacts/`, which git ignores; the inspector's `--manifest` file belongs there too.

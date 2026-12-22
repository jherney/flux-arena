# Flux Arena: premium procedural visual pass, evidence

Assets: procedural only (user choice). No external services and no build step.

## What changed
- `art.js` (new): procedural PBR surface textures with normal and roughness maps, a decal atlas, a PMREM neon environment and key/rim/warm/hemisphere lighting with PCF soft shadows. Also: a perimeter wall kit, pillars, containers, deck trim, a skyline backdrop with floodlights, beacons and billboards, hex jump pads with lights, two-legged bots with a walk cycle, detailed weapon viewmodels, and pickups on pedestals.
- `index.html`: the HUD is now an angled vitals panel with health and armor bars and a low-health pulse, a centered weapon strip with a large ammo count (clear of the gun), and a styled top strip and kill feed. Also an inline favicon (fixes a console 404) and `?test` hooks for the canvas inspector.
- `vfx.js`: the depth pre-pass uses a colorWrite-off override material (one shading pass saved per frame).

## Captures (inspector run `pass-6`, seed 42, desktop 1280x720, SwiftShader)
| State | Result | Entropy | Edges | Contrast | Dominant |
|---|---|---|---|---|---|
| baseline active-play | (old visuals) | 4.49 | 0.199 | 52 | 0.282 |
| active-play | PASS, 0 console errors | 5.75 | 0.345 | 109.3 | 0.129 |
| overview | PASS, 0 console errors | 5.66 | 0.435 | 166.6 | 0.178 |

PNGs: `artifacts/pass-6/desktop-*.png`. Motion: `artifacts/pass-6/motion/frame-0..3.png` and `strip.png` (consecutive unpaused frames: concussor explosion with dome and sparks, shockwave, pickup spin, bot gait).

## Renderer diagnostics (`renderer.info`, whole frame including depth, shadow and bloom passes)
| State | Draw calls | Triangles | Geometries | Textures |
|---|---|---|---|---|
| active-play | 306 | 80,064 | 71 | 34 |
| overview | 347 | 95,560 | 72 | 34 |

The FPS was not measured: captures ran on SwiftShader (software rendering), so frame times are invalid. In software, the depth-pass change cut frame time by roughly 3.5 s per frame.

## Scorecard (before = baseline, after = pass-6)
| Category | Before | After | Evidence |
|---|---|---|---|
| Art direction | 1 | 2.5 | Night-neon industrial yard theme drives walls, decals, skyline and HUD |
| Hero/player (viewmodel) | 1 | 2 | Layered gun with trim, emissive coils and per-weapon colors; still box-built |
| Enemies (bots) | 1 | 2 | Legged bots with walk cycle, per-bot colors and spawn-shield glow; small at range |
| Rewards/interactables | 1 | 2 | Health, armor, mega and ammo models on pedestals; pads with chevrons and lights |
| World/environment | 1 | 2.5 | Foreground, midground and backdrop layers; wall ribs, lamps, pipes, containers, sector letters |
| Materials/textures | 1 | 2.5 | Shared material roles, normal and roughness maps, decal atlas, wear and bolts |
| Lighting/render | 1 | 2.5 | Key/rim/fill lights, soft shadows, ACES, contact shadows, depth fog; contrast 109–167 |
| VFX/motion | 2 | 2.5 | Existing event VFX (dome, shockwave, sparks, beams) synced to game events |
| UI/HUD | 1 | 2 | Genre HUD with meters, weapon strip and feed; no animated transitions yet |
| Performance evidence | 0 | 2 | Renderer counts, captures and a profiled depth-pass fix; no real-GPU FPS |

**Average after: 2.3**, every category ≥ 2. No automatic failures remain: the HUD no longer overlaps the gun or uses stat cards, there are 0 console errors, and diagnostics are reported.

## Tests
`node --test`: 8/8 pass.

## Known limits
- No real-GPU frame timing.
- Bots read small at long range.
- The viewmodels are still built from boxes and cylinders.
- No mobile or touch target (mouse-and-keyboard FPS).

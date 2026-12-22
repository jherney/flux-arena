# Flux Arena — premium visual pass

## Intent and constraints
- Goal (user, 2026-12-22): premium visual upgrade of the existing game. Gameplay rules stay as they are.
- Procedural only: no external asset generation, no API keys, no network. Keep the no-build, works-offline setup (plain script tags, Three.js r149 bundled).
- Target: desktop (mouse + keyboard, pointer lock). Mobile is out of scope: the game has no touch controls.
- Bar: visual scorecard, every category >= 2, average >= 2.3.

## Decisions
- `art.js` owns the look: procedural PBR textures, material kit, IBL, lighting/shadows, world dressing, bot/weapon/pickup/pad models, bot animation. `index.html` keeps page glue (match events, input, HUD, sound).
- Rendering stays in `vfx.js` (HDR target, bloom, ACES + gamma in its composite), so materials render linear into it.
- Shadow map: one directional light, 2048, updated once a frame (`autoUpdate` off; VFX renders the scene twice).
- Test hooks only with `?test` in the URL: `seed`, `setState("active-play" | "overview")`, `setPausedForScreenshot`.

## Baseline (run `baseline`, artifacts/baseline/)
- active-play: entropy 4.49, edges 0.199, contrast 52, dominant 0.282. overview: entropy 4.0, edges 0.267, contrast 121.6.
- Score ~1.1: grid-texture boxes, one emissive grid material, flat hemi lighting, pale Lambert weapon, stat-card HUD overlapping the gun. VFX ~2.

## Status
- [x] Test hooks, inspector deps (package.json dev deps), baseline captures
- [ ] art.js: textures, materials, IBL, lighting, world kit, skyline
- [ ] Bots (animated legs, aim pitch), weapons, pickups, pads
- [ ] HUD redesign
- [ ] Capture pass-1, score, fix, final evidence

## Status (pass-6)
Done: art kit, lighting, HUD redesign, favicon fix, diagnostics, motion strip, final evidence (avg 2.3, all >= 2). Server stopped. Nothing committed.
Next if continuing: a curved or sculpted gun viewmodel, larger bot silhouettes at range, HUD transitions, real-GPU FPS.

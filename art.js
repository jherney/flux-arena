// Flux Arena art: everything the player sees except effects (vfx.js) and the HUD (index.html).
// Procedural PBR textures, a shared material kit, image-based lighting, shadows, the dressed
// Helix Yard world kit, skyline, and the bot / weapon / pickup / launch-pad models.
// No build step: uses the bundled global THREE (r149). World dressing uses a fixed seed, so it
// looks the same every load. Nothing here touches collision: the simulation (sim.js) owns that.
"use strict";
(function (root) {
  const T = root.THREE;
  const TAU = Math.PI * 2, PI2 = Math.PI / 2;

  function makeRng(seed) {
    let s = seed >>> 0 || 1;
    return () => {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ================= Geometry builder =================
  // Accumulates quads and placed geometries for one material, then emits one BufferGeometry,
  // so each material role in the world costs one draw call.
  class Builder {
    constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.i = []; this.tinted = false; }
    get empty() { return this.i.length === 0; }
    // Quad from corner o and edges a, b, facing n. uvf(x, y, z) gives the UV of a point.
    quad(o, a, b, n, uvf, col) {
      const cr = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      if (cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] < 0) { const t = a; a = b; b = t; }
      const base = this.p.length / 3;
      const pts = [o, [o[0] + a[0], o[1] + a[1], o[2] + a[2]], [o[0] + a[0] + b[0], o[1] + a[1] + b[1], o[2] + a[2] + b[2]], [o[0] + b[0], o[1] + b[1], o[2] + b[2]]];
      for (const q of pts) {
        this.p.push(q[0], q[1], q[2]); this.n.push(n[0], n[1], n[2]);
        const uv = uvf(q[0], q[1], q[2]); this.u.push(uv[0], uv[1]);
        this.pushColor(col);
      }
      this.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    pushColor(col) {
      if (col) { this.c.push(col.r, col.g, col.b); this.tinted = true; } else this.c.push(1, 1, 1);
    }
    // A geometry already placed in world (or model) space.
    geo(g, col) {
      const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv, base = this.p.length / 3;
      for (let k = 0; k < pos.count; k++) {
        this.p.push(pos.getX(k), pos.getY(k), pos.getZ(k));
        this.n.push(nor.getX(k), nor.getY(k), nor.getZ(k));
        this.u.push(uv ? uv.getX(k) : 0, uv ? uv.getY(k) : 0);
        this.pushColor(col);
      }
      if (g.index) for (const k of g.index.array) this.i.push(k + base);
      else for (let k = 0; k < pos.count; k++) this.i.push(k + base);
      g.dispose();
      return this;
    }
    // Axis-aligned box: each face gets world-space UVs at `scale` metres per texture tile.
    // `skip(n)` drops faces nobody can see (e.g. undersides).
    box(min, max, scale, col, skip) {
      const [x0, y0, z0] = min, [x1, y1, z1] = max, s = 1 / scale;
      const faces = [
        [[x1, y0, z0], [0, y1 - y0, 0], [0, 0, z1 - z0], [1, 0, 0], (x, y, z) => [-z * s, y * s]],
        [[x0, y0, z0], [0, y1 - y0, 0], [0, 0, z1 - z0], [-1, 0, 0], (x, y, z) => [z * s, y * s]],
        [[x0, y1, z0], [x1 - x0, 0, 0], [0, 0, z1 - z0], [0, 1, 0], (x, y, z) => [x * s, -z * s]],
        [[x0, y0, z0], [x1 - x0, 0, 0], [0, 0, z1 - z0], [0, -1, 0], (x, y, z) => [x * s, z * s]],
        [[x0, y0, z1], [x1 - x0, 0, 0], [0, y1 - y0, 0], [0, 0, 1], (x, y, z) => [x * s, y * s]],
        [[x0, y0, z0], [x1 - x0, 0, 0], [0, y1 - y0, 0], [0, 0, -1], (x, y, z) => [-x * s, y * s]],
      ];
      for (const [o, a, b, n, uvf] of faces) if (!skip || !skip(n)) this.quad(o, a, b, n, uvf, col);
      return this;
    }
    build() {
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(this.p, 3));
      g.setAttribute("normal", new T.Float32BufferAttribute(this.n, 3));
      g.setAttribute("uv", new T.Float32BufferAttribute(this.u, 2));
      if (this.tinted) g.setAttribute("color", new T.Float32BufferAttribute(this.c, 3));
      g.setIndex(this.i); g.computeBoundingSphere();
      return g;
    }
  }
  // Place a fresh geometry: rotate X, Y, Z, then move.
  function part(geo, x, y, z, rx = 0, ry = 0, rz = 0) { geo.rotateX(rx); geo.rotateY(ry); geo.rotateZ(rz); geo.translate(x, y, z); return geo; }
  const B = (w, h, d) => new T.BoxGeometry(w, h, d);
  const C = (rt, rb, h, n = 12) => new T.CylinderGeometry(rt, rb, h, n);
  // Box between two corners, as a placed geometry.
  const boxAt = (x0, y0, z0, x1, y1, z1) => part(B(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0)), (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  function mergeTo(list, tint) { const b = new Builder(); for (const g of list) b.geo(g, tint); return b.build(); }

  // ================= Procedural textures =================
  // Each surface paints an albedo, a height map (turned into a normal map) and a roughness map.
  function canvas(w, h) { const c = document.createElement("canvas"); c.width = w; c.height = h || w; return c; }
  function normalFromHeight(hc, strength) {
    const w = hc.width, h = hc.height, src = hc.getContext("2d").getImageData(0, 0, w, h).data;
    const out = canvas(w, h), og = out.getContext("2d"), img = og.createImageData(w, h), d = img.data;
    const H = (x, y) => src[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const nx = -(H(x + 1, y) - H(x - 1, y)) * strength, ny = (H(x, y + 1) - H(x, y - 1)) * strength;
      const l = Math.hypot(nx, ny, 1), k = (y * w + x) * 4;
      d[k] = (nx / l * 0.5 + 0.5) * 255; d[k + 1] = (ny / l * 0.5 + 0.5) * 255; d[k + 2] = (1 / l * 0.5 + 0.5) * 255; d[k + 3] = 255;
    }
    og.putImageData(img, 0, 0);
    return out;
  }
  function tex(c, srgb, aniso) {
    const t = new T.CanvasTexture(c);
    t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = aniso;
    if (srgb) t.encoding = T.sRGBEncoding;
    return t;
  }
  // paint(ctx, layer, R): layer is "albedo", "height" or "rough"; R is a fresh seeded rng per layer,
  // so the three layers line up feature for feature.
  function surface(size, seed, paint, normalStrength, aniso) {
    const out = {};
    for (const layer of ["albedo", "height", "rough"]) {
      const c = canvas(size), g = c.getContext("2d");
      paint(g, layer, makeRng(seed), size);
      out[layer] = c;
    }
    return { map: tex(out.albedo, true, aniso), roughnessMap: tex(out.rough, false, aniso), normalMap: tex(normalFromHeight(out.height, normalStrength), false, aniso) };
  }
  const gray = v => `rgb(${v | 0},${v | 0},${v | 0})`;
  // Per-layer value: albedo colour string, height grey, roughness grey.
  const L = (layer, albedo, height, rough) => layer === "albedo" ? albedo : gray(layer === "height" ? height : rough);
  function jitter(hexStr, R, amt) {
    const n = parseInt(hexStr.slice(1), 16), j = (R() - 0.5) * amt;
    const ch = s => Math.max(0, Math.min(255, ((n >> s) & 255) + j));
    return `rgb(${ch(16) | 0},${ch(8) | 0},${ch(0) | 0})`;
  }
  // Grime blotches, scratches and speckle shared by every metal surface.
  function wear(g, layer, R, size, amount) {
    for (let k = 0; k < 26 * amount; k++) {
      const x = R() * size, y = R() * size, r = 20 + R() * 90, gr = g.createRadialGradient(x, y, 0, x, y, r);
      const a = 0.06 + R() * 0.12;
      gr.addColorStop(0, layer === "albedo" ? `rgba(6,6,10,${a})` : layer === "rough" ? `rgba(255,255,255,${a})` : "rgba(128,128,128,0)");
      gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let k = 0; k < 70 * amount; k++) {
      const x = R() * size, y = R() * size, a = R() * TAU, l = 6 + R() * 40;
      g.strokeStyle = layer === "albedo" ? "rgba(190,200,220,0.10)" : layer === "rough" ? "rgba(40,40,40,0.35)" : "rgba(100,100,100,0.6)";
      g.lineWidth = 1; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
    for (let k = 0; k < 1500 * amount; k++) {
      const v = R(); g.fillStyle = layer === "albedo" ? `rgba(255,255,255,${v * 0.03})` : layer === "rough" ? `rgba(255,255,255,${v * 0.08})` : `rgba(255,255,255,${v * 0.05})`;
      g.fillRect(R() * size, R() * size, 2, 2);
    }
  }
  function bolt(g, layer, x, y, r) {
    g.fillStyle = L(layer, "#4a4f5c", 215, 90); g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    if (layer === "albedo") { g.fillStyle = "rgba(0,0,0,0.5)"; g.fillRect(x - r * 0.6, y - 0.75, r * 1.2, 1.5); }
  }

  // Floor: 2 m plates with recessed seams, corner bolts and wear. 4 m per tile.
  function paintFloor(g, layer, R, S) {
    const P = S / 2;
    for (let py = 0; py < 2; py++) for (let px = 0; px < 2; px++) {
      g.fillStyle = L(layer, jitter("#2d3039", R, 16), 128, 150 + R() * 40); g.fillRect(px * P, py * P, P, P);
      // inset access hatch on some plates
      if (R() < 0.5) {
        const m = P * 0.22;
        g.fillStyle = L(layer, jitter("#272a32", R, 10), 112, 175); g.fillRect(px * P + m, py * P + m, P - 2 * m, P - 2 * m);
        g.strokeStyle = L(layer, "#15171c", 70, 220); g.lineWidth = 3; g.strokeRect(px * P + m, py * P + m, P - 2 * m, P - 2 * m);
      }
    }
    wear(g, layer, R, S, 1);
    g.strokeStyle = L(layer, "#0c0d11", 40, 230); g.lineWidth = 6;
    for (let k = 0; k <= 2; k++) { g.beginPath(); g.moveTo(k * P, 0); g.lineTo(k * P, S); g.moveTo(0, k * P); g.lineTo(S, k * P); g.stroke(); }
    for (let py = 0; py < 2; py++) for (let px = 0; px < 2; px++)
      for (const [bx, by] of [[14, 14], [P - 14, 14], [14, P - 14], [P - 14, P - 14]]) bolt(g, layer, px * P + bx, py * P + by, 5);
  }
  // Wall: 1 m vertical panels, 2 m tall, alternating inset frames, vent grilles and rivets.
  function paintWall(g, layer, R, S) {
    const PW = S / 4, PH = S / 2;
    for (let py = 0; py < 2; py++) for (let px = 0; px < 4; px++) {
      const x = px * PW, y = py * PH;
      g.fillStyle = L(layer, jitter("#252832", R, 14), 128, 130 + R() * 50); g.fillRect(x, y, PW, PH);
      const kind = R();
      if (kind < 0.35) {                       // vent grille
        g.fillStyle = L(layer, "#101218", 60, 210); g.fillRect(x + 16, y + 40, PW - 32, 80);
        for (let k = 0; k < 8; k++) { g.fillStyle = L(layer, "#3a3e4a", 175, 110); g.fillRect(x + 18, y + 44 + k * 10, PW - 36, 4); }
      } else if (kind < 0.75) {                // inset frame
        g.strokeStyle = L(layer, "#30343f", 175, 110); g.lineWidth = 6; g.strokeRect(x + 14, y + 14, PW - 28, PH - 28);
        g.strokeStyle = L(layer, "#14161c", 85, 200); g.lineWidth = 2; g.strokeRect(x + 19, y + 19, PW - 38, PH - 38);
      }
      for (let k = 0; k < 6; k++) bolt(g, layer, x + 7, y + 20 + k * (PH - 40) / 5, 3);
    }
    wear(g, layer, R, S, 0.8);
    g.strokeStyle = L(layer, "#0b0c10", 45, 230); g.lineWidth = 4;
    for (let k = 0; k <= 4; k++) { g.beginPath(); g.moveTo(k * PW, 0); g.lineTo(k * PW, S); g.stroke(); }
    g.lineWidth = 8; for (let k = 0; k <= 2; k++) { g.beginPath(); g.moveTo(0, k * PH); g.lineTo(S, k * PH); g.stroke(); }
  }
  // Deck top: diamond tread plate in 2 m sheets.
  function paintTread(g, layer, R, S) {
    g.fillStyle = L(layer, "#363a44", 120, 105); g.fillRect(0, 0, S, S);
    const step = 22;
    for (let y = 0; y < S + step; y += step) for (let x = 0; x < S + step; x += step) {
      const odd = ((x / step + y / step) & 1) ? 1 : -1;
      g.save(); g.translate(x, y); g.rotate(odd * Math.PI / 4);
      g.fillStyle = L(layer, "#454a56", 200, 70); g.fillRect(-7, -2, 14, 4);
      g.restore();
    }
    wear(g, layer, R, S, 0.9);
    g.strokeStyle = L(layer, "#101217", 50, 220); g.lineWidth = 6;
    for (let k = 0; k <= 2; k++) { g.beginPath(); g.moveTo(k * S / 2, 0); g.lineTo(k * S / 2, S); g.moveTo(0, k * S / 2); g.lineTo(S, k * S / 2); g.stroke(); }
  }
  // Deck sides: framed bays with X-braces, like the side of a steel gantry. 4 m per tile.
  function paintGirder(g, layer, R, S) {
    g.fillStyle = L(layer, "#16181e", 70, 200); g.fillRect(0, 0, S, S);
    const H = S / 2;
    for (let by = 0; by < 2; by++) for (let bx = 0; bx < 2; bx++) {
      const x = bx * H, y = by * H, m = 18;
      g.strokeStyle = L(layer, jitter("#2b2f39", R, 10), 190, 120); g.lineWidth = 16;
      g.beginPath(); g.moveTo(x + m, y + m); g.lineTo(x + H - m, y + H - m); g.moveTo(x + H - m, y + m); g.lineTo(x + m, y + H - m); g.stroke();
      g.strokeStyle = L(layer, "#30343f", 205, 110); g.lineWidth = 20; g.strokeRect(x + 10, y + 10, H - 20, H - 20);
      for (const [px, py] of [[x + 10, y + 10], [x + H - 10, y + 10], [x + 10, y + H - 10], [x + H - 10, y + H - 10], [x + H / 2, y + H / 2]]) bolt(g, layer, px, py, 6);
    }
    wear(g, layer, R, S, 0.7);
  }
  // Cargo container: vertical corrugation, top and bottom rails, chipped paint. Tinted per box.
  function paintContainer(g, layer, R, S) {
    g.fillStyle = L(layer, "#b9bcc4", 128, 140); g.fillRect(0, 0, S, S);
    for (let x = 0; x < S; x += 32) {
      const gr = g.createLinearGradient(x, 0, x + 32, 0);
      if (layer === "height") { gr.addColorStop(0, gray(70)); gr.addColorStop(0.5, gray(200)); gr.addColorStop(1, gray(70)); }
      else if (layer === "albedo") { gr.addColorStop(0, "#9a9da6"); gr.addColorStop(0.5, "#c8cbd2"); gr.addColorStop(1, "#9a9da6"); }
      else { gr.addColorStop(0, gray(150)); gr.addColorStop(1, gray(150)); }
      g.fillStyle = gr; g.fillRect(x, 0, 32, S);
    }
    for (let k = 0; k < 60; k++) {                         // paint chips and rust
      const x = R() * S, y = R() * S, r = 2 + R() * 10;
      g.fillStyle = L(layer, R() < 0.5 ? "#5b4030" : "#3a3a3e", 110, 220); g.beginPath(); g.ellipse(x, y, r, r * (0.4 + R()), R() * 3, 0, TAU); g.fill();
    }
    g.fillStyle = L(layer, "#4a4c52", 215, 120); g.fillRect(0, 0, S, 26); g.fillRect(0, S - 26, S, 26);
    wear(g, layer, R, S, 0.6);
  }
  // Hazard trim: worn yellow and black diagonal stripes. 1 m per tile along its length.
  function paintHazard(g, layer, R, S) {
    g.fillStyle = L(layer, "#d9a520", 140, 120); g.fillRect(0, 0, S, S);
    g.fillStyle = L(layer, "#121216", 140, 140);
    for (let k = -S; k < S * 2; k += S / 2) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k + S / 4, 0); g.lineTo(k + S / 4 - S, S); g.lineTo(k - S, S); g.fill(); }
    for (let k = 0; k < 90; k++) {
      const x = R() * S, y = R() * S, r = 1 + R() * 6;
      g.fillStyle = L(layer, "#3c3f46", 100, 200); g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    }
    wear(g, layer, R, S, 0.3);
  }

  // Decal atlas: 4x4 cells of 256 px, painted with alpha. Row 3 holds wide stencil text.
  function decalAtlas(aniso) {
    const S = 1024, c = canvas(S), g = c.getContext("2d"), R = makeRng(77), cell = 256;
    const yellow = "rgba(230,180,40,0.92)", white = "rgba(220,226,236,0.85)";
    const at = (i) => [(i % 4) * cell, Math.floor(i / 4) * cell];
    // 0 chevron
    { const [x, y] = at(0); g.fillStyle = yellow; g.beginPath(); g.moveTo(x + 40, y + 200); g.lineTo(x + 128, y + 70); g.lineTo(x + 216, y + 200); g.lineTo(x + 170, y + 200); g.lineTo(x + 128, y + 135); g.lineTo(x + 86, y + 200); g.fill(); }
    // 1 hazard ring: yellow/black dashed ring around a pad
    { const [x, y] = at(1), cx = x + 128, cy = y + 128;
      for (let k = 0; k < 24; k++) { g.strokeStyle = k & 1 ? "rgba(20,20,24,0.9)" : yellow; g.lineWidth = 22; g.beginPath(); g.arc(cx, cy, 110, k / 24 * TAU, (k + 1) / 24 * TAU); g.stroke(); }
      g.strokeStyle = white; g.lineWidth = 3; g.beginPath(); g.arc(cx, cy, 96, 0, TAU); g.stroke(); }
    // 2 scorch
    { const [x, y] = at(2);
      for (let k = 0; k < 14; k++) { const r = 30 + R() * 80, px = x + 128 + (R() - 0.5) * 70, py = y + 128 + (R() - 0.5) * 70, gr = g.createRadialGradient(px, py, 0, px, py, r);
        gr.addColorStop(0, "rgba(4,3,3,0.35)"); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(x, y, cell, cell); } }
    // 3 drain grate
    { const [x, y] = at(3); g.fillStyle = "rgba(8,9,12,0.95)"; g.fillRect(x + 48, y + 48, 160, 160);
      g.fillStyle = "rgba(70,75,88,1)"; for (let k = 0; k < 9; k++) g.fillRect(x + 56, y + 56 + k * 17, 144, 7);
      g.strokeStyle = "rgba(90,96,110,1)"; g.lineWidth = 8; g.strokeRect(x + 44, y + 44, 168, 168); }
    // 4-7 spawn numbers, 8-11 sector letters
    const stencil = (i, text, col, px) => { const [x, y] = at(i); g.fillStyle = col; g.font = `900 ${px}px "Arial Black", Impact, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(text, x + 128, y + 136); };
    ["01", "02", "03", "04"].forEach((t, k) => stencil(4 + k, t, white, 140));
    ["A", "B", "C", "D"].forEach((t, k) => stencil(8 + k, t, yellow, 210));
    // 12 spawn bracket: four corner marks
    { const [x, y] = at(12); g.strokeStyle = white; g.lineWidth = 14;
      for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) { const cx = x + 128 - sx * 100, cy = y + 128 - sy * 100; g.beginPath(); g.moveTo(cx + sx * 50, cy); g.lineTo(cx, cy); g.lineTo(cx, cy + sy * 50); g.stroke(); } }
    // 13 solid paint strip, 14 dashed strip
    { const [x, y] = at(13); g.fillStyle = yellow; g.fillRect(x, y + 96, cell, 64); }
    { const [x, y] = at(14); g.fillStyle = yellow; for (let k = 0; k < 2; k++) g.fillRect(x + k * 128, y + 96, 80, 64); }
    // row 3: "HELIX YARD"
    { g.fillStyle = white; g.font = '900 170px "Arial Black", Impact, sans-serif'; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("HELIX YARD", 512, 3 * cell + 136); }
    // Wear: knock holes out of all paint.
    g.globalCompositeOperation = "destination-out";
    for (let k = 0; k < 9000; k++) { g.fillStyle = `rgba(0,0,0,${0.2 + R() * 0.6})`; const r = 0.5 + R() * 2.5; g.fillRect(R() * S, R() * S, r, r); }
    g.globalCompositeOperation = "source-over";
    return tex(c, true, aniso);
  }
  // UV rect of atlas cell i (or the wide text row with i = "text").
  function cellUV(i) {
    if (i === "text") return [0, 0, 1, 0.25];
    const cx = i % 4, cy = Math.floor(i / 4);
    return [cx / 4, 1 - (cy + 1) / 4, (cx + 1) / 4, 1 - cy / 4];
  }

  // ================= Build everything =================
  function build(opts) {
    const { renderer, scene, camera, arena, weapons } = opts;
    const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const R = makeRng(20261222);
    const H = arena.size / 2, OUT = H - 32;     // half the arena width; OUT: how much bigger than the original 64 m yard
    const RING = OUT * Math.SQRT2;              // the same, measured to a corner (for the skyline)

    // ---- Renderer, environment light, sky colour ----
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;        // vfx.js renders the scene twice a frame; update once (see markShadows)
    scene.background = new T.Color(0x07060f);
    scene.fog = new T.Fog(0x0d0a1c, 48 + OUT, 150 + RING);
    {
      // Image-based light from a small neon "room": cyan and magenta strips, warm ceiling bars.
      const env = new T.Scene(), room = new T.Mesh(new T.BoxGeometry(30, 14, 30), new T.MeshBasicMaterial({ color: 0x0b0c14, side: T.BackSide }));
      env.add(room);
      const strip = (col, k, w, h, d, x, y, z) => { const m = new T.Mesh(new T.BoxGeometry(w, h, d), new T.MeshBasicMaterial({ color: new T.Color(col).multiplyScalar(k) })); m.position.set(x, y, z); env.add(m); };
      strip(0x33ccff, 3, 26, 0.6, 0.2, 0, 2, -14.8); strip(0xff4fb0, 3, 26, 0.6, 0.2, 0, 2, 14.8);
      strip(0x33ccff, 2, 0.2, 0.6, 26, 14.8, 4, 0); strip(0xff4fb0, 2, 0.2, 0.6, 26, -14.8, 4, 0);
      for (let k = -2; k <= 2; k += 2) strip(0xffe2c0, 2.5, 0.8, 0.2, 18, k * 5, 6.9, 0);
      strip(0x6070a0, 0.12, 28, 0.1, 28, 0, 6.95, 0);   // faint ceiling: keeps up-facing metal dark
      const pm = new T.PMREMGenerator(renderer);
      scene.environment = pm.fromScene(env, 0.03).texture;
      pm.dispose();
      env.traverse(o => { if (o instanceof T.Mesh) { o.geometry.dispose(); o.material.dispose(); } });
    }

    // ---- Lighting: moon key (the one shadow caster), magenta rim, cool hemisphere fill ----
    scene.add(new T.HemisphereLight(0x7080c0, 0x140c1c, 0.3));
    const key = new T.DirectionalLight(0xb8c8ff, 1.4);
    key.position.set(26, 52, 18).multiplyScalar(H / 32); key.target.position.set(0, 0, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -H * 1.19, right: H * 1.19, top: H * 1.19, bottom: -H * 1.19, near: 10, far: 120 * H / 32 });
    key.shadow.bias = -0.0005; key.shadow.normalBias = 0.04;
    scene.add(key, key.target);
    const rim = new T.DirectionalLight(0xff5ab4, 0.4); rim.position.set(-30, 18, -40); scene.add(rim);
    const warm = new T.DirectionalLight(0xffb37a, 0.35); warm.position.set(-20, 12, 34); scene.add(warm);

    // ---- Material kit: named roles shared by every mesh that plays that part ----
    const surf = (paint, seed, ns, params) => new T.MeshStandardMaterial(Object.assign(surface(512, seed, paint, ns, aniso), { roughness: 1, normalScale: new T.Vector2(1, 1) }, params));
    const glowCache = {};
    const glow = (hex, k = 2.2) => glowCache[hex + ":" + k] || (glowCache[hex + ":" + k] = new T.MeshBasicMaterial({ color: new T.Color(hex).multiplyScalar(k) }));
    const M = {
      floor: surf(paintFloor, 11, 3.2, { metalness: 0.5, envMapIntensity: 0.45, color: 0x9aa0b0 }),
      wall: surf(paintWall, 12, 3.0, { metalness: 0.6, envMapIntensity: 0.8 }),
      tread: surf(paintTread, 13, 4.0, { metalness: 0.8, envMapIntensity: 1.0 }),
      girder: surf(paintGirder, 14, 3.5, { metalness: 0.65, envMapIntensity: 0.7 }),
      container: surf(paintContainer, 15, 3.0, { metalness: 0.4, envMapIntensity: 0.6, vertexColors: true }),
      hazard: surf(paintHazard, 16, 1.5, { metalness: 0.3, envMapIntensity: 0.6 }),
      frame: new T.MeshStandardMaterial({ color: 0x101218, metalness: 0.75, roughness: 0.5, envMapIntensity: 0.55 }),
      steel: new T.MeshStandardMaterial({ color: 0x50555f, metalness: 0.9, roughness: 0.34, envMapIntensity: 0.7 }),
      dark: new T.MeshStandardMaterial({ color: 0x0b0c10, metalness: 0.3, roughness: 0.8 }),
      glass: new T.MeshStandardMaterial({ color: 0x0a1a2a, metalness: 1, roughness: 0.06, envMapIntensity: 1.6 }),
      lampWarm: glow(0xffd9a8, 2.6),
      neonCyan: glow(0x33ccff, 2.4), neonMagenta: glow(0xff4fb0, 2.4), neonRed: glow(0xff3344, 2.4), neonAmber: glow(0xffaa33, 2.2),
    };
    // Hazard stripes repeat once per metre along the trim's long axis.
    M.hazard.map.repeat.set(1, 1);

    const meshes = [];
    const addMesh = (geo, mat, { cast = true, receive = true } = {}) => {
      const m = new T.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = receive; m.matrixAutoUpdate = false; m.updateMatrix();
      scene.add(m); meshes.push(m); return m;
    };

    // ================= World kit =================
    const W = {}; const bw = k => W[k] || (W[k] = new Builder());
    const boxes = arena.boxes;
    const perimeter = b => b.kind === "wall" && Math.max(Math.abs(b.min[0]), Math.abs(b.max[0]), Math.abs(b.min[2]), Math.abs(b.max[2])) >= H + 0.5;
    const down = n => n[1] < -0.5;
    const CONTAINER_TINTS = [0x8c2f2a, 0x1f6f78, 0xb07a1c, 0x3d4a66].map(h => new T.Color(h));
    let containerN = 0;
    for (const b of boxes) {
      const { min, max, kind } = b, hgt = max[1] - min[1];
      if (kind === "floor") { bw("floor").box(min, max, 4, null, n => n[1] < 0.5); continue; }
      if (kind === "wall") { bw("wall").box(min, max, 4, null, down); continue; }
      if (kind === "plat" || kind === "step") {
        bw("tread").box(min, max, 4, null, n => n[1] < 0.5);
        bw("girder").box(min, max, 4, null, n => Math.abs(n[1]) > 0.5);
        continue;
      }
      if (kind === "cover" && hgt < 2) {                    // hop-over barrier: hazard-striped slab
        bw("hazardV").box(min, max, 1, null, down);
        continue;
      }
      if (kind === "cover") bw("container").box(min, max, 3, CONTAINER_TINTS[containerN++ % 4], down);
    }

    // Trim and dressing. `trim` builders hold placed geometry per material role.
    const D = { frame: [], steel: [], hazard: [], neonCyan: [], neonMagenta: [], neonRed: [], neonAmber: [], lampWarm: [], dark: [] };
    const topAt = (x, z, below = 99) => {       // highest walkable top at (x, z), ignoring perimeter walls
      let y = 0;
      for (const b of boxes) if (!perimeter(b) && b.kind !== "floor" && x >= b.min[0] && x <= b.max[0] && z >= b.min[2] && z <= b.max[2] && b.max[1] < below) y = Math.max(y, b.max[1]);
      return y;
    };
    // Hazard strip along the long axis: UVs run 1 tile per metre.
    function hazardStrip(x0, y0, z0, x1, y1, z1) {
      const g = boxAt(x0, y0, z0, x1, y1, z1), uv = g.attributes.uv, len = Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0));
      for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * len, uv.getY(k));
      D.hazard.push(g);
    }

    // Perimeter walls: kick plate with a cyan base line, structural ribs every 8 m, lamp fixtures
    // between ribs, twin pipes near the top, and a cap beam with a magenta neon strip.
    const walls = [
      { axis: "x", c: -H, n: 1 }, { axis: "x", c: H, n: -1 },    // north and south faces, along x
      { axis: "z", c: -H, n: 1 }, { axis: "z", c: H, n: -1 },    // west and east faces, along z
    ];
    const SECTOR = [8, 9, 10, 11];
    walls.forEach((wl, wi) => {
      // place(a, y, d): a = position along the wall, d = distance out from the wall face
      const P = (a, d) => wl.axis === "x" ? [a, wl.c + wl.n * d] : [wl.c + wl.n * d, a];
      const span = (a0, a1, y0, y1, d0, d1) => { const [x0, z0] = P(a0, d0), [x1, z1] = P(a1, d1); return boxAt(x0, y0, z0, x1, y1, z1); };
      D.frame.push(span(-H, H, 0, 0.55, 0, 0.07));
      D.neonCyan.push(span(-H, H, 0.55, 0.6, 0, 0.075));
      D.frame.push(span(-H, H, 13.3, 14.2, 0, 0.45));
      D.neonMagenta.push(span(-H, H, 13.1, 13.22, 0, 0.3));
      for (let a = 4 - H; a <= H - 4; a += 8) {
        const [x, z] = P(a, 0.3), base = Math.max(0.55, topAt(x, z));
        D.frame.push(span(a - 0.28, a + 0.28, base, 13.3, 0, 0.22));
        D.steel.push(span(a - 0.12, a + 0.12, base, 13.3, 0.22, 0.26));
        D.frame.push(span(a - 0.4, a + 0.4, 11.9, 12.9, 0, 0.62));          // pipe bracket
      }
      for (let a = 8 - H; a <= H - 8; a += 8) {
        if (a === 0) continue;                                             // centre bay holds the sector letter
        D.dark.push(span(a - 0.9, a + 0.9, 8.45, 8.85, 0, 0.16));
        D.lampWarm.push(span(a - 0.78, a + 0.78, 8.5, 8.62, 0.16, 0.17));
      }
      for (const [y, d, r] of [[12.15, 0.42, 0.16], [12.62, 0.42, 0.12]]) {
        const g = C(r, r, 2 * H, 10);
        if (wl.axis === "x") g.rotateZ(PI2); else g.rotateX(PI2);
        const [x, z] = P(0, d); g.translate(x, y, z); D.steel.push(g);
      }
      wl.sector = SECTOR[wi];
    });

    // Interior pillars: corner guards, two neon bands, a hazard foot.
    for (const b of boxes) if (b.kind === "wall" && !perimeter(b)) {
      const [x0, , z0] = b.min, [x1, y1, z1] = b.max, e = 0.08;
      for (const [cx, cz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) D.frame.push(boxAt(cx - 0.15, 0, cz - 0.15, cx + 0.15, y1, cz + 0.15));
      for (const y of [5.5, 10]) D.neonAmber.push(boxAt(x0 - e, y, z0 - e, x1 + e, y + 0.14, z1 + e));
      D.hazard.push(boxAt(x0 - 0.04, 0, z0 - 0.04, x1 + 0.04, 0.6, z1 + 0.04));
    }

    // Decks and the tower: hazard lip on every exposed top edge, a cyan neon line under the lip,
    // corner guards on the tower.
    for (const b of boxes) if (b.kind === "plat") {
      const [x0, , z0] = b.min, [x1, y1, z1] = b.max, t = 0.12, o = 0.03;
      const exposed = (x, z) => Math.abs(x) < H - 0.1 && Math.abs(z) < H - 0.1;
      if (exposed(x0 - 0.5, (z0 + z1) / 2)) { hazardStrip(x0 - o, y1 - t, z0, x0 + 0.25, y1 + 0.02, z1); D.neonCyan.push(boxAt(x0 - 0.04, y1 - 0.5, z0, x0, y1 - 0.42, z1)); }
      if (exposed(x1 + 0.5, (z0 + z1) / 2)) { hazardStrip(x1 - 0.25, y1 - t, z0, x1 + o, y1 + 0.02, z1); D.neonCyan.push(boxAt(x1, y1 - 0.5, z0, x1 + 0.04, y1 - 0.42, z1)); }
      if (exposed((x0 + x1) / 2, z0 - 0.5)) { hazardStrip(x0, y1 - t, z0 - o, x1, y1 + 0.02, z0 + 0.25); D.neonCyan.push(boxAt(x0, y1 - 0.5, z0 - 0.04, x1, y1 - 0.42, z0)); }
      if (exposed((x0 + x1) / 2, z1 + 0.5)) { hazardStrip(x0, y1 - t, z1 - 0.25, x1, y1 + 0.02, z1 + o); D.neonCyan.push(boxAt(x0, y1 - 0.5, z1, x1, y1 - 0.42, z1 + 0.04)); }
      if (x1 - x0 < 12 && b.min[1] === 0) for (const [cx, cz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) D.frame.push(boxAt(cx - 0.2, 0, cz - 0.2, cx + 0.2, y1 + 0.02, cz + 0.2));
    }
    // Stair nosing: a hazard strip on the outer (descending) edge of each step.
    for (const b of boxes) if (b.kind === "step") {
      const { axis, dir } = b.front, lo = b.min.slice(), hi = b.max.slice();
      if (dir > 0) lo[axis] = hi[axis] - 0.14; else hi[axis] = lo[axis] + 0.14;
      hazardStrip(lo[0], hi[1] - 0.06, lo[2], hi[0], hi[1] + 0.015, hi[2]);
    }
    // Containers: corner posts and castings; hop-over barriers: red warning light on top.
    for (const b of boxes) if (b.kind === "cover") {
      const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max;
      if (y1 - y0 < 2) { D.neonRed.push(boxAt(x0 + 0.1, y1, (z0 + z1) / 2 - 0.05, x1 - 0.1, y1 + 0.05, (z0 + z1) / 2 + 0.05)); D.frame.push(boxAt(x0 - 0.02, y1 - 0.1, z0 - 0.02, x1 + 0.02, y1, z1 + 0.02)); continue; }
      for (const [cx, cz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) {
        D.frame.push(boxAt(cx - 0.12, y0, cz - 0.12, cx + 0.12, y1, cz + 0.12));
        D.steel.push(boxAt(cx - 0.16, y1 - 0.22, cz - 0.16, cx + 0.16, y1 + 0.02, cz + 0.16), boxAt(cx - 0.16, y0, cz - 0.16, cx + 0.16, y0 + 0.22, cz + 0.16));
      }
      D.frame.push(boxAt(x0 + 0.1, y1 - 0.1, z0 + 0.1, x1 - 0.1, y1 + 0.04, z1 - 0.1));
    }

    // ---- Decals: one transparent mesh over floor and walls, from the atlas ----
    const decalTex = decalAtlas(aniso);
    const decals = new Builder();
    // Flat decal at (x, y, z), size w x h, rotated by yaw, using atlas cell i.
    function floorDecal(x, y, z, w, h, yaw, i) {
      const [u0, v0, u1, v1] = cellUV(i), c = Math.cos(yaw), s = Math.sin(yaw);
      const ax = [c * w, 0, -s * w], bx = [s * h, 0, c * h], o = [x - ax[0] / 2 - bx[0] / 2, y, z - ax[2] / 2 - bx[2] / 2];
      const corner = [o, [o[0] + ax[0], y, o[2] + ax[2]], [o[0] + ax[0] + bx[0], y, o[2] + ax[2] + bx[2]], [o[0] + bx[0], y, o[2] + bx[2]]];
      const uvs = [[u0, v1], [u1, v1], [u1, v0], [u0, v0]];
      const base = decals.p.length / 3;
      corner.forEach((q, k) => { decals.p.push(...q); decals.n.push(0, 1, 0); decals.u.push(...uvs[k]); decals.pushColor(null); });
      decals.i.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
    function wallDecal(wl, a, y, w, h, i) {
      const [u0, v0, u1, v1] = cellUV(i), d = 0.03;
      const pos = wl.axis === "x" ? (aa, yy) => [aa, yy, wl.c + wl.n * d] : (aa, yy) => [wl.c + wl.n * d, yy, aa];
      const dir = wl.axis === "x" ? wl.n : -wl.n;            // so the decal reads left-to-right from inside
      const corner = [pos(a - dir * w / 2, y - h / 2), pos(a + dir * w / 2, y - h / 2), pos(a + dir * w / 2, y + h / 2), pos(a - dir * w / 2, y + h / 2)];
      const n = wl.axis === "x" ? [0, 0, wl.n] : [wl.n, 0, 0];
      const uvs = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], base = decals.p.length / 3;
      corner.forEach((q, k) => { decals.p.push(...q); decals.n.push(...n); decals.u.push(...uvs[k]); decals.pushColor(null); });
      // wind so the face points along n
      const e1 = [corner[1][0] - corner[0][0], corner[1][1] - corner[0][1], corner[1][2] - corner[0][2]], e2 = [corner[2][0] - corner[0][0], corner[2][1] - corner[0][1], corner[2][2] - corner[0][2]];
      const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      if (cr[0] * n[0] + cr[2] * n[2] > 0) decals.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
      else decals.i.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
    const DY = 0.012;
    for (const p of arena.pads) {
      floorDecal(p.x, DY, p.z, 4.6, 4.6, 0, 1);
      const yaw = Math.atan2(p.v[0], p.v[2]);                  // chevrons point along the launch
      for (let k = 0; k < 3; k++) { const d = 2.9 + k * 0.85; floorDecal(p.x + Math.sin(yaw) * d, DY, p.z + Math.cos(yaw) * d, 1.1, 1.1, yaw + Math.PI, 0); }
    }
    arena.spawns?.forEach?.((s, k) => {
      const y = s[1] + DY;
      floorDecal(s[0], y, s[2], 2.2, 2.2, 0, 12);
      floorDecal(s[0], y + 0.001, s[2], 1.1, 1.1, 0, 4 + (k % 4));
    });
    floorDecal(0, DY, -11.5, 11, 2.75, 0, "text");
    floorDecal(0, DY, 11.5, 11, 2.75, Math.PI, "text");
    // Dashed box painted around the tower's footprint.
    for (let x = -11; x < 11; x += 2) { floorDecal(x + 1, DY, -7.5, 2, 0.5, 0, 14); floorDecal(x + 1, DY, 7.5, 2, 0.5, 0, 14); }
    for (let z = -7; z < 7; z += 2) { floorDecal(-11, DY, z + 1, 2, 0.5, PI2, 14); floorDecal(11, DY, z + 1, 2, 0.5, PI2, 14); }
    for (let k = 0; k < 28; k++) {                           // scorch marks where rockets land
      const x = (R() - 0.5) * H * 1.8, z = (R() - 0.5) * H * 1.8;
      if (Math.abs(x) < 9 && Math.abs(z) < 9) continue;
      floorDecal(x, DY - 0.002, z, 2 + R() * 3, 2 + R() * 3, R() * TAU, 2);
    }
    for (const [x, z] of [[-30.4, -20], [30.4, 20], [-30.4, 20], [30.4, -20], [-8, -27.4], [8, 27.4]]) floorDecal(x, topAt(x, z) + DY, z, 1.2, 1.2, 0, 3);
    walls.forEach(wl => wallDecal(wl, 0, 9.4, 3.2, 3.2, wl.sector));
    const decalMat = new T.MeshStandardMaterial({ map: decalTex, transparent: true, depthWrite: false, roughness: 0.75, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });

    // Emit world meshes: one per material role.
    if (W.floor) addMesh(W.floor.build(), M.floor, { cast: false });
    if (W.wall) addMesh(W.wall.build(), M.wall);
    if (W.tread) addMesh(W.tread.build(), M.tread);
    if (W.girder) addMesh(W.girder.build(), M.girder);
    if (W.container) addMesh(W.container.build(), M.container);
    if (W.hazardV) addMesh(W.hazardV.build(), M.hazard);
    for (const k in D) if (D[k].length) {
      const mat = M[k], lit = mat.isMeshStandardMaterial;
      addMesh(mergeTo(D[k]), mat, { cast: lit && k !== "lampWarm", receive: lit });
    }
    addMesh(decals.build(), decalMat, { cast: false }).renderOrder = 1;

    // ================= Backdrop: sky, stars, floodlight masts, skyline =================
    {
      const sky = new T.SphereGeometry(190, 32, 16), pos = /** @type {import("three").BufferAttribute} */ (sky.attributes.position), col = [], top = new T.Color(0x04030a), mid = new T.Color(0x120a2a), hor = new T.Color(0x3a1352);
      for (let k = 0; k < pos.count; k++) {
        const y = Math.max(0, pos.getY(k) / 190), c = y < 0.18 ? hor.clone().lerp(mid, y / 0.18) : mid.clone().lerp(top, Math.pow((y - 0.18) / 0.82, 0.6));
        col.push(c.r, c.g, c.b);
      }
      sky.setAttribute("color", new T.Float32BufferAttribute(col, 3));
      const m = new T.Mesh(sky, new T.MeshBasicMaterial({ vertexColors: true, side: T.BackSide, fog: false, depthWrite: false }));
      m.renderOrder = -10; scene.add(m);
      const sp = [];
      for (let k = 0; k < 900; k++) {
        const a = R() * TAU, e = 0.12 + Math.pow(R(), 0.7) * 1.35, r = 180;
        sp.push(Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r);
      }
      const sg = new T.BufferGeometry(); sg.setAttribute("position", new T.Float32BufferAttribute(sp, 3));
      scene.add(new T.Points(sg, new T.PointsMaterial({ color: 0xb8c4ff, size: 1.1, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.75, depthWrite: false })));
    }
    // Floodlight masts at the four corners, just outside the walls: lattice towers with lamp heads.
    {
      const mast = [], lamps = [], dark = [];
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const x = sx * (H + 7), z = sz * (H + 7), tall = 28;
        for (const [ox, oz] of [[-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]]) mast.push(part(C(0.09, 0.12, tall, 6), x + ox, tall / 2, z + oz));
        for (let y = 2; y < tall; y += 2.4) {
          mast.push(part(B(1.5, 0.08, 0.08), x, y, z - 0.7), part(B(1.5, 0.08, 0.08), x, y, z + 0.7), part(B(0.08, 0.08, 1.5), x - 0.7, y, z), part(B(0.08, 0.08, 1.5), x + 0.7, y, z));
          mast.push(part(B(0.06, 2.6, 0.06), x, y + 1.2, z - 0.7, 0, 0, 0.6), part(B(0.06, 2.6, 0.06), x, y + 1.2, z + 0.7, 0, 0, -0.6));
        }
        const yaw = Math.atan2(x, z);        // local -z (the lamp face) points at the arena centre
        const head = new T.Group(); head.position.set(x, tall + 0.8, z); head.rotation.set(0, yaw, 0); head.updateMatrixWorld();
        const place = (g, mx, my, mz, rx = 0) => { g.rotateX(rx); g.translate(mx, my, mz); g.applyMatrix4(head.matrixWorld); return g; };
        dark.push(place(B(4.2, 2.2, 0.5), 0, 0, 0, -0.35));
        for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) lamps.push(place(B(0.8, 0.8, 0.06), -1.5 + c, -0.5 + r * 1.0, -0.3, -0.35));
        mast.push(place(B(4.6, 0.2, 1.4), 0, -1.4, 0.3));
      }
      addMesh(mergeTo(mast), M.frame, { cast: false, receive: false });
      addMesh(mergeTo(dark), M.dark, { cast: false, receive: false });
      addMesh(mergeTo(lamps), glow(0xf4f0ff, 3.2), { cast: false, receive: false });
    }
    // Skyline: two rings of tiered towers with lit windows, rooftop plant, antennas with red beacons,
    // and a few holographic billboards. Far ring is darker and taller for depth.
    const beaconMat = new T.MeshBasicMaterial({ color: new T.Color(0xff2233).multiplyScalar(3) });
    {
      const wc = canvas(128, 256), g = wc.getContext("2d");
      g.fillStyle = "#06050c"; g.fillRect(0, 0, 128, 256);
      for (let y = 6; y < 256; y += 10) {
        const lit = R() < 0.15 ? 1 : 0.28;
        for (let x = 4; x < 128; x += 8) if (R() < lit) {
          g.fillStyle = ["#2fd8ff", "#c060ff", "#ff4d8a", "#ffd27a", "#ffe9c4", "#ffe9c4"][R() * 6 | 0];
          g.globalAlpha = 0.5 + R() * 0.5; g.fillRect(x, y, 5, 5);
        }
      }
      g.globalAlpha = 1;
      const wt = tex(wc, true, aniso);
      const near = new Builder(), far = new Builder(), roof = [], beacons = [];
      const ring = (b, n, r0, r1, h0, h1, tint) => {
        for (let k = 0; k < n; k++) {
          const a = k / n * TAU + (R() - 0.5) * 0.08, r = r0 + R() * (r1 - r0), w = 7 + R() * 8, d = 7 + R() * 8;
          let h = h0 + R() * (h1 - h0);
          const cx = Math.cos(a) * r, cz = Math.sin(a) * r;
          const add = (w2, h2, d2, y0) => {
            const g2 = part(B(w2, h2, d2), cx, y0 + h2 / 2, cz, 0, -a), uv = g2.attributes.uv;
            for (let j = 0; j < uv.count; j++) uv.setXY(j, uv.getX(j) * w2 / 8, uv.getY(j) * h2 / 16 + R());
            b.geo(g2, tint);
          };
          add(w, h, d, -2);
          if (R() < 0.6) { const h2 = h * (0.2 + R() * 0.3); add(w * 0.65, h2, d * 0.65, h - 2); h += h2; }
          roof.push(part(B(w * 0.4, 1.2, d * 0.3), cx, h - 1.4, cz, 0, -a));
          if (R() < 0.55) { const ah = 4 + R() * 8; roof.push(part(C(0.12, 0.2, ah, 5), cx, h - 2 + ah / 2, cz)); beacons.push(part(B(0.6, 0.6, 0.6), cx, h - 2 + ah, cz)); }
        }
      };
      ring(near, 48, 62 + RING, 82 + RING, 14, 34, new T.Color(1, 1, 1));
      ring(far, 56, 105 + RING, 140 + RING, 26, 60, new T.Color(0.45, 0.42, 0.6));
      const winMat = new T.MeshBasicMaterial({ map: wt, color: new T.Color(1.5, 1.5, 1.5), vertexColors: true });
      addMesh(near.build(), winMat, { cast: false, receive: false });
      addMesh(far.build(), winMat, { cast: false, receive: false });
      addMesh(mergeTo(roof), M.dark, { cast: false, receive: false });
      addMesh(mergeTo(beacons), beaconMat, { cast: false, receive: false });
      // Holographic billboards on three near towers.
      const bc = canvas(512, 128), bg = bc.getContext("2d");
      bg.fillStyle = "rgba(0,0,0,0)"; bg.clearRect(0, 0, 512, 128);
      bg.font = '900 92px "Arial Black", Impact, sans-serif'; bg.textAlign = "center"; bg.textBaseline = "middle";
      bg.shadowColor = "#ff4fb0"; bg.shadowBlur = 18; bg.fillStyle = "#ffd0ec"; bg.fillText("FLUX", 256, 68);
      bg.shadowBlur = 0; bg.strokeStyle = "#33ccff"; bg.lineWidth = 6; bg.strokeRect(8, 8, 496, 112);
      const bt = tex(bc, true, aniso); bt.wrapS = bt.wrapT = T.ClampToEdgeWrapping;
      const bm = new T.MeshBasicMaterial({ map: bt, color: new T.Color(2.2, 2.2, 2.2), transparent: true, depthWrite: false, side: T.DoubleSide });
      const boards = [];
      for (const a of [0.6, 2.4, 4.3]) boards.push(part(new T.PlaneGeometry(22, 5.5), Math.cos(a) * (58 + RING), 41, Math.sin(a) * (58 + RING), 0, -a - PI2));
      addMesh(mergeTo(boards), bm, { cast: false, receive: false });
    }

    // ================= Launch pads =================
    // Hex base, glowing core, chevrons pointing along the launch, a hazard rim and a rising ring.
    const padGeo = {
      base: C(1.25, 1.4, 0.18, 6).translate(0, 0.09, 0),
      rim: C(1.12, 1.12, 0.2, 6),
      core: C(0.95, 0.95, 0.04, 24).translate(0, 0.2, 0),
      chev: (() => { const s = new T.Shape(); s.moveTo(-0.32, -0.12); s.lineTo(0, 0.16); s.lineTo(0.32, -0.12); s.lineTo(0.2, -0.12); s.lineTo(0, 0.05); s.lineTo(-0.2, -0.12); s.closePath();
        const list = [0, 0.38].map(dz => { const g = new T.ShapeGeometry(s); g.rotateX(-PI2); g.translate(0, 0.225, -dz); return g; }); return mergeTo(list); })(),
      ring: new T.TorusGeometry(1.0, 0.045, 6, 32).rotateX(PI2),
    };
    const padCore = new T.MeshStandardMaterial({ color: 0x0a2a36, emissive: 0x22ccff, emissiveIntensity: 0.9, metalness: 0.4, roughness: 0.3 });
    const pads = arena.pads.map(p => {
      const g = new T.Group();
      const base = new T.Mesh(padGeo.base, M.frame); base.castShadow = base.receiveShadow = true;
      const rimM = new T.Mesh(padGeo.rim, M.hazard); rimM.position.y = 0.1;
      const core = new T.Mesh(padGeo.core, padCore);
      const chev = new T.Mesh(padGeo.chev, M.neonCyan); chev.rotation.y = Math.atan2(-p.v[0], -p.v[2]);
      const ring = new T.Mesh(padGeo.ring, new T.MeshBasicMaterial({ color: new T.Color(0x66eeff).multiplyScalar(2), transparent: true, depthWrite: false }));
      g.add(base, rimM, core, chev, ring); g.userData.ring = ring;
      g.position.set(p.x, 0, p.z); scene.add(g);
      return g;
    });
    // Light the pads throw on the floor, painted on: a real light each would cost every lit pixel in the arena.
    {
      const c = canvas(128), g = c.getContext("2d"), r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      r.addColorStop(0, "rgba(51,221,255,0.55)"); r.addColorStop(0.4, "rgba(51,221,255,0.22)"); r.addColorStop(1, "rgba(51,221,255,0)");
      g.fillStyle = r; g.fillRect(0, 0, 128, 128);
      const mat = new T.MeshBasicMaterial({ map: new T.CanvasTexture(c), transparent: true, blending: T.AdditiveBlending, depthWrite: false, fog: false });
      addMesh(mergeTo(arena.pads.map(p => part(new T.PlaneGeometry(7, 7), p.x, 0.03, p.z, -PI2))), mat, { cast: false, receive: false });
    }

    // ================= Bots =================
    // Armoured strider with jointed legs (procedural walk), an aiming torso, helmet with visor and
    // antenna, shoulder lamps, backpack and rifle. Faces -z. Geometry is shared by every bot; only
    // the paint and glow colours differ.
    const BOT = (() => {
      const S = s => [s(-1), s(1)];
      // Legs: built around the hip pivot at (0, 0, 0); the leg hangs down -y.
      const legShell = [part(B(0.19, 0.32, 0.22), 0, -0.2, -0.03), part(B(0.17, 0.34, 0.2), 0, -0.62, -0.05), part(B(0.13, 0.12, 0.06), 0, -0.44, -0.15)];
      const legFrame = [part(C(0.075, 0.065, 0.44), 0, -0.22, 0), part(C(0.065, 0.055, 0.46), 0, -0.64, 0.02), part(new T.SphereGeometry(0.085, 10, 8), 0, -0.44, 0),
        part(B(0.19, 0.1, 0.34), 0, -0.87, -0.06), part(B(0.16, 0.05, 0.1), 0, -0.9, -0.24), part(C(0.025, 0.025, 0.3), 0, -0.62, 0.1)];
      // Torso: pivot at the waist (y = 1.0 in bot space); parts placed relative to it.
      const y0 = 1.0, U = (g, x, y, z, rx, ry, rz) => part(g, x, y - y0, z, rx, ry, rz);
      const torsoShell = [
        U(B(0.62, 0.42, 0.36), 0, 1.26, 0),                                            // chest
        U(B(0.5, 0.1, 0.06), 0, 1.4, -0.2, -0.3),                                      // collar plate
        ...S(s => U(B(0.28, 0.14, 0.38), s * 0.44, 1.47, 0, 0, 0, s * -0.32)),          // shoulder pads
        U(new T.SphereGeometry(0.235, 16, 12).scale(1, 0.92, 1.1), 0, 1.71, 0),         // helmet
        U(B(0.08, 0.1, 0.34), 0, 1.92, 0.02),                                          // helmet crest
        ...S(s => U(B(0.05, 0.36, 0.22), s * 0.16, 1.38, 0.36, -0.35)),                // backpack fins
      ];
      const torsoFrame = [
        U(B(0.46, 0.2, 0.3), 0, 0.98, 0), U(C(0.17, 0.19, 0.22), 0, 1.08, 0), U(C(0.09, 0.1, 0.14), 0, 1.53, 0),
        ...S(s => U(new T.SphereGeometry(0.1, 10, 8), s * 0.44, 1.38, 0)),               // shoulder joints
        ...S(s => U(C(0.07, 0.065, 0.3), s * 0.44, 1.22, -0.02, 0.3)),                 // upper arms
        ...S(s => U(B(0.12, 0.12, 0.34), s * (s > 0 ? 0.4 : 0.32), 1.04, -0.2, PI2 * 0.2)), // forearms
        U(B(0.42, 0.44, 0.22), 0, 1.28, 0.28),                                         // backpack
        U(C(0.06, 0.06, 0.34), 0.19, 1.34, 0.42), U(C(0.06, 0.06, 0.34), -0.19, 1.34, 0.42), // backpack tanks
        U(B(0.11, 0.15, 0.62), 0.4, 1.03, -0.42), U(C(0.04, 0.04, 0.3), 0.4, 1.06, -0.86, PI2),  // rifle body, barrel
        U(B(0.05, 0.18, 0.08), 0.4, 0.93, -0.3),                                       // rifle magazine
        U(C(0.012, 0.012, 0.36), -0.12, 2.0, 0.08, -0.25),                             // antenna
        U(B(0.36, 0.1, 0.08), 0, 1.71, -0.2),                                          // visor surround
      ];
      const torsoGlow = [
        U(B(0.3, 0.055, 0.04), 0, 1.71, -0.245),                                       // visor
        U(B(0.36, 0.035, 0.02), 0, 1.3, -0.185), U(B(0.36, 0.025, 0.02), 0, 1.2, -0.185), // chest stripes
        U(B(0.3, 0.03, 0.02), 0, 1.42, 0.395),                                         // backpack light
        U(B(0.02, 0.02, 0.5), 0.462, 1.06, -0.42),                                     // rifle strip
        ...S(s => U(B(0.07, 0.04, 0.04), s * 0.5, 1.53, -0.15)),                        // shoulder lamps
        U(new T.SphereGeometry(0.03, 6, 4), -0.12 - 0.04, 2.17, 0.03),                  // antenna tip
      ];
      return { legShell: mergeTo(legShell), legFrame: mergeTo(legFrame), shell: mergeTo(torsoShell), frame: mergeTo(torsoFrame), glow: mergeTo(torsoGlow) };
    })();
    const SHADOW_MAT = (() => {
      const c = canvas(64), g = c.getContext("2d"), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      r.addColorStop(0, "rgba(0,0,0,0.6)"); r.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = r; g.fillRect(0, 0, 64, 64);
      return new T.MeshBasicMaterial({ map: new T.CanvasTexture(c), transparent: true, depthWrite: false });
    })();
    const SHADOW_GEO = new T.PlaneGeometry(1, 1).rotateX(-PI2);
    const botPaint = {};
    function makeBot(color) {
      const paint = botPaint[color] || (botPaint[color] = new T.MeshStandardMaterial({ color, metalness: 0.45, roughness: 0.36, emissive: color, emissiveIntensity: 0.06, envMapIntensity: 1.1 }));
      const g = new T.Group(), mk = (geo, mat) => { const m = new T.Mesh(geo, mat); m.castShadow = true; return m; };
      const torso = new T.Group(); torso.position.y = 1.0;
      torso.add(mk(BOT.shell, paint), mk(BOT.frame, M.frame), mk(BOT.glow, glow(color, 2.4)));
      const legs = [-1, 1].map(s => { const l = new T.Group(); l.position.set(s * 0.15, 0.92, 0); l.add(mk(BOT.legShell, paint), mk(BOT.legFrame, M.frame)); return l; });
      g.add(torso, ...legs);
      const shadow = new T.Mesh(SHADOW_GEO, SHADOW_MAT); shadow.renderOrder = -1; scene.add(shadow);
      g.userData = { mat: paint, shadow, torso, legs, phase: 0, swing: 0, tuck: 0 };
      g.visible = false; scene.add(g);
      return g;
    }
    // Pose a bot from its fighter state: walk cycle from ground speed, legs tuck in the air,
    // torso pitches with aim, a little bob.
    function poseBot(g, f, dt) {
      const u = g.userData, sp = Math.hypot(f.v[0], f.v[2]);
      const air = f.ground ? 0 : 1;
      u.tuck += (air - u.tuck) * Math.min(1, dt * 10);
      // Walk direction relative to facing, so backpedalling swings the legs the other way.
      const fwd = -(f.v[0] * Math.sin(f.yaw) + f.v[2] * Math.cos(f.yaw)) >= -0.5 ? 1 : -1;
      u.phase += dt * sp * 1.25 * fwd * (1 - u.tuck);
      const amp = Math.min(1, sp / 7) * 0.65 * (1 - u.tuck);
      u.legs[0].rotation.x = Math.sin(u.phase) * amp - u.tuck * 0.55;
      u.legs[1].rotation.x = -Math.sin(u.phase) * amp + u.tuck * 0.25;
      u.torso.rotation.x = f.pitch * 0.6;
      u.torso.rotation.z = Math.sin(u.phase) * amp * 0.05;
      u.torso.position.y = 1.0 + Math.abs(Math.cos(u.phase)) * amp * 0.06;
    }

    // ================= First-person weapons =================
    // Dark gunmetal frame, brushed-steel trim, weapon-coloured emitters, glass optics.
    const GUN = [
      { // Needler: compact twin-needle SMG, coil rings, top rail, side magazine.
        frame: [part(B(0.07, 0.085, 0.36), 0, 0, 0), part(B(0.05, 0.13, 0.07), 0, -0.09, 0.09, -0.25), part(B(0.065, 0.06, 0.16), 0, -0.02, 0.22),
          part(B(0.04, 0.12, 0.05), 0.05, -0.06, -0.02, 0, 0, 0.15), part(B(0.06, 0.02, 0.06), 0, -0.04, -0.14)],
        trim: [part(C(0.014, 0.014, 0.22, 8), -0.018, 0.012, -0.28, PI2), part(C(0.014, 0.014, 0.22, 8), 0.018, 0.012, -0.28, PI2), part(B(0.028, 0.016, 0.24), 0, 0.05, -0.02),
          ...[-0.1, -0.06, -0.02, 0.02, 0.06].map(z => part(B(0.034, 0.008, 0.012), 0, 0.062, z)), part(B(0.075, 0.03, 0.05), 0, 0.03, -0.18)],
        glow: [part(new T.TorusGeometry(0.046, 0.008, 6, 18), 0, 0.005, -0.13), part(new T.TorusGeometry(0.046, 0.008, 6, 18), 0, 0.005, -0.09), part(B(0.072, 0.01, 0.2), 0, 0.034, 0.04),
          part(B(0.004, 0.08, 0.03), 0.072, -0.06, -0.02, 0, 0, 0.15)],
        glass: [part(B(0.03, 0.022, 0.03), 0, 0.072, 0.04)],
      },
      { // Concussor: fat launcher tube, banded rings, top sight, front grip, exhaust vents.
        frame: [part(C(0.075, 0.075, 0.5, 14), 0, 0, -0.06, PI2), part(B(0.1, 0.1, 0.24), 0, -0.04, 0.17), part(B(0.06, 0.14, 0.07), 0, -0.13, 0.12, -0.25),
          part(B(0.05, 0.12, 0.06), 0, -0.1, -0.12, 0.2)],
        trim: [part(C(0.09, 0.077, 0.08, 14), 0, 0, -0.33, PI2), part(B(0.03, 0.03, 0.32), 0, 0.087, -0.02), part(C(0.052, 0.052, 0.02, 14), 0, 0, -0.372, PI2),
          ...[0.08, 0.12, 0.16].map(z => part(B(0.106, 0.014, 0.018), 0, 0.03, z)), part(B(0.03, 0.05, 0.03), 0, 0.12, 0.06)],
        glow: [part(new T.TorusGeometry(0.078, 0.01, 6, 22), 0, 0, -0.2), part(new T.TorusGeometry(0.078, 0.01, 6, 22), 0, 0, -0.06), part(B(0.104, 0.018, 0.1), 0, 0.012, 0.22)],
        glass: [part(C(0.012, 0.012, 0.01, 10), 0, 0.12, 0.04, PI2)],
      },
      { // Lance: long rail rifle, twin prongs with a charge strip, scope with glass lenses, heat sinks.
        frame: [part(B(0.06, 0.09, 0.48), 0, 0, 0.06), part(B(0.05, 0.13, 0.07), 0, -0.1, 0.14, -0.25), part(C(0.024, 0.024, 0.18, 12), 0, 0.078, 0.02, PI2),
          part(B(0.02, 0.04, 0.03), 0, 0.055, 0.06), part(B(0.02, 0.04, 0.03), 0, 0.055, -0.03)],
        trim: [part(B(0.016, 0.03, 0.42), -0.024, 0.01, -0.33), part(B(0.016, 0.03, 0.42), 0.024, 0.01, -0.33), part(C(0.03, 0.03, 0.02, 12), 0, 0.078, -0.07, PI2),
          ...[-0.12, -0.2, -0.28, -0.36, -0.44].map(z => part(B(0.075, 0.012, 0.012), 0, -0.01, z))],
        glow: [part(B(0.01, 0.01, 0.42), 0, 0.012, -0.33), part(B(0.062, 0.014, 0.2), 0, 0.032, 0.13)],
        glass: [part(C(0.021, 0.021, 0.004, 12), 0, 0.078, -0.081, PI2), part(C(0.018, 0.018, 0.004, 12), 0, 0.078, 0.111, PI2)],
      },
      { // Shredder: stubby scattergun, two side-by-side barrels with flared mouths, pump grip, shell carrier.
        frame: [part(B(0.12, 0.1, 0.26), 0, 0, 0.1), part(B(0.06, 0.14, 0.07), 0, -0.1, 0.16, -0.25), part(B(0.13, 0.06, 0.14), 0, -0.05, -0.14)],
        trim: [...[-0.034, 0.034].flatMap(x => [part(C(0.03, 0.03, 0.34, 12), x, 0.018, -0.18, PI2), part(C(0.036, 0.042, 0.05, 12), x, 0.018, -0.36, PI2)]),
          part(B(0.02, 0.02, 0.3), 0, 0.055, -0.14), ...[-0.18, -0.14, -0.1].map(z => part(B(0.136, 0.012, 0.014), 0, -0.05, z))],
        glow: [...[-0.034, 0.034].map(x => part(new T.TorusGeometry(0.034, 0.006, 6, 16), x, 0.018, -0.3)), ...[0.03, 0.08, 0.13, 0.18].map(z => part(B(0.01, 0.05, 0.026), 0.064, 0, z))],
        glass: [part(B(0.03, 0.02, 0.03), 0, 0.07, 0.08)],
      },
      { // Arc: three-pronged emitter around a glowing coil, power cell on top.
        frame: [part(B(0.08, 0.1, 0.3), 0, 0, 0.08), part(B(0.055, 0.13, 0.07), 0, -0.1, 0.14, -0.25), part(C(0.05, 0.06, 0.1, 12), 0, 0, -0.12, PI2)],
        trim: [0, 1, 2].map(k => { const a = PI2 + k * TAU / 3; return part(B(0.014, 0.014, 0.26), Math.cos(a) * 0.05, Math.sin(a) * 0.05, -0.27); })
          .concat(part(B(0.05, 0.02, 0.16), 0, 0.06, 0.08)),
        glow: [part(C(0.016, 0.016, 0.2, 8), 0, 0, -0.24, PI2), ...[-0.18, -0.23, -0.28].map(z => part(new T.TorusGeometry(0.03, 0.005, 6, 16), 0, 0, z)), ...[-0.012, 0.012].map(x => part(B(0.006, 0.006, 0.12), x, 0.073, 0.08))],
        glass: [part(new T.SphereGeometry(0.02, 10, 8), 0, 0, -0.36)],
      },
      { // Bouncer: short wide tube over a fat rotary drum.
        frame: [part(C(0.06, 0.06, 0.34, 14), 0, 0.02, -0.16, PI2), part(B(0.07, 0.08, 0.2), 0, 0, 0.16), part(B(0.055, 0.13, 0.07), 0, -0.1, 0.18, -0.25)],
        trim: [part(C(0.095, 0.095, 0.13, 16), 0, -0.02, 0.03, PI2), part(C(0.07, 0.07, 0.04, 14), 0, 0.02, -0.34, PI2), part(B(0.02, 0.05, 0.02), 0, 0.09, -0.3)],
        glow: [...[0, 1, 2, 3, 4, 5].map(k => part(C(0.009, 0.009, 0.134, 8), Math.cos(k * TAU / 6) * 0.066, -0.02 + Math.sin(k * TAU / 6) * 0.066, 0.03, PI2)), part(new T.TorusGeometry(0.062, 0.007, 6, 20), 0, 0.02, -0.24)],
        glass: [part(B(0.026, 0.026, 0.01), 0, 0.09, 0.1)],
      },
    ];
    const vmBody = new T.MeshStandardMaterial({ color: 0x0a0b10, metalness: 0.6, roughness: 0.45, envMapIntensity: 0.35 });
    const vmTrim = new T.MeshStandardMaterial({ color: 0x23262f, metalness: 0.85, roughness: 0.3, envMapIntensity: 0.5 });
    const viewModels = weapons.map((w, i) => {
      const g = new T.Group(), p = GUN[i];
      g.add(new T.Mesh(mergeTo(p.frame), vmBody), new T.Mesh(mergeTo(p.trim), vmTrim), new T.Mesh(mergeTo(p.glow), glow(w.color, 2.6)), new T.Mesh(mergeTo(p.glass), M.glass));
      g.position.set(0.22, -0.2, -0.45); g.visible = false; camera.add(g);
      return g;
    });

    // ================= Pickups =================
    // Health canister, armour plate, mega core in a cage, ammo crates banded in the weapon colour.
    const PICK_COLOR = { health: 0x44ff77, mega: 0x3399ff, armor: 0xffc23a };
    weapons.forEach((w, i) => { PICK_COLOR["ammo" + i] = w.color; });
    const ARMOR_SHAPE = (() => {
      const s = new T.Shape(); s.moveTo(-0.3, 0.3); s.lineTo(-0.1, 0.34); s.quadraticCurveTo(0, 0.22, 0.1, 0.34); s.lineTo(0.3, 0.3);
      s.lineTo(0.28, -0.05); s.quadraticCurveTo(0.18, -0.3, 0, -0.38); s.quadraticCurveTo(-0.18, -0.3, -0.28, -0.05); s.closePath(); return s;
    })();
    const ITEM = {
      health: { shell: mergeTo([part(C(0.16, 0.16, 0.42, 16), 0, 0, 0)]),
        frame: mergeTo([part(C(0.19, 0.19, 0.07, 16), 0, 0.2, 0), part(C(0.19, 0.19, 0.07, 16), 0, -0.2, 0), part(B(0.06, 0.34, 0.06), 0.17, 0, 0)]),
        glow: mergeTo([part(B(0.2, 0.06, 0.06), 0, 0, -0.16), part(B(0.06, 0.2, 0.06), 0, 0, -0.16), part(B(0.2, 0.06, 0.06), 0, 0, 0.16), part(B(0.06, 0.2, 0.06), 0, 0, 0.16)]) },
      armor: { shell: mergeTo([new T.ExtrudeGeometry(ARMOR_SHAPE, { depth: 0.08, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2 }).translate(0, 0, -0.04)]),
        frame: mergeTo([part(B(0.5, 0.04, 0.05), 0, 0.12, 0.07), part(B(0.36, 0.04, 0.05), 0, -0.08, 0.07)]),
        glow: mergeTo([part(B(0.05, 0.44, 0.02), 0, -0.02, 0.085)]) },
      mega: { shell: mergeTo([new T.IcosahedronGeometry(0.3, 1)]),
        frame: mergeTo([0, 1, 2].map(k => part(new T.TorusGeometry(0.42, 0.025, 6, 32), 0, 0, 0, k === 0 ? PI2 : 0, k === 2 ? PI2 : 0, 0))),
        glow: mergeTo([part(new T.TorusGeometry(0.62, 0.03, 6, 40), 0, 0, 0, 1.2)]) },
      ammo: { shell: mergeTo([part(B(0.4, 0.26, 0.3), 0, 0, 0)]),
        frame: mergeTo([part(B(0.42, 0.05, 0.32), 0, 0.12, 0), part(B(0.42, 0.05, 0.32), 0, -0.12, 0), part(B(0.06, 0.06, 0.06), 0, 0.17, 0)]),
        glow: mergeTo([part(B(0.41, 0.05, 0.31), 0, 0.02, 0), part(B(0.02, 0.1, 0.12), 0.21, -0.03, 0)]) },
    };
    const pickPaint = {};
    const pickups = arena.pickupDefs.map(([kind, x, y, z]) => {
      const color = PICK_COLOR[kind], geo = ITEM[kind.startsWith("ammo") ? "ammo" : kind];
      const shellMat = kind === "mega" ? new T.MeshStandardMaterial({ color: 0x2a6cff, emissive: 0x3399ff, emissiveIntensity: 1.6, metalness: 0.2, roughness: 0.15, flatShading: true })
        : kind.startsWith("ammo") ? M.frame
        : pickPaint[kind] || (pickPaint[kind] = kind === "health"
          ? new T.MeshStandardMaterial({ color: 0xe8edf2, metalness: 0.1, roughness: 0.25, envMapIntensity: 1.2 })
          : new T.MeshStandardMaterial({ color, metalness: 0.95, roughness: 0.22, envMapIntensity: 1.4, emissive: color, emissiveIntensity: 0.08 }));
      const g = new T.Group();
      g.add(new T.Mesh(geo.shell, shellMat), new T.Mesh(geo.frame, M.steel), new T.Mesh(geo.glow, glow(color, 2.6)));
      g.children.forEach(m => { m.castShadow = true; });
      g.position.set(x, y + 0.6, z); scene.add(g);
      return g;
    });
    // Pedestals: dark hex base, steel collar, a ring in the item's colour, contact shadow.
    {
      const bases = [], collars = [], rings = {};
      for (const [kind, x, y, z] of arena.pickupDefs) {
        bases.push(part(C(0.55, 0.65, 0.14, 6), x, y + 0.07, z));
        collars.push(part(C(0.46, 0.5, 0.05, 6), x, y + 0.165, z));
        const c = PICK_COLOR[kind]; (rings[c] = rings[c] || []).push(part(new T.TorusGeometry(0.4, 0.025, 6, 28), x, y + 0.2, z, PI2));
        const sh = new T.Mesh(SHADOW_GEO, SHADOW_MAT); sh.position.set(x, y + 0.015, z); sh.scale.setScalar(1.8); scene.add(sh);
      }
      addMesh(mergeTo(bases), M.frame); addMesh(mergeTo(collars), M.steel);
      for (const c in rings) addMesh(mergeTo(rings[c]), glow(+c, 2.6), { cast: false, receive: false });
    }

    // Per-frame: blink the skyline beacons, pulse the pad cores and rings.
    const beaconBase = beaconMat.color.clone();
    function update(t) {
      beaconMat.color.copy(beaconBase).multiplyScalar(0.25 + 0.75 * (Math.sin(t * 2.2) > 0.6 ? 1 : 0.15));
      padCore.emissiveIntensity = 0.75 + 0.35 * Math.sin(t * 4);
      for (const g of pads) { const r = g.userData.ring, ph = (t * 1.2) % 1; r.position.y = 0.25 + ph * 1.6; r.material.opacity = 1 - ph; r.scale.setScalar(1 - ph * 0.25); }
    }
    // Call once per frame. The shadow map is redrawn every second frame, and only once in it (vfx.js draws the scene twice).
    let shadowFrame = 0;
    function markShadows() { if (shadowFrame++ % 2 === 0) renderer.shadowMap.needsUpdate = true; }

    return { pads, pickups, viewModels, makeBot, poseBot, update, markShadows, materials: M };
  }

  root.FluxArt = { build };
})(typeof window !== "undefined" ? window : globalThis);

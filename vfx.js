// Flux Arena VFX layer: HDR bloom + depth-softened post pipeline and pooled 3D effects.
// No build step; uses the bundled global THREE (r149). Deterministic seeded RNG, no per-frame allocations.
"use strict";
(function (root) {
  const T = root.THREE;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (a, b, x) => { let t = (x - a) / ((b - a) || 1e-6); t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
  const TAU = Math.PI * 2;

  function makeRng(seed) {
    let s = (seed >>> 0) || 1;
    return () => {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ================= Shared procedural textures (baked once) =================
  function hash2(ix, iy, seed) {
    let n = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  }
  function pNoise(x, y, px, py, seed) {
    const fx = Math.floor(x), fy = Math.floor(y), tx = x - fx, ty = y - fy;
    const ux = tx * tx * (3 - 2 * tx), uy = ty * ty * (3 - 2 * ty);
    const x0 = ((fx % px) + px) % px, x1 = (x0 + 1) % px;
    const y0 = ((fy % py) + py) % py, y1 = (y0 + 1) % py;
    const a = hash2(x0, y0, seed), b = hash2(x1, y0, seed), c = hash2(x0, y1, seed), d = hash2(x1, y1, seed);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }
  function pFbm(u, v, px, py, oct, seed) {
    let sum = 0, amp = 0.5, norm = 0;
    for (let o = 0; o < oct; o++) {
      sum += amp * pNoise(u * px, v * py, px, py, seed + o * 31);
      norm += amp; amp *= 0.5; px *= 2; py *= 2;
    }
    return sum / norm;
  }
  function pVoronoi(u, v, px, py, seed) {
    const x = u * px, y = v * py, ix = Math.floor(x), iy = Math.floor(y);
    let d1 = 9, d2 = 9;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const cx = ix + ox, cy = iy + oy;
      const wx = ((cx % px) + px) % px, wy = ((cy % py) + py) % py;
      const h = hash2(wx, wy, seed), h2 = hash2(wx, wy, seed + 7);
      const dx = cx + h - x, dy = cy + h2 - y, d = dx * dx + dy * dy;
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
    return Math.sqrt(d2) - Math.sqrt(d1);
  }
  function dataTex(data, w, h, repeat) {
    const t = new T.DataTexture(data, w, h, T.RGBAFormat, T.UnsignedByteType);
    t.wrapS = t.wrapT = repeat ? T.RepeatWrapping : T.ClampToEdgeWrapping;
    t.minFilter = t.magFilter = T.LinearFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  }
  function bakeNoise(size) {
    const d = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size, i = (y * size + x) * 4;
      const r = pFbm(u, v, 4, 4, 3, 11);
      const g = pFbm(u, v, 2, 20, 2, 47);
      const b = pFbm(u, v, 8, 32, 2, 83);
      const a = clamp(pVoronoi(u, v, 8, 8, 131) * 1.8, 0, 1);
      d[i] = r * 255; d[i + 1] = g * 255; d[i + 2] = b * 255; d[i + 3] = a * 255;
    }
    return dataTex(d, size, size, true);
  }
  function bakeFlow(size) {
    const d = new Uint8Array(size * size * 4), psi = new Float32Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) psi[y * size + x] = pFbm(x / size, y / size, 4, 4, 2, 211);
    const at = (x, y) => psi[((y + size) % size) * size + ((x + size) % size)];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const dpx = at(x + 1, y) - at(x - 1, y), dpy = at(x, y + 1) - at(x, y - 1);
      const vx = clamp(dpy * 6, -1, 1), vy = clamp(-dpx * 6, -1, 1);
      d[i] = (vx * 0.5 + 0.5) * 255; d[i + 1] = (vy * 0.5 + 0.5) * 255;
      d[i + 2] = clamp(Math.hypot(vx, vy), 0, 1) * 255; d[i + 3] = pFbm(x / size, y / size, 8, 8, 2, 307) * 255;
    }
    return dataTex(d, size, size, true);
  }
  function bakeSmoke(size) {
    const d = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size, px = u * 2 - 1, py = v * 2 - 1, i = (y * size + x) * 4;
      const billow = pFbm(u, v, 4, 4, 3, 19), fine = pFbm(u, v, 10, 10, 2, 53);
      let r = Math.hypot(px, py) * 0.92 + (billow - 0.5) * 0.62 + (fine - 0.5) * 0.22;
      const a = clamp(1 - smoothstep(0.28, 0.94, r), 0, 1);
      const lit = clamp(0.42 + 0.42 * (0.5 - py * 0.5) + (billow - 0.5) * 0.5, 0, 1);
      d[i] = lit * 255; d[i + 1] = billow * 255; d[i + 2] = fine * 255; d[i + 3] = a * 255;
    }
    return dataTex(d, size, size, false);
  }
  function bakeGlint(size) {
    const d = new Uint8Array(size * size * 4), c = (size - 1) / 2;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const px = (x - c) / c, py = (y - c) / c, i = (y * size + x) * 4;
      const r = Math.hypot(px, py);
      const core = Math.exp(-(r * 4.6) * (r * 4.6));
      const ax = Math.abs(px), ay = Math.abs(py);
      const hNeedle = Math.exp(-Math.pow(ax * 5.5, 1.5)) * Math.exp(-Math.pow(ay * 22, 2));
      const vNeedle = Math.exp(-Math.pow(ay * 5.5, 1.5)) * Math.exp(-Math.pow(ax * 22, 2));
      const dNeedle = (Math.exp(-Math.pow((px + py) * 6.5, 2)) + Math.exp(-Math.pow((px - py) * 6.5, 2))) * Math.exp(-r * 7) * 0.35;
      const k = clamp(core * 1.5 + hNeedle * 0.85 + vNeedle * 0.85 + dNeedle, 0, 1.6);
      d[i] = d[i + 1] = d[i + 2] = Math.min(255, k * 255); d[i + 3] = Math.min(255, k * 255);
    }
    return dataTex(d, size, size, false);
  }

  // ================= Shared GLSL chunks (NaN-safe) =================
  const DEPTH_GLSL = `
    uniform sampler2D tDepth;
    uniform vec2 uResolution;
    uniform float uCameraNear;
    uniform float uCameraFar;
    uniform float uHasDepth;
    float linearizeSceneDepth(float z) {
      float ndc = z * 2.0 - 1.0;
      return (2.0 * uCameraNear * uCameraFar) / max(0.0001, uCameraFar + uCameraNear - ndc * (uCameraFar - uCameraNear));
    }
    float getSceneDepthDiff() {
      if (uHasDepth < 0.5) return 99.0;
      vec2 suv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
      float sceneZ = linearizeSceneDepth(texture2D(tDepth, suv).r);
      float fragZ = linearizeSceneDepth(gl_FragCoord.z);
      return max(0.0, sceneZ - fragZ);
    }
  `;

  function createVFX(opts) {
    const renderer = opts.renderer, scene = opts.scene, camera = opts.camera;
    const gravity = opts.gravity != null ? opts.gravity : 24;
    const groundRay = opts.ray || null;
    const rand = makeRng(opts.seed || 1337);

    const root = new T.Group(); root.name = "vfxRoot"; scene.add(root);
    const noiseTex = bakeNoise(256), flowTex = bakeFlow(128), smokeTex = bakeSmoke(128), glintTex = bakeGlint(64);

    // ================= HDR post pipeline =================
    const gl2 = !!renderer.capabilities.isWebGL2;
    const hdrOk = gl2 && (renderer.extensions.has("EXT_color_buffer_float") || renderer.extensions.has("EXT_color_buffer_half_float"));
    let postOn = hdrOk;
    let depthOn = hdrOk;
    const bufSize = new T.Vector2();
    renderer.getDrawingBufferSize(bufSize);
    const rtOpts = { minFilter: T.LinearFilter, magFilter: T.LinearFilter, format: T.RGBAFormat, stencilBuffer: false };
    const sceneRT = new T.WebGLRenderTarget(bufSize.x, bufSize.y, Object.assign({}, rtOpts, { type: hdrOk ? T.HalfFloatType : T.UnsignedByteType, depthBuffer: true }));
    const depthTarget = new T.WebGLRenderTarget(bufSize.x, bufSize.y, { minFilter: T.NearestFilter, magFilter: T.NearestFilter, format: T.RGBAFormat, depthBuffer: true, stencilBuffer: false });
    let depthTex = null;
    try {
      depthTex = new T.DepthTexture(bufSize.x, bufSize.y, T.UnsignedIntType);
      depthTex.format = T.DepthFormat; depthTex.minFilter = depthTex.magFilter = T.NearestFilter;
      depthTarget.depthTexture = depthTex;
    } catch (e) { depthOn = false; }
    const halfW = Math.max(1, Math.floor(bufSize.x / 2)), halfH = Math.max(1, Math.floor(bufSize.y / 2));
    const qW = Math.max(1, Math.floor(bufSize.x / 4)), qH = Math.max(1, Math.floor(bufSize.y / 4));
    const mkBloomRT = (w, h) => new T.WebGLRenderTarget(w, h, Object.assign({}, rtOpts, { type: hdrOk ? T.HalfFloatType : T.UnsignedByteType, depthBuffer: false }));
    const bloomA = mkBloomRT(halfW, halfH), bloomB = mkBloomRT(halfW, halfH), bloomC = mkBloomRT(qW, qH), bloomD = mkBloomRT(qW, qH);

    const depthShared = {
      tDepth: { value: depthTex },
      uResolution: { value: bufSize.clone() },
      uCameraNear: { value: camera.near },
      uCameraFar: { value: camera.far },
      uHasDepth: { value: depthOn ? 1 : 0 },
    };
    function depthUniforms(extra) {
      return Object.assign({
        tDepth: depthShared.tDepth, uResolution: depthShared.uResolution, uCameraNear: depthShared.uCameraNear,
        uCameraFar: depthShared.uCameraFar, uHasDepth: depthShared.uHasDepth,
      }, extra);
    }

    const fsCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const fsScene = new T.Scene(), fsQuad = new T.Mesh(new T.PlaneGeometry(2, 2), null);
    fsQuad.frustumCulled = false; fsScene.add(fsQuad);
    const fsVert = "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";
    const brightMat = new T.ShaderMaterial({
      uniforms: { tScene: { value: sceneRT.texture }, uTexel: { value: new T.Vector2(1 / bufSize.x, 1 / bufSize.y) }, uThreshold: { value: 1.2 } },
      vertexShader: fsVert, depthTest: false, depthWrite: false,
      fragmentShader: `
        uniform sampler2D tScene; uniform vec2 uTexel; uniform float uThreshold; varying vec2 vUv;
        void main(){
          vec3 c = texture2D(tScene, vUv + uTexel * vec2(-0.5, -0.5)).rgb + texture2D(tScene, vUv + uTexel * vec2(0.5, -0.5)).rgb
                 + texture2D(tScene, vUv + uTexel * vec2(-0.5, 0.5)).rgb + texture2D(tScene, vUv + uTexel * vec2(0.5, 0.5)).rgb;
          c = max(c * 0.25, vec3(0.0));
          c = min(c, vec3(24.0));
          float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
          float k = max(0.0, l - uThreshold) / max(l, 0.0001);
          gl_FragColor = vec4(c * k, 1.0);
        }`,
    });
    const blurMat = new T.ShaderMaterial({
      uniforms: { tInput: { value: null }, uDir: { value: new T.Vector2() } },
      vertexShader: fsVert, depthTest: false, depthWrite: false,
      fragmentShader: `
        uniform sampler2D tInput; uniform vec2 uDir; varying vec2 vUv;
        void main(){
          vec3 s = texture2D(tInput, vUv).rgb * 0.227027;
          s += (texture2D(tInput, vUv + uDir * 1.3846).rgb + texture2D(tInput, vUv - uDir * 1.3846).rgb) * 0.3162162;
          s += (texture2D(tInput, vUv + uDir * 3.2307).rgb + texture2D(tInput, vUv - uDir * 3.2307).rgb) * 0.0702702;
          gl_FragColor = vec4(min(max(s, vec3(0.0)), vec3(32.0)), 1.0);
        }`,
    });
    const compMat = new T.ShaderMaterial({
      uniforms: {
        tScene: { value: sceneRT.texture }, tBloomA: { value: bloomA.texture }, tBloomB: { value: bloomC.texture },
        uBloom: { value: 0.9 }, uExposure: { value: 1.1 }, uTime: { value: 0 }, uAspect: { value: 1 },
        uShockC: { value: new T.Vector2(0.5, 0.5) }, uShockP: { value: 0 }, uShockS: { value: 0 },
        uImpact: { value: 0 }, uImpactMode: { value: 0 }, uImpactColor: { value: new T.Color(1, 1, 1) },
        uWash: { value: new T.Vector4(1, 1, 1, 0) },
      },
      vertexShader: fsVert, depthTest: false, depthWrite: false,
      fragmentShader: `
        uniform sampler2D tScene; uniform sampler2D tBloomA; uniform sampler2D tBloomB;
        uniform float uBloom; uniform float uExposure; uniform float uTime; uniform float uAspect;
        uniform vec2 uShockC; uniform float uShockP; uniform float uShockS;
        uniform float uImpact; uniform float uImpactMode; uniform vec3 uImpactColor; uniform vec4 uWash;
        varying vec2 vUv;
        void main(){
          vec2 duv = vUv;
          float ring = 0.0;
          if (uShockS > 0.001) {
            vec2 d = (vUv - uShockC) * vec2(uAspect, 1.0);
            float r = length(d) + 0.0001;
            float waveR = uShockP * 1.25;
            float x = (r - waveR) / 0.095;
            ring = exp(-x * x) * uShockS * (1.0 - smoothstep(0.82, 1.0, uShockP));
            duv = vUv - (d / r) * ring * 0.055 / vec2(uAspect, 1.0);
          }
          float fringe = ring * 0.008;
          vec3 col;
          col.r = texture2D(tScene, duv + (duv - uShockC) * fringe).r;
          col.g = texture2D(tScene, duv).g;
          col.b = texture2D(tScene, duv - (duv - uShockC) * fringe).b;
          col = max(col, vec3(0.0));
          vec3 bl = max(texture2D(tBloomA, duv).rgb, vec3(0.0)) * 0.46 + max(texture2D(tBloomB, duv).rgb, vec3(0.0)) * 0.58;
          col += bl * uBloom;
          if (uImpact > 0.001) {
            float l = dot(col, vec3(0.299, 0.587, 0.114));
            vec2 dp = (vUv - 0.5) * vec2(uAspect, 1.0);
            float ang = atan(dp.y, dp.x + 0.0001);
            float rays = 0.5 + 0.5 * sin(ang * (18.0 + uImpactMode * 4.0) + uTime * 31.0);
            vec3 imp = mix(vec3(1.0) - col, uImpactColor * (0.55 + l), 0.55) + uImpactColor * rays * 0.3;
            col = mix(col, max(imp, vec3(0.0)), clamp(uImpact, 0.0, 0.62));
          }
          col += uWash.rgb * uWash.a;
          col = max(col, vec3(0.0)) * uExposure;
          col = (col * (2.51 * col + 0.03)) / max(col * (2.43 * col + 0.59) + 0.14, vec3(0.0001));
          col = pow(max(col, vec3(0.00001)), vec3(0.454545));
          vec2 vc = (vUv - 0.5) * vec2(uAspect, 1.0);
          float vg = 1.0 - 0.16 * smoothstep(0.5, 1.05, length(vc));
          gl_FragColor = vec4(clamp(col * vg, 0.0, 1.0), 1.0);
        }`,
    });
    function blit(mat, target) {
      fsQuad.material = mat;
      renderer.setRenderTarget(target || null);
      renderer.render(fsScene, fsCam);
    }

    // Optical post state
    const post = {
      shockP: 1, shockS: 0, shockCount: 0, shockC: new T.Vector2(0.5, 0.5),
      impact: 0, impactDecay: 6, impactMode: 0, impactColor: new T.Color(1, 1, 1),
      wash: new T.Vector4(1, 1, 1, 0), washDecay: 6, bloomPulse: 0, trauma: 0,
      renderTime: 0, playing: true, reducedMotion: false,
    };
    const projV = new T.Vector3();
    const impactColor = new T.Color();
    function triggerShock(worldPos, strength) {
      if (!postOn) return;
      projV.set(worldPos[0], worldPos[1], worldPos[2]).project(camera);
      if (projV.z > 1 || projV.z < -1) return;
      post.shockC.set(clamp(projV.x * 0.5 + 0.5, 0, 1), clamp(projV.y * 0.5 + 0.5, 0, 1));
      post.shockP = 0; post.shockS = Math.max(post.shockS, strength); post.shockCount++;
    }
    function triggerImpact(hexColor, mode, strength, decay) {
      if (!postOn || post.reducedMotion) return;
      impactColor.setHex(hexColor || 0xffffff);
      post.impactColor.copy(impactColor);
      post.impactMode = mode || 0;
      post.impact = Math.max(post.impact, strength != null ? strength : 1);
      post.impactDecay = decay || 5.5;
    }
    function triggerWash(hexColor, strength, decay) {
      impactColor.setHex(hexColor || 0xffffff);
      post.wash.set(impactColor.r, impactColor.g, impactColor.b, strength);
      post.washDecay = decay || 6;
    }
    function addTrauma(v) { post.trauma = Math.min(1, post.trauma + v); }

    // ================= Resize / render =================
    const depthOnlyMat = new T.MeshBasicMaterial({ colorWrite: false });
    function resize() {
      renderer.getDrawingBufferSize(bufSize);
      const w = Math.max(1, bufSize.x), h = Math.max(1, bufSize.y);
      sceneRT.setSize(w, h);
      depthTarget.setSize(w, h);
      bloomA.setSize(Math.max(1, Math.floor(w / 2)), Math.max(1, Math.floor(h / 2)));
      bloomB.setSize(Math.max(1, Math.floor(w / 2)), Math.max(1, Math.floor(h / 2)));
      bloomC.setSize(Math.max(1, Math.floor(w / 4)), Math.max(1, Math.floor(h / 4)));
      bloomD.setSize(Math.max(1, Math.floor(w / 4)), Math.max(1, Math.floor(h / 4)));
      depthShared.uResolution.value.set(w, h);
      brightMat.uniforms.uTexel.value.set(1 / w, 1 / h);
      compMat.uniforms.uAspect.value = w / Math.max(1, h);
      compMat.uniforms.uTime.value = post.renderTime;
    }
    function render() {
      if (!postOn) { renderer.setRenderTarget(null); renderer.render(scene, camera); return; }
      if (depthOn) {
        // Depth only: soft particles read this pass's depth texture, never its colour,
        // so skip full shading with a material that writes no colour.
        root.visible = false;
        const prevOverride = scene.overrideMaterial; scene.overrideMaterial = depthOnlyMat;
        renderer.setRenderTarget(depthTarget);
        renderer.clear();
        renderer.render(scene, camera);
        scene.overrideMaterial = prevOverride;
        root.visible = true;
      }
      renderer.setRenderTarget(sceneRT);
      renderer.clear();
      renderer.render(scene, camera);
      // bright pass -> half res
      blit(brightMat, bloomA);
      const texelA = { x: 1 / bloomA.width, y: 1 / bloomA.height };
      blurMat.uniforms.tInput.value = bloomA.texture; blurMat.uniforms.uDir.value.set(texelA.x, 0);
      blit(blurMat, bloomB);
      blurMat.uniforms.tInput.value = bloomB.texture; blurMat.uniforms.uDir.value.set(0, texelA.y);
      blit(blurMat, bloomA);
      const texelC = { x: 1 / bloomC.width, y: 1 / bloomC.height };
      blurMat.uniforms.tInput.value = bloomA.texture; blurMat.uniforms.uDir.value.set(texelC.x, 0);
      blit(blurMat, bloomD);
      blurMat.uniforms.tInput.value = bloomD.texture; blurMat.uniforms.uDir.value.set(0, texelC.y);
      blit(blurMat, bloomC);
      // composite to screen
      const u = compMat.uniforms;
      u.uShockP.value = post.shockP; u.uShockS.value = post.shockS;
      u.uShockC.value.copy(post.shockC);
      u.uImpact.value = post.reducedMotion ? 0 : post.impact;
      u.uImpactMode.value = post.impactMode; u.uImpactColor.value.copy(post.impactColor);
      u.uWash.value.copy(post.wash); u.uTime.value = post.renderTime;
      u.uBloom.value = 1.0 + post.bloomPulse * 1.4;
      blit(compMat, null);
    }
    // Draw one frame with every pooled effect showing, so their shaders compile at load instead of
    // stalling play when each effect first appears. Call before the first real frame, which draws over it.
    function warmUp() {
      const hidden = [];
      root.traverse(o => { if (!o.visible) { hidden.push(o); o.visible = true; } });
      render();
      for (const o of hidden) o.visible = false;
    }
    // ================= Shared geometry =================
    function polarRingGeo() {
      const A = 56, R = 6, pos = [], uv = [], nor = [], idx = [];
      for (let j = 0; j <= R; j++) for (let i = 0; i <= A; i++) {
        const a = i / A, r = j / R, ang = a * TAU;
        pos.push(Math.cos(ang) * r, 0, Math.sin(ang) * r);
        nor.push(0, 1, 0); uv.push(a, r);
      }
      for (let j = 0; j < R; j++) for (let i = 0; i < A; i++) {
        const k = j * (A + 1) + i, k2 = k + A + 1;
        idx.push(k, k2, k + 1, k + 1, k2, k2 + 1);
      }
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
      g.setAttribute("normal", new T.Float32BufferAttribute(nor, 3));
      g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
      g.setIndex(idx); g.computeBoundingSphere();
      return g;
    }
    function helixGeo(turns) {
      const strips = 3, SEG = 44, pos = [], uv = [], idx = [];
      let vbase = 0;
      for (let s = 0; s < strips; s++) {
        const ph = s / strips * TAU;
        for (let i = 0; i <= SEG; i++) {
          const u = i / SEG, ang = ph + u * turns * TAU, rad = 1.18 + 0.12 * Math.sin(u * 12 + s * 2);
          const cx = Math.cos(ang) * rad, cz = Math.sin(ang) * rad;
          const tx = -Math.sin(ang) * rad, tz = Math.cos(ang) * rad, w = 0.2;
          pos.push(cx - tx * w, u, cz - tz * w, cx + tx * w, u, cz + tz * w);
          uv.push(u, 0, u, 1);
          if (i < SEG) { const a = vbase + i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
        }
        vbase += (SEG + 1) * 2;
      }
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
      g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
      g.setIndex(idx); g.computeBoundingSphere();
      return g;
    }
    const sphereGeo = new T.SphereGeometry(1, 18, 12);
    const ringGeo = polarRingGeo();
    const domeGeo = new T.SphereGeometry(1, 28, 10, 0, TAU, 0, Math.PI / 2);
    const beamGeo = new T.CylinderGeometry(0.62, 1, 1, 12, 8, true).translate(0, 0.5, 0);
    const helixGeoBig = helixGeo(1.75);
    const UP = new T.Vector3(0, 1, 0), ZAXIS = new T.Vector3(0, 0, 1);
    const tmpA = new T.Vector3(), tmpB = new T.Vector3(), tmpC = new T.Vector3(), tmpDir = new T.Vector3();
    const tmpQ = new T.Quaternion(), tmpQ2 = new T.Quaternion(), tmpM = new T.Matrix4(), tmpS = new T.Vector3();
    const tmpCol = new T.Color();
    const camQuat = new T.Quaternion();

    // Palettes derived from each weapon / fighter colour (4-stop ramp).
    function palette(hex) {
      tmpCol.setHex(hex);
      const r = tmpCol.r, g = tmpCol.g, b = tmpCol.b;
      return {
        outer: new T.Color(r * 0.32, g * 0.32, b * 0.32),
        mid: new T.Color(r, g, b),
        hot: new T.Color(lerp(r, 1, 0.42), lerp(g, 1, 0.42), lerp(b, 1, 0.42)),
      };
    }
    const PALETTE = opts.weapons.map(w => palette(w.color));
    const PAL_FIRE = palette(0xff8a30), PAL_WHITE = palette(0xffffff), PAL_PAD = palette(0x66eeff);
    function setPalette(u, pal) {
      u.uColorOuter.value.copy(pal.outer); u.uColorMid.value.copy(pal.mid); u.uColorHot.value.copy(pal.hot);
    }

    // ================= Effect materials =================
    const VERT_STD = "varying vec2 vUv; varying float vNdotV; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vec3 n = normalize(normalMatrix * normal); vec3 vd = normalize(-mv.xyz + vec3(0.00001)); vNdotV = clamp(abs(dot(n, vd)), 0.0, 1.0); gl_Position = projectionMatrix * mv; }";
    function beamMat() {
      return new T.ShaderMaterial({
        transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, fog: false,
        uniforms: depthUniforms({
          uNoise: { value: noiseTex }, uTime: { value: 0 }, uOpacity: { value: 1 }, uDissolve: { value: 0 }, uHdr: { value: 2.2 },
          uColorOuter: { value: new T.Color() }, uColorMid: { value: new T.Color() }, uColorHot: { value: new T.Color() },
        }),
        vertexShader: VERT_STD,
        fragmentShader: DEPTH_GLSL + `
          uniform sampler2D uNoise; uniform float uTime; uniform float uOpacity; uniform float uDissolve; uniform float uHdr;
          uniform vec3 uColorOuter; uniform vec3 uColorMid; uniform vec3 uColorHot;
          varying vec2 vUv; varying float vNdotV;
          void main(){
            if (uOpacity <= 0.001) discard;
            float along = clamp(vUv.y, 0.0, 1.0);
            float ends = smoothstep(0.0, 0.05, along) * (1.0 - smoothstep(0.88, 1.0, along));
            vec4 n1 = texture2D(uNoise, vec2(vUv.x * 2.0 + uTime * 0.37, along * 3.0 - uTime * 2.4));
            vec4 n2 = texture2D(uNoise, vec2(vUv.x * 3.0 - uTime * 0.3, along * 1.7 - uTime * 3.6));
            float core = pow(max(0.0001, vNdotV), 1.35);
            float energy = clamp(core * (0.66 + n1.g * 0.6 + n2.b * 0.25) * ends, 0.0, 1.0);
            float mask = smoothstep(uDissolve, uDissolve + 0.24, energy);
            float edge = smoothstep(uDissolve, uDissolve + 0.05, energy) * (1.0 - smoothstep(uDissolve + 0.05, uDissolve + 0.26, energy));
            vec3 col = mix(uColorOuter, uColorMid, smoothstep(0.1, 0.5, energy));
            col = mix(col, uColorHot * uHdr, smoothstep(0.5, 0.92, energy));
            col += uColorHot * edge * uHdr * 0.65;
            float soft = smoothstep(0.0, 0.45, getSceneDepthDiff());
            float alpha = clamp(mask * uOpacity * (0.3 + 0.7 * soft), 0.0, 1.0);
            if (alpha < 0.01) discard;
            gl_FragColor = vec4(col, alpha);
          }`,
      });
    }
    function helixMat() {
      return new T.ShaderMaterial({
        transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, fog: false,
        uniforms: depthUniforms({
          uTime: { value: 0 }, uOpacity: { value: 1 }, uDissolve: { value: 0 }, uHdr: { value: 2.0 },
          uColorOuter: { value: new T.Color() }, uColorMid: { value: new T.Color() }, uColorHot: { value: new T.Color() },
        }),
        vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader: DEPTH_GLSL + `
          uniform float uTime; uniform float uOpacity; uniform float uDissolve; uniform float uHdr;
          uniform vec3 uColorOuter; uniform vec3 uColorMid; uniform vec3 uColorHot;
          varying vec2 vUv;
          void main(){
            if (uOpacity <= 0.001) discard;
            float along = clamp(vUv.x, 0.0, 1.0);
            float band = 1.0 - abs(clamp(vUv.y, 0.0, 1.0) * 2.0 - 1.0);
            float pulse = 0.55 + 0.45 * sin(along * 26.0 - uTime * 24.0);
            float ends = smoothstep(0.0, 0.04, along) * (1.0 - smoothstep(0.86, 1.0, along));
            float energy = pow(max(0.0001, band), 1.6) * pulse * ends;
            float mask = smoothstep(uDissolve, uDissolve + 0.22, energy);
            vec3 col = mix(uColorOuter, uColorMid, smoothstep(0.05, 0.45, energy));
            col = mix(col, uColorHot * uHdr, smoothstep(0.45, 0.9, energy));
            float soft = smoothstep(0.0, 0.35, getSceneDepthDiff());
            float alpha = clamp(mask * uOpacity * (0.35 + 0.65 * soft), 0.0, 1.0);
            if (alpha < 0.01) discard;
            gl_FragColor = vec4(col, alpha);
          }`,
      });
    }
    function orbMat() {
      return new T.ShaderMaterial({
        transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.FrontSide, fog: false,
        uniforms: depthUniforms({
          uNoise: { value: noiseTex }, uTime: { value: 0 }, uOpacity: { value: 1 }, uDissolve: { value: 0 }, uHdr: { value: 2.6 },
          uColorOuter: { value: new T.Color() }, uColorMid: { value: new T.Color() }, uColorHot: { value: new T.Color() },
        }),
        vertexShader: "varying vec2 vUv; varying float vNdotV; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vec3 n = normalize(normalMatrix * normal); vec3 vd = normalize(-mv.xyz + vec3(0.00001)); vNdotV = clamp(abs(dot(n, vd)), 0.0, 1.0); gl_Position = projectionMatrix * mv; }",
        fragmentShader: DEPTH_GLSL + `
          uniform sampler2D uNoise; uniform float uTime; uniform float uOpacity; uniform float uDissolve; uniform float uHdr;
          uniform vec3 uColorOuter; uniform vec3 uColorMid; uniform vec3 uColorHot;
          varying vec2 vUv; varying float vNdotV;
          void main(){
            if (uOpacity <= 0.001) discard;
            vec4 n1 = texture2D(uNoise, vUv * 1.6 + vec2(uTime * 0.31, -uTime * 0.47));
            vec4 n2 = texture2D(uNoise, vUv * 2.4 + vec2(-uTime * 0.23, uTime * 0.39));
            float fres = pow(max(0.0001, 1.0 - vNdotV), 1.8);
            float energy = clamp(bodyEnergy(vNdotV, n1, n2), 0.0, 1.0);
            float mask = smoothstep(uDissolve, uDissolve + 0.28, energy);
            float edge = smoothstep(uDissolve, uDissolve + 0.06, energy) * (1.0 - smoothstep(uDissolve + 0.06, uDissolve + 0.3, energy));
            vec3 col = mix(uColorOuter, uColorMid, smoothstep(0.1, 0.5, energy));
            col = mix(col, uColorHot * uHdr, smoothstep(0.5, 0.9, energy));
            col += uColorHot * edge * uHdr * 0.8;
            float soft = smoothstep(0.0, 0.4, getSceneDepthDiff());
            float alpha = clamp(mask * uOpacity * (0.25 + 0.75 * soft), 0.0, 1.0);
            if (alpha < 0.01) discard;
            gl_FragColor = vec4(col, alpha);
          }`.replace("bodyEnergy(vNdotV, n1, n2)", "(0.34 + (1.0 - fres * 0.55) * (n1.r * 0.5 + n2.g * 0.5) + fres * 0.35)"),
      });
    }
    function ringMat() {
      return new T.ShaderMaterial({
        transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, fog: false,
        uniforms: depthUniforms({
          uNoise: { value: noiseTex }, uTime: { value: 0 }, uOpacity: { value: 1 }, uDissolve: { value: 0 }, uHdr: { value: 2.2 },
          uTwist: { value: 1.4 }, uInner: { value: 0.6 }, uOuter: { value: 0.97 },
          uColorOuter: { value: new T.Color() }, uColorMid: { value: new T.Color() }, uColorHot: { value: new T.Color() },
        }),
        vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader: DEPTH_GLSL + `
          uniform sampler2D uNoise; uniform float uTime; uniform float uOpacity; uniform float uDissolve; uniform float uHdr;
          uniform float uTwist; uniform float uInner; uniform float uOuter;
          uniform vec3 uColorOuter; uniform vec3 uColorMid; uniform vec3 uColorHot;
          varying vec2 vUv;
          void main(){
            if (uOpacity <= 0.001) discard;
            float ang = vUv.x * 6.2831853, rad = clamp(vUv.y, 0.0, 1.0);
            float twist = (1.0 - rad) * uTwist;
            vec4 n1 = texture2D(uNoise, vec2(ang * 0.35 + uTime * 0.05, rad * 1.7 - uTime * 0.5));
            vec4 n2 = texture2D(uNoise, vec2(ang * 0.8 + twist - uTime * 0.35, rad * 3.1 + uTime * 0.8));
            float rDist = rad + (n2.g - 0.5) * 0.13 + (n1.b - 0.5) * 0.08;
            float centre = (uInner + uOuter) * 0.5, halfW = max(0.05, (uOuter - uInner) * 0.5);
            float band = clamp(1.0 - abs(rDist - centre) / halfW, 0.0, 1.0);
            float radialFade = (1.0 - smoothstep(uOuter - 0.04, 1.0, rad)) * smoothstep(0.0, 0.12, rad);
            float energy = clamp(band * (0.55 + n2.g * 0.55 + n1.r * 0.25) * radialFade, 0.0, 1.0);
            float mask = smoothstep(uDissolve, uDissolve + 0.22, energy);
            float edge = smoothstep(uDissolve, uDissolve + 0.05, energy) * (1.0 - smoothstep(uDissolve + 0.05, uDissolve + 0.28, energy));
            vec3 col = mix(uColorOuter, uColorMid, smoothstep(0.15, 0.52, energy));
            col = mix(col, uColorHot * uHdr, smoothstep(0.52, 0.9, energy));
            col += uColorHot * edge * uHdr * 0.75;
            float alpha = clamp(mask * uOpacity, 0.0, 1.0);
            if (alpha < 0.01) discard;
            gl_FragColor = vec4(col, alpha);
          }`,
      });
    }
    function domeMat() {
      return new T.ShaderMaterial({
        transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, fog: false,
        uniforms: depthUniforms({
          uNoise: { value: noiseTex }, uTime: { value: 0 }, uOpacity: { value: 1 }, uDissolve: { value: 0 }, uHdr: { value: 2.4 },
          uColorOuter: { value: new T.Color() }, uColorMid: { value: new T.Color() }, uColorHot: { value: new T.Color() },
        }),
        vertexShader: VERT_STD,
        fragmentShader: DEPTH_GLSL + `
          uniform sampler2D uNoise; uniform float uTime; uniform float uOpacity; uniform float uDissolve; uniform float uHdr;
          uniform vec3 uColorOuter; uniform vec3 uColorMid; uniform vec3 uColorHot;
          varying vec2 vUv; varying float vNdotV;
          void main(){
            if (uOpacity <= 0.001) discard;
            vec4 n1 = texture2D(uNoise, vec2(vUv.x * 3.0 + uTime * 0.22, vUv.y * 2.0 - uTime * 1.3));
            float fres = pow(max(0.0001, 1.0 - vNdotV), 2.0);
            float baseFlare = 1.0 - smoothstep(0.0, 0.22, vUv.y);
            float body = (fres * 0.95 + 0.1) * (0.5 + 0.7 * n1.g) + baseFlare * 0.3;
            float ddiff = getSceneDepthDiff();
            float soft = smoothstep(0.0, 0.35, ddiff);
            float contact = (1.0 - smoothstep(0.0, 0.6, ddiff)) * step(0.5, uHasDepth);
            float energy = clamp(body * soft, 0.0, 1.0);
            float mask = smoothstep(uDissolve, uDissolve + 0.26, energy);
            vec3 col = mix(uColorOuter, uColorMid, smoothstep(0.14, 0.52, energy));
            col = mix(col, uColorHot * uHdr, smoothstep(0.52, 0.92, energy));
            col += uColorHot * contact * uHdr * 1.4;
            float alpha = clamp((mask + contact * 0.55) * uOpacity, 0.0, 1.0);
            if (alpha < 0.01) discard;
            gl_FragColor = vec4(col, alpha);
          }`,
      });
    }
    function ribbonMat() {
      return new T.ShaderMaterial({
        transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, fog: false,
        uniforms: depthUniforms({
          uNoise: { value: noiseTex }, uTime: { value: 0 }, uOpacity: { value: 1 }, uDissolve: { value: 0 }, uHdr: { value: 2.2 },
          uColorOuter: { value: new T.Color() }, uColorMid: { value: new T.Color() }, uColorHot: { value: new T.Color() },
        }),
        vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader: DEPTH_GLSL + `
          uniform sampler2D uNoise; uniform float uTime; uniform float uOpacity; uniform float uDissolve; uniform float uHdr;
          uniform vec3 uColorOuter; uniform vec3 uColorMid; uniform vec3 uColorHot;
          varying vec2 vUv;
          void main(){
            if (uOpacity <= 0.001) discard;
            vec4 n = texture2D(uNoise, vec2(vUv.x * 3.0 - uTime * 2.2, vUv.y * 0.8));
            float alongFade = smoothstep(0.0, 0.2, vUv.x) * (1.0 - smoothstep(0.85, 1.0, vUv.x));
            float cross = 1.0 - abs(clamp(vUv.y, 0.0, 1.0) * 2.0 - 1.0);
            float band = pow(max(0.0001, cross), 1.5);
            float energy = clamp((band * 0.7 + n.g * 0.4 + n.b * 0.25) * alongFade, 0.0, 1.0);
            float mask = smoothstep(uDissolve, uDissolve + 0.22, energy);
            vec3 col = mix(uColorOuter, uColorMid, smoothstep(0.15, 0.55, energy));
            col = mix(col, uColorHot * uHdr, smoothstep(0.55, 0.9, energy));
            float soft = smoothstep(0.0, 0.3, getSceneDepthDiff());
            float alpha = clamp(mask * uOpacity * (0.35 + 0.65 * soft), 0.0, 1.0);
            if (alpha < 0.01) discard;
            gl_FragColor = vec4(col, alpha);
          }`,
      });
    }

    // Soft smoke: built-in basic material + injected depth softening (instanceColor works automatically).
    function makeSmokeMaterial(additive) {
      const m = new T.MeshBasicMaterial({ map: smokeTex, transparent: true, depthWrite: false, fog: false, side: T.DoubleSide,
        blending: additive ? T.AdditiveBlending : T.NormalBlending });
      m.onBeforeCompile = shader => {
        shader.uniforms.tDepth = depthShared.tDepth; shader.uniforms.uResolution = depthShared.uResolution;
        shader.uniforms.uCameraNear = depthShared.uCameraNear; shader.uniforms.uCameraFar = depthShared.uCameraFar;
        shader.uniforms.uHasDepth = depthShared.uHasDepth;
        shader.fragmentShader = DEPTH_GLSL + "\n" + shader.fragmentShader.replace("#include <map_fragment>",
          "#include <map_fragment>\n diffuseColor.a *= smoothstep(0.0, 0.75, getSceneDepthDiff());");
      };
      return m;
    }

    // ================= Pools =================
    function makePool(n, factory) {
      const arr = [];
      for (let i = 0; i < n; i++) { const it = factory(i); it.active = false; if (it.mesh) it.mesh.visible = false; arr.push(it); }
      return arr;
    }
    function take(pool) {
      for (let i = 0; i < pool.length; i++) if (!pool[i].active) { pool[i].active = true; if (pool[i].mesh) pool[i].mesh.visible = true; return pool[i]; }
      return null;
    }
    function put(it) { it.active = false; if (it.mesh) it.mesh.visible = false; }

    function makeSinglePool(n, geo, matFn) {
      return makePool(n, () => {
        const mat = matFn(), mesh = new T.Mesh(geo, mat);
        mesh.frustumCulled = false; mesh.renderOrder = 5; root.add(mesh);
        return { mesh, mat, age: 0, life: 0, onUpdate: null, u: mat.uniforms };
      });
    }
    function makeOrbPool(n) {
      return makePool(n, () => {
        const mat = orbMat(), mesh = new T.Mesh(sphereGeo, mat); mesh.frustumCulled = false; mesh.renderOrder = 6; root.add(mesh);
        return { mesh, mat, age: 0, life: 0, u: mat.uniforms, data: {} };
      });
    }
    function makeBeamPool(n) {
      return makePool(n, () => {
        const mat = beamMat(), hmat = helixMat();
        const mesh = new T.Mesh(beamGeo, mat), helix = new T.Mesh(helixGeoBig, hmat);
        mesh.frustumCulled = false; helix.frustumCulled = false; mesh.renderOrder = 7; helix.renderOrder = 7;
        mesh.add(helix); root.add(mesh);
        return { mesh, mat, helix, hmat, age: 0, life: 0, u: mat.uniforms, hu: hmat.uniforms, data: {} };
      });
    }
    function makeRingPool(n) {
      return makePool(n, () => {
        const mat = ringMat(), mesh = new T.Mesh(ringGeo, mat); mesh.frustumCulled = false; mesh.renderOrder = 4; root.add(mesh);
        return { mesh, mat, age: 0, life: 0, u: mat.uniforms, data: {} };
      });
    }
    function makeDomePool(n) {
      return makePool(n, () => {
        const mat = domeMat(), mesh = new T.Mesh(domeGeo, mat); mesh.frustumCulled = false; mesh.renderOrder = 5; root.add(mesh);
        return { mesh, mat, age: 0, life: 0, u: mat.uniforms, data: {} };
      });
    }
    const orbs = makeOrbPool(14);
    const beams = makeBeamPool(26);
    const rings = makeRingPool(22);
    const domes = makeDomePool(14);

    // Pooled point lights for explosions and impacts.
    const lights = makePool(3, () => {
      const l = new T.PointLight(0xffffff, 0, 16, 2); l.position.set(0, -50, 0); root.add(l);
      return { light: l, age: 0, life: 0.3, peak: 0, active: false };
    });
    function flashLight(pos, hex, peak, life, dist) {
      const it = take(lights); if (!it) return;
      it.light.position.set(pos[0], pos[1], pos[2]); it.light.color.setHex(hex); it.light.distance = dist || 12;
      it.peak = peak; it.life = life; it.age = 0;
    }
    // ================= Instanced particle systems =================
    const SPARK_CAP = 420, SMOKE_CAP = 150, SHARD_CAP = 170;
    function initInstanced(mesh, cap) {
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
      mesh.frustumCulled = false; mesh.renderOrder = 8;
      const zero = new T.Matrix4().makeScale(0, 0, 0);
      for (let i = 0; i < cap; i++) { mesh.setMatrixAt(i, zero); mesh.setColorAt(i, tmpCol.setRGB(0, 0, 0)); }
      mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true;
      root.add(mesh);
    }
    const sparkMesh = new T.InstancedMesh(new T.PlaneGeometry(1, 1),
      new T.MeshBasicMaterial({ map: glintTex, transparent: true, blending: T.AdditiveBlending, depthWrite: false, depthTest: true, side: T.DoubleSide, fog: false }), SPARK_CAP);
    initInstanced(sparkMesh, SPARK_CAP); sparkMesh.renderOrder = 9;
    const smokeMesh = new T.InstancedMesh(new T.PlaneGeometry(1, 1), makeSmokeMaterial(false), SMOKE_CAP);
    initInstanced(smokeMesh, SMOKE_CAP); smokeMesh.renderOrder = 3;
    const shardGeoRaw = new T.TetrahedronGeometry(0.62, 0), shardGeo = shardGeoRaw.index ? shardGeoRaw.toNonIndexed() : shardGeoRaw;
    shardGeo.scale(1.0, 0.52, 0.38); shardGeo.computeVertexNormals();
    const shardMesh = new T.InstancedMesh(shardGeo, new T.MeshBasicMaterial({ fog: false }), SHARD_CAP);
    initInstanced(shardMesh, SHARD_CAP); shardMesh.renderOrder = 4;

    const sparks = [], sparkFree = [], sparkItems = [];
    for (let i = 0; i < SPARK_CAP; i++) {
      sparkItems.push({ slot: SPARK_CAP - 1 - i, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 0, s0: 0, s1: 0, r: 0, g: 0, b: 0,
        grav: 0, drag: 0, floor: -999, bounce: 0, spin: 0, rot: 0 });
      sparkFree.push(i);
    }
    const smoke = [], smokeFree = [], smokeItems = [];
    for (let i = 0; i < SMOKE_CAP; i++) {
      smokeItems.push({ slot: SMOKE_CAP - 1 - i, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 0, s0: 0, s1: 0, rot: 0, spin: 0,
        hr: 0, hg: 0, hb: 0, cr: 0, cg: 0, cb: 0, drag: 1.8, rise: 0 });
      smokeFree.push(i);
    }
    const shards = [], shardFree = [], shardItems = [];
    for (let i = 0; i < SHARD_CAP; i++) {
      shardItems.push({ slot: SHARD_CAP - 1 - i, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 0, size: 0, r: 0, g: 0, b: 0,
        floor: -999, rx: 0, ry: 0, rz: 0, sx: 0, sy: 0, sz: 0 });
      shardFree.push(i);
    }
    const ZERO_M = new T.Matrix4().makeScale(0, 0, 0);
    const tmpEuler = new T.Euler();

    function spawnSpark(x, y, z, vx, vy, vz, life, s0, s1, r, g, b, o) {
      if (!sparkFree.length) return;
      o = o || {};
      const it = sparkItems[sparkFree.pop()];
      it.x = x; it.y = y; it.z = z; it.vx = vx; it.vy = vy; it.vz = vz; it.age = 0; it.life = life; it.s0 = s0; it.s1 = s1;
      it.r = r; it.g = g; it.b = b;
      it.grav = o.grav != null ? o.grav : gravity * 0.55; it.drag = o.drag != null ? o.drag : 1.2;
      it.floor = o.floor != null ? o.floor : -999; it.bounce = o.bounce || 0;
      it.spin = (rand() - 0.5) * 9; it.rot = rand() * TAU;
      sparks.push(it);
    }
    function spawnSmokePuff(o) {
      if (!smokeFree.length) return;
      const it = smokeItems[smokeFree.pop()];
      it.x = o.x; it.y = o.y; it.z = o.z; it.vx = o.vx || 0; it.vy = o.vy || 0; it.vz = o.vz || 0;
      it.age = 0; it.life = o.life; it.s0 = o.s0; it.s1 = o.s1;
      it.rot = o.rot != null ? o.rot : rand() * TAU; it.spin = (rand() - 0.5) * 0.9;
      it.hr = o.hot[0]; it.hg = o.hot[1]; it.hb = o.hot[2]; it.cr = o.cool[0]; it.cg = o.cool[1]; it.cb = o.cool[2];
      it.drag = o.drag != null ? o.drag : 1.8; it.rise = o.rise || 0;
      smoke.push(it);
    }
    function spawnShard(x, y, z, vx, vy, vz, life, size, r, g, b, floor) {
      if (!shardFree.length) return;
      const it = shardItems[shardFree.pop()];
      it.x = x; it.y = y; it.z = z; it.vx = vx; it.vy = vy; it.vz = vz; it.age = 0; it.life = life; it.size = size;
      it.r = r; it.g = g; it.b = b; it.floor = floor;
      it.rx = rand() * 9; it.ry = rand() * 9; it.rz = rand() * 9;
      it.sx = (rand() - 0.5) * 14; it.sy = (rand() - 0.5) * 14; it.sz = (rand() - 0.5) * 14;
      shards.push(it);
    }

    const palCache = new Map();
    function palOf(hex) {
      let p = palCache.get(hex);
      if (!p) { p = palette(hex); palCache.set(hex, p); }
      return p;
    }
    const PICK_HEX = { health: 0x44ff77, mega: 0x3399ff, armor: 0xffd040 };
    opts.weapons.forEach((w, i) => { PICK_HEX["ammo" + i] = w.color; });
    const GREY = palette(0x8a93b8), HOT_WHITE = new T.Color(3.4, 3.2, 3.0), COOL_SMOKE = [0.16, 0.14, 0.2];

    function easeOutCubic(t) { const c = 1 - clamp(t, 0, 1); return 1 - c * c * c; }
    function easeOutExpo(t) { const c = clamp(t, 0, 1); return c >= 1 ? 1 : 1 - Math.pow(2, -10 * c); }
    function groundYAt(p) {
      if (!groundRay) return 0;
      const d = groundRay(p, [0, -1, 0], 48);
      if (!(d > 0) || d >= 47) return 0;
      return p[1] - d;
    }

    // ================= Primitive spawners =================
    function spawnBeam(a, b, pal, radius, life, o) {
      o = o || {};
      const it = take(beams); if (!it) return null;
      tmpA.set(a[0], a[1], a[2]); tmpB.set(b[0], b[1], b[2]); tmpDir.subVectors(tmpB, tmpA);
      const len = tmpDir.length(); if (len < 0.02) { put(it); return null; }
      tmpDir.multiplyScalar(1 / len);
      it.mesh.position.copy(tmpA); it.mesh.quaternion.setFromUnitVectors(UP, tmpDir);
      it.mesh.scale.set(radius, len, radius);
      it.age = 0; it.life = life; it.r0 = radius; it.r1 = o.r1 != null ? o.r1 : radius; it.len = len;
      it.attack = o.attack != null ? o.attack : 34;
      const t = rand() * 10;
      it.u.uTime.value = t; it.u.uHdr.value = o.hdr != null ? o.hdr : 2.2; it.u.uOpacity.value = 1; it.u.uDissolve.value = 0;
      setPalette(it.u, pal);
      it.hu.uTime.value = t; it.hu.uHdr.value = 1.9; it.hu.uOpacity.value = 1; it.hu.uDissolve.value = 0;
      setPalette(it.hu, pal);
      it.helix.visible = !!o.helix; it.helix.rotation.y = 0;
      return it;
    }
    function spawnRing(pos, pal, r0, r1, life, o) {
      o = o || {};
      const it = take(rings); if (!it) return null;
      it.mesh.position.set(pos[0], pos[1], pos[2]);
      if (o.dir) {
        tmpA.set(o.dir[0], o.dir[1], o.dir[2]);
        if (tmpA.lengthSq() < 1e-6) tmpA.set(0, 1, 0);
        tmpA.normalize(); it.mesh.quaternion.setFromUnitVectors(UP, tmpA);
      } else it.mesh.quaternion.identity();
      if (o.scaleZ) it.mesh.scale.set(r0, r0, r0 * o.scaleZ); else it.mesh.scale.setScalar(r0);
      it.age = 0; it.life = life; it.r0 = r0; it.r1 = r1; it.scaleZ = o.scaleZ || 1;
      it.u.uTime.value = rand() * 10; it.u.uHdr.value = o.hdr != null ? o.hdr : 2.0;
      it.u.uInner.value = o.inner != null ? o.inner : 0.6; it.u.uOuter.value = o.outer != null ? o.outer : 0.97;
      it.u.uOpacity.value = 1; it.u.uDissolve.value = 0;
      setPalette(it.u, pal);
      return it;
    }
    function spawnOrb(pos, pal, r0, r1, life, o) {
      o = o || {};
      const it = take(orbs); if (!it) return null;
      it.mesh.position.set(pos[0], pos[1], pos[2]);
      it.mesh.scale.setScalar(r0);
      it.age = 0; it.life = life; it.r0 = r0; it.r1 = r1; it.follow = null;
      it.hdrBase = o.hdr != null ? o.hdr : 1.9;
      it.u.uTime.value = rand() * 10; it.u.uHdr.value = it.hdrBase;
      it.u.uOpacity.value = 1; it.u.uDissolve.value = 0;
      setPalette(it.u, pal);
      return it;
    }
    function spawnDome(pos, pal, r0, r1, life, o) {
      o = o || {};
      const it = take(domes); if (!it) return null;
      it.mesh.position.set(pos[0], pos[1], pos[2]);
      it.mesh.scale.setScalar(r0);
      it.age = 0; it.life = life; it.r0 = r0; it.r1 = r1;
      it.hdrBase = o.hdr != null ? o.hdr : 2.2;
      it.u.uTime.value = rand() * 10; it.u.uHdr.value = it.hdrBase;
      it.u.uOpacity.value = o.opacity != null ? o.opacity : 1; it.u.uDissolve.value = o.dissolve || 0;
      it.baseOpacity = o.opacity != null ? o.opacity : 1; it.sizeAuto = false;
      setPalette(it.u, pal);
      return it;
    }

    // ================= Composed effects =================
    function hitSparks(pos, dir, pal, count, power, floor) {
      power = power || 1;
      for (let i = 0; i < count; i++) {
        let dx = rand() * 2 - 1, dy = rand() * 2 - 1, dz = rand() * 2 - 1;
        if (dir) { dx = dir[0] + dx * 0.75; dy = dir[1] + dy * 0.75 + 0.15; dz = dir[2] + dz * 0.75; }
        const l = Math.hypot(dx, dy, dz) || 1, sp = (2.2 + rand() * 5.5) * power;
        const c = pal ? (rand() < 0.35 ? pal.hot : pal.mid) : HOT_WHITE;
        const k = 2.2 + rand() * 1.8;
        spawnSpark(pos[0], pos[1], pos[2], dx / l * sp, dy / l * sp + 0.8, dz / l * sp, 0.2 + rand() * 0.42,
          0.17 * power + rand() * 0.1, 0.03, c.r * k, c.g * k, c.b * k, { floor, bounce: 0.35, drag: 2.2, grav: gravity * 0.55 });
      }
    }
    function smokeBurst(p, radius, pal, count, gy) {
      for (let i = 0; i < count; i++) {
        const a = rand() * TAU, rr = Math.sqrt(rand()) * radius * 0.55;
        const ox = Math.cos(a) * rr, oz = Math.sin(a) * rr, sp = (0.8 + rand() * 1.8) * radius * 0.45;
        spawnSmokePuff({
          x: p[0] + ox, y: Math.max(gy + 0.25, p[1] + (rand() - 0.35) * radius * 0.4), z: p[2] + oz,
          vx: Math.cos(a) * sp, vy: 0.7 + rand() * 1.9, vz: Math.sin(a) * sp,
          life: 0.95 + rand() * 0.85, s0: radius * (0.28 + rand() * 0.2), s1: radius * (0.75 + rand() * 0.55),
          hot: [pal.hot.r * 1.6, pal.hot.g * 1.35, pal.hot.b * 1.1], cool: COOL_SMOKE, rise: 0.5,
        });
      }
    }
    // weapon: the WEAPONS entry that exploded; the Concussor burns orange, a grenade in its own colour.
    function explosion(p, weapon) {
      const radius = weapon.splash, fire = !weapon.bounce, pal = fire ? PAL_FIRE : palOf(weapon.color), hex = fire ? 0xff8a30 : weapon.color;
      const gy = groundYAt(p);
      spawnRing([p[0], gy + 0.05, p[2]], pal, radius * 0.22, radius * 2.1, 0.55, { hdr: 2.0, inner: 0.58, outer: 0.97 });
      spawnRing([p[0], gy + 0.06, p[2]], PAL_WHITE, radius * 0.12, radius * 1.25, 0.34, { hdr: 1.7, inner: 0.66, outer: 0.98 });
      spawnOrb(p, pal, radius * 0.42, radius * 0.96, 0.36, { hdr: 1.9 });
      spawnOrb(p, PAL_WHITE, radius * 0.16, radius * 0.42, 0.2, { hdr: 2.0 });
      spawnDome([p[0], Math.max(gy, p[1] - radius * 0.35), p[2]], pal, radius * 0.3, radius * 1.35, 0.42, { hdr: 1.3 });
      smokeBurst(p, radius, pal, 12, gy);
      // Ballistic sparks & embers
      for (let i = 0; i < 28; i++) {
        const a = rand() * TAU, el = rand() * 1.15, sp = (4.5 + rand() * 9) * (radius / 3.8);
        const dx = Math.cos(a) * Math.cos(el), dy = Math.sin(el) + 0.12, dz = Math.sin(a) * Math.cos(el);
        const hot = rand() < 0.5 ? pal.hot : HOT_WHITE, k = 2.4 + rand() * 2.2;
        spawnSpark(p[0], p[1] + 0.15, p[2], dx * sp, dy * sp, dz * sp, 0.42 + rand() * 0.62, 0.22 + rand() * 0.2, 0.03,
          hot.r * k, hot.g * k, hot.b * k, { floor: gy + 0.04, bounce: 0.4, drag: 1.4, grav: 17 });
      }
      for (let i = 0; i < 10; i++) {
        const a = rand() * TAU, rr = rand() * radius * 1.1;
        spawnSpark(p[0] + Math.cos(a) * rr, p[1] + rand() * 0.8, p[2] + Math.sin(a) * rr, Math.cos(a) * 0.4, 0.7 + rand() * 1.1, Math.sin(a) * 0.4,
          1.4 + rand() * 1.2, 0.09 + rand() * 0.08, 0.01, 2.6, 1.25, 0.45, { grav: -0.35, drag: 0.7 });
      }
      // Shards
      for (let i = 0; i < 9; i++) {
        const a = rand() * TAU, sp = 3 + rand() * 6, c = rand() < 0.5 ? pal.mid : pal.hot;
        spawnShard(p[0], p[1] + 0.2, p[2], Math.cos(a) * sp, 2.5 + rand() * 5.5, Math.sin(a) * sp, 0.9 + rand() * 0.7,
          0.1 + rand() * 0.15, c.r * 1.2, c.g * 1.2, c.b * 1.2, gy + 0.06);
      }
      flashLight(p, hex, 5.5, 0.4, radius * 5);
      post.bloomPulse = Math.max(post.bloomPulse, 0.45);
      addTrauma(0.42);
      triggerShock(p, 1.0);
      triggerImpact(fire ? 0xffc27a : hex, 2, 0.34, 15);
      triggerWash(hex, 0.07, 8);
    }
    function fragBurst(p, hex) {
      const pal = palOf(hex || 0x66ccff), gy = groundYAt(p), c = [p[0], p[1] + 1.05, p[2]];
      spawnOrb(c, pal, 0.35, 1.25, 0.34, { hdr: 2.2 });
      spawnDome([p[0], p[1], p[2]], pal, 0.35, 1.9, 0.4, { hdr: 1.8 });
      spawnRing([p[0], gy + 0.05, p[2]], pal, 0.3, 2.4, 0.5, { hdr: 1.9 });
      for (let i = 0; i < 14; i++) {
        const a = rand() * TAU, sp = 2.5 + rand() * 5.5, cc = rand() < 0.5 ? pal.mid : pal.hot;
        spawnShard(c[0], c[1], c[2], Math.cos(a) * sp, 2 + rand() * 6, Math.sin(a) * sp, 0.9 + rand() * 0.9,
          0.12 + rand() * 0.2, Math.min(1.6, cc.r * 1.5), Math.min(1.6, cc.g * 1.5), Math.min(1.6, cc.b * 1.5), gy + 0.06);
      }
      hitSparks(c, null, pal, 24, 1.0, gy + 0.04);
      for (let i = 0; i < 5; i++) {
        const a = rand() * TAU;
        spawnSmokePuff({ x: c[0], y: c[1] + (rand() - 0.3) * 0.5, z: c[2], vx: Math.cos(a) * 1.3, vy: 1.0 + rand(), vz: Math.sin(a) * 1.3,
          life: 0.9 + rand() * 0.5, s0: 0.45, s1: 1.5 + rand() * 0.6, hot: [pal.hot.r * 1.4, pal.hot.g * 1.3, pal.hot.b * 1.2], cool: COOL_SMOKE, rise: 0.6 });
      }
      flashLight(c, hex || 0x66ccff, 3.2, 0.3, 9);
      post.bloomPulse = Math.max(post.bloomPulse, 0.4);
      addTrauma(0.22);
      triggerImpact(hex || 0x66ccff, 0, 0.22, 12);
      triggerShock(c, 0.5);
    }
    function dirTo(a, b) {
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(d[0], d[1], d[2]) || 1;
      return [d[0] / l, d[1] / l, d[2] / l];
    }
    // Shredder: a fan of short tracers (every other pellet), a spark where each pellet lands, a muzzle puff.
    function shredderFx(e, pal) {
      const m = e.muzzle;
      e.ends.forEach((h, i) => {
        const dir = dirTo(m, h.p);
        if (i % 2 === 0) spawnBeam(m, h.p, pal, 0.03, 0.09, { hdr: 2.2, r1: 0.01, attack: 90 });
        if (!h.miss) hitSparks(h.p, h.hit ? dir : [-dir[0], -dir[1], -dir[2]], pal, h.hit ? 3 : 1, 0.55);
      });
      const d = dirTo(m, e.ends[0].p);
      spawnSpark(m[0], m[1], m[2], d[0] * 2, d[1] * 2, d[2] * 2, 0.07, 0.55, 0.15, pal.hot.r * 2.6, pal.hot.g * 2.6, pal.hot.b * 2.6, { grav: 0, drag: 0 });
      hitSparks(m, d, pal, 7, 0.8);
      if (e.shooter && Math.hypot(m[0] - camera.position.x, m[2] - camera.position.z) < 1.5) addTrauma(0.1);
    }
    // Arc: a crackling bolt, redrawn with a new jagged path on every shot.
    function arcFx(e, pal) {
      const m = e.muzzle, h = e.ends[0], end = h.p, len = Math.hypot(end[0] - m[0], end[1] - m[1], end[2] - m[2]);
      const it = take(bolts);
      if (it) {
        const jag = Math.min(0.16, len * 0.03);
        it.samples.forEach((p, i) => {                       // from the target back to the muzzle; both ends stay put
          const k = i / (TRAIL_N - 1), j = jag * Math.min(1, 6 * k * (1 - k));
          p.set(...[0, 1, 2].map(a => lerp(end[a], m[a], k) + (rand() - 0.5) * 2 * j));
        });
        it.count = TRAIL_N; it.width = 0.075; it.age = 0; it.life = 0.09;
        it.u.uTime.value = rand() * 10; it.u.uOpacity.value = 1; it.u.uDissolve.value = 0; it.u.uHdr.value = 2.8;
        setPalette(it.u, pal); writeTrail(it);
      }
      if (!h.miss) hitSparks(end, h.hit ? dirTo(m, end) : dirTo(end, m), pal, h.hit ? 3 : 1, 0.6);
    }
    // Grenade touching a surface.
    function bounceFx(r) { hitSparks(r.p, null, PALETTE[r.weapon], 4, 0.45); }
    function shotFx(e) {
      const w = e.weapon, pal = PALETTE[w], m = e.muzzle;
      if (e.rocket) {
        const r = e.rocket, sp = Math.hypot(r.v[0], r.v[1], r.v[2]) || 1, d = [r.v[0] / sp, r.v[1] / sp, r.v[2] / sp];
        if (w === 1) spawnOrb(m, PAL_FIRE, 0.12, 0.3, 0.14, { hdr: 3.2 });
        spawnSmokePuff({ x: m[0], y: m[1], z: m[2], vx: d[0] * 1.2, vy: 0.4, vz: d[2] * 1.2, life: 0.6, s0: 0.25, s1: 0.85,
          hot: [pal.hot.r * 1.8, pal.hot.g * 1.4, pal.hot.b * 1.2], cool: [0.28, 0.25, 0.3], rise: 0.25 });
        hitSparks(m, d, pal, 5, 0.55);
        return;
      }
      if (w === 3) { shredderFx(e, pal); return; }
      if (w === 4) { arcFx(e, pal); return; }
      const end = e.ends[0].p, dir = dirTo(m, end);
      if (w === 2) {
        spawnBeam(m, end, pal, 0.075, 0.55, { helix: true, hdr: 2.2, r0: 0.07, r1: 0.02, attack: 60 });
        spawnBeam(m, end, pal, 0.16, 0.16, { hdr: 1.2, r0: 0.16, r1: 0.04, attack: 60 });
        spawnRing(m, pal, 0.08, 0.22, 0.22, { dir, hdr: 1.5, inner: 0.5, outer: 0.95 });
        spawnRing(m, PAL_WHITE, 0.05, 0.13, 0.14, { dir, hdr: 1.3, inner: 0.62, outer: 0.98 });
        // An impact right at the camera (you were hit, or fired point-blank) would fill the view with the ring and orb.
        if (Math.hypot(end[0] - camera.position.x, end[1] - camera.position.y, end[2] - camera.position.z) > 1.3) {
          spawnRing(end, pal, 0.12, 0.82, 0.32, { dir: [-dir[0], -dir[1], -dir[2]], hdr: 1.9 });
          spawnOrb(end, pal, 0.16, 0.55, 0.24, { hdr: 2.2 });
        }
        hitSparks(end, dir, pal, 15, 1.0);
        flashLight(end, 0xc050ff, 2.6, 0.28, 9);
        post.bloomPulse = Math.max(post.bloomPulse, 0.28);
        triggerShock(end, 0.55);
        addTrauma(0.08);
      } else {
        spawnBeam(m, end, pal, 0.035, 0.1, { hdr: 2.4, r0: 0.045, r1: 0.016, attack: 90 });
        spawnBeam(m, end, pal, 0.08, 0.075, { hdr: 1.0, r0: 0.09, r1: 0.03, attack: 90 });
        spawnSpark(m[0], m[1], m[2], dir[0] * 1.5, dir[1] * 1.5, dir[2] * 1.5, 0.06, 0.36, 0.1, pal.hot.r * 2.4, pal.hot.g * 2.4, pal.hot.b * 2.4, { grav: 0, drag: 0 });
        if (e.ends[0].hit) {
          hitSparks(end, dir, pal, 6, 0.7);
          spawnOrb(end, pal, 0.06, 0.22, 0.12, { hdr: 2.0 });
        } else {
          hitSparks(end, [-dir[0], -dir[1], -dir[2]], pal, 2, 0.45);
        }
      }
    }
    function damageFx(e) {
      const t = e.target; if (!t) return;
      const pos = [t.p[0], t.p[1] + 1.15 + (rand() - 0.5) * 0.4, t.p[2]];
      let dir = null;
      if (e.fromPos) {
        const dx = pos[0] - e.fromPos[0], dy = pos[1] - e.fromPos[1], dz = pos[2] - e.fromPos[2], l = Math.hypot(dx, dy, dz) || 1;
        dir = [dx / l, dy / l, dz / l];
      }
      hitSparks(pos, dir, palOf(t.color || 0xffffff), e.fatal ? 4 : 7, 0.85);
      if (!e.fatal) spawnOrb(pos, palOf(t.color || 0xffffff), 0.1, 0.34, 0.13, { hdr: 2.8 });
      post.bloomPulse = Math.max(post.bloomPulse, 0.12);
    }
    function jumpFx(f) {
      const p = f.p, gy = f.ground ? p[1] : groundYAt(p);
      spawnRing([p[0], gy + 0.04, p[2]], GREY, 0.22, 1.05, 0.34, { hdr: 1.2, inner: 0.62, outer: 0.96 });
      for (let i = 0; i < 4; i++) {
        const a = rand() * TAU;
        spawnSmokePuff({ x: p[0] + Math.cos(a) * 0.3, y: gy + 0.18, z: p[2] + Math.sin(a) * 0.3, vx: Math.cos(a) * 1.2, vy: 0.35, vz: Math.sin(a) * 1.2,
          life: 0.5 + rand() * 0.3, s0: 0.3, s1: 0.95, hot: [0.5, 0.55, 0.7], cool: [0.26, 0.26, 0.34], rise: 0.15 });
      }
    }
    function padFx(f) {
      const pal = PAL_PAD, p = f.p;
      spawnRing([p[0], p[1] + 0.08, p[2]], pal, 0.4, 2.3, 0.52, { hdr: 1.9 });
      spawnRing([p[0], p[1] + 0.1, p[2]], PAL_WHITE, 0.2, 1.2, 0.3, { hdr: 1.6, inner: 0.68, outer: 0.98 });
      spawnOrb([p[0], p[1] + 0.8, p[2]], pal, 0.3, 1.0, 0.35, { hdr: 1.8 });
      for (let i = 0; i < 16; i++) {
        const a = rand() * TAU, rr = 0.3 + rand() * 0.9, sp = 1.5 + rand() * 2.2;
        spawnSpark(p[0] + Math.cos(a) * rr, p[1] + 0.1 + rand() * 0.5, p[2] + Math.sin(a) * rr,
          Math.cos(a) * sp * 0.4, 3.5 + rand() * 6.5, Math.sin(a) * sp * 0.4, 0.4 + rand() * 0.5, 0.24 + rand() * 0.2, 0.03,
          pal.hot.r * 2.8, pal.hot.g * 2.8, pal.hot.b * 2.9, { grav: 1.5, drag: 0.9 });
      }
      flashLight([p[0], p[1] + 1, p[2]], 0x66eeff, 2.4, 0.35, 10);
      post.bloomPulse = Math.max(post.bloomPulse, 0.22);
    }
    function pickupFx(f, pickup) {
      if (!pickup) return;
      const hex = PICK_HEX[pickup.kind] || 0xffffff, pal = palOf(hex), kp = pickup.p;
      spawnRing([kp[0], kp[1] + 0.16, kp[2]], pal, 0.3, 1.7, 0.55, { hdr: 1.9 });
      spawnOrb([kp[0], kp[1] + 0.65, kp[2]], pal, 0.18, 0.62, 0.26, { hdr: 1.9 });
      for (let i = 0; i < 14; i++) {
        const a = rand() * TAU, sp = 0.9 + rand() * 1.8, life = 0.45 + rand() * 0.55;
        spawnSpark(kp[0] + Math.cos(a) * 0.35, kp[1] + 0.15, kp[2] + Math.sin(a) * 0.35,
          Math.cos(a + 1.4) * sp, 2.4 + rand() * 2.6, Math.sin(a + 1.4) * sp, life, 0.2 + rand() * 0.16, 0.02,
          pal.hot.r * 2.6, pal.hot.g * 2.6, pal.hot.b * 2.6, { grav: -0.8, drag: 1.6 });
      }
      flashLight([kp[0], kp[1] + 0.8, kp[2]], hex, 2.2, 0.3, 8);
      post.bloomPulse = Math.max(post.bloomPulse, 0.2);
    }
    function respawnFx(f) {
      const pal = palOf(f.color || 0x66ccff), p = f.p, gy = groundYAt(p);
      spawnRing([p[0], gy + 0.05, p[2]], pal, 0.3, 1.8, 0.5, { hdr: 2.0 });
      for (let i = 0; i < 10; i++) {
        const a = rand() * TAU, rr = 0.35 + rand() * 0.5;
        spawnSpark(p[0] + Math.cos(a) * rr, gy + 0.1 + rand() * 0.4, p[2] + Math.sin(a) * rr, 0, 1.6 + rand() * 2.2, 0,
          0.5 + rand() * 0.5, 0.2 + rand() * 0.14, 0.02, pal.hot.r * 2.2, pal.hot.g * 2.2, pal.hot.b * 2.2, { grav: -0.4, drag: 1.2 });
      }
    }

    // ================= Rocket trails (ring-buffer ribbons) =================
    const TRAIL_N = 20, TRAIL_RATE = 0.034;
    const makeTrail = () => {
      const geo = new T.BufferGeometry();
      const posArr = new Float32Array(TRAIL_N * 2 * 3), uvArr = new Float32Array(TRAIL_N * 2 * 2), idx = [];
      for (let i = 0; i < TRAIL_N; i++) {
        const u = i / (TRAIL_N - 1);
        uvArr[i * 4] = u; uvArr[i * 4 + 1] = 0; uvArr[i * 4 + 2] = u; uvArr[i * 4 + 3] = 1;
        if (i < TRAIL_N - 1) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
      }
      const pa = new T.BufferAttribute(posArr, 3); pa.setUsage(T.DynamicDrawUsage);
      geo.setAttribute("position", pa); geo.setAttribute("uv", new T.BufferAttribute(uvArr, 2)); geo.setIndex(idx);
      const mat = ribbonMat(), mesh = new T.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = 6; root.add(mesh);
      const samples = []; for (let i = 0; i < TRAIL_N; i++) samples.push(new T.Vector3());
      return { mesh, mat, geo, pa, posArr, samples, count: 0, width: 0.19, u: mat.uniforms };
    };
    const trailPool = makePool(8, makeTrail);
    const bolts = makePool(8, makeTrail);        // Arc lightning: the same camera-facing ribbon, so it shows when seen end-on
    const rocketTrails = new Map();

    function writeTrail(tr) {
      const n = tr.count, pa = tr.posArr, cam = camera.position;
      for (let i = 0; i < TRAIL_N; i++) {
        const s = tr.samples[Math.min(i, Math.max(0, n - 1))];
        const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1);
        tmpA.subVectors(tr.samples[i1], tr.samples[i0]);
        if (tmpA.lengthSq() < 1e-8) tmpA.set(0, 0, 1);
        tmpC.subVectors(cam, s);
        tmpB.crossVectors(tmpA, tmpC);
        if (tmpB.lengthSq() < 1e-8) tmpB.set(1, 0, 0);
        tmpB.normalize();
        const k = n > 1 ? i / (n - 1) : 1;
        const w = tr.width * (1 - k * 0.82) * (i < n ? 1 : 0);
        const o = i * 6;
        pa[o] = s.x - tmpB.x * w; pa[o + 1] = s.y - tmpB.y * w; pa[o + 2] = s.z - tmpB.z * w;
        pa[o + 3] = s.x + tmpB.x * w; pa[o + 4] = s.y + tmpB.y * w; pa[o + 5] = s.z + tmpB.z * w;
      }
      tr.pa.needsUpdate = true;
      tr.count = n;
    }
    function syncRockets(rockets, dt) {
      for (const [r, rec] of rocketTrails) {
        if (!rockets.includes(r)) {
          for (let i = 0; i < 3; i++) spawnSmokePuff({ x: r.p[0], y: r.p[1], z: r.p[2], vx: (rand() - 0.5) * 1.5, vy: 0.5 + rand(), vz: (rand() - 0.5) * 1.5,
            life: 0.6 + rand() * 0.5, s0: 0.3, s1: 1.1 + rand() * 0.5, hot: [1.6, 0.8, 0.3], cool: COOL_SMOKE, rise: 0.3 });
          if (rec.orb) { rec.orb.follow = null; rec.orb.age = 0; rec.orb.life = 0.14; rec.orb.r0 = 0.17; rec.orb.r1 = 0.17; rec.orb.hdrBase = 3.0; }
          if (rec.trail) put(rec.trail);
          rocketTrails.delete(r);
        }
      }
      for (const r of rockets) {
        let rec = rocketTrails.get(r);
        const fire = r.weapon !== 5;                       // rockets burn; grenades glow in their own colour, with no smoke
        if (!rec) {
          const pal = fire ? PAL_FIRE : PALETTE[r.weapon];
          const trail = take(trailPool);
          if (trail) {
            trail.count = 1;
            for (let i = 0; i < TRAIL_N; i++) trail.samples[i].set(r.p[0], r.p[1], r.p[2]);
            trail.age = 0; trail.u.uTime.value = rand() * 10; trail.u.uOpacity.value = 1; trail.u.uDissolve.value = 0; trail.u.uHdr.value = 2.6;
            setPalette(trail.u, pal);
          }
          let orb = take(orbs);
          if (orb) {
            orb.mesh.position.set(r.p[0], r.p[1], r.p[2]); orb.mesh.scale.setScalar(0.17);
            orb.follow = r.p; orb.r0 = 0.17; orb.r1 = 0.17; orb.age = 0; orb.life = 1e9; orb.hdrBase = 3.6;
            setPalette(orb.u, pal); orb.u.uHdr.value = 3.6; orb.u.uOpacity.value = 1; orb.u.uDissolve.value = 0;
          }
          rec = { trail, orb, sT: 0, eT: 0 };
          rocketTrails.set(r, rec);
        }
        const tr = rec.trail;
        if (tr) {
          tr.age += dt; tr.u.uTime.value += dt;
          const head = tr.samples[0], dx = r.p[0] - head.x, dy = r.p[1] - head.y, dz = r.p[2] - head.z;
          if (dx * dx + dy * dy + dz * dz > 0.0016) {
            for (let i = Math.min(TRAIL_N - 1, tr.count); i > 0; i--) tr.samples[i].copy(tr.samples[i - 1]);
            head.set(r.p[0], r.p[1], r.p[2]);
            if (tr.count < TRAIL_N) tr.count++;
          } else head.set(r.p[0], r.p[1], r.p[2]);
          writeTrail(tr);
        }
        if (fire && (rec.sT -= dt) <= 0) {
          rec.sT = TRAIL_RATE;
          spawnSmokePuff({ x: r.p[0] + (rand() - 0.5) * 0.14, y: r.p[1] + (rand() - 0.5) * 0.14, z: r.p[2] + (rand() - 0.5) * 0.14,
            vx: (rand() - 0.5) * 0.8, vy: 0.35 + rand() * 0.5, vz: (rand() - 0.5) * 0.8, life: 0.5 + rand() * 0.4,
            s0: 0.18, s1: 0.8 + rand() * 0.4, hot: [2.0, 1.0, 0.42], cool: [0.24, 0.21, 0.26], rise: 0.35 });
        }
        if (fire && (rec.eT -= dt) <= 0) {
          rec.eT = 0.05;
          spawnSpark(r.p[0], r.p[1], r.p[2], (rand() - 0.5) * 1.6, (rand() - 0.2) * 1.6, (rand() - 0.5) * 1.6, 0.3 + rand() * 0.35,
            0.16 + rand() * 0.1, 0.02, 2.8, 1.3, 0.45, { grav: -0.5, drag: 1.8 });
        }
      }
    }

    // ================= Spawn-shield domes (bot protect) =================
    const shields = new Map();
    function shield(f, on, t) {
      let rec = shields.get(f);
      if (!on || !f.alive) {
        if (rec) { if (rec.dome) put(rec.dome); shields.delete(f); }
        return;
      }
      if (!rec) {
        const dome = take(domes); if (!dome) return;
        rec = { dome }; shields.set(f, rec);
        dome.r0 = 1.2; dome.r1 = 1.2; dome.age = 0; dome.life = 1e9; dome.sizeAuto = true;
        dome.hdrBase = 1.35; dome.baseOpacity = 0.68;
        setPalette(dome.u, palOf(f.color || 0x66ccff));
      }
      const d = rec.dome;
      d.mesh.position.set(f.p[0], f.p[1] + 0.05, f.p[2]);
      d.mesh.scale.setScalar(1.28 + Math.sin(t * 9) * 0.03);
      d.u.uHdr.value = 1.35; d.u.uDissolve.value = 0.2;
      d.u.uOpacity.value = 0.52 + 0.16 * Math.sin(t * 7 + f.p[0]);
      d.u.uTime.value = t * 0.7;
    }

    // ================= Update =================
    const shake = { x: 0, y: 0, r: 0 };
    function update(dt, time) {
      post.renderTime = time;
      camQuat.copy(camera.quaternion);
      // post timers
      if (post.shockS > 0) {
        post.shockP += dt / 0.5;
        if (post.shockP >= 1.25) { post.shockS = 0; post.shockP = 0; }
      }
      post.impact = Math.max(0, post.impact - dt * post.impactDecay * (0.35 + post.impact));
      post.wash.w = Math.max(0, post.wash.w - dt * (post.washDecay || 6) * (0.5 + post.wash.w * 2));
      post.bloomPulse = Math.max(0, post.bloomPulse - dt * 3.8 * (0.4 + post.bloomPulse));
      post.trauma = Math.max(0, post.trauma - dt * 1.7 * (0.3 + post.trauma));
      const tr = post.reducedMotion ? 0 : post.trauma * post.trauma;
      shake.x = Math.sin(time * 43.1) * 0.1 * tr;
      shake.y = Math.sin(time * 37.7 + 1.3) * 0.085 * tr;
      shake.r = Math.sin(time * 51.3 + 0.5) * 0.03 * tr;

      // orbs
      for (let i = 0; i < orbs.length; i++) {
        const it = orbs[i]; if (!it.active) continue;
        it.age += dt; it.u.uTime.value += dt;
        if (it.follow) {
          it.mesh.position.set(it.follow[0], it.follow[1], it.follow[2]);
          it.mesh.scale.setScalar(0.17 + Math.sin(it.age * 34) * 0.025);
          if (it.age >= it.life) { put(it); it.follow = null; }
          continue;
        }
        if (it.age >= it.life) { put(it); continue; }
        const k = it.age / it.life, e = easeOutCubic(k);
        it.mesh.scale.setScalar(lerp(it.r0, it.r1, e));
        const attack = Math.min(1, it.age * 30);
        it.u.uOpacity.value = attack * Math.pow(1 - k, 1.3);
        it.u.uDissolve.value = k * k * 0.75;
        it.u.uHdr.value = it.hdrBase * (0.8 + 0.5 * (1 - k));
      }
      // beams
      for (let i = 0; i < beams.length; i++) {
        const it = beams[i]; if (!it.active) continue;
        it.age += dt; if (it.age >= it.life) { put(it); continue; }
        const k = it.age / it.life, e = easeOutCubic(k);
        it.u.uTime.value += dt; it.hu.uTime.value += dt;
        const r = lerp(it.r0, it.r1, e);
        it.mesh.scale.set(r, it.len, r);
        const attack = Math.min(1, it.age * it.attack);
        it.u.uOpacity.value = attack * Math.pow(1 - k, 1.15);
        it.u.uDissolve.value = k * 0.5;
        it.hu.uOpacity.value = attack * Math.pow(1 - k, 1.3);
        it.hu.uDissolve.value = k * 0.55;
        if (it.helix.visible) it.helix.rotation.y += dt * 11;
      }
      // Arc bolts
      for (const it of bolts) if (it.active) {
        it.age += dt; if (it.age >= it.life) { put(it); continue; }
        it.u.uOpacity.value = 1 - it.age / it.life; it.u.uTime.value += dt;
      }
      // rings
      for (let i = 0; i < rings.length; i++) {
        const it = rings[i]; if (!it.active) continue;
        it.age += dt; if (it.age >= it.life) { put(it); continue; }
        const k = it.age / it.life, e = easeOutCubic(k);
        const r = lerp(it.r0, it.r1, e);
        it.mesh.scale.set(r, r, r * it.scaleZ);
        it.u.uTime.value += dt;
        it.u.uOpacity.value = Math.min(1, it.age * 24) * Math.pow(1 - k, 0.9);
        it.u.uDissolve.value = k * 0.55;
      }
      // domes
      for (let i = 0; i < domes.length; i++) {
        const it = domes[i]; if (!it.active) continue;
        it.age += dt; if (it.age >= it.life) { put(it); continue; }
        const k = it.age / it.life, e = easeOutCubic(k);
        it.mesh.scale.setScalar(lerp(it.r0, it.r1, e));
        it.u.uTime.value += dt;
        if (it.sizeAuto) continue; // shield domes are driven directly by shield()
        it.u.uOpacity.value = Math.min(1, it.age * 22) * Math.pow(1 - k, 1.25) * it.baseOpacity;
        it.u.uDissolve.value = k * k * 0.85;
        it.u.uHdr.value = it.hdrBase * (0.85 + 0.35 * (1 - k));
      }
      // lights
      for (let i = 0; i < lights.length; i++) {
        const it = lights[i]; if (!it.active) continue;
        it.age += dt; if (it.age >= it.life) { it.light.intensity = 0; put(it); continue; }
        const k = it.age / it.life;
        it.light.intensity = it.peak * (1 - k) * (1 - k);
      }

      // sparks
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i]; s.age += dt;
        if (s.age >= s.life) {
          sparkMesh.setMatrixAt(s.slot, ZERO_M); tmpCol.setRGB(0, 0, 0); sparkMesh.setColorAt(s.slot, tmpCol);
          sparkFree.push(s.slot); sparks[i] = sparks[sparks.length - 1]; sparks.pop();
          continue;
        }
        s.vy -= s.grav * dt; const dr = Math.exp(-s.drag * dt); s.vx *= dr; s.vy *= dr; s.vz *= dr;
        s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
        if (s.bounce > 0 && s.y < s.floor && s.vy < 0) { s.y = s.floor; s.vy = -s.vy * s.bounce; s.vx *= 0.68; s.vz *= 0.68; }
        const k = s.age / s.life;
        const size = lerp(s.s0, s.s1, k) * Math.min(1, s.age * 36);
        const fade = Math.pow(1 - k, 1.5);
        s.rot += s.spin * dt;
        tmpQ.copy(camQuat); tmpQ2.setFromAxisAngle(ZAXIS, s.rot); tmpQ.multiply(tmpQ2);
        tmpS.set(size, size, size); tmpA.set(s.x, s.y, s.z);
        tmpM.compose(tmpA, tmpQ, tmpS); sparkMesh.setMatrixAt(s.slot, tmpM);
        tmpCol.setRGB(s.r * fade, s.g * fade, s.b * fade); sparkMesh.setColorAt(s.slot, tmpCol);
      }
      // smoke
      for (let i = smoke.length - 1; i >= 0; i--) {
        const s = smoke[i]; s.age += dt;
        if (s.age >= s.life) {
          smokeMesh.setMatrixAt(s.slot, ZERO_M); tmpCol.setRGB(0, 0, 0); smokeMesh.setColorAt(s.slot, tmpCol);
          smokeFree.push(s.slot); smoke[i] = smoke[smoke.length - 1]; smoke.pop();
          continue;
        }
        const dr = Math.exp(-s.drag * dt); s.vx *= dr; s.vz *= dr; s.vy = s.vy * dr + s.rise * dt;
        s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt; s.rot += s.spin * dt;
        const k = s.age / s.life;
        const size = lerp(s.s0, s.s1, easeOutCubic(k));
        const fade = Math.min(1, s.age * 14) * Math.pow(1 - k, 1.25);
        const mixK = clamp((k - 0.06) / 0.4, 0, 1);
        const r = lerp(s.hr, s.cr, mixK) * fade, g = lerp(s.hg, s.cg, mixK) * fade, b = lerp(s.hb, s.cb, mixK) * fade;
        tmpQ.copy(camQuat); tmpQ2.setFromAxisAngle(ZAXIS, s.rot); tmpQ.multiply(tmpQ2);
        tmpS.set(size, size, size); tmpA.set(s.x, s.y, s.z);
        tmpM.compose(tmpA, tmpQ, tmpS); smokeMesh.setMatrixAt(s.slot, tmpM);
        tmpCol.setRGB(r, g, b); smokeMesh.setColorAt(s.slot, tmpCol);
      }
      // shards
      for (let i = shards.length - 1; i >= 0; i--) {
        const s = shards[i]; s.age += dt;
        if (s.age >= s.life) {
          shardMesh.setMatrixAt(s.slot, ZERO_M); tmpCol.setRGB(0, 0, 0); shardMesh.setColorAt(s.slot, tmpCol);
          shardFree.push(s.slot); shards[i] = shards[shards.length - 1]; shards.pop();
          continue;
        }
        s.vy -= gravity * dt;
        s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
        if (s.y < s.floor && s.vy < 0) { s.y = s.floor; s.vy = -s.vy * 0.38; s.vx *= 0.62; s.vz *= 0.62; s.sx *= 0.6; s.sy *= 0.6; s.sz *= 0.6; }
        s.rx += s.sx * dt; s.ry += s.sy * dt; s.rz += s.sz * dt;
        const k = s.age / s.life;
        const size = s.size * (1 - k * 0.35) * Math.min(1, s.age * 30);
        tmpEuler.set(s.rx, s.ry, s.rz); tmpQ.setFromEuler(tmpEuler);
        tmpS.set(size, size, size); tmpA.set(s.x, s.y, s.z);
        tmpM.compose(tmpA, tmpQ, tmpS); shardMesh.setMatrixAt(s.slot, tmpM);
        const fade = 1 - Math.pow(k, 3) * 0.85;
        tmpCol.setRGB(s.r * fade, s.g * fade, s.b * fade); shardMesh.setColorAt(s.slot, tmpCol);
      }
      sparkMesh.instanceMatrix.needsUpdate = true; sparkMesh.instanceColor.needsUpdate = true;
      smokeMesh.instanceMatrix.needsUpdate = true; smokeMesh.instanceColor.needsUpdate = true;
      shardMesh.instanceMatrix.needsUpdate = true; shardMesh.instanceColor.needsUpdate = true;
    }

    function applyShake(cam) {
      cam.position.x += shake.x; cam.position.y += shake.y; cam.rotation.z += shake.r;
    }

    function clear() {
      for (const it of orbs) { if (it.follow) { it.follow = null; it.age = it.life = 1; } put(it); }
      for (const it of beams) put(it);
      for (const it of bolts) put(it);
      for (const it of rings) put(it);
      for (const it of domes) put(it);
      for (const it of lights) { it.light.intensity = 0; put(it); }
      for (const [r, rec] of rocketTrails) { if (rec.trail) put(rec.trail); if (rec.orb) { rec.orb.follow = null; put(rec.orb); } }
      rocketTrails.clear();
      for (const [, rec] of shields) if (rec.dome) put(rec.dome);
      shields.clear();
      for (const s of sparks) { sparkMesh.setMatrixAt(s.slot, ZERO_M); tmpCol.setRGB(0, 0, 0); sparkMesh.setColorAt(s.slot, tmpCol); sparkFree.push(s.slot); }
      for (const s of smoke) { smokeMesh.setMatrixAt(s.slot, ZERO_M); tmpCol.setRGB(0, 0, 0); smokeMesh.setColorAt(s.slot, tmpCol); smokeFree.push(s.slot); }
      for (const s of shards) { shardMesh.setMatrixAt(s.slot, ZERO_M); tmpCol.setRGB(0, 0, 0); shardMesh.setColorAt(s.slot, tmpCol); shardFree.push(s.slot); }
      sparks.length = 0; smoke.length = 0; shards.length = 0;
      sparkMesh.instanceMatrix.needsUpdate = smokeMesh.instanceMatrix.needsUpdate = shardMesh.instanceMatrix.needsUpdate = true;
      sparkMesh.instanceColor.needsUpdate = smokeMesh.instanceColor.needsUpdate = shardMesh.instanceColor.needsUpdate = true;
      post.shockS = 0; post.shockP = 1; post.impact = 0; post.wash.w = 0; post.bloomPulse = 0; post.trauma = 0;
      shake.x = shake.y = shake.r = 0;
    }

    resize();

    return {
      root, resize, render, warmUp, update, clear, applyShake,
      shotFx, bounceFx, damageFx, explosion, fragBurst, jumpFx, padFx, pickupFx, respawnFx, shield, syncRockets,
      setReducedMotion(v) { post.reducedMotion = !!v; if (post.reducedMotion) post.impact = 0; },
      seed(n) { const r = makeRng(n); for (let i = 0; i < 8; i++) rand(); },
      get post() { return post; },
    };
  }

  root.VFXLibrary = { create: createVFX, makeRng: makeRng };
})(typeof globalThis !== "undefined" ? globalThis : this);

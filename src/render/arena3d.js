import * as THREE from '../../vendor/three.module.js';
import { createAgentUnit } from './unitFactory.js';
import { VfxSystem } from './vfxSystem.js';
import { disposeObject3D, invalidateTextureCache } from './materials.js';

function createCyberSkyTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0.0, '#02040d');
  g.addColorStop(0.32, '#070f2b');
  g.addColorStop(0.50, '#112255');
  g.addColorStop(0.57, '#0f3666');
  g.addColorStop(0.65, '#1d144a');
  g.addColorStop(0.80, '#070a1c');
  g.addColorStop(1.0, '#02040a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle aurora glow bands near horizon
  const aurora1 = ctx.createRadialGradient(140, 270, 10, 140, 270, 170);
  aurora1.addColorStop(0, 'rgba(0, 240, 255, 0.24)');
  aurora1.addColorStop(1, 'rgba(0, 240, 255, 0)');
  ctx.fillStyle = aurora1;
  ctx.fillRect(0, 0, 512, 512);

  const aurora2 = ctx.createRadialGradient(380, 260, 10, 380, 260, 185);
  aurora2.addColorStop(0, 'rgba(168, 85, 247, 0.26)');
  aurora2.addColorStop(1, 'rgba(168, 85, 247, 0)');
  ctx.fillStyle = aurora2;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle horizontal cyber scanlines on sky horizon
  ctx.fillStyle = 'rgba(56, 189, 248, 0.06)';
  for (let y = 210; y < 320; y += 6) {
    ctx.fillRect(0, y, 512, 1);
  }

  // Stars in upper dome
  for (let i = 0; i < 180; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 240;
    const r = Math.random() * 1.4 + 0.3;
    ctx.fillStyle = i % 5 === 0 ? 'rgba(0,240,255,0.85)' : 'rgba(226,232,240,0.65)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFloorHoloTexture() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 1024;
  const ctx = c.getContext('2d');
  const cx = 512, cy = 512;

  ctx.clearRect(0, 0, 1024, 1024);

  // Concentric segmented cyber arcs
  const drawArc = (r, lw, col, segments, gap) => {
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    const step = (Math.PI * 2) / segments;
    for (let i = 0; i < segments; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, i * step + gap, (i + 1) * step - gap);
      ctx.stroke();
    }
  };

  drawArc(480, 6, 'rgba(0, 240, 255, 0.78)', 8, 0.06);
  drawArc(450, 2, 'rgba(59, 130, 246, 0.45)', 32, 0.04);
  drawArc(375, 4, 'rgba(168, 85, 247, 0.55)', 6, 0.14);
  drawArc(310, 2.5, 'rgba(0, 240, 255, 0.40)', 24, 0.05);
  drawArc(225, 5, 'rgba(56, 189, 248, 0.65)', 4, 0.18);
  drawArc(145, 3, 'rgba(0, 240, 255, 0.75)', 12, 0.08);

  // Precision radial degree ticks
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const major = i % 6 === 0;
    const r0 = major ? 408 : 422;
    const r1 = 442;
    ctx.strokeStyle = major ? 'rgba(0, 240, 255, 0.8)' : 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = major ? 3 : 1.5;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }

  // Inner hexagon emblem
  ctx.strokeStyle = 'rgba(0, 240, 255, 0.65)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  for (let i = 0; i <= 6; i++) {
    const a = (i / 6) * Math.PI * 2 - Math.PI / 6;
    const x = cx + Math.cos(a) * 115;
    const y = cy + Math.sin(a) * 115;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Radial circuit traces
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.28)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 150, cy + Math.sin(a) * 150);
    ctx.lineTo(cx + Math.cos(a) * 475, cy + Math.sin(a) * 475);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Arena3D {
  constructor(canvas) {
    this.canvas = canvas;
    this.isMobile = /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth <= 860;
    this.isPortrait = window.innerHeight > window.innerWidth;
    this.lastPreset = 'IDLE_BATTLE';
    this.lastPresetSide = 'player';
    this.isWebGLReady = false;
    this.polarOrbitActive = false;
    this.polarOrbitDir = 1;

    try {
      this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.isMobile || window.devicePixelRatio < 2, alpha: false, powerPreference: 'high-performance' });
      const gl = this.renderer.getContext?.();
      if (!gl || gl.isContextLost?.()) {
        throw new Error('WebGL context unavailable');
      }
    } catch (err) {
      this.isWebGLReady = false;
      throw new Error(`Arena3D WebGL initialization failed: ${err?.message || err}`);
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.isMobile ? 1.5 : 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.22;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x040712);
    this.scene.fog = new THREE.FogExp2(0x060b1d, 0.0175);

    this.camera = new THREE.PerspectiveCamera(44, 16 / 9, 0.1, 140);
    this.camPosTarget = new THREE.Vector3(-6.5, 3.8, 7.4);
    this.camLookTarget = new THREE.Vector3(0.2, 0.45, -0.3);
    this.camLookCurrent = this.camLookTarget.clone();
    this.camFovTarget = 43;
    this.camera.position.copy(this.camPosTarget);

    this.vfx = new VfxSystem(this.scene);
    this.units = { player: null, enemy: null };
    this.positions = {
      player: new THREE.Vector3(-2.6, 0, 2.0),
      enemy: new THREE.Vector3(2.6, 0, -2.0)
    };

    this.mode = 'battle';
    this.previewUnit = null;
    this.previewAngle = 0.25;
    this.previewDragging = false;
    this.previewLastX = 0;

    this.shakeAmp = 0;
    this.shakeDecay = 0;
    this.hitstopTimer = 0;
    this.timeScale = 1.0;
    this.vfxSpeedMult = 1.0;
    this.dimTarget = 1.0;
    this.ultPulse = 0;

    // Animated stage references
    this.holoFloorMesh = null;
    this.orbitalRing1 = null;
    this.orbitalRing2 = null;
    this.reactorRings = [];
    this.towerSlits = [];
    this.skyBeams = [];
    this.dataStreams = [];
    this.distantShapes = [];

    this.clock = new THREE.Clock();
    this.elapsed = 0;
    this.unitLoadSeq = 0;
    this.rafId = null;
    this.isPaused = false;
    this.contextLost = false;

    this._buildStage();
    this._setupResize();
    this._setupPreviewDrag();
    this._setupLifecycleHandlers();
    this.isWebGLReady = true;
    this._startLoop();
  }

  _setupLifecycleHandlers() {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.isPaused = true;
        if (this.rafId !== null) {
          cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
      } else {
        this.isPaused = false;
        this.clock.getDelta();
        this._startLoop();
      }
    });

    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.isWebGLReady = false;
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    });

    this.canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.isWebGLReady = true;
      this._recoverAfterContextRestore();
    });
  }

  _recoverAfterContextRestore() {
    invalidateTextureCache();
    const texKeys = ['map', 'bumpMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap', 'aoMap', 'envMap'];
    this.scene.traverse((obj) => {
      if (!obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m) continue;
        for (const k of texKeys) {
          if (m[k]) m[k].needsUpdate = true;
        }
        m.needsUpdate = true;
      }
    });
    if (typeof this.resize === 'function') this.resize();
    this.clock.getDelta();
    this._startLoop();
    try {
      this.renderer.render(this.scene, this.camera);
    } catch {}
  }

  _startLoop() {
    if (this.rafId !== null || this.isPaused || this.contextLost) return;
    this.rafId = requestAnimationFrame(() => this._animate());
  }

  _buildStage() {
    // 0. Cyber Aurora Sky Dome
    const skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(56, 32, 20),
      new THREE.MeshBasicMaterial({ map: createCyberSkyTexture(), side: THREE.BackSide, fog: false })
    );
    this.scene.add(skyDome);

    // 1. Studio + Cyber Arena Lighting
    this.hemiLight = new THREE.HemisphereLight(0x9be7ff, 0x161b33, 1.25);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xf0f9ff, 1.85);
    this.keyLight.position.set(6, 13, 8);
    this.keyLight.castShadow = true;
    const shadowRes = this.isMobile ? 512 : 1024;
    this.keyLight.shadow.mapSize.set(shadowRes, shadowRes);
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 34;
    this.keyLight.shadow.camera.left = -10;
    this.keyLight.shadow.camera.right = 10;
    this.keyLight.shadow.camera.top = 10;
    this.keyLight.shadow.camera.bottom = -10;
    this.scene.add(this.keyLight);

    const cyanRim = new THREE.DirectionalLight(0x00f0ff, 1.15);
    cyanRim.position.set(-10, 6, -8);
    this.scene.add(cyanRim);

    const violetRim = new THREE.DirectionalLight(0xa855f7, 0.95);
    violetRim.position.set(10, 5, -9);
    this.scene.add(violetRim);

    this.centerLight = new THREE.PointLight(0x00f0ff, 1.6, 22);
    this.centerLight.position.set(0, 4.8, 0);
    this.scene.add(this.centerLight);

    // 2. Multi-Tiered Floating Protocol Deck
    const mainDeck = new THREE.Mesh(
      new THREE.CylinderGeometry(8.5, 9.2, 0.46, 64),
      new THREE.MeshStandardMaterial({ color: 0x0b1224, roughness: 0.28, metalness: 0.72 })
    );
    mainDeck.position.y = -0.23;
    mainDeck.receiveShadow = true;
    this.scene.add(mainDeck);

    const subDeck = new THREE.Mesh(
      new THREE.CylinderGeometry(9.5, 7.6, 0.55, 32),
      new THREE.MeshStandardMaterial({ color: 0x070d1c, roughness: 0.38, metalness: 0.8 })
    );
    subDeck.position.y = -0.72;
    this.scene.add(subDeck);

    // Rotating central hologram rune decal
    this.holoFloorMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(16.6, 16.6),
      new THREE.MeshBasicMaterial({
        map: createFloorHoloTexture(),
        transparent: true,
        opacity: 0.92,
        depthWrite: false
      })
    );
    this.holoFloorMesh.rotation.x = -Math.PI / 2;
    this.holoFloorMesh.position.y = 0.012;
    this.scene.add(this.holoFloorMesh);

    // Subtle polar grid overlay
    const grid = new THREE.PolarGridHelper(8.4, 16, 6, 64, 0x00f0ff, 0x172554);
    grid.position.y = 0.008;
    grid.material.transparent = true;
    grid.material.opacity = 0.38;
    this.scene.add(grid);

    // Double Neon Deck Rim
    const outerRim = new THREE.Mesh(
      new THREE.TorusGeometry(8.55, 0.08, 12, 96),
      new THREE.MeshStandardMaterial({ color: 0x00f0ff, emissive: 0x00f0ff, emissiveIntensity: 1.9 })
    );
    outerRim.rotation.x = Math.PI / 2;
    outerRim.position.y = 0.03;
    this.scene.add(outerRim);

    const outerRim2 = new THREE.Mesh(
      new THREE.TorusGeometry(9.2, 0.045, 10, 96),
      new THREE.MeshStandardMaterial({ color: 0xa855f7, emissive: 0xa855f7, emissiveIntensity: 1.6 })
    );
    outerRim2.rotation.x = Math.PI / 2;
    outerRim2.position.y = -0.35;
    this.scene.add(outerRim2);

    // 8 Cantilever Edge Brackets on Deck Rim
    const bracketMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.85, roughness: 0.25 });
    const bracketGlow = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x00f0ff, emissiveIntensity: 1.8 });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const bg = new THREE.Group();
      bg.position.set(Math.cos(a) * 8.9, -0.05, Math.sin(a) * 8.9);
      bg.rotation.y = -a;
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.36, 0.72), bracketMat);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.07, 0.24), bracketGlow);
      strip.position.y = 0.19;
      bg.add(body, strip);
      this.scene.add(bg);
    }

    // Underneath Levitation Reactor Rings (3 counter-rotating rings)
    const reactorCols = [0x00f0ff, 0x3b82f6, 0xa855f7];
    for (let i = 0; i < 3; i++) {
      const r = new THREE.Mesh(
        new THREE.TorusGeometry(5.6 - i * 1.4, 0.09, 10, 48),
        new THREE.MeshStandardMaterial({ color: reactorCols[i], emissive: reactorCols[i], emissiveIntensity: 2.0 })
      );
      r.rotation.x = Math.PI / 2;
      r.position.y = -1.25 - i * 0.65;
      this.scene.add(r);
      this.reactorRings.push(r);
    }

    // 3. 8 Monumental Cyber Monolith Towers (+22.5° offset so center backdrop stays open for dark units!)
    const towerMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.85, roughness: 0.28 });
    const towerCount = 8;
    const towerRadius = 15.6;
    for (let i = 0; i < towerCount; i++) {
      const a = (i / towerCount) * Math.PI * 2 + Math.PI / 8;
      const h = i % 2 === 0 ? 14.5 : 11.8;
      const tg = new THREE.Group();
      tg.position.set(Math.cos(a) * towerRadius, -2.5, Math.sin(a) * towerRadius);
      tg.lookAt(0, -2.5, 0);

      // Tapered brutalist futuristic monolith
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 1.35, h, 4), towerMat);
      pillar.position.y = h / 2;
      pillar.rotation.y = Math.PI / 4;
      tg.add(pillar);

      // Floating crown cap
      const cap = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.28, 1.4), towerMat);
      cap.position.y = h + 0.55;
      tg.add(cap);

      // Vertical glowing energy slit facing arena center
      const slitCol = i % 2 === 0 ? 0x00f0ff : 0xa855f7;
      const slitMat = new THREE.MeshStandardMaterial({
        color: slitCol,
        emissive: slitCol,
        emissiveIntensity: 2.1
      });
      const slit = new THREE.Mesh(new THREE.BoxGeometry(0.16, h * 0.84, 0.18), slitMat);
      slit.position.set(0, h * 0.52, 0.72);
      tg.add(slit);
      this.towerSlits.push(slitMat);

      // Horizontal ring accent on monolith
      const ringBand = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.12, 1.72), slitMat);
      ringBand.position.y = h * 0.65;
      tg.add(ringBand);

      // Translucent Sky Searchlight Beam shooting upward
      const beamMat = new THREE.MeshBasicMaterial({
        color: slitCol,
        transparent: true,
        opacity: 0.11,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.72, 22, 12, 1, true), beamMat);
      beam.position.set(0, h + 11.2, 0);
      tg.add(beam);
      this.skyBeams.push(beamMat);

      this.scene.add(tg);
    }

    // 4. Giant Counter-Rotating Orbital Halo Rings overhead
    this.orbitalRing1 = new THREE.Group();
    this.orbitalRing1.position.y = 9.8;
    const oRing1Mesh = new THREE.Mesh(
      new THREE.TorusGeometry(15.6, 0.14, 12, 96),
      new THREE.MeshStandardMaterial({ color: 0x00f0ff, emissive: 0x00f0ff, emissiveIntensity: 1.7 })
    );
    oRing1Mesh.rotation.x = Math.PI / 2;
    this.orbitalRing1.add(oRing1Mesh);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const node = new THREE.Mesh(
        new THREE.BoxGeometry(0.95, 0.34, 0.34),
        new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0284c7, emissiveIntensity: 1.6 })
      );
      node.position.set(Math.cos(a) * 15.6, 0, Math.sin(a) * 15.6);
      node.rotation.y = -a;
      this.orbitalRing1.add(node);
    }
    this.scene.add(this.orbitalRing1);

    this.orbitalRing2 = new THREE.Group();
    this.orbitalRing2.position.y = 14.2;
    const oRing2Mesh = new THREE.Mesh(
      new THREE.TorusGeometry(20.5, 0.11, 10, 96),
      new THREE.MeshStandardMaterial({ color: 0xa855f7, emissive: 0xa855f7, emissiveIntensity: 1.6 })
    );
    oRing2Mesh.rotation.x = Math.PI / 2;
    this.orbitalRing2.add(oRing2Mesh);
    this.scene.add(this.orbitalRing2);

    // 5. Rising High-Speed Cyber Data Streams (adaptive for mobile GPU)
    const streamGeo = new THREE.BoxGeometry(0.055, 2.6, 0.055);
    const streamCount = this.isMobile ? 16 : 28;
    for (let i = 0; i < streamCount; i++) {
      const col = i % 3 === 0 ? 0x00f0ff : i % 3 === 1 ? 0x3b82f6 : 0xa855f7;
      const mat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.48 });
      const m = new THREE.Mesh(streamGeo, mat);
      const r = 10.5 + Math.random() * 14;
      const a = Math.random() * Math.PI * 2;
      const y = -3 + Math.random() * 18;
      m.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
      this.scene.add(m);
      this.dataStreams.push({ mesh: m, speed: 2.2 + Math.random() * 3.8, baseR: r, angle: a });
    }

    // 6. 6 Distant Floating Wireframe Hologram Structures
    const wireMatC = new THREE.MeshBasicMaterial({ color: 0x00f0ff, wireframe: true, transparent: true, opacity: 0.22 });
    const wireMatV = new THREE.MeshBasicMaterial({ color: 0xa855f7, wireframe: true, transparent: true, opacity: 0.22 });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.3;
      const r = 24 + (i % 2) * 5;
      const geo = i % 2 === 0 ? new THREE.OctahedronGeometry(2.1, 0) : new THREE.IcosahedronGeometry(1.8, 0);
      const mesh = new THREE.Mesh(geo, i % 2 === 0 ? wireMatC : wireMatV);
      mesh.position.set(Math.cos(a) * r, 4.5 + (i % 3) * 3.2, Math.sin(a) * r);
      this.scene.add(mesh);
      this.distantShapes.push(mesh);
    }

    // 7. Ambient Cyber Starlight Dust (adaptive for mobile GPU)
    const count = this.isMobile ? 100 : 200;
    const pts = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const r = 4.5 + Math.random() * 20;
      const a = Math.random() * Math.PI * 2;
      pts[i * 3] = Math.cos(a) * r;
      pts[i * 3 + 1] = 0.4 + Math.random() * 11;
      pts[i * 3 + 2] = Math.sin(a) * r;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    this.dust = new THREE.Points(
      pGeo,
      new THREE.PointsMaterial({ color: 0x7dd3fc, size: 0.095, transparent: true, opacity: 0.7 })
    );
    this.scene.add(this.dust);
  }

  _setupResize() {
    const resize = () => {
      const parent = this.canvas.parentElement;
      if (!parent) return;
      const w = parent.clientWidth || window.innerWidth;
      const h = parent.clientHeight || window.innerHeight;
      const aspect = w / Math.max(1, h);
      this.isPortrait = aspect < 0.92;
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
      if (this.mode === 'preview') {
        this._applyPreviewCamera();
      } else {
        this.setCameraPreset(this.lastPreset, this.lastPresetSide);
      }
    };
    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', () => setTimeout(resize, 120));
    resize();
    this.resize = resize;
  }

  _applyPreviewCamera() {
    if (this.isPortrait) {
      // Frame the 3D character head-to-toe cleanly inside the unobstructed upper-center showcase window!
      this.camPosTarget.set(0, 1.65, 6.2);
      this.camLookTarget.set(0, 0.25, 0);
      this.camFovTarget = 44;
    } else {
      this.camPosTarget.set(0, 1.75, 4.1);
      this.camLookTarget.set(0, 0.85, 0);
      this.camFovTarget = 42;
    }
  }

  _setupPreviewDrag() {
    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.mode !== 'preview') return;
      this.previewDragging = true;
      this.previewLastX = e.clientX;
      try { this.canvas.setPointerCapture(e.pointerId); } catch {}
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.previewDragging) return;
      const dx = e.clientX - this.previewLastX;
      this.previewLastX = e.clientX;
      this.previewAngle += dx * 0.013;
    });
    const endDrag = () => { this.previewDragging = false; };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
  }

  clearUnits() {
    for (const side of ['player', 'enemy']) {
      if (this.units[side]) {
        this.scene.remove(this.units[side].root);
        disposeObject3D(this.units[side].root);
        this.units[side] = null;
      }
    }
    if (this.previewUnit) {
      this.scene.remove(this.previewUnit.root);
      disposeObject3D(this.previewUnit.root);
      this.previewUnit = null;
    }
  }

  async showPreviewUnit(agent) {
    const seq = ++this.unitLoadSeq;
    this.mode = 'preview';
    this.vfx.clear();
    this.clearUnits();
    const u = await createAgentUnit(agent);
    if (seq !== this.unitLoadSeq || this.mode !== 'preview') {
      disposeObject3D(u.root);
      return null;
    }
    u.root.position.set(0, 0, 0);
    this.scene.add(u.root);
    this.previewUnit = u;
    this.previewAngle = 0.25;
    this._applyPreviewCamera();
    this.dimTarget = 1.0;
    return u;
  }

  async loadBattleUnits(playerAgent, enemyAgent) {
    const seq = ++this.unitLoadSeq;
    this.mode = 'battle';
    this.vfx.clear();
    this.clearUnits();
    const [pu, eu] = await Promise.all([
      createAgentUnit(playerAgent),
      createAgentUnit(enemyAgent)
    ]);
    if (seq !== this.unitLoadSeq || this.mode !== 'battle') {
      disposeObject3D(pu.root);
      disposeObject3D(eu.root);
      return false;
    }

    pu.root.position.copy(this.positions.player);
    pu.root.lookAt(this.positions.enemy.x, 0, this.positions.enemy.z);
    eu.root.position.copy(this.positions.enemy);
    eu.root.lookAt(this.positions.player.x, 0, this.positions.player.z);

    this.scene.add(pu.root, eu.root);
    this.units.player = pu;
    this.units.enemy = eu;
    this.setCameraPreset('IDLE_BATTLE');
    this.dimTarget = 1.0;
    return true;
  }

  async swapBattleUnit(side, agent) {
    const seq = this.unitLoadSeq;
    const u = await createAgentUnit(agent);
    if (seq !== this.unitLoadSeq || this.mode !== 'battle') {
      disposeObject3D(u.root);
      return null;
    }
    if (this.units[side]) {
      this.scene.remove(this.units[side].root);
      disposeObject3D(this.units[side].root);
    }
    const pos = this.positions[side];
    const opp = this.positions[side === 'player' ? 'enemy' : 'player'];
    u.root.position.copy(pos);
    u.root.lookAt(opp.x, 0, opp.z);
    this.scene.add(u.root);
    this.units[side] = u;
    u.playMotion('cast', 0.45);
    const worldPos = this.getSocketWorldPos(side, 'center');
    this.vfx.playSkillVfx('BUFF_AURA', agent.type, worldPos, worldPos, this.vfxSpeedMult);
    return u;
  }

  setVfxSpeed(mult) {
    this.vfxSpeedMult = Math.max(0.5, Number(mult) || 1);
  }

  playTeamSynergyVfx(side, colorHex, glowHex) {
    const unit = this.units?.[side];
    const pos = unit
      ? this.getSocketWorldPos(side, 'center')
      : (this.positions?.[side]?.clone().setY(0.82) || new THREE.Vector3(0, 0.82, 0));
    if (unit && typeof unit.playMotion === 'function') {
      unit.playMotion('cast', 0.52);
    }
    return this.vfx.playTeamSynergyVfx(pos, colorHex, glowHex, this.vfxSpeedMult || 1.0);
  }

  playPluginInstallVfx(side, colorHex = 0x38bdf8) {
    const unit = this.units?.[side];
    const pos = unit
      ? this.getSocketWorldPos(side, 'center')
      : (this.positions?.[side]?.clone().setY(0.85) || new THREE.Vector3(0, 0.85, 0));
    const sp = Math.max(0.5, this.vfxSpeedMult || 1.0);
    if (unit && typeof unit.playMotion === 'function') {
      unit.playMotion('cast', 0.48 / sp);
    }
    this.triggerShake(0.11, 0.22);
    return this.vfx.playPluginInstallVfx(pos, colorHex, sp);
  }

  playSkillVfx(archetype, typeId, startPos, targetPos, speedScaleOrOpts = null, maybeOpts = null) {
    const defaultSpeed = this.vfxSpeedMult || 1.0;
    if (speedScaleOrOpts && typeof speedScaleOrOpts === 'object') {
      return this.vfx.playSkillVfx(archetype, typeId, startPos, targetPos, {
        speedScale: defaultSpeed,
        ...speedScaleOrOpts
      });
    }
    const speed = speedScaleOrOpts !== null && speedScaleOrOpts !== undefined
      ? speedScaleOrOpts
      : defaultSpeed;
    return this.vfx.playSkillVfx(archetype, typeId, startPos, targetPos, speed, maybeOpts);
  }

  setCameraPreset(preset, side = 'player') {
    const prevPreset = this.lastPreset;
    this.lastPreset = preset;
    this.lastPresetSide = side;
    if (
      (prevPreset === 'IDLE_BATTLE' && preset === 'IDLE_BATTLE_P2') ||
      (prevPreset === 'IDLE_BATTLE_P2' && preset === 'IDLE_BATTLE')
    ) {
      this.polarOrbitActive = true;
      this.polarOrbitDir = preset === 'IDLE_BATTLE_P2' ? 1 : -1;
    } else if (preset !== 'IDLE_BATTLE' && preset !== 'IDLE_BATTLE_P2') {
      this.polarOrbitActive = false;
    }
    const mob = this.isPortrait;
    const shortLand = !mob && window.innerHeight <= 520;

    if (preset === 'IDLE_BATTLE') {
      if (mob) {
        this.camPosTarget.set(-7.1, 5.5, 11.6);
        this.camLookTarget.set(0.0, 0.2, -0.15);
        this.camFovTarget = 56;
      } else if (shortLand) {
        this.camPosTarget.set(-7.4, 4.1, 8.6);
        this.camLookTarget.set(0.2, 0.55, -0.3);
        this.camFovTarget = 46;
      } else {
        this.camPosTarget.set(-6.5, 3.8, 7.4);
        this.camLookTarget.set(0.2, 0.45, -0.3);
        this.camFovTarget = 43;
      }
      this.dimTarget = 1.0;
      this.ultPulse = 0;
    } else if (preset === 'IDLE_BATTLE_P2') {
      if (mob) {
        this.camPosTarget.set(7.1, 5.5, -11.6);
        this.camLookTarget.set(0.0, 0.2, 0.15);
        this.camFovTarget = 56;
      } else if (shortLand) {
        this.camPosTarget.set(7.4, 4.1, -8.6);
        this.camLookTarget.set(-0.2, 0.55, 0.3);
        this.camFovTarget = 46;
      } else {
        this.camPosTarget.set(6.5, 3.8, -7.4);
        this.camLookTarget.set(-0.2, 0.45, 0.3);
        this.camFovTarget = 43;
      }
      this.dimTarget = 1.0;
      this.ultPulse = 0;
    } else if (preset === 'CAST_ZOOM') {
      const p = this.positions[side];
      const sign = side === 'player' ? 1 : -1;
      const dist = mob ? 1.48 : shortLand ? 1.18 : 1.0;
      this.camPosTarget.set(p.x - sign * 2.2 * dist, 2.0 + (mob ? 0.45 : 0), p.z + sign * 3.1 * dist);
      this.camLookTarget.set(p.x, 0.9, p.z);
      this.camFovTarget = mob ? 50 : shortLand ? 42 : 38;
    } else if (preset === 'IMPACT_CAM') {
      const p = this.positions[side];
      const sign = side === 'enemy' ? 1 : -1;
      const dist = mob ? 1.48 : shortLand ? 1.18 : 1.0;
      this.camPosTarget.set(p.x - sign * 2.5 * dist, 2.2 + (mob ? 0.45 : 0), p.z + sign * 3.3 * dist);
      this.camLookTarget.set(p.x, 0.85, p.z);
      this.camFovTarget = mob ? 52 : shortLand ? 44 : 42;
    } else if (preset === 'ULT_SWEEP') {
      this.camPosTarget.set(0.4, mob ? 3.4 : 2.6, mob ? 10.4 : shortLand ? 8.2 : 7.2);
      this.camLookTarget.set(0, 0.95, 0);
      this.camFovTarget = mob ? 50 : 37;
      this.dimTarget = 0.42;
      this.ultPulse = 1.0;
    } else if (preset === 'VICTORY') {
      // Position camera IN FRONT of the winner (along its facing vector toward opponent) so we see its face!
      const p = this.positions[side];
      const opp = this.positions[side === 'player' ? 'enemy' : 'player'];
      const fwd = new THREE.Vector3().subVectors(opp, p).setY(0).normalize();
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
      const dist = mob ? 4.9 : shortLand ? 4.2 : 3.6;
      this.camPosTarget.set(
        p.x + fwd.x * dist + right.x * 0.75,
        mob ? 2.1 : 1.85,
        p.z + fwd.z * dist + right.z * 0.75
      );
      this.camLookTarget.set(p.x, 0.88, p.z);
      this.camFovTarget = mob ? 48 : 40;
      this.dimTarget = 1.0;
      this.ultPulse = 0;
    }
  }

  triggerShake(amp = 0.16, duration = 0.28) {
    this.shakeAmp = Math.max(this.shakeAmp, amp);
    this.shakeDecay = amp / Math.max(0.05, duration);
  }

  triggerHitstop(seconds = 0.08) {
    this.hitstopTimer = Math.max(this.hitstopTimer, seconds);
  }

  setTimeScale(scale) {
    this.timeScale = scale;
  }

  getSocketWorldPos(side, socketName = 'center') {
    const u = this.units[side];
    if (!u) return new THREE.Vector3();
    const v = new THREE.Vector3();
    u.sockets[socketName].getWorldPosition(v);
    return v;
  }

  projectToScreen(side, socketName = 'top') {
    const pos = this.getSocketWorldPos(side, socketName);
    pos.project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    // Guard against points behind camera frustum (pos.z > 1) inverting screen coordinates
    if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y) || pos.z > 1) {
      return {
        x: side === 'player' ? rect.width * 0.30 : rect.width * 0.70,
        y: rect.height * 0.42
      };
    }
    return {
      x: (pos.x * 0.5 + 0.5) * rect.width,
      y: (-pos.y * 0.5 + 0.5) * rect.height
    };
  }

  _animate() {
    this.rafId = null;
    if (this.isPaused || this.contextLost) return;
    this.rafId = requestAnimationFrame(() => this._animate());
    const rawDt = Math.min(0.05, this.clock.getDelta());

    if (this.hitstopTimer > 0) {
      this.hitstopTimer -= rawDt;
      this.renderer.render(this.scene, this.camera);
      return;
    }

    const dt = rawDt * this.timeScale;
    this.elapsed += dt;

    // Smooth lighting dim + cyber glow surge on Ultimate
    this.keyLight.intensity = THREE.MathUtils.lerp(this.keyLight.intensity, 1.85 * this.dimTarget, rawDt * 6);
    this.hemiLight.intensity = THREE.MathUtils.lerp(this.hemiLight.intensity, 1.25 * this.dimTarget, rawDt * 6);

    const slitTarget = this.ultPulse > 0 ? 3.8 : 1.9 + Math.sin(this.elapsed * 2.2) * 0.35;
    for (const sm of this.towerSlits) sm.emissiveIntensity = slitTarget;
    const beamOp = this.ultPulse > 0 ? 0.22 : 0.10 + Math.sin(this.elapsed * 1.8) * 0.025;
    for (const bm of this.skyBeams) bm.opacity = beamOp;

    // Animate grand colosseum elements
    if (this.holoFloorMesh) this.holoFloorMesh.rotation.z = this.elapsed * 0.12;
    if (this.orbitalRing1) this.orbitalRing1.rotation.y = this.elapsed * 0.14;
    if (this.orbitalRing2) this.orbitalRing2.rotation.y = -this.elapsed * 0.09;
    this.reactorRings.forEach((r, i) => {
      r.rotation.z = this.elapsed * (i % 2 === 0 ? 0.8 : -1.1);
    });
    for (const ds of this.dataStreams) {
      ds.mesh.position.y += ds.speed * dt;
      if (ds.mesh.position.y > 17) ds.mesh.position.y = -3.5;
    }
    this.distantShapes.forEach((sh, i) => {
      sh.rotation.x = this.elapsed * (0.18 + i * 0.04);
      sh.rotation.y = this.elapsed * (0.24 - i * 0.03);
    });
    this.dust.rotation.y = this.elapsed * 0.035;

    // Update units
    if (this.mode === 'preview' && this.previewUnit) {
      if (!this.previewDragging) this.previewAngle += rawDt * 0.45;
      this.previewUnit.root.rotation.y = this.previewAngle;
      this.previewUnit.update(this.elapsed, rawDt);
    } else {
      if (this.units.player) this.units.player.update(this.elapsed, dt);
      if (this.units.enemy) this.units.enemy.update(this.elapsed, dt);
    }

    this.vfx.update(dt * this.vfxSpeedMult);

    // Smooth camera damp + subtle idle breathing + shake
    const lerpSpeed = Math.min(1, rawDt * 5.2);
    const breathX = this.mode === 'battle' ? Math.sin(this.elapsed * 0.55) * 0.25 : 0;
    const breathY = this.mode === 'battle' ? Math.cos(this.elapsed * 0.45) * 0.12 : 0;
    const desiredPos = this.camPosTarget.clone();
    desiredPos.x += breathX;
    desiredPos.y += breathY;

    if (this.polarOrbitActive && this.mode === 'battle') {
      const curR = Math.hypot(this.camera.position.x, this.camera.position.z);
      const tgtR = Math.hypot(desiredPos.x, desiredPos.z);
      const curTheta = Math.atan2(this.camera.position.z, this.camera.position.x);
      const tgtTheta = Math.atan2(desiredPos.z, desiredPos.x);
      let dTheta = tgtTheta - curTheta;
      while (dTheta > Math.PI) dTheta -= Math.PI * 2;
      while (dTheta < -Math.PI) dTheta += Math.PI * 2;
      if (Math.abs(Math.abs(dTheta) - Math.PI) < 0.08) {
        dTheta = this.polarOrbitDir * Math.PI;
      }
      const nextR = THREE.MathUtils.lerp(curR, tgtR, lerpSpeed);
      const nextTheta = curTheta + dTheta * lerpSpeed;
      const nextY = THREE.MathUtils.lerp(this.camera.position.y, desiredPos.y, lerpSpeed);
      this.camera.position.set(Math.cos(nextTheta) * nextR, nextY, Math.sin(nextTheta) * nextR);
      if (Math.abs(dTheta) < 0.015 && Math.abs(tgtR - curR) < 0.08) {
        this.polarOrbitActive = false;
      }
    } else {
      this.camera.position.lerp(desiredPos, lerpSpeed);
    }
    this.camLookCurrent.lerp(this.camLookTarget, lerpSpeed);

    if (Math.abs(this.camera.fov - this.camFovTarget) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, this.camFovTarget, lerpSpeed);
      this.camera.updateProjectionMatrix();
    }

    if (this.shakeAmp > 0) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeAmp;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeAmp;
      this.shakeAmp = Math.max(0, this.shakeAmp - this.shakeDecay * rawDt);
    }

    this.camera.lookAt(this.camLookCurrent);
    this.renderer.render(this.scene, this.camera);
  }
}

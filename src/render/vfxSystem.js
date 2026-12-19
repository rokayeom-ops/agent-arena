import * as THREE from '../../vendor/three.module.js';
import { TYPES } from '../data/types.js';
import { neonMat, glassMat, disposeObject3D } from './materials.js';

// Shared reusable unit geometries (marked shared so disposeObject3D never destroys them)
let sharedGeos = null;

function markShared(geo) {
  geo.userData = { ...(geo.userData || {}), shared: true };
  return geo;
}

function getSharedGeos() {
  if (sharedGeos) return sharedGeos;
  sharedGeos = {
    unitSphere: markShared(new THREE.SphereGeometry(1, 18, 14)),
    unitOcta: markShared(new THREE.OctahedronGeometry(1, 0)),
    unitOctaDetail: markShared(new THREE.OctahedronGeometry(1, 1)),
    unitIco: markShared(new THREE.IcosahedronGeometry(1, 1)),
    unitBox: markShared(new THREE.BoxGeometry(1, 1, 1)),
    unitPlane: markShared(new THREE.PlaneGeometry(1, 1)),
    unitRing: markShared(new THREE.RingGeometry(0.75, 1.0, 28)),
    unitCyl: markShared(new THREE.CylinderGeometry(1, 1, 1, 14)),
    unitCylOpen: markShared(new THREE.CylinderGeometry(1, 1, 1, 24, 1, true)),
    unitTaperOpen: markShared(new THREE.CylinderGeometry(1, 0.39, 1, 24, 1, true)),
    torusThin: markShared(new THREE.TorusGeometry(1, 0.095, 10, 32)),
    torusMed: markShared(new THREE.TorusGeometry(1, 0.14, 12, 36)),
    slashArc: markShared(new THREE.TorusGeometry(1, 0.068, 8, 24, Math.PI * 0.78))
  };
  return sharedGeos;
}

export class VfxSystem {
  constructor(scene) {
    this.scene = scene;
    this.activeEffects = [];
    this.scheduledBursts = [];
    this.geos = getSharedGeos();
  }

  clear() {
    for (const fx of this.activeEffects) {
      this.scene.remove(fx.group);
      disposeObject3D(fx.group);
    }
    this.activeEffects = [];
    this.scheduledBursts = [];
  }

  _addEffect(group, duration, onUpdate) {
    this.scene.add(group);
    this.activeEffects.push({
      group,
      elapsed: 0,
      duration,
      onUpdate
    });
  }

  _spawnBurst(pos, colorHex, count = 18, speed = 4.2, size = 0.09, duration = 0.55) {
    const g = new THREE.Group();
    const parts = [];
    const geo = this.geos.unitOcta;
    const mat = neonMat(colorHex, 2.2);
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(pos);
      m.scale.setScalar(size);
      const dir = new THREE.Vector3(
        (Math.random() - 0.5) * 2,
        Math.random() * 1.4 - 0.2,
        (Math.random() - 0.5) * 2
      ).normalize();
      parts.push({ mesh: m, vel: dir.multiplyScalar(speed * (0.5 + Math.random() * 0.7)) });
      g.add(m);
    }
    this._addEffect(g, duration, (p, dt) => {
      for (const pt of parts) {
        pt.mesh.position.addScaledVector(pt.vel, dt);
        pt.vel.y -= 5.2 * dt;
        pt.mesh.rotation.x += 7 * dt;
        pt.mesh.rotation.y += 5 * dt;
        pt.mesh.scale.setScalar(Math.max(0.005, size * (1 - p)));
      }
    });
  }

  _spawnSlashArc(pos, colorHex, glowHex, angleSpec, duration = 0.28) {
    const g = new THREE.Group();
    g.position.copy(pos);
    g.rotation.set(angleSpec.rx, angleSpec.ry, angleSpec.rz);

    const outerMat = neonMat(colorHex, 2.6);
    outerMat.transparent = true;
    outerMat.opacity = 0.96;
    const outerArc = new THREE.Mesh(this.geos.slashArc, outerMat);
    outerArc.scale.setScalar(0.85);

    const innerMat = neonMat(glowHex, 2.9);
    innerMat.transparent = true;
    innerMat.opacity = 1.0;
    const innerArc = new THREE.Mesh(this.geos.slashArc, innerMat);
    innerArc.scale.set(0.85, 0.85, 0.55);
    innerArc.rotation.z = 0.08;

    g.add(outerArc, innerArc);
    const sweepStart = -0.95;
    const sweepEnd = 0.85;
    this._addEffect(g, duration, (p) => {
      const ease = 1 - Math.pow(1 - p, 2);
      const sc = 0.7 + ease * 0.95;
      outerArc.scale.setScalar(sc);
      innerArc.scale.set(sc * 0.98, sc * 0.98, sc * 0.52);
      outerArc.rotation.z = THREE.MathUtils.lerp(sweepStart, sweepEnd, ease);
      innerArc.rotation.z = outerArc.rotation.z + 0.08;
      const alpha = p < 0.2 ? p / 0.2 : Math.max(0, 1 - (p - 0.2) / 0.8);
      outerMat.opacity = 0.96 * alpha;
      innerMat.opacity = alpha;
    });
  }

  spawnKoShatter(pos, colorHex) {
    this._spawnBurst(pos, colorHex, 34, 5.5, 0.13, 1.0);
  }

  playTeamSynergyVfx(centerPos, colorHex, glowHex, speedScale = 1.0) {
    const coreCol = colorHex ?? 0x00f0ff;
    const glowCol = glowHex ?? 0xa7f3d0;
    const safeSpeed = Math.max(0.25, Number(speedScale) || 1.0);
    const durScale = 1 / safeSpeed;
    const dur = 0.85 * durScale;
    const origin = centerPos ? centerPos.clone() : new THREE.Vector3(0, 0.82, 0);

    const g = new THREE.Group();
    g.position.copy(origin);

    // 1. 3-node orbiting prism constellation
    const nodes = [];
    const nodePositions = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (let i = 0; i < 3; i++) {
      const mat = neonMat(i === 1 ? glowCol : coreCol, 2.5);
      mat.transparent = true;
      mat.opacity = 1.0;
      const mesh = new THREE.Mesh(this.geos.unitOcta, mat);
      mesh.scale.setScalar(0.17);
      g.add(mesh);
      nodes.push({ mesh, mat, baseAngle: (i * Math.PI * 2) / 3 });
    }

    // 2. 3 neon link beams connecting the 3 nodes into a constellation triangle
    const beams = [];
    for (let i = 0; i < 3; i++) {
      const mat = neonMat(glowCol, 2.4);
      mat.transparent = true;
      mat.opacity = 0.92;
      const mesh = new THREE.Mesh(this.geos.unitCyl, mat);
      g.add(mesh);
      beams.push({ mesh, mat });
    }

    // 3. 2 expanding floor resonance torus rings (anchored at deck floor y ~ 0.05 in world space)
    const floorY = 0.05 - origin.y;
    const ringMat1 = neonMat(coreCol, 2.4);
    ringMat1.transparent = true;
    ringMat1.opacity = 0.95;
    const ring1 = new THREE.Mesh(this.geos.torusThin, ringMat1);
    ring1.rotation.x = Math.PI / 2;
    ring1.position.set(0, floorY, 0);
    g.add(ring1);

    const ringMat2 = neonMat(glowCol, 2.3);
    ringMat2.transparent = true;
    ringMat2.opacity = 0.9;
    const ring2 = new THREE.Mesh(this.geos.torusThin, ringMat2);
    ring2.rotation.x = Math.PI / 2;
    ring2.position.set(0, floorY + 0.015, 0);
    ring2.visible = false;
    g.add(ring2);

    // 4. Vertical protocol surge pillar
    const pillarMat = new THREE.MeshBasicMaterial({
      color: coreCol,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const pillar = new THREE.Mesh(this.geos.unitTaperOpen, pillarMat);
    pillar.position.set(0, 1.9 - origin.y, 0);
    g.add(pillar);

    // 5. Central convergence core flash
    const apexMat = neonMat(glowCol, 2.8);
    apexMat.transparent = true;
    apexMat.opacity = 0;
    const apexCore = new THREE.Mesh(this.geos.unitOctaDetail, apexMat);
    apexCore.scale.setScalar(0.24);
    g.add(apexCore);

    const upVec = new THREE.Vector3(0, 1, 0);
    const tmpDir = new THREE.Vector3();
    let bursted = false;

    this._addEffect(g, dur, (p) => {
      // Orbit & converge 3 prism nodes into centerPos (local 0,0,0)
      const convT = Math.min(1, p / 0.78);
      const radius = p < 0.78
        ? THREE.MathUtils.lerp(1.55, 0.14, convT * convT)
        : THREE.MathUtils.lerp(0.14, 0.02, (p - 0.78) / 0.22);
      const spin = p * Math.PI * 3.2;

      for (let i = 0; i < 3; i++) {
        const a = nodes[i].baseAngle + spin;
        const yOff = (1 - convT) * 0.55 + Math.sin(a * 2 + i) * 0.14 * (1 - convT);
        const pos = nodePositions[i];
        pos.set(Math.cos(a) * radius, yOff, Math.sin(a) * radius);
        nodes[i].mesh.position.copy(pos);
        nodes[i].mesh.rotation.y = a * 1.5;
        nodes[i].mesh.rotation.x = p * Math.PI * 2.5;
        const nodeScale = 0.17 * (p < 0.78 ? 0.85 + Math.sin(p * Math.PI) * 0.35 : Math.max(0.01, 1 - (p - 0.78) / 0.22));
        nodes[i].mesh.scale.setScalar(nodeScale);
        nodes[i].mat.opacity = p < 0.82 ? 1.0 : Math.max(0, 1 - (p - 0.82) / 0.18);
      }

      // Connect the 3 prism nodes with neon link beams
      for (let i = 0; i < 3; i++) {
        const a = nodePositions[i];
        const b = nodePositions[(i + 1) % 3];
        const beam = beams[i];
        tmpDir.subVectors(b, a);
        const len = tmpDir.length();
        if (len > 0.005 && p < 0.92) {
          beam.mesh.visible = true;
          beam.mesh.position.addVectors(a, b).multiplyScalar(0.5);
          const thick = 0.026 * Math.max(0.2, 1 - p * 0.55);
          beam.mesh.scale.set(thick, len, thick);
          beam.mesh.quaternion.setFromUnitVectors(upVec, tmpDir.divideScalar(len));
          beam.mat.opacity = 0.92 * (1 - Math.max(0, (p - 0.65) / 0.35));
        } else {
          beam.mesh.visible = false;
        }
      }

      // Expanding floor resonance rings
      ring1.scale.setScalar(0.45 * (0.4 + p * 3.6));
      ringMat1.opacity = 0.95 * (1 - p);

      if (p >= 0.14) {
        const lp2 = Math.min(1, (p - 0.14) / 0.86);
        ring2.visible = true;
        ring2.scale.setScalar(0.36 * (0.35 + lp2 * 4.1));
        ringMat2.opacity = 0.9 * (1 - lp2);
      }

      // Vertical protocol surge pillar
      const pillarXZ = 0.92 * (0.35 + Math.sin(p * Math.PI) * 0.95);
      pillar.scale.set(pillarXZ, 3.8 * (0.6 + p * 0.55), pillarXZ);
      pillar.rotation.y = p * Math.PI * 1.5;
      pillarMat.opacity = 0.46 * Math.sin(p * Math.PI);

      // Apex convergence burst
      if (p >= 0.72) {
        const ap = (p - 0.72) / 0.28;
        apexCore.scale.setScalar(0.24 * (0.4 + Math.sin(ap * Math.PI) * 2.2));
        apexCore.rotation.y = ap * Math.PI * 2;
        apexMat.opacity = Math.sin(ap * Math.PI) * 0.95;
        if (!bursted) {
          bursted = true;
          this._spawnBurst(origin, glowCol, 24, 5.2, 0.10, 0.52 * durScale);
        }
      }
    });

    return dur;
  }

  _resolveColorHex(colorHex, fallback = 0x38bdf8) {
    if (typeof colorHex === 'number' && Number.isFinite(colorHex)) return colorHex;
    if (typeof colorHex === 'string' && colorHex.trim()) {
      const parsed = Number.parseInt(colorHex.trim().replace(/^#/, ''), 16);
      if (Number.isFinite(parsed)) return parsed;
    }
    return fallback;
  }

  _spawnPluginOverclockAccent(startPos, targetPos, pluginColorHex, durScale = 1.0) {
    const accentCol = this._resolveColorHex(pluginColorHex, 0x38bdf8);
    const casterOrigin = startPos ? startPos.clone() : new THREE.Vector3(0, 0.85, 0);

    // 1. Caster overclock ring burst (reuses pooled torusThin + unitRing)
    const casterGroup = new THREE.Group();
    casterGroup.position.copy(casterOrigin);

    const ringMat = neonMat(accentCol, 2.7);
    ringMat.transparent = true;
    ringMat.opacity = 0.96;
    const outerRing = new THREE.Mesh(this.geos.torusThin, ringMat);
    outerRing.rotation.x = Math.PI / 2;
    casterGroup.add(outerRing);

    const discMat = new THREE.MeshBasicMaterial({
      color: accentCol,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const discRing = new THREE.Mesh(this.geos.unitRing, discMat);
    discRing.rotation.x = -Math.PI / 2;
    casterGroup.add(discRing);

    const casterDur = 0.42 * durScale;
    this._addEffect(casterGroup, casterDur, (p) => {
      const ease = 1 - Math.pow(1 - p, 2);
      outerRing.scale.setScalar(0.32 + ease * 1.18);
      outerRing.rotation.z = p * Math.PI * 2.4;
      ringMat.opacity = 0.96 * (1 - p);

      discRing.scale.setScalar(0.42 + ease * 1.35);
      discRing.rotation.z = -p * Math.PI * 1.8;
      discMat.opacity = 0.72 * (1 - p);
    });
    this._spawnBurst(casterOrigin, accentCol, 6, 3.3, 0.06, 0.34 * durScale);

    // 2. Target overclock lock-on ring burst (if distinct from caster)
    if (targetPos && casterOrigin.distanceToSquared(targetPos) > 0.04) {
      const targetOrigin = targetPos.clone();
      const targetGroup = new THREE.Group();
      targetGroup.position.copy(targetOrigin);

      const tRingMat = neonMat(accentCol, 2.8);
      tRingMat.transparent = true;
      tRingMat.opacity = 0.94;
      const tRing = new THREE.Mesh(this.geos.torusThin, tRingMat);
      tRing.rotation.set(Math.PI / 2 + 0.24, 0, 0);
      targetGroup.add(tRing);

      const tHaloMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      const tHalo = new THREE.Mesh(this.geos.unitRing, tHaloMat);
      tHalo.rotation.x = -Math.PI / 2;
      targetGroup.add(tHalo);

      const targetDur = 0.46 * durScale;
      this._addEffect(targetGroup, targetDur, (p) => {
        const ease = 1 - Math.pow(1 - p, 2);
        tRing.scale.setScalar(0.28 + ease * 1.38);
        tRing.rotation.z = -p * Math.PI * 3.0;
        tRingMat.opacity = 0.94 * (1 - p);

        tHalo.scale.setScalar(0.35 + ease * 1.55);
        tHaloMat.opacity = 0.65 * (1 - p);
      });
    }
  }

  playPluginInstallVfx(pos, colorHex = 0x38bdf8, speedScale = 1.0) {
    const coreCol = this._resolveColorHex(colorHex, 0x38bdf8);
    const safeSpeed = Math.max(0.25, Number(speedScale) || 1.0);
    const durScale = 1 / safeSpeed;
    const dur = 0.55 * durScale;
    const chipDur = 0.38 * durScale;
    const chipFrac = Math.min(0.95, chipDur / dur);

    const origin = pos ? pos.clone() : new THREE.Vector3(0, 0.85, 0);
    const centerY = origin.y > 0.15 ? origin.y : 0.85;
    const lockWorldPos = new THREE.Vector3(origin.x, centerY, origin.z);

    // Group anchored on fighter pedestal XZ so local y matches arena height
    const g = new THREE.Group();
    g.position.set(origin.x, 0, origin.z);

    // 1. Two counter-rotating neon circuit rings rising from pedestal (y: 0.1 -> 1.85 over 0.55s)
    const ringMat1 = neonMat(coreCol, 2.6);
    ringMat1.transparent = true;
    ringMat1.opacity = 0.96;
    const ring1 = new THREE.Mesh(this.geos.torusThin, ringMat1);
    ring1.rotation.x = Math.PI / 2;
    ring1.position.set(0, 0.1, 0);
    g.add(ring1);

    const ringMat2 = neonMat(0xffffff, 2.5);
    ringMat2.color.setHex(coreCol).lerp(new THREE.Color(0xffffff), 0.42);
    ringMat2.emissive.setHex(coreCol).lerp(new THREE.Color(0xffffff), 0.32);
    ringMat2.transparent = true;
    ringMat2.opacity = 0.92;
    const ring2 = new THREE.Mesh(this.geos.torusThin, ringMat2);
    ring2.rotation.x = Math.PI / 2 + 0.16;
    ring2.position.set(0, 0.1, 0);
    g.add(ring2);

    // Floor pedestal lock-in halo (reuses pooled unitRing)
    const floorRingMat = new THREE.MeshBasicMaterial({
      color: coreCol,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const floorRing = new THREE.Mesh(this.geos.unitRing, floorRingMat);
    floorRing.rotation.x = -Math.PI / 2;
    floorRing.position.set(0, 0.08, 0);
    g.add(floorRing);

    // 2. Four converging neon octahedral data chips flying inward from r = 1.8m to fighter center (0.38s)
    const chips = [];
    for (let i = 0; i < 4; i++) {
      const cMat = neonMat(coreCol, 2.7);
      cMat.transparent = true;
      cMat.opacity = 1.0;
      const chip = new THREE.Mesh(this.geos.unitOcta, cMat);
      chip.scale.set(0.13, 0.18, 0.13);
      g.add(chip);
      chips.push({
        mesh: chip,
        mat: cMat,
        baseAngle: (i * Math.PI) / 2 + Math.PI / 4,
        yOffset: (i % 2 === 0 ? 0.52 : 0.28)
      });
    }

    // 3. Brief vertical energy pulse column (reuses pooled unitCylOpen)
    const colMat = new THREE.MeshBasicMaterial({
      color: coreCol,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const column = new THREE.Mesh(this.geos.unitCylOpen, colMat);
    column.position.set(0, 1.15, 0);
    column.scale.set(0.55, 2.3, 0.55);
    g.add(column);

    let lockedIn = false;

    this._addEffect(g, dur, (p) => {
      // Rising counter-rotating circuit rings (y: 0.1 -> 1.85)
      const riseEase = 1 - Math.pow(1 - p, 2);
      const y1 = THREE.MathUtils.lerp(0.1, 1.85, riseEase);
      ring1.position.y = y1;
      ring1.rotation.z = p * Math.PI * 3.6;
      const r1Scale = 0.88 + Math.sin(p * Math.PI) * 0.26 - p * 0.22;
      ring1.scale.setScalar(Math.max(0.2, r1Scale));
      ringMat1.opacity = p < 0.72 ? 0.96 : Math.max(0, 0.96 * (1 - (p - 0.72) / 0.28));

      const p2 = Math.min(1, p * 1.08);
      const y2 = THREE.MathUtils.lerp(0.1, 1.85, p2 * p2 * (3 - 2 * p2));
      ring2.position.y = y2;
      ring2.rotation.z = -p * Math.PI * 4.4;
      ring2.rotation.y = p * Math.PI * 1.6;
      const r2Scale = 0.68 + Math.sin(p * Math.PI) * 0.24 - p * 0.14;
      ring2.scale.setScalar(Math.max(0.2, r2Scale));
      ringMat2.opacity = p < 0.68 ? 0.92 : Math.max(0, 0.92 * (1 - (p - 0.68) / 0.32));

      // Pedestal halo pulse
      floorRing.scale.setScalar(0.55 + riseEase * 1.25);
      floorRing.rotation.z = p * Math.PI * 2.0;
      floorRingMat.opacity = 0.78 * (1 - p);

      // Converging 4 octahedral data chips (radius 1.8m -> 0 over 0.38s)
      const convT = Math.min(1, p / chipFrac);
      if (convT < 1) {
        const accel = convT * convT;
        const radius = THREE.MathUtils.lerp(1.8, 0.05, accel);
        const swirl = convT * Math.PI * 1.35;
        for (const ch of chips) {
          const a = ch.baseAngle + swirl;
          ch.mesh.visible = true;
          ch.mesh.position.set(
            Math.cos(a) * radius,
            THREE.MathUtils.lerp(centerY + ch.yOffset, centerY, accel),
            Math.sin(a) * radius
          );
          ch.mesh.rotation.y = a * 2.2 + convT * Math.PI * 3;
          ch.mesh.rotation.x = convT * Math.PI * 2.5;
          const sc = 1.0 + Math.sin(convT * Math.PI) * 0.25;
          ch.mesh.scale.set(0.13 * sc, 0.18 * sc, 0.13 * sc);
          ch.mat.opacity = 1.0;
        }
      } else {
        for (const ch of chips) ch.mesh.visible = false;
        if (!lockedIn) {
          lockedIn = true;
          this._spawnBurst(lockWorldPos, coreCol, 18, 4.7, 0.085, 0.42 * durScale);
          this._spawnBurst(lockWorldPos, 0xffffff, 8, 3.4, 0.06, 0.28 * durScale);
        }
      }

      // Vertical energy pulse column (surges sharply on lock-in, fades cleanly)
      const basePulse = Math.sin(p * Math.PI);
      const lockBoost = p >= chipFrac ? Math.sin(((p - chipFrac) / Math.max(0.05, 1 - chipFrac)) * Math.PI) * 0.42 : 0;
      const colRadius = 0.45 + basePulse * 0.42 + lockBoost * 0.45;
      column.scale.set(colRadius, 2.25 + basePulse * 0.55, colRadius);
      column.rotation.y = p * Math.PI * 2.2;
      colMat.opacity = Math.min(0.62, basePulse * 0.34 + lockBoost * 0.55);
    });

    return dur;
  }

  playSkillVfx(archetype, typeId, startPos, targetPos, speedScaleOrOpts = 1.0, maybeOpts = null) {
    let speedScale = 1.0;
    let opts = maybeOpts && typeof maybeOpts === 'object' ? maybeOpts : {};
    if (typeof speedScaleOrOpts === 'object' && speedScaleOrOpts !== null) {
      opts = speedScaleOrOpts;
      speedScale = opts.speedScale ?? 1.0;
    } else if (speedScaleOrOpts !== undefined && speedScaleOrOpts !== null) {
      speedScale = Number(speedScaleOrOpts) || 1.0;
    }
    speedScale = Math.max(0.25, speedScale);

    const typeInfo = TYPES[typeId] || TYPES.CLOUD;
    const coreCol = typeInfo.hex;
    const glowCol = typeInfo.glowHex;
    const durScale = 1 / speedScale;

    if (opts?.pluginColorHex !== undefined && opts?.pluginColorHex !== null) {
      const isSelfArchetype = archetype === 'BUFF_AURA' || archetype === 'SHIELD_DOME';
      this._spawnPluginOverclockAccent(startPos, isSelfArchetype ? startPos : targetPos, opts.pluginColorHex, durScale);
    }

    if (archetype === 'PROJECTILE') {
      const g = new THREE.Group();
      const orb = new THREE.Mesh(this.geos.unitSphere, neonMat(coreCol, 2.2));
      orb.scale.setScalar(0.22);
      const halo = new THREE.Mesh(this.geos.torusThin, neonMat(glowCol, 2.0));
      halo.scale.setScalar(1.45);
      orb.add(halo);
      orb.position.copy(startPos);
      g.add(orb);
      const dur = 0.42 * durScale;
      let bursted = false;
      this._addEffect(g, dur, (p) => {
        orb.position.lerpVectors(startPos, targetPos, p);
        orb.position.y += Math.sin(p * Math.PI) * 0.65;
        halo.rotation.x += 0.28;
        halo.rotation.y += 0.22;
        if (p > 0.92 && !bursted) {
          bursted = true;
          this._spawnBurst(targetPos, coreCol, 16, 4.0, 0.08, 0.45 * durScale);
        }
      });
      return dur;
    }

    if (archetype === 'BEAM') {
      const g = new THREE.Group();
      const dir = new THREE.Vector3().subVectors(targetPos, startPos);
      const len = Math.max(0.01, dir.length());
      const mid = new THREE.Vector3().addVectors(startPos, targetPos).multiplyScalar(0.5);

      const beamPivot = new THREE.Group();
      beamPivot.position.copy(mid);
      beamPivot.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());

      const outer = new THREE.Mesh(this.geos.unitCylOpen, neonMat(coreCol, 2.4));
      outer.scale.set(0.22, len, 0.22);
      const inner = new THREE.Mesh(this.geos.unitCyl, neonMat(0xffffff, 2.6));
      inner.scale.set(0.10, len, 0.10);
      beamPivot.add(outer, inner);
      g.add(beamPivot);

      const dur = 0.52 * durScale;
      this._spawnBurst(targetPos, coreCol, 24, 5.2, 0.10, 0.55 * durScale);
      this._addEffect(g, dur, (p) => {
        const thickness = p < 0.2 ? p / 0.2 : Math.max(0.01, 1 - (p - 0.2) / 0.8);
        outer.scale.set(0.22 * thickness, len, 0.22 * thickness);
        inner.scale.set(0.10 * thickness, len, 0.10 * thickness);
      });
      return dur;
    }

    if (archetype === 'DASH_SLASH') {
      const g = new THREE.Group();
      const slashMat = neonMat(coreCol, 2.5);
      const s1 = new THREE.Mesh(this.geos.unitBox, slashMat);
      s1.position.copy(targetPos);
      s1.rotation.z = Math.PI / 4;
      const s2 = new THREE.Mesh(this.geos.unitBox, neonMat(glowCol, 2.5));
      s2.position.copy(targetPos);
      s2.rotation.z = -Math.PI / 4;
      g.add(s1, s2);
      const dur = 0.42 * durScale;
      this._spawnBurst(targetPos, coreCol, 20, 4.8, 0.09, 0.48 * durScale);
      this._addEffect(g, dur, (p) => {
        const sc = 0.4 + p * 1.4;
        const thin = Math.max(0.05, 1 - p);
        s1.scale.set(1.8 * sc, 0.12 * thin, 0.08);
        s2.scale.set(1.8 * sc, 0.12 * thin, 0.08);
      });
      return dur;
    }

    if (archetype === 'MULTI_STRIKE') {
      const dur = 0.62 * durScale;
      const basePos = targetPos.clone();
      const slashAngles = [
        { rx: 0.28, ry: 0.45, rz: 0.55 },
        { rx: -0.35, ry: -0.50, rz: -0.75 },
        { rx: 1.15, ry: 0.15, rz: 0.12 }
      ];
      for (let i = 0; i < 3; i++) {
        this.scheduledBursts.push({
          delay: i * 0.13 * durScale,
          pos: basePos,
          color: i % 2 === 0 ? coreCol : glowCol,
          glow: i % 2 === 0 ? glowCol : coreCol,
          dur: 0.35 * durScale,
          slashAngle: slashAngles[i]
        });
      }
      return dur;
    }

    if (archetype === 'SHOCKWAVE') {
      const g = new THREE.Group();
      const rings = [];
      for (let i = 0; i < 3; i++) {
        const r = new THREE.Mesh(this.geos.torusMed, neonMat(i === 1 ? glowCol : coreCol, 2.3));
        r.position.copy(startPos);
        r.lookAt(targetPos);
        g.add(r);
        rings.push(r);
      }
      const dur = 0.56 * durScale;
      this._spawnBurst(targetPos, coreCol, 18, 4.5, 0.09, 0.5 * durScale);
      this._addEffect(g, dur, (p) => {
        rings.forEach((r, i) => {
          const lp = Math.max(0, Math.min(1, p * 1.3 - i * 0.16));
          r.position.lerpVectors(startPos, targetPos, lp);
          r.scale.setScalar(0.35 * (0.6 + lp * 2.8));
        });
      });
      return dur;
    }

    if (archetype === 'ORBIT_SWARM') {
      const g = new THREE.Group();
      const drones = [];
      for (let i = 0; i < 6; i++) {
        const d = new THREE.Mesh(this.geos.unitOcta, neonMat(i % 2 === 0 ? coreCol : glowCol, 2.3));
        d.scale.setScalar(0.14);
        g.add(d);
        drones.push({ mesh: d, angle: (i * Math.PI * 2) / 6 });
      }
      const dur = 0.64 * durScale;
      let hit = false;
      const tmpBase = new THREE.Vector3();
      this._addEffect(g, dur, (p) => {
        tmpBase.lerpVectors(startPos, targetPos, Math.min(1, p * 1.15));
        drones.forEach(dr => {
          const a = dr.angle + p * Math.PI * 3;
          const radius = (1 - p) * 1.45;
          dr.mesh.position.set(
            tmpBase.x + Math.cos(a) * radius,
            tmpBase.y + Math.sin(p * Math.PI) * 1.1 + Math.sin(a * 2) * 0.25,
            tmpBase.z + Math.sin(a) * radius
          );
          dr.mesh.rotation.y += 0.25;
        });
        if (p > 0.82 && !hit) {
          hit = true;
          this._spawnBurst(targetPos, coreCol, 26, 5.6, 0.11, 0.55 * durScale);
        }
      });
      return dur;
    }

    if (archetype === 'SHIELD_DOME') {
      const g = new THREE.Group();
      const dome = new THREE.Mesh(this.geos.unitIco, glassMat(0x38bdf8, 0.35));
      dome.position.copy(startPos);
      const wire = new THREE.Mesh(
        this.geos.unitIco,
        new THREE.MeshBasicMaterial({ color: 0x7dd3fc, wireframe: true, transparent: true, opacity: 0.75 })
      );
      wire.scale.setScalar(1.018);
      dome.add(wire);
      g.add(dome);
      const dur = 0.55 * durScale;
      this._addEffect(g, dur, (p) => {
        const sc = 1.15 * (p < 0.35 ? p / 0.35 : 1 + (p - 0.35) * 0.25);
        dome.scale.setScalar(Math.max(0.01, sc));
        dome.rotation.y += 0.08;
        dome.material.opacity = 0.38 * (1 - p);
      });
      return dur;
    }

    if (archetype === 'BUFF_AURA') {
      const g = new THREE.Group();
      const pillar = new THREE.Mesh(
        this.geos.unitCylOpen,
        new THREE.MeshBasicMaterial({ color: coreCol, transparent: true, opacity: 0.35, side: THREE.DoubleSide })
      );
      pillar.scale.set(0.85, 2.4, 0.85);
      pillar.position.set(startPos.x, 1.2, startPos.z);
      g.add(pillar);
      const ring = new THREE.Mesh(this.geos.torusThin, neonMat(glowCol, 2.2));
      ring.rotation.x = Math.PI / 2;
      ring.position.set(startPos.x, 0.1, startPos.z);
      g.add(ring);
      const dur = 0.58 * durScale;
      this._addEffect(g, dur, (p) => {
        ring.position.y = 0.1 + p * 2.1;
        ring.scale.setScalar(0.88 * (1 - p * 0.25));
        pillar.material.opacity = 0.36 * Math.sin(p * Math.PI);
      });
      return dur;
    }

    if (archetype === 'DEBUFF_GLITCH') {
      const g = new THREE.Group();
      const cubes = [];
      const cols = [0xef4444, 0x22d3ee, 0xc084fc];
      for (let i = 0; i < 12; i++) {
        const c = new THREE.Mesh(this.geos.unitBox, neonMat(cols[i % 3], 2.2));
        c.scale.set(0.28, 0.08, 0.28);
        g.add(c);
        cubes.push(c);
      }
      const dur = 0.52 * durScale;
      let elapsedGlitch = 0;
      let lastStep = -1;
      this._addEffect(g, dur, (p, dt) => {
        elapsedGlitch += dt;
        // 15Hz stepped quantize jitter for crisp digital glitch snaps
        const step = Math.floor(elapsedGlitch * 15);
        if (step !== lastStep) {
          lastStep = step;
          cubes.forEach((c, i) => {
            const hash = Math.sin((step + 1) * 12.9898 + i * 78.233) * 43758.5453;
            const r1 = (hash - Math.floor(hash)) - 0.5;
            const hash2 = Math.sin((step + 1) * 39.346 + i * 11.135) * 24634.6345;
            const r2 = (hash2 - Math.floor(hash2)) - 0.5;
            const hash3 = Math.sin((step + 1) * 93.989 + i * 67.345) * 19531.1234;
            const r3 = (hash3 - Math.floor(hash3)) - 0.5;
            c.position.set(
              targetPos.x + r1 * 1.45,
              targetPos.y + r2 * 1.4,
              targetPos.z + r3 * 1.35
            );
            const decay = 1 - p * 0.6;
            const stretchX = (step + i) % 3 === 0 ? 1.9 : 1.0;
            c.scale.set(0.28 * decay * stretchX, 0.08 * decay, 0.28 * decay);
          });
        }
      });
      return dur;
    }

    // ULTIMATE_CINEMATIC
    const g = new THREE.Group();
    const core = new THREE.Mesh(this.geos.unitSphere, neonMat(0xffffff, 2.8));
    core.position.copy(targetPos);
    const wave = new THREE.Mesh(this.geos.torusMed, neonMat(coreCol, 2.6));
    wave.rotation.x = Math.PI / 2;
    wave.position.copy(targetPos);
    const pillar = new THREE.Mesh(
      this.geos.unitTaperOpen,
      new THREE.MeshBasicMaterial({ color: coreCol, transparent: true, opacity: 0.55, side: THREE.DoubleSide })
    );
    pillar.position.set(targetPos.x, 2.6, targetPos.z);
    g.add(core, wave, pillar);
    const dur = 0.72 * durScale;
    this._spawnBurst(targetPos, coreCol, 32, 6.5, 0.13, 0.75 * durScale);
    this._spawnBurst(targetPos, glowCol, 20, 4.8, 0.10, 0.65 * durScale);
    this._addEffect(g, dur, (p) => {
      core.scale.setScalar(0.35 * (0.5 + Math.sin(p * Math.PI) * 3.4));
      wave.scale.setScalar(0.5 * (0.5 + p * 4.5));
      const pXZ = 1.15 * (1 - p * 0.4);
      pillar.scale.set(pXZ, 5.5, pXZ);
      pillar.material.opacity = 0.55 * (1 - p);
    });
    return dur;
  }

  update(dt) {
    for (let i = this.scheduledBursts.length - 1; i >= 0; i--) {
      const sb = this.scheduledBursts[i];
      sb.delay -= dt;
      if (sb.delay <= 0) {
        const offset = new THREE.Vector3(
          (Math.random() - 0.5) * 0.6,
          (Math.random() - 0.5) * 0.5,
          (Math.random() - 0.5) * 0.4
        );
        const hitPos = sb.pos.clone().add(offset);
        this._spawnBurst(hitPos, sb.color, 12, 4.4, 0.08, sb.dur);
        if (sb.slashAngle) {
          this._spawnSlashArc(hitPos, sb.color, sb.glow || 0xffffff, sb.slashAngle, sb.dur * 0.85);
        }
        this.scheduledBursts.splice(i, 1);
      }
    }

    for (let i = this.activeEffects.length - 1; i >= 0; i--) {
      const fx = this.activeEffects[i];
      fx.elapsed += dt;
      const p = Math.min(1, fx.elapsed / fx.duration);
      fx.onUpdate(p, dt);
      if (fx.elapsed >= fx.duration) {
        this.scene.remove(fx.group);
        disposeObject3D(fx.group);
        this.activeEffects.splice(i, 1);
      }
    }
  }
}

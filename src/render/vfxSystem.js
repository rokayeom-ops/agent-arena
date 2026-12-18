import * as THREE from '../../vendor/three.module.js';
import { TYPES } from '../data/types.js';
import { neonMat, glassMat, disposeObject3D } from './materials.js';

export class VfxSystem {
  constructor(scene) {
    this.scene = scene;
    this.activeEffects = [];
    this.scheduledBursts = [];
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
    const geo = new THREE.OctahedronGeometry(size, 0);
    const mat = neonMat(colorHex, 2.2);
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(pos);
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
        pt.mesh.scale.setScalar(Math.max(0.01, 1 - p));
      }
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
      const mesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.17, 0), mat);
      g.add(mesh);
      nodes.push({ mesh, mat, baseAngle: (i * Math.PI * 2) / 3 });
    }

    // 2. 3 neon link beams connecting the 3 nodes into a constellation triangle
    const beams = [];
    for (let i = 0; i < 3; i++) {
      const mat = neonMat(glowCol, 2.4);
      mat.transparent = true;
      mat.opacity = 0.92;
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 1, 8), mat);
      g.add(mesh);
      beams.push({ mesh, mat });
    }

    // 3. 2 expanding floor resonance TorusGeometry rings (anchored at deck floor y ~ 0.05 in world space)
    const floorY = 0.05 - origin.y;
    const ringMat1 = neonMat(coreCol, 2.4);
    ringMat1.transparent = true;
    ringMat1.opacity = 0.95;
    const ring1 = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.045, 10, 36), ringMat1);
    ring1.rotation.x = Math.PI / 2;
    ring1.position.set(0, floorY, 0);
    g.add(ring1);

    const ringMat2 = neonMat(glowCol, 2.3);
    ringMat2.transparent = true;
    ringMat2.opacity = 0.9;
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.035, 10, 36), ringMat2);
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
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.36, 3.8, 24, 1, true), pillarMat);
    pillar.position.set(0, 1.9 - origin.y, 0);
    g.add(pillar);

    // 5. Central convergence core flash
    const apexMat = neonMat(glowCol, 2.8);
    apexMat.transparent = true;
    apexMat.opacity = 0;
    const apexCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 1), apexMat);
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
        const nodeScale = p < 0.78 ? 0.85 + Math.sin(p * Math.PI) * 0.35 : Math.max(0.01, 1 - (p - 0.78) / 0.22);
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
          const thick = Math.max(0.2, 1 - p * 0.55);
          beam.mesh.scale.set(thick, len, thick);
          beam.mesh.quaternion.setFromUnitVectors(upVec, tmpDir.divideScalar(len));
          beam.mat.opacity = 0.92 * (1 - Math.max(0, (p - 0.65) / 0.35));
        } else {
          beam.mesh.visible = false;
        }
      }

      // Expanding floor resonance rings
      ring1.scale.setScalar(0.4 + p * 3.6);
      ringMat1.opacity = 0.95 * (1 - p);

      if (p >= 0.14) {
        const lp2 = Math.min(1, (p - 0.14) / 0.86);
        ring2.visible = true;
        ring2.scale.setScalar(0.35 + lp2 * 4.1);
        ringMat2.opacity = 0.9 * (1 - lp2);
      }

      // Vertical protocol surge pillar
      const pillarXZ = 0.35 + Math.sin(p * Math.PI) * 0.95;
      pillar.scale.set(pillarXZ, 0.6 + p * 0.55, pillarXZ);
      pillar.rotation.y = p * Math.PI * 1.5;
      pillarMat.opacity = 0.46 * Math.sin(p * Math.PI);

      // Apex convergence burst
      if (p >= 0.72) {
        const ap = (p - 0.72) / 0.28;
        apexCore.scale.setScalar(0.4 + Math.sin(ap * Math.PI) * 2.2);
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

  playSkillVfx(archetype, typeId, startPos, targetPos, speedScale = 1.0) {
    const typeInfo = TYPES[typeId] || TYPES.CLOUD;
    const coreCol = typeInfo.hex;
    const glowCol = typeInfo.glowHex;
    const durScale = 1 / speedScale;

    if (archetype === 'PROJECTILE') {
      const g = new THREE.Group();
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 14), neonMat(coreCol, 2.2));
      const halo = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.03, 8, 24), neonMat(glowCol, 2.0));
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
      const len = dir.length();
      const mid = new THREE.Vector3().addVectors(startPos, targetPos).multiplyScalar(0.5);

      const outer = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22, 0.22, len, 18, 1, true),
        neonMat(coreCol, 2.4)
      );
      const inner = new THREE.Mesh(
        new THREE.CylinderGeometry(0.10, 0.10, len, 12),
        neonMat(0xffffff, 2.6)
      );
      outer.add(inner);
      outer.position.copy(mid);
      outer.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      g.add(outer);

      const dur = 0.52 * durScale;
      this._spawnBurst(targetPos, coreCol, 24, 5.2, 0.10, 0.55 * durScale);
      this._addEffect(g, dur, (p) => {
        const thickness = p < 0.2 ? p / 0.2 : Math.max(0.01, 1 - (p - 0.2) / 0.8);
        outer.scale.set(thickness, 1, thickness);
      });
      return dur;
    }

    if (archetype === 'DASH_SLASH') {
      const g = new THREE.Group();
      const slashMat = neonMat(coreCol, 2.5);
      const s1 = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.12, 0.08), slashMat);
      s1.position.copy(targetPos);
      s1.rotation.z = Math.PI / 4;
      const s2 = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.12, 0.08), neonMat(glowCol, 2.5));
      s2.position.copy(targetPos);
      s2.rotation.z = -Math.PI / 4;
      g.add(s1, s2);
      const dur = 0.42 * durScale;
      this._spawnBurst(targetPos, coreCol, 20, 4.8, 0.09, 0.48 * durScale);
      this._addEffect(g, dur, (p) => {
        const sc = 0.4 + p * 1.4;
        s1.scale.set(sc, Math.max(0.05, 1 - p), 1);
        s2.scale.set(sc, Math.max(0.05, 1 - p), 1);
      });
      return dur;
    }

    if (archetype === 'MULTI_STRIKE') {
      const dur = 0.62 * durScale;
      const basePos = targetPos.clone();
      for (let i = 0; i < 3; i++) {
        this.scheduledBursts.push({
          delay: i * 0.13 * durScale,
          pos: basePos,
          color: i % 2 === 0 ? coreCol : glowCol,
          dur: 0.35 * durScale
        });
      }
      return dur;
    }

    if (archetype === 'SHOCKWAVE') {
      const g = new THREE.Group();
      const rings = [];
      for (let i = 0; i < 3; i++) {
        const r = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.045, 10, 32), neonMat(i === 1 ? glowCol : coreCol, 2.3));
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
          r.scale.setScalar(0.6 + lp * 2.8);
        });
      });
      return dur;
    }

    if (archetype === 'ORBIT_SWARM') {
      const g = new THREE.Group();
      const drones = [];
      for (let i = 0; i < 6; i++) {
        const d = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), neonMat(i % 2 === 0 ? coreCol : glowCol, 2.3));
        g.add(d);
        drones.push({ mesh: d, angle: (i * Math.PI * 2) / 6 });
      }
      const dur = 0.64 * durScale;
      let hit = false;
      this._addEffect(g, dur, (p) => {
        drones.forEach(dr => {
          const a = dr.angle + p * Math.PI * 3;
          const radius = (1 - p) * 1.45;
          const base = new THREE.Vector3().lerpVectors(startPos, targetPos, Math.min(1, p * 1.15));
          dr.mesh.position.set(
            base.x + Math.cos(a) * radius,
            base.y + Math.sin(p * Math.PI) * 1.1 + Math.sin(a * 2) * 0.25,
            base.z + Math.sin(a) * radius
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
      const dome = new THREE.Mesh(new THREE.IcosahedronGeometry(1.15, 1), glassMat(0x38bdf8, 0.35));
      dome.position.copy(startPos);
      const wire = new THREE.Mesh(
        new THREE.IcosahedronGeometry(1.17, 1),
        new THREE.MeshBasicMaterial({ color: 0x7dd3fc, wireframe: true, transparent: true, opacity: 0.75 })
      );
      dome.add(wire);
      g.add(dome);
      const dur = 0.55 * durScale;
      this._addEffect(g, dur, (p) => {
        const sc = p < 0.35 ? p / 0.35 : 1 + (p - 0.35) * 0.25;
        dome.scale.setScalar(sc);
        dome.rotation.y += 0.08;
        dome.material.opacity = 0.38 * (1 - p);
      });
      return dur;
    }

    if (archetype === 'BUFF_AURA') {
      const g = new THREE.Group();
      const pillar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.85, 0.85, 2.4, 24, 1, true),
        new THREE.MeshBasicMaterial({ color: coreCol, transparent: true, opacity: 0.35, side: THREE.DoubleSide })
      );
      pillar.position.set(startPos.x, 1.2, startPos.z);
      g.add(pillar);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.88, 0.04, 8, 32), neonMat(glowCol, 2.2));
      ring.rotation.x = Math.PI / 2;
      ring.position.set(startPos.x, 0.1, startPos.z);
      g.add(ring);
      const dur = 0.58 * durScale;
      this._addEffect(g, dur, (p) => {
        ring.position.y = 0.1 + p * 2.1;
        ring.scale.setScalar(1 - p * 0.25);
        pillar.material.opacity = 0.36 * Math.sin(p * Math.PI);
      });
      return dur;
    }

    if (archetype === 'DEBUFF_GLITCH') {
      const g = new THREE.Group();
      const cubes = [];
      const cols = [0xef4444, 0x22d3ee, 0xc084fc];
      for (let i = 0; i < 12; i++) {
        const c = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.28), neonMat(cols[i % 3], 2.2));
        g.add(c);
        cubes.push(c);
      }
      const dur = 0.52 * durScale;
      this._addEffect(g, dur, (p) => {
        cubes.forEach((c, i) => {
          c.position.set(
            targetPos.x + (Math.random() - 0.5) * 1.4,
            targetPos.y + (Math.random() - 0.5) * 1.4,
            targetPos.z + (Math.random() - 0.5) * 1.4
          );
          c.scale.setScalar(1 - p * 0.6);
        });
      });
      return dur;
    }

    // ULTIMATE_CINEMATIC
    const g = new THREE.Group();
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.35, 22, 18), neonMat(0xffffff, 2.8));
    core.position.copy(targetPos);
    const wave = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.08, 12, 36), neonMat(coreCol, 2.6));
    wave.rotation.x = Math.PI / 2;
    wave.position.copy(targetPos);
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(1.15, 0.45, 5.5, 24, 1, true),
      new THREE.MeshBasicMaterial({ color: coreCol, transparent: true, opacity: 0.55, side: THREE.DoubleSide })
    );
    pillar.position.set(targetPos.x, 2.6, targetPos.z);
    g.add(core, wave, pillar);
    const dur = 0.72 * durScale;
    this._spawnBurst(targetPos, coreCol, 32, 6.5, 0.13, 0.75 * durScale);
    this._spawnBurst(targetPos, glowCol, 20, 4.8, 0.10, 0.65 * durScale);
    this._addEffect(g, dur, (p) => {
      core.scale.setScalar(0.5 + Math.sin(p * Math.PI) * 3.4);
      wave.scale.setScalar(0.5 + p * 4.5);
      pillar.scale.set(1 - p * 0.4, 1, 1 - p * 0.4);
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
        this._spawnBurst(sb.pos.clone().add(offset), sb.color, 12, 4.4, 0.08, sb.dur);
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

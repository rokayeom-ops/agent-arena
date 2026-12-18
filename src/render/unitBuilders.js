import * as THREE from '../../vendor/three.module.js';
import {
  plushMat,
  vinylMat,
  metalMat,
  neonMat,
  glassMat,
  getSwirlTexture,
  getRainbowEdgeTexture,
  makeTextCanvasTexture
} from './materials.js';

// ==================== SHARED PART HELPERS ====================

function makeGlossyEye(rx = 0.065, ry = 0.09, rz = 0.05, color = 0x111116) {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 14), vinylMat(color, 0.1));
  base.scale.set(rx, ry, rz);
  g.add(base);
  const hl = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 10, 10),
    new THREE.MeshBasicMaterial({ color: 0xffffff })
  );
  hl.position.set(rx * 0.28, ry * 0.35, rz * 0.82);
  hl.scale.set(rx * 0.9, ry * 0.75, rz * 0.6);
  g.add(hl);
  return g;
}

function makeLaptop(logoColor = 0x2563eb, logoType = 'M') {
  const g = new THREE.Group();
  const silver = metalMat(0xcbd5e1, 0.28, 0.78);
  const dark = metalMat(0x1e293b, 0.45, 0.4);
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.032, 0.42), silver);
  g.add(base);

  const kb = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.008, 0.28), dark);
  kb.position.set(0, 0.018, -0.02);
  g.add(kb);

  const lidPivot = new THREE.Group();
  lidPivot.position.set(0, 0.016, -0.2);
  lidPivot.rotation.x = -0.35;
  const lid = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.40, 0.024), silver);
  lid.position.set(0, 0.20, 0);
  lidPivot.add(lid);

  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.56, 0.34),
    neonMat(logoColor, 0.7)
  );
  screen.position.set(0, 0.20, 0.014);
  lidPivot.add(screen);

  // Back logo emblem
  if (logoType === 'M') {
    const pts = [
      new THREE.Vector3(-0.08, -0.04, 0),
      new THREE.Vector3(-0.04, 0.05, 0),
      new THREE.Vector3(0.0, -0.03, 0),
      new THREE.Vector3(0.04, 0.05, 0),
      new THREE.Vector3(0.08, -0.04, 0)
    ];
    const curve = new THREE.CatmullRomCurve3(pts);
    const logo = new THREE.Mesh(new THREE.TubeGeometry(curve, 20, 0.016, 8, false), neonMat(logoColor, 1.4));
    logo.position.set(0, 0.21, -0.016);
    lidPivot.add(logo);
  } else {
    const bean = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.014, 10, 20), metalMat(0x475569, 0.3, 0.5));
    bean.scale.set(1.25, 0.75, 1);
    bean.position.set(0, 0.21, -0.016);
    lidPivot.add(bean);
  }
  g.add(lidPivot);
  return g;
}

function makeRotaryPhone() {
  const g = new THREE.Group();
  const black = vinylMat(0x334155, 0.20);
  const metal = metalMat(0xe2e8f0, 0.18, 0.88);
  const ring = neonMat(0x22c55e, 1.4);

  const base = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.28), black);
  base.position.y = 0.07;
  g.add(base);

  const glowBase = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.02, 0.30), ring);
  glowBase.position.y = 0.01;
  g.add(glowBase);

  const slope = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.04, 24), black);
  slope.position.set(0, 0.135, 0.06);
  slope.rotation.x = 0.45;
  g.add(slope);

  const dial = new THREE.Mesh(new THREE.TorusGeometry(0.065, 0.012, 8, 20), metal);
  dial.position.set(0, 0.155, 0.072);
  dial.rotation.x = Math.PI / 2 + 0.45;
  g.add(dial);

  // Handset group (animated during calls!)
  const handset = new THREE.Group();
  handset.position.set(0, 0.21, -0.04);
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.34, 12), black);
  bar.rotation.z = Math.PI / 2;
  handset.add(bar);
  const earL = new THREE.Mesh(new THREE.SphereGeometry(0.058, 14, 12), black);
  earL.position.set(-0.16, -0.02, 0.02);
  handset.add(earL);
  const earR = earL.clone();
  earR.position.x = 0.16;
  handset.add(earR);
  g.add(handset);

  g.userData.handset = handset;
  return g;
}

function makeFourPointStar(outerR = 0.62, innerR = 0.19, depth = 0.22) {
  const shape = new THREE.Shape();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const r = i % 2 === 0 ? outerR : innerR;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.045,
    bevelSegments: 4
  });
  geo.center();
  return geo;
}

function makeCloverGeo(r = 0.42, offset = 0.25, depth = 0.32) {
  const shape = new THREE.Shape();
  const pts = 64;
  for (let i = 0; i <= pts; i++) {
    const th = (i / pts) * Math.PI * 2;
    const rad = r * (1.0 + 0.26 * Math.cos(4 * (th - Math.PI / 4)));
    const x = Math.cos(th) * rad;
    const y = Math.sin(th) * rad;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    curveSegments: 24,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.11,
    bevelSegments: 10
  });
  geo.center();
  geo.computeVertexNormals();
  return geo;
}

function makeSunburstGroup(color = 0xd97757, rays = 12, scale = 1.0) {
  const g = new THREE.Group();
  const mat = vinylMat(color, 0.35);
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.19 * scale, 18, 16), neonMat(color, 0.55));
  g.add(core);
  for (let i = 0; i < rays; i++) {
    const a = (i / rays) * Math.PI * 2;
    const len = (i % 2 === 0 ? 0.52 : 0.40) * scale;
    const ray = new THREE.Mesh(new THREE.CapsuleGeometry(0.042 * scale, len, 6, 12), mat);
    ray.position.set(Math.cos(a) * (len * 0.62), Math.sin(a) * (len * 0.62), (i % 3 - 1) * 0.03);
    ray.rotation.z = a - Math.PI / 2;
    g.add(ray);
  }
  return g;
}

// ==================== 20 AGENT 3D SCULPTURAL BUILDERS ====================

export const UNIT_BUILDERS = {
  // 01. Meta Muse — fuzzy beige plush mascot + black headphones + blue M laptop
  '01_meta_muse': () => {
    const body = new THREE.Group();
    const face = new THREE.Group();
    const props = new THREE.Group();
    const eyeMeshes = [];

    const fur = plushMat(0xdcbda0);
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.45, 0.42, 16, 28), fur);
    torso.position.y = 0.68;
    torso.scale.set(1.06, 1.02, 0.92);
    body.add(torso);

    // Arms reaching slightly forward to laptop
    const armL = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.30, 8, 14), fur);
    armL.position.set(-0.42, 0.52, 0.24);
    armL.rotation.set(0.85, 0.2, 0.35);
    body.add(armL);
    const armR = armL.clone();
    armR.position.x = 0.42;
    armR.rotation.set(0.85, -0.2, -0.35);
    body.add(armR);

    // Face plate
    const facePlate = new THREE.Mesh(new THREE.SphereGeometry(0.34, 24, 18), vinylMat(0xfde5ce, 0.55));
    facePlate.scale.set(1.05, 0.88, 0.48);
    facePlate.position.set(0, 0.88, 0.30);
    face.add(facePlate);

    const eyeL = makeGlossyEye(0.052, 0.058, 0.04);
    eyeL.position.set(-0.14, 0.90, 0.455);
    const eyeR = makeGlossyEye(0.052, 0.058, 0.04);
    eyeR.position.set(0.14, 0.90, 0.455);
    face.add(eyeL, eyeR);
    eyeMeshes.push(eyeL, eyeR);

    const blushMat = new THREE.MeshBasicMaterial({ color: 0xf48c82, transparent: true, opacity: 0.55 });
    const bL = new THREE.Mesh(new THREE.CircleGeometry(0.072, 16), blushMat);
    bL.position.set(-0.21, 0.82, 0.455);
    const bR = bL.clone();
    bR.position.x = 0.21;
    face.add(bL, bR);

    const smileCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.05, 0.82, 0.46),
      new THREE.Vector3(0, 0.79, 0.465),
      new THREE.Vector3(0.05, 0.82, 0.46)
    ]);
    face.add(new THREE.Mesh(new THREE.TubeGeometry(smileCurve, 12, 0.011, 8, false), vinylMat(0x2d241e)));

    // Black Over-ear Headphones
    const hpMat = vinylMat(0x1f242c, 0.25);
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.49, 0.068, 14, 32, Math.PI), hpMat);
    band.position.set(0, 0.91, 0.0);
    props.add(band);

    const cupGeo = new THREE.CylinderGeometry(0.17, 0.17, 0.13, 20);
    cupGeo.rotateZ(Math.PI / 2);
    const cupL = new THREE.Mesh(cupGeo, hpMat);
    cupL.position.set(-0.49, 0.88, 0.02);
    const cupR = cupL.clone();
    cupR.position.x = 0.49;
    props.add(cupL, cupR);

    const ringGlowL = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.016, 8, 20), neonMat(0x3b82f6, 1.5));
    ringGlowL.rotation.y = Math.PI / 2;
    ringGlowL.position.set(-0.56, 0.88, 0.02);
    const ringGlowR = ringGlowL.clone();
    ringGlowR.position.x = 0.56;
    props.add(ringGlowL, ringGlowR);

    // Floating laptop
    const laptop = makeLaptop(0x2563eb, 'M');
    laptop.position.set(0, 0.36, 0.62);
    laptop.rotation.y = Math.PI;
    props.add(laptop);

    return {
      body, face, props, eyeMeshes,
      animate: (t, _dt, mode) => {
        armL.rotation.x = 0.85 + Math.sin(t * 7) * 0.08;
        armR.rotation.x = 0.85 + Math.cos(t * 7) * 0.08;
        laptop.position.y = 0.36 + Math.sin(t * 2.5) * 0.03;
        const glow = mode === 'cast' ? 3.2 : 1.4 + Math.sin(t * 3) * 0.3;
        ringGlowL.material.emissiveIntensity = glow;
        ringGlowR.material.emissiveIntensity = glow;
      }
    };
  },

  // 02. Pickle — vivid green 4-leaf clover mascot + high-contrast neon visor face + angled leaf crest + laptop + retro rotary phone
  '02_pickle': () => {
    const body = new THREE.Group();
    const face = new THREE.Group();
    const props = new THREE.Group();
    const eyeMeshes = [];

    const clover = new THREE.Mesh(makeCloverGeo(0.56, 0.25, 0.34), vinylMat(0x00c853, 0.24));
    clover.position.y = 0.78;
    clover.rotation.z = -0.05;
    body.add(clover);

    // Slightly angled sculptural leaf crest + stem on top-right for unmistakable 3D depth on mobile front-view
    const leafCrest = new THREE.Group();
    leafCrest.position.set(0.14, 1.38, 0.06);
    leafCrest.rotation.set(0.24, -0.32, -0.28);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.042, 0.22, 10), vinylMat(0x047857, 0.3));
    leafCrest.add(stem);
    const leafBlade = new THREE.Mesh(new THREE.SphereGeometry(0.14, 16, 12), neonMat(0x34d399, 0.75));
    leafBlade.scale.set(1.35, 0.42, 0.78);
    leafBlade.position.set(0.11, 0.10, 0.03);
    leafBlade.rotation.z = -0.35;
    leafCrest.add(leafBlade);
    body.add(leafCrest);

    // High-contrast front-facing dark cyber visor plate + mint neon rim so Pickle's face pops clearly
    const visorPlate = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 0.28, 12, 20), vinylMat(0x071a12, 0.14));
    visorPlate.rotation.z = Math.PI / 2;
    visorPlate.scale.set(1.0, 1.0, 0.36);
    visorPlate.position.set(0, 0.82, 0.23);
    face.add(visorPlate);

    const visorRim = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.020, 10, 32), neonMat(0x6ee7b7, 1.65));
    visorRim.scale.set(1.24, 0.80, 1.0);
    visorRim.position.set(0, 0.82, 0.285);
    face.add(visorRim);

    // Iconic tall vertical oval eyes with bright mint-white cyber contrast
    const eyeL = makeGlossyEye(0.072, 0.135, 0.048, 0xa7f3d0);
    eyeL.position.set(-0.145, 0.84, 0.295);
    const eyeR = makeGlossyEye(0.072, 0.135, 0.048, 0xa7f3d0);
    eyeR.position.set(0.145, 0.84, 0.295);
    face.add(eyeL, eyeR);
    eyeMeshes.push(eyeL, eyeR);

    // Crisp glowing smile accent inside visor
    const smileCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.07, 0.72, 0.305),
      new THREE.Vector3(0, 0.69, 0.312),
      new THREE.Vector3(0.07, 0.72, 0.305)
    ]);
    face.add(new THREE.Mesh(new THREE.TubeGeometry(smileCurve, 12, 0.012, 8, false), neonMat(0x34d399, 1.5)));

    // Laptop in front
    const laptop = makeLaptop(0x10b981, 'bean');
    laptop.scale.setScalar(0.88);
    laptop.position.set(-0.08, 0.24, 0.62);
    laptop.rotation.y = Math.PI - 0.18;
    props.add(laptop);

    // Retro Black Rotary Telephone floating beside Pickle (elevated & angled for clear visibility!)
    const phone = makeRotaryPhone();
    phone.scale.setScalar(1.14);
    phone.position.set(0.76, 0.46, 0.44);
    phone.rotation.y = -0.35;
    props.add(phone);

    return {
      body, face, props, eyeMeshes,
      animate: (t, _dt, mode) => {
        // Jelly squash & stretch
        const s = Math.sin(t * 3.0) * 0.035;
        clover.scale.set(1 + s, 1 - s, 1);
        leafCrest.rotation.z = -0.28 + Math.sin(t * 3.8) * 0.09;
        visorRim.material.emissiveIntensity = mode === 'cast' || mode === 'attack' ? 2.8 : 1.55 + Math.sin(t * 3.2) * 0.25;
        phone.position.y = 0.46 + Math.sin(t * 2.8 + 1) * 0.045;
        const hs = phone.userData.handset;
        if (mode === 'cast' || mode === 'attack') {
          hs.position.y = 0.34 + Math.sin(t * 45) * 0.03;
          hs.rotation.z = Math.sin(t * 50) * 0.25;
        } else {
          hs.position.y = 0.21;
          hs.rotation.z = 0;
        }
      }
    };
  },

  // 03. OpenAI Dots — 4 colorful plush mascots squad! (Blue beret, Green frog, Yellow glasses, Pink shades)
  '03_openai_dots': () => {
    const body = new THREE.Group();
    const face = new THREE.Group();
    const props = new THREE.Group();
    const eyeMeshes = [];
    const members = [];

    // 1. Blue cloud dot with black beret
    const m1 = new THREE.Group();
    m1.position.set(-0.56, 0.38, 0.14);
    const b1 = new THREE.Mesh(new THREE.SphereGeometry(0.28, 18, 16), plushMat(0x1d74ff));
    b1.scale.set(1.12, 1.05, 0.92);
    m1.add(b1);
    const beret = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 12), plushMat(0x18181b));
    beret.scale.set(1.15, 0.42, 1.05);
    beret.position.set(-0.02, 0.27, 0);
    beret.rotation.z = 0.18;
    m1.add(beret);
    const stem = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 10), plushMat(0x18181b));
    stem.position.set(-0.04, 0.37, 0);
    m1.add(stem);
    const e1L = makeGlossyEye(0.032, 0.06, 0.025);
    e1L.position.set(-0.08, 0.02, 0.25);
    const e1R = e1L.clone();
    e1R.position.x = 0.08;
    m1.add(e1L, e1R);
    eyeMeshes.push(e1L, e1R);
    body.add(m1);
    members.push(m1);

    // 2. Green frog-eyed dot
    const m2 = new THREE.Group();
    m2.position.set(-0.18, 0.34, -0.06);
    const b2 = new THREE.Mesh(new THREE.SphereGeometry(0.25, 18, 16), plushMat(0x7ad926));
    b2.scale.set(1.0, 1.05, 0.95);
    m2.add(b2);
    for (const sx of [-0.09, 0.09]) {
      const bump = new THREE.Mesh(new THREE.SphereGeometry(0.095, 14, 12), plushMat(0x7ad926));
      bump.position.set(sx, 0.23, 0.06);
      m2.add(bump);
      const w = new THREE.Mesh(new THREE.SphereGeometry(0.065, 12, 10), vinylMat(0xffffff, 0.15));
      w.position.set(sx, 0.23, 0.13);
      m2.add(w);
      const p = new THREE.Mesh(new THREE.SphereGeometry(0.036, 10, 10), vinylMat(0x111111, 0.1));
      p.position.set(sx, 0.23, 0.185);
      m2.add(p);
    }
    body.add(m2);
    members.push(m2);

    // 3. Yellow cone dot with round black glasses
    const m3 = new THREE.Group();
    m3.position.set(0.20, 0.38, 0.04);
    const b3 = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.62, 20), plushMat(0xffd000));
    b3.position.y = 0.05;
    m3.add(b3);
    const topCap = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 12), plushMat(0xffd000));
    topCap.position.y = 0.24;
    m3.add(topCap);
    const frameMat = metalMat(0x111115, 0.3, 0.6);
    for (const sx of [-0.09, 0.09]) {
      const lens = new THREE.Mesh(new THREE.TorusGeometry(0.072, 0.015, 8, 20), frameMat);
      lens.position.set(sx, 0.02, 0.22);
      m3.add(lens);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.015, 0.015), frameMat);
    bridge.position.set(0, 0.02, 0.22);
    m3.add(bridge);
    body.add(m3);
    members.push(m3);

    // 4. Pink heart dot with black round sunglasses
    const m4 = new THREE.Group();
    m4.position.set(0.56, 0.34, 0.16);
    const lL = new THREE.Mesh(new THREE.SphereGeometry(0.20, 16, 14), plushMat(0xff1e9c));
    lL.position.set(-0.10, 0.08, 0);
    const lR = lL.clone();
    lR.position.x = 0.10;
    const lB = new THREE.Mesh(new THREE.SphereGeometry(0.23, 16, 14), plushMat(0xff1e9c));
    lB.position.set(0, -0.05, 0);
    m4.add(lL, lR, lB);
    for (const sx of [-0.095, 0.095]) {
      const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.072, 0.025, 18), vinylMat(0x0b0b0e, 0.12));
      shade.rotation.x = Math.PI / 2;
      shade.position.set(sx, 0.03, 0.21);
      m4.add(shade);
    }
    body.add(m4);
    members.push(m4);

    // Glowing "dots" cloud halo above them
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.022, 10, 40), neonMat(0x60a5fa, 1.5));
    halo.rotation.x = Math.PI / 2;
    halo.position.y = 1.15;
    props.add(halo);

    return {
      body, face, props, eyeMeshes,
      animate: (t, _dt, mode) => {
        const mult = mode === 'attack' || mode === 'cast' ? 2.5 : 1.0;
        members.forEach((m, idx) => {
          const baseY = idx === 0 || idx === 2 ? 0.38 : 0.34;
          m.position.y = baseY + Math.abs(Math.sin(t * 3.2 * mult + idx * 1.1)) * 0.14;
          m.rotation.y = Math.sin(t * 2 + idx) * 0.18;
        });
        halo.rotation.z = t * 1.1;
      }
    };
  },

  // 04. Google Gemini — crystalline 4-pointed star + 2 orthogonal vision rings
  '04_google_gemini_agent': () => {
    const body = new THREE.Group();
    const face = new THREE.Group();
    const props = new THREE.Group();

    const star = new THREE.Mesh(makeFourPointStar(0.64, 0.20, 0.22), neonMat(0x4285f4, 1.1));
    star.position.y = 0.92;
    body.add(star);

    // 4 Google-colored crystal tips orbiting close
    const colors = [0x4285f4, 0xea4335, 0xfbbc05, 0x34a853];
    const tips = [];
    colors.forEach((c, i) => {
      const a = (i * Math.PI) / 2;
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), neonMat(c, 1.7));
      gem.position.set(Math.cos(a) * 0.62, 0.92 + Math.sin(a) * 0.62, 0.05);
      props.add(gem);
      tips.push(gem);
    });

    const ring1 = new THREE.Mesh(new THREE.TorusGeometry(0.76, 0.022, 10, 48), neonMat(0x38bdf8, 1.4));
    ring1.position.y = 0.92;
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.64, 0.018, 10, 48), neonMat(0x34a853, 1.4));
    ring2.position.y = 0.92;
    ring2.rotation.x = Math.PI / 2;
    props.add(ring1, ring2);

    return {
      body, face, props, eyeMeshes: [],
      animate: (t) => {
        star.rotation.y = t * 0.9;
        ring1.rotation.x = t * 1.2;
        ring1.rotation.y = t * 0.7;
        ring2.rotation.y = -t * 1.4;
        ring2.rotation.z = t * 0.8;
        tips.forEach((g, i) => {
          g.rotation.y = t * 2 + i;
        });
      }
    };
  },

  // 05. Apple Intelligence — titanium smartphone monolith + rainbow Siri glow + 4 fanned glass cards
  '05_apple_intelligence': () => {
    const body = new THREE.Group();
    const face = new THREE.Group();
    const props = new THREE.Group();

    const titanium = metalMat(0xc8c4bc, 0.22, 0.88);
    const phone = new THREE.Mesh(new THREE.BoxGeometry(0.56, 1.12, 0.08), titanium);
    phone.position.y = 0.86;
    body.add(phone);

    const screenTex = makeTextCanvasTexture('9:41', '#1c1917', '#f5f5f4', 'Ask Siri');
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.50, 1.04),
      new THREE.MeshStandardMaterial({ map: screenTex, roughness: 0.15, emissive: 0x312e81, emissiveIntensity: 0.28 })
    );
    screen.position.set(0, 0.86, 0.043);
    body.add(screen);

    // Rainbow glowing border around screen (per-instance clone so mirror matches never mutate shared offset.x!)
    const cachedRainbowTex = getRainbowEdgeTexture();
    const rbTex = cachedRainbowTex.clone();
    rbTex.userData = { shared: false };
    rbTex.needsUpdate = true;
    const edgeMat = new THREE.MeshStandardMaterial({
      map: rbTex,
      emissiveMap: rbTex,
      emissive: 0xffffff,
      emissiveIntensity: 1.4
    });
    const edgeFrame = new THREE.Mesh(new THREE.BoxGeometry(0.60, 1.16, 0.055), edgeMat);
    edgeFrame.position.y = 0.86;
    body.add(edgeFrame);

    // 4 fanned frosted glass app cards behind phone (matching official image!)
    const cardColors = [0x84cc16, 0xf97316, 0xec4899, 0x38bdf8];
    const cards = [];
    cardColors.forEach((col, i) => {
      const idx = i - 1.5;
      const card = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.56, 0.025), glassMat(col, 0.72));
      card.position.set(idx * 0.34, 0.86 - Math.abs(idx) * 0.06, -0.18 - Math.abs(idx) * 0.06);
      card.rotation.y = -idx * 0.18;
      card.rotation.z = -idx * 0.08;
      props.add(card);
      cards.push(card);
    });

    return {
      body, face, props, eyeMeshes: [],
      animate: (t, dt, mode) => {
        rbTex.offset.x += dt * 0.55;
        cards.forEach((c, i) => {
          const idx = i - 1.5;
          const spread = mode === 'guard' ? 0.20 : 0.36;
          c.position.x = idx * spread;
          c.position.z = mode === 'guard' ? 0.24 : (-0.18 - Math.abs(idx) * 0.06);
          c.position.y = 0.86 - Math.abs(idx) * 0.06 + Math.sin(t * 2.4 + i) * 0.035;
        });
      }
    };
  },

  // 06. Claude Duet & Cowork — sculpted terracotta 12-ray sunburst + cream companion orb + doc slates
  '06_claude_duet_cowork': () => {
    const body = new THREE.Group();
    const face = new THREE.Group();
    const props = new THREE.Group();

    const sun = makeSunburstGroup(0xd97757, 12, 1.05);
    sun.position.y = 0.92;
    body.add(sun);

    // Duet companion orb
    const duetOrb = new THREE.Mesh(new THREE.SphereGeometry(0.18, 18, 16), vinylMat(0xf6f4ef, 0.25));
    duetOrb.position.set(0.62, 1.05, 0.22);
    props.add(duetOrb);

    // Cowork floating schedule slates
    const slate1 = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.44, 0.025), glassMat(0xf6f4ef, 0.78));
    slate1.position.set(-0.62, 0.72, 0.15);
    slate1.rotation.y = 0.35;
    const slate2 = slate1.clone();
    slate2.position.set(0.58, 0.52, -0.1);
    slate2.rotation.y = -0.35;
    props.add(slate1, slate2);

    return {
      body, face, props, eyeMeshes: [],
      animate: (t, _dt, mode) => {
        sun.rotation.z = t * (mode === 'cast' ? 2.5 : 0.45);
        const pulse = 1 + Math.sin(t * 3) * 0.06;
        sun.scale.setScalar(pulse);
        duetOrb.position.set(Math.cos(t * 1.8) * 0.65, 0.95 + Math.sin(t * 2.4) * 0.15, Math.sin(t * 1.8) * 0.45);
        slate1.position.y = 0.72 + Math.sin(t * 2.1) * 0.05;
        slate2.position.y = 0.52 + Math.cos(t * 2.1) * 0.05;
      }
    };
  },

  // 07. xAI Grok Bot — black leader bot + 4 colorful orbiting mini bots with tilted white pill eyes
  '07_grok_bot': () => {
    const body = new THREE.Group();
    const face = new THREE.Group();
    const props = new THREE.Group();
    const eyeMeshes = [];

    function makePillEyes(scale = 1.0) {
      const eg = new THREE.Group();
      const mat = neonMat(0xffffff, 1.3);
      for (const sx of [-0.11, 0.11]) {
        const e = new THREE.Mesh(new THREE.CapsuleGeometry(0.038 * scale, 0.10 * scale, 6, 12), mat);
        e.position.set(sx * scale, 0, 0);
        e.rotation.z = 0.22;
        eg.add(e);
      }
      return eg;
    }

    const leader = new THREE.Mesh(new THREE.SphereGeometry(0.42, 24, 20), vinylMat(0x1e2433, 0.16));
    leader.position.y = 0.78;
    leader.scale.set(1.08, 0.95, 0.95);
    body.add(leader);

    const leaderRim = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.018, 8, 36), neonMat(0x38bdf8, 1.5));
    leaderRim.position.y = 0.78;
    leaderRim.rotation.x = Math.PI / 2.2;
    props.add(leaderRim);

    const leaderEyes = makePillEyes(1.15);
    leaderEyes.position.set(0, 0.82, 0.40);
    face.add(leaderEyes);
    eyeMeshes.push(leaderEyes);

    // 4 colorful orbiting mini-bots from the official Grok Bot graphic!
    const miniSpecs = [
      { col: 0x00bfa5, r: 0.18, ang: 0.4, dist: 0.68, y: 1.25 },
      { col: 0x007bff, r: 0.21, ang: 1.9, dist: 0.72, y: 1.10 },
      { col: 0xff5722, r: 0.19, ang: 3.5, dist: 0.68, y: 0.55 },
      { col: 0x7c4dff, r: 0.15, ang: 5.0, dist: 0.65, y: 1.02 }
    ];
    const minis = [];
    miniSpecs.forEach(s => {
      const mg = new THREE.Group();
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(s.r, 16, 14), vinylMat(s.col, 0.22));
      mg.add(mesh);
      const pe = makePillEyes(s.r * 2.4);
      pe.position.set(0, 0.02, s.r * 0.95);
      mg.add(pe);
      props.add(mg);
      minis.push({ group: mg, spec: s });
    });

    return {
      body, face, props, eyeMeshes,
      animate: (t, _dt, mode) => {
        const speed = mode === 'attack' || mode === 'cast' ? 3.5 : 1.1;
        minis.forEach((m, i) => {
          const a = m.spec.ang + t * speed;
          const d = mode === 'attack' ? m.spec.dist * 1.25 : m.spec.dist;
          m.group.position.set(Math.cos(a) * d, m.spec.y + Math.sin(t * 2.5 + i) * 0.08, Math.sin(a) * d * 0.7);
          m.group.rotation.y = Math.sin(t + i) * 0.3;
        });
      }
    };
  },

  // 08. Microsoft Copilot — braided TorusKnot holographic core + armor ring + frosted glass panels
  '08_microsoft_copilot': () => {
    const body = new THREE.Group();
    const face = new THREE.Group();
    const props = new THREE.Group();

    const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(0.32, 0.10, 72, 16, 2, 3), vinylMat(0x0078d4, 0.18));
    knot.position.y = 0.90;
    body.add(knot);

    const armorRing = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.045, 12, 32), metalMat(0xe2e8f0, 0.22, 0.85));
    armorRing.position.y = 0.90;
    body.add(armorRing);

    const uiTex = makeTextCanvasTexture('Copilot', '#f8fafc', '#0f172a', 'Autopilot');
    const panelMat = new THREE.MeshStandardMaterial({ map: uiTex, transparent: true, opacity: 0.9, roughness: 0.2 });
    const panelL = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.62, 0.03), panelMat);
    panelL.position.set(-0.62, 0.86, 0.18);
    panelL.rotation.y = 0.45;
    const panelR = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.62, 0.03), glassMat(0x00b7c3, 0.72));
    panelR.position.set(0.62, 0.86, 0.18);
    panelR.rotation.y = -0.45;
    props.add(panelL, panelR);

    return {
      body, face, props, eyeMeshes: [],
      animate: (t, _dt, mode) => {
        knot.rotation.y = t * 0.85;
        knot.rotation.x = t * 0.45;
        const guard = mode === 'guard';
        panelL.position.x = guard ? -0.24 : -0.62;
        panelR.position.x = guard ? 0.24 : 0.62;
        panelL.position.z = guard ? 0.48 : 0.18;
        panelR.position.z = guard ? 0.48 : 0.18;
        panelL.rotation.y = guard ? 0.08 : 0.45;
        panelR.rotation.y = guard ? -0.08 : -0.45;
      }
    };
  },

  // 09. Manus — stylized 3D finger-snap hand mascot + 3 glowing sparks + 4 orbiting slides
  '09_manus': () => {
    const body = new THREE.Group();
    const face = new THREE.Group();
    const props = new THREE.Group();

    const handMat = vinylMat(0x52525b, 0.22);
    const cuffMat = neonMat(0xf8fafc, 0.55);

    const hand = new THREE.Group();
    hand.position.y = 0.80;
    const palm = new THREE.Mesh(new THREE.SphereGeometry(0.28, 18, 16), handMat);
    palm.scale.set(1.05, 0.92, 0.75);
    hand.add(palm);

    // Pointing / Snapping fingers
    const f1 = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.34, 8, 12), handMat);
    f1.position.set(-0.26, 0.12, 0.06);
    f1.rotation.z = 1.25;
    hand.add(f1);

    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.065, 0.26, 8, 12), handMat);
    thumb.position.set(-0.12, 0.26, 0.12);
    thumb.rotation.z = 0.4;
    hand.add(thumb);

    // Curled fingers
    for (let i = 0; i < 3; i++) {
      const cf = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 10), handMat);
      cf.position.set(0.16, -0.08 + i * 0.11, 0.12);
      hand.add(cf);
    }

    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.19, 0.16, 16), cuffMat);
    cuff.position.set(0.24, -0.18, -0.05);
    cuff.rotation.z = -0.6;
    hand.add(cuff);
    body.add(hand);

    // 3 amber snap sparks above fingers
    const sparks = [];
    for (let i = 0; i < 3; i++) {
      const a = -0.5 + i * 0.5;
      const sp = new THREE.Mesh(new THREE.CapsuleGeometry(0.025, 0.15, 6, 10), neonMat(0xf59e0b, 2.0));
      sp.position.set(-0.22 + Math.sin(a) * 0.22, 1.32 + Math.cos(a) * 0.12, 0.08);
      sp.rotation.z = -a;
      props.add(sp);
      sparks.push(sp);
    }

    // 4 orbiting presentation slides
    const slides = [];
    for (let i = 0; i < 4; i++) {
      const sl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.20, 0.02), glassMat(0xfef3c7, 0.85));
      props.add(sl);
      slides.push(sl);
    }

    return {
      body, face, props, eyeMeshes: [],
      animate: (t, _dt, mode) => {
        hand.rotation.z = Math.sin(t * 2.5) * 0.12 + (mode === 'attack' ? -0.45 : 0);
        sparks.forEach((s, i) => {
          const sc = mode === 'cast' || mode === 'attack' ? 1.6 : 0.85 + Math.sin(t * 6 + i) * 0.25;
          s.scale.setScalar(sc);
        });
        slides.forEach((sl, i) => {
          const a = t * 1.4 + (i * Math.PI) / 2;
          sl.position.set(Math.cos(a) * 0.72, 0.78 + Math.sin(t * 2 + i) * 0.14, Math.sin(a) * 0.55);
          sl.rotation.y = -a;
        });
      }
    };
  },

  // 10. Genspark — obsidian + luminous white rounded bar + 3 multi-scale 4-pointed stars
  '10_genspark': () => {
    const body = new THREE.Group();
    const face = new THREE.Group();
    const props = new THREE.Group();

    const bar = new THREE.Mesh(new THREE.CapsuleGeometry(0.10, 0.92, 10, 18), neonMat(0xffffff, 1.1));
    bar.rotation.z = Math.PI / 2;
    bar.position.y = 0.34;
    body.add(bar);

    const starBig = new THREE.Mesh(makeFourPointStar(0.44, 0.12, 0.14), neonMat(0xffffff, 1.8));
    starBig.position.set(-0.22, 0.98, 0);
    const starMed = new THREE.Mesh(makeFourPointStar(0.28, 0.08, 0.11), neonMat(0xc084fc, 1.9));
    starMed.position.set(0.32, 1.18, 0.08);
    const starSm = new THREE.Mesh(makeFourPointStar(0.20, 0.06, 0.09), neonMat(0x38bdf8, 1.9));
    starSm.position.set(0.30, 0.68, 0.12);
    body.add(starBig, starMed, starSm);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.018, 8, 40), neonMat(0xa855f7, 1.5));
    ring.position.y = 0.92;
    ring.rotation.x = 1.1;
    props.add(ring);

    return {
      body, face, props, eyeMeshes: [],
      animate: (t, _dt, mode) => {
        const sp = mode === 'cast' ? 3.5 : 1.0;
        starBig.rotation.y = t * 1.1 * sp;
        starMed.rotation.y = -t * 1.6 * sp;
        starSm.rotation.y = t * 2.0 * sp;
        starBig.position.y = 0.98 + Math.sin(t * 2.5) * 0.06;
        starMed.position.y = 1.18 + Math.cos(t * 3.0) * 0.07;
        ring.rotation.z = t * 1.5;
      }
    };
  },

  // 11. Perplexity — intersecting geometric double-hex crystal prism + glowing teal core
  '11_perplexity': () => {
    const body = new THREE.Group();
    const face = new THREE.Group();
    const props = new THREE.Group();

    const frameMat = metalMat(0xf8fafc, 0.15, 0.85);
    const prismGroup = new THREE.Group();
    prismGroup.position.y = 0.92;

    for (let i = 0; i < 4; i++) {
      const sq = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.66, 0.055), glassMat(0x1fb8cd, 0.42));
      sq.rotation.y = (i * Math.PI) / 4;
      prismGroup.add(sq);
      const wire = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.024, 6, 6), frameMat);
      wire.rotation.y = (i * Math.PI) / 4;
      prismGroup.add(wire);
    }

    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), neonMat(0x22d3ee, 2.0));
    prismGroup.add(core);
    body.add(prismGroup);

    const scanRing = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.016, 8, 40), neonMat(0x1fb8cd, 1.6));
    scanRing.rotation.x = Math.PI / 2;
    scanRing.position.y = 0.55;
    props.add(scanRing);

    return {
      body, face, props, eyeMeshes: [],
      animate: (t) => {
        prismGroup.rotation.y = t * 0.8;
        core.rotation.x = t * 1.8;
        scanRing.position.y = 0.92 + Math.sin(t * 2.6) * 0.35;
      }
    };
  },

  // 12. Devin 2.0 — 3 interlocking dark carbon rounded hexagons with glowing teal seams
  '12_devin': () => {
    const body = new THREE.Group();
    const face = new THREE.Group();
    const props = new THREE.Group();

    const carbon = metalMat(0x3b4454, 0.24, 0.85);
    const seamMat = neonMat(0x2dd4bf, 2.2);
    const hexGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.26, 6);
    hexGeo.rotateX(Math.PI / 2);

    const positions = [
      [-0.24, 1.12, 0],
      [0.24, 0.86, 0],
      [-0.24, 0.60, 0]
    ];
    const hexes = [];
    positions.forEach(([x, y, z]) => {
      const hg = new THREE.Group();
      hg.position.set(x, y, z);
      hg.add(new THREE.Mesh(hexGeo, carbon));
      const trim = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.022, 6, 6), seamMat);
      trim.position.z = 0.135;
      hg.add(trim);
      body.add(hg);
      hexes.push(hg);
    });

    const bpRing = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.018, 8, 48), neonMat(0x2dd4bf, 1.3));
    bpRing.position.set(0, 0.88, -0.15);
    props.add(bpRing);

    return {
      body, face, props, eyeMeshes: [],
      animate: (t) => {
        hexes.forEach((h, i) => {
          h.position.z = Math.sin(t * 2.6 + i * 2.1) * 0.09;
        });
        bpRing.rotation.z = -t * 0.7;
      }
    };
  },

  // 13. OpenAI Codex — iridescent violet-blue luminous orb + 3 parallel container rings + < /> brackets
  '13_openai_codex': () => {
    const body = new THREE.Group();
    const face = new THREE.Group();
    const props = new THREE.Group();

    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(0.38, 28, 22),
      new THREE.MeshPhysicalMaterial({
        color: 0x818cf8,
        emissive: 0x6366f1,
        emissiveIntensity: 0.75,
        roughness: 0.14,
        metalness: 0.2,
        clearcoat: 1.0
      })
    );
    orb.position.y = 0.90;
    body.add(orb);

    const rings = [];
    const ringColors = [0xa5b4fc, 0x60a5fa, 0xc4b5fd];
    for (let i = 0; i < 3; i++) {
      const r = new THREE.Mesh(new THREE.TorusGeometry(0.55 + i * 0.11, 0.024, 10, 42), neonMat(ringColors[i], 1.5));
      r.position.y = 0.90;
      r.rotation.set(0.5 * i, 0.8 * i, 0);
      props.add(r);
      rings.push(r);
    }

    return {
      body, face, props, eyeMeshes: [],
      animate: (t, _dt, mode) => {
        const sp = mode === 'attack' || mode === 'cast' ? 3.2 : 1.0;
        rings[0].rotation.x = t * 1.4 * sp;
        rings[1].rotation.y = -t * 1.7 * sp;
        rings[2].rotation.z = t * 1.2 * sp;
        rings[2].rotation.x = Math.PI / 3;
      }
    };
  },

  // 14. Claude Code — sleek black terminal monolith (>_) crowned by terracotta sunburst + 2 subagent cubes
  '14_claude_code': () => {
    const body = new THREE.Group();
    const face = new THREE.Group();
    const props = new THREE.Group();

    const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.56, 0.42), metalMat(0x18181b, 0.28, 0.8));
    chassis.position.y = 0.58;
    body.add(chassis);

    const termTex = makeTextCanvasTexture('>_', '#09090b', '#d97757', 'claude-code');
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.68, 0.44),
      new THREE.MeshBasicMaterial({ map: termTex })
    );
    screen.position.set(0, 0.58, 0.215);
    body.add(screen);

    const crown = makeSunburstGroup(0xd97757, 10, 0.62);
    crown.position.y = 1.22;
    body.add(crown);

    const subL = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.20, 0.20), neonMat(0xf59e0b, 1.2));
    const subR = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.20, 0.20), neonMat(0xd97757, 1.2));
    props.add(subL, subR);

    return {
      body, face, props, eyeMeshes: [],
      animate: (t) => {
        crown.rotation.z = t * 0.9;
        subL.position.set(-0.68, 0.88 + Math.sin(t * 3) * 0.12, Math.cos(t * 2) * 0.18);
        subR.position.set(0.68, 0.88 + Math.cos(t * 3) * 0.12, Math.sin(t * 2) * 0.18);
        subL.rotation.y = t * 1.5;
        subR.rotation.y = -t * 1.5;
      }
    };
  },

  // 15. GitHub Copilot — pastel rainbow Octocat mascot + 6 floating colorful commit pixel cubes!
  '15_github_copilot': () => {
    const body = new THREE.Group();
    const face = new THREE.Group();
    const props = new THREE.Group();
    const eyeMeshes = [];

    const headMat = vinylMat(0xeef2ff, 0.24);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.46, 24, 20), headMat);
    head.position.y = 0.78;
    head.scale.set(1.12, 0.95, 0.92);
    body.add(head);

    // Cat ears
    const earGeo = new THREE.ConeGeometry(0.16, 0.30, 14);
    const earL = new THREE.Mesh(earGeo, vinylMat(0xfbcfe8, 0.25));
    earL.position.set(-0.32, 1.18, 0);
    earL.rotation.z = 0.35;
    const earR = new THREE.Mesh(earGeo, vinylMat(0xd9f99d, 0.25));
    earR.position.set(0.32, 1.18, 0);
    earR.rotation.z = -0.35;
    body.add(earL, earR);

    // Small pastel body base
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.32, 0.34, 18), vinylMat(0xbae6fd, 0.25));
    torso.position.y = 0.26;
    body.add(torso);

    // Peach face plate
    const fPlate = new THREE.Mesh(new THREE.SphereGeometry(0.36, 20, 16), vinylMat(0xfecaca, 0.45));
    fPlate.scale.set(1.08, 0.84, 0.48);
    fPlate.position.set(0, 0.74, 0.28);
    face.add(fPlate);

    const eyeL = makeGlossyEye(0.082, 0.105, 0.048, 0x1e1b4b);
    eyeL.position.set(-0.15, 0.78, 0.44);
    const eyeR = makeGlossyEye(0.082, 0.105, 0.048, 0x1e1b4b);
    eyeR.position.set(0.15, 0.78, 0.44);
    face.add(eyeL, eyeR);
    eyeMeshes.push(eyeL, eyeR);

    // Whiskers
    const wMat = vinylMat(0x93c5fd, 0.3);
    for (const side of [-1, 1]) {
      for (const dy of [-0.04, 0.03]) {
        const w = new THREE.Mesh(new THREE.CapsuleGeometry(0.015, 0.16, 4, 8), wMat);
        w.position.set(side * 0.48, 0.66 + dy, 0.24);
        w.rotation.z = Math.PI / 2 + side * dy * 2;
        face.add(w);
      }
    }

    // 6 colorful commit pixel cubes from official image!
    const pxColors = [0x22c55e, 0x3b82f6, 0xf97316, 0xa855f7, 0xf472b6, 0xeab308];
    const pixels = [];
    pxColors.forEach((c, i) => {
      const px = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.15, 0.15), neonMat(c, 0.9));
      props.add(px);
      pixels.push(px);
    });

    return {
      body, face, props, eyeMeshes,
      animate: (t) => {
        earL.rotation.z = 0.35 + Math.sin(t * 4) * 0.06;
        earR.rotation.z = -0.35 - Math.sin(t * 4) * 0.06;
        pixels.forEach((p, i) => {
          const a = t * 1.2 + (i * Math.PI * 2) / 6;
          p.position.set(Math.cos(a) * 0.74, 0.45 + ((i % 3) * 0.28) + Math.sin(t * 3 + i) * 0.08, Math.sin(a) * 0.55);
          p.rotation.set(t + i, t * 0.8, 0);
        });
      }
    };
  },

  // 16. Cursor — sharp metallic isometric cube + inner glowing 3D cursor arrow + wireframe shell
  '16_cursor': () => {
    const body = new THREE.Group();
    const face = new THREE.Group();
    const props = new THREE.Group();

    const cubeGroup = new THREE.Group();
    cubeGroup.position.y = 0.90;

    const hexShell = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.68, 0.68), metalMat(0x1f1f1d, 0.20, 0.88));
    hexShell.rotation.set(0.62, Math.PI / 4, 0);
    cubeGroup.add(hexShell);

    const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.68, 3), neonMat(0xf8fafc, 1.5));
    arrow.position.set(0, 0, 0.28);
    arrow.rotation.x = Math.PI / 2;
    cubeGroup.add(arrow);
    body.add(cubeGroup);

    const wire = new THREE.Mesh(
      new THREE.BoxGeometry(0.88, 0.88, 0.88),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b, wireframe: true, transparent: true, opacity: 0.45 })
    );
    wire.position.y = 0.90;
    props.add(wire);

    return {
      body, face, props, eyeMeshes: [],
      animate: (t, _dt, mode) => {
        cubeGroup.rotation.y = Math.sin(t * 2.2) * 0.35;
        wire.rotation.x = t * (mode === 'attack' ? 4.0 : 1.1);
        wire.rotation.y = -t * 1.4;
      }
    };
  },

  // 17. OpenClaw — glowing crimson spherical bot + 2 curved antennae + 2 claws + bright mint neon eyes!
  '17_openclaw': () => {
    const body = new THREE.Group();
    const face = new THREE.Group();
    const props = new THREE.Group();
    const eyeMeshes = [];

    const redMat = vinylMat(0xe53935, 0.25);
    redMat.emissive = new THREE.Color(0x991b1b);
    redMat.emissiveIntensity = 0.45;

    const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.46, 24, 20), redMat);
    sphere.position.y = 0.72;
    body.add(sphere);

    // 2 stubby legs
    for (const sx of [-0.16, 0.16]) {
      const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.16, 6, 12), redMat);
      leg.position.set(sx, 0.22, 0);
      body.add(leg);
    }

    // 2 curved glowing antennae
    for (const sx of [-1, 1]) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sx * 0.16, 1.10, 0),
        new THREE.Vector3(sx * 0.28, 1.32, 0.05),
        new THREE.Vector3(sx * 0.42, 1.24, 0.08)
      ]);
      const ant = new THREE.Mesh(new THREE.TubeGeometry(curve, 14, 0.032, 8, false), neonMat(0xf87171, 1.5));
      props.add(ant);
    }

    // 2 cute round claw hands
    const clawL = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 12), redMat);
    clawL.scale.set(1.25, 0.85, 0.85);
    clawL.position.set(-0.56, 0.74, 0.10);
    const clawR = clawL.clone();
    clawR.position.x = 0.56;
    props.add(clawL, clawR);

    // Iconic black ring + glowing mint-cyan eyes!
    for (const sx of [-0.15, 0.15]) {
      const eg = new THREE.Group();
      eg.position.set(sx, 0.82, 0.42);
      eg.add(new THREE.Mesh(new THREE.SphereGeometry(0.085, 14, 12), vinylMat(0x09090b, 0.1)));
      const iris = new THREE.Mesh(new THREE.SphereGeometry(0.052, 12, 10), neonMat(0x2ee6d6, 2.4));
      iris.position.z = 0.055;
      eg.add(iris);
      face.add(eg);
      eyeMeshes.push(eg);
    }

    return {
      body, face, props, eyeMeshes,
      animate: (t, _dt, mode) => {
        const snap = mode === 'attack' || mode === 'cast' ? 0.22 : 0.06;
        clawL.position.z = 0.10 + Math.sin(t * 5) * snap;
        clawR.position.z = 0.10 + Math.cos(t * 5) * snap;
        clawL.rotation.z = Math.sin(t * 4) * 0.25;
        clawR.rotation.z = -Math.sin(t * 4) * 0.25;
      }
    };
  },

  // 18. Naver Bird — gradient 4-leaf Clova outline ring + sharp emerald crystal bird inside
  '18_naver_bird': () => {
    const body = new THREE.Group();
    const face = new THREE.Group();
    const props = new THREE.Group();

    const pts = [];
    for (let i = 0; i <= 64; i++) {
      const th = (i / 64) * Math.PI * 2;
      const rad = 0.56 * (1 + 0.24 * Math.cos(4 * (th - Math.PI / 4)));
      pts.push(new THREE.Vector3(Math.cos(th) * rad, Math.sin(th) * rad, 0));
    }
    const curve = new THREE.CatmullRomCurve3(pts, true);
    const tubeGeo = new THREE.TubeGeometry(curve, 72, 0.085, 14, true);

    // Apply magenta -> violet -> cyan vertex colors matching Clova X logo!
    const pos = tubeGeo.attributes.position;
    const cols = [];
    const c1 = new THREE.Color(0xff007f);
    const c2 = new THREE.Color(0x7c3aed);
    const c3 = new THREE.Color(0x00d2ff);
    for (let i = 0; i < pos.count; i++) {
      const t = (pos.getX(i) + 0.7) / 1.4;
      const col = t < 0.5 ? c1.clone().lerp(c2, t * 2) : c2.clone().lerp(c3, (t - 0.5) * 2);
      cols.push(col.r, col.g, col.b);
    }
    tubeGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));

    const clovaRing = new THREE.Mesh(
      tubeGeo,
      new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.2, clearcoat: 0.7 })
    );
    clovaRing.position.y = 0.90;
    body.add(clovaRing);

    // Crystal green Bird emblem inside
    const bird = new THREE.Group();
    bird.position.y = 0.90;
    const wingGeo = new THREE.ConeGeometry(0.14, 0.42, 4);
    const wL = new THREE.Mesh(wingGeo, neonMat(0x03c75a, 1.5));
    wL.position.set(-0.16, 0.04, 0);
    wL.rotation.z = 0.95;
    const wR = new THREE.Mesh(wingGeo, neonMat(0x03c75a, 1.5));
    wR.position.set(0.16, 0.04, 0);
    wR.rotation.z = -0.95;
    bird.add(wL, wR);
    body.add(bird);

    const apiRing = new THREE.Mesh(new THREE.TorusGeometry(0.76, 0.015, 8, 42), neonMat(0x03c75a, 1.4));
    apiRing.position.y = 0.90;
    apiRing.rotation.x = Math.PI / 2;
    props.add(apiRing);

    return {
      body, face, props, eyeMeshes: [],
      animate: (t) => {
        clovaRing.rotation.y = Math.sin(t * 1.4) * 0.35;
        wL.rotation.z = 0.95 + Math.sin(t * 7) * 0.22;
        wR.rotation.z = -0.95 - Math.sin(t * 7) * 0.22;
        apiRing.rotation.z = t * 2.4;
      }
    };
  },

  // 19. Kakao Toktokbaksa — cheerful Kakao-yellow rounded mascot + scholar mortarboard + alert bubbles
  '19_kakao_toktokbaksa': () => {
    const body = new THREE.Group();
    const face = new THREE.Group();
    const props = new THREE.Group();
    const eyeMeshes = [];

    const kakaoYellow = vinylMat(0xfee500, 0.24);
    const kakaoBrown = vinylMat(0x3c1e1e, 0.30);

    const torso = new THREE.Mesh(new THREE.SphereGeometry(0.46, 24, 20), kakaoYellow);
    torso.position.y = 0.68;
    torso.scale.set(1.06, 0.98, 0.94);
    body.add(torso);

    // Speech-bubble tail at bottom-back
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.28, 12), kakaoYellow);
    tail.position.set(-0.34, 0.34, -0.10);
    tail.rotation.z = 0.9;
    body.add(tail);

    // Scholar mortarboard hat (박사!)
    const capBase = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.22, 0.10, 16), kakaoBrown);
    capBase.position.y = 1.15;
    const capTop = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.035, 0.54), kakaoBrown);
    capTop.position.y = 1.22;
    capTop.rotation.y = Math.PI / 4;
    const tassel = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 10), neonMat(0xf59e0b, 1.4));
    tassel.position.set(0.28, 1.14, 0.14);
    props.add(capBase, capTop, tassel);

    const eyeL = makeGlossyEye(0.058, 0.068, 0.04, 0x3c1e1e);
    eyeL.position.set(-0.15, 0.76, 0.42);
    const eyeR = makeGlossyEye(0.058, 0.068, 0.04, 0x3c1e1e);
    eyeR.position.set(0.15, 0.76, 0.42);
    face.add(eyeL, eyeR);
    eyeMeshes.push(eyeL, eyeR);

    // 2 floating yellow speech-bubble alert drones
    const b1 = new THREE.Mesh(new THREE.SphereGeometry(0.13, 14, 12), neonMat(0xfee500, 0.9));
    const b2 = new THREE.Mesh(new THREE.SphereGeometry(0.10, 14, 12), neonMat(0xffffff, 1.1));
    props.add(b1, b2);

    return {
      body, face, props, eyeMeshes,
      animate: (t) => {
        b1.position.set(-0.68, 1.02 + Math.sin(t * 3.5) * 0.12, 0.22);
        b2.position.set(0.68, 0.82 + Math.cos(t * 3.5) * 0.12, 0.26);
        capTop.rotation.y = Math.PI / 4 + Math.sin(t * 2) * 0.08;
      }
    };
  },

  // 20. SKT A. — translucent blue-gold oil-swirl crystal orb + bold white 3D "A." + soundwave ring
  '20_skt_aster_adot': () => {
    const body = new THREE.Group();
    const face = new THREE.Group();
    const props = new THREE.Group();

    const swirlOrb = new THREE.Mesh(
      new THREE.SphereGeometry(0.50, 28, 22),
      new THREE.MeshPhysicalMaterial({
        map: getSwirlTexture(),
        roughness: 0.14,
        metalness: 0.05,
        clearcoat: 1.0,
        transparent: true,
        opacity: 0.88
      })
    );
    swirlOrb.position.y = 0.86;
    body.add(swirlOrb);

    const aTex = makeTextCanvasTexture('A.', 'rgba(0,0,0,0)', '#ffffff');
    const aBadge = new THREE.Mesh(
      new THREE.PlaneGeometry(0.52, 0.34),
      new THREE.MeshBasicMaterial({ map: aTex, transparent: true })
    );
    aBadge.position.set(0, 0.86, 0.52);
    body.add(aBadge);

    const wave1 = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.022, 10, 48), neonMat(0x0ea5e9, 1.6));
    wave1.position.y = 0.86;
    wave1.rotation.x = Math.PI / 2.4;
    const wave2 = new THREE.Mesh(new THREE.TorusGeometry(0.76, 0.015, 8, 48), neonMat(0xf59e0b, 1.4));
    wave2.position.y = 0.86;
    wave2.rotation.x = -Math.PI / 2.8;
    props.add(wave1, wave2);

    return {
      body, face, props, eyeMeshes: [],
      animate: (t) => {
        swirlOrb.rotation.y = t * 0.65;
        wave1.rotation.z = t * 1.4;
        wave2.rotation.z = -t * 1.1;
      }
    };
  }
};

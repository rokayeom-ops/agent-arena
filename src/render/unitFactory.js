import * as THREE from '../../vendor/three.module.js';
import { TYPES } from '../data/types.js';
import { UNIT_BUILDERS } from './unitBuilders.js';
import { neonMat, glassMat } from './materials.js';

let gltfLoaderPromise = null;
let modelManifestPromise = null;

async function getGltfLoader() {
  if (!gltfLoaderPromise) {
    gltfLoaderPromise = import('../../vendor/GLTFLoader.js').then(({ GLTFLoader }) => new GLTFLoader());
  }
  return gltfLoaderPromise;
}

const GLB_CLIP_MODES = ['idle', 'attack', 'cast', 'hit', 'guard', 'ko'];

function mapGlbActions(mixer, clips) {
  const actions = new Map();
  if (!clips || clips.length === 0) return actions;

  for (const mode of GLB_CLIP_MODES) {
    let clip = clips.find(c => (c.name || '').trim().toLowerCase() === mode);
    if (!clip) {
      clip = clips.find(c => (c.name || '').toLowerCase().includes(mode));
    }
    if (clip) {
      const action = mixer.clipAction(clip);
      if (mode === 'idle') {
        action.setLoop(THREE.LoopRepeat, Infinity);
      } else {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = mode === 'ko';
      }
      actions.set(mode, action);
    }
  }

  // Fallback to clip 0 for idle if no clip matched 'idle'
  if (!actions.has('idle')) {
    const fallback = mixer.clipAction(clips[0]);
    fallback.setLoop(THREE.LoopRepeat, Infinity);
    actions.set('idle', fallback);
  }
  return actions;
}

async function getAvailableGlbModels() {
  if (!modelManifestPromise) {
    modelManifestPromise = fetch('./assets/models/manifest.json')
      .then(r => (r.ok ? r.json() : { models: [] }))
      .then(j => new Set(Array.isArray(j.models) ? j.models : []))
      .catch(() => new Set());
  }
  return modelManifestPromise;
}

export async function createAgentUnit(agent) {
  const root = new THREE.Group();
  root.name = `unit_${agent.id}`;

  const typeInfo = TYPES[agent.type] || TYPES.CLOUD;

  // Pedestal: glowing attribute ring + soft contact shadow
  const pedestal = new THREE.Group();
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.72, 28),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.42 })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.015;
  pedestal.add(shadow);

  const auraRing = new THREE.Mesh(
    new THREE.RingGeometry(0.66, 0.78, 36),
    new THREE.MeshBasicMaterial({ color: typeInfo.hex, side: THREE.DoubleSide, transparent: true, opacity: 0.82 })
  );
  auraRing.rotation.x = -Math.PI / 2;
  auraRing.position.y = 0.025;
  pedestal.add(auraRing);
  root.add(pedestal);

  // Rig group (holds body/face/props or loaded GLB)
  const rig = new THREE.Group();
  root.add(rig);

  // VFX & Status sockets
  const sockets = new THREE.Group();
  const socketFront = new THREE.Object3D();
  socketFront.position.set(0, 0.85, 0.8);
  const socketCenter = new THREE.Object3D();
  socketCenter.position.set(0, 0.82, 0);
  const socketTop = new THREE.Object3D();
  socketTop.position.set(0, 1.75, 0);
  sockets.add(socketFront, socketCenter, socketTop);
  root.add(sockets);

  // Persistent status visual overlays (toggled by state)
  const statusGroup = new THREE.Group();
  root.add(statusGroup);

  const shieldDome = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.95, 1),
    glassMat(0x38bdf8, 0.28)
  );
  shieldDome.position.set(0, 0.85, 0);
  const shieldWire = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.96, 1),
    new THREE.MeshBasicMaterial({ color: 0x7dd3fc, wireframe: true, transparent: true, opacity: 0.55 })
  );
  shieldDome.add(shieldWire);
  shieldDome.visible = false;
  statusGroup.add(shieldDome);

  const blockedX = new THREE.Group();
  blockedX.position.set(0, 0.9, 0.78);
  const barMat = neonMat(0xef4444, 2.2);
  const bx1 = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.09, 0.06), barMat);
  bx1.rotation.z = Math.PI / 4;
  const bx2 = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.09, 0.06), barMat);
  bx2.rotation.z = -Math.PI / 4;
  blockedX.add(bx1, bx2);
  blockedX.visible = false;
  statusGroup.add(blockedX);

  const hallucinateOrbit = new THREE.Group();
  hallucinateOrbit.position.set(0, 1.65, 0);
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3;
    const s = new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 0), neonMat(0xc084fc, 2.0));
    s.position.set(Math.cos(a) * 0.42, 0, Math.sin(a) * 0.42);
    hallucinateOrbit.add(s);
  }
  hallucinateOrbit.visible = false;
  statusGroup.add(hallucinateOrbit);

  const overloadRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.75, 0.035, 8, 32),
    neonMat(0xf97316, 2.2)
  );
  overloadRing.rotation.x = Math.PI / 2;
  overloadRing.position.y = 0.45;
  overloadRing.visible = false;
  statusGroup.add(overloadRing);

  const rateLimitRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.78, 0.025, 6, 16),
    neonMat(0xfacc15, 2.2)
  );
  rateLimitRing.rotation.x = Math.PI / 2;
  rateLimitRing.position.y = 0.95;
  rateLimitRing.visible = false;
  statusGroup.add(rateLimitRing);

  // Try Phase 2 optional .glb model via manifest.json (eliminates 404 console spam!)
  let customAnimate = null;
  let eyeMeshes = [];
  let mixer = null;
  let glbActions = new Map();
  let activeGlbAction = null;

  const availableModels = await getAvailableGlbModels();
  let loadedGlb = false;
  if (availableModels.has(agent.id)) {
    try {
      const gltfLoader = await getGltfLoader();
      const glbPath = `./assets/models/${agent.id}.glb`;
      const gltf = await gltfLoader.loadAsync(glbPath);
      const model = gltf.scene;
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      const scale = size.y > 0 ? 1.55 / size.y : 1;
      model.scale.setScalar(scale);
      const box2 = new THREE.Box3().setFromObject(model);
      model.position.y -= box2.min.y;
      rig.add(model);
      if (gltf.animations?.length) {
        mixer = new THREE.AnimationMixer(model);
        glbActions = mapGlbActions(mixer, gltf.animations);
        const idleAction = glbActions.get('idle');
        if (idleAction) {
          idleAction.play();
          activeGlbAction = idleAction;
        }
      }
      loadedGlb = true;
    } catch {
      // Fallback to procedural sculptural 3D unit
    }
  }

  if (!loadedGlb) {
    const builder = UNIT_BUILDERS[agent.id] || UNIT_BUILDERS['01_meta_muse'];
    const built = builder();
    rig.add(built.body, built.face, built.props);
    customAnimate = built.animate;
    eyeMeshes = built.eyeMeshes || [];
  }

  // Enable shadow casting on meshes
  rig.traverse(obj => {
    if (obj.isMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });

  // Collect unique materials for hit flash (deduplicated via Set so shared materials never double-flash)
  const flashTargets = [];
  const seenFlashMats = new Set();
  rig.traverse(obj => {
    if (!obj.isMesh || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat || seenFlashMats.has(mat) || !('emissive' in mat)) continue;
      seenFlashMats.add(mat);
      flashTargets.push({
        mat,
        origEmissive: mat.emissive.clone(),
        origIntensity: mat.emissiveIntensity ?? 0
      });
    }
  });

  // Motion controller state
  const state = {
    mode: 'idle',
    modeTime: 0,
    modeDur: 0,
    flashTimer: 0,
    blinkTimer: 2.5 + Math.random() * 2.5,
    isKo: false,
    statuses: {
      approval: false,
      debuff: null
    }
  };

  function transitionGlbClip(mode, fadeDur = 0.14) {
    if (!mixer || glbActions.size === 0) return;
    const target = glbActions.get(mode) || glbActions.get('idle');
    if (!target) return;
    if (activeGlbAction === target) {
      if (mode !== 'idle') {
        target.reset();
        target.play();
      }
      return;
    }
    target.reset();
    target.enabled = true;
    target.setEffectiveTimeScale(1);
    target.setEffectiveWeight(1);
    target.play();
    if (activeGlbAction) {
      activeGlbAction.crossFadeTo(target, fadeDur, false);
    }
    activeGlbAction = target;
  }

  function playMotion(mode, duration = 0.55) {
    state.mode = mode;
    state.modeTime = 0;
    state.modeDur = duration;
    if (mode === 'ko') state.isKo = true;
    if (mode === 'idle') state.isKo = false;
    transitionGlbClip(mode, mode === 'hit' ? 0.08 : 0.14);
  }

  function triggerHitFlash(duration = 0.11) {
    state.flashTimer = duration;
    for (const ft of flashTargets) {
      ft.mat.emissive.setHex(0xffffff);
      ft.mat.emissiveIntensity = 1.6;
    }
  }

  function setStatusVisuals(debuffId, approval) {
    state.statuses.debuff = debuffId || null;
    state.statuses.approval = !!approval;
    shieldDome.visible = !!approval;
    blockedX.visible = debuffId === 'BLOCKED';
    hallucinateOrbit.visible = debuffId === 'HALLUCINATION';
    overloadRing.visible = debuffId === 'OVERLOAD';
    rateLimitRing.visible = debuffId === 'RATE_LIMIT';
  }

  function update(t, dt) {
    if (mixer) mixer.update(dt);

    // Rate-limit stutter effect on idle
    const effT = state.statuses.debuff === 'RATE_LIMIT' ? Math.floor(t * 10) / 10 : t;

    // Hit flash decay
    if (state.flashTimer > 0) {
      state.flashTimer -= dt;
      if (state.flashTimer <= 0) {
        for (const ft of flashTargets) {
          ft.mat.emissive.copy(ft.origEmissive);
          ft.mat.emissiveIntensity = ft.origIntensity;
        }
      }
    }

    // Eye blinking for mascots
    if (eyeMeshes.length > 0 && !state.isKo) {
      state.blinkTimer -= dt;
      let sy = 1.0;
      if (state.mode === 'hit') {
        sy = 0.28; // wince!
      } else if (state.blinkTimer < 0) {
        sy = 0.12;
        if (state.blinkTimer < -0.11) state.blinkTimer = 2.6 + Math.random() * 3.0;
      }
      for (const em of eyeMeshes) em.scale.y = sy;
    }

    // Status overlay animations
    if (shieldDome.visible) {
      shieldDome.rotation.y = t * 0.7;
      shieldDome.scale.setScalar(1 + Math.sin(t * 4) * 0.025);
    }
    if (hallucinateOrbit.visible) hallucinateOrbit.rotation.y = t * 3.2;
    if (overloadRing.visible) {
      overloadRing.position.y = 0.35 + ((t * 0.9) % 0.95);
      overloadRing.scale.setScalar(1.0 - ((t * 0.9) % 0.95) * 0.3);
    }
    if (rateLimitRing.visible) rateLimitRing.rotation.z = Math.floor(t * 12) * 0.6;
    if (blockedX.visible) blockedX.scale.setScalar(1 + Math.sin(t * 8) * 0.06);

    auraRing.rotation.z = t * 0.6;

    // Base rig transforms per motion mode
    state.modeTime += dt;
    const p = state.modeDur > 0 ? Math.min(1, state.modeTime / state.modeDur) : 0;

    if (state.mode === 'ko') {
      rig.rotation.x = THREE.MathUtils.lerp(0, -1.35, Math.min(1, p * 1.4));
      rig.position.y = THREE.MathUtils.lerp(0, -0.25, p);
      rig.scale.setScalar(Math.max(0.01, 1 - Math.max(0, p - 0.55) * 2.1));
      return;
    }

    rig.scale.setScalar(1);
    rig.rotation.set(0, 0, 0);
    rig.position.set(0, Math.sin(effT * 2.6) * 0.055, 0);

    if (state.mode === 'attack') {
      if (p < 0.22) {
        const k = p / 0.22;
        rig.position.z = -0.35 * k;
        rig.rotation.x = -0.18 * k;
      } else if (p < 0.52) {
        const k = (p - 0.22) / 0.30;
        rig.position.z = THREE.MathUtils.lerp(-0.35, 1.55, k);
        rig.position.y += Math.sin(k * Math.PI) * 0.32;
        rig.rotation.x = 0.28 * k;
      } else {
        const k = (p - 0.52) / 0.48;
        rig.position.z = THREE.MathUtils.lerp(1.55, 0, k);
        rig.rotation.x = THREE.MathUtils.lerp(0.28, 0, k);
      }
      if (p >= 1) {
        state.mode = 'idle';
        transitionGlbClip('idle', 0.16);
      }
    } else if (state.mode === 'cast') {
      const k = Math.sin(p * Math.PI);
      rig.position.y += k * 0.32;
      rig.rotation.x = -0.15 * k;
      rig.scale.setScalar(1 + k * 0.08);
      if (p >= 1) {
        state.mode = 'idle';
        transitionGlbClip('idle', 0.16);
      }
    } else if (state.mode === 'hit') {
      const decay = 1 - p;
      rig.position.z = -0.52 * Math.sin(p * Math.PI);
      rig.position.x = Math.sin(p * 42) * 0.14 * decay;
      rig.rotation.x = -0.32 * Math.sin(p * Math.PI);
      if (p >= 1) {
        state.mode = 'idle';
        transitionGlbClip('idle', 0.16);
      }
    } else if (state.mode === 'guard') {
      const k = Math.sin(p * Math.PI);
      rig.position.y -= k * 0.14;
      rig.scale.set(1 + k * 0.07, 1 - k * 0.1, 1 + k * 0.07);
      if (p >= 1) {
        state.mode = 'idle';
        transitionGlbClip('idle', 0.16);
      }
    }

    if (state.statuses.debuff === 'HALLUCINATION') {
      rig.rotation.z += Math.sin(t * 5) * 0.12;
    }

    if (customAnimate) customAnimate(effT, dt, state.mode);
  }

  return {
    root,
    rig,
    sockets: { front: socketFront, center: socketCenter, top: socketTop },
    playMotion,
    triggerHitFlash,
    setStatusVisuals,
    update
  };
}

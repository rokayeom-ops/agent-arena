import * as THREE from '../../vendor/three.module.js';

let cachedPlushBump = null;
let cachedSwirlTex = null;
let cachedRainbowTex = null;
const cachedTextTextures = new Map();

export function disposeObject3D(root) {
  if (!root) return;
  const texKeys = ['map', 'bumpMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap', 'aoMap', 'envMap'];
  const disposedGeo = new Set();
  const disposedMat = new Set();
  const disposedTex = new Set();

  root.traverse((obj) => {
    if (obj.geometry && !obj.geometry.userData?.shared && !disposedGeo.has(obj.geometry)) {
      disposedGeo.add(obj.geometry);
      obj.geometry.dispose();
    }
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m || disposedMat.has(m)) continue;
        disposedMat.add(m);
        for (const k of texKeys) {
          const t = m[k];
          if (t && !t.userData?.shared && !disposedTex.has(t) && typeof t.dispose === 'function') {
            disposedTex.add(t);
            t.dispose();
          }
        }
        if (typeof m.dispose === 'function') m.dispose();
      }
    }
  });
}

export function getPlushBumpMap() {
  if (cachedPlushBump) return cachedPlushBump;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(128, 128);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 100 + Math.floor(Math.random() * 140);
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.userData = { shared: true };
  cachedPlushBump = tex;
  return tex;
}

export function getSwirlTexture() {
  if (cachedSwirlTex) return cachedSwirlTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 256, 256);
  grad.addColorStop(0, '#0284c7');
  grad.addColorStop(0.35, '#0ea5e9');
  grad.addColorStop(0.62, '#f59e0b');
  grad.addColorStop(0.85, '#10b981');
  grad.addColorStop(1, '#0284c7');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 10;
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.arc(128, 128, 24 + i * 24, i * 0.6, i * 0.6 + Math.PI * 1.3);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData = { shared: true };
  cachedSwirlTex = tex;
  return tex;
}

export function getRainbowEdgeTexture() {
  if (cachedRainbowTex) return cachedRainbowTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 32;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 256, 0);
  g.addColorStop(0.0, '#ff4f9a');
  g.addColorStop(0.25, '#8b5cf6');
  g.addColorStop(0.5, '#38bdf8');
  g.addColorStop(0.75, '#fb923c');
  g.addColorStop(1.0, '#ff4f9a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData = { shared: true };
  cachedRainbowTex = tex;
  return tex;
}

export function makeTextCanvasTexture(text, bg, fg, subText = '') {
  const key = `${text}|${bg}|${fg}|${subText}`;
  if (cachedTextTextures.has(key)) return cachedTextTextures.get(key);
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 160;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 160);
  ctx.fillStyle = fg;
  ctx.font = 'bold 58px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, subText ? 68 : 82);
  if (subText) {
    ctx.font = '600 22px monospace';
    ctx.globalAlpha = 0.85;
    ctx.fillText(subText, 128, 122);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData = { shared: true };
  cachedTextTextures.set(key, tex);
  return tex;
}

export function invalidateTextureCache() {
  const touch = (tex) => {
    if (!tex) return;
    tex.needsUpdate = true;
    if (tex.userData) tex.userData.shared = false;
  };
  touch(cachedPlushBump);
  touch(cachedSwirlTex);
  touch(cachedRainbowTex);
  for (const tex of cachedTextTextures.values()) {
    touch(tex);
  }
  cachedPlushBump = null;
  cachedSwirlTex = null;
  cachedRainbowTex = null;
  cachedTextTextures.clear();
}

export function plushMat(color) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.92,
    metalness: 0.0,
    bumpMap: getPlushBumpMap(),
    bumpScale: 0.025
  });
}

export function vinylMat(color, roughness = 0.26) {
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness,
    metalness: 0.05,
    clearcoat: 0.65,
    clearcoatRoughness: 0.2
  });
}

export function metalMat(color, roughness = 0.24, metalness = 0.82) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness
  });
}

export function neonMat(color, intensity = 1.6) {
  return new THREE.MeshStandardMaterial({
    color,
    emissive: new THREE.Color(color),
    emissiveIntensity: intensity,
    roughness: 0.2,
    metalness: 0.1
  });
}

export function glassMat(color, opacity = 0.65) {
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.12,
    metalness: 0.05,
    transparent: true,
    opacity,
    clearcoat: 0.8
  });
}

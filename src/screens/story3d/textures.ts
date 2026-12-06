import * as THREE from 'three';

/**
 * 100% procedural CanvasTexture generators for the 3D Cycle Story.
 * Zero external image URLs. Color maps use SRGBColorSpace; bump/roughness maps stay linear.
 */

export interface StoryTextureSet {
  terrainBump: THREE.CanvasTexture;
  terrainRoughness: THREE.CanvasTexture;
  woodColor: THREE.CanvasTexture;
  woodRoughness: THREE.CanvasTexture;
  canvasFabric: THREE.CanvasTexture;
  furColor: THREE.CanvasTexture;
  furBump: THREE.CanvasTexture;
  furRoughness: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  sparkGlow: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function hash2(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

/** Organic soil & grass micro-grain bump + roughness canvases (128px desktop, 96px compact). */
function buildTerrainCanvases(compact = false): { bump: HTMLCanvasElement; rough: HTMLCanvasElement } {
  const size = compact ? 96 : 128;
  const [cB, ctxB] = makeCanvas(size, size);
  const [cR, ctxR] = makeCanvas(size, size);
  const imgB = ctxB.createImageData(size, size);
  const imgR = ctxR.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const n1 = hash2(Math.floor(x / 3), Math.floor(y / 3));
      const n2 = hash2(x, y);
      const blade = Math.sin(x * 0.55 + n1 * 4.0) * 0.5 + 0.5;
      const bVal = Math.round((n1 * 0.45 + n2 * 0.35 + blade * 0.2) * 255);
      const rVal = Math.round(192 + (n1 * 0.6 + n2 * 0.4) * 54);

      imgB.data[idx] = bVal;
      imgB.data[idx + 1] = bVal;
      imgB.data[idx + 2] = bVal;
      imgB.data[idx + 3] = 255;

      imgR.data[idx] = rVal;
      imgR.data[idx + 1] = rVal;
      imgR.data[idx + 2] = rVal;
      imgR.data[idx + 3] = 255;
    }
  }
  ctxB.putImageData(imgB, 0, 0);
  ctxR.putImageData(imgR, 0, 0);
  return { bump: cB, rough: cR };
}

/** Warm weathered cedar wood grain color + linear roughness canvases (128px). */
function buildWoodCanvases(): { color: HTMLCanvasElement; rough: HTMLCanvasElement } {
  const size = 128;
  const [c, ctx] = makeCanvas(size, size);
  const [cR, ctxR] = makeCanvas(size, size);

  ctx.fillStyle = '#876347';
  ctx.fillRect(0, 0, size, size);
  ctxR.fillStyle = '#c8c8c8';
  ctxR.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 2) {
    const wave = Math.sin(y * 0.22) * 5;
    const tone = Math.round(hash2(y, 7) * 24 - 12);
    ctx.strokeStyle = `rgb(${128 + tone}, ${94 + Math.round(tone * 0.7)}, ${66 + Math.round(tone * 0.5)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(42, y + wave * 0.4, 86, y - wave * 0.4, size, y);
    ctx.stroke();

    const rv = Math.round(178 + hash2(y, 19) * 55);
    ctxR.strokeStyle = `rgb(${rv},${rv},${rv})`;
    ctxR.lineWidth = 2;
    ctxR.beginPath();
    ctxR.moveTo(0, y);
    ctxR.lineTo(size, y);
    ctxR.stroke();
  }

  ctx.fillStyle = 'rgba(34, 22, 14, 0.32)';
  ctx.fillRect(0, 62, size, 2);
  ctx.fillRect(0, 126, size, 2);
  return { color: c, rough: cR };
}

/** Woven warm canvas tent cloth canvas. */
function buildFabricCanvas(): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(96, 96);
  ctx.fillStyle = '#ece1cd';
  ctx.fillRect(0, 0, 96, 96);
  for (let i = 0; i < 96; i += 4) {
    ctx.fillStyle = i % 8 === 0 ? 'rgba(148, 124, 96, 0.12)' : 'rgba(255, 252, 245, 0.14)';
    ctx.fillRect(i, 0, 2, 96);
    ctx.fillRect(0, i, 96, 2);
  }
  return c;
}

/** Soft directional Siberian Husky fur fiber albedo + bump + roughness canvases (128px desktop, 96px/260-tuft compact). */
function buildFurCanvases(compact = false): { color: HTMLCanvasElement; bump: HTMLCanvasElement; rough: HTMLCanvasElement } {
  const size = compact ? 96 : 128;
  const [cCol, ctxCol] = makeCanvas(size, size);
  const [cBmp, ctxBmp] = makeCanvas(size, size);
  const [cRgh, ctxRgh] = makeCanvas(size, size);

  // Neutral-bright warm base so multiplying by vertex colors adds fine fur fiber detail without darkening
  ctxCol.fillStyle = '#f2eee8';
  ctxCol.fillRect(0, 0, size, size);
  ctxBmp.fillStyle = '#7e7e7e';
  ctxBmp.fillRect(0, 0, size, size);
  ctxRgh.fillStyle = '#dedede';
  ctxRgh.fillRect(0, 0, size, size);

  // Layer directional hair tufts (260 on phones vs 720 desktop — identical look at viewport scale, 3x faster CPU draw)
  const tuftCount = compact ? 260 : 720;
  for (let i = 0; i < tuftCount; i++) {
    const x = hash2(i, 3.1) * size;
    const y = hash2(i, 9.7) * size;
    const len = 7 + hash2(i, 17.3) * 11;
    const drift = (hash2(i, 23.9) - 0.5) * 3.2;
    const shade = hash2(i, 31.7);

    // Subtle guard-hair lightness/shadow streaks
    const lum = Math.round(212 + shade * 42);
    const warmR = Math.min(255, lum + 3);
    const warmB = Math.max(185, lum - 5);
    ctxCol.strokeStyle = `rgba(${warmR},${lum},${warmB},0.46)`;
    ctxCol.lineWidth = 1.15;

    const bmpVal = Math.round(68 + shade * 165);
    ctxBmp.strokeStyle = `rgba(${bmpVal},${bmpVal},${bmpVal},0.55)`;
    ctxBmp.lineWidth = 1.25;

    const rghVal = Math.round(196 + (1 - shade) * 52);
    ctxRgh.strokeStyle = `rgba(${rghVal},${rghVal},${rghVal},0.5)`;
    ctxRgh.lineWidth = 1.3;

    // Draw wrapped copies so texture tiles with zero seams
    for (const oy of [-size, 0, size]) {
      const y0 = y + oy;
      if (y0 + len < -2 || y0 > size + 2) continue;
      for (const ctx of [ctxCol, ctxBmp, ctxRgh]) {
        ctx.beginPath();
        ctx.moveTo(x, y0);
        ctx.quadraticCurveTo(x + drift * 0.5, y0 + len * 0.5, x + drift, y0 + len);
        ctx.stroke();
      }
    }
  }
  return { color: cCol, bump: cBmp, rough: cRgh };
}

/** Soft radial contact shadow decal canvas. */
function buildShadowCanvas(): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(96, 96);
  const g = ctx.createRadialGradient(48, 48, 6, 48, 48, 44);
  g.addColorStop(0, 'rgba(18, 14, 10, 0.62)');
  g.addColorStop(0.55, 'rgba(18, 14, 10, 0.28)');
  g.addColorStop(1, 'rgba(18, 14, 10, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 96, 96);
  return c;
}

/** Radial soft glow sprite canvas. */
function buildSparkCanvas(): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(48, 48);
  const g = ctx.createRadialGradient(24, 24, 2, 24, 24, 22);
  g.addColorStop(0, 'rgba(255, 248, 224, 1)');
  g.addColorStop(0.35, 'rgba(255, 206, 134, 0.72)');
  g.addColorStop(1, 'rgba(255, 168, 92, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 48, 48);
  return c;
}

type CachedTextureCanvases = {
  terrainBump: HTMLCanvasElement;
  terrainRough: HTMLCanvasElement;
  woodColor: HTMLCanvasElement;
  woodRough: HTMLCanvasElement;
  fabric: HTMLCanvasElement;
  furColor: HTMLCanvasElement;
  furBump: HTMLCanvasElement;
  furRough: HTMLCanvasElement;
  shadow: HTMLCanvasElement;
  spark: HTMLCanvasElement;
};

let cachedFull: CachedTextureCanvases | null = null;
let cachedCompact: CachedTextureCanvases | null = null;

function getCachedSources(compact = false): CachedTextureCanvases {
  if (compact && cachedCompact) return cachedCompact;
  if (!compact && cachedFull) return cachedFull;
  const t = buildTerrainCanvases(compact);
  const w = buildWoodCanvases();
  const f = buildFurCanvases(compact);
  const built: CachedTextureCanvases = {
    terrainBump: t.bump,
    terrainRough: t.rough,
    woodColor: w.color,
    woodRough: w.rough,
    fabric: buildFabricCanvas(),
    furColor: f.color,
    furBump: f.bump,
    furRough: f.rough,
    shadow: buildShadowCanvas(),
    spark: buildSparkCanvas(),
  };
  if (compact) cachedCompact = built;
  else cachedFull = built;
  return built;
}

/** Pre-generate all 2D procedural canvas textures once during app boot so 3D startup has zero canvas lag. */
export function preloadStoryTextures(compact = false): void {
  if (typeof document === 'undefined') return;
  getCachedSources(compact);
}

export function createStoryTextures(renderer: THREE.WebGLRenderer, compact = false): StoryTextureSet {
  const maxAniso = Math.min(compact ? 2 : 4, renderer.capabilities.getMaxAnisotropy());
  const src = getCachedSources(compact);

  const terrainBump = new THREE.CanvasTexture(src.terrainBump);
  terrainBump.wrapS = terrainBump.wrapT = THREE.RepeatWrapping;
  terrainBump.repeat.set(22, 22);
  terrainBump.anisotropy = maxAniso;

  const terrainRoughness = new THREE.CanvasTexture(src.terrainRough);
  terrainRoughness.wrapS = terrainRoughness.wrapT = THREE.RepeatWrapping;
  terrainRoughness.repeat.set(22, 22);
  terrainRoughness.anisotropy = maxAniso;

  const woodColor = new THREE.CanvasTexture(src.woodColor);
  woodColor.colorSpace = THREE.SRGBColorSpace;
  woodColor.wrapS = woodColor.wrapT = THREE.RepeatWrapping;
  woodColor.anisotropy = maxAniso;

  const woodRoughness = new THREE.CanvasTexture(src.woodRough);
  woodRoughness.wrapS = woodRoughness.wrapT = THREE.RepeatWrapping;
  woodRoughness.anisotropy = maxAniso;

  const canvasFabric = new THREE.CanvasTexture(src.fabric);
  canvasFabric.colorSpace = THREE.SRGBColorSpace;
  canvasFabric.wrapS = canvasFabric.wrapT = THREE.RepeatWrapping;
  canvasFabric.repeat.set(4, 4);
  canvasFabric.anisotropy = maxAniso;

  const furColor = new THREE.CanvasTexture(src.furColor);
  furColor.colorSpace = THREE.SRGBColorSpace;
  furColor.wrapS = furColor.wrapT = THREE.RepeatWrapping;
  furColor.repeat.set(2.5, 2.5);
  furColor.anisotropy = maxAniso;

  const furBump = new THREE.CanvasTexture(src.furBump);
  furBump.wrapS = furBump.wrapT = THREE.RepeatWrapping;
  furBump.repeat.set(2.5, 2.5);
  furBump.anisotropy = maxAniso;

  const furRoughness = new THREE.CanvasTexture(src.furRough);
  furRoughness.wrapS = furRoughness.wrapT = THREE.RepeatWrapping;
  furRoughness.repeat.set(2.5, 2.5);
  furRoughness.anisotropy = maxAniso;

  const contactShadow = new THREE.CanvasTexture(src.shadow);
  contactShadow.colorSpace = THREE.SRGBColorSpace;

  const sparkGlow = new THREE.CanvasTexture(src.spark);
  sparkGlow.colorSpace = THREE.SRGBColorSpace;

  return {
    terrainBump,
    terrainRoughness,
    woodColor,
    woodRoughness,
    canvasFabric,
    furColor,
    furBump,
    furRoughness,
    contactShadow,
    sparkGlow,
    dispose() {
      terrainBump.dispose();
      terrainRoughness.dispose();
      woodColor.dispose();
      woodRoughness.dispose();
      canvasFabric.dispose();
      furColor.dispose();
      furBump.dispose();
      furRoughness.dispose();
      contactShadow.dispose();
      sparkGlow.dispose();
    },
  };
}

import * as THREE from 'three';

/**
 * Deterministic continuous heightfield & spatial layout for Maxie's 4-chapter 3D Cycle Story valley.
 * Every prop, tree, cairn, pier piling, tent, and Maxie queries `groundHeightAt(x, z)` so nothing floats.
 *
 * Chapter spatial landmarks across the single continuous alpine valley:
 *  - Chapter 0 (Your Rhythm — Morning Pine Ridge):      x ≈ -11, z ≈ 6
 *  - Chapter 1 (Your Signatures — Mirror Lake Pier):    x ≈ -2,  z ≈ -3 (lake basin centered at x = 2.6, z = -4.6)
 *  - Chapter 2 (Your Trajectory — Twilight Camp Ridge): x ≈ 11,  z ≈ -5
 *  - Chapter 3 (Daily Check-In — Golden Meadow):        x ≈ 3,   z ≈ 9.5
 */

export const WATER_LEVEL = -0.35;
export const LAKE_CENTER_X = 2.8;
export const LAKE_CENTER_Z = -4.8;
export const LAKE_RX = 6.2;
export const LAKE_RZ = 4.6;

/** Smooth radial bump helper (0..1) centered at (cx, cz). */
function gauss(x: number, z: number, cx: number, cz: number, rx: number, rz = rx): number {
  const dx = (x - cx) / rx;
  const dz = (z - cz) / rz;
  return Math.exp(-(dx * dx + dz * dz));
}

/** Winding dirt road branches connecting Pine Ridge, Mirror Lake pier, Campfire Knoll, and Golden Meadow cleanly. */
export const TRAIL_BRANCHES: readonly (readonly THREE.Vector3[])[] = [
  // Main scenic ridge -> pier -> south shore -> east hill -> campfire approach
  [
    new THREE.Vector3(-17.2, 0, 8.2),
    new THREE.Vector3(-11.4, 0, 6.15),
    new THREE.Vector3(-6.2, 0, 3.2),
    new THREE.Vector3(-3.3, 0, -2.55),
    new THREE.Vector3(-3.1, 0, 0.65),
    new THREE.Vector3(2.4, 0, 2.7),
    new THREE.Vector3(7.8, 0, 0.4),
    new THREE.Vector3(9.1, 0, -2.8),
    new THREE.Vector3(9.35, 0, -4.85),
  ],
  // Sunlit southern branch from south shore & east hill into Golden Meadow
  [
    new THREE.Vector3(7.8, 0, 0.4),
    new THREE.Vector3(5.2, 0, 4.5),
    new THREE.Vector3(1.65, 0, 6.75),
    new THREE.Vector3(1.95, 0, 9.75),
    new THREE.Vector3(-3.6, 0, 11.8),
  ],
  // Meadow-to-ridge west meadow connector
  [
    new THREE.Vector3(-11.4, 0, 6.15),
    new THREE.Vector3(-6.4, 0, 6.8),
    new THREE.Vector3(-1.8, 0, 7.4),
    new THREE.Vector3(1.65, 0, 6.75),
  ],
];

/** Flat list of primary trail spine points (kept for compatibility). */
export const TRAIL_POINTS = TRAIL_BRANCHES[0];

/** Signed normalized distance to the alpine lake basin (< 1 is underwater). */
export function lakeDistance(x: number, z: number): number {
  const dx = (x - LAKE_CENTER_X) / LAKE_RX;
  const dz = (z - LAKE_CENTER_Z) / LAKE_RZ;
  const wobble = 0.08 * Math.sin(Math.atan2(dz, dx) * 3.0 + 0.6);
  return Math.sqrt(dx * dx + dz * dz) + wobble;
}

/** Deterministic world terrain height at (x, z). Smooth flats around each chapter stage, rolling hills beyond. */
export function groundHeightAt(x: number, z: number): number {
  // Base gentle valley undulations
  let h =
    Math.sin(x * 0.11) * Math.cos(z * 0.1) * 0.55 +
    Math.sin(x * 0.24 + z * 0.18) * 0.22 +
    Math.cos(x * 0.07 - z * 0.14) * 0.35;

  // Chapter 0: Morning Pine Ridge gentle elevated shelf (-11.5, 6.2)
  h += gauss(x, z, -11.5, 6.2, 7.5, 6.5) * 1.65;

  // Chapter 1: Mirror Lake basin carved cleanly below WATER_LEVEL
  const ld = lakeDistance(x, z);
  if (ld < 1.35) {
    const t = Math.max(0, 1 - ld / 1.35);
    const smooth = t * t * (3 - 2 * t);
    h -= smooth * 1.95;
  }

  // Chapter 2: Twilight Campfire knoll (11.2, -5.2)
  h += gauss(x, z, 11.2, -5.2, 5.8, 5.2) * 1.85;

  // Chapter 3: Golden Meadow sunny knoll (3.0, 9.5)
  h += gauss(x, z, 3.0, 9.5, 6.4, 5.6) * 1.45;

  // Natural perimeter mountain amphitheater in the far ring (no floating box walls)
  const r = Math.hypot(x, z);
  if (r > 18) {
    const ring = (r - 18) / 22;
    const angle = Math.atan2(z, x);
    const peaks =
      0.7 +
      0.45 * Math.sin(angle * 5 + 0.8) +
      0.3 * Math.cos(angle * 9 - 1.1) +
      0.2 * Math.sin(angle * 13 + 2.2);
    h += ring * ring * 14.5 * Math.max(0.28, peaks);
  }

  // Gently flatten immediate stage footprints so hero models rest crisply flush
  const campFlat = gauss(x, z, 11.2, -5.2, 2.6, 2.6);
  if (campFlat > 0.05) h = THREE.MathUtils.lerp(h, 1.72, campFlat * 0.72);

  const meadowFlat = gauss(x, z, 3.0, 9.5, 2.8, 2.8);
  if (meadowFlat > 0.05) h = THREE.MathUtils.lerp(h, 1.48, meadowFlat * 0.7);

  const ridgeFlat = gauss(x, z, -11.5, 6.2, 2.8, 2.6);
  if (ridgeFlat > 0.05) h = THREE.MathUtils.lerp(h, 1.68, ridgeFlat * 0.65);

  return h;
}

/** Distance from (x, z) to the winding dirt road network (used for terrain tinting and strict road clearance). */
export function distanceToTrail(x: number, z: number): number {
  let minD = Infinity;
  for (const branch of TRAIL_BRANCHES) {
    for (let i = 0; i < branch.length - 1; i++) {
      const a = branch[i];
      const b = branch[i + 1];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const lenSq = abx * abx + abz * abz;
      const t = lenSq > 0 ? Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / lenSq)) : 0;
      const px = a.x + abx * t;
      const pz = a.z + abz * t;
      const d = Math.hypot(x - px, z - pz);
      if (d < minD) minD = d;
    }
  }
  return minD;
}

/** Build the sculpted vertex-colored alpine terrain mesh extending far into horizon fog. */
export function buildTerrainGeometry(): THREE.PlaneGeometry {
  const size = 92;
  const segs = 72;
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const cGrass = new THREE.Color('#5c7042');
  const cMoss = new THREE.Color('#475c39');
  const cMeadow = new THREE.Color('#7a8749');
  const cTrail = new THREE.Color('#b6926c');
  const cShore = new THREE.Color('#8b7d65');
  const cRock = new THREE.Color('#6a665f');
  const cSnow = new THREE.Color('#dcd7cc');
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = groundHeightAt(x, z);
    pos.setY(i, y);

    const trailD = distanceToTrail(x, z);
    const lakeD = lakeDistance(x, z);
    const meadowW = gauss(x, z, 3.0, 9.5, 7.5, 6.5);
    const noise = 0.5 + 0.5 * Math.sin(x * 0.73 + z * 0.61);

    // Base valley grass blended with warm meadow tones
    tmp.copy(cGrass).lerp(cMoss, noise * 0.48);
    if (meadowW > 0.05) tmp.lerp(cMeadow, meadowW * 0.55);

    // Warm ochre footpath
    if (trailD < 1.35 && lakeD > 1.02) {
      const tw = 1 - trailD / 1.35;
      tmp.lerp(cTrail, tw * tw * 0.85);
    }

    // Pebbled lakeside shoreline & underwater silt
    if (lakeD < 1.24) {
      const sw = Math.max(0, Math.min(1, (1.24 - lakeD) / 0.34));
      tmp.lerp(cShore, sw * 0.85);
    }

    // High alpine granite rock and frosted summits on distant perimeter peaks
    if (y > 3.2) {
      const rw = Math.min(1, (y - 3.2) / 4.2);
      tmp.lerp(cRock, rw * 0.85);
    }
    if (y > 8.6) {
      const snw = Math.min(1, (y - 8.6) / 3.6);
      tmp.lerp(cSnow, snw * 0.78);
    }

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Deterministic pseudo-random helper for repeatable natural scattering. */
export function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

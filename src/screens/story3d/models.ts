import * as THREE from 'three';
import type { StoryTextureSet } from './textures';

/**
 * Composite 3–12+ part procedural 3D models for Maxie's Cycle Story.
 * Every model is pivoted at bottom-center (y = 0) so it rests flush on `groundHeightAt(x, z)`,
 * varies roughness/metalness across adjacent materials, and avoids single default primitives.
 */

import { FRONT_LEG, HIND_LEG } from './kinematics';

export interface LegRig {
  hip: THREE.Group;
  knee: THREE.Group;
  ankle: THREE.Group;
  paw: THREE.Group;
}

export interface MaxieRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  torsoChonkGroup: THREE.Group;
  torsoMesh: THREE.Mesh;
  chestRuff: THREE.Mesh;
  neckGroup: THREE.Group;
  neckMesh: THREE.Mesh;
  headGroup: THREE.Group;
  cheekL: THREE.Mesh;
  cheekR: THREE.Mesh;
  chinGroup: THREE.Group;
  snoutAnchor: THREE.Object3D;
  earL: THREE.Group;
  earR: THREE.Group;
  eyelidL: THREE.Mesh;
  eyelidR: THREE.Mesh;
  tongue: THREE.Group;
  tailPivot: THREE.Group;
  tailTipPivot: THREE.Group;
  legFL: LegRig;
  legFR: LegRig;
  legBL: LegRig;
  legBR: LegRig;
  hitProxy: THREE.Mesh;
}

/** Deterministic organic micro-noise for softly feathered fur transitions (zero seams). */
function furFeatherNoise(x: number, y: number, z: number): number {
  return (
    Math.sin(x * 19.3 + y * 13.7 + z * 11.1) * 0.5 +
    Math.cos(x * 31.1 - y * 23.3 + z * 27.9) * 0.35 +
    Math.sin(x * 47.7 + z * 41.3) * 0.15
  );
}

/** Paint smooth per-vertex linear RGB coat colors onto any BufferGeometry. */
function paintVertexColors(
  geo: THREE.BufferGeometry,
  colorFn: (x: number, y: number, z: number, out: THREE.Color) => void,
) {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    colorFn(pos.getX(i), pos.getY(i), pos.getZ(i), c);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

/** Paint vertex colors in a shared parent coordinate frame so overlapping meshes share seamless fur joins. */
function paintTransformedColors(
  geo: THREE.BufferGeometry,
  matrix: THREE.Matrix4,
  colorFn: (x: number, y: number, z: number, out: THREE.Color, lx: number, ly: number, lz: number) => void,
) {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i);
    const ly = pos.getY(i);
    const lz = pos.getZ(i);
    v.set(lx, ly, lz).applyMatrix4(matrix);
    colorFn(v.x, v.y, v.z, c, lx, ly, lz);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

/**
 * Smooth organic limb segment spanning from y = 0 down to y = -length with rounded domed caps tucked inside
 * adjacent joints, eliminating hard cylinder rims and creases during full flexion.
 */
function createSmoothLimbGeo(rTop: number, rBot: number, length: number, radialSegs = 22): THREE.LatheGeometry {
  const rMid = rTop * 0.56 + rBot * 0.44;
  const rSwell = Math.max(rTop, rBot) * 0.04;
  const ctrl = [
    new THREE.Vector2(0.001, -length - rBot * 0.48),
    new THREE.Vector2(rBot * 0.68, -length - rBot * 0.34),
    new THREE.Vector2(rBot * 0.96, -length - rBot * 0.08),
    new THREE.Vector2(rBot, -length * 0.86),
    new THREE.Vector2(rMid + rSwell, -length * 0.48),
    new THREE.Vector2(rTop * 0.99, -length * 0.14),
    new THREE.Vector2(rTop * 0.96, rTop * 0.08),
    new THREE.Vector2(rTop * 0.68, rTop * 0.34),
    new THREE.Vector2(0.001, rTop * 0.48),
  ];
  const pts = new THREE.SplineCurve(ctrl).getPoints(20).map((p) => new THREE.Vector2(Math.max(0.001, p.x), p.y));
  const geo = new THREE.LatheGeometry(pts, radialSegs);
  geo.computeVertexNormals();
  return geo;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smoothstep01(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

/** Soft radial contact shadow plane placed slightly (+0.025) above ground to avoid Z-fighting. */
export function createContactShadow(radius: number, shadowTex: THREE.CanvasTexture, opacity = 0.42): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(radius * 2, radius * 2);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 0.025;
  mesh.renderOrder = 1;
  return mesh;
}

/**
 * Composite articulated 3D Siberian Husky ("Maxie") pivoted bottom-center (paws flush at y = 0).
 * Reference-matched to classic black-and-white Siberian Husky anatomy while keeping a warm, playful companion feel:
 * - Deep velvety jet-black dorsal mantle, cap, ear rims, and chest V-collar contrasting cleanly with crisp snow-white mask, ruff, belly, and legs.
 * - Sculpted wedge-shaped Husky head with crisp widow's peak, twin snow-white trefoil brow arches, center blaze, refined tapered muzzle, almond glacier-blue eyes, tall close-set upright ears, and cheerful smiling pink tongue.
 * - Sturdy, well-boned 4-joint forelimbs and muscular black-haunched hindlimbs with plush double-coat feathering and oval snowshoe paws.
 */
export function createMaxieHusky(textures: StoryTextureSet, isChristmas: boolean): MaxieRig {
  const root = new THREE.Group();
  root.name = 'MaxieHusky';

  // High-contrast warm Siberian Husky coat stops (rich charcoal-ebony so fur texture & lighting read cleanly in daylight and night):
  // deep charcoal-ebony -> soft wolf charcoal -> feathered silver-taupe -> crisp snow-white
  const cBlack = new THREE.Color('#1c1e24');
  const cCharcoal = new THREE.Color('#34373e');
  const cSilver = new THREE.Color('#9c9992');
  const cWhite = new THREE.Color('#f8f5ef');
  const cWarmWhite = new THREE.Color('#efe9dd');

  const blendHuskyCoat = (tRaw: number, out: THREE.Color) => {
    const t = clamp01(tRaw);
    if (t < 0.36) {
      out.copy(cBlack).lerp(cCharcoal, smoothstep01(t / 0.36));
    } else if (t < 0.62) {
      out.copy(cCharcoal).lerp(cSilver, smoothstep01((t - 0.36) / 0.26));
    } else if (t < 0.8) {
      out.copy(cSilver).lerp(cWhite, smoothstep01((t - 0.62) / 0.18));
    } else {
      out.copy(cWhite);
    }
  };

  // Velvety double-coat PBR fur material with subtle warm sheen so dark fur keeps depth & fiber detail
  const furMat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    vertexColors: true,
    map: textures.furColor,
    bumpMap: textures.furBump,
    bumpScale: 0.015,
    roughnessMap: textures.furRoughness,
    roughness: 0.88,
    metalness: 0.0,
    sheen: 0.34,
    sheenRoughness: 0.76,
    sheenColor: new THREE.Color('#8c8882'),
  });

  const matInnerEar = new THREE.MeshStandardMaterial({ color: '#dfbfb0', roughness: 0.76, metalness: 0.0 });
  const matNose = new THREE.MeshStandardMaterial({ color: '#141315', roughness: 0.18, metalness: 0.1 });
  const matSnowNose = new THREE.MeshStandardMaterial({ color: '#a87270', roughness: 0.24, metalness: 0.04 });
  const matLip = new THREE.MeshStandardMaterial({ color: '#161518', roughness: 0.42, metalness: 0.04 });
  const matMouth = new THREE.MeshStandardMaterial({ color: '#26161a', roughness: 0.85, metalness: 0.0 });
  const matTongue = new THREE.MeshStandardMaterial({ color: '#ea8690', roughness: 0.32, metalness: 0.02 });
  const matPawPad = new THREE.MeshStandardMaterial({ color: '#221f1e', roughness: 0.65, metalness: 0.02 });
  // Soft, low-opacity blended charcoal lash rim (replaces harsh solid black donut)
  const matEyeliner = new THREE.MeshStandardMaterial({
    color: '#25272d',
    roughness: 0.56,
    metalness: 0.02,
    transparent: true,
    opacity: 0.46,
  });
  // Silky smooth glacier-blue Siberian Husky eye
  const matEye = new THREE.MeshPhysicalMaterial({
    color: '#67c4f5',
    emissive: new THREE.Color('#1d6ca3'),
    emissiveIntensity: 0.36,
    roughness: 0.05,
    metalness: 0.02,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
  });
  const matPupil = new THREE.MeshStandardMaterial({ color: '#0d1015', roughness: 0.05, metalness: 0.1 });
  const matCatchlight = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  const matBandana = new THREE.MeshStandardMaterial({ color: '#b85f3e', roughness: 0.74, metalness: 0.04 });
  const matEyelid = new THREE.MeshStandardMaterial({
    color: '#23262e',
    roughness: 0.78,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const matBrass = new THREE.MeshStandardMaterial({ color: '#e2b562', roughness: 0.22, metalness: 0.88 });

  // Ground contact shadow
  root.add(createContactShadow(0.78, textures.contactShadow, 0.44));

  // Main body pivot (neutral standing y ≈ 0.579 so all 4 paw soles sit flush at y = 0)
  const bodyGroup = new THREE.Group();
  bodyGroup.position.set(0, 0.579, 0);
  root.add(bodyGroup);

  // Shared bodyGroup-space coat evaluator so torso, chest bib, flared neck, shoulders, haunches & tail root melt seamlessly
  const evalBodyCoat = (bx: number, by: number, bz: number, out: THREE.Color) => {
    const n = furFeatherNoise(bx, by, bz) * 0.055;
    const bellyWhite = smoothstep01((-by - 0.04) / 0.155);
    const frontChestWhite = smoothstep01((bz - 0.28) / 0.16) * smoothstep01((-by + 0.07) / 0.21);
    const throatWhite =
      smoothstep01((bz - 0.30) / 0.12) *
      smoothstep01((by - 0.02) / 0.12) *
      smoothstep01((0.12 - Math.abs(bx)) / 0.07) *
      0.95;
    const vCollarTargetY = -0.055 + Math.abs(bx) * 0.66;
    const vCollar =
      smoothstep01((bz - 0.17) / 0.12) *
      Math.exp(-Math.pow((by - vCollarTargetY) / 0.066, 2)) *
      smoothstep01((0.22 - Math.abs(bx)) / 0.08) *
      0.86;
    blendHuskyCoat(Math.max(bellyWhite, frontChestWhite, throatWhite) - vCollar + n, out);
  };

  // 1. Athletic, well-proportioned Siberian Husky torso (spline-smoothed 28x36 surface — zero facets or lumps)
  const torsoProfile = [
    new THREE.Vector2(0.001, -0.49),
    new THREE.Vector2(0.112, -0.46),
    new THREE.Vector2(0.182, -0.37),
    new THREE.Vector2(0.202, -0.25),
    new THREE.Vector2(0.172, -0.05), // clean athletic husky waist tuck
    new THREE.Vector2(0.212, 0.15),  // deep balanced ribcage
    new THREE.Vector2(0.208, 0.30),  // proud husky chest
    new THREE.Vector2(0.164, 0.41),
    new THREE.Vector2(0.082, 0.465),
    new THREE.Vector2(0.001, 0.48),
  ];
  const smoothTorsoPts = new THREE.SplineCurve(torsoProfile)
    .getPoints(28)
    .map((p) => new THREE.Vector2(Math.max(0.001, p.x), p.y));
  const torsoGeo = new THREE.LatheGeometry(smoothTorsoPts, 36);
  torsoGeo.rotateX(Math.PI / 2); // Lathe +Y -> +Z (chest front), -Y -> -Z (rump)
  const tPos = torsoGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < tPos.count; i++) {
    let x = tPos.getX(i);
    let y = tPos.getY(i);
    const z = tPos.getZ(i);
    x *= 0.84;
    if (y < 0) {
      const waistTuck = Math.exp(-Math.pow((z + 0.08) / 0.22, 2)) * 0.056;
      const chestDrop = Math.exp(-Math.pow((z - 0.24) / 0.22, 2)) * 0.018;
      y = y * 0.94 + waistTuck - chestDrop;
    } else {
      const withers = Math.exp(-Math.pow((z - 0.23) / 0.24, 2)) * 0.03;
      y = y * 0.96 + withers;
    }
    tPos.setXYZ(i, x, y, z);
  }
  torsoGeo.computeVertexNormals();
  // Seamless chubby-belly morph target so treat fattening rounds out waist & ribcage naturally without mesh seams
  const chonkPositions = new Float32Array(tPos.count * 3);
  for (let i = 0; i < tPos.count; i++) {
    const x = tPos.getX(i);
    const y = tPos.getY(i);
    const z = tPos.getZ(i);
    const midZ = Math.exp(-Math.pow((z + 0.01) / 0.30, 2));
    const lowerMask = smoothstep01((-y + 0.06) / 0.22);
    const upperMask = smoothstep01((y - 0.02) / 0.18);
    const flankMask = smoothstep01((Math.abs(x) - 0.03) / 0.16);
    const barrelScale = 1 + 0.36 * midZ + 0.08 * Math.exp(-Math.pow(z / 0.42, 2));
    const nx = x * barrelScale;
    const ny = y - 0.132 * midZ * lowerMask - 0.026 * flankMask * midZ + 0.028 * midZ * upperMask;
    const nz = z + Math.sign(z) * 0.028 * Math.exp(-Math.pow((Math.abs(z) - 0.25) / 0.22, 2));
    chonkPositions[i * 3] = nx;
    chonkPositions[i * 3 + 1] = ny;
    chonkPositions[i * 3 + 2] = nz;
  }
  const chonkNormalGeo = torsoGeo.clone();
  chonkNormalGeo.setAttribute('position', new THREE.Float32BufferAttribute(chonkPositions, 3));
  chonkNormalGeo.computeVertexNormals();
  torsoGeo.morphAttributes.position = [new THREE.Float32BufferAttribute(chonkPositions, 3)];
  torsoGeo.morphAttributes.normal = [chonkNormalGeo.attributes.normal.clone()];
  chonkNormalGeo.dispose();

  paintVertexColors(torsoGeo, (x, y, z, out) => {
    evalBodyCoat(x, y, z, out);
  });
  // Dedicated torso fullness container for subtle breath/belly-bounce modulation
  const torsoChonkGroup = new THREE.Group();
  bodyGroup.add(torsoChonkGroup);

  const torso = new THREE.Mesh(torsoGeo, furMat);
  torso.updateMorphTargets();
  torso.castShadow = true;
  torso.receiveShadow = true;
  torsoChonkGroup.add(torso);

  // 2. Smoothly integrated snow-white chest bib painted in shared bodyGroup space (zero boundary seam!)
  const chestRuffGeo = new THREE.SphereGeometry(0.146, 26, 20);
  chestRuffGeo.scale(0.92, 0.94, 0.78);
  const chestMtx = new THREE.Matrix4().makeTranslation(0, 0.012, 0.295);
  paintTransformedColors(chestRuffGeo, chestMtx, (bx, by, bz, out) => {
    evalBodyCoat(bx, by, bz, out);
  });
  const chestRuff = new THREE.Mesh(chestRuffGeo, furMat);
  chestRuff.position.set(0, 0.012, 0.295);
  chestRuff.castShadow = true;
  torsoChonkGroup.add(chestRuff);

  // Proud arched Siberian Husky neck (flared spline lathe flowing continuously from withers/chest into skull) + tidy collar
  const neckGroup = new THREE.Group();
  neckGroup.position.set(0, 0.10, 0.31);
  bodyGroup.add(neckGroup);

  const neckProfile = [
    new THREE.Vector2(0.001, -0.145),
    new THREE.Vector2(0.155, -0.140),
    new THREE.Vector2(0.192, -0.115),
    new THREE.Vector2(0.180, -0.055),
    new THREE.Vector2(0.156, 0.020),
    new THREE.Vector2(0.138, 0.095),
    new THREE.Vector2(0.118, 0.132),
    new THREE.Vector2(0.001, 0.142),
  ];
  const smoothNeckPts = new THREE.SplineCurve(neckProfile)
    .getPoints(20)
    .map((p) => new THREE.Vector2(Math.max(0.001, p.x), p.y));
  const neckGeo = new THREE.LatheGeometry(smoothNeckPts, 28);
  neckGeo.computeVertexNormals();
  const neckMtx = new THREE.Matrix4()
    .makeTranslation(0, 0.176, 0.335)
    .multiply(new THREE.Matrix4().makeRotationX(0.26));
  paintTransformedColors(neckGeo, neckMtx, (bx, by, bz, out, lx, _ly, lz) => {
    const n = furFeatherNoise(bx, by, bz) * 0.045;
    const throatWhite = smoothstep01((lz - 0.01) / 0.11) * smoothstep01((0.12 - Math.abs(lx)) / 0.06);
    const bodyCol = new THREE.Color();
    evalBodyCoat(bx, by, bz, bodyCol);
    const neckBlend = smoothstep01((by - 0.06) / 0.12);
    const neckCol = new THREE.Color();
    blendHuskyCoat(throatWhite + n, neckCol);
    out.copy(bodyCol).lerp(neckCol, neckBlend);
  });
  const neckMesh = new THREE.Mesh(neckGeo, furMat);
  neckMesh.position.set(0, 0.076, 0.025);
  neckMesh.rotation.x = 0.26;
  neckMesh.castShadow = true;
  neckGroup.add(neckMesh);

  // Neat tailored flat-strap terracotta collar + small brass ring & round charm tag
  const collarGeo = new THREE.TorusGeometry(0.154, 0.013, 16, 36);
  collarGeo.scale(0.96, 1.02, 0.72);
  const collar = new THREE.Mesh(collarGeo, matBandana);
  collar.position.set(0, 0.056, 0.026);
  collar.rotation.x = Math.PI / 2 + 0.25;
  collar.castShadow = true;
  neckGroup.add(collar);

  const collarRing = new THREE.Mesh(new THREE.TorusGeometry(0.012, 0.003, 10, 18), matBrass);
  collarRing.position.set(0, 0.032, 0.172);
  neckGroup.add(collarRing);

  const tag = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.006, 22), matBrass);
  tag.rotation.x = Math.PI / 2 - 0.18;
  tag.position.set(0, 0.004, 0.178);
  neckGroup.add(tag);

  // 3. Harmoniously Proportioned Wedge-Shaped Siberian Husky Head & Face (shared headGroup-space coat for zero seams)
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.348, 0.422);
  bodyGroup.add(headGroup);

  const craniumGeo = new THREE.SphereGeometry(0.198, 42, 32);
  const cPos = craniumGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < cPos.count; i++) {
    let x = cPos.getX(i);
    let y = cPos.getY(i);
    let z = cPos.getZ(i);
    // Slightly flatter athletic Husky crown between ears (eliminates bulbous dome look)
    if (y > 0.055) {
      y = 0.055 + (y - 0.055) * 0.8;
      x *= 1 - smoothstep01((y - 0.062) / 0.12) * 0.12;
    }
    // Soft plush lower cheek ruff width forming the classic Husky diamond/heart face silhouette
    const cheekFlare =
      Math.exp(-Math.pow((y + 0.044) / 0.072, 2)) *
      Math.exp(-Math.pow((z - 0.015) / 0.115, 2)) *
      0.2;
    x *= 1.0 + cheekFlare;
    // Clean gentle forehead stop tapering forward into a sturdy muzzle bridge
    if (z > 0.048) {
      const fwd = smoothstep01((z - 0.048) / 0.145);
      x *= 1 - fwd * 0.13;
      y -= fwd * 0.012;
    }
    z *= 1.1;
    cPos.setXYZ(i, x, y, z);
  }
  craniumGeo.computeVertexNormals();
  const evalHeadCoat = (x: number, y: number, z: number, out: THREE.Color) => {
    const n = furFeatherNoise(x, y, z) * 0.045;
    const inFront = smoothstep01((z - 0.01) / 0.098);

    const lowerFace =
      inFront *
      smoothstep01((-y + 0.016) / 0.072) *
      smoothstep01((0.205 - Math.abs(x)) / 0.058);

    const eyeSocketWhite =
      inFront *
      Math.exp(-Math.pow((Math.abs(x) - 0.064) / 0.052, 2)) *
      Math.exp(-Math.pow((y - 0.014) / 0.046, 2)) *
      1.05;

    const archX = Math.abs(x) - 0.054;
    const archY = y - 0.058;
    const trefoilArch =
      inFront *
      Math.exp(-(archX * archX) / (0.035 * 0.035) - (archY * archY) / (0.04 * 0.04)) *
      1.05;

    const centerBlaze =
      inFront *
      Math.exp(-Math.pow(x / 0.019, 2)) *
      smoothstep01((0.142 - y) / 0.042) *
      smoothstep01((y + 0.022) / 0.042) *
      1.05;

    const templeHoodDark =
      smoothstep01((y - 0.036) / 0.058) *
      smoothstep01((Math.abs(x) - 0.076) / 0.044) *
      0.95;
    const browBarDip =
      inFront *
      Math.exp(-Math.pow((Math.abs(x) - 0.023) / 0.015, 2)) *
      Math.exp(-Math.pow((y - 0.078) / 0.026, 2)) *
      0.56;

    // Subtle low-opacity feathered dark fur shading softly blended around each eye socket
    const eyeFurHalo =
      inFront *
      Math.exp(-Math.pow((Math.abs(x) - 0.065) / 0.032, 2) - Math.pow((y - 0.024) / 0.024, 2)) *
      0.24;

    const whiteMask = Math.max(lowerFace, eyeSocketWhite, trefoilArch, centerBlaze);
    blendHuskyCoat(whiteMask - templeHoodDark - browBarDip - eyeFurHalo + n, out);
  };
  paintVertexColors(craniumGeo, (x, y, z, out) => {
    evalHeadCoat(x, y, z, out);
  });
  const cranium = new THREE.Mesh(craniumGeo, furMat);
  cranium.castShadow = true;
  headGroup.add(cranium);

  // Soft snow-white Husky cheek ruff puffs painted in shared headGroup space (zero cheek seam!)
  let cheekL!: THREE.Mesh;
  let cheekR!: THREE.Mesh;
  for (const side of [-1, 1]) {
    const cheekGeo = new THREE.SphereGeometry(0.106, 24, 18);
    cheekGeo.scale(0.92, 0.74, 0.9);
    const cheekMtx = new THREE.Matrix4()
      .makeTranslation(side * 0.118, -0.044, 0.032)
      .multiply(new THREE.Matrix4().makeRotationZ(-side * 0.15));
    paintTransformedColors(cheekGeo, cheekMtx, (hx, hy, hz, out) => {
      const headCol = new THREE.Color();
      evalHeadCoat(hx, hy, hz, headCol);
      const puffWhite = smoothstep01((hz + 0.01) / 0.09) * 0.85;
      out.copy(headCol).lerp(cWhite, puffWhite * 0.5);
    });
    const cheek = new THREE.Mesh(cheekGeo, furMat);
    cheek.position.set(side * 0.118, -0.044, 0.032);
    cheek.rotation.z = -side * 0.15;
    headGroup.add(cheek);
    if (side < 0) cheekL = cheek;
    else cheekR = cheek;
  }

  // Fuller, spline-smoothed Siberian Husky muzzle (~10% shorter & broader bridge — seamless blend into face)
  const muzzleProfile = [
    new THREE.Vector2(0.001, -0.012),
    new THREE.Vector2(0.106, 0.006),
    new THREE.Vector2(0.098, 0.05),
    new THREE.Vector2(0.085, 0.106),
    new THREE.Vector2(0.069, 0.156),
    new THREE.Vector2(0.05, 0.192),
    new THREE.Vector2(0.001, 0.204),
  ];
  const smoothMuzzlePts = new THREE.SplineCurve(muzzleProfile)
    .getPoints(18)
    .map((p) => new THREE.Vector2(Math.max(0.001, p.x), p.y));
  const muzzleGeo = new THREE.LatheGeometry(smoothMuzzlePts, 28);
  muzzleGeo.rotateX(Math.PI / 2);
  const mPos = muzzleGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < mPos.count; i++) {
    let x = mPos.getX(i);
    let y = mPos.getY(i);
    const z = mPos.getZ(i);
    x *= 1.12;
    if (y > 0) {
      y *= 0.78;
    } else {
      y *= 0.88;
    }
    // Gentle rounded nasal bridge & whisker pads
    y += smoothstep01((z - 0.13) / 0.09) * 0.009;
    mPos.setXYZ(i, x, y, z);
  }
  muzzleGeo.computeVertexNormals();
  const muzzleMtx = new THREE.Matrix4().makeTranslation(0, -0.036, 0.108);
  paintTransformedColors(muzzleGeo, muzzleMtx, (hx, hy, hz, out, lx, ly, lz) => {
    const n = furFeatherNoise(hx, hy, hz) * 0.025;
    const bridgeShade =
      smoothstep01((ly - 0.03) / 0.038) *
      smoothstep01((0.135 - lz) / 0.105) *
      smoothstep01((0.042 - Math.abs(lx)) / 0.03) *
      0.16;
    const muzzleWhite = new THREE.Color().copy(cWhite).lerp(cSilver, clamp01(bridgeShade + n));
    const headCol = new THREE.Color();
    evalHeadCoat(hx, hy, hz, headCol);
    const fwdBlend = smoothstep01((hz - 0.12) / 0.08);
    out.copy(headCol).lerp(muzzleWhite, fwdBlend);
  });
  const muzzle = new THREE.Mesh(muzzleGeo, furMat);
  muzzle.position.set(0, -0.036, 0.108);
  muzzle.castShadow = true;
  headGroup.add(muzzle);

  // Open-mouth recess + articulated snow-white lower jaw & chin for natural chewing animations
  const mouthRecess = new THREE.Mesh(new THREE.SphereGeometry(0.046, 12, 10), matMouth);
  mouthRecess.scale.set(1.16, 0.48, 1.24);
  mouthRecess.position.set(0, -0.074, 0.214);
  headGroup.add(mouthRecess);

  const chinGroup = new THREE.Group();
  chinGroup.position.set(0, -0.068, 0.144);
  headGroup.add(chinGroup);

  const chinGeo = new THREE.SphereGeometry(0.056, 18, 14);
  chinGeo.scale(1.1, 0.54, 1.42);
  paintVertexColors(chinGeo, (_x, _y, _z, out) => out.copy(cWhite));
  const chin = new THREE.Mesh(chinGeo, furMat);
  chin.position.set(0, -0.027, 0.072);
  chin.rotation.x = 0.13;
  chinGroup.add(chin);

  // Crisp dark smiling upper & lower Husky lip lines
  const upperSmileCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.074, -0.052, 0.172),
    new THREE.Vector3(-0.054, -0.071, 0.236),
    new THREE.Vector3(0, -0.064, 0.286),
    new THREE.Vector3(0.054, -0.071, 0.236),
    new THREE.Vector3(0.074, -0.052, 0.172),
  ]);
  headGroup.add(new THREE.Mesh(new THREE.TubeGeometry(upperSmileCurve, 18, 0.007, 6, false), matLip));

  const lowerSmileCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.064, 0.008, 0.04),
    new THREE.Vector3(-0.042, -0.02, 0.092),
    new THREE.Vector3(0, -0.024, 0.124),
    new THREE.Vector3(0.042, -0.02, 0.092),
    new THREE.Vector3(0.064, 0.008, 0.04),
  ]);
  chinGroup.add(new THREE.Mesh(new THREE.TubeGeometry(lowerSmileCurve, 16, 0.006, 6, false), matLip));

  // Cheerful sculpted warm-pink husky tongue tucked naturally inside the happy grin
  const tongue = new THREE.Group();
  tongue.position.set(0, -0.01, 0.104);
  const tongueGeo = new THREE.CapsuleGeometry(0.023, 0.032, 6, 10);
  tongueGeo.scale(1.08, 0.44, 1.24);
  const tongueMesh = new THREE.Mesh(tongueGeo, matTongue);
  tongueMesh.position.set(0, -0.011, 0.02);
  tongueMesh.rotation.x = 0.44;
  tongue.add(tongueMesh);
  chinGroup.add(tongue);

  // Exact mouth catch anchor so tossed dog biscuits arc smoothly straight to Maxie's jaws
  const snoutAnchor = new THREE.Object3D();
  snoutAnchor.position.set(0, -0.058, 0.27);
  headGroup.add(snoutAnchor);

  // Sculpted glossy black Husky nose with subtle warm-pink snow-nose center stripe
  const noseGroup = new THREE.Group();
  noseGroup.position.set(0, -0.016, 0.308);
  const noseBase = new THREE.Mesh(new THREE.SphereGeometry(0.036, 14, 12), matNose);
  noseBase.scale.set(1.24, 0.84, 0.86);
  noseGroup.add(noseBase);

  const snowNoseStripe = new THREE.Mesh(new THREE.CapsuleGeometry(0.01, 0.02, 6, 8), matSnowNose);
  snowNoseStripe.position.set(0, 0.004, 0.022);
  snowNoseStripe.scale.set(1.04, 1.0, 0.5);
  noseGroup.add(snowNoseStripe);
  headGroup.add(noseGroup);

  // Smooth, balanced almond glacier-blue Husky eyes set proportionally closer & softly oblique
  let eyelidL!: THREE.Mesh;
  let eyelidR!: THREE.Mesh;
  for (const side of [-1, 1]) {
    const eyeSocket = new THREE.Group();
    eyeSocket.position.set(side * 0.069, 0.026, 0.172);
    eyeSocket.rotation.y = side * 0.22;
    eyeSocket.rotation.z = side * 0.15;

    // Fine, translucent charcoal eyelid rim nestled cleanly without protruding bulk
    const liner = new THREE.Mesh(new THREE.TorusGeometry(0.0265, 0.0033, 12, 28), matEyeliner);
    liner.scale.set(1.22, 0.8, 0.6);
    liner.position.set(0, 0, 0.01);
    eyeSocket.add(liner);

    // High-segment glossy smooth eyeball
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.0272, 24, 18), matEye);
    eye.scale.set(1.16, 0.8, 0.84);
    eyeSocket.add(eye);

    // Articulated upper fur eyelid cap (pivoted at eye center; rotation.x -1.18 = open, +0.58 = closed blink)
    const eyelidGeo = new THREE.SphereGeometry(0.0295, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.48);
    const eyelid = new THREE.Mesh(eyelidGeo, matEyelid);
    eyelid.scale.set(1.19, 0.83, 0.92);
    eyelid.rotation.x = -1.18;
    eyeSocket.add(eyelid);
    if (side < 0) eyelidL = eyelid;
    else eyelidR = eyelid;

    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.013, 16, 12), matPupil);
    pupil.position.set(0, 0.001, 0.0185);
    pupil.scale.set(1.0, 0.96, 0.56);
    eyeSocket.add(pupil);

    const glintMain = new THREE.Mesh(new THREE.SphereGeometry(0.0048, 10, 8), matCatchlight);
    glintMain.position.set(0.0066, 0.0062, 0.0245);
    eyeSocket.add(glintMain);

    const glintSub = new THREE.Mesh(new THREE.SphereGeometry(0.0024, 8, 6), matCatchlight);
    glintSub.position.set(-0.0055, -0.0044, 0.024);
    eyeSocket.add(glintSub);

    headGroup.add(eyeSocket);
  }

  // Medium-sized, thick-furred, softly rounded triangular Siberian Husky Ears set high & close together
  const makeEar = (side: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.078, 0.146, -0.008);
    pivot.rotation.z = -side * 0.1;
    pivot.rotation.x = 0.09;

    const outerGeo = new THREE.ConeGeometry(0.062, 0.188, 16, 6);
    outerGeo.translate(0, 0.088, 0);
    outerGeo.scale(1.04, 1.0, 0.62);
    paintVertexColors(outerGeo, (x, y, z, out) => {
      const n = furFeatherNoise(x, y, z) * 0.04;
      const innerBaseWhite = smoothstep01((0.046 - y) / 0.055) * smoothstep01((z - 0.004) / 0.034) * 0.8;
      blendHuskyCoat(innerBaseWhite + n, out);
    });
    const outer = new THREE.Mesh(outerGeo, furMat);
    outer.castShadow = true;
    pivot.add(outer);

    const inner = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.122, 12), matInnerEar);
    inner.position.set(0, 0.076, 0.018);
    inner.scale.set(0.98, 1.0, 0.42);
    pivot.add(inner);

    const tuftGeo = new THREE.SphereGeometry(0.033, 10, 8);
    tuftGeo.scale(0.98, 1.32, 0.52);
    paintVertexColors(tuftGeo, (_x, _y, _z, out) => out.copy(cWhite));
    const tuft = new THREE.Mesh(tuftGeo, furMat);
    tuft.position.set(-side * 0.006, 0.052, 0.026);
    pivot.add(tuft);

    return pivot;
  };
  const earL = makeEar(-1);
  const earR = makeEar(1);
  headGroup.add(earL, earR);

  // Optional festive Christmas Santa hat (Dec 11–25)
  if (isChristmas) {
    const matRed = new THREE.MeshStandardMaterial({ color: '#b83c36', roughness: 0.78, metalness: 0.02 });
    const matTrim = new THREE.MeshStandardMaterial({ color: '#faf6ee', roughness: 0.92, metalness: 0.0 });
    const hatGroup = new THREE.Group();
    hatGroup.position.set(0, 0.186, -0.046);
    hatGroup.rotation.z = -0.16;
    hatGroup.rotation.x = -0.22;

    const brim = new THREE.Mesh(new THREE.TorusGeometry(0.076, 0.022, 10, 20), matTrim);
    brim.rotation.x = Math.PI / 2;
    hatGroup.add(brim);

    const hatCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.015, 0),
      new THREE.Vector3(0.022, 0.11, -0.018),
      new THREE.Vector3(0.072, 0.155, -0.045),
      new THREE.Vector3(0.132, 0.12, -0.055),
    ]);
    const hatCone = new THREE.Mesh(new THREE.ConeGeometry(0.072, 0.18, 14), matRed);
    hatCone.position.set(0.028, 0.085, -0.018);
    hatCone.rotation.z = -0.3;
    hatCone.castShadow = true;
    hatGroup.add(hatCone);

    const tip = new THREE.Mesh(new THREE.TubeGeometry(hatCurve, 12, 0.024, 8, false), matRed);
    hatGroup.add(tip);

    const pom = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 10), matTrim);
    pom.position.set(0.136, 0.116, -0.055);
    hatGroup.add(pom);

    headGroup.add(hatGroup);
  }

  // Helper: sturdy proportional oval Siberian Husky snowshoe paw with 3 rounded toes + pad resting flush at y = -pawSole
  const buildSculptedPaw = (pawSole: number): THREE.Group => {
    const paw = new THREE.Group();
    const baseGeo = new THREE.SphereGeometry(0.064, 18, 14);
    baseGeo.scale(1.06, 0.60, 1.24);
    paintVertexColors(baseGeo, (_x, y, _z, out) => {
      out.copy(cWhite).lerp(cWarmWhite, clamp01(-y * 8));
    });
    const base = new THREE.Mesh(baseGeo, furMat);
    base.position.set(0, -pawSole + 0.026, 0.024);
    base.castShadow = true;
    paw.add(base);

    const toeOffsets: [number, number][] = [
      [-0.029, 0.066],
      [0, 0.076],
      [0.029, 0.066],
    ];
    for (const [tx, tz] of toeOffsets) {
      const toeGeo = new THREE.SphereGeometry(0.026, 12, 10);
      toeGeo.scale(0.98, 0.72, 1.16);
      paintVertexColors(toeGeo, (_x, _y, _z, out) => out.copy(cWhite));
      const toe = new THREE.Mesh(toeGeo, furMat);
      toe.position.set(tx, -pawSole + 0.017, tz);
      paw.add(toe);
    }

    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.047, 0.049, 0.008, 16), matPawPad);
    pad.position.set(0, -pawSole + 0.004, 0.026);
    paw.add(pad);
    return paw;
  };

  // 4. Plumper, Compact, Smooth-Jointed 4-Joint Forelimbs (domed organic lathe segments + seamless bodyGroup coat)
  const makeFrontLeg = (x: number, z: number): LegRig => {
    const { L1, L2, L3, pawSole, hipY } = FRONT_LEG;
    const hip = new THREE.Group();
    hip.position.set(x, hipY, z);
    hip.rotation.order = 'YXZ';

    const hipMtx = new THREE.Matrix4().makeTranslation(x, hipY, z);

    // Rounded shoulder cap blended seamlessly in bodyGroup space
    const shoulderGeo = new THREE.SphereGeometry(0.106, 22, 16);
    shoulderGeo.scale(0.86, 1.12, 1.24);
    const shoulderMtx = new THREE.Matrix4().makeTranslation(x, hipY - 0.020, z);
    paintTransformedColors(shoulderGeo, shoulderMtx, (bx, by, bz, out) => {
      evalBodyCoat(bx, by, bz, out);
    });
    const shoulder = new THREE.Mesh(shoulderGeo, furMat);
    shoulder.position.set(0, -0.020, 0);
    shoulder.castShadow = true;
    hip.add(shoulder);

    // Plush smooth upper arm melting out of bodyGroup coat into crisp snow-white elbow
    const upperGeo = createSmoothLimbGeo(0.098, 0.078, L1, 22);
    upperGeo.scale(0.96, 1.0, 1.22);
    paintTransformedColors(upperGeo, hipMtx, (bx, by, bz, out, _lx, ly) => {
      const bodyCol = new THREE.Color();
      evalBodyCoat(bx, by, bz, bodyCol);
      const down = smoothstep01((-ly - L1 * 0.06) / (L1 * 0.56));
      out.copy(bodyCol).lerp(cWhite, down);
    });
    const upper = new THREE.Mesh(upperGeo, furMat);
    upper.castShadow = true;
    hip.add(upper);

    const knee = new THREE.Group();
    knee.position.set(0, -L1, 0);
    hip.add(knee);

    const elbowCapGeo = new THREE.SphereGeometry(0.078, 18, 14);
    elbowCapGeo.scale(0.96, 1.0, 1.18);
    paintVertexColors(elbowCapGeo, (_x, _y, _z, out) => out.copy(cWhite));
    knee.add(new THREE.Mesh(elbowCapGeo, furMat));

    // Smooth plump snow-white forearm
    const lowerGeo = createSmoothLimbGeo(0.077, 0.063, L2, 22);
    lowerGeo.scale(0.98, 1.0, 1.14);
    paintVertexColors(lowerGeo, (vx, vy, vz, out) => {
      const n = furFeatherNoise(vx, vy, vz) * 0.02;
      const backHint = smoothstep01((-vz - 0.02) / 0.06) * smoothstep01((vy + 0.08) / 0.1) * 0.1;
      out.copy(cWhite).lerp(cSilver, clamp01(backHint + n));
    });
    const lower = new THREE.Mesh(lowerGeo, furMat);
    lower.castShadow = true;
    knee.add(lower);

    const ankle = new THREE.Group();
    ankle.position.set(0, -L2, 0);
    knee.add(ankle);

    const wristCapGeo = new THREE.SphereGeometry(0.062, 16, 12);
    wristCapGeo.scale(0.98, 1.0, 1.1);
    paintVertexColors(wristCapGeo, (_x, _y, _z, out) => out.copy(cWhite));
    ankle.add(new THREE.Mesh(wristCapGeo, furMat));

    const pasternGeo = createSmoothLimbGeo(0.061, 0.055, L3, 18);
    pasternGeo.scale(0.98, 1.0, 1.1);
    paintVertexColors(pasternGeo, (_x, _y, _z, out) => out.copy(cWhite));
    const pastern = new THREE.Mesh(pasternGeo, furMat);
    pastern.castShadow = true;
    ankle.add(pastern);

    const paw = buildSculptedPaw(pawSole);
    paw.position.set(0, -L3, 0);
    ankle.add(paw);

    return { hip, knee, ankle, paw };
  };

  // 5. Plumper, Broad, Smooth-Jointed 4-Joint Hindlimbs (feathered breeches melting seamlessly out of rump)
  const makeHindLeg = (x: number, z: number): LegRig => {
    const { L1, L2, L3, pawSole, hipY } = HIND_LEG;
    const hip = new THREE.Group();
    hip.position.set(x, hipY, z);
    hip.rotation.order = 'YXZ';

    const hipMtx = new THREE.Matrix4().makeTranslation(x, hipY, z);

    // Rounded feathered haunch painted in shared bodyGroup space
    const haunchCapGeo = new THREE.SphereGeometry(0.126, 24, 18);
    haunchCapGeo.scale(0.84, 1.1, 1.32);
    const haunchMtx = new THREE.Matrix4().makeTranslation(x, hipY - 0.012, z - 0.01);
    paintTransformedColors(haunchCapGeo, haunchMtx, (bx, by, bz, out) => {
      evalBodyCoat(bx, by, bz, out);
    });
    const haunchCap = new THREE.Mesh(haunchCapGeo, furMat);
    haunchCap.position.set(0, -0.012, -0.01);
    haunchCap.castShadow = true;
    hip.add(haunchCap);

    // Smooth plump upper thigh blending from rump coat into snow-white breeches
    const thighGeo = createSmoothLimbGeo(0.114, 0.082, L1, 22);
    thighGeo.scale(0.88, 1.0, 1.34);
    paintTransformedColors(thighGeo, hipMtx, (bx, by, bz, out, _lx, ly, lz) => {
      const bodyCol = new THREE.Color();
      evalBodyCoat(bx, by, bz, bodyCol);
      const down = smoothstep01((-ly - L1 * 0.24) / (L1 * 0.56));
      const backFeather = smoothstep01((-lz - 0.03) / 0.08) * smoothstep01((-ly - L1 * 0.16) / (L1 * 0.48)) * 0.45;
      out.copy(bodyCol).lerp(cWhite, clamp01(Math.max(down, backFeather)));
    });
    const thigh = new THREE.Mesh(thighGeo, furMat);
    thigh.castShadow = true;
    hip.add(thigh);

    // Stifle joint (true canine knee)
    const knee = new THREE.Group();
    knee.position.set(0, -L1, 0);
    hip.add(knee);

    const stifleGeo = new THREE.SphereGeometry(0.081, 18, 14);
    stifleGeo.scale(0.92, 1.0, 1.22);
    paintVertexColors(stifleGeo, (_x, vy, vz, out) => {
      const backHint = smoothstep01((-vz - 0.02) / 0.06) * 0.1;
      out.copy(cWhite).lerp(cSilver, clamp01(backHint + clamp01(vy * 3) * 0.08));
    });
    knee.add(new THREE.Mesh(stifleGeo, furMat));

    // Smooth plump feathered crus / gaskin
    const crusGeo = createSmoothLimbGeo(0.080, 0.063, L2, 22);
    crusGeo.scale(0.94, 1.0, 1.18);
    paintVertexColors(crusGeo, (vx, vy, vz, out) => {
      const n = furFeatherNoise(vx, vy, vz) * 0.025;
      const backHint = smoothstep01((-vz - 0.02) / 0.06) * smoothstep01((vy + 0.08) / 0.12) * 0.1;
      out.copy(cWhite).lerp(cSilver, clamp01(backHint + n));
    });
    const crus = new THREE.Mesh(crusGeo, furMat);
    crus.castShadow = true;
    knee.add(crus);

    // Hock joint (backward-pointing canine ankle)
    const ankle = new THREE.Group();
    ankle.position.set(0, -L2, 0);
    knee.add(ankle);

    const hockCapGeo = new THREE.SphereGeometry(0.062, 16, 12);
    hockCapGeo.scale(0.96, 1.0, 1.16);
    paintVertexColors(hockCapGeo, (_x, _y, _z, out) => out.copy(cWhite));
    ankle.add(new THREE.Mesh(hockCapGeo, furMat));

    // Smooth plump vertical snow-white metatarsus down to rear paw
    const metaGeo = createSmoothLimbGeo(0.060, 0.054, L3, 18);
    metaGeo.scale(0.98, 1.0, 1.12);
    paintVertexColors(metaGeo, (_x, _y, _z, out) => out.copy(cWhite));
    const meta = new THREE.Mesh(metaGeo, furMat);
    meta.castShadow = true;
    ankle.add(meta);

    const paw = buildSculptedPaw(pawSole);
    paw.position.set(0, -L3, 0);
    ankle.add(paw);

    return { hip, knee, ankle, paw };
  };

  const legFL = makeFrontLeg(-0.124, 0.252);
  const legFR = makeFrontLeg(0.124, 0.252);
  const legBL = makeHindLeg(-0.126, -0.252);
  const legBR = makeHindLeg(0.126, -0.252);
  bodyGroup.add(legFL.hip, legFR.hip, legBL.hip, legBR.hip);

  // 6. Seamless Two-Segment Fluffy Fox-Brush Husky Tail (shared tailPivot-space coat — zero joint color seam!)
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.112, -0.448);
  bodyGroup.add(tailPivot);

  const tailRootTuftGeo = new THREE.SphereGeometry(0.072, 18, 14);
  tailRootTuftGeo.scale(0.95, 0.9, 1.08);
  const tailRootMtx = new THREE.Matrix4().makeTranslation(0, 0.112 + 0.015, -0.448 - 0.02);
  paintTransformedColors(tailRootTuftGeo, tailRootMtx, (bx, by, bz, out) => {
    evalBodyCoat(bx, by, bz, out);
  });
  const tailRootTuft = new THREE.Mesh(tailRootTuftGeo, furMat);
  tailRootTuft.position.set(0, 0.015, -0.02);
  tailRootTuft.castShadow = true;
  tailPivot.add(tailRootTuft);

  const evalTailCoat = (tx: number, ty: number, tz: number, out: THREE.Color) => {
    const n = furFeatherNoise(tx, ty, tz) * 0.05;
    // Outer dorsal curve stays charcoal-ebony, inner/underside & curled plume tip blend smoothly to snow-white
    const lowerWhite = smoothstep01((tz + 0.11) / 0.14) * 0.92;
    const upperTipWhite = smoothstep01((ty - 0.22) / 0.14) * smoothstep01((tz + 0.16) / 0.18);
    const sideCream = smoothstep01((Math.abs(tx) - 0.032) / 0.052) * 0.34;
    blendHuskyCoat(Math.max(lowerWhite, upperTipWhite, sideCream) + n, out);
  };

  const tailLowerCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0.085, -0.122),
    new THREE.Vector3(0, 0.195, -0.185),
  ]);
  const tailLowerGeo = new THREE.TubeGeometry(tailLowerCurve, 22, 0.072, 18, false);
  const tLowPos = tailLowerGeo.attributes.position as THREE.BufferAttribute;
  const cPt = new THREE.Vector3();
  const radial = new THREE.Vector3();
  for (let i = 0; i < tLowPos.count; i++) {
    const u = Math.min(1, Math.floor(i / 19) / 22);
    tailLowerCurve.getPointAt(u, cPt);
    radial.set(tLowPos.getX(i) - cPt.x, tLowPos.getY(i) - cPt.y, tLowPos.getZ(i) - cPt.z);
    const plumeScale = 0.78 + Math.sin(u * Math.PI * 0.5) * 0.36;
    tLowPos.setXYZ(
      i,
      cPt.x + radial.x * plumeScale * 0.94,
      cPt.y + radial.y * plumeScale,
      cPt.z + radial.z * plumeScale * 1.1,
    );
  }
  tailLowerGeo.computeVertexNormals();
  paintVertexColors(tailLowerGeo, (x, y, z, out) => {
    evalTailCoat(x, y, z, out);
  });
  const tailBase = new THREE.Mesh(tailLowerGeo, furMat);
  tailBase.castShadow = true;
  tailPivot.add(tailBase);

  // Secondary articulated upper-plume pivot positioned at exact curve endpoint with feathered joint bridge
  const tailTipPivot = new THREE.Group();
  tailTipPivot.position.set(0, 0.195, -0.185);
  tailPivot.add(tailTipPivot);

  const tailTipMtx = new THREE.Matrix4().makeTranslation(0, 0.195, -0.185);

  const tailJointGeo = new THREE.SphereGeometry(0.078, 20, 16);
  tailJointGeo.scale(0.94, 1.0, 1.08);
  paintTransformedColors(tailJointGeo, tailTipMtx, (tx, ty, tz, out) => {
    evalTailCoat(tx, ty, tz, out);
  });
  const tailJoint = new THREE.Mesh(tailJointGeo, furMat);
  tailJoint.castShadow = true;
  tailTipPivot.add(tailJoint);

  const tailUpperCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.025, -0.01),
    new THREE.Vector3(0, 0.115, 0.015),
    new THREE.Vector3(0, 0.185, 0.145),
  ]);
  const tailUpperGeo = new THREE.TubeGeometry(tailUpperCurve, 22, 0.072, 18, false);
  const tUpPos = tailUpperGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < tUpPos.count; i++) {
    const u = Math.min(1, Math.floor(i / 19) / 22);
    tailUpperCurve.getPointAt(u, cPt);
    radial.set(tUpPos.getX(i) - cPt.x, tUpPos.getY(i) - cPt.y, tUpPos.getZ(i) - cPt.z);
    const plumeScale = 1.14 - u * 0.52;
    tUpPos.setXYZ(
      i,
      cPt.x + radial.x * plumeScale * 0.94,
      cPt.y + radial.y * plumeScale,
      cPt.z + radial.z * plumeScale * 1.1,
    );
  }
  tailUpperGeo.computeVertexNormals();
  paintTransformedColors(tailUpperGeo, tailTipMtx, (tx, ty, tz, out) => {
    evalTailCoat(tx, ty, tz, out);
  });
  const tailUpper = new THREE.Mesh(tailUpperGeo, furMat);
  tailUpper.castShadow = true;
  tailTipPivot.add(tailUpper);

  const tailTipGeo = new THREE.SphereGeometry(0.046, 16, 14);
  tailTipGeo.scale(0.92, 0.88, 1.35);
  const tipSphereMtx = new THREE.Matrix4().makeTranslation(0, 0.195 + 0.185, -0.185 + 0.148);
  paintTransformedColors(tailTipGeo, tipSphereMtx, (tx, ty, tz, out) => {
    evalTailCoat(tx, ty, tz, out);
  });
  const tailTip = new THREE.Mesh(tailTipGeo, furMat);
  tailTip.position.set(0, 0.185, 0.148);
  tailTipPivot.add(tailTip);

  // Invisible simplified raycast proxy on layer 1 for effortless click-to-pet interaction
  const hitProxy = new THREE.Mesh(
    new THREE.SphereGeometry(0.74, 10, 8),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hitProxy.position.set(0, 0.62, 0.1);
  hitProxy.layers.set(1);
  hitProxy.name = 'MaxieHitProxy';
  root.add(hitProxy);

  return {
    root,
    bodyGroup,
    torsoChonkGroup,
    torsoMesh: torso,
    chestRuff,
    neckGroup,
    neckMesh,
    headGroup,
    cheekL,
    cheekR,
    chinGroup,
    snoutAnchor,
    earL,
    earR,
    eyelidL,
    eyelidR,
    tongue,
    tailPivot,
    tailTipPivot,
    legFL,
    legFR,
    legBL,
    legBR,
    hitProxy,
  };
}

/** Sculpted toasted-oat dog biscuit bone prop for tossing warm rewards to Maxie in 3D. */
export function createDogTreat(): THREE.Group {
  const group = new THREE.Group();
  const biscuitMat = new THREE.MeshStandardMaterial({
    color: '#d9a468',
    roughness: 0.78,
    metalness: 0.02,
  });
  const shaft = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.11, 6, 10), biscuitMat);
  shaft.rotation.z = Math.PI / 2;
  shaft.scale.set(1, 1, 0.68);
  group.add(shaft);

  const knobGeo = new THREE.SphereGeometry(0.042, 10, 8);
  knobGeo.scale(1, 1, 0.72);
  const offsets: [number, number][] = [
    [-0.078, 0.028],
    [-0.078, -0.028],
    [0.078, 0.028],
    [0.078, -0.028],
  ];
  for (const [x, y] of offsets) {
    const k = new THREE.Mesh(knobGeo, biscuitMat);
    k.position.set(x, y, 0);
    group.add(k);
  }
  return group;
}

/**
 * 8-part composite A-frame canvas camp tent pivoted bottom-center (y = 0).
 */
export function createCampTent(textures: StoryTextureSet): { group: THREE.Group; interiorMat: THREE.MeshStandardMaterial } {
  const group = new THREE.Group();
  group.add(createContactShadow(2.2, textures.contactShadow, 0.46));

  const canvasMat = new THREE.MeshStandardMaterial({
    map: textures.canvasFabric,
    color: '#e5d6be',
    roughness: 0.88,
    metalness: 0.0,
  });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#b56040', roughness: 0.78, metalness: 0.02 });
  const woodMat = new THREE.MeshStandardMaterial({
    map: textures.woodColor,
    roughnessMap: textures.woodRoughness,
    roughness: 0.82,
    metalness: 0.04,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: '#1b1714', roughness: 0.95, metalness: 0.0 });
  const interiorMat = new THREE.MeshStandardMaterial({
    color: '#ffbe72',
    emissive: new THREE.Color('#e88a38'),
    emissiveIntensity: 0.75,
    roughness: 0.6,
  });
  const brassMat = new THREE.MeshStandardMaterial({ color: '#d7a855', roughness: 0.28, metalness: 0.88 });

  // 1. Extruded bevelled A-frame main canopy
  const shape = new THREE.Shape();
  shape.moveTo(-1.28, 0);
  shape.lineTo(0, 1.72);
  shape.lineTo(1.28, 0);
  shape.closePath();

  const canopyGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 2.35,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.04,
    bevelSegments: 2,
  });
  canopyGeo.translate(0, 0, -1.175);
  const canopy = new THREE.Mesh(canopyGeo, canvasMat);
  canopy.castShadow = true;
  canopy.receiveShadow = true;
  group.add(canopy);

  // 2. Terracotta ridge stripe cap
  const capShape = new THREE.Shape();
  capShape.moveTo(-0.34, 1.28);
  capShape.lineTo(0, 1.76);
  capShape.lineTo(0.34, 1.28);
  capShape.lineTo(0.24, 1.24);
  capShape.lineTo(0, 1.6);
  capShape.lineTo(-0.24, 1.24);
  capShape.closePath();
  const capGeo = new THREE.ExtrudeGeometry(capShape, { depth: 2.44, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 1 });
  capGeo.translate(0, 0, -1.22);
  const cap = new THREE.Mesh(capGeo, trimMat);
  cap.castShadow = true;
  group.add(cap);

  // 3. Recessed warm glowing tent entrance alcove
  const doorShape = new THREE.Shape();
  doorShape.moveTo(-0.56, 0.02);
  doorShape.lineTo(0, 1.22);
  doorShape.lineTo(0.56, 0.02);
  doorShape.closePath();
  const door = new THREE.Mesh(new THREE.ShapeGeometry(doorShape), interiorMat);
  door.position.set(0, 0, 1.23);
  group.add(door);

  // 4. Rolled-back door flaps (2 sculpted cylinders)
  for (const side of [-1, 1]) {
    const flap = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.095, 1.25, 10), trimMat);
    flap.position.set(side * 0.36, 0.62, 1.23);
    flap.rotation.z = side * 0.41;
    flap.castShadow = true;
    group.add(flap);
  }

  // 5. Timber ridge pole + front/rear upright poles
  const ridgePole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 2.75, 10), woodMat);
  ridgePole.rotation.x = Math.PI / 2;
  ridgePole.position.set(0, 1.74, 0);
  ridgePole.castShadow = true;
  group.add(ridgePole);

  for (const z of [-1.26, 1.26]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.048, 1.82, 10), woodMat);
    pole.position.set(0, 0.91, z);
    pole.castShadow = true;
    group.add(pole);

    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), brassMat);
    finial.position.set(0, 1.83, z);
    group.add(finial);
  }

  // 6. Ground mat beneath doorway + 4 brass tent stakes
  const matMesh = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.03, 0.58), darkMat);
  matMesh.position.set(0, 0.02, 1.48);
  matMesh.receiveShadow = true;
  group.add(matMesh);

  for (const sx of [-1.42, 1.42]) {
    for (const sz of [-0.9, 0.9]) {
      const stake = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.01, 0.22, 6), brassMat);
      stake.position.set(sx, 0.08, sz);
      stake.rotation.z = sx > 0 ? -0.35 : 0.35;
      group.add(stake);
    }
  }

  return { group, interiorMat };
}

/**
 * Multi-part animated campfire with river-stone ring, crossed charred logs, ember glow bed, and 3 animated flames.
 */
export function createCampfire(textures: StoryTextureSet): {
  group: THREE.Group;
  flames: THREE.Mesh[];
  emberMat: THREE.MeshStandardMaterial;
} {
  const group = new THREE.Group();
  group.add(createContactShadow(0.92, textures.contactShadow, 0.45));

  const stoneMat = new THREE.MeshStandardMaterial({ color: '#6b665e', roughness: 0.92, metalness: 0.04 });
  const logMat = new THREE.MeshStandardMaterial({
    map: textures.woodColor,
    color: '#4c382a',
    roughness: 0.9,
    metalness: 0.02,
  });
  const emberMat = new THREE.MeshStandardMaterial({
    color: '#d95326',
    emissive: new THREE.Color('#ff6a22'),
    emissiveIntensity: 1.6,
    roughness: 0.8,
  });

  // Ring of 8 faceted river stones spaced cleanly around the firepit
  const stoneGeo = new THREE.DodecahedronGeometry(0.145, 0);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const stone = new THREE.Mesh(stoneGeo, stoneMat);
    stone.position.set(Math.cos(a) * 0.56, 0.075, Math.sin(a) * 0.56);
    stone.scale.set(1.12, 0.66, 0.92);
    stone.rotation.set(i * 0.7, a, i * 0.4);
    stone.castShadow = true;
    stone.receiveShadow = true;
    group.add(stone);
  }

  // Soft domed glowing coal & ash bed nestled cleanly inside the stone ring (zero flat-disc clipping)
  const ashMat = new THREE.MeshStandardMaterial({ color: '#3b2c25', roughness: 0.95, metalness: 0.0 });
  const ashBase = new THREE.Mesh(new THREE.CylinderGeometry(0.41, 0.46, 0.04, 16), ashMat);
  ashBase.position.y = 0.02;
  group.add(ashBase);

  const emberDome = new THREE.Mesh(
    new THREE.SphereGeometry(0.34, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2),
    emberMat,
  );
  emberDome.scale.set(1, 0.28, 1);
  emberDome.position.y = 0.032;
  group.add(emberDome);

  // 4 neatly crossed firewood logs resting squarely inside the stone ring without piercing flames or rocks
  const logGeo = new THREE.CylinderGeometry(0.046, 0.056, 0.58, 10);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.42;
    const log = new THREE.Mesh(logGeo, logMat);
    log.position.set(Math.cos(a) * 0.16, 0.115, Math.sin(a) * 0.16);
    log.rotation.order = 'YXZ';
    log.rotation.y = a;
    log.rotation.z = 1.24;
    log.castShadow = true;
    group.add(log);
  }

  // 3 smooth sculpted teardrop flame tongues rising cleanly above the crossed logs with explicit renderOrder
  const flameProfile = [
    new THREE.Vector2(0.001, 0),
    new THREE.Vector2(0.68, 0.14),
    new THREE.Vector2(0.95, 0.42),
    new THREE.Vector2(0.76, 0.8),
    new THREE.Vector2(0.42, 1.18),
    new THREE.Vector2(0.14, 1.44),
    new THREE.Vector2(0.001, 1.6),
  ];
  const flameGeo = new THREE.LatheGeometry(flameProfile, 14);
  const flameSpecs = [
    { color: '#e65b28', scale: [0.23, 0.52, 0.23], pos: [0, 0.17, 0], opacity: 0.86, order: 2 },
    { color: '#f59c38', scale: [0.165, 0.41, 0.165], pos: [0.045, 0.18, -0.03], opacity: 0.92, order: 3 },
    { color: '#ffe18c', scale: [0.105, 0.3, 0.105], pos: [-0.035, 0.19, 0.03], opacity: 0.96, order: 4 },
  ];
  const flames: THREE.Mesh[] = [];
  for (const fs of flameSpecs) {
    const fMat = new THREE.MeshBasicMaterial({
      color: fs.color,
      transparent: true,
      opacity: fs.opacity,
      depthWrite: false,
    });
    const flame = new THREE.Mesh(flameGeo, fMat);
    flame.position.set(fs.pos[0], fs.pos[1], fs.pos[2]);
    flame.scale.set(fs.scale[0], fs.scale[1], fs.scale[2]);
    flame.renderOrder = fs.order;
    group.add(flame);
    flames.push(flame);
  }

  return { group, flames, emberMat };
}

/**
 * Natural hand-crafted rustic alpine lakeside wooden bridge / pier extending organically from a mossy stone
 * embankment into Mirror Lake, complete with varied hand-hewn cedar planks, diagonal under-deck bracing,
 * sagging hemp rope side-railings, coiled mooring rope, and a warm swaying brass lantern.
 */
export function createWoodenPier(textures: StoryTextureSet): {
  group: THREE.Group;
  lanternGlowMat: THREE.MeshStandardMaterial;
  lanternPivot: THREE.Group;
} {
  const group = new THREE.Group();

  const woodMats = [
    new THREE.MeshStandardMaterial({
      map: textures.woodColor,
      roughnessMap: textures.woodRoughness,
      color: '#a98562',
      roughness: 0.85,
      metalness: 0.02,
    }),
    new THREE.MeshStandardMaterial({
      map: textures.woodColor,
      roughnessMap: textures.woodRoughness,
      color: '#967454',
      roughness: 0.88,
      metalness: 0.02,
    }),
    new THREE.MeshStandardMaterial({
      map: textures.woodColor,
      roughnessMap: textures.woodRoughness,
      color: '#b89673',
      roughness: 0.82,
      metalness: 0.02,
    }),
  ];
  const darkWoodMat = new THREE.MeshStandardMaterial({
    map: textures.woodColor,
    roughnessMap: textures.woodRoughness,
    color: '#634834',
    roughness: 0.92,
    metalness: 0.02,
  });
  const stoneMat = new THREE.MeshStandardMaterial({ color: '#7f796f', roughness: 0.92, metalness: 0.03 });
  const mossMat = new THREE.MeshStandardMaterial({ color: '#567342', roughness: 0.88, metalness: 0.0 });
  const ropeMat = new THREE.MeshStandardMaterial({ color: '#bfa57c', roughness: 0.94, metalness: 0.0 });
  const ironMat = new THREE.MeshStandardMaterial({ color: '#3b3734', roughness: 0.52, metalness: 0.72 });
  const brassMat = new THREE.MeshStandardMaterial({ color: '#d4aa5a', roughness: 0.26, metalness: 0.86 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: '#fff4dc',
    roughness: 0.1,
    metalness: 0.05,
    transparent: true,
    opacity: 0.34,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    depthWrite: false,
  });
  const lanternGlowMat = new THREE.MeshStandardMaterial({
    color: '#ffe5a3',
    emissive: new THREE.Color('#ffaa48'),
    emissiveIntensity: 1.4,
    roughness: 0.3,
  });

  // 1. Natural lakeside stone embankment abutment & timber approach threshold anchoring the bridge cleanly into the shore
  const shoreStoneSpecs: [number, number, number, number, number, number][] = [
    [-0.92, -0.02, -0.34, 0.36, 0.24, 0.34],
    [0.94, -0.03, -0.32, 0.38, 0.23, 0.35],
    [-0.78, -0.1, 0.16, 0.28, 0.2, 0.26],
    [0.82, -0.09, 0.14, 0.3, 0.21, 0.28],
    [-0.45, -0.08, -0.58, 0.26, 0.16, 0.24],
    [0.48, -0.08, -0.56, 0.25, 0.16, 0.25],
  ];
  const stoneGeo = new THREE.DodecahedronGeometry(1, 1);
  for (let i = 0; i < shoreStoneSpecs.length; i++) {
    const [sx, sy, sz, rx, ry, rz] = shoreStoneSpecs[i];
    const rock = new THREE.Mesh(stoneGeo, stoneMat);
    rock.position.set(sx, sy, sz);
    rock.scale.set(rx, ry, rz);
    rock.rotation.set(i * 0.4, i * 1.15, i * 0.25);
    rock.castShadow = true;
    rock.receiveShadow = true;
    group.add(rock);
    if (i < 4) {
      const moss = new THREE.Mesh(new THREE.SphereGeometry(rx * 0.55, 8, 6), mossMat);
      moss.scale.set(1.1, 0.32, 0.9);
      moss.position.set(sx * 0.96, sy + ry * 0.72, sz);
      group.add(moss);
    }
  }

  // Gently sloped cedar approach planks transitioning smoothly from dirt shore onto the level bridge deck
  for (let i = 0; i < 3; i++) {
    const rampPlank = new THREE.Mesh(
      new THREE.BoxGeometry(1.56 - i * 0.05, 0.068, 0.24),
      woodMats[i % woodMats.length],
    );
    rampPlank.position.set(0, 0.18 - i * 0.052, -0.25 - i * 0.24);
    rampPlank.rotation.x = 0.2;
    rampPlank.rotation.y = (i - 1) * 0.018;
    rampPlank.castShadow = true;
    rampPlank.receiveShadow = true;
    group.add(rampPlank);
  }

  // 2. Longitudinal round cedar log stringer beams + diagonal structural cross-braces underneath
  const stringerGeo = new THREE.CylinderGeometry(0.072, 0.082, 4.35, 10);
  stringerGeo.rotateX(Math.PI / 2);
  for (const sx of [-0.6, 0.6]) {
    const beam = new THREE.Mesh(stringerGeo, darkWoodMat);
    beam.position.set(sx, 0.165, 1.85);
    beam.castShadow = true;
    beam.receiveShadow = true;
    group.add(beam);
  }

  const braceGeo = new THREE.CylinderGeometry(0.036, 0.04, 1.56, 7);
  for (const bz of [0.85, 2.55]) {
    const brace = new THREE.Mesh(braceGeo, darkWoodMat);
    brace.position.set(0, -0.14, bz);
    brace.rotation.z = bz < 1.5 ? 1.15 : -1.15;
    group.add(brace);
  }

  // 3. 14 Hand-hewn weathered cedar deck planks with natural wood-tone variety, subtle organic camber & iron nail studs
  const nailGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.01, 6);
  for (let i = 0; i < 14; i++) {
    const u = i / 13;
    const width = 1.66 + Math.sin(i * 2.3) * 0.07;
    const depth = 0.255 + Math.cos(i * 1.9) * 0.018;
    const plank = new THREE.Mesh(new THREE.BoxGeometry(width, 0.072, depth), woodMats[(i * 7) % woodMats.length]);
    const camber = Math.sin(u * Math.PI) * 0.014;
    const pz = 0.02 + i * 0.295;
    plank.position.set(Math.sin(i * 3.1) * 0.018, 0.242 + camber + (i % 2) * 0.003, pz);
    plank.rotation.y = Math.sin(i * 2.7) * 0.022;
    plank.rotation.z = Math.cos(i * 1.7) * 0.008;
    plank.castShadow = true;
    plank.receiveShadow = true;
    group.add(plank);

    // Subtle recessed iron nail heads anchoring each plank to the side stringers
    for (const nx of [-0.59, 0.59]) {
      const nail = new THREE.Mesh(nailGeo, ironMat);
      nail.position.set(nx, 0.28 + camber, pz);
      group.add(nail);
    }
  }

  // 4. Weathered cedar pilings + raised rustic rope-railing posts along both outer edges (open lakeside front!)
  const postZs = [0.15, 1.88, 3.68];
  const pilingGeo = new THREE.CylinderGeometry(0.078, 0.098, 2.05, 10);
  const capGeo = new THREE.ConeGeometry(0.082, 0.055, 10);
  for (const px of [-0.79, 0.79]) {
    for (let j = 0; j < postZs.length; j++) {
      const pz = postZs[j];
      const isLanternPost = px > 0 && j === 2;
      const postHeight = isLanternPost ? 2.62 : 2.05;
      const piling = new THREE.Mesh(
        isLanternPost ? new THREE.CylinderGeometry(0.068, 0.098, postHeight, 10) : pilingGeo,
        darkWoodMat,
      );
      piling.position.set(px, isLanternPost ? 0.16 : -0.1, pz);
      piling.rotation.z = (px > 0 ? -1 : 1) * (0.018 + (j % 2) * 0.01);
      piling.castShadow = true;
      piling.receiveShadow = true;
      group.add(piling);

      if (!isLanternPost) {
        const pCap = new THREE.Mesh(capGeo, woodMats[1]);
        pCap.position.set(px, 0.945, pz);
        group.add(pCap);
      }

      // Subtle rope wrap collar around each rail post
      const wrap = new THREE.Mesh(new THREE.TorusGeometry(0.086, 0.016, 6, 12), ropeMat);
      wrap.rotation.x = Math.PI / 2;
      wrap.position.set(px, 0.82, pz);
      group.add(wrap);
    }
  }

  // 5. Softly sagging natural hemp rope railings draped gracefully between posts on BOTH sides
  for (const rx of [-0.79, 0.79]) {
    for (let seg = 0; seg < postZs.length - 1; seg++) {
      const z0 = postZs[seg];
      const z1 = postZs[seg + 1];
      const zm = (z0 + z1) * 0.5;
      const ropeCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(rx, 0.82, z0),
        new THREE.Vector3(rx, 0.67, zm),
        new THREE.Vector3(rx, 0.82, z1),
      ]);
      const ropeMesh = new THREE.Mesh(new THREE.TubeGeometry(ropeCurve, 14, 0.02, 7, false), ropeMat);
      ropeMesh.castShadow = true;
      group.add(ropeMesh);
    }
  }

  // Coiled rustic mooring rope + timber cleat resting naturally on the left front corner deck
  for (let c = 0; c < 3; c++) {
    const coil = new THREE.Mesh(new THREE.TorusGeometry(0.11 - c * 0.022, 0.018, 7, 14), ropeMat);
    coil.rotation.x = Math.PI / 2;
    coil.position.set(-0.56, 0.295 + c * 0.016, 3.32);
    group.add(coil);
  }

  // 6. Rustic timber bracket & wrought-iron brace holding the swaying brass lakeside lantern
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.055, 0.055), darkWoodMat);
  arm.position.set(0.58, 1.4, 3.68);
  arm.castShadow = true;
  group.add(arm);

  const ironBrace = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.34, 6), ironMat);
  ironBrace.position.set(0.66, 1.26, 3.68);
  ironBrace.rotation.z = -0.78;
  group.add(ironBrace);

  const lanternPivot = new THREE.Group();
  lanternPivot.position.set(0.38, 1.38, 3.68);
  group.add(lanternPivot);

  const lanternGroup = new THREE.Group();
  lanternGroup.position.set(0, -0.18, 0);
  lanternPivot.add(lanternGroup);

  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.12, 8), brassMat);
  cap.position.y = 0.14;
  lanternGroup.add(cap);

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.05, 8), brassMat);
  base.position.y = -0.14;
  lanternGroup.add(base);

  const core = new THREE.Mesh(new THREE.SphereGeometry(0.065, 10, 8), lanternGlowMat);
  lanternGroup.add(core);

  const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.095, 0.24, 10), glassMat);
  glass.renderOrder = 3;
  lanternGroup.add(glass);

  return { group, lanternGlowMat, lanternPivot };
}

/** Stacked river-stone trail cairn marking zero-spend day milestones. */
export function createTrailCairn(shadowTex: THREE.CanvasTexture, stones = 4): THREE.Group {
  const group = new THREE.Group();
  group.add(createContactShadow(0.42, shadowTex, 0.36));

  const matA = new THREE.MeshStandardMaterial({ color: '#8f887c', roughness: 0.9, metalness: 0.03 });
  const matB = new THREE.MeshStandardMaterial({ color: '#b56040', roughness: 0.72, metalness: 0.05 });

  let y = 0;
  for (let i = 0; i < stones; i++) {
    const r = 0.24 - i * 0.042;
    const h = 0.13 - i * 0.014;
    const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 1), i === stones - 1 ? matB : matA);
    stone.scale.set(1.15, h / r, 0.95);
    stone.position.set((i % 2 === 0 ? 1 : -1) * 0.015, y + h * 0.78, 0);
    stone.rotation.y = i * 1.1;
    stone.castShadow = true;
    stone.receiveShadow = true;
    group.add(stone);
    y += h * 1.38;
  }
  return group;
}

/** Wooden directional trail signpost pointing toward Payday Peak. */
export function createPaydaySignpost(textures: StoryTextureSet): THREE.Group {
  const group = new THREE.Group();
  group.add(createContactShadow(0.4, textures.contactShadow, 0.34));

  const woodMat = new THREE.MeshStandardMaterial({
    map: textures.woodColor,
    roughnessMap: textures.woodRoughness,
    color: '#8f6c4e',
    roughness: 0.84,
    metalness: 0.03,
  });
  const plankMat = new THREE.MeshStandardMaterial({
    map: textures.woodColor,
    color: '#c9a982',
    roughness: 0.76,
    metalness: 0.02,
  });
  const brassMat = new THREE.MeshStandardMaterial({ color: '#d4a654', roughness: 0.24, metalness: 0.88 });

  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.08, 1.85, 10), woodMat);
  post.position.y = 0.92;
  post.castShadow = true;
  group.add(post);

  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.082, 10, 8), brassMat);
  cap.position.y = 1.86;
  group.add(cap);

  // Bevelled arrow sign blade
  const arrowShape = new THREE.Shape();
  arrowShape.moveTo(-0.52, -0.14);
  arrowShape.lineTo(0.45, -0.14);
  arrowShape.lineTo(0.68, 0);
  arrowShape.lineTo(0.45, 0.14);
  arrowShape.lineTo(-0.52, 0.14);
  arrowShape.closePath();

  const bladeGeo = new THREE.ExtrudeGeometry(arrowShape, {
    depth: 0.05,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.015,
    bevelSegments: 2,
  });
  const blade = new THREE.Mesh(bladeGeo, plankMat);
  blade.position.set(0.04, 1.54, 0.055);
  blade.rotation.y = 0.18;
  blade.castShadow = true;
  group.add(blade);

  const blade2 = new THREE.Mesh(bladeGeo, woodMat);
  blade2.position.set(-0.04, 1.18, -0.09);
  blade2.rotation.y = Math.PI - 0.32;
  blade2.scale.set(0.84, 0.88, 1);
  blade2.castShadow = true;
  group.add(blade2);

  return group;
}

/**
 * Composite 3D terracotta potted plant in the Golden Meadow (stage 0..4, optional gentle wilt).
 * Uses LatheGeometry for the ceramic pot + branching sculpted leaves & cream-peach blossoms.
 */
export function createMeadowPlant(shadowTex: THREE.CanvasTexture, stage: number, wilted: boolean): THREE.Group {
  const group = new THREE.Group();
  group.add(createContactShadow(0.55, shadowTex, 0.4));

  // Ceramic terracotta pot via LatheGeometry
  const potPts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.24, 0.0),
    new THREE.Vector2(0.31, 0.34),
    new THREE.Vector2(0.35, 0.38),
    new THREE.Vector2(0.35, 0.46),
    new THREE.Vector2(0.29, 0.46),
    new THREE.Vector2(0.27, 0.38),
  ];
  const potMat = new THREE.MeshStandardMaterial({ color: '#b86242', roughness: 0.62, metalness: 0.04 });
  const pot = new THREE.Mesh(new THREE.LatheGeometry(potPts, 24), potMat);
  pot.castShadow = true;
  pot.receiveShadow = true;
  group.add(pot);

  // Rich soil mound
  const soil = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: '#463326', roughness: 0.96, metalness: 0.0 }),
  );
  soil.position.y = 0.37;
  soil.scale.set(1, 0.25, 1);
  group.add(soil);

  const leafColor = wilted ? '#9d8a4b' : '#5e8846';
  const leafHighlight = wilted ? '#b29b57' : '#7ba65b';
  const stemMat = new THREE.MeshStandardMaterial({ color: wilted ? '#7d7144' : '#4a6b37', roughness: 0.78 });
  const leafMatA = new THREE.MeshStandardMaterial({ color: leafColor, roughness: 0.56, metalness: 0.02 });
  const leafMatB = new THREE.MeshStandardMaterial({ color: leafHighlight, roughness: 0.52, metalness: 0.02 });
  const bloomMat = new THREE.MeshStandardMaterial({ color: '#f6d8c0', roughness: 0.42, emissive: '#5a3220', emissiveIntensity: 0.18 });

  const s = Math.max(0, Math.min(4, stage));
  const stemH = 0.26 + s * 0.18;

  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.036, stemH, 8), stemMat);
  stem.position.y = 0.42 + stemH * 0.5;
  stem.rotation.z = wilted ? 0.14 : 0.02;
  stem.castShadow = true;
  group.add(stem);

  // Sculpted elliptical leaves spiraling upward
  const leafGeo = new THREE.SphereGeometry(0.14, 10, 8);
  leafGeo.scale(1.25, 0.2, 0.62);
  leafGeo.translate(0.12, 0, 0);

  const leafCount = 2 + s * 2;
  for (let i = 0; i < leafCount; i++) {
    const t = i / Math.max(1, leafCount - 1);
    const angle = i * 2.399; // golden angle phyllotaxis
    const leaf = new THREE.Mesh(leafGeo, i % 2 === 0 ? leafMatA : leafMatB);
    const ly = 0.52 + t * (stemH - 0.1);
    leaf.position.set(0, ly, 0);
    leaf.rotation.y = angle;
    leaf.rotation.z = wilted ? -0.45 - t * 0.18 : 0.26 + (1 - t) * 0.18;
    const sc = 0.72 + (1 - t * 0.25) * (0.28 + s * 0.1);
    leaf.scale.setScalar(sc);
    leaf.castShadow = true;
    group.add(leaf);
  }

  // Blossoms on flourishing stages (3 & 4, when not wilted)
  if (s >= 3 && !wilted) {
    const bloomCount = s >= 4 ? 3 : 1;
    for (let b = 0; b < bloomCount; b++) {
      const a = b * 2.1 + 0.4;
      const flower = new THREE.Group();
      flower.position.set(Math.cos(a) * (b === 0 ? 0.02 : 0.14), 0.46 + stemH - b * 0.06, Math.sin(a) * (b === 0 ? 0.02 : 0.14));
      for (let p = 0; p < 5; p++) {
        const pa = (p / 5) * Math.PI * 2;
        const petal = new THREE.Mesh(new THREE.SphereGeometry(0.048, 8, 6), bloomMat);
        petal.scale.set(1.2, 0.45, 0.85);
        petal.position.set(Math.cos(pa) * 0.052, 0, Math.sin(pa) * 0.052);
        petal.rotation.y = -pa;
        flower.add(petal);
      }
      const center = new THREE.Mesh(
        new THREE.SphereGeometry(0.036, 8, 8),
        new THREE.MeshStandardMaterial({ color: '#e4b457', roughness: 0.4 }),
      );
      flower.add(center);
      group.add(flower);
    }
  }

  return group;
}

/** Petite brass & timber trail lantern stake for warm evening/night path lighting. */
export function createTrailLantern(textures: StoryTextureSet): {
  group: THREE.Group;
  glowMat: THREE.MeshStandardMaterial;
  lanternPivot: THREE.Group;
} {
  const group = new THREE.Group();
  group.add(createContactShadow(0.32, textures.contactShadow, 0.34));

  const woodMat = new THREE.MeshStandardMaterial({
    map: textures.woodColor,
    color: '#6b4f3a',
    roughness: 0.9,
    metalness: 0.02,
  });
  const brassMat = new THREE.MeshStandardMaterial({ color: '#d4aa5a', roughness: 0.26, metalness: 0.86 });
  const glowMat = new THREE.MeshStandardMaterial({
    color: '#ffe5a3',
    emissive: new THREE.Color('#ffaa48'),
    emissiveIntensity: 0.5,
    roughness: 0.3,
  });

  const stake = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.048, 1.12, 8), woodMat);
  stake.position.y = 0.56;
  stake.castShadow = true;
  group.add(stake);

  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.036, 0.036), brassMat);
  arm.position.set(0.12, 1.06, 0);
  group.add(arm);

  const lanternPivot = new THREE.Group();
  lanternPivot.position.set(0.22, 1.05, 0);
  group.add(lanternPivot);

  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.09, 8), brassMat);
  cap.position.set(0, -0.09, 0);
  lanternPivot.add(cap);

  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 8), glowMat);
  bulb.position.set(0, -0.19, 0);
  lanternPivot.add(bulb);

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.09, 0.035, 8), brassMat);
  base.position.set(0, -0.27, 0);
  lanternPivot.add(base);

  return { group, glowMat, lanternPivot };
}

/** Cozy split-log camp bench with a warm ceramic camp mug resting on top. */
export function createCampLogBench(textures: StoryTextureSet): THREE.Group {
  const group = new THREE.Group();
  group.add(createContactShadow(0.72, textures.contactShadow, 0.36));

  const barkMat = new THREE.MeshStandardMaterial({
    map: textures.woodColor,
    roughnessMap: textures.woodRoughness,
    color: '#6e523c',
    roughness: 0.9,
    metalness: 0.02,
  });
  const cutMat = new THREE.MeshStandardMaterial({ color: '#c49d72', roughness: 0.78, metalness: 0.02 });
  const mugMat = new THREE.MeshStandardMaterial({ color: '#c86744', roughness: 0.32, metalness: 0.08 });
  const teaMat = new THREE.MeshStandardMaterial({ color: '#4f3322', roughness: 0.25, metalness: 0.05 });

  // Single multi-material cylinder: bark on curved side (group 0), warm cut heartwood on both end faces (groups 1 & 2) -> zero Z-fighting!
  const log = new THREE.Mesh(
    new THREE.CylinderGeometry(0.19, 0.205, 1.25, 14),
    [barkMat, cutMat, cutMat],
  );
  log.rotation.z = Math.PI / 2;
  log.position.y = 0.2;
  log.castShadow = true;
  log.receiveShadow = true;
  group.add(log);

  // Subtle concentric heartwood ring cleanly offset 6mm outside each cut face
  const ringMat = new THREE.MeshStandardMaterial({ color: '#9c7750', roughness: 0.85, metalness: 0.0 });
  for (const sx of [-0.631, 0.631]) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.075, 0.1, 14), ringMat);
    ring.position.set(sx, 0.2, 0);
    ring.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
    group.add(ring);
  }

  // Ceramic camp mug sitting squarely on top of the log with tea cleanly inside rim (no coplanar Z-fighting)
  const mug = new THREE.Mesh(
    new THREE.CylinderGeometry(0.068, 0.062, 0.13, 12),
    [mugMat, teaMat, mugMat],
  );
  mug.position.set(0.32, 0.452, 0);
  mug.castShadow = true;
  group.add(mug);

  const mugRim = new THREE.Mesh(new THREE.TorusGeometry(0.064, 0.008, 8, 16), mugMat);
  mugRim.rotation.x = Math.PI / 2;
  mugRim.position.set(0.32, 0.517, 0);
  group.add(mugRim);

  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.011, 6, 12, Math.PI), mugMat);
  handle.position.set(0.386, 0.452, 0);
  handle.rotation.z = -Math.PI / 2;
  group.add(handle);

  return group;
}

/**
 * Low mossy fallen cedar log spanning perpendicular across the dirt footpath (local X axis)
 * for Maxie to bound cleanly over during cross-valley runs. Uses multi-material ends for zero Z-fighting.
 */
export function createTrailJumpLog(textures: StoryTextureSet, length = 1.18, radius = 0.115): THREE.Group {
  const group = new THREE.Group();
  const shadow = createContactShadow(length * 0.62, textures.contactShadow, 0.34);
  shadow.scale.set(1.25, 0.48, 1);
  group.add(shadow);

  const barkMat = new THREE.MeshStandardMaterial({
    map: textures.woodColor,
    roughnessMap: textures.woodRoughness,
    color: '#6b4f3a',
    roughness: 0.92,
    metalness: 0.02,
  });
  const cutMat = new THREE.MeshStandardMaterial({ color: '#bfa07a', roughness: 0.82, metalness: 0.01 });
  const mossMat = new THREE.MeshStandardMaterial({ color: '#5c7a44', roughness: 0.88, metalness: 0.0 });
  const pebbleMat = new THREE.MeshStandardMaterial({ color: '#837c70', roughness: 0.92, metalness: 0.02 });

  // Multi-material horizontal fallen trunk (bark side + warm cut ends -> zero coplanar overlap)
  const logGeo = new THREE.CylinderGeometry(radius * 0.94, radius * 1.06, length, 12);
  const log = new THREE.Mesh(logGeo, [barkMat, cutMat, cutMat]);
  log.rotation.z = Math.PI / 2;
  log.position.y = radius * 0.92;
  log.castShadow = true;
  log.receiveShadow = true;
  group.add(log);

  // Small natural severed branch nub on the outer side of the log (kept clear of center leap zone)
  const stub = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.038, 0.16, 7), [barkMat, cutMat, cutMat]);
  stub.position.set(length * 0.34, radius * 1.38, 0.04);
  stub.rotation.set(0.28, 0.2, -0.58);
  stub.castShadow = true;
  group.add(stub);

  // Soft forest moss tufts clinging naturally to top & flanks
  const mossGeo = new THREE.SphereGeometry(0.085, 8, 6);
  const mossSpecs: [number, number, number, number, number, number][] = [
    [-length * 0.26, radius * 1.72, 0.02, 1.35, 0.32, 0.85],
    [length * 0.14, radius * 1.75, -0.02, 1.55, 0.28, 0.8],
    [-length * 0.42, radius * 1.12, -0.06, 0.9, 0.4, 0.72],
  ];
  for (const [mx, my, mz, sx, sy, sz] of mossSpecs) {
    const tuft = new THREE.Mesh(mossGeo, mossMat);
    tuft.position.set(mx, my, mz);
    tuft.scale.set(sx, sy, sz);
    tuft.receiveShadow = true;
    group.add(tuft);
  }

  // Two tiny anchoring river pebbles wedged at the log ends
  const pebbleGeo = new THREE.DodecahedronGeometry(0.075, 0);
  for (const [px, pz, sc] of [
    [-length * 0.44, 0.11, 0.95],
    [length * 0.42, -0.1, 0.82],
  ] as [number, number, number][]) {
    const pebble = new THREE.Mesh(pebbleGeo, pebbleMat);
    pebble.position.set(px, 0.042, pz);
    pebble.scale.set(1.25 * sc, 0.58 * sc, 0.95 * sc);
    pebble.rotation.y = px * 2.1;
    pebble.castShadow = true;
    pebble.receiveShadow = true;
    group.add(pebble);
  }

  return group;
}

/**
 * Low smooth mossy granite trail stepping-boulder cluster spanning local X axis
 * for Maxie to leap gracefully over on the sunlit Golden Meadow slope.
 */
export function createTrailJumpStone(textures: StoryTextureSet, width = 1.02, height = 0.21): THREE.Group {
  const group = new THREE.Group();
  const shadow = createContactShadow(width * 0.64, textures.contactShadow, 0.34);
  shadow.scale.set(1.2, 0.58, 1);
  group.add(shadow);

  const stoneMatA = new THREE.MeshStandardMaterial({ color: '#8a8478', roughness: 0.9, metalness: 0.03 });
  const stoneMatB = new THREE.MeshStandardMaterial({ color: '#787268', roughness: 0.92, metalness: 0.03 });
  const mossMat = new THREE.MeshStandardMaterial({ color: '#617f48', roughness: 0.88, metalness: 0.0 });

  // Central rounded weathered boulder + two nestled flank stones
  const mainGeo = new THREE.DodecahedronGeometry(0.24, 1);
  const main = new THREE.Mesh(mainGeo, stoneMatA);
  main.scale.set((width * 0.46) / 0.24, (height * 0.92) / 0.24, 0.72);
  main.position.set(0, height * 0.42, 0);
  main.rotation.set(0.08, 0.35, -0.04);
  main.castShadow = true;
  main.receiveShadow = true;
  group.add(main);

  const left = new THREE.Mesh(new THREE.DodecahedronGeometry(0.16, 1), stoneMatB);
  left.scale.set(1.25, 0.72, 0.9);
  left.position.set(-width * 0.33, height * 0.3, 0.03);
  left.rotation.set(-0.1, 1.1, 0.08);
  left.castShadow = true;
  left.receiveShadow = true;
  group.add(left);

  const right = new THREE.Mesh(new THREE.DodecahedronGeometry(0.145, 1), stoneMatB);
  right.scale.set(1.18, 0.68, 0.88);
  right.position.set(width * 0.35, height * 0.27, -0.02);
  right.rotation.set(0.06, -0.7, -0.06);
  right.castShadow = true;
  right.receiveShadow = true;
  group.add(right);

  // Warm meadow moss cushions perched on the sunny side
  const moss = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), mossMat);
  moss.scale.set(1.4, 0.24, 0.78);
  moss.position.set(-0.12, height * 0.82, -0.02);
  moss.receiveShadow = true;
  group.add(moss);

  const moss2 = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), mossMat);
  moss2.scale.set(1.15, 0.24, 0.75);
  moss2.position.set(width * 0.28, height * 0.56, 0.01);
  moss2.receiveShadow = true;
  group.add(moss2);

  return group;
}

export interface WingedCreatureRig {
  group: THREE.Group;
  wingL: THREE.Group;
  wingR: THREE.Group;
}

/** Lightweight 3-part gliding alpine bird for living daytime & sunset skies. */
export function createAlpineBird(color = '#423935'): WingedCreatureRig {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.78, metalness: 0.02, side: THREE.DoubleSide });

  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.14, 4, 6), mat);
  body.rotation.x = Math.PI / 2;
  group.add(body);

  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, 0.04);
  wingShape.lineTo(0.28, -0.02);
  wingShape.lineTo(0.22, -0.09);
  wingShape.lineTo(0, -0.06);
  wingShape.closePath();
  const wingGeo = new THREE.ShapeGeometry(wingShape);
  wingGeo.rotateX(-Math.PI / 2);

  const wingL = new THREE.Group();
  wingL.position.set(0.02, 0.01, 0);
  wingL.add(new THREE.Mesh(wingGeo, mat));
  group.add(wingL);

  const wingR = new THREE.Group();
  wingR.position.set(-0.02, 0.01, 0);
  const wR = new THREE.Mesh(wingGeo, mat);
  wR.scale.x = -1;
  wingR.add(wR);
  group.add(wingR);

  return { group, wingL, wingR };
}

/** Lightweight 3-part warm meadow butterfly fluttering over wildflowers. */
export function createButterfly(color = '#f4c27f'): WingedCreatureRig {
  const group = new THREE.Group();
  const wingMat = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.92 });
  const bodyMat = new THREE.MeshBasicMaterial({ color: '#3b3029' });

  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.006, 0.075, 5), bodyMat);
  body.rotation.x = Math.PI / 2;
  group.add(body);

  const wingGeo = new THREE.CircleGeometry(0.055, 7);
  wingGeo.scale(1.15, 0.85, 1);
  wingGeo.rotateX(-Math.PI / 2);
  wingGeo.translate(0.055, 0, 0);

  const wingL = new THREE.Group();
  wingL.add(new THREE.Mesh(wingGeo, wingMat));
  group.add(wingL);

  const wingR = new THREE.Group();
  const wR = new THREE.Mesh(wingGeo, wingMat);
  wR.scale.x = -1;
  wingR.add(wR);
  group.add(wingR);

  return { group, wingL, wingR };
}

export interface OwlRig {
  group: THREE.Group;
  head: THREE.Group;
  wingL: THREE.Group;
  wingR: THREE.Group;
  eyelidL: THREE.Mesh;
  eyelidR: THREE.Mesh;
}

/** Cozy composite perched Tawny/Barn Owl for sunset & starry night scenes (pivoted at talons y = 0). */
export function createPerchedOwl(isNight: boolean): OwlRig {
  const group = new THREE.Group();

  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.0,
    sheen: 0.5,
    sheenRoughness: 0.8,
    sheenColor: new THREE.Color('#eedbc2'),
  });
  const wingMat = new THREE.MeshStandardMaterial({ color: '#6b4f3a', roughness: 0.88, metalness: 0.02 });
  const faceDiscMat = new THREE.MeshStandardMaterial({ color: '#efe3cf', roughness: 0.82, metalness: 0.0 });
  const beakMat = new THREE.MeshStandardMaterial({ color: '#c48f3e', roughness: 0.45, metalness: 0.08 });
  const eyeMat = new THREE.MeshStandardMaterial({
    color: '#f7b944',
    emissive: new THREE.Color('#f0a232'),
    emissiveIntensity: isNight ? 0.85 : 0.25,
    roughness: 0.18,
  });
  const pupilMat = new THREE.MeshStandardMaterial({ color: '#141210', roughness: 0.12 });
  const lidMat = new THREE.MeshStandardMaterial({ color: '#7a5c44', roughness: 0.85 });

  // Plump feathered owl torso (tawny chestnut back blending smoothly into warm speckled cream breast)
  const cBack = new THREE.Color('#6a4e39');
  const cBelly = new THREE.Color('#e8dac3');
  const torsoGeo = new THREE.SphereGeometry(0.155, 16, 14);
  torsoGeo.scale(0.92, 1.28, 0.92);
  paintVertexColors(torsoGeo, (x, y, z, out) => {
    const front = smoothstep01((z + 0.04) / 0.16);
    const speckle = Math.sin(x * 46 + y * 58) * 0.08;
    out.copy(cBack).lerp(cBelly, clamp01(front * 0.92 + speckle));
  });
  const torso = new THREE.Mesh(torsoGeo, bodyMat);
  torso.position.y = 0.21;
  torso.castShadow = true;
  group.add(torso);

  // Tucked feathered wings
  const makeWing = (side: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.12, 0.27, -0.01);
    const wing = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), wingMat);
    wing.scale.set(0.38, 1.38, 0.85);
    wing.position.set(side * 0.015, -0.09, -0.01);
    wing.rotation.z = side * 0.12;
    wing.castShadow = true;
    pivot.add(wing);
    return pivot;
  };
  const wingL = makeWing(-1);
  const wingR = makeWing(1);
  group.add(wingL, wingR);

  // Small tail feathers & clutching talons
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.16, 6), wingMat);
  tail.position.set(0, 0.09, -0.11);
  tail.rotation.x = 2.45;
  group.add(tail);

  for (const side of [-1, 1]) {
    const talon = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 6), beakMat);
    talon.scale.set(1.1, 0.55, 1.4);
    talon.position.set(side * 0.055, 0.015, 0.03);
    group.add(talon);
  }

  // Articulated swiveling owl head
  const head = new THREE.Group();
  head.position.set(0, 0.41, 0.015);
  group.add(head);

  const skullGeo = new THREE.SphereGeometry(0.125, 16, 12);
  skullGeo.scale(1.06, 0.94, 0.96);
  paintVertexColors(skullGeo, (x, y, z, out) => {
    const face = smoothstep01((z - 0.02) / 0.11);
    out.copy(cBack).lerp(cBelly, clamp01(face * 0.72 + furFeatherNoise(x, y, z) * 0.06));
  });
  const skull = new THREE.Mesh(skullGeo, bodyMat);
  skull.castShadow = true;
  head.add(skull);

  // Heart-shaped cream facial discs + feathered ear tufts + amber eyes with eyelids
  let eyelidL!: THREE.Mesh;
  let eyelidR!: THREE.Mesh;
  for (const side of [-1, 1]) {
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.062, 12), faceDiscMat);
    disc.position.set(side * 0.044, 0.005, 0.108);
    disc.rotation.y = side * 0.22;
    head.add(disc);

    const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.095, 6), wingMat);
    tuft.position.set(side * 0.088, 0.095, -0.005);
    tuft.rotation.z = -side * 0.45;
    head.add(tuft);

    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.028, 10, 8), eyeMat);
    eye.position.set(side * 0.048, 0.01, 0.104);
    head.add(eye);

    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.015, 8, 8), pupilMat);
    pupil.position.set(side * 0.05, 0.01, 0.124);
    head.add(pupil);

    const lid = new THREE.Mesh(
      new THREE.SphereGeometry(0.031, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55),
      lidMat,
    );
    lid.position.set(side * 0.048, 0.01, 0.104);
    lid.rotation.x = -0.9; // open by default
    head.add(lid);
    if (side < 0) eyelidL = lid;
    else eyelidR = lid;
  }

  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.055, 6), beakMat);
  beak.position.set(0, -0.018, 0.126);
  beak.rotation.x = Math.PI * 0.62;
  head.add(beak);

  return { group, head, wingL, wingR, eyelidL, eyelidR };
}

/** Silent broad-winged gliding Night Owl sweeping gently across the starry sky. */
export function createGlidingOwl(): WingedCreatureRig {
  const group = new THREE.Group();
  const topMat = new THREE.MeshStandardMaterial({ color: '#8f7860', roughness: 0.85, side: THREE.DoubleSide });
  const headMat = new THREE.MeshStandardMaterial({ color: '#e5d8c4', roughness: 0.82 });

  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.058, 0.16, 6, 8), topMat);
  body.rotation.x = Math.PI / 2;
  group.add(body);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 8), headMat);
  head.position.set(0, 0.015, 0.11);
  group.add(head);

  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, 0.07);
  wingShape.quadraticCurveTo(0.2, 0.09, 0.42, 0.01);
  wingShape.quadraticCurveTo(0.34, -0.12, 0, -0.09);
  wingShape.closePath();
  const wingGeo = new THREE.ShapeGeometry(wingShape);
  wingGeo.rotateX(-Math.PI / 2);

  const wingL = new THREE.Group();
  wingL.position.set(0.03, 0.01, 0);
  wingL.add(new THREE.Mesh(wingGeo, topMat));
  group.add(wingL);

  const wingR = new THREE.Group();
  wingR.position.set(-0.03, 0.01, 0);
  const wR = new THREE.Mesh(wingGeo, topMat);
  wR.scale.x = -1;
  wingR.add(wR);
  group.add(wingR);

  return { group, wingL, wingR };
}

export interface FrogRig {
  group: THREE.Group;
  body: THREE.Group;
  throat: THREE.Mesh;
  legL: THREE.Group;
  legR: THREE.Group;
}

/** Cute glossy mossy-green lakeside frog resting on a Mirror Lake lily pad (afternoon, sunset, night). */
export function createLakesideFrog(): FrogRig {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const skinMat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.3,
    metalness: 0.02,
    clearcoat: 0.6,
    clearcoatRoughness: 0.22,
  });
  const throatMat = new THREE.MeshPhysicalMaterial({
    color: '#dce2b6',
    roughness: 0.36,
    clearcoat: 0.45,
  });
  const eyeMat = new THREE.MeshStandardMaterial({ color: '#e6b84c', roughness: 0.18 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: '#141714', roughness: 0.1 });

  const cOlive = new THREE.Color('#5c7e42');
  const cSage = new THREE.Color('#a4b672');
  const cBelly = new THREE.Color('#dce2b6');

  const torsoGeo = new THREE.SphereGeometry(0.11, 14, 10);
  torsoGeo.scale(1.06, 0.72, 1.22);
  paintVertexColors(torsoGeo, (_x, y, z, out) => {
    const belly = smoothstep01((-y + 0.015) / 0.1);
    const front = smoothstep01((z - 0.02) / 0.12) * 0.25;
    out.copy(cOlive).lerp(cSage, clamp01(front)).lerp(cBelly, belly * 0.85);
  });
  const torso = new THREE.Mesh(torsoGeo, skinMat);
  torso.position.set(0, 0.075, 0);
  torso.rotation.x = -0.22;
  torso.castShadow = true;
  body.add(torso);

  // Expanding creamy throat sac for cozy soft croaks
  const throat = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), throatMat);
  throat.position.set(0, 0.055, 0.088);
  throat.scale.set(1.05, 0.72, 0.92);
  body.add(throat);

  // Perched golden frog eyes
  for (const side of [-1, 1]) {
    const bumpGeo = new THREE.SphereGeometry(0.036, 10, 8);
    paintVertexColors(bumpGeo, (_x, _y, _z, out) => out.copy(cOlive));
    const bump = new THREE.Mesh(bumpGeo, skinMat);
    bump.position.set(side * 0.058, 0.132, 0.078);
    body.add(bump);

    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 8), eyeMat);
    eye.position.set(side * 0.064, 0.136, 0.095);
    body.add(eye);

    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.012, 6, 6), pupilMat);
    pupil.position.set(side * 0.066, 0.136, 0.114);
    body.add(pupil);

    // Little front arm resting on lily pad
    const armGeo = new THREE.CapsuleGeometry(0.016, 0.055, 4, 6);
    paintVertexColors(armGeo, (_x, _y, _z, out) => out.copy(cOlive));
    const arm = new THREE.Mesh(armGeo, skinMat);
    arm.position.set(side * 0.085, 0.042, 0.082);
    arm.rotation.z = side * 0.25;
    arm.rotation.x = -0.25;
    body.add(arm);
  }

  // Folded muscular frog hind legs (unfold gently on hops)
  const makeHind = (side: number) => {
    const leg = new THREE.Group();
    leg.position.set(side * 0.085, 0.052, -0.04);
    const thighGeo = new THREE.CapsuleGeometry(0.032, 0.07, 6, 8);
    paintVertexColors(thighGeo, (_x, _y, _z, out) => out.copy(cOlive));
    const thigh = new THREE.Mesh(thighGeo, skinMat);
    thigh.rotation.x = 1.15;
    thigh.rotation.z = side * 0.35;
    thigh.position.set(side * 0.025, 0, -0.015);
    leg.add(thigh);
    return leg;
  };
  const legL = makeHind(-1);
  const legR = makeHind(1);
  body.add(legL, legR);

  return { group, body, throat, legL, legR };
}

export interface FishRig {
  group: THREE.Group;
  tail: THREE.Group;
}

/** Sleek shimmering alpine lake koi/trout with articulated wagging tail fin for playful Mirror Lake leaps. */
export function createLakeFish(bodyColor = '#e28452'): FishRig {
  const group = new THREE.Group();

  const scaleMat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.18,
    metalness: 0.14,
    clearcoat: 0.9,
    clearcoatRoughness: 0.1,
  });
  const finMat = new THREE.MeshStandardMaterial({
    color: '#f5d2ae',
    roughness: 0.35,
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide,
  });
  const eyeMat = new THREE.MeshStandardMaterial({ color: '#161616', roughness: 0.1 });

  const cTop = new THREE.Color(bodyColor);
  const cBelly = new THREE.Color('#f7ecd8');
  const bodyGeo = new THREE.SphereGeometry(0.072, 14, 10);
  bodyGeo.scale(0.62, 0.95, 2.5);
  paintVertexColors(bodyGeo, (_x, y, _z, out) => {
    const belly = smoothstep01((-y + 0.01) / 0.09);
    out.copy(cTop).lerp(cBelly, belly * 0.85);
  });
  const fishBody = new THREE.Mesh(bodyGeo, scaleMat);
  group.add(fishBody);

  // Dorsal & pectoral fins
  const dorsalShape = new THREE.Shape();
  dorsalShape.moveTo(0, 0);
  dorsalShape.lineTo(-0.09, 0.06);
  dorsalShape.lineTo(-0.12, 0);
  dorsalShape.closePath();
  const dorsal = new THREE.Mesh(new THREE.ShapeGeometry(dorsalShape), finMat);
  dorsal.rotation.y = Math.PI / 2;
  dorsal.position.set(0, 0.055, 0.02);
  group.add(dorsal);

  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.012, 6, 6), eyeMat);
    eye.position.set(side * 0.036, 0.018, 0.125);
    group.add(eye);
  }

  // Articulated forked tail fin
  const tail = new THREE.Group();
  tail.position.set(0, 0, -0.165);
  const tailShape = new THREE.Shape();
  tailShape.moveTo(0, 0);
  tailShape.lineTo(-0.11, 0.075);
  tailShape.lineTo(-0.075, 0);
  tailShape.lineTo(-0.11, -0.075);
  tailShape.closePath();
  const tailMesh = new THREE.Mesh(new THREE.ShapeGeometry(tailShape), finMat);
  tailMesh.rotation.y = Math.PI / 2;
  tail.add(tailMesh);
  group.add(tail);

  return { group, tail };
}

export interface SongbirdRig {
  group: THREE.Group;
  head: THREE.Group;
  tail: THREE.Group;
}

/** Perky perched woodland robin/songbird for morning & afternoon trail cairns and meadow posts. */
export function createSongbird(breastColor = '#d4744e'): SongbirdRig {
  const group = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.82 });
  const wingMat = new THREE.MeshStandardMaterial({ color: '#4c4642', roughness: 0.84 });
  const beakMat = new THREE.MeshStandardMaterial({ color: '#d8a449', roughness: 0.45 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: '#141414', roughness: 0.1 });

  const cBack = new THREE.Color('#5a534c');
  const cBreast = new THREE.Color(breastColor);
  const torsoGeo = new THREE.SphereGeometry(0.088, 12, 10);
  torsoGeo.scale(0.88, 0.94, 1.24);
  paintVertexColors(torsoGeo, (_x, y, z, out) => {
    const front = smoothstep01((z + 0.01) / 0.1) * smoothstep01((-y + 0.04) / 0.1);
    out.copy(cBack).lerp(cBreast, front);
  });
  const torso = new THREE.Mesh(torsoGeo, bodyMat);
  torso.position.set(0, 0.115, 0);
  torso.rotation.x = -0.25;
  torso.castShadow = true;
  group.add(torso);

  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.SphereGeometry(0.062, 8, 6), wingMat);
    wing.scale.set(0.36, 0.72, 1.45);
    wing.position.set(side * 0.068, 0.125, -0.015);
    wing.rotation.x = -0.2;
    group.add(wing);

    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.055, 5), beakMat);
    foot.position.set(side * 0.025, 0.028, 0.01);
    group.add(foot);
  }

  const tail = new THREE.Group();
  tail.position.set(0, 0.12, -0.095);
  const tailFeather = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.012, 0.12), wingMat);
  tailFeather.position.set(0, 0.01, -0.055);
  tailFeather.rotation.x = 0.25;
  tail.add(tailFeather);
  group.add(tail);

  const head = new THREE.Group();
  head.position.set(0, 0.205, 0.068);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.058, 10, 8), wingMat);
  head.add(skull);
  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.046, 5), beakMat);
  beak.rotation.x = Math.PI / 2;
  beak.position.set(0, -0.006, 0.065);
  head.add(beak);
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.01, 6, 6), eyeMat);
    eye.position.set(side * 0.042, 0.012, 0.036);
    head.add(eye);
  }
  group.add(head);

  return { group, head, tail };
}

/** Rustic weathered split-rail cedar fence vignette framing hillside views without encroaching on the road. */
export function createRusticFence(textures: StoryTextureSet, length = 2.25): THREE.Group {
  const group = new THREE.Group();
  const postMat = new THREE.MeshStandardMaterial({
    map: textures.woodColor,
    roughnessMap: textures.woodRoughness,
    color: '#6b513b',
    roughness: 0.92,
    metalness: 0.02,
  });
  const railMat = new THREE.MeshStandardMaterial({
    map: textures.woodColor,
    roughnessMap: textures.woodRoughness,
    color: '#8f7053',
    roughness: 0.88,
    metalness: 0.02,
  });
  const stoneMat = new THREE.MeshStandardMaterial({ color: '#7e786e', roughness: 0.92, metalness: 0.03 });

  const half = length * 0.5;
  const postGeo = new THREE.CylinderGeometry(0.052, 0.064, 0.92, 8);
  for (const px of [-half, 0, half]) {
    const post = new THREE.Mesh(postGeo, postMat);
    post.position.set(px, 0.44, 0);
    post.rotation.z = (px === 0 ? 0.02 : -Math.sign(px) * 0.03);
    post.castShadow = true;
    post.receiveShadow = true;
    group.add(post);

    const baseStone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.11, 0), stoneMat);
    baseStone.scale.set(1.2, 0.52, 0.95);
    baseStone.position.set(px + 0.04, 0.04, 0.04);
    group.add(baseStone);
  }

  const railGeo = new THREE.CylinderGeometry(0.034, 0.038, length + 0.22, 8);
  railGeo.rotateZ(Math.PI / 2);
  for (const [ry, rz] of [
    [0.72, 0.045],
    [0.42, -0.045],
  ] as [number, number][]) {
    const rail = new THREE.Mesh(railGeo, railMat);
    rail.position.set(0, ry, rz);
    rail.rotation.z = ry > 0.5 ? 0.015 : -0.012;
    rail.castShadow = true;
    group.add(rail);
  }

  return group;
}

/** Mossy weathered cedar tree stump with a tiny cluster of woodland toadstools tucked beside the roots. */
export function createMossyStump(textures: StoryTextureSet): THREE.Group {
  const group = new THREE.Group();
  group.add(createContactShadow(0.46, textures.contactShadow, 0.34));

  const barkMat = new THREE.MeshStandardMaterial({
    map: textures.woodColor,
    roughnessMap: textures.woodRoughness,
    color: '#624834',
    roughness: 0.92,
    metalness: 0.02,
  });
  const cutMat = new THREE.MeshStandardMaterial({ color: '#c8a67d', roughness: 0.8, metalness: 0.01 });
  const mossMat = new THREE.MeshStandardMaterial({ color: '#587842', roughness: 0.88 });
  const stemMat = new THREE.MeshStandardMaterial({ color: '#ede3d2', roughness: 0.72 });
  const capMat = new THREE.MeshStandardMaterial({ color: '#c45a3d', roughness: 0.56 });

  const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.31, 0.44, 12), [barkMat, cutMat, barkMat]);
  stump.position.y = 0.21;
  stump.castShadow = true;
  stump.receiveShadow = true;
  group.add(stump);

  // Flared root buttresses
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.35;
    const root = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.18, 4, 6), barkMat);
    root.position.set(Math.cos(a) * 0.26, 0.07, Math.sin(a) * 0.26);
    root.rotation.order = 'YXZ';
    root.rotation.y = -a;
    root.rotation.z = 1.05;
    group.add(root);
  }

  // Moss cushion clinging to shady flank
  const moss = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), mossMat);
  moss.scale.set(1.25, 0.42, 0.85);
  moss.position.set(-0.16, 0.26, 0.14);
  group.add(moss);

  // 3 petite woodland toadstools sprouting beside the stump
  const mushSpecs: [number, number, number][] = [
    [0.31, 0.12, 1.0],
    [0.39, 0.02, 0.72],
    [0.24, 0.24, 0.65],
  ];
  for (const [mx, mz, sc] of mushSpecs) {
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.016 * sc, 0.022 * sc, 0.11 * sc, 6), stemMat);
    stem.position.set(mx, 0.055 * sc, mz);
    group.add(stem);
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.056 * sc, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.56),
      capMat,
    );
    cap.position.set(mx, 0.095 * sc, mz);
    cap.castShadow = true;
    group.add(cap);
  }

  return group;
}

/** Weathered alpine granite boulder outcrop with warm hillside moss patches (pivoted at y = 0). */
export function createBoulderCluster(textures: StoryTextureSet): THREE.Group {
  const group = new THREE.Group();
  group.add(createContactShadow(0.74, textures.contactShadow, 0.34));

  const rockMatA = new THREE.MeshStandardMaterial({ color: '#7f7a70', roughness: 0.92, metalness: 0.03 });
  const rockMatB = new THREE.MeshStandardMaterial({ color: '#6c675e', roughness: 0.94, metalness: 0.03 });
  const mossMat = new THREE.MeshStandardMaterial({ color: '#5c7a44', roughness: 0.88 });

  const main = new THREE.Mesh(new THREE.DodecahedronGeometry(0.42, 1), rockMatA);
  main.scale.set(1.28, 0.82, 1.05);
  main.position.set(0, 0.26, 0);
  main.rotation.set(0.15, 0.4, -0.1);
  main.castShadow = true;
  main.receiveShadow = true;
  group.add(main);

  const side = new THREE.Mesh(new THREE.DodecahedronGeometry(0.28, 1), rockMatB);
  side.scale.set(1.18, 0.78, 0.92);
  side.position.set(0.38, 0.17, 0.18);
  side.rotation.set(-0.2, 1.2, 0.15);
  side.castShadow = true;
  side.receiveShadow = true;
  group.add(side);

  const pebble = new THREE.Mesh(new THREE.DodecahedronGeometry(0.18, 0), rockMatA);
  pebble.scale.set(1.25, 0.65, 1.0);
  pebble.position.set(-0.36, 0.1, -0.14);
  pebble.castShadow = true;
  group.add(pebble);

  const moss = new THREE.Mesh(new THREE.SphereGeometry(0.19, 8, 6), mossMat);
  moss.scale.set(1.35, 0.26, 0.95);
  moss.position.set(-0.08, 0.56, 0.04);
  group.add(moss);

  return group;
}

/** Cozy stacked firewood bundle + folded terracotta camp wool roll beside the camp tent. */
export function createCampFirewoodStack(textures: StoryTextureSet): THREE.Group {
  const group = new THREE.Group();
  group.add(createContactShadow(0.48, textures.contactShadow, 0.34));

  const barkMat = new THREE.MeshStandardMaterial({
    map: textures.woodColor,
    roughnessMap: textures.woodRoughness,
    color: '#634733',
    roughness: 0.92,
  });
  const cutMat = new THREE.MeshStandardMaterial({ color: '#c8a47a', roughness: 0.8 });
  const blanketMat = new THREE.MeshStandardMaterial({ color: '#b96444', roughness: 0.86 });

  const logGeo = new THREE.CylinderGeometry(0.062, 0.068, 0.62, 8);
  const rows: [number, number][] = [
    [-0.14, 0.068],
    [0, 0.068],
    [0.14, 0.068],
    [-0.07, 0.175],
    [0.07, 0.175],
    [0, 0.28],
  ];
  for (const [lx, ly] of rows) {
    const log = new THREE.Mesh(logGeo, [barkMat, cutMat, cutMat]);
    log.rotation.x = Math.PI / 2;
    log.position.set(lx, ly, 0);
    log.castShadow = true;
    log.receiveShadow = true;
    group.add(log);
  }

  const blanket = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.42, 12), blanketMat);
  blanket.rotation.z = Math.PI / 2;
  blanket.position.set(0.04, 0.37, -0.02);
  blanket.castShadow = true;
  group.add(blanket);

  return group;
}

/** Hand-crafted wooden lakeside rowboat gently moored on Mirror Lake (pivoted at waterline y = 0). */
export function createMooredRowboat(textures: StoryTextureSet): THREE.Group {
  const group = new THREE.Group();

  const hullMat = new THREE.MeshStandardMaterial({
    map: textures.woodColor,
    roughnessMap: textures.woodRoughness,
    color: '#8f6545',
    roughness: 0.82,
    metalness: 0.03,
  });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#c7a47c', roughness: 0.74, metalness: 0.02 });
  const accentMat = new THREE.MeshStandardMaterial({ color: '#b45d3f', roughness: 0.68, metalness: 0.04 });
  const oarMat = new THREE.MeshStandardMaterial({ color: '#d0b088', roughness: 0.72, metalness: 0.02 });

  // Outer sculpted wooden boat hull
  const hullGeo = new THREE.SphereGeometry(0.88, 18, 12, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5);
  hullGeo.scale(0.62, 0.44, 1.38);
  const hull = new THREE.Mesh(hullGeo, hullMat);
  hull.position.y = 0.26;
  hull.castShadow = true;
  hull.receiveShadow = true;
  group.add(hull);

  // Terracotta gunwale accent stripe along top rim
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.86, 0.038, 8, 22), accentMat);
  rim.rotation.x = Math.PI / 2;
  rim.scale.set(0.62, 1.38, 1);
  rim.position.y = 0.26;
  group.add(rim);

  // Recessed dark interior floorboard + 2 wooden bench thwarts
  const floor = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.34, 0.04, 14), trimMat);
  floor.scale.set(1, 1, 2.2);
  floor.position.y = 0.04;
  group.add(floor);

  for (const bz of [-0.32, 0.28]) {
    const bench = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.045, 0.22), trimMat);
    bench.position.set(0, 0.21, bz);
    bench.castShadow = true;
    group.add(bench);
  }

  // Pair of wooden oars resting diagonally inside the rowboat
  for (const side of [-1, 1]) {
    const oar = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 1.38, 7), oarMat);
    shaft.rotation.x = Math.PI / 2;
    oar.add(shaft);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.018, 0.34), accentMat);
    blade.position.set(0, 0, -0.68);
    oar.add(blade);
    oar.position.set(side * 0.22, 0.26, -0.05);
    oar.rotation.y = side * 0.14;
    oar.rotation.x = 0.04;
    group.add(oar);
  }

  return group;
}

export interface LakeDuckRig {
  group: THREE.Group;
  head: THREE.Group;
  tail: THREE.Group;
}

/** Charming composite alpine lake duck (Mallard drake or warm mottled hen) gliding smoothly across Mirror Lake. */
export function createLakeDuck(isDrake = true): LakeDuckRig {
  const group = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: isDrake ? '#c7bcb0' : '#8d745a',
    roughness: 0.82,
  });
  const wingMat = new THREE.MeshStandardMaterial({
    color: isDrake ? '#6c5c50' : '#6b5642',
    roughness: 0.86,
  });
  const headMat = new THREE.MeshStandardMaterial({
    color: isDrake ? '#2d5c48' : '#7b634b',
    roughness: isDrake ? 0.42 : 0.8,
    metalness: isDrake ? 0.14 : 0.02,
  });
  const billMat = new THREE.MeshStandardMaterial({ color: '#e2a33a', roughness: 0.4 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: '#141414', roughness: 0.1 });

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.145, 14, 10), bodyMat);
  body.scale.set(0.86, 0.72, 1.38);
  body.position.set(0, 0.085, 0);
  body.castShadow = true;
  group.add(body);

  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), wingMat);
    wing.scale.set(0.32, 0.65, 1.45);
    wing.position.set(side * 0.115, 0.105, -0.02);
    group.add(wing);
  }

  const tail = new THREE.Group();
  tail.position.set(0, 0.125, -0.18);
  const tailCone = new THREE.Mesh(new THREE.ConeGeometry(0.052, 0.12, 7), wingMat);
  tailCone.rotation.x = -1.1;
  tailCone.position.set(0, 0.03, -0.04);
  tail.add(tailCone);
  group.add(tail);

  const head = new THREE.Group();
  head.position.set(0, 0.16, 0.14);
  group.add(head);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.056, 0.11, 9), headMat);
  neck.position.set(0, 0.045, 0);
  head.add(neck);

  if (isDrake) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.01, 6, 12), new THREE.MeshStandardMaterial({ color: '#f4f0e8', roughness: 0.85 }));
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, 0.015, 0);
    head.add(ring);
  }

  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.068, 12, 10), headMat);
  skull.position.set(0, 0.115, 0.015);
  skull.scale.set(0.92, 0.94, 1.12);
  head.add(skull);

  const bill = new THREE.Mesh(new THREE.SphereGeometry(0.036, 10, 8), billMat);
  bill.scale.set(0.95, 0.42, 1.75);
  bill.position.set(0, 0.104, 0.1);
  head.add(bill);

  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.012, 6, 6), eyeMat);
    eye.position.set(side * 0.054, 0.125, 0.045);
    head.add(eye);
  }

  return { group, head, tail };
}

export interface RabbitRig {
  group: THREE.Group;
  body: THREE.Group;
  head: THREE.Group;
  earL: THREE.Group;
  earR: THREE.Group;
}

/** Adorable composite alpine woodland rabbit with twitching tall ears & fluffy cotton tail (pivoted at y = 0). */
export function createWoodlandRabbit(coatHex = '#9e846b'): RabbitRig {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const coatMat = new THREE.MeshStandardMaterial({ color: coatHex, roughness: 0.88, metalness: 0.0 });
  const creamMat = new THREE.MeshStandardMaterial({ color: '#f4eee4', roughness: 0.9, metalness: 0.0 });
  const innerEarMat = new THREE.MeshStandardMaterial({ color: '#ddb6ab', roughness: 0.78 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: '#181412', roughness: 0.12 });
  const noseMat = new THREE.MeshStandardMaterial({ color: '#d88c8c', roughness: 0.5 });

  // Plump rounded rabbit torso
  const torso = new THREE.Mesh(new THREE.SphereGeometry(0.115, 14, 10), coatMat);
  torso.scale.set(0.92, 0.95, 1.24);
  torso.position.set(0, 0.125, -0.01);
  torso.castShadow = true;
  body.add(torso);

  // Cream chest & fluffy snow-white cotton tail
  const chest = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), creamMat);
  chest.position.set(0, 0.11, 0.075);
  body.add(chest);

  const cottonTail = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 8), creamMat);
  cottonTail.position.set(0, 0.11, -0.155);
  body.add(cottonTail);

  // Folded hind haunches & little paws
  for (const side of [-1, 1]) {
    const haunch = new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 8), coatMat);
    haunch.scale.set(0.68, 0.88, 1.18);
    haunch.position.set(side * 0.085, 0.078, -0.055);
    body.add(haunch);

    const foot = new THREE.Mesh(new THREE.CapsuleGeometry(0.02, 0.06, 4, 6), creamMat);
    foot.rotation.x = Math.PI / 2;
    foot.position.set(side * 0.075, 0.022, -0.005);
    body.add(foot);

    const forePaw = new THREE.Mesh(new THREE.CapsuleGeometry(0.018, 0.045, 4, 6), creamMat);
    forePaw.position.set(side * 0.045, 0.045, 0.095);
    body.add(forePaw);
  }

  // Expressive head + twitching long rabbit ears
  const head = new THREE.Group();
  head.position.set(0, 0.215, 0.105);
  body.add(head);

  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.078, 12, 10), coatMat);
  skull.scale.set(0.94, 0.92, 1.12);
  skull.castShadow = true;
  head.add(skull);

  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.015, 8, 6), noseMat);
  nose.position.set(0, -0.008, 0.086);
  head.add(nose);

  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 6), eyeMat);
    eye.position.set(side * 0.055, 0.014, 0.048);
    head.add(eye);
  }

  const makeRabbitEar = (side: number) => {
    const ep = new THREE.Group();
    ep.position.set(side * 0.032, 0.062, -0.012);
    ep.rotation.z = -side * 0.16;
    ep.rotation.x = -0.18;
    const outer = new THREE.Mesh(new THREE.CapsuleGeometry(0.022, 0.115, 6, 8), coatMat);
    outer.scale.set(0.9, 1.0, 0.45);
    outer.position.set(0, 0.068, 0);
    outer.castShadow = true;
    ep.add(outer);
    const inner = new THREE.Mesh(new THREE.CapsuleGeometry(0.012, 0.088, 4, 6), innerEarMat);
    inner.scale.set(0.9, 1.0, 0.35);
    inner.position.set(0, 0.065, 0.008);
    ep.add(inner);
    return ep;
  };
  const earL = makeRabbitEar(-1);
  const earR = makeRabbitEar(1);
  head.add(earL, earR);

  return { group, body, head, earL, earR };
}

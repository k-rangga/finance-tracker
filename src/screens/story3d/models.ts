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
  headGroup: THREE.Group;
  earL: THREE.Group;
  earR: THREE.Group;
  tailPivot: THREE.Group;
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
 * Features:
 * - Seamlessly vertex-blended agouti charcoal -> smoky silver-taupe -> warm cream fur coat
 *   paired with procedural directional hair-strand albedo, bump, roughness, and velvety sheen.
 * - Anatomically distinct 4-joint forelimbs (shoulder -> elbow -> wrist -> padded paw)
 *   and 4-joint hindlimbs (pelvis -> muscular thigh -> stifle -> angled crus -> hock -> paw).
 */
export function createMaxieHusky(textures: StoryTextureSet, isChristmas: boolean): MaxieRig {
  const root = new THREE.Group();
  root.name = 'MaxieHusky';

  // Husky agouti coat stops (warm natural palette)
  const cCharcoal = new THREE.Color('#282422');
  const cAgouti = new THREE.Color('#5f554c');
  const cSilver = new THREE.Color('#b8ab9a');
  const cCream = new THREE.Color('#f4ede0');
  const cWarmCream = new THREE.Color('#efe5d4');

  const blendHuskyCoat = (tRaw: number, out: THREE.Color) => {
    // t = 0: deep charcoal dorsal coat -> 0.42: smoky agouti -> 0.70: silver-oatmeal -> 1.0: plush cream
    const t = clamp01(tRaw);
    if (t < 0.42) {
      out.copy(cCharcoal).lerp(cAgouti, smoothstep01(t / 0.42));
    } else if (t < 0.72) {
      out.copy(cAgouti).lerp(cSilver, smoothstep01((t - 0.42) / 0.3));
    } else {
      out.copy(cSilver).lerp(cCream, smoothstep01((t - 0.72) / 0.28));
    }
  };

  // Unified velvety PBR fur material driven by smooth vertex colors + directional hair-strand maps
  const furMat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    vertexColors: true,
    map: textures.furColor,
    bumpMap: textures.furBump,
    bumpScale: 0.022,
    roughnessMap: textures.furRoughness,
    roughness: 0.88,
    metalness: 0.0,
    sheen: 0.74,
    sheenRoughness: 0.72,
    sheenColor: new THREE.Color('#f4e8d4'),
  });

  const matInnerEar = new THREE.MeshStandardMaterial({ color: '#d4a390', roughness: 0.68, metalness: 0.0 });
  const matNose = new THREE.MeshStandardMaterial({ color: '#171513', roughness: 0.14, metalness: 0.12 });
  const matPawPad = new THREE.MeshStandardMaterial({ color: '#2b2623', roughness: 0.65, metalness: 0.02 });
  const matEye = new THREE.MeshPhysicalMaterial({
    color: '#7ab2df',
    roughness: 0.12,
    metalness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
  });
  const matPupil = new THREE.MeshStandardMaterial({ color: '#11161c', roughness: 0.1, metalness: 0.1 });
  const matCatchlight = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  const matBandana = new THREE.MeshStandardMaterial({ color: '#b56040', roughness: 0.74, metalness: 0.04 });
  const matBrass = new THREE.MeshStandardMaterial({ color: '#dfb15e', roughness: 0.22, metalness: 0.88 });

  // Ground contact shadow
  root.add(createContactShadow(0.76, textures.contactShadow, 0.44));

  // Main body pivot (neutral standing y ≈ 0.563 so all 4 paw soles sit flush at y = 0)
  const bodyGroup = new THREE.Group();
  bodyGroup.position.set(0, 0.563, 0);
  root.add(bodyGroup);

  // 1. Sculpted anatomical Husky torso via LatheGeometry (deep chest -> trim athletic waist -> rounded haunches)
  const torsoProfile = [
    new THREE.Vector2(0.001, -0.44),
    new THREE.Vector2(0.11, -0.42),
    new THREE.Vector2(0.195, -0.35),
    new THREE.Vector2(0.225, -0.24),
    new THREE.Vector2(0.205, -0.06), // gentle athletic waist tuck
    new THREE.Vector2(0.238, 0.14),  // broad deep husky ribcage
    new THREE.Vector2(0.25, 0.28),   // full fluffy chest
    new THREE.Vector2(0.19, 0.39),
    new THREE.Vector2(0.085, 0.44),
    new THREE.Vector2(0.001, 0.455),
  ];
  const torsoGeo = new THREE.LatheGeometry(torsoProfile, 22);
  torsoGeo.rotateX(Math.PI / 2); // Lathe +Y -> +Z (chest front), -Y -> -Z (rump)
  // Shape cross-section organically: deeper chest vertically, subtle dorsal ridge, slightly tucked belly
  const tPos = torsoGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < tPos.count; i++) {
    let x = tPos.getX(i);
    let y = tPos.getY(i);
    const z = tPos.getZ(i);
    // Slightly narrower side-to-side than chest depth for real athletic canine silhouette
    x *= 0.88;
    // Tuck belly upward slightly near waist (z ≈ -0.08) and drop chest deeper in front (z ≈ +0.22)
    if (y < 0) {
      const waistTuck = Math.exp(-Math.pow((z + 0.08) / 0.2, 2)) * 0.048;
      const chestDrop = Math.exp(-Math.pow((z - 0.22) / 0.22, 2)) * 0.035;
      y = y * 0.94 + waistTuck - chestDrop;
    } else {
      // Gentle proud withers near shoulders (z ≈ +0.2)
      const withers = Math.exp(-Math.pow((z - 0.2) / 0.24, 2)) * 0.025;
      y = y * 0.96 + withers;
    }
    tPos.setXYZ(i, x, y, z);
  }
  torsoGeo.computeVertexNormals();
  paintVertexColors(torsoGeo, (x, y, z, out) => {
    const n = furFeatherNoise(x, y, z) * 0.085;
    // Front chest & belly are warm plush cream; back & upper flanks are softly feathered dark agouti charcoal
    const frontChestCream = smoothstep01((z - 0.24) / 0.22) * 0.85;
    const verticalCream = smoothstep01((-y + 0.055) / 0.24);
    const sideSilver = Math.exp(-Math.pow((y + 0.01) / 0.14, 2)) * smoothstep01((Math.abs(x) - 0.08) / 0.14) * 0.24;
    blendHuskyCoat(Math.max(verticalCream, frontChestCream) + sideSilver + n, out);
  });
  const torso = new THREE.Mesh(torsoGeo, furMat);
  torso.castShadow = true;
  torso.receiveShadow = true;
  bodyGroup.add(torso);

  // 2. Plush feathered husky chest ruff & neck transition (blended seamlessly with torso)
  const chestRuffGeo = new THREE.SphereGeometry(0.215, 18, 14);
  chestRuffGeo.scale(0.95, 0.96, 0.92);
  paintVertexColors(chestRuffGeo, (x, y, z, out) => {
    const n = furFeatherNoise(x, y, z) * 0.06;
    const ruffCream = 0.78 + smoothstep01((z + 0.05) / 0.2) * 0.22 - smoothstep01((y - 0.12) / 0.12) * 0.35;
    blendHuskyCoat(ruffCream + n, out);
  });
  const chestRuff = new THREE.Mesh(chestRuffGeo, furMat);
  chestRuff.position.set(0, -0.02, 0.29);
  chestRuff.castShadow = true;
  bodyGroup.add(chestRuff);

  // Blended muscular neck (charcoal nape feathering down into creamy throat)
  const neckGeo = new THREE.CylinderGeometry(0.145, 0.195, 0.28, 18, 6);
  paintVertexColors(neckGeo, (x, y, z, out) => {
    const n = furFeatherNoise(x, y, z) * 0.07;
    // Back of neck (-z) is dark charcoal mantle; front throat (+z) is warm cream ruff
    const throatT = smoothstep01((z + 0.04) / 0.18);
    blendHuskyCoat(throatT + n, out);
  });
  const neck = new THREE.Mesh(neckGeo, furMat);
  neck.position.set(0, 0.175, 0.34);
  neck.rotation.x = 0.38;
  neck.castShadow = true;
  bodyGroup.add(neck);

  // Terracotta Bandana Collar + Brass Tag
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.175, 0.038, 10, 22), matBandana);
  collar.position.set(0, 0.145, 0.345);
  collar.rotation.x = Math.PI / 2 + 0.38;
  collar.castShadow = true;
  bodyGroup.add(collar);

  const drapeShape = new THREE.Shape();
  drapeShape.moveTo(-0.11, 0);
  drapeShape.lineTo(0.11, 0);
  drapeShape.lineTo(0, -0.16);
  drapeShape.closePath();
  const drapeGeo = new THREE.ExtrudeGeometry(drapeShape, {
    depth: 0.024,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.01,
    bevelSegments: 2,
  });
  const drape = new THREE.Mesh(drapeGeo, matBandana);
  drape.position.set(0, 0.08, 0.465);
  drape.rotation.x = -0.22;
  bodyGroup.add(drape);

  const tag = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.014, 14), matBrass);
  tag.rotation.x = Math.PI / 2;
  tag.position.set(0, -0.02, 0.515);
  bodyGroup.add(tag);

  // 3. Articulated Head Group with naturally feathered Siberian Husky mask
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.345, 0.44);
  bodyGroup.add(headGroup);

  const craniumGeo = new THREE.SphereGeometry(0.228, 22, 18);
  craniumGeo.scale(1.0, 0.93, 1.05);
  paintVertexColors(craniumGeo, (x, y, z, out) => {
    const n = furFeatherNoise(x, y, z) * 0.07;
    // Classic Siberian Husky cap: charcoal crown & ears, soft widow's peak on forehead, warm cream cheeks & eye mask
    const inFront = smoothstep01((z - 0.03) / 0.16);
    const lowerCheek = smoothstep01((-y + 0.025) / 0.14);
    const eyeMask =
      inFront *
      (Math.exp(-Math.pow((Math.abs(x) - 0.088) / 0.068, 2)) * Math.exp(-Math.pow((y - 0.01) / 0.075, 2)) * 0.85);
    const foreheadBlaze =
      inFront *
      Math.exp(-Math.pow(x / 0.032, 2)) *
      smoothstep01((0.145 - y) / 0.09) *
      smoothstep01((y + 0.05) / 0.08) *
      0.92;
    const cheekBlend = Math.max(lowerCheek * (0.45 + 0.55 * inFront), eyeMask, foreheadBlaze);
    blendHuskyCoat(cheekBlend + n, out);
  });
  const cranium = new THREE.Mesh(craniumGeo, furMat);
  cranium.castShadow = true;
  headGroup.add(cranium);

  // Soft fluffy cheek ruffs framing the face (tucked smoothly into skull/muzzle contour)
  for (const side of [-1, 1]) {
    const cheekGeo = new THREE.SphereGeometry(0.102, 14, 12);
    cheekGeo.scale(0.82, 0.78, 0.94);
    paintVertexColors(cheekGeo, (x, y, z, out) => {
      const n = furFeatherNoise(x, y, z) * 0.05;
      const backTone = smoothstep01((-z + 0.02) / 0.12) * 0.28;
      blendHuskyCoat(0.95 - backTone + n, out);
    });
    const cheek = new THREE.Mesh(cheekGeo, furMat);
    cheek.position.set(side * 0.114, -0.056, 0.042);
    headGroup.add(cheek);
  }

  // Sculpted tapered cream muzzle (soft light-silver bridge fading into warm cream cheeks/chin)
  const muzzleGeo = new THREE.CapsuleGeometry(0.08, 0.135, 10, 14);
  muzzleGeo.rotateX(Math.PI / 2);
  muzzleGeo.scale(1.04, 0.86, 1.0);
  paintVertexColors(muzzleGeo, (x, y, z, out) => {
    const n = furFeatherNoise(x, y, z) * 0.04;
    const bridgeShade = smoothstep01((y - 0.03) / 0.05) * smoothstep01((-z + 0.04) / 0.12) * 0.18;
    out.copy(cCream).lerp(cSilver, clamp01(bridgeShade + n));
  });
  const muzzle = new THREE.Mesh(muzzleGeo, furMat);
  muzzle.position.set(0, -0.056, 0.21);
  muzzle.castShadow = true;
  headGroup.add(muzzle);

  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.041, 12, 10), matNose);
  nose.position.set(0, -0.032, 0.308);
  nose.scale.set(1.24, 0.86, 0.9);
  headGroup.add(nose);

  // Signature icy-blue Siberian Husky eyes with pupils, catchlights & soft cream brow pips
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 10), matEye);
    eye.position.set(side * 0.086, 0.026, 0.19);
    headGroup.add(eye);

    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.017, 10, 8), matPupil);
    pupil.position.set(side * 0.088, 0.027, 0.219);
    headGroup.add(pupil);

    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 6, 6), matCatchlight);
    glint.position.set(side * 0.088 + 0.008, 0.035, 0.228);
    headGroup.add(glint);

    const browGeo = new THREE.SphereGeometry(0.022, 8, 8);
    paintVertexColors(browGeo, (_x, _y, _z, out) => out.copy(cWarmCream));
    const brow = new THREE.Mesh(browGeo, furMat);
    brow.position.set(side * 0.08, 0.09, 0.186);
    brow.scale.set(1.25, 0.68, 0.6);
    headGroup.add(brow);
  }

  // Pointed Articulated Husky Ears (feathered charcoal outer cone + warm cream base tuft + soft inner ear)
  const makeEar = (side: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.122, 0.165, -0.01);
    pivot.rotation.z = -side * 0.19;
    pivot.rotation.x = 0.08;

    const outerGeo = new THREE.ConeGeometry(0.072, 0.215, 12, 4);
    outerGeo.translate(0, 0.095, 0);
    outerGeo.scale(1.0, 1.0, 0.62);
    paintVertexColors(outerGeo, (x, y, z, out) => {
      const n = furFeatherNoise(x, y, z) * 0.06;
      const baseFeather = smoothstep01((0.06 - y) / 0.08) * smoothstep01((z + 0.01) / 0.05) * 0.52;
      blendHuskyCoat(baseFeather + n, out);
    });
    const outer = new THREE.Mesh(outerGeo, furMat);
    outer.castShadow = true;
    pivot.add(outer);

    const inner = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.13, 8), matInnerEar);
    inner.position.set(0, 0.084, 0.024);
    inner.scale.set(1.0, 1.0, 0.42);
    pivot.add(inner);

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
    hatGroup.position.set(0, 0.2, -0.02);
    hatGroup.rotation.z = -0.14;
    hatGroup.rotation.x = -0.08;

    const brim = new THREE.Mesh(new THREE.TorusGeometry(0.135, 0.034, 10, 20), matTrim);
    brim.rotation.x = Math.PI / 2;
    hatGroup.add(brim);

    const hatCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.02, 0),
      new THREE.Vector3(0.03, 0.16, -0.02),
      new THREE.Vector3(0.11, 0.22, -0.05),
      new THREE.Vector3(0.19, 0.17, -0.06),
    ]);
    const hatCone = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.26, 14), matRed);
    hatCone.position.set(0.04, 0.12, -0.02);
    hatCone.rotation.z = -0.32;
    hatCone.castShadow = true;
    hatGroup.add(hatCone);

    const tip = new THREE.Mesh(new THREE.TubeGeometry(hatCurve, 12, 0.036, 8, false), matRed);
    hatGroup.add(tip);

    const pom = new THREE.Mesh(new THREE.SphereGeometry(0.044, 12, 10), matTrim);
    pom.position.set(0.195, 0.165, -0.06);
    hatGroup.add(pom);

    headGroup.add(hatGroup);
  }

  // Helper: sculpted padded husky paw with 3 soft rounded toe cushions + dark pad resting flush at y = -pawSole
  const buildSculptedPaw = (pawSole: number): THREE.Group => {
    const paw = new THREE.Group();
    const baseGeo = new THREE.SphereGeometry(0.048, 10, 8);
    baseGeo.scale(1.04, 0.62, 1.24);
    paintVertexColors(baseGeo, (_x, y, _z, out) => {
      out.copy(cCream).lerp(cWarmCream, clamp01(-y * 8));
    });
    const base = new THREE.Mesh(baseGeo, furMat);
    base.position.set(0, -pawSole + 0.025, 0.022);
    base.castShadow = true;
    paw.add(base);

    // 3 soft rounded front toe cushions
    const toeOffsets: [number, number][] = [
      [-0.023, 0.058],
      [0, 0.067],
      [0.023, 0.058],
    ];
    for (const [tx, tz] of toeOffsets) {
      const toeGeo = new THREE.SphereGeometry(0.021, 8, 6);
      toeGeo.scale(0.96, 0.72, 1.15);
      paintVertexColors(toeGeo, (_x, _y, _z, out) => out.copy(cCream));
      const toe = new THREE.Mesh(toeGeo, furMat);
      toe.position.set(tx, -pawSole + 0.015, tz);
      paw.add(toe);
    }

    // Subtle dark rubbery paw pad underneath
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.037, 0.039, 0.008, 10), matPawPad);
    pad.position.set(0, -pawSole + 0.004, 0.024);
    paw.add(pad);
    return paw;
  };

  // 4. Anatomical 4-Joint Forelimbs (shoulder -> muscular upper arm -> elbow -> forearm -> wrist -> pastern -> paw)
  const makeFrontLeg = (x: number, z: number): LegRig => {
    const { L1, L2, L3, pawSole, hipY } = FRONT_LEG;
    const hip = new THREE.Group();
    hip.position.set(x, hipY, z);
    hip.rotation.order = 'YXZ';

    // Rounded muscular shoulder blend cap
    const shoulderGeo = new THREE.SphereGeometry(0.088, 14, 12);
    shoulderGeo.scale(0.82, 1.05, 1.08);
    paintVertexColors(shoulderGeo, (vx, vy, vz, out) => {
      const n = furFeatherNoise(vx, vy, vz) * 0.07;
      // Upper outer shoulder blends from smoky agouti into cream lower chest
      const t = smoothstep01((-vy + 0.04) / 0.14) + smoothstep01((vz + 0.03) / 0.12) * 0.3;
      blendHuskyCoat(t + n, out);
    });
    const shoulder = new THREE.Mesh(shoulderGeo, furMat);
    shoulder.position.set(0, -0.015, 0);
    shoulder.castShadow = true;
    hip.add(shoulder);

    // Tapered upper arm (humerus) — smoothly blends smoky silver-taupe at shoulder -> cream at elbow
    const upperGeo = new THREE.CylinderGeometry(0.072, 0.053, L1, 12, 6);
    upperGeo.translate(0, -L1 * 0.5, 0);
    paintVertexColors(upperGeo, (vx, vy, vz, out) => {
      const n = furFeatherNoise(vx, vy, vz) * 0.06;
      const down = smoothstep01((-vy) / L1);
      blendHuskyCoat(0.42 + down * 0.56 + smoothstep01(vz / 0.06) * 0.16 + n, out);
    });
    const upper = new THREE.Mesh(upperGeo, furMat);
    upper.castShadow = true;
    hip.add(upper);

    const knee = new THREE.Group();
    knee.position.set(0, -L1, 0);
    hip.add(knee);

    const elbowCapGeo = new THREE.SphereGeometry(0.052, 10, 8);
    paintVertexColors(elbowCapGeo, (_x, _y, _z, out) => out.copy(cWarmCream));
    knee.add(new THREE.Mesh(elbowCapGeo, furMat));

    // Sleek tapered forearm (radius/ulna) with soft cream fur & subtle feathering at back
    const lowerGeo = new THREE.CylinderGeometry(0.052, 0.041, L2, 12, 4);
    lowerGeo.translate(0, -L2 * 0.5, 0);
    paintVertexColors(lowerGeo, (vx, vy, vz, out) => {
      const n = furFeatherNoise(vx, vy, vz) * 0.04;
      const topShade = smoothstep01((vy + 0.06) / 0.08) * 0.14;
      out.copy(cCream).lerp(cSilver, clamp01(topShade + n));
    });
    const lower = new THREE.Mesh(lowerGeo, furMat);
    lower.castShadow = true;
    knee.add(lower);

    const ankle = new THREE.Group();
    ankle.position.set(0, -L2, 0);
    knee.add(ankle);

    const wristCapGeo = new THREE.SphereGeometry(0.04, 8, 8);
    paintVertexColors(wristCapGeo, (_x, _y, _z, out) => out.copy(cCream));
    ankle.add(new THREE.Mesh(wristCapGeo, furMat));

    const pasternGeo = new THREE.CylinderGeometry(0.039, 0.034, L3, 10, 2);
    pasternGeo.translate(0, -L3 * 0.5, 0);
    paintVertexColors(pasternGeo, (_x, _y, _z, out) => out.copy(cCream));
    const pastern = new THREE.Mesh(pasternGeo, furMat);
    pastern.castShadow = true;
    ankle.add(pastern);

    const paw = buildSculptedPaw(pawSole);
    paw.position.set(0, -L3, 0);
    ankle.add(paw);

    return { hip, knee, ankle, paw };
  };

  // 5. Anatomical 4-Joint Hindlimbs (pelvis -> muscular thigh -> stifle -> angled crus -> hock -> metatarsus -> paw)
  const makeHindLeg = (x: number, z: number): LegRig => {
    const { L1, L2, L3, pawSole, hipY } = HIND_LEG;
    const hip = new THREE.Group();
    hip.position.set(x, hipY, z);
    hip.rotation.order = 'YXZ';

    // Broad muscular husky haunch/thigh (blends seamlessly from dark agouti rump -> warm taupe -> cream at stifle)
    const haunchCapGeo = new THREE.SphereGeometry(0.11, 14, 12);
    haunchCapGeo.scale(0.84, 1.06, 1.18);
    paintVertexColors(haunchCapGeo, (vx, vy, vz, out) => {
      const n = furFeatherNoise(vx, vy, vz) * 0.08;
      const down = smoothstep01((-vy + 0.03) / 0.16);
      blendHuskyCoat(0.15 + down * 0.55 + n, out);
    });
    const haunchCap = new THREE.Mesh(haunchCapGeo, furMat);
    haunchCap.position.set(0, -0.02, -0.015);
    haunchCap.castShadow = true;
    hip.add(haunchCap);

    const thighGeo = new THREE.CylinderGeometry(0.088, 0.056, L1, 12, 6);
    thighGeo.scale(0.82, 1.0, 1.18);
    thighGeo.translate(0, -L1 * 0.5, 0);
    paintVertexColors(thighGeo, (vx, vy, vz, out) => {
      const n = furFeatherNoise(vx, vy, vz) * 0.07;
      const down = smoothstep01((-vy) / L1);
      // Smoothly feather charcoal-agouti thigh down to warm silver-cream at the stifle
      blendHuskyCoat(0.24 + down * 0.66 + smoothstep01(vz / 0.07) * 0.12 + n, out);
    });
    const thigh = new THREE.Mesh(thighGeo, furMat);
    thigh.castShadow = true;
    hip.add(thigh);

    // Stifle joint (true canine knee)
    const knee = new THREE.Group();
    knee.position.set(0, -L1, 0);
    hip.add(knee);

    const stifleGeo = new THREE.SphereGeometry(0.058, 10, 8);
    paintVertexColors(stifleGeo, (_x, vy, _z, out) => {
      blendHuskyCoat(0.76 + clamp01(-vy * 4) * 0.2, out);
    });
    knee.add(new THREE.Mesh(stifleGeo, furMat));

    // Tapered crus / gaskin angling down to the hock (silver-oatmeal fading cleanly into cream)
    const crusGeo = new THREE.CylinderGeometry(0.057, 0.042, L2, 12, 5);
    crusGeo.translate(0, -L2 * 0.5, 0);
    paintVertexColors(crusGeo, (vx, vy, vz, out) => {
      const n = furFeatherNoise(vx, vy, vz) * 0.05;
      const down = smoothstep01((-vy) / L2);
      blendHuskyCoat(0.74 + down * 0.26 + n, out);
    });
    const crus = new THREE.Mesh(crusGeo, furMat);
    crus.castShadow = true;
    knee.add(crus);

    // Hock joint (signature backward-pointing canine ankle)
    const ankle = new THREE.Group();
    ankle.position.set(0, -L2, 0);
    knee.add(ankle);

    const hockCapGeo = new THREE.SphereGeometry(0.042, 8, 8);
    hockCapGeo.scale(0.92, 1.0, 1.15);
    paintVertexColors(hockCapGeo, (_x, _y, _z, out) => out.copy(cCream));
    ankle.add(new THREE.Mesh(hockCapGeo, furMat));

    // Sleek vertical metatarsus down to rear paw
    const metaGeo = new THREE.CylinderGeometry(0.04, 0.034, L3, 10, 3);
    metaGeo.translate(0, -L3 * 0.5, 0);
    paintVertexColors(metaGeo, (_x, _y, _z, out) => out.copy(cCream));
    const meta = new THREE.Mesh(metaGeo, furMat);
    meta.castShadow = true;
    ankle.add(meta);

    const paw = buildSculptedPaw(pawSole);
    paw.position.set(0, -L3, 0);
    ankle.add(paw);

    return { hip, knee, ankle, paw };
  };

  const legFL = makeFrontLeg(-0.132, 0.245);
  const legFR = makeFrontLeg(0.132, 0.245);
  const legBL = makeHindLeg(-0.138, -0.245);
  const legBR = makeHindLeg(0.138, -0.245);
  bodyGroup.add(legFL.hip, legFR.hip, legBL.hip, legBR.hip);

  // 6. Plumed Curved Siberian Husky Tail (blended charcoal outer plume -> silver sides -> fluffy cream tip/underside)
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.095, -0.39);
  bodyGroup.add(tailPivot);

  const tailCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0.16, -0.19),
    new THREE.Vector3(0, 0.35, -0.14),
    new THREE.Vector3(0, 0.4, 0.02),
  ]);
  const tailGeo = new THREE.TubeGeometry(tailCurve, 20, 0.072, 10, false);
  paintVertexColors(tailGeo, (x, y, z, out) => {
    const n = furFeatherNoise(x, y, z) * 0.07;
    // Outer curve (-z, lower/back) is rich charcoal; inner curve (+z, tip) blends into silver & fluffy cream
    const tipCream = smoothstep01((y - 0.3) / 0.13) * smoothstep01((z + 0.1) / 0.14);
    const undersideCream = smoothstep01((z + 0.14) / 0.18) * 0.72;
    blendHuskyCoat(Math.max(tipCream, undersideCream) + n, out);
  });
  const tailBase = new THREE.Mesh(tailGeo, furMat);
  tailBase.castShadow = true;
  tailPivot.add(tailBase);

  const tailTipGeo = new THREE.SphereGeometry(0.076, 12, 10);
  tailTipGeo.scale(0.95, 0.95, 1.25);
  paintVertexColors(tailTipGeo, (x, y, z, out) => {
    const n = furFeatherNoise(x, y, z) * 0.05;
    blendHuskyCoat(0.84 + smoothstep01(z / 0.07) * 0.16 + n, out);
  });
  const tailTip = new THREE.Mesh(tailTipGeo, furMat);
  tailTip.position.set(0, 0.4, 0.025);
  tailPivot.add(tailTip);

  // Invisible simplified raycast proxy on layer 1 for effortless click-to-pet interaction
  const hitProxy = new THREE.Mesh(
    new THREE.SphereGeometry(0.7, 10, 8),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hitProxy.position.set(0, 0.62, 0.1);
  hitProxy.layers.set(1);
  hitProxy.name = 'MaxieHitProxy';
  root.add(hitProxy);

  return { root, bodyGroup, headGroup, earL, earR, tailPivot, legFL, legFR, legBL, legBR, hitProxy };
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

  // Ring of 8 faceted river stones
  const stoneGeo = new THREE.DodecahedronGeometry(0.15, 0);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const stone = new THREE.Mesh(stoneGeo, stoneMat);
    stone.position.set(Math.cos(a) * 0.54, 0.08, Math.sin(a) * 0.54);
    stone.scale.set(1.15, 0.68, 0.95);
    stone.rotation.set(i * 0.7, a, i * 0.4);
    stone.castShadow = true;
    stone.receiveShadow = true;
    group.add(stone);
  }

  // Glowing ember bed
  const embers = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.44, 0.08, 12), emberMat);
  embers.position.y = 0.04;
  group.add(embers);

  // 4 crossed firewood logs
  const logGeo = new THREE.CylinderGeometry(0.055, 0.068, 0.78, 8);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.35;
    const log = new THREE.Mesh(logGeo, logMat);
    log.position.set(Math.cos(a) * 0.14, 0.16, Math.sin(a) * 0.14);
    log.rotation.z = 1.05;
    log.rotation.y = a;
    log.castShadow = true;
    group.add(log);
  }

  // 3 sculpted layered flame tongues (outer terracotta, mid amber, core warm gold)
  const flameSpecs = [
    { color: '#e65b28', scale: [0.22, 0.56, 0.22], pos: [0, 0.34, 0] },
    { color: '#f59c38', scale: [0.16, 0.44, 0.16], pos: [0.06, 0.3, -0.04] },
    { color: '#ffe08a', scale: [0.11, 0.32, 0.11], pos: [-0.05, 0.26, 0.05] },
  ];
  const flames: THREE.Mesh[] = [];
  for (const fs of flameSpecs) {
    const fGeo = new THREE.ConeGeometry(1, 1.5, 7);
    fGeo.translate(0, 0.45, 0);
    const fMat = new THREE.MeshBasicMaterial({
      color: fs.color,
      transparent: true,
      opacity: 0.92,
    });
    const flame = new THREE.Mesh(fGeo, fMat);
    flame.position.set(fs.pos[0], fs.pos[1] - 0.14, fs.pos[2]);
    flame.scale.set(fs.scale[0], fs.scale[1], fs.scale[2]);
    group.add(flame);
    flames.push(flame);
  }

  return { group, flames, emberMat };
}

/**
 * Hand-crafted lakeside wooden pier + brass lantern post extending into Mirror Lake.
 */
export function createWoodenPier(textures: StoryTextureSet): {
  group: THREE.Group;
  lanternGlowMat: THREE.MeshStandardMaterial;
  lanternPivot: THREE.Group;
} {
  const group = new THREE.Group();

  const woodMat = new THREE.MeshStandardMaterial({
    map: textures.woodColor,
    roughnessMap: textures.woodRoughness,
    color: '#a88361',
    roughness: 0.84,
    metalness: 0.02,
  });
  const darkWoodMat = new THREE.MeshStandardMaterial({
    map: textures.woodColor,
    color: '#6b4f3a',
    roughness: 0.9,
    metalness: 0.02,
  });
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

  // Two longitudinal stringer beams
  for (const sx of [-0.62, 0.62]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 4.1), darkWoodMat);
    beam.position.set(sx, 0.16, 1.85);
    beam.castShadow = true;
    beam.receiveShadow = true;
    group.add(beam);
  }

  // 13 individual bevelled wooden deck planks with subtle organic tilt/variation
  const plankGeo = new THREE.BoxGeometry(1.66, 0.075, 0.26);
  for (let i = 0; i < 13; i++) {
    const plank = new THREE.Mesh(plankGeo, woodMat);
    plank.position.set(0, 0.24 + (i % 2) * 0.005, 0.05 + i * 0.31);
    plank.rotation.y = ((i % 3) - 1) * 0.012;
    plank.castShadow = true;
    plank.receiveShadow = true;
    group.add(plank);
  }

  // 6 vertical pilings extending down into the lake bed
  const pilingGeo = new THREE.CylinderGeometry(0.085, 0.1, 1.55, 10);
  for (const px of [-0.74, 0.74]) {
    for (const pz of [0.35, 2.0, 3.68]) {
      const piling = new THREE.Mesh(pilingGeo, darkWoodMat);
      piling.position.set(px, -0.35, pz);
      piling.castShadow = true;
      piling.receiveShadow = true;
      group.add(piling);
    }
  }

  // Brass cafe lantern post on the end piling (Signature spot symbol)
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 1.25, 10), darkWoodMat);
  post.position.set(0.74, 0.82, 3.68);
  post.castShadow = true;
  group.add(post);

  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.05), brassMat);
  arm.position.set(0.56, 1.38, 3.68);
  group.add(arm);

  const lanternPivot = new THREE.Group();
  lanternPivot.position.set(0.38, 1.36, 3.68);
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

  const log = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.21, 1.25, 10), barkMat);
  log.rotation.z = Math.PI / 2;
  log.position.y = 0.2;
  log.castShadow = true;
  log.receiveShadow = true;
  group.add(log);

  // Warm cut wood end caps
  for (const sx of [-0.625, 0.625]) {
    const endCap = new THREE.Mesh(new THREE.CircleGeometry(0.185, 10), cutMat);
    endCap.position.set(sx, 0.2, 0);
    endCap.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
    group.add(endCap);
  }

  // Ceramic camp mug sitting warmly on the log
  const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.062, 0.13, 10), mugMat);
  mug.position.set(0.32, 0.44, 0);
  mug.castShadow = true;
  group.add(mug);

  const tea = new THREE.Mesh(new THREE.CircleGeometry(0.058, 10), teaMat);
  tea.rotation.x = -Math.PI / 2;
  tea.position.set(0.32, 0.506, 0);
  group.add(tea);

  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.011, 6, 12, Math.PI), mugMat);
  handle.position.set(0.385, 0.44, 0);
  handle.rotation.z = -Math.PI / 2;
  group.add(handle);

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

import * as THREE from 'three';
import { createContactShadow } from './models';
import type { StoryTextureSet } from './textures';

export interface ValleyFoxRig {
  group: THREE.Group;
  body: THREE.Group;
  head: THREE.Group;
  earL: THREE.Group;
  earR: THREE.Group;
  tailPivot: THREE.Group;
  legFL: THREE.Group;
  legFR: THREE.Group;
  legBL: THREE.Group;
  legBR: THREE.Group;
  hitProxy: THREE.Mesh;
}

export interface CampCatRig {
  group: THREE.Group;
  body: THREE.Group;
  head: THREE.Group;
  eyelidL: THREE.Mesh;
  eyelidR: THREE.Mesh;
  tailPivot: THREE.Group;
  hitProxy: THREE.Mesh;
}

export interface AlpineDeerRig {
  group: THREE.Group;
  body: THREE.Group;
  neckPivot: THREE.Group;
  head: THREE.Group;
  earL: THREE.Group;
  earR: THREE.Group;
  tail: THREE.Mesh;
  hitProxy: THREE.Mesh;
}

export interface DucklingRig {
  group: THREE.Group;
  head: THREE.Group;
  tail: THREE.Mesh;
}

export interface CampSquirrelRig {
  group: THREE.Group;
  head: THREE.Group;
  tailPivot: THREE.Group;
}

export interface CampMugsRig {
  group: THREE.Group;
  steamPuffs: THREE.Mesh[];
  steamMats: THREE.MeshBasicMaterial[];
}

export interface CampFairyLightsRig {
  group: THREE.Group;
  bulbMats: THREE.MeshStandardMaterial[];
  bulbMeshes: THREE.Mesh[];
  glowLight: THREE.PointLight | null;
}

export interface DistantCabinRig {
  group: THREE.Group;
  windowMat: THREE.MeshStandardMaterial;
  smokePuffs: THREE.Mesh[];
  smokeMats: THREE.MeshBasicMaterial[];
}

/** Soft radial glow disc texture for circular twinkling stars and warm dust puffs. */
export function createSoftCircleTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.35, 'rgba(255, 255, 255, 0.78)');
  grad.addColorStop(0.7, 'rgba(255, 255, 255, 0.22)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Soft atmospheric sun/moon corona glow with subtle radial light rays. */
export function createSunCoronaTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const half = size / 2;

  const halo = ctx.createRadialGradient(half, half, 4, half, half, half);
  halo.addColorStop(0, 'rgba(255, 248, 224, 0.92)');
  halo.addColorStop(0.24, 'rgba(255, 234, 185, 0.45)');
  halo.addColorStop(0.58, 'rgba(255, 210, 145, 0.12)');
  halo.addColorStop(1, 'rgba(255, 200, 120, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, size, size);

  ctx.save();
  ctx.translate(half, half);
  for (let i = 0; i < 8; i++) {
    ctx.rotate(Math.PI / 4);
    const ray = ctx.createLinearGradient(0, 0, half, 0);
    ray.addColorStop(0, 'rgba(255, 244, 212, 0.28)');
    ray.addColorStop(0.65, 'rgba(255, 232, 182, 0.06)');
    ray.addColorStop(1, 'rgba(255, 220, 160, 0)');
    ctx.fillStyle = ray;
    ctx.beginPath();
    ctx.moveTo(0, -3.5);
    ctx.lineTo(half, -0.5);
    ctx.lineTo(half, 0.5);
    ctx.lineTo(0, 3.5);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Friendly 4-legged russet-orange alpine valley fox with cream cheeks/chest, dark stockings, and bushy white-tipped tail. */
export function createValleyFox(textures: StoryTextureSet): ValleyFoxRig {
  const group = new THREE.Group();
  group.name = 'ValleyFox';
  group.add(createContactShadow(0.52, textures.contactShadow, 0.36));

  const foxFurMat = new THREE.MeshStandardMaterial({ color: '#ca6834', roughness: 0.84, metalness: 0.0 });
  const creamMat = new THREE.MeshStandardMaterial({ color: '#f3eadb', roughness: 0.86, metalness: 0.0 });
  const darkMat = new THREE.MeshStandardMaterial({ color: '#2b2420', roughness: 0.78, metalness: 0.02 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: '#1b1512', roughness: 0.14, metalness: 0.08 });
  const glintMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });

  // Standing body pivot (paws rest flush at y = 0 when body.position.y === 0.28)
  const body = new THREE.Group();
  body.position.set(0, 0.28, 0);
  group.add(body);

  // Agile slender horizontal fox torso
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.115, 0.32, 8, 14), foxFurMat);
  torso.rotation.x = Math.PI / 2;
  torso.scale.set(0.84, 1.0, 0.94);
  torso.castShadow = true;
  torso.receiveShadow = true;
  body.add(torso);

  const chestBib = new THREE.Mesh(new THREE.SphereGeometry(0.105, 12, 10), creamMat);
  chestBib.scale.set(0.84, 1.05, 0.88);
  chestBib.position.set(0, -0.01, 0.185);
  body.add(chestBib);

  const makeFoxLeg = (lx: number, lz: number, isFront: boolean): THREE.Group => {
    const hip = new THREE.Group();
    hip.position.set(lx, -0.02, lz);

    if (!isFront) {
      const thigh = new THREE.Mesh(new THREE.SphereGeometry(0.062, 10, 8), foxFurMat);
      thigh.scale.set(0.78, 1.18, 1.05);
      thigh.position.set(0, -0.04, -0.01);
      thigh.castShadow = true;
      hip.add(thigh);
    }

    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.024, 0.12, 8), foxFurMat);
    upper.position.set(0, -0.07, 0);
    upper.castShadow = true;
    hip.add(upper);

    const stocking = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.019, 0.13, 8), darkMat);
    stocking.position.set(0, -0.185, 0);
    stocking.castShadow = true;
    hip.add(stocking);

    const paw = new THREE.Mesh(new THREE.SphereGeometry(0.027, 8, 6), darkMat);
    paw.scale.set(0.9, 0.58, 1.28);
    paw.position.set(0, -0.244, 0.014);
    hip.add(paw);

    return hip;
  };

  const legFL = makeFoxLeg(-0.068, 0.165, true);
  const legFR = makeFoxLeg(0.068, 0.165, true);
  const legBL = makeFoxLeg(-0.072, -0.165, false);
  const legBR = makeFoxLeg(0.072, -0.165, false);
  body.add(legFL, legFR, legBL, legBR);

  // Articulated neck-to-head + pointed fox muzzle + cheek ruffs + ears
  const head = new THREE.Group();
  head.position.set(0, 0.145, 0.255);
  body.add(head);

  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.108, 16, 14), foxFurMat);
  cranium.scale.set(1.04, 0.9, 1.05);
  cranium.castShadow = true;
  head.add(cranium);

  for (const side of [-1, 1]) {
    const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.062, 10, 8), creamMat);
    cheek.scale.set(1.04, 0.72, 0.82);
    cheek.position.set(side * 0.062, -0.025, 0.03);
    head.add(cheek);

    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.016, 10, 8), eyeMat);
    eye.position.set(side * 0.045, 0.016, 0.088);
    head.add(eye);

    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.0048, 6, 6), glintMat);
    glint.position.set(side * 0.048, 0.022, 0.1);
    head.add(glint);
  }

  const muzzle = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.14, 12), creamMat);
  muzzle.rotation.x = Math.PI / 2;
  muzzle.position.set(0, -0.024, 0.12);
  head.add(muzzle);

  const muzzleTop = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.125, 10), foxFurMat);
  muzzleTop.rotation.x = Math.PI / 2;
  muzzleTop.position.set(0, -0.011, 0.115);
  head.add(muzzleTop);

  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 8), darkMat);
  nose.position.set(0, -0.02, 0.188);
  head.add(nose);

  const makeEar = (side: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.058, 0.076, -0.01);
    pivot.rotation.z = -side * 0.18;
    const outer = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.122, 10), foxFurMat);
    outer.position.y = 0.056;
    outer.scale.set(1, 1, 0.55);
    pivot.add(outer);

    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.023, 0.05, 8), darkMat);
    tip.position.y = 0.098;
    tip.scale.set(1, 1, 0.55);
    pivot.add(tip);

    const inner = new THREE.Mesh(new THREE.ConeGeometry(0.024, 0.075, 8), creamMat);
    inner.position.set(0, 0.045, 0.01);
    inner.scale.set(1, 1, 0.35);
    pivot.add(inner);
    return pivot;
  };
  const earL = makeEar(-1);
  const earR = makeEar(1);
  head.add(earL, earR);

  // Plush bushy horizontal-streaming fox tail with crisp white tip
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.01, -0.24);
  body.add(tailPivot);

  const tailBody = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.24, 6, 12), foxFurMat);
  tailBody.rotation.x = Math.PI / 2 - 0.16;
  tailBody.position.set(0, 0.015, -0.16);
  tailBody.castShadow = true;
  tailPivot.add(tailBody);

  const tailTip = new THREE.Mesh(new THREE.SphereGeometry(0.068, 12, 10), creamMat);
  tailTip.scale.set(0.95, 0.95, 1.32);
  tailTip.position.set(0, 0.04, -0.32);
  tailPivot.add(tailTip);

  const hitProxy = new THREE.Mesh(
    new THREE.SphereGeometry(0.55, 10, 8),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hitProxy.position.set(0, 0.32, 0.02);
  hitProxy.layers.set(1);
  hitProxy.name = 'FoxHitProxy';
  group.add(hitProxy);

  return { group, body, head, earL, earR, tailPivot, legFL, legFR, legBL, legBR, hitProxy };
}

/** Cozy mossy earth burrow & weathered stone arch serving as the Valley Fox's permanent home den. */
export function createFoxDen(textures: StoryTextureSet): THREE.Group {
  const group = new THREE.Group();
  group.name = 'FoxDen';
  group.add(createContactShadow(0.84, textures.contactShadow, 0.38));

  const moundMat = new THREE.MeshStandardMaterial({ color: '#586944', roughness: 0.94, metalness: 0.0 });
  const earthMat = new THREE.MeshStandardMaterial({ color: '#4d3a2c', roughness: 0.96, metalness: 0.0 });
  const stoneMat = new THREE.MeshStandardMaterial({ color: '#6e6a62', roughness: 0.9, metalness: 0.04 });
  const mossMat = new THREE.MeshStandardMaterial({ color: '#688248', roughness: 0.9, metalness: 0.0 });
  const cavityMat = new THREE.MeshStandardMaterial({ color: '#1b1512', roughness: 0.98, metalness: 0.0 });
  const rootMat = new THREE.MeshStandardMaterial({
    map: textures.woodColor,
    color: '#5f4531',
    roughness: 0.9,
  });

  // Natural grassy/earthen knoll dome
  const mound = new THREE.Mesh(
    new THREE.SphereGeometry(0.76, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.54),
    moundMat,
  );
  mound.scale.set(1.06, 0.72, 0.98);
  mound.position.set(0, -0.02, -0.08);
  mound.castShadow = true;
  mound.receiveShadow = true;
  group.add(mound);

  // Recessed burrow entrance frame + dark shadow interior facing +Z
  const archStone = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.09, 8, 12, Math.PI), stoneMat);
  archStone.position.set(0, 0.06, 0.44);
  archStone.castShadow = true;
  group.add(archStone);

  const cavity = new THREE.Mesh(new THREE.CircleGeometry(0.21, 14, 0, Math.PI), cavityMat);
  cavity.position.set(0, 0.02, 0.45);
  group.add(cavity);

  const doormat = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 0.04, 12), earthMat);
  doormat.scale.set(1.15, 1.0, 0.78);
  doormat.position.set(0, 0.015, 0.48);
  doormat.receiveShadow = true;
  group.add(doormat);

  // Framing granite rocks & mossy tufts
  const rockSpecs: [number, number, number, number][] = [
    [-0.44, 0.14, 0.32, 0.18],
    [0.46, 0.12, 0.28, 0.16],
    [-0.28, 0.34, 0.26, 0.14],
    [0.32, 0.36, 0.22, 0.13],
  ];
  for (let i = 0; i < rockSpecs.length; i++) {
    const [rx, ry, rz, rSize] = rockSpecs[i];
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(rSize, 0), stoneMat);
    rock.position.set(rx, ry, rz);
    rock.scale.set(1.2, 0.85, 1.0);
    rock.rotation.set(i * 0.4, i * 0.9, i * 0.2);
    rock.castShadow = true;
    group.add(rock);
  }

  for (const side of [-1, 1]) {
    const root = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.055, 0.56, 7), rootMat);
    root.position.set(side * 0.34, 0.22, 0.38);
    root.rotation.z = side * 0.65;
    root.rotation.x = 0.28;
    root.castShadow = true;
    group.add(root);

    const fern = new THREE.Mesh(new THREE.DodecahedronGeometry(0.11, 0), mossMat);
    fern.scale.set(1.3, 0.65, 1.1);
    fern.position.set(side * 0.52, 0.06, 0.36);
    group.add(fern);
  }

  return group;
}

/** Cozy curled ginger-tabby cat resting warmly on the cedar camp log bench. */
export function createCampCat(): CampCatRig {
  const group = new THREE.Group();
  group.name = 'CampCat';

  const gingerMat = new THREE.MeshStandardMaterial({ color: '#d08245', roughness: 0.85, metalness: 0.0 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: '#9c5425', roughness: 0.86, metalness: 0.0 });
  const creamMat = new THREE.MeshStandardMaterial({ color: '#f3e5d2', roughness: 0.86, metalness: 0.0 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: '#7ea856', roughness: 0.2, metalness: 0.05 });
  const lidMat = new THREE.MeshStandardMaterial({ color: '#c4763c', roughness: 0.84, metalness: 0.0, side: THREE.DoubleSide });
  const pinkMat = new THREE.MeshStandardMaterial({ color: '#d88e88', roughness: 0.6, metalness: 0.0 });

  const body = new THREE.Group();
  body.position.set(0, 0.11, 0);
  group.add(body);

  // Curled loaf silhouette
  const loaf = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), gingerMat);
  loaf.scale.set(1.06, 0.72, 1.24);
  loaf.castShadow = true;
  body.add(loaf);

  // Soft tabby back stripes
  for (let i = -1; i <= 1; i++) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.015, 6, 14, Math.PI * 0.9), stripeMat);
    band.rotation.y = Math.PI / 2;
    band.rotation.x = 0.2;
    band.position.set(0, 0.025, i * 0.055);
    body.add(band);
  }

  // Tucked paws
  for (const side of [-1, 1]) {
    const paw = new THREE.Mesh(new THREE.SphereGeometry(0.038, 10, 8), creamMat);
    paw.scale.set(1.0, 0.65, 1.25);
    paw.position.set(side * 0.055, -0.078, 0.145);
    body.add(paw);
  }

  // Round tabby head with tiny pink nose and blinking eyelids
  const head = new THREE.Group();
  head.position.set(0, 0.11, 0.13);
  body.add(head);

  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.095, 16, 12), gingerMat);
  skull.scale.set(1.08, 0.94, 0.98);
  skull.castShadow = true;
  head.add(skull);

  const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.044, 10, 8), creamMat);
  muzzle.scale.set(1.18, 0.78, 0.85);
  muzzle.position.set(0, -0.025, 0.075);
  head.add(muzzle);

  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), pinkMat);
  nose.position.set(0, -0.012, 0.108);
  head.add(nose);

  let eyelidL!: THREE.Mesh;
  let eyelidR!: THREE.Mesh;
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.016, 10, 8), eyeMat);
    eye.position.set(side * 0.042, 0.014, 0.08);
    head.add(eye);

    const lid = new THREE.Mesh(
      new THREE.SphereGeometry(0.019, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.54),
      lidMat,
    );
    lid.position.set(side * 0.042, 0.014, 0.08);
    lid.rotation.x = -0.22; // sleepy half-lidded gaze
    head.add(lid);
    if (side < 0) eyelidL = lid;
    else eyelidR = lid;

    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.034, 0.068, 8), gingerMat);
    ear.position.set(side * 0.058, 0.085, 0);
    ear.rotation.z = -side * 0.25;
    ear.scale.set(1, 1, 0.6);
    head.add(ear);
  }

  // Curled swishing tabby tail
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0.06, -0.055, -0.14);
  body.add(tailPivot);
  const tailCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.09, 0.01, -0.08),
    new THREE.Vector3(0.14, 0.025, 0.06),
    new THREE.Vector3(0.11, 0.035, 0.18),
  ]);
  const tail = new THREE.Mesh(new THREE.TubeGeometry(tailCurve, 12, 0.024, 8, false), gingerMat);
  tailPivot.add(tail);

  const hitProxy = new THREE.Mesh(
    new THREE.SphereGeometry(0.45, 10, 8),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hitProxy.position.set(0, 0.18, 0.05);
  hitProxy.layers.set(1);
  hitProxy.name = 'CatHitProxy';
  group.add(hitProxy);

  return { group, body, head, eyelidL, eyelidR, tailPivot, hitProxy };
}

/** Graceful alpine doe (or spotted fawn when isFawn = true) for sunlit lakeside hillside grazing. */
export function createAlpineDeer(textures: StoryTextureSet, isFawn = false): AlpineDeerRig {
  const group = new THREE.Group();
  group.name = isFawn ? 'AlpineFawn' : 'AlpineDeer';
  const scale = isFawn ? 0.62 : 1.0;
  group.add(createContactShadow(0.82 * scale, textures.contactShadow, 0.36));

  const coatMat = new THREE.MeshStandardMaterial({
    color: isFawn ? '#b87c4b' : '#9c6c46',
    roughness: 0.84,
    metalness: 0.0,
  });
  const bellyMat = new THREE.MeshStandardMaterial({ color: '#eadcc8', roughness: 0.86, metalness: 0.0 });
  const hoofMat = new THREE.MeshStandardMaterial({ color: '#2b2420', roughness: 0.72, metalness: 0.04 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: '#181412', roughness: 0.14, metalness: 0.06 });

  const body = new THREE.Group();
  body.scale.setScalar(scale);
  body.position.set(0, 0.78 * scale, 0);
  group.add(body);

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.56, 8, 14), coatMat);
  torso.rotation.x = Math.PI / 2;
  torso.scale.set(0.84, 1.0, 1.04);
  torso.castShadow = true;
  torso.receiveShadow = true;
  body.add(torso);

  const chest = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), bellyMat);
  chest.scale.set(0.72, 0.9, 0.75);
  chest.position.set(0, -0.05, 0.3);
  body.add(chest);

  if (isFawn) {
    const spotOffsets: [number, number, number][] = [
      [-0.14, 0.14, 0.12],
      [0.14, 0.15, 0.08],
      [-0.12, 0.16, -0.14],
      [0.13, 0.14, -0.16],
      [0.04, 0.2, -0.04],
    ];
    for (const [sx, sy, sz] of spotOffsets) {
      const spot = new THREE.Mesh(new THREE.SphereGeometry(0.036, 8, 6), bellyMat);
      spot.scale.set(0.55, 0.75, 1.1);
      spot.position.set(sx, sy, sz);
      body.add(spot);
    }
  }

  // Slender legs
  const legCoords: [number, number][] = [
    [-0.11, 0.26],
    [0.11, 0.26],
    [-0.11, -0.26],
    [0.11, -0.26],
  ];
  for (const [lx, lz] of legCoords) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.024, 0.76, 8), coatMat);
    leg.position.set(lx, -0.38, lz);
    leg.castShadow = true;
    body.add(leg);

    const hoof = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.06, 8), hoofMat);
    hoof.position.set(lx, -0.75, lz);
    body.add(hoof);
  }

  // Articulated graceful neck & head for smooth grazing dips
  const neckPivot = new THREE.Group();
  neckPivot.position.set(0, 0.08, 0.34);
  body.add(neckPivot);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.12, 0.44, 10), coatMat);
  neck.position.set(0, 0.2, 0.06);
  neck.rotation.x = 0.28;
  neck.castShadow = true;
  neckPivot.add(neck);

  const head = new THREE.Group();
  head.position.set(0, 0.42, 0.14);
  neckPivot.add(head);

  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.105, 14, 12), coatMat);
  cranium.scale.set(0.84, 0.86, 1.15);
  cranium.castShadow = true;
  head.add(cranium);

  const muzzle = new THREE.Mesh(new THREE.ConeGeometry(0.062, 0.17, 10), coatMat);
  muzzle.rotation.x = Math.PI / 2 + 0.14;
  muzzle.position.set(0, -0.03, 0.12);
  head.add(muzzle);

  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 6), hoofMat);
  nose.position.set(0, -0.048, 0.205);
  head.add(nose);

  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 8), eyeMat);
    eye.position.set(side * 0.065, 0.022, 0.06);
    head.add(eye);
  }

  const makeEar = (side: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.065, 0.065, -0.03);
    pivot.rotation.z = -side * 0.42;
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.145, 8), coatMat);
    ear.position.y = 0.065;
    ear.scale.set(1, 1, 0.48);
    pivot.add(ear);
    return pivot;
  };
  const earL = makeEar(-1);
  const earR = makeEar(1);
  head.add(earL, earR);

  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.12, 8), bellyMat);
  tail.position.set(0, 0.08, -0.4);
  tail.rotation.x = -0.6;
  body.add(tail);

  const hitProxy = new THREE.Mesh(
    new THREE.SphereGeometry(0.88 * scale, 10, 8),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hitProxy.position.set(0, 0.72 * scale, 0.1);
  hitProxy.layers.set(1);
  hitProxy.name = 'DeerHitProxy';
  group.add(hitProxy);

  return { group, body, neckPivot, head, earL, earR, tail, hitProxy };
}

/** Fluffy golden-ochre duckling that paddles happily behind the Mirror Lake ducks. */
export function createDuckling(): DucklingRig {
  const group = new THREE.Group();
  const downMat = new THREE.MeshStandardMaterial({ color: '#e8c35f', roughness: 0.88, metalness: 0.0 });
  const billMat = new THREE.MeshStandardMaterial({ color: '#d6823b', roughness: 0.56, metalness: 0.0 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: '#181410', roughness: 0.15 });

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.068, 12, 10), downMat);
  body.scale.set(0.86, 0.78, 1.24);
  body.position.y = 0.022;
  body.castShadow = true;
  group.add(body);

  const head = new THREE.Group();
  head.position.set(0, 0.072, 0.06);
  group.add(head);

  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.044, 12, 10), downMat);
  head.add(skull);

  const bill = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.04, 8), billMat);
  bill.rotation.x = Math.PI / 2;
  bill.scale.set(1.15, 0.52, 1.0);
  bill.position.set(0, -0.005, 0.046);
  head.add(bill);

  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.008, 6, 6), eyeMat);
    eye.position.set(side * 0.032, 0.012, 0.025);
    head.add(eye);
  }

  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.024, 0.055, 8), downMat);
  tail.rotation.x = -0.95;
  tail.position.set(0, 0.045, -0.082);
  group.add(tail);

  return { group, head, tail };
}

/** Cheeky woodland red squirrel perched atop the firewood stack with curved bushy tail. */
export function createCampSquirrel(): CampSquirrelRig {
  const group = new THREE.Group();
  group.name = 'CampSquirrel';
  const furMat = new THREE.MeshStandardMaterial({ color: '#9c5630', roughness: 0.86, metalness: 0.0 });
  const bellyMat = new THREE.MeshStandardMaterial({ color: '#e6d3bd', roughness: 0.86, metalness: 0.0 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: '#171412', roughness: 0.14 });
  const nutMat = new THREE.MeshStandardMaterial({ color: '#78502f', roughness: 0.85 });

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.078, 12, 10), furMat);
  body.scale.set(0.84, 1.25, 0.92);
  body.position.y = 0.095;
  body.castShadow = true;
  group.add(body);

  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.052, 10, 8), bellyMat);
  belly.scale.set(0.75, 1.15, 0.65);
  belly.position.set(0, 0.09, 0.04);
  group.add(belly);

  const nut = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 6), nutMat);
  nut.position.set(0, 0.125, 0.088);
  group.add(nut);

  const head = new THREE.Group();
  head.position.set(0, 0.195, 0.028);
  group.add(head);

  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.054, 12, 10), furMat);
  skull.scale.set(0.95, 0.92, 1.12);
  head.add(skull);

  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.042, 6), furMat);
    ear.position.set(side * 0.028, 0.052, -0.008);
    ear.rotation.z = -side * 0.18;
    head.add(ear);

    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.01, 6, 6), eyeMat);
    eye.position.set(side * 0.036, 0.01, 0.032);
    head.add(eye);
  }

  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.045, -0.065);
  group.add(tailPivot);
  const tailCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0.12, -0.08),
    new THREE.Vector3(0, 0.24, -0.01),
  ]);
  const tail = new THREE.Mesh(new THREE.TubeGeometry(tailCurve, 10, 0.042, 8, false), furMat);
  tail.castShadow = true;
  tailPivot.add(tail);

  return { group, head, tailPivot };
}

/** Two steaming enamel camp mugs resting beside the Camp Cat on the cedar log bench. */
export function createCampMugs(): CampMugsRig {
  const group = new THREE.Group();
  group.name = 'CampMugs';
  const sageMat = new THREE.MeshStandardMaterial({ color: '#6b8d72', roughness: 0.42, metalness: 0.16 });
  const clayMat = new THREE.MeshStandardMaterial({ color: '#c46f4a', roughness: 0.42, metalness: 0.16 });
  const rimMat = new THREE.MeshStandardMaterial({ color: '#ede5d8', roughness: 0.35, metalness: 0.08 });
  const coffeeMat = new THREE.MeshStandardMaterial({ color: '#3b2416', roughness: 0.22, metalness: 0.05 });

  const specs = [
    { x: -0.085, z: 0.02, mat: sageMat, yaw: 0.4 },
    { x: 0.085, z: -0.03, mat: clayMat, yaw: -0.6 },
  ];
  const steamPuffs: THREE.Mesh[] = [];
  const steamMats: THREE.MeshBasicMaterial[] = [];
  const steamGeo = new THREE.IcosahedronGeometry(0.024, 1);

  for (let i = 0; i < specs.length; i++) {
    const sp = specs[i];
    const mug = new THREE.Group();
    mug.position.set(sp.x, 0, sp.z);
    mug.rotation.y = sp.yaw;

    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.044, 0.095, 14), sp.mat);
    cup.position.y = 0.048;
    cup.castShadow = true;
    mug.add(cup);

    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.046, 0.005, 6, 14), rimMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.095;
    mug.add(rim);

    const coffee = new THREE.Mesh(new THREE.CircleGeometry(0.042, 12), coffeeMat);
    coffee.rotation.x = -Math.PI / 2;
    coffee.position.y = 0.088;
    mug.add(coffee);

    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.006, 6, 10, Math.PI), sp.mat);
    handle.rotation.z = -Math.PI / 2;
    handle.position.set(0.046, 0.05, 0);
    mug.add(handle);

    group.add(mug);

    for (let p = 0; p < 2; p++) {
      const sMat = new THREE.MeshBasicMaterial({
        color: '#f5f2eb',
        transparent: true,
        opacity: 0.25,
        depthWrite: false,
      });
      const puff = new THREE.Mesh(steamGeo, sMat);
      puff.position.set(sp.x, 0.14 + p * 0.09, sp.z);
      group.add(puff);
      steamPuffs.push(puff);
      steamMats.push(sMat);
    }
  }

  return { group, steamPuffs, steamMats };
}

/** Warm catenary string of camp fairy lights glowing gently in sunset/night and savings celebrations. */
export function createCampFairyLights(
  start: THREE.Vector3,
  end: THREE.Vector3,
  isNight: boolean,
  savingsMet: boolean,
): CampFairyLightsRig {
  const group = new THREE.Group();
  group.name = 'CampFairyLights';
  const cordMat = new THREE.MeshStandardMaterial({ color: '#2b2824', roughness: 0.85 });

  const pts: THREE.Vector3[] = [];
  const segs = 10;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const p = new THREE.Vector3().lerpVectors(start, end, t);
    p.y -= Math.sin(t * Math.PI) * 0.36;
    pts.push(p);
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const cord = new THREE.Mesh(new THREE.TubeGeometry(curve, 18, 0.012, 6, false), cordMat);
  group.add(cord);

  const bulbGeo = new THREE.SphereGeometry(0.042, 10, 8);
  const bulbMats: THREE.MeshStandardMaterial[] = [];
  const bulbMeshes: THREE.Mesh[] = [];
  const bulbCount = 9;
  for (let i = 1; i <= bulbCount; i++) {
    const u = i / (bulbCount + 1);
    const pos = curve.getPointAt(u);
    const mat = new THREE.MeshStandardMaterial({
      color: '#ffe5ac',
      emissive: new THREE.Color(savingsMet ? '#ffd26a' : '#ffbd59'),
      emissiveIntensity: isNight ? 1.85 : savingsMet ? 1.35 : 0.45,
      roughness: 0.24,
    });
    const mesh = new THREE.Mesh(bulbGeo, mat);
    mesh.position.set(pos.x, pos.y - 0.042, pos.z);
    group.add(mesh);
    bulbMats.push(mat);
    bulbMeshes.push(mesh);
  }

  const mid = curve.getPointAt(0.5);
  let glowLight: THREE.PointLight | null = null;
  if (isNight || savingsMet) {
    glowLight = new THREE.PointLight('#ffcf78', isNight ? 1.6 : 0.75, 6.5, 1.8);
    glowLight.position.set(mid.x, mid.y - 0.18, mid.z);
    group.add(glowLight);
  }

  return { group, bulbMats, bulbMeshes, glowLight };
}

/** Miniature rustic alpine cabin in the distant mountain ridge pines with glowing window & curling smoke. */
export function createDistantCabin(isNight: boolean): DistantCabinRig {
  const group = new THREE.Group();
  group.name = 'DistantAlpineCabin';

  const timberMat = new THREE.MeshStandardMaterial({ color: '#5c4230', roughness: 0.88, metalness: 0.02 });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#393f46', roughness: 0.84, metalness: 0.06 });
  const stoneMat = new THREE.MeshStandardMaterial({ color: '#6b6760', roughness: 0.92, metalness: 0.04 });
  const windowMat = new THREE.MeshStandardMaterial({
    color: '#ffe19e',
    emissive: new THREE.Color('#ffbe5e'),
    emissiveIntensity: isNight ? 2.1 : 0.85,
    roughness: 0.28,
  });

  const base = new THREE.Mesh(new THREE.BoxGeometry(1.85, 1.15, 1.5), timberMat);
  base.position.y = 0.575;
  base.castShadow = true;
  base.receiveShadow = true;
  group.add(base);

  const roof = new THREE.Mesh(new THREE.ConeGeometry(1.52, 0.85, 4), roofMat);
  roof.rotation.y = Math.PI / 4;
  roof.scale.set(1.08, 1.0, 0.92);
  roof.position.y = 1.54;
  roof.castShadow = true;
  group.add(roof);

  const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.78, 0.28), stoneMat);
  chimney.position.set(0.45, 1.78, -0.18);
  group.add(chimney);

  const winFront = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.36), windowMat);
  winFront.position.set(0, 0.64, 0.76);
  group.add(winFront);

  const winSide = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.32), windowMat);
  winSide.rotation.y = Math.PI / 2;
  winSide.position.set(0.935, 0.64, 0);
  group.add(winSide);

  const smokePuffs: THREE.Mesh[] = [];
  const smokeMats: THREE.MeshBasicMaterial[] = [];
  const smokeGeo = new THREE.IcosahedronGeometry(0.14, 1);
  for (let i = 0; i < 4; i++) {
    const sMat = new THREE.MeshBasicMaterial({
      color: '#d8dde6',
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
    });
    const puff = new THREE.Mesh(smokeGeo, sMat);
    puff.position.set(0.45, 2.25 + i * 0.42, -0.18);
    group.add(puff);
    smokePuffs.push(puff);
    smokeMats.push(sMat);
  }

  return { group, windowMat, smokePuffs, smokeMats };
}

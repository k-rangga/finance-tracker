/**
 * Pure biomechanics & wildlife-schedule helpers for Maxie's 3D Cycle Story.
 * Decoupled from Three.js so gait kinematics, stance continuity, and time-of-day
 * animal selection can be unit-tested deterministically with node:test.
 */

import type { WeatherMood } from '../../lib/atmosphere';
import {
  distanceToTrail,
  groundHeightAt,
  lakeDistance,
  seededRand,
  WATER_LEVEL,
} from './terrain';

export type StoryDayPhase = 'morning' | 'afternoon' | 'sunset' | 'night';

export interface LimbSpec {
  hipY: number;
  L1: number;
  L2: number;
  L3: number;
  pawSole: number;
}

/** Forelimb proportions: shoulder -> upper arm -> forearm -> pastern -> paw sole. */
export const FRONT_LEG: LimbSpec = {
  hipY: -0.025,
  L1: 0.228,
  L2: 0.242,
  L3: 0.098,
  pawSole: 0.036,
};

/** Hindlimb proportions: pelvis -> muscular thigh -> angled crus -> vertical metatarsus -> paw sole. */
export const HIND_LEG: LimbSpec = {
  hipY: -0.018,
  L1: 0.236,
  L2: 0.222,
  L3: 0.148,
  pawSole: 0.036,
};

/** Physical forward distance (m) covered per full 4-beat walk cycle so planted paws never skate. */
export const CANINE_STRIDE_LENGTH = 0.52;

/** Physical forward distance (m) covered per full athletic Husky lope/canter bound (calibrated to stance sweep + suspension so paws never skate). */
export const CANINE_RUN_STRIDE_LENGTH = 1.62;

/** Number of treats at which Maxie becomes adorably over-plump and gently low-floats in place, unable to move. */
export const OVERFED_FLOAT_TREATS = 5;

export interface TreatChonkProfile {
  treatCount: number;
  /** Normalized fullness 0 (lean athletic) -> 1 (maximally plump). */
  chonk: number;
  /** True once Maxie has eaten enough treats (>= 5) to gently low-float off the ground and become immobile. */
  isOverfedFloat: boolean;
  /** Torso width/height/length scale multipliers for smooth visual fattening. */
  torsoScaleX: number;
  torsoScaleY: number;
  torsoScaleZ: number;
  /** Downward torso belly sag (m) as Maxie grows plumper. */
  torsoDropY: number;
  /** Visibility/scale factor (0..1) for the soft rounded snow-white belly under-curve. */
  bellyPlump: number;
  /** Outward leg hip offset (m) so sturdy legs widen gracefully with the fuller ribcage. */
  legOutsetX: number;
  /** Slight neck & cheek ruff fullness multiplier. */
  neckScale: number;
  cheekScale: number;
  /** Running & walking speed multiplier (1.0 lean -> 0.44 heavy lumbering -> 0 when floating). */
  speedMultiplier: number;
  /** Acceleration/deceleration inertia multiplier (heavier dog starts & brakes more sluggishly). */
  accelMultiplier: number;
  /** Airborne lope suspension multiplier (1.0 springy -> 0.36 heavy & earthbound). */
  suspensionScale: number;
  /** Extra heavy footfall torso dip & belly bounce amplitude (m). */
  heavyFootBounce: number;
  /** Extra side-to-side waddle roll amplitude (rad) during walking and heavy running. */
  waddleRoll: number;
  /** Stride length compression factor (heavier dog takes slightly shorter, heavier steps). */
  strideCompression: number;
  /** Base low-floating hover clearance above ground (m) when overfed. */
  floatHoverHeight: number;
}

/**
 * Compute Maxie's visual body fullness and heavy-running / overfed-floating physics from treats eaten.
 * Deterministic and pure so fattening, heavy slow running, and immobilized low-float are unit-tested.
 */
export function computeTreatChonkProfile(treatCount: number): TreatChonkProfile {
  const count = Math.max(0, Math.floor(treatCount));
  const chonk = Math.max(0, Math.min(1, count / OVERFED_FLOAT_TREATS));
  const isOverfedFloat = count >= OVERFED_FLOAT_TREATS;
  // Slightly super-linear curve for heavy feel so treats 2-4 feel unmistakably plumper and heavier
  const heavy = Math.pow(chonk, 1.08);

  return {
    treatCount: count,
    chonk,
    isOverfedFloat,
    torsoScaleX: 1 + 0.54 * chonk,
    torsoScaleY: 1 + 0.38 * chonk,
    torsoScaleZ: 1 + 0.14 * chonk,
    torsoDropY: 0.042 * chonk,
    bellyPlump: chonk,
    legOutsetX: 0.052 * chonk,
    neckScale: 1 + 0.2 * chonk,
    cheekScale: 1 + 0.2 * chonk,
    speedMultiplier: isOverfedFloat ? 0 : 1 - 0.56 * heavy,
    accelMultiplier: isOverfedFloat ? 0 : 1 - 0.5 * heavy,
    suspensionScale: 1 - 0.64 * heavy,
    heavyFootBounce: 0.036 * heavy,
    waddleRoll: 0.088 * heavy,
    strideCompression: 1 - 0.18 * heavy,
    floatHoverHeight: isOverfedFloat ? 0.34 : 0,
  };
}

export interface LegJointPose {
  /** Local X rotation at shoulder / hip (rad). Negative swings forward (+Z), positive swings backward (-Z). */
  hipX: number;
  /** Local X rotation at elbow / stifle (rad). */
  kneeX: number;
  /** Local X rotation at wrist / hock (rad). */
  ankleX: number;
  /** Local X rotation at paw joint (rad) so pad stays level during stance. */
  pawX: number;
  /** Vertical drop from hip pivot to bottom of paw sole (m). */
  reach: number;
  /** Forward horizontal offset (+Z) of paw relative to hip pivot (m). */
  fwdZ: number;
  /** True while paw is bearing weight on the ground. */
  inStance: boolean;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/** Compute exact forward (+Z) and downward (-Y) paw position from world-space segment angles a1, a2, a3. */
export function evaluateLimbKinematics(spec: LimbSpec, a1: number, a2: number, a3: number) {
  const reach =
    spec.L1 * Math.cos(a1) +
    spec.L2 * Math.cos(a2) +
    spec.L3 * Math.cos(a3) +
    spec.pawSole;
  const fwdZ = -(
    spec.L1 * Math.sin(a1) +
    spec.L2 * Math.sin(a2) +
    spec.L3 * Math.sin(a3)
  );
  return { reach, fwdZ };
}

/** Neutral athletic standing pose for a Siberian Husky (front shoulder & rear hock angulation). */
export function neutralStandPose(isFront: boolean): LegJointPose {
  const spec = isFront ? FRONT_LEG : HIND_LEG;
  const a1 = isFront ? 0.2 : -0.34;
  const a2 = isFront ? -0.04 : 0.48;
  const a3 = isFront ? -0.18 : -0.04;
  const { reach, fwdZ } = evaluateLimbKinematics(spec, a1, a2, a3);
  return {
    hipX: a1,
    kneeX: a2 - a1,
    ankleX: a3 - a2,
    pawX: -a3,
    reach,
    fwdZ,
    inStance: true,
  };
}

/**
 * Biomechanically grounded 4-beat canine walk solver for a 4-joint limb.
 * - Front limb: shoulder swings forward, elbow folds backward (+), wrist curls gracefully during swing.
 * - Hind limb: thigh drives forward, stifle bends back (+), hock flexes cleanly forward (-) in canine Z-angulation.
 * - Duty factor 0.66 guarantees 2–3 paws remain planted at every moment of the walk.
 * - `blend` (0..1) smoothly blends from neutral standing into a full natural stride.
 */
export function solveCanineWalkLeg(phase: number, isFront: boolean, blend = 1): LegJointPose {
  const spec = isFront ? FRONT_LEG : HIND_LEG;
  const stand = neutralStandPose(isFront);
  const b = Math.max(0, Math.min(1, blend));
  const p = ((phase % 1) + 1) % 1;
  const stanceEnd = 0.66;
  const inStance = p < stanceEnd;

  let a1: number;
  let a2: number;
  let a3: number;
  let pawWorldX = 0;

  if (isFront) {
    // Front leg world angles (soft reaching touchdown -> cushioned mid-stance -> crisp push-off -> relaxed swing)
    const tdA1 = -0.15;
    const tdA2 = -0.25;
    const tdA3 = -0.21;

    const poA1 = 0.5;
    const poA2 = 0.33;
    const poA3 = 0.27;

    if (inStance) {
      const u = p / stanceEnd;
      // Realistic canine early-stance shock absorption (peaks near u ≈ 0.26) + gentle mid-stance roll-over
      const absorb = Math.sin(Math.pow(u, 0.72) * Math.PI);
      const easeU = lerp(u, smoothstep(u), 0.18);
      a1 = lerp(tdA1, poA1, easeU);
      a2 = lerp(tdA2, poA2, easeU) - 0.058 * absorb;
      a3 = lerp(tdA3, poA3, easeU) - 0.135 * absorb;
      // Pad remains flat on turf through load-bearing, rolling gently onto toes at push-off
      const pushRoll = u > 0.78 ? smoothstep((u - 0.78) / 0.22) * 0.24 : 0;
      pawWorldX = pushRoll;
    } else {
      const v = (p - stanceEnd) / (1 - stanceEnd);
      const s = smoothstep(v);
      // Relaxed, fluid canine swing (softer wrist/elbow fold, graceful pre-touchdown reach — zero stiff marching)
      const fold = Math.sin(Math.pow(v, 0.85) * Math.PI);
      const preReach = v > 0.7 ? Math.sin(((v - 0.7) / 0.3) * Math.PI) * 0.05 : 0;
      a1 = lerp(poA1, tdA1, s) - 0.1 * fold - preReach;
      a2 = lerp(poA2, tdA2, s) + 0.56 * fold - preReach * 0.6; // elbow bends softly back (+)
      a3 = lerp(poA3, tdA3, s) + 0.84 * fold; // relaxed wrist curl beneath forearm
      pawWorldX = 0.24 * (1 - s) + 0.26 * fold;
    }
  } else {
    // Hind leg world angles (natural overtracking touchdown -> elastic hock bow -> smooth drive -> fluid Z-swing)
    const tdA1 = -0.62;
    const tdA2 = 0.15;
    const tdA3 = -0.25;

    const poA1 = 0.01;
    const poA2 = 0.64;
    const poA3 = 0.34;

    if (inStance) {
      const u = p / stanceEnd;
      const absorb = Math.sin(Math.pow(u, 0.74) * Math.PI);
      const easeU = lerp(u, smoothstep(u), 0.16);
      a1 = lerp(tdA1, poA1, easeU);
      // Elastic stifle/hock cushion through early-to-mid stance
      a2 = lerp(tdA2, poA2, easeU) + 0.092 * absorb;
      a3 = lerp(tdA3, poA3, easeU) - 0.105 * absorb;
      const pushRoll = u > 0.78 ? smoothstep((u - 0.78) / 0.22) * 0.26 : 0;
      pawWorldX = pushRoll;
    } else {
      const v = (p - stanceEnd) / (1 - stanceEnd);
      const s = smoothstep(v);
      const fold = Math.sin(Math.pow(v, 0.86) * Math.PI);
      // Smooth hip swing forward while crus & hock flex organically to clear grass
      a1 = lerp(poA1, tdA1, s) - 0.19 * fold;
      a2 = lerp(poA2, tdA2, s) + 0.54 * fold; // stifle folds naturally back (+)
      a3 = lerp(poA3, tdA3, s) - 0.24 * fold; // hock flexes cleanly forward (-)
      pawWorldX = 0.26 * (1 - s) + 0.15 * fold;
    }
  }

  // Blend cleanly with neutral standing pose when starting/stopping walk
  const standA1 = stand.hipX;
  const standA2 = stand.hipX + stand.kneeX;
  const standA3 = standA2 + stand.ankleX;

  const finalA1 = lerp(standA1, a1, b);
  const finalA2 = lerp(standA2, a2, b);
  const finalA3 = lerp(standA3, a3, b);
  const finalPawWorld = lerp(0, pawWorldX, b);

  const { reach, fwdZ } = evaluateLimbKinematics(spec, finalA1, finalA2, finalA3);
  return {
    hipX: finalA1,
    kneeX: finalA2 - finalA1,
    ankleX: finalA3 - finalA2,
    pawX: finalPawWorld - finalA3,
    reach,
    fwdZ,
    inStance: b < 0.05 ? true : inStance,
  };
}

/**
 * Athletic Siberian Husky rotary canter / lope solver for a 4-joint limb.
 * - Duty factor 0.44 yields elastic ground strike + fluid suspension reach without frantic cartoon legs.
 * - Continuous across both toe-off (p = 0.44) and touchdown (p = 0 / 1) with zero joint pops.
 */
export function solveCanineRunLeg(phase: number, isFront: boolean): LegJointPose {
  const spec = isFront ? FRONT_LEG : HIND_LEG;
  const p = ((phase % 1) + 1) % 1;
  const stanceEnd = 0.44;
  const inStance = p < stanceEnd;

  let a1: number;
  let a2: number;
  let a3: number;
  let pawWorldX = 0;

  if (isFront) {
    const tdA1 = -0.34;
    const tdA2 = -0.44;
    const tdA3 = -0.34;

    const poA1 = 0.7;
    const poA2 = 0.5;
    const poA3 = 0.42;

    if (inStance) {
      const u = p / stanceEnd;
      const absorb = Math.sin(Math.pow(u, 0.7) * Math.PI);
      a1 = lerp(tdA1, poA1, u);
      a2 = lerp(tdA2, poA2, u) - 0.075 * absorb;
      a3 = lerp(tdA3, poA3, u) - 0.19 * absorb;
      pawWorldX = u > 0.76 ? smoothstep((u - 0.76) / 0.24) * 0.3 : 0;
    } else {
      const v = (p - stanceEnd) / (1 - stanceEnd);
      const s = smoothstep(v);
      const fold = Math.sin(Math.pow(v, 0.8) * Math.PI);
      a1 = lerp(poA1, tdA1, s) - 0.16 * fold;
      a2 = lerp(poA2, tdA2, s) + 0.86 * fold;
      a3 = lerp(poA3, tdA3, s) + 1.18 * fold;
      pawWorldX = 0.3 * (1 - s) + 0.36 * fold;
    }
  } else {
    const tdA1 = -0.82;
    const tdA2 = -0.02;
    const tdA3 = -0.4;

    const poA1 = 0.3;
    const poA2 = 0.84;
    const poA3 = 0.58;

    if (inStance) {
      const u = p / stanceEnd;
      const absorb = Math.sin(Math.pow(u, 0.72) * Math.PI);
      a1 = lerp(tdA1, poA1, u);
      a2 = lerp(tdA2, poA2, u) + 0.095 * absorb;
      a3 = lerp(tdA3, poA3, u) - 0.125 * absorb;
      pawWorldX = u > 0.76 ? smoothstep((u - 0.76) / 0.24) * 0.32 : 0;
    } else {
      const v = (p - stanceEnd) / (1 - stanceEnd);
      const s = smoothstep(v);
      const fold = Math.sin(Math.pow(v, 0.82) * Math.PI);
      a1 = lerp(poA1, tdA1, s) - 0.24 * fold;
      a2 = lerp(poA2, tdA2, s) + 0.7 * fold;
      a3 = lerp(poA3, tdA3, s) - 0.28 * fold;
      pawWorldX = 0.32 * (1 - s) + 0.2 * fold;
    }
  }

  const { reach, fwdZ } = evaluateLimbKinematics(spec, a1, a2, a3);
  return {
    hipX: a1,
    kneeX: a2 - a1,
    ankleX: a3 - a2,
    pawX: pawWorldX - a3,
    reach,
    fwdZ,
    inStance,
  };
}

/**
 * Seamless unified gait solver blending neutral standing -> 4-beat walk -> athletic Husky canter.
 * - `moveBlend` (0..1): ramps smoothly from stationary stand into motion.
 * - `runBlend` (0..1): transitions continuously from walk into bounding lope as ground speed rises.
 */
export function solveCanineGaitLeg(
  phase: number,
  isFront: boolean,
  moveBlend: number,
  runBlend: number,
): LegJointPose {
  const spec = isFront ? FRONT_LEG : HIND_LEG;
  const mb = Math.max(0, Math.min(1, moveBlend));
  const rb = Math.max(0, Math.min(1, runBlend));

  const walk = solveCanineWalkLeg(phase, isFront, mb);
  if (rb <= 0.001) return walk;

  const run = solveCanineRunLeg(phase, isFront);
  const stand = neutralStandPose(isFront);

  // Convert both walk and run to world angles before blending so joint chains stay geometrically exact
  const wA1 = walk.hipX;
  const wA2 = wA1 + walk.kneeX;
  const wA3 = wA2 + walk.ankleX;
  const wPaw = wA3 + walk.pawX;

  const sA1 = stand.hipX;
  const sA2 = sA1 + stand.kneeX;
  const sA3 = sA2 + stand.ankleX;

  const rA1 = lerp(sA1, run.hipX, mb);
  const rA2 = lerp(sA2, run.hipX + run.kneeX, mb);
  const rA3 = lerp(sA3, run.hipX + run.kneeX + run.ankleX, mb);
  const rPaw = lerp(0, run.hipX + run.kneeX + run.ankleX + run.pawX, mb);

  const a1 = lerp(wA1, rA1, rb);
  const a2 = lerp(wA2, rA2, rb);
  const a3 = lerp(wA3, rA3, rb);
  const pawW = lerp(wPaw, rPaw, rb);

  const { reach, fwdZ } = evaluateLimbKinematics(spec, a1, a2, a3);
  return {
    hipX: a1,
    kneeX: a2 - a1,
    ankleX: a3 - a2,
    pawX: pawW - a3,
    reach,
    fwdZ,
    inStance: rb > 0.5 ? run.inStance : walk.inStance,
  };
}

export interface Point2D {
  x: number;
  z: number;
}

/** Pier plank alignment geometry (shared between scenic routing and vertical plank stepping). */
export const PIER_START_2D: Point2D = { x: -2.75, z: -3.35 };
export const PIER_ANGLE = Math.atan2(2.8 - PIER_START_2D.x, -4.8 - PIER_START_2D.z);
export const PIER_ENTRY_2D: Point2D = {
  x: PIER_START_2D.x - Math.sin(PIER_ANGLE) * 0.95,
  z: PIER_START_2D.z - Math.cos(PIER_ANGLE) * 0.95,
};
export const PIER_SPOT_2D: Point2D = {
  x: PIER_START_2D.x + Math.sin(PIER_ANGLE) * 2.05,
  z: PIER_START_2D.z + Math.cos(PIER_ANGLE) * 2.05,
};

/** Exact Pine Ridge loop arrival theta & roomy radii so Maxie flows smoothly into her natural ridge stroll. */
export const RIDGE_LOOP_RX = 1.55;
export const RIDGE_LOOP_RZ = 1.0;
export const RIDGE_ARRIVAL_THETA = 0.55;
export const RIDGE_SPOT_2D: Point2D = {
  x: -11.4 + Math.cos(RIDGE_ARRIVAL_THETA) * RIDGE_LOOP_RX,
  z: 6.05 + Math.sin(RIDGE_ARRIVAL_THETA) * RIDGE_LOOP_RZ,
};
export const CAMP_SPOT_2D: Point2D = { x: 9.75, z: -5.05 };
export const MEADOW_SPOT_2D: Point2D = { x: 2.55, z: 9.45 };

interface ValleyNode {
  id: string;
  x: number;
  z: number;
  neighbors: string[];
}

const VALLEY_GRAPH: ValleyNode[] = [
  { id: 'ridge', x: RIDGE_SPOT_2D.x, z: RIDGE_SPOT_2D.z, neighbors: ['westTrail', 'meadowWest'] },
  { id: 'westTrail', x: -6.2, z: 3.2, neighbors: ['ridge', 'pierEntry', 'southShore'] },
  { id: 'pierEntry', x: PIER_ENTRY_2D.x, z: PIER_ENTRY_2D.z, neighbors: ['westTrail', 'southShore', 'pierSpot'] },
  { id: 'pierSpot', x: PIER_SPOT_2D.x, z: PIER_SPOT_2D.z, neighbors: ['pierEntry'] },
  { id: 'southShore', x: -3.1, z: 0.65, neighbors: ['westTrail', 'pierEntry', 'southTrail', 'meadowWest'] },
  { id: 'southTrail', x: 2.4, z: 2.7, neighbors: ['southShore', 'eastHill', 'meadowSouth'] },
  { id: 'eastHill', x: 7.8, z: 0.4, neighbors: ['southTrail', 'campApproach', 'meadowSlope'] },
  { id: 'campApproach', x: 9.45, z: -2.6, neighbors: ['eastHill', 'campSpot'] },
  { id: 'campSpot', x: CAMP_SPOT_2D.x, z: CAMP_SPOT_2D.z, neighbors: ['campApproach'] },
  { id: 'meadowSlope', x: 5.2, z: 4.5, neighbors: ['eastHill', 'meadowSouth'] },
  { id: 'meadowSouth', x: 2.1, z: 6.6, neighbors: ['southTrail', 'meadowSlope', 'meadowWest', 'meadowSpot'] },
  { id: 'meadowWest', x: -1.8, z: 7.4, neighbors: ['ridge', 'southShore', 'meadowSouth', 'meadowSpot'] },
  { id: 'meadowSpot', x: MEADOW_SPOT_2D.x, z: MEADOW_SPOT_2D.z, neighbors: ['meadowSouth', 'meadowWest'] },
];

const VALLEY_NODE_MAP = new Map(VALLEY_GRAPH.map(n => [n.id, n]));
const CHAPTER_NODE_IDS = ['ridge', 'pierSpot', 'campSpot', 'meadowSpot'] as const;

/** Project a world (x, z) point onto the wooden pier local coordinates (along plank length & lateral offset). */
export function projectOntoPier(x: number, z: number): { along: number; lateral: number } {
  const dx = x - PIER_START_2D.x;
  const dz = z - PIER_START_2D.z;
  const sinA = Math.sin(PIER_ANGLE);
  const cosA = Math.cos(PIER_ANGLE);
  return {
    along: dx * sinA + dz * cosA,
    lateral: dx * cosA - dz * sinA,
  };
}

/** True when Maxie is currently standing or running on the wooden pier planks over Mirror Lake. */
export function isOnPierPlanks(x: number, z: number): boolean {
  const { along, lateral } = projectOntoPier(x, z);
  return along > -0.25 && along < 3.9 && Math.abs(lateral) < 0.85;
}

/** Physical horizontal collision radius for Maxie Husky (shoulders/torso clearance in meters). */
export const MAXIE_COLLIDER_RADIUS = 0.36;

export interface CircleObstacle {
  id: string;
  x: number;
  z: number;
  radius: number;
  kind: 'landmark' | 'cairn' | 'lantern' | 'tree' | 'hurdle' | 'flower' | 'reed' | 'prop' | 'shrub';
}

export interface CollisionPair {
  a: string;
  b: string;
  distance: number;
  minAllowed: number;
}

/** Canonical Pine Ridge cairn placements set strictly on grass beside the dirt road and clear of Maxie's stroll loop. */
export const PINE_RIDGE_CAIRN_COORDS: readonly [number, number][] = [
  [-10.15, 3.65],
  [-13.65, 4.65],
  [-9.5, 8.2],
  [-13.0, 8.35],
  [-11.8, 3.6],
];

/** Pine Ridge & Meadow trail lanterns set cleanly on the grassy verge off the dirt road. */
export const RIDGE_LANTERN_POS: Point2D = { x: -8.6, z: 8.1 };
export const MEADOW_LANTERN_POS: Point2D = { x: 3.5, z: 7.55 };
/** Cozy split-log bench & firewood stack neatly spaced around Campfire Knoll. */
export const CAMP_BENCH_POS: Point2D = { x: 11.95, z: -3.25 };
export const CAMP_FIREWOOD_POS: Point2D = { x: 14.05, z: -5.45 };
/** Resident Fox Den & clearing on Pine Ridge hillside (never teleports between chapters). */
export const FOX_DEN_POS: Point2D = { x: -11.05, z: 1.05 };
export const FOX_ROAM_CENTER: Point2D = { x: -11.0, z: 2.55 };
export const FOX_ROAM_RX = 0.58;
export const FOX_ROAM_RZ = 0.36;
export const FOX_COLLIDER_RADIUS = 0.30;
/** Steaming mugs stump table, fairy-light stakes, grazing deer & distant cabin. */
export const CAMP_MUGS_POS: Point2D = { x: 12.75, z: -2.55 };
export const CAMP_FAIRY_POLE_A: Point2D = { x: 10.35, z: -6.95 };
export const CAMP_FAIRY_POLE_B: Point2D = { x: 13.75, z: -7.15 };
export const DEER_DOE_POS: Point2D = { x: 9.2, z: 1.95 };
export const DEER_FAWN_POS: Point2D = { x: 8.35, z: 2.85 };
export const DISTANT_CABIN_POS: Point2D = { x: -19.2, z: -15.8 };
export const RABBIT_SPOTS: readonly {
  x: number;
  z: number;
  yaw: number;
  coat: string;
  phase: number;
  rx: number;
  rz: number;
}[] = [
  { x: -12.65, z: 9.55, yaw: 1.15, coat: '#9e846b', phase: 0.6, rx: 0.38, rz: 0.28 },
  { x: 4.25, z: 10.55, yaw: -2.1, coat: '#b59c82', phase: 3.2, rx: 0.40, rz: 0.30 },
];

/** Rustic cedar split-rail trailside fence vignettes placed strictly off the dirt road to frame the valley. */
export const VALLEY_FENCE_PLACEMENTS: readonly { id: string; x: number; z: number; yaw: number; length: number }[] = [
  { id: 'fence-ridge-view', x: -14.3, z: 9.35, yaw: 0.42, length: 2.3 },
  { id: 'fence-south-overlook', x: -0.45, z: 4.3, yaw: -0.28, length: 2.2 },
  { id: 'fence-meadow-edge', x: 6.25, z: 10.6, yaw: -0.78, length: 2.3 },
];

/** Mossy cedar tree stumps with tiny woodland mushrooms tucked beside pine groves (strictly off the road). */
export const VALLEY_STUMP_PLACEMENTS: readonly { id: string; x: number; z: number; yaw: number; scale: number }[] = [
  { id: 'stump-west-grove', x: -8.9, z: 1.55, yaw: 0.9, scale: 1.0 },
  { id: 'stump-east-meadow', x: 6.95, z: 6.9, yaw: 2.2, scale: 0.92 },
  { id: 'stump-camp-edge', x: 13.3, z: -1.75, yaw: -0.6, scale: 0.95 },
];

/** Scenic weathered alpine granite boulder outcrops scattered naturally on hillsides (zero road overlap). */
export const VALLEY_BOULDER_PLACEMENTS: readonly { id: string; x: number; z: number; yaw: number; scale: number }[] = [
  { id: 'boulder-ridge-north', x: -13.95, z: 2.35, yaw: 0.5, scale: 1.05 },
  { id: 'boulder-lake-west', x: -6.4, z: -3.45, yaw: 1.4, scale: 1.1 },
  { id: 'boulder-lake-east', x: 6.85, z: -6.95, yaw: 2.3, scale: 1.15 },
  { id: 'boulder-south-hill', x: 8.15, z: 4.4, yaw: -0.8, scale: 0.88 },
  { id: 'boulder-meadow-south', x: -0.65, z: 12.6, yaw: 1.85, scale: 1.0 },
  { id: 'boulder-east-ridge', x: 10.7, z: 3.1, yaw: 0.3, scale: 1.12 },
];

/** Canonical shoreline cattail reed clusters kept safely clear of the wooden bridge/pier planks. */
export const LAKESIDE_REED_COORDS: readonly [number, number][] = [
  [-3.3, -2.0],
  [-3.55, -2.35],
  [-3.0, -1.75],
  [-2.1, -5.25],
  [-1.75, -5.55],
  [-2.35, -4.9],
  [-0.4, -1.55],
  [-0.05, -1.35],
  [0.25, -1.68],
  [4.5, -2.2],
  [4.85, -2.5],
  [5.15, -2.1],
  [6.9, -4.1],
  [7.1, -4.5],
  [6.65, -3.75],
];

/**
 * Unified solid obstacle colliders for every landmark, cairn, lantern, fence, stump, and boulder in the valley.
 * Every single item is positioned strictly off the dirt road (`distanceToTrail >= 1.35`) and clear of travel paths.
 */
export const STATIC_WORLD_OBSTACLES: readonly CircleObstacle[] = [
  // Pine Ridge cairns
  ...PINE_RIDGE_CAIRN_COORDS.map(([x, z], idx) => ({
    id: `ridge-cairn-${idx}`,
    x,
    z,
    radius: 0.28,
    kind: 'cairn' as const,
  })),
  { id: 'ridge-lantern', x: RIDGE_LANTERN_POS.x, z: RIDGE_LANTERN_POS.z, radius: 0.22, kind: 'lantern' },
  // Campfire Knoll landmarks
  { id: 'camp-tent', x: 12.1, z: -6.15, radius: 1.42, kind: 'landmark' },
  { id: 'campfire', x: 10.65, z: -4.25, radius: 0.72, kind: 'landmark' },
  { id: 'camp-bench', x: CAMP_BENCH_POS.x, z: CAMP_BENCH_POS.z, radius: 0.68, kind: 'landmark' },
  { id: 'camp-signpost', x: 13.4, z: -3.7, radius: 0.34, kind: 'landmark' },
  { id: 'camp-firewood', x: CAMP_FIREWOOD_POS.x, z: CAMP_FIREWOOD_POS.z, radius: 0.42, kind: 'prop' },
  { id: 'camp-mugs', x: CAMP_MUGS_POS.x, z: CAMP_MUGS_POS.z, radius: 0.28, kind: 'prop' },
  { id: 'camp-fairy-pole-a', x: CAMP_FAIRY_POLE_A.x, z: CAMP_FAIRY_POLE_A.z, radius: 0.16, kind: 'prop' },
  { id: 'camp-fairy-pole-b', x: CAMP_FAIRY_POLE_B.x, z: CAMP_FAIRY_POLE_B.z, radius: 0.16, kind: 'prop' },
  // Resident Pine Ridge Fox Den, lakeside Doe & Fawn, and distant Alpine Cabin
  { id: 'fox-den', x: FOX_DEN_POS.x, z: FOX_DEN_POS.z, radius: 0.78, kind: 'landmark' },
  { id: 'alpine-doe', x: DEER_DOE_POS.x, z: DEER_DOE_POS.z, radius: 0.64, kind: 'prop' },
  { id: 'alpine-fawn', x: DEER_FAWN_POS.x, z: DEER_FAWN_POS.z, radius: 0.44, kind: 'prop' },
  { id: 'distant-cabin', x: DISTANT_CABIN_POS.x, z: DISTANT_CABIN_POS.z, radius: 1.85, kind: 'landmark' },
  // Golden Meadow landmarks
  { id: 'meadow-plant', x: 3.85, z: 8.95, radius: 0.48, kind: 'landmark' },
  { id: 'meadow-cairn', x: 4.95, z: 8.2, radius: 0.28, kind: 'cairn' },
  { id: 'meadow-lantern', x: MEADOW_LANTERN_POS.x, z: MEADOW_LANTERN_POS.z, radius: 0.22, kind: 'lantern' },
  // Living valley rustic fences, mossy stumps, and alpine boulders
  ...VALLEY_FENCE_PLACEMENTS.map(f => ({
    id: f.id,
    x: f.x,
    z: f.z,
    radius: f.length * 0.46,
    kind: 'prop' as const,
  })),
  ...VALLEY_STUMP_PLACEMENTS.map(st => ({
    id: st.id,
    x: st.x,
    z: st.z,
    radius: 0.44 * st.scale,
    kind: 'prop' as const,
  })),
  ...VALLEY_BOULDER_PLACEMENTS.map(b => ({
    id: b.id,
    x: b.x,
    z: b.z,
    radius: 0.68 * b.scale,
    kind: 'prop' as const,
  })),
];

/** Point-to-segment distance in 2D (XZ plane). */
export function distanceToSegment2D(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  const t = lenSq > 1e-8 ? Math.max(0, Math.min(1, ((x - ax) * abx + (z - az) * abz) / lenSq)) : 0;
  return Math.hypot(x - (ax + abx * t), z - (az + abz * t));
}

/** Minimum distance from (x, z) to any dry-land cross-valley travel edge in VALLEY_GRAPH. */
export function distanceToValleyCorridors(x: number, z: number): number {
  let minD = Infinity;
  for (const node of VALLEY_GRAPH) {
    for (const nbId of node.neighbors) {
      if (node.id >= nbId) continue;
      const nb = VALLEY_NODE_MAP.get(nbId);
      if (!nb) continue;
      const d = distanceToSegment2D(x, z, node.x, node.z, nb.x, nb.z);
      if (d < minD) minD = d;
    }
  }
  return minD;
}

/** Audit any set of circular colliders for pairwise overlaps (returns empty array when collision-free). */
export function findPairwiseCollisions(
  items: readonly CircleObstacle[],
  extraPadding = 0,
): CollisionPair[] {
  const hits: CollisionPair[] = [];
  for (let i = 0; i < items.length; i++) {
    const a = items[i];
    for (let j = i + 1; j < items.length; j++) {
      const b = items[j];
      const dist = Math.hypot(a.x - b.x, a.z - b.z);
      const minAllowed = a.radius + b.radius + extraPadding;
      if (dist < minAllowed) {
        hits.push({ a: a.id, b: b.id, distance: dist, minAllowed });
      }
    }
  }
  return hits;
}

/**
 * Push a world (x, z) point cleanly outside any solid obstacle collider while keeping it on dry land
 * (or pier planks). Used both during travel spline deflection and live runtime steering avoidance.
 */
export function resolveObstacleAvoidance(
  x: number,
  z: number,
  obstacles: readonly CircleObstacle[],
  agentRadius = MAXIE_COLLIDER_RADIUS,
  margin = 0.14,
): Point2D {
  let px = x;
  let pz = z;
  if (isOnPierPlanks(px, pz)) return { x: px, z: pz };

  for (let iter = 0; iter < 4; iter++) {
    let moved = false;
    for (const obs of obstacles) {
      const minDist = agentRadius + obs.radius + margin;
      const dx = px - obs.x;
      const dz = pz - obs.z;
      const dist = Math.hypot(dx, dz);
      if (dist < minDist) {
        const safeDist = Math.max(dist, 1e-4);
        const nx = dx / safeDist;
        const nz = dz / safeDist;
        const push = minDist - dist;
        const candX = px + nx * push;
        const candZ = pz + nz * push;
        // Guard against being pushed off a dry shore into lake water
        if (lakeDistance(candX, candZ) >= 1.05 || isOnPierPlanks(candX, candZ)) {
          px = candX;
          pz = candZ;
          moved = true;
        } else {
          // Slide tangentially along the obstacle perimeter away from water
          const t1x = px - nz * push;
          const t1z = pz + nx * push;
          const t2x = px + nz * push;
          const t2z = pz - nx * push;
          if (lakeDistance(t1x, t1z) >= lakeDistance(t2x, t2z)) {
            px = t1x;
            pz = t1z;
          } else {
            px = t2x;
            pz = t2z;
          }
          moved = true;
        }
      }
    }
    if (!moved) break;
  }
  return { x: px, z: pz };
}

function segmentCrossesWater(a: Point2D, b: Point2D): boolean {
  for (let i = 1; i <= 7; i++) {
    const u = i / 8;
    const x = lerp(a.x, b.x, u);
    const z = lerp(a.z, b.z, u);
    if (lakeDistance(x, z) < 1.07 && !isOnPierPlanks(x, z)) return true;
  }
  return false;
}

function shortestGraphPath(startId: string, goalId: string): ValleyNode[] {
  const dist = new Map<string, number>();
  const prev = new Map<string, string>();
  const unvisited = new Set<string>(VALLEY_GRAPH.map(n => n.id));

  for (const id of unvisited) dist.set(id, Infinity);
  dist.set(startId, 0);

  while (unvisited.size > 0) {
    let bestId: string | null = null;
    let bestD = Infinity;
    for (const id of unvisited) {
      const d = dist.get(id) ?? Infinity;
      if (d < bestD) {
        bestD = d;
        bestId = id;
      }
    }
    if (!bestId || bestId === goalId || !Number.isFinite(bestD)) break;
    unvisited.delete(bestId);

    const curr = VALLEY_NODE_MAP.get(bestId)!;
    for (const nbId of curr.neighbors) {
      if (!unvisited.has(nbId)) continue;
      const nb = VALLEY_NODE_MAP.get(nbId)!;
      const alt = bestD + Math.hypot(nb.x - curr.x, nb.z - curr.z);
      if (alt < (dist.get(nbId) ?? Infinity)) {
        dist.set(nbId, alt);
        prev.set(nbId, bestId);
      }
    }
  }

  const chain: ValleyNode[] = [];
  let cursor: string | undefined = goalId;
  while (cursor) {
    const node = VALLEY_NODE_MAP.get(cursor);
    if (node) chain.push(node);
    if (cursor === startId) break;
    cursor = prev.get(cursor);
  }
  return chain.reverse();
}

/**
 * Plan a natural, dry-land scenic waypoint polyline from Maxie's LIVE position to any target chapter.
 * - Keeps pier entry/exit strictly centered on the wooden planks (never jumping sideways into Mirror Lake).
 * - Handles rapid mid-run rerouting seamlessly from any live coordinate in the valley.
 */
export function buildChapterTravelWaypoints(fromPos: Point2D, targetChapter: number): Point2D[] {
  const clamped = Math.max(0, Math.min(CHAPTER_NODE_IDS.length - 1, targetChapter));
  const goalId = CHAPTER_NODE_IDS[clamped];
  const goalNode = VALLEY_NODE_MAP.get(goalId)!;

  // Already essentially at destination
  if (Math.hypot(fromPos.x - goalNode.x, fromPos.z - goalNode.z) < 0.18) {
    return [{ x: fromPos.x, z: fromPos.z }, { x: goalNode.x, z: goalNode.z }];
  }

  // If Maxie is currently on the wooden pier planks, either finish walking to pierSpot or exit via pierEntry first
  let startId: string;
  if (isOnPierPlanks(fromPos.x, fromPos.z)) {
    if (goalId === 'pierSpot') {
      return [{ x: fromPos.x, z: fromPos.z }, { x: goalNode.x, z: goalNode.z }];
    }
    startId = 'pierEntry';
  } else {
    // Choose the nearest reachable dry-land graph node (excluding pierSpot so Maxie never cuts onto pier sideways)
    let bestId = 'southTrail';
    let bestScore = Infinity;
    for (const node of VALLEY_GRAPH) {
      if (node.id === 'pierSpot') continue;
      const d = Math.hypot(node.x - fromPos.x, node.z - fromPos.z);
      const penalty = segmentCrossesWater(fromPos, node) ? 100 : 0;
      if (d + penalty < bestScore) {
        bestScore = d + penalty;
        bestId = node.id;
      }
    }
    startId = bestId;
  }

  const graphNodes = shortestGraphPath(startId, goalId);
  const raw: Point2D[] = [{ x: fromPos.x, z: fromPos.z }];

  for (let i = 0; i < graphNodes.length; i++) {
    const pt = { x: graphNodes[i].x, z: graphNodes[i].z };
    const prev = raw[raw.length - 1];
    if (Math.hypot(pt.x - prev.x, pt.z - prev.z) < 0.25) continue;

    // Skip the first graph node if skipping straight to the second avoids an unnecessary tiny hook
    // (never skip pierEntry or campApproach so pier alignment & fire clearance stay exact)
    if (
      i === 0 &&
      graphNodes.length >= 2 &&
      graphNodes[0].id !== 'pierEntry' &&
      graphNodes[0].id !== 'campApproach' &&
      !isOnPierPlanks(fromPos.x, fromPos.z)
    ) {
      const nextPt = { x: graphNodes[1].x, z: graphNodes[1].z };
      if (!segmentCrossesWater(fromPos, nextPt)) {
        const dDirect = Math.hypot(nextPt.x - fromPos.x, nextPt.z - fromPos.z);
        const dVia = Math.hypot(pt.x - fromPos.x, pt.z - fromPos.z) + Math.hypot(nextPt.x - pt.x, nextPt.z - pt.z);
        if (dDirect <= dVia * 0.96) continue;
      }
    }
    raw.push(pt);
  }

  return raw;
}

export interface SampledTravelPath {
  points: Point2D[];
  cumLengths: number[];
  totalLength: number;
}

/**
 * Convert coarse waypoints into an arc-length parameterized smooth curve using Chaikin corner-cutting
 * followed by gentle obstacle-avoiding steering deflection around all solid world colliders.
 * Corner-cutting guarantees the smooth path stays strictly inside dry land and centered on pier planks.
 */
export function buildSmoothTravelPath(
  waypoints: Point2D[],
  obstacles: readonly CircleObstacle[] = STATIC_WORLD_OBSTACLES,
): SampledTravelPath {
  if (waypoints.length <= 1) {
    const p = waypoints[0] ?? { x: 0, z: 0 };
    return { points: [p], cumLengths: [0], totalLength: 0 };
  }

  const isPinnedPierPoint = (p: Point2D) =>
    isOnPierPlanks(p.x, p.z) || Math.hypot(p.x - PIER_ENTRY_2D.x, p.z - PIER_ENTRY_2D.z) < 0.35;

  // Two passes of Chaikin subdivision preserve endpoints and keep pier entry/planks strictly aligned
  let pts = waypoints.map(p => ({ x: p.x, z: p.z }));
  for (let pass = 0; pass < 2; pass++) {
    if (pts.length < 3) break;
    const next: Point2D[] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const pinA = i === 0 || isPinnedPierPoint(a);
      const pinB = i === pts.length - 2 || isPinnedPierPoint(b);
      if (pinA && pinB) {
        if (i > 0) next.push(a);
        if (i < pts.length - 2) next.push(b);
        continue;
      }
      if (pinA) {
        if (i > 0) next.push(a);
        next.push({ x: lerp(a.x, b.x, 0.72), z: lerp(a.z, b.z, 0.72) });
      } else if (pinB) {
        next.push({ x: lerp(a.x, b.x, 0.28), z: lerp(a.z, b.z, 0.28) });
        if (i < pts.length - 2) next.push(b);
      } else {
        next.push({ x: lerp(a.x, b.x, 0.25), z: lerp(a.z, b.z, 0.25) });
        next.push({ x: lerp(a.x, b.x, 0.75), z: lerp(a.z, b.z, 0.75) });
      }
    }
    next.push(pts[pts.length - 1]);
    pts = next.filter((p, idx) => idx === 0 || Math.hypot(p.x - next[idx - 1].x, p.z - next[idx - 1].z) > 1e-4);
  }

  // Dense uniform resampling so heading, obstacle steering, & arc-length lookups stay rock-steady
  let dense: Point2D[] = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const segLen = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(1, Math.ceil(segLen / 0.35));
    for (let s = 1; s <= steps; s++) {
      const u = s / steps;
      dense.push({ x: lerp(a.x, b.x, u), z: lerp(a.z, b.z, u) });
    }
  }

  // Gently deflect interior dry-land points around any solid obstacles, then relax curvature smoothly
  if (obstacles.length > 0 && dense.length > 2) {
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i < dense.length - 1; i++) {
        if (isPinnedPierPoint(dense[i])) continue;
        dense[i] = resolveObstacleAvoidance(dense[i].x, dense[i].z, obstacles, MAXIE_COLLIDER_RADIUS, 0.16);
      }
      const smoothed: Point2D[] = [dense[0]];
      for (let i = 1; i < dense.length - 1; i++) {
        if (isPinnedPierPoint(dense[i])) {
          smoothed.push(dense[i]);
          continue;
        }
        const rx = dense[i - 1].x * 0.22 + dense[i].x * 0.56 + dense[i + 1].x * 0.22;
        const rz = dense[i - 1].z * 0.22 + dense[i].z * 0.56 + dense[i + 1].z * 0.22;
        smoothed.push(resolveObstacleAvoidance(rx, rz, obstacles, MAXIE_COLLIDER_RADIUS, 0.14));
      }
      smoothed.push(dense[dense.length - 1]);
      dense = smoothed;
    }
  }

  const cumLengths: number[] = [0];
  let total = 0;
  for (let i = 1; i < dense.length; i++) {
    total += Math.hypot(dense[i].x - dense[i - 1].x, dense[i].z - dense[i - 1].z);
    cumLengths.push(total);
  }

  return { points: dense, cumLengths, totalLength: total };
}

/** Sample exact world position and forward tangent yaw at arc distance `s` along a smooth travel path. */
export function sampleTravelPathAt(
  path: SampledTravelPath,
  distance: number,
): { x: number; z: number; yaw: number } {
  const pts = path.points;
  const cum = path.cumLengths;
  if (pts.length === 0) return { x: 0, z: 0, yaw: 0 };
  if (pts.length === 1 || path.totalLength <= 1e-5) return { x: pts[0].x, z: pts[0].z, yaw: 0 };

  const d = Math.max(0, Math.min(path.totalLength, distance));
  let idx = 0;
  while (idx < cum.length - 2 && cum[idx + 1] < d) idx++;

  const segStart = cum[idx];
  const segEnd = cum[idx + 1];
  const frac = segEnd > segStart ? (d - segStart) / (segEnd - segStart) : 0;
  const x = lerp(pts[idx].x, pts[idx + 1].x, frac);
  const z = lerp(pts[idx].z, pts[idx + 1].z, frac);

  // Look slightly ahead (~0.65m) for organic canine gaze & steering without jitter
  const lookD = Math.min(path.totalLength, d + 0.65);
  let lIdx = idx;
  while (lIdx < cum.length - 2 && cum[lIdx + 1] < lookD) lIdx++;
  const lFrac = cum[lIdx + 1] > cum[lIdx] ? (lookD - cum[lIdx]) / (cum[lIdx + 1] - cum[lIdx]) : 0;
  const lx = lerp(pts[lIdx].x, pts[lIdx + 1].x, lFrac);
  const lz = lerp(pts[lIdx].z, pts[lIdx + 1].z, lFrac);

  let dx = lx - x;
  let dz = lz - z;
  if (Math.hypot(dx, dz) < 1e-4) {
    dx = pts[pts.length - 1].x - pts[Math.max(0, pts.length - 2)].x;
    dz = pts[pts.length - 1].z - pts[Math.max(0, pts.length - 2)].z;
  }
  return { x, z, yaw: Math.atan2(dx, dz) };
}

export interface TrailHurdle {
  id: string;
  kind: 'log' | 'stone';
  x: number;
  z: number;
  /** Orientation matching the trail direction (local +Z crosses the hurdle, local +X spans its width). */
  yaw: number;
  /** Width spanning across the dirt footpath (m). */
  length: number;
  /** Thickness along the trail crossing axis (m). */
  depth: number;
  /** Top height above groundHeightAt(x, z) that Maxie's leap arc cleanly clears (m). */
  height: number;
  /** Half horizontal span of the parabolic takeoff-to-landing arc (m). */
  jumpHalfSpan: number;
}

/** Dirt roads stay 100% clear of blocking hurdles so trails remain wide open and inviting. */
export const TRAIL_JUMP_HURDLES: readonly TrailHurdle[] = [];

export interface HurdleJumpState {
  active: boolean;
  hurdleId: string | null;
  /** Normalized ballistic arc progress 0 (takeoff) -> 0.5 (apex over hurdle) -> 1 (touchdown). */
  u: number;
  /** Smooth 0..1..0 airborne limb pose blend weight. */
  airWeight: number;
  /** Vertical ballistic lift above ground (m) guaranteeing crisp obstacle clearance. */
  liftY: number;
  /** Canine spine pitch delta (rad): negative lifts chest upward on takeoff, positive reaches downward on landing. */
  pitchDelta: number;
  /** Elastic touchdown compression (m) right after paws reconnect with the trail. */
  landingSquash: number;
}

const INACTIVE_JUMP: HurdleJumpState = {
  active: false,
  hurdleId: null,
  u: 0,
  airWeight: 0,
  liftY: 0,
  pitchDelta: 0,
  landingSquash: 0,
};

/**
 * Evaluate parabolic canine jump physics whenever Maxie runs across a low trail hurdle.
 * Uses constant-gravity ballistic arc `4 * peak * u * (1 - u)` so takeoff/landing height is C0/C1 smooth
 * and apex clears `hurdle.height` cleanly with realistic Husky tuck & elastic landing absorption.
 */
export function evaluateHurdleJump(
  x: number,
  z: number,
  moveYaw: number,
  speed: number,
  hurdles: readonly TrailHurdle[] = TRAIL_JUMP_HURDLES,
): HurdleJumpState {
  const speedFactor = Math.max(0, Math.min(1, (speed - 1.2) / 4.5));
  const moveSin = Math.sin(moveYaw);
  const moveCos = Math.cos(moveYaw);
  const landingWindow = 0.4;

  for (const h of hurdles) {
    const dx = x - h.x;
    const dz = z - h.z;
    const hSin = Math.sin(h.yaw);
    const hCos = Math.cos(h.yaw);

    // Local coordinates: alongCross runs perpendicular to log/stone (trail direction); lateral runs along width
    const alongCross = dx * hSin + dz * hCos;
    const lateral = dx * hCos - dz * hSin;

    if (Math.abs(lateral) > h.length * 0.56 + 0.34) continue;

    // Orient jump direction to match whichever way Maxie is running across the hurdle (Next OR Back)
    const dirDot = moveSin * hSin + moveCos * hCos;
    const signedPos = dirDot >= 0 ? alongCross : -alongCross;

    // Airborne parabolic arc: signedPos in [-jumpHalfSpan, +jumpHalfSpan]
    if (signedPos >= -h.jumpHalfSpan && signedPos <= h.jumpHalfSpan) {
      const u = (signedPos + h.jumpHalfSpan) / (2 * h.jumpHalfSpan);
      const parabola = 4 * u * (1 - u);
      const peakLift = h.height + 0.25 + 0.14 * speedFactor;
      const liftY = parabola * peakLift;
      const airWeight = Math.pow(Math.max(0, Math.sin(u * Math.PI)), 0.58);
      // Negative pitch = nose/chest UP on takeoff; positive pitch = forelegs reaching DOWN on descent
      const pitchDelta = -0.24 * Math.sin(u * Math.PI * 2);

      return {
        active: true,
        hurdleId: h.id,
        u,
        airWeight,
        liftY,
        pitchDelta,
        landingSquash: 0,
      };
    }

    // Brief elastic forelimb absorption cushion immediately past touchdown
    if (signedPos > h.jumpHalfSpan && signedPos <= h.jumpHalfSpan + landingWindow) {
      const lv = (signedPos - h.jumpHalfSpan) / landingWindow;
      const squashEnv = Math.sin(lv * Math.PI);
      const landingSquash = squashEnv * 0.052 * (0.55 + 0.45 * speedFactor);
      return {
        active: true,
        hurdleId: h.id,
        u: 1,
        airWeight: 0,
        liftY: 0,
        pitchDelta: squashEnv * 0.065,
        landingSquash,
      };
    }
  }

  return INACTIVE_JUMP;
}

/**
 * Compute authentic mid-air Siberian Husky limb angles across ballistic jump progress `u` (0..1):
 * - Forelimbs fold neatly tucked under chest over the hurdle, then reach gracefully forward for landing.
 * - Hindlimbs drive powerfully backward on takeoff, gather tucked high clearing the log, then open for touchdown.
 */
export function solveCanineJumpLeg(u: number, isFront: boolean): LegJointPose {
  const spec = isFront ? FRONT_LEG : HIND_LEG;
  const t = Math.max(0, Math.min(1, u));

  let a1: number;
  let a2: number;
  let a3: number;
  let pawW: number;

  if (isFront) {
    if (t < 0.55) {
      // Takeoff -> Apex: tuck forelegs cleanly up beneath white chest
      const s = smoothstep(t / 0.55);
      a1 = lerp(-0.32, -0.68, s);
      a2 = lerp(0.18, 0.62, s);
      a3 = lerp(0.55, 1.48, s);
      pawW = lerp(0.4, 1.65, s);
    } else {
      // Apex -> Descent: unfold forelegs forward to meet the landing turf smoothly
      const s = smoothstep((t - 0.55) / 0.45);
      a1 = lerp(-0.68, -0.44, s);
      a2 = lerp(0.62, -0.34, s);
      a3 = lerp(1.48, -0.26, s);
      pawW = lerp(1.65, 0.08, s);
    }
  } else {
    if (t < 0.34) {
      // Takeoff push-off: athletic hindlimb extension launching upward
      const s = smoothstep(t / 0.34);
      a1 = lerp(0.12, 0.52, s);
      a2 = lerp(0.62, 0.88, s);
      a3 = lerp(0.28, 0.66, s);
      pawW = lerp(0.2, 0.68, s);
    } else if (t < 0.76) {
      // Mid-air gather: pull stifles & hocks tightly upward beneath torso to clear the hurdle cleanly
      const s = smoothstep((t - 0.34) / 0.42);
      a1 = lerp(0.52, -0.96, s);
      a2 = lerp(0.88, 1.06, s);
      a3 = lerp(0.66, -0.58, s);
      pawW = lerp(0.68, 0.2, s);
    } else {
      // Descent prep: unfold hind legs ready to follow foreleg landing
      const s = smoothstep((t - 0.76) / 0.24);
      a1 = lerp(-0.96, -0.64, s);
      a2 = lerp(1.06, 0.18, s);
      a3 = lerp(-0.58, -0.28, s);
      pawW = lerp(0.2, 0.0, s);
    }
  }

  const { reach, fwdZ } = evaluateLimbKinematics(spec, a1, a2, a3);
  return {
    hipX: a1,
    kneeX: a2 - a1,
    ankleX: a3 - a2,
    pawX: pawW - a3,
    reach,
    fwdZ,
    inStance: false,
  };
}

export interface PinePlacement {
  id: string;
  x: number;
  y: number;
  z: number;
  s: number;
  rot: number;
  tint: number;
  trunkRadius: number;
}

export interface WildflowerPlacement {
  id: string;
  x: number;
  y: number;
  z: number;
  scale: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  colorIdx: number;
  radius: number;
}

/**
 * Deterministic, collision-free pine forest generator.
 * Guarantees zero overlap with water, dirt footpaths, ALL cross-valley travel corridors,
 * static landmarks, jumpable trail hurdles, camera sightlines, and neighboring pine canopies.
 */
export function generatePinePlacements(
  staticObstacles: readonly CircleObstacle[] = STATIC_WORLD_OBSTACLES,
  hurdles: readonly TrailHurdle[] = TRAIL_JUMP_HURDLES,
): PinePlacement[] {
  const rand = seededRand(7721);
  const placements: PinePlacement[] = [];

  const stageZones: readonly [number, number, number][] = [
    [-11.5, 6.2, 4.0],
    [-2.2, -3.5, 3.8],
    [11.2, -5.2, 4.6],
    [3.0, 9.5, 4.4],
    [-15.5, 10.6, 3.2],
    [-5.6, 1.0, 3.0],
    [7.4, -0.8, 3.2],
    [-0.8, 13.0, 3.2],
  ];

  for (let attempt = 0; attempt < 620 && placements.length < 68; attempt++) {
    const r = 4.6 + rand() * 22.5;
    const a = rand() * Math.PI * 2;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;

    if (lakeDistance(x, z) < 1.44) continue;
    if (distanceToTrail(x, z) < 2.25) continue;
    if (distanceToValleyCorridors(x, z) < 2.15) continue;

    let blocked = false;
    for (const [zx, zz, zr] of stageZones) {
      if (Math.hypot(x - zx, z - zz) < zr) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    for (const obs of staticObstacles) {
      if (Math.hypot(x - obs.x, z - obs.z) < obs.radius + 1.65) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    // Keep pines clear of Fox & Rabbit roaming clearings
    if (Math.hypot(x - FOX_ROAM_CENTER.x, z - FOX_ROAM_CENTER.z) < 1.85) continue;
    for (const rb of RABBIT_SPOTS) {
      if (Math.hypot(x - rb.x, z - rb.z) < 1.55) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    for (const h of hurdles) {
      if (Math.hypot(x - h.x, z - h.z) < 2.45) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    for (const p of placements) {
      if (Math.hypot(x - p.x, z - p.z) < 2.35) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    const y = groundHeightAt(x, z);
    if (y < WATER_LEVEL + 0.38 || y > 7.2) continue;

    const s = 0.86 + rand() * 0.4;
    placements.push({
      id: `pine-${placements.length}`,
      x,
      y,
      z,
      s,
      rot: rand() * Math.PI * 2,
      tint: rand(),
      trunkRadius: 0.24 * s,
    });
  }

  return placements;
}

/**
 * Deterministic, collision-free meadow & pine-ridge wildflower placement generator.
 * Excludes lake water, dirt trail, cross-valley travel corridors, all solid landmarks,
 * jumpable hurdles, pine trees, Maxie's stroll ellipse, and neighboring wildflowers.
 */
export function generateWildflowerPlacements(
  staticObstacles: readonly CircleObstacle[] = STATIC_WORLD_OBSTACLES,
  hurdles: readonly TrailHurdle[] = TRAIL_JUMP_HURDLES,
  pines: readonly PinePlacement[] = [],
): WildflowerPlacement[] {
  const rand = seededRand(9913);
  const placements: WildflowerPlacement[] = [];
  const targetCount = 44;

  for (let attempt = 0; attempt < 900 && placements.length < targetCount; attempt++) {
    const inMeadow = placements.length < 28;
    const cx = inMeadow ? 3.0 : -11.5;
    const cz = inMeadow ? 9.5 : 6.2;
    const r = 1.55 + rand() * 5.2;
    const a = rand() * Math.PI * 2;
    const x = cx + Math.cos(a) * r;
    const z = cz + Math.sin(a) * r;

    if (lakeDistance(x, z) < 1.36) continue;
    if (distanceToTrail(x, z) < 1.4) continue;
    if (distanceToValleyCorridors(x, z) < 1.15) continue;

    // Keep wildflowers framing Maxie's Pine Ridge stroll loop instead of sprouting inside her paws
    const ex = (x - -11.4) / 1.98;
    const ez = (z - 6.05) / 1.42;
    if (ex * ex + ez * ez < 1.0) continue;

    // Keep flowers clear of Meadow sitting spot & animal roaming clearings
    if (Math.hypot(x - MEADOW_SPOT_2D.x, z - MEADOW_SPOT_2D.z) < 0.95) continue;
    if (Math.hypot(x - FOX_ROAM_CENTER.x, z - FOX_ROAM_CENTER.z) < 1.25) continue;
    if (RABBIT_SPOTS.some(rb => Math.hypot(x - rb.x, z - rb.z) < 0.85)) continue;

    let blocked = false;
    for (const obs of staticObstacles) {
      if (Math.hypot(x - obs.x, z - obs.z) < obs.radius + 0.45) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    for (const h of hurdles) {
      if (Math.hypot(x - h.x, z - h.z) < 1.2) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    for (const p of pines) {
      if (Math.hypot(x - p.x, z - p.z) < 1.15) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    for (const f of placements) {
      if (Math.hypot(x - f.x, z - f.z) < 0.56) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    const y = groundHeightAt(x, z);
    if (y < WATER_LEVEL + 0.25) continue;

    placements.push({
      id: `flower-${placements.length}`,
      x,
      y,
      z,
      scale: 0.8 + rand() * 0.5,
      rotX: (rand() - 0.5) * 0.2,
      rotY: rand() * Math.PI * 2,
      rotZ: (rand() - 0.5) * 0.2,
      colorIdx: placements.length % 4,
      radius: 0.16,
    });
  }

  return placements;
}

export interface ShrubPlacement {
  id: string;
  x: number;
  y: number;
  z: number;
  scale: number;
  rotY: number;
  tint: number;
  radius: number;
}

/**
 * Deterministic, collision-free alpine shrub & fern tuft generator enriching valley slopes and forest edges
 * while staying strictly off the dirt road, travel corridors, water, landmarks, pines, and wildflowers.
 */
export function generateShrubPlacements(
  staticObstacles: readonly CircleObstacle[] = STATIC_WORLD_OBSTACLES,
  pines: readonly PinePlacement[] = [],
  flowers: readonly WildflowerPlacement[] = [],
): ShrubPlacement[] {
  const rand = seededRand(4327);
  const placements: ShrubPlacement[] = [];
  const targetCount = 42;

  for (let attempt = 0; attempt < 950 && placements.length < targetCount; attempt++) {
    const r = 4.2 + rand() * 19.5;
    const a = rand() * Math.PI * 2;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;

    if (lakeDistance(x, z) < 1.38) continue;
    if (distanceToTrail(x, z) < 1.55) continue;
    if (distanceToValleyCorridors(x, z) < 1.35) continue;

    // Keep clear of Pine Ridge stroll ellipse, Pier approach, Campfire, and Meadow spots
    const ex = (x - -11.4) / 2.25;
    const ez = (z - 6.05) / 1.7;
    if (ex * ex + ez * ez < 1.0) continue;
    if (Math.hypot(x - PIER_ENTRY_2D.x, z - PIER_ENTRY_2D.z) < 2.2) continue;
    if (Math.hypot(x - CAMP_SPOT_2D.x, z - CAMP_SPOT_2D.z) < 2.2) continue;
    if (Math.hypot(x - MEADOW_SPOT_2D.x, z - MEADOW_SPOT_2D.z) < 1.8) continue;
    if (Math.hypot(x - FOX_ROAM_CENTER.x, z - FOX_ROAM_CENTER.z) < 1.35) continue;

    let blocked = false;
    for (const rb of RABBIT_SPOTS) {
      if (Math.hypot(x - rb.x, z - rb.z) < 0.95) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;
    for (const obs of staticObstacles) {
      if (Math.hypot(x - obs.x, z - obs.z) < obs.radius + 0.72) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    for (const p of pines) {
      if (Math.hypot(x - p.x, z - p.z) < 1.38) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    for (const f of flowers) {
      if (Math.hypot(x - f.x, z - f.z) < 0.62) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    for (const sh of placements) {
      if (Math.hypot(x - sh.x, z - sh.z) < 1.25) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    const y = groundHeightAt(x, z);
    if (y < WATER_LEVEL + 0.3 || y > 5.4) continue;

    const scale = 0.78 + rand() * 0.56;
    placements.push({
      id: `shrub-${placements.length}`,
      x,
      y,
      z,
      scale,
      rotY: rand() * Math.PI * 2,
      tint: rand(),
      radius: 0.34 * scale,
    });
  }

  return placements;
}

export interface WildlifeSchedule {
  glidingBirds: boolean;
  perchedSongbirds: boolean;
  butterflies: boolean;
  leapingFish: boolean;
  lakesideFrog: boolean;
  lakeDucks: boolean;
  woodlandRabbits: boolean;
  perchedOwls: boolean;
  glidingOwl: boolean;
}

/**
 * Determine which charming small valley companions appear for each time of day and weather mood.
 */
export function resolveWildlifeSchedule(dayPhase: StoryDayPhase, weather: WeatherMood): WildlifeSchedule {
  const isStorm = weather === 'storm';
  const isWet = weather === 'rain' || weather === 'storm';

  if (dayPhase === 'night') {
    return {
      glidingBirds: false,
      perchedSongbirds: false,
      butterflies: false,
      leapingFish: false,
      lakesideFrog: !isStorm,
      lakeDucks: false,
      woodlandRabbits: false,
      perchedOwls: !isStorm,
      glidingOwl: !isWet,
    };
  }

  if (dayPhase === 'sunset') {
    return {
      glidingBirds: !isStorm,
      perchedSongbirds: false,
      butterflies: !isWet,
      leapingFish: !isStorm,
      lakesideFrog: !isStorm,
      lakeDucks: !isStorm,
      woodlandRabbits: !isWet,
      perchedOwls: !isStorm,
      glidingOwl: false,
    };
  }

  if (dayPhase === 'afternoon') {
    return {
      glidingBirds: !isStorm,
      perchedSongbirds: !isWet,
      butterflies: !isWet,
      leapingFish: !isStorm,
      lakesideFrog: !isStorm,
      lakeDucks: !isStorm,
      woodlandRabbits: !isWet,
      perchedOwls: false,
      glidingOwl: false,
    };
  }

  // Morning
  return {
    glidingBirds: !isStorm,
    perchedSongbirds: !isStorm,
    butterflies: !isWet,
    leapingFish: !isStorm,
    lakesideFrog: false,
    lakeDucks: !isStorm,
    woodlandRabbits: !isWet,
    perchedOwls: false,
    glidingOwl: false,
  };
}

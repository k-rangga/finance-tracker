/**
 * Pure biomechanics & wildlife-schedule helpers for Maxie's 3D Cycle Story.
 * Decoupled from Three.js so gait kinematics, stance continuity, and time-of-day
 * animal selection can be unit-tested deterministically with node:test.
 */

import type { WeatherMood } from '../../lib/atmosphere';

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
  L1: 0.205,
  L2: 0.215,
  L3: 0.088,
  pawSole: 0.036,
};

/** Hindlimb proportions: pelvis -> muscular thigh -> angled crus -> vertical metatarsus -> paw sole. */
export const HIND_LEG: LimbSpec = {
  hipY: -0.018,
  L1: 0.21,
  L2: 0.198,
  L3: 0.132,
  pawSole: 0.036,
};

/** Physical forward distance (m) covered per full 4-beat stride cycle so planted paws never skate. */
export const CANINE_STRIDE_LENGTH = 0.47;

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
    // Front leg world angles (touchdown -> mid-stance weight absorption -> push-off -> tucked swing)
    const tdA1 = -0.14;
    const tdA2 = -0.26;
    const tdA3 = -0.22;

    const poA1 = 0.52;
    const poA2 = 0.34;
    const poA3 = 0.28;

    if (inStance) {
      const u = p / stanceEnd;
      // Slight gentle mid-stance compression as chest weight rolls over the planted forelimb
      const compress = Math.sin(u * Math.PI);
      a1 = lerp(tdA1, poA1, u);
      a2 = lerp(tdA2, poA2, u) - 0.045 * compress;
      a3 = lerp(tdA3, poA3, u) - 0.14 * compress;
      // Pad remains flat against ground, rolling onto toes only at push-off
      const pushRoll = u > 0.8 ? smoothstep((u - 0.8) / 0.2) * 0.26 : 0;
      pawWorldX = pushRoll;
    } else {
      const v = (p - stanceEnd) / (1 - stanceEnd);
      const s = smoothstep(v);
      // Early-peaking fold lifts paw immediately after toe-off, then unfolds smoothly before touchdown
      const fold = Math.sin(Math.pow(v, 0.82) * Math.PI);
      a1 = lerp(poA1, tdA1, s) - 0.12 * fold;
      a2 = lerp(poA2, tdA2, s) + 0.72 * fold; // elbow bends backward (+)
      a3 = lerp(poA3, tdA3, s) + 1.18 * fold; // wrist curls cleanly beneath forearm
      pawWorldX = 0.26 * (1 - s) + 0.35 * fold;
    }
  } else {
    // Hind leg world angles (overtracking touchdown -> athletic hock stance -> hind drive -> Z-tucked swing)
    const tdA1 = -0.64;
    const tdA2 = 0.14;
    const tdA3 = -0.26;

    const poA1 = 0.02;
    const poA2 = 0.66;
    const poA3 = 0.36;

    if (inStance) {
      const u = p / stanceEnd;
      const compress = Math.sin(u * Math.PI);
      a1 = lerp(tdA1, poA1, u);
      // Maintain natural hock bow through mid-stance
      a2 = lerp(tdA2, poA2, u) + 0.08 * compress;
      a3 = lerp(tdA3, poA3, u) - 0.1 * compress;
      const pushRoll = u > 0.8 ? smoothstep((u - 0.8) / 0.2) * 0.28 : 0;
      pawWorldX = pushRoll;
    } else {
      const v = (p - stanceEnd) / (1 - stanceEnd);
      const s = smoothstep(v);
      const fold = Math.sin(Math.pow(v, 0.84) * Math.PI);
      // Thigh drives forward while crus tucks back and metatarsus folds forward cleanly to clear terrain
      a1 = lerp(poA1, tdA1, s) - 0.22 * fold;
      a2 = lerp(poA2, tdA2, s) + 0.64 * fold; // stifle folds back (+)
      a3 = lerp(poA3, tdA3, s) - 0.22 * fold; // hock flexes sharply forward (-) relative to crus!
      pawWorldX = 0.28 * (1 - s) + 0.18 * fold;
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

export interface WildlifeSchedule {
  glidingBirds: boolean;
  perchedSongbirds: boolean;
  butterflies: boolean;
  leapingFish: boolean;
  lakesideFrog: boolean;
  perchedOwls: boolean;
  glidingOwl: boolean;
}

/**
 * Determine which charming small valley companions appear for each time of day and weather mood.
 * - Morning: robin songbirds, gliding birds, leaping trout, warm butterflies (when dry).
 * - Afternoon: gliding birds, perched songbird, butterflies (when dry), leaping trout, sunbathing lakeside frog.
 * - Sunset: dusk gliding birds, golden-hour fish, lakeside frog, early perched tawny owl.
 * - Night: cozy perched owls watching the trail & campfire, silent moonlit gliding owl, night lakeside frog.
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
    perchedOwls: false,
    glidingOwl: false,
  };
}

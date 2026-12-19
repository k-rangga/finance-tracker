import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  buildTerrainGeometry,
  distanceToTrail,
  groundHeightAt,
  LAKE_CENTER_X,
  LAKE_CENTER_Z,
  lakeDistance,
  seededRand,
  WATER_LEVEL,
} from './terrain';
import { createStoryTextures, type StoryTextureSet } from './textures';
import type { WeatherMood } from '../../lib/atmosphere';
import { dayBackdropCss, resolveDayPhase, type DayPhase } from './dayPhase';
export { dayBackdropCss, resolveDayPhase, type DayPhase };
import {
  createAlpineDeer,
  createCampCat,
  createCampFairyLights,
  createCampMugs,
  createCampSquirrel,
  createDistantCabin,
  createDuckling,
  createFoxDen,
  createSoftCircleTexture,
  createSunCoronaTexture,
  createValleyFox,
  type AlpineDeerRig,
  type CampCatRig,
  type CampFairyLightsRig,
  type CampMugsRig,
  type CampSquirrelRig,
  type DistantCabinRig,
  type DucklingRig,
  type ValleyFoxRig,
} from './companions';
import {
  createAlpineBird,
  createBoulderCluster,
  createButterfly,
  createCampfire,
  createCampFirewoodStack,
  createCampLogBench,
  createCampTent,
  createDogTreat,
  createGlidingOwl,
  createLakeDuck,
  createLakeFish,
  createLakesideFrog,
  createMaxieHusky,
  createMeadowPlant,
  createMooredRowboat,
  createMossyStump,
  createPaydaySignpost,
  createPerchedOwl,
  createRusticFence,
  createSongbird,
  createTrailCairn,
  createTrailJumpLog,
  createTrailJumpStone,
  createTrailLantern,
  createWoodenPier,
  createWoodlandRabbit,
  type FishRig,
  type FrogRig,
  type LakeDuckRig,
  type LegRig,
  type MaxieRig,
  type OwlRig,
  type RabbitRig,
  type SongbirdRig,
  type WingedCreatureRig,
} from './models';
import {
  buildChapterTravelWaypoints,
  buildSmoothTravelPath,
  CAMP_BENCH_POS,
  CAMP_FAIRY_POLE_A,
  CAMP_FAIRY_POLE_B,
  CAMP_FIREWOOD_POS,
  CAMP_MUGS_POS,
  CANINE_RUN_STRIDE_LENGTH,
  CANINE_STRIDE_LENGTH,
  computeTreatChonkProfile,
  DEER_DOE_POS,
  DEER_FAWN_POS,
  DISTANT_CABIN_POS,
  evaluateHurdleJump,
  FOX_COLLIDER_RADIUS,
  FOX_DEN_POS,
  FOX_ROAM_CENTER,
  FOX_ROAM_RX,
  FOX_ROAM_RZ,
  FRONT_LEG,
  generatePinePlacements,
  generateShrubPlacements,
  generateWildflowerPlacements,
  HIND_LEG,
  LAKESIDE_REED_COORDS,
  MAXIE_COLLIDER_RADIUS,
  MEADOW_LANTERN_POS,
  neutralStandPose,
  OVERFED_FLOAT_TREATS,
  PINE_RIDGE_CAIRN_COORDS,
  projectOntoPier,
  RABBIT_SPOTS,
  resolveObstacleAvoidance,
  resolveWildlifeSchedule,
  RIDGE_ARRIVAL_THETA,
  RIDGE_LANTERN_POS,
  RIDGE_LOOP_RX,
  RIDGE_LOOP_RZ,
  sampleTravelPathAt,
  solveCanineGaitLeg,
  solveCanineJumpLeg,
  solveCanineWalkLeg,
  STATIC_WORLD_OBSTACLES,
  TRAIL_JUMP_HURDLES,
  VALLEY_BOULDER_PLACEMENTS,
  VALLEY_FENCE_PLACEMENTS,
  VALLEY_STUMP_PLACEMENTS,
  type CircleObstacle,
  type LegJointPose,
  type PinePlacement,
  type SampledTravelPath,
  type WildflowerPlacement,
} from './kinematics';

export type MaxieReactionType = 'happyHop' | 'playBow' | 'happySpin' | 'headTilt' | 'pawShake';
export type StoryWorldTapKind =
  | 'campfire'
  | 'lake'
  | 'bellyRub'
  | 'fox'
  | 'cat'
  | 'deer'
  | 'ducks'
  | 'plant'
  | 'lantern'
  | 'boat';

const ALL_REACTIONS: MaxieReactionType[] = ['happyHop', 'playBow', 'happySpin', 'headTilt', 'pawShake'];

export interface StorySceneConfig {
  zeroDays: number;
  plantStage: number;
  plantWilted: boolean;
  isChristmas: boolean;
  dayPhase: DayPhase;
  weather: WeatherMood;
  initialChapter: number;
  reducedMotion: boolean;
  /** True when user hit their cycle savings target — bathes camp embers in warm golden boost. */
  savingsMet?: boolean;
  /** When true, compiles shaders and renders 1 warmup frame without starting the RAF loop (used during boot preload). */
  paused?: boolean;
  onPetMaxie?: (reaction: MaxieReactionType) => void;
  onWorldTap?: (kind: StoryWorldTapKind) => void;
  onReady?: () => void;
}

export interface StorySceneCreateOptions {
  signal?: AbortSignal;
  onProgress?: (progress: number) => void;
}

interface ChapterCamera {
  camPos: THREE.Vector3;
  target: THREE.Vector3;
  /** Subtle warm chapter tint blended softly onto daytime fog/horizon (0..1 weight). */
  skyTint: THREE.Color;
  skyTintWeight: number;
  fireBoost: number;
  lanternBoost: number;
}

interface DayLighting {
  skyColor: THREE.Color;
  skyMid: THREE.Color;
  skyZenith: THREE.Color;
  fogDensity: number;
  envIntensity: number;
  exposure: number;
  waterColor: string;
  sunPos: THREE.Vector3;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  starOpacity: number;
  moonOpacity: number;
  sunOrbOpacity: number;
  fireBase: number;
  lanternBase: number;
  trailLanternBase: number;
  moteColor: THREE.Color;
}

const DAY_LIGHTING: Record<DayPhase, DayLighting> = {
  morning: {
    skyColor: new THREE.Color('#dfc2a6'),
    skyMid: new THREE.Color('#c8baa8'),
    skyZenith: new THREE.Color('#8ea5b4'),
    fogDensity: 0.0145,
    envIntensity: 0.76,
    exposure: 1.04,
    waterColor: '#436e78',
    sunPos: new THREE.Vector3(18, 12.5, -12),
    sunColor: new THREE.Color('#ffe1b5'),
    sunIntensity: 2.15,
    hemiSky: new THREE.Color('#ebd7c1'),
    hemiGround: new THREE.Color('#6a5846'),
    hemiIntensity: 1.0,
    starOpacity: 0.0,
    moonOpacity: 0.0,
    sunOrbOpacity: 0.9,
    fireBase: 1.4,
    lanternBase: 0.9,
    trailLanternBase: 0.0,
    moteColor: new THREE.Color('#fff2cf'),
  },
  afternoon: {
    skyColor: new THREE.Color('#cfcbb8'),
    skyMid: new THREE.Color('#a4bac6'),
    skyZenith: new THREE.Color('#6f93ad'),
    fogDensity: 0.0138,
    envIntensity: 0.86,
    exposure: 1.04,
    waterColor: '#3f6d79',
    sunPos: new THREE.Vector3(12, 19, 10),
    sunColor: new THREE.Color('#fff1d4'),
    sunIntensity: 2.1,
    hemiSky: new THREE.Color('#dde2d2'),
    hemiGround: new THREE.Color('#685c4a'),
    hemiIntensity: 1.02,
    starOpacity: 0.0,
    moonOpacity: 0.0,
    sunOrbOpacity: 0.85,
    fireBase: 1.2,
    lanternBase: 0.8,
    trailLanternBase: 0.0,
    moteColor: new THREE.Color('#fff4d6'),
  },
  sunset: {
    skyColor: new THREE.Color('#d8936a'),
    skyMid: new THREE.Color('#9c6b6b'),
    skyZenith: new THREE.Color('#444c6b'),
    fogDensity: 0.016,
    envIntensity: 0.48,
    exposure: 1.0,
    waterColor: '#345060',
    sunPos: new THREE.Vector3(-19, 8.5, 5),
    sunColor: new THREE.Color('#ffc488'),
    sunIntensity: 2.15,
    hemiSky: new THREE.Color('#e8b590'),
    hemiGround: new THREE.Color('#573f2f'),
    hemiIntensity: 0.84,
    starOpacity: 0.22,
    moonOpacity: 0.24,
    sunOrbOpacity: 0.95,
    fireBase: 3.8,
    lanternBase: 2.4,
    trailLanternBase: 1.4,
    moteColor: new THREE.Color('#ffdfa0'),
  },
  night: {
    skyColor: new THREE.Color('#131c30'),
    skyMid: new THREE.Color('#091022'),
    skyZenith: new THREE.Color('#040712'),
    fogDensity: 0.0215,
    envIntensity: 0.12,
    exposure: 0.94,
    waterColor: '#142336',
    sunPos: new THREE.Vector3(-15, 19, -18),
    sunColor: new THREE.Color('#8eb4ea'),
    sunIntensity: 0.42,
    hemiSky: new THREE.Color('#1c2c4c'),
    hemiGround: new THREE.Color('#0f0d12'),
    hemiIntensity: 0.28,
    starOpacity: 0.96,
    moonOpacity: 0.98,
    sunOrbOpacity: 0.0,
    fireBase: 10.5,
    lanternBase: 6.4,
    trailLanternBase: 4.8,
    moteColor: new THREE.Color('#ffd072'),
  },
};

const CHAPTER_CAMERAS: ChapterCamera[] = [
  // 0: Pine Ridge (Your Rhythm)
  {
    camPos: new THREE.Vector3(-16.1, 4.95, 11.2),
    target: new THREE.Vector3(-11.2, 2.0, 5.8),
    skyTint: new THREE.Color('#d8c1a8'),
    skyTintWeight: 0.14,
    fireBoost: 0.0,
    lanternBoost: 0.0,
  },
  // 1: Mirror Lake (Your Favorites)
  {
    camPos: new THREE.Vector3(-6.0, 3.3, 1.25),
    target: new THREE.Vector3(0.1, 0.35, -3.75),
    skyTint: new THREE.Color('#b8c6be'),
    skyTintWeight: 0.16,
    fireBoost: 0.0,
    lanternBoost: 1.4,
  },
  // 2: Campfire (Your Path Ahead)
  {
    camPos: new THREE.Vector3(7.15, 4.35, -0.6),
    target: new THREE.Vector3(11.35, 2.3, -4.85),
    skyTint: new THREE.Color('#8e6e58'),
    skyTintWeight: 0.14,
    fireBoost: 2.4,
    lanternBoost: 0.8,
  },
  // 3: Meadow (Daily Check-In)
  {
    camPos: new THREE.Vector3(-1.25, 3.75, 13.6),
    target: new THREE.Vector3(3.1, 1.85, 9.2),
    skyTint: new THREE.Color('#dfb089'),
    skyTintWeight: 0.16,
    fireBoost: 0.4,
    lanternBoost: 0.4,
  },
];

interface MoteParticle {
  baseX: number;
  baseY: number;
  baseZ: number;
  phase: number;
  speed: number;
  amp: number;
  scale: number;
  isCampEmber: boolean;
}

interface CloudCluster {
  group: THREE.Group;
  angle: number;
  radius: number;
  baseY: number;
  speed: number;
  bobPhase: number;
}

interface PrecipDrop {
  ox: number;
  oy: number;
  oz: number;
  speed: number;
  phase: number;
  scale: number;
}

interface SmokePuff {
  phase: number;
  speed: number;
  driftX: number;
  driftZ: number;
}

interface BirdFlight {
  rig: WingedCreatureRig;
  cx: number;
  cz: number;
  rx: number;
  rz: number;
  baseY: number;
  speed: number;
  phase: number;
  flapSpeed: number;
}

interface ButterflyFlight {
  rig: WingedCreatureRig;
  cx: number;
  cz: number;
  radius: number;
  baseY: number;
  speed: number;
  phase: number;
}

interface PerchedOwlAnim {
  rig: OwlRig;
  baseYaw: number;
  phase: number;
}

interface FrogAnim {
  rig: FrogRig;
  padIndex: number;
  phase: number;
}

interface FishLeapAnim {
  rig: FishRig;
  ripple: THREE.Mesh;
  rippleMat: THREE.MeshBasicMaterial;
  x: number;
  z: number;
  yaw: number;
  period: number;
  phase: number;
  arcLen: number;
  arcHeight: number;
}

interface SongbirdAnim {
  rig: SongbirdRig;
  baseX: number;
  baseY: number;
  baseZ: number;
  baseYaw: number;
  phase: number;
}

interface LilyPadAnim {
  group: THREE.Group;
  baseY: number;
  phase: number;
}

interface LakeDuckAnim {
  rig: LakeDuckRig;
  cx: number;
  cz: number;
  rx: number;
  rz: number;
  speed: number;
  phase: number;
}

interface RabbitAnim {
  rig: RabbitRig;
  baseX: number;
  baseY: number;
  baseZ: number;
  baseYaw: number;
  phase: number;
  rx: number;
  rz: number;
}

/** Detect software WebGL renderers (SwiftShader / llvmpipe / Mesa) on an active context (avoids throwaway contexts). */
function isSoftwareWebGLContext(gl: WebGLRenderingContext | WebGL2RenderingContext | null): boolean {
  if (!gl) return true;
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = String(
      ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    );
    return /swiftshader|llvmpipe|softpipe|mesa offscreen|angle.*swiftshader/i.test(rendererStr);
  } catch {
    return false;
  }
}

/** Yield back to the browser paint + event loop so taps, Close button, and animations stay 100% responsive. */
function yieldToBrowser(): Promise<void> {
  return new Promise(resolve => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const fallback = typeof setTimeout === 'function' ? setTimeout(finish, 40) : null;
    const clearFallbackAndResolve = () => {
      if (fallback !== null && typeof clearTimeout === 'function') clearTimeout(fallback);
      if (typeof setTimeout === 'function') setTimeout(finish, 0);
      else finish();
    };
    if (typeof requestAnimationFrame === 'function' && (typeof document === 'undefined' || document.visibilityState !== 'hidden')) {
      requestAnimationFrame(clearFallbackAndResolve);
    } else if (typeof setTimeout === 'function') {
      if (fallback !== null && typeof clearTimeout === 'function') clearTimeout(fallback);
      setTimeout(finish, 0);
    } else {
      finish();
    }
  });
}

function createSoftMistTexture(): THREE.CanvasTexture | null {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
    g.addColorStop(0, 'rgba(244, 248, 255, 0.9)');
    g.addColorStop(0.55, 'rgba(235, 244, 255, 0.35)');
    g.addColorStop(1, 'rgba(235, 244, 255, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  } catch {
    return null;
  }
}

export class CycleStoryScene {
  private container: HTMLElement;
  private config: StorySceneConfig;
  private isSoftwareGl: boolean;
  private isCompactDevice: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private textures!: StoryTextureSet;

  // Lights & Atmosphere
  private sunLight: THREE.DirectionalLight;
  private baseSunIntensity = 2.0;
  private fireLight!: THREE.PointLight;
  private lanternLight!: THREE.PointLight;
  private trailLanternLights: THREE.PointLight[] = [];
  private trailLanternMats: THREE.MeshStandardMaterial[] = [];
  private lanternPivots: THREE.Group[] = [];
  private fog: THREE.FogExp2;
  private starMat!: THREE.PointsMaterial;
  private starSpriteTex: THREE.CanvasTexture | null = null;
  private sunCoronaTex: THREE.CanvasTexture | null = null;
  private dustSpriteTex: THREE.CanvasTexture | null = null;
  private waterUniforms = {
    uTime: { value: 0 },
    uAmp: { value: 0.018 },
    uFoamColor: { value: new THREE.Color('#dbe8ec') },
  };
  private windUniforms = { uTime: { value: 0 }, uWind: { value: 1.0 } };

  // Living Weather & Scenery
  private clouds: CloudCluster[] = [];
  private precipMesh: THREE.InstancedMesh | null = null;
  private precipDrops: PrecipDrop[] = [];
  private precipKind: 'none' | 'rain' | 'snow' = 'none';
  private smokeMesh!: THREE.InstancedMesh;
  private smokePuffs: SmokePuff[] = [];
  private fireOrigin = new THREE.Vector3();
  private lilyPads: LilyPadAnim[] = [];
  private birds: BirdFlight[] = [];
  private butterflies: ButterflyFlight[] = [];
  private perchedOwls: PerchedOwlAnim[] = [];
  private glidingOwl: BirdFlight | null = null;
  private lakesideFrog: FrogAnim | null = null;
  private leapingFish: FishLeapAnim[] = [];
  private songbirds: SongbirdAnim[] = [];
  private mooredBoat: THREE.Group | null = null;
  private lakeDucks: LakeDuckAnim[] = [];
  private rabbits: RabbitAnim[] = [];
  private shootingStar: THREE.Line | null = null;
  private shootingStarMat: THREE.LineBasicMaterial | null = null;
  private nextMeteorAt = 6.5;
  private meteorAge = -1;
  private meteorStart = new THREE.Vector3();
  private meteorDir = new THREE.Vector3();

  // Hero animated subjects
  private maxie!: MaxieRig;
  private flames!: THREE.Mesh[];
  private emberMat!: THREE.MeshStandardMaterial;
  private tentInteriorMat!: THREE.MeshStandardMaterial;
  private lanternGlowMat!: THREE.MeshStandardMaterial;
  private meadowPlant!: THREE.Group;
  private cairnGroup!: THREE.Group;
  private worldObstacles: CircleObstacle[] = [];

  // Instanced motes & celebration burst sparks
  private moteMesh!: THREE.InstancedMesh;
  private motes: MoteParticle[] = [];
  private sparkMesh!: THREE.InstancedMesh;
  private sparkMat!: THREE.MeshBasicMaterial;
  private sparkOrigins: THREE.Vector3[] = [];
  private sparkVels: THREE.Vector3[] = [];
  private sparkLife = 0;

  // Interactive tossed dog treat biscuit, natural catch-chew-swallow & body fattening / low-float state
  private treatMesh!: THREE.Group;
  private treatState: 'idle' | 'flight' | 'chew' | 'swallow' = 'idle';
  private treatTimer = 0;
  private readonly treatFlightDuration = 0.72;
  private readonly treatChewDuration = 1.05;
  private readonly treatSwallowDuration = 0.45;
  private treatStart = new THREE.Vector3();
  private treatEnd = new THREE.Vector3();
  private treatLivePos = new THREE.Vector3();
  private treatCount = 0;
  private smoothChonk = 0;
  private floatBlend = 0;
  private overfedStruggleTimer = 0;

  // State, camera glide & varied Maxie reactions
  private chapter: number;
  private cameraAutoGlide = true;
  private reactionTimer = 0;
  private reactionDuration = 1.45;
  private activeReaction: MaxieReactionType = 'happyHop';
  private reactionDeck: MaxieReactionType[] = [];
  private lastReaction: MaxieReactionType | null = null;
  private reactionTiltSign = 1;
  private walkPhase = 0;
  private walkTheta = 0;
  private walkPauseBlend = 1;
  private travelPath: SampledTravelPath | null = null;
  private travelDist = 0;
  private travelSpeed = 0;
  private travelRunBlend = 0;
  private travelYaw = 0.7;
  private travelTurnBank = 0;
  private travelCamStartPos = new THREE.Vector3();
  private travelCamStartTarget = new THREE.Vector3();
  private sitBlend = 0;
  private lastFrameMs = 0;
  private elapsed = 0;
  private paused = false;
  private disposed = false;
  private rafId: number | null = null;
  private timeoutId: number | null = null;
  private resizeObserver: ResizeObserver;
  private isPortrait = false;

  // Ambient liveliness (water ripples, morning/sunset lake mist, snout breath puffs) & world landmarks
  private waterRipples: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; age: number; maxAge: number; maxScale: number }[] = [];
  private lakeMist: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; baseX: number; baseZ: number; phase: number; speed: number }[] = [];
  private mistTex: THREE.CanvasTexture | null = null;
  private breathPuffs: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; age: number; velY: number; velFwd: number }[] = [];
  private breathCooldown = 1.6;
  private rainRippleCooldown = 0.35;
  private campfireStokeTimer = 0;
  private bellyBounceTimer = 0;
  private smoothedGazeYaw = 0;
  private campfireHitProxy!: THREE.Mesh;
  private lakeHitProxy!: THREE.Mesh;

  // Maxie realistic blinking, ear flicks & paw dust puffs
  private maxieNextBlinkAt = 2.9;
  private maxieBlinkTimer = 0;
  private maxieNextEarFlickAt = 3.4;
  private maxieEarFlickTimer = 0;
  private maxieEarFlickSide = 1;
  private pawDustPuffs: { sprite: THREE.Sprite; mat: THREE.SpriteMaterial; age: number; vx: number; vy: number; vz: number }[] = [];
  private pawDustCooldown = 0;

  // Drifting valley dandelion seeds / petals / snow flurries
  private breezeMesh: THREE.InstancedMesh | null = null;
  private breezeSpecs: { x: number; y: number; z: number; phase: number; speed: number; scale: number }[] = [];

  // Companions & lived-in valley props
  private valleyFox!: ValleyFoxRig;
  private foxPos = new THREE.Vector3();
  private foxYaw = 0;
  private foxWalkPhase = 0;
  private foxSitBlend = 0;
  private foxReactTimer = 0;
  private campCat!: CampCatRig;
  private catReactTimer = 0;
  private alpineDoe!: AlpineDeerRig;
  private alpineFawn!: AlpineDeerRig;
  private deerReactTimer = 0;
  private ducklings: { rig: DucklingRig; phaseOffset: number }[] = [];
  private ducksHitProxy: THREE.Mesh | null = null;
  private ducksReactTimer = 0;
  private campSquirrel!: CampSquirrelRig;
  private campMugs!: CampMugsRig;
  private campFairyLights!: CampFairyLightsRig;
  private distantCabin!: DistantCabinRig;
  private benchGroup!: THREE.Group;
  private firewoodGroup!: THREE.Group;
  private plantHitProxy!: THREE.Mesh;
  private plantRustleTimer = 0;
  private lanternHitProxy!: THREE.Mesh;
  private lanternTapTimer = 0;
  private pierLanternWorldPos = new THREE.Vector3();
  private boatHitProxy!: THREE.Mesh;
  private boatRockTimer = 0;

  // Pointer picking for petting Maxie & world landmarks
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private downPos = { x: 0, y: 0 };
  private onPointerDownBound?: (e: PointerEvent) => void;
  private onPointerUpBound?: (e: PointerEvent) => void;
  private onPointerMoveBound?: (e: PointerEvent) => void;
  private pointerListenersAttached = false;

  // Pre-allocated scratch math objects (zero GC in loop)
  private tmpObj = new THREE.Object3D();
  private tmpVec = new THREE.Vector3();
  private tmpDir = new THREE.Vector3();
  private breathAnchorPos = new THREE.Vector3();
  private desiredCamPos = new THREE.Vector3();
  private desiredTarget = new THREE.Vector3();
  private desiredSky = new THREE.Color();
  private pierMaxiePos = new THREE.Vector3();
  private pierMaxieYaw = 0;
  private campPos = new THREE.Vector3();
  private meadowPos = new THREE.Vector3();

  constructor(container: HTMLElement, config: StorySceneConfig, deferInit = false) {
    this.container = container;
    this.config = config;
    this.chapter = Math.max(0, Math.min(CHAPTER_CAMERAS.length - 1, config.initialChapter));

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    this.isPortrait = width / height < 0.85;
    this.isCompactDevice = width < 760 || (typeof window !== 'undefined' && window.innerWidth < 760);

    const day = DAY_LIGHTING[config.dayPhase];
    const chCam = CHAPTER_CAMERAS[this.chapter];

    // 1. Renderer setup with warm ACES tone mapping + single-context software WebGL guard
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.isSoftwareGl = isSoftwareWebGLContext(this.renderer.getContext());
    const maxDpr = this.isCompactDevice ? 1.5 : 1.75;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 0.75 : Math.min(window.devicePixelRatio || 1, maxDpr));
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = day.exposure;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    if (!this.isSoftwareGl) {
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    container.appendChild(this.renderer.domElement);

    // 2. Scene & Fog scaled to actual time of day
    this.computeChapterSky(day, chCam, this.desiredSky);

    this.scene = new THREE.Scene();
    this.scene.background = this.desiredSky.clone();
    this.fog = new THREE.FogExp2(this.desiredSky.getHex(), day.fogDensity);
    this.scene.fog = this.fog;

    // 3. Camera & OrbitControls (responsive portrait mobile framing)
    this.camera = new THREE.PerspectiveCamera(this.isPortrait ? 50 : 44, width / height, 0.15, 140);
    this.computeFraming(chCam, this.desiredCamPos, this.desiredTarget);
    this.camera.position.copy(this.desiredCamPos);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(this.desiredTarget);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.06;
    this.controls.enablePan = false;
    this.controls.minDistance = 2.8;
    this.controls.maxDistance = 22;
    this.controls.maxPolarAngle = Math.PI * 0.465;
    this.controls.minPolarAngle = 0.24;
    this.controls.addEventListener('start', () => {
      this.cameraAutoGlide = false;
    });
    this.controls.update();

    // 4. Warm daytime-matched lights (512px on compact screens, 1024px on desktop)
    this.baseSunIntensity = day.sunIntensity;
    this.sunLight = new THREE.DirectionalLight(day.sunColor, day.sunIntensity);
    this.sunLight.position.copy(day.sunPos);
    this.sunLight.target.position.copy(chCam.target);
    this.sunLight.castShadow = !this.isSoftwareGl;
    if (!this.isSoftwareGl) {
      const shadowSize = this.isCompactDevice ? 512 : 1024;
      this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
      this.sunLight.shadow.camera.near = 2;
      this.sunLight.shadow.camera.far = 52;
      const d = 14;
      this.sunLight.shadow.camera.left = -d;
      this.sunLight.shadow.camera.right = d;
      this.sunLight.shadow.camera.top = d;
      this.sunLight.shadow.camera.bottom = -d;
      this.sunLight.shadow.bias = -0.0005;
      this.sunLight.shadow.normalBias = 0.025;
    }
    this.scene.add(this.sunLight, this.sunLight.target);

    const hemiIntensity = (this.isCompactDevice || this.isSoftwareGl) ? day.hemiIntensity * 1.24 : day.hemiIntensity;
    const hemiLight = new THREE.HemisphereLight(day.hemiSky, day.hemiGround, hemiIntensity);
    this.scene.add(hemiLight);

    // 5. Responsive ResizeObserver
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    if (deferInit) {
      return;
    }

    this.initEnvironmentAndTextures(day);
    this.initTerrainAndAtmosphere(day);
    const { pinePlacements, flowerPlacements } = this.initForestAndFoliage();
    this.initGroundAndProps(pinePlacements, flowerPlacements);
    this.initLandmarksAndWildlife(day, chCam);
    this.initCharactersAndInteraction(day);
    this.finalizeSync();
  }

  /** Build the 3D valley progressively using a 12ms frame budget so fast devices open rapidly while slower phones stay 100% clickable. */
  public static async createAsync(
    container: HTMLElement,
    config: StorySceneConfig,
    opts?: StorySceneCreateOptions,
  ): Promise<CycleStoryScene | null> {
    if (opts?.signal?.aborted) return null;
    const scene = new CycleStoryScene(container, config, true);
    try {
      const aborted = () => Boolean(opts?.signal?.aborted || scene.disposed);
      const day = DAY_LIGHTING[config.dayPhase];
      const chCam = CHAPTER_CAMERAS[scene.chapter];
      let sliceStart = performance.now();

      const maybeYield = async (force = false): Promise<boolean> => {
        if (force || performance.now() - sliceStart >= 12) {
          await yieldToBrowser();
          sliceStart = performance.now();
        }
        return aborted();
      };

      opts?.onProgress?.(0.12);
      if (await maybeYield(true)) {
        scene.dispose();
        return null;
      }

      scene.initEnvironmentAndTextures(day);
      opts?.onProgress?.(0.26);
      if (await maybeYield()) {
        scene.dispose();
        return null;
      }

      scene.initTerrainAndAtmosphere(day);
      opts?.onProgress?.(0.42);
      if (await maybeYield()) {
        scene.dispose();
        return null;
      }

      const { pinePlacements, flowerPlacements } = scene.initForestAndFoliage();
      opts?.onProgress?.(0.56);
      if (await maybeYield()) {
        scene.dispose();
        return null;
      }

      scene.initGroundAndProps(pinePlacements, flowerPlacements);
      opts?.onProgress?.(0.7);
      if (await maybeYield()) {
        scene.dispose();
        return null;
      }

      scene.initLandmarksAndWildlife(day, chCam);
      opts?.onProgress?.(0.82);
      if (await maybeYield()) {
        scene.dispose();
        return null;
      }

      scene.initCharactersAndInteraction(day);
      opts?.onProgress?.(0.92);
      if (await maybeYield(true)) {
        scene.dispose();
        return null;
      }

      await scene.finalizeAsync(opts?.signal);
      if (aborted()) {
        scene.dispose();
        return null;
      }

      opts?.onProgress?.(1);
      scene.config.onReady?.();
      if (!scene.paused) {
        scene.scheduleNextFrame();
      }
      return scene;
    } catch (err) {
      scene.dispose();
      throw err;
    }
  }

  private initEnvironmentAndTextures(day: DayLighting) {
    if (!this.isCompactDevice && !this.isSoftwareGl) {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const roomEnv = new RoomEnvironment();
      this.envRT = pmrem.fromScene(roomEnv, 0.04);
      this.scene.environment = this.envRT.texture;
      this.scene.environmentIntensity = day.envIntensity;
      roomEnv.dispose();
      pmrem.dispose();
    } else {
      // Skip 6-face PMREM cubemap bake on compact/mobile & software GL; use a fast warm bounce fill light instead.
      const fillLight = new THREE.DirectionalLight(day.hemiSky, day.envIntensity * 0.65);
      fillLight.position.set(-day.sunPos.x * 0.6, 9, -day.sunPos.z * 0.6);
      this.scene.add(fillLight);
    }

    this.textures = createStoryTextures(this.renderer, this.isCompactDevice);
  }

  private initTerrainAndAtmosphere(day: DayLighting) {
    this.buildTerrainAndLake(day);
    this.starMat = this.buildSkyAndStars(day);
    this.buildDriftingClouds(day);
    this.buildPrecipitation();
  }

  private initForestAndFoliage(): { pinePlacements: PinePlacement[]; flowerPlacements: WildflowerPlacement[] } {
    const pinePlacements = this.buildInstancedPineForest();
    this.worldObstacles = [
      ...STATIC_WORLD_OBSTACLES,
      ...pinePlacements.map(p => ({
        id: p.id,
        x: p.x,
        z: p.z,
        radius: p.trunkRadius,
        kind: 'tree' as const,
      })),
    ];
    const flowerPlacements = this.buildInstancedWildflowers(pinePlacements);
    return { pinePlacements, flowerPlacements };
  }

  private initGroundAndProps(pinePlacements: readonly PinePlacement[], flowerPlacements: readonly WildflowerPlacement[]) {
    this.buildInstancedShrubs(pinePlacements, flowerPlacements);
    this.buildInstancedGrassAndPebbles();
    this.buildBreezeSeeds();
    this.buildValleyProps();
    this.buildLakesideReeds();
    this.buildTrailJumpHurdles();
  }

  private initLandmarksAndWildlife(day: DayLighting, chCam: ChapterCamera) {
    const landmarks = this.buildLandmarks(day, chCam);
    this.flames = landmarks.flames;
    this.emberMat = landmarks.emberMat;
    this.tentInteriorMat = landmarks.tentInteriorMat;
    this.lanternGlowMat = landmarks.lanternGlowMat;
    this.meadowPlant = landmarks.meadowPlant;
    this.cairnGroup = landmarks.cairnGroup;
    this.fireLight = landmarks.fireLight;
    this.lanternLight = landmarks.lanternLight;
    this.trailLanternLights = landmarks.trailLanternLights;
    this.trailLanternMats = landmarks.trailLanternMats;
    this.lanternPivots = landmarks.lanternPivots;
    this.benchGroup = landmarks.benchGroup;

    this.smokeMesh = this.buildCampfireSmoke();
    this.buildLivingWildlife();
    this.buildWorldLivelinessAndProxies();
  }

  private initCharactersAndInteraction(day: DayLighting) {
    // Articulated Maxie Husky with blended fur coat & 4-joint canine legs
    this.maxie = createMaxieHusky(this.textures, this.config.isChristmas);
    this.maxie.root.rotation.order = 'YXZ';
    this.scene.add(this.maxie.root);
    this.snapMaxieToChapter(this.chapter);

    // Valley Companions (Fox Den + Roaming Fox, Camp Cat, Doe & Fawn, Ducklings, Squirrel) & Lived-in Props
    this.buildCompanionsAndLivedInProps(this.config.dayPhase === 'night');

    // Calm Atmospheric Motes / Fireflies & Joy Spark Burst
    this.moteMesh = this.buildAtmosphericMotes(day.moteColor);
    const sparks = this.buildJoySparks();
    this.sparkMesh = sparks.mesh;
    this.sparkMat = sparks.mat;

    this.treatMesh = createDogTreat();
    this.treatMesh.visible = false;
    this.scene.add(this.treatMesh);

    this.attachPointerListeners();
  }

  private attachPointerListeners() {
    this.raycaster.layers.set(1);
    this.onPointerDownBound = (e: PointerEvent) => {
      this.downPos.x = e.clientX;
      this.downPos.y = e.clientY;
    };
    this.onPointerMoveBound = (e: PointerEvent) => {
      const hit = this.hitTestInteractive(e);
      this.renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
    };
    this.onPointerUpBound = (e: PointerEvent) => {
      const moved = Math.hypot(e.clientX - this.downPos.x, e.clientY - this.downPos.y);
      if (moved > 8) return;
      const hit = this.hitTestInteractive(e);
      if (!hit) return;
      if (hit.kind === 'maxie') {
        if (this.treatCount >= OVERFED_FLOAT_TREATS) {
          this.bellyBounceTimer = 0.9;
          this.overfedStruggleTimer = Math.max(this.overfedStruggleTimer, 0.95);
          this.triggerReaction('happyHop');
          this.config.onWorldTap?.('bellyRub');
        } else {
          const chosen = this.triggerReaction();
          this.config.onPetMaxie?.(chosen);
        }
      } else if (hit.kind === 'campfire') {
        this.campfireStokeTimer = 2.6;
        this.spawnCampfireStokeSparks();
        this.config.onWorldTap?.('campfire');
      } else if (hit.kind === 'fox') {
        this.foxReactTimer = 1.4;
        this.spawnJoyBurstAt(this.valleyFox.group.position.x, this.valleyFox.group.position.y + 0.45, this.valleyFox.group.position.z, '#f7b987');
        this.config.onWorldTap?.('fox');
      } else if (hit.kind === 'cat') {
        this.catReactTimer = 1.6;
        this.config.onWorldTap?.('cat');
      } else if (hit.kind === 'deer') {
        this.deerReactTimer = 2.1;
        this.config.onWorldTap?.('deer');
      } else if (hit.kind === 'ducks') {
        this.ducksReactTimer = 1.5;
        if (this.lakeDucks[0]) {
          const dp = this.lakeDucks[0].rig.group.position;
          this.spawnWaterRipple(dp.x, dp.z, 1.8, 1.3);
        }
        this.config.onWorldTap?.('ducks');
      } else if (hit.kind === 'plant') {
        this.plantRustleTimer = 1.5;
        this.spawnJoyBurstAt(this.meadowPlant.position.x, this.meadowPlant.position.y + 0.52, this.meadowPlant.position.z, '#f7dd8f');
        this.config.onWorldTap?.('plant');
      } else if (hit.kind === 'lantern') {
        this.lanternTapTimer = 1.8;
        this.config.onWorldTap?.('lantern');
      } else if (hit.kind === 'boat') {
        this.boatRockTimer = 2.1;
        if (this.mooredBoat) {
          this.spawnWaterRipple(this.mooredBoat.position.x, this.mooredBoat.position.z, 2.2, 1.6);
        }
        this.config.onWorldTap?.('boat');
      } else if (hit.kind === 'lake') {
        this.spawnWaterRipple(hit.point.x, hit.point.z, 2.8, 1.8);
        this.spawnWaterRipple(hit.point.x + 0.14, hit.point.z - 0.12, 1.9, 1.4);
        this.nudgeFishSplash(hit.point.x, hit.point.z);
        this.config.onWorldTap?.('lake');
      }
    };
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.onPointerDownBound);
    dom.addEventListener('pointermove', this.onPointerMoveBound);
    dom.addEventListener('pointerup', this.onPointerUpBound);
    this.pointerListenersAttached = true;
  }

  private finalizeSync() {
    this.paused = Boolean(this.config.paused);
    this.lastFrameMs = performance.now();
    this.animateMaxie(0, 0);
    this.animateCompanions(0, 0);
    this.renderer.compile(this.scene, this.camera);
    this.renderer.render(this.scene, this.camera);
    this.config.onReady?.();
    if (!this.paused) {
      this.scheduleNextFrame();
    }
  }

  private async finalizeAsync(signal?: AbortSignal) {
    this.paused = Boolean(this.config.paused);
    this.lastFrameMs = performance.now();
    this.animateMaxie(0, 0);
    this.animateCompanions(0, 0);
    if (typeof this.renderer.compileAsync === 'function') {
      await this.renderer.compileAsync(this.scene, this.camera);
    } else {
      this.renderer.compile(this.scene, this.camera);
    }
    if (signal?.aborted || this.disposed) return;
    await yieldToBrowser();
    if (signal?.aborted || this.disposed) return;
    this.renderer.render(this.scene, this.camera);
  }

  private computeChapterSky(day: DayLighting, ch: ChapterCamera, out: THREE.Color) {
    out.copy(day.skyColor);
    // Never wash out midnight sky with bright daytime tints; blend softly in daylight/sunset
    if (this.config.dayPhase === 'night') return;
    out.lerp(ch.skyTint, ch.skyTintWeight);
  }

  /** Pull back gently and shift look-target slightly down on portrait mobile so Maxie sits cleanly above the card. */
  private computeFraming(ch: ChapterCamera, outCam: THREE.Vector3, outTarget: THREE.Vector3) {
    outTarget.copy(ch.target);
    if (this.isPortrait) {
      outTarget.y -= 0.48;
      this.tmpVec.copy(ch.camPos).sub(ch.target).multiplyScalar(1.22);
      outCam.copy(outTarget).add(this.tmpVec);
      outCam.y += 0.35;
    } else {
      outCam.copy(ch.camPos);
    }
  }

  private buildTerrainAndLake(day: DayLighting) {
    const terrainGeo = buildTerrainGeometry();
    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      bumpMap: this.textures.terrainBump,
      bumpScale: 0.06,
      roughnessMap: this.textures.terrainRoughness,
      roughness: 0.94,
      metalness: 0.02,
    });
    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    terrainMesh.receiveShadow = true;
    this.scene.add(terrainMesh);

    // Mirror Lake PBR water plane with multi-octave ripple normals, depth tint & soft shoreline foam.
    // Compact/mobile uses lighter MeshStandardMaterial while desktop gets full clearcoat MeshPhysicalMaterial.
    const lakeGeo = new THREE.CircleGeometry(7.6, this.isCompactDevice ? 36 : 48);
    lakeGeo.rotateX(-Math.PI / 2);
    const lakeMat =
      this.isCompactDevice || this.isSoftwareGl
        ? new THREE.MeshStandardMaterial({
            color: day.waterColor,
            roughness: 0.16,
            metalness: 0.18,
            transparent: true,
            opacity: 0.9,
          })
        : new THREE.MeshPhysicalMaterial({
            color: day.waterColor,
            roughness: 0.14,
            metalness: 0.12,
            clearcoat: 0.85,
            clearcoatRoughness: 0.1,
            reflectivity: 0.85,
            transparent: true,
            opacity: 0.9,
          });
    const uniforms = this.waterUniforms;
    uniforms.uAmp.value = this.config.weather === 'rain' || this.config.weather === 'storm' ? 0.028 : 0.018;
    uniforms.uFoamColor.value.set(
      this.config.dayPhase === 'night'
        ? '#bfd6f0'
        : this.config.dayPhase === 'sunset'
          ? '#f2d4ba'
          : '#e4f0f2',
    );
    lakeMat.onBeforeCompile = shader => {
      shader.uniforms.uTime = uniforms.uTime;
      shader.uniforms.uAmp = uniforms.uAmp;
      shader.uniforms.uFoamColor = uniforms.uFoamColor;
      shader.vertexShader =
        'uniform float uTime;\nuniform float uAmp;\nvarying vec2 vLakeLocal;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <beginnormal_vertex>',
          `#include <beginnormal_vertex>
           float rnx = cos(position.x * 2.1 + uTime * 1.15) * 0.036 + cos((position.x + position.z) * 3.4 - uTime * 1.45) * 0.022;
           float rnz = sin(position.z * 2.3 + uTime * 0.95) * 0.036 + sin((position.x - position.z) * 3.1 + uTime * 1.3) * 0.022;
           objectNormal = normalize(vec3(rnx, 1.0, rnz));`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vLakeLocal = vec2(position.x, position.z);
           float w1 = sin(position.x * 1.45 + uTime * 0.95) * cos(position.z * 1.2 + uTime * 0.78);
           float w2 = sin((position.x - position.z) * 1.9 - uTime * 1.15) * 0.45;
           transformed.y += (w1 + w2) * uAmp;`,
        );
      shader.fragmentShader =
        'uniform float uTime;\nuniform vec3 uFoamColor;\nvarying vec2 vLakeLocal;\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         float lakeR = clamp(length(vLakeLocal / vec2(6.2, 4.6)), 0.0, 1.05);
         diffuseColor.rgb = mix(diffuseColor.rgb * 0.74, diffuseColor.rgb * 1.16, smoothstep(0.18, 0.94, lakeR));
         float shoreWave = sin(vLakeLocal.x * 3.6 + uTime * 1.75) * cos(vLakeLocal.y * 4.1 - uTime * 1.4) * 0.032;
         float foamRim = smoothstep(0.85, 0.97, lakeR + shoreWave) * (1.0 - smoothstep(0.99, 1.05, lakeR));
         diffuseColor.rgb = mix(diffuseColor.rgb, uFoamColor, foamRim * 0.36);
         float glint = pow(max(0.0, sin(vLakeLocal.x * 7.8 + uTime * 2.2) * cos(vLakeLocal.y * 7.2 - uTime * 1.7)), 6.0) * 0.14;
         diffuseColor.rgb += uFoamColor * glint;`,
      );
    };
    lakeMat.customProgramCacheKey = () => 'story-mirror-lake-v1';
    const lakeMesh = new THREE.Mesh(lakeGeo, lakeMat);
    lakeMesh.position.set(LAKE_CENTER_X, WATER_LEVEL, LAKE_CENTER_Z);
    lakeMesh.receiveShadow = true;
    this.scene.add(lakeMesh);

    // 6 sculpted lily pads floating & gently bobbing on Mirror Lake
    const padMat = new THREE.MeshStandardMaterial({ color: '#557a49', roughness: 0.64, metalness: 0.02 });
    const bloomMat = new THREE.MeshStandardMaterial({ color: '#f7ead8', roughness: 0.45 });
    const padPositions = [
      [1.2, -3.1],
      [1.75, -2.75],
      [3.8, -6.1],
      [4.3, -5.6],
      [0.4, -6.2],
      [2.6, -2.1],
    ];
    for (let i = 0; i < padPositions.length; i++) {
      const [px, pz] = padPositions[i];
      const padGroup = new THREE.Group();
      const baseY = WATER_LEVEL + 0.025;
      padGroup.position.set(px, baseY, pz);
      padGroup.rotation.y = i * 1.3;

      const pad = new THREE.Mesh(
        new THREE.CylinderGeometry(0.24 + (i % 3) * 0.06, 0.24 + (i % 3) * 0.06, 0.025, 12, 1, false, 0.25, Math.PI * 1.85),
        padMat,
      );
      padGroup.add(pad);
      if (i % 2 === 0) {
        const bud = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 6), bloomMat);
        bud.position.set(0, 0.035, 0);
        bud.scale.set(1.2, 0.7, 1.2);
        padGroup.add(bud);
      }
      this.scene.add(padGroup);
      this.lilyPads.push({ group: padGroup, baseY, phase: i * 1.15 });
    }
  }

  private buildSkyAndStars(day: DayLighting) {
    // Smooth vertical gradient sky dome with subtle directional sun/moon horizon glow
    const skyGeo = new THREE.SphereGeometry(86, 24, 16);
    const skyPos = skyGeo.attributes.position as THREE.BufferAttribute;
    const skyColors = new Float32Array(skyPos.count * 3);
    const cSky = new THREE.Color();
    const sunDir = day.sunPos.clone().normalize();
    const vDir = new THREE.Vector3();
    const cSunScatter = new THREE.Color(
      this.config.dayPhase === 'sunset'
        ? '#ffb378'
        : this.config.dayPhase === 'night'
          ? '#243a62'
          : '#ffe9c4',
    );
    for (let i = 0; i < skyPos.count; i++) {
      const vx = skyPos.getX(i);
      const vy = skyPos.getY(i);
      const vz = skyPos.getZ(i);
      const h = Math.max(0, Math.min(1, vy / 86));
      if (h < 0.28) {
        cSky.copy(day.skyColor).lerp(day.skyMid, h / 0.28);
      } else {
        cSky.copy(day.skyMid).lerp(day.skyZenith, (h - 0.28) / 0.72);
      }
      vDir.set(vx, vy, vz).normalize();
      const align = Math.max(0, vDir.dot(sunDir));
      const glow = Math.pow(align, 5) * (this.config.dayPhase === 'sunset' ? 0.36 : 0.16);
      cSky.lerp(cSunScatter, glow);
      skyColors[i * 3] = cSky.r;
      skyColors[i * 3 + 1] = cSky.g;
      skyColors[i * 3 + 2] = cSky.b;
    }
    skyGeo.setAttribute('color', new THREE.BufferAttribute(skyColors, 3));
    const skyMesh = new THREE.Mesh(
      skyGeo,
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.BackSide,
        fog: false,
        depthWrite: false,
      }),
    );
    this.scene.add(skyMesh);

    // Crisp starry night dome with soft circular star sprites (320 stars across upper hemisphere)
    const rand = seededRand(4049);
    const starCount = 320;
    const positions = new Float32Array(starCount * 3);
    const colors = new Float32Array(starCount * 3);
    const cWarm = new THREE.Color('#fff2d2');
    const cCool = new THREE.Color('#cfe2ff');
    const cTmp = new THREE.Color();

    for (let i = 0; i < starCount; i++) {
      const theta = rand() * Math.PI * 2;
      const phi = Math.acos(0.14 + rand() * 0.86);
      const r = 58 + rand() * 14;
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi) + 2;
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      cTmp.copy(cWarm).lerp(cCool, rand());
      const bright = 0.65 + rand() * 0.35;
      colors[i * 3] = cTmp.r * bright;
      colors[i * 3 + 1] = cTmp.g * bright;
      colors[i * 3 + 2] = cTmp.b * bright;
    }

    this.starSpriteTex = createSoftCircleTexture();
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const starMat = new THREE.PointsMaterial({
      size: 0.92,
      map: this.starSpriteTex ?? undefined,
      alphaTest: 0.02,
      vertexColors: true,
      transparent: true,
      opacity: day.starOpacity,
      depthWrite: false,
      fog: false,
    });
    this.scene.add(new THREE.Points(starGeo, starMat));

    this.sunCoronaTex = createSunCoronaTexture();

    if (day.sunOrbOpacity > 0.01) {
      const sunOrbMat = new THREE.MeshBasicMaterial({
        color: '#fff1d1',
        transparent: true,
        opacity: day.sunOrbOpacity,
        fog: false,
      });
      const sunOrb = new THREE.Mesh(new THREE.SphereGeometry(2.2, 16, 12), sunOrbMat);
      sunOrb.position.copy(day.sunPos).normalize().multiplyScalar(44);
      this.scene.add(sunOrb);

      if (this.sunCoronaTex) {
        const coronaMat = new THREE.SpriteMaterial({
          map: this.sunCoronaTex,
          color: this.config.dayPhase === 'sunset' ? '#ffc582' : '#fff0c8',
          transparent: true,
          opacity: day.sunOrbOpacity * 0.56,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        });
        const corona = new THREE.Sprite(coronaMat);
        corona.position.copy(sunOrb.position);
        corona.scale.set(16, 16, 1);
        this.scene.add(corona);
      }
    }

    if (day.moonOpacity > 0.01) {
      const moonPos = new THREE.Vector3(-18, 22, -26);
      const moonOrbMat = new THREE.MeshBasicMaterial({
        color: '#f5f2e6',
        transparent: true,
        opacity: day.moonOpacity,
        fog: false,
      });
      const moonOrb = new THREE.Mesh(new THREE.SphereGeometry(1.7, 16, 12), moonOrbMat);
      moonOrb.position.copy(moonPos);
      this.scene.add(moonOrb);

      if (this.sunCoronaTex) {
        const moonGlowMat = new THREE.SpriteMaterial({
          map: this.sunCoronaTex,
          color: '#a8c6f0',
          transparent: true,
          opacity: day.moonOpacity * 0.34,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        });
        const moonGlow = new THREE.Sprite(moonGlowMat);
        moonGlow.position.copy(moonPos);
        moonGlow.scale.set(12, 12, 1);
        this.scene.add(moonGlow);
      } else {
        // Soft silver moonlight aura halo around the moon
        const haloMat = new THREE.MeshBasicMaterial({
          color: '#9ebce8',
          transparent: true,
          opacity: day.moonOpacity * 0.22,
          fog: false,
          depthWrite: false,
        });
        const halo = new THREE.Mesh(new THREE.SphereGeometry(3.2, 14, 10), haloMat);
        halo.position.copy(moonPos);
        this.scene.add(halo);
      }

      // Gentle occasional shooting star across the night sky
      const mGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(1, 0, 0),
      ]);
      this.shootingStarMat = new THREE.LineBasicMaterial({
        color: '#fff4d8',
        transparent: true,
        opacity: 0,
        fog: false,
      });
      this.shootingStar = new THREE.Line(mGeo, this.shootingStarMat);
      this.shootingStar.visible = false;
      this.scene.add(this.shootingStar);
    }

    return starMat;
  }

  /** Sculpted warm clouds drifting slowly across the sky in both day and night. */
  private buildDriftingClouds(day: DayLighting) {
    const rand = seededRand(6183);
    const isOvercast =
      this.config.weather === 'cloudy' || this.config.weather === 'rain' || this.config.weather === 'storm';
    const isNight = this.config.dayPhase === 'night';
    const isSunset = this.config.dayPhase === 'sunset';

    const cloudColor = isNight
      ? isOvercast
        ? '#202b44'
        : '#2b3957'
      : isSunset
        ? isOvercast
          ? '#c48d7a'
          : '#f0b692'
        : isOvercast
          ? '#d8d5cc'
          : this.config.dayPhase === 'morning'
            ? '#f7efe1'
            : '#f3f1e7';

    const opacity = isNight
      ? isOvercast
        ? 0.64
        : 0.44
      : isOvercast
        ? 0.92
        : 0.82;

    const cloudMat = new THREE.MeshBasicMaterial({
      color: cloudColor,
      transparent: true,
      opacity,
      fog: true,
      depthWrite: false,
    });
    const puffGeo = new THREE.SphereGeometry(1, 10, 8);
    const count = isOvercast ? 13 : 9;

    for (let i = 0; i < count; i++) {
      const group = new THREE.Group();
      const scale = (isOvercast ? 1.25 : 1.0) * (0.85 + rand() * 0.55);
      const puffs: [number, number, number, number, number, number][] = [
        [0, 0, 0, 1.9, 0.82, 1.15],
        [-1.35, -0.14, 0.18, 1.32, 0.64, 0.95],
        [1.4, -0.1, -0.15, 1.45, 0.68, 1.02],
        [0.38, 0.36, 0.12, 1.1, 0.58, 0.86],
      ];
      for (const [px, py, pz, sx, sy, sz] of puffs) {
        const m = new THREE.Mesh(puffGeo, cloudMat);
        m.position.set(px, py, pz);
        m.scale.set(sx, sy, sz);
        group.add(m);
      }
      const angle = (i / count) * Math.PI * 2 + rand() * 0.45;
      const radius = 25 + rand() * 17;
      const baseY = (isOvercast ? 12.2 : 14.2) + rand() * 5.2;
      group.scale.setScalar(scale);
      group.position.set(Math.cos(angle) * radius, baseY, Math.sin(angle) * radius);
      group.lookAt(0, baseY, 0);
      this.scene.add(group);
      this.clouds.push({
        group,
        angle,
        radius,
        baseY,
        speed: (0.011 + rand() * 0.012) * (isOvercast ? 1.3 : 1.0),
        bobPhase: rand() * Math.PI * 2,
      });
    }
    void day;
  }

  /** Live falling rain (day or night) or gentle winter snowfall when Christmas season is active. */
  private buildPrecipitation() {
    const isRain = this.config.weather === 'rain' || this.config.weather === 'storm';
    const isSnow = !isRain && this.config.isChristmas;
    if (!isRain && !isSnow) return;

    this.precipKind = isRain ? 'rain' : 'snow';
    const rand = seededRand(8419);
    const count = isRain ? 130 : 100;
    const isNight = this.config.dayPhase === 'night';

    const geo = isRain
      ? new THREE.CylinderGeometry(0.008, 0.008, 0.52, 4)
      : new THREE.OctahedronGeometry(0.045, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: isRain ? (isNight ? '#a6c4e8' : '#dde7ee') : '#faf6ee',
      transparent: true,
      opacity: isRain ? (isNight ? 0.42 : 0.46) : 0.82,
      depthWrite: false,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.frustumCulled = false;

    for (let i = 0; i < count; i++) {
      this.precipDrops.push({
        ox: (rand() - 0.5) * 18,
        oy: rand() * 11,
        oz: (rand() - 0.5) * 18,
        speed: isRain ? 8.5 + rand() * 3.8 : 0.95 + rand() * 0.65,
        phase: rand() * Math.PI * 2,
        scale: isRain ? 0.75 + rand() * 0.55 : 0.65 + rand() * 0.75,
      });
    }
    this.scene.add(mesh);
    this.precipMesh = mesh;
  }

  /** Attach lightweight GPU vertex wind sway to instanced foliage / wildflowers / reeds with a shared shader program key. */
  private attachWindSway(mat: THREE.MeshStandardMaterial, minHeight: number, strength: number) {
    const uniforms = this.windUniforms;
    const minYUniform = { value: minHeight };
    const strengthUniform = { value: strength };
    mat.onBeforeCompile = shader => {
      shader.uniforms.uTime = uniforms.uTime;
      shader.uniforms.uWind = uniforms.uWind;
      shader.uniforms.uWindMinY = minYUniform;
      shader.uniforms.uWindStrength = strengthUniform;
      shader.vertexShader =
        'uniform float uTime;\nuniform float uWind;\nuniform float uWindMinY;\nuniform float uWindStrength;\n' +
        shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         #ifdef USE_INSTANCING
           float wPhase = instanceMatrix[3].x * 0.42 + instanceMatrix[3].z * 0.37;
         #else
           float wPhase = 0.0;
         #endif
         float wWave = sin(uTime * 1.15 + wPhase) * 0.7 + sin(uTime * 2.05 + wPhase * 1.6) * 0.3;
         float wBend = max(0.0, transformed.y - uWindMinY) * uWindStrength * uWind;
         transformed.x += wWave * wBend;
         transformed.z += wWave * wBend * 0.45;`,
      );
    };
    mat.customProgramCacheKey = () => 'story-wind-sway-v1';
  }

  private buildInstancedPineForest(): PinePlacement[] {
    const placements = generatePinePlacements(STATIC_WORLD_OBSTACLES, TRAIL_JUMP_HURDLES);

    const count = placements.length;
    if (count === 0) return placements;

    const trunkGeo = new THREE.CylinderGeometry(0.11, 0.17, 1.05, 6);
    trunkGeo.translate(0, 0.52, 0);

    const sculptPineTier = (radius: number, height: number, centerY: number, phase: number) => {
      const geo = new THREE.ConeGeometry(radius, height, 9, 2);
      const pos = geo.attributes.position as THREE.BufferAttribute;
      const colors = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i);
        const horiz = Math.hypot(x, z);
        const hNorm = THREE.MathUtils.clamp((y + height * 0.5) / height, 0, 1);
        if (horiz > 0.01) {
          const ang = Math.atan2(z, x);
          const bough = 1 + Math.sin(ang * 5 + phase) * 0.13 + Math.cos(ang * 3 - phase) * 0.06;
          x *= bough;
          z *= bough;
          // Gently droop lower bough tips downward
          if (hNorm < 0.35) {
            y -= (0.06 + Math.max(0, Math.sin(ang * 5 + phase)) * 0.07) * (1 - hNorm);
          }
        }
        pos.setXYZ(i, x, y + centerY, z);
        // Subtle baked ambient occlusion: darker shadowed underside/inner needles, sunlit upper tips
        const ao = THREE.MathUtils.clamp(0.72 + hNorm * 0.28 + (horiz / Math.max(0.01, radius)) * 0.08, 0.68, 1.04);
        colors[i * 3] = ao;
        colors[i * 3 + 1] = ao;
        colors[i * 3 + 2] = ao;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.computeVertexNormals();
      return geo;
    };

    const tier1Geo = sculptPineTier(0.96, 1.55, 1.48, 0.2);
    const tier2Geo = sculptPineTier(0.75, 1.38, 2.24, 1.9);
    const tier3Geo = sculptPineTier(0.48, 1.15, 2.94, 3.6);

    const trunkMat = new THREE.MeshStandardMaterial({ color: '#614835', roughness: 0.92, metalness: 0.02 });
    const foliageMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      roughness: 0.86,
      metalness: 0.02,
    });
    this.attachWindSway(foliageMat, 0.75, 0.036);

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    const tier1 = new THREE.InstancedMesh(tier1Geo, foliageMat, count);
    const tier2 = new THREE.InstancedMesh(tier2Geo, foliageMat, count);
    const tier3 = new THREE.InstancedMesh(tier3Geo, foliageMat, count);

    trunks.castShadow = !this.isSoftwareGl;
    tier1.castShadow = !this.isSoftwareGl;
    tier2.castShadow = !this.isSoftwareGl;
    tier3.castShadow = !this.isSoftwareGl;
    tier1.receiveShadow = true;
    tier2.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const cDarkPine = new THREE.Color('#39563d');
    const cMidSpruce = new THREE.Color('#4a6a49');
    const cWarmMoss = new THREE.Color('#5d754c');
    const cCol = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const p = placements[i];
      dummy.position.set(p.x, p.y - 0.06, p.z);
      dummy.rotation.set((p.tint - 0.5) * 0.04, p.rot, (0.5 - p.tint) * 0.04);
      dummy.scale.set(p.s * (0.92 + p.tint * 0.16), p.s, p.s * (0.92 + p.tint * 0.16));
      dummy.updateMatrix();

      trunks.setMatrixAt(i, dummy.matrix);
      tier1.setMatrixAt(i, dummy.matrix);
      tier2.setMatrixAt(i, dummy.matrix);
      tier3.setMatrixAt(i, dummy.matrix);

      cCol.copy(cDarkPine).lerp(cMidSpruce, p.tint);
      tier1.setColorAt(i, cCol);
      cCol.lerp(cWarmMoss, 0.35);
      tier2.setColorAt(i, cCol);
      cCol.offsetHSL(0.01, 0.02, 0.04);
      tier3.setColorAt(i, cCol);
    }

    for (const mesh of [trunks, tier1, tier2, tier3]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      this.scene.add(mesh);
    }
    return placements;
  }

  private buildInstancedWildflowers(pines: readonly PinePlacement[]): WildflowerPlacement[] {
    const placements = generateWildflowerPlacements(STATIC_WORLD_OBSTACLES, TRAIL_JUMP_HURDLES, pines);
    const count = placements.length;
    if (count === 0) return placements;

    const stemGeo = new THREE.CylinderGeometry(0.014, 0.018, 0.24, 5);
    stemGeo.translate(0, 0.12, 0);
    const headGeo = new THREE.DodecahedronGeometry(0.062, 0);
    headGeo.translate(0, 0.26, 0);

    const stemMat = new THREE.MeshStandardMaterial({ color: '#527340', roughness: 0.82 });
    const headMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.58 });
    this.attachWindSway(stemMat, 0.02, 0.14);
    this.attachWindSway(headMat, 0.02, 0.14);

    const stems = new THREE.InstancedMesh(stemGeo, stemMat, count);
    const heads = new THREE.InstancedMesh(headGeo, headMat, count);
    const palette = [
      new THREE.Color('#f7e8cc'),
      new THREE.Color('#f2c472'),
      new THREE.Color('#da8561'),
      new THREE.Color('#eac0ab'),
    ];

    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const f = placements[i];
      dummy.position.set(f.x, f.y - 0.01, f.z);
      dummy.rotation.set(f.rotX, f.rotY, f.rotZ);
      dummy.scale.setScalar(f.scale);
      dummy.updateMatrix();
      stems.setMatrixAt(i, dummy.matrix);
      heads.setMatrixAt(i, dummy.matrix);
      heads.setColorAt(i, palette[f.colorIdx % palette.length]);
    }
    stems.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
    if (heads.instanceColor) heads.instanceColor.needsUpdate = true;
    stems.computeBoundingSphere();
    heads.computeBoundingSphere();
    this.scene.add(stems, heads);
    return placements;
  }

  /** Instanced lush alpine shrubs & woodland fern mounds scattered strictly off the dirt road. */
  private buildInstancedShrubs(pines: readonly PinePlacement[], flowers: readonly WildflowerPlacement[]) {
    const placements = generateShrubPlacements(STATIC_WORLD_OBSTACLES, pines, flowers);
    const count = placements.length;
    if (count === 0) return;

    const lobeAGeo = new THREE.DodecahedronGeometry(0.28, 1);
    lobeAGeo.scale(1.18, 0.72, 1.05);
    lobeAGeo.translate(0, 0.16, 0);

    const lobeBGeo = new THREE.DodecahedronGeometry(0.21, 1);
    lobeBGeo.scale(1.12, 0.68, 0.96);
    lobeBGeo.translate(0.21, 0.13, 0.11);

    const lobeCGeo = new THREE.DodecahedronGeometry(0.19, 1);
    lobeCGeo.scale(1.06, 0.76, 1.08);
    lobeCGeo.translate(-0.18, 0.14, -0.1);

    const shrubMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.88, metalness: 0.01 });
    this.attachWindSway(shrubMat, 0.04, 0.055);

    const meshA = new THREE.InstancedMesh(lobeAGeo, shrubMat, count);
    const meshB = new THREE.InstancedMesh(lobeBGeo, shrubMat, count);
    const meshC = new THREE.InstancedMesh(lobeCGeo, shrubMat, count);

    meshA.castShadow = !this.isSoftwareGl;
    meshA.receiveShadow = true;
    meshB.receiveShadow = true;
    meshC.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const cDeepFern = new THREE.Color('#3f6137');
    const cSageBush = new THREE.Color('#587944');
    const cWarmLeaf = new THREE.Color('#708a4c');
    const cCol = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const sh = placements[i];
      dummy.position.set(sh.x, sh.y - 0.03, sh.z);
      dummy.rotation.set(0, sh.rotY, 0);
      dummy.scale.setScalar(sh.scale);
      dummy.updateMatrix();
      meshA.setMatrixAt(i, dummy.matrix);
      meshB.setMatrixAt(i, dummy.matrix);
      meshC.setMatrixAt(i, dummy.matrix);

      cCol.copy(cDeepFern).lerp(cSageBush, sh.tint);
      meshA.setColorAt(i, cCol);
      cCol.lerp(cWarmLeaf, 0.38);
      meshB.setColorAt(i, cCol);
      cCol.offsetHSL(0.01, -0.02, 0.04);
      meshC.setColorAt(i, cCol);
    }

    for (const m of [meshA, meshB, meshC]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.computeBoundingSphere();
      this.scene.add(m);
    }
  }

  /** Scatter 1,500 wind-swept grass tufts + 160 river/trail pebbles in two single-draw-call InstancedMeshes off-road. */
  private buildInstancedGrassAndPebbles() {
    const rand = seededRand(9191);
    // 1. 3-blade crossed grass tuft geometry with darker root-to-tip vertex AO
    const bladeGeo = new THREE.BufferGeometry();
    const verts: number[] = [];
    const cols: number[] = [];
    const cRoot = new THREE.Color('#415d33');
    const cTip = new THREE.Color('#86a256');
    for (let b = 0; b < 3; b++) {
      const a = (b / 3) * Math.PI + (b === 1 ? 0.25 : 0);
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const lean = 0.055;
      const w = 0.034;
      const h = 0.22 + (b % 2) * 0.05;
      const lx = ca * w;
      const lz = sa * w;
      const tx = -sa * lean;
      const tz = ca * lean;
      verts.push(-lx, 0, -lz, lx, 0, lz, tx, h, tz);
      cols.push(cRoot.r, cRoot.g, cRoot.b, cRoot.r, cRoot.g, cRoot.b, cTip.r, cTip.g, cTip.b);
    }
    bladeGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    bladeGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    bladeGeo.computeVertexNormals();

    const grassMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    this.attachWindSway(grassMat, 0.015, 0.24);

    const grassTarget = this.isSoftwareGl ? 450 : this.isCompactDevice ? 680 : 1450;
    const grassMatrices: THREE.Matrix4[] = [];
    const grassColors: THREE.Color[] = [];
    const dummy = new THREE.Object3D();
    const cGrassA = new THREE.Color('#849e58');
    const cGrassB = new THREE.Color('#a4b668');
    const cTmp = new THREE.Color();

    let attempts = 0;
    while (grassMatrices.length < grassTarget && attempts < grassTarget * 6) {
      attempts++;
      const x = (rand() - 0.5) * 34;
      const z = (rand() - 0.5) * 32;
      if (Math.hypot(x, z) > 22.5) continue;
      if (distanceToTrail(x, z) < 1.56) continue;
      if (lakeDistance(x, z) < 1.18) continue;
      let blockedObs = false;
      for (let o = 0; o < this.worldObstacles.length; o++) {
        const obs = this.worldObstacles[o];
        if (Math.hypot(x - obs.x, z - obs.z) < obs.radius + 0.24) {
          blockedObs = true;
          break;
        }
      }
      if (blockedObs) continue;
      const y = groundHeightAt(x, z);
      if (y < WATER_LEVEL + 0.08) continue;

      dummy.position.set(x, y - 0.02, z);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      const s = 0.72 + rand() * 0.78;
      dummy.scale.set(s, s * (0.8 + rand() * 0.5), s);
      dummy.updateMatrix();
      grassMatrices.push(dummy.matrix.clone());

      cTmp.copy(cGrassA).lerp(cGrassB, rand());
      grassColors.push(cTmp.clone());
    }

    if (grassMatrices.length > 0) {
      const grassMesh = new THREE.InstancedMesh(bladeGeo, grassMat, grassMatrices.length);
      for (let i = 0; i < grassMatrices.length; i++) {
        grassMesh.setMatrixAt(i, grassMatrices[i]);
        grassMesh.setColorAt(i, grassColors[i]);
      }
      grassMesh.instanceMatrix.needsUpdate = true;
      if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
      grassMesh.receiveShadow = true;
      grassMesh.computeBoundingSphere();
      this.scene.add(grassMesh);
    }

    // 2. Small river & trail-edge pebbles (160 / 60 instances)
    const pebbleGeo = new THREE.DodecahedronGeometry(0.062, 0);
    pebbleGeo.scale(1.15, 0.55, 0.92);
    const pebbleMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.88, metalness: 0.02 });
    const pebbleTarget = this.isSoftwareGl ? 60 : this.isCompactDevice ? 95 : 160;
    const pebbleMats: THREE.Matrix4[] = [];
    const pebbleCols: THREE.Color[] = [];
    const cSlate = new THREE.Color('#7d7c76');
    const cSand = new THREE.Color('#a4927a');

    let pAttempts = 0;
    while (pebbleMats.length < pebbleTarget && pAttempts < pebbleTarget * 12) {
      pAttempts++;
      const x = (rand() - 0.5) * 32;
      const z = (rand() - 0.5) * 28;
      const dRoad = distanceToTrail(x, z);
      const ld = lakeDistance(x, z);
      const nearRoad = dRoad > 1.18 && dRoad < 1.66 && ld > 1.16;
      const nearShore = ld > 1.03 && ld < 1.32 && dRoad > 1.25;
      if (!nearRoad && !nearShore) continue;
      let blockedObs = false;
      for (let o = 0; o < this.worldObstacles.length; o++) {
        const obs = this.worldObstacles[o];
        if (Math.hypot(x - obs.x, z - obs.z) < obs.radius + 0.18) {
          blockedObs = true;
          break;
        }
      }
      if (blockedObs) continue;
      const y = groundHeightAt(x, z);
      if (y < WATER_LEVEL + 0.02) continue;

      dummy.position.set(x, y - 0.01, z);
      dummy.rotation.set(rand() * 0.4, rand() * Math.PI * 2, rand() * 0.4);
      dummy.scale.setScalar(0.65 + rand() * 1.1);
      dummy.updateMatrix();
      pebbleMats.push(dummy.matrix.clone());
      pebbleCols.push(cTmp.copy(cSlate).lerp(cSand, rand()).clone());
    }

    if (pebbleMats.length > 0) {
      const pebbleMesh = new THREE.InstancedMesh(pebbleGeo, pebbleMat, pebbleMats.length);
      for (let i = 0; i < pebbleMats.length; i++) {
        pebbleMesh.setMatrixAt(i, pebbleMats[i]);
        pebbleMesh.setColorAt(i, pebbleCols[i]);
      }
      pebbleMesh.instanceMatrix.needsUpdate = true;
      if (pebbleMesh.instanceColor) pebbleMesh.instanceColor.needsUpdate = true;
      pebbleMesh.receiveShadow = true;
      pebbleMesh.computeBoundingSphere();
      this.scene.add(pebbleMesh);
    }
  }

  /** Lightweight drifting dandelion seeds, meadow petals, or gentle wind flurries across the valley. */
  private buildBreezeSeeds() {
    const rand = seededRand(7272);
    const count = this.isSoftwareGl ? 16 : 36;
    const isSunset = this.config.dayPhase === 'sunset';
    const isNight = this.config.dayPhase === 'night';
    const color = this.config.isChristmas ? '#faf7f0' : isSunset ? '#f7cfa0' : isNight ? '#cad8ef' : '#f7f1de';
    const geo = new THREE.PlaneGeometry(0.055, 0.055);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: isNight ? 0.42 : 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.frustumCulled = false;

    const stageCenters: [number, number][] = [
      [-11.2, 6.0],
      [-0.5, -3.6],
      [11.0, -4.6],
      [3.1, 9.2],
    ];
    for (let i = 0; i < count; i++) {
      const [cx, cz] = stageCenters[i % stageCenters.length];
      const x = cx + (rand() - 0.5) * 9.5;
      const z = cz + (rand() - 0.5) * 9.5;
      const y = Math.max(WATER_LEVEL + 0.5, groundHeightAt(x, z)) + 0.45 + rand() * 2.8;
      this.breezeSpecs.push({
        x,
        y,
        z,
        phase: rand() * Math.PI * 2,
        speed: 0.45 + rand() * 0.45,
        scale: 0.7 + rand() * 0.75,
      });
    }
    this.scene.add(mesh);
    this.breezeMesh = mesh;
  }

  /** Place rustic off-road split-rail cedar fences, mossy stumps with mushrooms, boulder outcrops, firewood & moored rowboat. */
  private buildValleyProps() {
    const placeSlopeAligned = (obj: THREE.Object3D, x: number, z: number, yaw: number, halfSpan = 0.5) => {
      const y = groundHeightAt(x, z);
      obj.rotation.order = 'YXZ';
      obj.position.set(x, y - 0.02, z);
      obj.rotation.y = yaw;
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const sx = Math.cos(yaw);
      const sz = -Math.sin(yaw);
      const hF = groundHeightAt(x + fx * halfSpan, z + fz * halfSpan);
      const hB = groundHeightAt(x - fx * halfSpan, z - fz * halfSpan);
      const hR = groundHeightAt(x + sx * halfSpan, z + sz * halfSpan);
      const hL = groundHeightAt(x - sx * halfSpan, z - sz * halfSpan);
      obj.rotation.x = THREE.MathUtils.clamp(-Math.atan2(hF - hB, halfSpan * 2), -0.24, 0.24);
      obj.rotation.z = THREE.MathUtils.clamp(Math.atan2(hR - hL, halfSpan * 2), -0.24, 0.24);
      this.scene.add(obj);
    };

    for (const f of VALLEY_FENCE_PLACEMENTS) {
      const fence = createRusticFence(this.textures, f.length);
      placeSlopeAligned(fence, f.x, f.z, f.yaw, f.length * 0.42);
    }

    for (const st of VALLEY_STUMP_PLACEMENTS) {
      const stump = createMossyStump(this.textures);
      stump.scale.setScalar(st.scale);
      placeSlopeAligned(stump, st.x, st.z, st.yaw, 0.35);
    }

    for (const b of VALLEY_BOULDER_PLACEMENTS) {
      const outcrop = createBoulderCluster(this.textures);
      outcrop.scale.setScalar(b.scale);
      placeSlopeAligned(outcrop, b.x, b.z, b.yaw, 0.45);
    }

    const firewood = createCampFirewoodStack(this.textures);
    placeSlopeAligned(firewood, CAMP_FIREWOOD_POS.x, CAMP_FIREWOOD_POS.z, -0.82, 0.35);
    this.firewoodGroup = firewood;

    // Gently moored wooden lakeside rowboat + rustic mooring stake resting in the far bay of Mirror Lake
    const boat = createMooredRowboat(this.textures);
    boat.position.set(5.45, WATER_LEVEL + 0.02, -5.55);
    boat.rotation.y = -2.35;
    this.scene.add(boat);
    this.mooredBoat = boat;

    const stakeMat = new THREE.MeshStandardMaterial({
      map: this.textures.woodColor,
      color: '#5f4632',
      roughness: 0.92,
    });
    const stake = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.072, 1.35, 8), stakeMat);
    stake.position.set(6.2, WATER_LEVEL + 0.12, -6.15);
    stake.rotation.z = 0.06;
    stake.castShadow = !this.isSoftwareGl;
    this.scene.add(stake);
  }

  /** Place 3 sparse, low natural trail hurdles (mossy fallen cedar logs & stepping stone) for Maxie to leap cleanly over. */
  private buildTrailJumpHurdles() {
    for (const h of TRAIL_JUMP_HURDLES) {
      const mesh =
        h.kind === 'log'
          ? createTrailJumpLog(this.textures, h.length, h.height * 0.5)
          : createTrailJumpStone(this.textures, h.length, h.height);

      const y = groundHeightAt(h.x, h.z);
      mesh.rotation.order = 'YXZ';
      mesh.position.set(h.x, y, h.z);
      mesh.rotation.y = h.yaw;

      // Gently align the hurdle base to the hillside slope so neither end ever floats above dirt
      const fwdX = Math.sin(h.yaw);
      const fwdZ = Math.cos(h.yaw);
      const sideX = Math.cos(h.yaw);
      const sideZ = -Math.sin(h.yaw);
      const hFwd = groundHeightAt(h.x + fwdX * 0.25, h.z + fwdZ * 0.25);
      const hBack = groundHeightAt(h.x - fwdX * 0.25, h.z - fwdZ * 0.25);
      const hPosX = groundHeightAt(h.x + sideX * (h.length * 0.42), h.z + sideZ * (h.length * 0.42));
      const hNegX = groundHeightAt(h.x - sideX * (h.length * 0.42), h.z - sideZ * (h.length * 0.42));
      mesh.rotation.x = THREE.MathUtils.clamp(-Math.atan2(hFwd - hBack, 0.5), -0.26, 0.26);
      mesh.rotation.z = THREE.MathUtils.clamp(Math.atan2(hPosX - hNegX, h.length * 0.84), -0.26, 0.26);

      this.scene.add(mesh);
    }
  }

  /** Swaying lakeside cattail reeds framing the Mirror Lake shoreline. */
  private buildLakesideReeds() {
    const clusters = LAKESIDE_REED_COORDS;
    const stalkGeo = new THREE.CylinderGeometry(0.014, 0.022, 0.72, 5);
    stalkGeo.translate(0, 0.36, 0);
    const tipGeo = new THREE.CapsuleGeometry(0.028, 0.14, 4, 6);
    tipGeo.translate(0, 0.64, 0);

    const stalkMat = new THREE.MeshStandardMaterial({ color: '#506d3d', roughness: 0.84 });
    const tipMat = new THREE.MeshStandardMaterial({ color: '#6b4730', roughness: 0.9 });
    this.attachWindSway(stalkMat, 0.05, 0.11);
    this.attachWindSway(tipMat, 0.05, 0.11);

    const stalks = new THREE.InstancedMesh(stalkGeo, stalkMat, clusters.length);
    const tips = new THREE.InstancedMesh(tipGeo, tipMat, clusters.length);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < clusters.length; i++) {
      const [rx, rz] = clusters[i];
      const ry = Math.max(WATER_LEVEL - 0.08, groundHeightAt(rx, rz) - 0.03);
      dummy.position.set(rx, ry, rz);
      dummy.rotation.set(((i % 3) - 1) * 0.06, i * 0.9, (((i + 1) % 3) - 1) * 0.06);
      dummy.scale.setScalar(0.85 + (i % 4) * 0.12);
      dummy.updateMatrix();
      stalks.setMatrixAt(i, dummy.matrix);
      tips.setMatrixAt(i, dummy.matrix);
    }
    stalks.instanceMatrix.needsUpdate = true;
    tips.instanceMatrix.needsUpdate = true;
    stalks.computeBoundingSphere();
    tips.computeBoundingSphere();
    this.scene.add(stalks, tips);
  }

  private buildLandmarks(day: DayLighting, ch: ChapterCamera) {
    // Chapter 0: Pine Ridge cairns & warm trail lantern
    const trailLanternLights: THREE.PointLight[] = [];
    const trailLanternMats: THREE.MeshStandardMaterial[] = [];
    const lanternPivots: THREE.Group[] = [];

    const addTrailLantern = (lx: number, lz: number, rotY: number) => {
      const ly = groundHeightAt(lx, lz);
      const tl = createTrailLantern(this.textures);
      tl.group.position.set(lx, ly, lz);
      tl.group.rotation.y = rotY;
      this.scene.add(tl.group);
      trailLanternMats.push(tl.glowMat);
      lanternPivots.push(tl.lanternPivot);

      const isRainy = this.config.weather === 'rain' || this.config.weather === 'storm';
      const rainBoost = isRainy && this.config.dayPhase !== 'night' ? 1.8 : 0;
      const pt = new THREE.PointLight('#ffb763', day.trailLanternBase + rainBoost, 12, 1.5);
      pt.position.set(lx + Math.cos(rotY) * 0.22, ly + 0.9, lz - Math.sin(rotY) * 0.22);
      this.scene.add(pt);
      trailLanternLights.push(pt);
    };

    const cairnGroup = this.buildPineRidgeCairns(this.config.zeroDays);
    this.scene.add(cairnGroup);
    addTrailLantern(RIDGE_LANTERN_POS.x, RIDGE_LANTERN_POS.z, -2.2);

    // Chapter 1: Mirror Lake wooden pier & warm cafe lantern
    const pierStartX = -2.75;
    const pierStartZ = -3.35;
    const pierAngle = Math.atan2(LAKE_CENTER_X - pierStartX, LAKE_CENTER_Z - pierStartZ);
    const pier = createWoodenPier(this.textures);
    pier.group.position.set(pierStartX, WATER_LEVEL + 0.26, pierStartZ);
    pier.group.rotation.y = pierAngle;
    this.scene.add(pier.group);
    lanternPivots.push(pier.lanternPivot);

    const pierDist = 2.05;
    this.pierMaxiePos.set(
      pierStartX + Math.sin(pierAngle) * pierDist,
      WATER_LEVEL + 0.538,
      pierStartZ + Math.cos(pierAngle) * pierDist,
    );
    this.pierMaxieYaw = pierAngle + 0.35;

    const lanternWorldX = pierStartX + Math.sin(pierAngle) * 3.68 + Math.cos(pierAngle) * 0.38;
    const lanternWorldZ = pierStartZ + Math.cos(pierAngle) * 3.68 - Math.sin(pierAngle) * 0.38;
    const lanternLight = new THREE.PointLight('#ffbf72', day.lanternBase + ch.lanternBoost, 14, 1.5);
    lanternLight.position.set(lanternWorldX, WATER_LEVEL + 1.48, lanternWorldZ);
    this.pierLanternWorldPos.set(lanternWorldX, WATER_LEVEL + 1.15, lanternWorldZ);
    this.scene.add(lanternLight);

    // Chapter 2: Campfire Knoll
    const tentX = 12.1;
    const tentZ = -6.15;
    const tent = createCampTent(this.textures);
    tent.group.position.set(tentX, groundHeightAt(tentX, tentZ), tentZ);
    tent.group.rotation.y = -0.68;
    this.scene.add(tent.group);

    const fireX = 10.65;
    const fireZ = -4.25;
    const fireY = groundHeightAt(fireX, fireZ);
    this.fireOrigin.set(fireX, fireY + 0.52, fireZ);
    const campfire = createCampfire(this.textures);
    campfire.group.position.set(fireX, fireY, fireZ);
    this.scene.add(campfire.group);

    const benchX = CAMP_BENCH_POS.x;
    const benchZ = CAMP_BENCH_POS.z;
    const bench = createCampLogBench(this.textures);
    bench.position.set(benchX, groundHeightAt(benchX, benchZ), benchZ);
    bench.rotation.y = 0.72;
    this.scene.add(bench);

    const fireLight = new THREE.PointLight('#ff9240', day.fireBase + ch.fireBoost, 18, 1.45);
    fireLight.position.set(fireX, fireY + 0.92, fireZ);
    this.scene.add(fireLight);

    this.campPos.set(9.75, groundHeightAt(9.75, -5.05), -5.05);

    const signX = 13.4;
    const signZ = -3.7;
    const signpost = createPaydaySignpost(this.textures);
    signpost.position.set(signX, groundHeightAt(signX, signZ), signZ);
    signpost.rotation.y = -0.45;
    this.scene.add(signpost);

    // Chapter 3: Meadow
    const plantX = 3.85;
    const plantZ = 8.95;
    const meadowPlant = createMeadowPlant(
      this.textures.contactShadow,
      this.config.plantStage,
      this.config.plantWilted,
    );
    meadowPlant.position.set(plantX, groundHeightAt(plantX, plantZ), plantZ);
    meadowPlant.scale.setScalar(1.18);
    this.scene.add(meadowPlant);

    const meadowCairn = createTrailCairn(this.textures.contactShadow, 3);
    meadowCairn.position.set(4.95, groundHeightAt(4.95, 8.2), 8.2);
    this.scene.add(meadowCairn);
    addTrailLantern(MEADOW_LANTERN_POS.x, MEADOW_LANTERN_POS.z, -0.8);

    this.meadowPos.set(2.55, groundHeightAt(2.55, 9.45), 9.45);

    return {
      flames: campfire.flames,
      emberMat: campfire.emberMat,
      tentInteriorMat: tent.interiorMat,
      lanternGlowMat: pier.lanternGlowMat,
      meadowPlant,
      cairnGroup,
      fireLight,
      lanternLight,
      trailLanternLights,
      trailLanternMats,
      lanternPivots,
      benchGroup: bench,
    };
  }

  private buildPineRidgeCairns(zeroDays: number): THREE.Group {
    const group = new THREE.Group();
    const cairnCount = Math.max(1, Math.min(5, zeroDays || 2));
    for (let i = 0; i < cairnCount; i++) {
      const [cx, cz] = PINE_RIDGE_CAIRN_COORDS[i];
      const cairn = createTrailCairn(this.textures.contactShadow, i === 0 ? 4 : 3);
      cairn.position.set(cx, groundHeightAt(cx, cz), cz);
      cairn.rotation.y = i * 1.15;
      group.add(cairn);
    }
    return group;
  }

  private disposeSubtree(root: THREE.Object3D) {
    root.traverse(obj => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        for (const m of mat) m.dispose();
      } else if (mat) {
        mat.dispose();
      }
    });
  }

  /** Soft drifting campfire smoke puffs rising calmly in both day and night. */
  private buildCampfireSmoke(): THREE.InstancedMesh {
    const count = 10;
    const isNight = this.config.dayPhase === 'night';
    const geo = new THREE.SphereGeometry(0.16, 8, 6);
    const mat = new THREE.MeshBasicMaterial({
      color: isNight ? '#584c48' : '#e6dfd5',
      transparent: true,
      opacity: isNight ? 0.24 : 0.34,
      depthWrite: false,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.frustumCulled = false;
    for (let i = 0; i < count; i++) {
      this.smokePuffs.push({
        phase: i / count,
        speed: 0.22 + (i % 3) * 0.04,
        driftX: 0.28 + (i % 4) * 0.08,
        driftZ: -0.15 + ((i + 1) % 3) * 0.1,
      });
    }
    this.scene.add(mesh);
    return mesh;
  }

  /** Charming time-of-day valley wildlife: songbirds, butterflies, leaping lake fish, lakeside frog, and owls. */
  private buildLivingWildlife() {
    const schedule = resolveWildlifeSchedule(this.config.dayPhase, this.config.weather);
    const isNight = this.config.dayPhase === 'night';

    // 1. Gliding alpine birds (morning, afternoon, sunset)
    if (schedule.glidingBirds) {
      const birdColor = this.config.dayPhase === 'sunset' ? '#4d3a34' : '#3e3936';
      const birdSpecs: [number, number, number, number, number, number, number][] = [
        [-8.5, 4.0, 6.2, 4.4, 7.6, 0.26, 0.4],
        [-7.2, 4.8, 6.8, 4.9, 8.2, 0.25, 0.9],
        [1.8, -4.2, 7.5, 5.2, 7.0, 0.22, 2.3],
        [3.1, -3.5, 6.4, 4.6, 7.8, 0.23, 2.7],
        [6.5, 6.2, 7.2, 5.0, 8.5, 0.2, 4.6],
      ];
      for (let i = 0; i < birdSpecs.length; i++) {
        const [cx, cz, rx, rz, baseY, speed, phase] = birdSpecs[i];
        const rig = createAlpineBird(birdColor);
        rig.group.scale.setScalar(0.85 + (i % 3) * 0.14);
        this.scene.add(rig.group);
        this.birds.push({ rig, cx, cz, rx, rz, baseY, speed, phase, flapSpeed: 4.8 + (i % 3) * 0.7 });
      }
    }

    // 2. Perky perched woodland songbirds on Pine Ridge & Meadow cairns (morning & afternoon)
    if (schedule.perchedSongbirds) {
      const [ridgeCairnX, ridgeCairnZ] = PINE_RIDGE_CAIRN_COORDS[0];
      const perchSpots: { x: number; z: number; yOff: number; yaw: number; breast: string }[] = [
        { x: ridgeCairnX, z: ridgeCairnZ, yOff: 0.61, yaw: -0.9, breast: '#d6744c' }, // Pine Ridge cairn
        { x: 4.95, z: 8.2, yOff: 0.49, yaw: -1.6, breast: '#7aa3c2' }, // Golden Meadow cairn
      ];
      const count = this.config.dayPhase === 'morning' ? 2 : 1;
      for (let i = 0; i < count; i++) {
        const sp = perchSpots[i];
        const rig = createSongbird(sp.breast);
        const by = groundHeightAt(sp.x, sp.z) + sp.yOff;
        rig.group.position.set(sp.x, by, sp.z);
        rig.group.rotation.y = sp.yaw;
        this.scene.add(rig.group);
        this.songbirds.push({
          rig,
          baseX: sp.x,
          baseY: by,
          baseZ: sp.z,
          baseYaw: sp.yaw,
          phase: i * 2.4,
        });
      }
    }

    // 3. Warm meadow butterflies fluttering over wildflowers (dry morning, afternoon, sunset)
    if (schedule.butterflies) {
      const bfColors = ['#f6cb86', '#f2b191', '#f7e5bc', '#e8a87c'];
      const bfSpots: [number, number, number][] = [
        [3.8, 9.0, 1.3],
        [2.9, 8.6, 1.5],
        [-11.2, 6.0, 1.6],
        [4.5, 9.8, 1.4],
      ];
      for (let i = 0; i < bfSpots.length; i++) {
        const [cx, cz, radius] = bfSpots[i];
        const rig = createButterfly(bfColors[i % bfColors.length]);
        this.scene.add(rig.group);
        this.butterflies.push({
          rig,
          cx,
          cz,
          radius,
          baseY: groundHeightAt(cx, cz) + 0.75 + (i % 2) * 0.28,
          speed: 0.72 + i * 0.14,
          phase: i * 1.7,
        });
      }
    }

    // 4. Playful leaping golden-coral & silver-amber alpine lake trout in Mirror Lake (morning, afternoon, sunset)
    if (schedule.leapingFish) {
      const fishSpecs = [
        { x: 0.45, z: -4.45, yaw: 0.75, period: 5.4, phase: 0.8, arcLen: 0.95, arcHeight: 0.62, color: '#e28452' },
        { x: 2.55, z: -3.55, yaw: -2.1, period: 6.8, phase: 3.3, arcLen: 1.05, arcHeight: 0.68, color: '#d99e62' },
      ];
      for (const fs of fishSpecs) {
        const rig = createLakeFish(fs.color);
        rig.group.visible = false;
        this.scene.add(rig.group);

        const rippleGeo = new THREE.RingGeometry(0.08, 0.14, 18);
        rippleGeo.rotateX(-Math.PI / 2);
        const rippleMat = new THREE.MeshBasicMaterial({
          color: '#f5efe6',
          transparent: true,
          opacity: 0,
          depthWrite: false,
        });
        const ripple = new THREE.Mesh(rippleGeo, rippleMat);
        ripple.position.set(fs.x, WATER_LEVEL + 0.032, fs.z);
        ripple.visible = false;
        this.scene.add(ripple);

        this.leapingFish.push({
          rig,
          ripple,
          rippleMat,
          x: fs.x,
          z: fs.z,
          yaw: fs.yaw,
          period: fs.period,
          phase: fs.phase,
          arcLen: fs.arcLen,
          arcHeight: fs.arcHeight,
        });
      }
    }

    // 5. Cute mossy-green lakeside frog sitting on hero lily pad beside the pier (afternoon, sunset, night)
    if (schedule.lakesideFrog && this.lilyPads.length > 1) {
      const padIndex = 1; // [1.75, -2.75] right in Chapter 1's view next to Maxie's pier
      const pad = this.lilyPads[padIndex];
      const rig = createLakesideFrog();
      rig.group.scale.setScalar(1.08);
      rig.group.position.set(pad.group.position.x, pad.baseY + 0.015, pad.group.position.z);
      // Face warmly toward Maxie on the pier
      rig.group.rotation.y = Math.atan2(
        this.pierMaxiePos.x - pad.group.position.x,
        this.pierMaxiePos.z - pad.group.position.z,
      );
      this.scene.add(rig.group);
      this.lakesideFrog = { rig, padIndex, phase: 1.2 };
    }

    // 6. Cozy perched Tawny/Barn Owls (Campfire signpost at sunset/night + Pine Ridge lantern post at night)
    if (schedule.perchedOwls) {
      const owlPerches: { x: number; y: number; z: number; yaw: number }[] = [
        // Campfire Payday Signpost finial (Chapter 2)
        { x: 13.4, y: groundHeightAt(13.4, -3.7) + 1.93, z: -3.7, yaw: -2.2 },
      ];
      if (isNight) {
        // Pine Ridge trail lantern stake top (Chapter 0 — immediately visible when opening at night!)
        owlPerches.push({
          x: RIDGE_LANTERN_POS.x,
          y: groundHeightAt(RIDGE_LANTERN_POS.x, RIDGE_LANTERN_POS.z) + 1.12,
          z: RIDGE_LANTERN_POS.z,
          yaw: -1.1,
        });
      }
      for (let i = 0; i < owlPerches.length; i++) {
        const op = owlPerches[i];
        const rig = createPerchedOwl(isNight);
        rig.group.position.set(op.x, op.y, op.z);
        rig.group.rotation.y = op.yaw;
        this.scene.add(rig.group);
        this.perchedOwls.push({ rig, baseYaw: op.yaw, phase: i * 2.1 });
      }
    }

    // 7. Silent moonlit gliding Night Owl sweeping softly across the starry sky
    if (schedule.glidingOwl) {
      const rig = createGlidingOwl();
      rig.group.scale.setScalar(1.12);
      this.scene.add(rig.group);
      this.glidingOwl = {
        rig,
        cx: -3.5,
        cz: 1.5,
        rx: 10.5,
        rz: 7.2,
        baseY: 6.4,
        speed: 0.14,
        phase: 0.6,
        flapSpeed: 2.3,
      };
    }

    // 8. Gliding pair of Mirror Lake ducks (drake & hen) swimming peacefully across the water
    if (schedule.lakeDucks) {
      const duckSpecs = [
        { isDrake: true, cx: 2.25, cz: -4.85, rx: 1.85, rz: 1.15, speed: 0.24, phase: 0.4 },
        { isDrake: false, cx: 2.25, cz: -4.85, rx: 1.72, rz: 1.05, speed: 0.24, phase: -0.18 },
      ];
      for (const ds of duckSpecs) {
        const rig = createLakeDuck(ds.isDrake);
        this.scene.add(rig.group);
        this.lakeDucks.push({
          rig,
          cx: ds.cx,
          cz: ds.cz,
          rx: ds.rx,
          rz: ds.rz,
          speed: ds.speed,
          phase: ds.phase,
        });
      }
    }

    // 9. Charming alpine woodland rabbits nibbling & hopping gently on grassy clearings off the road
    if (schedule.woodlandRabbits) {
      for (const rs of RABBIT_SPOTS) {
        const rig = createWoodlandRabbit(rs.coat);
        const by = groundHeightAt(rs.x, rs.z);
        rig.group.position.set(rs.x, by, rs.z);
        rig.group.rotation.y = rs.yaw;
        this.scene.add(rig.group);
        this.rabbits.push({
          rig,
          baseX: rs.x,
          baseY: by,
          baseZ: rs.z,
          baseYaw: rs.yaw,
          phase: rs.phase,
          rx: rs.rx,
          rz: rs.rz,
        });
      }
    }
  }

  private buildAtmosphericMotes(initialColor: THREE.Color) {
    const rand = seededRand(5151);
    const isNight = this.config.dayPhase === 'night';
    const count = isNight ? 62 : 48;
    const geo = new THREE.OctahedronGeometry(isNight ? 0.056 : 0.048, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: initialColor.clone(),
      transparent: true,
      opacity: isNight ? 0.88 : 0.72,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.frustumCulled = false;

    const centers: [number, number, boolean][] = [
      [-11.2, 6.0, false],
      [-0.6, -3.5, false],
      [10.65, -4.25, true],
      [3.2, 9.1, false],
    ];

    for (let i = 0; i < count; i++) {
      const [cx, cz, isCampEmber] = centers[i % centers.length];
      const spread = isCampEmber ? 1.8 : 5.2;
      const bx = cx + (rand() - 0.5) * spread * 2;
      const bz = cz + (rand() - 0.5) * spread * 2;
      const by = Math.max(WATER_LEVEL + 0.4, groundHeightAt(bx, bz)) + 0.35 + rand() * 2.1;
      this.motes.push({
        baseX: bx,
        baseY: by,
        baseZ: bz,
        phase: rand() * Math.PI * 2,
        speed: 0.38 + rand() * 0.55,
        amp: 0.2 + rand() * 0.34,
        scale: 0.52 + rand() * 0.76,
        isCampEmber,
      });
    }

    this.scene.add(mesh);
    return mesh;
  }

  private buildJoySparks(): { mesh: THREE.InstancedMesh; mat: THREE.MeshBasicMaterial } {
    const count = 18;
    const geo = new THREE.OctahedronGeometry(0.052, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: '#ffe39c',
      transparent: true,
      opacity: 0.92,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.frustumCulled = false;
    mesh.visible = false;
    for (let i = 0; i < count; i++) {
      this.sparkOrigins.push(new THREE.Vector3());
      this.sparkVels.push(new THREE.Vector3());
    }
    this.scene.add(mesh);
    return { mesh, mat };
  }

  private snapMaxieToChapter(ch: number) {
    this.travelPath = null;
    this.travelDist = 0;
    this.travelSpeed = 0;
    this.travelRunBlend = 0;
    this.travelTurnBank = 0;
    this.sitBlend = ch === 2 || ch === 3 ? 1 : 0;

    if (ch === 0) {
      const x = -11.4 + Math.cos(this.walkTheta) * RIDGE_LOOP_RX;
      const z = 6.05 + Math.sin(this.walkTheta) * RIDGE_LOOP_RZ;
      this.maxie.root.position.set(x, groundHeightAt(x, z), z);
      this.travelYaw = Math.atan2(-Math.sin(this.walkTheta) * RIDGE_LOOP_RX, Math.cos(this.walkTheta) * RIDGE_LOOP_RZ);
      this.maxie.root.rotation.y = this.travelYaw;
    } else if (ch === 1) {
      this.maxie.root.position.copy(this.pierMaxiePos);
      this.travelYaw = this.pierMaxieYaw;
      this.maxie.root.rotation.set(0, this.pierMaxieYaw, 0);
    } else if (ch === 2) {
      this.maxie.root.position.copy(this.campPos);
      this.travelYaw = Math.atan2(10.65 - this.campPos.x, -4.25 - this.campPos.z);
      this.maxie.root.rotation.y = this.travelYaw;
    } else {
      this.maxie.root.position.copy(this.meadowPos);
      this.travelYaw = -0.62;
      this.maxie.root.rotation.y = this.travelYaw;
    }
  }

  public setChapter(idx: number) {
    const clamped = Math.max(0, Math.min(CHAPTER_CAMERAS.length - 1, idx));
    if (clamped === this.chapter) return;
    const prevChapter = this.chapter;
    this.chapter = clamped;
    this.cameraAutoGlide = true;

    // If Maxie is already blissfully overfed and low-floating, she CANNOT MOVE to the next landmark!
    // Instead she stays hovering in place and paddles her little paws helplessly in mid-air.
    if (this.treatCount >= OVERFED_FLOAT_TREATS) {
      this.travelPath = null;
      this.travelSpeed = 0;
      this.travelRunBlend = 0;
      this.overfedStruggleTimer = 1.45;
      return;
    }

    if (this.treatState === 'flight') {
      this.treatState = 'idle';
      this.treatMesh.visible = false;
    }

    if (this.config.reducedMotion) {
      this.snapMaxieToChapter(clamped);
      return;
    }

    // Launch the exact same Maxie on a natural, dry-land run from her live position to the new landmark
    this.travelCamStartPos.copy(this.camera.position);
    this.travelCamStartTarget.copy(this.controls.target);

    const fromPos = { x: this.maxie.root.position.x, z: this.maxie.root.position.z };
    const waypoints = buildChapterTravelWaypoints(fromPos, clamped);
    const path = buildSmoothTravelPath(waypoints, this.worldObstacles);
    if (path.totalLength < 0.25) {
      this.snapMaxieToChapter(clamped);
      return;
    }

    this.travelPath = path;
    this.travelDist = 0;
    this.travelYaw = this.maxie.root.rotation.y;
    if (this.travelSpeed < 0.15) {
      this.travelSpeed = prevChapter === 0 ? 0.42 : 0.08;
    }
    if (this.reactionTimer > 0.25) {
      this.reactionTimer = 0.25;
    }
  }

  public resetCamera() {
    this.cameraAutoGlide = true;
  }

  /** Spawn warm toasted-oat biscuit crumbs bursting lightly from Maxie's snout on catch. */
  private spawnTreatCrumbs(origin: THREE.Vector3) {
    this.sparkLife = 0.92;
    this.sparkMesh.visible = true;
    this.sparkMat.color.set('#e8be7d');
    for (let i = 0; i < this.sparkOrigins.length; i++) {
      const a = (i / this.sparkOrigins.length) * Math.PI * 2 + (i % 3) * 0.3;
      const spd = 0.35 + (i % 4) * 0.16;
      this.sparkOrigins[i].set(
        origin.x + Math.cos(a) * 0.04,
        origin.y + 0.02,
        origin.z + Math.sin(a) * 0.04,
      );
      this.sparkVels[i].set(
        Math.cos(a) * spd,
        0.55 + (i % 3) * 0.22,
        Math.sin(a) * spd,
      );
    }
  }

  /** Toss a warm golden dog biscuit along a natural parabolic arc toward Maxie's tracking snout. */
  public tossTreat() {
    if (this.disposed) return;
    // If a treat was already in flight or mid-chew when the user taps rapidly, count it so rapid clicks stay 1:1 with the treat counter
    if (this.treatState === 'flight' || this.treatState === 'chew') {
      this.treatCount += 1;
      if (this.treatCount >= OVERFED_FLOAT_TREATS) {
        this.travelPath = null;
        this.travelSpeed = 0;
        this.travelRunBlend = 0;
      }
    }
    this.maxie.snoutAnchor.getWorldPosition(this.treatEnd);
    // Launch naturally from a hand-toss point partway between viewer and Maxie so biscuit never looks oversized near the camera lens
    this.treatStart.lerpVectors(this.camera.position, this.treatEnd, 0.42);
    this.treatStart.y = Math.max(this.treatEnd.y + 0.35, this.treatStart.y - 0.15);
    this.treatLivePos.copy(this.treatStart);
    this.treatState = 'flight';
    this.treatTimer = 0;
    this.treatMesh.position.copy(this.treatStart);
    this.treatMesh.scale.setScalar(0.62);
    this.treatMesh.visible = true;
    this.foxReactTimer = Math.max(this.foxReactTimer, 0.75);
  }

  /** Check whether this pre-warmed scene matches the requested time-of-day, weather, and seasonal look. */
  public matchesEnvironment(dayPhase: DayPhase, weather: WeatherMood, isChristmas: boolean): boolean {
    return (
      !this.disposed &&
      this.config.dayPhase === dayPhase &&
      this.config.weather === weather &&
      this.config.isChristmas === isChristmas
    );
  }

  /** Pause or resume animation so a parked preloaded scene uses zero CPU/GPU until opened. */
  public setPaused(paused: boolean) {
    if (this.disposed || this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      if (this.timeoutId !== null) {
        clearTimeout(this.timeoutId);
        this.timeoutId = null;
      }
    } else {
      this.lastFrameMs = performance.now();
      this.scheduleNextFrame();
    }
  }

  /** Update user-data props (cairn count, meadow plant stage, savings goal boost) without rebuilding the 3D valley. */
  public syncDynamicProps(opts: {
    zeroDays: number;
    plantStage: number;
    plantWilted: boolean;
    savingsMet?: boolean;
    reducedMotion?: boolean;
  }) {
    if (this.disposed) return;
    if (opts.reducedMotion !== undefined) {
      this.config.reducedMotion = opts.reducedMotion;
    }
    if (opts.savingsMet !== undefined) {
      this.config.savingsMet = opts.savingsMet;
    }
    const nextCairnCount = Math.max(1, Math.min(5, opts.zeroDays || 2));
    const prevCairnCount = Math.max(1, Math.min(5, this.config.zeroDays || 2));
    this.config.zeroDays = opts.zeroDays;
    if (nextCairnCount !== prevCairnCount) {
      this.scene.remove(this.cairnGroup);
      this.disposeSubtree(this.cairnGroup);
      this.cairnGroup = this.buildPineRidgeCairns(opts.zeroDays);
      this.scene.add(this.cairnGroup);
    }

    if (opts.plantStage !== this.config.plantStage || opts.plantWilted !== this.config.plantWilted) {
      this.config.plantStage = opts.plantStage;
      this.config.plantWilted = opts.plantWilted;
      const plantX = 3.85;
      const plantZ = 8.95;
      this.scene.remove(this.meadowPlant);
      this.disposeSubtree(this.meadowPlant);
      this.meadowPlant = createMeadowPlant(
        this.textures.contactShadow,
        opts.plantStage,
        opts.plantWilted,
      );
      this.meadowPlant.position.set(plantX, groundHeightAt(plantX, plantZ), plantZ);
      this.meadowPlant.scale.setScalar(1.18);
      this.scene.add(this.meadowPlant);
    }
  }

  /** Reparent the live WebGL canvas into a visible modal container with instant frame-0 render. */
  public attachTo(
    newContainer: HTMLElement,
    opts: {
      chapter: number;
      zeroDays: number;
      plantStage: number;
      plantWilted: boolean;
      savingsMet?: boolean;
      reducedMotion: boolean;
      onPetMaxie?: (reaction: MaxieReactionType) => void;
      onWorldTap?: (kind: StoryWorldTapKind) => void;
      onReady?: () => void;
    },
  ) {
    if (this.disposed) return;
    this.resizeObserver.unobserve(this.container);
    this.container = newContainer;
    if (this.renderer.domElement.parentElement !== newContainer) {
      newContainer.appendChild(this.renderer.domElement);
    }
    this.resizeObserver.observe(newContainer);

    this.config.onPetMaxie = opts.onPetMaxie;
    this.config.onWorldTap = opts.onWorldTap;
    this.config.onReady = opts.onReady;
    this.syncDynamicProps(opts);

    // Snap cleanly to requested chapter, camera framing, and Maxie posture before frame 0
    this.chapter = Math.max(0, Math.min(CHAPTER_CAMERAS.length - 1, opts.chapter));
    this.cameraAutoGlide = true;
    this.reactionTimer = 0;
    this.campfireStokeTimer = 0;
    this.bellyBounceTimer = 0;
    this.smoothedGazeYaw = 0;
    this.treatState = 'idle';
    this.treatTimer = 0;
    this.treatCount = 0;
    this.smoothChonk = 0;
    this.floatBlend = 0;
    this.overfedStruggleTimer = 0;
    this.treatMesh.visible = false;
    this.handleResize();

    const day = DAY_LIGHTING[this.config.dayPhase];
    const chCam = CHAPTER_CAMERAS[this.chapter];
    this.computeChapterSky(day, chCam, this.desiredSky);
    (this.scene.background as THREE.Color).copy(this.desiredSky);
    this.fog.color.copy(this.desiredSky);
    this.computeFraming(chCam, this.desiredCamPos, this.desiredTarget);
    this.camera.position.copy(this.desiredCamPos);
    this.controls.target.copy(this.desiredTarget);
    this.controls.update();

    this.snapMaxieToChapter(this.chapter);
    this.animateMaxie(this.elapsed, 0);
    this.animateCompanions(this.elapsed, 0);
    this.renderer.render(this.scene, this.camera);
    opts.onReady?.();
    this.setPaused(false);
  }

  /** Pause and park the canvas in an offscreen staging host so reopening Cycle Story is instant. */
  public detachToStaging(stagingEl: HTMLElement) {
    if (this.disposed) return;
    this.setPaused(true);
    this.treatState = 'idle';
    this.treatTimer = 0;
    this.treatCount = 0;
    this.smoothChonk = 0;
    this.floatBlend = 0;
    this.overfedStruggleTimer = 0;
    this.campfireStokeTimer = 0;
    this.bellyBounceTimer = 0;
    this.treatMesh.visible = false;
    this.config.onPetMaxie = undefined;
    this.config.onWorldTap = undefined;
    this.config.onReady = undefined;
    this.resizeObserver.unobserve(this.container);
    this.container = stagingEl;
    if (this.renderer.domElement.parentElement !== stagingEl) {
      stagingEl.appendChild(this.renderer.domElement);
    }
  }

  private nextVariedReaction(): MaxieReactionType {
    if (this.reactionDeck.length === 0) {
      const pool = [...ALL_REACTIONS];
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      if (this.lastReaction && pool[pool.length - 1] === this.lastReaction && pool.length > 1) {
        [pool[0], pool[pool.length - 1]] = [pool[pool.length - 1], pool[0]];
      }
      this.reactionDeck = pool;
    }
    const chosen = this.reactionDeck.pop() ?? 'happyHop';
    this.lastReaction = chosen;
    return chosen;
  }

  public triggerReaction(forced?: MaxieReactionType): MaxieReactionType {
    const reaction = forced ?? this.nextVariedReaction();
    this.activeReaction = reaction;
    this.reactionDuration = reaction === 'headTilt' || reaction === 'pawShake' ? 1.7 : 1.45;
    this.reactionTimer = this.reactionDuration;
    this.reactionTiltSign = Math.random() < 0.5 ? 1 : -1;
    this.foxReactTimer = Math.max(this.foxReactTimer, 0.75);

    this.sparkLife = 1.0;
    this.sparkMesh.visible = true;
    // Vary particle warmth by reaction type
    const sparkPalette: Record<MaxieReactionType, string> = {
      happyHop: '#ffe296',
      playBow: '#f7b987',
      happySpin: '#ffd47a',
      headTilt: '#f2b8a2',
      pawShake: '#f8d8a8',
    };
    this.sparkMat.color.set(sparkPalette[reaction]);

    const base = this.maxie.root.position;
    const isGentle = reaction === 'headTilt' || reaction === 'pawShake';
    for (let i = 0; i < this.sparkOrigins.length; i++) {
      const a = (i / this.sparkOrigins.length) * Math.PI * 2 + (i % 3) * 0.24;
      const spd = (isGentle ? 0.45 : 0.85) + (i % 4) * (isGentle ? 0.18 : 0.28);
      this.sparkOrigins[i].set(
        base.x + Math.cos(a) * (isGentle ? 0.22 : 0.08),
        base.y + 0.88,
        base.z + Math.sin(a) * (isGentle ? 0.22 : 0.08),
      );
      this.sparkVels[i].set(
        Math.cos(a) * spd,
        (isGentle ? 1.05 : 1.48) + (i % 3) * 0.32,
        Math.sin(a) * spd,
      );
    }
    return reaction;
  }

  private buildWorldLivelinessAndProxies() {
    // 1. Expanding water ripple pool (raindrops, lake taps, splash moments)
    const rippleGeo = new THREE.RingGeometry(0.11, 0.175, 24);
    rippleGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 6; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#eff7ff',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(rippleGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.waterRipples.push({ mesh, mat, age: -1, maxAge: 1.6, maxScale: 2.6 });
    }

    // 2. Soft low drifting mist ribbons above Mirror Lake (active on morning, sunset, rain/storm)
    this.mistTex = createSoftMistTexture();
    const mistGeo = new THREE.PlaneGeometry(3.4, 1.85);
    mistGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#f2f6fb',
        map: this.mistTex ?? undefined,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(mistGeo, mat);
      const baseX = LAKE_CENTER_X + (i - 1.5) * 1.45;
      const baseZ = LAKE_CENTER_Z + ((i % 2 === 0 ? -1 : 1) * 0.95);
      mesh.position.set(baseX, WATER_LEVEL + 0.09 + i * 0.04, baseZ);
      mesh.rotation.y = i * 0.65;
      mesh.visible = false;
      this.scene.add(mesh);
      this.lakeMist.push({
        mesh,
        mat,
        baseX,
        baseZ,
        phase: i * 1.55,
        speed: 0.24 + i * 0.05,
      });
    }

    // 3. Soft snout breath puffs for crisp alpine morning & starry night scenes
    const breathGeo = new THREE.IcosahedronGeometry(0.052, 1);
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#f4f8ff',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(breathGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.breathPuffs.push({ mesh, mat, age: -1, velY: 0.26, velFwd: 0.18 });
    }

    // 4. Invisible layer-1 hit proxies for tactile campfire stoking & lake splashing
    const proxyMat = new THREE.MeshBasicMaterial({ visible: false });
    const fireProxyGeo = new THREE.SphereGeometry(0.95, 10, 8);
    this.campfireHitProxy = new THREE.Mesh(fireProxyGeo, proxyMat);
    this.campfireHitProxy.position.set(10.65, groundHeightAt(10.65, -4.25) + 0.52, -4.25);
    this.campfireHitProxy.layers.set(1);
    this.campfireHitProxy.name = 'CampfireHitProxy';
    this.scene.add(this.campfireHitProxy);

    const lakeProxyGeo = new THREE.CylinderGeometry(4.1, 4.1, 0.24, 16);
    this.lakeHitProxy = new THREE.Mesh(lakeProxyGeo, proxyMat);
    this.lakeHitProxy.position.set(LAKE_CENTER_X, WATER_LEVEL + 0.04, LAKE_CENTER_Z);
    this.lakeHitProxy.layers.set(1);
    this.lakeHitProxy.name = 'LakeHitProxy';
    this.scene.add(this.lakeHitProxy);

    // 5. Interactive proxies for Meadow plant, Pier lantern & Moored rowboat
    this.plantHitProxy = new THREE.Mesh(new THREE.SphereGeometry(0.65, 8, 6), proxyMat);
    this.plantHitProxy.position.set(3.85, groundHeightAt(3.85, 8.95) + 0.55, 8.95);
    this.plantHitProxy.layers.set(1);
    this.plantHitProxy.name = 'PlantHitProxy';
    this.scene.add(this.plantHitProxy);

    this.lanternHitProxy = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 6), proxyMat);
    this.lanternHitProxy.position.copy(this.pierLanternWorldPos);
    this.lanternHitProxy.layers.set(1);
    this.lanternHitProxy.name = 'LanternHitProxy';
    this.scene.add(this.lanternHitProxy);

    this.boatHitProxy = new THREE.Mesh(new THREE.SphereGeometry(1.15, 10, 8), proxyMat);
    if (this.mooredBoat) {
      this.boatHitProxy.position.set(this.mooredBoat.position.x, WATER_LEVEL + 0.25, this.mooredBoat.position.z);
    } else {
      this.boatHitProxy.position.set(5.45, WATER_LEVEL + 0.25, -5.55);
    }
    this.boatHitProxy.layers.set(1);
    this.boatHitProxy.name = 'BoatHitProxy';
    this.scene.add(this.boatHitProxy);

    // 6. Soft paw dust puff pool for realistic trail running kick-ups
    this.dustSpriteTex = createSoftCircleTexture();
    for (let i = 0; i < 10; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.dustSpriteTex ?? undefined,
        color: '#cbb698',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.scene.add(sprite);
      this.pawDustPuffs.push({ sprite, mat, age: -1, vx: 0, vy: 0, vz: 0 });
    }
  }

  /** Build all Valley companions (Fox Den + Roaming Fox, Camp Cat, Doe & Fawn, Ducklings, Squirrel) & cozy lived-in props. */
  private buildCompanionsAndLivedInProps(isNight: boolean) {
    // 1. Cozy permanent Fox Den & resident 4-legged Valley Fox living in the Pine Ridge hillside clearing
    const foxDen = createFoxDen(this.textures);
    const denYaw = Math.atan2(FOX_ROAM_CENTER.x - FOX_DEN_POS.x, FOX_ROAM_CENTER.z - FOX_DEN_POS.z);
    foxDen.position.set(FOX_DEN_POS.x, groundHeightAt(FOX_DEN_POS.x, FOX_DEN_POS.z) - 0.02, FOX_DEN_POS.z);
    foxDen.rotation.y = denYaw;
    this.scene.add(foxDen);

    this.valleyFox = createValleyFox(this.textures);
    const initFx = isNight ? FOX_DEN_POS.x + Math.sin(denYaw) * 0.92 : FOX_ROAM_CENTER.x + FOX_ROAM_RX;
    const initFz = isNight ? FOX_DEN_POS.z + Math.cos(denYaw) * 0.92 : FOX_ROAM_CENTER.z;
    this.foxPos.set(initFx, groundHeightAt(initFx, initFz), initFz);
    this.foxYaw = isNight ? denYaw : 0;
    this.valleyFox.group.position.copy(this.foxPos);
    this.valleyFox.group.rotation.y = this.foxYaw;
    this.scene.add(this.valleyFox.group);

    // 2. Sleepy ginger Camp Cat curled warmly on the left half of the cedar log bench
    this.campCat = createCampCat();
    this.campCat.group.position.set(-0.28, 0.382, 0.02);
    this.campCat.group.rotation.y = 0.28;
    this.benchGroup.add(this.campCat.group);

    // 3. Two steaming enamel camp mugs resting beside the bench on a small flat cedar log slice
    this.campMugs = createCampMugs();
    const mugTableX = CAMP_MUGS_POS.x;
    const mugTableZ = CAMP_MUGS_POS.z;
    const mugTableY = groundHeightAt(mugTableX, mugTableZ);
    const coaster = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.27, 0.22, 12),
      new THREE.MeshStandardMaterial({ color: '#6b4e38', roughness: 0.9, metalness: 0.02 }),
    );
    coaster.position.set(mugTableX, mugTableY + 0.1, mugTableZ);
    coaster.castShadow = !this.isSoftwareGl;
    coaster.receiveShadow = true;
    this.scene.add(coaster);
    this.campMugs.group.position.set(mugTableX, mugTableY + 0.21, mugTableZ);
    this.campMugs.group.rotation.y = 0.55;
    this.scene.add(this.campMugs.group);

    // 4. Cheeky woodland red squirrel perched atop the firewood stack blanket
    this.campSquirrel = createCampSquirrel();
    this.campSquirrel.group.position.set(0.04, 0.452, -0.02);
    this.campSquirrel.group.rotation.y = -0.75;
    this.firewoodGroup.add(this.campSquirrel.group);

    // 5. Camp fairy string lights draped gracefully behind the camp tent between two rustic timber stakes
    const stakeMat = new THREE.MeshStandardMaterial({ color: '#5b4230', roughness: 0.9 });
    const p1x = CAMP_FAIRY_POLE_A.x;
    const p1z = CAMP_FAIRY_POLE_A.z;
    const p2x = CAMP_FAIRY_POLE_B.x;
    const p2z = CAMP_FAIRY_POLE_B.z;
    const p1y = groundHeightAt(p1x, p1z) + 1.88;
    const p2y = groundHeightAt(p2x, p2z) + 1.88;
    for (const [sx, sz, sy] of [
      [p1x, p1z, p1y],
      [p2x, p2z, p2y],
    ]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.055, 2.05, 7), stakeMat);
      pole.position.set(sx, sy - 0.95, sz);
      pole.castShadow = !this.isSoftwareGl;
      this.scene.add(pole);
    }
    this.campFairyLights = createCampFairyLights(
      new THREE.Vector3(p1x, p1y, p1z),
      new THREE.Vector3(p2x, p2y, p2z),
      isNight,
      Boolean(this.config.savingsMet),
    );
    this.scene.add(this.campFairyLights.group);

    // 6. Graceful Alpine Doe & Spotted Fawn grazing peacefully on the sunlit hill across Mirror Lake
    this.alpineDoe = createAlpineDeer(this.textures, false);
    const doeX = DEER_DOE_POS.x;
    const doeZ = DEER_DOE_POS.z;
    this.alpineDoe.group.position.set(doeX, groundHeightAt(doeX, doeZ), doeZ);
    this.alpineDoe.group.rotation.y = -2.25;
    this.scene.add(this.alpineDoe.group);

    this.alpineFawn = createAlpineDeer(this.textures, true);
    const fawnX = DEER_FAWN_POS.x;
    const fawnZ = DEER_FAWN_POS.z;
    this.alpineFawn.group.position.set(fawnX, groundHeightAt(fawnX, fawnZ), fawnZ);
    this.alpineFawn.group.rotation.y = -2.05;
    this.scene.add(this.alpineFawn.group);

    // 7. 3 fluffy ducklings trailing behind the Mirror Lake hen + shared duck family hit proxy
    if (this.lakeDucks.length > 0) {
      const offsets = [-0.46, -0.62, -0.78];
      for (const phaseOffset of offsets) {
        const rig = createDuckling();
        this.scene.add(rig.group);
        this.ducklings.push({ rig, phaseOffset });
      }
      this.ducksHitProxy = new THREE.Mesh(
        new THREE.SphereGeometry(0.9, 8, 6),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      this.ducksHitProxy.layers.set(1);
      this.ducksHitProxy.name = 'DucksHitProxy';
      this.scene.add(this.ducksHitProxy);
    }

    // 8. Distant cozy alpine cabin with lit warm window & thin smoke on the far north-west ridge
    this.distantCabin = createDistantCabin(isNight);
    const cabX = DISTANT_CABIN_POS.x;
    const cabZ = DISTANT_CABIN_POS.z;
    this.distantCabin.group.position.set(cabX, groundHeightAt(cabX, cabZ) - 0.08, cabZ);
    this.distantCabin.group.rotation.y = 0.72;
    this.scene.add(this.distantCabin.group);
  }

  private spawnJoyBurstAt(x: number, y: number, z: number, colorHex: string) {
    this.sparkLife = 0.85;
    this.sparkMesh.visible = true;
    this.sparkMat.color.set(colorHex);
    for (let i = 0; i < this.sparkOrigins.length; i++) {
      const a = (i / this.sparkOrigins.length) * Math.PI * 2 + (i % 3) * 0.25;
      const spd = 0.42 + (i % 4) * 0.16;
      this.sparkOrigins[i].set(x + Math.cos(a) * 0.08, y, z + Math.sin(a) * 0.08);
      this.sparkVels[i].set(Math.cos(a) * spd, 0.85 + (i % 3) * 0.24, Math.sin(a) * spd);
    }
  }

  private spawnWaterRipple(x: number, z: number, maxScale = 2.6, maxAge = 1.6) {
    let slot = this.waterRipples.find(r => r.age < 0);
    if (!slot) {
      slot = this.waterRipples.reduce((oldest, cur) => (cur.age > oldest.age ? cur : oldest), this.waterRipples[0]);
    }
    if (!slot) return;
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.maxScale = maxScale;
    slot.mesh.position.set(x, WATER_LEVEL + 0.036, z);
    slot.mesh.scale.setScalar(0.35);
    slot.mat.opacity = 0.45;
    slot.mesh.visible = true;
  }

  private nudgeFishSplash(x: number, z: number) {
    if (this.leapingFish.length === 0) return;
    const motionMult = this.config.reducedMotion ? 0.2 : 1.0;
    if (motionMult <= 0) return;
    let best = this.leapingFish[0];
    let bestD2 = Infinity;
    for (const lf of this.leapingFish) {
      const dx = lf.x - x;
      const dz = lf.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = lf;
      }
    }
    const cyc = (this.elapsed * motionMult + best.phase) % best.period;
    if (cyc > 1.2) {
      best.phase = Math.max(0, best.period - ((this.elapsed * motionMult) % best.period) + 0.04);
    }
  }

  private spawnCampfireStokeSparks() {
    this.sparkLife = 1.0;
    this.sparkMesh.visible = true;
    this.sparkMat.color.set('#ffb457');
    for (let i = 0; i < this.sparkOrigins.length; i++) {
      const a = (i / this.sparkOrigins.length) * Math.PI * 2 + (i % 3) * 0.28;
      const r = 0.1 + (i % 4) * 0.08;
      this.sparkOrigins[i].set(
        this.fireOrigin.x + Math.cos(a) * r,
        this.fireOrigin.y + 0.14 + (i % 3) * 0.08,
        this.fireOrigin.z + Math.sin(a) * r,
      );
      this.sparkVels[i].set(
        Math.cos(a) * (0.28 + (i % 3) * 0.12),
        1.55 + (i % 4) * 0.36,
        Math.sin(a) * (0.28 + (i % 3) * 0.12),
      );
    }
  }

  private computeAmbientGazeYaw(): number {
    const mx = this.maxie.root.position.x;
    const mz = this.maxie.root.position.z;
    const myYaw = this.maxie.root.rotation.y;
    let bestTarget: THREE.Vector3 | null = null;
    let bestD2 = 34; // ~5.8m max notice radius

    for (const bf of this.butterflies) {
      const p = bf.rig.group.position;
      const d2 = (p.x - mx) * (p.x - mx) + (p.z - mz) * (p.z - mz);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestTarget = p;
      }
    }
    for (const lf of this.leapingFish) {
      if (!lf.rig.group.visible) continue;
      const p = lf.rig.group.position;
      const d2 = (p.x - mx) * (p.x - mx) + (p.z - mz) * (p.z - mz);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestTarget = p;
      }
    }
    for (const rb of this.rabbits) {
      const p = rb.rig.group.position;
      const d2 = (p.x - mx) * (p.x - mx) + (p.z - mz) * (p.z - mz);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestTarget = p;
      }
    }
    if (!bestTarget) return 0;
    const worldAngle = Math.atan2(bestTarget.x - mx, bestTarget.z - mz);
    const rel = this.shortestAngleDelta(worldAngle, myYaw);
    if (Math.abs(rel) > 1.25) return 0;
    return THREE.MathUtils.clamp(rel * 0.45, -0.22, 0.22);
  }

  private hitTestInteractive(
    e: PointerEvent,
  ): { kind: 'maxie' | StoryWorldTapKind; point: THREE.Vector3 } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const targets: THREE.Object3D[] = [
      this.maxie.hitProxy,
      this.valleyFox.hitProxy,
      this.campCat.hitProxy,
      this.alpineDoe.hitProxy,
      this.alpineFawn.hitProxy,
      this.plantHitProxy,
      this.lanternHitProxy,
      this.boatHitProxy,
      this.campfireHitProxy,
    ];
    if (this.ducksHitProxy) targets.push(this.ducksHitProxy);
    targets.push(this.lakeHitProxy);

    const hits = this.raycaster.intersectObjects(targets, false);
    if (hits.length === 0) return null;
    const first = hits[0];
    if (first.object === this.maxie.hitProxy) return { kind: 'maxie', point: first.point };
    if (first.object === this.valleyFox.hitProxy) return { kind: 'fox', point: first.point };
    if (first.object === this.campCat.hitProxy) return { kind: 'cat', point: first.point };
    if (first.object === this.alpineDoe.hitProxy || first.object === this.alpineFawn.hitProxy) {
      return { kind: 'deer', point: first.point };
    }
    if (first.object === this.ducksHitProxy) return { kind: 'ducks', point: first.point };
    if (first.object === this.plantHitProxy) return { kind: 'plant', point: first.point };
    if (first.object === this.lanternHitProxy) return { kind: 'lantern', point: first.point };
    if (first.object === this.boatHitProxy) return { kind: 'boat', point: first.point };
    if (first.object === this.campfireHitProxy) return { kind: 'campfire', point: first.point };
    if (first.object === this.lakeHitProxy) return { kind: 'lake', point: first.point };
    return null;
  }

  private handleResize() {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const nextPortrait = width / height < 0.85;
    if (nextPortrait !== this.isPortrait) {
      this.isPortrait = nextPortrait;
      this.camera.fov = this.isPortrait ? 50 : 44;
    }
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  /** Sample vertical surface height + pier plank blend so Maxie steps smoothly onto level wooden boards. */
  private sampleMaxieSurface(x: number, z: number): { y: number; pierBlend: number } {
    const terrainY = groundHeightAt(x, z);
    const { along, lateral } = projectOntoPier(x, z);
    if (along > -0.45 && along < 3.9 && Math.abs(lateral) < 0.85) {
      const t = THREE.MathUtils.clamp((along + 0.45) / 0.7, 0, 1);
      const ramp = t * t * (3 - 2 * t);
      const pierY = WATER_LEVEL + 0.538;
      return { y: THREE.MathUtils.lerp(terrainY, pierY, ramp), pierBlend: ramp };
    }
    return { y: terrainY, pierBlend: 0 };
  }

  /** Shortest signed angular delta (-PI..PI) for smooth organic steering. */
  private shortestAngleDelta(target: number, current: number): number {
    let d = (target - current) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  /** Sample terrain pitch & roll under Maxie so paws follow hill slopes flush (level on pier planks). */
  private alignRootToTerrain(x: number, z: number, yaw: number, pierBlend = 0) {
    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);
    const leftX = Math.cos(yaw);
    const leftZ = -Math.sin(yaw);

    const hFwd = groundHeightAt(x + fwdX * 0.3, z + fwdZ * 0.3);
    const hBack = groundHeightAt(x - fwdX * 0.3, z - fwdZ * 0.3);
    const hLeft = groundHeightAt(x + leftX * 0.2, z + leftZ * 0.2);
    const hRight = groundHeightAt(x - leftX * 0.2, z - leftZ * 0.2);

    const slopeWeight = 1 - pierBlend;
    this.maxie.root.rotation.y = yaw;
    this.maxie.root.rotation.x = THREE.MathUtils.clamp(-Math.atan2(hFwd - hBack, 0.6), -0.32, 0.32) * slopeWeight;
    this.maxie.root.rotation.z = THREE.MathUtils.clamp(Math.atan2(hLeft - hRight, 0.4), -0.26, 0.26) * slopeWeight;
  }

  /**
   * Apply biomechanical 4-joint canine walk kinematics (hip -> knee -> ankle -> paw).
   * Returns exact vertical body height required for this leg's paw sole to rest flush at y = 0.
   */
  private applyWalkLeg(leg: LegRig, phase: number, isFront: boolean, blend: number): { bodyY: number; inStance: boolean } {
    const pose = solveCanineWalkLeg(phase, isFront, blend);
    leg.hip.rotation.set(pose.hipX, 0, 0);
    leg.knee.rotation.set(pose.kneeX, 0, 0);
    leg.ankle.rotation.set(pose.ankleX, 0, 0);
    leg.paw.rotation.set(pose.pawX, 0, 0);
    const hipY = isFront ? FRONT_LEG.hipY : HIND_LEG.hipY;
    return { bodyY: -hipY + pose.reach, inStance: pose.inStance };
  }

  /** Apply unified walk-to-canter 4-joint canine gait kinematics for smooth cross-valley running. */
  private applyGaitLeg(
    leg: LegRig,
    phase: number,
    isFront: boolean,
    moveBlend: number,
    runBlend: number,
  ): { bodyY: number; inStance: boolean } {
    const pose = solveCanineGaitLeg(phase, isFront, moveBlend, runBlend);
    leg.hip.rotation.set(pose.hipX, 0, 0);
    leg.knee.rotation.set(pose.kneeX, 0, 0);
    leg.ankle.rotation.set(pose.ankleX, 0, 0);
    leg.paw.rotation.set(pose.pawX, 0, 0);
    const hipY = isFront ? FRONT_LEG.hipY : HIND_LEG.hipY;
    return { bodyY: -hipY + pose.reach, inStance: pose.inStance };
  }

  /** Smoothly blend a single 4-joint limb from its current gait angles into a ballistic airborne jump pose. */
  private blendLegToPose(leg: LegRig, target: LegJointPose, weight: number) {
    leg.hip.rotation.x = THREE.MathUtils.lerp(leg.hip.rotation.x, target.hipX, weight);
    leg.knee.rotation.x = THREE.MathUtils.lerp(leg.knee.rotation.x, target.kneeX, weight);
    leg.ankle.rotation.x = THREE.MathUtils.lerp(leg.ankle.rotation.x, target.ankleX, weight);
    leg.paw.rotation.x = THREE.MathUtils.lerp(leg.paw.rotation.x, target.pawX, weight);
  }

  /** Smoothly blend a single 4-joint limb from its current standing/moving pose into seated angles. */
  private blendLegTowardSeated(
    leg: LegRig,
    a1: number,
    a2: number,
    a3: number,
    bodyPitch: number,
    hipYRot: number,
    pawXOverride: number | null,
    sitWeight: number,
  ) {
    const sHip = a1 - bodyPitch;
    const sKnee = a2 - a1;
    const sAnkle = a3 - a2;
    const sPaw = pawXOverride !== null ? pawXOverride : -a3;
    leg.hip.rotation.x = THREE.MathUtils.lerp(leg.hip.rotation.x, sHip, sitWeight);
    leg.hip.rotation.y = THREE.MathUtils.lerp(leg.hip.rotation.y, hipYRot, sitWeight);
    leg.knee.rotation.x = THREE.MathUtils.lerp(leg.knee.rotation.x, sKnee, sitWeight);
    leg.ankle.rotation.x = THREE.MathUtils.lerp(leg.ankle.rotation.x, sAnkle, sitWeight);
    leg.paw.rotation.x = THREE.MathUtils.lerp(leg.paw.rotation.x, sPaw, sitWeight);
  }

  /** Apply seamless morph-target chubby belly fullness, chest puff, wider stance, and shifted plush tail root. */
  private applyChonkMorph(c: number, bellySquish = 0) {
    const m = this.maxie;
    const infl = m.torsoMesh.morphTargetInfluences;
    if (infl && infl.length > 0) {
      infl[0] = THREE.MathUtils.clamp(c, 0, 1.15);
    }
    const bounceX = 1 + bellySquish * 0.075;
    const bounceY = 1 - bellySquish * 0.065;
    const bounceZ = 1 + bellySquish * 0.04;
    m.torsoChonkGroup.scale.set(bounceX, bounceY, bounceZ);
    m.torsoChonkGroup.position.y = -0.022 * c - bellySquish * 0.014;

    const outset = 0.072 * c;
    m.legFL.hip.position.x = -(0.124 + outset);
    m.legFR.hip.position.x = 0.124 + outset;
    m.legBL.hip.position.x = -(0.126 + outset);
    m.legBR.hip.position.x = 0.126 + outset;

    const ruffS = 1 + 0.18 * c;
    m.chestRuff.scale.set(ruffS, 1 + 0.12 * c, ruffS);
    const neckS = 1 + 0.18 * c;
    m.neckMesh.scale.set(neckS, 1, neckS);
    const cheekS = 1 + 0.2 * c;
    m.cheekL.scale.setScalar(cheekS);
    m.cheekR.scale.setScalar(cheekS);
    m.tailPivot.position.set(0, 0.112 + 0.045 * c, -0.448 - 0.095 * c);
  }

  /** Calm, fluid two-segment Siberian Husky sickle-tail wave (natural speeds — never frantic). */
  private applyTailWag(
    t: number,
    pitchBase: number,
    yawBase: number,
    freq: number,
    amp: number,
    extraRoll = 0,
  ) {
    const m = this.maxie;
    const wave = Math.sin(t * freq);
    const tipWave = Math.sin(t * freq - 0.85);
    const bob = Math.sin(t * freq * 2) * 0.032;
    const tipBob = Math.sin(t * freq * 2 - 0.7) * 0.048;
    m.tailPivot.rotation.set(pitchBase + bob, yawBase + wave * amp * 0.26, wave * amp + extraRoll);
    m.tailTipPivot.rotation.set(tipBob, tipWave * amp * 0.24, tipWave * amp * 0.68);
  }

  /** Overlay natural head-tracking, catch snap, jaw chewing, and swallow gulp when Maxie is eating a treat. */
  private applyTreatHeadOverlay(dt: number, baseHeadPitch: number, baseHeadYaw: number, baseHeadRoll: number) {
    const m = this.maxie;
    if (this.treatState === 'idle') {
      m.chinGroup.rotation.x = THREE.MathUtils.damp(m.chinGroup.rotation.x, 0, 12, dt);
      return;
    }

    if (this.treatState === 'flight') {
      const u = THREE.MathUtils.clamp(this.treatTimer / this.treatFlightDuration, 0, 1);
      // Compute live look direction from Maxie's head toward the arcing biscuit
      this.maxie.headGroup.getWorldPosition(this.tmpVec);
      const dx = this.treatLivePos.x - this.tmpVec.x;
      const dy = this.treatLivePos.y - this.tmpVec.y;
      const dz = this.treatLivePos.z - this.tmpVec.z;
      const horiz = Math.max(0.08, Math.hypot(dx, dz));
      const worldYawToTreat = Math.atan2(dx, dz);
      const relYaw = THREE.MathUtils.clamp(this.shortestAngleDelta(worldYawToTreat, this.maxie.root.rotation.y), -0.68, 0.68);
      const targetLookPitch = THREE.MathUtils.clamp(-Math.atan2(dy, horiz), -0.62, 0.28);

      const trackWeight = Math.sin(Math.min(1, u * 1.15) * Math.PI * 0.5);
      // Gentle crouch anticipation before catching, then slight upward lunge & jaw open right before impact
      const catchSnap = u > 0.72 ? Math.sin(((u - 0.72) / 0.28) * Math.PI) : 0;
      const crouchAnticipate = u < 0.75 ? Math.sin((u / 0.75) * Math.PI) * 0.032 : 0;
      m.bodyGroup.position.y += catchSnap * 0.055 - crouchAnticipate;
      m.headGroup.rotation.set(
        THREE.MathUtils.lerp(baseHeadPitch, targetLookPitch, trackWeight * 0.85) - catchSnap * 0.14,
        THREE.MathUtils.lerp(baseHeadYaw, relYaw, trackWeight * 0.85),
        baseHeadRoll * 0.5,
      );
      m.chinGroup.rotation.x = catchSnap * 0.28;
      // Perky attentive ears tracking the treat
      m.earL.rotation.x = THREE.MathUtils.damp(m.earL.rotation.x, 0.14, 10, dt);
      m.earR.rotation.x = THREE.MathUtils.damp(m.earR.rotation.x, 0.14, 10, dt);
    } else if (this.treatState === 'chew') {
      const u = THREE.MathUtils.clamp(this.treatTimer / this.treatChewDuration, 0, 1);
      // 4 natural rhythmic canine munch chomps with soft head chew bob
      const chomp = Math.max(0, Math.sin(u * Math.PI * 8));
      const chompEase = chomp * chomp;
      m.chinGroup.rotation.x = chompEase * 0.23;
      m.headGroup.rotation.set(
        baseHeadPitch + 0.08 + Math.sin(u * Math.PI * 8) * 0.065,
        baseHeadYaw + Math.sin(u * Math.PI * 4) * 0.07,
        baseHeadRoll + Math.sin(u * Math.PI * 4) * 0.06,
      );
      m.tongue.rotation.x = 0.18 + chomp * 0.12;
    } else if (this.treatState === 'swallow') {
      const u = THREE.MathUtils.clamp(this.treatTimer / this.treatSwallowDuration, 0, 1);
      const gulp = Math.sin(u * Math.PI);
      m.chinGroup.rotation.x = THREE.MathUtils.damp(m.chinGroup.rotation.x, 0.03 * gulp, 14, dt);
      m.headGroup.rotation.set(
        baseHeadPitch - gulp * 0.16,
        baseHeadYaw * 0.5,
        baseHeadRoll * 0.5,
      );
    }
  }

  private animateMaxie(t: number, dt: number) {
    this.animateMaxieCore(t, dt);
    this.animateMaxieMicroDetails(t, dt);
  }

  /** Natural blinking eyelids, joyful squint on pet/chew, micro ear-flicks & trail paw dust puffs. */
  private animateMaxieMicroDetails(t: number, dt: number) {
    const m = this.maxie;
    const motionScale = this.config.reducedMotion ? 0.2 : 1.0;

    // 1. Irregular natural blink every 3.2–6.0s + joyful squint when petted or chewing treats
    let blinkAmt = 0;
    if (dt > 0) {
      if (t >= this.maxieNextBlinkAt && this.maxieBlinkTimer <= 0) {
        this.maxieBlinkTimer = 0.16;
        this.maxieNextBlinkAt = t + 3.1 + (Math.sin(t * 7.3) * 0.5 + 0.5) * 2.8;
      }
      if (this.maxieBlinkTimer > 0) {
        const u = 1 - this.maxieBlinkTimer / 0.16;
        blinkAmt = Math.sin(Math.max(0, Math.min(1, u)) * Math.PI);
        this.maxieBlinkTimer = Math.max(0, this.maxieBlinkTimer - dt);
      }
    }
    const isHappySquint = this.reactionTimer > 0 || this.treatState === 'chew';
    const openAngle = isHappySquint ? -0.34 : -1.18;
    const lidRot = THREE.MathUtils.lerp(openAngle, 0.56, blinkAmt);
    m.eyelidL.rotation.x = lidRot;
    m.eyelidR.rotation.x = lidRot;

    // 2. Quick independent ear-flick toward valley sounds
    if (dt > 0 && !this.config.reducedMotion) {
      if (t >= this.maxieNextEarFlickAt && this.maxieEarFlickTimer <= 0) {
        this.maxieEarFlickTimer = 0.28;
        this.maxieEarFlickSide = Math.sin(t * 11.1) >= 0 ? 1 : -1;
        this.maxieNextEarFlickAt = t + 3.4 + (Math.cos(t * 5.7) * 0.5 + 0.5) * 3.6;
      }
      if (this.maxieEarFlickTimer > 0) {
        const eu = 1 - this.maxieEarFlickTimer / 0.28;
        const flick = Math.sin(eu * Math.PI * 2) * 0.16 * motionScale;
        if (this.maxieEarFlickSide < 0) m.earL.rotation.z += flick;
        else m.earR.rotation.z -= flick;
        this.maxieEarFlickTimer = Math.max(0, this.maxieEarFlickTimer - dt);
      }
    }

    // 3. Soft paw dust puffs kicking up on dirt trail while walking/running (not on pier or floating)
    const mx = m.root.position.x;
    const mz = m.root.position.z;
    const { pierBlend } = this.sampleMaxieSurface(mx, mz);
    const isMovingDirt =
      !this.config.reducedMotion &&
      dt > 0 &&
      pierBlend < 0.2 &&
      this.floatBlend < 0.2 &&
      (this.travelSpeed > 0.45 || (this.chapter === 0 && this.walkPauseBlend > 0.55));
    if (isMovingDirt) {
      this.pawDustCooldown -= dt * (this.travelSpeed > 1.8 ? 1.8 : 1.0);
      if (this.pawDustCooldown <= 0) {
        this.pawDustCooldown = 0.18;
        const slot = this.pawDustPuffs.find(p => p.age < 0);
        if (slot) {
          const backX = -Math.sin(this.travelYaw);
          const backZ = -Math.cos(this.travelYaw);
          const sideX = Math.cos(this.travelYaw) * (Math.sin(t * 19.3) > 0 ? 0.14 : -0.14);
          const sideZ = -Math.sin(this.travelYaw) * (Math.sin(t * 19.3) > 0 ? 0.14 : -0.14);
          slot.age = 0;
          slot.sprite.position.set(mx + backX * 0.28 + sideX, m.root.position.y + 0.08, mz + backZ * 0.28 + sideZ);
          slot.vx = backX * 0.28 + sideX * 0.4;
          slot.vy = 0.28 + Math.random() * 0.12;
          slot.vz = backZ * 0.28 + sideZ * 0.4;
          slot.sprite.scale.setScalar(0.14);
          slot.mat.opacity = 0.34;
          slot.sprite.visible = true;
        }
      }
    }
    for (let i = 0; i < this.pawDustPuffs.length; i++) {
      const p = this.pawDustPuffs[i];
      if (p.age < 0) continue;
      p.age += dt;
      const u = p.age / 0.58;
      if (u >= 1) {
        p.age = -1;
        p.sprite.visible = false;
      } else {
        p.sprite.position.x += p.vx * dt;
        p.sprite.position.y += p.vy * dt;
        p.sprite.position.z += p.vz * dt;
        p.sprite.scale.setScalar(0.14 + u * 0.28);
        p.mat.opacity = Math.sin(u * Math.PI) * 0.32;
      }
    }
  }

  private animateMaxieCore(t: number, dt: number) {
    const m = this.maxie;
    const motionScale = this.config.reducedMotion ? 0.25 : 1.0;

    // Smoothly damp physical fattening & overfed floating state from treats eaten
    const chonkProfile = computeTreatChonkProfile(this.treatCount);
    const chonkDamp = this.treatState === 'swallow' ? 6.5 : 4.2;
    this.smoothChonk = dt > 0 ? THREE.MathUtils.damp(this.smoothChonk, chonkProfile.chonk, chonkDamp, dt) : chonkProfile.chonk;
    const targetFloat = chonkProfile.isOverfedFloat ? 1 : 0;
    this.floatBlend = dt > 0 ? THREE.MathUtils.damp(this.floatBlend, targetFloat, 4.2, dt) : targetFloat;
    if (this.bellyBounceTimer > 0 && dt > 0) {
      this.bellyBounceTimer = Math.max(0, this.bellyBounceTimer - dt);
    }
    const bellyBounceEnv =
      this.bellyBounceTimer > 0
        ? Math.sin((1 - this.bellyBounceTimer / 0.9) * Math.PI * 3) * (this.bellyBounceTimer / 0.9) * 0.9
        : 0;
    const breathSquish = Math.sin(t * 2.2) * 0.12 * this.smoothChonk * motionScale;
    this.applyChonkMorph(this.smoothChonk, bellyBounceEnv + breathSquish);

    if (dt > 0) {
      const targetGaze = this.treatState === 'idle' && this.reactionTimer <= 0 ? this.computeAmbientGazeYaw() : 0;
      this.smoothedGazeYaw = THREE.MathUtils.damp(this.smoothedGazeYaw, targetGaze, 3.2, dt);
    }

    if (this.overfedStruggleTimer > 0) {
      this.overfedStruggleTimer = Math.max(0, this.overfedStruggleTimer - dt);
    }

    let rp = 0; // reaction progress 0..1
    let rEnv = 0; // smooth bell envelope 0..1..0
    if (this.reactionTimer > 0) {
      rp = 1 - this.reactionTimer / this.reactionDuration;
      rEnv = Math.sin(rp * Math.PI);
      this.reactionTimer = Math.max(0, this.reactionTimer - dt);
    }
    const kind = this.activeReaction;
    const isReacting = rEnv > 0.001;
    const isEating = this.treatState !== 'idle';

    // Derived reaction envelopes shared naturally across chapters
    const hopVal = isReacting && kind === 'happyHop' ? Math.abs(Math.sin(rp * Math.PI * 2)) * 0.32 * (1 - rp * 0.25) : 0;
    const bowVal = isReacting && kind === 'playBow' ? Math.pow(rEnv, 0.75) : 0;
    const spinVal = isReacting && kind === 'happySpin' ? rp * rp * (3 - 2 * rp) : 0;
    const tiltVal = isReacting && kind === 'headTilt' ? Math.pow(rEnv, 0.65) : 0;
    const waveVal = isReacting && kind === 'pawShake' ? Math.pow(rEnv, 0.65) : 0;
    const waveSwing = waveVal > 0 ? Math.sin(rp * Math.PI * 4) * 0.26 * waveVal : 0;

    // OVERFED LOW-FLOATING & IMMOBILIZED STATE (when fat enough: treatCount >= 5)
    // Maxie hovers gently off the ground in place, cannot walk or run, and paddles her little paws helplessly in mid-air!
    if (chonkProfile.isOverfedFloat || this.floatBlend > 0.05) {
      this.travelPath = null;
      this.travelSpeed = 0;
      this.travelRunBlend = 0;
      this.sitBlend = THREE.MathUtils.damp(this.sitBlend, 0, 5.0, dt);

      const fb = this.floatBlend;
      const surface = this.sampleMaxieSurface(m.root.position.x, m.root.position.z);
      m.root.position.y = surface.y;
      // Gently level out from any hill slope as she buoys upward into low-float
      m.root.rotation.x = THREE.MathUtils.damp(m.root.rotation.x, 0, 4.5, dt);
      m.root.rotation.z = THREE.MathUtils.damp(m.root.rotation.z, 0, 4.5, dt);

      const fStand = neutralStandPose(true);
      const bStand = neutralStandPose(false);
      const standBodyY = Math.max(-FRONT_LEG.hipY + fStand.reach, -HIND_LEG.hipY + bStand.reach);

      // Helpless adorable air-paddle wiggle (faster cute flutter when trying to move or petted)
      const isStruggling = this.overfedStruggleTimer > 0 || isReacting;
      const paddleRate = isStruggling ? 6.6 : 2.3;
      const paddleAmp = (isStruggling ? 0.34 : 0.14) * fb * motionScale;

      const setDangleLeg = (leg: LegRig, isFront: boolean, side: number, phaseOff: number) => {
        const sPose = isFront ? fStand : bStand;
        const w = Math.sin(t * paddleRate + phaseOff);
        const w2 = Math.sin(t * paddleRate + phaseOff - 0.65);
        const targetHipX = (isFront ? 0.18 : 0.28) + w * paddleAmp;
        const targetKneeX = (isFront ? 0.14 : 0.24) + Math.max(0, w2) * paddleAmp * 0.7;
        const targetAnkleX = (isFront ? 0.12 : -0.18) + w2 * paddleAmp * 0.45;
        const targetPawX = 0.22 + w2 * 0.14 * fb;
        leg.hip.rotation.set(
          THREE.MathUtils.lerp(sPose.hipX, targetHipX, fb),
          side * 0.08 * fb,
          side * (0.14 + Math.sin(t * paddleRate * 0.5 + phaseOff) * 0.06) * fb,
        );
        leg.knee.rotation.set(THREE.MathUtils.lerp(sPose.kneeX, targetKneeX, fb), 0, 0);
        leg.ankle.rotation.set(THREE.MathUtils.lerp(sPose.ankleX, targetAnkleX, fb), 0, 0);
        leg.paw.rotation.set(THREE.MathUtils.lerp(sPose.pawX, targetPawX, fb), 0, 0);
      };
      setDangleLeg(m.legFL, true, -1, 0.0);
      setDangleLeg(m.legFR, true, 1, Math.PI * 0.85);
      setDangleLeg(m.legBL, false, -1, Math.PI * 0.45);
      setDangleLeg(m.legBR, false, 1, Math.PI * 1.35);

      const hoverBob = Math.sin(t * 1.65) * 0.055 * motionScale;
      const struggleWobble = isStruggling ? Math.sin(t * 7.2) * 0.055 * motionScale : 0;
      const bodyPitch = (Math.cos(t * 0.95) * 0.065 + (isStruggling ? 0.05 : 0)) * fb * motionScale;
      const bodyRoll = (Math.sin(t * 1.15) * 0.075 + struggleWobble) * fb * motionScale;
      const bodyYaw = Math.sin(t * 0.75) * 0.06 * fb * motionScale;

      m.bodyGroup.position.set(
        Math.sin(t * 0.9) * 0.025 * fb * motionScale,
        standBodyY + fb * (chonkProfile.floatHoverHeight + hoverBob),
        0,
      );
      m.bodyGroup.rotation.set(bodyPitch, bodyYaw, bodyRoll);
      m.neckGroup.rotation.x = 0;

      const headPitch = -bodyPitch * 0.65 + 0.04 + Math.sin(t * 1.1) * 0.04 * motionScale;
      const headYaw = Math.sin(t * 0.65) * 0.22 * motionScale + this.reactionTiltSign * 0.2 * tiltVal;
      const headRoll = -bodyRoll * 0.55 + Math.sin(t * 0.85) * 0.08 * motionScale + this.reactionTiltSign * 0.32 * tiltVal;
      m.headGroup.rotation.set(headPitch, headYaw, headRoll);
      this.applyTreatHeadOverlay(dt, headPitch, headYaw, headRoll);

      // Lazy content low-floating sickle-tail sway
      const floatTailFreq = isEating ? 5.2 : isStruggling ? 3.8 : 1.85;
      const floatTailAmp = isEating ? 0.3 : isStruggling ? 0.28 : 0.17;
      this.applyTailWag(t, 0.08, 0, floatTailFreq, floatTailAmp, -bodyRoll * 0.6);

      m.earL.rotation.x = THREE.MathUtils.damp(m.earL.rotation.x, 0.04, 6.0, dt);
      m.earR.rotation.x = THREE.MathUtils.damp(m.earR.rotation.x, 0.04, 6.0, dt);
      m.earL.rotation.z = 0.14 + Math.sin(t * 1.6) * 0.04 * motionScale;
      m.earR.rotation.z = -0.14 - Math.sin(t * 1.6) * 0.04 * motionScale;

      // Blissful heavy content pant
      m.tongue.rotation.x = 0.24 + Math.sin(t * 3.4) * 0.06 * motionScale;
      m.tongue.scale.set(1, 1.06 + 0.05 * Math.sin(t * 3.4), 1);
      return;
    }

    // Active continuous cross-valley run when navigating Next / Back between chapters
    if (this.travelPath) {
      this.sitBlend = THREE.MathUtils.damp(this.sitBlend, 0, 12.0, dt);

      const path = this.travelPath;
      const total = path.totalLength;
      const remaining = Math.max(0, total - this.travelDist);
      const curSample = sampleTravelPathAt(path, this.travelDist);
      const aheadSample = sampleTravelPathAt(path, Math.min(total, this.travelDist + 1.4));
      const { pierBlend } = this.sampleMaxieSurface(curSample.x, curSample.z);

      // Natural speed envelope scaled by Maxie's treat fullness (progressively slower & heavier as she gets plumper!)
      const baseCruise = THREE.MathUtils.clamp(4.1 + total * 0.08, 4.1, 5.2);
      const cruiseSpeed = baseCruise * chonkProfile.speedMultiplier;
      const turnAhead = Math.abs(this.shortestAngleDelta(aheadSample.yaw, curSample.yaw));
      const headingErr = Math.abs(this.shortestAngleDelta(curSample.yaw, this.travelYaw));
      const cornerFactor = THREE.MathUtils.clamp(1 - Math.max(turnAhead, headingErr * 0.85) * 0.42, 0.42, 1.0);
      const pierCap = pierBlend > 0.08 ? THREE.MathUtils.lerp(cruiseSpeed, 2.75 * chonkProfile.speedMultiplier, pierBlend) : cruiseSpeed;

      let targetSpeed = Math.min(cruiseSpeed, pierCap) * cornerFactor;
      const brakeDist = 3.0;
      if (remaining < brakeDist) {
        const minArrivalSpeed = (this.chapter === 0 ? 0.5 : 0.58) * Math.max(0.45, chonkProfile.speedMultiplier);
        const brakeFrac = Math.sqrt(Math.max(0, remaining / brakeDist));
        targetSpeed = Math.min(targetSpeed, Math.max(minArrivalSpeed, cruiseSpeed * brakeFrac));
      }
      // Give Maxie a brief natural push-off when springing up from seated posture
      if (this.sitBlend > 0.38) {
        targetSpeed *= 0.25;
      }

      const accelDamp = (this.travelSpeed < targetSpeed ? 4.8 : 7.4) * Math.max(0.45, chonkProfile.accelMultiplier);
      this.travelSpeed = THREE.MathUtils.damp(this.travelSpeed, targetSpeed, accelDamp, dt);

      const stepDist = Math.min(remaining, this.travelSpeed * dt);
      this.travelDist += stepDist;

      const sample = sampleTravelPathAt(path, this.travelDist);
      const safePos = resolveObstacleAvoidance(
        sample.x,
        sample.z,
        this.worldObstacles,
        MAXIE_COLLIDER_RADIUS,
        0.12,
      );
      const surface = this.sampleMaxieSurface(safePos.x, safePos.z);

      // Smooth organic steering & subtle banking into curves
      const yawErr = this.shortestAngleDelta(sample.yaw, this.travelYaw);
      const prevYaw = this.travelYaw;
      this.travelYaw += yawErr * (1 - Math.exp(-9.0 * dt));
      const instTurnRate = dt > 1e-4 ? this.shortestAngleDelta(this.travelYaw, prevYaw) / dt : 0;
      const targetBank = THREE.MathUtils.clamp(-instTurnRate * 0.075, -0.19, 0.19);
      this.travelTurnBank = THREE.MathUtils.damp(this.travelTurnBank, targetBank, 7.2, dt);

      // Evaluate ballistic parabolic jump over any hurdle (empty by default so roads remain clear)
      const jump = evaluateHurdleJump(safePos.x, safePos.z, this.travelYaw, this.travelSpeed, TRAIL_JUMP_HURDLES);

      m.root.position.set(safePos.x, surface.y, safePos.z);
      const slopeDamp = Math.max(surface.pierBlend, jump.airWeight * 0.72);
      this.alignRootToTerrain(safePos.x, safePos.z, this.travelYaw, slopeDamp);

      // Smoothly transition walk -> trot -> husky lope (heavier Maxie stays closer to a lumbering heavy trot!)
      const rawRun = THREE.MathUtils.clamp((this.travelSpeed - 1.2) / 2.4, 0, 1);
      const targetRunBlend = rawRun * rawRun * (3 - 2 * rawRun);
      this.travelRunBlend = THREE.MathUtils.damp(this.travelRunBlend, targetRunBlend, 6.4, dt);
      const rb = this.travelRunBlend;
      const moveBlend = THREE.MathUtils.clamp(this.travelSpeed / 0.48, 0, 1);

      const strideLen =
        THREE.MathUtils.lerp(CANINE_STRIDE_LENGTH, CANINE_RUN_STRIDE_LENGTH, rb) * chonkProfile.strideCompression;
      this.walkPhase += stepDist / Math.max(0.28, strideLen);
      const gp = this.walkPhase;

      // Blend leg phase offsets cleanly from 4-beat walk -> rotary husky lope
      const resBL = this.applyGaitLeg(m.legBL, gp + 0.0, false, moveBlend, rb);
      const resFL = this.applyGaitLeg(m.legFL, gp + THREE.MathUtils.lerp(0.25, 0.5, rb), true, moveBlend, rb);
      const resBR = this.applyGaitLeg(m.legBR, gp + THREE.MathUtils.lerp(0.5, 0.17, rb), false, moveBlend, rb);
      const resFR = this.applyGaitLeg(m.legFR, gp + THREE.MathUtils.lerp(0.75, 0.67, rb), true, moveBlend, rb);

      if (jump.airWeight > 0.002) {
        const frontJumpL = solveCanineJumpLeg(Math.min(1, jump.u + 0.03), true);
        const frontJumpR = solveCanineJumpLeg(Math.max(0, jump.u - 0.02), true);
        const hindJumpL = solveCanineJumpLeg(Math.min(1, jump.u + 0.02), false);
        const hindJumpR = solveCanineJumpLeg(Math.max(0, jump.u - 0.02), false);
        this.blendLegToPose(m.legFL, frontJumpL, jump.airWeight);
        this.blendLegToPose(m.legFR, frontJumpR, jump.airWeight);
        this.blendLegToPose(m.legBL, hindJumpL, jump.airWeight);
        this.blendLegToPose(m.legBR, hindJumpR, jump.airWeight);
      }

      const stanceYs = [resBL, resFL, resBR, resFR].filter(r => r.inStance).map(r => r.bodyY);
      const baseBodyY = stanceYs.length > 0 ? Math.max(...stanceYs) : 0.555;

      // Elastic canine suspension arc (flattens & adds weighty footfall thud + waddle roll as Maxie gets fatter!)
      const lopeAngle = gp * Math.PI * 2;
      const suspension =
        Math.max(0, Math.sin(lopeAngle - 0.55)) *
        0.072 *
        chonkProfile.suspensionScale *
        rb *
        moveBlend *
        (1 - jump.airWeight);
      const heavyThud = Math.abs(Math.sin(lopeAngle)) * chonkProfile.heavyFootBounce * moveBlend;
      const walkPitch = Math.sin(gp * Math.PI * 4 - 0.35) * 0.02 * (1 - rb) * moveBlend;
      const runPitch = Math.sin(lopeAngle + 0.35) * (0.1 * chonkProfile.suspensionScale + 0.025) * rb * moveBlend * (1 - jump.airWeight * 0.65);
      const bodyPitch = walkPitch + runPitch + jump.pitchDelta;
      const bodyYaw = Math.sin(lopeAngle) * (0.032 * (1 - rb) + 0.025 * rb) * moveBlend * (1 - jump.airWeight * 0.7);
      const walkRoll = Math.sin(lopeAngle - 0.5) * (0.024 * (1 - rb) + chonkProfile.waddleRoll) * moveBlend;
      const bodyRoll = walkRoll + this.travelTurnBank * (1 - jump.airWeight * 0.45);

      let finalBodyY = baseBodyY + suspension - heavyThud + jump.liftY - jump.landingSquash;
      let finalBodyPitch = bodyPitch;

      // Smoothly unfold out of seated posture during the first ~0.18s when leaving Campfire or Meadow
      if (this.sitBlend > 0.005) {
        const sb = this.sitBlend;
        const sitPitch = -0.68;
        finalBodyY = THREE.MathUtils.lerp(finalBodyY, 0.419, sb);
        finalBodyPitch = THREE.MathUtils.lerp(finalBodyPitch, sitPitch, sb);
        m.neckGroup.rotation.x = 0.22 * sb;
        this.blendLegTowardSeated(m.legFL, 0.12, -0.02, -0.10, sitPitch, -0.03, null, sb);
        this.blendLegTowardSeated(m.legFR, 0.12, -0.02, -0.10, sitPitch, 0.03, null, sb);
        this.blendLegTowardSeated(m.legBL, -1.16, 1.04, -1.42, sitPitch, -0.28, null, sb);
        this.blendLegTowardSeated(m.legBR, -1.16, 1.04, -1.42, sitPitch, 0.28, null, sb);
      } else {
        m.neckGroup.rotation.x = 0;
      }

      m.bodyGroup.position.set(
        Math.sin(lopeAngle + 0.4) * (0.015 * (1 - rb) + 0.014 * this.smoothChonk) * moveBlend,
        finalBodyY,
        0,
      );
      m.bodyGroup.rotation.set(finalBodyPitch, bodyYaw, bodyRoll);

      // Strong natural canine horizon head stabilization looking cleanly into turns
      const lookIntoTurn = THREE.MathUtils.clamp(yawErr * 0.4, -0.34, 0.34);
      const runHeadPitch =
        -0.02 - finalBodyPitch * 0.86 + Math.sin(lopeAngle - 0.8) * 0.032 * moveBlend + 0.04 * rb - jump.airWeight * 0.08;
      const runHeadYaw = -bodyYaw * 0.58 + lookIntoTurn;
      const runHeadRoll = -this.travelTurnBank * 0.55 - bodyRoll * 0.35;
      m.headGroup.rotation.set(runHeadPitch, runHeadYaw, runHeadRoll);
      this.applyTreatHeadOverlay(dt, runHeadPitch, runHeadYaw, runHeadRoll);

      // Natural calm running tail carriage (3.4–4.1 rad/s — rhythmic, never frantic)
      const runTailFreq = 3.2 + 0.9 * rb;
      this.applyTailWag(t, 0.06 + 0.22 * rb + jump.airWeight * 0.22, 0, runTailFreq, 0.17 + 0.09 * rb, -bodyYaw * 1.2);

      const earBounce = Math.sin(lopeAngle - 0.4) * 0.045 * rb;
      m.earL.rotation.x = -0.15 * rb - jump.airWeight * 0.12;
      m.earR.rotation.x = -0.15 * rb - jump.airWeight * 0.12;
      m.earL.rotation.z = 0.11 + 0.06 * rb + earBounce;
      m.earR.rotation.z = -0.11 - 0.06 * rb - earBounce;

      // Happy running pant (heavier breathing when plumper!)
      const heavyPant = 1 + this.smoothChonk * 0.45;
      m.tongue.rotation.x = 0.22 + 0.07 * rb + 0.04 * this.smoothChonk + Math.sin(t * (5.2 + 2.8 * rb) * heavyPant) * 0.075;
      m.tongue.scale.set(1, 1 + 0.08 * rb + 0.06 * this.smoothChonk + 0.04 * Math.sin(t * 7.5), 1);

      // Clean arrival handoff into destination chapter's natural rhythm
      if (total - this.travelDist <= 0.06) {
        this.travelPath = null;
        this.travelTurnBank = 0;
        if (this.chapter === 0) {
          this.walkTheta = RIDGE_ARRIVAL_THETA;
          this.walkPauseBlend = 1;
        } else {
          this.travelSpeed = 0;
          this.travelRunBlend = 0;
        }
      }
      return;
    }

    // Relax ear tilt smoothly when not running or tracking a treat
    if (this.treatState !== 'flight') {
      m.earL.rotation.x = THREE.MathUtils.damp(m.earL.rotation.x, 0, 9.0, dt);
      m.earR.rotation.x = THREE.MathUtils.damp(m.earR.rotation.x, 0, 9.0, dt);
    }

    if (this.chapter === 0) {
      this.sitBlend = THREE.MathUtils.damp(this.sitBlend, 0, 9.0, dt);
      // Smoothly pause Maxie's stroll during interactive reactions OR while catching/chewing a treat
      const wantsPause =
        isEating ||
        (isReacting && (kind === 'playBow' || kind === 'headTilt' || kind === 'pawShake' || kind === 'happySpin'));
      this.walkPauseBlend = THREE.MathUtils.damp(this.walkPauseBlend, wantsPause ? 0 : 1, 6.5, dt);

      // Natural unhurried husky stroll pace (0.46 rad/s lean -> slower heavier waddle as treats accumulate)
      const baseLoopSpeed = 0.46 * Math.max(0.38, chonkProfile.speedMultiplier);
      const loopSpeed = baseLoopSpeed * motionScale * this.walkPauseBlend;
      this.walkTheta += loopSpeed * dt;
      const theta = this.walkTheta;
      const rxLoop = RIDGE_LOOP_RX;
      const rzLoop = RIDGE_LOOP_RZ;
      const rawX = -11.4 + Math.cos(theta) * rxLoop;
      const rawZ = 6.05 + Math.sin(theta) * rzLoop;
      const safeWalk = resolveObstacleAvoidance(rawX, rawZ, this.worldObstacles, MAXIE_COLLIDER_RADIUS, 0.12);
      const x = safeWalk.x;
      const z = safeWalk.z;
      const vx = -Math.sin(theta) * rxLoop * Math.max(0.001, baseLoopSpeed * motionScale);
      const vz = Math.cos(theta) * rzLoop * Math.max(0.001, baseLoopSpeed * motionScale);
      const speed = Math.hypot(vx, vz) * this.walkPauseBlend;
      const desiredYaw = Math.atan2(vx, vz);
      this.travelYaw += this.shortestAngleDelta(desiredYaw, this.travelYaw) * (1 - Math.exp(-8.5 * dt));
      const targetYaw = this.travelYaw + spinVal * Math.PI * 2;

      // Exact stride-length synchronization eliminates foot skating against the trail
      const walkStrideLen = CANINE_STRIDE_LENGTH * chonkProfile.strideCompression;
      this.walkPhase += (speed / Math.max(0.32, walkStrideLen)) * dt;
      const gp = this.walkPhase;

      m.root.position.set(x, groundHeightAt(x, z), z);
      this.alignRootToTerrain(x, z, targetYaw);

      const strideScale = motionScale * this.walkPauseBlend;
      const resBL = this.applyWalkLeg(m.legBL, gp + 0.0, false, strideScale);
      const resFL = this.applyWalkLeg(m.legFL, gp + 0.25, true, strideScale);
      const resBR = this.applyWalkLeg(m.legBR, gp + 0.5, false, strideScale);
      const resFR = this.applyWalkLeg(m.legFR, gp + 0.75, true, strideScale);

      // Anchor body height strictly to the lowest grounded stance paw so paws hit the dirt flush
      const stanceYs = [resBL, resFL, resBR, resFR].filter(r => r.inStance).map(r => r.bodyY);
      let bodyY = stanceYs.length > 0 ? Math.max(...stanceYs) : 0.579;

      // Fluid canine torso motion: natural subtle sway + gentle waddle roll & weighty step dip as Maxie fattens
      const heavyWalkDip = Math.abs(Math.sin(gp * Math.PI * 2)) * chonkProfile.heavyFootBounce * 0.65 * strideScale;
      let bodyPitch = Math.sin(gp * Math.PI * 4 - 0.35) * 0.02 * strideScale;
      let bodyYaw = Math.sin(gp * Math.PI * 2) * 0.032 * strideScale;
      let bodyRoll = Math.sin(gp * Math.PI * 2 - 0.5) * (0.025 + chonkProfile.waddleRoll * 0.85) * strideScale;
      let bodyYOffset = -heavyWalkDip;

      if (bowVal > 0) {
        bodyPitch += 0.36 * bowVal;
        bodyYOffset -= 0.075 * bowVal;
        m.legFL.hip.rotation.x = THREE.MathUtils.lerp(m.legFL.hip.rotation.x, -0.78, bowVal);
        m.legFL.knee.rotation.x = THREE.MathUtils.lerp(m.legFL.knee.rotation.x, 0.34, bowVal);
        m.legFL.ankle.rotation.x = THREE.MathUtils.lerp(m.legFL.ankle.rotation.x, 0.14, bowVal);
        m.legFR.hip.rotation.x = THREE.MathUtils.lerp(m.legFR.hip.rotation.x, -0.78, bowVal);
        m.legFR.knee.rotation.x = THREE.MathUtils.lerp(m.legFR.knee.rotation.x, 0.34, bowVal);
        m.legFR.ankle.rotation.x = THREE.MathUtils.lerp(m.legFR.ankle.rotation.x, 0.14, bowVal);
      } else if (waveVal > 0) {
        bodyPitch -= 0.1 * waveVal;
        m.legFR.hip.rotation.set(-1.1 * waveVal, 0.08, 0);
        m.legFR.knee.rotation.set(0.32 * waveVal + waveSwing, 0, 0);
        m.legFR.ankle.rotation.set(0.28 * waveVal, 0, 0);
        m.legFR.paw.rotation.set(0.32 * waveVal, 0, 0);
      } else if (isReacting && kind === 'happySpin') {
        const prance = Math.sin(rp * Math.PI * 6) * 0.24 * rEnv;
        m.legFL.hip.rotation.x += prance;
        m.legFR.hip.rotation.x -= prance;
        m.legBL.hip.rotation.x -= prance * 0.7;
        m.legBR.hip.rotation.x += prance * 0.7;
        bodyYOffset += Math.abs(Math.sin(rp * Math.PI * 3)) * 0.06 * rEnv;
        bodyY = 0.574;
      }

      m.bodyGroup.position.set(
        Math.sin(gp * Math.PI * 2 + 0.4) * (0.017 + 0.012 * this.smoothChonk) * strideScale,
        bodyY + hopVal + bodyYOffset,
        0,
      );
      m.bodyGroup.rotation.set(bodyPitch, bodyYaw, bodyRoll);
      m.neckGroup.rotation.x = 0;

      // Natural canine head stabilization: gazes gently into the curve + subtle step nod
      const headPitch =
        -0.02 - bodyPitch * 0.84 + Math.sin(gp * Math.PI * 4 - 0.85) * 0.026 * strideScale - 0.1 * (tiltVal + waveVal);
      const headYaw =
        -bodyYaw * 0.6 + 0.12 * strideScale + Math.sin(t * 0.5) * 0.08 * motionScale + this.reactionTiltSign * 0.18 * tiltVal;
      const headRoll =
        -bodyRoll * 0.38 + Math.sin(gp * Math.PI * 2) * 0.02 * strideScale + this.reactionTiltSign * 0.42 * tiltVal + 0.14 * waveVal;
      m.headGroup.rotation.set(headPitch, headYaw, headRoll);
      this.applyTreatHeadOverlay(dt, headPitch, headYaw, headRoll);

      // Natural calm Husky tail wag (never frantic!)
      const walkTailFreq = isReacting ? 5.8 : isEating ? 5.4 : 2.95;
      const walkTailAmp = isReacting ? 0.34 : isEating ? 0.3 : 0.17;
      this.applyTailWag(t, 0.04 + 0.22 * bowVal, 0, walkTailFreq, walkTailAmp, -bodyYaw * 1.15);

      m.earL.rotation.z = 0.11 + (tiltVal > 0 ? (this.reactionTiltSign > 0 ? 0.16 : -0.05) * tiltVal : isReacting ? 0.12 : Math.sin(t * 2.0) * 0.025);
      m.earR.rotation.z = -0.11 - (tiltVal > 0 ? (this.reactionTiltSign < 0 ? 0.16 : -0.05) * tiltVal : isReacting ? 0.12 : Math.sin(t * 2.0) * 0.025);
    } else if (this.chapter === 1) {
      this.sitBlend = THREE.MathUtils.damp(this.sitBlend, 0, 9.0, dt);
      // Calm athletic lakeside standing stance on the wooden pier (all four paws flush on planks)
      const desiredYaw = this.pierMaxieYaw + Math.sin(t * 0.32) * 0.05 * motionScale;
      this.travelYaw += this.shortestAngleDelta(desiredYaw, this.travelYaw) * (1 - Math.exp(-6.5 * dt));

      m.root.position.copy(this.pierMaxiePos);
      m.root.rotation.set(0, this.travelYaw + spinVal * Math.PI * 2, 0);

      const breathe = Math.sin(t * 1.8) * 0.008 * motionScale;
      const prance = isReacting && kind === 'happySpin' ? Math.sin(rp * Math.PI * 6) * 0.22 * rEnv : 0;
      const fStand = neutralStandPose(true);
      const bStand = neutralStandPose(false);

      // Front Left
      const flHip = fStand.hipX - hopVal * 0.85 - bowVal * 0.92 + prance;
      const flKnee = fStand.kneeX + hopVal * 1.0 + bowVal * 0.56;
      const flAnkle = fStand.ankleX + hopVal * 0.25 + bowVal * 0.24;
      m.legFL.hip.rotation.set(flHip, -0.03, 0);
      m.legFL.knee.rotation.set(flKnee, 0, 0);
      m.legFL.ankle.rotation.set(flAnkle, 0, 0);
      m.legFL.paw.rotation.set(-(flHip + flKnee + flAnkle), 0, 0);

      // Front Right (raises & waves warmly for pawShake)
      const frHip = waveVal > 0 ? -1.12 * waveVal : fStand.hipX - hopVal * 0.85 - bowVal * 0.92 - prance;
      const frKnee = waveVal > 0 ? 0.32 * waveVal + waveSwing : fStand.kneeX + hopVal * 1.0 + bowVal * 0.56;
      const frAnkle = waveVal > 0 ? 0.28 * waveVal : fStand.ankleX + hopVal * 0.25 + bowVal * 0.24;
      m.legFR.hip.rotation.set(frHip, 0.03 + 0.08 * waveVal, 0);
      m.legFR.knee.rotation.set(frKnee, 0, 0);
      m.legFR.ankle.rotation.set(frAnkle, 0, 0);
      m.legFR.paw.rotation.set(waveVal > 0 ? 0.32 * waveVal : -(frHip + frKnee + frAnkle), 0, 0);

      // Hind Left & Right (classic natural canine stifle + hock standing angulation)
      m.legBL.hip.rotation.set(bStand.hipX - bowVal * 0.06 - prance * 0.65, -0.03, 0);
      m.legBL.knee.rotation.set(bStand.kneeX, 0, 0);
      m.legBL.ankle.rotation.set(bStand.ankleX, 0, 0);
      m.legBL.paw.rotation.set(bStand.pawX, 0, 0);

      m.legBR.hip.rotation.set(bStand.hipX - bowVal * 0.06 + prance * 0.65, 0.03, 0);
      m.legBR.knee.rotation.set(bStand.kneeX, 0, 0);
      m.legBR.ankle.rotation.set(bStand.ankleX, 0, 0);
      m.legBR.paw.rotation.set(bStand.pawX, 0, 0);

      const standBodyY = Math.max(-FRONT_LEG.hipY + fStand.reach, -HIND_LEG.hipY + bStand.reach);
      const bodyPitch = bowVal * 0.34 - hopVal * 0.24 - waveVal * 0.1;
      const spinBounce = isReacting && kind === 'happySpin' ? Math.abs(Math.sin(rp * Math.PI * 3)) * 0.055 * rEnv : 0;
      m.bodyGroup.position.set(0, standBodyY + breathe + hopVal + spinBounce - bowVal * 0.07, 0);
      m.bodyGroup.rotation.set(bodyPitch, 0, 0);
      m.neckGroup.rotation.x = 0;

      const headPitch = -0.02 - bodyPitch * 0.72 + Math.sin(t * 0.75) * 0.028 - 0.08 * (tiltVal + waveVal);
      const headYaw = Math.sin(t * 0.5) * 0.16 * motionScale + this.smoothedGazeYaw * 0.75 + this.reactionTiltSign * 0.18 * tiltVal;
      const headRoll = Math.sin(t * 0.6) * 0.04 + this.reactionTiltSign * 0.42 * tiltVal + 0.14 * waveVal;
      m.headGroup.rotation.set(headPitch, headYaw, headRoll);
      this.applyTreatHeadOverlay(dt, headPitch, headYaw, headRoll);

      const pierTailFreq = isReacting ? 5.8 : isEating ? 5.4 : 2.3;
      const pierTailAmp = isReacting ? 0.36 : isEating ? 0.3 : 0.16;
      this.applyTailWag(t, 0.04 + 0.22 * bowVal, 0, pierTailFreq, pierTailAmp);

      m.earL.rotation.z = 0.11 + (tiltVal > 0 ? (this.reactionTiltSign > 0 ? 0.16 : -0.05) * tiltVal : isReacting ? 0.12 : Math.sin(t * 1.5) * 0.025);
      m.earR.rotation.z = -0.11 - (tiltVal > 0 ? (this.reactionTiltSign < 0 ? 0.16 : -0.05) * tiltVal : isReacting ? 0.12 : Math.sin(t * 1.5) * 0.025);
    } else {
      // Natural seated husky posture with graceful turn-and-sit transition after running in!
      const isCamp = this.chapter === 2;
      const basePos = isCamp ? this.campPos : this.meadowPos;
      const baseYaw = isCamp
        ? Math.atan2(10.65 - this.campPos.x, -4.25 - this.campPos.z)
        : -0.62;

      this.travelYaw += this.shortestAngleDelta(baseYaw, this.travelYaw) * (1 - Math.exp(-6.5 * dt));
      this.sitBlend = THREE.MathUtils.damp(this.sitBlend, 1, 5.2, dt);
      const sb = this.sitBlend;

      m.root.position.copy(basePos);
      this.alignRootToTerrain(basePos.x, basePos.z, this.travelYaw);

      const breathe = Math.sin(t * 1.5) * 0.008 * motionScale;
      const wiggle = isReacting && kind === 'happySpin' ? Math.sin(rp * Math.PI * 6) * rEnv : 0;
      const fStand = neutralStandPose(true);
      const bStand = neutralStandPose(false);
      const standBodyY = Math.max(-FRONT_LEG.hipY + fStand.reach, -HIND_LEG.hipY + bStand.reach);

      const sitPitch = -0.68 - hopVal * 0.24 + bowVal * 0.32 - waveVal * 0.08;
      const bodyPitch = THREE.MathUtils.lerp(0, sitPitch, sb);
      const bodyY = THREE.MathUtils.lerp(standBodyY, 0.419, sb) + breathe + hopVal * 0.22;

      m.bodyGroup.position.set(wiggle * 0.035, bodyY, 0);
      m.bodyGroup.rotation.set(bodyPitch, wiggle * 0.18, wiggle * 0.08);
      m.neckGroup.rotation.x = 0.22 * sb;

      // Start from neutral standing angles, then blend seamlessly into seated angles via sitBlend
      m.legFL.hip.rotation.set(fStand.hipX, -0.03, 0);
      m.legFL.knee.rotation.set(fStand.kneeX, 0, 0);
      m.legFL.ankle.rotation.set(fStand.ankleX, 0, 0);
      m.legFL.paw.rotation.set(fStand.pawX, 0, 0);

      m.legFR.hip.rotation.set(fStand.hipX, 0.03, 0);
      m.legFR.knee.rotation.set(fStand.kneeX, 0, 0);
      m.legFR.ankle.rotation.set(fStand.ankleX, 0, 0);
      m.legFR.paw.rotation.set(fStand.pawX, 0, 0);

      m.legBL.hip.rotation.set(bStand.hipX, -0.03, 0);
      m.legBL.knee.rotation.set(bStand.kneeX, 0, 0);
      m.legBL.ankle.rotation.set(bStand.ankleX, 0, 0);
      m.legBL.paw.rotation.set(bStand.pawX, 0, 0);

      m.legBR.hip.rotation.set(bStand.hipX, 0.03, 0);
      m.legBR.knee.rotation.set(bStand.kneeX, 0, 0);
      m.legBR.ankle.rotation.set(bStand.ankleX, 0, 0);
      m.legBR.paw.rotation.set(bStand.pawX, 0, 0);

      // Front left leg (tall, straight, poised Husky pillar extending smoothly from white chest to flat paw)
      const tippyL = isReacting && kind === 'happySpin' ? Math.max(0, Math.sin(rp * Math.PI * 6)) * 0.45 * rEnv : 0;
      const flA1 = 0.12 - hopVal * 1.15 - bowVal * 0.42 - tippyL;
      const flA2 = -0.02 + hopVal * 0.6 + bowVal * 0.24 + tippyL * 0.5;
      const flA3 = -0.10 + hopVal * 0.3 + bowVal * 0.12 + tippyL * 0.25;
      this.blendLegTowardSeated(m.legFL, flA1, flA2, flA3, sitPitch, -0.03, null, sb);

      // Front right leg (raises & waves warmly for pawShake, or poised vertical pillar beside front left)
      const tippyR = isReacting && kind === 'happySpin' ? Math.max(0, -Math.sin(rp * Math.PI * 6)) * 0.45 * rEnv : 0;
      const frA1 = waveVal > 0 ? -1.42 * waveVal - 0.1 : 0.12 - hopVal * 1.05 - bowVal * 0.42 - tippyR;
      const frA2 = waveVal > 0 ? -0.92 * waveVal + waveSwing : -0.02 + hopVal * 0.55 + bowVal * 0.24 + tippyR * 0.5;
      const frA3 = waveVal > 0 ? -0.56 * waveVal + waveSwing * 0.5 : -0.10 + hopVal * 0.28 + bowVal * 0.12 + tippyR * 0.25;
      this.blendLegTowardSeated(
        m.legFR,
        frA1,
        frA2,
        frA3,
        sitPitch,
        0.03 + 0.1 * waveVal,
        waveVal > 0 ? 0.35 * waveVal : null,
        sb,
      );

      // Hind legs naturally tucked low beside grounded haunches with hocks & rear paws flat forward on turf
      const bA1 = -1.16;
      const bA2 = 1.04;
      const bA3 = -1.42;
      this.blendLegTowardSeated(m.legBL, bA1, bA2, bA3, sitPitch, -0.28, null, sb);
      this.blendLegTowardSeated(m.legBR, bA1, bA2, bA3, sitPitch, 0.28, null, sb);

      // Counter-pitch head so Maxie sits tall & gazes warmly level at the campfire / meadow plant & valley wildlife
      const headPitch = -bodyPitch - 0.04 * sb + Math.sin(t * 0.85) * 0.028 - 0.09 * (tiltVal + waveVal);
      const headYaw = Math.sin(t * 0.45) * 0.12 * motionScale + this.smoothedGazeYaw + this.reactionTiltSign * 0.22 * tiltVal;
      const headRoll = Math.sin(t * 0.62) * 0.075 * motionScale + this.reactionTiltSign * 0.4 * tiltVal + 0.14 * waveVal;
      m.headGroup.rotation.set(headPitch, headYaw, headRoll);
      this.applyTreatHeadOverlay(dt, headPitch, headYaw, headRoll);

      // Plush snow-white husky plume curls warmly around Maxie's flank when sitting so it remains unmistakably visible
      const sitTailFreq = isReacting ? 5.6 : isEating ? 5.2 : isCamp ? 1.75 : 2.35;
      const sitTailAmp = isReacting ? 0.34 : isEating ? 0.28 : isCamp ? 0.15 : 0.19;
      this.applyTailWag(t, THREE.MathUtils.lerp(0.06, 0.08, sb), 0.48 * sb, sitTailFreq, sitTailAmp);

      m.earL.rotation.z = 0.11 + (tiltVal > 0 ? (this.reactionTiltSign > 0 ? 0.16 : -0.05) * tiltVal : isReacting ? 0.14 : 0.022 * Math.sin(t * 1.7));
      m.earR.rotation.z = -0.11 - (tiltVal > 0 ? (this.reactionTiltSign < 0 ? 0.16 : -0.05) * tiltVal : isReacting ? 0.14 : 0.022 * Math.sin(t * 1.7));
    }

    // Playful happy husky tongue breathing & excited pant during walks or reactions
    if (this.treatState !== 'chew') {
      const pantRate = (isReacting ? 7.2 : this.chapter === 0 ? 4.4 : 2.9) * (1 + this.smoothChonk * 0.3);
      const pantAmp = (isReacting ? 0.11 : this.chapter === 0 ? 0.06 : 0.038) * motionScale;
      const tongueBase = isReacting ? 0.23 : this.chapter === 0 ? 0.19 : 0.15;
      m.tongue.rotation.x = tongueBase + Math.sin(t * pantRate) * pantAmp;
      m.tongue.scale.set(1, 1 + (isReacting ? 0.12 * rEnv : 0.04 * Math.sin(t * pantRate)), 1);
    }
  }

  /** Animate Valley Fox, Camp Cat, Doe & Fawn, Ducklings, Red Squirrel, Mugs steam, Fairy lights & Cabin smoke. */
  private animateCompanions(t: number, dt: number) {
    const motionMult = this.config.reducedMotion ? 0.2 : 1.0;

    // 1. Resident Pine Ridge Valley Fox: trots naturally around its den clearing, sniffs, sits & watches Maxie (curls by den at night)
    if (this.valleyFox) {
      const fox = this.valleyFox;
      if (this.foxReactTimer > 0 && dt > 0) this.foxReactTimer = Math.max(0, this.foxReactTimer - dt);
      const foxHop = this.foxReactTimer > 0 ? Math.abs(Math.sin((1 - this.foxReactTimer / 1.4) * Math.PI * 2)) * 0.16 : 0;
      const isNight = this.config.dayPhase === 'night';
      const cyc = (t * motionMult) % 16.0;
      const isTrotting = !isNight && cyc < 7.2 && this.foxReactTimer <= 0;
      const isSitting = !isNight && cyc >= 11.2;
      const isSniffing = !isNight && !isTrotting && !isSitting;

      const denYaw = Math.atan2(FOX_ROAM_CENTER.x - FOX_DEN_POS.x, FOX_ROAM_CENTER.z - FOX_DEN_POS.z);
      let desiredX = this.foxPos.x;
      let desiredZ = this.foxPos.z;
      let desiredYaw = this.foxYaw;

      if (isNight) {
        desiredX = FOX_DEN_POS.x + Math.sin(denYaw) * 0.94;
        desiredZ = FOX_DEN_POS.z + Math.cos(denYaw) * 0.94;
        desiredYaw = denYaw + 0.45;
      } else {
        const activeLoopT = isTrotting ? cyc : cyc >= 7.2 ? 7.2 : 0;
        const ang = (activeLoopT / 7.2) * Math.PI * 2;
        desiredX = FOX_ROAM_CENTER.x + Math.cos(ang) * FOX_ROAM_RX;
        desiredZ = FOX_ROAM_CENTER.z + Math.sin(ang) * FOX_ROAM_RZ;
        const vx = -Math.sin(ang) * FOX_ROAM_RX;
        const vz = Math.cos(ang) * FOX_ROAM_RZ;
        desiredYaw = isTrotting
          ? Math.atan2(vx, vz)
          : Math.atan2(this.maxie.root.position.x - desiredX, this.maxie.root.position.z - desiredZ);
      }

      // Physical collision avoidance against all valley obstacles & live Maxie body
      let safe = resolveObstacleAvoidance(desiredX, desiredZ, this.worldObstacles, FOX_COLLIDER_RADIUS, 0.12);
      const mdx = safe.x - this.maxie.root.position.x;
      const mdz = safe.z - this.maxie.root.position.z;
      const mDist = Math.hypot(mdx, mdz);
      const minSep = MAXIE_COLLIDER_RADIUS + FOX_COLLIDER_RADIUS + 0.18;
      if (mDist < minSep) {
        const sDist = Math.max(mDist, 1e-4);
        safe = resolveObstacleAvoidance(
          this.maxie.root.position.x + (mdx / sDist) * minSep,
          this.maxie.root.position.z + (mdz / sDist) * minSep,
          this.worldObstacles,
          FOX_COLLIDER_RADIUS,
          0.12,
        );
      }

      const prevFx = this.foxPos.x;
      const prevFz = this.foxPos.z;
      const fx = dt > 0 ? THREE.MathUtils.damp(prevFx, safe.x, 4.5, dt) : safe.x;
      const fz = dt > 0 ? THREE.MathUtils.damp(prevFz, safe.z, 4.5, dt) : safe.z;
      const stepDist = Math.hypot(fx - prevFx, fz - prevFz);
      this.foxPos.set(fx, groundHeightAt(fx, fz), fz);

      if (dt > 0) {
        this.foxYaw += this.shortestAngleDelta(desiredYaw, this.foxYaw) * (1 - Math.exp(-5.0 * dt));
      } else {
        this.foxYaw = desiredYaw;
      }

      // Slope alignment so fox paws rest flush on hillside grass
      const fxDir = Math.sin(this.foxYaw);
      const fzDir = Math.cos(this.foxYaw);
      const hF = groundHeightAt(fx + fxDir * 0.2, fz + fzDir * 0.2);
      const hB = groundHeightAt(fx - fxDir * 0.2, fz - fzDir * 0.2);
      const hL = groundHeightAt(fx + fzDir * 0.15, fz - fxDir * 0.15);
      const hR = groundHeightAt(fx - fzDir * 0.15, fz + fxDir * 0.15);

      fox.group.position.set(fx, this.foxPos.y + foxHop, fz);
      fox.group.rotation.order = 'YXZ';
      fox.group.rotation.set(
        THREE.MathUtils.clamp(-Math.atan2(hF - hB, 0.4), -0.25, 0.25),
        this.foxYaw,
        THREE.MathUtils.clamp(Math.atan2(hL - hR, 0.3), -0.22, 0.22),
      );

      this.foxSitBlend = dt > 0
        ? THREE.MathUtils.damp(this.foxSitBlend, isNight ? 1 : isSitting ? 0.85 : 0, 4.2, dt)
        : (isNight ? 1 : isSitting ? 0.85 : 0);
      const sb = this.foxSitBlend;

      const moveSpeed = dt > 1e-4 ? stepDist / dt : 0;
      const trotBlend = THREE.MathUtils.clamp(moveSpeed / 0.25, 0, 1);
      this.foxWalkPhase += stepDist / 0.36;

      if (trotBlend > 0.04) {
        const pA = Math.sin(this.foxWalkPhase * Math.PI * 2) * 0.52 * trotBlend;
        const pB = Math.sin(this.foxWalkPhase * Math.PI * 2 + Math.PI) * 0.52 * trotBlend;
        fox.legFL.rotation.x = pA;
        fox.legBR.rotation.x = pA;
        fox.legFR.rotation.x = pB;
        fox.legBL.rotation.x = pB;
        fox.body.position.y = 0.28 + Math.abs(Math.sin(this.foxWalkPhase * Math.PI * 2)) * 0.022 * trotBlend;
        fox.body.rotation.x = Math.sin(this.foxWalkPhase * Math.PI * 2) * 0.04 * trotBlend;
      } else {
        const bodyHeight = THREE.MathUtils.lerp(0.28, isNight ? 0.145 : 0.21, sb);
        const bodyPitch = THREE.MathUtils.lerp(0, isNight ? 0.04 : -0.34, sb);
        fox.body.position.y = bodyHeight + Math.sin(t * 1.9 + 0.4) * 0.007 * motionMult;
        fox.body.rotation.x = bodyPitch;
        const frontLegX = isNight ? -1.12 * sb : -bodyPitch;
        const hindLegX = isNight ? -1.18 * sb : -1.12 * sb;
        fox.legFL.rotation.x = frontLegX;
        fox.legFR.rotation.x = frontLegX;
        fox.legBL.rotation.x = hindLegX;
        fox.legBR.rotation.x = hindLegX;
      }

      const sniffPitch = isSniffing ? 0.42 + Math.sin(t * 4.5) * 0.08 * motionMult : 0;
      const sitHeadComp = -fox.body.rotation.x * 0.85;
      const toMaxieYaw = this.shortestAngleDelta(
        Math.atan2(this.maxie.root.position.x - fx, this.maxie.root.position.z - fz),
        this.foxYaw,
      );
      fox.head.rotation.x = sitHeadComp + sniffPitch + (isNight ? 0.16 : 0);
      fox.head.rotation.y = isTrotting
        ? Math.sin(t * 1.1) * 0.08 * motionMult
        : THREE.MathUtils.clamp(toMaxieYaw * 0.45, -0.52, 0.52) + Math.sin(t * 0.8) * 0.1 * motionMult;
      fox.head.rotation.z = Math.sin(t * 1.1 + 0.7) * 0.07 * motionMult;
      fox.earL.rotation.z = 0.18 + Math.sin(t * 2.8) * 0.06 * motionMult;
      fox.earR.rotation.z = -0.18 - Math.cos(t * 2.4) * 0.06 * motionMult;
      fox.tailPivot.rotation.y =
        (isNight ? 1.15 : 0.35 * sb) + Math.sin(t * (this.foxReactTimer > 0 ? 5.8 : trotBlend > 0.2 ? 3.2 : 1.9)) * (isNight ? 0.08 : 0.25) * motionMult;
    }

    // 3. Sleepy Campfire Cat curled warmly on the log bench
    if (this.campCat) {
      if (this.catReactTimer > 0 && dt > 0) this.catReactTimer = Math.max(0, this.catReactTimer - dt);
      const stretch = this.catReactTimer > 0 ? Math.sin((1 - this.catReactTimer / 1.6) * Math.PI) : 0;
      this.campCat.body.scale.set(1 + stretch * 0.06, 1 - stretch * 0.05 + Math.sin(t * 1.4) * 0.025 * motionMult, 1 + stretch * 0.08);
      this.campCat.head.rotation.x = -stretch * 0.16 + Math.sin(t * 0.7) * 0.04;
      this.campCat.head.rotation.y = stretch * 0.32 + Math.sin(t * 0.5) * 0.08;
      const slowBlink = ((t * 0.32) % 4.5) < 0.45 ? 0.55 : stretch > 0.1 ? -0.9 : -0.22;
      this.campCat.eyelidL.rotation.x = slowBlink;
      this.campCat.eyelidR.rotation.x = slowBlink;
      this.campCat.tailPivot.rotation.y = Math.sin(t * (stretch > 0.1 ? 3.8 : 1.35)) * 0.24 * motionMult;
    }

    // 4. Grazing Alpine Doe & Spotted Fawn across Mirror Lake
    if (this.alpineDoe && this.alpineFawn) {
      if (this.deerReactTimer > 0 && dt > 0) this.deerReactTimer = Math.max(0, this.deerReactTimer - dt);
      const alert = this.deerReactTimer > 0 ? Math.sin((1 - this.deerReactTimer / 2.1) * Math.PI) : 0;

      const doeCyc = Math.sin(t * 0.42);
      const doeGraze = alert > 0.1 ? 0 : Math.max(0, doeCyc) * 0.92;
      this.alpineDoe.neckPivot.rotation.x = doeGraze * motionMult;
      this.alpineDoe.head.rotation.x = doeGraze * 0.45 * motionMult - alert * 0.16;
      this.alpineDoe.head.rotation.y = alert * 0.36 + Math.sin(t * 1.2) * 0.14 * motionMult;
      this.alpineDoe.earL.rotation.z = 0.42 + Math.sin(t * 3.1) * 0.08 * motionMult;
      this.alpineDoe.earR.rotation.z = -0.42 - Math.cos(t * 2.7) * 0.08 * motionMult;
      this.alpineDoe.tail.rotation.y = Math.sin(t * 4.5) * (0.1 + alert * 0.25);

      const fawnHop = this.deerReactTimer > 0 ? Math.abs(Math.sin((1 - this.deerReactTimer / 2.1) * Math.PI * 3)) * 0.16 : 0;
      const fawnGraze = alert > 0.1 ? 0 : Math.max(0, Math.sin(t * 0.48 + 1.4)) * 0.86;
      this.alpineFawn.group.position.y =
        groundHeightAt(this.alpineFawn.group.position.x, this.alpineFawn.group.position.z) + fawnHop;
      this.alpineFawn.neckPivot.rotation.x = fawnGraze * motionMult;
      this.alpineFawn.head.rotation.y = alert * 0.42 + Math.sin(t * 1.5 + 0.8) * 0.18 * motionMult;
      this.alpineFawn.tail.rotation.y = Math.sin(t * 5.2) * (0.12 + alert * 0.3);
    }

    // 5. Ducklings trailing the Mirror Lake ducks + ducksHitProxy sync
    if (this.ducklings.length > 0 && this.lakeDucks.length > 0) {
      if (this.ducksReactTimer > 0 && dt > 0) this.ducksReactTimer = Math.max(0, this.ducksReactTimer - dt);
      const reactBob = this.ducksReactTimer > 0 ? Math.abs(Math.sin((1 - this.ducksReactTimer / 1.5) * Math.PI * 4)) * 0.045 : 0;
      const lead = this.lakeDucks[this.lakeDucks.length > 1 ? 1 : 0];
      if (this.ducksHitProxy) {
        this.ducksHitProxy.position.copy(this.lakeDucks[0].rig.group.position);
      }
      for (let i = 0; i < this.ducklings.length; i++) {
        const dl = this.ducklings[i];
        const ang = t * lead.speed * motionMult + lead.phase + dl.phaseOffset;
        const dx = lead.cx + Math.cos(ang) * lead.rx;
        const dz = lead.cz + Math.sin(ang) * lead.rz;
        const vx = -Math.sin(ang) * lead.rx;
        const vz = Math.cos(ang) * lead.rz;
        dl.rig.group.position.set(dx, WATER_LEVEL + 0.008 + Math.sin(t * 3.2 + i) * 0.008 + reactBob, dz);
        dl.rig.group.rotation.set(0, Math.atan2(vx, vz), Math.sin(t * 4.5 + i) * 0.08);
        dl.rig.head.rotation.x = Math.sin(t * 2.8 + i) * 0.18 * motionMult;
        dl.rig.tail.rotation.y = Math.sin(t * 6.0 + i) * 0.24 * motionMult;
      }
    }

    // 6. Cheeky Squirrel + Camp Mugs steam + Camp Fairy Lights + Distant Cabin smoke
    if (this.campSquirrel) {
      this.campSquirrel.head.rotation.y = Math.sin(t * 2.6) * 0.38 * motionMult;
      this.campSquirrel.head.rotation.x = Math.sin(t * 4.2) * 0.12 * motionMult;
      this.campSquirrel.tailPivot.rotation.x = Math.sin(t * 5.2) * 0.16 * motionMult;
    }

    if (this.campMugs) {
      for (let i = 0; i < this.campMugs.steamPuffs.length; i++) {
        const p = this.campMugs.steamPuffs[i];
        const sideIdx = i < 2 ? -0.085 : 0.085;
        const u = (t * 0.36 + i * 0.27) % 1;
        p.position.set(sideIdx + Math.sin(u * Math.PI * 2 + t) * 0.02, 0.11 + u * 0.26, (i < 2 ? 0.02 : -0.03));
        p.scale.setScalar(0.55 + u * 0.9);
        this.campMugs.steamMats[i].opacity = Math.sin(u * Math.PI) * 0.26;
      }
    }

    if (this.campFairyLights) {
      const isNight = this.config.dayPhase === 'night';
      const isCozy = isNight || this.config.dayPhase === 'sunset';
      const baseIntensity = isNight ? 1.85 : this.config.savingsMet ? 1.45 : isCozy ? 1.05 : 0.35;
      for (let i = 0; i < this.campFairyLights.bulbMats.length; i++) {
        this.campFairyLights.bulbMats[i].emissiveIntensity =
          baseIntensity * (0.85 + 0.15 * Math.sin(t * 2.4 + i * 0.9));
      }
      if (this.campFairyLights.glowLight) {
        this.campFairyLights.glowLight.intensity = (isNight ? 1.6 : 0.85) * (0.94 + 0.06 * Math.sin(t * 2.1));
      }
    }

    if (this.distantCabin) {
      for (let i = 0; i < this.distantCabin.smokePuffs.length; i++) {
        const p = this.distantCabin.smokePuffs[i];
        const u = (t * 0.16 * motionMult + i * 0.25) % 1;
        p.position.set(0.45 + u * 0.45 + Math.sin(u * 4 + t) * 0.08, 2.18 + u * 2.1, -0.18 + u * 0.25);
        p.scale.setScalar(0.65 + u * 1.4);
        this.distantCabin.smokeMats[i].opacity = Math.sin(u * Math.PI) * 0.22;
      }
    }
  }

  private stepFrame = () => {
    if (this.disposed || this.paused) return;

    const nowMs = performance.now();
    const dt = Math.min(Math.max(0, (nowMs - this.lastFrameMs) / 1000), 0.05);
    this.lastFrameMs = nowMs;
    this.elapsed += dt;
    const t = this.elapsed;
    const day = DAY_LIGHTING[this.config.dayPhase];
    const chCam = CHAPTER_CAMERAS[this.chapter];
    const dampSpeed = this.config.reducedMotion ? 8.0 : 2.6;
    const motionMult = this.config.reducedMotion ? 0.2 : 1.0;

    // Gentle living breeze gust wave shared by pine trees, wildflowers, reeds, smoke & lanterns
    const isBreezy = this.config.weather === 'rain' || this.config.weather === 'storm' || this.config.weather === 'cloudy';
    const breeze = (isBreezy ? 1.35 : 0.85) + Math.sin(t * 0.42) * 0.35 + Math.sin(t * 0.19) * 0.2;
    this.windUniforms.uTime.value = t * motionMult;
    this.windUniforms.uWind.value = breeze * motionMult;

    // 1. Softly damp sky tint, fog, and sun target around active chapter
    this.computeChapterSky(day, chCam, this.desiredSky);
    const bg = this.scene.background as THREE.Color;
    bg.r = THREE.MathUtils.damp(bg.r, this.desiredSky.r, dampSpeed, dt);
    bg.g = THREE.MathUtils.damp(bg.g, this.desiredSky.g, dampSpeed, dt);
    bg.b = THREE.MathUtils.damp(bg.b, this.desiredSky.b, dampSpeed, dt);
    this.fog.color.copy(bg);

    this.sunLight.target.position.x = THREE.MathUtils.damp(this.sunLight.target.position.x, chCam.target.x, dampSpeed, dt);
    this.sunLight.target.position.y = THREE.MathUtils.damp(this.sunLight.target.position.y, chCam.target.y, dampSpeed, dt);
    this.sunLight.target.position.z = THREE.MathUtils.damp(this.sunLight.target.position.z, chCam.target.z, dampSpeed, dt);
    // Soft passing alpine cloud shadows modulating sunlit warmth gently in dry daytime
    const cloudMod =
      this.config.dayPhase !== 'night' && this.config.weather !== 'rain' && this.config.weather !== 'storm'
        ? 0.96 + 0.04 * Math.sin(t * 0.24) * Math.cos(t * 0.17)
        : 1.0;
    this.sunLight.intensity = this.baseSunIntensity * cloudMod;
    if (day.starOpacity > 0.05) {
      this.starMat.opacity = day.starOpacity * (0.82 + 0.18 * Math.sin(t * 1.35));
    }

    // 2. Articulated Maxie & valley companions animation (updated before camera escort for zero-lag tracking)
    this.animateMaxie(t, dt);
    this.animateCompanions(t, dt);

    // 2b. Smooth cinematic camera glide that gently escorts Maxie while she runs between landmarks
    if (this.cameraAutoGlide) {
      this.computeFraming(chCam, this.desiredCamPos, this.desiredTarget);
      if (this.travelPath && !this.config.reducedMotion) {
        const progress = this.travelPath.totalLength > 0.01
          ? THREE.MathUtils.clamp(this.travelDist / this.travelPath.totalLength, 0, 1)
          : 1;
        const s = progress * progress * (3 - 2 * progress);
        const arcLift = Math.sin(progress * Math.PI);

        // Glide camera position along a gentle elevated arc synced with Maxie's run progress
        const goalCamX = THREE.MathUtils.lerp(this.travelCamStartPos.x, this.desiredCamPos.x, s);
        const goalCamY = THREE.MathUtils.lerp(this.travelCamStartPos.y, this.desiredCamPos.y, s) + arcLift * 1.1;
        const goalCamZ = THREE.MathUtils.lerp(this.travelCamStartPos.z, this.desiredCamPos.z, s);

        // Keep Maxie smoothly framed mid-run, then settle seamlessly into the chapter's hero framing
        const baseTargetX = THREE.MathUtils.lerp(this.travelCamStartTarget.x, this.desiredTarget.x, s);
        const baseTargetY = THREE.MathUtils.lerp(this.travelCamStartTarget.y, this.desiredTarget.y, s);
        const baseTargetZ = THREE.MathUtils.lerp(this.travelCamStartTarget.z, this.desiredTarget.z, s);
        const followW = arcLift * 0.68;
        const maxiePos = this.maxie.root.position;
        const goalTgtX = THREE.MathUtils.lerp(baseTargetX, maxiePos.x, followW);
        const goalTgtY = THREE.MathUtils.lerp(baseTargetY, maxiePos.y + 0.65, followW);
        const goalTgtZ = THREE.MathUtils.lerp(baseTargetZ, maxiePos.z, followW);

        const escortDamp = 4.2;
        this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, goalCamX, escortDamp, dt);
        this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, goalCamY, escortDamp, dt);
        this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, goalCamZ, escortDamp, dt);
        this.controls.target.x = THREE.MathUtils.damp(this.controls.target.x, goalTgtX, escortDamp, dt);
        this.controls.target.y = THREE.MathUtils.damp(this.controls.target.y, goalTgtY, escortDamp, dt);
        this.controls.target.z = THREE.MathUtils.damp(this.controls.target.z, goalTgtZ, escortDamp, dt);
      } else {
        const camDamp = this.config.reducedMotion ? 9.0 : 2.6;
        const swayX = this.config.reducedMotion ? 0 : Math.sin(t * 0.2) * 0.12 + Math.cos(t * 0.72) * 0.018;
        const swayY = this.config.reducedMotion ? 0 : Math.cos(t * 0.16) * 0.05 + Math.sin(t * 0.95) * 0.022;
        const targetSwayY = this.config.reducedMotion ? 0 : Math.sin(t * 0.95 + 0.6) * 0.012;
        this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, this.desiredCamPos.x + swayX, camDamp, dt);
        this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, this.desiredCamPos.y + swayY, camDamp, dt);
        this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, this.desiredCamPos.z, camDamp, dt);
        this.controls.target.x = THREE.MathUtils.damp(this.controls.target.x, this.desiredTarget.x, camDamp, dt);
        this.controls.target.y = THREE.MathUtils.damp(this.controls.target.y, this.desiredTarget.y + targetSwayY, camDamp, dt);
        this.controls.target.z = THREE.MathUtils.damp(this.controls.target.z, this.desiredTarget.z, camDamp, dt);
      }
    }
    this.controls.update();

    // 3. Calm water ripples, bobbing lily pads, swaying lanterns, gentle hearth flicker
    this.waterUniforms.uTime.value = t * (isBreezy ? 1.25 : 1.0);
    for (let i = 0; i < this.lilyPads.length; i++) {
      const lp = this.lilyPads[i];
      lp.group.position.y = lp.baseY + Math.sin(t * 1.35 + lp.phase) * 0.014 * motionMult;
      lp.group.rotation.z = Math.sin(t * 1.1 + lp.phase) * 0.035 * motionMult;
      lp.group.rotation.x = Math.cos(t * 0.9 + lp.phase) * 0.025 * motionMult;
    }

    const flicker = 0.92 + Math.sin(t * 6.4) * 0.05 + Math.sin(t * 11.2) * 0.03;
    const isNight = this.config.dayPhase === 'night';
    const isRainy = this.config.weather === 'rain' || this.config.weather === 'storm';
    const isCozyGlow = isNight || this.config.dayPhase === 'sunset' || isRainy;
    const rainLightBoost = isRainy && !isNight ? 1.6 : 0;

    if (this.campfireStokeTimer > 0) {
      this.campfireStokeTimer = Math.max(0, this.campfireStokeTimer - dt);
    }
    const stokeBoost = this.campfireStokeTimer > 0 ? Math.sin((1 - this.campfireStokeTimer / 2.6) * Math.PI) * 2.1 : 0;
    const savingsBoost = this.config.savingsMet ? 0.55 : 0;

    const targetFire = (day.fireBase + chCam.fireBoost + rainLightBoost + stokeBoost + savingsBoost) * flicker;
    if (this.lanternTapTimer > 0) {
      this.lanternTapTimer = Math.max(0, this.lanternTapTimer - dt);
    }
    const lanternTapBoost = this.lanternTapTimer > 0 ? Math.sin((1 - this.lanternTapTimer / 1.8) * Math.PI) * 2.2 : 0;
    const targetLantern = (day.lanternBase + chCam.lanternBoost + rainLightBoost + lanternTapBoost) * (0.96 + Math.sin(t * 2.2) * 0.04);
    this.fireLight.intensity = THREE.MathUtils.damp(this.fireLight.intensity, targetFire, 5, dt);
    this.lanternLight.intensity = THREE.MathUtils.damp(this.lanternLight.intensity, targetLantern, 4, dt);

    this.emberMat.emissiveIntensity = (isNight ? 1.85 : 1.25) + flicker * 0.4 + stokeBoost * 0.45 + savingsBoost * 0.35;
    this.tentInteriorMat.emissiveIntensity = isNight ? 1.35 + Math.sin(t * 3.2) * 0.06 : isCozyGlow || this.chapter === 2 ? 0.95 + Math.sin(t * 3.8) * 0.05 : 0.42;
    this.lanternGlowMat.emissiveIntensity = (isNight ? 2.1 : isCozyGlow || this.chapter === 1 ? 1.5 : 0.65) + lanternTapBoost * 0.5;

    for (let i = 0; i < this.trailLanternLights.length; i++) {
      const sway = 0.96 + Math.sin(t * 2.1 + i * 1.7) * 0.04;
      this.trailLanternLights[i].intensity = (day.trailLanternBase + rainLightBoost + lanternTapBoost * 0.5) * sway;
      this.trailLanternMats[i].emissiveIntensity = (isNight ? 1.85 : isCozyGlow ? 1.15 : 0.18) + lanternTapBoost * 0.45;
    }

    const tapSwing = this.lanternTapTimer > 0 ? Math.sin(t * 9.5) * (this.lanternTapTimer / 1.8) * 0.28 : 0;
    for (let i = 0; i < this.lanternPivots.length; i++) {
      const p = this.lanternPivots[i];
      p.rotation.z = Math.sin(t * 1.25 + i * 1.4) * 0.042 * breeze * motionMult + tapSwing;
      p.rotation.x = Math.cos(t * 0.95 + i * 1.1) * 0.028 * breeze * motionMult;
    }

    const flameScaleBoost = 1 + stokeBoost * 0.18 + savingsBoost * 0.14;
    for (let i = 0; i < this.flames.length; i++) {
      const f = this.flames[i];
      const baseSc = (i === 0 ? 0.52 : i === 1 ? 0.41 : 0.3) * flameScaleBoost;
      f.scale.y = baseSc * (0.9 + Math.sin(t * (6.2 + i * 2.4) + i) * 0.14);
      f.rotation.y = t * (0.7 + i * 0.4);
      f.rotation.z = Math.sin(t * (3.8 + i * 1.4)) * 0.09 + 0.03 * breeze;
    }

    // Expanding lake ripples (raindrops & water taps)
    if (this.precipKind === 'rain' && !this.config.reducedMotion) {
      this.rainRippleCooldown -= dt;
      if (this.rainRippleCooldown <= 0) {
        this.rainRippleCooldown = 0.38;
        const rx = LAKE_CENTER_X + Math.sin(t * 13.7) * 2.6;
        const rz = LAKE_CENTER_Z + Math.cos(t * 9.3) * 1.8;
        this.spawnWaterRipple(rx, rz, 1.35, 1.15);
      }
    }
    for (let i = 0; i < this.waterRipples.length; i++) {
      const rp = this.waterRipples[i];
      if (rp.age < 0) continue;
      rp.age += dt;
      const u = rp.age / rp.maxAge;
      if (u >= 1) {
        rp.age = -1;
        rp.mesh.visible = false;
      } else {
        rp.mesh.visible = true;
        rp.mesh.scale.setScalar(0.35 + u * rp.maxScale);
        rp.mat.opacity = Math.sin(u * Math.PI) * 0.42;
      }
    }

    // Soft drifting mist over Mirror Lake during crisp morning, golden sunset, or rain
    const showMist = this.config.dayPhase === 'morning' || this.config.dayPhase === 'sunset' || isRainy;
    for (let i = 0; i < this.lakeMist.length; i++) {
      const lm = this.lakeMist[i];
      if (!showMist) {
        lm.mesh.visible = false;
        continue;
      }
      lm.mesh.visible = true;
      lm.mesh.position.x = lm.baseX + Math.sin(t * lm.speed * motionMult + lm.phase) * 0.85;
      lm.mesh.position.z = lm.baseZ + Math.cos(t * lm.speed * 0.7 * motionMult + lm.phase) * 0.42;
      const baseAlpha = isRainy ? 0.2 : this.config.dayPhase === 'morning' ? 0.22 : 0.14;
      lm.mat.opacity = baseAlpha * (0.78 + 0.22 * Math.sin(t * 0.65 + lm.phase));
    }

    // Subtle frosty breath puffs from Maxie's snout during crisp morning & alpine night
    const showBreath = (this.config.dayPhase === 'morning' || isNight) && !this.config.reducedMotion;
    if (showBreath) {
      this.breathCooldown -= dt;
      if (this.breathCooldown <= 0) {
        this.breathCooldown = 2.35;
        const slot = this.breathPuffs.find(b => b.age < 0);
        if (slot) {
          this.maxie.root.updateMatrixWorld();
          this.maxie.snoutAnchor.getWorldPosition(this.breathAnchorPos);
          this.tmpDir.set(0, 0.15, 1).applyQuaternion(this.maxie.root.quaternion).normalize();
          slot.age = 0;
          slot.mesh.position.copy(this.breathAnchorPos).addScaledVector(this.tmpDir, 0.08);
          slot.mesh.scale.setScalar(0.5);
          slot.mat.opacity = 0.26;
          slot.mesh.visible = true;
        }
      }
    }
    for (let i = 0; i < this.breathPuffs.length; i++) {
      const bp = this.breathPuffs[i];
      if (bp.age < 0) continue;
      bp.age += dt;
      const u = bp.age / 1.15;
      if (u >= 1) {
        bp.age = -1;
        bp.mesh.visible = false;
      } else {
        this.tmpDir.set(0, 0, 1).applyQuaternion(this.maxie.root.quaternion);
        bp.mesh.position.x += this.tmpDir.x * bp.velFwd * dt;
        bp.mesh.position.z += this.tmpDir.z * bp.velFwd * dt;
        bp.mesh.position.y += bp.velY * dt;
        bp.mesh.scale.setScalar(0.5 + u * 1.45);
        bp.mat.opacity = Math.sin(u * Math.PI) * 0.24;
      }
    }

    if (this.plantRustleTimer > 0) {
      this.plantRustleTimer = Math.max(0, this.plantRustleTimer - dt);
    }
    const rustle = this.plantRustleTimer > 0 ? Math.sin(t * 14) * (this.plantRustleTimer / 1.5) * 0.11 : 0;
    if (!this.config.reducedMotion) {
      this.meadowPlant.rotation.z = Math.sin(t * 1.05) * 0.022 * breeze + rustle;
      this.meadowPlant.rotation.x = Math.cos(t * 0.85) * 0.015 * breeze + rustle * 0.5;
    }

    // Drifting valley dandelion seeds / petals / flurries
    if (this.breezeMesh) {
      for (let i = 0; i < this.breezeSpecs.length; i++) {
        const bs = this.breezeSpecs[i];
        const driftT = (t * bs.speed * motionMult + bs.phase) % 10;
        const bx = bs.x + (driftT - 5) * 0.45 * breeze + Math.sin(t * 1.1 + bs.phase) * 0.35;
        const bz = bs.z + Math.cos(t * 0.8 + bs.phase) * 0.45;
        const by = bs.y + Math.sin(t * 1.6 + bs.phase) * 0.35;
        this.tmpObj.position.set(bx, by, bz);
        this.tmpObj.rotation.set(t * 1.2 + bs.phase, t * 0.9, bs.phase);
        this.tmpObj.scale.setScalar(bs.scale * (0.75 + 0.25 * Math.sin(t * 2 + bs.phase)));
        this.tmpObj.updateMatrix();
        this.breezeMesh.setMatrixAt(i, this.tmpObj.matrix);
      }
      this.breezeMesh.instanceMatrix.needsUpdate = true;
    }

    // 3b. Living Weather: drifting clouds, live rain/snow, campfire smoke, shooting star, wildlife
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      c.angle += c.speed * dt * motionMult;
      const cx = Math.cos(c.angle) * c.radius;
      const cz = Math.sin(c.angle) * c.radius;
      const cy = c.baseY + Math.sin(t * 0.35 + c.bobPhase) * 0.25 * motionMult;
      c.group.position.set(cx, cy, cz);
      c.group.lookAt(0, cy, 0);
    }

    if (this.precipMesh && this.precipKind !== 'none') {
      const center = chCam.target;
      const isRain = this.precipKind === 'rain';
      for (let i = 0; i < this.precipDrops.length; i++) {
        const d = this.precipDrops[i];
        d.oy -= d.speed * dt * (this.config.reducedMotion ? 0.35 : 1.0);
        if (d.oy < -1.5) d.oy += 11.0;
        const sway = isRain ? 0.35 * breeze : Math.sin(t * 1.2 + d.phase) * 0.65;
        this.tmpObj.position.set(
          center.x + d.ox + sway * (1 - d.oy / 11),
          center.y + d.oy - 1.5,
          center.z + d.oz + (isRain ? 0.15 : Math.cos(t * 0.9 + d.phase) * 0.45),
        );
        this.tmpObj.rotation.set(0, 0, isRain ? 0.12 * breeze : t * 0.6 + d.phase);
        this.tmpObj.scale.setScalar(d.scale);
        this.tmpObj.updateMatrix();
        this.precipMesh.setMatrixAt(i, this.tmpObj.matrix);
      }
      this.precipMesh.instanceMatrix.needsUpdate = true;
    }

    // Campfire smoke puffs curling gently up into the sky
    for (let i = 0; i < this.smokePuffs.length; i++) {
      const sp = this.smokePuffs[i];
      const u = (sp.phase + t * sp.speed * motionMult) % 1;
      const lift = u * 3.1;
      const curl = Math.sin(u * Math.PI * 2 + t * 0.8 + i) * 0.18;
      this.tmpObj.position.set(
        this.fireOrigin.x + sp.driftX * u * breeze + curl,
        this.fireOrigin.y + lift,
        this.fireOrigin.z + sp.driftZ * u * breeze,
      );
      const puffScale = Math.sin(u * Math.PI) * (0.55 + u * 1.35);
      this.tmpObj.scale.setScalar(Math.max(0.001, puffScale));
      this.tmpObj.rotation.set(u * 2, u * 1.5, 0);
      this.tmpObj.updateMatrix();
      this.smokeMesh.setMatrixAt(i, this.tmpObj.matrix);
    }
    this.smokeMesh.instanceMatrix.needsUpdate = true;

    // Gentle night shooting star
    if (this.shootingStar && this.shootingStarMat && !this.config.reducedMotion) {
      if (this.meteorAge < 0 && t >= this.nextMeteorAt) {
        this.meteorAge = 0;
        const a = (Math.sin(t * 3.1) * 0.5 + 0.5) * Math.PI * 2;
        this.meteorStart.set(Math.cos(a) * 44, 29 + (t % 7), Math.sin(a) * 44);
        this.meteorDir.set(-Math.sin(a) * 18, -8.5, Math.cos(a) * 18);
        this.shootingStar.visible = true;
      }
      if (this.meteorAge >= 0) {
        this.meteorAge += dt;
        const dur = 1.15;
        if (this.meteorAge >= dur) {
          this.meteorAge = -1;
          this.shootingStar.visible = false;
          this.shootingStarMat.opacity = 0;
          this.nextMeteorAt = t + 8.5 + (t % 5);
        } else {
          const p = this.meteorAge / dur;
          const tailP = Math.max(0, p - 0.18);
          const posAttr = this.shootingStar.geometry.attributes.position as THREE.BufferAttribute;
          posAttr.setXYZ(
            0,
            this.meteorStart.x + this.meteorDir.x * tailP,
            this.meteorStart.y + this.meteorDir.y * tailP,
            this.meteorStart.z + this.meteorDir.z * tailP,
          );
          posAttr.setXYZ(
            1,
            this.meteorStart.x + this.meteorDir.x * p,
            this.meteorStart.y + this.meteorDir.y * p,
            this.meteorStart.z + this.meteorDir.z * p,
          );
          posAttr.needsUpdate = true;
          this.shootingStarMat.opacity = Math.sin(p * Math.PI) * 0.85;
        }
      }
    }

    // Gliding alpine birds (day/sunset)
    for (let i = 0; i < this.birds.length; i++) {
      const b = this.birds[i];
      const ang = t * b.speed * motionMult + b.phase;
      const bx = b.cx + Math.cos(ang) * b.rx;
      const bz = b.cz + Math.sin(ang) * b.rz;
      const by = b.baseY + Math.sin(ang * 2) * 0.45;
      const vx = -Math.sin(ang) * b.rx;
      const vz = Math.cos(ang) * b.rz;
      b.rig.group.position.set(bx, by, bz);
      b.rig.group.rotation.set(0, Math.atan2(vx, vz), 0.14);
      // Alternate slow graceful glides with gentle wing flaps
      const glideWave = Math.max(0, Math.sin(t * 0.7 + b.phase));
      const flap = Math.sin(t * b.flapSpeed + b.phase) * 0.48 * glideWave + 0.1;
      b.rig.wingL.rotation.z = flap;
      b.rig.wingR.rotation.z = -flap;
    }

    // Fluttering warm butterflies over wildflowers (butterfly 0 occasionally visits Maxie's snout in Meadow!)
    for (let i = 0; i < this.butterflies.length; i++) {
      const bf = this.butterflies[i];
      const a = t * bf.speed * motionMult + bf.phase;
      let bx = bf.cx + Math.cos(a) * bf.radius + Math.sin(a * 2.1) * 0.25;
      let bz = bf.cz + Math.sin(a * 0.85) * bf.radius;
      let by = bf.baseY + Math.sin(t * 2.3 + bf.phase) * 0.22;
      if (i === 0 && this.chapter === 3 && !this.config.reducedMotion) {
        const visitWave = Math.max(0, Math.sin(t * 0.38));
        const visitBlend = visitWave * visitWave;
        if (visitBlend > 0.02) {
          this.maxie.snoutAnchor.getWorldPosition(this.tmpVec);
          const orbitX = this.tmpVec.x + Math.cos(t * 2.6) * 0.26;
          const orbitY = this.tmpVec.y + 0.22 + Math.sin(t * 3.4) * 0.08;
          const orbitZ = this.tmpVec.z + Math.sin(t * 2.6) * 0.26;
          bx = THREE.MathUtils.lerp(bx, orbitX, visitBlend);
          by = THREE.MathUtils.lerp(by, orbitY, visitBlend);
          bz = THREE.MathUtils.lerp(bz, orbitZ, visitBlend);
        }
      }
      const vx = -Math.sin(a) * bf.radius;
      const vz = Math.cos(a * 0.85) * bf.radius;
      bf.rig.group.position.set(bx, by, bz);
      bf.rig.group.rotation.set(0, Math.atan2(vx, vz), 0);
      const flutter = Math.sin(t * 14 + bf.phase) * 0.78;
      bf.rig.wingL.rotation.z = flutter;
      bf.rig.wingR.rotation.z = -flutter;
    }

    // Perky perched woodland songbirds (morning & afternoon)
    for (let i = 0; i < this.songbirds.length; i++) {
      const sb = this.songbirds[i];
      const hopCycle = (t * 0.48 + sb.phase) % 3.6;
      const hop = hopCycle < 0.32 ? Math.sin((hopCycle / 0.32) * Math.PI) * 0.11 * motionMult : 0;
      sb.rig.group.position.set(sb.baseX, sb.baseY + hop, sb.baseZ);
      sb.rig.group.rotation.y = sb.baseYaw + Math.sin(t * 0.65 + sb.phase) * 0.28 * motionMult;
      sb.rig.head.rotation.y = Math.sin(t * 2.1 + sb.phase) * 0.45 * motionMult;
      sb.rig.head.rotation.z = Math.cos(t * 1.4 + sb.phase) * 0.16 * motionMult;
      sb.rig.tail.rotation.x = Math.sin(t * 3.4 + sb.phase) * 0.14 * motionMult;
    }

    // Playful leaping alpine lake fish with expanding water ripple rings (morning, afternoon, sunset)
    for (let i = 0; i < this.leapingFish.length; i++) {
      const lf = this.leapingFish[i];
      const cyc = ((t * motionMult + lf.phase) % lf.period);
      const jumpDur = 1.05;
      const dirX = Math.sin(lf.yaw);
      const dirZ = Math.cos(lf.yaw);

      if (cyc < jumpDur) {
        const u = cyc / jumpDur;
        const along = (u - 0.5) * lf.arcLen;
        const arcY = Math.sin(u * Math.PI) * lf.arcHeight - 0.12;
        lf.rig.group.visible = arcY > -0.1;
        lf.rig.group.position.set(
          lf.x + dirX * along,
          WATER_LEVEL + arcY,
          lf.z + dirZ * along,
        );
        // Pitch along parabolic trajectory tangent so fish arcs gracefully head-first
        const dy = Math.cos(u * Math.PI) * Math.PI * lf.arcHeight;
        lf.rig.group.rotation.set(-Math.atan2(dy, lf.arcLen), lf.yaw, 0);
        lf.rig.tail.rotation.y = Math.sin(t * 24 + i) * 0.48;
      } else {
        lf.rig.group.visible = false;
      }

      // Subtle expanding water splash ring right after entry into the lake
      const splashAge = cyc - jumpDur;
      if (splashAge >= 0 && splashAge < 1.35) {
        const sp = splashAge / 1.35;
        lf.ripple.visible = true;
        lf.ripple.position.set(
          lf.x + dirX * (lf.arcLen * 0.46),
          WATER_LEVEL + 0.032,
          lf.z + dirZ * (lf.arcLen * 0.46),
        );
        lf.ripple.scale.setScalar(0.6 + sp * 3.6);
        lf.rippleMat.opacity = (1 - sp) * 0.52;
      } else {
        lf.ripple.visible = false;
      }
    }

    // Cute lakeside frog riding its bobbing lily pad with soft throat puffs & occasional hops
    if (this.lakesideFrog) {
      const fr = this.lakesideFrog;
      const pad = this.lilyPads[fr.padIndex];
      const hopCyc = (t * motionMult + fr.phase) % 5.8;
      const hopEnv = hopCyc < 0.45 ? Math.sin((hopCyc / 0.45) * Math.PI) : 0;
      const hopY = hopEnv * 0.16;

      fr.rig.group.position.y = pad.group.position.y + 0.015 + hopY;
      fr.rig.body.rotation.x = -hopEnv * 0.35;
      fr.rig.legL.rotation.x = hopEnv * 0.72;
      fr.rig.legR.rotation.x = hopEnv * 0.72;

      // Rhythmic creamy throat-sac croak pulse when resting
      const croak = hopEnv < 0.02 ? 1 + Math.pow(0.5 + 0.5 * Math.sin(t * 3.2 + fr.phase), 3) * 0.32 * motionMult : 1;
      fr.rig.throat.scale.set(1.05 * croak, 0.72 * croak, 0.92 * croak);
    }

    // Cozy perched owls watching the trail & campfire (sunset & starry night)
    for (let i = 0; i < this.perchedOwls.length; i++) {
      const ow = this.perchedOwls[i];
      const turn = Math.sin(t * 0.52 + ow.phase) * 0.55 + Math.sin(t * 1.1 + ow.phase) * 0.14;
      ow.rig.head.rotation.y = turn * motionMult;
      ow.rig.head.rotation.z = Math.sin(t * 0.78 + ow.phase) * 0.12 * motionMult;
      ow.rig.head.rotation.x = Math.sin(t * 0.45 + ow.phase) * 0.08 * motionMult;

      // Occasional slow owl blink every ~4.5s
      const blinkCyc = (t + ow.phase * 1.3) % 4.5;
      const blink = blinkCyc < 0.24 ? Math.sin((blinkCyc / 0.24) * Math.PI) : 0;
      const lidX = -0.9 + blink * 0.85;
      ow.rig.eyelidL.rotation.x = lidX;
      ow.rig.eyelidR.rotation.x = lidX;

      // Cozy gentle wing settle
      const ruffle = Math.sin(t * 1.4 + ow.phase) * 0.03 * motionMult;
      ow.rig.wingL.rotation.z = ruffle;
      ow.rig.wingR.rotation.z = -ruffle;
    }

    // Silent broad-winged gliding Night Owl sweeping calmly across the moonlit valley
    if (this.glidingOwl) {
      const o = this.glidingOwl;
      const ang = t * o.speed * motionMult + o.phase;
      const ox = o.cx + Math.cos(ang) * o.rx;
      const oz = o.cz + Math.sin(ang) * o.rz;
      const oy = o.baseY + Math.sin(ang * 2) * 0.5;
      const vx = -Math.sin(ang) * o.rx;
      const vz = Math.cos(ang) * o.rz;
      o.rig.group.position.set(ox, oy, oz);
      o.rig.group.rotation.set(0, Math.atan2(vx, vz), 0.08);
      const flap = Math.sin(t * o.flapSpeed + o.phase) * 0.34 * Math.max(0.15, Math.sin(t * 0.45 + o.phase)) + 0.06;
      o.rig.wingL.rotation.z = flap;
      o.rig.wingR.rotation.z = -flap;
    }

    // Gently bobbing moored wooden rowboat on Mirror Lake ripples (rocks more when tapped)
    if (this.mooredBoat) {
      if (this.boatRockTimer > 0) {
        this.boatRockTimer = Math.max(0, this.boatRockTimer - dt);
      }
      const tapRock = this.boatRockTimer > 0 ? Math.sin(t * 7.5) * (this.boatRockTimer / 2.1) * 0.14 : 0;
      this.mooredBoat.position.y = WATER_LEVEL + 0.02 + Math.sin(t * 1.15) * 0.018 * motionMult;
      this.mooredBoat.rotation.z = Math.sin(t * 0.92 + 0.4) * 0.036 * motionMult + tapRock;
      this.mooredBoat.rotation.x = Math.cos(t * 0.78) * 0.024 * motionMult + tapRock * 0.4;
    }

    // Peaceful Mirror Lake ducks gliding in gentle curves
    for (let i = 0; i < this.lakeDucks.length; i++) {
      const d = this.lakeDucks[i];
      const ang = t * d.speed * motionMult + d.phase;
      const dx = d.cx + Math.cos(ang) * d.rx;
      const dz = d.cz + Math.sin(ang) * d.rz;
      const vx = -Math.sin(ang) * d.rx;
      const vz = Math.cos(ang) * d.rz;
      d.rig.group.position.set(dx, WATER_LEVEL + 0.01 + Math.sin(t * 2.1 + d.phase) * 0.01 * motionMult, dz);
      d.rig.group.rotation.set(
        Math.sin(t * 1.8 + d.phase) * 0.035 * motionMult,
        Math.atan2(vx, vz),
        Math.cos(t * 1.4 + d.phase) * 0.04 * motionMult,
      );
      d.rig.head.rotation.x = Math.sin(t * 1.7 + d.phase) * 0.14 * motionMult;
      d.rig.head.rotation.y = Math.sin(t * 0.9 + d.phase) * 0.24 * motionMult;
      d.rig.tail.rotation.y = Math.sin(t * 4.2 + d.phase) * 0.16 * motionMult;
    }

    // Woodland rabbits roaming & hopping along a cozy grassy oval clearing with strict obstacle & Maxie separation
    for (let i = 0; i < this.rabbits.length; i++) {
      const rb = this.rabbits[i];
      const cyc = (t * motionMult + rb.phase) % 6.2;
      const loopA = t * 0.34 * motionMult + rb.phase;
      const rawX = rb.baseX + Math.cos(loopA) * rb.rx;
      const rawZ = rb.baseZ + Math.sin(loopA) * rb.rz;
      let safe = resolveObstacleAvoidance(rawX, rawZ, this.worldObstacles, 0.22, 0.14);
      const rdx = safe.x - this.maxie.root.position.x;
      const rdz = safe.z - this.maxie.root.position.z;
      const rDist = Math.hypot(rdx, rdz);
      if (rDist < MAXIE_COLLIDER_RADIUS + 0.26) {
        const sDist = Math.max(rDist, 1e-4);
        safe = resolveObstacleAvoidance(
          this.maxie.root.position.x + (rdx / sDist) * (MAXIE_COLLIDER_RADIUS + 0.26),
          this.maxie.root.position.z + (rdz / sDist) * (MAXIE_COLLIDER_RADIUS + 0.26),
          this.worldObstacles,
          0.22,
          0.14,
        );
      }
      const roamYaw = Math.atan2(-Math.sin(loopA) * rb.rx, Math.cos(loopA) * rb.rz);
      const hopEnv = cyc < 0.48 ? Math.sin((cyc / 0.48) * Math.PI) : 0;
      const nibble = cyc > 1.8 && cyc < 4.4 ? Math.sin((cyc - 1.8) * 5.2) * 0.16 + 0.24 : 0;
      rb.rig.group.position.set(safe.x, groundHeightAt(safe.x, safe.z) + hopEnv * 0.16, safe.z);
      rb.rig.group.rotation.y = nibble > 0 ? rb.baseYaw + Math.sin(t * 0.45 + rb.phase) * 0.22 * motionMult : roamYaw;
      rb.rig.body.rotation.x = -hopEnv * 0.28 + nibble * 0.35;
      rb.rig.head.rotation.x = nibble * 0.42;
      rb.rig.head.rotation.y = Math.sin(t * 1.35 + rb.phase) * 0.18 * motionMult;
      rb.rig.earL.rotation.z = 0.16 + Math.sin(t * 3.1 + rb.phase) * 0.1 * motionMult;
      rb.rig.earR.rotation.z = -0.16 - Math.sin(t * 2.7 + rb.phase) * 0.1 * motionMult;
    }

    // 4. Multi-phase natural treat-giving state machine: parabolic flight -> crumb catch & chew -> cozy swallow & fatten
    if (this.treatState !== 'idle') {
      this.treatTimer += dt;
      if (this.treatState === 'flight') {
        const u = Math.min(1, this.treatTimer / this.treatFlightDuration);
        this.maxie.snoutAnchor.getWorldPosition(this.treatEnd);
        this.treatLivePos.lerpVectors(this.treatStart, this.treatEnd, u);
        // Constant-gravity parabolic arc (4 * h * u * (1 - u))
        this.treatLivePos.y += 4 * 0.72 * u * (1 - u);
        this.treatMesh.position.copy(this.treatLivePos);
        this.treatMesh.rotation.set(u * Math.PI * 2.8, u * Math.PI * 2.1, Math.sin(u * Math.PI) * 0.45);
        const catchScale = u > 0.86 ? THREE.MathUtils.lerp(0.62, 0.24, (u - 0.86) / 0.14) : 0.62;
        this.treatMesh.scale.setScalar(catchScale);
        if (u >= 1) {
          this.treatMesh.visible = false;
          this.spawnTreatCrumbs(this.treatEnd);
          this.treatState = 'chew';
          this.treatTimer = 0;
        }
      } else if (this.treatState === 'chew') {
        if (this.treatTimer >= this.treatChewDuration) {
          this.treatState = 'swallow';
          this.treatTimer = 0;
          this.treatCount += 1;
          if (this.treatCount >= OVERFED_FLOAT_TREATS) {
            this.travelPath = null;
            this.travelSpeed = 0;
            this.travelRunBlend = 0;
          }
        }
      } else if (this.treatState === 'swallow') {
        if (this.treatTimer >= this.treatSwallowDuration) {
          this.treatState = 'idle';
          this.treatTimer = 0;
        }
      }
    }

    // 5. Lazy drifting atmospheric motes / fireflies / embers
    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i];
      let y = m.baseY + Math.sin(t * m.speed + m.phase) * m.amp * motionMult;
      if (m.isCampEmber) {
        const emberBoost = (this.campfireStokeTimer > 0 ? 1.55 : 1.0) * (this.config.savingsMet ? 1.22 : 1.0);
        const rise = (t * 0.42 * m.speed * emberBoost + m.phase) % (2.4 * emberBoost);
        y = groundHeightAt(m.baseX, m.baseZ) + 0.35 + rise;
      }
      const x = m.baseX + Math.cos(t * m.speed * 0.6 + m.phase) * m.amp * 0.7 * motionMult;
      const z = m.baseZ + Math.sin(t * m.speed * 0.5 + m.phase) * m.amp * 0.7 * motionMult;
      // Fireflies at night pulse more expressively like real twinkling fireflies
      const pulse = m.scale * (isNight ? 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(t * 2.4 + m.phase), 2) : 0.7 + 0.3 * Math.sin(t * 2.0 + m.phase));
      this.tmpObj.position.set(x, y, z);
      this.tmpObj.rotation.set(t * 0.5 + m.phase, t * 0.4, 0);
      this.tmpObj.scale.setScalar(pulse);
      this.tmpObj.updateMatrix();
      this.moteMesh.setMatrixAt(i, this.tmpObj.matrix);
    }
    this.moteMesh.instanceMatrix.needsUpdate = true;

    // 6. Joy burst sparks
    if (this.sparkLife > 0) {
      this.sparkLife = Math.max(0, this.sparkLife - dt * 1.2);
      const age = 1 - this.sparkLife;
      for (let i = 0; i < this.sparkOrigins.length; i++) {
        const o = this.sparkOrigins[i];
        const v = this.sparkVels[i];
        this.tmpVec.set(
          o.x + v.x * age,
          o.y + v.y * age - 1.25 * age * age,
          o.z + v.z * age,
        );
        this.tmpObj.position.copy(this.tmpVec);
        this.tmpObj.rotation.set(age * 5, age * 3.5, i);
        this.tmpObj.scale.setScalar(Math.max(0.001, this.sparkLife * 1.1));
        this.tmpObj.updateMatrix();
        this.sparkMesh.setMatrixAt(i, this.tmpObj.matrix);
      }
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (this.sparkLife <= 0) this.sparkMesh.visible = false;
    }

    // 7. Render frame
    this.renderer.render(this.scene, this.camera);
    this.scheduleNextFrame();
  };

  private scheduleNextFrame() {
    if (this.disposed || this.paused) return;
    if (!this.isSoftwareGl) {
      this.rafId = requestAnimationFrame(this.stepFrame);
      return;
    }
    const gl = this.renderer.getContext();
    if (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (sync) {
        gl.flush();
        const poll = () => {
          if (this.disposed) {
            gl.deleteSync(sync);
            return;
          }
          const status = gl.clientWaitSync(sync, 0, 0);
          if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED || status === gl.WAIT_FAILED) {
            gl.deleteSync(sync);
            this.timeoutId = window.setTimeout(() => {
              this.rafId = requestAnimationFrame(this.stepFrame);
            }, 220);
          } else {
            this.timeoutId = window.setTimeout(poll, 24);
          }
        };
        this.timeoutId = window.setTimeout(poll, 24);
        return;
      }
    }
    this.timeoutId = window.setTimeout(() => {
      this.rafId = requestAnimationFrame(this.stepFrame);
    }, 220);
  }

  public dispose() {
    this.disposed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    if (this.timeoutId !== null) clearTimeout(this.timeoutId);
    this.resizeObserver?.disconnect();

    const dom = this.renderer?.domElement;
    if (dom && this.pointerListenersAttached) {
      if (this.onPointerDownBound) dom.removeEventListener('pointerdown', this.onPointerDownBound);
      if (this.onPointerMoveBound) dom.removeEventListener('pointermove', this.onPointerMoveBound);
      if (this.onPointerUpBound) dom.removeEventListener('pointerup', this.onPointerUpBound);
      this.pointerListenersAttached = false;
    }

    this.controls?.dispose();
    this.textures?.dispose();
    this.mistTex?.dispose();
    this.starSpriteTex?.dispose();
    this.sunCoronaTex?.dispose();
    this.dustSpriteTex?.dispose();
    this.envRT?.dispose();

    this.scene?.traverse(obj => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        for (const m of mat) m.dispose();
      } else if (mat) {
        mat.dispose();
      }
    });

    this.renderer?.dispose();
    if (dom && dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}

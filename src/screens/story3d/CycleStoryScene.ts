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
import {
  createAlpineBird,
  createButterfly,
  createCampfire,
  createCampLogBench,
  createCampTent,
  createGlidingOwl,
  createLakeFish,
  createLakesideFrog,
  createMaxieHusky,
  createMeadowPlant,
  createPaydaySignpost,
  createPerchedOwl,
  createSongbird,
  createTrailCairn,
  createTrailLantern,
  createWoodenPier,
  type FishRig,
  type FrogRig,
  type LegRig,
  type MaxieRig,
  type OwlRig,
  type SongbirdRig,
  type WingedCreatureRig,
} from './models';
import {
  CANINE_STRIDE_LENGTH,
  FRONT_LEG,
  HIND_LEG,
  neutralStandPose,
  resolveWildlifeSchedule,
  solveCanineWalkLeg,
} from './kinematics';

export type DayPhase = 'morning' | 'afternoon' | 'sunset' | 'night';
export type MaxieReactionType = 'happyHop' | 'playBow' | 'happySpin' | 'headTilt' | 'pawShake';

const ALL_REACTIONS: MaxieReactionType[] = ['happyHop', 'playBow', 'happySpin', 'headTilt', 'pawShake'];

export function resolveDayPhase(hour: number): DayPhase {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 19) return 'sunset';
  return 'night';
}

/** Matching warm CSS sky backdrop shown immediately for zero-flash instant modal open. */
export function dayBackdropCss(phase: DayPhase): string {
  switch (phase) {
    case 'morning':
      return 'linear-gradient(180deg, #bfa68f 0%, #9b8f7e 55%, #3d352d 100%)';
    case 'afternoon':
      return 'linear-gradient(180deg, #b8baa8 0%, #9ca28e 55%, #3c3a32 100%)';
    case 'sunset':
      return 'linear-gradient(180deg, #c98d68 0%, #9e6e54 55%, #32251e 100%)';
    case 'night':
      return 'linear-gradient(180deg, #060914 0%, #0e1629 55%, #0c0b0e 100%)';
  }
}

export interface StorySceneConfig {
  zeroDays: number;
  plantStage: number;
  plantWilted: boolean;
  isChristmas: boolean;
  dayPhase: DayPhase;
  weather: WeatherMood;
  initialChapter: number;
  reducedMotion: boolean;
  onPetMaxie?: (reaction: MaxieReactionType) => void;
  onReady?: () => void;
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

/** Detect software WebGL renderers (SwiftShader / llvmpipe / Mesa) via WebGL renderer string, never UA. */
function detectSoftwareWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = String(
      ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    );
    return /swiftshader|llvmpipe|softpipe|mesa offscreen|angle.*swiftshader/i.test(rendererStr);
  } catch {
    return true;
  }
}

export class CycleStoryScene {
  private container: HTMLElement;
  private config: StorySceneConfig;
  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private envRT: THREE.WebGLRenderTarget;
  private textures: StoryTextureSet;

  // Lights & Atmosphere
  private sunLight: THREE.DirectionalLight;
  private fireLight: THREE.PointLight;
  private lanternLight: THREE.PointLight;
  private trailLanternLights: THREE.PointLight[] = [];
  private trailLanternMats: THREE.MeshStandardMaterial[] = [];
  private lanternPivots: THREE.Group[] = [];
  private fog: THREE.FogExp2;
  private starMat: THREE.PointsMaterial;
  private waterUniforms = { uTime: { value: 0 }, uAmp: { value: 0.018 } };
  private windUniforms = { uTime: { value: 0 }, uWind: { value: 1.0 } };

  // Living Weather & Scenery
  private clouds: CloudCluster[] = [];
  private precipMesh: THREE.InstancedMesh | null = null;
  private precipDrops: PrecipDrop[] = [];
  private precipKind: 'none' | 'rain' | 'snow' = 'none';
  private smokeMesh: THREE.InstancedMesh;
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
  private shootingStar: THREE.Line | null = null;
  private shootingStarMat: THREE.LineBasicMaterial | null = null;
  private nextMeteorAt = 6.5;
  private meteorAge = -1;
  private meteorStart = new THREE.Vector3();
  private meteorDir = new THREE.Vector3();

  // Hero animated subjects
  private maxie: MaxieRig;
  private flames: THREE.Mesh[];
  private emberMat: THREE.MeshStandardMaterial;
  private tentInteriorMat: THREE.MeshStandardMaterial;
  private lanternGlowMat: THREE.MeshStandardMaterial;
  private meadowPlant: THREE.Group;

  // Instanced motes & celebration burst sparks
  private moteMesh: THREE.InstancedMesh;
  private motes: MoteParticle[] = [];
  private sparkMesh: THREE.InstancedMesh;
  private sparkMat: THREE.MeshBasicMaterial;
  private sparkOrigins: THREE.Vector3[] = [];
  private sparkVels: THREE.Vector3[] = [];
  private sparkLife = 0;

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
  private clock = new THREE.Clock();
  private elapsed = 0;
  private disposed = false;
  private rafId: number | null = null;
  private timeoutId: number | null = null;
  private resizeObserver: ResizeObserver;
  private isPortrait = false;

  // Pointer picking for petting Maxie
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private downPos = { x: 0, y: 0 };
  private onPointerDownBound: (e: PointerEvent) => void;
  private onPointerUpBound: (e: PointerEvent) => void;
  private onPointerMoveBound: (e: PointerEvent) => void;

  // Pre-allocated scratch math objects (zero GC in loop)
  private tmpObj = new THREE.Object3D();
  private tmpVec = new THREE.Vector3();
  private desiredCamPos = new THREE.Vector3();
  private desiredTarget = new THREE.Vector3();
  private desiredSky = new THREE.Color();
  private pierMaxiePos = new THREE.Vector3();
  private pierMaxieYaw = 0;
  private campPos = new THREE.Vector3();
  private meadowPos = new THREE.Vector3();

  constructor(container: HTMLElement, config: StorySceneConfig) {
    this.container = container;
    this.config = config;
    this.chapter = Math.max(0, Math.min(CHAPTER_CAMERAS.length - 1, config.initialChapter));
    this.isSoftwareGl = detectSoftwareWebGL();

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    this.isPortrait = width / height < 0.85;

    const day = DAY_LIGHTING[config.dayPhase];
    const chCam = CHAPTER_CAMERAS[this.chapter];

    // 1. Renderer setup with warm ACES tone mapping + software WebGL guard
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.75));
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

    // 2. Scene, Fog & Studio RoomEnvironment IBL scaled to actual time of day
    this.computeChapterSky(day, chCam, this.desiredSky);

    this.scene = new THREE.Scene();
    this.scene.background = this.desiredSky.clone();
    this.fog = new THREE.FogExp2(this.desiredSky.getHex(), day.fogDensity);
    this.scene.fog = this.fog;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envRT = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = day.envIntensity;
    roomEnv.dispose();
    pmrem.dispose();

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

    // 4. Cached fast procedural textures
    this.textures = createStoryTextures(this.renderer);

    // 5. Warm daytime-matched lights (1024px fast soft shadows with tight frustum)
    this.sunLight = new THREE.DirectionalLight(day.sunColor, day.sunIntensity);
    this.sunLight.position.copy(day.sunPos);
    this.sunLight.target.position.copy(chCam.target);
    this.sunLight.castShadow = !this.isSoftwareGl;
    if (!this.isSoftwareGl) {
      this.sunLight.shadow.mapSize.set(1024, 1024);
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

    const hemiLight = new THREE.HemisphereLight(day.hemiSky, day.hemiGround, day.hemiIntensity);
    this.scene.add(hemiLight);

    // 6. Build Continuous 3D Valley World & Living Weather/Scenery
    this.buildTerrainAndLake(day);
    this.starMat = this.buildSkyAndStars(day);
    this.buildDriftingClouds(day);
    this.buildPrecipitation();

    this.buildInstancedPineForest();
    this.buildInstancedWildflowers();
    this.buildLakesideReeds();

    // 7. Place Hero Landmarks across the 4 chapters
    const landmarks = this.buildLandmarks(day, chCam);
    this.flames = landmarks.flames;
    this.emberMat = landmarks.emberMat;
    this.tentInteriorMat = landmarks.tentInteriorMat;
    this.lanternGlowMat = landmarks.lanternGlowMat;
    this.meadowPlant = landmarks.meadowPlant;
    this.fireLight = landmarks.fireLight;
    this.lanternLight = landmarks.lanternLight;
    this.trailLanternLights = landmarks.trailLanternLights;
    this.trailLanternMats = landmarks.trailLanternMats;
    this.lanternPivots = landmarks.lanternPivots;

    this.smokeMesh = this.buildCampfireSmoke();
    this.buildLivingWildlife();

    // 8. Build Articulated Maxie Husky with blended fur coat & 4-joint canine legs
    this.maxie = createMaxieHusky(this.textures, config.isChristmas);
    this.maxie.root.rotation.order = 'YXZ';
    this.scene.add(this.maxie.root);
    this.snapMaxieToChapter(this.chapter);

    // 9. Build Calm Atmospheric Motes / Fireflies & Joy Spark Burst
    this.moteMesh = this.buildAtmosphericMotes(day.moteColor);
    const sparks = this.buildJoySparks();
    this.sparkMesh = sparks.mesh;
    this.sparkMat = sparks.mat;

    // 10. Pointer interaction (click/tap Maxie for varied warm reactions!)
    this.raycaster.layers.set(1);
    this.onPointerDownBound = (e: PointerEvent) => {
      this.downPos.x = e.clientX;
      this.downPos.y = e.clientY;
    };
    this.onPointerMoveBound = (e: PointerEvent) => {
      const hit = this.hitTestMaxie(e);
      this.renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
    };
    this.onPointerUpBound = (e: PointerEvent) => {
      const moved = Math.hypot(e.clientX - this.downPos.x, e.clientY - this.downPos.y);
      if (moved > 8) return;
      if (this.hitTestMaxie(e)) {
        const chosen = this.triggerReaction();
        this.config.onPetMaxie?.(chosen);
      }
    };
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.onPointerDownBound);
    dom.addEventListener('pointermove', this.onPointerMoveBound);
    dom.addEventListener('pointerup', this.onPointerUpBound);

    // 11. Responsive ResizeObserver
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    // Render frame 1 immediately and signal readiness for smooth instant fade-in
    this.clock.start();
    this.animateMaxie(0, 0);
    this.renderer.render(this.scene, this.camera);
    this.config.onReady?.();
    this.scheduleNextFrame();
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

    // Mirror Lake PBR water plane with gentle calm ripples (36 segments for fast build)
    const lakeGeo = new THREE.CircleGeometry(7.6, 36);
    lakeGeo.rotateX(-Math.PI / 2);
    const lakeMat = new THREE.MeshPhysicalMaterial({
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
    lakeMat.onBeforeCompile = shader => {
      shader.uniforms.uTime = uniforms.uTime;
      shader.uniforms.uAmp = uniforms.uAmp;
      shader.vertexShader = 'uniform float uTime;\nuniform float uAmp;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float w1 = sin(position.x * 1.45 + uTime * 0.95) * cos(position.z * 1.2 + uTime * 0.78);
         float w2 = sin((position.x - position.z) * 1.9 - uTime * 1.15) * 0.45;
         transformed.y += (w1 + w2) * uAmp;`,
      );
    };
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
    // Smooth vertical gradient sky dome (horizon -> mid -> zenith)
    const skyGeo = new THREE.SphereGeometry(86, 20, 14);
    const skyPos = skyGeo.attributes.position as THREE.BufferAttribute;
    const skyColors = new Float32Array(skyPos.count * 3);
    const cSky = new THREE.Color();
    for (let i = 0; i < skyPos.count; i++) {
      const h = Math.max(0, Math.min(1, skyPos.getY(i) / 86));
      if (h < 0.28) {
        cSky.copy(day.skyColor).lerp(day.skyMid, h / 0.28);
      } else {
        cSky.copy(day.skyMid).lerp(day.skyZenith, (h - 0.28) / 0.72);
      }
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

    // Crisp starry night dome (320 stars across upper hemisphere)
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

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const starMat = new THREE.PointsMaterial({
      size: 0.72,
      vertexColors: true,
      transparent: true,
      opacity: day.starOpacity,
      depthWrite: false,
      fog: false,
    });
    this.scene.add(new THREE.Points(starGeo, starMat));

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

  /** Attach lightweight GPU vertex wind sway to instanced foliage / wildflowers / reeds. */
  private attachWindSway(mat: THREE.MeshStandardMaterial, minHeight: number, strength: number) {
    const uniforms = this.windUniforms;
    mat.onBeforeCompile = shader => {
      shader.uniforms.uTime = uniforms.uTime;
      shader.uniforms.uWind = uniforms.uWind;
      shader.vertexShader = 'uniform float uTime;\nuniform float uWind;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         #ifdef USE_INSTANCING
           float wPhase = instanceMatrix[3].x * 0.42 + instanceMatrix[3].z * 0.37;
         #else
           float wPhase = 0.0;
         #endif
         float wWave = sin(uTime * 1.15 + wPhase) * 0.7 + sin(uTime * 2.05 + wPhase * 1.6) * 0.3;
         float wBend = max(0.0, transformed.y - ${minHeight.toFixed(2)}) * ${strength.toFixed(4)} * uWind;
         transformed.x += wWave * wBend;
         transformed.z += wWave * wBend * 0.45;`,
      );
    };
  }

  private buildInstancedPineForest() {
    const rand = seededRand(7721);
    const placements: { x: number; y: number; z: number; s: number; rot: number; tint: number }[] = [];

    const stageZones = [
      [-11.5, 6.2, 3.8],
      [-2.2, -3.5, 3.6],
      [11.2, -5.2, 4.4],
      [3.0, 9.5, 4.2],
      [-15.5, 10.6, 3.2],
      [-5.6, 1.0, 3.0],
      [7.4, -0.8, 3.2],
      [-0.8, 13.0, 3.2],
    ];

    for (let attempt = 0; attempt < 460 && placements.length < 68; attempt++) {
      const r = 4.6 + rand() * 22.5;
      const a = rand() * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (lakeDistance(x, z) < 1.38) continue;
      if (distanceToTrail(x, z) < 2.2) continue;

      let blocked = false;
      for (const [zx, zz, zr] of stageZones) {
        if (Math.hypot(x - zx, z - zz) < zr) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      let tooClose = false;
      for (const p of placements) {
        if (Math.hypot(x - p.x, z - p.z) < 2.2) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      const y = groundHeightAt(x, z);
      if (y < WATER_LEVEL + 0.35 || y > 7.2) continue;

      placements.push({
        x,
        y,
        z,
        s: 0.86 + rand() * 0.4,
        rot: rand() * Math.PI * 2,
        tint: rand(),
      });
    }

    const count = placements.length;
    if (count === 0) return;

    const trunkGeo = new THREE.CylinderGeometry(0.11, 0.17, 1.05, 6);
    trunkGeo.translate(0, 0.52, 0);
    const tier1Geo = new THREE.ConeGeometry(0.96, 1.55, 7);
    tier1Geo.translate(0, 1.48, 0);
    const tier2Geo = new THREE.ConeGeometry(0.75, 1.38, 7);
    tier2Geo.translate(0, 2.24, 0);
    const tier3Geo = new THREE.ConeGeometry(0.48, 1.15, 7);
    tier3Geo.translate(0, 2.94, 0);

    const trunkMat = new THREE.MeshStandardMaterial({ color: '#614835', roughness: 0.92, metalness: 0.02 });
    const foliageMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.86, metalness: 0.02 });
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
  }

  private buildInstancedWildflowers() {
    const rand = seededRand(9913);
    const count = 44;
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
      const inMeadow = i < 28;
      const cx = inMeadow ? 3.0 : -11.5;
      const cz = inMeadow ? 9.5 : 6.2;
      const r = 1.4 + rand() * 5.0;
      const a = rand() * Math.PI * 2;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      const y = groundHeightAt(x, z);
      const sc = 0.8 + rand() * 0.5;

      dummy.position.set(x, y - 0.01, z);
      dummy.rotation.set((rand() - 0.5) * 0.2, rand() * Math.PI * 2, (rand() - 0.5) * 0.2);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      stems.setMatrixAt(i, dummy.matrix);
      heads.setMatrixAt(i, dummy.matrix);
      heads.setColorAt(i, palette[i % palette.length]);
    }
    stems.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
    if (heads.instanceColor) heads.instanceColor.needsUpdate = true;
    stems.computeBoundingSphere();
    heads.computeBoundingSphere();
    this.scene.add(stems, heads);
  }

  /** Swaying lakeside cattail reeds framing the Mirror Lake shoreline. */
  private buildLakesideReeds() {
    const clusters: [number, number][] = [
      [-3.3, -2.1],
      [-3.5, -2.4],
      [-3.1, -1.9],
      [-2.1, -5.2],
      [-1.8, -5.5],
      [-2.3, -4.9],
      [-0.4, -1.6],
      [-0.1, -1.4],
      [0.2, -1.7],
      [4.5, -2.2],
      [4.8, -2.5],
      [5.1, -2.1],
    ];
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

    const cairnCount = Math.max(1, Math.min(5, this.config.zeroDays || 2));
    const cairnCoords: [number, number][] = [
      [-10.2, 4.7],
      [-13.1, 5.1],
      [-9.5, 7.1],
      [-12.6, 7.6],
      [-10.9, 3.9],
    ];
    for (let i = 0; i < cairnCount; i++) {
      const [cx, cz] = cairnCoords[i];
      const cairn = createTrailCairn(this.textures.contactShadow, i === 0 ? 4 : 3);
      cairn.position.set(cx, groundHeightAt(cx, cz), cz);
      cairn.rotation.y = i * 1.15;
      this.scene.add(cairn);
    }
    addTrailLantern(-9.75, 5.35, -2.2);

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

    const benchX = 11.7;
    const benchZ = -3.4;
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
    addTrailLantern(3.45, 7.65, -0.8);

    this.meadowPos.set(2.55, groundHeightAt(2.55, 9.45), 9.45);

    return {
      flames: campfire.flames,
      emberMat: campfire.emberMat,
      tentInteriorMat: tent.interiorMat,
      lanternGlowMat: pier.lanternGlowMat,
      meadowPlant,
      fireLight,
      lanternLight,
      trailLanternLights,
      trailLanternMats,
      lanternPivots,
    };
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
      const perchSpots: { x: number; z: number; yOff: number; yaw: number; breast: string }[] = [
        { x: -10.2, z: 4.7, yOff: 0.61, yaw: -0.9, breast: '#d6744c' }, // Pine Ridge cairn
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
          x: -9.75,
          y: groundHeightAt(-9.75, 5.35) + 1.12,
          z: 5.35,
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
    if (ch === 0) {
      const x = -11.4;
      const z = 6.2;
      this.maxie.root.position.set(x, groundHeightAt(x, z), z);
      this.maxie.root.rotation.y = 0.7;
    } else if (ch === 1) {
      this.maxie.root.position.copy(this.pierMaxiePos);
      this.maxie.root.rotation.y = this.pierMaxieYaw;
    } else if (ch === 2) {
      this.maxie.root.position.copy(this.campPos);
      this.maxie.root.rotation.y = Math.atan2(10.65 - this.campPos.x, -4.25 - this.campPos.z);
    } else {
      this.maxie.root.position.copy(this.meadowPos);
      this.maxie.root.rotation.y = -0.62;
    }
  }

  public setChapter(idx: number) {
    const clamped = Math.max(0, Math.min(CHAPTER_CAMERAS.length - 1, idx));
    if (clamped === this.chapter) return;
    this.chapter = clamped;
    this.cameraAutoGlide = true;
    this.snapMaxieToChapter(clamped);
  }

  public resetCamera() {
    this.cameraAutoGlide = true;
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

  private hitTestMaxie(e: PointerEvent): boolean {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObject(this.maxie.hitProxy, false);
    return hits.length > 0;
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

  /** Sample terrain pitch & roll under Maxie so paws follow hill slopes flush. */
  private alignRootToTerrain(x: number, z: number, yaw: number) {
    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);
    const leftX = Math.cos(yaw);
    const leftZ = -Math.sin(yaw);

    const hFwd = groundHeightAt(x + fwdX * 0.3, z + fwdZ * 0.3);
    const hBack = groundHeightAt(x - fwdX * 0.3, z - fwdZ * 0.3);
    const hLeft = groundHeightAt(x + leftX * 0.2, z + leftZ * 0.2);
    const hRight = groundHeightAt(x - leftX * 0.2, z - leftZ * 0.2);

    this.maxie.root.rotation.y = yaw;
    this.maxie.root.rotation.x = THREE.MathUtils.clamp(-Math.atan2(hFwd - hBack, 0.6), -0.32, 0.32);
    this.maxie.root.rotation.z = THREE.MathUtils.clamp(Math.atan2(hLeft - hRight, 0.4), -0.26, 0.26);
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

  private animateMaxie(t: number, dt: number) {
    const m = this.maxie;
    const motionScale = this.config.reducedMotion ? 0.25 : 1.0;

    let rp = 0; // reaction progress 0..1
    let rEnv = 0; // smooth bell envelope 0..1..0
    if (this.reactionTimer > 0) {
      rp = 1 - this.reactionTimer / this.reactionDuration;
      rEnv = Math.sin(rp * Math.PI);
      this.reactionTimer = Math.max(0, this.reactionTimer - dt);
    }
    const kind = this.activeReaction;
    const isReacting = rEnv > 0.001;

    // Derived reaction envelopes shared naturally across chapters
    const hopVal = isReacting && kind === 'happyHop' ? Math.abs(Math.sin(rp * Math.PI * 2)) * 0.32 * (1 - rp * 0.25) : 0;
    const bowVal = isReacting && kind === 'playBow' ? Math.pow(rEnv, 0.75) : 0;
    const spinVal = isReacting && kind === 'happySpin' ? rp * rp * (3 - 2 * rp) : 0;
    const tiltVal = isReacting && kind === 'headTilt' ? Math.pow(rEnv, 0.65) : 0;
    const waveVal = isReacting && kind === 'pawShake' ? Math.pow(rEnv, 0.65) : 0;
    const waveSwing = waveVal > 0 ? Math.sin(rp * Math.PI * 4) * 0.26 * waveVal : 0;

    if (this.chapter === 0) {
      // Smoothly pause Maxie's stroll during interactive reactions so bows/waves/spins read cleanly
      const wantsPause = isReacting && (kind === 'playBow' || kind === 'headTilt' || kind === 'pawShake' || kind === 'happySpin');
      this.walkPauseBlend = THREE.MathUtils.damp(this.walkPauseBlend, wantsPause ? 0 : 1, 7.5, dt);

      const loopSpeed = 0.26 * motionScale * this.walkPauseBlend;
      this.walkTheta += loopSpeed * dt;
      const theta = this.walkTheta;
      const rxLoop = 1.45;
      const rzLoop = 0.92;
      const x = -11.4 + Math.cos(theta) * rxLoop;
      const z = 6.05 + Math.sin(theta) * rzLoop;
      const vx = -Math.sin(theta) * rxLoop * Math.max(0.001, 0.26 * motionScale);
      const vz = Math.cos(theta) * rzLoop * Math.max(0.001, 0.26 * motionScale);
      const speed = Math.hypot(vx, vz) * this.walkPauseBlend;
      const targetYaw = Math.atan2(vx, vz) + spinVal * Math.PI * 2;

      // Exact stride-length synchronization eliminates foot skating against the trail
      this.walkPhase += (speed / CANINE_STRIDE_LENGTH) * dt;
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
      let bodyY = stanceYs.length > 0 ? Math.max(...stanceYs) : 0.56;

      // Coordinated canine torso motion: subtle double-beat pitch, gentle lateral weight shift & spine sway
      let bodyPitch = Math.sin(gp * Math.PI * 4 - 0.35) * 0.024 * strideScale;
      let bodyYaw = Math.sin(gp * Math.PI * 2) * 0.036 * strideScale;
      let bodyRoll = Math.sin(gp * Math.PI * 2 - 0.5) * 0.03 * strideScale;
      let bodyYOffset = 0;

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
        bodyY = 0.555;
      }

      m.bodyGroup.position.set(
        Math.sin(gp * Math.PI * 2 + 0.4) * 0.02 * strideScale,
        bodyY + hopVal + bodyYOffset,
        0,
      );
      m.bodyGroup.rotation.set(bodyPitch, bodyYaw, bodyRoll);

      // Natural canine head stabilization: slight nod synced to forelimb landings + curious look around
      m.headGroup.rotation.set(
        -0.02 - bodyPitch * 0.76 + Math.sin(gp * Math.PI * 4 - 0.85) * 0.036 * strideScale - 0.1 * (tiltVal + waveVal),
        -bodyYaw * 0.65 + Math.sin(t * 0.55) * 0.1 * motionScale + this.reactionTiltSign * 0.18 * tiltVal,
        Math.sin(gp * Math.PI * 2) * 0.028 * strideScale + this.reactionTiltSign * 0.42 * tiltVal + 0.14 * waveVal,
      );
      m.tailPivot.rotation.set(
        0.04 + 0.25 * bowVal,
        0,
        Math.sin(t * (isReacting ? 15 : 4.4)) * (isReacting ? 0.46 : 0.21) - bodyYaw * 1.4,
      );
      m.earL.rotation.z = 0.19 + (tiltVal > 0 ? (this.reactionTiltSign > 0 ? 0.18 : -0.06) * tiltVal : isReacting ? 0.14 : Math.sin(t * 2.0) * 0.03);
      m.earR.rotation.z = -0.19 - (tiltVal > 0 ? (this.reactionTiltSign < 0 ? 0.18 : -0.06) * tiltVal : isReacting ? 0.14 : Math.sin(t * 2.0) * 0.03);
    } else if (this.chapter === 1) {
      // Calm athletic lakeside standing stance on the wooden pier (all four paws flush on planks)
      m.root.position.copy(this.pierMaxiePos);
      m.root.rotation.set(
        0,
        this.pierMaxieYaw + Math.sin(t * 0.32) * 0.05 * motionScale + spinVal * Math.PI * 2,
        0,
      );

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

      m.headGroup.rotation.set(
        -0.02 - bodyPitch * 0.72 + Math.sin(t * 0.75) * 0.028 - 0.08 * (tiltVal + waveVal),
        Math.sin(t * 0.5) * 0.18 * motionScale + this.reactionTiltSign * 0.18 * tiltVal,
        Math.sin(t * 0.6) * 0.04 + this.reactionTiltSign * 0.42 * tiltVal + 0.14 * waveVal,
      );
      m.tailPivot.rotation.set(
        0.04 + 0.24 * bowVal,
        0,
        Math.sin(t * (isReacting ? 15 : 4.0)) * (isReacting ? 0.48 : 0.22),
      );
      m.earL.rotation.z = 0.19 + (tiltVal > 0 ? (this.reactionTiltSign > 0 ? 0.18 : -0.06) * tiltVal : isReacting ? 0.14 : Math.sin(t * 1.5) * 0.03);
      m.earR.rotation.z = -0.19 - (tiltVal > 0 ? (this.reactionTiltSign < 0 ? 0.18 : -0.06) * tiltVal : isReacting ? 0.14 : Math.sin(t * 1.5) * 0.03);
    } else {
      // Natural seated husky posture with 4-joint folded hind legs (hock rests flat on ground!)
      const isCamp = this.chapter === 2;
      const basePos = isCamp ? this.campPos : this.meadowPos;
      const baseYaw = isCamp
        ? Math.atan2(10.65 - this.campPos.x, -4.25 - this.campPos.z)
        : -0.62;

      m.root.position.copy(basePos);
      this.alignRootToTerrain(basePos.x, basePos.z, baseYaw);

      const breathe = Math.sin(t * 1.5) * 0.008 * motionScale;
      const wiggle = isReacting && kind === 'happySpin' ? Math.sin(rp * Math.PI * 6) * rEnv : 0;
      const bodyPitch = -0.58 - hopVal * 0.32 + bowVal * 0.26 - waveVal * 0.1;

      m.bodyGroup.position.set(wiggle * 0.035, 0.405 + breathe + hopVal * 0.22, 0);
      m.bodyGroup.rotation.set(bodyPitch, wiggle * 0.18, wiggle * 0.08);

      // Front left leg (planted upright with soft pastern slope, or happy tap/stretch/hop)
      const tippyL = isReacting && kind === 'happySpin' ? Math.max(0, Math.sin(rp * Math.PI * 6)) * 0.45 * rEnv : 0;
      const flA1 = -0.1 - hopVal * 1.3 - bowVal * 0.42 - tippyL;
      const flA2 = 0.04 + hopVal * 0.68 + bowVal * 0.26 + tippyL * 0.5;
      const flA3 = -0.12 + hopVal * 0.35 + bowVal * 0.12 + tippyL * 0.25;
      m.legFL.hip.rotation.set(flA1 - bodyPitch, -0.05, 0);
      m.legFL.knee.rotation.set(flA2 - flA1, 0, 0);
      m.legFL.ankle.rotation.set(flA3 - flA2, 0, 0);
      m.legFL.paw.rotation.set(-flA3, 0, 0);

      // Front right leg (raises & waves warmly for pawShake, or tippy-taps / hops / stretches)
      const tippyR = isReacting && kind === 'happySpin' ? Math.max(0, -Math.sin(rp * Math.PI * 6)) * 0.45 * rEnv : 0;
      const frA1 = waveVal > 0 ? -1.4 * waveVal - 0.12 : -0.1 - hopVal * 1.18 - bowVal * 0.42 - tippyR;
      const frA2 = waveVal > 0 ? -0.95 * waveVal + waveSwing : 0.04 + hopVal * 0.62 + bowVal * 0.26 + tippyR * 0.5;
      const frA3 = waveVal > 0 ? -0.58 * waveVal + waveSwing * 0.5 : -0.12 + hopVal * 0.32 + bowVal * 0.12 + tippyR * 0.25;
      m.legFR.hip.rotation.set(frA1 - bodyPitch, 0.05 + 0.1 * waveVal, 0);
      m.legFR.knee.rotation.set(frA2 - frA1, 0, 0);
      m.legFR.ankle.rotation.set(frA3 - frA2, 0, 0);
      m.legFR.paw.rotation.set(waveVal > 0 ? 0.35 * waveVal : -frA3, 0, 0);

      // Hind legs naturally Z-folded beside the seated haunches:
      // thigh angled forward-up along flanks -> crus folded cleanly to hock -> metatarsus flush forward on turf
      const bA1 = -0.84;  // thigh angled forward along flanks so stifle sits neatly above turf
      const bA2 = 1.36;   // crus folded neatly back-down to the hock
      const bA3 = -1.5;   // metatarsus lies flat forward along the ground
      m.legBL.hip.rotation.set(bA1 - bodyPitch, -0.24, 0);
      m.legBL.knee.rotation.set(bA2 - bA1, 0, 0);
      m.legBL.ankle.rotation.set(bA3 - bA2, 0, 0);
      m.legBL.paw.rotation.set(-bA3, 0, 0);

      m.legBR.hip.rotation.set(bA1 - bodyPitch, 0.24, 0);
      m.legBR.knee.rotation.set(bA2 - bA1, 0, 0);
      m.legBR.ankle.rotation.set(bA3 - bA2, 0, 0);
      m.legBR.paw.rotation.set(-bA3, 0, 0);

      // Counter-pitch head so Maxie gazes warmly & level at the campfire / meadow plant
      m.headGroup.rotation.set(
        -bodyPitch - 0.05 + Math.sin(t * 0.85) * 0.028 - 0.09 * (tiltVal + waveVal),
        Math.sin(t * 0.45) * 0.12 * motionScale + this.reactionTiltSign * 0.22 * tiltVal,
        Math.sin(t * 0.62) * 0.075 * motionScale + this.reactionTiltSign * 0.4 * tiltVal + 0.14 * waveVal,
      );
      // Tail curls gently down behind seated rump with a warm wag
      m.tailPivot.rotation.set(
        0.44,
        0,
        Math.sin(t * (isReacting ? 15 : isCamp ? 2.6 : 4.2)) * (isReacting ? 0.48 : isCamp ? 0.16 : 0.24),
      );
      m.earL.rotation.z = 0.19 + (tiltVal > 0 ? (this.reactionTiltSign > 0 ? 0.18 : -0.06) * tiltVal : isReacting ? 0.16 : 0.025 * Math.sin(t * 1.7));
      m.earR.rotation.z = -0.19 - (tiltVal > 0 ? (this.reactionTiltSign < 0 ? 0.18 : -0.06) * tiltVal : isReacting ? 0.16 : 0.025 * Math.sin(t * 1.7));
    }
  }

  private stepFrame = () => {
    if (this.disposed) return;

    const dt = Math.min(this.clock.getDelta(), 0.05);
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
    if (day.starOpacity > 0.05) {
      this.starMat.opacity = day.starOpacity * (0.86 + 0.14 * Math.sin(t * 1.15));
    }

    // 2. Smooth, calm camera glide between chapters (cancels cleanly when user orbits)
    if (this.cameraAutoGlide) {
      const camDamp = this.config.reducedMotion ? 9.0 : 2.6;
      this.computeFraming(chCam, this.desiredCamPos, this.desiredTarget);
      const swayX = this.config.reducedMotion ? 0 : Math.sin(t * 0.2) * 0.12;
      const swayY = this.config.reducedMotion ? 0 : Math.cos(t * 0.16) * 0.05;
      this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, this.desiredCamPos.x + swayX, camDamp, dt);
      this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, this.desiredCamPos.y + swayY, camDamp, dt);
      this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, this.desiredCamPos.z, camDamp, dt);
      this.controls.target.x = THREE.MathUtils.damp(this.controls.target.x, this.desiredTarget.x, camDamp, dt);
      this.controls.target.y = THREE.MathUtils.damp(this.controls.target.y, this.desiredTarget.y, camDamp, dt);
      this.controls.target.z = THREE.MathUtils.damp(this.controls.target.z, this.desiredTarget.z, camDamp, dt);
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

    const targetFire = (day.fireBase + chCam.fireBoost + rainLightBoost) * flicker;
    const targetLantern = (day.lanternBase + chCam.lanternBoost + rainLightBoost) * (0.96 + Math.sin(t * 2.2) * 0.04);
    this.fireLight.intensity = THREE.MathUtils.damp(this.fireLight.intensity, targetFire, 5, dt);
    this.lanternLight.intensity = THREE.MathUtils.damp(this.lanternLight.intensity, targetLantern, 4, dt);

    this.emberMat.emissiveIntensity = (isNight ? 1.85 : 1.25) + flicker * 0.4;
    this.tentInteriorMat.emissiveIntensity = isNight ? 1.35 + Math.sin(t * 3.2) * 0.06 : isCozyGlow || this.chapter === 2 ? 0.95 + Math.sin(t * 3.8) * 0.05 : 0.42;
    this.lanternGlowMat.emissiveIntensity = isNight ? 2.1 : isCozyGlow || this.chapter === 1 ? 1.5 : 0.65;

    for (let i = 0; i < this.trailLanternLights.length; i++) {
      const sway = 0.96 + Math.sin(t * 2.1 + i * 1.7) * 0.04;
      this.trailLanternLights[i].intensity = (day.trailLanternBase + rainLightBoost) * sway;
      this.trailLanternMats[i].emissiveIntensity = isNight ? 1.85 : isCozyGlow ? 1.15 : 0.18;
    }

    for (let i = 0; i < this.lanternPivots.length; i++) {
      const p = this.lanternPivots[i];
      p.rotation.z = Math.sin(t * 1.25 + i * 1.4) * 0.042 * breeze * motionMult;
      p.rotation.x = Math.cos(t * 0.95 + i * 1.1) * 0.028 * breeze * motionMult;
    }

    for (let i = 0; i < this.flames.length; i++) {
      const f = this.flames[i];
      const baseSc = i === 0 ? 0.52 : i === 1 ? 0.41 : 0.3;
      f.scale.y = baseSc * (0.9 + Math.sin(t * (6.2 + i * 2.4) + i) * 0.14);
      f.rotation.y = t * (0.7 + i * 0.4);
      f.rotation.z = Math.sin(t * (3.8 + i * 1.4)) * 0.09 + 0.03 * breeze;
    }

    if (!this.config.reducedMotion) {
      this.meadowPlant.rotation.z = Math.sin(t * 1.05) * 0.022 * breeze;
      this.meadowPlant.rotation.x = Math.cos(t * 0.85) * 0.015 * breeze;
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

    // Fluttering warm butterflies over wildflowers (day/sunset)
    for (let i = 0; i < this.butterflies.length; i++) {
      const bf = this.butterflies[i];
      const a = t * bf.speed * motionMult + bf.phase;
      const bx = bf.cx + Math.cos(a) * bf.radius + Math.sin(a * 2.1) * 0.25;
      const bz = bf.cz + Math.sin(a * 0.85) * bf.radius;
      const by = bf.baseY + Math.sin(t * 2.3 + bf.phase) * 0.22;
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

    // 4. Articulated Maxie calm animation & varied tap reactions
    this.animateMaxie(t, dt);

    // 5. Lazy drifting atmospheric motes / fireflies / embers
    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i];
      let y = m.baseY + Math.sin(t * m.speed + m.phase) * m.amp * motionMult;
      if (m.isCampEmber) {
        const rise = (t * 0.42 * m.speed + m.phase) % 2.4;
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
    if (this.disposed) return;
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
            }, 80);
          } else {
            this.timeoutId = window.setTimeout(poll, 16);
          }
        };
        this.timeoutId = window.setTimeout(poll, 16);
        return;
      }
    }
    this.timeoutId = window.setTimeout(() => {
      this.rafId = requestAnimationFrame(this.stepFrame);
    }, 90);
  }

  public dispose() {
    this.disposed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    if (this.timeoutId !== null) clearTimeout(this.timeoutId);
    this.resizeObserver.disconnect();

    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.onPointerDownBound);
    dom.removeEventListener('pointermove', this.onPointerMoveBound);
    dom.removeEventListener('pointerup', this.onPointerUpBound);

    this.controls.dispose();
    this.textures.dispose();
    this.envRT.dispose();

    this.scene.traverse(obj => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        for (const m of mat) m.dispose();
      } else if (mat) {
        mat.dispose();
      }
    });

    this.renderer.dispose();
    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}

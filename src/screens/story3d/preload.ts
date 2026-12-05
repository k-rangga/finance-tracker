import { detectSeason, type WeatherMood } from '../../lib/atmosphere';
import { preloadAtmosphere } from '../../lib/useAtmosphere';
import { CycleStoryScene, resolveDayPhase, type DayPhase, type StorySceneConfig } from './CycleStoryScene';
import { preloadStoryTextures } from './textures';

export interface StoryEnvironmentKey {
  dayPhase: DayPhase;
  weather: WeatherMood;
  isChristmas: boolean;
}

/** Pure helper: derive the boot-time 3D valley environment from local date & weather mood, matching SummaryRituals. */
export function buildPreloadEnvironment(date: Date, weather: WeatherMood): StoryEnvironmentKey {
  const basePhase = resolveDayPhase(date.getHours());
  const dayPhase: DayPhase =
    weather === 'night' ? 'night' : weather === 'sunset' ? 'sunset' : basePhase;
  return {
    dayPhase,
    weather,
    isChristmas: detectSeason(date, weather) === 'christmas',
  };
}

/** Pure helper: determine whether a warm pooled 3D scene can be reused directly without rebuilding. */
export function shouldReusePooledScene(
  pooled: StoryEnvironmentKey | null,
  requested: StoryEnvironmentKey,
): boolean {
  if (!pooled) return false;
  return (
    pooled.dayPhase === requested.dayPhase &&
    pooled.weather === requested.weather &&
    pooled.isChristmas === requested.isChristmas
  );
}

/** Pure helper: defer synchronous WebGL shader compilation during boot on phones / touch devices for smooth loading animations. */
export function shouldDeferPreloadOnDevice(opts: { innerWidth: number; coarsePointer: boolean }): boolean {
  return opts.innerWidth < 760 || opts.coarsePointer;
}

let stagingHost: HTMLDivElement | null = null;
let pooledScene: CycleStoryScene | null = null;
let pooledEnv: StoryEnvironmentKey | null = null;
let preloadPromise: Promise<boolean> | null = null;
let preloaded = false;
let cleanupRegistered = false;

function nextFrame(): Promise<void> {
  return new Promise(resolve => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });
}

function getStagingHost(): HTMLDivElement {
  if (stagingHost && stagingHost.isConnected) return stagingHost;
  const el = document.createElement('div');
  el.setAttribute('aria-hidden', 'true');
  el.dataset.storyStaging = '1';
  // Sized reasonably for fast single-frame GPU shader compilation & PMREM warmup offscreen
  el.style.cssText =
    'position:fixed;left:-9999px;top:0;width:640px;height:400px;overflow:hidden;pointer-events:none;visibility:hidden;opacity:0;';
  document.body.appendChild(el);
  stagingHost = el;
  return el;
}

function registerPageCleanup() {
  if (cleanupRegistered || typeof window === 'undefined') return;
  cleanupRegistered = true;
  window.addEventListener('pagehide', () => {
    disposePreloadedCycleStory();
  });
}

/** True once the 3D Cycle Story scene & shaders have been compiled and warmed up in the pool. */
export function isCycleStoryPreloaded(): boolean {
  return preloaded && pooledScene !== null;
}

/**
 * Pre-build procedural textures, WebGL context, PMREM RoomEnvironment, valley meshes, and
 * compiled GPU shaders during the initial loading screen, then pause the loop at 0% CPU/GPU
 * until the user opens Cycle Story.
 */
export function preloadCycleStory(opts?: { weatherTimeoutMs?: number; force?: boolean }): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  if (preloaded && pooledScene) return Promise.resolve(true);
  if (preloadPromise) return preloadPromise;

  const defer =
    !opts?.force &&
    shouldDeferPreloadOnDevice({
      innerWidth: window.innerWidth,
      coarsePointer: window.matchMedia?.('(pointer: coarse)').matches === true,
    });
  if (defer) {
    // Still fetch live weather quietly without stalling mobile boot on WebGL shader compilation.
    void preloadAtmosphere(opts?.weatherTimeoutMs ?? 420);
    return Promise.resolve(false);
  }

  preloadPromise = (async () => {
    try {
      // 1. Kick off live weather early so the pre-built valley matches actual sky & rain
      const atmosphere = await preloadAtmosphere(opts?.weatherTimeoutMs ?? 420);

      // 2. Yield a frame so the loading screen paints smoothly before texture & WebGL warmup
      await nextFrame();
      preloadStoryTextures();

      // 3. Yield another frame so the boot progress bar & Maxie cursor tracking never hitch
      await nextFrame();
      if (pooledScene) {
        preloaded = true;
        return true;
      }

      const now = new Date();
      const env = buildPreloadEnvironment(now, atmosphere.weather);
      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
      const host = getStagingHost();
      registerPageCleanup();

      const scene = await CycleStoryScene.createAsync(host, {
        zeroDays: 2,
        plantStage: 1,
        plantWilted: false,
        isChristmas: env.isChristmas,
        dayPhase: env.dayPhase,
        weather: env.weather,
        initialChapter: 0,
        reducedMotion,
        paused: true,
      });
      if (!scene) return false;

      pooledScene = scene;
      pooledEnv = env;
      preloaded = true;
      return true;
    } catch {
      // Never block app entry if WebGL is unavailable
      return false;
    } finally {
      preloadPromise = null;
    }
  })();

  return preloadPromise;
}

/**
 * Claim the already-warmed 3D Cycle Story scene for instant frame-0 display, or build a fresh one
 * if the time of day / weather changed since boot.
 */
export function acquireCycleStory(
  container: HTMLElement,
  config: StorySceneConfig,
): CycleStoryScene {
  const requested: StoryEnvironmentKey = {
    dayPhase: config.dayPhase,
    weather: config.weather,
    isChristmas: config.isChristmas,
  };

  if (
    pooledScene &&
    shouldReusePooledScene(pooledEnv, requested) &&
    pooledScene.matchesEnvironment(config.dayPhase, config.weather, config.isChristmas)
  ) {
    const scene = pooledScene;
    scene.attachTo(container, {
      chapter: config.initialChapter,
      zeroDays: config.zeroDays,
      plantStage: config.plantStage,
      plantWilted: config.plantWilted,
      savingsMet: config.savingsMet,
      reducedMotion: config.reducedMotion,
      onPetMaxie: config.onPetMaxie,
      onWorldTap: config.onWorldTap,
      onReady: config.onReady,
    });
    return scene;
  }

  // Environment changed (e.g. crossed from afternoon into night) or preload didn't run yet
  if (pooledScene) {
    pooledScene.dispose();
    pooledScene = null;
    pooledEnv = null;
  }

  registerPageCleanup();
  const fresh = new CycleStoryScene(container, config);
  pooledScene = fresh;
  pooledEnv = requested;
  preloaded = true;
  return fresh;
}

/**
 * Claim a pre-warmed 3D Cycle Story scene immediately, or build one asynchronously across
 * idle animation frames so the page & controls remain 100% responsive during cold loads.
 */
export async function acquireCycleStoryAsync(
  container: HTMLElement,
  config: StorySceneConfig,
  opts?: { signal?: AbortSignal; onProgress?: (progress: number) => void },
): Promise<CycleStoryScene | null> {
  if (preloadPromise) {
    await preloadPromise.catch(() => false);
    if (opts?.signal?.aborted) return null;
  }

  const requested: StoryEnvironmentKey = {
    dayPhase: config.dayPhase,
    weather: config.weather,
    isChristmas: config.isChristmas,
  };

  if (
    pooledScene &&
    shouldReusePooledScene(pooledEnv, requested) &&
    pooledScene.matchesEnvironment(config.dayPhase, config.weather, config.isChristmas)
  ) {
    const scene = pooledScene;
    scene.attachTo(container, {
      chapter: config.initialChapter,
      zeroDays: config.zeroDays,
      plantStage: config.plantStage,
      plantWilted: config.plantWilted,
      savingsMet: config.savingsMet,
      reducedMotion: config.reducedMotion,
      onPetMaxie: config.onPetMaxie,
      onWorldTap: config.onWorldTap,
      onReady: config.onReady,
    });
    opts?.onProgress?.(1);
    return scene;
  }

  if (pooledScene) {
    pooledScene.dispose();
    pooledScene = null;
    pooledEnv = null;
  }

  registerPageCleanup();
  const fresh = await CycleStoryScene.createAsync(container, config, opts);
  if (!fresh || opts?.signal?.aborted) {
    fresh?.dispose();
    return null;
  }

  pooledScene = fresh;
  pooledEnv = requested;
  preloaded = true;
  return fresh;
}

/** Park the active scene back into the hidden offscreen host (paused at 0% CPU/GPU) for instant reopen. */
export function releaseCycleStory(scene: CycleStoryScene): void {
  if (typeof document === 'undefined') {
    scene.dispose();
    return;
  }
  if (scene !== pooledScene) {
    scene.dispose();
    return;
  }
  scene.detachToStaging(getStagingHost());
}

/** Cleanly dispose the pooled WebGL context on page unload. */
export function disposePreloadedCycleStory(): void {
  if (pooledScene) {
    pooledScene.dispose();
    pooledScene = null;
    pooledEnv = null;
    preloaded = false;
  }
  if (stagingHost) {
    stagingHost.remove();
    stagingHost = null;
  }
}

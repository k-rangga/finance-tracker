import { preloadAtmosphere } from '../../lib/useAtmosphere';

/** Pure helper: defer WebGL chunk & shader warmup on phones / touch devices for fast, smooth mobile boot. */
export function shouldDeferPreloadOnDevice(opts: { innerWidth: number; coarsePointer: boolean }): boolean {
  return opts.innerWidth < 760 || opts.coarsePointer;
}

/**
 * Boot-time warmup wrapper that avoids pulling Three.js into the initial bundle on mobile.
 * On desktop it dynamically loads `./preload` and pre-compiles the 3D valley during boot.
 */
export async function preloadCycleStoryLazy(opts?: {
  weatherTimeoutMs?: number;
  force?: boolean;
}): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }

  const defer =
    !opts?.force &&
    shouldDeferPreloadOnDevice({
      innerWidth: window.innerWidth,
      coarsePointer: window.matchMedia?.('(pointer: coarse)').matches === true,
    });

  if (defer) {
    void preloadAtmosphere(opts?.weatherTimeoutMs ?? 420);
    return false;
  }

  const mod = await import('./preload');
  return mod.preloadCycleStory(opts);
}

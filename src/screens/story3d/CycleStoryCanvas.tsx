import { useEffect, useRef, useState, type ReactNode } from 'react';
import s from '../../styles/ui.module.css';
import type { WeatherMood } from '../../lib/atmosphere';
import {
  dayBackdropCss,
  type CycleStoryScene,
  type DayPhase,
  type MaxieReactionType,
  type StoryWorldTapKind,
} from './CycleStoryScene';
import { acquireCycleStoryAsync, isCycleStoryPreloaded, releaseCycleStory } from './preload';

export interface CycleStoryCanvasProps {
  chapter: number;
  dayPhase: DayPhase;
  weather: WeatherMood;
  zeroDays: number;
  plantStage: number;
  plantWilted: boolean;
  isChristmas: boolean;
  savingsMet?: boolean;
  reactionSeq: number;
  treatSeq?: number;
  resetCamSeq: number;
  loadingLabel?: string;
  onPetMaxie?: (reaction: MaxieReactionType) => void;
  onWorldTap?: (kind: StoryWorldTapKind) => void;
  fallback?: ReactNode;
  className?: string;
}

/**
 * Stable React wrapper around CycleStoryScene.
 * Claims the pre-warmed 3D scene immediately or initializes it progressively across animation frames
 * so UI controls (Close, Next/Back, Hide card, Escape) remain 100% responsive from frame 0.
 */
export function CycleStoryCanvas({
  chapter,
  dayPhase,
  weather,
  zeroDays,
  plantStage,
  plantWilted,
  isChristmas,
  savingsMet = false,
  reactionSeq,
  treatSeq = 0,
  resetCamSeq,
  loadingLabel = 'Preparing Maxie’s valley…',
  onPetMaxie,
  onWorldTap,
  fallback,
  className,
}: CycleStoryCanvasProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<CycleStoryScene | null>(null);
  const [ready, setReady] = useState(() => isCycleStoryPreloaded());
  const [progress, setProgress] = useState(() => (isCycleStoryPreloaded() ? 1 : 0.08));
  const [webglFailed, setWebglFailed] = useState(false);
  const onPetRef = useRef(onPetMaxie);
  onPetRef.current = onPetMaxie;
  const onWorldTapRef = useRef(onWorldTap);
  onWorldTapRef.current = onWorldTap;

  const initialRef = useRef({ chapter, dayPhase, weather, zeroDays, plantStage, plantWilted, isChristmas, savingsMet });
  const latestPropsRef = useRef({ chapter, zeroDays, plantStage, plantWilted, savingsMet });
  latestPropsRef.current = { chapter, zeroDays, plantStage, plantWilted, savingsMet };
  const prevReactionRef = useRef(reactionSeq);
  const prevTreatRef = useRef(treatSeq);
  const prevResetRef = useRef(resetCamSeq);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    let cancelled = false;
    let frameId: number | null = null;
    let canvasEl: HTMLCanvasElement | null = null;
    const ac = new AbortController();

    const handleContextLost = (e: Event) => {
      e.preventDefault?.();
      if (!cancelled) setWebglFailed(true);
    };

    const mountScene = async () => {
      if (cancelled || !mountRef.current) return;
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

      try {
        const init = initialRef.current;
        const controller = await acquireCycleStoryAsync(
          mountRef.current,
          {
            zeroDays: init.zeroDays,
            plantStage: init.plantStage,
            plantWilted: init.plantWilted,
            isChristmas: init.isChristmas,
            dayPhase: init.dayPhase,
            weather: init.weather,
            initialChapter: init.chapter,
            savingsMet: init.savingsMet,
            reducedMotion,
            onPetMaxie: reaction => onPetRef.current?.(reaction),
            onWorldTap: kind => onWorldTapRef.current?.(kind),
            onReady: () => {
              if (!cancelled) setReady(true);
            },
          },
          {
            signal: ac.signal,
            onProgress: p => {
              if (!cancelled) setProgress(p);
            },
          },
        );
        if (!controller || cancelled) return;
        sceneRef.current = controller;
        const latest = latestPropsRef.current;
        controller.syncDynamicProps({
          zeroDays: latest.zeroDays,
          plantStage: latest.plantStage,
          plantWilted: latest.plantWilted,
          savingsMet: latest.savingsMet,
        });
        if (latest.chapter !== init.chapter) {
          controller.setChapter(latest.chapter);
        }
        canvasEl = mountRef.current.querySelector('canvas');
        canvasEl?.addEventListener('webglcontextlost', handleContextLost);
        setReady(true);
      } catch {
        if (!cancelled) setWebglFailed(true);
      }
    };

    // If already pre-warmed during boot, attach synchronously on frame 0 for zero lag;
    // otherwise yield 1 frame so the sky backdrop & Close button paint cleanly before incremental init starts.
    if (isCycleStoryPreloaded()) {
      void mountScene();
    } else {
      frameId = requestAnimationFrame(() => {
        void mountScene();
      });
    }

    return () => {
      cancelled = true;
      ac.abort();
      if (frameId !== null) cancelAnimationFrame(frameId);
      canvasEl?.removeEventListener('webglcontextlost', handleContextLost);
      if (sceneRef.current) {
        releaseCycleStory(sceneRef.current);
        sceneRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    sceneRef.current?.syncDynamicProps({ zeroDays, plantStage, plantWilted, savingsMet });
  }, [zeroDays, plantStage, plantWilted, savingsMet]);

  useEffect(() => {
    sceneRef.current?.setChapter(chapter);
  }, [chapter]);

  useEffect(() => {
    if (reactionSeq !== prevReactionRef.current) {
      prevReactionRef.current = reactionSeq;
      sceneRef.current?.triggerReaction();
    }
  }, [reactionSeq]);

  useEffect(() => {
    if (treatSeq !== prevTreatRef.current) {
      prevTreatRef.current = treatSeq;
      sceneRef.current?.tossTreat();
    }
  }, [treatSeq]);

  useEffect(() => {
    if (resetCamSeq !== prevResetRef.current) {
      prevResetRef.current = resetCamSeq;
      sceneRef.current?.resetCamera();
    }
  }, [resetCamSeq]);

  return (
    <div
      className={className}
      style={{ background: dayBackdropCss(dayPhase) }}
      aria-label="Interactive 3D scene of Maxie's cycle valley"
    >
      {webglFailed && fallback ? (
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'grid',
            placeItems: 'center',
            padding: '24px',
          }}
        >
          <div style={{ width: 'min(380px, 90vw)', opacity: 0.96 }}>{fallback}</div>
        </div>
      ) : (
        <>
          <div
            ref={mountRef}
            style={{
              width: '100%',
              height: '100%',
              opacity: ready ? 1 : 0,
              transition: 'opacity 180ms ease-out',
            }}
          />
          {!ready && (
            <div className={s.storyLoadingWrap} role="status" aria-live="polite">
              <div className={s.storyLoadingPill}>
                <span className={s.storyLoadingSpinner} aria-hidden="true" />
                <div className={s.storyLoadingMeta}>
                  <span className={s.storyLoadingText}>{loadingLabel}</span>
                  <div className={s.storyLoadingTrack} aria-hidden="true">
                    <div
                      className={s.storyLoadingFill}
                      style={{ transform: `scaleX(${Math.max(0.08, Math.min(1, progress))})` }}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

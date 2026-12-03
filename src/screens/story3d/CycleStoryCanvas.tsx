import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { WeatherMood } from '../../lib/atmosphere';
import {
  dayBackdropCss,
  type CycleStoryScene,
  type DayPhase,
  type MaxieReactionType,
  type StoryWorldTapKind,
} from './CycleStoryScene';
import { acquireCycleStory, isCycleStoryPreloaded, releaseCycleStory } from './preload';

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
  onPetMaxie?: (reaction: MaxieReactionType) => void;
  onWorldTap?: (kind: StoryWorldTapKind) => void;
  fallback?: ReactNode;
  className?: string;
}

/**
 * Stable React wrapper around CycleStoryScene.
 * Claims the pre-warmed 3D scene compiled during the boot loading screen for instant zero-lag opening,
 * parks it paused (0% CPU/GPU) when closed, and falls back smoothly if WebGL is unavailable or lost.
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
  onPetMaxie,
  onWorldTap,
  fallback,
  className,
}: CycleStoryCanvasProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<CycleStoryScene | null>(null);
  const [ready, setReady] = useState(() => isCycleStoryPreloaded());
  const [webglFailed, setWebglFailed] = useState(false);
  const onPetRef = useRef(onPetMaxie);
  onPetRef.current = onPetMaxie;
  const onWorldTapRef = useRef(onWorldTap);
  onWorldTapRef.current = onWorldTap;

  const initialRef = useRef({ chapter, dayPhase, weather, zeroDays, plantStage, plantWilted, isChristmas, savingsMet });
  const prevReactionRef = useRef(reactionSeq);
  const prevTreatRef = useRef(treatSeq);
  const prevResetRef = useRef(resetCamSeq);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    let cancelled = false;
    let frameId: number | null = null;
    let canvasEl: HTMLCanvasElement | null = null;

    const handleContextLost = (e: Event) => {
      e.preventDefault?.();
      if (!cancelled) setWebglFailed(true);
    };

    const mountScene = () => {
      if (cancelled || !mountRef.current) return;
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

      try {
        const init = initialRef.current;
        const controller = acquireCycleStory(mountRef.current, {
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
        });
        sceneRef.current = controller;
        canvasEl = mountRef.current.querySelector('canvas');
        canvasEl?.addEventListener('webglcontextlost', handleContextLost);
      } catch {
        if (!cancelled) setWebglFailed(true);
      }
    };

    // If already pre-warmed during boot, attach synchronously on frame 0 for zero lag;
    // otherwise yield 1 frame so the sky backdrop paints before cold WebGL init.
    if (isCycleStoryPreloaded()) {
      mountScene();
    } else {
      frameId = requestAnimationFrame(mountScene);
    }

    return () => {
      cancelled = true;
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
        <div
          ref={mountRef}
          style={{
            width: '100%',
            height: '100%',
            opacity: ready ? 1 : 0,
            transition: 'opacity 180ms ease-out',
          }}
        />
      )}
    </div>
  );
}

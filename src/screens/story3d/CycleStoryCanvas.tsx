import { useEffect, useRef, useState } from 'react';
import type { WeatherMood } from '../../lib/atmosphere';
import { dayBackdropCss, type CycleStoryScene, type DayPhase, type MaxieReactionType } from './CycleStoryScene';
import { acquireCycleStory, isCycleStoryPreloaded, releaseCycleStory } from './preload';

export interface CycleStoryCanvasProps {
  chapter: number;
  dayPhase: DayPhase;
  weather: WeatherMood;
  zeroDays: number;
  plantStage: number;
  plantWilted: boolean;
  isChristmas: boolean;
  reactionSeq: number;
  treatSeq?: number;
  resetCamSeq: number;
  onPetMaxie?: (reaction: MaxieReactionType) => void;
  className?: string;
}

/**
 * Stable React wrapper around CycleStoryScene.
 * Claims the pre-warmed 3D scene compiled during the boot loading screen for instant zero-lag opening,
 * and parks it paused (0% CPU/GPU) when closed so reopening is also instantaneous.
 */
export function CycleStoryCanvas({
  chapter,
  dayPhase,
  weather,
  zeroDays,
  plantStage,
  plantWilted,
  isChristmas,
  reactionSeq,
  treatSeq = 0,
  resetCamSeq,
  onPetMaxie,
  className,
}: CycleStoryCanvasProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<CycleStoryScene | null>(null);
  const [ready, setReady] = useState(() => isCycleStoryPreloaded());
  const onPetRef = useRef(onPetMaxie);
  onPetRef.current = onPetMaxie;

  const initialRef = useRef({ chapter, dayPhase, weather, zeroDays, plantStage, plantWilted, isChristmas });
  const prevReactionRef = useRef(reactionSeq);
  const prevTreatRef = useRef(treatSeq);
  const prevResetRef = useRef(resetCamSeq);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    let cancelled = false;
    let frameId: number | null = null;

    const mountScene = () => {
      if (cancelled || !mountRef.current) return;
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

      const init = initialRef.current;
      const controller = acquireCycleStory(mountRef.current, {
        zeroDays: init.zeroDays,
        plantStage: init.plantStage,
        plantWilted: init.plantWilted,
        isChristmas: init.isChristmas,
        dayPhase: init.dayPhase,
        weather: init.weather,
        initialChapter: init.chapter,
        reducedMotion,
        onPetMaxie: reaction => onPetRef.current?.(reaction),
        onReady: () => {
          if (!cancelled) setReady(true);
        },
      });
      sceneRef.current = controller;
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
      if (sceneRef.current) {
        releaseCycleStory(sceneRef.current);
        sceneRef.current = null;
      }
    };
  }, []);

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
      <div
        ref={mountRef}
        style={{
          width: '100%',
          height: '100%',
          opacity: ready ? 1 : 0,
          transition: 'opacity 180ms ease-out',
        }}
      />
    </div>
  );
}

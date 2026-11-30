import { useEffect, useRef, useState } from 'react';
import type { WeatherMood } from '../../lib/atmosphere';
import { CycleStoryScene, dayBackdropCss, type DayPhase, type MaxieReactionType } from './CycleStoryScene';

export interface CycleStoryCanvasProps {
  chapter: number;
  dayPhase: DayPhase;
  weather: WeatherMood;
  zeroDays: number;
  plantStage: number;
  plantWilted: boolean;
  isChristmas: boolean;
  reactionSeq: number;
  resetCamSeq: number;
  onPetMaxie?: (reaction: MaxieReactionType) => void;
  className?: string;
}

/**
 * Stable React wrapper around CycleStoryScene.
 * Paints a matching warm sky backdrop immediately on frame 0 so the modal opens with zero lag,
 * then initializes WebGL on the next animation frame and fades the live 3D scene in smoothly.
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
  resetCamSeq,
  onPetMaxie,
  className,
}: CycleStoryCanvasProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<CycleStoryScene | null>(null);
  const [ready, setReady] = useState(false);
  const onPetRef = useRef(onPetMaxie);
  onPetRef.current = onPetMaxie;

  const initialRef = useRef({ chapter, dayPhase, weather, zeroDays, plantStage, plantWilted, isChristmas });
  const prevReactionRef = useRef(reactionSeq);
  const prevResetRef = useRef(resetCamSeq);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    let cancelled = false;

    const frameId = requestAnimationFrame(() => {
      if (cancelled || !mountRef.current) return;
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

      const init = initialRef.current;
      const controller = new CycleStoryScene(mountRef.current, {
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
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(frameId);
      sceneRef.current?.dispose();
      sceneRef.current = null;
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
          transition: 'opacity 260ms ease-out',
        }}
      />
    </div>
  );
}

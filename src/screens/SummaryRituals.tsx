import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type TouchEvent as ReactTouchEvent } from 'react';
import s from '../styles/ui.module.css';
import { IC, Icon } from '../components/Icon';
import { StoryLoadingOverlay } from '../components/LoadingPrimitives';
import { Logo } from '../components/Logo';
import { categoryByName, SAVINGS_TARGET_PCT } from '../data/categories';
import { isEverydaySpend, type Budget, type TxView } from '../lib/budget';
import type { Cycle } from '../lib/cycle';
import { dayLabel, dayMonth, tidyName, toISO } from '../lib/format';
import { detectSeason, weatherFromWmo, type SeasonVibe, type WeatherMood } from '../lib/atmosphere';
import { useLiveAtmosphere } from '../lib/useAtmosphere';
import { useSettings } from '../lib/settings';
import { storage } from '../lib/storage';
import { haptic } from '../lib/haptics';
import {
  buildShareableFlexSummary,
  IMPULSE_TRIGGERS,
  type ImpulseTrigger,
  type JoyVote,
  type WealthSnapshot,
} from '../lib/wealth';
import { dayBackdropCss, resolveDayPhase } from './story3d/dayPhase';
import type { MaxieReactionType, StoryWorldTapKind } from './story3d/CycleStoryScene';
import { ValleyAmbientAudio } from './story3d/ambientAudio';

const LazyCycleStoryCanvas = lazy(() =>
  import('./story3d/CycleStoryCanvas').then(m => ({ default: m.CycleStoryCanvas })),
);

export type VignetteScene = 'payday' | 'bloom' | 'cozy' | 'rain' | 'steady';
export type PlantStage = 0 | 1 | 2 | 3 | 4;

export type ResolvedVignette = {
  scene: VignetteScene;
  weather: WeatherMood;
  season: SeasonVibe;
  /** 0 = fresh seedling, 1 = sprout, 2 = leafy sapling, 3 = lush canopy, 4 = full bloom. */
  plantStage: PlantStage;
  /** True when spending has drifted well past the cycle plan so leaves soften gently. */
  plantWilted: boolean;
  /** Warm human-readable label with real weather, time of day, and date (no middle dots). */
  label: string;
  sub: string;
  isChristmas: boolean;
};

function timeOfDayWord(hour: number): 'morning' | 'afternoon' | 'evening' | 'night' {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 21) return 'evening';
  return 'night';
}

function weatherPhrase(weather: WeatherMood, tod: 'morning' | 'afternoon' | 'evening' | 'night', isChristmas: boolean): string {
  if (isChristmas) {
    if (tod === 'morning') return 'Festive morning';
    if (tod === 'afternoon') return 'Festive afternoon';
    if (tod === 'evening') return 'Festive evening';
    return 'Cozy holiday night';
  }
  if (weather === 'storm') return tod === 'night' ? 'Stormy night' : `Stormy ${tod}`;
  if (weather === 'rain') return tod === 'night' ? 'Rainy night' : `Rainy ${tod}`;
  if (weather === 'sunset') return 'Golden evening';
  if (weather === 'cloudy') return tod === 'night' ? 'Quiet cloudy night' : `Soft cloudy ${tod}`;
  if (weather === 'night' || tod === 'night') return 'Clear quiet night';
  if (tod === 'morning') return 'Bright clear morning';
  if (tod === 'afternoon') return 'Clear afternoon';
  return 'Clear evening';
}

/**
 * Determine Maxie's living window scene, live date/time label, seasonal hat, and growing plant stage
 * from your real cycle plan, current clock, and weather.
 */
export function resolveVignetteScene({
  cycle,
  budget: b,
  target,
  streak,
  todaySpend,
  now = new Date(),
  weather,
  season,
}: {
  cycle: Cycle;
  budget: Budget;
  target: number;
  streak: number;
  todaySpend: number;
  now?: Date;
  weather?: WeatherMood;
  season?: SeasonVibe;
}): ResolvedVignette {
  const hour = now.getHours();
  const tod = timeOfDayWord(hour);
  const resolvedWeather: WeatherMood = weather ?? weatherFromWmo(null, hour);
  const resolvedSeason: SeasonVibe = season ?? detectSeason(now, resolvedWeather);
  const isChristmas = resolvedSeason === 'christmas';
  const dateText = dayLabel(now);

  const left = b.budget - b.spent - b.fixedDue;
  const elapsed = Math.min(1, cycle.dayN / Math.max(1, cycle.cycleDays));
  const projRatio = b.budget > 0 ? b.projTotal / b.budget : 0;
  const goalHit = target > 0 && b.saved >= target;
  const plantWilted = left < 0 || (b.budget > 0 && projRatio > 1.08);

  // Plant growth follows how steadily your cycle plan is flourishing through the month.
  let growthScore = elapsed;
  if (goalHit) growthScore += 0.28;
  else if (b.budget > 0 && projRatio > 0 && projRatio <= 0.94) growthScore += 0.14;
  if (streak >= 4) growthScore += 0.1;
  if (plantWilted) growthScore = Math.max(0.15, growthScore - 0.18);

  const plantStage: PlantStage =
    goalHit && !plantWilted
      ? 4
      : growthScore >= 0.82 && !plantWilted
        ? 4
        : growthScore >= 0.58
          ? 3
          : growthScore >= 0.34
            ? 2
            : growthScore >= 0.14
              ? 1
              : 0;

  let scene: VignetteScene = 'steady';
  let sub = 'Steady skies and comfortable room ahead.';
  if (cycle.dayN === 1) {
    scene = 'payday';
    sub = 'Fresh sunlight across a clean cycle.';
  } else if (resolvedWeather === 'rain' || resolvedWeather === 'storm' || left < 0) {
    scene = 'rain';
    sub = left < 0 ? 'Cozy indoors while we ease things back gently.' : 'Soft rain outside, warm and calm inside.';
  } else if (goalHit) {
    scene = 'bloom';
    sub = `Your windowsill plant is in bloom with ${Math.round(b.savedPct)}% saved.`;
  } else if (streak >= 3 || todaySpend === 0) {
    scene = 'cozy';
    sub = streak >= 3 ? `${streak} calm days in a row.` : 'Quiet zero-spend day so far.';
  }

  const lead = cycle.dayN === 1 ? (tod === 'morning' ? 'Payday morning' : `Payday ${tod}`) : weatherPhrase(resolvedWeather, tod, isChristmas);
  const label = `${lead}, ${dateText}`;

  return {
    scene,
    weather: resolvedWeather,
    season: resolvedSeason,
    plantStage,
    plantWilted,
    label,
    sub,
    isChristmas,
  };
}

/** Multi-stage ceramic potted plant that keeps growing smoothly with your cycle plan. */
function GrowingPlantSvg({ stage, wilted }: { stage: PlantStage; wilted: boolean }) {
  const leafColor = wilted ? 'var(--amber)' : 'var(--good)';
  const leafSoft = wilted ? 'color-mix(in srgb, var(--amber) 72%, var(--surface))' : 'color-mix(in srgb, var(--good) 76%, var(--surface))';
  const droop = wilted ? 4 : 0;

  return (
    <g aria-hidden="true">
      {/* Warm terracotta ceramic planter */}
      <path d="M135 46 H153 L150 57 H138 Z" fill="var(--clay)" opacity="0.92" />
      <rect x="133.5" y="44.2" width="21" height="2.6" rx="1.2" fill="color-mix(in srgb, var(--clay) 82%, #fff 18%)" />
      {/* Rich soil mound */}
      <ellipse cx="144" cy="44.4" rx="7.5" ry="1.3" fill="var(--ink-muted)" opacity="0.45" />

      {/* Stage 0: fresh tiny twin seedling */}
      {stage === 0 && (
        <g>
          <path d={`M144 44 Q144 ${39 + droop * 0.4} 144 ${37 + droop * 0.5}`} fill="none" stroke={leafColor} strokeWidth="1.6" strokeLinecap="round" />
          <ellipse cx="140.5" cy={37 + droop * 0.6} rx="3.2" ry="1.7" transform={`rotate(${wilted ? 12 : -22} 140.5 ${37 + droop * 0.6})`} fill={leafColor} />
          <ellipse cx="147.5" cy={36.5 + droop * 0.6} rx="3.2" ry="1.7" transform={`rotate(${wilted ? -12 : 22} 147.5 ${36.5 + droop * 0.6})`} fill={leafSoft} />
        </g>
      )}

      {/* Stage 1: tender unfurling sprout */}
      {stage === 1 && (
        <g>
          <path d={`M144 44 Q143.5 36 ${138.5} ${32 + droop * 0.6}`} fill="none" stroke={leafColor} strokeWidth="1.6" strokeLinecap="round" />
          <path d={`M144 44 Q144.5 35 ${149.5} ${31 + droop * 0.6}`} fill="none" stroke={leafColor} strokeWidth="1.6" strokeLinecap="round" />
          <ellipse cx="137.5" cy={31.5 + droop * 0.7} rx="4.2" ry="2.1" transform={`rotate(${wilted ? 16 : -24} 137.5 ${31.5 + droop * 0.7})`} fill={leafColor} />
          <ellipse cx="150.5" cy={30.5 + droop * 0.7} rx="4.2" ry="2.1" transform={`rotate(${wilted ? -16 : 24} 150.5 ${30.5 + droop * 0.7})`} fill={leafSoft} />
          <ellipse cx="144" cy={34 + droop * 0.5} rx="2.4" ry="3.6" fill={leafColor} opacity="0.88" />
        </g>
      )}

      {/* Stage 2: leafy sapling */}
      {stage === 2 && (
        <g>
          <path d={`M144 44 Q143 34 136 ${28 + droop * 0.7}`} fill="none" stroke={leafColor} strokeWidth="1.7" strokeLinecap="round" />
          <path d={`M144 44 Q145 33 152 ${27 + droop * 0.7}`} fill="none" stroke={leafColor} strokeWidth="1.7" strokeLinecap="round" />
          <path d={`M144 44 Q144 33 144 ${25 + droop * 0.5}`} fill="none" stroke={leafColor} strokeWidth="1.5" strokeLinecap="round" />
          <ellipse cx="135" cy={28 + droop * 0.8} rx="4.8" ry="2.4" transform={`rotate(${wilted ? 18 : -26} 135 ${28 + droop * 0.8})`} fill={leafColor} />
          <ellipse cx="153" cy={27 + droop * 0.8} rx="4.8" ry="2.4" transform={`rotate(${wilted ? -18 : 26} 153 ${27 + droop * 0.8})`} fill={leafColor} />
          <ellipse cx="139" cy={35 + droop * 0.5} rx="3.8" ry="1.9" transform={`rotate(${wilted ? 12 : -18} 139 ${35 + droop * 0.5})`} fill={leafSoft} />
          <ellipse cx="149" cy={34.5 + droop * 0.5} rx="3.8" ry="1.9" transform={`rotate(${wilted ? -12 : 18} 149 ${34.5 + droop * 0.5})`} fill={leafSoft} />
          <ellipse cx="144" cy={24.5 + droop * 0.6} rx="3" ry="4.4" fill={leafSoft} />
        </g>
      )}

      {/* Stage 3 & 4: lush botanical canopy (+ warm blossoms at stage 4) */}
      {stage >= 3 && (
        <g>
          <path d={`M144 44 Q142 32 133 ${25 + droop * 0.7}`} fill="none" stroke={leafColor} strokeWidth="1.8" strokeLinecap="round" />
          <path d={`M144 44 Q146 31 155 ${24 + droop * 0.7}`} fill="none" stroke={leafColor} strokeWidth="1.8" strokeLinecap="round" />
          <path d={`M144 44 Q144 31 144 ${21 + droop * 0.5}`} fill="none" stroke={leafColor} strokeWidth="1.7" strokeLinecap="round" />
          {/* Lower foliage */}
          <ellipse cx="136.5" cy={35 + droop * 0.6} rx="4.6" ry="2.2" transform={`rotate(${wilted ? 16 : -20} 136.5 ${35 + droop * 0.6})`} fill={leafSoft} />
          <ellipse cx="151.5" cy={34.5 + droop * 0.6} rx="4.6" ry="2.2" transform={`rotate(${wilted ? -16 : 20} 151.5 ${34.5 + droop * 0.6})`} fill={leafSoft} />
          {/* Mid canopy */}
          <ellipse cx="132.5" cy={25 + droop * 0.8} rx="5.4" ry="2.7" transform={`rotate(${wilted ? 18 : -28} 132.5 ${25 + droop * 0.8})`} fill={leafColor} />
          <ellipse cx="155.5" cy={24 + droop * 0.8} rx="5.4" ry="2.7" transform={`rotate(${wilted ? -18 : 28} 155.5 ${24 + droop * 0.8})`} fill={leafColor} />
          {/* Crown leaves */}
          <ellipse cx="139.5" cy={21 + droop * 0.5} rx="4.2" ry="2.2" transform={`rotate(${wilted ? 10 : -36} 139.5 ${21 + droop * 0.5})`} fill={leafSoft} />
          <ellipse cx="148.5" cy={21 + droop * 0.5} rx="4.2" ry="2.2" transform={`rotate(${wilted ? -10 : 36} 148.5 ${21 + droop * 0.5})`} fill={leafSoft} />
          <ellipse cx="144" cy={19.5 + droop * 0.5} rx="3.1" ry="4.5" fill={leafColor} />
          {/* Tiny golden buds on stage 3 */}
          {stage === 3 && !wilted && (
            <>
              <circle cx="144" cy="14.5" r="2.1" fill="var(--amber)" opacity="0.88" />
              <circle cx="137" cy="18.5" r="1.4" fill="var(--amber)" opacity="0.72" />
            </>
          )}
          {/* Warm full blossoms on stage 4 */}
          {stage === 4 && !wilted && (
            <g>
              <circle cx="144" cy="14" r="3.6" fill="var(--amber)" />
              <circle cx="144" cy="14" r="1.5" fill="var(--surface)" />
              <circle cx="134.5" cy="20" r="2.4" fill="var(--clay)" opacity="0.92" />
              <circle cx="134.5" cy="20" r="1" fill="var(--surface)" />
              <circle cx="153.5" cy="19.5" r="2.4" fill="var(--amber)" opacity="0.92" />
              <circle cx="153.5" cy="19.5" r="1" fill="var(--surface)" />
            </g>
          )}
        </g>
      )}
    </g>
  );
}

/** Minimalist ceramic/editorial window illustration (180×76 viewBox) adapting cleanly to weather, clock, Christmas, and plant growth. */
export function VignetteSvg({
  scene,
  weather = 'sunny',
  plantStage = 2,
  plantWilted = false,
  isChristmas = false,
}: {
  scene: VignetteScene;
  weather?: WeatherMood;
  plantStage?: PlantStage;
  plantWilted?: boolean;
  isChristmas?: boolean;
}) {
  const isNight = weather === 'night';
  const isRain = weather === 'rain' || weather === 'storm';
  const isSunset = weather === 'sunset';
  const isCloudy = weather === 'cloudy';
  const showWarmGlow = isNight || isRain || scene === 'cozy';

  const windowSky = isNight
    ? 'color-mix(in srgb, var(--sky) 24%, var(--surface-200))'
    : isRain
      ? 'var(--sky-soft)'
      : isSunset
        ? 'color-mix(in srgb, var(--clay) 24%, var(--amber-tint))'
        : scene === 'payday'
          ? 'var(--amber-tint)'
          : scene === 'bloom'
            ? 'var(--good-soft)'
            : 'var(--surface)';

  return (
    <svg viewBox="0 0 180 76" className={s.vigSvg}>
      {/* Soft room backdrop */}
      <rect x="0" y="0" width="180" height="76" rx="12" fill="var(--bg)" />
      {/* Subtle warm indoor lantern aura in evening / rain / cozy scenes */}
      {showWarmGlow && <ellipse cx="105" cy="46" rx="58" ry="26" fill="var(--amber)" opacity="0.08" />}

      {/* Arched window */}
      <path d="M16 58 V28 A26 24 0 0 1 68 28 V58 Z" fill={windowSky} stroke="var(--border-strong)" strokeWidth="1.4" />
      {/* Window pane crossbars */}
      <line x1="42" y1="6" x2="42" y2="58" stroke="var(--border)" strokeWidth="1.1" />
      <line x1="16" y1="35" x2="68" y2="35" stroke="var(--border)" strokeWidth="1.1" />

      {/* Outside-window live weather & time of day */}
      {isNight && (
        <g>
          {/* Crescent moon */}
          <path d="M35 19 A7 7 0 1 0 43 29 A5.4 5.4 0 1 1 35 19 Z" fill="var(--amber)" opacity="0.88" />
          {/* Gentle vector stars */}
          <circle cx="53" cy="20" r="1.1" fill="var(--amber)" opacity="0.78" />
          <circle cx="25" cy="29" r="0.9" fill="var(--amber)" opacity="0.6" />
          <circle cx="56" cy="41" r="1" fill="var(--amber)" opacity="0.55" />
        </g>
      )}
      {isSunset && (
        <g>
          <circle cx="42" cy="43" r="9.5" fill="var(--clay)" opacity="0.72" />
          <path d="M22 48 H62" stroke="var(--amber)" strokeWidth="1.3" strokeLinecap="round" opacity="0.65" />
        </g>
      )}
      {!isNight && !isSunset && !isRain && !isCloudy && (
        <g>
          <circle cx="42" cy="28" r="8.5" fill="var(--amber)" opacity="0.82" />
          <path d="M42 14v2.6M29 19l2 2M55 19l-2 2M26 28h2.6M55.4 28h2.6" stroke="var(--amber)" strokeWidth="1.4" strokeLinecap="round" opacity="0.7" />
        </g>
      )}
      {isCloudy && (
        <g opacity="0.7" className={s.vigDrift}>
          <path d="M22 25 Q27 19 33 23 Q37 19 42 25 Z" fill="var(--category-9)" opacity="0.52" />
          <path d="M44 31 Q49 26 54 29 Q58 26 62 31 Z" fill="var(--category-9)" opacity="0.42" />
        </g>
      )}
      {isRain && (
        <g stroke="var(--sky)" strokeWidth="1.3" strokeLinecap="round" opacity="0.78" className={s.vigRain}>
          <line x1="27" y1="18" x2="23" y2="27" />
          <line x1="39" y1="14" x2="35" y2="24" />
          <line x1="53" y1="19" x2="49" y2="29" />
          <line x1="32" y1="39" x2="28" y2="49" />
          <line x1="49" y1="40" x2="45" y2="50" />
        </g>
      )}
      {/* Gentle drifting snowflakes in the window during Christmas season */}
      {isChristmas && (
        <g fill="#f7f4ec" opacity="0.82">
          <circle cx="26" cy="21" r="1.2" />
          <circle cx="51" cy="27" r="1.1" />
          <circle cx="34" cy="43" r="1.3" />
          <circle cx="56" cy="47" r="1" />
        </g>
      )}

      {/* Windowsill & shelf */}
      <rect x="11" y="57" width="158" height="4" rx="2" fill="var(--border-strong)" opacity="0.65" />

      {/* Cozy steaming mug on the left sill when evening, rain, or calm streak */}
      {showWarmGlow && (
        <g aria-hidden="true">
          <rect x="112" y="48.5" width="9.5" height="8.5" rx="2.2" fill="var(--surface)" stroke="var(--clay)" strokeWidth="1.3" />
          <path d="M121.5 50.5 H123 A1.7 1.7 0 0 1 123 54.5 H121.5" fill="none" stroke="var(--clay)" strokeWidth="1.2" />
          <path d="M115.5 46 Q116.8 43.8 115.5 42 M118.4 46 Q119.7 43.8 118.4 42" fill="none" stroke="var(--ink-muted)" strokeWidth="1" strokeLinecap="round" className={s.bootSteam} />
        </g>
      )}

      {/* Always-visible growing potted plant tied to your current cycle plan */}
      <GrowingPlantSvg stage={plantStage} wilted={plantWilted} />

      {/* Calm sitting Siberian Husky Maxie on the windowsill */}
      <g transform="translate(72 26)">
        {/* Thick curled husky plume tail */}
        <path d="M27 29 Q37 26 35 18 Q33 14 28 19" fill="none" stroke="#4F5A67" strokeWidth="4.2" strokeLinecap="round" />
        <path d="M28 28 Q35 25 34 19.5" fill="none" stroke="#F4F0E8" strokeWidth="2" strokeLinecap="round" />
        {/* Sturdy husky body */}
        <path d="M11 31 C9.5 22 13 15 20.5 14 C28 15 30 22 28.5 31 Z" fill="#4F5A67" />
        <path d="M15.5 31 C15 24 17 19 20.5 18.5 C24 19 25.5 24 24.5 31 Z" fill="#F4F0E8" />
        {/* Warm terracotta collar (festive evergreen trim in Christmas season) */}
        <path d="M15 19.5 Q20.5 22 26 19.5" fill="none" stroke={isChristmas ? '#c0463b' : 'var(--clay)'} strokeWidth="2.1" strokeLinecap="round" />
        {/* Husky head */}
        <path d="M13.5 14 L15 5.5 L19.5 10.5 Q21.5 9.8 23.5 10.5 L28 5.5 L29.5 14 L31 16.5 L28.5 18.2 C27.2 21 24.2 22.2 21.5 22.2 C18.8 22.2 15.8 21 14.5 18.2 L12 16.5 Z" fill="#4F5A67" />
        <path d="M16 8 L15.4 12.2 L18.2 11 Z M27 8 L27.6 12.2 L24.8 11 Z" fill="#F4F0E8" />
        <path d="M21.5 11.4 L22.5 14.6 C24.8 14.2 27.6 15.6 27.6 18.2 C27 20.6 24.4 21.8 21.5 21.8 C18.6 21.8 16 20.6 15.4 18.2 C15.4 15.6 18.2 14.2 20.5 14.6 Z" fill="#F4F0E8" />
        {/* White husky brow pips */}
        <circle cx="18.6" cy="13.5" r="0.85" fill="#F4F0E8" />
        <circle cx="24.4" cy="13.5" r="0.85" fill="#F4F0E8" />
        {/* Ice-blue eyes & dark nose */}
        <circle cx="18.8" cy="16.2" r="1.15" fill="#7AC7EE" />
        <circle cx="24.2" cy="16.2" r="1.15" fill="#7AC7EE" />
        <circle cx="18.8" cy="16.2" r="0.55" fill="#1F252C" />
        <circle cx="24.2" cy="16.2" r="0.55" fill="#1F252C" />
        <ellipse cx="21.5" cy="18.4" rx="1.5" ry="1.05" fill="#1F252C" />
        {/* Cozy vector Santa hat during Christmas season (Dec 11–25) */}
        {isChristmas && (
          <g>
            <path d="M14.2 10.6 C15.4 3.4 22.2 0.8 29.8 4.4 C31.4 5.2 31.8 7 30.8 8.4 C28.2 6.8 25.8 7.6 26.8 10.4 Z" fill="#c0463b" />
            <rect x="13.4" y="9.2" width="15.2" height="3.2" rx="1.6" fill="#f7f4ec" />
            <circle cx="31.3" cy="8.2" r="2.2" fill="#f7f4ec" />
          </g>
        )}
      </g>
    </svg>
  );
}

/**
 * "Story of Your Cycle" — a full-bleed interactive 3D Three.js alpine valley experience with articulated
 * Siberian Husky Maxie gliding across 4 living chapters (Morning Pine Ridge, Mirror Lake Pier,
 * Twilight Campfire, and Golden Meadow) paired with a collapsible bottom story dock.
 */
export function CycleStoryModal({
  cycle,
  budget: b,
  wealth,
  pyfStreak,
  open,
  onClose,
}: {
  cycle: Cycle;
  budget: Budget;
  wealth?: WealthSnapshot;
  pyfStreak?: number;
  open: boolean;
  onClose: () => void;
}) {
  const { short, full, settings, update, ofIncome } = useSettings();
  const isId = settings.maxieLanguage === 'id';
  const { atmosphere, now } = useLiveAtmosphere();
  const [idx, setIdx] = useState(0);
  const [dir, setDir] = useState<-1 | 0 | 1>(0);
  const [slot, setSlot] = useState(() => cycle.today.getDate() % 3);
  const [revealed, setRevealed] = useState(false);
  const [flexCopied, setFlexCopied] = useState(false);
  const [dockOpen, setDockOpen] = useState(true);
  const [reactionSeq, setReactionSeq] = useState(0);
  const [treatSeq, setTreatSeq] = useState(0);
  const [soundOn, setSoundOn] = useState(false);
  const [resetCamSeq, setResetCamSeq] = useState(0);
  const [showExploreHint, setShowExploreHint] = useState(() => !storage.get<boolean>('moneyTracker.storyExploreHintSeen', false));
  const [petNote, setPetNote] = useState<{ text: string; icon: string } | null>(null);
  const petTimerRef = useRef<number | null>(null);
  const audioRef = useRef<ValleyAmbientAudio | null>(null);
  const treatCursorRef = useRef(0);
  const petLineCursorRef = useRef<Record<MaxieReactionType, number>>({
    happyHop: 0,
    playBow: 0,
    happySpin: 0,
    headTilt: 0,
    pawShake: 0,
  });
  const cardSwipeRef = useRef<{ x: number; y: number } | null>(null);

  const dismissExploreHint = useCallback(() => {
    setShowExploreHint(prev => {
      if (!prev) return false;
      storage.set('moneyTracker.storyExploreHintSeen', true);
      return false;
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    treatCursorRef.current = 0;
    if (!showExploreHint) return;
    const t = window.setTimeout(dismissExploreHint, 4500);
    return () => window.clearTimeout(t);
  }, [open, showExploreHint, dismissExploreHint]);

  const dayPhase = useMemo(() => {
    const base = resolveDayPhase(now.getHours());
    if (atmosphere.weather === 'night') return 'night';
    if (atmosphere.weather === 'sunset') return 'sunset';
    return base;
  }, [atmosphere.weather, now]);

  const goCard = useCallback(
    (next: number) => {
      const clamped = Math.max(0, Math.min(3, next));
      setIdx(prev => {
        if (clamped === prev) return prev;
        setDir(clamped > prev ? 1 : -1);
        return clamped;
      });
      haptic('tick', settings.quietMode);
    },
    [settings.quietMode],
  );

  const triggerPetNote = useCallback(
    (reaction: MaxieReactionType) => {
      haptic('tap', settings.quietMode);
      dismissExploreHint();
      const reactions: Record<MaxieReactionType, { icon: string; lines: string[] }> = isId
        ? {
            happyHop: {
              icon: IC.sparkle,
              lines: [
                'Maxie melompat kecil dengan gembira.',
                'Lompatan ceria dari Maxie di sampingmu.',
                'Maxie tampak bersemangat dan ceria.',
              ],
            },
            playBow: {
              icon: IC.heart,
              lines: [
                'Maxie membungkuk siap bermain.',
                'Regangan santai dengan kibasan ekor hangat.',
                'Maxie mengajakmu bermain sejenak.',
              ],
            },
            happySpin: {
              icon: IC.leaf,
              lines: [
                'Maxie berputar riang menikmati angin lembah.',
                'Putaran kecil dengan kaki-kaki ceria.',
                'Maxie berputar senang di dekatmu.',
              ],
            },
            headTilt: {
              icon: IC.heart,
              lines: [
                'Maxie memiringkan telinga dan menyimakmu.',
                'Gerakan kepala ingin tahu yang menggemaskan.',
                'Maxie menatapmu dengan tenang.',
              ],
            },
            pawShake: {
              icon: IC.thumbUp,
              lines: [
                'Maxie mengangkat cakarnya menyapamu.',
                'Sapaan hangat dari teman perjalananmu.',
                'Maxie mengulurkan kaki kecilnya dengan ramah.',
              ],
            },
          }
        : {
            happyHop: {
              icon: IC.sparkle,
              lines: [
                'Maxie gives a happy little hop.',
                'A bright bounce from Maxie beside you.',
                'Maxie perks up with a joyful spring.',
              ],
            },
            playBow: {
              icon: IC.heart,
              lines: [
                'Maxie bows low, ready to play.',
                'A playful stretch and warm tail wag.',
                'Maxie drops into a cheerful play bow.',
              ],
            },
            happySpin: {
              icon: IC.leaf,
              lines: [
                'Maxie twirls around in delight.',
                'A cozy little spin with happy paws.',
                'Maxie does a joyful turn in the breeze.',
              ],
            },
            headTilt: {
              icon: IC.heart,
              lines: [
                'Maxie tilts an ear and listens closely.',
                'A curious little head tilt from Maxie.',
                'Maxie looks over with gentle eyes.',
              ],
            },
            pawShake: {
              icon: IC.thumbUp,
              lines: [
                'Maxie lifts a friendly paw to say hi.',
                'A warm paw wave from your trail buddy.',
                'Maxie offers a gentle paw shake.',
              ],
            },
          };
      const entry = reactions[reaction];
      const cursor = petLineCursorRef.current[reaction] ?? 0;
      const text = entry.lines[cursor % entry.lines.length];
      petLineCursorRef.current[reaction] = cursor + 1;
      setPetNote({ text, icon: entry.icon });
      if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
      petTimerRef.current = window.setTimeout(() => setPetNote(null), 2600);
    },
    [settings.quietMode, isId, dismissExploreHint],
  );

  const handleWorldTap = useCallback(
    (kind: StoryWorldTapKind) => {
      dismissExploreHint();
      if (kind === 'bellyRub' || kind === 'cat') {
        haptic('success', settings.quietMode);
      } else {
        haptic('tap', settings.quietMode);
      }
      const notes: Record<StoryWorldTapKind, { icon: string; en: string; id: string }> = {
        campfire: {
          icon: IC.sparkle,
          en: 'You stoke the campfire — warm embers swirl into the air.',
          id: 'Kamu mengaduk api unggun — bara hangat menari ke udara.',
        },
        lake: {
          icon: IC.leaf,
          en: 'Ripples fan across Mirror Lake as an alpine fish arcs nearby.',
          id: 'Riak tenang menyebar di Danau Cermin dan ikan melompat di dekatmu.',
        },
        bellyRub: {
          icon: IC.heart,
          en: 'Maxie’s round belly bounces gently! Too cozy and full to budge.',
          id: 'Perut buncit Maxie membal gemas! Terlalu kenyang untuk melangkah.',
        },
        fox: {
          icon: IC.sparkle,
          en: 'The friendly valley fox perks its ears and swishes its white-tipped tail.',
          id: 'Rubah lembah yang ramah menegakkan telinga dan mengibaskan ekor putihnya.',
        },
        cat: {
          icon: IC.heart,
          en: 'The sleepy camp tabby blinks slowly and purrs beside the warm bench.',
          id: 'Kucing camp yang mengantuk berkedip pelan dan mendengkur di atas bangku.',
        },
        deer: {
          icon: IC.leaf,
          en: 'Across Mirror Lake, the alpine doe and spotted fawn pause to look your way.',
          id: 'Di seberang Danau Cermin, induk rusa dan anaknya menoleh lembut ke arahmu.',
        },
        ducks: {
          icon: IC.leaf,
          en: 'The fluffy ducklings paddle eagerly in a neat line behind their mother.',
          id: 'Anak-anak bebek berenang rapi dan bersemangat di belakang induknya.',
        },
        plant: {
          icon: IC.leaf,
          en: 'Golden pollen lifts softly into the breeze as the meadow plant rustles.',
          id: 'Serbuk sari keemasan beterbangan saat tanaman padang rumput bergoyang lembut.',
        },
        lantern: {
          icon: IC.sparkle,
          en: 'The pier lantern sways softly, casting a warmer golden reflection.',
          id: 'Lentera dermaga berayun pelan dan memancarkan cahaya hangat yang lebih terang.',
        },
        boat: {
          icon: IC.leaf,
          en: 'The moored wooden rowboat rocks gently, sending soft rings over Mirror Lake.',
          id: 'Perahu kayu berayun lembut dan menciptakan riak tenang di Danau Cermin.',
        },
      };
      const entry = notes[kind];
      setPetNote({ icon: entry.icon, text: isId ? entry.id : entry.en });
      if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
      petTimerRef.current = window.setTimeout(() => setPetNote(null), 2800);
    },
    [settings.quietMode, isId, dismissExploreHint],
  );

  const giveTreat = useCallback(() => {
    haptic('success', settings.quietMode);
    dismissExploreHint();
    setTreatSeq(n => n + 1);
    audioRef.current?.playTreatChime();
    treatCursorRef.current += 1;
    const count = treatCursorRef.current;
    const text = isId
      ? count === 1
        ? 'Maxie menangkap biskuit oat di udara dan mengunyah dengan senang.'
        : count === 2
          ? 'Camilan renyah! Perut Maxie mulai terlihat membulat manis.'
          : count === 3
            ? 'Nyam nyam! Maxie makin tembam dan langkahnya mulai santai.'
            : count === 4
              ? 'Kenyang dan gembul! Langkah Maxie sekarang pelan dan berat.'
              : 'Maxie kekenyangan dengan bahagia — melayang rendah dan tidak mau beranjak.'
      : count === 1
        ? 'Maxie tracks the biscuit, catches it mid-air, and munches happily.'
        : count === 2
          ? 'Crunchy oat treat! Maxie’s belly is getting a cozy little roundness.'
          : count === 3
            ? 'Nom nom! Maxie is getting noticeably plump and trotting a bit heavier.'
            : count === 4
              ? 'So full and chubby! Maxie’s heavy paws lumber along slowly now.'
              : 'Maxie is blissfully full — gently low-floating and too plump to budge!';
    setPetNote({ text, icon: IC.bone });
    if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
    petTimerRef.current = window.setTimeout(() => setPetNote(null), 3200);
  }, [settings.quietMode, isId, dismissExploreHint]);

  const toggleSound = useCallback(() => {
    haptic('tick', settings.quietMode);
    if (!audioRef.current) {
      audioRef.current = new ValleyAmbientAudio({
        dayPhase,
        weather: atmosphere.weather,
        chapter: idx,
      });
    }
    const next = !soundOn;
    const ok = audioRef.current.setEnabled(next);
    setSoundOn(ok);
  }, [dayPhase, atmosphere.weather, idx, soundOn, settings.quietMode]);

  useEffect(() => {
    audioRef.current?.update({ dayPhase, weather: atmosphere.weather, chapter: idx });
  }, [dayPhase, atmosphere.weather, idx]);

  useEffect(() => {
    if (!open && audioRef.current) {
      audioRef.current.dispose();
      audioRef.current = null;
      setSoundOn(false);
    }
  }, [open]);

  useEffect(() => {
    return () => {
      if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
      audioRef.current?.dispose();
      audioRef.current = null;
    };
  }, []);

  // Yesterday's biggest everyday spend (or latest everyday spend if yesterday was zero).
  const targetTx: TxView | null = useMemo(() => {
    const varSpend = b.txs.filter(t => isEverydaySpend(t) && t.net > 0);
    const yesterday = varSpend.filter(t => t.offset === cycle.dayIdx - 1).sort((a, z) => z.net - a.net)[0];
    if (yesterday) return yesterday;
    return varSpend[0] ?? null;
  }, [b.txs, cycle.dayIdx]);

  const voteKey = targetTx ? `moneyTracker.joy.${targetTx.id}` : '';
  const storedCheck = targetTx ? settings.joyChecks?.[targetTx.id] : undefined;
  const [vote, setVote] = useState<JoyVote | null>(() => storedCheck?.vote ?? (voteKey ? storage.get<JoyVote | null>(voteKey, null) : null));
  const [trigger, setTrigger] = useState<ImpulseTrigger | undefined>(() => storedCheck?.trigger);
  useEffect(() => {
    setVote(storedCheck?.vote ?? (voteKey ? storage.get<JoyVote | null>(voteKey, null) : null));
    setTrigger(storedCheck?.trigger);
  }, [voteKey, storedCheck?.vote, storedCheck?.trigger]);

  const castVote = (v: JoyVote) => {
    if (!voteKey || !targetTx) return;
    haptic('tap', settings.quietMode);
    storage.set(voteKey, v);
    setVote(v);
    setReactionSeq(n => n + 1);
    const nextTrigger = v === 'skip' ? trigger : undefined;
    setTrigger(nextTrigger);
    update({
      joyChecks: {
        ...(settings.joyChecks ?? {}),
        [targetTx.id]: { vote: v, ...(nextTrigger ? { trigger: nextTrigger } : {}), at: toISO(cycle.today) },
      },
    });
  };

  const pickTrigger = (tr: ImpulseTrigger) => {
    if (!targetTx) return;
    haptic('tick', settings.quietMode);
    setReactionSeq(n => n + 1);
    const next = trigger === tr ? undefined : tr;
    setTrigger(next);
    update({
      joyChecks: {
        ...(settings.joyChecks ?? {}),
        [targetTx.id]: { vote: 'skip', ...(next ? { trigger: next } : {}), at: toISO(cycle.today) },
      },
    });
  };

  useEffect(() => {
    if (!open) {
      treatCursorRef.current = 0;
      return;
    }
    setIdx(0);
    setDir(0);
    setRevealed(false);
    setDockOpen(true);
    setPetNote(null);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') {
        setDir(1);
        setIdx(i => Math.min(3, i + 1));
      } else if (e.key === 'ArrowLeft') {
        setDir(-1);
        setIdx(i => Math.max(0, i - 1));
      } else if (e.key === 'h' || e.key === 'H') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          setDockOpen(v => !v);
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  const stats = useMemo(() => {
    const daysSoFar = Math.min(cycle.dayIdx + 1, cycle.cycleDays);
    const byDay = new Array<number>(daysSoFar).fill(0);
    const varByDay = new Array<number>(daysSoFar).fill(0);
    const merch = new Map<string, { name: string; count: number; total: number }>();
    for (const t of b.txs) {
      if (t.isIncome || t.isTransfer || t.net <= 0) continue;
      if (t.offset >= 0 && t.offset < daysSoFar && categoryByName(t.cat)) {
        byDay[t.offset] += t.net;
        if (isEverydaySpend(t)) varByDay[t.offset] += t.net;
      }
      const nm = tidyName(t.title);
      const cur = merch.get(nm);
      if (cur) {
        cur.count++;
        cur.total += t.net;
      } else {
        merch.set(nm, { name: nm, count: 1, total: t.net });
      }
    }
    let wdSum = 0, wdDays = 0, weSum = 0, weDays = 0;
    for (let i = 0; i < daysSoFar; i++) {
      const dow = cycle.dateOf(i).getDay();
      if (dow === 0 || dow === 6) {
        weSum += varByDay[i];
        weDays++;
      } else {
        wdSum += varByDay[i];
        wdDays++;
      }
    }
    const wdAvg = wdDays > 0 ? wdSum / wdDays : 0;
    const weAvg = weDays > 0 ? weSum / weDays : 0;
    const zeroDays = varByDay.filter(v => v <= 0).length;
    const peakIdx = varByDay.reduce((m, v, i) => (v > varByDay[m] ? i : m), 0);
    const favSpot = [...merch.values()].sort((a, z) => z.count - a.count || z.total - a.total)[0];
    const topVar = b.cats.filter(c => c.type === 'variable' && c.spent > 0).sort((a, z) => z.spent - a.spent)[0];
    const improved = b.cats
      .filter(c => c.type === 'variable' && c.lastSameDays > 0 && c.spent < c.lastSameDays * 0.88)
      .map(c => ({ name: c.name, pct: Math.round(((c.lastSameDays - c.spent) / c.lastSameDays) * 100) }))
      .sort((a, z) => z.pct - a.pct)[0];
    const left = b.budget - b.spent - b.fixedDue;
    const todaySpend = varByDay[daysSoFar - 1] ?? 0;
    return {
      zeroDays,
      peakIdx,
      peakVal: varByDay[peakIdx] ?? 0,
      favSpot,
      topVar,
      improved,
      left,
      todaySpend,
      rhythm: { wdAvg, weAvg, hasBoth: wdDays >= 2 && weDays >= 1 && (wdAvg > 0 || weAvg > 0) },
    };
  }, [b, cycle]);

  // Feed the real growing plant stage, live weather, & seasonal mood into the 3D valley.
  const vignetteMeta = useMemo(
    () =>
      resolveVignetteScene({
        cycle,
        budget: b,
        target: ofIncome(SAVINGS_TARGET_PCT),
        streak: stats.zeroDays,
        todaySpend: stats.todaySpend,
        now,
        weather: atmosphere.weather,
        season: atmosphere.season,
      }),
    [cycle, b, ofIncome, stats.zeroDays, stats.todaySpend, now, atmosphere.weather, atmosphere.season],
  );

  if (!open) return null;

  const prompts: ('joy' | 'curiosity' | 'target')[] = [];
  if (targetTx) prompts.push('joy');
  if (stats.rhythm.hasBoth) prompts.push('curiosity');
  prompts.push('target');
  const activePrompt = prompts[slot % prompts.length];
  const gentleTarget = b.safeDay > 0 ? Math.round(b.safeDay * 0.85) : 0;
  const voteReply: Record<JoyVote, string> = isId
    ? {
        worth: 'Belanja untuk hal yang benar-benar kamu nikmati selalu sepadan.',
        everyday: 'Siap, tercatat sebagai bagian dari ritme harianmu.',
        skip: 'Kesadaran kecil seperti ini pelan-pelan membawa hasil besar.',
      }
    : {
        worth: 'Spending on what you truly enjoy is always worth it.',
        everyday: 'Got it, part of your natural flow.',
        skip: 'Small moments of noticing add up kindly over time.',
      };

  const copyCalmFlex = () => {
    const text = buildShareableFlexSummary({
      cycleLabel: `${dayMonth(cycle.start)} – ${dayMonth(cycle.end)}`,
      savedPct: b.savedPct,
      zeroSpendDays: stats.zeroDays,
      dayN: cycle.dayN,
      cycleDays: cycle.cycleDays,
      runwayMonths: wealth?.runwayMonths,
      pyfStreak,
      freedomPct: wealth?.freedomPct,
    });
    navigator.clipboard?.writeText(text).then(() => {
      haptic('success', settings.quietMode);
      setReactionSeq(n => n + 1);
      setFlexCopied(true);
      setTimeout(() => setFlexCopied(false), 2200);
    });
  };

  const savingsMet = SAVINGS_TARGET_PCT > 0 && b.savedPct >= SAVINGS_TARGET_PCT;

  const cards = [
    {
      chapterName: isId ? 'Puncak Pinus' : 'Pine Ridge',
      kicker: isId ? `Hari ${cycle.dayN} dari ${cycle.cycleDays}` : `Day ${cycle.dayN} of ${cycle.cycleDays}`,
      title: isId
        ? stats.zeroDays >= 2
          ? `${stats.zeroDays} hari tenang sejauh ini`
          : 'Menemukan ritme yang nyaman'
        : stats.zeroDays >= 2
          ? `${stats.zeroDays} quiet days so far`
          : 'Finding your gentle rhythm',
      body: isId
        ? stats.peakVal > 0
          ? `Hari-hari tenangmu menyeimbangkan ${dayMonth(cycle.dateOf(stats.peakIdx))} (${short(stats.peakVal)}).`
          : 'Awal siklus yang tenang — nikmati langkah yang santai.'
        : stats.peakVal > 0
          ? `Your calm days softly balance out ${dayMonth(cycle.dateOf(stats.peakIdx))} (${short(stats.peakVal)}).`
          : 'An unhurried start to the month — enjoy the open trail.',
      chips: [
        { label: isId ? 'Hari tenang' : 'Quiet days', val: String(stats.zeroDays) },
        { label: isId ? 'Ritme harian' : 'Daily pace', val: isId ? `${short(b.velDay)}/hari` : `${short(b.velDay)}/day` },
      ],
      interactive: false,
      showFlex: false,
    },
    {
      chapterName: isId ? 'Danau Cermin' : 'Mirror Lake',
      kicker: isId ? 'Favoritmu' : 'Your favorites',
      title: isId
        ? stats.favSpot
          ? `${stats.favSpot.name} sering jadi pilihanmu`
          : 'Pengeluaran rutin favorit'
        : stats.favSpot
          ? `${stats.favSpot.name} is your usual spot`
          : 'Your everyday favorites',
      body: isId
        ? stats.improved
          ? `${stats.improved.name} lebih hemat ${stats.improved.pct}% dari siklus lalu — kemajuan yang tenang.`
          : stats.topVar
            ? `Porsi terbesar pengeluaran harian ada di ${stats.topVar.name} (${full(stats.topVar.spent)}).`
            : 'Tempat favoritmu akan terlihat di sini seiring berjalannya siklus.'
        : stats.improved
          ? `${stats.improved.name} is ${stats.improved.pct}% lighter than last cycle — a lovely quiet win.`
          : stats.topVar
            ? `Most everyday spend went to ${stats.topVar.name} (${full(stats.topVar.spent)}).`
            : 'Your favorite places will show up here as the month unfolds.',
      chips: [
        ...(stats.favSpot
          ? [
              {
                label: isId ? 'Kunjungan' : 'Visits',
                val: isId
                  ? `${stats.favSpot.count} kali`
                  : `${stats.favSpot.count} ${stats.favSpot.count === 1 ? 'time' : 'times'}`,
              },
            ]
          : []),
        ...(stats.topVar ? [{ label: isId ? 'Kategori utama' : 'Top category', val: stats.topVar.name }] : []),
      ],
      interactive: false,
      showFlex: false,
    },
    {
      chapterName: isId ? 'Api Unggun' : 'Campfire',
      kicker: isId ? `${cycle.daysLeft + 1} hari menuju gajian` : `${cycle.daysLeft + 1} ${cycle.daysLeft === 0 ? 'day' : 'days'} to payday`,
      title: isId
        ? stats.left >= 0
          ? `Tersisa ${short(stats.left)} hingga akhir`
          : `Melewati rencana ${short(-stats.left)}`
        : stats.left >= 0
          ? `${short(stats.left)} left for the rest`
          : `${short(-stats.left)} gently over plan`,
      body: isId
        ? savingsMet
          ? `Target tabungan tercapai di ${Math.round(b.savedPct)}%. Melaju santai menuju ${dayMonth(cycle.next)}.`
          : stats.left >= 0
            ? `Sekitar ${short(b.safeDay)} per hari menjaga langkahmu tenang sampai ${dayMonth(cycle.next)}.`
            : `Beberapa hari yang ringan akan menormalkan ritmemu sebelum ${dayMonth(cycle.next)}.`
        : savingsMet
          ? `Savings goal met at ${Math.round(b.savedPct)}%. Cruise easily into ${dayMonth(cycle.next)}.`
          : stats.left >= 0
            ? `Around ${short(b.safeDay)} a day carries you calmly to ${dayMonth(cycle.next)}.`
            : `A couple of light days will bring you smoothly back by ${dayMonth(cycle.next)}.`,
      chips: [
        { label: isId ? 'Tertabung' : 'Saved', val: `${Math.round(b.savedPct)}%` },
        ...(wealth && wealth.runwayMonths > 0
          ? [{ label: isId ? 'Dana aman' : 'Runway', val: isId ? `${wealth.runwayMonths.toFixed(1)} bln` : `${wealth.runwayMonths.toFixed(1)} mo` }]
          : [{ label: isId ? 'Batas harian' : 'Safe daily', val: short(b.safeDay) }]),
      ],
      interactive: false,
      showFlex: true,
    },
    {
      chapterName: isId ? 'Padang Rumput' : 'Meadow',
      kicker: isId ? 'Refleksi harian' : 'Daily check-in',
      title: isId
        ? activePrompt === 'joy' && targetTx
          ? `Bagaimana rasanya membeli ${tidyName(targetTx.title)}?`
          : activePrompt === 'curiosity'
            ? 'Akhir pekan dan hari kerja'
            : 'Catatan lembut hari ini'
        : activePrompt === 'joy' && targetTx
          ? `How did ${tidyName(targetTx.title)} feel?`
          : activePrompt === 'curiosity'
            ? 'Weekends and weekdays'
            : 'A gentle note for today',
      body: '',
      chips: [] as { label: string; val: string }[],
      interactive: true,
      showFlex: false,
    },
  ];

  const card = cards[idx];

  const onDockTouchStart = (e: ReactTouchEvent) => {
    if (e.touches.length !== 1) return;
    cardSwipeRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const onDockTouchEnd = (e: ReactTouchEvent) => {
    const start = cardSwipeRef.current;
    cardSwipeRef.current = null;
    if (!start || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      if (dx < 0) goCard(idx + 1);
      else goCard(idx - 1);
    }
  };

  return (
    <div className={s.storyOverlay}>
      <section
        className={`${s.storyModal} fade-in`}
        data-card={idx}
        data-own-gestures
        role="dialog"
        aria-modal="true"
        aria-label={isId ? 'Cerita siklusmu' : 'Story of your cycle'}
      >
        {/* Full-bleed interactive Three.js 3D viewport matching live daytime & weather */}
        <Suspense
          fallback={
            <div className={s.storyCanvasStage} style={{ background: dayBackdropCss(dayPhase) }}>
              <StoryLoadingOverlay label={isId ? 'Menyiapkan lembah Maxie…' : 'Preparing Maxie’s valley…'} progress={0.14} />
            </div>
          }
        >
          <LazyCycleStoryCanvas
            key={`${dayPhase}-${atmosphere.weather}-${vignetteMeta.isChristmas}`}
            chapter={idx}
            dayPhase={dayPhase}
            weather={atmosphere.weather}
            zeroDays={stats.zeroDays}
            plantStage={vignetteMeta.plantStage}
            plantWilted={vignetteMeta.plantWilted}
            isChristmas={vignetteMeta.isChristmas}
            savingsMet={savingsMet}
            reactionSeq={reactionSeq}
            treatSeq={treatSeq}
            resetCamSeq={resetCamSeq}
            loadingLabel={isId ? 'Menyiapkan lembah Maxie…' : 'Preparing Maxie’s valley…'}
            onPetMaxie={triggerPetNote}
            onWorldTap={handleWorldTap}
            fallback={
              <VignetteSvg
                scene={vignetteMeta.scene}
                weather={atmosphere.weather}
                plantStage={vignetteMeta.plantStage}
                plantWilted={vignetteMeta.plantWilted}
                isChristmas={vignetteMeta.isChristmas}
              />
            }
            className={s.storyCanvasStage}
          />
        </Suspense>

        {/* Tidy top bar: 4 chapter progress segments + compact controls */}
        <div className={s.storyTop}>
          <div className={s.storyTopInner}>
            <div className={s.storyDots} role="tablist" aria-label={isId ? 'Bab cerita' : 'Story chapters'}>
              {cards.map((c, i) => (
                <button
                  key={c.chapterName}
                  type="button"
                  role="tab"
                  aria-selected={i === idx}
                  aria-label={isId ? `Bab ${i + 1}: ${c.chapterName}` : `Chapter ${i + 1}: ${c.chapterName}`}
                  className={s.storyDot}
                  data-active={i === idx || undefined}
                  data-past={i < idx || undefined}
                  onClick={() => goCard(i)}
                />
              ))}
            </div>
            <div className={s.storyTopActions}>
              <span className={s.storySceneLabel}>{card.chapterName}</span>
              <button
                type="button"
                className={s.storyTreatBtn}
                aria-label={isId ? 'Beri Maxie camilan' : 'Give Maxie a treat'}
                title={
                  isId
                    ? stats.zeroDays > 0
                      ? `Lempar biskuit (${stats.zeroDays} hari tenang terkumpul)`
                      : 'Lempar biskuit untuk Maxie'
                    : stats.zeroDays > 0
                      ? `Toss a biscuit (${stats.zeroDays} quiet days earned)`
                      : 'Toss a biscuit to Maxie'
                }
                onClick={giveTreat}
              >
                <Icon d={IC.bone} size={14} />
                <span className={s.storyTreatText}>{isId ? 'Camilan' : 'Treat'}</span>
              </button>
              <button
                type="button"
                className={s.storyCamBtn}
                data-on={soundOn || undefined}
                aria-pressed={soundOn}
                aria-label={soundOn ? (isId ? 'Matikan suara lembah' : 'Mute valley ambience') : isId ? 'Putar suara lembah' : 'Play gentle valley ambience'}
                title={soundOn ? (isId ? 'Matikan suara' : 'Mute ambience') : isId ? 'Suara alam lembah' : 'Gentle valley ambience'}
                onClick={toggleSound}
              >
                <Icon d={soundOn ? IC.volume : IC.volumeOff} size={14} />
              </button>
              <button
                type="button"
                className={s.storyCamBtn}
                aria-label={isId ? 'Atur ulang sudut pandang' : 'Re-center view'}
                title={isId ? 'Atur ulang sudut pandang' : 'Re-center view'}
                onClick={() => {
                  haptic('tick', settings.quietMode);
                  setResetCamSeq(n => n + 1);
                }}
              >
                <Icon d={IC.refresh} size={14} />
              </button>
              <button
                type="button"
                className={s.storyDockToggle}
                aria-expanded={dockOpen}
                aria-label={dockOpen ? (isId ? 'Sembunyikan kartu' : 'Hide card') : isId ? 'Tampilkan kartu' : 'Show card'}
                title={dockOpen ? (isId ? 'Sembunyikan kartu (H)' : 'Hide card (H)') : isId ? 'Tampilkan kartu (H)' : 'Show card (H)'}
                onClick={() => {
                  haptic('tick', settings.quietMode);
                  setDockOpen(v => !v);
                }}
              >
                <Icon d={dockOpen ? IC.chevDown : IC.chevUp} size={14} />
                <span className={s.storyToggleText}>{dockOpen ? (isId ? 'Tutup' : 'Hide') : isId ? 'Buka' : 'Show'}</span>
              </button>
              <button type="button" className={s.storyClose} aria-label={isId ? 'Tutup cerita' : 'Close story'} onClick={onClose}>
                <Icon d={IC.close} size={15} />
              </button>
            </div>
          </div>
        </div>

        {/* Gentle whisper when tapping Maxie or landmarks in 3D, or one-time explore discovery chip */}
        {petNote ? (
          <div className={s.storyPetToast} role="status" aria-live="polite">
            <Icon d={petNote.icon} size={13} />
            <span>{petNote.text}</span>
          </div>
        ) : showExploreHint ? (
          <button type="button" className={s.storyExploreHint} onClick={dismissExploreHint}>
            <Icon d={IC.sparkle} size={12} />
            <span>
              {isId
                ? 'Ketuk Maxie, teman-temannya, atau lembah untuk berinteraksi'
                : 'Tap Maxie, her friends, or the valley to explore'}
            </span>
          </button>
        ) : null}

        {/* Tidy collapsible bottom card (swipeable on mobile) */}
        <div className={`${s.storyDockWrap} ${dockOpen ? '' : s.storyDockCollapsed}`}>
          {dockOpen ? (
            <div className={s.storyDock} onTouchStart={onDockTouchStart} onTouchEnd={onDockTouchEnd}>
              <div
                key={`copy-${idx}-${card.interactive ? activePrompt : 'static'}`}
                className={`${s.storyCopy} ${dir > 0 ? s.storyCopyNext : dir < 0 ? s.storyCopyPrev : ''}`}
              >
                <div className={s.storyKickerRow}>
                  <span className={s.storyKicker}>{card.kicker}</span>
                  {card.interactive && prompts.length > 1 && (
                    <button
                      type="button"
                      className={s.storyPromptSwitch}
                      onClick={() => {
                        haptic('tick', settings.quietMode);
                        setRevealed(false);
                        setSlot(n => n + 1);
                      }}
                    >
                      {isId ? 'Ganti topik' : 'Another prompt'}
                    </button>
                  )}
                </div>
                <h2 className={s.storyTitle}>{card.title}</h2>

                {!card.interactive ? (
                  <>
                    <p className={s.storyText}>{card.body}</p>
                    {card.chips.length > 0 && (
                      <div className={s.storyChips}>
                        {card.chips.map(ch => (
                          <div key={ch.label} className={s.storyChip}>
                            <span className={s.storyChipLabel}>{ch.label}</span>
                            <strong className={s.storyChipVal}>{ch.val}</strong>
                          </div>
                        ))}
                      </div>
                    )}
                    {card.showFlex && (
                      <div className={s.storyPillRow}>
                        <button type="button" className={s.storyPill} data-active={flexCopied || undefined} onClick={copyCalmFlex}>
                          <Icon d={flexCopied ? IC.check : IC.copy} size={13} />
                          <span>{flexCopied ? (isId ? 'Tersalin' : 'Copied') : isId ? 'Bagikan progres' : 'Share progress'}</span>
                        </button>
                      </div>
                    )}
                  </>
                ) : activePrompt === 'joy' && targetTx ? (
                  <>
                    <p className={s.storyText}>
                      {full(targetTx.net)} {isId ? 'di' : 'in'} {targetTx.cat}.
                    </p>
                    <div className={s.storyPillRow} role="group" aria-label={isId ? 'Nilai pengeluaran ini' : 'Rate how this spend felt'}>
                      {(
                        (isId
                          ? [
                              ['worth', 'Sepadan'],
                              ['everyday', 'Wajar harian'],
                              ['skip', 'Lewati lain kali'],
                            ]
                          : [
                              ['worth', 'Worth it'],
                              ['everyday', 'Everyday'],
                              ['skip', 'Skip next time'],
                            ]) as [JoyVote, string][]
                      ).map(([k, label]) => (
                        <button
                          key={k}
                          type="button"
                          className={s.storyPill}
                          data-active={vote === k || undefined}
                          aria-pressed={vote === k}
                          onClick={() => castVote(k)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {vote === 'skip' && (
                      <div className={s.storySubGroup}>
                        <span className={s.storyNote}>{isId ? 'Apa pemicunya?' : 'What sparked it?'}</span>
                        <div className={s.storyPillRow} role="group" aria-label={isId ? 'Pemicu impulsif' : 'Impulse trigger'}>
                          {IMPULSE_TRIGGERS.map(tr => (
                            <button
                              key={tr.key}
                              type="button"
                              className={s.storyPill}
                              data-active={trigger === tr.key || undefined}
                              aria-pressed={trigger === tr.key}
                              onClick={() => pickTrigger(tr.key)}
                              title={tr.hint}
                            >
                              {tr.short}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {vote && <span className={s.storyNote}>{voteReply[vote]}</span>}
                  </>
                ) : activePrompt === 'curiosity' ? (
                  !revealed ? (
                    <>
                      <p className={s.storyText}>
                        {isId
                          ? 'Ingin lihat perbandingan pengeluaran akhir pekan dan hari kerja?'
                          : 'Want to see how your weekends compare to weekdays?'}
                      </p>
                      <div className={s.storyPillRow}>
                        <button
                          type="button"
                          className={s.storyPill}
                          onClick={() => {
                            haptic('tap', settings.quietMode);
                            setRevealed(true);
                            setReactionSeq(n => n + 1);
                          }}
                        >
                          {isId ? 'Lihat perbandingan' : 'See the split'}
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className={s.storyReveal}>
                      <p className={s.storyText}>
                        {stats.rhythm.weAvg > stats.rhythm.wdAvg * 1.15 ? (
                          isId ? (
                            <>
                              Rata-rata akhir pekan <strong>{short(stats.rhythm.weAvg)}/hari</strong>, hari kerja <strong>{short(stats.rhythm.wdAvg)}/hari</strong>.
                            </>
                          ) : (
                            <>
                              Weekends average <strong>{short(stats.rhythm.weAvg)}/day</strong>, weekdays <strong>{short(stats.rhythm.wdAvg)}/day</strong>.
                            </>
                          )
                        ) : stats.rhythm.wdAvg > stats.rhythm.weAvg * 1.15 ? (
                          isId ? (
                            <>
                              Rata-rata hari kerja <strong>{short(stats.rhythm.wdAvg)}/hari</strong>, akhir pekan <strong>{short(stats.rhythm.weAvg)}/hari</strong>.
                            </>
                          ) : (
                            <>
                              Weekdays average <strong>{short(stats.rhythm.wdAvg)}/day</strong>, weekends <strong>{short(stats.rhythm.weAvg)}/day</strong>.
                            </>
                          )
                        ) : isId ? (
                          <>
                            Seimbang — hari kerja (<strong>{short(stats.rhythm.wdAvg)}/hari</strong>) dan akhir pekan (<strong>{short(stats.rhythm.weAvg)}/hari</strong>) nyaris sama.
                          </>
                        ) : (
                          <>
                            Nice and steady — weekdays (<strong>{short(stats.rhythm.wdAvg)}/day</strong>) and weekends (<strong>{short(stats.rhythm.weAvg)}/day</strong>) match closely.
                          </>
                        )}
                      </p>
                    </div>
                  )
                ) : (
                  <>
                    <p className={s.storyText}>
                      {stats.left >= 0 && gentleTarget > 0 ? (
                        isId ? (
                          <>
                            Menjaga di bawah <strong>{short(gentleTarget)}</strong> hari ini menambah simpanan <strong>{short(b.safeDay - gentleTarget)}</strong> sebelum gajian.
                          </>
                        ) : (
                          <>
                            Staying under <strong>{short(gentleTarget)}</strong> today saves an extra <strong>{short(b.safeDay - gentleTarget)}</strong> before payday.
                          </>
                        )
                      ) : isId ? (
                        <>Satu hari yang ringan hari ini membuat sisa siklus terasa lebih lapang.</>
                      ) : (
                        <>One calm, light day today softens the rest of your cycle.</>
                      )}
                    </p>
                    <span className={s.storyNote}>
                      {isId
                        ? 'Tanpa tekanan — hari-hari sederhana membawa ketenangan sepanjang siklus.'
                        : 'No pressure — small easy days carry the whole month.'}
                    </span>
                  </>
                )}
              </div>

              <div className={s.storyFoot}>
                <Logo size={24} mood={idx === 2 ? 'happy' : idx === 3 ? 'curious' : 'calm'} followCursor />
                <div className={s.storyFootBtns}>
                  {idx > 0 && (
                    <button type="button" className={s.storyBtnGhost} onClick={() => goCard(idx - 1)}>
                      {isId ? 'Kembali' : 'Back'}
                    </button>
                  )}
                  {idx < cards.length - 1 ? (
                    <button type="button" className={s.storyBtnPrimary} onClick={() => goCard(idx + 1)}>
                      {isId ? 'Lanjut' : 'Next'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={s.storyBtnPrimary}
                      onClick={() => {
                        haptic('success', settings.quietMode);
                        onClose();
                      }}
                    >
                      {isId ? 'Kembali ke Ringkasan' : 'Back to Summary'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className={s.storyMiniBar}>
              <button
                type="button"
                className={s.storyCamBtn}
                disabled={idx === 0}
                aria-label={isId ? 'Bab sebelumnya' : 'Previous chapter'}
                onClick={() => goCard(idx - 1)}
              >
                <Icon d={IC.chevLeft} size={15} />
              </button>
              <button
                type="button"
                className={s.storyMiniTitleBtn}
                onClick={() => {
                  haptic('tick', settings.quietMode);
                  setDockOpen(true);
                }}
              >
                <span>{card.chapterName}</span>
                <Icon d={IC.chevUp} size={14} />
              </button>
              <button
                type="button"
                className={s.storyCamBtn}
                disabled={idx === cards.length - 1}
                aria-label={isId ? 'Bab berikutnya' : 'Next chapter'}
                onClick={() => goCard(idx + 1)}
              >
                <Icon d={IC.chevRight} size={15} />
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

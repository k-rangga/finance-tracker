import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import s from '../styles/ui.module.css';
import { Logo, type MaxieMood } from './Logo';
import { IC, Icon } from './Icon';
import { getBootReflections, pickBootReflection, readBootHint } from '../lib/bootHint';
import type { BootDestination, BootSyncState } from '../lib/data';
import { isCycleStoryPreloaded, preloadCycleStory } from '../screens/story3d/preload';

const MIN_PROGRESS_MS = 1800;
const MAX_PROGRESS_MS = 5500;
const PORTAL_REVEAL_DELAY_MS = 240;
const PORTAL_TOTAL_MS = 1040;
const RING_RADIUS = 56;
const RING_CIRC = 2 * Math.PI * RING_RADIUS;

const PET_MOODS: MaxieMood[] = ['happy', 'wink', 'curious', 'cozy'];

const PET_WHISPERS_EN = [
  'Good to see you!',
  'Tail wagging, ready when you are.',
  'Keeping an eye on your cycle.',
  'Fresh receipts, calm mind.',
];

const PET_WHISPERS_ID = [
  'Senang bertemu lagi!',
  'Ekor bergoyang, siap kapan saja.',
  'Menjaga ritme siklusmu.',
  'Struk rapi, pikiran tenang.',
];

/** Exact Siberian Husky emblem silhouette paths from Logo.tsx (64×64 viewBox) for the portal fly-through mask. */
const MAXIE_FACE =
  'M32 60C26.5 60 21 57 17.5 52L11.5 48.5L13.8 43.2L9.8 39L12.6 32.8C11.4 28.5 12 24 13.5 19.5Q19.5 15 27.6 13.6Q32 12.6 36.4 13.6Q44.5 15 50.5 19.5C52 24 52.6 28.5 51.4 32.8L54.2 39L50.2 43.2L52.5 48.5L46.5 52C43 57 37.5 60 32 60Z';
const MAXIE_LEFT_EAR = 'M13.2 23L13.5 19.5L16.6 5.6Q17.6 3 19.8 4.8L27.6 13.6L28.2 16.5Z';
const MAXIE_RIGHT_EAR = 'M50.8 23L50.5 19.5L47.4 5.6Q46.4 3 44.2 4.8L36.4 13.6L35.8 16.5Z';

/** Quiet drifting ambient light motes framing the outer canvas without crowding the central editorial stage. */
const AMBIENT_MOTES: { left: string; top: string; size: number; dur: string; delay: string; dx: string; dy: string }[] = [
  { left: '16%', top: '24%', size: 5, dur: '13s', delay: '-2s', dx: '18px', dy: '-26px' },
  { left: '82%', top: '20%', size: 4, dur: '15s', delay: '-6s', dx: '-16px', dy: '-22px' },
  { left: '12%', top: '68%', size: 6, dur: '17s', delay: '-4s', dx: '22px', dy: '-30px' },
  { left: '86%', top: '64%', size: 5, dur: '14s', delay: '-9s', dx: '-20px', dy: '-24px' },
  { left: '28%', top: '82%', size: 4, dur: '16s', delay: '-11s', dx: '14px', dy: '-28px' },
  { left: '72%', top: '80%', size: 3.5, dur: '12s', delay: '-3s', dx: '-14px', dy: '-20px' },
];

type Spark = { id: number; dx: number; dy: number; delay: number };

/**
 * Interactive, warm editorial loading screen:
 * - Living time-of-day atmospheric light washes, subtle paper grain, and quiet drifting light motes
 * - Orbital terracotta-to-amber progress ring wrapping Maxie's halo with a golden bloom and happy nod when ready
 * - Privacy-safe cycle pulse subtitle (zero currency figures) & shufflable personal reflections
 * - Studio title-card + GTA-6/Rockstar-inspired Maxie husky emblem zoom-through portal into your live cycle
 * - Quiet 1-tap shortcuts (Sort Buffer / Ask Maxie) that fly through the same emblem reveal
 */
export function LoadingScreen({
  bootAt,
  ready = false,
  preloadDone = false,
  bootSync = { phase: 'idle' },
  onEntering,
  onEnter,
  onSkipSync,
}: {
  bootAt: number;
  ready?: boolean;
  preloadDone?: boolean;
  bootSync?: BootSyncState;
  onEntering?: () => void;
  onEnter?: (dest?: BootDestination) => void;
  onSkipSync?: (dest?: BootDestination) => void;
}) {
  const hint = useMemo(() => readBootHint(), []);
  const id = hint?.lang === 'id';
  const maskId = useId();
  const gradId = useId();
  const ringGradId = useId();
  const reflections = useMemo(() => getBootReflections(hint), [hint]);
  const initialRefIdx = useMemo(() => {
    const picked = pickBootReflection(hint);
    const idx = reflections.indexOf(picked);
    return idx >= 0 ? idx : 0;
  }, [hint, reflections]);

  const [refIdx, setRefIdx] = useState(initialRefIdx);
  const [hovered, setHovered] = useState(false);
  const [petCount, setPetCount] = useState(0);
  const [booping, setBooping] = useState(false);
  const [readyBloom, setReadyBloom] = useState(false);
  const [whisper, setWhisper] = useState<string | null>(null);
  const [sparks, setSparks] = useState<Spark[]>([]);
  const [progress, setProgress] = useState(10);
  const [slow, setSlow] = useState(false);
  const [enteringPortal, setEnteringPortal] = useState(false);
  const [localStoryReady, setLocalStoryReady] = useState(() => isCycleStoryPreloaded());
  const whisperTimer = useRef<number | null>(null);
  const bloomTimer = useRef<number | null>(null);
  const wasReadyRef = useRef(false);
  const enterTimers = useRef<number[]>([]);

  useEffect(() => {
    if (preloadDone || localStoryReady) return;
    let live = true;
    preloadCycleStory().finally(() => {
      if (live) setLocalStoryReady(true);
    });
    return () => {
      live = false;
    };
  }, [preloadDone, localStoryReady]);

  const storyReady = preloadDone || localStoryReady;
  const syncSettled = bootSync.phase !== 'syncing' && bootSync.phase !== 'idle';
  const allReady = ready && storyReady && syncSettled;

  // Trigger a soft golden bloom around Maxie's orbital ring + gentle happy nod the instant everything is ready.
  useEffect(() => {
    if (allReady && !wasReadyRef.current) {
      wasReadyRef.current = true;
      setReadyBloom(true);
      if (bloomTimer.current) window.clearTimeout(bloomTimer.current);
      bloomTimer.current = window.setTimeout(() => setReadyBloom(false), 1150);
    }
  }, [allReady]);

  // Smooth orbital progress glide reacting quietly to data load & inbox sync behind the scenes.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const elapsed = Date.now() - bootAt;
      if (elapsed >= MAX_PROGRESS_MS) setSlow(true);
      const target = allReady
        ? 100
        : ready && bootSync.phase === 'syncing'
          ? 68 + Math.min(26, (elapsed / MAX_PROGRESS_MS) * 26)
          : elapsed < MIN_PROGRESS_MS
            ? 10 + (elapsed / MIN_PROGRESS_MS) * 66
            : 76 + Math.min(1, (elapsed - MIN_PROGRESS_MS) / (MAX_PROGRESS_MS - MIN_PROGRESS_MS)) * 16;
      setProgress(target);
      if (!allReady || target < 100) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [allReady, ready, bootSync.phase, bootAt]);

  const launchEnterAnimation = useCallback(
    (skip = false, dest: BootDestination = 'summary') => {
      if (enteringPortal) return;
      const doneCb = skip ? onSkipSync ?? onEnter : onEnter;
      if (!doneCb) return;

      const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      setEnteringPortal(true);
      setWhisper(null);

      if (reduced) {
        onEntering?.();
        const t = window.setTimeout(() => doneCb(dest), 220);
        enterTimers.current.push(t);
        return;
      }

      const tReveal = window.setTimeout(() => {
        onEntering?.();
      }, PORTAL_REVEAL_DELAY_MS);
      const tDone = window.setTimeout(() => {
        doneCb(dest);
      }, PORTAL_TOTAL_MS);
      enterTimers.current.push(tReveal, tDone);
    },
    [enteringPortal, onEntering, onEnter, onSkipSync],
  );

  // Allow Enter / Space once ready to trigger the cinematic portal entry.
  useEffect(() => {
    if (!allReady || enteringPortal || !onEnter) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'BUTTON') return;
        e.preventDefault();
        launchEnterAnimation(false, 'summary');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [allReady, enteringPortal, onEnter, launchEnterAnimation]);

  useEffect(
    () => () => {
      if (whisperTimer.current) window.clearTimeout(whisperTimer.current);
      if (bloomTimer.current) window.clearTimeout(bloomTimer.current);
      for (const t of enterTimers.current) window.clearTimeout(t);
    },
    [],
  );

  const hr = new Date().getHours();
  const timePhase = hr >= 5 && hr < 11 ? 'morning' : hr >= 11 && hr < 16 ? 'afternoon' : hr >= 16 && hr < 20 ? 'dusk' : 'night';
  const isLateNight = hr >= 22 || hr < 5;
  const isMorningCup = hr >= 6 && hr < 11 && !hint?.quiet;
  const isPayday = !!hint?.isPayday;

  const baseMood = useMemo<MaxieMood>(() => {
    if (isPayday) return 'happy';
    if (isLateNight) return 'cozy';
    const pool: MaxieMood[] = ['calm', 'curious', 'wink'];
    return pool[(new Date().getMinutes() + new Date().getDate()) % pool.length];
  }, [isPayday, isLateNight]);

  const activeMood: MaxieMood =
    petCount > 0
      ? PET_MOODS[(petCount - 1) % PET_MOODS.length]
      : readyBloom
        ? 'happy'
        : bootSync.phase === 'syncing'
          ? 'curious'
          : hovered
            ? baseMood === 'wink' || baseMood === 'happy'
              ? 'happy'
              : 'wink'
            : baseMood;

  const aura = isPayday ? 'payday' : isLateNight ? 'sky' : hint?.aura ?? 'clay';

  const baseHi = isPayday
    ? id
      ? 'Selamat gajian'
      : 'Happy payday'
    : isLateNight
      ? id
        ? 'Malam yang tenang'
        : 'Quiet evening'
      : id
        ? hr < 11
          ? 'Selamat pagi'
          : hr < 15
            ? 'Selamat siang'
            : hr < 19
              ? 'Selamat sore'
              : 'Selamat malam'
        : hr < 12
          ? 'Good morning'
          : hr < 18
            ? 'Good afternoon'
            : 'Good evening';
  const greeting = `${baseHi}${hint?.name ? `, ${hint.name}` : ''}.`;

  const statusText = (() => {
    if (allReady) {
      if (bootSync.phase === 'done' && (bootSync.imported ?? 0) > 0) {
        const imp = bootSync.imported ?? 0;
        return id
          ? `${imp} struk baru masuk, semua siap`
          : `${imp} new ${imp === 1 ? 'receipt' : 'receipts'} synced, all set`;
      }
      return id ? 'Semua siap — masuk kapan saja' : 'All set — ready when you are';
    }
    if (bootSync.phase === 'syncing') {
      return id ? 'Mengecek email struk terbaru…' : 'Checking your inbox for new receipts…';
    }
    if (slow) {
      return id ? 'Hampir siap — merapikan catatanmu…' : 'Almost ready — finishing up…';
    }
    if (ready && !storyReady) {
      return id ? 'Menyiapkan perjalanan siklusmu…' : 'Warming up your cycle story…';
    }
    return id ? 'Menyiapkan siklusmu…' : 'Setting up your cycle…';
  })();

  const handlePetMaxie = useCallback(
    (e: React.MouseEvent | React.KeyboardEvent) => {
      e.stopPropagation();
      if (enteringPortal) return;
      const next = petCount + 1;
      setPetCount(next);
      setBooping(true);
      setTimeout(() => setBooping(false), 380);

      const pool = id ? PET_WHISPERS_ID : PET_WHISPERS_EN;
      setWhisper(pool[(next - 1) % pool.length]);
      if (whisperTimer.current) window.clearTimeout(whisperTimer.current);
      whisperTimer.current = window.setTimeout(() => setWhisper(null), 2200);

      const batch: Spark[] = Array.from({ length: 5 }, (_, i) => {
        const angle = (-135 + i * 34 + (Math.random() * 14 - 7)) * (Math.PI / 180);
        const dist = 46 + Math.random() * 18;
        return {
          id: Date.now() + i + Math.random(),
          dx: Math.round(Math.cos(angle) * dist),
          dy: Math.round(Math.sin(angle) * dist),
          delay: i * 35,
        };
      });
      setSparks(prev => [...prev.slice(-6), ...batch]);
      setTimeout(() => {
        const ids = new Set(batch.map(b => b.id));
        setSparks(prev => prev.filter(sp => !ids.has(sp.id)));
      }, 800);
    },
    [petCount, id, enteringPortal],
  );

  const handleNextReflection = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (enteringPortal || reflections.length <= 1) return;
      setRefIdx(i => (i + 1) % reflections.length);
    },
    [reflections.length, enteringPortal],
  );

  const screenRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef({ x: 50, y: 42 });
  const curRef = useRef({ x: 50, y: 42 });
  const [ripples, setRipples] = useState<{ id: number; x: number; y: number }[]>([]);

  // Smoothly interpolate the warm ambient glow toward pointer (web) or phone tilt (mobile).
  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    let raf = 0;
    const tick = () => {
      const c = curRef.current;
      const t = targetRef.current;
      c.x += (t.x - c.x) * 0.1;
      c.y += (t.y - c.y) * 0.1;
      if (screenRef.current) {
        screenRef.current.style.setProperty('--gx', `${c.x.toFixed(2)}%`);
        screenRef.current.style.setProperty('--gy', `${c.y.toFixed(2)}%`);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    const onOrient = (e: DeviceOrientationEvent) => {
      if (e.gamma == null && e.beta == null) return;
      const gx = Math.min(86, Math.max(14, 50 + ((e.gamma ?? 0) / 35) * 36));
      const gy = Math.min(78, Math.max(16, 44 + (((e.beta ?? 45) - 45) / 32) * 30));
      targetRef.current = { x: gx, y: gy };
    };
    window.addEventListener('deviceorientation', onOrient, true);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('deviceorientation', onOrient, true);
    };
  }, []);

  const moveGlow = (clientX: number, clientY: number) => {
    const el = screenRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = Math.min(95, Math.max(5, ((clientX - r.left) / Math.max(1, r.width)) * 100));
    const y = Math.min(95, Math.max(5, ((clientY - r.top) / Math.max(1, r.height)) * 100));
    targetRef.current = { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (enteringPortal) return;
    moveGlow(e.clientX, e.clientY);
    const el = screenRef.current;
    if (el) {
      const r = el.getBoundingClientRect();
      const x = ((e.clientX - r.left) / Math.max(1, r.width)) * 100;
      const y = ((e.clientY - r.top) / Math.max(1, r.height)) * 100;
      const rid = Date.now() + Math.random();
      setRipples(prev => [...prev.slice(-3), { id: rid, x, y }]);
      setTimeout(() => setRipples(prev => prev.filter(p => p.id !== rid)), 950);
    }
    const DOE = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> } | undefined;
    if (typeof DOE?.requestPermission === 'function') {
      DOE.requestPermission().catch(() => {});
    }
  };

  const dateEyebrow = new Date().toLocaleDateString(id ? 'id-ID' : 'en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  const ringOffset = RING_CIRC * (1 - Math.min(100, Math.max(0, progress)) / 100);
  const bufferCount = hint?.bufferCount ?? 0;

  return (
    <div
      ref={screenRef}
      className={s.bootScreen}
      data-phase={timePhase}
      data-entering={enteringPortal || undefined}
      role="status"
      aria-label={statusText}
      onPointerMove={e => {
        if (!enteringPortal && e.pointerType !== 'touch') moveGlow(e.clientX, e.clientY);
      }}
      onPointerDown={handlePointerDown}
    >
      {/* Studio title-card + GTA-6 / Rockstar-inspired Maxie husky emblem portal fly-through mask */}
      {enteringPortal && (
        <div className={s.bootPortal} aria-hidden="true">
          <div className={s.bootPortalVignette} />
          <div className={s.bootPortalFlare} />
          <svg className={s.bootPortalSvg} viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice">
            <defs>
              <linearGradient id={gradId} x1="15%" y1="10%" x2="85%" y2="90%">
                <stop offset="0%" stopColor="var(--clay)" />
                <stop offset="55%" stopColor="var(--amber)" />
                <stop offset="100%" stopColor="var(--clay)" />
              </linearGradient>
              <mask id={maskId}>
                <rect x="-250" y="-250" width="600" height="600" fill="white" />
                <g className={s.bootPortalCutout}>
                  <g transform="translate(50 50) scale(0.22) translate(-32 -32)" fill="black">
                    <path d={MAXIE_LEFT_EAR} />
                    <path d={MAXIE_RIGHT_EAR} />
                    <path d={MAXIE_FACE} />
                  </g>
                </g>
              </mask>
            </defs>
            <rect
              x="-250"
              y="-250"
              width="600"
              height="600"
              fill="var(--bg)"
              mask={`url(#${maskId})`}
              className={s.bootPortalBackdrop}
            />
            <g className={s.bootPortalRim}>
              <g
                transform="translate(50 50) scale(0.22) translate(-32 -32)"
                fill="none"
                stroke={`url(#${gradId})`}
                strokeWidth="2.1"
                strokeLinejoin="round"
                strokeLinecap="round"
              >
                <path d={MAXIE_LEFT_EAR} />
                <path d={MAXIE_RIGHT_EAR} />
                <path d={MAXIE_FACE} />
              </g>
            </g>
          </svg>
          <div className={s.bootPortalWordmark}>
            <span>MAXIE</span>
          </div>
        </div>
      )}

      <div className={s.bootGlow} aria-hidden="true" />
      <div className={s.bootGrain} aria-hidden="true" />
      <div className={s.bootMotes} aria-hidden="true">
        {AMBIENT_MOTES.map((m, idx) => (
          <span
            key={idx}
            className={s.bootMote}
            style={{
              left: m.left,
              top: m.top,
              width: m.size,
              height: m.size,
              animationDuration: m.dur,
              animationDelay: m.delay,
              ['--mdx' as string]: m.dx,
              ['--mdy' as string]: m.dy,
            }}
          />
        ))}
      </div>
      <div className={s.bootSpotlight} aria-hidden="true" />
      {ripples.map(rp => (
        <span key={rp.id} className={s.bootRipple} style={{ left: `${rp.x}%`, top: `${rp.y}%` }} aria-hidden="true" />
      ))}

      <div className={s.bootStage} data-entering={enteringPortal || undefined}>
        <div className={s.bootHeader}>
          <span className={s.bootEyebrow}>{dateEyebrow}</span>
          {hint?.pulse && <span className={s.bootPulse}>{hint.pulse}</span>}
        </div>

        <div className={s.bootHaloWrap}>
          {readyBloom && <span className={s.bootRingBloom} aria-hidden="true" />}
          <svg className={s.bootRingSvg} viewBox="0 0 124 124" aria-hidden="true">
            <defs>
              <linearGradient id={ringGradId} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="var(--clay)" />
                <stop offset="60%" stopColor="var(--amber)" />
                <stop offset="100%" stopColor={allReady ? 'var(--good)' : 'var(--clay)'} />
              </linearGradient>
            </defs>
            <circle cx={62} cy={62} r={RING_RADIUS} className={s.bootRingTrack} />
            <circle
              cx={62}
              cy={62}
              r={RING_RADIUS}
              className={s.bootRingArc}
              data-ready={allReady || undefined}
              stroke={`url(#${ringGradId})`}
              strokeDasharray={RING_CIRC}
              strokeDashoffset={ringOffset}
              transform="rotate(-90 62 62)"
            />
          </svg>
          {whisper && (
            <span key={petCount} className={s.bootWhisper} aria-live="polite">
              {whisper}
            </span>
          )}
          {sparks.map(sp => (
            <span
              key={sp.id}
              className={s.bootSpark}
              style={{
                ['--dx' as string]: `${sp.dx}px`,
                ['--dy' as string]: `${sp.dy}px`,
                animationDelay: `${sp.delay}ms`,
              }}
              aria-hidden="true"
            />
          ))}
          <button
            type="button"
            className={`${s.bootHalo} ${s.bootHaloBtn}`}
            data-aura={aura}
            data-boop={booping || undefined}
            data-nod={readyBloom || undefined}
            aria-label={id ? 'Sapa Maxie' : 'Say hi to Maxie'}
            title={id ? 'Ketuk untuk menyapa Maxie' : 'Tap to say hi to Maxie'}
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
            onClick={handlePetMaxie}
          >
            <Logo size={62} mood={activeMood} followCursor />
          </button>
          {isMorningCup && (
            <span className={s.bootCup} aria-hidden="true" title="Morning coffee">
              <svg width={17} height={17} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 10h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5v-5Z" />
                <path d="M16 11.5h1.8a2.2 2.2 0 0 1 0 4.4H16" />
                <path className={s.bootSteam} d="M8.5 6.5c0-1.1.9-1.5.9-2.6M12.5 6.5c0-1.1.9-1.5.9-2.6" />
              </svg>
            </span>
          )}
        </div>

        <h1 className={s.bootGreeting}>{greeting}</h1>

        {!hint?.quiet && (
          <>
            <span className={s.bootRule} aria-hidden="true" />
            <button
              type="button"
              className={s.bootReflectionBtn}
              onClick={handleNextReflection}
              title={id ? 'Ketuk untuk melihat catatan lain' : 'Tap for another reflection'}
            >
              <span key={refIdx} className={s.bootReflection}>
                {reflections[refIdx]}
              </span>
              {reflections.length > 1 && (
                <span className={s.bootReflectionHint}>
                  <Icon d={IC.sparkle} size={11} />
                  <span>
                    {id ? 'Kutipan lain' : 'Another thought'} ({refIdx + 1}/{reflections.length})
                  </span>
                </span>
              )}
            </button>
          </>
        )}

        <span className={s.bootStatus}>{statusText}</span>

        <div className={s.bootActions}>
          {ready && bootSync.phase === 'syncing' && onSkipSync && (
            <button
              type="button"
              className={s.bootActionGhost}
              onClick={e => {
                e.stopPropagation();
                launchEnterAnimation(true, 'summary');
              }}
            >
              {id ? 'Masuk sambil sinkronkan' : 'Enter while syncing'}
            </button>
          )}
          {allReady && onEnter && (
            <>
              <button
                type="button"
                className={s.bootEnterBtn}
                onClick={e => {
                  e.stopPropagation();
                  launchEnterAnimation(false, 'summary');
                }}
              >
                <span>{id ? 'Masuk ke siklusmu' : 'Enter your cycle'}</span>
                <Icon d={IC.arrowRight} size={14} strokeWidth={2.1} />
              </button>
              <div className={s.bootShortcuts}>
                {bufferCount > 0 && (
                  <>
                    <button
                      type="button"
                      className={s.bootShortcutBtn}
                      onClick={e => {
                        e.stopPropagation();
                        launchEnterAnimation(false, 'buffer');
                      }}
                    >
                      {id ? `Rapikan ${bufferCount} di Buffer` : `Sort ${bufferCount} in Buffer`}
                    </button>
                    <span className={s.bootShortcutSep} aria-hidden="true">
                      /
                    </span>
                  </>
                )}
                <button
                  type="button"
                  className={s.bootShortcutBtn}
                  onClick={e => {
                    e.stopPropagation();
                    launchEnterAnimation(false, 'chat');
                  }}
                >
                  {id ? 'Tanya Maxie' : 'Ask Maxie'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

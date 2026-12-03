import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import s from '../styles/ui.module.css';
import { Logo, type MaxieMood } from './Logo';
import { IC, Icon } from './Icon';
import { getBootReflections, pickBootReflection, readBootHint } from '../lib/bootHint';
import type { BootDestination, BootSyncState } from '../lib/data';
import { useIsPhone } from '../lib/media';
import { isCycleStoryPreloaded, preloadCycleStory } from '../screens/story3d/preload';

const MIN_PROGRESS_MS = 1800;
const MAX_PROGRESS_MS = 5500;
const PORTAL_REVEAL_DELAY_MS = 240;
const PORTAL_TOTAL_MS = 1040;
const PORTAL_MOBILE_REVEAL_MS = 120;
const PORTAL_MOBILE_TOTAL_MS = 560;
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

type Spark = { id: number; dx: number; dy: number; rot: number; delay: number; kind: 'star' | 'heart' | 'dot' };

function computeBootProgress(bootAt: number, ready: boolean, allReady: boolean, syncing: boolean): number {
  const elapsed = Math.max(0, Date.now() - bootAt);
  if (allReady) return 100;
  if (ready && syncing) return 68 + Math.min(26, (elapsed / MAX_PROGRESS_MS) * 26);
  if (elapsed < MIN_PROGRESS_MS) return 10 + (elapsed / MIN_PROGRESS_MS) * 66;
  return 76 + Math.min(1, (elapsed - MIN_PROGRESS_MS) / (MAX_PROGRESS_MS - MIN_PROGRESS_MS)) * 16;
}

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
  const phone = useIsPhone();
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
  const [tapWaves, setTapWaves] = useState<number[]>([]);
  const [slow, setSlow] = useState(false);
  const [enteringPortal, setEnteringPortal] = useState(false);
  const [localStoryReady, setLocalStoryReady] = useState(() => isCycleStoryPreloaded());
  const whisperTimer = useRef<number | null>(null);
  const bloomTimer = useRef<number | null>(null);
  const wasReadyRef = useRef(false);
  const enterTimers = useRef<number[]>([]);
  const ringArcRef = useRef<SVGCircleElement>(null);
  const ringDotRef = useRef<SVGGElement>(null);
  const [initialPct] = useState(() => computeBootProgress(bootAt, ready, false, bootSync.phase === 'syncing'));
  const [initialRingOffset] = useState(() => RING_CIRC * (1 - initialPct / 100));
  const progressRef = useRef(initialPct);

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

  // Smooth orbital progress glide driven directly via DOM refs so 3D shader preloading stays 60fps.
  useEffect(() => {
    let raf = 0;
    let slowMarked = Date.now() - bootAt >= MAX_PROGRESS_MS;
    if (slowMarked) setSlow(true);

    const paint = (pct: number) => {
      const clamped = Math.max(0, Math.min(100, pct));
      if (ringArcRef.current) {
        ringArcRef.current.style.strokeDashoffset = (RING_CIRC * (1 - clamped / 100)).toFixed(2);
      }
      if (ringDotRef.current) {
        const deg = (clamped / 100) * 360;
        ringDotRef.current.style.transform = `rotate(${deg.toFixed(2)}deg)`;
        ringDotRef.current.style.opacity = clamped > 3 && !allReady ? '1' : '0';
      }
    };

    const tick = () => {
      const elapsed = Date.now() - bootAt;
      if (!slowMarked && elapsed >= MAX_PROGRESS_MS) {
        slowMarked = true;
        setSlow(true);
      }
      const target = computeBootProgress(bootAt, ready, allReady, bootSync.phase === 'syncing');
      const cur = progressRef.current;
      const next = allReady ? Math.min(100, cur + Math.max(1.1, (100 - cur) * 0.22)) : cur + (target - cur) * 0.14;
      progressRef.current = next;
      paint(next);
      if (!allReady || next < 99.6) raf = requestAnimationFrame(tick);
      else paint(100);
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

      const revealDelay = phone ? PORTAL_MOBILE_REVEAL_MS : PORTAL_REVEAL_DELAY_MS;
      const totalDuration = phone ? PORTAL_MOBILE_TOTAL_MS : PORTAL_TOTAL_MS;
      const tReveal = window.setTimeout(() => {
        onEntering?.();
      }, revealDelay);
      const tDone = window.setTimeout(() => {
        doneCb(dest);
      }, totalDuration);
      enterTimers.current.push(tReveal, tDone);
    },
    [enteringPortal, onEntering, onEnter, onSkipSync, phone],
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

  const mountedAt = useMemo(() => new Date(), []);
  const hr = mountedAt.getHours();
  const timePhase = hr >= 5 && hr < 11 ? 'morning' : hr >= 11 && hr < 16 ? 'afternoon' : hr >= 16 && hr < 20 ? 'dusk' : 'night';
  const isLateNight = hr >= 22 || hr < 5;
  const isMorningCup = hr >= 6 && hr < 11 && !hint?.quiet;
  const isPayday = !!hint?.isPayday;

  const baseMood = useMemo<MaxieMood>(() => {
    if (isPayday) return 'happy';
    if (isLateNight) return 'cozy';
    const pool: MaxieMood[] = ['calm', 'curious', 'wink'];
    return pool[(mountedAt.getMinutes() + mountedAt.getDate()) % pool.length];
  }, [isPayday, isLateNight, mountedAt]);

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

      const waveId = Date.now() + Math.random();
      setTapWaves(prev => [...prev.slice(-2), waveId]);
      setTimeout(() => setTapWaves(prev => prev.filter(w => w !== waveId)), 780);

      const pool = id ? PET_WHISPERS_ID : PET_WHISPERS_EN;
      setWhisper(pool[(next - 1) % pool.length]);
      if (whisperTimer.current) window.clearTimeout(whisperTimer.current);
      whisperTimer.current = window.setTimeout(() => setWhisper(null), 2200);

      const kinds: Spark['kind'][] = ['star', 'heart', 'dot', 'star', 'dot'];
      const batch: Spark[] = Array.from({ length: 6 }, (_, i) => {
        const angle = (-150 + i * 28 + (Math.random() * 14 - 7)) * (Math.PI / 180);
        const dist = 54 + Math.random() * 20;
        return {
          id: Date.now() + i + Math.random(),
          dx: Math.round(Math.cos(angle) * dist),
          dy: Math.round(Math.sin(angle) * dist),
          rot: Math.round((Math.random() - 0.5) * 44),
          delay: i * 32,
          kind: kinds[i % kinds.length],
        };
      });
      setSparks(prev => [...prev.slice(-8), ...batch]);
      setTimeout(() => {
        const ids = new Set(batch.map(b => b.id));
        setSparks(prev => prev.filter(sp => !ids.has(sp.id)));
      }, 850);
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
  const spotlightRef = useRef<HTMLDivElement>(null);
  const spotlightRafRef = useRef(0);
  const targetRef = useRef({ x: 0, y: 0 });
  const curRef = useRef({ x: 0, y: 0 });
  const [ripples, setRipples] = useState<{ id: number; x: number; y: number }[]>([]);

  const scheduleSpotlight = useCallback(() => {
    if (phone || spotlightRafRef.current) return;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const tick = () => {
      const c = curRef.current;
      const t = targetRef.current;
      c.x += (t.x - c.x) * 0.14;
      c.y += (t.y - c.y) * 0.14;
      if (spotlightRef.current) {
        spotlightRef.current.style.transform = `translate3d(${c.x.toFixed(1)}px, ${c.y.toFixed(1)}px, 0)`;
      }
      if (Math.hypot(t.x - c.x, t.y - c.y) >= 0.4) {
        spotlightRafRef.current = requestAnimationFrame(tick);
      } else {
        c.x = t.x;
        c.y = t.y;
        if (spotlightRef.current) {
          spotlightRef.current.style.transform = `translate3d(${c.x.toFixed(1)}px, ${c.y.toFixed(1)}px, 0)`;
        }
        spotlightRafRef.current = 0;
      }
    };
    spotlightRafRef.current = requestAnimationFrame(tick);
  }, [phone]);

  // Place desktop spotlight cleanly on initial paint and sleep RAF whenever idle or on phones.
  useEffect(() => {
    if (phone) {
      if (spotlightRafRef.current) {
        cancelAnimationFrame(spotlightRafRef.current);
        spotlightRafRef.current = 0;
      }
      return;
    }
    const r = screenRef.current?.getBoundingClientRect();
    const x = (r?.width ?? window.innerWidth) * 0.5;
    const y = (r?.height ?? window.innerHeight) * 0.42;
    targetRef.current = { x, y };
    curRef.current = { x, y };
    if (spotlightRef.current) {
      spotlightRef.current.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    }
    return () => {
      if (spotlightRafRef.current) {
        cancelAnimationFrame(spotlightRafRef.current);
        spotlightRafRef.current = 0;
      }
    };
  }, [phone]);

  const moveGlow = (clientX: number, clientY: number) => {
    if (phone) return;
    const el = screenRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = Math.min(r.width, Math.max(0, clientX - r.left));
    const y = Math.min(r.height, Math.max(0, clientY - r.top));
    targetRef.current = { x, y };
    scheduleSpotlight();
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (enteringPortal) return;
    if (!phone && e.pointerType !== 'touch') moveGlow(e.clientX, e.clientY);
    const el = screenRef.current;
    if (el) {
      const r = el.getBoundingClientRect();
      const x = ((e.clientX - r.left) / Math.max(1, r.width)) * 100;
      const y = ((e.clientY - r.top) / Math.max(1, r.height)) * 100;
      const rid = Date.now() + Math.random();
      setRipples(prev => [...prev.slice(-3), { id: rid, x, y }]);
      setTimeout(() => setRipples(prev => prev.filter(p => p.id !== rid)), 950);
    }
  };

  const dateEyebrow = useMemo(
    () =>
      mountedAt.toLocaleDateString(id ? 'id-ID' : 'en-GB', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      }),
    [mountedAt, id],
  );

  const bufferCount = hint?.bufferCount ?? 0;

  return (
    <div
      ref={screenRef}
      className={s.bootScreen}
      data-aura={aura}
      data-phase={timePhase}
      data-entering={enteringPortal || undefined}
      role="status"
      aria-label={statusText}
      onPointerMove={e => {
        if (!enteringPortal && e.pointerType !== 'touch') moveGlow(e.clientX, e.clientY);
      }}
      onPointerDown={handlePointerDown}
    >
      {/* GPU-composited mobile cross-fade emblem OR full desktop SVG mask zoom portal */}
      {enteringPortal &&
        (phone ? (
          <div className={s.bootPortalMobile} aria-hidden="true">
            <div className={s.bootPortalMobileBackdrop} />
            <svg className={s.bootPortalMobileEmblem} viewBox="0 0 64 64">
              <defs>
                <linearGradient id={gradId} x1="15%" y1="10%" x2="85%" y2="90%">
                  <stop offset="0%" stopColor="var(--clay)" />
                  <stop offset="55%" stopColor="var(--amber)" />
                  <stop offset="100%" stopColor="var(--clay)" />
                </linearGradient>
              </defs>
              <g
                fill="color-mix(in srgb, var(--clay) 10%, transparent)"
                stroke={`url(#${gradId})`}
                strokeWidth="2.1"
                strokeLinejoin="round"
                strokeLinecap="round"
              >
                <path d={MAXIE_LEFT_EAR} />
                <path d={MAXIE_RIGHT_EAR} />
                <path d={MAXIE_FACE} />
              </g>
            </svg>
            <div className={s.bootPortalWordmark}>
              <span>MAXIE</span>
            </div>
          </div>
        ) : (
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
        ))}

      <div className={s.bootGlow} aria-hidden="true" />
      {!phone && <div className={s.bootGrain} aria-hidden="true" />}
      <div className={s.bootMotes} aria-hidden="true">
        {(phone ? AMBIENT_MOTES.slice(0, 3) : AMBIENT_MOTES).map((m, idx) => (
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
      {!phone && <div ref={spotlightRef} className={s.bootSpotlight} aria-hidden="true" />}
      {ripples.map(rp => (
        <span key={rp.id} className={s.bootRipple} style={{ left: `${rp.x}%`, top: `${rp.y}%` }} aria-hidden="true" />
      ))}

      <div className={s.bootStage} data-entering={enteringPortal || undefined}>
        <div className={s.bootHeader}>
          <span className={s.bootEyebrow}>{dateEyebrow}</span>
          {hint?.pulse && <span className={s.bootPulse}>{hint.pulse}</span>}
        </div>

        <div className={s.bootHaloWrap}>
          <span className={s.bootHaloPulse} data-aura={aura} aria-hidden="true" />
          {readyBloom && <span className={s.bootRingBloom} aria-hidden="true" />}
          {tapWaves.map(idKey => (
            <span key={idKey} className={s.bootTapWave} aria-hidden="true" />
          ))}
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
              ref={ringArcRef}
              cx={62}
              cy={62}
              r={RING_RADIUS}
              className={s.bootRingArc}
              data-ready={allReady || undefined}
              stroke={`url(#${ringGradId})`}
              strokeDasharray={RING_CIRC}
              strokeDashoffset={initialRingOffset}
              transform="rotate(-90 62 62)"
            />
            <g ref={ringDotRef} className={s.bootRingDotWrap} style={{ transformOrigin: '62px 62px', opacity: 1 }}>
              <circle cx={62} cy={62 - RING_RADIUS} r={6.2} className={s.bootRingDotGlow} data-aura={aura} />
              <circle cx={62} cy={62 - RING_RADIUS} r={3.2} className={s.bootRingDot} data-aura={aura} />
            </g>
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
              data-kind={sp.kind}
              style={{
                ['--dx' as string]: `${sp.dx}px`,
                ['--dy' as string]: `${sp.dy}px`,
                ['--rot' as string]: `${sp.rot}deg`,
                animationDelay: `${sp.delay}ms`,
              }}
              aria-hidden="true"
            >
              {sp.kind === 'star' ? (
                <svg width={10} height={10} viewBox="0 0 16 16" fill="currentColor">
                  <path d="M8 0 9.9 6.1 16 8 9.9 9.9 8 16 6.1 9.9 0 8 6.1 6.1Z" />
                </svg>
              ) : sp.kind === 'heart' ? (
                <svg width={10} height={10} viewBox="0 0 16 16" fill="currentColor">
                  <path d="M8 14s-5.5-3.4-6.8-6.6A3.8 3.8 0 0 1 8 4.4a3.8 3.8 0 0 1 6.8 3C13.5 10.6 8 14 8 14Z" />
                </svg>
              ) : null}
            </span>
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
            <Logo size={62} mood={activeMood} followCursor={!phone} celebrate={booping} />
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

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import s from '../styles/ui.module.css';
import { Logo, type MaxieMood } from './Logo';
import { IC, Icon } from './Icon';
import { getBootReflections, pickBootReflection, readBootHint } from '../lib/bootHint';
import type { BootDestination, BootSyncState } from '../lib/data';
import { useIsPhone } from '../lib/media';
import { parseJournalHash } from '../screens/invest/journalRoute';

const MAX_PROGRESS_MS = 5500;
const ENTER_DURATION_MS = 380;
const RING_RADIUS = 59;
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

type Spark = { id: number; dx: number; dy: number; rot: number; delay: number; kind: 'star' | 'heart' | 'dot' };

/**
 * Calm editorial welcome & loading screen:
 * - Single-line date + cycle eyebrow, centered warm ambient glow, and live orbital progress ring
 * - Interactive Maxie mascot with playful pet sparkles and a morning coffee badge
 * - Short personal cycle reflection with 1-tap cycling (`Next · i/n`)
 * - Manual entry (Enter / Space / Enter your cycle) with a minimal Soft Lift & Dissolve transition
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
  const [mountStep, setMountStep] = useState(0);
  const whisperTimer = useRef<number | null>(null);
  const bloomTimer = useRef<number | null>(null);
  const wasReadyRef = useRef(false);
  const enterTimers = useRef<number[]>([]);
  const isJournalLink = useMemo(
    () => (typeof window !== 'undefined' ? parseJournalHash(window.location.hash).isJournal : false),
    [],
  );

  void preloadDone;

  const syncSettled = bootSync.phase !== 'syncing' && bootSync.phase !== 'idle';
  const allReady = ready && syncSettled;

  // Trigger a soft golden bloom around Maxie's orbital ring + gentle happy nod the instant everything is ready.
  useEffect(() => {
    if (allReady && !wasReadyRef.current) {
      wasReadyRef.current = true;
      setReadyBloom(true);
      if (bloomTimer.current) window.clearTimeout(bloomTimer.current);
      bloomTimer.current = window.setTimeout(() => setReadyBloom(false), 1150);
    }
  }, [allReady]);

  // Pure milestone-driven CSS transitions for 60fps ring progress with zero per-frame JS RAF loop.
  useEffect(() => {
    const t1 = window.setTimeout(() => setMountStep(1), 60);
    const rem = Math.max(0, MAX_PROGRESS_MS - (Date.now() - bootAt));
    const t2 = window.setTimeout(() => setSlow(true), rem);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [bootAt]);

  const pct = allReady
    ? 100
    : ready && bootSync.phase === 'syncing'
      ? 82
      : ready
        ? 74
        : mountStep > 0
          ? 48
          : 18;
  const ringOffset = Number((RING_CIRC * (1 - pct / 100)).toFixed(2));
  const ringDeg = Number(((pct / 100) * 360).toFixed(2));

  const launchEnterAnimation = useCallback(
    (skip = false, dest: BootDestination = 'summary') => {
      if (enteringPortal) return;
      const doneCb = skip ? onSkipSync ?? onEnter : onEnter;
      if (!doneCb) return;

      const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      setEnteringPortal(true);
      setWhisper(null);
      onEntering?.();

      const waitMs = reduced ? 180 : ENTER_DURATION_MS;
      const tDone = window.setTimeout(() => {
        doneCb(dest);
      }, waitMs);
      enterTimers.current.push(tDone);
    },
    [enteringPortal, onEntering, onEnter, onSkipSync],
  );

  // Allow Enter / Space once ready to enter the app.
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

  // Direct deep links (#journal/...) proceed immediately once ready; normal opens stay paused for user entry.
  useEffect(() => {
    if (!isJournalLink || !allReady || enteringPortal || !onEnter) return;
    const t = window.setTimeout(() => {
      launchEnterAnimation(false, 'summary');
    }, 120);
    return () => window.clearTimeout(t);
  }, [isJournalLink, allReady, enteringPortal, onEnter, launchEnterAnimation]);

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
      return id ? 'Semua siap — masuk…' : 'All set — entering…';
    }
    if (bootSync.phase === 'syncing') {
      return id ? 'Mengecek email struk terbaru…' : 'Checking your inbox for new receipts…';
    }
    if (slow) {
      return id ? 'Hampir siap — merapikan catatanmu…' : 'Almost ready — finishing up…';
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
        month: 'short',
      }),
    [mountedAt, id],
  );
  const shortPulse = hint?.pulse ? hint.pulse.split(',')[0].trim() : '';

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
      {!phone && <div className={s.bootGrain} aria-hidden="true" />}
      {!phone && <div ref={spotlightRef} className={s.bootSpotlight} aria-hidden="true" />}
      {ripples.map(rp => (
        <span key={rp.id} className={s.bootRipple} style={{ left: `${rp.x}%`, top: `${rp.y}%` }} aria-hidden="true" />
      ))}

      <div className={s.bootStage} data-entering={enteringPortal || undefined}>
        <span className={s.bootEyebrow}>
          {dateEyebrow}
          {shortPulse ? ` · ${shortPulse}` : ''}
        </span>

        <div className={s.bootHaloWrap}>
          {readyBloom && <span className={s.bootRingBloom} aria-hidden="true" />}
          {tapWaves.map(idKey => (
            <span key={idKey} className={s.bootTapWave} aria-hidden="true" />
          ))}
          <svg className={s.bootRingSvg} viewBox="0 0 132 132" aria-hidden="true">
            <defs>
              <linearGradient id={ringGradId} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="var(--clay)" />
                <stop offset="60%" stopColor="var(--amber)" />
                <stop offset="100%" stopColor={allReady ? 'var(--good)' : 'var(--clay)'} />
              </linearGradient>
            </defs>
            <circle cx={66} cy={66} r={RING_RADIUS} className={s.bootRingTrack} />
            <circle
              cx={66}
              cy={66}
              r={RING_RADIUS}
              className={s.bootRingArc}
              data-ready={allReady || undefined}
              stroke={`url(#${ringGradId})`}
              strokeDasharray={RING_CIRC}
              strokeDashoffset={ringOffset}
              transform="rotate(-90 66 66)"
            />
            <g
              className={s.bootRingDotWrap}
              style={{
                transformOrigin: '66px 66px',
                transform: `rotate(${ringDeg}deg)`,
                opacity: pct > 3 && !allReady ? 1 : 0,
              }}
            >
              <circle cx={66} cy={66 - RING_RADIUS} r={5.4} className={s.bootRingDotGlow} data-aura={aura} />
              <circle cx={66} cy={66 - RING_RADIUS} r={2.8} className={s.bootRingDot} data-aura={aura} />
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
            <Logo size={64} mood={activeMood} followCursor={!phone} celebrate={booping} />
          </button>
          {isMorningCup && (
            <span className={s.bootCup} aria-hidden="true" title="Morning check-in">
              <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                <path d="M17 8h1a4 4 0 1 1 0 8h-1" />
                <path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z" />
                <line className={s.bootSteam} x1="6" y1="2" x2="6" y2="4" />
                <line className={s.bootSteam} x1="10" y1="2" x2="10" y2="4" />
              </svg>
            </span>
          )}
        </div>

        <h1 className={s.bootGreeting}>{greeting}</h1>

        {!hint?.quiet && (
          <div className={s.bootInsight}>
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
                    {id ? 'Berikutnya' : 'Next'} · {refIdx + 1}/{reflections.length}
                  </span>
                </span>
              )}
            </button>
          </div>
        )}

        {!allReady && <span className={s.bootStatus}>{statusText}</span>}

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
          {allReady && onEnter && !isJournalLink && (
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
                <Icon d={IC.arrowRight} size={14} strokeWidth={1.9} />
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

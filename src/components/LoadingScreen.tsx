import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import s from '../styles/ui.module.css';
import { Logo, type MaxieMood } from './Logo';
import { IC, Icon } from './Icon';
import { getBootReflections, pickBootReflection, readBootHint } from '../lib/bootHint';
import type { BootSyncState } from '../lib/data';
import { isCycleStoryPreloaded, preloadCycleStory } from '../screens/story3d/preload';

const MIN_LOAD_MS = 2800;
const MAX_PROGRESS_MS = 5500;

const PET_MOODS: MaxieMood[] = ['happy', 'wink', 'curious', 'cozy'];

const PET_WHISPERS_EN = [
  'Good to see you!',
  'Tail wagging, almost set.',
  'Keeping an eye on your cycle.',
  'Fresh receipts, calm mind.',
];

const PET_WHISPERS_ID = [
  'Senang bertemu lagi!',
  'Ekor bergoyang, sebentar lagi siap.',
  'Menjaga ritme siklusmu.',
  'Struk rapi, pikiran tenang.',
];

type Spark = { id: number; dx: number; dy: number; delay: number };

/**
 * Interactive, warm editorial loading screen:
 * - Syncs your Gmail receipts automatically right on open (with live step feedback & skip option)
 * - Pet/tap Maxie for playful mood reactions, gentle spring bounce, sparkles, and warm whispers
 * - Tap the reflection quote to shuffle through your personalized habits and calm reminders
 * - Cursor/tilt-reactive warm ambient glow & tap ripples
 */
export function LoadingScreen({
  bootAt,
  ready = false,
  preloadDone = false,
  bootSync = { phase: 'idle' },
  onEnter,
  onSkipSync,
}: {
  bootAt: number;
  ready?: boolean;
  preloadDone?: boolean;
  bootSync?: BootSyncState;
  onEnter?: () => void;
  onSkipSync?: () => void;
}) {
  const hint = useMemo(() => readBootHint(), []);
  const id = hint?.lang === 'id';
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
  const [whisper, setWhisper] = useState<string | null>(null);
  const [sparks, setSparks] = useState<Spark[]>([]);
  const [progress, setProgress] = useState(8);
  const [slow, setSlow] = useState(false);
  const [localStoryReady, setLocalStoryReady] = useState(() => isCycleStoryPreloaded());
  const whisperTimer = useRef<number | null>(null);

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

  // Smooth progress glide reacting to real boot phases (data load -> inbox sync -> ready).
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const elapsed = Date.now() - bootAt;
      if (elapsed >= MAX_PROGRESS_MS) setSlow(true);
      const baseTarget = allReady
        ? Math.min(100, Math.max(88, (elapsed / MIN_LOAD_MS) * 100))
        : ready && bootSync.phase === 'syncing'
          ? 64 + Math.min(28, (elapsed / MAX_PROGRESS_MS) * 28)
          : elapsed < MIN_LOAD_MS
            ? 8 + (elapsed / MIN_LOAD_MS) * 72
            : 80 + Math.min(1, (elapsed - MIN_LOAD_MS) / (MAX_PROGRESS_MS - MIN_LOAD_MS)) * 14;
      setProgress(baseTarget);
      if (elapsed < MAX_PROGRESS_MS + 400 || !allReady) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [allReady, ready, bootSync.phase, bootAt]);

  // Allow Enter / Space to enter once ready.
  useEffect(() => {
    if (!allReady || !onEnter) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'BUTTON') return;
        e.preventDefault();
        onEnter();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [allReady, onEnter]);

  useEffect(
    () => () => {
      if (whisperTimer.current) window.clearTimeout(whisperTimer.current);
    },
    [],
  );

  const hr = new Date().getHours();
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

  const syncLabel = (() => {
    if (bootSync.phase === 'syncing') {
      return id ? 'Mengecek email struk terbaru…' : 'Checking your inbox for new receipts…';
    }
    if (bootSync.phase === 'done') {
      const imp = bootSync.imported ?? 0;
      if (imp > 0) {
        return id
          ? `${imp} struk baru masuk`
          : `${imp} new ${imp === 1 ? 'receipt' : 'receipts'} synced`;
      }
      return id ? 'Email sudah terbaru' : 'Inbox is up to date';
    }
    if (bootSync.phase === 'error') {
      return id ? 'Sinkronisasi email dilewati dulu' : 'Skipped inbox sync for now';
    }
    return null;
  })();

  const statusText = allReady
    ? syncLabel && bootSync.phase === 'done'
      ? id
        ? `${syncLabel} — siap masuk`
        : `${syncLabel} — ready when you are`
      : id
        ? 'Siap — ketuk untuk masuk'
        : 'Ready — tap anywhere to enter'
    : bootSync.phase === 'syncing'
      ? syncLabel!
      : slow
        ? id
          ? 'Hampir siap — menyinkronkan catatanmu…'
          : 'Almost ready — finishing up…'
        : ready && !storyReady
          ? id
            ? 'Menyiapkan perjalanan siklusmu…'
            : 'Warming up your cycle story…'
          : id
            ? 'Menyiapkan siklusmu…'
            : 'Setting up your cycle…';

  const handlePetMaxie = useCallback(
    (e: React.MouseEvent | React.KeyboardEvent) => {
      e.stopPropagation();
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
        const dist = 42 + Math.random() * 18;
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
    [petCount, id],
  );

  const handleNextReflection = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (reflections.length <= 1) return;
      setRefIdx(i => (i + 1) % reflections.length);
    },
    [reflections.length],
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

  const showSyncStep = bootSync.phase === 'syncing' || bootSync.phase === 'done' || bootSync.phase === 'error';

  return (
    <div
      ref={screenRef}
      className={s.bootScreen}
      role="status"
      aria-label={statusText}
      onPointerMove={e => {
        if (e.pointerType !== 'touch') moveGlow(e.clientX, e.clientY);
      }}
      onPointerDown={handlePointerDown}
      onClick={allReady && onEnter ? onEnter : undefined}
      style={allReady && onEnter ? { cursor: 'pointer' } : undefined}
    >
      <div className={s.bootGlow} aria-hidden="true" />
      <div className={s.bootSpotlight} aria-hidden="true" />
      {ripples.map(rp => (
        <span key={rp.id} className={s.bootRipple} style={{ left: `${rp.x}%`, top: `${rp.y}%` }} aria-hidden="true" />
      ))}
      <div className={s.bootStage}>
        <span className={s.bootEyebrow}>{dateEyebrow}</span>
        <div className={s.bootHaloWrap}>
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

        <div className={s.bootTrack} aria-hidden="true">
          <span className={s.bootFill} style={{ width: `${Math.min(100, progress).toFixed(1)}%` }} />
        </div>

        <div className={s.bootSteps} aria-live="polite">
          <span className={s.bootStep} data-done={ready || undefined} data-active={!ready || undefined}>
            <Icon d={ready ? IC.check : IC.calendar} size={12} strokeWidth={2.2} />
            <span>{id ? 'Siklus' : 'Cycle'}</span>
          </span>
          {showSyncStep && (
            <>
              <span className={s.bootStepSep} aria-hidden="true" />
              <span
                className={s.bootStep}
                data-done={bootSync.phase === 'done' || undefined}
                data-active={bootSync.phase === 'syncing' || undefined}
              >
                <span className={bootSync.phase === 'syncing' ? s.syncSpin : undefined} style={{ display: 'inline-flex' }}>
                  <Icon d={bootSync.phase === 'done' ? IC.check : IC.refresh} size={12} strokeWidth={2.2} />
                </span>
                <span>
                  {bootSync.phase === 'syncing'
                    ? id
                      ? 'Cek email'
                      : 'Inbox sync'
                    : bootSync.phase === 'done' && (bootSync.imported ?? 0) > 0
                      ? `+${bootSync.imported}`
                      : id
                        ? 'Email aman'
                        : 'Inbox'}
                </span>
              </span>
            </>
          )}
        </div>

        <span className={s.bootStatus}>{statusText}</span>

        <div className={s.bootActions}>
          {ready && bootSync.phase === 'syncing' && onSkipSync && (
            <button
              type="button"
              className={s.bootActionGhost}
              onClick={e => {
                e.stopPropagation();
                onSkipSync();
              }}
            >
              {id ? 'Masuk sambil sinkronkan' : 'Enter while syncing'}
            </button>
          )}
          {allReady && onEnter && (
            <button
              type="button"
              className={s.bootEnterBtn}
              onClick={e => {
                e.stopPropagation();
                onEnter();
              }}
            >
              <span>{id ? 'Masuk ke siklusmu' : 'Enter your cycle'}</span>
              <Icon d={IC.arrowRight} size={14} strokeWidth={2.1} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

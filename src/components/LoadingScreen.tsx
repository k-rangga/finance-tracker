import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import s from '../styles/ui.module.css';
import { Logo, type MaxieMood } from './Logo';
import { IC, Icon } from './Icon';
import { readBootHint } from '../lib/bootHint';
import type { BootDestination, BootSyncState } from '../lib/data';
import { useIsPhone } from '../lib/media';
import { parseJournalHash } from '../screens/invest/journalRoute';

const MAX_PROGRESS_MS = 5500;
const ENTER_DURATION_MS = 380;
const RING_RADIUS = 48;
const RING_CIRC = 2 * Math.PI * RING_RADIUS;

const PET_MOODS: MaxieMood[] = ['happy', 'wink', 'curious', 'cozy'];

/**
 * Pure minimal welcome & loading screen:
 * - Centered Maxie inside a hairline circular progress ring
 * - Time-aware serif greeting
 * - Single fixed-height slot that cross-fades from quiet status to Enter (tap anywhere to enter)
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

  const [hovered, setHovered] = useState(false);
  const [petCount, setPetCount] = useState(0);
  const [booping, setBooping] = useState(false);
  const [slow, setSlow] = useState(false);
  const [enteringPortal, setEnteringPortal] = useState(false);
  const [mountStep, setMountStep] = useState(0);
  const boopTimer = useRef<number | null>(null);
  const enterTimers = useRef<number[]>([]);
  const isJournalLink = useMemo(
    () => (typeof window !== 'undefined' ? parseJournalHash(window.location.hash).isJournal : false),
    [],
  );

  void preloadDone;

  const syncSettled = bootSync.phase !== 'syncing' && bootSync.phase !== 'idle';
  const allReady = ready && syncSettled;

  // Milestone-driven CSS transitions for 60fps ring progress with zero RAF loop.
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
      ? 86
      : ready
        ? 76
        : mountStep > 0
          ? 48
          : 18;
  const ringOffset = Number((RING_CIRC * (1 - pct / 100)).toFixed(2));

  const launchEnterAnimation = useCallback(
    (skip = false, dest: BootDestination = 'summary') => {
      if (enteringPortal) return;
      const doneCb = skip ? onSkipSync ?? onEnter : onEnter;
      if (!doneCb) return;

      const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      setEnteringPortal(true);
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
      if (boopTimer.current) window.clearTimeout(boopTimer.current);
      for (const t of enterTimers.current) window.clearTimeout(t);
    },
    [],
  );

  const mountedAt = useMemo(() => new Date(), []);
  const hr = mountedAt.getHours();
  const isLateNight = hr >= 22 || hr < 5;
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
      setPetCount(prev => prev + 1);
      setBooping(true);
      if (boopTimer.current) window.clearTimeout(boopTimer.current);
      boopTimer.current = window.setTimeout(() => setBooping(false), 380);
    },
    [enteringPortal],
  );

  const shortPulse = hint?.pulse ? hint.pulse.split(',')[0].trim() : '';
  const canTapEnter = !isJournalLink && ((allReady && !!onEnter) || (ready && bootSync.phase === 'syncing' && !!onSkipSync));

  return (
    <div
      className={s.bootScreen}
      data-aura={aura}
      data-ready={canTapEnter || undefined}
      data-entering={enteringPortal || undefined}
      role="status"
      aria-label={statusText}
      onClick={() => {
        if (allReady && onEnter && !isJournalLink) {
          launchEnterAnimation(false, 'summary');
        } else if (ready && bootSync.phase === 'syncing' && onSkipSync && !isJournalLink) {
          launchEnterAnimation(true, 'summary');
        }
      }}
    >
      <div className={s.bootStage} data-entering={enteringPortal || undefined}>
        <div className={s.bootHaloWrap}>
          <svg className={s.bootRingSvg} viewBox="0 0 104 104" aria-hidden="true">
            <circle cx={52} cy={52} r={RING_RADIUS} className={s.bootRingTrack} />
            <circle
              cx={52}
              cy={52}
              r={RING_RADIUS}
              className={s.bootRingArc}
              data-ready={allReady || undefined}
              strokeDasharray={RING_CIRC}
              strokeDashoffset={ringOffset}
              transform="rotate(-90 52 52)"
            />
          </svg>
          <button
            type="button"
            className={s.bootHaloBtn}
            data-boop={booping || undefined}
            aria-label={id ? 'Sapa Maxie' : 'Say hi to Maxie'}
            title={id ? 'Ketuk untuk menyapa Maxie' : 'Tap to say hi to Maxie'}
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
            onClick={handlePetMaxie}
          >
            <Logo size={56} mood={activeMood} followCursor={!phone} celebrate={booping} />
          </button>
        </div>

        <h1 className={s.bootGreeting}>{greeting}</h1>

        <div className={s.bootFooter}>
          {!allReady ? (
            <span key="loading" className={s.bootStatus}>
              {bootSync.phase === 'syncing'
                ? id
                  ? 'Menyinkronkan struk…'
                  : 'Syncing receipts…'
                : shortPulse || statusText}
            </span>
          ) : (
            onEnter && !isJournalLink && (
              <button
                key="ready"
                type="button"
                className={s.bootEnterBtn}
                onClick={e => {
                  e.stopPropagation();
                  launchEnterAnimation(false, 'summary');
                }}
              >
                <span>{id ? 'Masuk' : 'Enter'}</span>
                <Icon d={IC.arrowRight} size={13} strokeWidth={1.85} />
              </button>
            )
          )}
        </div>
      </div>
    </div>
  );
}

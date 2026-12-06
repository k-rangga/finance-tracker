import { useEffect, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import s from '../styles/ui.module.css';

export function SkeletonBlock({
  width = '100%',
  height = 14,
  radius = 8,
  style,
}: {
  width?: number | string;
  height?: number | string;
  radius?: number | string;
  style?: CSSProperties;
}) {
  return (
    <span
      className={s.skelBlock}
      aria-hidden="true"
      style={{
        width,
        height,
        borderRadius: radius,
        ...style,
      }}
    />
  );
}

/**
 * Compact editorial pill spinner used consistently across dialogs, inline actions, and lazy routes.
 * When `delayed` is true, waits 150ms before appearing so preloaded or cached views show zero flash.
 */
export function LoadingPill({
  label,
  delayed = false,
  overlay = false,
  centered = false,
}: {
  label: string;
  delayed?: boolean;
  overlay?: boolean;
  centered?: boolean;
}) {
  const [shown, setShown] = useState(!delayed);

  useEffect(() => {
    if (!delayed) return;
    const t = window.setTimeout(() => setShown(true), 150);
    return () => window.clearTimeout(t);
  }, [delayed]);

  if (!shown) return null;

  const pill = (
    <span className={s.loadingPill} role="status" aria-live="polite">
      <span className={s.loadingSpinner} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );

  if (overlay) {
    return <div className={s.loadingOverlay}>{pill}</div>;
  }
  if (centered) {
    return <div className={s.loadingCenter}>{pill}</div>;
  }
  return pill;
}

/** Layout-matched skeleton while the Invest / Portfolio bundle loads. */
export function PortfolioSkeleton() {
  return (
    <div className={s.skelStack} role="status" aria-label="Loading portfolio">
      <div className={s.skelRow} style={{ justifyContent: 'space-between' }}>
        <div className={s.skelRow}>
          <SkeletonBlock width={82} height={32} radius={999} />
          <SkeletonBlock width={72} height={32} radius={999} />
          <SkeletonBlock width={76} height={32} radius={999} />
          <SkeletonBlock width={74} height={32} radius={999} />
        </div>
        <SkeletonBlock width={104} height={32} radius={999} />
      </div>
      <div className={s.skelCard}>
        <div className={s.skelRow} style={{ justifyContent: 'space-between' }}>
          <SkeletonBlock width={132} height={13} />
          <SkeletonBlock width={84} height={22} radius={999} />
        </div>
        <SkeletonBlock width={196} height={32} radius={10} />
        <div className={s.skelRow} style={{ gap: 18 }}>
          <SkeletonBlock width={90} height={14} />
          <SkeletonBlock width={90} height={14} />
          <SkeletonBlock width={90} height={14} />
        </div>
      </div>
      <div className={s.skelCard}>
        <SkeletonBlock width={150} height={15} />
        <SkeletonBlock width="100%" height={42} radius={10} />
        <SkeletonBlock width="100%" height={42} radius={10} />
        <SkeletonBlock width="84%" height={42} radius={10} />
      </div>
    </div>
  );
}

/** Editorial feed card skeletons while journal entries fetch for the first time. */
export function JournalFeedSkeleton() {
  return (
    <div className={s.subFeedList} role="status" aria-label="Loading your journal">
      {[true, false, false].map((withThumb, idx) => (
        <div key={idx} className={s.subFeedCard} style={{ cursor: 'default' }}>
          <div className={s.subFeedMain} style={{ gap: 10 }}>
            <div className={s.skelRow}>
              <SkeletonBlock width={72} height={18} radius={999} />
              <SkeletonBlock width={86} height={12} />
            </div>
            <SkeletonBlock width={idx === 0 ? '68%' : '54%'} height={22} radius={8} />
            <SkeletonBlock width="94%" height={13} />
            <SkeletonBlock width="72%" height={13} />
          </div>
          {withThumb && (
            <div className={s.subFeedThumb}>
              <SkeletonBlock width="100%" height="100%" radius={12} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** Full-screen editor skeleton matching JournalEditor so opening an entry never flashes or jumps. */
export function JournalEditorSkeleton() {
  const el = (
    <div className={s.subFullScreen} role="status" aria-label="Loading editor">
      <header className={s.subFsBar}>
        <div className={s.subFsBarLeft}>
          <SkeletonBlock width={68} height={28} radius={999} />
          <LoadingPill label="Opening editor…" />
        </div>
        <div className={s.subFsBarRight}>
          <SkeletonBlock width={68} height={28} radius={999} />
          <SkeletonBlock width={74} height={28} radius={999} />
        </div>
      </header>
      <div className={s.subFsScroll}>
        <div className={s.subFsInner}>
          <div className={s.subFsCanvas} style={{ gap: 14, paddingTop: 28 }}>
            <SkeletonBlock width={180} height={16} radius={999} />
            <SkeletonBlock width="62%" height={34} radius={10} />
            <SkeletonBlock width="42%" height={18} radius={8} />
            <div style={{ marginTop: 18, display: 'flex', flexDirection: 'column', gap: 11 }}>
              <SkeletonBlock width="96%" height={15} />
              <SkeletonBlock width="88%" height={15} />
              <SkeletonBlock width="92%" height={15} />
              <SkeletonBlock width="64%" height={15} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(el, document.body) : el;
}

/** Compact reflection thread skeletons inside the Journal article reader. */
export function ReflectionsSkeleton() {
  return (
    <div className={s.subCommentList} role="status" aria-label="Loading reflections">
      {[0, 1].map(idx => (
        <div key={idx} className={s.subCommentItem} style={{ gap: 8 }}>
          <div className={s.skelRow}>
            <SkeletonBlock width={64} height={12} />
            <SkeletonBlock width={90} height={12} />
          </div>
          <SkeletonBlock width={idx === 0 ? '88%' : '72%'} height={14} />
        </div>
      ))}
    </div>
  );
}

/** 6-tile placeholder grid while stock cover photos load. */
export function StockPhotoGridSkeleton() {
  return (
    <div className={s.subStockGrid} role="status" aria-label="Searching photos">
      {Array.from({ length: 6 }, (_, idx) => (
        <div key={idx} className={s.subStockItem} style={{ pointerEvents: 'none' }}>
          <SkeletonBlock width="100%" height="100%" radius={0} />
        </div>
      ))}
    </div>
  );
}

/** Tall warm shimmer placeholder for ReceiptPreview before image/PDF bytes arrive. */
export function ReceiptSkeleton() {
  return (
    <div className={s.skelReceiptCard} role="status" aria-label="Loading receipt">
      <LoadingPill label="Loading receipt…" />
    </div>
  );
}

/** Layout-matched skeleton while lazy main tabs (Categories, Transactions, Savings plan) load. */
export function ScreenSkeleton({ variant = 'list' }: { variant?: 'categories' | 'list' | 'plan' }) {
  if (variant === 'categories') {
    return (
      <div className={s.skelStack} role="status" aria-label="Loading categories">
        <div className={s.skelCard}>
          <div className={s.skelRow} style={{ justifyContent: 'space-between' }}>
            <SkeletonBlock width={140} height={18} />
            <SkeletonBlock width={96} height={26} radius={999} />
          </div>
          <SkeletonBlock width="100%" height={10} radius={999} />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 14 }}>
          {Array.from({ length: 6 }, (_, idx) => (
            <div key={idx} className={s.skelCard}>
              <div className={s.skelRow} style={{ justifyContent: 'space-between' }}>
                <SkeletonBlock width={96} height={15} />
                <SkeletonBlock width={48} height={14} />
              </div>
              <SkeletonBlock width="70%" height={20} />
              <SkeletonBlock width="100%" height={8} radius={999} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (variant === 'plan') {
    return (
      <div className={s.skelStack} role="status" aria-label="Loading savings plan">
        <div className={s.skelRow}>
          <SkeletonBlock width={92} height={32} radius={999} />
          <SkeletonBlock width={96} height={32} radius={999} />
          <SkeletonBlock width={104} height={32} radius={999} />
        </div>
        <div className={s.skelCard}>
          <SkeletonBlock width={160} height={16} />
          <SkeletonBlock width={210} height={30} radius={10} />
          <SkeletonBlock width="88%" height={13} />
        </div>
        <div className={s.skelCard}>
          <SkeletonBlock width={140} height={15} />
          <SkeletonBlock width="100%" height={44} radius={10} />
          <SkeletonBlock width="92%" height={44} radius={10} />
        </div>
      </div>
    );
  }

  return (
    <div className={s.skelStack} role="status" aria-label="Loading transactions">
      <div className={s.skelRow} style={{ justifyContent: 'space-between' }}>
        <div className={s.skelRow}>
          <SkeletonBlock width={90} height={32} radius={999} />
          <SkeletonBlock width={86} height={32} radius={999} />
          <SkeletonBlock width={110} height={32} radius={999} />
        </div>
        <SkeletonBlock width={180} height={32} radius={999} />
      </div>
      <div className={s.skelCard}>
        {Array.from({ length: 5 }, (_, idx) => (
          <div key={idx} className={s.skelRow} style={{ justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minWidth: 140 }}>
              <SkeletonBlock width={idx % 2 === 0 ? '48%' : '38%'} height={14} />
              <SkeletonBlock width="28%" height={11} />
            </div>
            <SkeletonBlock width={76} height={15} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Shared glass pill loader across SummaryRituals (Suspense) and CycleStoryCanvas (WebGL warm-up). */
export function StoryLoadingOverlay({ label, progress = 0.14 }: { label: string; progress?: number }) {
  return (
    <div className={s.storyLoadingWrap} role="status" aria-live="polite">
      <div className={s.storyLoadingPill}>
        <span className={s.storyLoadingSpinner} aria-hidden="true" />
        <div className={s.storyLoadingMeta}>
          <span className={s.storyLoadingText}>{label}</span>
          <div className={s.storyLoadingTrack} aria-hidden="true">
            <div
              className={s.storyLoadingFill}
              style={{ transform: `scaleX(${Math.max(0.08, Math.min(1, progress))})` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

---
description: Workspace guardrails for Maxie (finance-tracker) covering portals, TipTap editor safety, cross-account UI consistency, charts, and verification.
---

# Maxie Engineering & UI Guardrails

## UI Layout, Portals & Focus States
- Never animate `transform`, `filter`, or `perspective` on page/tab transition wrappers (e.g. `.fadeReveal`); keep reveal keyframes `opacity`-only so `position: fixed` overlays are never trapped inside a child stacking/containing block.
- Always render full-screen overlays and their lazy loading skeletons (`.subFullScreen`, `JournalEditor`, `JournalEditorSkeleton`, `JournalReader`) via `createPortal(..., document.body)`.
- Keep primary view tab lists anchored at the same left coordinate across all views; place scope switchers and secondary filters inside `.invFilters`, not before primary tabs.
- Align toolbar controls (`Select size="sm"`, `.sxMiniSeg`, `.invSearch`, `.subSearch`, `.invFilterBtn`) to `32px` height. Show search inside `<Select>` only when `options.length > 6`.
- Use subtle border-tint + soft `2px` inner halo for focused compact inputs/pickers rather than heavy detached outer outlines.
- Use zero emojis in UI copy or source files; use existing icon keys from `src/components/Icon.tsx`.

## TipTap / Journal Editor Invariants
- Never follow a TipTap `insertContent` / `insertContentAt` containing a selectable `atom: true` node (`journalTrade`, `journalImage`) with a second `insertContent` call—TipTap leaves a `NodeSelection` on the atom node and the second call replaces it. Construct all blocks together (e.g. `buildInlineTradeNodes`) and insert once at top-level block boundaries (`before(1)..after(1)` on empty paragraphs, `after(1)` otherwise).
- Only leading top-pinned trades group into `GroupedLinkedTradesCard`; inline `[[trade:...]]` blocks in body prose stay standalone cards in place.
- Flush TipTap ProseMirror state to synchronous `localStorage` draft backups on edit, `pagehide`, `beforeunload`, and unmount so save failures or navigation never drop writing.
- Add round-trip unit tests (`Markdown -> parseJournalBlocks / bodyToEditorHtml -> tiptapDocToMarkdown`) in `src/lib/journal.test.ts` whenever changing editor serialization or list/block formatting.

## Cross-Account State, Habit Grid & Charts
- Derive summary strips, status text, and refresh handlers from one resolved `accountScope` (`view === 'insights' ? insightsScope : world`), keeping `Stocks & crypto` and `Perps` layouts symmetric and keeping the filter bar mounted above disconnected-wallet states.
- Keep `JournalHabitCard` collapsed view as a horizontal 14-day strip (`last14Days`) and expanded view as a 52-week full-year grid spanning 100% width with non-overlapping month labels.
- In SVG line charts (`Progress.tsx`, `CurrentPortfolio.tsx`), use `computeChartScale` from `src/screens/invest/history.ts`, directional vertical gradients under the value path (never self-intersecting polygons), single SVG pointer scrubbing, and edge-aligned X ticks.

## Code Style, Verification & Git
- `tsconfig.json` enforces `strict`, `noUnusedLocals`, and `noUnusedParameters`—check `npm run typecheck` alongside `npm run test:journal`, `npm run test:invest`, relevant unit suites, and `npm run build:web` before finishing changes.
- Commit author name: `git -c user.name="Rangga" commit -m "..."`.

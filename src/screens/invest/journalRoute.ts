export type JournalRoute = {
  isJournal: boolean;
  entryId: string | null;
  mode: 'feed' | 'read' | 'edit';
};

/**
 * Parses URL hashes for the Journal tab:
 * - `#journal` -> feed
 * - `#journal/<id>` -> reader for entry `<id>`
 * - `#journal/<id>/edit` -> editor for entry `<id>`
 * Safely ignores unrelated hashes (e.g. Supabase OAuth `#access_token=...`).
 */
export function parseJournalHash(hash: string): JournalRoute {
  const clean = hash.replace(/^#/, '');
  if (clean === 'journal' || clean === 'journal/') {
    return { isJournal: true, entryId: null, mode: 'feed' };
  }
  if (!clean.startsWith('journal/')) {
    return { isJournal: false, entryId: null, mode: 'feed' };
  }
  const rest = clean.slice('journal/'.length);
  const parts = rest.split('/').filter(Boolean);
  if (parts.length === 0) {
    return { isJournal: true, entryId: null, mode: 'feed' };
  }
  let entryId: string | null = parts[0];
  try {
    entryId = decodeURIComponent(parts[0]);
  } catch {
    // Keep raw segment if malformed percent-encoding.
  }
  const mode = parts[1] === 'edit' ? 'edit' : 'read';
  return { isJournal: true, entryId: entryId || null, mode };
}

/** Builds a shareable/bookmarkable hash string for the journal feed, reader, or editor. */
export function journalHashOf(entryId?: string | null, mode: 'read' | 'edit' = 'read'): string {
  if (!entryId) return '#journal';
  const encoded = encodeURIComponent(entryId);
  return mode === 'edit' ? `#journal/${encoded}/edit` : `#journal/${encoded}`;
}

/** Pushes or replaces the current browser history hash cleanly without reloading the page. */
export function pushJournalHash(hash: string, replace = false): void {
  if (typeof window === 'undefined') return;
  const targetHash = hash.startsWith('#') ? hash : `#${hash}`;
  if (window.location.hash === targetHash) return;
  const nextUrl = `${window.location.pathname}${window.location.search}${targetHash}`;
  if (replace) window.history.replaceState(null, '', nextUrl);
  else window.history.pushState(null, '', nextUrl);
}

/** Clears `#journal...` from the URL when leaving the Journal tab so browser Back returns cleanly. */
export function clearJournalHash(): void {
  if (typeof window === 'undefined') return;
  if (!parseJournalHash(window.location.hash).isJournal) return;
  const nextUrl = `${window.location.pathname}${window.location.search}`;
  window.history.pushState(null, '', nextUrl);
}

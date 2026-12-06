/**
 * Substack-style Journal data layer (Supabase-only, with localStorage fallback when running offline/local dev).
 *
 * - Entries (`journal_entries`), comments/reflections (`journal_comments`), and private images (`journal-images` bucket).
 * - Pure Markdown + inline image (`![caption](journal-img:path)`) + live trade embed (`[[trade:id]]`) parser.
 */
import { supabase } from './supabase';

export type JournalStatus = 'draft' | 'published';
export type CommentKind = 'note' | 'hindsight';

export type JournalEntry = {
  id: string;
  account: string;
  title: string;
  subtitle: string;
  body: string;
  coverPath: string | null;
  tags: string[];
  status: JournalStatus;
  createdAt: string;
  updatedAt: string;
  commentCount?: number;
};

export type JournalComment = {
  id: string;
  entryId: string;
  body: string;
  kind: CommentKind;
  createdAt: string;
  updatedAt: string;
};

export type JournalListItem = {
  text: string;
  children?: { type: 'list' | 'ol'; items: JournalListItem[] }[];
};

export type JournalBlock =
  | { type: 'h1' | 'h2' | 'h3'; text: string }
  | { type: 'quote'; text: string }
  | { type: 'list'; items: string[]; tree?: JournalListItem[] }
  | { type: 'ol'; items: string[]; tree?: JournalListItem[] }
  | { type: 'hr' }
  | { type: 'image'; caption: string; src: string; storagePath?: string }
  | { type: 'trade'; tradeId: string }
  | { type: 'p'; text: string };

export const JOURNAL_IMG_PREFIX = 'journal-img:';
const IMG_BUCKET = 'journal-images';
const MAX_IMG_SIDE = 1600;
const LOCAL_ENTRIES_KEY = 'journal_entries_v1';
const LOCAL_COMMENTS_KEY = 'journal_comments_v1';
const LOCAL_DRAFT_BACKUPS_KEY = 'journal_draft_backups_v1';

// In-memory session cache (stale-while-revalidate) so tab switches never re-flash "Loading your journal".
let entriesCache: JournalEntry[] | null = null;

/** Returns previously loaded journal entries in this session, or null before the first fetch. */
export function getCachedJournalEntries(): JournalEntry[] | null {
  return entriesCache;
}

/** Updates the in-memory journal entries cache cleanly (e.g. after optimistic mutations). */
export function primeJournalEntriesCache(entries: JournalEntry[]): void {
  entriesCache = entries;
}

/** Clears the in-memory journal entries cache. */
export function clearJournalEntriesCache(): void {
  entriesCache = null;
}

export const newJournalId = (prefix = 'je') =>
  `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

function parseListLine(
  rawLine: string,
  nextLine?: string,
): { indent: number; type: 'list' | 'ol'; text: string } | null {
  const expanded = rawLine.replace(/^\t+/, tabs => '  '.repeat(tabs.length));
  const trimmed = expanded.trim();
  if (!trimmed || /^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) return null;
  const indent = expanded.length - expanded.trimStart().length;

  const ulMatch = trimmed.match(/^[-*]\s+(.*)$/);
  if (ulMatch) return { indent, type: 'list', text: ulMatch[1].trim() };

  const olMatch = trimmed.match(/^\d+\.\s+(.*)$/);
  if (olMatch) return { indent, type: 'ol', text: olMatch[1].trim() };

  if ((trimmed === '-' || trimmed === '*' || /^\d+\.$/.test(trimmed)) && nextLine) {
    const nextExpanded = nextLine.replace(/^\t+/, tabs => '  '.repeat(tabs.length));
    const nextTrimmed = nextExpanded.trim();
    const nextIndent = nextExpanded.length - nextExpanded.trimStart().length;
    if (nextIndent > indent && (/^[-*](?:\s|$)/.test(nextTrimmed) || /^\d+\.(?:\s|$)/.test(nextTrimmed))) {
      return { indent, type: /^\d+\.$/.test(trimmed) ? 'ol' : 'list', text: '' };
    }
  }
  return null;
}

function flattenListTree(items: JournalListItem[]): string[] {
  const out: string[] = [];
  const walk = (nodes: JournalListItem[]) => {
    for (const item of nodes) {
      if (item.text) out.push(item.text);
      for (const ch of item.children ?? []) walk(ch.items);
    }
  };
  walk(items);
  return out;
}

/** Parse Markdown body into structured editorial blocks (headings, quotes, nested lists, images, trade embeds, paragraphs). */
export function parseJournalBlocks(body: string): JournalBlock[] {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const blocks: JournalBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) {
      i++;
      continue;
    }

    // Horizontal divider
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    // Headings
    const hMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length as 1 | 2 | 3;
      blocks.push({ type: level === 1 ? 'h1' : level === 2 ? 'h2' : 'h3', text: hMatch[2].trim() });
      i++;
      continue;
    }

    // Embedded trade card: [[trade:ID]]
    const tradeMatch = trimmed.match(/^\[\[trade:([^\]]+)\]\]$/);
    if (tradeMatch) {
      blocks.push({ type: 'trade', tradeId: tradeMatch[1].trim() });
      i++;
      continue;
    }

    // Standalone image: ![caption](src)
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch) {
      const caption = imgMatch[1].trim();
      const src = imgMatch[2].trim();
      const storagePath = src.startsWith(JOURNAL_IMG_PREFIX) ? src.slice(JOURNAL_IMG_PREFIX.length) : undefined;
      blocks.push({ type: 'image', caption, src, storagePath });
      i++;
      continue;
    }

    // Blockquote (consecutive lines starting with ">")
    if (trimmed.startsWith('>')) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ type: 'quote', text: qLines.join('\n').trim() });
      continue;
    }

    // Nested or flat bullet/numbered lists (indented with spaces or tabs)
    const firstList = parseListLine(lines[i], lines[i + 1]);
    if (firstList) {
      const rootItems: JournalListItem[] = [];
      const stack: { indent: number; type: 'list' | 'ol'; items: JournalListItem[] }[] = [
        { indent: firstList.indent, type: firstList.type, items: rootItems },
      ];
      while (i < lines.length) {
        const parsed = parseListLine(lines[i], lines[i + 1]);
        if (!parsed) break;
        if (parsed.indent <= stack[0].indent && parsed.type !== stack[0].type) break;
        while (stack.length > 1 && parsed.indent < stack[stack.length - 1].indent) {
          stack.pop();
        }
        const top = stack[stack.length - 1];
        if (parsed.indent > top.indent && top.items.length > 0) {
          const parentItem = top.items[top.items.length - 1];
          const childList: { type: 'list' | 'ol'; items: JournalListItem[] } = {
            type: parsed.type,
            items: [{ text: parsed.text }],
          };
          if (!parentItem.children) parentItem.children = [];
          parentItem.children.push(childList);
          stack.push({ indent: parsed.indent, type: parsed.type, items: childList.items });
        } else if (parsed.indent === top.indent && parsed.type !== top.type && stack.length > 1) {
          stack.pop();
          const parentTop = stack[stack.length - 1];
          const parentItem = parentTop.items[parentTop.items.length - 1];
          if (parentItem) {
            const childList: { type: 'list' | 'ol'; items: JournalListItem[] } = {
              type: parsed.type,
              items: [{ text: parsed.text }],
            };
            if (!parentItem.children) parentItem.children = [];
            parentItem.children.push(childList);
            stack.push({ indent: parsed.indent, type: parsed.type, items: childList.items });
          } else {
            parentTop.items.push({ text: parsed.text });
          }
        } else {
          top.items.push({ text: parsed.text });
        }
        i++;
      }
      blocks.push({ type: firstList.type, items: flattenListTree(rootItems), tree: rootItems });
      continue;
    }

    // Paragraph (absorb consecutive plain lines until blank line or block starter)
    const pLines: string[] = [];
    while (i < lines.length) {
      const t = lines[i].trim();
      if (
        !t ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(t) ||
        /^#{1,3}\s+/.test(t) ||
        /^\[\[trade:[^\]]+\]\]$/.test(t) ||
        /^!\[[^\]]*\]\([^)]+\)$/.test(t) ||
        t.startsWith('>') ||
        parseListLine(lines[i], lines[i + 1]) !== null
      ) {
        break;
      }
      pLines.push(lines[i]);
      i++;
    }
    if (pLines.length) blocks.push({ type: 'p', text: pLines.join('\n').trim() });
  }

  return blocks;
}

const escHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inlineMdToHtml(text: string): string {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`|~~[^~]+~~)/g);
  return parts
    .map(p => {
      if (p.startsWith('**') && p.endsWith('**') && p.length > 4) return `<strong>${escHtml(p.slice(2, -2))}</strong>`;
      if (p.startsWith('*') && p.endsWith('*') && p.length > 2) return `<em>${escHtml(p.slice(1, -1))}</em>`;
      if (p.startsWith('`') && p.endsWith('`') && p.length > 2) return `<code>${escHtml(p.slice(1, -1))}</code>`;
      if (p.startsWith('~~') && p.endsWith('~~') && p.length > 4) return `<s>${escHtml(p.slice(2, -2))}</s>`;
      return escHtml(p);
    })
    .join('');
}

function listTreeToHtml(type: 'list' | 'ol', items: JournalListItem[]): string {
  const tag = type === 'ol' ? 'ol' : 'ul';
  return `<${tag}>${items
    .map(
      item =>
        `<li><p>${inlineMdToHtml(item.text)}</p>${(item.children ?? [])
          .map(ch => listTreeToHtml(ch.type, ch.items))
          .join('')}</li>`,
    )
    .join('')}</${tag}>`;
}

/** Convert stored Markdown body into clean TipTap HTML so the WYSIWYG editor renders rich nodes immediately. */
export function bodyToEditorHtml(body: string): string {
  const blocks = parseJournalBlocks(body);
  if (!blocks.length) return '';
  return blocks
    .map(b => {
      if (b.type === 'h1') return `<h1>${inlineMdToHtml(b.text)}</h1>`;
      if (b.type === 'h2') return `<h2>${inlineMdToHtml(b.text)}</h2>`;
      if (b.type === 'h3') return `<h3>${inlineMdToHtml(b.text)}</h3>`;
      if (b.type === 'hr') return '<hr>';
      if (b.type === 'quote') return `<blockquote><p>${b.text.split('\n').map(inlineMdToHtml).join('<br>')}</p></blockquote>`;
      if (b.type === 'list' || b.type === 'ol') return listTreeToHtml(b.type, b.tree ?? b.items.map(text => ({ text })));
      if (b.type === 'trade') return `<div data-journal-trade="${escHtml(b.tradeId)}"></div>`;
      if (b.type === 'image') return `<div data-journal-image="${escHtml(b.src)}" data-caption="${escHtml(b.caption)}"></div>`;
      return `<p>${b.text.split('\n').map(inlineMdToHtml).join('<br>')}</p>`;
    })
    .join('');
}

type TipTapNode = {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string }[];
  content?: TipTapNode[];
};

function inlineNodesToMd(nodes?: TipTapNode[]): string {
  if (!nodes?.length) return '';
  return nodes
    .map(n => {
      if (n.type === 'hardBreak') return '\n';
      let out = n.text ?? '';
      if (!out) return '';
      for (const m of n.marks ?? []) {
        if (m.type === 'bold') out = `**${out}**`;
        else if (m.type === 'italic') out = `*${out}*`;
        else if (m.type === 'code') out = `\`${out}\``;
        else if (m.type === 'strike') out = `~~${out}~~`;
      }
      return out;
    })
    .join('');
}

function serializeListNode(listNode: TipTapNode, depth = 0): string[] {
  const indent = '  '.repeat(depth);
  const isOrdered = listNode.type === 'orderedList';
  let num = 1;
  const lines: string[] = [];

  for (const li of listNode.content ?? []) {
    const textParts: string[] = [];
    const childLines: string[] = [];
    for (const c of li.content ?? []) {
      if (c.type === 'bulletList' || c.type === 'orderedList') {
        childLines.push(...serializeListNode(c, depth + 1));
      } else {
        const txt = inlineNodesToMd(c.content).trim();
        if (txt) textParts.push(txt);
      }
    }
    const lineText = textParts.join(' ').trim();
    if (!lineText && childLines.length === 0) continue;
    const marker = isOrdered ? `${num++}.` : '-';
    lines.push(lineText ? `${indent}${marker} ${lineText}` : `${indent}${marker}`);
    lines.push(...childLines);
  }
  return lines;
}

/** Serialize a TipTap document JSON back into clean portable Markdown (with `[[trade:key]]`, `![caption](src)`, and nested lists). */
export function tiptapDocToMarkdown(doc: TipTapNode): string {
  const out: string[] = [];
  for (const node of doc.content ?? []) {
    if (node.type === 'heading') {
      const level = Math.min(3, Math.max(1, Number(node.attrs?.level) || 2));
      const text = inlineNodesToMd(node.content).trim();
      if (text) out.push(`${'#'.repeat(level)} ${text}`);
    } else if (node.type === 'paragraph') {
      const text = inlineNodesToMd(node.content).trim();
      if (text) out.push(text);
    } else if (node.type === 'blockquote') {
      const inner = (node.content ?? [])
        .map(c => inlineNodesToMd(c.content))
        .join('\n')
        .split('\n')
        .map(l => `> ${l}`)
        .join('\n');
      if (inner.trim()) out.push(inner);
    } else if (node.type === 'bulletList' || node.type === 'orderedList') {
      const items = serializeListNode(node, 0);
      if (items.length) out.push(items.join('\n'));
    } else if (node.type === 'horizontalRule') {
      out.push('---');
    } else if (node.type === 'journalTrade') {
      const id = String(node.attrs?.tradeId ?? '').trim();
      if (id) out.push(`[[trade:${id}]]`);
    } else if (node.type === 'journalImage') {
      const src = String(node.attrs?.src ?? '').trim();
      const cap = String(node.attrs?.caption ?? '').replace(/[[\]]/g, '').trim();
      if (src) out.push(`![${cap}](${src})`);
    }
  }
  return out.join('\n\n');
}

/** Search free high-res stock photos via Wikimedia Commons (no API key required) for Substack-style cover photo picking. */
export async function searchStockPhotos(query: string): Promise<{ url: string; thumb: string; title: string }[]> {
  const q = query.trim();
  if (!q) return [];
  const api =
    `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrlimit=12` +
    `&gsrsearch=${encodeURIComponent(q + ' filetype:bitmap')}&prop=imageinfo&iiprop=url|mime&iiurlwidth=640&format=json&origin=*`;
  const res = await fetch(api);
  if (!res.ok) throw new Error('Could not search photos right now.');
  const data = (await res.json()) as {
    query?: { pages?: Record<string, { title?: string; imageinfo?: { url?: string; thumburl?: string; mime?: string }[] }> };
  };
  const pages = Object.values(data.query?.pages ?? {});
  const out: { url: string; thumb: string; title: string }[] = [];
  for (const p of pages) {
    const info = p.imageinfo?.[0];
    if (!info?.url || !info.mime?.startsWith('image/') || info.mime === 'image/svg+xml') continue;
    out.push({
      url: info.thumburl || info.url,
      thumb: info.thumburl || info.url,
      title: (p.title ?? '').replace(/^File:/, '').replace(/\.[^.]+$/, ''),
    });
  }
  return out;
}

/** Estimated reading time in minutes (minimum 1 min when non-empty). */
export function readingTimeMinutes(body: string): number {
  const plain = body
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[\[trade:[^\]]+\]\]/g, '')
    .replace(/[#>*_`~-]/g, ' ')
    .trim();
  if (!plain) return 1;
  const words = plain.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

/** Clean plain-text excerpt for feed cards (strips markdown, images, and trade embeds). */
export function excerptOf(body: string, maxLen = 150): string {
  const blocks = parseJournalBlocks(body);
  const textParts: string[] = [];
  for (const b of blocks) {
    if (b.type === 'p' || b.type === 'quote') textParts.push(b.text);
    else if (b.type === 'list' || b.type === 'ol') textParts.push(b.items.join(' · '));
  }
  const clean = textParts
    .join(' ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen - 1).replace(/\s+\S*$/, '') + '…';
}

/** First image reference in an entry (coverPath first, else first inline image). */
export function leadImageOf(entry: Pick<JournalEntry, 'coverPath' | 'body'>): { src: string; storagePath?: string } | null {
  if (entry.coverPath) {
    return entry.coverPath.startsWith('data:') || entry.coverPath.startsWith('http')
      ? { src: entry.coverPath }
      : { src: JOURNAL_IMG_PREFIX + entry.coverPath, storagePath: entry.coverPath };
  }
  const blocks = parseJournalBlocks(entry.body);
  const img = blocks.find((b): b is Extract<JournalBlock, { type: 'image' }> => b.type === 'image');
  return img ? { src: img.src, storagePath: img.storagePath } : null;
}

/** True when a journal entry is tagged as a pre-trade plan (written before execution). */
export function isPreTradeEntry(entry: Pick<JournalEntry, 'tags'>): boolean {
  return entry.tags.some(t => /^pre[\s-]?trade$/i.test(t.trim()));
}

/** Deduplicated trade IDs embedded (`[[trade:<key>]]`) in order of appearance. */
export function extractLinkedTradeIds(body: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const b of parseJournalBlocks(body)) {
    if (b.type !== 'trade') continue;
    const id = b.tradeId.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Attach one or more trades to an entry body cleanly, grouping them with any leading trade embeds. */
export function attachTradesToBody(
  body: string,
  tradeIds: readonly string[],
  opts?: { appendExecutionHeading?: boolean },
): string {
  const existing = new Set(extractLinkedTradeIds(body));
  const additions: string[] = [];
  for (const raw of tradeIds) {
    const id = raw.trim();
    if (!id || existing.has(id)) continue;
    existing.add(id);
    additions.push(id);
  }

  let next = body.replace(/\r\n?/g, '\n').trim();
  if (additions.length > 0) {
    const newTokens = additions.map(id => `[[trade:${id}]]`);
    const blocks = next ? next.split(/\n{2,}/) : [];
    let leadCount = 0;
    while (leadCount < blocks.length && /^\[\[trade:[^\]]+\]\]$/.test(blocks[leadCount].trim())) {
      leadCount++;
    }
    const reassembled = [
      ...blocks.slice(0, leadCount),
      ...newTokens,
      ...blocks.slice(leadCount),
    ];
    next = reassembled.filter(Boolean).join('\n\n');
  }

  if (opts?.appendExecutionHeading && !/^#{1,3}\s+.*(execution|after[\s-]entry)/im.test(next)) {
    next = (next ? `${next}\n\n` : '') + '## Execution & after-entry review\n\n- ';
  }

  return next.replace(/\n{3,}/g, '\n\n').trim();
}

/** Remove a linked `[[trade:<key>]]` block cleanly from an entry body. */
export function removeTradeFromBody(body: string, tradeId: string): string {
  const target = tradeId.trim();
  if (!target) return body;
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const kept = lines.filter(line => {
    const m = line.trim().match(/^\[\[trade:([^\]]+)\]\]$/);
    return !m || m[1].trim() !== target;
  });
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Sync linked trades in an entry body to match `nextTradeIds` while preserving all prose, headings, and images. */
export function syncTradesInBody(body: string, nextTradeIds: readonly string[]): string {
  const desired = new Set(nextTradeIds.map(x => x.trim()).filter(Boolean));
  let cur = body;
  for (const existingId of extractLinkedTradeIds(body)) {
    if (!desired.has(existingId)) {
      cur = removeTradeFromBody(cur, existingId);
    }
  }
  return attachTradesToBody(cur, nextTradeIds);
}

/**
 * Separates contiguous leading `[[trade:...]]` blocks from the prose body (while keeping any
 * mid-article inline `[[trade:...]]` blocks intact inside `proseBody`).
 */
export function splitLeadingTrades(body: string): { leadingTradeIds: string[]; proseBody: string } {
  const normalized = body.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return { leadingTradeIds: [], proseBody: '' };
  const blocks = normalized.split(/\n{2,}/);
  const leadingTradeIds: string[] = [];
  const seen = new Set<string>();
  let idx = 0;
  while (idx < blocks.length) {
    const m = blocks[idx].trim().match(/^\[\[trade:([^\]]+)\]\]$/);
    if (!m) break;
    const id = m[1].trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      leadingTradeIds.push(id);
    }
    idx++;
  }
  return {
    leadingTradeIds,
    proseBody: blocks.slice(idx).join('\n\n').trim(),
  };
}

/** Recombines pinned leading trade IDs with `proseBody`, deduplicating against any inline embeds. */
export function composeBodyWithLeadingTrades(leadingTradeIds: readonly string[], proseBody: string): string {
  const trimmedProse = proseBody.replace(/\r\n?/g, '\n').trim();
  const inlineIds = new Set(extractLinkedTradeIds(trimmedProse));
  const leadTokens: string[] = [];
  const seen = new Set<string>();
  for (const raw of leadingTradeIds) {
    const id = raw.trim();
    if (!id || seen.has(id) || inlineIds.has(id)) continue;
    seen.add(id);
    leadTokens.push(`[[trade:${id}]]`);
  }
  if (!leadTokens.length) return trimmedProse;
  if (!trimmedProse) return leadTokens.join('\n\n');
  return `${leadTokens.join('\n\n')}\n\n${trimmedProse}`;
}

// ---- Local fallback storage (for offline / local dev without Supabase env vars) ----

function readLocal<T>(key: string, fallback: T): T {
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeLocal(key: string, val: unknown) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore quota errors in local fallback
  }
}

function removeLocal(key: string) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

// ---- Local draft backup & crash/navigation recovery ----

/** True when the entry has any non-empty title, subtitle, body, or cover image worth saving. */
export function hasJournalContent(entry: Pick<JournalEntry, 'title' | 'subtitle' | 'body' | 'coverPath'>): boolean {
  return !!(entry.title.trim() || entry.subtitle.trim() || entry.body.trim() || entry.coverPath);
}

/** Reads all locally backed-up unsynced journal drafts keyed by entry id. */
export function readDraftBackups(): Record<string, JournalEntry> {
  const raw = readLocal<unknown>(LOCAL_DRAFT_BACKUPS_KEY, {});
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, JournalEntry> = {};
  for (const [id, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!val || typeof val !== 'object') continue;
    const item = val as Partial<JournalEntry>;
    if (typeof item.id !== 'string' || !item.id) continue;
    out[id] = {
      id: item.id,
      account: typeof item.account === 'string' && item.account ? item.account : 'all',
      title: typeof item.title === 'string' ? item.title : '',
      subtitle: typeof item.subtitle === 'string' ? item.subtitle : '',
      body: typeof item.body === 'string' ? item.body : '',
      coverPath: typeof item.coverPath === 'string' ? item.coverPath : null,
      tags: Array.isArray(item.tags) ? item.tags.filter((x): x is string => typeof x === 'string') : [],
      status: item.status === 'published' ? 'published' : 'draft',
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : '',
      updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : '',
      commentCount: typeof item.commentCount === 'number' ? item.commentCount : 0,
    };
  }
  return out;
}

/** Synchronously writes a draft snapshot to localStorage so navigation, refresh, or errors never lose edits. */
export function saveDraftBackup(entry: JournalEntry): void {
  if (!hasJournalContent(entry)) return;
  const backups = readDraftBackups();
  backups[entry.id] = entry;
  writeLocal(LOCAL_DRAFT_BACKUPS_KEY, backups);
}

/** Removes a draft snapshot from localStorage once it is safely persisted or discarded empty. */
export function clearDraftBackup(id: string): void {
  const backups = readDraftBackups();
  if (!(id in backups)) return;
  delete backups[id];
  if (Object.keys(backups).length === 0) removeLocal(LOCAL_DRAFT_BACKUPS_KEY);
  else writeLocal(LOCAL_DRAFT_BACKUPS_KEY, backups);
}

/** True when a local unsynced backup exists for the given entry id. */
export function hasDraftBackup(id: string): boolean {
  return Boolean(readDraftBackups()[id]);
}

/**
 * Merges fetched entries with local unsynced draft backups:
 * - Includes brand-new local drafts missing from the remote list.
 * - Prefers strictly newer local backups over stale remote rows while preserving comment counts.
 * - Flags empty or superseded backups in `staleBackupIds` for pruning.
 */
export function mergeEntriesWithDraftBackups(
  entries: JournalEntry[],
  backups: Record<string, JournalEntry>,
): { merged: JournalEntry[]; staleBackupIds: string[]; pendingBackups: JournalEntry[] } {
  const byId = new Map<string, JournalEntry>();
  for (const entry of entries) byId.set(entry.id, entry);

  const staleBackupIds: string[] = [];
  const pendingBackups: JournalEntry[] = [];

  for (const backup of Object.values(backups)) {
    if (!hasJournalContent(backup)) {
      staleBackupIds.push(backup.id);
      continue;
    }
    const remote = byId.get(backup.id);
    if (remote) {
      if ((backup.updatedAt || '') > (remote.updatedAt || '')) {
        const mergedEntry: JournalEntry = {
          ...backup,
          commentCount: remote.commentCount ?? backup.commentCount ?? 0,
        };
        byId.set(backup.id, mergedEntry);
        pendingBackups.push(mergedEntry);
      } else {
        staleBackupIds.push(backup.id);
      }
    } else {
      byId.set(backup.id, backup);
      pendingBackups.push(backup);
    }
  }

  const merged = [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { merged, staleBackupIds, pendingBackups };
}

// ---- Supabase CRUD ----

type EntryRow = {
  id: string;
  account: string;
  title: string;
  subtitle: string;
  body: string;
  cover_path: string | null;
  tags: string[] | null;
  status: string;
  created_at: string;
  updated_at: string;
};

type CommentRow = {
  id: string;
  entry_id: string;
  body: string;
  kind: string;
  created_at: string;
  updated_at: string;
};

const toEntry = (r: EntryRow, commentCount = 0): JournalEntry => ({
  id: r.id,
  account: r.account || 'all',
  title: r.title || '',
  subtitle: r.subtitle || '',
  body: r.body || '',
  coverPath: r.cover_path ?? null,
  tags: Array.isArray(r.tags) ? r.tags.filter((x): x is string => typeof x === 'string') : [],
  status: r.status === 'draft' ? 'draft' : 'published',
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  commentCount,
});

const toComment = (r: CommentRow): JournalComment => ({
  id: r.id,
  entryId: r.entry_id,
  body: r.body,
  kind: r.kind === 'hindsight' ? 'hindsight' : 'note',
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

async function currentUserId(): Promise<string> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) throw new Error('Please sign in to save your journal.');
  return data.user.id;
}

/** Fetch all journal entries (newest first) with comment counts and local draft backup recovery. */
export async function listJournalEntries(): Promise<JournalEntry[]> {
  let fetched: JournalEntry[];
  if (!supabase) {
    const entries = readLocal<JournalEntry[]>(LOCAL_ENTRIES_KEY, []);
    const comments = readLocal<JournalComment[]>(LOCAL_COMMENTS_KEY, []);
    const counts = new Map<string, number>();
    for (const c of comments) counts.set(c.entryId, (counts.get(c.entryId) ?? 0) + 1);
    fetched = entries
      .map(e => ({ ...e, commentCount: counts.get(e.id) ?? 0 }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } else {
    const [{ data: rows, error }, { data: cRows }] = await Promise.all([
      supabase.from('journal_entries').select('*').order('created_at', { ascending: false }),
      supabase.from('journal_comments').select('entry_id'),
    ]);
    if (error) throw new Error(error.message);
    const counts = new Map<string, number>();
    for (const c of (cRows ?? []) as { entry_id: string }[]) {
      counts.set(c.entry_id, (counts.get(c.entry_id) ?? 0) + 1);
    }
    fetched = ((rows ?? []) as EntryRow[]).map(r => toEntry(r, counts.get(r.id) ?? 0));
  }

  const { merged, staleBackupIds } = mergeEntriesWithDraftBackups(fetched, readDraftBackups());
  for (const staleId of staleBackupIds) clearDraftBackup(staleId);
  entriesCache = merged;
  return merged;
}

/** Create or update a journal entry. */
export async function saveJournalEntry(entry: JournalEntry): Promise<JournalEntry> {
  const now = new Date().toISOString();
  const next: JournalEntry = {
    ...entry,
    createdAt: entry.createdAt || now,
    updatedAt: now,
  };

  if (!supabase) {
    const list = readLocal<JournalEntry[]>(LOCAL_ENTRIES_KEY, []);
    const idx = list.findIndex(x => x.id === next.id);
    if (idx >= 0) list[idx] = next;
    else list.unshift(next);
    writeLocal(LOCAL_ENTRIES_KEY, list);
    clearDraftBackup(next.id);
    if (entriesCache) {
      const cIdx = entriesCache.findIndex(x => x.id === next.id);
      if (cIdx >= 0) {
        const updated = [...entriesCache];
        updated[cIdx] = { ...next, commentCount: entriesCache[cIdx].commentCount ?? next.commentCount ?? 0 };
        entriesCache = updated;
      } else {
        entriesCache = [next, ...entriesCache];
      }
    }
    return next;
  }

  const userId = await currentUserId();
  const { data, error } = await supabase
    .from('journal_entries')
    .upsert(
      {
        user_id: userId,
        id: next.id,
        account: next.account,
        title: next.title,
        subtitle: next.subtitle,
        body: next.body,
        cover_path: next.coverPath,
        tags: next.tags,
        status: next.status,
        created_at: next.createdAt,
        updated_at: next.updatedAt,
      },
      { onConflict: 'user_id,id' },
    )
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  clearDraftBackup(next.id);
  const savedEntry = toEntry(data as EntryRow, entry.commentCount ?? 0);
  if (entriesCache) {
    const cIdx = entriesCache.findIndex(x => x.id === savedEntry.id);
    if (cIdx >= 0) {
      const updated = [...entriesCache];
      updated[cIdx] = { ...savedEntry, commentCount: entriesCache[cIdx].commentCount ?? savedEntry.commentCount ?? 0 };
      entriesCache = updated;
    } else {
      entriesCache = [savedEntry, ...entriesCache];
    }
  }
  return savedEntry;
}

/** Delete a journal entry (its comments cascade-delete in Supabase). */
export async function deleteJournalEntry(id: string): Promise<void> {
  if (!supabase) {
    writeLocal(
      LOCAL_ENTRIES_KEY,
      readLocal<JournalEntry[]>(LOCAL_ENTRIES_KEY, []).filter(x => x.id !== id),
    );
    writeLocal(
      LOCAL_COMMENTS_KEY,
      readLocal<JournalComment[]>(LOCAL_COMMENTS_KEY, []).filter(x => x.entryId !== id),
    );
    clearDraftBackup(id);
    if (entriesCache) entriesCache = entriesCache.filter(x => x.id !== id);
    return;
  }
  const { error } = await supabase.from('journal_entries').delete().eq('id', id);
  if (error) throw new Error(error.message);
  clearDraftBackup(id);
  if (entriesCache) entriesCache = entriesCache.filter(x => x.id !== id);
}

/** Fetch comments/reflections for one entry (oldest first, like a Substack thread). */
export async function listJournalComments(entryId: string): Promise<JournalComment[]> {
  if (!supabase) {
    return readLocal<JournalComment[]>(LOCAL_COMMENTS_KEY, [])
      .filter(c => c.entryId === entryId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  const { data, error } = await supabase
    .from('journal_comments')
    .select('*')
    .eq('entry_id', entryId)
    .order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  return ((data ?? []) as CommentRow[]).map(toComment);
}

/** Add a comment or hindsight reflection to a journal entry. */
export async function addJournalComment(entryId: string, body: string, kind: CommentKind = 'note'): Promise<JournalComment> {
  const now = new Date().toISOString();
  const comment: JournalComment = {
    id: newJournalId('jc'),
    entryId,
    body: body.trim(),
    kind,
    createdAt: now,
    updatedAt: now,
  };
  if (!supabase) {
    const list = readLocal<JournalComment[]>(LOCAL_COMMENTS_KEY, []);
    list.push(comment);
    writeLocal(LOCAL_COMMENTS_KEY, list);
    return comment;
  }
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from('journal_comments')
    .insert({
      user_id: userId,
      id: comment.id,
      entry_id: entryId,
      body: comment.body,
      kind: comment.kind,
      created_at: now,
      updated_at: now,
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return toComment(data as CommentRow);
}

/** Update an existing comment's body or kind. */
export async function updateJournalComment(id: string, body: string, kind: CommentKind): Promise<JournalComment> {
  const now = new Date().toISOString();
  if (!supabase) {
    const list = readLocal<JournalComment[]>(LOCAL_COMMENTS_KEY, []);
    const idx = list.findIndex(x => x.id === id);
    if (idx < 0) throw new Error('Comment not found.');
    list[idx] = { ...list[idx], body: body.trim(), kind, updatedAt: now };
    writeLocal(LOCAL_COMMENTS_KEY, list);
    return list[idx];
  }
  const { data, error } = await supabase
    .from('journal_comments')
    .update({ body: body.trim(), kind, updated_at: now })
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return toComment(data as CommentRow);
}

/** Delete a comment. */
export async function deleteJournalComment(id: string): Promise<void> {
  if (!supabase) {
    writeLocal(
      LOCAL_COMMENTS_KEY,
      readLocal<JournalComment[]>(LOCAL_COMMENTS_KEY, []).filter(x => x.id !== id),
    );
    return;
  }
  const { error } = await supabase.from('journal_comments').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

// ---- Images (compress to JPEG <= 1600px, upload to private Supabase Storage bucket, cache signed URLs) ----

const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();

function shrinkImage(file: File): Promise<{ blob: Blob; ext: string; mime: string }> {
  if (file.type === 'image/gif') return Promise.resolve({ blob: file, ext: 'gif', mime: 'image/gif' });
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, MAX_IMG_SIDE / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * scale));
      c.height = Math.max(1, Math.round(img.height * scale));
      const ctx = c.getContext('2d');
      if (!ctx) return reject(new Error('Could not read image.'));
      ctx.drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(
        blob => (blob ? resolve({ blob, ext: 'jpg', mime: 'image/jpeg' }) : reject(new Error('Could not encode image.'))),
        'image/jpeg',
        0.84,
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read that image.'));
    };
    img.src = url;
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Could not read image.'));
    r.readAsDataURL(blob);
  });
}

/** Compress and upload a journal image. Returns the storage path and an immediately usable preview URL. */
export async function uploadJournalImage(file: File): Promise<{ path: string; url: string }> {
  if (!file.type.startsWith('image/')) throw new Error('Please choose an image file.');
  const { blob, ext, mime } = await shrinkImage(file);

  if (!supabase) {
    const dataUrl = await blobToDataUrl(blob);
    return { path: dataUrl, url: dataUrl };
  }

  const userId = await currentUserId();
  const path = `${userId}/${newJournalId('img')}.${ext}`;
  const { error } = await supabase.storage.from(IMG_BUCKET).upload(path, blob, { contentType: mime, upsert: false });
  if (error) throw new Error(error.message);

  const { data: signed, error: signErr } = await supabase.storage.from(IMG_BUCKET).createSignedUrl(path, 3600);
  if (signErr || !signed?.signedUrl) throw new Error(signErr?.message || 'Uploaded, but could not load image URL.');
  signedUrlCache.set(path, { url: signed.signedUrl, expiresAt: Date.now() + 50 * 60_000 });
  return { path, url: signed.signedUrl };
}

/** Resolve a Supabase Storage path (or direct URL/data URL) into a displayable URL, with 50-min in-memory cache. */
export async function resolveJournalImageUrl(path: string): Promise<string | null> {
  if (!path) return null;
  if (path.startsWith('data:') || path.startsWith('http://') || path.startsWith('https://')) return path;
  const cached = signedUrlCache.get(path);
  if (cached && cached.expiresAt > Date.now()) return cached.url;
  if (!supabase) return null;

  const { data, error } = await supabase.storage.from(IMG_BUCKET).createSignedUrl(path, 3600);
  if (error || !data?.signedUrl) return null;
  signedUrlCache.set(path, { url: data.signedUrl, expiresAt: Date.now() + 50 * 60_000 });
  return data.signedUrl;
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, type Editor } from '@tiptap/react';
import { Node, mergeAttributes } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import s from '../../styles/ui.module.css';
import { IC, Icon } from '../../components/Icon';
import { StockPhotoGridSkeleton } from '../../components/LoadingPrimitives';
import {
  bodyToEditorHtml,
  clearDraftBackup,
  composeBodyWithLeadingTrades,
  extractLinkedTradeIds,
  hasDraftBackup,
  hasJournalContent,
  JOURNAL_IMG_PREFIX,
  removeTradeFromBody,
  saveDraftBackup,
  saveJournalEntry,
  searchStockPhotos,
  splitLeadingTrades,
  tiptapDocToMarkdown,
  uploadJournalImage,
  type JournalEntry,
  type JournalStatus,
} from '../../lib/journal';
import { draftJournalMonth } from '../../lib/perps';
import { useVisualViewport } from '../../lib/useVisualViewport';
import { EmbeddedTradeCard, GroupedLinkedTradesCard, JournalArticleBody, JournalImage } from './JournalArticle';
import {
  buildInlineTradeNodes,
  filterSlashCommands,
  matchSlashQuery,
  SLASH_DEBRIEF_MD,
  SLASH_GROUPS,
  SLASH_PRETRADE_MD,
  type SlashCommandItem,
} from './slashCommands';
import { formatTradeWhen } from './tradeJournal';
import { TradeLinkPicker } from './TradeLinkPicker';
import type { AnyTrade } from './trades';

type Props = {
  initial: JournalEntry;
  isNew?: boolean;
  trades: AnyTrade[];
  tradesById: Map<string, AnyTrade>;
  dS: (idr: number, signed?: boolean) => string;
  onSaved: (entry: JournalEntry) => void;
  onClose: (latest: JournalEntry, persisted: boolean) => void;
};

type SlashMenuState = {
  query: string;
  from: number;
  to: number;
  top: number;
  left: number;
  placement: 'below' | 'above';
};

type BubbleMenuState = {
  top: number;
  left: number;
  placement: 'above' | 'below';
};

const STOCK_PRESETS = ['Minimal desk', 'Coffee', 'Architecture', 'Mountains', 'Ocean', 'Books'];

/**
 * Substack-style full-screen WYSIWYG Journal Editor (ProseMirror / TipTap):
 * - Live rich text (bold, italic, headings, clean bullets & numbering, quotes, dividers) — zero markdown/HTML codes
 * - Live embedded Trade Cards with generated SVG charts directly inside the writing canvas
 * - Live inline images (paste, drop, or pick) + Cover image uploader & stock photo search
 * - Seamless borderless canvas; centered top toolbar on web, bottom-docked toolbar on mobile
 */
export function JournalEditor({ initial, isNew = false, trades, tradesById, dS, onSaved, onClose }: Props) {
  const initialSplit = useMemo(() => splitLeadingTrades(initial.body), [initial.body]);
  const [title, setTitle] = useState(initial.title);
  const [subtitle, setSubtitle] = useState(initial.subtitle);
  const [body, setBody] = useState(initial.body);
  const [sessionTradeIds, setSessionTradeIds] = useState<string[]>(initialSplit.leadingTradeIds);
  const [proseBody, setProseBody] = useState(initialSplit.proseBody);
  const sessionTradeIdsRef = useRef(sessionTradeIds);
  sessionTradeIdsRef.current = sessionTradeIds;
  const [coverPath, setCoverPath] = useState<string | null>(initial.coverPath);
  const [tags, setTags] = useState<string[]>(initial.tags);
  const [tagInput, setTagInput] = useState('');
  const [status, setStatus] = useState<JournalStatus>(initial.status);

  const [mode, setMode] = useState<'write' | 'preview'>('write');
  const [saveState, setSaveState] = useState<'' | 'saving' | 'saved' | 'error'>('');
  const [err, setErr] = useState('');
  const [uploading, setUploading] = useState(false);
  const [tradePicker, setTradePicker] = useState<{
    placement: 'cursor' | 'top';
    pos: number | null;
    includeReview: boolean;
  } | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [slashMenu, setSlashMenu] = useState<SlashMenuState | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const [bubbleMenu, setBubbleMenu] = useState<BubbleMenuState | null>(null);
  const [showSubtitle, setShowSubtitle] = useState(() => !!initial.subtitle.trim());
  const [showTags, setShowTags] = useState(() => initial.tags.length > 0);

  // Substack-style Cover Image Picker (Upload or Search stock photos)
  const [coverPickerOpen, setCoverPickerOpen] = useState(false);
  const [stockQuery, setStockQuery] = useState('');
  const [stockResults, setStockResults] = useState<{ url: string; thumb: string; title: string }[]>([]);
  const [stockLoading, setStockLoading] = useState(false);

  const coverFileRef = useRef<HTMLInputElement>(null);
  const inlineFileRef = useRef<HTMLInputElement>(null);
  const subtitleInputRef = useRef<HTMLInputElement>(null);
  const tagInputRef = useRef<HTMLInputElement>(null);
  const slashPopoverRef = useRef<HTMLDivElement>(null);
  const slashItemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const saveTimer = useRef<ReturnType<typeof setTimeout>>();
  const proseSyncTimer = useRef<ReturnType<typeof setTimeout>>();
  const bodyRef = useRef(body);
  bodyRef.current = body;
  const proseBodyRef = useRef(proseBody);
  proseBodyRef.current = proseBody;
  const titleRef = useRef(title);
  titleRef.current = title;
  const subtitleRef = useRef(subtitle);
  subtitleRef.current = subtitle;
  const coverPathRef = useRef(coverPath);
  coverPathRef.current = coverPath;
  const tagsRef = useRef(tags);
  tagsRef.current = tags;
  const statusRef = useRef(status);
  statusRef.current = status;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const latestDocRef = useRef<Editor['state']['doc'] | null>(null);
  const latestRef = useRef<JournalEntry>(initial);
  const startsUnsaved = !!(isNew && hasJournalContent(initial)) || hasDraftBackup(initial.id);
  const dirtyRef = useRef(startsUnsaved);
  const persistedRef = useRef(!isNew && !hasDraftBackup(initial.id));
  const tradesMapRef = useRef(tradesById);
  const dSRef = useRef(dS);
  tradesMapRef.current = tradesById;
  dSRef.current = dS;

  const markDirty = () => {
    dirtyRef.current = true;
  };

  // Custom TipTap atom node for live Embedded Trade Cards (with generated SVG chart).
  const JournalTradeNode = useMemo(
    () =>
      Node.create({
        name: 'journalTrade',
        group: 'block',
        atom: true,
        selectable: true,
        draggable: true,
        addAttributes() {
          return { tradeId: { default: '' } };
        },
        parseHTML() {
          return [
            {
              tag: 'div[data-journal-trade]',
              getAttrs: el => ({ tradeId: (el as HTMLElement).getAttribute('data-journal-trade') || '' }),
            },
          ];
        },
        renderHTML({ HTMLAttributes }) {
          return ['div', mergeAttributes(HTMLAttributes, { 'data-journal-trade': HTMLAttributes.tradeId })];
        },
        addNodeView() {
          return ReactNodeViewRenderer(({ node, deleteNode }) => {
            const tradeId = String(node.attrs.tradeId || '');
            return (
              <NodeViewWrapper className={s.subNodeBlock}>
                <EmbeddedTradeCard
                  trade={tradesMapRef.current.get(tradeId)}
                  dS={dSRef.current}
                  onRemove={() => deleteNode()}
                />
              </NodeViewWrapper>
            );
          });
        },
      }),
    [],
  );

  // Custom TipTap atom node for live Inline Images with editable caption & remove button.
  const JournalImageNode = useMemo(
    () =>
      Node.create({
        name: 'journalImage',
        group: 'block',
        atom: true,
        selectable: true,
        draggable: true,
        addAttributes() {
          return {
            src: { default: '' },
            caption: { default: '' },
          };
        },
        parseHTML() {
          return [
            {
              tag: 'div[data-journal-image]',
              getAttrs: el => ({
                src: (el as HTMLElement).getAttribute('data-journal-image') || '',
                caption: (el as HTMLElement).getAttribute('data-caption') || '',
              }),
            },
          ];
        },
        renderHTML({ HTMLAttributes }) {
          return [
            'div',
            mergeAttributes(HTMLAttributes, {
              'data-journal-image': HTMLAttributes.src,
              'data-caption': HTMLAttributes.caption,
            }),
          ];
        },
        addNodeView() {
          return ReactNodeViewRenderer(({ node, updateAttributes, deleteNode }) => {
            const src = String(node.attrs.src || '');
            const caption = String(node.attrs.caption || '');
            const storagePath = src.startsWith(JOURNAL_IMG_PREFIX) ? src.slice(JOURNAL_IMG_PREFIX.length) : undefined;
            return (
              <NodeViewWrapper className={s.subNodeBlock}>
                <figure className={s.subEditorFigure} contentEditable={false}>
                  <div className={s.subEditorFigureImgWrap}>
                    <JournalImage src={src} storagePath={storagePath} alt={caption || 'Journal image'} className={s.subFigureImg} />
                    <button
                      type="button"
                      className={s.subNodeRemoveBtn}
                      aria-label="Remove image"
                      title="Remove image"
                      onClick={() => deleteNode()}
                    >
                      <Icon d={IC.close} size={14} />
                    </button>
                  </div>
                  <input
                    className={s.subCaptionInput}
                    value={caption}
                    onChange={e => updateAttributes({ caption: e.target.value })}
                    placeholder="Add a caption (optional)…"
                    aria-label="Image caption"
                  />
                </figure>
              </NodeViewWrapper>
            );
          });
        },
      }),
    [],
  );

  const handleUploadInlineRef = useRef<(file: File) => Promise<void>>(async () => {});

  const slashItems = useMemo(() => {
    if (!slashMenu) return [];
    return filterSlashCommands(slashMenu.query).filter(
      item => (item.id !== 'trade' && item.id !== 'trade-review') || trades.length > 0,
    );
  }, [slashMenu, trades.length]);
  const safeSlashIndex = slashItems.length > 0 ? Math.min(slashIndex, slashItems.length - 1) : 0;

  const slashMenuRef = useRef<SlashMenuState | null>(null);
  slashMenuRef.current = slashMenu;
  const slashItemsRef = useRef<SlashCommandItem[]>([]);
  slashItemsRef.current = slashItems;
  const slashIndexRef = useRef(0);
  slashIndexRef.current = safeSlashIndex;
  const runSlashRef = useRef<(item: SlashCommandItem) => void>(() => {});
  const syncSlashRef = useRef<(ed: Editor) => void>(() => {});
  const syncBubbleRef = useRef<(ed: Editor) => void>(() => {});
  const bubbleMenuRef = useRef<BubbleMenuState | null>(null);
  bubbleMenuRef.current = bubbleMenu;

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
      }),
      Placeholder.configure({
        placeholder: "Start writing, or type '/' for commands…",
      }),
      JournalTradeNode,
      JournalImageNode,
    ],
    content: bodyToEditorHtml(initialSplit.proseBody),
    editorProps: {
      attributes: {
        class: s.subProse,
      },
      handleKeyDown(_view, event) {
        const menu = slashMenuRef.current;
        if (!menu) return false;
        const items = slashItemsRef.current;
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          if (items.length > 0) setSlashIndex(i => (i + 1) % items.length);
          return true;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          if (items.length > 0) setSlashIndex(i => (i - 1 + items.length) % items.length);
          return true;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          const picked = items[slashIndexRef.current];
          if (picked) {
            event.preventDefault();
            runSlashRef.current(picked);
            return true;
          }
          return false;
        }
        if (event.key === 'Escape') {
          if (bubbleMenuRef.current) setBubbleMenu(null);
          event.preventDefault();
          setSlashMenu(null);
          setSlashIndex(0);
          return true;
        }
        return false;
      },
      handlePaste(_view, event) {
        const items = event.clipboardData?.items;
        if (!items) return false;
        for (const item of items) {
          if (item.type.startsWith('image/')) {
            const file = item.getAsFile();
            if (file) {
              event.preventDefault();
              void handleUploadInlineRef.current(file);
              return true;
            }
          }
        }
        return false;
      },
      handleDrop(_view, event) {
        const file = event.dataTransfer?.files?.[0];
        if (file && file.type.startsWith('image/')) {
          event.preventDefault();
          void handleUploadInlineRef.current(file);
          return true;
        }
        return false;
      },
    },
    onUpdate({ editor: ed }) {
      markDirty();
      latestDocRef.current = ed.state.doc;
      syncSlashRef.current(ed);
      syncBubbleRef.current(ed);
      clearTimeout(proseSyncTimer.current);
      proseSyncTimer.current = setTimeout(() => {
        const nextProse = tiptapDocToMarkdown(ed.getJSON());
        const nextBody = composeBodyWithLeadingTrades(sessionTradeIdsRef.current, nextProse);
        latestDocRef.current = null;
        proseBodyRef.current = nextProse;
        bodyRef.current = nextBody;
        setProseBody(nextProse);
        setBody(nextBody);
        const snap = readLatestEntryRef.current(undefined, nextBody);
        if (hasJournalContent(snap)) {
          saveDraftBackup({ ...snap, updatedAt: new Date().toISOString() });
        }
      }, 180);
    },
    onSelectionUpdate({ editor: ed }) {
      syncSlashRef.current(ed);
      syncBubbleRef.current(ed);
    },
  });

  syncBubbleRef.current = (ed: Editor) => {
    const sel = ed.state.selection;
    if (
      sel.empty ||
      !sel.$from.parent.isTextblock ||
      sel.$from.parent.type.name === 'codeBlock' ||
      slashMenuRef.current ||
      !ed.state.doc.textBetween(sel.from, sel.to).trim()
    ) {
      if (bubbleMenuRef.current) setBubbleMenu(null);
      return;
    }
    try {
      const c1 = ed.view.coordsAtPos(sel.from);
      const c2 = ed.view.coordsAtPos(sel.to);
      const rawMid = (c1.left + c2.right) / 2;
      const halfWidth = 128;
      const left = Math.min(Math.max(halfWidth, Math.round(rawMid)), Math.max(halfWidth, window.innerWidth - halfWidth));
      const topAbove = Math.min(c1.top, c2.top) - 10;
      const placement: 'above' | 'below' = topAbove < 58 ? 'below' : 'above';
      const top = placement === 'above' ? Math.round(topAbove) : Math.round(Math.max(c1.bottom, c2.bottom) + 10);
      setBubbleMenu({ top, left, placement });
    } catch {
      setBubbleMenu(null);
    }
  };

  syncSlashRef.current = (ed: Editor) => {
    const sel = ed.state.selection;
    if (!sel.empty || !sel.$from.parent.isTextblock || sel.$from.parent.type.name === 'codeBlock') {
      if (slashMenuRef.current) setSlashMenu(null);
      return;
    }
    const { $from } = sel;
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\n', '\0');
    const match = matchSlashQuery(textBefore);
    if (!match) {
      if (slashMenuRef.current) setSlashMenu(null);
      return;
    }
    const from = $from.start() + match.startOffset;
    const to = $from.start() + match.endOffset;
    try {
      const coords = ed.view.coordsAtPos(to);
      const maxLeft = Math.max(12, window.innerWidth - 312);
      const left = Math.min(Math.max(12, Math.round(coords.left)), maxLeft);
      const spaceBelow = window.innerHeight - coords.bottom;
      const placement: 'below' | 'above' = spaceBelow < 300 && coords.top > 260 ? 'above' : 'below';
      const top = placement === 'below' ? Math.round(coords.bottom + 8) : Math.round(coords.top - 8);
      if (slashMenuRef.current?.query !== match.query) {
        setSlashIndex(0);
      }
      setSlashMenu({ query: match.query, from, to, top, left, placement });
    } catch {
      setSlashMenu(null);
    }
  };

  handleUploadInlineRef.current = async (file: File) => {
    setUploading(true);
    setErr('');
    try {
      const { path } = await uploadJournalImage(file);
      const label = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      const caption = label && label.toLowerCase() !== 'image' ? label : '';
      editor
        ?.chain()
        .focus()
        .insertContent([
          { type: 'journalImage', attrs: { src: `${JOURNAL_IMG_PREFIX}${path}`, caption } },
          { type: 'paragraph' },
        ])
        .run();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setUploading(false);
    }
  };

  const readLatestEntry = useCallback((overrideStatus?: JournalStatus, bodyOverride?: string): JournalEntry => {
    let resolvedBody = bodyOverride;
    if (resolvedBody === undefined) {
      if (latestDocRef.current) {
        try {
          const nextProse = tiptapDocToMarkdown(
            latestDocRef.current.toJSON() as Parameters<typeof tiptapDocToMarkdown>[0],
          );
          resolvedBody = composeBodyWithLeadingTrades(sessionTradeIdsRef.current, nextProse);
        } catch {
          resolvedBody = composeBodyWithLeadingTrades(sessionTradeIdsRef.current, proseBodyRef.current);
        }
      } else {
        resolvedBody = bodyRef.current;
      }
    }
    return {
      ...latestRef.current,
      title: titleRef.current.trim(),
      subtitle: subtitleRef.current.trim(),
      body: resolvedBody,
      coverPath: coverPathRef.current,
      tags: tagsRef.current,
      status: overrideStatus ?? statusRef.current,
    };
  }, []);

  const readLatestEntryRef = useRef(readLatestEntry);
  readLatestEntryRef.current = readLatestEntry;

  const flushEditorProse = useCallback((): { nextProse: string; nextBody: string } => {
    clearTimeout(proseSyncTimer.current);
    const docNode = latestDocRef.current ?? (editor && !editor.isDestroyed ? editor.state.doc : null);
    if (!docNode) return { nextProse: proseBodyRef.current, nextBody: bodyRef.current };
    const nextProse = tiptapDocToMarkdown(docNode.toJSON() as Parameters<typeof tiptapDocToMarkdown>[0]);
    const nextBody = composeBodyWithLeadingTrades(sessionTradeIdsRef.current, nextProse);
    latestDocRef.current = null;
    proseBodyRef.current = nextProse;
    bodyRef.current = nextBody;
    setProseBody(nextProse);
    setBody(nextBody);
    return { nextProse, nextBody };
  }, [editor]);

  const buildEntry = (overrideStatus?: JournalStatus, bodyOverride?: string): JournalEntry => ({
    ...latestRef.current,
    title: title.trim(),
    subtitle: subtitle.trim(),
    body: bodyOverride ?? body,
    coverPath,
    tags,
    status: overrideStatus ?? status,
  });

  const persist = async (next: JournalEntry): Promise<{ ok: boolean; entry: JournalEntry }> => {
    if (hasJournalContent(next)) {
      saveDraftBackup({ ...next, updatedAt: new Date().toISOString() });
    }
    setSaveState('saving');
    setErr('');
    try {
      const saved = await saveJournalEntry(next);
      latestRef.current = saved;
      dirtyRef.current = false;
      persistedRef.current = true;
      onSaved(saved);
      setSaveState('saved');
      return { ok: true, entry: saved };
    } catch (e) {
      setSaveState('error');
      setErr(e instanceof Error ? e.message : String(e));
      return { ok: false, entry: next };
    }
  };

  // Debounced autosave whenever content changes (also backs up immediately to localStorage).
  useEffect(() => {
    const hasContent = hasJournalContent({ title, subtitle, body, coverPath });
    if (!hasContent || !dirtyRef.current) return;
    saveDraftBackup({ ...buildEntry(), updatedAt: new Date().toISOString() });
    clearTimeout(saveTimer.current);
    setSaveState('saving');
    saveTimer.current = setTimeout(() => {
      void persist(buildEntry());
    }, 900);
    return () => clearTimeout(saveTimer.current);
  }, [title, subtitle, body, coverPath, tags, status]);

  // Synchronously back up any pending edits if the browser hides or unloads the tab.
  useEffect(() => {
    const backupPending = () => {
      if (!dirtyRef.current && !latestDocRef.current) return;
      const snapshot = { ...readLatestEntryRef.current(), updatedAt: new Date().toISOString() };
      if (hasJournalContent(snapshot)) saveDraftBackup(snapshot);
    };
    window.addEventListener('pagehide', backupPending);
    window.addEventListener('beforeunload', backupPending);
    return () => {
      window.removeEventListener('pagehide', backupPending);
      window.removeEventListener('beforeunload', backupPending);
    };
  }, []);

  // Flush and persist on unmount (e.g. Browser Back / route switch while typing).
  useEffect(() => {
    return () => {
      clearTimeout(proseSyncTimer.current);
      clearTimeout(saveTimer.current);
      if (!dirtyRef.current && !latestDocRef.current) return;
      const snapshot = { ...readLatestEntryRef.current(), updatedAt: new Date().toISOString() };
      if (!hasJournalContent(snapshot)) return;
      saveDraftBackup(snapshot);
      onSavedRef.current(snapshot);
      void saveJournalEntry(snapshot)
        .then(saved => onSavedRef.current(saved))
        .catch(() => {
          // Local backup remains in localStorage so the feed keeps and auto-retries the draft.
        });
    };
  }, []);

  // Lock background page scroll while the full-screen composer is open.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const handleUploadCover = async (file: File) => {
    setUploading(true);
    setErr('');
    try {
      const { path } = await uploadJournalImage(file);
      markDirty();
      setCoverPath(path);
      setCoverPickerOpen(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setUploading(false);
    }
  };

  const runStockSearch = async (q: string) => {
    setStockQuery(q);
    if (!q.trim()) {
      setStockResults([]);
      return;
    }
    setStockLoading(true);
    setErr('');
    try {
      const res = await searchStockPhotos(q);
      setStockResults(res);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setStockLoading(false);
    }
  };

  const addTag = (raw: string) => {
    const clean = raw.trim().replace(/^#/, '').slice(0, 28);
    if (!clean || tags.includes(clean)) return;
    markDirty();
    setTags(prev => [...prev, clean]);
  };

  const handlePublishToggle = async (nextStatus: JournalStatus) => {
    clearTimeout(saveTimer.current);
    const { nextBody } = flushEditorProse();
    const res = await persist(buildEntry(nextStatus, nextBody));
    if (!res.ok) return;
    setStatus(nextStatus);
    if (nextStatus === 'published') onClose(res.entry, true);
  };

  const handleBack = async () => {
    clearTimeout(saveTimer.current);
    const { nextBody } = flushEditorProse();
    const hasContent = hasJournalContent({ title, subtitle, body: nextBody, coverPath });
    if ((dirtyRef.current || !persistedRef.current) && hasContent) {
      const res = await persist(buildEntry(undefined, nextBody));
      if (!res.ok) return;
      onClose(res.entry, true);
    } else {
      if (!persistedRef.current && !hasContent) clearDraftBackup(latestRef.current.id);
      onClose(latestRef.current, persistedRef.current);
    }
  };

  const askMaxieDraft = async () => {
    const { nextProse: curProse, nextBody: curBody } = flushEditorProse();
    setDrafting(true);
    setErr('');
    try {
      const recent = trades.slice(0, 8).map(t => {
        const when = formatTradeWhen(t, { compact: true });
        return `- ${when}: ${t.name} ${t.side}, ${dS(t.pnl, true)}${t.setup ? `, setup: ${t.setup}` : ''}${t.mistakes.length ? `, mistakes: ${t.mistakes.join('/')}` : ''}${t.lesson ? ` — "${t.lesson}"` : ''}`;
      });
      const prompt = [
        title ? `Entry title: ${title}` : 'Write a thoughtful, calm Substack-style trading reflection in Markdown (use ## headings and a short > takeaway quote).',
        subtitle ? `Subtitle: ${subtitle}` : '',
        curBody.trim() ? `Current draft notes:\n${curBody.trim()}` : '',
        recent.length ? `Recent trades context:\n${recent.join('\n')}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');
      const r = await draftJournalMonth(prompt);
      if (!r.text) {
        setErr(r.error === 'no_key' ? 'Maxie needs GEMINI_API_KEY configured first.' : "Maxie couldn't draft right now. Try again.");
      } else {
        const nextProse = curProse.trim() ? `${curProse.trim()}\n\n${r.text}` : r.text;
        markDirty();
        setProseBody(nextProse);
        setBody(composeBodyWithLeadingTrades(sessionTradeIdsRef.current, nextProse));
        editor?.commands.setContent(bodyToEditorHtml(nextProse));
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setDrafting(false);
    }
  };

  const linkedIds = useMemo(() => extractLinkedTradeIds(body), [body]);

  const applyLinkedTradeIds = (nextIds: string[]) => {
    const { nextProse: curProse } = flushEditorProse();
    const inlineIds = extractLinkedTradeIds(curProse);
    const desiredSet = new Set(nextIds);
    const removedInline = inlineIds.filter(id => !desiredSet.has(id));
    let nextProse = curProse;
    if (removedInline.length > 0) {
      for (const id of removedInline) {
        nextProse = removeTradeFromBody(nextProse, id);
      }
      setProseBody(nextProse);
      editor?.commands.setContent(bodyToEditorHtml(nextProse));
    }
    const keptInlineSet = new Set(inlineIds.filter(id => desiredSet.has(id)));
    const nextSession = nextIds.filter(id => !keptInlineSet.has(id));
    markDirty();
    sessionTradeIdsRef.current = nextSession;
    setSessionTradeIds(nextSession);
    setBody(composeBodyWithLeadingTrades(nextSession, nextProse));
  };

  const toggleTradePicker = useCallback(() => {
    setTradePicker(prev =>
      prev
        ? null
        : {
            placement: 'top',
            pos: editor && !editor.isDestroyed ? editor.state.selection.from : null,
            includeReview: false,
          },
    );
  }, [editor]);

  const insertInlineTrades = useCallback(
    (ids: string[], pos: number | null, includeReview: boolean) => {
      if (!editor || editor.isDestroyed || ids.length === 0) return;
      const insertedSet = new Set(ids);
      const nextSession = sessionTradeIdsRef.current.filter(x => !insertedSet.has(x));
      if (nextSession.length !== sessionTradeIdsRef.current.length) {
        sessionTradeIdsRef.current = nextSession;
        setSessionTradeIds(nextSession);
      }

      const nodesToInsert = buildInlineTradeNodes(ids, includeReview);
      if (nodesToInsert.length === 0) return;

      const clampedPos =
        pos != null
          ? Math.max(0, Math.min(pos, editor.state.doc.content.size))
          : editor.state.selection.from;
      const $pos = editor.state.doc.resolve(clampedPos);
      const insertTarget: number | { from: number; to: number } =
        $pos.depth >= 1 && $pos.parent.type.name === 'paragraph' && $pos.parent.content.size === 0
          ? { from: $pos.before(1), to: $pos.after(1) }
          : $pos.depth >= 1
            ? $pos.after(1)
            : clampedPos;

      editor.chain().focus().insertContentAt(insertTarget, nodesToInsert).run();

      markDirty();
      latestDocRef.current = editor.state.doc;
      flushEditorProse();
    },
    [editor, flushEditorProse],
  );

  const removeSessionTrade = useCallback((id: string) => {
    const nextSession = sessionTradeIdsRef.current.filter(x => x !== id);
    markDirty();
    sessionTradeIdsRef.current = nextSession;
    setSessionTradeIds(nextSession);
    setBody(composeBodyWithLeadingTrades(nextSession, proseBodyRef.current));
  }, []);

  const runSlashCommand = (item: SlashCommandItem) => {
    const menu = slashMenuRef.current;
    setSlashMenu(null);
    setSlashIndex(0);
    if (!editor || !menu) return;

    const chain = editor.chain().focus().deleteRange({ from: menu.from, to: menu.to });
    switch (item.id) {
      case 'h2':
        chain.toggleHeading({ level: 2 }).run();
        break;
      case 'h3':
        chain.toggleHeading({ level: 3 }).run();
        break;
      case 'bullet':
        chain.toggleBulletList().run();
        break;
      case 'numbered':
        chain.toggleOrderedList().run();
        break;
      case 'quote':
        chain.toggleBlockquote().run();
        break;
      case 'divider':
        chain.setHorizontalRule().run();
        break;
      case 'trade':
        chain.run();
        setTradePicker({
          placement: 'cursor',
          pos: editor.state.selection.from,
          includeReview: false,
        });
        break;
      case 'trade-review':
        chain.run();
        setTradePicker({
          placement: 'cursor',
          pos: editor.state.selection.from,
          includeReview: true,
        });
        break;
      case 'image':
        chain.run();
        inlineFileRef.current?.click();
        break;
      case 'maxie':
        chain.run();
        void askMaxieDraft();
        break;
      case 'pretrade':
        chain.insertContent(bodyToEditorHtml(SLASH_PRETRADE_MD)).run();
        break;
      case 'debrief':
        chain.insertContent(bodyToEditorHtml(SLASH_DEBRIEF_MD)).run();
        break;
    }
  };
  runSlashRef.current = runSlashCommand;

  useEffect(() => {
    if (!slashMenu) return;
    const onMouseDown = (e: MouseEvent) => {
      if (slashPopoverRef.current && !slashPopoverRef.current.contains(e.target as globalThis.Node)) {
        setSlashMenu(null);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [slashMenu !== null]);

  useEffect(() => {
    if (!slashMenu) return;
    const active = slashItems[safeSlashIndex];
    if (!active) return;
    slashItemRefs.current[active.id]?.scrollIntoView({ block: 'nearest' });
  }, [slashMenu, slashItems, safeSlashIndex]);

  const coverStorage =
    coverPath && !coverPath.startsWith('data:') && !coverPath.startsWith('http') ? coverPath : undefined;

  const statusLabel = uploading
    ? 'Uploading…'
    : saveState === 'saving'
      ? 'Saving…'
      : saveState === 'saved'
        ? 'Saved'
        : saveState === 'error'
          ? 'Save failed'
          : status === 'draft'
            ? 'Draft'
            : 'Published';

  const words = body
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[\[trade:[^\]]+\]\]/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;

  const vp = useVisualViewport(true);

  const editorOverlay = (
    <div
      className={s.subFullScreen}
      data-kb={vp.keyboardOpen ? '1' : undefined}
      style={vp.keyboardOpen ? { paddingTop: `calc(${vp.top}px + env(safe-area-inset-top, 0px))`, paddingBottom: vp.kbHeight } : undefined}
      role="dialog"
      aria-modal="true"
      aria-label="Journal editor"
    >
      {/* Substack-style minimal top bar */}
      <header className={s.subFsBar}>
        <div className={s.subFsBarLeft}>
          <button type="button" className={s.subFsBackBtn} onClick={handleBack} aria-label="Back to Journal" title="Back to Journal">
            <Icon d={IC.chevLeft} size={18} />
            <span className={s.subFsBackText}>{saveState === 'saving' ? 'Saving…' : 'Done'}</span>
          </button>
          <span className={s.subFsStatus} data-state={saveState || status}>
            <span className={s.subFsStatusDot} aria-hidden="true" />
            {statusLabel}
          </span>
        </div>

        <div className={s.subFsBarRight}>
          <button
            type="button"
            className={s.subFsPillBtn}
            onClick={() => {
              setSlashMenu(null);
              setBubbleMenu(null);
              flushEditorProse();
              setMode(m => (m === 'write' ? 'preview' : 'write'));
            }}
          >
            {mode === 'write' ? 'Preview' : 'Write'}
          </button>
          {status === 'published' ? (
            <button type="button" className={s.subFsPillBtn} onClick={() => handlePublishToggle('draft')}>
              Unpublish
            </button>
          ) : (
            <button type="button" className={s.btnPrimarySm} onClick={() => handlePublishToggle('published')}>
              Publish
            </button>
          )}
        </div>
      </header>

      {/* Substack formatting toolbar: centered top bar on web, docked bottom bar on mobile */}
      {mode === 'write' && editor && (
        <div className={s.subFsDock} role="toolbar" aria-label="Formatting">
          <input
            ref={inlineFileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={e => {
              const f = e.target.files?.[0];
              if (f) void handleUploadInlineRef.current(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className={s.subDockBtn}
            data-on={editor.isActive('heading', { level: 2 }) || undefined}
            title="Heading"
            onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
          >
            H2
          </button>
          <button
            type="button"
            className={s.subDockBtn}
            data-on={editor.isActive('heading', { level: 3 }) || undefined}
            title="Subheading"
            onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
          >
            H3
          </button>
          <span className={s.subToolSep} aria-hidden="true" />
          <button
            type="button"
            className={s.subDockBtn}
            data-on={editor.isActive('bold') || undefined}
            title="Bold (Cmd/Ctrl+B)"
            onClick={() => editor.chain().focus().toggleBold().run()}
          >
            <strong>B</strong>
          </button>
          <button
            type="button"
            className={s.subDockBtn}
            data-on={editor.isActive('italic') || undefined}
            title="Italic (Cmd/Ctrl+I)"
            onClick={() => editor.chain().focus().toggleItalic().run()}
          >
            <em>I</em>
          </button>
          <button
            type="button"
            className={s.subDockBtn}
            data-on={editor.isActive('code') || undefined}
            title="Inline code"
            onClick={() => editor.chain().focus().toggleCode().run()}
          >
            <span style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12.5 }}>{'<>'}</span>
          </button>
          <span className={s.subToolSep} aria-hidden="true" />
          <button
            type="button"
            className={s.subDockBtn}
            title="Insert image (or paste / drop)"
            onClick={() => inlineFileRef.current?.click()}
            disabled={uploading}
          >
            <Icon d={IC.image} size={17} />
          </button>
          <button
            type="button"
            className={s.subDockBtn}
            data-on={editor.isActive('bulletList') || undefined}
            title="Bullet list"
            onClick={() => editor.chain().focus().toggleBulletList().run()}
          >
            <Icon d={IC.list} size={17} />
          </button>
          <button
            type="button"
            className={s.subDockBtn}
            data-on={editor.isActive('orderedList') || undefined}
            title="Numbered list"
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
          >
            <span style={{ fontSize: 12.5, fontWeight: 600 }}>1.</span>
          </button>
          <button
            type="button"
            className={s.subDockBtn}
            data-on={editor.isActive('blockquote') || undefined}
            title="Quote"
            onClick={() => editor.chain().focus().toggleBlockquote().run()}
          >
            <Icon d={IC.quote} size={16} />
          </button>
          <button
            type="button"
            className={s.subDockBtn}
            title="Divider"
            onClick={() => editor.chain().focus().setHorizontalRule().run()}
          >
            —
          </button>
          {trades.length > 0 && (
            <>
              <span className={s.subToolSep} aria-hidden="true" />
              <button
                type="button"
                className={s.subDockBtn}
                data-on={tradePicker !== null || undefined}
                title="Insert trade card at cursor or pin to top"
                onClick={() =>
                  setTradePicker(prev =>
                    prev
                      ? null
                      : {
                          placement: proseBodyRef.current.trim() ? 'cursor' : 'top',
                          pos: editor && !editor.isDestroyed ? editor.state.selection.from : null,
                          includeReview: false,
                        },
                  )
                }
              >
                <Icon d={IC.link} size={16} />
                <span className={s.subDockLabel}>{linkedIds.length > 0 ? `Trades (${linkedIds.length})` : 'Link trades'}</span>
              </button>
            </>
          )}
          <span className={s.subToolSep} aria-hidden="true" />
          <button
            type="button"
            className={s.subDockBtn}
            title="Ask Maxie to help draft"
            onClick={askMaxieDraft}
            disabled={drafting}
          >
            <Icon d={IC.sparkle} size={16} />
            <span className={s.subDockLabel}>{drafting ? 'Drafting…' : 'Maxie'}</span>
          </button>
        </div>
      )}

      {/* Scrollable full-screen writing / preview body */}
      <div
        className={s.subFsScroll}
        onScroll={() => {
          if (slashMenu) setSlashMenu(null);
          if (bubbleMenu) setBubbleMenu(null);
        }}
      >
        <div className={s.subFsInner}>
          {err && (
            <div className={s.subErrBanner} role="alert">
              <div>
                {err}
                {saveState === 'error' && ' — Your draft is backed up locally on this device.'}
              </div>
              {saveState === 'error' && (
                <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={s.btnOutlineSm}
                    onClick={() => {
                      const { nextBody } = flushEditorProse();
                      void persist(buildEntry(undefined, nextBody));
                    }}
                  >
                    Retry save
                  </button>
                  <button
                    type="button"
                    className={s.btnOutlineSm}
                    onClick={() => {
                      const { nextBody } = flushEditorProse();
                      const snapshot = {
                        ...buildEntry(undefined, nextBody),
                        updatedAt: new Date().toISOString(),
                      };
                      if (hasJournalContent(snapshot)) {
                        saveDraftBackup(snapshot);
                        onSaved(snapshot);
                      }
                      dirtyRef.current = false;
                      latestDocRef.current = null;
                      onClose(snapshot, hasJournalContent(snapshot) || persistedRef.current);
                    }}
                  >
                    Close (kept locally)
                  </button>
                </div>
              )}
            </div>
          )}

          {mode === 'preview' ? (
            <article className={s.subFsPreview}>
              <header className={s.subArticleHead}>
                {status === 'draft' && <span className={s.subDraftBadge}>Draft preview</span>}
                <h1 className={s.subTitle}>{title.trim() || 'Untitled entry'}</h1>
                {subtitle.trim() && <p className={s.subSubtitle}>{subtitle.trim()}</p>}
                {tags.length > 0 && (
                  <div className={s.subTagRow}>
                    {tags.map(t => (
                      <span key={t} className={s.subTag}>
                        {t}
                      </span>
                    ))}
                  </div>
                )}
              </header>
              {coverPath && (
                <div className={s.subCoverWrap}>
                  <JournalImage src={coverPath} storagePath={coverStorage} alt={title || 'Cover'} className={s.subCoverImg} />
                </div>
              )}
              <JournalArticleBody body={body} tradesById={tradesById} dS={dS} />
            </article>
          ) : (
            <div className={s.subFsCanvas}>
              {/* Cover image strip + Stock Photo Search */}
              <input
                ref={coverFileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={e => {
                  const f = e.target.files?.[0];
                  if (f) void handleUploadCover(f);
                  e.target.value = '';
                }}
              />
              {coverPath ? (
                <div className={s.subCoverWrap}>
                  <JournalImage src={coverPath} storagePath={coverStorage} alt="Cover" className={s.subCoverImg} />
                  <div className={s.subCoverControls}>
                    <button type="button" className={s.subCoverGlassBtn} onClick={() => setCoverPickerOpen(v => !v)}>
                      Change
                    </button>
                    <button
                      type="button"
                      className={s.subCoverGlassBtn}
                      onClick={() => {
                        markDirty();
                        setCoverPath(null);
                      }}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ) : (
                (!showSubtitle && !subtitle.trim()) || (!showTags && tags.length === 0) || !coverPath ? (
                  <div className={s.subOptBar}>
                    <button
                      type="button"
                      className={s.subOptBtn}
                      onClick={() => setCoverPickerOpen(v => !v)}
                      disabled={uploading}
                    >
                      <Icon d={IC.image} size={13} /> Add cover
                    </button>
                    {!showSubtitle && !subtitle.trim() && (
                      <button
                        type="button"
                        className={s.subOptBtn}
                        onClick={() => {
                          setShowSubtitle(true);
                          requestAnimationFrame(() => subtitleInputRef.current?.focus());
                        }}
                      >
                        + Add subtitle
                      </button>
                    )}
                    {!showTags && tags.length === 0 && (
                      <button
                        type="button"
                        className={s.subOptBtn}
                        onClick={() => {
                          setShowTags(true);
                          requestAnimationFrame(() => tagInputRef.current?.focus());
                        }}
                      >
                        + Add tags
                      </button>
                    )}
                  </div>
                ) : null
              )}

              {coverPath && ((!showSubtitle && !subtitle.trim()) || (!showTags && tags.length === 0)) && (
                <div className={s.subOptBar}>
                  {!showSubtitle && !subtitle.trim() && (
                    <button
                      type="button"
                      className={s.subOptBtn}
                      onClick={() => {
                        setShowSubtitle(true);
                        requestAnimationFrame(() => subtitleInputRef.current?.focus());
                      }}
                    >
                      + Add subtitle
                    </button>
                  )}
                  {!showTags && tags.length === 0 && (
                    <button
                      type="button"
                      className={s.subOptBtn}
                      onClick={() => {
                        setShowTags(true);
                        requestAnimationFrame(() => tagInputRef.current?.focus());
                      }}
                    >
                      + Add tags
                    </button>
                  )}
                </div>
              )}

              {coverPickerOpen && (
                <div className={s.subCoverPicker}>
                  <div className={s.subCoverPickerHead}>
                    <button type="button" className={s.btnOutlineSm} onClick={() => coverFileRef.current?.click()} disabled={uploading}>
                      <Icon d={IC.image} size={14} /> Upload from device
                    </button>
                    <form
                      className={s.subStockForm}
                      onSubmit={e => {
                        e.preventDefault();
                        void runStockSearch(stockQuery);
                      }}
                    >
                      <Icon d={IC.search} size={14} />
                      <input
                        value={stockQuery}
                        onChange={e => setStockQuery(e.target.value)}
                        placeholder="Search stock photos…"
                        aria-label="Search stock photos"
                      />
                    </form>
                    <button type="button" className={s.iconBtnSm} aria-label="Close cover picker" onClick={() => setCoverPickerOpen(false)}>
                      <Icon d={IC.close} size={15} />
                    </button>
                  </div>
                  <div className={s.subTagFilterRow} style={{ marginTop: 0 }}>
                    {STOCK_PRESETS.map(p => (
                      <button key={p} type="button" className={s.subTagChip} onClick={() => void runStockSearch(p)}>
                        {p}
                      </button>
                    ))}
                  </div>
                  {stockLoading ? (
                    <StockPhotoGridSkeleton />
                  ) : stockResults.length > 0 ? (
                    <div className={`${s.subStockGrid} ${s.fadeReveal}`}>
                      {stockResults.map(photo => (
                        <button
                          key={photo.url}
                          type="button"
                          className={s.subStockItem}
                          title={photo.title}
                          onClick={() => {
                            markDirty();
                            setCoverPath(photo.url);
                            setCoverPickerOpen(false);
                          }}
                        >
                          <img src={photo.thumb} alt={photo.title} loading="lazy" />
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              )}

              {/* Borderless Substack Title & collapsible Subtitle / Tags */}
              <input
                className={s.subTitleInput}
                value={title}
                onChange={e => {
                  markDirty();
                  setTitle(e.target.value);
                }}
                placeholder="Title"
                aria-label="Entry title"
              />
              {(showSubtitle || subtitle.trim()) && (
                <input
                  ref={subtitleInputRef}
                  className={s.subSubtitleInput}
                  value={subtitle}
                  onChange={e => {
                    markDirty();
                    setSubtitle(e.target.value);
                  }}
                  onBlur={() => {
                    if (!subtitle.trim()) setShowSubtitle(false);
                  }}
                  placeholder="Add a subtitle…"
                  aria-label="Entry subtitle"
                />
              )}

              {(showTags || tags.length > 0) && (
                <div className={s.subTagEditor}>
                  {tags.map(t => (
                    <span key={t} className={s.subTagRemovable}>
                      {t}
                      <button
                        type="button"
                        aria-label={`Remove ${t}`}
                        onClick={() => {
                          markDirty();
                          setTags(prev => prev.filter(x => x !== t));
                        }}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  <input
                    ref={tagInputRef}
                    className={s.subTagInput}
                    value={tagInput}
                    onChange={e => setTagInput(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' || e.key === ',') {
                        e.preventDefault();
                        addTag(tagInput);
                        setTagInput('');
                      } else if (e.key === 'Backspace' && !tagInput && tags.length) {
                        markDirty();
                        setTags(prev => prev.slice(0, -1));
                      }
                    }}
                    onBlur={() => {
                      const typed = tagInput.trim();
                      if (typed) {
                        addTag(typed);
                        setTagInput('');
                      } else if (tags.length === 0) {
                        setShowTags(false);
                      }
                    }}
                    placeholder={tags.length ? 'Add tag…' : 'Add tags (e.g. BTC, Perps, Psychology)…'}
                    aria-label="Add tag"
                  />
                </div>
              )}

              {sessionTradeIds.length === 1 && (
                <EmbeddedTradeCard
                  trade={tradesById.get(sessionTradeIds[0])}
                  dS={dS}
                  onManage={trades.length > 0 ? toggleTradePicker : undefined}
                  onRemove={() => removeSessionTrade(sessionTradeIds[0])}
                />
              )}

              {sessionTradeIds.length > 1 && (
                <GroupedLinkedTradesCard
                  tradeIds={sessionTradeIds}
                  tradesById={tradesById}
                  dS={dS}
                  defaultCollapsed={true}
                  onManage={trades.length > 0 ? toggleTradePicker : undefined}
                  onRemoveTrade={removeSessionTrade}
                />
              )}

              {tradePicker && (
                <TradeLinkPicker
                  modal
                  trades={trades}
                  linkedIds={linkedIds}
                  dS={dS}
                  placement={tradePicker.placement}
                  onPlacementChange={placement => setTradePicker(prev => (prev ? { ...prev, placement } : null))}
                  includeReview={tradePicker.includeReview}
                  onIncludeReviewChange={includeReview => setTradePicker(prev => (prev ? { ...prev, includeReview } : null))}
                  onApply={nextIds => {
                    if (tradePicker.placement === 'cursor') {
                      insertInlineTrades(nextIds, tradePicker.pos, tradePicker.includeReview);
                    } else {
                      applyLinkedTradeIds(nextIds);
                    }
                    setTradePicker(null);
                  }}
                  onClose={() => setTradePicker(null)}
                />
              )}

              {/* Seamless borderless WYSIWYG writing canvas */}
              <EditorContent editor={editor} className={s.subProseWrap} />
            </div>
          )}
        </div>
      </div>

      {/* Notion-style floating selection bubble toolbar */}
      {mode === 'write' && editor && bubbleMenu && !slashMenu && (
        <div
          className={s.subBubbleMenu}
          role="toolbar"
          aria-label="Selection formatting"
          style={{
            top: bubbleMenu.top,
            left: bubbleMenu.left,
            transform: bubbleMenu.placement === 'above' ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
          }}
        >
          <button
            type="button"
            className={s.subBubbleBtn}
            data-on={editor.isActive('bold') || undefined}
            title="Bold"
            onMouseDown={e => e.preventDefault()}
            onClick={() => editor.chain().focus().toggleBold().run()}
          >
            <strong>B</strong>
          </button>
          <button
            type="button"
            className={s.subBubbleBtn}
            data-on={editor.isActive('italic') || undefined}
            title="Italic"
            onMouseDown={e => e.preventDefault()}
            onClick={() => editor.chain().focus().toggleItalic().run()}
          >
            <em>I</em>
          </button>
          <button
            type="button"
            className={s.subBubbleBtn}
            data-on={editor.isActive('code') || undefined}
            title="Inline code"
            onMouseDown={e => e.preventDefault()}
            onClick={() => editor.chain().focus().toggleCode().run()}
          >
            <span style={{ fontFamily: 'ui-monospace, monospace', fontSize: 11.5 }}>{'<>'}</span>
          </button>
          <span className={s.subBubbleSep} aria-hidden="true" />
          <button
            type="button"
            className={s.subBubbleBtn}
            data-on={editor.isActive('heading', { level: 2 }) || undefined}
            title="Heading 2"
            onMouseDown={e => e.preventDefault()}
            onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
          >
            H2
          </button>
          <button
            type="button"
            className={s.subBubbleBtn}
            data-on={editor.isActive('heading', { level: 3 }) || undefined}
            title="Heading 3"
            onMouseDown={e => e.preventDefault()}
            onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
          >
            H3
          </button>
          <button
            type="button"
            className={s.subBubbleBtn}
            data-on={editor.isActive('blockquote') || undefined}
            title="Quote"
            onMouseDown={e => e.preventDefault()}
            onClick={() => editor.chain().focus().toggleBlockquote().run()}
          >
            <Icon d={IC.quote} size={14} />
          </button>
        </div>
      )}

      {/* Notion / ClickUp-style floating slash command palette */}
      {mode === 'write' && slashMenu && (
        <div
          ref={slashPopoverRef}
          className={s.subSlashMenu}
          role="listbox"
          aria-label="Insert block or command"
          style={{
            top: slashMenu.top,
            left: slashMenu.left,
            transform: slashMenu.placement === 'above' ? 'translateY(-100%)' : undefined,
          }}
        >
          <div className={s.subSlashList}>
            {slashItems.length === 0 ? (
              <div className={s.subSlashEmpty}>
                No matching command for “/{slashMenu.query}”
              </div>
            ) : (
              (() => {
                let flatIdx = 0;
                return SLASH_GROUPS.map(group => {
                  const groupItems = slashItems.filter(it => it.group === group);
                  if (groupItems.length === 0) return null;
                  return (
                    <div key={group}>
                      <div className={s.subSlashGroup}>{group}</div>
                      {groupItems.map(item => {
                        const idx = flatIdx++;
                        const active = idx === safeSlashIndex;
                        return (
                          <button
                            key={item.id}
                            ref={el => {
                              slashItemRefs.current[item.id] = el;
                            }}
                            type="button"
                            role="option"
                            aria-selected={active}
                            className={s.subSlashItem}
                            data-active={active || undefined}
                            onMouseDown={e => e.preventDefault()}
                            onMouseEnter={() => setSlashIndex(idx)}
                            onClick={() => runSlashCommand(item)}
                          >
                            <span className={s.subSlashIcon} aria-hidden="true">
                              <Icon d={IC[item.icon]} size={15} />
                            </span>
                            <span className={s.subSlashMeta}>
                              <span className={s.subSlashTitle}>{item.title}</span>
                              <span className={s.subSlashDesc}>{item.description}</span>
                            </span>
                            {item.shortcut && <kbd className={s.subSlashShortcut}>{item.shortcut}</kbd>}
                          </button>
                        );
                      })}
                    </div>
                  );
                });
              })()
            )}
          </div>
          <div className={s.subSlashFoot}>
            <span>↑↓ navigate</span>
            <span aria-hidden="true">·</span>
            <span>↵ select</span>
            <span aria-hidden="true">·</span>
            <span>esc close</span>
          </div>
        </div>
      )}

      {/* Subtle desktop word-count footer */}
      <footer className={s.subFsFoot}>
        <span>{words} {words === 1 ? 'word' : 'words'}</span>
        <span aria-hidden="true">·</span>
        <span>Type / for commands · Paste or drop images directly into the canvas</span>
      </footer>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(editorOverlay, document.body) : editorOverlay;
}

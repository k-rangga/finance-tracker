import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import s from '../../styles/ui.module.css';
import { bodyToEditorHtml, parseJournalBlocks, tiptapDocToMarkdown, type JournalListItem } from '../../lib/journal';

function ToolbarIcon({ d }: { d: ReactNode }) {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {d}
    </svg>
  );
}

/**
 * Compact rich-text lesson editor backed by TipTap (StarterKit) and portable Markdown.
 * Supports bold, italic, strike, bullet lists, numbered lists, and blockquotes while
 * staying 100% compatible with existing plain-text lesson strings.
 */
export function LessonEditor({
  value,
  onChange,
  placeholder = 'Write your lesson…',
  compact = false,
  starters,
}: {
  value: string;
  onChange: (md: string) => void;
  placeholder?: string;
  compact?: boolean;
  starters?: readonly string[];
}) {
  const [focused, setFocused] = useState(false);
  const lastEmittedRef = useRef(value);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
        codeBlock: false,
        horizontalRule: false,
      }),
      Placeholder.configure({
        placeholder,
      }),
    ],
    content: bodyToEditorHtml(value),
    onUpdate: ({ editor: ed }) => {
      const nextMd = tiptapDocToMarkdown(ed.getJSON() as Parameters<typeof tiptapDocToMarkdown>[0]);
      lastEmittedRef.current = nextMd;
      onChangeRef.current(nextMd);
    },
    onFocus: () => setFocused(true),
    onBlur: () => setFocused(false),
    editorProps: {
      attributes: {
        'aria-label': 'Lesson',
      },
    },
  });

  useEffect(() => {
    if (!editor || value === lastEmittedRef.current) return;
    lastEmittedRef.current = value;
    editor.commands.setContent(bodyToEditorHtml(value), { emitUpdate: false });
  }, [editor, value]);

  const insertStarter = (text: string) => {
    if (!editor) return;
    editor.chain().focus().insertContent(text).run();
  };

  const showStarters = !!starters?.length && !value.trim() && (!compact || focused);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
      <div className={`${s.rcLessonBox}${compact ? ' ' + s.rcLessonBoxCompact : ''}`}>
        <div className={s.rcLessonToolbar} role="toolbar" aria-label="Lesson formatting">
          <button
            type="button"
            className={s.rcLessonToolBtn}
            title="Bold"
            aria-label="Bold"
            data-active={editor?.isActive('bold') || undefined}
            aria-pressed={editor?.isActive('bold') ?? false}
            onMouseDown={e => e.preventDefault()}
            onClick={() => editor?.chain().focus().toggleBold().run()}
          >
            <strong style={{ fontWeight: 700 }}>B</strong>
          </button>
          <button
            type="button"
            className={s.rcLessonToolBtn}
            title="Italic"
            aria-label="Italic"
            data-active={editor?.isActive('italic') || undefined}
            aria-pressed={editor?.isActive('italic') ?? false}
            onMouseDown={e => e.preventDefault()}
            onClick={() => editor?.chain().focus().toggleItalic().run()}
          >
            <em style={{ fontFamily: 'Georgia, serif', fontSize: 13 }}>I</em>
          </button>
          <button
            type="button"
            className={s.rcLessonToolBtn}
            title="Strikethrough"
            aria-label="Strikethrough"
            data-active={editor?.isActive('strike') || undefined}
            aria-pressed={editor?.isActive('strike') ?? false}
            onMouseDown={e => e.preventDefault()}
            onClick={() => editor?.chain().focus().toggleStrike().run()}
          >
            <span style={{ textDecoration: 'line-through' }}>S</span>
          </button>
          <span className={s.rcLessonToolSep} aria-hidden="true" />
          <button
            type="button"
            className={s.rcLessonToolBtn}
            title="Bullet list"
            aria-label="Bullet list"
            data-active={editor?.isActive('bulletList') || undefined}
            aria-pressed={editor?.isActive('bulletList') ?? false}
            onMouseDown={e => e.preventDefault()}
            onClick={() => editor?.chain().focus().toggleBulletList().run()}
          >
            <ToolbarIcon
              d={
                <>
                  <circle cx="3" cy="4" r="0.8" fill="currentColor" stroke="none" />
                  <circle cx="3" cy="8" r="0.8" fill="currentColor" stroke="none" />
                  <circle cx="3" cy="12" r="0.8" fill="currentColor" stroke="none" />
                  <line x1="6" y1="4" x2="13.5" y2="4" />
                  <line x1="6" y1="8" x2="13.5" y2="8" />
                  <line x1="6" y1="12" x2="13.5" y2="12" />
                </>
              }
            />
          </button>
          <button
            type="button"
            className={s.rcLessonToolBtn}
            title="Numbered list"
            aria-label="Numbered list"
            data-active={editor?.isActive('orderedList') || undefined}
            aria-pressed={editor?.isActive('orderedList') ?? false}
            onMouseDown={e => e.preventDefault()}
            onClick={() => editor?.chain().focus().toggleOrderedList().run()}
          >
            <ToolbarIcon
              d={
                <>
                  <path d="M2.2 3.2h1.2v2.4" strokeWidth="1.2" />
                  <path d="M2 7.5c0-.6.5-.9 1-.9s1 .3 1 .8c0 .5-.4.8-.9 1.1L2 9.4h2" strokeWidth="1.15" />
                  <path d="M2 11.4h1.6l-.9 1c.6 0 1.1.3 1.1.9 0 .5-.5.9-1.1.9-.4 0-.7-.1-.9-.3" strokeWidth="1.15" />
                  <line x1="6.5" y1="4" x2="13.5" y2="4" />
                  <line x1="6.5" y1="8" x2="13.5" y2="8" />
                  <line x1="6.5" y1="12" x2="13.5" y2="12" />
                </>
              }
            />
          </button>
          <button
            type="button"
            className={s.rcLessonToolBtn}
            title="Quote"
            aria-label="Quote"
            data-active={editor?.isActive('blockquote') || undefined}
            aria-pressed={editor?.isActive('blockquote') ?? false}
            onMouseDown={e => e.preventDefault()}
            onClick={() => editor?.chain().focus().toggleBlockquote().run()}
          >
            <ToolbarIcon
              d={
                <>
                  <line x1="3.5" y1="3" x2="3.5" y2="13" strokeWidth="2" />
                  <line x1="7" y1="5.5" x2="13" y2="5.5" />
                  <line x1="7" y1="9.5" x2="11.5" y2="9.5" />
                </>
              }
            />
          </button>
        </div>
        <div className={s.rcLessonEditor}>
          <EditorContent editor={editor} />
        </div>
      </div>

      {showStarters && starters && (
        <div className={s.invStarterRow}>
          {starters.map(st => (
            <button
              key={st}
              type="button"
              className={s.invStarterChip}
              onMouseDown={e => e.preventDefault()}
              onClick={() => insertStarter(st)}
            >
              + {st.trim()}…
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*|~~[^~]+~~|`[^`]+`)/g);
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**') && p.length > 4) return <strong key={i}>{p.slice(2, -2)}</strong>;
    if (p.startsWith('*') && p.endsWith('*') && p.length > 2) return <em key={i}>{p.slice(1, -1)}</em>;
    if (p.startsWith('~~') && p.endsWith('~~') && p.length > 4) return <s key={i}>{p.slice(2, -2)}</s>;
    if (p.startsWith('`') && p.endsWith('`') && p.length > 2) return <code key={i}>{p.slice(1, -1)}</code>;
    return p;
  });
}

function renderListItems(type: 'list' | 'ol', items: JournalListItem[], key: string): ReactNode {
  const Tag = type === 'ol' ? 'ol' : 'ul';
  return (
    <Tag key={key}>
      {items.map((item, idx) => (
        <li key={idx}>
          {item.text && renderInlineMarkdown(item.text)}
          {(item.children ?? []).map((ch, ci) => renderListItems(ch.type, ch.items, `${key}-${idx}-${ci}`))}
        </li>
      ))}
    </Tag>
  );
}

/** Renders Markdown-formatted lessons cleanly inside embedded cards and drawers. */
export function LessonContent({ text, className }: { text: string; className?: string }) {
  const blocks = useMemo(() => parseJournalBlocks(text), [text]);
  if (!blocks.length) return null;
  return (
    <div className={className ? `${s.rcLessonRendered} ${className}` : s.rcLessonRendered}>
      {blocks.map((b, i) => {
        if (b.type === 'list' || b.type === 'ol') {
          const tree = b.tree ?? b.items.map(t => ({ text: t }));
          return renderListItems(b.type, tree, `l-${i}`);
        }
        if (b.type === 'quote') return <blockquote key={i}>{renderInlineMarkdown(b.text)}</blockquote>;
        if (b.type === 'p' || b.type === 'h1' || b.type === 'h2' || b.type === 'h3') {
          return <p key={i}>{renderInlineMarkdown(b.text)}</p>;
        }
        return null;
      })}
    </div>
  );
}

/** Strips basic Markdown syntax for compact single-line previews. */
export function lessonPlainText(md: string): string {
  return md
    .replace(/\r\n?/g, '\n')
    .replace(/^\s*(?:[-*+]|\d+\.|>)\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

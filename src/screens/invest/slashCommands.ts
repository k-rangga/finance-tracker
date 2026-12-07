import type { IconName } from '../../components/Icon';

export type SlashGroup = 'Basic blocks' | 'Trading & media' | 'Templates';

export type SlashCommandId =
  | 'h2'
  | 'h3'
  | 'bullet'
  | 'numbered'
  | 'quote'
  | 'divider'
  | 'trade'
  | 'trade-review'
  | 'image'
  | 'maxie'
  | 'pretrade'
  | 'debrief';

export type SlashCommandItem = {
  id: SlashCommandId;
  group: SlashGroup;
  title: string;
  description: string;
  shortcut?: string;
  icon: IconName;
  keywords: readonly string[];
};

export type SlashMatch = {
  query: string;
  startOffset: number;
  endOffset: number;
};

export const SLASH_GROUPS: readonly SlashGroup[] = ['Basic blocks', 'Trading & media', 'Templates'];

export const SLASH_COMMANDS: readonly SlashCommandItem[] = [
  {
    id: 'h2',
    group: 'Basic blocks',
    title: 'Heading 2',
    description: 'Large section heading',
    shortcut: '##',
    icon: 'edit',
    keywords: ['h2', 'heading', 'title', 'section'],
  },
  {
    id: 'h3',
    group: 'Basic blocks',
    title: 'Heading 3',
    description: 'Compact subheading',
    shortcut: '###',
    icon: 'edit',
    keywords: ['h3', 'subheading', 'heading'],
  },
  {
    id: 'bullet',
    group: 'Basic blocks',
    title: 'Bullet list',
    description: 'Unordered list of points',
    shortcut: '-',
    icon: 'list',
    keywords: ['ul', 'bullet', 'list', 'points'],
  },
  {
    id: 'numbered',
    group: 'Basic blocks',
    title: 'Numbered list',
    description: 'Ordered step-by-step list',
    shortcut: '1.',
    icon: 'list',
    keywords: ['ol', 'numbered', 'ordered', 'steps'],
  },
  {
    id: 'quote',
    group: 'Basic blocks',
    title: 'Quote / Rule',
    description: 'Highlight a rule or takeaway',
    shortcut: '>',
    icon: 'quote',
    keywords: ['quote', 'blockquote', 'callout', 'lesson', 'rule'],
  },
  {
    id: 'divider',
    group: 'Basic blocks',
    title: 'Divider',
    description: 'Separate sections with a thin rule',
    shortcut: '---',
    icon: 'minus',
    keywords: ['hr', 'divider', 'line', 'separator'],
  },
  {
    id: 'trade',
    group: 'Trading & media',
    title: 'Trade card',
    description: 'Insert a standalone trade card at your cursor',
    icon: 'link',
    keywords: ['trade', 'card', 'embed', 'single', 'link', 'hyperliquid', 'perp', 'stock', 'position', 'fill'],
  },
  {
    id: 'trade-review',
    group: 'Trading & media',
    title: 'Trade + review',
    description: 'Insert a trade card with a review block below',
    icon: 'book',
    keywords: ['trade', 'review', 'card', 'single', 'debrief', 'setup', 'lesson'],
  },
  {
    id: 'image',
    group: 'Trading & media',
    title: 'Image / Chart',
    description: 'Upload a chart screenshot or photo',
    icon: 'image',
    keywords: ['image', 'img', 'photo', 'chart', 'screenshot', 'upload'],
  },
  {
    id: 'maxie',
    group: 'Trading & media',
    title: 'Ask Maxie',
    description: 'Draft reflection from your recent trades',
    icon: 'sparkle',
    keywords: ['ai', 'maxie', 'draft', 'assistant', 'generate'],
  },
  {
    id: 'pretrade',
    group: 'Templates',
    title: 'Pre-trade plan',
    description: 'Insert Thesis, Entry, Stop & Sizing checklist',
    icon: 'check',
    keywords: ['pre', 'plan', 'setup', 'checklist', 'thesis', 'invalidation'],
  },
  {
    id: 'debrief',
    group: 'Templates',
    title: 'Trade debrief',
    description: 'Insert Execution & Lesson review blocks',
    icon: 'book',
    keywords: ['post', 'debrief', 'review', 'reflection', 'lesson'],
  },
];

export const SLASH_PRETRADE_MD = [
  '## Thesis & setup',
  '',
  '- **Catalyst / structure:** ',
  '- **Planned entry:** ',
  '- **Invalidation / stop:** ',
  '- **Risk / size:** ',
].join('\n');

export const SLASH_DEBRIEF_MD = [
  '## Execution',
  '',
  '- ',
  '',
  '## What I learned',
  '',
  '> ',
].join('\n');

export const SLASH_TRADE_REVIEW_MD = [
  '### Trade review',
  '',
  '- **Setup / thesis:** ',
  '- **Execution:** ',
  '',
  '> **Takeaway:** ',
].join('\n');

export type InlineContentNode = {
  type: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  text?: string;
  content?: InlineContentNode[];
};

/**
 * Builds one atomic TipTap node array for inline trade insertion (optionally followed by a structured review block).
 * Keeping all blocks in one payload avoids a second insert replacing the selected atom node.
 */
export function buildInlineTradeNodes(tradeIds: readonly string[], includeReview: boolean): InlineContentNode[] {
  const nodes: InlineContentNode[] = [];
  for (const rawId of tradeIds) {
    const tradeId = rawId.trim();
    if (tradeId) nodes.push({ type: 'journalTrade', attrs: { tradeId } });
  }
  if (nodes.length === 0) return [];

  if (includeReview) {
    nodes.push(
      {
        type: 'heading',
        attrs: { level: 3 },
        content: [{ type: 'text', text: 'Trade review' }],
      },
      {
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', marks: [{ type: 'bold' }], text: 'Setup / thesis:' }, { type: 'text', text: ' ' }],
              },
            ],
          },
          {
            type: 'listItem',
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', marks: [{ type: 'bold' }], text: 'Execution:' }, { type: 'text', text: ' ' }],
              },
            ],
          },
        ],
      },
      {
        type: 'blockquote',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', marks: [{ type: 'bold' }], text: 'Takeaway:' }, { type: 'text', text: ' ' }],
          },
        ],
      },
    );
  }

  nodes.push({ type: 'paragraph' });
  return nodes;
}

/**
 * Detects an active `/query` at the end of `textBeforeCaret` (at line start or preceded by whitespace).
 * Ignores mid-token slashes like `https://...` or `BTC/USD` and closes once a space is typed.
 */
export function matchSlashQuery(textBeforeCaret: string): SlashMatch | null {
  const m = /(?:^|\s)(\/([^\s/]*))$/.exec(textBeforeCaret);
  if (!m) return null;
  const fullSlash = m[1];
  const query = m[2];
  const endOffset = textBeforeCaret.length;
  return {
    query,
    startOffset: endOffset - fullSlash.length,
    endOffset,
  };
}

/** Filters and ranks slash commands against a typed query (exact/prefix title & keyword matches first). */
export function filterSlashCommands(query: string): SlashCommandItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...SLASH_COMMANDS];

  const scored: { item: SlashCommandItem; score: number }[] = [];
  for (const item of SLASH_COMMANDS) {
    const title = item.title.toLowerCase();
    const desc = item.description.toLowerCase();
    const group = item.group.toLowerCase();
    let score = -1;

    if (title === q || item.keywords.some(k => k === q)) {
      score = 0;
    } else if (title.startsWith(q)) {
      score = 1;
    } else if (item.keywords.some(k => k.startsWith(q))) {
      score = 2;
    } else if (title.includes(q)) {
      score = 3;
    } else if (item.keywords.some(k => k.includes(q))) {
      score = 4;
    } else if (desc.includes(q) || group.includes(q)) {
      score = 5;
    }

    if (score >= 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => a.score - b.score);
  return scored.map(x => x.item);
}

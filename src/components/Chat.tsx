import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type ReactNode,
} from 'react';
import s from '../styles/ui.module.css';
import { IC, Icon } from './Icon';
import { Logo, type MaxieMood } from './Logo';
import { WhatIfCard } from './WhatIfCard';
import {
  AUTO_COMPACT_THRESHOLD_PCT,
  COMPACT_KEEP_RECENT,
  COMPACT_MIN_ACTIVE,
  askGeminiStream,
  friendlyErrorDetail,
  isBusyAnswer,
  buildLocalCompactedSummary,
  chatContext,
  compactChat,
  estimateChatContextUsage,
  estimateTokens,
  extractFollowUps,
  modelLabel,
  shouldUseDeepMode,
  whatIfChip,
  withWhatIfChip,
  type AppliedActionState,
  type AppliedActionUndo,
  type AppliedScenarioState,
  type ChatAction,
  type ChatAttachment,
  type ChatMessage,
} from '../lib/chat';
import { normalizeWhatIfSpec, parseWhatIfPrompt, simulateWhatIf } from '../lib/whatIf';
import { categoryMath, type CategoryMath } from '../lib/categoryMath';
import { todayRoom, type Budget, type TxView } from '../lib/budget';
import type { Cycle } from '../lib/cycle';
import type { FixedBillStatus } from '../lib/fixedBills';
import { useData } from '../lib/data';
import { useSettings } from '../lib/settings';
import { useVisualViewport } from '../lib/useVisualViewport';
import { useSetLimits } from '../lib/limits';
import { onVercel } from '../lib/supabase';
import { C } from '../lib/tokens';
import { CATEGORIES, categoryByName, categoryLabel, OTHER_CATEGORIES } from '../data/categories';
import { merchantKey } from '../data/transactions';
import { tidyName, toISO } from '../lib/format';
import { paceInsight, weekendSafeSplit } from '../lib/pace';
import { newJournalId, saveJournalEntry } from '../lib/journal';
import { startChallenge } from '../screens/categoriesExtras';
import type { FortAssetsAlert, ImpulseSummary, LifestyleCreepSignal, WealthSnapshot } from '../lib/wealth';

/** Stop waiting after this long; per-model fetches abort at 22s and fall back automatically. */
const TIMEOUT_MS = 45_000;
/** Tries in all when Gemini is too busy (503), and the pause before each retry. */
const BUSY_ATTEMPTS = 3;
const BUSY_WAIT_MS = [2500, 5000];

/** What Maxie is doing, by how long it's been working: warm and grounded, zero emojis. */
export const thinkingLabel = (secs: number, deep = false) =>
  secs < 2
    ? deep
      ? 'Taking a closer look…'
      : 'Checking your cycle…'
    : secs < 5
      ? deep
        ? 'Spotting patterns in your cycle…'
        : 'Checking the numbers…'
      : secs < 10
        ? deep
          ? 'Weighing the trade-offs…'
          : 'Putting it together…'
        : secs < 20
          ? 'Almost there…'
          : 'Still working — deeper analysis can take a little longer…';

/** Fallback husky mood when the model omits an explicit mood field. */
function inferMood(text: string): MaxieMood {
  if (/over (?:budget|plan|limit)|tight|lewat rencana|ketat|cut back/i.test(text)) return 'steady';
  if (/sort|buffer|uncategorized|check|let'?s look|banding/i.test(text)) return 'curious';
  return 'happy';
}

/** Three small crescents that blink in turn (Maxie ThinkingIndicator). */
export function ThinkingArcs() {
  return (
    <span className={s.thinkArcs} aria-hidden="true">
      {[0, 1, 2].map(i => (
        <svg key={i} className={s.thinkArc} style={{ animationDelay: i * 180 + 'ms' }} width={14} height={8} viewBox="0 0 14 8">
          <path d="M2 2q5 5 10 0" />
        </svg>
      ))}
    </span>
  );
}

type StoredChat = {
  messages: ChatMessage[];
  deep?: boolean;
  summary?: string;
  compactedCount?: number;
  compactedAt?: string;
};

function readSession(key: string): StoredChat {
  try {
    const raw = localStorage.getItem(key) ?? sessionStorage.getItem(key);
    if (!raw) return { messages: [] };
    const parsed = JSON.parse(raw) as StoredChat;
    const msgs = Array.isArray(parsed.messages)
      ? parsed.messages.map(m => {
          if (m.role !== 'model') return m;
          const clean = extractFollowUps(m.text, m.followUps);
          return { ...m, text: clean.reply, followUps: clean.followUps };
        })
      : [];
    const compactedCount = Math.max(0, Math.min(msgs.length, Number(parsed.compactedCount) || 0));
    return {
      messages: msgs,
      deep: !!parsed.deep,
      summary: typeof parsed.summary === 'string' ? parsed.summary : '',
      compactedCount,
      compactedAt: typeof parsed.compactedAt === 'string' ? parsed.compactedAt : undefined,
    };
  } catch {
    return { messages: [] };
  }
}

function writeSession(key: string, data: StoredChat) {
  try {
    // Keep the last 40 messages per cycle and shift compactedCount cleanly when trimming from the front.
    const total = data.messages.length;
    const droppedFromHead = Math.max(0, total - 40);
    const trimmedMsgs = data.messages.slice(-40);
    const compactedCount = Math.max(0, Math.min(trimmedMsgs.length, (data.compactedCount ?? 0) - droppedFromHead));
    const trimmed: StoredChat = {
      ...data,
      messages: trimmedMsgs,
      compactedCount,
    };
    localStorage.setItem(key, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

/** One cheerful, live-computed sentence summarizing your cycle pulse for the empty state. */
function buildOpeningPulse(cycle: Cycle, b: Budget, short: (v: number) => string, isId: boolean): string {
  const left = b.budget - b.spent - b.fixedDue;
  const insight = paceInsight({
    budget: b.budget,
    projTotal: b.projTotal,
    oneOffs: b.proj.oneOffs,
    remainingVar: b.proj.remainingVar,
    daysLeft: cycle.daysLeft,
    dayN: cycle.dayN,
    cycleDays: cycle.cycleDays,
    cats: b.cats,
  });
  const dayTag = isId ? `Hari ke-${cycle.dayN} dari ${cycle.cycleDays}` : `Day ${cycle.dayN} of ${cycle.cycleDays}`;
  if (left < 0) {
    return isId
      ? `${dayTag} — sedang ${short(-left)} di atas rencana, yuk kita atur pelan-pelan.`
      : `${dayTag} — ${short(-left)} above plan, easy to ease back together.`;
  }
  if (insight.oneOffExplains) {
    return isId
      ? `${dayTag} — ritme harianmu tenang; lonjakan hanya dari transaksi besar ${short(b.proj.oneOffs)}.`
      : `${dayTag} — everyday pace is calm; ${short(b.proj.oneOffs)} in one-offs accounts for the bump.`;
  }
  if (insight.tier !== 'calm' && insight.trimPerDay > 0) {
    const drv = insight.topDriver ? (isId ? ` (terutama ${insight.topDriver.name})` : ` (mostly ${insight.topDriver.name})`) : '';
    return isId
      ? `${dayTag} — kurangi ~${short(insight.trimPerDay)}/hari${drv} agar finis tetap pas rencana.`
      : `${dayTag} — trimming ~${short(insight.trimPerDay)}/day${drv} brings you right back on plan.`;
  }
  if (insight.spareBy > 0) {
    return isId
      ? `${dayTag} — proyeksi masih punya ruang lega ${short(insight.spareBy)}, dengan aman ${short(b.safeDay)}/hari.`
      : `${dayTag} — on track for ${short(insight.spareBy)} spare, with a calm ${short(b.safeDay)}/day ahead.`;
  }
  return isId
    ? `${dayTag} — ruang aman masih ${short(b.safeDay)}/hari sampai gajian.`
    : `${dayTag} — looking steady with ${short(b.safeDay)}/day of breathing room to payday.`;
}

type StarterChip = {
  icon: string;
  title: string;
  sub: string;
  prompt: string;
};

/** Up to 4 personal, cycle-aware prompt chips using your actual pace, categories, and top merchant. */
function buildStarters(
  cycle: Cycle,
  b: Budget,
  short: (v: number) => string,
  isId: boolean,
  wealth?: WealthSnapshot,
): StarterChip[] {
  const left = b.budget - b.spent - b.fixedDue;
  const insight = paceInsight({
    budget: b.budget,
    projTotal: b.projTotal,
    oneOffs: b.proj.oneOffs,
    remainingVar: b.proj.remainingVar,
    daysLeft: cycle.daysLeft,
    dayN: cycle.dayN,
    cycleDays: cycle.cycleDays,
    cats: b.cats,
  });
  const wkSplit = weekendSafeSplit(left, cycle.daysLeft + 1, cycle.today.getDay(), b.proj.weekendRatio);
  const bufferCount = b.txs.filter(t => t.cat === 'Buffer' && !t.isIncome && !t.isTransfer).length;

  // Find #1 merchant this cycle for a personal touch.
  const merch = new Map<string, { name: string; total: number }>();
  for (const t of b.txs) {
    if (t.isIncome || t.isTransfer || t.net <= 0) continue;
    const k = merchantKey(t.title) || t.title.toLowerCase();
    const cur = merch.get(k);
    if (cur) cur.total += t.net;
    else merch.set(k, { name: tidyName(t.title), total: t.net });
  }
  const topMerch = [...merch.values()].sort((a, z) => z.total - a.total)[0];

  const out: StarterChip[] = [];

  // 1. Pace / Recovery chip (personal to your actual projection)
  if (left < 0) {
    out.push({
      icon: IC.trend,
      title: isId ? 'Atur ritme kembali' : 'Ease back to plan',
      sub: isId ? `${short(-left)} di atas rencana` : `${short(-left)} above plan`,
      prompt: isId ? 'Kenapa siklus ini lewat rencana dan gimana cara pelan-pelan ngeremnya?' : 'Why am I over plan and how can I gently ease back?',
    });
  } else if (insight.tier !== 'calm' && insight.trimPerDay > 0) {
    const driver = insight.topDriver?.name;
    out.push({
      icon: IC.trend,
      title: driver ? (isId ? `Rem ${driver}?` : `Ease back ${driver}?`) : isId ? 'Cek ritme siklus' : 'Check my pace',
      sub: isId ? `Kurangi ~${short(insight.trimPerDay)}/hari` : `Trim ~${short(insight.trimPerDay)}/day`,
      prompt: driver
        ? isId
          ? `Gimana cara ngerem ${driver} supaya siklus ini finis sesuai rencana?`
          : `How can I gently ease back ${driver} to finish on plan?`
        : isId
          ? 'Gimana cara ngerem pengeluaran pelan-pelan sampai gajian?'
          : 'How can I gently ease back spending until payday?',
    });
  } else {
    out.push({
      icon: IC.sparkle,
      title: isId ? 'Bagaimana ritmeku?' : "How's my pace?",
      sub: insight.spareBy > 0 ? (isId ? `Proyeksi sisa ${short(insight.spareBy)}` : `On track for ${short(insight.spareBy)} spare`) : `${short(b.safeDay)}/day left`,
      prompt: isId ? 'Siklus ini ritmeku gimana, dan apa yang sudah bagus?' : "How's my pace this cycle, and what's going well?",
    });
  }

  // 2. "How can I afford it?" / Runway & Weekend budget chip
  out.push({
    icon: IC.wallet,
    title: isId ? 'Gimana cara membelinya?' : 'How can I afford it?',
    sub: wkSplit
      ? isId
        ? `Akhir pekan ${short(wkSplit.weekendSafe)}/hr`
        : `Weekends ${short(wkSplit.weekendSafe)}/day`
      : isId
        ? `Aman ${short(b.safeDay)}/hari`
        : `Safe at ${short(b.safeDay)}/day`,
    prompt: isId
      ? 'Dengan sisa anggaran, tabungan, dan asetku sekarang, gimana cara beli keinginan tanpa ganggu tabungan atau nambah cicilan?'
      : 'With my remaining budget, savings, and assets right now, how can I afford a treat or bigger purchase without touching savings or adding debt?',
  });

  // 3. Tidy Buffer OR Runway & Freedom check OR Savings goal
  if (bufferCount > 0) {
    out.push({
      icon: IC.tag,
      title: isId ? `Rapikan ${bufferCount} Buffer` : `Tidy ${bufferCount} in Buffer`,
      sub: isId ? 'Bantu pilah otomatis' : 'Suggest categories & rules',
      prompt: isId ? `Bantu rapikan ${bufferCount} transaksi di Buffer dan sarankan kategorinya.` : `Help me sort my ${bufferCount} Buffer ${bufferCount === 1 ? 'transaction' : 'transactions'} and suggest categories.`,
    });
  } else if (wealth) {
    out.push({
      icon: IC.shield,
      title: isId ? 'Cek runway & aset' : 'Check my runway & assets',
      sub:
        wealth.runwayMonths > 0
          ? isId
            ? `${wealth.runwayMonths.toFixed(1)} bln runway, ${wealth.freedomPct.toFixed(0)}% bebas`
            : `${wealth.runwayMonths.toFixed(1)} mo runway, ${wealth.freedomPct.toFixed(0)}% freedom`
          : isId
            ? 'Dana darurat & arus kas'
            : 'Emergency fund & cash flow',
      prompt: isId
        ? 'Kalau aku berhenti kerja hari ini, berapa lama dana daruratku bertahan, dan bagaimana posisi aset vs kewajibanku?'
        : 'If I stopped working today, how long is my survival runway, and how does my asset vs. liability balance look?',
    });
  } else if (b.savingsTarget > 0 && b.saved < b.savingsTarget) {
    out.push({
      icon: IC.piggy,
      title: isId ? 'Target tabungan' : 'Hit my savings goal',
      sub: isId ? `Kurang ${short(b.savingsTarget - b.saved)}` : `${short(b.savingsTarget - b.saved)} to go`,
      prompt: isId ? 'Gimana cara terbaik supaya target tabungan siklus ini tercapai?' : 'What is the easiest way to hit my savings goal this cycle?',
    });
  }

  // 4. Personal top merchant / biggest spend
  out.push({
    icon: IC.bag,
    title: isId ? 'Ke mana perginya?' : 'Where is it going?',
    sub: topMerch ? `${topMerch.name} — ${short(topMerch.total)}` : isId ? 'Merchant terbesar' : 'Top merchants & habits',
    prompt: isId ? 'Merchant dan kebiasaan mana yang paling banyak menyedot pengeluaran siklus ini?' : 'Which merchants and habits are taking the most this cycle?',
  });

  return out.slice(0, 4);
}

/** Structured Deep Think lenses: 1-tap financial-literacy workflows covering health, patterns, and next moves. */
function buildDeepLenses(isId: boolean): Array<{ id: string; icon: string; label: string; prompt: string }> {
  return [
    {
      id: 'diagnosis',
      icon: IC.trend,
      label: isId ? 'Diagnosis siklus' : 'Cycle diagnosis',
      prompt: isId
        ? 'Berikan diagnosis lengkap siklus ini: kondisi kesehatan keuanganku secara menyeluruh, pola perilaku yang paling menggerakkan pengeluaran, dan satu langkah paling berdampak sebelum gajian.'
        : 'Give me a full cycle diagnosis: my high-level financial health, the behavioral patterns really driving my spending this cycle, and the highest-leverage adjustment before payday.',
    },
    {
      id: 'stress-test',
      icon: IC.shield,
      label: isId ? 'Uji rencana beli' : 'Purchase stress-test',
      prompt: isId
        ? 'Bantu uji kesiapan kalau aku mau beli barang besar: berapa ruang amanku yang sebenarnya tanpa ganggu tabungan, runway darurat, atau bikin tagihan kartu kredit terasa berat?'
        : 'Help me stress-test a bigger purchase: walk through how much room I truly have without touching savings, shrinking my emergency runway, or adding credit card pressure.',
    },
    {
      id: 'leak-audit',
      icon: IC.sparkle,
      label: isId ? 'Audit kebocoran kecil' : 'Silent leak audit',
      prompt: isId
        ? 'Audit kebocoran kecil dan kebiasaan berulangku: transaksi kecil yang sering, selisih hari kerja vs akhir pekan, dan langganan — plus berapa hari tambahan runway kalau dirapikan.'
        : 'Audit my silent leaks and recurring habits: frequent small merchants, weekday vs. weekend drift, and recurring charges — plus how many extra days of runway trimming them would buy.',
    },
  ];
}

type Props = {
  cycle: Cycle;
  budget: Budget;
  /** Every synced transaction, so suggested moves can find theirs. */
  allTxs: TxView[];
  /** Individual fixed bills and their verification status this cycle. */
  fixedBills?: FixedBillStatus[];
  /** Unified Rich Dad + Jakarta behavioral snapshot for holistic coaching. */
  wealth?: WealthSnapshot;
  impulse?: ImpulseSummary;
  fortDip?: FortAssetsAlert | null;
  lifestyleCreep?: LifestyleCreepSignal | null;
  pyfStreak?: number;
  /** Asked as soon as the panel opens (e.g. from Summary's greeting or alerts). */
  ask?: string | null;
  /** On mobile, render as a standalone full-screen page (no underlying page DOM). */
  pageMode?: boolean;
  onClose: () => void;
};

/**
 * Chat with Maxie about this cycle. Automatically picks Quick vs Deep reasoning per question, always weaves in your
 * transaction notes, silently auto-compacts older turns into memory at 60% context, and persists Apply/Undo cards.
 */
export function Chat({ cycle, budget, allTxs, fixedBills, wealth, impulse, fortDip, lifestyleCreep, pyfStreak, ask, pageMode, onClose }: Props) {
  const { settings, update, short } = useSettings();
  const { notes } = useData();
  const sessionKey = 'maxie.chat.' + toISO(cycle.start);
  const initial = useMemo(() => readSession(sessionKey), [sessionKey]);
  const [messages, setMessages] = useState<ChatMessage[]>(() => initial.messages);
  const [thinkingDeep, setThinkingDeep] = useState(false);
  const [summary, setSummary] = useState<string>(() => initial.summary ?? '');
  const [compactedCount, setCompactedCount] = useState<number>(() => initial.compactedCount ?? 0);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [attachment, setAttachment] = useState<ChatAttachment | null>(null);
  const [attachNotice, setAttachNotice] = useState<string | null>(null);
  const [draggingFile, setDraggingFile] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [memoryDraft, setMemoryDraft] = useState('');
  const [problem, setProblem] = useState<{ kind: 'no_key' | 'api' | 'blocked' | 'quota' | 'busy' | 'network' | 'slow'; detail?: string } | null>(null);
  /** Set while Maxie is asking again after Gemini said it was too busy. */
  const [retrying, setRetrying] = useState<{ attempt: number; of: number } | null>(null);
  /** The reply whose follow-up card is unfolded to show every idea. */
  const [moreChips, setMoreChips] = useState<number | null>(null);
  /** Seconds waited for the current answer, shown while thinking. */
  const [waited, setWaited] = useState(0);
  /** Which message index was just copied to the clipboard. */
  const [copied, setCopied] = useState<number | null>(null);
  const [savedToJournal, setSavedToJournal] = useState<number | null>(null);
  const [listening, setListening] = useState(false);
  const recRef = useRef<{ stop: () => void } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  /** The question being answered; an answer for an older one (after Stop, timeout, or New chat) is dropped. */
  const asking = useRef(0);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const isId = settings.maxieLanguage === 'id';
  const insightLevel = 'companion' as const;
  const memories = settings.maxieMemories ?? [];
  const starters = useMemo(() => buildStarters(cycle, budget, short, isId, wealth), [cycle, budget, short, isId, wealth]);
  const deepLenses = useMemo(() => buildDeepLenses(isId), [isId]);
  const openingPulse = useMemo(() => buildOpeningPulse(cycle, budget, short, isId), [cycle, budget, short, isId]);
  const left = budget.budget - budget.spent - budget.fixedDue;

  const speechCtor =
    typeof window !== 'undefined'
      ? ((window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown }).SpeechRecognition ??
        (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition)
      : undefined;

  const toggleVoice = () => {
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }
    if (!speechCtor) return;
    try {
      const rec = new speechCtor() as {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
      rec.lang = isId ? 'id-ID' : 'en-US';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = e => {
        const spoken = e.results?.[0]?.[0]?.transcript?.trim();
        if (spoken) setText(prev => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken));
      };
      rec.onerror = () => setListening(false);
      rec.onend = () => setListening(false);
      recRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
    }
  };

  useEffect(() => () => recRef.current?.stop(), []);

  const saveReplyToJournal = async (i: number, replyText: string) => {
    const q = [...messages.slice(0, i)].reverse().find(x => x.role === 'user')?.text ?? '';
    const now = new Date().toISOString();
    const title = q ? q.replace(/\?+$/, '').slice(0, 68) : 'Reflection with Maxie';
    try {
      await saveJournalEntry({
        id: newJournalId('je'),
        account: 'all',
        title,
        subtitle: `Saved from Ask Maxie on Day ${cycle.dayN} of ${cycle.cycleDays}`,
        body: replyText,
        coverPath: null,
        tags: ['Maxie', 'Cycle reflection'],
        status: 'draft',
        createdAt: now,
        updatedAt: now,
      });
      setSavedToJournal(i);
      setTimeout(() => setSavedToJournal(c => (c === i ? null : c)), 2600);
    } catch {
      // Ignore if offline/unconfigured
    }
  };

  const addMemory = (rawText: string, tag?: string) => {
    const clean = rawText.trim().slice(0, 140);
    if (!clean) return null;
    const existing = settings.maxieMemories ?? [];
    if (existing.some(m => m.text.toLowerCase() === clean.toLowerCase())) return null;
    const entry = {
      id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      text: clean,
      ...(tag ? { tag } : {}),
      createdAt: new Date().toISOString(),
    };
    update({ maxieMemories: [...existing, entry].slice(-20) });
    return entry;
  };

  const removeMemory = (id: string) => {
    const next = (settings.maxieMemories ?? []).filter(m => m.id !== id);
    update({ maxieMemories: next });
  };

  const attachImageFile = (file: File | null | undefined) => {
    if (!file) return;
    setAttachNotice(null);
    const allowed = new Set(['image/jpeg', 'image/png', 'image/webp']);
    if (!allowed.has(file.type)) {
      setAttachNotice(isId ? 'Gunakan gambar JPG, PNG, atau WebP ya.' : 'Please pick a JPG, PNG, or WebP image.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setAttachNotice(isId ? 'Ukuran gambar maksimal 5 MB.' : 'Image must be 5 MB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      setAttachment({
        name: file.name || 'receipt.jpg',
        mimeType: file.type,
        dataUrl,
      });
      input.current?.focus();
    };
    reader.readAsDataURL(file);
  };

  const onFilePick = (e: ChangeEvent<HTMLInputElement>) => {
    attachImageFile(e.target.files?.[0]);
    e.target.value = '';
  };

  const onPasteImage = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const f = items[i].getAsFile();
        if (f) {
          e.preventDefault();
          attachImageFile(f);
          return;
        }
      }
    }
  };

  const onDragOver = (e: DragEvent) => {
    if (e.dataTransfer?.types?.includes('Files')) {
      e.preventDefault();
      setDraggingFile(true);
    }
  };

  const onDragLeave = (e: DragEvent) => {
    if (e.currentTarget === e.target) setDraggingFile(false);
  };

  const onDropFile = (e: DragEvent) => {
    e.preventDefault();
    setDraggingFile(false);
    const f = e.dataTransfer?.files?.[0];
    if (f) attachImageFile(f);
  };

  useEffect(() => {
    // Strip heavy base64 receipt thumbnails before persisting chat history to sessionStorage
    const compactMsgs = messages.map(m => (m.attachment ? { ...m, attachment: undefined } : m));
    writeSession(sessionKey, { messages: compactMsgs, summary, compactedCount });
  }, [sessionKey, messages, summary, compactedCount]);

  const compactNow = async (
    msgs: ChatMessage[],
    curCompacted: number,
    curSummary: string,
  ): Promise<{ summary: string; compactedCount: number }> => {
    const activeCount = msgs.length - curCompacted;
    if (activeCount < COMPACT_MIN_ACTIVE) return { summary: curSummary, compactedCount: curCompacted };
    const nextCompacted = msgs.length - COMPACT_KEEP_RECENT;
    const toFold = msgs.slice(curCompacted, nextCompacted);
    if (!toFold.length) return { summary: curSummary, compactedCount: curCompacted };

    let nextSummary = '';
    try {
      const res = await Promise.race([
        compactChat(toFold, curSummary, isId ? 'Indonesian' : 'English'),
        new Promise<'slow'>(r => setTimeout(() => r('slow'), 12_000)),
      ]);
      if (res !== 'slow' && !('error' in res) && res.summary?.trim()) {
        nextSummary = res.summary.trim();
      }
    } catch {
      // Fallback handled silently below so auto-compaction never disrupts the conversation.
    }
    if (!nextSummary) {
      nextSummary = buildLocalCompactedSummary(curSummary, toFold);
    }
    setSummary(nextSummary);
    setCompactedCount(nextCompacted);
    return { summary: nextSummary, compactedCount: nextCompacted };
  };

  const request = async (convo: ChatMessage[]) => {
    setProblem(null);
    setBusy(true);
    setStreamingText('');
    setWaited(0);
    const id = ++asking.current;
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const userQs = convo.filter(x => x.role === 'user').map(x => x.text);
      const lastUserMsg = [...convo].reverse().find(x => x.role === 'user');
      const lastUserQ = lastUserMsg?.text ?? '';
      const hasImage = Boolean(lastUserMsg?.attachment);
      // Per-category questions ("5 more cafe visits", "an 80k coffee today") are worked out in code first;
      // only when it isn't one does the question go to the What-If parser.
      const catMath = hasImage ? null : categoryMath(lastUserQ, budget, cycle, settings.currency, userQs.slice(0, -1));
      const parsedScenario = hasImage || catMath ? null : parseWhatIfPrompt(lastUserQ, budget, settings, wealth);
      const useDeep = hasImage || shouldUseDeepMode(lastUserQ, Boolean(parsedScenario), insightLevel);
      setThinkingDeep(useDeep);
      const whatIfSim = parsedScenario ? simulateWhatIf(parsedScenario, { cycle, budget, settings, wealth }) : null;
      const freshCtx = chatContext({
        cycle,
        budget,
        allTxs,
        settings,
        notes,
        withNotes: true,
        fixedBills,
        wealth,
        impulse,
        fortDip,
        lifestyleCreep,
        pyfStreak,
        whatIf: whatIfSim,
        categoryMath: catMath,
        insightLevel,
        now: new Date(),
      });
      let usedCompacted = compactedCount;
      let usedSummary = summary;
      const activeBeforeSend = convo.slice(usedCompacted);
      const preUsage = estimateChatContextUsage({
        context: freshCtx,
        summary: usedSummary,
        activeMessages: activeBeforeSend,
      });
      if (preUsage.pct >= AUTO_COMPACT_THRESHOLD_PCT && preUsage.canCompact) {
        const compacted = await compactNow(convo, usedCompacted, usedSummary);
        if (id !== asking.current) return;
        usedCompacted = compacted.compactedCount;
        usedSummary = compacted.summary;
      }

      const payloadMessages = convo.slice(usedCompacted);
      // Gemini is sometimes briefly overloaded (503 "high demand"): ask again by itself a couple of times, with a
      // warm note in the chat, before showing a problem.
      let a: Awaited<ReturnType<typeof askGeminiStream>> | 'slow' = 'slow';
      for (let attempt = 1; attempt <= BUSY_ATTEMPTS; attempt++) {
        a = await Promise.race([
          askGeminiStream(payloadMessages, freshCtx, {
            deep: useDeep,
            insightLevel,
            summary: usedSummary,
            signal: ac.signal,
            onDelta: partial => {
              if (id === asking.current) {
                setRetrying(null);
                setStreamingText(partial);
              }
            },
          }),
          new Promise<'slow'>(r => setTimeout(() => r('slow'), TIMEOUT_MS)),
        ]);
        if (id !== asking.current) return;
        if (a === 'slow' || !('error' in a) || !isBusyAnswer(a) || attempt === BUSY_ATTEMPTS) break;
        setStreamingText('');
        setRetrying({ attempt: attempt + 1, of: BUSY_ATTEMPTS });
        await new Promise(r => setTimeout(r, BUSY_WAIT_MS[attempt - 1] ?? 4000));
        if (id !== asking.current) return;
      }
      setRetrying(null);
      if (a === 'slow') {
        ac.abort();
        setProblem({ kind: 'slow' });
      } else if ('error' in a) {
        setProblem({ kind: isBusyAnswer(a) ? 'busy' : a.error, detail: a.detail });
      } else {
        const clean = extractFollowUps(a.reply, a.followUps);
        const resolvedScenario = hasImage || catMath ? undefined : parsedScenario ?? normalizeWhatIfSpec(a.scenario, budget, settings) ?? undefined;
        const chip = whatIfChip({
          question: catMath ? catMath.rows[0].name : lastUserQ,
          budget,
          currency: settings.currency,
          isId,
          shown: resolvedScenario,
        });

        // Auto-save any durable cross-cycle companion memories proposed via Gemini Function Calling
        const savedMemories: Array<{ id: string; text: string; tag?: string }> = [];
        if (a.memories?.length) {
          const existing = settings.maxieMemories ?? [];
          const added: Array<{ id: string; text: string; tag?: string; createdAt: string }> = [];
          for (const mem of a.memories) {
            const txt = mem.text.trim().slice(0, 140);
            if (!txt) continue;
            if (
              existing.some(e => e.text.toLowerCase() === txt.toLowerCase()) ||
              added.some(e => e.text.toLowerCase() === txt.toLowerCase())
            ) {
              continue;
            }
            const item = {
              id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              text: txt,
              ...(mem.tag ? { tag: mem.tag } : {}),
              createdAt: new Date().toISOString(),
            };
            added.push(item);
            savedMemories.push({ id: item.id, text: item.text, tag: item.tag });
          }
          if (added.length) {
            update({ maxieMemories: [...existing, ...added].slice(-20) });
          }
        }

        const replyMsg: ChatMessage = {
          role: 'model',
          text: clean.reply,
          actions: a.actions,
          ...(savedMemories.length ? { savedMemories } : {}),
          scenario: resolvedScenario,
          ...(catMath ? { categoryMath: catMath } : {}),
          followUps: withWhatIfChip(clean.followUps, chip),
          mood: a.mood,
          model: a.model,
        };
        const nextMsgs = [...convo, replyMsg];
        setMessages(nextMsgs);
        setStreamingText('');

        const activeAfterReply = nextMsgs.slice(usedCompacted);
        const totalTokensAfterReply =
          a.promptTokens != null && a.promptTokens > 0 ? a.promptTokens + estimateTokens(clean.reply) + 12 : undefined;
        const postUsage = estimateChatContextUsage({
          context: freshCtx,
          summary: usedSummary,
          activeMessages: activeAfterReply,
          reportedPromptTokens: totalTokensAfterReply,
        });
        if (postUsage.pct >= AUTO_COMPACT_THRESHOLD_PCT && postUsage.canCompact) {
          void compactNow(nextMsgs, usedCompacted, usedSummary);
        }
      }
    } catch (e) {
      if (id === asking.current) setProblem({ kind: 'network', detail: e instanceof Error ? e.message : String(e) });
    } finally {
      if (id === asking.current) {
        setBusy(false);
        setStreamingText('');
        setRetrying(null);
      }
    }
  };

  const send = async (q: string) => {
    const question = q.trim();
    const pendingAtt = attachment;
    if ((!question && !pendingAtt) || busy) return;
    const finalQuestion =
      question ||
      (isId
        ? 'Baca struk atau tangkapan layar ini dan cek dampaknya ke ruang aman hari ini.'
        : 'Read this receipt or screenshot and see how it fits my room today.');
    const next: ChatMessage[] = [
      ...messages,
      { role: 'user', text: finalQuestion, ...(pendingAtt ? { attachment: pendingAtt } : {}) },
    ];
    setMessages(next);
    setText('');
    setAttachment(null);
    setAttachNotice(null);
    if (input.current) input.current.style.height = 'auto';
    await request(next);
  };

  const retry = () => {
    if (!messages.length || busy) return;
    void request(messages);
  };

  const stop = () => {
    asking.current++;
    abortRef.current?.abort();
    setBusy(false);
    setStreamingText('');
    setRetrying(null);
  };

  const copyReply = (i: number, replyText: string) => {
    navigator.clipboard?.writeText(replyText).then(() => {
      setCopied(i);
      setTimeout(() => setCopied(c => (c === i ? null : c)), 1800);
    });
  };

  /** Thumbs up or down on answer `i`: kept on the message, and saved so later questions carry it (chatContext). */
  const rate = (i: number, rating: 'up' | 'down') => {
    const m = messages[i];
    const q = [...messages.slice(0, i)].reverse().find(x => x.role === 'user')?.text ?? '';
    const same = m.rating === rating;
    setMessages(messages.map((x, j) => (j === i ? { ...x, rating: same ? undefined : rating } : x)));
    const a = m.text.slice(0, 400);
    const rest = (settings.chatFeedback ?? []).filter(f => !(f.q === q && f.a === a));
    update({ chatFeedback: same ? rest : [...rest, { q: q.slice(0, 200), a, good: rating === 'up', at: new Date().toISOString() }].slice(-30) });
  };

  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => setWaited(w => w + 1), 1000);
    return () => clearInterval(t);
  }, [busy]);

  // Auto-grow the textarea cleanly as the user types multi-line prompts.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 168) + 'px';
  }, [text]);

  useEffect(() => {
    if (ask) void send(ask);
    else input.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // Once, on opening.
  }, []);

  const vp = useVisualViewport(true);

  useEffect(() => {
    const scrollY = window.scrollY;
    const prevOverflow = document.body.style.overflow;
    const prevOverscroll = document.documentElement.style.overscrollBehavior;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overscrollBehavior = 'none';
    return () => {
      document.body.style.overflow = prevOverflow;
      document.documentElement.style.overscrollBehavior = prevOverscroll;
      if (window.scrollY !== scrollY) window.scrollTo(0, scrollY);
    };
  }, []);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' });
  }, [messages, busy, streamingText, problem, vp.keyboardOpen]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const lastModelIdx = [...messages].map((m, i) => (m.role === 'model' ? i : -1)).filter(i => i >= 0).pop() ?? -1;

  return (
    <div
      className={pageMode ? s.chatPage : s.chatOverlay}
      data-kb={vp.keyboardOpen ? '1' : undefined}
      onMouseDown={!pageMode ? e => e.target === e.currentTarget && onClose() : undefined}
    >
      <section
        className={`${s.chatPanel} fade-in`}
        data-dragging={draggingFile || undefined}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDropFile}
        style={
          pageMode && vp.height != null
            ? { height: vp.height, marginTop: vp.top }
            : vp.keyboardOpen
              ? { paddingTop: vp.top, paddingBottom: vp.kbHeight }
              : undefined
        }
        role={pageMode ? 'main' : 'dialog'}
        aria-modal={pageMode ? undefined : true}
        aria-label="Ask Maxie"
      >
        <header className={s.chatHead}>
          <span className={s.chatMark} style={{ overflow: 'hidden', padding: 0 }}>
            <Logo size={30} mood={busy ? 'curious' : 'happy'} interactive />
          </span>
          <span className={s.chatHeadInfo}>
            <strong className={s.chatHeadTitle}>Maxie</strong>
            <span className={s.chatHeadSub}>
              <strong style={{ color: left < 0 ? C.redInk : C.text, fontWeight: 600 }}>
                {short(Math.abs(left))} {left < 0 ? 'over' : 'left'}
              </strong>
              {`, ${cycle.daysLeft + 1}d left`}
            </span>
          </span>
          <div className={s.chatHeadActions}>
            <button
              type="button"
              className={s.chatHeadBtn}
              data-on={memoryOpen || memories.length > 0 || undefined}
              aria-expanded={memoryOpen}
              aria-label={isId ? 'Tujuan yang diingat Maxie' : 'Remembered goals'}
              title={isId ? 'Tujuan yang diingat lintas siklus' : 'Remembered goals'}
              onClick={() => setMemoryOpen(v => !v)}
            >
              <Icon d={IC.bookmark} size={16} />
              {memories.length > 0 && <span className={s.chatHeadBadge}>{memories.length}</span>}
            </button>
            {messages.length > 0 && (
              <button
                type="button"
                className={s.chatHeadBtn}
                aria-label={isId ? 'Mulai obrolan baru' : 'Start a fresh chat'}
                title={isId ? 'Mulai obrolan baru' : 'Start a fresh chat'}
                onClick={() => {
                  asking.current++;
                  abortRef.current?.abort();
                  setMessages([]);
                  setSummary('');
                  setCompactedCount(0);
                  setProblem(null);
                  setBusy(false);
                  setStreamingText('');
                  setAttachment(null);
                  writeSession(sessionKey, { messages: [], summary: '', compactedCount: 0 });
                }}
              >
                <Icon d={IC.edit} size={16} />
              </button>
            )}
            <button
              type="button"
              className={s.chatHeadBtn}
              onClick={onClose}
              aria-label={isId ? 'Tutup' : 'Close'}
              title={isId ? 'Tutup' : 'Close'}
            >
              <Icon d={IC.close} size={17} />
            </button>
          </div>
        </header>

        {memoryOpen && (
          <div className={s.chatMemTray} aria-label={isId ? 'Tujuan lintas siklus' : 'Remembered goals across cycles'}>
            <div className={s.chatMemHead}>
              <span>
                {isId
                  ? 'Maxie mengingat tujuan ini di setiap siklus gajian.'
                  : 'Maxie keeps these goals in mind across every pay cycle.'}
              </span>
            </div>
            {memories.length > 0 && (
              <div className={s.chatMemList}>
                {memories.map(mem => (
                  <span key={mem.id} className={s.chatMemChip}>
                    {mem.tag && <span className={s.chatMemTag}>{mem.tag}</span>}
                    <span>{mem.text}</span>
                    <button
                      type="button"
                      className={s.chatMemDel}
                      aria-label={`Remove memory ${mem.text}`}
                      onClick={() => removeMemory(mem.id)}
                    >
                      <Icon d={IC.close} size={11} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <form
              className={s.chatMemForm}
              onSubmit={e => {
                e.preventDefault();
                if (!memoryDraft.trim()) return;
                addMemory(memoryDraft, isId ? 'Tujuan' : 'Goal');
                setMemoryDraft('');
              }}
            >
              <input
                type="text"
                className={s.chatMemInput}
                value={memoryDraft}
                maxLength={140}
                onChange={e => setMemoryDraft(e.target.value)}
                aria-label={isId ? 'Tambah tujuan untuk diingat Maxie' : 'Add a goal for Maxie to remember'}
                placeholder={isId ? 'Contoh: Nabung liburan ke Jepang Oktober' : 'e.g. Saving for an autumn Japan trip'}
              />
              <button type="submit" className={s.chatMemAddBtn} disabled={!memoryDraft.trim()}>
                {isId ? 'Simpan' : 'Remember'}
              </button>
            </form>
          </div>
        )}

        <div ref={list} className={s.chatList} aria-live="polite">
          {messages.length === 0 && !busy && (() => {
            const who = settings.name.trim();
            const hr = new Date().getHours();
            const hi = isId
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
            const headline = `${hi}${who ? `, ${who}` : ''}.`;
            return (
              <div className={s.chatEmptyStage}>
                <div className={s.chatEmptyGlow} aria-hidden="true" />
                <div className={s.chatEmptyHero}>
                  <span className={s.chatEmptyHalo}>
                    <Logo size={46} mood="happy" interactive cheer={isId ? 'Yuk ngobrol!' : 'Ready when you are!'} />
                  </span>
                  <h2 className={s.chatEmptyTitle}>{headline}</h2>
                  <p className={s.chatEmptySub}>{openingPulse}</p>
                </div>
                <div className={s.chatStarterGrid}>
                  {starters.map(st => (
                    <button key={st.title} type="button" className={s.chatStarterCard} onClick={() => send(st.prompt)}>
                      <span className={s.chatStarterTop}>
                        <Icon d={st.icon} size={14} color={C.clayInk} />
                        <strong>{st.title}</strong>
                      </span>
                      <span className={s.chatStarterSub}>{st.sub}</span>
                    </button>
                  ))}
                </div>
                <div className={s.chatLensSection} aria-label={isId ? 'Analisis mendalam' : 'Deep think lenses'}>
                  <span className={s.chatLensTitle}>{isId ? 'Analisis mendalam' : 'Deep think lenses'}</span>
                  <div className={s.chatLensRow}>
                    {deepLenses.map(lens => (
                      <button key={lens.id} type="button" className={s.chatLensBtn} onClick={() => send(lens.prompt)}>
                        <Icon d={lens.icon} size={13} color={C.clayInk} />
                        <span>{lens.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            );
          })()}

          {messages.map((m, i) => {
            if (m.role === 'user')
              return (
                <div key={i} className={s.chatMine}>
                  {m.attachment && (
                    <div className={s.chatMineImgWrap}>
                      <img src={m.attachment.dataUrl} alt={m.attachment.name} className={s.chatMineImg} />
                    </div>
                  )}
                  <span>{m.text}</span>
                </div>
              );
            const clean = extractFollowUps(m.text, m.followUps);
            const mood = m.appliedScenario || m.rating === 'up' ? 'happy' : m.mood ?? inferMood(clean.reply);
            const prevUserQ = [...messages.slice(0, i)].reverse().find(x => x.role === 'user')?.text ?? '';
            const earlierQs = messages.slice(0, i).filter(x => x.role === 'user').map(x => x.text);
            const mathCard = m.scenario || m.appliedScenario ? null : m.categoryMath ?? (prevUserQ ? categoryMath(prevUserQ, budget, cycle, settings.currency, earlierQs.slice(0, -1)) : null);
            const scenarioSpec = m.appliedScenario?.spec ?? m.scenario ?? (prevUserQ && !mathCard ? parseWhatIfPrompt(prevUserQ, budget, settings, wealth) : null);
            const upNote = isId
              ? ['Senang bisa bantu — semangat!', 'Yeay, bikin makin tenang kan.', 'Siap, kita jaga ritmenya bareng!'][i % 3]
              : ['Tail wag! Always in your corner.', 'Glad that clicked — looking steady!', 'Yay! Happy to help map that out.'][i % 3];
            const updateAppliedScenario = (nextApplied?: AppliedScenarioState) =>
              setMessages(prev => prev.map((msg, idx) => (idx === i ? { ...msg, appliedScenario: nextApplied } : msg)));
            return (
              <div key={i} className={s.chatTheirsRow}>
                <span className={(m.appliedScenario || m.rating === 'up') && !settings.quietMode ? s.chatHappyPop : undefined}>
                  <Logo size={26} mood={mood} interactive cheer={m.appliedScenario ? (isId ? 'Mantap!' : 'Pockets tucked!') : 'Happy to help!'} />
                </span>
                <div className={s.chatTheirsCol}>
                    <div className={s.chatTheirs}>
                      <Rich text={clean.reply} />
                      {scenarioSpec ? (
                        <WhatIfCard
                          initialSpec={scenarioSpec}
                          cycle={cycle}
                          budget={budget}
                          wealth={wealth}
                          applied={m.appliedScenario}
                          onAppliedChange={updateAppliedScenario}
                        />
                      ) : mathCard ? (
                        <CategoryMathCard math={mathCard} short={short} isId={isId} />
                      ) : (
                        <ReplyWidget question={prevUserQ} cycle={cycle} budget={budget} wealth={wealth} short={short} isId={isId} />
                      )}
                      {m.savedMemories && m.savedMemories.length > 0 && (
                        <div className={s.chatSavedMemBar}>
                          {m.savedMemories.map(sm => {
                            const stillSaved = memories.some(x => x.id === sm.id);
                            return (
                              <div key={sm.id} className={s.chatSavedMemItem}>
                                <Icon d={IC.bookmark} size={12} color={C.clayInk} />
                                <span>
                                  {stillSaved
                                    ? isId
                                      ? `Diingat: ${sm.text}`
                                      : `Remembered: ${sm.text}`
                                    : isId
                                      ? `Dihapus: ${sm.text}`
                                      : `Removed: ${sm.text}`}
                                </span>
                                {stillSaved && (
                                  <button type="button" className={s.chatSavedMemUndo} onClick={() => removeMemory(sm.id)}>
                                    {isId ? 'Batal' : 'Undo'}
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {m.actions && m.actions.length > 0 && (
                        <ActionGroup
                          actions={m.actions}
                          applied={m.appliedActions}
                          onAppliedChange={nextApplied =>
                            setMessages(prev => prev.map((msg, idx) => (idx === i ? { ...msg, appliedActions: nextApplied } : msg)))
                          }
                          allTxs={allTxs}
                        />
                      )}
                      <span className={s.chatRate}>
                      {(['up', 'down'] as const).map(r => (
                        <button
                          key={r}
                          type="button"
                          className={s.chatRateBtn}
                          aria-pressed={m.rating === r}
                          aria-label={r === 'up' ? 'Good answer' : 'Not helpful'}
                          title={r === 'up' ? 'Good answer' : 'Not helpful'}
                          onClick={() => rate(i, r)}
                        >
                          <Icon d={r === 'up' ? IC.thumbUp : IC.thumbDown} size={14} />
                        </button>
                      ))}
                      <button
                        type="button"
                        className={s.chatRateBtn}
                        aria-label={copied === i ? 'Copied' : 'Copy answer'}
                        title={copied === i ? 'Copied' : 'Copy answer'}
                        onClick={() => copyReply(i, clean.reply)}
                      >
                        <Icon d={copied === i ? IC.check : IC.copy} size={14} />
                      </button>
                      <button
                        type="button"
                        className={s.chatRateBtn}
                        aria-label="Save to Journal"
                        title="Save this reflection as a Journal draft"
                        onClick={() => void saveReplyToJournal(i, clean.reply)}
                      >
                        <Icon d={savedToJournal === i ? IC.check : IC.book} size={14} />
                      </button>
                      {savedToJournal === i ? (
                        <span className={s.chatRateNote}>Saved to Journal draft.</span>
                      ) : m.rating ? (
                        <span className={s.chatRateNote}>{m.rating === 'up' ? upNote : "Got it — I'll tune that next time."}</span>
                      ) : m.model ? (
                        <span className={s.chatModelTag}>{modelLabel(m.model)}</span>
                      ) : null}
                    </span>
                    </div>
                    {i === lastModelIdx && !busy && clean.followUps.length > 0 && (() => {
                      // Soft pills: the first step shows, the rest unfold on "+2 more".
                      const open = moreChips === i || clean.followUps.length === 1;
                      const shown = open ? clean.followUps : clean.followUps.slice(0, 1);
                      let ownN = 0;
                      const steps = clean.followUps.map(q => {
                        const isWhatIf = /^(what if|kalau|seandainya|andaikan)\b/i.test(q);
                        const kind = isWhatIf ? 'whatIf' : ownN++ === 0 ? 'deeper' : 'act';
                        return { q, kind } as const;
                      });
                      const icon = { deeper: IC.search, act: IC.sparkle, whatIf: IC.trend } as const;
                      return (
                        <div className={s.chatFollowUps} aria-label="Suggested follow-ups">
                          <span className={s.chatFollowLabel}>{isId ? 'Mau ngulik lagi?' : 'Want to sniff around a bit more?'}</span>
                          <div className={s.chatFollowRow}>
                            {steps.filter(x => shown.includes(x.q)).map(({ q, kind }) => (
                              <button
                                key={q}
                                type="button"
                                className={s.chatFollowUp}
                                onClick={() => send(q)}
                                title={kind === 'whatIf' ? 'Opens an interactive chart' : undefined}
                              >
                                <Icon d={icon[kind]} size={12} />
                                <span>{q}</span>
                              </button>
                            ))}
                            {!open && (
                              <button type="button" className={s.chatFollowMore} onClick={() => setMoreChips(i)} aria-expanded={false}>
                                {isId ? `+${clean.followUps.length - 1} lagi` : `+${clean.followUps.length - 1} more`}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                </div>
              </div>
            );
          })}

          {busy && (
            <div className={s.chatTheirsRow} role="status" aria-live="polite">
              <Logo size={26} mood={streamingText ? 'happy' : 'curious'} />
              {streamingText ? (
                <div className={s.chatTheirsCol}>
                  <div className={s.chatTheirs}>
                    <Rich text={streamingText} />
                    <span className={s.chatStreamCaret} aria-hidden="true" />
                  </div>
                </div>
              ) : (
                <span className={s.thinking}>
                  <span className={s.thinkLabel}>
                    {retrying
                      ? isId
                        ? `Lagi ramai nih, aku coba lagi ya (${retrying.attempt} dari ${retrying.of})…`
                        : `Lots of folks chatting right now, trying again (${retrying.attempt} of ${retrying.of})…`
                      : thinkingLabel(waited, thinkingDeep)}
                  </span>
                  <ThinkingArcs />
                </span>
              )}
            </div>
          )}
          {problem && <Problem p={problem} onRetry={retry} />}
        </div>

        <form
          className={s.chatForm}
          onSubmit={e => {
            e.preventDefault();
            if (busy) stop();
            else void send(text);
          }}
        >
          {attachNotice && (
            <div className={s.chatAttachNotice} role="status">
              <span>{attachNotice}</span>
              <button type="button" className={s.chatMemDel} aria-label="Dismiss notice" onClick={() => setAttachNotice(null)}>
                <Icon d={IC.close} size={11} />
              </button>
            </div>
          )}
          {attachment && (
            <div className={s.chatAttachPreview}>
              <img src={attachment.dataUrl} alt={attachment.name} className={s.chatAttachThumb} />
              <div className={s.chatAttachMeta}>
                <strong>{attachment.name}</strong>
                <span>{isId ? 'Siap dibaca Maxie' : 'Ready for Maxie to read'}</span>
              </div>
              <button
                type="button"
                className={s.chatAttachRemove}
                aria-label="Remove attachment"
                onClick={() => setAttachment(null)}
              >
                <Icon d={IC.close} size={13} />
              </button>
            </div>
          )}
          <input
            ref={fileInput}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={onFilePick}
            style={{ display: 'none' }}
            aria-hidden="true"
            tabIndex={-1}
          />
          <div className={s.chatComposer}>
            {!busy && (
              <button
                type="button"
                className={s.chatMicBtn}
                data-on={attachment ? '1' : undefined}
                onClick={() => fileInput.current?.click()}
                aria-label={isId ? 'Lampirkan struk atau screenshot' : 'Attach receipt or screenshot'}
                title={isId ? 'Scan struk atau bukti transfer' : 'Scan a receipt or screenshot'}
              >
                <Icon d={IC.image} size={17} />
              </button>
            )}
            <textarea
              ref={input}
              className={s.chatInput}
              rows={1}
              value={text}
              maxLength={1000}
              placeholder={
                listening
                  ? isId
                    ? 'Mendengarkan…'
                    : 'Listening…'
                  : attachment
                    ? isId
                      ? 'Tambah catatan (opsional)…'
                      : 'Add a note about this receipt (optional)…'
                    : isId
                      ? 'Tanya Maxie atau tempel struk…'
                      : 'Ask Maxie or paste a receipt…'
              }
              aria-label="Your question"
              onChange={e => setText(e.target.value)}
              onPaste={onPasteImage}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void send(text);
                }
              }}
            />
            {speechCtor && !busy && (
              <button
                type="button"
                className={s.chatMicBtn}
                data-on={listening || undefined}
                onClick={toggleVoice}
                aria-label={listening ? 'Stop voice input' : 'Voice input'}
                title={listening ? 'Stop listening' : 'Speak your question'}
              >
                <Icon d={IC.mic} size={17} />
              </button>
            )}
            {busy ? (
              <button type="button" className={s.chatStop} onClick={stop} aria-label="Stop waiting" title="Stop waiting">
                <span className={s.chatStopSquare} aria-hidden="true" />
              </button>
            ) : (
              <button type="submit" className={s.chatSend} disabled={!text.trim() && !attachment} aria-label="Send">
                <Icon d={IC.arrowUp} size={18} strokeWidth={2.25} />
              </button>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}

/** Inline editorial mini-widget attached automatically to relevant Maxie answers (merchants, affordability, savings, cards). */
/** The exact per-category numbers behind a "how much per visit / left after this" answer. */
function CategoryMathCard({ math, short, isId }: { math: CategoryMath; short: (v: number) => string; isId: boolean }) {
  const one = math.rows.length === 1;
  const eyebrow =
    math.kind === 'occasions'
      ? isId
        ? `${math.occasions} kali lagi sampai gajian`
        : `${math.occasions} more ${math.occasions === 1 ? 'time' : 'times'} before payday`
      : math.kind === 'purchase'
        ? isId
          ? `Setelah ${short(math.purchase ?? 0)} hari ini`
          : `After ${short(math.purchase ?? 0)} today`
        : isId
          ? `Ruang per hari, ${math.days} hari lagi`
          : `Room per day, ${math.days} days to payday`;
  return (
    <div className={s.chatWidget}>
      <span className={s.chatWidgetEyebrow}>{eyebrow}</span>
      {math.rows.map(r => {
        const after = r.afterPurchase;
        const over = after != null && after < 0;
        return (
          <div key={r.name} className={s.chatWidgetRow}>
            {!one && (
              <div className={s.chatWidgetTop}>
                <strong>{r.name}</strong>
                <span className={s.caption}>
                  {short(r.spent)} {isId ? 'dari' : 'of'} {short(r.limit)}
                </span>
              </div>
            )}
            <div className={s.chatWidgetStats}>
              {one && (
                <span>
                  <span className={s.caption}>{isId ? `Sisa ${r.name}` : `${r.name} left`}</span>
                  <strong>{short(r.left)}</strong>
                </span>
              )}
              {after != null && (
                <span>
                  <span className={s.caption}>{isId ? 'Setelah itu' : 'After that'}</span>
                  <strong style={{ color: over ? C.redInk : undefined }}>{over ? `-${short(-after)}` : short(after)}</strong>
                </span>
              )}
              {r.perOccasion != null ? (
                <span>
                  <span className={s.caption}>{isId ? 'Per kali' : 'Each time'}</span>
                  <strong style={{ color: C.good }}>{short(r.perOccasion)}</strong>
                </span>
              ) : (
                <span>
                  <span className={s.caption}>{isId ? 'Per hari' : 'Per day'}</span>
                  <strong style={{ color: C.good }}>{short(r.perDayAfter ?? r.perDay)}</strong>
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ReplyWidget({
  question,
  cycle,
  budget: b,
  wealth,
  short,
  isId,
}: {
  question: string;
  cycle: Cycle;
  budget: Budget;
  wealth?: WealthSnapshot;
  short: (v: number) => string;
  isId: boolean;
}) {
  if (!question) return null;

  if (wealth && /runway|darurat|emergency|freedom|rat race|aset|asset|liabilit|kewajiban|net worth|pasif|passive|rich dad|bebas|survive|bertahan/i.test(question)) {
    return (
      <div className={s.chatWidget}>
        <span className={s.chatWidgetEyebrow}>{isId ? 'Runway & Kebebasan Aset' : 'Survival Runway & Asset Freedom'}</span>
        <div className={`${s.chatWidgetTop} ${s.chatWidgetSplit}`}>
          <span className={s.caption}>{isId ? 'Runway darurat' : 'Emergency runway'}</span>
          <strong className={s.chatWidgetHeroVal} style={{ color: wealth.runwayMonths >= wealth.emergencyTargetMonths ? C.good : undefined }}>
            {wealth.runwayMonths > 0 ? `${wealth.runwayMonths.toFixed(1)} mo` : 'Not set'}
          </strong>
        </div>
        <div className={s.chatWidgetStats}>
          <span>
            <span className={s.caption}>{isId ? 'Aset produktif' : 'Assets'}</span>
            <strong>{short(wealth.assetsTotal)}</strong>
          </span>
          <span>
            <span className={s.caption}>{isId ? 'Kewajiban' : 'Liabilities'}</span>
            <strong style={{ color: wealth.liabilitiesTotal > 0 ? C.amberInk : C.good }}>{short(wealth.liabilitiesTotal)}</strong>
          </span>
        </div>
        <div className={s.chatWidgetRow}>
          <div className={s.chatWidgetTop}>
            <span>{isId ? 'Rasio kebebasan (pasif / pengeluaran)' : 'Freedom ratio (passive / expenses)'}</span>
            <strong style={{ color: wealth.freedomPct >= 100 ? C.good : undefined }}>{wealth.freedomPct.toFixed(1)}%</strong>
          </div>
          <span className={s.chatWidgetTrack}>
            <span className={s.chatWidgetFill} style={{ width: `${Math.min(100, Math.max(2, wealth.freedomPct))}%`, background: 'var(--good)' }} />
          </span>
        </div>
      </div>
    );
  }

  if (/merchant|going|biggest|perginya|terbesar|most|banyak/i.test(question)) {
    const m = new Map<string, { name: string; count: number; total: number }>();
    for (const t of b.txs) {
      if (t.isIncome || t.isTransfer || t.net <= 0) continue;
      const k = merchantKey(t.title) || t.title.toLowerCase();
      const cur = m.get(k);
      if (cur) (cur.count++, (cur.total += t.net));
      else m.set(k, { name: tidyName(t.title), count: 1, total: t.net });
    }
    const top = [...m.values()].sort((a, z) => z.total - a.total).slice(0, 4);
    if (!top.length) return null;
    const mx = top[0].total || 1;
    return (
      <div className={s.chatWidget}>
        <span className={s.chatWidgetEyebrow}>{isId ? 'Merchant terbesar siklus ini' : 'Top merchants this cycle'}</span>
        {top.map(item => (
          <div key={item.name} className={s.chatWidgetRow}>
            <div className={s.chatWidgetTop}>
              <span>
                <strong>{item.name}</strong> <span className={s.caption}>({item.count}×)</span>
              </span>
              <strong>{short(item.total)}</strong>
            </div>
            <span className={s.chatWidgetTrack}>
              <span className={s.chatWidgetFill} style={{ width: `${Math.max(6, (item.total / mx) * 100)}%` }} />
            </span>
          </div>
        ))}
      </div>
    );
  }

  if (/afford|treat|buy|jajan|belanja|beli|spend|ruang aman/i.test(question)) {
    const left = b.budget - b.spent - b.fixedDue;
    const room = todayRoom(b, cycle);
    const spare = Math.max(0, b.budget - b.projTotal);
    // The cap that applies today is highlighted, so it's clear which one the numbers use. Bills never count here.
    const active = (kind: 'weekday' | 'weekend') => room.capKind === kind;
    return (
      <div className={s.chatWidget}>
        <span className={s.chatWidgetEyebrow}>{isId ? 'Ruang aman belanja' : 'Comfortable spending room'}</span>
        <div className={s.chatWidgetStats}>
          <span>
            <span className={s.caption}>{isId ? 'Sisa hari ini' : 'Left today'}</span>
            <strong style={{ color: C.good }}>{short(room.remaining)}</strong>
          </span>
          {room.capKind === 'flat' ? (
            <span>
              <span className={s.caption}>{isId ? 'Aman/hari' : 'Safe / day'}</span>
              <strong>{short(room.cap)}</strong>
            </span>
          ) : (
            <>
              <span data-active={active('weekday') || undefined}>
                <span className={s.caption}>{isId ? 'Hari kerja' : 'Weekdays'}{active('weekday') ? (isId ? ', hari ini' : ', today') : ''}</span>
                <strong style={{ opacity: active('weekday') ? 1 : 0.6 }}>{short(room.weekdayCap)}</strong>
              </span>
              <span data-active={active('weekend') || undefined}>
                <span className={s.caption}>{isId ? 'Akhir pekan' : 'Weekends'}{active('weekend') ? (isId ? ', hari ini' : ', today') : ''}</span>
                <strong style={{ opacity: active('weekend') ? 1 : 0.6 }}>{short(room.weekendCap)}</strong>
              </span>
            </>
          )}
          <span>
            <span className={s.caption}>{spare > 0 ? (isId ? 'Proyeksi sisa' : 'Projected spare') : isId ? 'Sisa rencana' : 'Left in plan'}</span>
            <strong style={{ color: left < 0 ? C.redInk : C.good }}>{short(spare > 0 ? spare : Math.max(0, left))}</strong>
          </span>
        </div>
      </div>
    );
  }

  if (/saving|tabungan|nabung|goal|target/i.test(question) && b.savingsTarget > 0) {
    const pct = Math.min(100, Math.round((b.saved / b.savingsTarget) * 100));
    return (
      <div className={s.chatWidget}>
        <span className={s.chatWidgetEyebrow}>{isId ? 'Progres tabungan' : 'Savings progress'}</span>
        <div className={s.chatWidgetTop}>
          <strong>{short(b.saved)}</strong>
          <span className={s.caption}>
            {pct}% of {short(b.savingsTarget)}
          </span>
        </div>
        <span className={s.chatWidgetTrack}>
          <span className={s.chatWidgetFill} style={{ width: `${pct}%`, background: 'var(--good)' }} />
        </span>
      </div>
    );
  }

  if (/card|kartu|tagihan/i.test(question)) {
    const owed = b.cards.filter(c => c.owed > 0);
    if (!owed.length) return null;
    return (
      <div className={s.chatWidget}>
        <span className={s.chatWidgetEyebrow}>{isId ? 'Tagihan kartu aktif' : 'Active card bills'}</span>
        {owed.map(c => (
          <div key={c.account} className={s.chatWidgetTop}>
            <span>{c.account}</span>
            <strong>{short(c.owed)}</strong>
          </div>
        ))}
      </div>
    );
  }

  return null;
}

/** Gemini's text: headings, Markdown tables, "- " bullets, "1. " numbered lists, **bold**, *italic*, and `code`. */
export function Rich({ text }: { text: string }) {
  const inline = (line: string): ReactNode[] => {
    const tokens = line.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`)/g);
    return tokens.map((part, i) => {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={i}>{part.slice(2, -2)}</strong>;
      if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return <em key={i}>{part.slice(1, -1)}</em>;
      if (part.startsWith('`') && part.endsWith('`') && part.length > 2)
        return (
          <code key={i} className={s.chatCode}>
            {part.slice(1, -1)}
          </code>
        );
      return part;
    });
  };
  const splitRow = (line: string) =>
    line
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map(c => c.trim());
  const isSep = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line);
  const isTableRow = (line: string) => line.includes('|') && splitRow(line).length >= 2;

  const raw = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  for (let i = 0; i < raw.length; i++) {
    const l = raw[i];
    if (!l.trim()) continue;
    if (i + 1 < raw.length && isTableRow(l) && isSep(raw[i + 1])) {
      const headers = splitRow(l);
      const rows: string[][] = [];
      let j = i + 2;
      while (j < raw.length && raw[j].trim() && isTableRow(raw[j])) {
        rows.push(splitRow(raw[j]));
        j++;
      }
      blocks.push(
        <div key={`tbl-${i}`} className={s.chatTableWrap}>
          <table className={s.chatTable}>
            <thead>
              <tr>
                {headers.map((h, hi) => (
                  <th key={hi}>{inline(h)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {headers.map((_, ci) => (
                    <td key={ci}>{inline(r[ci] ?? '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      i = j - 1;
      continue;
    }
    const heading = l.match(/^\s*#{1,3}\s+(.+)/);
    if (heading) {
      blocks.push(
        <p key={i} className={s.chatRichHeading}>
          {inline(heading[1])}
        </p>,
      );
      continue;
    }
    if (/^\s*[-*•]\s+/.test(l)) {
      blocks.push(
        <div key={i} style={{ display: 'flex', gap: 8 }}>
          <span aria-hidden="true">•</span>
          <span>{inline(l.replace(/^\s*[-*•]\s+/, ''))}</span>
        </div>,
      );
      continue;
    }
    const numbered = l.match(/^\s*(\d+\.)\s+(.+)/);
    if (numbered) {
      blocks.push(
        <div key={i} style={{ display: 'flex', gap: 8 }}>
          <span style={{ fontWeight: 600, flex: 'none', minWidth: 18 }}>{numbered[1]}</span>
          <span>{inline(numbered[2])}</span>
        </div>,
      );
      continue;
    }
    blocks.push(
      <p key={i} style={{ margin: 0 }}>
        {inline(l)}
      </p>,
    );
  }
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>{blocks}</div>;
}

export function Problem({ p, onRetry }: { p: { kind: string; detail?: string }; onRetry: () => void }) {
  const where = onVercel ? 'Vercel → Project Settings → Environment Variables' : 'Apps Script editor → Project Settings → Script properties';
  if (p.kind === 'no_key')
    return (
      <div className={s.chatNote}>
        <strong>Maxie isn't set up yet.</strong>
        <span>
          Create an API key in Google AI Studio, then open <strong>{where}</strong> and add <code>GEMINI_API_KEY</code>. Then ask again.
        </span>
      </div>
    );
  if (p.kind === 'quota')
    return (
      <div className={s.chatNote}>
        <strong>I've hit my Gemini limit for now.</strong>
        <span>The free Gemini key allows only so many questions a minute and a day. Try again in a minute.</span>
        <button type="button" className={s.textBtnSm} onClick={onRetry} style={{ alignSelf: 'flex-start', padding: 0 }}>
          Try again
        </button>
      </div>
    );
  if (p.kind === 'slow')
    return (
      <div className={s.chatNote}>
        <strong>Maxie is taking too long.</strong>
        <span>
          Try asking again in a moment. You can also set <code>GEMINI_MODEL</code> = <code>gemini-3.5-flash-lite</code> in{' '}
          <strong>{where}</strong>.
        </span>
        <button type="button" className={s.textBtnSm} onClick={onRetry} style={{ alignSelf: 'flex-start', padding: 0 }}>
          Try again
        </button>
      </div>
    );
  if (p.kind === 'busy')
    return (
      <div className={s.chatNote}>
        <strong>Maxie's a little swamped right now.</strong>
        <span>Lots of people are chatting with Gemini at the moment. I tried a few times, so give it a minute and we'll go again.</span>
        <button type="button" className={s.textBtnSm} onClick={onRetry} style={{ alignSelf: 'flex-start', padding: 0 }}>
          Try again
        </button>
      </div>
    );
  const detail = friendlyErrorDetail(p.detail);
  return (
    <div className={s.chatNote}>
      <strong>{p.kind === 'blocked' ? "Hmm, I can't answer that one." : "Oops, my answer got lost on the way."}</strong>
      <span>{p.kind === 'blocked' ? 'Try asking it a little differently.' : "It's not you, it's the connection. Let's try that again."}</span>
      {detail && <span className={s.chatNoteDetail}>{detail}</span>}
      <button type="button" className={s.textBtnSm} onClick={onRetry} style={{ alignSelf: 'flex-start', padding: 0 }}>
        Try again
      </button>
    </div>
  );
}

/** Category names as the app has them (Gemini may change the case); undefined when there's no such category. */
const known = (name: string | undefined) => [...CATEGORIES.map(c => c.name), ...OTHER_CATEGORIES].find(n => n.toLowerCase() === (name ?? '').trim().toLowerCase());

type PreparedAction = {
  title: ReactNode;
  preview?: string;
  why?: string;
  apply: () => AppliedActionState;
};

/** Resolve an AI-proposed action against real data, returning null if it doesn't match cleanly. */
function usePrepareAction(allTxs: TxView[]) {
  const { settings, update, short, ofIncome } = useSettings();
  const { rules, ruleSubs, subs, setRules, setSub, setOverride } = useData();
  const setLimits = useSetLimits();
  const subOf = (cat: string, sub?: string | null) => (sub ? settings.subcategories[cat]?.find(x => x.toLowerCase() === sub.trim().toLowerCase()) : undefined);

  const undoApplied = (u?: AppliedActionUndo) => {
    if (!u) return;
    if (u.type === 'rule') {
      if (u.prev) setRules({ [u.prev[0]]: u.prev[1] }, { [u.prev[0]]: u.prevSub });
      else setRules({ [u.key]: null });
      return;
    }
    if (u.type === 'recategorize') {
      u.items.forEach(x => {
        setOverride(x.id, x.rawCat, x.prevCat);
        setSub(x.planOf ?? x.id, x.prevSub);
      });
      return;
    }
    if (u.type === 'move_limit') {
      setLimits({ [u.to]: u.toPct, [u.from]: u.fromPct });
      return;
    }
    if (u.type === 'challenge') {
      const rest = (settings.challenges ?? []).filter(c => c.category !== u.category);
      update({ challenges: u.prev ? [...rest, u.prev] : rest });
      return;
    }
    if (u.type === 'wishlist') {
      update({ wishlist: (settings.wishlist ?? []).filter(w => w.id !== u.id) });
      return;
    }
    if (u.type === 'pay_yourself_first') {
      update({ savingsPct: u.prevSave, investPct: u.prevInv });
    }
  };

  const prepare = (a: ChatAction, applied?: AppliedActionState): PreparedAction | null => {
    if (a.type === 'rule') {
      const cat = known(a.category);
      const key = merchantKey(a.merchant ?? '');
      if (!cat || !key) return null;
      const sub = subOf(cat, a.sub);
      return {
        title: (
          <>
            Always put <strong>{a.merchant}</strong> in <strong>{categoryLabel(cat)}{sub ? ' › ' + sub : ''}</strong>
          </>
        ),
        preview: applied?.preview,
        why: a.why,
        apply: () => {
          const prev = Object.entries(rules).find(([m]) => merchantKey(m) === key);
          const prevSub = Object.entries(ruleSubs).find(([m]) => merchantKey(m) === key)?.[1] ?? null;
          setRules({ [key]: cat }, { [key]: sub ?? null });
          return {
            appliedAt: new Date().toISOString(),
            undo: { type: 'rule', key, ...(prev ? { prev: [prev[0], prev[1]] as [string, string] } : {}), prevSub },
          };
        },
      };
    }
    if (a.type === 'recategorize') {
      const cat = known(a.category);
      const txs = (a.txIds ?? []).map(id => allTxs.find(t => t.id === id)).filter((t): t is TxView => !!t && !t.isCcPayment);
      if (!cat || (!txs.length && !applied)) return null;
      const sub = subOf(cat, a.sub);
      const count = txs.length || a.txIds?.length || 0;
      return {
        title: (
          <>
            Move {txs.length === 1 ? <strong>{tidyName(txs[0].title)}</strong> : <strong>{count} transactions</strong>} to{' '}
            <strong>
              {categoryLabel(cat)}
              {sub ? ' › ' + sub : ''}
            </strong>
          </>
        ),
        preview: applied?.preview,
        why: a.why,
        apply: () => {
          const before = txs.map(t => ({
            id: t.id,
            rawCat: t.category,
            planOf: t.plan?.of ?? null,
            prevCat: t.cat,
            prevSub: subs[t.plan?.of ?? t.id] ?? null,
          }));
          for (const t of txs) {
            setOverride(t.id, t.category, cat);
            setSub(t.plan?.of ?? t.id, sub ?? null);
          }
          return {
            appliedAt: new Date().toISOString(),
            undo: { type: 'recategorize', items: before },
          };
        },
      };
    }
    if (a.type === 'move_limit') {
      const from = categoryByName(known(a.from) ?? '');
      const to = categoryByName(known(a.to) ?? '');
      const onePct = ofIncome(1);
      if (!from || !to || from === to || from.type !== 'variable' || to.type !== 'variable' || !(onePct > 0)) return null;
      const fromLimit = ofIncome(from.limitPct);
      const toLimit = ofIncome(to.limitPct);
      const rawAmount = Number(a.amount) || 0;
      const amount = applied ? rawAmount : Math.min(rawAmount, fromLimit);
      if (!(amount > 0)) return null;
      const preview =
        applied?.preview ??
        `${from.name}: ${short(fromLimit)} → ${short(Math.max(0, fromLimit - amount))}, ${to.name}: ${short(toLimit)} → ${short(toLimit + amount)}`;
      return {
        title: (
          <>
            Move <strong>{short(amount)}</strong> of limit from <strong>{from.name}</strong> to <strong>{to.name}</strong>
          </>
        ),
        preview,
        why: a.why,
        apply: () => {
          const pct = Math.ceil((amount / onePct) * 100) / 100;
          setLimits({ [to.name]: to.limitPct + pct, [from.name]: Math.max(0, from.limitPct - pct) });
          return {
            appliedAt: new Date().toISOString(),
            preview,
            undo: { type: 'move_limit', from: from.name, fromPct: from.limitPct, to: to.name, toPct: to.limitPct },
          };
        },
      };
    }
    if (a.type === 'challenge') {
      const cat = categoryByName(known(a.category) ?? '');
      if (!cat || cat.type !== 'variable') return null;
      const preview = applied?.preview ?? `7 days starting today — spend nothing on ${cat.name} to earn a keepsake.`;
      return {
        title: (
          <>
            Start a 7-day no-spend challenge for <strong>{cat.name}</strong>
          </>
        ),
        preview,
        why: a.why,
        apply: () => {
          const prevList = settings.challenges ?? [];
          const prevItem = prevList.find(c => c.category === cat.name) ?? null;
          const next = [...prevList.filter(c => c.category !== cat.name), startChallenge(cat.name, new Date())];
          update({ challenges: next });
          return {
            appliedAt: new Date().toISOString(),
            preview,
            undo: { type: 'challenge', category: cat.name, prev: prevItem },
          };
        },
      };
    }
    if (a.type === 'wishlist') {
      const name = String(a.name ?? '').trim().slice(0, 60);
      const amount = Math.max(0, Math.round(Number(a.amount) || 0));
      const coolDays = Math.max(1, Math.min(90, Math.round(Number(a.coolDays) || 3)));
      if (!name || !(amount > 0)) return null;
      const preview = applied?.preview ?? `${coolDays}-day pause before buying — fund from assets or surplus, not impulse.`;
      return {
        title: (
          <>
            Pause <strong>{name}</strong> ({short(amount)}) in Cooling-Off Wishlist
          </>
        ),
        preview,
        why: a.why,
        apply: () => {
          const prev = settings.wishlist ?? [];
          const id = 'wl_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
          const next = [
            { id, name, amount, addedAt: toISO(new Date()), coolDays, fundingMode: 'assets' as const, status: 'cooling' as const },
            ...prev,
          ];
          update({ wishlist: next });
          return {
            appliedAt: new Date().toISOString(),
            preview,
            undo: { type: 'wishlist', id },
          };
        },
      };
    }
    if (a.type === 'pay_yourself_first') {
      const rawSave = a.savingsPct != null && isFinite(Number(a.savingsPct)) ? Math.max(0, Math.min(90, Math.round(Number(a.savingsPct)))) : undefined;
      const rawInv = a.investPct != null && isFinite(Number(a.investPct)) ? Math.max(0, Math.min(90, Math.round(Number(a.investPct)))) : undefined;
      const saveChanged = rawSave != null && rawSave !== settings.savingsPct;
      const invChanged = rawInv != null && rawInv !== settings.investPct;
      if (!applied && !saveChanged && !invChanged) return null;
      const parts: string[] = [];
      if (saveChanged) parts.push(`Savings ${settings.savingsPct}% → ${rawSave}%`);
      if (invChanged) parts.push(`Invest ${settings.investPct}% → ${rawInv}%`);
      const preview = applied?.preview ?? (parts.join(', ') || 'Updated Pay-Yourself-First targets');
      return {
        title: <>Update Pay-Yourself-First targets</>,
        preview,
        why: a.why,
        apply: () => {
          const prevSave = settings.savingsPct;
          const prevInv = settings.investPct;
          update({
            ...(saveChanged ? { savingsPct: rawSave } : {}),
            ...(invChanged ? { investPct: rawInv } : {}),
          });
          return {
            appliedAt: new Date().toISOString(),
            preview,
            undo: { type: 'pay_yourself_first', prevSave, prevInv },
          };
        },
      };
    }
    return null;
  };

  return { prepare, undoApplied };
}

/** One or more suggested changes on a reply; adds a one-tap "Apply all" when 2+ valid actions are shown. */
function ActionGroup({
  actions,
  applied,
  onAppliedChange,
  allTxs,
}: {
  actions: ChatAction[];
  applied?: Record<number, AppliedActionState>;
  onAppliedChange: (next: Record<number, AppliedActionState>) => void;
  allTxs: TxView[];
}) {
  const { prepare, undoApplied } = usePrepareAction(allTxs);
  const appliedMap = applied ?? {};
  const items = actions
    .map((a, idx) => ({ idx, prepared: prepare(a, appliedMap[idx]) }))
    .filter((x): x is { idx: number; prepared: PreparedAction } => !!x.prepared);
  if (!items.length) return null;

  const remaining = items.filter(x => !appliedMap[x.idx]);
  const applyOne = (idx: number, fn: () => AppliedActionState) => onAppliedChange({ ...appliedMap, [idx]: fn() });
  const undoOne = (idx: number) => {
    const entry = appliedMap[idx];
    undoApplied(entry?.undo);
    const next = { ...appliedMap };
    delete next[idx];
    onAppliedChange(next);
  };
  const applyAll = () => {
    const added: Record<number, AppliedActionState> = {};
    for (const x of remaining) added[x.idx] = x.prepared.apply();
    onAppliedChange({ ...appliedMap, ...added });
  };
  const undoAll = () => {
    for (const x of [...items].reverse()) undoApplied(appliedMap[x.idx]?.undo);
    onAppliedChange({});
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {items.length >= 2 && (
        <div className={s.chatActionBatch}>
          <span style={{ fontSize: 12, color: C.textMuted, marginRight: 'auto' }}>{items.length} suggested changes</span>
          {remaining.length > 0 ? (
            <button type="button" className={s.btnPrimarySm} onClick={applyAll}>
              Apply all ({remaining.length})
            </button>
          ) : (
            <button type="button" className={s.textBtnSm} style={{ padding: 0 }} onClick={undoAll}>
              Undo all
            </button>
          )}
        </div>
      )}
      {items.map(({ idx, prepared }) => {
        const entry = appliedMap[idx];
        return (
          <ActionCardView
            key={idx}
            prepared={prepared}
            done={!!entry}
            canUndo={!entry || !!entry.undo}
            onApply={() => applyOne(idx, prepared.apply)}
            onUndo={() => undoOne(idx)}
          />
        );
      })}
    </div>
  );
}

function ActionCardView({
  prepared,
  done,
  canUndo = true,
  onApply,
  onUndo,
}: {
  prepared: PreparedAction;
  done: boolean;
  canUndo?: boolean;
  onApply: () => void;
  onUndo: () => void;
}) {
  return (
    <div className={s.chatAction}>
      <span style={{ fontSize: 14 }}>{prepared.title}</span>
      {prepared.preview && <span className={s.chatActionPreview}>{prepared.preview}</span>}
      {prepared.why && <span style={{ fontSize: 13, color: C.textMuted }}>{prepared.why}</span>}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {!done ? (
          <button type="button" className={s.btnPrimarySm} onClick={onApply}>
            Apply
          </button>
        ) : (
          <>
            <span className={s.mxTag} data-tone="success">
              Done — all tidy.
            </span>
            {canUndo && (
              <button type="button" className={s.textBtnSm} onClick={onUndo}>
                Undo
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** A single change Gemini suggests (used by ActionPlan): what it does and why, Apply, then Undo. */
export function ActionCard({ action: a, allTxs }: { action: ChatAction; allTxs: TxView[] }) {
  const { prepare, undoApplied } = usePrepareAction(allTxs);
  const [applied, setApplied] = useState<AppliedActionState | null>(null);
  const prepared = prepare(a, applied ?? undefined);
  if (!prepared) return null;
  return (
    <ActionCardView
      prepared={prepared}
      done={!!applied}
      canUndo={!applied || !!applied.undo}
      onApply={() => setApplied(prepared.apply())}
      onUndo={() => {
        undoApplied(applied?.undo);
        setApplied(null);
      }}
    />
  );
}

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import s from '../styles/ui.module.css';
import { IconChip, Options } from './ui';
import { IC, Icon } from './Icon';
import { Select } from './Select';
import { CATEGORIES, toCategory } from '../data/categories';
import { dayLabel, ordinal, startOfToday, sum } from '../lib/format';
import type { Currency } from '../lib/format';
import { DEFAULT_PAYDAY, nextPaydayFor, type PaydayRule } from '../lib/cycle';
import { DEFAULT_INCOME, useSettings, type MaxieInsightLevel, type Settings } from '../lib/settings';
import { applyTheme, getTheme, type Theme } from '../lib/theme';
import { useData } from '../lib/data';
import { CARD_BANKS, cardName, datesFromStatement, knownCards, newCards } from '../lib/cards';
import { run } from '../lib/gas';
import { googleConnectUrl } from '../lib/gmail';
import { onVercel } from '../lib/supabase';
import { PIN_LENGTH, setPin, signOut } from './SignIn';

type SectionKey = 'general' | 'plan' | 'maxie' | 'connections' | 'account';
type NumKey = 'income' | 'savingsPct' | 'investPct' | 'emergencyFund' | 'giveFirstPct' | 'idxCap' | 'usCap' | 'cryptoCap' | 'fxRate';

const SECTIONS: { key: SectionKey; label: string; icon: string }[] = [
  { key: 'general', label: 'General', icon: IC.settings },
  { key: 'plan', label: 'Money plan', icon: IC.wallet },
  { key: 'maxie', label: 'Maxie', icon: IC.sparkle },
  { key: 'connections', label: 'Connections', icon: IC.link },
  { key: 'account', label: 'Account', icon: IC.shield },
];

const RUNWAY_MONTHS = [3, 6, 9, 12];
const WARN_AT = [70, 80, 90];
const withCurrent = (list: number[], cur: number) => (list.includes(cur) ? list : [...list, cur].sort((a, b) => a - b));

function numToDrafts(st: Settings): Record<NumKey, string> {
  return {
    income: String(st.income),
    savingsPct: String(st.savingsPct),
    investPct: String(st.investPct),
    emergencyFund: String(st.emergencyFund ?? 0),
    giveFirstPct: String(st.giveFirstPct ?? 0),
    idxCap: String(st.idxCap),
    usCap: String(st.usCap),
    cryptoCap: String(st.cryptoCap),
    fxRate: String(st.fxRate),
  };
}

export function SettingsDialog({
  onClose,
  email,
  onEditCategory,
  onReplayOnboarding,
  onOpenGmail,
}: {
  onClose: () => void;
  email: string | null;
  onEditCategory: (name: string) => void;
  onReplayOnboarding?: () => void;
  onOpenGmail?: () => void;
}) {
  const { settings, update, full, short } = useSettings();
  const { txRows, gmail, cardStatements = [] } = useData();

  const [section, setSection] = useState<SectionKey>('general');
  const [savedVisible, setSavedVisible] = useState(false);
  const savedTimer = useRef<number | null>(null);
  const pageRef = useRef<HTMLDivElement>(null);

  const markSaved = useCallback(() => {
    setSavedVisible(true);
    if (savedTimer.current) window.clearTimeout(savedTimer.current);
    savedTimer.current = window.setTimeout(() => setSavedVisible(false), 1800);
  }, []);

  const commit = useCallback(
    (patch: Partial<Settings>) => {
      update(patch);
      markSaved();
    },
    [update, markSaved],
  );

  // Local text drafts so inputs type freely and validate + autosave on blur/Enter.
  const [nameDraft, setNameDraft] = useState(settings.name);
  const [cityDraft, setCityDraft] = useState(settings.city ?? '');
  const [ownNamesDraft, setOwnNamesDraft] = useState(settings.ownAccountNames ?? '');
  const [receiptsDraft, setReceiptsDraft] = useState(settings.receiptsFolder);
  const [txt, setTxt] = useState<Record<NumKey, string>>(() => numToDrafts(settings));
  const [fieldErr, setFieldErr] = useState<Partial<Record<NumKey, string>>>({});
  const [cardsDraft, setCardsDraft] = useState<Record<string, { statement: number; due: number }>>(() => settings.cards ?? {});
  const [addedCards, setAddedCards] = useState<string[]>([]);
  const [theme, setTheme] = useState<Theme>(getTheme);

  // Account / security local UI state
  const [driveBusy, setDriveBusy] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [pinDraft, setPinDraft] = useState('');
  const [pinMsg, setPinMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const [delOpen, setDelOpen] = useState(false);
  const [delTxt, setDelTxt] = useState('');
  const [delBusy, setDelBusy] = useState(false);
  const [delErr, setDelErr] = useState('');

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
      if (savedTimer.current) window.clearTimeout(savedTimer.current);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (delOpen) {
        setDelOpen(false);
        setDelTxt('');
        setDelErr('');
      } else if (pinOpen) {
        setPinOpen(false);
        setPinDraft('');
        setPinMsg(null);
      } else {
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, delOpen, pinOpen]);

  // Keep drafts in sync when settings update externally.
  useEffect(() => setNameDraft(settings.name), [settings.name]);
  useEffect(() => setCityDraft(settings.city ?? ''), [settings.city]);
  useEffect(() => setOwnNamesDraft(settings.ownAccountNames ?? ''), [settings.ownAccountNames]);
  useEffect(() => setReceiptsDraft(settings.receiptsFolder), [settings.receiptsFolder]);
  useEffect(() => setTxt(numToDrafts(settings)), [
    settings.income,
    settings.savingsPct,
    settings.investPct,
    settings.emergencyFund,
    settings.giveFirstPct,
    settings.idxCap,
    settings.usCap,
    settings.cryptoCap,
    settings.fxRate,
  ]);
  useEffect(() => setCardsDraft(settings.cards ?? {}), [settings.cards]);

  // Scroll the settings view back to the top when switching tabs.
  const selectSection = (key: SectionKey) => {
    setSection(key);
    pageRef.current?.scrollTo({ top: 0 });
  };

  // Auto-fill credit card statement & due days from synced statement emails once.
  const foundCards = knownCards(txRows, settings.cards, cardStatements);
  const cardNames = [...new Set([...foundCards, ...addedCards])].sort();
  const unsetCards = new Set(newCards(foundCards, settings.cards));
  const statementOf = (name: string) => cardStatements.find(x => x.account === name);
  const autoFilledRef = useRef(false);
  useEffect(() => {
    if (autoFilledRef.current || cardStatements.length === 0) return;
    const nextCards = { ...(settings.cards ?? {}) };
    let changed = false;
    for (const name of foundCards) {
      if (nextCards[name]?.due || nextCards[name]?.statement) continue;
      const f = datesFromStatement(statementOf(name));
      if (f.due || f.statement) {
        nextCards[name] = { statement: f.statement ?? 0, due: f.due ?? 0 };
        changed = true;
      }
    }
    if (changed) {
      autoFilledRef.current = true;
      setCardsDraft(nextCards);
      commit({ cards: nextCards });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardStatements.length]);

  const parseNum = (k: NumKey, rawStr = txt[k]) => {
    const raw = rawStr.trim();
    const isIdrMoney = k === 'fxRate' || ((k === 'income' || k === 'emergencyFund') && settings.currency === 'IDR');
    if (isIdrMoney) return Number(raw.replace(/\D/g, '')) || 0;
    return Number(raw.replace(/,/g, '').replace(/[^\d.]/g, '')) || 0;
  };

  const commitNum = (k: NumKey) => {
    const val = parseNum(k);
    let errMsg = '';
    let patch: Partial<Settings> | null = null;
    if (k === 'income') {
      if (!(val > 0)) errMsg = 'Enter a monthly income greater than 0.';
      else if (val !== settings.income) patch = { income: val };
    } else if (k === 'fxRate') {
      if (!(val > 0)) errMsg = 'Enter a USD exchange rate greater than 0.';
      else if (val !== settings.fxRate) patch = { fxRate: val };
    } else if (k === 'emergencyFund') {
      const clamped = Math.max(0, val);
      if (clamped !== (settings.emergencyFund ?? 0)) patch = { emergencyFund: clamped };
      setTxt(t => ({ ...t, emergencyFund: String(clamped) }));
    } else if (k === 'giveFirstPct') {
      if (!(val >= 0 && val <= 50)) errMsg = 'Enter a percentage between 0 and 50.';
      else if (val !== (settings.giveFirstPct ?? 0)) patch = { giveFirstPct: val };
    } else {
      if (!(val >= 0 && val <= 100)) errMsg = 'Percentage must be between 0 and 100.';
      else if (val !== settings[k]) patch = { [k]: val } as Partial<Settings>;
    }
    setFieldErr(prev => {
      if (!errMsg && !prev[k]) return prev;
      const next = { ...prev };
      if (errMsg) next[k] = errMsg;
      else delete next[k];
      return next;
    });
    if (!errMsg && patch) commit(patch);
  };

  const commitText = (key: 'name' | 'city' | 'ownAccountNames' | 'receiptsFolder', raw: string) => {
    const trimmed = raw.trim();
    const cur = (settings[key] ?? '').trim();
    if (trimmed !== cur) commit({ [key]: trimmed } as Partial<Settings>);
  };

  const updateCardDraft = (name: string, key: 'statement' | 'due', text: string) => {
    const v = Math.max(0, Math.min(31, Math.round(Number(text.replace(/\D/g, '')) || 0)));
    setCardsDraft(prev => {
      const next = { ...prev };
      const cur = { ...(next[name] ?? { statement: 0, due: 0 }), [key]: v };
      if (cur.statement || cur.due) next[name] = cur;
      else delete next[name];
      return next;
    });
  };

  const commitCardDraft = () => {
    if (JSON.stringify(cardsDraft) !== JSON.stringify(settings.cards ?? {})) {
      commit({ cards: cardsDraft });
    }
  };

  const setCurrency = (c: Currency) => {
    if (c === settings.currency) return;
    const patch: Partial<Settings> = { currency: c };
    if (settings.income === DEFAULT_INCOME[c === 'IDR' ? 'USD' : 'IDR']) {
      patch.income = DEFAULT_INCOME[c];
    }
    commit(patch);
  };

  const pickTheme = (next: Theme) => {
    setTheme(next);
    applyTheme(next);
    markSaved();
  };

  const savePin = async () => {
    setPinBusy(true);
    const problem = await setPin(pinDraft);
    setPinBusy(false);
    setPinMsg(problem ? { ok: false, text: problem } : { ok: true, text: 'PIN saved. Next time, choose Email + PIN to sign in.' });
    if (!problem) {
      setPinDraft('');
      markSaved();
    }
  };

  const deactivate = async () => {
    setDelBusy(true);
    setDelErr('');
    try {
      await run('deactivateAccount');
      try {
        Object.keys(localStorage)
          .filter(k => k.startsWith('maxie.'))
          .forEach(k => localStorage.removeItem(k));
      } catch {
        /* ignore */
      }
      await signOut();
    } catch (e) {
      setDelErr(e instanceof Error ? e.message : String(e));
      setDelBusy(false);
    }
  };

  const removeMemory = (id: string) => {
    const next = (settings.maxieMemories ?? []).filter(m => m.id !== id);
    commit({ maxieMemories: next });
  };

  const numField = (k: NumKey, label: string, suffix?: string, note?: string) => (
    <label className={s.field}>
      <span>
        {label}
        {suffix && <span style={{ fontWeight: 500 }}> ({suffix})</span>}
      </span>
      <input
        className={s.input}
        inputMode="decimal"
        value={txt[k]}
        onChange={e => {
          setTxt(t => ({ ...t, [k]: e.target.value }));
          if (fieldErr[k]) {
            setFieldErr(prev => {
              const next = { ...prev };
              delete next[k];
              return next;
            });
          }
        }}
        onBlur={() => commitNum(k)}
        onKeyDown={e => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
      />
      {fieldErr[k] ? (
        <span className={s.setFieldNote} style={{ color: 'var(--red-ink)' }}>
          {fieldErr[k]}
        </span>
      ) : note ? (
        <span className={s.setFieldNote}>{note}</span>
      ) : null}
    </label>
  );

  // Payday & income split derived live from current drafts.
  const rule: PaydayRule = { ...DEFAULT_PAYDAY, ...settings.payday };
  const setRule = (patch: Partial<PaydayRule>) => commit({ payday: { ...DEFAULT_PAYDAY, ...settings.payday, ...patch } });
  const WEEKEND: Record<string, PaydayRule['weekend']> = { 'Friday before': 'before', 'Monday after': 'after', 'Keep the date': 'same' };
  const weekendLabel = Object.keys(WEEKEND).find(k => WEEKEND[k] === rule.weekend) ?? 'Friday before';

  const income = parseNum('income');
  const ofIncome = (pct: number) => full(Math.round((income * pct) / 100));
  const spendPct = Math.round(sum(CATEGORIES.map(c => c.limitPct)));
  const savePct = parseNum('savingsPct');
  const investPct = Math.min(parseNum('investPct'), savePct);
  const planned = spendPct + savePct;
  const leftPct = Math.max(0, 100 - planned);
  const scale = Math.max(100, planned);
  const segs = [
    { label: 'Spending limits', pct: spendPct, color: 'var(--clay)' },
    { label: 'Savings', pct: savePct, color: 'var(--good)' },
    { label: 'Unplanned', pct: leftPct, color: 'var(--border-strong)' },
  ];

  const monthlySpend = (income * spendPct) / 100;
  const covered = monthlySpend > 0 ? parseNum('emergencyFund') / monthlySpend : 0;
  const runway = settings.emergencyTargetMonths ?? 6;
  const gmailConnected = !!(gmail.google_connected || gmail.label_name);
  const memories = settings.maxieMemories ?? [];
  const insightLevel: MaxieInsightLevel = settings.maxieInsightLevel === 'strategist' ? 'strategist' : 'companion';

  const view = (
    <div ref={pageRef} className={s.setPage} role="dialog" aria-modal="true" aria-label="Settings">
      <header className={s.setTopBar}>
        <div className={s.setTopInner}>
          <button type="button" className={s.setBackBtn} onClick={onClose}>
            <Icon d={IC.chevLeft} size={17} />
            <span>Back</span>
          </button>
          <h1 className={s.setPageTitle}>Settings</h1>
          <span className={s.setSavedPill} data-show={savedVisible || undefined} aria-live="polite">
            <Icon d={IC.check} size={14} strokeWidth={2.2} />
            <span>Saved</span>
          </span>
        </div>
        <div className={s.setMobTabs} role="tablist" aria-label="Settings sections">
          {SECTIONS.map(sec => (
            <button
              key={sec.key}
              type="button"
              role="tab"
              aria-selected={section === sec.key}
              className={s.setMobTab}
              onClick={() => selectSection(sec.key)}
            >
              <Icon d={sec.icon} size={14} />
              <span>{sec.label}</span>
            </button>
          ))}
        </div>
      </header>

      <div className={s.setLayout}>
        <nav className={s.setSidebar} role="tablist" aria-label="Settings sections">
          {SECTIONS.map(sec => (
            <button
              key={sec.key}
              type="button"
              role="tab"
              aria-selected={section === sec.key}
              className={s.setNavBtn}
              onClick={() => selectSection(sec.key)}
            >
              <Icon d={sec.icon} size={16} />
              <span>{sec.label}</span>
            </button>
          ))}
        </nav>

        <main className={s.setContent}>
          {section === 'general' && (
            <>
              <div className={s.setHeading}>
                <h2 className={s.setHeadingTitle}>General</h2>
                <p className={s.setHint}>Your profile, appearance on this device, and currency format.</p>
              </div>

              <div className={s.setGroup}>
                <h3 className={s.setTitle}>Profile</h3>
                <div className={s.setGrid}>
                  <label className={s.field}>
                    <span>Name</span>
                    <input
                      className={s.input}
                      value={nameDraft}
                      onChange={e => setNameDraft(e.target.value)}
                      onBlur={() => commitText('name', nameDraft)}
                      onKeyDown={e => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                      placeholder="e.g. John Doe"
                      maxLength={40}
                    />
                  </label>
                  <label className={s.field}>
                    <span>City</span>
                    <input
                      className={s.input}
                      value={cityDraft}
                      onChange={e => setCityDraft(e.target.value)}
                      onBlur={() => commitText('city', cityDraft)}
                      onKeyDown={e => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                      placeholder="e.g. Jakarta Selatan"
                      maxLength={60}
                    />
                  </label>
                </div>
              </div>

              <div className={s.setGroup}>
                <h3 className={s.setTitle}>Appearance</h3>
                <div className={s.setThemeGrid} role="group" aria-label="Theme on this device">
                  {(
                    [
                      { key: 'light', label: 'Light' },
                      { key: 'auto', label: 'Match system' },
                      { key: 'dark', label: 'Dark' },
                    ] as const
                  ).map(opt => (
                    <button
                      key={opt.key}
                      type="button"
                      className={s.setThemeCard}
                      aria-pressed={theme === opt.key}
                      onClick={() => pickTheme(opt.key)}
                    >
                      <span className={s.setThemePreview} data-mode={opt.key} aria-hidden="true">
                        <span className={s.setThemePrevCard}>
                          <i />
                          <b />
                        </span>
                      </span>
                      <span className={s.setThemeLabel}>{opt.label}</span>
                    </button>
                  ))}
                </div>
                <RowItem title="App tone" hint="Quiet turns off confetti, streaks, and badges.">
                  <Options
                    label="App tone"
                    items={['Warm', 'Quiet'] as const}
                    value={settings.quietMode ? 'Quiet' : 'Warm'}
                    onChange={v => commit({ quietMode: v === 'Quiet' })}
                  />
                </RowItem>
              </div>

              <div className={s.setGroup}>
                <h3 className={s.setTitle}>Region</h3>
                <RowItem title="Display currency" hint="Formats balances and spending targets across the app.">
                  <Options label="Currency" items={['IDR', 'USD'] as const} value={settings.currency} onChange={setCurrency} />
                </RowItem>
                <div className={s.setGrid}>
                  {numField('fxRate', 'USD exchange rate', 'Rp per $1', 'Used to convert USD holdings and perps')}
                </div>
              </div>
            </>
          )}

          {section === 'plan' && (
            <>
              <div className={s.setHeading}>
                <h2 className={s.setHeadingTitle}>Money plan</h2>
                <p className={s.setHint}>How your income is split each pay cycle, plus safety net and investing caps.</p>
              </div>

              <div className={s.setGroup}>
                <h3 className={s.setTitle}>Income &amp; payday</h3>
                <div className={s.setPlan} aria-label="How your income is planned">
                  <div className={s.setPlanBar}>
                    {segs.map(g => g.pct > 0 && <span key={g.label} style={{ width: `${(g.pct / scale) * 100}%`, background: g.color }} />)}
                  </div>
                  <div className={s.setPlanLegend}>
                    {segs.map(
                      g =>
                        (g.pct > 0 || g.label !== 'Unplanned') && (
                          <span key={g.label}>
                            <i style={{ background: g.color }} />
                            {g.label} <b>{Math.round(g.pct)}%</b>
                          </span>
                        ),
                    )}
                  </div>
                  {planned > 100 && (
                    <span className={s.setHint} style={{ color: 'var(--amber-ink)', fontWeight: 600 }}>
                      That&apos;s {Math.round(planned)}% of your income. Lower the savings target or a category limit to fit.
                    </span>
                  )}
                </div>
                <div className={s.setGrid}>
                  {numField('income', 'Monthly income', settings.currency)}
                  <div className={s.field}>
                    <span>Payday</span>
                    <Select
                      ariaLabel="Payday"
                      value={String(rule.day)}
                      onChange={v => setRule({ day: Number(v) })}
                      options={Array.from({ length: 31 }, (_, i) => i + 1).map(n => ({
                        value: String(n),
                        label: n === 31 ? 'Last day of the month' : `The ${ordinal(n)}`,
                      }))}
                    />
                  </div>
                </div>
                <RowItem title="If payday is a weekend" hint={`Next payday is ${dayLabel(nextPaydayFor(rule, startOfToday()))}.`}>
                  <Options label="If payday is a weekend" items={Object.keys(WEEKEND)} value={weekendLabel} onChange={k => setRule({ weekend: WEEKEND[k] })} />
                </RowItem>
              </div>

              <div className={s.setGroup}>
                <h3 className={s.setTitle}>Targets &amp; alerts</h3>
                <div className={s.setGrid}>
                  {numField('savingsPct', 'Save each payday', '% of income', `${ofIncome(savePct)} a month`)}
                  {numField('investPct', 'Of which, invest', '% of income', `${ofIncome(investPct)} a month`)}
                </div>
                <div className={s.setGrid}>
                  {numField(
                    'giveFirstPct',
                    'Give first / charity',
                    '% of income',
                    parseNum('giveFirstPct') > 0 ? `${ofIncome(parseNum('giveFirstPct'))} a month, set aside first` : 'Set aside before spending, e.g. zakat',
                  )}
                </div>
                <RowItem title="Spending alert threshold" hint="Warn when an everyday category reaches this share of its limit.">
                  <Options
                    label="Warn me when a category hits"
                    items={withCurrent(WARN_AT, settings.warnAt)}
                    value={settings.warnAt}
                    render={v => `${v}%`}
                    onChange={v => commit({ warnAt: v })}
                  />
                </RowItem>
              </div>

              <div className={s.setGroup}>
                <h3 className={s.setTitle}>Safety net</h3>
                <div className={s.setGrid}>
                  {numField(
                    'emergencyFund',
                    'Emergency fund',
                    settings.currency,
                    monthlySpend <= 0
                      ? undefined
                      : covered <= 0
                        ? 'Add what you have set aside to see your runway'
                        : `Covers about ${covered < 10 ? covered.toFixed(1) : Math.round(covered)} months of planned spending`,
                  )}
                </div>
                <RowItem title="Target runway" hint="6 months is a common goal for city living.">
                  <Options
                    label="Aim to cover"
                    items={withCurrent(RUNWAY_MONTHS, runway)}
                    value={runway}
                    render={m => `${m} months`}
                    onChange={m => commit({ emergencyTargetMonths: m })}
                  />
                </RowItem>
              </div>

              <div className={s.setGroup}>
                <h3 className={s.setTitle}>Investing caps</h3>
                <span className={s.setHint}>Target ceiling per market as a percentage of your portfolio.</span>
                <div className={s.setGrid3}>
                  {numField('idxCap', 'Indonesia (IDX)', '%')}
                  {numField('usCap', 'US stocks', '%')}
                  {numField('cryptoCap', 'Crypto', '%')}
                </div>
              </div>

              <div className={s.setGroup}>
                <h3 className={s.setTitle}>Custom categories</h3>
                {settings.customCategories.length === 0 ? (
                  <span className={s.setHint}>Want your own category? Add one from any transaction&apos;s category menu.</span>
                ) : (
                  <div>
                    {settings.customCategories.map((cc, i) => {
                      const c = toCategory(cc);
                      return (
                        <div key={c.name} className={s.setListRow} style={i === 0 ? { borderTop: 'none', paddingTop: 2 } : undefined}>
                          <IconChip d={c.icon} bg={c.tint} ink={c.ink} size={32} iconSize={15} />
                          <span style={{ display: 'flex', flexDirection: 'column', gap: 2, marginRight: 'auto', minWidth: 0 }}>
                            <span style={{ fontSize: 14, fontWeight: 600 }}>{c.name}</span>
                            <span className={s.setHint}>
                              {c.type === 'fixed' ? 'Fixed bill' : 'Everyday'}, {c.limitPct}% of income ({full((c.limitPct / 100) * settings.income)})
                            </span>
                          </span>
                          <button type="button" className={s.linkBtn} onClick={() => onEditCategory(c.name)}>
                            Edit
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {section === 'maxie' && (
            <>
              <div className={s.setHeading}>
                <h2 className={s.setHeadingTitle}>Maxie</h2>
                <p className={s.setHint}>How Maxie speaks, thinks with you, and what it remembers across cycles.</p>
              </div>

              <div className={s.setGroup}>
                <h3 className={s.setTitle}>Voice &amp; language</h3>
                <RowItem title="Language" hint="For greetings and plan checks. In chat, Maxie mirrors whichever language you write in.">
                  <Options
                    label="Maxie speaks"
                    items={['English', 'Bahasa Indonesia'] as const}
                    value={settings.maxieLanguage === 'id' ? 'Bahasa Indonesia' : 'English'}
                    onChange={v => commit({ maxieLanguage: v === 'Bahasa Indonesia' ? 'id' : 'en' })}
                  />
                </RowItem>
                <RowItem title="Insight style" hint="Choose a gentler check-in tone or sharper analytical detail in chat.">
                  <Options
                    label="Insight style"
                    items={['Companion', 'Strategist'] as const}
                    value={insightLevel === 'strategist' ? 'Strategist' : 'Companion'}
                    onChange={v => commit({ maxieInsightLevel: v === 'Strategist' ? 'strategist' : 'companion' })}
                  />
                </RowItem>
              </div>

              <div className={s.setGroup}>
                <h3 className={s.setTitle}>Memory</h3>
                <span className={s.setHint}>Cross-cycle goals and rules Maxie keeps in mind when advising you.</span>
                {memories.length === 0 ? (
                  <div className={s.setConnRow}>
                    <span className={s.setHint}>Nothing saved yet — ask Maxie to remember a goal or rule in chat.</span>
                  </div>
                ) : (
                  <div>
                    {memories.map((m, i) => (
                      <div key={m.id} className={s.setMemRow} style={i === 0 ? { borderTop: 'none', paddingTop: 2 } : undefined}>
                        <span style={{ display: 'flex', flexDirection: 'column', gap: 2, marginRight: 'auto', minWidth: 0 }}>
                          <span style={{ fontSize: 14, color: 'var(--ink)', lineHeight: 1.45 }}>{m.text}</span>
                          {m.tag && <span className={s.setHint}>{m.tag}</span>}
                        </span>
                        <button
                          type="button"
                          className={s.iconBtnSm}
                          aria-label={`Forget "${m.text}"`}
                          title="Forget memory"
                          onClick={() => removeMemory(m.id)}
                        >
                          <Icon d={IC.close} size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {section === 'connections' && (
            <>
              <div className={s.setHeading}>
                <h2 className={s.setHeadingTitle}>Connections</h2>
                <p className={s.setHint}>Inbox syncing, Drive receipts, credit card cycles, and transfer matching.</p>
              </div>

              <div className={s.setGroup}>
                <h3 className={s.setTitle}>Integrations</h3>
                <div className={s.setConnRow}>
                  <span className={s.setConnDot} style={{ background: gmailConnected ? 'var(--good)' : 'var(--border-strong)' }} aria-hidden="true" />
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 2, marginRight: 'auto', minWidth: 0 }}>
                    <span style={{ fontSize: 14, fontWeight: 600 }}>Gmail receipt sync</span>
                    <span className={s.setHint}>
                      {gmail.label_name ? `Connected (label: ${gmail.label_name})` : gmail.google_connected ? 'Google connected — choose a label to start' : 'Not connected'}
                    </span>
                  </span>
                  {onOpenGmail && (
                    <button type="button" className={s.btnOutlineSm} onClick={onOpenGmail}>
                      Manage
                    </button>
                  )}
                </div>

                <div className={s.setConnRow} style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span className={s.setConnDot} style={{ background: settings.receiptsFolder ? 'var(--good)' : 'var(--border-strong)' }} aria-hidden="true" />
                    <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                      <span style={{ fontSize: 14, fontWeight: 600 }}>Google Drive receipts</span>
                      <span className={s.setHint}>Photos and PDFs you attach to transactions are saved here.</span>
                    </span>
                  </div>
                  <input
                    className={s.input}
                    value={receiptsDraft}
                    onChange={e => setReceiptsDraft(e.target.value)}
                    onBlur={() => commitText('receiptsFolder', receiptsDraft)}
                    onKeyDown={e => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                    placeholder="https://drive.google.com/drive/folders/…"
                    inputMode="url"
                    aria-label="Receipts folder URL"
                  />
                  {onVercel && gmail.google_connected && !gmail.google_has_drive && (
                    <div className={s.gmTipBox}>
                      <span>To save receipts to Drive, Maxie needs permission to create files there. It can only see the files it creates.</span>
                      <button
                        type="button"
                        className={s.btnOutlineSm}
                        style={{ alignSelf: 'flex-start' }}
                        disabled={driveBusy}
                        onClick={async () => {
                          setDriveBusy(true);
                          try {
                            location.href = (await googleConnectUrl(true)).url;
                          } catch {
                            setDriveBusy(false);
                          }
                        }}
                      >
                        {driveBusy ? 'Opening Google…' : 'Allow Drive uploads'}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className={s.setGroup}>
                <h3 className={s.setTitle}>Credit cards</h3>
                <span className={s.setHint}>
                  Statement and due days keep installments in the right cycle and show upcoming bills on Summary. Cards in your emails appear automatically.
                </span>
                {cardNames.map((name, i) => (
                  <div key={name} className={s.setCardRow} style={i === 0 ? { borderTop: 'none', paddingTop: 0 } : undefined}>
                    <span style={{ fontSize: 14, fontWeight: 600, display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <span>
                        {name}
                        {unsetCards.has(name) && !cardsDraft[name]?.due && (
                          <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 600, color: 'var(--clay-ink)' }}>New</span>
                        )}
                      </span>
                      {statementOf(name)?.due && (
                        <span style={{ fontSize: 12, fontWeight: 400, color: 'var(--ink-muted)' }}>
                          Last bill due {statementOf(name)!.due!.slice(8, 10)}/{statementOf(name)!.due!.slice(5, 7)}
                          {statementOf(name)!.amount > 0 ? `, ${short(statementOf(name)!.amount)}` : ''}
                        </span>
                      )}
                    </span>
                    <label className={s.field}>
                      <span>Statement day</span>
                      <input
                        className={s.input}
                        inputMode="numeric"
                        placeholder="e.g. 18"
                        value={cardsDraft[name]?.statement || ''}
                        onChange={e => updateCardDraft(name, 'statement', e.target.value)}
                        onBlur={commitCardDraft}
                        onKeyDown={e => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                      />
                    </label>
                    <label className={s.field}>
                      <span>Due day</span>
                      <input
                        className={s.input}
                        inputMode="numeric"
                        placeholder="e.g. 3"
                        value={cardsDraft[name]?.due || ''}
                        onChange={e => updateCardDraft(name, 'due', e.target.value)}
                        onBlur={commitCardDraft}
                        onKeyDown={e => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                      />
                    </label>
                  </div>
                ))}
                <Select<string>
                  value=""
                  ariaLabel="Add a credit card"
                  placeholder="Add a card…"
                  options={CARD_BANKS.map(cardName)
                    .filter(n => !cardNames.includes(n))
                    .map(n => ({ value: n, label: n }))}
                  onChange={n => n && setAddedCards(a => [...a, n])}
                  style={{ alignSelf: 'flex-start' }}
                />
              </div>

              <div className={s.setGroup}>
                <h3 className={s.setTitle}>Own bank accounts</h3>
                <label className={s.field}>
                  <span>Other names or last 4 digits</span>
                  <input
                    className={s.input}
                    value={ownNamesDraft}
                    onChange={e => setOwnNamesDraft(e.target.value)}
                    onBlur={() => commitText('ownAccountNames', ownNamesDraft)}
                    onKeyDown={e => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                    placeholder="e.g. John Doe, John D, 5210"
                    maxLength={140}
                  />
                </label>
                <span className={s.setHint}>
                  Your name is already included. Separate aliases with commas so transfers between your own accounts aren&apos;t counted as spending.
                </span>
              </div>
            </>
          )}

          {section === 'account' && (
            <>
              <div className={s.setHeading}>
                <h2 className={s.setHeadingTitle}>Account</h2>
                <p className={s.setHint}>Session, sign-in security, setup guide, and account controls.</p>
              </div>

              <div className={s.setGroup}>
                <RowItem
                  title={email ?? 'Local preview'}
                  hint={onVercel ? 'Saved to your account' : 'Saved to your Google Drive spreadsheet'}
                >
                  {onVercel && (
                    <button type="button" className={s.btnOutlineSm} onClick={signOut}>
                      Sign out
                    </button>
                  )}
                </RowItem>

                {onReplayOnboarding && (
                  <RowItem title="Setup guide" hint="Walk through the welcome setup steps again anytime.">
                    <button
                      type="button"
                      className={s.btnOutlineSm}
                      onClick={() => {
                        onClose();
                        onReplayOnboarding();
                      }}
                    >
                      Open guide
                    </button>
                  </RowItem>
                )}
              </div>

              {onVercel && (
                <div className={s.setGroup}>
                  <RowItem title="Sign-in PIN" hint="Use your email and a 6-digit PIN instead of waiting for a magic link.">
                    <button
                      type="button"
                      className={s.btnOutlineSm}
                      onClick={() => {
                        setPinOpen(v => !v);
                        setPinMsg(null);
                      }}
                    >
                      {pinOpen ? 'Hide' : 'Set / Change PIN'}
                    </button>
                  </RowItem>
                  {pinOpen && (
                    <div className={s.setConnRow} style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <input
                          className={s.input}
                          type="password"
                          inputMode="numeric"
                          autoComplete="new-password"
                          placeholder={`New ${PIN_LENGTH}-digit PIN`}
                          maxLength={PIN_LENGTH}
                          value={pinDraft}
                          onChange={e => {
                            setPinDraft(e.target.value.replace(/\D/g, ''));
                            setPinMsg(null);
                          }}
                          aria-label="New PIN"
                          style={{ width: 190, letterSpacing: 4 }}
                        />
                        <button type="button" className={s.btnPrimarySm} onClick={savePin} disabled={pinBusy || pinDraft.length !== PIN_LENGTH}>
                          {pinBusy ? 'Saving…' : 'Save PIN'}
                        </button>
                        <button
                          type="button"
                          className={s.btnGhost}
                          onClick={() => {
                            setPinOpen(false);
                            setPinDraft('');
                            setPinMsg(null);
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                      {pinMsg && (
                        <span className={s.setHint} style={{ color: pinMsg.ok ? 'var(--good)' : 'var(--red-ink)' }}>
                          {pinMsg.text}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {onVercel && (
                <div className={s.setGroup}>
                  {!delOpen ? (
                    <RowItem title="Delete account" hint="Deactivates your account, revokes Google access, and signs you out.">
                      <button type="button" className={s.textBtnSm} style={{ color: 'var(--red-ink)', padding: 0 }} onClick={() => setDelOpen(true)}>
                        Delete account…
                      </button>
                    </RowItem>
                  ) : (
                    <div className={s.gmTipBox} style={{ borderColor: 'color-mix(in srgb, var(--danger) 35%, var(--border))' }}>
                      <strong style={{ color: 'var(--red-ink)' }}>Deactivate account</strong>
                      <span>
                        Your account will be set to inactive, Google access will be revoked, and you will be signed out. Anonymized merchant rules &amp; Maxie
                        feedback learnings are retained to keep improving.
                      </span>
                      <label className={s.field} style={{ marginTop: 4 }}>
                        <span>Type DELETE to confirm</span>
                        <input className={s.input} value={delTxt} onChange={e => setDelTxt(e.target.value)} placeholder="DELETE" autoComplete="off" />
                      </label>
                      {delErr && <span className={s.error}>{delErr}</span>}
                      <div style={{ display: 'flex', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className={s.btnPrimarySm}
                          style={{ background: 'var(--danger)' }}
                          disabled={delBusy || delTxt.trim().toUpperCase() !== 'DELETE'}
                          onClick={() => void deactivate()}
                        >
                          {delBusy ? 'Deactivating…' : 'Deactivate & sign out'}
                        </button>
                        <button
                          type="button"
                          className={s.btnGhost}
                          disabled={delBusy}
                          onClick={() => {
                            setDelOpen(false);
                            setDelTxt('');
                            setDelErr('');
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(view, document.body) : view;
}

/** Claude-style horizontal setting row: title + quiet helper on the left, control on the right. */
function RowItem({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className={s.setRowItem}>
      <div className={s.setRowInfo}>
        <span className={s.setRowLabel}>{title}</span>
        {hint && <span className={s.setHint}>{hint}</span>}
      </div>
      {children}
    </div>
  );
}

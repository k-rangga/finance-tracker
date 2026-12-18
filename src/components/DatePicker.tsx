import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import s from '../styles/ui.module.css';
import { IC, Icon } from './Icon';
import { parseISO, toISO } from '../lib/format';
import { useIsPhone } from '../lib/media';
import { useSwipeDown } from '../lib/gestures';

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const POP_WIDTH = 300;
const POP_EST_HEIGHT = 360;

const pad2 = (n: number) => String(n).padStart(2, '0');
const monthTitle = (d: Date) => d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const firstOfMonth = (d: Date, add = 0) => new Date(d.getFullYear(), d.getMonth() + add, 1);

const splitValue = (value: string): { date: string; hour: number; minute: number } => {
  if (!value) return { date: '', hour: 0, minute: 0 };
  const [datePart, timePart] = value.split('T');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(datePart ?? '') ? datePart : '';
  let hour = 0;
  let minute = 0;
  if (timePart) {
    const [h, m] = timePart.split(':');
    const hn = parseInt(h ?? '', 10);
    const mn = parseInt(m ?? '', 10);
    if (Number.isFinite(hn)) hour = Math.max(0, Math.min(23, hn));
    if (Number.isFinite(mn)) minute = Math.max(0, Math.min(59, mn));
  }
  return { date, hour, minute };
};

const formatDisplay = (value: string, mode: 'date' | 'datetime'): string => {
  const { date, hour, minute } = splitValue(value);
  if (!date) return '';
  const d = parseISO(date);
  if (Number.isNaN(d.getTime())) return '';
  const dateStr = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return mode === 'datetime' ? `${dateStr}, ${pad2(hour)}:${pad2(minute)}` : dateStr;
};

export type DatePickerProps = {
  /** 'YYYY-MM-DD' for `date` mode, 'YYYY-MM-DDTHH:mm' for `datetime` mode. */
  value: string;
  onChange: (next: string) => void;
  mode?: 'date' | 'datetime';
  /** Optional earliest selectable date ('YYYY-MM-DD'). */
  min?: string;
  /** Optional latest selectable date ('YYYY-MM-DD'). */
  max?: string;
  placeholder?: string;
  ariaLabel?: string;
  clearable?: boolean;
  /** Matches `s.subFilterCtrl` height in filter bars. */
  compact?: boolean;
  disabled?: boolean;
  style?: CSSProperties;
};

/** Maxie-styled single-date / date-and-time picker rendered in a portal so it never clips inside modals or cards. */
export function DatePicker({
  value,
  onChange,
  mode = 'date',
  min,
  max,
  placeholder,
  ariaLabel,
  clearable = false,
  compact = false,
  disabled = false,
  style,
}: DatePickerProps) {
  const phone = useIsPhone();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  const parsed = splitValue(value);
  const todayIso = toISO(new Date());
  const selectedIso = parsed.date;
  const fallbackDate = selectedIso ? parseISO(selectedIso) : max && max < todayIso ? parseISO(max) : min && min > todayIso ? parseISO(min) : new Date();

  const [view, setView] = useState(() => firstOfMonth(fallbackDate));
  const [hourText, setHourText] = useState(() => pad2(parsed.hour));
  const [minText, setMinText] = useState(() => pad2(parsed.minute));
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const close = useCallback(() => setOpen(false), []);
  const swipe = useSwipeDown(close);

  useEffect(() => {
    if (!open) return;
    const p = splitValue(value);
    setHourText(pad2(p.hour));
    setMinText(pad2(p.minute));
    if (p.date) setView(firstOfMonth(parseISO(p.date)));
  }, [open, value]);

  const updatePos = useCallback(() => {
    const el = triggerRef.current;
    if (!el || phone) return;
    const r = el.getBoundingClientRect();
    const popH = popRef.current?.offsetHeight || POP_EST_HEIGHT;
    const spaceBelow = window.innerHeight - r.bottom - 12;
    const spaceAbove = r.top - 12;
    const openAbove = spaceBelow < Math.min(popH, 340) && spaceAbove > spaceBelow;
    const top = openAbove ? Math.max(12, r.top - popH - 6) : Math.min(window.innerHeight - popH - 12, r.bottom + 6);
    const left = Math.max(12, Math.min(window.innerWidth - POP_WIDTH - 12, r.left));
    setPos({ top, left });
  }, [phone]);

  useLayoutEffect(() => {
    if (!open || phone) return;
    updatePos();
  }, [open, phone, updatePos]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
        triggerRef.current?.focus();
      }
    };
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || popRef.current?.contains(target)) return;
      close();
    };
    const onScrollOrResize = () => updatePos();

    // Use capture phase so Escape closes the DatePicker before an underlying Modal closes.
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onDown);
    if (!phone) {
      window.addEventListener('resize', onScrollOrResize);
      window.addEventListener('scroll', onScrollOrResize, true);
    }
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onDown);
      if (!phone) {
        window.removeEventListener('resize', onScrollOrResize);
        window.removeEventListener('scroll', onScrollOrResize, true);
      }
    };
  }, [open, phone, close, updatePos]);

  const minMonth = min ? firstOfMonth(parseISO(min)) : null;
  const maxMonth = max ? firstOfMonth(parseISO(max)) : null;
  const canBack = !minMonth || view > minMonth;
  const canFwd = !maxMonth || view < maxMonth;

  const go = (delta: number) => {
    const next = firstOfMonth(view, delta);
    if (minMonth && next < minMonth) return setView(minMonth);
    if (maxMonth && next > maxMonth) return setView(maxMonth);
    setView(next);
  };

  const emitDateTime = (dateIso: string, h: number, m: number) => {
    const clampedH = Math.max(0, Math.min(23, h));
    const clampedM = Math.max(0, Math.min(59, m));
    onChange(`${dateIso}T${pad2(clampedH)}:${pad2(clampedM)}`);
  };

  const handleDayClick = (iso: string) => {
    if (mode === 'date') {
      onChange(iso);
      close();
      return;
    }
    const h = parseInt(hourText, 10);
    const m = parseInt(minText, 10);
    emitDateTime(iso, Number.isFinite(h) ? h : parsed.hour, Number.isFinite(m) ? m : parsed.minute);
  };

  const handleTimeChange = (kind: 'hour' | 'minute', raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 2);
    if (kind === 'hour') {
      setHourText(digits);
      if (digits.length > 0 && selectedIso) {
        const n = Math.max(0, Math.min(23, parseInt(digits, 10)));
        const m = parseInt(minText, 10);
        emitDateTime(selectedIso, n, Number.isFinite(m) ? m : parsed.minute);
      }
    } else {
      setMinText(digits);
      if (digits.length > 0 && selectedIso) {
        const h = parseInt(hourText, 10);
        const n = Math.max(0, Math.min(59, parseInt(digits, 10)));
        emitDateTime(selectedIso, Number.isFinite(h) ? h : parsed.hour, n);
      }
    }
  };

  const handleTimeBlur = (kind: 'hour' | 'minute') => {
    const targetDate = selectedIso || (min && todayIso < min ? min : max && todayIso > max ? max : todayIso);
    if (kind === 'hour') {
      const n = Math.max(0, Math.min(23, parseInt(hourText, 10) || 0));
      setHourText(pad2(n));
      if (selectedIso) emitDateTime(targetDate, n, Math.max(0, Math.min(59, parseInt(minText, 10) || 0)));
    } else {
      const n = Math.max(0, Math.min(59, parseInt(minText, 10) || 0));
      setMinText(pad2(n));
      if (selectedIso) emitDateTime(targetDate, Math.max(0, Math.min(23, parseInt(hourText, 10) || 0)), n);
    }
  };

  const stepTime = (kind: 'hour' | 'minute', delta: number) => {
    const baseDate = selectedIso || (min && todayIso < min ? min : max && todayIso > max ? max : todayIso);
    let h = Math.max(0, Math.min(23, parseInt(hourText, 10) || 0));
    let m = Math.max(0, Math.min(59, parseInt(minText, 10) || 0));
    if (kind === 'hour') h = (h + delta + 24) % 24;
    else m = (m + delta + 60) % 60;
    setHourText(pad2(h));
    setMinText(pad2(m));
    emitDateTime(baseDate, h, m);
  };

  const todayDisabled = (!!min && todayIso < min) || (!!max && todayIso > max);

  const handleTodayOrNow = () => {
    if (todayDisabled) return;
    const now = new Date();
    const iso = toISO(now);
    setView(firstOfMonth(now));
    if (mode === 'date') {
      onChange(iso);
      close();
    } else {
      const h = now.getHours();
      const m = now.getMinutes();
      setHourText(pad2(h));
      setMinText(pad2(m));
      emitDateTime(iso, h, m);
    }
  };

  const lead = (view.getDay() + 6) % 7;
  const daysInMonth = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
  const cells = [
    ...Array<null>(lead).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => new Date(view.getFullYear(), view.getMonth(), i + 1)),
  ];

  const display = formatDisplay(value, mode);
  const effectivePlaceholder = placeholder ?? (mode === 'datetime' ? 'Select date & time' : 'Select date');

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel ? `${ariaLabel}: ${display || effectivePlaceholder}` : display || effectivePlaceholder}
        className={`${compact ? s.dpTriggerCompact : s.dpTrigger}`}
        style={style}
        onClick={() => setOpen(o => !o)}
      >
        <span className={display ? s.ellipsis : `${s.ellipsis} ${s.dpPlaceholder}`}>{display || effectivePlaceholder}</span>
        <Icon d={IC.calendar} size={compact ? 14 : 16} color="var(--text-muted)" style={{ flex: 'none' }} />
      </button>

      {open &&
        createPortal(
          <>
            {phone && <div className={s.dpBackdrop} aria-hidden="true" onMouseDown={close} />}
            <div
              ref={popRef}
              role="dialog"
              aria-modal={phone ? 'true' : undefined}
              aria-label={ariaLabel ?? (mode === 'datetime' ? 'Choose date and time' : 'Choose date')}
              className={s.dpPop}
              style={phone ? swipe.style : { top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
              {...(phone ? swipe.handlers : {})}
            >
              {phone && (
                <>
                  <div className={s.sheetGrab} aria-hidden="true" />
                  <div className={s.sheetHeadMobile}>
                    <span className={s.mxPopTitle}>{ariaLabel ?? (mode === 'datetime' ? 'Date and time' : 'Date')}</span>
                    <button type="button" className={s.iconBtnSm} aria-label="Close calendar" onClick={close}>
                      <Icon d={IC.close} size={16} />
                    </button>
                  </div>
                </>
              )}

              <div className={s.calHead}>
                <span className={s.calNav} style={{ minWidth: 32 }}>
                  <button type="button" aria-label="Previous month" disabled={!canBack} onClick={() => go(-1)}>
                    <Icon d={IC.chevLeft} size={16} />
                  </button>
                </span>
                <strong>{monthTitle(view)}</strong>
                <span className={s.calNav} style={{ minWidth: 32, justifyContent: 'flex-end' }}>
                  <button type="button" aria-label="Next month" disabled={!canFwd} onClick={() => go(1)}>
                    <Icon d={IC.chevRight} size={16} />
                  </button>
                </span>
              </div>

              <div className={s.dpGrid} role="grid" aria-label={monthTitle(view)}>
                {WEEKDAYS.map(w => (
                  <span key={w} className={s.calWeekday}>
                    {w}
                  </span>
                ))}
                {cells.map((d, i) => {
                  if (!d) return <span key={'x' + i} />;
                  const iso = toISO(d);
                  const off = (!!min && iso < min) || (!!max && iso > max);
                  const selected = iso === selectedIso;
                  const isToday = iso === todayIso;
                  return (
                    <span key={iso} className={s.calDay}>
                      <button
                        type="button"
                        disabled={off}
                        className={[selected && !off ? s.calDayEnd : '', isToday && !selected ? s.dpDayToday : ''].filter(Boolean).join(' ') || undefined}
                        aria-pressed={selected}
                        aria-label={d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                        onClick={() => handleDayClick(iso)}
                      >
                        {d.getDate()}
                      </button>
                    </span>
                  );
                })}
              </div>

              {mode === 'datetime' && (
                <div className={s.dpTimeBar}>
                  <span className={s.dpTimeLabel}>Time</span>
                  <div className={s.dpTimeInputs}>
                    <div className={s.dpTimeStepper}>
                      <button type="button" className={s.dpStepBtn} aria-label="Previous hour" onClick={() => stepTime('hour', -1)}>
                        <Icon d={IC.minus} size={12} />
                      </button>
                      <input
                        className={s.dpTimeBox}
                        inputMode="numeric"
                        maxLength={2}
                        aria-label="Hour"
                        value={hourText}
                        onChange={e => handleTimeChange('hour', e.target.value)}
                        onBlur={() => handleTimeBlur('hour')}
                        onFocus={e => e.currentTarget.select()}
                      />
                      <button type="button" className={s.dpStepBtn} aria-label="Next hour" onClick={() => stepTime('hour', 1)}>
                        <Icon d={IC.plus} size={12} />
                      </button>
                    </div>
                    <span className={s.dpTimeSep}>:</span>
                    <div className={s.dpTimeStepper}>
                      <button type="button" className={s.dpStepBtn} aria-label="Previous minute" onClick={() => stepTime('minute', -1)}>
                        <Icon d={IC.minus} size={12} />
                      </button>
                      <input
                        className={s.dpTimeBox}
                        inputMode="numeric"
                        maxLength={2}
                        aria-label="Minute"
                        value={minText}
                        onChange={e => handleTimeChange('minute', e.target.value)}
                        onBlur={() => handleTimeBlur('minute')}
                        onFocus={e => e.currentTarget.select()}
                      />
                      <button type="button" className={s.dpStepBtn} aria-label="Next minute" onClick={() => stepTime('minute', 1)}>
                        <Icon d={IC.plus} size={12} />
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className={s.dpFoot}>
                <button type="button" className={s.textBtnSm} disabled={todayDisabled} style={{ padding: '4px 6px' }} onClick={handleTodayOrNow}>
                  {mode === 'datetime' ? 'Now' : 'Today'}
                </button>
                <div className={s.dpFootRight}>
                  {clearable && value && (
                    <button
                      type="button"
                      className={s.textBtnSm}
                      style={{ padding: '4px 6px', color: 'var(--text-muted)' }}
                      onClick={() => {
                        onChange('');
                        close();
                      }}
                    >
                      Clear
                    </button>
                  )}
                  {mode === 'datetime' && (
                    <button type="button" className={s.btnPrimarySm} onClick={close}>
                      Done
                    </button>
                  )}
                </div>
              </div>
            </div>
          </>,
          document.body,
        )}
    </>
  );
}

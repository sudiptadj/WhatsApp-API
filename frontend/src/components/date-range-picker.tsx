'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Clock, X } from 'lucide-react';

export type DateRangePreset =
  | 'today'
  | 'yesterday'
  | 'last_7_days'
  | 'last_15_days'
  | 'last_30_days'
  | 'this_month'
  | 'last_month'
  | 'all_time'
  | 'custom';

export interface DateRangeValue {
  preset: DateRangePreset;
  label: string;
  /** Inclusive local start timestamp (ISO string), or null for All time */
  from: string | null;
  /** Inclusive local end timestamp (ISO string), or null for All time */
  to: string | null;
  /** Inclusive YYYY-MM-DD in local time for calendar/bucket alignment */
  fromDate: string | null;
  toDate: string | null;
}

const PRESETS: Array<{ key: DateRangePreset; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'last_7_days', label: 'Last 7 days' },
  { key: 'last_15_days', label: 'Last 15 days' },
  { key: 'last_30_days', label: 'Last 30 days' },
  { key: 'this_month', label: 'This month' },
  { key: 'last_month', label: 'Last month' },
  { key: 'all_time', label: 'All time' },
  { key: 'custom', label: 'Custom range' },
];

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

function endOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
}

function toLocalYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatShortDate(d: Date): string {
  return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
}

function parseLocalYmd(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

export function createDateRangePreset(preset: Exclude<DateRangePreset, 'custom'> = 'last_15_days'): DateRangeValue {
  const now = new Date();
  const today = startOfDay(now);

  if (preset === 'all_time') {
    return {
      preset: 'all_time',
      label: 'All time',
      from: null,
      to: null,
      fromDate: null,
      toDate: null,
    };
  }

  let start = today;
  let end = today;

  switch (preset) {
    case 'today':
      start = today;
      end = today;
      break;
    case 'yesterday': {
      const y = new Date(today);
      y.setDate(y.getDate() - 1);
      start = y;
      end = y;
      break;
    }
    case 'last_7_days': {
      const s = new Date(today);
      s.setDate(s.getDate() - 6);
      start = s;
      end = today;
      break;
    }
    case 'last_15_days': {
      const s = new Date(today);
      s.setDate(s.getDate() - 14);
      start = s;
      end = today;
      break;
    }
    case 'last_30_days': {
      const s = new Date(today);
      s.setDate(s.getDate() - 29);
      start = s;
      end = today;
      break;
    }
    case 'this_month':
      start = new Date(today.getFullYear(), today.getMonth(), 1);
      end = today;
      break;
    case 'last_month':
      start = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      end = new Date(today.getFullYear(), today.getMonth(), 0);
      break;
  }

  const label = PRESETS.find((p) => p.key === preset)?.label || 'Last 15 days';
  return {
    preset,
    label,
    from: startOfDay(start).toISOString(),
    to: endOfDay(end).toISOString(),
    fromDate: toLocalYmd(start),
    toDate: toLocalYmd(end),
  };
}

export function DateRangePicker({
  value,
  onChange,
  align = 'right',
}: {
  value: DateRangeValue;
  onChange: (next: DateRangeValue) => void;
  align?: 'left' | 'right';
}) {
  const [open, setOpen] = useState(false);
  const [showCalendar, setShowCalendar] = useState(value.preset === 'custom');
  const [viewMonth, setViewMonth] = useState(() => {
    const base = value.toDate ? parseLocalYmd(value.toDate) : new Date();
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });
  const [draftStart, setDraftStart] = useState<string | null>(value.fromDate);
  const [draftEnd, setDraftEnd] = useState<string | null>(value.toDate);
  const [hoverYmd, setHoverYmd] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setDraftStart(value.fromDate);
    setDraftEnd(value.toDate);
  }, [value.fromDate, value.toDate]);

  useEffect(() => {
    if (!open) return;
    const onDocMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const todayYmd = useMemo(() => toLocalYmd(new Date()), []);
  const currentMonthStart = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  }, []);

  const canGoNext =
    viewMonth.getFullYear() < currentMonthStart.getFullYear() ||
    (viewMonth.getFullYear() === currentMonthStart.getFullYear() &&
      viewMonth.getMonth() < currentMonthStart.getMonth());

  const calendarCells = useMemo(() => {
    const year = viewMonth.getFullYear();
    const month = viewMonth.getMonth();
    const firstOfMonth = new Date(year, month, 1);
    // Monday = 0 ... Sunday = 6
    const offset = (firstOfMonth.getDay() + 6) % 7;
    const gridStart = new Date(year, month, 1 - offset);
    const cells: Array<{ date: Date; ymd: string; inCurrentMonth: boolean; disabled: boolean }> = [];
    for (let i = 0; i < 42; i += 1) {
      const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      const ymd = toLocalYmd(d);
      cells.push({
        date: d,
        ymd,
        inCurrentMonth: d.getMonth() === month,
        disabled: ymd > todayYmd,
      });
    }
    return cells;
  }, [viewMonth, todayYmd]);

  const handlePresetClick = (preset: DateRangePreset) => {
    if (preset === 'custom') {
      setShowCalendar(true);
      if (value.toDate) {
        const d = parseLocalYmd(value.toDate);
        setViewMonth(new Date(d.getFullYear(), d.getMonth(), 1));
      }
      return;
    }
    setShowCalendar(false);
    onChange(createDateRangePreset(preset));
    setOpen(false);
  };

  const handleDayClick = (ymd: string, disabled: boolean) => {
    if (disabled) return;
    if (!draftStart || (draftStart && draftEnd)) {
      setDraftStart(ymd);
      setDraftEnd(null);
      setHoverYmd(null);
      return;
    }

    const startYmd = ymd < draftStart ? ymd : draftStart;
    const endYmd = ymd < draftStart ? draftStart : ymd;
    const startObj = parseLocalYmd(startYmd);
    const endObj = parseLocalYmd(endYmd);
    setDraftStart(startYmd);
    setDraftEnd(endYmd);
    onChange({
      preset: 'custom',
      label:
        startYmd === endYmd
          ? formatShortDate(startObj)
          : `${formatShortDate(startObj)} – ${formatShortDate(endObj)}`,
      from: startOfDay(startObj).toISOString(),
      to: endOfDay(endObj).toISOString(),
      fromDate: startYmd,
      toDate: endYmd,
    });
    setOpen(false);
  };

  const activeStart = draftStart;
  const activeEnd = draftEnd ?? (draftStart && hoverYmd && ! (hoverYmd > todayYmd) ? hoverYmd : draftStart);
  const rangeMin = activeStart && activeEnd ? (activeStart <= activeEnd ? activeStart : activeEnd) : null;
  const rangeMax = activeStart && activeEnd ? (activeStart <= activeEnd ? activeEnd : activeStart) : null;

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => {
          setOpen((prev) => {
            const next = !prev;
            if (next) setShowCalendar(value.preset === 'custom');
            return next;
          });
        }}
        className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card-2)] px-3.5 py-2 text-xs font-semibold text-[var(--fg)] transition hover:border-blue-500/50"
      >
        <Calendar className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
        <span>{value.label}</span>
        {open ? (
          <ChevronUp className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
        )}
      </button>

      {open && (
        <div
          className={`fixed left-1/2 top-16 z-50 flex max-h-[82dvh] w-[min(94vw,20rem)] -translate-x-1/2 flex-col overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-2xl sm:absolute sm:top-full sm:mt-2 sm:w-auto sm:translate-x-0 sm:flex-row sm:overflow-hidden ${
            align === 'left' ? 'sm:left-0 sm:right-auto' : 'sm:left-auto sm:right-0'
          }`}
        >
          {/* Presets List */}
          <div className="w-full space-y-0.5 p-2 sm:w-44">
            {PRESETS.map((p) => {
              const isSelected =
                p.key === 'custom' ? showCalendar || value.preset === 'custom' : value.preset === p.key && !showCalendar;
              return (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => handlePresetClick(p.key)}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-semibold transition ${
                    isSelected
                      ? 'bg-blue-500/15 text-blue-400'
                      : 'text-[var(--fg)] hover:bg-[var(--card-2)]'
                  }`}
                >
                  <span>{p.label}</span>
                  {isSelected && <Check className="h-3.5 w-3.5 text-blue-400" />}
                </button>
              );
            })}
          </div>

          {/* Interactive Month Range Calendar (shown on Custom range) */}
          {showCalendar && (
            <div className="w-full border-t border-[var(--border)] p-3.5 sm:w-72 sm:border-l sm:border-t-0">
              <div className="mb-3 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() =>
                    setViewMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1))
                  }
                  className="rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--card-2)] hover:text-[var(--fg)]"
                  aria-label="Previous month"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="text-xs font-bold text-[var(--fg)]">
                  {MONTHS_SHORT[viewMonth.getMonth()]} {viewMonth.getFullYear()}
                </span>
                <button
                  type="button"
                  disabled={!canGoNext}
                  onClick={() => {
                    if (!canGoNext) return;
                    setViewMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1));
                  }}
                  className="rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--card-2)] hover:text-[var(--fg)] disabled:opacity-25"
                  aria-label="Next month"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              <div className="mb-2 grid grid-cols-7 border-t border-[var(--border)] pt-2 text-center text-[11px] font-semibold text-[var(--fg-muted)]">
                {WEEKDAYS.map((w) => (
                  <div key={w}>{w}</div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-y-1">
                {calendarCells.map((cell) => {
                  const isStart = Boolean(rangeMin && cell.ymd === rangeMin);
                  const isEnd = Boolean(rangeMax && cell.ymd === rangeMax);
                  const inBetween = Boolean(rangeMin && rangeMax && cell.ymd > rangeMin && cell.ymd < rangeMax);
                  const isEdge = isStart || isEnd;

                  return (
                    <div
                      key={cell.ymd}
                      onMouseEnter={() => {
                        if (draftStart && !draftEnd && !cell.disabled) setHoverYmd(cell.ymd);
                      }}
                      className={`relative flex h-9 items-center justify-center ${
                        inBetween ? 'bg-blue-500/20' : ''
                      } ${isStart && rangeMax && rangeMin !== rangeMax ? 'rounded-l-full bg-blue-500/20' : ''} ${
                        isEnd && rangeMin && rangeMin !== rangeMax ? 'rounded-r-full bg-blue-500/20' : ''
                      }`}
                    >
                      <button
                        type="button"
                        disabled={cell.disabled}
                        onClick={() => handleDayClick(cell.ymd, cell.disabled)}
                        className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold transition ${
                          isEdge
                            ? 'bg-blue-600 text-white font-bold shadow-sm'
                            : cell.disabled
                              ? 'bg-[var(--card-2)]/70 text-[var(--fg-muted)]/35 cursor-not-allowed'
                              : inBetween
                                ? 'text-[var(--fg)] hover:bg-blue-500/30'
                                : cell.inCurrentMonth
                                  ? 'text-[var(--fg)] hover:bg-[var(--card-2)]'
                                  : 'text-[var(--fg-muted)]/60 hover:bg-[var(--card-2)]'
                        }`}
                      >
                        {cell.date.getDate()}
                      </button>
                    </div>
                  );
                })}
              </div>

              <p className="mt-2.5 text-center text-[10px] text-[var(--fg-muted)]">
                {draftStart && !draftEnd
                  ? 'Select end date to apply range'
                  : 'Click start date, then end date'}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Interactive Single Date & Time Schedule Picker matching the CRM calendar design.
 * Stores / emits an ISO UTC string (or '' for "Send immediately").
 */
export function ScheduleCalendarPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (nextIso: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const initialDate = useMemo(() => {
    if (value) {
      const parsed = new Date(value);
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
    const def = new Date(Date.now() + 60 * 60_000);
    def.setMinutes(Math.ceil(def.getMinutes() / 15) * 15, 0, 0);
    return def;
  }, [value]);

  const [selectedYmd, setSelectedYmd] = useState<string>(() => toLocalYmd(initialDate));
  const [viewMonth, setViewMonth] = useState<Date>(() => {
    return new Date(initialDate.getFullYear(), initialDate.getMonth(), 1);
  });
  const [hour12, setHour12] = useState<number>(() => {
    const h = initialDate.getHours() % 12;
    return h === 0 ? 12 : h;
  });
  const [minute, setMinute] = useState<number>(() => {
    const mins = initialDate.getMinutes();
    return [0, 15, 30, 45].reduce((prev, curr) =>
      Math.abs(curr - mins) < Math.abs(prev - mins) ? curr : prev,
    );
  });
  const [ampm, setAmpm] = useState<'AM' | 'PM'>(() =>
    initialDate.getHours() >= 12 ? 'PM' : 'AM',
  );

  useEffect(() => {
    if (!value) return;
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return;
    setSelectedYmd(toLocalYmd(parsed));
    setViewMonth(new Date(parsed.getFullYear(), parsed.getMonth(), 1));
    const h = parsed.getHours() % 12;
    setHour12(h === 0 ? 12 : h);
    setMinute(parsed.getMinutes());
    setAmpm(parsed.getHours() >= 12 ? 'PM' : 'AM');
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const onDocMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const todayYmd = useMemo(() => toLocalYmd(new Date()), []);
  const currentMonthStart = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  }, []);

  const canGoPrev =
    viewMonth.getFullYear() > currentMonthStart.getFullYear() ||
    (viewMonth.getFullYear() === currentMonthStart.getFullYear() &&
      viewMonth.getMonth() > currentMonthStart.getMonth());

  const calendarCells = useMemo(() => {
    const year = viewMonth.getFullYear();
    const month = viewMonth.getMonth();
    const firstOfMonth = new Date(year, month, 1);
    const offset = (firstOfMonth.getDay() + 6) % 7;
    const gridStart = new Date(year, month, 1 - offset);
    const cells: Array<{ date: Date; ymd: string; inCurrentMonth: boolean; disabled: boolean }> = [];
    for (let i = 0; i < 42; i += 1) {
      const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      const ymd = toLocalYmd(d);
      cells.push({
        date: d,
        ymd,
        inCurrentMonth: d.getMonth() === month,
        disabled: ymd < todayYmd,
      });
    }
    return cells;
  }, [viewMonth, todayYmd]);

  const emitDateTime = (ymd: string, h12: number, min: number, meridiem: 'AM' | 'PM') => {
    const base = parseLocalYmd(ymd);
    let h24 = h12 % 12;
    if (meridiem === 'PM') h24 += 12;
    base.setHours(h24, min, 0, 0);
    onChange(base.toISOString());
  };

  const applyQuick = (offsetMs: number, fixedHour?: number) => {
    const target = new Date(Date.now() + offsetMs);
    if (typeof fixedHour === 'number') {
      target.setHours(fixedHour, 0, 0, 0);
    } else {
      target.setSeconds(0, 0);
    }
    onChange(target.toISOString());
    setOpen(false);
  };

  const displayLabel = useMemo(() => {
    if (!value) return 'Send immediately (No schedule)';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return 'Pick date & time';
    const timeStr = d.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
    return `${formatShortDate(d)} · ${timeStr}`;
  }, [value]);

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen((p) => !p)}
          className={`flex flex-1 items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left text-xs font-semibold transition ${
            value
              ? 'border-blue-500/60 bg-blue-500/10 text-blue-600 dark:text-blue-400'
              : 'mk-input text-[var(--fg)] hover:border-blue-500/50'
          }`}
        >
          <span className="inline-flex min-w-0 items-center gap-2 truncate">
            <Calendar className="h-4 w-4 shrink-0 text-blue-500" />
            <span className="truncate">{displayLabel}</span>
          </span>
          {open ? <ChevronUp className="h-4 w-4 shrink-0" /> : <ChevronDown className="h-4 w-4 shrink-0" />}
        </button>
        {value && (
          <button
            type="button"
            onClick={() => {
              onChange('');
              setOpen(false);
            }}
            title="Clear schedule (Send immediately)"
            className="mk-card-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--fg-muted)] hover:text-red-400"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {open && (
        <div className="mt-2 flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-2xl sm:flex-row">
          {/* Quick Presets */}
          <div className="w-full space-y-1 border-b border-[var(--border)] p-2.5 sm:w-44 sm:border-b-0 sm:border-r">
            <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[var(--fg-muted)]">
              Quick Schedule
            </p>
            <button
              type="button"
              onClick={() => {
                onChange('');
                setOpen(false);
              }}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-semibold transition ${
                !value
                  ? 'bg-blue-500/15 text-blue-500'
                  : 'text-[var(--fg)] hover:bg-[var(--card-2)]'
              }`}
            >
              <span>Send Now</span>
              {!value && <Check className="h-3.5 w-3.5 text-blue-500" />}
            </button>
            <button
              type="button"
              onClick={() => applyQuick(60 * 60_000)}
              className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-semibold text-[var(--fg)] hover:bg-[var(--card-2)]"
            >
              <span>In 1 Hour</span>
            </button>
            <button
              type="button"
              onClick={() => applyQuick(86_400_000, 10)}
              className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-semibold text-[var(--fg)] hover:bg-[var(--card-2)]"
            >
              <span>Tomorrow 10 AM</span>
            </button>
            <button
              type="button"
              onClick={() => applyQuick(86_400_000, 17)}
              className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-semibold text-[var(--fg)] hover:bg-[var(--card-2)]"
            >
              <span>Tomorrow 5 PM</span>
            </button>
          </div>

          {/* Interactive Calendar + Time Selector */}
          <div className="flex-1 p-3.5">
            <div className="mb-3 flex items-center justify-between">
              <button
                type="button"
                disabled={!canGoPrev}
                onClick={() => {
                  if (!canGoPrev) return;
                  setViewMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1));
                }}
                className="rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--card-2)] hover:text-[var(--fg)] disabled:opacity-25"
                aria-label="Previous month"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="text-xs font-bold text-[var(--fg)]">
                {MONTHS_SHORT[viewMonth.getMonth()]} {viewMonth.getFullYear()}
              </span>
              <button
                type="button"
                onClick={() =>
                  setViewMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1))
                }
                className="rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--card-2)] hover:text-[var(--fg)]"
                aria-label="Next month"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-2 grid grid-cols-7 border-t border-[var(--border)] pt-2 text-center text-[11px] font-semibold text-[var(--fg-muted)]">
              {WEEKDAYS.map((w) => (
                <div key={w}>{w}</div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-y-1">
              {calendarCells.map((cell) => {
                const isSelected = selectedYmd === cell.ymd && Boolean(value);
                const isToday = cell.ymd === todayYmd;

                return (
                  <div key={cell.ymd} className="flex h-8 items-center justify-center">
                    <button
                      type="button"
                      disabled={cell.disabled}
                      onClick={() => {
                        setSelectedYmd(cell.ymd);
                        emitDateTime(cell.ymd, hour12, minute, ampm);
                      }}
                      className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold transition ${
                        isSelected
                          ? 'bg-blue-600 text-white font-bold shadow-sm'
                          : cell.disabled
                            ? 'text-[var(--fg-muted)]/35 cursor-not-allowed'
                            : isToday
                              ? 'border border-blue-500 text-blue-500 font-bold hover:bg-blue-500/15'
                              : cell.inCurrentMonth
                                ? 'text-[var(--fg)] hover:bg-[var(--card-2)]'
                                : 'text-[var(--fg-muted)]/60 hover:bg-[var(--card-2)]'
                      }`}
                    >
                      {cell.date.getDate()}
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Time Controls */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[var(--fg-muted)]">
                <Clock className="h-3.5 w-3.5 text-blue-500" /> Time
              </span>
              <div className="flex items-center gap-1.5">
                <select
                  value={hour12}
                  onChange={(e) => {
                    const nextH = Number(e.target.value);
                    setHour12(nextH);
                    emitDateTime(selectedYmd, nextH, minute, ampm);
                  }}
                  className="mk-input rounded-lg px-2 py-1 text-xs font-bold"
                >
                  {[12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, '0')}
                    </option>
                  ))}
                </select>
                <span className="text-xs font-bold">:</span>
                <select
                  value={minute}
                  onChange={(e) => {
                    const nextM = Number(e.target.value);
                    setMinute(nextM);
                    emitDateTime(selectedYmd, hour12, nextM, ampm);
                  }}
                  className="mk-input rounded-lg px-2 py-1 text-xs font-bold"
                >
                  {[0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55].map((m) => (
                    <option key={m} value={m}>
                      {String(m).padStart(2, '0')}
                    </option>
                  ))}
                </select>
                <div className="flex rounded-lg border border-[var(--border)] bg-[var(--card-2)] p-0.5 text-[11px] font-bold">
                  {(['AM', 'PM'] as const).map((mer) => (
                    <button
                      key={mer}
                      type="button"
                      onClick={() => {
                        setAmpm(mer);
                        emitDateTime(selectedYmd, hour12, minute, mer);
                      }}
                      className={`rounded-md px-2 py-0.5 transition ${
                        ampm === mer
                          ? 'bg-blue-600 text-white'
                          : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                      }`}
                    >
                      {mer}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    emitDateTime(selectedYmd, hour12, minute, ampm);
                    setOpen(false);
                  }}
                  className="rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-blue-700"
                >
                  Apply
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

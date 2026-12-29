import type { CalendarConfig, LeaveRequest, PauseLog, SupportedTimezone } from './types.ts';

/**
 * Formats a UTC ISO timestamp in Africa/Cairo or Asia/Dubai using IANA Intl rules (NEVER fixed hour offsets).
 */
export function formatInTimezone(
  utcIso: string | null | undefined,
  timezone: SupportedTimezone = 'Africa/Cairo',
  locale: 'ar' | 'en' = 'ar',
): string {
  if (!utcIso) return locale === 'ar' ? 'غير محدد' : 'Not set';
  const date = new Date(utcIso);
  if (Number.isNaN(date.getTime())) return locale === 'ar' ? 'تاريخ غير صالح' : 'Invalid date';
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

/**
 * Extracts YYYY-MM-DD in the specified IANA timezone.
 */
export function toDateYmdInTimezone(utcIso: string, timezone: SupportedTimezone = 'Africa/Cairo'): string {
  const date = new Date(utcIso);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

export function getDayOfWeekFromYmd(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
}

export function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Checks whether a YYYY-MM-DD date is a valid workday for the project (and optionally for a specific user).
 * Default Mawthoq execution schedule: Tue(2), Wed(3), Thu(4), Fri(5), Sat(6); Sun(0) & Mon(1) off.
 */
export function isWorkday(
  dateYmd: string,
  calendar: CalendarConfig,
  userLeaves: LeaveRequest[] = [],
  userId?: string,
  userWorkdaysOverride?: number[] | null,
): boolean {
  // Check user-specific approved leave first
  if (userId) {
    const onLeave = userLeaves.some(
      (l) =>
        l.userId === userId &&
        l.status === 'approved' &&
        dateYmd >= l.startDate &&
        dateYmd <= l.endDate,
    );
    if (onLeave) return false;
  }

  // Check explicit exceptions (user exception takes precedence over project exception)
  if (userId) {
    const userEx = calendar.exceptions.find((e) => e.dateYmd === dateYmd && e.userId === userId);
    if (userEx) return userEx.isWorkday;
  }
  const projectEx = calendar.exceptions.find((e) => e.dateYmd === dateYmd && e.userId === null);
  if (projectEx) return projectEx.isWorkday;

  // Check official holidays
  if (calendar.holidays.some((h) => h.dateYmd === dateYmd)) {
    return false;
  }

  const dow = getDayOfWeekFromYmd(dateYmd);
  const effectiveWorkdays = userWorkdaysOverride && userWorkdaysOverride.length > 0 ? userWorkdaysOverride : calendar.workdays;
  return effectiveWorkdays.includes(dow);
}

export function getNextWorkdayYmd(
  startYmd: string,
  calendar: CalendarConfig,
  includeStartIfWorkday = true,
): string {
  let cursor = includeStartIfWorkday ? startYmd : addDaysYmd(startYmd, 1);
  for (let i = 0; i < 60; i++) {
    if (isWorkday(cursor, calendar)) return cursor;
    cursor = addDaysYmd(cursor, 1);
  }
  return cursor;
}

export function countWorkdaysInRange(
  startYmd: string,
  endYmd: string,
  calendar: CalendarConfig,
): number {
  if (endYmd < startYmd) return 0;
  let count = 0;
  let cursor = startYmd;
  let safety = 0;
  while (cursor <= endYmd && safety < 400) {
    if (isWorkday(cursor, calendar)) count++;
    cursor = addDaysYmd(cursor, 1);
    safety++;
  }
  return count;
}

/**
 * Evaluates an incoming request timestamp against the Mawthoq project calendar.
 * Accepts requests anytime; if sent during off-days, records real UTC time, computes the next
 * eligible workday SLA start, and generates a bilingual notice for Mawthoq.
 */
export function evaluateIncomingRequestTiming(
  requestUtcIso: string,
  clientDueUtcIso: string,
  calendar: CalendarConfig,
  timezone: SupportedTimezone = 'Africa/Cairo',
): {
  isOffTime: boolean;
  requestDateYmd: string;
  nextWorkdayYmd: string;
  slaEffectiveStartUtc: string;
  hasDeadlineConflict: boolean;
  noticeAr: string | null;
  noticeEn: string | null;
} {
  const requestDateYmd = toDateYmdInTimezone(requestUtcIso, timezone);
  const workToday = isWorkday(requestDateYmd, calendar);

  if (workToday) {
    const dueMs = Date.parse(clientDueUtcIso);
    const reqMs = Date.parse(requestUtcIso);
    return {
      isOffTime: false,
      requestDateYmd,
      nextWorkdayYmd: requestDateYmd,
      slaEffectiveStartUtc: requestUtcIso,
      hasDeadlineConflict: !Number.isNaN(dueMs) && dueMs < reqMs,
      noticeAr: null,
      noticeEn: null,
    };
  }

  const nextWorkdayYmd = getNextWorkdayYmd(requestDateYmd, calendar, false);
  // Effective SLA starts at shiftStart on the next eligible workday (approx UTC converted cleanly via Cairo/Dubai offset at that date)
  const [sh, sm] = (calendar.shiftStart || '10:00').split(':').map(Number);
  const approxStart = localYmdTimeToUtcIso(nextWorkdayYmd, sh || 10, sm || 0, timezone);
  const dueMs = Date.parse(clientDueUtcIso);
  const startMs = Date.parse(approxStart);
  const hasDeadlineConflict = !Number.isNaN(dueMs) && dueMs < startMs;

  return {
    isOffTime: true,
    requestDateYmd,
    nextWorkdayYmd,
    slaEffectiveStartUtc: approxStart,
    hasDeadlineConflict,
    noticeAr: `تم استلام الطلب في يوم إجازة (${requestDateYmd}). يبدأ التنفيذ العادي في أول دوام متاح: ${nextWorkdayYmd} الساعة ${calendar.shiftStart}.`,
    noticeEn: `Request received on a non-working day (${requestDateYmd}). Standard execution SLA starts on the next available workday: ${nextWorkdayYmd} at ${calendar.shiftStart}.`,
  };
}

/**
 * Converts a local date+time in an IANA timezone to exact UTC ISO without fixed-offset assumptions.
 */
export function localYmdTimeToUtcIso(
  ymd: string,
  hour: number,
  minute: number,
  timezone: SupportedTimezone,
): string {
  const [y, m, d] = ymd.split('-').map(Number);
  // Initial guess in UTC
  let guess = Date.UTC(y, m - 1, d, hour, minute, 0);
  // Two-pass convergence to resolve DST accurately
  for (let i = 0; i < 2; i++) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(guess));
    const py = Number(parts.find((p) => p.type === 'year')?.value ?? y);
    const pm = Number(parts.find((p) => p.type === 'month')?.value ?? m);
    const pd = Number(parts.find((p) => p.type === 'day')?.value ?? d);
    const ph = Number(parts.find((p) => p.type === 'hour')?.value ?? hour) % 24;
    const pmin = Number(parts.find((p) => p.type === 'minute')?.value ?? minute);
    const observedUtc = Date.UTC(py, pm - 1, pd, ph, pmin, 0);
    const desiredUtc = Date.UTC(y, m - 1, d, hour, minute, 0);
    guess += desiredUtc - observedUtc;
  }
  return new Date(guess).toISOString();
}

/**
 * Computes justified pause minutes and checks operational delay excluding off-days and justified wait periods.
 */
export function computeOperationalSlaMetrics(params: {
  slaEffectiveStartUtc: string;
  clientDueDateUtc: string;
  completedAtUtc: string | null;
  pauseLogs: PauseLog[];
  calendar: CalendarConfig;
  nowUtcIso?: string;
  timezone?: SupportedTimezone;
}): {
  justifiedWaitMinutes: number;
  effectiveDueUtc: string;
  isOperationallyDelayed: boolean;
  exceededOriginalClientDue: boolean;
} {
  const nowIso = params.nowUtcIso ?? new Date().toISOString();
  const refEndMs = params.completedAtUtc ? Date.parse(params.completedAtUtc) : Date.parse(nowIso);
  const dueMs = Date.parse(params.clientDueDateUtc);
  const tz = params.timezone ?? 'Africa/Cairo';

  let justifiedWaitMs = 0;
  for (const p of params.pauseLogs) {
    if (!p.justifiedWait) continue;
    const pStart = Date.parse(p.pausedAt);
    const pEnd = p.resumedAt ? Date.parse(p.resumedAt) : refEndMs;
    if (!Number.isNaN(pStart) && !Number.isNaN(pEnd) && pEnd > pStart) {
      justifiedWaitMs += pEnd - pStart;
    }
  }

  // Count non-working days between SLA effective start and original client due date
  const startYmd = toDateYmdInTimezone(params.slaEffectiveStartUtc, tz);
  const dueYmd = toDateYmdInTimezone(params.clientDueDateUtc, tz);
  let nonWorkDays = 0;
  if (dueYmd >= startYmd) {
    let cursor = startYmd;
    let guard = 0;
    while (cursor <= dueYmd && guard < 180) {
      if (!isWorkday(cursor, params.calendar)) nonWorkDays++;
      cursor = addDaysYmd(cursor, 1);
      guard++;
    }
  }

  const effectiveDueMs = dueMs + justifiedWaitMs + nonWorkDays * 24 * 60 * 60 * 1000;
  return {
    justifiedWaitMinutes: Math.round(justifiedWaitMs / 60000),
    effectiveDueUtc: new Date(effectiveDueMs).toISOString(),
    isOperationallyDelayed: refEndMs > effectiveDueMs,
    exceededOriginalClientDue: refEndMs > dueMs,
  };
}

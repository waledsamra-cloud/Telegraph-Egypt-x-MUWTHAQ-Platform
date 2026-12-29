import {
  addDaysYmd,
  countWorkdaysInRange,
  getDayOfWeekFromYmd,
  isWorkday,
  toDateYmdInTimezone,
} from './calendar.ts';
import type {
  CalendarConfig,
  ExtraProductionRequest,
  KpiReport,
  LeaveRequest,
  MonthlyTarget,
  ProductionOrder,
  ReportType,
  Script,
  SupportedTimezone,
  UserAccount,
  WeeklyAllocation,
} from './types.ts';

export interface MonthWeekRange {
  weekIndex: number;
  weekStartYmd: string; // Clamped to month start
  weekEndYmd: string; // Clamped to month end
  fullWeekStartYmd: string; // Actual Monday
  fullWeekEndYmd: string; // Actual Sunday
  workdayCount: number;
}

/**
 * Generates Monday-to-Sunday weeks intersecting a given YYYY-MM month, including partial weeks.
 */
export function buildMondayToSundayWeeks(
  monthKey: string,
  calendar: CalendarConfig,
): MonthWeekRange[] {
  const [y, m] = monthKey.split('-').map(Number);
  const firstYmd = `${y}-${String(m).padStart(2, '0')}-01`;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lastYmd = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

  // Find Monday of the week containing firstYmd (JS getUTCDay: Sun=0, Mon=1..Sat=6)
  const firstDow = getDayOfWeekFromYmd(firstYmd);
  const offsetToMonday = firstDow === 0 ? -6 : 1 - firstDow;
  let mondayYmd = addDaysYmd(firstYmd, offsetToMonday);

  const weeks: MonthWeekRange[] = [];
  let idx = 1;
  while (mondayYmd <= lastYmd && idx <= 6) {
    const sundayYmd = addDaysYmd(mondayYmd, 6);
    const clampedStart = mondayYmd < firstYmd ? firstYmd : mondayYmd;
    const clampedEnd = sundayYmd > lastYmd ? lastYmd : sundayYmd;
    const workdayCount = countWorkdaysInRange(clampedStart, clampedEnd, calendar);
    weeks.push({
      weekIndex: idx,
      weekStartYmd: clampedStart,
      weekEndYmd: clampedEnd,
      fullWeekStartYmd: mondayYmd,
      fullWeekEndYmd: sundayYmd,
      workdayCount,
    });
    mondayYmd = addDaysYmd(mondayYmd, 7);
    idx++;
  }
  return weeks;
}

/**
 * Allocates an integer monthly target across Monday-to-Sunday weeks proportionally by actual workdays
 * using the Largest Remainder Method (Hamilton method). Guarantees exact sum == monthlyTarget.
 * Guards against zero total workdays without dividing by zero.
 */
export function allocateMonthlyTarget(
  monthKey: string,
  monthlyTarget: number,
  calendar: CalendarConfig,
): {
  requiresManualDistribution: boolean;
  warningAr: string | null;
  warningEn: string | null;
  allocations: WeeklyAllocation[];
} {
  if (!Number.isInteger(monthlyTarget) || monthlyTarget < 0) {
    throw new Error('Monthly target must be a non-negative integer.');
  }
  const weeks = buildMondayToSundayWeeks(monthKey, calendar);
  const totalWorkdays = weeks.reduce((sum, w) => sum + w.workdayCount, 0);

  if (totalWorkdays === 0) {
    return {
      requiresManualDistribution: true,
      warningAr: 'لا توجد أيام عمل فعلية في هذا الشهر. يرجى إدخال توزيع الأسابيع يدويًا بدل القسمة على صفر.',
      warningEn: 'No active workdays found in this month. Please enter manual weekly distribution instead of dividing by zero.',
      allocations: weeks.map((w) => ({
        ...w,
        targetCount: 0,
      })),
    };
  }

  const raw = weeks.map((w) => {
    const exact = (monthlyTarget * w.workdayCount) / totalWorkdays;
    const floorVal = Math.floor(exact);
    return {
      week: w,
      floorVal,
      remainder: exact - floorVal,
    };
  });

  const floorSum = raw.reduce((s, r) => s + r.floorVal, 0);
  let remaining = monthlyTarget - floorSum;

  // Sort copy by largest remainder descending, tie-breaking by higher workdayCount then earlier weekIndex
  const sortedIndices = raw
    .map((r, i) => ({ i, remainder: r.remainder, workdays: r.week.workdayCount }))
    .sort((a, b) => {
      if (Math.abs(b.remainder - a.remainder) > 1e-12) return b.remainder - a.remainder;
      if (b.workdays !== a.workdays) return b.workdays - a.workdays;
      return a.i - b.i;
    });

  const counts = raw.map((r) => r.floorVal);
  for (let k = 0; k < sortedIndices.length && remaining > 0; k++) {
    counts[sortedIndices[k].i] += 1;
    remaining--;
  }

  return {
    requiresManualDistribution: false,
    warningAr: null,
    warningEn: null,
    allocations: weeks.map((w, i) => ({
      ...w,
      targetCount: counts[i],
    })),
  };
}

export function validateManualWeeklyOverride(
  monthlyTarget: number,
  weeklyCounts: number[],
): { valid: boolean; errorAr?: string; errorEn?: string } {
  if (!Number.isInteger(monthlyTarget) || monthlyTarget < 0) {
    return {
      valid: false,
      errorAr: 'المستهدف الشهري يجب أن يكون عددًا صحيحًا غير سالب.',
      errorEn: 'Monthly target must be a non-negative integer.',
    };
  }
  for (const c of weeklyCounts) {
    if (!Number.isInteger(c) || c < 0) {
      return {
        valid: false,
        errorAr: 'لا يسمح بأعداد سالبة أو كسور في توزيع الأسابيع.',
        errorEn: 'Negative or fractional numbers are not allowed in weekly distribution.',
      };
    }
  }
  const sum = weeklyCounts.reduce((a, b) => a + b, 0);
  if (sum !== monthlyTarget) {
    return {
      valid: false,
      errorAr: `مجموع الأسابيع (${sum}) يجب أن يساوي المستهدف الشهري (${monthlyTarget}).`,
      errorEn: `Weekly sum (${sum}) must equal monthly target (${monthlyTarget}).`,
    };
  }
  return { valid: true };
}

/**
 * Official Script KPI counting rule (§4 & §9):
 * - Locally produced Telegraph scripts ONLY (never ready Mawthoq external scripts).
 * - Counts ONCE upon first official delivery (`firstDeliveredAt != null`).
 * - Excluded if `status === 'final_rejected'`.
 * - Publishing, comments, and revisions NEVER add a new item.
 */
export function isCountableScriptForKpi(script: Script): boolean {
  if (script.sourceType !== 'telegraph_internal') return false;
  if (!script.firstDeliveredAt) return false;
  if (script.status === 'final_rejected') return false;
  return true;
}

/**
 * Official Video/Production KPI counting rule (§6, §7, §9):
 * - Counts ONCE upon first official delivery by Mosallam (`firstOfficialDeliveredAt != null`).
 * - Upload alone does NOT count.
 * - Excluded if `status === 'final_rejected'`.
 * - Extra production counts ONLY if its linked ExtraProductionRequest completed Fouda -> Walid -> Mawthoq approvals AND was actually delivered.
 * - Revisions (V2+) and publishing NEVER add duplicate deliverables.
 */
export function isCountableProductionForKpi(
  order: ProductionOrder,
  extraRequests: ExtraProductionRequest[],
): boolean {
  if (!order.firstOfficialDeliveredAt) return false;
  if (order.status === 'final_rejected') return false;
  if (order.materialType === 'extra_production') {
    const req = extraRequests.find(
      (r) => r.id === order.extraProductionRequestId || r.newOrderId === order.id,
    );
    if (!req) return false;
    const allApproved =
      req.foudaDecision === 'approved' &&
      req.walidDecision === 'approved' &&
      req.mawthoqDecision === 'approved' &&
      (req.status === 'approved' || req.status === 'credited');
    return allApproved;
  }
  return true;
}

export function resolveWeekIndexForDate(
  dateYmd: string,
  weeks: MonthWeekRange[],
): number {
  const found = weeks.find((w) => dateYmd >= w.weekStartYmd && dateYmd <= w.weekEndYmd);
  return found ? found.weekIndex : 1;
}

export interface OfficialKpiWeekRow {
  weekIndex: number;
  weekStartYmd: string;
  weekEndYmd: string;
  workdayCount: number;
  target: number | null;
  actualAchieved: number;
  claimedInReports: number;
  deficitOrSurplus: number | null; // positive = surplus, negative = deficit
  weeklyPercent: number | null; // allows >100%; null if target missing/0
  cumulativeTarget: number | null;
  cumulativeAchieved: number;
  cumulativePercent: number | null;
}

export interface OfficialKpiReportSummary {
  reportType: ReportType;
  titleEn: string;
  titleAr: string;
  monthKey: string;
  monthlyTarget: number | null;
  actualPeriodAchieved: number;
  claimedInClosedReports: number;
  unclaimedCount: number;
  deficitOrSurplus: number | null;
  monthlyPercent: number | null; // null => display "غير محدد" / "Not Set"
  breakdown: {
    videoAr: number;
    videoEn: number;
    graphicDesign: number;
    extraProduction: number;
    scriptsDelivered: number;
    publishedCount: number;
    unpublishedCount: number;
    missingWritingDateCount: number;
  };
  weeks: OfficialKpiWeekRow[];
}

export function computeOfficialKpiSummary(params: {
  reportType: ReportType;
  monthKey: string;
  targetRecord: MonthlyTarget | null;
  scripts: Script[];
  orders: ProductionOrder[];
  extraRequests: ExtraProductionRequest[];
  reports: KpiReport[];
  calendar: CalendarConfig;
  timezone?: SupportedTimezone;
}): OfficialKpiReportSummary {
  const tz = params.timezone ?? 'Africa/Cairo';
  const weeks = buildMondayToSundayWeeks(params.monthKey, params.calendar);

  // Collect IDs already claimed in closed/sent/approved reports for this month & reportType
  const claimedIdsForMonth = new Set<string>();
  const claimedByWeek = new Map<number, number>();
  for (const r of params.reports) {
    if (r.reportType !== params.reportType || r.monthKey !== params.monthKey) continue;
    if (r.status === 'draft') continue;
    for (const item of r.items) {
      if (item.decision === 'included' || item.decision === 'supplementary') {
        claimedIdsForMonth.add(item.sourceEntityId);
        claimedByWeek.set(item.weekIndex, (claimedByWeek.get(item.weekIndex) ?? 0) + 1);
      }
    }
  }

  const actualByWeek = new Map<number, number>();
  const breakdown = {
    videoAr: 0,
    videoEn: 0,
    graphicDesign: 0,
    extraProduction: 0,
    scriptsDelivered: 0,
    publishedCount: 0,
    unpublishedCount: 0,
    missingWritingDateCount: 0,
  };

  let actualPeriodAchieved = 0;

  if (params.reportType === 'script_fouda') {
    for (const s of params.scripts) {
      if (!isCountableScriptForKpi(s)) continue;
      const deliveredYmd = toDateYmdInTimezone(s.firstDeliveredAt!, tz);
      if (!deliveredYmd.startsWith(params.monthKey)) continue;
      actualPeriodAchieved++;
      breakdown.scriptsDelivered++;
      if (s.publishingStatus === 'published') breakdown.publishedCount++;
      else breakdown.unpublishedCount++;
      if (!s.writtenAt) breakdown.missingWritingDateCount++;
      const wIdx = resolveWeekIndexForDate(deliveredYmd, weeks);
      actualByWeek.set(wIdx, (actualByWeek.get(wIdx) ?? 0) + 1);
    }
  } else {
    for (const o of params.orders) {
      if (!isCountableProductionForKpi(o, params.extraRequests)) continue;
      const deliveredYmd = toDateYmdInTimezone(o.firstOfficialDeliveredAt!, tz);
      if (!deliveredYmd.startsWith(params.monthKey)) continue;
      actualPeriodAchieved++;
      if (o.materialType === 'video_ar') breakdown.videoAr++;
      else if (o.materialType === 'video_en') breakdown.videoEn++;
      else if (o.materialType === 'graphic_design') breakdown.graphicDesign++;
      else if (o.materialType === 'extra_production') breakdown.extraProduction++;
      if (o.publishingStatus === 'published') breakdown.publishedCount++;
      else breakdown.unpublishedCount++;
      const wIdx = resolveWeekIndexForDate(deliveredYmd, weeks);
      actualByWeek.set(wIdx, (actualByWeek.get(wIdx) ?? 0) + 1);
    }
  }

  const monthlyTarget =
    params.targetRecord && params.targetRecord.monthlyTarget > 0
      ? params.targetRecord.monthlyTarget
      : null;

  let cumTarget = 0;
  let cumAchieved = 0;
  const weekRows: OfficialKpiWeekRow[] = weeks.map((w) => {
    const alloc = params.targetRecord?.weeklyAllocations.find((a) => a.weekIndex === w.weekIndex);
    const wTarget = alloc ? alloc.targetCount : null;
    const achieved = actualByWeek.get(w.weekIndex) ?? 0;
    const claimed = claimedByWeek.get(w.weekIndex) ?? 0;

    if (wTarget !== null) cumTarget += wTarget;
    cumAchieved += achieved;

    return {
      weekIndex: w.weekIndex,
      weekStartYmd: w.weekStartYmd,
      weekEndYmd: w.weekEndYmd,
      workdayCount: w.workdayCount,
      target: wTarget,
      actualAchieved: achieved,
      claimedInReports: claimed,
      deficitOrSurplus: wTarget !== null ? achieved - wTarget : null,
      weeklyPercent: wTarget !== null && wTarget > 0 ? Math.round((achieved / wTarget) * 1000) / 10 : null,
      cumulativeTarget: monthlyTarget !== null ? cumTarget : null,
      cumulativeAchieved: cumAchieved,
      cumulativePercent: monthlyTarget !== null && cumTarget > 0 ? Math.round((cumAchieved / cumTarget) * 1000) / 10 : null,
    };
  });

  const claimedInClosedReports = claimedIdsForMonth.size;

  return {
    reportType: params.reportType,
    titleEn:
      params.reportType === 'video_telegraph'
        ? 'Telegraph Egypt — Video Production and Editing'
        : 'Mohamed Fouda — Script Writing',
    titleAr:
      params.reportType === 'video_telegraph'
        ? 'تليجراف مصر — إنتاج ومونتاج الفيديو'
        : 'محمد فودة — كتابة الإسكربتات',
    monthKey: params.monthKey,
    monthlyTarget,
    actualPeriodAchieved,
    claimedInClosedReports,
    unclaimedCount: Math.max(0, actualPeriodAchieved - claimedInClosedReports),
    deficitOrSurplus: monthlyTarget !== null ? actualPeriodAchieved - monthlyTarget : null,
    monthlyPercent:
      monthlyTarget !== null && monthlyTarget > 0
        ? Math.round((actualPeriodAchieved / monthlyTarget) * 1000) / 10
        : null,
    breakdown,
    weeks: weekRows,
  };
}

/**
 * Operational Editor Recommendation (§6):
 * - Suggests the best-fit editor for Mosallam's MANUAL decision (no auto-assign!).
 * - STRICTLY avoids any performance scores, ratings, or person-to-person performance comparisons.
 * - Explains recommendation purely on availability, leave, active remaining workload, deadline fit, material type, and balance.
 */
export interface EditorRecommendation {
  recommendedEditorId: string | null;
  candidates: Array<{
    editorId: string;
    fullNameAr: string;
    fullNameEn: string;
    availableToday: boolean;
    onLeave: boolean;
    activeWorkloadCount: number;
    urgentWorkloadCount: number;
    reasonAr: string;
    reasonEn: string;
    isRecommended: boolean;
  }>;
}

export function recommendEditorForOrder(params: {
  editors: UserAccount[];
  orders: ProductionOrder[];
  leaves: LeaveRequest[];
  calendar: CalendarConfig;
  targetOrder: ProductionOrder;
  nowUtcIso?: string;
}): EditorRecommendation {
  const nowIso = params.nowUtcIso ?? new Date().toISOString();
  const todayYmd = toDateYmdInTimezone(nowIso, 'Africa/Cairo');
  const activeStatuses = new Set([
    'editing_assigned',
    'editing_received',
    'editing_in_progress',
    'editing_paused',
    'internal_revision_needed',
  ]);

  const activeEditors = params.editors.filter(
    (u) => u.accountStatus === 'active' && u.organization === 'telegraph' && u.roles.includes('video_editor'),
  );

  if (activeEditors.length === 0) {
    return { recommendedEditorId: null, candidates: [] };
  }

  const evaluated = activeEditors.map((ed) => {
    const onLeave = params.leaves.some(
      (l) => l.userId === ed.id && l.status === 'approved' && todayYmd >= l.startDate && todayYmd <= l.endDate,
    );
    const availableToday =
      !onLeave && isWorkday(todayYmd, params.calendar, params.leaves, ed.id, ed.workScheduleOverride?.workdays);

    const assignedOrders = params.orders.filter(
      (o) => o.assignedEditorId === ed.id && activeStatuses.has(o.status),
    );
    const activeWorkloadCount = assignedOrders.length;
    const urgentWorkloadCount = assignedOrders.filter((o) => o.priority === 'urgent' || o.priority === 'high').length;
    const matchingTypeCount = params.orders.filter(
      (o) => o.assignedEditorId === ed.id && o.materialType === params.targetOrder.materialType,
    ).length;

    const reasonsAr: string[] = [];
    const reasonsEn: string[] = [];
    if (onLeave) {
      reasonsAr.push('في إجازة معتمدة اليوم');
      reasonsEn.push('On approved leave today');
    } else if (availableToday) {
      reasonsAr.push('متاح ضمن جدول الدوام الحالي');
      reasonsEn.push('Available on current shift schedule');
    } else {
      reasonsAr.push('خارج يوم العمل الاعتيادي');
      reasonsEn.push('Outside regular workday');
    }
    reasonsAr.push(`المهام النشطة المتبقية: ${activeWorkloadCount}`);
    reasonsEn.push(`Remaining active tasks: ${activeWorkloadCount}`);
    if (matchingTypeCount > 0) {
      reasonsAr.push('سبق تنفيذ نفس نوع المادة');
      reasonsEn.push('Has handled this material type');
    }

    return {
      editorId: ed.id,
      fullNameAr: ed.fullNameAr,
      fullNameEn: ed.fullNameEn,
      availableToday,
      onLeave,
      activeWorkloadCount,
      urgentWorkloadCount,
      matchingTypeCount,
      reasonAr: reasonsAr.join(' · '),
      reasonEn: reasonsEn.join(' · '),
    };
  });

  // Sort purely by operational availability & workload balance (never performance scoring)
  const ranked = [...evaluated].sort((a, b) => {
    if (a.onLeave !== b.onLeave) return a.onLeave ? 1 : -1;
    if (a.availableToday !== b.availableToday) return a.availableToday ? -1 : 1;
    if (a.activeWorkloadCount !== b.activeWorkloadCount) return a.activeWorkloadCount - b.activeWorkloadCount;
    if (a.urgentWorkloadCount !== b.urgentWorkloadCount) return a.urgentWorkloadCount - b.urgentWorkloadCount;
    return b.matchingTypeCount - a.matchingTypeCount;
  });

  const bestId = ranked[0]?.editorId ?? null;

  return {
    recommendedEditorId: bestId,
    candidates: evaluated.map((c) => ({
      editorId: c.editorId,
      fullNameAr: c.fullNameAr,
      fullNameEn: c.fullNameEn,
      availableToday: c.availableToday,
      onLeave: c.onLeave,
      activeWorkloadCount: c.activeWorkloadCount,
      urgentWorkloadCount: c.urgentWorkloadCount,
      reasonAr: c.reasonAr,
      reasonEn: c.reasonEn,
      isRecommended: c.editorId === bestId,
    })),
  };
}

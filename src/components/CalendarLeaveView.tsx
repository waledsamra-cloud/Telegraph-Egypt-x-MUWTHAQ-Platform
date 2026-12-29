import React, { useState } from 'react';
import { CalendarDays, Clock, Plus, CheckCircle2, XCircle, ShieldAlert } from 'lucide-react';
import type { SanitizedWorkspaceSnapshot } from '../domain/rbac.ts';
import type { SupportedLanguage, SupportedTimezone } from '../domain/types.ts';
import { formatInTimezone } from '../domain/calendar.ts';
import { apiFetch } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';

interface CalendarLeaveViewProps {
  workspace: SanitizedWorkspaceSnapshot;
  lang: SupportedLanguage;
  timezone: SupportedTimezone;
  onRefresh: () => Promise<void>;
}

const WEEKDAYS = [
  { num: 0, ar: 'الأحد', en: 'Sunday' },
  { num: 1, ar: 'الاثنين', en: 'Monday' },
  { num: 2, ar: 'الثلاثاء', en: 'Tuesday' },
  { num: 3, ar: 'الأربعاء', en: 'Wednesday' },
  { num: 4, ar: 'الخميس', en: 'Thursday' },
  { num: 5, ar: 'الجمعة', en: 'Friday' },
  { num: 6, ar: 'السبت', en: 'Saturday' },
];

const LEAVE_TYPES = [
  { value: 'annual', ar: 'سنوية', en: 'Annual' },
  { value: 'sick', ar: 'مرضية', en: 'Sick' },
  { value: 'emergency', ar: 'طارئة', en: 'Emergency' },
  { value: 'official', ar: 'رسمية', en: 'Official' },
  { value: 'exceptional', ar: 'استثنائية', en: 'Exceptional' },
] as const;

export function CalendarLeaveView({ workspace, lang, timezone, onRefresh }: CalendarLeaveViewProps) {
  const isGm = workspace.me.roles.includes('gm_admin');
  const isFouda = workspace.me.roles.includes('project_manager');
  const isTelegraph = workspace.me.organization === 'telegraph';

  const [workdays, setWorkdays] = useState<number[]>(workspace.calendar.workdays);
  const [shiftStart, setShiftStart] = useState(workspace.calendar.shiftStart);
  const [shiftEnd, setShiftEnd] = useState(workspace.calendar.shiftEnd);
  const [breakMinutes, setBreakMinutes] = useState(workspace.calendar.breakMinutes);
  const [missingLinkHours, setMissingLinkHours] = useState(workspace.calendar.missingPublishLinkAlertHours);
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayNameAr, setHolidayNameAr] = useState('');
  const [holidayNameEn, setHolidayNameEn] = useState('');

  // Leave form
  const [leaveUserId, setLeaveUserId] = useState(workspace.me.id);
  const [leaveType, setLeaveType] = useState<'annual' | 'sick' | 'emergency' | 'official' | 'exceptional'>('annual');
  const [leaveStart, setLeaveStart] = useState('');
  const [leaveEnd, setLeaveEnd] = useState('');
  const [leaveReason, setLeaveReason] = useState('');

  // Exceptional work during off-days (2-tier: Fouda -> Walid; operational documentation ONLY — no overtime/bonuses!)
  const [exDate, setExDate] = useState('');
  const [exTopicCode, setExTopicCode] = useState('');
  const [exReason, setExReason] = useState('');
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const toggleWorkday = (dayNum: number) => {
    setWorkdays((prev) =>
      prev.includes(dayNum) ? prev.filter((d) => d !== dayNum) : [...prev, dayNum].sort((a, b) => a - b),
    );
  };

  const handleSaveCalendar = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch('/api/calendar', {
        method: 'PATCH',
        body: {
          workdays,
          shiftStart,
          shiftEnd,
          breakMinutes,
          missingPublishLinkAlertHours: missingLinkHours,
        },
      });
      await onRefresh();
      setFeedback({ type: 'ok', text: t(lang, 'تم تحديث إعدادات تقويم المشروع بنجاح.', 'Project calendar updated.') });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleAddHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!holidayDate || !holidayNameAr) return;
    setBusy(true);
    setFeedback(null);
    try {
      const nextHolidays = [
        ...workspace.calendar.holidays,
        {
          dateYmd: holidayDate,
          nameAr: holidayNameAr.trim(),
          nameEn: holidayNameEn.trim() || holidayNameAr.trim(),
        },
      ];
      await apiFetch('/api/calendar', {
        method: 'PATCH',
        body: { holidays: nextHolidays },
      });
      setHolidayDate('');
      setHolidayNameAr('');
      setHolidayNameEn('');
      await onRefresh();
      setFeedback({ type: 'ok', text: t(lang, 'تمت إضافة الإجازة الرسمية إلى تقويم المشروع.', 'Official holiday added.') });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveHoliday = async (dateToRemove: string) => {
    setBusy(true);
    try {
      const nextHolidays = workspace.calendar.holidays.filter((h) => h.dateYmd !== dateToRemove);
      await apiFetch('/api/calendar', { method: 'PATCH', body: { holidays: nextHolidays } });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaveStart || !leaveEnd) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch('/api/leaves', {
        method: 'POST',
        body: {
          userId: leaveUserId,
          leaveType,
          startDate: leaveStart,
          endDate: leaveEnd,
          reason: leaveReason,
        },
      });
      setLeaveStart('');
      setLeaveEnd('');
      setLeaveReason('');
      await onRefresh();
      setFeedback({ type: 'ok', text: t(lang, 'تم تسجيل طلب الإجازة.', 'Leave request submitted.') });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleDecideLeave = async (id: string, decision: 'approved' | 'rejected') => {
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/leaves/${id}/decide`, {
        method: 'PATCH',
        body: { decision, note: decisionNotes[id] || '' },
      });
      await onRefresh();
      setFeedback({ type: 'ok', text: t(lang, 'تم تحديث حالة الإجازة.', 'Leave decision recorded.') });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateExceptional = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!exDate || !exReason.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch('/api/exceptional-work', {
        method: 'POST',
        body: {
          requestedForDate: exDate,
          topicCode: exTopicCode.trim() || null,
          reason: exReason.trim(),
        },
      });
      setExDate('');
      setExTopicCode('');
      setExReason('');
      await onRefresh();
      setFeedback({
        type: 'ok',
        text: t(
          lang,
          'تم رفع طلب العمل الاستثنائي. لا يبدأ التنفيذ إلا بعد موافقة محمد فودة ثم موافقة وليد النهائية.',
          'Exceptional work request submitted. Requires sequential approval: Mohamed Fouda -> Walid Samra.',
        ),
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleDecideExceptional = async (id: string, decision: 'approved' | 'rejected') => {
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/exceptional-work/${id}/decide`, {
        method: 'POST',
        body: { decision, note: decisionNotes[id] || '' },
      });
      await onRefresh();
      setFeedback({ type: 'ok', text: t(lang, 'تم تسجيل قرار العمل الاستثنائي.', 'Exceptional work decision recorded.') });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const telegraphUsers = workspace.users.filter((u) => u.organization === 'telegraph');
  const getUserName = (uid: string | null) => {
    if (!uid) return '—';
    const found = workspace.users.find((u) => u.id === uid);
    return found ? (lang === 'ar' ? found.fullNameAr : found.fullNameEn) : uid;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {t(lang, 'التقويم والإجازات والعمل الاستثنائي', 'Project Calendar, Leave & Exceptional Work')}
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {t(
              lang,
              'افتراضيًا لمشروع موثق: العمل من الثلاثاء حتى السبت (الجمعة يوم عمل)، والإجازة الأسبوعية الأحد والاثنين. توثيق تشغيلي فقط دون ساعات إضافية أو بدلات أو أرصدة.',
              'Default MUWTHAQ schedule: Tue–Sat workdays (Friday is a workday), Sun & Mon off. Operational tracking only — no overtime, allowances, or leave balances.',
            )}
          </p>
        </div>
        <div className="text-xs text-slate-500 flex items-center gap-2">
          <Clock className="w-4 h-4 text-[#04739B]" />
          <span dir="ltr" className="tabular-nums font-medium">
            {workspace.calendar.shiftStart} – {workspace.calendar.shiftEnd} ({timezone})
          </span>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-lg border text-sm ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Weekly Schedule Strip */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-[#04739B]" />
            <span>{t(lang, 'جدول أيام العمل لمشروع موثق فقط', 'Workdays Schedule (MUWTHAQ Project Scope)')}</span>
          </h2>
          {isGm && (
            <button
              type="button"
              disabled={busy}
              onClick={handleSaveCalendar}
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {t(lang, 'حفظ إعدادات الجدول', 'Save Schedule')}
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-7 gap-2">
          {WEEKDAYS.map((day) => {
            const active = workdays.includes(day.num);
            return (
              <button
                key={day.num}
                type="button"
                disabled={!isGm}
                onClick={() => isGm && toggleWorkday(day.num)}
                className={`p-3 rounded-lg border text-center transition-colors ${
                  active
                    ? 'bg-[#04739B]/8 border-[#04739B]/40 text-slate-900'
                    : 'bg-slate-50 border-slate-200 text-slate-500'
                } ${isGm ? 'cursor-pointer hover:border-[#04739B]' : 'cursor-default'}`}
              >
                <div className="text-xs font-semibold">{lang === 'ar' ? day.ar : day.en}</div>
                <div className={`text-[11px] mt-1 font-medium ${active ? 'text-[#04739B]' : 'text-[#ED8338]'}`}>
                  {active ? t(lang, 'يوم عمل', 'Workday') : t(lang, 'إجازة أسبوعية', 'Off Day')}
                </div>
              </button>
            );
          })}
        </div>

        {isGm && (
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                {t(lang, 'بداية الدوام', 'Shift Start')}
              </label>
              <input
                type="time"
                value={shiftStart}
                onChange={(e) => setShiftStart(e.target.value)}
                dir="ltr"
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                {t(lang, 'نهاية الدوام', 'Shift End')}
              </label>
              <input
                type="time"
                value={shiftEnd}
                onChange={(e) => setShiftEnd(e.target.value)}
                dir="ltr"
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                {t(lang, 'فترة الراحة (دقيقة)', 'Break (mins)')}
              </label>
              <input
                type="number"
                min={0}
                value={breakMinutes}
                onChange={(e) => setBreakMinutes(Number(e.target.value))}
                dir="ltr"
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                {t(lang, 'تنبيه غياب رابط النشر (ساعة)', 'Missing Publish Link Alert (hrs)')}
              </label>
              <input
                type="number"
                min={1}
                value={missingLinkHours}
                onChange={(e) => setMissingLinkHours(Number(e.target.value))}
                dir="ltr"
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
          </div>
        )}

        {/* Official Holidays */}
        <div className="pt-3 border-t border-slate-100 space-y-3">
          <div className="text-xs font-semibold text-slate-700">
            {t(lang, 'الإجازات الرسمية والاستثناءات', 'Official Holidays & Project Exceptions')}
          </div>
          {workspace.calendar.holidays.length === 0 ? (
            <p className="text-xs text-slate-500">
              {t(lang, 'لا توجد إجازات رسمية مسجلة حاليًا.', 'No official holidays registered yet.')}
            </p>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {workspace.calendar.holidays.map((h) => (
                <div key={h.dateYmd} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-3">
                    <span dir="ltr" className="font-mono text-[#04739B] font-semibold">
                      {h.dateYmd}
                    </span>
                    <span className="text-slate-800">{lang === 'ar' ? h.nameAr : h.nameEn}</span>
                  </div>
                  {isGm && (
                    <button
                      type="button"
                      onClick={() => handleRemoveHoliday(h.dateYmd)}
                      className="text-red-600 hover:underline whitespace-nowrap shrink-0"
                    >
                      {t(lang, 'حذف', 'Remove')}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {isGm && (
            <form onSubmit={handleAddHoliday} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <input
                type="date"
                value={holidayDate}
                onChange={(e) => setHolidayDate(e.target.value)}
                dir="ltr"
                required
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                value={holidayNameAr}
                onChange={(e) => setHolidayNameAr(e.target.value)}
                placeholder={t(lang, 'اسم الإجازة بالعربية', 'Holiday Name (AR)')}
                required
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                value={holidayNameEn}
                onChange={(e) => setHolidayNameEn(e.target.value)}
                placeholder={t(lang, 'الاسم بالإنجليزية (اختياري)', 'Holiday Name (EN)')}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#04739B] border border-[#04739B]/40 hover:bg-[#04739B]/5 rounded-lg whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t(lang, 'إضافة إجازة رسمية', 'Add Holiday')}</span>
              </button>
            </form>
          )}
        </div>
      </section>

      {/* Two-Column Operational Area: Exceptional Work (Shared) + Team Leaves (Telegraph Only) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Exceptional Work During Off-Days (§5: Sequential Fouda -> Walid) */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-[#ED8338]" />
              <span>{t(lang, 'طلبات العمل الاستثنائي خلال الإجازة', 'Exceptional Off-Day Work Requests')}</span>
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              {t(
                lang,
                'مسار اعتماد مزدوج إلزامي: مراجعة محمد فودة أولاً ثم موافقة وليد النهائية. لا يبدأ قبل الموافقتين. قرار نهائي يلغي أي طلب سابق مخالف له.',
                'Mandatory 2-tier approval: Mohamed Fouda review -> Walid Samra final approval. Cannot start before both approvals. Final decision supersedes conflicting requests.',
              )}
            </p>
          </div>

          <form onSubmit={handleCreateExceptional} className="space-y-2.5 bg-slate-50 p-3.5 rounded-lg border border-slate-200">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {t(lang, 'تاريخ التنفيذ الاستثنائي', 'Requested Off-Day Date')}
                </label>
                <input
                  type="date"
                  value={exDate}
                  onChange={(e) => setExDate(e.target.value)}
                  dir="ltr"
                  required
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {t(lang, 'رقم الموضوع (اختياري)', 'Topic Code (optional)')}
                </label>
                <input
                  type="text"
                  value={exTopicCode}
                  onChange={(e) => setExTopicCode(e.target.value)}
                  placeholder="MW-2026-0001"
                  dir="ltr"
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <input
              type="text"
              value={exReason}
              onChange={(e) => setExReason(e.target.value)}
              required
              placeholder={t(lang, 'سبب الحاجة التشغيلية للتنفيذ في يوم الإجازة...', 'Operational reason for off-day execution...')}
              className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            />
            <button
              type="submit"
              disabled={busy}
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#ED8338] hover:bg-[#d87129] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {t(lang, 'تقديم طلب عمل استثنائي', 'Submit Exceptional Request')}
            </button>
          </form>

          <div className="divide-y divide-slate-100">
            {workspace.exceptionalRequests.length === 0 ? (
              <p className="text-xs text-slate-500 py-3">
                {t(lang, 'لا توجد طلبات عمل استثنائي مسجلة.', 'No exceptional work requests yet.')}
              </p>
            ) : (
              workspace.exceptionalRequests.map((req) => {
                const canFoudaDecide = isFouda && req.status === 'pending_fouda';
                const canWalidDecide = isGm && req.status === 'pending_walid';
                return (
                  <div key={req.id} className="py-3 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold text-slate-900">
                        <span dir="ltr" className="font-mono text-[#04739B]">
                          {req.requestedForDate}
                        </span>
                        {req.topicCode && (
                          <span dir="ltr" className="font-mono text-slate-500 mx-2">
                            · {req.topicCode}
                          </span>
                        )}
                      </div>
                      <span className="font-medium text-slate-700">
                        {req.status === 'pending_fouda'
                          ? t(lang, 'بانتظار مراجعة فودة (1/2)', 'Pending Fouda (1/2)')
                          : req.status === 'pending_walid'
                            ? t(lang, 'بانتظار موافقة وليد (2/2)', 'Pending Walid (2/2)')
                            : req.status === 'approved'
                              ? t(lang, 'معتمد نهائيًا (موافقتان)', 'Approved (Both Tiers)')
                              : req.status === 'superseded'
                                ? t(lang, 'ملغي بقرار نهائي أحدث', 'Superseded')
                                : t(lang, 'مرفوض (يُبقى للدوام العادي)', 'Rejected (Deferred to Workday)')}
                      </span>
                    </div>
                    <p className="text-slate-600">{req.reason}</p>
                    <div className="text-[11px] text-slate-500">
                      {t(lang, 'مقدم الطلب:', 'Requested by:')} {getUserName(req.requestedBy)} ·{' '}
                      <span dir="ltr">{formatInTimezone(req.createdAt, timezone, lang)}</span>
                    </div>
                    {(canFoudaDecide || canWalidDecide) && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={decisionNotes[req.id] || ''}
                          onChange={(e) => setDecisionNotes((p) => ({ ...p, [req.id]: e.target.value }))}
                          placeholder={t(lang, 'ملاحظة / سبب القرار (إلزامي عند الرفض)', 'Decision note / rejection reason')}
                          className="flex-1 min-w-[160px] px-2.5 py-1 text-xs border border-slate-300 rounded-md"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDecideExceptional(req.id, 'approved')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-md whitespace-nowrap shrink-0"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{t(lang, 'موافقة', 'Approve')}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDecideExceptional(req.id, 'rejected')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-md whitespace-nowrap shrink-0"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>{t(lang, 'رفض', 'Reject')}</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Telegraph Internal Leave Register (Hidden from Mawthoq!) */}
        {isTelegraph && (
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                {t(lang, 'إجازات فريق تليجراف (داخلي معزول)', 'Telegraph Team Leaves (Internal Only)')}
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                {t(
                  lang,
                  'إجازات سنوية ومرضية وطارئة ورسمية واستثنائية لجدولة التفرغ التشغيلي فقط (لا يوجد أرصدة أو بدلات).',
                  'Annual, sick, emergency, official, and exceptional leaves for operational availability only (no balances or allowances).',
                )}
              </p>
            </div>

            <form onSubmit={handleCreateLeave} className="space-y-2.5 bg-slate-50 p-3.5 rounded-lg border border-slate-200">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(isGm || isFouda) && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      {t(lang, 'الموظف', 'Team Member')}
                    </label>
                    <select
                      value={leaveUserId}
                      onChange={(e) => setLeaveUserId(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                    >
                      {telegraphUsers.map((u) => (
                        <option key={u.id} value={u.id}>
                          {lang === 'ar' ? u.fullNameAr : u.fullNameEn}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    {t(lang, 'نوع الإجازة', 'Leave Type')}
                  </label>
                  <select
                    value={leaveType}
                    onChange={(e) => setLeaveType(e.target.value as typeof leaveType)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    {LEAVE_TYPES.map((lt) => (
                      <option key={lt.value} value={lt.value}>
                        {lang === 'ar' ? lt.ar : lt.en}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">{t(lang, 'من تاريخ', 'From')}</label>
                  <input
                    type="date"
                    value={leaveStart}
                    onChange={(e) => setLeaveStart(e.target.value)}
                    dir="ltr"
                    required
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">{t(lang, 'إلى تاريخ', 'To')}</label>
                  <input
                    type="date"
                    value={leaveEnd}
                    onChange={(e) => setLeaveEnd(e.target.value)}
                    dir="ltr"
                    required
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <input
                type="text"
                value={leaveReason}
                onChange={(e) => setLeaveReason(e.target.value)}
                placeholder={t(lang, 'ملاحظة أو سبب الإجازة (اختياري)', 'Reason / note (optional)')}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {t(lang, 'تسجيل الإجازة', 'Register Leave')}
              </button>
            </form>

            <div className="divide-y divide-slate-100">
              {workspace.leaves.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">
                  {t(lang, 'لا توجد إجازات مسجلة للفريق.', 'No team leaves recorded.')}
                </p>
              ) : (
                workspace.leaves.map((lv) => (
                  <div key={lv.id} className="py-3 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{getUserName(lv.userId)}</span>
                      <span
                        className={`font-medium ${
                          lv.status === 'approved'
                            ? 'text-emerald-700'
                            : lv.status === 'rejected'
                              ? 'text-red-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {lv.status === 'approved'
                          ? t(lang, 'معتمدة', 'Approved')
                          : lv.status === 'rejected'
                            ? t(lang, 'مرفوضة', 'Rejected')
                            : t(lang, 'بانتظار الاعتماد', 'Pending')}
                      </span>
                    </div>
                    <div className="text-slate-600 flex flex-wrap gap-2">
                      <span>{LEAVE_TYPES.find((x) => x.value === lv.leaveType)?.[lang] ?? lv.leaveType}</span>
                      <span>·</span>
                      <span dir="ltr" className="font-mono">
                        {lv.startDate} → {lv.endDate}
                      </span>
                    </div>
                    {lv.reason && <p className="text-slate-500">{lv.reason}</p>}
                    {lv.status === 'pending' && (isGm || isFouda) && (
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDecideLeave(lv.id, 'approved')}
                          className="px-2.5 py-1 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-md"
                        >
                          {t(lang, 'اعتماد', 'Approve')}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDecideLeave(lv.id, 'rejected')}
                          className="px-2.5 py-1 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-md"
                        >
                          {t(lang, 'رفض', 'Reject')}
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

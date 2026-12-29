import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Download,
  FileSpreadsheet,
  FileText,
  Lock,
  RotateCcw,
  Send,
  CheckCircle2,
  Plus,
} from 'lucide-react';
import type { SanitizedWorkspaceSnapshot } from '../domain/rbac.ts';
import type { ReportType, SupportedLanguage, SupportedTimezone } from '../domain/types.ts';
import { toDateYmdInTimezone } from '../domain/calendar.ts';
import type { OfficialKpiReportSummary } from '../domain/kpi.ts';
import { apiFetch, downloadAuthenticatedFile } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';

interface KpiReportsViewProps {
  workspace: SanitizedWorkspaceSnapshot;
  lang: SupportedLanguage;
  timezone: SupportedTimezone;
  onRefresh: () => Promise<void>;
}

export function KpiReportsView({ workspace, lang, timezone, onRefresh }: KpiReportsViewProps) {
  const isGm = workspace.me.roles.includes('gm_admin');
  const isMawthoq = workspace.me.organization === 'mawthoq';
  const canApproveReport =
    workspace.me.roles.includes('mawthoq_report_approver') || workspace.me.roles.includes('mawthoq_admin');

  const defaultMonth = toDateYmdInTimezone(new Date().toISOString(), timezone).slice(0, 7);
  const [monthKey, setMonthKey] = useState(defaultMonth);
  const [activeReportType, setActiveReportType] = useState<ReportType>('video_telegraph');
  const [kpiSummary, setKpiSummary] = useState<{ video: OfficialKpiReportSummary; script: OfficialKpiReportSummary } | null>(null);

  // Target form (Walid ONLY)
  const [monthlyTargetInput, setMonthlyTargetInput] = useState('');
  const [targetReason, setTargetReason] = useState('');
  const [manualWeeklyCsv, setManualWeeklyCsv] = useState('');

  // Manual Closing & Rollover (Walid ONLY)
  const [closingDateYmd, setClosingDateYmd] = useState(
    toDateYmdInTimezone(new Date().toISOString(), timezone),
  );
  const [isSupplementary, setIsSupplementary] = useState(false);
  const [decisions, setDecisions] = useState<
    Record<string, { decision: 'included' | 'pending' | 'supplementary' | 'rolled_over'; rolledOverToMonth?: string }>
  >({});

  // Approval stage config & approval action
  const [stageApproverName, setStageApproverName] = useState('');
  const [stageChannel, setStageChannel] = useState<'in_app' | 'email' | 'both'>('both');
  const [externalProofRef, setExternalProofRef] = useState<Record<string, string>>({});
  const [reopenReason, setReopenReason] = useState<Record<string, string>>({});

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadSummary = async (mk: string) => {
    try {
      const data = await apiFetch<{ monthKey: string; video: OfficialKpiReportSummary; script: OfficialKpiReportSummary }>(
        `/api/kpi/summary?monthKey=${encodeURIComponent(mk)}`,
      );
      setKpiSummary({ video: data.video, script: data.script });
    } catch {
      // ignore initial error
    }
  };

  useEffect(() => {
    void loadSummary(monthKey);
  }, [monthKey, workspace.orders.length, workspace.scripts.length, workspace.kpiReports.length, workspace.monthlyTargets.length]);

  const currentSummary = kpiSummary
    ? activeReportType === 'video_telegraph'
      ? kpiSummary.video
      : kpiSummary.script
    : null;

  // Candidate delivered items eligible for closing workbench (excluding already-claimed items in non-superseded reports)
  const alreadyClaimedIds = new Set<string>();
  for (const rep of workspace.kpiReports) {
    if (rep.reportType !== activeReportType) continue;
    const superseded = workspace.kpiReports.some((r2) => r2.previousVersionId === rep.id);
    if (superseded) continue;
    for (const it of rep.items) {
      if (it.decision === 'included' || it.decision === 'supplementary') {
        alreadyClaimedIds.add(it.sourceEntityId);
      }
    }
  }

  const eligibleItems =
    activeReportType === 'script_fouda'
      ? workspace.scripts
          .filter(
            (s) =>
              s.sourceType === 'telegraph_internal' &&
              Boolean(s.firstDeliveredAt) &&
              s.status !== 'final_rejected' &&
              !alreadyClaimedIds.has(s.id),
          )
          .map((s) => ({
            id: s.id,
            code: s.topicCode,
            title: lang === 'ar' ? s.titleAr : s.titleEn,
            date: s.firstDeliveredAt ? toDateYmdInTimezone(s.firstDeliveredAt, timezone) : '—',
            status: s.status,
          }))
      : workspace.orders
          .filter(
            (o) =>
              Boolean(o.firstOfficialDeliveredAt) &&
              o.status !== 'final_rejected' &&
              !alreadyClaimedIds.has(o.id),
          )
          .map((o) => ({
            id: o.id,
            code: `${o.topicCode} (${o.orderCode})`,
            title: lang === 'ar' ? o.titleAr : o.titleEn,
            date: o.firstOfficialDeliveredAt ? toDateYmdInTimezone(o.firstOfficialDeliveredAt, timezone) : '—',
            status: o.status,
          }));

  const handleSaveTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const manualWeeklyCounts = manualWeeklyCsv
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
        .map(Number);

      const res = await apiFetch<{ requiresManualDistribution?: boolean; warningAr?: string; warningEn?: string }>(
        '/api/targets',
        {
          method: 'POST',
          body: {
            reportType: activeReportType,
            monthKey,
            monthlyTarget: Number(monthlyTargetInput),
            reason: targetReason.trim() || undefined,
            manualWeeklyCounts: manualWeeklyCounts.length > 0 ? manualWeeklyCounts : undefined,
          },
        },
      );
      if (res.requiresManualDistribution) {
        setFeedback({
          type: 'err',
          text: lang === 'ar' ? res.warningAr || 'يرجى إدخال توزيع يدوي.' : res.warningEn || 'Manual distribution required.',
        });
      } else {
        setMonthlyTargetInput('');
        setTargetReason('');
        setManualWeeklyCsv('');
        await onRefresh();
        await loadSummary(monthKey);
        setFeedback({ type: 'ok', text: t(lang, 'تم حفظ المستهدف الشهري وتوزيعه بطريقة أكبر البواقي.', 'Monthly target saved and allocated.') });
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleCopyPreviousMonthTarget = async () => {
    const [y, m] = monthKey.split('-').map(Number);
    const prevDate = new Date(Date.UTC(y, m - 2, 1));
    const prevMonthKey = `${prevDate.getUTCFullYear()}-${String(prevDate.getUTCMonth() + 1).padStart(2, '0')}`;
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch('/api/targets', {
        method: 'POST',
        body: {
          reportType: activeReportType,
          monthKey,
          copyFromMonth: prevMonthKey,
          reason: `نسخ المستهدف من ${prevMonthKey}`,
        },
      });
      await onRefresh();
      await loadSummary(monthKey);
      setFeedback({ type: 'ok', text: t(lang, `تم نسخ مستهدف شهر ${prevMonthKey}.`, `Copied target from ${prevMonthKey}.`) });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleCloseReport = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const decisionList = eligibleItems.map((item) => {
        const chosen = decisions[item.id] ?? { decision: isSupplementary ? 'supplementary' : 'included' };
        return {
          sourceEntityId: item.id,
          decision: chosen.decision,
          rolledOverToMonth: chosen.rolledOverToMonth,
        };
      });
      await apiFetch('/api/reports/close', {
        method: 'POST',
        body: {
          reportType: activeReportType,
          monthKey,
          closingDateYmd,
          isSupplementary,
          decisions: decisionList,
        },
      });
      await onRefresh();
      await loadSummary(monthKey);
      setFeedback({
        type: 'ok',
        text: t(lang, 'تم إغلاق التقرير وحفظ لقطة مؤرشفة (ومسودة فاتورة إن كان العقد مضبوطًا).', 'Report closed and archived snapshot saved.'),
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleSendReport = async (reportId: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/reports/${reportId}/send`, { method: 'POST' });
      await onRefresh();
      setFeedback({
        type: 'ok',
        text: t(lang, 'تم إرسال التقرير لموثق (الإرسال لا يُعد موافقة تلقائية ولا يرفق أي فاتورة).', 'Report sent to MUWTHAQ (sending is not approval; no invoice attached).'),
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleReopenReport = async (reportId: string) => {
    const reason = (reopenReason[reportId] || '').trim();
    if (!reason) {
      setFeedback({ type: 'err', text: t(lang, 'يرجى إدخال سبب إعادة الفتح.', 'Please enter a reopen reason.') });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/reports/${reportId}/reopen`, {
        method: 'POST',
        body: { reason },
      });
      setReopenReason((p) => ({ ...p, [reportId]: '' }));
      await onRefresh();
      setFeedback({ type: 'ok', text: t(lang, 'تم فتح إصدار جديد للتقرير مع حفظ اللقطة السابقة.', 'New report version opened.') });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleAddApprovalStage = async (reportId: string) => {
    if (!stageApproverName.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const rep = workspace.kpiReports.find((r) => r.id === reportId);
      const existing = rep?.approvalStages ?? [];
      const stages = [
        ...existing.map((s) => ({ approverName: s.approverName, channel: s.channel })),
        { approverName: stageApproverName.trim(), channel: stageChannel },
      ];
      await apiFetch(`/api/reports/${reportId}/approval-stages`, {
        method: 'POST',
        body: { stages },
      });
      setStageApproverName('');
      await onRefresh();
      setFeedback({ type: 'ok', text: t(lang, 'تمت إضافة مرحلة اعتماد للتقرير.', 'Approval stage added.') });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleApproveStage = async (reportId: string, stageId: string, decision: 'approved' | 'revision_needed', isExternal: boolean) => {
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/reports/${reportId}/approve-stage`, {
        method: 'POST',
        body: {
          stageId,
          decision,
          isExternalApprovalLog: isExternal,
          proofRef: externalProofRef[stageId] || '',
        },
      });
      await onRefresh();
      setFeedback({ type: 'ok', text: t(lang, 'تم تسجيل قرار مرحلة الاعتماد بنجاح.', 'Approval stage decision recorded.') });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadExport = async (reportId: string, format: 'xlsx' | 'docx' | 'pdf' | 'summary-ar' | 'summary-en') => {
    setFeedback(null);
    try {
      const ext = format.startsWith('summary') ? 'txt' : format;
      await downloadAuthenticatedFile(`/api/exports/kpi/${reportId}/${format}`, `kpi-${reportId}-${format}.${ext}`);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Export failed' });
    }
  };

  const filteredReports = workspace.kpiReports.filter((r) => r.reportType === activeReportType);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {t(lang, 'مؤشرا KPI الرسميان والإغلاق والتصدير', 'Official KPI Reports, Closing & Exports')}
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {t(
              lang,
              'تقريران رسميان حصريًا: تليجراف مصر (إنتاج ومونتاج الفيديو) ومحمد فودة (كتابة الإسكربتات). لا توجد تقارير أو درجات أو مقارنات فردية للموظفين.',
              'Exclusively 2 official reports: Telegraph Egypt (Video Production & Editing) and Mohamed Fouda (Script Writing). Zero individual employee KPIs or rankings.',
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={monthKey}
            onChange={(e) => setMonthKey(e.target.value)}
            dir="ltr"
            className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg tabular-nums"
          />
          <button
            type="button"
            onClick={() => setActiveReportType('video_telegraph')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              activeReportType === 'video_telegraph'
                ? 'bg-[#04739B] text-white border-[#04739B]'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {t(lang, 'تقرير الفيديو (تليجراف مصر)', 'Telegraph Egypt — Video')}
          </button>
          <button
            type="button"
            onClick={() => setActiveReportType('script_fouda')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              activeReportType === 'script_fouda'
                ? 'bg-[#04739B] text-white border-[#04739B]'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {t(lang, 'تقرير الإسكربتات (محمد فودة)', 'Mohamed Fouda — Scripts')}
          </button>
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

      {/* Official KPI Summary Strip */}
      {currentSummary && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {lang === 'ar' ? currentSummary.titleAr : currentSummary.titleEn}
              </h2>
              <p className="text-xs text-slate-500">
                {t(lang, 'المسؤول التعاقدي:', 'Contractual Owner:')}{' '}
                {currentSummary.reportType === 'video_telegraph' ? 'Telegraph Egypt' : 'Mohamed Fouda'} ·{' '}
                <span dir="ltr" className="font-mono">
                  {monthKey}
                </span>
              </p>
            </div>
            <div className="text-xs text-slate-600">
              {t(lang, 'بنود مدرجة بتقارير مغلقة:', 'Claimed in closed reports:')}{' '}
              <strong className="tabular-nums text-slate-900">{currentSummary.claimedInClosedReports}</strong>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 border-t border-slate-100 pt-4">
            <div>
              <div className="text-xs text-slate-500">{t(lang, 'المستهدف الشهري', 'Monthly Target')}</div>
              <div className="text-2xl font-bold text-slate-900 tabular-nums mt-0.5">
                {currentSummary.monthlyTarget !== null ? currentSummary.monthlyTarget : t(lang, 'غير محدد', 'Not Set')}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">{t(lang, 'إنتاج الفترة الفعلي', 'Period Delivered')}</div>
              <div className="text-2xl font-bold text-[#04739B] tabular-nums mt-0.5">
                {currentSummary.actualPeriodAchieved}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">{t(lang, 'العجز', 'Deficit')}</div>
              <div className="text-2xl font-bold text-[#ED8338] tabular-nums mt-0.5">
                {currentSummary.deficitOrSurplus !== null && currentSummary.deficitOrSurplus < 0
                  ? Math.abs(currentSummary.deficitOrSurplus)
                  : currentSummary.deficitOrSurplus !== null
                    ? 0
                    : '—'}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">{t(lang, 'الزيادة', 'Surplus')}</div>
              <div className="text-2xl font-bold text-emerald-700 tabular-nums mt-0.5">
                {currentSummary.deficitOrSurplus !== null && currentSummary.deficitOrSurplus > 0
                  ? currentSummary.deficitOrSurplus
                  : currentSummary.deficitOrSurplus !== null
                    ? 0
                    : '—'}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">{t(lang, 'نسبة الإنجاز', 'Completion %')}</div>
              <div className="text-2xl font-bold text-slate-900 tabular-nums mt-0.5">
                {currentSummary.monthlyPercent !== null ? (
                  <span dir="ltr">{currentSummary.monthlyPercent}%</span>
                ) : (
                  t(lang, 'غير محدد', 'Undefined')
                )}
              </div>
            </div>
          </div>

          {/* Weekly Monday–Sunday Breakdown Table */}
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2 px-3 text-start">{t(lang, 'الأسبوع (الاثنين–الأحد)', 'Week (Mon–Sun)')}</th>
                  <th className="py-2 px-3 text-start">{t(lang, 'أيام العمل', 'Workdays')}</th>
                  <th className="py-2 px-3 text-start">{t(lang, 'المستهدف', 'Target')}</th>
                  <th className="py-2 px-3 text-start">{t(lang, 'المنجز', 'Achieved')}</th>
                  <th className="py-2 px-3 text-start">{t(lang, 'عجز / زيادة', 'Deficit / Surplus')}</th>
                  <th className="py-2 px-3 text-start">{t(lang, 'نسبة الأسبوع', 'Weekly %')}</th>
                  <th className="py-2 px-3 text-start">{t(lang, 'تراكمي %', 'Cumulative %')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {currentSummary.weeks.map((w) => (
                  <tr key={w.weekIndex}>
                    <td className="py-2 px-3 font-medium text-slate-800">
                      W{w.weekIndex}{' '}
                      <span dir="ltr" className="font-mono text-slate-500 text-[11px]">
                        ({w.weekStartYmd} → {w.weekEndYmd})
                      </span>
                    </td>
                    <td className="py-2 px-3 tabular-nums">{w.workdayCount}</td>
                    <td className="py-2 px-3 tabular-nums font-semibold">
                      {w.target !== null ? w.target : t(lang, 'غير محدد', 'N/A')}
                    </td>
                    <td className="py-2 px-3 tabular-nums text-[#04739B] font-semibold">{w.actualAchieved}</td>
                    <td className="py-2 px-3 tabular-nums">
                      {w.deficitOrSurplus !== null && w.deficitOrSurplus < 0 ? (
                        <span className="text-[#ED8338]">{w.deficitOrSurplus}</span>
                      ) : w.deficitOrSurplus !== null && w.deficitOrSurplus > 0 ? (
                        <span className="text-emerald-700">+{w.deficitOrSurplus}</span>
                      ) : (
                        '0'
                      )}
                    </td>
                    <td className="py-2 px-3 tabular-nums" dir="ltr">
                      {w.weeklyPercent !== null ? `${w.weeklyPercent}%` : t(lang, 'غير محدد', 'Undefined')}
                    </td>
                    <td className="py-2 px-3 tabular-nums" dir="ltr">
                      {w.cumulativePercent !== null ? `${w.cumulativePercent}%` : t(lang, 'غير محدد', 'Undefined')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Walid Target Entry & Manual Closing Workbench */}
      {isGm && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Monthly Contractual Target Form */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-[#04739B]" />
                <span>{t(lang, 'ضبط المستهدف التعاقدي الشهري (وليد فقط)', 'Set Monthly Target (Walid Only)')}</span>
              </h2>
              <button
                type="button"
                disabled={busy}
                onClick={handleCopyPreviousMonthTarget}
                className="text-xs text-[#04739B] hover:underline whitespace-nowrap shrink-0"
              >
                {t(lang, 'نسخ الشهر السابق', 'Copy Previous Month')}
              </button>
            </div>
            <form onSubmit={handleSaveTarget} className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    {t(lang, 'العدد الشهري المتعاقد عليه', 'Contractual Monthly Count')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={monthlyTargetInput}
                    onChange={(e) => setMonthlyTargetInput(e.target.value)}
                    dir="ltr"
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    {t(lang, 'توزيع أسبوعي يدوي (اختياري، مثل: 6,5,6,6)', 'Manual Weekly Override (e.g. 6,5,6,6)')}
                  </label>
                  <input
                    type="text"
                    value={manualWeeklyCsv}
                    onChange={(e) => setManualWeeklyCsv(e.target.value)}
                    dir="ltr"
                    placeholder="Auto Largest Remainder"
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>
              <input
                type="text"
                value={targetReason}
                onChange={(e) => setTargetReason(e.target.value)}
                placeholder={t(lang, 'سبب الضبط أو التعديل...', 'Reason for setting/updating target...')}
                className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg whitespace-nowrap shrink-0"
              >
                {t(lang, 'حفظ المستهدف والتوزيع', 'Save Target & Allocation')}
              </button>
            </form>
          </section>

          {/* Manual Closing & Rollover Workbench */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#ED8338]" />
              <span>{t(lang, 'إغلاق التقرير والترحيل اليدوي (وليد فقط)', 'Manual Closing & Rollover (Walid Only)')}</span>
            </h2>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <div>
                <label className="text-slate-600 me-1.5">{t(lang, 'تاريخ الإغلاق:', 'Closing Date:')}</label>
                <input
                  type="date"
                  value={closingDateYmd}
                  onChange={(e) => setClosingDateYmd(e.target.value)}
                  dir="ltr"
                  className="px-2.5 py-1 border border-slate-300 rounded-md"
                />
              </div>
              <label className="inline-flex items-center gap-1.5 text-slate-700">
                <input
                  type="checkbox"
                  checked={isSupplementary}
                  onChange={(e) => setIsSupplementary(e.target.checked)}
                />
                <span>{t(lang, 'تقرير تكميلي (لا يكرر الفاتورة الشهرية)', 'Supplementary Report')}</span>
              </label>
            </div>

            {eligibleItems.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                {t(lang, 'لا توجد مواد مسلّمة غير مدرجة متاحة للإغلاق حاليًا.', 'No unclaimed delivered items available for closing.')}
              </p>
            ) : (
              <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {eligibleItems.map((it) => {
                  const val = decisions[it.id]?.decision ?? (isSupplementary ? 'supplementary' : 'included');
                  return (
                    <div key={it.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <span dir="ltr" className="font-mono text-[#04739B] font-semibold">
                          {it.code}
                        </span>
                        <span className="mx-1.5 text-slate-700 truncate">{it.title}</span>
                        <span dir="ltr" className="text-[11px] text-slate-400">
                          ({it.date})
                        </span>
                      </div>
                      <select
                        value={val}
                        onChange={(e) =>
                          setDecisions((prev) => ({
                            ...prev,
                            [it.id]: {
                              decision: e.target.value as 'included' | 'pending' | 'supplementary' | 'rolled_over',
                            },
                          }))
                        }
                        className="px-2 py-1 text-[11px] border border-slate-300 rounded-md"
                      >
                        <option value="included">{t(lang, 'إدراج في التقرير', 'Include')}</option>
                        <option value="pending">{t(lang, 'تركها معلقة', 'Leave Pending')}</option>
                        <option value="supplementary">{t(lang, 'لتقرير تكميلي', 'Supplementary')}</option>
                        <option value="rolled_over">{t(lang, 'ترحيل للشهر التالي', 'Roll Over')}</option>
                      </select>
                    </div>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={handleCloseReport}
              className="px-4 py-1.5 text-xs font-semibold text-white bg-[#ED8338] hover:bg-[#d87129] rounded-lg whitespace-nowrap shrink-0"
            >
              {t(lang, 'إغلاق وحفظ لقطة التقرير', 'Close & Archive Report Snapshot')}
            </button>
          </section>
        </div>
      )}

      {/* Archived & Sent Reports + Real RTL Exports + Mawthoq Approval Stages */}
      <section className="space-y-4">
        <h2 className="text-sm font-bold text-slate-900">
          {t(lang, 'التقارير المغلقة والاعتمادات والتصدير الفعلي', 'Closed Reports, Approval Stages & Real Exports')}
        </h2>

        {filteredReports.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-6 text-center text-xs text-slate-500">
            {t(lang, 'لا توجد تقارير مغلقة لهذا المسار بعد.', 'No closed reports for this track yet.')}
          </div>
        ) : (
          filteredReports.map((rep) => {
            const includedCount = rep.items.filter(
              (i) => i.decision === 'included' || i.decision === 'supplementary',
            ).length;
            return (
              <div key={rep.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-bold text-slate-900 flex flex-wrap items-center gap-2">
                      <span dir="ltr" className="font-mono text-[#04739B]">
                        {rep.monthKey} · v{rep.versionNumber}
                      </span>
                      {rep.isSupplementary && (
                        <span className="text-xs text-[#ED8338] font-semibold">
                          · {t(lang, 'تقرير تكميلي', 'Supplementary')}
                        </span>
                      )}
                      <span className="text-xs text-slate-500">· {rep.status}</span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {t(lang, 'تاريخ الإغلاق:', 'Closing Date:')}{' '}
                      <span dir="ltr" className="font-mono">
                        {rep.closingDateYmd}
                      </span>{' '}
                      · {t(lang, 'البنود المدرجة:', 'Included Items:')}{' '}
                      <strong className="text-slate-900 tabular-nums">{includedCount}</strong>
                      {rep.monthlyTargetAtClose !== null && (
                        <>
                          {' '}
                          · {t(lang, 'المستهدف عند الإغلاق:', 'Target at Close:')}{' '}
                          <strong className="tabular-nums">{rep.monthlyTargetAtClose}</strong>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Real RTL Exports Toolbar */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleDownloadExport(rep.id, 'xlsx')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-700 border border-emerald-200 hover:bg-emerald-50 rounded-lg whitespace-nowrap shrink-0"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>XLSX</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadExport(rep.id, 'docx')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#04739B] border border-[#04739B]/30 hover:bg-[#04739B]/5 rounded-lg whitespace-nowrap shrink-0"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>DOCX</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadExport(rep.id, 'pdf')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-lg whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadExport(rep.id, 'summary-ar')}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
                    >
                      {t(lang, 'ملخص عربي', 'AR Summary')}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadExport(rep.id, 'summary-en')}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
                    >
                      {t(lang, 'ملخص إنجليزي', 'EN Summary')}
                    </button>
                  </div>
                </div>

                {/* Walid Send / Reopen Controls */}
                {isGm && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                    {rep.status === 'closed' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSendReport(rep.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg whitespace-nowrap shrink-0"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>{t(lang, 'إرسال التقرير لموثق', 'Send to MUWTHAQ')}</span>
                      </button>
                    )}
                    <input
                      type="text"
                      value={reopenReason[rep.id] || ''}
                      onChange={(e) => setReopenReason((p) => ({ ...p, [rep.id]: e.target.value }))}
                      placeholder={t(lang, 'سبب إعادة الفتح لإصدار نسخة جديدة...', 'Reopen reason for new version...')}
                      className="flex-1 min-w-[200px] px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleReopenReport(rep.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{t(lang, 'إعادة فتح بإصدار جديد', 'Reopen New Version')}</span>
                    </button>
                  </div>
                )}

                {/* Customizable Mawthoq Approval Stages + External Approval Proof Logging */}
                <div className="pt-3 border-t border-slate-100 space-y-2.5">
                  <div className="text-xs font-semibold text-slate-700">
                    {t(lang, 'مراحل اعتماد موثق القابلة للتخصيص وتسجيل الموافقات الخارجية', 'Customizable MUWTHAQ Approval Stages & External Proof Logging')}
                  </div>

                  {rep.approvalStages.length > 0 && (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                      {rep.approvalStages.map((st) => (
                        <div key={st.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div>
                            <span className="font-semibold text-slate-900">
                              #{st.stageOrder} {st.approverName}
                            </span>
                            <span className="text-slate-500 mx-1.5">· {st.channel}</span>
                            <span
                              className={`font-medium ${
                                st.status === 'approved'
                                  ? 'text-emerald-700'
                                  : st.status === 'revision_needed'
                                    ? 'text-orange-700'
                                    : 'text-amber-700'
                              }`}
                            >
                              · {st.status}
                            </span>
                            {st.proofRef && (
                              <span className="text-[11px] text-slate-500 block mt-0.5">
                                {t(lang, 'الإثبات:', 'Proof:')} {st.proofRef} ({st.recordedBy})
                              </span>
                            )}
                          </div>

                          {st.status === 'pending' && (canApproveReport || isGm) && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <input
                                type="text"
                                value={externalProofRef[st.id] || ''}
                                onChange={(e) => setExternalProofRef((p) => ({ ...p, [st.id]: e.target.value }))}
                                placeholder={t(lang, 'مرجع/إثبات (إلزامي للموافقة الخارجية)', 'Proof ref (required for external)')}
                                className="px-2 py-1 text-[11px] border border-slate-300 rounded-md w-48"
                              />
                              {canApproveReport && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleApproveStage(rep.id, st.id, 'approved', false)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md whitespace-nowrap shrink-0"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>{t(lang, 'اعتماد', 'Approve')}</span>
                                </button>
                              )}
                              {isGm && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleApproveStage(rep.id, st.id, 'approved', true)}
                                  className="px-2.5 py-1 text-[11px] font-medium text-[#04739B] border border-[#04739B]/40 hover:bg-[#04739B]/5 rounded-md whitespace-nowrap shrink-0"
                                >
                                  {t(lang, 'تسجيل موافقة خارجية', 'Log External Approval')}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {(isMawthoq || isGm) && (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={stageApproverName}
                        onChange={(e) => setStageApproverName(e.target.value)}
                        placeholder={t(lang, 'اسم المعتمد / الجهة في موثق (قابل للتخصيص)', 'MUWTHAQ Approver Name (customizable)')}
                        className="flex-1 min-w-[200px] px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                      />
                      <select
                        value={stageChannel}
                        onChange={(e) => setStageChannel(e.target.value as typeof stageChannel)}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                      >
                        <option value="both">{t(lang, 'داخل المنصة + بريد', 'In-App + Email')}</option>
                        <option value="in_app">{t(lang, 'داخل المنصة', 'In-App')}</option>
                        <option value="email">{t(lang, 'عبر البريد', 'Email')}</option>
                      </select>
                      <button
                        type="button"
                        disabled={busy || !stageApproverName.trim()}
                        onClick={() => handleAddApprovalStage(rep.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#04739B] border border-[#04739B]/40 hover:bg-[#04739B]/5 rounded-lg whitespace-nowrap shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{t(lang, 'إضافة مرحلة اعتماد', 'Add Stage')}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}

import type { Router, Request, Response } from 'express';
import { addDaysYmd, toDateYmdInTimezone } from '../../domain/calendar.ts';
import {
  applyInvoiceEditWithApprovalGuard,
  computeInvoiceBalanceMinor,
  computePerCurrencyFinanceSummary,
  formatMinorCurrency,
  validateInvoiceSendGate,
} from '../../domain/finance.ts';
import {
  allocateMonthlyTarget,
  buildMondayToSundayWeeks,
  computeOfficialKpiSummary,
  isCountableProductionForKpi,
  isCountableScriptForKpi,
  resolveWeekIndexForDate,
  validateManualWeeklyOverride,
} from '../../domain/kpi.ts';
import {
  canApproveMawthoqReport,
  canCloseReports,
  canManageFinancialDelegations,
  canManageSettingsAndTargets,
  hasFinancePermission,
  isGmAdmin,
  isMawthoq,
} from '../../domain/rbac.ts';
import type {
  ContractKey,
  EmailOutboxItem,
  FinancialDelegation,
  FinanceContract,
  FinanceInvoice,
  FinancePermission,
  KpiReport,
  KpiReportItemDecision,
  MonthlyTarget,
  ReportApprovalStage,
  ReportType,
} from '../../domain/types.ts';
import {
  buildBilingualProgressSummary,
  exportInvoiceToPdf,
  exportKpiReportToDocx,
  exportKpiReportToPdf,
  exportKpiReportToXlsx,
} from '../exporters.ts';
import { dispatchOutboxEmail } from '../mailer.ts';
import { newId } from '../store.ts';
import type { RouteContext } from './workflow.ts';

export function registerKpiFinanceRoutes(router: Router, ctx: RouteContext): void {
  const { store, broadcastUpdate, getActor } = ctx;

  // ==================== MONTHLY TARGETS (§9: Walid ONLY) ====================
  router.post('/targets', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!canManageSettingsAndTargets(actor)) {
      return res.status(403).json({ error: 'إدخال وتعديل المستهدفات الشهرية متاح لوليد (المدير العام) فقط.' });
    }
    const reportType = String(req.body?.reportType ?? '') as ReportType;
    const monthKey = String(req.body?.monthKey ?? '');
    const reason = String(req.body?.reason ?? '').trim() || 'تحديد المستهدف التعاقدي الشهري';
    if (!['video_telegraph', 'script_fouda'].includes(reportType) || !/^\d{4}-\d{2}$/.test(monthKey)) {
      return res.status(400).json({ error: 'نوع التقرير أو الشهر (YYYY-MM) غير صالح.' });
    }

    const result = store.mutate((state) => {
      let monthlyTarget = Number(req.body?.monthlyTarget);
      if (req.body?.copyFromMonth) {
        const prev = state.monthlyTargets.find(
          (t) => t.reportType === reportType && t.monthKey === String(req.body.copyFromMonth),
        );
        if (!prev) throw new Error('لا يوجد مستهدف في الشهر السابق للنسخ منه.');
        monthlyTarget = prev.monthlyTarget;
      }

      if (!Number.isInteger(monthlyTarget) || monthlyTarget < 0) {
        throw new Error('المستهدف الشهري يجب أن يكون عددًا صحيحًا غير سالب.');
      }

      const auto = allocateMonthlyTarget(monthKey, monthlyTarget, state.calendar);
      let weeklyAllocations = auto.allocations;
      let isManualOverride = false;

      if (Array.isArray(req.body?.manualWeeklyCounts) && req.body.manualWeeklyCounts.length > 0) {
        const counts = req.body.manualWeeklyCounts.map(Number);
        if (counts.length !== weeklyAllocations.length) {
          throw new Error(`عدد الأسابيع يجب أن يساوي ${weeklyAllocations.length}.`);
        }
        const check = validateManualWeeklyOverride(monthlyTarget, counts);
        if (!check.valid) throw new Error(check.errorAr || 'توزيع يدوي غير صالح.');
        weeklyAllocations = weeklyAllocations.map((w, i) => ({ ...w, targetCount: counts[i] }));
        isManualOverride = true;
      } else if (auto.requiresManualDistribution) {
        return {
          requiresManualDistribution: true,
          warningAr: auto.warningAr,
          warningEn: auto.warningEn,
          weeklyAllocations: auto.allocations,
        };
      }

      const now = new Date().toISOString();
      const existing = state.monthlyTargets.find(
        (t) => t.reportType === reportType && t.monthKey === monthKey,
      );
      if (existing) {
        existing.history.unshift({
          monthlyTarget: existing.monthlyTarget,
          weeklyAllocations: existing.weeklyAllocations,
          reason: existing.reason,
          updatedBy: existing.updatedBy,
          updatedAt: existing.updatedAt,
        });
        existing.monthlyTarget = monthlyTarget;
        existing.weeklyAllocations = weeklyAllocations;
        existing.isManualOverride = isManualOverride;
        existing.reason = reason;
        existing.updatedBy = actor.id;
        existing.updatedAt = now;
        store.appendAudit({
          actorId: actor.id,
          actorName: actor.fullNameAr,
          actorOrg: actor.organization,
          entityType: 'monthly_target',
          entityId: existing.id,
          action: 'target_updated',
          newState: { reportType, monthKey, monthlyTarget, isManualOverride },
          reason,
          visibility: 'shared',
        });
        return { target: existing };
      }

      const created: MonthlyTarget = {
        id: newId('tgt'),
        reportType,
        monthKey,
        monthlyTarget,
        weeklyAllocations,
        isManualOverride,
        reason,
        history: [],
        updatedBy: actor.id,
        updatedAt: now,
      };
      state.monthlyTargets.unshift(created);
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'monthly_target',
        entityId: created.id,
        action: 'target_created',
        newState: { reportType, monthKey, monthlyTarget, isManualOverride },
        reason,
        visibility: 'shared',
      });
      return { target: created };
    });

    broadcastUpdate('shared', 'workspace:updated');
    return res.json(result);
  });

  // Live Official 2-Report KPI Summary (STRICT: exclusively 2 official reports, zero employee KPIs!)
  router.get('/kpi/summary', (req: Request, res: Response) => {
    const state = store.getState();
    const monthKey = String(
      req.query.monthKey || toDateYmdInTimezone(new Date().toISOString(), state.settings.defaultReportTimezone).slice(0, 7),
    );
    const videoTarget = state.monthlyTargets.find((t) => t.reportType === 'video_telegraph' && t.monthKey === monthKey) ?? null;
    const scriptTarget = state.monthlyTargets.find((t) => t.reportType === 'script_fouda' && t.monthKey === monthKey) ?? null;

    const video = computeOfficialKpiSummary({
      reportType: 'video_telegraph',
      monthKey,
      targetRecord: videoTarget,
      scripts: state.scripts,
      orders: state.orders,
      extraRequests: state.extraProductionRequests,
      reports: state.kpiReports,
      calendar: state.calendar,
      timezone: state.settings.defaultReportTimezone,
    });

    const script = computeOfficialKpiSummary({
      reportType: 'script_fouda',
      monthKey,
      targetRecord: scriptTarget,
      scripts: state.scripts,
      orders: state.orders,
      extraRequests: state.extraProductionRequests,
      reports: state.kpiReports,
      calendar: state.calendar,
      timezone: state.settings.defaultReportTimezone,
    });

    return res.json({ monthKey, video, script });
  });

  // ==================== REPORT CLOSING, ROLLOVER & SNAPSHOTS (§9: Walid ONLY) ====================
  router.post('/reports/close', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!canCloseReports(actor)) {
      return res.status(403).json({ error: 'إغلاق التقارير واختيار بنودها والترحيل متاح لوليد (المدير العام) فقط.' });
    }
    const reportType = String(req.body?.reportType ?? '') as ReportType;
    const monthKey = String(req.body?.monthKey ?? '');
    const closingDateYmd = String(req.body?.closingDateYmd ?? toDateYmdInTimezone(new Date().toISOString(), 'Africa/Cairo'));
    const isSupplementary = Boolean(req.body?.isSupplementary ?? false);
    const decisionsInput: Array<{
      sourceEntityId: string;
      decision: 'included' | 'pending' | 'supplementary' | 'rolled_over';
      rolledOverToMonth?: string;
    }> = Array.isArray(req.body?.decisions) ? req.body.decisions : [];

    if (!['video_telegraph', 'script_fouda'].includes(reportType) || !/^\d{4}-\d{2}$/.test(monthKey)) {
      return res.status(400).json({ error: 'بيانات الإغلاق غير صالحة.' });
    }

    const result = store.mutate((state) => {
      const tz = state.settings.defaultReportTimezone;
      const weeks = buildMondayToSundayWeeks(monthKey, state.calendar);

      // Hard anti-duplicate set across ALL previously closed/sent/approved reports (including other months & supplementary)
      const alreadyClaimedIds = new Set<string>();
      for (const rep of state.kpiReports) {
        if (rep.reportType !== reportType) continue;
        // Skip superseded older versions that were reopened
        const supersededByNewer = state.kpiReports.some((r2) => r2.previousVersionId === rep.id);
        if (supersededByNewer) continue;
        for (const it of rep.items) {
          if (it.decision === 'included' || it.decision === 'supplementary') {
            alreadyClaimedIds.add(it.sourceEntityId);
          }
        }
      }

      const items: KpiReportItemDecision[] = [];
      for (const d of decisionsInput) {
        if ((d.decision === 'included' || d.decision === 'supplementary') && alreadyClaimedIds.has(d.sourceEntityId)) {
          throw new Error(`ممنوع التكرار: المادة (${d.sourceEntityId}) مدرجة مسبقًا في تقرير مغلق آخر أو تقرير تكميلي.`);
        }

        if (reportType === 'script_fouda') {
          const sc = state.scripts.find((s) => s.id === d.sourceEntityId);
          if (!sc || !isCountableScriptForKpi(sc)) continue;
          const delYmd = toDateYmdInTimezone(sc.firstDeliveredAt!, tz);
          items.push({
            sourceEntityId: sc.id,
            sourceType: 'script',
            topicCode: sc.topicCode,
            titleAr: sc.titleAr,
            titleEn: sc.titleEn,
            decision: d.decision,
            rolledOverToMonth: d.decision === 'rolled_over' ? d.rolledOverToMonth || null : null,
            materialType: 'script',
            language: 'ar',
            deliveryDateUtc: sc.firstDeliveredAt!,
            writingDateUtc: sc.writtenAt,
            editingDateUtc: null,
            statusLabel: sc.status,
            publishingStatus: sc.publishingStatus,
            filesLink: sc.externalLink,
            socialLinks: sc.publishingLinks.map((l) => l.url),
            scriptLink: sc.externalLink,
            weekIndex: resolveWeekIndexForDate(delYmd, weeks),
          });
        } else {
          const ord = state.orders.find((o) => o.id === d.sourceEntityId);
          if (!ord || !isCountableProductionForKpi(ord, state.extraProductionRequests)) continue;
          const delYmd = toDateYmdInTimezone(ord.firstOfficialDeliveredAt!, tz);
          items.push({
            sourceEntityId: ord.id,
            sourceType: 'production_order',
            topicCode: ord.topicCode,
            titleAr: ord.titleAr,
            titleEn: ord.titleEn,
            decision: d.decision,
            rolledOverToMonth: d.decision === 'rolled_over' ? d.rolledOverToMonth || null : null,
            materialType: ord.materialType,
            language: ord.language,
            deliveryDateUtc: ord.firstOfficialDeliveredAt!,
            writingDateUtc: null,
            editingDateUtc: ord.editingFinishedAt,
            statusLabel: ord.status,
            publishingStatus: ord.publishingStatus,
            filesLink: ord.driveDeliveryLink,
            socialLinks: ord.publishingLinks.map((l) => l.url),
            scriptLink: null,
            weekIndex: resolveWeekIndexForDate(delYmd, weeks),
          });
        }
      }

      const targetRecord = state.monthlyTargets.find((t) => t.reportType === reportType && t.monthKey === monthKey) ?? null;
      const now = new Date().toISOString();
      const report: KpiReport = {
        id: newId('rep'),
        reportType,
        monthKey,
        versionNumber: 1,
        isSupplementary,
        closingDateYmd,
        status: 'closed',
        items,
        monthlyTargetAtClose: targetRecord ? targetRecord.monthlyTarget : null,
        weeklyAllocationsAtClose: targetRecord
          ? targetRecord.weeklyAllocations
          : weeks.map((w) => ({ ...w, targetCount: 0 })),
        approvalStages: [],
        reopenReason: null,
        previousVersionId: null,
        closedBy: actor.id,
        closedAt: now,
        sentAt: null,
        createdAt: now,
        updatedAt: now,
      };
      state.kpiReports.unshift(report);

      // §10: Auto-create DRAFT invoice on report close ONLY if Finance enabled, contract configured, and NO monthly invoice exists yet (prevent duplicates on supplementary close!)
      let autoDraftedInvoice: FinanceInvoice | null = null;
      if (state.settings.financeModuleEnabled && !isSupplementary) {
        const contract = state.financeContracts.find((c) => c.contractKey === reportType);
        const alreadyExists = state.financeInvoices.some(
          (inv) => inv.contractKey === reportType && inv.monthKey === monthKey,
        );
        if (contract && !alreadyExists) {
          const seq = contract.nextSequence++;
          const invNum = `${contract.invoicePrefix}-${monthKey.replace('-', '')}-${String(seq).padStart(3, '0')}`;
          autoDraftedInvoice = {
            id: newId('inv'),
            contractId: contract.id,
            contractKey: contract.contractKey,
            monthKey,
            invoiceNumber: invNum,
            linkedReportId: report.id,
            currency: contract.currency,
            amountMinor: contract.monthlyAmountMinor, // Fixed full monthly retainer regardless of deficit/surplus/publishing
            status: 'draft',
            approvalValid: false,
            approvedBy: null,
            approvedAt: null,
            approvalVersion: 1,
            reviewedBy: null,
            reviewedAt: null,
            sentBy: null,
            sentAt: null,
            dueDate: addDaysYmd(closingDateYmd, contract.dueDays),
            uploadedPdfName: null,
            senderDetails: contract.senderDetails,
            recipientDetails: contract.recipientDetails,
            attachments: [],
            claimBundleEmailDraft: null,
            createdBy: actor.id,
            createdAt: now,
            updatedAt: now,
          };
          state.financeInvoices.unshift(autoDraftedInvoice);
          store.appendAudit({
            actorId: actor.id,
            actorName: actor.fullNameAr,
            actorOrg: actor.organization,
            entityType: 'finance_invoice',
            entityId: autoDraftedInvoice.id,
            action: 'invoice_auto_drafted_on_report_close',
            newState: { invoiceNumber: invNum, amountMinor: contract.monthlyAmountMinor, currency: contract.currency },
            isFinancial: true,
            visibility: 'finance_only',
          });
        }
      }

      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'kpi_report',
        entityId: report.id,
        action: 'report_closed',
        newState: { reportType, monthKey, closingDateYmd, includedCount: items.filter((i) => i.decision === 'included' || i.decision === 'supplementary').length },
        visibility: 'shared',
      });

      return { report, autoDraftedInvoice };
    });

    broadcastUpdate('shared', 'workspace:updated');
    return res.status(201).json(result);
  });

  // Reopen closed report with reason -> issues new version & requires fresh approval (never mutates closed snapshot!)
  router.post('/reports/:id/reopen', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!canCloseReports(actor)) return res.status(403).json({ error: 'إعادة فتح التقرير متاحة لوليد فقط.' });
    const reason = String(req.body?.reason ?? '').trim();
    if (!reason) return res.status(400).json({ error: 'يجب كتابة سبب إعادة فتح التقرير.' });

    const newVersion = store.mutate((state) => {
      const oldRep = state.kpiReports.find((r) => r.id === req.params.id);
      if (!oldRep) throw new Error('التقرير غير موجود.');
      const now = new Date().toISOString();
      const cloned: KpiReport = {
        ...JSON.parse(JSON.stringify(oldRep)),
        id: newId('rep'),
        versionNumber: oldRep.versionNumber + 1,
        status: 'draft',
        approvalStages: [],
        reopenReason: reason,
        previousVersionId: oldRep.id,
        closedAt: null,
        sentAt: null,
        createdAt: now,
        updatedAt: now,
      };
      state.kpiReports.unshift(cloned);
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'kpi_report',
        entityId: cloned.id,
        action: 'report_reopened_new_version',
        oldState: { previousVersionId: oldRep.id, versionNumber: oldRep.versionNumber },
        newState: { versionNumber: cloned.versionNumber, status: 'draft' },
        reason,
        visibility: 'shared',
      });
      return cloned;
    });

    broadcastUpdate('shared', 'workspace:updated');
    return res.status(201).json({ report: newVersion });
  });

  // Send report to Mawthoq (CRITICAL §9: Sending ≠ Approval, and NEVER attaches invoice!)
  router.post('/reports/:id/send', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!canCloseReports(actor)) return res.status(403).json({ error: 'إرسال التقرير الرسمي متاح لوليد فقط.' });
    const report = store.mutate((state) => {
      const r = state.kpiReports.find((x) => x.id === req.params.id);
      if (!r) throw new Error('التقرير غير موجود.');
      const now = new Date().toISOString();
      r.status = r.approvalStages.length > 0 ? 'pending_approval' : 'sent';
      r.sentAt = now;
      r.updatedAt = now;
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'kpi_report',
        entityId: r.id,
        action: 'report_sent_to_mawthoq',
        newState: { status: r.status, sentAt: now },
        visibility: 'shared',
      });
      return r;
    });
    broadcastUpdate('shared', 'workspace:updated');
    return res.json({ report });
  });

  // Configure customizable Mawthoq report approval stages (NO hardcoded approver names like Mandrawi!)
  router.post('/reports/:id/approval-stages', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isMawthoq(actor) && !isGmAdmin(actor)) {
      return res.status(403).json({ error: 'تحديد مراحل اعتماد التقرير متاح لموثق أو وليد فقط.' });
    }
    const stagesIn = Array.isArray(req.body?.stages) ? req.body.stages : [];
    if (stagesIn.length === 0) return res.status(400).json({ error: 'أضف مرحلة اعتماد واحدة على الأقل.' });

    const report = store.mutate((state) => {
      const r = state.kpiReports.find((x) => x.id === req.params.id);
      if (!r) throw new Error('التقرير غير موجود.');
      r.approvalStages = stagesIn.map((st: Record<string, unknown>, idx: number): ReportApprovalStage => ({
        id: newId('ras'),
        stageOrder: idx + 1,
        approverName: String(st.approverName ?? '').trim() || `Approver ${idx + 1}`,
        approverUserId: st.approverUserId ? String(st.approverUserId) : null,
        channel: (['in_app', 'email', 'both'].includes(String(st.channel)) ? st.channel : 'both') as 'in_app' | 'email' | 'both',
        status: 'pending',
        decidedAt: null,
        proofRef: null,
        attachmentUrl: null,
        recordedBy: null,
        notes: null,
      }));
      if (r.status === 'sent') r.status = 'pending_approval';
      r.updatedAt = new Date().toISOString();
      return r;
    });
    broadcastUpdate('shared', 'workspace:updated');
    return res.json({ report });
  });

  // Approve/request revision on a report stage (in-app OR logging external approval with proof & recorder)
  router.post('/reports/:id/approve-stage', (req: Request, res: Response) => {
    const actor = getActor(req);
    const isExternalLog = Boolean(req.body?.isExternalApprovalLog);
    if (!canApproveMawthoqReport(actor) && !(isExternalLog && isGmAdmin(actor))) {
      return res.status(403).json({ error: 'اعتماد التقرير متاح لمعتمدي موثق فقط (أو تسجيل موافقة خارجية بإثبات بواسطة وليد).' });
    }
    const stageId = String(req.body?.stageId ?? '');
    const decision = req.body?.decision === 'approved' ? 'approved' : 'revision_needed';
    const proofRef = String(req.body?.proofRef ?? '').trim();
    if (isExternalLog && !proofRef) {
      return res.status(400).json({ error: 'يجب إرفاق إثبات/مرجع الموافقة الخارجية.' });
    }

    const report = store.mutate((state) => {
      const r = state.kpiReports.find((x) => x.id === req.params.id);
      if (!r) throw new Error('التقرير غير موجود.');
      const st = r.approvalStages.find((s) => s.id === stageId);
      if (!st) throw new Error('مرحلة الاعتماد غير موجودة.');
      const priorIncomplete = r.approvalStages.some((s) => s.stageOrder < st.stageOrder && s.status !== 'approved');
      if (priorIncomplete) throw new Error('يجب اعتماد المراحل السابقة بالترتيب أولاً.');

      const now = new Date().toISOString();
      st.status = decision;
      st.decidedAt = String(req.body?.decidedAt || now);
      st.proofRef = proofRef || (isExternalLog ? null : 'In-App Authenticated Approval');
      st.attachmentUrl = req.body?.attachmentUrl ? String(req.body.attachmentUrl) : null;
      st.recordedBy = actor.fullNameAr;
      st.notes = req.body?.notes ? String(req.body.notes) : null;

      if (decision === 'revision_needed') {
        r.status = 'revision_needed';
      } else {
        const allApproved = r.approvalStages.every((s) => s.status === 'approved');
        r.status = allApproved ? 'final_approved' : 'pending_approval';
      }
      r.updatedAt = now;
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'kpi_report',
        entityId: r.id,
        action: `report_stage_${decision}`,
        newState: { stageOrder: st.stageOrder, status: r.status, proofRef: st.proofRef },
        visibility: 'shared',
      });
      return r;
    });

    broadcastUpdate('shared', 'workspace:updated');
    return res.json({ report });
  });

  // Real RTL Exports: XLSX, DOCX, PDF, AR Summary, EN Summary (§9)
  router.get('/exports/kpi/:reportId/:format', async (req: Request, res: Response) => {
    const actor = getActor(req);
    const state = store.getState();
    const report = state.kpiReports.find((r) => r.id === req.params.reportId);
    if (!report) return res.status(404).json({ error: 'التقرير غير موجود.' });
    if (isMawthoq(actor) && ['draft', 'internal_review', 'closed'].includes(report.status)) {
      return res.status(403).json({ error: 'هذا التقرير لم يُرسل رسميًا لموثق بعد.' });
    }

    const fmt = String(req.params.format).toLowerCase();
    const baseName = `${report.reportType}-${report.monthKey}-v${report.versionNumber}`;
    if (fmt === 'xlsx') {
      const buf = await exportKpiReportToXlsx(report);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${baseName}.xlsx"`);
      return res.send(buf);
    }
    if (fmt === 'docx') {
      const buf = await exportKpiReportToDocx(report);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="${baseName}.docx"`);
      return res.send(buf);
    }
    if (fmt === 'pdf') {
      const buf = await exportKpiReportToPdf(report);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${baseName}.pdf"`);
      return res.send(buf);
    }
    if (fmt === 'summary-ar' || fmt === 'summary-en') {
      const text = buildBilingualProgressSummary(report, fmt === 'summary-ar' ? 'ar' : 'en');
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.send(text);
    }
    return res.status(400).json({ error: 'صيغة تصدير غير مدعومة.' });
  });

  // ==================== PRIVATE FINANCE MODULE (§10) ====================
  // Financial Delegation Management (Walid ONLY, no re-delegation!)
  router.post('/finance/delegations', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!canManageFinancialDelegations(actor)) {
      return res.status(403).json({ error: 'التفويض المالي متاح لوليد فقط ولا يُسمح بإعادة التفويض.' });
    }
    const granteeUserId = String(req.body?.granteeUserId ?? '');
    const permissions = (Array.isArray(req.body?.permissions) ? req.body.permissions : []) as FinancePermission[];
    const contractScope = (['all', 'video_telegraph', 'script_fouda'].includes(req.body?.contractScope)
      ? req.body.contractScope
      : 'all') as 'all' | ContractKey;

    if (!granteeUserId || permissions.length === 0) {
      return res.status(400).json({ error: 'اختر الموظف والصلاحيات المالية المطلوبة.' });
    }

    const del = store.mutate((state) => {
      const target = state.users.find((u) => u.id === granteeUserId && u.organization === 'telegraph');
      if (!target) throw new Error('يمكن منح التفويض المالي لموظف تليجراف فقط.');
      const item: FinancialDelegation = {
        id: newId('fdel'),
        granteeUserId: target.id,
        grantedByUserId: actor.id,
        permissions,
        contractScope,
        expiresAt: req.body?.expiresAt ? String(req.body.expiresAt) : null,
        revokedAt: null,
        revokedBy: null,
        revokeReason: null,
        canRedelegate: false,
        createdAt: new Date().toISOString(),
      };
      state.financialDelegations.unshift(item);
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'financial_delegation',
        entityId: item.id,
        action: 'delegation_granted',
        newState: { granteeUserId: target.id, permissions, contractScope, expiresAt: item.expiresAt },
        isFinancial: true,
        visibility: 'finance_only',
      });
      return item;
    });

    broadcastUpdate('finance', 'workspace:updated');
    return res.status(201).json({ delegation: del });
  });

  router.post('/finance/delegations/:id/revoke', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!canManageFinancialDelegations(actor)) {
      return res.status(403).json({ error: 'سحب التفويض المالي متاح لوليد فقط.' });
    }
    const del = store.mutate((state) => {
      const found = state.financialDelegations.find((d) => d.id === req.params.id);
      if (!found) throw new Error('التفويض غير موجود.');
      found.revokedAt = new Date().toISOString();
      found.revokedBy = actor.id;
      found.revokeReason = req.body?.reason ? String(req.body.reason) : 'تم السحب من وليد';
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'financial_delegation',
        entityId: found.id,
        action: 'delegation_revoked',
        newState: { revokedAt: found.revokedAt },
        reason: found.revokeReason,
        isFinancial: true,
        visibility: 'finance_only',
      });
      return found;
    });
    broadcastUpdate('finance', 'workspace:updated');
    return res.json({ delegation: del });
  });

  // Configure 2 independent fixed monthly retainer contracts (Walid ONLY)
  router.post('/finance/contracts', (req: Request, res: Response) => {
    const actor = getActor(req);
    if (!isGmAdmin(actor)) {
      return res.status(403).json({ error: 'ضبط العقود المالية متاح لوليد (المدير العام) فقط.' });
    }
    const contractKey = String(req.body?.contractKey ?? '') as ContractKey;
    const currency = String(req.body?.currency ?? '').trim().toUpperCase();
    const monthlyAmountMinor = Number(req.body?.monthlyAmountMinor);
    if (!['video_telegraph', 'script_fouda'].includes(contractKey) || !currency || !Number.isInteger(monthlyAmountMinor) || monthlyAmountMinor < 0) {
      return res.status(400).json({ error: 'بيانات العقد غير صالحة (المبلغ بوحدات العملة الصغرى الصحيحة والعملة مطلوبان).' });
    }

    const contract = store.mutate((state) => {
      const now = new Date().toISOString();
      const existing = state.financeContracts.find((c) => c.contractKey === contractKey);
      const data: FinanceContract = {
        id: existing?.id ?? newId('fcon'),
        contractKey,
        beneficiaryNameAr: contractKey === 'video_telegraph' ? 'تليجراف مصر (الفيديو)' : 'محمد فودة (الإسكربتات)',
        beneficiaryNameEn: contractKey === 'video_telegraph' ? 'Telegraph Egypt (Video)' : 'Mohamed Fouda (Scripts)',
        currency,
        monthlyAmountMinor,
        effectiveFrom: String(req.body?.effectiveFrom ?? now.slice(0, 10)),
        effectiveTo: req.body?.effectiveTo ? String(req.body.effectiveTo) : null,
        dueDays: Number(req.body?.dueDays ?? 15),
        invoicePrefix: String(req.body?.invoicePrefix ?? (contractKey === 'video_telegraph' ? 'TG-INV' : 'MF-INV')).trim(),
        nextSequence: existing?.nextSequence ?? Number(req.body?.nextSequence ?? 1),
        senderDetails: String(req.body?.senderDetails ?? ''),
        recipientDetails: String(req.body?.recipientDetails ?? ''),
        bankDetails: String(req.body?.bankDetails ?? ''),
        templateNotes: String(req.body?.templateNotes ?? ''),
        updatedBy: actor.id,
        updatedAt: now,
      };
      if (existing) Object.assign(existing, data);
      else state.financeContracts.push(data);

      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'finance_contract',
        entityId: data.id,
        action: existing ? 'contract_updated' : 'contract_created',
        newState: { contractKey, currency, monthlyAmountMinor },
        isFinancial: true,
        visibility: 'finance_only',
      });
      return data;
    });

    broadcastUpdate('finance', 'workspace:updated');
    return res.json({ contract });
  });

  // Finance Ledger Summary (Strict per-currency totals, never mixes currencies!)
  router.get('/finance/summary', (req: Request, res: Response) => {
    const actor = getActor(req);
    const state = store.getState();
    if (!hasFinancePermission(actor, state.financialDelegations, 'view', 'all')) {
      return res.status(403).json({ error: 'لا تملك صلاحية الوصول للنظام المالي.' });
    }
    store.mutate(() => {
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'finance',
        entityId: 'summary',
        action: 'finance_summary_viewed',
        isFinancial: true,
        visibility: 'finance_only',
      });
    });
    const allowedInvoices = state.financeInvoices.filter((inv) =>
      hasFinancePermission(actor, state.financialDelegations, 'view', inv.contractKey),
    );
    const allowedCollections = state.financeCollections.filter((col) =>
      hasFinancePermission(actor, state.financialDelegations, 'view', col.contractKey),
    );
    const todayYmd = toDateYmdInTimezone(new Date().toISOString(), state.settings.defaultReportTimezone);
    return res.json({
      currencies: computePerCurrencyFinanceSummary(allowedInvoices, allowedCollections, todayYmd),
    });
  });

  // Create manual invoice or uploaded ready PDF invoice
  router.post('/finance/invoices', (req: Request, res: Response) => {
    const actor = getActor(req);
    const state = store.getState();
    const contractKey = String(req.body?.contractKey ?? '') as ContractKey;
    const permNeeded: FinancePermission = req.body?.uploadedPdfName ? 'upload' : 'create';
    if (!hasFinancePermission(actor, state.financialDelegations, permNeeded, contractKey)) {
      return res.status(403).json({ error: 'ليس لديك صلاحية إنشاء أو رفع فاتورة لهذا العقد.' });
    }
    const monthKey = String(req.body?.monthKey ?? '');
    if (!['video_telegraph', 'script_fouda'].includes(contractKey) || !/^\d{4}-\d{2}$/.test(monthKey)) {
      return res.status(400).json({ error: 'بيانات العقد أو الشهر غير صالحة.' });
    }

    const inv = store.mutate((st) => {
      const contract = st.financeContracts.find((c) => c.contractKey === contractKey);
      if (!contract) throw new Error('يجب ضبط العقد المالي أولاً قبل إنشاء الفاتورة.');
      if (st.financeInvoices.some((x) => x.contractKey === contractKey && x.monthKey === monthKey)) {
        throw new Error(`توجد فاتورة شهرية مسبقًا لهذا العقد في شهر ${monthKey} (منع التكرار).`);
      }
      const now = new Date().toISOString();
      const seq = contract.nextSequence++;
      const invoiceNumber =
        String(req.body?.invoiceNumber ?? '').trim() ||
        `${contract.invoicePrefix}-${monthKey.replace('-', '')}-${String(seq).padStart(3, '0')}`;
      const amountMinor =
        typeof req.body?.amountMinor === 'number' && Number.isInteger(req.body.amountMinor)
          ? req.body.amountMinor
          : contract.monthlyAmountMinor;

      const created: FinanceInvoice = {
        id: newId('inv'),
        contractId: contract.id,
        contractKey,
        monthKey,
        invoiceNumber,
        linkedReportId: req.body?.linkedReportId ? String(req.body.linkedReportId) : null,
        currency: contract.currency,
        amountMinor,
        status: 'draft',
        approvalValid: false,
        approvedBy: null,
        approvedAt: null,
        approvalVersion: 1,
        reviewedBy: null,
        reviewedAt: null,
        sentBy: null,
        sentAt: null,
        dueDate: String(req.body?.dueDate || addDaysYmd(now.slice(0, 10), contract.dueDays)),
        uploadedPdfName: req.body?.uploadedPdfName ? String(req.body.uploadedPdfName) : null,
        senderDetails: String(req.body?.senderDetails || contract.senderDetails),
        recipientDetails: String(req.body?.recipientDetails || contract.recipientDetails),
        attachments: Array.isArray(req.body?.attachments) ? req.body.attachments.map(String) : [],
        claimBundleEmailDraft: null,
        createdBy: actor.id,
        createdAt: now,
        updatedAt: now,
      };
      st.financeInvoices.unshift(created);
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'finance_invoice',
        entityId: created.id,
        action: 'invoice_created',
        newState: { invoiceNumber, amountMinor, currency: created.currency },
        isFinancial: true,
        visibility: 'finance_only',
      });
      return created;
    });

    broadcastUpdate('finance', 'workspace:updated');
    return res.status(201).json({ invoice: inv });
  });

  // Edit invoice — AUTOMATICALLY invalidates approval if sensitive fields change (§10)
  router.patch('/finance/invoices/:id', (req: Request, res: Response) => {
    const actor = getActor(req);
    const result = store.mutate((st) => {
      const idx = st.financeInvoices.findIndex((i) => i.id === req.params.id);
      if (idx < 0) throw new Error('الفاتورة غير موجودة.');
      const existing = st.financeInvoices[idx];
      if (!hasFinancePermission(actor, st.financialDelegations, 'edit', existing.contractKey)) {
        throw new Error('FORBIDDEN: لا تملك صلاحية تعديل هذه الفاتورة.');
      }
      const guarded = applyInvoiceEditWithApprovalGuard(existing, {
        amountMinor: req.body?.amountMinor !== undefined ? Number(req.body.amountMinor) : undefined,
        senderDetails: req.body?.senderDetails !== undefined ? String(req.body.senderDetails) : undefined,
        recipientDetails: req.body?.recipientDetails !== undefined ? String(req.body.recipientDetails) : undefined,
        dueDate: req.body?.dueDate !== undefined ? String(req.body.dueDate) : undefined,
        uploadedPdfName: req.body?.uploadedPdfName !== undefined ? String(req.body.uploadedPdfName) : undefined,
        attachments: Array.isArray(req.body?.attachments) ? req.body.attachments.map(String) : undefined,
      });
      st.financeInvoices[idx] = guarded.updated;
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'finance_invoice',
        entityId: existing.id,
        action: guarded.approvalInvalidated ? 'invoice_edited_approval_invalidated' : 'invoice_edited',
        oldState: { amountMinor: existing.amountMinor, approvalValid: existing.approvalValid },
        newState: { amountMinor: guarded.updated.amountMinor, approvalValid: guarded.updated.approvalValid },
        isFinancial: true,
        visibility: 'finance_only',
      });
      return guarded;
    });
    broadcastUpdate('finance', 'workspace:updated');
    return res.json(result);
  });

  // Review invoice (separate step)
  router.post('/finance/invoices/:id/review', (req: Request, res: Response) => {
    const actor = getActor(req);
    const inv = store.mutate((st) => {
      const found = st.financeInvoices.find((i) => i.id === req.params.id);
      if (!found) throw new Error('الفاتورة غير موجودة.');
      if (!hasFinancePermission(actor, st.financialDelegations, 'edit', found.contractKey)) {
        throw new Error('FORBIDDEN: لا تملك صلاحية مراجعة الفاتورة.');
      }
      found.status = 'reviewed';
      found.reviewedBy = actor.id;
      found.reviewedAt = new Date().toISOString();
      found.updatedAt = found.reviewedAt;
      return found;
    });
    broadcastUpdate('finance', 'workspace:updated');
    return res.json({ invoice: inv });
  });

  // Approve invoice (Walid or explicitly delegated `approve` permission)
  router.post('/finance/invoices/:id/approve', (req: Request, res: Response) => {
    const actor = getActor(req);
    const inv = store.mutate((st) => {
      const found = st.financeInvoices.find((i) => i.id === req.params.id);
      if (!found) throw new Error('الفاتورة غير موجودة.');
      if (!hasFinancePermission(actor, st.financialDelegations, 'approve', found.contractKey)) {
        throw new Error('FORBIDDEN: اعتماد الفواتير يتطلب صلاحية اعتماد صريحة من وليد أو تفويض سارٍ.');
      }
      const now = new Date().toISOString();
      found.approvalValid = true;
      found.approvedBy = actor.id;
      found.approvedAt = now;
      found.status = 'approved';
      found.updatedAt = now;
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'finance_invoice',
        entityId: found.id,
        action: 'invoice_approved',
        newState: { approvalValid: true, approvalVersion: found.approvalVersion },
        isFinancial: true,
        visibility: 'finance_only',
      });
      return found;
    });
    broadcastUpdate('finance', 'workspace:updated');
    return res.json({ invoice: inv });
  });

  // Prepare Monthly Claim Bundle (Invoice PDF + AR/EN Reports + KPI PDF + Approval Proofs + Reviewable English Email Draft — NEVER auto-sends!)
  router.post('/finance/invoices/:id/prepare-claim', (req: Request, res: Response) => {
    const actor = getActor(req);
    const bundle = store.mutate((st) => {
      const inv = st.financeInvoices.find((i) => i.id === req.params.id);
      if (!inv) throw new Error('الفاتورة غير موجودة.');
      if (!hasFinancePermission(actor, st.financialDelegations, 'view', inv.contractKey)) {
        throw new Error('FORBIDDEN: لا تملك صلاحية تجهيز المطالبة المالية.');
      }
      const linkedReport = inv.linkedReportId ? st.kpiReports.find((r) => r.id === inv.linkedReportId) : null;
      const contract = st.financeContracts.find((c) => c.id === inv.contractId);
      const formattedAmount = formatMinorCurrency(inv.amountMinor, inv.currency, 'en');
      const proofs = linkedReport
        ? linkedReport.approvalStages
            .filter((s) => s.status === 'approved')
            .map((s) => `- Stage ${s.stageOrder} (${s.approverName}): Approved at ${s.decidedAt} | Proof: ${s.proofRef}`)
        : [];

      const emailDraft = [
        `Subject: Monthly Claim & Invoice ${inv.invoiceNumber} — ${contract?.beneficiaryNameEn || inv.contractKey} (${inv.monthKey})`,
        '',
        'Dear MUWTHAQ Finance & Operations Team,',
        '',
        `Please find attached the monthly claim bundle for ${inv.monthKey}:`,
        `1. Invoice PDF: ${inv.invoiceNumber} — Fixed Monthly Amount: ${formattedAmount} (Due: ${inv.dueDate})`,
        linkedReport ? `2. Official Monthly KPI Report PDF (${linkedReport.monthKey} v${linkedReport.versionNumber})` : '2. Official Monthly KPI Report (Pending Link)',
        '3. Bilingual Progress Summaries (Arabic & English)',
        proofs.length > 0 ? `4. Approval Proofs:\n${proofs.join('\n')}` : '4. Approval Proofs: Attached',
        '',
        'Kindly confirm receipt and advise on scheduled remittance.',
        '',
        'Best regards,',
        contract?.senderDetails || 'Telegraph Egypt Management',
      ].join('\n');

      inv.claimBundleEmailDraft = emailDraft;
      inv.updatedAt = new Date().toISOString();
      return {
        invoice: inv,
        autoSent: false, // STRICT: NEVER auto-send on prepare!
        attachmentsManifest: {
          invoicePdfUrl: `/api/exports/invoice/${inv.id}/pdf`,
          kpiPdfUrl: linkedReport ? `/api/exports/kpi/${linkedReport.id}/pdf` : null,
          summaryArUrl: linkedReport ? `/api/exports/kpi/${linkedReport.id}/summary-ar` : null,
          summaryEnUrl: linkedReport ? `/api/exports/kpi/${linkedReport.id}/summary-en` : null,
          approvalProofs: proofs,
        },
        emailDraft,
      };
    });
    broadcastUpdate('finance', 'workspace:updated');
    return res.json(bundle);
  });

  // Send Invoice — HARD SERVER & QUEUE APPROVAL GATE (§10)
  router.post('/finance/invoices/:id/send', async (req: Request, res: Response) => {
    const actor = getActor(req);
    const state = store.getState();
    const inv = state.financeInvoices.find((i) => i.id === req.params.id);
    if (!inv) return res.status(404).json({ error: 'الفاتورة غير موجودة.' });

    const gate = validateInvoiceSendGate({
      invoice: inv,
      actor,
      delegations: state.financialDelegations,
    });
    if (!gate.allowed) {
      return res.status(403).json({ error: gate.reasonAr, errorEn: gate.reasonEn });
    }

    const toAddresses: string[] = Array.isArray(req.body?.toAddresses)
      ? req.body.toAddresses.map(String).filter(Boolean)
      : [];
    if (toAddresses.length === 0) {
      return res.status(400).json({ error: 'يجب تحديد بريد المستلم قبل الإرسال.' });
    }

    const accountId = req.body?.accountId ? String(req.body.accountId) : state.emailAccounts[0]?.id ?? null;
    const account = state.emailAccounts.find((a) => a.id === accountId);

    const outboxItem: EmailOutboxItem = {
      id: newId('eml'),
      accountId,
      linkedEntityType: 'finance_invoice',
      linkedEntityId: inv.id,
      isFinancial: true,
      fromAddress: account?.fromAddress || '',
      toAddresses,
      ccAddresses: Array.isArray(req.body?.ccAddresses) ? req.body.ccAddresses.map(String) : [],
      bccAddresses: Array.isArray(req.body?.bccAddresses) ? req.body.bccAddresses.map(String) : [],
      subject: String(req.body?.subject || `Invoice ${inv.invoiceNumber} (${inv.monthKey})`),
      body: String(req.body?.body || inv.claimBundleEmailDraft || `Invoice ${inv.invoiceNumber}`),
      attachments: [`invoice-${inv.invoiceNumber}.pdf`],
      status: 'queued',
      attempts: 1,
      lastError: null,
      sentAt: null,
      createdBy: actor.id,
      createdAt: new Date().toISOString(),
    };

    const dispatch = await dispatchOutboxEmail(outboxItem, account);

    const result = store.mutate((st) => {
      const targetInv = st.financeInvoices.find((i) => i.id === inv.id)!;
      if (dispatch.success) {
        outboxItem.status = 'sent';
        outboxItem.sentAt = new Date().toISOString();
        targetInv.status = 'sent';
        targetInv.sentBy = actor.id;
        targetInv.sentAt = outboxItem.sentAt;
        targetInv.updatedAt = outboxItem.sentAt;
      } else {
        outboxItem.status = 'failed';
        outboxItem.lastError = dispatch.error || 'Email transport not configured';
      }
      st.emailOutbox.unshift(outboxItem);
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'finance_invoice',
        entityId: targetInv.id,
        action: dispatch.success ? 'invoice_sent' : 'invoice_send_failed',
        newState: { outboxId: outboxItem.id, status: outboxItem.status, error: outboxItem.lastError },
        isFinancial: true,
        visibility: 'finance_only',
      });
      return { invoice: targetInv, outboxItem, sent: dispatch.success };
    });

    broadcastUpdate('finance', 'workspace:updated');
    return res.status(dispatch.success ? 200 : 422).json(result);
  });

  // Record partial or full collection
  router.post('/finance/invoices/:id/collections', (req: Request, res: Response) => {
    const actor = getActor(req);
    const amountMinor = Number(req.body?.amountMinor);
    const proofRef = String(req.body?.proofRef ?? '').trim();
    if (!Number.isInteger(amountMinor) || amountMinor <= 0 || !proofRef) {
      return res.status(400).json({ error: 'أدخل مبلغ التحصيل الصحيح وإثبات التحويل.' });
    }

    const result = store.mutate((st) => {
      const inv = st.financeInvoices.find((i) => i.id === req.params.id);
      if (!inv) throw new Error('الفاتورة غير موجودة.');
      if (!hasFinancePermission(actor, st.financialDelegations, 'record_collection', inv.contractKey)) {
        throw new Error('FORBIDDEN: لا تملك صلاحية تسجيل التحصيلات لهذا العقد.');
      }
      const now = new Date().toISOString();
      const col = {
        id: newId('col'),
        invoiceId: inv.id,
        contractKey: inv.contractKey,
        currency: inv.currency,
        amountMinor,
        collectedDate: String(req.body?.collectedDate || now.slice(0, 10)),
        proofRef,
        notes: String(req.body?.notes ?? '').trim(),
        recordedBy: actor.fullNameAr,
        createdAt: now,
      };
      st.financeCollections.unshift(col);
      const bal = computeInvoiceBalanceMinor(inv, st.financeCollections);
      inv.status = bal.derivedStatus;
      inv.updatedAt = now;
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'finance_collection',
        entityId: col.id,
        action: 'collection_recorded',
        newState: { invoiceId: inv.id, amountMinor, currency: col.currency, remainingMinor: bal.remainingMinor },
        isFinancial: true,
        visibility: 'finance_only',
      });
      return { collection: col, balance: bal, invoice: inv };
    });

    broadcastUpdate('finance', 'workspace:updated');
    return res.status(201).json(result);
  });

  // Export Finance Invoice PDF (Strictly requires finance `export` or `view` permission)
  router.get('/exports/invoice/:invoiceId/pdf', async (req: Request, res: Response) => {
    const actor = getActor(req);
    const state = store.getState();
    const inv = state.financeInvoices.find((i) => i.id === req.params.invoiceId);
    if (!inv) return res.status(404).json({ error: 'الفاتورة غير موجودة.' });
    if (!hasFinancePermission(actor, state.financialDelegations, 'export', inv.contractKey) && !hasFinancePermission(actor, state.financialDelegations, 'view', inv.contractKey)) {
      return res.status(403).json({ error: 'لا تملك صلاحية تصدير هذه الفاتورة المالية.' });
    }
    const contract = state.financeContracts.find((c) => c.id === inv.contractId);
    const buf = await exportInvoiceToPdf(inv, contract);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${inv.invoiceNumber}.pdf"`);
    return res.send(buf);
  });
}

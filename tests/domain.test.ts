import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateIncomingRequestTiming,
  formatInTimezone,
  isWorkday,
  computeOperationalSlaMetrics,
} from '../src/domain/calendar.ts';
import {
  allocateMonthlyTarget,
  computeOfficialKpiSummary,
  isCountableProductionForKpi,
  isCountableScriptForKpi,
  recommendEditorForOrder,
  validateManualWeeklyOverride,
} from '../src/domain/kpi.ts';
import {
  applyInvoiceEditWithApprovalGuard,
  computeInvoiceBalanceMinor,
  computePerCurrencyFinanceSummary,
  validateInvoiceSendGate,
} from '../src/domain/finance.ts';
import {
  canApproveMawthoqReport,
  canIssueProductionOrder,
  canManageFinancialDelegations,
  canSelectMawthoqIdeas,
  hasFinancePermission,
  sanitizeStateForUser,
} from '../src/domain/rbac.ts';
import { preparePdfText } from '../src/domain/arabicShaper.ts';
import { describeOrderHandover } from '../src/domain/handover.ts';
import type {
  CalendarConfig,
  ExtraProductionRequest,
  FinancialDelegation,
  FinanceInvoice,
  PlatformState,
  ProductionOrder,
  Script,
  UserAccount,
} from '../src/domain/types.ts';

const defaultCalendar: CalendarConfig = {
  projectId: 'proj_main',
  workdays: [2, 3, 4, 5, 6], // Tue-Sat; Sun(0) & Mon(1) off; Fri(5) workday
  shiftStart: '10:00',
  shiftEnd: '18:00',
  breakMinutes: 60,
  holidays: [],
  exceptions: [],
  missingPublishLinkAlertHours: 48,
  closingReminderDays: [25, 27, 28],
  updatedBy: null,
  updatedAt: '2026-12-01T00:00:00.000Z',
};

function makeUser(overrides: Partial<UserAccount>): UserAccount {
  return {
    id: overrides.id ?? 'u1',
    organization: overrides.organization ?? 'telegraph',
    fullNameAr: overrides.fullNameAr ?? 'مستخدم',
    fullNameEn: overrides.fullNameEn ?? 'User',
    jobTitleAr: overrides.jobTitleAr ?? 'دور',
    jobTitleEn: overrides.jobTitleEn ?? 'Role',
    roles: overrides.roles ?? [],
    managerId: null,
    email: overrides.email ?? null,
    phone: null,
    avatarUrl: null,
    accountStatus: overrides.accountStatus ?? 'active',
    timezone: overrides.timezone ?? 'Africa/Cairo',
    preferredLanguage: 'ar',
    passwordHash: null,
    passwordSalt: null,
    mfaEnabled: false,
    mfaSecret: null,
    firebaseUid: null,
    sessionVersion: 1,
    workScheduleOverride: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

test('Calendar: Tue-Sat default schedule treats Friday as workday and Sun/Mon as off-days with SLA deferral', () => {
  // 2026-12-04 is Friday, 2026-12-06 is Sunday, 2026-12-07 is Monday, 2026-12-08 is Tuesday
  assert.equal(isWorkday('2026-12-04', defaultCalendar), true);
  assert.equal(isWorkday('2026-12-06', defaultCalendar), false);
  assert.equal(isWorkday('2026-12-07', defaultCalendar), false);
  assert.equal(isWorkday('2026-12-08', defaultCalendar), true);

  const timing = evaluateIncomingRequestTiming(
    '2026-12-06T12:00:00.000Z', // Sunday
    '2026-12-07T15:00:00.000Z', // Monday due -> conflicts with Tuesday SLA start!
    defaultCalendar,
    'Africa/Cairo',
  );
  assert.equal(timing.isOffTime, true);
  assert.equal(timing.nextWorkdayYmd, '2026-12-08');
  assert.equal(timing.hasDeadlineConflict, true);
  assert.ok(timing.noticeAr?.includes('2026-12-08'));

  // Cairo vs Dubai IANA formatting differs cleanly without hardcoded offsets
  const cairoStr = formatInTimezone('2026-12-15T10:00:00.000Z', 'Africa/Cairo', 'en');
  const dubaiStr = formatInTimezone('2026-12-15T10:00:00.000Z', 'Asia/Dubai', 'en');
  assert.notEqual(cairoStr, dubaiStr);

  // Justified pause extends operational SLA without hiding original client due breach
  const sla = computeOperationalSlaMetrics({
    slaEffectiveStartUtc: '2026-12-08T08:00:00.000Z',
    clientDueDateUtc: '2026-12-08T16:00:00.000Z',
    completedAtUtc: '2026-12-08T17:30:00.000Z',
    pauseLogs: [
      {
        id: 'p1',
        stage: 'prep',
        reason: 'Waiting for missing Mawthoq drive link',
        justifiedWait: true,
        pausedAt: '2026-12-08T10:00:00.000Z',
        resumedAt: '2026-12-08T12:00:00.000Z',
        actorId: 'mosallam',
      },
    ],
    calendar: defaultCalendar,
  });
  assert.equal(sla.justifiedWaitMinutes, 120);
  assert.equal(sla.exceededOriginalClientDue, true);
  assert.equal(sla.isOperationallyDelayed, false);
});

test('KPI Target Allocator: Largest Remainder guarantees exact sum, manual validation, and zero-workday guard', () => {
  const res = allocateMonthlyTarget('2026-12', 23, defaultCalendar);
  assert.equal(res.requiresManualDistribution, false);
  const sum = res.allocations.reduce((a, w) => a + w.targetCount, 0);
  assert.equal(sum, 23);
  assert.ok(res.allocations.every((w) => Number.isInteger(w.targetCount) && w.targetCount >= 0));

  // Manual override validation
  assert.equal(validateManualWeeklyOverride(23, [6, 5, 6, 6]).valid, true);
  assert.equal(validateManualWeeklyOverride(23, [6, 5, 6, 5]).valid, false);
  assert.equal(validateManualWeeklyOverride(23, [6, -1, 12, 6]).valid, false);

  // Zero workdays guard (no divide by zero)
  const noWorkCalendar: CalendarConfig = { ...defaultCalendar, workdays: [] };
  const zeroRes = allocateMonthlyTarget('2026-12', 20, noWorkCalendar);
  assert.equal(zeroRes.requiresManualDistribution, true);
  assert.ok(zeroRes.warningAr && zeroRes.warningEn);
});

test('Reference Conformance Fixture (§9): Dec 2026 Fouda 13 scripts & Video 23 items (6/5/6/6) + Arab Cast Extra Production', () => {
  // Build test-only Dec 2026 fixture (NEVER in production DB)
  const scripts: Script[] = [];
  for (let i = 1; i <= 13; i++) {
    const day = String(Math.min(25, i + 1)).padStart(2, '0');
    scripts.push({
      id: `s_${i}`,
      topicId: `t_${i}`,
      topicCode: `MW-2026-${String(i).padStart(4, '0')}`,
      ideaId: `i_${i}`,
      titleAr: `إسكربت ${i}`,
      titleEn: `Script ${i}`,
      sourceType: 'telegraph_internal',
      officialOwnerDisplay: 'Mohamed Fouda',
      actualWriterInternal: 'u_shalaby',
      status: i <= 5 ? 'approved' : 'delivered',
      currentVersion: 1,
      versions: [],
      comments: [],
      mawthoqReviewerId: null,
      mawthoqApproverId: null,
      writtenAt: i <= 2 ? `2026-12-${day}T09:00:00.000Z` : null, // 2 with writing date, 11 editing-date-only
      firstDeliveredAt: `2026-12-${day}T12:00:00.000Z`,
      approvedAt: i <= 5 ? `2026-12-${day}T14:00:00.000Z` : null,
      finalRejectedAt: null,
      lockedVersion: null,
      externalLink: null,
      publishingStatus: i <= 5 ? 'published' : 'pending', // 5 published, 8 unpublished
      publishingLinks: [],
      createdAt: `2026-12-${day}T08:00:00.000Z`,
      updatedAt: `2026-12-${day}T12:00:00.000Z`,
    });
  }
  // Add 1 external Mawthoq script (MUST be excluded from Fouda KPI) + 1 final_rejected (MUST be excluded)
  scripts.push(
    {
      ...scripts[0],
      id: 's_external',
      sourceType: 'mawthoq_external',
      officialOwnerDisplay: 'MUWTHAQ External',
    },
    {
      ...scripts[0],
      id: 's_rejected',
      status: 'final_rejected',
      finalRejectedAt: '2026-12-20T12:00:00.000Z',
    },
  );

  assert.equal(scripts.filter(isCountableScriptForKpi).length, 13);

  const foudaSummary = computeOfficialKpiSummary({
    reportType: 'script_fouda',
    monthKey: '2026-12',
    targetRecord: null, // Missing target -> monthlyPercent must be null (غير محدد)
    scripts,
    orders: [],
    extraRequests: [],
    reports: [],
    calendar: defaultCalendar,
  });
  assert.equal(foudaSummary.actualPeriodAchieved, 13);
  assert.equal(foudaSummary.breakdown.publishedCount, 5);
  assert.equal(foudaSummary.breakdown.unpublishedCount, 8);
  assert.equal(foudaSummary.breakdown.missingWritingDateCount, 11);
  assert.equal(foudaSummary.monthlyPercent, null);

  // Video fixture: 23 items in Dec 1-26 -> 21 video_ar, 1 video_en, 1 graphic_design; weekly split 6, 5, 6, 6
  // Week 1 (Dec 1-6): 6 items, Week 2 (Dec 7-13): 5 items, Week 3 (Dec 14-20): 6 items, Week 4 (Dec 21-27): 6 items
  const weekDates = [
    ...Array(6).fill('2026-12-03'),
    ...Array(5).fill('2026-12-10'),
    ...Array(6).fill('2026-12-15'),
    ...Array(6).fill('2026-12-23'),
  ];
  const orders: ProductionOrder[] = weekDates.map((ymd, idx) => ({
    id: `o_${idx + 1}`,
    orderCode: `PO-2026-${String(idx + 1).padStart(4, '0')}`,
    topicId: `t_${idx + 1}`,
    topicCode: `MW-2026-${String(idx + 1).padStart(4, '0')}`,
    titleAr: `مادة ${idx + 1}`,
    titleEn: `Deliverable ${idx + 1}`,
    scriptId: null,
    lockedScriptVersion: null,
    isDirectExternalBrief: true,
    materialType: idx === 21 ? 'video_en' : idx === 22 ? 'graphic_design' : 'video_ar',
    language: idx === 21 ? 'en' : 'ar',
    priority: 'normal',
    issuedByMawthoq: 'u_mawthoq',
    instructions: '',
    externalLinks: [],
    internalFolderPath: '\\\\server\\share\\internal',
    clientStartDate: `${ymd}T08:00:00.000Z`,
    clientDueDate: `${ymd}T16:00:00.000Z`,
    slaEffectiveStart: `${ymd}T08:00:00.000Z`,
    offTimeNotice: null,
    hasDeadlineConflict: false,
    assignedEditorId: 'u_sherif',
    preassignedByFouda: false,
    editorExpectedStart: null,
    editorExpectedFinish: null,
    editorEtaExceedsDue: false,
    status: 'delivered',
    currentVideoVersion: 1,
    videoVersions: [],
    reviewCycleNumber: 1,
    reviewStages: [],
    revisionNotes: [],
    internalReviewComments: [],
    pauseLogs: [],
    prepStartedAt: `${ymd}T08:30:00.000Z`,
    editingStartedAt: `${ymd}T09:00:00.000Z`,
    editingFinishedAt: `${ymd}T11:00:00.000Z`,
    uploadedToDriveAt: `${ymd}T11:30:00.000Z`,
    firstOfficialDeliveredAt: `${ymd}T12:00:00.000Z`,
    approvedAt: null,
    finalRejectedAt: null,
    driveDeliveryLink: 'https://drive.google.com/file/d/example',
    publishingStatus: 'pending',
    publishingLinks: [],
    extraProductionRequestId: null,
    createdAt: `${ymd}T08:00:00.000Z`,
    updatedAt: `${ymd}T12:00:00.000Z`,
  }));

  // Uploaded-only order (firstOfficialDeliveredAt = null) MUST NOT count
  orders.push({
    ...orders[0],
    id: 'o_uploaded_only',
    status: 'uploaded_pending_verify',
    firstOfficialDeliveredAt: null,
  });

  // Arab Cast substantial re-production (2:13 vs 6:27): excluded before all 3 approvals, counted once after!
  const arabCastExtra: ProductionOrder = {
    ...orders[0],
    id: 'o_arabcast_v2',
    materialType: 'extra_production',
    extraProductionRequestId: 'ex_arabcast',
    firstOfficialDeliveredAt: '2026-12-15T14:00:00.000Z',
  };
  const extraReqPending: ExtraProductionRequest = {
    id: 'ex_arabcast',
    originalOrderId: 'o_1',
    newOrderId: 'o_arabcast_v2',
    topicCode: 'MW-2026-0001',
    changeDescription: 'Arab Cast full re-edit 2:13 -> 6:27',
    originalVersionRef: 'V1 (14 Dec)',
    originalDurationSec: 133,
    newVersionRef: 'V2 (15 Dec)',
    newDurationSec: 387,
    requestingParty: 'MUWTHAQ',
    reason: 'Substantial new structure and edit',
    status: 'pending_mawthoq',
    foudaDecision: 'approved',
    foudaDecidedBy: 'u_fouda',
    foudaDecidedAt: '2026-12-15T10:00:00.000Z',
    foudaNote: null,
    walidDecision: 'approved',
    walidDecidedBy: 'u_walid',
    walidDecidedAt: '2026-12-15T11:00:00.000Z',
    walidNote: null,
    mawthoqDecision: null,
    mawthoqDecidedBy: null,
    mawthoqDecidedAt: null,
    mawthoqNote: null,
    creditedOnce: false,
    createdBy: 'u_fouda',
    createdAt: '2026-12-15T09:00:00.000Z',
  };
  assert.equal(isCountableProductionForKpi(arabCastExtra, [extraReqPending]), false);

  const extraReqApproved: ExtraProductionRequest = {
    ...extraReqPending,
    status: 'credited',
    mawthoqDecision: 'approved',
    mawthoqDecidedBy: 'u_mawthoq',
    mawthoqDecidedAt: '2026-12-15T13:00:00.000Z',
    creditedOnce: true,
  };
  assert.equal(isCountableProductionForKpi(arabCastExtra, [extraReqApproved]), true);

  const videoSummary = computeOfficialKpiSummary({
    reportType: 'video_telegraph',
    monthKey: '2026-12',
    targetRecord: {
      id: 'mt1',
      reportType: 'video_telegraph',
      monthKey: '2026-12',
      monthlyTarget: 20, // Allows >100% achievement (23/20 = 115%)
      weeklyAllocations: allocateMonthlyTarget('2026-12', 20, defaultCalendar).allocations,
      isManualOverride: false,
      reason: 'Test',
      history: [],
      updatedBy: 'u_walid',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
    scripts: [],
    orders,
    extraRequests: [],
    reports: [],
    calendar: defaultCalendar,
  });
  assert.equal(videoSummary.actualPeriodAchieved, 23);
  assert.equal(videoSummary.breakdown.videoAr, 21);
  assert.equal(videoSummary.breakdown.videoEn, 1);
  assert.equal(videoSummary.breakdown.graphicDesign, 1);
  assert.deepEqual(
    videoSummary.weeks.slice(0, 4).map((w) => w.actualAchieved),
    [6, 5, 6, 6],
  );
  assert.equal(videoSummary.monthlyPercent, 115); // >100% allowed
});

test('RBAC & Strict Client + Financial Isolation: Mawthoq blind to Shalaby/internals/Finance; Fouda blind to Finance without delegation', () => {
  const walid = makeUser({ id: 'u_walid', roles: ['gm_admin'], fullNameAr: 'وليد محمد محمد سمره', fullNameEn: 'Walid Samra' });
  const fouda = makeUser({ id: 'u_fouda', roles: ['project_manager'], fullNameAr: 'محمد فودة', fullNameEn: 'Mohamed Fouda' });
  const shalaby = makeUser({ id: 'u_shalaby', roles: ['script_writer'], fullNameAr: 'عبد الرحمن شلبي', fullNameEn: 'Abdelrahman Shalaby' });
  const abdullah = makeUser({ id: 'u_abdullah', organization: 'mawthoq', roles: ['mawthoq_coordinator'], fullNameAr: 'عبدالله', fullNameEn: 'Abdullah' });

  // Abdullah is coordinator only -> CANNOT approve ideas, issue orders, or approve reports
  assert.equal(canSelectMawthoqIdeas(abdullah), false);
  assert.equal(canIssueProductionOrder(abdullah), false);
  assert.equal(canApproveMawthoqReport(abdullah), false);

  // Zero default finance access for Fouda & Abdullah; Walid only
  assert.equal(hasFinancePermission(walid, [], 'view'), true);
  assert.equal(hasFinancePermission(fouda, [], 'view'), false);
  assert.equal(hasFinancePermission(abdullah, [], 'view'), false);
  assert.equal(canManageFinancialDelegations(fouda), false);
  assert.equal(canManageFinancialDelegations(walid), true);

  // Active delegation grants scoped permission; revoking immediately blocks
  const delegation: FinancialDelegation = {
    id: 'del1',
    granteeUserId: 'u_fouda',
    grantedByUserId: 'u_walid',
    permissions: ['view', 'create'],
    contractScope: 'script_fouda',
    expiresAt: '2027-01-31T00:00:00.000Z',
    revokedAt: null,
    revokedBy: null,
    revokeReason: null,
    canRedelegate: false,
    createdAt: '2026-12-01T00:00:00.000Z',
  };
  assert.equal(hasFinancePermission(fouda, [delegation], 'view', 'script_fouda', '2026-12-29T00:00:00.000Z'), true);
  assert.equal(hasFinancePermission(fouda, [delegation], 'view', 'video_telegraph', '2026-12-29T00:00:00.000Z'), false);
  assert.equal(hasFinancePermission(fouda, [delegation], 'send', 'script_fouda', '2026-12-29T00:00:00.000Z'), false);
  const revoked: FinancialDelegation = { ...delegation, revokedAt: '2026-12-28T00:00:00.000Z', revokedBy: 'u_walid' };
  assert.equal(hasFinancePermission(fouda, [revoked], 'view', 'script_fouda', '2026-12-29T00:00:00.000Z'), false);

  // Full state projection test
  const state: PlatformState = {
    settings: {
      projectNameAr: 'تليجراف × موثق',
      projectNameEn: 'Telegraph x MUWTHAQ',
      defaultReportTimezone: 'Africa/Cairo',
      secondaryTimezone: 'Asia/Dubai',
      financeModuleEnabled: true,
      approvedMediaRoot: 'D:\\SecretInternalShare',
      bootstrapped: true,
      bootstrapAdminId: 'u_walid',
      nextTopicSeq: 2,
      nextOrderSeq: 2,
    },
    calendar: defaultCalendar,
    users: [walid, fouda, shalaby, abdullah],
    invitations: [],
    financialDelegations: [],
    leaves: [],
    exceptionalRequests: [],
    topics: [],
    ideas: [],
    scripts: [
      {
        id: 'sc1',
        topicId: 'tp1',
        topicCode: 'MW-2027-0001',
        ideaId: null,
        titleAr: 'اختبار',
        titleEn: 'Test',
        sourceType: 'telegraph_internal',
        officialOwnerDisplay: 'Mohamed Fouda',
        actualWriterInternal: 'u_shalaby',
        status: 'delivered',
        currentVersion: 2,
        versions: [
          { id: 'v1', versionNumber: 1, content: 'draft by shalaby', editedBy: 'u_shalaby', editedByDisplay: 'عبد الرحمن شلبي', visibility: 'internal_only', changeSummary: 'draft', createdAt: '2026-12-29T00:00:00.000Z' },
          { id: 'v2', versionNumber: 2, content: 'official text', editedBy: 'u_fouda', editedByDisplay: 'Mohamed Fouda', visibility: 'shared_official', changeSummary: 'sent', createdAt: '2026-12-29T01:00:00.000Z' },
        ],
        comments: [
          { id: 'c1', versionNumber: 1, startOffset: 0, endOffset: 5, quotedText: 'draft', body: 'internal note', authorId: 'u_fouda', authorDisplay: 'محمد فودة', visibility: 'internal_only', resolved: false, replies: [], createdAt: '2026-12-29T00:10:00.000Z' },
        ],
        mawthoqReviewerId: null,
        mawthoqApproverId: null,
        writtenAt: '2026-12-29T00:00:00.000Z',
        firstDeliveredAt: '2026-12-29T01:00:00.000Z',
        approvedAt: null,
        finalRejectedAt: null,
        lockedVersion: null,
        externalLink: null,
        publishingStatus: 'pending',
        publishingLinks: [],
        createdAt: '2026-12-29T00:00:00.000Z',
        updatedAt: '2026-12-29T01:00:00.000Z',
      },
    ],
    orders: [
      {
        id: 'ord1',
        orderCode: 'PO-2027-0001',
        topicId: 'tp1',
        topicCode: 'MW-2027-0001',
        titleAr: 'فيديو',
        titleEn: 'Video',
        scriptId: 'sc1',
        lockedScriptVersion: 2,
        isDirectExternalBrief: false,
        materialType: 'video_ar',
        language: 'ar',
        priority: 'normal',
        issuedByMawthoq: 'u_abdullah',
        instructions: '',
        externalLinks: [],
        internalFolderPath: 'D:\\SecretInternalShare\\2027\\01\\PO-2027-0001',
        clientStartDate: '2026-12-29T08:00:00.000Z',
        clientDueDate: '2026-12-30T16:00:00.000Z',
        slaEffectiveStart: '2026-12-29T08:00:00.000Z',
        offTimeNotice: null,
        hasDeadlineConflict: false,
        assignedEditorId: 'u_sherif',
        preassignedByFouda: true,
        editorExpectedStart: null,
        editorExpectedFinish: null,
        editorEtaExceedsDue: false,
        status: 'editing_in_progress',
        currentVideoVersion: 0,
        videoVersions: [],
        reviewCycleNumber: 0,
        reviewStages: [],
        revisionNotes: [],
        internalReviewComments: [{ id: 'ir1', timecode: '00:10', note: 'secret fix', authorId: 'u_mosallam', createdAt: '2026-12-29T02:00:00.000Z' }],
        pauseLogs: [],
        prepStartedAt: null,
        editingStartedAt: null,
        editingFinishedAt: null,
        uploadedToDriveAt: null,
        firstOfficialDeliveredAt: null,
        approvedAt: null,
        finalRejectedAt: null,
        driveDeliveryLink: null,
        publishingStatus: 'pending',
        publishingLinks: [],
        extraProductionRequestId: null,
        createdAt: '2026-12-29T00:00:00.000Z',
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
    ],
    extraProductionRequests: [],
    monthlyTargets: [],
    kpiReports: [],
    financeContracts: [
      {
        id: 'fc1',
        contractKey: 'video_telegraph',
        beneficiaryNameAr: 'تليجراف مصر',
        beneficiaryNameEn: 'Telegraph Egypt',
        currency: 'AED',
        monthlyAmountMinor: 1000000,
        effectiveFrom: '2026-12-01',
        effectiveTo: null,
        dueDays: 15,
        invoicePrefix: 'TG-INV',
        nextSequence: 1,
        senderDetails: 'Telegraph',
        recipientDetails: 'MUWTHAQ',
        bankDetails: 'IBAN-SECRET',
        templateNotes: '',
        updatedBy: 'u_walid',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ],
    financeInvoices: [],
    financeCollections: [],
    chatChannels: [
      { id: 'ch_shared', channelType: 'shared_project', topicId: null, topicCode: null, nameAr: 'المشروع المشترك', nameEn: 'Shared Project', visibility: 'shared', participantIds: [], createdAt: '2026-12-01T00:00:00.000Z' },
      { id: 'ch_int', channelType: 'internal_telegraph', topicId: null, topicCode: null, nameAr: 'داخلي تليجراف', nameEn: 'Telegraph Internal', visibility: 'telegraph_only', participantIds: [], createdAt: '2026-12-01T00:00:00.000Z' },
    ],
    chatMessages: [
      {
        id: 'm1',
        channelId: 'ch_shared',
        senderId: 'u_fouda',
        senderDisplayName: 'Mohamed Fouda',
        body: 'Hello',
        attachments: [{ id: 'a1', kind: 'file', name: 'internal-only.pdf', url: '/secret', internalOnly: true }],
        mentions: [],
        replyToId: null,
        pinned: false,
        readBy: [],
        convertedTaskId: null,
        createdAt: '2026-12-29T01:00:00.000Z',
      },
      {
        id: 'm2',
        channelId: 'ch_int',
        senderId: 'u_fouda',
        senderDisplayName: 'محمد فودة',
        body: 'Internal Telegraph secret chat',
        attachments: [],
        mentions: [],
        replyToId: null,
        pinned: false,
        readBy: [],
        convertedTaskId: null,
        createdAt: '2026-12-29T01:00:00.000Z',
      },
    ],
    notifications: [],
    emailAccounts: [],
    emailRules: [],
    emailOutbox: [],
    auditTrail: [
      { id: 'au1', actorId: 'u_walid', actorName: 'Walid', actorOrg: 'telegraph', entityType: 'finance', entityId: 'fc1', action: 'create', oldState: null, newState: null, reason: null, isFinancial: true, visibility: 'finance_only', createdAt: '2026-12-01T00:00:00.000Z' },
    ],
  };

  const mawthoqView = sanitizeStateForUser(state, abdullah);
  assert.equal(mawthoqView.canViewFinance, false);
  assert.equal(mawthoqView.financeContracts.length, 0);
  assert.equal(mawthoqView.settings.approvedMediaRoot, '');
  assert.equal(mawthoqView.users.some((u) => u.id === 'u_shalaby'), false);
  assert.equal(mawthoqView.scripts[0].actualWriterInternal, null);
  assert.equal(mawthoqView.scripts[0].officialOwnerDisplay, 'Mohamed Fouda');
  assert.equal(mawthoqView.scripts[0].versions.length, 1); // internal_only stripped
  assert.equal(mawthoqView.scripts[0].comments.length, 0); // internal_only stripped
  assert.equal(mawthoqView.orders[0].internalFolderPath, null);
  assert.equal(mawthoqView.orders[0].assignedEditorId, null);
  assert.equal(mawthoqView.orders[0].internalReviewComments.length, 0);
  assert.equal(mawthoqView.chatChannels.length, 1); // ch_int stripped
  assert.equal(mawthoqView.chatMessages.length, 1);
  assert.equal(mawthoqView.chatMessages[0].attachments.length, 0); // internalOnly attachment stripped
  assert.equal(mawthoqView.auditTrail.length, 0);

  const foudaView = sanitizeStateForUser(state, fouda);
  assert.equal(foudaView.canViewFinance, false);
  assert.equal(foudaView.financeContracts.length, 0);
  assert.equal(foudaView.auditTrail.length, 0); // finance_only stripped from Fouda
  assert.equal(foudaView.scripts[0].actualWriterInternal, 'u_shalaby'); // Internal Telegraph sees real writer
});

test('Finance Engine: Exact minor units, never mixes currencies, invalidates approval on edit, hard-blocks unapproved send', () => {
  const walid = makeUser({ id: 'u_walid', roles: ['gm_admin'] });
  const invAed: FinanceInvoice = {
    id: 'inv1',
    contractId: 'fc1',
    contractKey: 'video_telegraph',
    monthKey: '2026-12',
    invoiceNumber: 'TG-2026-001',
    linkedReportId: 'rep1',
    currency: 'AED',
    amountMinor: 2500000, // 25,000.00 AED
    status: 'approved',
    approvalValid: true,
    approvedBy: 'u_walid',
    approvedAt: '2026-12-28T10:00:00.000Z',
    approvalVersion: 1,
    reviewedBy: 'u_walid',
    reviewedAt: '2026-12-28T09:00:00.000Z',
    sentBy: null,
    sentAt: null,
    dueDate: '2027-01-12',
    uploadedPdfName: null,
    senderDetails: 'Telegraph Egypt',
    recipientDetails: 'MUWTHAQ UAE',
    attachments: [],
    claimBundleEmailDraft: null,
    createdBy: 'u_walid',
    createdAt: '2026-12-28T08:00:00.000Z',
    updatedAt: '2026-12-28T10:00:00.000Z',
  };
  const invEgp: FinanceInvoice = {
    ...invAed,
    id: 'inv2',
    contractKey: 'script_fouda',
    invoiceNumber: 'MF-2026-001',
    currency: 'EGP',
    amountMinor: 5000000,
  };

  // Separate per-currency totals
  const summary = computePerCurrencyFinanceSummary(
    [invAed, invEgp],
    [
      {
        id: 'col1',
        invoiceId: 'inv1',
        contractKey: 'video_telegraph',
        currency: 'AED',
        amountMinor: 1000000,
        collectedDate: '2026-12-29',
        proofRef: 'WIRE-01',
        notes: 'Partial',
        recordedBy: 'u_walid',
        createdAt: '2026-12-29T10:00:00.000Z',
      },
    ],
    '2026-12-29',
  );
  assert.equal(summary.length, 2);
  assert.equal(summary.find((s) => s.currency === 'AED')?.outstandingMinor, 1500000);
  assert.equal(summary.find((s) => s.currency === 'EGP')?.outstandingMinor, 5000000);

  const bal = computeInvoiceBalanceMinor(invAed, [
    { id: 'col1', invoiceId: 'inv1', contractKey: 'video_telegraph', currency: 'AED', amountMinor: 1000000, collectedDate: '2026-12-29', proofRef: 'W1', notes: '', recordedBy: 'u_walid', createdAt: '2026-12-29T00:00:00.000Z' },
  ]);
  assert.equal(bal.derivedStatus, 'partially_paid');

  // Sending approved invoice is allowed for Walid
  assert.equal(validateInvoiceSendGate({ invoice: invAed, actor: walid, delegations: [] }).allowed, true);

  // Editing amount invalidates approval and blocks sending!
  const edited = applyInvoiceEditWithApprovalGuard(invAed, { amountMinor: 2600000 });
  assert.equal(edited.approvalInvalidated, true);
  assert.equal(edited.updated.approvalValid, false);
  assert.equal(edited.updated.status, 'draft');
  assert.equal(validateInvoiceSendGate({ invoice: edited.updated, actor: walid, delegations: [] }).allowed, false);
});

test('Editor Recommendation: Recommends available lower-workload editor with zero performance scoring', () => {
  const sherif = makeUser({ id: 'u_sherif', roles: ['video_editor'], fullNameAr: 'شريف محمد', fullNameEn: 'Sherif Mohamed' });
  const ahmed = makeUser({ id: 'u_ahmed', roles: ['video_editor'], fullNameAr: 'أحمد محمود', fullNameEn: 'Ahmed Mahmoud' });
  const targetOrder = {
    id: 'o_new',
    materialType: 'video_ar',
  } as ProductionOrder;

  const rec = recommendEditorForOrder({
    editors: [sherif, ahmed],
    orders: [
      { id: 'o1', assignedEditorId: 'u_sherif', status: 'editing_in_progress', priority: 'high', materialType: 'video_ar' } as ProductionOrder,
      { id: 'o2', assignedEditorId: 'u_sherif', status: 'editing_assigned', priority: 'normal', materialType: 'video_ar' } as ProductionOrder,
    ],
    leaves: [],
    calendar: defaultCalendar,
    targetOrder,
    nowUtcIso: '2026-12-29T10:00:00.000Z', // Tuesday workday
  });
  assert.equal(rec.recommendedEditorId, 'u_ahmed');
  assert.equal(rec.candidates.length, 2);
});

test('Arabic PDF Shaper converts connected Arabic text cleanly', () => {
  const shaped = preparePdfText('تليجراف مصر 2026');
  assert.ok(shaped.length > 0);
  assert.ok(shaped.includes('2026'));
});

test('Handover Descriptor: Clear Sender -> Receiver for Mosallam & Editor while strictly hiding internals from MUWTHAQ', () => {
  const mosallam = makeUser({ id: 'u_mosallam', roles: ['materials_reviewer'], fullNameAr: 'محمد مسلم', fullNameEn: 'Mohamed Mosallam' });
  const sherif = makeUser({ id: 'u_sherif', roles: ['video_editor'], fullNameAr: 'شريف محمد', fullNameEn: 'Sherif Mohamed' });
  const abdullah = makeUser({ id: 'u_abdullah', organization: 'mawthoq', roles: ['mawthoq_coordinator'], fullNameAr: 'عبدالله', fullNameEn: 'Abdullah' });
  const users = [mosallam, sherif, abdullah];

  const assignedOrder = {
    id: 'o_ho',
    status: 'editing_assigned',
    assignedEditorId: 'u_sherif',
    issuedByMawthoq: 'u_abdullah',
    publishingStatus: 'pending',
  } as ProductionOrder;

  // Editor sees Mosallam -> Sherif and it IS Sherif's turn
  const editorView = describeOrderHandover(assignedOrder, sherif, users);
  assert.equal(editorView.fromPartyAr, 'محمد مسلم');
  assert.equal(editorView.toPartyAr, 'شريف محمد');
  assert.equal(editorView.isMyTurn, true);
  assert.equal(editorView.actionKind, 'editor_accept_or_return');

  // Mosallam sees he already handed over and is waiting on Sherif
  const mosallamView = describeOrderHandover(assignedOrder, mosallam, users);
  assert.equal(mosallamView.isMyTurn, false);
  assert.equal(mosallamView.iHandedOver, true);

  // MUWTHAQ viewer NEVER sees Sherif's name or internal editor handover
  const mawthoqView = describeOrderHandover(assignedOrder, abdullah, users);
  assert.equal(mawthoqView.totalSteps, 4);
  assert.equal(mawthoqView.toPartyAr.includes('شريف'), false);
  assert.equal(mawthoqView.currentHolderAr.includes('شريف'), false);
  assert.equal(mawthoqView.toPartyAr, 'تليجراف مصر');
});


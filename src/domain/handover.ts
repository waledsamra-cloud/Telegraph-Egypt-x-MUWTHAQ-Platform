import type { PublicUserView, ProductionOrder, SupportedLanguage } from './types.ts';

export type HandoverActionKind =
  | 'mosallam_receive_from_mawthoq'
  | 'mosallam_start_prep'
  | 'mosallam_mark_prep_ready'
  | 'mosallam_resume_prep'
  | 'mosallam_assign_editor'
  | 'editor_accept_or_return'
  | 'editor_start_or_resume'
  | 'editor_finish_to_mosallam'
  | 'mosallam_internal_review'
  | 'editor_upload_drive'
  | 'mosallam_verify_official_deliver'
  | 'mawthoq_review_video'
  | 'mosallam_handle_revision'
  | 'publishing_tracker'
  | 'completed';

export interface HandoverStepInfo {
  stepNumber: number; // 1..6 (internal) or 1..4 (mawthoq)
  totalSteps: number;
  fromPartyAr: string;
  fromPartyEn: string;
  toPartyAr: string;
  toPartyEn: string;
  currentHolderAr: string;
  currentHolderEn: string;
  nextActionAr: string;
  nextActionEn: string;
  actionKind: HandoverActionKind;
  isMyTurn: boolean;
  iHandedOver: boolean;
  stepsLabelsAr: string[];
  stepsLabelsEn: string[];
}

function getUserDisplay(users: PublicUserView[], id: string | null, fallbackAr: string, fallbackEn: string): { ar: string; en: string } {
  if (!id) return { ar: fallbackAr, en: fallbackEn };
  const u = users.find((x) => x.id === id);
  if (!u) return { ar: fallbackAr, en: fallbackEn };
  return { ar: u.fullNameAr, en: u.fullNameEn };
}

/**
 * Computes crystal-clear Sender -> Receiver -> Next Action descriptor for any production order.
 * Strictly isolates internal Telegraph handovers (Mosallam <-> Editor) from MUWTHAQ viewers (§2).
 */
export function describeOrderHandover(
  order: ProductionOrder,
  me: PublicUserView,
  users: PublicUserView[],
): HandoverStepInfo {
  const isMawthoqViewer = me.organization === 'mawthoq';
  const isGmOrFouda = !isMawthoqViewer && (me.roles.includes('gm_admin') || me.roles.includes('project_manager'));
  const isMosallam = !isMawthoqViewer && me.roles.includes('materials_reviewer');
  const isEditor = !isMawthoqViewer && me.roles.includes('video_editor');
  const isAssignedToMe = Boolean(order.assignedEditorId && order.assignedEditorId === me.id);

  // ==================== MAWTHOQ VIEW (STRICTLY ISOLATED — NO INTERNAL TELEGRAPH DETAILS) ====================
  if (isMawthoqViewer) {
    const stepsLabelsAr = ['إصدار التكليف', 'التنفيذ في تليجراف', 'التسليم الرسمي', 'الاعتماد والنشر'];
    const stepsLabelsEn = ['Order Issued', 'Telegraph Production', 'Official Delivery', 'Approval & Publish'];
    const issuer = getUserDisplay(users, order.issuedByMawthoq, 'فريق موثق', 'MUWTHAQ Team');

    if (order.status === 'approved' || order.status === 'final_rejected') {
      const needsPub = order.status === 'approved' && order.publishingStatus !== 'published' && order.publishingStatus !== 'not_for_publishing';
      return {
        stepNumber: 4,
        totalSteps: 4,
        fromPartyAr: 'تليجراف مصر',
        fromPartyEn: 'Telegraph Egypt',
        toPartyAr: 'موثق الإماراتية',
        toPartyEn: 'MUWTHAQ UAE',
        currentHolderAr: needsPub ? 'موثق — تسجيل النشر' : 'مكتمل',
        currentHolderEn: needsPub ? 'MUWTHAQ — Publishing' : 'Completed',
        nextActionAr: needsPub ? 'تسجيل رابط وحالة النشر' : 'مكتمل ومعتمد',
        nextActionEn: needsPub ? 'Record publishing link & status' : 'Completed & Approved',
        actionKind: needsPub ? 'publishing_tracker' : 'completed',
        isMyTurn: needsPub,
        iHandedOver: false,
        stepsLabelsAr,
        stepsLabelsEn,
      };
    }

    if (order.status === 'delivered' || order.status === 'under_review') {
      return {
        stepNumber: 3,
        totalSteps: 4,
        fromPartyAr: 'تليجراف مصر',
        fromPartyEn: 'Telegraph Egypt',
        toPartyAr: 'مراجع ومعتمد موثق',
        toPartyEn: 'MUWTHAQ Reviewer / Approver',
        currentHolderAr: 'فريق مراجعة موثق',
        currentHolderEn: 'MUWTHAQ Review Team',
        nextActionAr: 'استلام النسخة الرسمية ومراجعتها (اعتماد أو طلب تعديل)',
        nextActionEn: 'Receive official delivery and review (Approve / Request Revision)',
        actionKind: 'mawthoq_review_video',
        isMyTurn:
          me.roles.includes('mawthoq_video_reviewer') ||
          me.roles.includes('mawthoq_video_approver') ||
          me.roles.includes('mawthoq_admin'),
        iHandedOver: false,
        stepsLabelsAr,
        stepsLabelsEn,
      };
    }

    if (order.status === 'revision_requested') {
      return {
        stepNumber: 2,
        totalSteps: 4,
        fromPartyAr: 'موثق الإماراتية',
        fromPartyEn: 'MUWTHAQ UAE',
        toPartyAr: 'تليجراف مصر',
        toPartyEn: 'Telegraph Egypt',
        currentHolderAr: 'تليجراف مصر (تنفيذ التعديل)',
        currentHolderEn: 'Telegraph Egypt (Processing Revision)',
        nextActionAr: 'بانتظار إعادة التسليم الرسمي بعد معالجة الملاحظات',
        nextActionEn: 'Awaiting official re-delivery after revisions',
        actionKind: 'mosallam_handle_revision',
        isMyTurn: false,
        iHandedOver: true,
        stepsLabelsAr,
        stepsLabelsEn,
      };
    }

    return {
      stepNumber: 2,
      totalSteps: 4,
      fromPartyAr: issuer.ar,
      fromPartyEn: issuer.en,
      toPartyAr: 'تليجراف مصر',
      toPartyEn: 'Telegraph Egypt',
      currentHolderAr: 'تليجراف مصر (قيد التنفيذ)',
      currentHolderEn: 'Telegraph Egypt (In Production)',
      nextActionAr: 'بانتظار التسليم الرسمي على درايف موثق',
      nextActionEn: 'Awaiting official delivery on MUWTHAQ Drive',
      actionKind: 'mosallam_start_prep',
      isMyTurn: false,
      iHandedOver: true,
      stepsLabelsAr,
      stepsLabelsEn,
    };
  }

  // ==================== TELEGRAPH INTERNAL VIEW (FULL CLEAR HANDOVER CHAIN) ====================
  const stepsLabelsAr = [
    'استلام من موثق',
    'تجهيز الماتريال',
    'تسليم للمونتير',
    'المونتاج والمراجعة',
    'الرفع والتسليم الرسمي',
    'اعتماد موثق والنشر',
  ];
  const stepsLabelsEn = [
    'Receive Order',
    'Prep Assets',
    'Assign Editor',
    'Edit & Internal Review',
    'Upload & Official Deliver',
    'MUWTHAQ Approval',
  ];

  const editorName = getUserDisplay(users, order.assignedEditorId, 'المونتير (غير مسند)', 'Editor (Unassigned)');
  const issuerName = getUserDisplay(users, order.issuedByMawthoq, 'منسق موثق', 'MUWTHAQ Coordinator');
  const mosallamUser = users.find((u) => u.organization === 'telegraph' && u.roles.includes('materials_reviewer'));
  const mosallamAr = mosallamUser?.fullNameAr ?? 'محمد مسلم';
  const mosallamEn = mosallamUser?.fullNameEn ?? 'Mohamed Mosallam';

  switch (order.status) {
    case 'ordered':
      return {
        stepNumber: 1,
        totalSteps: 6,
        fromPartyAr: issuerName.ar,
        fromPartyEn: issuerName.en,
        toPartyAr: mosallamAr,
        toPartyEn: mosallamEn,
        currentHolderAr: `${mosallamAr} (بانتظار تأكيد الاستلام)`,
        currentHolderEn: `${mosallamEn} (Awaiting Receipt Confirmation)`,
        nextActionAr: 'تأكيد استلام التكليف ورابط الدرايف من موثق',
        nextActionEn: 'Confirm receipt of order & Drive link from MUWTHAQ',
        actionKind: 'mosallam_receive_from_mawthoq',
        isMyTurn: isMosallam || isGmOrFouda,
        iHandedOver: false,
        stepsLabelsAr,
        stepsLabelsEn,
      };

    case 'prep_received':
    case 'editing_returned_missing':
      return {
        stepNumber: 2,
        totalSteps: 6,
        fromPartyAr: order.status === 'editing_returned_missing' ? editorName.ar : issuerName.ar,
        fromPartyEn: order.status === 'editing_returned_missing' ? editorName.en : issuerName.en,
        toPartyAr: mosallamAr,
        toPartyEn: mosallamEn,
        currentHolderAr: `${mosallamAr} (${order.status === 'editing_returned_missing' ? 'استكمال نواقص الماتريال' : 'بدء التجهيز'})`,
        currentHolderEn: `${mosallamEn} (${order.status === 'editing_returned_missing' ? 'Completing Missing Assets' : 'Start Prep'})`,
        nextActionAr: order.status === 'editing_returned_missing' ? 'استكمال النواقص وإعادة تجهيز الماتريال' : 'إنشاء مجلدات 01..08 وبدء تجهيز الماتريال',
        nextActionEn: order.status === 'editing_returned_missing' ? 'Resolve missing assets & resume prep' : 'Create 01..08 folders & start prep',
        actionKind: 'mosallam_start_prep',
        isMyTurn: isMosallam || isGmOrFouda,
        iHandedOver: order.status === 'editing_returned_missing' && isAssignedToMe,
        stepsLabelsAr,
        stepsLabelsEn,
      };

    case 'prep_in_progress':
      return {
        stepNumber: 2,
        totalSteps: 6,
        fromPartyAr: mosallamAr,
        fromPartyEn: mosallamEn,
        toPartyAr: editorName.ar,
        toPartyEn: editorName.en,
        currentHolderAr: `${mosallamAr} (جارٍ التجهيز)`,
        currentHolderEn: `${mosallamEn} (Prepping Materials)`,
        nextActionAr: 'إنهاء التجهيز وتأكيد جاهزية الماتريال لتسليمه للمونتير',
        nextActionEn: 'Mark materials ready to hand over to editor',
        actionKind: 'mosallam_mark_prep_ready',
        isMyTurn: isMosallam || isGmOrFouda,
        iHandedOver: false,
        stepsLabelsAr,
        stepsLabelsEn,
      };

    case 'prep_paused':
      return {
        stepNumber: 2,
        totalSteps: 6,
        fromPartyAr: mosallamAr,
        fromPartyEn: mosallamEn,
        toPartyAr: mosallamAr,
        toPartyEn: mosallamEn,
        currentHolderAr: `${mosallamAr} (التجهيز متوقف مؤقتًا)`,
        currentHolderEn: `${mosallamEn} (Prep Paused)`,
        nextActionAr: 'استئناف تجهيز الماتريال بعد زوال سبب التوقف',
        nextActionEn: 'Resume prep once blocker is resolved',
        actionKind: 'mosallam_resume_prep',
        isMyTurn: isMosallam || isGmOrFouda,
        iHandedOver: false,
        stepsLabelsAr,
        stepsLabelsEn,
      };

    case 'prep_ready':
      return {
        stepNumber: 3,
        totalSteps: 6,
        fromPartyAr: mosallamAr,
        fromPartyEn: mosallamEn,
        toPartyAr: order.assignedEditorId ? editorName.ar : 'شريف محمد أو أحمد محمود',
        toPartyEn: order.assignedEditorId ? editorName.en : 'Sherif Mohamed or Ahmed Mahmoud',
        currentHolderAr: `${mosallamAr} (جاهز للتسليم للمونتير)`,
        currentHolderEn: `${mosallamEn} (Ready for Editor Handover)`,
        nextActionAr: 'اختيار المونتير وتأكيد تسليم الماتريال له',
        nextActionEn: 'Select editor and hand over materials',
        actionKind: 'mosallam_assign_editor',
        isMyTurn: isMosallam || isGmOrFouda,
        iHandedOver: false,
        stepsLabelsAr,
        stepsLabelsEn,
      };

    case 'editing_assigned':
      return {
        stepNumber: 3,
        totalSteps: 6,
        fromPartyAr: mosallamAr,
        fromPartyEn: mosallamEn,
        toPartyAr: editorName.ar,
        toPartyEn: editorName.en,
        currentHolderAr: `${editorName.ar} (بانتظار تأكيد استلام الماتريال)`,
        currentHolderEn: `${editorName.en} (Awaiting Material Receipt)`,
        nextActionAr: 'فحص الماتريال وتأكيد الاستلام وبدء المونتاج (أو إعادة النواقص لمسلم)',
        nextActionEn: 'Inspect materials & accept to start editing (or return missing assets)',
        actionKind: 'editor_accept_or_return',
        isMyTurn: isAssignedToMe || (isEditor && !order.assignedEditorId) || isGmOrFouda,
        iHandedOver: isMosallam,
        stepsLabelsAr,
        stepsLabelsEn,
      };

    case 'editing_received':
    case 'editing_paused':
    case 'internal_revision_needed':
      return {
        stepNumber: 4,
        totalSteps: 6,
        fromPartyAr: mosallamAr,
        fromPartyEn: mosallamEn,
        toPartyAr: editorName.ar,
        toPartyEn: editorName.en,
        currentHolderAr: `${editorName.ar} (${order.status === 'internal_revision_needed' ? 'تعديل داخلي مطلوب' : 'بدء/استئناف المونتاج'})`,
        currentHolderEn: `${editorName.en} (${order.status === 'internal_revision_needed' ? 'Internal Revision Needed' : 'Start / Resume Editing'})`,
        nextActionAr: 'بدء أو استئناف المونتاج لتسليم النسخة لمراجعة محمد مسلم',
        nextActionEn: 'Start or resume editing to submit to Mosallam',
        actionKind: 'editor_start_or_resume',
        isMyTurn: isAssignedToMe || isGmOrFouda,
        iHandedOver: isMosallam,
        stepsLabelsAr,
        stepsLabelsEn,
      };

    case 'editing_in_progress':
      return {
        stepNumber: 4,
        totalSteps: 6,
        fromPartyAr: editorName.ar,
        fromPartyEn: editorName.en,
        toPartyAr: mosallamAr,
        toPartyEn: mosallamEn,
        currentHolderAr: `${editorName.ar} (قيد المونتاج)`,
        currentHolderEn: `${editorName.en} (Editing In Progress)`,
        nextActionAr: 'إنهاء المونتاج وتسليم النسخة الداخلية لمحمد مسلم للمراجعة',
        nextActionEn: 'Finish edit & hand over internal cut to Mosallam for review',
        actionKind: 'editor_finish_to_mosallam',
        isMyTurn: isAssignedToMe || isGmOrFouda,
        iHandedOver: isMosallam,
        stepsLabelsAr,
        stepsLabelsEn,
      };

    case 'internal_review_mosallam':
      return {
        stepNumber: 4,
        totalSteps: 6,
        fromPartyAr: editorName.ar,
        fromPartyEn: editorName.en,
        toPartyAr: mosallamAr,
        toPartyEn: mosallamEn,
        currentHolderAr: `${mosallamAr} (مراجعة داخلية)`,
        currentHolderEn: `${mosallamEn} (Internal Review)`,
        nextActionAr: 'مشاهدة النسخة ومقارنتها بالإسكربت ثم اعتمادها للرفع أو إرجاعها للمونتير',
        nextActionEn: 'Review video against script & approve for Drive upload or return to editor',
        actionKind: 'mosallam_internal_review',
        isMyTurn: isMosallam || isGmOrFouda,
        iHandedOver: isAssignedToMe,
        stepsLabelsAr,
        stepsLabelsEn,
      };

    case 'awaiting_drive_upload':
      return {
        stepNumber: 5,
        totalSteps: 6,
        fromPartyAr: mosallamAr,
        fromPartyEn: mosallamEn,
        toPartyAr: editorName.ar,
        toPartyEn: editorName.en,
        currentHolderAr: `${editorName.ar} (بانتظار الرفع على درايف موثق)`,
        currentHolderEn: `${editorName.en} (Awaiting MUWTHAQ Drive Upload)`,
        nextActionAr: 'رفع النسخة المعتمدة داخليًا على درايف موثق ولصق الرابط هنا',
        nextActionEn: 'Upload approved cut to MUWTHAQ Drive and submit link',
        actionKind: 'editor_upload_drive',
        isMyTurn: isAssignedToMe || isGmOrFouda,
        iHandedOver: isMosallam,
        stepsLabelsAr,
        stepsLabelsEn,
      };

    case 'uploaded_pending_verify':
      return {
        stepNumber: 5,
        totalSteps: 6,
        fromPartyAr: editorName.ar,
        fromPartyEn: editorName.en,
        toPartyAr: `${mosallamAr} ← ثم موثق`,
        toPartyEn: `${mosallamEn} -> MUWTHAQ`,
        currentHolderAr: `${mosallamAr} (بانتظار التحقق والتسليم الرسمي)`,
        currentHolderEn: `${mosallamEn} (Pending Verification & Official Delivery)`,
        nextActionAr: 'التحقق يدويًا من رابط درايف ثم ضغط «تنفيذ التسليم الرسمي (Delivered)»',
        nextActionEn: 'Manually verify Drive link & execute Official Delivery (Delivered)',
        actionKind: 'mosallam_verify_official_deliver',
        isMyTurn: isMosallam || isGmOrFouda,
        iHandedOver: isAssignedToMe,
        stepsLabelsAr,
        stepsLabelsEn,
      };

    case 'delivered':
    case 'under_review':
      return {
        stepNumber: 6,
        totalSteps: 6,
        fromPartyAr: mosallamAr,
        fromPartyEn: mosallamEn,
        toPartyAr: 'فريق مراجعة موثق',
        toPartyEn: 'MUWTHAQ Review Team',
        currentHolderAr: 'موثق الإماراتية (قيد المراجعة)',
        currentHolderEn: 'MUWTHAQ UAE (Under Review)',
        nextActionAr: 'تم التسليم الرسمي — بانتظار اعتماد موثق أو إرسال ملاحظات تعديل',
        nextActionEn: 'Officially delivered — awaiting MUWTHAQ approval or revision notes',
        actionKind: 'mawthoq_review_video',
        isMyTurn: false,
        iHandedOver: isMosallam || isAssignedToMe || isGmOrFouda,
        stepsLabelsAr,
        stepsLabelsEn,
      };

    case 'revision_requested':
      return {
        stepNumber: 4,
        totalSteps: 6,
        fromPartyAr: 'موثق الإماراتية',
        fromPartyEn: 'MUWTHAQ UAE',
        toPartyAr: mosallamAr,
        toPartyEn: mosallamEn,
        currentHolderAr: `${mosallamAr} (استلام طلب تعديل من موثق)`,
        currentHolderEn: `${mosallamEn} (MUWTHAQ Revision Intake)`,
        nextActionAr: 'تقسيم ملاحظات التعديل على المختصين ثم إعادة التنفيذ والرفع والتسليم الرسمي',
        nextActionEn: 'Split revision notes to specialists, then re-edit, upload & deliver',
        actionKind: 'mosallam_handle_revision',
        isMyTurn: isMosallam || isAssignedToMe || isGmOrFouda,
        iHandedOver: false,
        stepsLabelsAr,
        stepsLabelsEn,
      };

    default: {
      const needsPub = order.status === 'approved' && order.publishingStatus !== 'published' && order.publishingStatus !== 'not_for_publishing';
      return {
        stepNumber: 6,
        totalSteps: 6,
        fromPartyAr: mosallamAr,
        fromPartyEn: mosallamEn,
        toPartyAr: 'موثق الإماراتية',
        toPartyEn: 'MUWTHAQ UAE',
        currentHolderAr: needsPub ? 'معتمد — بانتظار رابط النشر' : 'مكتمل ومعتمد',
        currentHolderEn: needsPub ? 'Approved — Awaiting Publish Link' : 'Completed & Approved',
        nextActionAr: needsPub ? 'استكمال رابط النشر عند توفره' : 'تم الاعتماد النهائي',
        nextActionEn: needsPub ? 'Record publishing link when live' : 'Finalized',
        actionKind: needsPub ? 'publishing_tracker' : 'completed',
        isMyTurn: false,
        iHandedOver: true,
        stepsLabelsAr,
        stepsLabelsEn,
      };
    }
  }
}

export function getHandoverStepShortTitle(info: HandoverStepInfo, lang: SupportedLanguage): string {
  return lang === 'ar'
    ? `المرحلة ${info.stepNumber} من ${info.totalSteps}: ${info.stepsLabelsAr[info.stepNumber - 1] ?? ''}`
    : `Step ${info.stepNumber} of ${info.totalSteps}: ${info.stepsLabelsEn[info.stepNumber - 1] ?? ''}`;
}

import type { MaterialType, ProductionStatus, PublishingStatus, ScriptStatus, SupportedLanguage, UserRole } from '../domain/types.ts';

export type NavSectionId =
  | 'dashboard'
  | 'handover_center'
  | 'my_work'
  | 'ideas'
  | 'scripts'
  | 'orders_prep'
  | 'editing_delivery'
  | 'reviews_publishing'
  | 'calendar_leave'
  | 'chat_notifications'
  | 'kpi_reports'
  | 'finance'
  | 'admin_settings';

export function t(lang: SupportedLanguage, ar: string, en: string): string {
  return lang === 'ar' ? ar : en;
}

export const ROLE_LABELS: Record<UserRole, { ar: string; en: string }> = {
  gm_admin: { ar: 'مدير عام تليجراف', en: 'GM Admin (Telegraph)' },
  project_manager: { ar: 'مدير المشروع (المسؤول الرسمي للإسكربتات)', en: 'Project Manager (Official Script Owner)' },
  script_writer: { ar: 'معد الأفكار وكاتب الإسكربت (داخلي)', en: 'Internal Idea & Script Writer' },
  materials_reviewer: { ar: 'مسؤول الماتريال والمراجعة والتسليم', en: 'Materials, Review & Delivery Lead' },
  video_editor: { ar: 'مونتير فيديو', en: 'Video Editor' },
  mawthoq_admin: { ar: 'إدارة أدوار موثق', en: 'MUWTHAQ Roles Admin' },
  mawthoq_coordinator: { ar: 'منسق موثق (روابط وتكليفات)', en: 'MUWTHAQ Coordinator' },
  mawthoq_idea_selector: { ar: 'مخول اختيار الأفكار', en: 'Idea Selector' },
  mawthoq_script_reviewer: { ar: 'مراجع إسكربتات موثق', en: 'Script Reviewer' },
  mawthoq_script_approver: { ar: 'معتمد إسكربتات موثق', en: 'Script Approver' },
  mawthoq_order_issuer: { ar: 'مصدر أوامر التنفيذ', en: 'Production Order Issuer' },
  mawthoq_video_reviewer: { ar: 'مراجع فيديوهات موثق', en: 'Video Reviewer' },
  mawthoq_video_approver: { ar: 'معتمد فيديوهات موثق', en: 'Video Approver' },
  mawthoq_report_approver: { ar: 'معتمد التقارير الرسمية', en: 'KPI Report Approver' },
  mawthoq_publisher: { ar: 'مسؤول النشر موثق', en: 'MUWTHAQ Publisher' },
};

export const SCRIPT_STATUS_LABELS: Record<ScriptStatus, { ar: string; en: string; tone: string }> = {
  draft_shalaby: { ar: 'مسودة كتابة', en: 'Writing Draft', tone: 'text-slate-600' },
  internal_review_fouda: { ar: 'مراجعة داخلية (فودة)', en: 'Internal Review (Fouda)', tone: 'text-amber-700' },
  returned_to_shalaby: { ar: 'معاد للتعديل الداخلي', en: 'Returned Internally', tone: 'text-orange-700' },
  delivered: { ar: 'مُسلّم رسميًا (Delivered)', en: 'Officially Delivered', tone: 'text-[#04739B]' },
  under_review: { ar: 'قيد مراجعة موثق', en: 'Under MUWTHAQ Review', tone: 'text-amber-700' },
  revision_requested: { ar: 'مطلوب تعديل من موثق', en: 'Revision Requested', tone: 'text-orange-700' },
  approved: { ar: 'معتمد (بانتظار أمر تنفيذ)', en: 'Approved (Awaiting Order)', tone: 'text-emerald-700' },
  final_rejected: { ar: 'مرفوض نهائيًا', en: 'Final Rejected', tone: 'text-red-700' },
};

export const ORDER_STATUS_LABELS: Record<ProductionStatus, { ar: string; en: string; tone: string }> = {
  ordered: { ar: 'أمر تنفيذ جديد', en: 'Ordered', tone: 'text-[#04739B]' },
  prep_received: { ar: 'تم استلام التجهيز', en: 'Prep Received', tone: 'text-slate-700' },
  prep_in_progress: { ar: 'جارٍ تجهيز الماتريال', en: 'Prep In Progress', tone: 'text-[#04739B]' },
  prep_paused: { ar: 'التجهيز متوقف مؤقتًا', en: 'Prep Paused', tone: 'text-amber-700' },
  prep_ready: { ar: 'الماتريال جاهز للمونتاج', en: 'Prep Ready', tone: 'text-emerald-700' },
  editing_assigned: { ar: 'مسند للمونتير', en: 'Assigned to Editor', tone: 'text-[#04739B]' },
  editing_received: { ar: 'استلمه المونتير', en: 'Received by Editor', tone: 'text-slate-700' },
  editing_returned_missing: { ar: 'معاد لنواقص ماتريال', en: 'Returned (Missing Assets)', tone: 'text-orange-700' },
  editing_in_progress: { ar: 'قيد المونتاج', en: 'Editing In Progress', tone: 'text-[#04739B]' },
  editing_paused: { ar: 'المونتاج متوقف مؤقتًا', en: 'Editing Paused', tone: 'text-amber-700' },
  internal_review_mosallam: { ar: 'مراجعة داخلية (مسلم)', en: 'Internal Review (Mosallam)', tone: 'text-amber-700' },
  internal_revision_needed: { ar: 'تعديل داخلي مطلوب', en: 'Internal Revision Needed', tone: 'text-orange-700' },
  awaiting_drive_upload: { ar: 'بانتظار الرفع على درايف', en: 'Awaiting Drive Upload', tone: 'text-[#04739B]' },
  uploaded_pending_verify: { ar: 'مرفوع — بانتظار التحقق والتسليم', en: 'Uploaded — Pending Official Verify', tone: 'text-amber-700' },
  delivered: { ar: 'مُسلّم رسميًا (Delivered)', en: 'Officially Delivered', tone: 'text-[#04739B]' },
  under_review: { ar: 'قيد مراجعة موثق', en: 'Under MUWTHAQ Review', tone: 'text-amber-700' },
  revision_requested: { ar: 'طلب تعديل من موثق', en: 'Revision Requested', tone: 'text-orange-700' },
  approved: { ar: 'معتمد نهائيًا', en: 'Approved', tone: 'text-emerald-700' },
  final_rejected: { ar: 'مرفوض نهائيًا', en: 'Final Rejected', tone: 'text-red-700' },
};

const INTERNAL_TELEGRAPH_STATUSES = new Set<ProductionStatus>([
  'prep_received',
  'prep_in_progress',
  'prep_paused',
  'prep_ready',
  'editing_assigned',
  'editing_received',
  'editing_returned_missing',
  'editing_in_progress',
  'editing_paused',
  'internal_review_mosallam',
  'internal_revision_needed',
  'awaiting_drive_upload',
  'uploaded_pending_verify',
]);

export function getOrderStatusLabel(
  status: ProductionStatus,
  isMawthoqViewer: boolean,
): { ar: string; en: string; tone: string } {
  if (isMawthoqViewer && INTERNAL_TELEGRAPH_STATUSES.has(status)) {
    return {
      ar: 'قيد التنفيذ في تليجراف',
      en: 'In Production at Telegraph',
      tone: 'text-[#04739B]',
    };
  }
  return ORDER_STATUS_LABELS[status];
}

export const MATERIAL_TYPE_LABELS: Record<MaterialType, { ar: string; en: string }> = {
  video_ar: { ar: 'فيديو عربي', en: 'Arabic Video' },
  video_en: { ar: 'فيديو إنجليزي', en: 'English Video' },
  graphic_design: { ar: 'تصميم جرافيك', en: 'Graphic Design' },
  extra_production: { ar: 'إنتاج إضافي معتمد', en: 'Approved Extra Production' },
};

export const PUBLISHING_STATUS_LABELS: Record<PublishingStatus, { ar: string; en: string; tone: string }> = {
  pending: { ar: 'بانتظار النشر', en: 'Pending', tone: 'text-slate-600' },
  approved: { ar: 'معتمد للنشر', en: 'Approved', tone: 'text-[#04739B]' },
  scheduled: { ar: 'مجدول', en: 'Scheduled', tone: 'text-amber-700' },
  published: { ar: 'منشور', en: 'Published', tone: 'text-emerald-700' },
  postponed: { ar: 'مؤجل', en: 'Postponed', tone: 'text-orange-700' },
  not_for_publishing: { ar: 'غير مخصص للنشر', en: 'Not for Publishing', tone: 'text-slate-500' },
};

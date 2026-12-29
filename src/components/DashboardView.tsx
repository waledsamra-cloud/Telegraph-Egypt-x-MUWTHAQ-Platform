import { useState } from 'react';
import { ArrowUpRight, AlertTriangle, Clock, LayoutGrid, List } from 'lucide-react';
import type { SanitizedWorkspaceSnapshot } from '../domain/rbac.ts';
import type { SupportedLanguage, SupportedTimezone } from '../domain/types.ts';
import { formatInTimezone } from '../domain/calendar.ts';
import { getOrderStatusLabel, SCRIPT_STATUS_LABELS, t, type NavSectionId } from '../lib/i18n.ts';

interface DashboardViewProps {
  workspace: SanitizedWorkspaceSnapshot;
  lang: SupportedLanguage;
  timezone: SupportedTimezone;
  onNavigate: (section: NavSectionId) => void;
  mode: 'dashboard' | 'my_work';
}

export function DashboardView({ workspace, lang, timezone, onNavigate, mode }: DashboardViewProps) {
  const [viewMode, setViewMode] = useState<'list' | 'board'>('list');
  const isMawthoq = workspace.me.organization === 'mawthoq';

  const pendingIdeas = workspace.ideas.filter((i) =>
    isMawthoq ? i.status === 'sent_to_mawthoq' : ['draft_shalaby', 'pending_fouda', 'returned_to_shalaby'].includes(i.status),
  );
  const activeScripts = workspace.scripts.filter((s) => !['approved', 'final_rejected'].includes(s.status));
  const prepOrders = workspace.orders.filter((o) =>
    ['ordered', 'prep_received', 'prep_in_progress', 'prep_paused', 'prep_ready', 'editing_returned_missing'].includes(o.status),
  );
  const editingOrders = workspace.orders.filter((o) =>
    ['editing_assigned', 'editing_received', 'editing_in_progress', 'editing_paused', 'internal_review_mosallam', 'internal_revision_needed', 'awaiting_drive_upload', 'uploaded_pending_verify'].includes(o.status),
  );
  const reviewOrders = workspace.orders.filter((o) => ['delivered', 'under_review', 'revision_requested'].includes(o.status));
  const pendingPublish = workspace.orders.filter((o) => o.status === 'approved' && o.publishingStatus !== 'published' && o.publishingStatus !== 'not_for_publishing');
  const pausedOrders = workspace.orders.filter((o) => o.status === 'prep_paused' || o.status === 'editing_paused');
  const deadlineConflicts = workspace.orders.filter((o) => o.hasDeadlineConflict || o.editorEtaExceedsDue);

  // Organization-level pending summary (NO individual rankings or employee scores!)
  const pendingAtTelegraph = workspace.orders.filter((o) =>
    !['delivered', 'under_review', 'approved', 'final_rejected'].includes(o.status),
  ).length;
  const pendingAtMawthoq =
    workspace.ideas.filter((i) => i.status === 'sent_to_mawthoq').length +
    workspace.scripts.filter((s) => ['delivered', 'under_review'].includes(s.status)).length +
    workspace.orders.filter((o) => ['delivered', 'under_review'].includes(o.status)).length;

  const counters: Array<{
    id: string;
    labelAr: string;
    labelEn: string;
    value: number;
    section: NavSectionId;
    accent?: string;
  }> = [
    { id: 'c_ideas', labelAr: 'أفكار بانتظار القرار', labelEn: 'Ideas Pending Decision', value: pendingIdeas.length, section: 'ideas' },
    { id: 'c_scripts', labelAr: 'إسكربتات قيد العمل والمراجعة', labelEn: 'Active Scripts', value: activeScripts.length, section: 'scripts' },
    ...(isMawthoq
      ? []
      : [
          { id: 'c_prep', labelAr: 'التجهيز والماتريال', labelEn: 'Materials & Prep', value: prepOrders.length, section: 'orders_prep' as NavSectionId },
          { id: 'c_edit', labelAr: 'قائمة المونتاج والتسليم', labelEn: 'Editing & Delivery', value: editingOrders.length, section: 'editing_delivery' as NavSectionId },
        ]),
    { id: 'c_rev', labelAr: 'مراجعات وتعديلات الفيديو', labelEn: 'Video Reviews & Revisions', value: reviewOrders.length, section: 'reviews_publishing' },
    { id: 'c_pub', labelAr: 'معتمد بانتظار النشر', labelEn: 'Approved Pending Publish', value: pendingPublish.length, section: 'reviews_publishing', accent: 'text-[#ED8338]' },
  ];

  // Filter items for "My Work" based on user role
  const myOrders = workspace.orders.filter((o) => {
    if (mode === 'dashboard') return true;
    const roles = workspace.me.roles;
    if (roles.includes('video_editor')) return o.assignedEditorId === workspace.me.id;
    if (roles.includes('materials_reviewer')) {
      return ['ordered', 'prep_received', 'prep_in_progress', 'prep_paused', 'prep_ready', 'editing_returned_missing', 'internal_review_mosallam', 'uploaded_pending_verify', 'revision_requested'].includes(o.status);
    }
    if (isMawthoq) return ['delivered', 'under_review', 'approved'].includes(o.status);
    return !['approved', 'final_rejected'].includes(o.status);
  });

  const stageColumns = [
    { key: 'prep', labelAr: 'التجهيز', labelEn: 'Prep', statuses: ['ordered', 'prep_received', 'prep_in_progress', 'prep_paused', 'prep_ready', 'editing_returned_missing'] },
    { key: 'editing', labelAr: 'المونتاج والمراجعة الداخلية', labelEn: 'Editing & Internal Review', statuses: ['editing_assigned', 'editing_received', 'editing_in_progress', 'editing_paused', 'internal_review_mosallam', 'internal_revision_needed', 'awaiting_drive_upload', 'uploaded_pending_verify'] },
    { key: 'review', labelAr: 'مراجعة موثق والتعديلات', labelEn: 'MUWTHAQ Review', statuses: ['delivered', 'under_review', 'revision_requested'] },
    { key: 'done', labelAr: 'معتمد / منتهي', labelEn: 'Approved / Closed', statuses: ['approved', 'final_rejected'] },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {mode === 'my_work'
              ? t(lang, 'قائمة عملي والمتابعة اليومية', 'My Work & Daily Tracker')
              : t(lang, 'لوحة التحكم التشغيلية', 'Operational Dashboard')}
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {isMawthoq
              ? t(lang, 'واجهة موثق المشتركة — متابعة الأفكار والإسكربتات وأوامر الإنتاج والمراجعة والنشر والتقارير.', 'MUWTHAQ shared view — ideas, scripts, production orders, reviews, publishing, and official reports.')
              : t(lang, 'متابعة الحالات والعمل المنتظر لدى كل جهة والتنبيهات التشغيلية دون أي تقييمات أو مقارنات فردية.', 'Track operational statuses, pending work per organization, and schedule alerts without individual scoring.')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('handover_center')}
            className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {t(lang, 'فتح مركز التسليم والاستلام', 'Open Handover & Receipt')}
          </button>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'list' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>{t(lang, 'عرض قائمة', 'List')}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('board')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'board' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>{t(lang, 'لوحة مراحل', 'Stage Board')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Clickable Counters Grid (Every counter navigates to its backing items) */}
      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        {counters.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => onNavigate(c.section)}
            className="text-start bg-white border border-slate-200 hover:border-[#04739B] rounded-xl p-4 transition-colors group"
          >
            <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
              <span className="truncate">{t(lang, c.labelAr, c.labelEn)}</span>
              <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#04739B] shrink-0" />
            </div>
            <div className={`mt-2 text-2xl font-bold tabular-nums ${c.accent || 'text-slate-900'}`} dir="ltr">
              {c.value}
            </div>
          </button>
        ))}
      </div>

      {/* Org-level pending & delay bar (Manager overview without any individual ranking) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-slate-500">{t(lang, 'العمل المنتظر لدى تليجراف مصر', 'Pending at Telegraph Egypt')}</p>
            <p className="text-lg font-bold text-[#04739B] tabular-nums mt-1" dir="ltr">{pendingAtTelegraph}</p>
          </div>
          <Clock className="w-5 h-5 text-[#04739B]/70" />
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-slate-500">{t(lang, 'العمل المنتظر لدى موثق الإماراتية', 'Pending at MUWTHAQ UAE')}</p>
            <p className="text-lg font-bold text-[#ED8338] tabular-nums mt-1" dir="ltr">{pendingAtMawthoq}</p>
          </div>
          <Clock className="w-5 h-5 text-[#ED8338]/80" />
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-slate-500">{t(lang, 'تعارضات مواعيد أو توقفات مؤقتة', 'Schedule Conflicts / Paused')}</p>
            <p className="text-lg font-bold text-slate-900 tabular-nums mt-1" dir="ltr">
              {deadlineConflicts.length} / {pausedOrders.length}
            </p>
          </div>
          <AlertTriangle className="w-5 h-5 text-amber-600" />
        </div>
      </div>

      {/* Operational Orders View (List or Stage Board) */}
      {viewMode === 'list' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              {t(lang, 'أوامر التنفيذ النشطة (المسؤول الحالي · الحالة · الموعد · التوقف)', 'Active Production Orders (Owner · Status · Due · Pause)')}
            </h2>
            <span className="text-xs text-slate-500 tabular-nums" dir="ltr">
              {myOrders.length}
            </span>
          </div>
          {myOrders.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <p className="text-sm text-slate-600">
                {t(lang, 'لا توجد أوامر تنفيذ مسجلة بعد — قاعدة التشغيل نظيفة جاهزة للبدء.', 'No production orders yet — clean workspace ready to begin.')}
              </p>
              <button
                type="button"
                onClick={() => onNavigate(isMawthoq ? 'orders_prep' : 'ideas')}
                className="px-4 py-2 text-xs font-medium text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg transition-colors"
              >
                {isMawthoq ? t(lang, 'إصدار أول أمر تنفيذ', 'Issue First Production Order') : t(lang, 'الذهاب إلى بنك الأفكار', 'Go to Idea Bank')}
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                    <th className="text-start font-medium px-4 py-2.5">{t(lang, 'الرمز / الموضوع', 'Code / Topic')}</th>
                    <th className="text-start font-medium px-4 py-2.5">{t(lang, 'الحالة والخطوة التالية', 'Status & Next Step')}</th>
                    <th className="text-start font-medium px-4 py-2.5">{t(lang, 'موعد التسليم', 'Client Due')}</th>
                    <th className="text-start font-medium px-4 py-2.5">{t(lang, 'سبب التوقف / تنبيه', 'Pause / Alert')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {myOrders.map((o) => {
                    const st = getOrderStatusLabel(o.status, isMawthoq);
                    const openPause = [...o.pauseLogs].reverse().find((p) => !p.resumedAt);
                    return (
                      <tr key={o.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{lang === 'ar' ? o.titleAr : o.titleEn}</div>
                          <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                            <span dir="ltr" className="font-mono tabular-nums">{o.orderCode}</span>
                            <span>·</span>
                            <span dir="ltr" className="font-mono tabular-nums">{o.topicCode}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`text-xs font-medium ${st.tone}`}>{t(lang, st.ar, st.en)}</span>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {o.currentVideoVersion > 0 ? `V${o.currentVideoVersion}` : t(lang, 'قبل الرفع', 'Pre-upload')}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700">
                          <span dir="ltr" className="font-mono tabular-nums">{formatInTimezone(o.clientDueDate, timezone, lang)}</span>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          {openPause ? (
                            <span className="text-amber-700">{openPause.reason}</span>
                          ) : o.hasDeadlineConflict ? (
                            <span className="text-red-700">{t(lang, 'تعارض مع الإجازة', 'Off-day deadline conflict')}</span>
                          ) : (
                            <span>—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {stageColumns.map((col) => {
            const colOrders = myOrders.filter((o) => col.statuses.includes(o.status));
            return (
              <div key={col.key} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <h3 className="text-xs font-semibold text-slate-900">{t(lang, col.labelAr, col.labelEn)}</h3>
                  <span className="text-xs font-mono text-slate-500 tabular-nums" dir="ltr">{colOrders.length}</span>
                </div>
                {colOrders.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">{t(lang, 'لا توجد مواد', 'No items')}</p>
                ) : (
                  <div className="space-y-2.5">
                    {colOrders.map((o) => (
                      <div key={o.id} className="p-3 bg-slate-50 rounded-lg border border-slate-100 space-y-1">
                        <div className="text-xs font-semibold text-slate-900">{lang === 'ar' ? o.titleAr : o.titleEn}</div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                          <span dir="ltr" className="font-mono">{o.orderCode}</span>
                          <span>·</span>
                          <span className={getOrderStatusLabel(o.status, isMawthoq).tone}>
                            {t(lang, getOrderStatusLabel(o.status, isMawthoq).ar, getOrderStatusLabel(o.status, isMawthoq).en)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Active Scripts Overview */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">{t(lang, 'الإسكربتات النشطة', 'Active Scripts')}</h2>
          <button
            type="button"
            onClick={() => onNavigate('scripts')}
            className="text-xs font-medium text-[#04739B] hover:underline whitespace-nowrap shrink-0"
          >
            {t(lang, 'فتح محرر الإسكربتات', 'Open Script Editor')}
          </button>
        </div>
        {activeScripts.length === 0 ? (
          <p className="p-6 text-center text-xs text-slate-500">{t(lang, 'لا توجد إسكربتات قيد المعالجة حاليًا.', 'No scripts in progress.')}</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {activeScripts.slice(0, 6).map((sc) => {
              const st = SCRIPT_STATUS_LABELS[sc.status];
              return (
                <div key={sc.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-medium text-slate-900">{lang === 'ar' ? sc.titleAr : sc.titleEn}</span>
                    <span className="mx-1.5 text-slate-300">·</span>
                    <span dir="ltr" className="font-mono text-slate-500">{sc.topicCode}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`font-medium ${st.tone}`}>{t(lang, st.ar, st.en)}</span>
                    <span className="text-slate-300">·</span>
                    <span className="text-slate-500">{sc.officialOwnerDisplay}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

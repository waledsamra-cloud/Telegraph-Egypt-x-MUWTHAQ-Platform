import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FolderPlus,
  Inbox,
  Pause,
  Play,
  RotateCcw,
  Send,
  Sparkles,
  Upload,
  UserCheck,
} from 'lucide-react';
import type { SanitizedWorkspaceSnapshot } from '../domain/rbac.ts';
import type { SupportedLanguage, SupportedTimezone } from '../domain/types.ts';
import { formatInTimezone } from '../domain/calendar.ts';
import { describeOrderHandover, getHandoverStepShortTitle } from '../domain/handover.ts';
import { apiFetch } from '../lib/api.ts';
import { MATERIAL_TYPE_LABELS, getOrderStatusLabel, t, type NavSectionId } from '../lib/i18n.ts';

interface HandoverCenterViewProps {
  workspace: SanitizedWorkspaceSnapshot;
  lang: SupportedLanguage;
  timezone: SupportedTimezone;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string, isError?: boolean) => void;
  onNavigate: (section: NavSectionId) => void;
}

export function HandoverCenterView({
  workspace,
  lang,
  timezone,
  onRefresh,
  onNotice,
  onNavigate,
}: HandoverCenterViewProps) {
  const me = workspace.me;
  const isMawthoq = me.organization === 'mawthoq';
  const editors = workspace.users.filter((u) => u.organization === 'telegraph' && u.roles.includes('video_editor'));

  const [tab, setTab] = useState<'my_turn' | 'handed_over' | 'all'>('my_turn');
  const [selectedEditors, setSelectedEditors] = useState<Record<string, string>>({});
  const [recommendations, setRecommendations] = useState<Record<string, { recommendedEditorId?: string; candidates?: Array<{ editorId: string; fullNameAr: string; fullNameEn: string; reasonAr: string; reasonEn: string; isRecommended: boolean }> }>>({});
  const [notesByOrder, setNotesByOrder] = useState<Record<string, string>>({});
  const [driveByOrder, setDriveByOrder] = useState<Record<string, string>>({});
  const [verifiedCheck, setVerifiedCheck] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const enrichedOrders = useMemo(() => {
    return workspace.orders.map((order) => ({
      order,
      handover: describeOrderHandover(order, me, workspace.users),
    }));
  }, [workspace.orders, me, workspace.users]);

  const myTurnItems = enrichedOrders.filter((x) => x.handover.isMyTurn);
  const handedOverItems = enrichedOrders.filter((x) => !x.handover.isMyTurn && x.handover.iHandedOver);
  const activeItems = enrichedOrders.filter((x) => x.handover.actionKind !== 'completed');

  const visibleList =
    tab === 'my_turn' ? myTurnItems : tab === 'handed_over' ? handedOverItems : enrichedOrders;

  const runAction = async (orderId: string, fn: () => Promise<void>, successMsg: string) => {
    setBusyId(orderId);
    try {
      await fn();
      await onRefresh();
      onNotice(successMsg);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusyId(null);
    }
  };

  const handleRecommend = async (orderId: string) => {
    try {
      const rec = await apiFetch(`/api/orders/${orderId}/recommend-editor`);
      setRecommendations((p) => ({ ...p, [orderId]: rec }));
      if (rec.recommendedEditorId) {
        setSelectedEditors((p) => ({ ...p, [orderId]: rec.recommendedEditorId }));
      }
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotice(label);
    } catch {
      onNotice(text);
    }
  };

  const FlowArrow = lang === 'ar' ? ArrowLeft : ArrowRight;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {t(lang, 'مركز التسليم والاستلام المباشر', 'Direct Handover & Receipt Center')}
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {t(
              lang,
              'شاشة واحدة واضحة لكل شخص: اعرف فورًا من سلّمك المهمة، ماذا تفعل الآن بزر واحد، ومن سيستلمها بعدك.',
              'One crystal-clear hub: see who handed the task to you, take your next action in one click, and track who holds it next.',
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isMawthoq ? (
            <button
              type="button"
              onClick={() => onNavigate('orders_prep')}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg whitespace-nowrap shrink-0"
            >
              {t(lang, '+ إرسال تكليف جديد لتليجراف', '+ Issue New Order to Telegraph')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('orders_prep')}
              className="px-3.5 py-2 text-xs font-medium text-[#04739B] border border-[#04739B]/40 hover:bg-[#04739B]/5 rounded-lg whitespace-nowrap shrink-0"
            >
              {t(lang, 'تفاصيل التكليفات والمجلدات', 'Orders & Folders View')}
            </button>
          )}
        </div>
      </div>

      {/* 3 Simple Action Filter Tabs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => setTab('my_turn')}
          className={`p-4 rounded-xl border text-start transition-colors ${
            tab === 'my_turn'
              ? 'bg-[#ED8338]/10 border-[#ED8338] text-slate-900'
              : 'bg-white border-slate-200 hover:border-slate-300 text-slate-700'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#ED8338] flex items-center gap-1.5">
              <Inbox className="w-4 h-4" />
              <span>{t(lang, 'مطلوب مني الآن (استلام أو تسليم)', 'Action Needed by Me Now')}</span>
            </span>
            <span className="text-2xl font-bold text-[#ED8338] tabular-nums">{myTurnItems.length}</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            {t(lang, 'مهام واقفة على تأكيد استلامك أو تسليمك الآن', 'Items waiting directly on your receipt or handover')}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setTab('handed_over')}
          className={`p-4 rounded-xl border text-start transition-colors ${
            tab === 'handed_over'
              ? 'bg-[#04739B]/10 border-[#04739B] text-slate-900'
              : 'bg-white border-slate-200 hover:border-slate-300 text-slate-700'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#04739B] flex items-center gap-1.5">
              <Send className="w-4 h-4" />
              <span>{t(lang, 'سلّمته وبانتظار الطرف الآخر', 'Handed Over · Awaiting Next Person')}</span>
            </span>
            <span className="text-2xl font-bold text-[#04739B] tabular-nums">{handedOverItems.length}</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            {t(lang, 'تابع أين وصل الشغل بعد تسليمك له', 'Track where work sits after your handover')}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setTab('all')}
          className={`p-4 rounded-xl border text-start transition-colors ${
            tab === 'all'
              ? 'bg-slate-900 text-white border-slate-900'
              : 'bg-white border-slate-200 hover:border-slate-300 text-slate-700'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className={`text-xs font-semibold flex items-center gap-1.5 ${tab === 'all' ? 'text-white' : 'text-slate-700'}`}>
              <Clock className="w-4 h-4" />
              <span>{t(lang, 'جميع المهام ومساراتها', 'All Handover Tracks')}</span>
            </span>
            <span className="text-2xl font-bold tabular-nums">{enrichedOrders.length}</span>
          </div>
          <p className={`text-[11px] mt-1 ${tab === 'all' ? 'text-slate-300' : 'text-slate-500'}`}>
            {t(lang, `نشط حاليًا: ${activeItems.length}`, `Currently active: ${activeItems.length}`)}
          </p>
        </button>
      </div>

      {/* Handover Cards */}
      {visibleList.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
          <div className="text-sm font-bold text-slate-900">
            {tab === 'my_turn'
              ? t(lang, 'لا توجد مهام بانتظار استلامك أو تسليمك الآن', 'Nothing waiting on your receipt or handover right now')
              : t(lang, 'لا توجد مهام في هذا القسم حاليًا', 'No items in this view right now')}
          </div>
          <p className="text-xs text-slate-500">
            {t(
              lang,
              'بمجرد إصدار تكليف من موثق أو تسليم مرحلة من زميلك سيظهر هنا تلقائيًا مع زر الإجراء المباشر.',
              'As soon as an order is issued or handed over to you, it will appear here with a direct 1-click action.',
            )}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {visibleList.map(({ order, handover }) => {
            const st = getOrderStatusLabel(order.status, isMawthoq);
            const isBusy = busyId === order.id;
            const rec = recommendations[order.id];

            return (
              <article
                key={order.id}
                className={`bg-white rounded-xl border p-5 space-y-4 ${
                  handover.isMyTurn ? 'border-[#ED8338]' : 'border-slate-200'
                }`}
              >
                {/* Top Row: Code + Title + Due Date */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span dir="ltr" className="font-mono font-bold text-[#04739B]">
                        {order.orderCode}
                      </span>
                      <span>·</span>
                      <span dir="ltr" className="font-mono">
                        {order.topicCode}
                      </span>
                      <span>·</span>
                      <span>{t(lang, MATERIAL_TYPE_LABELS[order.materialType].ar, MATERIAL_TYPE_LABELS[order.materialType].en)}</span>
                      <span>·</span>
                      <span className={`font-semibold ${st.tone}`}>{t(lang, st.ar, st.en)}</span>
                    </div>
                    <h2 className="text-base font-bold text-slate-900">
                      {order.titleAr} <span className="text-slate-400 font-normal text-sm">/ {order.titleEn}</span>
                    </h2>
                  </div>

                  <div className="text-xs text-slate-600 text-end">
                    <div>
                      {t(lang, 'موعد التسليم:', 'Due:')}{' '}
                      <strong dir="ltr" className="font-mono text-slate-900">
                        {formatInTimezone(order.clientDueDate, timezone, lang)}
                      </strong>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {getHandoverStepShortTitle(handover, lang)}
                    </div>
                  </div>
                </div>

                {/* Crystal-Clear Handover Strip: FROM (المسلِّم) -> TO (المستلِم) + Next Step */}
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                  <div className="md:col-span-5 flex items-center gap-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="text-[11px] text-slate-500">{t(lang, 'المسلِّم (من)', 'Handed Over By')}</div>
                      <div className="font-bold text-slate-900 truncate">
                        {lang === 'ar' ? handover.fromPartyAr : handover.fromPartyEn}
                      </div>
                    </div>
                    <FlowArrow className="w-4 h-4 text-[#04739B] shrink-0 mx-1" />
                    <div className="min-w-0">
                      <div className="text-[11px] text-slate-500">{t(lang, 'المستلِم (إلى)', 'Received By')}</div>
                      <div className="font-bold text-[#04739B] truncate">
                        {lang === 'ar' ? handover.toPartyAr : handover.toPartyEn}
                      </div>
                    </div>
                  </div>

                  <div className="md:col-span-7 text-xs md:border-s md:border-slate-200 md:ps-4">
                    <div className="text-[11px] text-slate-500">
                      {handover.isMyTurn
                        ? t(lang, 'المطلوب منك الآن:', 'Your Action Required Now:')
                        : t(lang, 'المسؤول الحالي والخطوة التالية:', 'Current Holder & Next Step:')}
                    </div>
                    <div className={`font-semibold mt-0.5 ${handover.isMyTurn ? 'text-[#ED8338]' : 'text-slate-800'}`}>
                      {lang === 'ar' ? handover.nextActionAr : handover.nextActionEn}
                    </div>
                  </div>
                </div>

                {/* Visual Multi-Step Progress Track */}
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-1.5">
                  {(lang === 'ar' ? handover.stepsLabelsAr : handover.stepsLabelsEn).map((label, idx) => {
                    const stepIdx = idx + 1;
                    const done = stepIdx < handover.stepNumber || handover.actionKind === 'completed';
                    const current = stepIdx === handover.stepNumber && handover.actionKind !== 'completed';
                    return (
                      <div key={label} className="space-y-1">
                        <div
                          className={`h-1.5 rounded-full ${
                            done ? 'bg-emerald-500' : current ? 'bg-[#04739B]' : 'bg-slate-200'
                          }`}
                        />
                        <div
                          className={`text-[11px] truncate ${
                            current
                              ? 'font-bold text-[#04739B]'
                              : done
                                ? 'text-emerald-700 font-medium'
                                : 'text-slate-400'
                          }`}
                        >
                          {stepIdx}. {label}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Quick Access Bar: Drive Links + Local Internal Folder (Telegraph Only) */}
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {order.externalLinks.map((l, idx) => (
                    <a
                      key={idx}
                      href={l.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium text-[#04739B] bg-[#04739B]/5 border border-[#04739B]/30 hover:bg-[#04739B]/10 rounded-lg whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>{t(lang, `فتح رابط موثق: ${l.label}`, `Open MUWTHAQ Link: ${l.label}`)}</span>
                    </a>
                  ))}

                  {order.driveDeliveryLink && (
                    <a
                      href={order.driveDeliveryLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>{t(lang, 'فتح رابط النسخة المرفوعة على الدرايف', 'Open Uploaded Drive Delivery')}</span>
                    </a>
                  )}

                  {!isMawthoq && (
                    order.internalFolderPath ? (
                      <button
                        type="button"
                        onClick={() =>
                          copyText(
                            order.internalFolderPath!,
                            t(lang, 'تم نسخ مسار المجلد الداخلي بنجاح.', 'Internal folder path copied.'),
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 font-mono text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                      >
                        <Copy className="w-3.5 h-3.5 text-[#04739B]" />
                        <span dir="ltr" className="truncate max-w-[260px]">
                          {order.internalFolderPath}
                        </span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          runAction(
                            order.id,
                            async () => {
                              await apiFetch(`/api/orders/${order.id}/create-folders`, { method: 'POST', body: {} });
                            },
                            t(lang, 'تم تجهيز مسار ومجلدات 01..08 للمشروع.', 'Prepared 01..08 project folders.'),
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                        <span>{t(lang, 'تجهيز مجلدات 01..08', 'Prepare 01..08 Folders')}</span>
                      </button>
                    )
                  )}
                </div>

                {/* DIRECT 1-CLICK ACTION BAR FOR THE CURRENT PERSON */}
                {handover.isMyTurn && (
                  <div className="pt-3 border-t border-slate-200 space-y-3">
                    {/* 1. Mosallam receives from Mawthoq */}
                    {handover.actionKind === 'mosallam_receive_from_mawthoq' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            runAction(
                              order.id,
                              async () => {
                                await apiFetch(`/api/orders/${order.id}/prep`, { method: 'POST', body: { action: 'receive' } });
                                await apiFetch(`/api/orders/${order.id}/prep`, { method: 'POST', body: { action: 'start' } });
                              },
                              t(lang, 'تم تأكيد استلامك للتكليف وبدء التجهيز فورًا.', 'Receipt confirmed & prep started.'),
                            )
                          }
                          className="px-4 py-2 text-xs font-bold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>{t(lang, 'تأكيد الاستلام من موثق وبدء التجهيز', 'Confirm Receipt & Start Prep')}</span>
                        </button>
                      </div>
                    )}

                    {/* 2. Mosallam starts prep */}
                    {handover.actionKind === 'mosallam_start_prep' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          runAction(
                            order.id,
                            async () => {
                              await apiFetch(`/api/orders/${order.id}/prep`, { method: 'POST', body: { action: 'start' } });
                            },
                            t(lang, 'تم بدء تجهيز الماتريال.', 'Prep started.'),
                          )
                        }
                        className="px-4 py-2 text-xs font-bold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                      >
                        <Play className="w-4 h-4" />
                        <span>{t(lang, 'بدء تجهيز الماتريال الآن', 'Start Material Prep Now')}</span>
                      </button>
                    )}

                    {/* 3. Mosallam marks prep ready OR pauses */}
                    {handover.actionKind === 'mosallam_mark_prep_ready' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            runAction(
                              order.id,
                              async () => {
                                await apiFetch(`/api/orders/${order.id}/prep`, { method: 'POST', body: { action: 'ready' } });
                              },
                              t(lang, 'تم تأكيد جاهزية الماتريال — اختر المونتير الآن لتسليمه.', 'Materials marked ready — assign editor now.'),
                            )
                          }
                          className="px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>{t(lang, 'الماتريال جاهز — الانتقال للتسليم للمونتير', 'Materials Ready -> Hand Over to Editor')}</span>
                        </button>
                        <input
                          type="text"
                          value={notesByOrder[order.id] || ''}
                          onChange={(e) => setNotesByOrder((p) => ({ ...p, [order.id]: e.target.value }))}
                          placeholder={t(lang, 'سبب توقف مؤقت (مثل: نقص ملفات من موثق)...', 'Pause reason (if blocked)...')}
                          className="flex-1 min-w-[200px] px-3 py-2 text-xs border border-slate-300 rounded-lg"
                        />
                        <button
                          type="button"
                          disabled={isBusy || !notesByOrder[order.id]?.trim()}
                          onClick={() =>
                            runAction(
                              order.id,
                              async () => {
                                await apiFetch(`/api/orders/${order.id}/prep`, {
                                  method: 'POST',
                                  body: { action: 'pause', reason: notesByOrder[order.id] },
                                });
                              },
                              t(lang, 'تم تسجيل توقف مبرر في التجهيز.', 'Prep paused with reason.'),
                            )
                          }
                          className="px-3 py-2 text-xs font-medium text-amber-800 border border-amber-300 hover:bg-amber-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40"
                        >
                          <Pause className="w-3.5 h-3.5" />
                          <span>{t(lang, 'إيقاف مؤقت', 'Pause')}</span>
                        </button>
                      </div>
                    )}

                    {/* 4. Mosallam resumes prep */}
                    {handover.actionKind === 'mosallam_resume_prep' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          runAction(
                            order.id,
                            async () => {
                              await apiFetch(`/api/orders/${order.id}/prep`, { method: 'POST', body: { action: 'resume' } });
                            },
                            t(lang, 'تم استئناف التجهيز.', 'Prep resumed.'),
                          )
                        }
                        className="px-4 py-2 text-xs font-bold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                      >
                        <Play className="w-4 h-4" />
                        <span>{t(lang, 'استئناف التجهيز', 'Resume Prep')}</span>
                      </button>
                    )}

                    {/* 5. Mosallam hands over to Editor (with non-scoring recommendation) */}
                    {handover.actionKind === 'mosallam_assign_editor' && (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleRecommend(order.id)}
                            className="px-3 py-2 text-xs font-medium text-[#04739B] border border-[#04739B]/40 hover:bg-[#04739B]/5 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>{t(lang, 'اقتراح المونتير الأنسب (تفرغ)', 'Suggest Available Editor')}</span>
                          </button>
                          <select
                            value={selectedEditors[order.id] ?? order.assignedEditorId ?? ''}
                            onChange={(e) => setSelectedEditors((p) => ({ ...p, [order.id]: e.target.value }))}
                            className="px-3 py-2 text-xs border border-slate-300 bg-white rounded-lg"
                          >
                            <option value="">{t(lang, 'اختر المونتير المستلم...', 'Choose receiving editor...')}</option>
                            {editors.map((ed) => (
                              <option key={ed.id} value={ed.id}>
                                {lang === 'ar' ? ed.fullNameAr : ed.fullNameEn}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={isBusy || !(selectedEditors[order.id] ?? order.assignedEditorId)}
                            onClick={() =>
                              runAction(
                                order.id,
                                async () => {
                                  await apiFetch(`/api/orders/${order.id}/assign-editor`, {
                                    method: 'POST',
                                    body: { editorId: selectedEditors[order.id] ?? order.assignedEditorId },
                                  });
                                },
                                t(lang, 'تم تسليم الماتريال للمونتير وإخطاره للاستلام.', 'Handed over to editor for receipt confirmation.'),
                              )
                            }
                            className="px-4 py-2 text-xs font-bold text-white bg-[#04739B] hover:bg-[#035A7A] disabled:opacity-40 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                          >
                            <UserCheck className="w-4 h-4" />
                            <span>{t(lang, 'تأكيد التسليم للمونتير', 'Hand Over to Editor')}</span>
                          </button>
                        </div>
                        {rec?.candidates && rec.candidates.length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                            {rec.candidates.map((c) => (
                              <div
                                key={c.editorId}
                                className={`p-2 rounded-lg border ${
                                  c.isRecommended ? 'border-[#04739B] bg-[#04739B]/5' : 'border-slate-200 bg-slate-50'
                                }`}
                              >
                                <div className="font-semibold text-slate-900">
                                  {lang === 'ar' ? c.fullNameAr : c.fullNameEn}
                                  {c.isRecommended && <span className="text-[#04739B] ms-1">({t(lang, 'الأنسب تفرغًا', 'Most Available')})</span>}
                                </div>
                                <div className="text-[11px] text-slate-600">{lang === 'ar' ? c.reasonAr : c.reasonEn}</div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* 6. Editor receives materials OR returns missing */}
                    {handover.actionKind === 'editor_accept_or_return' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            runAction(
                              order.id,
                              async () => {
                                await apiFetch(`/api/orders/${order.id}/editing`, {
                                  method: 'POST',
                                  body: { action: 'accept_eta', startNow: true },
                                });
                              },
                              t(lang, 'تم تأكيد استلامك للماتريال وبدء المونتاج.', 'Materials received & editing started.'),
                            )
                          }
                          className="px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>{t(lang, 'تأكيد استلام الماتريال وبدء المونتاج', 'Confirm Receipt & Start Editing')}</span>
                        </button>
                        <input
                          type="text"
                          value={notesByOrder[order.id] || ''}
                          onChange={(e) => setNotesByOrder((p) => ({ ...p, [order.id]: e.target.value }))}
                          placeholder={t(lang, 'اذكر النواقص في حال وجود نقص بالماتريال...', 'Describe missing assets if incomplete...')}
                          className="flex-1 min-w-[200px] px-3 py-2 text-xs border border-slate-300 rounded-lg"
                        />
                        <button
                          type="button"
                          disabled={isBusy || !notesByOrder[order.id]?.trim()}
                          onClick={() =>
                            runAction(
                              order.id,
                              async () => {
                                await apiFetch(`/api/orders/${order.id}/editing`, {
                                  method: 'POST',
                                  body: { action: 'return_missing', reason: notesByOrder[order.id] },
                                });
                              },
                              t(lang, 'تمت إعادة المهمة لمحمد مسلم لاستكمال النواقص.', 'Returned to Mosallam for missing assets.'),
                            )
                          }
                          className="px-3 py-2 text-xs font-medium text-orange-800 border border-orange-300 hover:bg-orange-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>{t(lang, 'إرجاع نواقص لمسلم', 'Return Missing Assets')}</span>
                        </button>
                      </div>
                    )}

                    {/* 7. Editor start/resume */}
                    {handover.actionKind === 'editor_start_or_resume' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          runAction(
                            order.id,
                            async () => {
                              await apiFetch(`/api/orders/${order.id}/editing`, {
                                method: 'POST',
                                body: { action: 'start' },
                              });
                            },
                            t(lang, 'تم بدء/استئناف المونتاج.', 'Editing started/resumed.'),
                          )
                        }
                        className="px-4 py-2 text-xs font-bold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                      >
                        <Play className="w-4 h-4" />
                        <span>{t(lang, 'بدء / استئناف المونتاج الآن', 'Start / Resume Editing')}</span>
                      </button>
                    )}

                    {/* 8. Editor finishes & hands over to Mosallam */}
                    {handover.actionKind === 'editor_finish_to_mosallam' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            runAction(
                              order.id,
                              async () => {
                                await apiFetch(`/api/orders/${order.id}/editing`, {
                                  method: 'POST',
                                  body: { action: 'finish_submit_mosallam' },
                                });
                              },
                              t(lang, 'تم تسليم النسخة الداخلية لمحمد مسلم للمراجعة.', 'Submitted internal video cut to Mosallam.'),
                            )
                          }
                          className="px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                        >
                          <Send className="w-4 h-4" />
                          <span>{t(lang, 'إنهاء المونتاج وتسليم النسخة لمحمد مسلم', 'Finish & Hand Over to Mosallam')}</span>
                        </button>
                      </div>
                    )}

                    {/* 9. Mosallam internal review */}
                    {handover.actionKind === 'mosallam_internal_review' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            runAction(
                              order.id,
                              async () => {
                                await apiFetch(`/api/orders/${order.id}/internal-review`, {
                                  method: 'POST',
                                  body: { decision: 'approve_for_upload', note: notesByOrder[order.id] || '' },
                                });
                              },
                              t(lang, 'تم الاعتماد الداخلي — بانتظار رفع المونتير على درايف موثق.', 'Internally approved — editor may upload to Drive.'),
                            )
                          }
                          className="px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>{t(lang, 'اعتماد داخلي — السماح بالرفع على درايف', 'Approve -> Ready for Drive Upload')}</span>
                        </button>
                        <input
                          type="text"
                          value={notesByOrder[order.id] || ''}
                          onChange={(e) => setNotesByOrder((p) => ({ ...p, [order.id]: e.target.value }))}
                          placeholder={t(lang, 'ملاحظات تعديل للمونتير (عند الإرجاع)...', 'Revision note for editor...')}
                          className="flex-1 min-w-[180px] px-3 py-2 text-xs border border-slate-300 rounded-lg"
                        />
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            runAction(
                              order.id,
                              async () => {
                                await apiFetch(`/api/orders/${order.id}/internal-review`, {
                                  method: 'POST',
                                  body: { decision: 'return_editor', note: notesByOrder[order.id] || 'يرجى المراجعة والتعديل' },
                                });
                              },
                              t(lang, 'تم إرجاع الفيديو للمونتير بالملاحظات.', 'Returned to editor with notes.'),
                            )
                          }
                          className="px-3 py-2 text-xs font-medium text-orange-800 border border-orange-300 hover:bg-orange-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>{t(lang, 'إرجاع للمونتير', 'Return to Editor')}</span>
                        </button>
                      </div>
                    )}

                    {/* 10. Editor uploads to MUWTHAQ Drive */}
                    {handover.actionKind === 'editor_upload_drive' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="url"
                          dir="ltr"
                          value={driveByOrder[order.id] ?? order.driveDeliveryLink ?? ''}
                          onChange={(e) => setDriveByOrder((p) => ({ ...p, [order.id]: e.target.value }))}
                          placeholder="https://drive.google.com/file/d/..."
                          className="flex-1 min-w-[240px] px-3 py-2 text-xs border border-slate-300 rounded-lg"
                        />
                        <button
                          type="button"
                          disabled={isBusy || !(driveByOrder[order.id] ?? order.driveDeliveryLink)?.trim()}
                          onClick={() =>
                            runAction(
                              order.id,
                              async () => {
                                await apiFetch(`/api/orders/${order.id}/drive-upload`, {
                                  method: 'POST',
                                  body: { driveLink: (driveByOrder[order.id] ?? order.driveDeliveryLink ?? '').trim() },
                                });
                              },
                              t(lang, 'تم تسجيل رابط الرفع — أُخطِر محمد مسلم للتحقق وتنفيذ التسليم الرسمي.', 'Drive upload recorded — Mosallam notified for official verification.'),
                            )
                          }
                          className="px-4 py-2 text-xs font-bold text-white bg-[#04739B] hover:bg-[#035A7A] disabled:opacity-40 rounded-lg inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                        >
                          <Upload className="w-4 h-4" />
                          <span>{t(lang, 'تسجيل رابط الرفع على درايف', 'Submit Drive Upload Link')}</span>
                        </button>
                      </div>
                    )}

                    {/* 11. Mosallam verifies & executes Official Delivery */}
                    {handover.actionKind === 'mosallam_verify_official_deliver' && (
                      <div className="p-3 bg-[#04739B]/5 border border-[#04739B]/30 rounded-lg flex flex-wrap items-center justify-between gap-3">
                        <label className="flex items-center gap-2 text-xs text-slate-900 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(verifiedCheck[order.id])}
                            onChange={(e) => setVerifiedCheck((p) => ({ ...p, [order.id]: e.target.checked }))}
                          />
                          <span>
                            {t(
                              lang,
                              'فتحت الرابط أعلاه وتأكدت يدويًا من صحة النسخة وإتاحتها لموثق',
                              'I opened the Drive link above and manually verified file availability for MUWTHAQ',
                            )}
                          </span>
                        </label>
                        <button
                          type="button"
                          disabled={isBusy || !verifiedCheck[order.id]}
                          onClick={() =>
                            runAction(
                              order.id,
                              async () => {
                                await apiFetch(`/api/orders/${order.id}/official-deliver`, {
                                  method: 'POST',
                                  body: { verifiedLinkConfirmed: true },
                                });
                              },
                              t(lang, 'تم تنفيذ التسليم الرسمي لموثق (Delivered) بنجاح.', 'Official Delivery (Delivered) completed!'),
                            )
                          }
                          className="px-4 py-2 text-xs font-bold text-white bg-[#04739B] hover:bg-[#035A7A] disabled:opacity-40 rounded-lg inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                        >
                          <Send className="w-4 h-4" />
                          <span>{t(lang, 'تنفيذ التسليم الرسمي لموثق (Delivered)', 'Execute Official Delivery (Delivered)')}</span>
                        </button>
                      </div>
                    )}

                    {/* 12. Mawthoq review OR Mosallam revision split OR Publishing shortcut */}
                    {(handover.actionKind === 'mawthoq_review_video' ||
                      handover.actionKind === 'mosallam_handle_revision' ||
                      handover.actionKind === 'publishing_tracker') && (
                      <button
                        type="button"
                        onClick={() => onNavigate('reviews_publishing')}
                        className="px-4 py-2 text-xs font-bold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                      >
                        <span>
                          {handover.actionKind === 'mawthoq_review_video'
                            ? t(lang, 'فتح شاشة مراجعة واعتماد الفيديو', 'Open Video Review & Approval')
                            : handover.actionKind === 'mosallam_handle_revision'
                              ? t(lang, 'فتح تقسيم ملاحظات التعديل', 'Open Revision Notes Splitter')
                              : t(lang, 'تسجيل رابط وحالة النشر', 'Record Publishing Link & Status')}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

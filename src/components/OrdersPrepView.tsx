import React, { useState } from 'react';
import { FolderPlus, Copy, Play, Pause, CheckCircle2, Plus, AlertTriangle, ExternalLink } from 'lucide-react';
import type { SanitizedWorkspaceSnapshot } from '../domain/rbac.ts';
import type { MaterialType, PriorityLevel, SupportedLanguage, SupportedTimezone } from '../domain/types.ts';
import { formatInTimezone } from '../domain/calendar.ts';
import { describeOrderHandover } from '../domain/handover.ts';
import { apiFetch } from '../lib/api.ts';
import { MATERIAL_TYPE_LABELS, getOrderStatusLabel, t } from '../lib/i18n.ts';

interface OrdersPrepViewProps {
  workspace: SanitizedWorkspaceSnapshot;
  lang: SupportedLanguage;
  timezone: SupportedTimezone;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string, isError?: boolean) => void;
}

export function OrdersPrepView({ workspace, lang, timezone, onRefresh, onNotice }: OrdersPrepViewProps) {
  const me = workspace.me;
  const isMawthoq = me.organization === 'mawthoq';
  const canIssueOrder = isMawthoq && (me.roles.includes('mawthoq_order_issuer') || me.roles.includes('mawthoq_admin'));
  const canPrep = !isMawthoq && (me.roles.includes('materials_reviewer') || me.roles.includes('project_manager') || me.roles.includes('gm_admin'));

  const approvedScripts = workspace.scripts.filter((s) => s.status === 'approved');
  const [scriptId, setScriptId] = useState('');
  const [titleAr, setTitleAr] = useState('');
  const [titleEn, setTitleEn] = useState('');
  const [materialType, setMaterialType] = useState<MaterialType>('video_ar');
  const [priority, setPriority] = useState<PriorityLevel>('normal');
  const [clientDueDate, setClientDueDate] = useState(new Date(Date.now() + 48 * 3600 * 1000).toISOString().slice(0, 16));
  const [driveLink, setDriveLink] = useState('');
  const [instructions, setInstructions] = useState('');
  const [pauseReason, setPauseReason] = useState('');
  const [busy, setBusy] = useState(false);

  const handleIssueOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiFetch<{ timing: { noticeAr?: string | null } }>('/api/orders', {
        method: 'POST',
        body: {
          scriptId: scriptId || null,
          titleAr,
          titleEn,
          materialType,
          language: materialType === 'video_en' ? 'en' : 'ar',
          priority,
          clientDueDate: new Date(clientDueDate).toISOString(),
          externalLinks: driveLink ? [{ label: 'MUWTHAQ Drive', url: driveLink }] : [],
          instructions,
        },
      });
      setScriptId('');
      setTitleAr('');
      setTitleEn('');
      setDriveLink('');
      setInstructions('');
      await onRefresh();
      onNotice(res.timing?.noticeAr || t(lang, 'تم إصدار أمر التنفيذ وإخطار محمد فودة ومحمد مسلم.', 'Production order issued; Fouda and Mosallam notified.'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateFolders = async (orderId: string) => {
    setBusy(true);
    try {
      const res = await apiFetch<{ mode: string; folderPath: string; noteAr?: string }>(`/api/orders/${orderId}/create-folders`, {
        method: 'POST',
        body: {},
      });
      await onRefresh();
      onNotice(res.noteAr || `${t(lang, 'تم تجهيز المجلدات 01-Script..08-Revisions في:', 'Prepared 01-Script..08-Revisions at:')} ${res.folderPath}`);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const handlePrepAction = async (orderId: string, action: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/orders/${orderId}/prep`, {
        method: 'POST',
        body: { action, reason: pauseReason, justifiedWait: true },
      });
      setPauseReason('');
      await onRefresh();
      onNotice(t(lang, 'تم تحديث مرحلة التجهيز.', 'Prep stage updated.'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const copyPath = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotice(t(lang, 'تم نسخ المسار الداخلي.', 'Internal path copied.'));
    } catch {
      onNotice(text);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">{t(lang, 'أوامر التنفيذ والتجهيز والمجلدات', 'Production Orders, Prep & Folders')}</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          {t(lang, 'إصدار أمر تنفيذ منفصل بعد اعتماد الإسكربت (أو تكليف مباشر) · استلام وتجهيز محمد مسلم · مجلدات 01-Script حتى 08-Revisions.', 'Issue separate production orders locking approved scripts (or direct brief) · Mosallam prep · safe 01-Script..08-Revisions folder helper.')}
        </p>
      </div>

      {canIssueOrder && (
        <form onSubmit={handleIssueOrder} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">{t(lang, 'إصدار أمر تنفيذ جديد (موثق)', 'Issue New Production Order (MUWTHAQ)')}</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label htmlFor="ord-script" className="block text-xs font-medium text-slate-700 mb-1">
                {t(lang, 'ربط بإسكربت معتمد (اختياري)', 'Link Approved Script (Optional)')}
              </label>
              <select
                id="ord-script"
                value={scriptId}
                onChange={(e) => {
                  const id = e.target.value;
                  setScriptId(id);
                  const found = approvedScripts.find((s) => s.id === id);
                  if (found) {
                    setTitleAr(found.titleAr);
                    setTitleEn(found.titleEn);
                  }
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              >
                <option value="">{t(lang, 'تكليف مباشر بدون إسكربت', 'Direct Brief (No Script)')}</option>
                {approvedScripts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.topicCode} — {lang === 'ar' ? s.titleAr : s.titleEn} (v{s.currentVersion})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="ord-type" className="block text-xs font-medium text-slate-700 mb-1">
                {t(lang, 'نوع الإنتاج', 'Material Type')}
              </label>
              <select
                id="ord-type"
                value={materialType}
                onChange={(e) => setMaterialType(e.target.value as MaterialType)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              >
                <option value="video_ar">{t(lang, 'فيديو عربي', 'Arabic Video')}</option>
                <option value="video_en">{t(lang, 'فيديو إنجليزي', 'English Video')}</option>
                <option value="graphic_design">{t(lang, 'تصميم جرافيك', 'Graphic Design')}</option>
                <option value="extra_production">{t(lang, 'إنتاج إضافي معتمد', 'Extra Production')}</option>
              </select>
            </div>
            <div>
              <label htmlFor="ord-due" className="block text-xs font-medium text-slate-700 mb-1">
                {t(lang, 'موعد التسليم المطلوب', 'Client Due Date')}
              </label>
              <input
                id="ord-due"
                type="datetime-local"
                dir="ltr"
                required
                value={clientDueDate}
                onChange={(e) => setClientDueDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <input
              required={!scriptId}
              placeholder={t(lang, 'العنوان العربي', 'Arabic Title')}
              value={titleAr}
              onChange={(e) => setTitleAr(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              required={!scriptId}
              dir="ltr"
              placeholder="English Title"
              value={titleEn}
              onChange={(e) => setTitleEn(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as PriorityLevel)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            >
              <option value="normal">{t(lang, 'أولوية عادية', 'Normal Priority')}</option>
              <option value="high">{t(lang, 'أولوية عالية', 'High Priority')}</option>
              <option value="urgent">{t(lang, 'عاجل', 'Urgent')}</option>
              <option value="low">{t(lang, 'منخفضة', 'Low Priority')}</option>
            </select>
            <input
              dir="ltr"
              placeholder="https://drive.google.com/... (Google Drive / OneDrive / SharePoint)"
              value={driveLink}
              onChange={(e) => setDriveLink(e.target.value)}
              className="md:col-span-2 px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              placeholder={t(lang, 'تعليمات وملاحظات إضافية...', 'Additional brief notes...')}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 text-xs font-medium text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t(lang, 'إصدار أمر التنفيذ', 'Issue Production Order')}</span>
          </button>
        </form>
      )}

      {/* Orders & Prep Queue */}
      <div className="space-y-3">
        {workspace.orders.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
            {t(lang, 'لا توجد أوامر تنفيذ بعد.', 'No production orders yet.')}
          </div>
        ) : (
          workspace.orders.map((o) => {
            const st = getOrderStatusLabel(o.status, isMawthoq);
            const ho = describeOrderHandover(o, me, workspace.users);
            return (
              <div key={o.id} className={`bg-white border rounded-xl p-4 space-y-3 ${ho.isMyTurn ? 'border-[#ED8338]' : 'border-slate-200'}`}>
                <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-slate-500">{t(lang, 'المسلِّم:', 'From:')}</span>
                    <strong className="text-slate-900">{lang === 'ar' ? ho.fromPartyAr : ho.fromPartyEn}</strong>
                    <span className="text-[#04739B] font-bold">{lang === 'ar' ? '←' : '→'}</span>
                    <span className="text-slate-500">{t(lang, 'المستلِم:', 'To:')}</span>
                    <strong className="text-[#04739B]">{lang === 'ar' ? ho.toPartyAr : ho.toPartyEn}</strong>
                  </div>
                  <div className={`font-semibold ${ho.isMyTurn ? 'text-[#ED8338]' : 'text-slate-700'}`}>
                    {t(lang, 'الخطوة التالية:', 'Next:')} {lang === 'ar' ? ho.nextActionAr : ho.nextActionEn}
                  </div>
                </div>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span dir="ltr" className="font-mono font-semibold text-[#04739B]">{o.orderCode}</span>
                      <span>·</span>
                      <span dir="ltr" className="font-mono">{o.topicCode}</span>
                      <span>·</span>
                      <span>{t(lang, MATERIAL_TYPE_LABELS[o.materialType].ar, MATERIAL_TYPE_LABELS[o.materialType].en)}</span>
                      <span>·</span>
                      <span className={`font-semibold ${st.tone}`}>{t(lang, st.ar, st.en)}</span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 mt-1">
                      {o.titleAr} <span className="text-slate-400 font-normal">/ {o.titleEn}</span>
                    </h3>
                    <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-3">
                      <span>{t(lang, 'موعد التسليم:', 'Client Due:')} <strong dir="ltr" className="font-mono">{formatInTimezone(o.clientDueDate, timezone, lang)}</strong></span>
                      <span>{t(lang, 'بداية عداد SLA:', 'SLA Start:')} <strong dir="ltr" className="font-mono">{formatInTimezone(o.slaEffectiveStart, timezone, lang)}</strong></span>
                      {o.lockedScriptVersion && <span>{t(lang, 'إصدار الإسكربت المثبت:', 'Locked Script:')} <strong dir="ltr" className="font-mono">v{o.lockedScriptVersion}</strong></span>}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {o.externalLinks.map((l, idx) => (
                      <a
                        key={idx}
                        href={l.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#04739B] border border-[#04739B]/30 hover:bg-[#04739B]/5 rounded-lg"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>{l.label}</span>
                      </a>
                    ))}
                  </div>
                </div>

                {o.offTimeNotice && (
                  <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{o.offTimeNotice}</span>
                  </div>
                )}

                {!isMawthoq && (
                  <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-slate-500">{t(lang, 'المجلد الداخلي:', 'Internal Folder:')}</span>
                      {o.internalFolderPath ? (
                        <>
                          <span dir="ltr" className="font-mono text-slate-800 bg-slate-100 px-2 py-0.5 rounded">{o.internalFolderPath}</span>
                          <button
                            type="button"
                            onClick={() => copyPath(o.internalFolderPath!)}
                            className="inline-flex items-center gap-1 text-[#04739B] hover:underline"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            <span>{t(lang, 'نسخ', 'Copy')}</span>
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleCreateFolders(o.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg"
                        >
                          <FolderPlus className="w-3.5 h-3.5" />
                          <span>{t(lang, 'إنشاء هيكل 01..08', 'Create 01..08 Folders')}</span>
                        </button>
                      )}
                    </div>

                    {canPrep && (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={pauseReason}
                          onChange={(e) => setPauseReason(e.target.value)}
                          placeholder={t(lang, 'سبب توقف أو تصعيد...', 'Pause / escalation reason...')}
                          className="px-2.5 py-1 text-xs border border-slate-300 rounded-lg"
                        />
                        {o.status === 'ordered' && (
                          <button type="button" disabled={busy} onClick={() => handlePrepAction(o.id, 'receive')} className="px-3 py-1.5 text-xs font-medium text-white bg-[#04739B] rounded-lg">
                            {t(lang, 'تأكيد الاستلام', 'Confirm Receipt')}
                          </button>
                        )}
                        {['ordered', 'prep_received', 'editing_returned_missing'].includes(o.status) && (
                          <button type="button" disabled={busy} onClick={() => handlePrepAction(o.id, 'start')} className="px-3 py-1.5 text-xs font-medium text-white bg-[#04739B] rounded-lg inline-flex items-center gap-1">
                            <Play className="w-3 h-3" />
                            <span>{t(lang, 'بدء التجهيز', 'Start Prep')}</span>
                          </button>
                        )}
                        {o.status === 'prep_in_progress' && (
                          <>
                            <button type="button" disabled={busy} onClick={() => handlePrepAction(o.id, 'pause')} className="px-3 py-1.5 text-xs font-medium text-amber-800 border border-amber-300 rounded-lg inline-flex items-center gap-1">
                              <Pause className="w-3 h-3" />
                              <span>{t(lang, 'توقف مبرر', 'Pause')}</span>
                            </button>
                            <button type="button" disabled={busy} onClick={() => handlePrepAction(o.id, 'ready')} className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 rounded-lg inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>{t(lang, 'الماتريال جاهز', 'Mark Ready')}</span>
                            </button>
                          </>
                        )}
                        {o.status === 'prep_paused' && (
                          <button type="button" disabled={busy} onClick={() => handlePrepAction(o.id, 'resume')} className="px-3 py-1.5 text-xs font-medium text-white bg-[#04739B] rounded-lg">
                            {t(lang, 'استئناف التجهيز', 'Resume Prep')}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

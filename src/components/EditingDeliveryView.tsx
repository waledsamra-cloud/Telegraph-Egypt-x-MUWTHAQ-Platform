import { useState } from 'react';
import { UserCheck, Upload, CheckCircle2, RotateCcw, Play, Pause, Sparkles } from 'lucide-react';
import type { SanitizedWorkspaceSnapshot } from '../domain/rbac.ts';
import type { SupportedLanguage, SupportedTimezone } from '../domain/types.ts';
import { formatInTimezone } from '../domain/calendar.ts';
import { describeOrderHandover } from '../domain/handover.ts';
import { apiFetch } from '../lib/api.ts';
import { ORDER_STATUS_LABELS, t } from '../lib/i18n.ts';

interface EditingDeliveryViewProps {
  workspace: SanitizedWorkspaceSnapshot;
  lang: SupportedLanguage;
  timezone: SupportedTimezone;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string, isError?: boolean) => void;
}

export function EditingDeliveryView({ workspace, lang, timezone, onRefresh, onNotice }: EditingDeliveryViewProps) {
  const me = workspace.me;
  const isMosallamOrAdmin = me.roles.includes('materials_reviewer') || me.roles.includes('project_manager') || me.roles.includes('gm_admin');
  const isEditor = me.roles.includes('video_editor') || me.roles.includes('gm_admin') || me.roles.includes('project_manager');

  const editors = workspace.users.filter((u) => u.organization === 'telegraph' && u.roles.includes('video_editor'));
  const [recommendations, setRecommendations] = useState<Record<string, any>>({});
  const [selectedEditors, setSelectedEditors] = useState<Record<string, string>>({});
  const [notesByOrder, setNotesByOrder] = useState<Record<string, string>>({});
  const [timecodeByOrder, setTimecodeByOrder] = useState<Record<string, string>>({});
  const [driveByOrder, setDriveByOrder] = useState<Record<string, string>>({});
  const [verifiedCheck, setVerifiedCheck] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);

  const loadRecommendation = async (orderId: string) => {
    try {
      const rec = await apiFetch(`/api/orders/${orderId}/recommend-editor`);
      setRecommendations((prev) => ({ ...prev, [orderId]: rec }));
      if (rec.recommendedEditorId) {
        setSelectedEditors((prev) => ({ ...prev, [orderId]: rec.recommendedEditorId }));
      }
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    }
  };

  const handleAssignEditor = async (orderId: string) => {
    const editorId = selectedEditors[orderId];
    if (!editorId) return;
    setBusy(true);
    try {
      await apiFetch(`/api/orders/${orderId}/assign-editor`, {
        method: 'POST',
        body: { editorId, reason: notesByOrder[orderId] || '' },
      });
      await onRefresh();
      onNotice(t(lang, 'تم إسناد المونتير بنجاح (قرار يدوي موثق).', 'Editor assigned manually.'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const handleEditingAction = async (orderId: string, action: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/orders/${orderId}/editing`, {
        method: 'POST',
        body: {
          action,
          reason: notesByOrder[orderId] || '',
          startNow: action === 'accept_eta',
        },
      });
      await onRefresh();
      onNotice(t(lang, 'تم تحديث مرحلة المونتاج.', 'Editing status updated.'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const handleInternalReview = async (orderId: string, decision: 'return_editor' | 'approve_for_upload') => {
    setBusy(true);
    try {
      await apiFetch(`/api/orders/${orderId}/internal-review`, {
        method: 'POST',
        body: {
          decision,
          timecode: timecodeByOrder[orderId] || '00:00',
          note: notesByOrder[orderId] || '',
        },
      });
      await onRefresh();
      onNotice(
        decision === 'approve_for_upload'
          ? t(lang, 'تم اعتماد المراجعة الداخلية — جاهز لرفع المونتير على درايف موثق.', 'Internal review approved for Drive upload.')
          : t(lang, 'تمت إعادة الفيديو للمونتير بملاحظات زمنية.', 'Returned to editor with timecoded feedback.'),
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const handleDriveUpload = async (orderId: string) => {
    const driveLink = driveByOrder[orderId]?.trim();
    if (!driveLink) return;
    setBusy(true);
    try {
      await apiFetch(`/api/orders/${orderId}/drive-upload`, {
        method: 'POST',
        body: { driveLink },
      });
      await onRefresh();
      onNotice(t(lang, 'تم تسجيل رابط الرفع (بانتظار تحقق وتسليم محمد مسلم الرسمي — الرفع وحده لا يُحتسب تسليمًا).', 'Drive upload recorded — awaiting Mosallam verification & separate Official Delivery.'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const handleOfficialDeliver = async (orderId: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/orders/${orderId}/official-deliver`, {
        method: 'POST',
        body: { verifiedLinkConfirmed: Boolean(verifiedCheck[orderId]) },
      });
      await onRefresh();
      onNotice(t(lang, 'تم تنفيذ التسليم الرسمي (Delivered) وإخطار موثق ومحمد فودة.', 'Official Delivery recorded (Delivered) and MUWTHAQ + Fouda notified.'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">{t(lang, 'قائمة المونتاج والمراجعة الداخلية والتسليم الرسمي', 'Editing Queue, Internal Review & Official Delivery')}</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          {t(lang, 'ترشيح تشغيلي حسب التفرغ وحجم العمل دون أي درجات أو مقارنات أداء · مراجعة محمد مسلم · فصل الرفع على درايف عن التسليم الرسمي.', 'Operational editor recommendation by availability & workload only (no scores) · Mosallam review · Drive upload separated from Official Delivery.')}
        </p>
      </div>

      {workspace.orders.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
          {t(lang, 'لا توجد مواد في قائمة المونتاج حاليًا.', 'No items in editing queue.')}
        </div>
      ) : (
        <div className="space-y-4">
          {workspace.orders.map((o) => {
            const st = ORDER_STATUS_LABELS[o.status];
            const rec = recommendations[o.id];
            const assignedEditor = workspace.users.find((u) => u.id === o.assignedEditorId);
            const ho = describeOrderHandover(o, me, workspace.users);
            return (
              <div key={o.id} className={`bg-white border rounded-xl p-5 space-y-4 ${ho.isMyTurn ? 'border-[#ED8338]' : 'border-slate-200'}`}>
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
                      <span className={`font-semibold ${st.tone}`}>{t(lang, st.ar, st.en)}</span>
                      <span>·</span>
                      <span>
                        {t(lang, 'المونتير:', 'Editor:')}{' '}
                        <strong className="text-slate-800">{assignedEditor ? (lang === 'ar' ? assignedEditor.fullNameAr : assignedEditor.fullNameEn) : t(lang, 'غير مسند بعد', 'Unassigned')}</strong>
                      </span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 mt-1">{o.titleAr} / {o.titleEn}</h3>
                    <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-3">
                      <span>{t(lang, 'انتهاء المونتاج:', 'Edit Finished:')} <strong dir="ltr" className="font-mono">{formatInTimezone(o.editingFinishedAt, timezone, lang)}</strong></span>
                      <span>{t(lang, 'الرفع على درايف:', 'Uploaded:')} <strong dir="ltr" className="font-mono">{formatInTimezone(o.uploadedToDriveAt, timezone, lang)}</strong></span>
                      <span>{t(lang, 'أول تسليم رسمي:', 'Official Delivery:')} <strong dir="ltr" className="font-mono">{formatInTimezone(o.firstOfficialDeliveredAt, timezone, lang)}</strong></span>
                    </div>
                  </div>
                </div>

                {/* Operational Recommendation & Manual Assignment (Mosallam / Fouda) */}
                {isMosallamOrAdmin && (
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => loadRecommendation(o.id)}
                        className="px-3 py-1.5 text-xs font-medium text-[#04739B] bg-white border border-[#04739B]/30 hover:bg-[#04739B]/5 rounded-lg inline-flex items-center gap-1"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>{t(lang, 'ترشيح المونتير الأنسب (تشغيليًا)', 'Get Operational Recommendation')}</span>
                      </button>
                      <select
                        value={selectedEditors[o.id] ?? o.assignedEditorId ?? ''}
                        onChange={(e) => setSelectedEditors((p) => ({ ...p, [o.id]: e.target.value }))}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 bg-white rounded-lg"
                      >
                        <option value="">{t(lang, 'اختر المونتير يدويًا...', 'Select editor manually...')}</option>
                        {editors.map((ed) => (
                          <option key={ed.id} value={ed.id}>
                            {lang === 'ar' ? ed.fullNameAr : ed.fullNameEn}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={notesByOrder[o.id] || ''}
                        onChange={(e) => setNotesByOrder((p) => ({ ...p, [o.id]: e.target.value }))}
                        placeholder={t(lang, 'ملاحظة أو سبب إعادة الإسناد...', 'Note or reassignment reason...')}
                        className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs border border-slate-300 bg-white rounded-lg"
                      />
                      <button
                        type="button"
                        disabled={busy || !selectedEditors[o.id]}
                        onClick={() => handleAssignEditor(o.id)}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-[#04739B] hover:bg-[#035A7A] disabled:opacity-50 rounded-lg inline-flex items-center gap-1"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>{t(lang, 'تأكيد الإسناد', 'Assign')}</span>
                      </button>
                    </div>
                    {rec?.candidates?.length > 0 && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {rec.candidates.map((c: any) => (
                          <div key={c.editorId} className={`p-2 rounded border text-xs ${c.isRecommended ? 'bg-white border-[#04739B]' : 'bg-white border-slate-200'}`}>
                            <div className="font-semibold text-slate-900">
                              {lang === 'ar' ? c.fullNameAr : c.fullNameEn}{' '}
                              {c.isRecommended && <span className="text-[#04739B]">({t(lang, 'مرشح', 'Recommended')})</span>}
                            </div>
                            <div className="text-slate-600 mt-0.5">{lang === 'ar' ? c.reasonAr : c.reasonEn}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Editor Execution Controls */}
                {isEditor && (
                  <div className="flex flex-wrap items-center gap-2">
                    {o.status === 'editing_assigned' && (
                      <>
                        <button type="button" disabled={busy} onClick={() => handleEditingAction(o.id, 'accept_eta')} className="px-3 py-1.5 text-xs font-medium text-white bg-[#04739B] rounded-lg inline-flex items-center gap-1">
                          <Play className="w-3 h-3" />
                          <span>{t(lang, 'قبول الماتريال وبدء المونتاج', 'Accept & Start Editing')}</span>
                        </button>
                        <button type="button" disabled={busy} onClick={() => handleEditingAction(o.id, 'return_missing')} className="px-3 py-1.5 text-xs font-medium text-orange-700 border border-orange-300 rounded-lg">
                          {t(lang, 'إعادة نواقص لمسلم', 'Return Missing to Mosallam')}
                        </button>
                      </>
                    )}
                    {['editing_received', 'editing_paused', 'internal_revision_needed', 'revision_requested'].includes(o.status) && (
                      <button type="button" disabled={busy} onClick={() => handleEditingAction(o.id, 'start')} className="px-3 py-1.5 text-xs font-medium text-white bg-[#04739B] rounded-lg inline-flex items-center gap-1">
                        <Play className="w-3 h-3" />
                        <span>{t(lang, 'بدء / استئناف المونتاج', 'Start / Resume')}</span>
                      </button>
                    )}
                    {o.status === 'editing_in_progress' && (
                      <>
                        <button type="button" disabled={busy} onClick={() => handleEditingAction(o.id, 'pause')} className="px-3 py-1.5 text-xs font-medium text-amber-800 border border-amber-300 rounded-lg inline-flex items-center gap-1">
                          <Pause className="w-3 h-3" />
                          <span>{t(lang, 'إيقاف مؤقت', 'Pause')}</span>
                        </button>
                        <button type="button" disabled={busy} onClick={() => handleEditingAction(o.id, 'finish_submit_mosallam')} className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 rounded-lg inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>{t(lang, 'إنهاء وإرسال لمسلم وحده', 'Finish & Submit to Mosallam')}</span>
                        </button>
                      </>
                    )}
                  </div>
                )}

                {/* Mosallam Internal Review */}
                {isMosallamOrAdmin && o.status === 'internal_review_mosallam' && (
                  <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-lg flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      dir="ltr"
                      value={timecodeByOrder[o.id] || '00:00'}
                      onChange={(e) => setTimecodeByOrder((p) => ({ ...p, [o.id]: e.target.value }))}
                      placeholder="00:45"
                      className="w-20 px-2 py-1.5 text-xs font-mono border border-slate-300 bg-white rounded-lg"
                    />
                    <input
                      type="text"
                      value={notesByOrder[o.id] || ''}
                      onChange={(e) => setNotesByOrder((p) => ({ ...p, [o.id]: e.target.value }))}
                      placeholder={t(lang, 'ملاحظة مقارنة بالإسكربت...', 'Script comparison note...')}
                      className="flex-1 min-w-[180px] px-2.5 py-1.5 text-xs border border-slate-300 bg-white rounded-lg"
                    />
                    <button type="button" disabled={busy} onClick={() => handleInternalReview(o.id, 'approve_for_upload')} className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 rounded-lg">
                      {t(lang, 'اعتماد داخلي للرفع على درايف', 'Approve for Drive Upload')}
                    </button>
                    <button type="button" disabled={busy} onClick={() => handleInternalReview(o.id, 'return_editor')} className="px-3 py-1.5 text-xs font-medium text-orange-800 border border-orange-300 bg-white rounded-lg inline-flex items-center gap-1">
                      <RotateCcw className="w-3 h-3" />
                      <span>{t(lang, 'إرجاع للمونتير', 'Return to Editor')}</span>
                    </button>
                  </div>
                )}

                {/* Drive Upload (Editor) — Separate from Official Delivery! */}
                {isEditor && ['awaiting_drive_upload', 'internal_review_mosallam', 'revision_requested'].includes(o.status) && (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="url"
                      dir="ltr"
                      value={driveByOrder[o.id] || o.driveDeliveryLink || ''}
                      onChange={(e) => setDriveByOrder((p) => ({ ...p, [o.id]: e.target.value }))}
                      placeholder="https://drive.google.com/file/d/..."
                      className="flex-1 min-w-[240px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                    <button type="button" disabled={busy} onClick={() => handleDriveUpload(o.id)} className="px-3 py-1.5 text-xs font-medium text-white bg-[#04739B] rounded-lg inline-flex items-center gap-1">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{t(lang, 'تأكيد الرفع على درايف (ليس تسليمًا بعد)', 'Record Drive Upload (Not Delivered Yet)')}</span>
                    </button>
                  </div>
                )}

                {/* Mosallam Official Delivery Verification Gate */}
                {isMosallamOrAdmin && o.status === 'uploaded_pending_verify' && (
                  <div className="p-3 bg-[#04739B]/5 border border-[#04739B]/30 rounded-lg flex flex-wrap items-center justify-between gap-3">
                    <label className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(verifiedCheck[o.id])}
                        onChange={(e) => setVerifiedCheck((p) => ({ ...p, [o.id]: e.target.checked }))}
                        className="rounded border-slate-300 text-[#04739B]"
                      />
                      <span>
                        {t(lang, 'أؤكد التحقق يدويًا من الرابط وصحة النسخة وإتاحتها لموثق:', 'I manually verified the Drive link & file availability:')}
                        {' '}
                        <a href={o.driveDeliveryLink || '#'} target="_blank" rel="noopener noreferrer" className="text-[#04739B] underline font-mono" dir="ltr">
                          {o.driveDeliveryLink}
                        </a>
                      </span>
                    </label>
                    <button
                      type="button"
                      disabled={busy || !verifiedCheck[o.id]}
                      onClick={() => handleOfficialDeliver(o.id)}
                      className="px-4 py-1.5 text-xs font-medium text-white bg-[#04739B] hover:bg-[#035A7A] disabled:opacity-50 rounded-lg"
                    >
                      {t(lang, 'تنفيذ التسليم الرسمي (Delivered)', 'Execute Official Delivery (Delivered)')}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

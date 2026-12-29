import React, { useState } from 'react';
import { CheckCircle2, RotateCcw, XCircle, Globe, Plus, Layers } from 'lucide-react';
import type { SanitizedWorkspaceSnapshot } from '../domain/rbac.ts';
import type { PublishingStatus, SupportedLanguage, VideoRevisionNote } from '../domain/types.ts';
import { apiFetch } from '../lib/api.ts';
import { getOrderStatusLabel, PUBLISHING_STATUS_LABELS, t } from '../lib/i18n.ts';

interface ReviewsPublishingViewProps {
  workspace: SanitizedWorkspaceSnapshot;
  lang: SupportedLanguage;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string, isError?: boolean) => void;
}

export function ReviewsPublishingView({ workspace, lang, onRefresh, onNotice }: ReviewsPublishingViewProps) {
  const me = workspace.me;
  const isMawthoq = me.organization === 'mawthoq';
  const isMosallam = !isMawthoq && (me.roles.includes('materials_reviewer') || me.roles.includes('project_manager') || me.roles.includes('gm_admin'));
  const canPublish = isMawthoq || isMosallam;

  const [revNotes, setRevNotes] = useState<Record<string, string>>({});
  const [revCategory, setRevCategory] = useState<VideoRevisionNote['category']>('technical_editor');
  const [revTimecode, setRevTimecode] = useState('00:00');
  const [pubPlatform, setPubPlatform] = useState<'Facebook' | 'Instagram' | 'YouTube' | 'TikTok' | 'X' | 'Website' | 'Other'>('Instagram');
  const [pubUrl, setPubUrl] = useState<Record<string, string>>({});
  const [pubStatus, setPubStatus] = useState<Record<string, PublishingStatus>>({});

  // Extra Production form
  const [exOrderId, setExOrderId] = useState(workspace.orders[0]?.id || '');
  const [exDesc, setExDesc] = useState('');
  const [exOrigDur, setExOrigDur] = useState('133');
  const [exNewDur, setExNewDur] = useState('387');
  const [exReason, setExReason] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSetupStages = async (orderId: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/orders/${orderId}/review-stages`, {
        method: 'POST',
        body: {
          stages: [
            { titleAr: 'مراجعة المحتوى والمطابقة', titleEn: 'Content Review', reviewerUserId: me.id },
            { titleAr: 'الاعتماد النهائي لموثق', titleEn: 'Final MUWTHAQ Approval', reviewerUserId: me.id },
          ],
        },
      });
      await onRefresh();
      onNotice(t(lang, 'تم تثبيت مسار مراجعة الفيديو لهذه الدورة.', 'Review workflow stages locked for this cycle.'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const handleStageDecision = async (orderId: string, stageId: string, videoVersion: number, decision: 'approved' | 'revision_requested' | 'final_rejected') => {
    setBusy(true);
    try {
      await apiFetch(`/api/orders/${orderId}/review-decision`, {
        method: 'POST',
        body: { stageId, videoVersion, decision, notes: revNotes[orderId] || '', timecode: revTimecode },
      });
      await onRefresh();
      onNotice(t(lang, 'تم تسجيل قرار المراجعة.', 'Review stage decision recorded.'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const handleAddRevisionSplit = async (orderId: string) => {
    const reason = revNotes[orderId]?.trim();
    if (!reason) return;
    setBusy(true);
    try {
      await apiFetch(`/api/orders/${orderId}/revision-notes`, {
        method: 'POST',
        body: { notes: [{ category: revCategory, timecode: revTimecode, reason }] },
      });
      setRevNotes((p) => ({ ...p, [orderId]: '' }));
      await onRefresh();
      onNotice(t(lang, 'تمت إضافة ملاحظة التعديل وتوجيهها للمختص.', 'Revision note routed to specialist.'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const handleResolveNote = async (orderId: string, noteId: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/orders/${orderId}/revision-notes/${noteId}/resolve`, { method: 'PATCH' });
      await onRefresh();
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const handleAddPublishing = async (orderId: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/orders/${orderId}/publishing`, {
        method: 'POST',
        body: {
          publishingStatus: pubStatus[orderId] || undefined,
          link: pubUrl[orderId] ? { platform: pubPlatform, url: pubUrl[orderId] } : undefined,
        },
      });
      setPubUrl((p) => ({ ...p, [orderId]: '' }));
      await onRefresh();
      onNotice(t(lang, 'تم تحديث بيانات النشر وربطها بالإسكربت المعني إن وجد.', 'Publishing status and link saved.'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateExtraProd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!exOrderId) return;
    setBusy(true);
    try {
      await apiFetch('/api/extra-production', {
        method: 'POST',
        body: {
          originalOrderId: exOrderId,
          changeDescription: exDesc,
          originalDurationSec: Number(exOrigDur),
          newDurationSec: Number(exNewDur),
          reason: exReason,
        },
      });
      setExDesc('');
      setExReason('');
      await onRefresh();
      onNotice(t(lang, 'تم إنشاء طلب احتساب إنتاج إضافي — بانتظار المسار المتسلسل: فودة ← وليد ← موثق.', 'Extra production request created (Fouda -> Walid -> MUWTHAQ).'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const handleDecideExtraProd = async (id: string, decision: 'approved' | 'rejected') => {
    setBusy(true);
    try {
      await apiFetch(`/api/extra-production/${id}/decide`, { method: 'POST', body: { decision } });
      await onRefresh();
      onNotice(t(lang, 'تم تسجيل قرار طلب الإنتاج الإضافي.', 'Extra production decision recorded.'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">{t(lang, 'مراجعات موثق والتعديلات والإنتاج الإضافي والنشر', 'MUWTHAQ Reviews, Revisions, Extra Production & Publishing')}</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          {t(lang, 'مراحل مراجعة متسلسلة مثبتة لكل دورة · تقسيم ملاحظات التعديل · طلبات الإنتاج الإضافي (فودة ← وليد ← موثق) · روابط النشر المتعددة.', 'Locked multi-stage reviews · revision note splitting · sequential Extra Production approvals · multi-platform publishing tracker.')}
        </p>
      </div>

      {/* Delivered / Review / Approved Orders */}
      <div className="space-y-4">
        {workspace.orders.filter((o) => o.firstOfficialDeliveredAt || ['delivered', 'under_review', 'revision_requested', 'approved', 'final_rejected'].includes(o.status)).length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
            {t(lang, 'لا توجد فيديوهات مُسلّمة رسميًا للمراجعة أو النشر بعد.', 'No officially delivered videos awaiting review or publishing yet.')}
          </div>
        ) : (
          workspace.orders
            .filter((o) => o.firstOfficialDeliveredAt || ['delivered', 'under_review', 'revision_requested', 'approved', 'final_rejected'].includes(o.status))
            .map((o) => {
              const st = getOrderStatusLabel(o.status, isMawthoq);
              const pubSt = PUBLISHING_STATUS_LABELS[o.publishingStatus];
              const currentStages = o.reviewStages.filter((s) => s.cycleNumber === Math.max(1, o.reviewCycleNumber));
              return (
                <div key={o.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
                        <span dir="ltr" className="font-mono font-semibold text-[#04739B]">{o.orderCode}</span>
                        <span>·</span>
                        <span className={`font-semibold ${st.tone}`}>{t(lang, st.ar, st.en)}</span>
                        <span>·</span>
                        <span>V{o.currentVideoVersion} (Cycle #{o.reviewCycleNumber})</span>
                        <span>·</span>
                        <span className={`font-medium ${pubSt.tone}`}>{t(lang, pubSt.ar, pubSt.en)}</span>
                      </div>
                      <h3 className="text-sm font-bold text-slate-900 mt-1">{o.titleAr} / {o.titleEn}</h3>
                    </div>
                    {isMawthoq && currentStages.length === 0 && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSetupStages(o.id)}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-[#04739B] rounded-lg"
                      >
                        {t(lang, 'إنشاء وتثبيت مراحل المراجعة', 'Configure & Lock Review Stages')}
                      </button>
                    )}
                  </div>

                  {/* Multi-stage review controls */}
                  {currentStages.length > 0 && (
                    <div className="space-y-2 border-t border-slate-100 pt-3">
                      <div className="text-xs font-semibold text-slate-700">{t(lang, 'مراحل المراجعة الحالية', 'Active Review Stages')}</div>
                      {currentStages.map((stg) => (
                        <div key={stg.id} className="p-3 bg-slate-50 rounded-lg border border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div>
                            <span className="font-semibold text-slate-900">#{stg.stageOrder} {t(lang, stg.titleAr, stg.titleEn)}</span>
                            <span className="mx-1.5 text-slate-300">·</span>
                            <span>{stg.status}</span>
                            {stg.notes && <span className="ms-2 text-slate-600">— {stg.notes}</span>}
                          </div>
                          {isMawthoq && stg.status === 'pending' && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <input
                                type="text"
                                value={revNotes[o.id] || ''}
                                onChange={(e) => setRevNotes((p) => ({ ...p, [o.id]: e.target.value }))}
                                placeholder={t(lang, 'ملاحظة المراجعة...', 'Review note...')}
                                className="px-2 py-1 text-xs border border-slate-300 bg-white rounded"
                              />
                              <button type="button" disabled={busy} onClick={() => handleStageDecision(o.id, stg.id, o.currentVideoVersion, 'approved')} className="px-2.5 py-1 text-white bg-emerald-600 rounded inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>{t(lang, 'موافقة', 'Approve')}</span>
                              </button>
                              <button type="button" disabled={busy} onClick={() => handleStageDecision(o.id, stg.id, o.currentVideoVersion, 'revision_requested')} className="px-2.5 py-1 text-[#ED8338] border border-[#ED8338]/40 bg-white rounded inline-flex items-center gap-1">
                                <RotateCcw className="w-3 h-3" />
                                <span>{t(lang, 'طلب تعديل', 'Revision')}</span>
                              </button>
                              <button type="button" disabled={busy} onClick={() => handleStageDecision(o.id, stg.id, o.currentVideoVersion, 'final_rejected')} className="px-2.5 py-1 text-red-700 border border-red-200 bg-white rounded inline-flex items-center gap-1">
                                <XCircle className="w-3 h-3" />
                                <span>{t(lang, 'رفض نهائي', 'Final Reject')}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Mosallam Multi-Item Revision Splitter */}
                  {isMosallam && o.status === 'revision_requested' && (
                    <div className="p-3 bg-orange-50/60 border border-orange-200 rounded-lg space-y-2">
                      <div className="text-xs font-semibold text-orange-900">{t(lang, 'تقسيم ملاحظات التعديل (نقطة الاستلام الوحيدة: محمد مسلم)', 'Split Revision Notes (Sole Intake: Mohamed Mosallam)')}</div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select value={revCategory} onChange={(e) => setRevCategory(e.target.value as VideoRevisionNote['category'])} className="px-2 py-1.5 text-xs border border-slate-300 bg-white rounded-lg">
                          <option value="technical_editor">{t(lang, 'فنية ← المونتير', 'Technical -> Editor')}</option>
                          <option value="raw_mosallam">{t(lang, 'خام ← محمد مسلم', 'Raw Assets -> Mosallam')}</option>
                          <option value="editorial_fouda_shalaby">{t(lang, 'تحرير ← فودة (شلبي)', 'Editorial -> Fouda')}</option>
                          <option value="major_deadline_fouda">{t(lang, 'تغيير جوهري / موعد ← فودة', 'Major/Deadline -> Fouda')}</option>
                        </select>
                        <input type="text" dir="ltr" value={revTimecode} onChange={(e) => setRevTimecode(e.target.value)} className="w-20 px-2 py-1.5 text-xs font-mono border border-slate-300 bg-white rounded-lg" />
                        <input type="text" value={revNotes[o.id] || ''} onChange={(e) => setRevNotes((p) => ({ ...p, [o.id]: e.target.value }))} placeholder={t(lang, 'تفاصيل الملاحظة...', 'Revision detail...')} className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs border border-slate-300 bg-white rounded-lg" />
                        <button type="button" disabled={busy} onClick={() => handleAddRevisionSplit(o.id)} className="px-3 py-1.5 text-xs font-medium text-white bg-[#ED8338] rounded-lg">
                          {t(lang, 'إضافة وتوجيه', 'Add & Route')}
                        </button>
                      </div>
                    </div>
                  )}

                  {o.revisionNotes.length > 0 && (
                    <div className="space-y-1.5">
                      {o.revisionNotes.map((rn) => (
                        <div key={rn.id} className="px-3 py-2 bg-slate-50 rounded border border-slate-100 flex items-center justify-between text-xs">
                          <div>
                            <span dir="ltr" className="font-mono text-slate-500">[{rn.timecode}]</span>{' '}
                            <span className="font-medium text-slate-900">{rn.reason}</span>{' '}
                            <span className="text-slate-500">({rn.category})</span>
                          </div>
                          {rn.status === 'open' && !isMawthoq ? (
                            <button type="button" onClick={() => handleResolveNote(o.id, rn.id)} className="text-[#04739B] font-medium hover:underline">
                              {t(lang, 'إغلاق الملاحظة', 'Resolve')}
                            </button>
                          ) : (
                            <span className="text-emerald-700 font-medium">{rn.status}</span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Publishing Tracker */}
                  {canPublish && (
                    <div className="border-t border-slate-100 pt-3 space-y-2">
                      <div className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                        <Globe className="w-3.5 h-3.5 text-[#04739B]" />
                        <span>{t(lang, 'تتبع النشر (مستقل عن احتساب الإنجاز)', 'Publishing Tracker (Independent from KPI Completion)')}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={pubStatus[o.id] || o.publishingStatus}
                          onChange={(e) => setPubStatus((p) => ({ ...p, [o.id]: e.target.value as PublishingStatus }))}
                          className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                        >
                          {(['approved', 'scheduled', 'published', 'postponed', 'not_for_publishing'] as PublishingStatus[]).map((ps) => (
                            <option key={ps} value={ps}>{t(lang, PUBLISHING_STATUS_LABELS[ps].ar, PUBLISHING_STATUS_LABELS[ps].en)}</option>
                          ))}
                        </select>
                        <select value={pubPlatform} onChange={(e) => setPubPlatform(e.target.value as any)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg">
                          {['Facebook', 'Instagram', 'YouTube', 'TikTok', 'X', 'Website', 'Other'].map((pl) => (
                            <option key={pl} value={pl}>{pl}</option>
                          ))}
                        </select>
                        <input
                          type="url"
                          dir="ltr"
                          value={pubUrl[o.id] || ''}
                          onChange={(e) => setPubUrl((p) => ({ ...p, [o.id]: e.target.value }))}
                          placeholder="https://instagram.com/reel/..."
                          className="flex-1 min-w-[200px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                        />
                        <button type="button" disabled={busy} onClick={() => handleAddPublishing(o.id)} className="px-3 py-1.5 text-xs font-medium text-white bg-[#04739B] rounded-lg">
                          {t(lang, 'حفظ النشر', 'Save Publishing')}
                        </button>
                      </div>
                      {o.publishingLinks.length > 0 && (
                        <div className="flex flex-wrap gap-3 text-xs pt-1">
                          {o.publishingLinks.map((pl) => (
                            <a key={pl.id} href={pl.url} target="_blank" rel="noopener noreferrer" className="text-[#04739B] underline">
                              {pl.platform} ({pl.publishedAt.slice(0, 10)})
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
        )}
      </div>

      {/* Extra Production Substantial Re-edit Requests (Fouda -> Walid -> Mawthoq) */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-[#ED8338]" />
          <h2 className="text-sm font-bold text-slate-900">
            {t(lang, 'طلبات الإنتاج الإضافي الجوهري (مراجعة فودة ← موافقة وليد ← اعتماد موثق)', 'Substantial Extra Production Requests (Fouda -> Walid -> MUWTHAQ)')}
          </h2>
        </div>

        {workspace.orders.length > 0 && (
          <form onSubmit={handleCreateExtraProd} className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <select value={exOrderId} onChange={(e) => setExOrderId(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg">
              {workspace.orders.map((o) => (
                <option key={o.id} value={o.id}>{o.orderCode} — {o.titleAr}</option>
              ))}
            </select>
            <input required value={exDesc} onChange={(e) => setExDesc(e.target.value)} placeholder={t(lang, 'وصف إعادة الإنتاج الجوهرية...', 'Substantial change description...')} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
            <div className="flex items-center gap-2">
              <input type="number" dir="ltr" value={exOrigDur} onChange={(e) => setExOrigDur(e.target.value)} placeholder="V1 sec" className="w-1/2 px-2 py-2 text-xs border border-slate-300 rounded-lg" />
              <input type="number" dir="ltr" value={exNewDur} onChange={(e) => setExNewDur(e.target.value)} placeholder="V2 sec" className="w-1/2 px-2 py-2 text-xs border border-slate-300 rounded-lg" />
            </div>
            <input required value={exReason} onChange={(e) => setExReason(e.target.value)} placeholder={t(lang, 'السبب والجهة الطالبة...', 'Reason & requester...')} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
            <div className="md:col-span-4">
              <button type="submit" disabled={busy} className="px-4 py-2 text-xs font-medium text-white bg-[#ED8338] hover:bg-[#D66D24] rounded-lg inline-flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5" />
                <span>{t(lang, 'إنشاء طلب إنتاج إضافي مستقل', 'Submit Extra Production Request')}</span>
              </button>
            </div>
          </form>
        )}

        {workspace.extraProductionRequests.length > 0 && (
          <div className="divide-y divide-slate-100 border-t border-slate-100 pt-2">
            {workspace.extraProductionRequests.map((ex) => (
              <div key={ex.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-semibold text-slate-900">{ex.topicCode} — {ex.changeDescription}</div>
                  <div className="text-slate-500 mt-0.5">
                    {t(lang, 'الحالة:', 'Status:')} <strong className="text-[#04739B]">{ex.status}</strong> · {ex.originalDurationSec}s → {ex.newDurationSec}s · {ex.reason}
                  </div>
                </div>
                {['pending_fouda', 'pending_walid', 'pending_mawthoq'].includes(ex.status) && (
                  <div className="flex items-center gap-2">
                    <button type="button" disabled={busy} onClick={() => handleDecideExtraProd(ex.id, 'approved')} className="px-3 py-1.5 text-white bg-emerald-600 rounded-lg">
                      {t(lang, 'موافقة هذه المرحلة', 'Approve Stage')}
                    </button>
                    <button type="button" disabled={busy} onClick={() => handleDecideExtraProd(ex.id, 'rejected')} className="px-3 py-1.5 text-red-700 border border-red-200 rounded-lg">
                      {t(lang, 'رفض', 'Reject')}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

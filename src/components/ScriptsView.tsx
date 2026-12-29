import React, { useEffect, useState } from 'react';
import { Save, Send, CheckCircle2, RotateCcw, MessageSquare, GitCompare, PlusCircle } from 'lucide-react';
import type { SanitizedWorkspaceSnapshot } from '../domain/rbac.ts';
import type { SupportedLanguage, SupportedTimezone } from '../domain/types.ts';
import { formatInTimezone } from '../domain/calendar.ts';
import { apiFetch } from '../lib/api.ts';
import { SCRIPT_STATUS_LABELS, t } from '../lib/i18n.ts';

interface ScriptsViewProps {
  workspace: SanitizedWorkspaceSnapshot;
  lang: SupportedLanguage;
  timezone: SupportedTimezone;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string, isError?: boolean) => void;
}

export function ScriptsView({ workspace, lang, timezone, onRefresh, onNotice }: ScriptsViewProps) {
  const me = workspace.me;
  const isMawthoq = me.organization === 'mawthoq';
  const isFouda = !isMawthoq && (me.roles.includes('project_manager') || me.roles.includes('gm_admin'));
  const isWriter = !isMawthoq && (me.roles.includes('script_writer') || isFouda);

  const [selectedId, setSelectedId] = useState<string>(workspace.scripts[0]?.id || '');
  const [draftContent, setDraftContent] = useState('');
  const [changeSummary, setChangeSummary] = useState('');
  const [commentBody, setCommentBody] = useState('');
  const [quotedText, setQuotedText] = useState('');
  const [compareVersion, setCompareVersion] = useState<number | null>(null);
  const [showExternalForm, setShowExternalForm] = useState(false);
  const [extTitleAr, setExtTitleAr] = useState('');
  const [extTitleEn, setExtTitleEn] = useState('');
  const [extContent, setExtContent] = useState('');
  const [extLink, setExtLink] = useState('');
  const [busy, setBusy] = useState(false);

  const selectedScript = workspace.scripts.find((s) => s.id === selectedId) || workspace.scripts[0] || null;

  useEffect(() => {
    if (selectedScript) {
      const latest = selectedScript.versions[selectedScript.versions.length - 1];
      setDraftContent(latest?.content || '');
      setCompareVersion(null);
    }
  }, [selectedScript?.id, selectedScript?.currentVersion]);

  const handleSaveContent = async (createNewVersion = true) => {
    if (!selectedScript) return;
    setBusy(true);
    try {
      await apiFetch(`/api/scripts/${selectedScript.id}/content`, {
        method: 'PATCH',
        body: {
          content: draftContent,
          expectedVersion: selectedScript.currentVersion,
          createNewVersion,
          changeSummary: changeSummary || (createNewVersion ? 'حفظ إصدار جديد' : 'حفظ تلقائي'),
        },
      });
      setChangeSummary('');
      await onRefresh();
      onNotice(t(lang, 'تم حفظ الإسكربت مع سجل الإصدارات.', 'Script version saved.'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitFouda = async () => {
    if (!selectedScript) return;
    setBusy(true);
    try {
      await apiFetch(`/api/scripts/${selectedScript.id}/submit-fouda`, { method: 'POST' });
      await onRefresh();
      onNotice(t(lang, 'تم إرسال الإسكربت للمراجعة الداخلية لدى محمد فودة.', 'Submitted to Fouda for internal review.'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const handleFoudaAction = async (action: 'deliver_official' | 'return_to_shalaby') => {
    if (!selectedScript) return;
    setBusy(true);
    try {
      await apiFetch(`/api/scripts/${selectedScript.id}/fouda-action`, {
        method: 'POST',
        body: { action, content: draftContent, note: changeSummary },
      });
      setChangeSummary('');
      await onRefresh();
      onNotice(
        action === 'deliver_official'
          ? t(lang, 'تم التسليم الرسمي للإسكربت لموثق باسم Mohamed Fouda (Delivered).', 'Officially delivered to MUWTHAQ under Mohamed Fouda.')
          : t(lang, 'تمت إعادة الإسكربت للكاتب بملاحظات.', 'Returned internally for revision.'),
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const handleMawthoqAction = async (action: 'request_revision' | 'approve' | 'final_reject') => {
    if (!selectedScript) return;
    setBusy(true);
    try {
      await apiFetch(`/api/scripts/${selectedScript.id}/mawthoq-action`, {
        method: 'POST',
        body: { action, note: changeSummary },
      });
      setChangeSummary('');
      await onRefresh();
      onNotice(t(lang, 'تم تحديث حالة الإسكربت بقرار موثق.', 'MUWTHAQ script decision recorded.'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedScript || !commentBody.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/api/scripts/${selectedScript.id}/comments`, {
        method: 'POST',
        body: {
          body: commentBody,
          quotedText,
          versionNumber: selectedScript.currentVersion,
          visibility: isMawthoq ? 'shared_official' : 'internal_only',
        },
      });
      setCommentBody('');
      setQuotedText('');
      await onRefresh();
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateExternal = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/scripts/external', {
        method: 'POST',
        body: { titleAr: extTitleAr, titleEn: extTitleEn, content: extContent, externalLink: extLink || null },
      });
      setExtTitleAr('');
      setExtTitleEn('');
      setExtContent('');
      setExtLink('');
      setShowExternalForm(false);
      await onRefresh();
      onNotice(t(lang, 'تم تسجيل الإسكربت الخارجي الجاهز (مستبعد تلقائيًا من KPI فودة).', 'Ready external script added (excluded from Fouda KPI).'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const compareVerObj = selectedScript?.versions.find((v) => v.versionNumber === compareVersion) || null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{t(lang, 'محرر الإسكربتات وتتبع التسليم', 'Script Editor & Tracker')}</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {t(lang, 'حفظ الإصدارات والمقارنة والتعليقات المحددة · التسليم الرسمي باسم Mohamed Fouda · الإسكربت المعتمد ينتظر أمر تنفيذ منفصل.', 'Versioned editing, diff compare, inline comments · Official delivery under Mohamed Fouda · Approved scripts await separate production order.')}
          </p>
        </div>
        {isMawthoq && (
          <button
            type="button"
            onClick={() => setShowExternalForm((v) => !v)}
            className="px-4 py-2 text-xs font-medium text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            <span>{t(lang, 'إرسال إسكربت جاهز من موثق', 'Submit Ready External Script')}</span>
          </button>
        )}
      </div>

      {showExternalForm && isMawthoq && (
        <form onSubmit={handleCreateExternal} className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="md:col-span-2 text-xs text-slate-600">
            {t(lang, 'المسار البديل: إسكربت جاهز من موثق لا يدخل في KPI محمد فودة ويمكن إصدار أمر تنفيذ عليه مباشرة.', 'Alternative path: Ready script from MUWTHAQ excluded from Fouda KPI and eligible for direct production order.')}
          </div>
          <input required placeholder={t(lang, 'العنوان العربي', 'Arabic Title')} value={extTitleAr} onChange={(e) => setExtTitleAr(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          <input required dir="ltr" placeholder="English Title" value={extTitleEn} onChange={(e) => setExtTitleEn(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          <input dir="ltr" placeholder="https://drive.google.com/..." value={extLink} onChange={(e) => setExtLink(e.target.value)} className="md:col-span-2 px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          <textarea rows={3} placeholder={t(lang, 'نص الإسكربت الجاهز...', 'Ready script content...')} value={extContent} onChange={(e) => setExtContent(e.target.value)} className="md:col-span-2 px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          <div className="md:col-span-2">
            <button type="submit" disabled={busy} className="px-4 py-2 text-xs font-medium text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg">
              {t(lang, 'حفظ الإسكربت الجاهز', 'Save Ready Script')}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Script List */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 text-xs font-semibold text-slate-900">
            {t(lang, `قائمة الإسكربتات (${workspace.scripts.length})`, `Scripts (${workspace.scripts.length})`)}
          </div>
          {workspace.scripts.length === 0 ? (
            <p className="p-6 text-xs text-slate-500 text-center">
              {t(lang, 'لا توجد إسكربتات بعد. اختر فكرة من بنك الأفكار لتوليد مهمة كتابة تلقائيًا.', 'No scripts yet. Select an idea in Idea Bank to create a writing task.')}
            </p>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
              {workspace.scripts.map((sc) => {
                const st = SCRIPT_STATUS_LABELS[sc.status];
                const active = selectedScript?.id === sc.id;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => setSelectedId(sc.id)}
                    className={`w-full text-start p-3.5 transition-colors ${active ? 'bg-[#04739B]/5' : 'hover:bg-slate-50'}`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span dir="ltr" className="font-mono font-semibold text-[#04739B]">{sc.topicCode}</span>
                      <span className={`font-medium ${st.tone}`}>{t(lang, st.ar, st.en)}</span>
                    </div>
                    <div className="text-sm font-medium text-slate-900 mt-1 truncate">{lang === 'ar' ? sc.titleAr : sc.titleEn}</div>
                    <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap items-center gap-1.5">
                      <span>{sc.officialOwnerDisplay}</span>
                      <span>·</span>
                      <span dir="ltr" className="font-mono">v{sc.currentVersion}</span>
                      {sc.firstDeliveredAt && (
                        <>
                          <span>·</span>
                          <span dir="ltr" className="font-mono">{sc.firstDeliveredAt.slice(0, 10)}</span>
                        </>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Script Workspace */}
        <div className="lg:col-span-8 space-y-4">
          {!selectedScript ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              {t(lang, 'اختر إسكربتًا من القائمة لعرض المحرر والإصدارات والتعليقات.', 'Select a script to open the editor, versions, and comments.')}
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span dir="ltr" className="font-mono font-semibold text-[#04739B]">{selectedScript.topicCode}</span>
                    <span>·</span>
                    <span>{t(lang, 'المسؤول الرسمي:', 'Official Owner:')} {selectedScript.officialOwnerDisplay}</span>
                    <span>·</span>
                    <span>{selectedScript.sourceType === 'mawthoq_external' ? t(lang, 'خارجي (خارج KPI فودة)', 'External (Excl. KPI)') : t(lang, 'إنتاج تليجراف', 'Telegraph Internal')}</span>
                  </div>
                  <h2 className="text-base font-bold text-slate-900 mt-1">
                    {selectedScript.titleAr} <span className="text-slate-400 font-normal">/ {selectedScript.titleEn}</span>
                  </h2>
                  <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-3">
                    <span>{t(lang, 'تاريخ الكتابة:', 'Written:')} <strong dir="ltr" className="font-mono">{formatInTimezone(selectedScript.writtenAt, timezone, lang)}</strong></span>
                    <span>{t(lang, 'أول تسليم رسمي:', 'First Delivery:')} <strong dir="ltr" className="font-mono">{formatInTimezone(selectedScript.firstDeliveredAt, timezone, lang)}</strong></span>
                    <span>{t(lang, 'الاعتماد:', 'Approved:')} <strong dir="ltr" className="font-mono">{formatInTimezone(selectedScript.approvedAt, timezone, lang)}</strong></span>
                  </div>
                </div>

                {selectedScript.versions.length > 1 && (
                  <div className="flex items-center gap-1.5 text-xs">
                    <GitCompare className="w-3.5 h-3.5 text-slate-500" />
                    <select
                      aria-label={t(lang, 'مقارنة بإصدار سابق', 'Compare version')}
                      value={compareVersion ?? ''}
                      onChange={(e) => setCompareVersion(e.target.value ? Number(e.target.value) : null)}
                      className="px-2 py-1 border border-slate-200 rounded-md text-xs"
                    >
                      <option value="">{t(lang, 'بدون مقارنة', 'No Diff')}</option>
                      {selectedScript.versions.map((v) => (
                        <option key={v.id} value={v.versionNumber}>
                          v{v.versionNumber} ({v.editedByDisplay})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className={compareVerObj ? 'grid grid-cols-1 md:grid-cols-2 gap-3' : ''}>
                <div>
                  <label htmlFor="script-editor-area" className="block text-xs font-medium text-slate-700 mb-1">
                    {t(lang, `نص الإسكربت الحالي (v${selectedScript.currentVersion})`, `Current Script Text (v${selectedScript.currentVersion})`)}
                  </label>
                  <textarea
                    id="script-editor-area"
                    rows={10}
                    value={draftContent}
                    onChange={(e) => setDraftContent(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm leading-relaxed border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#04739B]"
                  />
                </div>
                {compareVerObj && (
                  <div>
                    <div className="text-xs font-medium text-slate-600 mb-1">
                      {t(lang, `إصدار المقارنة v${compareVerObj.versionNumber}`, `Compare v${compareVerObj.versionNumber}`)} — {compareVerObj.editedByDisplay}
                    </div>
                    <pre className="w-full h-[250px] overflow-auto px-3.5 py-2.5 text-sm leading-relaxed bg-slate-50 border border-slate-200 rounded-lg whitespace-pre-wrap font-sans text-slate-700">
                      {compareVerObj.content || '—'}
                    </pre>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <input
                  type="text"
                  value={changeSummary}
                  onChange={(e) => setChangeSummary(e.target.value)}
                  placeholder={t(lang, 'ملخص التعديل أو ملاحظة القرار...', 'Change summary or decision note...')}
                  className="flex-1 min-w-[200px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                />

                {(isWriter || isMawthoq) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleSaveContent(true)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-800 border border-slate-300 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{t(lang, 'حفظ إصدار جديد', 'Save Version')}</span>
                  </button>
                )}

                {isWriter && !isFouda && ['draft_shalaby', 'returned_to_shalaby'].includes(selectedScript.status) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSubmitFouda}
                    className="px-3 py-1.5 text-xs font-medium text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{t(lang, 'إرسال لمحمد فودة', 'Send to Fouda')}</span>
                  </button>
                )}

                {isFouda && selectedScript.sourceType === 'telegraph_internal' && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleFoudaAction('deliver_official')}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{t(lang, 'تسليم رسمي لموثق (Delivered)', 'Official Deliver to MUWTHAQ')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleFoudaAction('return_to_shalaby')}
                      className="px-3 py-1.5 text-xs font-medium text-amber-800 border border-amber-300 hover:bg-amber-50 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{t(lang, 'إعادة للكاتب', 'Return Internally')}</span>
                    </button>
                  </>
                )}

                {isMawthoq && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleMawthoqAction('approve')}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{t(lang, 'اعتماد الإسكربت', 'Approve Script')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleMawthoqAction('request_revision')}
                      className="px-3 py-1.5 text-xs font-medium text-[#ED8338] border border-[#ED8338]/40 hover:bg-[#ED8338]/5 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{t(lang, 'طلب تعديل من فودة', 'Request Revision')}</span>
                    </button>
                  </>
                )}
              </div>

              {/* Inline Text-Range Comments */}
              <div className="border-t border-slate-100 pt-4 space-y-3">
                <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5 text-[#04739B]" />
                  <span>{t(lang, `التعليقات المحددة على النص (${selectedScript.comments.length})`, `Inline Comments (${selectedScript.comments.length})`)}</span>
                </h3>
                <form onSubmit={handleAddComment} className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={quotedText}
                    onChange={(e) => setQuotedText(e.target.value)}
                    placeholder={t(lang, 'الجملة أو الفقرة المقصودة...', 'Quoted phrase/paragraph...')}
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                  <input
                    type="text"
                    required
                    value={commentBody}
                    onChange={(e) => setCommentBody(e.target.value)}
                    placeholder={t(lang, 'اكتب التعليق...', 'Write comment...')}
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-3 py-1.5 text-xs font-medium text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg"
                  >
                    {t(lang, 'إضافة تعليق', 'Add Comment')}
                  </button>
                </form>

                {selectedScript.comments.length > 0 && (
                  <div className="space-y-2">
                    {selectedScript.comments.map((c) => (
                      <div key={c.id} className="p-3 bg-slate-50 border border-slate-100 rounded-lg text-xs space-y-1">
                        <div className="flex items-center justify-between text-slate-500">
                          <span className="font-semibold text-slate-800">{c.authorDisplay}</span>
                          <span>v{c.versionNumber} · {c.resolved ? t(lang, 'مغلق', 'Resolved') : t(lang, 'مفتوح', 'Open')}</span>
                        </div>
                        {c.quotedText && <div className="text-slate-600 italic">"{c.quotedText}"</div>}
                        <div className="text-slate-800">{c.body}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

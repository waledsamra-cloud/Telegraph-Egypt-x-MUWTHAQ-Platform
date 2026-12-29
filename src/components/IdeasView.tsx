import React, { useState } from 'react';
import { Plus, Send, RotateCcw, CheckSquare, Clock, XCircle } from 'lucide-react';
import type { SanitizedWorkspaceSnapshot } from '../domain/rbac.ts';
import type { SupportedLanguage } from '../domain/types.ts';
import { apiFetch } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';

interface IdeasViewProps {
  workspace: SanitizedWorkspaceSnapshot;
  lang: SupportedLanguage;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string, isError?: boolean) => void;
}

export function IdeasView({ workspace, lang, onRefresh, onNotice }: IdeasViewProps) {
  const me = workspace.me;
  const isMawthoq = me.organization === 'mawthoq';
  const canAddIdea = !isMawthoq && (me.roles.includes('script_writer') || me.roles.includes('project_manager') || me.roles.includes('gm_admin'));
  const canFoudaReview = !isMawthoq && (me.roles.includes('project_manager') || me.roles.includes('gm_admin'));
  const canMawthoqSelect = isMawthoq && (me.roles.includes('mawthoq_idea_selector') || me.roles.includes('mawthoq_admin'));

  const [titleAr, setTitleAr] = useState('');
  const [titleEn, setTitleEn] = useState('');
  const [description, setDescription] = useState('');
  const [sourcesText, setSourcesText] = useState('');
  const [batchLines, setBatchLines] = useState('');
  const [showBatch, setShowBatch] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [decisionReason, setDecisionReason] = useState('');
  const [filter, setFilter] = useState<'all' | 'pending' | 'sent' | 'selected' | 'deferred'>('all');
  const [busy, setBusy] = useState(false);

  const filteredIdeas = workspace.ideas.filter((i) => {
    if (filter === 'pending') return ['draft_shalaby', 'pending_fouda', 'returned_to_shalaby'].includes(i.status);
    if (filter === 'sent') return i.status === 'sent_to_mawthoq';
    if (filter === 'selected') return i.status === 'selected';
    if (filter === 'deferred') return i.status === 'deferred';
    return true;
  });

  const handleCreateSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const sources = sourcesText.split('\n').map((s) => s.trim()).filter(Boolean);
      await apiFetch('/api/ideas', {
        method: 'POST',
        body: { titleAr, titleEn, description, sources, submitToFouda: true },
      });
      setTitleAr('');
      setTitleEn('');
      setDescription('');
      setSourcesText('');
      await onRefresh();
      onNotice(t(lang, 'تمت إضافة الفكرة وإرسالها لمراجعة محمد فودة.', 'Idea submitted for Fouda review.'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    const lines = batchLines.split('\n').map((l) => l.trim()).filter(Boolean);
    const items = lines.map((line) => {
      const [ar, en, desc] = line.split('|').map((p) => p.trim());
      return { titleAr: ar || '', titleEn: en || ar || '', description: desc || '', sources: [] };
    });
    if (items.length === 0) return;
    setBusy(true);
    try {
      await apiFetch('/api/ideas', { method: 'POST', body: { items } });
      setBatchLines('');
      setShowBatch(false);
      await onRefresh();
      onNotice(t(lang, `تمت إضافة دفعة من ${items.length} أفكار.`, `Submitted batch of ${items.length} ideas.`));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const handleFoudaReview = async (id: string, decision: 'send_to_mawthoq' | 'return_to_shalaby') => {
    setBusy(true);
    try {
      await apiFetch(`/api/ideas/${id}/fouda-review`, {
        method: 'POST',
        body: { decision, note: decisionReason },
      });
      setDecisionReason('');
      await onRefresh();
      onNotice(decision === 'send_to_mawthoq' ? t(lang, 'تم إرسال الفكرة لموثق.', 'Idea sent to MUWTHAQ.') : t(lang, 'تمت إعادة الفكرة بملاحظات.', 'Returned with feedback.'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const handleMawthoqDecide = async (decision: 'selected' | 'deferred' | 'rejected') => {
    if (selectedIds.length === 0) return;
    setBusy(true);
    try {
      await apiFetch('/api/ideas/mawthoq-decide', {
        method: 'POST',
        body: { ideaIds: selectedIds, decision, reason: decisionReason },
      });
      setSelectedIds([]);
      setDecisionReason('');
      await onRefresh();
      onNotice(t(lang, 'تم تنفيذ قرار موثق وتحديث بنك الأفكار.', 'MUWTHAQ decision recorded.'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Error', true);
    } finally {
      setBusy(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{t(lang, 'بنك الأفكار', 'Idea Bank')}</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {t(lang, 'اقتراح الأفكار (منفردة أو دفعة) · مراجعة محمد فودة · اختيار موثق المتعدد وتوليد مهام كتابة مستقلة دون تكرار.', 'Single/batch idea submission · Fouda review · MUWTHAQ multi-select creating unique script tasks.')}
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(['all', 'pending', 'sent', 'selected', 'deferred'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                filter === f ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {f === 'all' && t(lang, 'الكل', 'All')}
              {f === 'pending' && t(lang, 'مراجعة داخلية', 'Internal')}
              {f === 'sent' && t(lang, 'لدى موثق', 'At MUWTHAQ')}
              {f === 'selected' && t(lang, 'مختارة للكتابة', 'Selected')}
              {f === 'deferred' && t(lang, 'مؤجلة', 'Deferred')}
            </button>
          ))}
        </div>
      </div>

      {canAddIdea && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              {showBatch ? t(lang, 'إضافة دفعة أفكار (سطر لكل فكرة)', 'Submit Idea Batch') : t(lang, 'إضافة فكرة جديدة', 'Add New Idea')}
            </h2>
            <button
              type="button"
              onClick={() => setShowBatch((v) => !v)}
              className="text-xs font-medium text-[#04739B] hover:underline"
            >
              {showBatch ? t(lang, 'إدخال فكرة منفردة', 'Switch to Single Idea') : t(lang, 'إدخال دفعة أفكار', 'Switch to Batch Mode')}
            </button>
          </div>

          {showBatch ? (
            <form onSubmit={handleCreateBatch} className="space-y-3">
              <p className="text-xs text-slate-500">
                {t(lang, 'صيغة كل سطر: العنوان العربي | English Title | وصف مختصر', 'Format per line: Arabic Title | English Title | Short description')}
              </p>
              <textarea
                rows={4}
                required
                value={batchLines}
                onChange={(e) => setBatchLines(e.target.value)}
                placeholder="التجارة الإلكترونية في الإمارات | UAE E-Commerce | شرح مبسط"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#04739B]"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-medium text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t(lang, 'إرسال الدفعة لفودة', 'Submit Batch to Fouda')}</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleCreateSingle} className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label htmlFor="idea-ar" className="block text-xs font-medium text-slate-700 mb-1">
                  {t(lang, 'العنوان بالعربية', 'Arabic Title')}
                </label>
                <input
                  id="idea-ar"
                  type="text"
                  required
                  value={titleAr}
                  onChange={(e) => setTitleAr(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#04739B]"
                />
              </div>
              <div>
                <label htmlFor="idea-en" className="block text-xs font-medium text-slate-700 mb-1">
                  {t(lang, 'العنوان بالإنجليزية', 'English Title')}
                </label>
                <input
                  id="idea-en"
                  type="text"
                  dir="ltr"
                  required
                  value={titleEn}
                  onChange={(e) => setTitleEn(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#04739B]"
                />
              </div>
              <div>
                <label htmlFor="idea-desc" className="block text-xs font-medium text-slate-700 mb-1">
                  {t(lang, 'الوصف والزاوية التحريرية', 'Description & Angle')}
                </label>
                <textarea
                  id="idea-desc"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#04739B]"
                />
              </div>
              <div>
                <label htmlFor="idea-src" className="block text-xs font-medium text-slate-700 mb-1">
                  {t(lang, 'المصادر والروابط (سطر لكل مصدر)', 'Sources & Links (one per line)')}
                </label>
                <textarea
                  id="idea-src"
                  rows={2}
                  dir="ltr"
                  value={sourcesText}
                  onChange={(e) => setSourcesText(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#04739B]"
                />
              </div>
              <div className="md:col-span-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t(lang, 'إضافة الفكرة وإرسالها لمراجعة فودة', 'Add Idea & Submit to Fouda')}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Mawthoq Multi-Select Decision Bar */}
      {canMawthoqSelect && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
          <span className="text-xs font-semibold text-slate-800">
            {t(lang, `المحدد: ${selectedIds.length}`, `Selected: ${selectedIds.length}`)}
          </span>
          <input
            type="text"
            value={decisionReason}
            onChange={(e) => setDecisionReason(e.target.value)}
            placeholder={t(lang, 'ملاحظة أو سبب الرفض/التأجيل...', 'Reason or decision note...')}
            className="flex-1 min-w-[200px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
          />
          <button
            type="button"
            disabled={busy || selectedIds.length === 0}
            onClick={() => handleMawthoqDecide('selected')}
            className="px-3 py-1.5 text-xs font-medium text-white bg-[#04739B] hover:bg-[#035A7A] disabled:opacity-50 rounded-lg inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <CheckSquare className="w-3.5 h-3.5" />
            <span>{t(lang, 'اختيار للكتابة', 'Select for Scripting')}</span>
          </button>
          <button
            type="button"
            disabled={busy || selectedIds.length === 0}
            onClick={() => handleMawthoqDecide('deferred')}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <Clock className="w-3.5 h-3.5" />
            <span>{t(lang, 'تأجيل في البنك', 'Defer')}</span>
          </button>
          <button
            type="button"
            disabled={busy || selectedIds.length === 0}
            onClick={() => handleMawthoqDecide('rejected')}
            className="px-3 py-1.5 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 disabled:opacity-50 rounded-lg inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <XCircle className="w-3.5 h-3.5" />
            <span>{t(lang, 'رفض مع سبب', 'Reject')}</span>
          </button>
        </div>
      )}

      {/* Ideas Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filteredIdeas.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            {t(lang, 'لا توجد أفكار مطابقة للفلتر الحالي.', 'No ideas matching the current filter.')}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredIdeas.map((idea) => (
              <div key={idea.id} className="p-4 flex flex-wrap items-start justify-between gap-4 hover:bg-slate-50/50">
                <div className="flex items-start gap-3 flex-1 min-w-[260px]">
                  {canMawthoqSelect && ['sent_to_mawthoq', 'deferred'].includes(idea.status) && (
                    <input
                      type="checkbox"
                      aria-label={`Select ${idea.topicCode}`}
                      checked={selectedIds.includes(idea.id)}
                      onChange={() => toggleSelect(idea.id)}
                      className="mt-1 rounded border-slate-300 text-[#04739B]"
                    />
                  )}
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span dir="ltr" className="text-xs font-mono font-semibold text-[#04739B]">{idea.topicCode}</span>
                      <span className="text-slate-300">·</span>
                      <h3 className="text-sm font-semibold text-slate-900">{idea.titleAr}</h3>
                      <span className="text-slate-300">/</span>
                      <span dir="ltr" className="text-xs text-slate-600">{idea.titleEn}</span>
                    </div>
                    {idea.description && <p className="text-xs text-slate-600">{idea.description}</p>}
                    <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
                      <span>{t(lang, 'الحالة:', 'Status:')} <strong className="text-slate-800">{idea.status}</strong></span>
                      {idea.mawthoqDecisionReason && (
                        <>
                          <span>·</span>
                          <span>{idea.mawthoqDecisionReason}</span>
                        </>
                      )}
                      {idea.foudaNote && !isMawthoq && (
                        <>
                          <span>·</span>
                          <span className="text-amber-700">{idea.foudaNote}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {canFoudaReview && ['draft_shalaby', 'pending_fouda', 'returned_to_shalaby'].includes(idea.status) && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleFoudaReview(idea.id, 'send_to_mawthoq')}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{t(lang, 'اعتماد وإرسال لموثق', 'Send to MUWTHAQ')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleFoudaReview(idea.id, 'return_to_shalaby')}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{t(lang, 'إعادة للتعديل', 'Return')}</span>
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

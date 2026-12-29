import React, { useEffect, useState } from 'react';
import {
  Banknote,
  CheckCircle2,
  Download,
  FileCheck2,
  KeyRound,
  Mail,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import type { SanitizedWorkspaceSnapshot } from '../domain/rbac.ts';
import type { ContractKey, FinancePermission, SupportedLanguage } from '../domain/types.ts';
import { formatMinorCurrency, type CurrencyLedgerSummary } from '../domain/finance.ts';
import { apiFetch, downloadAuthenticatedFile } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';

interface FinanceViewProps {
  workspace: SanitizedWorkspaceSnapshot;
  lang: SupportedLanguage;
  onRefresh: () => Promise<void>;
}

const ALL_FINANCE_PERMS: Array<{ key: FinancePermission; ar: string; en: string }> = [
  { key: 'view', ar: 'عرض', en: 'View' },
  { key: 'create', ar: 'إنشاء', en: 'Create' },
  { key: 'edit', ar: 'تعديل', en: 'Edit' },
  { key: 'upload', ar: 'رفع PDF', en: 'Upload PDF' },
  { key: 'record_collection', ar: 'تسجيل تحصيل', en: 'Record Collection' },
  { key: 'export', ar: 'تصدير', en: 'Export' },
  { key: 'approve', ar: 'اعتماد', en: 'Approve' },
  { key: 'send', ar: 'إرسال', en: 'Send' },
];

export function FinanceView({ workspace, lang, onRefresh }: FinanceViewProps) {
  const isGm = workspace.me.roles.includes('gm_admin');
  const [summaries, setSummaries] = useState<CurrencyLedgerSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Contract configuration (Walid ONLY)
  const [contractKey, setContractKey] = useState<ContractKey>('video_telegraph');
  const [currency, setCurrency] = useState('AED');
  const [amountMajor, setAmountMajor] = useState('');
  const [dueDays, setDueDays] = useState('15');
  const [senderDetails, setSenderDetails] = useState('');
  const [recipientDetails, setRecipientDetails] = useState('');
  const [bankDetails, setBankDetails] = useState('');

  // Manual invoice creation / upload
  const [invContractKey, setInvContractKey] = useState<ContractKey>('video_telegraph');
  const [invMonthKey, setInvMonthKey] = useState(new Date().toISOString().slice(0, 7));
  const [invUploadedPdf, setInvUploadedPdf] = useState('');

  // Per-invoice actions (edit amount, send recipient, record collection)
  const [editAmountMap, setEditAmountMap] = useState<Record<string, string>>({});
  const [sendToMap, setSendToMap] = useState<Record<string, string>>({});
  const [colAmountMap, setColAmountMap] = useState<Record<string, string>>({});
  const [colProofMap, setColProofMap] = useState<Record<string, string>>({});

  // Financial Delegation (Walid ONLY, no re-delegation)
  const [delUserId, setDelUserId] = useState('');
  const [delScope, setDelScope] = useState<'all' | ContractKey>('all');
  const [delExpires, setDelExpires] = useState('');
  const [delPerms, setDelPerms] = useState<FinancePermission[]>(['view']);

  const loadSummary = async () => {
    try {
      const res = await apiFetch<{ currencies: CurrencyLedgerSummary[] }>('/api/finance/summary');
      setSummaries(res.currencies);
    } catch {
      // ignore if restricted
    }
  };

  useEffect(() => {
    if (workspace.canViewFinance) {
      void loadSummary();
    }
  }, [workspace.canViewFinance, workspace.financeInvoices.length, workspace.financeCollections.length]);

  if (!workspace.canViewFinance) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
        <ShieldAlert className="w-8 h-8 text-red-600 mx-auto" />
        <h2 className="text-base font-bold text-slate-900">
          {t(lang, 'القسم المالي معزول', 'Private Finance Access Restricted')}
        </h2>
        <p className="text-xs text-slate-600">
          {t(
            lang,
            'لا وصول مالي لأحد افتراضيًا سوى وليد محمد محمد سمره، أو بتفويض صريح وسارٍ من الإعدادات.',
            'Zero default financial access except Walid Samra or an active explicit delegation.',
          )}
        </p>
      </div>
    );
  }

  const handleSaveContract = async (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = Number(amountMajor);
    if (!Number.isFinite(numeric) || numeric < 0) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch('/api/finance/contracts', {
        method: 'POST',
        body: {
          contractKey,
          currency: currency.trim().toUpperCase(),
          monthlyAmountMinor: Math.round(numeric * 100),
          dueDays: Number(dueDays) || 15,
          senderDetails: senderDetails.trim(),
          recipientDetails: recipientDetails.trim(),
          bankDetails: bankDetails.trim(),
        },
      });
      await onRefresh();
      await loadSummary();
      setFeedback({ type: 'ok', text: t(lang, 'تم حفظ بيانات العقد المالي الثابت.', 'Fixed retainer contract saved.') });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch('/api/finance/invoices', {
        method: 'POST',
        body: {
          contractKey: invContractKey,
          monthKey: invMonthKey,
          uploadedPdfName: invUploadedPdf.trim() || undefined,
        },
      });
      setInvUploadedPdf('');
      await onRefresh();
      await loadSummary();
      setFeedback({ type: 'ok', text: t(lang, 'تم إنشاء مسودة الفاتورة الشهرية.', 'Monthly invoice draft created.') });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleEditInvoiceAmount = async (invId: string) => {
    const val = Number(editAmountMap[invId]);
    if (!Number.isFinite(val) || val < 0) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ approvalInvalidated: boolean }>(`/api/finance/invoices/${invId}`, {
        method: 'PATCH',
        body: { amountMinor: Math.round(val * 100) },
      });
      setEditAmountMap((p) => ({ ...p, [invId]: '' }));
      await onRefresh();
      await loadSummary();
      setFeedback({
        type: 'ok',
        text: res.approvalInvalidated
          ? t(lang, 'تم تعديل الفاتورة وأُبطل الاعتماد السابق تلقائيًا (يتطلب إعادة اعتماد صريحة).', 'Invoice updated — prior approval invalidated and must be re-approved.')
          : t(lang, 'تم تعديل الفاتورة.', 'Invoice updated.'),
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleInvoiceAction = async (invId: string, action: 'review' | 'approve' | 'prepare-claim') => {
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/finance/invoices/${invId}/${action}`, { method: 'POST' });
      await onRefresh();
      setFeedback({
        type: 'ok',
        text:
          action === 'prepare-claim'
            ? t(lang, 'تم تجهيز حزمة المطالبة ومسودة البريد الإنجليزية للمراجعة (لم يُرسل أي بريد تلقائيًا).', 'Claim bundle & English email draft prepared (NOT auto-sent).')
            : action === 'approve'
              ? t(lang, 'تم اعتماد الفاتورة رسميًا.', 'Invoice officially approved.')
              : t(lang, 'تمت مراجعة الفاتورة.', 'Invoice reviewed.'),
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleSendInvoice = async (invId: string) => {
    const recipients = (sendToMap[invId] || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ sent: boolean; outboxItem?: { lastError?: string } }>(
        `/api/finance/invoices/${invId}/send`,
        {
          method: 'POST',
          body: { toAddresses: recipients },
        },
      );
      await onRefresh();
      setFeedback({
        type: res.sent ? 'ok' : 'err',
        text: res.sent
          ? t(lang, 'تم إرسال الفاتورة المعتمدة.', 'Approved invoice dispatched.')
          : res.outboxItem?.lastError || t(lang, 'فشل الإرسال (تحقق من إعداد SMTP).', 'Dispatch failed (check SMTP configuration).'),
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleRecordCollection = async (invId: string) => {
    const amt = Number(colAmountMap[invId]);
    const proof = (colProofMap[invId] || '').trim();
    if (!Number.isFinite(amt) || amt <= 0 || !proof) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/finance/invoices/${invId}/collections`, {
        method: 'POST',
        body: { amountMinor: Math.round(amt * 100), proofRef: proof },
      });
      setColAmountMap((p) => ({ ...p, [invId]: '' }));
      setColProofMap((p) => ({ ...p, [invId]: '' }));
      await onRefresh();
      await loadSummary();
      setFeedback({ type: 'ok', text: t(lang, 'تم تسجيل التحصيل وتحديث الرصيد.', 'Collection recorded and balance updated.') });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleGrantDelegation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!delUserId || delPerms.length === 0) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch('/api/finance/delegations', {
        method: 'POST',
        body: {
          granteeUserId: delUserId,
          permissions: delPerms,
          contractScope: delScope,
          expiresAt: delExpires ? new Date(delExpires).toISOString() : null,
        },
      });
      setDelUserId('');
      setDelExpires('');
      await onRefresh();
      setFeedback({ type: 'ok', text: t(lang, 'تم منح التفويض المالي بنجاح (مع منع إعادة التفويض).', 'Financial delegation granted (re-delegation blocked).') });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeDelegation = async (id: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/finance/delegations/${id}/revoke`, {
        method: 'POST',
        body: { reason: 'سحب من واجهة المالية' },
      });
      await onRefresh();
      setFeedback({ type: 'ok', text: t(lang, 'تم سحب التفويض المالي فورًا.', 'Financial delegation revoked.') });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const togglePerm = (p: FinancePermission) => {
    setDelPerms((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]));
  };

  const telegraphStaff = workspace.users.filter((u) => u.organization === 'telegraph' && !u.roles.includes('gm_admin'));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {t(lang, 'المالية الخاصة والعقود والفواتير والتفويض', 'Private Finance, Fixed Retainers & Delegations')}
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {t(
              lang,
              'عقدان وفاتورتان مستقلتان شهريًا بمبلغ ثابت كامل بغض النظر عن العجز أو الزيادة أو النشر. حساب دقيق بوحدات العملة الصغرى دون جمع عملات مختلفة.',
              '2 independent fixed monthly retainers (full fixed amount regardless of deficit/surplus/publishing). Exact integer minor-unit ledger; never sums mixed currencies.',
            )}
          </p>
        </div>
        <div className="text-xs font-medium text-[#04739B] flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4" />
          <span>{t(lang, 'معزول تمامًا عن موثق وغير المفوضين', 'Strictly isolated from MUWTHAQ & non-delegates')}</span>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-lg border text-sm ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Per-Currency Ledger Summary (Never sums mixed currencies!) */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {summaries.length === 0 ? (
          <div className="md:col-span-2 bg-white border border-slate-200 rounded-xl p-5 text-xs text-slate-500">
            {t(
              lang,
              'لا توجد فواتير مسجلة بعد. اضبط قيم العقود أدناه (بدون أسعار مفترضة) لتفعيل المسودات الشهرية.',
              'No invoices recorded yet. Configure the 2 fixed monthly contracts below (no hardcoded prices).',
            )}
          </div>
        ) : (
          summaries.map((s) => (
            <div key={s.currency} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500">
                  {t(lang, 'ملخص العملة المستقل', 'Per-Currency Summary')}
                </span>
                <span dir="ltr" className="font-mono text-sm font-bold text-[#04739B]">
                  {s.currency}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-3 text-xs">
                <div>
                  <div className="text-slate-500">{t(lang, 'إجمالي الفواتير', 'Invoiced')}</div>
                  <div dir="ltr" className="text-base font-bold text-slate-900 tabular-nums mt-0.5">
                    {formatMinorCurrency(s.invoicedMinor, s.currency, 'en')}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{t(lang, 'المحصّل', 'Collected')}</div>
                  <div dir="ltr" className="text-base font-bold text-emerald-700 tabular-nums mt-0.5">
                    {formatMinorCurrency(s.collectedMinor, s.currency, 'en')}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{t(lang, 'الرصيد المتبقي', 'Outstanding')}</div>
                  <div dir="ltr" className="text-base font-bold text-[#ED8338] tabular-nums mt-0.5">
                    {formatMinorCurrency(s.outstandingMinor, s.currency, 'en')}
                  </div>
                </div>
              </div>
              {s.overdueMinor > 0 && (
                <div className="text-xs text-red-700 font-medium">
                  {t(lang, 'متأخرات مستحقة:', 'Overdue:')}{' '}
                  <span dir="ltr" className="font-mono">{formatMinorCurrency(s.overdueMinor, s.currency, 'en')}</span>
                </div>
              )}
            </div>
          ))
        )}
      </section>

      {/* Walid Contract Configuration & Manual Invoice Creation */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {isGm && (
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Banknote className="w-4 h-4 text-[#04739B]" />
              <span>{t(lang, 'إعداد العقدين الشهريين الثابتين (وليد فقط)', 'Configure 2 Fixed Monthly Contracts (Walid Only)')}</span>
            </h2>
            {workspace.financeContracts.length > 0 && (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg text-xs">
                {workspace.financeContracts.map((c) => (
                  <div key={c.id} className="px-3 py-2 flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800">
                      {lang === 'ar' ? c.beneficiaryNameAr : c.beneficiaryNameEn}
                    </span>
                    <span dir="ltr" className="font-mono font-bold text-[#04739B]">
                      {formatMinorCurrency(c.monthlyAmountMinor, c.currency, 'en')} / mo
                    </span>
                  </div>
                ))}
              </div>
            )}
            <form onSubmit={handleSaveContract} className="space-y-2.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select
                  value={contractKey}
                  onChange={(e) => setContractKey(e.target.value as ContractKey)}
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg"
                >
                  <option value="video_telegraph">{t(lang, 'عقد تليجراف مصر (فيديو)', 'Telegraph Egypt (Video)')}</option>
                  <option value="script_fouda">{t(lang, 'عقد محمد فودة (إسكربت)', 'Mohamed Fouda (Scripts)')}</option>
                </select>
                <input
                  type="text"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  dir="ltr"
                  required
                  placeholder="AED / USD / EGP"
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg uppercase font-mono"
                />
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  required
                  value={amountMajor}
                  onChange={(e) => setAmountMajor(e.target.value)}
                  dir="ltr"
                  placeholder={t(lang, 'المبلغ الشهري الثابت', 'Fixed Monthly Amount')}
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg tabular-nums"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={senderDetails}
                  onChange={(e) => setSenderDetails(e.target.value)}
                  placeholder={t(lang, 'بيانات المُرسِل / الشركة', 'Sender / Company Details')}
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  value={recipientDetails}
                  onChange={(e) => setRecipientDetails(e.target.value)}
                  placeholder={t(lang, 'بيانات العميل المستلم (موثق)', 'Recipient Details (MUWTHAQ)')}
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  value={bankDetails}
                  onChange={(e) => setBankDetails(e.target.value)}
                  placeholder={t(lang, 'بيانات الحساب البنكي / IBAN', 'Bank / IBAN Details')}
                  className="sm:col-span-2 px-2.5 py-1.5 border border-slate-300 rounded-lg"
                />
                <input
                  type="number"
                  min={1}
                  value={dueDays}
                  onChange={(e) => setDueDays(e.target.value)}
                  dir="ltr"
                  placeholder="Due Days"
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg tabular-nums"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-1.5 font-semibold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg whitespace-nowrap shrink-0"
              >
                {t(lang, 'حفظ العقد', 'Save Contract')}
              </button>
            </form>
          </section>
        )}

        {/* Create Manual Invoice / Upload Ready PDF */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Plus className="w-4 h-4 text-[#ED8338]" />
            <span>{t(lang, 'إنشاء فاتورة شهرية يدويًا أو رفع PDF جاهز', 'Create Monthly Invoice or Register Ready PDF')}</span>
          </h2>
          <form onSubmit={handleCreateInvoice} className="space-y-2.5 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                value={invContractKey}
                onChange={(e) => setInvContractKey(e.target.value as ContractKey)}
                className="px-2.5 py-1.5 border border-slate-300 rounded-lg"
              >
                <option value="video_telegraph">{t(lang, 'فاتورة تليجراف مصر (فيديو)', 'Telegraph Egypt (Video)')}</option>
                <option value="script_fouda">{t(lang, 'فاتورة محمد فودة (إسكربت)', 'Mohamed Fouda (Scripts)')}</option>
              </select>
              <input
                type="month"
                value={invMonthKey}
                onChange={(e) => setInvMonthKey(e.target.value)}
                dir="ltr"
                required
                className="px-2.5 py-1.5 border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
            <input
              type="text"
              value={invUploadedPdf}
              onChange={(e) => setInvUploadedPdf(e.target.value)}
              placeholder={t(lang, 'اسم ملف فاتورة PDF جاهزة مرفوعة (اختياري)', 'Ready uploaded PDF filename (optional)')}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
            />
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-1.5 font-semibold text-white bg-[#ED8338] hover:bg-[#d87129] rounded-lg whitespace-nowrap shrink-0"
            >
              {t(lang, 'إنشاء مسودة الفاتورة', 'Create Invoice Draft')}
            </button>
          </form>
        </section>
      </div>

      {/* Invoices List with Review -> Approve -> Claim Bundle -> Send Gate -> Collections */}
      <section className="space-y-4">
        <h2 className="text-sm font-bold text-slate-900">
          {t(lang, 'الفواتير والمطالبات الشهرية والتحصيلات', 'Invoices, Claim Bundles & Collections')}
        </h2>

        {workspace.financeInvoices.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-6 text-center text-xs text-slate-500">
            {t(lang, 'لا توجد فواتير حاليًا.', 'No invoices yet.')}
          </div>
        ) : (
          workspace.financeInvoices.map((inv) => {
            const cols = workspace.financeCollections.filter((c) => c.invoiceId === inv.id);
            const collectedMinor = cols.reduce((acc, c) => acc + c.amountMinor, 0);
            const remainingMinor = Math.max(0, inv.amountMinor - collectedMinor);

            return (
              <div key={inv.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-bold text-slate-900 flex flex-wrap items-center gap-2">
                      <span dir="ltr" className="font-mono text-[#04739B]">
                        {inv.invoiceNumber}
                      </span>
                      <span>· {inv.contractKey === 'video_telegraph' ? 'Telegraph Egypt (Video)' : 'Mohamed Fouda (Scripts)'}</span>
                      <span dir="ltr" className="text-xs text-slate-500">
                        · {inv.monthKey}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 mt-1 flex flex-wrap gap-3">
                      <span dir="ltr" className="font-semibold text-slate-900 tabular-nums">
                        {formatMinorCurrency(inv.amountMinor, inv.currency, 'en')}
                      </span>
                      <span>·</span>
                      <span>
                        {t(lang, 'الاستحقاق:', 'Due:')} <span dir="ltr">{inv.dueDate}</span>
                      </span>
                      <span>·</span>
                      <span className={inv.approvalValid ? 'text-emerald-700 font-semibold' : 'text-[#ED8338] font-semibold'}>
                        {inv.approvalValid
                          ? t(lang, `معتمدة (إصدار v${inv.approvalVersion})`, `Approved (v${inv.approvalVersion})`)
                          : t(lang, 'غير معتمدة — يُمنع الإرسال', 'Unapproved — Send Blocked')}
                      </span>
                      <span>· {inv.status}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        downloadAuthenticatedFile(`/api/exports/invoice/${inv.id}/pdf`, `${inv.invoiceNumber}.pdf`)
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>PDF</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleInvoiceAction(inv.id, 'review')}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
                    >
                      {t(lang, 'مراجعة', 'Review')}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleInvoiceAction(inv.id, 'approve')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg whitespace-nowrap shrink-0"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{t(lang, 'اعتماد صريح', 'Explicit Approve')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleInvoiceAction(inv.id, 'prepare-claim')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#04739B] border border-[#04739B]/40 hover:bg-[#04739B]/5 rounded-lg whitespace-nowrap shrink-0"
                    >
                      <FileCheck2 className="w-3.5 h-3.5" />
                      <span>{t(lang, 'تجهيز المطالبة الشهرية', 'Prepare Claim Bundle')}</span>
                    </button>
                  </div>
                </div>

                {/* Reviewable English Claim Draft (Never Auto-Sent) */}
                {inv.claimBundleEmailDraft && (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-700">
                      {t(lang, 'مسودة بريد المطالبة الإنجليزية للمراجعة (لم تُرسل تلقائيًا)', 'Reviewable English Claim Email Draft (Not Auto-Sent)')}
                    </div>
                    <pre dir="ltr" className="text-[11px] text-slate-700 whitespace-pre-wrap font-mono leading-relaxed">
                      {inv.claimBundleEmailDraft}
                    </pre>
                  </div>
                )}

                {/* Edit (with approval-invalidation guard) & Approved Send Gate */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-100 text-xs">
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      step="0.01"
                      value={editAmountMap[inv.id] || ''}
                      onChange={(e) => setEditAmountMap((p) => ({ ...p, [inv.id]: e.target.value }))}
                      dir="ltr"
                      placeholder={t(lang, 'تعديل المبلغ (يبطل الاعتماد)', 'Edit amount (invalidates approval)')}
                      className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      disabled={busy || !editAmountMap[inv.id]}
                      onClick={() => handleEditInvoiceAmount(inv.id)}
                      className="px-3 py-1.5 font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
                    >
                      {t(lang, 'تعديل', 'Edit')}
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={sendToMap[inv.id] || ''}
                      onChange={(e) => setSendToMap((p) => ({ ...p, [inv.id]: e.target.value }))}
                      dir="ltr"
                      placeholder="finance@mawthoq.example"
                      className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      disabled={busy || !inv.approvalValid}
                      title={!inv.approvalValid ? t(lang, 'يجب اعتماد الفاتورة أولاً', 'Invoice must be approved first') : ''}
                      onClick={() => handleSendInvoice(inv.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 font-semibold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg whitespace-nowrap shrink-0 disabled:opacity-40"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      <span>{t(lang, 'إرسال معتمد', 'Send Approved')}</span>
                    </button>
                  </div>
                </div>

                {/* Partial / Full Collections */}
                <div className="pt-2 border-t border-slate-100 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-700 flex items-center gap-1.5">
                      <Wallet className="w-3.5 h-3.5 text-emerald-700" />
                      <span>{t(lang, 'التحصيلات والرصيد', 'Collections & Balance')}</span>
                    </span>
                    <span dir="ltr" className="tabular-nums text-slate-600">
                      Collected: <strong>{formatMinorCurrency(collectedMinor, inv.currency, 'en')}</strong> · Remaining:{' '}
                      <strong className="text-[#ED8338]">{formatMinorCurrency(remainingMinor, inv.currency, 'en')}</strong>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="number"
                      step="0.01"
                      value={colAmountMap[inv.id] || ''}
                      onChange={(e) => setColAmountMap((p) => ({ ...p, [inv.id]: e.target.value }))}
                      dir="ltr"
                      placeholder={t(lang, 'مبلغ التحصيل', 'Collection Amount')}
                      className="w-36 px-2.5 py-1.5 border border-slate-300 rounded-lg tabular-nums"
                    />
                    <input
                      type="text"
                      value={colProofMap[inv.id] || ''}
                      onChange={(e) => setColProofMap((p) => ({ ...p, [inv.id]: e.target.value }))}
                      placeholder={t(lang, 'مرجع التحويل البنكي / الإثبات', 'Bank transfer reference / proof')}
                      className="flex-1 min-w-[180px] px-2.5 py-1.5 border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      disabled={busy || !colAmountMap[inv.id] || !colProofMap[inv.id]}
                      onClick={() => handleRecordCollection(inv.id)}
                      className="px-3 py-1.5 font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg whitespace-nowrap shrink-0"
                    >
                      {t(lang, 'تسجيل تحصيل', 'Record Collection')}
                    </button>
                  </div>
                  {cols.length > 0 && (
                    <div className="text-[11px] text-slate-600 space-y-1">
                      {cols.map((c) => (
                        <div key={c.id} className="flex items-center justify-between bg-slate-50 px-2.5 py-1 rounded">
                          <span>
                            <span dir="ltr" className="font-mono font-semibold">
                              {formatMinorCurrency(c.amountMinor, c.currency, 'en')}
                            </span>{' '}
                            · {c.proofRef}
                          </span>
                          <span dir="ltr" className="text-slate-400">
                            {c.collectedDate}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </section>

      {/* Walid Financial Delegations Manager (§2 & §10: No Re-delegation) */}
      {isGm && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#04739B]" />
              <span>{t(lang, 'التفويض المالي المخصص (وليد فقط — يمنع إعادة التفويض)', 'Financial Delegations (Walid Only — No Re-delegation)')}</span>
            </h2>
          </div>

          <form onSubmit={handleGrantDelegation} className="space-y-3 bg-slate-50 p-3.5 rounded-lg border border-slate-200 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <select
                value={delUserId}
                onChange={(e) => setDelUserId(e.target.value)}
                required
                className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              >
                <option value="">{t(lang, 'اختر موظف تليجراف...', 'Select Telegraph staff...')}</option>
                {telegraphStaff.map((u) => (
                  <option key={u.id} value={u.id}>
                    {lang === 'ar' ? u.fullNameAr : u.fullNameEn}
                  </option>
                ))}
              </select>
              <select
                value={delScope}
                onChange={(e) => setDelScope(e.target.value as typeof delScope)}
                className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              >
                <option value="all">{t(lang, 'جميع العقود', 'All Contracts')}</option>
                <option value="video_telegraph">{t(lang, 'عقد الفيديو فقط', 'Video Contract Only')}</option>
                <option value="script_fouda">{t(lang, 'عقد الإسكربتات فقط', 'Scripts Contract Only')}</option>
              </select>
              <input
                type="date"
                value={delExpires}
                onChange={(e) => setDelExpires(e.target.value)}
                dir="ltr"
                className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex flex-wrap gap-3">
              {ALL_FINANCE_PERMS.map((p) => (
                <label key={p.key} className="inline-flex items-center gap-1.5 text-slate-700">
                  <input
                    type="checkbox"
                    checked={delPerms.includes(p.key)}
                    onChange={() => togglePerm(p.key)}
                  />
                  <span>{lang === 'ar' ? p.ar : p.en}</span>
                </label>
              ))}
            </div>

            <button
              type="submit"
              disabled={busy}
              className="px-4 py-1.5 font-semibold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg whitespace-nowrap shrink-0"
            >
              {t(lang, 'منح التفويض المالي', 'Grant Financial Delegation')}
            </button>
          </form>

          {workspace.financialDelegations.length > 0 && (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg text-xs">
              {workspace.financialDelegations.map((d) => {
                const grantee = workspace.users.find((u) => u.id === d.granteeUserId);
                return (
                  <div key={d.id} className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-slate-900">
                        {grantee ? (lang === 'ar' ? grantee.fullNameAr : grantee.fullNameEn) : d.granteeUserId}
                      </span>
                      <span className="text-slate-500 mx-2">· {d.contractScope}</span>
                      <span className="text-[#04739B]">{d.permissions.join(', ')}</span>
                      {d.revokedAt && (
                        <span className="text-red-600 ms-2 font-semibold">
                          ({t(lang, 'مسحوب', 'Revoked')})
                        </span>
                      )}
                    </div>
                    {!d.revokedAt && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleRevokeDelegation(d.id)}
                        className="text-red-600 hover:underline font-medium whitespace-nowrap shrink-0"
                      >
                        {t(lang, 'سحب التفويض', 'Revoke')}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

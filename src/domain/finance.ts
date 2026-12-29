import { hasFinancePermission } from './rbac.ts';
import type {
  FinancialDelegation,
  FinanceCollection,
  FinanceInvoice,
  UserAccount,
} from './types.ts';

/**
 * Exact integer minor-unit currency formatter.
 */
export function formatMinorCurrency(
  amountMinor: number,
  currency: string,
  locale: 'ar' | 'en' = 'en',
): string {
  const major = amountMinor / 100;
  try {
    return new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-US', {
      style: 'currency',
      currency: currency || 'AED',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(major);
  } catch {
    return `${major.toFixed(2)} ${currency}`;
  }
}

/**
 * Computes exact minor-unit totals grouped strictly per currency (NEVER sums mixed currencies).
 */
export interface CurrencyLedgerSummary {
  currency: string;
  invoicedMinor: number;
  collectedMinor: number;
  outstandingMinor: number;
  overdueMinor: number;
  invoiceCount: number;
}

export function computePerCurrencyFinanceSummary(
  invoices: FinanceInvoice[],
  collections: FinanceCollection[],
  todayYmd: string,
): CurrencyLedgerSummary[] {
  const byCurrency = new Map<string, CurrencyLedgerSummary>();

  const ensure = (cur: string): CurrencyLedgerSummary => {
    let entry = byCurrency.get(cur);
    if (!entry) {
      entry = {
        currency: cur,
        invoicedMinor: 0,
        collectedMinor: 0,
        outstandingMinor: 0,
        overdueMinor: 0,
        invoiceCount: 0,
      };
      byCurrency.set(cur, entry);
    }
    return entry;
  };

  for (const inv of invoices) {
    const entry = ensure(inv.currency);
    entry.invoicedMinor += inv.amountMinor;
    entry.invoiceCount += 1;

    const invCollected = collections
      .filter((c) => c.invoiceId === inv.id && c.currency === inv.currency)
      .reduce((s, c) => s + c.amountMinor, 0);
    const remaining = Math.max(0, inv.amountMinor - invCollected);
    entry.collectedMinor += invCollected;
    entry.outstandingMinor += remaining;
    if (remaining > 0 && inv.dueDate < todayYmd) {
      entry.overdueMinor += remaining;
    }
  }

  return Array.from(byCurrency.values()).sort((a, b) => a.currency.localeCompare(b.currency));
}

export function computeInvoiceBalanceMinor(
  invoice: FinanceInvoice,
  collections: FinanceCollection[],
): {
  collectedMinor: number;
  remainingMinor: number;
  derivedStatus: FinanceInvoice['status'];
} {
  const collectedMinor = collections
    .filter((c) => c.invoiceId === invoice.id && c.currency === invoice.currency)
    .reduce((sum, c) => sum + c.amountMinor, 0);
  const remainingMinor = Math.max(0, invoice.amountMinor - collectedMinor);

  let derivedStatus = invoice.status;
  if (collectedMinor >= invoice.amountMinor && invoice.amountMinor > 0) {
    derivedStatus = 'paid';
  } else if (collectedMinor > 0) {
    derivedStatus = 'partially_paid';
  }
  return { collectedMinor, remainingMinor, derivedStatus };
}

/**
 * §10 Rule: Any change to amount, contract, sender/recipient details, or attachments after approval
 * IMMEDIATELY invalidates approval and forces re-approval before sending.
 */
export function applyInvoiceEditWithApprovalGuard(
  invoice: FinanceInvoice,
  patch: Partial<
    Pick<
      FinanceInvoice,
      'amountMinor' | 'contractId' | 'currency' | 'senderDetails' | 'recipientDetails' | 'attachments' | 'dueDate' | 'uploadedPdfName'
    >
  >,
  nowIso: string = new Date().toISOString(),
): {
  approvalInvalidated: boolean;
  updated: FinanceInvoice;
} {
  const sensitiveChanged =
    (patch.amountMinor !== undefined && patch.amountMinor !== invoice.amountMinor) ||
    (patch.contractId !== undefined && patch.contractId !== invoice.contractId) ||
    (patch.currency !== undefined && patch.currency !== invoice.currency) ||
    (patch.senderDetails !== undefined && patch.senderDetails !== invoice.senderDetails) ||
    (patch.recipientDetails !== undefined && patch.recipientDetails !== invoice.recipientDetails) ||
    (patch.uploadedPdfName !== undefined && patch.uploadedPdfName !== invoice.uploadedPdfName) ||
    (patch.attachments !== undefined && JSON.stringify(patch.attachments) !== JSON.stringify(invoice.attachments));

  const approvalInvalidated = Boolean(invoice.approvalValid && sensitiveChanged);

  const updated: FinanceInvoice = {
    ...invoice,
    ...patch,
    approvalValid: approvalInvalidated ? false : invoice.approvalValid,
    approvedBy: approvalInvalidated ? null : invoice.approvedBy,
    approvedAt: approvalInvalidated ? null : invoice.approvedAt,
    approvalVersion: approvalInvalidated ? invoice.approvalVersion + 1 : invoice.approvalVersion,
    status: approvalInvalidated && invoice.status === 'approved' ? 'draft' : invoice.status,
    updatedAt: nowIso,
  };

  return { approvalInvalidated, updated };
}

/**
 * Server-side & queue-side hard block: NEVER send an invoice unless it holds an active valid approval
 * AND the actor has active explicit `send` permission from Walid or a non-expired delegation.
 */
export function validateInvoiceSendGate(params: {
  invoice: FinanceInvoice;
  actor: UserAccount;
  delegations: FinancialDelegation[];
  nowIso?: string;
}): { allowed: boolean; reasonAr?: string; reasonEn?: string } {
  const nowIso = params.nowIso ?? new Date().toISOString();
  if (!params.invoice.approvalValid || !params.invoice.approvedBy || !params.invoice.approvedAt) {
    return {
      allowed: false,
      reasonAr: 'ممنوع إرسال الفاتورة بدون اعتماد سارٍ من وليد أو مفوض معتمد (أو بعد تعديل بيانات الفاتورة).',
      reasonEn: 'Sending is blocked: invoice lacks active valid approval from Walid or a valid delegated approver.',
    };
  }
  const canSend = hasFinancePermission(
    params.actor,
    params.delegations,
    'send',
    params.invoice.contractKey,
    nowIso,
  );
  if (!canSend) {
    return {
      allowed: false,
      reasonAr: 'ليس لديك صلاحية إرسال الفواتير لهذا العقد أو تم سحب/انتهاء التفويض.',
      reasonEn: 'You do not hold active invoice send permission for this contract.',
    };
  }
  return { allowed: true };
}

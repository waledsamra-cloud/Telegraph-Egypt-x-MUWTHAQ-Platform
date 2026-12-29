import nodemailer from 'nodemailer';
import type { EmailAccountConfig, EmailOutboxItem } from '../domain/types.ts';

export interface EmailSendResult {
  success: boolean;
  error?: string;
  messageId?: string;
}

/**
 * Safe Email Transport (§8 & §10):
 * - NEVER logs fake success when SMTP is unconfigured or disabled.
 * - Supports a local test sink (`useLocalTestSink: true`) using nodemailer `jsonTransport`
 *   for automated testing without sending any real external email.
 * - Never sends real emails during dev unless explicitly configured with live SMTP credentials.
 */
export async function dispatchOutboxEmail(
  item: EmailOutboxItem,
  account: EmailAccountConfig | undefined,
  smtpPasswordFromEnvOrVault?: string,
): Promise<EmailSendResult> {
  if (!account) {
    return {
      success: false,
      error: 'لا يوجد حساب بريد مرتبط — الإرسال معطّل حتى ضبط الإعدادات من وليد (لم يُسجَّل نجاح وهمي).',
    };
  }
  if (!account.enabled) {
    return {
      success: false,
      error: 'حساب البريد معطّل حاليًا في الإعدادات — لم يتم الإرسال.',
    };
  }

  if (account.useLocalTestSink) {
    const transport = nodemailer.createTransport({ jsonTransport: true });
    const info = await transport.sendMail({
      from: item.fromAddress || account.fromAddress,
      to: item.toAddresses.join(', '),
      cc: item.ccAddresses.length > 0 ? item.ccAddresses.join(', ') : undefined,
      bcc: item.bccAddresses.length > 0 ? item.bccAddresses.join(', ') : undefined,
      subject: item.subject,
      text: item.body,
    });
    return {
      success: true,
      messageId: info.messageId || `local-sink-${Date.now()}`,
    };
  }

  const secret = smtpPasswordFromEnvOrVault || process.env.SMTP_PASS || '';
  if (!account.smtpHost || !account.smtpUser || !secret) {
    return {
      success: false,
      error: 'إعدادات خادم SMTP غير مكتملة (المضيف/المستخدم/السر غير مضبوط) — الإرسال معطّل بدون نجاح وهمي.',
    };
  }

  try {
    const transport = nodemailer.createTransport({
      host: account.smtpHost,
      port: account.smtpPort || 587,
      secure: Boolean(account.smtpSecure),
      auth: {
        user: account.smtpUser,
        pass: secret,
      },
    });
    const info = await transport.sendMail({
      from: item.fromAddress || account.fromAddress,
      to: item.toAddresses.join(', '),
      cc: item.ccAddresses.length > 0 ? item.ccAddresses.join(', ') : undefined,
      bcc: item.bccAddresses.length > 0 ? item.bccAddresses.join(', ') : undefined,
      subject: item.subject,
      text: item.body,
    });
    return {
      success: true,
      messageId: info.messageId,
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'SMTP delivery failed',
    };
  }
}

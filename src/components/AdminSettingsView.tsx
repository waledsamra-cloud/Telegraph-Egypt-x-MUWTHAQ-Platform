import React, { useState } from 'react';
import {
  DatabaseBackup,
  KeyRound,
  Mail,
  Settings,
  ShieldCheck,
  UserPlus,
  Users,
  History,
  LogOut,
} from 'lucide-react';
import type { SanitizedWorkspaceSnapshot } from '../domain/rbac.ts';
import type { SupportedLanguage, SupportedTimezone, UserRole } from '../domain/types.ts';
import { formatInTimezone } from '../domain/calendar.ts';
import { apiFetch } from '../lib/api.ts';
import { ROLE_LABELS, t } from '../lib/i18n.ts';

interface AdminSettingsViewProps {
  workspace: SanitizedWorkspaceSnapshot;
  lang: SupportedLanguage;
  timezone: SupportedTimezone;
  onRefresh: () => Promise<void>;
}

const TELEGRAPH_ROLES: UserRole[] = [
  'gm_admin',
  'project_manager',
  'script_writer',
  'materials_reviewer',
  'video_editor',
];

const MAWTHOQ_ROLES: UserRole[] = [
  'mawthoq_admin',
  'mawthoq_coordinator',
  'mawthoq_idea_selector',
  'mawthoq_script_reviewer',
  'mawthoq_script_approver',
  'mawthoq_order_issuer',
  'mawthoq_video_reviewer',
  'mawthoq_video_approver',
  'mawthoq_report_approver',
  'mawthoq_publisher',
];

export function AdminSettingsView({ workspace, lang, timezone, onRefresh }: AdminSettingsViewProps) {
  const isGm = workspace.me.roles.includes('gm_admin');
  const isMawthoqAdmin = workspace.me.roles.includes('mawthoq_admin');
  const canManageAnyUsers = isGm || isMawthoqAdmin;

  // Add user & invite
  const [newOrg, setNewOrg] = useState<'telegraph' | 'mawthoq'>(isGm ? 'mawthoq' : 'mawthoq');
  const [newNameAr, setNewNameAr] = useState('');
  const [newNameEn, setNewNameEn] = useState('');
  const [newJobAr, setNewJobAr] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRoles, setNewRoles] = useState<UserRole[]>(['mawthoq_coordinator']);
  const [issuedInvite, setIssuedInvite] = useState<{ token: string; expiresAt: string; label: string } | null>(null);

  // Global settings (Walid ONLY)
  const [approvedMediaRoot, setApprovedMediaRoot] = useState(workspace.settings.approvedMediaRoot || '');
  const [financeEnabled, setFinanceEnabled] = useState(workspace.settings.financeModuleEnabled);
  const [defaultTz, setDefaultTz] = useState<SupportedTimezone>(workspace.settings.defaultReportTimezone);

  // Email SMTP config (Walid ONLY)
  const [smtpLabel, setSmtpLabel] = useState('Official Project SMTP');
  const [smtpFrom, setSmtpFrom] = useState('');
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState('587');
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpEnabled, setSmtpEnabled] = useState(false);

  // MFA & Backup
  const [mfaResult, setMfaResult] = useState<{ secret: string; sample: string } | null>(null);
  const [backupResult, setBackupResult] = useState<{ backupId: string; backupDir: string; checksum: string } | null>(null);
  const [restoreDir, setRestoreDir] = useState('');

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNameAr.trim() || !newNameEn.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ inviteToken: string; expiresAt: string }>('/api/users', {
        method: 'POST',
        body: {
          organization: isGm ? newOrg : 'mawthoq',
          fullNameAr: newNameAr.trim(),
          fullNameEn: newNameEn.trim(),
          jobTitleAr: newJobAr.trim(),
          email: newEmail.trim() || null,
          roles: newRoles,
        },
      });
      setIssuedInvite({
        token: res.inviteToken,
        expiresAt: res.expiresAt,
        label: newNameAr.trim(),
      });
      setNewNameAr('');
      setNewNameEn('');
      setNewJobAr('');
      setNewEmail('');
      await onRefresh();
      setFeedback({ type: 'ok', text: t(lang, 'تم إنشاء الحساب وتوليد رمز دعوة مؤقت آمن.', 'User created with single-use expiring invite token.') });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleIssueInvite = async (userId: string, label: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ inviteToken: string; expiresAt: string }>(`/api/users/${userId}/invite`, {
        method: 'POST',
      });
      setIssuedInvite({ token: res.inviteToken, expiresAt: res.expiresAt, label });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleUserRole = async (userId: string, currentRoles: UserRole[], role: UserRole) => {
    const nextRoles = currentRoles.includes(role)
      ? currentRoles.filter((r) => r !== role)
      : [...currentRoles, role];
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/users/${userId}`, {
        method: 'PATCH',
        body: { roles: nextRoles },
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveGlobalSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch('/api/settings', {
        method: 'PATCH',
        body: {
          approvedMediaRoot: approvedMediaRoot.trim(),
          financeModuleEnabled: financeEnabled,
          defaultReportTimezone: defaultTz,
        },
      });
      await onRefresh();
      setFeedback({ type: 'ok', text: t(lang, 'تم حفظ إعدادات المنصة.', 'Platform settings updated.') });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSmtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch('/api/email/accounts', {
        method: 'POST',
        body: {
          label: smtpLabel.trim(),
          fromAddress: smtpFrom.trim(),
          smtpHost: smtpHost.trim(),
          smtpPort: Number(smtpPort) || 587,
          smtpUser: smtpUser.trim(),
          enabled: smtpEnabled,
        },
      });
      await onRefresh();
      setFeedback({
        type: 'ok',
        text: t(lang, 'تم حفظ إعداد حساب البريد (يُحفظ سر SMTP خارج الكود في متغير البيئة SMTP_PASS).', 'SMTP account saved (keep password in SMTP_PASS env var).'),
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleEnableMfa = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ mfaSecret: string; sampleCode: string }>('/api/auth/mfa/enable', {
        method: 'POST',
      });
      setMfaResult({ secret: res.mfaSecret, sample: res.sampleCode });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeSessions = async (userId?: string) => {
    setBusy(true);
    try {
      await apiFetch('/api/auth/revoke-sessions', {
        method: 'POST',
        body: userId ? { userId } : {},
      });
      setFeedback({ type: 'ok', text: t(lang, 'تم إبطال الجلسات النشطة بنجاح.', 'Active sessions revoked.') });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBackup = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ backupId: string; backupDir: string; checksum: string }>('/api/admin/backup', {
        method: 'POST',
      });
      setBackupResult(res);
      setRestoreDir(res.backupDir);
      setFeedback({ type: 'ok', text: t(lang, 'تم إنشاء نسخة احتياطية مشفّرة البصمة بنجاح.', 'Checksummed backup created.') });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreBackup = async () => {
    if (!restoreDir.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch('/api/admin/restore', {
        method: 'POST',
        body: { backupDir: restoreDir.trim() },
      });
      await onRefresh();
      setFeedback({ type: 'ok', text: t(lang, 'تمت الاستعادة بنجاح مع التحقق من سلامة البصمة.', 'Backup restored with checksum verification.') });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const availableRoleChoices = (isGm ? newOrg : 'mawthoq') === 'telegraph' ? TELEGRAPH_ROLES : MAWTHOQ_ROLES;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {t(lang, 'الحسابات والأدوار والإعدادات والتدقيق', 'Users, Roles, Settings & Audit Log')}
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {t(
              lang,
              'دعوات مؤقتة بدون كلمات سر مشتركة، مصادقة ثنائية MFA، عزل تام بين تليجراف وموثق، وسجل تدقيق غير قابل للتعديل.',
              'Expiring single-use invites (no shared passwords), TOTP MFA, strict org isolation, and immutable audit trail.',
            )}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={handleEnableMfa}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#04739B] border border-[#04739B]/40 hover:bg-[#04739B]/5 rounded-lg whitespace-nowrap shrink-0"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{t(lang, 'تفعيل MFA لحسابي', 'Enable My MFA')}</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => handleRevokeSessions()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t(lang, 'إبطال جلساتي', 'Revoke My Sessions')}</span>
          </button>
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

      {mfaResult && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs space-y-1">
          <div className="font-semibold text-amber-900">
            {t(lang, 'تم تفعيل المصادقة الثنائية TOTP — احفظ المفتاح في تطبيق Authenticator:', 'TOTP MFA Enabled — Save Secret in Authenticator:')}
          </div>
          <div dir="ltr" className="font-mono font-bold text-slate-900 select-all">
            Secret: {mfaResult.secret} · Current Code: {mfaResult.sample}
          </div>
        </div>
      )}

      {issuedInvite && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs space-y-1">
          <div className="font-semibold text-emerald-900">
            {t(lang, `رمز دعوة مؤقت للحساب: ${issuedInvite.label}`, `Single-use Expiring Invite Token for: ${issuedInvite.label}`)}
          </div>
          <div dir="ltr" className="font-mono font-bold text-slate-900 break-all select-all">
            {issuedInvite.token}
          </div>
          <div className="text-emerald-700">
            {t(lang, 'ينتهي في:', 'Expires:')} <span dir="ltr">{formatInTimezone(issuedInvite.expiresAt, timezone, lang)}</span>
          </div>
        </div>
      )}

      {/* User Directory & Invites */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
          <Users className="w-4 h-4 text-[#04739B]" />
          <span>{t(lang, 'دليل الحسابات والأدوار', 'Accounts & Role Assignments')}</span>
        </h2>

        {canManageAnyUsers && (
          <form onSubmit={handleCreateUser} className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-3 text-xs">
            <div className="font-semibold text-slate-700 flex items-center gap-1.5">
              <UserPlus className="w-3.5 h-3.5 text-[#04739B]" />
              <span>{t(lang, 'إضافة شخص جديد وتوليد دعوة مؤقتة', 'Invite New User')}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
              {isGm && (
                <select
                  value={newOrg}
                  onChange={(e) => {
                    const org = e.target.value as 'telegraph' | 'mawthoq';
                    setNewOrg(org);
                    setNewRoles(org === 'mawthoq' ? ['mawthoq_coordinator'] : ['video_editor']);
                  }}
                  className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
                >
                  <option value="mawthoq">{t(lang, 'موثق الإماراتية', 'MUWTHAQ UAE')}</option>
                  <option value="telegraph">{t(lang, 'تليجراف مصر', 'Telegraph Egypt')}</option>
                </select>
              )}
              <input
                type="text"
                required
                value={newNameAr}
                onChange={(e) => setNewNameAr(e.target.value)}
                placeholder={t(lang, 'الاسم بالعربية', 'Full Name (AR)')}
                className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                required
                value={newNameEn}
                onChange={(e) => setNewNameEn(e.target.value)}
                placeholder={t(lang, 'الاسم بالإنجليزية', 'Full Name (EN)')}
                className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                value={newJobAr}
                onChange={(e) => setNewJobAr(e.target.value)}
                placeholder={t(lang, 'المسمى الوظيفي', 'Job Title')}
                className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              />
              <input
                type="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                dir="ltr"
                placeholder="email@domain.com"
                className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex flex-wrap gap-3">
              {availableRoleChoices.map((role) => (
                <label key={role} className="inline-flex items-center gap-1.5 text-slate-700">
                  <input
                    type="checkbox"
                    checked={newRoles.includes(role)}
                    onChange={() =>
                      setNewRoles((prev) =>
                        prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role],
                      )
                    }
                  />
                  <span>{ROLE_LABELS[role]?.[lang] ?? role}</span>
                </label>
              ))}
            </div>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-1.5 font-semibold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg whitespace-nowrap shrink-0"
            >
              {t(lang, 'إنشاء وتوليد دعوة', 'Create & Generate Invite')}
            </button>
          </form>
        )}

        <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
          {workspace.users.map((u) => {
            const canEditThisUser =
              isGm || (isMawthoqAdmin && u.organization === 'mawthoq');
            const editableRoles = u.organization === 'mawthoq' ? MAWTHOQ_ROLES : TELEGRAPH_ROLES;
            return (
              <div key={u.id} className="p-3.5 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-bold text-slate-900">
                      {lang === 'ar' ? u.fullNameAr : u.fullNameEn}
                    </span>
                    <span className="text-slate-500 mx-2">
                      · {u.organization === 'telegraph' ? t(lang, 'تليجراف مصر', 'Telegraph') : t(lang, 'موثق الإماراتية', 'MUWTHAQ')}
                    </span>
                    <span className="text-slate-500">· {u.accountStatus}</span>
                    {u.email && (
                      <span dir="ltr" className="text-slate-400 ms-2 font-mono">
                        ({u.email})
                      </span>
                    )}
                  </div>
                  {canEditThisUser && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleIssueInvite(u.id, u.fullNameAr)}
                        className="inline-flex items-center gap-1 text-[#04739B] hover:underline whitespace-nowrap shrink-0"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>{t(lang, 'توليد دعوة جديدة', 'Issue Invite')}</span>
                      </button>
                      {isGm && u.id !== workspace.me.id && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleRevokeSessions(u.id)}
                          className="text-red-600 hover:underline whitespace-nowrap shrink-0"
                        >
                          {t(lang, 'إبطال جلساته', 'Revoke Sessions')}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap gap-2 text-[11px] text-slate-600">
                  {canEditThisUser ? (
                    editableRoles.map((role) => {
                      const active = u.roles.includes(role);
                      return (
                        <button
                          key={role}
                          type="button"
                          disabled={busy}
                          onClick={() => handleToggleUserRole(u.id, u.roles, role)}
                          className={`px-2 py-0.5 rounded border transition-colors ${
                            active
                              ? 'bg-[#04739B]/10 border-[#04739B]/40 text-[#04739B] font-semibold'
                              : 'bg-white border-slate-200 text-slate-500 hover:border-slate-300'
                          }`}
                        >
                          {ROLE_LABELS[role]?.[lang] ?? role}
                        </button>
                      );
                    })
                  ) : (
                    <span>{u.roles.map((r) => ROLE_LABELS[r]?.[lang] ?? r).join(' · ')}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Walid Global Settings, SMTP, and Backup/Restore */}
      {isGm && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Settings className="w-4 h-4 text-[#04739B]" />
              <span>{t(lang, 'إعدادات المنصة وجذر الملفات (وليد فقط)', 'Platform Settings & Media Root (Walid Only)')}</span>
            </h2>
            <form onSubmit={handleSaveGlobalSettings} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-600 mb-1">
                  {t(lang, 'جذر المجلد الداخلي المصرح (اختياري لخدمة إنشاء المجلدات)', 'Approved Local Media Root (optional)')}
                </label>
                <input
                  type="text"
                  value={approvedMediaRoot}
                  onChange={(e) => setApprovedMediaRoot(e.target.value)}
                  dir="ltr"
                  placeholder="D:\\TelegraphMuwthaqMedia"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">
                  {t(lang, 'المنطقة الزمنية الافتراضية للتقارير', 'Default Report Timezone')}
                </label>
                <select
                  value={defaultTz}
                  onChange={(e) => setDefaultTz(e.target.value as SupportedTimezone)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                >
                  <option value="Africa/Cairo">Africa/Cairo (القاهرة)</option>
                  <option value="Asia/Dubai">Asia/Dubai (دبي / الإمارات)</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-slate-800">
                <input
                  type="checkbox"
                  checked={financeEnabled}
                  onChange={(e) => setFinanceEnabled(e.target.checked)}
                />
                <span>{t(lang, 'تفعيل قسم المالية الخاصة', 'Enable Private Finance Module')}</span>
              </label>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-1.5 font-semibold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg whitespace-nowrap shrink-0"
              >
                {t(lang, 'حفظ الإعدادات', 'Save Settings')}
              </button>
            </form>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Mail className="w-4 h-4 text-[#ED8338]" />
              <span>{t(lang, 'إعدادات SMTP والصندوق الصادر (وليد فقط)', 'SMTP Mail Accounts & Outbox (Walid Only)')}</span>
            </h2>
            <p className="text-[11px] text-slate-500">
              {t(
                lang,
                'الإرسال معطل تلقائيًا حتى ضبط خادم SMTP حقيقي ومتغير SMTP_PASS؛ لا يُسجل النظام نجاحًا وهميًا عند غياب الربط.',
                'Outbound mail stays disabled until real SMTP + SMTP_PASS are configured; unconfigured sends fail honestly.',
              )}
            </p>
            <form onSubmit={handleSaveSmtp} className="space-y-2 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={smtpLabel}
                  onChange={(e) => setSmtpLabel(e.target.value)}
                  placeholder="Account Label"
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg"
                />
                <input
                  type="email"
                  value={smtpFrom}
                  onChange={(e) => setSmtpFrom(e.target.value)}
                  dir="ltr"
                  placeholder="from@telegraph.example"
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  value={smtpHost}
                  onChange={(e) => setSmtpHost(e.target.value)}
                  dir="ltr"
                  placeholder="smtp.host.example"
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg"
                />
                <div className="flex gap-2">
                  <input
                    type="number"
                    value={smtpPort}
                    onChange={(e) => setSmtpPort(e.target.value)}
                    dir="ltr"
                    className="w-24 px-2.5 py-1.5 border border-slate-300 rounded-lg tabular-nums"
                  />
                  <input
                    type="text"
                    value={smtpUser}
                    onChange={(e) => setSmtpUser(e.target.value)}
                    dir="ltr"
                    placeholder="SMTP User"
                    className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={smtpEnabled}
                  onChange={(e) => setSmtpEnabled(e.target.checked)}
                />
                <span>{t(lang, 'تفعيل الحساب للإرسال', 'Enable Account')}</span>
              </label>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-1.5 font-semibold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg whitespace-nowrap shrink-0"
              >
                {t(lang, 'حفظ حساب البريد', 'Save SMTP Account')}
              </button>
            </form>

            {workspace.emailOutbox.length > 0 && (
              <div className="pt-2 border-t border-slate-100 space-y-1 max-h-32 overflow-y-auto text-[11px]">
                {workspace.emailOutbox.slice(0, 8).map((o) => (
                  <div key={o.id} className="flex items-center justify-between gap-2 bg-slate-50 px-2 py-1 rounded">
                    <span className="truncate">{o.subject}</span>
                    <span className={o.status === 'sent' ? 'text-emerald-700 font-semibold' : 'text-red-600 font-semibold'}>
                      {o.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Backup & Restore */}
          <section className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <DatabaseBackup className="w-4 h-4 text-[#04739B]" />
              <span>{t(lang, 'النسخ الاحتياطي والاستعادة مع التحقق من البصمة', 'Checksummed Backup & Restore')}</span>
            </h2>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <button
                type="button"
                disabled={busy}
                onClick={handleCreateBackup}
                className="px-4 py-1.5 font-semibold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg whitespace-nowrap shrink-0"
              >
                {t(lang, 'إنشاء نسخة احتياطية الآن', 'Create Backup Now')}
              </button>
              <input
                type="text"
                value={restoreDir}
                onChange={(e) => setRestoreDir(e.target.value)}
                dir="ltr"
                placeholder="/path/to/backup-folder"
                className="flex-1 min-w-[240px] px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
              />
              <button
                type="button"
                disabled={busy || !restoreDir.trim()}
                onClick={handleRestoreBackup}
                className="px-4 py-1.5 font-medium text-[#ED8338] border border-[#ED8338]/50 hover:bg-[#ED8338]/5 rounded-lg whitespace-nowrap shrink-0"
              >
                {t(lang, 'استعادة من المسار', 'Restore from Path')}
              </button>
            </div>
            {backupResult && (
              <div dir="ltr" className="text-[11px] font-mono text-slate-600 bg-slate-50 p-2.5 rounded border border-slate-200">
                ID: {backupResult.backupId} · Path: {backupResult.backupDir} · SHA-256: {backupResult.checksum.slice(0, 24)}...
              </div>
            )}
          </section>
        </div>
      )}

      {/* Immutable Audit Trail */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
          <History className="w-4 h-4 text-slate-600" />
          <span>{t(lang, 'سجل التدقيق الزمني غير القابل للتعديل', 'Immutable Audit Trail')}</span>
        </h2>
        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg text-xs">
          {workspace.auditTrail.length === 0 ? (
            <p className="p-4 text-slate-500 text-center">{t(lang, 'لا توجد أحداث تدقيق بعد.', 'No audit entries yet.')}</p>
          ) : (
            workspace.auditTrail.slice(0, 50).map((log) => (
              <div key={log.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-slate-900">{log.actorName}</span>
                  <span className="text-[#04739B] mx-2 font-mono">{log.action}</span>
                  <span className="text-slate-500">
                    ({log.entityType}:{log.entityId})
                  </span>
                  {log.reason && <span className="text-slate-600 ms-2">— {log.reason}</span>}
                </div>
                <span dir="ltr" className="text-[11px] text-slate-400 font-mono">
                  {formatInTimezone(log.createdAt, timezone, lang)}
                </span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}

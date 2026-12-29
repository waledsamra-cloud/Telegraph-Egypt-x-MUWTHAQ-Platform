import React, { useState } from 'react';
import { ShieldCheck, KeyRound, UserPlus, Globe } from 'lucide-react';
import type { SupportedLanguage } from '../domain/types.ts';
import { apiFetch, setAuthToken } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';

interface AuthScreenProps {
  bootstrapped: boolean;
  lang: SupportedLanguage;
  onToggleLang: () => void;
  onAuthenticated: () => void;
}

export function AuthScreen({ bootstrapped, lang, onToggleLang, onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'bootstrap' | 'login' | 'invite'>(bootstrapped ? 'login' : 'bootstrap');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullNameAr, setFullNameAr] = useState('وليد محمد محمد سمره');
  const [fullNameEn, setFullNameEn] = useState('Walid Mohamed Mohamed Samra');
  const [enableMfa, setEnableMfa] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [inviteToken, setInviteToken] = useState('');
  const [mfaSetupInfo, setMfaSetupInfo] = useState<{ secret: string; sample: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{
        token: string;
        mfaSetupSecret?: string | null;
        sampleTotpCode?: string | null;
      }>('/api/bootstrap/init-admin', {
        method: 'POST',
        body: { email, password, fullNameAr, fullNameEn, enableMfa },
      });
      setAuthToken(res.token);
      if (res.mfaSetupSecret) {
        setMfaSetupInfo({ secret: res.mfaSetupSecret, sample: res.sampleTotpCode || '' });
      } else {
        onAuthenticated();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل إعداد المدير العام.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ token?: string; mfaRequired?: boolean }>('/api/auth/login', {
        method: 'POST',
        body: { email, password, totpCode: mfaRequired ? totpCode : undefined },
      });
      if (res.mfaRequired) {
        setMfaRequired(true);
        return;
      }
      if (res.token) {
        setAuthToken(res.token);
        onAuthenticated();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل تسجيل الدخول.');
    } finally {
      setLoading(false);
    }
  };

  const handleAcceptInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string }>('/api/auth/accept-invite', {
        method: 'POST',
        body: { token: inviteToken, password, email: email || undefined },
      });
      setAuthToken(res.token);
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل تفعيل الدعوة.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#04739B] text-white font-bold flex items-center justify-center text-sm shrink-0">
            T×M
          </div>
          <span className="text-base font-bold text-slate-900 whitespace-nowrap">
            {t(lang, 'تليجراف مصر × موثق الإماراتية', 'Telegraph Egypt × MUWTHAQ')}
          </span>
        </div>
        <button
          type="button"
          onClick={onToggleLang}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Globe className="w-3.5 h-3.5" />
          <span>{lang === 'ar' ? 'English' : 'العربية'}</span>
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
          <div className="space-y-1.5">
            <h1 className="text-xl font-bold text-slate-900">
              {!bootstrapped && mode === 'bootstrap'
                ? t(lang, 'التهيئة الآمنة للمدير العام الأول', 'Secure First-Admin Bootstrap')
                : mode === 'invite'
                  ? t(lang, 'تفعيل دعوة حساب جديد', 'Activate Account Invitation')
                  : t(lang, 'تسجيل الدخول الآمن للمنصة', 'Secure Workspace Sign In')}
            </h1>
            <p className="text-sm text-slate-600">
              {!bootstrapped && mode === 'bootstrap'
                ? t(
                    lang,
                    'قاعدة التشغيل نظيفة وخالية من الحسابات الوهمية أو كلمات المرور المشتركة. أنشئ حساب المدير العام (وليد سمره) محليًا لبدء ضبط الفريق والعقود.',
                    'Production store starts clean with zero shared passwords. Create the first GM Admin account locally to configure team invitations and settings.',
                  )
                : t(
                    lang,
                    'منصة إدارة الأفكار والإسكربتات والإنتاج والتسليم والتقارير والمالية المعزولة.',
                    'Unified production, script, delivery, official KPI, and isolated finance workspace.',
                  )}
            </p>
          </div>

          {bootstrapped && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors ${
                  mode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t(lang, 'تسجيل الدخول', 'Sign In')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('invite');
                  setError(null);
                }}
                className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors ${
                  mode === 'invite' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t(lang, 'لدي رمز دعوة مؤقت', 'Have Invite Token')}
              </button>
            </div>
          )}

          {error && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              {error}
            </div>
          )}

          {mfaSetupInfo ? (
            <div className="space-y-4">
              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#04739B]">
                  <ShieldCheck className="w-4 h-4" />
                  <span>{t(lang, 'تم تفعيل المصادقة متعددة العوامل (MFA)', 'MFA Configured Successfully')}</span>
                </div>
                <p className="text-xs text-slate-600">
                  {t(
                    lang,
                    'احفظ مفتاح TOTP التالي في تطبيق المصادقة الخاص بك:',
                    'Save this TOTP secret in your authenticator app:',
                  )}
                </p>
                <div dir="ltr" className="font-mono text-sm bg-white border border-slate-200 rounded p-2.5 text-slate-900 select-all">
                  {mfaSetupInfo.secret}
                </div>
              </div>
              <button
                type="button"
                onClick={onAuthenticated}
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg transition-colors"
              >
                {t(lang, 'الدخول إلى لوحة التحكم', 'Enter Workspace')}
              </button>
            </div>
          ) : !bootstrapped && mode === 'bootstrap' ? (
            <form onSubmit={handleBootstrap} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="bs-name-ar" className="block text-xs font-medium text-slate-700 mb-1">
                    {t(lang, 'الاسم بالعربية', 'Full Name (Arabic)')}
                  </label>
                  <input
                    id="bs-name-ar"
                    type="text"
                    required
                    value={fullNameAr}
                    onChange={(e) => setFullNameAr(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#04739B]"
                  />
                </div>
                <div>
                  <label htmlFor="bs-name-en" className="block text-xs font-medium text-slate-700 mb-1">
                    {t(lang, 'الاسم بالإنجليزية', 'Full Name (English)')}
                  </label>
                  <input
                    id="bs-name-en"
                    type="text"
                    dir="ltr"
                    required
                    value={fullNameEn}
                    onChange={(e) => setFullNameEn(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#04739B]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="bs-email" className="block text-xs font-medium text-slate-700 mb-1">
                  {t(lang, 'البريد الإلكتروني للمدير العام', 'GM Admin Email')}
                </label>
                <input
                  id="bs-email"
                  type="email"
                  dir="ltr"
                  required
                  placeholder="walid@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#04739B]"
                />
              </div>

              <div>
                <label htmlFor="bs-pass" className="block text-xs font-medium text-slate-700 mb-1">
                  {t(lang, 'كلمة المرور القوية (8 أحرف فأكثر)', 'Strong Password (8+ characters)')}
                </label>
                <input
                  id="bs-pass"
                  type="password"
                  dir="ltr"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#04739B]"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enableMfa}
                  onChange={(e) => setEnableMfa(e.target.checked)}
                  className="rounded border-slate-300 text-[#04739B] focus:ring-[#04739B]"
                />
                <span>
                  {t(
                    lang,
                    'تفعيل المصادقة متعددة العوامل (MFA) لحساب الإدارة والمالية',
                    'Enable Multi-Factor Authentication (MFA) for GM & Finance',
                  )}
                </span>
              </label>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#04739B] hover:bg-[#035A7A] disabled:opacity-60 rounded-lg transition-colors inline-flex items-center justify-center gap-2"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>
                  {loading
                    ? t(lang, 'جارٍ التهيئة...', 'Initializing...')
                    : t(lang, 'إنشاء حساب المدير العام الأول والبدء', 'Create First GM Admin & Start')}
                </span>
              </button>
            </form>
          ) : mode === 'invite' ? (
            <form onSubmit={handleAcceptInvite} className="space-y-4">
              <div>
                <label htmlFor="inv-token" className="block text-xs font-medium text-slate-700 mb-1">
                  {t(lang, 'رمز الدعوة المؤقت', 'Temporary Invitation Token')}
                </label>
                <input
                  id="inv-token"
                  type="text"
                  dir="ltr"
                  required
                  value={inviteToken}
                  onChange={(e) => setInviteToken(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#04739B]"
                />
              </div>
              <div>
                <label htmlFor="inv-email" className="block text-xs font-medium text-slate-700 mb-1">
                  {t(lang, 'البريد الإلكتروني (إن لم يُضبط مسبقًا)', 'Email Address (if not preset)')}
                </label>
                <input
                  id="inv-email"
                  type="email"
                  dir="ltr"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#04739B]"
                />
              </div>
              <div>
                <label htmlFor="inv-pass" className="block text-xs font-medium text-slate-700 mb-1">
                  {t(lang, 'اختر كلمة مرورك الخاصة (8 أحرف فأكثر)', 'Set Your Personal Password (8+ chars)')}
                </label>
                <input
                  id="inv-pass"
                  type="password"
                  dir="ltr"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#04739B]"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#04739B] hover:bg-[#035A7A] disabled:opacity-60 rounded-lg transition-colors inline-flex items-center justify-center gap-2"
              >
                <UserPlus className="w-4 h-4" />
                <span>{t(lang, 'تفعيل الحساب والدخول', 'Activate Account & Sign In')}</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label htmlFor="login-email" className="block text-xs font-medium text-slate-700 mb-1">
                  {t(lang, 'البريد الإلكتروني', 'Email Address')}
                </label>
                <input
                  id="login-email"
                  type="email"
                  dir="ltr"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#04739B]"
                />
              </div>
              <div>
                <label htmlFor="login-pass" className="block text-xs font-medium text-slate-700 mb-1">
                  {t(lang, 'كلمة المرور', 'Password')}
                </label>
                <input
                  id="login-pass"
                  type="password"
                  dir="ltr"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#04739B]"
                />
              </div>
              {mfaRequired && (
                <div>
                  <label htmlFor="login-totp" className="block text-xs font-medium text-slate-700 mb-1">
                    {t(lang, 'رمز التحقق الثنائي (6 أرقام)', '6-Digit MFA Code')}
                  </label>
                  <input
                    id="login-totp"
                    type="text"
                    dir="ltr"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tracking-widest border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#04739B]"
                  />
                </div>
              )}
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#04739B] hover:bg-[#035A7A] disabled:opacity-60 rounded-lg transition-colors inline-flex items-center justify-center gap-2"
              >
                <KeyRound className="w-4 h-4" />
                <span>{loading ? t(lang, 'جارٍ التحقق...', 'Signing in...') : t(lang, 'دخول', 'Sign In')}</span>
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}

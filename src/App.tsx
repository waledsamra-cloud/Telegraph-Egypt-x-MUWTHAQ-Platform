import { useCallback, useEffect, useMemo, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  ArrowLeftRight,
  BarChart3,
  Briefcase,
  CalendarDays,
  Clapperboard,
  Clock,
  FileText,
  Globe,
  LayoutDashboard,
  Lightbulb,
  LogOut,
  Menu,
  MessageSquare,
  Package,
  Search,
  Settings,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import type { SanitizedWorkspaceSnapshot } from './domain/rbac.ts';
import type { SupportedLanguage, SupportedTimezone } from './domain/types.ts';
import { describeOrderHandover } from './domain/handover.ts';
import { apiFetch, fetchWorkspace, getAuthToken, setAuthToken } from './lib/api.ts';
import { ROLE_LABELS, t, type NavSectionId } from './lib/i18n.ts';
import { testFirestoreConnection } from './lib/firebase.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { OfflineBanner, PwaInstallButton } from './components/PwaControls.tsx';
import { AuthScreen } from './components/AuthScreen.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { HandoverCenterView } from './components/HandoverCenterView.tsx';
import { IdeasView } from './components/IdeasView.tsx';
import { ScriptsView } from './components/ScriptsView.tsx';
import { OrdersPrepView } from './components/OrdersPrepView.tsx';
import { EditingDeliveryView } from './components/EditingDeliveryView.tsx';
import { ReviewsPublishingView } from './components/ReviewsPublishingView.tsx';
import { CalendarLeaveView } from './components/CalendarLeaveView.tsx';
import { ChatNotificationsView } from './components/ChatNotificationsView.tsx';
import { KpiReportsView } from './components/KpiReportsView.tsx';
import { FinanceView } from './components/FinanceView.tsx';
import { AdminSettingsView } from './components/AdminSettingsView.tsx';

function WorkspaceApp() {
  const [lang, setLang] = useState<SupportedLanguage>('ar');
  const [timezone, setTimezone] = useState<SupportedTimezone>('Africa/Cairo');
  const [bootstrapped, setBootstrapped] = useState<boolean | null>(null);
  const [workspace, setWorkspace] = useState<SanitizedWorkspaceSnapshot | null>(null);
  const [activeSection, setActiveSection] = useState<NavSectionId>('dashboard');
  const [globalSearch, setGlobalSearch] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ msg: string; isError?: boolean } | null>(null);

  const showNotice = useCallback((msg: string, isError?: boolean) => {
    setNotice({ msg, isError });
    window.setTimeout(() => {
      setNotice((prev) => (prev?.msg === msg ? null : prev));
    }, 6000);
  }, []);

  // Sync HTML dir & lang attributes for true Arabic RTL / English LTR switching
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  // Verify Firestore SDK connectivity on startup (non-blocking)
  useEffect(() => {
    void testFirestoreConnection();
  }, []);

  const loadWorkspace = useCallback(async () => {
    const token = getAuthToken();
    if (!token) {
      setWorkspace(null);
      return;
    }
    try {
      const snap = await fetchWorkspace();
      setWorkspace(snap);
      if (snap.me.organization === 'mawthoq') {
        setTimezone('Asia/Dubai');
      }
    } catch {
      setAuthToken(null);
      setWorkspace(null);
    }
  }, []);

  const init = useCallback(async () => {
    setLoading(true);
    try {
      const status = await apiFetch<{ bootstrapped: boolean }>('/api/bootstrap/status');
      setBootstrapped(status.bootstrapped);
      if (status.bootstrapped && getAuthToken()) {
        await loadWorkspace();
      }
    } catch {
      setBootstrapped(false);
    } finally {
      setLoading(false);
    }
  }, [loadWorkspace]);

  useEffect(() => {
    void init();
  }, [init]);

  // Real-time Socket.IO subscription scoped by authenticated org/finance rooms
  useEffect(() => {
    const token = getAuthToken();
    if (!workspace || !token) return;
    let socket: Socket | null = null;
    try {
      socket = io({
        auth: { token },
        transports: ['websocket', 'polling'],
      });
      socket.on('workspace:updated', () => {
        void loadWorkspace();
      });
      socket.on('chat:message', () => {
        void loadWorkspace();
      });
    } catch {
      // fallback to manual refresh if socket unavailable
    }
    return () => {
      socket?.disconnect();
    };
  }, [workspace?.me.id, loadWorkspace]);

  // Role-filtered navigation items (Mawthoq sees simplified clean interface; Finance hidden unless authorized)
  const navItems = useMemo(() => {
    if (!workspace) return [];
    const isMawthoq = workspace.me.organization === 'mawthoq';
    const items: Array<{ id: NavSectionId; ar: string; en: string; icon: typeof LayoutDashboard }> = [
      { id: 'dashboard', ar: 'لوحة التحكم', en: 'Dashboard', icon: LayoutDashboard },
      { id: 'handover_center', ar: 'التسليم والاستلام', en: 'Handover & Receipt', icon: ArrowLeftRight },
      { id: 'my_work', ar: 'عملي اليوم', en: 'My Work', icon: Briefcase },
      { id: 'ideas', ar: 'بنك الأفكار', en: 'Idea Bank', icon: Lightbulb },
      { id: 'scripts', ar: 'محرر الإسكربتات', en: 'Scripts', icon: FileText },
      { id: 'orders_prep', ar: isMawthoq ? 'أوامر التنفيذ' : 'التكليفات والتجهيز', en: isMawthoq ? 'Orders' : 'Orders & Prep', icon: Package },
      ...(!isMawthoq
        ? [{ id: 'editing_delivery' as NavSectionId, ar: 'المونتاج والتسليم', en: 'Editing & Delivery', icon: Clapperboard }]
        : []),
      { id: 'reviews_publishing', ar: 'المراجعات والنشر', en: 'Reviews & Publish', icon: ShieldCheck },
      { id: 'kpi_reports', ar: 'مؤشرا KPI والتقارير', en: 'KPI & Reports', icon: BarChart3 },
      ...(workspace.canViewFinance
        ? [{ id: 'finance' as NavSectionId, ar: 'المالية الخاصة', en: 'Private Finance', icon: Wallet }]
        : []),
      { id: 'calendar_leave', ar: 'التقويم والإجازات', en: 'Calendar & Leave', icon: CalendarDays },
      { id: 'chat_notifications', ar: 'المحادثات والإشعارات', en: 'Chat & Alerts', icon: MessageSquare },
      { id: 'admin_settings', ar: 'الحسابات والإعدادات', en: 'Accounts & Settings', icon: Settings },
    ];
    return items;
  }, [workspace]);

  // Keyboard navigation shortcuts (Alt+1..9)
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.altKey && e.key >= '1' && e.key <= '9') {
        const idx = Number(e.key) - 1;
        if (navItems[idx]) {
          e.preventDefault();
          setActiveSection(navItems[idx].id);
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [navItems]);

  // Global search filter projection (non-destructive)
  const filteredWorkspace = useMemo<SanitizedWorkspaceSnapshot | null>(() => {
    if (!workspace) return null;
    const q = globalSearch.trim().toLowerCase();
    if (!q) return workspace;
    return {
      ...workspace,
      ideas: workspace.ideas.filter(
        (i) =>
          i.topicCode.toLowerCase().includes(q) ||
          i.titleAr.toLowerCase().includes(q) ||
          i.titleEn.toLowerCase().includes(q),
      ),
      scripts: workspace.scripts.filter(
        (s) =>
          s.topicCode.toLowerCase().includes(q) ||
          s.titleAr.toLowerCase().includes(q) ||
          s.titleEn.toLowerCase().includes(q),
      ),
      orders: workspace.orders.filter(
        (o) =>
          o.orderCode.toLowerCase().includes(q) ||
          o.topicCode.toLowerCase().includes(q) ||
          o.titleAr.toLowerCase().includes(q) ||
          o.titleEn.toLowerCase().includes(q),
      ),
    };
  }, [workspace, globalSearch]);

  const handleLogout = () => {
    setAuthToken(null);
    setWorkspace(null);
    setActiveSection('dashboard');
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-sm font-medium text-slate-600">
          {t(lang, 'جارٍ تهيئة منصة تليجراف مصر × موثق الإماراتية...', 'Loading Telegraph Egypt × MUWTHAQ Platform...')}
        </div>
      </div>
    );
  }

  if (!workspace || !filteredWorkspace) {
    return (
      <AuthScreen
        bootstrapped={Boolean(bootstrapped)}
        lang={lang}
        onToggleLang={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
        onAuthenticated={async () => {
          setBootstrapped(true);
          await loadWorkspace();
        }}
      />
    );
  }

  const unreadAlerts = workspace.notifications.filter((n) => !n.read).length;
  const myPendingHandovers = workspace.orders.filter(
    (o) => describeOrderHandover(o, workspace.me, workspace.users).isMyTurn,
  ).length;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <OfflineBanner lang={lang} />

      {/* Top Application Bar */}
      <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Toggle Menu"
            className="lg:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>

          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/icons/icon.svg"
              alt="Telegraph × MUWTHAQ"
              className="w-8 h-8 rounded-lg shrink-0"
            />
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 truncate">
                {t(lang, 'تليجراف مصر × موثق الإماراتية', 'Telegraph Egypt × MUWTHAQ')}
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                {lang === 'ar' ? workspace.me.fullNameAr : workspace.me.fullNameEn} ·{' '}
                {ROLE_LABELS[workspace.me.roles[0]]?.[lang] ?? workspace.me.organization}
              </div>
            </div>
          </div>
        </div>

        {/* Global Search */}
        <div className="hidden md:flex items-center flex-1 max-w-sm mx-2 relative">
          <Search className="w-4 h-4 text-slate-400 absolute start-3 pointer-events-none" />
          <input
            type="text"
            value={globalSearch}
            onChange={(e) => setGlobalSearch(e.target.value)}
            placeholder={t(lang, 'بحث برقم الموضوع MW- أو العنوان...', 'Search topic code MW- or title...')}
            className="w-full ps-9 pe-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-[#04739B]"
          />
        </div>

        {/* Controls: PWA Install, Timezone, Language, Logout */}
        <div className="flex items-center gap-2 shrink-0">
          <PwaInstallButton lang={lang} />

          <button
            type="button"
            onClick={() => setTimezone((tz) => (tz === 'Africa/Cairo' ? 'Asia/Dubai' : 'Africa/Cairo'))}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
            title={t(lang, 'تبديل توقيت العرض (UTC محفوظ دائمًا)', 'Toggle display timezone (UTC stored)')}
          >
            <Clock className="w-3.5 h-3.5 text-[#04739B]" />
            <span>{timezone === 'Africa/Cairo' ? t(lang, 'القاهرة', 'Cairo') : t(lang, 'دبي', 'Dubai')}</span>
          </button>

          <button
            type="button"
            onClick={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
          >
            <Globe className="w-3.5 h-3.5 text-[#04739B]" />
            <span>{lang === 'ar' ? 'EN' : 'عربي'}</span>
          </button>

          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 rounded-lg whitespace-nowrap shrink-0"
            title={t(lang, 'تسجيل الخروج', 'Sign Out')}
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t(lang, 'خروج', 'Logout')}</span>
          </button>
        </div>
      </header>

      <div className="flex flex-1 min-h-0">
        {/* Desktop & Mobile Sidebar */}
        <aside
          className={`${
            mobileMenuOpen ? 'fixed inset-y-14 start-0 z-30 block shadow-xl' : 'hidden'
          } lg:static lg:block w-60 bg-white border-e border-slate-200 shrink-0 overflow-y-auto p-3`}
        >
          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveSection(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#04739B] text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-[#868686]'}`} />
                    <span className="truncate">{lang === 'ar' ? item.ar : item.en}</span>
                  </span>
                  {item.id === 'handover_center' && myPendingHandovers > 0 && (
                    <span className={`text-[11px] font-bold tabular-nums ${active ? 'text-white' : 'text-[#ED8338]'}`}>
                      {myPendingHandovers}
                    </span>
                  )}
                  {item.id === 'chat_notifications' && unreadAlerts > 0 && (
                    <span className={`text-[11px] font-bold tabular-nums ${active ? 'text-white' : 'text-[#ED8338]'}`}>
                      {unreadAlerts}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Main Workspace Canvas */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto w-full">
          {notice && (
            <div
              className={`mb-4 px-4 py-3 rounded-lg border text-sm flex items-center justify-between gap-2 ${
                notice.isError
                  ? 'bg-red-50 border-red-200 text-red-700'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              <span>{notice.msg}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-xs underline shrink-0"
              >
                {t(lang, 'إغلاق', 'Dismiss')}
              </button>
            </div>
          )}
          {activeSection === 'dashboard' && (
            <DashboardView
              workspace={filteredWorkspace}
              lang={lang}
              timezone={timezone}
              onNavigate={setActiveSection}
              mode="dashboard"
            />
          )}
          {activeSection === 'handover_center' && (
            <HandoverCenterView
              workspace={filteredWorkspace}
              lang={lang}
              timezone={timezone}
              onRefresh={loadWorkspace}
              onNotice={showNotice}
              onNavigate={setActiveSection}
            />
          )}
          {activeSection === 'my_work' && (
            <DashboardView
              workspace={filteredWorkspace}
              lang={lang}
              timezone={timezone}
              onNavigate={setActiveSection}
              mode="my_work"
            />
          )}
          {activeSection === 'ideas' && (
            <IdeasView workspace={filteredWorkspace} lang={lang} onRefresh={loadWorkspace} onNotice={showNotice} />
          )}
          {activeSection === 'scripts' && (
            <ScriptsView workspace={filteredWorkspace} lang={lang} timezone={timezone} onRefresh={loadWorkspace} onNotice={showNotice} />
          )}
          {activeSection === 'orders_prep' && (
            <OrdersPrepView workspace={filteredWorkspace} lang={lang} timezone={timezone} onRefresh={loadWorkspace} onNotice={showNotice} />
          )}
          {activeSection === 'editing_delivery' && (
            <EditingDeliveryView workspace={filteredWorkspace} lang={lang} timezone={timezone} onRefresh={loadWorkspace} onNotice={showNotice} />
          )}
          {activeSection === 'reviews_publishing' && (
            <ReviewsPublishingView workspace={filteredWorkspace} lang={lang} onRefresh={loadWorkspace} onNotice={showNotice} />
          )}
          {activeSection === 'calendar_leave' && (
            <CalendarLeaveView workspace={filteredWorkspace} lang={lang} timezone={timezone} onRefresh={loadWorkspace} />
          )}
          {activeSection === 'chat_notifications' && (
            <ChatNotificationsView workspace={filteredWorkspace} lang={lang} timezone={timezone} onRefresh={loadWorkspace} />
          )}
          {activeSection === 'kpi_reports' && (
            <KpiReportsView workspace={filteredWorkspace} lang={lang} timezone={timezone} onRefresh={loadWorkspace} />
          )}
          {activeSection === 'finance' && (
            <FinanceView workspace={filteredWorkspace} lang={lang} onRefresh={loadWorkspace} />
          )}
          {activeSection === 'admin_settings' && (
            <AdminSettingsView workspace={filteredWorkspace} lang={lang} timezone={timezone} onRefresh={loadWorkspace} />
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <WorkspaceApp />
    </ErrorBoundary>
  );
}

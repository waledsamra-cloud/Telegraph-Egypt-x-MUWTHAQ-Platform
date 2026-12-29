import { useEffect, useState } from 'react';
import { Download, WifiOff } from 'lucide-react';
import type { SupportedLanguage } from '../domain/types.ts';
import { t } from '../lib/i18n.ts';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function PwaInstallButton({ lang }: { lang: SupportedLanguage }) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  if (!deferredPrompt) return null;

  const handleInstall = async () => {
    await deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    setDeferredPrompt(null);
  };

  return (
    <button
      type="button"
      onClick={handleInstall}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#04739B] border border-[#04739B]/30 hover:bg-[#04739B]/5 rounded-lg transition-colors whitespace-nowrap shrink-0"
    >
      <Download className="w-3.5 h-3.5" />
      <span>{t(lang, 'تثبيت التطبيق', 'Install App')}</span>
    </button>
  );
}

export function OfflineBanner({ lang }: { lang: SupportedLanguage }) {
  const [offline, setOffline] = useState(!navigator.onLine);

  useEffect(() => {
    const goOff = () => setOffline(true);
    const goOn = () => setOffline(false);
    window.addEventListener('offline', goOff);
    window.addEventListener('online', goOn);
    return () => {
      window.removeEventListener('offline', goOff);
      window.removeEventListener('online', goOn);
    };
  }, []);

  if (!offline) return null;

  return (
    <div
      role="status"
      className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs text-amber-900 flex items-center justify-center gap-2"
    >
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>
        {t(
          lang,
          'أنت غير متصل بالإنترنت حاليًا — العرض للقراءة فقط لحين عودة الاتصال.',
          'You are currently offline — view-only until connection resumes.',
        )}
      </span>
    </div>
  );
}

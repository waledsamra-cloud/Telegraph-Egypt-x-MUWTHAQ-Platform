import React, { useMemo, useState } from 'react';
import { Bell, Lock, MessageSquare, Paperclip, Pin, Plus, Search, Send, CheckCheck, ShieldAlert } from 'lucide-react';
import type { SanitizedWorkspaceSnapshot } from '../domain/rbac.ts';
import type { SupportedLanguage, SupportedTimezone } from '../domain/types.ts';
import { formatInTimezone } from '../domain/calendar.ts';
import { apiFetch } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';

interface ChatNotificationsViewProps {
  workspace: SanitizedWorkspaceSnapshot;
  lang: SupportedLanguage;
  timezone: SupportedTimezone;
  onRefresh: () => Promise<void>;
}

export function ChatNotificationsView({ workspace, lang, timezone, onRefresh }: ChatNotificationsViewProps) {
  const isTelegraph = workspace.me.organization === 'telegraph';
  const [selectedChannelId, setSelectedChannelId] = useState<string>(
    workspace.chatChannels[0]?.id ?? '',
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [messageBody, setMessageBody] = useState('');
  const [attachmentLabel, setAttachmentLabel] = useState('');
  const [attachmentUrl, setAttachmentUrl] = useState('');
  const [attachmentInternalOnly, setAttachmentInternalOnly] = useState(false);

  // Create new channel
  const [showNewChannel, setShowNewChannel] = useState(false);
  const [newChNameAr, setNewChNameAr] = useState('');
  const [newChNameEn, setNewChNameEn] = useState('');
  const [newChTopicCode, setNewChTopicCode] = useState('');
  const [newChVisibility, setNewChVisibility] = useState<'shared' | 'telegraph_only' | 'direct'>('shared');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeChannel =
    workspace.chatChannels.find((c) => c.id === selectedChannelId) ?? workspace.chatChannels[0] ?? null;

  const channelMessages = useMemo(() => {
    if (!activeChannel) return [];
    const q = searchQuery.trim().toLowerCase();
    return workspace.chatMessages
      .filter((m) => m.channelId === activeChannel.id)
      .filter((m) => !q || m.body.toLowerCase().includes(q) || m.senderDisplayName.toLowerCase().includes(q));
  }, [workspace.chatMessages, activeChannel, searchQuery]);

  const unreadCount = workspace.notifications.filter((n) => !n.read).length;

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChannel || !messageBody.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const attachments = attachmentUrl.trim()
        ? [
            {
              id: `att_${Date.now()}`,
              name: attachmentLabel.trim() || attachmentUrl.trim(),
              url: attachmentUrl.trim(),
              kind: 'link' as const,
              internalOnly: attachmentInternalOnly,
            },
          ]
        : [];
      await apiFetch(`/api/chat/channels/${activeChannel.id}/messages`, {
        method: 'POST',
        body: { body: messageBody.trim(), attachments },
      });
      setMessageBody('');
      setAttachmentLabel('');
      setAttachmentUrl('');
      setAttachmentInternalOnly(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChNameAr.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ channel: { id: string } }>('/api/chat/channels', {
        method: 'POST',
        body: {
          nameAr: newChNameAr.trim(),
          nameEn: newChNameEn.trim() || newChNameAr.trim(),
          topicCode: newChTopicCode.trim() || null,
          visibility: isTelegraph ? newChVisibility : 'shared',
          channelType: newChVisibility === 'telegraph_only' ? 'topic_internal' : 'topic_shared',
        },
      });
      setNewChNameAr('');
      setNewChNameEn('');
      setNewChTopicCode('');
      setShowNewChannel(false);
      setSelectedChannelId(res.channel.id);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error');
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePin = async (msgId: string) => {
    try {
      await apiFetch(`/api/chat/messages/${msgId}/pin`, { method: 'POST' });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error');
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await apiFetch('/api/notifications/read-all', { method: 'POST' });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {t(lang, 'التواصل المباشر والإشعارات', 'Project Chat & Notifications')}
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {t(
              lang,
              'بديل منظم لواتساب بقنوات معزولة ومرتبطة بالمواضيع. تنبيه مهم: الرسائل في الدردشة لا تُعد اعتمادًا رسميًا لأي إسكربت أو فيديو أو فاتورة.',
              'Structured replacement for WhatsApp with isolated channels. Notice: chat messages NEVER count as formal approvals.',
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowNewChannel((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>{t(lang, 'قناة جديدة', 'New Channel')}</span>
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {showNewChannel && (
        <form
          onSubmit={handleCreateChannel}
          className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-4 gap-3"
        >
          <input
            type="text"
            value={newChNameAr}
            onChange={(e) => setNewChNameAr(e.target.value)}
            required
            placeholder={t(lang, 'اسم القناة بالعربية', 'Channel Name (AR)')}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
          />
          <input
            type="text"
            value={newChNameEn}
            onChange={(e) => setNewChNameEn(e.target.value)}
            placeholder={t(lang, 'الاسم بالإنجليزية', 'Channel Name (EN)')}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
          />
          <input
            type="text"
            value={newChTopicCode}
            onChange={(e) => setNewChTopicCode(e.target.value)}
            dir="ltr"
            placeholder="MW-2026-0001"
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
          />
          <div className="flex items-center gap-2">
            {isTelegraph && (
              <select
                value={newChVisibility}
                onChange={(e) => setNewChVisibility(e.target.value as typeof newChVisibility)}
                className="flex-1 px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
              >
                <option value="shared">{t(lang, 'مشتركة مع موثق', 'Shared with MUWTHAQ')}</option>
                <option value="telegraph_only">{t(lang, 'داخلية تليجراف فقط', 'Telegraph Internal Only')}</option>
              </select>
            )}
            <button
              type="submit"
              disabled={busy}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg whitespace-nowrap shrink-0"
            >
              {t(lang, 'إنشاء', 'Create')}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Channels Sidebar */}
        <aside className="lg:col-span-3 bg-white border border-slate-200 rounded-xl p-3 space-y-1.5">
          <div className="px-2 py-1 text-xs font-semibold text-slate-500">
            {t(lang, 'القنوات المتاحة', 'Channels')} ({workspace.chatChannels.length})
          </div>
          {workspace.chatChannels.map((ch) => {
            const active = activeChannel?.id === ch.id;
            const isInternal = ch.visibility === 'telegraph_only';
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => setSelectedChannelId(ch.id)}
                className={`w-full text-start px-3 py-2.5 rounded-lg text-xs transition-colors flex items-center justify-between gap-2 ${
                  active ? 'bg-[#04739B]/10 text-[#04739B] font-semibold' : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate">{lang === 'ar' ? ch.nameAr : ch.nameEn}</div>
                  {ch.topicCode && (
                    <div dir="ltr" className="text-[10px] font-mono text-slate-500">
                      {ch.topicCode}
                    </div>
                  )}
                </div>
                {isInternal && <Lock className="w-3.5 h-3.5 text-[#ED8338] shrink-0" />}
              </button>
            );
          })}
        </aside>

        {/* Active Chat Thread */}
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl flex flex-col min-h-[460px]">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-[#04739B]" />
                <span>{activeChannel ? (lang === 'ar' ? activeChannel.nameAr : activeChannel.nameEn) : '—'}</span>
              </div>
              {activeChannel && (
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {activeChannel.visibility === 'telegraph_only'
                    ? t(lang, 'قناة داخلية معزولة تمامًا عن موثق', 'Internal Telegraph channel — isolated from MUWTHAQ')
                    : t(lang, 'قناة مشتركة — يمنع إرسال أي مرفق داخلي هنا', 'Shared channel — internal attachments blocked')}
                </div>
              )}
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute top-1/2 -translate-y-1/2 start-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t(lang, 'بحث في الرسائل...', 'Search messages...')}
                className="ps-8 pe-3 py-1 text-xs border border-slate-200 rounded-lg w-44"
              />
            </div>
          </div>

          <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[380px]">
            {channelMessages.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-10">
                {t(lang, 'لا توجد رسائل في هذه القناة بعد.', 'No messages in this channel yet.')}
              </p>
            ) : (
              channelMessages.map((m) => (
                <div
                  key={m.id}
                  className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                    m.pinned ? 'bg-amber-50/50 border-amber-200' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{m.senderDisplayName}</span>
                    <div className="flex items-center gap-2 text-[11px] text-slate-500">
                      <span dir="ltr">{formatInTimezone(m.createdAt, timezone, lang)}</span>
                      <button
                        type="button"
                        onClick={() => handleTogglePin(m.id)}
                        title={t(lang, 'تثبيت الرسالة', 'Pin message')}
                        className={`hover:text-[#04739B] ${m.pinned ? 'text-[#ED8338]' : ''}`}
                      >
                        <Pin className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-slate-800 whitespace-pre-wrap leading-relaxed">{m.body}</p>
                  {m.attachments.length > 0 && (
                    <div className="pt-1 flex flex-wrap gap-2">
                      {m.attachments.map((att) => (
                        <a
                          key={att.id}
                          href={att.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-[#04739B] underline"
                        >
                          <Paperclip className="w-3 h-3" />
                          <span>{att.name}</span>
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          <form onSubmit={handleSendMessage} className="p-3 border-t border-slate-200 space-y-2">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={messageBody}
                onChange={(e) => setMessageBody(e.target.value)}
                placeholder={t(lang, 'اكتب رسالة...', 'Write a message...')}
                className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <button
                type="submit"
                disabled={busy || !activeChannel || !messageBody.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#04739B] hover:bg-[#035A7A] rounded-lg whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{t(lang, 'إرسال', 'Send')}</span>
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
              <input
                type="url"
                value={attachmentUrl}
                onChange={(e) => setAttachmentUrl(e.target.value)}
                dir="ltr"
                placeholder={t(lang, 'رابط مرفق (اختياري)', 'Attachment URL (optional)')}
                className="px-2.5 py-1 border border-slate-200 rounded-md"
              />
              <input
                type="text"
                value={attachmentLabel}
                onChange={(e) => setAttachmentLabel(e.target.value)}
                placeholder={t(lang, 'وصف المرفق', 'Attachment label')}
                className="px-2.5 py-1 border border-slate-200 rounded-md"
              />
              {isTelegraph && (
                <label className="flex items-center gap-1.5 text-slate-600 px-1">
                  <input
                    type="checkbox"
                    checked={attachmentInternalOnly}
                    onChange={(e) => setAttachmentInternalOnly(e.target.checked)}
                  />
                  <span>{t(lang, 'مرفق داخلي (يُمنع بالمشتركة)', 'Internal-only attachment')}</span>
                </label>
              )}
            </div>
          </form>
        </section>

        {/* Notifications Panel */}
        <aside className="lg:col-span-3 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <div className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <Bell className="w-4 h-4 text-[#ED8338]" />
              <span>{t(lang, 'الإشعارات', 'Notifications')}</span>
              {unreadCount > 0 && (
                <span className="text-xs font-bold text-[#ED8338] tabular-nums">({unreadCount})</span>
              )}
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="inline-flex items-center gap-1 text-[11px] text-[#04739B] hover:underline whitespace-nowrap shrink-0"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>{t(lang, 'قراءة الكل', 'Mark all')}</span>
              </button>
            )}
          </div>

          <div className="space-y-2 max-h-[420px] overflow-y-auto">
            {workspace.notifications.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                {t(lang, 'لا توجد إشعارات حاليًا.', 'No notifications yet.')}
              </p>
            ) : (
              workspace.notifications.map((n) => (
                <div
                  key={n.id}
                  className={`p-2.5 rounded-lg border text-xs space-y-1 ${
                    n.read ? 'bg-white border-slate-100 text-slate-600' : 'bg-[#04739B]/5 border-[#04739B]/20 text-slate-900'
                  }`}
                >
                  <div className="font-semibold">{lang === 'ar' ? n.titleAr : n.titleEn}</div>
                  <div className="text-[11px] text-slate-600">{lang === 'ar' ? n.bodyAr : n.bodyEn}</div>
                  <div dir="ltr" className="text-[10px] text-slate-400">
                    {formatInTimezone(n.createdAt, timezone, lang)}
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

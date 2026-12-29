import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AuditEntry,
  NotificationItem,
  OrganizationCode,
  PlatformState,
  UserAccount,
} from '../domain/types.ts';

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

/**
 * Creates a clean initial production database state:
 * - Zero fake operational records (no fake ideas, scripts, orders, prices, targets, passwords, or emails).
 * - Zero active accounts with shared passwords.
 * - Pre-registers named roster profiles from the specification strictly in `invited` (inactive) state
 *   so Walid (after local secure first-admin bootstrap) can issue expiring invitations or configure emails.
 * - Default Mawthoq calendar: Tue-Sat workdays (Sun & Mon off, Fri is a workday).
 */
export function createEmptyProductionState(): PlatformState {
  const now = new Date().toISOString();
  const invitedRoster: UserAccount[] = [
    {
      id: 'usr_fouda',
      organization: 'telegraph',
      fullNameAr: 'محمد فودة',
      fullNameEn: 'Mohamed Fouda',
      jobTitleAr: 'مدير المشروع والمسؤول الرسمي عن الإسكربتات',
      jobTitleEn: 'Project Manager & Official Script Owner',
      roles: ['project_manager'],
      managerId: 'usr_walid',
      email: null,
      phone: null,
      avatarUrl: null,
      accountStatus: 'invited',
      timezone: 'Africa/Cairo',
      preferredLanguage: 'ar',
      passwordHash: null,
      passwordSalt: null,
      mfaEnabled: false,
      mfaSecret: null,
      firebaseUid: null,
      sessionVersion: 1,
      workScheduleOverride: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'usr_shalaby',
      organization: 'telegraph',
      fullNameAr: 'عبد الرحمن شلبي',
      fullNameEn: 'Abdelrahman Shalaby',
      jobTitleAr: 'معد الأفكار والكاتب الفعلي داخليًا',
      jobTitleEn: 'Internal Idea Creator & Script Writer',
      roles: ['script_writer'],
      managerId: 'usr_fouda',
      email: null,
      phone: null,
      avatarUrl: null,
      accountStatus: 'invited',
      timezone: 'Africa/Cairo',
      preferredLanguage: 'ar',
      passwordHash: null,
      passwordSalt: null,
      mfaEnabled: false,
      mfaSecret: null,
      firebaseUid: null,
      sessionVersion: 1,
      workScheduleOverride: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'usr_mosallam',
      organization: 'telegraph',
      fullNameAr: 'محمد مسلم',
      fullNameEn: 'Mohamed Mosallam',
      jobTitleAr: 'مسؤول الماتريال والمراجعة الداخلية والتسليم',
      jobTitleEn: 'Materials, Internal Video Review & Delivery Lead',
      roles: ['materials_reviewer'],
      managerId: 'usr_fouda',
      email: null,
      phone: null,
      avatarUrl: null,
      accountStatus: 'invited',
      timezone: 'Africa/Cairo',
      preferredLanguage: 'ar',
      passwordHash: null,
      passwordSalt: null,
      mfaEnabled: false,
      mfaSecret: null,
      firebaseUid: null,
      sessionVersion: 1,
      workScheduleOverride: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'usr_sherif',
      organization: 'telegraph',
      fullNameAr: 'شريف محمد',
      fullNameEn: 'Sherif Mohamed',
      jobTitleAr: 'مونتير فيديو',
      jobTitleEn: 'Video Editor',
      roles: ['video_editor'],
      managerId: 'usr_mosallam',
      email: null,
      phone: null,
      avatarUrl: null,
      accountStatus: 'invited',
      timezone: 'Africa/Cairo',
      preferredLanguage: 'ar',
      passwordHash: null,
      passwordSalt: null,
      mfaEnabled: false,
      mfaSecret: null,
      firebaseUid: null,
      sessionVersion: 1,
      workScheduleOverride: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'usr_ahmed',
      organization: 'telegraph',
      fullNameAr: 'أحمد محمود',
      fullNameEn: 'Ahmed Mahmoud',
      jobTitleAr: 'مونتير فيديو',
      jobTitleEn: 'Video Editor',
      roles: ['video_editor'],
      managerId: 'usr_mosallam',
      email: null,
      phone: null,
      avatarUrl: null,
      accountStatus: 'invited',
      timezone: 'Africa/Cairo',
      preferredLanguage: 'ar',
      passwordHash: null,
      passwordSalt: null,
      mfaEnabled: false,
      mfaSecret: null,
      firebaseUid: null,
      sessionVersion: 1,
      workScheduleOverride: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'usr_abdullah',
      organization: 'mawthoq',
      fullNameAr: 'عبدالله',
      fullNameEn: 'Abdullah',
      jobTitleAr: 'منسق موثق (روابط وتكليفات)',
      jobTitleEn: 'MUWTHAQ Coordinator (Links & Briefs)',
      // STRICT (§2): Do NOT auto-grant approval permission to Abdullah
      roles: ['mawthoq_coordinator'],
      managerId: null,
      email: null,
      phone: null,
      avatarUrl: null,
      accountStatus: 'invited',
      timezone: 'Asia/Dubai',
      preferredLanguage: 'ar',
      passwordHash: null,
      passwordSalt: null,
      mfaEnabled: false,
      mfaSecret: null,
      firebaseUid: null,
      sessionVersion: 1,
      workScheduleOverride: null,
      createdAt: now,
      updatedAt: now,
    },
  ];

  return {
    settings: {
      projectNameAr: 'مشروع تليجراف مصر × موثق الإماراتية',
      projectNameEn: 'Telegraph Egypt × MUWTHAQ UAE Partnership',
      defaultReportTimezone: 'Africa/Cairo',
      secondaryTimezone: 'Asia/Dubai',
      financeModuleEnabled: true,
      approvedMediaRoot: process.env.APPROVED_MEDIA_ROOT || '',
      bootstrapped: false,
      bootstrapAdminId: null,
      nextTopicSeq: 1,
      nextOrderSeq: 1,
    },
    calendar: {
      projectId: 'proj_telegraph_mawthoq',
      workdays: [2, 3, 4, 5, 6], // Tue-Sat; Sun & Mon off; Friday is a workday
      shiftStart: '10:00',
      shiftEnd: '18:00',
      breakMinutes: 60,
      holidays: [],
      exceptions: [],
      missingPublishLinkAlertHours: 48,
      closingReminderDays: [25, 27, 28],
      updatedBy: null,
      updatedAt: now,
    },
    users: invitedRoster,
    invitations: [],
    financialDelegations: [],
    leaves: [],
    exceptionalRequests: [],
    topics: [],
    ideas: [],
    scripts: [],
    orders: [],
    extraProductionRequests: [],
    monthlyTargets: [],
    kpiReports: [],
    financeContracts: [],
    financeInvoices: [],
    financeCollections: [],
    chatChannels: [
      {
        id: 'ch_shared_project',
        channelType: 'shared_project',
        topicId: null,
        topicCode: null,
        nameAr: 'قناة المشروع المشتركة (تليجراف × موثق)',
        nameEn: 'Shared Project Channel (Telegraph × MUWTHAQ)',
        visibility: 'shared',
        participantIds: [],
        createdAt: now,
      },
      {
        id: 'ch_internal_telegraph',
        channelType: 'internal_telegraph',
        topicId: null,
        topicCode: null,
        nameAr: 'غرفة عمليات تليجراف الداخلية (معزولة عن موثق)',
        nameEn: 'Telegraph Internal Operations (Isolated)',
        visibility: 'telegraph_only',
        participantIds: [],
        createdAt: now,
      },
    ],
    chatMessages: [],
    notifications: [],
    emailAccounts: [],
    emailRules: [],
    emailOutbox: [],
    auditTrail: [],
  };
}

export class PlatformStore {
  public readonly dataDir: string;
  public readonly storePath: string;
  private state: PlatformState;
  private idempotencyCache = new Map<string, { status: number; body: unknown; ts: number }>();

  constructor(dataDir: string = process.env.DATA_DIR || path.resolve('data')) {
    this.dataDir = path.resolve(dataDir);
    this.storePath = path.join(this.dataDir, 'platform-store.json');
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.state = this.loadFromDisk();
  }

  private loadFromDisk(): PlatformState {
    if (!fs.existsSync(this.storePath)) {
      const empty = createEmptyProductionState();
      this.persistAtomic(empty);
      return empty;
    }
    const raw = fs.readFileSync(this.storePath, 'utf8');
    return JSON.parse(raw) as PlatformState;
  }

  private persistAtomic(nextState: PlatformState): void {
    const tmp = `${this.storePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(nextState, null, 2), 'utf8');
    fs.renameSync(tmp, this.storePath);
  }

  public getState(): PlatformState {
    return this.state;
  }

  public mutate<T>(fn: (state: PlatformState) => T): T {
    // Deep snapshot before mutation for atomic rollback on exception
    const rollbackSnapshot = JSON.stringify(this.state);
    try {
      const result = fn(this.state);
      this.persistAtomic(this.state);
      return result;
    } catch (err) {
      this.state = JSON.parse(rollbackSnapshot) as PlatformState;
      throw err;
    }
  }

  public getIdempotentResponse(key: string | undefined): { status: number; body: unknown } | null {
    if (!key) return null;
    const hit = this.idempotencyCache.get(key);
    if (!hit) return null;
    if (Date.now() - hit.ts > 5 * 60_000) {
      this.idempotencyCache.delete(key);
      return null;
    }
    return { status: hit.status, body: hit.body };
  }

  public setIdempotentResponse(key: string | undefined, status: number, body: unknown): void {
    if (!key) return;
    this.idempotencyCache.set(key, { status, body, ts: Date.now() });
    if (this.idempotencyCache.size > 500) {
      const firstKey = this.idempotencyCache.keys().next().value;
      if (firstKey) this.idempotencyCache.delete(firstKey);
    }
  }

  public appendAudit(params: {
    actorId: string | null;
    actorName: string;
    actorOrg: OrganizationCode | null;
    entityType: string;
    entityId: string;
    action: string;
    oldState?: unknown;
    newState?: unknown;
    reason?: string | null;
    isFinancial?: boolean;
    visibility?: 'internal_only' | 'shared' | 'finance_only';
  }): AuditEntry {
    const entry: AuditEntry = {
      id: newId('aud'),
      actorId: params.actorId,
      actorName: params.actorName,
      actorOrg: params.actorOrg,
      entityType: params.entityType,
      entityId: params.entityId,
      action: params.action,
      oldState: params.oldState ?? null,
      newState: params.newState ?? null,
      reason: params.reason ?? null,
      isFinancial: Boolean(params.isFinancial),
      visibility: params.visibility ?? (params.isFinancial ? 'finance_only' : 'internal_only'),
      createdAt: new Date().toISOString(),
    };
    this.state.auditTrail.unshift(entry);
    if (this.state.auditTrail.length > 5000) {
      this.state.auditTrail.length = 5000;
    }
    return entry;
  }

  public notifyUsers(params: {
    recipientUserIds: string[];
    eventType: string;
    titleAr: string;
    titleEn: string;
    bodyAr: string;
    bodyEn: string;
    entityType?: string | null;
    entityId?: string | null;
  }): NotificationItem[] {
    const now = new Date().toISOString();
    const uniqueIds = Array.from(new Set(params.recipientUserIds.filter(Boolean)));
    const created: NotificationItem[] = [];
    for (const uid of uniqueIds) {
      const item: NotificationItem = {
        id: newId('ntf'),
        recipientUserId: uid,
        eventType: params.eventType,
        titleAr: params.titleAr,
        titleEn: params.titleEn,
        bodyAr: params.bodyAr,
        bodyEn: params.bodyEn,
        entityType: params.entityType ?? null,
        entityId: params.entityId ?? null,
        read: false,
        createdAt: now,
      };
      this.state.notifications.unshift(item);
      created.push(item);
    }
    if (this.state.notifications.length > 4000) {
      this.state.notifications.length = 4000;
    }
    return created;
  }

  public nextTopicCode(): string {
    const year = new Date().getUTCFullYear();
    const seq = this.state.settings.nextTopicSeq++;
    return `MW-${year}-${String(seq).padStart(4, '0')}`;
  }

  public nextOrderCode(): string {
    const year = new Date().getUTCFullYear();
    const seq = this.state.settings.nextOrderSeq++;
    return `PO-${year}-${String(seq).padStart(4, '0')}`;
  }

  /**
   * Creates a verified local backup bundle containing database state & manifest.
   */
  public createBackup(backupRoot?: string): { backupId: string; backupDir: string; checksum: string; createdAt: string } {
    const base = path.resolve(backupRoot || path.join(this.dataDir, 'backups'));
    fs.mkdirSync(base, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupId = `backup-${stamp}`;
    const backupDir = path.join(base, backupId);
    fs.mkdirSync(backupDir, { recursive: true });

    const serialized = JSON.stringify(this.state, null, 2);
    const checksum = crypto.createHash('sha256').update(serialized).digest('hex');
    fs.writeFileSync(path.join(backupDir, 'platform-store.json'), serialized, 'utf8');
    fs.writeFileSync(
      path.join(backupDir, 'manifest.json'),
      JSON.stringify(
        {
          backupId,
          createdAt: new Date().toISOString(),
          checksum,
          topicsCount: this.state.topics.length,
          scriptsCount: this.state.scripts.length,
          ordersCount: this.state.orders.length,
          reportsCount: this.state.kpiReports.length,
          invoicesCount: this.state.financeInvoices.length,
        },
        null,
        2,
      ),
      'utf8',
    );
    return { backupId, backupDir, checksum, createdAt: new Date().toISOString() };
  }

  /**
   * Verifies checksum and restores state from a backup directory atomically.
   */
  public restoreBackup(backupDir: string): { restoredFrom: string; checksum: string } {
    const resolved = path.resolve(backupDir);
    const storeFile = path.join(resolved, 'platform-store.json');
    const manifestFile = path.join(resolved, 'manifest.json');
    if (!fs.existsSync(storeFile) || !fs.existsSync(manifestFile)) {
      throw new Error('Backup files missing (platform-store.json / manifest.json).');
    }
    const raw = fs.readFileSync(storeFile, 'utf8');
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')) as { checksum: string };
    const actualChecksum = crypto.createHash('sha256').update(raw).digest('hex');
    if (actualChecksum !== manifest.checksum) {
      throw new Error('Backup checksum mismatch — restore aborted to protect data integrity.');
    }
    const parsed = JSON.parse(raw) as PlatformState;
    this.state = parsed;
    this.persistAtomic(this.state);
    return { restoredFrom: resolved, checksum: actualChecksum };
  }
}

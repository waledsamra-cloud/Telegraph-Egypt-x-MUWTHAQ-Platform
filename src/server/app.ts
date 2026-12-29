import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import http from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import {
  canManageMawthoqRoles,
  canManageSettingsAndTargets,
  canManageTelegraphUsers,
  hasFinancePermission,
  isGmAdmin,
  isMawthoq,
  isTelegraph,
  sanitizeStateForUser,
  toPublicUser,
} from '../domain/rbac.ts';
import type { EmailAccountConfig, EmailNotificationRule, EmailOutboxItem, UserAccount, UserRole } from '../domain/types.ts';
import {
  generateOpaqueToken,
  generateTotpCode,
  generateTotpSecret,
  hashPassword,
  resolveSessionSecret,
  sha256Hex,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
  verifyTotpCode,
} from './auth.ts';
import { dispatchOutboxEmail } from './mailer.ts';
import { registerKpiFinanceRoutes } from './routes/kpiFinance.ts';
import { registerWorkflowRoutes } from './routes/workflow.ts';
import { newId, PlatformStore } from './store.ts';

declare global {
  namespace Express {
    interface Request {
      actor?: UserAccount;
    }
  }
}

export interface CreatePlatformAppOptions {
  dataDir?: string;
}

export function createPlatformApp(options: CreatePlatformAppOptions = {}): {
  app: Express;
  server: http.Server;
  io: SocketIOServer;
  store: PlatformStore;
} {
  const store = new PlatformStore(options.dataDir);
  const sessionSecret = resolveSessionSecret(store.dataDir);

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  const server = http.createServer(app);
  const io = new SocketIOServer(server, {
    cors: { origin: true, credentials: true },
  });

  // Socket.IO authenticated org-isolated rooms (§1 & §2)
  io.use((socket, next) => {
    const token = String(socket.handshake.auth?.token || '');
    const payload = verifySessionToken(token, sessionSecret);
    if (!payload) return next(new Error('Unauthorized'));
    const user = store.getState().users.find((u) => u.id === payload.uid && u.accountStatus === 'active' && u.sessionVersion === payload.sv);
    if (!user) return next(new Error('Session revoked'));
    socket.data.user = user;
    return next();
  });

  io.on('connection', (socket) => {
    const user = socket.data.user as UserAccount;
    socket.join(`user:${user.id}`);
    socket.join('org:shared');
    if (isTelegraph(user)) socket.join('org:telegraph');
    if (isMawthoq(user)) socket.join('org:mawthoq');
    if (hasFinancePermission(user, store.getState().financialDelegations, 'view', 'all')) {
      socket.join('finance:authorized');
    }
  });

  function broadcastUpdate(scope: 'shared' | 'telegraph' | 'finance', event: string, payload?: unknown) {
    if (scope === 'shared') io.to('org:shared').emit(event, payload ?? { ts: Date.now() });
    else if (scope === 'telegraph') io.to('org:telegraph').emit(event, payload ?? { ts: Date.now() });
    else if (scope === 'finance') io.to('finance:authorized').emit(event, payload ?? { ts: Date.now() });
  }

  function extractActor(req: Request): UserAccount | null {
    const authHeader = String(req.headers.authorization || '');
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) return null;
    const payload = verifySessionToken(token, sessionSecret);
    if (!payload) return null;
    const user = store.getState().users.find((u) => u.id === payload.uid);
    if (!user || user.accountStatus !== 'active' || user.sessionVersion !== payload.sv) return null;
    return user;
  }

  function requireAuth(req: Request, res: Response, next: NextFunction) {
    const actor = extractActor(req);
    if (!actor) return res.status(401).json({ error: 'جلسة غير صالحة أو منتهية — يرجى تسجيل الدخول.' });
    req.actor = actor;
    return next();
  }

  // Idempotency guard for POST mutations
  function idempotencyMiddleware(req: Request, res: Response, next: NextFunction) {
    if (req.method !== 'POST') return next();
    const key = req.headers['x-idempotency-key'] ? String(req.headers['x-idempotency-key']) : undefined;
    const hit = store.getIdempotentResponse(key);
    if (hit) return res.status(hit.status).json(hit.body);
    if (key) {
      const origJson = res.json.bind(res);
      res.json = (body: unknown) => {
        store.setIdempotentResponse(key, res.statusCode, body);
        return origJson(body);
      };
    }
    return next();
  }

  const api = express.Router();
  api.use(idempotencyMiddleware);

  // ==================== PUBLIC HEALTH & BOOTSTRAP (§2) ====================
  api.get('/health', (_req, res) => {
    const st = store.getState();
    res.json({ ok: true, bootstrapped: st.settings.bootstrapped, utcNow: new Date().toISOString() });
  });

  api.get('/bootstrap/status', (_req, res) => {
    const st = store.getState();
    res.json({
      bootstrapped: st.settings.bootstrapped,
      projectNameAr: st.settings.projectNameAr,
      projectNameEn: st.settings.projectNameEn,
    });
  });

  // Secure local First-Admin Bootstrap (creates Walid Mohamed Mohamed Samra GM account ONCE)
  api.post('/bootstrap/init-admin', (req, res) => {
    const st = store.getState();
    if (st.settings.bootstrapped) {
      return res.status(409).json({ error: 'تم إعداد حساب المدير العام الأول مسبقًا.' });
    }
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const fullNameAr = String(req.body?.fullNameAr ?? 'وليد محمد محمد سمره').trim();
    const fullNameEn = String(req.body?.fullNameEn ?? 'Walid Mohamed Mohamed Samra').trim();
    const enableMfa = Boolean(req.body?.enableMfa ?? false);

    if (!email || !email.includes('@')) return res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح.' });
    if (password.length < 8) return res.status(400).json({ error: 'كلمة المرور يجب أن لا تقل عن 8 أحرف.' });

    const { hash, salt } = hashPassword(password);
    const mfaSecret = enableMfa ? generateTotpSecret() : null;
    const now = new Date().toISOString();

    const admin = store.mutate((state) => {
      const gm: UserAccount = {
        id: 'usr_walid',
        organization: 'telegraph',
        fullNameAr,
        fullNameEn,
        jobTitleAr: 'مدير عام تليجراف مصر',
        jobTitleEn: 'General Manager — Telegraph Egypt',
        roles: ['gm_admin'],
        managerId: null,
        email,
        phone: req.body?.phone ? String(req.body.phone).trim() : null,
        avatarUrl: null,
        accountStatus: 'active',
        timezone: 'Africa/Cairo',
        preferredLanguage: 'ar',
        passwordHash: hash,
        passwordSalt: salt,
        mfaEnabled: enableMfa,
        mfaSecret,
        firebaseUid: req.body?.firebaseUid ? String(req.body.firebaseUid) : null,
        sessionVersion: 1,
        workScheduleOverride: null,
        createdAt: now,
        updatedAt: now,
      };
      state.users.unshift(gm);
      state.settings.bootstrapped = true;
      state.settings.bootstrapAdminId = gm.id;
      store.appendAudit({
        actorId: gm.id,
        actorName: gm.fullNameAr,
        actorOrg: 'telegraph',
        entityType: 'system',
        entityId: gm.id,
        action: 'first_admin_bootstrapped',
        newState: { email, mfaEnabled: enableMfa },
        visibility: 'internal_only',
      });
      return gm;
    });

    const token = signSessionToken(
      { uid: admin.id, sv: admin.sessionVersion, exp: Date.now() + 12 * 60 * 60 * 1000 },
      sessionSecret,
    );
    return res.status(201).json({
      token,
      user: toPublicUser(admin, admin),
      mfaSetupSecret: mfaSecret,
      sampleTotpCode: mfaSecret ? generateTotpCode(mfaSecret) : null,
    });
  });

  // Login with Email + Password (+ optional MFA verification)
  api.post('/auth/login', (req, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const totpCode = req.body?.totpCode ? String(req.body.totpCode) : '';

    const user = store.getState().users.find((u) => u.email?.toLowerCase() === email);
    if (!user || user.accountStatus !== 'active' || !verifyPassword(password, user.passwordHash, user.passwordSalt)) {
      return res.status(401).json({ error: 'بيانات الدخول غير صحيحة أو الحساب غير مفعّل.' });
    }
    if (user.mfaEnabled && user.mfaSecret) {
      if (!totpCode) {
        return res.status(200).json({ mfaRequired: true, message: 'يرجى إدخال رمز التحقق الثنائي (MFA).' });
      }
      if (!verifyTotpCode(user.mfaSecret, totpCode)) {
        return res.status(401).json({ error: 'رمز التحقق الثنائي غير صحيح.' });
      }
    }

    const token = signSessionToken(
      { uid: user.id, sv: user.sessionVersion, exp: Date.now() + 12 * 60 * 60 * 1000 },
      sessionSecret,
    );
    return res.json({ token, user: toPublicUser(user, user) });
  });

  // Accept temporary expiring invitation token & set personal password
  api.post('/auth/accept-invite', (req, res) => {
    const inviteToken = String(req.body?.token ?? '').trim();
    const password = String(req.body?.password ?? '');
    if (!inviteToken || password.length < 8) {
      return res.status(400).json({ error: 'رمز الدعوة أو كلمة المرور (8 أحرف على الأقل) غير صالحة.' });
    }
    const tokenHash = sha256Hex(inviteToken);

    const user = store.mutate((state) => {
      const inv = state.invitations.find((i) => i.tokenHash === tokenHash);
      if (!inv) throw new Error('الدعوة غير صالحة.');
      if (inv.consumedAt) throw new Error('تم استخدام هذه الدعوة مسبقًا.');
      if (Date.parse(inv.expiresAt) < Date.now()) throw new Error('انتهت صلاحية الدعوة المؤقتة.');
      const target = state.users.find((u) => u.id === inv.userId);
      if (!target) throw new Error('المستخدم غير موجود.');

      const { hash, salt } = hashPassword(password);
      target.passwordHash = hash;
      target.passwordSalt = salt;
      target.accountStatus = 'active';
      if (req.body?.email && !target.email) target.email = String(req.body.email).trim().toLowerCase();
      target.updatedAt = new Date().toISOString();
      inv.consumedAt = target.updatedAt;

      store.appendAudit({
        actorId: target.id,
        actorName: target.fullNameAr,
        actorOrg: target.organization,
        entityType: 'user',
        entityId: target.id,
        action: 'invitation_accepted',
        visibility: 'internal_only',
      });
      return target;
    });

    const token = signSessionToken(
      { uid: user.id, sv: user.sessionVersion, exp: Date.now() + 12 * 60 * 60 * 1000 },
      sessionSecret,
    );
    return res.json({ token, user: toPublicUser(user, user) });
  });

  // ==================== AUTHENTICATED ROUTES ====================
  api.use(requireAuth);

  // Returns strictly RBAC-projected & client-isolated workspace snapshot!
  api.get('/workspace', (req, res) => {
    const actor = req.actor!;
    const snapshot = sanitizeStateForUser(store.getState(), actor);
    return res.json(snapshot);
  });

  // Revoke all active sessions for current user or target user (GM)
  api.post('/auth/revoke-sessions', (req, res) => {
    const actor = req.actor!;
    const targetId = req.body?.userId && isGmAdmin(actor) ? String(req.body.userId) : actor.id;
    store.mutate((state) => {
      const target = state.users.find((u) => u.id === targetId);
      if (!target) throw new Error('المستخدم غير موجود.');
      target.sessionVersion += 1;
      target.updatedAt = new Date().toISOString();
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'user',
        entityId: target.id,
        action: 'sessions_revoked',
        visibility: 'internal_only',
      });
    });
    return res.json({ ok: true });
  });

  // Enable MFA (especially Management & Finance)
  api.post('/auth/mfa/enable', (req, res) => {
    const actor = req.actor!;
    const secret = generateTotpSecret();
    store.mutate((state) => {
      const u = state.users.find((x) => x.id === actor.id)!;
      u.mfaSecret = secret;
      u.mfaEnabled = true;
      u.updatedAt = new Date().toISOString();
    });
    return res.json({ mfaSecret: secret, sampleCode: generateTotpCode(secret) });
  });

  // ==================== USER & ROLE MANAGEMENT (§2) ====================
  // Create user + generate expiring single-use invite (Walid for Telegraph/Mawthoq; Mawthoq admin ONLY for Mawthoq!)
  api.post('/users', (req, res) => {
    const actor = req.actor!;
    const org = req.body?.organization === 'mawthoq' ? 'mawthoq' : 'telegraph';
    if (org === 'telegraph' && !canManageTelegraphUsers(actor)) {
      return res.status(403).json({ error: 'لا يُسمح لموثق أو غير المدير العام بإدارة حسابات تليجراف.' });
    }
    if (org === 'mawthoq' && !canManageTelegraphUsers(actor) && !canManageMawthoqRoles(actor)) {
      return res.status(403).json({ error: 'ليس لديك صلاحية إضافة مستخدمي موثق.' });
    }

    const fullNameAr = String(req.body?.fullNameAr ?? '').trim();
    const fullNameEn = String(req.body?.fullNameEn ?? '').trim();
    const email = req.body?.email ? String(req.body.email).trim().toLowerCase() : null;
    if (!fullNameAr || !fullNameEn) return res.status(400).json({ error: 'الاسم بالعربية والإنجليزية مطلوب.' });

    const created = store.mutate((state) => {
      if (email && state.users.some((u) => u.email?.toLowerCase() === email)) {
        throw new Error('البريد الإلكتروني مستخدم بالفعل.');
      }
      const now = new Date().toISOString();
      const roles: UserRole[] = Array.isArray(req.body?.roles) ? req.body.roles : [];
      const user: UserAccount = {
        id: newId('usr'),
        organization: org,
        fullNameAr,
        fullNameEn,
        jobTitleAr: String(req.body?.jobTitleAr ?? ''),
        jobTitleEn: String(req.body?.jobTitleEn ?? ''),
        roles,
        managerId: req.body?.managerId ? String(req.body.managerId) : null,
        email,
        phone: req.body?.phone ? String(req.body.phone) : null,
        avatarUrl: null,
        accountStatus: 'invited',
        timezone: org === 'mawthoq' ? 'Asia/Dubai' : 'Africa/Cairo',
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
      };
      state.users.push(user);

      const rawToken = generateOpaqueToken(20);
      const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
      state.invitations.unshift({
        id: newId('inv'),
        userId: user.id,
        tokenHash: sha256Hex(rawToken),
        expiresAt,
        consumedAt: null,
        createdBy: actor.id,
        createdAt: now,
      });

      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'user',
        entityId: user.id,
        action: 'user_invited',
        newState: { organization: org, roles },
        visibility: org === 'mawthoq' ? 'shared' : 'internal_only',
      });

      return { user: toPublicUser(user, actor), inviteToken: rawToken, expiresAt };
    });

    broadcastUpdate('shared', 'workspace:updated');
    return res.status(201).json(created);
  });

  // Issue fresh expiring invite token for an existing invited/reset user
  api.post('/users/:id/invite', (req, res) => {
    const actor = req.actor!;
    const result = store.mutate((state) => {
      const target = state.users.find((u) => u.id === req.params.id);
      if (!target) throw new Error('المستخدم غير موجود.');
      if (target.organization === 'telegraph' && !canManageTelegraphUsers(actor)) {
        throw new Error('FORBIDDEN: إدارة حسابات تليجراف متاحة لوليد فقط.');
      }
      if (target.organization === 'mawthoq' && !canManageTelegraphUsers(actor) && !canManageMawthoqRoles(actor)) {
        throw new Error('FORBIDDEN: إدارة حسابات موثق غير متاحة لهذا الدور.');
      }
      if (req.body?.email) target.email = String(req.body.email).trim().toLowerCase();
      const rawToken = generateOpaqueToken(20);
      const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
      state.invitations.unshift({
        id: newId('inv'),
        userId: target.id,
        tokenHash: sha256Hex(rawToken),
        expiresAt,
        consumedAt: null,
        createdBy: actor.id,
        createdAt: new Date().toISOString(),
      });
      return { userId: target.id, email: target.email, inviteToken: rawToken, expiresAt };
    });
    return res.json(result);
  });

  // Update user roles / status (Mawthoq admin can ONLY manage Mawthoq roles; NEVER Telegraph accounts!)
  api.patch('/users/:id', (req, res) => {
    const actor = req.actor!;
    const updated = store.mutate((state) => {
      const target = state.users.find((u) => u.id === req.params.id);
      if (!target) throw new Error('المستخدم غير موجود.');

      if (target.organization === 'telegraph' && !canManageTelegraphUsers(actor)) {
        throw new Error('FORBIDDEN: لا تملك موثق إدارة حسابات تليجراف.');
      }
      if (target.organization === 'mawthoq' && !canManageTelegraphUsers(actor) && !canManageMawthoqRoles(actor)) {
        throw new Error('FORBIDDEN: لا تملك صلاحية تعديل أدوار موثق.');
      }

      if (Array.isArray(req.body?.roles)) {
        // Prevent Mawthoq from assigning Telegraph roles
        const incomingRoles = req.body.roles as UserRole[];
        if (target.organization === 'mawthoq' && incomingRoles.some((r) => !r.startsWith('mawthoq_'))) {
          throw new Error('لا يمكن منح أدوار تليجراف لحساب موثق.');
        }
        target.roles = incomingRoles;
      }
      if (req.body?.email !== undefined && isGmAdmin(actor)) {
        target.email = req.body.email ? String(req.body.email).trim().toLowerCase() : null;
      }
      if (req.body?.accountStatus && ['invited', 'active', 'suspended', 'revoked'].includes(req.body.accountStatus)) {
        target.accountStatus = req.body.accountStatus;
        if (req.body.accountStatus !== 'active') target.sessionVersion += 1;
      }
      if (req.body?.workScheduleOverride !== undefined && isGmAdmin(actor)) {
        target.workScheduleOverride = req.body.workScheduleOverride;
      }
      target.updatedAt = new Date().toISOString();
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'user',
        entityId: target.id,
        action: 'user_updated',
        newState: { roles: target.roles, accountStatus: target.accountStatus },
        visibility: target.organization === 'mawthoq' ? 'shared' : 'internal_only',
      });
      return toPublicUser(target, actor);
    });

    broadcastUpdate('shared', 'workspace:updated');
    return res.json({ user: updated });
  });

  // ==================== SETTINGS & CALENDAR (§1 & §5: Walid ONLY) ====================
  api.patch('/settings', (req, res) => {
    const actor = req.actor!;
    if (!canManageSettingsAndTargets(actor)) {
      return res.status(403).json({ error: 'تعديل الإعدادات متاح لوليد (المدير العام) فقط.' });
    }
    const settings = store.mutate((state) => {
      if (req.body?.financeModuleEnabled !== undefined) state.settings.financeModuleEnabled = Boolean(req.body.financeModuleEnabled);
      if (req.body?.approvedMediaRoot !== undefined) state.settings.approvedMediaRoot = String(req.body.approvedMediaRoot).trim();
      if (req.body?.defaultReportTimezone === 'Africa/Cairo' || req.body?.defaultReportTimezone === 'Asia/Dubai') {
        state.settings.defaultReportTimezone = req.body.defaultReportTimezone;
      }
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'settings',
        entityId: 'global',
        action: 'settings_updated',
        newState: state.settings,
        visibility: 'internal_only',
      });
      return state.settings;
    });
    broadcastUpdate('shared', 'workspace:updated');
    return res.json({ settings });
  });

  api.patch('/calendar', (req, res) => {
    const actor = req.actor!;
    if (!canManageSettingsAndTargets(actor)) {
      return res.status(403).json({ error: 'ضبط التقويم وأيام العمل والإجازات متاح لوليد فقط.' });
    }
    const calendar = store.mutate((state) => {
      if (Array.isArray(req.body?.workdays)) state.calendar.workdays = req.body.workdays.map(Number);
      if (req.body?.shiftStart) state.calendar.shiftStart = String(req.body.shiftStart);
      if (req.body?.shiftEnd) state.calendar.shiftEnd = String(req.body.shiftEnd);
      if (req.body?.breakMinutes !== undefined) state.calendar.breakMinutes = Number(req.body.breakMinutes);
      if (Array.isArray(req.body?.holidays)) state.calendar.holidays = req.body.holidays;
      if (Array.isArray(req.body?.exceptions)) state.calendar.exceptions = req.body.exceptions;
      if (req.body?.missingPublishLinkAlertHours !== undefined) {
        state.calendar.missingPublishLinkAlertHours = Number(req.body.missingPublishLinkAlertHours);
      }
      if (Array.isArray(req.body?.closingReminderDays)) {
        state.calendar.closingReminderDays = req.body.closingReminderDays.map(Number);
      }
      state.calendar.updatedBy = actor.id;
      state.calendar.updatedAt = new Date().toISOString();
      return state.calendar;
    });
    broadcastUpdate('shared', 'workspace:updated');
    return res.json({ calendar });
  });

  // ==================== CHAT & NOTIFICATIONS (§8) ====================
  api.post('/chat/channels', (req, res) => {
    const actor = req.actor!;
    const visibility = String(req.body?.visibility ?? 'shared') as 'shared' | 'telegraph_only' | 'mawthoq_only' | 'direct';
    if (isMawthoq(actor) && visibility === 'telegraph_only') {
      return res.status(403).json({ error: 'غير مصرح بإنشاء قناة داخلية لتليجراف.' });
    }
    const channel = store.mutate((state) => {
      const ch = {
        id: newId('ch'),
        channelType: (req.body?.channelType || (visibility === 'telegraph_only' ? 'internal_telegraph' : 'topic_shared')) as PlatformStore extends never ? never : 'shared_project' | 'internal_telegraph' | 'topic_shared' | 'topic_internal' | 'direct' | 'announcement',
        topicId: req.body?.topicId ? String(req.body.topicId) : null,
        topicCode: req.body?.topicCode ? String(req.body.topicCode) : null,
        nameAr: String(req.body?.nameAr ?? '').trim() || 'قناة محادثة',
        nameEn: String(req.body?.nameEn ?? '').trim() || 'Chat Channel',
        visibility,
        participantIds: Array.isArray(req.body?.participantIds) ? req.body.participantIds.map(String) : [actor.id],
        createdAt: new Date().toISOString(),
      };
      state.chatChannels.push(ch);
      return ch;
    });
    broadcastUpdate(visibility === 'telegraph_only' ? 'telegraph' : 'shared', 'workspace:updated');
    return res.status(201).json({ channel });
  });

  api.post('/chat/channels/:id/messages', (req, res) => {
    const actor = req.actor!;
    const body = String(req.body?.body ?? '').trim();
    if (!body) return res.status(400).json({ error: 'نص الرسالة مطلوب.' });

    const msg = store.mutate((state) => {
      const ch = state.chatChannels.find((c) => c.id === req.params.id);
      if (!ch) throw new Error('القناة غير موجودة.');
      if (isMawthoq(actor) && ch.visibility === 'telegraph_only') {
        throw new Error('FORBIDDEN: ممنوع الوصول إلى قنوات تليجراف الداخلية.');
      }
      if (isTelegraph(actor) && ch.visibility === 'mawthoq_only') {
        throw new Error('FORBIDDEN: قناة خاصة بموثق.');
      }

      const attachments = Array.isArray(req.body?.attachments) ? req.body.attachments : [];
      // Hard leak guard (§8): Block internalOnly attachments from shared channels!
      if (ch.visibility === 'shared' && attachments.some((a: { internalOnly?: boolean }) => a.internalOnly)) {
        throw new Error('BLOCKED: ممنوع تسريب مرفق داخلي داخل قناة مشتركة مع موثق.');
      }

      const item = {
        id: newId('msg'),
        channelId: ch.id,
        senderId: actor.id,
        senderDisplayName: actor.fullNameAr,
        body,
        attachments,
        mentions: Array.isArray(req.body?.mentions) ? req.body.mentions.map(String) : [],
        replyToId: req.body?.replyToId ? String(req.body.replyToId) : null,
        pinned: false,
        readBy: [actor.id],
        convertedTaskId: null,
        createdAt: new Date().toISOString(),
      };
      state.chatMessages.push(item);
      return { msg: item, visibility: ch.visibility };
    });

    broadcastUpdate(msg.visibility === 'telegraph_only' ? 'telegraph' : 'shared', 'chat:message', msg.msg);
    return res.status(201).json({ message: msg.msg });
  });

  api.post('/chat/messages/:id/pin', (req, res) => {
    const actor = req.actor!;
    const msg = store.mutate((state) => {
      const found = state.chatMessages.find((m) => m.id === req.params.id);
      if (!found) throw new Error('الرسالة غير موجودة.');
      const ch = state.chatChannels.find((c) => c.id === found.channelId);
      if (isMawthoq(actor) && ch?.visibility === 'telegraph_only') throw new Error('FORBIDDEN');
      found.pinned = !found.pinned;
      return found;
    });
    broadcastUpdate('shared', 'workspace:updated');
    return res.json({ message: msg });
  });

  api.post('/notifications/read-all', (req, res) => {
    const actor = req.actor!;
    store.mutate((state) => {
      for (const n of state.notifications) {
        if (n.recipientUserId === actor.id) n.read = true;
      }
    });
    return res.json({ ok: true });
  });

  // ==================== EMAIL ACCOUNTS, RULES & OUTBOX (§8: Walid ONLY) ====================
  api.post('/email/accounts', (req, res) => {
    const actor = req.actor!;
    if (!isGmAdmin(actor)) return res.status(403).json({ error: 'ضبط حسابات البريد متاح لوليد فقط.' });
    const acc = store.mutate((state) => {
      const item: EmailAccountConfig = {
        id: req.body?.id ? String(req.body.id) : newId('emacc'),
        label: String(req.body?.label ?? 'Primary Account').trim(),
        fromAddress: String(req.body?.fromAddress ?? '').trim(),
        smtpHost: String(req.body?.smtpHost ?? '').trim(),
        smtpPort: Number(req.body?.smtpPort ?? 587),
        smtpSecure: Boolean(req.body?.smtpSecure ?? false),
        smtpUser: String(req.body?.smtpUser ?? '').trim(),
        hasSecretConfigured: Boolean(req.body?.hasSecretConfigured || process.env.SMTP_PASS),
        enabled: Boolean(req.body?.enabled ?? false),
        useLocalTestSink: Boolean(req.body?.useLocalTestSink ?? false),
        updatedBy: actor.id,
        updatedAt: new Date().toISOString(),
      };
      const idx = state.emailAccounts.findIndex((a) => a.id === item.id);
      if (idx >= 0) state.emailAccounts[idx] = item;
      else state.emailAccounts.push(item);
      return item;
    });
    return res.status(201).json({ emailAccount: acc });
  });

  api.post('/email/rules', (req, res) => {
    const actor = req.actor!;
    if (!isGmAdmin(actor)) return res.status(403).json({ error: 'ضبط قواعد الإشعارات البريدية متاح لوليد فقط.' });
    const eventType = String(req.body?.eventType ?? '').trim();
    // STRICT (§8): NEVER send invoices via general notification rules!
    if (eventType.toLowerCase().includes('invoice_auto_send')) {
      return res.status(400).json({ error: 'ممنوع إرسال الفواتير عبر قاعدة إشعار عامة — الإرسال المالي يتطلب اعتمادًا صريحًا.' });
    }
    const rule = store.mutate((state) => {
      const item: EmailNotificationRule = {
        id: req.body?.id ? String(req.body.id) : newId('emr'),
        eventType,
        channel: (['in_app', 'email', 'both'].includes(req.body?.channel) ? req.body.channel : 'in_app') as 'in_app' | 'email' | 'both',
        enabled: Boolean(req.body?.enabled ?? true),
        accountId: req.body?.accountId ? String(req.body.accountId) : null,
        toUserIds: Array.isArray(req.body?.toUserIds) ? req.body.toUserIds.map(String) : [],
        ccUserIds: Array.isArray(req.body?.ccUserIds) ? req.body.ccUserIds.map(String) : [],
        bccUserIds: Array.isArray(req.body?.bccUserIds) ? req.body.bccUserIds.map(String) : [],
        updatedBy: actor.id,
        updatedAt: new Date().toISOString(),
      };
      const idx = state.emailRules.findIndex((r) => r.id === item.id);
      if (idx >= 0) state.emailRules[idx] = item;
      else state.emailRules.push(item);
      return item;
    });
    return res.status(201).json({ emailRule: rule });
  });

  api.post('/email/outbox', async (req, res) => {
    const actor = req.actor!;
    if (!isGmAdmin(actor)) return res.status(403).json({ error: 'إرسال البريد من الصندوق الصادر متاح لوليد فقط.' });
    if (Boolean(req.body?.isFinancial)) {
      return res.status(403).json({ error: 'استخدم مسار إرسال الفواتير المعتمد للرسائل المالية.' });
    }
    const state = store.getState();
    const account = state.emailAccounts.find((a) => a.id === req.body?.accountId);
    const outboxItem: EmailOutboxItem = {
      id: newId('eml'),
      accountId: account?.id ?? null,
      linkedEntityType: req.body?.linkedEntityType ? String(req.body.linkedEntityType) : null,
      linkedEntityId: req.body?.linkedEntityId ? String(req.body.linkedEntityId) : null,
      isFinancial: false,
      fromAddress: account?.fromAddress || '',
      toAddresses: Array.isArray(req.body?.toAddresses) ? req.body.toAddresses.map(String) : [],
      ccAddresses: Array.isArray(req.body?.ccAddresses) ? req.body.ccAddresses.map(String) : [],
      bccAddresses: Array.isArray(req.body?.bccAddresses) ? req.body.bccAddresses.map(String) : [],
      subject: String(req.body?.subject ?? '').trim(),
      body: String(req.body?.body ?? '').trim(),
      attachments: [],
      status: req.body?.sendNow ? 'queued' : 'draft',
      attempts: req.body?.sendNow ? 1 : 0,
      lastError: null,
      sentAt: null,
      createdBy: actor.id,
      createdAt: new Date().toISOString(),
    };

    if (req.body?.sendNow) {
      const dispatch = await dispatchOutboxEmail(outboxItem, account);
      if (dispatch.success) {
        outboxItem.status = 'sent';
        outboxItem.sentAt = new Date().toISOString();
      } else {
        outboxItem.status = 'failed';
        outboxItem.lastError = dispatch.error || 'SMTP not configured';
      }
    }

    store.mutate((st) => {
      st.emailOutbox.unshift(outboxItem);
    });
    return res.status(outboxItem.status === 'failed' ? 422 : 201).json({ outboxItem });
  });

  // ==================== BACKUP & RESTORE (§12: Walid ONLY) ====================
  api.post('/admin/backup', (req, res) => {
    const actor = req.actor!;
    if (!isGmAdmin(actor)) return res.status(403).json({ error: 'النسخ الاحتياطي متاح لوليد فقط.' });
    const info = store.createBackup(req.body?.backupRoot ? String(req.body.backupRoot) : undefined);
    store.mutate(() => {
      store.appendAudit({
        actorId: actor.id,
        actorName: actor.fullNameAr,
        actorOrg: actor.organization,
        entityType: 'system_backup',
        entityId: info.backupId,
        action: 'backup_created',
        newState: { checksum: info.checksum },
        visibility: 'internal_only',
      });
    });
    return res.json(info);
  });

  api.post('/admin/restore', (req, res) => {
    const actor = req.actor!;
    if (!isGmAdmin(actor)) return res.status(403).json({ error: 'الاستعادة متاحة لوليد فقط.' });
    const backupDir = String(req.body?.backupDir ?? '').trim();
    if (!backupDir) return res.status(400).json({ error: 'مسار النسخة الاحتياطية مطلوب.' });
    const info = store.restoreBackup(backupDir);
    broadcastUpdate('shared', 'workspace:updated');
    return res.json(info);
  });

  // Register modular domain routes
  const routeCtx = {
    store,
    broadcastUpdate,
    getActor: (req: Request) => req.actor!,
  };
  registerWorkflowRoutes(api, routeCtx);
  registerKpiFinanceRoutes(api, routeCtx);

  // Centralized clean error handler (maps FORBIDDEN / CONFLICT cleanly, never leaks internals)
  api.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'حدث خطأ غير متوقع في الخادم.';
    if (message.startsWith('FORBIDDEN:')) {
      return res.status(403).json({ error: message.replace('FORBIDDEN:', '').trim() });
    }
    if (message.startsWith('CONFLICT:')) {
      return res.status(409).json({ error: message.replace('CONFLICT:', '').trim() });
    }
    if (message.startsWith('BLOCKED:')) {
      return res.status(400).json({ error: message.replace('BLOCKED:', '').trim() });
    }
    return res.status(400).json({ error: message });
  });

  app.use('/api', api);

  return { app, server, io, store };
}

import type {
  ContractKey,
  FinancialDelegation,
  FinancePermission,
  PlatformState,
  PublicUserView,
  UserAccount,
  UserRole,
} from './types.ts';

export function hasRole(user: Pick<UserAccount, 'roles'>, role: UserRole): boolean {
  return user.roles.includes(role);
}

export function isGmAdmin(user: Pick<UserAccount, 'roles' | 'organization'>): boolean {
  return user.organization === 'telegraph' && user.roles.includes('gm_admin');
}

export function isTelegraph(user: Pick<UserAccount, 'organization'>): boolean {
  return user.organization === 'telegraph';
}

export function isMawthoq(user: Pick<UserAccount, 'organization'>): boolean {
  return user.organization === 'mawthoq';
}

/**
 * STRICT FINANCIAL ISOLATION (§2 & §10):
 * - Zero default financial access for anyone except Walid (gm_admin), not even Project Manager / Mohamed Fouda.
 * - Delegations must be active (not revoked, not expired), match contract scope, and never allow re-delegation.
 */
export function hasFinancePermission(
  user: Pick<UserAccount, 'id' | 'organization' | 'roles' | 'accountStatus'>,
  delegations: FinancialDelegation[],
  permission: FinancePermission,
  contractKey: ContractKey | 'all' = 'all',
  nowIso: string = new Date().toISOString(),
): boolean {
  if (user.accountStatus !== 'active') return false;
  if (isMawthoq(user)) return false;
  if (isGmAdmin(user)) return true;

  const nowMs = Date.parse(nowIso);
  return delegations.some((d) => {
    if (d.granteeUserId !== user.id) return false;
    if (d.revokedAt !== null) return false;
    if (d.expiresAt !== null && Date.parse(d.expiresAt) <= nowMs) return false;
    if (!d.permissions.includes(permission)) return false;
    if (contractKey !== 'all' && d.contractScope !== 'all' && d.contractScope !== contractKey) {
      return false;
    }
    return true;
  });
}

export function canManageFinancialDelegations(
  user: Pick<UserAccount, 'organization' | 'roles' | 'accountStatus'>,
): boolean {
  // Strictly Walid (gm_admin) only. No re-delegation permitted.
  return user.accountStatus === 'active' && isGmAdmin(user);
}

export function canManageSettingsAndTargets(
  user: Pick<UserAccount, 'organization' | 'roles' | 'accountStatus'>,
): boolean {
  return user.accountStatus === 'active' && isGmAdmin(user);
}

export function canCloseReports(
  user: Pick<UserAccount, 'organization' | 'roles' | 'accountStatus'>,
): boolean {
  return user.accountStatus === 'active' && isGmAdmin(user);
}

export function canSelectMawthoqIdeas(user: Pick<UserAccount, 'organization' | 'roles' | 'accountStatus'>): boolean {
  return user.accountStatus === 'active' && isMawthoq(user) && (hasRole(user, 'mawthoq_idea_selector') || hasRole(user, 'mawthoq_admin'));
}

export function canIssueProductionOrder(user: Pick<UserAccount, 'organization' | 'roles' | 'accountStatus'>): boolean {
  // Abdullah (mawthoq_coordinator) does NOT automatically get approval/issuance rights unless explicitly granted mawthoq_order_issuer
  return user.accountStatus === 'active' && isMawthoq(user) && (hasRole(user, 'mawthoq_order_issuer') || hasRole(user, 'mawthoq_admin'));
}

export function canApproveMawthoqScript(
  user: Pick<UserAccount, 'id' | 'organization' | 'roles' | 'accountStatus'>,
  assignedApproverId: string | null,
): boolean {
  if (user.accountStatus !== 'active' || !isMawthoq(user)) return false;
  if (assignedApproverId) {
    return assignedApproverId === user.id;
  }
  return hasRole(user, 'mawthoq_script_approver') || hasRole(user, 'mawthoq_admin');
}

export function canReviewMawthoqScript(
  user: Pick<UserAccount, 'id' | 'organization' | 'roles' | 'accountStatus'>,
  assignedReviewerId: string | null,
  assignedApproverId: string | null,
): boolean {
  if (user.accountStatus !== 'active' || !isMawthoq(user)) return false;
  if (assignedReviewerId && assignedReviewerId === user.id) return true;
  if (assignedApproverId && assignedApproverId === user.id) return true;
  return hasRole(user, 'mawthoq_script_reviewer') || hasRole(user, 'mawthoq_script_approver') || hasRole(user, 'mawthoq_admin');
}

export function canApproveMawthoqReport(user: Pick<UserAccount, 'organization' | 'roles' | 'accountStatus'>): boolean {
  return user.accountStatus === 'active' && isMawthoq(user) && (hasRole(user, 'mawthoq_report_approver') || hasRole(user, 'mawthoq_admin'));
}

export function canManageMawthoqRoles(user: Pick<UserAccount, 'organization' | 'roles' | 'accountStatus'>): boolean {
  return user.accountStatus === 'active' && isMawthoq(user) && hasRole(user, 'mawthoq_admin');
}

export function canManageTelegraphUsers(user: Pick<UserAccount, 'organization' | 'roles' | 'accountStatus'>): boolean {
  // Mawthoq can NEVER manage Telegraph accounts
  return user.accountStatus === 'active' && isGmAdmin(user);
}

export function toPublicUser(u: UserAccount, viewer: UserAccount): PublicUserView {
  const hidePrivateDetails = isMawthoq(viewer) && u.organization === 'telegraph';
  return {
    id: u.id,
    organization: u.organization,
    fullNameAr: u.fullNameAr,
    fullNameEn: u.fullNameEn,
    jobTitleAr: u.jobTitleAr,
    jobTitleEn: u.jobTitleEn,
    roles: hidePrivateDetails ? [] : u.roles,
    managerId: hidePrivateDetails ? null : u.managerId,
    email: isGmAdmin(viewer) || viewer.id === u.id ? u.email : null,
    phone: isGmAdmin(viewer) || viewer.id === u.id ? u.phone : null,
    avatarUrl: u.avatarUrl,
    accountStatus: u.accountStatus,
    timezone: u.timezone,
    preferredLanguage: u.preferredLanguage,
    mfaEnabled: u.mfaEnabled,
    workScheduleOverride: isTelegraph(viewer) ? u.workScheduleOverride : null,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

export interface SanitizedWorkspaceSnapshot {
  me: PublicUserView;
  canViewFinance: boolean;
  financePermissions: FinancePermission[];
  settings: {
    projectNameAr: string;
    projectNameEn: string;
    defaultReportTimezone: PlatformState['settings']['defaultReportTimezone'];
    secondaryTimezone: PlatformState['settings']['secondaryTimezone'];
    financeModuleEnabled: boolean;
    approvedMediaRoot: string; // empty string for Mawthoq
    bootstrapped: boolean;
  };
  calendar: PlatformState['calendar'];
  users: PublicUserView[];
  financialDelegations: FinancialDelegation[];
  leaves: PlatformState['leaves'];
  exceptionalRequests: PlatformState['exceptionalRequests'];
  topics: PlatformState['topics'];
  ideas: PlatformState['ideas'];
  scripts: PlatformState['scripts'];
  orders: PlatformState['orders'];
  extraProductionRequests: PlatformState['extraProductionRequests'];
  monthlyTargets: PlatformState['monthlyTargets'];
  kpiReports: PlatformState['kpiReports'];
  financeContracts: PlatformState['financeContracts'];
  financeInvoices: PlatformState['financeInvoices'];
  financeCollections: PlatformState['financeCollections'];
  chatChannels: PlatformState['chatChannels'];
  chatMessages: PlatformState['chatMessages'];
  notifications: PlatformState['notifications'];
  emailAccounts: PlatformState['emailAccounts'];
  emailRules: PlatformState['emailRules'];
  emailOutbox: PlatformState['emailOutbox'];
  auditTrail: PlatformState['auditTrail'];
}

/**
 * Ironclad server-side projection enforcing:
 * 1. Client Isolation (Mawthoq NEVER sees Shalaby as writer, internal comments/versions, internal folders, editor assignments, internal chats, internal attachments, or Finance).
 * 2. Financial Isolation (No one except Walid or explicitly delegated Telegraph users sees Finance data).
 * 3. Email/BCC isolation (Only Walid manages email accounts/rules; BCC never leaked).
 */
export function sanitizeStateForUser(
  state: PlatformState,
  viewer: UserAccount,
  nowIso: string = new Date().toISOString(),
): SanitizedWorkspaceSnapshot {
  const mawthoqViewer = isMawthoq(viewer);
  const gmViewer = isGmAdmin(viewer);

  const allPerms: FinancePermission[] = [
    'view',
    'create',
    'edit',
    'upload',
    'record_collection',
    'export',
    'approve',
    'send',
  ];
  const grantedFinancePerms = state.settings.financeModuleEnabled
    ? allPerms.filter((p) => hasFinancePermission(viewer, state.financialDelegations, p, 'all', nowIso))
    : [];
  const canViewFinance = grantedFinancePerms.includes('view');

  // Filter visible users: Mawthoq does NOT see Abdelrahman Shalaby or Telegraph editors
  const visibleUsers = state.users
    .filter((u) => {
      if (!mawthoqViewer) return true;
      if (u.organization === 'mawthoq') return true;
      // Only expose public Telegraph contact points (Walid, Fouda, Mosallam) to Mawthoq
      return u.roles.includes('gm_admin') || u.roles.includes('project_manager') || u.roles.includes('materials_reviewer');
    })
    .map((u) => toPublicUser(u, viewer));

  // Filter Ideas: Mawthoq only sees ideas sent to Mawthoq (or selected/deferred/rejected) and NEVER sees Shalaby's internal creator ID or Fouda's internal return notes
  const visibleIdeas = state.ideas
    .filter((idea) => {
      if (!mawthoqViewer) return true;
      return ['sent_to_mawthoq', 'selected', 'deferred', 'rejected'].includes(idea.status);
    })
    .map((idea) =>
      mawthoqViewer
        ? {
            ...idea,
            createdByInternal: 'telegraph_official',
            foudaNote: null,
          }
        : idea,
    );

  // Filter Scripts: Mawthoq ONLY sees scripts officially delivered or Mawthoq-external, NEVER sees Shalaby or internal_only versions/comments
  const visibleScripts = state.scripts
    .filter((s) => {
      if (!mawthoqViewer) return true;
      if (s.sourceType === 'mawthoq_external') return true;
      return s.firstDeliveredAt !== null || ['delivered', 'under_review', 'revision_requested', 'approved', 'final_rejected'].includes(s.status);
    })
    .map((s) => {
      if (!mawthoqViewer) return s;
      return {
        ...s,
        actualWriterInternal: null,
        officialOwnerDisplay: s.sourceType === 'telegraph_internal' ? 'Mohamed Fouda' : s.officialOwnerDisplay,
        versions: s.versions
          .filter((v) => v.visibility === 'shared_official')
          .map((v) => ({
            ...v,
            editedBy: v.editedByDisplay === 'Mohamed Fouda' ? 'official_script_owner' : v.editedBy,
          })),
        comments: s.comments.filter((c) => c.visibility === 'shared_official'),
      };
    });

  // Filter Production Orders: Mawthoq NEVER sees internalFolderPath, assignedEditorId, preassignedByFouda, internalReviewComments, internalCopyPath, or internal revision routing
  const visibleOrders = state.orders.map((o) => {
    if (!mawthoqViewer) return o;
    return {
      ...o,
      internalFolderPath: null,
      assignedEditorId: null,
      preassignedByFouda: false,
      editorExpectedStart: null,
      editorExpectedFinish: null,
      editorEtaExceedsDue: false,
      internalReviewComments: [],
      videoVersions: o.videoVersions.map((v) => ({
        ...v,
        internalCopyPath: null,
        uploadedBy: v.uploadedBy ? 'telegraph_production' : null,
      })),
      revisionNotes: o.revisionNotes.map((rn) => ({
        ...rn,
        ownerUserId: 'telegraph_team',
      })),
    };
  });

  // Filter Chat Channels & Messages: Mawthoq NEVER sees telegraph_only channels or internalOnly attachments
  const visibleChannels = state.chatChannels.filter((ch) => {
    if (mawthoqViewer) {
      if (ch.visibility === 'telegraph_only') return false;
      if (ch.visibility === 'direct') return ch.participantIds.includes(viewer.id);
      return true;
    }
    if (ch.visibility === 'mawthoq_only') return false;
    if (ch.visibility === 'direct') return ch.participantIds.includes(viewer.id) || gmViewer;
    return true;
  });
  const visibleChannelIds = new Set(visibleChannels.map((c) => c.id));
  const visibleMessages = state.chatMessages
    .filter((m) => visibleChannelIds.has(m.channelId))
    .map((m) =>
      mawthoqViewer
        ? {
            ...m,
            attachments: m.attachments.filter((a) => !a.internalOnly),
          }
        : m,
    );

  // Filter KPI Reports: Mawthoq only sees closed/sent/pending_approval/revision_needed/final_approved reports
  const visibleReports = state.kpiReports.filter((r) => {
    if (!mawthoqViewer) return true;
    return ['sent', 'pending_approval', 'revision_needed', 'final_approved'].includes(r.status);
  });

  // Filter Finance: strictly Walid or explicitly delegated Telegraph users with matching contract scope
  const visibleContracts = canViewFinance
    ? state.financeContracts.filter((c) =>
        hasFinancePermission(viewer, state.financialDelegations, 'view', c.contractKey, nowIso),
      )
    : [];
  const visibleContractKeys = new Set(visibleContracts.map((c) => c.contractKey));
  const visibleInvoices = canViewFinance
    ? state.financeInvoices.filter((inv) => visibleContractKeys.has(inv.contractKey))
    : [];
  const visibleCollections = canViewFinance
    ? state.financeCollections.filter((col) => visibleContractKeys.has(col.contractKey))
    : [];

  // Filter Audit Trail: Mawthoq sees only shared non-financial audit items; Telegraph non-finance sees non-finance items
  const visibleAudit = state.auditTrail.filter((a) => {
    if (a.isFinancial || a.visibility === 'finance_only') {
      return gmViewer || canViewFinance;
    }
    if (mawthoqViewer) {
      return a.visibility === 'shared';
    }
    return true;
  });

  // Filter Email Outbox: Never leak BCC to non-GM; never leak financial emails to non-finance; Mawthoq sees none of internal Telegraph outbox
  const visibleEmailOutbox = gmViewer
    ? state.emailOutbox
    : canViewFinance
      ? state.emailOutbox
          .filter((e) => e.isFinancial)
          .map((e) => ({ ...e, bccAddresses: [] }))
      : [];

  return {
    me: toPublicUser(viewer, viewer),
    canViewFinance,
    financePermissions: grantedFinancePerms,
    settings: {
      projectNameAr: state.settings.projectNameAr,
      projectNameEn: state.settings.projectNameEn,
      defaultReportTimezone: state.settings.defaultReportTimezone,
      secondaryTimezone: state.settings.secondaryTimezone,
      financeModuleEnabled: gmViewer || canViewFinance ? state.settings.financeModuleEnabled : false,
      approvedMediaRoot: mawthoqViewer ? '' : state.settings.approvedMediaRoot,
      bootstrapped: state.settings.bootstrapped,
    },
    calendar: state.calendar,
    users: visibleUsers,
    financialDelegations: gmViewer
      ? state.financialDelegations
      : state.financialDelegations.filter((d) => d.granteeUserId === viewer.id && !mawthoqViewer),
    leaves: mawthoqViewer ? [] : state.leaves,
    exceptionalRequests: state.exceptionalRequests,
    topics: mawthoqViewer
      ? state.topics.map((t) => ({
          ...t,
          createdBy: state.users.find((u) => u.id === t.createdBy)?.organization === 'telegraph'
            ? 'telegraph_official'
            : t.createdBy,
        }))
      : state.topics,
    ideas: visibleIdeas,
    scripts: visibleScripts,
    orders: visibleOrders,
    extraProductionRequests: state.extraProductionRequests,
    monthlyTargets: state.monthlyTargets,
    kpiReports: visibleReports,
    financeContracts: visibleContracts,
    financeInvoices: visibleInvoices,
    financeCollections: visibleCollections,
    chatChannels: visibleChannels,
    chatMessages: visibleMessages,
    notifications: state.notifications.filter((n) => n.recipientUserId === viewer.id),
    emailAccounts: gmViewer ? state.emailAccounts : [],
    emailRules: gmViewer ? state.emailRules : [],
    emailOutbox: visibleEmailOutbox,
    auditTrail: visibleAudit,
  };
}

export type OrganizationCode = 'telegraph' | 'mawthoq';

export type UserRole =
  | 'gm_admin' // Walid Mohamed Mohamed Samra
  | 'project_manager' // Mohamed Fouda
  | 'script_writer' // Abdelrahman Shalaby (hidden from Mawthoq official fields)
  | 'materials_reviewer' // Mohamed Mosallam
  | 'video_editor' // Sherif Mohamed, Ahmed Mahmoud
  | 'mawthoq_admin' // Mawthoq role assigner
  | 'mawthoq_coordinator' // Abdullah (links & assignments only, NOT auto-approver)
  | 'mawthoq_idea_selector'
  | 'mawthoq_script_reviewer'
  | 'mawthoq_script_approver'
  | 'mawthoq_order_issuer'
  | 'mawthoq_video_reviewer'
  | 'mawthoq_video_approver'
  | 'mawthoq_report_approver'
  | 'mawthoq_publisher';

export type FinancePermission =
  | 'view'
  | 'create'
  | 'edit'
  | 'upload'
  | 'record_collection'
  | 'export'
  | 'approve'
  | 'send';

export type ContractKey = 'video_telegraph' | 'script_fouda';
export type ReportType = 'video_telegraph' | 'script_fouda';
export type AccountStatus = 'invited' | 'active' | 'suspended' | 'revoked';
export type SupportedTimezone = 'Africa/Cairo' | 'Asia/Dubai';
export type SupportedLanguage = 'ar' | 'en';

export interface UserWorkScheduleOverride {
  workdays?: number[]; // 0=Sun..6=Sat
  shiftStart?: string;
  shiftEnd?: string;
  breakMinutes?: number;
}

export interface UserAccount {
  id: string;
  organization: OrganizationCode;
  fullNameAr: string;
  fullNameEn: string;
  jobTitleAr: string;
  jobTitleEn: string;
  roles: UserRole[];
  managerId: string | null;
  email: string | null;
  phone: string | null;
  avatarUrl: string | null;
  accountStatus: AccountStatus;
  timezone: SupportedTimezone;
  preferredLanguage: SupportedLanguage;
  passwordHash: string | null;
  passwordSalt: string | null;
  mfaEnabled: boolean;
  mfaSecret: string | null;
  firebaseUid: string | null;
  sessionVersion: number;
  workScheduleOverride: UserWorkScheduleOverride | null;
  createdAt: string; // UTC ISO
  updatedAt: string; // UTC ISO
}

export interface PublicUserView {
  id: string;
  organization: OrganizationCode;
  fullNameAr: string;
  fullNameEn: string;
  jobTitleAr: string;
  jobTitleEn: string;
  roles: UserRole[];
  managerId: string | null;
  email: string | null;
  phone: string | null;
  avatarUrl: string | null;
  accountStatus: AccountStatus;
  timezone: SupportedTimezone;
  preferredLanguage: SupportedLanguage;
  mfaEnabled: boolean;
  workScheduleOverride: UserWorkScheduleOverride | null;
  createdAt: string;
  updatedAt: string;
}

export interface InvitationRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  consumedAt: string | null;
  createdBy: string;
  createdAt: string;
}

export interface FinancialDelegation {
  id: string;
  granteeUserId: string;
  grantedByUserId: string;
  permissions: FinancePermission[];
  contractScope: 'all' | ContractKey;
  expiresAt: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeReason: string | null;
  canRedelegate: false;
  createdAt: string;
}

export interface CalendarException {
  id: string;
  dateYmd: string; // YYYY-MM-DD
  isWorkday: boolean;
  labelAr: string;
  labelEn: string;
  userId: string | null; // null = project-level
}

export interface CalendarConfig {
  projectId: string;
  workdays: number[]; // Default [2, 3, 4, 5, 6] => Tue-Sat; Sun(0) & Mon(1) off; Fri(5) workday
  shiftStart: string; // HH:mm
  shiftEnd: string; // HH:mm
  breakMinutes: number;
  holidays: Array<{ dateYmd: string; nameAr: string; nameEn: string }>;
  exceptions: CalendarException[];
  missingPublishLinkAlertHours: number;
  closingReminderDays: number[]; // e.g. [25, 27, 28]
  updatedBy: string | null;
  updatedAt: string;
}

export type LeaveType = 'annual' | 'sick' | 'emergency' | 'official' | 'exceptional';

export interface LeaveRequest {
  id: string;
  projectId: string;
  userId: string;
  leaveType: LeaveType;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  status: 'pending' | 'approved' | 'rejected' | 'superseded';
  reason: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
}

export interface ExceptionalWorkRequest {
  id: string;
  projectId: string;
  topicCode: string | null;
  orderId: string | null;
  requestedBy: string;
  requestedForDate: string; // YYYY-MM-DD
  reason: string;
  status: 'pending_fouda' | 'pending_walid' | 'approved' | 'rejected' | 'superseded';
  foudaDecision: 'approved' | 'rejected' | null;
  foudaDecidedBy: string | null;
  foudaDecidedAt: string | null;
  foudaNote: string | null;
  walidDecision: 'approved' | 'rejected' | null;
  walidDecidedBy: string | null;
  walidDecidedAt: string | null;
  walidNote: string | null;
  keepForRegularWorkday: boolean;
  createdAt: string;
}

export interface Topic {
  id: string;
  topicCode: string; // e.g. MW-2027-0001
  projectId: string;
  titleAr: string;
  titleEn: string;
  createdBy: string;
  createdAt: string;
}

export type IdeaStatus =
  | 'draft_shalaby'
  | 'pending_fouda'
  | 'returned_to_shalaby'
  | 'sent_to_mawthoq'
  | 'selected'
  | 'deferred'
  | 'rejected';

export interface Idea {
  id: string;
  topicId: string;
  topicCode: string;
  batchId: string | null;
  titleAr: string;
  titleEn: string;
  description: string;
  sources: string[];
  status: IdeaStatus;
  createdByInternal: string; // hidden from Mawthoq
  foudaNote: string | null;
  reviewedByFouda: string | null;
  mawthoqDecisionBy: string | null;
  mawthoqDecisionReason: string | null;
  linkedScriptId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ScriptStatus =
  | 'draft_shalaby'
  | 'internal_review_fouda'
  | 'returned_to_shalaby'
  | 'delivered'
  | 'under_review'
  | 'revision_requested'
  | 'approved'
  | 'final_rejected';

export interface ScriptVersion {
  id: string;
  versionNumber: number;
  content: string;
  editedBy: string;
  editedByDisplay: string;
  visibility: 'internal_only' | 'shared_official';
  changeSummary: string;
  createdAt: string;
}

export interface ScriptCommentReply {
  id: string;
  authorId: string;
  authorDisplay: string;
  body: string;
  createdAt: string;
}

export interface ScriptComment {
  id: string;
  versionNumber: number;
  startOffset: number;
  endOffset: number;
  quotedText: string;
  body: string;
  authorId: string;
  authorDisplay: string;
  visibility: 'internal_only' | 'shared_official';
  resolved: boolean;
  replies: ScriptCommentReply[];
  createdAt: string;
}

export interface Script {
  id: string;
  topicId: string;
  topicCode: string;
  ideaId: string | null;
  titleAr: string;
  titleEn: string;
  sourceType: 'telegraph_internal' | 'mawthoq_external';
  officialOwnerDisplay: string; // 'Mohamed Fouda' for internal Telegraph scripts
  actualWriterInternal: string | null; // STRICTLY hidden from Mawthoq
  status: ScriptStatus;
  currentVersion: number;
  versions: ScriptVersion[];
  comments: ScriptComment[];
  mawthoqReviewerId: string | null;
  mawthoqApproverId: string | null;
  writtenAt: string | null;
  firstDeliveredAt: string | null;
  approvedAt: string | null;
  finalRejectedAt: string | null;
  lockedVersion: number | null;
  externalLink: string | null;
  publishingStatus: PublishingStatus;
  publishingLinks: PublishingLink[];
  createdAt: string;
  updatedAt: string;
}

export type MaterialType = 'video_ar' | 'video_en' | 'graphic_design' | 'extra_production';
export type PriorityLevel = 'low' | 'normal' | 'high' | 'urgent';

export type ProductionStatus =
  | 'ordered'
  | 'prep_received'
  | 'prep_in_progress'
  | 'prep_paused'
  | 'prep_ready'
  | 'editing_assigned'
  | 'editing_received'
  | 'editing_returned_missing'
  | 'editing_in_progress'
  | 'editing_paused'
  | 'internal_review_mosallam'
  | 'internal_revision_needed'
  | 'awaiting_drive_upload'
  | 'uploaded_pending_verify'
  | 'delivered'
  | 'under_review'
  | 'revision_requested'
  | 'approved'
  | 'final_rejected';

export type PublishingStatus =
  | 'pending'
  | 'approved'
  | 'scheduled'
  | 'published'
  | 'postponed'
  | 'not_for_publishing';

export interface PublishingLink {
  id: string;
  platform: 'Facebook' | 'Instagram' | 'YouTube' | 'TikTok' | 'X' | 'Website' | 'Other';
  url: string;
  publishedAt: string; // UTC ISO
  recordedBy: string;
  updatedAt: string;
}

export interface VideoReviewStage {
  id: string;
  stageOrder: number;
  titleAr: string;
  titleEn: string;
  reviewerUserId: string;
  isFinalApproval: boolean;
  cycleNumber: number;
  videoVersion: number;
  status: 'pending' | 'approved' | 'revision_requested' | 'final_rejected';
  notes: string | null;
  timecodeNotes: Array<{ timecode: string; note: string; authorId: string; createdAt: string }>;
  alternateFileLink: string | null;
  decidedAt: string | null;
}

export interface VideoRevisionNote {
  id: string;
  cycleNumber: number;
  category: 'technical_editor' | 'raw_mosallam' | 'editorial_fouda_shalaby' | 'major_deadline_fouda';
  ownerUserId: string;
  timecode: string;
  reason: string;
  attachmentUrl: string | null;
  status: 'open' | 'resolved';
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdBy: string;
  createdAt: string;
}

export interface PauseLog {
  id: string;
  stage: 'prep' | 'editing';
  reason: string;
  justifiedWait: boolean;
  pausedAt: string;
  resumedAt: string | null;
  actorId: string;
}

export interface VideoVersionRecord {
  versionNumber: number;
  internalCopyPath: string | null; // hidden from Mawthoq
  driveLink: string | null;
  durationSec: number | null;
  uploadedBy: string | null;
  uploadedAt: string | null;
  officiallyDeliveredAt: string | null;
  deliveredBy: string | null;
  notes: string | null;
}

export interface ProductionOrder {
  id: string;
  orderCode: string; // e.g. PO-2027-0001
  topicId: string;
  topicCode: string;
  titleAr: string;
  titleEn: string;
  scriptId: string | null;
  lockedScriptVersion: number | null;
  isDirectExternalBrief: boolean;
  materialType: MaterialType;
  language: SupportedLanguage;
  priority: PriorityLevel;
  issuedByMawthoq: string;
  instructions: string;
  externalLinks: Array<{ label: string; url: string }>;
  internalFolderPath: string | null; // STRICTLY hidden from Mawthoq
  clientStartDate: string; // UTC ISO
  clientDueDate: string; // UTC ISO
  slaEffectiveStart: string; // UTC ISO
  offTimeNotice: string | null;
  hasDeadlineConflict: boolean;
  assignedEditorId: string | null; // STRICTLY hidden from Mawthoq
  preassignedByFouda: boolean;
  editorExpectedStart: string | null;
  editorExpectedFinish: string | null;
  editorEtaExceedsDue: boolean;
  status: ProductionStatus;
  currentVideoVersion: number;
  videoVersions: VideoVersionRecord[];
  reviewCycleNumber: number;
  reviewStages: VideoReviewStage[];
  revisionNotes: VideoRevisionNote[];
  internalReviewComments: Array<{ id: string; timecode: string; note: string; authorId: string; createdAt: string }>;
  pauseLogs: PauseLog[];
  prepStartedAt: string | null;
  editingStartedAt: string | null;
  editingFinishedAt: string | null;
  uploadedToDriveAt: string | null;
  firstOfficialDeliveredAt: string | null;
  approvedAt: string | null;
  finalRejectedAt: string | null;
  driveDeliveryLink: string | null;
  publishingStatus: PublishingStatus;
  publishingLinks: PublishingLink[];
  extraProductionRequestId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExtraProductionRequest {
  id: string;
  originalOrderId: string;
  newOrderId: string | null;
  topicCode: string;
  changeDescription: string;
  originalVersionRef: string;
  originalDurationSec: number;
  newVersionRef: string;
  newDurationSec: number;
  requestingParty: string;
  reason: string;
  status: 'pending_fouda' | 'pending_walid' | 'pending_mawthoq' | 'approved' | 'rejected' | 'credited';
  foudaDecision: 'approved' | 'rejected' | null;
  foudaDecidedBy: string | null;
  foudaDecidedAt: string | null;
  foudaNote: string | null;
  walidDecision: 'approved' | 'rejected' | null;
  walidDecidedBy: string | null;
  walidDecidedAt: string | null;
  walidNote: string | null;
  mawthoqDecision: 'approved' | 'rejected' | null;
  mawthoqDecidedBy: string | null;
  mawthoqDecidedAt: string | null;
  mawthoqNote: string | null;
  creditedOnce: boolean;
  createdBy: string;
  createdAt: string;
}

export interface WeeklyAllocation {
  weekIndex: number; // 1..6
  weekStartYmd: string; // Monday (clamped to month start for intersection)
  weekEndYmd: string; // Sunday (clamped to month end for intersection)
  fullWeekStartYmd: string;
  fullWeekEndYmd: string;
  workdayCount: number;
  targetCount: number;
}

export interface MonthlyTarget {
  id: string;
  reportType: ReportType;
  monthKey: string; // YYYY-MM
  monthlyTarget: number;
  weeklyAllocations: WeeklyAllocation[];
  isManualOverride: boolean;
  reason: string;
  history: Array<{
    monthlyTarget: number;
    weeklyAllocations: WeeklyAllocation[];
    reason: string;
    updatedBy: string;
    updatedAt: string;
  }>;
  updatedBy: string;
  updatedAt: string;
}

export type ReportStatus =
  | 'draft'
  | 'internal_review'
  | 'closed'
  | 'sent'
  | 'pending_approval'
  | 'revision_needed'
  | 'final_approved';

export interface ReportApprovalStage {
  id: string;
  stageOrder: number;
  approverName: string;
  approverUserId: string | null;
  channel: 'in_app' | 'email' | 'both';
  status: 'pending' | 'approved' | 'revision_needed';
  decidedAt: string | null;
  proofRef: string | null;
  attachmentUrl: string | null;
  recordedBy: string | null;
  notes: string | null;
}

export interface KpiReportItemDecision {
  sourceEntityId: string;
  sourceType: 'script' | 'production_order';
  topicCode: string;
  titleAr: string;
  titleEn: string;
  decision: 'included' | 'pending' | 'supplementary' | 'rolled_over';
  rolledOverToMonth: string | null;
  materialType: MaterialType | 'script';
  language: SupportedLanguage;
  deliveryDateUtc: string;
  writingDateUtc: string | null;
  editingDateUtc: string | null;
  statusLabel: string;
  publishingStatus: PublishingStatus;
  filesLink: string | null;
  socialLinks: string[];
  scriptLink: string | null;
  weekIndex: number;
}

export interface KpiReport {
  id: string;
  reportType: ReportType;
  monthKey: string;
  versionNumber: number;
  isSupplementary: boolean;
  closingDateYmd: string;
  status: ReportStatus;
  items: KpiReportItemDecision[];
  monthlyTargetAtClose: number | null;
  weeklyAllocationsAtClose: WeeklyAllocation[];
  approvalStages: ReportApprovalStage[];
  reopenReason: string | null;
  previousVersionId: string | null;
  closedBy: string | null;
  closedAt: string | null;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FinanceContract {
  id: string;
  contractKey: ContractKey;
  beneficiaryNameAr: string;
  beneficiaryNameEn: string;
  currency: string; // e.g. AED, EGP, USD
  monthlyAmountMinor: number; // integer minor units (e.g. fils/piastres/cents)
  effectiveFrom: string; // YYYY-MM-DD
  effectiveTo: string | null;
  dueDays: number;
  invoicePrefix: string;
  nextSequence: number;
  senderDetails: string;
  recipientDetails: string;
  bankDetails: string;
  templateNotes: string;
  updatedBy: string;
  updatedAt: string;
}

export interface FinanceInvoice {
  id: string;
  contractId: string;
  contractKey: ContractKey;
  monthKey: string;
  invoiceNumber: string;
  linkedReportId: string | null;
  currency: string;
  amountMinor: number; // Fixed full monthly retainer regardless of deficit/surplus/publishing
  status: 'draft' | 'reviewed' | 'approved' | 'sent' | 'partially_paid' | 'paid' | 'overdue';
  approvalValid: boolean;
  approvedBy: string | null;
  approvedAt: string | null;
  approvalVersion: number;
  reviewedBy: string | null;
  reviewedAt: string | null;
  sentBy: string | null;
  sentAt: string | null;
  dueDate: string; // YYYY-MM-DD
  uploadedPdfName: string | null;
  senderDetails: string;
  recipientDetails: string;
  attachments: string[];
  claimBundleEmailDraft: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface FinanceCollection {
  id: string;
  invoiceId: string;
  contractKey: ContractKey;
  currency: string;
  amountMinor: number;
  collectedDate: string; // YYYY-MM-DD
  proofRef: string;
  notes: string;
  recordedBy: string;
  createdAt: string;
}

export interface ChatChannel {
  id: string;
  channelType: 'shared_project' | 'internal_telegraph' | 'topic_shared' | 'topic_internal' | 'direct' | 'announcement';
  topicId: string | null;
  topicCode: string | null;
  nameAr: string;
  nameEn: string;
  visibility: 'shared' | 'telegraph_only' | 'mawthoq_only' | 'direct';
  participantIds: string[];
  createdAt: string;
}

export interface ChatAttachment {
  id: string;
  kind: 'file' | 'image' | 'voice' | 'link';
  name: string;
  url: string;
  internalOnly: boolean;
}

export interface ChatMessage {
  id: string;
  channelId: string;
  senderId: string;
  senderDisplayName: string;
  body: string;
  attachments: ChatAttachment[];
  mentions: string[];
  replyToId: string | null;
  pinned: boolean;
  readBy: string[];
  convertedTaskId: string | null;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  recipientUserId: string;
  eventType: string;
  titleAr: string;
  titleEn: string;
  bodyAr: string;
  bodyEn: string;
  entityType: string | null;
  entityId: string | null;
  read: boolean;
  createdAt: string;
}

export interface EmailAccountConfig {
  id: string;
  label: string;
  fromAddress: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  hasSecretConfigured: boolean;
  enabled: boolean;
  useLocalTestSink: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface EmailNotificationRule {
  id: string;
  eventType: string;
  channel: 'in_app' | 'email' | 'both';
  enabled: boolean;
  accountId: string | null;
  toUserIds: string[];
  ccUserIds: string[];
  bccUserIds: string[];
  updatedBy: string;
  updatedAt: string;
}

export interface EmailOutboxItem {
  id: string;
  accountId: string | null;
  linkedEntityType: string | null;
  linkedEntityId: string | null;
  isFinancial: boolean;
  fromAddress: string;
  toAddresses: string[];
  ccAddresses: string[];
  bccAddresses: string[];
  subject: string;
  body: string;
  attachments: string[];
  status: 'draft' | 'queued' | 'sent' | 'failed';
  attempts: number;
  lastError: string | null;
  sentAt: string | null;
  createdBy: string;
  createdAt: string;
}

export interface AuditEntry {
  id: string;
  actorId: string | null;
  actorName: string;
  actorOrg: OrganizationCode | null;
  entityType: string;
  entityId: string;
  action: string;
  oldState: unknown;
  newState: unknown;
  reason: string | null;
  isFinancial: boolean;
  visibility: 'internal_only' | 'shared' | 'finance_only';
  createdAt: string;
}

export interface SystemSettings {
  projectNameAr: string;
  projectNameEn: string;
  defaultReportTimezone: SupportedTimezone;
  secondaryTimezone: SupportedTimezone;
  financeModuleEnabled: boolean;
  approvedMediaRoot: string;
  bootstrapped: boolean;
  bootstrapAdminId: string | null;
  nextTopicSeq: number;
  nextOrderSeq: number;
}

export interface PlatformState {
  settings: SystemSettings;
  calendar: CalendarConfig;
  users: UserAccount[];
  invitations: InvitationRecord[];
  financialDelegations: FinancialDelegation[];
  leaves: LeaveRequest[];
  exceptionalRequests: ExceptionalWorkRequest[];
  topics: Topic[];
  ideas: Idea[];
  scripts: Script[];
  orders: ProductionOrder[];
  extraProductionRequests: ExtraProductionRequest[];
  monthlyTargets: MonthlyTarget[];
  kpiReports: KpiReport[];
  financeContracts: FinanceContract[];
  financeInvoices: FinanceInvoice[];
  financeCollections: FinanceCollection[];
  chatChannels: ChatChannel[];
  chatMessages: ChatMessage[];
  notifications: NotificationItem[];
  emailAccounts: EmailAccountConfig[];
  emailRules: EmailNotificationRule[];
  emailOutbox: EmailOutboxItem[];
  auditTrail: AuditEntry[];
}

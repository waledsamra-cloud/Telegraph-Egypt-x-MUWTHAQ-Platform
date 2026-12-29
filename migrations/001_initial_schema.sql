-- =============================================================================
-- Telegraph Egypt x MUWTHAQ Partnership Platform
-- PostgreSQL Migration 001: Complete Relational Schema (UTC Timestamps, Minor Units)
-- Compatible with PostgreSQL 15+ (Windows Server / Linux dedicated database)
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL CHECK (code IN ('telegraph', 'mawthoq')),
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  default_timezone TEXT NOT NULL DEFAULT 'Africa/Cairo',
  secondary_timezone TEXT NOT NULL DEFAULT 'Asia/Dubai',
  finance_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  full_name_ar TEXT NOT NULL,
  full_name_en TEXT NOT NULL,
  job_title_ar TEXT NOT NULL,
  job_title_en TEXT NOT NULL,
  roles JSONB NOT NULL DEFAULT '[]'::jsonb,
  manager_id TEXT REFERENCES users(id),
  email TEXT UNIQUE,
  phone TEXT,
  avatar_url TEXT,
  account_status TEXT NOT NULL CHECK (account_status IN ('invited', 'active', 'suspended', 'revoked')),
  timezone TEXT NOT NULL DEFAULT 'Africa/Cairo',
  preferred_language TEXT NOT NULL DEFAULT 'ar' CHECK (preferred_language IN ('ar', 'en')),
  password_hash TEXT,
  password_salt TEXT,
  mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  mfa_secret TEXT,
  firebase_uid TEXT UNIQUE,
  session_version INTEGER NOT NULL DEFAULT 1,
  work_schedule JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_invitations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS financial_delegations (
  id TEXT PRIMARY KEY,
  grantee_user_id TEXT NOT NULL REFERENCES users(id),
  granted_by_user_id TEXT NOT NULL REFERENCES users(id),
  permissions JSONB NOT NULL,
  contract_scope TEXT CHECK (contract_scope IN ('all', 'video_telegraph', 'script_fouda')),
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  revoked_by TEXT REFERENCES users(id),
  revoke_reason TEXT,
  can_redelegate BOOLEAN NOT NULL DEFAULT FALSE CHECK (can_redelegate = FALSE),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS calendar_schedules (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  user_id TEXT REFERENCES users(id),
  workdays JSONB NOT NULL DEFAULT '[2,3,4,5,6]'::jsonb, -- Tue(2)..Sat(6), Sun(0) & Mon(1) off, Fri(5) workday
  shift_start TEXT NOT NULL DEFAULT '10:00',
  shift_end TEXT NOT NULL DEFAULT '18:00',
  break_minutes INTEGER NOT NULL DEFAULT 60,
  holidays JSONB NOT NULL DEFAULT '[]'::jsonb,
  exceptions JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_by TEXT REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS leave_requests (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  leave_type TEXT NOT NULL CHECK (leave_type IN ('annual', 'sick', 'emergency', 'official', 'exceptional')),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'superseded')),
  reason TEXT,
  approved_by TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS exceptional_work_requests (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  topic_code TEXT,
  requested_by TEXT NOT NULL REFERENCES users(id),
  requested_for_date DATE NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending_fouda', 'pending_walid', 'approved', 'rejected', 'superseded')),
  fouda_decision TEXT CHECK (fouda_decision IN ('approved', 'rejected')),
  fouda_decided_by TEXT REFERENCES users(id),
  fouda_decided_at TIMESTAMPTZ,
  fouda_note TEXT,
  walid_decision TEXT CHECK (walid_decision IN ('approved', 'rejected')),
  walid_decided_by TEXT REFERENCES users(id),
  walid_decided_at TIMESTAMPTZ,
  walid_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS topics (
  id TEXT PRIMARY KEY,
  topic_code TEXT UNIQUE NOT NULL, -- e.g. MW-2027-0001
  project_id TEXT NOT NULL REFERENCES projects(id),
  title_ar TEXT NOT NULL,
  title_en TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ideas (
  id TEXT PRIMARY KEY,
  topic_id TEXT NOT NULL REFERENCES topics(id),
  batch_id TEXT,
  title_ar TEXT NOT NULL,
  title_en TEXT NOT NULL,
  description TEXT NOT NULL,
  sources JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL CHECK (status IN ('draft_shalaby', 'pending_fouda', 'returned_to_shalaby', 'sent_to_mawthoq', 'selected', 'deferred', 'rejected')),
  created_by_internal TEXT NOT NULL REFERENCES users(id),
  reviewed_by_fouda TEXT REFERENCES users(id),
  mawthoq_decision_by TEXT REFERENCES users(id),
  mawthoq_decision_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS scripts (
  id TEXT PRIMARY KEY,
  topic_id TEXT NOT NULL REFERENCES topics(id),
  idea_id TEXT UNIQUE REFERENCES ideas(id), -- guarantees 1 unique writing task per selected idea
  source_type TEXT NOT NULL CHECK (source_type IN ('telegraph_internal', 'mawthoq_external')),
  official_owner_display TEXT NOT NULL DEFAULT 'Mohamed Fouda',
  actual_writer_internal TEXT REFERENCES users(id), -- STRICTLY hidden from Mawthoq
  status TEXT NOT NULL,
  current_version INTEGER NOT NULL DEFAULT 1,
  mawthoq_reviewer_id TEXT REFERENCES users(id),
  mawthoq_approver_id TEXT REFERENCES users(id),
  written_at TIMESTAMPTZ,
  first_delivered_at TIMESTAMPTZ,
  approved_at TIMESTAMPTZ,
  locked_version INTEGER,
  external_link TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS script_versions (
  id TEXT PRIMARY KEY,
  script_id TEXT NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  content TEXT NOT NULL,
  edited_by TEXT NOT NULL REFERENCES users(id),
  visibility TEXT NOT NULL CHECK (visibility IN ('internal_only', 'shared_official')),
  change_summary TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (script_id, version_number)
);

CREATE TABLE IF NOT EXISTS script_comments (
  id TEXT PRIMARY KEY,
  script_id TEXT NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  start_offset INTEGER NOT NULL,
  end_offset INTEGER NOT NULL,
  quoted_text TEXT NOT NULL,
  body TEXT NOT NULL,
  author_id TEXT NOT NULL REFERENCES users(id),
  visibility TEXT NOT NULL CHECK (visibility IN ('internal_only', 'shared_official')),
  resolved BOOLEAN NOT NULL DEFAULT FALSE,
  replies JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS production_orders (
  id TEXT PRIMARY KEY,
  order_code TEXT UNIQUE NOT NULL,
  topic_id TEXT NOT NULL REFERENCES topics(id),
  script_id TEXT REFERENCES scripts(id),
  locked_script_version INTEGER,
  material_type TEXT NOT NULL CHECK (material_type IN ('video_ar', 'video_en', 'graphic_design', 'extra_production')),
  language TEXT NOT NULL CHECK (language IN ('ar', 'en')),
  priority TEXT NOT NULL CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  issued_by_mawthoq TEXT NOT NULL REFERENCES users(id),
  client_start_date TIMESTAMPTZ NOT NULL,
  client_due_date TIMESTAMPTZ NOT NULL,
  sla_effective_start TIMESTAMPTZ NOT NULL,
  external_links JSONB NOT NULL DEFAULT '[]'::jsonb,
  internal_folder_path TEXT, -- STRICTLY hidden from Mawthoq
  assigned_editor_id TEXT REFERENCES users(id), -- STRICTLY hidden from Mawthoq
  preassigned_by_fouda BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL,
  current_video_version INTEGER NOT NULL DEFAULT 0,
  prep_started_at TIMESTAMPTZ,
  editing_started_at TIMESTAMPTZ,
  editing_finished_at TIMESTAMPTZ,
  uploaded_to_drive_at TIMESTAMPTZ,
  first_official_delivered_at TIMESTAMPTZ,
  approved_at TIMESTAMPTZ,
  final_rejected_at TIMESTAMPTZ,
  drive_delivery_link TEXT,
  publishing_status TEXT NOT NULL DEFAULT 'pending' CHECK (publishing_status IN ('pending', 'approved', 'scheduled', 'published', 'postponed', 'not_for_publishing')),
  publishing_links JSONB NOT NULL DEFAULT '[]'::jsonb,
  review_stages JSONB NOT NULL DEFAULT '[]'::jsonb,
  revision_notes JSONB NOT NULL DEFAULT '[]'::jsonb,
  pause_logs JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS extra_production_requests (
  id TEXT PRIMARY KEY,
  original_order_id TEXT NOT NULL REFERENCES production_orders(id),
  new_order_id TEXT REFERENCES production_orders(id),
  change_description TEXT NOT NULL,
  original_version_ref TEXT NOT NULL,
  original_duration_sec INTEGER NOT NULL,
  new_version_ref TEXT NOT NULL,
  new_duration_sec INTEGER NOT NULL,
  requesting_party TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending_fouda', 'pending_walid', 'pending_mawthoq', 'approved', 'rejected', 'credited')),
  fouda_approved_at TIMESTAMPTZ,
  walid_approved_at TIMESTAMPTZ,
  mawthoq_approved_at TIMESTAMPTZ,
  credited_once BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS monthly_targets (
  id TEXT PRIMARY KEY,
  report_type TEXT NOT NULL CHECK (report_type IN ('video_telegraph', 'script_fouda')),
  month_key TEXT NOT NULL, -- YYYY-MM
  monthly_target INTEGER NOT NULL CHECK (monthly_target >= 0),
  weekly_allocations JSONB NOT NULL,
  reason TEXT NOT NULL,
  updated_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (report_type, month_key)
);

CREATE TABLE IF NOT EXISTS kpi_reports (
  id TEXT PRIMARY KEY,
  report_type TEXT NOT NULL CHECK (report_type IN ('video_telegraph', 'script_fouda')),
  month_key TEXT NOT NULL,
  version_number INTEGER NOT NULL DEFAULT 1,
  is_supplementary BOOLEAN NOT NULL DEFAULT FALSE,
  closing_date DATE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'internal_review', 'closed', 'sent', 'pending_approval', 'revision_needed', 'final_approved')),
  snapshot_payload JSONB NOT NULL,
  approval_stages JSONB NOT NULL DEFAULT '[]'::jsonb,
  closed_by TEXT REFERENCES users(id),
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS kpi_report_items (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES kpi_reports(id) ON DELETE CASCADE,
  report_type TEXT NOT NULL CHECK (report_type IN ('video_telegraph', 'script_fouda')),
  source_entity_id TEXT NOT NULL, -- script_id or production_order_id
  month_key TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('included', 'pending', 'supplementary', 'rolled_over')),
  UNIQUE (report_type, source_entity_id) -- hard DB anti-duplicate guard across months & supplementary reports
);

CREATE TABLE IF NOT EXISTS finance_contracts (
  id TEXT PRIMARY KEY,
  contract_key TEXT UNIQUE NOT NULL CHECK (contract_key IN ('video_telegraph', 'script_fouda')),
  beneficiary_name TEXT NOT NULL,
  currency TEXT NOT NULL,
  monthly_amount_minor BIGINT NOT NULL CHECK (monthly_amount_minor >= 0),
  effective_from DATE NOT NULL,
  effective_to DATE,
  due_days INTEGER NOT NULL DEFAULT 15,
  invoice_prefix TEXT NOT NULL,
  next_sequence INTEGER NOT NULL DEFAULT 1,
  party_details JSONB NOT NULL DEFAULT '{}'::jsonb,
  bank_details JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS finance_invoices (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES finance_contracts(id),
  month_key TEXT NOT NULL,
  invoice_number TEXT UNIQUE NOT NULL,
  linked_report_id TEXT REFERENCES kpi_reports(id),
  currency TEXT NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor >= 0),
  status TEXT NOT NULL CHECK (status IN ('draft', 'reviewed', 'approved', 'sent', 'partially_paid', 'paid', 'overdue')),
  approval_valid BOOLEAN NOT NULL DEFAULT FALSE,
  approved_by TEXT REFERENCES users(id),
  approved_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  due_date DATE NOT NULL,
  uploaded_pdf_path TEXT,
  sender_recipient_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (contract_id, month_key) -- prevents duplicate monthly invoices on supplementary close or retry
);

CREATE TABLE IF NOT EXISTS finance_collections (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES finance_invoices(id) ON DELETE CASCADE,
  currency TEXT NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  collected_date DATE NOT NULL,
  proof_ref TEXT NOT NULL,
  recorded_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chat_channels (
  id TEXT PRIMARY KEY,
  channel_type TEXT NOT NULL CHECK (channel_type IN ('shared_project', 'internal_telegraph', 'topic_shared', 'topic_internal', 'direct', 'announcement')),
  topic_id TEXT REFERENCES topics(id),
  name TEXT NOT NULL,
  visibility TEXT NOT NULL CHECK (visibility IN ('shared', 'telegraph_only', 'mawthoq_only', 'direct')),
  participant_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  mentions JSONB NOT NULL DEFAULT '[]'::jsonb,
  reply_to_id TEXT REFERENCES chat_messages(id),
  pinned BOOLEAN NOT NULL DEFAULT FALSE,
  read_by JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS email_outbox (
  id TEXT PRIMARY KEY,
  account_id TEXT,
  linked_entity_type TEXT,
  linked_entity_id TEXT,
  is_financial BOOLEAN NOT NULL DEFAULT FALSE,
  from_address TEXT NOT NULL,
  to_addresses JSONB NOT NULL,
  cc_addresses JSONB NOT NULL DEFAULT '[]'::jsonb,
  bcc_addresses JSONB NOT NULL DEFAULT '[]'::jsonb,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'queued', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  sent_at TIMESTAMPTZ,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_trail (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES users(id),
  actor_org TEXT,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  old_state JSONB,
  new_state JSONB,
  reason TEXT,
  is_financial BOOLEAN NOT NULL DEFAULT FALSE,
  visibility TEXT NOT NULL CHECK (visibility IN ('internal_only', 'shared', 'finance_only')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_trail(entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON production_orders(status, client_due_date);
CREATE INDEX IF NOT EXISTS idx_scripts_status ON scripts(status, first_delivered_at);
CREATE INDEX IF NOT EXISTS idx_messages_channel ON chat_messages(channel_id, created_at DESC);

COMMIT;

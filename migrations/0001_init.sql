-- Ultima on Cloudflare D1 (SQLite). Mirrors the Bubble app "ultima-38065".
-- Dates are ISO-8601 text, booleans are 0/1, ids are UUID text.
-- Every table keeps bubble_id so the Bubble import can be re-run safely.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name TEXT,
  account_role TEXT CHECK (account_role IN ('super_admin','admin','dispatcher','operator')),
  ultima_admin INTEGER NOT NULL DEFAULT 0,
  dispatcher_access_revoked INTEGER NOT NULL DEFAULT 0,
  current_membership_id TEXT,
  disabled INTEGER NOT NULL DEFAULT 0,
  last_sign_in_at TEXT,
  bubble_id TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,              -- SHA-256 of the cookie token
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

CREATE TABLE login_tokens (
  id TEXT PRIMARY KEY,              -- SHA-256 of the emailed token
  email TEXT NOT NULL COLLATE NOCASE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX login_tokens_email_idx ON login_tokens(email, created_at);

CREATE TABLE dispatch_job_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  archived INTEGER NOT NULL DEFAULT 0,
  bubble_id TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT INTO dispatch_job_types (id, name) VALUES
  ('00000000-0000-4000-8000-000000000001', 'General callout'),
  ('00000000-0000-4000-8000-000000000002', 'Road traffic accident cleaning + ATP');

CREATE TABLE operator_filters (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  category TEXT NOT NULL DEFAULT 'Services',
  archived INTEGER NOT NULL DEFAULT 0,
  bubble_id TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE operator_companies (
  id TEXT PRIMARY KEY,
  company_name TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  availability TEXT NOT NULL DEFAULT 'confirm_by_phone' CHECK (availability IN ('available_for_callouts','unavailable','confirm_by_phone')),
  available_until TEXT,
  rank TEXT NOT NULL DEFAULT 'unrated' CHECK (rank IN ('unrated','preferred','good','needs_improvement')),
  ranking_notes TEXT,
  duty_contact_name TEXT,
  duty_phone TEXT,
  duty_email TEXT,
  backup_phone TEXT,
  website TEXT,
  postal_address TEXT,
  base_postcode TEXT,
  dispatch_postcode TEXT,
  dispatch_latitude REAL,
  dispatch_longitude REAL,
  travel_radius_miles REAL,
  service_restrictions TEXT,
  company_registration_number TEXT,
  vat_number TEXT,
  waste_carrier_licence_number TEXT,
  membership_due_date TEXT,
  profile_last_confirmed_at TEXT,
  duty_reminder_sent_at TEXT,
  operator_setup_step INTEGER NOT NULL DEFAULT 0,
  portal_invitation_id TEXT,
  legacy_admin_notes TEXT,
  legacy_import_reference TEXT,
  legacy_insurance_expiry TEXT,
  legacy_insurance_type TEXT,
  legacy_member_numbers TEXT NOT NULL DEFAULT '[]',   -- JSON array
  legacy_training_attendance TEXT,
  legacy_waste_carrier_licence_expiry TEXT,
  standardised_imported_notes TEXT,
  oxford_demo_record INTEGER NOT NULL DEFAULT 0,
  bubble_id TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX operator_companies_geo_idx ON operator_companies(archived, dispatch_latitude, dispatch_longitude);
CREATE INDEX operator_companies_name_idx ON operator_companies(company_name);

CREATE TABLE company_filters (
  company_id TEXT NOT NULL REFERENCES operator_companies(id) ON DELETE CASCADE,
  filter_id TEXT NOT NULL REFERENCES operator_filters(id) ON DELETE CASCADE,
  link TEXT NOT NULL DEFAULT 'service' CHECK (link IN ('service','equipped_for','experienced_in')),
  PRIMARY KEY (company_id, filter_id, link)
);
CREATE INDEX company_filters_filter_idx ON company_filters(filter_id);

CREATE TABLE operator_memberships (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES operator_companies(id) ON DELETE CASCADE,
  member_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  invitation_email TEXT COLLATE NOCASE,
  invitation_sent_at TEXT,
  invitation_accepted_at TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  company_admin INTEGER NOT NULL DEFAULT 0,
  bubble_id TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX memberships_member_idx ON operator_memberships(member_id);
CREATE INDEX memberships_company_idx ON operator_memberships(company_id);
CREATE INDEX memberships_email_idx ON operator_memberships(invitation_email);

CREATE TABLE evidence_submissions (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES operator_companies(id) ON DELETE CASCADE,
  document_request_id TEXT,
  document_title TEXT,
  evidence_summary TEXT,
  file_key TEXT,                 -- object key in the R2 "ultima-files" bucket
  file_name TEXT,
  legacy_file_url TEXT,
  document_expiry_date TEXT,
  required_for_work INTEGER NOT NULL DEFAULT 0,
  review_status TEXT NOT NULL DEFAULT 'draft' CHECK (review_status IN ('draft','in_review','approved','rejected','superseded')),
  review_reason TEXT,
  submitted_at TEXT,
  submitted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  renewal_requested_at TEXT,
  oxford_demo_record INTEGER NOT NULL DEFAULT 0,
  bubble_id TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX evidence_company_idx ON evidence_submissions(company_id);
CREATE INDEX evidence_status_idx ON evidence_submissions(review_status, document_expiry_date);

CREATE TABLE operator_approvals (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES operator_companies(id) ON DELETE CASCADE,
  job_type_id TEXT NOT NULL REFERENCES dispatch_job_types(id),
  valid_until TEXT,
  no_end_date INTEGER NOT NULL DEFAULT 0,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_evidence_id TEXT REFERENCES evidence_submissions(id) ON DELETE SET NULL,
  oxford_demo_record INTEGER NOT NULL DEFAULT 0,
  bubble_id TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX approvals_company_idx ON operator_approvals(company_id);

CREATE TABLE document_requests (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES operator_companies(id) ON DELETE CASCADE,
  approval_id TEXT REFERENCES operator_approvals(id) ON DELETE SET NULL,
  replacement_for_id TEXT REFERENCES evidence_submissions(id) ON DELETE SET NULL,
  document_title TEXT NOT NULL,
  requested_job_type TEXT,
  request_key TEXT UNIQUE,
  emailed_at TEXT,
  email_attempt_started_at TEXT,
  submitted_at TEXT,
  cancelled_at TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  bubble_id TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX document_requests_company_idx ON document_requests(company_id);

CREATE TABLE dispatch_searches (
  id TEXT PRIMARY KEY,
  postcode TEXT,
  postcode_district TEXT,
  latitude REAL,
  longitude REAL,
  radius_miles REAL,
  job_type_searched TEXT,
  coverage_label TEXT,
  approved_matches INTEGER,
  accepted_company_id TEXT REFERENCES operator_companies(id) ON DELETE SET NULL,
  phone_outcome TEXT,
  phone_outcome_at TEXT,
  minutes_to_acceptance REAL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  bubble_id TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX dispatch_searches_created_idx ON dispatch_searches(created_at);

CREATE TABLE dispatch_search_outcomes (
  search_id TEXT NOT NULL REFERENCES dispatch_searches(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES operator_companies(id) ON DELETE CASCADE,
  outcome TEXT NOT NULL CHECK (outcome IN ('no_answer','unavailable')),
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (search_id, company_id, outcome)
);

CREATE TABLE callouts (
  id TEXT PRIMARY KEY,
  job_reference TEXT,
  job_postcode TEXT,
  latitude REAL,
  longitude REAL,
  job_type_id TEXT REFERENCES dispatch_job_types(id),
  status TEXT NOT NULL DEFAULT 'awaiting_assignment' CHECK (status IN ('awaiting_assignment','assigned','escalated')),
  assigned_company_id TEXT REFERENCES operator_companies(id) ON DELETE SET NULL,
  assigned_at TEXT,
  assigned_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  escalated_at TEXT,
  escalated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  escalation_note TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  bubble_id TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX callouts_created_idx ON callouts(created_at);

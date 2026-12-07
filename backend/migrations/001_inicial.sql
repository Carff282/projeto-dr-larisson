CREATE TABLE IF NOT EXISTS patients (
  id UUID PRIMARY KEY,
  display_name VARCHAR(120) NOT NULL,
  birth_date DATE,
  phone VARCHAR(30),
  contact_email VARCHAR(254),
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE patients
  ADD COLUMN IF NOT EXISTS birth_date DATE,
  ADD COLUMN IF NOT EXISTS phone VARCHAR(30),
  ADD COLUMN IF NOT EXISTS contact_email VARCHAR(254);

CREATE TABLE IF NOT EXISTS patient_accounts (
  id UUID PRIMARY KEY,
  patient_id UUID NOT NULL UNIQUE REFERENCES patients (id) ON DELETE CASCADE,
  email VARCHAR(254) UNIQUE,
  password_hash VARCHAR(256) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  disabled_at TIMESTAMPTZ,
  CONSTRAINT patient_accounts_email_normalized CHECK (email = LOWER(BTRIM(email))),
  CONSTRAINT patient_accounts_password_hash_format CHECK (password_hash LIKE 'scrypt$32768$8$1$%')
);

ALTER TABLE patient_accounts
  ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS access_released_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS access_released_by_clinic_account_id UUID,
  ADD COLUMN IF NOT EXISTS temporary_password_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS disabled_by_clinic_account_id UUID;

ALTER TABLE patient_accounts
  ALTER COLUMN email DROP NOT NULL;

CREATE TABLE IF NOT EXISTS patient_sessions (
  id UUID PRIMARY KEY,
  patient_id UUID NOT NULL REFERENCES patients (id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT patient_sessions_expiry_after_creation CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS patient_sessions_expiry_idx ON patient_sessions (expires_at);
CREATE INDEX IF NOT EXISTS patient_accounts_disabled_idx ON patient_accounts (patient_id) WHERE disabled_at IS NULL;

CREATE TABLE IF NOT EXISTS clinic_accounts (
  id UUID PRIMARY KEY,
  display_name VARCHAR(120) NOT NULL,
  email VARCHAR(254) NOT NULL UNIQUE,
  password_hash VARCHAR(256) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  disabled_at TIMESTAMPTZ,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  CONSTRAINT clinic_accounts_email_normalized CHECK (email = LOWER(BTRIM(email))),
  CONSTRAINT clinic_accounts_password_hash_format CHECK (password_hash LIKE 'scrypt$32768$8$1$%')
);

CREATE TABLE IF NOT EXISTS clinic_sessions (
  id UUID PRIMARY KEY,
  clinic_account_id UUID NOT NULL REFERENCES clinic_accounts (id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT clinic_sessions_expiry_after_creation CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS clinic_sessions_expiry_idx ON clinic_sessions (expires_at);
CREATE INDEX IF NOT EXISTS clinic_accounts_disabled_idx ON clinic_accounts (id) WHERE disabled_at IS NULL;

ALTER TABLE clinic_accounts
  ADD COLUMN IF NOT EXISTS professional_role VARCHAR(20) NOT NULL DEFAULT 'clinic_staff';
ALTER TABLE clinic_accounts
  DROP CONSTRAINT IF EXISTS clinic_accounts_professional_role_check;
ALTER TABLE clinic_accounts
  ADD CONSTRAINT clinic_accounts_professional_role_check
  CHECK (professional_role IN ('dentist', 'clinic_staff'));

CREATE TABLE IF NOT EXISTS clinic_patient_access (
  id UUID PRIMARY KEY,
  clinic_account_id UUID NOT NULL REFERENCES clinic_accounts (id) ON DELETE CASCADE,
  patient_id UUID NOT NULL REFERENCES patients (id) ON DELETE CASCADE,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  granted_by_clinic_account_id UUID NOT NULL REFERENCES clinic_accounts (id),
  CONSTRAINT clinic_patient_access_revocation_after_grant CHECK (revoked_at IS NULL OR revoked_at >= granted_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS clinic_patient_access_active_idx
  ON clinic_patient_access (clinic_account_id, patient_id)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS clinic_patient_access_patient_idx
  ON clinic_patient_access (patient_id, clinic_account_id)
  WHERE revoked_at IS NULL;

ALTER TABLE patient_accounts
  DROP CONSTRAINT IF EXISTS patient_accounts_access_release_fk;
ALTER TABLE patient_accounts
  ADD CONSTRAINT patient_accounts_access_release_fk
  FOREIGN KEY (access_released_by_clinic_account_id) REFERENCES clinic_accounts (id);
ALTER TABLE patient_accounts
  DROP CONSTRAINT IF EXISTS patient_accounts_disabled_by_clinic_account_id_fkey;
ALTER TABLE patient_accounts
  ADD CONSTRAINT patient_accounts_disabled_by_clinic_account_id_fkey
  FOREIGN KEY (disabled_by_clinic_account_id) REFERENCES clinic_accounts (id);

CREATE TABLE IF NOT EXISTS patient_treatment_steps (
  id UUID PRIMARY KEY,
  patient_id UUID NOT NULL REFERENCES patients (id) ON DELETE CASCADE,
  title VARCHAR(160) NOT NULL,
  patient_summary VARCHAR(1200) NOT NULL,
  status VARCHAR(20) NOT NULL CHECK (status IN ('pending', 'in_progress', 'completed')),
  position INTEGER NOT NULL DEFAULT 0,
  target_date DATE,
  completed_at DATE,
  created_by_clinic_account_id UUID NOT NULL REFERENCES clinic_accounts (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS patient_treatment_steps_order_idx
  ON patient_treatment_steps (patient_id, position, created_at);

CREATE TABLE IF NOT EXISTS patient_treatment_records (
  id UUID PRIMARY KEY,
  patient_id UUID NOT NULL REFERENCES patients (id) ON DELETE CASCADE,
  attended_on DATE NOT NULL,
  title VARCHAR(160) NOT NULL,
  patient_summary VARCHAR(1200) NOT NULL,
  professional_notes VARCHAR(4000),
  created_by_clinic_account_id UUID NOT NULL REFERENCES clinic_accounts (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS patient_treatment_records_date_idx
  ON patient_treatment_records (patient_id, attended_on DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS patient_questionnaire_assignments (
  id UUID PRIMARY KEY,
  patient_id UUID NOT NULL REFERENCES patients (id) ON DELETE CASCADE,
  questionnaire_key VARCHAR(80) NOT NULL,
  title VARCHAR(180) NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  instructions VARCHAR(2000) NOT NULL,
  questions JSONB NOT NULL CHECK (jsonb_typeof(questions) = 'array'),
  status VARCHAR(20) NOT NULL CHECK (status IN ('available', 'completed')),
  answers JSONB CHECK (answers IS NULL OR jsonb_typeof(answers) = 'object'),
  released_by_clinic_account_id UUID NOT NULL REFERENCES clinic_accounts (id),
  released_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  reviewed_at TIMESTAMPTZ,
  reviewed_by_clinic_account_id UUID REFERENCES clinic_accounts (id),
  CONSTRAINT questionnaire_completion_state CHECK (
    (status = 'available' AND answers IS NULL AND completed_at IS NULL)
    OR (status = 'completed' AND answers IS NOT NULL AND completed_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS patient_questionnaire_assignments_patient_idx
  ON patient_questionnaire_assignments (patient_id, released_at DESC);

CREATE TABLE IF NOT EXISTS patient_questionnaire_clinical_reviews (
  id UUID PRIMARY KEY,
  assignment_id UUID NOT NULL REFERENCES patient_questionnaire_assignments (id) ON DELETE RESTRICT,
  reviewer_clinic_account_id UUID NOT NULL REFERENCES clinic_accounts (id) ON DELETE RESTRICT,
  raw_score INTEGER CHECK (raw_score IS NULL OR raw_score >= 0),
  confirmed_raw_score INTEGER CHECK (confirmed_raw_score IS NULL OR confirmed_raw_score >= 0),
  clinical_result VARCHAR(1000) NOT NULL CHECK (BTRIM(clinical_result) <> ''),
  clinical_classification VARCHAR(240) NOT NULL CHECK (BTRIM(clinical_classification) <> ''),
  reviewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT questionnaire_reviewed_score_matches
    CHECK (confirmed_raw_score IS NOT DISTINCT FROM raw_score)
);

CREATE INDEX IF NOT EXISTS patient_questionnaire_clinical_reviews_latest_idx
  ON patient_questionnaire_clinical_reviews (assignment_id, reviewed_at DESC, id DESC);

CREATE OR REPLACE FUNCTION prevent_patient_questionnaire_clinical_review_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'patient questionnaire clinical reviews are append-only';
END;
$$;

DROP TRIGGER IF EXISTS patient_questionnaire_clinical_reviews_immutable
  ON patient_questionnaire_clinical_reviews;
CREATE TRIGGER patient_questionnaire_clinical_reviews_immutable
  BEFORE UPDATE OR DELETE ON patient_questionnaire_clinical_reviews
  FOR EACH ROW EXECUTE FUNCTION prevent_patient_questionnaire_clinical_review_mutation();

CREATE TABLE IF NOT EXISTS questionnaire_clinical_reviews (
  questionnaire_key VARCHAR(80) NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'validated')),
  review_notes JSONB NOT NULL CHECK (jsonb_typeof(review_notes) = 'array'),
  approved_scoring_rules JSONB CHECK (
    approved_scoring_rules IS NULL OR jsonb_typeof(approved_scoring_rules) = 'object'
  ),
  reviewer_clinic_account_id UUID REFERENCES clinic_accounts (id),
  reviewer_registration VARCHAR(80),
  reviewed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (questionnaire_key, version),
  CONSTRAINT questionnaire_review_approval_state CHECK (
    (status = 'pending' AND reviewer_clinic_account_id IS NULL AND reviewer_registration IS NULL AND reviewed_at IS NULL)
    OR
    (status = 'validated' AND reviewer_clinic_account_id IS NOT NULL AND reviewer_registration IS NOT NULL
      AND reviewed_at IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS patient_profile_correction_requests (
  id UUID PRIMARY KEY,
  patient_id UUID NOT NULL REFERENCES patients (id) ON DELETE CASCADE,
  requested_field VARCHAR(30) NOT NULL
    CHECK (requested_field IN ('display_name', 'birth_date', 'phone', 'contact_email')),
  message VARCHAR(500) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'reviewed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  reviewed_by_clinic_account_id UUID REFERENCES clinic_accounts (id),
  CONSTRAINT correction_request_review_state CHECK (
    (status = 'pending' AND reviewed_at IS NULL)
    OR (status = 'reviewed' AND reviewed_at IS NOT NULL AND reviewed_by_clinic_account_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS patient_profile_correction_requests_patient_idx
  ON patient_profile_correction_requests (patient_id, created_at DESC);

CREATE TABLE IF NOT EXISTS security_audit_events (
  id UUID PRIMARY KEY,
  actor_type VARCHAR(20) NOT NULL CHECK (actor_type IN ('patient', 'clinic', 'system')),
  actor_id UUID,
  patient_id UUID,
  action VARCHAR(80) NOT NULL,
  resource_type VARCHAR(80) NOT NULL,
  resource_id UUID,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  ip_address INET,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE security_audit_events
  ADD COLUMN IF NOT EXISTS ip_address INET;

CREATE INDEX IF NOT EXISTS security_audit_patient_time_idx
  ON security_audit_events (patient_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS security_audit_actor_time_idx
  ON security_audit_events (actor_type, actor_id, occurred_at DESC);

CREATE OR REPLACE FUNCTION prevent_security_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'security audit events are append-only';
END;
$$;

DROP TRIGGER IF EXISTS security_audit_events_immutable ON security_audit_events;
CREATE TRIGGER security_audit_events_immutable
  BEFORE UPDATE OR DELETE ON security_audit_events
  FOR EACH ROW EXECUTE FUNCTION prevent_security_audit_mutation();

CREATE TABLE IF NOT EXISTS data_retention_policies (
  data_category VARCHAR(80) PRIMARY KEY,
  retention_rule TEXT NOT NULL,
  automatic_deletion_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  approved_by VARCHAR(120),
  approved_at TIMESTAMPTZ,
  reviewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT retention_approval_state CHECK (
    (approved_by IS NULL AND approved_at IS NULL)
    OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)
  )
);

INSERT INTO data_retention_policies (data_category, retention_rule)
VALUES
  ('patient_profile', 'Retain only for the care relationship and applicable professional/legal recordkeeping duties; define the exact period with the responsible professional and legal/privacy adviser before real patient use.'),
  ('treatment_records', 'Clinical record retention period must be confirmed against current professional rules and legal obligations before real patient use; do not automatically delete.'),
  ('questionnaire_answers', 'Retain only as part of the applicable clinical record and according to an approved clinical/legal schedule; do not automatically delete.'),
  ('patient_questionnaire_clinical_reviews', 'Retain as part of the clinical record according to the approved legal retention schedule; append-only in the normal application flow and never automatically delete in this demonstration.'),
  ('patient_auxiliary_account_data', 'Deactivate access when no longer needed; delete or irreversibly anonymize non-required auxiliary account data only under an approved procedure, without deleting the clinical record.'),
  ('prospective_patient_intake', 'Project decision: retain initial contact data for up to 6 months after the purpose ends when no care relationship is established; this is a clinic-selected operational proposal, not a legal opinion, and requires legal/privacy approval before real use.'),
  ('authentication_sessions', 'Delete expired session tokens; invalidate sessions immediately after logout, account disablement, or physician-directed password reset.'),
  ('security_audit_events', 'Retain only for a documented security/accountability purpose and a period approved by the controller; the physician-provided document proposes 5 years, subject to legal review. Do not include passwords, tokens, answer payloads, or unnecessary identifiers.'),
  ('backup_copies', 'The physician-provided document proposes daily copies for 30 days and monthly copies for 12 months. Local encrypted backup tooling is available, but provider storage, key custody, scheduled execution, and production restore testing remain unconfigured; legal/privacy approval is pending.')
ON CONFLICT (data_category) DO NOTHING;

UPDATE data_retention_policies
SET retention_rule = 'Project decision: retain initial contact data for up to 6 months after the purpose ends when no care relationship is established; this is a clinic-selected operational proposal, not a legal opinion, and requires legal/privacy approval before real use.',
    reviewed_at = NOW()
WHERE data_category = 'prospective_patient_intake'
  AND approved_by IS NULL;

UPDATE data_retention_policies
SET retention_rule = 'The physician-provided document proposes daily copies for 30 days and monthly copies for 12 months. Local encrypted backup tooling is available, but provider storage, key custody, scheduled execution, and production restore testing remain unconfigured; legal/privacy approval is pending.',
    reviewed_at = NOW()
WHERE data_category = 'backup_copies'
  AND approved_by IS NULL;

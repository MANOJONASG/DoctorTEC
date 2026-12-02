CREATE TABLE IF NOT EXISTS users(
 id SERIAL PRIMARY KEY, role TEXT NOT NULL CHECK(role IN('patient','secretary','doctor','admin')),
 name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
 cpf TEXT, phone TEXT, status TEXT NOT NULL DEFAULT 'active' CHECK(status IN('active','deleted')),
 profile JSONB NOT NULL DEFAULT '{}', health_data_enc TEXT, token_version INT NOT NULL DEFAULT 0, consent_at TIMESTAMPTZ, account_deleted_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT now());
ALTER TABLE users ADD COLUMN IF NOT EXISTS health_data_enc TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS account_deleted_at TIMESTAMPTZ;
UPDATE users SET account_deleted_at=COALESCE(account_deleted_at,created_at,now()),cpf=NULL,phone=NULL
 WHERE role='patient' AND status='suspended' AND name='Paciente anonimizado'
 AND email LIKE 'anon-%@deleted.invalid' AND left(username,5)='anon_';
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_status_check;
UPDATE users SET status='deleted' WHERE account_deleted_at IS NOT NULL;
UPDATE users SET status=CASE WHEN account_deleted_at IS NOT NULL THEN 'deleted' ELSE 'active' END
 WHERE status IN('pending','suspended');
ALTER TABLE users ADD CONSTRAINT users_status_check CHECK(status IN('active','deleted'));
CREATE TABLE IF NOT EXISTS account_deletions(
 id BIGSERIAL PRIMARY KEY, account_user_id INT NOT NULL UNIQUE, role TEXT NOT NULL CHECK(role IN('patient','secretary','doctor')),
 deleted_at TIMESTAMPTZ NOT NULL DEFAULT now());
INSERT INTO account_deletions(account_user_id,role,deleted_at)
 SELECT id,role,account_deleted_at FROM users WHERE account_deleted_at IS NOT NULL
 ON CONFLICT(account_user_id) DO NOTHING;
DROP INDEX IF EXISTS users_cpf_uq;
DROP INDEX IF EXISTS users_cpf_role_uq;
CREATE UNIQUE INDEX users_cpf_role_uq ON users(cpf,role) WHERE cpf IS NOT NULL AND account_deleted_at IS NULL;
CREATE TABLE IF NOT EXISTS doctors(user_id INT PRIMARY KEY REFERENCES users(id), crm TEXT NOT NULL, uf CHAR(2) NOT NULL,
 specialty TEXT NOT NULL, unit TEXT, bio TEXT, crm_validated BOOLEAN DEFAULT false,
 available_slots JSONB NOT NULL DEFAULT '["08:00","09:00","10:00","11:00","14:00","15:00","16:00","17:00"]',
 available_days SMALLINT[] NOT NULL DEFAULT '{1,2,3,4,5}',
 UNIQUE(crm,uf));
ALTER TABLE doctors ADD COLUMN IF NOT EXISTS available_slots JSONB NOT NULL DEFAULT '["08:00","09:00","10:00","11:00","14:00","15:00","16:00","17:00"]';
ALTER TABLE doctors ADD COLUMN IF NOT EXISTS available_days SMALLINT[] NOT NULL DEFAULT '{1,2,3,4,5}';
CREATE TABLE IF NOT EXISTS appointments(id SERIAL PRIMARY KEY, patient_id INT NOT NULL REFERENCES users(id),
 doctor_id INT REFERENCES users(id), starts_at TIMESTAMPTZ NOT NULL,
 status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN('scheduled','confirmed','cancelled','done','missed')),
 created_at TIMESTAMPTZ DEFAULT now());
ALTER TABLE appointments ALTER COLUMN doctor_id DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS appt_doctor_uq ON appointments(doctor_id,starts_at) WHERE status<>'cancelled';
CREATE UNIQUE INDEX IF NOT EXISTS appt_patient_uq ON appointments(patient_id,starts_at) WHERE status<>'cancelled';
CREATE TABLE IF NOT EXISTS vaccines(id SERIAL PRIMARY KEY, name TEXT UNIQUE NOT NULL, category TEXT, info TEXT, is_demo BOOLEAN DEFAULT false);
CREATE TABLE IF NOT EXISTS vaccine_schedule_sync(
 id INT PRIMARY KEY DEFAULT 1 CHECK(id=1), checked_at TIMESTAMPTZ, updated_at TIMESTAMPTZ,
 sources JSONB NOT NULL DEFAULT '[]', last_error TEXT);
CREATE TABLE IF NOT EXISTS vaccinations(id SERIAL PRIMARY KEY, patient_id INT NOT NULL REFERENCES users(id),
 vaccine_id INT NOT NULL REFERENCES vaccines(id), dose TEXT, lot TEXT, manufacturer TEXT,
 applied_at DATE, unit TEXT, applied_by INT REFERENCES users(id), next_due DATE, clinical_data_enc TEXT,
 UNIQUE(patient_id,vaccine_id,dose));
ALTER TABLE vaccinations ADD COLUMN IF NOT EXISTS clinical_data_enc TEXT;
ALTER TABLE vaccinations ALTER COLUMN dose DROP NOT NULL;
ALTER TABLE vaccinations ALTER COLUMN lot DROP NOT NULL;
ALTER TABLE vaccinations ALTER COLUMN applied_at DROP NOT NULL;
CREATE TABLE IF NOT EXISTS symptoms(id SERIAL PRIMARY KEY, patient_id INT NOT NULL REFERENCES users(id), data JSONB, data_enc TEXT, created_at TIMESTAMPTZ DEFAULT now());
ALTER TABLE symptoms ADD COLUMN IF NOT EXISTS data_enc TEXT;
ALTER TABLE symptoms ALTER COLUMN data DROP NOT NULL;
CREATE TABLE IF NOT EXISTS records(id SERIAL PRIMARY KEY, patient_id INT NOT NULL REFERENCES users(id), doctor_id INT REFERENCES users(id),
 notes TEXT, diagnosis TEXT, procedures TEXT, clinical_data_enc TEXT, created_at TIMESTAMPTZ DEFAULT now());
ALTER TABLE records ALTER COLUMN doctor_id DROP NOT NULL;
ALTER TABLE records ADD COLUMN IF NOT EXISTS clinical_data_enc TEXT;
CREATE TABLE IF NOT EXISTS prescriptions(id SERIAL PRIMARY KEY, record_id INT NOT NULL REFERENCES records(id), medication TEXT NOT NULL,
 dosage TEXT, frequency TEXT, duration TEXT, instructions TEXT);
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS data_enc TEXT;
ALTER TABLE prescriptions ALTER COLUMN medication DROP NOT NULL;
CREATE TABLE IF NOT EXISTS contact_requests(id SERIAL PRIMARY KEY, protocol TEXT UNIQUE NOT NULL, user_id INT REFERENCES users(id),
 name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT, user_type TEXT, category TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'Aberto', created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS contact_messages(id SERIAL PRIMARY KEY, request_id INT NOT NULL REFERENCES contact_requests(id), author_id INT REFERENCES users(id), body TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS contact_attachments(
 id SERIAL PRIMARY KEY, request_id INT NOT NULL REFERENCES contact_requests(id) ON DELETE CASCADE,
 filename TEXT NOT NULL, mime_type TEXT NOT NULL, size_bytes INT NOT NULL, content_enc TEXT NOT NULL,
 created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS password_resets(
 id SERIAL PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 token_hash TEXT NOT NULL UNIQUE, expires_at TIMESTAMPTZ NOT NULL, used_at TIMESTAMPTZ);
CREATE TABLE IF NOT EXISTS notifications(id SERIAL PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id), text TEXT NOT NULL, read BOOLEAN DEFAULT false, created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS staff_messages(id SERIAL PRIMARY KEY, from_id INT REFERENCES users(id), to_id INT REFERENCES users(id), body TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT now());
ALTER TABLE staff_messages ALTER COLUMN from_id DROP NOT NULL;
ALTER TABLE staff_messages ALTER COLUMN to_id DROP NOT NULL;
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log(id BIGSERIAL PRIMARY KEY, user_id INT, action TEXT NOT NULL, entity TEXT, entity_id TEXT, ip TEXT, created_at TIMESTAMPTZ DEFAULT now());
CREATE INDEX IF NOT EXISTS appt_patient_idx ON appointments(patient_id);
CREATE INDEX IF NOT EXISTS vacc_patient_idx ON vaccinations(patient_id);
CREATE INDEX IF NOT EXISTS audit_user_idx ON audit_log(user_id);

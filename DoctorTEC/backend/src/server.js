import 'dotenv/config';
import express from 'express'; import helmet from 'helmet'; import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit'; import bcrypt from 'bcryptjs'; import jwt from 'jsonwebtoken';
import multer from 'multer'; import crypto from 'crypto'; import { z } from 'zod'; import { q, pool } from './db.js';
import { decryptHealthData, encryptHealthData } from './crypto.js';
import { syncPniSchedule } from './pni.js';

const app = express(); const R = express.Router();
app.use(helmet()); app.use(express.json({ limit: '100kb' })); app.use(cookieParser());
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 3 },
  fileFilter: (_req, file, done) => ['application/pdf', 'image/png', 'image/jpeg'].includes(file.mimetype) ? done(null, true) : done(err(400, 'Anexe somente PDF, PNG ou JPEG')) });
const wrap = f => (req, res, next) => f(req, res, next).catch(next);
const audit = (req, action, entity, id) => q('INSERT INTO audit_log(user_id,action,entity,entity_id,ip) VALUES($1,$2,$3,$4,$5)', [req.user?.id ?? null, action, entity, String(id ?? ''), req.ip]);
const notify = (uid, text) => q('INSERT INTO notifications(user_id,text) VALUES($1,$2)', [uid, text]);
const err = (status, msg) => Object.assign(new Error(msg), { status });
const DEFAULT_SITE_CONTENT = {
  title: 'Saúde digital, acessível e segura',
  description: 'O DoctorTEC conecta pacientes, secretarias, médicos e administradores para agendar consultas, acompanhar vacinas e manter o histórico de saúde em um só lugar.',
  announcement: ''
};
const readSiteContent = async () => {
  const { rows } = await q("SELECT value FROM settings WHERE key='site_content'");
  return rows[0] ? { ...DEFAULT_SITE_CONTENT, ...JSON.parse(rows[0].value) } : DEFAULT_SITE_CONTENT;
};
const fieldLabels = { username: 'Nome de usuário' };
const parse = (schema, body) => { const r = schema.safeParse(body); if (!r.success) throw err(400, r.error.issues.map(i => `${fieldLabels[i.path.join('.')] || i.path.join('.')}: ${i.message}`).join('; ')); return r.data; };

// CSRF: cookie SameSite=Strict + cabeçalho customizado obrigatório em métodos que alteram dados
R.use((req, res, next) => (req.method === 'GET' || req.get('x-requested-with') === 'DoctorTEC') ? next() : res.status(403).json({ error: 'Requisição inválida' }));
R.use((req, res, next) => {
  const token = req.cookies.dt;
  if (!token) return next();
  let claims;
  try { claims = jwt.verify(token, process.env.JWT_SECRET); }
  catch (error) {
    if (['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(error.name)) return next();
    return next(error);
  }
  q('SELECT id,role,name,status,token_version,account_deleted_at FROM users WHERE id=$1', [claims.id]).then(({ rows }) => {
    if (rows[0]?.status === 'active' && !rows[0].account_deleted_at && claims.token_version === rows[0].token_version) req.user = rows[0];
    next();
  }).catch(next);
});
const need = (...roles) => (req, res, next) => !req.user ? res.status(401).json({ error: 'Faça login' }) : (roles.length && !roles.includes(req.user.role)) ? res.status(403).json({ error: 'Sem permissão' }) : next();

const strong = z.string().min(6, 'Senha com no mínimo 6 caracteres').regex(/[A-Za-z]/, 'Use letras').regex(/\d/, 'Use números');
const digitsOnly = value => String(value).replace(/\D/g, '');
const validCpf = value => {
  const cpf = digitsOnly(value);
  if (cpf.length !== 11 || /^(\d)\1+$/.test(cpf)) return false;
  for (let size = 9; size <= 10; size++) {
    let sum = 0;
    for (let i = 0; i < size; i++) sum += Number(cpf[i]) * (size + 1 - i);
    let digit = (sum * 10) % 11;
    if (digit === 10) digit = 0;
    if (digit !== Number(cpf[size])) return false;
  }
  return true;
};
const cpfSchema = z.string().transform(digitsOnly).refine(validCpf, 'CPF inválido');
const phoneSchema = z.string().transform(digitsOnly).refine(v => v.length >= 10 && v.length <= 11, 'Telefone celular inválido');
const base = { name: z.string().min(3), email: z.string().email(), username: z.string().min(3, 'deve ter pelo menos 3 caracteres').regex(/^[\w.-]+$/), password: strong, confirm: z.string(), cpf: cpfSchema, phone: phoneSchema };
const consent = z.literal(true, { error: 'Aceite os termos e consentimentos' });
const same = d => d.password === d.confirm;
const login = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20 });

async function createUser(d, role, status) {
  try {
    const { rows } = await q('INSERT INTO users(role,name,email,username,password_hash,cpf,phone,status,profile,consent_at) VALUES($1,$2,$3,lower($4),$5,$6,$7,$8,$9,now()) RETURNING id',
      [role, d.name, d.email.toLowerCase(), d.username, await bcrypt.hash(d.password, 12), d.cpf, d.phone, status, d.profile ?? {}]);
    return rows[0].id;
  } catch (e) {
    if (e.code === '23505') {
      const messages = {
        users_email_key: 'Este e-mail já está em uso. Use outro e-mail; o CPF pode ser o mesmo em outro perfil.',
        users_username_key: 'Este nome de usuário já está em uso. Escolha outro; o CPF pode ser o mesmo em outro perfil.',
        users_cpf_role_uq: 'Este CPF ainda está associado a uma conta ativa deste perfil. Se você já excluiu a conta anterior, tente novamente; se ela ainda estiver ativa, recupere o acesso ou exclua essa conta antes de se cadastrar de novo. O CPF pode ser usado em outro perfil.'
      };
      throw err(409, messages[e.constraint] || 'E-mail, nome de usuário ou CPF já cadastrado para este perfil');
    }
    throw e;
  }
}
R.post('/auth/register/patient', login, wrap(async (req, res) => {
  const d = parse(z.object({ ...base, consent }).refine(same, { message: 'Senhas diferentes', path: ['confirm'] }), req.body);
  const id = await createUser(d, 'patient', 'active'); await audit({ user: { id }, ip: req.ip }, 'register', 'patient', id); res.status(201).json({ ok: true });
}));
R.post('/auth/register/staff', login, wrap(async (req, res) => {
  const d = parse(z.object({ ...base, consent, role: z.enum(['secretary', 'doctor']), code: z.string().min(1), unit: z.string().min(2),
    crm: z.string().optional(), uf: z.string().length(2).optional(), specialty: z.string().optional(), bio: z.string().optional() }).refine(same, { message: 'Senhas diferentes', path: ['confirm'] })
    .refine(x => x.role !== 'doctor' || (x.crm && x.uf && x.specialty), { message: 'Médico: informe CRM, UF e especialidade' }), req.body);
  const { rows } = await q('SELECT value FROM settings WHERE key=$1', ['code_' + d.role]);
  if (!rows[0] || !(await bcrypt.compare(d.code.trim(), rows[0].value))) throw err(403, 'Código de autorização inválido. Confira maiúsculas/minúsculas e se não há espaços adicionais.');
  const id = await createUser({ ...d, profile: { unit: d.unit } }, d.role, 'active');
  if (d.role === 'doctor') await q('INSERT INTO doctors(user_id,crm,uf,specialty,unit,bio,crm_validated) VALUES($1,$2,$3,$4,$5,$6,true)', [id, d.crm, d.uf.toUpperCase(), d.specialty, d.unit, d.bio ?? '']);
  const admins = await q("SELECT id FROM users WHERE role='admin'");
  const notification = d.role === 'secretary' ? `Novo cadastro de secretário: ${d.name}` : `Novo cadastro de médico: ${d.name}`;
  for (const a of admins.rows) await notify(a.id, notification);
  res.status(201).json({ ok: true, message: d.role === 'secretary' ? 'Cadastro concluído. Faça login para acessar a área de secretaria.' : 'Cadastro concluído. Faça login para acessar a área médica.' });
}));
R.post('/auth/login', login, wrap(async (req, res) => {
  const d = parse(z.object({ login: z.string(), password: z.string() }), req.body);
  const { rows } = await q('SELECT * FROM users WHERE lower(email)=lower($1) OR username=lower($1)', [d.login]);
  const u = rows[0];
  if (!u || !(await bcrypt.compare(d.password, u.password_hash))) throw err(401, 'Credenciais inválidas');
  if (u.status !== 'active' || u.account_deleted_at) throw err(401, 'Credenciais inválidas');
  res.cookie('dt', jwt.sign({ id: u.id, token_version: u.token_version }, process.env.JWT_SECRET, { expiresIn: '8h' }), { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', maxAge: 8 * 3600e3 });
  await audit({ user: u, ip: req.ip }, 'login', 'user', u.id); res.json({ id: u.id, role: u.role, name: u.name });
}));
R.post('/auth/forgot-password', login, wrap(async (req, res) => {
  const { email } = parse(z.object({ email: z.string().email() }), req.body);
  if (!process.env.SMTP_HOST || !process.env.SMTP_FROM) throw err(503, 'Recuperação por e-mail indisponível: configure SMTP_HOST e SMTP_FROM');
  const { rows } = await q("SELECT id,email FROM users WHERE lower(email)=lower($1) AND status='active' AND account_deleted_at IS NULL", [email]);
  if (rows[0]) {
    const token = crypto.randomBytes(32).toString('base64url');
    await q('INSERT INTO password_resets(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval \'30 minutes\')', [rows[0].id, crypto.createHash('sha256').update(token).digest('hex')]);
    const nodemailer = await import('nodemailer');
    const mailer = nodemailer.default.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined });
    const link = `${process.env.FRONTEND_URL || 'http://localhost:5173'}?reset=${encodeURIComponent(token)}`;
    await mailer.sendMail({ from: process.env.SMTP_FROM, to: rows[0].email, subject: 'Recuperação de senha DoctorTEC',
      text: `Use este link para redefinir sua senha em até 30 minutos: ${link}` });
  }
  res.json({ message: 'Se o e-mail estiver cadastrado, enviaremos instruções para redefinir a senha.' });
}));
R.post('/auth/reset-password', login, wrap(async (req, res) => {
  const d = parse(z.object({ token: z.string().min(20), password: strong, confirm: z.string() }).refine(same, { message: 'Senhas diferentes', path: ['confirm'] }), req.body);
  const hash = crypto.createHash('sha256').update(d.token).digest('hex');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('UPDATE password_resets SET used_at=now() WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now() RETURNING user_id', [hash]);
    if (!rows[0]) throw err(400, 'Link inválido ou expirado');
    await client.query('UPDATE users SET password_hash=$1,token_version=token_version+1 WHERE id=$2', [await bcrypt.hash(d.password, 12), rows[0].user_id]);
    await client.query('UPDATE password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL', [rows[0].user_id]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK'); throw error;
  } finally { client.release(); }
  res.json({ message: 'Senha alterada. Faça login novamente.' });
}));
R.delete('/account', need('patient', 'doctor', 'secretary'), wrap(async (req, res) => {
  const client = await pool.connect();
  let patientAccount = false;
  try {
    await client.query('BEGIN');
    const account = await client.query('SELECT id,role,health_data_enc FROM users WHERE id=$1 FOR UPDATE', [req.user.id]);
    if (!account.rowCount) throw err(404, 'Conta não encontrada');

    patientAccount = account.rows[0].role === 'patient';
    await client.query('INSERT INTO account_deletions(account_user_id,role) VALUES($1,$2) ON CONFLICT(account_user_id) DO NOTHING',
      [req.user.id, account.rows[0].role]);
    if (patientAccount) {
      const decodedHealth = decryptHealthData(account.rows[0].health_data_enc) || {};
      const clinicalHealth = decodedHealth && typeof decodedHealth === 'object' && !Array.isArray(decodedHealth) ? { ...decodedHealth } : {};
      delete clinicalHealth.emergency_contacts;
      delete clinicalHealth.emergencyContacts;
      const pseudonym = crypto.randomUUID();
      const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12);
      await client.query(`UPDATE users SET name='Paciente anonimizado',email=$1,username=$2,password_hash=$3,
        cpf=NULL,phone=NULL,status='deleted',account_deleted_at=now(),profile='{}'::jsonb,health_data_enc=$4,
        consent_at=NULL,token_version=token_version+1 WHERE id=$5`,
      [`anon-${pseudonym}@deleted.invalid`, `anon_${pseudonym}`, passwordHash,
        Object.keys(clinicalHealth).length ? encryptHealthData(clinicalHealth) : null, req.user.id]);
      await client.query(`UPDATE appointments SET status='cancelled'
        WHERE patient_id=$1 AND status IN ('scheduled','confirmed')`, [req.user.id]);
    }

    await client.query('UPDATE records SET doctor_id=NULL WHERE doctor_id=$1', [req.user.id]);
    await client.query(`UPDATE appointments SET doctor_id=NULL,
      status=CASE WHEN status IN ('scheduled','confirmed') THEN 'cancelled' ELSE status END
      WHERE doctor_id=$1`, [req.user.id]);
    await client.query('UPDATE vaccinations SET applied_by=NULL WHERE applied_by=$1', [req.user.id]);
    await client.query('UPDATE staff_messages SET from_id=NULL WHERE from_id=$1', [req.user.id]);
    await client.query('UPDATE staff_messages SET to_id=NULL WHERE to_id=$1', [req.user.id]);
    await client.query('UPDATE contact_messages SET author_id=NULL WHERE author_id=$1', [req.user.id]);
    await client.query('DELETE FROM password_resets WHERE user_id=$1', [req.user.id]);
    await client.query('DELETE FROM contact_messages WHERE request_id IN (SELECT id FROM contact_requests WHERE user_id=$1)', [req.user.id]);
    await client.query('DELETE FROM contact_requests WHERE user_id=$1', [req.user.id]);
    await client.query('DELETE FROM notifications WHERE user_id=$1', [req.user.id]);
    await client.query("DELETE FROM audit_log WHERE user_id=$1 OR (entity='user' AND entity_id=$1::text)", [req.user.id]);
    await client.query('DELETE FROM doctors WHERE user_id=$1', [req.user.id]);
    if (!patientAccount) await client.query('DELETE FROM users WHERE id=$1', [req.user.id]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
  res.clearCookie('dt', { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production' });
  res.json({ message: `Dados cadastrais e de contato removidos e acesso encerrado. ${patientAccount
    ? 'O histórico clínico foi mantido sob um identificador interno pseudônimo. Você pode criar uma nova conta usando novamente seu CPF, e-mail e nome de usuário.'
    : 'Históricos de pacientes foram preservados sem identificação do profissional.'} Cópias criptografadas podem permanecer nos backups por até 14 dias.` });
}));
R.post('/auth/logout', (req, res) => { res.clearCookie('dt'); res.json({ ok: true }); });
R.get('/me', need(), (req, res) => res.json(req.user));
R.get('/profile', need(), wrap(async (req, res) => {
  const { rows } = await q('SELECT name,email,phone,profile,health_data_enc FROM users WHERE id=$1', [req.user.id]);
  const user = rows[0];
  const doctor = req.user.role === 'doctor' ? (await q('SELECT crm,uf,specialty,unit,bio,available_slots,available_days FROM doctors WHERE user_id=$1', [req.user.id])).rows[0] : null;
  const { health_data_enc, ...profile } = user;
  res.json({ ...profile, health: req.user.role === 'patient' ? decryptHealthData(health_data_enc) : null, doctor });
}));
R.patch('/profile', need(), wrap(async (req, res) => {
  const d = parse(z.object({
    name: z.string().min(3), email: z.string().email(), phone: phoneSchema,
    profile: z.object({ birth_date: z.string().optional(), gender: z.string().max(80).optional(), address: z.string().max(300).optional() }).default({}),
    health: z.object({ blood_type: z.string().max(5).optional(), allergies: z.string().max(2000).optional(), conditions: z.string().max(2000).optional(),
      medications: z.string().max(2000).optional(), emergency_contacts: z.array(z.object({ name: z.string().min(2), relationship: z.string().max(80), phone: phoneSchema })).max(5).default([]) }).optional(),
    doctor: z.object({
      specialty: z.string().min(2), unit: z.string().min(2), bio: z.string().max(2000),
      available_days: z.array(z.number().int().min(0).max(6)).min(1).max(7).refine(days => new Set(days).size === days.length, 'Dias de atendimento duplicados'),
      available_slots: z.array(z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)).min(1).max(24)
    }).optional()
  }), req.body);
  if (req.user.role === 'doctor' && !d.doctor) throw err(400, 'Informe os dados profissionais e os horários disponíveis');
  try {
    await q('UPDATE users SET name=$1,email=lower($2),phone=$3,profile=$4,health_data_enc=CASE WHEN $5::text IS NULL THEN health_data_enc ELSE $5 END WHERE id=$6',
      [d.name, d.email, d.phone, d.profile, req.user.role === 'patient' && d.health ? encryptHealthData(d.health) : null, req.user.id]);
    if (d.doctor && req.user.role === 'doctor') await q('UPDATE doctors SET specialty=$1,unit=$2,bio=$3,available_slots=$4,available_days=$5 WHERE user_id=$6',
      [d.doctor.specialty, d.doctor.unit, d.doctor.bio, JSON.stringify([...new Set(d.doctor.available_slots)].sort()), [...d.doctor.available_days].sort((a, b) => a - b), req.user.id]);
  } catch (e) { if (e.code === '23505') throw err(409, 'E-mail já cadastrado'); throw e; }
  await audit(req, 'update', 'profile', req.user.id);
  res.json({ ok: true });
}));
R.get('/site-content', wrap(async (_req, res) => res.json(await readSiteContent())));
R.get('/contact/channels', (_req, res) => res.json({ email: process.env.SUPPORT_EMAIL || '', whatsapp: process.env.WHATSAPP_NUMBER || '' }));
R.get('/notifications', need(), wrap(async (req, res) => res.json((await q('SELECT * FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 50', [req.user.id])).rows)));

R.get('/doctors', wrap(async (req, res) => res.json((await q(`SELECT u.id,u.name,d.specialty,d.unit,d.bio FROM doctors d JOIN users u ON u.id=d.user_id
  WHERE u.status='active' AND ($1::text IS NULL OR d.specialty ILIKE '%'||$1||'%') AND ($2::text IS NULL OR d.unit ILIKE '%'||$2||'%') ORDER BY u.name`,
  [req.query.specialty || null, req.query.unit || null])).rows)));
R.get('/specialties', wrap(async (_req, res) => res.json((await q(`SELECT DISTINCT specialty name FROM doctors d JOIN users u ON u.id=d.user_id WHERE u.status='active' ORDER BY name`)).rows)));
R.get('/units', wrap(async (_req, res) => res.json((await q(`SELECT DISTINCT unit name FROM doctors d JOIN users u ON u.id=d.user_id WHERE u.status='active' AND unit IS NOT NULL AND unit<>'' ORDER BY name`)).rows)));
R.get('/doctors/:id/slots', wrap(async (req, res) => {
  const date = parse(z.string().regex(/^\d{4}-\d{2}-\d{2}$/), req.query.date);
  const doctor = (await q(`SELECT available_slots,available_days FROM doctors d JOIN users u ON u.id=d.user_id WHERE d.user_id=$1 AND u.status='active'`, [req.params.id])).rows[0];
  if (!doctor) throw err(404, 'Médico não encontrado');
  if (!doctor.available_days.includes(new Date(`${date}T00:00:00Z`).getUTCDay())) return res.json([]);
  const taken = (await q(`SELECT to_char(starts_at AT TIME ZONE 'America/Sao_Paulo','HH24:MI') h FROM appointments WHERE doctor_id=$1 AND status<>'cancelled' AND (starts_at AT TIME ZONE 'America/Sao_Paulo')::date=$2`, [req.params.id, date])).rows.map(r => r.h);
  res.json(doctor.available_slots.filter(h => !taken.includes(h)));
}));

R.post('/appointments', need('patient', 'secretary'), wrap(async (req, res) => {
  const d = parse(z.object({ doctor_id: z.number(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), time: z.string().regex(/^\d{2}:\d{2}$/), patient_id: z.number().optional() }), req.body);
  const pid = req.user.role === 'patient' ? req.user.id : d.patient_id; if (!pid) throw err(400, 'Informe o paciente');
  const doctor = (await q(`SELECT d.available_slots,d.available_days FROM doctors d JOIN users u ON u.id=d.user_id WHERE d.user_id=$1 AND u.status='active'`, [d.doctor_id])).rows[0];
  if (!doctor) throw err(404, 'Médico não encontrado');
  const weekday = new Date(`${d.date}T00:00:00Z`).getUTCDay();
  if (!doctor.available_days.includes(weekday)) throw err(400, 'O médico não atende no dia da semana selecionado');
  if (!doctor.available_slots.includes(d.time)) throw err(400, 'Horário não disponível para este médico');
  const when = new Date(`${d.date}T${d.time}:00-03:00`); if (when < new Date()) throw err(400, 'Data no passado');
  try {
    const { rows } = await q('INSERT INTO appointments(patient_id,doctor_id,starts_at) VALUES($1,$2,$3) RETURNING id', [pid, d.doctor_id, when]);
    await notify(pid, `Consulta agendada para ${d.date} às ${d.time}`); await notify(d.doctor_id, `Novo atendimento em ${d.date} às ${d.time}`);
    await audit(req, 'create', 'appointment', rows[0].id); res.status(201).json({ id: rows[0].id });
  } catch (e) { if (e.code === '23505') throw err(409, 'Horário indisponível ou consulta duplicada'); throw e; }
}));
R.get('/appointments', need(), wrap(async (req, res) => {
  const f = { patient: 'a.patient_id=$1', doctor: 'a.doctor_id=$1', secretary: 'true', admin: 'true' }[req.user.role];
  const { rows } = await q(`SELECT a.id,a.status,a.starts_at,p.name patient,a.patient_id,
    COALESCE(d.name,'Profissional removido') doctor,doc.specialty
    FROM appointments a JOIN users p ON p.id=a.patient_id
    LEFT JOIN users d ON d.id=a.doctor_id LEFT JOIN doctors doc ON doc.user_id=d.id
    WHERE ${f} ORDER BY a.starts_at DESC LIMIT 200`, f.includes('$1') ? [req.user.id] : []);
  res.json(rows);
}));
R.patch('/appointments/:id', need(), wrap(async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['cancelled', 'confirmed', 'done', 'missed']) }), req.body);
  const allowed = { patient: ['cancelled'], secretary: ['cancelled', 'confirmed', 'missed'], doctor: ['done', 'cancelled'], admin: ['cancelled', 'confirmed', 'done', 'missed'] }[req.user.role];
  if (!allowed.includes(status)) throw err(403, 'Sem permissão');
  const scope = req.user.role === 'patient' ? 'AND patient_id=$3' : req.user.role === 'doctor' ? 'AND doctor_id=$3' : 'AND $3::int IS NOT NULL';
  const { rows } = await q(`UPDATE appointments SET status=$1 WHERE id=$2 ${scope} RETURNING patient_id,doctor_id`, [status, req.params.id, req.user.id]);
  if (!rows[0]) throw err(404, 'Consulta não encontrada');
  await notify(rows[0].patient_id, `Sua consulta foi atualizada: ${status}`);
  if (rows[0].doctor_id) await notify(rows[0].doctor_id, `Agenda alterada: ${status}`);
  await audit(req, 'status:' + status, 'appointment', req.params.id); res.json({ ok: true });
}));

R.get('/vaccines', wrap(async (req, res) => res.json((await q('SELECT * FROM vaccines WHERE ($1::text IS NULL OR category=$1) ORDER BY name', [req.query.category || null])).rows)));
R.get('/vaccine-schedule', wrap(async (_req, res) => {
  const { rows } = await q('SELECT checked_at,updated_at,sources,last_error FROM vaccine_schedule_sync WHERE id=1');
  res.json({ source: 'Ministério da Saúde — PNI', url: 'https://www.gov.br/saude/pt-br/vacinacao/calendario', ...rows[0] });
}));
R.get('/vaccinations', need('patient', 'secretary', 'doctor'), wrap(async (req, res) => {
  const pid = req.user.role === 'patient' ? req.user.id : parse(z.coerce.number(), req.query.patient_id);
  const { rows } = await q(`SELECT v.name,v.category,x.clinical_data_enc,x.dose,x.lot,x.manufacturer,x.applied_at,x.unit,x.next_due,
    COALESCE(u.name,'Profissional removido') applied_by,
    CASE WHEN x.clinical_data_enc IS NULL AND x.next_due IS NOT NULL AND x.next_due<current_date THEN 'Atrasada' WHEN x.clinical_data_enc IS NULL AND x.next_due IS NOT NULL THEN 'Pendente' ELSE 'Realizada' END situation
    FROM vaccinations x JOIN vaccines v ON v.id=x.vaccine_id LEFT JOIN users u ON u.id=x.applied_by WHERE x.patient_id=$1
    AND ($2::text IS NULL OR v.name ILIKE '%'||$2||'%') AND ($3::text IS NULL OR v.category=$3) ORDER BY x.id DESC`,
    [pid, req.query.name || null, req.query.category || null]);
  const result = rows.map(row => {
    const clinical = row.clinical_data_enc ? decryptHealthData(row.clinical_data_enc) : {
      dose: row.dose, lot: row.lot, manufacturer: row.manufacturer, applied_at: row.applied_at, unit: row.unit, next_due: row.next_due
    };
    const due = clinical.next_due ? new Date(`${clinical.next_due}T00:00:00`) : null;
    return { ...row, ...clinical, clinical_data_enc: undefined,
      situation: due ? due < new Date(new Date().toDateString()) ? 'Atrasada' : 'Pendente' : row.situation };
  }).filter(row => !req.query.since || row.applied_at >= req.query.since)
    .filter(row => !req.query.unit || row.unit?.toLowerCase().includes(String(req.query.unit).toLowerCase()));
  await audit(req, 'read', 'vaccinations', pid); res.json(result);
}));
R.post('/vaccinations', need('secretary', 'doctor'), wrap(async (req, res) => {
  const d = parse(z.object({
    patient_id: z.number(), vaccine_id: z.number().optional(), vaccine_name: z.string().trim().min(2).optional(),
    dose: z.string().min(1), lot: z.string().min(1), manufacturer: z.string().min(1), applied_at: z.string(),
    unit: z.string().min(1), next_due: z.string().optional()
  }).refine(value => (value.vaccine_id !== undefined) !== Boolean(value.vaccine_name), { message: 'Informe uma única vacina cadastrada oficialmente', path: ['vaccine_name'] }), req.body);
  const vaccine = d.vaccine_id
    ? (await q('SELECT id,is_demo FROM vaccines WHERE id=$1', [d.vaccine_id])).rows[0]
    : (await q('SELECT id,is_demo FROM vaccines WHERE lower(name)=lower($1)', [d.vaccine_name])).rows[0];
  if (!vaccine) throw err(404, d.vaccine_name
    ? 'Vacina não encontrada no catálogo oficial. Peça ao administrador para cadastrá-la após confirmar a fonte oficial.'
    : 'Vacina não encontrada');
  if (vaccine.is_demo) throw err(400, 'Vacinas de demonstração não podem ser registradas como vacinação real');
  const vaccineId = vaccine.id;
  const client = await pool.connect();
  let vaccinationId;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1,$2)', [d.patient_id, vaccineId]);
    const previous = (await client.query('SELECT dose,clinical_data_enc FROM vaccinations WHERE patient_id=$1 AND vaccine_id=$2', [d.patient_id, vaccineId])).rows;
    if (previous.some(row => String(row.clinical_data_enc ? decryptHealthData(row.clinical_data_enc).dose : row.dose).trim().toLowerCase() === d.dose.trim().toLowerCase())) throw err(409, 'Dose já registrada');
    const { rows } = await client.query('INSERT INTO vaccinations(patient_id,vaccine_id,applied_by,clinical_data_enc) VALUES($1,$2,$3,$4) RETURNING id',
      [d.patient_id, vaccineId, req.user.id, encryptHealthData({ dose: d.dose, lot: d.lot, manufacturer: d.manufacturer, applied_at: d.applied_at, unit: d.unit, next_due: d.next_due || null })]);
    vaccinationId = rows[0].id;
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    if (e.code === '23505') throw err(409, 'Dose já registrada');
    throw e;
  } finally { client.release(); }
  await notify(d.patient_id, 'Nova vacina registrada na sua carteira'); await audit(req, 'create', 'vaccination', vaccinationId); res.status(201).json({ id: vaccinationId });
}));
R.get('/patients', need('secretary', 'doctor', 'admin'), wrap(async (req, res) => res.json((await q(`SELECT id,name,cpf,phone,email,status FROM users WHERE role='patient' AND status='active' AND ($1::text IS NULL OR name ILIKE '%'||$1||'%') ORDER BY name LIMIT 100`, [req.query.s || null])).rows)));

R.post('/symptoms', need('patient'), wrap(async (req, res) => {
  const d = parse(z.object({ type: z.string().min(2), location: z.string().optional(), since: z.string().optional(), intensity: z.number().min(0).max(10), frequency: z.string().optional(), associated: z.string().optional(), notes: z.string().max(2000).optional() }), req.body);
  await q('INSERT INTO symptoms(patient_id,data_enc) VALUES($1,$2)', [req.user.id, encryptHealthData(d)]); await audit(req, 'create', 'symptoms', req.user.id); res.status(201).json({ ok: true });
}));
const linked = async (doc, pid) => (await q(`SELECT 1 FROM appointments WHERE doctor_id=$1 AND patient_id=$2 AND status<>'cancelled' LIMIT 1`, [doc, pid])).rowCount > 0;
R.get('/records/:pid', need('doctor'), wrap(async (req, res) => {
  if (!(await linked(req.user.id, req.params.pid))) throw err(403, 'Sem vínculo de atendimento com este paciente');
  const recs = (await q(`SELECT r.id,r.clinical_data_enc,r.notes,r.diagnosis,r.procedures,r.created_at,
    COALESCE(u.name,'Profissional removido') doctor FROM records r LEFT JOIN users u ON u.id=r.doctor_id
    WHERE r.patient_id=$1 ORDER BY r.id DESC`, [req.params.pid])).rows;
  const prescriptions = (await q(`SELECT p.id,p.record_id,p.data_enc,p.medication,p.dosage,p.frequency,p.duration,p.instructions FROM prescriptions p JOIN records r ON r.id=p.record_id WHERE r.patient_id=$1 ORDER BY p.id`, [req.params.pid])).rows;
  const symptoms = (await q('SELECT data_enc,data,created_at FROM symptoms WHERE patient_id=$1 ORDER BY id DESC LIMIT 10', [req.params.pid])).rows
    .map(row => ({ data: row.data_enc ? decryptHealthData(row.data_enc) : row.data, created_at: row.created_at }));
  const result = recs.map(row => ({ ...row, ...(row.clinical_data_enc ? decryptHealthData(row.clinical_data_enc) : {}),
    clinical_data_enc: undefined, prescriptions: prescriptions.filter(p => p.record_id === row.id).map(p => ({
      id: p.id, ...(p.data_enc ? decryptHealthData(p.data_enc) : { medication: p.medication, dosage: p.dosage, frequency: p.frequency, duration: p.duration, instructions: p.instructions })
    })) }));
  await audit(req, 'read', 'records', req.params.pid); res.json({ records: result, symptoms });
}));
R.post('/records', need('doctor'), wrap(async (req, res) => {
  const d = parse(z.object({ patient_id: z.number(), notes: z.string().min(1), diagnosis: z.string().optional(), procedures: z.string().optional(),
    prescriptions: z.array(z.object({ medication: z.string().min(1), dosage: z.string(), frequency: z.string(), duration: z.string(), instructions: z.string().optional() })).default([]) }), req.body);
  if (!(await linked(req.user.id, d.patient_id))) throw err(403, 'Sem vínculo de atendimento com este paciente');
  const { rows } = await q('INSERT INTO records(patient_id,doctor_id,clinical_data_enc) VALUES($1,$2,$3) RETURNING id',
    [d.patient_id, req.user.id, encryptHealthData({ notes: d.notes, diagnosis: d.diagnosis, procedures: d.procedures })]);
  for (const p of d.prescriptions) await q('INSERT INTO prescriptions(record_id,data_enc) VALUES($1,$2)', [rows[0].id, encryptHealthData(p)]);
  await audit(req, 'create', 'record', rows[0].id); res.status(201).json({ id: rows[0].id });
}));
R.post('/staff-messages', need('secretary', 'doctor'), wrap(async (req, res) => {
  const d = parse(z.object({ to_id: z.number(), body: z.string().min(1).max(1000) }), req.body);
  await q('INSERT INTO staff_messages(from_id,to_id,body) VALUES($1,$2,$3)', [req.user.id, d.to_id, d.body]); await notify(d.to_id, `Mensagem de ${req.user.name}`); res.status(201).json({ ok: true });
}));
R.get('/staff-messages', need('secretary', 'doctor'), wrap(async (req, res) => res.json((await q(`SELECT m.*,COALESCE(u.name,'Conta excluída') from_name
  FROM staff_messages m LEFT JOIN users u ON u.id=m.from_id
  WHERE to_id=$1 OR from_id=$1 ORDER BY m.id DESC LIMIT 50`, [req.user.id])).rows)));

R.post('/contact', rateLimit({ windowMs: 60e3, limit: 5 }), upload.array('attachments', 3), wrap(async (req, res) => {
  const d = parse(z.object({ name: z.string().min(3), email: z.string().email(), phone: z.string().optional(), user_type: z.string().optional(), category: z.string().min(2), subject: z.string().min(3), body: z.string().min(10).max(3000) }), req.body);
  if (/\b(diagn[oó]stico|prontu[aá]rio|receita|exame)\b/i.test(d.body)) throw err(400, 'Não envie informações clínicas por este formulário. Use os canais autenticados do seu painel.');
  const protocol = 'DT' + new Date().getFullYear() + crypto.randomInt(100000, 999999);
  let uid = null; try { uid = jwt.verify(req.cookies.dt, process.env.JWT_SECRET).id; } catch {}
  const files = req.files || [];
  for (const file of files) {
    const valid = file.mimetype === 'application/pdf' ? file.buffer.subarray(0, 5).toString() === '%PDF-' :
      file.mimetype === 'image/png' ? file.buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) :
        file.buffer[0] === 0xff && file.buffer[1] === 0xd8 && file.buffer[2] === 0xff;
    if (!valid) throw err(400, 'O conteúdo do anexo não corresponde ao formato informado');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const request = await client.query('INSERT INTO contact_requests(protocol,user_id,name,email,phone,user_type,category,subject,body) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id',
      [protocol, uid, d.name, d.email, d.phone, d.user_type, d.category, d.subject, d.body]);
    for (const file of files) await client.query('INSERT INTO contact_attachments(request_id,filename,mime_type,size_bytes,content_enc) VALUES($1,$2,$3,$4,$5)',
      [request.rows[0].id, crypto.randomUUID(), file.mimetype, file.size,
        encryptHealthData({ name: file.originalname, mime_type: file.mimetype, content: file.buffer.toString('base64') })]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK'); throw error;
  } finally { client.release(); }
  res.status(201).json({ protocol });
}));
R.get('/contact', need(), wrap(async (req, res) => {
  const adm = req.user.role === 'admin';
  res.json((await q(`SELECT c.*, (SELECT count(*) FROM contact_attachments a WHERE a.request_id=c.id) attachment_count FROM contact_requests c WHERE ${adm ? 'true' : 'user_id=$1'} AND ($${adm ? 1 : 2}::text IS NULL OR status=$${adm ? 1 : 2}) ORDER BY id DESC LIMIT 100`, adm ? [req.query.status || null] : [req.user.id, req.query.status || null])).rows);
}));
const ownReq = async (req) => { const { rows } = await q('SELECT user_id FROM contact_requests WHERE id=$1', [req.params.id]); if (!rows[0] || (req.user.role !== 'admin' && rows[0].user_id !== req.user.id)) throw err(404, 'Solicitação não encontrada'); return rows[0]; };
R.get('/contact/:id/attachments', need(), wrap(async (req, res) => {
  await ownReq(req);
  res.json((await q('SELECT id,filename,mime_type,size_bytes,created_at FROM contact_attachments WHERE request_id=$1 ORDER BY id', [req.params.id])).rows);
}));
R.get('/contact/:id/attachments/:attachmentId', need(), wrap(async (req, res) => {
  await ownReq(req);
  const { rows } = await q('SELECT content_enc FROM contact_attachments WHERE id=$1 AND request_id=$2', [req.params.attachmentId, req.params.id]);
  if (!rows[0]) throw err(404, 'Anexo não encontrado');
  const file = decryptHealthData(rows[0].content_enc);
  res.setHeader('Content-Type', file.mime_type);
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.name)}"`);
  res.send(Buffer.from(file.content, 'base64'));
}));
R.post('/contact/:id/messages', need(), wrap(async (req, res) => {
  const { body } = parse(z.object({ body: z.string().min(1).max(3000) }), req.body); const r = await ownReq(req);
  await q('INSERT INTO contact_messages(request_id,author_id,body) VALUES($1,$2,$3)', [req.params.id, req.user.id, body]);
  if (req.user.role === 'admin' && r.user_id) await notify(r.user_id, 'Sua solicitação na Central de Contato recebeu resposta');
  res.status(201).json({ ok: true });
}));
R.get('/contact/:id/messages', need(), wrap(async (req, res) => { await ownReq(req); res.json((await q('SELECT m.*,u.name author FROM contact_messages m LEFT JOIN users u ON u.id=m.author_id WHERE request_id=$1 ORDER BY m.id', [req.params.id])).rows); }));

R.post('/admin/admins', need('admin'), wrap(async (req, res) => {
  const d = parse(z.object(base).refine(same, { message: 'Senhas diferentes', path: ['confirm'] }), req.body);
  const id = await createUser(d, 'admin', 'active'); await audit(req, 'create', 'admin', id); res.status(201).json({ id });
}));
R.get('/admin/accounts', need('admin'), wrap(async (_req, res) => res.json((await q(`SELECT id,name,email,username,role,created_at
  FROM users WHERE status='active' AND account_deleted_at IS NULL ORDER BY created_at DESC LIMIT 500`)).rows)));
R.get('/admin/deletions', need('admin'), wrap(async (_req, res) => res.json((await q(`SELECT account_user_id id,role,deleted_at
  FROM account_deletions ORDER BY deleted_at DESC LIMIT 500`)).rows)));
R.get('/admin/site-content', need('admin'), wrap(async (_req, res) => res.json(await readSiteContent())));
R.put('/admin/site-content', need('admin'), wrap(async (req, res) => {
  const content = parse(z.object({
    title: z.string().trim().min(5).max(100),
    description: z.string().trim().min(10).max(600),
    announcement: z.string().trim().max(400)
  }), req.body);
  await q(`INSERT INTO settings(key,value) VALUES('site_content',$1)
    ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(content)]);
  await audit(req, 'update', 'site-content', 'homepage');
  res.json({ ok: true, message: 'Conteúdo da página inicial atualizado.' });
}));
R.post('/admin/notifications', need('admin'), wrap(async (req, res) => {
  const data = parse(z.object({
    text: z.string().trim().min(3).max(500),
    role: z.enum(['all','patient','doctor','secretary','admin']).default('all')
  }), req.body);
  const result = await q(`INSERT INTO notifications(user_id,text)
    SELECT id,$1 FROM users
    WHERE status='active' AND account_deleted_at IS NULL AND ($2='all' OR role=$2)`,
  [data.text, data.role]);
  await audit(req, 'broadcast', 'notification', data.role);
  res.status(201).json({ message: `Notificação enviada para ${result.rowCount} conta(s).` });
}));
R.post('/admin/codes', need('admin'), wrap(async (req, res) => {
  const d = parse(z.object({ role: z.enum(['secretary', 'doctor']), code: z.string().min(6), currentPassword: z.string().min(1) }), req.body);
  const { rows } = await q("SELECT password_hash FROM users WHERE id=$1 AND role='admin' AND status='active' AND account_deleted_at IS NULL", [req.user.id]);
  if (!rows[0] || !(await bcrypt.compare(d.currentPassword, rows[0].password_hash))) throw err(403, 'Senha atual do administrador incorreta.');
  await q('INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=$2', ['code_' + d.role, await bcrypt.hash(d.code, 12)]);
  await audit(req, 'update-code', 'settings', d.role); res.json({ ok: true });
}));
R.post('/admin/vaccines', need('admin'), wrap(async (req, res) => {
  const d = parse(z.object({ name: z.string().min(2).max(120), category: z.string().min(2).max(80), info: z.string().max(1000).optional() }), req.body);
  try {
    const { rows } = await q('INSERT INTO vaccines(name,category,info,is_demo) VALUES($1,$2,$3,false) RETURNING id', [d.name, d.category, d.info || '']);
    await audit(req, 'create', 'official-vaccine', rows[0].id); res.status(201).json({ id: rows[0].id });
  } catch (e) { if (e.code === '23505') throw err(409, 'Vacina já cadastrada'); throw e; }
}));
R.get('/admin/stats', need('admin'), wrap(async (req, res) => {
  const c = async (sql) => +(await q(sql)).rows[0].n;
  const due = (await q('SELECT clinical_data_enc,next_due FROM vaccinations')).rows;
  const today = new Date().toISOString().slice(0, 10);
  const pendingVaccines = due.filter(row => {
    const nextDue = row.clinical_data_enc ? decryptHealthData(row.clinical_data_enc)?.next_due : row.next_due;
    return nextDue && nextDue >= today;
  }).length;
  res.json({ pacientes: await c("SELECT count(*) n FROM users WHERE role='patient' AND status='active'"), medicos: await c("SELECT count(*) n FROM users WHERE role='doctor' AND status='active'"), secretarios: await c("SELECT count(*) n FROM users WHERE role='secretary' AND status='active'"),
    consultas_realizadas: await c("SELECT count(*) n FROM appointments WHERE status='done'"), consultas_agendadas: await c("SELECT count(*) n FROM appointments WHERE status IN('scheduled','confirmed')"), consultas_canceladas: await c("SELECT count(*) n FROM appointments WHERE status='cancelled'"),
    vacinas_aplicadas: await c('SELECT count(*) n FROM vaccinations'), vacinas_pendentes: pendingVaccines, solicitacoes_abertas: await c("SELECT count(*) n FROM contact_requests WHERE status<>'Encerrado'") });
}));
R.patch('/admin/contact/:id', need('admin'), wrap(async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['Aberto', 'Em análise', 'Em atendimento', 'Aguardando resposta', 'Resolvido', 'Encerrado']) }), req.body);
  await q('UPDATE contact_requests SET status=$1 WHERE id=$2', [status, req.params.id]); await audit(req, 'status', 'contact', req.params.id); res.json({ ok: true });
}));
R.get('/admin/audit', need('admin'), wrap(async (req, res) => res.json((await q('SELECT a.*,u.name FROM audit_log a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 200')).rows)));

app.use('/api', R);
app.use((e, req, res, next) => {
  const uploadError = e instanceof multer.MulterError;
  const status = e.status || (uploadError ? e.code === 'LIMIT_FILE_SIZE' ? 413 : 400 : 500);
  const message = e.status ? e.message : uploadError ? e.code === 'LIMIT_FILE_SIZE' ? 'O anexo excede o limite de 5 MB' : 'Anexo inválido' : 'Erro interno';
  if (status === 500) console.error(e);
  res.status(status).json({ error: message });
});
app.listen(process.env.PORT || 3001, () => console.log('API DoctorTEC rodando'));
setTimeout(async () => {
  try {
    await q("UPDATE doctors SET crm_validated=true");
  } catch (error) {
    console.error('Falha ao atualizar cadastros médicos existentes:', error);
  }
}, 1000);
setTimeout(() => syncPniSchedule().catch(e => console.error('Falha ao verificar fontes oficiais do PNI:', e)), 2000);
setInterval(() => syncPniSchedule().catch(e => console.error('Falha ao verificar fontes oficiais do PNI:', e)), 24 * 60 * 60 * 1000).unref();

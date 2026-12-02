import bcrypt from 'bcryptjs'; import { q, pool } from './db.js';
const e = process.env;
for (const [k, v] of [['code_secretary', e.SECRETARY_CODE], ['code_doctor', e.DOCTOR_CODE]])
  await q('INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT DO NOTHING', [k, await bcrypt.hash(v, 12)]);
await q(`INSERT INTO users(role,name,email,username,password_hash,consent_at) VALUES('admin','Administrador',$1,'admin',$2,now()) ON CONFLICT DO NOTHING`,
  [e.ADMIN_EMAIL, await bcrypt.hash(e.ADMIN_PASSWORD, 12)]);
// DEMONSTRAÇÃO: lista de exemplo, NÃO substitui o calendário oficial (PNI)
for (const [n, c] of [['BCG', 'Infantil'], ['Hepatite B', 'Infantil'], ['Influenza', 'Anual'], ['Tríplice viral', 'Infantil'], ['dT (difteria e tétano)', 'Adulto'], ['COVID-19', 'Reforço']])
  await q('INSERT INTO vaccines(name,category,info,is_demo) VALUES($1,$2,$3,true) ON CONFLICT DO NOTHING', [n, c, 'Dado de demonstração']);
console.log('Seed concluído.'); await pool.end();

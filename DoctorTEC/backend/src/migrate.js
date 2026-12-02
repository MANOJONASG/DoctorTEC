import fs from 'fs'; import { q, pool } from './db.js';
import { decryptHealthData, encryptHealthData } from './crypto.js';

await q(fs.readFileSync(new URL('../sql/schema.sql', import.meta.url), 'utf8'));
const client = await pool.connect();
try {
  await client.query('BEGIN');
  const healthKeys = new Set(['health', 'health_data', 'allergies', 'conditions', 'medications', 'blood_type', 'emergency_contacts', 'medical_history', 'diagnosis']);
  for (const row of (await client.query("SELECT id,profile,health_data_enc FROM users WHERE profile<>'{}'::jsonb")).rows) {
    const profile = row.profile || {};
    const keys = Object.keys(profile).filter(key => healthKeys.has(key.toLowerCase()));
    if (!keys.length) continue;
    const health = row.health_data_enc ? decryptHealthData(row.health_data_enc) || {} : {};
    const encryptedFields = { ...health };
    for (const key of keys) {
      encryptedFields[key] = profile[key];
      delete profile[key];
    }
    await client.query('UPDATE users SET profile=$1,health_data_enc=$2 WHERE id=$3', [profile, encryptHealthData(encryptedFields), row.id]);
  }
  for (const row of (await client.query('SELECT id,data FROM symptoms WHERE data_enc IS NULL AND data IS NOT NULL')).rows) {
    await client.query('UPDATE symptoms SET data=NULL,data_enc=$1 WHERE id=$2', [encryptHealthData(row.data), row.id]);
  }
  for (const row of (await client.query('SELECT id,notes,diagnosis,procedures FROM records WHERE clinical_data_enc IS NULL AND (notes IS NOT NULL OR diagnosis IS NOT NULL OR procedures IS NOT NULL)')).rows) {
    await client.query('UPDATE records SET notes=NULL,diagnosis=NULL,procedures=NULL,clinical_data_enc=$1 WHERE id=$2',
      [encryptHealthData({ notes: row.notes, diagnosis: row.diagnosis, procedures: row.procedures }), row.id]);
  }
  for (const row of (await client.query('SELECT id,record_id,medication,dosage,frequency,duration,instructions FROM prescriptions WHERE data_enc IS NULL AND medication IS NOT NULL')).rows) {
    await client.query('UPDATE prescriptions SET medication=NULL,dosage=NULL,frequency=NULL,duration=NULL,instructions=NULL,data_enc=$1 WHERE id=$2',
      [encryptHealthData({ medication: row.medication, dosage: row.dosage, frequency: row.frequency, duration: row.duration, instructions: row.instructions }), row.id]);
  }
  for (const row of (await client.query('SELECT id,dose,lot,manufacturer,applied_at,unit,next_due FROM vaccinations WHERE clinical_data_enc IS NULL AND dose IS NOT NULL')).rows) {
    await client.query('UPDATE vaccinations SET dose=NULL,lot=NULL,manufacturer=NULL,applied_at=NULL,unit=NULL,next_due=NULL,clinical_data_enc=$1 WHERE id=$2',
      [encryptHealthData({ dose: row.dose, lot: row.lot, manufacturer: row.manufacturer, applied_at: row.applied_at, unit: row.unit, next_due: row.next_due }), row.id]);
  }
  await client.query('COMMIT');
  console.log('Banco migrado e dados clínicos antigos criptografados.');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
  await pool.end();
}

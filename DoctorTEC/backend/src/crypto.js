import crypto from 'crypto';

function key() {
  const value = process.env.DATA_ENCRYPTION_KEY;
  if (!value) throw Object.assign(new Error('Configure DATA_ENCRYPTION_KEY para acessar dados de saúde'), { status: 503 });
  const decoded = Buffer.from(value, 'base64');
  if (decoded.length !== 32 || decoded.toString('base64') !== value) throw Object.assign(new Error('DATA_ENCRYPTION_KEY deve ser uma chave base64 de 32 bytes'), { status: 503 });
  return decoded;
}

export function encryptHealthData(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join('.');
}

export function decryptHealthData(value) {
  if (!value) return null;
  const [version, iv, tag, data] = value.split('.');
  if (version !== 'v1' || !iv || !tag || !data) throw Object.assign(new Error('Formato de dados de saúde inválido'), { status: 500 });
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8'));
  } catch (error) {
    if (error.status) throw error;
    throw Object.assign(new Error('Não foi possível descriptografar os dados de saúde'), { status: 500 });
  }
}

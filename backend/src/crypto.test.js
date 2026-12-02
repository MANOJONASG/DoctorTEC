import test from 'node:test';
import assert from 'node:assert/strict';
import { decryptHealthData, encryptHealthData } from './crypto.js';

const originalKey = process.env.DATA_ENCRYPTION_KEY;
const validKey = Buffer.alloc(32, 7).toString('base64');
process.env.DATA_ENCRYPTION_KEY = validKey;
test.after(() => {
  if (originalKey === undefined) delete process.env.DATA_ENCRYPTION_KEY;
  else process.env.DATA_ENCRYPTION_KEY = originalKey;
});

test('health data round trips with authenticated encryption', () => {
  const health = { allergies: 'pollen', emergencyContacts: [{ name: 'Contact' }] };
  const encrypted = encryptHealthData(health);
  assert.notEqual(encrypted, JSON.stringify(health));
  assert.deepEqual(decryptHealthData(encrypted), health);
});

test('tampered health data is rejected', () => {
  const encrypted = encryptHealthData({ conditions: 'private' });
  assert.throws(() => decryptHealthData(`${encrypted.slice(0, -2)}AA`), /descriptografar/);
});

test('missing encryption key is an explicit configuration error', () => {
  delete process.env.DATA_ENCRYPTION_KEY;
  assert.throws(() => encryptHealthData({}), /DATA_ENCRYPTION_KEY/);
  process.env.DATA_ENCRYPTION_KEY = validKey;
});

test('malformed encryption key is rejected', () => {
  process.env.DATA_ENCRYPTION_KEY = 'not-a-base64-key';
  assert.throws(() => encryptHealthData({}), /32 bytes/);
  process.env.DATA_ENCRYPTION_KEY = validKey;
});

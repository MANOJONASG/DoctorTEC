import { q } from './db.js';

const sources = [
  ['Criança', 'https://www.gov.br/saude/pt-br/vacinacao/arquivos/calendario-nacional-de-vacinacao-crianca'],
  ['Adolescente e jovem', 'https://www.gov.br/saude/pt-br/vacinacao/arquivos/calendario-nacional-de-vacinacao-adolescentes-jovens'],
  ['Adulto', 'https://www.gov.br/saude/pt-br/vacinacao/arquivos/calendario-nacional-de-vacinacao-adulto'],
  ['Idoso', 'https://www.gov.br/saude/pt-br/vacinacao/arquivos/calendario-nacional-de-vacinacao-idoso'],
  ['Gestante', 'https://www.gov.br/saude/pt-br/vacinacao/arquivos/calendario-nacional-de-vacinacao-gestante']
];

async function check(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    let response = await fetch(url, { method: 'HEAD', signal: controller.signal, redirect: 'follow' });
    if (response.status === 405 || response.status === 501) {
      response = await fetch(url, { headers: { Range: 'bytes=0-0' }, signal: controller.signal, redirect: 'follow' });
      await response.body?.cancel();
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return { available: true, checked_at: new Date().toISOString(), last_modified: response.headers.get('last-modified') };
  } finally {
    clearTimeout(timer);
  }
}

export async function syncPniSchedule() {
  const checked = [];
  let latest = null;
  for (const [group, url] of sources) {
    try {
      const status = await check(url);
      if (status.last_modified && (!latest || Date.parse(status.last_modified) > Date.parse(latest))) latest = status.last_modified;
      checked.push({ group, url, ...status });
    } catch (error) {
      checked.push({ group, url, available: false, error: error.message, checked_at: new Date().toISOString() });
    }
  }
  const failures = checked.filter(source => !source.available).length;
  await q(`INSERT INTO vaccine_schedule_sync(id,checked_at,updated_at,sources,last_error)
    VALUES(1,now(),$1,$2,$3) ON CONFLICT(id) DO UPDATE SET checked_at=now(),
    updated_at=coalesce($1,vaccine_schedule_sync.updated_at),sources=$2,last_error=$3`,
  [latest ? new Date(latest) : null, JSON.stringify(checked), failures ? `${failures} fonte(s) oficial(is) indisponível(is)` : null]);
  return checked;
}

export { sources as pniSources };

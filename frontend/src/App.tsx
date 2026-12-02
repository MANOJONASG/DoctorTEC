import { useEffect, useState, FormEvent, ReactNode } from 'react';

type User = { id: number; role: 'patient' | 'secretary' | 'doctor' | 'admin'; name: string };
const api = async (p: string, m = 'GET', b?: unknown) => {
  const multipart = b instanceof FormData;
  let r: Response;
  try {
    r = await fetch('/api' + p, { method: m, credentials: 'include', headers: { ...(multipart ? {} : { 'Content-Type': 'application/json' }), 'X-Requested-With': 'DoctorTEC' }, body: b ? multipart ? b : JSON.stringify(b) : undefined });
  } catch {
    throw new Error('Não foi possível conectar ao servidor. Aguarde a inicialização do sistema e tente novamente.');
  }
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Erro inesperado'); return d;
};
const ROLE: Record<string, string> = { patient: 'Paciente', secretary: 'Secretário(a)', doctor: 'Médico(a)', admin: 'Administrador' };
const WEEKDAYS = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];

type Field = { name: string; label: string; type?: string; opts?: [string, string][]; suggestions?: string[]; req?: boolean; num?: boolean; accept?: string; multiple?: boolean; allowCustom?: boolean; customLabel?: string; customType?: string; customPlaceholder?: string };
const digitsOnly = (value: string) => value.replace(/\D/g, '');
const formatCpf = (value: string) => {
  const d = digitsOnly(value).slice(0, 11);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
};
const formatPhone = (value: string) => {
  const d = digitsOnly(value).slice(0, 11);
  if (d.length <= 2) return d ? `(${d}${d.length === 2 ? ')' : ''}` : '';
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
};
const validCpf = (value: string) => {
  const cpf = digitsOnly(value);
  if (cpf.length !== 11 || /^(\d)\1+$/.test(cpf)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(cpf[i]) * (10 - i);
  let digit = (sum * 10) % 11;
  if (digit === 10) digit = 0;
  if (digit !== Number(cpf[9])) return false;
  sum = 0;
  for (let i = 0; i < 10; i++) sum += Number(cpf[i]) * (11 - i);
  digit = (sum * 10) % 11;
  if (digit === 10) digit = 0;
  return digit === Number(cpf[10]);
};
function Form({ fields, onSubmit, submit = 'Enviar', clear = true }: { fields: Field[]; onSubmit: (v: any) => Promise<any>; submit?: string; clear?: boolean }) {
  const [msg, setMsg] = useState(''); const [bad, setBad] = useState(false); const [busy, setBusy] = useState(false);
  const [visiblePasswords, setVisiblePasswords] = useState<Record<string, boolean>>({});
  const [customFields, setCustomFields] = useState<Record<string, boolean>>({});
  const go = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const f = e.currentTarget; const fd = new FormData(f); const v: any = {};
    fields.forEach(x => {
      const raw = fd.get(x.name);
      const value = x.allowCustom && raw === '__custom__' ? fd.get(`${x.name}_custom`) : raw;
      v[x.name] = x.type === 'checkbox' ? raw === 'on' : x.type === 'file' ? value : x.num ? (value === '' ? undefined : Number(value)) : value === '' ? undefined : value;
    });
    fields.forEach(x => {
      if (x.name === 'cpf') v[x.name] = digitsOnly(String(v[x.name] || ''));
      if (x.name === 'phone') v[x.name] = digitsOnly(String(v[x.name] || ''));
    });
    if (Object.prototype.hasOwnProperty.call(v, 'cpf') && !validCpf(v.cpf)) {
      setBad(true); setMsg('Informe um CPF válido com 11 dígitos.');
      return;
    }
    const body = fields.some(x => x.type === 'file') ? fd : v;
    setBusy(true); setMsg(''); try { const r = await onSubmit(body); setBad(false); setMsg(r?.protocol ? `Enviado! Protocolo: ${r.protocol}` : r?.message || 'Salvo com sucesso.'); if (clear) { f.reset(); setCustomFields({}); } } catch (x: any) { setBad(true); setMsg(x.message); } setBusy(false);
  };
  return (<form onSubmit={go} className="grid gap-3 sm:grid-cols-2" noValidate={false}>
    {fields.map(f => (<label key={f.name} className={`block text-sm font-medium ${f.type === 'textarea' || f.type === 'checkbox' ? 'sm:col-span-2' : ''}`}>
      {f.type === 'checkbox' ? <><input type="checkbox" name={f.name} className="mr-2 h-5 w-5" required={f.req !== false} />{f.label}</> : <>{f.label}{f.req !== false && ' *'}
        {f.type === 'textarea' ? <textarea name={f.name} className="inp" rows={4} required={f.req !== false} /> : f.opts ? <><select name={f.name} className="inp" required={f.req !== false} onChange={f.allowCustom ? event => setCustomFields(current => ({ ...current, [f.name]: event.target.value === '__custom__' })) : undefined}><option value="">Selecione</option>{f.opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}{f.allowCustom && <option value="__custom__">{f.customLabel || 'Outra unidade (digitar)'}</option>}</select>
          {f.allowCustom && customFields[f.name] && <input name={`${f.name}_custom`} type={f.customType || 'text'} className="inp mt-2" placeholder={f.customPlaceholder || 'Digite aqui'} required={f.req !== false} />}</>
          : f.type === 'password' ? <span className="relative mt-1 block"><input name={f.name} type={visiblePasswords[f.name] ? 'text' : 'password'} className="inp pr-12" required={f.req !== false} autoComplete="new-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
              <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-2 py-1 text-lg" aria-label={visiblePasswords[f.name] ? 'Ocultar senha' : 'Mostrar senha'} onClick={() => setVisiblePasswords(current => ({ ...current, [f.name]: !current[f.name] }))}>
                {visiblePasswords[f.name] ? '◉' : '👁'}
              </button></span>
          : <><input name={f.name} type={f.type || 'text'} list={f.suggestions?.length ? `suggestions-${f.name}` : undefined} accept={f.accept} multiple={f.multiple} className="inp" required={f.req !== false}
              inputMode={f.name === 'cpf' || f.name === 'phone' ? 'numeric' : undefined}
              maxLength={f.name === 'cpf' ? 14 : f.name === 'phone' ? 16 : undefined}
              placeholder={f.name === 'cpf' ? '000.000.000-00' : f.name === 'phone' ? '(00) 00000-0000' : undefined}
              onInput={f.name === 'cpf' || f.name === 'phone' ? (event) => {
                const input = event.currentTarget;
                input.value = f.name === 'cpf' ? formatCpf(input.value) : formatPhone(input.value);
              } : undefined} />
            {f.suggestions?.length ? <datalist id={`suggestions-${f.name}`}>{f.suggestions.map(suggestion => <option key={suggestion} value={suggestion} />)}</datalist> : null}</>}</>}
    </label>))}
    <div className="sm:col-span-2"><button className="btn" disabled={busy}>{busy ? 'Aguarde…' : submit}</button>
      <p role="status" aria-live="polite" className={`mt-2 font-medium ${bad ? 'text-red-700' : 'text-green-800'}`}>{msg}</p></div></form>);
}
function Table({ rows, cols }: { rows: any[]; cols: [string, string][] }) {
  if (!rows.length) return <p className="text-slate-600">Nenhum registro.</p>;
  return <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{cols.map(([k, l]) => <th key={k} className="border-b p-2">{l}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={r.id ?? i}>{cols.map(([k]) => <td key={k} className="border-b p-2">{String(k === 'starts_at' ? new Date(r[k]).toLocaleString('pt-BR') : k.includes('_at') || k === 'next_due' ? (r[k] || '').toString().slice(0, 10) : r[k] ?? '')}</td>)}</tr>)}</tbody></table></div>;
}
function useLoad(path: string, dep: any = 0) { const [d, set] = useState<any>(null); const [e, setE] = useState(''); useEffect(() => { api(path).then(set).catch(x => setE(x.message)); }, [path, dep]); return { d, e }; }
const Card = ({ t, children, id }: { t: string; children: ReactNode; id?: string }) => <section id={id} className="card mb-6"><h2 className="mb-3 text-xl font-bold text-brand">{t}</h2>{children}</section>;
function printCard(id: string) {
  const card = document.getElementById(id);
  if (!card) throw new Error('Relatório não encontrado');
  const cleanup = () => { card.classList.remove('print-card-target'); document.body.classList.remove('print-card-mode'); };
  card.classList.add('print-card-target'); document.body.classList.add('print-card-mode');
  window.addEventListener('afterprint', cleanup, { once: true });
  window.print();
}

function Contact() {
  return <Card t="Central de Contato"><p className="mb-3 text-sm text-slate-700">Não envie informações clínicas por aqui. Para assuntos médicos use os canais autenticados do seu painel.</p>
    <Form submit="Enviar mensagem" fields={[{ name: 'name', label: 'Nome completo' }, { name: 'email', label: 'E-mail', type: 'email' }, { name: 'phone', label: 'Telefone', req: false },
      { name: 'user_type', label: 'Tipo de usuário', opts: [['Paciente', 'Paciente'], ['Médico', 'Médico'], ['Secretário', 'Secretário'], ['Visitante', 'Visitante']] },
      { name: 'category', label: 'Categoria', opts: ['Dúvidas sobre a plataforma', 'Problemas de acesso', 'Problemas com agendamentos', 'Dúvidas sobre vacinação', 'Problemas técnicos', 'Sugestões', 'Reclamações', 'Solicitação de suporte', 'Outros assuntos'].map(x => [x, x] as [string, string]) },
      { name: 'subject', label: 'Assunto' }, { name: 'body', label: 'Mensagem', type: 'textarea' }, { name: 'attachments', label: 'Anexos (até 3 arquivos PDF, PNG ou JPEG; 5 MB cada)', type: 'file', req: false, accept: '.pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg', multiple: true }]} onSubmit={v => api('/contact', 'POST', v)} /></Card>;
}
function ContactChannels() {
  const { d } = useLoad('/contact/channels');
  if (!d?.email && !d?.whatsapp) return null;
  const number = String(d.whatsapp || '').replace(/\D/g, '');
  return <Card t="Fale com o suporte"><div className="flex flex-wrap gap-3">
    {d.email && <a className="btn" href={`mailto:${d.email}`}>Enviar e-mail para o suporte</a>}
    {number && <a className="btn" href={`https://wa.me/${number}`} target="_blank" rel="noreferrer">Conversar pelo WhatsApp</a>}
  </div></Card>;
}
function MyRequests() {
  const [k, setK] = useState(0); const { d } = useLoad('/contact', k); const [open, setOpen] = useState<any>(null); const m = useLoad(open ? `/contact/${open}/messages` : '/me', open + '' + k);
  return <Card t="Minhas solicitações"><Table rows={d || []} cols={[['protocol', 'Protocolo'], ['subject', 'Assunto'], ['status', 'Situação']]} />
    {(d || []).map((r: any) => <div key={r.id} className="mr-2 mt-2"><button className="underline" onClick={() => setOpen(r.id)}>Abrir {r.protocol}</button><AttachmentLinks id={r.id} /></div>)}
    {open && <div className="mt-3">{(m.d || []).map?.((x: any) => <p key={x.id}><b>{x.author}:</b> {x.body}</p>)}<Form submit="Responder" fields={[{ name: 'body', label: 'Mensagem complementar' }]} onSubmit={async v => { await api(`/contact/${open}/messages`, 'POST', v); setK(k + 1); }} /></div>}</Card>;
}
function AttachmentLinks({ id }: { id: number }) {
  const { d } = useLoad(`/contact/${id}/attachments`);
  if (!d?.length) return null;
  return <ul className="ml-4 list-inside list-disc text-sm">{d.map((file: any) => <li key={file.id}><a className="underline" href={`/api/contact/${id}/attachments/${file.id}`}>Baixar anexo ({Math.ceil(file.size_bytes / 1024)} KB)</a></li>)}</ul>;
}
function Notifications() { const { d } = useLoad('/notifications'); return <Card t="Notificações">{(d || []).slice(0, 10).map((n: any) => <p key={n.id} className="border-b py-1">🔔 {n.text} <small className="text-slate-500">{new Date(n.created_at).toLocaleString('pt-BR')}</small></p>)}{!d?.length && <p>Sem notificações.</p>}</Card>; }

function Appointments({ staff }: { staff?: boolean }) {
  const [k, setK] = useState(0); const { d } = useLoad('/appointments', k); const act = async (id: number, status: string) => { if (!confirm('Confirmar esta ação?')) return; await api(`/appointments/${id}`, 'PATCH', { status }).catch(e => alert(e.message)); setK(k + 1); };
  return <Card t="Consultas"><Table rows={d || []} cols={[['starts_at', 'Data'], ['doctor', 'Médico'], ['specialty', 'Especialidade'], ['patient', 'Paciente'], ['status', 'Situação']]} />
    <div className="mt-3 flex flex-wrap gap-2">{(d || []).filter((a: any) => ['scheduled', 'confirmed'].includes(a.status)).map((a: any) => <span key={a.id} className="rounded border p-2 text-sm">#{a.id}
      {staff && <button className="ml-2 underline" onClick={() => act(a.id, 'confirmed')}>Confirmar</button>}{staff && <button className="ml-2 underline" onClick={() => act(a.id, 'missed')}>Falta</button>}
      <button className="ml-2 underline" onClick={() => act(a.id, 'cancelled')}>Cancelar</button></span>)}</div></Card>;
}
function Booking({ patients }: { patients?: boolean }) {
  const { d: docs } = useLoad('/doctors'); const { d: pats } = useLoad(patients ? '/patients' : '/me'); const [sel, setSel] = useState(''); const [date, setDate] = useState(''); const [slots, setSlots] = useState<string[]>([]); const [slotsError, setSlotsError] = useState('');
  const now = new Date();
  const minDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const formattedDate = date ? new Date(`${date}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }) : '';
  useEffect(() => {
    let active = true;
    setSlots([]);
    setSlotsError('');
    if (sel && date) api(`/doctors/${sel}/slots?date=${date}`).then(result => { if (active) setSlots(result); }).catch(error => { if (active) setSlotsError(error.message); });
    return () => { active = false; };
  }, [sel, date]);
  return <Card t="Agendar consulta"><div className="grid gap-3 sm:grid-cols-2">
    <label>Médico/especialidade<select className="inp" value={sel} onChange={e => setSel(e.target.value)}><option value="">Selecione</option>{(docs || []).map((x: any) => <option key={x.id} value={x.id}>{x.name} — {x.specialty}</option>)}</select></label>
    <label>Data<input type="date" min={minDate} required className="inp" value={date} onChange={e => setDate(e.target.value)} />
      {formattedDate && <span className="text-sm capitalize text-slate-600">{formattedDate}</span>}</label></div>
    {slotsError && <p role="alert" className="mt-2 text-sm text-red-700">{slotsError}</p>}
    {sel && date && !slotsError && slots.length === 0 && <p role="status" className="mt-2 text-sm text-slate-600">Não há horários disponíveis para este médico na data selecionada.</p>}
    {sel && date && slots.length > 0 && <Form submit="Agendar" clear={false} fields={[...(patients ? [{ name: 'patient_id', label: 'Paciente', num: true, opts: (pats || []).map?.((p: any) => [String(p.id), `${p.name} (${p.cpf})`] as [string, string]) } as Field] : []),
      { name: 'time', label: 'Horário disponível', opts: slots.map(s => [s, s] as [string, string]) }]} onSubmit={v => api('/appointments', 'POST', { ...v, patient_id: v.patient_id, doctor_id: Number(sel), date })} />}
  </Card>;
}
function exportCsv(filename: string, rows: any[]) {
  const columns = rows.length ? Object.keys(rows[0]).filter(k => k !== 'clinical_data_enc') : [];
  const escape = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const csv = [columns.map(escape).join(';'), ...rows.map(row => columns.map(key => escape(row[key])).join(';'))].join('\r\n');
  const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
  link.download = filename; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
function VaccineSchedule() {
  const { d, e } = useLoad('/vaccine-schedule');
  return <Card t="Calendário oficial de vacinação (PNI)"><p>Consulte as recomendações e documentos vigentes diretamente no Ministério da Saúde. Os registros marcados como demonstração não fazem parte do calendário oficial.</p>
    <a className="mt-2 inline-block font-semibold text-brand underline" href={d?.url || 'https://www.gov.br/saude/pt-br/vacinacao/calendario'} target="_blank" rel="noreferrer">Abrir Calendário Nacional de Vacinação — PNI</a>
    <p className="mt-2 text-sm text-slate-600">{e ? 'Não foi possível consultar a última verificação automática.' : d?.checked_at ? `Fontes oficiais verificadas em ${new Date(d.checked_at).toLocaleString('pt-BR')}.` : 'Aguardando verificação automática das fontes oficiais.'}
      {d?.last_error && <span role="status"> Uma ou mais fontes estão temporariamente indisponíveis.</span>}</p>
    {d?.sources?.length > 0 && <ul className="mt-2 list-inside list-disc text-sm">{d.sources.map((s: any) => <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer" className="underline">{s.group}: {s.available ? 'fonte disponível' : 'indisponível'}</a></li>)}</ul>}
  </Card>;
}
function Wallet({ pid }: { pid?: number }) {
  const [name, setName] = useState(''); const [since, setSince] = useState(''); const [category, setCategory] = useState(''); const [unit, setUnit] = useState('');
  const qs = `?name=${encodeURIComponent(name)}&since=${since}&category=${encodeURIComponent(category)}&unit=${encodeURIComponent(unit)}${pid ? '&patient_id=' + pid : ''}`;
  const { d, e } = useLoad('/vaccinations' + qs); const { d: vaccines } = useLoad('/vaccines');
  return <><Card id="vaccination-report" t="Carteira de vacinação digital"><div className="mb-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
    <label>Vacina<input className="inp" value={name} onChange={e => setName(e.target.value)} /></label>
    <label>Categoria<select className="inp" value={category} onChange={e => setCategory(e.target.value)}><option value="">Todas</option>{[...new Set((vaccines || []).map((v: any) => v.category).filter(Boolean))].map((c: any) => <option key={c} value={c}>{c}</option>)}</select></label>
    <label>Unidade<input className="inp" value={unit} onChange={e => setUnit(e.target.value)} /></label>
    <label>A partir de<input type="date" className="inp" value={since} onChange={e => setSince(e.target.value)} /></label></div>
    {e && <p role="alert">{e}</p>}
    <div className="mb-3 flex flex-wrap gap-2 print:hidden"><button className="btn" onClick={() => exportCsv('carteira-vacinacao.csv', d || [])}>Exportar Excel (CSV)</button><button className="btn" onClick={() => printCard('vaccination-report')}>Salvar carteira em PDF</button></div>
    <Table rows={d || []} cols={[['name', 'Vacina'], ['category', 'Categoria'], ['dose', 'Dose'], ['applied_at', 'Aplicação'], ['unit', 'Unidade'], ['applied_by', 'Profissional'], ['next_due', 'Próxima dose'], ['situation', 'Situação']]} /></Card><VaccineSchedule /></>;
}
function RegisterVaccine({ secretary = false }: { secretary?: boolean }) {
  const { d: all } = useLoad('/vaccines'); const { d: p } = useLoad('/patients'); const v = (all || []).filter((x: any) => !x.is_demo);
  const fields: Field[] = [
    { name: 'patient_id', label: 'Paciente', num: true, opts: (p || []).map?.((x: any) => [String(x.id), `${x.name} (${x.cpf})`] as [string, string]) },
    secretary
      ? { name: 'vaccine_name', label: 'Vacina oficial (digite ou selecione uma sugestão)', suggestions: v.map((x: any) => x.name) }
      : { name: 'vaccine_id', label: 'Vacina oficial', num: true, opts: v.map((x: any) => [String(x.id), x.name] as [string, string]) },
    { name: 'dose', label: 'Dose' }, { name: 'lot', label: 'Lote' }, { name: 'manufacturer', label: 'Fabricante' },
    { name: 'applied_at', label: 'Data de aplicação', type: 'date' }, { name: 'unit', label: 'Unidade' }, { name: 'next_due', label: 'Próxima dose', type: 'date', req: false }
  ];
  return <Card t="Registrar vacinação">{!v.length && <p role="status" className="mb-3">Nenhuma vacina oficial foi cadastrada. Itens de demonstração não podem ser lançados; o nome digitado deve corresponder a uma vacina oficial cadastrada.</p>}
    <Form fields={fields} onSubmit={values => {
      if (!secretary) return api('/vaccinations', 'POST', values);
      const { vaccine_name, ...rest } = values;
      return api('/vaccinations', 'POST', { ...rest, vaccine_name });
    }} /></Card>;
}
function Symptoms() {
  return <Card t="Ficha de saúde e sintomas"><p className="mb-3 rounded bg-amber-100 p-3 text-sm">Este preenchimento não substitui uma avaliação médica. Em emergência, ligue 192.</p>
    <Form fields={[{ name: 'type', label: 'Tipo de dor ou desconforto' }, { name: 'location', label: 'Localização', req: false }, { name: 'since', label: 'Há quanto tempo', req: false }, { name: 'intensity', label: 'Intensidade (0 a 10)', type: 'number', num: true }, { name: 'frequency', label: 'Frequência', req: false }, { name: 'associated', label: 'Sintomas associados', req: false }, { name: 'notes', label: 'Observações', type: 'textarea', req: false }]} onSubmit={v => api('/symptoms', 'POST', v)} /></Card>;
}
function DoctorRecords() {
  const [pid, setPid] = useState(''); const { d: pats } = useLoad('/patients'); const [rec, setRec] = useState<any>(null); const [err, setErr] = useState('');
  const load = () => api('/records/' + pid).then(r => { setRec(r); setErr(''); }).catch(e => { setRec(null); setErr(e.message); });
  return <Card t="Prontuário eletrônico"><label>Paciente<select className="inp" value={pid} onChange={e => setPid(e.target.value)}><option value="">Selecione</option>{(pats || []).map?.((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <button className="btn mt-2" disabled={!pid} onClick={load}>Abrir prontuário</button>{err && <p className="text-red-700">{err}</p>}
    {rec && <div className="mt-4"><h3 className="font-bold">Sintomas relatados</h3>{rec.symptoms.map((s: any, i: number) => <p key={i}>{s.data.type} — intensidade {s.data.intensity}/10 — {s.data.notes}</p>)}
      <h3 className="mt-3 font-bold">Registros</h3>{rec.records.map((r: any) => <div key={r.id} className="border-b py-2"><b>{new Date(r.created_at).toLocaleDateString('pt-BR')}</b> {r.diagnosis} — {r.notes}{r.prescriptions.map((p: any) => <div key={p.id}>💊 {p.medication} {p.dosage} {p.frequency} {p.duration}</div>)}</div>)}
      <h3 className="mt-3 font-bold">Novo registro</h3><Form fields={[{ name: 'notes', label: 'Observações clínicas', type: 'textarea' }, { name: 'diagnosis', label: 'Diagnóstico', req: false }, { name: 'procedures', label: 'Procedimentos', req: false },
        { name: 'medication', label: 'Medicamento', req: false }, { name: 'dosage', label: 'Dosagem', req: false }, { name: 'frequency', label: 'Frequência', req: false }, { name: 'duration', label: 'Duração', req: false }]}
        onSubmit={async v => { const { medication, dosage, frequency, duration, ...r } = v; await api('/records', 'POST', { ...r, patient_id: Number(pid), prescriptions: medication ? [{ medication, dosage: dosage || '', frequency: frequency || '', duration: duration || '' }] : [] }); load(); }} /></div>}</Card>;
}
function Profile({ user, onUpdated }: { user: User; onUpdated: (name: string) => void }) {
  const [refresh, setRefresh] = useState(0); const { d, e } = useLoad('/profile', refresh); const [form, setForm] = useState<any>(null);
  const [slots, setSlots] = useState(''); const [message, setMessage] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (d) { setForm({ ...d, profile: d.profile || {}, health: d.health || { emergency_contacts: [] }, doctor: { ...d.doctor, available_days: d.doctor?.available_days || [1, 2, 3, 4, 5] } }); setSlots((d.doctor?.available_slots || []).join(', ')); }
  }, [d]);
  const change = (group: string, key: string, value: any) => setForm((current: any) => ({ ...current, [group]: { ...current[group], [key]: value } }));
  const field = (label: string, key: string, group?: string, type = 'text') => <label className="block text-sm font-medium">{label}<input className="inp" type={type} value={group ? form[group]?.[key] || '' : form[key] || ''}
    inputMode={key === 'phone' ? 'numeric' : undefined} maxLength={key === 'phone' ? 16 : undefined}
    placeholder={key === 'phone' ? '(00) 00000-0000' : undefined}
    onChange={event => {
      const value = key === 'phone' ? formatPhone(event.target.value) : event.target.value;
      if (group) change(group, key, value); else setForm((current: any) => ({ ...current, [key]: value }));
    }} /></label>;
  const contacts = form?.health?.emergency_contacts || [];
  const updateContact = (index: number, key: string, value: string) => setForm((current: any) => {
    const updated = [...(current.health.emergency_contacts || [])]; updated[index] = { ...updated[index], [key]: value };
    return { ...current, health: { ...current.health, emergency_contacts: updated } };
  });
  const save = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setMessage('');
    try {
      const doctor = user.role === 'doctor' ? { ...form.doctor, available_days: form.doctor.available_days, available_slots: slots.split(',').map((slot: string) => slot.trim()).filter(Boolean) } : undefined;
      await api('/profile', 'PATCH', { name: form.name, email: form.email, phone: form.phone, profile: form.profile,
        health: user.role === 'patient' ? form.health : undefined, doctor });
      onUpdated(form.name); setMessage('Perfil salvo com sucesso.'); setRefresh(refresh + 1);
    } catch (error: any) { setMessage(error.message); }
    finally { setBusy(false); }
  };
  if (e) return <Card t="Meu perfil"><p role="alert">{e}</p></Card>;
  if (!form) return <Card t="Meu perfil"><p>Carregando perfil…</p></Card>;
  return <Card t={user.role === 'doctor' ? 'Meu perfil profissional e horários' : 'Meu perfil'}>
    {user.role === 'patient' && <p className="mb-3 text-sm text-slate-700">Dados clínicos e contatos de emergência são criptografados antes de serem gravados no banco.</p>}
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={save}>
      {field('Nome completo', 'name')}{field('E-mail', 'email', undefined, 'email')}{field('Telefone', 'phone')}
      {user.role === 'patient' && <>
        {field('Data de nascimento', 'birth_date', 'profile', 'date')}{field('Gênero (opcional)', 'gender', 'profile')}
        <label className="sm:col-span-2">Endereço<textarea className="inp" value={form.profile.address || ''} onChange={event => change('profile', 'address', event.target.value)} /></label>
        <h3 className="font-bold sm:col-span-2">Informações de saúde</h3>
        {field('Tipo sanguíneo', 'blood_type', 'health')}
        {(['allergies', 'conditions', 'medications'] as const).map(key => <label key={key} className="sm:col-span-2 capitalize">{key === 'allergies' ? 'Alergias' : key === 'conditions' ? 'Condições de saúde' : 'Medicamentos em uso'}
          <textarea className="inp" value={form.health[key] || ''} onChange={event => change('health', key, event.target.value)} /></label>)}
        <div className="sm:col-span-2"><h3 className="font-bold">Contatos de emergência</h3>
          {contacts.map((contact: any, index: number) => <div key={index} className="mt-2 grid gap-2 sm:grid-cols-3">
            {(['name', 'relationship', 'phone'] as const).map(key => <label key={key}>{key === 'name' ? 'Nome' : key === 'relationship' ? 'Vínculo' : 'Telefone'}
              <input className="inp" value={contact[key] || ''} inputMode={key === 'phone' ? 'numeric' : undefined} maxLength={key === 'phone' ? 16 : undefined}
                placeholder={key === 'phone' ? '(00) 00000-0000' : undefined}
                onChange={event => updateContact(index, key, key === 'phone' ? formatPhone(event.target.value) : event.target.value)} /></label>)}
            <button type="button" className="underline sm:col-span-3" onClick={() => setForm((current: any) => ({ ...current, health: { ...current.health, emergency_contacts: contacts.filter((_: any, i: number) => i !== index) } }))}>Remover contato</button>
          </div>)}
          {contacts.length < 5 && <button type="button" className="mt-2 rounded border px-3 py-2" onClick={() => setForm((current: any) => ({ ...current, health: { ...current.health, emergency_contacts: [...contacts, { name: '', relationship: '', phone: '' }] } }))}>Adicionar contato</button>}
        </div>
      </>}
      {user.role === 'doctor' && <>
        <p className="sm:col-span-2 text-sm text-slate-700">CRM {form.doctor.crm}/{form.doctor.uf} · O conselho profissional e o CRM não podem ser alterados neste perfil.</p>
        {field('Especialidade', 'specialty', 'doctor')}{field('Unidade de saúde', 'unit', 'doctor')}
        <label className="sm:col-span-2">Apresentação profissional<textarea className="inp" value={form.doctor.bio || ''} onChange={event => change('doctor', 'bio', event.target.value)} /></label>
        <fieldset className="sm:col-span-2">
          <legend className="text-sm font-medium">Dias de atendimento recorrentes</legend>
          <div className="mt-2 flex flex-wrap gap-3">{WEEKDAYS.map((day, index) => <label key={day} className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.doctor.available_days.includes(index)} onChange={event => change('doctor', 'available_days', event.target.checked
              ? [...form.doctor.available_days, index].sort((a: number, b: number) => a - b)
              : form.doctor.available_days.filter((availableDay: number) => availableDay !== index))} />
            {day}
          </label>)}</div>
        </fieldset>
        <label className="sm:col-span-2">Horários disponíveis (HH:MM separados por vírgula)
          <input className="inp" value={slots} onChange={event => setSlots(event.target.value)} aria-describedby="slots-help" />
          <span id="slots-help" className="text-sm text-slate-600">Esses horários se repetem nos dias selecionados. Exemplo: 08:00, 09:30, 14:00. Cada horário representa um intervalo de 1 hora.</span>
        </label>
      </>}
      <button className="btn sm:col-span-2" disabled={busy}>{busy ? 'Salvando…' : 'Salvar perfil'}</button>
      <p role="status" aria-live="polite" className="sm:col-span-2">{message}</p>
    </form>
  </Card>;
}
function AccountDeletion({ user, onDeleted }: { user: User; onDeleted: () => void }) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  if (!['patient', 'doctor', 'secretary'].includes(user.role)) return null;
  const deleteAccount = async () => {
    if (!window.confirm('Deseja encerrar o acesso e remover seus dados cadastrais? Prontuários, consultas, sintomas e vacinas serão preservados. Seu histórico clínico ficará sob um identificador interno pseudônimo; contatos de emergência e acesso à conta serão removidos. Dados pessoais digitados em observações clínicas ou mensagens podem permanecer nesses textos. Consultas ainda agendadas ou confirmadas serão canceladas.')) return;
    setDeleting(true); setError('');
    try { await api('/account', 'DELETE'); onDeleted(); }
    catch (cause: any) { setError(cause.message); }
    finally { setDeleting(false); }
  };
  return <section aria-labelledby="account-deletion-title" className="mx-auto max-w-5xl border-t border-red-200 px-4 py-6">
    <h2 id="account-deletion-title" className="font-semibold text-red-800">Excluir conta</h2>
    <p className="my-2 text-sm text-slate-700">Seus dados cadastrais e de contato serão removidos e o acesso encerrado. O histórico clínico será preservado; se você for paciente, ficará sob um identificador interno pseudônimo, sem nome, CPF, e-mail, telefone ou contatos de emergência. Depois, você poderá criar uma nova conta usando novamente seu CPF, e-mail e nome de usuário. Dados pessoais digitados em observações clínicas ou mensagens podem permanecer nesses textos. Registros de outros pacientes também serão preservados sem identificação do profissional. Consultas ainda agendadas ou confirmadas serão canceladas. Cópias criptografadas podem permanecer nos backups por até 14 dias.</p>
    {error && <p role="alert" className="mb-2 text-sm text-red-700">{error}</p>}
    <button type="button" className="rounded-lg border border-red-700 px-4 py-2 font-semibold text-red-800 hover:bg-red-50" disabled={deleting} onClick={deleteAccount}>
      {deleting ? 'Excluindo…' : 'Excluir minha conta'}
    </button>
  </section>;
}
function Directory() {
  const [selectedId, setSelectedId] = useState('');
  const { d: doctors, e } = useLoad('/doctors');
  const selectedDoctor = (doctors || []).find((doctor: any) => String(doctor.id) === selectedId);
  return <Card t="Diretório de médicos">
    <label>Escolha um médico para ver os detalhes
      <select className="inp" value={selectedId} onChange={event => setSelectedId(event.target.value)}>
        <option value="">Selecione um médico</option>
        {(doctors || []).map((doctor: any) => <option key={doctor.id} value={doctor.id}>{doctor.name}</option>)}
      </select>
    </label>
    {e && <p role="alert" className="mt-2">{e}</p>}
    {selectedDoctor
      ? <div className="mt-3 border-t pt-3"><h3 className="font-bold">{selectedDoctor.name}</h3>
        <p>Especialidade: {selectedDoctor.specialty}</p><p>Unidade: {selectedDoctor.unit}</p>
        {selectedDoctor.bio && <p>{selectedDoctor.bio}</p>}
      </div>
      : <p className="mt-2 text-sm text-slate-600">Os dados do médico e a especialidade aparecerão após a seleção.</p>}
  </Card>;
}
function SiteContentEditor() {
  const { d, e } = useLoad('/admin/site-content');
  const [content, setContent] = useState({ title: '', description: '', announcement: '' });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (d) setContent(d); }, [d]);
  const save = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setMessage(''); setError('');
    try { const result = await api('/admin/site-content', 'PUT', content); setMessage(result.message); }
    catch (cause: any) { setError(cause.message); }
    finally { setBusy(false); }
  };
  return <Card t="Conteúdo da página inicial">
    {e && <p role="alert">{e}</p>}
    {!d && !e && <p>Carregando conteúdo…</p>}
    {d && <form className="grid gap-3" onSubmit={save}>
      <label>Título<input className="inp" maxLength={100} value={content.title} onChange={event => setContent({ ...content, title: event.target.value })} required /></label>
      <label>Apresentação<textarea className="inp" maxLength={600} rows={3} value={content.description} onChange={event => setContent({ ...content, description: event.target.value })} required /></label>
      <label>Aviso público (opcional)<textarea className="inp" maxLength={400} rows={2} value={content.announcement} onChange={event => setContent({ ...content, announcement: event.target.value })} /></label>
      <button className="btn justify-self-start" disabled={busy}>{busy ? 'Salvando…' : 'Salvar conteúdo'}</button>
      {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
    </form>}
  </Card>;
}
function Admin() {
  const [k, setK] = useState(0); const st = useLoad('/admin/stats', k); const con = useLoad('/contact', k); const au = useLoad('/admin/audit', k);
  const accounts = useLoad('/admin/accounts', k); const deletions = useLoad('/admin/deletions', k);
  const [accountRole, setAccountRole] = useState('all');
  const roleOptions = [['all', 'Todos os perfis'], ['patient', 'Pacientes'], ['doctor', 'Médicos'], ['secretary', 'Secretários'], ['admin', 'Administradores']];
  const accountRows = (accounts.d || []).map((account: any) => ({ ...account, role: ROLE[account.role] || account.role }));
  const deletionRows = (deletions.d || []).map((account: any) => ({ ...account, role: ROLE[account.role] || account.role }));
  const filteredAccounts = accountRole === 'all' ? accountRows : accountRows.filter((account: any) => account.role === ROLE[accountRole]);
  const entries = Object.entries(st.d || {}) as [string, number][];
  const max = Math.max(1, ...entries.map(([, value]) => Number(value)));
  return <>
    <Card t="Contas recentes"><Table rows={accountRows.slice(0, 10)} cols={[['created_at', 'Cadastro'], ['name', 'Nome'], ['role', 'Perfil'], ['email', 'E-mail']]} /></Card>
    <Card t="Contas por perfil"><label>Filtrar por perfil<select className="inp" value={accountRole} onChange={event => setAccountRole(event.target.value)}>{roleOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <div className="mt-3"><Table rows={filteredAccounts} cols={[['id', 'ID'], ['name', 'Nome'], ['role', 'Perfil'], ['email', 'E-mail'], ['username', 'Usuário']]} /></div>
    </Card>
    <Card t="Contas excluídas"><p className="mb-2 text-sm text-slate-600">Por privacidade, esta lista mostra somente o perfil, identificador e data da exclusão.</p>
      <Table rows={deletionRows} cols={[['id', 'ID'], ['role', 'Perfil'], ['deleted_at', 'Excluída em']]} /></Card>
    <SiteContentEditor />
    <Card t="Enviar notificação"><Form submit="Enviar notificação" fields={[
      { name: 'role', label: 'Destinatários', opts: [['all', 'Todas as contas ativas'], ['patient', 'Pacientes'], ['doctor', 'Médicos'], ['secretary', 'Secretários'], ['admin', 'Administradores']] },
      { name: 'text', label: 'Mensagem (até 500 caracteres)', type: 'textarea' }
    ]} onSubmit={async value => { const result = await api('/admin/notifications', 'POST', value); setK(k + 1); return result; }} /></Card>
    <Card id="indicators-report" t="Indicadores"><div className="mb-3 flex flex-wrap gap-2 print:hidden"><button className="btn" onClick={() => exportCsv('indicadores-doctortec.csv', st.d ? [st.d] : [])}>Exportar Excel (CSV)</button><button className="btn" onClick={() => printCard('indicators-report')}>Salvar relatório em PDF</button></div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{entries.map(([a, b]) => <div key={a} className="rounded-lg bg-sky-50 p-4"><div className="text-3xl font-bold text-brand">{String(b)}</div><div className="text-sm capitalize">{a.replace(/_/g, ' ')}</div></div>)}</div>
      {entries.length > 0 && <div className="mt-4 overflow-x-auto"><svg role="img" aria-label="Gráfico de barras dos indicadores" viewBox={`0 0 ${entries.length * 82} 180`} className="min-w-full" style={{ minWidth: `${entries.length * 82}px` }}>
        <title>Indicadores do DoctorTEC</title>{entries.map(([label, value], index) => {
          const height = Math.max(2, Number(value) / max * 125); const x = index * 82 + 14;
          return <g key={label}><rect x={x} y={140 - height} width="48" height={height} rx="4" fill="#0b5fa5"><title>{label.replace(/_/g, ' ')}: {value}</title></rect>
            <text x={x + 24} y={158} textAnchor="middle" fontSize="10" fill="currentColor">{label.replace(/_/g, ' ').slice(0, 12)}</text></g>;
        })}</svg></div>}
    </Card>
    <Card t="Central de contato (administração)"><Table rows={con.d || []} cols={[['protocol', 'Protocolo'], ['name', 'Nome'], ['category', 'Categoria'], ['subject', 'Assunto'], ['status', 'Situação'], ['attachment_count', 'Anexos']]} />
      {(con.d || []).filter((r: any) => r.attachment_count > 0).map((r: any) => <div key={r.id} className="mt-2">Anexos de {r.protocol}: <AttachmentLinks id={r.id} /></div>)}
      <Form submit="Atualizar solicitação" fields={[{ name: 'id', label: 'Nº (id) da solicitação', type: 'number', num: true }, { name: 'status', label: 'Nova situação', opts: ['Aberto', 'Em análise', 'Em atendimento', 'Aguardando resposta', 'Resolvido', 'Encerrado'].map(x => [x, x] as [string, string]) }, { name: 'reply', label: 'Resposta ao usuário', req: false, type: 'textarea' }]}
        onSubmit={async v => { await api('/admin/contact/' + v.id, 'PATCH', { status: v.status }); if (v.reply) await api(`/contact/${v.id}/messages`, 'POST', { body: v.reply }); setK(k + 1); }} /></Card>
    <Card t="Códigos de autorização"><Form submit="Alterar código" fields={[{ name: 'currentPassword', label: 'Senha atual do administrador', type: 'password' }, { name: 'role', label: 'Perfil', opts: [['secretary', 'Secretário'], ['doctor', 'Médico']] }, { name: 'code', label: 'Novo código (mín. 6)', type: 'password' }]} onSubmit={v => api('/admin/codes', 'POST', v)} /></Card>
    <Card t="Vacinas oficiais do PNI"><p className="mb-3 text-sm">Cadastre somente itens conferidos na fonte oficial. O seed permanece identificado como demonstração.</p>
      <Form fields={[{ name: 'name', label: 'Nome da vacina' }, { name: 'category', label: 'Categoria/faixa etária' }, { name: 'info', label: 'Observações e referência oficial', type: 'textarea', req: false }]}
        onSubmit={async v => { await api('/admin/vaccines', 'POST', v); setK(k + 1); }} /></Card>
    <Card t="Novo administrador"><Form fields={[{ name: 'name', label: 'Nome' }, { name: 'email', label: 'E-mail', type: 'email' }, { name: 'username', label: 'Usuário' }, { name: 'cpf', label: 'CPF (11 dígitos)' }, { name: 'phone', label: 'Telefone' }, { name: 'password', label: 'Senha', type: 'password' }, { name: 'confirm', label: 'Confirmar senha', type: 'password' }]} onSubmit={v => api('/admin/admins', 'POST', v)} /></Card>
    <Card t="Auditoria"><Table rows={au.d || []} cols={[['created_at', 'Data'], ['name', 'Usuário'], ['action', 'Ação'], ['entity', 'Entidade'], ['entity_id', 'ID']]} /></Card></>;
}

function Panel({ user, onOut }: { user: User; onOut: () => void }) {
  const r = user.role;
  const [displayName, setDisplayName] = useState(user.name);
  return (<div className="min-h-screen bg-slate-50"><header className="flex flex-wrap items-center justify-between gap-2 bg-brand p-4 text-white"><b className="text-xl">DoctorTEC</b><span>{displayName} · {ROLE[r]}</span><button className="rounded border px-3 py-2" onClick={async () => { await api('/auth/logout', 'POST'); onOut(); }}>Sair</button></header>
    <main id="main-content" className="mx-auto max-w-5xl p-4"><Notifications /><Profile user={user} onUpdated={setDisplayName} /><Directory />
      {r === 'patient' && <><Booking /><Appointments /><Wallet /><Symptoms /><MyRequests /></>}
      {r === 'secretary' && <><Booking patients /><Appointments staff /><RegisterVaccine secretary /><PatientWallet /><MyRequests /></>}
      {r === 'doctor' && <><Appointments /><DoctorRecords /><RegisterVaccine /><MyRequests /></>}
      {r === 'admin' && <Admin />}<ContactChannels /><Contact /></main>
    <AccountDeletion user={user} onDeleted={onOut} />
    <footer className="bg-slate-800 p-4 text-center text-white">DoctorTEC · Dados tratados conforme a LGPD · VLibras e opções de acessibilidade disponíveis</footer></div>);
}
function PatientWallet() { const { d } = useLoad('/patients'); const [p, setP] = useState(''); return <><Card t="Consultar pacientes"><select className="inp" value={p} onChange={e => setP(e.target.value)}><option value="">Selecione</option>{(d || []).map?.((x: any) => <option key={x.id} value={x.id}>{x.name} — {x.phone}</option>)}</select></Card>{p && <Wallet pid={Number(p)} />}</>; }

function Auth({ onLogged }: { onLogged: (u: User) => void }) {
  const [tab, setTab] = useState<'login' | 'patient' | 'secretary' | 'doctor' | 'forgot'>('login');
  const { d: units } = useLoad('/units');
  const common: Field[] = [{ name: 'name', label: 'Nome completo' }, { name: 'cpf', label: 'CPF (somente números)' }, { name: 'phone', label: 'Telefone celular' }, { name: 'email', label: 'E-mail', type: 'email' }, { name: 'username', label: 'Nome de usuário' }, { name: 'password', label: 'Senha (mín. 6 caracteres, letras e números)', type: 'password' }, { name: 'confirm', label: 'Confirmar senha', type: 'password' }];
  const registeredUnits: [string, string][] = (units || []).map((unit: any) => [unit.name, unit.name]);
  const commonUnits: [string, string][] = [['UBS/ESF', 'UBS/ESF'], ['UPA', 'UPA'], ['Hospital', 'Hospital'], ['Clínica/ambulatório', 'Clínica/ambulatório'], ['CAPS', 'CAPS'], ['Laboratório', 'Laboratório']];
  const unitOptions = [...registeredUnits, ...commonUnits.filter(([name]) => !registeredUnits.some(([registered]) => registered === name))];
  const consent: Field = { name: 'consent', label: 'Aceito os termos de uso e o tratamento de dados pessoais e de saúde (LGPD)', type: 'checkbox' };
  return <Card t="Acesso à plataforma"><div role="tablist" className="mb-4 flex flex-wrap gap-2">{([['login', 'Entrar'], ['patient', 'Cadastro paciente'], ['secretary', 'Cadastro secretário(a)'], ['doctor', 'Cadastro médico(a)']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={`rounded-lg border px-3 py-2 ${tab === k ? 'bg-brand text-white' : ''}`} onClick={() => setTab(k)}>{l}</button>)}</div>
    {!['login', 'forgot'].includes(tab) && <p className="mb-3 text-sm text-slate-700">Você pode reutilizar o mesmo CPF em perfis diferentes. Cada perfil precisa de um e-mail e nome de usuário próprios.</p>}
    {tab === 'login' && <><Form submit="Entrar" clear={false} fields={[{ name: 'login', label: 'E-mail ou usuário' }, { name: 'password', label: 'Senha', type: 'password' }]} onSubmit={async v => { onLogged(await api('/auth/login', 'POST', v)); }} /><button className="mt-2 underline" onClick={() => setTab('forgot')}>Esqueci minha senha</button></>}
    {tab === 'forgot' && <><Form submit="Enviar instruções" fields={[{ name: 'email', label: 'E-mail cadastrado', type: 'email' }]} onSubmit={v => api('/auth/forgot-password', 'POST', v)} /><button className="mt-2 underline" onClick={() => setTab('login')}>Voltar ao login</button></>}
    {tab === 'patient' && <Form submit="Criar conta" fields={[...common, consent]} onSubmit={async v => { await api('/auth/register/patient', 'POST', v); return { message: 'Conta criada! Faça login.' }; }} />}
    {(tab === 'secretary' || tab === 'doctor') && <Form submit="Criar conta" fields={[...common, { name: 'unit', label: 'Unidade de saúde (selecione ou informe outra)', opts: unitOptions, allowCustom: true }, ...(tab === 'doctor' ? [{ name: 'crm', label: 'CRM' }, { name: 'uf', label: 'UF do CRM' }, { name: 'specialty', label: 'Especialidade' }, { name: 'bio', label: 'Apresentação profissional', req: false }] : []), { name: 'code', label: 'Código de autorização', type: 'password' }, consent]}
      onSubmit={v => api('/auth/register/staff', 'POST', { ...v, role: tab })} />}</Card>;
}
function ResetPassword({ token, onDone }: { token: string; onDone: () => void }) {
  const [done, setDone] = useState(false);
  if (done) return <Card t="Senha alterada"><p>Sua senha foi redefinida. Você já pode entrar com a nova senha.</p><button className="btn mt-3" onClick={onDone}>Ir para o login</button></Card>;
  return <Card t="Redefinir senha"><p className="mb-3">O link expira após 30 minutos e só pode ser usado uma vez.</p>
    <Form submit="Salvar nova senha" fields={[{ name: 'password', label: 'Nova senha (mín. 6 caracteres, letras e números)', type: 'password' }, { name: 'confirm', label: 'Confirmar senha', type: 'password' }]}
      onSubmit={async v => { const result = await api('/auth/reset-password', 'POST', { ...v, token }); window.history.replaceState({}, '', window.location.pathname); setDone(true); return result; }} /></Card>;
}
function A11y() {
  const [fs, setFs] = useState(16);
  useEffect(() => { document.documentElement.style.setProperty('--fs', fs + 'px'); }, [fs]);
  const tg = (c: string) => document.body.classList.toggle(c);
  const read = () => { const t = window.getSelection()?.toString() || document.querySelector('main')?.textContent || ''; const u = new SpeechSynthesisUtterance(t.slice(0, 3000)); u.lang = 'pt-BR'; speechSynthesis.cancel(); speechSynthesis.speak(u); };
  const [open, setOpen] = useState(false);
  return <div className="fixed bottom-4 right-4 z-50"><button aria-expanded={open} aria-label="Abrir menu de acessibilidade" className="btn h-14 w-14 rounded-full text-2xl" onClick={() => setOpen(!open)}>♿</button>
    {open && <div role="dialog" aria-label="Acessibilidade" className="absolute bottom-16 right-0 grid w-56 gap-2 rounded-xl border bg-white p-3 text-black shadow-xl">{[['A+ Aumentar fonte', () => setFs(Math.min(24, fs + 2))], ['A− Diminuir fonte', () => setFs(Math.max(12, fs - 2))], ['Alto contraste', () => tg('hc')], ['Reduzir animações', () => tg('nomotion')], ['Ler texto em voz alta', read], ['Parar leitura', () => speechSynthesis.cancel()]].map(([l, f]: any) => <button key={l} className="btn" onClick={f}>{l}</button>)}</div>}</div>;
}
function Landing({ goAuth }: { goAuth: () => void }) {
  const { d: siteContent } = useLoad('/site-content');
  return <><header className="bg-gradient-to-r from-brand to-leaf p-6 text-white"><div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3"><h1 className="text-3xl font-extrabold">➕ DoctorTEC</h1><div className="flex gap-2"><button className="rounded bg-white px-4 py-3 font-semibold text-brand" onClick={goAuth}>Login</button><button className="rounded border-2 border-white px-4 py-3 font-semibold" onClick={goAuth}>Cadastro</button></div></div></header>
    <main id="main-content" className="mx-auto max-w-5xl p-4"><Card t={siteContent?.title || 'Saúde digital, acessível e segura'}><p>{siteContent?.description || 'O DoctorTEC conecta pacientes, secretarias, médicos e administradores para agendar consultas, acompanhar vacinas e manter o histórico de saúde em um só lugar.'}</p></Card>
      {siteContent?.announcement && <div role="status" className="mb-6 rounded-lg border border-sky-300 bg-sky-50 p-4 text-sky-950">{siteContent.announcement}</div>}
      <div className="grid gap-4 sm:grid-cols-3">{[['📅', 'Consultas', 'Agende e acompanhe sem conflitos de horário.'], ['💉', 'Vacinação', 'Carteira digital com doses, lotes e próximas doses.'], ['📋', 'Prontuário', 'Acesso restrito a profissionais com vínculo de atendimento.']].map(([i, t, d]) => <div key={t} className="card"><div className="text-3xl" aria-hidden>{i}</div><h3 className="font-bold">{t}</h3><p>{d}</p></div>)}</div>
      <VaccineSchedule />
      <Card t="Como começar">
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="rounded border border-slate-200 p-4"><div className="mb-2 text-2xl" aria-hidden>1️⃣</div><h3 className="font-bold">Escolha seu perfil</h3><p className="mt-1 text-sm">Cadastre-se como paciente, secretário ou médico e use a plataforma após o login.</p></div>
          <div className="rounded border border-slate-200 p-4"><div className="mb-2 text-2xl" aria-hidden>2️⃣</div><h3 className="font-bold">Complete seus dados</h3><p className="mt-1 text-sm">Informe dados pessoais e, para pacientes, contatos de emergência e informações de saúde relevantes.</p></div>
          <div className="rounded border border-slate-200 p-4"><div className="mb-2 text-2xl" aria-hidden>3️⃣</div><h3 className="font-bold">Use os recursos</h3><p className="mt-1 text-sm">Agende consultas, consulte vacinas e acompanhe seu prontuário dentro da área autenticada.</p></div>
        </div>
        <button className="btn mt-4" onClick={goAuth}>Criar conta ou entrar</button>
      </Card>
      <Card t="Privacidade e segurança">
        <div className="grid gap-4 sm:grid-cols-2">
          <p><b>Dados protegidos:</b> informações clínicas são tratadas com criptografia e acesso restrito aos profissionais com vínculo autorizado.</p>
          <p><b>Cuidados com sua conta:</b> não compartilhe sua senha e encerre a sessão ao usar aparelhos públicos ou compartilhados.</p>
        </div>
      </Card>
      <Card t="Atendimento e emergências">
        <p>Para dúvidas médicas, use os canais autenticados após entrar na sua conta. Em uma emergência que ofereça risco imediato à vida, ligue <b>192 (SAMU)</b> ou <b>193 (Corpo de Bombeiros)</b>. Esta plataforma não substitui atendimento presencial ou de emergência.</p>
      </Card>
      <Card t="Perguntas frequentes">
        <details className="border-b py-2"><summary className="cursor-pointer font-bold">Posso usar o mesmo CPF em perfis diferentes?</summary><p className="mt-2 text-sm">Sim. O mesmo CPF pode ser usado em perfis diferentes, mas não deve haver duplicidade dentro do mesmo perfil.</p></details>
        <details className="border-b py-2"><summary className="cursor-pointer font-bold">A plataforma confirma quais vacinas tomar?</summary><p className="mt-2 text-sm">Não. Consulte o calendário oficial do PNI e confirme recomendações individuais com um profissional de saúde.</p></details>
        <details className="py-2"><summary className="cursor-pointer font-bold">Quem pode ver meu prontuário?</summary><p className="mt-2 text-sm">O prontuário possui acesso restrito e profissional autorizado somente visualiza registros vinculados ao atendimento.</p></details>
      </Card>
    </main>
    <footer className="bg-slate-800 p-4 text-center text-white">DoctorTEC · Dados tratados conforme a LGPD · VLibras e opções de acessibilidade disponíveis</footer></>;
}
export default function App() {
  const [user, setUser] = useState<User | null>(null); const [ready, setReady] = useState(false); const [auth, setAuth] = useState(false);
  const [resetToken, setResetToken] = useState(() => new URLSearchParams(window.location.search).get('reset'));
  useEffect(() => { api('/me').then(setUser).catch(() => {}).finally(() => setReady(true)); }, []);
  if (!ready) return <p className="p-6">Carregando…</p>;
  return <>{resetToken ? <main id="main-content" className="mx-auto max-w-3xl p-4"><ResetPassword token={resetToken} onDone={() => { window.history.replaceState({}, '', window.location.pathname); setResetToken(null); setUser(null); setAuth(true); }} /></main> : user ? <Panel user={user} onOut={() => { setUser(null); setAuth(false); }} /> : auth ? <main id="main-content" className="mx-auto max-w-3xl p-4"><button className="mb-3 underline" onClick={() => setAuth(false)}>← Voltar</button><Auth onLogged={setUser} /></main> : <Landing goAuth={() => setAuth(true)} />}<A11y /></>;
}

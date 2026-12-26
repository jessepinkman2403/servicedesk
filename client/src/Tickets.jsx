import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, useApi, useSubmit } from './api.js';
import { Button, Failed, Field, FormError, Loading, Overdue, PRIORITY, Priority, STATUS, Status, date, useApp } from './ui.jsx';

export function TicketList() {
  const { user, meta } = useApp();
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState(sp.get('q') ?? '');
  const { data, error, loading, reload } = useApi(`/tickets?${sp}`);
  const set = (k, v) => setSp((old) => { const n = new URLSearchParams(old); v ? n.set(k, v) : n.delete(k); if (k !== 'page') n.delete('page'); return n; }, { replace: true });
  useEffect(() => { const t = setTimeout(() => { if (q !== (sp.get('q') ?? '')) set('q', q); }, 300); return () => clearTimeout(t); }, [q]);
  const filtered = ['q', 'status', 'priority', 'category'].some((k) => sp.get(k));
  const pick = (k, label, all, opts) => (
    <Field label={label}><select value={sp.get(k) ?? ''} onChange={(e) => set(k, e.target.value)}><option value="">{all}</option>{opts}</select></Field>
  );
  const page = data?.page ?? 1;
  return (
    <>
      <div className="head">
        <h1>{{ customer: 'My tickets', technician: 'My jobs' }[user.role] ?? 'Tickets'}</h1>
        {user.role === 'customer' ? <Link className="btn" to="/tickets/new">New ticket</Link>
          : user.role !== 'technician' && <a className="btn quiet" href={`/api/tickets/export.csv?${sp}`}>Export CSV</a>}
      </div>
      <div className="filters">
        <Field label="Search"><input type="search" placeholder="Number, title or customer" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
        {pick('status', 'Status', 'All statuses', <>
          <option value="open">All open</option><option value="overdue">Overdue</option><option value="finished">Resolved or closed</option>
          {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</>)}
        {pick('priority', 'Priority', 'All priorities', Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{v}</option>))}
        {pick('category', 'Category', 'All categories', meta.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>))}
      </div>
      {error ? <Failed error={error} retry={reload} /> : !data ? <Loading /> : !data.tickets.length ? (
        <div className="empty">
          <p>{filtered ? 'No tickets match these filters.' : user.role === 'customer' ? 'You have no tickets yet.' : 'No tickets here yet.'}</p>
          {filtered && <button className="btn quiet" onClick={() => { setQ(''); setSp({}); }}>Clear filters</button>}
        </div>
      ) : (
        <section className="card" aria-busy={loading}>
          <ul className="rows">
            {data.tickets.map((t) => (
              <li key={t.id}><Link to={`/tickets/${t.id}`}>
                <span className="grow"><b>{t.title}</b>
                  <small>{t.ticket_no} · {t.category} · {date(t.created_at)}{user.role !== 'customer' && ` · ${t.customer}`}</small>
                  <small>{t.technician ? `Technician: ${t.technician}` : 'Not assigned yet'}</small></span>
                <Priority p={t.priority} />{t.overdue && <Overdue />}<Status s={t.status} />
              </Link></li>
            ))}
          </ul>
          <div className="pager">
            <button className="btn quiet" disabled={page <= 1} onClick={() => set('page', String(page - 1))}>Previous</button>
            <span>{data.total} ticket{data.total === 1 ? '' : 's'}, page {page} of {data.pages}</span>
            <button className="btn quiet" disabled={page >= data.pages} onClick={() => set('page', String(page + 1))}>Next</button>
          </div>
        </section>
      )}
    </>
  );
}

// Used for both creating a ticket and editing one (pass `ticket` and `onDone`).
export function TicketForm({ ticket, onDone }) {
  const { meta, notify } = useApp();
  const go = useNavigate();
  const [f, setF] = useState({ title: ticket?.title ?? '', description: ticket?.description ?? '', category_id: ticket?.category_id ?? '', priority: ticket?.priority ?? 'medium', image: null });
  const [imgError, setImgError] = useState('');
  const [tip, setTip] = useState(null);
  const on = (k) => ({ value: f[k], onChange: (e) => setF({ ...f, [k]: e.target.value }) });
  const { submit, busy, error, fields } = useSubmit(async () => {
    const { image, ...body } = f;
    if (ticket) { await api(`/tickets/${ticket.id}`, body, 'PATCH'); notify('Ticket updated.'); return onDone(); }
    const r = await api('/tickets', f);
    notify(`Ticket ${r.ticket.ticket_no} submitted.`);
    go(`/tickets/${r.ticket.id}`);
  });
  const ask = useSubmit(async () => {
    const s = await api('/assistant/suggest', { message: `${f.title} ${f.description}` });
    const cat = meta.categories.find((c) => c.name === s.category);
    setF((x) => ({ ...x, category_id: cat.id, priority: s.priority }));
    setTip(s);
  });
  const choose = (e) => {
    const file = e.target.files[0];
    setImgError(''); setF((x) => ({ ...x, image: null }));
    if (!file) return;
    const bad = !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ? 'Attach a PNG, JPG or WebP image.' : file.size > 2 * 1024 * 1024 ? 'The image must be 2 MB or smaller.' : '';
    if (bad) { setImgError(bad); e.target.value = ''; return; }
    const r = new FileReader();
    r.onload = () => setF((x) => ({ ...x, image: r.result }));
    r.onerror = () => setImgError('This image could not be read.');
    r.readAsDataURL(file);
  };
  const form = (
    <form onSubmit={submit} noValidate>
      <FormError error={error} />
      <Field label="What is the problem?" error={fields.title}><input maxLength={120} placeholder="For example: AC is not cooling" {...on('title')} /></Field>
      <Field label="Details" error={fields.description} hint="When did it start? What have you tried?"><textarea rows={5} maxLength={4000} {...on('description')} /></Field>
      {!ticket && (
        <div className="suggest">
          <Button type="button" kind="quiet" busy={ask.busy} disabled={(f.title + f.description).trim().length < 5} onClick={ask.submit}>Suggest category and priority</Button>
          <small>Rule-based demo assistant. It matches keywords, so check its choice.</small>
          {ask.error && <p className="alert" role="alert">{ask.error.message}</p>}
          {tip && <p role="status">{tip.matched.length ? `Chosen because you mentioned: ${tip.matched.join(', ')}.` : 'No keywords matched, so these are the defaults.'}
            {tip.safety && <strong> If there is any danger, switch off the power or gas and call emergency services first.</strong>}</p>}
        </div>
      )}
      <div className="two">
        <Field label="Category" error={fields.category_id}><select {...on('category_id')}><option value="">Choose…</option>{meta.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Priority" error={fields.priority}><select {...on('priority')}>{meta.slas.map((s) => <option key={s.priority} value={s.priority}>{PRIORITY[s.priority]} (target {s.hours} h)</option>)}</select></Field>
      </div>
      {!ticket && <Field label="Photo (optional)" error={imgError || fields.image} hint="PNG, JPG or WebP, up to 2 MB."><input type="file" accept="image/png,image/jpeg,image/webp" onChange={choose} /></Field>}
      {f.image && <img className="preview" src={f.image} alt="Selected attachment" />}
      <div className="actions">
        <Button busy={busy}>{ticket ? 'Save changes' : 'Submit ticket'}</Button>
        <button type="button" className="btn quiet" onClick={() => (ticket ? onDone() : go('/tickets'))}>Cancel</button>
      </div>
    </form>
  );
  return ticket ? form : <div className="narrow"><h1>New ticket</h1><section className="card">{form}</section></div>;
}

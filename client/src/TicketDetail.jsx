import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, useApi, useSubmit } from './api.js';
import { Button, Dialog, Failed, Field, FormError, Loading, Overdue, Priority, ROLE, STATUS, Status, date, duration, localInput, useApp } from './ui.jsx';
import { TicketForm } from './Tickets.jsx';

const MOVE = { in_progress: 'Start work', on_hold: 'Put on hold', resolved: 'Mark as resolved', closed: 'Close ticket' };

function StatusDialog({ to, id, onClose, done }) {
  const [note, setNote] = useState('');
  const { user } = useApp();
  const reopen = to === 'reopened';
  const { submit, busy, error, fields } = useSubmit(async () => {
    await (reopen ? api(`/tickets/${id}/reopen`, { reason: note }) : api(`/tickets/${id}/status`, { status: to, note }));
    done(`Status changed to ${STATUS[to]}.`);
  });
  const label = { on_hold: 'Reason', resolved: 'How was it fixed?', reopened: 'What is still wrong?' }[to];
  return (
    <Dialog title={reopen ? 'Reopen this ticket?' : `${user.role === 'customer' ? 'Confirm the fix and close' : MOVE[to]}?`} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <FormError error={error} />
        {to === 'closed' && <p>{user.role === 'customer' ? 'The ticket will close and you can rate the service.' : 'Close this only if the customer has confirmed the fix.'}</p>}
        {label && <Field label={label} error={fields.note || fields.reason} hint="The customer and the team can both see this."><textarea rows={4} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
        <div className="actions"><Button busy={busy}>{reopen ? 'Reopen ticket' : MOVE[to]}</Button><button type="button" className="btn quiet" onClick={onClose}>Cancel</button></div>
      </form>
    </Dialog>
  );
}

function Assign({ t, done }) {
  const { meta, reloadMeta } = useApp();
  const [tech, setTech] = useState(t.technician_id ?? '');
  const [due, setDue] = useState(localInput(t.due_at));
  const { submit, busy, error, fields } = useSubmit(async () => {
    const d = new Date(due);
    await api(`/tickets/${t.id}/assign`, { technician_id: tech, due_at: isNaN(d) ? '' : d.toISOString() });
    reloadMeta();
    done(t.technician_id ? 'Assignment updated.' : 'Technician assigned.');
  });
  return (
    <section className="card">
      <h2>{t.technician_id ? 'Reassign' : 'Assign a technician'}</h2>
      <form onSubmit={submit} noValidate>
        <FormError error={error} />
        <Field label="Technician" error={fields.technician_id}><select value={tech} onChange={(e) => setTech(e.target.value)}><option value="">Choose…</option>{meta.technicians.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.open_tickets} open)</option>)}</select></Field>
        <Field label="Due date" error={fields.due_at} hint="Starts as the SLA target for this priority."><input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
        <Button busy={busy}>{t.technician_id ? 'Update assignment' : 'Assign'}</Button>
      </form>
    </section>
  );
}

function WorkLog({ id, logs, can, done }) {
  const [f, setF] = useState({ note: '', minutes: '' });
  const { submit, busy, error, fields } = useSubmit(async () => { await api(`/tickets/${id}/worklogs`, f); setF({ note: '', minutes: '' }); done('Work logged.'); });
  const total = logs.reduce((a, l) => a + l.minutes, 0);
  return (
    <section className="card">
      <h2>Work log{total > 0 && <span className="muted"> {duration(total)}</span>}</h2>
      {!logs.length && <p className="muted">No work logged yet.</p>}
      <ul className="log">{logs.map((l) => <li key={l.id}><p>{l.note}</p><small>{l.name} · {duration(l.minutes)} · {date(l.created_at)}</small></li>)}</ul>
      {can && (
        <form onSubmit={submit} noValidate>
          <FormError error={error} />
          <Field label="Work done" error={fields.note}><textarea rows={2} maxLength={2000} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
          <Field label="Minutes spent" error={fields.minutes}><input type="number" min="1" max="1440" inputMode="numeric" value={f.minutes} onChange={(e) => setF({ ...f, minutes: e.target.value })} /></Field>
          <Button busy={busy} kind="quiet">Log work</Button>
        </form>
      )}
    </section>
  );
}

function Messages({ id, comments, can, done }) {
  const { user } = useApp();
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const { submit, busy, error, fields } = useSubmit(async () => { await api(`/tickets/${id}/comments`, { body, internal }); setBody(''); done(internal ? 'Internal note added.' : 'Message sent.'); });
  return (
    <section className="card">
      <h2>Messages</h2>
      {!comments.length && <p className="muted">No messages yet.</p>}
      <ul className="log">{comments.map((c) => (
        <li key={c.id} className={c.internal ? 'internal' : ''}><p>{c.body}</p><small>{c.name}, {ROLE[c.role]} · {date(c.created_at)}{c.internal && ' · Internal, hidden from customer'}</small></li>
      ))}</ul>
      {can ? (
        <form onSubmit={submit} noValidate>
          <FormError error={error} />
          <Field label={internal ? 'Internal note' : 'Message'} error={fields.body}><textarea rows={3} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
          {user.role !== 'customer' && <label className="check"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal note (hidden from customer)</label>}
          <Button busy={busy} kind="quiet">{internal ? 'Add note' : 'Send message'}</Button>
        </form>
      ) : <p className="muted">This ticket is closed, so messages are off.</p>}
    </section>
  );
}

function Rate({ id, done }) {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const { submit, busy, error } = useSubmit(async () => { await api(`/tickets/${id}/feedback`, { rating, comment }); done('Thank you for your feedback.'); });
  return (
    <section className="card">
      <h2>Rate this service</h2>
      <form onSubmit={submit} noValidate>
        {error && <p className="alert" role="alert">{error.message}</p>}
        <fieldset className="stars"><legend>Your rating</legend>
          {[1, 2, 3, 4, 5].map((n) => <label key={n} className={n <= rating ? 'on' : ''}><input type="radio" name="rating" checked={rating === n} onChange={() => setRating(n)} aria-label={`${n} out of 5`} />★</label>)}
        </fieldset>
        <Field label="Comment (optional)"><textarea rows={2} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
        <Button busy={busy}>Send rating</Button>
      </form>
    </section>
  );
}

export function TicketDetail() {
  const { id } = useParams();
  const { user, notify } = useApp();
  const { data, error, reload } = useApi(`/tickets/${id}`);
  const [dialog, setDialog] = useState(null);
  const [editing, setEditing] = useState(false);
  if (error) return <div className="empty" role="alert"><p>{error.message}</p><Link className="btn" to="/tickets">Back to tickets</Link></div>;
  if (!data || String(data.ticket.id) !== id) return <Loading />;
  const { ticket: t, can } = data;
  const done = (msg) => { setDialog(null); setEditing(false); notify(msg); reload(); };
  return (
    <>
      <Link className="back" to="/tickets">Back to tickets</Link>
      <div className="head">
        <div><p className="muted">{t.ticket_no}</p><h1>{t.title}</h1><p className="tags"><Status s={t.status} />{t.overdue && <Overdue />}<Priority p={t.priority} /></p></div>
        <div className="actions">
          {can.moves.map((m) => <button key={m} className={`btn ${m === 'on_hold' ? 'quiet' : ''}`} onClick={() => setDialog(m)}>{user.role === 'customer' ? 'Confirm fix and close' : t.status === 'on_hold' ? 'Resume work' : MOVE[m]}</button>)}
          {can.reopen && <button className="btn quiet" onClick={() => setDialog('reopened')}>Reopen</button>}
          {can.edit && !editing && <button className="btn quiet" onClick={() => setEditing(true)}>Edit</button>}
        </div>
      </div>
      {can.reopen_note && <p className="note">{can.reopen_note}</p>}
      {dialog && <StatusDialog to={dialog} id={t.id} onClose={() => setDialog(null)} done={done} />}
      <div className="detail">
        <div>
          {can.rate && <Rate id={t.id} done={done} />}
          <section className="card">
            <h2>{editing ? 'Edit ticket' : 'Problem'}</h2>
            {editing ? <TicketForm ticket={t} onDone={() => { setEditing(false); reload(); }} /> : (
              <><p className="pre">{t.description}</p>{data.has_image && <a href={`/api/tickets/${t.id}/image`} target="_blank" rel="noreferrer"><img className="preview" src={`/api/tickets/${t.id}/image`} alt={`Photo attached to ${t.ticket_no}`} /></a>}</>
            )}
            {t.resolution && <div className="fixed"><h3>Resolution</h3><p className="pre">{t.resolution}</p></div>}
          </section>
          <Messages id={t.id} comments={data.comments} can={can.comment} done={done} />
          {user.role !== 'customer' && <WorkLog id={t.id} logs={data.worklogs} can={can.log} done={done} />}
        </div>
        <div>
          {can.assign && <Assign key={`${t.technician_id}${t.due_at}`} t={t} done={done} />}
          <section className="card">
            <h2>Details</h2>
            <dl className="info">
              <dt>Category</dt><dd>{t.category}</dd>
              <dt>Submitted</dt><dd>{date(t.created_at)}</dd>
              <dt>Due</dt><dd>{date(t.due_at)}</dd>
              <dt>Technician</dt><dd>{t.technician ?? 'Not assigned yet'}</dd>
              {t.contact && <><dt>Customer</dt><dd>{t.customer}<br />{t.contact.email}<br />{t.contact.phone}</dd></>}
            </dl>
            {data.feedback.map((f) => <div key={f.cycle} className="fixed"><h3>Rated {f.rating} out of 5</h3>{f.comment && <p>{f.comment}</p>}</div>)}
          </section>
          <section className="card">
            <h2>Status history</h2>
            <ol className="time">{data.history.map((h) => <li key={h.id}><b>{STATUS[h.to_status]}</b>{h.note && <p>{h.note}</p>}<small>{h.name} · {date(h.created_at)}</small></li>)}</ol>
          </section>
          {data.assignments.length > 1 && <section className="card"><h2>Assignment history</h2><ul className="log">{data.assignments.map((a) => <li key={a.id}><p>{a.technician}, due {date(a.due_at)}</p><small>By {a.assigned_by} · {date(a.created_at)}</small></li>)}</ul></section>}
        </div>
      </div>
    </>
  );
}

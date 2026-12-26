import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { allowedMoves, reopenProblem, FINISHED } from './rules.js';
import { matchFaq, suggest, SUGGESTED } from './assistant.js';

class HttpError extends Error {
  constructor(status, message, fields) { super(message); this.status = status; this.fields = fields; }
}
const fail = (status, message, fields) => { throw new HttpError(status, message, fields); };

const text = (label, min, max) => z.string({ error: `${label} is required.` }).trim()
  .min(min, min === 1 ? `${label} is required.` : `${label} must be at least ${min} characters.`)
  .max(max, `${label} must be at most ${max} characters.`);
const priority = z.enum(['low', 'medium', 'high', 'urgent'], { error: 'Choose a priority.' });
const categoryId = z.coerce.number({ error: 'Choose a category.' }).int().positive('Choose a category.');
const S = {
  register: z.object({
    name: text('Name', 2, 80),
    email: z.string({ error: 'Email is required.' }).trim().toLowerCase().max(200).pipe(z.email('Enter a valid email address.')),
    phone: z.string().trim().max(20).regex(/^[0-9+() -]*$/, 'Enter a valid phone number.').optional(),
    // bcrypt only reads the first 72 bytes
    password: z.string({ error: 'Password is required.' }).min(8, 'Password must be at least 8 characters.')
      .refine((p) => Buffer.byteLength(p) <= 72, 'Password is too long.'),
  }),
  login: z.object({ email: z.string().trim().toLowerCase().min(1, 'Email is required.'), password: z.string().min(1, 'Password is required.').max(200) }),
  ticket: z.object({
    title: text('Title', 5, 120), description: text('Description', 10, 4000),
    category_id: categoryId, priority, image: z.string().nullish(),
  }),
  edit: z.object({ title: text('Title', 5, 120), description: text('Description', 10, 4000), category_id: categoryId, priority }),
  assign: z.object({
    technician_id: z.coerce.number({ error: 'Choose a technician.' }).int().positive('Choose a technician.'),
    due_at: z.iso.datetime({ offset: true, error: 'Choose a valid due date.' }),
  }),
  status: z.object({ status: z.string(), note: z.string().trim().max(2000).optional() }),
  comment: z.object({ body: text('Message', 1, 2000), internal: z.boolean().default(false) }),
  worklog: z.object({
    note: text('Work note', 3, 2000),
    minutes: z.coerce.number({ error: 'Enter the minutes spent.' }).int('Use whole minutes.').min(1, 'Enter at least 1 minute.').max(1440, 'Enter at most 1440 minutes.'),
  }),
  feedback: z.object({ rating: z.coerce.number().int().min(1, 'Choose 1 to 5 stars.').max(5), comment: z.string().trim().max(1000).optional() }),
  reopen: z.object({ reason: text('Reason', 5, 1000) }),
  message: z.object({ message: text('Message', 1, 500) }),
};
const parse = (schema, body) => {
  const r = schema.safeParse(body ?? {});
  if (r.success) return r.data;
  const fields = {};
  for (const i of r.error.issues) fields[i.path[0] ?? 'form'] ??= i.message;
  fail(400, Object.values(fields)[0], fields);
};

const MAX_IMAGE = 2 * 1024 * 1024;
// The type is decided by the file's own bytes, never by what the browser claims.
function readImage(dataUrl) {
  if (!dataUrl) return null;
  const m = /^data:image\/[a-z+]+;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  const bad = (msg) => fail(400, msg, { image: msg });
  if (!m) bad('Attach a PNG, JPG or WebP image.');
  const data = Buffer.from(m[1], 'base64');
  if (data.length > MAX_IMAGE) bad('The image must be 2 MB or smaller.');
  const mime = data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? 'image/png'
    : data.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'image/jpeg'
    : data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : null;
  if (!mime) bad('Attach a PNG, JPG or WebP image.');
  return { mime, data };
}

const LIST = `SELECT t.*, c.name AS category, cu.name AS customer, te.name AS technician,
    (t.status NOT IN ('resolved','closed') AND t.due_at < now()) AS overdue
  FROM tickets t JOIN ticket_categories c ON c.id = t.category_id
  JOIN users cu ON cu.id = t.customer_id LEFT JOIN users te ON te.id = t.technician_id`;
const LABEL = { new: 'New', assigned: 'Assigned', in_progress: 'In progress', on_hold: 'On hold', resolved: 'Resolved', closed: 'Closed', reopened: 'Reopened' };

export function createApp(db, { jwtSecret, production = false, loginLimit = 20 }) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: { directives: {
    'img-src': ["'self'", 'data:', 'blob:'],
    'upgrade-insecure-requests': production ? [] : null,
  } } }));
  app.use(cookieParser());
  app.use(express.json({ limit: '3mb' }));

  const api = express.Router();
  app.use('/api', api);
  api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  api.get('/health', async (req, res) => { await db.query('SELECT 1'); res.json({ ok: true }); });

  // ---------- Authentication ----------
  const limiter = rateLimit({ windowMs: 15 * 60e3, limit: loginLimit, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false,
    message: { error: 'Too many attempts. Please try again in 15 minutes.' } });
  const cookie = { httpOnly: true, sameSite: 'lax', secure: production, path: '/' };
  const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role });
  const signIn = (res, u) => res
    .cookie('session', jwt.sign({ sub: String(u.id) }, jwtSecret, { expiresIn: '8h' }), { ...cookie, maxAge: 8 * 3600e3 })
    .json({ user: publicUser(u) });
  const USER = 'SELECT u.*, r.name AS role FROM users u JOIN roles r ON r.id = u.role_id';
  const dummyHash = bcrypt.hashSync('not-a-real-password', 10);

  api.post('/auth/register', limiter, async (req, res) => {
    const b = parse(S.register, req.body);
    // Public sign-up can only ever create customers.
    const [u] = await db.query(`INSERT INTO users(role_id, name, email, phone, password_hash) VALUES (1,$1,$2,$3,$4)
      ON CONFLICT (email) DO NOTHING RETURNING id, name, email`, [b.name, b.email, b.phone || null, await bcrypt.hash(b.password, 10)]);
    if (!u) fail(409, 'An account with this email already exists.', { email: 'An account with this email already exists.' });
    signIn(res.status(201), { ...u, role: 'customer' });
  });
  api.post('/auth/login', limiter, async (req, res) => {
    const b = parse(S.login, req.body);
    const [u] = await db.query(`${USER} WHERE u.email = $1`, [b.email]);
    // Always compare, so response time does not reveal which emails exist.
    const ok = await bcrypt.compare(b.password, u?.password_hash ?? dummyHash);
    if (!u || !ok) fail(401, 'Incorrect email or password.');
    signIn(res, u);
  });
  api.post('/auth/logout', (req, res) => res.clearCookie('session', cookie).json({ ok: true }));

  api.use(async (req, res, next) => {
    let id;
    try { id = Number(jwt.verify(req.cookies.session ?? '', jwtSecret, { algorithms: ['HS256'] }).sub); } catch { fail(401, 'Please sign in.'); }
    const [u] = await db.query(`${USER} WHERE u.id = $1`, [id]);
    if (!u) fail(401, 'Please sign in.');
    req.user = publicUser(u);
    next();
  });
  const only = (...roles) => (req, res, next) => (roles.includes(req.user.role) ? next() : fail(403, 'Your role does not allow this action.'));

  api.get('/auth/me', (req, res) => res.json({ user: req.user }));
  api.get('/meta', async (req, res) => {
    const staff = ['agent', 'manager'].includes(req.user.role);
    res.json({
      categories: await db.query('SELECT id, name FROM ticket_categories ORDER BY id'),
      slas: await db.query('SELECT priority, hours FROM slas ORDER BY hours'),
      technicians: staff ? await db.query(`SELECT u.id, u.name, count(t.id)::int AS open_tickets FROM users u
        LEFT JOIN tickets t ON t.technician_id = u.id AND t.status NOT IN ('resolved','closed')
        WHERE u.role_id = 3 GROUP BY u.id ORDER BY u.name`) : [],
      faqs: SUGGESTED,
    });
  });

  // ---------- Ticket helpers ----------
  // Every ticket read goes through this, so role visibility is enforced in one place.
  const scope = (user, params) => {
    if (user.role === 'customer') { params.push(user.id); return `t.customer_id = $${params.length}`; }
    if (user.role === 'technician') { params.push(user.id); return `t.technician_id = $${params.length}`; }
    return 'true';
  };
  async function getTicket(q, user, id, lock = false) {
    if (!/^\d{1,9}$/.test(id)) fail(404, 'Ticket not found.');
    const p = [Number(id)];
    const [t] = await q(`${LIST} WHERE t.id = $1 AND ${scope(user, p)} ${lock ? 'FOR UPDATE OF t' : ''}`, p);
    return t ?? fail(404, 'Ticket not found.');
  }
  const notify = async (q, actor, ticket, userIds, message) => {
    for (const id of new Set(userIds)) if (id && id !== actor.id)
      await q('INSERT INTO notifications(user_id, ticket_id, message) VALUES ($1,$2,$3)', [id, ticket.id, `${ticket.ticket_no}: ${message}`]);
  };
  const desk = async (q) => (await q('SELECT id FROM users WHERE role_id IN (2,4)')).map((u) => u.id);
  const history = (q, t, user, to, note) => q('INSERT INTO status_history(ticket_id, user_id, from_status, to_status, note) VALUES ($1,$2,$3,$4,$5)', [t.id, user.id, t.status ?? null, to, note || null]);
  // Runs a change on a locked ticket so two people cannot act on stale data.
  const change = (fn) => async (req, res) => {
    const out = await db.tx(async (q) => fn(q, await getTicket(q, req.user, req.params.id, true), req));
    res.status(req.method === 'POST' && out?.created ? 201 : 200).json({ ok: true });
  };
  const needCategory = async (q, id) => {
    const [c] = await q('SELECT id FROM ticket_categories WHERE id = $1', [id]);
    if (!c) fail(400, 'Choose a category.', { category_id: 'Choose a category.' });
  };

  function filters(req) {
    const p = [];
    const where = [scope(req.user, p)];
    const s = (k) => (typeof req.query[k] === 'string' ? req.query[k].trim() : '');
    if (s('status') === 'open') where.push(`t.status NOT IN ('resolved','closed')`);
    else if (s('status') === 'overdue') where.push(`t.status NOT IN ('resolved','closed') AND t.due_at < now()`);
    else if (s('status') === 'finished') where.push(`t.status IN ('resolved','closed')`);
    else if (s('status')) { p.push(s('status')); where.push(`t.status = $${p.length}`); }
    if (s('priority')) { p.push(s('priority')); where.push(`t.priority = $${p.length}`); }
    if (/^\d{1,9}$/.test(s('category'))) { p.push(Number(s('category'))); where.push(`t.category_id = $${p.length}`); }
    if (s('q')) {
      p.push(`%${s('q').slice(0, 100).replace(/[\\%_]/g, '\\$&')}%`);
      where.push(`(t.title ILIKE $${p.length} OR t.ticket_no ILIKE $${p.length} OR cu.name ILIKE $${p.length})`);
    }
    return { where: where.join(' AND '), p };
  }

  // ---------- Tickets ----------
  const PAGE = 10;
  api.get('/tickets', async (req, res) => {
    const { where, p } = filters(req);
    const page = Math.min(Math.max(parseInt(req.query.page, 10) || 1, 1), 1e6);
    const [{ total }] = await db.query(`SELECT count(*)::int AS total FROM (${LIST} WHERE ${where}) x`, p);
    const tickets = await db.query(`${LIST} WHERE ${where} ORDER BY t.created_at DESC, t.id DESC LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`, p);
    res.json({ tickets, total, page, pages: Math.max(1, Math.ceil(total / PAGE)) });
  });

  api.get('/tickets/export.csv', only('agent', 'manager'), async (req, res) => {
    const { where, p } = filters(req);
    const rows = await db.query(`${LIST} WHERE ${where} ORDER BY t.id`, p);
    const cols = ['ticket_no', 'title', 'category', 'priority', 'status', 'overdue', 'customer', 'technician', 'created_at', 'due_at', 'resolved_at', 'reopen_count'];
    const cell = (v) => {
      let s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stops spreadsheets running user text as a formula
      return `"${s.replaceAll('"', '""')}"`;
    };
    res.set('Content-Type', 'text/csv; charset=utf-8').attachment('tickets.csv')
      .send('\ufeff' + [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n'));
  });

  api.post('/tickets', only('customer'), async (req, res) => {
    const b = parse(S.ticket, req.body);
    const img = readImage(b.image);
    const ticket = await db.tx(async (q) => {
      await needCategory(q, b.category_id);
      const [t] = await q(`INSERT INTO tickets(customer_id, category_id, priority, title, description, due_at)
        SELECT $1::int, $2::int, s.priority, $4::text, $5::text, now() + s.hours * interval '1 hour' FROM slas s WHERE s.priority = $3
        RETURNING id, ticket_no`, [req.user.id, b.category_id, b.priority, b.title, b.description]);
      if (img) await q('INSERT INTO attachments(ticket_id, mime, data) VALUES ($1,$2,$3)', [t.id, img.mime, img.data]);
      await history(q, t, req.user, 'new', 'Ticket submitted');
      await notify(q, req.user, t, await desk(q), `New ${b.priority} priority ticket "${b.title}"`);
      return t;
    });
    res.status(201).json({ ticket });
  });

  api.get('/tickets/:id', async (req, res) => {
    const t = await getTicket(db.query, req.user, req.params.id);
    const customer = req.user.role === 'customer';
    const who = 'JOIN users u ON u.id = x.user_id JOIN roles r ON r.id = u.role_id WHERE x.ticket_id = $1';
    const [contact] = customer ? [] : await db.query('SELECT email, phone FROM users WHERE id = $1', [t.customer_id]);
    const problem = reopenProblem(t);
    const feedback = await db.query('SELECT cycle, rating, comment, created_at FROM feedback WHERE ticket_id = $1 ORDER BY cycle', [t.id]);
    res.json({
      ticket: { ...t, contact },
      has_image: (await db.query('SELECT 1 AS x FROM attachments WHERE ticket_id = $1', [t.id])).length > 0,
      comments: await db.query(`SELECT x.id, x.body, x.internal, x.created_at, u.name, r.name AS role FROM ticket_comments x ${who} ${customer ? 'AND NOT x.internal' : ''} ORDER BY x.id`, [t.id]),
      worklogs: customer ? [] : await db.query(`SELECT x.id, x.note, x.minutes, x.created_at, u.name FROM work_logs x ${who} ORDER BY x.id`, [t.id]),
      history: await db.query(`SELECT x.id, x.from_status, x.to_status, x.note, x.created_at, u.name FROM status_history x ${who} ORDER BY x.id`, [t.id]),
      assignments: customer ? [] : await db.query(`SELECT a.id, a.due_at, a.created_at, te.name AS technician, by_u.name AS assigned_by FROM assignments a
        JOIN users te ON te.id = a.technician_id JOIN users by_u ON by_u.id = a.assigned_by WHERE a.ticket_id = $1 ORDER BY a.id`, [t.id]),
      feedback,
      can: {
        moves: allowedMoves(req.user.role, t),
        edit: canEdit(req.user, t),
        assign: ['agent', 'manager'].includes(req.user.role) && !FINISHED.includes(t.status),
        log: canLog(req.user, t),
        comment: t.status !== 'closed',
        rate: customer && t.status === 'closed' && !feedback.some((f) => f.cycle === t.reopen_count),
        reopen: customer && !problem,
        reopen_note: customer && FINISHED.includes(t.status) ? problem : null,
      },
    });
  });

  api.get('/tickets/:id/image', async (req, res) => {
    const t = await getTicket(db.query, req.user, req.params.id);
    const [a] = await db.query('SELECT mime, data FROM attachments WHERE ticket_id = $1', [t.id]);
    if (!a) fail(404, 'This ticket has no image.');
    res.set('Content-Type', a.mime).send(Buffer.from(a.data));
  });

  const canEdit = (user, t) => (user.role === 'customer' ? t.status === 'new' : ['agent', 'manager'].includes(user.role) && !FINISHED.includes(t.status));
  const canLog = (user, t) => user.role === 'technician' && ['in_progress', 'on_hold'].includes(t.status);

  api.patch('/tickets/:id', change(async (q, t, req) => {
    if (!canEdit(req.user, t)) fail(409, 'This ticket can no longer be edited.');
    const b = parse(S.edit, req.body);
    await needCategory(q, b.category_id);
    // A new priority resets the SLA due date, counted from when the ticket was submitted.
    await q(`UPDATE tickets SET title=$2, description=$3, category_id=$4, priority=$5::text, updated_at=now(),
      due_at = CASE WHEN priority <> $5::text THEN created_at + (SELECT hours FROM slas WHERE slas.priority = $5::text) * interval '1 hour' ELSE due_at END
      WHERE id=$1`, [t.id, b.title, b.description, b.category_id, b.priority]);
    if (b.priority !== t.priority) await notify(q, req.user, t, [t.customer_id, t.technician_id], `Priority changed from ${t.priority} to ${b.priority}`);
  }));

  api.post('/tickets/:id/assign', only('agent', 'manager'), change(async (q, t, req) => {
    if (FINISHED.includes(t.status)) fail(409, 'Resolved and closed tickets cannot be assigned.');
    const b = parse(S.assign, req.body);
    if (new Date(b.due_at) <= new Date()) fail(400, 'The due date must be in the future.', { due_at: 'The due date must be in the future.' });
    const [tech] = await q('SELECT id, name FROM users WHERE id = $1 AND role_id = 3', [b.technician_id]);
    if (!tech) fail(400, 'Choose a technician.', { technician_id: 'Choose a technician.' });
    const moved = t.technician_id !== tech.id;
    // A different technician has not started yet, so the ticket goes back to "assigned".
    const status = moved || ['new', 'reopened'].includes(t.status) ? 'assigned' : t.status;
    await q('UPDATE tickets SET technician_id=$2, due_at=$3, status=$4, updated_at=now() WHERE id=$1', [t.id, tech.id, b.due_at, status]);
    await q('INSERT INTO assignments(ticket_id, technician_id, assigned_by, due_at) VALUES ($1,$2,$3,$4)', [t.id, tech.id, req.user.id, b.due_at]);
    if (status !== t.status) await history(q, t, req.user, status, `Assigned to ${tech.name}`);
    await notify(q, req.user, t, [tech.id], `${moved ? 'Assigned to you' : 'Assignment updated'}: "${t.title}"`);
    if (moved) await notify(q, req.user, t, [t.customer_id], `${tech.name} has been assigned to your ticket`);
    if (moved) await notify(q, req.user, t, [t.technician_id], 'Reassigned to another technician');
  }));

  api.post('/tickets/:id/status', change(async (q, t, req) => {
    const b = parse(S.status, req.body);
    if (!allowedMoves(req.user.role, t).includes(b.status)) fail(409, `You cannot move this ticket from ${LABEL[t.status]} to ${LABEL[b.status] ?? 'that status'}.`);
    if (b.status === 'resolved' && (b.note?.length ?? 0) < 5) fail(400, 'Describe how the issue was resolved.', { note: 'Describe how the issue was resolved.' });
    if (b.status === 'on_hold' && !b.note) fail(400, 'Give a reason for putting this on hold.', { note: 'Give a reason for putting this on hold.' });
    await q(`UPDATE tickets SET status=$2::text, updated_at=now(),
      resolution = CASE WHEN $2::text='resolved' THEN $3::text ELSE resolution END,
      resolved_at = CASE WHEN $2::text='resolved' THEN now() ELSE resolved_at END,
      closed_at = CASE WHEN $2::text='closed' THEN now() ELSE closed_at END WHERE id=$1`, [t.id, b.status, b.note || null]);
    await history(q, t, req.user, b.status, b.note);
    await notify(q, req.user, t, [t.customer_id, t.technician_id], b.status === 'resolved' ? 'Resolved. Please check and confirm the fix' : `Status changed to ${LABEL[b.status]}`);
    if (b.status === 'resolved') await notify(q, req.user, t, await desk(q), 'Resolved, waiting for the customer to confirm');
  }));

  api.post('/tickets/:id/reopen', only('customer'), change(async (q, t, req) => {
    const b = parse(S.reopen, req.body);
    const problem = reopenProblem(t);
    if (problem) fail(409, problem);
    await q(`UPDATE tickets SET status='reopened', reopen_count=reopen_count+1, resolution=NULL, resolved_at=NULL, closed_at=NULL, updated_at=now(),
      due_at = now() + (SELECT hours FROM slas WHERE slas.priority = tickets.priority) * interval '1 hour' WHERE id=$1`, [t.id]);
    await history(q, t, req.user, 'reopened', b.reason);
    await notify(q, req.user, t, [t.technician_id, ...(await desk(q))], `Reopened by the customer: ${b.reason.slice(0, 120)}`);
  }));

  api.post('/tickets/:id/comments', change(async (q, t, req) => {
    const b = parse(S.comment, req.body);
    if (t.status === 'closed') fail(409, 'This ticket is closed.');
    const internal = b.internal && req.user.role !== 'customer';
    await q('INSERT INTO ticket_comments(ticket_id, user_id, body, internal) VALUES ($1,$2,$3,$4)', [t.id, req.user.id, b.body, internal]);
    const to = req.user.role === 'customer' && !t.technician_id ? await desk(q) : [t.technician_id, internal ? null : t.customer_id];
    await notify(q, req.user, t, to, `${internal ? 'Internal note' : 'New message'} from ${req.user.name}`);
    return { created: true };
  }));

  api.post('/tickets/:id/worklogs', only('technician'), change(async (q, t, req) => {
    const b = parse(S.worklog, req.body);
    if (!canLog(req.user, t)) fail(409, 'Start work on this ticket before logging time.');
    await q('INSERT INTO work_logs(ticket_id, user_id, note, minutes) VALUES ($1,$2,$3,$4)', [t.id, req.user.id, b.note, b.minutes]);
    return { created: true };
  }));

  api.post('/tickets/:id/feedback', only('customer'), change(async (q, t, req) => {
    const b = parse(S.feedback, req.body);
    if (t.status !== 'closed') fail(409, 'You can rate a ticket once it is closed.');
    const [f] = await q('INSERT INTO feedback(ticket_id, cycle, rating, comment) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id', [t.id, t.reopen_count, b.rating, b.comment || null]);
    if (!f) fail(409, 'You have already rated this ticket.');
    await notify(q, req.user, t, [t.technician_id, ...(await desk(q))], `Rated ${b.rating} out of 5`);
    return { created: true };
  }));

  // ---------- Notifications ----------
  api.get('/notifications', async (req, res) => {
    const [{ unread }] = await db.query('SELECT count(*)::int AS unread FROM notifications WHERE user_id=$1 AND NOT read', [req.user.id]);
    res.json({ unread, items: await db.query('SELECT id, ticket_id, message, read, created_at FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 30', [req.user.id]) });
  });
  api.post('/notifications/read', async (req, res) => {
    await db.query('UPDATE notifications SET read=true WHERE user_id=$1 AND NOT read', [req.user.id]);
    res.json({ ok: true });
  });

  // ---------- Dashboard: always computed from the ticket records ----------
  api.get('/dashboard', async (req, res) => {
    const p = [];
    const w = scope(req.user, p);
    const [counts] = await db.query(`SELECT count(*)::int AS total,
      count(*) FILTER (WHERE t.status NOT IN ('resolved','closed'))::int AS open,
      count(*) FILTER (WHERE t.status NOT IN ('resolved','closed') AND t.due_at < now())::int AS overdue,
      count(*) FILTER (WHERE t.status IN ('resolved','closed'))::int AS finished,
      count(*) FILTER (WHERE t.status = 'new')::int AS unassigned,
      round((avg(extract(epoch FROM t.resolved_at - t.created_at)) / 3600)::numeric, 1)::float AS avg_hours,
      round(100.0 * count(*) FILTER (WHERE t.resolved_at <= t.due_at) / nullif(count(t.resolved_at), 0))::int AS sla_pct
      FROM tickets t WHERE ${w}`, p);
    const [rating] = await db.query(`SELECT round(avg(f.rating), 1)::float AS avg, count(*)::int AS n FROM feedback f JOIN tickets t ON t.id = f.ticket_id WHERE ${w}`, p);
    const out = {
      counts, rating,
      by_status: await db.query(`SELECT t.status AS key, count(*)::int AS n FROM tickets t WHERE ${w} GROUP BY 1`, p),
      by_category: await db.query(`SELECT c.name AS key, count(*)::int AS n FROM tickets t JOIN ticket_categories c ON c.id=t.category_id WHERE ${w} GROUP BY 1 ORDER BY 2 DESC, 1`, p),
      attention: await db.query(`${LIST} WHERE ${w} AND t.status NOT IN ('resolved','closed') ORDER BY t.due_at LIMIT 5`, p),
    };
    if (req.user.role === 'manager') {
      out.trend = await db.query(`SELECT to_char(d, 'YYYY-MM-DD') AS day,
        (SELECT count(*)::int FROM tickets WHERE created_at >= d AND created_at < d + interval '1 day') AS created,
        (SELECT count(*)::int FROM tickets WHERE resolved_at >= d AND resolved_at < d + interval '1 day') AS resolved
        FROM generate_series(date_trunc('day', now()) - interval '13 days', date_trunc('day', now()), interval '1 day') d ORDER BY d`);
      out.technicians = await db.query(`SELECT u.id, u.name,
        (SELECT count(*)::int FROM tickets t WHERE t.technician_id=u.id AND t.status NOT IN ('resolved','closed')) AS open,
        (SELECT count(*)::int FROM tickets t WHERE t.technician_id=u.id AND t.status NOT IN ('resolved','closed') AND t.due_at < now()) AS overdue,
        (SELECT count(*)::int FROM tickets t WHERE t.technician_id=u.id AND t.status IN ('resolved','closed')) AS finished,
        (SELECT coalesce(sum(minutes),0)::int FROM work_logs w WHERE w.user_id=u.id) AS minutes,
        (SELECT round(avg(f.rating),1)::float FROM feedback f JOIN tickets t ON t.id=f.ticket_id WHERE t.technician_id=u.id) AS rating
        FROM users u WHERE u.role_id=3 ORDER BY u.name`);
    }
    res.json(out);
  });

  // ---------- Assistant (rule-based demo) ----------
  api.post('/assistant/suggest', (req, res) => res.json(suggest(parse(z.object({ message: text('Description', 5, 4200) }), req.body).message)));
  api.post('/assistant/chat', async (req, res) => {
    const { message } = parse(S.message, req.body);
    const no = /TKT-?(\d{1,9})/i.exec(message);
    if (no) {
      const p = [`TKT-${no[1].padStart(6, '0')}`];
      const [t] = await db.query(`${LIST} WHERE t.ticket_no = $1 AND ${scope(req.user, p)}`, p);
      if (!t) return res.json({ reply: `I can't find ${p[0]} among the tickets you can see. Please check the number.` });
      const due = FINISHED.includes(t.status) ? '' : t.overdue ? ' It is past its due date.' : '';
      return res.json({ reply: `${t.ticket_no} "${t.title}" is ${LABEL[t.status]}. ${t.technician ? `Technician: ${t.technician}.` : 'No technician is assigned yet.'}${due}`, ticket_id: t.id });
    }
    if (/\b(my|open|overdue|all) tickets?\b|how many/i.test(message)) {
      const p = [];
      const [c] = await db.query(`SELECT count(*) FILTER (WHERE t.status NOT IN ('resolved','closed'))::int AS open,
        count(*) FILTER (WHERE t.status NOT IN ('resolved','closed') AND t.due_at < now())::int AS overdue FROM tickets t WHERE ${scope(req.user, p)}`, p);
      return res.json({ reply: `You can see ${c.open} open ticket${c.open === 1 ? '' : 's'}, of which ${c.overdue} ${c.overdue === 1 ? 'is' : 'are'} overdue. For one ticket, send me its number, for example TKT-001001.` });
    }
    const faq = matchFaq(message);
    res.json(faq ? { reply: faq.a } : { reply: 'Sorry, I don\'t have an answer for that. Try one of these questions, send a ticket number, or add a message on your ticket to reach the team.', suggestions: SUGGESTED });
  });

  api.use((req, res) => res.status(404).json({ error: 'Not found.' }));

  // ---------- React build ----------
  const dist = fileURLToPath(new URL('../client/dist', import.meta.url));
  if (existsSync(dist)) {
    app.use(express.static(dist));
    app.use((req, res, next) => (req.method === 'GET' ? res.sendFile('index.html', { root: dist }) : next()));
  }

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, fields: err.fields });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'The upload is too large. Images must be 2 MB or smaller.' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request.' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });
  return app;
}

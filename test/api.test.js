// Acceptance tests from the project brief, run against the real API and an in-memory database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from '../server/db.js';
import { createApp } from '../server/app.js';
import { seed } from '../server/seed.js';

let db, server, base;
const as = {};
const call = (cookie) => async (method, path, body) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) }, body: body && JSON.stringify(body) });
  const type = r.headers.get('content-type') ?? '';
  return { status: r.status, body: type.includes('json') ? await r.json() : await r.text(), cookie: r.headers.get('set-cookie')?.split(';')[0] };
};
const T = { title: 'Heater is broken', description: 'It does not turn on at all.', category_id: 1, priority: 'high' };
const due = () => new Date(Date.now() + 864e5).toISOString();
const newTicket = async (who = as.customer) => (await who('POST', '/tickets', T)).body.ticket;
let techId, tech2Id;

before(async () => {
  db = await createDb({ url: process.env.TEST_DATABASE_URL ?? '', dir: 'memory://' });
  await seed(db);
  server = createApp(db, { jwtSecret: 'test', loginLimit: 100 }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}/api`;
  for (const u of ['customer', 'customer2', 'agent', 'technician', 'technician2', 'manager']) {
    const r = await call()('POST', '/auth/login', { email: `${u}@demo.test`, password: 'Demo@1234' });
    assert.equal(r.status, 200);
    as[u] = call(r.cookie);
  }
  techId = (await as.technician('GET', '/auth/me')).body.user.id;
  tech2Id = (await as.technician2('GET', '/auth/me')).body.user.id;
});
after(async () => { server.close(); server.closeAllConnections(); await db.close(); });

async function resolved() {
  const t = await newTicket();
  assert.equal((await as.agent('POST', `/tickets/${t.id}/assign`, { technician_id: techId, due_at: due() })).status, 200);
  assert.equal((await as.technician('POST', `/tickets/${t.id}/status`, { status: 'in_progress' })).status, 200);
  assert.equal((await as.technician('POST', `/tickets/${t.id}/worklogs`, { note: 'Replaced fuse', minutes: 30 })).status, 201);
  assert.equal((await as.technician('POST', `/tickets/${t.id}/status`, { status: 'resolved', note: 'Replaced the fuse' })).status, 200);
  return t;
}

test('1. every ticket gets a unique number, even when submitted together', async () => {
  const all = await Promise.all(Array.from({ length: 15 }, () => newTicket()));
  assert.equal(new Set(all.map((t) => t.ticket_no)).size, 15);
  assert.match(all[0].ticket_no, /^TKT-\d{6}$/);
});

test('2. customers see only their own tickets; staff access follows roles', async () => {
  const t = await newTicket();
  for (const who of ['customer2', 'technician']) assert.equal((await as[who]('GET', `/tickets/${t.id}`)).status, 404);
  assert.equal((await as.customer2('POST', `/tickets/${t.id}/comments`, { body: 'hi' })).status, 404);
  assert.equal((await as.agent('GET', `/tickets/${t.id}`)).status, 200);
  assert.equal((await as.customer('POST', `/tickets/${t.id}/assign`, { technician_id: techId, due_at: due() })).status, 403);
  assert.equal((await as.agent('POST', '/tickets', T)).status, 403);
  assert.equal((await as.technician('GET', '/tickets/export.csv')).status, 403);
  assert.equal((await call()('GET', '/tickets')).status, 401);
  const chat = await as.customer2('POST', '/assistant/chat', { message: `status of ${t.ticket_no}` });
  assert.match(chat.body.reply, /can't find/);
});

test('3. status changes are recorded and invalid moves are rejected', async () => {
  const t = await resolved();
  const { body } = await as.customer('GET', `/tickets/${t.id}`);
  assert.deepEqual(body.history.map((h) => h.to_status), ['new', 'assigned', 'in_progress', 'resolved']);
  assert.deepEqual(body.worklogs, []);
  assert.equal((await as.technician('POST', `/tickets/${t.id}/status`, { status: 'closed' })).status, 409);
  const fresh = await newTicket();
  assert.equal((await as.manager('POST', `/tickets/${fresh.id}/status`, { status: 'resolved', note: 'skip ahead' })).status, 409);
});

test('4. manager can reassign and see overdue tickets', async () => {
  const t = await newTicket();
  await as.manager('POST', `/tickets/${t.id}/assign`, { technician_id: techId, due_at: due() });
  assert.equal((await as.manager('POST', `/tickets/${t.id}/assign`, { technician_id: tech2Id, due_at: due() })).status, 200);
  assert.equal((await as.technician('GET', `/tickets/${t.id}`)).status, 404);
  assert.equal((await as.technician2('GET', `/tickets/${t.id}`)).status, 200);
  assert.equal((await as.manager('POST', `/tickets/${t.id}/assign`, { technician_id: techId, due_at: '2020-01-01T00:00:00Z' })).status, 400);
  const { body } = await as.manager('GET', '/tickets?status=overdue');
  assert.ok(body.total > 0 && body.tickets.every((x) => x.overdue));
});

test('5. closed tickets can be rated once and reopened under the rules', async () => {
  const t = await resolved();
  const p = `/tickets/${t.id}`;
  assert.equal((await as.customer('POST', `${p}/feedback`, { rating: 5 })).status, 409);
  const finish = async () => {
    await as.technician('POST', `${p}/status`, { status: 'in_progress' });
    await as.technician('POST', `${p}/status`, { status: 'resolved', note: 'Fixed it again' });
    return as.customer('POST', `${p}/status`, { status: 'closed' });
  };
  assert.equal((await as.customer('POST', `${p}/status`, { status: 'closed' })).status, 200);
  assert.equal((await as.customer('POST', `${p}/feedback`, { rating: 6 })).status, 400);
  assert.equal((await as.customer('POST', `${p}/feedback`, { rating: 5 })).status, 201);
  assert.equal((await as.customer('POST', `${p}/feedback`, { rating: 1 })).status, 409);
  assert.equal((await as.agent('POST', `${p}/reopen`, { reason: 'not allowed' })).status, 403);
  for (let i = 0; i < 2; i++) {
    assert.equal((await as.customer('POST', `${p}/reopen`, { reason: 'Broken again' })).status, 200);
    assert.equal((await finish()).status, 200);
  }
  assert.equal((await as.customer('POST', `${p}/reopen`, { reason: 'Third time' })).status, 409);
  const old = await resolved();
  await db.query(`UPDATE tickets SET resolved_at = now() - interval '8 days' WHERE id = $1`, [old.id]);
  assert.equal((await as.customer('POST', `/tickets/${old.id}/reopen`, { reason: 'Too late now' })).status, 409);
});

test('6. dashboard counts match ticket records for every role', async () => {
  for (const who of ['customer', 'agent', 'technician', 'manager']) {
    const d = (await as[who]('GET', '/dashboard')).body;
    const total = async (s) => (await as[who]('GET', `/tickets?status=${s}`)).body.total;
    assert.equal(d.counts.total, await total(''));
    assert.equal(d.counts.open, await total('open'));
    assert.equal(d.counts.overdue, await total('overdue'));
    assert.equal(d.counts.finished, await total('finished'));
    assert.equal(d.by_status.reduce((a, x) => a + x.n, 0), d.counts.total);
    for (const s of d.by_status) assert.equal(s.n, await total(s.key));
  }
});

test('internal notes stay hidden from customers', async () => {
  const t = await newTicket();
  await as.agent('POST', `/tickets/${t.id}/comments`, { body: 'secret note', internal: true });
  await as.agent('POST', `/tickets/${t.id}/comments`, { body: 'public note' });
  assert.deepEqual((await as.customer('GET', `/tickets/${t.id}`)).body.comments.map((c) => c.body), ['public note']);
  assert.equal((await as.agent('GET', `/tickets/${t.id}`)).body.comments.length, 2);
});

test('sign-up only creates customers, and passwords are hashed', async () => {
  const r = await call()('POST', '/auth/register', { name: 'New Person', email: 'NEW@demo.test', password: 'longenough', role: 'manager', role_id: 4 });
  assert.equal(r.status, 201);
  assert.equal(r.body.user.role, 'customer');
  const [u] = await db.query(`SELECT password_hash FROM users WHERE email='new@demo.test'`);
  assert.match(u.password_hash, /^\$2/);
  assert.equal((await call()('POST', '/auth/login', { email: 'new@demo.test', password: 'wrong' })).status, 401);
});

test('input is validated: fields, images, search text and CSV formulas', async () => {
  const bad = await as.customer('POST', '/tickets', { title: 'x' });
  assert.equal(bad.status, 400);
  assert.ok(bad.body.fields.title && bad.body.fields.description && bad.body.fields.priority);
  const fake = 'data:image/png;base64,' + Buffer.from('<script>alert(1)</script>').toString('base64');
  assert.equal((await as.customer('POST', '/tickets', { ...T, image: fake })).status, 400);
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const { ticket } = (await as.customer('POST', '/tickets', { ...T, title: '=1+1 formula', image: png })).body;
  assert.equal((await as.customer('GET', `/tickets/${ticket.id}/image`)).status, 200);
  assert.equal((await as.customer2('GET', `/tickets/${ticket.id}/image`)).status, 404);
  assert.equal((await as.agent('GET', `/tickets?q=${encodeURIComponent("' OR 1=1 --")}`)).body.total, 0);
  assert.match((await as.agent('GET', '/tickets/export.csv')).body, /"'=1\+1 formula"/);
});

test('editing: customers only while new, and priority resets the due date', async () => {
  const t = await newTicket();
  assert.equal((await as.customer('PATCH', `/tickets/${t.id}`, { ...T, priority: 'urgent' })).status, 200);
  const { ticket } = (await as.customer('GET', `/tickets/${t.id}`)).body;
  assert.equal(Math.round((new Date(ticket.due_at) - new Date(ticket.created_at)) / 36e5), 8);
  await as.agent('POST', `/tickets/${t.id}/assign`, { technician_id: techId, due_at: due() });
  assert.equal((await as.customer('PATCH', `/tickets/${t.id}`, T)).status, 409);
});

test('assistant suggests a category and priority, and answers FAQs', async () => {
  const s = (await as.customer('POST', '/assistant/suggest', { message: 'Sparks and smoke, the AC is broken' })).body;
  assert.equal(s.category, 'Repair');
  assert.equal(s.priority, 'urgent');
  assert.match((await as.customer('POST', '/assistant/chat', { message: 'How do I reopen a ticket?' })).body.reply, /within 7 days/);
});

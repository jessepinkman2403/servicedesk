import bcrypt from 'bcryptjs';

// Entirely fictional people and tickets. Runs only when there are no users.
export async function seed(db, password = 'Demo@1234') {
  const [{ n }] = await db.query('SELECT count(*)::int AS n FROM users');
  if (n) return false;
  const hash = await bcrypt.hash(password, 10);
  await db.tx(async (q) => {
    const user = async (role, name, email) => (await q('INSERT INTO users(role_id,name,email,phone,password_hash) VALUES ($1,$2,$3,$4,$5) RETURNING id', [role, name, email, '555-0100', hash]))[0].id;
    const C = [await user(1, 'Asha Demo', 'customer@demo.test'), await user(1, 'Rohan Sample', 'customer2@demo.test')];
    const agent = await user(2, 'Helen Desk', 'agent@demo.test');
    const T = [await user(3, 'Tariq Field', 'technician@demo.test'), await user(3, 'Mina Tools', 'technician2@demo.test')];
    await user(4, 'Morgan Lead', 'manager@demo.test');
    const cats = Object.fromEntries((await q('SELECT id, name FROM ticket_categories')).map((c) => [c.name, c.id]));
    const sla = Object.fromEntries((await q('SELECT priority, hours FROM slas')).map((s) => [s.priority, s.hours]));

    // [customer, category, priority, title, status, technician, created hours ago, hours to resolve, rating]
    const rows = [
      [0, 'Repair', 'high', 'AC is not cooling the living room', 'closed', 0, 300, 20, 5],
      [1, 'Billing', 'low', 'Charged twice on the last invoice', 'closed', 1, 280, 60, 4],
      [0, 'Connectivity', 'urgent', 'No internet since this morning', 'closed', 0, 250, 6, 5],
      [1, 'Installation', 'medium', 'Water purifier installation request', 'closed', 1, 220, 90, 3],
      [0, 'Product defect', 'medium', 'Washing machine door has a crack', 'closed', 1, 190, 50, 4],
      [1, 'Repair', 'high', 'Refrigerator making a loud noise', 'resolved', 0, 120, 30, null],
      [0, 'Connectivity', 'medium', 'Wifi signal is weak upstairs', 'resolved', 1, 90, 40, null],
      [1, 'Repair', 'high', 'Water heater is leaking', 'in_progress', 0, 60, null, null],
      [0, 'Repair', 'medium', 'Dishwasher stops mid cycle', 'on_hold', 1, 96, null, null],
      [1, 'Installation', 'medium', 'Mount the new split AC unit', 'assigned', 0, 20, null, null],
      [0, 'Connectivity', 'high', 'Router disconnects every hour', 'in_progress', 0, 10, null, null],
      [0, 'Billing', 'low', 'Question about the service plan', 'new', null, 5, null, null],
      [1, 'Product defect', 'medium', 'Remote control buttons do not respond', 'new', null, 3, null, null],
      [1, 'Repair', 'urgent', 'Sparks from the washing machine plug', 'new', null, 1, null, null],
    ];
    const now = Date.now();
    for (const [c, cat, pri, title, status, tech, ago, took, rating] of rows) {
      const at = (h) => new Date(now - ago * 36e5 + h * 36e5).toISOString();
      const done = took != null;
      const [t] = await q(`INSERT INTO tickets(customer_id,category_id,priority,title,description,status,technician_id,due_at,resolution,resolved_at,closed_at,created_at,updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12) RETURNING id`,
        [C[c], cats[cat], pri, title, `${title}. This is a demo ticket with fictional details.`, status, tech == null ? null : T[tech], at(sla[pri]),
          done ? 'Inspected on site, fixed the fault and tested it with the customer.' : null, done ? at(took) : null, status === 'closed' ? at(took + 2) : null, at(0)]);
      const hist = (u, from, to, note, h) => q('INSERT INTO status_history(ticket_id,user_id,from_status,to_status,note,created_at) VALUES ($1,$2,$3,$4,$5,$6)', [t.id, u, from, to, note, at(h)]);
      await hist(C[c], null, 'new', 'Ticket submitted', 0);
      if (tech == null) continue;
      await q('INSERT INTO assignments(ticket_id,technician_id,assigned_by,due_at,created_at) VALUES ($1,$2,$3,$4,$5)', [t.id, T[tech], agent, at(sla[pri]), at(0.5)]);
      await hist(agent, 'new', 'assigned', 'Technician assigned', 0.5);
      if (status === 'assigned') continue;
      await hist(T[tech], 'assigned', 'in_progress', null, 1);
      await q('INSERT INTO work_logs(ticket_id,user_id,note,minutes,created_at) VALUES ($1,$2,$3,$4,$5)', [t.id, T[tech], 'Inspected the unit and checked the main parts.', 45, at(2)]);
      await q('INSERT INTO ticket_comments(ticket_id,user_id,body,internal,created_at) VALUES ($1,$2,$3,false,$4)', [t.id, T[tech], 'I have looked at the problem and will keep you updated here.', at(2)]);
      if (status === 'on_hold') await hist(T[tech], 'in_progress', 'on_hold', 'Waiting for a spare part', 3);
      if (done) await hist(T[tech], 'in_progress', 'resolved', 'Fixed and tested', took);
      if (status === 'closed') await hist(C[c], 'resolved', 'closed', 'Customer confirmed the fix', took + 2);
      if (rating) await q('INSERT INTO feedback(ticket_id,cycle,rating,comment,created_at) VALUES ($1,0,$2,$3,$4)', [t.id, rating, rating > 3 ? 'Quick and polite service.' : 'Fixed, but later than promised.', at(took + 3)]);
    }
  });
  return true;
}

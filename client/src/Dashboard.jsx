import { Link, useNavigate } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, LabelList, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useApi } from './api.js';
import { Failed, Loading, Overdue, Priority, STATUS, Status, date, duration, useApp } from './ui.jsx';

const BLUE = '#257de0', ORANGE = '#f47230', INK = '#51606f', GRID = '#e3e8ed';
const tick = { fill: INK, fontSize: 12 };

function Bars({ title, rows }) {
  return (
    <section className="card">
      <h2>{title}</h2>
      <ResponsiveContainer width="100%" height={rows.length * 34 + 10}>
        <BarChart data={rows} layout="vertical" margin={{ right: 34 }} accessibilityLayer>
          <XAxis type="number" hide allowDecimals={false} />
          <YAxis type="category" dataKey="key" width={104} tick={tick} axisLine={false} tickLine={false} />
          <Tooltip cursor={{ fill: '#f1f5f9' }} />
          <Bar dataKey="n" name="Tickets" fill={BLUE} barSize={16} radius={[0, 4, 4, 0]} isAnimationActive={false}>
            <LabelList dataKey="n" position="right" fill="#1b2733" fontSize={12} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </section>
  );
}

export function Dashboard() {
  const { user } = useApp();
  const go = useNavigate();
  const { data, error, reload } = useApi('/dashboard');
  if (error) return <Failed error={error} retry={reload} />;
  if (!data) return <Loading />;
  const { counts: c, rating, trend, technicians, attention } = data;
  const status = Object.keys(STATUS).map((k) => ({ key: STATUS[k], n: data.by_status.find((x) => x.key === k)?.n ?? 0 }));
  const day = (d) => new Date(d + 'T00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  return (
    <>
      <div className="head">
        <h1>{user.role === 'customer' ? 'Your service requests' : user.role === 'technician' ? 'Your workload' : 'Service overview'}</h1>
        {user.role === 'customer' && <Link className="btn" to="/tickets/new">New ticket</Link>}
      </div>
      <div className="stats">
        <Link to="/tickets?status=open"><b>{c.open}</b>Open</Link>
        <Link to="/tickets?status=overdue" className={c.overdue ? 'bad' : ''}><b>{c.overdue}</b>Overdue</Link>
        <Link to="/tickets?status=finished"><b>{c.finished}</b>Resolved or closed</Link>
        <Link to="/tickets"><b>{c.total}</b>All tickets</Link>
      </div>
      {!c.total ? (
        <div className="empty"><p>{user.role === 'customer' ? 'You have no tickets yet. Submit one and track it here.' : 'No tickets yet.'}</p></div>
      ) : (
        <>
          <section className="card">
            <h2>Due next</h2>
            {!attention.length && <p className="muted">Nothing is open right now.</p>}
            <ul className="rows">
              {attention.map((t) => (
                <li key={t.id}><Link to={`/tickets/${t.id}`}>
                  <span className="grow"><b>{t.title}</b><small>{t.ticket_no} · due {date(t.due_at)}</small></span>
                  <Priority p={t.priority} />{t.overdue ? <Overdue /> : <Status s={t.status} />}
                </Link></li>
              ))}
            </ul>
          </section>
          {user.role !== 'customer' && (
            <dl className="facts">
              {user.role !== 'technician' && <div><dt>Waiting for assignment</dt><dd>{c.unassigned}</dd></div>}
              <div><dt>Average time to resolve</dt><dd>{c.avg_hours == null ? 'No data' : `${c.avg_hours} h`}</dd></div>
              <div><dt>Resolved by due date</dt><dd>{c.sla_pct == null ? 'No data' : `${c.sla_pct}%`}</dd></div>
              <div><dt>Average rating</dt><dd>{rating.n ? `${rating.avg} / 5 (${rating.n})` : 'No data'}</dd></div>
            </dl>
          )}
          {trend && (
            <section className="card">
              <h2>Submitted and resolved, last 14 days</h2>
              <ResponsiveContainer width="100%" height={230}>
                <LineChart data={trend} margin={{ left: -24, right: 12, top: 8 }} accessibilityLayer>
                  <CartesianGrid stroke={GRID} vertical={false} />
                  <XAxis dataKey="day" tickFormatter={day} tick={tick} tickLine={false} minTickGap={28} />
                  <YAxis allowDecimals={false} tick={tick} axisLine={false} tickLine={false} />
                  <Tooltip labelFormatter={day} />
                  <Legend iconType="plainline" formatter={(v) => <span style={{ color: INK }}>{v}</span>} />
                  <Line dataKey="created" name="Submitted" stroke={BLUE} strokeWidth={2} dot={false} isAnimationActive={false} />
                  <Line dataKey="resolved" name="Resolved" stroke={ORANGE} strokeWidth={2} strokeDasharray="6 3" dot={false} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
              <details><summary>Show as table</summary>
                <div className="scroll"><table><thead><tr><th>Day</th><th>Submitted</th><th>Resolved</th></tr></thead>
                  <tbody>{trend.map((d) => <tr key={d.day}><td>{day(d.day)}</td><td>{d.created}</td><td>{d.resolved}</td></tr>)}</tbody></table></div>
              </details>
            </section>
          )}
          {user.role !== 'customer' && <div className="two"><Bars title="By status" rows={status} /><Bars title="By category" rows={data.by_category} /></div>}
          {technicians && (
            <section className="card">
              <h2>Technicians</h2>
              <div className="scroll"><table>
                <thead><tr><th>Name</th><th>Open</th><th>Overdue</th><th>Finished</th><th>Time logged</th><th>Rating</th></tr></thead>
                <tbody>{technicians.map((t) => <tr key={t.id}><td>{t.name}</td><td>{t.open}</td><td>{t.overdue}</td><td>{t.finished}</td><td>{duration(t.minutes)}</td><td>{t.rating ?? 'None'}</td></tr>)}</tbody>
              </table></div>
              {c.overdue > 0 && <button className="btn quiet" onClick={() => go('/tickets?status=overdue')}>Review overdue tickets</button>}
            </section>
          )}
        </>
      )}
    </>
  );
}

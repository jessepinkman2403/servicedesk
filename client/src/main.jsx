import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api, useApi } from './api.js';
import { Ctx, Loading, ROLE, date, useApp } from './ui.jsx';
import { Auth } from './Auth.jsx';
import { Dashboard } from './Dashboard.jsx';
import { TicketForm, TicketList } from './Tickets.jsx';
import { TicketDetail } from './TicketDetail.jsx';
import { Assistant } from './Assistant.jsx';
import './styles.css';

function Bell() {
  const [data, setData] = useState({ unread: 0, items: [] });
  const [open, setOpen] = useState(false);
  const box = useRef();
  const go = useNavigate();
  const { pathname } = useLocation();
  const load = useCallback(() => api('/notifications').then(setData).catch(() => {}), []);
  useEffect(() => { load(); const t = setInterval(load, 20000); return () => clearInterval(t); }, [load, pathname]);
  useEffect(() => {
    if (!open) return;
    const away = (e) => { if (e.key === 'Escape' || (e.type === 'mousedown' && !box.current.contains(e.target))) setOpen(false); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', away);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', away); };
  }, [open]);
  const toggle = () => {
    setOpen(!open);
    if (!open && data.unread) api('/notifications/read', {}).then(() => setData((d) => ({ ...d, unread: 0 }))).catch(() => {});
  };
  return (
    <div className="bell" ref={box}>
      <button className="btn quiet" onClick={toggle} aria-expanded={open}>Alerts{data.unread > 0 && <b className="count" aria-label={`${data.unread} unread`}>{data.unread}</b>}</button>
      {open && (
        <div className="pop" role="region" aria-label="Alerts">
          {!data.items.length && <p className="muted">No alerts yet. Ticket updates will appear here.</p>}
          {data.items.map((n) => (
            <button key={n.id} className={n.read ? '' : 'unread'} onClick={() => { setOpen(false); go(`/tickets/${n.ticket_id}`); }}>
              {n.message}<small>{date(n.created_at)}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Shell({ children }) {
  const { user, signOut } = useApp();
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="top">
        <Link to="/" className="brand">ServiceDesk</Link>
        <nav aria-label="Main">
          <NavLink to="/" end>Dashboard</NavLink>
          <NavLink to="/tickets" end>{{ customer: 'My tickets', technician: 'My jobs' }[user.role] ?? 'Tickets'}</NavLink>
          {user.role === 'customer' && <NavLink to="/tickets/new">New ticket</NavLink>}
        </nav>
        <div className="who">
          <Bell />
          <span className="me"><b>{user.name}</b><small>{ROLE[user.role]}</small></span>
          <button className="btn quiet" onClick={signOut}>Sign out</button>
        </div>
      </header>
      <main id="main" tabIndex={-1}>{children}</main>
      <Assistant />
    </>
  );
}

function SignedIn({ user, signOut }) {
  const meta = useApi('/meta');
  const [toast, setToast] = useState(null);
  const timer = useRef();
  const notify = useCallback((msg) => { setToast(msg); clearTimeout(timer.current); timer.current = setTimeout(() => setToast(null), 4000); }, []);
  if (meta.error) return <main className="auth"><div className="empty" role="alert"><p>{meta.error.message}</p><button className="btn" onClick={meta.reload}>Try again</button></div></main>;
  if (!meta.data) return <Loading />;
  return (
    <Ctx.Provider value={{ user, signOut, meta: meta.data, reloadMeta: meta.reload, notify }}>
      <Shell>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/tickets" element={<TicketList />} />
          <Route path="/tickets/new" element={user.role === 'customer' ? <TicketForm /> : <Navigate to="/tickets" replace />} />
          <Route path="/tickets/:id" element={<TicketDetail />} />
          <Route path="*" element={<div className="empty"><h1>Page not found</h1><Link className="btn" to="/">Go to dashboard</Link></div>} />
        </Routes>
      </Shell>
      <div aria-live="polite">{toast && <div className="toast">{toast}</div>}</div>
    </Ctx.Provider>
  );
}

function App() {
  const [user, setUser] = useState(undefined);
  const go = useNavigate();
  useEffect(() => {
    api('/auth/me').then((d) => setUser(d.user)).catch(() => setUser(null));
    const out = () => setUser(null);
    window.addEventListener('signed-out', out);
    return () => window.removeEventListener('signed-out', out);
  }, []);
  const signOut = async () => { try { await api('/auth/logout', {}); setUser(null); go('/'); } catch (e) { alert(e.message); } };
  if (user === undefined) return <Loading />;
  if (!user) return <Auth onUser={setUser} />;
  return <SignedIn key={user.id} user={user} signOut={signOut} />;
}

createRoot(document.getElementById('root')).render(<BrowserRouter><App /></BrowserRouter>);

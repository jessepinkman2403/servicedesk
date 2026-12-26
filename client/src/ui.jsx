import { cloneElement, createContext, useContext, useEffect, useId, useRef } from 'react';

export const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

export const STATUS = { new: 'New', assigned: 'Assigned', in_progress: 'In progress', on_hold: 'On hold', resolved: 'Resolved', closed: 'Closed', reopened: 'Reopened' };
export const PRIORITY = { low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent' };
export const ROLE = { customer: 'Customer', agent: 'Helpdesk agent', technician: 'Technician', manager: 'Service manager' };

export const date = (d) => new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const duration = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);
// Value for <input type="datetime-local">, in the user's own time zone.
export const localInput = (d) => { const x = new Date(d); return new Date(x - x.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };

export const Status = ({ s }) => <span className={`tag s-${s}`}>{STATUS[s]}</span>;
export const Priority = ({ p }) => <span className={`prio p-${p}`}>{PRIORITY[p]}</span>;
export const Overdue = () => <span className="tag overdue">Overdue</span>;

export function Field({ label, error, hint, children }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {cloneElement(children, { id, 'aria-invalid': !!error, 'aria-describedby': error || hint ? id + 'd' : undefined })}
      {(error || hint) && <small id={id + 'd'} className={error ? 'err' : ''}>{error || hint}</small>}
    </div>
  );
}
// Errors that belong to a visible field are shown there, everything else here.
export const FormError = ({ error }) => (error && !Object.keys(error.fields ?? {}).length ? <p className="alert" role="alert">{error.message}</p> : null);
export const Button = ({ busy, kind = '', children, ...p }) => <button className={`btn ${kind}`} disabled={busy || p.disabled} {...p}>{busy ? 'Please wait…' : children}</button>;
export const Loading = () => <div className="loading" role="status"><span className="spin" />Loading…</div>;
export const Failed = ({ error, retry }) => <div className="empty" role="alert"><p>{error.message}</p>{retry && <button className="btn quiet" onClick={retry}>Try again</button>}</div>;

export function Dialog({ title, onClose, children }) {
  const ref = useRef();
  useEffect(() => { const d = ref.current; d.showModal(); return () => d.close(); }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <h2>{title}</h2>
      {children}
    </dialog>
  );
}

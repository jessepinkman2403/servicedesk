import { useState } from 'react';
import { api, useSubmit } from './api.js';
import { Button, Field, FormError } from './ui.jsx';

const DEMO = [['Customer', 'customer'], ['Helpdesk', 'agent'], ['Technician', 'technician'], ['Manager', 'manager']];

export function Auth({ onUser }) {
  const [join, setJoin] = useState(false);
  const [f, setF] = useState({ name: '', email: '', phone: '', password: '' });
  const on = (k) => ({ value: f[k], onChange: (e) => setF({ ...f, [k]: e.target.value }) });
  const { submit, busy, error, fields } = useSubmit(async () => onUser((await api(join ? '/auth/register' : '/auth/login', f)).user));
  return (
    <main className="auth">
      <section className="pitch">
        <p className="brand">ServiceDesk</p>
        <h1>Report a problem. See who is fixing it, and when.</h1>
        <p>One ticket number from complaint to repair, for customers, helpdesk, technicians and managers.</p>
      </section>
      <section className="card">
        <h2>{join ? 'Create a customer account' : 'Sign in'}</h2>
        <form onSubmit={submit} noValidate>
          <FormError error={error} />
          {join && <Field label="Full name" error={fields.name}><input autoComplete="name" {...on('name')} /></Field>}
          <Field label="Email" error={fields.email}><input type="email" autoComplete="email" {...on('email')} /></Field>
          {join && <Field label="Phone (optional)" error={fields.phone}><input type="tel" autoComplete="tel" {...on('phone')} /></Field>}
          <Field label="Password" error={fields.password} hint={join ? 'At least 8 characters.' : ''}><input type="password" autoComplete={join ? 'new-password' : 'current-password'} {...on('password')} /></Field>
          <Button busy={busy}>{join ? 'Create account' : 'Sign in'}</Button>
        </form>
        <button className="link" onClick={() => setJoin(!join)}>{join ? 'I already have an account' : 'Create a customer account'}</button>
        {!join && (
          <div className="demo">
            <p>Demo accounts: choose a role to fill in its email, then enter the demo password.</p>
            {DEMO.map(([l, u]) => <button key={u} className="btn quiet" onClick={() => setF({ ...f, email: `${u}@demo.test` })}>{l}</button>)}
          </div>
        )}
      </section>
    </main>
  );
}

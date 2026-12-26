import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api.js';
import { useApp } from './ui.jsx';

export function Assistant() {
  const { meta } = useApp();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState([{ reply: 'Ask a question, or send a ticket number to check its status.', suggestions: meta.faqs }]);
  const end = useRef(), input = useRef(), opener = useRef();
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [log, busy]);
  useEffect(() => { if (open) input.current.focus(); }, [open]);
  const close = () => { setOpen(false); setTimeout(() => opener.current?.focus()); };
  const send = async (message) => {
    if (!message.trim() || busy) return;
    setText(''); setBusy(true); setLog((l) => [...l, { me: message }]);
    const r = await api('/assistant/chat', { message }).catch((e) => ({ reply: e.message }));
    setLog((l) => [...l, r]); setBusy(false);
  };
  if (!open) return <button ref={opener} className="btn chat-open" onClick={() => setOpen(true)}>Help assistant</button>;
  return (
    <section className="chat" aria-label="Help assistant" onKeyDown={(e) => e.key === 'Escape' && close()}>
      <header><div><b>Help assistant</b><small>Rule-based demo, not an AI model</small></div><button className="btn quiet" onClick={close}>Close</button></header>
      <div className="chat-log" aria-live="polite">
        {log.map((m, i) => (m.me ? <p key={i} className="mine">{m.me}</p> : (
          <div key={i} className="bot"><p>{m.reply}</p>{m.ticket_id && <Link to={`/tickets/${m.ticket_id}`}>Open ticket</Link>}
            {m.suggestions?.map((s) => <button key={s} className="link" onClick={() => send(s)}>{s}</button>)}</div>
        )))}
        {busy && <p className="muted">Checking…</p>}
        <div ref={end} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <input ref={input} aria-label="Your question" maxLength={500} placeholder="TKT-001001 or a question" value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn" disabled={busy || !text.trim()}>Send</button>
      </form>
    </section>
  );
}

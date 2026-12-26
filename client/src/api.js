import { useCallback, useEffect, useRef, useState } from 'react';

export async function api(path, body, method = body === undefined ? 'GET' : 'POST') {
  let res;
  try {
    res = await fetch('/api' + path, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new Error('Cannot reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('signed-out'));
    throw Object.assign(new Error(data.error ?? 'The server is not responding. Please try again.'), { status: res.status, fields: data.fields ?? {} });
  }
  return data;
}

// Loads a path, ignoring replies that arrive after the path has changed.
export function useApi(path) {
  const [state, set] = useState({ loading: true });
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const n = ++latest.current;
    try {
      const data = await api(path);
      if (n === latest.current) set({ data, loading: false });
    } catch (error) {
      if (n === latest.current) set({ error, loading: false });
    }
  }, [path]);
  useEffect(() => {
    set((s) => ({ ...s, loading: true }));
    reload();
    return () => { latest.current++; };
  }, [reload]);
  return { ...state, reload };
}

// Wraps a form submit: tracks busy state, field errors and the general error.
export function useSubmit(fn) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e?.preventDefault?.();
    if (busy) return;
    setBusy(true); setError(null);
    try { await fn(); } catch (err) { setError(err); } finally { setBusy(false); }
  };
  return { submit, busy, error, fields: error?.fields ?? {} };
}

// Connects the app to your backend. Not used inside Claude, only when HOTEL_API_URL is set.
(function () {
  const base = (window.HOTEL_API_URL || '').replace(/\/$/, '');
  if (!base || window.claude) return;

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} }
  };

  let guest = store.get('guestId');
  if (!guest) {
    guest = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
    store.set('guestId', guest);
  }
  let token = store.get('adminToken');

  async function call(method, url, body) {
    const headers = { 'X-Guest-Id': guest };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = 'Bearer ' + token;
    const r = await fetch(base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!r.ok) { const e = new Error(String(r.status)); e.status = r.status; throw e; }
    return r.json();
  }

  // Calls the callback now and then again whenever the data changes (checked every 4 seconds).
  function watch(fetcher, cb, err) {
    let last;
    const tick = async () => {
      try {
        const v = await fetcher();
        const j = JSON.stringify(v);
        if (j !== last) { last = j; cb(v); }
      } catch (e) {
        if (last !== 'error') { last = 'error'; if (err) err(e); }
      }
    };
    tick();
    const timer = setInterval(() => { if (!document.hidden) tick(); }, 4000);
    return () => clearInterval(timer);
  }

  const enc = encodeURIComponent;
  const docSnap = d => ({ exists: d !== null, data: () => (d === null ? undefined : d) });

  const db = {
    doc(path) {
      const fetchDoc = async () => {
        try { return await call('GET', '/api/doc?path=' + enc(path)); }
        catch (e) { if (e.status === 404) return null; throw e; }
      };
      return {
        get: async () => docSnap(await fetchDoc()),
        set: data => call('PUT', '/api/doc?path=' + enc(path), data),
        delete: () => call('DELETE', '/api/doc?path=' + enc(path)),
        onSnapshot: (cb, err) => watch(fetchDoc, d => cb(docSnap(d)), err)
      };
    },
    collection(path) {
      return {
        onSnapshot: (cb, err) => watch(
          () => call('GET', '/api/col?path=' + enc(path)),
          rows => cb({ docs: rows.map(r => ({ id: r.id, data: () => r.data })) }),
          err
        )
      };
    }
  };

  const user = {
    id: async () => guest,
    isOwner: async () => {
      if (!token) return false;
      try { return (await call('GET', '/api/me')).isOwner === true; } catch (e) { return false; }
    }
  };

  // Administrator sign-in: open your site address followed by #admin
  window.addEventListener('load', async () => {
    if (location.hash === '#logout') { store.del('adminToken'); location.hash = ''; location.reload(); return; }
    if (location.hash !== '#admin') return;
    const password = prompt('Administrator password');
    location.hash = '';
    if (!password) return;
    try {
      const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
      if (!r.ok) throw new Error('bad');
      store.set('adminToken', (await r.json()).token);
      location.reload();
    } catch (e) { alert('Sign-in failed. Check the password and try again.'); }
  });

  window.hotelApi = { use: async name => (name === 'db' ? db : name === 'user' ? user : undefined) };
})();

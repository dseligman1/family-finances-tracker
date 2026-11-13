/* Core: encryption, GitHub storage, preview mode, v1 -> v2 migration.
   Encryption format is unchanged from v1 (AES-256-GCM, PBKDF2 210k from the PIN).
   v2 data lives in ledger.json; the v1 data.json is left untouched as a backup. */
(function(){
  'use strict';
  const L = window.Ledger = window.Ledger || {};

  // Owner and repo come from js/config.js, or from the GitHub Pages address (<owner>.github.io/<repo>/),
  // so a copy on someone else's account works without editing the code.
  const conf = window.LEDGER_CONFIG || {}, onPages = /\.github\.io$/i.test(location.hostname);
  const owner = conf.owner || (onPages ? location.hostname.split('.')[0] : '');
  const repo = conf.repo || (onPages ? location.pathname.split('/')[1] : '') || 'family-finances-tracker';
  // Browser storage is shared by every app on <owner>.github.io, so keys are prefixed with the repo name.
  const ns = repo + ':';
  const CFG = L.CFG = {
    owner, repo, appName: conf.appName || 'Family Finances Tracker', vapidPublicKey: conf.vapidPublicKey || '',
    file: 'ledger.json', legacyFile: 'data.json',
    api: 'https://api.github.com',
    patKey: ns + 'pat', uiKey: ns + 'ui_v2', previewKey: ns + 'preview_state_v2',
    demoKey: ns + 'demo', demoStateKey: ns + 'demo_state_v1', householdKey: ns + 'household',
  };

  L.uid = (p='id') => p + Math.random().toString(36).slice(2, 9);
  const safe = store => ({
    get(k){ try { return store().getItem(k); } catch(e){ return null; } },
    set(k, v){ try { store().setItem(k, v); } catch(e){} },
    del(k){ try { store().removeItem(k); } catch(e){} },
  });
  L.safeLS = safe(() => localStorage);
  L.safeSS = safe(() => sessionStorage);

  L.PREVIEW = new URLSearchParams(location.search).has('preview');
  // Demo mode: opened with "Try the demo" in this tab. Made-up data (js/demo.js), kept in this browser only.
  L.DEMO = !L.PREVIEW && L.safeSS.get(CFG.demoKey) === '1';
  L.LOCAL = L.PREVIEW || L.DEMO; // never reads or writes GitHub

  // Households: one by default. js/config.js can list more (`households: [{ id, name }, …]`); each has its own
  // encrypted file and PIN, and a chooser appears at sign-in. The first one is the primary: it keeps ledger.json
  // and the phone reminders. Others use ledger-<id>.json.
  const hhList = (Array.isArray(conf.households) && conf.households.length ? conf.households : [{ id: 'main' }]).map((h, i) => {
    const id = String(h.id || 'h' + (i + 1)).toLowerCase().replace(/[^a-z0-9-]/g, '') || 'h' + (i + 1);
    return { id, name: h.name || CFG.appName, primary: i === 0, file: i === 0 ? 'ledger.json' : 'ledger-' + id + '.json', legacyFile: i === 0 ? 'data.json' : null };
  });
  L.households = Object.fromEntries(hhList.map(h => [h.id, h]));
  L.multiHousehold = hhList.length > 1;
  const hhSaved = L.safeSS.get(CFG.householdKey);
  L.householdId = L.households[hhSaved] ? hhSaved : hhList[0].id;
  L.household = L.households[L.householdId];
  CFG.file = L.household.file; CFG.legacyFile = L.household.legacyFile;
  if (!L.LOCAL && !L.household.primary) CFG.uiKey += '_' + L.householdId;
  if (L.DEMO) CFG.uiKey += '_demo';
  CFG.tourKey = ns + 'tour_v2_' + (L.DEMO ? 'demo' : L.PREVIEW ? 'preview' : L.householdId);
  L.selectHousehold = id => { if (L.households[id]){ L.safeSS.set(CFG.householdKey, id); location.reload(); } };

  // ---------------- crypto ----------------
  const bufToB64 = buf => { let s = ''; const b = new Uint8Array(buf); for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
  const b64ToBuf = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  async function deriveKey(pin, salt){
    const km = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name:'PBKDF2', salt, iterations:210000, hash:'SHA-256' }, km, { name:'AES-GCM', length:256 }, false, ['encrypt','decrypt']);
  }
  async function encrypt(obj, pin){
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name:'AES-GCM', iv }, await deriveKey(pin, salt), new TextEncoder().encode(JSON.stringify(obj)));
    return { v:1, salt: bufToB64(salt), iv: bufToB64(iv), data: bufToB64(ct) };
  }
  async function decrypt(payload, pin){
    const pt = await crypto.subtle.decrypt({ name:'AES-GCM', iv: b64ToBuf(payload.iv) }, await deriveKey(pin, b64ToBuf(payload.salt)), b64ToBuf(payload.data));
    return JSON.parse(new TextDecoder().decode(pt));
  }

  // ---------------- GitHub contents API ----------------
  const authErr = () => { const e = new Error('auth'); e.name = 'GhAuthError'; return e; };
  const ghUrl = path => `${CFG.api}/repos/${CFG.owner}/${CFG.repo}/contents/${path}`;
  const headers = () => ({ Authorization: `Bearer ${store.pat}`, Accept: 'application/vnd.github+json' });
  async function ghGet(path, ref){
    const res = await fetch(ghUrl(path) + '?t=' + Date.now() + (ref ? '&ref=' + ref : ''), { headers: headers(), cache: 'no-store' });
    if (res.status === 404) return null;
    if (res.status === 401 || res.status === 403) throw authErr();
    if (!res.ok) throw new Error('GitHub read failed: ' + res.status);
    const j = await res.json();
    let text;
    if (j.content) text = new TextDecoder().decode(b64ToBuf(j.content.replace(/\n/g, '')));
    else { // files over 1MB come back without inline content
      const raw = await fetch(j.download_url + '?t=' + Date.now(), { cache: 'no-store' });
      text = await raw.text();
    }
    return { content: JSON.parse(text), sha: j.sha };
  }
  async function ghPut(path, payload, sha, message){
    const body = { message, content: bufToB64(new TextEncoder().encode(JSON.stringify(payload))) };
    if (sha) body.sha = sha;
    const res = await fetch(ghUrl(path), { method:'PUT', headers: { ...headers(), 'Content-Type':'application/json' }, body: JSON.stringify(body) });
    if (res.status === 401 || res.status === 403) throw authErr();
    if (res.status === 409 || res.status === 422){ const e = new Error('conflict'); e.name = 'GhConflict'; throw e; }
    if (!res.ok) throw new Error('GitHub write failed: ' + res.status);
    return res.json();
  }

  // ---------------- store ----------------
  const store = L.store = {
    pat: L.safeLS.get(CFG.patKey),
    pin: null, sha: null, saveTimer: null, saving: false, dirty: false,
    onStatus: () => {}, onRemote: () => {},

    setPat(v){ this.pat = v; L.safeLS.set(CFG.patKey, v); },
    clearPat(){ this.pat = null; L.safeLS.del(CFG.patKey); },

    // Returns { state, migrated } or { state:null } when there is no data at all.
    async unlock(pin){
      const remote = await ghGet(CFG.file);
      if (remote){
        const state = await decrypt(remote.content, pin);
        this.pin = pin; this.sha = remote.sha;
        return { state: L.normalise(state) };
      }
      const legacy = CFG.legacyFile ? await ghGet(CFG.legacyFile) : null;
      if (legacy){
        const v1 = await decrypt(legacy.content, pin);
        this.pin = pin; this.sha = null;
        return { state: L.normalise(v1.meta && v1.meta.schemaVersion === 2 ? v1 : migrateV1(v1)), migrated: true };
      }
      this.pin = pin;
      return { state: null };
    },

    queue(state, message){
      if (this.rotating) return;
      this.revision = (this.revision || 0) + 1;
      this.dirty = true;
      if (message) this.message = message;
      if (L.LOCAL){ L.safeLS.set(L.DEMO ? CFG.demoStateKey : CFG.previewKey, JSON.stringify(state)); this.dirty = false; this.onStatus('preview', (L.DEMO ? 'Demo' : 'Preview') + ' · saved in this browser'); return; }
      clearTimeout(this.saveTimer);
      this.onStatus('saving', 'Saving…');
      this.saveTimer = setTimeout(() => this.flush(state), 1100);
    },

    async flush(state){
      if (L.LOCAL || !this.pin || this.rotating) return;
      if (this.saving){ this.saveTimer = setTimeout(() => this.flush(state), 600); return; }
      this.saving = true;
      const revision = this.revision;
      try {
        const latest = await ghGet(CFG.file);
        // A device unlocked with an old PIN must never overwrite a newly re-encrypted ledger.
        if (latest) await decrypt(latest.content, this.pin);
        const payload = await encrypt(state, this.pin);
        const msg = () => this.message || 'Update ledger — ' + new Date().toISOString();
        let res;
        try { res = await ghPut(CFG.file, payload, latest ? latest.sha : null, msg()); }
        catch(e){
          if (e.name !== 'GhConflict') throw e;
          const again = await ghGet(CFG.file);
          if (again) await decrypt(again.content, this.pin);
          res = await ghPut(CFG.file, payload, again ? again.sha : null, msg());
        }
        this.sha = res.content.sha;
        if (revision === this.revision){
          this.dirty = false; this.message = null;
          this.onStatus('saved', 'Synced ' + new Date().toLocaleTimeString('en-GB', { hour:'2-digit', minute:'2-digit' }));
        }
      } catch(e){
        if (e.name === 'OperationError') this.pinChanged = true;
        this.onStatus('error', e.name === 'OperationError' ? 'PIN changed — lock and unlock again' : e.name === 'GhAuthError' ? 'Token rejected — open Settings' : 'Not synced — retrying on next edit');
      } finally { this.saving = false; }
    },

    // Pull the other person's edits when the app comes back into focus.
    async pullIfChanged(){
      if (L.LOCAL || !this.pin || this.dirty || this.saving || this.rotating) return;
      try {
        const remote = await ghGet(CFG.file);
        if (remote && remote.sha !== this.sha){
          const state = L.normalise(await decrypt(remote.content, this.pin));
          this.sha = remote.sha;
          this.onRemote(state);
          this.onStatus('saved', 'Updated with latest changes');
        }
      } catch(e){ /* stay on local copy */ }
    },

    async changePin(current, next, state){
      if (L.LOCAL) throw new Error('The demo does not need a PIN.');
      if (current !== this.pin) throw new Error('The current PIN is incorrect.');
      if (!/^\d{6}$/.test(next)) throw new Error('Use exactly six digits for the new PIN.');
      if (next === current) throw new Error('Choose a different new PIN.');
      if (this.saving || this.dirty) throw new Error('Wait for your changes to finish syncing, then try again.');
      if (this.rotating) throw new Error('A PIN change is already in progress.');
      this.rotating = true; clearTimeout(this.saveTimer);
      try {
        const latest = await ghGet(CFG.file);
        if (!latest || latest.sha !== this.sha) throw new Error('The ledger has changed on another device. Close Settings and reopen the app before changing the PIN.');
        await decrypt(latest.content, current);
        const payload = await encrypt(state, next);
        // No blind retry: a concurrent edit or PIN change must be reviewed, never overwritten.
        const res = await ghPut(CFG.file, payload, latest.sha, 'Change household PIN');
        this.pin = next; this.sha = res.content.sha;
        this.onStatus('saved', 'PIN changed and synced');
      } finally { this.rotating = false; }
    },

    async lock(chooseHousehold = false){
      if (this.rotating) return;
      if (this.saving){ L.toast('Wait for syncing to finish before locking.'); return; }
      if (this.pinChanged && this.dirty){
        if (!confirm('The PIN changed on another device, so these edits cannot sync. You can cancel and download a backup from Settings first. Lock and discard the unsynced edits?')) return;
        this.dirty = false;
      }
      clearTimeout(this.saveTimer);
      if (this.dirty){ await this.flush(L.S); if (this.dirty){ L.toast('Your changes have not synced. Please retry before locking.'); return; } }
      this.pin = null;
      if (chooseHousehold) L.safeSS.del(CFG.householdKey);
      location.reload();
    },
  };

  // Versions: every save is a commit to ledger.json, so its commit list is the full version history.
  L.versions = {
    async list(page = 1){
      const res = await fetch(`${CFG.api}/repos/${CFG.owner}/${CFG.repo}/commits?path=${CFG.file}&per_page=30&page=${page}&t=${Date.now()}`, { headers: headers(), cache: 'no-store' });
      if (res.status === 401 || res.status === 403) throw authErr();
      if (!res.ok) throw new Error('GitHub read failed: ' + res.status);
      return (await res.json()).map(c => ({ sha: c.sha, date: c.commit.committer.date, message: c.commit.message.split('\n')[0] }));
    },
    // Throws OperationError if that version was saved with a different PIN.
    async load(sha){
      const r = await ghGet(CFG.file, sha);
      if (!r) throw new Error('missing');
      return L.normalise(await decrypt(r.content, store.pin));
    },
  };

  // Fill any missing collections so older or hand-built files never crash the UI.
  L.normalise = function(s){
    s.meta = s.meta || {}; s.meta.schemaVersion = 2;
    s.settings = Object.assign({ planYear: new Date().getFullYear() }, s.settings || {});
    ['tags','accounts','snapshots','gaps','scenarios','events','upcoming','keyDates'].forEach(k => { if (!Array.isArray(s[k])) s[k] = []; });
    s.budget = s.budget || {}; ['years','groups','lines','salaries'].forEach(k => { if (!Array.isArray(s.budget[k])) s.budget[k] = []; });
    if (!s.budget.years.length) s.budget.years = [new Date().getFullYear()];
    s.coverage = Object.assign({ includeExtras:false, fundAdjustments:[], costAdjustments:[], slowTagId: null, excludeSlow: false }, s.coverage || {});
    // payMonths is per year ({ 2025: [3] }); v2.1-2.2 stored one list for every year, so spread it across them
    s.budget.lines.forEach(l => { if (Array.isArray(l.payMonths)){ const pm = l.payMonths; l.payMonths = {}; if (pm.length) s.budget.years.forEach(y => { l.payMonths[y] = pm.slice(); }); } });
    // One-time representation change only: preserve the annual cashflow and every selected month.
    // A stored unit also prevents later edits / repeated normalisation from multiplying again.
    s.budget.lines.forEach(l => {
      l.amounts = l.amounts || {}; l.amountPeriod = l.amountPeriod || {};
      new Set([...s.budget.years.map(String), ...Object.keys(l.amounts)]).forEach(y => {
        if (l.amountPeriod[y] === 'annual' || l.amountPeriod[y] === 'monthly') return;
        const pm = l.payMonths && l.payMonths[y];
        const annual = Array.isArray(pm) && pm.length === 1 && Object.prototype.hasOwnProperty.call(l.amounts, y);
        l.amountPeriod[y] = annual ? 'annual' : 'monthly';
        if (annual) l.amounts[y] = (Number(l.amounts[y]) || 0) * 12;
      });
    });
    s.house = Object.assign({ summary:[], building:[], furnishings:[], buildingPaid: null }, s.house || {});
    if (typeof s.notes !== 'string') s.notes = '';
    if (!s.planHistory || typeof s.planHistory !== 'object') s.planHistory = {};
    if (!s.checklist || typeof s.checklist !== 'object') s.checklist = {};
    s.push = Object.assign({ subs: [] }, s.push || {}); if (!Array.isArray(s.push.subs)) s.push.subs = [];
    s.accounts.forEach(a => { if (!Array.isArray(a.tags)) a.tags = []; });
    // Life admin (v2.11): pensions with dated values, and bills / subscriptions / insurance. Kept apart from accounts.
    s.admin = Object.assign({ pensions: [], items: [] }, s.admin && typeof s.admin === 'object' ? s.admin : {});
    ['pensions','items'].forEach(k => { if (!Array.isArray(s.admin[k])) s.admin[k] = []; });
    s.admin.pensions.forEach(p => { if (!Array.isArray(p.values)) p.values = []; p.values.forEach(v => { if (!v.id) v.id = L.uid('pv'); }); });
    s.snapshots.sort((a, b) => a.month < b.month ? -1 : 1);
    return s;
  };

  // Start the history from 1 January of `year`: deletes check-ins, plan history, checklists, one-offs,
  // past-dated upcoming items and budget years before it. If no budget year is left, `year` is added
  // with the latest year's amounts and pay months, so the budget never ends up empty.
  L.dropYearsBefore = function(s, year){
    const cut = year + '-01', b = s.budget, years = b.years.slice().sort();
    const yearly = [...b.lines.map(l => l.amounts || (l.amounts = {})), ...b.salaries.map(x => x.amounts || (x.amounts = {}))];
    if (!years.some(y => y >= year)){
      const last = years[years.length - 1];
      yearly.forEach(a => { a[year] = a[last] != null ? a[last] : 0; });
      b.lines.forEach(l => { const pm = l.payMonths && !Array.isArray(l.payMonths) && l.payMonths[last]; if (pm) l.payMonths[year] = pm.slice(); });
      years.push(year);
    }
    b.years = years.filter(y => y >= year);
    const dropKeys = o => Object.keys(o).forEach(k => { if (Number(String(k).slice(0, 4)) < year) delete o[k]; });
    yearly.forEach(dropKeys);
    b.lines.forEach(l => { if (l.payMonths && !Array.isArray(l.payMonths)) dropKeys(l.payMonths); });
    dropKeys(s.planHistory); dropKeys(s.checklist);
    s.snapshots = s.snapshots.filter(x => x.month >= cut);
    s.events = s.events.filter(e => !e.month || e.month >= cut);
    s.upcoming = s.upcoming.filter(u => !u.date || u.date >= cut);
    s.keyDates = s.keyDates.filter(d => !d || !d.date || d.date >= cut);
    if (!(s.settings.planYear >= year)) s.settings.planYear = year;
    s.meta.startYear = year;
    return s;
  };

  // v1 (Aug 2026 app) -> v2. Only used if ledger.json doesn't exist yet.
  function migrateV1(v1){
    const year = new Date().getFullYear();
    const accounts = (v1.accounts || []).map(a => ({ id: a.id || L.uid('a'), name: a.name, bucket: a.group === 'savings' ? 'savings' : 'current', tags: [], note: '', archived: false }));
    const snapshots = (v1.history || []).filter(h => h.savings != null).map(h => ({ month: h.month, date: null, totals: { savings: h.savings, current: h.current }, balances: null, note: '' }));
    const asOf = (v1.balancesAsOf || '').slice(0, 7) || (snapshots.length ? snapshots[snapshots.length - 1].month : null);
    if (asOf && accounts.length){
      const bal = {}; (v1.accounts || []).forEach((a, i) => bal[accounts[i].id] = a.balance);
      const i = snapshots.findIndex(x => x.month === asOf);
      const snap = { month: asOf, date: v1.balancesAsOf || null, totals: null, balances: bal, note: '' };
      if (i >= 0) snapshots[i] = snap; else snapshots.push(snap);
    }
    const groups = (v1.groups || []).map(g => ({ id: g.id, name: g.name }));
    const gType = Object.fromEntries((v1.groups || []).map(g => [g.id, g.type]));
    const lines = (v1.categories || []).map(c => ({ id: c.id, groupId: c.groupId, name: c.name, kind: gType[c.groupId] === 'income' ? 'income' : 'living', amounts: { [year]: c.amount || 0 }, note: c.notes || '' }));
    return {
      meta: { schemaVersion: 2, migratedFromV1: new Date().toISOString() }, settings: { planYear: year },
      tags: [], accounts, snapshots, gaps: [],
      budget: { years: [year], groups, lines, salaries: [] },
      coverage: {}, house: {
        summary: v1.houseFundsTotal ? [{ id: L.uid('h'), label: 'Total funds', amount: v1.houseFundsTotal }] : [],
        building: (v1.houseCats || []).map(c => ({ id: c.id || L.uid('w'), name: c.name, amount: Math.abs(c.amount || 0) })),
        furnishings: (v1.furnishings || []).map(f => ({ id: f.id || L.uid('i'), name: f.room || f.name, amount: f.amount || 0, status: '' })),
      },
      scenarios: [], events: (v1.oneOffEvents || []).map(e => ({ id: e.id || L.uid('e'), month: (e.date || '').slice(0, 7), label: e.desc, amount: e.amount })),
      upcoming: (v1.futureItems || []).map(f => ({ id: f.id || L.uid('u'), date: f.date, label: f.desc, amount: f.amount })),
      keyDates: v1.keyDates || [],
    };
  }
  L.migrateV1 = migrateV1;

  L.createInitial = async function(state){
    const payload = await encrypt(state, store.pin);
    const res = await ghPut(CFG.file, payload, null, 'Create ledger v2 data');
    store.sha = res.content.sha;
  };

  // Preview mode: data comes from ../data/ledger-preview.js (never committed); edits stay in localStorage.
  L.loadPreview = function(){
    const saved = L.safeLS.get(CFG.previewKey);
    if (saved){ try {
      const st = JSON.parse(saved), seed = window.LEDGER_PREVIEW_STATE;
      if (seed && seed.planHistory) st.planHistory = seed.planHistory; // imported plan history is read-only, so always take the latest seed's
      return L.normalise(st);
    } catch(e){} }
    if (window.LEDGER_PREVIEW_STATE) return L.normalise(JSON.parse(JSON.stringify(window.LEDGER_PREVIEW_STATE)));
    return null;
  };
  L.resetPreview = function(){ L.safeLS.del(CFG.previewKey); location.reload(); };

  // Demo mode: edits persist in this browser until reset. A demo nobody has edited is rebuilt each
  // month so its history always runs up to today.
  L.loadDemo = function(){
    const saved = L.safeLS.get(CFG.demoStateKey);
    if (saved){ try {
      const st = JSON.parse(saved), m = st.meta || {};
      if (m.demoVersion === L.DEMO_VERSION && (m.updatedAt || m.demoBuiltFor === L.model.thisMonth())) return L.normalise(st);
    } catch(e){} }
    const st = L.normalise(L.demoState());
    L.safeLS.set(CFG.demoStateKey, JSON.stringify(st));
    return st;
  };
  L.resetDemo = function(){ L.safeLS.del(CFG.demoStateKey); location.reload(); };
  L.startDemo = function(){ L.safeSS.set(CFG.demoKey, '1'); location.reload(); };
  L.exitDemo = function(){ L.safeSS.del(CFG.demoKey); location.reload(); };
})();

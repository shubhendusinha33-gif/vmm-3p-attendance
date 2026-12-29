/* VMM 3rd Party Attendance — shared views for manage.html and admin.html (v5)

   Needs assets/app.js (rpc, esc, pct, toast, modal, closeModal, downloadXlsx, todayIST, istNow, ymd, parseYmd,
   fmtDate, fmtDay, monthStart, catName, errText, POSTS, appShell, icon). Styles: assets/app.css + a small <style>
   injected once by this file (#dashCss).

   Every view renders into `root` (usually appShell().wrap). Page filters (date, ZFM/AM, store, Live, Refresh,
   Excel) go into the shell's sticky `.bar` when one is found next to `root` (root.closest('main') > .bar);
   otherwise they are drawn at the top of the view. A view cleans up its bar items and timers by itself when
   `root` is re-rendered (by another dash view or by any `root.innerHTML = …`).

   Public API (globals on window):
     LiveDash(root, me)                  → { reload() }   Live Dashboard (spec §4). Server scopes stores/categories:
                                                          HO Dept + RLPO are locked to their categories; AM default view = Store.
     ApprovalsView(root, me, opts?)      → { reload() }   Pending + History tabs. Decide buttons only when row.can_decide
                                                          (AM: non-SG kinds; RLPO: SG kinds as P / H / Reject(A)). Admin/HO/ZFM = view only.
                                                          cr_decide is always called with {p_token,p_id,p_approve,p_note,p_status}.
                                                          opts.onCount(n) and document event 'dash:pending' {detail:{n}} = decidable pending count.
     RlpoManualView(root, me)            → { reload() }   RLPO marks Manual present (P*) for a guard of his stores (rlpo_manual).
     StoreTeamView(root, me)             → { reload() }   AM/ZFM/Admin: store logins per post + Mark vacant (store_team / store_vacate).
                                                          RLPO / HO Dept: "My stores" list (from dash_overview).
     ChurnView(root, me)                 → { reload() }   Staff churn (churn RPC) + vendor ranking.
     RatingView(root, me, opts?)         → { reload() }   v5.5 staff rating: tasks pending / missed, brand-vendor summary, 1–2 ★ reasons
                                                          (rating_tasks / rating_detail; admin corrects with rating_admin_set). opts.onCount(n) = pending stores.
     ratingPendingCount(me)              → Promise<int>   stores that have not finished rating yesterday (nav badge).
     PinReset(root, me, rowsLoader)      → { reload() }   Users & PIN list; rowsLoader() → Promise<rows[]>; reset_pin.
     dashPendingCount(me)                → Promise<int>   decidable pending requests (for the nav badge).
     Shell(me, items, onPick)            legacy v4 nav (kept as a stub over appShell; v5 pages call appShell directly).
     kpi(label, value, extra, color)     legacy v4 KPI tile html (old admin pages).
     CR_KIND, crChange(row)              request kind labels / one-line change text. */

(function () {
  'use strict';

  /* ---------- small helpers ---------- */
  const CP = [['', 'Live'], ['08:00', '8 AM'], ['10:00', '10 AM'], ['12:00', '12 PM'], ['14:00', '2 PM'], ['18:00', '6 PM']];
  const SHIFTS = [['M', 'Morning'], ['E', 'Evening'], ['B', 'Both']];
  const SHN = { M: 'Morning', E: 'Evening', B: 'Both shifts' };
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const fmt = (n) => Number(n || 0).toLocaleString('en-IN');
  const pl = (n) => (n === 1 ? '' : 's');
  const col = (v) => (v >= 90 ? 'var(--ok)' : v >= 70 ? 'var(--amb)' : 'var(--red)');
  const heat = (v) => `<span class="heat ${v >= 90 ? 'h1' : v >= 70 ? 'h2' : 'h3'}">${v}%</span>`;
  const pct1 = (p, r) => (r > 0 ? Math.round((p / r) * 1000) / 10 : 0);
  const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
  const dayLbl = (s) => { const d = parseYmd(s); return [String(d.getDate()), DOW[d.getDay()]]; };
  const isWeekend = (s) => { const g = parseYmd(s).getDay(); return g === 0 || g === 6; };
  const errBox = (r) => `<div class="note r">${esc(errText(r && r.error))}</div>`;
  const spin = '<div class="spin"></div>';

  function css() {
    if (document.getElementById('dashCss')) return;
    const s = document.createElement('style'); s.id = 'dashCss';
    s.textContent = `.dv{display:flex;flex-direction:column;gap:12px;min-width:0}.dvbar{display:contents}
.dv .busy{opacity:.55;pointer-events:none;transition:opacity .15s}
.dv .sgrow{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}
.dv .reqc .act{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.dv .reqc .act input{width:180px}
.dv .kv{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.dv .slotc{display:flex;flex-direction:column;gap:6px;margin-top:8px}
.dv .hint{font-size:11.5px;color:var(--mut)}
.dv svg.ch g[data-day]:hover rect{opacity:.85}
.dv .ftl{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.dv .dnz{display:grid;grid-template-columns:repeat(auto-fit,minmax(92px,1fr));gap:8px;margin-top:10px}
.dv .dn{display:flex;flex-direction:column;align-items:center;gap:2px;border:1px solid var(--line);border-radius:10px;padding:8px 4px;background:var(--card);font:inherit;color:var(--ink)}
.dv button.dn{cursor:pointer}.dv button.dn:hover{border-color:var(--acc)}.dv .dn.on{border-color:var(--acc);box-shadow:0 0 0 2px var(--acc-l)}.dv .dn b{font-size:13px}.dv .dn small{font-size:11.5px;color:var(--mut)}.dv .dn.tot{background:var(--acc-l);border-color:transparent}
.dv .mxt th.bl,.dv .mxt td.bl{border-left:2px solid var(--line)}.dv .mxt tr.tot td{font-weight:700;background:var(--hover)}.dv .mxt td{white-space:nowrap}
.dv.noanim svg.ch rect.br{animation:none}
.dv .srcl{margin:1px 0;white-space:nowrap}.dv .srcl small{color:var(--mut);display:inline-block;min-width:58px}
@media(max-width:760px){.dv .reqc .act input{width:100%}.dv .reqc .act{width:100%}.dv .ftl input.f,.dv .ftl select{flex:1 1 140px}}`;
    document.head.appendChild(s);
  }

  /* mount a view: own container in root, bar slot, auto cleanup when root is re-rendered */
  function mount(root, opts = {}) {
    css();
    root = typeof root === 'string' ? document.querySelector(root) : root;
    if (root._dashOff) root._dashOff();
    const el = document.createElement('div'); el.className = 'dv';
    root.innerHTML = ''; root.appendChild(el);
    const main = root.closest('main');
    const shellBar = main ? main.querySelector(':scope > .bar') : null;
    let bar;
    if (shellBar && !shellBar.hidden && opts.bar !== false) {
      shellBar.querySelectorAll(':scope > .dvbar').forEach((x) => x.remove());
      bar = document.createElement('span'); bar.className = 'dvbar'; shellBar.appendChild(bar);
    } else {
      bar = document.createElement('div'); bar.className = 'ftl card'; bar.style.padding = '8px 12px';
      if (opts.bar !== false) el.appendChild(bar);
    }
    const timers = [];
    const ctx = {
      el, bar, root,
      q: (s) => el.querySelector(s),
      alive: () => root.contains(el),
      every(fn, ms) { timers.push(setInterval(() => { if (ctx.alive()) fn(); }, ms)); },
      off() {
        timers.forEach(clearInterval); timers.length = 0;
        if (bar.parentNode && bar.classList.contains('dvbar')) bar.remove();
        mo.disconnect(); if (root._dashOff === ctx.off) delete root._dashOff;
      },
    };
    const mo = new MutationObserver(() => { if (!root.contains(el)) ctx.off(); });
    mo.observe(root, { childList: true });
    root._dashOff = ctx.off;
    return ctx;
  }

  /* =====================================================================
     LIVE DASHBOARD
     ===================================================================== */
  function LiveDash(root, me) {
    const V = mount(root);
    const defView = { am: 'store', rlpo: 'store', zfm: 'am' }[me.role] || 'zfm';
    const S = { date: todayIST(), shift: 'B', upto: '', zfm: '', am: '', q: '', cat: '', sub: '', sort: 'hi', alert: '', ndays: 7, weekN: null, wix: null, mx: [],
      view: 'dept', path: [], d: null, week: null, y: null, store: null, seq: 0, lock: '', lines: [], lv: '', bd: null, rt: null, cx: null, hid: store.get('vmm3p_hide', {}), vt: null, vtOpen: new Set(), wk: 'all', wkAll: false, all: false, bud: null, open: new Set() };
    // v5.9n: phone-app Home (installed PWA on a phone, or ?home=1). Web browsers keep the full dashboard.
    const mq = (q) => !!(window.matchMedia && matchMedia(q).matches);
    const HOMEMODE = me.role !== 'store' && mq('(max-width:760px)') && (mq('(display-mode: standalone)') || navigator.standalone === true || /[?&]home=1/.test(location.search));
    S.vw = HOMEMODE ? 'home' : 'det';
    const CACHE = new Map();   // v5.5: answers kept in memory → clicks never wait for the network twice
    function cached(key, date, fn) {
      const c = CACHE.get(key), ttl = date >= todayIST() ? 60000 : 36e5;
      if (c && Date.now() - c.t < ttl) return c.p;
      const p = fn().then((r) => { if (!r || !r.ok) CACHE.delete(key); return r; });
      CACHE.set(key, { t: Date.now(), p }); return p;
    }

    V.bar.innerHTML = `<input class="f" type="date" data-f="date" max="${todayIST()}" value="${S.date}" aria-label="Date">
      <select data-f="zfm" hidden aria-label="ZFM"></select><select data-f="am" hidden aria-label="AM"></select>
      <select data-f="ven" aria-label="Vendor or brand"></select><input class="f" data-f="q" list="ld-stores" placeholder="Store code or name" autocomplete="off" style="width:210px" aria-label="Store code or name"><datalist id="ld-stores"></datalist>
      <span class="lvz" data-f="lvz"></span><button type="button" class="btn s sm" data-f="clr" title="Clear all filters">✕ Clear</button><button type="button" class="btn s sm" data-f="ref">↻ Refresh</button><button type="button" class="btn sm" data-f="xls">⬇ Excel</button>`;
    V.el.insertAdjacentHTML('beforeend', `<div class="dv" data-ld="main">${spin}</div><div data-ld="sd"></div>`);
    const mainEl = V.q('[data-ld="main"]'), sdEl = V.q('[data-ld="sd"]');
    const B = (k) => V.bar.querySelector(`[data-f="${k}"]`);

    const cats = () => (S.d ? S.d.categories : []);
    const cname = (id) => { const c = cats().find((x) => x.id === id); return c ? catName(c) : id; };
    const catOk = (c) => !S.cat || c === S.cat;
    const hasCat = (id) => cats().some((c) => c.id === id);
    const isToday = () => S.d && S.d.date === S.d.today;
    const subKind = () => (['HK', 'SEC'].includes(S.cat) ? 'Vendor' : 'Brand');
    const bkey = (b, v) => String((b && String(b).trim()) || (v && String(v).trim().replace(/\s+/g, ' ')) || '—').toLowerCase();
    const sl = (n) => { const x = String(n || '').replace(/\b(private|pvt|limited|ltd|llp)\b\.?/gi, '').replace(/\s+/g, ' ').trim() || String(n || ''); return x.length > 22 ? x.slice(0, 21) + '…' : x; };   // short vendor label
    const bdReady = () => !!(S.cat && S.bd && S.bd.rows && S.bd.cat === S.cat);

    /* ---------- fast lookups (v5.5): rows indexed by store once, not filtered per line ---------- */
    function mkIx(rows) { const m = new Map(); (rows || []).forEach((x) => { let a = m.get(x.s); if (!a) m.set(x.s, (a = [])); a.push(x); }); return m; }
    function ixOf(d) { if (!d._ix) Object.defineProperty(d, '_ix', { value: mkIx(d.rows), enumerable: false }); return d._ix; }
    function rowsOf(d, set) { const ix = ixOf(d), out = []; set.forEach((s) => { const a = ix.get(s); if (a) for (const x of a) out.push(x); }); return out; }
    function bdRowsOf(set) { const out = []; if (!bdReady()) return out; set.forEach((s) => { const a = S.bd.ix.get(s); if (a) for (const x of a) out.push(x); }); return out; }
    function scopeStores() {
      const q = S.q.trim().toUpperCase();
      let s = S.d.stores.filter((x) => (!S.zfm || x.zfm === S.zfm) && (!S.am || x.am === S.am) && (!q || x.code.startsWith(q) || String(x.name || '').toUpperCase().includes(q)));
      S.path.forEach((p) => { s = s.filter((x) => (x[p.key] || '—') === p.val); });
      return s;
    }
    // one context per paint: scope, raw rows (dept level), effective rows (brand/vendor filter applied), indexes
    function cx() {
      if (S.cx) return S.cx;
      const stores = scopeStores(), set = new Set(stores.map((s) => s.code)), raw = rowsOf(S.d, set);
      let rows = raw;
      if (S.sub && bdReady()) rows = raw.filter((x) => x.c !== S.cat).concat(bdRowsOf(set).filter((x) => x.k === S.sub));
      S.cx = { stores, set, raw, rows, eix: mkIx(rows), memo: {} };
      return S.cx;
    }
    function totals(rows) { return rows.filter((x) => catOk(x.c)).reduce((a, x) => ({ req: a.req + x.req, p: a.p + Math.min(x.p, x.req) }), { req: 0, p: 0 }); }
    function weekDates() { const end = (S.week && S.weekEnd) || S.date; return Array.from({ length: 7 }, (_, i) => addDays(end, i - 6)); }
    function weekFor(codes, cs) {
      const r = Array(7).fill(0), p = Array(7).fill(0);
      codes.forEach((s) => { const a = S.wix && S.wix.get(s); if (!a) return; a.forEach((x) => { if (cs && !cs.includes(x.c)) return; (x.r || []).forEach((q, i) => { r[i] += q || 0; p[i] += Math.min((x.p || [])[i] || 0, q || 0); }); }); });
      return { r, p };
    }
    function weekBoxes(w) {
      if (!w) return '<span class="hint">dept level only</span>';
      const ds = weekDates();
      return `<span class="hm">${w.r.map((q, i) => { if (!q) return `<i class="n" title="${esc(fmtDay(ds[i]))} · not required"></i>`;
        const v = pct(w.p[i], q); return `<i class="${v >= 90 ? 'g' : v >= 70 ? 'a' : 'r'}" title="${esc(fmtDay(ds[i]))} · ${v}%">${v}</i>`; }).join('')}</span>`;
    }
    const nmOf = (x) => String(typeof x.name === 'string' ? x.name : typeof x.n === 'string' ? x.n : x.k || '');
    const byPct = (a, b) => S.sort === 'az' ? nmOf(a).localeCompare(nmOf(b), 'en', { numeric: true, sensitivity: 'base' }) : (S.sort === 'hi'
      ? (b.req ? b.pc : -1) - (a.req ? a.pc : -1) || b.req - a.req
      : (a.req ? a.pc : 101) - (b.req ? b.pc : 101) || b.req - a.req);
    function nobCats() { const c = ['HK', 'SEC'].filter(hasCat); return c.length ? c : cats().map((x) => x.id); }
    function nobLabel() { const c = ['HK', 'SEC'].filter((x) => hasCat(x) && catOk(x)); return c.length === 2 ? 'HK / Security · nobody' : c[0] === 'HK' ? 'HK · nobody' : c[0] === 'SEC' ? 'Security · nobody' : 'Nobody in a dept'; }
    function alertsOn() {
      const d = S.d; if (d.date < d.today) return true; if (d.date > d.today) return false;
      return d.now >= (S.shift === 'E' ? d.alert_e : d.alert_m);
    }
    const punchedN = (s, c) => (S.ioIx && S.ioIx.get(s + '|' + c)) || 0;   // v5.9e: staff with any IN today in this store+dept · mis-punch / IN-only is NOT 'nobody'
    function alertStores(k) {
      const c = cx(); if (c.memo[k]) return c.memo[k];
      return (c.memo[k] = alertCalc(k, c));
    }
    function alertCalc(k, c) {
      const d = S.d, sc = c.stores, set = c.set, rows = c.rows;
      const zero = (cs) => rows.filter((x) => cs.includes(x.c) && x.req > 0 && x.p === 0 && !punchedN(x.s, x.c)).map((x) => ({ s: x.s, info: `${cname(x.c)}${x.k ? ' ' + (S.bd.lab[x.k] || '') : ''} 0 of ${x.req}`, miss: x.req }));
      if (k === 'hk') return zero(['HK']);
      if (k === 'sec') return zero(['SEC']);
      if (k === 'nob') {
        const m = new Map(); zero(nobCats().filter(catOk)).forEach((x) => { const o = m.get(x.s); if (o) { o.info += ' · ' + x.info; o.miss += x.miss; } else m.set(x.s, { ...x }); });
        return [...m.values()];
      }
      if (k === 'mp') return (d.mispunch || []).filter((x) => set.has(x.s)).map((x) => ({ s: x.s, info: `${x.n} mis-punch · ${(x.names || []).join(', ')}`, miss: x.n }));
      if (k === 'split') return sc.filter((s) => s.hk_split_set === false).map((s) => ({ s: s.code, info: 'HK split (Morning / Evening) not entered', miss: 0 }));
      if (k === 'photo') {
        const m = new Map(); (d.photo_due || []).filter((x) => set.has(x.s) && catOk(x.c)).forEach((x) => { const o = m.get(x.s) || { s: x.s, miss: 0 }; o.miss += x.n; o.info = `${o.miss} selfie due`; m.set(x.s, o); });
        return [...m.values()];
      }
      if (k === 'rate') return ((S.rt && S.rt.stores) || []).filter((x) => x.st === 'pending' && set.has(x.s))
        .map((x) => ({ s: x.s, info: `Rating ${x.rated}/${x.n} · ${fmtDay(x.d)}${x.who ? ' · ' + x.who : ''}`, miss: x.n - x.rated }));
      if (k === 'low7') {
        const by = {}; rows.filter((x) => catOk(x.c)).forEach((x) => { const o = by[x.s] || (by[x.s] = { q: 0, p: 0 }); o.q += x.req; o.p += Math.min(x.p, x.req); });
        return Object.entries(by).filter(([, o]) => o.q && pct(o.p, o.q) < d.low_pct).map(([s, o]) => ({ s, info: `${pct(o.p, o.q)}% now`, miss: o.q - o.p }));
      }
      if (k === 'low') {
        const n = Math.max(1, Math.min(Number(d.low_days) || 3, isToday() ? 6 : 7)), last = isToday() ? 5 : 6;
        const idx = Array.from({ length: n }, (_, j) => last - n + 1 + j);
        const by = {}; set.forEach((s) => { (S.wix && S.wix.get(s) || []).filter((x) => catOk(x.c)).forEach((x) => {
          const o = by[x.s] || (by[x.s] = { r: Array(7).fill(0), p: Array(7).fill(0) }); (x.r || []).forEach((q, i) => { o.r[i] += q || 0; o.p[i] += Math.min((x.p || [])[i] || 0, q || 0); }); }); });
        return Object.entries(by).filter(([, o]) => idx.every((i) => o.r[i] > 0 && pct(o.p[i], o.r[i]) < d.low_pct))
          .map(([s, o]) => ({ s, info: idx.map((i) => `${pct(o.p[i], o.r[i])}%`).join(' · '), miss: 0 }));
      }
      return [];
    }
    const ALN = () => ({ hk: 'HK nobody', sec: 'Security nobody', mp: 'SG mis-punch', split: 'HK split not set', photo: 'Selfie due', rate: 'Rating pending (yesterday)',
      low: `Below ${S.d.low_pct}% · ${S.d.low_days} days`, low7: `Below ${S.d.low_pct}% now`, nob: nobLabel() });

    /* ---------- load (only what changed; cached) ---------- */
    async function load(what) {
      what = what || { ov: 1, days: 1 };
      const seq = ++S.seq;
      if (S.d) mainEl.classList.add('busy'); else mainEl.innerHTML = spin;
      const date = S.date, shift = S.shift, upto = S.upto, nd = S.ndays;
      const ovP = what.ov || !S.d ? cached(`ov|${date}|${shift}|${upto}`, date, () => rpc('dash_overview', { p_token: me.token, p_date: date, p_shift: shift, p_upto: upto || null })) : Promise.resolve(S.d);
      const dyP = what.days || !S.weekN ? cached(`dy|${date}|${shift}|${nd}`, date, () => rpc('dash_days', { p_token: me.token, p_end: date, p_shift: shift, p_days: 7 })
        .then((x) => (x && x.ok ? x : rpc('dash_week', { p_token: me.token, p_end: date, p_shift: shift })))) : Promise.resolve(null);
      const [r, w] = await Promise.all([ovP, dyP]);
      if (seq !== S.seq || !V.alive()) return;
      mainEl.classList.remove('busy');
      if (!r || !r.ok) { mainEl.innerHTML = errBox(r); return; }
      if (r !== S.d) { S.d = r; S.y = null; }
      if (w) {
        S.weekN = w.ok ? w.rows || [] : []; S.weekEnd = w.ok ? w.end || date : date;
        S.nGot = S.weekN.length ? (S.weekN[0].r || []).length : 7;
        S.week = S.weekN.map((x) => ({ ...x, r: (x.r || []).slice(-7), p: (x.p || []).slice(-7) }));   // 7-day boxes + "low N days"
        S.wix = mkIx(S.week);
      }
      if (S.upto && r.date === r.today && S.upto > r.now) S.upto = '';
      S.lock = r.categories.length === 1 ? r.categories[0].id : '';
      if (S.lock) S.cat = S.lock; else if (S.cat && !hasCat(S.cat)) { S.cat = ''; S.sub = ''; }
      if (!S.lock && !S.catInit) { S.catInit = true; if (hasCat('HK')) S.cat = 'HK'; }   // v5.9e: opens on HK
      fillSelects(); paint();
      if (me.role !== 'store') cached(`bud|${date}`, date, () => rpc('dash_bud', { p_token: me.token, p_date: date })).then((b) => {   // v5.9: BUD column
        if (seq !== S.seq || !V.alive() || !b || !b.ok) return; const m = new Map(); b.rows.forEach(([st, c, n]) => m.set(st + '|' + c, n)); S.bud = m; paintMatrix(cx().stores); paintKpis(); });
      if (S.store) storeDetail(S.store, false);
      loadBrands(); loadTrend(); loadRt(); loadIo(seq);
      // "vs yesterday": light totals only (dash_ytot); same checkpoint, or now when live today
      const yUpto = S.upto || (r.date === r.today ? r.now : null), yd = addDays(r.date, -1);
      cached(`y|${yd}|${shift}|${yUpto || ''}`, r.date, () => rpc('dash_ytot', { p_token: me.token, p_date: yd, p_shift: shift, p_upto: yUpto })
        .then((x) => (x && x.ok ? { ok: true, rows: (x.rows || []).map((a) => ({ s: a[0], c: a[1], req: a[2], p: a[3] })) } : rpc('dash_overview', { p_token: me.token, p_date: yd, p_shift: shift, p_upto: yUpto }))))
        .then((y) => { if (seq !== S.seq || !V.alive()) return; S.y = y && y.ok ? y : false; paintKpis(); });
    }
    // brand (Travel / CDIT) or vendor (HK / Security) rows: only when a dept is picked
    function loadBrands() {
      if (!S.cat || !S.d) return;
      const key = `bd|${S.date}|${S.shift}|${S.upto}|${S.cat}`;
      if (S.bd && S.bd.key === key) return;
      const cat = S.cat; S.bd = { key, cat, loading: true };
      cached(key, S.date, () => rpc('dash_brands', { p_token: me.token, p_date: S.date, p_shift: S.shift, p_upto: S.upto || null, p_cat: cat })).then((r) => {
        if (!V.alive() || !S.bd || S.bd.key !== key) return;
        if (!r || !r.ok) { S.bd = { key, cat, err: true }; paint(); return; }
        const lab = {}, rows = (r.rows || []).map((a) => { const k = bkey(a[2]); if (!lab[k]) lab[k] = a[2]; return { s: a[0], c: a[1], k, req: a[3], p: a[4] }; });
        S.bd = { key, cat, rows, lab, ix: mkIx(rows) };
        if (S.sub && !lab[S.sub]) S.sub = '';
        S.cx = null; paint();
      });
    }
    function loadRt() {
      if (S.rt || me.role === 'store') return;
      const yd = addDays(todayIST(), -1); S.rt = { stores: [] };
      cached(`rt|${yd}`, yd, () => rpc('rating_tasks', { p_token: me.token, p_from: yd, p_to: yd })).then((r) => {
        if (!V.alive() || !r || !r.ok) return; S.rt = r; if (S.cx) S.cx.memo = {}; paintStrip(); });
    }
    function fillSelects() {
      const st = S.d.stores, opt = (arr, all, v) => `<option value="">${all}</option>` + arr.map(([k, n]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(n)}</option>`).join('');
      const zfms = [...new Map(st.filter((s) => s.zfm).map((s) => [s.zfm, s.zfm_name || s.zfm])).entries()].sort((a, b) => String(a[1]).localeCompare(b[1]));
      if (!zfms.some(([k]) => k === S.zfm)) S.zfm = '';
      B('zfm').innerHTML = opt(zfms, 'ZFM: All', S.zfm); B('zfm').hidden = zfms.length < 2 || !['admin', 'hodept'].includes(me.role);
      const ams = [...new Map(st.filter((s) => s.am && (!S.zfm || s.zfm === S.zfm)).map((s) => [s.am, s.am_name || s.am])).entries()].sort((a, b) => String(a[1]).localeCompare(b[1]));
      if (!ams.some(([k]) => k === S.am)) S.am = '';
      B('am').innerHTML = opt(ams, 'AM: All', S.am); B('am').hidden = ams.length < 2 || me.role === 'am' || me.role === 'rlpo';
      B('date').value = S.date;
      V.bar.querySelector('#ld-stores').innerHTML = st.map((s) => `<option value="${esc(s.code)}">${esc(s.name || '')}</option>`).join('');
      const live = S.d.date === S.d.today && !S.upto, cpl = (CP.find((c) => c[0] === S.upto) || CP[0])[1];
      B('lvz').innerHTML = `<span class="dot ${live ? '' : 'off'}"></span>${live ? `Live · ${esc(S.d.now)}` : S.d.date === S.d.today ? `As of ${cpl}` : `${S.upto ? 'As of ' + cpl : 'End of day'} · ${esc(fmtDay(S.d.date))}`}`;
    }

    /* ---------- paint ---------- */
    function views() {
      return [['zfm', 'ZFM'], ['am', 'AM'], ['store', 'Store'], ['dept', 'Dept']].filter(([v]) =>
        !((me.role === 'am' || me.role === 'rlpo') && (v === 'zfm' || v === 'am')) && !(me.role === 'zfm' && v === 'zfm') && !(S.lock && v === 'dept' && !bdReady()));
    }
    // brand / vendor keys inside the current scope, biggest requirement first
    function subKeys() {
      if (!bdReady()) return [];
      const m = new Map(); bdRowsOf(cx().set).forEach((x) => { const o = m.get(x.k) || { k: x.k, name: S.bd.lab[x.k] || x.k, q: 0, p: 0 }; o.q += x.req; o.p += Math.min(x.p, x.req); m.set(x.k, o); });
      return [...m.values()].sort((a, b) => b.q - a.q || a.name.localeCompare(b.name));
    }
    function paint() {
      if (!S.d) return;
      S.cx = null;
      const vs = views(); if (!vs.some((v) => v[0] === S.view)) S.view = vs.some((v) => v[0] === defView) ? defView : vs[0][0];
      const d = S.d, cs = cats(), today = isToday();
      const tsel = `<div class="seg" title="Dashboard as of a fixed time">${CP.map(([v, l]) => { const pend = today && v && v > d.now;
        return `<button type="button" data-cp="${v}" class="${S.upto === v ? 'on' : ''}"${pend ? ' disabled title="Not reached yet"' : ''}>${l}</button>`; }).join('')}</div>`;
      mainEl.innerHTML = `
      <div class="toolrow"><div class="pills">${S.lock ? `<span class="pill on">${esc(cname(S.lock))}</span>`
        : `<button type="button" class="pill ${!S.cat ? 'on' : ''}" data-cat="">All depts</button>${cs.map((c) => `<button type="button" class="pill ${S.cat === c.id ? 'on' : ''}" data-cat="${esc(c.id)}">${esc(catName(c))}</button>`).join('')}`}</div>
        <div class="pills"><div class="seg">${SHIFTS.map(([v, l]) => `<button type="button" data-sh="${v}" class="${S.shift === v ? 'on' : ''}">${l}</button>`).join('')}</div>${tsel}</div></div>
      <div class="kpis" data-ld="kpis"></div>
      <div class="card" data-ld="mx"></div>
      <div class="card" data-ld="weak"></div>
      <div class="card"><div class="hd" data-ld="trhd"></div><div data-ld="trend"></div></div>
      <div class="card"><h2>Punched IN / OUT</h2><div data-ld="lad"></div></div>
      <div class="card" data-ld="gap"></div>`;
      if (HOMEMODE) { mainEl.classList.toggle('hv', S.vw === 'home'); document.documentElement.classList.toggle('mhome', S.vw === 'home'); mainEl.insertAdjacentHTML('afterbegin', S.vw === 'home' ? '<div data-ld="home"></div>' : '<button type="button" class="mback" data-hv="home">‹ Home</button>'); }
      const c = cx();
      if (!S.painted) { S.painted = true; setTimeout(() => mainEl.classList.add('noanim'), 600); }   // bars grow once, not on every click
      paintKpis(); paintStrip(); fillVendor(); paintTrend(); paintWeak(); paintLadder(); paintMatrix(c.stores); paintGap(c.stores, c.rows);
    }
    function paintStrip() {
      const box = V.q('[data-ld="strip"]'); if (!box || !S.d) return;
      const d = S.d, names = ALN();
      const AL = [['hk', 'r'], ['sec', 'r'], ['mp', 'a'], ['split', 'a'], ['low', 'a'], ['photo', 'i']].filter(([k]) =>
        !(k === 'hk' && (!hasCat('HK') || !catOk('HK'))) && !(k === 'split' && (!hasCat('HK') || !catOk('HK')))
        && !(k === 'sec' && (!hasCat('SEC') || !catOk('SEC'))) && !(k === 'mp' && (!hasCat('SEC') || !catOk('SEC'))));
      const chip = ([k, c]) => { const l = alertStores(k), n = k === 'photo' || k === 'mp' ? l.reduce((a, x) => a + x.miss, 0) : l.length;
        return `<button type="button" class="ach ${c} ${S.alert === k ? 'on' : ''} ${n ? '' : 'zero'}" data-al="${k}" title="${k === 'mp' ? 'Guards with IN but no OUT on ' + esc(fmtDay(d.mispunch_date || d.date)) : k === 'rate' ? 'SM / ASM have not finished rating yesterday’s staff' : ''}">${esc(names[k])} <b>${n}</b></button>`; };
      box.innerHTML = `<span class="t">⚡ Action needed</span>${alertsOn() ? AL.map(chip).join('')
        : `<span class="sub" style="margin:0">Starts at ${esc(S.shift === 'E' ? d.alert_e : d.alert_m)} for this shift (Settings)</span>`}${me.role !== 'store' ? chip(['rate', 'a']) : ''}`;
    }
    function paintKpis() {   // v5.9: 7 compact MCT cards · Yesterday ▲▼
      const box = V.q('[data-ld="kpis"]'); if (!box || !S.d) return;
      const c = cx(), stores = c.stores, rows = c.rows;
      const tot = totals(rows), tp = pct(tot.p, tot.req);
      const per = (rs) => { const by = {}; rs.filter((x) => catOk(x.c)).forEach((x) => { const o = by[x.s] || (by[x.s] = { req: 0, p: 0 }); o.req += x.req; o.p += Math.min(x.p, x.req); }); return Object.values(by).filter((o) => o.req); };
      const now = per(rows), gapN = now.filter((o) => o.p < o.req).length, full = now.length - gapN;
      const nob = alertStores('nob').length;
      let bud = 0; if (S.bud) stores.forEach((st) => cats().forEach((ct) => { if (catOk(ct.id)) bud += S.bud.get(st.code + '|' + ct.id) || 0; }));
      const g = ioSum();
      let y = null;
      if (S.y && !S.sub) { const yr = rowsOf(S.y, c.set), yt = totals(yr), yp = per(yr); y = { p: yt.p, gap: Math.max(yt.req - yt.p, 0), gapN: yp.filter((o) => o.p < o.req).length, full: yp.filter((o) => o.p >= o.req).length }; }
      const yd = (nv, v, badUp) => { if (!y || v == null) return S.y === null && !S.sub ? '<span class="hint">Yesterday …</span>' : ''; const df = nv - v; if (!df) return `Yesterday ${fmt(v)} · same`;
        const bad = badUp ? df > 0 : df < 0; return `Yesterday ${fmt(v)} <b style="color:${bad ? 'var(--red)' : 'var(--ok)'}">${df > 0 ? '▲' : '▼'} ${fmt(Math.abs(df))}</b>`; };
      const K = (k, l, v, dd, al) => `<${al ? `button type="button" data-al="${al}"` : 'div'} class="kpi ${al ? 'fl' : ''} ${al && S.alert === al ? 'on' : ''}" style="border-top:3px solid ${k}"><span class="l">${l}</span><span class="v">${v}</span><span class="d">${dd}</span></${al ? 'button' : 'div'}>`;
      const gap = Math.max(tot.req - tot.p, 0);
      box.style.gridTemplateColumns = 'repeat(auto-fit,minmax(140px,1fr))';
      box.innerHTML = K('#1565C0', 'Stores with gap', `${fmt(gapN)} <small style="font-size:12px;color:var(--mut)">of ${fmt(now.length)}</small>`, yd(gapN, y && y.gapN, 1), 'low7')
        + K('#1565C0', 'Required (Req*)', fmt(tot.req), S.bud ? `Bud ${fmt(bud)} · Req* = store split` : `${stores.length} store${pl(stores.length)} · ${SHN[S.shift]}`)
        + K('#1E8E3E', 'Present', `${fmt(tot.p)} <span class="tg ${tp >= 90 ? 'ok' : tp >= 70 ? 'amb' : 'red'}" style="vertical-align:3px">${tp}%</span>`, yd(tot.p, y && y.p, 0))
        + K('#C0392B', 'Gap (not present)', `<span style="color:var(--red)">${fmt(gap)}</span>`, yd(gap, y && y.gap, 1))
        + `<button type="button" class="kpi fl" data-x="noout" style="border-top:3px solid #B26A00"><span class="l">IN, no OUT</span><span class="v" style="color:var(--amb)">${g ? fmt(g.no) : '…'}</span><span class="d">${g && g.sec ? `Security ${fmt(g.sec)} · ` : ''}tap for list</span></button>`
        + K('#C0392B', esc(nobLabel()), `<span style="color:var(--red)">${nob}</span>`, S.alert === 'nob' ? 'Showing ✓ · tap to clear' : 'stores · tap to filter', 'nob')
        + K('#1E8E3E', 'Stores at 100%', fmt(full), yd(full, y && y.full, 0));
      if (HOMEMODE) paintHome();
    }
    function paintHome() {   // v5.9n: CRED-style phone Home
      const box = V.q('[data-ld="home"]'); if (!box || !S.d) return;
      const c = cx(), tot = totals(c.rows), tp = pct(tot.p, tot.req), gap = Math.max(tot.req - tot.p, 0), d = S.d;
      const hr = parseInt(String(d.now || '12').slice(0, 2), 10), gr = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
      const first = String(me.name || '').trim().split(/\s+/)[0] || 'there';
      const ydP = S.y && !S.sub ? totals(rowsOf(S.y, c.set)).p : null, df = ydP == null ? null : tot.p - ydP;
      const nobSet = new Set(alertStores('nob').map((x) => x.s)), live = isToday() && !S.upto;
      const sm = new Map(c.stores.map((s) => [s.code, s])), by = new Map();
      const gb = ['admin', 'hodept'].includes(me.role) ? (S.hmBy || 'zfm') : me.role === 'zfm' ? 'am' : 'store';
      c.rows.filter((x) => catOk(x.c)).forEach((x) => {
        const s = sm.get(x.s); if (!s) return;
        const key = gb === 'store' ? x.s : gb === 'zfm' ? (s.zfm || '—') : (s.am || '—');
        const nm = gb === 'store' ? (s.name || x.s) : gb === 'zfm' ? (s.zfm_name || s.zfm || '—') : (s.am_name || s.am || '—');
        const o = by.get(key) || { key, name: nm, gap: 0, st: new Map() };
        const g = Math.max(x.req - x.p, 0); o.gap += g; o.st.set(x.s, (o.st.get(x.s) || 0) + g); by.set(key, o); });
      const owners = [...by.values()].filter((o) => o.gap > 0).sort((a, b) => b.gap - a.gap);
      const ini = (n) => String(n).split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
      const attr = { zfm: 'data-hm-z', am: 'data-hm-am', store: 'data-hm-st' }[gb];
      const rowH = (o) => { const gs = [...o.st.values()].filter((g) => g > 0).length, nb = [...o.st.keys()].filter((k) => nobSet.has(k)).length;
        return `<button type="button" class="hrow" ${attr}="${esc(o.key)}"><span class="av">${esc(ini(o.name))}</span><span class="nm"><b>${esc(o.name)}</b><small>${gb === 'store' ? 'store' : gs + ' store' + pl(gs) + ' with gap'}${nb ? ' · nobody in ' + nb : ''}</small></span><span class="gp">-${fmt(o.gap)}</span></button>`; };
      const tog = ['admin', 'hodept'].includes(me.role) ? `<div class="htog"><button type="button" data-hm-by="zfm" class="${gb === 'zfm' ? 'on' : ''}">ZFM</button><button type="button" data-hm-by="am" class="${gb === 'am' ? 'on' : ''}">AM</button></div>` : '';
      const cs = cats();
      box.innerHTML = `<div class="hgreet"><small>${gr}</small><b>${esc(first)}</b></div>
        <button type="button" class="hpush" data-pushon hidden>🔔 Turn on alerts on this phone ›</button>
        ${S.lock ? '' : `<div class="hchips"><button type="button" class="${!S.cat ? 'on' : ''}" data-cat="">All</button>${cs.map((x) => `<button type="button" class="${S.cat === x.id ? 'on' : ''}" data-cat="${esc(x.id)}">${esc(catName(x))}</button>`).join('')}</div>`}
        <div class="hhero"><div class="hrowt"><span class="hl">${esc(S.cat ? cname(S.cat) : 'All depts')} present · ${live ? 'today · live' : esc(fmtDay(d.date))}</span><span class="hact"><button type="button" class="${live ? 'on' : ''}" data-hd="t">Live</button><button type="button" class="${d.date === addDays(todayIST(), -1) && !S.upto ? 'on' : ''}" data-hd="y">Yesterday</button><button type="button" class="hcam" data-snip="home" title="Share as picture">📷</button></span></div>
          <div class="hn"><b>${tp}</b><i>%</i></div>
          ${df == null ? '' : `<span class="hd ${df >= 0 ? 'up' : 'dn'}">${df >= 0 ? '▲' : '▼'} ${fmt(Math.abs(df))} ${df >= 0 ? 'more' : 'less'} than yesterday</span>`}
          <div class="hbar"><i style="width:${Math.min(tp, 100)}%"></i></div></div>
        <div class="htiles"><div><b>${fmt(tot.req)}</b><small>REQ</small></div><div><b>${fmt(tot.p)}</b><small>PRESENT</small></div><div class="r"><b>${fmt(gap)}</b><small>GAP</small></div><button type="button" class="a" data-hv="nob"><b>${nobSet.size}</b><small>NOBODY ›</small></button></div>
        <div class="hsec"><h3>Who owns the gap</h3>${tog}</div>
        ${owners.length ? owners.slice(0, 6).map(rowH).join('') : '<div class="hint" style="padding:14px 4px">No gap right now 🎉</div>'}
        <button type="button" class="hdet" data-hv="det">Open full dashboard ›</button>`;
      if (typeof Push !== 'undefined') Push.state().then((st) => { const b = box.querySelector('.hpush'); if (b && st !== 'on' && st !== 'unsupported') b.hidden = false; }).catch(() => {});
    }

    /* ---------- v5.10: vendor / brand history · one call (dash_vtrend) feeds trend, popup, weakest stores, vendor list ---------- */
    const vtEnd = () => (S.date >= todayIST() ? addDays(todayIST(), -1) : S.date);
    function loadTrend() {
      if (!S.d) return;
      const end = vtEnd(), days = S.ndays + 4, key = `vt|${end}|${S.shift}|${days}`;   // +4 so the 5-day popup window is full for every date shown
      if (S.vt && S.vt.key === key) return;
      S.vt = { key, loading: true };
      cached(key, end, () => rpc('dash_vtrend', { p_token: me.token, p_end: end, p_shift: S.shift, p_days: days })).then((r) => {
        if (!V.alive() || !S.vt || S.vt.key !== key) return;
        S.vt = !r || !r.ok ? { key, err: true } : { key, end, days, rows: (r.rows || []).map(([s, c, lbl, q, p, i]) => ({ s, c, k: bkey(lbl), lbl, r: q, p, i })) };
        fillVendor(); paintTrend(); paintWeak();
      });
    }
    const vtOk = () => !!(S.vt && S.vt.rows);
    const vtDays = () => Array.from({ length: S.vt.days }, (_, i) => addDays(S.vt.end, i - (S.vt.days - 1)));
    const vtRows = () => S.vt.rows.filter((x) => cx().set.has(x.s) && catOk(x.c) && (!S.sub || x.k === S.sub));
    const vtShown = () => Math.min(S.ndays, S.vt.days);
    // whole = dept level: present is capped at the store's total requirement (same rule as the top cards); else per vendor / brand
    function vtAgg(rows, whole) {
      const o = { r: Array(S.vt.days).fill(0), p: Array(S.vt.days).fill(0) };
      if (whole) { const m = new Map(); rows.forEach((x) => { const k = x.s + '|' + x.c; let y = m.get(k); if (!y) m.set(k, (y = { r: Array(S.vt.days).fill(0), p: Array(S.vt.days).fill(0) })); x.r.forEach((q, i) => { y.r[i] += q; y.p[i] += x.p[i]; }); }); rows = [...m.values()]; }
      rows.forEach((x) => x.r.forEach((q, i) => { o.r[i] += q; o.p[i] += Math.min(x.p[i], q); }));
      return o;
    }
    const vtTone = (v) => (v >= 90 ? 'ok' : v >= 70 ? 'amb' : 'red');
    const vtPct = (p, q) => (q ? `<span class="tg ${vtTone(pct(p, q))}">${pct(p, q)}%</span>` : '—');
    const vtHead = (d) => { const l = dayLbl(d); return `${l[0]}<br><small>${l[1]}</small>`; };
    const vtMsg = () => (!S.vt || S.vt.loading ? spin : S.vt.err ? '<div class="hint">History could not load (server slow or timed out). Press Refresh.</div>' : '');
    const daySeg = () => `<div class="seg" role="radiogroup" aria-label="Days">${[7, 10, 15].map((k) => `<button type="button" role="radio" aria-checked="${S.ndays === k}" data-nd="${k}" class="${S.ndays === k ? 'on' : ''}">${k} days</button>`).join('')}</div>`;
    const vtKind = (c) => (['HK', 'SEC'].includes(c) ? 'Vendor' : 'Brand');

    function fillVendor() {
      const sel = B('ven'); if (!sel || !S.d) return;
      const set = cx().set, m = new Map();
      const add = (c, k, lbl) => { if (!m.has(c)) m.set(c, new Map()); m.get(c).set(k, lbl); };
      if (vtOk()) S.vt.rows.forEach((x) => { if (set.has(x.s)) add(x.c, x.k, x.lbl); });
      if (bdReady()) bdRowsOf(set).forEach((x) => add(x.c, x.k, S.bd.lab[x.k]));
      const opts = (c) => [...(m.get(c) || [])].sort((a, b) => String(a[1]).localeCompare(String(b[1]))).map(([k, l]) => `<option value="${esc(c + '|' + k)}"${S.cat === c && S.sub === k ? ' selected' : ''}>${esc(sl(l))}</option>`).join('');
      const all = S.cat ? `${vtKind(S.cat)}: All` : 'Vendor / Brand: All';
      sel.innerHTML = `<option value="">${all}</option>` + (S.cat ? opts(S.cat) : cats().map((c) => `<optgroup label="${esc(catName(c))}">${opts(c.id)}</optgroup>`).join(''));
    }

    // show / hide a card · remembered on this device
    const hideBtn = (id) => `<button type="button" class="btn s sm" data-hide="${id}" aria-expanded="${!S.hid[id]}">${S.hid[id] ? '▸ Show' : '▾ Hide'}</button>`;
    function paintTrend() {
      const box = V.q('[data-ld="trend"]'); if (!box || !S.d) return;
      const head = V.q('[data-ld="trhd"]');
      const off0 = !!S.hid.trend;
      box.hidden = off0;
      if (head && off0) head.innerHTML = `<div><h2>Attendance trend${S.cat ? ' · ' + esc(cname(S.cat)) : ''} · present %</h2></div><span class="ftl">${hideBtn('trend')}</span>`;
      if (off0) return;
      if (head) head.innerHTML = `<div><h2>Attendance trend${S.cat ? ' · ' + esc(cname(S.cat)) : ''} · present %</h2><div class="sub">Click a name or any % for stores${vtOk() ? ' · up to ' + esc(fmtDay(S.vt.end)) : ''}</div></div><span class="ftl">${daySeg()}<button type="button" class="btn sm" data-vx="trend">⬇ Trend Excel</button>${hideBtn('trend')}</span>`;
      if (!vtOk()) { box.innerHTML = vtMsg(); return; }
      const n = vtShown(), off = S.vt.days - n, ds = vtDays().slice(off), rows = vtRows();
      const line = (label, a, c, k, cls) => {
        let q = 0, p = 0, days = 0; for (let i = off; i < S.vt.days; i++) { q += a.r[i]; p += a.p[i]; if (a.r[i]) days++; }
        const at = c == null ? '' : ` data-vp="${esc(c)}" data-k="${esc(k)}"`, cur = at ? ' style="cursor:pointer"' : '';
        return `<tr class="${cls}"><td class="l">${label}</td><td>${fmt(a.r[S.vt.days - 1])}</td>${ds.map((_, j) => `<td${at} data-i="${off + j}"${cur}>${vtPct(a.p[off + j], a.r[off + j])}</td>`).join('')}<td><b>${q ? pct(p, q) + '%' : '—'}</b></td><td style="color:var(--red);font-weight:700">${q > p ? '-' + fmt(Math.round((q - p) / days)) : '0'}</td></tr>`;
      };
      const cs = cats().filter((c) => catOk(c.id) && rows.some((x) => x.c === c.id));
      const body = cs.map((c) => {
        const mine = rows.filter((x) => x.c === c.id), open = cs.length === 1 || S.vtOpen.has(c.id);
        const g = new Map(); mine.forEach((x) => { let o = g.get(x.k); if (!o) g.set(x.k, (o = { k: x.k, lbl: x.lbl, rows: [] })); o.rows.push(x); });
        const kids = !open ? '' : [...g.values()].map((o) => ({ ...o, a: vtAgg(o.rows) })).sort((a, b) => b.a.r[S.vt.days - 1] - a.a.r[S.vt.days - 1] || a.lbl.localeCompare(b.lbl))
          .map((o) => line(`<span style="padding-left:18px"><span class="lk" data-vp="${esc(c.id)}" data-k="${esc(o.k)}" style="cursor:pointer" title="${esc(o.lbl)}">${esc(sl(o.lbl))}</span></span>`, o.a, c.id, o.k, '')).join('');
        return line(`<b data-vtg="${esc(c.id)}" style="cursor:pointer;color:var(--acc);display:inline-block;width:14px">${open ? '▾' : '▸'}</b><span class="lk" data-vp="${esc(c.id)}" data-k="" style="cursor:pointer"><b>${esc(catName(c))}</b></span>`, vtAgg(mine, !S.sub), c.id, '', '') + kids;
      }).join('');
      box.innerHTML = `<div class="tw"><table class="wk7" style="min-width:0"><thead><tr><th class="l">Dept / ${S.cat ? vtKind(S.cat) : 'Vendor'}</th><th>Req*</th>${ds.map((d) => `<th${isWeekend(d) ? ' style="color:var(--mut)"' : ''} title="${esc(fmtDate(d))}">${vtHead(d)}</th>`).join('')}<th>Avg</th><th title="Average staff short per day in the ${n} days shown (required less present)">Avg gap / day</th></tr></thead><tbody>
        ${body}${cs.length > 1 ? line('Total', vtAgg(rows, !S.sub), null, '', 'tt') : ''}${body ? '' : '<tr><td class="l" colspan="30" style="color:var(--mut)">No data in this view</td></tr>'}</tbody></table></div>`;
    }

    // weakest = store × vendor/brand with days where nobody punched IN, or below the "low" % (Settings)
    function weakList() {
      const n = vtShown(), off = S.vt.days - n, lim = Number(S.d.low_pct) || 70;
      return vtRows().map((x) => {
        let no = 0, low = 0, run = 0, rd = 0;
        for (let i = off; i < S.vt.days; i++) {
          if (!x.r[i]) continue;
          rd++;
          if (!x.i[i] && !x.p[i]) { no++; run++; continue; }
          run = 0; if (pct(Math.min(x.p[i], x.r[i]), x.r[i]) < lim) low++;
        }
        return { ...x, no, low, run, none: no > 0 && no === rd };
      }).filter((x) => x.no || x.low).sort((a, b) => b.none - a.none || b.no - a.no || b.low - a.low || b.run - a.run || a.s.localeCompare(b.s));
    }
    const wkPick = (L, v) => (v === 'no' ? L.filter((x) => x.none) : v === 'some' ? L.filter((x) => x.no && !x.none) : v === 'low' ? L.filter((x) => !x.no) : L);
    const stMap = () => new Map(S.d.stores.map((s) => [s.code, s]));
    const stCols = (s) => ({ ZFM: s.zfm_name || s.zfm || '—', AM: s.am_name || s.am || '—' });
    const cnt = (p, q) => (q ? `<span class="tg ${vtTone(pct(Math.min(p, q), q))}" title="${p} of ${q}">${p}</span>` : '—');
    function paintWeak() {
      const box = V.q('[data-ld="weak"]'); if (!box || !S.d) return;
      const title = `Weakest stores · last ${S.ndays} days${S.cat ? ' · ' + esc(cname(S.cat)) : ''}`;
      const hd = (inner) => `<div class="hd"><div><h2>${title}</h2>${inner}</div><span class="ftl">${hideBtn('weak')}</span></div>`;
      if (S.hid.weak) { box.innerHTML = hd(''); return; }
      if (!vtOk()) { box.innerHTML = hd(vtMsg()); return; }
      const all = weakList(), no = wkPick(all, 'no'), some = wkPick(all, 'some'), low = wkPick(all, 'low'), L = wkPick(all, S.wk);
      const shown = L.slice(0, S.wkAll ? CAP : 15), d5 = vtDays().slice(-vtShown()), off = S.vt.days - d5.length, sm = stMap();
      box.innerHTML = `<div class="hd"><div><h2>${title}</h2><div class="sub">${['TRAVEL', 'CDIT'].includes(S.cat) ? 'Brand-wise: that brand\'s own staff · ' : ''}No punch = nobody punched IN on any required day · Missed some = nobody on 1 or more days · Low = below ${S.d.low_pct || 70}% · worst first</div></div>
        <span class="ftl"><div class="seg">${[['all', 'All weak', all], ['no', `No punch all ${S.ndays} days`, no], ['some', 'Missed some days', some], ['low', 'Low punch', low]].map(([v, l, a]) => `<button type="button" data-wk="${v}" class="${S.wk === v ? 'on' : ''}">${l} <b>${fmt(a.length)}</b></button>`).join('')}</div><button type="button" class="btn sm" data-vx="weak">⬇ Excel</button>${hideBtn('weak')}</span></div>
        <div class="tw"><table class="wk7" style="min-width:0"><thead><tr><th class="l">ZFM</th><th class="l">AM</th><th class="l">Store</th><th class="l">${S.cat ? vtKind(S.cat) : 'Dept · vendor'}</th><th>Req*</th><th>No-punch days</th><th>Low days</th><th>No punch in a row</th>${d5.map((d) => `<th>${vtHead(d)}</th>`).join('')}</tr></thead><tbody>
        ${shown.map((x) => { const s = sm.get(x.s) || {}, c = stCols(s); return `<tr data-wks="${esc(x.s)}" style="cursor:pointer"><td class="l">${esc(c.ZFM)}</td><td class="l">${esc(c.AM)}</td><td class="l"><b>${esc(x.s)}</b> · ${esc(s.name || '')}</td><td class="l">${S.cat ? '' : esc(cname(x.c)) + ' · '}${esc(sl(x.lbl))}</td><td>${x.r[S.vt.days - 1]}</td><td><b style="color:var(--red)">${x.no}</b></td><td>${x.low}</td><td><b>${x.run ? x.run + ' day' + pl(x.run) : '–'}</b></td>${d5.map((_, j) => `<td>${x.r[off + j] && !x.p[off + j] && x.i[off + j] ? `<span class="tg amb" title="${x.i[off + j]} punched IN, not counted present (no OUT or short hours)">IN ${x.i[off + j]}</span>` : cnt(x.p[off + j], x.r[off + j])}</td>`).join('')}</tr>`; }).join('') || '<tr><td class="l" colspan="13" style="color:var(--mut)">No weak store in this view 👍</td></tr>'}</tbody></table></div>
        ${L.length > shown.length ? `<div class="sub">Showing ${shown.length} of ${fmt(L.length)}${S.wkAll ? ' · Excel has all' : ` · <button type="button" class="btn s sm" data-wkall="1">Show more</button>`}</div>` : ''}`;
    }

    // popup: one dept or vendor · date strip + stores for the 5 days ending on the picked date
    function popStores(cat, k, d) {
      const from = Math.max(0, d - 4), g = new Map();
      S.vt.rows.filter((x) => x.c === cat && (!k || x.k === k) && cx().set.has(x.s)).forEach((x) => { let a = g.get(x.s); if (!a) g.set(x.s, (a = [])); a.push(x); });
      return { from, list: [...g.entries()].map(([s, a]) => { const o = { s, ...vtAgg(a, !k) }; let q = 0, p = 0; for (let i = from; i <= d; i++) { q += o.r[i]; p += o.p[i]; } o.q5 = q; o.v = q ? p / q : 1; return o; })
        .filter((o) => o.q5).sort((a, b) => a.v - b.v || b.q5 - a.q5 || a.s.localeCompare(b.s)) };
    }
    function popup(cat, k, d) {
      if (!vtOk()) return;
      const md = modal('<div data-pop></div>'); md.style.maxWidth = '960px'; md.style.width = 'max-content';
      let day = d, all = false;
      const paintPop = () => {
        const ds = vtDays(), rows = S.vt.rows.filter((x) => x.c === cat && (!k || x.k === k) && cx().set.has(x.s)), a = vtAgg(rows, !k), n = vtShown(), off = S.vt.days - n;
        const name = k ? (rows[0] ? rows[0].lbl : k) : cname(cat), sm = stMap(), { from, list } = popStores(cat, k, day), win = ds.slice(from, day + 1);
        const shown = list.slice(0, all ? list.length : CAP);
        md.querySelector('[data-pop]').innerHTML = `<div class="hd"><div><h3 style="margin:0">${esc(name)} · ${esc(fmtDay(ds[day]))}</h3><div class="sub">Required ${fmt(a.r[day])} · Present ${fmt(a.p[day])} · Gap <b style="color:var(--red)">${a.r[day] > a.p[day] ? '-' + fmt(a.r[day] - a.p[day]) : '0'}</b> · ${vtPct(a.p[day], a.r[day])}</div></div>
          <span class="ftl"><button type="button" class="btn sm" data-px="xls">⬇ Excel</button><button type="button" class="btn s sm" data-close>✕ Close</button></span></div>
          <div class="sub" style="font-weight:700">Last ${n} days · tap a date to switch</div>
          <div class="tw"><table class="wk7" style="min-width:0;width:auto"><thead><tr>${ds.slice(off).map((x, j) => `<th data-pd="${off + j}" style="cursor:pointer${off + j === day ? ';background:var(--acc-l)' : ''}">${vtHead(x)}</th>`).join('')}</tr></thead><tbody><tr>${ds.slice(off).map((_, j) => `<td data-pd="${off + j}" style="cursor:pointer">${vtPct(a.p[off + j], a.r[off + j])}</td>`).join('')}</tr></tbody></table></div>
          <div class="sub" style="font-weight:700">Stores · staff present, last ${win.length} day${pl(win.length)} · weakest first</div>
          <div class="tw" style="max-height:48vh;overflow:auto"><table class="wk7" style="min-width:0;width:auto"><thead><tr><th class="l">ZFM</th><th class="l">AM</th><th class="l">Store</th><th>Req*</th>${win.map((x) => `<th>${vtHead(x)}</th>`).join('')}<th>Gap</th></tr></thead><tbody>
          ${shown.map((o) => { const s = sm.get(o.s) || {}, c = stCols(s), gp = o.r[day] - o.p[day]; return `<tr data-ps="${esc(o.s)}" style="cursor:pointer"><td class="l">${esc(c.ZFM)}</td><td class="l">${esc(c.AM)}</td><td class="l"><b>${esc(o.s)}</b> · ${esc(s.name || '')}</td><td>${o.r[day]}</td>${win.map((_, j) => `<td>${cnt(o.p[from + j], o.r[from + j])}</td>`).join('')}<td style="font-weight:700;color:${gp > 0 ? 'var(--red)' : 'var(--mut)'}">${gp > 0 ? '-' + gp : '0'}</td></tr>`; }).join('')}</tbody></table></div>
          ${list.length > shown.length ? `<div class="sub">Showing ${shown.length} of ${fmt(list.length)} · <button type="button" class="btn s sm" data-pall="1">Show all</button></div>` : ''}`;
      };
      md.addEventListener('click', (e) => {
        const t = e.target.closest('[data-pd],[data-ps],[data-pall],[data-px]'); if (!t) return;
        if (t.dataset.pd != null) { day = Number(t.dataset.pd); paintPop(); return; }
        if (t.dataset.pall) { all = true; paintPop(); return; }
        if (t.dataset.ps) { md.close(); storeDetail(t.dataset.ps); return; }
        const ds = vtDays(), sm = stMap(), { from, list } = popStores(cat, k, day), win = ds.slice(from, day + 1), lbl = k ? (vtRows().find((x) => x.c === cat && x.k === k) || {}).lbl || k : cname(cat);
        downloadXlsx(list.map((o) => { const s = sm.get(o.s) || {}, row = { ...stCols(s), Store: o.s, 'Store name': s.name || '', Required: o.r[day] };
          win.forEach((x, j) => { row[`${fmtDay(x)} present`] = o.p[from + j]; }); row.Gap = o.p[day] - o.r[day]; return row; }), `3PA_${String(lbl).replace(/\W+/g, '_')}_${ds[day]}.xlsx`, 'Stores');
      });
      paintPop();
    }

    function trendExcel() {
      const n = vtShown(), off = S.vt.days - n, ds = vtDays().slice(off), rows = vtRows(), sm = stMap();
      if (!rows.length) return toast('Nothing to export');
      const zs = (x) => stCols(sm.get(x.s) || {}), nm = (x) => (sm.get(x.s) || {}).name || '';
      const sorted = rows.slice().sort((a, b) => zs(a).ZFM.localeCompare(zs(b).ZFM) || zs(a).AM.localeCompare(zs(b).AM) || a.s.localeCompare(b.s) || a.c.localeCompare(b.c));
      const g = new Map(); rows.forEach((x) => { const key = x.c + '|' + x.k; let o = g.get(key); if (!o) g.set(key, (o = { c: x.c, lbl: x.lbl, rows: [] })); o.rows.push(x); });
      const summary = [...g.values()].sort((a, b) => a.c.localeCompare(b.c) || a.lbl.localeCompare(b.lbl)).map((o) => { const a = vtAgg(o.rows), row = { Dept: cname(o.c), 'Vendor / Brand': o.lbl }; let q = 0, p = 0;
        ds.forEach((d, j) => { const i = off + j; q += a.r[i]; p += a.p[i]; row[`${fmtDay(d)} %`] = a.r[i] ? pct1(a.p[i], a.r[i]) : ''; }); row['Avg %'] = q ? pct1(p, q) : ''; return row; });
      const base = (x) => ({ ...zs(x), Store: x.s, 'Store name': nm(x), Dept: cname(x.c), 'Vendor / Brand': x.lbl });
      const byStore = sorted.map((x) => { const row = base(x); row['Required (latest)'] = x.r[S.vt.days - 1]; ds.forEach((d, j) => { row[`${fmtDay(d)} present`] = x.p[off + j]; }); return row; });
      const raw = []; ds.forEach((d, j) => { const i = off + j; sorted.forEach((x) => { if (!x.r[i] && !x.p[i]) return; raw.push({ Date: d, ...base(x), Required: x.r[i], Present: x.p[i], Gap: x.p[i] - x.r[i], '%': x.r[i] ? pct1(Math.min(x.p[i], x.r[i]), x.r[i]) : '' }); }); });
      downloadXlsxBook([['Vendor summary', summary], ['Vendor x Store', byStore], ['Raw', raw]], `3PA_Trend_${ds[0]}_to_${S.vt.end}_${S.shift}${S.cat ? '_' + S.cat : ''}.xlsx`);
    }
    function weakExcel() {
      const L = weakList(), n = vtShown(), off = S.vt.days - n, ds = vtDays().slice(off), sm = stMap();
      const list = wkPick(L, S.wk);
      if (!list.length) return toast('Nothing to export');
      downloadXlsx(list.map((x) => { const s = sm.get(x.s) || {}, row = { ...stCols(s), Store: x.s, 'Store name': s.name || '', Dept: cname(x.c), 'Vendor / Brand': x.lbl, Required: x.r[S.vt.days - 1], 'No-punch days': x.no, 'Low days': x.low, 'No punch in a row': x.run };
        ds.forEach((d, j) => { row[`${fmtDay(d)} present`] = x.p[off + j]; }); return row; }), `3PA_Weakest_stores_${S.vt.end}_${n}d.xlsx`, 'Weakest');
    }
    function vtClick(e) {
      const t = e.target.closest('[data-hide],[data-vtg],[data-vp],[data-wk],[data-wkall],[data-wks],[data-vx]'); if (!t || !S.d) return false;
      if (t.dataset.hide) { const id = t.dataset.hide; S.hid[id] = !S.hid[id]; store.set('vmm3p_hide', S.hid); paintTrend(); paintWeak(); return true; }
      const D = t.dataset;
      if (D.vtg) { if (S.vtOpen.has(D.vtg)) S.vtOpen.delete(D.vtg); else S.vtOpen.add(D.vtg); paintTrend(); return true; }
      if (D.vp) { popup(D.vp, D.k || '', D.i != null ? Number(D.i) : S.vt.days - 1); return true; }
      if (D.wk) { S.wk = D.wk; S.wkAll = false; paintWeak(); return true; }
      if (D.wkall) { S.wkAll = true; paintWeak(); return true; }
      if (D.wks) { storeDetail(D.wks); return true; }
      if (vtOk()) { if (D.vx === 'trend') trendExcel(); else weakExcel(); }
      return true;
    }

    const donut = (v, c, size = 84) => { const R = 30, C = 2 * Math.PI * R, L = C * Math.min(v, 100) / 100;
      return `<svg width="${size}" height="${size}" viewBox="0 0 86 86" aria-hidden="true"><circle cx="43" cy="43" r="${R}" fill="none" stroke="var(--track)" stroke-width="11"/><circle cx="43" cy="43" r="${R}" fill="none" stroke="${c}" stroke-width="11" stroke-dasharray="${L} ${C}" transform="rotate(-90 43 43)" stroke-linecap="round"/><text x="43" y="48" text-anchor="middle" font-size="16" font-weight="800" fill="var(--ink)">${v}%</text></svg>`; };
    // v5.8: IN / OUT cards (replace the colour legend) · data: dash_inout, filtered like everything else (scope + dept)
    function loadIo(seq) {
      const date = S.date, shift = S.shift;
      cached(`io|${date}|${shift}`, date, () => rpc('dash_inout', { p_token: me.token, p_date: date, p_shift: shift })).then((r) => {
        if (seq !== S.seq || !V.alive()) return;
        S.io = r && r.ok ? r : false; S.ioIx = new Map(); if (S.io) S.io.rows.forEach(([st, c, a]) => S.ioIx.set(st + '|' + c, a)); if (S.cx) S.cx.memo = {};
        const el = V.q('[data-io]'); if (el) el.innerHTML = ioHtml(); paintKpis(); if (S.cx) { paintMatrix(cx().stores); if (S.alert === 'nob') paintNob(cx().stores); }
      });
    }
    function ioSum() {
      const io = S.io; if (!io || !S.d) return null;
      const set = cx().set, inn = new Map(); let i = 0, o = 0, no = 0, sec = 0;
      io.rows.forEach(([st, c, a, b, n]) => { if (!set.has(st) || !catOk(c)) return; i += a; o += b; no += n; if (c === 'SEC') sec += n; inn.set(st + '|' + c, a); });
      let req = 0, nc = 0; cx().raw.forEach((x) => { if (!catOk(x.c)) return; req += x.req; nc += Math.max(x.req - (inn.get(x.s + '|' + x.c) || 0), 0); });
      return { i, o, no, sec, req, nc, staff: io.staff.filter((x) => set.has(x[0]) && catOk(x[1])) };
    }
    function ioHtml() {
      if (S.io === false) return '';
      const g = ioSum(); if (!g) return '<div class="hint" style="margin-top:10px">Loading IN / OUT…</div>';
      const live = S.io.live, card = (lab, v, sub, cls, act) => `<${act ? `button type="button" data-x="${act}"` : 'div'} class="iocard ${cls}"><small>${lab}</small><b>${fmt(v)}</b><small>${sub}</small></${act ? 'button' : 'div'}>`;
      return `<div class="iorow">${card('Punched IN', g.i, `of ${fmt(g.req)} required`, '', '')}${card('Punched OUT', g.o, g.i ? `${pct(g.o, g.i)}% of IN` : '—', '', '')}
        ${card('IN, no OUT', g.no, g.no ? `${g.sec ? `Security ${fmt(g.sec)} ${live ? 'will' : ''} count absent · ` : ''}tap for list` : live ? 'shifts not over yet' : 'all punched OUT', g.no ? 'bad' : 'good', g.no ? 'noout' : '')}
        ${card('Not come', g.nc, 'required, no IN', g.nc ? 'warn' : 'good', '')}</div>
        ${live ? '<div class="hint" style="margin-top:4px">Live: "IN, no OUT" counts only shifts already over (morning from 4 PM, evening from 11 PM).</div>' : ''}`;
    }
    function noOutList() {
      const g = ioSum(); if (!g) return;
      const st = new Map(cx().stores.map((x) => [x.code, x]));
      const rows = g.staff.map(([sc, c, nm, code, t, sh]) => { const x = st.get(sc) || {}; return { ZFM: x.zfm_name || x.zfm || '', AM: x.am_name || x.am || '', Store: sc, 'Store name': x.name || '', Dept: cname(c), Name: nm, Code: code || '', 'IN time': t || '', Shift: sh === 'E' ? 'Evening' : 'Morning' }; })
        .sort((a, b) => a.ZFM.localeCompare(b.ZFM) || a.AM.localeCompare(b.AM) || a.Store.localeCompare(b.Store) || a.Name.localeCompare(b.Name));
      const md = modal(`<div class="hd"><div><h3 style="margin:0">IN, no OUT · ${esc(fmtDay(S.date))}</h3><div class="sub">${rows.length} staff punched IN but not OUT${S.cat ? ' · ' + esc(cname(S.cat)) : ''}. Security: counts absent until RLPO / AM decides.</div></div>
        <span class="ftl"><button type="button" class="btn sm" data-nx="xls">⬇ Excel</button><button type="button" class="btn s sm" data-close>✕</button></span></div>
        <div class="tw" style="max-height:60vh;overflow:auto;margin-top:8px"><table><thead><tr><th class="l">AM</th><th class="l">Store</th><th class="l">Dept</th><th class="l">Name</th><th>IN</th><th class="l">Shift</th></tr></thead><tbody>
        ${rows.map((r) => `<tr><td class="l">${esc(r.AM)}</td><td class="l">${esc(r.Store)} · ${esc(r['Store name'])}</td><td class="l">${esc(r.Dept)}</td><td class="l"><b>${esc(r.Name)}</b> <small>${esc(r.Code)}</small></td><td>${esc(r['IN time'])}</td><td class="l">${esc(r.Shift)}</td></tr>`).join('')}</tbody></table></div>`);
      md.style.maxWidth = '900px'; md.style.width = '100%';
      md.querySelector('[data-nx="xls"]').addEventListener('click', () => downloadXlsx(rows, `3PA_IN_no_OUT_${S.date}.xlsx`, 'IN no OUT'));
    }
    // v5.7: Security P / H / P* / MP / A for the stores in view (server sends one row per store → same numbers in every view)
    function sgSum() {
      const d = S.d, set = cx().set, o = { P: 0, H: 0, Pstar: 0, MP: 0, A: 0 };
      if (!d.sg_rows) return d.sg_counts;
      const req = new Map(); cx().raw.forEach((x) => { if (x.c === 'SEC') req.set(x.s, (req.get(x.s) || 0) + x.req); });
      const seen = new Set();
      d.sg_rows.forEach(([s, p, h, ps, mp, ax]) => { if (!set.has(s)) return; seen.add(s);
        o.P += p; o.H += h; o.Pstar += ps; o.MP += mp; o.A += Math.max((req.get(s) || 0) - p - h - ps - mp, ax); });
      req.forEach((q, s) => { if (!seen.has(s)) o.A += q; });
      return o;
    }
    function paintLadder() {
      let sg = '';
      if (S.d.sg_counts && hasCat('SEC') && catOk('SEC')) {
        const g = sgSum(), nS = cx().stores.length;
        sg = `<div class="sub" style="margin-top:12px;font-weight:700">Security · ${S.d.sg_final ? 'final (hours rule: P + H = present)' : 'live (punched IN)'} · ${nS} store${pl(nS)}</div>
          <div class="sgrow"><span class="tg ok" title="Present">P ${fmt(g.P)}</span><span class="tg acc" title="Manual present by RLPO / AM">P* ${fmt(g.Pstar)}</span><span class="tg amb" title="Half day">H ${fmt(g.H)}</span><span class="tg red" title="Absent">A ${fmt(g.A)}</span><span class="tg grey" title="IN without OUT: counts Absent until RLPO / AM decides">MP ${fmt(g.MP)} (A till decided)</span></div>`;
      }
      V.q('[data-ld="lad"]').innerHTML = `<div data-io>${ioHtml()}</div>${sg}`;
    }
    const sortSeg = () => `<div class="seg" title="Sort by %"><button type="button" data-sort="hi" class="${S.sort === 'hi' ? 'on' : ''}">▼ High % first</button><button type="button" data-sort="lo" class="${S.sort === 'lo' ? 'on' : ''}">▲ Low % first</button><button type="button" data-sort="az" class="${S.sort === 'az' ? 'on' : ''}" title="ZFM / AM / store name A–Z">A–Z name</button></div>`;
    const CAP = 150;
    const capRow = (n, cols) => (n > CAP && !S.all ? `<tr><td class="l" colspan="${cols}"><button type="button" class="btn s sm" data-all="1">Show all ${fmt(n)} rows</button> <span class="hint">first ${CAP} shown for speed</span></td></tr>` : '');
    /* v5.7: dept (or brand / vendor) columns + which rows feed them · shared by the dept summary and Excel */
    function mxCols() {
      let cols, colOf, ix, totName = 'Total';
      if (bdReady() && S.sub) {   // v5.9c: vendor / brand columns only when one is picked; a dept alone = that dept only
        const keys = subKeys().filter((x) => !S.sub || x.k === S.sub);
        const many = keys.length > 5, topK = many ? keys.slice(0, 3) : keys, topSet = new Set(topK.map((x) => x.k));
        cols = topK.map((x) => [x.k, sl(x.name)]); if (many) cols.push(['_o', `Others (${keys.length - 3})`]);
        colOf = (r) => (S.sub && r.k !== S.sub ? null : topSet.has(r.k) ? r.k : many ? '_o' : null);
        ix = S.bd.ix; totName = `${cname(S.cat)}${S.sub ? ' · ' + (S.bd.lab[S.sub] || '') : ''} total`;
      } else {
        const cs = cats().filter((c) => c.id === (S.lock || S.cat) || !(S.lock || S.cat));
        cols = cs.map((c) => [c.id, catName(c)]); colOf = (r) => (catOk(r.c) ? r.c : null); ix = ixOf(S.d);
      }
      return { cols, colOf, ix, totName };
    }
    /* dept summary: depts (or brands / vendors of the picked dept) in columns (Req / Avl / %), National by ZFM → AM → Store */
    function paintMatrix(stores) {   // v5.9: MCT tree · ▸ ZFM → AM → Store inline · Bud column · navy Total on top
      const el = V.q('[data-ld="mx"]'); if (!el) return;
      const start = me.role === 'am' || me.role === 'rlpo' ? 'store' : me.role === 'zfm' ? 'am' : 'zfm';
      const path = S.mx || [], top = S.mxTop || start, lv0 = path.length ? path[path.length - 1].next : top;
      const tops = me.role === 'am' || me.role === 'rlpo' ? [] : me.role === 'zfm' ? [['am', 'AM'], ['store', 'Store']] : [['zfm', 'ZFM'], ['am', 'AM'], ['store', 'Store']];
      const nobSet = new Set(alertStores('nob').map((x) => x.s)), showNb = ['HK', 'SEC'].some((c) => hasCat(c) && catOk(c));   // v5.9c: stores with HK / SG not punched
      let st = stores; path.forEach((p) => { st = st.filter((x) => (x[p.key] || '—') === p.val); });
      const { cols, colOf, ix, totName } = mxCols();
      const useBud = !!S.bud && !(bdReady() && S.sub);
      const K = { zfm: (s) => s.zfm || '—', am: (s) => s.am || '—', store: (s) => s.code }, N = { zfm: (s) => s.zfm_name || s.zfm || '—', am: (s) => s.am_name || s.am || '—', store: (s) => `${s.code} · ${s.name || ''}` };
      const NX = { zfm: 'am', am: 'store' };
      const sum = (list) => { const o = { c: {}, t: { q: 0, p: 0, b: 0 } };
        list.forEach((s) => { (ix.get(s.code) || []).forEach((r) => { const ck = colOf(r); if (ck == null) return; const x = o.c[ck] || (o.c[ck] = { q: 0, p: 0, b: 0 });
          const pp = Math.min(r.p, r.req); x.q += r.req; x.p += pp; o.t.q += r.req; o.t.p += pp; });
          if (useBud) cols.forEach((c) => { const b = S.bud.get(s.code + '|' + c[0]) || 0; if (!b) return; const x = o.c[c[0]] || (o.c[c[0]] = { q: 0, p: 0, b: 0 }); x.b += b; o.t.b += b; }); });
        return o; };
      const cell = (o, warn) => { o = o || { q: 0, p: 0, b: 0 }; const v = pct(o.p, o.q), gp = o.q - o.p;
        return `${useBud ? `<td class="bl bud">${o.b ? fmt(o.b) : '—'}</td>` : ''}<td class="${useBud ? '' : 'bl'}"${warn ? ' title="Split (Morning / Evening) not entered by the store"' : ''}>${o.q ? fmt(o.q) : '—'}${warn ? ' <span class="tg amb" style="font-size:10px;padding:0 4px">split?</span>' : ''}</td><td>${o.q || o.p ? fmt(o.p) : '—'}</td><td style="font-weight:700;color:${gp > 0 ? 'var(--red)' : 'var(--mut)'}">${o.q ? (gp > 0 ? '-' + fmt(gp) : '0') : ''}</td><td>${o.q ? `<span class="tg ${v >= 90 ? 'ok' : v >= 70 ? 'amb' : 'red'}">${v}%</span>` : ''}</td>`; };
      const groups = (list, lv) => { const g = new Map(); list.forEach((s) => { const k = K[lv](s); let o = g.get(k); if (!o) g.set(k, (o = { k, n: N[lv](s), list: [], split: lv === 'store' && s.hk_split_set === false })); o.list.push(s); });
        return [...g.values()].map((x) => { const sm = sum(x.list); return { ...x, c: sm.c, t: sm.t, req: sm.t.q, pc: pct(sm.t.p, sm.t.q), nb: x.list.filter((s) => nobSet.has(s.code)).length }; }).sort(byPct); };
      let n = 0; const out = [];
      const walk = (list, lv, depth, pre) => { const L = groups(list, lv), shown = depth || S.all ? L : L.slice(0, CAP); n += depth ? 0 : L.length;
        shown.forEach((x) => { const key = pre + lv + ':' + x.k, open = S.open.has(key), leaf = lv === 'store';
          out.push(`<tr class="click ${depth ? 'l' + (depth + 1) : ''}" data-mxk="${esc(x.k)}" data-mxn="${esc(x.n)}"${leaf ? ' data-mxstore="1"' : ` data-mxt="${esc(key)}"`}><td class="l" style="white-space:nowrap;padding-left:${8 + depth * 16}px">${leaf ? '' : `<b style="display:inline-block;width:12px;color:var(--acc)">${open ? '▾' : '▸'}</b>`}<span class="lk">${esc(x.n)}</span>${leaf ? '' : ` <small style="display:inline;color:var(--mut)">(${x.list.length})</small>`}</td>${cols.map((c) => cell(x.c[c[0]], x.split && c[0] === 'HK' && S.shift !== 'B')).join('')}${cols.length > 1 ? cell(x.t) : ''}${showNb ? `<td class="l">${x.nb ? `<span class="tg red">${x.nb} store${pl(x.nb)}</span>` : '<span class="tg grey">0</span>'}</td>` : ''}</tr>`);
          if (open && !leaf) walk(x.list, NX[lv], depth + 1, key + '/'); }); };
      walk(st, lv0, 0, '');
      const all = sum(st), per = useBud ? 5 : 4;
      const head = { zfm: 'ZFM', am: 'AM', store: 'Store' }[lv0];
      el.innerHTML = `<div class="hd"><div><h2>Department summary · ${useBud ? 'Bud / ' : ''}Req* / Avl${S.cat ? ' · ' + esc(cname(S.cat)) + ' only' + (S.sub && bdReady() ? ' · ' + esc(S.bd.lab[S.sub] || '') : '') : ''}</h2><div class="sub">${lv0 === 'store' ? 'Click a store for staff + last 3 days' : '▸ expand ZFM → AM → Store · click a store for staff'}${useBud ? ' · Req* = store split (Bud = budget)' : ''}</div></div><span class="ftl">${S.open.size ? '<button type="button" class="btn s sm" data-mxc="1">Collapse all</button>' : ''}${sortSeg()}</span></div>
        ${path.length ? `<div class="bc" style="margin-top:6px"><button type="button" data-mx="-1">${me.role === 'admin' || me.role === 'hodept' ? 'National' : 'All my stores'}</button>${path.map((p, i) => ` › <button type="button" data-mx="${i}">${esc(p.name)}</button>`).join('')}</div>` : ''}
        ${tops.length ? `<div class="seg" role="radiogroup" aria-label="Group by" style="margin:6px 0">${tops.map(([v, l]) => `<button type="button" role="radio" aria-checked="${lv0 === v && !path.length}" data-mxtop="${v}" class="${top === v && !path.length ? 'on' : ''}">${l}</button>`).join('')}</div>` : ''}
        <div class="tw"><table class="mxt"><thead><tr><th class="l" rowspan="2">${head}</th>${cols.map((c) => `<th colspan="${per}" class="bl" style="text-align:center">${esc(c[1])}</th>`).join('')}${cols.length > 1 ? `<th colspan="${per}" class="bl" style="text-align:center">${esc(totName)}</th>` : ''}${showNb ? `<th rowspan="2" class="bl">${['HK', 'SEC'].filter((c) => hasCat(c) && catOk(c)).map((c) => c === 'HK' ? 'HK' : 'SG').join(' / ')}<br>not punched</th>` : ''}</tr>
        <tr>${(cols.length > 1 ? [...cols, 0] : cols).map(() => `${useBud ? '<th class="bl">Bud</th><th>Req*</th>' : '<th class="bl">Req</th>'}<th>Avl</th><th>Gap</th><th>%</th>`).join('')}</tr></thead><tbody>
        ${st.length ? `<tr class="tt"><td class="l" style="white-space:nowrap"><b>Total</b> <small style="display:inline">(${st.length} stores)</small></td>${cols.map((c) => cell(all.c[c[0]])).join('')}${cols.length > 1 ? cell(all.t) : ''}${showNb ? `<td class="l"><b>${st.filter((x) => nobSet.has(x.code)).length}</b></td>` : ''}</tr>` : ''}
        ${out.join('') || '<tr><td class="l" colspan="60" style="color:var(--mut)">No stores</td></tr>'}
        ${capRow(n, cols.length * per + per + 1 + (showNb ? 1 : 0))}</tbody></table></div>`;
    }
    function level() { return S.alert ? 'store' : S.path.length ? S.path[S.path.length - 1].next : S.view; }
    function gapLines(stores, rows) {
      const lv = level(), eix = cx().eix;
      if (lv === 'dept') {
        if (bdReady()) {   // brand / vendor lines of the picked dept
          const m = new Map(); bdRowsOf(cx().set).forEach((x) => { if (S.sub && x.k !== S.sub) return; const o = m.get(x.k) || { key: x.k, name: S.bd.lab[x.k] || x.k, st: new Set(), z: new Set(), req: 0, p: 0 };
            o.req += x.req; o.p += Math.min(x.p, x.req); if (x.req) o.st.add(x.s); if (x.req && !x.p) o.z.add(x.s); m.set(x.k, o); });
          return [...m.values()].map((o) => ({ key: o.key, name: o.name, sub: true, n: o.st.size, req: o.req, p: o.p, pc: pct(o.p, o.req), zero: o.z.size, wk: null })).filter((l) => l.req || l.p);
        }
        return cats().filter((c) => catOk(c.id)).map((c) => { let req = 0, p = 0; const st = new Set(), z = new Set();
          eix.forEach((a, s) => a.forEach((x) => { if (x.c !== c.id) return; req += x.req; p += Math.min(x.p, x.req); if (x.req) st.add(s); if (x.req && !x.p) z.add(s); }));
          return { key: c.id, name: catName(c), n: st.size, req, p, pc: pct(p, req), zero: z.size, wk: weekFor(stores.map((s) => s.code), [c.id]) }; })
          .filter((l) => l.req || l.p);
      }
      let fs = stores;
      if (S.alert) { const m = new Map(alertStores(S.alert).map((x) => [x.s, x])); fs = stores.filter((s) => m.has(s.code)).map((s) => ({ ...s, _i: m.get(s.code).info })); }
      const K = { zfm: (s) => s.zfm || '—', am: (s) => s.am || '—', store: (s) => s.code };
      const N = { zfm: (s) => s.zfm_name || s.zfm || '—', am: (s) => s.am_name || s.am || '—', store: (s) => s.name || '' };
      const g = new Map();
      fs.forEach((s) => { const k = K[lv](s); let o = g.get(k);
        if (!o) g.set(k, (o = { key: k, name: N[lv](s), zfm: s.zfm_name || '—', am: s.am_name || '—', stores: [], info: s._i, req: 0, p: 0, z: 0 }));
        o.stores.push(s.code);
        let zr = false; (eix.get(s.code) || []).forEach((r) => { if (!catOk(r.c)) return; o.req += r.req; o.p += Math.min(r.p, r.req); if (r.req && !r.p) zr = true; });
        if (zr) o.z++; });
      return [...g.values()].map((x) => ({ ...x, n: x.stores.length, pc: pct(x.p, x.req), zero: x.z, wk: weekFor(x.stores, S.cat ? [S.cat] : null) }));
    }
    /* v5.9c: "HK / SG nobody" card → who is at fault · HK and SG side by side · ZFM / AM / Store (same radio as the summary) */
    function paintNob(stores) {
      const box = V.q('[data-ld="gap"]'); if (!box) return;
      const start = me.role === 'am' || me.role === 'rlpo' ? 'store' : me.role === 'zfm' ? 'am' : 'zfm';
      const tops = me.role === 'am' || me.role === 'rlpo' ? [] : me.role === 'zfm' ? [['am', 'AM'], ['store', 'Store']] : [['zfm', 'ZFM'], ['am', 'AM'], ['store', 'Store']];
      const lv = S.nobF ? 'store' : S.mxTop || start, eix = cx().eix;
      const D = ['HK', 'SEC'].filter((c) => hasCat(c) && catOk(c)), DL = { HK: 'Housekeeping', SEC: 'Security (SG)' };
      const nob = new Set(alertStores('nob').map((x) => x.s));
      let list = stores.filter((s) => nob.has(s.code)); if (S.nobF) list = list.filter((s) => (s[S.nobF.key] || '—') === S.nobF.val);
      const K = { zfm: (s) => s.zfm || '—', am: (s) => s.am || '—', store: (s) => s.code }, N = { zfm: (s) => s.zfm_name || s.zfm || '—', am: (s) => s.am_name || s.am || '—', store: (s) => `${s.code} · ${s.name || ''}` };
      const g = new Map();
      list.forEach((s) => { const k = K[lv](s); let o = g.get(k);
        if (!o) g.set(k, (o = { k, n: N[lv](s), am: s.am_name || s.am || '—', zfm: s.zfm_name || s.zfm || '—', st: 0, d: {} }));
        o.st++;
        D.forEach((c) => { const x = o.d[c] || (o.d[c] = { q: 0, p: 0, z: 0, n: 0 }); let q = 0, pp = 0; (eix.get(s.code) || []).forEach((r) => { if (r.c === c) { q += r.req; pp += Math.min(r.p, r.req); } }); const pn = punchedN(s.code, c); x.q += q; x.p += pp; x.n += pn; if (q && !pp && !pn) x.z++; }); });
      const L = [...g.values()].sort((a, b) => D.reduce((t, c) => t + (b.d[c] ? b.d[c].z : 0), 0) - D.reduce((t, c) => t + (a.d[c] ? a.d[c].z : 0), 0) || b.st - a.st || a.n.localeCompare(b.n));
      const tot = { st: list.length, d: {} }; D.forEach((c) => { tot.d[c] = L.reduce((o, x) => { const y = x.d[c] || {}; return { q: o.q + (y.q || 0), p: o.p + (y.p || 0), z: o.z + (y.z || 0), n: o.n + (y.n || 0) }; }, { q: 0, p: 0, z: 0, n: 0 }); });
      S.nobList = list.map((x) => x.code); S.nobDepts = D.map((c) => (c === 'SEC' ? 'SG' : c)).join(' / ');
      const leaf = lv === 'store', adm = ['admin', 'hodept'].includes(me.role);
      const dc = (x, bold) => { x = x || { q: 0, p: 0, z: 0, n: 0 }; const gp = x.q - x.p;
        return `<td class="bl">${fmt(x.q)}</td><td>${fmt(x.p)}</td><td style="color:${gp ? 'var(--red)' : 'var(--mut)'};font-weight:700">${gp ? '-' + fmt(gp) : '0'}</td>
          <td class="l">${leaf && !bold ? (x.q && !x.p ? (x.n ? '<span class="tg amb">Punched · not P yet</span>' : '<span class="tg red">Nobody</span>') : x.p < x.q ? `<span class="tg amb">Short ${x.q - x.p}</span>` : x.q ? '<span class="tg ok">OK</span>' : '<span class="tg grey">Not required</span>')
            : x.z ? `<span class="tg red">${bold ? '<b>' + x.z + '</b>' : x.z} store${pl(x.z)}</span>` : '<span class="tg grey">0</span>'}</td>`; };
      const head = { zfm: 'ZFM', am: 'AM', store: 'Store' }[lv];
      box.innerHTML = `<div class="hd"><div><h2>Stores where ${esc(D.map((c) => (c === 'SEC' ? 'SG' : c)).join(' / '))} has not punched · who owns them</h2>
          <div class="sub">${S.shift === 'B' ? 'Both shifts' : SHN[S.shift]} · as per store split (Req*) · ${leaf ? 'click a store for staff' : 'click a row to see its stores'} · worst first</div></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="chip" data-alnob="1" style="background:var(--acc);color:#fff;border-color:var(--acc)" ${list.length ? '' : 'disabled'}>🔔 Alert ${list.length} store${pl(list.length)}</button>
          <button type="button" class="chip" data-clr="alert" style="background:var(--red);color:#fff;border-color:var(--red)">Close list ✕</button></div></div>
        <div data-alform hidden></div>
        ${tops.length ? `<div class="seg" role="radiogroup" aria-label="Group by" style="margin:6px 0">${tops.map(([v, l]) => `<button type="button" role="radio" aria-checked="${lv === v && !S.nobF}" data-mxtop="${v}" class="${lv === v && !S.nobF ? 'on' : ''}">${l}</button>`).join('')}</div>` : ''}
        ${S.nobF ? `<div class="bc" style="margin:6px 0"><button type="button" data-nobf="">All</button> › <b>${esc(S.nobF.name)}</b></div>` : ''}
        <div class="tw"><table class="mxt"><thead><tr><th class="l" rowspan="2">${head}</th>${leaf ? `${me.role !== 'am' ? '<th class="l" rowspan="2">AM</th>' : ''}${adm ? '<th class="l" rowspan="2">ZFM</th>' : ''}` : '<th rowspan="2">Stores</th>'}
          ${D.map((c) => `<th colspan="4" class="bl" style="text-align:center">${DL[c]}</th>`).join('')}</tr>
          <tr>${D.map(() => `<th class="bl">Req*</th><th>Present</th><th>Gap</th><th class="l">${leaf ? 'Status' : 'Nobody in'}</th>`).join('')}</tr></thead><tbody>
          ${L.length ? `<tr class="tt"><td class="l"><b>Total</b></td>${leaf ? `${me.role !== 'am' ? '<td></td>' : ''}${adm ? '<td></td>' : ''}` : `<td>${tot.st}</td>`}${D.map((c) => dc(tot.d[c], 1).replace(/tg grey|tg red|tg ok/g, 'tg')).join('')}</tr>` : ''}
          ${L.map((x) => `<tr class="click" ${leaf ? `data-nobs="${esc(x.k)}"` : `data-nobk="${esc(lv)}|${esc(x.k)}" data-nobn="${esc(x.n)}"`}><td class="l"><span class="lk">${esc(x.n)}</span></td>
            ${leaf ? `${me.role !== 'am' ? `<td class="l"><b>${esc(x.am)}</b></td>` : ''}${adm ? `<td class="l">${esc(x.zfm)}</td>` : ''}` : `<td>${x.st}</td>`}${D.map((c) => dc(x.d[c])).join('')}</tr>`).join('')
            || '<tr><td class="l" colspan="12" style="color:var(--mut)">No store without HK / SG punch 👍</td></tr>'}</tbody></table></div>`;
    }
    function paintGap(stores, rows) {
      if (S.alert === 'nob') return paintNob(stores);
      const lv = level(), lines = gapLines(stores, rows).sort(byPct);
      S.lines = lines; S.lv = lv;
      const subD = lv === 'dept' && bdReady();
      const head = subD ? subKind() : { zfm: 'ZFM', am: 'AM', store: 'Store', dept: 'Dept' }[lv];
      const chips = [S.cat && !S.lock && `<button type="button" class="chip" data-clr="cat">${esc(cname(S.cat))} ✕</button>`,
        S.sub && bdReady() && `<button type="button" class="chip" data-clr="sub">${esc(S.bd.lab[S.sub] || '')} ✕</button>`,
        S.alert && `<button type="button" class="chip" data-clr="alert">${esc(ALN()[S.alert])} ✕</button>`,
        S.q && `<button type="button" class="chip" data-clr="q">Store ${esc(S.q.toUpperCase())} ✕</button>`].filter(Boolean).join(' ')
        + ((S.cat && !S.lock) || S.sub || S.alert || S.q || S.path.length ? ' <button type="button" class="chip" data-clr="all" style="background:var(--red);color:#fff;border-color:var(--red)">Clear all ✕</button>' : '');
      const shown = S.all ? lines : lines.slice(0, CAP);
      V.q('[data-ld="gap"]').innerHTML = `<div class="hd"><div><h2>Where the gaps are</h2><div class="sub">${S.sort === 'az' ? 'Name A–Z' : S.sort === 'hi' ? 'Highest % first' : 'Lowest % first'} · click a row to ${lv === 'store' ? 'see people' : 'open'}</div></div>
        <div class="pills"><span class="sub" style="margin:0 4px 0 0;font-weight:700">VIEW BY</span>${views().map(([v, l]) => `<button type="button" class="pill ${S.view === v && !S.alert && !S.path.length ? 'on' : ''}" data-vw="${v}">${v === 'dept' && bdReady() ? subKind() : l}</button>`).join('')}${sortSeg()}</div></div>
        <div class="bc" style="margin-top:8px"><button type="button" data-bc="-1">All</button>${S.path.map((p, i) => ` › <button type="button" data-bc="${i}">${esc(p.name)}</button>`).join('')} ${chips}</div>
        <div class="tw"><table><thead><tr><th class="l">${head}</th>${lv === 'am' ? '<th class="l">ZFM</th>' : ''}${lv === 'store' && me.role !== 'am' ? `<th class="l">AM</th>${['admin', 'hodept'].includes(me.role) ? '<th class="l">ZFM</th>' : ''}` : ''}${lv !== 'store' ? '<th>Stores</th>' : ''}<th>Required</th><th>Present</th><th>Gap</th><th>%</th><th class="l">${lv === 'store' ? 'Status' : 'Stores with a gap'}</th>${S.alert ? '<th class="l">Why</th>' : ''}<th class="l">Last 7 days (%)</th></tr></thead><tbody>
        ${shown.map((l) => `<tr class="click" data-k="${esc(l.key)}" data-n="${esc(lv === 'store' ? l.key + ' · ' + l.name : l.name)}"${l.sub ? ' data-subrow="1"' : ''}><td class="l"><span class="lk">${esc(lv === 'store' ? l.key : l.name)}</span>${lv === 'store' ? ' ' + esc(l.name) : ''}</td>${lv === 'am' ? `<td class="l">${esc(l.zfm)}</td>` : ''}${lv === 'store' && me.role !== 'am' ? `<td class="l"><b>${esc(l.am)}</b></td>${['admin', 'hodept'].includes(me.role) ? `<td class="l">${esc(l.zfm)}</td>` : ''}` : ''}${lv !== 'store' ? `<td>${l.n}</td>` : ''}
          <td>${fmt(l.req)}</td><td>${fmt(l.p)}</td><td style="color:${l.req - l.p ? 'var(--red)' : 'var(--mut)'};font-weight:700">${l.req - l.p ? '-' + fmt(l.req - l.p) : '0'}</td><td>${l.req ? heat(l.pc) : '—'}</td>
          <td class="l">${l.zero ? `<span class="tg red">${lv === 'store' ? (S.lock ? 'Nobody' : 'Nobody in a dept') : l.zero + ' store' + pl(l.zero)}</span>` : lv === 'store' ? (!l.req ? '<span class="tg grey">Not required</span>' : l.pc >= 90 ? '<span class="tg ok">On track</span>' : '<span class="tg amb">Short</span>') : '—'}</td>${S.alert ? `<td class="l">${esc(l.info || '')}</td>` : ''}
          <td class="l">${weekBoxes(l.wk)}</td></tr>`).join('') || '<tr><td colspan="10" class="l" style="color:var(--mut)">No stores here</td></tr>'}
          ${capRow(lines.length, 10)}</tbody></table></div>`;
    }

    /* ---------- store detail (Security = status only, never times) ---------- */
    const SGT = { P: '<span class="tg ok">P</span>', H: '<span class="tg amb">H · half day</span>', A: '<span class="tg red">A</span>',
      MP: '<span class="tg grey">MP · with RLPO</span>', 'P*': '<span class="tg acc">P* · RLPO exception</span>', IN: '<span class="tg info">On duty</span>' };
    async function storeDetail(code, scroll = true) {
      S.store = code;
      sdEl.innerHTML = `<div class="card">${spin}</div>`;
      const date = S.date, shift = S.shift;
      const r = await cached(`sd|${code}|${date}|${shift}`, date, () => rpc('dash_store', { p_token: me.token, p_store: code, p_date: date, p_shift: shift }));
      if (!V.alive() || S.store !== code || date !== S.date || shift !== S.shift) return;
      if (!r || !r.ok) { sdEl.innerHTML = `<div class="card">${errBox(r)}</div>`; return; }
      const s = (S.d && S.d.stores.find((x) => x.code === code)) || {};
      const subOk = (x) => !S.sub || !bdReady() || x.c !== S.cat || bkey(x.brand, x.vendor) === S.sub;
      const gk = (c, b) => c + '|' + (b || ''); const groups = new Map();
      (r.slots || []).filter((x) => catOk(x.c) && subOk(x)).forEach((x) => groups.set(gk(x.c, x.brand), { c: x.c, brand: x.brand || '', vendor: x.vendor || '', req: x.req, p: x.p, co: x.co, ppl: [] }));
      (r.present || []).filter((a) => catOk(a.c) && subOk(a)).forEach((a) => { const k = gk(a.c, a.brand); if (!groups.has(k)) groups.set(k, { c: a.c, brand: a.brand || '', vendor: a.vendor || '', req: 0, p: 0, ppl: [] }); groups.get(k).ppl.push(a); });
      const stm = (a) => `<a class="lk" href="statement.html?s=${encodeURIComponent(code)}&a=${encodeURIComponent(a.id)}&from=${monthStart(date)}&to=${date}">Statement</a>`;
      const photo = (a) => (a.photo === 'done' ? `<button class="btn ghost sm" style="padding:2px 6px" title="View selfie" data-selfie="${esc(a.id)}|${esc(date)}">📷</button> ${a.live === 'fail' ? '<span class="tg red">Live ✕</span>' : a.live === 'pass' ? '<span class="tg ok">Live ✓</span>' : ''} ` : a.photo === 'pending' ? '<span class="tg red">Selfie due</span> ' : '');
      const body = [...groups.values()].map((g) => {
        const sec = g.c === 'SEC', n = Math.max(g.ppl.length, 1);
        const pr = sec ? g.p : Math.max(g.p, 0);
        const head = `<td class="l" rowspan="${n}" style="vertical-align:top"><b>${esc(cname(g.c))}</b>${g.brand ? `<small>${esc(g.brand)}</small>` : ''}${g.vendor ? `<small>Vendor: ${esc(g.vendor)}</small>` : ''}${sec ? `<small>${esc(r.sg_set || s.sg_set || 8)}-hr set · RLPO ${esc(r.rlpo_name || s.rlpo_name || '—')}</small>` : ''}${g.co ? `<small>${g.co} comp-off</small>` : ''}</td>
          <td rowspan="${n}" style="vertical-align:top">${g.req}</td><td rowspan="${n}" style="vertical-align:top">${pr}</td>
          <td class="l" rowspan="${n}" style="vertical-align:top">${g.req > pr ? `<span class="tg red">Missing ${g.req - pr}</span>` : '<span class="tg ok">OK</span>'}</td>`;
        if (!g.ppl.length) return `<tr>${head}<td class="l" colspan="7" style="color:var(--red);font-weight:700">${g.req ? 'Nobody has punched' : '—'}</td></tr>`;
        return g.ppl.map((a, i) => `<tr>${i ? '' : head}<td class="l">${esc(a.name)}</td><td class="l">${esc(a.code || '')}</td>${sec
          ? `<td class="l" colspan="3">${SGT[a.st] || (a.st ? `<span class="tg grey">${esc(a.st)}</span>` : SGT.IN)}</td>`
          : `<td>${esc(a.first_in || '—')}</td><td>${a.last_out ? esc(a.last_out) : a.out_done ? 'OUT ✓' : '—'}</td><td>${a.hours ?? '—'}</td>`}
          <td class="l">${(a.src || []).length ? (a.src).map((p) => `<div class="srcl"><small>${esc(p.k)}${p.t ? ' ' + esc(p.t) : ''}</small> ${punchSrc(p)}</div>`).join('') : a.via_mod ? '<span class="tg acc">🏪 Store</span>' : '<span class="tg info">📱 Own</span>'}</td><td class="l">${sec ? '' : photo(a)}${stm(a)}</td></tr>`).join('');
      }).join('');
      const hk = r.hk && hasCat('HK') && catOk('HK') ? (r.hk.set ? ` · HK split M ${r.hk.morning} / E ${r.hk.evening}` : ` · <span style="color:var(--amb)">HK split not set (total ${r.hk.total} in Morning)</span>`) : '';
      const regs = (r.regulars_missing || []).filter((a) => catOk(a.c));
      sdEl.innerHTML = `<div class="card"><div class="hd"><div><h2>${esc(code)} · ${esc(r.store_name || s.name || '')}</h2>
        <div class="sub"><b>AM ${esc(s.am_name || s.am || '—')}</b> · <b>ZFM ${esc(s.zfm_name || s.zfm || '—')}</b> · ${esc(fmtDate(date))} · ${SHN[shift]}${S.sub && bdReady() ? ' · ' + esc(S.bd.lab[S.sub] || '') + ' only' : ''}${hk}${hasCat('SEC') && catOk('SEC') ? ' · Security shows status only (no timing)' : ''}</div></div>
        <button type="button" class="btn s sm" data-x="closesd">✕ Close</button></div>
        <div class="tw"><table><thead><tr><th class="l">Dept</th><th>Required</th><th>Present</th><th class="l">Status</th><th class="l">Name</th><th class="l">Code</th><th>IN</th><th>OUT</th><th>Hours</th><th class="l">Punched from</th><th class="l">Photo · Statement</th></tr></thead>
        <tbody>${body || '<tr><td class="l" colspan="11" style="color:var(--mut)">Nothing required in this shift, nobody punched</td></tr>'}</tbody></table></div>
        ${regs.length ? `<div class="sub" style="margin-top:10px;font-weight:700">Regulars not here today</div><div class="kv" style="margin-top:6px">${regs.map((a) => `<span class="tg amb">${esc(a.name)} · ${esc(cname(a.c))} · came ${a.days}/7</span>`).join('')}</div>` : ''}<div data-l3="1" style="margin-top:12px"><div class="hint">Loading last 3 days…</div></div></div>`;
      
      last3(code, date, shift);
    }
    // v5.9: who came the last 3 days · IN / OUT per person (dash_store for D-1, D-2, D-3, cached)
    async function last3(code, date, shift) {
      const ds = [1, 2, 3].map((k) => addDays(date, -k));
      const rs = await Promise.all(ds.map((d) => cached(`sd|${code}|${d}|${shift}`, d, () => rpc('dash_store', { p_token: me.token, p_store: code, p_date: d, p_shift: shift }))));
      const box = sdEl.querySelector('[data-l3]'); if (!box || S.store !== code || S.date !== date) return;
      const ppl = new Map();
      rs.forEach((r, i) => { if (!r || !r.ok) return; (r.present || []).filter((a) => catOk(a.c)).forEach((a) => {
        const o = ppl.get(a.id) || { name: a.name, code: a.code || '', c: a.c, d: [null, null, null] }; o.d[i] = a; ppl.set(a.id, o); }); });
      const L = [...ppl.values()].sort((a, b) => cname(a.c).localeCompare(cname(b.c)) || a.name.localeCompare(b.name));
      const cellOf = (a, c) => (!a ? '<td colspan="2" style="color:var(--red)">A</td>' : c === 'SEC' ? `<td colspan="2">${SGT[a.st] || '<span class="tg ok">P</span>'}</td>`
        : `<td>${esc(a.first_in || '—')}</td><td>${a.last_out ? esc(a.last_out) : a.out_done ? 'OUT ✓' : '<span style="color:var(--amb);font-weight:700">no OUT</span>'}</td>`);
      box.innerHTML = `<div class="sub" style="font-weight:700">Last 3 days · IN / OUT${S.cat ? ' · ' + esc(cname(S.cat)) : ''}</div>
        <div class="tw"><table><thead><tr><th class="l" rowspan="2">Dept</th><th class="l" rowspan="2">Name</th>${ds.map((d) => `<th colspan="2" class="bl">${esc(fmtDay(d))}</th>`).join('')}</tr>
        <tr>${ds.map(() => '<th class="bl">IN</th><th>OUT</th>').join('')}</tr></thead><tbody>
        ${L.map((x) => `<tr><td class="l">${esc(cname(x.c))}</td><td class="l"><b>${esc(x.name)}</b> <small>${esc(x.code)}</small></td>${x.d.map((a) => cellOf(a, x.c)).join('')}</tr>`).join('') || '<tr><td class="l" colspan="8" style="color:var(--mut)">Nobody punched in the last 3 days</td></tr>'}</tbody></table></div>`;
    }

    // v5.7: one file, 3 tabs · Current (store rows ZFM → AM → Store) · ZFM · AM · Req / Avl / Gap / % per dept (or brand / vendor)
    function excel() {
      if (!S.d) return;
      let stores = cx().stores;
      if (S.alert) { const m = new Set(alertStores(S.alert).map((x) => x.s)); stores = stores.filter((x) => m.has(x.code)); }
      if (!stores.length) return toast('Nothing to export');
      let cols, colOf, ix;
      if (bdReady()) { const keys = subKeys().filter((x) => !S.sub || x.k === S.sub); cols = keys.map((x) => [x.k, x.name]); colOf = (r) => (S.sub && r.k !== S.sub ? null : r.k); ix = S.bd.ix; }
      else { const cs = (S.lock ? cats().filter((x) => x.id === S.lock) : cats()).filter((x) => catOk(x.id)); cols = cs.map((x) => [x.id, catName(x)]); colOf = (r) => (catOk(r.c) ? r.c : null); ix = ixOf(S.d); }
      const blank = () => ({ c: {}, t: { q: 0, p: 0 }, n: 0 });
      const addStore = (o, code) => { o.n++; (ix.get(code) || []).forEach((r) => { const k = colOf(r); if (k == null) return; const x = o.c[k] || (o.c[k] = { q: 0, p: 0 });
        const p = Math.min(r.p, r.req); x.q += r.req; x.p += p; o.t.q += r.req; o.t.p += p; }); return o; };
      const nums = (o) => { const out = {}; [...cols, ['_t', 'Total']].forEach(([k, n]) => { const x = k === '_t' ? o.t : o.c[k] || { q: 0, p: 0 };
        out[`${n} Req`] = x.q; out[`${n} Avl`] = x.p; out[`${n} Gap`] = x.p - x.q; out[`${n} %`] = x.q ? pct1(x.p, x.q) : ''; }); return out; };
      const by = (a, b) => String(a).localeCompare(String(b), 'en', { numeric: true, sensitivity: 'base' });
      const zn = (x) => x.zfm_name || x.zfm || '—', an = (x) => x.am_name || x.am || '—';
      const sorted = stores.slice().sort((a, b) => by(zn(a), zn(b)) || by(an(a), an(b)) || by(a.code, b.code));
      const hk = hasCat('HK') && catOk('HK') && !bdReady();
      const cur = sorted.map((x) => ({ ZFM: zn(x), AM: an(x), Store: x.code, 'Store name': x.name || '', ...nums(addStore(blank(), x.code)),
        ...(hk ? { 'HK split': x.hk_split_set === false ? 'Not set' : 'Set' } : {}) }));
      const grp = (keyFn, head) => { const m = new Map(); sorted.forEach((x) => { const k = keyFn(x); let o = m.get(k); if (!o) m.set(k, (o = { ...blank(), head: head(x) })); addStore(o, x.code); });
        return [...m.values()].map((o) => ({ ...o.head, Stores: o.n, ...nums(o) })); };
      const zfmT = grp((x) => x.zfm || '—', (x) => ({ ZFM: zn(x) }));
      const amT = grp((x) => (x.zfm || '—') + '|' + (x.am || '—'), (x) => ({ ZFM: zn(x), AM: an(x) }));
      const tag = `${S.date}_${S.shift}${S.upto ? '_' + S.upto.replace(':', '') : ''}${S.cat ? '_' + S.cat : ''}${S.sub && bdReady() ? '_' + String(S.bd.lab[S.sub] || '').replace(/\W+/g, '') : ''}`;
      downloadXlsxBook([['Current', cur], ['ZFM', zfmT], ['AM', amT]], `3PA_Live_${tag}.xlsx`);
    }

    /* ---------- events ---------- */
    const repaint = () => { S.all = false; paint(); };
    function clearAll() { S.q = ''; const q = B('q'); if (q) q.value = ''; S.alert = ''; S.path = []; S.mx = []; S.open.clear(); S.sub = '';
      if (!['am', 'rlpo', 'zfm'].includes(me.role)) { S.zfm = ''; S.am = ''; } else if (me.role === 'zfm') S.am = '';
      if (!S.lock) S.cat = hasCat('HK') ? 'HK' : ''; fillSelects(); repaint(); }
    // v5.9e: store drill opens as an overlay (✕ / Esc / click outside to close) · 2-row table headers stay pinned
    const closeSd = () => { S.store = null; sdEl.innerHTML = ''; };
    sdEl.addEventListener('click', (e) => { if (e.target === sdEl) closeSd(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && V.alive() && sdEl.innerHTML) closeSd(); });
    const fixHeads = () => V.el.querySelectorAll('.tw thead').forEach((t) => { if (t.rows.length > 1) { const h = t.rows[0].getBoundingClientRect().height; for (let i = 1; i < t.rows.length; i++) t.rows[i].querySelectorAll('th').forEach((th) => { th.style.top = h + 'px'; }); } });
    new MutationObserver(() => { cancelAnimationFrame(S.fh); S.fh = requestAnimationFrame(fixHeads); }).observe(V.el, { childList: true, subtree: true });
    // v5.9e: 🔔 push (with sound) to every SM / ASM / DM login of the listed stores + their AMs
    function alertForm() {
      const f = V.q('[data-alform]'); if (!f || !S.nobList || !S.nobList.length) return;
      const n = S.nobList.length;
      f.hidden = false; f.innerHTML = `<div class="note w" style="margin:8px 0"><b>Alert ${n} store${pl(n)}</b> · SM / ASM / DM of each store and its AM get a push with sound.
        <textarea class="f" data-almsg rows="2" maxlength="160" style="width:100%;margin-top:6px">${esc(S.nobDepts)}: nobody has punched at your store yet. Please check and punch IN now.</textarea>
        <div style="margin-top:6px;display:flex;gap:8px"><button type="button" class="btn sm" data-alsend>Send alert</button><button type="button" class="btn s sm" data-alcancel>Cancel</button><span class="sub" data-alres style="align-self:center;margin:0"></span></div></div>`;
    }
    async function alertSend(btn) {
      const f = V.q('[data-alform]'), res = f.querySelector('[data-alres]'), msg = f.querySelector('[data-almsg]').value.trim();
      btn.disabled = true; res.textContent = 'Sending…';
      try {
        const r = await (await fetch(`${CONFIG.url}/functions/v1/push`, { method: 'POST', headers: { apikey: CONFIG.key, Authorization: `Bearer ${CONFIG.key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'alert', token: me.token, stores: S.nobList, msg }) })).json();
        if (r.ok) { res.innerHTML = `<b style="color:var(--grn,#0a7)">Sent ✓</b> ${r.stores_reached} of ${r.stores} stores reached (${r.devices} phones)${r.stores_reached < r.stores ? ` · ${r.stores - r.stores_reached} stores have notifications OFF` : ''}`; }
        else { res.innerHTML = `<span style="color:var(--red)">${esc(errText(r.error))}</span>`; btn.disabled = false; }
      } catch (e) { res.innerHTML = '<span style="color:var(--red)">Network error</span>'; btn.disabled = false; }
    }
    function setCat(c) { if (S.lock) return; S.cat = c; S.sub = ''; S.alert = ''; S.mx = []; repaint(); loadBrands(); }
    V.el.addEventListener('click', (e) => {
      const hm = HOMEMODE && e.target.closest('[data-hd],[data-hv],[data-hm-z],[data-hm-am],[data-hm-st],[data-hm-by]');
      if (hm && S.d) {   // v5.9n: Home ⇄ details
        const dv = hm.dataset;
        if (dv.hmBy) { S.hmBy = dv.hmBy; paintHome(); return; }
        if (dv.hd) { S.date = dv.hd === 'y' ? addDays(todayIST(), -1) : todayIST(); S.upto = ''; S.store = null; sdEl.innerHTML = ''; load(); return; }
        if (dv.hv === 'nob') { S.vw = 'det'; S.alert = 'nob'; S.path = []; S.nobF = null; paint(); const g = V.q('[data-ld="gap"]'); if (g) g.scrollIntoView({ block: 'start' }); return; }
        if (dv.hv) { S.vw = dv.hv; paint(); window.scrollTo(0, 0); return; }
        if (dv.hmZ) { S.zfm = dv.hmZ; S.am = ''; S.view = 'am'; S.cx = null; fillSelects(); }
        if (dv.hmAm) { S.am = dv.hmAm; S.view = 'store'; S.cx = null; fillSelects(); }
        S.vw = 'det'; paint(); window.scrollTo(0, 0); if (dv.hmSt) storeDetail(dv.hmSt); return;
      }
      if (vtClick(e)) return;
      const nb = e.target.closest('[data-nobk],[data-nobs],[data-nobf]');
      if (nb && S.d) {   // v5.9c: nobody list drill · ZFM/AM row → its stores · store row → staff
        if (nb.dataset.nobs) { storeDetail(nb.dataset.nobs); return; }
        if (nb.dataset.nobf != null) { S.nobF = null; paintNob(cx().stores); return; }
        const [key, val] = nb.dataset.nobk.split('|'); S.nobF = { key, val, name: nb.dataset.nobn }; paintNob(cx().stores); return;
      }
      const m = e.target.closest('[data-nd],[data-mx],[data-mxc],[data-mxtop],tr[data-mxk],[data-sort],[data-sub],[data-all]');
      if (m && S.d) {
        if (m.dataset.nd) { const k = Number(m.dataset.nd); if (k !== S.ndays) { S.ndays = k; S.wkAll = false; loadTrend(); paintTrend(); paintWeak(); } return; }
        if (m.dataset.sort) { if (S.sort !== m.dataset.sort) { S.sort = m.dataset.sort; repaint(); } return; }
        if (m.dataset.sub != null) { S.sub = m.dataset.sub; S.alert = ''; repaint(); return; }
        if (m.dataset.all) { S.all = true; paint(); return; }
        if (m.dataset.mxtop) { S.mxTop = m.dataset.mxtop; S.mx = []; S.nobF = null; S.open.clear(); paintMatrix(cx().stores); if (S.alert === 'nob') paintNob(cx().stores); return; }   // v5.9c: ZFM / AM / Store radio
        if (m.dataset.mx != null) { S.mx = (S.mx || []).slice(0, Number(m.dataset.mx) + 1); repaint(); return; }
        if (m.dataset.mxstore) { storeDetail(m.dataset.mxk); return; }
        if (m.dataset.mxt) { const k = m.dataset.mxt; if (S.open.has(k)) [...S.open].forEach((x) => { if (x === k || x.startsWith(k + '/')) S.open.delete(x); }); else S.open.add(k); paintMatrix(cx().stores); return; }
        if (m.dataset.mxc) { S.open.clear(); paintMatrix(cx().stores); return; }   // store row → employee-wise IN / OUT / hours
        if (m.dataset.mxk != null && m.classList.contains('click')) { const start = me.role === 'zfm' ? 'am' : 'zfm', lv = (S.mx || []).length ? S.mx[S.mx.length - 1].next : start;
          (S.mx = S.mx || []).push({ key: lv, val: m.dataset.mxk, name: m.dataset.mxn, next: lv === 'zfm' ? 'am' : 'store' }); repaint(); }
        return;
      }
      if (e.target.closest('[data-alnob]')) { alertForm(); return; }
      if (e.target.closest('[data-alcancel]')) { const f = V.q('[data-alform]'); if (f) { f.hidden = true; f.innerHTML = ''; } return; }
      { const b = e.target.closest('[data-alsend]'); if (b) { alertSend(b); return; } }
      const t = e.target.closest('[data-cat],[data-sh],[data-cp],[data-al],[data-vw],[data-bc],[data-clr],[data-day],[data-x],tr.click');
      if (!t || !S.d) return;
      const D = t.dataset;
      if (D.x === 'noout') { noOutList(); return; }
      if (D.cat != null) { setCat(D.cat); return; }
      if (D.sh) { if (S.shift !== D.sh) { S.shift = D.sh; load(); } return; }
      if (D.cp != null) { if (t.disabled) return; S.upto = D.cp; load({ ov: 1 }); return; }
      if (D.al) { S.alert = S.alert === D.al ? '' : D.al; S.path = []; S.nobF = null; repaint(); if (S.alert === 'nob') V.q('[data-ld="gap"]').scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
      if (D.vw) { S.view = D.vw; S.path = []; S.alert = ''; repaint(); return; }
      if (D.bc != null) { S.path = S.path.slice(0, Number(D.bc) + 1); S.alert = ''; repaint(); return; }
      if (D.clr === 'all') { clearAll(); return; }
      if (D.clr) { if (D.clr === 'q') { S.q = ''; B('q').value = ''; } else if (D.clr === 'cat') { setCat(''); return; } else S[D.clr] = ''; repaint(); return; }
      if (D.day) { if (D.day > todayIST()) return; S.date = D.day; S.store = null; sdEl.innerHTML = ''; load(); return; }
      if (D.x === 'closesd') { S.store = null; sdEl.innerHTML = ''; return; }
      if (t.matches('tr.click')) {
        const lv = S.lv;
        if (lv === 'store') { storeDetail(D.k); return; }
        if (lv === 'dept') {
          if (D.subrow) { S.sub = D.k; S.view = views().some((v) => v[0] === 'store') ? 'store' : S.view; S.path = []; repaint(); return; }
          S.view = views().some((v) => v[0] === 'store') ? 'store' : S.view; S.path = []; setCat(D.k); return;
        }
        S.path.push({ key: lv, val: D.k, name: D.n, next: lv === 'zfm' ? 'am' : 'store' }); repaint();
      }
    });
    V.el.addEventListener('change', (e) => { if (e.target.matches('[data-subsel]') && e.target.value) { S.sub = e.target.value; S.alert = ''; repaint(); } });
    V.bar.addEventListener('change', (e) => {
      const f = e.target.dataset.f;
      if (f === 'date') { const v = e.target.value || todayIST(); S.date = v > todayIST() ? todayIST() : v; S.store = null; sdEl.innerHTML = ''; load(); }
      if (f === 'ven') {
        const v = e.target.value, at = v.indexOf('|');
        if (at < 0) S.sub = ''; else { if (!S.lock) S.cat = v.slice(0, at); S.sub = v.slice(at + 1); }
        S.alert = ''; S.mx = []; repaint(); loadBrands();
      }
      if (f === 'zfm') { S.zfm = e.target.value; S.am = ''; S.path = []; fillSelects(); repaint(); }
      if (f === 'am') { S.am = e.target.value; S.path = []; repaint(); }
    });
    let qT = 0;
    V.bar.addEventListener('input', (e) => {
      if (e.target.dataset.f !== 'q') return;
      S.q = e.target.value; S.path = [];
      clearTimeout(qT); qT = setTimeout(() => { if (S.d) repaint(); }, 150);
    });
    const fresh = () => { CACHE.clear(); S.bd = null; S.rt = null; S.vt = null; load(); };
    V.bar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-f]'); if (!b) return;
      if (b.dataset.f === 'ref') fresh();
      if (b.dataset.f === 'clr' && S.d) clearAll();
      if (b.dataset.f === 'xls') excel();
    });
    // live view refreshes itself every 5 minutes while visible
    V.every(() => { if (S.d && S.d.date === S.d.today && !S.upto && document.visibilityState === 'visible' && !document.querySelector('.ov')) fresh(); }, 5 * 60000);
    load();
    return { reload: fresh };
  }

  /* =====================================================================
     APPROVALS (Pending + History)
     ===================================================================== */
  const CR_KIND = { compoff: 'Comp-off', staff: 'Staff detail change', missed_out: 'Missed OUT', missed_in: 'Missed IN', sg_mispunch: 'SG mis-punch', sg_edit: 'SG time edit', cross_store: 'Phone from other store (SM)',
    week_off: 'Week off (store, direct)', break_shift: 'Break shift (store, direct)', punch_delete: 'Punch deleted (store, direct)', phone_reset: 'Reset phone link' };
  const isSg = (k) => k === 'sg_mispunch' || k === 'sg_edit';
  function crChange(r) {
    const p = r.payload || {};
    if (r.kind === 'compoff') return p.on === false ? `Remove comp-off · ${r.date ? fmtDay(r.date) : ''}` : `Absent → Comp-off · ${r.date ? fmtDay(r.date) : ''}`;
    if (r.kind === 'staff') { const o = p.old || {}, n = p.new || {};
      return ['name', 'vendor', 'brand'].filter((k) => (o[k] || '') !== (n[k] || '')).map((k) => `${k}: ${o[k] || '—'} → ${n[k] || '—'}`).join(' · ') || 'No change'; }
    if (r.kind === 'phone_reset') return `Unlink current phone (…${p.device || ''}) · next punch links the new phone`;
    if (r.kind === 'week_off') return `${p.on === false ? 'Week off removed' : 'Week off'} · ${r.date ? fmtDay(r.date) : ''}`;
    if (r.kind === 'break_shift') return `Break shift ${p.on ? 'ON (4 punches)' : 'OFF'}`;
    if (r.kind === 'punch_delete') return `Deleted ${p.kind || ''} ${p.time || ''} · ${r.date ? fmtDay(r.date) : ''}${p.why ? ' · ' + p.why : ''}`;
    if (r.kind === 'cross_store') return `Registered at ${p.home_store || '?'} · tried ${p.tries || 3}× at ${r.store} · ${r.date ? fmtDay(r.date) : ''} · today only`;
    if (isSg(r.kind)) {
      const bits = [r.date ? fmtDay(r.date) : '', p.in ? `IN ${p.in}` : '', p.out ? `OUT ${p.out}` : '', p.missing ? `missing ${p.missing}` : '', p.sg ? `now ${p.sg}` : ''].filter(Boolean);
      return bits.join(' · ');
    }
    return r.date ? fmtDay(r.date) : '';
  }
  function decisionTag(r) {
    if (r.status === 'pending') return `<span class="tg amb">Pending · ${esc(r.approver || (isSg(r.kind) ? 'RLPO' : 'AM'))}</span>`;
    if (isSg(r.kind)) {
      if (r.status === 'rejected' || r.decision === 'A') return '<span class="tg red">Rejected (A)</span>';
      return r.decision === 'H' ? '<span class="tg amb">Approved as H</span>' : `<span class="tg ok">Approved as ${esc(r.decision || 'P')}</span>`;
    }
    return r.status === 'approved' ? '<span class="tg ok">Approved</span>' : '<span class="tg red">Rejected</span>';
  }
  function decisionText(r) {
    if (r.status === 'pending') return 'Pending';
    if (isSg(r.kind)) return r.status === 'rejected' || r.decision === 'A' ? 'Rejected (A)' : `Approved as ${r.decision || 'P'}`;
    return r.status === 'approved' ? 'Approved' : 'Rejected';
  }
  async function dashPendingCount(me) {
    if (!me || !['am', 'rlpo', 'admin'].includes(me.role) || me.view_by) return 0;
    const r = await rpc('cr_list', { p_token: me.token, p_status: 'pending', p_days: 120 });
    return r && r.ok ? (r.rows || []).filter((x) => x.can_decide).length : 0;
  }

  function ApprovalsView(root, me, opts = {}) {
    const V = mount(root, { bar: false });
    const today = todayIST();
    const S = { tab: 'pend', from: addDays(today, -30), to: today, group: 'all', status: 'all', q: '', pend: null, hist: null, busy: false };
    const decider = ['am', 'rlpo', 'admin'].includes(me.role) && !me.view_by, isAdm = me.role === 'admin' && !me.view_by;
    S.sel = new Set(); S.f = { kind: '', store: '' };
    const title = me.role === 'rlpo' ? 'SG approvals' : decider ? 'Approvals' : 'Approvals (view only)';
    const sub = me.role === 'rlpo' ? 'Security mis-punch (IN without OUT) and time edits from your stores. Until you decide, a mis-punch counts as Absent. Add a remark if you want; every decision is saved.'
      : me.role === 'am' ? 'Requests from your stores: comp-off, staff detail change and Security mis-punch / time edits (you or the RLPO can decide those). Add a remark if you want; every decision is saved with who and when.'
      : isAdm ? 'Admin can approve or reject every request (AM, RLPO and SM ones). Tick rows and use the bar to decide many at once. A remark is mandatory to reject; optional to approve. Security approved in bulk = P.'
        : 'Store requests are decided by their AM; Security mis-punch / edits by the RLPO. You can watch and download, not decide.';
    V.el.insertAdjacentHTML('beforeend', `<div><h1 class="pt">${esc(title)}</h1><div class="sub">${esc(sub)}</div></div>
      <div class="card"><div class="tabs"><button type="button" data-apt="pend" class="on">Pending</button><button type="button" data-apt="hist">History</button></div><div data-ap="body">${spin}</div></div>`);
    const body = V.q('[data-ap="body"]');
    const emit = (n) => { if (typeof opts.onCount === 'function') opts.onCount(n); document.dispatchEvent(new CustomEvent('dash:pending', { detail: { n } })); };

    async function load() {
      V.el.querySelectorAll('[data-apt]').forEach((b) => b.classList.toggle('on', b.dataset.apt === S.tab));
      body.innerHTML = spin;
      if (S.tab === 'pend') {
        const r = await rpc('cr_list', { p_token: me.token, p_status: 'pending', p_days: 120 });
        if (!V.alive() || S.tab !== 'pend') return;
        if (!r || !r.ok) { body.innerHTML = errBox(r); return; }
        S.pend = r.rows || []; emit(S.pend.filter((x) => x.can_decide).length); paintPend();
      } else {
        const r = await rpc('cr_history', { p_token: me.token, p_from: S.from, p_to: S.to, p_group: S.group });
        if (!V.alive() || S.tab !== 'hist') return;
        if (!r || !r.ok) { body.innerHTML = histTools() + errBox(r); return; }
        S.hist = r; paintHist();
      }
    }
    function card(x) {
      const sg = isSg(x.kind);
      const btns = sg
        ? `<button type="button" class="btn g sm" data-dec="${x.id}|P">Approve as P</button><button type="button" class="btn sm" style="background:var(--amb)" data-dec="${x.id}|H">Approve as H</button><button type="button" class="btn r sm" data-dec="${x.id}|A">Reject (A)</button>`
        : `<button type="button" class="btn g sm" data-dec="${x.id}|ok">Approve</button><button type="button" class="btn r sm" data-dec="${x.id}|no">Reject</button>`;
      return `<div class="reqc" data-row="${x.id}">${isAdm ? `<input type="checkbox" data-sel="${x.id}" ${S.sel.has(String(x.id)) ? 'checked' : ''} aria-label="Select" style="width:18px;height:18px;margin:2px 4px 0 0;flex:0 0 auto">` : ''}<div style="min-width:0;flex:1 1 300px"><b>${esc(x.store)}${x.store_name ? ' · ' + esc(x.store_name) : ''} · ${esc(CR_KIND[x.kind] || x.kind)}</b>
        <div class="sub">${esc(x.assoc || '')}${x.assoc_code ? ' · ' + esc(x.assoc_code) : ''}${x.cat ? ' · ' + esc(x.cat) : ''} · from ${esc([x.by_post, x.by_name || x.by].filter(Boolean).join(' '))} · ${esc(x.at || '')}</div>
        <div style="margin-top:4px"><span class="tg info">${esc(crChange(x))}</span></div><div style="margin-top:4px;font-size:13px">“${esc(x.reason || '')}”</div></div>
        <span class="act"><input class="f" data-rmk="${x.id}" placeholder="${isAdm ? 'Remark (mandatory to reject)' : 'Remark (optional)'}" maxlength="300">${btns}</span></div>`;
    }
    function fOk(x) { return (!S.f.kind || x.kind === S.f.kind) && (!S.f.store || [x.store, x.store_name, x.assoc, x.assoc_code].join(' ').toUpperCase().includes(S.f.store.toUpperCase())); }
    function bulkBar() {
      if (!isAdm) return '';
      const kinds = [...new Set(S.pend.map((x) => x.kind))];
      const vis = S.pend.filter((x) => x.can_decide && fOk(x)), n = vis.filter((x) => S.sel.has(String(x.id))).length;
      return `<div class="toolrow" style="margin-top:6px"><span class="ftl"><select data-bf="kind" aria-label="Type"><option value="">All types (${S.pend.length})</option>${kinds.map((k) => `<option value="${esc(k)}" ${S.f.kind === k ? 'selected' : ''}>${esc(CR_KIND[k] || k)} (${S.pend.filter((x) => x.kind === k).length})</option>`).join('')}</select>
          <input class="f" data-bf="store" placeholder="Store / staff" value="${esc(S.f.store)}" style="width:150px"><label class="sub" style="margin:0;display:flex;gap:6px;align-items:center"><input type="checkbox" data-selall ${vis.length && n === vis.length ? 'checked' : ''}> Select all shown (${vis.length})</label></span></div>
        <div data-bulk style="position:sticky;bottom:0;z-index:5;margin-top:8px;background:var(--ink);color:#fff;border-radius:10px;padding:8px 10px;display:${n ? 'flex' : 'none'};gap:8px;align-items:center;flex-wrap:wrap">
          <b data-bn>${n} selected</b><input class="f" data-brm placeholder="Remark for all (mandatory to reject)" maxlength="300" style="flex:1;min-width:180px;color:var(--ink)">
          <button type="button" class="btn g sm" data-bulk-go="ok">✓ Approve ${n}</button><button type="button" class="btn r sm" data-bulk-go="no">✕ Reject ${n}</button></div>`;
    }
    function paintPend() {
      const mine = S.pend.filter((x) => x.can_decide && (!isAdm || fOk(x))), others = S.pend.filter((x) => !x.can_decide);
      const table = others.length ? `${mine.length ? '<h2 style="margin-top:14px">Waiting with others</h2>' : ''}<div class="tw"><table><thead><tr><th class="l">Store</th><th class="l">Type</th><th class="l">Staff</th><th class="l">For date</th><th class="l">Change</th><th class="l">Reason</th><th class="l">From</th><th class="l">Waiting with</th></tr></thead><tbody>
        ${others.map((x) => `<tr><td class="l"><b>${esc(x.store)}</b><small>${esc(x.store_name || '')}</small></td><td class="l">${esc(CR_KIND[x.kind] || x.kind)}</td><td class="l">${esc(x.assoc || '')}<small>${esc(x.assoc_code || '')}</small></td><td class="l">${x.date ? esc(fmtDay(x.date)) : '—'}</td>
          <td class="l">${esc(crChange(x))}</td><td class="l" style="white-space:normal;min-width:180px">${esc(x.reason || '')}</td><td class="l">${esc([x.by_post, x.by_name || x.by].filter(Boolean).join(' '))}<small>${esc(x.at || '')}</small></td><td class="l"><span class="tg amb">${esc(x.approver || (isSg(x.kind) ? 'RLPO' : 'AM'))}</span></td></tr>`).join('')}</tbody></table></div>` : '';
      body.innerHTML = bulkBar() + (mine.length ? `<div class="dlist">${mine.map(card).join('')}</div>` : decider ? '<div class="note k" style="margin-top:8px">All done. No pending requests for you.</div>' : '')
        + table + (!mine.length && !others.length && !decider ? '<div class="note k" style="margin-top:8px">Nothing pending.</div>' : '');
    }
    function histTools() {
      const c = (S.hist && S.hist.counts) || {}, all = (c.pending || 0) + (c.approved || 0) + (c.rejected || 0);
      return `<div class="toolrow" style="margin-top:6px"><span class="ftl"><label class="sub" style="margin:0">From <input class="f" type="date" data-h="from" value="${S.from}" max="${today}"></label>
        <label class="sub" style="margin:0">To <input class="f" type="date" data-h="to" value="${S.to}" max="${today}"></label>
        ${me.role === 'rlpo' ? '' : `<select data-h="group" aria-label="Type"><option value="all"${S.group === 'all' ? ' selected' : ''}>All types</option><option value="other"${S.group === 'other' ? ' selected' : ''}>Store → AM</option><option value="sg"${S.group === 'sg' ? ' selected' : ''}>Security → RLPO / AM</option></select>`}
        <input class="f" data-h="q" placeholder="Search store / name / approver" value="${esc(S.q)}" style="width:220px"></span><button type="button" class="btn sm" data-h="xls">⬇ Excel</button></div>
        ${S.hist ? `<div class="stat" style="margin-top:10px">${[['all', 'All', all, ''], ['pending', 'Pending', c.pending || 0, 'a'], ['approved', 'Approved', c.approved || 0, ''], ['rejected', 'Rejected', c.rejected || 0, 'r']]
          .map(([k, l, n, cls]) => `<button type="button" data-hs="${k}" class="${S.status === k ? 'on' : ''} ${cls}">${l}<b>${n}</b></button>`).join('')}</div>` : ''}`;
    }
    function histRows() {
      const q = S.q.trim().toLowerCase();
      return ((S.hist && S.hist.rows) || []).filter((h) => (S.status === 'all' || h.status === S.status)
        && (!q || [h.store, h.store_name, h.assoc, h.assoc_code, h.by_name, h.decided_by, CR_KIND[h.kind], h.reason, h.note].join(' ').toLowerCase().includes(q)));
    }
    function paintHist() {
      const R = histRows();
      body.innerHTML = histTools() + `<div class="tw"><table><thead><tr><th class="l">Decided on</th><th class="l">Store</th><th class="l">Type</th><th class="l">Staff</th><th class="l">Change</th><th class="l">Reason</th><th class="l">Requested</th><th class="l">Decision</th><th class="l">By</th><th class="l">Remark</th></tr></thead><tbody>
        ${R.map((h) => `<tr><td class="l">${esc(h.decided_at || '—')}</td><td class="l"><b>${esc(h.store)}</b><small>${esc(h.store_name || '')}</small></td><td class="l">${esc(CR_KIND[h.kind] || h.kind)}</td><td class="l">${esc(h.assoc || '')}<small>${esc([h.assoc_code, h.cat].filter(Boolean).join(' · '))}</small></td>
          <td class="l">${esc(crChange(h))}</td><td class="l" style="white-space:normal;min-width:160px">${esc(h.reason || '')}</td><td class="l">${esc(h.at || '')}<small>${esc([h.by_post, h.by_name || h.by].filter(Boolean).join(' '))}</small></td>
          <td class="l">${decisionTag(h)}</td><td class="l">${esc(h.decided_by ? `${h.decided_by_role ? roleLabel(h.decided_by_role) + ' ' : ''}${h.decided_by}` : '—')}</td><td class="l" style="white-space:normal">${esc(h.note || '')}</td></tr>`).join('')
          || '<tr><td class="l" colspan="10" style="color:var(--mut)">No requests in these dates</td></tr>'}</tbody></table></div>
        <div class="sub">${R.length} request${pl(R.length)} · ${esc(fmtDate(S.hist.from || S.from))} – ${esc(fmtDate(S.hist.to || S.to))} · every approve / reject is saved with who and when, and also goes to the Access log</div>`;
    }
    async function decide(btn) {
      if (S.busy) return;
      const [id, v] = btn.dataset.dec.split('|'), row = (S.pend || []).find((x) => String(x.id) === id); if (!row) return;
      const sg = isSg(row.kind), inp = V.q(`[data-rmk="${id}"]`), note = inp ? inp.value.trim() : '';
      const approve = sg ? v !== 'A' : v === 'ok';
      if (isAdm && !approve && !note) { toast('Remark is mandatory to reject.'); if (inp) inp.focus(); return; }
      S.busy = true; const box = btn.closest('.reqc'); box.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      const r = await rpc('cr_decide', { p_token: me.token, p_id: Number(id), p_approve: approve, p_note: note || null, p_status: sg ? v : null });
      S.busy = false;
      if (r && r.ok) {
        toast(sg ? (v === 'A' ? 'Rejected · marked A' : `Approved as ${v}`) : approve ? 'Approved' : 'Rejected');
        S.pend = S.pend.filter((x) => String(x.id) !== id); emit(S.pend.filter((x) => x.can_decide).length); paintPend();
      } else {
        toast(errText(r && r.error)); box.querySelectorAll('button').forEach((b) => { b.disabled = false; });
        if (r && r.error === 'ALREADY_DECIDED') load();
      }
    }
    async function bulk(ok) {
      if (S.busy) return;
      const ids = S.pend.filter((x) => x.can_decide && fOk(x) && S.sel.has(String(x.id))).map((x) => Number(x.id));
      const note = (V.q('[data-brm]') || {}).value ? V.q('[data-brm]').value.trim() : '';
      if (!ids.length) return;
      if (!ok && !note) { toast('Remark is mandatory to reject.'); V.q('[data-brm]').focus(); return; }
      if (!window.confirm(`${ok ? 'Approve' : 'Reject'} ${ids.length} request${pl(ids.length)}?`)) return;
      S.busy = true; V.el.querySelectorAll('[data-bulk-go]').forEach((b) => { b.disabled = true; });
      // v5.9c: server takes max 500 per call; select-all can be 1,000+. Send in chunks of 400.
      let r = { ok: true, done: 0, failed: [] };
      for (let i = 0; i < ids.length && r.ok; i += 400) {
        const part = await rpc('cr_decide_bulk', { p_token: me.token, p_ids: ids.slice(i, i + 400), p_approve: ok, p_note: note || null });
        if (!part || !part.ok) { r = part || { ok: false, error: 'NETWORK' }; break; }
        r.done += part.done || 0; r.failed = r.failed.concat(part.failed || []);
      }
      S.busy = false;
      if (!r || !r.ok) { toast(errText(r && r.error)); V.el.querySelectorAll('[data-bulk-go]').forEach((b) => { b.disabled = false; }); return; }
      const bad = r.failed || [];
      toast(`${ok ? 'Approved' : 'Rejected'} ${r.done}${bad.length ? ` · ${bad.length} not done (${[...new Set(bad.map((x) => errText(x.error)))].join(', ')})` : ''}`, bad.length ? 6000 : 2600);
      S.sel.clear(); load();
    }
    function selPaint() {
      const vis = S.pend.filter((x) => x.can_decide && fOk(x)), n = vis.filter((x) => S.sel.has(String(x.id))).length, bar = V.q('[data-bulk]');
      if (bar) { bar.style.display = n ? 'flex' : 'none'; V.q('[data-bn]').textContent = `${n} selected`; V.q('[data-bulk-go="ok"]').textContent = `✓ Approve ${n}`; V.q('[data-bulk-go="no"]').textContent = `✕ Reject ${n}`; }
      const all = V.q('[data-selall]'); if (all) all.checked = vis.length > 0 && n === vis.length;
    }
    V.el.addEventListener('change', (e) => {
      const c = e.target;
      if (c.dataset.sel) { if (c.checked) S.sel.add(c.dataset.sel); else S.sel.delete(c.dataset.sel); selPaint(); return; }
      if (c.hasAttribute('data-selall')) { S.pend.filter((x) => x.can_decide && fOk(x)).forEach((x) => { if (c.checked) S.sel.add(String(x.id)); else S.sel.delete(String(x.id)); }); paintPend(); return; }
      if (c.dataset.bf === 'kind') { S.f.kind = c.value; S.sel.clear(); paintPend(); }
    });
    let bft = 0;
    V.el.addEventListener('input', (e) => { if (e.target.dataset.bf !== 'store') return; clearTimeout(bft); const v = e.target.value; bft = setTimeout(() => { S.f.store = v; S.sel.clear(); paintPend(); const i = V.q('[data-bf="store"]'); if (i) { i.focus(); i.setSelectionRange(v.length, v.length); } }, 250); });
    V.el.addEventListener('click', (e) => {
      const bg = e.target.closest('[data-bulk-go]'); if (bg) { bulk(bg.dataset.bulkGo === 'ok'); return; }
      const t = e.target.closest('[data-apt],[data-dec],[data-hs],[data-h="xls"]'); if (!t) return;
      if (t.dataset.apt) { if (S.tab !== t.dataset.apt) { S.tab = t.dataset.apt; load(); } return; }
      if (t.dataset.dec) { decide(t); return; }
      if (t.dataset.hs) { S.status = t.dataset.hs; paintHist(); return; }
      if (t.dataset.h === 'xls') {
        const R = histRows();
        downloadXlsx(R.map((h) => ({ 'Requested on': h.at || '', Store: h.store, 'Store name': h.store_name || '', Type: CR_KIND[h.kind] || h.kind, Staff: h.assoc || '', Code: h.assoc_code || '', Dept: h.cat || '',
          'For date': h.date || '', Change: crChange(h), Reason: h.reason || '', 'Requested by': [h.by_post, h.by_name || h.by].filter(Boolean).join(' '), Approver: h.approver || '',
          Decision: decisionText(h), 'Decided by': h.decided_by || '', 'Decided on': h.decided_at || '', Remark: h.note || '' })), `3PA_Approvals_${S.from}_${S.to}.xlsx`, 'Approvals');
      }
    });
    V.el.addEventListener('change', (e) => {
      const k = e.target.dataset.h; if (!k || k === 'q') return;
      if (k === 'from' || k === 'to') {
        const v = e.target.value; if (!v) return; S[k] = v > today ? today : v;
        if (S.from > S.to) { if (k === 'from') S.to = S.from; else S.from = S.to; }
      }
      if (k === 'group') S.group = e.target.value;
      load();
    });
    V.el.addEventListener('input', (e) => { if (e.target.dataset.h === 'q') { S.q = e.target.value; const pos = e.target.selectionStart; paintHist(); const n = V.q('[data-h="q"]'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (er) { /* */ } } });
    V.el.addEventListener('keydown', (e) => { const i = e.target.closest('[data-rmk]'); if (i && e.key === 'Enter') e.preventDefault(); });
    load();
    return { reload: load };
  }

  /* =====================================================================
     RLPO: MANUAL PRESENT (P*)
     ===================================================================== */
  function RlpoManualView(root, me) {
    const V = mount(root, { bar: false });
    const today = todayIST(), minD = addDays(today, -45);
    const S = { stores: [], store: '', date: today, guards: [], st: {}, done: [], seq: 0 };
    V.el.insertAdjacentHTML('beforeend', `<div><h1 class="pt">Manual present (exception)</h1><div class="sub">RLPO or AM of the store. Marks a guard Present when the punch could not happen. Shows as <span class="tg acc">P*</span> everywhere; the reason is mandatory and logged.</div></div>
      <div class="card" data-mn="form">${spin}</div><div class="card" data-mn="day"></div><div class="card" data-mn="done" hidden></div>`);
    const form = V.q('[data-mn="form"]'), day = V.q('[data-mn="day"]'), done = V.q('[data-mn="done"]');
    if (!['rlpo', 'am'].includes(me.role) || me.view_by) { form.innerHTML = '<div class="note w">Only an RLPO or AM login can mark Manual present.</div>'; day.hidden = true; return { reload() {} }; }
    const SGL = { P: 'P', H: 'H · half day', A: 'A', MP: 'MP · with RLPO', 'P*': 'P* · manual', IN: 'On duty' };
    const SGC = { P: 'ok', H: 'amb', A: 'red', MP: 'grey', 'P*': 'acc', IN: 'info' };

    async function init() {
      const r = await rpc('dash_overview', { p_token: me.token, p_date: today, p_shift: 'B', p_upto: null });
      if (!V.alive()) return;
      if (!r || !r.ok) { form.innerHTML = errBox(r); return; }
      S.stores = r.stores || [];
      if (!S.stores.length) { form.innerHTML = '<div class="note w">No stores are mapped to you yet. Ask Admin (RLPO Master → Store mapping).</div>'; day.hidden = true; return; }
      S.store = S.stores[0].code;
      form.innerHTML = `<div class="frm">
        <label>Store<select data-m="store">${S.stores.map((s) => `<option value="${esc(s.code)}">${esc(s.code)} · ${esc(s.name || '')}</option>`).join('')}</select></label>
        <label>Date<input class="f" type="date" data-m="date" value="${today}" min="${minD}" max="${today}"></label>
        <label>Guard<select data-m="guard"><option value="">Loading…</option></select></label>
        <label style="grid-column:span 2">Reason (required)<input class="f" data-m="reason" maxlength="300" placeholder="e.g. phone stolen, CCTV checked"></label>
        <label>&nbsp;<button type="button" class="btn" data-m="save">Mark P*</button></label></div>
        <div class="note r" data-m="err" hidden style="margin-top:8px"></div>
        <div class="hint" style="margin-top:8px">Date: today or up to 45 days back. If the guard already has a status that day, P* replaces it.</div>`;
      loadStore();
    }
    async function loadStore() {
      const seq = ++S.seq, store = S.store, date = S.date;
      const gs = form.querySelector('[data-m="guard"]'); gs.innerHTML = '<option value="">Loading…</option>';
      day.innerHTML = spin;
      const [a, d] = await Promise.all([rpc('associates_list', { p_token: me.token, p_store: store }), rpc('dash_store', { p_token: me.token, p_store: store, p_date: date, p_shift: 'B' })]);
      if (!V.alive() || seq !== S.seq) return;
      const byId = new Map();
      ((a && a.ok && a.rows) || []).filter((x) => x.c === 'SEC').forEach((x) => byId.set(String(x.id), { id: x.id, name: x.name, code: x.code, vendor: x.vendor }));
      S.st = {};
      ((d && d.ok && d.present) || []).filter((x) => x.c === 'SEC').forEach((x) => { if (!byId.has(String(x.id))) byId.set(String(x.id), { id: x.id, name: x.name, code: x.code, vendor: x.vendor }); S.st[x.id] = x.st || (date === today ? 'IN' : ''); });
      S.guards = [...byId.values()].sort((x, y) => String(x.name).localeCompare(y.name));
      const lbl = (g) => { const s = S.st[g.id]; return `${g.name}${g.code ? ' · ' + g.code : ''} — ${s ? SGL[s] || s : date < today ? 'no punch (A)' : 'not punched yet'}`; };
      const keep = gs.value;
      gs.innerHTML = S.guards.length ? `<option value="">— Select guard —</option>${S.guards.map((g) => `<option value="${esc(g.id)}"${String(g.id) === keep ? ' selected' : ''}>${esc(lbl(g))}</option>`).join('')}` : '<option value="">No guards registered at this store</option>';
      const sm = S.stores.find((s) => s.code === store) || {};
      day.innerHTML = `<div class="hd"><div><h2>Security at ${esc(store)} · ${esc(fmtDate(date))}</h2><div class="sub">${esc(sm.name || '')}${sm.sg_set ? ` · ${esc(sm.sg_set)}-hr set` : ''} · status only, no timings</div></div></div>
        ${!d || !d.ok ? errBox(d) : `<div class="tw"><table><thead><tr><th class="l">Guard</th><th class="l">Code</th><th class="l">Vendor</th><th class="l">Status</th><th class="l"></th></tr></thead><tbody>
        ${S.guards.map((g) => { const s = S.st[g.id]; return `<tr><td class="l">${esc(g.name)}</td><td class="l">${esc(g.code || '')}</td><td class="l">${esc(g.vendor || '—')}</td>
          <td class="l">${s ? `<span class="tg ${SGC[s] || 'grey'}">${esc(SGL[s] || s)}</span>` : `<span class="tg grey">${date < today ? 'No punch · A' : 'Not punched yet'}</span>`}</td>
          <td class="l">${s !== 'P*' ? `<button type="button" class="lk" data-pick="${esc(g.id)}">Mark P*</button>` : ''}</td></tr>`; }).join('') || '<tr><td class="l" colspan="5" style="color:var(--mut)">No guards registered at this store</td></tr>'}</tbody></table></div>`}`;
    }
    async function save() {
      const err = form.querySelector('[data-m="err"]'), bad = (m) => { err.hidden = false; err.textContent = m; };
      err.hidden = true;
      const gid = form.querySelector('[data-m="guard"]').value, date = form.querySelector('[data-m="date"]').value, reason = form.querySelector('[data-m="reason"]').value.trim();
      if (!gid) return bad('Pick the guard.');
      if (!date || date > today || date < minD) return bad('Date must be today or within the last 45 days.');
      if (reason.length < 5) return bad('Write the reason (at least 5 letters).');
      const btn = form.querySelector('[data-m="save"]'); btn.disabled = true;
      const r = await rpc('rlpo_manual', { p_token: me.token, p_associate: Number(gid), p_date: date, p_reason: reason });
      btn.disabled = false;
      if (!r || !r.ok) return bad(r && r.error === 'BAD_DATE' ? 'Date must be today or within the last 45 days.' : errText(r && r.error));
      const g = S.guards.find((x) => String(x.id) === gid) || {};
      S.done.unshift({ store: S.store, guard: g.name || gid, code: g.code || '', date, reason, at: istNow().toTimeString().slice(0, 5) });
      toast(`${g.name || 'Guard'} marked P* for ${fmtDay(date)}`);
      form.querySelector('[data-m="reason"]').value = ''; form.querySelector('[data-m="guard"]').value = '';
      paintDone(); loadStore();
    }
    function paintDone() {
      done.hidden = !S.done.length;
      done.innerHTML = `<h2>Marked in this session</h2><div class="tw"><table><thead><tr><th class="l">Store</th><th class="l">Guard</th><th class="l">Date</th><th class="l">Reason</th><th class="l">At</th></tr></thead><tbody>
        ${S.done.map((m) => `<tr><td class="l">${esc(m.store)}</td><td class="l">${esc(m.guard)}<small>${esc(m.code)}</small></td><td class="l">${esc(fmtDay(m.date))}</td><td class="l" style="white-space:normal">${esc(m.reason)}</td><td class="l">${esc(m.at)}</td></tr>`).join('')}</tbody></table></div>
        <div class="sub">Full history is in the Access log (Admin) as sg_approve · manual P*.</div>`;
    }
    V.el.addEventListener('change', (e) => {
      const k = e.target.dataset.m;
      if (k === 'store') { S.store = e.target.value; loadStore(); }
      if (k === 'date') { const v = e.target.value; if (!v) return; S.date = v > today ? today : v < minD ? minD : v; e.target.value = S.date; loadStore(); }
    });
    V.el.addEventListener('click', (e) => {
      if (e.target.closest('[data-m="save"]')) { save(); return; }
      const p = e.target.closest('[data-pick]');
      if (p) { const gs = form.querySelector('[data-m="guard"]'); gs.value = p.dataset.pick; form.scrollIntoView({ behavior: 'smooth', block: 'start' }); form.querySelector('[data-m="reason"]').focus(); }
    });
    V.el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.dataset.m === 'reason') { e.preventDefault(); save(); } });
    init();
    return { reload: loadStore };
  }


  /* =====================================================================
     v5.7: AM / ADMIN DIRECT EDIT of one store (same RPCs as SM / ASM, with p_store) · reason mandatory, logged "Direct by AM"
     ===================================================================== */
  const CATN = { HK: 'Housekeeping', SEC: 'Security', TBP: 'Travel Brand Promoter', CDIT: 'CDIT Promoter' };
  function StoreEdit(me, code, name, onDone) {
    const today = todayIST(), yday = addDays(today, -1);
    const md = modal(`<div class="hd"><div><h3 style="margin:0">✏️ ${esc(code)} · ${esc(name || '')}</h3><div class="sub">Direct edit as ${esc(me.role === 'admin' ? 'Admin' : 'AM')} · no approval · reason is mandatory and logged with your name</div></div><button type="button" class="btn s sm" data-close>✕</button></div>
      <div data-se="hk" style="margin-top:10px"></div><div data-se="list" style="margin-top:10px">${spin}</div>`, { cls: 'wide' });
    md.style.maxWidth = '860px'; md.style.width = '100%';
    const S = { rows: [], brands: {}, hk: null, act: null, q: '' };
    const box = (k) => md.querySelector(`[data-se="${k}"]`);
    async function load() {
      const [a, h, c] = await Promise.all([rpc('associates_list', { p_token: me.token, p_store: code }), rpc('hk_split_get', { p_token: me.token, p_store: code }), rpc('actual_get', { p_token: me.token, p_store: code })]);
      if (!md.isConnected) return;
      if (!a || !a.ok) { box('list').innerHTML = errBox(a); return; }
      if (a.can_edit === false) { box('list').innerHTML = '<div class="note w">You can only view this store.</div>'; return; }
      S.rows = a.rows || []; S.brands = a.brands || {}; S.hk = h && h.ok ? h : null; S.act = c && c.ok ? c : null;
      paintHk(); paintList();
    }
    function paintHk() {
      const h = S.hk, act = S.act;
      const actRows = (act && act.rows) || [];
      box('hk').innerHTML = `<div class="cols2" style="gap:10px">
        <div class="card" style="padding:10px 12px"><b>HK split (Morning / Evening)</b>${!h || !h.has_hk ? '<div class="sub">No Housekeeping total set for this store.</div>' : `
          <div class="sub">Target ${h.total}${h.actual != null ? ` (reporting; budget ${h.budget})` : ''} · ${h.set ? `now M ${h.morning} / E ${h.evening}` : '<span style="color:var(--amb)">not set</span>'}</div>
          <div class="ftl" style="margin-top:6px"><input class="f" type="number" min="0" max="99" data-hk="m" value="${h.set ? h.morning : ''}" placeholder="Morning" style="width:90px"><input class="f" type="number" min="0" max="99" data-hk="e" value="${h.set ? h.evening : ''}" placeholder="Evening" style="width:90px"><button type="button" class="btn sm" data-se-act="hk">Save split</button></div>`}</div>
        <div class="card" style="padding:10px 12px"><b>Actual reporting count</b><div class="sub">% stays on budget; shows Reporting / Excess</div>
          ${actRows.length ? actRows.map((x) => `<div class="ftl" style="margin-top:6px"><span style="min-width:110px">${esc(CATN[x.c] || x.c)} · budget ${x.budget}</span><input class="f" type="number" min="0" max="99" data-act="${esc(x.c)}" value="${x.actual ?? ''}" placeholder="Actual" style="width:80px"><button type="button" class="btn s sm" data-se-act="act" data-c="${esc(x.c)}">Save</button></div>`).join('') : '<div class="sub">No HK / Security budget.</div>'}</div></div>`;
    }
    function paintList() {
      const q = S.q.trim().toUpperCase();
      const rows = S.rows.filter((a) => !q || [a.name, a.code, a.vendor, a.brand].join(' ').toUpperCase().includes(q));
      const groups = {}; rows.forEach((a) => (groups[a.c] = groups[a.c] || []).push(a));
      box('list').innerHTML = `<div class="ftl"><input class="f" data-se="q" placeholder="Find staff / code / vendor" value="${esc(S.q)}" style="width:240px"><span class="hint">${S.rows.length} staff registered</span></div>
        ${Object.keys(groups).sort().map((c) => `<div class="sub" style="margin:12px 0 4px;font-weight:700">${esc(CATN[c] || c)} · ${groups[c].length}</div>
        <div class="tw"><table><thead><tr><th class="l">Name</th><th class="l">Code</th><th class="l">${c === 'HK' || c === 'SEC' ? 'Vendor' : 'Brand · vendor'}</th><th class="l">Phone</th><th class="l">Actions</th></tr></thead><tbody>
        ${groups[c].map((a) => `<tr><td class="l"><b>${esc(a.name)}</b>${a.bs ? ' <span class="tg info">Break shift</span>' : ''}</td><td class="l">${esc(a.code || '')}</td><td class="l">${esc([a.brand, a.vendor].filter(Boolean).join(' · ') || '—')}</td>
          <td class="l">${a.phone ? '<span class="tg ok">Linked</span>' : '<span class="tg grey">Not linked</span>'}</td>
          <td class="l" style="white-space:nowrap"><button type="button" class="btn s sm" data-se-act="edit" data-id="${a.id}" title="Edit name / vendor / brand">✏️ Edit</button>
            <button type="button" class="btn s sm" data-se-act="del" data-id="${a.id}" title="Delete wrong punch (today / yesterday)">🗑️ Delete punch</button>
            <button type="button" class="btn s sm" data-se-act="bs" data-id="${a.id}" title="Break shift ${a.bs ? 'OFF' : 'ON'}">⏸️ Break</button>
            <button type="button" class="btn s sm" data-se-act="wo" data-id="${a.id}" title="Week off">🌙 Week off</button>
            ${a.phone ? `<button type="button" class="btn s sm" data-se-act="ph" data-id="${a.id}" title="Change phone link">📱 Phone</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`).join('') || '<div class="sub" style="margin-top:8px">No staff</div>'}`;
    }
    // one small dialog per action: fields + reason (min 5 letters) → RPC with p_store
    function act(title, fields, fn, args, okMsg, opt = {}) {
      const d = modal(`<h3>${title}</h3>${opt.note ? `<div class="note i">${opt.note}</div>` : ''}<div class="frm" style="grid-template-columns:minmax(0,1fr)">${fields}
        <label>Reason (mandatory)<textarea class="f" data-r="rmk" rows="2" maxlength="200"></textarea></label></div><div class="note r" data-r="err" hidden></div>
        <div class="mx"><button type="button" class="btn s" data-close>Cancel</button><button type="button" class="btn ${opt.danger ? 'r' : ''}" data-r="go">${opt.go || 'Save'}</button></div>`);
      d.querySelector('[data-r="go"]').addEventListener('click', async (e) => {
        const er = d.querySelector('[data-r="err"]'), rm = d.querySelector('[data-r="rmk"]').value.trim();
        if (rm.length < 5) { er.hidden = false; er.textContent = 'Write the reason (at least 5 letters).'; return; }
        const extra = typeof args === 'function' ? args(d) : args; if (extra === false) return;
        e.currentTarget.disabled = true;
        const r = await rpc(fn, { p_token: me.token, p_store: code, ...extra, p_remark: rm });
        e.currentTarget.disabled = false;
        if (!r || !r.ok) { er.hidden = false; er.textContent = r && r.error === 'WO_IN_7_DAYS' ? `Already a week off on ${fmtDay(r.near)} (max 1 in 7 days)` : errText(r && r.error); return; }
        d.close(); toast(okMsg); load(); if (onDone) onDone();
      });
      return d;
    }
    async function delPunch(a) {
      const d = act(`🗑️ Delete wrong punch · ${esc(a.name)}`, `<label>Day<select class="f" data-r="day"><option value="${today}">Today · ${esc(fmtDay(today))}</option><option value="${yday}">Yesterday · ${esc(fmtDay(yday))}</option></select></label><div data-r="pl">${spin}</div>`,
        'store_punch_delete', (x) => { const sel = x.querySelector('[name="pid"]:checked'); if (!sel) { const er = x.querySelector('[data-r="err"]'); er.hidden = false; er.textContent = 'Pick the punch to delete.'; return false; } return { p_punch: Number(sel.value), p_reason: 'AM correction' }; },
        'Punch deleted', { danger: true, go: 'Delete punch', note: 'Only today and yesterday. The audit-selfie punch and the only punch of a day cannot be deleted. IN / OUT order is fixed automatically.' });
      const pl = d.querySelector('[data-r="pl"]'), dayS = d.querySelector('[data-r="day"]');
      const fill = async () => { pl.innerHTML = spin; const r = await rpc('store_punches', { p_token: me.token, p_store: code, p_associate: Number(a.id), p_date: dayS.value });
        if (!d.isConnected) return; if (!r || !r.ok) { pl.innerHTML = errBox(r); return; }
        const rows = r.rows || [];
        pl.innerHTML = rows.length < 2 ? '<div class="note w">Less than 2 punches on this day · nothing to delete.</div>'
          : `<div class="dlist">${rows.map((p) => `<label class="post"><span><input type="radio" name="pid" value="${p.id}" ${p.photo === 'none' ? '' : 'disabled'}> <b>${esc(p.k)}</b> ${esc(p.t)}${p.src === 'store' ? ' <small>· store phone</small>' : ''}</span>${p.photo !== 'none' ? '<span class="tg info">📷 audit selfie · keep</span>' : ''}</label>`).join('')}</div>`; };
      dayS.addEventListener('change', fill); fill();
    }
    md.addEventListener('input', (e) => { if (e.target.dataset.se === 'q') { S.q = e.target.value; const pos = e.target.selectionStart; paintList(); const f = md.querySelector('[data-se="q"]'); f.focus(); try { f.setSelectionRange(pos, pos); } catch (x) {} } });
    md.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-se-act]'); if (!b) return;
      const k = b.dataset.seAct, a = S.rows.find((x) => String(x.id) === b.dataset.id);
      if (k === 'hk') {
        const m = Number(md.querySelector('[data-hk="m"]').value), ev = Number(md.querySelector('[data-hk="e"]').value);
        if (md.querySelector('[data-hk="m"]').value === '' || md.querySelector('[data-hk="e"]').value === '') return toast('Enter Morning and Evening');
        if (m + ev !== S.hk.total) return toast(`Morning + Evening must be ${S.hk.total}`);
        b.disabled = true; const r = await rpc('hk_split_set', { p_token: me.token, p_store: code, p_morning: m, p_evening: ev, p_effective: null }); b.disabled = false;
        if (!r || !r.ok) return toast(r && r.error === 'SUM_MISMATCH' ? `Morning + Evening must be ${r.total}` : errText(r && r.error));
        toast('HK split saved'); load(); if (onDone) onDone(); return;
      }
      if (k === 'act') {
        const c = b.dataset.c, n = md.querySelector(`[data-act="${CSS.escape(c)}"]`).value;
        if (n === '' || Number(n) < 0 || Number(n) > 99) return toast('Enter a count 0–99');
        act(`Actual reporting · ${esc(CATN[c] || c)} → ${esc(n)}`, '', 'actual_set', { p_cat: c, p_n: Number(n) }, 'Actual count saved'); return;
      }
      if (!a) return;
      if (k === 'edit') {
        const br = S.brands[a.c] || [];
        act(`✏️ Edit staff · ${esc(a.name)}`, `<label>Name<input class="f" data-f="nm" maxlength="40" value="${esc(a.name)}"></label><label>Vendor<input class="f" data-f="vd" maxlength="60" value="${esc(a.vendor || '')}"></label>
          ${br.length ? `<label>Brand<select class="f" data-f="br">${br.map((x) => `<option ${x === a.brand ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>` : ''}`,
          'store_staff_edit', (d) => ({ p_associate: Number(a.id), p_name: d.querySelector('[data-f="nm"]').value.trim(), p_vendor: d.querySelector('[data-f="vd"]').value.trim(), p_brand: d.querySelector('[data-f="br"]') ? d.querySelector('[data-f="br"]').value : null }), 'Staff details saved');
      } else if (k === 'del') delPunch(a);
      else if (k === 'bs') act(`⏸️ Break shift ${a.bs ? 'OFF' : 'ON'} · ${esc(a.name)}`, '', 'store_break_shift', { p_associate: Number(a.id), p_on: !a.bs }, a.bs ? 'Break shift OFF' : 'Break shift ON',
        { note: a.bs ? 'From today normal 2 punches.' : 'From today 4 punches a day (IN · OUT · IN · OUT). Fewer than 4 = Half day.', go: a.bs ? 'Turn OFF' : 'Turn ON' });
      else if (k === 'wo') {
        const opts = Array.from({ length: 9 }, (_, i) => addDays(today, i - 1)).map((d) => `<option value="${d}" ${d === today ? 'selected' : ''}>${esc(fmtDay(d))}${d === today ? ' · today' : ''}</option>`).join('');
        act(`🌙 Week off · ${esc(a.name)}`, `<label>Date<select class="f" data-f="d">${opts}</select></label>`, 'store_week_off', (d) => ({ p_associate: Number(a.id), p_date: d.querySelector('[data-f="d"]').value, p_on: true }), 'Week off marked',
          { note: 'Max 1 week off in any 7 days. Not on a day with an IN punch.' });
      } else if (k === 'ph') act(`📱 Change phone link · ${esc(a.name)}`, '', 'store_phone_reset', { p_associate: Number(a.id) }, 'Phone link removed · next punch links the new phone',
        { note: 'The link is removed now; the next punch from the new phone links it. Punches already done stay.', go: 'Change phone link' });
    });
    load();
  }

  /* =====================================================================
     STORE TEAM (AM / ZFM / Admin) · MY STORES (RLPO / HO Dept)
     ===================================================================== */
  function StoreTeamView(root, me) {
    const V = mount(root, { bar: false });
    const team = ['am', 'zfm', 'admin'].includes(me.role), canEdit = ['am', 'admin'].includes(me.role) && !me.view_by;
    const title = me.role === 'am' ? 'My stores & team' : team ? 'Store team' : 'My stores';
    V.el.insertAdjacentHTML('beforeend', `<div class="toolrow"><div><h1 class="pt">${esc(title)}</h1><div class="sub" data-tm="sub"></div></div>
      <span class="ftl"><input class="f" type="search" data-tm="q" placeholder="🔍 Store code / name" style="width:200px">${team ? '' : '<button type="button" class="btn sm" data-tm="xls">⬇ Excel</button>'}</span></div>
      ${['am', 'admin'].includes(me.role) && !me.view_by ? '<div class="note i">✏️ Edit store data: change staff name / vendor, delete a wrong punch, break shift, week off, phone link, HK split and actual count directly. Reason is mandatory; everything shows in Approvals → History as "Direct by AM".</div>' : ''}
      ${team ? '<div class="note">One login per post. People register themselves at first login inside the store. If someone left, mark the post vacant so the new person can register.</div>' : ''}
      <div data-tm="list">${spin}</div>`);
    const list = V.q('[data-tm="list"]');
    let data = null, ov = null;
    const shift = istNow().getHours() < 14 ? 'M' : 'B';
    async function load() {
      list.innerHTML = spin;
      const [t, o] = await Promise.all([team ? rpc('store_team', { p_token: me.token }) : Promise.resolve(null), rpc('dash_overview', { p_token: me.token, p_date: todayIST(), p_shift: shift, p_upto: null })]);
      if (!V.alive()) return;
      ov = o && o.ok ? o : null;
      if (team) { if (!t || !t.ok) { list.innerHTML = errBox(t); return; } data = t; }
      else if (!ov) { list.innerHTML = errBox(o); return; }
      paint();
    }
    const cnm = (id) => { const c = ov && ov.categories.find((x) => x.id === id); return c ? catName(c) : id; };
    function today(code) {
      if (!ov) return null;
      const r = ov.rows.filter((x) => x.s === code), q = r.reduce((a, x) => a + x.req, 0), p = r.reduce((a, x) => a + Math.min(x.p, x.req), 0);
      return { r, q, p, v: pct(p, q) };
    }
    function paint() {
      const q = V.q('[data-tm="q"]').value.trim().toUpperCase();
      if (team) {
        const stores = data.stores.filter((s) => !q || s.code.includes(q) || String(s.name).toUpperCase().includes(q));
        V.q('[data-tm="sub"]').textContent = `${data.stores.length} store${pl(data.stores.length)} · today ${SHN[shift]} · one login per post`;
        list.innerHTML = `<div class="cols2">${stores.slice(0, 150).map((s) => { const us = data.rows.filter((u) => u.store === s.code), td = today(s.code);
          return `<div class="card"><div class="hd"><div><h2>${esc(s.code)} · ${esc(s.name)}</h2><div class="sub">${td && td.r.length ? td.r.map((y) => `${esc(cnm(y.c))} ${Math.min(y.p, y.req)}/${y.req}`).join(' · ') : `${us.length}/${POSTS.length} logins`}</div></div><span class="ftl">${td && td.q ? heat(td.v) : ''}${canEdit ? `<button type="button" class="btn sm" data-sedit="${esc(s.code)}" data-n="${esc(s.name)}">✏️ Edit store data</button>` : ''}</span></div>
            <div class="dlist">${POSTS.map((p) => { const u = us.find((x) => x.post === p);
              return `<div class="post"><span><b>${esc(p)}</b> · ${u ? `${esc(u.name)} <small style="color:var(--mut)">${esc(u.emp)}${u.last_login ? ' · ' + esc(u.last_login) : ''}</small>` : '<span class="tg grey">Vacant</span>'}</span>
                ${u ? (data.can_vacate && !me.view_by ? `<button type="button" class="btn s sm" data-vac="${esc(u.emp)}" data-n="${esc(u.name)}" data-p="${esc(p)}">Mark vacant</button>` : '<span class="tg ok">Active</span>') : '<span class="sub">Waiting for registration</span>'}</div>`; }).join('')}</div></div>`; }).join('')
          || '<div class="card"><span class="sub">No stores</span></div>'}</div>`;
        return;
      }
      const stores = ov.stores.filter((s) => !q || s.code.includes(q) || String(s.name).toUpperCase().includes(q));
      V.q('[data-tm="sub"]').textContent = `${ov.stores.length} store${pl(ov.stores.length)} · today ${SHN[shift]} so far`;
      const sec = ov.categories.some((c) => c.id === 'SEC');
      list.innerHTML = `<div class="card"><div class="tw" style="margin-top:0"><table><thead><tr><th class="l">Store</th><th class="l">AM</th><th class="l">ZFM</th>${sec ? '<th class="l">RLPO</th><th>SG set</th>' : ''}<th>Required</th><th>Present</th><th>%</th></tr></thead><tbody>
        ${stores.map((s) => { const td = today(s.code); return `<tr><td class="l"><b>${esc(s.code)}</b> ${esc(s.name || '')}</td><td class="l">${esc(s.am_name || '—')}</td><td class="l">${esc(s.zfm_name || '—')}</td>
          ${sec ? `<td class="l">${esc(s.rlpo_name || '—')}</td><td>${esc(s.sg_set || '—')}-hr</td>` : ''}<td>${td.q}</td><td>${td.p}</td><td>${td.q ? heat(td.v) : '—'}</td></tr>`; }).join('') || '<tr><td class="l" colspan="8" style="color:var(--mut)">No stores</td></tr>'}</tbody></table></div></div>`;
    }
    V.q('[data-tm="q"]').addEventListener('input', () => { if (data || ov) paint(); });
    V.el.addEventListener('click', (e) => {
      if (e.target.closest('[data-tm="xls"]') && ov) {
        downloadXlsx(ov.stores.map((s) => { const td = today(s.code); return { Store: s.code, Name: s.name, AM: s.am_name || '', ZFM: s.zfm_name || '', RLPO: s.rlpo_name || '', 'SG set': s.sg_set || '', Required: td.q, Present: td.p, '%': td.q ? td.v : '' }; }),
          `3PA_My_stores_${todayIST()}.xlsx`, 'Stores');
        return;
      }
      const se = e.target.closest('[data-sedit]'); if (se) { StoreEdit(me, se.dataset.sedit, se.dataset.n); return; }
      const b = e.target.closest('[data-vac]'); if (!b) return;
      const md = modal(`<h3>Mark ${esc(b.dataset.p)} vacant</h3><div class="sub" style="font-size:13px">${esc(b.dataset.n)} (${esc(b.dataset.vac)}) will be logged out and cannot log in. Their history stays.</div>
        <div class="frm" style="grid-template-columns:minmax(0,1fr);margin-top:10px"><label>Reason (required)<select data-v="why"><option>Left the company</option><option>Transferred to another store</option><option>Wrong post registered</option><option>Other</option></select></label>
        <label>Details (optional)<input class="f" data-v="more" maxlength="150"></label></div><div class="note r" data-v="err" hidden></div>
        <div class="mx"><button type="button" class="btn s" data-close>Cancel</button><button type="button" class="btn r" data-v="go">Mark vacant</button></div>`);
      md.querySelector('[data-v="go"]').addEventListener('click', async (ev) => {
        const go = ev.currentTarget; go.disabled = true;
        const more = md.querySelector('[data-v="more"]').value.trim();
        const r = await rpc('store_vacate', { p_token: me.token, p_emp: b.dataset.vac, p_reason: md.querySelector('[data-v="why"]').value + (more ? ' · ' + more : '') });
        if (r && r.ok) { md.close(); toast(`${r.post || b.dataset.p} is now vacant`); load(); return; }
        go.disabled = false; const er = md.querySelector('[data-v="err"]'); er.hidden = false; er.textContent = errText(r && r.error);
      });
    });
    load();
    return { reload: load };
  }

  /* =====================================================================
     STAFF CHURN
     ===================================================================== */
  function ChurnView(root, me) {
    const V = mount(root, { bar: false });
    const S = { days: 30, data: null, ov: null, rows: [], f: { zfm: '', am: '', store: '', cat: '', vendor: '' } };
    V.el.insertAdjacentHTML('beforeend', `<div class="toolrow"><div><h1 class="pt">Churn</h1><div class="sub">How often the person in each required slot changes (last <span data-c="dl">30</span> days). Stable: up to 1 more name than required · Some churn: up to 2× required · High churn: more than that.</div></div>
      <button type="button" class="btn sm" data-c="xls">⬇ Excel</button></div>
      <div class="card ftl" style="padding:8px 12px"><select data-c="zfm" aria-label="ZFM"></select><select data-c="am" aria-label="AM"></select><input class="f" data-c="store" placeholder="Store code" maxlength="4" style="width:100px;text-transform:uppercase">
        <select data-c="cat" aria-label="Dept"></select><select data-c="vendor" aria-label="Vendor"></select><select data-c="days" aria-label="Days"><option value="30">30 days</option><option value="60">60 days</option><option value="90">90 days</option></select></div>
      <div class="kpis k4" data-c="kpi">${spin}</div>
      <div class="card"><h2>Slots</h2><div data-c="tbl"></div></div>
      <div class="card"><h2>Vendor ranking</h2><div data-c="ven"></div></div>`);
    const q = (k) => V.q(`[data-c="${k}"]`);
    const status = (x) => { if (!x.req) return x.names ? 'r' : 'ok'; if (x.names <= x.req + 1) return 'ok'; if (x.names <= x.req * 2) return 'w'; return 'r'; };
    const LBL = { ok: 'Stable', w: 'Some churn', r: 'High churn' }, TG = { ok: 'ok', w: 'amb', r: 'red' };
    async function load() {
      q('kpi').innerHTML = spin;
      const [r, ov] = await Promise.all([rpc('churn', { p_token: me.token, p_days: S.days }),
        S.ov ? Promise.resolve(S.ov) : rpc('dash_overview', { p_token: me.token, p_date: todayIST(), p_shift: 'B', p_upto: null })]);
      if (!V.alive()) return;
      if (!r || !r.ok) { q('kpi').innerHTML = errBox(r); return; }
      S.data = r; S.ov = ov && ov.ok ? ov : { stores: [], categories: [] };
      const stores = S.ov.stores || [];
      const opt = (arr, all, v) => `<option value="">${all}</option>` + arr.map(([k, n]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(n)}</option>`).join('');
      const zf = [...new Map(stores.filter((s) => s.zfm).map((s) => [s.zfm, s.zfm_name || s.zfm]))], am = [...new Map(stores.filter((s) => s.am).map((s) => [s.am, s.am_name || s.am]))];
      q('zfm').innerHTML = opt(zf, 'ZFM: All', S.f.zfm); q('zfm').hidden = zf.length < 2;
      q('am').innerHTML = opt(am, 'AM: All', S.f.am); q('am').hidden = am.length < 2;
      const cs = (S.ov.categories || []).map((c) => [c.id, catName(c)]);
      q('cat').innerHTML = opt(cs, 'Dept: All', S.f.cat); q('cat').hidden = cs.length < 2;
      q('vendor').innerHTML = opt([...new Set((r.rows || []).map((x) => x.vendor).filter(Boolean))].sort().map((v) => [v, v]), 'Vendor: All', S.f.vendor);
      paint();
    }
    function paint() {
      const sm = new Map((S.ov.stores || []).map((s) => [s.code, s]));
      const cn = (id) => { const c = (S.ov.categories || []).find((x) => x.id === id); return c ? catName(c) : id; };
      const rows = (S.data.rows || []).filter((x) => { const s = sm.get(x.s) || {};
        return (!S.f.zfm || s.zfm === S.f.zfm) && (!S.f.am || s.am === S.f.am) && (!S.f.store || x.s === S.f.store) && (!S.f.cat || x.c === S.f.cat) && (!S.f.vendor || x.vendor === S.f.vendor); })
        .map((x) => ({ ...x, st: status(x), sname: (sm.get(x.s) || {}).name || '', cname: cn(x.c) }));
      const n = (k) => rows.filter((x) => x.st === k).length;
      q('kpi').innerHTML = `<div class="kpi"><span class="l">Stable slots</span><span class="v" style="color:var(--ok)">${n('ok')}</span></div><div class="kpi"><span class="l">Some churn</span><span class="v" style="color:var(--amb)">${n('w')}</span></div>
        <div class="kpi"><span class="l">High churn</span><span class="v" style="color:var(--red)">${n('r')}</span></div><div class="kpi"><span class="l">Stores</span><span class="v">${new Set(rows.map((x) => x.s)).size}</span></div>`;
      const order = { r: 0, w: 1, ok: 2 };
      rows.sort((a, b) => order[a.st] - order[b.st] || (b.names - b.req) - (a.names - a.req));
      q('tbl').innerHTML = `<div class="tw"><table><thead><tr><th class="l">Store</th><th class="l">Dept</th><th class="l">Brand</th><th class="l">Vendor</th><th>Required</th><th>Different names</th><th class="l">Status</th></tr></thead><tbody>
        ${rows.slice(0, 500).map((x) => `<tr><td class="l"><b>${esc(x.s)}</b> ${esc(x.sname)}</td><td class="l">${esc(x.cname)}</td><td class="l">${esc(x.brand || '—')}</td><td class="l">${esc(x.vendor || '—')}</td><td>${x.req}</td><td>${x.names}</td><td class="l"><span class="tg ${TG[x.st]}">${LBL[x.st]}</span></td></tr>`).join('')
          || '<tr><td colspan="7" class="l" style="color:var(--mut)">No data</td></tr>'}</tbody></table></div>${rows.length > 500 ? `<div class="sub">Showing 500 of ${rows.length} · Excel has all</div>` : ''}`;
      const vm = new Map(); rows.forEach((x) => { const v = x.vendor || '—'; const o = vm.get(v) || { slots: 0, high: 0, stable: 0 }; o.slots++; if (x.st === 'r') o.high++; if (x.st === 'ok') o.stable++; vm.set(v, o); });
      q('ven').innerHTML = `<div class="tw"><table><thead><tr><th class="l">Vendor</th><th>Slots</th><th>High churn</th><th>Stable %</th></tr></thead><tbody>
        ${[...vm.entries()].sort((a, b) => b[1].high - a[1].high).map(([v, o]) => `<tr><td class="l">${esc(v)}</td><td>${o.slots}</td><td>${o.high}</td><td>${heat(pct(o.stable, o.slots))}</td></tr>`).join('') || '<tr><td colspan="4" class="l" style="color:var(--mut)">No data</td></tr>'}</tbody></table></div>`;
      S.rows = rows;
    }
    V.el.addEventListener('change', (e) => {
      const k = e.target.dataset.c; if (!k || !S.data) return;
      if (k === 'days') { S.days = Number(e.target.value); q('dl').textContent = S.days; load(); return; }
      if (k in S.f && k !== 'store') { S.f[k] = e.target.value; paint(); }
    });
    q('store').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase(); S.f.store = /^[A-Z]{2}\d{2}$/.test(e.target.value) ? e.target.value : ''; if (S.data) paint(); });
    q('xls').addEventListener('click', () => downloadXlsx(S.rows.map((x) => ({ Store: x.s, Name: x.sname, Dept: x.cname, Brand: x.brand || '', Vendor: x.vendor || '', Required: x.req, 'Different names': x.names, Status: LBL[x.st] })), `3PA_Churn_${S.days}d_${todayIST()}.xlsx`, 'Churn'));
    load();
    return { reload: load };
  }

  /* =====================================================================
     USERS & PIN (ZFM + Admin)
     ===================================================================== */
  function PinReset(root, me, rowsLoader) {
    const V = mount(root, { bar: false });
    V.el.insertAdjacentHTML('beforeend', `<div class="toolrow"><div><h1 class="pt">Users &amp; PIN</h1><div class="sub">Reset clears the PIN. The person creates a new PIN at next login.</div></div>
      <input class="f" data-pr="q" placeholder="Search name / emp / store" style="width:220px"></div><div class="card"><div data-pr="tbl">${spin}</div></div>`);
    let rows = [];
    async function load() {
      V.q('[data-pr="tbl"]').innerHTML = spin;
      try { rows = (await rowsLoader()) || []; } catch (e) { rows = []; }
      if (V.alive()) paint();
    }
    function paint() {
      const qv = V.q('[data-pr="q"]').value.trim().toLowerCase();
      const f = rows.filter((u) => !qv || `${u.name} ${u.emp_code} ${u.store_code || ''} ${u.email || ''}`.toLowerCase().includes(qv));
      V.q('[data-pr="tbl"]').innerHTML = `<div class="tw" style="margin-top:0"><table><thead><tr><th class="l">Emp</th><th class="l">Name</th><th class="l">Role</th><th class="l">Post</th><th class="l">Store</th><th class="l">PIN</th><th class="l"></th></tr></thead><tbody>
        ${f.slice(0, 400).map((u) => `<tr><td class="l">${esc(u.emp_code)}</td><td class="l">${esc(u.name)}</td><td class="l">${esc(roleLabel(u.role))}</td><td class="l">${esc(u.post || '—')}</td><td class="l">${esc(u.store_code || '—')}</td>
          <td class="l">${u.locked ? '<span class="tg red">Locked</span>' : u.pin_set ? '<span class="tg ok">Set</span>' : '<span class="tg amb">Not set</span>'}</td>
          <td class="l">${(u.role !== 'admin' || (me.role === 'admin' && u.emp_code !== me.emp)) && (u.pin_set || u.locked) && !me.view_by ? `<button type="button" class="btn s sm" data-reset="${esc(u.emp_code)}">Reset PIN</button>` : ''}</td></tr>`).join('')
          || '<tr><td colspan="7" class="l" style="color:var(--mut)">No users</td></tr>'}</tbody></table></div>${f.length > 400 ? `<div class="sub">Showing 400 of ${f.length} · search to narrow</div>` : ''}`;
    }
    V.q('[data-pr="q"]').addEventListener('input', paint);
    V.el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-reset]'); if (!b) return;
      if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Tap again to confirm'; b.classList.remove('s'); b.classList.add('r'); return; }
      b.disabled = true;
      const r = await rpc('reset_pin', { p_token: me.token, p_emp: b.dataset.reset });
      if (r && r.ok) {
        if (r.code) modal(`<h3>New setup code</h3><div class="sub" style="font-size:13px">${esc(r.name)} needs this code to create a new PIN (valid 7 days). Share it privately, not in a group.</div>
          <div style="font-size:30px;font-weight:800;letter-spacing:6px;text-align:center;margin:12px 0">${esc(r.code)}</div><div class="mx"><button type="button" class="btn" data-close>Done</button></div>`);
        else toast(`PIN reset for ${r.name}`);
        load();
      } else { toast(errText(r && r.error)); b.disabled = false; }
    });
    load();
    return { reload: load };
  }

  /* =====================================================================
     STAFF RATING (v5.5): SM / ASM rate yesterday's staff 1–5 ★ in the store app.
     AM / ZFM / Admin / HO Dept: tasks (pending / missed / done), brand / vendor summary, low ratings with reasons.
     ===================================================================== */
  const STAR = (k) => `<span style="color:#F59E0B;letter-spacing:1px">${'★'.repeat(k)}</span><span style="color:var(--track);letter-spacing:1px">${'★'.repeat(5 - k)}</span>`;
  const RST = { pending: '<span class="tg amb">Pending</span>', missed: '<span class="tg red">Missed</span>', done: '<span class="tg ok">Done</span>' };
  function ratingPendingCount(me) {
    const yd = addDays(todayIST(), -1);
    return rpc('rating_tasks', { p_token: me.token, p_from: yd, p_to: yd }).then((r) => (r && r.ok ? (r.stores || []).filter((x) => x.st === 'pending').length : 0)).catch(() => 0);
  }
  function RatingView(root, me, opts = {}) {
    const V = mount(root);
    const yd = addDays(todayIST(), -1);
    const S = { from: yd, to: yd, tab: 'tasks', st: 'open', q: '', cat: '', r: null, det: null };
    V.bar.innerHTML = `<input class="f" type="date" data-f="from" max="${yd}" value="${S.from}" aria-label="From"><input class="f" type="date" data-f="to" max="${yd}" value="${S.to}" aria-label="To">
      <button type="button" class="btn s sm" data-f="y">Yesterday</button><button type="button" class="btn s sm" data-f="w">Last 7 days</button><button type="button" class="btn s sm" data-f="m">Last 30 days</button>
      <input class="f" data-f="q" placeholder="Store code" maxlength="4" style="width:100px;text-transform:uppercase" aria-label="Store code"><button type="button" class="btn sm" data-f="xls">⬇ Excel</button>`;
    V.el.insertAdjacentHTML('beforeend', `<div data-ld="m">${spin}</div><div data-ld="det"></div>`);
    const M = V.q('[data-ld="m"]'), D = V.q('[data-ld="det"]');
    const B = (k) => V.bar.querySelector(`[data-f="${k}"]`);
    const CN = { HK: 'Housekeeping', SEC: 'Security', TRAVEL: 'Travel', CDIT: 'CDIT' };
    async function load() {
      M.classList.add('busy');
      const r = await rpc('rating_tasks', { p_token: me.token, p_from: S.from, p_to: S.to });
      if (!V.alive()) return; M.classList.remove('busy');
      if (!r || !r.ok) { M.innerHTML = errBox(r); return; }
      S.r = r; if (opts.onCount) opts.onCount((r.stores || []).filter((x) => x.st === 'pending').length);
      paint();
    }
    const qOk = (s) => !S.q || String(s).startsWith(S.q);
    function rowsTasks() { return (S.r.stores || []).filter((x) => qOk(x.s) && (S.st === 'all' || (S.st === 'open' ? x.st !== 'done' : x.st === S.st))); }
    function rowsBrands() { return (S.r.brands || []).filter((x) => !S.cat || x.c === S.cat); }
    function rowsLow() { return (S.r.low || []).filter((x) => qOk(x.s) && (!S.cat || x.c === S.cat)); }
    function paint() {
      const r = S.r, all = r.stores || [];
      const n = { pending: 0, missed: 0, done: 0 }; all.forEach((x) => { n[x.st]++; });
      const ppl = all.reduce((a, x) => a + x.n, 0), rated = all.reduce((a, x) => a + x.rated, 0);
      const sum = all.reduce((a, x) => a + (x.avg || 0) * x.rated, 0), low = all.reduce((a, x) => a + x.low, 0);
      const cs = [...new Set((r.brands || []).map((x) => x.c))];
      M.innerHTML = `<div class="kpis">
          <div class="kpi"><span class="l">Staff present</span><span class="v">${fmt(ppl)}</span><span class="d">${esc(fmtDay(r.from))}${r.to !== r.from ? ' – ' + esc(fmtDay(r.to)) : ''}</span></div>
          <div class="kpi"><span class="l">Rated</span><span class="v">${fmt(rated)} <span class="tg ${pct(rated, ppl) >= 90 ? 'ok' : 'amb'}" style="vertical-align:4px">${pct(rated, ppl)}%</span></span><span class="d">by SM / ASM</span></div>
          <div class="kpi"><span class="l">Average</span><span class="v" style="color:#F59E0B">★ ${rated ? (sum / rated).toFixed(1) : '—'}</span><span class="d">out of 5</span></div>
          <div class="kpi"><span class="l">1–2 ★</span><span class="v" style="color:var(--red)">${fmt(low)}</span><span class="d">with reason</span></div>
          <div class="kpi"><span class="l">Stores pending</span><span class="v" style="color:var(--amb)">${n.pending}</span><span class="d">yesterday · can still rate</span></div>
          <div class="kpi"><span class="l">Stores missed</span><span class="v" style="color:var(--red)">${n.missed}</span><span class="d">day passed, not rated</span></div></div>
        <div class="card"><div class="toolrow"><div class="pills">${[['tasks', '📋 Tasks pending'], ['brand', 'By brand / vendor'], ['low', '1–2 ★ with reason']].map(([k, l]) => `<button type="button" class="pill ${S.tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</div>
          <div class="pills">${S.tab === 'tasks' ? `<div class="seg">${[['open', 'Pending + Missed'], ['pending', 'Pending'], ['missed', 'Missed'], ['done', 'Done'], ['all', 'All']].map(([k, l]) => `<button type="button" data-st="${k}" class="${S.st === k ? 'on' : ''}">${l}</button>`).join('')}</div>`
            : `<button type="button" class="pill ${!S.cat ? 'on' : ''}" data-cat="">All depts</button>${cs.map((c) => `<button type="button" class="pill ${S.cat === c ? 'on' : ''}" data-cat="${esc(c)}">${esc(CN[c] || c)}</button>`).join('')}`}</div></div>
          <div class="tw" style="margin-top:8px">${S.tab === 'tasks' ? tTasks() : S.tab === 'brand' ? tBrand() : tLow()}</div></div>`;
    }
    function tTasks() {
      const L = rowsTasks();
      return `<table><thead><tr><th class="l">Store</th><th class="l">AM</th><th class="l">Day</th><th>Present</th><th>Rated</th><th>Avg</th><th>1–2 ★</th><th class="l">SM / ASM</th><th class="l">Status</th></tr></thead><tbody>
        ${L.slice(0, 500).map((x) => `<tr class="click" data-s="${esc(x.s)}" data-d="${esc(x.d)}"><td class="l"><span class="lk">${esc(x.s)}</span> ${esc(x.name || '')}</td><td class="l">${esc(x.am_name || '—')}</td><td class="l">${esc(fmtDay(x.d))}</td>
          <td>${x.n}</td><td>${x.rated}/${x.n}</td><td>${x.avg != null ? '★ ' + x.avg : '—'}</td><td>${x.low ? `<span class="tg red">${x.low}</span>` : '—'}</td><td class="l">${esc(x.who || '—')}</td><td class="l">${RST[x.st]}</td></tr>`).join('')
        || '<tr><td class="l" colspan="9" style="color:var(--mut)">Nothing here 👍</td></tr>'}</tbody></table>`;
    }
    function tBrand() {
      const L = rowsBrands();
      return `<table><thead><tr><th class="l">Dept</th><th class="l">Brand / vendor</th><th>Present</th><th>Rated</th><th>Avg</th><th>1–2 ★</th></tr></thead><tbody>
        ${L.map((x) => `<tr><td class="l">${esc(CN[x.c] || x.c)}</td><td class="l"><b>${esc(x.b)}</b></td><td>${x.n}</td><td>${x.rated} <small class="hint">${pct(x.rated, x.n)}%</small></td><td>${x.avg != null ? '★ ' + x.avg : '—'}</td><td>${x.low ? `<span class="tg red">${x.low}</span>` : '—'}</td></tr>`).join('')
        || '<tr><td class="l" colspan="6" style="color:var(--mut)">No staff present in these dates</td></tr>'}</tbody></table>`;
    }
    function tLow() {
      const L = rowsLow();
      return `<table><thead><tr><th class="l">Day</th><th class="l">Store</th><th class="l">Name</th><th class="l">Dept · brand / vendor</th><th class="l">Rating</th><th class="l">Reason</th><th class="l">Rated by</th></tr></thead><tbody>
        ${L.map((x) => `<tr class="click" data-s="${esc(x.s)}" data-d="${esc(x.d)}"><td class="l">${esc(fmtDay(x.d))}</td><td class="l"><span class="lk">${esc(x.s)}</span></td><td class="l">${esc(x.name)}</td><td class="l">${esc(CN[x.c] || x.c)} · ${esc(x.b)}</td>
          <td class="l">${STAR(x.stars)}</td><td class="l" style="color:var(--red);white-space:normal">${esc(x.tag || '')}${x.note ? ' · ' + esc(x.note) : ''}</td><td class="l">${esc(x.by || '')}${x.post ? ' (' + esc(x.post) + ')' : ''}</td></tr>`).join('')
        || '<tr><td class="l" colspan="7" style="color:var(--mut)">No 1–2 ★ ratings 👍</td></tr>'}</tbody></table>`;
    }
    async function detail(s, d) {
      D.innerHTML = `<div class="card">${spin}</div>`;
      const r = await rpc('rating_detail', { p_token: me.token, p_store: s, p_date: d });
      if (!V.alive()) return;
      if (!r || !r.ok) { D.innerHTML = `<div class="card">${errBox(r)}</div>`; return; }
      S.det = r;
      D.innerHTML = `<div class="card"><div class="hd"><div><h2>${esc(s)} · ${esc(fmtDate(d))}</h2><div class="sub">Each staff who punched IN that day · rating by SM / ASM${r.can_edit ? ' · admin can correct' : ''}</div></div><button type="button" class="btn s sm" data-x="close">✕ Close</button></div>
        <div class="tw"><table><thead><tr><th class="l">Name</th><th class="l">Code</th><th class="l">Dept · brand / vendor</th><th class="l">Rating</th><th class="l">Reason</th><th class="l">Rated by</th>${r.can_edit ? '<th></th>' : ''}</tr></thead><tbody>
        ${(r.rows || []).map((a) => `<tr><td class="l">${esc(a.name)}</td><td class="l">${esc(a.code || '')}</td><td class="l">${esc(CN[a.c] || a.c)} · ${esc(a.brand || a.vendor || '—')}</td>
          <td class="l">${a.stars ? STAR(a.stars) + (a.edited ? ' <small class="hint">edited</small>' : '') : '<span class="tg amb">Not rated</span>'}</td><td class="l" style="white-space:normal;${a.stars <= 2 ? 'color:var(--red)' : ''}">${esc(a.tag || '')}${a.note ? ' · ' + esc(a.note) : ''}</td>
          <td class="l">${esc(a.by || '')}${a.post ? ' (' + esc(a.post) + ')' : ''}</td>${r.can_edit ? `<td><button type="button" class="btn ghost sm" data-ed="${a.id}">Edit</button></td>` : ''}</tr>`).join('')
        || '<tr><td class="l" colspan="7" style="color:var(--mut)">Nobody punched IN</td></tr>'}</tbody></table></div><a class="lk" href="statement.html?s=${encodeURIComponent(s)}">Open statements ›</a></div>`;
      D.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    function edit(id) {
      const a = (S.det.rows || []).find((x) => String(x.id) === String(id)); if (!a) return;
      const tags = reasonsFor(a.c);
      const m = modal(`<h2>Correct rating · ${esc(a.name)}</h2><div class="sub">${esc(S.det.store)} · ${esc(fmtDate(S.det.date))}</div>
        <div class="frm" style="margin-top:10px"><label>Stars<select id="rgS"><option value="">— remove rating</option>${[5, 4, 3, 2, 1].map((k) => `<option value="${k}"${a.stars === k ? ' selected' : ''}>${'★'.repeat(k)} (${k})</option>`).join('')}</select></label>
        <label>Reason (1–2 ★)<select id="rgT"><option value="">—</option>${tags.map((g) => `<option${a.tag === g ? ' selected' : ''}>${esc(g)}</option>`).join('')}</select></label>
        <label style="grid-column:1/-1">Note<input class="f" id="rgN" maxlength="300" value="${esc(a.note || '')}"></label></div>
        <div id="rgE" class="note r" hidden></div><div class="acts" style="margin-top:10px;display:flex;gap:8px"><button type="button" class="btn" id="rgOk">Save</button><button type="button" class="btn s" id="rgNo">Cancel</button></div>`);
      const q = (x) => (m && m.querySelector ? m.querySelector(x) : document.querySelector(x));
      q('#rgNo').addEventListener('click', () => closeModal());
      q('#rgOk').addEventListener('click', async () => {
        const st = q('#rgS').value ? Number(q('#rgS').value) : null;
        const r = await rpc('rating_admin_set', { p_token: me.token, p_associate: a.id, p_date: S.det.date, p_stars: st, p_tag: q('#rgT').value || null, p_note: q('#rgN').value || null });
        if (!r || !r.ok) { const e = q('#rgE'); e.hidden = false; e.textContent = r && r.error === 'REASON_REQUIRED' ? '1–2 ★ needs a reason and a short note.' : errText(r && r.error); return; }
        closeModal(); toast('Rating saved'); detail(S.det.store, S.det.date); load();
      });
    }
    function excel() {
      if (!S.r) return;
      const name = `Staff_rating_${S.tab}_${S.from}_${S.to}.xlsx`;
      if (S.tab === 'tasks') return downloadXlsx(rowsTasks().map((x) => ({ Store: x.s, 'Store name': x.name || '', AM: x.am_name || '', ZFM: x.zfm_name || '', Day: x.d, Present: x.n, Rated: x.rated, Avg: x.avg ?? '', '1–2 ★': x.low, 'SM / ASM': x.who || '', Status: x.st })), name, 'Tasks');
      if (S.tab === 'brand') return downloadXlsx(rowsBrands().map((x) => ({ Dept: CN[x.c] || x.c, 'Brand / vendor': x.b, Present: x.n, Rated: x.rated, Avg: x.avg ?? '', '1–2 ★': x.low })), name, 'Brands');
      downloadXlsx(rowsLow().map((x) => ({ Day: x.d, Store: x.s, Name: x.name, Dept: CN[x.c] || x.c, 'Brand / vendor': x.b, Stars: x.stars, Reason: x.tag || '', Note: x.note || '', 'Rated by': `${x.by || ''}${x.post ? ' (' + x.post + ')' : ''}` })), name, 'Low');
    }
    V.el.addEventListener('click', (e) => {
      const t = e.target.closest('[data-tab],[data-st],[data-cat],tr.click,[data-x],[data-ed]'); if (!t || !S.r) return;
      if (t.dataset.tab) { S.tab = t.dataset.tab; paint(); return; }
      if (t.dataset.st) { S.st = t.dataset.st; paint(); return; }
      if (t.dataset.cat != null) { S.cat = t.dataset.cat; paint(); return; }
      if (t.dataset.x) { D.innerHTML = ''; return; }
      if (t.dataset.ed) { edit(t.dataset.ed); return; }
      if (t.matches('tr.click')) detail(t.dataset.s, t.dataset.d);
    });
    const setRange = (f, t) => { S.from = f; S.to = t; B('from').value = f; B('to').value = t; D.innerHTML = ''; load(); };
    V.bar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-f]'); if (!b) return; const k = b.dataset.f;
      if (k === 'y') setRange(yd, yd); if (k === 'w') setRange(addDays(yd, -6), yd); if (k === 'm') setRange(addDays(yd, -29), yd);
      if (k === 'xls') excel();
    });
    V.bar.addEventListener('change', (e) => {
      const k = e.target.dataset.f; if (k !== 'from' && k !== 'to') return;
      let f = B('from').value || yd, t = B('to').value || yd; if (t > yd) t = yd; if (f > t) { if (k === 'from') t = f; else f = t; }
      setRange(f, t);
    });
    V.bar.addEventListener('input', (e) => { if (e.target.dataset.f !== 'q') return; e.target.value = e.target.value.toUpperCase(); S.q = e.target.value; if (S.r) paint(); });
    load();
    return { reload: load };
  }

  /* ---------- legacy v4 helpers kept for old callers ---------- */
  function kpi(label, value, extra = '', color = '') {
    return `<div class="kpi"><span class="l">${esc(label)}</span><span class="v"${color ? ` style="color:${color}"` : ''}>${value}</span>${extra}</div>`;
  }
  /* Shell(me, items, onPick): v4 nav API → appShell. items: [{grp}|{id,label}]; onPick(id) renders into #view. */
  function Shell(me, items, onPick) {
    const IC = { live: 'ld', approvals: 'ap', team: 'tm', churn: 'ch', reports: 'stm', pins: 'us' };
    const nav = items.filter((i) => i.id).map((i) => [i.id, i.label, IC[i.id] || 'lg']);
    const host = document.getElementById('root') || document.body;
    const ids = nav.map((n) => n[0]), h = (location.hash || '').slice(1), first = ids.includes(h) ? h : ids[0];
    const S = appShell(host, { me, nav, active: first, title: (nav.find((n) => n[0] === first) || [])[1], onNav: (id) => { location.hash = id; S.setTitle((nav.find((n) => n[0] === id) || [])[1]); onPick(id); } });
    if (!document.getElementById('view')) S.wrap.id = 'view';
    if (first) onPick(first);
    return S;
  }


  /* =====================================================================
     v5.8: NOT FOLLOWED (COO view) · who punched IN but not OUT, who did not come, selfie missed, approvals pending
     ZFM → AM → Store → staff · scope = login (Admin all, ZFM zone, AM own stores) · Excel 3 tabs
     ===================================================================== */
  function NotFollowedView(root, me) {
    const V = mount(root, { bar: false });
    const S = { date: addDays(todayIST(), -1), ov: null, io: null, path: [], open: '' };
    V.el.insertAdjacentHTML('beforeend', `<div class="toolrow"><div><h1 class="pt">Not followed</h1><div class="sub">Who did not follow the punch rules on the day: IN without OUT (Security then counts absent), required but not come, audit selfie missed, approvals still pending. Tap a row to go down ZFM → AM → Store → staff.</div></div>
      <span class="ftl"><input class="f" type="search" data-n="q" placeholder="🔍 Store code / name" style="width:200px"><input class="f" type="date" data-n="date" value="${S.date}" max="${todayIST()}" style="width:150px"><button type="button" class="btn sm" data-n="xls">⬇ Excel</button></span></div>
      <div class="kpis k4" data-n="kpi">${spin}</div><div class="card"><div data-n="bc" class="sub" style="margin-bottom:6px"></div><div data-n="tbl"></div></div>`);
    const q = (k) => V.q(`[data-n="${k}"]`);
    const cn = (id) => { const c = ((S.ov && S.ov.categories) || []).find((x) => x.id === id); return c ? catName(c) : id; };
    async function load() {
      q('kpi').innerHTML = spin; q('tbl').innerHTML = '';
      const [ov, io] = await Promise.all([rpc('dash_overview', { p_token: me.token, p_date: S.date, p_shift: 'B', p_upto: null }), rpc('dash_inout', { p_token: me.token, p_date: S.date, p_shift: 'B' })]);
      if (!V.alive()) return;
      if (!ov || !ov.ok) { q('kpi').innerHTML = errBox(ov); return; }
      if (!io || !io.ok) { q('kpi').innerHTML = errBox(io); return; }
      S.ov = ov; S.io = io; paint();
    }
    // one line per store with every count
    function storeLines() {
      const st = new Map((S.ov.stores || []).map((x) => [x.code, { code: x.code, name: x.name || '', am: x.am || '—', amN: x.am_name || x.am || '—', zfm: x.zfm || '—', zfmN: x.zfm_name || x.zfm || '—', req: 0, inn: 0, no: 0, nc: 0, sf: 0, pd: 0 }]));
      const inn = new Map(); S.io.rows.forEach(([sc, c, a, , n]) => { inn.set(sc + '|' + c, a); const x = st.get(sc); if (x) { x.inn += a; x.no += n; } });
      (S.ov.rows || []).forEach((r) => { const x = st.get(r.s); if (!x) return; x.req += r.req; x.nc += Math.max(r.req - (inn.get(r.s + '|' + r.c) || 0), 0); });
      S.io.selfie.forEach(([sc, n]) => { const x = st.get(sc); if (x) x.sf += n; });
      S.io.pending.forEach(([sc, n]) => { const x = st.get(sc); if (x) x.pd += n; });
      return [...st.values()];
    }
    const start = () => (me.role === 'am' || me.role === 'rlpo' ? 'store' : me.role === 'zfm' ? 'am' : 'zfm');
    function paint() {
      const all = storeLines();
      let lines = all; S.path.forEach((p) => { lines = lines.filter((x) => x[p.key] === p.val); });
      const qq = (q('q').value || '').trim().toUpperCase();   // v5.9: store code / name search → straight to store rows
      if (qq) lines = lines.filter((x) => x.code.includes(qq) || x.name.toUpperCase().includes(qq));
      const lv = qq ? 'store' : S.path.length ? S.path[S.path.length - 1].next : start();
      const sum = (arr) => arr.reduce((a, x) => ({ n: a.n + 1, req: a.req + x.req, inn: a.inn + x.inn, no: a.no + x.no, nc: a.nc + x.nc, sf: a.sf + x.sf, pd: a.pd + x.pd }), { n: 0, req: 0, inn: 0, no: 0, nc: 0, sf: 0, pd: 0 });
      const t = sum(lines);
      const R = 'var(--red)', A = 'var(--amb)', G = 'var(--ok)', sm = (x) => `<small class="sub">${x}</small>`;
      q('kpi').innerHTML = kpi('IN, no OUT', fmt(t.no), sm(S.ov.sg_final ? 'Security counts absent' : 'shifts already over'), t.no ? R : G) + kpi('Not come', fmt(t.nc), sm(`of ${fmt(t.req)} required`), t.nc ? A : G)
        + kpi('Selfie missed', fmt(t.sf), sm('audit selfie not taken'), t.sf ? A : G) + kpi('Approvals pending', fmt(t.pd), sm('right now'), t.pd ? A : G);
      q('bc').innerHTML = `<button type="button" class="lnk" data-n-bc="-1">All</button>${S.path.map((p, i) => ` › <button type="button" class="lnk" data-n-bc="${i}">${esc(p.name)}</button>`).join('')} · ${esc(fmtDay(S.date))}`;
      const groups = new Map();
      lines.forEach((x) => { const k = lv === 'zfm' ? x.zfm : lv === 'am' ? x.am : x.code; let g = groups.get(k); if (!g) groups.set(k, (g = { k, name: lv === 'zfm' ? x.zfmN : lv === 'am' ? x.amN : `${x.code} · ${x.name}`, sub: lv === 'store' ? x.amN : lv === 'am' ? x.zfmN : '', arr: [] })); g.arr.push(x); });
      const rows = [...groups.values()].map((g) => ({ ...g, ...sum(g.arr) })).sort((a, b) => b.no - a.no || b.nc - a.nc || a.name.localeCompare(b.name));
      const red = (v) => (v ? `<b style="color:var(--red)">${fmt(v)}</b>` : '<span style="color:var(--mut)">0</span>');
      q('tbl').innerHTML = rows.length ? `<div class="tw"><table><thead><tr><th class="l">${lv === 'zfm' ? 'ZFM' : lv === 'am' ? 'AM' : 'Store'}</th>${lv !== 'store' ? '<th>Stores</th>' : ''}<th>Required</th><th>Punched IN</th><th>IN, no OUT</th><th>Not come</th><th>Selfie missed</th><th>Pending approvals</th></tr></thead><tbody>
        ${rows.map((r) => `<tr class="click" data-n-row="${esc(r.k)}" data-n-name="${esc(r.name)}"><td class="l"><b>${esc(r.name)}</b>${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</td>${lv !== 'store' ? `<td>${r.n}</td>` : ''}<td>${fmt(r.req)}</td><td>${fmt(r.inn)}</td><td>${red(r.no)}</td><td>${red(r.nc)}</td><td>${r.sf ? fmt(r.sf) : '0'}</td><td>${r.pd ? fmt(r.pd) : '0'}</td></tr>
          ${lv === 'store' && S.open === r.k ? `<tr><td colspan="7" class="l" style="background:var(--bg2,#f6f7f9)">${staffHtml(r.k)}</td></tr>` : ''}`).join('')}</tbody></table></div>` : '<div class="sub">No stores.</div>';
    }
    function staffHtml(code) {
      const list = S.io.staff.filter((x) => x[0] === code);
      return list.length ? `<b>IN, no OUT (${list.length})</b><table style="margin-top:4px;width:auto"><tbody>${list.map(([, c, nm, cd, tm, sh]) => `<tr><td class="l" style="padding:3px 14px 3px 0">${esc(cn(c))}</td><td class="l" style="padding:3px 14px 3px 0"><b>${esc(nm)}</b> <span class="sub">${esc(cd || '')}</span></td><td class="l" style="padding:3px 0">IN ${esc(tm || '')}${sh === 'E' ? ' · evening' : ''}</td></tr>`).join('')}</tbody></table>` : '<span class="sub">Everyone who punched IN also punched OUT.</span>';
    }
    function excel() {
      if (!S.io) return;
      const all = storeLines().sort((a, b) => a.zfmN.localeCompare(b.zfmN) || a.amN.localeCompare(b.amN) || a.code.localeCompare(b.code));
      const cols = (x) => ({ Required: x.req, 'Punched IN': x.inn, 'IN no OUT': x.no, 'Not come': x.nc, 'Selfie missed': x.sf, 'Pending approvals': x.pd });
      const grp = (key, head) => { const m = new Map(); all.forEach((x) => { const k = key(x); let o = m.get(k); if (!o) m.set(k, (o = { ...head(x), Stores: 0, req: 0, inn: 0, no: 0, nc: 0, sf: 0, pd: 0 })); o.Stores++; ['req', 'inn', 'no', 'nc', 'sf', 'pd'].forEach((f) => { o[f] += x[f]; }); });
        return [...m.values()].map((o) => { const { req, inn, no, nc, sf, pd, ...h } = o; return { ...h, ...cols({ req, inn, no, nc, sf, pd }) }; }); };
      const st = new Map(all.map((x) => [x.code, x]));
      const staff = S.io.staff.map(([sc, c, nm, cd, tm, sh]) => { const x = st.get(sc) || {}; return { ZFM: x.zfmN || '', AM: x.amN || '', Store: sc, 'Store name': x.name || '', Dept: cn(c), Name: nm, Code: cd || '', 'IN time': tm || '', Shift: sh === 'E' ? 'Evening' : 'Morning' }; })
        .sort((a, b) => a.ZFM.localeCompare(b.ZFM) || a.AM.localeCompare(b.AM) || a.Store.localeCompare(b.Store) || a.Name.localeCompare(b.Name));
      downloadXlsxBook([['Summary by AM', grp((x) => x.zfm + '|' + x.am, (x) => ({ ZFM: x.zfmN, AM: x.amN }))],
        ['Store-wise', all.map((x) => ({ ZFM: x.zfmN, AM: x.amN, Store: x.code, 'Store name': x.name, ...cols(x) }))], ['Staff IN no OUT', staff]], `3PA_Not_followed_${S.date}.xlsx`);
    }
    V.el.addEventListener('change', (e) => { if (e.target.dataset.n === 'date' && e.target.value) { S.date = e.target.value; S.path = []; S.open = ''; load(); } });
    V.el.addEventListener('input', (e) => { if (e.target.dataset.n === 'q' && S.io) { S.open = ''; paint(); } });
    V.el.addEventListener('click', (e) => {
      if (e.target.closest('[data-n="xls"]')) { excel(); return; }
      const b = e.target.closest('[data-n-bc]'); if (b) { S.path = S.path.slice(0, Number(b.dataset.nBc) + 1); S.open = ''; paint(); return; }
      const r = e.target.closest('[data-n-row]'); if (!r || !S.io) return;
      const lv = S.path.length ? S.path[S.path.length - 1].next : start();
      if (lv === 'store') { S.open = S.open === r.dataset.nRow ? '' : r.dataset.nRow; paint(); return; }
      S.path.push({ key: lv, val: r.dataset.nRow, name: r.dataset.nName, next: lv === 'zfm' ? 'am' : 'store' }); paint();
    });
    load();
    return { reload: load };
  }

  Object.assign(window, { LiveDash, RatingView, ratingPendingCount, ApprovalsView, RlpoManualView, StoreTeamView, ChurnView, NotFollowedView, PinReset, dashPendingCount, Shell, kpi, CR_KIND, crChange });
}());

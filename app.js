(() => {
'use strict';
const C = window.LEAVE_CONFIG || {};
const $ = id => document.getElementById(id);
const TYPES = ['Annual', 'Sick', 'Emergency', 'Unpaid'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addD = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = s => { const d = parse(s); return d.getDate() + ' ' + MON[d.getMonth()]; };
const fmtY = s => fmt(s) + ' ' + parse(s).getFullYear();
const range = r => r.start_date === r.end_date ? fmtY(r.start_date) + (r.half_day ? ' (half)' : '') : fmt(r.start_date) + ' – ' + fmtY(r.end_date);
const num = v => Number(v) || 0;
const dn = n => n + ' day' + (n === 1 ? '' : 's');
let TODAY = ymd(new Date());

const SCREENS = ['boot', 'setup', 'login', 'pw', 'app'];
const show = id => SCREENS.forEach(s => { $(s).hidden = s !== id; });

if (!C.SUPABASE_URL || C.SUPABASE_URL.includes('YOUR-PROJECT') || !C.SUPABASE_ANON_KEY || C.SUPABASE_ANON_KEY.startsWith('YOUR-')) { show('setup'); return; }
if (!window.supabase) { $('bootMsg').textContent = 'The app could not load. Check your connection and reload.'; return; }

const sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY);
const DOMAIN = C.STAFF_EMAIL_DOMAIN || 'staff.local';
if (C.COMPANY_NAME) { document.title = C.COMPANY_NAME + ' leave'; $('foot').textContent = C.COMPANY_NAME + ' leave application'; }

let me = null;
let D = { profiles: [], reqs: [], settings: { rest_days: [5, 6, 0], quota: {} }, hols: [], teams: [] };
let forcedPw = false;

const toast = m => { const t = $('toast'); t.textContent = m; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2800); };
const banner = m => { $('banner').textContent = m || ''; $('banner').hidden = !m; };
const errText = e => (e && (e.message || e.error_description)) || 'Something went wrong. Try again.';
async function busy(btn, fn) { btn.disabled = true; try { return await fn(); } finally { btn.disabled = false; } }

let pend = null;
function ask(title, text, note, cb) { $('dlgT').textContent = title; $('dlgP').textContent = text; $('dlgNoteW').hidden = !note; $('dlgNote').value = ''; pend = cb; $('dlg').showModal(); }
$('dlg').addEventListener('close', () => { const cb = pend; pend = null; if ($('dlg').returnValue === 'ok' && cb) cb($('dlgNote').value.trim()); });

/* ---------------- data ---------------- */
async function load() {
  const res = await Promise.all([
    sb.from('profiles').select('*').order('full_name'),
    sb.from('leave_requests').select('*').order('start_date', { ascending: false }),
    sb.from('settings').select('*').eq('id', 1).single(),
    sb.from('holidays').select('*').order('day'),
    sb.from('teams').select('*').order('sort'),
  ]);
  const bad = res.find(x => x.error);
  if (bad) throw bad.error;
  const [p, r, s, h, t] = res.map(x => x.data);
  D = { profiles: p, reqs: r, settings: s, hols: h, teams: t.map(x => x.name) };
  me = D.profiles.find(x => x.id === me.id) || me;
}
async function refresh() {
  TODAY = ymd(new Date());
  try { await load(); banner(''); }
  catch (e) { banner('Could not reach the database: ' + errText(e)); }
  if (me && !me.active) { await sb.auth.signOut(); return; }
  render();
}
const person = id => D.profiles.find(p => p.id === id) || { name: 'Former staff', full_name: 'Former staff', team: '—', role: 'Employee', id };
const isEmp = () => me && me.role === 'Employer' && me.active;
const rest = () => D.settings.rest_days || [];
const isRest = s => rest().includes(parse(s).getDay());
const isHol = s => D.hols.some(h => h.day === s);
const workDays = (a, b, half) => { if (!a || !b || b < a) return 0; let n = 0; for (let s = a; s <= b; s = addD(s, 1)) if (!isRest(s) && !isHol(s)) n++; return half && a === b && n ? 0.5 : n; };
const quota = t => t === 'Unpaid' ? null : num((D.settings.quota || {})[t]);
function used(who, type, yr) { let u = 0, p = 0; for (const r of D.reqs) if (r.staff === who && r.type === type && r.start_date.slice(0, 4) === yr) { if (r.status === 'Approved') u += num(r.days); if (r.status === 'Pending') p += num(r.days); } return { u, p }; }
function avail(who, type, yr) { const q = quota(type); if (q == null) return Infinity; const { u, p } = used(who, type, yr); return q - u - p; }
function setOpts(sel, html) { const v = sel.value; sel.innerHTML = html; if ([...sel.options].some(o => o.value === v)) sel.value = v; }

async function staffAdmin(body) {
  const { data, error } = await sb.functions.invoke('staff-admin', { body });
  if (error) {
    let m = error.message;
    try { const j = await error.context.json(); if (j && j.error) m = j.error; } catch (e) { /* not JSON */ }
    if (/Failed to send|Relay/i.test(m)) m = 'Staff tools are not set up yet: deploy the staff-admin function (see SETUP.md).';
    throw new Error(m);
  }
  if (data && data.error) throw new Error(data.error);
  return data;
}

/* ---------------- sign in ---------------- */
async function enter() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { show('login'); return; }
  const { data: prof, error } = await sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
  if (error) { show('boot'); $('bootMsg').textContent = 'Could not reach the database: ' + errText(error); return; }
  if (!prof || !prof.active) {
    await sb.auth.signOut();
    show('login');
    $('lerr').textContent = prof ? 'This account is switched off. Ask management.' : 'This login has no staff profile yet. Ask management.';
    return;
  }
  me = prof;
  if (me.must_change_password) { pwScreen(true); return; }
  await openApp();
}
async function openApp() {
  await refresh();
  show('app');
  let s = addD(TODAY, 1); for (let i = 0; i < 14 && (isRest(s) || isHol(s)); i++) s = addD(s, 1);
  $('start').value = s; $('end').value = s; $('end').min = s;
  form();
}
$('lf').addEventListener('submit', e => {
  e.preventDefault();
  const id = $('lu').value.trim(), pw = $('lp').value;
  if (!id || !pw) { $('lerr').textContent = 'Enter your staff ID and password.'; return; }
  const email = id.includes('@') ? id : id.toLowerCase() + '@' + DOMAIN;
  busy($('lbtn'), async () => {
    $('lerr').textContent = '';
    const { error } = await sb.auth.signInWithPassword({ email, password: pw });
    if (error) {
      $('lerr').textContent = /invalid login/i.test(error.message) ? 'Staff ID or password is not right.' : /banned/i.test(error.message) ? 'This account is switched off. Ask management.' : errText(error);
      return;
    }
    $('lp').value = '';
    await enter();
  });
});
$('logout').addEventListener('click', () => sb.auth.signOut());
sb.auth.onAuthStateChange(ev => {
  if (ev === 'SIGNED_OUT') {
    // Clear everything the last person could see, in case the device is shared.
    me = null;
    D = { profiles: [], reqs: [], settings: { rest_days: [], quota: {} }, hols: [], teams: [] };
    ['who', 'nav', 'mine', 'bars', 'teams', 'queue', 'away', 'all', 'staffT', 'hols', 'rest', 'quota', 'cover', 'cal', 'printArea'].forEach(id => { $(id).innerHTML = ''; });
    $('f').reset(); $('err').textContent = ''; banner('');
    if ($('dlg').open) $('dlg').close(); if ($('sd').open) $('sd').close();
    history.replaceState(null, '', location.pathname + location.search);
    show('login');
  }
});

function pwScreen(forced) {
  forcedPw = forced;
  $('pwT').textContent = forced ? 'Choose your password' : 'Change password';
  $('pwH').textContent = forced ? 'You signed in with a temporary password. Pick your own to continue.' : 'Pick a new password for your account.';
  $('pwcancel').textContent = forced ? 'Sign out' : 'Cancel';
  $('pw1').value = ''; $('pw2').value = ''; $('pwerr').textContent = '';
  show('pw'); $('pw1').focus();
}
$('chpw').addEventListener('click', () => pwScreen(false));
$('pwcancel').addEventListener('click', () => { if (forcedPw) sb.auth.signOut(); else show('app'); });
$('pwf').addEventListener('submit', e => {
  e.preventDefault();
  const a = $('pw1').value, b = $('pw2').value;
  if (a.length < 8) { $('pwerr').textContent = 'Use at least 8 characters.'; return; }
  if (a !== b) { $('pwerr').textContent = 'The two passwords are different.'; return; }
  busy($('pwbtn'), async () => {
    const { error } = await sb.auth.updateUser({ password: a });
    if (error) { $('pwerr').textContent = errText(error); return; }
    await sb.rpc('password_changed');
    me.must_change_password = false;
    if (forcedPw) await openApp(); else show('app');
    toast('Password saved');
  });
});

/* ---------------- employee ---------------- */
function form() {
  const t = $('type').value, a = $('start').value, b = $('end').value;
  const single = a && b && a === b; $('half').disabled = !single; if (!single) $('half').checked = false;
  const n = workDays(a, b, $('half').checked), yr = (a || TODAY).slice(0, 4);
  $('days').textContent = n; $('daysLbl').textContent = n === 1 ? 'working day' : 'working days';
  $('rng').textContent = a && b && b >= a ? range({ start_date: a, end_date: b, half_day: $('half').checked }) : 'Pick your dates';
  const av = me ? avail(me.id, t, yr) : 0;
  $('after').textContent = av === Infinity ? 'Unpaid leave has no balance limit.' : `${t} left after this: ${dn(av - n)} of ${quota(t)} (${yr})`;
  cal(a || TODAY, a, b);
  return { t, a, b, n, av };
}
function cal(base, a, b) {
  const d0 = parse(base), y = d0.getFullYear(), m = d0.getMonth();
  const off = (new Date(y, m, 1).getDay() + 6) % 7, len = new Date(y, m + 1, 0).getDate();
  let h = `<div class="mh">${MON[m]} ${y}</div>` + ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(x => `<div class="dh">${x}</div>`).join('') + '<span></span>'.repeat(off);
  for (let i = 1; i <= len; i++) {
    const s = y + '-' + pad(m + 1) + '-' + pad(i), c = [];
    if (isRest(s)) c.push('we'); if (isHol(s)) c.push('hol');
    if (a && b && s >= a && s <= b && !isRest(s) && !isHol(s)) c.push('on'); if (s === TODAY) c.push('today');
    h += `<span class="${c.join(' ')}" title="${esc((D.hols.find(x => x.day === s) || {}).name || '')}">${i}</span>`;
  }
  $('cal').innerHTML = h;
}
function bars() {
  const yr = TODAY.slice(0, 4); $('yr').textContent = yr;
  $('bars').innerHTML = TYPES.map(t => {
    const q = quota(t), { u, p } = used(me.id, t, yr);
    if (q == null) return `<div class="bar"><span>${t}</span><span class="hint" style="margin:0">No limit · ${dn(u)} taken</span><b></b></div>`;
    const w = v => q ? Math.min(v / q, 1) * 100 : 0;
    return `<div class="bar"><span>${t}</span><div class="track" role="img" aria-label="${u} taken, ${p} pending of ${q}"><i class="u" style="width:${w(u)}%"></i><i class="p" style="width:${w(p)}%"></i></div><b>${q - u - p} / ${q}</b></div>`;
  }).join('');
  $('restNote').textContent = 'Not counted as leave: ' + rest().slice().sort((x, y) => ((x + 6) % 7) - ((y + 6) % 7)).map(d => DOW[d]).join(', ') + (rest().length ? ' and ' : '') + 'public holidays.';
}
function mine() {
  const f = $('fs').value, rows = D.reqs.filter(r => r.staff === me.id && (f === 'All' || r.status === f));
  $('mine').innerHTML = rows.length ? rows.map(r => {
    const by = r.decided_by && r.decided_by !== me.id ? person(r.decided_by).full_name : '';
    const note = by || r.decision_note ? `<div class="note">${by ? esc(by) + ': ' : ''}${esc(r.decision_note || r.status.toLowerCase())}</div>` : '';
    const can = r.status === 'Pending' || (r.status === 'Approved' && r.start_date > TODAY);
    return `<tr><td data-l="Type">${esc(r.type)}</td><td data-l="Dates" class="nw">${esc(range(r))}</td><td data-l="Days" class="n">${num(r.days)}</td><td data-l="Status"><span class="st ${esc(r.status)}">${esc(r.status)}</span></td><td data-l="Reason">${esc(r.reason)}${note}</td><td data-l=""><span class="btns" style="justify-content:flex-end"><button class="btn ghost small" data-print="${esc(r.id)}">Print</button>${can ? `<button class="btn ghost small" data-cancel="${esc(r.id)}">Cancel</button>` : ''}</span></td></tr>`;
  }).join('') : `<tr><td colspan="6"><div class="empty">No ${f === 'All' ? '' : f.toLowerCase() + ' '}requests yet.</div></td></tr>`;
}

/* ---------------- employer ---------------- */
const teamOpts = all => (all ? '<option value="">All teams</option>' : '') + D.teams.map(t => `<option>${esc(t)}</option>`).join('');
const inTeam = (r, t) => !t || person(r.staff).team === t;
function approvals() {
  const t = $('ft').value, end30 = addD(TODAY, 30);
  $('teams').innerHTML = D.teams.map(tm => {
    const ids = D.profiles.filter(p => p.team === tm && p.active).map(p => p.id), rs = D.reqs.filter(r => ids.includes(r.staff));
    const out = rs.filter(r => r.status === 'Approved' && r.start_date <= TODAY && r.end_date >= TODAY).length, pn = rs.filter(r => r.status === 'Pending').length;
    return `<div class="tcard${pn ? ' hi' : ''}"><h3>${esc(tm)}</h3><dl><div><dt>Staff</dt><dd>${ids.length}</dd></div><div><dt>Out today</dt><dd>${out}</dd></div><div><dt>Waiting</dt><dd>${pn}</dd></div></dl></div>`;
  }).join('');
  const q = D.reqs.filter(r => r.status === 'Pending' && inTeam(r, t)).sort((x, y) => x.start_date.localeCompare(y.start_date));
  $('queue').innerHTML = q.length ? q.map(r => {
    const p = person(r.staff), qt = quota(r.type), { u, p: pp } = used(r.staff, r.type, r.start_date.slice(0, 4)), own = r.staff === me.id;
    const clash = D.reqs.filter(o => o.id !== r.id && o.status === 'Approved' && o.start_date <= r.end_date && o.end_date >= r.start_date && person(o.staff).team === p.team).map(o => person(o.staff).full_name);
    return `<div class="card"><div class="secthead" style="margin:0"><h3>${esc(p.full_name)}</h3><span class="team">${esc(p.team)}</span></div><div class="days">${dn(num(r.days))}</div><div><b>${esc(r.type)}</b> · <span class="nw">${esc(range(r))}</span></div><div>${esc(r.reason)}</div><div class="meta">${qt == null ? 'Unpaid, no limit' : `Balance ${qt - u - pp + num(r.days)} of ${qt} before this`}${r.cover ? ' · Cover: ' + esc(person(r.cover).full_name) : ''}</div>${clash.length ? `<div class="meta" style="color:var(--red)">Same team away: ${esc([...new Set(clash)].join(', '))}</div>` : ''}${own ? '<div class="meta">This is your own request. Another employer account must decide it.</div>' : `<div class="btns"><button class="btn small" data-act="1" data-id="${esc(r.id)}">Approve</button><button class="btn ghost small" data-act="0" data-id="${esc(r.id)}">Reject</button></div>`}</div>`;
  }).join('') : `<div class="empty">All caught up. No requests waiting${t ? ' from ' + esc(t) : ''}.</div>`;
  const aw = D.reqs.filter(r => r.status === 'Approved' && r.end_date >= TODAY && r.start_date <= end30 && inTeam(r, t)).sort((x, y) => x.start_date.localeCompare(y.start_date));
  $('away').innerHTML = aw.length ? aw.map(r => `<div><b>${esc(person(r.staff).full_name)}</b><span><span class="team">${esc(person(r.staff).team)}</span> ${esc(r.type)}</span><span class="nw">${esc(range(r))}</span></div>`).join('') : '<div class="empty">Nobody is away.</div>';
  const years = [...new Set([TODAY.slice(0, 4), ...D.reqs.map(r => r.start_date.slice(0, 4))])].sort().reverse();
  if (!$('fy').value) $('fy').dataset.init = TODAY.slice(0, 4);
  setOpts($('fy'), years.map(y => `<option>${y}</option>`).join(''));
  if ($('fy').dataset.init) { $('fy').value = $('fy').dataset.init; delete $('fy').dataset.init; }
  const yr = $('fy').value;
  const all = D.reqs.filter(r => inTeam(r, t) && r.start_date.slice(0, 4) === yr);
  $('all').innerHTML = all.length ? all.map(r => `<tr><td data-l="Employee">${esc(person(r.staff).full_name)}</td><td data-l="Team"><span class="team">${esc(person(r.staff).team)}</span></td><td data-l="Type">${esc(r.type)}</td><td data-l="Dates" class="nw">${esc(range(r))}</td><td data-l="Days" class="n">${num(r.days)}</td><td data-l="Status"><span class="st ${esc(r.status)}">${esc(r.status)}</span></td><td data-l="Decision">${r.decided_by ? esc(person(r.decided_by).full_name) + (r.decision_note ? ': ' + esc(r.decision_note) : '') : ''}</td><td data-l=""><button class="btn ghost small" data-print="${esc(r.id)}">Print</button></td></tr>`).join('') : '<tr><td colspan="8"><div class="empty">No requests in this year.</div></td></tr>';
}
function staff() {
  const t = $('fst').value, yr = TODAY.slice(0, 4);
  const rows = D.profiles.filter(p => !t || p.team === t).sort((a, b) => (b.active - a.active) || D.teams.indexOf(a.team) - D.teams.indexOf(b.team) || a.full_name.localeCompare(b.full_name));
  $('staffT').innerHTML = rows.length ? rows.map(p => `<tr class="${p.active ? '' : 'off'}"><td data-l="Name"><b>${esc(p.full_name)}</b>${p.id === me.id ? ' (you)' : ''}${p.active ? '' : ' · switched off'}</td><td data-l="Staff ID">${esc(p.staff_id)}</td><td data-l="Team"><span class="team">${esc(p.team)}</span></td><td data-l="Access">${esc(p.role)}</td><td data-l="Annual left" class="n">${avail(p.id, 'Annual', yr)}</td><td data-l="Sick left" class="n">${avail(p.id, 'Sick', yr)}</td><td data-l=""><button class="btn ghost small" data-edit="${esc(p.id)}">Edit</button></td></tr>`).join('') : '<tr><td colspan="7"><div class="empty">No staff yet. Use Add staff.</div></td></tr>';
}
function settings() {
  $('rest').innerHTML = [1, 2, 3, 4, 5, 6, 0].map(d => `<label><input type="checkbox" data-rest="${d}" ${rest().includes(d) ? 'checked' : ''}>${DOW[d]}</label>`).join('');
  $('quota').innerHTML = TYPES.filter(t => t !== 'Unpaid').map(t => `<div><label for="q-${t}">${t}</label><input type="number" min="0" max="60" step="0.5" id="q-${t}" data-quota="${t}" value="${quota(t)}"></div>`).join('');
  $('hols').innerHTML = D.hols.length ? D.hols.map(h => `<div><b class="nw">${esc(fmtY(h.day))}</b><span>${esc(h.name)} <span class="hint">${DOW[parse(h.day).getDay()]}</span></span><button class="btn ghost small" data-delhol="${esc(h.day)}">Remove</button></div>`).join('') : '<div class="empty">No holidays added yet.</div>';
}

/* ---------------- routing ---------------- */
const VIEWS = [['my-leave', 'My leave', 0], ['approvals', 'Approvals', 1], ['reports', 'Monthly report', 1], ['staff', 'Staff', 1], ['settings', 'Settings', 1]];
function current() { const h = location.hash.slice(1); const v = VIEWS.find(x => x[0] === h && (!x[2] || isEmp())); return v ? v[0] : (isEmp() ? 'approvals' : 'my-leave'); }
function render() {
  if (!me) return;
  $('who').textContent = `${me.full_name} · ${me.staff_id} · ${me.team} · ${me.role}`;
  const others = D.profiles.filter(p => p.id !== me.id && p.active).sort((a, b) => (b.team === me.team) - (a.team === me.team) || a.full_name.localeCompare(b.full_name));
  setOpts($('cover'), '<option value="">No one needed</option>' + others.map(p => `<option value="${esc(p.id)}">${esc(p.full_name)} · ${esc(p.team)}</option>`).join(''));
  form(); bars(); mine();
  if (isEmp()) { setOpts($('ft'), teamOpts(1)); setOpts($('fst'), teamOpts(1)); setOpts($('steam'), teamOpts(0)); approvals(); staff(); settings(); reports(); }
  const waiting = isEmp() ? D.reqs.filter(r => r.status === 'Pending' && r.staff !== me.id).length : 0;
  const cur = current();
  $('nav').innerHTML = VIEWS.filter(v => !v[2] || isEmp()).map(v => `<a href="#${v[0]}" ${v[0] === cur ? 'aria-current="page"' : ''}>${v[1]}${v[0] === 'approvals' && waiting ? `<span class="badge">${waiting}</span>` : ''}</a>`).join('');
  VIEWS.forEach(v => { $('v-' + v[0]).hidden = v[0] !== cur; });
}
addEventListener('hashchange', render);
$('refresh').addEventListener('click', () => busy($('refresh'), async () => { await refresh(); toast('Up to date'); }));
document.addEventListener('visibilitychange', () => { if (!document.hidden && me && !$('app').hidden) refresh(); });
setInterval(() => { if (!document.hidden && me && !$('app').hidden && !$('dlg').open && !$('sd').open) refresh(); }, 60000);

/* ---------------- actions ---------------- */
['type', 'start', 'end', 'half'].forEach(id => $(id).addEventListener('input', () => {
  $('err').textContent = '';
  if (id === 'start' && $('start').value) { if (!$('end').value || $('end').value < $('start').value) $('end').value = $('start').value; $('end').min = $('start').value; }
  form();
}));
$('clear').addEventListener('click', () => setTimeout(() => { $('err').textContent = ''; form(); }));
$('f').addEventListener('submit', e => {
  e.preventDefault();
  const { t, a, b, n, av } = form(), reason = $('reason').value.trim();
  let m = '';
  if (!a || !b) m = 'Choose a first and last day.';
  else if (b < a) m = 'The last day is before the first day.';
  else if (a.slice(0, 4) !== b.slice(0, 4)) m = 'Split leave that crosses into a new year into two requests.';
  else if (n === 0) m = 'Those dates are all rest days or holidays, so no leave is needed.';
  else if (t !== 'Sick' && a < TODAY) m = 'Only sick leave can be backdated.';
  else if (n > av) m = `Not enough ${t.toLowerCase()} leave: you'd need ${dn(n)}, ${dn(Math.max(av, 0))} left.`;
  else if (!reason) m = 'Add a short reason.';
  if (m) { $('err').textContent = m; return; }
  const half = $('half').checked, cover = $('cover').value || null;
  ask('Submit this request?', `${t} leave, ${range({ start_date: a, end_date: b, half_day: half })}: ${dn(n)}.`, false, () => busy($('submit'), async () => {
    const { error } = await sb.rpc('submit_request', { p_type: t, p_start: a, p_end: b, p_half: half, p_reason: reason, p_cover: cover });
    if (error) { $('err').textContent = errText(error); return; }
    $('reason').value = ''; $('half').checked = false;
    await refresh(); toast('Request sent to management');
  }));
});
$('fs').addEventListener('change', mine);
$('ft').addEventListener('change', approvals);
$('fy').addEventListener('change', approvals);
$('fst').addEventListener('change', staff);

document.addEventListener('click', e => {
  const c = e.target.closest('[data-cancel]');
  if (c) {
    const r = D.reqs.find(x => x.id === c.dataset.cancel); if (!r) return;
    ask('Cancel this request?', `${r.type} leave, ${range(r)}. The days go back to your balance.`, false, async () => {
      const { error } = await sb.rpc('cancel_request', { p_id: r.id });
      if (error) { toast(errText(error)); return; }
      await refresh(); toast('Request cancelled');
    });
    return;
  }
  const d = e.target.closest('[data-act]');
  if (d) {
    const r = D.reqs.find(x => x.id === d.dataset.id); if (!r) return;
    const ok = d.dataset.act === '1', p = person(r.staff);
    ask(ok ? 'Approve leave?' : 'Reject leave?', `${p.full_name} (${p.team}): ${r.type}, ${range(r)}, ${dn(num(r.days))}.`, true, async note => {
      const { error } = await sb.rpc('decide_request', { p_id: r.id, p_approve: ok, p_note: note });
      if (error) { toast(errText(error)); await refresh(); return; }
      await refresh(); toast(ok ? 'Approved for ' + p.full_name : 'Rejected');
    });
    return;
  }
  const h = e.target.closest('[data-delhol]');
  if (h) {
    busy(h, async () => {
      const { error } = await sb.from('holidays').delete().eq('day', h.dataset.delhol);
      if (error) { toast(errText(error)); return; }
      await refresh(); toast('Holiday removed');
    });
    return;
  }
  const pr = e.target.closest('[data-print]');
  if (pr) { const r = D.reqs.find(x => x.id === pr.dataset.print); if (r) printSlip(r); return; }
  const ed = e.target.closest('[data-edit]');
  if (ed) openStaff(D.profiles.find(p => p.id === ed.dataset.edit));
});

$('rest').addEventListener('change', async e => {
  const d = +e.target.dataset.rest, next = e.target.checked ? [...rest(), d] : rest().filter(x => x !== d);
  if (next.length > 6) { e.target.checked = false; toast('At least one day must be a working day'); return; }
  const { error } = await sb.from('settings').update({ rest_days: next }).eq('id', 1);
  if (error) toast(errText(error)); else toast('Rest days updated');
  await refresh();
});
$('quota').addEventListener('change', async e => {
  const v = Number(e.target.value), t = e.target.dataset.quota;
  if (!(v >= 0 && v <= 365)) { e.target.value = quota(t); return; }
  const { error } = await sb.from('settings').update({ quota: { ...D.settings.quota, [t]: v } }).eq('id', 1);
  if (error) toast(errText(error)); else toast('Allowance updated');
  await refresh();
});
$('hf').addEventListener('submit', e => {
  e.preventDefault();
  const day = $('hd').value, name = $('hn').value.trim();
  if (!day || !name) { toast('Add a date and a name'); return; }
  busy(e.submitter || $('hf').querySelector('button'), async () => {
    const { error } = await sb.from('holidays').upsert({ day, name });
    if (error) { toast(errText(error)); return; }
    $('hf').reset(); await refresh(); toast('Holiday added');
  });
});

/* ---------------- printing ---------------- */
const restText = () => rest().slice().sort((x, y) => ((x + 6) % 7) - ((y + 6) % 7)).map(d => DOW[d]).join(', ') || 'none';
const when = ts => { if (!ts) return '—'; const d = new Date(ts); return d.getDate() + ' ' + MON[d.getMonth()] + ' ' + d.getFullYear() + ', ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const dayName = s => DOW[parse(s).getDay()];
// Values passed to kv() must already be escaped.
const kv = rows => `<table class="kv"><tbody>${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`).join('')}</tbody></table>`;
function docHead(title, ref) {
  return `<div class="doc-head"><div>${C.COMPANY_NAME ? `<div class="doc-co">${esc(C.COMPANY_NAME)}</div>` : ''}<h1>${esc(title)}</h1></div><div class="doc-ref">${ref ? esc(ref) + '<br>' : ''}Printed ${esc(fmtY(TODAY))}<br>by ${esc(me.full_name)}</div></div>`;
}
const docFoot = () => `<div class="doc-foot">Working days exclude rest days (${esc(restText())}) and public holidays. Printed from the leave application system.</div>`;
function printDoc(html) {
  $('printArea').innerHTML = `<div class="doc">${html}</div>`;
  document.body.classList.add('print-doc');
  setTimeout(() => window.print(), 50);
}
addEventListener('afterprint', () => { document.body.classList.remove('print-doc'); $('printArea').innerHTML = ''; });

function printSlip(r) {
  const p = r.staff === me.id ? me : person(r.staff), yr = r.start_date.slice(0, 4), q = quota(r.type), { u, p: pp } = used(r.staff, r.type, yr);
  const decider = r.decided_by ? person(r.decided_by).full_name : '';
  const bal = q == null
    ? kv([['Leave type', 'Unpaid, no yearly limit'], ['Unpaid days approved in ' + yr, esc(dn(u))]])
    : kv([['Yearly entitlement', esc(dn(q))], ['Approved this year', esc(dn(u))], ['Pending this year', esc(dn(pp))], ['Balance left', '<b>' + esc(dn(q - u - pp)) + '</b>']]);
  const stamp = `<span class="stamp ${esc(r.status)}">${esc(r.status)}</span>`;
  const decision = r.status === 'Pending' ? kv([['Status', stamp]])
    : kv([['Status', stamp], [r.status === 'Cancelled' ? 'Cancelled by' : 'Decided by', esc(decider || p.full_name)], ['Date', esc(when(r.decided_at))], ['Note', esc(r.decision_note || '—')]]);
  printDoc(
    docHead('Leave application form', 'Ref LV-' + r.id.slice(0, 8).toUpperCase()) +
    '<h2>Employee</h2>' + kv([['Name', esc(p.full_name)], ['Staff ID', esc(p.staff_id)], ['Team', esc(p.team)]]) +
    '<h2>Leave requested</h2>' + kv([
      ['Leave type', esc(r.type)],
      ['First day', esc(fmtY(r.start_date) + ' (' + dayName(r.start_date) + ')')],
      ['Last day', esc(fmtY(r.end_date) + ' (' + dayName(r.end_date) + ')')],
      ['Working days', '<b>' + esc(num(r.days) + (r.half_day ? ' (half day)' : '')) + '</b>'],
      ['Reason', esc(r.reason)],
      ['Work covered by', esc(r.cover ? person(r.cover).full_name : 'Not needed')],
      ['Submitted', esc(when(r.created_at))],
    ]) +
    `<h2>${esc(r.type)} leave balance, ${esc(yr)}</h2>` + bal +
    '<h2>Decision</h2>' + decision +
    `<div class="sigs"><div class="sig"><b>Employee</b>${esc(p.full_name)}<br>Signature and date</div><div class="sig"><b>${r.status === 'Rejected' ? 'Decided by' : 'Approved by'}</b>${esc(r.status === 'Pending' || r.status === 'Cancelled' ? 'Name' : decider)}<br>Signature and date</div></div>` +
    docFoot()
  );
}
function printList() {
  const t = $('ft').value, yr = $('fy').value || TODAY.slice(0, 4);
  const rows = D.reqs.filter(r => inTeam(r, t) && r.start_date.slice(0, 4) === yr).sort((a, b) => a.start_date.localeCompare(b.start_date));
  const c = st => rows.filter(r => r.status === st);
  const apprDays = c('Approved').reduce((s, r) => s + num(r.days), 0);
  printDoc(
    docHead(`Leave requests, ${yr}`) +
    `<div class="rep-sum"><span>Team: <b>${esc(t || 'All teams')}</b></span><span>Requests: <b>${rows.length}</b></span><span>Approved: <b>${c('Approved').length}</b> (${esc(dn(apprDays))})</span><span>Pending: <b>${c('Pending').length}</b></span><span>Rejected: <b>${c('Rejected').length}</b></span><span>Cancelled: <b>${c('Cancelled').length}</b></span></div>` +
    `<table class="rep"><thead><tr><th>Employee</th><th>Staff ID</th><th>Team</th><th>Type</th><th>Dates</th><th class="n">Days</th><th>Status</th><th>Decided by</th></tr></thead><tbody>` +
    (rows.length ? rows.map(r => { const p = person(r.staff); return `<tr><td>${esc(p.full_name)}</td><td>${esc(p.staff_id || '')}</td><td>${esc(p.team)}</td><td>${esc(r.type)}</td><td class="nw">${esc(range(r))}</td><td class="n">${num(r.days)}</td><td>${esc(r.status)}</td><td>${r.decided_by ? esc(person(r.decided_by).full_name) : ''}</td></tr>`; }).join('') : '<tr><td colspan="8">No requests.</td></tr>') +
    '</tbody></table>' + docFoot()
  );
}
function printBalances() {
  const t = $('fst').value, yr = TODAY.slice(0, 4);
  const teams = t ? [t] : D.teams;
  const cell = (id, type) => { const q = quota(type), { u, p } = used(id, type, yr); return `<td class="n">${u}</td><td class="n">${p}</td><td class="n"><b>${q - u - p}</b></td>`; };
  const body = teams.map(tm => {
    const ps = D.profiles.filter(p => p.team === tm && p.active).sort((a, b) => a.full_name.localeCompare(b.full_name));
    if (!ps.length) return '';
    return `<tr class="grp"><td colspan="12">${esc(tm)} (${ps.length})</td></tr>` + ps.map(p => `<tr><td>${esc(p.full_name)}</td><td>${esc(p.staff_id)}</td>${cell(p.id, 'Annual')}${cell(p.id, 'Sick')}${cell(p.id, 'Emergency')}<td class="n">${used(p.id, 'Unpaid', yr).u}</td></tr>`).join('');
  }).join('');
  printDoc(
    docHead(`Staff leave balances, ${yr}`) +
    `<div class="rep-sum"><span>Team: <b>${esc(t || 'All teams')}</b></span><span>Entitlement: Annual <b>${quota('Annual')}</b>, Sick <b>${quota('Sick')}</b>, Emergency <b>${quota('Emergency')}</b> days</span><span>Active staff only</span></div>` +
    `<table class="rep"><thead><tr><th rowspan="2">Name</th><th rowspan="2">Staff ID</th><th class="n" colspan="3">Annual</th><th class="n" colspan="3">Sick</th><th class="n" colspan="3">Emergency</th><th class="n">Unpaid</th></tr><tr>${'<th class="n">Taken</th><th class="n">Pending</th><th class="n">Left</th>'.repeat(3)}<th class="n">Taken</th></tr></thead><tbody>${body || '<tr><td colspan="12">No staff.</td></tr>'}</tbody></table>` +
    docFoot()
  );
}
$('printAll').addEventListener('click', printList);
$('printBal').addEventListener('click', printBalances);

/* ---------------- monthly report ---------------- */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ymOf = s => s.slice(0, 7);
const prevYm = ym => { const [y, m] = ym.split('-').map(Number); return m === 1 ? (y - 1) + '-12' : y + '-' + pad(m - 1); };
function monthBounds(ym) { const [y, m] = ym.split('-').map(Number); return { a: ym + '-01', b: ymd(new Date(y, m, 0)), label: MONTHS[m - 1] + ' ' + y }; }
const lastDay = s => monthBounds(ymOf(s)).b;
// Near month end the current month is the one to print; early in a month, the one just finished.
const defaultYm = () => (lastDay(TODAY) <= addD(TODAY, 6) ? ymOf(TODAY) : prevYm(ymOf(TODAY)));
// Working days of a request that fall inside a+b (counted with today's rest days and holidays).
const daysIn = (r, a, b) => { const s = r.start_date > a ? r.start_date : a, e = r.end_date < b ? r.end_date : b; if (s > e) return 0; return r.half_day ? 0.5 : workDays(s, e, false); };
const localDay = ts => ts ? ymd(new Date(ts)) : '';
const pct = v => (Math.round(v * 1000) / 10).toFixed(1) + '%';
const z = v => v ? String(v) : '–';

function monthlyHtml(ym, team) {
  const { a, b, label } = monthBounds(ym), yr = ym.slice(0, 4);
  const inT = r => inTeam(r, team), over = r => r.start_date <= b && r.end_date >= a;
  const appr = D.reqs.filter(r => r.status === 'Approved' && over(r) && inT(r)).sort((x, y) => x.start_date.localeCompare(y.start_date));
  const staffIds = new Set(appr.map(r => r.staff));
  const people = D.profiles.filter(p => (!team || p.team === team) && (p.active || staffIds.has(p.id)));
  const wd = workDays(a, b, false);
  const sum = (rs, f) => rs.reduce((s, r) => s + (f ? f(r) : daysIn(r, a, b)), 0);
  const total = sum(appr), activeN = people.filter(p => p.active).length, cap = activeN * wd;
  const byType = TYPES.map(t => { const rs = appr.filter(r => r.type === t); return { t, days: sum(rs), n: rs.length, ppl: new Set(rs.map(r => r.staff)).size }; });
  const teams = team ? [team] : D.teams;
  const teamRows = teams.map(tm => {
    const ps = people.filter(p => p.team === tm), ids = new Set(ps.map(p => p.id)), rs = appr.filter(r => ids.has(r.staff));
    const per = TYPES.map(t => sum(rs.filter(r => r.type === t))), tot = per.reduce((s, v) => s + v, 0), c = ps.filter(p => p.active).length * wd;
    return `<tr><td>${esc(tm)}</td><td class="n">${ps.filter(p => p.active).length}</td>${per.map(v => `<td class="n">${z(v)}</td>`).join('')}<td class="n"><b>${z(tot)}</b></td><td class="n">${c ? pct(1 - tot / c) : '–'}</td></tr>`;
  }).join('');
  const ytd = (id, t) => D.reqs.filter(r => r.staff === id && r.type === t && r.status === 'Approved' && r.start_date.slice(0, 4) === yr && r.start_date <= b).reduce((s, r) => s + num(r.days), 0);
  const staffRows = teams.map(tm => {
    const ps = people.filter(p => p.team === tm).sort((x, y) => x.full_name.localeCompare(y.full_name));
    if (!ps.length) return '';
    return `<tr class="grp"><td colspan="10">${esc(tm)}</td></tr>` + ps.map(p => {
      const rs = appr.filter(r => r.staff === p.id), per = TYPES.map(t => sum(rs.filter(r => r.type === t))), tot = per.reduce((s, v) => s + v, 0), aq = quota('Annual'), ay = ytd(p.id, 'Annual');
      return `<tr><td>${esc(p.full_name)}${p.active ? '' : ' (left)'}</td><td>${esc(p.staff_id)}</td>${per.map(v => `<td class="n">${z(v)}</td>`).join('')}<td class="n"><b>${z(tot)}</b></td><td class="n">${ay}</td><td class="n">${aq - ay}</td></tr>`;
    }).join('');
  }).join('');
  const reg = appr.map(r => { const p = person(r.staff); return `<tr><td>${esc(p.full_name)}</td><td>${esc(p.team)}</td><td>${esc(r.type)}</td><td class="nw">${esc(range(r))}</td><td class="n">${daysIn(r, a, b)}</td><td>${r.decided_by ? esc(person(r.decided_by).full_name) : ''}</td></tr>`; }).join('');
  const sub = D.reqs.filter(r => inT(r) && ymOf(localDay(r.created_at) || r.start_date) === ym);
  const cnt = st => sub.filter(r => r.status === st).length;
  const waiting = D.reqs.filter(r => r.status === 'Pending' && over(r) && inT(r)).sort((x, y) => x.start_date.localeCompare(y.start_date));
  const hols = D.hols.filter(h => h.day >= a && h.day <= b);
  return docHead('Monthly leave report', label) +
    `<div class="rep-sum"><span>Team: <b>${esc(team || 'All teams')}</b></span><span>Period: <b>${esc(fmtY(a))} – ${esc(fmtY(b))}</b></span><span>Rest days: <b>${esc(restText())}</b></span></div>` +
    `<div class="figs"><div><b>${wd}</b><span>working days in ${esc(MONTHS[+ym.slice(5) - 1])}</span></div><div><b>${total}</b><span>leave days taken (approved)</span></div><div><b>${cap ? pct(1 - total / cap) : '–'}</b><span>attendance (${activeN} staff)</span></div></div>` +
    '<div class="two"><div><h2>By leave type</h2><table class="rep"><thead><tr><th>Type</th><th class="n">Days</th><th class="n">Requests</th><th class="n">People</th></tr></thead><tbody>' +
    byType.map(x => `<tr><td>${x.t}</td><td class="n">${z(x.days)}</td><td class="n">${z(x.n)}</td><td class="n">${z(x.ppl)}</td></tr>`).join('') +
    `</tbody></table></div><div><h2>Requests submitted in ${esc(MONTHS[+ym.slice(5) - 1])}</h2><table class="rep"><tbody><tr><td>Submitted</td><td class="n"><b>${sub.length}</b></td></tr><tr><td>Approved</td><td class="n">${cnt('Approved')}</td></tr><tr><td>Rejected</td><td class="n">${cnt('Rejected')}</td></tr><tr><td>Cancelled</td><td class="n">${cnt('Cancelled')}</td></tr><tr><td>Still pending</td><td class="n">${cnt('Pending')}</td></tr></tbody></table></div></div>` +
    `<h2>By team</h2><table class="rep"><thead><tr><th>Team</th><th class="n">Staff</th>${TYPES.map(t => `<th class="n">${t}</th>`).join('')}<th class="n">Total days</th><th class="n">Attendance</th></tr></thead><tbody>${teamRows}</tbody></table>` +
    `<h2>By staff</h2><table class="rep"><thead><tr><th>Name</th><th>Staff ID</th>${TYPES.map(t => `<th class="n">${t}</th>`).join('')}<th class="n">Total</th><th class="n">Annual YTD</th><th class="n">Annual left</th></tr></thead><tbody>${staffRows || '<tr><td colspan="10">No staff.</td></tr>'}</tbody></table>` +
    `<h2>Leave register</h2><table class="rep"><thead><tr><th>Employee</th><th>Team</th><th>Type</th><th>Dates</th><th class="n">Days this month</th><th>Approved by</th></tr></thead><tbody>${reg || '<tr><td colspan="6">No approved leave this month.</td></tr>'}</tbody></table>` +
    (waiting.length ? `<h2>Still waiting for a decision</h2><table class="rep"><thead><tr><th>Employee</th><th>Team</th><th>Type</th><th>Dates</th><th class="n">Days</th></tr></thead><tbody>${waiting.map(r => `<tr><td>${esc(person(r.staff).full_name)}</td><td>${esc(person(r.staff).team)}</td><td>${esc(r.type)}</td><td class="nw">${esc(range(r))}</td><td class="n">${num(r.days)}</td></tr>`).join('')}</tbody></table>` : '') +
    `<h2>Public holidays</h2><p style="margin:4px 0">${hols.length ? hols.map(h => `${esc(fmt(h.day))} (${dayName(h.day)}): ${esc(h.name)}`).join(' · ') : 'None this month.'}</p>` +
    `<div class="sigs"><div class="sig"><b>Prepared by</b>${esc(me.full_name)}<br>Signature and date</div><div class="sig"><b>Reviewed by</b>Name<br>Signature and date</div></div>` +
    `<div class="doc-foot">Days are working days inside ${esc(label)}, counted with the current rest days (${esc(restText())}) and public holidays. Attendance = 1 − leave days ÷ (active staff × working days). Annual YTD = approved annual leave starting on or before ${esc(fmtY(b))}. Printed from the leave application system.</div>`;
}
function reports() {
  setOpts($('rt'), teamOpts(1));
  if (!$('rm').value) $('rm').value = defaultYm();
  $('rm').max = ymOf(lastDay(TODAY));
  $('mdoc').innerHTML = monthlyHtml($('rm').value, $('rt').value);
  // Month-end reminder on the Approvals page.
  const endSoon = lastDay(TODAY) <= addD(TODAY, 4), early = TODAY.slice(8) <= '05';
  const ym = endSoon ? ymOf(TODAY) : early ? prevYm(ymOf(TODAY)) : '';
  $('monthNote').innerHTML = ym ? `<div class="mnote"><span>${endSoon ? 'Month end is coming:' : 'Last month is finished:'} the ${esc(monthBounds(ym).label)} leave report is ready to print.</span><a class="btn small" href="#reports" data-ym="${esc(ym)}">Open report</a></div>` : '';
}
$('rm').addEventListener('change', () => { if ($('rm').value) $('mdoc').innerHTML = monthlyHtml($('rm').value, $('rt').value); });
$('rt').addEventListener('change', () => { $('mdoc').innerHTML = monthlyHtml($('rm').value, $('rt').value); });
$('monthNote').addEventListener('click', e => { const l = e.target.closest('[data-ym]'); if (l) $('rm').value = l.dataset.ym; });
$('printMonth').addEventListener('click', () => printDoc(monthlyHtml($('rm').value, $('rt').value)));

/* ---------------- staff dialog ---------------- */
let editing = null;
function openStaff(p) {
  editing = p || null;
  $('sdT').textContent = p ? 'Edit ' + p.full_name : 'Add staff';
  $('sn').value = p ? p.full_name : '';
  $('sid').value = ''; $('sidW').hidden = !!p;
  $('steam').value = p ? p.team : (D.teams[1] || D.teams[0] || '');
  $('srole').value = p ? p.role : 'Employee';
  $('spw').value = '';
  $('spwL').innerHTML = p ? 'New temporary password' : 'Temporary password <span class="req">*</span>';
  $('sExtra').hidden = !p;
  $('sactive').hidden = !p || p.id === me.id;
  if (p) { $('sactive').textContent = p.active ? 'Switch off account' : 'Switch account back on'; $('sactive').className = p.active ? 'btn danger small' : 'btn ghost small'; }
  $('serr').textContent = '';
  $('sd').showModal();
}
$('addStaff').addEventListener('click', () => openStaff(null));
$('scancel').addEventListener('click', () => $('sd').close());
$('sf').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('sn').value.trim(), team = $('steam').value, role = $('srole').value;
  if (!name) { $('serr').textContent = 'Enter a name.'; return; }
  busy($('ssave'), async () => {
    $('serr').textContent = '';
    try {
      if (editing) {
        const { error } = await sb.rpc('update_staff', { p_id: editing.id, p_name: name, p_team: team, p_role: role });
        if (error) throw error;
      } else {
        const sid = $('sid').value.trim().toUpperCase(), pw = $('spw').value;
        if (!/^[A-Z0-9_-]{2,20}$/.test(sid)) throw new Error('Staff ID must be 2 to 20 letters or numbers.');
        if (pw.length < 8) throw new Error('Temporary password must be at least 8 characters.');
        await staffAdmin({ action: 'create', staff_id: sid, full_name: name, team, role, password: pw });
      }
    } catch (err) { $('serr').textContent = errText(err); return; }
    const was = editing; $('sd').close(); await refresh();
    toast(was ? 'Staff updated' : 'Staff added: ' + name + '. They sign in with their staff ID.');
  });
});
$('sreset').addEventListener('click', () => {
  const pw = $('spw').value;
  if (pw.length < 8) { $('serr').textContent = 'Type a new temporary password (at least 8 characters) first.'; $('spw').focus(); return; }
  busy($('sreset'), async () => {
    try { await staffAdmin({ action: 'reset_password', id: editing.id, password: pw }); }
    catch (err) { $('serr').textContent = errText(err); return; }
    $('spw').value = ''; $('serr').textContent = '';
    toast('Password reset. ' + editing.full_name + ' must choose a new one at next sign-in.');
  });
});
$('sactive').addEventListener('click', () => {
  const p = editing, on = !p.active;
  $('sd').close();
  ask(on ? 'Switch ' + p.full_name + ' back on?' : 'Switch off ' + p.full_name + '?', on ? 'They will be able to sign in again.' : 'They will no longer be able to sign in. Their leave records are kept.', false, async () => {
    try { await staffAdmin({ action: 'set_active', id: p.id, active: on }); }
    catch (err) { toast(errText(err)); return; }
    await refresh(); toast(on ? 'Account switched on' : 'Account switched off');
  });
});

enter().catch(e => { show('boot'); $('bootMsg').textContent = 'Something went wrong: ' + errText(e); });
})();

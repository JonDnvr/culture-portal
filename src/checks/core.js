// What the surveys share: who is signed in, the sign-in window, invitations and spreadsheets.
// Ported from the Horizon Line Group website's survey plugin; Supabase does the work WordPress did.
import { supabase, rpc, call } from './client.js';
import { dropExpired, holdResult, saveKept } from './kept.js';
import { headerHTML, MINE } from './nav.js';
import { isLeader, parseEmails, surveyFor } from './surveys.js';
import { ALL_CHECKS, CHECK_PAGES, checkIcon } from '../lib/checkPages.js';
import { DEBRIEF_URL, OPTIN_WORDING, getSource } from '../lib/campaign.js';
import stone from '../assets/horizon-stone.webp';
import logo from '../assets/hlg-logo.webp';

export const PORTAL = '/';
const SITE = { home: 'https://horizonlinegroup.com/' };
/** Where each check lives. */
export const CHECK_URL = Object.fromEntries(CHECK_PAGES.map((c) => [c.kind, c.run ?? c.href]));
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function el(html) { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstChild; }
export const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

/* ------------------------------------------------------------ who is signed in */

let user = null;           // { id, email, name, org: { id, name, role } | null }
const listeners = [];
async function insertKept({ kind, answers, comment, mix }) {
  const { error } = await supabase.from('check_results').insert({ kind, answers, comment: comment || '', ...(mix ? { mix } : {}) });
  if (error) throw error;
}
async function load(session) {
  const u = session?.user;
  if (!u) return null;
  // Website results waiting for this address are handed over before anything lists them.
  try { await supabase.rpc('claim_site_results'); } catch { /* the next visit tries again */ }
  // Before any screen hears of the sign-in, so a list shows it and nothing saves it twice.
  await saveKept(u.email, insertKept);
  let org = null; let name = u.user_metadata?.display_name || ''; let hasOrg = false; let portal = null; let avatar = null;
  try {
    const { data: rows } = await supabase.from('memberships').select('role, display_name, avatar_path, organizations(id, name, initials, accent, logo_url)').eq('user_id', u.id);
    // A platform admin can hold several; the header names a portal only when there is one.
    hasOrg = !!rows?.length;
    // The portal's bar: its logo or initials and color, and the person's picture.
    const mine = rows?.find((r) => r.organizations);
    if (mine) {
      const o = mine.organizations;
      portal = { name: o.name, initials: o.initials, accent: o.accent, logo: o.logo_url };
      if (mine.avatar_path) avatar = supabase.storage.from('avatars').getPublicUrl(mine.avatar_path).data?.publicUrl ?? null;
    }
    const data = rows?.length === 1 ? rows[0] : null;
    if (data?.organizations) { org = { ...data.organizations, role: data.role }; name = data.display_name || name; }
  } catch { /* an account with no organization works the same here */ }
  return { id: u.id, email: u.email, name, org, hasOrg, portal, avatar };
}
async function take(session) {
  const next = await load(session);
  const changed = next?.id !== user?.id || next?.org?.id !== user?.org?.id;
  user = next;
  if (changed) listeners.forEach((f) => f(user));
  return user;
}
export const auth = {
  current: () => user,
  onChange: (f) => { listeners.push(f); },
  async start() {
    dropExpired();
    const { data } = await supabase.auth.getSession();
    user = await load(data.session);
    // Work outside Supabase's own callback, which holds a lock while it runs.
    supabase.auth.onAuthStateChange((event, s) => { if (event !== 'INITIAL_SESSION' && s?.user?.id !== user?.id) setTimeout(() => take(s), 0); });
  },
  async login(email, password) {
    const { data, error } = await supabase.auth.signInWithPassword({ email: String(email).trim().toLowerCase(), password });
    if (error?.code === 'email_not_confirmed') throw new Error('Confirm your email first. Choose Create account to get a new link.');
    if (error) throw new Error('That email and password do not match an account.');
    return take(data.session);
  },
  async logout() { await supabase.auth.signOut({ scope: 'local' }); await take(null); },
  create: (o) => call('signup', { action: 'create-account', ...o })
};

/* ------------------------------------------------------------ spreadsheet export (.xlsx, no library)
   sheet.download('name.xlsx', [{ name, rows: [[header], [row]] }]). The first row of each sheet is bold. */
const sheet = (function(){
  var T=null;
  function crc(b){ if(!T){ T=[]; for(var n=0;n<256;n++){ var c=n; for(var k=0;k<8;k++) c=c&1?0xEDB88320^(c>>>1):c>>>1; T[n]=c>>>0; } }
    var c=0xFFFFFFFF; for(var i=0;i<b.length;i++) c=T[(c^b[i])&255]^(c>>>8); return (c^0xFFFFFFFF)>>>0; }
  function u8(s){ return new TextEncoder().encode(s); }
  function le(n,len){ var a=[]; for(var i=0;i<len;i++) a.push((n>>>(8*i))&255); return a; }
  function zip(files){
    var parts=[], cd=[], off=0;
    files.forEach(function(f){
      var name=u8(f.name), data=u8(f.data), c=crc(data);
      var lh=[].concat(le(0x04034b50,4),le(20,2),le(0,2),le(0,2),le(0,2),le(0x21,2),le(c,4),le(data.length,4),le(data.length,4),le(name.length,2),le(0,2));
      parts.push(new Uint8Array(lh),name,data);
      cd.push(new Uint8Array([].concat(le(0x02014b50,4),le(20,2),le(20,2),le(0,2),le(0,2),le(0,2),le(0x21,2),le(c,4),le(data.length,4),le(data.length,4),le(name.length,2),le(0,2),le(0,2),le(0,2),le(0,2),le(0,4),le(off,4))),name);
      off+=lh.length+name.length+data.length;
    });
    var cdLen=0; cd.forEach(function(x){ cdLen+=x.length; });
    var end=new Uint8Array([].concat(le(0x06054b50,4),le(0,2),le(0,2),le(files.length,2),le(files.length,2),le(cdLen,4),le(off,4),le(0,2)));
    return new Blob(parts.concat(cd,[end]),{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  }
  function xe(v){ return String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function col(i){ var s=''; i++; while(i>0){ var m=(i-1)%26; s=String.fromCharCode(65+m)+s; i=Math.floor((i-1)/26); } return s; }
  function sheetXml(rows){
    var x='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="40" width="16" customWidth="1"/></cols><sheetData>';
    rows.forEach(function(r,ri){
      x+='<row r="'+(ri+1)+'">';
      r.forEach(function(v,ci){
        if(v===null||v===undefined||v==='') return;
        var ref=col(ci)+(ri+1), st=ri===0?' s="1"':'';
        if(typeof v==='number'&&isFinite(v)) x+='<c r="'+ref+'"'+st+'><v>'+v+'</v></c>';
        else x+='<c r="'+ref+'"'+st+' t="inlineStr"><is><t xml:space="preserve">'+xe(v)+'</t></is></c>';
      });
      x+='</row>';
    });
    return x+'</sheetData></worksheet>';
  }
  function build(sheets){
    var ns='xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', rn='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    var files=[
      {name:'[Content_Types].xml',data:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'+sheets.map(function(s,i){ return '<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'; }).join('')+'</Types>'},
      {name:'_rels/.rels',data:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+rn+'/officeDocument" Target="xl/workbook.xml"/></Relationships>'},
      {name:'xl/workbook.xml',data:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook '+ns+' xmlns:r="'+rn+'"><sheets>'+sheets.map(function(s,i){ return '<sheet name="'+xe(String(s.name).replace(/[\\/?*\[\]:]/g,' ').slice(0,31))+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>'; }).join('')+'</sheets></workbook>'},
      {name:'xl/_rels/workbook.xml.rels',data:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+sheets.map(function(s,i){ return '<Relationship Id="rId'+(i+1)+'" Type="'+rn+'/worksheet" Target="worksheets/sheet'+(i+1)+'.xml"/>'; }).join('')+'<Relationship Id="rId'+(sheets.length+1)+'" Type="'+rn+'/styles" Target="styles.xml"/></Relationships>'},
      {name:'xl/styles.xml',data:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet '+ns+'><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>'}
    ];
    sheets.forEach(function(s,i){ files.push({name:'xl/worksheets/sheet'+(i+1)+'.xml',data:sheetXml(s.rows)}); });
    return zip(files);
  }
  function download(name,sheets){
    var b=build(sheets), u=URL.createObjectURL(b), a=document.createElement('a');
    a.href=u; a.download=name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function(){ URL.revokeObjectURL(u); },800);
  }
  return { download:download, build:build };
})();
export { sheet };

/* ------------------------------------------------------------ windows */

export function modal(title, build) {
  const back = document.activeElement;
  const ov = el(`<div class="hlg-modal-ov"><div class="hlg-modal" role="dialog" aria-modal="true" aria-label="${esc(title)}" tabindex="-1"><button class="hlg-x" aria-label="Close">&times;</button><h3>${esc(title)}</h3><div class="hlg-modal-body"></div></div></div>`);
  const key = (e) => { if (e.key === 'Escape') close(); };
  function close() { ov.remove(); document.removeEventListener('keydown', key); back?.focus?.(); }
  ov.querySelector('.hlg-x').onclick = close;
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  document.addEventListener('keydown', key);
  document.body.appendChild(ov);
  build(ov.querySelector('.hlg-modal-body'), close);
  (ov.querySelector('.hlg-modal-body input, .hlg-modal-body button') ?? ov.querySelector('.hlg-modal')).focus();
  return { close };
}

const field = (id, label, type, ph, ac) => `<div class="hlg-fg"><label for="${id}">${label}</label>${type === 'password'
  ? `<div class="hlg-pw"><input type="password" id="${id}" placeholder="${ph}" autocomplete="${ac}" /><button type="button" class="hlg-pwt" data-for="${id}">Show</button></div>`
  : `<input type="${type}" id="${id}" placeholder="${ph}" autocomplete="${ac}" />`}</div>`;
function wirePw(form) {
  form.querySelectorAll('.hlg-pwt').forEach((b) => { b.onclick = () => { const i = form.querySelector(`#${b.dataset.for}`); const show = i.type === 'password'; i.type = show ? 'text' : 'password'; b.textContent = show ? 'Hide' : 'Show'; }; });
}
/** Runs a button's work once at a time, and shows what went wrong beside it. */
function work(btn, label, box, fn) {
  const was = btn.textContent; btn.disabled = true; btn.textContent = label; box.innerHTML = '';
  return Promise.resolve().then(fn).catch((e) => { box.innerHTML = `<div class="hlg-err" role="alert">${esc(e.message)}</div>`; }).finally(() => { btn.disabled = false; btn.textContent = was; });
}

/**
 * Create an account, sign in, or get a reset link. A new account starts from its email: the link there proves
 * the address and is where the password is chosen. o.keep() returns a result to hold for them until then. An email
 * that already has an account moves to signing in.
 */
export function authPanel(host, o = {}) {
  const modes = o.modes ?? ['create', 'signin', 'reset']; let mode = o.mode ?? modes[0];
  const labels = { create: 'Create account', signin: 'Sign in', reset: 'Forgot password' };
  host.innerHTML = '';
  const box = el('<div class="hlg-auth"><div class="hlg-tabs"></div><form class="hlg-form" novalidate></form></div>');
  host.appendChild(box);
  const tabs = box.querySelector('.hlg-tabs'); const form = box.querySelector('.hlg-form');
  const sentTo = (email, saved) => { form.innerHTML = `<div class="hlg-ok" role="status"><b>Check your inbox.</b> We sent a link to ${esc(email)}. ${saved ? `${saved} ` : ''}Open it to choose your password.</div><div class="hlg-hint">Nothing after a few minutes? Check your spam folder, or ask again.</div>`; };
  function paint() {
    tabs.innerHTML = '';
    modes.forEach((m) => { const t = el(`<button type="button" class="hlg-tab${m === mode ? ' on' : ''}" aria-pressed="${m === mode}">${labels[m]}</button>`); t.onclick = () => { mode = m; o.onMode?.(m); paint(); }; tabs.appendChild(t); });
    const val = (id) => form.querySelector(id).value.trim();
    if (mode === 'signin') {
      form.innerHTML = `${field('hs_email', 'Email', 'email', 'you@company.com', 'username')}${field('hs_pw', 'Password', 'password', 'Your password', 'current-password')}<button class="hlg-btn">${esc(o.signinLabel ?? 'Sign in')}</button><div class="hlg-msg"></div><div class="hlg-hint">Use your Culture Portal account if you have one.</div>`;
      wirePw(form);
      form.onsubmit = (e) => { e.preventDefault(); work(form.querySelector('.hlg-btn'), 'Signing in…', form.querySelector('.hlg-msg'), async () => { const u = await auth.login(val('#hs_email'), form.querySelector('#hs_pw').value); o.onDone?.(u); }); };
      return;
    }
    const create = mode === 'create';
    form.innerHTML = `${create ? field('hc_name', 'Your name', 'text', 'First and last name', 'name') : ''}${field('hc_email', 'Email', 'email', 'you@company.com', 'email')}<button class="hlg-btn">${create ? esc(o.createLabel ?? 'Create account') : 'Email me a reset link'}</button><div class="hlg-msg"></div>${create ? '<div class="hlg-hint">Free. We email you a link to choose your password. The same account works in the Culture Portal.</div>' : ''}`;
    form.onsubmit = (e) => {
      e.preventDefault(); const email = val('#hc_email'); const name = create ? val('#hc_name') : '';
      work(form.querySelector('.hlg-btn'), 'Sending…', form.querySelector('.hlg-msg'), async () => {
        if (create && !name) throw new Error('Enter your name.');
        if (!validEmail(email)) throw new Error('Enter a valid email.');
        const kept = o.keep?.() ?? null;
        const check = o.check ?? kept?.kind ?? new URLSearchParams(window.location.search).get('check') ?? 'culture';
        const r = await auth.create({ email, name, check, ...(create ? kept ?? {} : { reset: true }) });
        if (r?.exists) return haveOne(email, !!kept);
        // Resetting a password, or a server that is keeping nothing for now: the result waits in this browser until this email signs in.
        const here = !create || !!r?.quiet;
        if (here && kept) holdResult(email, kept);
        o.onSent?.(email);
        sentTo(email, !kept ? '' : here ? 'Your result is kept in this browser for 4 days and saved when you sign in.' : 'Your result is saved there.');
      });
    };
  }
  function haveOne(email, kept) {
    mode = 'signin'; o.onMode?.(mode); paint();
    form.querySelector('#hs_email').value = email;
    form.querySelector('.hlg-msg').innerHTML = `<div class="hlg-ok" role="status">You already have an account with this email. ${kept ? 'Sign in and your result is saved there.' : 'Sign in to use it.'}</div>`;
    form.querySelector('#hs_pw').focus();
  }
  paint();
}

/** The page an account email opens. The link is used only when the button is pressed. */
export function choosePassword(host, { token, type, next }) {
  host.innerHTML = `<h2 class="hlg-h2">Choose your password</h2><p class="res-para">${type === 'recovery' ? 'It replaces your old one, here and in the Culture Portal.' : 'This confirms your email and finishes your free account. It works here and in the Culture Portal.'}</p><div class="save-box authbox"><div class="hlg-auth"><form class="hlg-form" novalidate>${field('hn_pw', 'Password', 'password', 'At least 8 characters', 'new-password')}<button class="hlg-btn">Save password and sign in</button><div class="hlg-msg"></div></form></div></div>`;
  const form = host.querySelector('form'); wirePw(form); let verified = false;
  form.onsubmit = (e) => {
    e.preventDefault(); const pw = form.querySelector('#hn_pw').value; const box = form.querySelector('.hlg-msg');
    work(form.querySelector('.hlg-btn'), 'Saving…', box, async () => {
      if (pw.length < 8) throw new Error('Use at least 8 characters.');
      if (!verified) {
        const { error } = await supabase.auth.verifyOtp({ token_hash: token, type });
        if (error) { host.innerHTML = '<div class="callout"><b>This link has expired or was already used.</b> Enter your email to get a new one.</div><div class="save-box authbox"></div>'; authPanel(host.lastChild, { modes: ['create', 'signin'], mode: 'create', onDone: () => next() }); return; }
        verified = true;
      }
      const { error } = await supabase.auth.updateUser({ password: pw });
      if (error && error.code !== 'same_password') throw new Error(error.code === 'weak_password' ? 'That password is too easy to guess. Try a longer one.' : error.message);
      const { data } = await supabase.auth.getSession(); await take(data.session); next();
    });
  };
}

/** The top of every page (nav.js). keep() holds a result just taken for whoever creates an account. */
export function header(here, keep, answering) {
  const u = auth.current();
  const top = el(headerHTML({ user: u, answering, here, logo, home: SITE.home }));
  top.querySelectorAll('[data-signout]').forEach((b) => { b.onclick = () => auth.logout(); });
  const signin = top.querySelector('[data-signin]');
  // Signing in lands on My surveys, unless there is a result on the screen to come back to.
  if (signin) signin.onclick = () => modal('Sign in or create an account', (b, close) => authPanel(b, { modes: ['signin', 'create', 'reset'], mode: 'signin', check: here === 'all' || here === 'mine' ? 'culture' : here, keep, onDone: () => { close(); if (!keep) window.location.assign(MINE); } }));
  const me = top.querySelector('.chk-mebtn');
  if (me) {
    const menu = top.querySelector('.chk-menu');
    const show = (open) => { menu.hidden = !open; me.setAttribute('aria-expanded', String(open)); };
    me.onclick = () => show(menu.hidden);
    top.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { show(false); me.focus(); } });
    top.addEventListener('focusout', (e) => { if (!top.querySelector('.chk-me').contains(e.relatedTarget)) show(false); });
  }
  // On a phone the tabs scroll sideways; the current one is brought into view.
  const current = top.querySelector('.chk-tabs [aria-current]');
  if (current) requestAnimationFrame(() => { current.parentElement.scrollLeft = current.offsetLeft - 16; });
  return top;
}

const FOOT = `<footer class="hlg-foot">Built to drive high performing culture: name the behaviors, practice them with rhythm, and integrate them into how you already run. <a href="${SITE.home}">horizonlinegroup.com</a></footer>`;

/** Every free check on one page, from "Free checks" in the menu. */
export function startAll(root) {
  const paint = () => {
    root.innerHTML = '';
    root.append(header('all'), el(`<div class="hlg-all"><img class="hlg-hero" src="${stone}" width="1400" height="283" alt="A stone with a single white line across it, the sea behind." />
      <h1 class="hlg-h1">Start free by finding out where you are today</h1>
      <p class="hlg-lede">Most culture lives on a wall. The Culture Portal turns your values into defined behaviors people can name, practice together, recognize in each other, and track progress in a few minutes a week.</p>
      <ul class="hlg-cards">${CHECK_PAGES.filter((c) => !c.hidden).map((c) => `<li><a class="hlg-block ${c.kind}" href="${c.href}"><span class="eb">${esc(c.who)}</span><h2>${esc(c.title ?? `${c.name} Check`)}</h2><p>${esc(c.about)}</p><span class="go">Start the check →</span>${checkIcon(c.kind)}</a></li>`).join('')}</ul>
      <p class="hlg-note">One login saves your results in every check, or see your results without an account. Already use the Culture Portal? The same sign-in works here.</p></div>`), el(FOOT));
  };
  auth.onChange(paint);
  paint();
}

/**
 * The page every check sits in. A landing page is laid out like the portal's home page, with starting the check
 * where signing in is there: fill panel and more. Every other screen is one card: fill body.
 */
export function frame(root, { here, title, sub, keep, landing, answering }) {
  const page = landing
    ? el(`<div class="hlg-grid"><section class="hlg-pitch" aria-labelledby="hlg-h1"><img class="hlg-hero" src="${stone}" width="1400" height="283" alt="A stone with a single white line across it, the sea behind." /><h1 id="hlg-h1" class="hlg-h1">${esc(title)}</h1><p class="hlg-lede">${esc(sub)}</p></section><section class="hlg-panel" aria-label="Take the check"><div class="panel"></div></section><section class="hlg-more" aria-label="What it shows"></section></div>`)
    : el(`<div class="hlg-inner"><div class="hd"><h1>${esc(title)}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}</div><div class="body"></div></div>`);
  root.innerHTML = '';
  root.append(header(here, keep, answering), page, el(FOOT));
  return { body: page.querySelector('.body'), panel: page.querySelector('.panel'), more: page.querySelector('.hlg-more') };
}

/* ------------------------------------------------------------ the campaign: an offer, an opt-in, a count */

/** The booking link as a button, or nothing while there is no booking page. */
export const debriefLink = (kind) => (DEBRIEF_URL ? `<a class="btn ${kind}" href="${esc(DEBRIEF_URL)}" target="_blank" rel="noopener">Book a 20-minute debrief</a>` : '');

/**
 * The trial and the debrief, beside a result. Null when there is nothing to offer. Given the result, and once 3 people
 * have answered a survey made for it, the trial brings them.
 */
export function offerBox({ debrief = true, kind, answers } = {}) {
  const u = auth.current();
  const trial = !u?.hasOrg;
  if (!trial && !(debrief && DEBRIEF_URL)) return null;
  const box = el(`<div class="save-box noprint hlg-offer"><h3>Put this to work with your team</h3>
    <p>${trial ? 'Turn your values into behaviors your team names, practices, and recognizes. Free for 30 days.' : 'Talk through what your result means and where to start.'}</p>
    <div class="hlg-offer-btns">${trial ? `<a class="btn btn-p" href="${PORTAL}start">Start your free trial</a>` : ''}${debrief ? debriefLink(trial ? 'btn-ghost' : 'btn-p') : ''}</div></div>`);
  if (trial && u && kind && answers) {
    rpc('my_checks', { p_kind: kind }).then((list) => {
      const s = surveyFor(list, kind, answers, { closed: true });
      if (!s || s.responses < 3) return;
      const go = el('<button type="button" class="btn btn-p">Start a trial with this team</button>');
      go.onclick = async () => { go.disabled = true; try { await rpc('check_carry', { p_code: s.code }); window.location.assign(`${PORTAL}start`); } catch (e) { go.disabled = false; box.querySelector('p').textContent = e.message; } };
      box.querySelector('a.btn').replaceWith(go);
      if (isLeader(kind)) box.querySelector('p').textContent = 'Brings the people you invited. Your result stays private.';
    }).catch(() => {});
  }
  return box;
}

/** What to do after a result, as numbered boxes in the order given. Empty ones are left out. */
export function nextBoxes(body, boxes) {
  const list = el('<div class="nx noprint"></div>');
  boxes.filter(Boolean).forEach((b) => { const s = el('<section class="nx-box"></section>'); s.appendChild(b); list.appendChild(s); });
  body.appendChild(list);
}

let joined = false;
/**
 * The optional email opt-in. It sends the address, the words agreed to and which check, never a score. The address is
 * typed twice, except the signed-in one, which is filled in already.
 * respondent: they also answered someone's survey, so no source is sent that could be tied to those answers.
 */
export function optinBox(check, { respondent = false } = {}) {
  const box = el('<div class="save-box noprint hlg-optin"></div>');
  const done = () => { box.innerHTML = '<p role="status"><b>You’re signed up.</b> Every email has a link to unsubscribe.</p>'; };
  if (joined) { done(); return box; }
  const mine = auth.current()?.email ?? '';
  box.innerHTML = `<h3>Stay in touch</h3><form novalidate><label class="hlg-consent"><input type="checkbox" id="ho_ok" /><span>${esc(OPTIN_WORDING)}</span></label>
    <div class="hlg-optin-row"><label for="ho_email">Email</label><input type="email" id="ho_email" autocomplete="email" placeholder="you@company.com" value="${esc(mine)}" /></div>
    <div class="hlg-optin-row" data-again><label for="ho_again">Email again</label><input type="email" id="ho_again" autocomplete="off" aria-describedby="ho_diff" /><span class="hlg-err-t" id="ho_diff" role="alert"></span></div>
    <button class="btn btn-ghost">Sign me up</button><div class="hlg-msg"></div></form><p>Optional. Your scores are not stored with your email. <a href="/checks?unsubscribe">Unsubscribe</a></p>`;
  const form = box.querySelector('form');
  const first = form.querySelector('#ho_email'); const again = form.querySelector('#ho_again'); const diff = form.querySelector('#ho_diff');
  const norm = (v) => v.trim().toLowerCase();
  const unchanged = () => !!mine && norm(first.value) === norm(mine);
  const clear = () => { diff.textContent = ''; again.removeAttribute('aria-invalid'); };
  const show = () => { form.querySelector('[data-again]').hidden = unchanged(); };
  first.oninput = () => { clear(); show(); };
  again.oninput = clear;
  show();
  form.onsubmit = (e) => {
    e.preventDefault(); clear();
    const email = first.value.trim(); const repeat = unchanged() ? email : again.value.trim();
    work(form.querySelector('button'), 'Sending…', form.querySelector('.hlg-msg'), async () => {
      if (!form.querySelector('#ho_ok').checked) throw new Error('Tick the box first, so we know you agree.');
      if (!validEmail(email)) throw new Error('Enter a valid email.');
      if (norm(email) !== norm(repeat)) { diff.textContent = 'These two addresses don’t match.'; again.setAttribute('aria-invalid', 'true'); again.focus(); return; }
      await rpc('campaign_optin', { p_email: email, p_again: repeat, p_wording: OPTIN_WORDING, p_check: check, p_source: respondent ? {} : getSource() });
      joined = true; done();
    });
  };
  return box;
}

/** Counts a check someone finished for themselves. It never holds anyone up. */
export function countCompletion(check) {
  rpc('campaign_completed', { p_check: check, p_source: getSource() }).catch(() => {});
}

/** /checks?unsubscribe, with the token from an email's link or an address typed here. */
export function startUnsubscribe(root) {
  const { body } = frame(root, { here: 'all', title: 'Unsubscribe', sub: 'Stop emails from Horizon Line Group about culture tips.' });
  const token = new URLSearchParams(window.location.search).get('unsubscribe') ?? '';
  const form = el(`<form class="hlg-form hlg-unsub" novalidate>${token ? '<p class="res-para">Press the button to stop these emails.</p>' : field('hu_email', 'Email', 'email', 'you@company.com', 'email')}<button class="btn btn-p">Unsubscribe</button><div class="hlg-msg"></div></form>`);
  form.onsubmit = (e) => {
    e.preventDefault();
    const email = token ? null : form.querySelector('#hu_email').value.trim();
    work(form.querySelector('button'), 'Sending…', form.querySelector('.hlg-msg'), async () => {
      if (!token && !validEmail(email)) throw new Error('Enter a valid email.');
      await rpc('campaign_unsubscribe', { p_token: token || null, p_email: email });
      body.innerHTML = '<p class="res-para" role="status"><b>Done.</b> If that address was on the list, it won’t get these emails any more.</p>';
    });
  };
  body.appendChild(form);
}

/* ------------------------------------------------------------ inviting people */

/** Invitations for one survey. It shows how many have answered, never who, so nobody can be matched to an answer. */
export function invitePanel(host, { code, onState }) {
  host.innerHTML = '<div class="hlg-inv"><p class="hlg-hint">Loading…</p></div>';
  const box = host.firstChild; let st = null; let note = '';
  const ok = (t) => `<span class="hlg-ok-t" role="status">${esc(t)}</span>`; const bad = (t) => `<span class="hlg-err-t" role="alert">${esc(t)}</span>`;
  const n = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
  const copy = async (btn, text) => { try { await navigator.clipboard.writeText(text); const t = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = t; }, 1400); } catch { window.prompt('Copy this', text); } };
  const act = (fn) => async (e) => { e.currentTarget.disabled = true; try { await fn(); } catch (x) { note = bad(x.message); } paint(); };
  function sent(r) { st = r.state; const left = [...(r.skipped ?? []), ...(r.invalid ?? [])];
    note = (r.sent || !r.reason ? ok(`Sent ${n(r.sent, 'invitation')}.`) : '') + (left.length ? bad(` Not sent: ${left.join(', ')}.`) : '') + (r.optedOut ? bad(` ${n(r.optedOut, 'person has', 'people have')} portal emails turned off. Send them the link yourself.`) : '') + (r.reason ? bad(` ${r.reason}`) : ''); }
  function paint() {
    onState?.(st);
    const at = CHECK_URL[st.kind] ?? '/checks'; const link = `${window.location.origin}${at}${at.includes('?') ? '&' : '?'}code=${encodeURIComponent(st.code)}`; const inv = st.invites; const waiting = inv.length - st.responded;
    box.innerHTML = `<div class="hlg-inv-codes"><div class="hlg-inv-row"><span class="hlg-inv-k">Survey code</span><code>${esc(st.code)}</code><button class="hlg-mini" data-a="cc">Copy code</button></div>
      <div class="hlg-inv-row"><span class="hlg-inv-k">Link</span><input readonly aria-label="Survey link" value="${esc(link)}" /><button class="hlg-mini" data-a="cl">Copy link</button></div></div>
      ${st.closed ? '<div class="hlg-inv-closed">This survey is closed. New answers aren’t accepted.</div>' : ''}
      <div class="hlg-inv-sum"><b>${st.responses}</b> ${st.responses === 1 ? 'person has' : 'people have'} answered${inv.length ? ` · <b>${inv.length}</b> invited by email` : ''}</div>
      ${st.closed ? '' : `${st.team ? `<div class="hlg-inv-actions"><button class="btn btn-p" data-a="team">Invite everyone on ${esc(st.teamName ?? 'the team')}</button></div>` : ''}
      <div class="hlg-fg"><label for="hi_emails"><b>Invite by email.</b> Separate addresses with commas, spaces, or new lines.</label><textarea id="hi_emails" rows="3" placeholder="name@company.com, name2@company.com"></textarea></div>
      <div class="hlg-inv-actions"><button class="btn ${st.team ? 'btn-ghost' : 'btn-p'}" data-a="send">Send invitations</button></div>`}
      <div class="hlg-inv-msg">${note}</div>
      ${inv.length ? `<details class="hlg-inv-d"><summary>People invited (${inv.length})</summary><p>${inv.map((i) => esc(i.email)).join('<br>')}</p><p class="hlg-hint">We don’t show who has answered. It could be matched to an answer.</p></details>` : ''}
      <div class="hlg-inv-actions">${!st.closed && waiting > 0 ? '<button class="btn btn-ghost" data-a="rem">Remind people who haven’t answered</button>' : ''}${st.closed ? (st.responses < 3 ? '<button class="btn btn-ghost" data-a="open">Reopen survey</button>' : '') : '<button class="btn btn-ghost" data-a="close">Close survey</button>'}</div>`;
    const on = (a, f) => { const b = box.querySelector(`[data-a=${a}]`); if (b) b.onclick = f; };
    on('cc', (e) => copy(e.currentTarget, st.code)); on('cl', (e) => copy(e.currentTarget, link));
    on('team', act(async () => sent(await call('checks', { action: 'invite', code, team: true }))));
    on('send', act(async () => { const p = parseEmails(box.querySelector('#hi_emails').value); if (!p.valid.length) throw new Error('Enter at least one valid email address.'); sent({ ...(await call('checks', { action: 'invite', code, emails: p.valid })), invalid: p.invalid }); }));
    on('rem', act(async () => { const r = await call('checks', { action: 'remind', code }); st = r.state; note = ok(`Sent ${n(r.count, 'reminder')}.`); }));
    on('open', act(async () => { st = await rpc('check_close', { p_code: code, p_closed: false }); note = ''; }));
    on('close', () => modal('Close this survey?', (b, done) => {
      b.innerHTML = `<p class="res-para">No one else can answer. ${st.responses >= 3 ? 'Every answer then shows, and you can’t reopen it.' : 'With fewer than 3 answers, no results show. You can reopen it.'}</p><button class="btn btn-p">Close survey</button>`;
      b.querySelector('button').onclick = async () => { done(); try { st = await rpc('check_close', { p_code: code, p_closed: true }); note = ''; } catch (x) { note = bad(x.message); } paint(); };
    }));
  }
  rpc('check_get', { p_code: code }).then((s) => { st = s; paint(); }).catch((e) => { box.innerHTML = `<p class="hlg-err-t">${esc(e.message)}</p>`; });
}

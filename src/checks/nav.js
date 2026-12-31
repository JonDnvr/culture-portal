// What sits at the top of the surveys app, as markup only, so it can be tested. core.js wires the buttons.
// A portal member gets the portal's bar, anyone else signed in the public header, and both get the survey tabs.
// Signed out there is the public header alone, and someone answering another person's survey sees just the name.

export const MINE = '/checks?account=1';

export const TABS = [
  { id: 'mine', name: 'My surveys', href: MINE },
  { id: 'culture', name: 'Team Culture', href: '/checks?check=culture&result=latest' },
  { id: 'inspire', name: 'Inspirational Leadership', href: '/checks?check=inspire&result=latest' },
  { id: 'maturity', name: 'Leadership Maturity', href: '/checks?check=maturity&result=latest' }
];

export const headerKind = (user, answering) => (answering ? 'simple' : !user ? 'out' : user.hasOrg ? 'portal' : 'in');

import { ownColor } from '../../supabase/functions/_shared/button.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initials = (s) => String(s ?? '').trim().split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

const face = (user) => (user.avatar ? `<img class="chk-av" src="${esc(user.avatar)}" alt="" />` : `<span class="chk-av" aria-hidden="true">${esc(initials(user.name || user.email))}</span>`);

function portalBar(user) {
  const o = user.portal ?? {};
  const mark = o.logo ? `<img class="chk-logo" src="${esc(o.logo)}" alt="" />` : `<span class="chk-mark${ownColor(o.accent) ? `" style="background:${esc(o.accent)}` : ' start'}" aria-hidden="true">${esc(o.initials || initials(o.name))}</span>`;
  return `<div class="chk-bar"><a class="chk-org" href="/">${mark}<span>${esc(o.name || 'Culture Portal')}</span></a>
    <a class="chk-back" href="/"><span class="lg">← Back to the portal</span><span class="sm">← Portal</span></a>
    <div class="chk-me"><button type="button" class="chk-mebtn" aria-haspopup="true" aria-expanded="false" aria-label="Your menu">${face(user)}<span>${esc(String(user.name || user.email).split(' ')[0])}</span></button>
    <div class="chk-menu" hidden><a href="${MINE}">My surveys</a><a href="/">Back to the portal</a><button type="button" data-signout>Sign out</button></div></div></div>`;
}

function publicBar(user, kind, { logo, home }) {
  const mark = `<a class="fp-mark" href="${home}"><img src="${logo}" alt="" width="50" height="39" /><span>Horizon Line Business Systems</span></a>`;
  const nav = kind === 'simple' ? '' : `<nav class="fp-nav" aria-label="Main"><a href="/build-your-culture">Build your culture</a><a href="/pricing">Pricing</a>${kind === 'out'
    ? '<button type="button" class="fp-link" data-signin>Sign in</button>'
    : `<span class="chk-who">${esc(user.name || user.email)}</span><button type="button" class="fp-link" data-signout>Sign out</button>`}</nav>`;
  return `<div class="fp fp-top chk-pub"><div class="fp-in">${mark}${nav}</div></div>`;
}

export function tabsHTML(here) {
  const on = here === 'team' ? 'culture' : here;
  return `<nav class="chk-tabs" aria-label="Your surveys"><div>${TABS.map((t) => `<a href="${t.href}"${t.id === on ? ' aria-current="page"' : ''}>${t.name}</a>`).join('')}</div></nav>`;
}

export function headerHTML({ user, answering = false, here, logo, home }) {
  const kind = headerKind(user, answering);
  const bar = kind === 'portal' ? portalBar(user) : publicBar(user, kind, { logo, home });
  return `<header class="chk-head noprint">${bar}${kind === 'portal' || kind === 'in' ? tabsHTML(here) : ''}</header>`;
}

// One-click unsubscribe for the portal's member emails, without a table: the
// link carries the organization, the person, and the one preference, signed
// with a key that never leaves the server.

/** Preference column on memberships, and the value that turns its email off. */
export const PREFS = {
  meeting_emails: false, brief_emails: false, async_emails: false, digest_emails: false, week_emails: false,
  reminders: false, email_opt_out: true
};
const PURPOSE = 'email-unsubscribe:v1';
const bytes = (s) => new TextEncoder().encode(s);
const encode = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const hmac = (key) => crypto.subtle.importKey('raw', bytes(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
const signed = (org, user, pref) => bytes([PURPOSE, org, user, pref].join('\n'));
const known = (pref) => Object.prototype.hasOwnProperty.call(PREFS, pref);

export async function signUnsubscribe(key, org, user, pref) {
  if (!key || !org || !user || !known(pref)) throw new Error('Cannot make an unsubscribe link.');
  return [org, user, pref, encode(await crypto.subtle.sign('HMAC', await hmac(key), signed(org, user, pref)))].join('.');
}

/** What a token turns off, or null. crypto.subtle.verify compares in constant time. */
export async function readUnsubscribe(key, token) {
  const [org, user, pref, sig, extra] = String(token ?? '').split('.');
  if (!key || !org || !user || !sig || extra !== undefined || !known(pref) || !/^[A-Za-z0-9_-]{43}$/.test(sig)) return null;
  const mac = Uint8Array.from(atob(sig.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  // The last character has spare bits: only the one spelling we wrote is accepted.
  if (encode(mac) !== sig) return null;
  return await crypto.subtle.verify('HMAC', await hmac(key), mac, signed(org, user, pref)) ? { org, user, pref, value: PREFS[pref] } : null;
}

/** Marks an email as one this person can turn off. `deliver` turns the mark into headers. */
export const optOut = (mail, orgId, userId, pref) => (orgId && userId ? { ...mail, unsub: { org: orgId, user: userId, pref } } : mail);

/** Replaces each mark with Resend's `headers`; an email without one is left as it is. */
export const withUnsubscribe = (mails, supabaseUrl, key) => Promise.all(mails.map(async ({ unsub, ...mail }) => {
  if (!unsub) return mail;
  const url = `${supabaseUrl}/functions/v1/unsubscribe?p=${await signUnsubscribe(key, unsub.org, unsub.user, unsub.pref)}`;
  return { ...mail, headers: { ...mail.headers, 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } };
}));

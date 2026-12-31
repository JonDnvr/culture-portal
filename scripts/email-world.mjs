// A pretend database, mail service, and Deno for running the edge functions' emails as they are. No network.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

export const root = fileURLToPath(new URL('../supabase/functions/', import.meta.url));
export const KEY = 'service-role-test-key';
export const env = {
  SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: KEY, SUPABASE_ANON_KEY: 'anon', RESEND_API_KEY: 're_test',
  PUBLIC_APP_URL: 'https://app.test', STORY_FROM_EMAIL: 'Culture Portal <culture@app.test>'
};
export const mail = { posts: [], writes: [], handler: null };
let tables = {};
export let rpcs = {};

export function from(name) {
  let rows = [...(tables[name] ?? [])], one = false, wrote = false;
  const where = (col, ok) => { rows = rows.filter((r) => !(col in r) || ok(r[col])); };
  const q = new Proxy({}, {
    // After a write, later filters leave its answer alone.
    get: (_, k) => {
      if (k === 'then') return (done, fail) => Promise.resolve({ data: one ? rows[0] ?? null : rows, error: null }).then(done, fail);
      return (a, b) => {
        if (k === 'single' || k === 'maybeSingle') one = true;
        if (wrote) return q;
        if (k === 'eq') where(a, (v) => v === b);
        if (k === 'in') where(a, (v) => b.includes(v));
        if (['insert', 'update', 'upsert'].includes(k)) { mail.writes.push([name, k, a]); rows = [{ id: 'new' }]; wrote = true; }
        return q;
      };
    }
  });
  return q;
}
export const db = {
  from, rpc: async (name, args) => ({ data: rpcs[name]?.(args) ?? null, error: null }),
  auth: { getUser: async () => ({ data: { user: { id: 'u-jon', email: 'jon@x.test' } } }) },
  storage: { from: () => ({ createSignedUrl: async () => ({ data: null }) }) }
};
globalThis.__db = db;
globalThis.Deno = { env: { get: (k) => env[k] }, serve: (h) => { mail.handler = h; } };
globalThis.fetch = async (url, init) => { mail.posts.push({ url, body: JSON.parse(init.body) }); return new Response('{}'); };

/** The real function, with the database and Miles stubbed, and its inner senders exported. */
export async function load(entry, exports = []) {
  const out = await build({
    entryPoints: [root + entry], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent',
    plugins: [{
      name: 'stubs',
      setup(b) {
        b.onResolve({ filter: /^https:|^npm:|_shared\/ai\.ts$/ }, (a) => ({ path: a.path, namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({
          contents: a.path.startsWith("npm:") ? "export default class {}" : a.path.startsWith("https:") ? 'export const createClient = () => globalThis.__db;'
            : "export const chat = async () => ({ text: '- One thing is due.' }); export const modelFor = async () => ({}); export const recordRun = async () => {};"
        }));
        if (exports.length) b.onLoad({ filter: /\.ts$/ }, (a) => (!a.path.replaceAll('\\', '/').endsWith(entry) ? undefined : { contents: `${readFileSync(a.path, 'utf8')}\nexport { ${exports.join(', ')} };`, loader: 'ts' }));
      }
    }]
  });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
}

export function world(tablesNow = {}) {
  tables = tablesNow;
  mail.posts = []; mail.writes = [];
  rpcs = { unconfirmed_emails: () => [], ai_room_for: () => true };
}
export const sent = () => mail.posts.flatMap((p) => [p.body].flat());

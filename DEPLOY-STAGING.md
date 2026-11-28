# Staging

New features are built on the `next` branch and tested on staging before any of
it reaches the live portal.

| | Production | Staging |
|---|---|---|
| Branch | `main` | `next` |
| Supabase project | `culture-portal` (`scypggscxntpaakdjelr`) | `culture-portal-staging` (`yajykcudrtjanrinkwws`) |
| Cloudflare Worker | `culture-portal` | `culture-portal-staging` |
| Address | https://culture-portal.horizonlinegroup.com | https://culture-portal-staging.jon-22a.workers.dev |
| Data | real clients | the seeded example orgs only |

## Rules

- Fixes to the live portal go to `main`. Merge `main` into `next` often.
- Database changes run on staging first: `supabase db query --linked --project-ref yajykcudrtjanrinkwws -f <migration>`.
  They reach production only when that piece is released.
- Production migrations only add. Nothing is renamed or dropped while live screens still use it.
- New features ship to `main` behind a per-org switch, turned on first for Horizon Line's own org.
- Staging has no Resend, Stripe or scheduler secrets, so it sends no email and charges nothing.
  Before adding a Resend key there, add an allowlist so staging can only email our own addresses.
- Never copy client data into staging.

## Keys

Staging keys, the database password and the seeded accounts' test passwords are in
`.env.staging`, which git ignores. Seed or re-seed with:

    node --env-file=.env.staging scripts/seed.mjs mv --with-users --with-activity
    node --env-file=.env.staging scripts/seed.mjs vd --with-users --with-activity

## Cloudflare (one-time, in the dashboard)

1. Workers & Pages → Create → Import a repository → `JonDnvr/culture-portal`.
2. Name the Worker `culture-portal-staging`. Production branch: `next`.
3. Build command `npm run build`. Deploy command `npx wrangler deploy --env staging`.
4. Build variables: `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, copied from `.env.staging`.
5. On the existing `culture-portal` Worker, turn off non-production branch builds (done),
   so `next` is never built against the production database.

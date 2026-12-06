# Crazy Seal

Marketing site for [crazyseal.com](https://crazyseal.com) — the patented, fluid-applied, seamless DIY roofing system.

Rebuilt from WordPress on the RV Armor architecture: Next.js App Router, Tailwind v4, Supabase, AWS S3 + CloudFront (`media.crazyseal.com`), deployed on Vercel. The online store remains on Shopify at [buy.crazyseal.com](https://buy.crazyseal.com).

## Stack

- **Framework:** Next.js 16 (App Router), React 19, TypeScript
- **Styling:** Tailwind CSS v4, custom design tokens (`src/lib/design-system/`)
- **Database:** Supabase (leads, tracking, warranty system, FAQ, gallery)
- **Media:** S3 `crazy-seal-media` bucket behind CloudFront at `media.crazyseal.com`
  - `site-assets/wp-media/{year}/` — migrated WordPress media library
  - `gravity-forms/{form-hash}/` — legacy Gravity Forms uploads (warranty photos), original paths preserved
  - `user-uploads/` — new form photo uploads
- **Forms pipeline:** Turnstile → Supabase → an outbox (`src/lib/outbox`) that delivers the Zoho CRM push, the Gmail notifications and the Meta CAPI event, and retries whatever fails

## Develop

```bash
npm install
npm run dev
```

Copy `.env.local.example` to `.env.local` and fill in credentials.

On Windows PowerShell, use `npm.cmd ci` and `npm.cmd run dev`. The site runs
at `http://localhost:3004`. To create the local file without overwriting one:

```powershell
if (!(Test-Path .env.local)) { Copy-Item .env.local.example .env.local }
npm.cmd run env:check
```

Set `NEXT_PUBLIC_SITE_URL=http://localhost:3004` locally, and set
`EMAIL_CAPTURE_DIR` to a folder (for example `./.emails`): the Gmail login in
`.env.local` is the real one, and with that set every email is written to the
folder instead of being sent. Replace every
placeholder with the existing Crazy Seal credentials; an example file is
not a working environment. Obtain the owner's ignored `.env.local` through
a secure file transfer, or pull Development variables from the correct
Vercel project after linking it. Never commit the local file or paste its
contents into chat. Do not reuse RV Armor credentials or CRM owner IDs.

`npm run env:check` reports variable names and missing settings without
printing values. Supabase's URL, publishable key, and secret key are the core
requirements. Other feature settings enable uploads/video processing,
Shopify, Turnstile forms, and CRM/email delivery. `DATABASE_URL` and `WP_*`
are needed only for database administration or legacy migration scripts.
Marketing tags, reviews, CRM owner overrides, and the command-center secret
are optional for basic development. A successful presence check does not
verify service access. Installing dependencies and building do not apply
database migrations, import data, submit forms, or deploy the site.

For standalone Node scripts that expect environment variables, PowerShell
can use `node --env-file=.env.local scripts/<script>.mjs` instead of the
POSIX-only `source .env.local` commands below. Review scripts before running
them: imports, syncs, backfills, and migrations can write to live systems.

## Checks

```bash
npm run typecheck        # tsc
npm run lint             # eslint
npm test                 # tests/ and the statechart replays (plain Node 22.18+, nothing live is touched)
npm run pricing:check    # the pricing engine against the 2027 price list
```

`.github/workflows/ci.yml` runs all four on every pull request, plus `scripts/test-migrations.mjs`, which applies every migration to a throwaway Postgres. `tests/README.md` explains the test harness.

## Database

Migrations live in `supabase/migrations/`. They are applied by hand, in order, and recorded in the `schema_migrations` table. Read `supabase/migrations/README.md` before adding or applying one.

```bash
node scripts/apply-migration.mjs --status                                  # what is applied and what is not (reads only)
node scripts/apply-migration.mjs supabase/migrations/XXX_name.sql          # apply and record one
```

`DATABASE_URL` in `.env.local` is production. Old files are never replayed.

## Operations

- **Scheduled jobs** (`vercel.json`, all under `/api/cron/`): `outbox` delivers queued emails and CRM pushes that are due, `shopify-sync` pulls changed orders and customers, `contractor-quotes` and `quote-followups` resend and remind, `maintenance` prunes. With `CRON_SECRET` set in Vercel, only Vercel's call (which carries it) runs a job. Without it the jobs run in open mode: any call is accepted, but a job that last succeeded too recently (20 hours for the daily ones, 2 hours for the Shopify catch-up, 5 minutes for the outbox, kept in the `scheduled_jobs` table) answers "not due yet" and does nothing, so nobody can run a job more often than its schedule; the health check warns while it is unset. One run of a job at a time either way. Developers see every job's last run and next time, and can Run now, at Admin → Support → Scheduled jobs. The outbox and Shopify jobs are listed as several once-a-day entries because a Hobby project rejects a cron that runs more than once a day; on Pro they can each be one line (`*/10 * * * *`, `*/15 * * * *`).
- **Deliveries** (Admin → Site → Deliveries): emails, Zoho pushes and Meta events that gave up after every retry, with Send again; site leads that aren't in Zoho, with Send to Zoho; the health checks; and the errors the site threw in the last day.
- **Health**: `/api/health/` is public and says only whether the site can reach its database (for an uptime monitor). `/api/ops/health/` needs `Authorization: Bearer $CE_OPS_SECRET` and reports each dependency and backlog; add `?deep=1` to also sign in to Gmail, Zoho and Shopify.
- **Errors**: `src/instrumentation.ts` and the error pages report every error to `src/lib/ops/errors.ts`: one JSON line in the log (search for `cs_error`), a count in `error_events`, and Sentry when `SENTRY_DSN` is set.
- **Rate limits** are counted in Postgres (`src/lib/security/rate-limit.ts`), so they hold across Vercel instances.
- **Settings that change behaviour** are listed with their defaults in `.env.local.example` (the upload human check, rotating the certificate secret) and in Admin → Pricing → Rules (the sales rep discount limit, who can change tiers and terms, closing expired invoices).
- **Contractor links**: `node --env-file=.env.local scripts/report-contractor-links.mjs` lists the Shopify customers linked to contractors by what each link rests on. It only reads.

## Contractor portal

`/portal` is the contractor portal: Thermo's partner portal brought over to
Crazy Seal. A contractor's team signs in with their Pro Hub accounts
(`/pro/login/?next=/portal/`); `contractor_members` says which contractor an
account belongs to and its role (owner, admin, sales manager, sales rep,
operations; see `src/lib/contractor/roles.ts`). Projects are the center: one
per roof, from the website request through the materials quote, the Shopify
order, the install and the warranty. Crazy Seal staff add a contractor's
people from the contractor's admin page and can open any portal read-only with
View as. A contractor can also activate their own account with "Forgot
password" using the email on their contractor record.

Quotes are Crazy Seal's priced materials on the 2027 price list (Admin →
Pricing): retail under 1,500 sq ft, project pricing by roof size above it,
275-gallon totes for big jobs. Every quote is a 72-hour live offer: the full
price less the best discount (10% for everyone, 20%/30% for contractors with
26+/51+ orders, or a tier staff assign), free shipping from $750 to $3,500 and
freight above. When it expires it can be refreshed at current prices. Quotes
check out as a Shopify draft order; the `shopify_orders_link_quote` trigger
marks a quote ordered when its order arrives. The public roof-only builder at
`/quote` stays hidden until Pricing → "Public builder live" is on; turning it
on also sends the store and kit builder to `/quote` and swaps Shop for
"Get a quote" in the header.

Migrations 027, 031, 032 and 033 were restored on 2026-11-23 from the live
database after the original files were lost before they were committed. They
match what is live, so running them there changes nothing. 035 (the
website-request import skips an impossible roof size instead of failing) and
036 (the editable 2027 price list) were applied to the live database on
2026-11-23.

## Legacy data delta sync (pre-launch runbook)

The WordPress site keeps collecting form entries until cutover, so run this
sequence right before launch (all safe to re-run; they only add what's missing):

```bash
source .env.local

# 1. Copy new Gravity Forms uploads from the WP server to S3.
#    SFTP credentials are in the EasyWP dashboard (SFTP Access).
#    TIP: run this step from AWS CloudShell (console.aws.amazon.com, us-east-1)
#    so the transfer is cloud-to-cloud instead of through your home internet —
#    see the header of scripts/sync-gf-media.mjs for the one-time setup.
export WP_SFTP_USER=... WP_SFTP_PASS=...
node scripts/sync-gf-media.mjs --dry-run          # preview
node scripts/sync-gf-media.mjs                    # upload
# Faster on repeat runs: --since 2026-08-01
# Other folders, e.g. new WP media library files:
#   node scripts/sync-gf-media.mjs --remote-dir 2026 --s3-prefix site-assets/wp-media/2026

# 2. Export entries from WP admin (Forms -> Import/Export -> Export Entries,
#    include "Entry ID" and "Entry Date"), then import the CSV. Upserts by
#    (form_id, entry_id), so re-importing a full export is fine.
node scripts/import-legacy-gf.mjs --file ~/Downloads/warranty.csv --form-id 4 --title "Warranty Registration"

# 3. Map warranty entries (form 4) from the raw archive into
#    warranty_registrations so they show in /admin/warranty and get
#    certificate pages. Dry-run prints the resolved field mapping first.
node scripts/map-legacy-warranty.mjs              # dry run
node scripts/map-legacy-warranty.mjs --apply
```

Raw entries for every form are browsable at `/admin/entries`; mapped warranty
registrations at `/admin/warranty`.

## WordPress parity + launch checklist

Every public URL on the legacy WordPress site is inventoried in
`src/lib/generated/wp-url-inventory.json` (rebuild with
`node scripts/build-wp-inventory.mjs` while the WP site is still up). The
admin sitemap at `/admin/sitemap` merges this inventory with the live route
manifest (regenerated automatically on every `dev`/`build` by
`scripts/generate-route-manifest.mjs`), Supabase projects, and store products,
and shows each legacy URL's disposition: live, redirected, or missing.

Redirects come from two places:

- `src/lib/redirects.ts` — code-defined, compiled into `next.config` (deploy to change)
- `managed_redirects` table — editable at `/admin/redirects`, applied by
  `src/proxy.ts` at request time (live within ~1 minute, no deploy)

Verify full parity before and after cutover:

```bash
node scripts/audit-wp-parity.mjs                        # against localhost:3004 (dev)
node scripts/audit-wp-parity.mjs https://crazyseal.com  # against production after DNS cutover
```

The site is live: crazyseal.com and www.crazyseal.com are both served by Vercel from `main`. What was
the go-live sequence, kept for reference:

1. Set all `.env.local` variables in Vercel and deploy.
2. Run the pre-launch runbook above (GF media SFTP sync, GF CSV import, warranty mapping).
3. Run `node scripts/audit-wp-parity.mjs <vercel-preview-url>` and check `/admin/sitemap` shows zero missing.
4. Point crazyseal.com DNS at Vercel (done). Keep the EasyWP box alive until a final
   `sync-gf-media.mjs` pass has copied any last-minute uploads.
5. Re-run the parity audit against `https://crazyseal.com` and resubmit the
   sitemap in Google Search Console.

# SignuDoc on Cloudflare

Run this install on Cloudflare Workers, with documents in R2 and Postgres reached through Hyperdrive. The public address in the config is `https://sign.saa-coop.org`. The zone `saa-coop.org` is already on the Cloudflare account.

This uses [`@opennextjs/cloudflare`](https://opennext.js.org/cloudflare), which builds the Next.js app and serves it as a Worker. Cloudflare's current guide prefers [vinext](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/) for a new app. This install stays on the Next.js build it already has, and OpenNext supports that Next.js 16 version, including `src/proxy.ts`. A container is not required: the Worker bundle measured below fits the Workers size limit.

Nothing here creates the database, the bucket, or the Worker. Those steps are yours.

## What it costs

Prices below are the public list prices checked in December 2026. They move. Read the linked pages before you pay for anything.

| Piece         | What you pay                                                                                                                                                                                                  | Source                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Workers Paid  | $5 per month minimum. Includes 10 million requests and 30 million CPU-milliseconds. More requests are $0.30 per million. More CPU time is $0.02 per million CPU-milliseconds.                                 | [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)             |
| Hyperdrive    | Included with Workers Paid. Queries are not billed on their own.                                                                                                                                              | [Hyperdrive pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/)       |
| R2            | First 10 GB-month, 1 million Class A operations, and 10 million Class B operations each month are free. After that, storage is $0.015 per GB-month. There is no charge for sending files out to the internet. | [R2 pricing](https://developers.cloudflare.com/r2/pricing/)                                |
| Email Sending | On Workers Paid, 3,000 outbound emails a month are included, then $0.35 per 1,000. Sends to verified destination addresses are free and do not count.                                                         | [Email Service pricing](https://developers.cloudflare.com/email-service/platform/pricing/) |
| Supabase      | The Free plan is $0 (the project pauses after a week with no use). Pro starts at $25 per month. This is the hosted Postgres this guide uses.                                                                  | [Supabase pricing](https://supabase.com/pricing)                                           |
| Neon          | Still works through Hyperdrive if you already have it. The Free plan is $0. Launch bills compute and storage with no monthly minimum.                                                                         | [Neon plans](https://neon.com/docs/introduction/plans)                                     |
| Resend        | Optional. Free is $0 for 3,000 emails a month, and at most 100 a day. Pro is $20 per month for 50,000 emails. Set `EMAIL_DRIVER=resend` to use it instead of Cloudflare Email Service.                        | [Resend pricing](https://resend.com/pricing)                                               |

A small organization on Workers Paid, Supabase Free, and Cloudflare Email Sending (inside the 3,000 included emails) pays about **$5 a month**. R2 stays inside its free allowance until the stored PDFs add up. Supabase Pro adds $25. Extra email past 3,000 is $0.35 per 1,000, which is less than Resend Pro for the same volume.

Workers Paid is required. The free plan allows the same script size, but only 10 milliseconds of CPU per request, which is not enough to seal a PDF.

## Worker size

`npx wrangler deploy --dry-run` on this tree reported:

```text
Total Upload: 45208.01 KiB / gzip: 11447.83 KiB
```

That is **44.15 MiB uncompressed** and **11.18 MiB gzip**. The limit that decides whether a deploy is accepted is the uncompressed size, **64 MiB** on both the Free and Paid plans. Gzip is printed for reference and is not a limit. See [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and the [4 September 2026 changelog](https://developers.cloudflare.com/changelog/post/2026-09-04-increased-worker-size-limit/).

44 MiB leaves about 20 MiB before that limit. The PDF fonts are static assets, not part of the script. A Worker also has **128 MB of memory**. A 20 MB PDF plus the CJK font, both held in memory while a document is sealed, is the tight case.

## Before you deploy

You need:

- The Workers Paid plan on the Cloudflare account that already has `saa-coop.org`. Workers Paid is already on for this account.
- A Supabase Postgres database. Cloudflare has no Postgres, and D1 cannot run this app. See [Why D1 is not the database](#why-d1-is-not-the-database). Neon is not required.
- `saa-coop.org` onboarded for [Email Sending](https://developers.cloudflare.com/email-service/get-started/send-emails/). The zone already uses Cloudflare DNS, which Email Service requires.
- Node.js 24, to run the migrations and the build on your own machine.

`wrangler.jsonc` already names the Worker `signudoc`, the route `sign.saa-coop.org`, the R2 bucket `signudoc-documents` (binding `DOCUMENTS`), and the Hyperdrive binding `HYPERDRIVE`. The Hyperdrive `id` in that file is a placeholder. Replace it in step 4. Do not put secret values in the file.

`REQUIRE_SETUP_TOKEN` is `1`. The setup page stays closed until `SETUP_TOKEN` is set. A deploy that forgets the secret refuses setup instead of letting the first visitor become the administrator.

## 1. Workers Paid

In the Cloudflare dashboard, turn on [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/). The $5 minimum is billed to the account.

## 2. Postgres

Create an empty database on [Supabase](https://supabase.com). Pick the region closest to where the people using the site are. Hyperdrive connects to it from Cloudflare's network. A Neon database works the same way if you already have one.

Copy two connection strings if the provider gives you both:

- The **direct** string, for migrations. Session locks and schema changes are unreliable through a transaction pooler. Neon calls this the unpooled URL. Supabase calls it the direct connection.
- The **pooled** string, for Hyperdrive, if you have one. Hyperdrive itself pools, so the direct string is also fine for the Hyperdrive config.

Keep both strings out of git and out of `wrangler.jsonc`.

## 3. Tables

On your machine, from this repository:

```bash
npm install
DATABASE_URL="postgres://…" npm run db:migrate
```

Use the direct string. For Neon you can also set `DATABASE_URL` to the pooled URL and `DATABASE_URL_UNPOOLED` to the direct one. The migrator prefers the direct one. See `db/migrate.mjs`.

The build does not migrate. A site opened before this step says the database is not ready.

## 4. Hyperdrive

Log Wrangler into the Cloudflare account (`npx wrangler login`), then create the config. The connection string is an argument, so it lands in your shell history. Clear that history afterwards, and do not commit the command.

```bash
npx wrangler hyperdrive create signudoc \
  --connection-string "postgres://USER:PASSWORD@HOST:PORT/DATABASE"
```

The command prints an id. Put that id in `wrangler.jsonc` in place of `00000000000000000000000000000000`, on the `HYPERDRIVE` binding. Leave `localConnectionString` as it is: it is only for `npm run cf:preview` on your machine, and it is the same local database as `docker-compose.yml`.

Docs: [Hyperdrive local development](https://developers.cloudflare.com/hyperdrive/configuration/local-development/).

## 5. R2

```bash
npx wrangler r2 bucket create signudoc-documents
```

The binding name in `wrangler.jsonc` is `DOCUMENTS`. The bucket name is `signudoc-documents`. Documents are private. The app checks who is asking before it reads one. Nothing in the bucket has a public URL.

`STORAGE_DRIVER=r2` is already set in `wrangler.jsonc`. `local` and `blob` still work when that variable says so. On Cloudflare, leaving it unset also selects R2.

## 6. Secrets

Set each secret with Wrangler. The command prompts. Do not put the value on the command line, in `wrangler.jsonc`, or in git.

```bash
npx wrangler secret put SETUP_TOKEN
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put CRON_SECRET
```

Set `RESEND_API_KEY` only if you switch `EMAIL_DRIVER` back to `resend`.

| Secret               | Required              | What it is                                                                                                                                                 |
| -------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SETUP_TOKEN`        | Yes                   | The setup page asks for it. Generate one with `openssl rand -hex 32`.                                                                                      |
| `BETTER_AUTH_SECRET` | Yes                   | At least 32 characters (`openssl rand -hex 32`). Signs sessions, two-step keys, and the key that seals PDFs. `STRICT_SECRETS=1` refuses to run without it. |
| `RESEND_API_KEY`     | Only for Resend       | Leave it unset while `EMAIL_DRIVER=cloudflare`. Set it, and set `EMAIL_DRIVER=resend`, to send with Resend instead.                                        |
| `CRON_SECRET`        | Yes                   | `STRICT_SECRETS=1` refuses the daily jobs without it. The scheduled handler sends it as a bearer token. `openssl rand -hex 32`.                            |
| `SEAL_P12_BASE64`    | No                    | Base64 of a PKCS#12 file from a certificate authority, if finished PDFs must be sealed with that certificate.                                              |
| `SEAL_P12_PASSWORD`  | Only with the PKCS#12 | The password for that file.                                                                                                                                |

Without `SEAL_P12_BASE64`, the install makes its own key and certificate on first use and stores them encrypted in the database with `BETTER_AUTH_SECRET`. Keep that secret stable after people have signed. Changing it signs everyone out and starts a new seal key. PDFs sealed before still verify under the old certificate.

`npx wrangler secret put` creates a new Worker version and deploys it. Set the secrets before you send the first real document, and expect a deploy when you set each one. See [Workers secrets](https://developers.cloudflare.com/workers/configuration/secrets/).

## 7. Email

`EMAIL_DRIVER=cloudflare` is set in `wrangler.jsonc`. Mail goes out through the `EMAIL` binding ([Email Sending Workers API](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/)). The binding is declared in the config. There is no separate "create binding" command:

```jsonc
"send_email": [{ "name": "EMAIL" }]
```

The default From address is `notifications@saa-coop.org` (`CLOUDFLARE_EMAIL_FROM`). An address saved under Settings, Organization replaces it. That address has to be on a domain onboarded for Email Sending.

Turn sending on for the zone. This is the command that creates the Email Sending service on `saa-coop.org`. It changes the live account, so run it only when you mean to:

```bash
npx wrangler email sending enable saa-coop.org
```

Cloudflare adds the bounce MX, SPF, DKIM and, if you have none yet, DMARC records on the zone. Until that finishes, Email Service only delivers to verified destination addresses in the account. `npx wrangler email sending dns` shows those records. `npx wrangler email sending settings saa-coop.org` shows whether the domain is on.

`wrangler dev` simulates the binding and does not deliver. The binding is not `remote`, so a local preview cannot send real mail or spend quota. Do not set `"remote": true` on the binding unless you mean to send from the live account.

To use Resend instead, set `EMAIL_DRIVER=resend`, set `RESEND_API_KEY`, and verify the sending domain in Resend. The Resend code is unchanged.

## 8. Deploy

```bash
npm run cf:deploy
```

That is `opennextjs-cloudflare deploy`, which builds the Worker and runs `wrangler deploy`. The route `sign.saa-coop.org` is a custom domain on the zone `saa-coop.org`. Cloudflare creates the DNS record when the deploy attaches the domain. `workers.dev` is off, so the site is not also published on a `workers.dev` hostname.

The same steps as commands, in order. Do not pass secret values on the command line. `wrangler secret put` prompts.

```bash
npx wrangler r2 bucket create signudoc-documents
npx wrangler hyperdrive create signudoc --connection-string="postgres://…"
npx wrangler email sending enable saa-coop.org
npx wrangler secret put SETUP_TOKEN
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put CRON_SECRET
DATABASE_URL="postgres://…" npm run db:migrate
npm run cf:deploy
```

After `hyperdrive create`, copy the printed `id` into the `hyperdrive` binding in `wrangler.jsonc` (binding name `HYPERDRIVE`). The placeholder id in the file is not a real config. `db:migrate` uses the direct Postgres string, not D1.

Open `https://sign.saa-coop.org`. It redirects to `/setup`. The page asks for `SETUP_TOKEN`. A wrong token is refused. After setup, the first account is the administrator.

## Daily jobs

Three cron triggers match the Vercel schedule:

| When (UTC) | Route                     |
| ---------- | ------------------------- |
| 08:00      | `/api/internal/backup`    |
| 09:00      | `/api/internal/retention` |
| 09:30      | `/api/internal/webhooks`  |

The Worker calls each route with `Authorization: Bearer` and `CRON_SECRET`. Retention deletes old drafts and sends reminders. Webhooks retries deliveries that are due. Backup answers `not_configured` unless `BACKUP_BLOB_READ_WRITE_TOKEN` is set, because that job copies into a second Vercel Blob store. On Cloudflare, take backups from the hosted Postgres (Supabase point-in-time restore on a paid plan) and, if you need the PDFs as well, from R2.

## Visitor addresses

`CLIENT_IP_HEADER` is `cf-connecting-ip`. Rate limits and the audit trail use the address Cloudflare sets. A visitor cannot replace that header.

## Local preview

This does not touch the Cloudflare account.

```bash
npm run db:start
cp .dev.vars.example .dev.vars
npm run cf:preview
```

Preview listens on `http://localhost:8787`. `.dev.vars` overrides `APP_URL` for that process only and is gitignored. Wrangler emulates R2 on disk under `.wrangler/` and connects Hyperdrive to the local Postgres URL in `wrangler.jsonc`.

`.dev.vars.example` sets `EMAIL_DRIVER=cloudflare`, so preview uses the local Email Service simulator. Wrangler writes simulated messages under `.wrangler/` and does not deliver them. `EMAIL_DRIVER=capture` still writes JSON to `.data/outbox` and, on Cloudflare, to R2 under `_email_capture/`. Do not set `capture` on the deployed Worker.

## Why D1 is not the database

D1 was the requested database. It is not used. A half-finished SQLite driver would store envelopes in a database that cannot roll a signing back, so none was added. Postgres through Hyperdrive stays, and the Postgres code is unchanged.

D1 rejects `BEGIN`, `COMMIT`, `ROLLBACK`, and savepoints. The only multi-statement transaction is `batch()`, and every statement in that batch has to be known before it starts. Cloudflare's D1 docs say a read, then a branch in JavaScript, then a write, is a race, and that there is no interactive transaction to close it. In March 2025 the D1 product manager said interactive JavaScript transactions are not planned. The feature request was closed on that basis in October 2025.

That is the shape of this app. `withTransaction` in `src/lib/db/connection.ts` opens a connection, runs application code, and commits or rolls back. About fifty call sites do that, including setup, signing, the seal key, role changes, and retention. The audit chain is the one that cannot be weakened:

1. Take `pg_advisory_xact_lock` for the envelope, held until the transaction ends.
2. Read the previous row's hash.
3. Hash the new event in JavaScript (`computeAuditRowHash`).
4. Insert the event and, in the same transaction, the webhook rows for it.

Two signers can pass step 2 before either inserts. The lock and the rollback are what stop a forked chain and a webhook for an event that was rolled back. `FOR NO KEY UPDATE` on the signer row is the same idea. Setup takes `pg_try_advisory_xact_lock`, then creates the administrator on a second connection while that lock is held.

`batch()` cannot express this. The next statement is chosen from the previous result, and the hash is not SQL. A lock row updated with `UPDATE ... WHERE ... RETURNING` would keep other requests out, and it would not roll back the writes already made when a later step throws or the Worker is cancelled. That is a broken audit trail.

Better Auth's own D1 adapter throws `D1 does not support interactive transactions` from `beginTransaction`. The installed adapter (`D1SqliteDialect`) sets transactions off.

The other Postgres-only SQL would still have to be rewritten even if transactions existed: `jsonb` and `jsonb_set`, `metadata->>'signerId'`, `gen_random_uuid()`, `timestamptz`, `unnest`, `json_populate_recordset` in backup restore, and the advisory-lock functions. There is no ORM. Production code issues on the order of 150 raw queries, and the schema is 39 SQL migrations. Those are extra work. They are not why the port stopped. The transaction model is.

Cloudflare's own suggestion for code that branches inside a transaction is a SQLite Durable Object and `transactionSync()`. That callback cannot `await`. These transactions await the database, and setup also awaits Better Auth. Putting the database in a Durable Object would be a different port, not D1.

These are the D1 commands, and they are not part of the deploy above. `d1 create` creates a live database. Do not run it for this app.

```bash
npx wrangler d1 create signudoc --binding DB
npx wrangler d1 migrations apply signudoc --remote
```

`migrations apply` only runs files from a Wrangler migrations directory. `db/migrations` is Postgres. Applying it to D1 fails on the first `gen_random_uuid()` and `timestamptz`, and the Worker has no `DB` binding. Creating the database would not move a single query off Postgres.

## What stays the same

- `STORAGE_DRIVER=local` still stores files on disk. `STORAGE_DRIVER=blob` still uses Vercel Blob. Tests and the Vercel install use those.
- `EMAIL_DRIVER=resend` still sends with Resend. Unset, the driver is Resend, so a Vercel install is unchanged. `EMAIL_DRIVER=cloudflare` is the Workers deployment.
- Vercel deploy (`vercel.json`) is unchanged.

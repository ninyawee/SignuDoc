# SignuDoc on Cloudflare

Run this install on Cloudflare Workers, with documents in R2 and Postgres reached through Hyperdrive. The public address in the config is `https://sign.saa-coop.org`. The zone `saa-coop.org` is already on the Cloudflare account.

This uses [`@opennextjs/cloudflare`](https://opennext.js.org/cloudflare), which builds the Next.js app and serves it as a Worker. Cloudflare's current guide prefers [vinext](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/) for a new app. This install stays on the Next.js build it already has, and OpenNext supports that Next.js 16 version, including `src/proxy.ts`. A container is not required: the Worker bundle measured below fits the Workers size limit.

Nothing here creates the database, the bucket, or the Worker. Those steps are yours.

## What it costs

Prices below are the public list prices checked in December 2026. They move. Read the linked pages before you pay for anything.

| Piece        | What you pay                                                                                                                                                                                                  | Source                                                                               |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Workers Paid | $5 per month minimum. Includes 10 million requests and 30 million CPU-milliseconds. More requests are $0.30 per million. More CPU time is $0.02 per million CPU-milliseconds.                                 | [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)       |
| Hyperdrive   | Included with Workers Paid. Queries are not billed on their own.                                                                                                                                              | [Hyperdrive pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/) |
| R2           | First 10 GB-month, 1 million Class A operations, and 10 million Class B operations each month are free. After that, storage is $0.015 per GB-month. There is no charge for sending files out to the internet. | [R2 pricing](https://developers.cloudflare.com/r2/pricing/)                          |
| Neon         | The Free plan is $0, with a storage and compute allowance that scales to zero. Launch has no monthly minimum and bills compute and storage as you use them.                                                   | [Neon plans](https://neon.com/docs/introduction/plans)                               |
| Supabase     | The Free plan is $0 (the project pauses after a week with no use). Pro starts at $25 per month.                                                                                                               | [Supabase pricing](https://supabase.com/pricing)                                     |
| Resend       | Free is $0 for 3,000 emails a month, and at most 100 a day. Pro is $20 per month for 50,000 emails.                                                                                                           | [Resend pricing](https://resend.com/pricing)                                         |

A small organization that stays inside the Neon (or Supabase) and Resend free allowances pays the Workers minimum, about **$5 a month**. R2 stays inside its free allowance until the stored PDFs and the writes add up past the numbers above. If email outgrows the free plan, add $20. If the database moves to Supabase Pro, add $25. A busy month with Resend Pro and a paid database is roughly **$50 a month** before any overage, not counting the domain you already have.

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

- The Workers Paid plan on the Cloudflare account that already has `saa-coop.org`.
- A Neon or Supabase Postgres database.
- A Resend API key, and a domain you can verify in Resend for the address the site sends from.
- Node.js 24, to run the migrations and the build on your own machine.

`wrangler.jsonc` already names the Worker `signudoc`, the route `sign.saa-coop.org`, the R2 bucket `signudoc-documents` (binding `DOCUMENTS`), and the Hyperdrive binding `HYPERDRIVE`. The Hyperdrive `id` in that file is a placeholder. Replace it in step 4. Do not put secret values in the file.

`REQUIRE_SETUP_TOKEN` is `1`. The setup page stays closed until `SETUP_TOKEN` is set. A deploy that forgets the secret refuses setup instead of letting the first visitor become the administrator.

## 1. Workers Paid

In the Cloudflare dashboard, turn on [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/). The $5 minimum is billed to the account.

## 2. Postgres

Create an empty database on [Neon](https://neon.com) or [Supabase](https://supabase.com). Pick the region closest to where the people using the site are. Hyperdrive connects to it from Cloudflare's network.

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
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put CRON_SECRET
```

| Secret               | Required              | What it is                                                                                                                                                 |
| -------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SETUP_TOKEN`        | Yes                   | The setup page asks for it. Generate one with `openssl rand -hex 32`.                                                                                      |
| `BETTER_AUTH_SECRET` | Yes                   | At least 32 characters (`openssl rand -hex 32`). Signs sessions, two-step keys, and the key that seals PDFs. `STRICT_SECRETS=1` refuses to run without it. |
| `RESEND_API_KEY`     | Yes                   | From Resend. Leave `EMAIL_DRIVER` unset so mail goes through Resend.                                                                                       |
| `CRON_SECRET`        | Yes                   | `STRICT_SECRETS=1` refuses the daily jobs without it. The scheduled handler sends it as a bearer token. `openssl rand -hex 32`.                            |
| `SEAL_P12_BASE64`    | No                    | Base64 of a PKCS#12 file from a certificate authority, if finished PDFs must be sealed with that certificate.                                              |
| `SEAL_P12_PASSWORD`  | Only with the PKCS#12 | The password for that file.                                                                                                                                |

Without `SEAL_P12_BASE64`, the install makes its own key and certificate on first use and stores them encrypted in the database with `BETTER_AUTH_SECRET`. Keep that secret stable after people have signed. Changing it signs everyone out and starts a new seal key. PDFs sealed before still verify under the old certificate.

`npx wrangler secret put` creates a new Worker version and deploys it. Set the secrets before you send the first real document, and expect a deploy when you set each one. See [Workers secrets](https://developers.cloudflare.com/workers/configuration/secrets/).

## 7. Resend

In Resend, verify the domain you send from (for example a subdomain of `saa-coop.org`). Add the DNS records Resend shows you. They are ordinary records on the same zone. Until the domain verifies, Resend only delivers to the address on the Resend account itself.

You can leave the sender empty for the first test and send a document to that address. Then set the sender under Settings, Organization.

## 8. Deploy

```bash
npm run cf:deploy
```

That copies the PDF fonts into the static assets, builds the Worker, and deploys it. The route `sign.saa-coop.org` is a custom domain on the zone `saa-coop.org`. Cloudflare creates the DNS record when the deploy attaches the domain. `workers.dev` is off, so the site is not also published on a `workers.dev` hostname.

Open `https://sign.saa-coop.org`. It redirects to `/setup`. The page asks for `SETUP_TOKEN`. A wrong token is refused. After setup, the first account is the administrator.

## Daily jobs

Three cron triggers match the Vercel schedule:

| When (UTC) | Route                     |
| ---------- | ------------------------- |
| 08:00      | `/api/internal/backup`    |
| 09:00      | `/api/internal/retention` |
| 09:30      | `/api/internal/webhooks`  |

The Worker calls each route with `Authorization: Bearer` and `CRON_SECRET`. Retention deletes old drafts and sends reminders. Webhooks retries deliveries that are due. Backup answers `not_configured` unless `BACKUP_BLOB_READ_WRITE_TOKEN` is set, because that job copies into a second Vercel Blob store. On Cloudflare, take backups from Neon or Supabase (their point-in-time restore) and, if you need the PDFs as well, from R2.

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

`EMAIL_DRIVER=capture` in `.dev.vars` writes messages to `.data/outbox` when the disk is writable, and also to the local R2 bucket under `_email_capture/`, because a Worker has no durable disk. Do not set `EMAIL_DRIVER=capture` on the deployed Worker. Production capture is refused unless the public URL is localhost.

## What stays the same

- `STORAGE_DRIVER=local` still stores files on disk. `STORAGE_DRIVER=blob` still uses Vercel Blob. Tests and the Vercel install use those.
- Email is still Resend. There is no other provider.
- Vercel deploy (`vercel.json`) is unchanged.

import { attachDatabasePool } from "@vercel/functions";
import pg, {
  Pool,
  type PoolClient,
  type QueryResult,
  type QueryResultRow,
} from "pg";

import { readCloudflareBindings } from "../cloudflare/bindings.ts";
import { getEnv } from "../utils/env.ts";
import { requireConfigValue } from "../services/service-config.ts";

declare global {
  var __signudocPgPool: Pool | undefined;
  var __signudocDbEpoch: number | undefined;
}

// Parse bigint values into numbers because this app stores timestamps and counts
// that are already modeled as numbers throughout the codebase.
pg.types.setTypeParser(20, (value) => Number.parseInt(value, 10));

let cachedPool: Pool | null = null;
let cloudflarePool: { epoch: number; pool: Pool } | null = null;

export type DbExecutor = Pick<Pool, "query"> | Pick<PoolClient, "query">;
export type DbPool = Pool;

// On Cloudflare each request gets its own pool. A socket opened for one
// request cannot be used by the next: the runtime hangs that request.
// cloudflare/worker.js bumps __signudocDbEpoch so the next request opens
// a new pool instead of borrowing the previous one.
export function getDb(): Pool {
  if (process.env.CLOUDFLARE === "1") {
    // cloudflare/worker.js bumps this at the start of every request. A pool
    // from an earlier request still owns its sockets, and using one of those
    // sockets on the next request hangs.
    const epoch = globalThis.__signudocDbEpoch ?? 0;

    if (
      !cloudflarePool ||
      cloudflarePool.epoch !== epoch ||
      cloudflarePool.pool.ending
    ) {
      cloudflarePool = { epoch, pool: createPool() };
    }

    return cloudflarePool.pool;
  }

  if (cachedPool) {
    return cachedPool;
  }

  if (globalThis.__signudocPgPool) {
    cachedPool = globalThis.__signudocPgPool;
    return cachedPool;
  }

  cachedPool = createPool();
  return cachedPool;
}

function createPool(): Pool {
  const isOnVercel = process.env.VERCEL === "1";
  // Hyperdrive pools the connections to Postgres. The string it gives the
  // Worker is used as-is: TLS stops at Hyperdrive, so it must not be
  // rewritten to verify-full. Away from Cloudflare the app uses DATABASE_URL.
  const hyperdriveConnectionString =
    process.env.CLOUDFLARE === "1"
      ? readCloudflareBindings()?.hyperdriveConnectionString
      : undefined;

  if (process.env.CLOUDFLARE === "1" && !hyperdriveConnectionString) {
    throw new Error(
      "The HYPERDRIVE binding has no connection string. Set its id in wrangler.jsonc. For local preview, set localConnectionString there too.",
    );
  }

  const pool = new Pool({
    application_name: "signudoc",
    connectionString:
      hyperdriveConnectionString ??
      requireConfigValue("database", "DATABASE_URL", getEnv().databaseUrl),
    connectionTimeoutMillis: 10_000,
    // A Vercel function instance is suspended between requests, so idle
    // connections are released quickly there instead of being left to die.
    // Hyperdrive is the pool in front of Postgres, so the Worker keeps only
    // a few connections and drops idle ones before an isolate is frozen.
    idleTimeoutMillis:
      isOnVercel || hyperdriveConnectionString ? 1_000 : 30_000,
    max: hyperdriveConnectionString
      ? 5
      : process.env.NODE_ENV === "production"
        ? 10
        : 5,
  });

  pool.on("error", (error) => {
    console.error("[db] Postgres pool error", error);
  });

  if (isOnVercel) {
    // Keeps the instance alive just long enough to close idle connections
    // before it is suspended, so they do not pile up on the database.
    attachDatabasePool(pool);
  }

  if (process.env.CLOUDFLARE !== "1" && process.env.NODE_ENV !== "production") {
    globalThis.__signudocPgPool = pool;
  }

  return pool;
}

/**
 * Makes getDb() return this pool from now on, for tests that need the code
 * under test to use a pool of their own. Returns the pool it replaces.
 */
export function replaceDbPoolForTests(pool: Pool): Pool | null {
  const replaced = cachedPool;

  cachedPool = pool;
  globalThis.__signudocPgPool = pool;

  return replaced;
}

// Work to do once a transaction has committed, such as writing a log line
// about a row it inserted: a line about a row that was rolled back would
// describe something that never happened.
const commitCallbacks = new WeakMap<object, (() => void)[]>();

/**
 * Runs `callback` once the transaction `database` belongs to has committed,
 * or at once when `database` is not inside one. Dropped on rollback.
 */
export function afterCommit(database: DbExecutor, callback: () => void): void {
  const pending = commitCallbacks.get(database);

  if (pending) {
    pending.push(callback);
    return;
  }

  callback();
}

export async function withTransaction<T>(
  run: (client: PoolClient) => Promise<T>,
  pool: Pool = getDb(),
): Promise<T> {
  const client = await pool.connect();
  const pending: (() => void)[] = [];

  commitCallbacks.set(client, pending);

  try {
    await client.query("BEGIN");
    const result = await run(client);
    await client.query("COMMIT");
    commitCallbacks.delete(client);

    for (const callback of pending) {
      try {
        callback();
      } catch (error) {
        console.error("[db] A step after commit failed:", error);
      }
    }

    return result;
  } catch (error) {
    commitCallbacks.delete(client);
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function queryOne<T extends QueryResultRow>(
  db: DbExecutor,
  text: string,
  values: readonly unknown[] = [],
): Promise<T | null> {
  const result: QueryResult<T> = await db.query(text, values as unknown[]);
  return result.rows[0] ?? null;
}

export async function queryMany<T extends QueryResultRow>(
  db: DbExecutor,
  text: string,
  values: readonly unknown[] = [],
): Promise<T[]> {
  const result: QueryResult<T> = await db.query(text, values as unknown[]);
  return result.rows;
}

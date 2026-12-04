import { getCloudflareContext } from "@opennextjs/cloudflare";

import type { EnvSource } from "../utils/env.ts";

// What this app reads from the Worker bindings. Kept as the fields we use
// so the rest of the code does not depend on generated Worker types.
// wrangler types regenerates the full interface in worker-configuration.d.ts.

export type R2ObjectMeta = {
  etag?: string;
  httpEtag?: string;
  httpMetadata?: { contentType?: string };
  size?: number;
};

export type R2StoredObject = R2ObjectMeta & {
  arrayBuffer?: () => Promise<ArrayBuffer>;
  body?: ReadableStream<Uint8Array>;
};

export type CloudflareEmailAddress = string | { email: string; name: string };

/** The part of the Email Service binding this app sends with. */
export type CloudflareEmailClient = {
  send(message: {
    attachments?: Array<{
      content: string | ArrayBuffer | ArrayBufferView;
      disposition: "attachment" | "inline";
      filename: string;
      type: string;
    }>;
    from: CloudflareEmailAddress;
    html?: string;
    replyTo?: CloudflareEmailAddress;
    subject: string;
    text?: string;
    to: CloudflareEmailAddress | CloudflareEmailAddress[];
  }): Promise<{ messageId: string }>;
};

export type R2BucketClient = {
  delete(key: string): Promise<void>;
  get(key: string): Promise<R2StoredObject | null>;
  head(key: string): Promise<R2ObjectMeta | null>;
  put(
    key: string,
    value: Uint8Array | ArrayBuffer | string,
    options?: {
      httpMetadata?: { contentType?: string };
      onlyIf?: Headers;
    },
  ): Promise<R2ObjectMeta | null>;
};

type AssetFetcher = {
  fetch(input: Request | string): Promise<Response>;
};

type HyperdriveBinding = {
  connectionString?: string;
};

type RuntimeEnv = {
  ASSETS?: AssetFetcher;
  DOCUMENTS?: R2BucketClient;
  EMAIL?: CloudflareEmailClient;
  HYPERDRIVE?: HyperdriveBinding;
};

type WaitUntil = (promise: Promise<unknown>) => void;

export type CloudflareBindings = {
  assets?: AssetFetcher;
  documents?: R2BucketClient;
  email?: CloudflareEmailClient;
  hyperdriveConnectionString?: string;
  waitUntil?: WaitUntil;
};

/** True on the Cloudflare deployment. Wrangler sets CLOUDFLARE=1. */
export function isCloudflareRuntime(env: EnvSource = process.env): boolean {
  return env.CLOUDFLARE?.trim() === "1";
}

/**
 * Bindings for the request in progress. Undefined away from Cloudflare, and
 * when this call is not inside a request (a build, a test, a script).
 */
export function readCloudflareBindings(
  env: EnvSource = process.env,
): CloudflareBindings | undefined {
  if (!isCloudflareRuntime(env)) {
    return undefined;
  }

  try {
    const { ctx, env: workerEnv } = getCloudflareContext();
    const runtime = workerEnv as RuntimeEnv;
    const connectionString = runtime.HYPERDRIVE?.connectionString?.trim();

    return {
      assets: runtime.ASSETS,
      documents: runtime.DOCUMENTS,
      email: runtime.EMAIL,
      hyperdriveConnectionString:
        connectionString && connectionString.length > 0
          ? connectionString
          : undefined,
      // Called as a method so the execution context stays the receiver.
      waitUntil: (promise) => {
        ctx.waitUntil(promise);
      },
    };
  } catch (error) {
    console.error(
      "[cloudflare] Worker bindings are not available on this call.",
      error,
    );

    return undefined;
  }
}

/**
 * Keeps `work` alive after the response. On Cloudflare that is ctx.waitUntil;
 * on Vercel it is the functions helper; anywhere else the promise just runs.
 */
export function scheduleBackgroundWork(
  work: Promise<unknown>,
  waitUntil: (promise: Promise<unknown>) => void,
): void {
  const bindings = readCloudflareBindings();

  if (bindings?.waitUntil) {
    bindings.waitUntil(work);
    return;
  }

  if (isCloudflareRuntime()) {
    void work.catch((error) => {
      console.error("[cloudflare] Background work failed.", error);
    });
    return;
  }

  waitUntil(work);
}

import type { EnvSource } from "../../utils/env.ts";
import {
  type R2BucketClient,
  readCloudflareBindings,
} from "../../cloudflare/bindings.ts";
import {
  normalizeStorageKey,
  type StorageObjectHead,
  StorageObjectNotFoundError,
  type StorageService,
} from "./types.ts";

// Document storage on Cloudflare R2, through the DOCUMENTS binding.
// Nothing in the bucket is public: reads go through the app, which checks
// who is asking first. Selected with STORAGE_DRIVER=r2, and by itself when
// CLOUDFLARE=1 and no driver is set.

const R2_BUCKET_NAME = "r2";

type CreateR2StorageServiceOptions = {
  /** A bucket, or a stand-in with the same methods. Tests pass their own. */
  bucket?: R2BucketClient;
  env?: EnvSource;
};

function resolveBucket(bucket: R2BucketClient | undefined): R2BucketClient {
  const resolved = bucket ?? readCloudflareBindings()?.documents;

  if (!resolved) {
    throw new Error(
      'STORAGE_DRIVER=r2 needs the DOCUMENTS R2 binding. Add it under r2_buckets in wrangler.jsonc (binding "DOCUMENTS") and deploy again.',
    );
  }

  return resolved;
}

async function bytesOf(object: {
  arrayBuffer?: () => Promise<ArrayBuffer>;
  body?: ReadableStream<Uint8Array>;
}): Promise<Uint8Array> {
  if (object.arrayBuffer) {
    return new Uint8Array(await object.arrayBuffer());
  }

  if (!object.body) {
    throw new Error("The stored object has no body.");
  }

  return new Uint8Array(await new Response(object.body).arrayBuffer());
}

export function createR2StorageService({
  bucket,
}: CreateR2StorageServiceOptions = {}): StorageService {
  const resolved = resolveBucket(bucket);

  async function headObject(key: string): Promise<StorageObjectHead> {
    const normalizedKey = normalizeStorageKey(key);
    const metadata = await resolved.head(normalizedKey);

    if (!metadata) {
      return {
        bucketName: R2_BUCKET_NAME,
        exists: false,
        key: normalizedKey,
      };
    }

    return {
      bucketName: R2_BUCKET_NAME,
      contentLength: metadata.size,
      contentType: metadata.httpMetadata?.contentType,
      etag: metadata.httpEtag ?? metadata.etag,
      exists: true,
      key: normalizedKey,
    };
  }

  return {
    async deleteObject(key) {
      await resolved.delete(normalizeStorageKey(key));
    },
    async getObject(key) {
      const normalizedKey = normalizeStorageKey(key);
      const object = await resolved.get(normalizedKey);

      if (!object) {
        throw new StorageObjectNotFoundError(normalizedKey);
      }

      const body = await bytesOf(object);

      return {
        body,
        bucketName: R2_BUCKET_NAME,
        contentLength: object.size ?? body.byteLength,
        contentType: object.httpMetadata?.contentType,
        etag: object.httpEtag ?? object.etag,
        key: normalizedKey,
      };
    },
    async getObjectStream(key) {
      const normalizedKey = normalizeStorageKey(key);
      const object = await resolved.get(normalizedKey);

      if (!object?.body) {
        throw new StorageObjectNotFoundError(normalizedKey);
      }

      return {
        bucketName: R2_BUCKET_NAME,
        contentLength: object.size,
        contentType: object.httpMetadata?.contentType,
        key: normalizedKey,
        stream: object.body,
      };
    },
    headObject,
    async putObject(input) {
      const normalizedKey = normalizeStorageKey(input.key);
      // If-None-Match: * stores the object only when the key is empty.
      // R2 returns null instead of replacing what is already there, so two
      // writers that arrive together keep exactly one object.
      const stored = await resolved.put(normalizedKey, input.body, {
        httpMetadata: { contentType: input.contentType },
        onlyIf: input.keepExisting
          ? new Headers({ "if-none-match": "*" })
          : undefined,
      });

      if (input.keepExisting && stored === null) {
        const existing = await resolved.head(normalizedKey);

        if (!existing) {
          throw new Error(
            `R2 refused to store ${normalizedKey}, and nothing is there now.`,
          );
        }
      }

      return {
        bucketName: R2_BUCKET_NAME,
        key: normalizedKey,
      };
    },
  };
}

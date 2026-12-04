import assert from "node:assert/strict";
import { test } from "node:test";

import {
  type R2BucketClient,
  type R2ObjectMeta,
  type R2StoredObject,
} from "../../cloudflare/bindings.ts";
import { StorageObjectNotFoundError } from "./types.ts";
import { createR2StorageService } from "./r2.ts";

const KEY = "users/user_1/envelopes/env_1/original.pdf";

function createFakeBucket() {
  const objects = new Map<
    string,
    { body: Uint8Array; contentType?: string; etag: string }
  >();
  let writes = 0;

  const bucket: R2BucketClient = {
    async delete(key) {
      objects.delete(key);
    },
    async get(key) {
      const stored = objects.get(key);

      if (!stored) {
        return null;
      }

      const body = stored.body.slice();

      return {
        arrayBuffer: async () =>
          body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
        body: new Response(body).body ?? undefined,
        httpEtag: stored.etag,
        httpMetadata: { contentType: stored.contentType },
        size: body.byteLength,
      } satisfies R2StoredObject;
    },
    async head(key) {
      const stored = objects.get(key);

      if (!stored) {
        return null;
      }

      return {
        httpEtag: stored.etag,
        httpMetadata: { contentType: stored.contentType },
        size: stored.body.byteLength,
      } satisfies R2ObjectMeta;
    },
    async put(key, value, options) {
      const body =
        typeof value === "string"
          ? new TextEncoder().encode(value)
          : new Uint8Array(value);

      if (options?.onlyIf?.get("if-none-match") === "*" && objects.has(key)) {
        return null;
      }

      writes += 1;
      const etag = `"${String(writes)}"`;

      objects.set(key, {
        body,
        contentType: options?.httpMetadata?.contentType,
        etag,
      });

      return {
        httpEtag: etag,
        httpMetadata: { contentType: options?.httpMetadata?.contentType },
        size: body.byteLength,
      };
    },
  };

  return { bucket, objects };
}

test("an object round-trips through R2 with its content type", async () => {
  const { bucket } = createFakeBucket();
  const storage = createR2StorageService({ bucket });
  const body = new TextEncoder().encode("%PDF-1.7");

  await storage.putObject({
    body,
    contentType: "application/pdf",
    key: KEY,
  });

  const stored = await storage.getObject(KEY);
  const head = await storage.headObject(KEY);

  assert.deepEqual(stored.body, body);
  assert.equal(stored.contentType, "application/pdf");
  assert.equal(stored.bucketName, "r2");
  assert.equal(head.exists, true);
  assert.equal(head.contentLength, body.byteLength);
  assert.equal(head.etag, stored.etag);

  const streamed = await storage.getObjectStream(KEY);
  const streamedBody = new Uint8Array(
    await new Response(streamed.stream).arrayBuffer(),
  );

  assert.deepEqual(streamedBody, body);

  await storage.deleteObject(KEY);

  assert.equal((await storage.headObject(KEY)).exists, false);
  await assert.rejects(storage.getObject(KEY), StorageObjectNotFoundError);
});

test("keepExisting leaves the first object in place", async () => {
  const { bucket, objects } = createFakeBucket();
  const storage = createR2StorageService({ bucket });
  const first = new TextEncoder().encode("first");
  const second = new TextEncoder().encode("second");

  await storage.putObject({
    body: first,
    contentType: "application/pdf",
    keepExisting: true,
    key: KEY,
  });
  await storage.putObject({
    body: second,
    contentType: "text/plain",
    keepExisting: true,
    key: KEY,
  });

  assert.equal(objects.size, 1);
  assert.deepEqual((await storage.getObject(KEY)).body, first);
  assert.equal((await storage.headObject(KEY)).contentType, "application/pdf");
});

test("a later write replaces what is stored", async () => {
  const { bucket } = createFakeBucket();
  const storage = createR2StorageService({ bucket });

  await storage.putObject({
    body: new TextEncoder().encode("first"),
    contentType: "application/pdf",
    key: KEY,
  });
  await storage.putObject({
    body: new TextEncoder().encode("second"),
    contentType: "application/pdf",
    key: KEY,
  });

  assert.deepEqual(
    (await storage.getObject(KEY)).body,
    new TextEncoder().encode("second"),
  );
});

test("keys that could escape their folder are refused", async () => {
  const { bucket } = createFakeBucket();
  const storage = createR2StorageService({ bucket });

  await assert.rejects(storage.getObject("users/../secrets.pdf"));
  await assert.rejects(
    storage.putObject({
      body: new Uint8Array(),
      contentType: "application/pdf",
      key: "",
    }),
  );
});

test("without the DOCUMENTS binding the driver says what is missing", () => {
  assert.throws(() => createR2StorageService({ env: {} }), /DOCUMENTS/);
});

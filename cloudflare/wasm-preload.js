// Workers refuse WebAssembly.compile of raw bytes once a request is running.
// undici and the PDF font subsetter both do that. These modules were compiled
// when the Worker was bundled. compile/instantiate of the same bytes returns
// the module instead of calling the runtime compiler.
//
// The .wasm files and hashes.js are written by scripts/prepare-cloudflare-assets.mjs
// before `wrangler dev` or deploy. They are not committed.

import harfbuzz from "../public/signudoc-fonts/harfbuzz-subset.wasm";
import { wasmHashes } from "./vendor/hashes.js";
import llhttp from "./vendor/llhttp.wasm";
import llhttpSimd from "./vendor/llhttpSimd.wasm";

const modulesByHash = new Map([
  [wasmHashes.harfbuzz, harfbuzz],
  [wasmHashes.llhttp, llhttp],
  [wasmHashes.llhttpSimd, llhttpSimd],
]);

function bytesOf(source) {
  if (source instanceof ArrayBuffer) {
    return new Uint8Array(source);
  }

  if (ArrayBuffer.isView(source)) {
    return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  }

  return null;
}

async function sha256(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);

  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

const compile = WebAssembly.compile.bind(WebAssembly);
const instantiate = WebAssembly.instantiate.bind(WebAssembly);

async function compiledModule(source) {
  const bytes = bytesOf(source);

  if (!bytes) {
    return null;
  }

  return modulesByHash.get(await sha256(bytes)) ?? null;
}

WebAssembly.compile = async (source) => {
  const known = await compiledModule(source);

  return known ?? compile(source);
};

WebAssembly.instantiate = async (source, imports) => {
  if (source instanceof WebAssembly.Module) {
    return instantiate(source, imports);
  }

  const known = await compiledModule(source);

  if (!known) {
    return instantiate(source, imports);
  }

  return instantiate(known, imports);
};

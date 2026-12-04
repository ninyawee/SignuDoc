import fs from "node:fs/promises";

import { readCloudflareBindings } from "./bindings.ts";

// Fonts and the HarfBuzz subsetter are read from disk on Node and Vercel
// (next.config.ts copies them into the function). A Worker has no project
// directory, and the CJK font is about 14 MB, so the Cloudflare build
// serves those files as static assets instead of putting them in the
// Worker script. See scripts/prepare-cloudflare-assets.mjs.

/**
 * Reads a file that ships with the app. `diskPath` is the path on Node.
 * `assetPath` is the absolute path on the Workers static assets binding.
 */
export async function readPackagedFile(
  diskPath: string,
  assetPath: string,
): Promise<Uint8Array> {
  if (process.env.CLOUDFLARE === "1") {
    return readCloudflareAsset(assetPath);
  }

  // Ignored so a path computed at run time does not pull the whole project
  // into the server bundle. The files themselves are listed in
  // outputFileTracingIncludes for the Node and Vercel builds.
  const buffer = await fs.readFile(/*turbopackIgnore: true*/ diskPath);

  return new Uint8Array(buffer);
}

async function readCloudflareAsset(assetPath: string): Promise<Uint8Array> {
  const assets = readCloudflareBindings()?.assets;

  if (!assets) {
    throw new Error(
      `The file ${assetPath} is not available. The Cloudflare build serves it from static assets.`,
    );
  }

  const response = await assets.fetch(
    new Request(`http://assets.local${assetPath}`),
  );

  if (!response.ok) {
    throw new Error(
      `The file ${assetPath} could not be read from static assets (${String(response.status)}).`,
    );
  }

  return new Uint8Array(await response.arrayBuffer());
}

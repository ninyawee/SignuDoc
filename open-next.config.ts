import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// Pages are rendered per request, so the Next.js data cache is left on
// OpenNext's default. Documents go in the DOCUMENTS R2 bucket, not in a
// cache bucket.
export default defineCloudflareConfig();

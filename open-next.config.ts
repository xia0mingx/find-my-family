import { defineCloudflareConfig } from "@opennextjs/cloudflare";

/**
 * Cloudflare Workers adapter config.
 *
 * Deliberately minimal: no incremental cache, no tag cache, no queue. Nothing
 * in this app is statically regenerated — the map, feed, and places are all
 * live Supabase reads from the client — so an ISR cache would add moving parts
 * without caching anything real.
 */
export default defineCloudflareConfig();

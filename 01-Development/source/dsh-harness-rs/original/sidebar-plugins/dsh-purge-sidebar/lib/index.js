/**
 * dsh-purge-sidebar — Node half.
 *
 * This package is a browser-side contribution: the left-sidebar navigation
 * entry and the full-width console panel both live in `lib/client.js`. The
 * Node half exists only so the package appears as an ordinary Loader row in
 * the profile plugin tree (the client module graph is built from enabled
 * Loader entries), so its `apply` deliberately does nothing.
 *
 * Keeping the Node half empty is what makes the plugin durable: no host
 * internals are patched, no services are re-provided, and no files outside the
 * package are touched. The panel talks to dsh-purge over its public HTTP
 * routes (`/dsh-purge/status`, `/dsh-purge/apply`, `/dsh-purge/revert`).
 *
 * @module dsh-purge-sidebar
 */

/** Loader-visible no-op body; every contribution is in the browser half. */
export function apply() {}

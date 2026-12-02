/**
 * Demo mode entry point.
 *
 * A build with `VITE_DEMO_MODE=true` serves a fully interactive catalog with no
 * backend: 15 seeded books, a signed-in reader with shelves, a community review
 * feed, and rating/shelf/review writes that persist to `localStorage`.
 *
 * Wiring is one line per store singleton:
 *
 * ```ts
 * export const catalogStore = createCatalogStore(
 *   demoModeEnabled ? { gateway: demoCatalogGateway() } : {}
 * );
 * ```
 *
 * Every factory is lazy and memoised, so a production build that leaves the flag
 * off never touches the fixtures or the demo database.
 */
import { createDemoDatabase, resetDemoDatabase, type DemoDatabase } from '$lib/demo/database';
import {
  DemoAuthGateway,
  DemoCatalogGateway,
  DemoReviewGateway,
  DemoShelfGateway
} from '$lib/demo/gateways';
import type { CatalogGateway } from '$lib/data/catalog-gateway';
import type { ShelfGateway } from '$lib/data/shelf-gateway';
import type { ReviewGateway } from '$lib/data/review-gateway';
import type { AuthGateway } from '$lib/state/auth.svelte';

export { demoModeEnabled, resolveDemoMode, type DemoEnvSource } from '$lib/demo/config';
export { DEMO_STORAGE_KEY, DEMO_BOOKS, DEMO_READER } from '$lib/demo/seed';

let database: DemoDatabase | null = null;
let authGateway: DemoAuthGateway | null = null;
let catalogGateway: DemoCatalogGateway | null = null;
let shelfGateway: DemoShelfGateway | null = null;
let reviewGateway: DemoReviewGateway | null = null;

function db(): DemoDatabase {
  database ??= createDemoDatabase();
  return database;
}

function auth(): DemoAuthGateway {
  authGateway ??= new DemoAuthGateway(db());
  return authGateway;
}

export function demoAuthGateway(): AuthGateway {
  return auth();
}

export function demoCatalogGateway(): CatalogGateway {
  catalogGateway ??= new DemoCatalogGateway(db());
  return catalogGateway;
}

export function demoShelfGateway(): ShelfGateway {
  shelfGateway ??= new DemoShelfGateway(db());
  return shelfGateway;
}

export function demoReviewGateway(): ReviewGateway {
  // The review gateway needs the acting uid for ownership checks and vote rows,
  // so it reads through the same auth session the UI is bound to.
  reviewGateway ??= new DemoReviewGateway(db(), { currentUserId: () => auth().currentUserId() });
  return reviewGateway;
}

/**
 * Discards every stored demo change and reloads onto fresh fixtures.
 *
 * The stores cache their reads, so a reset that only swapped the database would
 * leave stale rows on screen; a reload is both simpler and honest about what the
 * reader is about to see.
 */
export function resetDemoData(): void {
  resetDemoDatabase();
  if (typeof window !== 'undefined') window.location.reload();
}

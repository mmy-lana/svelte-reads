/**
 * Wiring suite for demo mode.
 *
 * The gateways are covered directly by `gateways.test.ts`; what this file checks
 * is the seam that makes a frontend-only deploy work at all — that flipping
 * `VITE_DEMO_MODE` really does route the rune stores at the demo database, and
 * that leaving it off keeps the production wiring untouched.
 *
 * The stores are exercised through their real classes (not mocks) so the
 * contract under test is the same one the routes use: discovery shelves, the
 * search feed, the shelf tabs, and profile bootstrap.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveDemoMode } from '$lib/demo/config';
import { demoCatalogGateway, demoAuthGateway, demoShelfGateway } from '$lib/demo';
import { DEMO_READER } from '$lib/demo/seed';
import { createAuthStore } from '$lib/state/auth.svelte';
import { createSearchStore } from '$lib/state/search.svelte';
import { createShelfStore } from '$lib/state/shelf.svelte';

const demoUser = {
  uid: DEMO_READER.uid,
  email: DEMO_READER.email,
  displayName: DEMO_READER.displayName,
  photoURL: DEMO_READER.photoURL
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('resolveDemoMode', () => {
  it('accepts the documented on values', () => {
    for (const value of ['true', 'TRUE', ' 1 ', 'yes', 'on']) {
      expect(resolveDemoMode({ VITE_DEMO_MODE: value }), value).toBe(true);
    }
  });

  it('treats everything else as off', () => {
    for (const value of [undefined, '', 'false', '0', 'no', 'off', 'production']) {
      expect(resolveDemoMode({ VITE_DEMO_MODE: value }), String(value)).toBe(false);
    }
  });

  it('is off for the default (unstubbed) environment', async () => {
    const { demoModeEnabled } = await import('$lib/demo/config');
    expect(demoModeEnabled).toBe(false);
  });
});

describe('demo store wiring', () => {
  it('loads the seeded discovery shelves when the flag is on', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    vi.resetModules();

    const { catalogStore } = await import('$lib/state/catalog.svelte');
    await catalogStore.loadDiscovery();

    const titles = catalogStore.sections.flatMap((section) => section.books.map((book) => book.title));
    expect(titles.length).toBeGreaterThan(0);
    expect(catalogStore.discoveryError).toBeNull();
    // Every section is ordered by its own field, so the first section is the
    // most-rated title in the fixtures.
    expect(catalogStore.sections[0]?.books[0]?.ratingsCount).toBeGreaterThan(0);
  });

  it('serves the search feed from the demo catalog', async () => {
    const store = createSearchStore({ gateway: demoCatalogGateway(), debounceMs: 0, pageSize: 5 });
    store.setQuery('dune');
    await store.search();

    expect(store.results.map((book) => book.title)).toContain('Dune');
    expect(store.error).toBeNull();
  });

  it('fills every shelf tab for the demo reader', async () => {
    const store = createShelfStore({
      gateway: demoShelfGateway(),
      currentUser: () => demoUser
    });

    await store.loadShelves({ refresh: true });

    expect(store.error).toBeNull();
    expect(store.list.length).toBeGreaterThanOrEqual(10);
    for (const status of ['want-to-read', 'currently-reading', 'read', 'did-not-finish'] as const) {
      expect(store.counts[status], status).toBeGreaterThan(0);
    }
    expect(store.counts.all).toBe(store.list.length);
  });

  it('signs the demo reader in and loads their profile', async () => {
    const store = createAuthStore({
      gateway: demoAuthGateway(),
      shouldObserve: () => true
    });

    await store.init();
    await store.whenReady();

    expect(store.status).toBe('authenticated');
    expect(store.user?.uid).toBe(DEMO_READER.uid);
    expect(store.profile?.displayName).toBe(DEMO_READER.displayName);
    expect(store.profile?.readingGoal.targetBooks).toBeGreaterThan(0);
  });
});

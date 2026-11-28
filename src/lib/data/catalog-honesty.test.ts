/**
 * Catalog-honesty trace (audit §14 closure): API vs fixtures + disclosure.
 *
 * Locks the provenance chain the audit asked to trace:
 *
 *  1. every production surface reads catalog data through the gateway (API);
 *     the deterministic fixtures live only behind tests and the dev galleries;
 *  2. the discovery shelves' community framing ("most rated", "leaderboard",
 *     "recently published") is backed by the exact API sort each shelf runs —
 *     the labels describe what the query really orders by;
 *  3. the one surface that renders fixture data (the dev molecule gallery) is
 *     dev-gated to 404 in builds and labels its content as sample data.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { CatalogStore } from '$lib/state/catalog.svelte';
import { FakeCatalogGateway } from '$lib/testing/fakes';
import DevMoleculesGallery from '../../routes/dev/molecules/+page.svelte';

const srcRoot = fileURLToPath(new URL('../..', import.meta.url));

/** Production sources: routes and lib, minus tests and the fixture library. */
function collectProductionSources(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'testing') continue;
      collectProductionSources(full, files);
    } else if (/\.(ts|svelte)$/.test(entry.name) && !entry.name.endsWith('.test.ts')) {
      files.push(full);
    }
  }
  return files;
}

describe('catalog data provenance (API vs fixtures)', () => {
  it('never imports test fixtures into a production surface', () => {
    const offenders = collectProductionSources(srcRoot).filter((file) =>
      readFileSync(file, 'utf8').includes('$lib/testing/')
    );
    expect(offenders).toEqual([]);
  });

  it('orders each discovery shelf by the metric its label promises', async () => {
    const gateway = new FakeCatalogGateway();
    const store = new CatalogStore({ gateway });
    await store.loadDiscovery();

    // "Most rated across the community this season." → raw rating volume.
    expect(gateway.queries[0]).toMatchObject({ sortBy: 'ratingsCount', sortDirection: 'desc' });
    expect(store.sections[0].title).toBe('Trending Now');

    // "Top of the leaderboard once review volume is accounted for." → the
    // Bayesian score, which is exactly the volume-adjusted ranking.
    expect(gateway.queries[1]).toMatchObject({ sortBy: 'bayesianRating', sortDirection: 'desc' });
    expect(store.sections[1].title).toBe('Highest Rated');

    // "Recently published editions worth a look." → publication recency.
    expect(gateway.queries[2]).toMatchObject({ sortBy: 'publishedDate', sortDirection: 'desc' });
    expect(store.sections[2].title).toBe('Fresh Arrivals');
  });
});

describe('fixture disclosure on the dev gallery', () => {
  const atomGate = join(srcRoot, 'routes', 'dev', 'atoms', '+page.server.ts');
  const moleculeGate = join(srcRoot, 'routes', 'dev', 'molecules', '+page.server.ts');

  it('keeps both dev galleries out of production builds', () => {
    for (const gate of [atomGate, moleculeGate]) {
      const source = readFileSync(gate, 'utf8');
      expect(source).toContain('if (!dev)');
      expect(source).toContain('error(404');
    }
  });

  it('labels the rendered fixture data as sample content', () => {
    const { body } = render(DevMoleculesGallery, { props: {} });
    expect(body).toContain('data-sample-label');
    expect(body).toContain('Sample data');
    expect(body).toContain('not live catalog content');
  });
});

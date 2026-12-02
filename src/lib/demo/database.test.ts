/**
 * Persistence suite for the demo database.
 *
 * A demo visitor's shelves and ratings are expected to survive a reload, and that
 * promise rests entirely on `localStorage`. These cases pin the two ways it can
 * quietly fail: a stored snapshot that no longer validates (a fixture edit, an
 * older schema) must reseed instead of hydrating half a database, and a storage
 * implementation that throws must not break the session.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDemoDatabase, persistDemoDatabase, resetDemoDatabase } from '$lib/demo/database';
import { DemoCatalogGateway, DemoShelfGateway } from '$lib/demo/gateways';
import { DEMO_READER, DEMO_SCHEMA_VERSION, DEMO_SHELVES, DEMO_STORAGE_KEY } from '$lib/demo/seed';
import { createShelfRecord } from '$lib/utils/shelf-state-machine';
import type { Book } from '$lib/types/domain';

const NOW = new Date('2026-03-01T12:00:00.000Z');

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
    key: (index: number) => [...map.keys()][index] ?? null,
    get length() {
      return map.size;
    }
  };
}

let storage: ReturnType<typeof memoryStorage>;

beforeEach(() => {
  storage = memoryStorage();
  vi.stubGlobal('window', { localStorage: storage });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('demo database persistence', () => {
  it('seeds the fixtures when storage is empty', () => {
    const database = createDemoDatabase(NOW);
    expect(database.books.size).toBeGreaterThanOrEqual(10);
    expect(database.shelves.size).toBe(DEMO_SHELVES.length);
    expect(database.user.uid).toBe(DEMO_READER.uid);
  });

  it('carries a shelf write into the next session', async () => {
    const first = createDemoDatabase(NOW);
    const gateway = new DemoShelfGateway(first);
    const book = [...first.books.values()].find(
      (candidate) => !first.shelves.has(`${DEMO_READER.uid}_${candidate.id}`)
    ) as Book;

    const record = createShelfRecord({
      userId: DEMO_READER.uid,
      book,
      status: 'want-to-read',
      clock: { now: () => NOW.toISOString() }
    });

    await gateway.writeShelf(record);

    const second = createDemoDatabase(NOW);
    expect(second.shelves.get(record.id)?.bookId).toBe(book.id);
  });

  it('carries a rating change into the next session', async () => {
    const first = createDemoDatabase(NOW);
    const gateway = new DemoShelfGateway(first);
    const row = [...first.shelves.values()].find((candidate) => candidate.status === 'read')!;
    const book = first.books.get(row.bookId)!;

    const result = await gateway.commitRating({
      record: { ...row, rating: 2 },
      previousRating: row.rating,
      newRating: 2
    });

    const second = createDemoDatabase(NOW);
    expect(second.books.get(book.id)?.averageRating).toBe(result.aggregates.averageRating);
    expect(second.shelves.get(row.id)?.rating).toBe(2);
  });

  it('ignores an unreadable snapshot and reseeds', () => {
    storage.setItem(DEMO_STORAGE_KEY, '{ this is not json');
    const database = createDemoDatabase(NOW);
    expect(database.books.size).toBeGreaterThanOrEqual(10);
    expect(database.shelves.size).toBe(DEMO_SHELVES.length);
  });

  it('ignores a snapshot written by an older schema version', async () => {
    const seeded = createDemoDatabase(NOW);
    persistDemoDatabase(seeded);

    const stored = JSON.parse(storage.getItem(DEMO_STORAGE_KEY) ?? '{}');
    storage.setItem(DEMO_STORAGE_KEY, JSON.stringify({ ...stored, version: DEMO_SCHEMA_VERSION - 1 }));

    const database = createDemoDatabase(NOW);
    expect(database.shelves.size).toBe(DEMO_SHELVES.length);
  });

  it('discards a snapshot holding a document the schemas reject', async () => {
    const seeded = createDemoDatabase(NOW);
    persistDemoDatabase(seeded);

    const stored = JSON.parse(storage.getItem(DEMO_STORAGE_KEY) ?? '{}');
    const tampered = {
      ...stored,
      books: [...stored.books, { ...stored.books[0], id: 'broken', isbn13: 'not-an-isbn' }]
    };
    storage.setItem(DEMO_STORAGE_KEY, JSON.stringify(tampered));

    const database = createDemoDatabase(NOW);
    expect(database.books.has('broken')).toBe(false);
    expect(database.books.size).toBeGreaterThanOrEqual(10);
  });

  it('clears stored changes on reset', async () => {
    const seeded = createDemoDatabase(NOW);
    const gateway = new DemoShelfGateway(seeded);
    const book = [...seeded.books.values()].find(
      (candidate) => !seeded.shelves.has(`${DEMO_READER.uid}_${candidate.id}`)
    ) as Book;

    await gateway.writeShelf(
      createShelfRecord({
        userId: DEMO_READER.uid,
        book,
        status: 'want-to-read',
        clock: { now: () => NOW.toISOString() }
      })
    );
    expect(storage.getItem(DEMO_STORAGE_KEY)).not.toBeNull();

    const reset = resetDemoDatabase(NOW);
    expect(storage.getItem(DEMO_STORAGE_KEY)).toBeNull();
    expect(reset.shelves.size).toBe(DEMO_SHELVES.length);
  });

  it('keeps working when storage throws', async () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {
          throw new Error('blocked');
        },
        removeItem: () => {
          throw new Error('blocked');
        }
      }
    });

    const database = createDemoDatabase(NOW);
    expect(database.books.size).toBeGreaterThanOrEqual(10);

    const gateway = new DemoCatalogGateway(database);
    const page = await gateway.listBooks({ sortBy: 'title', sortDirection: 'asc', pageSize: 5 });
    expect(page.items.length).toBe(5);
  });
});

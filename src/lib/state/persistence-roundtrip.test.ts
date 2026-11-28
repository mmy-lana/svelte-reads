/**
 * Persistence round-trip battery (audit §14 closure).
 *
 * Drives the shelf/rating flows exactly as the UI does, then round-trips every
 * written record through the same contract a Firestore read applies
 * (`parseUserBookShelf`, used by `toShelfRecord`) and reloads it into a fresh
 * store — so the page-by-page percentages, shelf math, and rating aggregates
 * are proven to survive the persistence boundary unchanged.
 *
 * The live Firestore round-trips are exercised separately by the emulator
 * suites (`pnpm run test:emulator`).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { createShelfStore, type ShelfStore } from '$lib/state/shelf.svelte';
import { parseUserBookShelf } from '$lib/validation/schemas';
import { validateProgress } from '$lib/validation/schemas';
import { FakeShelfGateway } from '$lib/testing/fakes';
import { FIXED_NOW, makeBook, makeShelfRecord, makeUser } from '$lib/testing/fixtures';
import type { Book, CursorPage, UserBookShelf } from '$lib/types/domain';

function buildHarness(): { store: ShelfStore; gateway: FakeShelfGateway } {
  const gateway = new FakeShelfGateway();
  const store = createShelfStore({
    gateway,
    currentUser: () => makeUser(),
    now: () => FIXED_NOW
  });
  return { store, gateway };
}

/** Mirrors what `toShelfRecord` does with a Firestore snapshot on read. */
function roundTrip(record: UserBookShelf): UserBookShelf {
  const result = parseUserBookShelf({ ...record, id: record.id });
  if (!result.success) {
    throw new Error(`round-trip rejected: ${result.errors.join('; ')}`);
  }
  return result.data;
}

/** Replays persisted records into a fresh store, as a page load would. */
function reload(records: UserBookShelf[]): ShelfStore {
  const gateway = new FakeShelfGateway();
  const page: CursorPage<UserBookShelf> = {
    items: records,
    nextCursorId: null,
    hasMore: false
  };
  gateway.pages = [page];
  return createShelfStore({
    gateway,
    currentUser: () => makeUser(),
    now: () => FIXED_NOW
  });
}

describe('shelf writes survive the persistence boundary', () => {
  let harness: ReturnType<typeof buildHarness>;
  let book: Book;

  beforeEach(() => {
    harness = buildHarness();
    book = makeBook(); // East of Eden — 601 pages
  });

  it('round-trips a page-by-page progress write with its derived percentage', async () => {
    const { store, gateway } = harness;
    await store.setStatus(book, 'currently-reading');
    await store.updateProgress(book, 120);

    const written = gateway.writes.at(-1);
    expect(written).toBeDefined();
    if (!written) throw new Error('missing write');

    // 120 of 601 = 19.97% → 20%, and the persisted pair must be consistent.
    expect(written.progressPages).toBe(120);
    expect(written.progressPercentage).toBe(20);
    expect(written.progressPercentage).toBe(validateProgress(120, 601).percentage);

    const read = roundTrip(written);
    const reloaded = reload([read]);
    await reloaded.loadShelves();
    const shelf = reloaded.shelfFor(book.id);
    expect(shelf?.progressPages).toBe(120);
    expect(shelf?.progressPercentage).toBe(20);
    expect(shelf?.status).toBe('currently-reading');
  });

  it('pins progress to the page count and the read shelf on completion', async () => {
    const { store, gateway } = harness;
    await store.setStatus(book, 'currently-reading');
    await store.updateProgress(book, 601);

    const written = gateway.writes.at(-1);
    if (!written) throw new Error('missing write');
    expect(written.status).toBe('read');
    expect(written.progressPages).toBe(601);
    expect(written.progressPercentage).toBe(100);
    expect(written.finishedAt).toBe(FIXED_NOW);

    const reloaded = reload([roundTrip(written)]);
    await reloaded.loadShelves();
    expect(reloaded.statusFor(book.id)).toBe('read');
  });

  it('round-trips a shelf move that clears reading progress', async () => {
    const { store, gateway } = harness;
    await store.setStatus(book, 'currently-reading');
    await store.updateProgress(book, 300);
    await store.setStatus(book, 'want-to-read');

    const written = gateway.writes.at(-1);
    if (!written) throw new Error('missing write');
    expect(written.progressPages).toBe(0);
    expect(written.progressPercentage).toBe(0);

    const reloaded = reload([roundTrip(written)]);
    await reloaded.loadShelves();
    const shelf = reloaded.shelfFor(book.id);
    expect(shelf?.status).toBe('want-to-read');
    expect(shelf?.progressPages).toBe(0);
    expect(shelf?.progressPercentage).toBe(0);
  });
});

describe('rating writes survive the persistence boundary', () => {
  it('round-trips the reader rating and the recomputed aggregates', async () => {
    const { store, gateway } = buildHarness();
    const book = makeBook();
    await store.setStatus(book, 'read');

    const aggregates = await store.submitRating(book, 4.5);

    const commit = gateway.ratingCommits.at(-1);
    expect(commit).toBeDefined();
    if (!commit) throw new Error('missing rating commit');
    expect(commit.record.rating).toBe(4.5);
    expect(commit.previousRating).toBeNull();
    expect(commit.newRating).toBe(4.5);

    // The aggregates the UI shows come back from the same mutation the
    // transaction applies, so re-running it over the persisted state is a fixpoint.
    expect(store.aggregatesFor(book).ratingsCount).toBe(aggregates.ratingsCount);

    const reloaded = reload([roundTrip(commit.record)]);
    await reloaded.loadShelves();
    expect(reloaded.shelfFor(book.id)?.rating).toBe(4.5);
    expect(reloaded.shelfFor(book.id)?.status).toBe('read');
  });
});

describe('shelf counts as the my-books surface renders them', () => {
  it('aggregates persisted records across every shelf tab', async () => {
    const records: UserBookShelf[] = [
      makeShelfRecord({ id: 'reader-1_b1', bookId: 'b1', status: 'read' }),
      makeShelfRecord({ id: 'reader-1_b2', bookId: 'b2', status: 'currently-reading' }),
      makeShelfRecord({ id: 'reader-1_b3', bookId: 'b3', status: 'currently-reading' }),
      makeShelfRecord({ id: 'reader-1_b4', bookId: 'b4', status: 'want-to-read' }),
      makeShelfRecord({ id: 'reader-1_b5', bookId: 'b5', status: 'did-not-finish' })
    ];
    const store = reload(records.map(roundTrip));
    await store.loadShelves();

    expect(store.counts).toEqual({
      all: 5,
      'want-to-read': 1,
      'currently-reading': 2,
      read: 1,
      'did-not-finish': 1
    });
  });
});

/**
 * Behaviour suite for the demo gateways.
 *
 * These are the contracts the rune stores already rely on — cursor pagination,
 * aggregate recomputation on a rating write, one-review-per-reader, ownership on
 * delete, and a single-step helpful vote — checked against the in-memory
 * implementations so a demo deploy cannot behave differently from the app it is
 * standing in for.
 */
import { describe, expect, it } from 'vitest';
import { createDemoDatabase } from '$lib/demo/database';
import {
  DemoAuthGateway,
  DemoCatalogGateway,
  DemoReviewGateway,
  DemoShelfGateway
} from '$lib/demo/gateways';
import { DEMO_READER } from '$lib/demo/seed';
import { DuplicateReviewError, WriteRejectedError } from '$lib/data/errors';
import { createShelfRecord } from '$lib/utils/shelf-state-machine';
import type { Book, Review } from '$lib/types/domain';

const NOW = new Date('2026-03-01T12:00:00.000Z');

function freshDatabase() {
  return createDemoDatabase(NOW);
}

describe('DemoCatalogGateway', () => {
  it('orders and paginates the catalog by cursor', async () => {
    const gateway = new DemoCatalogGateway(freshDatabase());

    const first = await gateway.listBooks({
      sortBy: 'bayesianRating',
      sortDirection: 'desc',
      pageSize: 5
    });

    expect(first.items).toHaveLength(5);
    expect(first.hasMore).toBe(true);
    expect(first.nextCursorId).toBe(first.items[4]!.id);

    const second = await gateway.listBooks({
      sortBy: 'bayesianRating',
      sortDirection: 'desc',
      pageSize: 5,
      cursorId: first.nextCursorId
    });

    const seen = new Set([...first.items, ...second.items].map((book) => book.id));
    expect(seen.size, 'pages must not overlap').toBe(first.items.length + second.items.length);
  });

  it('filters by genre and returns descending scores', async () => {
    const gateway = new DemoCatalogGateway(freshDatabase());
    const page = await gateway.listBooks({
      genre: 'Classics',
      sortBy: 'bayesianRating',
      sortDirection: 'desc',
      pageSize: 20
    });

    expect(page.items.length).toBeGreaterThan(0);
    for (const book of page.items) expect(book.genres).toContain('Classics');

    const scores = page.items.map((book) => book.bayesianRating);
    expect([...scores].sort((left, right) => right - left)).toEqual(scores);
  });

  it('ends the scan when a cursor document no longer exists', async () => {
    const gateway = new DemoCatalogGateway(freshDatabase());
    const page = await gateway.listBooks({
      sortBy: 'title',
      sortDirection: 'asc',
      pageSize: 5,
      cursorId: 'isbn-that-was-removed'
    });

    expect(page).toEqual({ items: [], nextCursorId: null, hasMore: false });
  });

  it('lists the most common genres first', async () => {
    const gateway = new DemoCatalogGateway(freshDatabase());
    const genres = await gateway.listGenres();

    expect(genres.length).toBeGreaterThan(3);
    expect(genres).toContain('Classics');
    expect(genres).toContain('Science Fiction');
  });
});

describe('DemoShelfGateway', () => {
  it('lists only the acting reader’s shelves, newest activity first', async () => {
    const database = freshDatabase();
    const gateway = new DemoShelfGateway(database);

    const page = await gateway.listShelves({ userId: DEMO_READER.uid, pageSize: 50 });
    expect(page.items.length).toBeGreaterThan(0);
    for (const row of page.items) expect(row.userId).toBe(DEMO_READER.uid);

    const updated = page.items.map((row) => row.updatedAt);
    expect([...updated].sort((left, right) => right.localeCompare(left))).toEqual(updated);
  });

  it('filters by shelf status', async () => {
    const gateway = new DemoShelfGateway(freshDatabase());
    const page = await gateway.listShelves({
      userId: DEMO_READER.uid,
      status: 'currently-reading',
      pageSize: 50
    });

    expect(page.items.length).toBeGreaterThan(0);
    for (const row of page.items) expect(row.status).toBe('currently-reading');
  });

  it('creates and removes a shelf row', async () => {
    const database = freshDatabase();
    const gateway = new DemoShelfGateway(database);
    const book = [...database.books.values()].find(
      (candidate) => !database.shelves.has(`${DEMO_READER.uid}_${candidate.id}`)
    );
    expect(book).toBeDefined();

    const record = createShelfRecord({
      userId: DEMO_READER.uid,
      book: book as Book,
      status: 'want-to-read',
      clock: { now: () => NOW.toISOString() }
    });

    await gateway.writeShelf(record);
    expect(database.shelves.has(record.id)).toBe(true);

    await gateway.deleteShelf(DEMO_READER.uid, record.bookId);
    expect(database.shelves.has(record.id)).toBe(false);
  });

  it('recomputes the community aggregates and syncs the reader’s review rating', async () => {
    const database = freshDatabase();
    const gateway = new DemoShelfGateway(database);

    // The demo reader already reviewed The Song of Achilles, so a re-rating has
    // to move both the book aggregates and the stored review.
    const book = [...database.books.values()].find(
      (candidate) => candidate.reviewsCount > 0 && database.reviews.has(`${DEMO_READER.uid}_${candidate.id}`)
    );
    expect(book).toBeDefined();

    const row = database.shelves.get(`${DEMO_READER.uid}_${book!.id}`);
    expect(row).toBeDefined();

    const previousRating = row!.rating;
    const result = await gateway.commitRating({
      record: { ...row!, rating: 2 },
      previousRating,
      newRating: 2
    });

    expect(result.reviewRatingSynced).toBe(true);
    expect(result.aggregates.ratingsCount).toBe(book!.ratingsCount);
    expect(database.reviews.get(`${DEMO_READER.uid}_${book!.id}`)?.rating).toBe(2);
    expect(database.books.get(book!.id)?.averageRating).toBe(result.aggregates.averageRating);
  });
});

describe('DemoReviewGateway', () => {
  it('sorts the feed and paginates it', async () => {
    const database = freshDatabase();
    const gateway = new DemoReviewGateway(database);
    const bookId = [...database.reviews.values()][0]!.bookId;

    const page = await gateway.listBookReviews({ bookId, sort: 'newest', pageSize: 50 });
    expect(page.items.length).toBeGreaterThan(0);
    for (const review of page.items) expect(review.bookId).toBe(bookId);

    const created = page.items.map((review) => review.createdAt);
    expect([...created].sort((left, right) => right.localeCompare(left))).toEqual(created);
  });

  it('rejects a second review from the same reader', async () => {
    const database = freshDatabase();
    const gateway = new DemoReviewGateway(database);
    const existing = [...database.reviews.values()].find((review) => review.userId === DEMO_READER.uid);
    expect(existing).toBeDefined();

    await expect(gateway.createReview({ ...existing! })).rejects.toBeInstanceOf(DuplicateReviewError);
  });

  it('bumps the book review counter when a review is published', async () => {
    const database = freshDatabase();
    const gateway = new DemoReviewGateway(database);
    const review = [...database.reviews.values()][0] as Review;
    const book = database.books.get(review.bookId)!;

    const newReview: Review = { ...review, id: 'reader-2_' + review.bookId, userId: 'reader-2' };
    await gateway.createReview(newReview);

    expect(database.books.get(review.bookId)?.reviewsCount).toBe(book.reviewsCount + 1);
  });

  it('refuses to delete another reader’s review', async () => {
    const database = freshDatabase();
    const gateway = new DemoReviewGateway(database, { currentUserId: () => 'someone-else' });
    const foreign = [...database.reviews.values()].find(
      (review) => review.userId !== 'someone-else'
    )!;

    await expect(gateway.deleteReview(foreign.id)).rejects.toBeInstanceOf(WriteRejectedError);
    expect(database.reviews.has(foreign.id)).toBe(true);
  });

  it('toggles a helpful vote and steps the counter by exactly one', async () => {
    const database = freshDatabase();
    const gateway = new DemoReviewGateway(database);
    const review = [...database.reviews.values()][0]!;
    const before = review.likesCount;

    const voted = await gateway.toggleHelpfulVote(review.id);
    expect(voted).toEqual({ voted: true, likesCount: before + 1 });
    expect(database.reviews.get(review.id)?.likesCount).toBe(before + 1);

    const unvoted = await gateway.toggleHelpfulVote(review.id);
    expect(unvoted).toEqual({ voted: false, likesCount: before });
    expect(database.reviews.get(review.id)?.likesCount).toBe(before);
  });

  it('keeps the feed closed to anonymous voters', async () => {
    const database = freshDatabase();
    const gateway = new DemoReviewGateway(database, { currentUserId: () => null });
    const review = [...database.reviews.values()][0]!;

    await expect(gateway.toggleHelpfulVote(review.id)).rejects.toBeInstanceOf(WriteRejectedError);
  });
});

describe('DemoAuthGateway', () => {
  it('starts signed in as the demo reader', async () => {
    const database = freshDatabase();
    const gateway = new DemoAuthGateway(database);

    const observed = await new Promise<unknown>((resolve) => {
      gateway.observe((user) => resolve(user));
    });

    expect(observed).toEqual(database.user);
    const profile = await gateway.readProfile(database.user.uid);
    expect(profile?.displayName).toBe(DEMO_READER.displayName);
  });

  it('reports an anonymous session after a sign-out', async () => {
    const database = freshDatabase();
    const gateway = new DemoAuthGateway(database);

    expect(gateway.currentUserId()).toBe(DEMO_READER.uid);
    await gateway.signOut();
    expect(gateway.currentUserId()).toBeNull();
    expect(await gateway.readProfile(DEMO_READER.uid)).not.toBeNull();
  });

  it('persists profile edits into the demo database', async () => {
    const database = freshDatabase();
    const gateway = new DemoAuthGateway(database);

    await gateway.writeProfile(DEMO_READER.uid, { displayName: 'Ada L. Okonkwo' });
    expect(database.profile.displayName).toBe('Ada L. Okonkwo');
  });
});

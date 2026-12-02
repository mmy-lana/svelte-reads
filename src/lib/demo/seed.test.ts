/**
 * Fixture integrity suite for the demo catalog.
 *
 * The demo serves documents through the same interfaces the Firestore gateway
 * serves, so anything the real read path would reject with `DataIntegrityError`
 * (an invalid ISBN checksum, a sparse histogram, a rating off the half-star grid,
 * a shelf row whose progress percentage disagrees with its page count) must fail
 * here instead of surfacing as a broken screen in a demo deploy.
 */
import { describe, expect, it } from 'vitest';
import { buildDemoSnapshot, DEMO_BOOKS, DEMO_READER, DEMO_REVIEWS, DEMO_SHELVES } from '$lib/demo/seed';
import {
  isValidIsbn13,
  parseBook,
  parseReview,
  parseUserBookShelf,
  parseUserProfile
} from '$lib/validation/schemas';
import { totalRatings } from '$lib/utils/ratings';
import { validateShelfProgressRecord } from '$lib/validation/schemas';

const NOW = new Date('2026-03-01T12:00:00.000Z');
const snapshot = buildDemoSnapshot(NOW);

describe('demo seed catalog', () => {
  it('provides 10 to 15 titles with valid ISBN-13 checksums', () => {
    expect(DEMO_BOOKS.length).toBeGreaterThanOrEqual(10);
    expect(DEMO_BOOKS.length).toBeLessThanOrEqual(15);

    for (const book of DEMO_BOOKS) {
      expect(isValidIsbn13(book.isbn13), `${book.title} (${book.isbn13})`).toBe(true);
      expect(totalRatings(book.baseline)).toBeGreaterThan(0);
    }
  });

  it('materialises every book as a schema-valid document', () => {
    expect(snapshot.books).toHaveLength(DEMO_BOOKS.length);

    for (const book of snapshot.books) {
      const result = parseBook(book);
      expect(result.success, result.success ? '' : `${book.title}: ${result.errors.join('; ')}`).toBe(
        true
      );
      expect(book.ratingsCount).toBeGreaterThan(0);
      expect(book.bayesianRating).toBeGreaterThan(0);
      expect(book.bayesianRating).toBeLessThanOrEqual(5);
    }
  });

  it('keeps the review count on each book equal to its seeded reviews', () => {
    for (const book of snapshot.books) {
      const expected = DEMO_REVIEWS.filter((review) => review.isbn13 === book.id).length;
      expect(book.reviewsCount, book.title).toBe(expected);
    }
  });

  it('materialises every review as a schema-valid document', () => {
    expect(snapshot.reviews).toHaveLength(DEMO_REVIEWS.length);

    for (const review of snapshot.reviews) {
      const result = parseReview(review);
      expect(result.success, result.success ? '' : `${review.title}: ${result.errors.join('; ')}`).toBe(
        true
      );
    }
  });

  it('never seeds two reviews by the same reader for one book', () => {
    const keys = snapshot.reviews.map((review) => review.id);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('gives every book at least one review so no detail feed is empty', () => {
    for (const book of snapshot.books) {
      const count = snapshot.reviews.filter((review) => review.bookId === book.id).length;
      expect(count, book.title).toBeGreaterThan(0);
    }
  });
});

describe('demo seed reader', () => {
  it('materialises the profile as a schema-valid document', () => {
    const result = parseUserProfile(snapshot.profile);
    expect(result.success, result.success ? '' : result.errors.join('; ')).toBe(true);
    expect(snapshot.profile.uid).toBe(DEMO_READER.uid);
    expect(snapshot.profile.displayName).toBe(DEMO_READER.displayName);
  });

  it('counts the reader’s stats from the seeded shelves', () => {
    const readRows = snapshot.shelves.filter((row) => row.status === 'read');
    expect(snapshot.profile.stats.booksReadCount).toBe(readRows.length);
    expect(snapshot.profile.stats.pagesReadTotal).toBe(
      readRows.reduce((total, row) => total + row.bookPageCount, 0)
    );
    expect(snapshot.profile.readingGoal.completedBooks).toBe(readRows.length);
    expect(snapshot.profile.readingGoal.year).toBe(NOW.getUTCFullYear());
  });

  it('materialises every shelf row as a schema-valid document', () => {
    expect(snapshot.shelves).toHaveLength(DEMO_SHELVES.length);

    for (const row of snapshot.shelves) {
      const parsed = parseUserBookShelf(row);
      expect(parsed.success, parsed.success ? '' : `${row.bookTitle}: ${parsed.errors.join('; ')}`).toBe(
        true
      );

      const progress = validateShelfProgressRecord(row);
      expect(progress.success, progress.success ? '' : progress.errors.join('; ')).toBe(true);
      expect(row.userId).toBe(DEMO_READER.uid);
    }
  });

  it('spreads rows across all four shelves so every tab has content', () => {
    const statuses = new Set(snapshot.shelves.map((row) => row.status));
    expect(statuses).toEqual(new Set(['read', 'currently-reading', 'want-to-read', 'did-not-finish']));
  });

  it('keeps the reader’s own ratings aligned with their reviews', () => {
    const ownReviews = snapshot.reviews.filter((review) => review.userId === DEMO_READER.uid);
    expect(ownReviews.length).toBeGreaterThan(0);

    for (const review of ownReviews) {
      const row = snapshot.shelves.find((candidate) => candidate.bookId === review.bookId);
      expect(row, `no shelf row for ${review.bookTitle}`).toBeDefined();
      expect(row?.rating, `${review.bookTitle} rating`).toBe(review.rating);
    }
  });

  it('includes the reader’s own ratings in the community aggregate', () => {
    // The seed folds each community review into the histogram, so a book the
    // demo reader rated must have at least one more rating than its baseline.
    for (const review of snapshot.reviews) {
      const seed = DEMO_BOOKS.find((book) => book.isbn13 === review.bookId);
      const book = snapshot.books.find((candidate) => candidate.id === review.bookId);
      expect(seed && book).toBeTruthy();
      expect(book!.ratingsCount).toBeGreaterThan(totalRatings(seed!.baseline));
    }
  });
});

/**
 * In-memory gateways for frontend-only demo deployments.
 *
 * Each class here implements the exact interface the application already depends
 * on — `CatalogGateway`, `ShelfGateway`, `ReviewGateway`, `AuthGateway` — against
 * the demo database instead of Firestore. That is the whole reason the stores,
 * components, and routes need no demo-specific branches: the rune stores were
 * already built around injectable gateways, so swapping the implementation is
 * the entire integration.
 *
 * The behaviour mirrors the Firestore path where the UI can observe it:
 *   - cursor pagination, including the "cursor document no longer exists" case
 *     that must end the scan rather than restart it (CONC-02);
 *   - rating writes recompute the community aggregates with the same pure
 *     `applyRatingMutation` the real transaction uses, and sync the reader's own
 *     review rating;
 *   - one review per reader per book, enforced by the deterministic compound id;
 *   - ownership checks on review deletion and a single-step helpful-vote toggle.
 */
import { DEFAULT_CATALOG_PAGE_SIZE, type CatalogGateway, type CatalogQuery } from '$lib/data/catalog-gateway';
import {
  DEFAULT_SHELF_PAGE_SIZE,
  shelfIdFor,
  type RatingCommitInput,
  type RatingCommitResult,
  type ShelfGateway,
  type ShelfListQuery
} from '$lib/data/shelf-gateway';
import {
  type HelpfulVoteResult,
  type ReviewGateway,
  type ReviewListQuery,
  type ReviewUpdateInput
} from '$lib/data/review-gateway';
import { BookNotFoundError, DuplicateReviewError, WriteRejectedError } from '$lib/data/errors';
import { applyRatingMutation } from '$lib/utils/ratings';
import { persistDemoDatabase, type DemoDatabase } from '$lib/demo/database';
import type { AuthGateway, AuthUser } from '$lib/state/auth.svelte';
import type {
  Book,
  BookRatingAggregates,
  BookSortField,
  CursorPage,
  Review,
  ReviewSortOption,
  SortDirection,
  UserBookShelf,
  UserProfile
} from '$lib/types/domain';

function aggregatesOf(book: Book): BookRatingAggregates {
  return {
    ratingDistribution: book.ratingDistribution,
    averageRating: book.averageRating,
    ratingsCount: book.ratingsCount,
    bayesianRating: book.bayesianRating
  };
}

function compareBooks(field: BookSortField, direction: SortDirection) {
  const sign = direction === 'asc' ? 1 : -1;

  return (left: Book, right: Book): number => {
    let primary = 0;
    switch (field) {
      case 'title':
        primary = left.title.localeCompare(right.title);
        break;
      case 'publishedDate':
        primary = left.publishedDate.localeCompare(right.publishedDate);
        break;
      case 'ratingsCount':
        primary = left.ratingsCount - right.ratingsCount;
        break;
      case 'bayesianRating':
        primary = left.bayesianRating - right.bayesianRating;
        break;
    }
    if (primary !== 0) return primary * sign;
    // The id tiebreak keeps the order total, so a cursor can never skip or
    // repeat a row whose sort field is tied with its neighbour.
    return left.id.localeCompare(right.id);
  };
}

function compareReviews(sort: ReviewSortOption) {
  return (left: Review, right: Review): number => {
    if (sort === 'most-helpful') {
      const byLikes = right.likesCount - left.likesCount;
      if (byLikes !== 0) return byLikes;
    } else if (sort === 'highest-rated') {
      const byRating = right.rating - left.rating;
      if (byRating !== 0) return byRating;
    }
    const byDate = right.createdAt.localeCompare(left.createdAt);
    return byDate !== 0 ? byDate : left.id.localeCompare(right.id);
  };
}

/**
 * Slices one cursor page out of an ordered list.
 *
 * A cursor that is no longer present ends the scan with an exhausted page,
 * matching `FirestoreCatalogGateway`: dropping the constraint would silently
 * restart pagination at page one.
 */
function pageOf<T extends { id: string }>(
  ordered: readonly T[],
  cursorId: string | null | undefined,
  pageSize: number
): CursorPage<T> {
  let start = 0;

  if (cursorId) {
    const index = ordered.findIndex((item) => item.id === cursorId);
    if (index < 0) return { items: [], nextCursorId: null, hasMore: false };
    start = index + 1;
  }

  const items = ordered.slice(start, start + pageSize);
  const hasMore = start + items.length < ordered.length;
  const last = items[items.length - 1];

  return {
    items,
    hasMore,
    nextCursorId: hasMore && last ? last.id : null
  };
}

/** Catalog reads over the demo database. */
export class DemoCatalogGateway implements CatalogGateway {
  #db: DemoDatabase;

  constructor(database: DemoDatabase) {
    this.#db = database;
  }

  async listBooks(input: CatalogQuery): Promise<CursorPage<Book>> {
    const pageSize = input.pageSize ?? DEFAULT_CATALOG_PAGE_SIZE;
    const candidates = [...this.#db.books.values()].filter(
      (book) => !input.genre || book.genres.includes(input.genre)
    );

    candidates.sort(compareBooks(input.sortBy, input.sortDirection));
    return pageOf(candidates, input.cursorId, pageSize);
  }

  async getBook(bookId: string): Promise<Book | null> {
    return this.#db.books.get(bookId) ?? null;
  }

  async listGenres(limit = 24): Promise<string[]> {
    const counts = new Map<string, number>();

    for (const book of this.#db.books.values()) {
      for (const genre of book.genres) {
        if (genre.length === 0) continue;
        counts.set(genre, (counts.get(genre) ?? 0) + 1);
      }
    }

    return [...counts.entries()]
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
      .slice(0, limit)
      .map(([genre]) => genre);
  }
}

/** Shelf and rating writes over the demo database. */
export class DemoShelfGateway implements ShelfGateway {
  #db: DemoDatabase;

  constructor(database: DemoDatabase) {
    this.#db = database;
  }

  async listShelves(input: ShelfListQuery): Promise<CursorPage<UserBookShelf>> {
    const pageSize = input.pageSize ?? DEFAULT_SHELF_PAGE_SIZE;
    const rows = [...this.#db.shelves.values()]
      .filter((row) => row.userId === input.userId)
      .filter((row) => !input.status || input.status === 'all' || row.status === input.status)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id));

    return pageOf(rows, input.cursorId, pageSize);
  }

  async writeShelf(record: UserBookShelf): Promise<void> {
    this.#db.shelves.set(record.id, record);
    persistDemoDatabase(this.#db);
  }

  async deleteShelf(userId: string, bookId: string): Promise<void> {
    if (this.#db.shelves.delete(shelfIdFor(userId, bookId))) {
      persistDemoDatabase(this.#db);
    }
  }

  async commitRating(input: RatingCommitInput): Promise<RatingCommitResult> {
    const book = this.#db.books.get(input.record.bookId);
    if (!book) throw new BookNotFoundError(input.record.bookId);

    const aggregates = applyRatingMutation(aggregatesOf(book), input.previousRating, input.newRating);

    this.#db.books.set(book.id, { ...book, ...aggregates, updatedAt: input.record.updatedAt });
    this.#db.shelves.set(input.record.id, input.record);

    // The review shares the shelf's compound id, so a rating change keeps the
    // reader's written review in step — the same denormalisation the Firestore
    // transaction performs.
    const review = this.#db.reviews.get(input.record.id);
    const reviewRatingSynced = review !== undefined && review.rating !== input.newRating;
    if (review && reviewRatingSynced) {
      this.#db.reviews.set(review.id, {
        ...review,
        rating: input.newRating,
        updatedAt: input.record.updatedAt
      });
    }

    persistDemoDatabase(this.#db);
    return { aggregates, reviewRatingSynced };
  }
}

/** Review reads, writes, and engagement over the demo database. */
export class DemoReviewGateway implements ReviewGateway {
  #db: DemoDatabase;
  #currentUserId: () => string | null;

  constructor(database: DemoDatabase, options: { currentUserId?: () => string | null } = {}) {
    this.#db = database;
    this.#currentUserId = options.currentUserId ?? (() => database.user.uid);
  }

  async listBookReviews(input: ReviewListQuery): Promise<CursorPage<Review>> {
    const pageSize = input.pageSize ?? 10;
    const reviews = [...this.#db.reviews.values()]
      .filter((review) => review.bookId === input.bookId)
      .sort(compareReviews(input.sort ?? 'newest'));

    return pageOf(reviews, input.cursorId, pageSize);
  }

  async getReview(reviewId: string): Promise<Review | null> {
    return this.#db.reviews.get(reviewId) ?? null;
  }

  async createReview(review: Review): Promise<void> {
    if (this.#db.reviews.has(review.id)) throw new DuplicateReviewError(review.bookId);

    this.#db.reviews.set(review.id, review);

    const book = this.#db.books.get(review.bookId);
    if (book) {
      this.#db.books.set(book.id, {
        ...book,
        reviewsCount: book.reviewsCount + 1,
        updatedAt: review.updatedAt
      });
    }

    persistDemoDatabase(this.#db);
  }

  async updateReview(input: ReviewUpdateInput): Promise<void> {
    const review = this.#db.reviews.get(input.reviewId);
    if (!review) {
      throw new WriteRejectedError(
        'That review is no longer available to edit.',
        'not-found'
      );
    }

    this.#db.reviews.set(review.id, {
      ...review,
      rating: input.rating,
      title: input.title,
      content: input.content,
      containsSpoilers: input.containsSpoilers,
      updatedAt: input.updatedAt
    });

    persistDemoDatabase(this.#db);
  }

  async deleteReview(reviewId: string): Promise<void> {
    const review = this.#db.reviews.get(reviewId);
    if (!review) return;

    const actingUserId = this.#currentUserId();
    if (actingUserId === null || review.userId !== actingUserId) {
      throw new WriteRejectedError('Only the author can delete a review.', 'reviews/not-author');
    }

    this.#db.reviews.delete(reviewId);
    this.#db.likes.delete(reviewId);

    const book = this.#db.books.get(review.bookId);
    if (book) {
      this.#db.books.set(book.id, {
        ...book,
        reviewsCount: Math.max(0, book.reviewsCount - 1)
      });
    }

    persistDemoDatabase(this.#db);
  }

  async toggleHelpfulVote(reviewId: string): Promise<HelpfulVoteResult> {
    const userId = this.#currentUserId();
    if (userId === null) {
      throw new WriteRejectedError('Sign in to vote a review helpful.', 'reviewLikes/signed-out');
    }

    const review = this.#db.reviews.get(reviewId);
    if (!review) {
      throw new WriteRejectedError(
        'That review is no longer available to vote on.',
        'reviews/not-found'
      );
    }

    const voters = this.#db.likes.get(reviewId) ?? new Set<string>();
    const voted = !voters.has(userId);

    if (voted) voters.add(userId);
    else voters.delete(userId);
    this.#db.likes.set(reviewId, voters);

    const likesCount = Math.max(voted ? review.likesCount + 1 : review.likesCount - 1, 0);
    this.#db.reviews.set(reviewId, { ...review, likesCount });

    persistDemoDatabase(this.#db);
    return { voted, likesCount };
  }
}

/**
 * Auth over the demo database.
 *
 * A demo build has no sign-in screen to visit, so the gateway starts signed in as
 * the seeded reader — that is what makes `/my-books` and `/profile` render real
 * content instead of an empty sign-in prompt. Sign-out and sign-in still work so
 * the flows themselves remain demonstrable, and the session is per visit rather
 * than persisted.
 */
export class DemoAuthGateway implements AuthGateway {
  #db: DemoDatabase;
  #listeners = new Set<(user: AuthUser | null) => void>();
  #signedIn = true;

  constructor(database: DemoDatabase) {
    this.#db = database;
  }

  /** The acting reader's uid, or null after a demo sign-out. */
  currentUserId(): string | null {
    return this.#signedIn ? this.#db.user.uid : null;
  }

  observe(listener: (user: AuthUser | null) => void): () => void {
    this.#listeners.add(listener);
    // Firebase emits its first auth event asynchronously; the demo matches that
    // so a store never observes a session in the middle of its own constructor.
    queueMicrotask(() => {
      if (this.#listeners.has(listener)) listener(this.currentUserId() ? this.#db.user : null);
    });

    return () => {
      this.#listeners.delete(listener);
    };
  }

  async readProfile(uid: string): Promise<UserProfile | null> {
    return this.#db.profile.uid === uid ? this.#db.profile : null;
  }

  async createProfile(profile: UserProfile): Promise<void> {
    if (this.#db.profile.uid === profile.uid) return;
    this.#db.profile = profile;
    persistDemoDatabase(this.#db);
  }

  async writeProfile(uid: string, changes: Partial<UserProfile>): Promise<void> {
    if (this.#db.profile.uid !== uid) {
      throw new WriteRejectedError('Your reader profile could not be saved.', 'users/not-found');
    }

    this.#db.profile = { ...this.#db.profile, ...changes };
    persistDemoDatabase(this.#db);
  }

  async signIn(): Promise<void> {
    this.#signedIn = true;
    queueMicrotask(() => this.#emit());
  }

  async signUp(): Promise<void> {
    this.#signedIn = true;
    queueMicrotask(() => this.#emit());
  }

  async signInWithGoogle(): Promise<void> {
    this.#signedIn = true;
    queueMicrotask(() => this.#emit());
  }

  async sendPasswordReset(): Promise<void> {
    // Nothing to send in a demo: the form reports success and moves on.
  }

  async signOut(): Promise<void> {
    this.#signedIn = false;
    queueMicrotask(() => this.#emit());
  }

  #emit(): void {
    const user = this.currentUserId() ? this.#db.user : null;
    for (const listener of this.#listeners) listener(user);
  }
}

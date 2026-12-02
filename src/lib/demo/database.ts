/**
 * In-memory demo database.
 *
 * This is the entire "backend" of a frontend-only deployment: a small mutable
 * store seeded from `$lib/demo/seed` and mirrored to `localStorage` after every
 * write, so a demo visitor's shelves, ratings, and reviews survive a reload
 * without a server.
 *
 * Stored snapshots are re-validated against the same Zod contracts the Firestore
 * read path enforces. A snapshot that fails (an older schema, hand-edited
 * storage, a corrupted write) is discarded and the fixtures are reseeded, which
 * keeps the demo from rendering documents the real app would reject.
 */
import {
  DEMO_SCHEMA_VERSION,
  DEMO_STORAGE_KEY,
  buildDemoSnapshot
} from '$lib/demo/seed';
import {
  parseBook,
  parseReview,
  parseUserBookShelf,
  parseUserProfile
} from '$lib/validation/schemas';
import type { AuthUser } from '$lib/state/auth.svelte';
import type { Book, Review, UserBookShelf, UserProfile } from '$lib/types/domain';

export interface DemoDatabase {
  user: AuthUser;
  profile: UserProfile;
  /** Catalog keyed by book id (the ISBN-13, as in Firestore). */
  books: Map<string, Book>;
  /** Shelf rows keyed by their compound id. */
  shelves: Map<string, UserBookShelf>;
  /** Reviews keyed by their compound id. */
  reviews: Map<string, Review>;
  /** reviewId to the uids that marked it helpful, mirroring `/reviewLikes`. */
  likes: Map<string, Set<string>>;
}

interface StoredSnapshot {
  version: number;
  profile: UserProfile;
  books: Book[];
  shelves: UserBookShelf[];
  reviews: Review[];
  likes: Record<string, string[]>;
}

/** `localStorage`, or null when there is no browser storage to write to. */
function demoStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    const storage = window.localStorage;
    // Safari in private mode exposes the API and throws on write.
    const probe = `${DEMO_STORAGE_KEY}:probe`;
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return storage;
  } catch {
    return null;
  }
}

export function createDemoDatabase(now: Date = new Date()): DemoDatabase {
  const snapshot = buildDemoSnapshot(now);
  const database: DemoDatabase = {
    user: snapshot.user,
    profile: snapshot.profile,
    books: new Map(snapshot.books.map((book) => [book.id, book])),
    shelves: new Map(snapshot.shelves.map((row) => [row.id, row])),
    reviews: new Map(snapshot.reviews.map((review) => [review.id, review])),
    likes: new Map()
  };

  return hydrateDemoDatabase(database) ?? database;
}

/** Overlays any valid stored snapshot onto a freshly seeded database. */
function hydrateDemoDatabase(fresh: DemoDatabase): DemoDatabase | null {
  const storage = demoStorage();
  if (!storage) return null;

  let raw: string | null = null;
  try {
    raw = storage.getItem(DEMO_STORAGE_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  const stored = parsed as Partial<StoredSnapshot> | null;
  if (!stored || stored.version !== DEMO_SCHEMA_VERSION) return null;
  if (!Array.isArray(stored.books) || !Array.isArray(stored.shelves) || !Array.isArray(stored.reviews)) {
    return null;
  }

  const profile = parseUserProfile(stored.profile);
  if (!profile.success) return null;

  const books: Book[] = [];
  for (const candidate of stored.books) {
    const result = parseBook(candidate);
    if (!result.success) return null;
    books.push(result.data);
  }

  const shelves: UserBookShelf[] = [];
  for (const candidate of stored.shelves) {
    const result = parseUserBookShelf(candidate);
    if (!result.success) return null;
    shelves.push(result.data);
  }

  const reviews: Review[] = [];
  for (const candidate of stored.reviews) {
    const result = parseReview(candidate);
    if (!result.success) return null;
    reviews.push(result.data);
  }

  const likes = new Map<string, Set<string>>();
  if (stored.likes && typeof stored.likes === 'object') {
    for (const [reviewId, uids] of Object.entries(stored.likes)) {
      if (Array.isArray(uids)) likes.set(reviewId, new Set(uids.filter((uid) => typeof uid === 'string')));
    }
  }

  return {
    user: fresh.user,
    profile: profile.data,
    books: new Map(books.map((book) => [book.id, book])),
    shelves: new Map(shelves.map((row) => [row.id, row])),
    reviews: new Map(reviews.map((review) => [review.id, review])),
    likes
  };
}

/** Mirrors the database to `localStorage`; failures are non-fatal by design. */
export function persistDemoDatabase(database: DemoDatabase): void {
  const storage = demoStorage();
  if (!storage) return;

  const snapshot: StoredSnapshot = {
    version: DEMO_SCHEMA_VERSION,
    profile: database.profile,
    books: [...database.books.values()],
    shelves: [...database.shelves.values()],
    reviews: [...database.reviews.values()],
    likes: Object.fromEntries(
      [...database.likes.entries()].map(([reviewId, uids]) => [reviewId, [...uids]])
    )
  };

  try {
    storage.setItem(DEMO_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // A full or blocked storage quota must not break the demo session; the
    // in-memory database stays authoritative for the rest of the visit.
  }
}

/**
 * Drops every stored change and reseeds the fixtures.
 *
 * The stores hold their own caches, so a caller that wants a clean slate should
 * reload the page afterwards.
 */
export function resetDemoDatabase(now: Date = new Date()): DemoDatabase {
  const storage = demoStorage();
  try {
    storage?.removeItem(DEMO_STORAGE_KEY);
  } catch {
    // Ignore: reseeding below already produces a clean database.
  }
  return createDemoDatabase(now);
}

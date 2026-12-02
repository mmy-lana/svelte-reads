/**
 * Demo fixtures: 15 catalog titles, one signed-in reader, their shelves, and a
 * community review feed.
 *
 * Everything is derived with the same pure utilities the Firestore pipeline
 * uses — `createShelfRecord`, `transitionShelfState`, `applyRatingMutation`,
 * `bayesianFromDistribution` — so the demo cannot drift from the real data
 * contract: shelf rows carry consistent progress percentages, and the community
 * aggregates on a book already include the demo ratings the seed applies.
 *
 * The result is validated against the Zod document schemas by
 * `seed.test.ts`, which is what keeps a fixture edit from silently producing a
 * document the real read path would reject with `DataIntegrityError`.
 */
import { applyRatingMutation, bayesianFromDistribution, distributionAverage, totalRatings } from '$lib/utils/ratings';
import { createShelfRecord, transitionShelfState } from '$lib/utils/shelf-state-machine';
import type { AuthUser } from '$lib/state/auth.svelte';
import type {
  Book,
  BookRatingAggregates,
  RatingDistribution,
  Review,
  ShelfStatus,
  UserBookShelf,
  UserProfile
} from '$lib/types/domain';

/** `localStorage` key holding the demo reader's changes. */
export const DEMO_STORAGE_KEY = 'svelte-reads:demo:v1';

/**
 * Snapshot schema version.
 *
 * Bumping this discards a stored snapshot and reseeds, so an edited fixture
 * never hydrates into a half-valid demo database after a redeploy.
 */
export const DEMO_SCHEMA_VERSION = 1;

const DAY_MS = 86_400_000;

/** The reader the demo signs in as. */
export const DEMO_READER: AuthUser = {
  uid: 'demo-reader-ada',
  email: 'ada.reads@example.com',
  displayName: 'Ada Okonkwo',
  photoURL: avatarFor('Ada Okonkwo')
};

function avatarFor(name: string): string {
  return `https://api.dicebear.com/9.x/initials/svg?seed=${encodeURIComponent(name)}`;
}

function coverUrl(isbn13: string, size: 'L' | 'M'): string {
  return `https://covers.openlibrary.org/b/isbn/${isbn13}-${size}.jpg`;
}

function isoDaysAgo(now: Date, days: number): string {
  return new Date(now.getTime() - days * DAY_MS).toISOString();
}

export interface DemoBookSeed {
  isbn13: string;
  isbn10: string;
  title: string;
  subtitle: string;
  authors: string[];
  publisher: string;
  publishedDate: string;
  pageCount: number;
  genres: string[];
  description: string;
  /** Curated community baseline, expressed as a star histogram. */
  baseline: RatingDistribution;
}

/** 15 titles spread across the genres the search filters offer. */
export const DEMO_BOOKS: readonly DemoBookSeed[] = [
  {
    isbn13: '9780143127741',
    isbn10: '0143127748',
    title: 'East of Eden',
    subtitle: '',
    authors: ['John Steinbeck'],
    publisher: 'Penguin Classics',
    publishedDate: '2002-06-25',
    pageCount: 601,
    genres: ['Classics', 'Fiction', 'Historical Fiction'],
    description:
      'Two Salinas Valley families retrace the Cain and Abel story across three generations, and the word timshel becomes the hinge of the whole novel.',
    baseline: { 1: 41, 2: 88, 3: 310, 4: 1140, 5: 1820 }
  },
  {
    isbn13: '9780743273565',
    isbn10: '0743273567',
    title: 'The Great Gatsby',
    subtitle: '',
    authors: ['F. Scott Fitzgerald'],
    publisher: 'Scribner',
    publishedDate: '2004-09-30',
    pageCount: 180,
    genres: ['Classics', 'Fiction', 'Literary Fiction'],
    description:
      'A bond salesman drifting through Long Island society watches Jay Gatsby chase a green light across the bay, in prose built on parties and aftermaths.',
    baseline: { 1: 92, 2: 150, 3: 620, 4: 1520, 5: 1380 }
  },
  {
    isbn13: '9780061120084',
    isbn10: '0061120081',
    title: 'To Kill a Mockingbird',
    subtitle: '',
    authors: ['Harper Lee'],
    publisher: 'Harper Perennial Modern Classics',
    publishedDate: '2006-05-23',
    pageCount: 336,
    genres: ['Classics', 'Fiction', 'Historical Fiction'],
    description:
      'Scout Finch narrates a small Alabama town through a trial that exposes its fault lines, with Atticus as the moral centre.',
    baseline: { 1: 38, 2: 74, 3: 280, 4: 880, 5: 1640 }
  },
  {
    isbn13: '9780451524935',
    isbn10: '0451524934',
    title: '1984',
    subtitle: '',
    authors: ['George Orwell'],
    publisher: 'Signet Classics',
    publishedDate: '1961-01-01',
    pageCount: 328,
    genres: ['Classics', 'Science Fiction', 'Dystopian'],
    description:
      'Winston Smith files corrections for a regime that rewrites the past, until the smallest private rebellion becomes a crime the state can smell.',
    baseline: { 1: 66, 2: 120, 3: 460, 4: 1250, 5: 1520 }
  },
  {
    isbn13: '9780141439518',
    isbn10: '0141439513',
    title: 'Pride and Prejudice',
    subtitle: '',
    authors: ['Jane Austen'],
    publisher: 'Penguin Classics',
    publishedDate: '2003-01-30',
    pageCount: 480,
    genres: ['Classics', 'Romance', 'Fiction'],
    description:
      'Elizabeth Bennet and Mr Darcy misread each other in drawing rooms and letters, and every correction lands as comedy and judgement at once.',
    baseline: { 1: 30, 2: 62, 3: 340, 4: 1080, 5: 1490 }
  },
  {
    isbn13: '9780441172719',
    isbn10: '0441172717',
    title: 'Dune',
    subtitle: '',
    authors: ['Frank Herbert'],
    publisher: 'Ace',
    publishedDate: '1990-09-01',
    pageCount: 617,
    genres: ['Science Fiction', 'Fantasy', 'Classics'],
    description:
      'On Arrakis, water is wealth and spice is power; the Atreides fall and Paul rises inside an ecology of prophecy, empire, and sand.',
    baseline: { 1: 48, 2: 110, 3: 420, 4: 1180, 5: 1560 }
  },
  {
    isbn13: '9780525559474',
    isbn10: '0525559477',
    title: 'The Midnight Library',
    subtitle: 'A Novel',
    authors: ['Matt Haig'],
    publisher: 'Viking',
    publishedDate: '2020-09-29',
    pageCount: 304,
    genres: ['Fiction', 'Contemporary', 'Fantasy'],
    description:
      'Between life and death sits a library of the lives Nora Seed could have lived, and each volume costs her something to open.',
    baseline: { 1: 120, 2: 240, 3: 640, 4: 980, 5: 720 }
  },
  {
    isbn13: '9780593318171',
    isbn10: '0593318173',
    title: 'Klara and the Sun',
    subtitle: '',
    authors: ['Kazuo Ishiguro'],
    publisher: 'Knopf',
    publishedDate: '2021-03-02',
    pageCount: 303,
    genres: ['Fiction', 'Science Fiction', 'Literary Fiction'],
    description:
      'An Artificial Friend watches a shop window, then a household, and works out what devotion means when it is manufactured.',
    baseline: { 1: 74, 2: 160, 3: 420, 4: 700, 5: 560 }
  },
  {
    isbn13: '9780593135204',
    isbn10: '0593135200',
    title: 'Project Hail Mary',
    subtitle: '',
    authors: ['Andy Weir'],
    publisher: 'Ballantine Books',
    publishedDate: '2021-05-04',
    pageCount: 476,
    genres: ['Science Fiction', 'Fiction', 'Adventure'],
    description:
      'A lone astronaut wakes with no memory aboard a ship sent to save the sun, and has to rebuild both the mission and himself from first principles.',
    baseline: { 1: 40, 2: 90, 3: 300, 4: 760, 5: 1420 }
  },
  {
    isbn13: '9781501161933',
    isbn10: '1501161938',
    title: 'The Seven Husbands of Evelyn Hugo',
    subtitle: '',
    authors: ['Taylor Jenkins Reid'],
    publisher: 'Atria Books',
    publishedDate: '2017-06-13',
    pageCount: 400,
    genres: ['Fiction', 'Romance', 'Historical Fiction'],
    description:
      'An ageing screen legend finally tells her life story to an unknown journalist, one marriage at a time, and saves the real love story for last.',
    baseline: { 1: 70, 2: 180, 3: 620, 4: 1250, 5: 1340 }
  },
  {
    isbn13: '9780399590504',
    isbn10: '0399590503',
    title: 'Educated',
    subtitle: 'A Memoir',
    authors: ['Tara Westover'],
    publisher: 'Random House',
    publishedDate: '2018-02-20',
    pageCount: 352,
    genres: ['Memoir', 'Non-Fiction', 'Biography'],
    description:
      'A girl kept out of school by survivalist parents teaches herself enough to reach Cambridge, and pays for it in family.',
    baseline: { 1: 36, 2: 80, 3: 300, 4: 820, 5: 1120 }
  },
  {
    isbn13: '9781984822178',
    isbn10: '1984822179',
    title: 'Normal People',
    subtitle: '',
    authors: ['Sally Rooney'],
    publisher: 'Hogarth',
    publishedDate: '2019-04-16',
    pageCount: 288,
    genres: ['Fiction', 'Contemporary', 'Romance'],
    description:
      'Connell and Marianne circle each other through school and university, never quite able to say the thing that would settle it.',
    baseline: { 1: 130, 2: 230, 3: 560, 4: 780, 5: 600 }
  },
  {
    isbn13: '9781635575637',
    isbn10: '1635575637',
    title: 'Piranesi',
    subtitle: '',
    authors: ['Susanna Clarke'],
    publisher: 'Bloomsbury Publishing',
    publishedDate: '2020-09-15',
    pageCount: 245,
    genres: ['Fantasy', 'Fiction', 'Mystery'],
    description:
      "A lone inhabitant catalogues an infinite house of statues and tides, and slowly works out that his careful journal has a hole in it.",
    baseline: { 1: 30, 2: 70, 3: 260, 4: 760, 5: 980 }
  },
  {
    isbn13: '9780062060624',
    isbn10: '0062060627',
    title: 'The Song of Achilles',
    subtitle: '',
    authors: ['Madeline Miller'],
    publisher: 'Ecco',
    publishedDate: '2012-03-06',
    pageCount: 378,
    genres: ['Fantasy', 'Historical Fiction', 'Romance'],
    description:
      'Patroclus tells the Iliad from the edge of the legend, where the prophecy is a countdown and the love story is the whole point.',
    baseline: { 1: 40, 2: 95, 3: 330, 4: 860, 5: 1500 }
  },
  {
    isbn13: '9780735211292',
    isbn10: '0735211299',
    title: 'Atomic Habits',
    subtitle: 'An Easy & Proven Way to Build Good Habits & Break Bad Ones',
    authors: ['James Clear'],
    publisher: 'Avery',
    publishedDate: '2018-10-16',
    pageCount: 320,
    genres: ['Non-Fiction', 'Self Help', 'Psychology'],
    description:
      'Small changes compound, so the book spends its time on systems, cues, and environments rather than on motivation.',
    baseline: { 1: 60, 2: 130, 3: 420, 4: 880, 5: 1050 }
  }
];

interface DemoReaderSeed {
  uid: string;
  displayName: string;
  handle: string;
}

/** Community voices behind the review feed (the demo reader is separate). */
export const DEMO_COMMUNITY_READERS: readonly DemoReaderSeed[] = [
  { uid: 'demo-reader-marco', displayName: 'Marco Silva', handle: 'marco_silva' },
  { uid: 'demo-reader-yuki', displayName: 'Yuki Tanaka', handle: 'yuki_reads' },
  { uid: 'demo-reader-priya', displayName: 'Priya Raman', handle: 'priya_raman' },
  { uid: 'demo-reader-tomas', displayName: 'Tomás Ferreira', handle: 'tomas_reads' }
];

export interface DemoReviewSeed {
  isbn13: string;
  /** Handle of the reviewer; either the demo reader or a community reader. */
  readerHandle: string;
  rating: number;
  title: string;
  content: string;
  containsSpoilers: boolean;
  daysAgo: number;
  likesCount: number;
}

/** One review per (reader, book), mirroring the real one-review-per-reader rule. */
export const DEMO_REVIEWS: readonly DemoReviewSeed[] = [
  {
    isbn13: '9780143127741',
    readerHandle: 'ada_reads',
    rating: 5,
    title: 'The word timshel earns every page',
    content:
      'Steinbeck lets a family argument run for six hundred pages and never loses the thread. The Salinas Valley reads like a character with its own moods, and the ending recontextualises everything Cal has been carrying.',
    containsSpoilers: false,
    daysAgo: 34,
    likesCount: 18
  },
  {
    isbn13: '9780143127741',
    readerHandle: 'marco_silva',
    rating: 5,
    title: 'The best American novel about inheritance',
    content:
      'Every generation in this book is answering a question the previous one asked badly. The prose is plain until it suddenly is not, and then it stays with you for weeks.',
    containsSpoilers: false,
    daysAgo: 61,
    likesCount: 24
  },
  {
    isbn13: '9780143127741',
    readerHandle: 'yuki_reads',
    rating: 4.5,
    title: 'Slow, deliberate, worth the length',
    content:
      'It takes two hundred pages to arrange its furniture, and after that it never wastes a scene. Lee is the quietest, sharpest voice in it.',
    containsSpoilers: false,
    daysAgo: 88,
    likesCount: 9
  },
  {
    isbn13: '9780743273565',
    readerHandle: 'marco_silva',
    rating: 4,
    title: 'Short, exact, and quietly devastating',
    content:
      'Every party scene is doing double duty as social history and character study. Nick is a slippery narrator in the best sense, and the last two pages still land like a verdict.',
    containsSpoilers: false,
    daysAgo: 47,
    likesCount: 15
  },
  {
    isbn13: '9780743273565',
    readerHandle: 'priya_raman',
    rating: 3.5,
    title: 'Beautiful sentences, thin people',
    content:
      'The prose is doing the heavy lifting here; every character is a symbol wearing a dress. I admire it more than I enjoy it.',
    containsSpoilers: false,
    daysAgo: 120,
    likesCount: 6
  },
  {
    isbn13: '9780061120084',
    readerHandle: 'priya_raman',
    rating: 5,
    title: 'A courtroom seen from a child’s height',
    content:
      'The trick of the narration is that Scout reports what she cannot yet interpret, and the gap between the two is where the whole moral weight of the book lives.',
    containsSpoilers: false,
    daysAgo: 22,
    likesCount: 31
  },
  {
    isbn13: '9780451524935',
    readerHandle: 'marco_silva',
    rating: 4.5,
    title: 'Still the sharpest vocabulary for surveillance',
    content:
      'Newspeak, doublethink, and the memory hole have outlived their century. The romance subplot is the weakest hinge, but the appendix on language is genuinely chilling.',
    containsSpoilers: true,
    daysAgo: 75,
    likesCount: 12
  },
  {
    isbn13: '9780451524935',
    readerHandle: 'tomas_reads',
    rating: 4,
    title: 'Read it as a book about language',
    content:
      'The politics get quoted endlessly, but the real horror is editorial: a state that treats the past as a draft. The middle section drags, the ending does not.',
    containsSpoilers: false,
    daysAgo: 140,
    likesCount: 7
  },
  {
    isbn13: '9780141439518',
    readerHandle: 'yuki_reads',
    rating: 4.5,
    title: 'Comedy of manners with a scalpel in it',
    content:
      'The dialogue does the work that modern novels hand to interior monologue. Mr Collins remains the funniest sustained joke in English fiction.',
    containsSpoilers: false,
    daysAgo: 54,
    likesCount: 21
  },
  {
    isbn13: '9780441172719',
    readerHandle: 'ada_reads',
    rating: 4.5,
    title: 'Politics, ecology, and a lot of sand',
    content:
      'The world-building is the point: water discipline, spice economics, and prophecy all behave like systems rather than set dressing. The middle third sags under its own apparatus, but the payoff is worth it.',
    containsSpoilers: false,
    daysAgo: 29,
    likesCount: 14
  },
  {
    isbn13: '9780441172719',
    readerHandle: 'tomas_reads',
    rating: 5,
    title: 'The appendix is the real argument',
    content:
      'Read the ecology sections twice. Herbert is not describing a desert, he is describing what a planet does to the people who try to own it.',
    containsSpoilers: false,
    daysAgo: 96,
    likesCount: 19
  },
  {
    isbn13: '9780525559474',
    readerHandle: 'priya_raman',
    rating: 3.5,
    title: 'Comforting premise, thin middle',
    content:
      'The library device is a lovely engine for regret, and the early branches are sharp. It repeats its own lesson more often than it needs to, so the last hundred pages coast.',
    containsSpoilers: false,
    daysAgo: 41,
    likesCount: 11
  },
  {
    isbn13: '9780525559474',
    readerHandle: 'tomas_reads',
    rating: 3,
    title: 'Gentle, and a little too eager to please',
    content:
      'It is a warm book with a soft argument: every life has value, which the structure already proves in the first fifty pages. Still, it is a kind read for a bad week.',
    containsSpoilers: false,
    daysAgo: 133,
    likesCount: 4
  },
  {
    isbn13: '9780593318171',
    readerHandle: 'yuki_reads',
    rating: 5,
    title: 'Devotion observed from the outside',
    content:
      'Ishiguro keeps Klara literal-minded and therefore unbearably perceptive. The sun as a source of hope is handled with such restraint that the final chapters feel earned rather than engineered.',
    containsSpoilers: false,
    daysAgo: 18,
    likesCount: 27
  },
  {
    isbn13: '9780593318171',
    readerHandle: 'priya_raman',
    rating: 3.5,
    title: 'A narrator who cannot tell us what she sees',
    content:
      'The gaps in Klara’s understanding are the whole story, which is clever and occasionally frustrating. The pacing goes flat between the two shopping trips.',
    containsSpoilers: false,
    daysAgo: 67,
    likesCount: 8
  },
  {
    isbn13: '9780593135204',
    readerHandle: 'tomas_reads',
    rating: 5,
    title: 'A problem-solving novel that actually solves problems',
    content:
      'Most science fiction skips the engineering. This one sits in the laboratory with a protagonist who is delighted to be there, and the friendship at its centre is the best thing in it.',
    containsSpoilers: false,
    daysAgo: 12,
    likesCount: 34
  },
  {
    isbn13: '9780593135204',
    readerHandle: 'marco_silva',
    rating: 4.5,
    title: 'Funny, exact, and structurally smart',
    content:
      'The amnesia opening is a cheap trick used expensively: every reveal arrives exactly when the reader can use it. The middle act is the most fun I have had with a book this year.',
    containsSpoilers: false,
    daysAgo: 36,
    likesCount: 16
  },
  {
    isbn13: '9781501161933',
    readerHandle: 'priya_raman',
    rating: 5,
    title: 'A structure that earns its own gimmick',
    content:
      'The husbands are a spine, not a stunt: each marriage gets a chapter and each chapter changes the frame. I did not expect the last hundred pages to be the quietest and the best.',
    containsSpoilers: false,
    daysAgo: 26,
    likesCount: 29
  },
  {
    isbn13: '9781501161933',
    readerHandle: 'yuki_reads',
    rating: 4,
    title: 'Very readable, slightly too tidy',
    content:
      'The voice carries it. Some of the reversals resolve one page after they are set up, which flattens the tension, but the central relationship is drawn honestly.',
    containsSpoilers: false,
    daysAgo: 79,
    likesCount: 10
  },
  {
    isbn13: '9780399590504',
    readerHandle: 'tomas_reads',
    rating: 5,
    title: 'A memoir about the cost of an education',
    content:
      'The book keeps refusing the easy version of the story. Every step toward school costs her something at home, and the author is honest about how long it took to see that clearly.',
    containsSpoilers: false,
    daysAgo: 57,
    likesCount: 22
  },
  {
    isbn13: '9780399590504',
    readerHandle: 'priya_raman',
    rating: 4.5,
    title: 'Clear-eyed about memory',
    content:
      'The footnotes admitting uncertainty are the most impressive part: she dates what she can and flags what she cannot. The family portrait never becomes a caricature.',
    containsSpoilers: false,
    daysAgo: 104,
    likesCount: 13
  },
  {
    isbn13: '9781984822178',
    readerHandle: 'ada_reads',
    rating: 3.5,
    title: 'Precise about the things people cannot say',
    content:
      'The dialogue is deliberately flat and the interiority is not, which is exactly the gap the book is about. I wanted one more chapter that let them be ordinary together.',
    containsSpoilers: false,
    daysAgo: 15,
    likesCount: 9
  },
  {
    isbn13: '9781984822178',
    readerHandle: 'yuki_reads',
    rating: 4,
    title: 'Uncomfortably accurate about being nineteen',
    content:
      'Every miscommunication is one line away from being resolved, and that is the point. The prose gets out of the way, which is harder than it looks.',
    containsSpoilers: false,
    daysAgo: 63,
    likesCount: 12
  },
  {
    isbn13: '9781635575637',
    readerHandle: 'yuki_reads',
    rating: 5,
    title: 'A house that is the plot',
    content:
      'The journal format does structural work: the narrator’s certainty is the thing being dismantled, one entry at a time. The final third re-reads the first two hundred pages for you.',
    containsSpoilers: false,
    daysAgo: 9,
    likesCount: 25
  },
  {
    isbn13: '9781635575637',
    readerHandle: 'marco_silva',
    rating: 4.5,
    title: 'Quiet, strange, perfectly controlled',
    content:
      'It is a mystery that runs on tone rather than incident. I finished it in one sitting and immediately went back to check what the statues were doing.',
    containsSpoilers: false,
    daysAgo: 44,
    likesCount: 17
  },
  {
    isbn13: '9780062060624',
    readerHandle: 'ada_reads',
    rating: 5,
    title: 'The Iliad told from the cheap seats',
    content:
      'Patroclus is the ideal narrator for this story because he is the only person in it who does not want glory. Knowing how it ends makes every good day feel borrowed.',
    containsSpoilers: false,
    daysAgo: 6,
    likesCount: 33
  },
  {
    isbn13: '9780062060624',
    readerHandle: 'priya_raman',
    rating: 5,
    title: 'Devastating in a way the original is not',
    content:
      'Miller strips the epic down to two people and it turns out the epic was always about them. The prose is spare and the last fifty pages are unbearable in the best way.',
    containsSpoilers: false,
    daysAgo: 71,
    likesCount: 20
  },
  {
    isbn13: '9780735211292',
    readerHandle: 'tomas_reads',
    rating: 4,
    title: 'Systems over willpower, which is the useful part',
    content:
      'The habit loop chapters are the standard account, but the environment design advice is the bit I actually used. The two-minute rule alone justified the book.',
    containsSpoilers: false,
    daysAgo: 31,
    likesCount: 14
  },
  {
    isbn13: '9780735211292',
    readerHandle: 'marco_silva',
    rating: 3.5,
    title: 'Practical, repetitive, occasionally oversold',
    content:
      'The framing of identity-based habits is genuinely good. A third of the book restates the first third with new anecdotes, so skim the middle.',
    containsSpoilers: false,
    daysAgo: 112,
    likesCount: 5
  }
];

export interface DemoShelfSeed {
  isbn13: string;
  status: ShelfStatus;
  rating: number;
  progressPages: number;
  privateNotes?: string;
  daysAgo: number;
}

/** The demo reader's shelves: four finished, two in progress, three queued, one DNF. */
export const DEMO_SHELVES: readonly DemoShelfSeed[] = [
  { isbn13: '9780062060624', status: 'read', rating: 5, progressPages: 378, daysAgo: 6 },
  { isbn13: '9781984822178', status: 'read', rating: 3.5, progressPages: 288, daysAgo: 15 },
  { isbn13: '9780143127741', status: 'read', rating: 5, progressPages: 601, daysAgo: 34 },
  { isbn13: '9780441172719', status: 'read', rating: 4.5, progressPages: 617, daysAgo: 29 },
  { isbn13: '9781635575637', status: 'currently-reading', rating: 0, progressPages: 112, daysAgo: 2 },
  { isbn13: '9780593135204', status: 'currently-reading', rating: 0, progressPages: 208, daysAgo: 4 },
  { isbn13: '9780399590504', status: 'want-to-read', rating: 0, progressPages: 0, daysAgo: 3 },
  { isbn13: '9780061120084', status: 'want-to-read', rating: 0, progressPages: 0, daysAgo: 8 },
  { isbn13: '9781501161933', status: 'want-to-read', rating: 0, progressPages: 0, daysAgo: 11 },
  {
    isbn13: '9780593318171',
    status: 'did-not-finish',
    rating: 0,
    progressPages: 84,
    privateNotes: 'Stalled around the fourth window shift; will retry in autumn.',
    daysAgo: 19
  }
];

/** Everything a fresh demo database needs. */
export interface DemoSnapshot {
  user: AuthUser;
  profile: UserProfile;
  books: Book[];
  shelves: UserBookShelf[];
  reviews: Review[];
}

function aggregatesFromBaseline(baseline: RatingDistribution): BookRatingAggregates {
  const ratingsCount = totalRatings(baseline);
  const averageRating = distributionAverage(baseline);
  return {
    ratingDistribution: { ...baseline },
    ratingsCount,
    averageRating,
    bayesianRating: bayesianFromDistribution(baseline)
  };
}

/**
 * Materialises the demo database.
 *
 * `now` is injectable so the fixtures are deterministic in tests while the app
 * still gets timestamps that read as "recent" on the day it is deployed.
 */
export function buildDemoSnapshot(now: Date = new Date()): DemoSnapshot {
  const seedsByIsbn = new Map(DEMO_BOOKS.map((seed) => [seed.isbn13, seed]));
  const aggregates = new Map<string, BookRatingAggregates>();
  const reviewsCount = new Map<string, number>();

  for (const seed of DEMO_BOOKS) {
    aggregates.set(seed.isbn13, aggregatesFromBaseline(seed.baseline));
    reviewsCount.set(seed.isbn13, 0);
  }

  const demoReader = { ...DEMO_READER };
  const readersByHandle = new Map<string, { uid: string; displayName: string; handle: string }>([
    ['ada_reads', { uid: demoReader.uid, displayName: demoReader.displayName, handle: 'ada_reads' }],
    ...DEMO_COMMUNITY_READERS.map((reader) => [
      reader.handle,
      { uid: reader.uid, displayName: reader.displayName, handle: reader.handle }
    ] as const)
  ]);

  const reviews: Review[] = [];

  for (const seed of DEMO_REVIEWS) {
    const book = seedsByIsbn.get(seed.isbn13);
    const reader = readersByHandle.get(seed.readerHandle);

    if (!book) throw new Error(`Demo review references unknown ISBN ${seed.isbn13}.`);
    if (!reader) throw new Error(`Demo review references unknown reader ${seed.readerHandle}.`);

    const timestamp = isoDaysAgo(now, seed.daysAgo);
    const current = aggregates.get(seed.isbn13);
    if (!current) throw new Error(`Missing aggregates for ${seed.isbn13}.`);

    reviews.push({
      id: `${reader.uid}_${seed.isbn13}`,
      bookId: seed.isbn13,
      bookTitle: book.title,
      bookCoverUrl: coverUrl(seed.isbn13, 'M'),
      userId: reader.uid,
      userDisplayName: reader.displayName,
      userHandle: reader.handle,
      userAvatarUrl: avatarFor(reader.displayName),
      rating: seed.rating,
      title: seed.title,
      content: seed.content,
      containsSpoilers: seed.containsSpoilers,
      likesCount: seed.likesCount,
      commentsCount: 0,
      tags: [],
      createdAt: timestamp,
      updatedAt: timestamp
    });

    // The community histogram already contains every seeded rating, so a reader
    // who rates the same book again adjusts a number that visibly includes them.
    aggregates.set(seed.isbn13, applyRatingMutation(current, null, seed.rating));
    reviewsCount.set(seed.isbn13, (reviewsCount.get(seed.isbn13) ?? 0) + 1);
  }

  const books: Book[] = DEMO_BOOKS.map((seed) => {
    const figures = aggregates.get(seed.isbn13);
    if (!figures) throw new Error(`Missing aggregates for ${seed.isbn13}.`);

    return {
      id: seed.isbn13,
      isbn13: seed.isbn13,
      isbn10: seed.isbn10,
      title: seed.title,
      subtitle: seed.subtitle,
      authors: [...seed.authors],
      publisher: seed.publisher,
      publishedDate: seed.publishedDate,
      description: seed.description,
      pageCount: seed.pageCount,
      genres: [...seed.genres],
      coverUrl: coverUrl(seed.isbn13, 'L'),
      thumbnailUrl: coverUrl(seed.isbn13, 'M'),
      language: 'en',
      averageRating: figures.averageRating,
      bayesianRating: figures.bayesianRating,
      ratingsCount: figures.ratingsCount,
      reviewsCount: reviewsCount.get(seed.isbn13) ?? 0,
      ratingDistribution: figures.ratingDistribution,
      createdAt: isoDaysAgo(now, 200),
      updatedAt: isoDaysAgo(now, 1)
    };
  });

  const booksById = new Map(books.map((book) => [book.id, book]));
  const shelves: UserBookShelf[] = [];

  for (const seed of DEMO_SHELVES) {
    const book = booksById.get(seed.isbn13);
    if (!book) throw new Error(`Demo shelf references unknown ISBN ${seed.isbn13}.`);

    const clock = { now: () => isoDaysAgo(now, seed.daysAgo) };
    const snapshot = {
      id: book.id,
      title: book.title,
      authors: book.authors,
      coverUrl: book.coverUrl,
      pageCount: book.pageCount
    };

    let record = createShelfRecord({
      userId: demoReader.uid,
      book: snapshot,
      status: seed.status,
      rating: seed.rating,
      clock
    });

    if (seed.status === 'currently-reading' && seed.progressPages > 0) {
      record = transitionShelfState(record, { type: 'UPDATE_PROGRESS', pagesRead: seed.progressPages }, clock);
    }

    if (seed.status === 'did-not-finish') {
      record = seed.privateNotes
        ? transitionShelfState(record, { type: 'MOVE_TO_DNF', privateNotes: seed.privateNotes }, clock)
        : transitionShelfState(record, { type: 'MOVE_TO_DNF' }, clock);
    }

    // The transition stamps `updatedAt`, so the row's sort position matches the
    // activity order the shelf list renders.
    shelves.push({ ...record, updatedAt: isoDaysAgo(now, seed.daysAgo) });
  }

  const readRows = shelves.filter((row) => row.status === 'read');
  const ownReviews = reviews.filter((review) => review.userId === demoReader.uid);
  const profile: UserProfile = {
    uid: demoReader.uid,
    email: demoReader.email,
    displayName: demoReader.displayName,
    handle: 'ada_reads',
    avatarUrl: demoReader.photoURL,
    bio: 'Reads two books a week, annotates in pencil, and keeps a shelf for rereads.',
    location: 'Lisbon',
    website: 'https://example.com/ada',
    readingGoal: {
      year: now.getUTCFullYear(),
      targetBooks: 52,
      completedBooks: readRows.length
    },
    stats: {
      reviewsCount: ownReviews.length,
      ratingsCount: ownReviews.length,
      booksReadCount: readRows.length,
      pagesReadTotal: readRows.reduce((total, row) => total + row.bookPageCount, 0)
    },
    preferences: {
      allowSpoilersDefault: false,
      isProfilePrivate: false,
      notifyOnLikes: true,
      notifyOnComments: true
    },
    createdAt: isoDaysAgo(now, 400),
    updatedAt: isoDaysAgo(now, 2)
  };

  return { user: demoReader, profile, books, shelves, reviews };
}

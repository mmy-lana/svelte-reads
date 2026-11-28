/**
 * Shelves / progress / ratings UI battery (audit §14 closure).
 *
 * Drives the exact math the reader sees through the real components — the
 * page-by-page percentage chain (ReadingProgressWidget → ProgressBar →
 * `validateProgress`), the rating averages (RatingStars, RatingDistributionBar,
 * BookCardClean), and the shelf labels — by server-rendering each surface and
 * asserting the rendered numbers at their boundaries.
 *
 * Interactivity (drag, commit, rollback) stays with the CDP certification
 * harnesses (`verify:molecules`); this battery pins the displayed arithmetic so
 * a regression fails the unit suite even when no browser is available.
 */
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import ProgressBar from '$lib/components/atoms/ProgressBar.svelte';
import RatingStars from '$lib/components/atoms/RatingStars.svelte';
import RatingDistributionBar from '$lib/components/molecules/RatingDistributionBar.svelte';
import ReadingProgressWidget from '$lib/components/molecules/ReadingProgressWidget.svelte';
import BookCardClean from '$lib/components/molecules/BookCardClean.svelte';
import { makeBook, makeDistribution } from '$lib/testing/fixtures';
import type { ShelfStatus } from '$lib/types/domain';

/** SSR text nodes may be separated by hydration comments; strip them. */
function text(html: string): string {
  return html.replace(/<!--.*?-->/gs, '');
}

describe('ProgressBar — page-by-page percentage math', () => {
  it('renders the rounded percentage for a mid-book position', () => {
    const { body } = render(ProgressBar, { props: { value: 120, max: 601, showValue: true } });
    // 120 / 601 = 19.97% → rounds to 20%.
    expect(text(body)).toContain('20%');
    expect(body).toContain('aria-valuenow="120"');
    expect(body).toContain('aria-valuetext="20% complete"');
    expect(body).toContain('style="width: 20%;"');
  });

  it('rounds to the nearest percent and clamps values beyond the maximum', () => {
    const over = render(ProgressBar, { props: { value: 300, max: 200, showValue: true } });
    expect(over.body).toContain('aria-valuenow="200"');
    expect(text(over.body)).toContain('100%');

    const fractional = render(ProgressBar, { props: { value: 50, max: 200, showValue: true } });
    expect(text(fractional.body)).toContain('25%');
  });

  it('reports zero for an empty track, a zero maximum, and non-finite input', () => {
    for (const props of [
      { value: 0, max: 601, showValue: true },
      { value: 50, max: 0, showValue: true },
      { value: Number.NaN, max: 601, showValue: true }
    ]) {
      const { body } = render(ProgressBar, { props });
      expect(text(body)).toContain('0%');
    }
  });

  it('passes a custom accessible readout through verbatim', () => {
    const { body } = render(ProgressBar, {
      props: { value: 120, max: 601, valueText: '120 of 601 pages, 20% complete' }
    });
    expect(body).toContain('aria-valuetext="120 of 601 pages, 20% complete"');
  });
});

describe('ReadingProgressWidget — displayed progress math', () => {
  it('shows the page fraction and the derived percentage together', () => {
    const { body } = render(ReadingProgressWidget, {
      props: { bookId: 'b1', pageCount: 601, currentPage: 120, bookTitle: 'East of Eden' }
    });
    expect(text(body)).toContain('120 / 601 pages');
    expect(body).toContain('aria-valuetext="120 of 601 pages, 20% complete"');
    expect(body).toContain('aria-label="Pages read of East of Eden"');
    expect(body).toContain('data-progress-state="active"');
  });

  it('snaps a fractional position to the nearest page before computing the percent', () => {
    const { body } = render(ReadingProgressWidget, {
      props: { bookId: 'b1', pageCount: 20, currentPage: 10.6 }
    });
    // 10.6 → page 11 of 20 = 55%.
    expect(text(body)).toContain('11 / 20 pages');
    expect(body).toContain('aria-valuetext="11 of 20 pages, 55% complete"');
  });

  it('pins progress to 100% and the complete state at the final page', () => {
    const { body } = render(ReadingProgressWidget, {
      props: { bookId: 'b1', pageCount: 336, currentPage: 336 }
    });
    expect(body).toContain('data-progress-state="complete"');
    expect(text(body)).toContain('336 / 336 pages');
    expect(body).toContain('aria-valuetext="336 of 336 pages, 100% complete"');
  });

  it('clamps a position beyond the page count up to the finished state', () => {
    const { body } = render(ReadingProgressWidget, {
      props: { bookId: 'b1', pageCount: 20, currentPage: 50 }
    });
    expect(text(body)).toContain('20 / 20 pages');
    expect(body).toContain('data-progress-state="complete"');
  });

  it('renders the unavailable state without a progress bar when pages are unknown', () => {
    const { body } = render(ReadingProgressWidget, {
      props: { bookId: 'b1', pageCount: 0 }
    });
    expect(body).toContain('data-progress-state="unavailable"');
    expect(text(body)).toContain('Pages unavailable');
    expect(body).not.toContain('role="progressbar"');
  });
});

describe('RatingStars — average display math', () => {
  it('keeps the exact community average and reports it to one decimal', () => {
    const { body } = render(RatingStars, { props: { value: 4.37, readonly: true, showValue: true } });
    expect(body).toContain('aria-label="Rated 4.4 out of 5 stars"');
    expect(text(body)).toContain('4.4');
  });

  it('snaps an interactive value onto the half-star grid', () => {
    const up = render(RatingStars, { props: { value: 4.37 } });
    expect(up.body).toContain('aria-valuetext="4.5 out of 5 stars"');

    const down = render(RatingStars, { props: { value: 2.24 } });
    expect(down.body).toContain('aria-valuetext="2.0 out of 5 stars"');

    const half = render(RatingStars, { props: { value: 2.26 } });
    expect(half.body).toContain('aria-valuetext="2.5 out of 5 stars"');
  });

  it('clamps an impossible average to the star ceiling', () => {
    const { body } = render(RatingStars, { props: { value: 6.5, readonly: true, showValue: true } });
    expect(body).toContain('aria-label="Rated 5.0 out of 5 stars"');
  });

  it('renders the unrated placeholder instead of a number', () => {
    const { body } = render(RatingStars, { props: { value: 0, readonly: true, showValue: true } });
    // The visible readout is an em dash; "0.0" only survives in the aria-label.
    expect(text(body)).toContain('>—</span>');
    expect(text(body)).not.toMatch(/data-numeric="" aria-hidden="true">0\.0</);
  });
});

describe('RatingDistributionBar — distribution averages and shares', () => {
  it('renders exact counts and rounded shares, highest tier first', () => {
    // makeDistribution() sums to 500: 4/9/42/180/265.
    const { body } = render(RatingDistributionBar, { props: { distribution: makeDistribution() } });
    const flat = text(body);
    expect(flat.indexOf('265')).toBeLessThan(flat.indexOf('180'));
    expect(flat).toContain('265');
    expect(flat).toContain('53%'); // 265/500
    expect(flat).toContain('36%'); // 180/500
    expect(flat).toContain('8%'); // 42/500
    expect(flat).toContain('2%'); // 9/500
  });

  it('reports a real but sub-1% tier honestly instead of rounding it away', () => {
    const { body } = render(RatingDistributionBar, {
      props: { distribution: makeDistribution({ 1: 4 }) }
    });
    // 4 of 500 = 0.8% — shown, not hidden, not "0%".
    // SSR escapes the angle bracket, so match the serialized form.
    expect(text(body)).toContain('&lt;1%');
    expect(text(body)).toContain('4');
  });

  it('states plainly when no ratings exist yet', () => {
    const { body } = render(RatingDistributionBar, {
      props: { distribution: makeDistribution({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }) }
    });
    expect(text(body)).toContain('No ratings yet — be the first to rate this book.');
  });

  it('honours the aggregate total override when computing shares', () => {
    const { body } = render(RatingDistributionBar, {
      props: { distribution: makeDistribution({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 265 }), totalOverride: 1000 }
    });
    // 265 of 1000 = 26.5% → 27%; the histogram alone would say 100%.
    expect(text(body)).toContain('27%');
    expect(text(body)).not.toContain('100%');
  });
});

describe('BookCardClean — shelf and rating summary math', () => {
  const shelfLabel = (status: ShelfStatus | null): string =>
    status === 'want-to-read'
      ? 'Want to Read'
      : status === 'currently-reading'
        ? 'Reading'
        : status === 'read'
          ? 'Finished'
          : status === 'did-not-finish'
            ? 'DNF'
            : 'Add to Shelf';

  it('renders the rounded average and the compact rating count', () => {
    const { body } = render(BookCardClean, {
      props: {
        book: makeBook({ averageRating: 4.12, ratingsCount: 1842 }),
        currentShelf: null,
        onShelfChange: () => {}
      }
    });
    const flat = text(body);
    expect(flat).toContain('4.1');
    expect(flat).toContain('1.8K'); // compact form of 1,842
    expect(body).toContain('title="1,842 ratings"');
  });

  it('labels an unrated book instead of showing a zero average', () => {
    const { body } = render(BookCardClean, {
      props: {
        book: makeBook({ averageRating: 0, ratingsCount: 0, ratingDistribution: makeDistribution({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }) }),
        currentShelf: null,
        onShelfChange: () => {}
      }
    });
    expect(text(body)).toContain('No ratings yet');
  });

  it('reflects the reader shelf through the selector label', () => {
    for (const status of ['want-to-read', 'currently-reading', 'read', 'did-not-finish'] as const) {
      const { body } = render(BookCardClean, {
        props: { book: makeBook(), currentShelf: status, onShelfChange: () => {} }
      });
      expect(text(body)).toContain(shelfLabel(status));
    }
  });
});

// Shared storefront-catalog data layer + card builders.
//
// Extracted out of storefront.js so the six dedicated shelf pages
// (continue-reading.html, trending.html, genres.html, recommended.html,
// recently-updated.html, catalogue.html) can query and render the same
// "published books" catalog as storefront.js's own shelves, without each
// page re-deriving the manuscript query or the stats math independently.
//
// Every card here links to storefront.html?book=<id> rather than opening a
// reader view inline -- these are separate documents (real navigations, not
// SPA routes), so storefront.js reads that query param on load and opens
// the reader view for that manuscript once its catalog is loaded. See
// applyDeepLinks() in storefront.js.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

export function createSupabaseClient() {
  const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = window.INKWELL_CONFIG;
  return createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
}

// Same select every shelf-driven page needs: chapters!inner + the
// is_published filter below is load-bearing, not just an optimisation (see
// storefront.js's original comment on this query) -- it keeps a signed-in
// writer's own unpublished drafts out of every public shelf/catalog page,
// since RLS alone would let them SELECT those rows here too.
export const CATALOG_SELECT =
  'id, title, genre, premise, writer_id, cover_url, chapters!inner(word_count, is_published, published_at, paywall_tier), manuscript_tags(tags(name)), manuscript_ratings(rating)';

// Fills in the "Signed in as" card's name/meta text from a Supabase session --
// duplicated near-identically across app.js, storefront.js, and account.js
// before this. Each caller still owns its own show/hide and continue/signout
// wiring, since those differ per surface (a href-based continue link on the
// standalone account page vs. a same-tab enterApp()/panel-close elsewhere).
export function renderSessionCard(session, { nameEl, metaEl, fallbackName, metaSuffix }) {
  const user = session.user;
  const displayName = user.user_metadata?.display_name || user.email?.split('@')[0] || fallbackName;
  nameEl.textContent = displayName;
  metaEl.textContent = metaSuffix ? `${user.email ?? ''} · ${metaSuffix}` : (user.email ?? '');
}

export async function loadCatalog(supabase) {
  const { data, error } = await supabase
    .from('manuscripts')
    .select(CATALOG_SELECT)
    .eq('chapters.is_published', true)
    .order('title', { ascending: true });
  if (error) throw error;
  return data ?? [];
}

// manuscript_tags(tags(name)) comes back as [{ tags: { name } }, ...].
export function bookTagNames(book) {
  return (book.manuscript_tags ?? []).map((row) => row.tags?.name).filter(Boolean);
}

export function shelfStats(book) {
  const chapters = book.chapters ?? [];
  const words = chapters.reduce((sum, c) => sum + (c.word_count || 0), 0);
  const latest = chapters
    .map((c) => c.published_at)
    .filter(Boolean)
    .sort()
    .pop();
  return {
    chapterCount: chapters.length,
    words,
    latest,
    hasFree: chapters.some((c) => !c.paywall_tier || c.paywall_tier === 'free'),
  };
}

// manuscript_ratings(rating) comes back as [{ rating }, ...]. Null (rather
// than 0/0) when nobody's rated yet, so callers can tell "no ratings" apart
// from a genuine average.
export function ratingStats(book) {
  const ratings = (book.manuscript_ratings ?? []).map((r) => r.rating).filter((n) => typeof n === 'number');
  if (ratings.length === 0) return null;
  return {
    average: ratings.reduce((sum, n) => sum + n, 0) / ratings.length,
    count: ratings.length,
  };
}

export function formatWords(n) {
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k words`;
  return `${n} word${n === 1 ? '' : 's'}`;
}

export function formatUpdated(iso) {
  if (!iso) return null;
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days <= 0) return 'updated today';
  if (days === 1) return 'updated yesterday';
  if (days < 30) return `updated ${days}d ago`;
  return `updated ${Math.floor(days / 30)}mo ago`;
}

export function relativeTime(iso) {
  if (!iso) return '';
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.round(diffMs / 60000);
  if (mins < 60) return mins <= 1 ? 'just now' : `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs > 1 ? 's' : ''} ago`;
  const days = Math.round(hrs / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

// Length metadata isn't a stored column on manuscripts -- bucket from stats
// this module already computes instead: chapter count is the clearest signal
// of an ongoing serial, total words separates a short story from a novel.
// Thresholds are a judgment call, not a spec'd value.
export function lengthBucket(stats) {
  if (stats.chapterCount >= 15) return 'serial';
  if (stats.words < 15000) return 'short_story';
  return 'novel';
}

// --- "Hot & Trending" ------------------------------------------------------
// EXACT DEFINITION (there's no existing "trending" concept to match against,
// per the build brief -- this is the smallest-reasonable-decision call):
//
// chapter_reads is NOT usable here even though it's the most obvious signal --
// its RLS policy ("readers manage own reads", 0006) only lets a signed-in
// reader see their OWN read rows, so there is no client-readable aggregate
// read count across all readers, and adding one is a new SECURITY DEFINER
// RPC/migration, which is out of scope for this pass (no new schema for
// trending/recently-updated per the build brief).
//
// So trending is approximated entirely from data this page can already read
// under existing RLS:
//   score = (rating count × 3) + (chapters published in the last 14 days)
// Rating count is a real reader-initiated engagement signal (manuscript_ratings
// is publicly readable for published manuscripts, 0018) and is weighted
// heaviest. Recent publishing velocity is a weaker proxy -- a writer only
// keeps posting on a cadence when readers are actually showing up -- so it
// only breaks ties among books with similar rating engagement. Ties beyond
// that fall back to most-recently-updated.
const TRENDING_RECENT_DAYS = 14;

function recentChapterCount(book, days = TRENDING_RECENT_DAYS) {
  const cutoff = Date.now() - days * 86400000;
  return (book.chapters ?? []).filter((c) => c.published_at && new Date(c.published_at).getTime() >= cutoff).length;
}

export function trendingScore(book) {
  const rating = ratingStats(book);
  return (rating ? rating.count * 3 : 0) + recentChapterCount(book);
}

export function sortByTrending(books) {
  return [...books].sort((a, b) => {
    const diff = trendingScore(b) - trendingScore(a);
    if (diff !== 0) return diff;
    return (shelfStats(b).latest ?? '').localeCompare(shelfStats(a).latest ?? '');
  });
}

export function sortByRecentlyUpdated(books) {
  return [...books].sort((a, b) => (shelfStats(b).latest ?? '').localeCompare(shelfStats(a).latest ?? ''));
}

// Fixed genre taxonomy, verbatim from the mockup bundle -- Storefront.dc.html's
// 15-tile homepage preview and Genres.dc.html's 40-tile full index each
// hardcode their own literal list (not derived from catalog content), so
// "Browse by Genre" reads as a standing invitation to explore every genre
// Inkwell supports, not a shrinking reflection of whatever's currently
// tagged. An earlier pass derived these from `distinctGenres(manuscripts)`
// instead, which collapsed the whole section to almost nothing with a small
// real catalog -- fixed to match the mockup's actual (and intentional)
// behavior: tiles show regardless of whether any book currently carries
// that tag.
export const STOREFRONT_GENRES = [
  'Wuxia', 'Fantasy', 'Dark Fantasy', 'Cultivation', 'Romance', 'Romantasy', 'Sci-Fi', 'Cyberpunk',
  'Mystery', 'Horror', 'Cozy Fantasy', 'Literary', 'Isekai', 'LitRPG', 'Historical',
];

export const ALL_GENRES = [
  'Wuxia', 'Xianxia', 'Cultivation', 'Martial Arts', 'Fantasy', 'High Fantasy', 'Dark Fantasy',
  'Epic Fantasy', 'Progression Fantasy', 'LitRPG', 'Isekai', 'Sci-Fi', 'Cyberpunk', 'Steampunk',
  'Horror', 'Cosmic Horror', 'Gothic', 'Grimdark', 'Mystery', 'Thriller', 'Romance', 'Romantasy',
  'Historical', 'Literary', 'Cozy Fantasy', 'Mythic', 'Post-Apocalyptic', 'Magic School',
  'Dungeon Crawl', 'Immortals', 'Gods & Demons', 'Beast Taming', 'Slow Burn', 'Revenge',
  'Political Intrigue', 'Coming of Age', 'Tournament Arc', 'Found Family', 'Tragedy', 'War',
];

// Rank a reader's shelf by fit with their profile-quiz answers: genre match
// is required to appear at all (a recommendation shelf, not a re-sort of the
// whole catalog), then preferred_length is a tiebreaker among genre matches,
// then recency.
export function recommendedBooks(books, profile) {
  if (!profile) return [];
  const favorites = (profile.favorite_genres ?? []).map((g) => g.toLowerCase());
  if (favorites.length === 0) return [];

  const matches = books
    .filter((book) => book.genre && favorites.includes(book.genre.toLowerCase()))
    .map((book) => ({ book, stats: shelfStats(book) }));
  if (matches.length === 0) return [];

  matches.sort((a, b) => {
    if (profile.preferred_length) {
      const aFits = lengthBucket(a.stats) === profile.preferred_length ? 1 : 0;
      const bFits = lengthBucket(b.stats) === profile.preferred_length ? 1 : 0;
      if (aFits !== bFits) return bFits - aFits;
    }
    return (b.stats.latest ?? '').localeCompare(a.stats.latest ?? '');
  });

  return matches.map((m) => m.book);
}

// Joined with chapters(chapter_number, title) for the shelf label -- the
// progress row itself only stores chapter_id. chapters is publicly readable
// metadata, so this join needs no extra RLS beyond reading_progress's own
// "own rows only" policy (0019).
export async function loadReadingProgress(supabase, readerId) {
  const { data, error } = await supabase
    .from('reading_progress')
    .select('manuscript_id, chapter_id, updated_at, chapters(chapter_number, title)')
    .eq('reader_id', readerId)
    .order('updated_at', { ascending: false });
  return error ? [] : (data ?? []);
}

// progress rows -> renderable entries, joined against the already-loaded
// catalog. A progress row for a book no longer published (unpublished since)
// is silently skipped rather than shown broken.
export function buildContinueReadingEntries(books, progressRows) {
  const byId = new Map(books.map((book) => [book.id, book]));
  return progressRows
    .map((progress) => {
      const book = byId.get(progress.manuscript_id);
      if (!book) return null;
      const stats = shelfStats(book);
      const chapterNumber = progress.chapters?.chapter_number ?? null;
      return {
        book,
        targetChapterId: progress.chapter_id,
        chapter: chapterNumber,
        totalChapters: stats.chapterCount,
        progressPercent:
          chapterNumber && stats.chapterCount ? Math.round((chapterNumber / stats.chapterCount) * 100) : null,
        lastRead: relativeTime(progress.updated_at),
      };
    })
    .filter(Boolean);
}

export async function fetchReaderRow(supabase, readerId) {
  const { data } = await supabase.from('readers').select('*').eq('id', readerId).maybeSingle();
  return data ?? null;
}

export async function fetchFollowedWriterIds(supabase, readerId) {
  const { data, error } = await supabase.from('follows').select('writer_id').eq('reader_id', readerId);
  return new Set(error ? [] : (data ?? []).map((r) => r.writer_id));
}

// Joined with the manuscript/chapter so the notification panel has a title
// and chapter label without a second round trip per row. No writers() join
// -- writers has no public-read RLS policy on display_name (0006/book.js's
// renderReviewItem hits the same wall for review authorship), so a joined
// writer row for anyone but the signed-in user comes back null anyway.
// Newest first, capped at 20 -- this is a dropdown panel, not a dedicated
// inbox page, so there's no pagination here.
export async function fetchNotifications(supabase, readerId) {
  const { data, error } = await supabase
    .from('notifications')
    .select('id, read_at, created_at, manuscripts(id, title), chapters(chapter_number, title)')
    .eq('reader_id', readerId)
    .order('created_at', { ascending: false })
    .limit(20);
  return error ? [] : (data ?? []);
}

export async function countUnreadNotifications(supabase, readerId) {
  const { count, error } = await supabase
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('reader_id', readerId)
    .is('read_at', null);
  return error ? 0 : (count ?? 0);
}

// --- Card builders -----------------------------------------------------
// Every card is an <a> pointing at storefront.html?book=<id> (see the file
// header comment) rather than a button with a JS click handler, so cards
// work identically on the storefront's own shelves and on the six dedicated
// pages without each page having to wire up navigation itself.

export function bookHref(bookId) {
  return `storefront.html?book=${encodeURIComponent(bookId)}`;
}

// Poster-style card: cover slot, title, word/chapter count, genre + rating
// pills. Used by Hot & Trending, Browse by Genre's linked pages, Recommended,
// Recently Updated, and Full Catalogue -- every shelf except Continue Reading,
// which needs the wider progress-bar layout below.
//
// No author name shown: unlike the design-handoff mockup's seed data, Inkwell
// writers have no public-read RLS policy on display_name (matches the
// existing anonymized-reviewer/anonymized-commenter precedent elsewhere in
// this file's callers) -- there is no real author name to show here.
// pills (genre + star rating) only render on Storefront.dc.html's own
// "Recommended for You" / "Recently Updated" inline shelves -- every other
// card instance across the mockup bundle (Hot & Trending, Catalogue, the
// standalone Recommended/Recently-Updated/Trending/Genre pages) shows just
// cover/title/author. Off by default; callers opt in explicitly.
export function createPosterCard(book, { rankLabel, metaText, pills: showPills = false } = {}) {
  const stats = shelfStats(book);
  const rating = ratingStats(book);

  const card = document.createElement('a');
  card.className = 'poster-card';
  card.href = bookHref(book.id);

  const wrap = rankLabel ? document.createElement('div') : card;
  if (rankLabel) {
    wrap.className = 'poster-card-ranked';
    const rank = document.createElement('span');
    rank.className = 'poster-rank';
    rank.textContent = rankLabel;
    card.appendChild(rank);
  }

  const cover = document.createElement('div');
  cover.className = 'poster-cover';
  if (book.cover_url) {
    const img = document.createElement('img');
    img.src = book.cover_url;
    img.alt = '';
    img.loading = 'lazy';
    cover.appendChild(img);
  } else {
    cover.textContent = 'Cover';
  }

  const title = document.createElement('div');
  title.className = 'poster-title';
  title.textContent = book.title;

  const meta = document.createElement('div');
  meta.className = 'poster-meta';
  meta.textContent = metaText ?? [formatWords(stats.words), `${stats.chapterCount} ch.`].join(' · ');
  if (metaText) meta.classList.add('poster-meta-highlight');

  const pills = document.createElement('div');
  pills.className = 'poster-pills';
  if (showPills) {
    if (book.genre) {
      const g = document.createElement('span');
      g.className = 'poster-pill';
      g.textContent = book.genre;
      pills.appendChild(g);
    }
    if (rating) {
      const r = document.createElement('span');
      r.className = 'poster-pill poster-pill-rating';
      r.textContent = `★ ${rating.average.toFixed(1)}`;
      pills.appendChild(r);
    }
  }

  const body = [cover, title, meta];
  if (showPills) body.push(pills);

  if (rankLabel) {
    const bodyEl = document.createElement('div');
    bodyEl.className = 'poster-card-body';
    bodyEl.append(...body);
    card.appendChild(bodyEl);
  } else {
    card.append(...body);
  }

  return card;
}

// Wide row card with a progress bar, for the Continue Reading shelf/page.
// entry is the shape buildContinueReadingEntries() returns.
export function createContinueCard(entry) {
  const { book, chapter, totalChapters, progressPercent, lastRead } = entry;
  const card = document.createElement('a');
  card.className = 'continue-card';
  card.href = bookHref(book.id);

  const cover = document.createElement('div');
  cover.className = 'poster-cover continue-cover';
  cover.textContent = book.cover_url ? '' : 'Cover';
  if (book.cover_url) {
    const img = document.createElement('img');
    img.src = book.cover_url;
    img.alt = '';
    img.loading = 'lazy';
    cover.appendChild(img);
  }

  const info = document.createElement('div');
  info.className = 'continue-info';

  const title = document.createElement('div');
  title.className = 'poster-title';
  title.textContent = book.title;
  info.appendChild(title);

  const track = document.createElement('div');
  track.className = 'continue-progress-track';
  const fill = document.createElement('div');
  fill.className = 'continue-progress-fill';
  fill.style.width = `${progressPercent ?? 0}%`;
  track.appendChild(fill);
  info.appendChild(track);

  const label = document.createElement('div');
  label.className = 'continue-label';
  label.textContent =
    chapter && totalChapters
      ? `Chapter ${chapter} of ${totalChapters} · last read ${lastRead}`
      : `Last read ${lastRead}`;
  info.appendChild(label);

  card.append(cover, info);
  return card;
}

// Matches Storefront.dc.html's / Genres.dc.html's genre tile exactly: name
// only, no per-tile count -- the mockup's `{{ g.name }}` is the entire tile
// body, so `genre.count` (computed by distinctGenres() for sorting) is
// intentionally not rendered here.
export function createGenreTile(genre) {
  const tile = document.createElement('a');
  tile.className = 'genre-tile';
  // Dedicated single-genre page (genre.html, ?name=<genre>) rather than
  // storefront.html?genre=<name>'s search-filter reuse -- see genre.js for
  // the exact-match + related-genre-fallback behavior this page adds that
  // the search filter doesn't have.
  tile.href = `genre.html?name=${encodeURIComponent(genre.name)}`;
  const name = document.createElement('div');
  name.className = 'genre-tile-name';
  name.textContent = genre.name;
  tile.appendChild(name);
  return tile;
}

// --- Header search dropdown --------------------------------------------
// Mockup behavior (every page's header search box): typing opens a live
// dropdown of up to 6 matching results (title + genre -- there's no public
// author name to show here, see createPosterCard's comment on why) under
// the input, while the page underneath stays exactly as it was. This
// replaces the old storefront-only behavior of collapsing the whole shelves
// view into a single flat results grid.
function matchesSearch(book, query) {
  const q = query.toLowerCase();
  return (
    book.title.toLowerCase().includes(q) ||
    (book.genre ?? '').toLowerCase().includes(q) ||
    bookTagNames(book).some((tag) => tag.toLowerCase().includes(q))
  );
}

// `getBooks` is a thunk rather than a plain array so pages that load their
// catalog asynchronously (every page here) can mount the dropdown before the
// fetch resolves and still pick up the loaded data on the next keystroke.
export function mountSearchDropdown(input, getBooks) {
  const host = input.parentElement;
  const dropdown = document.createElement('div');
  dropdown.className = 'search-dropdown';
  dropdown.hidden = true;
  host.appendChild(dropdown);

  function render() {
    const query = input.value.trim();
    const books = getBooks() ?? [];
    const matches = query ? books.filter((b) => matchesSearch(b, query)).slice(0, 6) : [];
    if (matches.length === 0) {
      dropdown.hidden = true;
      dropdown.replaceChildren();
      return;
    }
    dropdown.replaceChildren(
      ...matches.map((book) => {
        const a = document.createElement('a');
        a.className = 'search-result';
        a.href = bookHref(book.id);
        const title = document.createElement('div');
        title.className = 'search-result-title';
        title.textContent = book.title;
        const meta = document.createElement('div');
        meta.className = 'search-result-meta';
        meta.textContent = book.genre || '';
        a.append(title, meta);
        return a;
      }),
    );
    dropdown.hidden = false;
  }

  input.addEventListener('input', render);
  document.addEventListener('click', (e) => {
    if (!host.contains(e.target)) dropdown.hidden = true;
  });
}

export function emptyNote(text) {
  const p = document.createElement('p');
  p.className = 'empty-note';
  p.textContent = text;
  return p;
}

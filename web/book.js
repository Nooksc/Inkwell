// Book detail page (design_handoff_inkwell_platform/web/book.html +
// book.js -- the real static-HTML handoff bundle, not the earlier
// proprietary .dc.html format), wired to real data. `?id=<manuscript_id>`.
//
// Reviews use the real manuscript_ratings table (migration 0018), not the
// mockup's inkwell_reviews_v2 localStorage blob: sign-in required, one row
// per reader per book, upsert = "edit your review" (unique constraint on
// (manuscript_id, reader_id)). Layout/copy/sequencing otherwise mirrors the
// mockup's book.js renderBookPage() exactly: a star row that saves on click
// with no separate "saved" toast, a hint line, then an always-visible
// (not toggled) optional written-review form with its own "Post Review"
// submit and inline validation errors -- same shape as storefront.js's
// reader-view rating widget, duplicated here rather than imported since this
// page has no SPA reader-view to share DOM/state with.
//
// No "Sample excerpt" section here -- the mockup only ever shows excerpt/
// sample text inline on the Reader page itself (gated by chapter number),
// not on the book detail page. A prior pass added one; removed to match.

import {
  createSupabaseClient,
  bookTagNames,
  ratingStats,
  formatWords,
  relativeTime,
  emptyNote,
  loadCatalog,
  mountSearchDropdown,
  fetchReaderRow,
} from './catalog.js';

const supabase = createSupabaseClient();

const els = {
  loading: document.getElementById('book-loading'),
  detail: document.getElementById('book-detail'),
  cover: document.getElementById('book-cover'),
  title: document.getElementById('book-title'),
  tags: document.getElementById('book-tags'),
  premise: document.getElementById('book-premise'),
  startReading: document.getElementById('book-start-reading'),
  chaptersHeading: document.getElementById('chapters-heading'),
  chapterList: document.getElementById('book-chapter-list'),
  ratingAverageRow: document.getElementById('rating-average-row'),
  ratingWidget: document.getElementById('rating-widget'),
  ratingSigninNote: document.getElementById('rating-signin-note'),
  starInput: document.getElementById('star-input'),
  reviewForm: document.getElementById('review-form'),
  reviewText: document.getElementById('review-text'),
  reviewError: document.getElementById('review-error'),
  reviewsList: document.getElementById('book-reviews-list'),
  searchInput: document.getElementById('search-input'),
  readerStatus: document.getElementById('reader-status'),
};

const state = {
  manuscriptId: new URLSearchParams(window.location.search).get('id'),
  manuscript: null,
  chapters: [],
  session: null,
  myRating: { rating: null, review_text: null },
  writtenReviewCount: 0,
};

function bookHref(chapterId) {
  const base = `storefront.html?book=${encodeURIComponent(state.manuscriptId)}`;
  return chapterId ? `${base}&ch=${encodeURIComponent(chapterId)}` : base;
}

async function loadManuscript() {
  const { data, error } = await supabase
    .from('manuscripts')
    .select('id, title, genre, premise, writer_id, cover_url, manuscript_tags(tags(name)), manuscript_ratings(rating)')
    .eq('id', state.manuscriptId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function loadChapters() {
  const { data, error } = await supabase
    .from('chapters')
    .select('id, chapter_number, title, word_count, paywall_tier')
    .eq('manuscript_id', state.manuscriptId)
    .eq('is_published', true)
    .order('chapter_number', { ascending: true });
  if (error) throw error;
  return data ?? [];
}

function renderHero() {
  const book = state.manuscript;
  els.title.textContent = book.title;

  els.cover.replaceChildren();
  if (book.cover_url) {
    const img = document.createElement('img');
    img.src = book.cover_url;
    img.alt = '';
    els.cover.appendChild(img);
  } else {
    els.cover.textContent = 'Cover';
  }

  els.tags.replaceChildren();
  if (book.genre) {
    const g = document.createElement('span');
    g.className = 'poster-pill';
    g.textContent = book.genre;
    els.tags.appendChild(g);
  }
  for (const name of bookTagNames(book)) {
    const t = document.createElement('span');
    t.className = 'poster-pill';
    t.textContent = name;
    els.tags.appendChild(t);
  }
  // Mockup always renders the ★ pill, even with no ratings yet (falling back
  // to an em-dash average and 0 ratings) -- never swaps to plain text.
  const rating = ratingStats(book);
  const r = document.createElement('span');
  r.className = 'poster-pill poster-pill-rating';
  // Mockup (book.js) literal: "{{avgRating}} · {{ratingCount}} ratings" --
  // always plural "ratings", no singular/plural branching.
  r.textContent = `★ ${rating ? rating.average.toFixed(1) : '—'} · ${rating ? rating.count : 0} ratings`;
  els.tags.appendChild(r);

  els.premise.textContent = book.premise || 'No premise provided yet.';
}

function renderChapterList() {
  els.chapterList.replaceChildren();
  if (state.chapters.length === 0) {
    els.chapterList.appendChild(emptyNote('No published chapters yet.'));
    els.chaptersHeading.hidden = true;
    return;
  }
  for (const chapter of state.chapters) {
    const row = document.createElement('a');
    row.className = 'book-chapter-row';
    row.href = bookHref(chapter.id);
    const label = document.createElement('span');
    label.textContent = chapter.title ? `${chapter.chapter_number}. ${chapter.title}` : `Chapter ${chapter.chapter_number}`;
    const meta = document.createElement('span');
    meta.className = 'book-chapter-meta';
    const bits = [];
    if (chapter.word_count) bits.push(formatWords(chapter.word_count));
    if (chapter.paywall_tier && chapter.paywall_tier !== 'free') bits.push('paid');
    meta.textContent = bits.join(' · ');
    row.append(label, meta);
    els.chapterList.appendChild(row);
  }
}

async function renderStartReading() {
  if (!state.session) {
    els.startReading.textContent = 'Start Reading';
    els.startReading.href = bookHref(state.chapters[0]?.id);
    return;
  }
  const { data } = await supabase
    .from('reading_progress')
    .select('chapter_id, chapters(chapter_number)')
    .eq('reader_id', state.session.user.id)
    .eq('manuscript_id', state.manuscriptId)
    .maybeSingle();

  if (data?.chapters?.chapter_number) {
    els.startReading.textContent = `Continue Reading — Ch. ${data.chapters.chapter_number}`;
    els.startReading.href = bookHref(data.chapter_id);
  } else {
    els.startReading.textContent = 'Start Reading';
    els.startReading.href = bookHref(state.chapters[0]?.id);
  }
}

// --- Ratings + reviews, same shape as storefront.js's reader-view widget ---

// Mockup (book.js) literal: "{{avgRating}} average · {{ratingCount}} ratings
// · {{commentCount}} written reviews" -- three counts on one line, ratings
// and written reviews tracked separately since a rating doesn't require text.
function renderRatingAverage() {
  const rating = ratingStats(state.manuscript);
  els.ratingAverageRow.textContent = `★ ${rating ? rating.average.toFixed(1) : '—'} average · ${rating ? rating.count : 0} ratings · ${state.writtenReviewCount} written reviews`;
}

function renderStarInput() {
  [...els.starInput.children].forEach((btn) => {
    const filled = Number(btn.dataset.value) <= (state.myRating.rating ?? 0);
    btn.classList.toggle('star-btn-filled', filled);
    btn.setAttribute('aria-pressed', String(filled));
  });
}

// Boxed card layout (Book.dc.html): reviewer name + date on one row, then
// gold stars, then the review text. The reviewer is shown as "Reader", not a
// real display name -- readers has no public-read RLS policy on
// display_name (0006, same reasoning storefront.js documents for chapter
// comments), so there is no name to show for anyone else's review.
function renderReviewItem(review) {
  const item = document.createElement('li');
  item.className = 'book-review';

  const head = document.createElement('div');
  head.className = 'book-review-head';
  const name = document.createElement('span');
  name.className = 'book-review-name';
  name.textContent = 'Reader';
  const date = document.createElement('span');
  date.className = 'book-review-date';
  date.textContent = relativeTime(review.created_at);
  head.append(name, date);
  item.appendChild(head);

  const stars = document.createElement('div');
  stars.className = 'book-review-stars';
  stars.textContent = '★'.repeat(review.rating) + '☆'.repeat(5 - review.rating);
  item.appendChild(stars);

  const body = document.createElement('p');
  body.className = 'book-review-body';
  body.textContent = review.review_text;
  item.appendChild(body);
  return item;
}

async function loadReviews() {
  els.reviewsList.replaceChildren(emptyNote('Loading reviews…'));
  const { data, error } = await supabase
    .from('manuscript_ratings')
    .select('rating, review_text, created_at')
    .eq('manuscript_id', state.manuscriptId)
    .not('review_text', 'is', null)
    .order('created_at', { ascending: false });
  if (error) {
    els.reviewsList.replaceChildren(emptyNote(`Couldn't load reviews: ${error.message}`));
    return;
  }
  state.writtenReviewCount = data ? data.length : 0;
  renderRatingAverage();
  if (!data || data.length === 0) {
    els.reviewsList.replaceChildren(emptyNote('No reviews yet — be the first.'));
    return;
  }
  els.reviewsList.replaceChildren(...data.map(renderReviewItem));
}

async function ensureReaderRow() {
  const userId = state.session.user.id;
  const { data: existing } = await supabase.from('readers').select('*').eq('id', userId).maybeSingle();
  if (existing) return existing;
  const displayName = state.session.user.email?.split('@')[0] ?? 'Reader';
  const { data: created, error } = await supabase.from('readers').insert({ id: userId, display_name: displayName }).select('*').single();
  if (error) throw error;
  return created;
}

async function saveRating(rating, reviewText) {
  const { data, error } = await supabase
    .from('manuscript_ratings')
    .upsert(
      { manuscript_id: state.manuscriptId, reader_id: state.session.user.id, rating, review_text: reviewText || null },
      { onConflict: 'manuscript_id,reader_id' },
    )
    .select('rating, review_text')
    .single();
  if (error) {
    alert(error.message);
    return;
  }
  state.myRating = data;
  renderStarInput();
  els.reviewError.textContent = '';

  // Reflect the new rating in the average immediately.
  const { data: all } = await supabase.from('manuscript_ratings').select('rating').eq('manuscript_id', state.manuscriptId);
  state.manuscript.manuscript_ratings = all ?? [];
  renderRatingAverage();
  loadReviews();
}

async function setUpRatingWidget() {
  if (!state.session) {
    els.ratingWidget.hidden = true;
    els.ratingSigninNote.hidden = false;
    return;
  }
  els.ratingSigninNote.hidden = true;
  els.ratingWidget.hidden = false;

  await ensureReaderRow();
  const { data: mine } = await supabase
    .from('manuscript_ratings')
    .select('rating, review_text')
    .eq('manuscript_id', state.manuscriptId)
    .eq('reader_id', state.session.user.id)
    .maybeSingle();
  if (mine) {
    state.myRating = mine;
    els.reviewText.value = mine.review_text ?? '';
  }
  renderStarInput();
}

els.starInput.addEventListener('click', (e) => {
  const btn = e.target.closest('.star-btn');
  if (!btn || !state.session) return;
  saveRating(Number(btn.dataset.value), state.myRating.review_text);
});

// Mockup (book.js): star rating and written review are validated/submitted
// separately -- a star click always saves on its own (see the starInput
// listener above), while "Post Review" additionally requires both an
// existing rating and non-empty text, surfaced inline rather than via alert().
els.reviewForm.addEventListener('submit', (e) => {
  e.preventDefault();
  els.reviewError.textContent = '';
  if (!state.myRating.rating) {
    els.reviewError.textContent = 'Pick a star rating first — it saves instantly.';
    return;
  }
  const text = els.reviewText.value.trim();
  if (!text) {
    els.reviewError.textContent = 'Write a short review.';
    return;
  }
  saveRating(state.myRating.rating, text);
});

async function init() {
  if (!state.manuscriptId) {
    els.loading.textContent = 'No book specified.';
    return;
  }

  try {
    const [manuscript, chapters] = await Promise.all([loadManuscript(), loadChapters()]);
    if (!manuscript) {
      els.loading.textContent = "Couldn't find this book.";
      return;
    }
    state.manuscript = manuscript;
    state.chapters = chapters;
  } catch (error) {
    els.loading.textContent = `Couldn't load this book: ${error.message}`;
    return;
  }

  const { data } = await supabase.auth.getSession();
  state.session = data.session;

  els.loading.hidden = true;
  els.detail.hidden = false;

  renderHero();
  renderChapterList();
  renderRatingAverage();
  await Promise.all([renderStartReading(), setUpRatingWidget(), loadReviews()]);
}

// --- Header: live search dropdown + Sign In / reader-name indicator, same
// as storefront.html's header (mockup shares this header across Book and
// Storefront). The Sign In control itself links to storefront.html --
// that's the only page with the inline sign-in panel -- rather than
// duplicating the whole auth form here.
async function initHeader() {
  loadCatalog(supabase)
    .then((manuscripts) => mountSearchDropdown(els.searchInput, () => manuscripts))
    .catch(() => {});

  if (!state.session) return;
  try {
    const reader = await fetchReaderRow(supabase, state.session.user.id);
    if (reader) {
      els.readerStatus.replaceChildren(Object.assign(document.createElement('span'), { textContent: reader.display_name }));
    }
  } catch (e) {}
}

init().then(() => initHeader());

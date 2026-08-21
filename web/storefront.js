import {
  createSupabaseClient,
  loadCatalog,
  bookTagNames,
  sortByTrending,
  sortByRecentlyUpdated,
  STOREFRONT_GENRES,
  recommendedBooks,
  loadReadingProgress as fetchReadingProgress,
  buildContinueReadingEntries,
  fetchReaderRow,
  fetchFollowedWriterIds,
  fetchNotifications,
  countUnreadNotifications,
  createPosterCard,
  createContinueCard,
  createGenreTile,
  emptyNote,
  mountSearchDropdown,
  renderSessionCard,
  bookHref,
  relativeTime,
} from './catalog.js';

const supabase = createSupabaseClient();

const state = {
  session: null,
  manuscripts: [],
  chapters: [],
  currentManuscript: null,
  currentChapter: null,
  // Populated from the `readers` row once signed in. Drives the "Recommended
  // for you" shelf -- null (signed out, or signed in but hasn't saved the
  // profile quiz yet) means that shelf doesn't render at all.
  readerProfile: null,
  // Rows from reading_progress for the signed-in reader, newest first, each
  // joined with its chapter's number/title for the shelf label. Empty for a
  // signed-out reader or one with no saved progress -- the "Continue reading"
  // shelf simply doesn't render then, same null-means-hidden convention as
  // readerProfile above.
  readingProgress: [],
  // Set of writer_ids the signed-in reader follows, loaded once at sign-in
  // (loadFollows) and kept in sync locally by the follow-btn toggle handler.
  // Empty for a signed-out reader -- same null/empty-means-hidden convention
  // as readerProfile/readingProgress above.
  followedWriterIds: new Set(),
  // Mirrors the signed-in reader's readers.coins, kept in sync locally after
  // claim_daily_checkin and spend_coins_to_unlock so the locked-chapter panel
  // can decide whether to offer the coin-unlock button without a round trip.
  // null for a signed-out reader -- same null-means-hidden convention as
  // readerProfile/readingProgress above.
  readerCoins: null,
  readingTheme: localStorage.getItem('inkwell.readingTheme') || 'paper',
  fontSizePx: parseInt(localStorage.getItem('inkwell.fontSizePx') || '', 10) || 18,
  // Index into MEASURE_STEPS_CH; defaults to the 66ch step, mid-range of the
  // 60-75 character measure long-form reading research converges on.
  measureStep: Number.isInteger(parseInt(localStorage.getItem('inkwell.measureStep') || '', 10))
    ? parseInt(localStorage.getItem('inkwell.measureStep'), 10)
    : 2,
  // Anthropic.MessageParam[] sent back on every turn to /api/reader-ai/chat --
  // reset on page load (in-memory only, matching the bundle's "no history
  // persisted" bookseller prototype), not tied to reading/session state.
  booksellerMessages: [],
};

let authMode = 'signin';
let authRole = 'reader';

// Cross-page handoff for the signup form's typed display name (mockup:
// Account.dc.html's suName). Shared key with app.js/index.html -- signing up
// with role="writer" here redirects to the Studio before its ensureWriterRow
// runs, so the name has to survive the navigation.
const PENDING_NAME_KEY = 'inkwell_pending_display_name';
function stashPendingDisplayName(name) {
  if (name) localStorage.setItem(PENDING_NAME_KEY, name);
}
function consumePendingDisplayName() {
  const name = localStorage.getItem(PENDING_NAME_KEY);
  localStorage.removeItem(PENDING_NAME_KEY);
  return name;
}

const els = {
  storefront: document.querySelector('.storefront'),
  searchInput: document.getElementById('search-input'),
  readerStatus: document.getElementById('reader-status'),
  signinBtn: document.getElementById('reader-signin-btn'),
  notificationBellWrap: document.getElementById('notification-bell-wrap'),
  notificationBellBtn: document.getElementById('notification-bell-btn'),
  notificationUnreadBadge: document.getElementById('notification-unread-badge'),
  notificationPanel: document.getElementById('notification-panel'),
  notificationList: document.getElementById('notification-list'),
  authPanel: document.getElementById('reader-auth-panel'),
  authSessionCard: document.getElementById('reader-auth-session-card'),
  authSessionName: document.getElementById('reader-auth-session-name'),
  authSessionMeta: document.getElementById('reader-auth-session-meta'),
  authSessionContinue: document.getElementById('reader-auth-session-continue'),
  authSessionSignout: document.getElementById('reader-auth-session-signout'),
  authFormCard: document.getElementById('reader-auth-form-card'),
  authForm: document.getElementById('reader-auth-form'),
  authNameField: document.getElementById('reader-auth-name-field'),
  authName: document.getElementById('reader-auth-name'),
  authEmail: document.getElementById('reader-email'),
  authPassword: document.getElementById('reader-password'),
  authConfirmField: document.getElementById('reader-auth-confirm-field'),
  authConfirm: document.getElementById('reader-auth-confirm'),
  authRolePicker: document.getElementById('reader-auth-role-picker'),
  authRoleReader: document.getElementById('reader-auth-role-reader'),
  authRoleWriter: document.getElementById('reader-auth-role-writer'),
  authNote: document.getElementById('reader-auth-note'),
  authClose: document.getElementById('reader-auth-close'),
  authSubmit: document.getElementById('reader-auth-submit'),
  authTabSignin: document.getElementById('reader-auth-tab-signin'),
  authTabSignup: document.getElementById('reader-auth-tab-signup'),
  authError: document.getElementById('reader-auth-error'),
  profilePanel: document.getElementById('reader-profile-panel'),
  profileForm: document.getElementById('reader-profile-form'),
  profileGenres: document.getElementById('profile-genres'),
  profilePacing: document.getElementById('profile-pacing'),
  profileLength: document.getElementById('profile-length'),
  profileContent: document.getElementById('profile-content'),
  storefrontHeader: document.getElementById('storefront-header'),
  shelvesView: document.getElementById('shelves-view'),
  shelvesContainer: document.getElementById('shelves-container'),
  readerView: document.getElementById('reader-view'),
  readerBackLink: document.getElementById('reader-back-link'),
  backToShelves: document.getElementById('back-to-shelves'),
  chapterContent: document.getElementById('chapter-content'),
  themePaper: document.getElementById('theme-paper'),
  themeNight: document.getElementById('theme-night'),
  fontSmaller: document.getElementById('font-smaller'),
  fontLarger: document.getElementById('font-larger'),
  widthNarrower: document.getElementById('width-narrower'),
  widthWider: document.getElementById('width-wider'),
  readerProgressLabel: document.getElementById('reader-progress-label'),
  readerProgressFill: document.getElementById('reader-progress-fill'),
  unlockBtn: document.getElementById('unlock-btn'),
  followBtn: document.getElementById('follow-btn'),
  donateBtn: document.getElementById('donate-btn'),
  checkoutBanner: document.getElementById('checkout-banner'),
  booksellerWidget: document.getElementById('bookseller-widget'),
  booksellerToggle: document.getElementById('bookseller-toggle'),
  booksellerPanel: document.getElementById('bookseller-panel'),
  booksellerClose: document.getElementById('bookseller-close'),
  booksellerLog: document.getElementById('bookseller-log'),
  booksellerInput: document.getElementById('bookseller-input'),
  booksellerSend: document.getElementById('bookseller-send'),
};

function show(el) {
  el.hidden = false;
}
function hide(el) {
  el.hidden = true;
}

// Flat price for any paid chapter -- must match spend_coins_to_unlock()'s
// v_cost in supabase/migrations/0021_coin_unlocks.sql. Kept as a display-only
// constant here; the RPC is the actual source of truth and would reject an
// unlock this constant disagreed with, it just wouldn't be able to explain
// why until the click.
const COIN_UNLOCK_COST = 50;

// Target characters per line. Long-form reading research (Substack, Medium,
// Royal Road's user-set widths) converges on 60-75, so the default step sits at
// 68 with room to go narrower or wider by preference.
const MEASURE_STEPS_CHARS = [56, 62, 68, 75, 83];

// The measure is computed in px here rather than expressed in CSS `ch` because
// `ch` is the advance width of "0", which in Fraunces is ~1.36x the average prose
// character -- a nominal 66ch cap measured out at 77 characters on the live page,
// well past the intended range. Measuring the actual font and handing CSS an
// absolute px width makes the target character count mean what it says.
const PROSE_SAMPLE = 'the quick brown fox jumps over a lazy dog and then she turned toward the door ';
let measureCtx = null;

function averageProseCharPx(fontSizePx, fontFamily) {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  measureCtx.font = `${fontSizePx}px ${fontFamily}`;
  return measureCtx.measureText(PROSE_SAMPLE).width / PROSE_SAMPLE.length;
}

function applyReadingPrefs() {
  els.storefront.dataset.readingTheme = state.readingTheme;
  els.chapterContent.style.setProperty('--reading-font-size', `${state.fontSizePx}px`);

  const page = els.chapterContent.querySelector('.chapter-page');
  if (page) {
    const family = getComputedStyle(page).fontFamily;
    const targetChars = MEASURE_STEPS_CHARS[state.measureStep];
    const widthPx = Math.round(targetChars * averageProseCharPx(state.fontSizePx, family));
    els.chapterContent.style.setProperty('--reading-measure', `${widthPx}px`);
  }

  els.themePaper.setAttribute('aria-pressed', String(state.readingTheme === 'paper'));
  els.themeNight.setAttribute('aria-pressed', String(state.readingTheme === 'night'));
  els.fontSmaller.disabled = state.fontSizePx <= 14;
  els.fontLarger.disabled = state.fontSizePx >= 28;
  els.widthNarrower.disabled = state.measureStep <= 0;
  els.widthWider.disabled = state.measureStep >= MEASURE_STEPS_CHARS.length - 1;
}

// Fraunces arrives from Google Fonts asynchronously; a measure computed against
// the fallback serif would be wrong by however much the metrics differ, so
// recompute once the real font is in.
if (document.fonts?.ready) {
  document.fonts.ready.then(() => {
    if (els.chapterContent.querySelector('.chapter-page')) applyReadingPrefs();
  });
}

els.themePaper.addEventListener('click', () => {
  state.readingTheme = 'paper';
  localStorage.setItem('inkwell.readingTheme', 'paper');
  applyReadingPrefs();
});
els.themeNight.addEventListener('click', () => {
  state.readingTheme = 'night';
  localStorage.setItem('inkwell.readingTheme', 'night');
  applyReadingPrefs();
});
els.widthNarrower.addEventListener('click', () => {
  state.measureStep = Math.max(0, state.measureStep - 1);
  localStorage.setItem('inkwell.measureStep', String(state.measureStep));
  applyReadingPrefs();
});
els.widthWider.addEventListener('click', () => {
  state.measureStep = Math.min(MEASURE_STEPS_CHARS.length - 1, state.measureStep + 1);
  localStorage.setItem('inkwell.measureStep', String(state.measureStep));
  applyReadingPrefs();
});
els.fontSmaller.addEventListener('click', () => {
  state.fontSizePx = Math.max(14, state.fontSizePx - 2);
  localStorage.setItem('inkwell.fontSizePx', String(state.fontSizePx));
  applyReadingPrefs();
});
els.fontLarger.addEventListener('click', () => {
  state.fontSizePx = Math.min(28, state.fontSizePx + 2);
  localStorage.setItem('inkwell.fontSizePx', String(state.fontSizePx));
  applyReadingPrefs();
});

async function loadShelves() {
  try {
    state.manuscripts = await loadCatalog(supabase);
  } catch (error) {
    els.shelvesContainer.replaceChildren(emptyNote(`Couldn't load the shelves: ${error.message}`));
    return;
  }
  renderShelves();
}

// Six-shelf lineup matching design_handoff_inkwell_platform/Storefront.dc.html:
// Continue Reading, Hot & Trending, Browse by Genre, Recommended for You,
// Recently Updated, Full Catalogue -- each with a "More ->" link to its own
// dedicated page. No "Following" shelf here even though it's a real, working
// feature (migration 0020) -- the mockup's lineup is fixed at exactly these
// six, and following a writer is still visible via the reader's own
// activity elsewhere.
//
// filterText is no longer driven by the live header search box (that now
// opens a dropdown instead, see mountSearchDropdown in init() below, matching
// the mockup) -- it remains here only for the ?genre= deep link in
// applyDeepLinks(), which still wants "jump to the storefront pre-filtered
// to one genre" as a flat results grid.
function renderShelves(filterText = '') {
  const query = filterText.trim().toLowerCase();
  const filtered = query
    ? state.manuscripts.filter(
        (m) =>
          m.title.toLowerCase().includes(query) ||
          (m.genre ?? '').toLowerCase().includes(query) ||
          bookTagNames(m).some((tag) => tag.toLowerCase().includes(query)),
      )
    : state.manuscripts;

  els.shelvesContainer.replaceChildren();

  if (state.manuscripts.length === 0) {
    els.shelvesContainer.appendChild(
      emptyNote('No published books yet — check back once a writer publishes a chapter.'),
    );
    return;
  }

  if (query) {
    if (filtered.length === 0) {
      els.shelvesContainer.appendChild(emptyNote(`Nothing on the shelves matches “${filterText.trim()}”.`));
      return;
    }
    els.shelvesContainer.appendChild(buildGridSection('Search results', filtered));
    return;
  }

  const continuing = buildContinueReadingEntries(state.manuscripts, state.readingProgress);
  if (continuing.length > 0) {
    els.shelvesContainer.appendChild(buildContinueSection(continuing, 'continue-reading.html'));
  }

  const trending = sortByTrending(state.manuscripts).slice(0, 10);
  if (trending.length > 0) {
    els.shelvesContainer.appendChild(buildScrollSection('Hot & Trending', trending, { ranked: true, more: 'trending.html' }));
  }

  const genres = STOREFRONT_GENRES.map((name) => ({ name }));
  els.shelvesContainer.appendChild(buildGenreSection(genres, 'genres.html'));

  const recommended = recommendedBooks(state.manuscripts, state.readerProfile).slice(0, 10);
  if (recommended.length > 0) {
    els.shelvesContainer.appendChild(
      buildScrollSection('Recommended for You', recommended, { more: 'recommended.html', pills: true }),
    );
  }

  const recent = sortByRecentlyUpdated(state.manuscripts).slice(0, 10);
  if (recent.length > 0) {
    els.shelvesContainer.appendChild(
      buildScrollSection('Recently Updated', recent, { more: 'recently-updated.html', pills: true }),
    );
  }

  els.shelvesContainer.appendChild(
    buildGridSection('Full Catalogue', state.manuscripts.slice(0, 12), {
      more: 'catalogue.html',
      count: state.manuscripts.length,
      // Storefront.dc.html's own "Load more titles" button below the grid
      // (goToCatalogue), distinct from the shelf-head "More ->" link above
      // it -- the mockup has both, so this section keeps both rather than
      // treating the header link as a substitute for it.
      loadMoreHref: 'catalogue.html',
    }),
  );
}

function shelfHeader(title, { more, count } = {}) {
  const head = document.createElement('div');
  head.className = 'shelf-head';
  const h2 = document.createElement('h2');
  h2.textContent = title;
  head.appendChild(h2);

  const meta = document.createElement('div');
  meta.className = 'shelf-head-meta';
  if (typeof count === 'number') {
    const span = document.createElement('span');
    span.className = 'shelf-count';
    span.textContent = `${count} title${count === 1 ? '' : 's'}`;
    meta.appendChild(span);
  }
  if (more) {
    const link = document.createElement('a');
    link.className = 'shelf-more-link';
    link.href = more;
    link.textContent = 'More →';
    meta.appendChild(link);
  }
  head.appendChild(meta);
  return head;
}

function buildScrollSection(title, books, { ranked = false, more, pills = false } = {}) {
  const section = document.createElement('section');
  section.className = 'shelf-section';
  section.appendChild(shelfHeader(title, { more }));
  const row = document.createElement('div');
  row.className = 'shelf-scroll';
  books.forEach((book, i) =>
    row.appendChild(createPosterCard(book, { ...(ranked ? { rankLabel: String(i + 1) } : {}), pills })),
  );
  section.appendChild(row);
  return section;
}

function buildGridSection(title, books, { more, count, loadMoreHref } = {}) {
  const section = document.createElement('section');
  section.className = 'shelf-section';
  section.appendChild(shelfHeader(title, { more, count }));
  const grid = document.createElement('div');
  grid.className = 'catalogue-grid';
  books.forEach((book) => grid.appendChild(createPosterCard(book)));
  section.appendChild(grid);

  if (loadMoreHref) {
    // Storefront.dc.html's "Load more titles" button under the Full
    // Catalogue grid -- in the mockup this just navigates to the dedicated
    // catalogue page (goToCatalogue), same destination as the shelf-head
    // "More ->" link, so it's a link styled as a button rather than a
    // client-side pagination control.
    const wrap = document.createElement('div');
    wrap.className = 'load-more-row';
    const link = document.createElement('a');
    link.className = 'load-more-btn';
    link.href = loadMoreHref;
    link.textContent = 'Load more titles';
    wrap.appendChild(link);
    section.appendChild(wrap);
  }

  return section;
}

function buildContinueSection(entries, more) {
  const section = document.createElement('section');
  section.className = 'shelf-section';
  section.appendChild(shelfHeader('Continue Reading', { more }));
  const row = document.createElement('div');
  row.className = 'shelf-scroll';
  entries.forEach((entry) => row.appendChild(createContinueCard(entry)));
  section.appendChild(row);
  return section;
}

function buildGenreSection(genres, more) {
  const section = document.createElement('section');
  section.className = 'shelf-section';
  section.appendChild(shelfHeader('Browse by Genre', { more }));
  const grid = document.createElement('div');
  grid.className = 'genre-tile-grid';
  genres.forEach((genre) => grid.appendChild(createGenreTile(genre)));
  section.appendChild(grid);
  return section;
}

// Live dropdown of matches under the search box (mockup behavior), not a
// collapse of the shelves underneath -- see mountSearchDropdown's own
// comment in catalog.js. Mounted once the catalog is loaded, in init().

// targetChapterId is set when opening from the "Continue reading" shelf, so
// the reader lands back where they left off instead of at chapter 1. Falls
// back to chapter 1 if that chapter no longer exists (e.g. unpublished since).
async function openManuscript(manuscript, targetChapterId = null) {
  state.currentManuscript = manuscript;
  // Metadata only. `content` is no longer selectable by anon/authenticated (see
  // migration 0012) -- it comes from chapter_content_for_viewer() per chapter,
  // which is the single place the paywall rule is applied. Locked chapters still
  // appear in this list, so readers can see they exist and buy them.
  const { data, error } = await supabase
    .from('chapters')
    .select('id, chapter_number, title, word_count, paywall_tier')
    .eq('manuscript_id', manuscript.id)
    .order('chapter_number', { ascending: true });

  state.chapters = error ? [] : (data ?? []);
  updateFollowButton();
  hide(els.shelvesView);
  hide(els.storefrontHeader);
  show(els.readerView);
  // Bookseller stays off the chapter reader itself (design_handoff_inkwell_
  // platform README: "kept distraction-free while reading"), even if it was
  // left open on the shelves view a moment ago.
  els.booksellerPanel.hidden = true;
  hide(els.booksellerWidget);
  // Reader.dc.html's back link reads "← {{book.title}}" and goes to the book
  // detail page, not the shelves -- book.html now carries this manuscript's
  // full detail (chapters, reviews), so that's the real "chapter list".
  els.readerBackLink.textContent = `← ${manuscript.title}`;
  els.readerBackLink.href = `book.html?id=${encodeURIComponent(manuscript.id)}`;
  if (state.chapters.length > 0) {
    const target = targetChapterId ? state.chapters.find((c) => c.id === targetChapterId) : null;
    selectChapter(target ?? state.chapters[0]);
  } else {
    els.chapterContent.replaceChildren(
      Object.assign(document.createElement('p'), {
        className: 'empty-note',
        textContent: 'No published chapters yet for this book.',
      }),
    );
  }
}

// No persistent chapter-list sidebar (Reader.dc.html has none) -- a reader
// picks a chapter from the book detail page (book.html) and moves chapter to
// chapter from there via the "Chapter list" link in the nav row below.

// A scene break in a manuscript is conventionally a line holding only a
// divider glyph -- rendered as a typographic break rather than a stray
// paragraph of asterisks.
const SCENE_BREAK_RE = /^\s*(?:[*#~•]|\*\s*\*\s*\*|-{3,}|_{3,}|<hr\s*\/?>)\s*$/i;

function renderLockedChapter(chapter, page) {
  const lock = document.createElement('div');
  lock.className = 'chapter-locked';

  const heading = document.createElement('h2');
  heading.className = 'chapter-locked-title';
  heading.textContent = 'This chapter is locked';
  lock.appendChild(heading);

  const body = document.createElement('p');
  body.textContent = chapter.word_count
    ? `${chapter.word_count.toLocaleString()} words, unlocked once. Your purchase goes to the writer.`
    : 'Unlock this chapter to read it. Your purchase goes to the writer.';
  lock.appendChild(body);

  // Coins-OR-Stripe: this is an alternative to the "Unlock chapter" Stripe
  // button in the toolbar (els.unlockBtn), not a replacement -- see
  // supabase/migrations/0021_coin_unlocks.sql. Only offered to a signed-in
  // reader; a signed-out visitor has no coins to spend and should hit the
  // sign-in prompt via the Stripe button same as before.
  if (state.session) {
    const coinRow = document.createElement('p');
    coinRow.className = 'chapter-locked-coins';
    const haveEnough = state.readerCoins !== null && state.readerCoins >= COIN_UNLOCK_COST;

    const coinBtn = document.createElement('button');
    coinBtn.type = 'button';
    coinBtn.className = 'theme-btn coin-unlock-btn';
    coinBtn.textContent = `Unlock for ${COIN_UNLOCK_COST} coins`;
    coinBtn.disabled = !haveEnough;
    coinBtn.addEventListener('click', () => handleCoinUnlock(chapter, coinBtn));
    coinRow.appendChild(coinBtn);

    const balanceNote = document.createElement('span');
    balanceNote.className = 'chapter-locked-coins-balance';
    balanceNote.textContent =
      state.readerCoins === null
        ? ''
        : haveEnough
          ? `You have ${state.readerCoins} coins.`
          : `You have ${state.readerCoins} coins -- check in daily to earn more.`;
    coinRow.appendChild(balanceNote);

    lock.appendChild(coinRow);
  }

  page.appendChild(lock);
}

// Spends coins via the SECURITY DEFINER RPC (atomic balance-check-and-
// decrement server-side -- see 0021_coin_unlocks.sql), then re-selects the
// chapter so it re-fetches through chapter_content_for_viewer() and renders
// unlocked, exactly as if a Stripe purchase had just completed.
async function handleCoinUnlock(chapter, triggerBtn) {
  if (triggerBtn) triggerBtn.disabled = true;
  const { data, error } = await supabase.rpc('spend_coins_to_unlock', { p_chapter_id: chapter.id });
  if (error) {
    alert(error.message);
    if (triggerBtn) triggerBtn.disabled = false;
    return;
  }
  const result = Array.isArray(data) ? data[0] : data;
  if (typeof result.coins_remaining === 'number') {
    state.readerCoins = result.coins_remaining;
  }
  if (!result.unlocked) {
    alert(result.message ?? "Couldn't unlock this chapter.");
    if (triggerBtn) triggerBtn.disabled = false;
    return;
  }
  await selectChapter(chapter);
}

// `content` is fetched separately via chapter_content_for_viewer() rather than
// coming with the chapter row, so this takes it as an argument. A null means the
// viewer isn't entitled to it -- render the lock instead of prose.
function renderChapterBody(chapter, content) {
  const page = document.createElement('div');
  page.className = 'chapter-page';

  // Reader.dc.html's caption + H1: "Chapter N of Total" above the BOOK
  // TITLE as the heading -- not the chapter's own title/number, which the
  // mockup never surfaces on this page at all.
  const caption = document.createElement('p');
  caption.className = 'chapter-caption';
  caption.textContent = `Chapter ${chapter.chapter_number} of ${state.chapters.length}`;
  page.appendChild(caption);

  const heading = document.createElement('h1');
  heading.className = 'chapter-heading';
  heading.textContent = state.currentManuscript?.title ?? `Chapter ${chapter.chapter_number}`;
  page.appendChild(heading);

  if (content === null) {
    renderLockedChapter(chapter, page);
    page.appendChild(renderChapterNav(chapter));
    els.chapterContent.replaceChildren(page);
    els.chapterContent.scrollTop = 0;
    return page;
  }

  // Split on blank lines into real <p> elements. Previously the whole chapter
  // was one text node under `white-space: pre-wrap`, which meant paragraph
  // spacing was whatever line-height happened to be -- unadjustable.
  const blocks = (content || '').split(/\n\s*\n/);
  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    if (SCENE_BREAK_RE.test(trimmed)) {
      page.appendChild(Object.assign(document.createElement('hr'), { className: 'scene-break' }));
      continue;
    }
    const p = document.createElement('p');
    // Single newlines inside a paragraph are soft wraps in the source, but a
    // hard line break is meaningful in verse or address blocks -- preserve them.
    trimmed.split('\n').forEach((line, i) => {
      if (i > 0) p.appendChild(document.createElement('br'));
      p.appendChild(document.createTextNode(line));
    });
    page.appendChild(p);
  }

  page.appendChild(renderChapterNav(chapter));
  els.chapterContent.replaceChildren(page);
  els.chapterContent.scrollTop = 0;
  return page;
}

// Reader.dc.html's three-item footer row: Previous / "Chapter list" (back to
// the book page) / Next. On the last chapter, Next doesn't disable -- it
// turns into a raised, always-clickable link back to the book page (mockup:
// background var(--raised) rather than a disabled button), same as Previous
// clamps to chapter 1 rather than disabling on the mockup's own logic.
function renderChapterNav(chapter) {
  const index = state.chapters.findIndex((c) => c.id === chapter.id);
  const prev = index > 0 ? state.chapters[index - 1] : null;
  const next = index >= 0 && index < state.chapters.length - 1 ? state.chapters[index + 1] : null;
  const bookHref = `book.html?id=${encodeURIComponent(state.currentManuscript.id)}`;

  const nav = document.createElement('div');
  nav.className = 'chapter-nav';

  const prevBtn = document.createElement('button');
  prevBtn.className = 'chapter-nav-btn';
  prevBtn.textContent = '← Previous';
  prevBtn.disabled = !prev;
  if (prev) prevBtn.addEventListener('click', () => selectChapter(prev));
  nav.appendChild(prevBtn);

  const chapterListLink = document.createElement('a');
  chapterListLink.className = 'chapter-nav-list-link';
  chapterListLink.href = bookHref;
  chapterListLink.textContent = 'Chapter list';
  nav.appendChild(chapterListLink);

  if (next) {
    const nextBtn = document.createElement('button');
    nextBtn.className = 'chapter-nav-btn chapter-nav-btn-primary';
    nextBtn.textContent = 'Next →';
    nextBtn.addEventListener('click', () => selectChapter(next));
    nav.appendChild(nextBtn);
  } else {
    const nextLink = document.createElement('a');
    nextLink.className = 'chapter-nav-btn chapter-nav-btn-raised';
    nextLink.href = bookHref;
    nextLink.textContent = 'Next →';
    nav.appendChild(nextLink);
  }

  return nav;
}

// The inline rating/reviews widget was removed from this view -- Reader.dc.html
// has nothing resembling it (reviews only ever live on the book detail page,
// book.html/book.js, which already had its own copy of that widget). Chapter
// comments were removed at the same time but are added back below: unlike
// reviews there's no other page they'd belong on, and chapter_comments
// (migration 0022) was fully built -- RLS included -- with no UI anywhere
// ever wired to it. Real functional gap, not a mockup-fidelity choice.

const COMMENT_MAX_CHARS = 5000;

async function loadChapterComments(chapterId) {
  const { data, error } = await supabase
    .from('chapter_comments')
    .select('id, reader_id, body, created_at')
    .eq('chapter_id', chapterId)
    .order('created_at', { ascending: true });
  return error ? [] : (data ?? []);
}

// readers has no public-read RLS policy on display_name (same wall book.js's
// renderReviewItem hits for review authorship) -- "You" for the signed-in
// reader's own comment, "Reader" for everyone else's, same convention.
function renderCommentItem(comment) {
  const item = document.createElement('li');
  item.className = 'comment-item';

  const head = document.createElement('div');
  head.className = 'comment-item-head';
  const name = document.createElement('span');
  name.className = 'comment-item-name';
  name.textContent = state.session && comment.reader_id === state.session.user.id ? 'You' : 'Reader';
  const date = document.createElement('span');
  date.className = 'comment-item-date';
  date.textContent = relativeTime(comment.created_at);
  head.append(name, date);

  const body = document.createElement('p');
  body.className = 'comment-item-body';
  body.textContent = comment.body;

  item.append(head, body);
  return item;
}

// Appended into the same .chapter-page div renderChapterBody() builds, after
// the prev/next nav -- called separately (not from inside renderChapterBody)
// because loading the comment list is async and renderChapterBody isn't.
// Only ever called for an unlocked chapter (selectChapter skips this when
// content is null) -- RLS would also refuse a comment INSERT on a chapter
// the reader can't access (reader_can_access_chapter(), 0022's WITH CHECK),
// but there's no reason to show the form at all on a chapter a reader can't
// read yet.
async function renderCommentsSection(chapter, page) {
  const section = document.createElement('section');
  section.className = 'chapter-comments';

  const heading = document.createElement('h2');
  heading.className = 'comments-heading';
  heading.textContent = 'Comments';
  section.appendChild(heading);

  if (state.session) {
    const form = document.createElement('form');
    form.className = 'comment-form';
    const textarea = document.createElement('textarea');
    textarea.className = 'comment-textarea';
    textarea.placeholder = 'Add a comment…';
    textarea.maxLength = COMMENT_MAX_CHARS;
    textarea.rows = 3;
    const submitBtn = document.createElement('button');
    submitBtn.type = 'submit';
    submitBtn.className = 'btn btn-primary';
    submitBtn.textContent = 'Post';
    const errorNote = document.createElement('p');
    errorNote.className = 'error';
    errorNote.hidden = true;
    form.append(textarea, submitBtn, errorNote);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = textarea.value.trim();
      if (!body) return;
      submitBtn.disabled = true;
      const { data, error } = await supabase
        .from('chapter_comments')
        .insert({ chapter_id: chapter.id, reader_id: state.session.user.id, body })
        .select('id, reader_id, body, created_at')
        .single();
      submitBtn.disabled = false;
      if (error) {
        errorNote.textContent = error.message;
        errorNote.hidden = false;
        return;
      }
      errorNote.hidden = true;
      textarea.value = '';
      list.querySelector('.empty-note')?.remove();
      list.appendChild(renderCommentItem(data));
      heading.textContent = `Comments (${list.querySelectorAll('.comment-item').length})`;
    });
    section.appendChild(form);
  } else {
    section.appendChild(emptyNote('Sign in to leave a comment.'));
  }

  const list = document.createElement('ul');
  list.className = 'comment-list';
  section.appendChild(list);
  page.appendChild(section);

  const comments = await loadChapterComments(chapter.id);
  heading.textContent = `Comments (${comments.length})`;
  if (comments.length === 0) {
    list.appendChild(emptyNote('No comments yet — be the first.'));
  } else {
    for (const c of comments) list.appendChild(renderCommentItem(c));
  }
}

function updateReaderProgress(chapter) {
  const index = state.chapters.findIndex((c) => c.id === chapter.id);
  const total = state.chapters.length;
  if (index < 0 || total === 0) {
    els.readerProgressLabel.textContent = '';
    els.readerProgressFill.style.width = '0%';
    return;
  }
  els.readerProgressLabel.textContent = `Chapter ${index + 1} of ${total}`;
  els.readerProgressFill.style.width = `${Math.round(((index + 1) / total) * 100)}%`;
}

async function selectChapter(chapter) {
  state.currentChapter = chapter;
  updateReaderProgress(chapter);

  // The server decides entitlement, not this code: a null result means locked.
  // Deliberately no client-side guess based on paywall_tier -- that was exactly
  // the mistake that left the paywall open.
  const { data: content, error } = await supabase.rpc('chapter_content_for_viewer', { p_chapter_id: chapter.id });

  if (error) {
    els.chapterContent.replaceChildren(
      Object.assign(document.createElement('p'), {
        className: 'empty-note',
        textContent: `Couldn't load this chapter: ${error.message}`,
      }),
    );
    return;
  }

  const locked = content === null;
  const page = renderChapterBody(chapter, content);
  applyReadingPrefs();

  // Only count a read the reader could actually do.
  if (!locked) {
    renderCommentsSection(chapter, page);
    recordRead(chapter);
    recordProgress(chapter);
  }

  els.unlockBtn.hidden = !locked;
}

// Engagement signal behind Arena ranking. Fire-and-forget with the conflict
// ignored: the (chapter_id, reader_id) primary key means a re-read is a
// duplicate-key no-op rather than an inflated count, so there's nothing to
// surface to the reader either way.
function recordRead(chapter) {
  if (!state.session) return;
  supabase
    .from('chapter_reads')
    .insert({ chapter_id: chapter.id, reader_id: state.session.user.id })
    .then(() => {});
}

// Powers the "Continue reading" shelf. One row per reader-per-book (see
// 0019's primary key), so this is an upsert, not an insert -- re-reading an
// earlier chapter after a later one deliberately overwrites the saved spot
// with wherever the reader actually is now. Fire-and-forget, same as
// recordRead() above: a failed save here shouldn't interrupt reading.
function recordProgress(chapter) {
  if (!state.session || !state.currentManuscript) return;
  const manuscriptId = state.currentManuscript.id;
  const updatedAt = new Date().toISOString();
  supabase
    .from('reading_progress')
    .upsert(
      { reader_id: state.session.user.id, manuscript_id: manuscriptId, chapter_id: chapter.id, updated_at: updatedAt },
      { onConflict: 'reader_id,manuscript_id' },
    )
    .then(() => {});

  // Update the local cache too (not just the server row), so the "Continue
  // reading" shelf reflects this chapter the moment the reader steps back to
  // the shelves view, rather than only after the next full page load.
  const cached = state.readingProgress.find((p) => p.manuscript_id === manuscriptId);
  const chaptersMeta = { chapter_number: chapter.chapter_number, title: chapter.title };
  if (cached) {
    cached.chapter_id = chapter.id;
    cached.updated_at = updatedAt;
    cached.chapters = chaptersMeta;
  } else {
    state.readingProgress.unshift({ manuscript_id: manuscriptId, chapter_id: chapter.id, updated_at: updatedAt, chapters: chaptersMeta });
  }
}

els.backToShelves.addEventListener('click', () => {
  hide(els.readerView);
  show(els.storefrontHeader);
  show(els.shelvesView);
  show(els.booksellerWidget);
  renderShelves();
});

// --- Author follow ---------------------------------------------------------
// Relationship + UI only, per the product brief -- no email/push here.
// There's no dedicated "Following" shelf on the storefront (the mockup's
// six-shelf lineup is fixed and has no counterpart for it) -- this is how a
// reader signals interest in an author until Inkwell has transactional email.

function updateFollowButton() {
  if (!state.session) {
    hide(els.followBtn);
    return;
  }
  show(els.followBtn);
  const following = state.currentManuscript ? state.followedWriterIds.has(state.currentManuscript.writer_id) : false;
  els.followBtn.textContent = following ? 'Following' : 'Follow author';
  els.followBtn.setAttribute('aria-pressed', String(following));
}

// Just the writer_ids -- nothing else about the follow row is needed
// client-side, unlike loadReadingProgress's join for a shelf label.
async function loadFollows() {
  state.followedWriterIds = await fetchFollowedWriterIds(supabase, state.session.user.id);
}

els.followBtn.addEventListener('click', async () => {
  if (!state.session || !state.currentManuscript) return;
  const readerId = state.session.user.id;
  const writerId = state.currentManuscript.writer_id;
  const isFollowing = state.followedWriterIds.has(writerId);

  els.followBtn.disabled = true;
  try {
    if (isFollowing) {
      const { error } = await supabase.from('follows').delete().eq('reader_id', readerId).eq('writer_id', writerId);
      if (error) throw error;
      state.followedWriterIds.delete(writerId);
    } else {
      // NOTE: this is the follow-insert site a future notification trigger
      // (e.g. "a reader followed you" for the writer, or "new chapter" for
      // the reader) would hook into once Inkwell has transactional email --
      // see CLAUDE.md and the migration 0020 header. No such infrastructure
      // exists yet, so this is a bare insert.
      const { error } = await supabase.from('follows').insert({ reader_id: readerId, writer_id: writerId });
      if (error) throw error;
      state.followedWriterIds.add(writerId);
    }
  } catch (err) {
    alert(err.message);
  } finally {
    els.followBtn.disabled = false;
    updateFollowButton();
  }
});

// --- Reader auth (same Supabase project as the Studio; a person can be
// both a writer and a reader) ---

els.signinBtn.addEventListener('click', () => {
  if (!els.authPanel.hidden) {
    hide(els.authPanel);
    return;
  }
  // Account.dc.html shows the "Signed in as" card instead of the form
  // whenever a session already exists -- relevant here if sign-in completed
  // on the Studio and this tab's in-memory state.session just hasn't been
  // set from a fresh getSession() yet.
  if (state.session) {
    showSessionCard();
  } else {
    show(els.authFormCard);
    hide(els.authSessionCard);
  }
  show(els.authPanel);
});

els.authClose.addEventListener('click', () => hide(els.authPanel));

function showSessionCard() {
  renderSessionCard(state.session, { nameEl: els.authSessionName, metaEl: els.authSessionMeta, fallbackName: 'Reader', metaSuffix: 'Reader' });
  hide(els.authFormCard);
  show(els.authSessionCard);
}

els.authSessionContinue.addEventListener('click', () => hide(els.authPanel));

els.authSessionSignout.addEventListener('click', async () => {
  await supabase.auth.signOut();
  state.session = null;
  hide(els.authPanel);
  window.location.reload();
});

function setAuthMode(mode) {
  authMode = mode;
  const isSignup = mode === 'signup';
  els.authSubmit.textContent = isSignup ? 'Create Account' : 'Log In';
  els.authTabSignin.classList.toggle('active', !isSignup);
  els.authTabSignin.setAttribute('aria-selected', String(!isSignup));
  els.authTabSignup.classList.toggle('active', isSignup);
  els.authTabSignup.setAttribute('aria-selected', String(isSignup));
  els.authNameField.hidden = !isSignup;
  els.authConfirmField.hidden = !isSignup;
  els.authRolePicker.hidden = !isSignup;
  els.authNote.hidden = isSignup;
  els.authError.textContent = '';
}

function setAuthRole(role) {
  authRole = role;
  els.authRoleReader.classList.toggle('active', role === 'reader');
  els.authRoleWriter.classList.toggle('active', role === 'writer');
}

els.authTabSignin.addEventListener('click', () => setAuthMode('signin'));
els.authTabSignup.addEventListener('click', () => setAuthMode('signup'));
els.authRoleReader.addEventListener('click', () => setAuthRole('reader'));
els.authRoleWriter.addEventListener('click', () => setAuthRole('writer'));

els.authForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.authError.textContent = '';
  const email = els.authEmail.value.trim();
  const password = els.authPassword.value;

  if (authMode === 'signup') {
    const name = els.authName.value.trim();
    if (!name) {
      els.authError.textContent = 'Enter a display name.';
      return;
    }
    if (password !== els.authConfirm.value) {
      els.authError.textContent = "Passwords don't match.";
      return;
    }
  }

  const { data, error } =
    authMode === 'signin' ? await supabase.auth.signInWithPassword({ email, password }) : await supabase.auth.signUp({ email, password });

  if (error) {
    els.authError.textContent = error.message;
    return;
  }
  if (!data.session) {
    els.authError.textContent = 'Check your email to confirm your account, then sign in.';
    return;
  }
  state.session = data.session;

  if (authMode === 'signup') {
    stashPendingDisplayName(els.authName.value.trim());
    if (authRole === 'writer') {
      // Chose "I'm a Writer" while signing up from Browse -- hand off to the
      // Studio, same as Account.dc.html's nextHref routing.
      window.location.href = 'index.html';
      return;
    }
  }
  hide(els.authPanel);
  await onReaderSignedIn();
});

async function ensureReaderRow() {
  const userId = state.session.user.id;
  const existing = await fetchReaderRow(supabase, userId);
  if (existing) return existing;

  // The signup form's "Display name" field (Account.dc.html suName) is
  // stashed via stashPendingDisplayName() rather than passed as an argument,
  // since ensureReaderRow also runs on a plain sign-in / session-restore
  // path where there's no form to read from.
  const pendingName = consumePendingDisplayName();
  const displayName = pendingName || state.session.user.email?.split('@')[0] || 'Reader';
  const { data: created, error } = await supabase.from('readers').insert({ id: userId, display_name: displayName }).select('*').single();
  if (error) throw error;
  return created;
}

// Joined with chapters(chapter_number, title) for the shelf label -- see
// catalog.js's loadReadingProgress for the actual query.
async function loadReadingProgress() {
  state.readingProgress = await fetchReadingProgress(supabase, state.session.user.id);
}

// --- Notifications -----------------------------------------------------
// New-chapter alerts for authors the reader follows (see follows in
// storefront.js's follow-btn handler and publishChapter.ts's notifyFollowers
// fan-out). In-app only, deliberately -- email would need a transactional
// email provider account that doesn't exist yet, a separately tracked gap.

async function refreshNotificationBadge() {
  const unread = await countUnreadNotifications(supabase, state.session.user.id);
  if (unread > 0) {
    els.notificationUnreadBadge.textContent = unread > 99 ? '99+' : String(unread);
    show(els.notificationUnreadBadge);
  } else {
    hide(els.notificationUnreadBadge);
  }
}

function renderNotificationList(notifications) {
  els.notificationList.innerHTML = '';
  if (notifications.length === 0) {
    els.notificationList.appendChild(emptyNote('No notifications yet — follow an author to hear about new chapters.'));
    return;
  }
  for (const n of notifications) {
    const item = document.createElement('a');
    item.className = 'notification-item' + (n.read_at ? '' : ' notification-item-unread');
    item.href = n.manuscripts ? bookHref(n.manuscripts.id) : '#';

    const title = document.createElement('div');
    title.className = 'notification-item-title';
    const chapterLabel = n.chapters ? `Chapter ${n.chapters.chapter_number}${n.chapters.title ? `: ${n.chapters.title}` : ''}` : 'A new chapter';
    title.textContent = n.manuscripts ? `${n.manuscripts.title} — ${chapterLabel}` : chapterLabel;

    const meta = document.createElement('div');
    meta.className = 'notification-item-meta';
    meta.textContent = relativeTime(n.created_at);

    item.append(title, meta);
    els.notificationList.appendChild(item);
  }
}

async function loadNotifications() {
  const notifications = await fetchNotifications(supabase, state.session.user.id);
  renderNotificationList(notifications);
  await refreshNotificationBadge();
}

els.notificationBellBtn.addEventListener('click', async () => {
  const opening = els.notificationPanel.hidden;
  if (opening) {
    show(els.notificationPanel);
    els.notificationBellBtn.setAttribute('aria-expanded', 'true');
    // Mark everything currently unread as read on open, then re-render so
    // the highlight/badge clear immediately -- a reader opening the panel is
    // the signal that they've seen these, same as most inbox UIs.
    await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('reader_id', state.session.user.id).is('read_at', null);
    await loadNotifications();
  } else {
    hide(els.notificationPanel);
    els.notificationBellBtn.setAttribute('aria-expanded', 'false');
  }
});

document.addEventListener('click', (e) => {
  if (els.notificationPanel.hidden) return;
  if (els.notificationBellWrap.contains(e.target)) return;
  hide(els.notificationPanel);
  els.notificationBellBtn.setAttribute('aria-expanded', 'false');
});

async function onReaderSignedIn() {
  const reader = await ensureReaderRow();
  await loadReadingProgress();
  await loadFollows();
  updateFollowButton();
  els.readerStatus.innerHTML = '';
  const nameEl = document.createElement('span');
  nameEl.textContent = reader.display_name;
  els.readerStatus.appendChild(nameEl);

  show(els.notificationBellWrap);
  await refreshNotificationBadge();

  // Balance is tracked even though there's no toolbar coins badge/check-in
  // button on this page anymore (mockup has neither) -- it still backs the
  // coin-unlock option inside the locked-chapter panel (renderLockedChapter),
  // which is part of the protected paywall gate, not a mockup-fidelity item.
  state.readerCoins = reader.coins;

  // pacing_preference standing in for "has the reader completed the profile
  // quiz" is the same completeness check the "Recommended for you" shelf
  // relies on below -- both treat the four-question quiz as all-or-nothing.
  // Either way, re-render: "Continue reading" doesn't depend on the quiz, so
  // it must show up even for a reader who hasn't completed it yet.
  if (!reader.pacing_preference) {
    show(els.profilePanel);
  } else {
    state.readerProfile = reader;
  }
  renderShelves();

  // A reader can sign in while a chapter is already open (the auth panel is
  // always available in the header, not just between chapters). Re-running
  // selectChapter re-fetches entitlement against the now-signed-in session --
  // relevant if the chapter was showing locked because there was no session
  // to check coin balance/purchases against.
  if (state.currentChapter) {
    selectChapter(state.currentChapter);
  }
}

// Note: the Bookseller AI chat panel (see "The Bookseller" section below) was
// reinstated per design_handoff_inkwell_platform's newer bundle, which
// specifies it as a floating bottom-right bubble on every browsing page --
// an earlier pass had removed it entirely to match an older mockup that had
// no such surface at all. The daily-check-in coins toolbar is still absent
// (this newer bundle has no toolbar coins badge/check-in button either);
// its server-side piece (claim_daily_checkin RPC) is untouched.
// state.readerCoins above still gets populated on sign-in so the coin-unlock
// button inside a locked chapter (part of the protected paywall gate, not a
// mockup-fidelity concern) keeps working for whatever balance a reader
// already has.

// Scaffold only: there's no writer-facing price-setting UI yet (the schema
// has no tier-to-price table -- see src/routes/stripe.ts), so the amount is
// asked here at checkout time rather than read from a stored price.
async function startCheckout(path, body) {
  if (!state.session) {
    alert('Sign in to continue.');
    return;
  }
  const response = await fetch(`${window.INKWELL_CONFIG.API_BASE_URL}/api/stripe${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state.session.access_token}` },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) {
    alert(data.error ?? 'Checkout could not be started.');
    return;
  }
  window.location.href = data.url;
}

els.unlockBtn.addEventListener('click', () => {
  if (!state.currentChapter) return;
  const dollars = prompt('Unlock price in USD (e.g. 2.99):', '2.99');
  const amountUsdCents = Math.round(parseFloat(dollars) * 100);
  if (!Number.isFinite(amountUsdCents) || amountUsdCents <= 0) return;
  startCheckout('/checkout/unlock', { chapterId: state.currentChapter.id, amountUsdCents });
});

els.donateBtn.addEventListener('click', () => {
  if (!state.currentManuscript) return;
  const dollars = prompt('Donation amount in USD (e.g. 5.00):', '5.00');
  const amountUsdCents = Math.round(parseFloat(dollars) * 100);
  if (!Number.isFinite(amountUsdCents) || amountUsdCents <= 0) return;
  startCheckout('/checkout/donation', { writerId: state.currentManuscript.writer_id, manuscriptId: state.currentManuscript.id, amountUsdCents });
});

// --- The Bookseller (reader-facing AI assistant) ---------------------------
// design_handoff_inkwell_platform README: "a floating chat bubble, bottom-
// right, closed by default, on every reader-facing browsing page ... wire it
// to the real, already-live /api/reader-ai/chat" (docs/inkwell-context-and-
// agents.md confirms that route is fully functional and verified, just
// previously unreachable from any UI). Deliberately absent from the embedded
// reader view (see toggling in openManuscript/backToShelves below) -- kept
// distraction-free while reading, matching the bundle's spec.

function appendBooksellerBubble(text, variant) {
  const bubble = document.createElement('div');
  bubble.className = `bookseller-bubble bookseller-bubble-${variant}`;
  bubble.textContent = text;
  els.booksellerLog.appendChild(bubble);
  els.booksellerLog.scrollTop = els.booksellerLog.scrollHeight;
  return bubble;
}

els.booksellerToggle.addEventListener('click', () => {
  els.booksellerPanel.hidden = !els.booksellerPanel.hidden;
  if (!els.booksellerPanel.hidden) els.booksellerInput.focus();
});
els.booksellerClose.addEventListener('click', () => {
  els.booksellerPanel.hidden = true;
});

async function sendBooksellerMessage() {
  const text = els.booksellerInput.value.trim();
  if (!text) return;

  // The route requires a signed-in reader with a `readers` row (readerAi.ts:
  // 401 unauthenticated / 403 reader_profile_required) -- a signed-out
  // visitor gets a prompt to sign in instead of a failed fetch.
  if (!state.session) {
    appendBooksellerBubble(text, 'user');
    els.booksellerInput.value = '';
    appendBooksellerBubble('Sign in to ask the Bookseller something -- use the Sign In button up top.', 'notice');
    return;
  }

  els.booksellerInput.value = '';
  els.booksellerSend.disabled = true;
  els.booksellerInput.disabled = true;

  appendBooksellerBubble(text, 'user');
  state.booksellerMessages.push({ role: 'user', content: text });

  try {
    const response = await fetch(`${window.INKWELL_CONFIG.API_BASE_URL}/api/reader-ai/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${state.session.access_token}`,
      },
      body: JSON.stringify({ messages: state.booksellerMessages }),
    });
    const data = await response.json();

    if (!response.ok) {
      appendBooksellerBubble(data.message || data.error || "Couldn't reach the Bookseller.", 'notice');
      // Don't leave an un-answered user turn in the history sent next time.
      state.booksellerMessages.pop();
      return;
    }

    const replyText = (data.content ?? [])
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n');
    state.booksellerMessages.push({ role: 'assistant', content: data.content });
    appendBooksellerBubble(replyText || "(No reply.)", 'assistant');
  } catch (err) {
    appendBooksellerBubble(`Couldn't reach the Bookseller: ${err.message}`, 'notice');
    state.booksellerMessages.pop();
  } finally {
    els.booksellerSend.disabled = false;
    els.booksellerInput.disabled = false;
    els.booksellerInput.focus();
  }
}

els.booksellerSend.addEventListener('click', sendBooksellerMessage);
els.booksellerInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') sendBooksellerMessage();
});

els.profileForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const genres = els.profileGenres.value
    .split(',')
    .map((g) => g.trim())
    .filter(Boolean);

  const { data, error } = await supabase.rpc('update_reader_profile', {
    p_display_name: null,
    p_favorite_genres: genres.length ? genres : null,
    p_pacing_preference: els.profilePacing.value,
    p_preferred_length: els.profileLength.value,
    p_content_tolerance: els.profileContent.value,
  });
  if (error) {
    alert(error.message);
    return;
  }
  hide(els.profilePanel);
  // update_reader_profile returns a single readers row, not a set, but match
  // claim_daily_checkin's defensiveness here rather than assume the exact
  // shape PostgREST hands back for a scalar-composite RPC.
  state.readerProfile = Array.isArray(data) ? data[0] : data;
  renderShelves();
});

// checkout.sessions.create's success_url/cancel_url both land back here with
// ?purchase=/?donation= (see src/routes/stripe.ts) -- without this the
// reader gets no visible confirmation after returning from Stripe. This is
// UI feedback only, not proof of payment: the transaction row only becomes
// "completed" once the webhook fires, independent of this redirect.
function handleCheckoutRedirect() {
  const params = new URLSearchParams(window.location.search);
  const purchase = params.get('purchase');
  const donation = params.get('donation');
  if (!purchase && !donation) return;

  const kind = purchase ? 'Unlock' : 'Donation';
  const outcome = purchase ?? donation;
  els.checkoutBanner.textContent =
    outcome === 'success'
      ? `${kind} payment submitted. It'll show as unlocked once Stripe confirms the payment.`
      : `${kind} was cancelled — nothing was charged.`;
  els.checkoutBanner.className = outcome === 'success' ? 'status-banner success' : 'status-banner info';
  show(els.checkoutBanner);

  window.history.replaceState({}, '', window.location.pathname);
}

// Deep links from the six dedicated shelf pages (continue-reading.html,
// trending.html, etc.): every card there is a plain
// <a href="storefront.html?book=<id>"> (see catalog.js's bookHref) rather
// than a JS click handler, since those are separate documents. This is
// where storefront.html picks the param back up once its own catalog has
// loaded.
//
// ?genre=<name> is a second, independent entry point kept for anything that
// still wants "jump to the storefront with its search box pre-filled to a
// genre" (a plain search-filter re-sort, not a dedicated page) -- genre
// tiles/tags themselves now link to genre.html?name=<genre> instead (see
// catalog.js's createGenreTile), which does an exact/related-genre match
// against the real catalog rather than a substring search filter.
function applyDeepLinks() {
  const params = new URLSearchParams(window.location.search);
  const bookId = params.get('book');
  const genre = params.get('genre');
  // Set by book.html's "Start Reading" / "Continue at Ch. X" button and its
  // per-chapter list links -- a chapter id, so openManuscript can hand it
  // straight to its existing targetChapterId lookup (same one the "Continue
  // reading" shelf card already uses).
  const chapterId = params.get('ch');

  if (bookId) {
    const manuscript = state.manuscripts.find((m) => m.id === bookId);
    if (manuscript) {
      openManuscript(manuscript, chapterId || null);
    }
    return;
  }
  if (genre) {
    els.searchInput.value = genre;
    renderShelves(genre);
  }
}

async function init() {
  applyReadingPrefs();
  handleCheckoutRedirect();
  mountSearchDropdown(els.searchInput, () => state.manuscripts);
  await loadShelves();
  applyDeepLinks();

  const { data } = await supabase.auth.getSession();
  state.session = data.session;
  if (state.session) {
    await onReaderSignedIn();
  }
}

init();

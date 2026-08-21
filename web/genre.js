// Single-genre page (design_handoff_inkwell_platform/Genre.dc.html).
// Reached via ?name=<genre> from any genre tile/tag in the app. Public --
// no sign-in required, same as every other shelf page.
//
// Matching (mirrors Genre.dc.html's single-tier match + single fallback
// message, not a multi-tier "related genre" UI): manuscripts.genre is a
// plain text column with no fixed vocabulary (per the build brief), so this
// matches a book whose .genre or manuscript_tags either equals the
// requested genre name directly, or equals its bucketed parent genre (see
// genre-buckets.js) -- both count as "this genre" with no note shown, same
// as the mockup's `b.genre === genreName || b.genre === bucket`. Only when
// that combined match is empty does the page fall back to the full
// catalogue, with exactly the one fallback message the mockup shows.
import { createSupabaseClient, loadCatalog, bookTagNames, createPosterCard, emptyNote, mountSearchDropdown } from './catalog.js';
import { lookupParentGenre } from './genre-buckets.js';

const supabase = createSupabaseClient();
const container = document.getElementById('page-container');
const countEl = document.getElementById('page-count');
const titleEl = document.getElementById('genre-title');
const fallbackNoteEl = document.getElementById('fallback-note');

let loadedBooks = [];
mountSearchDropdown(document.getElementById('search-input'), () => loadedBooks);

function normalize(name) {
  return (name || '').trim().toLowerCase();
}

function matchesGenre(book, name) {
  const target = normalize(name);
  if (!target) return false;
  if (normalize(book.genre) === target) return true;
  return bookTagNames(book).some((tag) => normalize(tag) === target);
}

function render(books, { fallbackNote } = {}) {
  countEl.textContent = `${books.length} titles`;
  if (fallbackNote) {
    fallbackNoteEl.textContent = fallbackNote;
    fallbackNoteEl.hidden = false;
  } else {
    fallbackNoteEl.hidden = true;
  }
  if (books.length === 0) {
    container.replaceChildren(emptyNote('No published books yet — check back once a writer publishes a chapter.'));
    return;
  }
  const grid = document.createElement('div');
  grid.className = 'catalogue-grid';
  books.forEach((book) => grid.appendChild(createPosterCard(book)));
  container.replaceChildren(grid);
}

async function init() {
  const params = new URLSearchParams(window.location.search);
  const genreName = (params.get('name') || '').trim();
  titleEl.textContent = genreName || 'Genre';

  if (!genreName) {
    container.replaceChildren(emptyNote('No genre specified.'));
    countEl.textContent = '';
    return;
  }

  let books;
  try {
    books = await loadCatalog(supabase);
  } catch (error) {
    container.replaceChildren(emptyNote(`Couldn't load this genre: ${error.message}`));
    return;
  }
  loadedBooks = books;

  // Mockup behavior (Genre.dc.html): a genre or its bucketed-parent genre
  // match is a single tier -- no note shown. Only when NEITHER matches
  // anything does the page fall back to the full catalogue, with exactly
  // one fallback message.
  const parent = lookupParentGenre(genreName);
  const matched = books.filter((b) => matchesGenre(b, genreName) || (parent && matchesGenre(b, parent)));
  if (matched.length > 0) {
    render(matched);
    return;
  }

  render(books, {
    fallbackNote:
      books.length > 0
        ? `We're still tagging titles into ${genreName} specifically — here's the full catalogue in the meantime.`
        : undefined,
  });
}

init();

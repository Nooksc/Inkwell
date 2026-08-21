// Full-page expansion of the storefront's "Recommended for You" shelf.
// Requires a signed-in reader who has completed the profile quiz (same
// pacing_preference-as-completeness check storefront.js uses) -- both the
// sign-in form and the quiz live on storefront.html, so a reader missing
// either is pointed back there.
import {
  createSupabaseClient,
  loadCatalog,
  recommendedBooks,
  fetchReaderRow,
  createPosterCard,
  emptyNote,
  mountSearchDropdown,
} from './catalog.js';

const supabase = createSupabaseClient();
const container = document.getElementById('page-container');
const countEl = document.getElementById('page-count');
let loadedBooks = [];
mountSearchDropdown(document.getElementById('search-input'), () => loadedBooks);

function pointBackNote(text) {
  const p = emptyNote('');
  const link = document.createElement('a');
  link.href = 'storefront.html';
  link.textContent = 'the storefront';
  p.append(document.createTextNode(text + ' on '), link, document.createTextNode('.'));
  return p;
}

async function init() {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) {
    container.replaceChildren(pointBackNote('Sign in'));
    return;
  }

  const reader = await fetchReaderRow(supabase, session.user.id);
  if (!reader || !reader.pacing_preference) {
    container.replaceChildren(pointBackNote('Tell us what you like to read'));
    return;
  }

  let books;
  try {
    books = await loadCatalog(supabase);
    loadedBooks = books;
  } catch (error) {
    container.replaceChildren(emptyNote(`Couldn't load recommendations: ${error.message}`));
    return;
  }

  const recs = recommendedBooks(books, reader);
  if (recs.length === 0) {
    const p = emptyNote('');
    const link = document.createElement('a');
    link.href = 'genres.html';
    link.textContent = 'Browse genres';
    p.append(
      document.createTextNode("Nothing on the shelves matches your favorite genres yet — "),
      link,
      document.createTextNode(' to see what else is here.'),
    );
    container.replaceChildren(p);
    return;
  }

  countEl.textContent = `${recs.length} title${recs.length === 1 ? '' : 's'}`;
  const grid = document.createElement('div');
  grid.className = 'catalogue-grid';
  recs.forEach((book) => grid.appendChild(createPosterCard(book)));
  container.replaceChildren(grid);
}

init();

// Full-page expansion of the storefront's "Full Catalogue" shelf. Public --
// no sign-in required. loadCatalog() already orders by title, so this is
// the whole published catalog, A-Z, with no additional client-side sort.
import { createSupabaseClient, loadCatalog, createPosterCard, emptyNote, mountSearchDropdown } from './catalog.js';

const supabase = createSupabaseClient();
const container = document.getElementById('page-container');
const countEl = document.getElementById('page-count');
let loadedBooks = [];
mountSearchDropdown(document.getElementById('search-input'), () => loadedBooks);

async function init() {
  let books;
  try {
    books = await loadCatalog(supabase);
    loadedBooks = books;
  } catch (error) {
    container.replaceChildren(emptyNote(`Couldn't load the catalogue: ${error.message}`));
    return;
  }
  if (books.length === 0) {
    container.replaceChildren(emptyNote('No published books yet — check back once a writer publishes a chapter.'));
    return;
  }

  countEl.textContent = `${books.length} title${books.length === 1 ? '' : 's'}`;
  const grid = document.createElement('div');
  grid.className = 'catalogue-grid';
  books.forEach((book) => grid.appendChild(createPosterCard(book)));
  container.replaceChildren(grid);
}

init();

// Full-page expansion of the storefront's "Recently Updated" shelf. Public --
// no sign-in required. Client-side sort by latest published chapter, same as
// storefront.js's own shelf (no new schema needed for this one).
import {
  createSupabaseClient,
  loadCatalog,
  sortByRecentlyUpdated,
  shelfStats,
  formatUpdated,
  createPosterCard,
  emptyNote,
  mountSearchDropdown,
} from './catalog.js';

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
    container.replaceChildren(emptyNote(`Couldn't load the shelf: ${error.message}`));
    return;
  }
  if (books.length === 0) {
    container.replaceChildren(emptyNote('No published books yet — check back once a writer publishes a chapter.'));
    return;
  }

  const sorted = sortByRecentlyUpdated(books);
  countEl.textContent = `${sorted.length} title${sorted.length === 1 ? '' : 's'}`;
  const grid = document.createElement('div');
  grid.className = 'catalogue-grid';
  sorted.forEach((book) => {
    const metaText = formatUpdated(shelfStats(book).latest) ?? undefined;
    grid.appendChild(createPosterCard(book, { metaText }));
  });
  container.replaceChildren(grid);
}

init();

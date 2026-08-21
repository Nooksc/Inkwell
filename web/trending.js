// Full-page expansion of the storefront's "Hot & Trending" shelf. Public --
// no sign-in required, same as the storefront's own shelves-view. See
// catalog.js's trendingScore()/sortByTrending() for the exact ranking
// definition (rating count + recent publishing velocity -- chapter_reads
// isn't publicly aggregatable under existing RLS).
import { createSupabaseClient, loadCatalog, sortByTrending, createPosterCard, emptyNote, mountSearchDropdown } from './catalog.js';

const supabase = createSupabaseClient();
const container = document.getElementById('page-container');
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

  const ranked = sortByTrending(books);
  // Trending.dc.html's dedicated grid: minmax(150px,1fr) gap 24px, 30px rank
  // digits -- distinct sizing from the storefront's own condensed preview
  // row (see storefront.css's .trending-page-grid comment).
  const grid = document.createElement('div');
  grid.className = 'catalogue-grid trending-page-grid';
  ranked.forEach((book, i) => grid.appendChild(createPosterCard(book, { rankLabel: String(i + 1) })));
  container.replaceChildren(grid);
}

init();

// Full-page expansion of the storefront's "Browse by Genre" tiles. Public --
// no sign-in required. Matches Genres.dc.html's fixed 40-name vocabulary
// verbatim (ALL_GENRES in catalog.js) -- tiles show regardless of whether
// any manuscript currently carries that tag, same as the mockup.
import { createSupabaseClient, loadCatalog, ALL_GENRES, createGenreTile, emptyNote, mountSearchDropdown } from './catalog.js';

const supabase = createSupabaseClient();
const container = document.getElementById('page-container');
let loadedBooks = [];
mountSearchDropdown(document.getElementById('search-input'), () => loadedBooks);

async function init() {
  try {
    loadedBooks = await loadCatalog(supabase);
  } catch (error) {
    container.replaceChildren(emptyNote(`Couldn't load genres: ${error.message}`));
    return;
  }

  // Genres.dc.html's dedicated grid: minmax(160px,1fr) gap 12px -- distinct
  // sizing from the storefront's own condensed preview (.genre-tile-grid,
  // minmax(180px,1fr); see storefront.css's .genre-page-grid comment).
  const grid = document.createElement('div');
  grid.className = 'genre-page-grid';
  ALL_GENRES.forEach((name) => grid.appendChild(createGenreTile({ name })));
  container.replaceChildren(grid);
}

init();

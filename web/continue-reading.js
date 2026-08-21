// Full-page expansion of the storefront's "Continue Reading" shelf. Requires
// a signed-in reader with saved progress -- both the sign-in form and the
// progress itself live on storefront.html/storefront.js, so a signed-out
// visitor (or one with no reading history yet) is pointed back there rather
// than this page duplicating the auth panel.
import {
  createSupabaseClient,
  loadCatalog,
  loadReadingProgress,
  buildContinueReadingEntries,
  createContinueCard,
  emptyNote,
  mountSearchDropdown,
} from './catalog.js';

const supabase = createSupabaseClient();
const container = document.getElementById('page-container');
let loadedBooks = [];
mountSearchDropdown(document.getElementById('search-input'), () => loadedBooks);

function signInNote() {
  const p = emptyNote('');
  p.textContent = '';
  const link = document.createElement('a');
  link.href = 'storefront.html';
  link.textContent = 'Sign in on the storefront';
  p.append(link, document.createTextNode(' to see what you were reading.'));
  return p;
}

async function init() {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) {
    container.replaceChildren(signInNote());
    return;
  }

  let books;
  try {
    books = await loadCatalog(supabase);
    loadedBooks = books;
  } catch (error) {
    container.replaceChildren(emptyNote(`Couldn't load your shelf: ${error.message}`));
    return;
  }

  const progress = await loadReadingProgress(supabase, session.user.id);
  const entries = buildContinueReadingEntries(books, progress);

  if (entries.length === 0) {
    const p = emptyNote('');
    const link = document.createElement('a');
    link.href = 'catalogue.html';
    link.textContent = 'the full catalogue';
    p.append(document.createTextNode("You haven't started reading anything yet — pick a book from "), link, document.createTextNode(' to begin.'));
    container.replaceChildren(p);
    return;
  }

  const list = document.createElement('div');
  list.className = 'continue-list';
  entries.forEach((entry) => list.appendChild(createContinueCard(entry)));
  container.replaceChildren(list);
}

init();

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = window.INKWELL_CONFIG;
const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

const state = {
  session: null,
  bracket: 'rising_stars',
};

// mockup: the cover-art overlay carries a category label ("Rising Star" /
// "Champion") above the numeric rank word -- see Arena.dc.html's
// tabTitleSingular.
const TAB_TITLE_SINGULAR = {
  rising_stars: 'Rising Star',
  champions: 'Champion',
};

const els = {
  readerStatus: document.getElementById('reader-status'),
  bracketTabs: document.querySelectorAll('.bracket-tab'),
  leaderboard: document.getElementById('leaderboard'),
};

function bookHref(bookId) {
  return `storefront.html?book=${encodeURIComponent(bookId)}`;
}

function showNote(text) {
  els.leaderboard.className = '';
  els.leaderboard.replaceChildren(
    Object.assign(document.createElement('p'), { className: 'empty-note', textContent: text }),
  );
}

// Cover art box shared with the storefront card style (poster-cover), plus an
// optional crown for podium placements -- see Arena.dc.html's ranking cards.
// The Arena leaderboard is read-only (mockup: cover+rank+title+author+genre+
// score only, no voting UI at all) -- see arena.css/arena.js history for the
// vote-button variant this replaced.
function buildCoverBox(row, { crownColor, size } = {}) {
  const wrap = document.createElement('div');
  wrap.className = `arena-cover-wrap arena-cover-wrap-${size}`;

  if (crownColor) {
    const crown = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    crown.setAttribute('viewBox', '0 0 40 26');
    crown.setAttribute('aria-hidden', 'true');
    crown.classList.add('arena-crown');
    crown.innerHTML = `<path d="M2 24 L2 5 L10.5 13 L20 1.5 L29.5 13 L38 5 L38 24 Z" fill="${crownColor}"></path>`;
    wrap.appendChild(crown);
  }

  const coverFrame = document.createElement('div');
  coverFrame.className = 'arena-cover-frame';

  const cover = document.createElement('div');
  cover.className = 'poster-cover';
  if (row.book_cover_url) {
    const img = document.createElement('img');
    img.src = row.book_cover_url;
    img.alt = '';
    img.loading = 'lazy';
    cover.appendChild(img);
  } else {
    cover.textContent = 'Cover';
  }
  coverFrame.appendChild(cover);

  const label = document.createElement('div');
  label.className = 'arena-cover-label';
  const catTitle = document.createElement('div');
  catTitle.className = size === 'lg' ? 'arena-cover-cattitle' : 'arena-cover-cattitle arena-cover-cattitle-sm';
  catTitle.textContent = TAB_TITLE_SINGULAR[state.bracket] || '';
  label.appendChild(catTitle);
  const rankWord = document.createElement('div');
  rankWord.className = size === 'lg' ? 'arena-cover-rankword' : 'arena-cover-rankword arena-cover-rankword-sm';
  rankWord.style.color = crownColor || 'var(--gold-foil)';
  rankWord.textContent = row._rankWord;
  label.appendChild(rankWord);
  coverFrame.appendChild(label);

  wrap.appendChild(coverFrame);
  return wrap;
}

function buildFeaturedCard(row) {
  const card = document.createElement('a');
  card.className = 'arena-featured';
  card.href = bookHref(row.book_id);
  card.append(buildCoverBox(row, { crownColor: 'var(--gold-foil)', size: 'lg' }));

  const meta = document.createElement('div');
  meta.className = 'arena-featured-meta';

  const rankNum = document.createElement('div');
  rankNum.className = 'arena-rank-num arena-rank-num-lg';
  rankNum.textContent = '01';

  const info = document.createElement('div');
  const title = document.createElement('div');
  title.className = 'arena-entry-title';
  title.textContent = row.book_title;
  const sub = document.createElement('div');
  sub.className = 'arena-entry-sub';
  sub.textContent = [row.author_name, row.book_genre].filter(Boolean).join(' · ');
  const score = document.createElement('div');
  score.className = 'arena-entry-score';
  score.textContent = `${row.score.toLocaleString()} pts`;
  info.append(title, sub, score);

  meta.append(rankNum, info);
  card.appendChild(meta);
  return card;
}

function buildPodiumCard(row, crownColor) {
  const card = document.createElement('a');
  card.className = 'arena-podium-card';
  card.href = bookHref(row.book_id);
  card.append(buildCoverBox(row, { crownColor, size: 'md' }));

  const meta = document.createElement('div');
  meta.className = 'arena-featured-meta';

  const rankNum = document.createElement('div');
  rankNum.className = 'arena-rank-num';
  rankNum.style.color = crownColor;
  rankNum.textContent = row._rankPadded;

  const info = document.createElement('div');
  const title = document.createElement('div');
  title.className = 'arena-entry-title arena-entry-title-sm';
  title.textContent = row.book_title;
  const sub = document.createElement('div');
  sub.className = 'arena-entry-sub arena-entry-sub-sm';
  sub.textContent = row.author_name || '';
  const score = document.createElement('div');
  score.className = 'arena-entry-score arena-entry-score-sm';
  score.textContent = `${row.score.toLocaleString()} pts`;
  info.append(title, sub, score);

  meta.append(rankNum, info);
  card.appendChild(meta);
  return card;
}

function buildRestRow(row) {
  const el = document.createElement('div');
  el.className = 'arena-rest-row';

  const link = document.createElement('a');
  link.className = 'arena-rest-link';
  link.href = bookHref(row.book_id);

  const coverWrap = document.createElement('div');
  coverWrap.className = 'arena-rest-cover-wrap';
  const cover = document.createElement('div');
  cover.className = 'poster-cover arena-rest-cover';
  if (row.book_cover_url) {
    const img = document.createElement('img');
    img.src = row.book_cover_url;
    img.alt = '';
    img.loading = 'lazy';
    cover.appendChild(img);
  } else {
    cover.textContent = 'Cover';
  }
  const star = document.createElement('span');
  star.className = 'arena-rest-star';
  star.textContent = '★';
  coverWrap.append(cover, star);

  const rank = document.createElement('div');
  rank.className = 'arena-rest-rank';
  rank.textContent = row._rankPadded;

  const info = document.createElement('div');
  info.className = 'arena-rest-info';
  const title = document.createElement('div');
  title.className = 'arena-entry-title arena-entry-title-sm';
  title.textContent = row.book_title;
  const sub = document.createElement('div');
  sub.className = 'arena-entry-sub arena-entry-sub-sm';
  sub.textContent = [row.author_name, row.book_genre].filter(Boolean).join(' · ');
  info.append(title, sub);

  link.append(coverWrap, rank, info);

  const score = document.createElement('div');
  score.className = 'arena-rest-score';
  score.textContent = `${row.score.toLocaleString()} pts`;

  el.append(link, score);
  return el;
}

async function loadLeaderboard() {
  showNote('Loading…');
  const { data, error } = await supabase.rpc('arena_leaderboard', { p_bracket: state.bracket });

  if (error) {
    showNote(`Couldn't load the leaderboard: ${error.message}`);
    return;
  }
  if (!data || data.length === 0) {
    showNote('No books in this bracket yet — a chapter has to be submitted to the Arena to appear here.');
    return;
  }

  // Ranking order comes straight off arena_leaderboard() -- this only labels
  // each row's position for the podium/rest visual split, it never reorders.
  const rankWords = ['Number One Rank', 'Second Rank', 'Third Rank'];
  data.forEach((row, index) => {
    row._rankPadded = String(index + 1).padStart(2, '0');
    row._rankWord = rankWords[index] || '';
  });

  const leaderboard = document.createElement('div');
  leaderboard.className = 'arena-leaderboard';

  const top = document.createElement('div');
  top.className = 'arena-top';
  top.appendChild(buildFeaturedCard(data[0]));

  const podium = document.createElement('div');
  podium.className = 'arena-podium';
  const crowns = ['#c8ccd4', '#b08054'];
  data.slice(1, 3).forEach((row, i) => podium.appendChild(buildPodiumCard(row, crowns[i])));
  if (data.length > 1) top.appendChild(podium);

  leaderboard.appendChild(top);

  if (data.length > 3) {
    const rest = document.createElement('div');
    rest.className = 'arena-rest';
    data.slice(3).forEach((row) => rest.appendChild(buildRestRow(row)));
    leaderboard.appendChild(rest);
  }

  // Mockup's <main> reserves a second, intentionally empty grid column at
  // wide viewports (Arena.dc.html line 142) -- see .arena-grid in arena.css.
  els.leaderboard.className = 'arena-grid';
  els.leaderboard.replaceChildren(leaderboard, document.createElement('div'));
}

els.bracketTabs.forEach((tab) => {
  tab.addEventListener('click', async () => {
    state.bracket = tab.dataset.bracket;
    els.bracketTabs.forEach((t) => t.classList.toggle('active', t === tab));
    await loadLeaderboard();
  });
});

async function init() {
  const { data } = await supabase.auth.getSession();
  state.session = data.session;

  if (state.session) {
    const { data: reader } = await supabase.from('readers').select('display_name').eq('id', state.session.user.id).maybeSingle();
    els.readerStatus.innerHTML = '';
    const nameEl = document.createElement('span');
    nameEl.textContent = reader?.display_name ?? state.session.user.email;
    els.readerStatus.appendChild(nameEl);
  }
  // Signed out: the Sign In pill already in the markup (arena.html) stays as-is.

  await loadLeaderboard();
}

init();

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// Admin console -- see the design_handoff_inkwell_platform
// admin-dashboard task. Same Supabase Auth flow as web/storefront.js
// (supabase.auth.signInWithPassword against the same project -- a person
// can be a writer/reader/admin in any combination), but every action here
// calls the real /api/admin/* Worker routes, which re-check admin status
// server-side via src/lib/adminAuth.ts on every single call. Nothing in
// this file trusts client-side state as authorization -- the "not an admin"
// screen is purely a UI convenience; the actual gate is the Worker's 401.

const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, API_BASE_URL } = window.INKWELL_CONFIG;
const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

const state = {
  session: null,
  // Full unfiltered rows from the last successful load per section --
  // search/filter re-render from these without a network round trip, since
  // these lists are small enough (solo/small-team-scale admin data) that
  // client-side filtering is simpler than adding query params to every
  // /api/admin/* route.
  manuscripts: [],
  writers: [],
  readers: [],
  auditLog: [],
};

const screens = {
  signin: document.getElementById('admin-signin-screen'),
  checking: document.getElementById('admin-checking-screen'),
  notAuthorized: document.getElementById('admin-not-authorized-screen'),
  dashboard: document.getElementById('admin-dashboard-screen'),
};

function showScreen(name) {
  for (const key of Object.keys(screens)) {
    screens[key].hidden = key !== name;
  }
}

const els = {
  authForm: document.getElementById('admin-auth-form'),
  authEmail: document.getElementById('admin-email'),
  authPassword: document.getElementById('admin-password'),
  authError: document.getElementById('admin-auth-error'),
  notAuthorizedSignout: document.getElementById('not-authorized-signout'),
  adminSignout: document.getElementById('admin-signout'),
  adminSessionName: document.getElementById('admin-session-name'),
  adminError: document.getElementById('admin-error'),
  manuscriptsList: document.getElementById('manuscripts-list'),
  manuscriptsVisibleCount: document.getElementById('manuscripts-visible-count'),
  manuscriptsRefresh: document.getElementById('manuscripts-refresh'),
  manuscriptsSearch: document.getElementById('manuscripts-search'),
  manuscriptsStatusFilter: document.getElementById('manuscripts-status-filter'),
  writersList: document.getElementById('writers-list'),
  writersRefresh: document.getElementById('writers-refresh'),
  writersSearch: document.getElementById('writers-search'),
  writersTierFilter: document.getElementById('writers-tier-filter'),
  writersStatusFilter: document.getElementById('writers-status-filter'),
  readersList: document.getElementById('readers-list'),
  readersRefresh: document.getElementById('readers-refresh'),
  readersSearch: document.getElementById('readers-search'),
  readersStatusFilter: document.getElementById('readers-status-filter'),
  auditLogList: document.getElementById('audit-log-list'),
  auditLogRefresh: document.getElementById('audit-log-refresh'),
  auditLogSearch: document.getElementById('audit-log-search'),
};

// Plain substring match against a handful of fields -- these lists are small
// enough (solo/small-team-scale admin data) that this needs no debouncing,
// indexing, or fuzzy matching to stay responsive.
function matchesSearch(query, fields) {
  if (!query) return true;
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return fields.some((f) => (f ?? '').toString().toLowerCase().includes(needle));
}

async function apiCall(path, options = {}) {
  const res = await fetch(`${API_BASE_URL}/api/admin${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${state.session.access_token}`,
      ...(options.headers || {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `request failed (${res.status})`);
  return body;
}

function el(tag, className, text) {
  const node = document.createElement('div');
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderEmpty(container, message) {
  container.innerHTML = '';
  container.appendChild(el('div', 'admin-empty-note', message));
}

function renderLoading(container) {
  container.innerHTML = '';
  container.appendChild(el('div', 'admin-loading-note', 'Loading…'));
}

// --- Manuscripts ---

async function loadManuscripts() {
  renderLoading(els.manuscriptsList);
  els.manuscriptsVisibleCount.textContent = '';
  try {
    const { manuscripts } = await apiCall('/manuscripts');
    state.manuscripts = manuscripts;
    renderManuscripts();
  } catch (err) {
    renderEmpty(els.manuscriptsList, `Could not load manuscripts: ${err.message}`);
  }
}

function renderManuscripts() {
  const all = state.manuscripts;
  if (!all.length) return renderEmpty(els.manuscriptsList, 'No manuscripts yet.');

  // Admin.dc.html's "N of M live on Browse" count next to the section
  // heading -- always reflects the full unfiltered set, not the search
  // results, so it keeps meaning "live on Browse" rather than "live in this
  // search."
  const liveCount = all.filter((m) => !m.is_admin_unpublished).length;
  els.manuscriptsVisibleCount.textContent = `${liveCount} of ${all.length} live on Browse`;

  const query = els.manuscriptsSearch.value;
  const status = els.manuscriptsStatusFilter.value;
  const manuscripts = all.filter((m) => {
    if (status === 'live' && m.is_admin_unpublished) return false;
    if (status === 'unpublished' && !m.is_admin_unpublished) return false;
    return matchesSearch(query, [m.title, m.genre, m.writers?.display_name]);
  });

  if (!manuscripts.length) return renderEmpty(els.manuscriptsList, 'No manuscripts match this search.');
  els.manuscriptsList.innerHTML = '';

  for (const m of manuscripts) {
      const row = el('div', 'admin-row');
      const main = el('div', 'admin-row-main');
      main.appendChild(el('div', 'admin-row-title', m.title || '(untitled)'));
      const authorName = m.writers?.display_name || m.writers?.id || 'unknown writer';
      main.appendChild(el('div', 'admin-row-meta', `${m.genre || 'no genre'} · ${authorName}`));
      row.appendChild(main);

      const pulled = !!m.is_admin_unpublished;
      const pill = el('div', `admin-status-pill ${pulled ? 'admin-status-pulled' : 'admin-status-live'}`, pulled ? 'Unpublished' : 'Live');
      row.appendChild(pill);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn pill-btn-small' + (pulled ? '' : ' pill-btn-danger');
      btn.textContent = pulled ? 'Publish' : 'Unpublish';
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await apiCall(`/manuscripts/${m.id}/${pulled ? 'republish' : 'unpublish'}`, { method: 'POST' });
          await loadManuscripts();
        } catch (err) {
          els.adminError.textContent = err.message;
        } finally {
          btn.disabled = false;
        }
      });
      row.appendChild(btn);

      els.manuscriptsList.appendChild(row);
  }
}

// --- Writers ---

async function loadWriters() {
  renderLoading(els.writersList);
  try {
    const { writers } = await apiCall('/writers');
    state.writers = writers;
    renderWriters();
  } catch (err) {
    renderEmpty(els.writersList, `Could not load writers: ${err.message}`);
  }
}

function renderWriters() {
  if (!state.writers.length) return renderEmpty(els.writersList, 'No writers yet.');

  const query = els.writersSearch.value;
  const tier = els.writersTierFilter.value;
  const status = els.writersStatusFilter.value;
  const writers = state.writers.filter((w) => {
    if (tier !== 'all' && w.tier !== tier) return false;
    if (status === 'active' && w.is_suspended) return false;
    if (status === 'suspended' && !w.is_suspended) return false;
    return matchesSearch(query, [w.display_name]);
  });

  if (!writers.length) return renderEmpty(els.writersList, 'No writers match this search.');
  els.writersList.innerHTML = '';

  for (const w of writers) {
      const row = el('div', 'admin-row');
      const main = el('div', 'admin-row-main');
      main.appendChild(el('div', 'admin-row-title', w.display_name || w.id));
      main.appendChild(el('div', 'admin-row-meta', `${w.tier} tier · ${w.subscription_status ?? 'no subscription'}`));
      row.appendChild(main);

      const suspended = !!w.is_suspended;
      row.appendChild(el('div', `admin-status-pill ${suspended ? 'admin-status-suspended' : 'admin-status-live'}`, suspended ? 'Suspended' : 'Active'));

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn pill-btn-small' + (suspended ? '' : ' pill-btn-danger');
      btn.textContent = suspended ? 'Reinstate' : 'Suspend';
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await apiCall(`/writers/${w.id}/${suspended ? 'reinstate' : 'suspend'}`, { method: 'POST' });
          await loadWriters();
        } catch (err) {
          els.adminError.textContent = err.message;
        } finally {
          btn.disabled = false;
        }
      });
      row.appendChild(btn);

      els.writersList.appendChild(row);
  }
}

// --- Readers ---

async function loadReaders() {
  renderLoading(els.readersList);
  try {
    const { readers } = await apiCall('/readers');
    state.readers = readers;
    renderReaders();
  } catch (err) {
    renderEmpty(els.readersList, `Could not load readers: ${err.message}`);
  }
}

function renderReaders() {
  if (!state.readers.length) return renderEmpty(els.readersList, 'No readers yet.');

  const query = els.readersSearch.value;
  const status = els.readersStatusFilter.value;
  const readers = state.readers.filter((r) => {
    if (status === 'active' && r.is_suspended) return false;
    if (status === 'suspended' && !r.is_suspended) return false;
    return matchesSearch(query, [r.display_name]);
  });

  if (!readers.length) return renderEmpty(els.readersList, 'No readers match this search.');
  els.readersList.innerHTML = '';

  for (const r of readers) {
      const row = el('div', 'admin-row');
      const main = el('div', 'admin-row-main');
      main.appendChild(el('div', 'admin-row-title', r.display_name || r.id));
      row.appendChild(main);

      const suspended = !!r.is_suspended;
      row.appendChild(el('div', `admin-status-pill ${suspended ? 'admin-status-suspended' : 'admin-status-live'}`, suspended ? 'Suspended' : 'Active'));

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn pill-btn-small' + (suspended ? '' : ' pill-btn-danger');
      btn.textContent = suspended ? 'Reinstate' : 'Suspend';
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await apiCall(`/readers/${r.id}/${suspended ? 'reinstate' : 'suspend'}`, { method: 'POST' });
          await loadReaders();
        } catch (err) {
          els.adminError.textContent = err.message;
        } finally {
          btn.disabled = false;
        }
      });
      row.appendChild(btn);

      els.readersList.appendChild(row);
  }
}

// --- Audit log ---

async function loadAuditLog() {
  renderLoading(els.auditLogList);
  try {
    const { entries } = await apiCall('/audit-log');
    state.auditLog = entries;
    renderAuditLog();
  } catch (err) {
    renderEmpty(els.auditLogList, `Could not load audit log: ${err.message}`);
  }
}

function renderAuditLog() {
  if (!state.auditLog.length) return renderEmpty(els.auditLogList, 'No admin actions logged yet.');

  const query = els.auditLogSearch.value;
  const entries = state.auditLog.filter((entry) => matchesSearch(query, [entry.action, entry.target_type, entry.target_id, entry.admin_id]));

  if (!entries.length) return renderEmpty(els.auditLogList, 'No admin actions match this search.');
  els.auditLogList.innerHTML = '';

  for (const entry of entries) {
    const row = el('div', 'admin-row');
    const main = el('div', 'admin-row-main');
    main.appendChild(el('div', 'admin-row-title', `${entry.action} → ${entry.target_type}:${entry.target_id}`));
    main.appendChild(el('div', 'admin-row-meta', `by ${entry.admin_id} · ${new Date(entry.created_at).toLocaleString()}`));
    if (entry.detail && Object.keys(entry.detail).length) {
      main.appendChild(el('div', 'admin-audit-detail', JSON.stringify(entry.detail)));
    }
    row.appendChild(main);
    els.auditLogList.appendChild(row);
  }
}

function loadDashboard() {
  els.adminError.textContent = '';
  loadManuscripts();
  loadWriters();
  loadReaders();
  loadAuditLog();
}

els.manuscriptsRefresh.addEventListener('click', loadManuscripts);
els.writersRefresh.addEventListener('click', loadWriters);
els.readersRefresh.addEventListener('click', loadReaders);
els.auditLogRefresh.addEventListener('click', loadAuditLog);

// Search/filter controls re-render from the already-loaded state -- no
// refetch, so these fire on every keystroke/change without debouncing.
els.manuscriptsSearch.addEventListener('input', renderManuscripts);
els.manuscriptsStatusFilter.addEventListener('change', renderManuscripts);
els.writersSearch.addEventListener('input', renderWriters);
els.writersTierFilter.addEventListener('change', renderWriters);
els.writersStatusFilter.addEventListener('change', renderWriters);
els.readersSearch.addEventListener('input', renderReaders);
els.readersStatusFilter.addEventListener('change', renderReaders);
els.auditLogSearch.addEventListener('input', renderAuditLog);

// --- Sign-in / authorization gate ---

els.authForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.authError.textContent = '';
  const email = els.authEmail.value.trim();
  const password = els.authPassword.value;

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    els.authError.textContent = error.message;
    return;
  }
  state.session = data.session;
  await checkAdminAndRoute();
});

async function signOut() {
  await supabase.auth.signOut();
  state.session = null;
  els.adminSessionName.textContent = '';
  showScreen('signin');
}

els.notAuthorizedSignout.addEventListener('click', signOut);
els.adminSignout.addEventListener('click', signOut);

async function checkAdminAndRoute() {
  showScreen('checking');
  try {
    const { isAdmin } = await apiCall('/whoami');
    if (isAdmin) {
      // /api/admin/whoami only confirms admin status + adminId today (see
      // src/routes/admin.ts) -- no display-name lookup exists server-side,
      // so the header shows the signed-in Supabase account's own email
      // (already on state.session, no extra request) rather than inventing
      // a name field the schema doesn't have.
      els.adminSessionName.textContent = state.session.user.email ?? '';
      showScreen('dashboard');
      loadDashboard();
    } else {
      showScreen('notAuthorized');
    }
  } catch (err) {
    showScreen('notAuthorized');
  }
}

async function init() {
  const { data } = await supabase.auth.getSession();
  state.session = data.session;
  if (state.session) {
    await checkAdminAndRoute();
  } else {
    showScreen('signin');
  }
}

init();

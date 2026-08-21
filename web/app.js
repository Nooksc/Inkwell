import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { TAG_GROUPS, MAX_GENRE_TAGS, BIBLE_FIELDS, getMood } from './genreTags.js';
import { renderSessionCard } from './catalog.js';

const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, API_BASE_URL } = window.INKWELL_CONFIG;
const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

// Word-budget bar (Draft view) is DISPLAY-ONLY per CLAUDE.md reconciled
// decision 7 -- there is no per-manuscript/per-tier budget column anywhere
// in the schema, and generation is never blocked server-side past this
// number. It's a flat client-side constant standing in for "what a chapter
// on a typical plan looks like," purely so the bar/label have something to
// show. Do not wire this to enforcement without a real product decision and
// a schema change.
const WORD_BUDGET_DEFAULT = 5000;

const state = {
  session: null,
  writer: null,
  manuscripts: [],
  currentManuscript: null,
  view: 'conceive',
  messages: [],
  openChapter: null,
  manuscriptDirty: false,
  chapters: [], // full chapter list for the current manuscript (sidebar + blocks)
  chapterBlock: 0,
  draftChapterNumber: null, // chapter number the Draft view is showing (may not exist in `chapters` yet)
  selectedTags: [], // ordered array of tag names, index = display order
  bible: {}, // { [fieldKey]: content } loaded from story_bible_entries
  activeBibleField: BIBLE_FIELDS[0].key,
  // Polish-view "flag cards" are purely presentational grouping of
  // ConsistencyCheck/PolishPass tool activity -- there is no flags table.
  // Reset whenever the open chapter changes, since flags are chapter-scoped.
  flags: [],
  onboardingMode: 'first', // 'first' (no manuscripts yet) or 'add' (from "+ Add book")
  // { age_rating, warnings, writer_confirmed } | null -- the real persisted
  // content_ratings row for state.openChapter, reloaded by refreshContentRating()
  // whenever the open chapter changes. This is what PublishChapter's
  // server-side gate actually checks, not anything the AI said in chat.
  currentRating: null,
};

let nextFlagId = 1;

// Cross-page handoff for the signup form's typed display name (mockup:
// Account.dc.html's suName). Signing up with role="writer" from the
// storefront (or role="reader" from the Studio) redirects to the other
// surface before that surface's own ensure*Row() runs, so the name has to
// survive a navigation rather than just living in JS state.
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
  authScreen: document.getElementById('auth-screen'),
  onboardingScreen: document.getElementById('onboarding-screen'),
  studioScreen: document.getElementById('studio-screen'),
  authSessionCard: document.getElementById('auth-session-card'),
  authSessionName: document.getElementById('auth-session-name'),
  authSessionMeta: document.getElementById('auth-session-meta'),
  authSessionContinue: document.getElementById('auth-session-continue'),
  authSessionSignout: document.getElementById('auth-session-signout'),
  authFormCard: document.getElementById('auth-form-card'),
  authForm: document.getElementById('auth-form'),
  authEmail: document.getElementById('auth-email'),
  authPassword: document.getElementById('auth-password'),
  authError: document.getElementById('auth-error'),
  authSubmit: document.getElementById('auth-submit'),
  newManuscriptForm: document.getElementById('new-manuscript-form'),
  manuscriptTitleInput: document.getElementById('manuscript-title'),
  manuscriptGenreInput: document.getElementById('manuscript-genre'),
  manuscriptPremiseInput: document.getElementById('manuscript-premise'),
  onboardingCancel: document.getElementById('onboarding-cancel'),
  manuscriptTabs: document.getElementById('manuscript-tabs'),
  coverPreview: document.getElementById('cover-preview'),
  coverPlaceholder: document.getElementById('cover-placeholder'),
  coverFileInput: document.getElementById('cover-file-input'),
  coverUploadBtn: document.getElementById('cover-upload-btn'),
  coverUploadError: document.getElementById('cover-upload-error'),
  sidebarTitle: document.getElementById('sidebar-title'),
  sidebarAuthor: document.getElementById('sidebar-author'),
  sidebarTier: document.getElementById('sidebar-tier'),
  billingBanner: document.getElementById('billing-banner'),
  viewTabs: document.querySelectorAll('.view-tab'),
  chapterBlockSelect: document.getElementById('chapter-block-select'),
  chapterSidebarList: document.getElementById('chapter-sidebar-list'),
  newChapterBtn: document.getElementById('new-chapter-btn'),
  viewHint: document.getElementById('view-hint'),

  conceiveView: document.getElementById('conceive-view'),
  draftView: document.getElementById('draft-view'),
  polishView: document.getElementById('polish-view'),
  publishView: document.getElementById('publish-view'),

  tagCount: document.getElementById('tag-count'),
  selectedTagsEl: document.getElementById('selected-tags'),
  tagGroupsEl: document.getElementById('tag-groups'),
  bibleGrid: document.getElementById('bible-grid'),

  briefInput: document.getElementById('brief-input'),
  generateChapterBtn: document.getElementById('generate-chapter-btn'),
  draftEmpty: document.getElementById('draft-empty'),
  draftOpen: document.getElementById('draft-open'),
  draftChapterTitle: document.getElementById('draft-chapter-title'),
  draftWordLabel: document.getElementById('draft-word-label'),
  wordBudgetFill: document.getElementById('word-budget-fill'),
  manuscriptConflict: document.getElementById('manuscript-conflict'),
  moodLabel: document.getElementById('mood-label'),
  lineEditor: document.getElementById('manuscript-editor-lines'),
  manuscriptState: document.getElementById('manuscript-state'),
  assistCards: document.getElementById('assist-cards'),

  flagCount: document.getElementById('flag-count'),
  flagCards: document.getElementById('flag-cards'),

  publishChapterTitle: document.getElementById('publish-chapter-title'),
  publishAuthorNote: document.getElementById('publish-author-note'),
  publishVisibilityDraft: document.getElementById('publish-visibility-draft'),
  publishVisibilityLive: document.getElementById('publish-visibility-live'),
  publishGoLive: document.getElementById('publish-go-live'),
  paywallTierSelect: document.getElementById('paywall-tier-select'),
  arenaSubmitCheckbox: document.getElementById('arena-submit-checkbox'),
  arenaBracketNote: document.getElementById('arena-bracket-note'),
  publishChecklist: document.getElementById('publish-checklist'),
  publishChapterBtn: document.getElementById('publish-chapter-btn'),
  publishStatus: document.getElementById('publish-status'),
  payoutStatus: document.getElementById('payout-status'),
  payoutSetupBtn: document.getElementById('payout-setup-btn'),
  ratingStatus: document.getElementById('rating-status'),
  ratingAgeSelect: document.getElementById('rating-age-select'),
  ratingWarningsInput: document.getElementById('rating-warnings-input'),
  confirmRatingBtn: document.getElementById('confirm-rating-btn'),
  previewTitle: document.getElementById('preview-title'),
  previewAuthor: document.getElementById('preview-author'),
  previewTags: document.getElementById('preview-tags'),

  studioMain: document.getElementById('studio-main'),
  chatToggle: document.getElementById('chat-toggle'),
  chatHelpingWith: document.getElementById('chat-helping-with'),
  chatLog: document.getElementById('chat-log'),
  chatHint: document.getElementById('chat-hint'),
  composerForm: document.getElementById('composer-form'),
  composerInput: document.getElementById('composer-input'),
  composerSend: document.getElementById('composer-send'),
};

function show(el) {
  el.hidden = false;
}
function hide(el) {
  el.hidden = true;
}

async function init() {
  const { data } = await supabase.auth.getSession();
  state.session = data.session;
  if (state.session) {
    showSessionCard();
  } else {
    show(els.authScreen);
  }
}

// Account.dc.html shows a "Signed in as" confirmation card instead of
// dropping straight into the app when a session already exists (e.g. this
// tab was left open, or auth completed on the other surface). "Writer" is
// this surface's label -- an account can hold both a writers row and a
// readers row, so the label just names which app you're about to continue
// into, not an exclusive account-wide role.
function showSessionCard() {
  renderSessionCard(state.session, { nameEl: els.authSessionName, metaEl: els.authSessionMeta, fallbackName: 'Writer', metaSuffix: 'Writer' });
  hide(els.authFormCard);
  show(els.authSessionCard);
  show(els.authScreen);
}

// Writer-Studio.dc.html lines 68-78: this card is sign-in only, no mode
// toggle -- new writer accounts are created from the storefront's
// reader/writer role picker (web/storefront.html), which redirects here
// (stashPendingDisplayName) after signup.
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
  if (!data.session) {
    els.authError.textContent = 'Check your email to confirm your account, then sign in.';
    return;
  }
  state.session = data.session;
  await enterApp();
});

els.authSessionContinue.addEventListener('click', async () => {
  hide(els.authSessionCard);
  await enterApp();
});

els.authSessionSignout.addEventListener('click', async () => {
  await supabase.auth.signOut();
  state.session = null;
  hide(els.authSessionCard);
  show(els.authFormCard);
});

// Sign-out and Stripe Connect payout onboarding have no control in the
// Studio header anymore (Writer-Studio.dc.html's nav row has none either --
// sign-out happens from the "Signed in as" card above, or from the
// storefront header; Connect onboarding currently has no Studio entry point
// at all, a real functional gap flagged in the handoff summary).

// A writer profile row backs subscription tier / rate limits; it doesn't
// exist until first sign-in, since Supabase Auth owns account creation, not
// our schema. RLS's "writers insert own row" policy lets the signed-in user
// create exactly one row: their own.
async function ensureWriterRow() {
  const userId = state.session.user.id;
  const { data: existing } = await supabase.from('writers').select('id, tier, display_name').eq('id', userId).maybeSingle();
  if (existing) return existing;

  // The signup form's "Display name" field (Account.dc.html suName) is
  // stashed here rather than threaded through as a function argument, since
  // ensureWriterRow also runs on a plain sign-in / session-restore path
  // where there's no form to read from. Consumed once so a later account
  // (different email) doesn't inherit a stale name.
  const pendingName = consumePendingDisplayName();
  const displayName = pendingName || state.session.user.email?.split('@')[0] || 'Writer';
  const { data: created, error } = await supabase
    .from('writers')
    .insert({ id: userId, display_name: displayName, tier: 'quill' })
    .select('id, tier, display_name')
    .single();
  if (error) throw error;
  return created;
}

async function loadManuscripts() {
  const { data, error } = await supabase.from('manuscripts').select('id, title, genre, premise, cover_url, first_published_at').order('created_at', { ascending: true });
  if (error) throw error;
  return data ?? [];
}

// Fallback is the existing text-only look (no image) -- most manuscripts
// won't have a cover_url until a writer uploads one, and the sidebar should
// look intentional either way, not like a broken image.
function renderCover() {
  const url = state.currentManuscript?.cover_url;
  if (url) {
    els.coverPreview.src = url;
    show(els.coverPreview);
    hide(els.coverPlaceholder);
  } else {
    hide(els.coverPreview);
    els.coverPreview.removeAttribute('src');
    show(els.coverPlaceholder);
  }
}

// Mockup format (state.manuscripts[].tierLabel, line 466-467): tier name
// plus per-chapter word budget, e.g. "Quill · 5,000 words/ch" -- not the old
// raw lowercase tier key. Word budget is the same flat WORD_BUDGET_DEFAULT
// the Draft view's bar uses (see that constant's comment for why there's no
// real per-tier number to show instead).
function renderSidebarMeta() {
  if (!state.currentManuscript) return;
  els.sidebarTitle.textContent = state.currentManuscript.title;
  els.sidebarAuthor.textContent = state.writer?.display_name ?? '';
  els.sidebarTier.textContent = state.writer
    ? `${state.writer.tier.charAt(0).toUpperCase()}${state.writer.tier.slice(1)} · ${WORD_BUDGET_DEFAULT.toLocaleString()} words/ch`
    : '';
}

// Matches the storage.buckets limits set in migration 0023 -- server-side is
// the real enforcement (Storage API rejects anything over/outside these),
// this is just a fast client-side check so a writer isn't left waiting on a
// doomed upload over a slow connection.
const COVER_MAX_BYTES = 5 * 1024 * 1024;
const COVER_ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const COVER_EXT_BY_TYPE = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

function setCoverUploadError(message) {
  if (!message) {
    hide(els.coverUploadError);
    els.coverUploadError.textContent = '';
    return;
  }
  els.coverUploadError.textContent = message;
  show(els.coverUploadError);
}

els.coverUploadBtn.addEventListener('click', () => els.coverFileInput.click());

// Upload path `{writer_id}/{manuscript_id}.{ext}` (no timestamp) is
// deliberate: re-uploading a cover overwrites the same storage object
// instead of orphaning the old one, and it's exactly the folder-per-writer
// shape migration 0016's storage RLS policies check via
// storage.foldername(name)[1] = auth.uid()::text.
els.coverFileInput.addEventListener('change', async () => {
  const file = els.coverFileInput.files?.[0];
  els.coverFileInput.value = '';
  if (!file) return;

  setCoverUploadError(null);

  if (!COVER_ALLOWED_TYPES.includes(file.type)) {
    setCoverUploadError('Covers must be JPEG, PNG, WebP, or GIF.');
    return;
  }
  if (file.size > COVER_MAX_BYTES) {
    setCoverUploadError('Covers must be under 5MB.');
    return;
  }
  if (!state.currentManuscript) return;

  const writerId = state.session.user.id;
  const manuscriptId = state.currentManuscript.id;
  const ext = COVER_EXT_BY_TYPE[file.type];
  const path = `${writerId}/${manuscriptId}.${ext}`;

  els.coverUploadBtn.disabled = true;
  els.coverUploadBtn.textContent = 'Uploading…';
  try {
    const { error: uploadError } = await supabase.storage
      .from('covers')
      .upload(path, file, { upsert: true, contentType: file.type });
    if (uploadError) throw uploadError;

    // Cache-bust: the object path is stable across re-uploads (upsert), so
    // without a query param the browser and CDN would keep serving the old
    // image under the same URL after a writer replaces their cover.
    const { data: publicUrlData } = supabase.storage.from('covers').getPublicUrl(path);
    const coverUrl = `${publicUrlData.publicUrl}?v=${Date.now()}`;

    const { error: updateError } = await supabase
      .from('manuscripts')
      .update({ cover_url: coverUrl })
      .eq('id', manuscriptId);
    if (updateError) throw updateError;

    state.currentManuscript.cover_url = coverUrl;
    const listEntry = state.manuscripts.find((m) => m.id === manuscriptId);
    if (listEntry) listEntry.cover_url = coverUrl;
    renderCover();
  } catch (err) {
    setCoverUploadError(err.message ?? 'Cover upload failed.');
  } finally {
    els.coverUploadBtn.disabled = false;
    els.coverUploadBtn.textContent = 'Upload cover';
  }
});

// ---------------------------------------------------------------------------
// Genre tag picker (Conceive / "Start Here" view)
// ---------------------------------------------------------------------------

// Replaces a manuscript's full tag set to match `tagNames`, in that order.
// `position` (migration 0027) records the order chosen in the picker --
// manuscript_tags has no other reliable ordering signal (see that
// migration's comment for why created_at can't stand in for it).
async function saveManuscriptTags(manuscriptId, tagNames) {
  if (tagNames.length > 0) {
    const { error: upsertError } = await supabase
      .from('tags')
      .upsert(
        tagNames.map((name) => ({ name })),
        { onConflict: 'name', ignoreDuplicates: true },
      );
    if (upsertError) throw upsertError;
  }

  const { error: deleteError } = await supabase.from('manuscript_tags').delete().eq('manuscript_id', manuscriptId);
  if (deleteError) throw deleteError;
  if (tagNames.length === 0) return;

  const { data: tagRows, error: tagsError } = await supabase.from('tags').select('id, name').in('name', tagNames);
  if (tagsError) throw tagsError;
  const idByName = new Map(tagRows.map((t) => [t.name, t.id]));

  const { error: linkError } = await supabase.from('manuscript_tags').insert(
    tagNames.map((name, index) => ({ manuscript_id: manuscriptId, tag_id: idByName.get(name), position: index })),
  );
  if (linkError) throw linkError;
}

async function loadManuscriptTagNames(manuscriptId) {
  if (!manuscriptId) return [];
  const { data, error } = await supabase
    .from('manuscript_tags')
    .select('position, tags(name)')
    .eq('manuscript_id', manuscriptId)
    .order('position', { ascending: true });
  if (error || !data) return [];
  return data.map((row) => row.tags?.name).filter(Boolean);
}

function renderSelectedTagChips(container, tagNames, { removable } = { removable: false }) {
  container.innerHTML = '';
  tagNames.forEach((name, i) => {
    const chip = document.createElement(removable ? 'button' : 'span');
    chip.className = 'selected-tag';
    if (removable) chip.type = 'button';
    const order = document.createElement('span');
    order.className = 'selected-tag-order';
    order.textContent = String(i + 1);
    chip.appendChild(order);
    chip.appendChild(document.createTextNode(name));
    if (removable) chip.addEventListener('click', () => toggleGenreTag(name));
    container.appendChild(chip);
  });
}

function renderGenreTagPicker() {
  els.tagCount.textContent = `${state.selectedTags.length} / ${MAX_GENRE_TAGS} chosen`;
  // Writer-Studio.dc.html line 131 (tagCountColor): gold once all five slots
  // are used, muted otherwise.
  els.tagCount.style.color = state.selectedTags.length >= MAX_GENRE_TAGS ? 'var(--gold-foil-light)' : '';
  renderSelectedTagChips(els.selectedTagsEl, state.selectedTags, { removable: true });

  els.tagGroupsEl.innerHTML = '';
  for (const group of TAG_GROUPS) {
    const wrap = document.createElement('div');
    const label = document.createElement('div');
    label.className = 'tag-group-label';
    label.textContent = group.group;
    wrap.appendChild(label);

    const row = document.createElement('div');
    row.className = 'tag-group-tags';
    for (const tag of group.tags) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tag-pill';
      btn.textContent = tag;
      if (state.selectedTags.includes(tag)) btn.classList.add('selected');
      btn.addEventListener('click', () => toggleGenreTag(tag));
      row.appendChild(btn);
    }
    wrap.appendChild(row);
    els.tagGroupsEl.appendChild(wrap);
  }

  renderPublishPreview();
  if (els.draftOpen && !els.draftOpen.hidden) renderMoodBackdrop();
}

async function toggleGenreTag(name) {
  if (!state.currentManuscript) return;
  const idx = state.selectedTags.indexOf(name);
  if (idx >= 0) {
    state.selectedTags.splice(idx, 1);
  } else {
    if (state.selectedTags.length >= MAX_GENRE_TAGS) return;
    state.selectedTags.push(name);
  }
  renderGenreTagPicker();
  try {
    await saveManuscriptTags(state.currentManuscript.id, state.selectedTags);
  } catch (error) {
    console.error("Couldn't save genre tags:", error);
  }
  renderPublishChecklist();
}

async function refreshGenreTags() {
  state.selectedTags = state.currentManuscript ? await loadManuscriptTagNames(state.currentManuscript.id) : [];
  renderGenreTagPicker();
}

// ---------------------------------------------------------------------------
// Story bible boxes (Conceive view). Each box is one story_bible_entries row
// at tier "global", name = the box key (see genreTags.js's BIBLE_FIELDS
// comment for why entity_type is left null). Written directly from the
// Studio, the same "writer confirms, no AI tool call needed" pattern
// content_ratings already uses below -- the AI's StoryBible tool proposes
// entries for the writer to review in chat; typing directly into a box, or
// clicking "Add to <box>" under a chat reply, is the writer confirming, so
// it saves straight to the table rather than round-tripping through the
// model.
// ---------------------------------------------------------------------------

async function loadBible(manuscriptId) {
  const bible = {};
  if (!manuscriptId) return bible;
  const { data, error } = await supabase
    .from('story_bible_entries')
    .select('name, content')
    .eq('manuscript_id', manuscriptId)
    .eq('tier', 'global')
    .in('name', BIBLE_FIELDS.map((f) => f.key));
  if (error || !data) return bible;
  for (const row of data) bible[row.name] = row.content;
  return bible;
}

// Distinguishable from a plain save error so callers can show "this changed
// elsewhere" instead of a generic failure message.
class BibleFieldConflictError extends Error {}

// Mirrors storyBible.ts's saveEntry() for tier "global": update in place if
// a row for this name already exists, otherwise insert one.
//
// The update branch uses the same optimistic-concurrency pattern as
// saveChapter()'s chapter_bodies write: the StoryBible AI tool can propose
// and confirm an entry for this same field while a writer has it open and
// is typing, and a blind update would silently overwrite whichever save
// landed second with no warning. story_bible_entries has the same
// `story_bible_entries_set_updated_at` trigger chapters does (0002), so a
// zero-row result from `.eq('updated_at', ...)` means someone else wrote to
// this field first.
async function saveBibleField(manuscriptId, key, content) {
  const { data: existing } = await supabase
    .from('story_bible_entries')
    .select('id, updated_at')
    .eq('manuscript_id', manuscriptId)
    .eq('tier', 'global')
    .eq('name', key)
    .maybeSingle();

  if (existing) {
    const { data, error } = await supabase
      .from('story_bible_entries')
      .update({ content })
      .eq('id', existing.id)
      .eq('updated_at', existing.updated_at)
      .select('updated_at');
    if (error) throw error;
    if (!data || data.length === 0) {
      throw new BibleFieldConflictError(
        'This field changed elsewhere since you started editing — most likely your collaborator updated it. Your change was not saved; reload to see the current version.',
      );
    }
  } else {
    const { error } = await supabase.from('story_bible_entries').insert({ manuscript_id: manuscriptId, tier: 'global', name: key, content });
    if (error) throw error;
  }
}

const bibleSaveStatusEls = {};
let bibleSaveTimer = null;

function renderBibleGrid() {
  els.bibleGrid.innerHTML = '';
  for (const field of BIBLE_FIELDS) {
    const box = document.createElement('div');
    box.className = 'bible-box';
    if (state.activeBibleField === field.key) box.classList.add('active');

    const head = document.createElement('div');
    head.className = 'bible-box-head';
    const label = document.createElement('div');
    label.className = 'bible-box-label';
    label.textContent = field.label;
    head.appendChild(label);
    if (state.activeBibleField === field.key) {
      const badge = document.createElement('span');
      badge.className = 'bible-box-active-badge';
      badge.textContent = 'Insert here';
      head.appendChild(badge);
    }
    box.appendChild(head);

    const textarea = document.createElement('textarea');
    textarea.rows = 4;
    textarea.placeholder = field.placeholder;
    textarea.value = state.bible[field.key] ?? '';
    textarea.addEventListener('focus', () => {
      state.activeBibleField = field.key;
      renderBibleGrid();
    });
    textarea.addEventListener('input', () => {
      state.bible[field.key] = textarea.value;
      scheduleBibleSave(field.key, textarea.value, statusEl);
    });
    box.appendChild(textarea);

    const statusEl = document.createElement('div');
    statusEl.className = 'bible-box-status';
    bibleSaveStatusEls[field.key] = statusEl;
    box.appendChild(statusEl);

    box.addEventListener('click', (e) => {
      if (e.target !== textarea) {
        state.activeBibleField = field.key;
        renderBibleGrid();
        box.querySelector('textarea')?.focus();
      }
    });

    els.bibleGrid.appendChild(box);
  }
}

function scheduleBibleSave(key, content, statusEl) {
  statusEl.textContent = 'Saving…';
  clearTimeout(bibleSaveTimer);
  bibleSaveTimer = setTimeout(async () => {
    if (!state.currentManuscript) return;
    try {
      await saveBibleField(state.currentManuscript.id, key, content);
      statusEl.textContent = 'Saved.';
      renderPublishChecklist();
    } catch (error) {
      statusEl.textContent = error instanceof BibleFieldConflictError ? error.message : `Couldn't save: ${error.message}`;
    }
  }, 700);
}

async function refreshBible() {
  state.bible = state.currentManuscript ? await loadBible(state.currentManuscript.id) : {};
  renderBibleGrid();
}

// Appends AI-suggested text into the currently active bible box and saves it
// -- the "Add to <box>" action under a chat reply, same mechanism as typing.
async function addToBible(text) {
  const key = state.activeBibleField;
  const existing = state.bible[key] ?? '';
  const next = existing ? `${existing}\n\n${text}` : text;
  state.bible[key] = next;
  renderBibleGrid();
  if (!state.currentManuscript) return;
  try {
    await saveBibleField(state.currentManuscript.id, key, next);
    renderPublishChecklist();
  } catch (error) {
    // A conflict here means the inserted text above is NOT actually
    // persisted, even though it's already showing in the box -- console.error
    // alone would leave the writer believing it saved. Route through the same
    // status element scheduleBibleSave uses so the failure is visible.
    const statusEl = bibleSaveStatusEls[key];
    if (statusEl) {
      statusEl.textContent = error instanceof BibleFieldConflictError ? error.message : `Couldn't save: ${error.message}`;
    }
    console.error("Couldn't save to bible:", error);
  }
}

// ---------------------------------------------------------------------------
// Chapters (sidebar list, grouped into blocks of 100 past that threshold --
// pure frontend pagination, no backend change)
// ---------------------------------------------------------------------------

const CHAPTER_BLOCK_SIZE = 100;

// Matches countWords() in src/lib/tools/chapterRef.ts exactly. word_count is a
// stored column the AI tools also maintain, so a different formula here would
// make the sidebar disagree with what the assistant reports.
function countWords(text) {
  return text.split(/\s+/).filter(Boolean).length;
}

async function loadChapterSidebar() {
  if (!state.currentManuscript) {
    state.chapters = [];
    renderChapterSidebar();
    return;
  }
  const { data, error } = await supabase
    .from('chapters')
    .select('id, chapter_number, title, word_count, is_published')
    .eq('manuscript_id', state.currentManuscript.id)
    .order('chapter_number', { ascending: true });

  state.chapters = error || !data ? [] : data;
  state.chapterLoadError = error?.message ?? null;
  if (state.chapterBlock * CHAPTER_BLOCK_SIZE >= state.chapters.length) state.chapterBlock = 0;
  renderChapterSidebar();
}

function renderChapterSidebar() {
  els.chapterSidebarList.innerHTML = '';

  if (state.chapterLoadError) {
    const empty = document.createElement('li');
    empty.className = 'empty-note';
    empty.textContent = `Couldn't load chapters: ${state.chapterLoadError}`;
    els.chapterSidebarList.appendChild(empty);
    hide(els.chapterBlockSelect);
    return;
  }
  if (state.chapters.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty-note';
    empty.textContent = 'No chapters yet.';
    els.chapterSidebarList.appendChild(empty);
    hide(els.chapterBlockSelect);
    return;
  }

  const numBlocks = Math.max(Math.ceil(state.chapters.length / CHAPTER_BLOCK_SIZE), 1);
  if (numBlocks > 1) {
    show(els.chapterBlockSelect);
    els.chapterBlockSelect.innerHTML = '';
    for (let i = 0; i < numBlocks; i++) {
      const opt = document.createElement('option');
      opt.value = String(i);
      const start = i * CHAPTER_BLOCK_SIZE + 1;
      const end = Math.min((i + 1) * CHAPTER_BLOCK_SIZE, state.chapters.length);
      opt.textContent = `${start}–${end}`;
      els.chapterBlockSelect.appendChild(opt);
    }
    els.chapterBlockSelect.value = String(state.chapterBlock);
  } else {
    hide(els.chapterBlockSelect);
  }

  const start = state.chapterBlock * CHAPTER_BLOCK_SIZE;
  const visible = state.chapters.slice(start, start + CHAPTER_BLOCK_SIZE);

  for (const chapter of visible) {
    const li = document.createElement('li');
    const entry = document.createElement('button');
    entry.className = 'chapter-entry';
    entry.type = 'button';

    const titleEl = document.createElement('span');
    titleEl.className = 'chapter-title';
    titleEl.textContent = chapter.title ? `${chapter.chapter_number}. ${chapter.title}` : `Chapter ${chapter.chapter_number}`;

    const badge = document.createElement('span');
    badge.className = `publish-badge ${chapter.is_published ? 'live' : 'draft'}`;
    badge.textContent = chapter.is_published ? 'live' : 'draft';
    titleEl.appendChild(badge);

    const metaEl = document.createElement('span');
    metaEl.className = 'chapter-meta';
    metaEl.textContent = `${chapter.word_count} words`;

    entry.appendChild(titleEl);
    entry.appendChild(metaEl);
    entry.dataset.chapterId = chapter.id;
    entry.addEventListener('click', () => selectChapterForDraft(chapter.id, chapter.chapter_number));
    li.appendChild(entry);
    els.chapterSidebarList.appendChild(li);
  }
  highlightOpenChapter();
}

els.chapterBlockSelect.addEventListener('change', () => {
  state.chapterBlock = Number(els.chapterBlockSelect.value);
  renderChapterSidebar();
});

els.newChapterBtn.addEventListener('click', async () => {
  await flushPendingSave();
  const maxNumber = state.chapters.reduce((max, c) => Math.max(max, c.chapter_number), 0);
  state.draftChapterNumber = maxNumber + 1;
  closeManuscriptPane();
  state.view = 'draft';
  applyView();
  renderDraftView();
});

// Opens an existing chapter (or, if it hasn't been written yet, shows the
// empty Draft state) and switches to the Draft tab -- clicking a chapter in
// the sidebar is always "go write/read this chapter."
async function selectChapterForDraft(chapterId, chapterNumber) {
  await flushPendingSave();
  state.draftChapterNumber = chapterNumber;
  state.flags = [];
  state.view = 'draft';
  applyView();
  await openChapter(chapterId);
  renderDraftView();
}

function setManuscriptState(text, kind) {
  if (!text) {
    els.manuscriptState.hidden = true;
    return;
  }
  els.manuscriptState.hidden = false;
  els.manuscriptState.textContent = text;
  els.manuscriptState.className = `manuscript-state manuscript-state-${kind}`;
}

// Writer-Studio.dc.html lines 208-211: no Save button -- the line editor's
// onInput patches state directly. There's a real backend here (optimistic
// concurrency against updated_at, a separate chapter_bodies table), so a
// debounced autosave stands in for the explicit click that used to trigger
// saveChapter(); the mockup's own model has no concept of "unsaved" at all.
const AUTOSAVE_DELAY_MS = 1200;
let autosaveTimer = null;

function markDirty() {
  if (!state.openChapter) return;
  state.manuscriptDirty = true;
  setManuscriptState('Unsaved', 'dirty');
  renderDraftHeader();
  scheduleAutosave();
}

function scheduleAutosave() {
  if (autosaveTimer) clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    autosaveTimer = null;
    saveChapter();
  }, AUTOSAVE_DELAY_MS);
}

// Guard before anything that would swap out the editor buffer: with autosave
// (see scheduleAutosave), "discard" isn't really the choice on offer anymore
// -- flush whatever's pending so a quick chapter-switch can't race the
// debounce timer and drop the last few keystrokes.
async function flushPendingSave() {
  if (autosaveTimer) {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
  }
  if (state.manuscriptDirty) {
    await saveChapter();
  }
}

async function openChapter(chapterId) {
  // Two calls because `content` is no longer a selectable column for
  // authenticated clients (migration 0012, closing the paywall). Writers reach
  // their own text through the same accessor readers use -- it returns the full
  // content for a manuscript's owner regardless of publish state or price, so
  // there is exactly one definition of who may read a chapter.
  const [{ data, error }, { data: content, error: contentError }] = await Promise.all([
    supabase
      .from('chapters')
      .select('id, chapter_number, title, word_count, is_published, updated_at')
      .eq('id', chapterId)
      .maybeSingle(),
    supabase.rpc('chapter_content_for_viewer', { p_chapter_id: chapterId }),
  ]);

  if (error || !data) {
    setManuscriptState(error ? `Couldn't open: ${error.message}` : 'Chapter not found', 'error');
    return;
  }
  if (contentError) {
    setManuscriptState(`Couldn't load the text: ${contentError.message}`, 'error');
    return;
  }

  state.openChapter = { ...data, content: content ?? '' };
  state.manuscriptDirty = false;
  els.manuscriptConflict.hidden = true;
  setManuscriptState(null);
  highlightOpenChapter();
}

function highlightOpenChapter() {
  els.chapterSidebarList.querySelectorAll('.chapter-entry').forEach((entry) => {
    entry.classList.toggle('chapter-entry-open', entry.dataset.chapterId === state.openChapter?.id);
  });
}

async function saveChapter() {
  if (!state.openChapter) return;
  const content = currentLineEditorContent();

  setManuscriptState('Saving…', 'saving');

  // Optimistic concurrency against updated_at: the assistant's ManuscriptEdit
  // can rewrite this same chapter while it sits open in the editor, and a blind
  // update would silently destroy that work. The chapters_set_updated_at trigger
  // guarantees the timestamp moves on every write, so a zero-row result here
  // means someone else got there first.
  const { data, error } = await supabase
    .from('chapters')
    .update({ word_count: countWords(content) })
    .eq('id', state.openChapter.id)
    .eq('updated_at', state.openChapter.updated_at)
    .select('updated_at');

  if (error) {
    setManuscriptState(`Save failed: ${error.message}`, 'error');
    return;
  }

  if (!data || data.length === 0) {
    state.manuscriptDirty = true;
    setManuscriptState('Not saved', 'error');
    els.manuscriptConflict.hidden = false;
    els.manuscriptConflict.textContent =
      'This chapter changed elsewhere since you opened it — most likely your collaborator edited it. Your text here has not been saved and nothing was overwritten. Copy anything you want to keep, then reopen the chapter to load the current version.';
    return;
  }

  const { error: bodyError } = await supabase.from('chapter_bodies').update({ content }).eq('chapter_id', state.openChapter.id);

  if (bodyError) {
    setManuscriptState(`Save failed: ${bodyError.message}`, 'error');
    return;
  }

  state.openChapter.updated_at = data[0].updated_at;
  state.openChapter.content = content;
  state.manuscriptDirty = false;
  setManuscriptState('Saved', 'saved');
  renderDraftHeader();
  await loadChapterSidebar();
}

function closeManuscriptPane() {
  state.openChapter = null;
  state.manuscriptDirty = false;
}

// If the assistant touched the open chapter during a turn, reload it rather than
// leaving a stale buffer that would fail to save later.
async function refreshOpenChapterAfterTools(toolActivity) {
  if (!state.openChapter || !toolActivity?.length) return;
  const mutated = toolActivity.some((entry) => !entry.isError && MUTATING_TOOLS.has(entry.name));
  if (!mutated) return;

  const { data } = await supabase.from('chapters').select('updated_at').eq('id', state.openChapter.id).maybeSingle();
  if (!data || data.updated_at === state.openChapter.updated_at) return;

  if (state.manuscriptDirty) {
    els.manuscriptConflict.hidden = false;
    els.manuscriptConflict.textContent =
      'Your collaborator just changed this chapter, and you have unsaved edits here. Saving now will be refused rather than overwrite them — copy what you want to keep, then reopen the chapter.';
    return;
  }
  await openChapter(state.openChapter.id);
  renderDraftView();
}

// After a Generate/assist turn, a brand-new chapter (no `chapters` row when
// the turn started) may now exist. Re-check by number and open it so the
// line editor shows what the assistant actually wrote.
async function syncDraftChapterAfterTools() {
  if (!state.currentManuscript || state.draftChapterNumber == null) return;
  if (state.openChapter?.chapter_number === state.draftChapterNumber) return;
  const { data } = await supabase
    .from('chapters')
    .select('id')
    .eq('manuscript_id', state.currentManuscript.id)
    .eq('chapter_number', state.draftChapterNumber)
    .maybeSingle();
  if (data) await openChapter(data.id);
  renderDraftView();
}

// Last line of defence: a writer closing the tab mid-scene shouldn't lose it.
window.addEventListener('beforeunload', (e) => {
  if (!state.manuscriptDirty) return;
  e.preventDefault();
  e.returnValue = '';
});

// ---------------------------------------------------------------------------
// Draft view: brief + generate, numbered-line editor, word-budget bar, assists
// ---------------------------------------------------------------------------

// Per-line array kept in sync with the textual chapter content. Rebuilt
// whenever a chapter is (re)opened; individual line edits patch this array
// in place rather than re-splitting on every keystroke.
let draftLines = [];

function renderDraftView() {
  if (state.draftChapterNumber == null) {
    show(els.draftEmpty);
    els.draftEmpty.textContent = 'Pick a chapter in the sidebar, or start a new one, to draft here.';
    hide(els.draftOpen);
    return;
  }

  const existingChapter = state.openChapter?.chapter_number === state.draftChapterNumber ? state.openChapter : null;

  if (!existingChapter) {
    hide(els.draftEmpty);
    show(els.draftOpen);
    draftLines = [];
    els.draftChapterTitle.textContent = `Chapter ${state.draftChapterNumber} — not written yet`;
    els.lineEditor.innerHTML = '';
    const note = document.createElement('p');
    note.className = 'flag-empty';
    note.textContent = 'Nothing here yet. Describe it in the brief above and click "Generate chapter", or ask your collaborator to write it.';
    els.lineEditor.appendChild(note);
    els.lineEditor.style.background = '';
    els.moodLabel.textContent = '';
    els.draftWordLabel.textContent = `0 / ${WORD_BUDGET_DEFAULT.toLocaleString()} words`;
    els.wordBudgetFill.style.width = '0%';
    els.wordBudgetFill.classList.remove('over');
    renderAssistCards();
    return;
  }

  hide(els.draftEmpty);
  show(els.draftOpen);
  draftLines = existingChapter.content.split('\n');
  renderMoodBackdrop();
  renderLineEditor();
  renderDraftHeader();
  renderAssistCards();
}

// Writer-Studio.dc.html lines 197-198/391-397: a label plus a
// radial-gradient wash behind the line editor, picked from whichever
// selected genre tag matches a mood bucket first.
function renderMoodBackdrop() {
  const mood = getMood(state.selectedTags);
  els.moodLabel.textContent = mood.tags
    ? `Mood backdrop: ${mood.label} — set automatically from your top genre tag.`
    : `Mood backdrop: ${mood.label}`;
  els.lineEditor.style.background = mood.bg;
}

function renderDraftHeader() {
  const chapter = state.openChapter;
  if (!chapter || chapter.chapter_number !== state.draftChapterNumber) return;
  els.draftChapterTitle.textContent = chapter.title ? `${chapter.chapter_number}. ${chapter.title}` : `Chapter ${chapter.chapter_number}`;
  const wordCount = countWords(currentLineEditorContent());
  const over = wordCount > WORD_BUDGET_DEFAULT;
  const left = WORD_BUDGET_DEFAULT - wordCount;
  els.draftWordLabel.textContent = `${wordCount.toLocaleString()} / ${WORD_BUDGET_DEFAULT.toLocaleString()} words · ${
    over ? Math.abs(left).toLocaleString() + ' over' : left.toLocaleString() + ' left'
  }`;
  // Writer-Studio.dc.html line 191/713 (wordColor): the label itself, not
  // just the bar fill, turns red-pencil once the chapter is over budget.
  els.draftWordLabel.style.color = over ? 'var(--red-pencil)' : '';
  els.wordBudgetFill.style.width = `${Math.min(Math.round((wordCount / WORD_BUDGET_DEFAULT) * 100), 100)}%`;
  els.wordBudgetFill.classList.toggle('over', over);
}

function currentLineEditorContent() {
  return draftLines.join('\n');
}

function renderLineEditor() {
  els.lineEditor.innerHTML = '';
  draftLines.forEach((text, i) => {
    const row = document.createElement('div');
    row.className = 'line-row';

    const num = document.createElement('span');
    num.className = 'line-num';
    num.textContent = String(i + 1);
    row.appendChild(num);

    const input = document.createElement('input');
    input.value = text;
    input.addEventListener('input', () => {
      draftLines[i] = input.value;
      markDirty();
    });
    row.appendChild(input);

    if (text.trim()) {
      const rewriteBtn = document.createElement('button');
      rewriteBtn.type = 'button';
      rewriteBtn.className = 'line-rewrite-btn';
      rewriteBtn.textContent = 'Rewrite';
      rewriteBtn.addEventListener('click', () => rewriteLine(i));
      row.appendChild(rewriteBtn);
    }

    els.lineEditor.appendChild(row);
  });
}

// Asks the collaborator to rewrite just this line, via ManuscriptEdit
// (old_text = this exact line, new_text = the rewrite). ManuscriptEdit is
// gated to the Polish/Publish tool sets (src/lib/tools/schemas.ts), not
// Draft, so this sends with view "polish" even though the writer stays on
// the Draft tab -- same real tool, no widening of what Draft's agent can do.
// Requires the chapter to have been ManuscriptRead in this conversation
// first; the assistant does that itself per the tool's own usage policy.
function rewriteLine(index) {
  if (!state.openChapter) return;
  const original = draftLines[index];
  if (!original || !original.trim()) return;
  const chapterRef = String(state.openChapter.chapter_number);
  sendMessage(`In chapter ${chapterRef}, rewrite exactly this line (read the chapter first if you haven't this conversation):\n\n"${original}"`, 'polish');
}

// Writer-Studio.dc.html lines 82-87/705-707 (state.generating): the Generate
// button swaps its label for a spinner + "Generating…" and disables itself
// for the duration of the request, rather than staying static while the AI
// call is in flight.
let generatingChapter = false;
function setGeneratingChapter(on) {
  generatingChapter = on;
  els.generateChapterBtn.disabled = on;
  els.generateChapterBtn.innerHTML = on ? '<span class="studio-spinner"></span>Generating…' : 'Generate chapter';
}

els.generateChapterBtn.addEventListener('click', async () => {
  if (state.draftChapterNumber == null || !state.currentManuscript || generatingChapter) return;
  const brief = els.briefInput.value.trim();
  const chapterRef = String(state.draftChapterNumber);
  const exists = state.openChapter?.chapter_number === state.draftChapterNumber;
  const instruction = exists
    ? `Continue drafting chapter ${chapterRef}${brief ? `, using this brief: ${brief}` : ' from where it leaves off.'}`
    : `Write chapter ${chapterRef}${brief ? ` using this brief: ${brief}` : ' from the story bible.'}`;
  setGeneratingChapter(true);
  try {
    await sendMessage(instruction, 'draft');
  } finally {
    setGeneratingChapter(false);
  }
});

function renderAssistCards() {
  const chapterRef = String(state.draftChapterNumber ?? '');
  const assists = [
    {
      label: 'Draft from the bible',
      desc: "Writes the rest of this chapter using your story bible for names, places and tone. It stops at your plan's word ceiling — it won't draft past what you're paying for.",
      run: () => sendMessage(`Draft the rest of chapter ${chapterRef} from the story bible.`, 'draft'),
    },
    {
      label: 'Trim to fit my plan',
      desc: "Finds what to cut when you're over budget, without touching the bible or changing what happened. One suggested cut per ask — it won't loop and re-cut on its own.",
      // PolishPass lives in the Polish/Publish tool sets, not Draft -- same
      // real-tool-via-view-override approach as rewriteLine() above.
      run: () => sendMessage(`Trim chapter ${chapterRef} to fit a ${WORD_BUDGET_DEFAULT.toLocaleString()}-word plan.`, 'polish'),
    },
    {
      label: 'Rewrite a passage',
      desc: "Give it a passage and what's wrong with it — pace, voice, clarity — and it returns a rewrite at the same length or shorter, so your count never grows.",
      run: () => {
        els.composerInput.value = `In chapter ${chapterRef}, rewrite this passage — [paste it here] — because [what's wrong with it].`;
        els.composerInput.focus();
      },
    },
  ];

  els.assistCards.innerHTML = '';
  for (const a of assists) {
    const card = document.createElement('div');
    card.className = 'card assist-card';
    const title = document.createElement('div');
    title.className = 'assist-card-title';
    title.textContent = a.label;
    const desc = document.createElement('div');
    desc.className = 'assist-card-desc';
    desc.textContent = a.desc;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'assist-card-run';
    btn.textContent = 'Ask';
    btn.disabled = state.draftChapterNumber == null;
    btn.addEventListener('click', a.run);
    card.appendChild(title);
    card.appendChild(desc);
    card.appendChild(btn);
    els.assistCards.appendChild(card);
  }
}

// Content rating panel removed (Writer-Studio.dc.html lines 89-116 -- the
// sidebar ends with the chapters panel, no standalone rating form). The
// underlying ACL compliance gate is untouched: PublishChapter still refuses
// to publish an unrated/unconfirmed chapter server-side (CLAUDE.md's
// non-negotiable rail) -- a writer now sets/confirms a rating by asking the
// collaborator to run ContentRating (docs/ai-writing-assistant-system-prompt.md),
// same chat-first flow the mockup uses for everything else, rather than
// through a dedicated UI here. Flagged in the handoff summary: this is a
// compliance-adjacent UI removal, not a routine cosmetic one.

// ---------------------------------------------------------------------------
// Polish view: flag cards. Purely presentational grouping of
// ConsistencyCheck/PolishPass tool activity (CLAUDE.md build note under
// RECONCILED DECISIONs: "no backend equivalent to preserve"). Accept/Dismiss
// only remove the card locally -- there is no flags table to write to.
// ---------------------------------------------------------------------------

const AGENT_BY_TOOL = {
  ConsistencyCheck: { agent: 'Continuity Agent', type: 'Continuity', color: 'var(--red-pencil)' },
};

function agentForPolishPass(detail) {
  // TOOL_DETAIL_KEYS only surfaces `scope` for PolishPass calls (see
  // src/routes/ai.ts) -- "light" is the Proofreader's pass, "line"/"full"
  // is the Line Editor's.
  if (detail === 'light') return { agent: 'Proofreader', type: 'Grammar', color: 'var(--gold-foil-light)' };
  return { agent: 'Line Editor', type: 'Style', color: 'var(--gold-foil)' };
}

function pushFlagsFromTurn(toolActivity, replyText) {
  for (const entry of toolActivity ?? []) {
    if (entry.isError) continue;
    let info = null;
    if (entry.name === 'ConsistencyCheck') info = AGENT_BY_TOOL.ConsistencyCheck;
    else if (entry.name === 'PolishPass') info = agentForPolishPass(entry.detail);
    if (!info) continue;
    state.flags.push({ id: nextFlagId++, ...info, note: replyText || 'See the collaborator panel for details.' });
  }
  renderFlagCards();
}

function renderFlagCards() {
  els.flagCount.textContent = `${state.flags.length} open`;
  els.flagCards.innerHTML = '';
  if (state.flags.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'flag-empty';
    empty.textContent = 'No flags yet. Ask a Continuity, Line Editor, or Proofreader pass in the collaborator panel to populate this list.';
    els.flagCards.appendChild(empty);
    return;
  }
  for (const flag of state.flags) {
    const card = document.createElement('div');
    card.className = 'flag-card';

    const left = document.createElement('div');
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;';
    const type = document.createElement('span');
    type.className = 'flag-card-type';
    type.style.cssText = `color:${flag.color};border:1px solid ${flag.color};`;
    type.textContent = flag.type;
    const agent = document.createElement('span');
    agent.className = 'flag-card-agent';
    agent.textContent = `flagged by ${flag.agent}`;
    head.appendChild(type);
    head.appendChild(agent);
    left.appendChild(head);
    const note = document.createElement('div');
    note.className = 'flag-card-note';
    note.textContent = flag.note;
    left.appendChild(note);
    card.appendChild(left);

    const actions = document.createElement('div');
    actions.className = 'flag-card-actions';
    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'link-button pill';
    dismissBtn.textContent = 'Dismiss';
    dismissBtn.addEventListener('click', () => removeFlag(flag.id));
    const acceptBtn = document.createElement('button');
    acceptBtn.type = 'button';
    acceptBtn.className = 'btn btn-primary';
    acceptBtn.style.padding = '6px 12px';
    acceptBtn.style.fontSize = '0.75rem';
    acceptBtn.textContent = 'Accept';
    acceptBtn.addEventListener('click', () => removeFlag(flag.id));
    actions.appendChild(dismissBtn);
    actions.appendChild(acceptBtn);
    card.appendChild(actions);

    els.flagCards.appendChild(card);
  }
}

function removeFlag(id) {
  state.flags = state.flags.filter((f) => f.id !== id);
  renderFlagCards();
  renderPublishChecklist();
}

// ---------------------------------------------------------------------------
// Publish view
// ---------------------------------------------------------------------------

function renderPublishView() {
  const chapter = state.openChapter;
  els.publishChapterTitle.value = chapter?.title ?? '';
  els.publishChapterTitle.disabled = !chapter;
  // chapters.author_note has no column yet (draft migration 0028, not applied
  // live) -- field stays display-only, cleared per chapter, until that lands.
  els.publishAuthorNote.value = '';
  els.publishAuthorNote.disabled = !chapter;
  if (chapter?.is_published) {
    els.publishVisibilityLive.checked = true;
  } else {
    els.publishVisibilityDraft.checked = true;
  }
  els.publishVisibilityDraft.disabled = !chapter;
  els.publishVisibilityLive.disabled = !chapter;
  els.publishChapterBtn.disabled = !chapter;
  els.arenaSubmitCheckbox.checked = false;
  els.arenaSubmitCheckbox.disabled = !chapter;
  renderArenaBracketNote();
  renderPublishChecklist();
  renderPublishPreview();
  // Fire-and-forget: every renderPublishView() call site just needs the
  // rating card to eventually reflect the open chapter, none of them wait on
  // it -- refreshContentRating() re-renders the checklist itself once the
  // fetch resolves, same pattern as the rest of this view's async pieces.
  refreshContentRating();
}

// Loads the real content_ratings row (RLS already lets a writer read/write
// their own -- see 0002's "writers manage own content ratings" policy), the
// actual persisted state PublishChapter's server-side gate checks against.
// This is deliberately separate from anything the AI's ContentRating tool
// says in chat -- that tool only ever suggests, never persists (see its own
// comment in src/lib/tools/contentRating.ts), specifically so an AI
// suggestion alone can never satisfy this compliance gate.
async function refreshContentRating() {
  const chapter = state.openChapter;
  if (!chapter) {
    state.currentRating = null;
    renderRatingCard();
    renderPublishChecklist();
    return;
  }
  const { data, error } = await supabase.from('content_ratings').select('age_rating, warnings, writer_confirmed').eq('chapter_id', chapter.id).maybeSingle();
  state.currentRating = error ? null : data;
  renderRatingCard();
  renderPublishChecklist();
}

function renderRatingCard() {
  const chapter = state.openChapter;
  els.ratingAgeSelect.disabled = !chapter;
  els.ratingWarningsInput.disabled = !chapter;
  els.confirmRatingBtn.disabled = !chapter;

  const rating = state.currentRating;
  if (!chapter) {
    els.ratingStatus.textContent = 'Open a chapter to set its content rating.';
  } else if (rating?.writer_confirmed) {
    els.ratingStatus.textContent = `Confirmed: ${rating.age_rating}${rating.warnings?.length ? ` — ${rating.warnings.join(', ')}` : ' — no warnings'}.`;
  } else {
    els.ratingStatus.textContent = 'No rating confirmed yet for this chapter — ask your collaborator for a suggestion, then set and confirm it below.';
  }

  // Only prefill from a saved rating -- an unconfirmed AI chat suggestion
  // never reaches these fields, so a writer always types/picks what they're
  // about to confirm rather than a checkbox rubber-stamping the AI's words.
  if (rating) {
    if (rating.age_rating) els.ratingAgeSelect.value = rating.age_rating;
    els.ratingWarningsInput.value = (rating.warnings ?? []).join(', ');
  } else if (chapter) {
    els.ratingWarningsInput.value = '';
  }
}

els.confirmRatingBtn.addEventListener('click', async () => {
  const chapter = state.openChapter;
  if (!chapter) return;
  const warnings = els.ratingWarningsInput.value
    .split(',')
    .map((w) => w.trim())
    .filter(Boolean);

  els.confirmRatingBtn.disabled = true;
  const { error } = await supabase
    .from('content_ratings')
    .upsert({ chapter_id: chapter.id, age_rating: els.ratingAgeSelect.value, warnings, writer_confirmed: true }, { onConflict: 'chapter_id' });
  els.confirmRatingBtn.disabled = false;

  if (error) {
    els.ratingStatus.textContent = `Couldn't save the rating: ${error.message}`;
    return;
  }
  await refreshContentRating();
});

// --- Payouts (Stripe Connect Express onboarding) ------------------------
// Writer-level, not chapter-level -- called once from enterApp(), not from
// renderPublishView(), since it doesn't depend on which chapter is open (or
// whether one is open at all).

async function refreshPayoutStatus() {
  try {
    const response = await fetch(`${API_BASE_URL}/api/stripe/connect/status`, {
      headers: { Authorization: `Bearer ${state.session.access_token}` },
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? 'Could not check payout status');
    renderPayoutStatus(data);
  } catch (err) {
    els.payoutStatus.textContent = `Couldn't check payout status: ${err.message}`;
    show(els.payoutSetupBtn);
    els.payoutSetupBtn.textContent = 'Retry setup';
  }
}

function renderPayoutStatus(data) {
  if (!data.connected) {
    els.payoutStatus.textContent = 'Not set up yet — readers can\'t unlock or donate to your chapters until this is done.';
    els.payoutSetupBtn.textContent = 'Set up payouts';
    show(els.payoutSetupBtn);
  } else if (!data.payouts_enabled) {
    els.payoutStatus.textContent = 'Setup started but not finished — Stripe still needs more information from you.';
    els.payoutSetupBtn.textContent = 'Continue setup';
    show(els.payoutSetupBtn);
  } else {
    els.payoutStatus.textContent = 'Payouts active. Readers can unlock and donate to your chapters.';
    hide(els.payoutSetupBtn);
  }
}

els.payoutSetupBtn.addEventListener('click', async () => {
  els.payoutSetupBtn.disabled = true;
  try {
    const response = await fetch(`${API_BASE_URL}/api/stripe/connect/onboard`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${state.session.access_token}` },
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? 'Could not start payout setup');
    window.location.href = data.url;
  } catch (err) {
    els.payoutStatus.textContent = `Couldn't start payout setup: ${err.message}`;
    els.payoutSetupBtn.disabled = false;
  }
});

// Mirrors handleBillingRedirect()'s ?billing=success/cancelled pattern --
// Stripe's account-link refresh_url/return_url both land back on index.html
// (see src/routes/stripe.ts's accountLinks.create) with ?connect=refresh/
// complete. UI feedback only; refreshPayoutStatus() (called right after)
// is what shows the real state, since "complete" here means "finished the
// Stripe form," not necessarily "payouts_enabled" yet.
function handleConnectRedirect() {
  const params = new URLSearchParams(window.location.search);
  const outcome = params.get('connect');
  if (!outcome) return;

  els.billingBanner.textContent =
    outcome === 'complete'
      ? 'Payout setup submitted — checking with Stripe for the latest status.'
      : 'Payout setup was interrupted — you can pick it up again below.';
  els.billingBanner.className = 'status-banner info';
  show(els.billingBanner);

  window.history.replaceState({}, '', window.location.pathname);
}

function renderPublishChecklist() {
  const wordCount = state.openChapter ? countWords(state.openChapter.content ?? '') : 0;
  const bibleStarted = !!(state.bible.premise && state.bible.cast && state.bible.world);
  const items = [
    { label: 'Story bible has a premise, a cast and a world', done: bibleStarted },
    { label: `Genre tags chosen for your Browse listing (${state.selectedTags.length} of ${MAX_GENRE_TAGS})`, done: state.selectedTags.length > 0 },
    { label: `Chapter fits your ${WORD_BUDGET_DEFAULT.toLocaleString()}-word plan`, done: wordCount > 0 && wordCount <= WORD_BUDGET_DEFAULT },
    { label: `Continuity flags cleared in Polish (${state.flags.length} open)`, done: state.flags.length === 0 },
    { label: 'Content rating confirmed', done: !!state.currentRating?.writer_confirmed },
  ];
  els.publishChecklist.innerHTML = '';
  for (const item of items) {
    const li = document.createElement('li');
    const mark = document.createElement('span');
    mark.className = `checklist-mark ${item.done ? 'checklist-done' : 'checklist-open'}`;
    mark.textContent = item.done ? '✓' : '○';
    const label = document.createElement('span');
    label.className = item.done ? 'checklist-done' : 'checklist-open';
    label.textContent = item.label;
    li.appendChild(mark);
    li.appendChild(label);
    els.publishChecklist.appendChild(li);
  }
}

function renderPublishPreview() {
  if (!state.currentManuscript) return;
  els.previewTitle.textContent = state.currentManuscript.title;
  els.previewAuthor.textContent = state.writer?.display_name ?? '';
  renderSelectedTagChips(els.previewTags, state.selectedTags, { removable: false });
}

// Mirrors src/lib/tools/arenaEligibility.ts's bracketForAgeDays() exactly --
// PublishChapter recomputes this itself from the manuscript's real age and
// refuses any arena_bracket that doesn't match, so this display must agree
// with the server or a writer would see a bracket promised here that then
// gets rejected there. A never-published manuscript is day 0 (Rising Stars),
// same "first publish counts as today" rule PublishChapter itself applies.
const RISING_STARS_MAX_AGE_DAYS = 90;
function arenaBracketForManuscript(manuscript) {
  if (!manuscript) return null;
  const firstPublishedAt = manuscript.first_published_at ? new Date(manuscript.first_published_at) : new Date();
  const ageDays = Math.floor((Date.now() - firstPublishedAt.getTime()) / 86_400_000);
  return ageDays < RISING_STARS_MAX_AGE_DAYS ? 'rising_stars' : 'champions';
}

function renderArenaBracketNote() {
  if (!state.openChapter) {
    els.arenaBracketNote.textContent = '';
    return;
  }
  const bracket = arenaBracketForManuscript(state.currentManuscript);
  els.arenaBracketNote.textContent = bracket === 'rising_stars' ? 'Enters the Rising Stars bracket (book is under 90 days old).' : 'Enters the Champions bracket.';
}

els.publishChapterBtn.addEventListener('click', () => {
  if (!state.openChapter) return;
  const chapterRef = String(state.openChapter.chapter_number);
  const tier = els.paywallTierSelect.value;
  let instruction = `Publish chapter ${chapterRef}, paywall tier "${tier}".`;
  if (els.arenaSubmitCheckbox.checked) {
    const bracket = arenaBracketForManuscript(state.currentManuscript);
    const bracketLabel = bracket === 'rising_stars' ? 'Rising Stars' : 'Champions';
    instruction += ` Also submit it to the Arena ${bracketLabel} bracket (arena_submit true, arena_bracket "${bracket}").`;
  }
  els.publishStatus.textContent = 'Asking your editor…';
  sendMessage(instruction, 'publish').then(() => {
    els.publishStatus.textContent = '';
    renderPublishView();
  });
});

// ---------------------------------------------------------------------------
// Manuscripts (books) — pill switcher + "+ Add book"
// ---------------------------------------------------------------------------

function renderManuscriptTabs() {
  els.manuscriptTabs.innerHTML = '';
  for (const m of state.manuscripts) {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'manuscript-pill';
    if (state.currentManuscript?.id === m.id) pill.classList.add('active');
    pill.textContent = m.title;
    pill.addEventListener('click', () => switchManuscript(m.id));
    els.manuscriptTabs.appendChild(pill);
  }
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'manuscript-pill add-book';
  addBtn.textContent = '+ Add book';
  addBtn.addEventListener('click', () => {
    state.onboardingMode = 'add';
    show(els.onboardingCancel);
    hide(els.studioScreen);
    show(els.onboardingScreen);
  });
  els.manuscriptTabs.appendChild(addBtn);
}

els.onboardingCancel.addEventListener('click', () => {
  hide(els.onboardingScreen);
  show(els.studioScreen);
});

async function switchManuscript(id) {
  await flushPendingSave();
  state.currentManuscript = state.manuscripts.find((m) => m.id === id) ?? null;
  state.messages = [];
  state.flags = [];
  state.draftChapterNumber = null;
  closeManuscriptPane();
  renderMessages();
  renderCover();
  renderSidebarMeta();
  renderManuscriptTabs();
  await Promise.all([loadChapterSidebar(), refreshGenreTags(), refreshBible()]);
  renderDraftView();
  renderPublishView();
}

els.newManuscriptForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = els.manuscriptTitleInput.value.trim();
  const genre = els.manuscriptGenreInput.value.trim();
  const premise = els.manuscriptPremiseInput.value.trim();
  if (!title) return;

  const writerId = state.session.user.id;
  const { data, error } = await supabase
    .from('manuscripts')
    .insert({ writer_id: writerId, title, genre: genre || null, premise: premise || null })
    .select('id, title, genre, premise, cover_url, first_published_at')
    .single();
  if (error) {
    alert(error.message);
    return;
  }
  state.manuscripts.push(data);
  els.manuscriptTitleInput.value = '';
  els.manuscriptGenreInput.value = '';
  els.manuscriptPremiseInput.value = '';
  hide(els.onboardingCancel);
  hide(els.onboardingScreen);
  show(els.studioScreen);
  await switchManuscript(data.id);
});

// ---------------------------------------------------------------------------
// App shell / auth entry
// ---------------------------------------------------------------------------

// Mirrors storefront.js's handleCheckoutRedirect() for the same reason:
// checkout/subscribe's success_url/cancel_url both land back here with
// ?billing=success/cancelled, and without this the writer gets no visible
// confirmation after returning from Stripe. UI feedback only -- the tier
// itself only changes once the webhook's customer.subscription.created/
// updated handler runs, independent of this redirect.
function handleBillingRedirect() {
  const params = new URLSearchParams(window.location.search);
  const outcome = params.get('billing');
  if (!outcome) return;

  els.billingBanner.textContent =
    outcome === 'success'
      ? "Subscription started. Your plan will update once Stripe confirms the payment."
      : 'Subscription checkout was cancelled — nothing was charged.';
  els.billingBanner.className = outcome === 'success' ? 'status-banner success' : 'status-banner info';
  show(els.billingBanner);

  window.history.replaceState({}, '', window.location.pathname);
}

// Picks up ?subscribe=<tier> from a storefront pricing-card link
// (web/storefront.html) and immediately starts a real Stripe Checkout
// session for it. Runs after ensureWriterRow() so there's always a writer
// row for the Worker's /checkout/subscribe route to attach a Stripe customer
// to; a signed-out visitor lands on the auth screen first (existing
// behavior) and this re-runs once enterApp() continues after sign-in, since
// the query param survives that round trip.
async function startPendingSubscribeCheckout() {
  const params = new URLSearchParams(window.location.search);
  const tier = params.get('subscribe');
  if (!tier) return;

  window.history.replaceState({}, '', window.location.pathname);

  try {
    const response = await fetch(`${API_BASE_URL}/api/stripe/checkout/subscribe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${state.session.access_token}`,
      },
      body: JSON.stringify({ tier }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? 'Could not start checkout');
    window.location.href = data.url;
  } catch (err) {
    els.billingBanner.textContent = `Couldn't start checkout: ${err.message}`;
    els.billingBanner.className = 'status-banner info';
    show(els.billingBanner);
  }
}

async function enterApp() {
  hide(els.authScreen);
  state.writer = await ensureWriterRow();
  handleBillingRedirect();
  handleConnectRedirect();
  await startPendingSubscribeCheckout();
  // Writer-level, not manuscript-level -- runs even for a writer with zero
  // manuscripts yet (the early return below), unlike renderPublishView()'s
  // other calls which all assume a current manuscript exists.
  refreshPayoutStatus();

  state.manuscripts = await loadManuscripts();
  if (state.manuscripts.length === 0) {
    state.onboardingMode = 'first';
    hide(els.onboardingCancel);
    hide(els.studioScreen);
    show(els.onboardingScreen);
    return;
  }

  state.currentManuscript = state.manuscripts[0];
  hide(els.onboardingScreen);
  show(els.studioScreen);
  applyView();
  renderManuscriptTabs();
  renderMessages();
  renderCover();
  renderSidebarMeta();
  await Promise.all([loadChapterSidebar(), refreshGenreTags(), refreshBible()]);
  renderDraftView();
  renderPublishView();
}

// Writer-Studio.dc.html lines 450-455 (tabDefs[].description): copy matches
// the mockup verbatim. Each view is still answered by a different persona
// server-side (Publish is the Publisher agent -- docs/agents/publisher.md),
// with genuinely different capabilities -- that's unchanged, just no longer
// spelled out in this line since the mockup doesn't spell it out either.
const VIEW_HINTS = {
  conceive:
    'Set the story up once. Choose the genre tags readers will find you by, then fill in the story bible — premise, cast, world and rules. Every chapter your agents write comes from what\'s here, which is how the story stays consistent.',
  draft:
    "Write the chapter, or have your agent draft it from the bible. Your plan sets how many words a chapter can hold, and the counter shows what you have left as you edit.",
  polish:
    'Three editing agents read the chapter before anyone else does — one for continuity against the bible, one for the writing itself, one for spelling and punctuation. You accept or dismiss every flag.',
  publish: 'Decide who sees the chapter and when. Your cover, title and first five tags go out to Browse with it.',
};

const VIEW_PANELS = {
  conceive: els.conceiveView,
  draft: els.draftView,
  polish: els.polishView,
  publish: els.publishView,
};

function applyView() {
  els.viewTabs.forEach((t) => t.classList.toggle('active', t.dataset.view === state.view));
  if (els.viewHint) els.viewHint.textContent = VIEW_HINTS[state.view] ?? '';
  els.composerInput.placeholder =
    state.view === 'publish' ? 'Ask your editor — e.g. "is chapter 1 ready to publish?"' : 'Write to your collaborator…';
  els.chatHelpingWith.textContent = `Helping with: ${state.view.charAt(0).toUpperCase()}${state.view.slice(1)}`;
  if (els.chatHint) els.chatHint.hidden = state.view !== 'conceive';
  for (const [view, panel] of Object.entries(VIEW_PANELS)) {
    panel.hidden = view !== state.view;
  }
  if (state.view === 'publish') renderPublishView();
}

els.viewTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    state.view = tab.dataset.view;
    applyView();
  });
});

// Writer-Studio.dc.html lines 328-357: chatOpen collapses the panel from
// 300px to a 58px rail and flips the toggle glyph between '›' and '‹'
// (chatToggleIcon). #chat-toggle existed in the markup with no listener --
// wire it up so the collapse the mockup describes actually happens.
let chatOpen = true;
els.chatToggle.addEventListener('click', () => {
  chatOpen = !chatOpen;
  els.studioMain.classList.toggle('chat-collapsed', !chatOpen);
  els.chatToggle.textContent = chatOpen ? '›' : '‹';
  els.chatToggle.setAttribute('aria-label', chatOpen ? 'Collapse AI Collaborator panel' : 'Expand AI Collaborator panel');
});

// Plain-language labels for what each tool did. The raw tool names are internal
// API surface; a writer should read "Wrote chapter", not "ManuscriptWrite".
const TOOL_LABELS = {
  ManuscriptRead: 'Read',
  ManuscriptWrite: 'Wrote',
  ManuscriptEdit: 'Edited',
  StoryBible: 'Story bible',
  ConsistencyCheck: 'Consistency check',
  VoiceMatch: 'Voice match',
  PolishPass: 'Polish pass',
  LoreIngest: 'Lore ingest',
  ConceiveAssist: 'Concept work',
  OutlineTrack: 'Outline',
  GenreCalibrate: 'Genre calibration',
  ArenaReadiness: 'Arena readiness',
  ContentRating: 'Content rating',
  PublishChapter: 'Published',
};

// Tools that change the manuscript, rather than just reading or assessing it.
// These get the stronger visual treatment because they're the ones a writer
// would be alarmed to discover happened without noticing.
const MUTATING_TOOLS = new Set(['ManuscriptWrite', 'ManuscriptEdit', 'LoreIngest', 'PublishChapter']);

function renderToolActivity(activity) {
  const strip = document.createElement('div');
  strip.className = 'tool-activity';

  const label = document.createElement('span');
  label.className = 'tool-activity-label';
  label.textContent = 'Actions taken';
  strip.appendChild(label);

  for (const entry of activity) {
    const chip = document.createElement('span');
    chip.className = 'tool-chip';
    if (entry.isError) chip.classList.add('tool-chip-error');
    else if (MUTATING_TOOLS.has(entry.name)) chip.classList.add('tool-chip-mutating');

    const name = document.createElement('span');
    name.className = 'tool-chip-name';
    name.textContent = TOOL_LABELS[entry.name] ?? entry.name;
    chip.appendChild(name);

    if (entry.detail) {
      const detail = document.createElement('span');
      detail.className = 'tool-chip-detail';
      // A bare number here is a chapter_ref; "ch. 4" reads as a chapter where a
      // lone "4" reads as nothing in particular.
      detail.textContent = /^\d+$/.test(entry.detail) ? `ch. ${entry.detail}` : entry.detail;
      chip.appendChild(detail);
    }
    if (entry.isError) {
      const failed = document.createElement('span');
      failed.className = 'tool-chip-detail';
      failed.textContent = 'failed';
      chip.appendChild(failed);
    }
    strip.appendChild(chip);
  }
  return strip;
}

function renderMessages() {
  els.chatLog.replaceChildren();
  state.messages.forEach((message, i) => {
    if (!Array.isArray(message.content)) return;

    // Tool activity first: it describes what happened before the assistant's
    // reply about it, which is the order the writer experienced it in.
    if (message.role === 'assistant' && message.toolActivity?.length) {
      els.chatLog.appendChild(renderToolActivity(message.toolActivity));
    }

    const text = message.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n');
    if (!text) return;
    const bubble = document.createElement('div');
    bubble.className = `bubble bubble-${message.role}`;
    bubble.textContent = text;
    els.chatLog.appendChild(bubble);

    // "Add to <box>" only on the most recent assistant reply, and only while
    // on Start Here — there's one shared transcript rather than a per-view
    // thread, so offering this on every historical message would misattribute
    // older replies to whichever box happens to be active now.
    const isLastMessage = i === state.messages.length - 1;
    if (message.role === 'assistant' && isLastMessage && state.view === 'conceive') {
      const activeField = BIBLE_FIELDS.find((f) => f.key === state.activeBibleField) ?? BIBLE_FIELDS[0];
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'assist-card-run';
      addBtn.style.alignSelf = 'flex-start';
      addBtn.textContent = `Add to ${activeField.label}`;
      addBtn.addEventListener('click', () => addToBible(text));
      els.chatLog.appendChild(addBtn);
    }
  });
  els.chatLog.scrollTop = els.chatLog.scrollHeight;
}

// Shared send path for the composer, per-line Rewrite, and the Draft view's
// assist cards. `viewOverride` lets a UI action in one tab call a tool that's
// only registered for another view's tool set (see rewriteLine()'s and the
// Trim assist's comments) without changing which tab is actually showing.
async function sendMessage(text, viewOverride) {
  if (!text || !state.currentManuscript) return;

  els.composerSend.disabled = true;
  state.messages.push({ role: 'user', content: [{ type: 'text', text }] });
  renderMessages();

  try {
    const response = await fetch(`${API_BASE_URL}/api/ai/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${state.session.access_token}`,
      },
      body: JSON.stringify({
        manuscriptId: state.currentManuscript.id,
        view: viewOverride ?? state.view,
        // Send only the fields the Anthropic API accepts. `toolActivity` is
        // attached locally for rendering, and the API rejects unknown keys on a
        // message object -- forwarding it verbatim would 400 the whole request.
        messages: state.messages.map(({ role, content }) => ({ role, content })),
      }),
    });

    const data = await response.json();
    if (!response.ok) {
      state.messages.push({
        role: 'assistant',
        content: [{ type: 'text', text: `⚠️ ${data.message || data.error}` }],
        // A failed request can still have committed tool work before failing.
        toolActivity: data.toolActivity ?? [],
      });
      renderMessages();
      await loadChapterSidebar();
      return;
    }

    state.messages.push({ role: 'assistant', content: data.content, toolActivity: data.toolActivity ?? [] });
    renderMessages();

    const replyText = (data.content ?? [])
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n');
    if ((viewOverride ?? state.view) === 'polish') pushFlagsFromTurn(data.toolActivity, replyText);

    await loadChapterSidebar();
    await refreshOpenChapterAfterTools(data.toolActivity);
    await syncDraftChapterAfterTools();
    renderPublishView();
  } catch (err) {
    state.messages.push({ role: 'assistant', content: [{ type: 'text', text: `⚠️ ${err.message}` }] });
    renderMessages();
  } finally {
    els.composerSend.disabled = false;
  }
}

els.composerForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = els.composerInput.value.trim();
  if (!text) return;
  els.composerInput.value = '';
  await sendMessage(text);
});

init();

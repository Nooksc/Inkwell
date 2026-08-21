// Standalone sign-in / sign-up page, wired to real Supabase Auth
// (supabase.auth.signInWithPassword / signUp / resetPasswordForEmail).
//
// This mirrors the auth logic already live in storefront.js's inline
// reader-auth-panel and app.js's Studio auth screen -- see those files for
// the ensureReaderRow/ensureWriterRow row-creation that happens once a
// signed-in session actually lands on the storefront or the Studio. This
// page's job stops at "get a real session," not at provisioning a
// readers/writers row -- both destination pages already do that themselves
// on load.
import { createSupabaseClient, renderSessionCard } from './catalog.js';

const supabase = createSupabaseClient();

let mode = 'signin'; // 'signin' | 'signup'
let role = 'reader'; // 'reader' | 'writer' -- signup only

// Cross-page handoff for the signup form's typed display name, same key
// app.js/storefront.js already read from (Account.dc.html's suName). A
// fresh signup redirects straight to the Studio or the storefront before
// that page's own ensure*Row() runs, so the name has to survive the
// navigation via localStorage rather than a query param.
const PENDING_NAME_KEY = 'inkwell_pending_display_name';
function stashPendingDisplayName(name) {
  if (name) localStorage.setItem(PENDING_NAME_KEY, name);
}

const params = new URLSearchParams(window.location.search);
const explicitNext = params.get('next');

// Reader lands on the storefront by default; a fresh "I'm a Writer" signup
// lands in the Studio instead (index.html here -- unlike the design bundle,
// where index.html is itself the storefront). An explicit ?next= always wins.
function destinationFor(forRole) {
  if (explicitNext) return `./${explicitNext}`;
  return forRole === 'writer' ? './index.html' : './storefront.html';
}

const els = {
  sessionCard: document.getElementById('account-session-card'),
  sessionName: document.getElementById('account-session-name'),
  sessionMeta: document.getElementById('account-session-meta'),
  sessionContinue: document.getElementById('account-session-continue'),
  sessionSignout: document.getElementById('account-session-signout'),
  formCard: document.getElementById('account-form-card'),
  tabSignin: document.getElementById('account-tab-signin'),
  tabSignup: document.getElementById('account-tab-signup'),
  form: document.getElementById('account-form'),
  nameField: document.getElementById('account-name-field'),
  name: document.getElementById('account-name'),
  email: document.getElementById('account-email'),
  password: document.getElementById('account-password'),
  confirmField: document.getElementById('account-confirm-field'),
  confirm: document.getElementById('account-confirm'),
  rolePicker: document.getElementById('account-role-picker'),
  roleReader: document.getElementById('account-role-reader'),
  roleWriter: document.getElementById('account-role-writer'),
  error: document.getElementById('account-error'),
  submit: document.getElementById('account-submit'),
  forgotLink: document.getElementById('account-forgot-link'),
  forgotNote: document.getElementById('account-forgot-note'),
};

function show(el) {
  el.hidden = false;
}
function hide(el) {
  el.hidden = true;
}

function setMode(next) {
  mode = next;
  const isSignup = mode === 'signup';
  els.submit.textContent = isSignup ? 'Create Account' : 'Log In';
  els.tabSignin.classList.toggle('active', !isSignup);
  els.tabSignin.setAttribute('aria-selected', String(!isSignup));
  els.tabSignup.classList.toggle('active', isSignup);
  els.tabSignup.setAttribute('aria-selected', String(isSignup));
  els.nameField.hidden = !isSignup;
  els.confirmField.hidden = !isSignup;
  els.rolePicker.hidden = !isSignup;
  els.error.textContent = '';
  hide(els.forgotNote);
}

function setRole(next) {
  role = next;
  els.roleReader.classList.toggle('active', role === 'reader');
  els.roleWriter.classList.toggle('active', role === 'writer');
}

els.tabSignin.addEventListener('click', () => setMode('signin'));
els.tabSignup.addEventListener('click', () => setMode('signup'));
els.roleReader.addEventListener('click', () => setRole('reader'));
els.roleWriter.addEventListener('click', () => setRole('writer'));

// Real resetPasswordForEmail call. Supabase always returns success here
// regardless of whether the address has an account (it doesn't leak
// account existence), so the note is worded to match that rather than
// implying a definite "email sent."
els.forgotLink.addEventListener('click', async () => {
  els.error.textContent = '';
  hide(els.forgotNote);
  const email = els.email.value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    els.error.textContent = 'Enter your email above, then click "Forgot password?" again.';
    return;
  }
  const { error } = await supabase.auth.resetPasswordForEmail(email);
  if (error) {
    els.error.textContent = error.message;
    return;
  }
  show(els.forgotNote);
});

function showSessionCard(session) {
  renderSessionCard(session, { nameEl: els.sessionName, metaEl: els.sessionMeta, fallbackName: 'Reader' });
  els.sessionContinue.href = destinationFor('reader');
  hide(els.formCard);
  show(els.sessionCard);
}

els.sessionSignout.addEventListener('click', async () => {
  await supabase.auth.signOut();
  hide(els.sessionCard);
  show(els.formCard);
  setMode('signin');
});

els.form.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.error.textContent = '';
  const email = els.email.value.trim();
  const password = els.password.value;

  if (mode === 'signup') {
    const name = els.name.value.trim();
    if (!name) {
      els.error.textContent = 'Enter a display name.';
      return;
    }
    // Supabase enforces this same 6-character minimum by default -- caught
    // here so the error reads the same way before and after the network
    // round trip, rather than only after signUp() rejects it server-side.
    if (password.length < 6) {
      els.error.textContent = 'Password must be at least 6 characters.';
      return;
    }
    if (password !== els.confirm.value) {
      els.error.textContent = "Passwords don't match.";
      return;
    }
  }

  els.submit.disabled = true;
  const { data, error } =
    mode === 'signin'
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({ email, password });
  els.submit.disabled = false;

  if (error) {
    // Supabase's real error copy -- "Invalid login credentials" on a bad
    // sign-in, "User already registered" on a duplicate signup -- passed
    // straight through rather than re-worded, matching the design bundle's
    // account.js.
    els.error.textContent = error.message;
    return;
  }
  if (!data.session) {
    els.error.textContent = 'Check your email to confirm your account, then log in.';
    return;
  }

  if (mode === 'signup') {
    stashPendingDisplayName(els.name.value.trim());
    window.location.href = destinationFor(role);
    return;
  }

  window.location.href = destinationFor('reader');
});

async function init() {
  const { data } = await supabase.auth.getSession();
  if (data.session) {
    showSessionCard(data.session);
  } else {
    show(els.formCard);
    setMode('signin');
  }
}

init();

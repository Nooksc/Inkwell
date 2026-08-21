// Client-side theme picker: background / text color / font, purely local
// preference (per design_handoff_inkwell_platform's README -- "Could
// reasonably stay a local/client preference"). Persists to localStorage
// under 'inkwell_theme' and applies by overriding the *same* CSS custom
// properties style.css already defines on :root (--midnight-ink,
// --midnight-ink-raised, --ink-border, --ink-border-strong, --ink-text,
// --ink-text-dim, --font-body) -- every page that already reads those
// variables re-skins automatically, no per-page wiring needed beyond
// importing this module and calling initThemePicker().
//
// No backend involvement by design: this is display-only, device-local,
// and never touches Supabase or any writer/reader data.

const STORAGE_KEY = 'inkwell_theme';

// Verbatim from design_handoff_inkwell_platform's "static site handoff"
// bundle (web/app.js's bgPresets/textPresets/fontPresets) -- the real
// HTML/CSS/JS replacement for the earlier .dc.html mockup, and the source
// the user chose over the brief v5-Foundation palette swap when the two
// conflicted.
const BG_PRESETS = {
  navy: { label: 'Midnight Blue', swatch: '#101a2e', bg: '#101a2e', raised: '#16223a', border: '#24314f', borderStrong: '#33436b' },
  black: { label: 'Black', swatch: '#0a0a0a', bg: '#0a0a0a', raised: '#161616', border: '#262626', borderStrong: '#3a3a3a' },
  grey: { label: 'Grey', swatch: '#1c1c1f', bg: '#1c1c1f', raised: '#26262b', border: '#34343a', borderStrong: '#46464e' },
  yellow: { label: 'Yellow', swatch: '#4a3d10', bg: '#1c1706', raised: '#26200a', border: '#3a3110', borderStrong: '#504415' },
  green: { label: 'Green', swatch: '#1f4a2c', bg: '#0d1a10', raised: '#142417', border: '#1f3624', borderStrong: '#2c4a33' },
  purple: { label: 'Purple', swatch: '#3f2c66', bg: '#17102a', raised: '#211736', border: '#322350', borderStrong: '#43306a' },
  red: { label: 'Red', swatch: '#4a2323', bg: '#1f0e0e', raised: '#2a1414', border: '#3d1c1c', borderStrong: '#522525' },
  orange: { label: 'Orange', swatch: '#4a3018', bg: '#1f1409', raised: '#2a1c0e', border: '#3d2a14', borderStrong: '#52381c' },
  pink: { label: 'Pink', swatch: '#4a1e37', bg: '#200c17', raised: '#2c1220', border: '#401a30', borderStrong: '#562340' },
};

const TEXT_PRESETS = {
  cream: { label: 'Cream', swatch: '#f4ecd8', text: '#f4ecd8', muted: '#b0a894' },
  white: { label: 'White', swatch: '#ffffff', text: '#ffffff', muted: '#a8adbd' },
  softgrey: { label: 'Soft Grey', swatch: '#dfe3ec', text: '#dfe3ec', muted: '#9aa0ad' },
  gold: { label: 'Gold', swatch: '#e9d9a0', text: '#e9d9a0', muted: '#b39b5e' },
  sand: { label: 'Sand', swatch: '#e9ddc0', text: '#e9ddc0', muted: '#b7ab8e' },
};

const FONT_PRESETS = {
  serif1: { label: 'Source Serif', value: "'Source Serif 4', serif" },
  display: { label: 'Fraunces', value: "'Fraunces', serif" },
  classic: { label: 'Merriweather', value: "'Merriweather', serif" },
  sans1: { label: 'Plex Sans', value: "'IBM Plex Sans', sans-serif" },
  sans2: { label: 'Work Sans', value: "'Work Sans', sans-serif" },
};

const DEFAULT_THEME = { bgKey: 'navy', textKey: 'cream', fontKey: 'serif1' };

function loadTheme() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return {
      bgKey: BG_PRESETS[saved.bgKey] ? saved.bgKey : DEFAULT_THEME.bgKey,
      textKey: TEXT_PRESETS[saved.textKey] ? saved.textKey : DEFAULT_THEME.textKey,
      fontKey: FONT_PRESETS[saved.fontKey] ? saved.fontKey : DEFAULT_THEME.fontKey,
    };
  } catch {
    return { ...DEFAULT_THEME };
  }
}

function saveTheme(theme) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(theme));
  } catch {
    // localStorage unavailable (private mode, quota) -- theme just won't persist.
  }
}

function applyTheme(theme) {
  const bg = BG_PRESETS[theme.bgKey] || BG_PRESETS[DEFAULT_THEME.bgKey];
  const text = TEXT_PRESETS[theme.textKey] || TEXT_PRESETS[DEFAULT_THEME.textKey];
  const font = FONT_PRESETS[theme.fontKey] || FONT_PRESETS[DEFAULT_THEME.fontKey];
  const root = document.documentElement.style;
  root.setProperty('--midnight-ink', bg.bg);
  root.setProperty('--midnight-ink-raised', bg.raised);
  root.setProperty('--ink-border', bg.border);
  root.setProperty('--ink-border-strong', bg.borderStrong);
  root.setProperty('--ink-text', text.text);
  root.setProperty('--ink-text-dim', text.muted);
  root.setProperty('--font-body', font.value);
}

function swatchButton(key, preset, selected, onSelect) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.title = preset.label;
  btn.setAttribute('aria-label', preset.label);
  btn.style.cssText =
    'cursor:pointer;width:26px;height:26px;border-radius:999px;padding:0;' +
    'background:' + preset.swatch + ';border:2px solid ' + (selected ? 'var(--gold-foil-light, #e6d38f)' : 'transparent') + ';';
  btn.addEventListener('click', () => onSelect(key));
  return btn;
}

function fontButton(key, preset, selected, onSelect) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = preset.label;
  btn.style.cssText =
    'cursor:pointer;text-align:left;border-radius:6px;padding:7px 10px;font-size:13px;color:var(--ink-text);' +
    'font-family:' + preset.value + ';' +
    'background:' + (selected ? 'rgba(230,211,143,0.15)' : 'transparent') + ';' +
    'border:1px solid ' + (selected ? 'var(--gold-foil-light, #e6d38f)' : 'var(--ink-border-strong)') + ';';
  btn.addEventListener('click', () => onSelect(key));
  return btn;
}

function sectionLabel(text) {
  const div = document.createElement('div');
  div.textContent = text;
  div.style.cssText =
    'font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:var(--ink-text-dim);margin-bottom:8px;';
  return div;
}

/**
 * Mounts a "Theme" button + popover into every element matching
 * `.header-right` (present in the studio, storefront, and arena headers).
 * Call once per page after the header markup exists in the DOM.
 */
export function initThemePicker() {
  let theme = loadTheme();
  applyTheme(theme);

  const hosts = document.querySelectorAll('.header-right');
  hosts.forEach((host) => mountPicker(host, theme, (next) => {
    theme = next;
    saveTheme(theme);
    applyTheme(theme);
    // Keep every mounted picker instance (unlikely to be more than one, but
    // future pages may have more than one .header-right) in sync.
    hosts.forEach((otherHost) => {
      if (otherHost !== host) rerender(otherHost, theme);
    });
    rerender(host, theme);
  }));
}

function mountPicker(host, initialTheme, onChange) {
  const wrap = document.createElement('div');
  wrap.style.position = 'relative';

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'link-button';
  toggleBtn.textContent = 'Theme';
  toggleBtn.style.cssText =
    'cursor:pointer;font-size:13px;font-weight:600;color:var(--ink-text);background:none;' +
    'border:1px solid var(--ink-border-strong);border-radius:999px;padding:7px 16px;margin-top:0;';

  const panel = document.createElement('div');
  panel.hidden = true;
  panel.style.cssText =
    'position:absolute;top:calc(100% + 8px);right:0;width:280px;background:var(--midnight-ink-raised);' +
    'border:1px solid var(--ink-border-strong);border-radius:8px;padding:16px;' +
    'box-shadow:0 12px 32px rgba(0,0,0,0.4);z-index:60;';

  toggleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    panel.hidden = !panel.hidden;
  });
  document.addEventListener('click', (e) => {
    if (!wrap.contains(e.target)) panel.hidden = true;
  });

  wrap.appendChild(toggleBtn);
  wrap.appendChild(panel);
  host.appendChild(wrap);

  host._themePanel = panel;
  host._themeOnChange = onChange;
  renderPanel(panel, initialTheme, onChange);
}

function rerender(host, theme) {
  if (host._themePanel) renderPanel(host._themePanel, theme, host._themeOnChange);
}

function renderPanel(panel, theme, onChange) {
  panel.innerHTML = '';

  panel.appendChild(sectionLabel('Background — just for you'));
  const bgRow = document.createElement('div');
  bgRow.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;';
  Object.keys(BG_PRESETS).forEach((key) => {
    bgRow.appendChild(swatchButton(key, BG_PRESETS[key], theme.bgKey === key, (k) => onChange({ ...theme, bgKey: k })));
  });
  panel.appendChild(bgRow);

  panel.appendChild(sectionLabel('Text color'));
  const textRow = document.createElement('div');
  textRow.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;';
  Object.keys(TEXT_PRESETS).forEach((key) => {
    textRow.appendChild(swatchButton(key, TEXT_PRESETS[key], theme.textKey === key, (k) => onChange({ ...theme, textKey: k })));
  });
  panel.appendChild(textRow);

  panel.appendChild(sectionLabel('Font'));
  const fontCol = document.createElement('div');
  fontCol.style.cssText = 'display:flex;flex-direction:column;gap:6px;margin-bottom:14px;';
  Object.keys(FONT_PRESETS).forEach((key) => {
    fontCol.appendChild(fontButton(key, FONT_PRESETS[key], theme.fontKey === key, (k) => onChange({ ...theme, fontKey: k })));
  });
  panel.appendChild(fontCol);

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.textContent = 'Reset to default';
  resetBtn.style.cssText =
    'cursor:pointer;width:100%;background:none;border:1px dashed var(--ink-border-strong);border-radius:6px;padding:7px;font-size:12px;color:var(--ink-text-dim);';
  resetBtn.addEventListener('click', () => onChange({ ...DEFAULT_THEME }));
  panel.appendChild(resetBtn);

  const note = document.createElement('div');
  note.textContent = "Only changes what you see on this browser — no one else's Inkwell changes.";
  note.style.cssText = 'font-size:11px;color:var(--ink-text-dim);line-height:1.5;margin-top:10px;';
  panel.appendChild(note);
}

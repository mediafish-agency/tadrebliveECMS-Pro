// ECMS Pro desktop — center picker. Runs only from the bundled files (tauri://localhost); it is the one page
// allowed to call the shell's commands: startup, check_center, open_center, forget_center.
// No framework, no build step: plain ES module.

const STRINGS = {
  ar: {
    brandKicker: 'ECMS Pro للسناتر التعليمية',
    brandLine: 'الطلاب والمجموعات والغياب والمدفوعات، كله في مكان واحد.',
    langSwitch: 'English',
    langSwitchLabel: 'Switch to English',
    title: 'افتح سنترك',
    lead: 'اكتب اسم السنتر (زي demo) أو عنوانه الكامل.',
    addressLabel: 'اسم السنتر أو عنوانه',
    placeholder: 'demo أو center.com',
    open: 'دخول',
    checking: 'بنتأكد من السنتر…',
    opening: 'بنفتح السنتر…',
    previewPrefix: 'هيفتح',
    recentTitle: 'سناتر فتحتها قبل كده',
    remove: 'شيل {name} من القائمة',
    platform: 'لوحة تحكم المنصة',
    connecting: 'جاري فتح {name}…',
    chooseAnother: 'اختار سنتر تاني',
    tip: 'عشان تختار سنتر تاني بعد كده: من قائمة «الملف» اختار «تغيير السنتر»، أو دوس Shift وانت بتفتح البرنامج.',
    poweredBy: 'Powered by',
    errors: {
      invalid: 'العنوان ده مش مظبوط. اكتب اسم السنتر زي demo أو عنوان زي center.com.',
      not_found: 'مفيش سنتر على العنوان ده. اتأكد من الاسم وجرّب تاني.',
      suspended: 'حساب السنتر ده متوقف مؤقتًا. كلّم إدارة السنتر أو الدعم.',
      unavailable: 'السنتر بيتجهز أو بيتحدّث دلوقتي. جرّب كمان دقيقة.',
      not_ecms: 'العنوان ده شغال، بس مش سنتر على ECMS Pro.',
      offline: 'مفيش اتصال بالإنترنت. اتأكد من الشبكة وجرّب تاني.',
      unreachable: 'السنتر مش بيرد دلوقتي. جرّب كمان شوية.',
      server: 'حصلت مشكلة في السيرفر. جرّب كمان شوية.',
      generic: 'حصلت مشكلة. جرّب تاني.',
    },
  },
  en: {
    brandKicker: 'ECMS Pro for tutoring centers',
    brandLine: 'Students, groups, attendance and payments, all in one place.',
    langSwitch: 'العربية',
    langSwitchLabel: 'التحويل للعربية',
    title: 'Open your center',
    lead: "Type your center's name (like demo) or its full address.",
    addressLabel: 'Center name or address',
    placeholder: 'demo or center.com',
    open: 'Open',
    checking: 'Checking the center…',
    opening: 'Opening the center…',
    previewPrefix: 'Opens',
    recentTitle: 'Recent centers',
    remove: 'Remove {name} from the list',
    platform: 'Platform console',
    connecting: 'Opening {name}…',
    chooseAnother: 'Choose another center',
    tip: 'To pick another center later, use File › Switch center, or hold Shift while starting the app.',
    poweredBy: 'Powered by',
    errors: {
      invalid: "That doesn't look like a center address. Type a name like demo or a domain like center.com.",
      not_found: 'No center was found at this address. Check the name and try again.',
      suspended: 'This center is suspended. Contact the center admin or support.',
      unavailable: 'This center is being set up or upgraded. Try again in a minute.',
      not_ecms: "This address works, but it isn't an ECMS Pro center.",
      offline: "You're offline. Check your connection and try again.",
      unreachable: "The center isn't responding right now. Try again shortly.",
      server: 'The server had a problem. Try again shortly.',
      generic: 'Something went wrong. Please try again.',
    },
  },
};

const LANG_KEY = 'ecms.desktop.lang';
const BASE_DOMAIN_FALLBACK = 'ecms.tadreb.live';

const $ = (id) => document.getElementById(id);
const els = {
  shell: $('shell'),
  lang: $('lang'),
  form: $('form'),
  address: $('address'),
  preview: $('preview'),
  error: $('error'),
  errorText: $('error-text'),
  errorHost: $('error-host'),
  submit: $('submit'),
  submitLabel: $('submit-label'),
  recent: $('recent'),
  recentList: $('recent-list'),
  connectingTitle: $('connecting-title'),
  connectingHost: $('connecting-host'),
  cancel: $('cancel'),
  version: $('version'),
  template: $('recent-item'),
};

const state = {
  lang: readLang(),
  baseDomain: BASE_DOMAIN_FALLBACK,
  recent: [],
  busy: false,
  /** bumps whenever the user cancels or starts something new; stale async results are ignored */
  ticket: 0,
  lastError: null,
  connectingTo: null,
};

/* ------------------------------------------------------------------ IPC */

function invoke(cmd, args) {
  const ipc = window.__TAURI_INTERNALS__;
  if (!ipc || typeof ipc.invoke !== 'function') {
    return Promise.reject({ code: 'generic', detail: 'not running inside ECMS Pro' });
  }
  return ipc.invoke(cmd, args);
}

/* ------------------------------------------------------------------ i18n */

function readLang() {
  try {
    const v = localStorage.getItem(LANG_KEY);
    if (v === 'ar' || v === 'en') return v;
  } catch { /* storage unavailable */ }
  return 'ar';
}

function t(key, vars) {
  const dict = STRINGS[state.lang];
  let s = key.split('.').reduce((o, k) => (o == null ? o : o[k]), dict) ?? key;
  for (const [k, v] of Object.entries(vars ?? {})) s = s.replace(`{${k}}`, v);
  return s;
}

function applyLang() {
  const html = document.documentElement;
  html.lang = state.lang;
  html.dir = state.lang === 'ar' ? 'rtl' : 'ltr';
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-attr]')) {
    const [attr, key] = el.dataset.i18nAttr.split(':');
    el.setAttribute(attr, t(key));
  }
  els.address.placeholder = t('placeholder');
  if (!state.busy) els.submitLabel.textContent = t('open');
  if (state.lastError) showError(state.lastError);
  if (state.connectingTo) els.connectingTitle.textContent = t('connecting', { name: displayName(state.connectingTo) });
  updatePreview();
  renderRecent();
}

function displayName(c) {
  if (c.kind === 'platform') return t('platform');
  const ar = c.nameAr?.trim();
  const en = c.nameEn?.trim();
  return (state.lang === 'en' ? en || ar : ar || en) || c.host;
}

/* ------------------------------------------------------------------ address preview */

/** Mirrors the shell's normalization closely enough for a hint; the shell's answer is what counts. */
function previewHost(raw) {
  let s = raw.replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').trim().toLowerCase();
  if (!s || /\s/.test(s)) return null;
  s = s.replace(/^https?:\/\//, '');
  s = s.split(/[/?#]/)[0].replace(/:443$/, '').replace(/\.$/, '');
  if (!s || s.includes('@') || s.includes(':')) return null;
  if (!s.includes('.')) return /^[a-z][a-z0-9-]{2,30}$/.test(s) ? `${s}.${state.baseDomain}` : null;
  return /^[a-z0-9.-]+$/.test(s) || /[^\x00-\x7f]/.test(s) ? s : null;
}

function updatePreview() {
  const host = previewHost(els.address.value);
  els.preview.replaceChildren();
  if (!host) return;
  const label = document.createElement('span');
  label.textContent = `${t('previewPrefix')}: `;
  const bdi = document.createElement('bdi');
  bdi.dir = 'ltr';
  bdi.textContent = `https://${host}`;
  els.preview.append(label, bdi);
}

/* ------------------------------------------------------------------ views */

function setView(view) {
  els.shell.dataset.view = view;
  if (view === 'picker') queueMicrotask(() => els.address.focus());
  if (view !== 'connecting') state.connectingTo = null;
}

function setBusy(busy, labelKey) {
  state.busy = busy;
  els.submit.disabled = busy;
  els.submit.setAttribute('aria-busy', String(busy));
  els.address.readOnly = busy;
  els.submitLabel.textContent = t(busy ? labelKey : 'open');
  for (const b of els.recentList.querySelectorAll('button')) b.disabled = busy;
}

function showError(err) {
  state.lastError = err;
  const code = err && STRINGS.ar.errors[err.code] ? err.code : 'generic';
  els.errorText.textContent = t(`errors.${code}`);
  els.errorHost.textContent = err?.host ? `https://${err.host}` : '';
  els.errorHost.hidden = !err?.host;
  els.error.hidden = false;
  els.address.setAttribute('aria-invalid', 'true');
  if (err?.detail) console.warn('[ecms] check failed:', err.code, err.detail);
}

function clearError() {
  state.lastError = null;
  els.error.hidden = true;
  els.address.removeAttribute('aria-invalid');
}

/* ------------------------------------------------------------------ recent list */

function initials(c) {
  if (c.kind === 'platform') return '›';
  // "سنتر النور" → "ن": skip the generic first word and the Arabic article so centers do not all read "ا".
  const name = displayName(c).trim().replace(/^(سنتر|مركز|أكاديمية|اكاديمية|مدرسة)\s+/u, '').replace(/^ال(?=\S)/u, '');
  return [...name][0]?.toUpperCase() ?? '?';
}

function renderRecent() {
  els.recentList.replaceChildren();
  els.recent.hidden = state.recent.length === 0;
  for (const c of state.recent) {
    const node = els.template.content.firstElementChild.cloneNode(true);
    const open = node.querySelector('.recent-open');
    const avatar = node.querySelector('.avatar');
    avatar.textContent = initials(c);
    avatar.classList.toggle('avatar-platform', c.kind === 'platform');
    node.querySelector('.recent-name').textContent = displayName(c);
    node.querySelector('.recent-host').textContent = c.host;
    open.disabled = state.busy;
    open.addEventListener('click', () => {
      els.address.value = c.host;
      updatePreview();
      connect(c.host);
    });
    const remove = node.querySelector('.recent-remove');
    remove.setAttribute('aria-label', t('remove', { name: displayName(c) }));
    remove.title = t('remove', { name: displayName(c) });
    remove.disabled = state.busy;
    remove.addEventListener('click', async () => {
      try {
        state.recent = await invoke('forget_center', { host: c.host });
      } catch {
        state.recent = state.recent.filter((r) => r.host !== c.host);
      }
      renderRecent();
      els.address.focus();
    });
    els.recentList.append(node);
  }
}

/* ------------------------------------------------------------------ flows */

/** Validate `input` through the shell, then open it. Errors land on the picker. */
async function connect(input) {
  const ticket = ++state.ticket;
  clearError();
  setBusy(true, 'checking');
  try {
    const info = await invoke('check_center', { host: input });
    if (ticket !== state.ticket) return;
    setBusy(true, 'opening');
    await invoke('open_center', { host: info.host });
    // The window is navigating to the center and this page is about to go away. If it is somehow still
    // here after a while (navigation refused by the OS webview), give the controls back.
    setTimeout(() => {
      if (ticket === state.ticket) setBusy(false);
    }, 20000);
  } catch (err) {
    if (ticket !== state.ticket) return;
    setBusy(false);
    setView('picker');
    showError(err);
    els.address.select();
  }
}

async function autoOpen(c) {
  const ticket = ++state.ticket;
  state.connectingTo = c;
  els.connectingTitle.textContent = t('connecting', { name: displayName(c) });
  els.connectingHost.textContent = c.host;
  setView('connecting');
  try {
    const info = await invoke('check_center', { host: c.host });
    if (ticket !== state.ticket) return;
    await invoke('open_center', { host: info.host });
  } catch (err) {
    if (ticket !== state.ticket) return;
    els.address.value = c.host;
    updatePreview();
    setView('picker');
    showError(err);
  }
}

/* ------------------------------------------------------------------ wiring */

els.lang.addEventListener('click', () => {
  state.lang = state.lang === 'ar' ? 'en' : 'ar';
  try { localStorage.setItem(LANG_KEY, state.lang); } catch { /* storage unavailable */ }
  applyLang();
});

els.address.addEventListener('input', () => {
  updatePreview();
  if (state.lastError) clearError();
});

els.form.addEventListener('submit', (e) => {
  e.preventDefault();
  if (state.busy) return;
  const value = els.address.value.trim();
  if (!value) {
    showError({ code: 'invalid' });
    els.address.focus();
    return;
  }
  connect(value);
});

els.cancel.addEventListener('click', () => {
  state.ticket++;
  setBusy(false);
  setView('picker');
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && els.shell.dataset.view === 'connecting') els.cancel.click();
});

async function boot() {
  applyLang();
  let start = null;
  try {
    start = await invoke('startup');
  } catch (err) {
    console.warn('[ecms] startup failed', err);
  }
  if (start) {
    state.baseDomain = start.baseDomain || BASE_DOMAIN_FALLBACK;
    state.recent = Array.isArray(start.recent) ? start.recent : [];
    els.version.textContent = start.version ? `v${start.version}` : '';
  }
  renderRecent();
  if (start?.autoOpen) autoOpen(start.autoOpen);
  else setView('picker');
}

boot();

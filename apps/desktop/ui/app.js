// ECMS Pro desktop — the app's own pages: the center picker, the first-run approval, the load-failure screen, «يجب تحديث
// البرنامج» and this PC's settings. Runs only from the bundled files (tauri://localhost); these pages, in the windows `main` and
// `station`, are the only ones allowed to call the shell's commands (capabilities/picker.json). The failure screen also shows
// in a pop-up, which has no IPC: it works without it. No framework, no build step: plain ES modules (texts: strings.js).
import { STRINGS } from './strings.js';

const LANG_KEY = 'ecms.desktop.lang';
const BASE_DOMAIN_FALLBACK = 'ecms.tadreb.live';
const CONSOLE_HOST_FALLBACK = 'admin.ecms.tadreb.live';
/** Which page of a center opens: the staff app (the console for the platform) or «دخول الطلاب» (/portal/login). */
const STAFF = 'staff';
const STUDENTS = 'students';
const RECEPTION = 'reception';
const PARAMS = new URLSearchParams(location.search);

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
  students: $('students'),
  recent: $('recent'),
  recentList: $('recent-list'),
  connectingTitle: $('connecting-title'),
  connectingHost: $('connecting-host'),
  cancel: $('cancel'),
  version: $('version'),
  template: $('recent-item'),
  approveForm: $('approve-form'),
  approveAvatar: $('approve-avatar'),
  approveName: $('approve-name'),
  approveHost: $('approve-host'),
  approveCode: $('approve-code'),
  approveError: $('approve-error'),
  approveErrorText: $('approve-error-text'),
  approveSubmit: $('approve-submit'),
  approveSkip: $('approve-skip'),
  failedCenter: $('failed-center'),
  failedAvatar: $('failed-avatar'),
  failedName: $('failed-name'),
  failedHost: $('failed-host'),
  failedRetry: $('failed-retry'),
  failedPicker: $('failed-picker'),
  mustUpdateNow: $('must-update-now'),
};

const state = {
  lang: readLang(),
  baseDomain: BASE_DOMAIN_FALLBACK,
  consoleHost: CONSOLE_HOST_FALLBACK,
  recent: [],
  busy: false,
  /** bumps whenever the user cancels or starts something new; stale async results are ignored */
  ticket: 0,
  lastError: null,
  connectingTo: null,
  /** the center the first-run page is about */
  approving: null,
  /** a center's slug from the installer's name, while the page is dealing with it */
  tag: null,
  pcs: [],
  skipped: [],
  station: null,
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
  if (state.approving) renderApproving();
  if (state.station) renderStation();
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

/**
 * Mirrors the shell's normalization closely enough for a hint; the shell's answer is what counts. The marketing site's
 * address means the console, on its own host (Phase 7), as in center.rs.
 */
function previewHost(raw) {
  let s = raw.replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').trim().toLowerCase();
  if (!s || /\s/.test(s)) return null;
  s = s.replace(/^https?:\/\//, '');
  s = s.split(/[/?#]/)[0].replace(/:443$/, '').replace(/\.$/, '');
  if (!s || s.includes('@') || s.includes(':')) return null;
  if (!s.includes('.')) return /^[a-z][a-z0-9-]{2,30}$/.test(s) ? `${s}.${state.baseDomain}` : null;
  if (s === state.baseDomain) return state.consoleHost;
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
  els.students.disabled = busy;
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

/* ------------------------------------------------------------------ the center's face */

/** The center's logo, else its initial, in an avatar. The logo is a data: URL from the shell (the CSP takes nothing else). */
function fillAvatar(el, c) {
  el.replaceChildren();
  if (typeof c.logo === 'string' && c.logo.startsWith('data:image/')) {
    const img = document.createElement('img');
    img.className = 'avatar-logo';
    img.alt = '';
    img.src = c.logo;
    el.append(img);
  } else {
    el.textContent = initials(c);
  }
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
    fillAvatar(avatar, c);
    avatar.classList.toggle('avatar-platform', c.kind === 'platform');
    node.querySelector('.recent-name').textContent = displayName(c);
    node.querySelector('.recent-host').textContent = c.host;
    const tag = node.querySelector('.recent-tag');
    tag.textContent = t('studentsTag');
    tag.hidden = c.entry !== STUDENTS;
    open.disabled = state.busy;
    open.addEventListener('click', () => {
      els.address.value = c.host;
      updatePreview();
      connect(c.host, c.entry === STUDENTS || c.entry === RECEPTION ? c.entry : STAFF);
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

/** Validate `input` through the shell, then open it (`entry`: STAFF or STUDENTS). Errors land on the picker. */
async function connect(input, entry = STAFF) {
  const ticket = ++state.ticket;
  clearError();
  setBusy(true, 'checking');
  try {
    const info = await invoke('check_center', { host: input });
    if (ticket !== state.ticket) return;
    // a center this PC has not met: offer the approval first (never for students, never for the console)
    if (entry === STAFF && shouldOfferApproval(info)) {
      setBusy(false);
      showApproval(info);
      return;
    }
    setBusy(true, 'opening');
    await invoke('open_center', { host: info.host, entry: entryFor(info, entry) });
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

function shouldOfferApproval(info) {
  return info.kind === 'tenant' && !state.pcs.some((p) => p.host === info.host) && !state.skipped.includes(info.host);
}

/** An approved reception PC opens on the reception screen; everything else keeps what was asked. */
function entryFor(info, entry) {
  const pc = state.pcs.find((p) => p.host === info.host);
  return entry === STAFF && pc?.profile === RECEPTION ? RECEPTION : entry;
}

/* ------------------------------------------------------------------ first run: approve this PC */

function renderApproving() {
  const c = state.approving;
  fillAvatar(els.approveAvatar, c);
  els.approveName.textContent = displayName(c);
  els.approveHost.textContent = c.host;
}

function showApproval(info) {
  state.approving = info;
  renderApproving();
  els.approveError.hidden = true;
  els.approveCode.value = '';
  setView('approve');
  queueMicrotask(() => els.approveCode.focus());
}

function setApproveError(err) {
  const code = err && STRINGS.ar.errors[err.code] ? err.code : 'generic';
  els.approveErrorText.textContent = t(`errors.${code}`);
  els.approveError.hidden = false;
}

async function leaveApproval(entry) {
  const info = state.approving;
  if (state.tag) await invoke('tag_done', { slug: state.tag }).catch(() => undefined);
  await invoke('open_center', { host: info.host, entry }).catch((err) => {
    setView('picker');
    showError(err);
  });
}

els.approveForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = els.approveCode.value.trim();
  if (!code) {
    setApproveError({ code: 'code_invalid' });
    return;
  }
  els.approveSubmit.disabled = true;
  els.approveSkip.disabled = true;
  els.approveSubmit.setAttribute('aria-busy', 'true');
  els.approveError.hidden = true;
  try {
    const pc = await invoke('approve_pc', { host: state.approving.host, code });
    state.pcs = [...state.pcs.filter((p) => p.host !== pc.host), pc];
    await leaveApproval(pc.profile === RECEPTION ? RECEPTION : STAFF);
  } catch (err) {
    setApproveError(err);
  } finally {
    els.approveSubmit.disabled = false;
    els.approveSkip.disabled = false;
    els.approveSubmit.removeAttribute('aria-busy');
  }
});

els.approveSkip.addEventListener('click', async () => {
  await invoke('skip_approval', { host: state.approving.host }).catch(() => undefined);
  await leaveApproval(STAFF);
});

/* ------------------------------------------------------------------ the installer's name: a center, once verified */

async function openTag(slug) {
  const ticket = ++state.ticket;
  state.tag = slug;
  state.connectingTo = { kind: 'tenant', host: `${slug}.${state.baseDomain}`, nameAr: null, nameEn: null };
  els.connectingTitle.textContent = t('connecting', { name: state.connectingTo.host });
  els.connectingHost.textContent = state.connectingTo.host;
  setView('connecting');
  try {
    const info = await invoke('check_tag', { slug });
    if (ticket !== state.ticket) return;
    if (shouldOfferApproval(info)) {
      showApproval(info);
      return;
    }
    await invoke('tag_done', { slug });
    await invoke('open_center', { host: info.host, entry: entryFor(info, STAFF) });
  } catch (err) {
    if (ticket !== state.ticket) return;
    // the name is only a hint: anything wrong with it falls back to typing the address. No internet is no verdict, and a suspended center can come back: ask again next time.
    if (err?.code !== 'offline' && err?.code !== 'unreachable' && err?.code !== 'server' && err?.code !== 'unavailable' && err?.code !== 'suspended') {
      await invoke('tag_done', { slug }).catch(() => undefined);
    }
    els.address.value = err?.code === 'offline' || err?.code === 'unreachable' ? `${slug}.${state.baseDomain}` : '';
    updatePreview();
    setView('picker');
    showError(err);
  }
}

/* ------------------------------------------------------------------ a center page failed to load */

async function showFailed() {
  const url = PARAMS.get('u') ?? '';
  let host = '';
  try {
    host = new URL(url).host;
  } catch { /* a crash with no address */ }
  els.failedHost.textContent = host;
  setView('failed');
  els.failedRetry.addEventListener('click', () => {
    // the navigation guard still decides; a page that is not the center cannot be reached from here
    if (/^https:\/\//.test(url)) location.replace(url);
    else location.replace('index.html');
  });
  els.failedPicker.addEventListener('click', () => location.replace('index.html'));
  try {
    const start = await invoke('startup');
    const c = (start.recent ?? []).find((r) => r.host === host);
    if (c) {
      els.failedCenter.hidden = false;
      fillAvatar(els.failedAvatar, c);
      els.failedName.textContent = displayName(c);
    }
    els.version.textContent = start.version ? `v${start.version}` : '';
  } catch {
    // a pop-up: no IPC, and none needed. It can only try again; it has no picker to go to.
    els.failedPicker.hidden = true;
  }
}

/* ------------------------------------------------------------------ the server's minimum version */

async function showMustUpdate() {
  setView('must-update');
  els.mustUpdateNow.addEventListener('click', () => invoke('update_now').catch(() => undefined));
  try {
    const start = await invoke('startup');
    els.version.textContent = start.version ? `v${start.version}` : '';
  } catch { /* nothing else on this page needs it */ }
}

/* ------------------------------------------------------------------ this PC's settings */

const stationEls = () => ({
  printOff: $('station-print-off'),
  print: $('station-print'),
  printer: $('station-printer'),
  silent: $('station-silent'),
  test: $('station-test'),
  autoBlock: $('station-autostart-block'),
  auto: $('station-autostart'),
  none: $('station-pc-none'),
  yes: $('station-pc-yes'),
  name: $('station-pc-name'),
  contact: $('station-pc-contact'),
  form: $('station-pc-form'),
  code: $('station-code'),
  error: $('station-error'),
  errorText: $('station-error-text'),
  approve: $('station-approve'),
});

function renderStation() {
  const s = state.station;
  const e = stationEls();
  e.printOff.hidden = s.canPrint;
  e.print.hidden = !s.canPrint;
  e.autoBlock.hidden = !s.canAutostart;
  e.auto.checked = s.autostart;
  e.silent.checked = s.silentPrint;
  e.silent.disabled = !s.printer;
  e.test.disabled = !(s.silentPrint && s.printer);
  e.printer.replaceChildren();
  const options = [{ value: '', label: t('stationNoPrinter') }, ...s.printers.map((p) => ({ value: p, label: p === s.defaultPrinter ? `${p} ${t('stationDefault')}` : p }))];
  // a chosen printer that is gone stays visible, so nobody thinks it is still there unchanged
  if (s.printer && !s.printers.includes(s.printer)) options.push({ value: s.printer, label: s.printer });
  for (const o of options) {
    const el = document.createElement('option');
    el.value = o.value;
    el.textContent = o.label;
    e.printer.append(el);
  }
  e.printer.value = s.printer ?? '';
  const c = s.center;
  e.none.hidden = !!c && c.kind === 'tenant';
  e.yes.hidden = !s.pc;
  e.form.hidden = !c || c.kind !== 'tenant' || !!s.pc;
  if (s.pc) {
    const profile = t(s.pc.profile === RECEPTION ? 'stationPcReception' : 'stationPcAttendance');
    e.name.textContent = `${t('approved', { no: s.pc.deviceNo, name: s.pc.name })} (${profile})`;
    e.contact.textContent = s.pc.lastContact
      ? t('stationPcContact', { time: new Date(s.pc.lastContact * 1000).toLocaleString(state.lang === 'ar' ? 'ar-EG' : 'en-GB') })
      : '';
  }
}

async function loadStation() {
  state.station = await invoke('station_info');
  renderStation();
}

async function showStation() {
  setView('station');
  const e = stationEls();
  const save = async () => {
    await invoke('set_printer', { printer: e.printer.value || null, silent: e.silent.checked && !!e.printer.value }).catch(() => undefined);
    await loadStation();
  };
  e.printer.addEventListener('change', save);
  e.silent.addEventListener('change', save);
  e.test.addEventListener('click', () => invoke('test_print').catch(() => undefined));
  e.auto.addEventListener('change', async () => {
    await invoke('set_autostart', { on: e.auto.checked }).catch(() => undefined);
    await loadStation();
  });
  e.form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const code = e.code.value.trim();
    e.error.hidden = true;
    e.approve.disabled = true;
    try {
      await invoke('approve_pc', { host: state.station.center.host, code });
      e.code.value = '';
      await loadStation();
    } catch (err) {
      const key = err && STRINGS.ar.errors[err.code] ? err.code : 'generic';
      e.errorText.textContent = t(`errors.${key}`);
      e.error.hidden = false;
    } finally {
      e.approve.disabled = false;
    }
  });
  try {
    await loadStation();
    els.version.textContent = state.station.version ? `v${state.station.version}` : '';
  } catch (err) {
    console.warn('[ecms] station failed', err);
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
    await invoke('open_center', { host: info.host, entry: c.entry === STUDENTS || c.entry === RECEPTION ? c.entry : STAFF });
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

function submit(entry) {
  if (state.busy) return;
  const value = els.address.value.trim();
  if (!value) {
    showError({ code: 'invalid' });
    els.address.focus();
    return;
  }
  connect(value, entry);
}

els.form.addEventListener('submit', (e) => {
  e.preventDefault();
  submit(STAFF);
});

els.students.addEventListener('click', () => submit(STUDENTS));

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
  const view = PARAMS.get('view');
  if (view === 'failed') return showFailed();
  if (view === 'must-update') return showMustUpdate();
  if (view === 'station') return showStation();
  let start = null;
  try {
    start = await invoke('startup');
  } catch (err) {
    console.warn('[ecms] startup failed', err);
  }
  if (start) {
    state.baseDomain = start.baseDomain || BASE_DOMAIN_FALLBACK;
    state.consoleHost = start.consoleHost || CONSOLE_HOST_FALLBACK;
    state.recent = Array.isArray(start.recent) ? start.recent : [];
    state.pcs = Array.isArray(start.pcs) ? start.pcs : [];
    state.skipped = Array.isArray(start.skipped) ? start.skipped : [];
    els.version.textContent = start.version ? `v${start.version}` : '';
  }
  renderRecent();
  if (start?.tag) openTag(start.tag);
  else if (start?.autoOpen) autoOpen(start.autoOpen);
  else setView('picker');
}

boot();

import { TID } from '@ecms/shared';

/**
 * CI only (`ng build --configuration offline,offline-selftest`, docs/DESKTOP-OFFLINE-PLAN.md §8): walks the real reception screen inside
 * the real shell and says what happened, with no injected script and no IPC. It reports the only way a page with no IPC can: a
 * `window.open` of REPORT, which `ci_selftest.rs` records and denies. It is never in a build a person gets.
 */
const REPORT = 'http://selftest.invalid/report';
const WAIT_MS = 20_000;

interface Violation {
  directive: string;
  blocked: string;
  policy: string;
}

interface Step {
  name: string;
  ok: boolean;
  error?: string;
}

export interface PageWatch {
  violations: Violation[];
  errors: string[];
}

/** Before the app boots, so nothing it does goes unseen. */
export function watchPage(): PageWatch {
  const watch: PageWatch = { violations: [], errors: [] };
  document.addEventListener('securitypolicyviolation', (e) => {
    watch.violations.push({ directive: e.effectiveDirective, blocked: e.blockedURI, policy: e.originalPolicy });
  });
  window.addEventListener('error', (e) => watch.errors.push(`error: ${e.message}`));
  window.addEventListener('unhandledrejection', (e) => watch.errors.push(`rejection: ${String(e.reason)}`));
  const logged = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    watch.errors.push(`console: ${args.map(String).join(' ')}`);
    logged(...args);
  };
  return watch;
}

function send(kind: string, data: unknown): void {
  window.open(`${REPORT}?k=${kind}&d=${encodeURIComponent(JSON.stringify(data))}`, '_blank', 'noopener');
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const shows = (el: Element | null) => !!el && el.getClientRects().length > 0;

async function until<T>(what: string, read: () => T | null | undefined | false): Promise<T> {
  const start = performance.now();
  while (performance.now() - start < WAIT_MS) {
    const got = read();
    if (got) return got;
    await sleep(100);
  }
  throw new Error(`timed out: ${what}`);
}

const shown = (id: string) => until(`${id} shown`, () => {
  const el = byId(id);
  return shows(el) ? el : null;
});
const hasText = (id: string, text: string) => until(`${id} says ${text}`, () => byId(id)?.textContent?.includes(text));

/** A scanner: a burst of keys and Enter, with nothing focused. Synthetic keys, so this does not prove a real scanner. */
function scan(code: string): void {
  (document.activeElement as HTMLElement | null)?.blur?.();
  for (const key of code) document.dispatchEvent(new KeyboardEvent('keydown', { key, code: /\d/.test(key) ? `Digit${key}` : `Key${key}`, bubbles: true }));
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
}

/** The receipt's images as the print slot holds them. */
function slotImages(): unknown[] {
  return Array.from(byId(TID.pos.printSlot)?.querySelectorAll('img') ?? []).map((img) => ({
    src: img.src.startsWith('data:') ? 'data:' : img.src,
    complete: img.complete,
    naturalWidth: img.naturalWidth,
  }));
}

/** Does this bundled file load as an <img>, away from any print? */
function loadsAsImage(src: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(`timed out: ${img.src}`), 5000);
    img.onload = () => { clearTimeout(timer); resolve(`loaded ${img.naturalWidth}x${img.naturalHeight}: ${img.src}`); };
    img.onerror = () => { clearTimeout(timer); resolve(`error: ${img.src}`); };
    img.src = src;
  });
}

/** What the CSP as served really refuses and allows. Each probe runs once the flow's own violations are counted. */
async function probes(watch: PageWatch): Promise<Record<string, unknown>> {
  const scripted = document.createElement('script');
  scripted.textContent = 'window.__cspProbe = 1';
  document.head.append(scripted);
  scripted.remove();
  await sleep(300);
  const inlineScriptRefused = !('__cspProbe' in window);

  const style = document.createElement('style');
  style.textContent = '#selftest-probe { display: grid; }';
  document.head.append(style);
  const box = document.createElement('div');
  box.id = 'selftest-probe';
  document.body.append(box);
  const inlineStyleApplied = getComputedStyle(box).display === 'grid';
  box.remove();
  style.remove();

  const external = await fetch('https://example.com/', { mode: 'no-cors' }).then(() => 'reached', () => 'refused');
  await sleep(300);
  return {
    inlineScriptRefused,
    inlineStyleApplied,
    externalFetch: external,
    policyAsEnforced: watch.violations.at(-1)?.policy ?? null,
    refusedByProbes: watch.violations.map((v) => v.directive),
  };
}

export async function runSelftest(watch: PageWatch): Promise<void> {
  const steps: Step[] = [];
  const facts: Record<string, unknown> = {};
  const step = async (name: string, body: () => Promise<void>) => {
    let done: Step = { name, ok: true };
    try {
      await body();
    } catch (err) {
      done = { name, ok: false, error: String(err) };
    }
    steps.push(done);
    send('step', done);
  };

  await step('opens', async () => {
    const page = await shown(TID.pos.page);
    facts['href'] = location.href;
    facts['origin'] = location.origin;
    facts['userAgent'] = navigator.userAgent;
    facts['prototypeFrozen'] = Object.isFrozen(Object.prototype);
    facts['ipcObjectPresent'] = '__TAURI_INTERNALS__' in window;
    facts['dir'] = document.documentElement.dir;
    facts['lang'] = document.documentElement.lang;
    facts['realTexts'] = page.textContent?.includes('امسح') ?? false;
    facts['font'] = await until('the font', () => document.fonts.check('16px "Rubik Variable"'));
    const button = await shown(TID.pos.scanSubmit);
    facts['stylesApplied'] = getComputedStyle(button).display !== 'inline';
  });
  await step('shift', async () => {
    (await shown(TID.pos.shift.bannerOpen)).click();
    (await shown(TID.pos.shift.openConfirm)).click();
    await until('the banner gone', () => !shows(byId(TID.pos.shift.banner)));
    await until('the shift open', () => byId(TID.pos.shift.chip)?.getAttribute('data-shift') === 'open');
  });
  await step('scan', async () => {
    scan('N00016');
    await shown(TID.pos.card);
    await hasText(TID.pos.cardName, 'رنا أيمن المصري');
    await hasText(TID.pos.amount, '1800');
  });
  await step('collectAndPrint', async () => {
    (await shown(TID.pos.collect)).click();
    await hasText(TID.pos.collected, 'OFF-3-000045');
    await hasText(TID.pos.printSlot, 'OFF-3-000045');
    facts['receiptInSlot'] = true;
    facts['slotImagesAtPrint'] = slotImages();
    await sleep(700);
    facts['slotImagesLater'] = slotImages();
    // the page empties its slot at afterprint, or 10 s later: this says nothing about the paper, which ci_selftest.rs reports
    await until('the print slot empty', () => !byId(TID.pos.printSlot)?.textContent?.trim());
  });
  await step('checkIn', async () => {
    if (!shows(byId(TID.pos.card))) scan('N00016');
    (await shown(TID.pos.tab('attendance'))).click();
    (await shown(TID.pos.checkIn(501))).click();
    await shown(TID.pos.status(501));
  });

  const flowViolations = [...watch.violations];
  const flowErrors = [...watch.errors];
  const resources = performance.getEntriesByType('resource').map((r) => r.name);
  facts['brandResources'] = resources.filter((name) => name.includes('/brand/'));
  facts['imagesAwayFromPrint'] = await Promise.all(['brand/tadreb-live.png', 'brand/mark.svg', 'assets/taiga-ui/icons/check.svg'].map(loadsAsImage));
  const probed = await probes(watch);
  const offOrigin = resources.filter((name) => !name.startsWith(location.origin));
  send('final', {
    ok: steps.every((s) => s.ok) && flowViolations.length === 0 && flowErrors.length === 0 && offOrigin.length === 0
      && facts['prototypeFrozen'] === true && probed['inlineScriptRefused'] === true && probed['inlineStyleApplied'] === true && probed['externalFetch'] === 'refused',
    steps,
    facts,
    probes: probed,
    flowViolations,
    flowErrors,
    resourcesLoaded: resources.length,
    offOrigin,
  });
}

/** The app did not even boot: still a result. */
export function reportFatal(watch: PageWatch, err: unknown): void {
  send('final', { ok: false, fatal: String(err), flowViolations: watch.violations, flowErrors: watch.errors });
}

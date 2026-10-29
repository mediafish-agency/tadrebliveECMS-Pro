// SEO-D phase 2 post-deploy check (from the acc-content one): the new and updated pages, AR + EN, 1440 + 390; console errors (Cloudflare's beacon
// counted apart), broken images, overflow; the interactive «الحسابات» screen: each tab shows its own panel.
import { chromium } from 'playwright';
const out = process.argv[2];
const B = 'https://ecms.tadreb.live';
const paths = ['/', '/features', '/pricing', '/blog', '/help', '/features/payments', '/features/attendance', '/features/books',
  '/blog/private-tutoring-center-guide', '/blog/attendance-register-and-absences', '/blog/student-dues-and-arrears',
  '/blog/following-up-with-parents', '/blog/from-excel-to-a-center-system', '/blog/organizing-tutoring-groups',
  '/blog/books-and-handouts-distribution', '/blog/center-website-on-google', '/blog/online-learning-platform-for-teachers',
  '/blog/running-the-center-team', '/help/students/import-students'];
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
let bad = 0;
for (const lang of ['', '/en']) for (const p of paths) for (const w of [1440, 390]) {
  const page = await browser.newPage({ viewport: { width: w, height: 900 } });
  const errors = []; let beacon = 0;
  const onErr = (t) => { if (/cloudflareinsights/.test(t)) beacon++; else errors.push(t.slice(0, 160)); };
  page.on('console', (m) => { if (m.type() === 'error') onErr(m.text()); });
  page.on('pageerror', (e) => onErr('pageerror: ' + e.message));
  const r = await page.goto(B + (lang && p === '/' ? '/en' : lang + p), { waitUntil: 'load', timeout: 45000 }).catch(() => null);
  await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 100)); } });
  await page.waitForTimeout(800);
  const s = await page.evaluate(() => ({ broken: [...document.images].filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.currentSrc.slice(-60)), imgs: document.images.length, over: document.documentElement.scrollWidth > window.innerWidth + 1, h1: document.querySelectorAll('h1').length, robots: document.querySelector('meta[name=robots]')?.content ?? '' }));
  // the interactive screen: click each tab label, the matching panel is the only one shown
  const tabs = [];
  const sets = await page.$$('fieldset.acc-set');
  for (const set of sets.slice(0, 1)) {
    const radios = await set.$$('input.acc-radio');
    for (const [i, rd] of radios.entries()) {
      const id = await rd.getAttribute('id');
      await page.click(`label[for="${id}"]`);
      await page.waitForTimeout(350);
      tabs.push(await page.evaluate((id) => {
        const r = document.getElementById(id); const root = r.closest('.acc-set')?.parentElement ?? document;
        const panels = [...root.querySelectorAll('[class*="acc-panel"], .acc-screen, .acc-pane')];
        const shown = panels.filter((el) => { const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.5; });
        return `${r.checked ? 'on' : 'off'}:${shown.length}/${panels.length}`;
      }, id));
    }
    if (w === 390 || lang === '') await page.screenshot({ path: `${out}/acc${lang.replace('/', '-')}-${w}${p.replaceAll('/', '_')}.png`, fullPage: false, clip: undefined }).catch(() => {});
  }
  const ok = r && r.status() === 200 && !s.broken.length && !s.over && !errors.length && s.h1 === 1;
  if (!ok) bad++;
  console.log(`${ok ? 'ok ' : 'BAD'} ${lang || '/ar'}${p} @${w}: HTTP ${r ? r.status() : 'ERR'} · h1 ${s.h1} · imgs ${s.imgs} broken ${s.broken.length}${s.broken.length ? ' ' + s.broken.join(',') : ''} · overflow ${s.over} · errors ${errors.length} · beacon ${beacon}${tabs.length ? ' · tabs ' + tabs.join(' ') : ''}${s.robots ? ' · robots ' + s.robots : ''}${errors.length ? '\n  ' + errors.join('\n  ') : ''}`);
  await page.close();
}
await browser.close();
console.log(bad ? `${bad} BAD` : 'all ok');

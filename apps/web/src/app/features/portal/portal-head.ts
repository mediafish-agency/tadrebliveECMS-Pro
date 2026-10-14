import { DOCUMENT, DestroyRef, inject } from '@angular/core';
import type { PortalAuthConfig } from '@ecms/shared';

/**
 * OWNER: W6 (Phase 4). The document head while the portal is shown — «إضافة إلى الشاشة الرئيسية» as the center's own app:
 *  - `<link rel="manifest">` → the API's per-center manifest (`config.manifestUrl`: the center's name, its theme colour,
 *    the logo + the app's marks as icons; index.html is shared with the staff app, so the link is added at runtime);
 *  - `theme-color` = the center's primary colour (the phone's browser bar), `apple-touch-icon` = the center's logo,
 *    the iOS home-screen title and standalone mode;
 *  - the tab's title: «<the center> — بوابة الطلاب وأولياء الأمور».
 * Everything is put back as it was when the shell goes (the staff app's head is index.html's).
 */
export function usePortalHead(): { apply(config: PortalAuthConfig, centerName: string, title: string): void } {
  const doc = inject(DOCUMENT);
  const undo: (() => void)[] = [];
  inject(DestroyRef).onDestroy(() => {
    while (undo.length) undo.pop()!();
  });

  /** an element of the head (created when missing), its attribute set; the release puts the old value back */
  const set = (selector: string, create: () => HTMLElement, attr: string, value: string) => {
    let el = doc.head.querySelector<HTMLElement>(selector);
    const created = !el;
    if (!el) {
      el = create();
      doc.head.appendChild(el);
    }
    const before = el.getAttribute(attr);
    el.setAttribute(attr, value);
    const node = el;
    undo.push(() => (created ? node.remove() : before === null ? node.removeAttribute(attr) : node.setAttribute(attr, before)));
  };
  const link = (rel: string) => () => Object.assign(doc.createElement('link'), { rel });
  const meta = (name: string) => () => {
    const m = doc.createElement('meta');
    m.setAttribute('name', name);
    return m;
  };

  return {
    apply(config, centerName, title) {
      while (undo.length) undo.pop()!();
      set('link[rel="manifest"]', link('manifest'), 'href', config.manifestUrl);
      set('meta[name="theme-color"]', meta('theme-color'), 'content', config.theme.primary);
      if (config.center.logoUrl) set('link[rel="apple-touch-icon"]', link('apple-touch-icon'), 'href', config.center.logoUrl);
      set('meta[name="apple-mobile-web-app-title"]', meta('apple-mobile-web-app-title'), 'content', centerName.slice(0, 30));
      set('meta[name="apple-mobile-web-app-capable"]', meta('apple-mobile-web-app-capable'), 'content', 'yes');
      set('meta[name="mobile-web-app-capable"]', meta('mobile-web-app-capable'), 'content', 'yes');
      const before = doc.title;
      doc.title = title;
      undo.push(() => (doc.title = before));
    },
  };
}

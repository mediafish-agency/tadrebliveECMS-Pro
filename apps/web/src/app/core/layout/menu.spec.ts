import { describe, expect, it } from 'vitest';
import { DESKTOP_DOWNLOADS_ENABLED, PLATFORM_MENU, TENANT_MENU, visibleMenu } from './menu';

const keys = (sections: ReturnType<typeof visibleMenu>) => sections.flatMap((s) => s.items.map((i) => i.key));

describe.skipIf(!DESKTOP_DOWNLOADS_ENABLED)('visibleMenu: the «تطبيق الكمبيوتر» link', () => {
  it('shows in the platform console sidebar in a browser', () => {
    expect(keys(visibleMenu(PLATFORM_MENU, () => true))).toContain('download');
    expect(keys(visibleMenu(PLATFORM_MENU, () => true, { desktopApp: false }))).toContain('download');
  });

  it('is hidden inside the desktop app, without touching the other items', () => {
    const web = keys(visibleMenu(PLATFORM_MENU, () => true));
    const desk = keys(visibleMenu(PLATFORM_MENU, () => true, { desktopApp: true }));
    expect(desk).not.toContain('download');
    expect(desk).toEqual(web.filter((k) => k !== 'download'));
    expect(keys(visibleMenu(TENANT_MENU, () => true, { desktopApp: true }))).toEqual(keys(visibleMenu(TENANT_MENU, () => true)));
  });

  it('still applies permissions', () => {
    expect(keys(visibleMenu(TENANT_MENU, () => false))).toEqual(['home']);
  });
});

describe.skipIf(DESKTOP_DOWNLOADS_ENABLED)('visibleMenu while desktop downloads are paused', () => {
  it('has no download item anywhere (web and desktop)', () => {
    for (const desktopApp of [false, true]) {
      expect(keys(visibleMenu(PLATFORM_MENU, () => true, { desktopApp }))).not.toContain('download');
      expect(keys(visibleMenu(TENANT_MENU, () => true, { desktopApp }))).not.toContain('download');
    }
  });
});

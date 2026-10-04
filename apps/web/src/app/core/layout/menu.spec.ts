import { describe, expect, it } from 'vitest';
import { PLATFORM_MENU, TENANT_MENU, visibleMenu } from './menu';

const keys = (sections: ReturnType<typeof visibleMenu>) => sections.flatMap((s) => s.items.map((i) => i.key));

describe('visibleMenu: the «تطبيق الكمبيوتر» link', () => {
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

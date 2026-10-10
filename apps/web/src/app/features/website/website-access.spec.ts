import '@angular/compiler'; // website-access imports the router (JIT for the partially compiled packages in these node tests)
import { describe, expect, it } from 'vitest';
import { SEEDED_ROLES, type PermUser } from '@ecms/shared';
import { TENANT_MENU, navCan, visibleMenu } from '../../core/layout/menu';
import { websiteAccess, websiteEntry } from './website-access';

const role = (key: string): string[] => SEEDED_ROLES.find((r) => r.key === key)!.permissions;
const user = (roles: string[], perms: string[], isOwner = false): PermUser => ({ isOwner, roles, perms });

const owner = user(['owner'], ['*'], true);
const admin = user(['admin'], role('admin'));
const secretary = user(['secretary'], role('secretary'));
const teacher = user(['teacher'], role('teacher'));
/** a teacher whose custom role also grants the website's permissions: still never the builder (canEditSite) */
const teacherWithSite = user(['teacher'], [...role('teacher'), 'site:edit', 'site:publish', 'site-inquiry:read']);
/** site:edit without site:publish (a custom role) */
const editor = user(['web'], ['site:edit', 'teacher:update']);

const menuKeys = (u: PermUser) => visibleMenu(TENANT_MENU, navCan(u)).flatMap((s) => s.items.map((i) => i.key));

describe('website access (canEditSite / canPublishSite; site-inquiry:read)', () => {
  it('the owner and the seeded admin edit and publish, with the teachers and groups tabs and the inquiries', () => {
    for (const u of [owner, admin]) {
      expect(websiteAccess(u)).toEqual({ edit: true, publish: true, teachers: true, groups: true, inquiries: true });
      expect(websiteEntry(u)).toBe('builder');
    }
  });

  it('the secretary sees only the inquiries: /settings/website takes her to «طلبات الالتحاق»', () => {
    expect(websiteAccess(secretary)).toEqual({ edit: false, publish: false, teachers: false, groups: false, inquiries: true });
    expect(websiteEntry(secretary)).toBe('inquiries');
  });

  it('a teacher sees nothing of the website, whatever the roles grant', () => {
    for (const u of [teacher, teacherWithSite]) {
      expect(websiteAccess(u)).toEqual({ edit: false, publish: false, teachers: false, groups: false, inquiries: false });
      expect(websiteEntry(u)).toBe('none');
    }
    expect(websiteEntry(null)).toBe('none');
  });

  it('site:edit alone edits but does not publish; the teachers tab needs teacher:update, the groups tab group:update', () => {
    expect(websiteAccess(editor)).toEqual({ edit: true, publish: false, teachers: true, groups: false, inquiries: false });
  });
});

describe('the menu items «الموقع الإلكتروني» and «طلبات الالتحاق»', () => {
  it('the owner and the admin see both; the inquiries carry the inquiriesNew badge', () => {
    for (const u of [owner, admin]) expect(menuKeys(u)).toEqual(expect.arrayContaining(['website', 'site-inquiry']));
    const item = TENANT_MENU.flatMap((s) => s.items).find((i) => i.key === 'site-inquiry')!;
    expect(item).toMatchObject({ link: '/m/site-inquiry', badge: 'inquiriesNew', label: 'nav.inquiries' });
    expect(TENANT_MENU.flatMap((s) => s.items).find((i) => i.key === 'website')).toMatchObject({ link: '/settings/website', label: 'nav.website' });
  });

  it('the secretary sees the inquiries, not the builder', () => {
    expect(menuKeys(secretary)).toContain('site-inquiry');
    expect(menuKeys(secretary)).not.toContain('website');
  });

  it('a teacher sees neither, even with roles granting them', () => {
    for (const u of [teacher, teacherWithSite]) {
      expect(menuKeys(u)).not.toContain('website');
      expect(menuKeys(u)).not.toContain('site-inquiry');
    }
  });
});

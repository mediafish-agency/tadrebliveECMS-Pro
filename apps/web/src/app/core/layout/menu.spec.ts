import { describe, expect, it } from 'vitest';
import {
  KIOSK_PERM, MODELS, PLATFORM_ROLES, POS_PERMS, SEEDED_ROLES, platformPermsFor, type NavBadges, type PermUser, type PlatformBadges, type PlatformRole,
} from '@ecms/shared';
import {
  MONEY_MODELS, PLATFORM_MENU, TENANT_MENU, groupForUrl, matchMenuItem, navCan, platformNavCan, urlPath, visibleMenu,
  type MenuSection,
} from './menu';

const keys = (sections: ReturnType<typeof visibleMenu>) => sections.flatMap((s) => s.items.map((i) => i.key));
const sectionKeys = (sections: ReturnType<typeof visibleMenu>) => sections.map((s) => s.key);
const all = () => true;

describe('visibleMenu: the «تطبيق الكمبيوتر» link, once the console switched it on', () => {
  it('shows in the platform console sidebar in a browser', () => {
    expect(keys(visibleMenu(PLATFORM_MENU, all, { desktopLinks: true }))).toContain('download');
    expect(keys(visibleMenu(PLATFORM_MENU, all, { desktopLinks: true, desktopApp: false }))).toContain('download');
  });

  it('is hidden inside the desktop app, without touching the other items', () => {
    const web = keys(visibleMenu(PLATFORM_MENU, all, { desktopLinks: true }));
    const desk = keys(visibleMenu(PLATFORM_MENU, all, { desktopLinks: true, desktopApp: true }));
    expect(desk).not.toContain('download');
    expect(desk).toEqual(web.filter((k) => k !== 'download'));
    expect(keys(visibleMenu(TENANT_MENU, all, { desktopLinks: true, desktopApp: true }))).toEqual(keys(visibleMenu(TENANT_MENU, all, { desktopLinks: true })));
  });
});

describe('visibleMenu while the console keeps the desktop links off (the default)', () => {
  it('has no download item anywhere (web and desktop)', () => {
    for (const desktopApp of [false, true]) {
      expect(keys(visibleMenu(PLATFORM_MENU, all, { desktopApp }))).not.toContain('download');
      expect(keys(visibleMenu(TENANT_MENU, all, { desktopApp }))).not.toContain('download');
    }
  });
});

describe('visibleMenu: two-level permission filter', () => {
  const MENU: MenuSection[] = [
    { key: 'main', label: null, items: [{ key: 'home', label: 'nav.home', icon: 'house', link: '/', exact: true }] },
    {
      key: 'money', label: 'nav.sections.finance', icon: 'wallet', perms: ['payment:read', 'installment:read'],
      items: [
        { key: 'payment', label: 'nav.payments', icon: 'banknote', link: '/m/payment' },
        { key: 'refund', label: 'x', icon: 'undo-2', link: '/m/refund', perms: ['refund:read'] },
      ],
    },
    { key: 'admin', label: 'nav.sections.admin', icon: 'shield-check', items: [{ key: 'settings', label: 'x', icon: 'settings', link: '/s', perms: ['settings:center'] }] },
  ];

  it('drops a section the user may not see, with all its items (even items without perms of their own)', () => {
    const v = visibleMenu(MENU, (p) => p === 'refund:read' || p === 'settings:center');
    expect(sectionKeys(v)).toEqual(['main', 'admin']);
    expect(keys(v)).toEqual(['home', 'settings']);
  });

  it('then filters the items of a visible section', () => {
    const v = visibleMenu(MENU, (p) => p === 'installment:read');
    expect(keys(v)).toEqual(['home', 'payment']);
  });

  it('drops the groups left empty', () => {
    expect(sectionKeys(visibleMenu(MENU, (p) => p === 'payment:read'))).toEqual(['main', 'money']);
    expect(sectionKeys(visibleMenu(TENANT_MENU, () => false))).toEqual(['main']);
  });

  it('a user without permissions keeps the top-level items only (home, notifications)', () => {
    expect(keys(visibleMenu(TENANT_MENU, () => false))).toEqual(['home', 'notifications']);
  });

  it('«الإعلانات» needs announcement:send; «إعدادات المركز» keeps its own perms', () => {
    const admin = (perms: string[]) => visibleMenu(TENANT_MENU, (p) => perms.includes(p)).find((s) => s.key === 'admin');
    expect(admin(['announcement:send'])?.items.map((i) => i.key)).toEqual(['announcements']);
    expect(admin(['users:manage'])?.items.map((i) => i.key)).toEqual(['settings']);
    expect(admin(['settings:center', 'announcement:send'])?.items.map((i) => i.key)).toEqual(['settings', 'announcements']);
  });
});

describe('«شاشة الاستقبال» (the reception screen, /pos)', () => {
  const user = (perms: string[], roles: string[] = ['secretary'], isOwner = false): PermUser => ({ isOwner, roles, perms });
  const top = (u: PermUser) => visibleMenu(TENANT_MENU, navCan(u)).find((s) => s.key === 'main')!.items.map((i) => i.key);

  it('a top-level item for anyone holding one of its tabs\' permissions (POS_PERMS)', () => {
    const item = TENANT_MENU[0]!.items.find((i) => i.key === 'pos')!;
    expect(item).toMatchObject({ label: 'nav.pos', icon: 'scan-line', link: '/pos' });
    expect(item.perms).toEqual(POS_PERMS);
    for (const p of POS_PERMS) expect(top(user([p]))).toContain('pos');
    expect(top(user([], ['admin'], true))).toContain('pos');
    // a teacher marking attendance gets it too (the money tab is the page's own business)
    expect(top(user(['attendance:mark', 'exam:mark'], ['teacher']))).toContain('pos');
  });

  it('not for a user without them, nor for the self check-in device (kiosk:checkin only)', () => {
    expect(top(user(['student:read', 'payment:read']))).toEqual(['home', 'notifications']);
    const kiosk = SEEDED_ROLES.find((r) => r.key === 'kiosk')!;
    // the device never sees the shell (kioskLockGuard); its only item would be «الحضور الذاتي»
    expect(top(user(kiosk.permissions, ['kiosk']))).toEqual(['home', 'notifications', 'kiosk']);
  });

  it('every seeded staff role that works at the desk sees it', () => {
    const seen = (key: string) => {
      const role = SEEDED_ROLES.find((r) => r.key === key)!;
      return top(user(role.permissions, [key])).includes('pos');
    };
    expect(SEEDED_ROLES.filter((r) => r.key !== 'kiosk' && r.permissions.some((p) => p === '*' || (POS_PERMS as readonly string[]).includes(p))).every((r) => seen(r.key))).toBe(true);
    expect(seen('kiosk')).toBe(false);
  });

  it('the page is outside the shell: no menu title match is needed, but the link resolves to the item', () => {
    expect(matchMenuItem(TENANT_MENU, '/pos')?.key).toBe('pos');
    expect(groupForUrl(TENANT_MENU, '/pos')).toBeNull();
  });
});

describe('«الحضور الذاتي» (the self check-in screen, /kiosk)', () => {
  const user = (perms: string[], roles: string[] = ['secretary'], isOwner = false): PermUser => ({ isOwner, roles, perms });
  const top = (u: PermUser) => visibleMenu(TENANT_MENU, navCan(u)).find((s) => s.key === 'main')!.items.map((i) => i.key);

  it('a top-level item after «شاشة الاستقبال», with the same permission as the page (kiosk:checkin)', () => {
    const item = TENANT_MENU[0]!.items.find((i) => i.key === 'kiosk')!;
    expect(item).toMatchObject({ label: 'nav.kiosk', icon: 'scan-face', link: '/kiosk' });
    expect(item.perms).toEqual([KIOSK_PERM]);
    expect(matchMenuItem(TENANT_MENU, '/kiosk')?.key).toBe('kiosk');
  });

  it('the owner and any role granted kiosk:checkin see it; seeded staff roles without it do not', () => {
    expect(top(user([], ['owner'], true))).toContain('kiosk');
    expect(top(user(['attendance:mark', KIOSK_PERM]))).toContain('kiosk');
    const admin = SEEDED_ROLES.find((r) => r.key === 'admin')!;
    expect(top(user(admin.permissions, ['admin']))).toContain('kiosk');
    for (const r of SEEDED_ROLES.filter((x) => x.key !== 'kiosk' && !x.permissions.includes('*') && !x.permissions.includes(KIOSK_PERM))) {
      expect(top(user(r.permissions, [r.key])), r.key).not.toContain('kiosk');
    }
  });
});

describe('money for a teacher-limited user', () => {
  const user = (perms: string[], roles: string[]): PermUser => ({ isOwner: false, roles, perms });
  const items = (u: PermUser) => visibleMenu(TENANT_MENU, navCan(u)).flatMap((s) => s.items.map((i) => i.key));

  it('the payments, charges and refunds lists never show for a teacher, whatever their roles grant', () => {
    const teacher = user(['payment:read', 'installment:read', 'refund:read', 'payment-plan:read', 'student:read'], ['teacher']);
    const keys = items(teacher);
    expect(keys).not.toContain('payment');
    expect(keys).not.toContain('installment');
    expect(keys).not.toContain('refund');
    expect(keys).toContain('student');
    // the plans catalog is not a student's money
    expect(keys).toContain('payment-plan');
    expect(navCan(user(['*'], ['teacher', 'secretary']))('payment:read')).toBe(false);
  });

  it('money staff keep them', () => {
    const secretary = SEEDED_ROLES.find((r) => r.key === 'secretary')!;
    expect(items(user(secretary.permissions, ['secretary']))).toEqual(expect.arrayContaining(['payment', 'installment']));
  });

  it('«الحسابات» never shows for a teacher, whatever their roles grant; each default role sees its share', () => {
    const ACC = ['expense', 'income', 'acc-treasuries', 'acc-journal', 'acc-chart', 'acc-reports', 'acc-settings'];
    const everything = ['acc:read', 'acc:journal', 'acc:close', 'cash:shift', 'cash:transfer', 'expense:approve', 'expense:read', 'income:read', 'settings:center'];
    expect(items(user(everything, ['teacher'])).filter((k) => ACC.includes(k))).toEqual([]);
    expect(items(user(['*'], ['teacher', 'accountant'])).filter((k) => ACC.includes(k))).toEqual([]);
    const role = (key: string) => SEEDED_ROLES.find((r) => r.key === key)!.permissions;
    expect(items(user(role('accountant'), ['accountant'])).filter((k) => ACC.includes(k))).toEqual(ACC);
    expect(items(user(role('secretary'), ['secretary'])).filter((k) => ACC.includes(k))).toEqual(['expense', 'income']);
    for (const r of ['teacher', 'assistant', 'kiosk']) expect(items(user(role(r), [r])).filter((k) => ACC.includes(k)), r).toEqual([]);
  });

  it('MONEY_MODELS is the registry\'s money models', () => {
    expect([...MONEY_MODELS].sort()).toEqual(Object.values(MODELS).filter((m) => m.money).map((m) => m.name).sort());
  });
});

describe('«المنصة التعليمية» section (LMS)', () => {
  const user = (perms: string[], roles: string[] = ['secretary'], isOwner = false) => ({ isOwner, roles, perms });
  const lms = (u: ReturnType<typeof user>) => visibleMenu(TENANT_MENU, navCan(u)).find((s) => s.key === 'lms')?.items.map((i) => i.key) ?? [];

  it('lms:sync shows «اشتراكات المنصة»; lms:manage adds «ربط الدورات» and the settings', () => {
    expect(lms(user(['lms:sync']))).toEqual(['lms-subscriptions']);
    expect(lms(user(['lms:manage']))).toEqual(['lms-courses', 'lms-settings']);
    expect(lms(user(['lms:sync', 'lms:manage']))).toEqual(['lms-subscriptions', 'lms-courses', 'lms-settings']);
    expect(lms(user([], ['admin'], true))).toEqual(['lms-subscriptions', 'lms-courses', 'lms-settings']);
    expect(lms(user(['student:read']))).toEqual([]);
  });

  it('a teacher-limited user never sees it, whatever the roles grant (navCan)', () => {
    expect(lms(user(['lms:sync', 'lms:manage', '*'], ['teacher']))).toEqual([]);
    expect(navCan(user(['*'], ['teacher']))('student:read')).toBe(true);
    expect(navCan(null)('student:read')).toBe(false);
  });

  it('its pages open the group; the settings row wins over «إعدادات المركز» on its own URL', () => {
    expect(groupForUrl(TENANT_MENU, '/lms/subscriptions?status=attention')).toBe('lms');
    expect(groupForUrl(TENANT_MENU, '/lms/courses')).toBe('lms');
    expect(matchMenuItem(TENANT_MENU, '/settings/center/lms')?.key).toBe('lms-settings');
  });
});

describe('menu model', () => {
  it('every titled section (an accordion group) has a Lucide icon; keys are unique', () => {
    for (const menu of [TENANT_MENU, PLATFORM_MENU]) {
      for (const s of menu) if (s.label) expect(s.icon, s.key).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      const itemKeys = menu.flatMap((s) => s.items.map((i) => i.key));
      expect(new Set(itemKeys).size).toBe(itemKeys.length);
      expect(new Set(menu.map((s) => s.key)).size).toBe(menu.length);
    }
  });

  it('home stays on top; «الإشعارات», «محادثات واتساب», «التعلّم», «شاشة الاستقبال» and «الحضور الذاتي» are top-level tenant items', () => {
    expect(TENANT_MENU[0]!.label).toBeNull();
    expect(TENANT_MENU[0]!.items.map((i) => i.key)).toEqual(['home', 'notifications', 'chat', 'learning', 'pos', 'kiosk']);
    expect(TENANT_MENU[0]!.items[1]).toMatchObject({ link: '/notifications', icon: 'bell', badge: 'unread' });
    expect(PLATFORM_MENU.flatMap((s) => s.items).some((i) => i.key === 'notifications')).toBe(false);
  });

  it('count badges: unread notifications, attendance pending, overdue students, new website inquiries, unread chats', () => {
    const badges = Object.fromEntries(TENANT_MENU.flatMap((s) => s.items).filter((i) => i.badge).map((i) => [i.key, i.badge]));
    expect(badges).toEqual({ notifications: 'unread', chat: 'chatUnread', attendance: 'attendancePending', installment: 'overdueStudents', 'site-inquiry': 'inquiriesNew' });
    const known: (keyof NavBadges)[] = ['unread', 'overdueStudents', 'attendancePending', 'inquiriesNew', 'chatUnread'];
    for (const b of Object.values(badges)) expect(known).toContain(b);
  });

  it('the platform console counts new leads, signups awaiting approval and open alerts (PlatformBadges)', () => {
    const badges = Object.fromEntries(PLATFORM_MENU.flatMap((s) => s.items).filter((i) => i.badge).map((i) => [i.key, i.badge]));
    expect(badges).toEqual({ leads: 'leadsNew', signups: 'signupsAwaiting', health: 'alertsOpen' });
    const known: (keyof PlatformBadges)[] = ['leadsNew', 'signupsAwaiting', 'alertsOpen'];
    for (const b of Object.values(badges)) expect(known).toContain(b);
  });
});

describe('matchMenuItem / groupForUrl', () => {
  it('the longest prefix wins (announcements under center settings)', () => {
    expect(matchMenuItem(TENANT_MENU, '/settings/center/announcements')?.key).toBe('announcements');
    expect(matchMenuItem(TENANT_MENU, '/settings/center/identity')?.key).toBe('settings');
    expect(matchMenuItem(TENANT_MENU, '/')?.key).toBe('home');
    expect(matchMenuItem(TENANT_MENU, '/m/studentx')).toBeNull();
  });

  it('groupForUrl: the accordion group holding the page (query and fragment ignored)', () => {
    expect(groupForUrl(TENANT_MENU, '/m/student')).toBe('students');
    expect(groupForUrl(TENANT_MENU, '/m/student/42?tab=billing')).toBe('students');
    expect(groupForUrl(TENANT_MENU, '/m/student?q=eyJ4IjoxfQ#top')).toBe('students');
    expect(groupForUrl(TENANT_MENU, '/attendance/17')).toBe('groups');
    expect(groupForUrl(TENANT_MENU, '/m/installment')).toBe('finance');
    expect(groupForUrl(TENANT_MENU, '/m/room/3')).toBe('master');
    expect(groupForUrl(TENANT_MENU, '/settings/center/announcements')).toBe('admin');
    expect(groupForUrl(PLATFORM_MENU, '/staff')).toBe('platform');
    expect(groupForUrl(PLATFORM_MENU, '/settings/otp')).toBe('platform');
    expect(groupForUrl(PLATFORM_MENU, '/leads/board')).toBe('sales');
    expect(groupForUrl(PLATFORM_MENU, '/m/tenant/5')).toBe('centers');
    expect(groupForUrl(PLATFORM_MENU, '/centers/new')).toBe('centers');
    expect(groupForUrl(PLATFORM_MENU, '/content/pages/3')).toBe('content');
  });

  it('groupForUrl: null for top-level items and pages outside the menu', () => {
    expect(groupForUrl(TENANT_MENU, '/')).toBeNull();
    expect(groupForUrl(TENANT_MENU, '/?x=1')).toBeNull();
    expect(groupForUrl(TENANT_MENU, '/notifications')).toBeNull();
    expect(groupForUrl(TENANT_MENU, '/settings/me')).toBeNull();
    expect(groupForUrl(PLATFORM_MENU, '/dashboard')).toBeNull();
    expect(groupForUrl(PLATFORM_MENU, '/m/ops-alert')).toBeNull();
  });

  it('groupForUrl works on the filtered menu (a hidden item does not open its group)', () => {
    const v = visibleMenu(TENANT_MENU, (p) => p === 'student:read');
    expect(groupForUrl(v, '/m/student')).toBe('students');
    expect(groupForUrl(v, '/m/enrollment')).toBeNull();
  });

  it('urlPath strips the query and the fragment', () => {
    expect(urlPath('/m/student?q=a#b')).toBe('/m/student');
    expect(urlPath('?q=1')).toBe('/');
  });
});

describe('the «عمليات الاسترداد» entry (refund:read)', () => {
  const role = (key: string) => SEEDED_ROLES.find((r) => r.key === key)!;
  const user = (key: string): PermUser => ({ isOwner: key === 'owner', roles: [key], perms: role(key).permissions });
  const finance = (key: string) => visibleMenu(TENANT_MENU, navCan(user(key))).find((s) => s.key === 'finance')?.items.map((i) => i.key) ?? [];

  it('sits in «الحسابات» and links to the refunds list', () => {
    const item = TENANT_MENU.find((s) => s.key === 'finance')!.items.find((i) => i.key === 'refund')!;
    expect(item).toMatchObject({ label: 'nav.refunds', icon: 'banknote-arrow-down', link: '/m/refund', perms: ['refund:read'] });
  });

  it('shows to the owner, the admin and the accountant; not to the secretary', () => {
    for (const key of ['owner', 'admin', 'accountant']) expect(finance(key), key).toContain('refund');
    expect(finance('secretary')).not.toContain('refund');
    expect(finance('secretary')).toContain('payment');
  });
});


describe('the «الاختبارات» entry (exam:read)', () => {
  const role = (key: string) => SEEDED_ROLES.find((r) => r.key === key)!;
  const user = (key: string): PermUser => ({ isOwner: key === 'owner', roles: [key], perms: role(key).permissions });
  const groups = (key: string) => visibleMenu(TENANT_MENU, navCan(user(key))).find((s) => s.key === 'groups')?.items.map((i) => i.key) ?? [];

  it('sits in «المجموعات والحضور» after the attendance log and links to the exams list', () => {
    const items = TENANT_MENU.find((s) => s.key === 'groups')!.items;
    expect(items.find((i) => i.key === 'exam')).toMatchObject({ label: 'nav.exams', icon: 'file-pen-line', link: '/m/exam', perms: ['exam:read'] });
    expect(items.map((i) => i.key).indexOf('exam')).toBe(items.map((i) => i.key).indexOf('attendance-log') + 1);
    expect(groupForUrl(TENANT_MENU, '/m/exam/12')).toBe('groups');
  });

  it('shows to every seeded role that reads exams (all of them), never without exam:read', () => {
    for (const key of ['owner', 'admin', 'secretary', 'accountant', 'teacher', 'assistant']) expect(groups(key), key).toContain('exam');
    expect(keys(visibleMenu(TENANT_MENU, (p) => p === 'group:read'))).not.toContain('exam');
  });
});

describe('the platform console menu per staff role (platform-perms.ts)', () => {
  const staff = (role: PlatformRole | null, perms?: string[]): PermUser =>
    ({ id: 5, roles: role ? [role] : [], perms: perms ?? [...platformPermsFor(role)], isOwner: role === 'owner' }) as unknown as PermUser;
  const menuOf = (u: PermUser) => keys(visibleMenu(PLATFORM_MENU, platformNavCan(u)));

  it('the owner sees every page, the dashboard first', () => {
    const owner = menuOf(staff('owner'));
    expect(owner[0]).toBe('dashboard');
    for (const k of ['tenant', 'new-center', 'subscriptions', 'plans', 'leads', 'leads-board', 'signups', 'content-pages', 'platform-settings', 'staff', 'audit', 'health', 'me']) {
      expect(owner).toContain(k);
    }
  });

  it('sales: leads and signups, centers and plans to read; no settings, staff, audit, CMS or new center', () => {
    const m = menuOf(staff('sales'));
    expect(m).toEqual(expect.arrayContaining(['dashboard', 'tenant', 'subscriptions', 'plans', 'leads', 'leads-board', 'signups', 'me']));
    for (const k of ['new-center', 'platform-settings', 'staff', 'audit', 'health', 'content-pages', 'content-media']) expect(m).not.toContain(k);
  });

  it('support: centers (incl. a new one), subscriptions and health; no leads, settings, staff or audit', () => {
    const m = menuOf(staff('support'));
    expect(m).toEqual(expect.arrayContaining(['tenant', 'new-center', 'subscriptions', 'plans', 'signups', 'health']));
    for (const k of ['leads', 'platform-settings', 'staff', 'audit', 'content-pages']) expect(m).not.toContain(k);
  });

  it('accounting: subscriptions, plans, the audit log, health and the settings (the Odoo checks only); no leads, staff or new center', () => {
    const m = menuOf(staff('accounting'));
    expect(m).toEqual(expect.arrayContaining(['tenant', 'subscriptions', 'plans', 'audit', 'health', 'platform-settings']));
    for (const k of ['leads', 'signups', 'staff', 'new-center', 'content-pages']) expect(m).not.toContain(k);
  });

  it('content: the CMS and the leads to read; nothing about centers, money or the platform', () => {
    const m = menuOf(staff('content'));
    expect(m).toEqual(expect.arrayContaining(['content-pages', 'content-blog', 'content-media', 'leads', 'leads-board']));
    for (const k of ['tenant', 'subscriptions', 'plans', 'signups', 'staff', 'audit', 'platform-settings', 'health']) expect(m).not.toContain(k);
  });

  it('«فريق المنصة» stays the owner\'s: reading platform-admin (the team names in pickers) does not open it', () => {
    for (const r of ['sales', 'support', 'accounting', 'content'] as const) {
      expect(menuOf(staff(r, [...platformPermsFor(r), 'platform-admin:read'])), r).not.toContain('staff');
    }
    expect(menuOf(staff(null, ['staff:manage']))).toContain('staff');
  });

  it('a session that names only its role gets that role\'s permissions; an unknown role gets none', () => {
    expect(menuOf(staff('sales', []))).toEqual(menuOf(staff('sales')));
    expect(menuOf({ id: 9, roles: ['ghost'], perms: [], isOwner: false } as unknown as PermUser)).toEqual(['me']);
    expect(platformNavCan(null)('dashboard:read')).toBe(false);
  });

  it('every role has the dashboard, every role exists in the role table', () => {
    for (const r of PLATFORM_ROLES) expect(menuOf(staff(r))).toContain('dashboard');
  });
});

describe('«محادثات واتساب» (Phase 5): the inbox item', () => {
  const role = (key: string) => SEEDED_ROLES.find((r) => r.key === key)!.permissions;
  const user = (roles: string[], perms: string[], isOwner = false): PermUser => ({ isOwner, roles, perms });
  const on = { features: (f: string) => f === 'chat' };

  it('is hidden while the center\'s inbox is off (no features check, or it says no) — even for the owner', () => {
    const owner = navCan(user([], [], true));
    expect(keys(visibleMenu(TENANT_MENU, owner))).not.toContain('chat');
    expect(keys(visibleMenu(TENANT_MENU, owner, { features: () => false }))).not.toContain('chat');
    expect(keys(visibleMenu(TENANT_MENU, owner, on))).toContain('chat');
  });

  it('on: owner, admin and the front desk see it; a teacher (whatever the roles grant), the accountant, an assistant never', () => {
    for (const k of ['admin', 'secretary']) expect(keys(visibleMenu(TENANT_MENU, navCan(user([k], role(k))), on)), k).toContain('chat');
    for (const k of ['accountant', 'teacher', 'assistant']) expect(keys(visibleMenu(TENANT_MENU, navCan(user([k], role(k))), on)), k).not.toContain('chat');
    expect(keys(visibleMenu(TENANT_MENU, navCan(user(['teacher'], ['*'])), on))).not.toContain('chat');
  });

  it('a top-level item with the chatUnread badge; the other items do not depend on the feature', () => {
    const item = TENANT_MENU.flatMap((s) => s.items).find((i) => i.key === 'chat')!;
    expect(item).toMatchObject({ link: '/chat', icon: 'message-circle', badge: 'chatUnread', perms: ['chat:read'], feature: 'chat' });
    expect(TENANT_MENU.find((s) => s.items.includes(item))!.label).toBeNull();
    const without = keys(visibleMenu(TENANT_MENU, all));
    expect(keys(visibleMenu(TENANT_MENU, all, on)).filter((k) => k !== 'chat')).toEqual(without);
  });
});

describe('«التعلّم» (Phase 9): the learning item', () => {
  const role = (key: string) => SEEDED_ROLES.find((r) => r.key === key)!.permissions;
  const user = (roles: string[], perms: string[], isOwner = false): PermUser => ({ isOwner, roles, perms });
  const on = { features: (f: string) => f === 'learning' };
  const LEARNING_PERMS = ['learning:teach', 'learning:manage', 'quiz:grade'];

  it('is hidden while the platform has not made learning available (no features check, or it says no) — even for the owner', () => {
    const owner = navCan(user([], [], true));
    expect(keys(visibleMenu(TENANT_MENU, owner))).not.toContain('learning');
    expect(keys(visibleMenu(TENANT_MENU, owner, { features: () => false }))).not.toContain('learning');
    expect(keys(visibleMenu(TENANT_MENU, owner, on))).toContain('learning');
  });

  it('OFF, every role\'s menu is exactly the menu before Phase 9 (with the new role permissions or the old ones)', () => {
    const before: MenuSection[] = TENANT_MENU.map((s) => ({ ...s, items: s.items.filter((i) => i.key !== 'learning') }));
    for (const r of SEEDED_ROLES) {
      for (const perms of [role(r.key), role(r.key).filter((p) => !LEARNING_PERMS.includes(p))]) {
        const u = user([r.key], perms, r.key === 'owner');
        for (const features of [undefined, (f: string) => f === 'chat']) {
          expect(visibleMenu(TENANT_MENU, navCan(u), { features }), r.key).toEqual(visibleMenu(before, navCan(u), { features }));
        }
      }
    }
  });

  it('on: owner, admin, a teacher and an assistant (quiz:grade) see it; the front desk and the accountant do not', () => {
    for (const k of ['admin', 'teacher', 'assistant']) expect(keys(visibleMenu(TENANT_MENU, navCan(user([k], role(k))), on)), k).toContain('learning');
    for (const k of ['secretary', 'accountant', 'kiosk']) expect(keys(visibleMenu(TENANT_MENU, navCan(user([k], role(k))), on)), k).not.toContain('learning');
    // learning:manage alone is never a teacher-limited user's (canManageLearning)
    expect(keys(visibleMenu(TENANT_MENU, navCan(user(['teacher'], ['learning:manage'])), on))).not.toContain('learning');
  });

  it('a top-level item at /learning; the other items do not depend on the feature', () => {
    const item = TENANT_MENU.flatMap((s) => s.items).find((i) => i.key === 'learning')!;
    expect(item).toMatchObject({ link: '/learning', label: 'nav.learning', perms: LEARNING_PERMS, feature: 'learning' });
    expect(TENANT_MENU.find((s) => s.items.includes(item))!.label).toBeNull();
    const without = keys(visibleMenu(TENANT_MENU, all));
    expect(keys(visibleMenu(TENANT_MENU, all, on)).filter((k) => k !== 'learning')).toEqual(without);
  });
});

describe('Phase 8 (the «ECMS Pro» app) ships OFF: the menus are the ones before it', () => {
  // p8-0's G0 pin: every seeded role's staff menu (with no feature, the inbox, «التعلّم», both) and every platform role's
  // console menu, written once from the menus BEFORE Phase 8 (menu-phase8-off.snap.txt). A Phase 8 work package that
  // needs a menu entry shows it only while BootResponse.app is present (AppContext.app()); the menu without `app` must
  // stay these lines. «تطبيق الكمبيوتر» stays hidden while the console's `desktop_release.downloads` is off.
  it('every role\'s menu while BootResponse.app is absent', async () => {
    const lines: string[] = [];
    for (const r of SEEDED_ROLES) {
      const u: PermUser = { isOwner: r.key === 'owner', roles: [r.key], perms: r.permissions };
      for (const [name, features] of [['-', undefined], ['chat', (f: string) => f === 'chat'], ['learning', (f: string) => f === 'learning'], ['both', (f: string) => f === 'chat' || f === 'learning']] as const) {
        lines.push(`tenant ${r.key} ${name}: ${keys(visibleMenu(TENANT_MENU, navCan(u), { features }))}`);
      }
    }
    for (const role of [...PLATFORM_ROLES, null]) {
      const u = ({ id: 5, roles: role ? [role] : [], perms: [...platformPermsFor(role)], isOwner: role === 'owner' }) as unknown as PermUser;
      lines.push(`platform ${role ?? 'none'}: ${keys(visibleMenu(PLATFORM_MENU, platformNavCan(u)))}`);
    }
    await expect(`${lines.join('\n')}\n`).toMatchFileSnapshot('./menu-phase8-off.snap.txt');
  });
});

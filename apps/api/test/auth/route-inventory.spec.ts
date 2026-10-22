/**
 * Route inventory: EVERY HTTP route of the API with its access decorators, read from the Nest metadata of the
 * controllers that AppModule reaches (its imports, recursively; no app is started, no database is needed).
 *
 * 1. The list is a committed snapshot (route-inventory.snap.txt beside this file): adding, removing or re-decorating a
 *    route fails here until the snapshot is updated on purpose — `npx vitest run apps/api/test/auth/route-inventory.spec.ts -u`
 *    — and the diff is reviewed with the change. Each line is `METHOD path  kind  public? can=<perm>  other ecms:* keys
 *    Controller.handler`; a decorator added later (@ReadOnlySafe, @AllowReadOnly, @BillingAccess, @PortalApi…) appears
 *    on its own as long as its metadata key starts with `ecms:` (auth/decorators.ts ROUTE_META_PREFIX).
 * 2. Rules checked on top of the snapshot (docs/SAAS-DESIGN.md §5.6):
 *    - every `/api/platform/*` route is @PlatformApi(), never @Public(), and carries @Can(<permission>); so does any
 *      other non-public @PlatformApi() route (a console route outside the prefix would otherwise be open to every role);
 *    - every permission of a platform route is one a platform role can be granted: a platform engine model's
 *      `<model>:<action>` or a PLATFORM_SPECIAL_PERMS entry (a misspelt permission would leave the route to `*` only);
 *    - no two routes share a method and a path;
 *    - the portal (Phase 4, p4-0; auth/decorators.ts PORTAL_GATE): every `/api/portal/auth/*` route is @PortalPublic();
 *      every other `/api/portal/*` route is @PortalApi() (a portal session: never @Public, never @Can, so no staff token
 *      opens it); every `/api/portal-admin/*` route is @PortalStaff() + @Can(portal:manage | portal:access); no portal
 *      gate anywhere else; all on center hosts;
 *    - WhatsApp Business and the inbox (Phase 5, wa-0; auth/decorators.ts WA_GATE): every `/api/whatsapp/*` route is
 *      @WaManage() + @Can(whatsapp:manage) («إلغاء الربط» @WaDisconnect()); every `/api/chat/*` route is @ChatApi()
 *      («حذف المحادثة» @ChatErase()) + @Can(chat:read | chat:reply |
 *      whatsapp:manage) — its reads chat:read but the assignees' list (chat:reply) —, its writes @AllowReadOnly; no WhatsApp gate anywhere else; all on center hosts, never public;
 *      the webhook `/api/public/wa/hook/:key` is the only public WhatsApp route (any host); API.reminders.send /
 *      delivery carry no gate (M2 answers 409 wa_use_link).
 */
import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { describe, expect, it } from 'vitest';
import { CRUD_ACTIONS, PLATFORM_MODELS, PLATFORM_SPECIAL_PERMS } from '@ecms/shared';
import { AppModule } from '../../src/app.module.js';
import { IS_PUBLIC, PERMISSION, ROUTE_KIND, ROUTE_META_PREFIX } from '../../src/auth/decorators.js';
import { apiRoutes, routeKey } from './routes-of.js';

type Ctor = abstract new (...args: never[]) => unknown;

interface Route {
  method: string;
  path: string;
  kind: 'tenant' | 'platform' | 'site' | 'any';
  isPublic: boolean;
  can: string | null;
  /** other `ecms:*` metadata, `key=value` */
  extra: string[];
  handler: string;
}

/** Controllers reachable from a module: its own, then those of its imports (dynamic modules and forwardRef included). */
function controllersOf(root: unknown): Ctor[] {
  const seen = new Set<unknown>();
  const out: Ctor[] = [];
  const visit = (m: unknown): void => {
    if (!m) return;
    const ref = (m as { forwardRef?: () => unknown }).forwardRef;
    if (typeof ref === 'function') return visit(ref());
    const dynamic = typeof m === 'object' && 'module' in (m as object) ? (m as { module: unknown; controllers?: Ctor[]; imports?: unknown[] }) : null;
    const cls = dynamic ? dynamic.module : m;
    if (seen.has(m) || (seen.has(cls) && !dynamic)) return;
    seen.add(m);
    seen.add(cls);
    const own = (Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, cls as object) ?? []) as Ctor[];
    for (const c of [...own, ...(dynamic?.controllers ?? [])]) if (!out.includes(c)) out.push(c);
    const imports = [...((Reflect.getMetadata(MODULE_METADATA.IMPORTS, cls as object) ?? []) as unknown[]), ...(dynamic?.imports ?? [])];
    for (const i of imports) visit(i);
  };
  visit(root);
  return out;
}

const segments = (p: unknown): string[] => (Array.isArray(p) ? p.map(String) : [String(p ?? '')]);
const joinPath = (a: string, b: string): string => '/' + [a, b].map((s) => s.replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');

/** The handler's value of a metadata key, else the controller's (Reflector.getAllAndOverride order). */
function meta<T>(key: string, handler: object, cls: object): T | undefined {
  const h = Reflect.getMetadata(key, handler) as T | undefined;
  return h !== undefined ? h : (Reflect.getMetadata(key, cls) as T | undefined);
}

/** The controller's methods, its own and inherited ones (a base controller's routes are served too), nearest first. */
function methodsOf(cls: Ctor): [string, object][] {
  const out = new Map<string, object>();
  for (let proto = cls.prototype as object | null; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto) as object | null) {
    for (const name of Object.getOwnPropertyNames(proto)) {
      const fn = Object.getOwnPropertyDescriptor(proto, name)?.value as unknown;
      if (name !== 'constructor' && typeof fn === 'function' && !out.has(name)) out.set(name, fn);
    }
  }
  return [...out];
}

function routesOf(cls: Ctor): Route[] {
  const out: Route[] = [];
  const base = segments(Reflect.getMetadata(PATH_METADATA, cls));
  for (const [name, fn] of methodsOf(cls)) {
    const method = Reflect.getMetadata(METHOD_METADATA, fn) as RequestMethod | undefined;
    const sub = Reflect.getMetadata(PATH_METADATA, fn) as unknown;
    if (method === undefined || sub === undefined) continue;
    const keys = new Set([...Reflect.getMetadataKeys(fn), ...Reflect.getMetadataKeys(cls)].filter((k): k is string => typeof k === 'string' && k.startsWith(ROUTE_META_PREFIX)));
    const extra = [...keys].filter((k) => k !== IS_PUBLIC && k !== PERMISSION && k !== ROUTE_KIND).sort()
      .map((k) => `${k.slice(ROUTE_META_PREFIX.length)}=${JSON.stringify(meta(k, fn, cls))}`);
    for (const b of base) {
      for (const s of segments(sub)) {
        out.push({
          method: RequestMethod[method] ?? String(method),
          path: joinPath(b, s),
          kind: meta<'platform' | 'site' | 'any'>(ROUTE_KIND, fn, cls) ?? 'tenant',
          isPublic: meta<boolean>(IS_PUBLIC, fn, cls) === true,
          can: meta<string>(PERMISSION, fn, cls) ?? null,
          extra,
          handler: `${cls.name}.${name}`,
        });
      }
    }
  }
  return out;
}

const routes = controllersOf(AppModule).flatMap(routesOf)
  .sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));

const line = (r: Route): string =>
  [r.method.padEnd(6), r.path, r.kind, ...(r.isPublic ? ['public'] : []), ...(r.can ? [`can=${r.can}`] : []), ...r.extra, r.handler].join('  ');

/** A permission a platform role can be granted: `<platform engine model>:<CRUD action>` or a special one. */
const grantable = (perm: string): boolean => {
  const [model = '', action = ''] = perm.split(':');
  return perm in PLATFORM_SPECIAL_PERMS || (model in PLATFORM_MODELS && (CRUD_ACTIONS as readonly string[]).includes(action));
};

describe('route inventory', () => {
  it('finds the routes (sanity: the scanner reaches the platform console and the engine)', () => {
    expect(routes.length).toBeGreaterThan(50);
    expect(routes.some((r) => r.path === '/api/platform/dashboard' && r.method === 'GET')).toBe(true);
    expect(routes.some((r) => r.path === '/api/m/:model/search' && r.method === 'POST')).toBe(true);
  });

  it('matches the committed snapshot (update with -u after reviewing the change)', async () => {
    const text = `# GENERATED by apps/api/test/auth/route-inventory.spec.ts — review every change, then update with -u.\n${routes.map(line).join('\n')}\n`;
    await expect(text).toMatchFileSnapshot('./route-inventory.snap.txt');
  });

  it('every /api/platform route is @PlatformApi() + @Can(<a platform permission>) and never @Public()', () => {
    const platform = routes.filter((r) => r.path === '/api/platform' || r.path.startsWith('/api/platform/'));
    expect(platform.length).toBeGreaterThan(0);
    const bad = platform.filter((r) => r.kind !== 'platform' || r.isPublic || !r.can || !grantable(r.can)).map(line);
    expect(bad).toEqual([]);
  });

  it('a @PlatformApi() route outside /api/platform is held to the same rule (no role-less console route anywhere)', () => {
    const bad = routes.filter((r) => r.kind === 'platform' && !r.isPublic && (!r.can || !grantable(r.can))).map(line);
    expect(bad).toEqual([]);
  });

  it('no two routes share a method and a path', () => {
    const keys = routes.map((r) => `${r.method} ${r.path}`);
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
  });
});

describe('route inventory: the portal (Phase 4)', () => {
  const all = apiRoutes();
  const under = (prefix: string) => all.filter((r) => r.path === prefix || r.path.startsWith(`${prefix}/`));
  const auth = under('/api/portal/auth');
  // «التعلّم»'s learner and playback routes (Phase 9) have their own rules below (@AllowReadOnly writes, @PortalPlay)
  const isLearn = (r: (typeof all)[number]) => r.path === '/api/portal/learn' || r.path.startsWith('/api/portal/learn/') || /^\/api\/portal\/student\/:[^/]+\/learn(?:\/|$)/.test(r.path);
  const session = under('/api/portal').filter((r) => !auth.includes(r) && !isLearn(r));
  const staff = under('/api/portal-admin');

  it('finds the portal\'s routes (sanity)', () => {
    expect(auth.length).toBeGreaterThanOrEqual(7);
    expect(session.length).toBeGreaterThanOrEqual(15);
    expect(staff.length).toBeGreaterThanOrEqual(12);
  });

  it('/api/portal/auth/* is @PortalPublic(): public, no permission, center hosts', () => {
    expect(auth.filter((r) => r.portal !== 'public' || !r.isPublic || r.can || r.kind !== 'tenant').map(routeKey)).toEqual([]);
  });

  it('every other /api/portal/* route is @PortalApi(): a portal session, never public, never a staff permission', () => {
    expect(session.filter((r) => r.portal !== 'session' || r.isPublic || r.can || r.kind !== 'tenant' || r.access).map(routeKey)).toEqual([]);
  });

  it('/api/portal-admin/* is @PortalStaff() + @Can(portal:manage | portal:access), never public', () => {
    expect(staff.filter((r) => r.portal !== 'staff' || r.isPublic || r.kind !== 'tenant' || !['portal:manage', 'portal:access'].includes(r.can ?? ''))
      .map(routeKey)).toEqual([]);
  });

  it('no portal gate outside those prefixes', () => {
    expect(all.filter((r) => r.portal && !auth.includes(r) && !session.includes(r) && !staff.includes(r) && !isLearn(r)).map(routeKey)).toEqual([]);
  });

  it('only the identity\'s own routes are callable before the privacy notice is accepted', () => {
    expect(session.filter((r) => r.portalNoticeExempt).map(routeKey).sort()).toEqual([
      'DELETE /api/portal/sessions', 'DELETE /api/portal/sessions/:id', 'GET /api/portal/me', 'GET /api/portal/sessions',
      // Phase 8 (P8-A2): «حذف حسابي في البوابة» from the app (PORTAL_APP_PATHS.erase) — before the notice too
      'POST /api/portal/me/erase',
      'POST /api/portal/me/notice',
    ]);
  });
});

describe('route inventory: WhatsApp Business and the inbox (Phase 5)', () => {
  const all = apiRoutes();
  const under = (prefix: string) => all.filter((r) => r.path === prefix || r.path.startsWith(`${prefix}/`));
  const manage = under('/api/whatsapp');
  const chat = under('/api/chat');
  const hook = under('/api/public/wa');

  it('finds the routes (sanity)', () => {
    expect(manage.length).toBe(11);
    expect(chat.length).toBe(12);
    expect(hook.map(routeKey)).toEqual(['GET /api/public/wa/hook/:key', 'POST /api/public/wa/hook/:key']);
  });

  it('/api/whatsapp/* is @WaManage() + @Can(whatsapp:manage), never public, center hosts — «إلغاء الربط» @WaDisconnect()', () => {
    const gate = (r: (typeof all)[number]) => (routeKey(r) === 'DELETE /api/whatsapp/settings' ? 'disconnect' : 'manage');
    expect(manage.filter((r) => r.wa !== gate(r) || r.isPublic || r.kind !== 'tenant' || r.can !== 'whatsapp:manage' || r.portal).map(routeKey)).toEqual([]);
    expect(manage.filter((r) => r.wa === 'disconnect').map(routeKey)).toEqual(['DELETE /api/whatsapp/settings']);
  });

  it('/api/chat/* is @ChatApi() + @Can(chat:read | chat:reply | whatsapp:manage); reads chat:read (the assignees chat:reply), writes open in read_only', () => {
    // «حذف المحادثة» @ChatErase() (available, the inbox on or off: R5 Q2); every other route @ChatApi()
    const gate = (r: (typeof all)[number]) => (routeKey(r) === 'DELETE /api/chat/conversations/:id' ? 'erase' : 'chat');
    expect(chat.filter((r) => r.wa !== gate(r) || r.isPublic || r.kind !== 'tenant' || !['chat:read', 'chat:reply', 'whatsapp:manage'].includes(r.can ?? '') || r.portal)
      .map(routeKey)).toEqual([]);
    // the «إسناد إلى» list is for those who may assign (PATCH: chat:reply)
    expect(chat.filter((r) => r.method === 'GET' && r.can !== 'chat:read').map(routeKey)).toEqual(['GET /api/chat/assignees']);
    expect(chat.find((r) => routeKey(r) === 'GET /api/chat/assignees')?.can).toBe('chat:reply');
    expect(chat.filter((r) => r.method !== 'GET' && r.access !== 'read_only').map(routeKey)).toEqual([]);
    expect(chat.filter((r) => r.can === 'whatsapp:manage').map(routeKey)).toEqual(['DELETE /api/chat/conversations/:id']);
  });

  it('the webhook is public on any host with no gate; no WhatsApp gate outside the two prefixes', () => {
    expect(hook.filter((r) => !r.isPublic || r.kind !== 'any' || r.can || r.wa || r.portal).map(routeKey)).toEqual([]);
    expect(all.filter((r) => r.wa && !manage.includes(r) && !chat.includes(r)).map(routeKey)).toEqual([]);
  });

  it('the one-click send and its statuses: no gate, no class permission (each handler guards itself, like /log)', () => {
    const send = all.filter((r) => ['POST /api/reminders/send', 'GET /api/reminders/delivery'].includes(routeKey(r)));
    expect(send.map((r) => [routeKey(r), r.can, r.wa, r.access])).toEqual([
      ['GET /api/reminders/delivery', null, null, null],
      ['POST /api/reminders/send', null, null, 'read_only'],
    ]);
  });
});

/*
 * «التعلّم» (Phase 9, p9-0; auth/decorators.ts LEARNING_GATE, PortalPlay, WORKER_GATE). Step 0 holds NO learning route:
 * these rules bind every route the work packages add (L-Q raises the sanity counts at integration).
 */
describe('route inventory: «التعلّم» (Phase 9)', () => {
  const all = apiRoutes();
  const under = (prefix: string) => all.filter((r) => r.path === prefix || r.path.startsWith(`${prefix}/`));
  const staff = under('/api/learning');
  const play = under('/api/portal/learn/play');
  const playTicket = play.filter((r) => /\/(?:[^/]+\.m3u8|k\/:[^/]+)$/.test(r.path));
  const learner = [...under('/api/portal/learn').filter((r) => !playTicket.includes(r)), ...all.filter((r) => /^\/api\/portal\/student\/:[^/]+\/learn(?:\/|$)/.test(r.path))];
  const worker = under('/api/worker/v1');
  const STAFF_PERMS = ['learning:teach', 'learning:manage', 'quiz:grade'];
  /** handler-checked permission (an OR @Can cannot express): «بيانات الدخول إلى التعلّم» = learning:manage or portal:access */
  const CREDENTIAL_ROUTES = ['POST /api/learning/students/:id/credential', 'DELETE /api/learning/students/:id/credential'];
  /** handler-checked (p9-int): the quizzes' READ routes a grader needs = learning:teach or quiz:grade (quizReaderScope) */
  const QUIZ_READ_ROUTES = ['GET /api/learning/quizzes', 'GET /api/learning/quizzes/:id', 'GET /api/learning/quizzes/:id/attempts'];
  const HANDLER_CHECKED = [...CREDENTIAL_ROUTES, ...QUIZ_READ_ROUTES];
  /** staff POSTs that only read (open in read_only): the content check, the embed check (Phase 9b); every other staff write is untagged (402 in read_only, D17) */
  const STAFF_READ_POSTS = ['POST /api/learning/content/check', 'POST /api/learning/embeds/check'];
  const isRead = (r: (typeof all)[number]) => r.method === 'GET' || r.method === 'HEAD';

  it('/api/learning/* is @LearningStaff() + @Can(learning:teach | learning:manage | quiz:grade), center hosts, never public', () => {
    expect(staff.filter((r) => r.learning !== 'staff' || r.isPublic || r.kind !== 'tenant' || r.portal || r.wa || r.worker
      || (!HANDLER_CHECKED.includes(routeKey(r)) && !STAFF_PERMS.includes(r.can ?? ''))).map(routeKey)).toEqual([]);
  });

  it('the handler-checked routes carry no @Can; the quizzes\' writes stay learning:teach, the attempt\'s detail and actions quiz:grade', () => {
    const byKey = new Map(staff.map((r) => [routeKey(r), r]));
    for (const k of HANDLER_CHECKED) expect(byKey.get(k)?.can, k).toBeNull();
    // (Q2: the regrade is a grader's write — quiz:grade, LrnRegradeRequest's contract)
    const quizWrites = staff.filter((r) => /^\/api\/learning\/quizzes(\/|$)/.test(r.path) && !isRead(r) && routeKey(r) !== 'POST /api/learning/quizzes/:id/regrade');
    expect(quizWrites.length).toBeGreaterThanOrEqual(5);
    expect(quizWrites.filter((r) => r.can !== 'learning:teach').map(routeKey)).toEqual([]);
    expect(byKey.get('POST /api/learning/quizzes/:id/regrade')?.can).toBe('quiz:grade');
    expect(byKey.get('GET /api/learning/quizzes/:id/print')?.can).toBe('learning:teach');
    const attemptRoutes = staff.filter((r) => /^\/api\/learning\/attempts\//.test(r.path));
    expect(attemptRoutes.map(routeKey).sort()).toEqual(['GET /api/learning/attempts/:id', 'POST /api/learning/attempts/:id/grade', 'POST /api/learning/attempts/:id/reopen', 'POST /api/learning/attempts/:id/void']);
    expect(attemptRoutes.filter((r) => r.can !== 'quiz:grade').map(routeKey)).toEqual([]);
  });

  it('staff learning writes stay untagged (402 in read_only) except the read-only POSTs; GETs carry no tag', () => {
    expect(staff.filter((r) => (isRead(r) ? r.access !== null : (STAFF_READ_POSTS.includes(routeKey(r)) ? r.access !== 'read' : r.access !== null))).map(routeKey)).toEqual([]);
  });

  it('the learner routes are @PortalApi() + @LearningLearner(); their writes @AllowReadOnly() (D17), never a staff permission', () => {
    expect(learner.filter((r) => r.portal !== 'session' || r.learning !== 'learner' || r.isPublic || r.can || r.kind !== 'tenant'
      || (isRead(r) ? r.access !== null : r.access !== 'read_only')).map(routeKey)).toEqual([]);
    // only the identity's own learning routes are callable before the learning privacy addendum
    expect(learner.filter((r) => r.learningNoticeExempt).map(routeKey).filter((k) => !['GET /api/portal/learn/me', 'POST /api/portal/learn/notice'].includes(k))).toEqual([]);
  });

  it('playlists and keys are @PortalPlay() (public, portal gate `play`, GET only); nothing else is', () => {
    expect(playTicket.filter((r) => r.portal !== 'play' || !r.isPublic || r.method !== 'GET' || r.can || r.kind !== 'tenant').map(routeKey)).toEqual([]);
    expect(all.filter((r) => r.portal === 'play' && !playTicket.includes(r)).map(routeKey)).toEqual([]);
  });

  it('/api/worker/v1/* is @PlatformApi() @Public() @WorkerApi() (P2); no learning or worker gate anywhere else', () => {
    expect(worker.filter((r) => !r.worker || !r.isPublic || r.kind !== 'platform' || r.can || r.portal || r.learning).map(routeKey)).toEqual([]);
    expect(all.filter((r) => r.worker && !worker.includes(r)).map(routeKey)).toEqual([]);
    expect(all.filter((r) => r.learning && !staff.includes(r) && !learner.includes(r)).map(routeKey)).toEqual([]);
  });
});

describe('route inventory: the «ECMS Pro» app (Phase 8)', () => {
  // p8-0's rules for the app's routes (docs/PHASE8-APPS-PLAN.md §2.13; docs/CONTRACTS.md «Phase 8 — step 0»). Step 0 ships
  // no app route: each rule binds the work packages that add them (A1 / A2 / A3 / A4).
  const all = apiRoutes();
  const under = (prefix: string) => all.filter((r) => r.path === prefix || r.path.startsWith(`${prefix}/`));
  const staffMobile = under('/api/auth/mobile');
  const portalMobile = under('/api/portal/auth/mobile');
  const findCenter = under('/api/public/app/find-center');
  const version = all.filter((r) => r.path === '/api/public/app/version');
  const myDevices = under('/api/auth/devices');
  const userDevices = all.filter((r) => /^\/api\/users\/:[^/]+\/(?:devices|kiosk-pairing)(?:\/|$)/.test(r.path));
  const portalApp = [...under('/api/portal/notifications'), ...under('/api/portal/push'), ...under('/api/portal/devices/current/push'), ...under('/api/portal/me/erase')];
  /** the sign-ins that refuse versions below app_release.<platform>.min (426 app_update_required) */
  const SIGN_INS = ['/api/auth/mobile/login', '/api/auth/mobile/pair', '/api/portal/auth/mobile/verify', '/api/portal/auth/mobile/link', '/api/portal/auth/mobile/code'];

  it('/api/auth/mobile/* is @Public() @MobileApi(): POST, center hosts, no permission, no other gate', () => {
    expect(staffMobile.filter((r) => !r.mobile || !r.isPublic || r.method !== 'POST' || r.kind !== 'tenant' || r.can || r.portal || r.wa || r.learning || r.worker)
      .map(routeKey)).toEqual([]);
  });

  it('/api/portal/auth/mobile/* is @PortalPublic() @MobileApi(): POST, center hosts, no permission', () => {
    expect(portalMobile.filter((r) => !r.mobile || r.portal !== 'public' || !r.isPublic || r.method !== 'POST' || r.kind !== 'tenant' || r.can || r.learning)
      .map(routeKey)).toEqual([]);
  });

  it('find-center is @SiteApi() @Public() @MobileApi() (POST, the marketing host); the version is @Public() @AnyHost() @SiteSafe() GET without @MobileApi', () => {
    expect(findCenter.filter((r) => !r.mobile || !r.isPublic || r.method !== 'POST' || r.kind !== 'site' || r.can).map(routeKey)).toEqual([]);
    expect(version.filter((r) => r.mobile || !r.isPublic || r.method !== 'GET' || r.kind !== 'any' || !r.siteSafe || r.can).map(routeKey)).toEqual([]);
  });

  it('no @MobileApi anywhere else (the devices, push and notification routes are session routes the web may call too)', () => {
    expect(all.filter((r) => r.mobile && !staffMobile.includes(r) && !portalMobile.includes(r) && !findCenter.includes(r)).map(routeKey)).toEqual([]);
  });

  it('versionGate only on the sign-ins (login, pair, verify, link, code)', () => {
    expect(all.filter((r) => r.mobile?.versionGate && !SIGN_INS.includes(r.path)).map(routeKey)).toEqual([]);
    expect(all.filter((r) => r.mobile && SIGN_INS.includes(r.path) && !r.mobile.versionGate).map(routeKey)).toEqual([]);
  });

  it('«أجهزتي» is a staff session route open in read_only; the user form\'s devices and kiosk pairing are @Can(users:manage)', () => {
    expect(myDevices.filter((r) => r.isPublic || r.kind !== 'tenant' || r.can || r.access !== 'read_only' || r.portal).map(routeKey)).toEqual([]);
    expect(userDevices.filter((r) => r.isPublic || r.kind !== 'tenant' || r.can !== 'users:manage' || r.portal).map(routeKey)).toEqual([]);
  });

  it('the portal\'s app routes are @PortalApi() (no permission); only the self-erase is callable before the privacy notice', () => {
    expect(portalApp.filter((r) => r.portal !== 'session' || r.isPublic || r.can || r.kind !== 'tenant').map(routeKey)).toEqual([]);
    expect(portalApp.filter((r) => r.portalNoticeExempt && r.path !== '/api/portal/me/erase').map(routeKey)).toEqual([]);
  });
});

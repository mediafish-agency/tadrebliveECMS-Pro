import { SetMetadata, applyDecorators } from '@nestjs/common';

/**
 * Every route decorator's metadata key starts with this prefix: the route inventory (test/auth/route-inventory.spec.ts)
 * lists each route with every `ecms:*` key found on its handler or controller, so a new decorator (@ReadOnlySafe,
 * @BillingAccess, @PortalApi…) shows up there without changing the test.
 */
export const ROUTE_META_PREFIX = 'ecms:';

export const IS_PUBLIC = 'ecms:public';
export const PERMISSION = 'ecms:permission';
export const ROUTE_KIND = 'ecms:route-kind';

/** No authentication required. */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Require permission `${model}:${action}` (or any string like 'payment:collect'). Enforced by the global PermissionsGuard. */
export const Can = (modelOrPerm: string, action?: string) => SetMetadata(PERMISSION, action ? `${modelOrPerm}:${action}` : modelOrPerm);
/**
 * Any one of these permissions (the global PermissionsGuard, before the handler's interceptors — e.g. an upload is
 * refused before its body is read). Stored as `a|b` (the route inventory prints it so).
 */
export const CanAny = (...perms: string[]) => SetMetadata(PERMISSION, perms.join('|'));
/**
 * Only on the platform CONSOLE: CONSOLE_HOST once the console has its own host (Phase 7), the platform host before (and
 * during the transition). Default for controllers is tenant hosts only. The matrix: core/tenancy/host.ts routeAnswers().
 */
export const PlatformApi = () => SetMetadata(ROUTE_KIND, 'platform');
/**
 * Phase 7 (docs/PHASE7-PLAN.md §A.2): only on the marketing site's host (PLATFORM_HOST) — the public endpoints its
 * pages and the signup wizard call (signup, leads, the public plans, find-center); never on the console host, never on
 * a center. Always together with @Public(): no route of the marketing origin authenticates a platform user.
 */
export const SiteApi = () => SetMetadata(ROUTE_KIND, 'site');
/**
 * Served on any host (platform, tenant, or public context) — except the marketing host once the console moved (surface
 * `site`), where an @AnyHost route answers only with @SiteSafe().
 */
export const AnyHost = () => SetMetadata(ROUTE_KIND, 'any');
/**
 * Phase 7: an @AnyHost() route that also answers on the marketing host after the console moved (surface `site`): boot,
 * the form token, health, the CSP report, and the draft preview for one release (old share links). Public routes only.
 */
export const SITE_SAFE = 'ecms:site-safe';
export const SiteSafe = () => SetMetadata(SITE_SAFE, true);

/*
 * «اشتراك المركز» access tags (Phase 2, docs/SAAS-DESIGN.md §4.3; p2-0 defines them, B2 enforces them). The center's
 * access mode (`tenants.access`, cached in the TenantRecord) is decided by the subscription service; the global
 * SubscriptionAccessGuard (B2: auth/guards/subscription-access.guard.ts, after JwtAuthGuard, before PermissionsGuard)
 * reads ONE tag per route (the handler's, else the controller's) and only on center hosts — platform and public routes
 * are never gated, and an admin suspension keeps today's 423 in gateTenant. The matrix:
 *
 *   access mode     untagged GET   untagged write   @ReadOnlySafe   @AllowReadOnly   @BillingAccess
 *   full            ✓              ✓                ✓               ✓                ✓
 *   read_only       ✓              402 read_only    ✓               ✓                ✓
 *   billing_only    402 billing    402 billing      402 billing     402 billing      ✓ — the owner (users.is_owner) only;
 *                                                                                    anyone else 402 subscription_billing_only
 *
 * 402 bodies: `subscription_read_only` / `subscription_billing_only` (SAAS_ERROR_CODES). Every tagged route is listed by
 * the route inventory (test/auth/route-inventory.spec.ts: `access="…"`).
 */
export const ACCESS_TAG = 'ecms:access';
/** `read` = @ReadOnlySafe, `read_only` = @AllowReadOnly, `billing` = @BillingAccess */
export type AccessTag = 'read' | 'read_only' | 'billing';

/**
 * A POST (or other non-GET) route that only READS, so it stays open in `read_only`: the engine's search, read_group,
 * name_search and export (`registry/generic.controller.ts`), dashboard and report queries. Never on a write (`bulk`).
 */
export const ReadOnlySafe = () => SetMetadata(ACCESS_TAG, 'read' satisfies AccessTag);
/**
 * A write that stays open in `read_only`: sign-in / refresh / logout / change-password, `settings/me`, marking
 * notifications read, the subscription page's own actions (these are @BillingAccess anyway).
 */
export const AllowReadOnly = () => SetMetadata(ACCESS_TAG, 'read_only' satisfies AccessTag);
/**
 * Open in every access mode, `billing_only` included — for the center OWNER only there: GET /api/subscription, the
 * center billing endpoints (API.saas.subscriptionBilling.*: B1 tags its own controllers), the auth routes the paywall
 * needs (boot, me, refresh, logout) and the export the owner may still run (§4.3 "export only"). Implies @AllowReadOnly.
 */
export const BillingAccess = () => SetMetadata(ACCESS_TAG, 'billing' satisfies AccessTag);

/*
 * «بوابة الطلاب وأولياء الأمور» (Phase 4, p4-0; docs/CONTRACTS.md «Phase 4 (portal) — step 0»). One metadata key, read
 * by the global PortalAuthGuard (portal/portal-auth.guard.ts, after JwtAuthGuard) — the portal's gate:
 *   public   @PortalPublic()  /api/portal/auth/*: no session; the portal must be OPEN for the center (else 404
 *                             portal_disabled). Implies @Public() (JwtAuthGuard skips it).
 *   session  @PortalApi()     every other /api/portal/*: the portal OPEN + a PORTAL Bearer token (audience
 *                             `p:<tenantId>`; a staff token is refused) + an active identity at its token_version + at
 *                             least one linked student NOW (PortalAccessResolver, live) → ctx().portal. JwtAuthGuard
 *                             skips it (it is not @Public: no staff token ever opens it). Data routes also need the
 *                             privacy notice accepted (403 portal_notice_required) unless @PortalApi({ notice: false }).
 *   staff    @PortalStaff()   /api/portal-admin/*: staff routes (the staff token + @Can as usual) that exist only while
 *                             the platform made the portal AVAILABLE to the center (else 404 portal_disabled).
 * The route inventory (test/auth/route-inventory.spec.ts) checks every route under those prefixes carries its gate.
 */
export const PORTAL_GATE = 'ecms:portal';
export const PORTAL_NOTICE = 'ecms:portal-notice';
/** `play` (Phase 9, P2): `@PortalPlay()` — the playlists and keys of a playback session (see below). */
export type PortalGate = 'public' | 'session' | 'staff' | 'play';

/** /api/portal/auth/*: public, only while the portal is open for the center. */
export const PortalPublic = () => applyDecorators(Public(), SetMetadata(PORTAL_GATE, 'public' satisfies PortalGate));
/**
 * Every other /api/portal/*: a portal session (never a staff token). `notice: false` = callable before the privacy
 * notice is accepted (me, the notice itself, sessions, logout of devices).
 */
export const PortalApi = (opts: { notice?: boolean } = {}) =>
  opts.notice === false
    ? applyDecorators(SetMetadata(PORTAL_GATE, 'session' satisfies PortalGate), SetMetadata(PORTAL_NOTICE, false))
    : SetMetadata(PORTAL_GATE, 'session' satisfies PortalGate);
/** /api/portal-admin/*: staff routes that exist only while the portal is available to the center. */
export const PortalStaff = () => SetMetadata(PORTAL_GATE, 'staff' satisfies PortalGate);
/**
 * Phase 9, P2 (docs/PHASE9-LMS-PLAN.md §4.5; INERT in P1: no route carries it): GET /api/portal/learn/play/:sid/{master,
 * <rendition>}.m3u8 and …/k/:group — the portal OPEN, then a valid ticket `t` (HMAC of the session, the path kind and the
 * group) checked by L-V1's PORTAL_PLAY_VERIFIER (portal/contracts.ts; without it every call is 404 learn_not_found). A
 * bearer token is OPTIONAL (an iPhone's native HLS cannot send one); when present it must be the session's identity.
 * Implies @Public() (JwtAuthGuard skips it).
 */
export const PortalPlay = () => applyDecorators(Public(), SetMetadata(PORTAL_GATE, 'play' satisfies PortalGate));

/*
 * «واتساب للأعمال» and «المحادثات» (Phase 5, wa-0; docs/CONTRACTS.md «Phase 5 — step 0 wa-0»). One metadata key, read by
 * the global WaGateGuard (whatsapp/wa-gate.guard.ts, right after PortalAuthGuard) — staff routes (the staff token and
 * @Can as on every route) that exist only while:
 *   manage  @WaManage()  /api/whatsapp/*: the platform made WhatsApp Business AVAILABLE to the center (platform setting
 *                         `whatsapp`), else 404 `wa_unavailable`;
 *   chat    @ChatApi()   /api/chat/*: the inbox is ON — available + the processor notice + enabled + `chat_enabled`
 *                         (it stays on while Meta paused the connection: reading and assigning go on), else 404
 *                         `chat_disabled`;
 *   two handler-level exceptions (the final follow-up):
 *   disconnect @WaDisconnect()  DELETE /api/whatsapp/settings «إلغاء الربط»: available, OR a center the platform no
 *                         longer lists that still holds a connection (a wa_routes row or saved credentials) — it can free
 *                         its number; a center never connected answers 404 `wa_unavailable` as before;
 *   erase   @ChatErase() DELETE /api/chat/conversations/:id «حذف المحادثة»: available (the inbox need not be on —
 *                         erasure stays possible after «المحادثات» was switched off), else 404 `chat_disabled` (R5 Q2).
 * The route inventory (test/auth/route-inventory.spec.ts) checks every route under those prefixes carries its gate. The
 * public webhook (/api/public/wa/hook/*) and API.reminders.send / delivery carry none (M2 answers 409 wa_use_link).
 */
export const WA_GATE = 'ecms:wa';
export type WaGate = 'manage' | 'chat' | 'disconnect' | 'erase';
/** /api/whatsapp/*: only while the platform made WhatsApp Business available to the center. */
export const WaManage = () => SetMetadata(WA_GATE, 'manage' satisfies WaGate);
/** /api/chat/*: only while the center's inbox is on. */
export const ChatApi = () => SetMetadata(WA_GATE, 'chat' satisfies WaGate);
/** DELETE /api/whatsapp/settings: available, or un-listed while still connected (see above). */
export const WaDisconnect = () => SetMetadata(WA_GATE, 'disconnect' satisfies WaGate);
/** DELETE /api/chat/conversations/:id: available, the inbox on or off (see above). */
export const ChatErase = () => SetMetadata(WA_GATE, 'erase' satisfies WaGate);

/*
 * «التعلّم» (Phase 9, p9-0; docs/CONTRACTS.md «Phase 9 — step 0»). One metadata key, read by the global
 * LearningGateGuard (learning/learning-gate.guard.ts, right after WaGateGuard):
 *   staff    @LearningStaff()    /api/learning/*: staff routes (the staff token and @Can as on every route) that exist
 *                                only while the platform made learning AVAILABLE to the center (platform setting
 *                                `learning`), else 404 `learn_disabled`;
 *   learner  @LearningLearner()  /api/portal/learn/* and /api/portal/student/:id/learn/*: together with @PortalApi() —
 *                                learning OPEN for the center (available + lrn_settings.enabled; the portal's own gate
 *                                ran first), else 404 `learn_disabled`; then — unless @LearningLearner({notice: false})
 *                                — the identity accepted the current LEARNING_PRIVACY_NOTICE, else 403
 *                                `learn_notice_required`. Learner WRITES are also @AllowReadOnly() (D17).
 * The route inventory (test/auth/route-inventory.spec.ts) checks every route under those prefixes carries its gate.
 */
export const LEARNING_GATE = 'ecms:learning';
export const LEARNING_NOTICE = 'ecms:learning-notice';
export type LearningGate = 'staff' | 'learner';
/** /api/learning/*: only while the platform made learning available to the center. */
export const LearningStaff = () => SetMetadata(LEARNING_GATE, 'staff' satisfies LearningGate);
/** The learner routes (with @PortalApi()): learning open + the learning privacy addendum (`notice: false`: me, notice). */
export const LearningLearner = (opts: { notice?: boolean } = {}) =>
  opts.notice === false
    ? applyDecorators(SetMetadata(LEARNING_GATE, 'learner' satisfies LearningGate), SetMetadata(LEARNING_NOTICE, false))
    : SetMetadata(LEARNING_GATE, 'learner' satisfies LearningGate);

/**
 * Phase 9, P2 (INERT in P1): the transcoding worker's routes /api/worker/v1/* — always with @PlatformApi() (the console
 * host only) and @Public() (no staff token). The global WorkerAuthGuard (learning/worker-auth.guard.ts) checks the
 * bearer against LEARN_WORKER_TOKEN_SHA256 (401 worker_unauthorized; refused outright while it is unset), the optional
 * LEARN_WORKER_ALLOWED_IPS, and `X-ECMS-Worker: <id>/<semver>` (426 worker_protocol for another major).
 */
export const WORKER_GATE = 'ecms:worker';
export const WorkerApi = () => SetMetadata(WORKER_GATE, true);

/*
 * «ECMS Pro» app (Phase 8, p8-0; docs/CONTRACTS.md «Phase 8 — step 0»; docs/PHASE8-APPS-PLAN.md §2.6). One metadata key,
 * read by the global MobileGateGuard (auth/guards/mobile-gate.guard.ts, right after the throttler, BEFORE JwtAuthGuard).
 * On the app's own endpoints — `/api/auth/mobile/*` (with @Public), `/api/portal/auth/mobile/*` (with @PortalPublic) and
 * the marketing host's `/api/public/app/find-center/*` (with @SiteApi @Public):
 *   1. the platform setting `apps.mobile` lists the center (on a platform host: lists ANY center), else 404
 *      `mobile_disabled` — step 0 ships this step, so every @MobileApi route is closed while the app is OFF;
 *   2. X-ECMS-Client parses (MOBILE_CLIENT_RE), else 400 `mobile_client_required`;
 *   3. Origin is absent or one of MOBILE_APP_ORIGINS (+ MOBILE_DEV_ORIGINS outside production), else 403 `bad_origin`;
 *   4. on login, verify, link, code and pair (`@MobileApi({ versionGate: true })`): the version is not below
 *      `app_release.<platform>.min`, else 426 `app_update_required`.
 * Steps 2–4 are P8-A1's (the same file). The device routes, push and the portal's notifications are NOT @MobileApi (the
 * web calls some of them too): a route only an APP token may call checks the token's audience in its handler.
 * The route inventory (test/auth/route-inventory.spec.ts «ECMS Pro app (Phase 8)») checks where the key is.
 */
export const MOBILE_GATE = 'ecms:mobile';
export interface MobileGateOptions {
  /** step 4: refuse versions below `app_release.<platform>.min` (426 app_update_required) — sign-in routes only */
  versionGate?: boolean;
}
/** The app's own endpoints: closed (404 mobile_disabled) unless the platform lists the center in `apps.mobile`. */
export const MobileApi = (opts: MobileGateOptions = {}) => SetMetadata(MOBILE_GATE, { versionGate: opts.versionGate === true } satisfies Required<MobileGateOptions>);

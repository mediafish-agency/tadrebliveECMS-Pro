/**
 * «اشتراك المركز»: every center route has an access decision (docs/SAAS-DESIGN.md §4.3; the tags in auth/decorators.ts,
 * enforced by SubscriptionAccessGuard). A GET is a read (open in read_only, closed in billing_only) unless tagged
 * @BillingAccess. A write — any other method — is either tagged or listed below as a write that read_only refuses on
 * purpose: a new non-GET center route with neither FAILS here until someone decides. Platform and @Public() routes are
 * never gated and need no decision.
 *
 * To decide for a new write route:
 *  - it only reads (a search, a report, a dry run that saves nothing) → @ReadOnlySafe();
 *  - it is the user's own state, not the center's data (preferences, inbox) → @AllowReadOnly();
 *  - the owner of a locked center needs it to pay (or export) → @BillingAccess() (B1 / B3 tag their own);
 *  - anything else that changes the center → add it to WRITES_REFUSED_IN_READ_ONLY with its reason.
 */
import { describe, expect, it } from 'vitest';
import { apiRoutes, routeKey, type ScannedRoute } from './routes-of.js';

/** The untagged writes: 402 `subscription_read_only` in read_only, 402 `subscription_billing_only` in billing_only. */
const WRITES_REFUSED_IN_READ_ONLY: Record<string, string> = {
  // «أجهزة الكمبيوتر» (D1): no new PC until the subscription is back
  'POST /api/pcs/approvals': 'a new PC waits for the subscription',
  'DELETE /api/pcs/approvals/:id': 'a code to cancel only exists while the center is live',
  'POST /api/announcements': 'sends an announcement to the staff',
  'POST /api/center-reset/code': 'the owner\'s «إعادة تهيئة بيانات المركز»: its one-time code (center-wipe.ts)',
  'POST /api/center-reset/confirm': 'the owner\'s «إعادة تهيئة بيانات المركز»: wipes the center (center-wipe.ts)',
  'POST /api/exams': 'creates an exam',
  'DELETE /api/exams/:id/publish': 'unpublishes results',
  'POST /api/exams/:id/publish': 'publishes results',
  'PUT /api/exams/:id/results': 'records marks',
  'POST /api/groups/:id/enroll': 'enrolls students',
  'POST /api/groups/:id/sessions/generate': 'generates sessions',
  'POST /api/import/:jobId/commit': 'imports records',
  'POST /api/import/:jobId/sheet': 'an import step (the upload is refused first)',
  'POST /api/import/:jobId/validate': 'an import step (the upload is refused first)',
  // «الحسابات» ACC-1 (docs/ACCOUNTING.md): every document, the chart, the settings, the go-live and the journal change the
  // books — refused in read_only (closing a shift and running the reconciliation are @AllowReadOnly: lead decision)
  'POST /api/acc/:kind/:id/void': 'voids an expense / other income / transfer (posts its reversal)',
  'POST /api/acc/accounts': 'adds an account to the chart',
  'PATCH /api/acc/accounts/:id': 'edits an account of the chart',
  'DELETE /api/acc/accounts/:id': 'deletes an account of the chart',
  'POST /api/acc/accounts/:id/archive': 'archives / restores an account',
  'POST /api/acc/attachments': 'stores an expense\'s or a bill\'s photo',
  'POST /api/acc/expense/:id/approve': 'approves an expense (posts it)',
  'POST /api/acc/expenses': 'records an expense (cash out)',
  'POST /api/acc/go-live': 'the go-live step (posts the treasuries\' balances)',
  'POST /api/acc/income': 'records other income',
  'POST /api/acc/journals': 'posts a manual journal',
  'POST /api/acc/journals/:id/reverse': 'reverses a manual journal',
  'PUT /api/acc/settings': 'the accounting settings',
  'POST /api/acc/shifts': 'opens a cash shift (takes new cash)',
  'POST /api/acc/transfers': 'cash in / out / a transfer between treasuries',
  // «الحسابات» ACC-2 (docs/ACCOUNTING.md §16–§19): vendor documents, the period lock and the opening balances change the books
  'POST /api/acc/vendor-bills': 'records a vendor bill (posts to the ledger)',
  'POST /api/acc/vendor-bills/:id/void': 'voids a vendor bill (posts its reversal)',
  'POST /api/acc/vendor-payments': 'records a vendor payment (cash out of a treasury)',
  'POST /api/acc/vendor-payments/:id/void': 'voids a vendor payment (posts its reversal)',
  'POST /api/acc/vendors/:id/allocate': 'applies a vendor\'s advances to its bills',
  'POST /api/acc/period-lock': 'moves the accounting lock date',
  'POST /api/acc/opening': 'posts opening balances',
  // the center's website: its logo icons and a media thumbnail are the site's content
  'PUT /api/website/logo-icons': 'replaces the website\'s logo icons',
  'POST /api/website/media/:id/thumb': 'sets a website media item\'s thumbnail',
  // «الكتب والمذكرات» (inventory.ts): every stock or money movement is the center's data
  'POST /api/inventory/checkout': 'a book sale / hand-over at the reception (takes money like a collection)',
  'POST /api/inventory/orders': 'a pre-order (reserves stock)',
  'POST /api/inventory/orders/:id/deliver': 'delivers a pre-order (takes money)',
  'POST /api/inventory/orders/:id/cancel': 'cancels a pre-order',
  'POST /api/inventory/orders/:id/return': 'a book return (stock and credit)',
  'POST /api/inventory/receipts': 'a goods receipt',
  'POST /api/inventory/adjustments': 'a stock adjustment',
  'POST /api/inventory/counts': 'opens a stock count',
  'PUT /api/inventory/counts/:id': 'records counted quantities',
  'POST /api/inventory/counts/:id/post': 'posts a stock count',
  'POST /api/inventory/counts/:id/cancel': 'cancels a stock count',
  'POST /api/kiosk/check-in': 'self check-in (§4.3: «check-in blocked»)',
  'PUT /api/lms/mappings': 'LMS course mappings',
  'PUT /api/lms/settings': 'LMS settings',
  'POST /api/lms/settings/test': 'records the test result and un-pauses the sync',
  'PUT /api/lms/students/:id/account': "a student's LMS account",
  'POST /api/lms/subscriptions/:id/retry': 'an LMS sync action',
  'POST /api/lms/subscriptions/:id/skip': 'an LMS sync action',
  'POST /api/lms/subscriptions/retry': 'an LMS sync action',
  'POST /api/m/:model': 'engine create',
  'DELETE /api/m/:model/:id': 'engine delete',
  'PATCH /api/m/:model/:id': 'engine update',
  'POST /api/m/:model/bulk': 'engine bulk (§4.3: a write)',
  'POST /api/m/:model/import': 'the import upload',
  'POST /api/payments': 'collection, also the reception screen (§4.3: «collection blocked»)',
  'POST /api/payments/:id/void': 'voids a payment',
  'POST /api/refunds': 'a refund',
  'POST /api/refunds/:id/void': 'voids a refund',
  'PUT /api/sessions/:sessionId/attendance': 'attendance',
  'DELETE /api/sessions/:sessionId/attendance/:studentId': 'attendance',
  'PATCH /api/sessions/:sessionId/attendance/:studentId/marks': 'session marks',
  'POST /api/sessions/:sessionId/check-in': 'attendance check-in',
  'PATCH /api/sessions/:sessionId/lesson': "the session's lesson",
  'PATCH /api/settings/center': 'center settings',
  'DELETE /api/settings/center/logo': 'center settings',
  'PUT /api/settings/center/logo': 'center settings',
  'POST /api/settings/domains': 'center domains',
  'DELETE /api/settings/domains/:id': 'center domains',
  'POST /api/settings/domains/:id/verify': 'center domains',
  'POST /api/students/:studentId/plans': 'assigns a payment plan',
  'POST /api/students/:studentId/results-link': 'a new results link',
  'POST /api/users': 'users',
  'POST /api/users/:id/password': 'users',
  'PUT /api/users/:id/roles': 'users',
  // «ECMS Pro» (Phase 8, P8-A1): a kiosk pairing code GIVES a tablet access — closed while read_only
  'POST /api/users/:id/kiosk-pairing': 'a kiosk pairing (a new device)',
  // «الصورة الشخصية»: a new photo is new storage — it waits for the subscription (removing one and the consent stay open)
  'PUT /api/me/avatar': 'a new photo (storage)',
  'PUT /api/users/:id/avatar': 'a new photo (storage)',
  // «الموقع الإلكتروني» (Phase 3, p3-0's skeleton, A5's bodies): the builder is closed while the center is read_only
  'PUT /api/website/settings': 'website settings',
  'POST /api/website/publish': 'publishes the website',
  'POST /api/website/starter': 'writes the starter drafts',
  'POST /api/website/pages': 'a website page',
  'DELETE /api/website/pages/:id': 'a website page',
  'PUT /api/website/pages/:id/draft': 'a website page draft',
  'POST /api/website/pages/:id/publish': 'publishes a website page',
  'POST /api/website/pages/:id/versions/:versionNo/restore': 'restores a website page version',
  'POST /api/website/pages/:id/preview-token': 'the builder (a preview of a draft nobody may edit)',
  'POST /api/website/pages/:id/share-link': 'the builder (a preview of a draft nobody may edit)',
  'POST /api/website/media': 'website media',
  'POST /api/website/media/youtube-poster': 'website media',
  'PATCH /api/website/media/:id': 'website media',
  'DELETE /api/website/media/:id': 'website media',
  'PUT /api/website/teachers/:id': "a teacher's public profile",
  'PUT /api/website/groups/:id': "a group's public page",
  // «بوابة الطلاب وأولياء الأمور» (Phase 4, p4-0's skeletons; A6 / A7 bodies): what GIVES access is closed while the
  // center is read_only (what takes it away is @AllowReadOnly below: review R2). The guardians' own routes
  // (/api/portal/**) are not staff routes: the portal gate (PortalAuthGuard) decides them — open in read_only, closed
  // (404 portal_disabled) in billing_only.
  'POST /api/portal-admin/settings/accept-notice': 'the processor notice',
  'POST /api/portal-admin/contacts': 'a second guardian',
  'DELETE /api/portal-admin/blocks/:id': 'a portal block',
  'POST /api/portal-admin/links': 'a portal login link',
  // «واتساب للأعمال» (Phase 5, wa-0's skeletons; M1's bodies): what connects or asks Meta for something new is closed while
  // the center is read_only (what only takes away or mirrors Meta is @AllowReadOnly below; sends and the inbox stay open)
  'POST /api/whatsapp/settings/accept-notice': 'the processor notice',
  'POST /api/whatsapp/settings/register': 'registers the number on the Cloud API',
  'POST /api/whatsapp/settings/test': 'records the test result and un-pauses',
  'POST /api/whatsapp/settings/webhook': 'subscribes the app and the WABA',
  'POST /api/whatsapp/templates/submit': 'submits templates to Meta',
};

/**
 * Routes on any host that refuse a center host by themselves: A4's two-step verification of the platform staff
 * (`API.auth.totp.*`, 403 totp_platform_only on a center host). They need no access decision; listed ahead of A4's
 * merge (a missing one is fine).
 */
const NOT_CENTER_ROUTES = new Set([
  'POST /api/auth/totp/setup', 'POST /api/auth/totp/confirm', 'POST /api/auth/totp/disable', 'POST /api/auth/totp/recovery-codes',
]);

/** Writes that only read: open in read_only (B2's tags; B1 / B3 / A4 own /api/subscription* and /api/auth/*). */
const READ_ONLY_SAFE = [
  'POST /api/lms/students/:id/lookup',
  'POST /api/m/:model/name_search',
  'POST /api/m/:model/read_group',
  'POST /api/m/:model/search',
  'POST /api/plans/preview',
  'POST /api/refunds/preview',
];

/**
 * The user's own state: open in read_only. And the portal's writes that only take access AWAY (review R2: the guardians
 * keep reading in read_only, so the center keeps every way to stop them — PUT settings saves only a narrowing there).
 */
const ALLOW_READ_ONLY = [
  // «أجهزة الكمبيوتر» (D1): a center whose subscription lapsed can still take a PC back
  'POST /api/pcs/:id/revoke',
  // the desktop's offline work: who works a PC stays the center's to say, and a review only settles what already happened at the desk
  'PUT /api/pcs/pin',
  'PUT /api/pcs/staff/:id/pin',
  'DELETE /api/pcs/staff/:id/pin',
  'POST /api/pcs/offline/review/:id/resolve',
  // «الحسابات» (lead decision): closing a counted drawer and running the reconciliation (a check) never wait for the subscription
  'POST /api/acc/shifts/:id/close',
  'POST /api/acc/reconcile',
  // Phase 5: the one-click send (the message goes out, like /log records it), the inbox's writes (a read_only center keeps
  // talking to its guardians), and the WhatsApp settings' narrowing (PUT saves only a narrowing in read_only: M1),
  // disconnecting, a new hook key, the templates' status mirror, deleting a conversation
  'POST /api/reminders/send',
  'POST /api/chat/conversations/:id/messages',
  'POST /api/chat/conversations/:id/media',
  'PATCH /api/chat/conversations/:id',
  'POST /api/chat/conversations/:id/read',
  'POST /api/chat/start',
  'DELETE /api/chat/conversations/:id',
  'PUT /api/whatsapp/settings',
  'DELETE /api/whatsapp/settings',
  'POST /api/whatsapp/settings/rotate-hook',
  'POST /api/whatsapp/templates/sync',
  // «ECMS Pro» (Phase 8, P8-A1): the user form's «الأجهزة» — ending a device or a session, cancelling a pairing only
  // takes access away (the staff's own «أجهزتي», /api/auth/devices*, is the auth routes' decision)
  'DELETE /api/users/:id/devices',
  'DELETE /api/users/:id/devices/:deviceId',
  'DELETE /api/users/:id/kiosk-pairing',
  // «الصورة الشخصية»: the own name and the portal consent, and taking a photo down (the user's own or an admin's) — a photo
  // must always be removable, and the consent always withdrawable
  'PATCH /api/me/profile',
  'DELETE /api/me/avatar',
  'DELETE /api/users/:id/avatar',
  'PUT /api/users/:id/avatar/consent',
  'DELETE /api/portal-admin/contacts/:id',
  'POST /api/portal-admin/blocks',
  'POST /api/portal-admin/erase',
  'DELETE /api/portal-admin/sessions',
  'DELETE /api/portal-admin/sessions/:identityId',
  'PUT /api/portal-admin/settings',
  'DELETE /api/notifications/:id',
  'POST /api/notifications/:id/read',
  'POST /api/notifications/read-all',
  'POST /api/onboarding/cards-printed',
  'POST /api/onboarding/dismiss',
  'POST /api/reminders/log',
  'PATCH /api/settings/me',
];

const routes = apiRoutes();
/** Routes the gate looks at: center (or any) host, signed in staff (a portal session route is the portal gate's). */
const gated = routes.filter((r) => r.kind !== 'platform' && !r.isPublic && r.portal !== 'session');
const isRead = (r: ScannedRoute): boolean => r.method === 'GET' || r.method === 'HEAD';
/** «التعلّم»'s staff routes (Phase 9): their access tags are route-inventory.spec.ts «التعلّم»'s rule. */
const isLearningStaff = (r: ScannedRoute): boolean => r.path === '/api/learning' || r.path.startsWith('/api/learning/');
/** The paths whose tags belong to other work packages (auth: p2-0 / A4; subscription: B1 / B3). */
const othersOwn = (r: ScannedRoute): boolean => r.path.startsWith('/api/auth/') || r.path === '/api/subscription' || r.path.startsWith('/api/subscription/');

describe('access decisions («اشتراك المركز»)', () => {
  it('finds the center routes (sanity)', () => {
    expect(gated.length).toBeGreaterThan(80);
    expect(gated.some((r) => routeKey(r) === 'POST /api/m/:model/search')).toBe(true);
  });

  it('«التعلّم»\'s quiz READ routes (p9-int: learning:teach or quiz:grade, handler-checked) are plain reads, the quiz writes untagged writes', () => {
    const byKey = new Map(gated.map((r) => [routeKey(r), r]));
    for (const k of ['GET /api/learning/quizzes', 'GET /api/learning/quizzes/:id', 'GET /api/learning/quizzes/:id/attempts']) {
      expect(byKey.get(k), k).toMatchObject({ access: null, can: null, learning: 'staff' });
    }
    for (const k of ['POST /api/learning/quizzes', 'PATCH /api/learning/quizzes/:id', 'POST /api/learning/quizzes/:id/publish', 'POST /api/learning/quizzes/:id/close', 'PUT /api/learning/quizzes/:id/exams']) {
      expect(byKey.get(k), k).toMatchObject({ access: null, can: 'learning:teach' });
    }
  });

  it('every non-GET center route is tagged or listed as a write refused in read_only', () => {
    // «التعلّم»'s staff writes (Phase 9, /api/learning/*) are decided by their prefix — untagged = refused in read_only
    // (D17: new content waits for the subscription) — and checked by route-inventory.spec.ts «التعلّم»
    const undecided = gated.filter((r) => !isRead(r) && !r.access && !(routeKey(r) in WRITES_REFUSED_IN_READ_ONLY) && !NOT_CENTER_ROUTES.has(routeKey(r)) && !isLearningStaff(r));
    expect(undecided.map((r) => `${routeKey(r)}  ${r.handler}`)).toEqual([]);
  });

  it('the list holds only existing, untagged, gated writes (no stale entry)', () => {
    const byKey = new Map(gated.map((r) => [routeKey(r), r]));
    const stale = Object.keys(WRITES_REFUSED_IN_READ_ONLY).filter((k) => {
      const r = byKey.get(k);
      return !r || isRead(r) || r.access !== null;
    });
    expect(stale).toEqual([]);
  });

  it('@ReadOnlySafe and @AllowReadOnly sit exactly where decided (outside the auth and subscription routes)', () => {
    const tagged = (tag: string) => gated.filter((r) => r.access === tag && !othersOwn(r) && !isLearningStaff(r)).map(routeKey).sort();
    expect(tagged('read')).toEqual([...READ_ONLY_SAFE].sort());
    expect(tagged('read_only')).toEqual([...ALLOW_READ_ONLY].sort());
  });

  it('@BillingAccess (open to a locked center\'s owner) only on the auth and subscription routes and the engine export', () => {
    const billing = gated.filter((r) => r.access === 'billing' && !othersOwn(r)).map(routeKey);
    expect(billing).toEqual(['POST /api/m/:model/export']);
    // the paywall's own routes (p2-0 / B1)
    const keys = new Set(gated.filter((r) => r.access === 'billing').map(routeKey));
    for (const k of ['GET /api/auth/me', 'GET /api/subscription', 'GET /api/subscription/billing']) expect(keys.has(k), k).toBe(true);
  });

  it('the engine: search / read_group / name_search read, export is billing, bulk / create / update / delete are writes', () => {
    const tag = (k: string) => gated.find((r) => routeKey(r) === k)?.access;
    expect(tag('POST /api/m/:model/search')).toBe('read');
    expect(tag('POST /api/m/:model/read_group')).toBe('read');
    expect(tag('POST /api/m/:model/name_search')).toBe('read');
    expect(tag('POST /api/m/:model/export')).toBe('billing');
    for (const k of ['POST /api/m/:model/bulk', 'POST /api/m/:model', 'PATCH /api/m/:model/:id', 'DELETE /api/m/:model/:id']) expect(tag(k), k).toBeNull();
  });

  it('POS collection and kiosk check-in are untagged writes (refused in read_only and billing_only)', () => {
    for (const k of ['POST /api/payments', 'POST /api/kiosk/check-in']) {
      const r = gated.find((x) => routeKey(x) === k);
      expect(r, k).toBeDefined();
      expect(r!.access, k).toBeNull();
    }
  });

  it('the public pages stay public: /r and /s tokens, boot, sign-in, refresh, logout, the logo', () => {
    const pub = new Set(routes.filter((r) => r.isPublic).map(routeKey));
    for (const k of [
      'GET /api/public/receipts/:token', 'GET /api/public/results/:token', 'GET /api/boot', 'POST /api/auth/login',
      'POST /api/auth/refresh', 'POST /api/auth/logout', 'GET /api/public/center-logo',
    ]) expect(pub.has(k), k).toBe(true);
  });
});

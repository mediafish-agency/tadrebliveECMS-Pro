/**
 * The API's HTTP routes with their access metadata, read from the Nest metadata of the controllers AppModule reaches
 * (no app is started, no database is needed) — the same walk as route-inventory.spec.ts, for specs that check a rule
 * over every route (access-decisions.spec.ts).
 */
import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { AppModule } from '../../src/app.module.js';
import {
  ACCESS_TAG, IS_PUBLIC, LEARNING_GATE, LEARNING_NOTICE, MOBILE_GATE, PERMISSION, PORTAL_GATE, PORTAL_NOTICE, ROUTE_KIND, SITE_SAFE, WA_GATE, WORKER_GATE,
  type AccessTag, type LearningGate, type MobileGateOptions, type PortalGate, type WaGate,
} from '../../src/auth/decorators.js';
import type { RouteKind } from '../../src/core/tenancy/host.js';

type Ctor = abstract new (...args: never[]) => unknown;

export interface ScannedRoute {
  method: string;
  path: string;
  kind: RouteKind;
  /** @SiteSafe() (Phase 7): an @AnyHost() route that also answers on the marketing host after the console moved */
  siteSafe: boolean;
  isPublic: boolean;
  can: string | null;
  access: AccessTag | null;
  /** the portal's gate (Phase 4): public | session | staff, null elsewhere */
  portal: PortalGate | null;
  /** @PortalApi({notice: false}): callable before the privacy notice is accepted */
  portalNoticeExempt: boolean;
  /** the WhatsApp gate (Phase 5): manage | chat, null elsewhere */
  wa: WaGate | null;
  /** the learning gate (Phase 9): staff | learner, null elsewhere */
  learning: LearningGate | null;
  /** @LearningLearner({notice: false}): callable before the learning privacy addendum is accepted */
  learningNoticeExempt: boolean;
  /** @WorkerApi() (Phase 9, P2) */
  worker: boolean;
  /** @MobileApi() (Phase 8): the app's own endpoints; `versionGate` on the sign-ins — null elsewhere */
  mobile: Required<MobileGateOptions> | null;
  handler: string;
}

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

function routesOf(cls: Ctor): ScannedRoute[] {
  const out: ScannedRoute[] = [];
  for (const [name, fn] of methodsOf(cls)) {
    const method = Reflect.getMetadata(METHOD_METADATA, fn) as RequestMethod | undefined;
    const sub = Reflect.getMetadata(PATH_METADATA, fn) as unknown;
    if (method === undefined || sub === undefined) continue;
    for (const b of segments(Reflect.getMetadata(PATH_METADATA, cls))) {
      for (const s of segments(sub)) {
        out.push({
          method: RequestMethod[method] ?? String(method),
          path: joinPath(b, s),
          kind: meta<RouteKind>(ROUTE_KIND, fn, cls) ?? 'tenant',
          siteSafe: meta<boolean>(SITE_SAFE, fn, cls) === true,
          isPublic: meta<boolean>(IS_PUBLIC, fn, cls) === true,
          can: meta<string>(PERMISSION, fn, cls) ?? null,
          access: meta<AccessTag>(ACCESS_TAG, fn, cls) ?? null,
          portal: meta<PortalGate>(PORTAL_GATE, fn, cls) ?? null,
          portalNoticeExempt: meta<boolean>(PORTAL_NOTICE, fn, cls) === false,
          wa: meta<WaGate>(WA_GATE, fn, cls) ?? null,
          learning: meta<LearningGate>(LEARNING_GATE, fn, cls) ?? null,
          learningNoticeExempt: meta<boolean>(LEARNING_NOTICE, fn, cls) === false,
          worker: meta<boolean>(WORKER_GATE, fn, cls) === true,
          mobile: meta<Required<MobileGateOptions>>(MOBILE_GATE, fn, cls) ?? null,
          handler: `${cls.name}.${name}`,
        });
      }
    }
  }
  return out;
}

/** Every route of the API, sorted by path then method. */
export function apiRoutes(): ScannedRoute[] {
  return controllersOf(AppModule).flatMap(routesOf).sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

export const routeKey = (r: Pick<ScannedRoute, 'method' | 'path'>): string => `${r.method} ${r.path}`;

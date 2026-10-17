/**
 * The ad networks' fakes of tracking.int.spec.ts, started BEFORE the harness (import this module first): the relay
 * reads GA4_MP_URL / TIKTOK_EVENTS_URL / WA_GRAPH_URL once, at its first env() call. Center databases of this spec are
 * `ecms_t_p7b_…` (P7-B's throw-away names).
 */
import { startFakeAds } from '../fakes/fake-ads.js';
import { startFakeMetaGraph } from '../fakes/fake-meta-graph.js';

export const ads = await startFakeAds(0);
export const meta = await startFakeMetaGraph(0);
process.env.GA4_MP_URL = `${ads.url}/mp/collect`;
process.env.TIKTOK_EVENTS_URL = `${ads.url}/open_api/v1.3/event/track/`;
process.env.WA_GRAPH_URL = meta.url;
process.env.TENANT_DB_PREFIX = 'ecms_t_p7b_';

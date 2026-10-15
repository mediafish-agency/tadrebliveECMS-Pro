/**
 * OWNER: S1 (storage + CDN). The `spaces` ObjectStore (object-store.ts): DigitalOcean Spaces over its S3 API, signed with
 * aws4fetch (SigV4; no SDK), `MEDIA_S3_{ENDPOINT,REGION,BUCKET,KEY,SECRET}`.
 *   public  → bucket key `files/<key>`, `x-amz-acl: public-read`, Cache-Control PUBLIC_CACHE_CONTROL, Content-MD5;
 *   private → bucket key `private/<key>`, private ACL (the CDN answers 403), read back only by the API.
 * Uploads in parallel ≤ 4 (the callers); a failure throws (the caller answers 503 media_storage_unavailable; rows are
 * written only after the PUTs). HEAD for exists checks (cms/center/snapshot.ts logoFileUrl, with an LRU), DELETE best
 * effort. Tested against test/fakes/fake-s3.ts.
 *
 * wa-0's stub: MEDIA_STORAGE=spaces is refused until S1 lands (the default `local` never reaches it).
 */
import type { MediaVisibility, ObjectStore } from './object-store.js';

export function createSpacesStore(visibility: MediaVisibility): ObjectStore {
  throw new Error(`MEDIA_STORAGE=spaces: the Spaces store (${visibility}) is not implemented yet (S1)`);
}

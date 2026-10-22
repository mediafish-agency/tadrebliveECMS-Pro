/**
 * The fake learning bucket + CDN for the video specs (L-V1; test/fakes/fake-s3.ts): the learning store (L-A3's uploads)
 * and the video store (the worker's URLs, the playlists' CDN) both on it. No fixture import here: a spec on another
 * world (access-world.ts) imports it without its database settings moving.
 */
import { SpacesLearnStore, setLearnStoreForTests } from '../../src/core/storage/learn-store.js';
import { setVideoStoreForTests } from '../../src/learning/video/video-store.js';
import { startFakeS3, type FakeS3Servers } from '../fakes/fake-s3.js';

export const LEARN_BUCKET = 'ecms-learn';

/** The fake bucket + CDN as the learning store (uploads) and the video store (the worker's URLs, the playlists). */
export async function startVideoBucket(): Promise<FakeS3Servers> {
  const s3 = await startFakeS3(0, 0);
  s3.fake.env.bucket = LEARN_BUCKET;
  const bucket = { endpoint: s3.endpoint, region: s3.fake.env.region, bucket: LEARN_BUCKET, key: s3.fake.env.key, secret: s3.fake.env.secret };
  setLearnStoreForTests(new SpacesLearnStore(bucket));
  setVideoStoreForTests({ bucket, cdnBase: s3.cdnBase });
  return s3;
}

export function stopVideoBucket(): void {
  setLearnStoreForTests(null);
  setVideoStoreForTests(undefined);
}

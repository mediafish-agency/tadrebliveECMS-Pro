/**
 * The website's teachers and courses (API.website.teachers / teacher(id) / groups / group(id); docs/SAAS-DESIGN.md §6):
 *  - a teacher's PUBLIC profile (`teacher_profiles`: visibility, slug, display name, headline, bio, photo, qualifications,
 *    years of experience) — never their phone, WhatsApp, share or notes; the photo is published only with the
 *    teacher's consent «وافق المدرس على نشر صورته», stamped by the server (who confirmed it and when; a new photo is
 *    confirmed again);
 *  - a group's publication (`group_public`: visibility, slug, public title / description, cover, fee override).
 * A teacher / group without a row answers its defaults (hidden, a suggested slug, the teacher's «أ. <name>»). Saves need
 * teacher:update / group:update besides site:edit (the controller), are audited (`teacher-profile` / `group-public`) and
 * mark the published site for the data refresher after the commit: they go live within about a minute, without a
 * publish (they are data, like the groups themselves). Slugs are unique (409 cms_slug_taken).
 * SEO-B: each also carries its page's SEO (title, description, noindex: `seo`, null = none), and a changed public slug
 * keeps the old address alive (redirects.ts: `site_redirects`, published with the data).
 */
import { Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { emptyItemSeo, hasItemSeo, isCenterSlug, type CenterItemSeo, type GroupPublicDto, type L, type TeacherProfileDto } from '@ecms/shared';
import { currentTenant, currentUser, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { groupPublic, groups, siteMedia, teacherProfiles, teachers } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { pgError } from '../../registry/write/pg-errors.js';
import { cmsError } from '../errors.js';
import { jsonChanges, siteAudit } from './common.js';
import { markSiteDirtyAfterCommit } from './dirty.js';
import { dropRedirectFrom, recordSlugChange } from './redirects.js';
import type { GroupPublicInput, TeacherProfileInput } from './schemas.js';
import { loadSettings } from './settings.service.js';

type TeacherRow = typeof teachers.$inferSelect;
type ProfileRow = typeof teacherProfiles.$inferSelect;
type GroupRow = typeof groups.$inferSelect;
type GroupPublicRow = typeof groupPublic.$inferSelect;

const emptyL = (): L => ({ ar: '', en: '' });
/** A stored item SEO as the DTO's (never null there), and back (null when it says nothing). */
const seoOut = (v: CenterItemSeo | null | undefined): CenterItemSeo => (v ? { title: v.title ?? emptyL(), description: v.description ?? emptyL(), noindex: v.noindex === true } : emptyItemSeo());
const seoIn = (v: CenterItemSeo): CenterItemSeo | null => (hasItemSeo(v) ? v : null);
const PREFIX: Record<string, L> = { mr: { ar: 'أ. ', en: 'Mr. ' }, ms: { ar: 'أ. ', en: 'Ms. ' }, dr: { ar: 'د. ', en: 'Dr. ' } };

/** A latin slug from a name, when it makes one (else null). */
export function slugFrom(text: string | null | undefined): string | null {
  const s = (text ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '');
  return isCenterSlug(s) ? s : null;
}

const teacherName = (t: Pick<TeacherRow, 'title' | 'nameAr' | 'nameEn'>): L => {
  const p = PREFIX[t.title ?? ''] ?? emptyL();
  return { ar: `${p.ar}${t.nameAr}`, en: `${p.en}${t.nameEn?.trim() || t.nameAr}` };
};

function teacherDto(t: TeacherRow, p: ProfileRow | null): TeacherProfileDto {
  return {
    teacherId: t.id,
    visible: p?.visible ?? false,
    slug: p?.slug ?? slugFrom(t.nameEn) ?? `teacher-${t.id}`,
    displayName: p?.displayName ?? teacherName(t),
    headline: p?.headline ?? emptyL(),
    bio: p?.bioMd ?? emptyL(),
    photoMediaId: p?.photoMediaId ?? null,
    photoConsent: !!p?.photoConsentAt,
    photoConsentAt: p?.photoConsentAt?.toISOString() ?? null,
    photoConsentBy: p?.photoConsentBy ?? null,
    qualifications: p?.qualifications ?? [],
    yearsExperience: p?.yearsExperience ?? null,
    sort: p?.sort ?? 0,
    seo: seoOut(p?.seo),
    updatedAt: p?.updatedAt.toISOString() ?? null,
    name: { ar: t.nameAr, en: t.nameEn?.trim() || t.nameAr },
  };
}

/**
 * A group's public state. Without a group_public row it is visible exactly when auto-publish shows it (an active group
 * under `auto_publish_groups`), so the first save of its texts keeps it as it was on the site.
 */
function groupDto(g: Pick<GroupRow, 'id' | 'name' | 'state'>, p: GroupPublicRow | null, autoPublish: boolean): GroupPublicDto {
  return {
    groupId: g.id,
    visible: p?.visible ?? (autoPublish && g.state === 'active'),
    slug: p?.slug ?? `group-${g.id}`,
    title: p?.title ?? emptyL(),
    description: p?.description ?? emptyL(),
    coverMediaId: p?.coverMediaId ?? null,
    showFee: p?.showFee ?? null,
    sort: p?.sort ?? 0,
    seo: seoOut(p?.seo),
    updatedAt: p?.updatedAt.toISOString() ?? null,
    name: g.name,
  };
}

function slugTaken(e: unknown, constraint: string, slug: string | undefined): never {
  const pg = pgError(e) as { code?: string; constraint?: string } | undefined;
  if (pg?.code === '23505' && pg.constraint === constraint) throw cmsError('cms_slug_taken', { slug });
  throw e;
}

async function assertMedia(conn: TenantConn, id: number | null | undefined, path: string): Promise<void> {
  if (!id) return;
  const [m] = await conn.select({ id: siteMedia.id }).from(siteMedia).where(and(eq(siteMedia.id, id), isNull(siteMedia.deletedAt)));
  if (!m) throw cmsError('cms_invalid_section', { issues: [{ path, code: 'link_broken' }] });
}

@Injectable()
export class CenterProfilesService {
  /** GET API.website.teachers: every teacher (active first) with its public profile state (+ `name`). */
  async teachers(): Promise<(TeacherProfileDto)[]> {
    const list = await tdb().select({ t: teachers, p: teacherProfiles }).from(teachers)
      .leftJoin(teacherProfiles, eq(teacherProfiles.teacherId, teachers.id))
      .orderBy(sql`${teachers.active} desc`, sql`coalesce(${teacherProfiles.sort}, 0)`, teachers.nameAr, teachers.id);
    return list.map((r) => teacherDto(r.t, r.p));
  }

  /** GET API.website.teacher(id) */
  async teacher(id: number, conn: TenantConn = tdb()): Promise<TeacherProfileDto> {
    const [r] = await conn.select({ t: teachers, p: teacherProfiles }).from(teachers)
      .leftJoin(teacherProfiles, eq(teacherProfiles.teacherId, teachers.id)).where(eq(teachers.id, id));
    if (!r) throw cmsError('cms_not_found');
    return teacherDto(r.t, r.p);
  }

  /** PUT API.website.teacher(id): the profile (created on the first save). */
  async saveTeacher(id: number, input: TeacherProfileInput): Promise<TeacherProfileDto> {
    const tenantId = currentTenant().id;
    const by = currentUser().id;
    return runInTx(async (tx) => {
      const [t] = await tx.select().from(teachers).where(eq(teachers.id, id)).for('update');
      if (!t) throw cmsError('cms_not_found');
      const [old] = await tx.select().from(teacherProfiles).where(eq(teacherProfiles.teacherId, id)).for('update');
      const base = teacherDto(t, old ?? null);
      const next = {
        visible: input.visible ?? base.visible,
        slug: input.slug ?? base.slug,
        displayName: input.displayName ?? base.displayName,
        headline: input.headline ?? base.headline,
        bioMd: input.bio ?? base.bio,
        photoMediaId: input.photoMediaId !== undefined ? input.photoMediaId : base.photoMediaId,
        qualifications: input.qualifications ?? base.qualifications,
        yearsExperience: input.yearsExperience !== undefined ? input.yearsExperience : base.yearsExperience,
        sort: input.sort ?? base.sort,
        seo: seoIn(input.seo ?? base.seo),
      };
      if (next.visible && !next.displayName.ar.trim()) throw cmsError('cms_invalid_section', { issues: [{ path: 'displayName.ar', code: 'required' }] });
      await assertMedia(tx, next.photoMediaId, 'photoMediaId');
      // the teacher's consent to the photo: kept while the same photo stays, stamped again for a new one
      const consent = input.photoConsent ?? base.photoConsent;
      const samePhoto = (old?.photoMediaId ?? null) === next.photoMediaId;
      const stamp = !consent || !next.photoMediaId ? { photoConsentAt: null, photoConsentBy: null }
        : old?.photoConsentAt && samePhoto ? { photoConsentAt: old.photoConsentAt, photoConsentBy: old.photoConsentBy }
          : { photoConsentAt: new Date(), photoConsentBy: by };
      const values = { ...next, ...stamp, updatedAt: new Date(), updatedBy: by };
      if (old) await tx.update(teacherProfiles).set(values).where(eq(teacherProfiles.teacherId, id)).catch((e) => slugTaken(e, 'teacher_profiles_slug_unique', next.slug));
      else await tx.insert(teacherProfiles).values({ teacherId: id, ...values }).catch((e) => slugTaken(e, 'teacher_profiles_slug_unique', next.slug));
      // SEO-B: a profile that had a public address keeps it alive under the new slug; a new one frees its address
      if (old) await recordSlugChange(tx, 'teachers', old.slug, next.slug, by);
      else await dropRedirectFrom(tx, 'teachers', next.slug);
      const changes = jsonChanges(old ? { ...old, photoConsentAt: old.photoConsentAt?.toISOString() ?? null } as Record<string, unknown> : null,
        { ...next, photoConsentAt: stamp.photoConsentAt?.toISOString() ?? null });
      await siteAudit(tx, 'teacher-profile', id, old ? 'update' : 'create', changes);
      markSiteDirtyAfterCommit(tenantId, 'profile');
      return this.teacher(id, tx);
    });
  }

  /** GET API.website.groups: every group that is not archived (running first) with its public state (+ `name`). */
  async groups(): Promise<(GroupPublicDto)[]> {
    const auto = (await loadSettings(tdb())).autoPublishGroups;
    const list = await tdb().select({ g: { id: groups.id, name: groups.name, state: groups.state }, p: groupPublic }).from(groups)
      .leftJoin(groupPublic, eq(groupPublic.groupId, groups.id))
      .where(eq(groups.active, true))
      .orderBy(sql`case ${groups.state} when 'active' then 0 when 'draft' then 1 else 2 end`, sql`coalesce(${groupPublic.sort}, 0)`, groups.id);
    return list.map((r) => groupDto(r.g, r.p, auto));
  }

  /** GET API.website.group(id) */
  async group(id: number, conn: TenantConn = tdb()): Promise<GroupPublicDto> {
    const [r] = await conn.select({ g: { id: groups.id, name: groups.name, state: groups.state }, p: groupPublic }).from(groups)
      .leftJoin(groupPublic, eq(groupPublic.groupId, groups.id)).where(eq(groups.id, id));
    if (!r) throw cmsError('cms_not_found');
    return groupDto(r.g, r.p, (await loadSettings(conn)).autoPublishGroups);
  }

  /** PUT API.website.group(id): how the group shows as a public course (created on the first save). */
  async saveGroup(id: number, input: GroupPublicInput): Promise<GroupPublicDto> {
    const tenantId = currentTenant().id;
    const by = currentUser().id;
    return runInTx(async (tx) => {
      const [g] = await tx.select({ id: groups.id, name: groups.name, state: groups.state }).from(groups).where(eq(groups.id, id)).for('update');
      if (!g) throw cmsError('cms_not_found');
      const [old] = await tx.select().from(groupPublic).where(eq(groupPublic.groupId, id)).for('update');
      const base = groupDto(g, old ?? null, (await loadSettings(tx)).autoPublishGroups);
      const next = {
        visible: input.visible ?? base.visible,
        slug: input.slug ?? base.slug,
        title: input.title ?? base.title,
        description: input.description ?? base.description,
        coverMediaId: input.coverMediaId !== undefined ? input.coverMediaId : base.coverMediaId,
        showFee: input.showFee !== undefined ? input.showFee : base.showFee,
        sort: input.sort ?? base.sort,
        seo: seoIn(input.seo ?? base.seo),
      };
      await assertMedia(tx, next.coverMediaId, 'coverMediaId');
      const values = { ...next, updatedAt: new Date(), updatedBy: by };
      if (old) await tx.update(groupPublic).set(values).where(eq(groupPublic.groupId, id)).catch((e) => slugTaken(e, 'group_public_slug_unique', next.slug));
      else await tx.insert(groupPublic).values({ groupId: id, ...values }).catch((e) => slugTaken(e, 'group_public_slug_unique', next.slug));
      // SEO-B: the course's public address before (its row's slug, or `group-<id>` while auto-publish showed it) stays alive
      if (old || base.visible) await recordSlugChange(tx, 'courses', base.slug, next.slug, by);
      else await dropRedirectFrom(tx, 'courses', next.slug);
      await siteAudit(tx, 'group-public', id, old ? 'update' : 'create', jsonChanges(old as Record<string, unknown> | null ?? null, next));
      markSiteDirtyAfterCommit(tenantId, 'group-public');
      return this.group(id, tx);
    });
  }
}

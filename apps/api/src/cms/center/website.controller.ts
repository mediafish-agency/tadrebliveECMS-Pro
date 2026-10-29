/**
 * «الموقع الإلكتروني» — the builder's API on a center host (API.website.*; DTOs @ecms/shared site/center-dto.ts).
 * Every route keeps its p3-0 path, method and @Can permission; the body adds what @Can cannot say:
 *  - never a teacher-limited user, whatever their roles grant (assertSiteEditor / assertSitePublisher: canEditSite /
 *    canPublishSite);
 *  - the teacher tab also needs teacher:update, the group tab group:update (assertAlso);
 *  - archiving a PUBLISHED custom page takes it off the live site, so it needs site:publish too.
 * Writes are untagged: refused in `read_only` like any other write («اشتراك المركز», §4.3); the reads stay open.
 * Drafts use `If-Match: "<draftRev>"` (428 cms_if_match_required, 409 cms_stale_draft). A controller constructed
 * without its services (outside the module) answers 501 `not_implemented`, as the p3-0 skeleton did.
 *
 *   GET    status                         site:edit     CenterSiteStatus (+ availability, canonicalDomain)
 *   GET    settings                       site:edit     CenterSiteSettingsDto
 *   PUT    settings                       site:edit     CenterSiteSettingsWrite + If-Match → CenterSiteSettingsDto
 *   POST   publish                        site:publish  {rollback?} → CenterPublishResponse
 *   POST   starter                        site:edit     CenterStarterRequest → CenterStarterResponse (drafts only)
 *   GET    pages[?archived=1]             site:edit     CenterSitePageListItem[]
 *   POST   pages                          site:edit     CenterCreatePageRequest → CenterSitePageDto
 *   DELETE pages/:id                      site:edit     204 (a custom page; a published one needs site:publish)
 *   GET    pages/:id/draft                site:edit     CenterSitePageDto
 *   PUT    pages/:id/draft                site:edit     CenterSavePageDraftRequest + If-Match → CmsSaveDraftResponse & {draft}
 *   POST   pages/:id/publish              site:publish  CenterPublishRequest → CenterPublishResponse
 *   GET    pages/:id/versions             site:edit     CmsVersionDto[]
 *   POST   pages/:id/versions/:no/restore site:edit     → CenterSitePageDto (If-Match optional)
 *   POST   pages/:id/preview-token        site:edit     CmsPreviewTokenResponse (5 minutes; `/__preview/<token>` on this host)
 *   POST   pages/:id/share-link           site:edit     CmsPreviewTokenResponse (24 hours; audited)
 *   GET    media?q=&before=               site:edit     CenterMediaDto[]
 *   POST   media                          site:edit     multipart CMS_MEDIA_UPLOAD_FIELDS → CenterMediaDto (409 site_media_quota)
 *   POST   media/youtube-poster           site:edit     CmsYoutubePosterRequest → CenterMediaDto
 *   PATCH  media/:id                      site:edit     CmsMediaUploadMeta → CenterMediaDto
 *   DELETE media/:id                      site:edit     204 (409 cms_media_in_use)
 *   GET    teachers                       site:edit     (TeacherProfileDto & {name})[]
 *   GET    teachers/:id, PUT teachers/:id site:edit + teacher:update   TeacherProfileWrite → TeacherProfileDto
 *   GET    groups                         site:edit     (GroupPublicDto & {name})[]
 *   GET    groups/:id, PUT groups/:id     site:edit + group:update     GroupPublicWrite → GroupPublicDto
 *   GET    inquiries/:id/prefill          site-inquiry:read            SiteInquiryStudentPrefill («تسجيل طالب جديد بهذه البيانات»)
 *   SEO-B (seo.service.ts):
 *   GET    seo                            site:edit     CenterSeoReadiness («جاهزية محركات البحث»)
 *   PUT    logo-icons                     site:edit     multipart i128 / i180 / i256 + logoSha → 204 (409 site_logo_changed)
 *   GET    media/:id/thumb                site:edit     the item's narrowest variant ≥ 320 px (bytes, same-origin for the builder's canvas)
 *   POST   media/:id/thumb                site:edit     multipart w320 → CenterMediaDto (the 320 px WebP of an older item)
 */
import {
  type ArgumentsHost, BadRequestException, Body, Catch, Controller, Delete, type ExceptionFilter, ForbiddenException, Get, Headers, HttpCode, Param,
  ParseIntPipe, Patch, PayloadTooLargeException, Post, Put, Query, Res, UploadedFiles, UseFilters, UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { and, eq, ne } from 'drizzle-orm';
import type { Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import {
  CENTER_LOGO_ICON_SIZES, CENTER_THUMB_WIDTH, MEDIA_LIMITS, YOUTUBE_ID_RE, canPublishSite, centerLogoIconField, type CenterSeoReadiness, isTeacherLimited, parseCmsRevTag, previewPath, siteScopeForTenant,
  type CenterMediaDto, type CenterPublishResponse, type CenterSitePageDto, type CenterSitePageListItem, type CenterSiteSettingsDto, type CenterStarterResponse,
  type CmsPreviewTokenResponse, type CmsSaveDraftResponse, type CmsVersionDto, type CmsYoutubePosterRequest, type CenterPageDoc, type GroupPublicDto,
  type CenterSiteStatus, type SiteInquiryStudentPrefill, type TeacherProfileDto,
} from '@ecms/shared';
import { Can } from '../../auth/decorators.js';
import { MEDIA_FILE_FIELDS, MEDIA_UPLOAD_FIELDS, mediaPatchSchema, type UploadedParts } from '../../core/media/media.service.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { currentTenant, currentUser, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { sitePages } from '../../db/tenant.schema.js';
import { mintPreviewToken, previewKey, type PreviewTokenKind } from '../../site-preview/preview-token.js';
import { CMS_ERRORS, cmsError } from '../errors.js';
import { assertAlso, assertSiteEditor, assertSitePublisher, siteAudit } from './common.js';
import { siteError } from './errors.js';
import { SiteInquiriesService } from './inquiries.service.js';
import { CenterMediaService } from './media.service.js';
import { CenterPagesService } from './pages.service.js';
import { CenterProfilesService } from './profiles.service.js';
import {
  createPageSchema, groupPublicWriteSchema, publishPageSchema, publishSiteSchema, savePageDraftSchema, settingsWriteSchema, starterSchema, teacherProfileWriteSchema,
  type CreatePageInput, type GroupPublicInput, type PublishPageInput, type PublishSiteInput, type SavePageDraftInput, type SettingsWriteInput, type StarterInput,
  type TeacherProfileInput,
} from './schemas.js';
import { CenterSeoService } from './seo.service.js';
import { CenterSettingsService } from './settings.service.js';
import { buildStarterSite } from './starter.js';
import { CenterStatusService } from './status.js';

const notImplemented = () => siteError('not_implemented');
/** The If-Match revision, or null when the header is absent or malformed. */
const rev = (header: string | undefined): number | null => parseCmsRevTag(header);

/** Multer's limits surface as 413 / 400: answer them with the media codes (as the platform library does). */
@Catch(PayloadTooLargeException, BadRequestException)
class UploadLimitFilter implements ExceptionFilter {
  catch(e: PayloadTooLargeException | BadRequestException, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    if (e instanceof PayloadTooLargeException) {
      const err = CMS_ERRORS.cms_media_too_large;
      res.status(err.status).json({ statusCode: err.status, code: 'cms_media_too_large', message: err.message, details: { maxBytes: MEDIA_LIMITS.maxVariantBytes } });
      return;
    }
    const body = e.getResponse();
    if (typeof body === 'object' && body && 'code' in body) {
      res.status(400).json(body);
      return;
    }
    const err = CMS_ERRORS.cms_media_invalid;
    res.status(err.status).json({ statusCode: err.status, code: 'cms_media_invalid', message: err.message, details: { reason: 'multipart' } });
  }
}

const posterSchema: z.ZodType<CmsYoutubePosterRequest> = z.object({ youtubeId: z.string().regex(YOUTUBE_ID_RE) });
type MediaPatch = z.infer<typeof mediaPatchSchema>;

@Controller('api/website')
export class WebsiteController {
  constructor(
    private readonly settingsSvc?: CenterSettingsService,
    private readonly pagesSvc?: CenterPagesService,
    private readonly mediaSvc?: CenterMediaService,
    private readonly profilesSvc?: CenterProfilesService,
    private readonly statusSvc?: CenterStatusService,
    private readonly inquiriesSvc?: SiteInquiriesService,
    private readonly seoSvc?: CenterSeoService,
  ) {}

  /** The service, or 501 (synchronously) when the controller was built without the module. */
  private need<T>(svc: T | undefined): T {
    if (!svc) throw notImplemented();
    return svc;
  }

  /* ---------------------------------------------------------------- site */

  @Get('status') @Can('site:edit')
  status(): Promise<CenterSiteStatus> {
    const svc = this.need(this.statusSvc);
    assertSiteEditor();
    return svc.status();
  }

  @Get('settings') @Can('site:edit')
  settings(): Promise<CenterSiteSettingsDto> {
    const svc = this.need(this.settingsSvc);
    assertSiteEditor();
    return svc.get();
  }

  @Put('settings') @Can('site:edit')
  saveSettings(@Headers('if-match') ifMatch?: string, @Body(new ZodPipe(settingsWriteSchema)) body?: SettingsWriteInput): Promise<CenterSiteSettingsDto> {
    const svc = this.need(this.settingsSvc);
    assertSiteEditor();
    return svc.save(rev(ifMatch), body ?? {});
  }

  @Post('publish') @HttpCode(200) @Can('site:publish')
  publishSite(@Body(new ZodPipe(publishSiteSchema)) body?: PublishSiteInput): Promise<CenterPublishResponse> {
    const svc = this.need(this.pagesSvc);
    assertSitePublisher();
    return svc.publishSite(body?.rollback === true);
  }

  @Post('starter') @HttpCode(200) @Can('site:edit')
  starter(@Body(new ZodPipe(starterSchema)) body?: StarterInput): Promise<CenterStarterResponse> {
    this.need(this.pagesSvc);
    assertSiteEditor();
    const t = currentTenant();
    return runInTx((tx) => buildStarterSite(tx, t, body!.themeKey, body!.overwrite ?? false));
  }

  /* ---------------------------------------------------------------- pages */

  @Get('pages') @Can('site:edit')
  pages(@Query('archived') archived?: string): Promise<CenterSitePageListItem[]> {
    const svc = this.need(this.pagesSvc);
    assertSiteEditor();
    return svc.list(archived === '1' || archived === 'true');
  }

  @Post('pages') @Can('site:edit')
  createPage(@Body(new ZodPipe(createPageSchema)) body?: CreatePageInput): Promise<CenterSitePageDto> {
    const svc = this.need(this.pagesSvc);
    assertSiteEditor();
    return svc.create(body!);
  }

  @Delete('pages/:id') @HttpCode(204) @Can('site:edit')
  archivePage(@Param('id', ParseIntPipe) id: number): Promise<void> {
    const svc = this.need(this.pagesSvc);
    assertSiteEditor();
    return svc.archive(id, canPublishSite(currentUser()));
  }

  @Get('pages/:id/draft') @Can('site:edit')
  pageDraft(@Param('id', ParseIntPipe) id: number): Promise<CenterSitePageDto> {
    const svc = this.need(this.pagesSvc);
    assertSiteEditor();
    return svc.get(id);
  }

  @Put('pages/:id/draft') @Can('site:edit')
  savePageDraft(
    @Param('id', ParseIntPipe) id: number, @Headers('if-match') ifMatch?: string, @Body(new ZodPipe(savePageDraftSchema)) body?: SavePageDraftInput,
  ): Promise<CmsSaveDraftResponse & { draft: CenterPageDoc }> {
    const svc = this.need(this.pagesSvc);
    assertSiteEditor();
    return svc.saveDraft(id, rev(ifMatch), body!);
  }

  @Post('pages/:id/publish') @HttpCode(200) @Can('site:publish')
  publishPage(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(publishPageSchema)) body?: PublishPageInput): Promise<CenterPublishResponse> {
    const svc = this.need(this.pagesSvc);
    assertSitePublisher();
    return svc.publishPage(id, body!);
  }

  @Get('pages/:id/versions') @Can('site:edit')
  pageVersions(@Param('id', ParseIntPipe) id: number): Promise<CmsVersionDto[]> {
    const svc = this.need(this.pagesSvc);
    assertSiteEditor();
    return svc.versions(id);
  }

  @Post('pages/:id/versions/:versionNo/restore') @HttpCode(200) @Can('site:edit')
  restorePage(@Param('id', ParseIntPipe) id: number, @Param('versionNo', ParseIntPipe) versionNo: number, @Headers('if-match') ifMatch?: string): Promise<CenterSitePageDto> {
    const svc = this.need(this.pagesSvc);
    assertSiteEditor();
    return svc.restore(id, versionNo, rev(ifMatch));
  }

  @Post('pages/:id/preview-token') @HttpCode(200) @Can('site:edit')
  previewToken(@Param('id', ParseIntPipe) id: number): Promise<CmsPreviewTokenResponse> {
    this.need(this.pagesSvc);
    assertSiteEditor();
    return this.mint(id, 'editor');
  }

  @Post('pages/:id/share-link') @HttpCode(200) @Can('site:edit')
  shareLink(@Param('id', ParseIntPipe) id: number): Promise<CmsPreviewTokenResponse> {
    this.need(this.pagesSvc);
    assertSiteEditor();
    return this.mint(id, 'share');
  }

  /** A preview token of this center's page (scope `t:<tenantId>`: it previews on this center's hosts only). */
  private async mint(id: number, kind: PreviewTokenKind): Promise<CmsPreviewTokenResponse> {
    const key = previewKey();
    if (!key) throw cmsError('cms_key_missing');
    const t = currentTenant();
    const [row] = await tdb().select({ id: sitePages.id }).from(sitePages).where(and(eq(sitePages.id, id), ne(sitePages.status, 'archived')));
    if (!row) throw cmsError('cms_not_found');
    const { token, expiresAt } = mintPreviewToken({ scope: siteScopeForTenant(t.id), target: 'page', id, kind }, new Date(), key);
    // a share link opens the draft to whoever holds it for 24 hours: who made one is recorded (never the token)
    if (kind === 'share') await siteAudit(tdb(), 'site-page', id, 'update', { shareLinkUntil: [null, expiresAt.toISOString()] });
    return { token, url: previewPath(token), expiresAt: expiresAt.toISOString() };
  }

  /* ---------------------------------------------------------------- media */

  @Get('media') @Can('site:edit')
  media(@Query('q') q?: string, @Query('before') before?: string): Promise<CenterMediaDto[]> {
    const svc = this.need(this.mediaSvc);
    assertSiteEditor();
    const b = before && /^\d{1,9}$/.test(before) ? Number(before) : undefined;
    return svc.list(typeof q === 'string' ? q : undefined, b);
  }

  @Post('media') @Can('site:edit')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @UseFilters(UploadLimitFilter)
  @UseInterceptors(FileFieldsInterceptor(MEDIA_FILE_FIELDS.map((name) => ({ name, maxCount: 1 })), {
    storage: multer.memoryStorage(),
    limits: { fileSize: MEDIA_LIMITS.maxVariantBytes, files: MEDIA_FILE_FIELDS.length, fields: 1, fieldSize: 4096, parts: MEDIA_FILE_FIELDS.length + 1 },
  }))
  upload(@UploadedFiles() files?: UploadedParts, @Body() body?: Record<string, unknown>): Promise<CenterMediaDto> {
    const svc = this.need(this.mediaSvc);
    assertSiteEditor();
    return svc.upload(files ?? {}, body?.[MEDIA_UPLOAD_FIELDS.meta]);
  }

  @Post('media/youtube-poster') @HttpCode(200) @Can('site:edit')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  youtubePoster(@Body(new ZodPipe(posterSchema)) body?: CmsYoutubePosterRequest): Promise<CenterMediaDto> {
    const svc = this.need(this.mediaSvc);
    assertSiteEditor();
    return svc.capturePoster(body!.youtubeId);
  }

  @Patch('media/:id') @Can('site:edit')
  updateMedia(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(mediaPatchSchema)) body?: MediaPatch): Promise<CenterMediaDto> {
    const svc = this.need(this.mediaSvc);
    assertSiteEditor();
    if (body?.alt === undefined && body?.focal === undefined) throw cmsError('cms_media_invalid', { reason: 'empty' });
    return svc.update(id, body);
  }

  @Delete('media/:id') @HttpCode(204) @Can('site:edit')
  deleteMedia(@Param('id', ParseIntPipe) id: number): Promise<void> {
    const svc = this.need(this.mediaSvc);
    assertSiteEditor();
    return svc.remove(id);
  }

  /* ---------------------------------------------------------------- SEO-B: search engines */

  @Get('seo') @Can('site:edit')
  seo(): Promise<CenterSeoReadiness> {
    const svc = this.need(this.seoSvc);
    assertSiteEditor();
    return svc.readiness();
  }

  @Put('logo-icons') @HttpCode(204) @Can('site:edit')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseFilters(UploadLimitFilter)
  @UseInterceptors(FileFieldsInterceptor(CENTER_LOGO_ICON_SIZES.map((size) => ({ name: centerLogoIconField(size), maxCount: 1 })), {
    storage: multer.memoryStorage(),
    limits: { fileSize: 512 * 1024, files: CENTER_LOGO_ICON_SIZES.length, fields: 1, fieldSize: 128, parts: CENTER_LOGO_ICON_SIZES.length + 1 },
  }))
  logoIcons(@UploadedFiles() files?: UploadedParts, @Body() body?: Record<string, unknown>): Promise<void> {
    const svc = this.need(this.seoSvc);
    assertSiteEditor();
    return svc.saveLogoIcons(files ?? {}, body?.['logoSha']);
  }

  @Get('media/:id/thumb') @Can('site:edit')
  async mediaThumbSource(@Param('id', ParseIntPipe) id: number, @Res() res: Response): Promise<void> {
    const svc = this.need(this.seoSvc);
    assertSiteEditor();
    const { bytes, mime } = await svc.thumbSource(id);
    res.status(200).set({ 'Content-Type': mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }).send(bytes);
  }

  @Post('media/:id/thumb') @Can('site:edit')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @UseFilters(UploadLimitFilter)
  @UseInterceptors(FileFieldsInterceptor([{ name: MEDIA_UPLOAD_FIELDS.variant(CENTER_THUMB_WIDTH), maxCount: 1 }], {
    storage: multer.memoryStorage(),
    limits: { fileSize: MEDIA_LIMITS.maxVariantBytes, files: 1, fields: 0, parts: 1 },
  }))
  mediaThumb(@Param('id', ParseIntPipe) id: number, @UploadedFiles() files?: UploadedParts): Promise<CenterMediaDto> {
    const svc = this.need(this.seoSvc);
    assertSiteEditor();
    return svc.addThumb(id, files ?? {});
  }

  /* ---------------------------------------------------------------- teachers and groups */

  @Get('teachers') @Can('site:edit')
  teachers(): Promise<(TeacherProfileDto)[]> {
    const svc = this.need(this.profilesSvc);
    assertSiteEditor();
    return svc.teachers();
  }

  @Get('teachers/:id') @Can('site:edit')
  teacher(@Param('id', ParseIntPipe) id: number): Promise<TeacherProfileDto> {
    const svc = this.need(this.profilesSvc);
    assertSiteEditor();
    assertAlso('teacher:update');
    return svc.teacher(id);
  }

  @Put('teachers/:id') @Can('site:edit')
  saveTeacher(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(teacherProfileWriteSchema)) body?: TeacherProfileInput): Promise<TeacherProfileDto> {
    const svc = this.need(this.profilesSvc);
    assertSiteEditor();
    assertAlso('teacher:update');
    return svc.saveTeacher(id, body ?? {});
  }

  @Get('groups') @Can('site:edit')
  groups(): Promise<(GroupPublicDto)[]> {
    const svc = this.need(this.profilesSvc);
    assertSiteEditor();
    return svc.groups();
  }

  @Get('groups/:id') @Can('site:edit')
  group(@Param('id', ParseIntPipe) id: number): Promise<GroupPublicDto> {
    const svc = this.need(this.profilesSvc);
    assertSiteEditor();
    assertAlso('group:update');
    return svc.group(id);
  }

  @Put('groups/:id') @Can('site:edit')
  saveGroup(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(groupPublicWriteSchema)) body?: GroupPublicInput): Promise<GroupPublicDto> {
    const svc = this.need(this.profilesSvc);
    assertSiteEditor();
    assertAlso('group:update');
    return svc.saveGroup(id, body ?? {});
  }

  /* ---------------------------------------------------------------- inquiries */

  /** «تسجيل طالب جديد بهذه البيانات»: the student form's values from a request (nothing is created here). */
  @Get('inquiries/:id/prefill') @Can('site-inquiry:read')
  inquiryPrefill(@Param('id', ParseIntPipe) id: number): Promise<SiteInquiryStudentPrefill> {
    const svc = this.need(this.inquiriesSvc);
    // the model's record rule: a teacher-limited user sees no request
    if (isTeacherLimited(currentUser())) throw new ForbiddenException({ code: 'forbidden', details: { permission: 'site-inquiry:read' } });
    return svc.prefill(id);
  }
}

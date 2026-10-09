/**
 * The CMS API (API.platform.cms.*; platform host, platform staff; @ecms/shared cms.ts DTOs). Drafts are saved with
 * `If-Match: "<draftRev>"` (428 cms_if_match_required without it, 409 cms_stale_draft when stale); publish answers
 * 422 cms_publish_invalid with `details.issues` (CmsPublishIssue[]).
 *   GET  /api/platform/cms/pages[?archived=1]                    cms:edit     CmsPageListItem[]
 *   POST /api/platform/cms/pages                                 cms:edit     CmsCreatePageRequest → CmsPageDto (201)
 *   GET  /api/platform/cms/pages/:id/draft                       cms:edit     CmsPageDto
 *   PUT  /api/platform/cms/pages/:id/draft                       cms:edit     CmsSavePageDraftRequest → CmsSaveDraftResponse (+ `draft` when the
 *                                                                             server filled a video poster)
 *   POST /api/platform/cms/pages/:id/publish                     cms:publish  CmsPublishRequest → CmsPublishResponse
 *   GET  /api/platform/cms/pages/:id/versions                    cms:edit     CmsVersionDto[]
 *   POST /api/platform/cms/pages/:id/versions/:no/restore        cms:edit     → CmsPageDto (If-Match optional)
 *   GET  /api/platform/cms/globals/:key                          cms:edit     CmsGlobalDto
 *   PUT  /api/platform/cms/globals/:key                          cms:edit     {draft} → CmsSaveDraftResponse
 *   POST /api/platform/cms/globals/:key/publish                  cms:publish  {draftRev} → CmsPublishResponse
 *   GET  /api/platform/cms/posts/:id/draft                       cms:edit     CmsPostDto
 *   PUT  /api/platform/cms/posts/:id/draft                       cms:edit     CmsSavePostDraftRequest → CmsSaveDraftResponse
 *   POST /api/platform/cms/posts/:id/publish                     cms:publish  CmsPublishRequest → CmsPublishResponse
 * Preview tokens: site-preview/preview.controller.ts; media: core/media/media.controller.ts.
 */
import { Body, Controller, Get, Headers, HttpCode, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  parseCmsRevTag,
  type CmsGlobalDto, type CmsPageDto, type CmsPageListItem, type CmsPostDto, type CmsPublishResponse, type CmsSaveDraftResponse, type CmsVersionDto,
  type SitePageDoc,
} from '@ecms/shared';
import { Can, PlatformApi } from '../auth/decorators.js';
import { ZodPipe } from '../core/http/zod.pipe.js';
import { cmsError } from './errors.js';
import { GlobalsService, isCmsGlobalKey } from './globals.service.js';
import { PagesService } from './pages.service.js';
import { PostsService } from './posts.service.js';
import {
  createPageSchema, publishGlobalSchema, publishSchema, savePageDraftSchema, savePostDraftSchema,
  type CreatePageInput, type PublishInput, type SavePageDraftInput, type SavePostDraftInput,
} from './schemas.js';

/** The If-Match revision, or null when the header is absent; a malformed header is a missing one. */
const rev = (header: string | undefined): number | null => parseCmsRevTag(header);

function globalKey(key: string) {
  if (!isCmsGlobalKey(key)) throw cmsError('cms_not_found', { key: key.slice(0, 40) });
  return key;
}

/** A global's PUT body: `{draft: value}` (canonical) or the value itself. */
const globalBody = (body: unknown): unknown =>
  body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 1 && 'draft' in body ? (body as { draft: unknown }).draft : body;

@PlatformApi()
@Controller('api/platform/cms')
export class CmsController {
  constructor(private readonly pages: PagesService, private readonly globals: GlobalsService, private readonly posts: PostsService) {}

  /* ---------------------------------------------------------------- pages */

  @Get('pages')
  @Can('cms:edit')
  listPages(@Query('archived') archived?: string): Promise<CmsPageListItem[]> {
    return this.pages.list(archived === '1' || archived === 'true');
  }

  @Post('pages')
  @Can('cms:edit')
  createPage(@Body(new ZodPipe(createPageSchema)) body: CreatePageInput): Promise<CmsPageDto> {
    return this.pages.create(body);
  }

  @Get('pages/:id/draft')
  @Can('cms:edit')
  pageDraft(@Param('id', ParseIntPipe) id: number): Promise<CmsPageDto> {
    return this.pages.get(id);
  }

  @Put('pages/:id/draft')
  @Can('cms:edit')
  savePageDraft(
    @Param('id', ParseIntPipe) id: number, @Headers('if-match') ifMatch: string | undefined, @Body(new ZodPipe(savePageDraftSchema)) body: SavePageDraftInput,
  ): Promise<CmsSaveDraftResponse & { draft?: SitePageDoc }> {
    return this.pages.saveDraft(id, rev(ifMatch), body);
  }

  @Post('pages/:id/publish')
  @Can('cms:publish')
  @HttpCode(200)
  publishPage(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(publishSchema)) body: PublishInput): Promise<CmsPublishResponse> {
    return this.pages.publish(id, body);
  }

  @Get('pages/:id/versions')
  @Can('cms:edit')
  versions(@Param('id', ParseIntPipe) id: number): Promise<CmsVersionDto[]> {
    return this.pages.versions(id);
  }

  @Post('pages/:id/versions/:no/restore')
  @Can('cms:edit')
  @HttpCode(200)
  restore(@Param('id', ParseIntPipe) id: number, @Param('no', ParseIntPipe) no: number, @Headers('if-match') ifMatch: string | undefined): Promise<CmsPageDto> {
    return this.pages.restore(id, no, rev(ifMatch));
  }

  /* ---------------------------------------------------------------- globals */

  @Get('globals/:key')
  @Can('cms:edit')
  global(@Param('key') key: string): Promise<CmsGlobalDto> {
    return this.globals.get(globalKey(key));
  }

  @Put('globals/:key')
  @Can('cms:edit')
  saveGlobal(@Param('key') key: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown): Promise<CmsSaveDraftResponse> {
    return this.globals.save(globalKey(key), rev(ifMatch), globalBody(body));
  }

  @Post('globals/:key/publish')
  @Can('cms:publish')
  @HttpCode(200)
  publishGlobal(@Param('key') key: string, @Body(new ZodPipe(publishGlobalSchema)) body: z.infer<typeof publishGlobalSchema>): Promise<CmsPublishResponse> {
    return this.globals.publish(globalKey(key), body.draftRev);
  }

  /* ---------------------------------------------------------------- posts */

  @Get('posts/:id/draft')
  @Can('cms:edit')
  postDraft(@Param('id', ParseIntPipe) id: number): Promise<CmsPostDto> {
    return this.posts.get(id);
  }

  @Put('posts/:id/draft')
  @Can('cms:edit')
  savePostDraft(
    @Param('id', ParseIntPipe) id: number, @Headers('if-match') ifMatch: string | undefined, @Body(new ZodPipe(savePostDraftSchema)) body: SavePostDraftInput,
  ): Promise<CmsSaveDraftResponse> {
    return this.posts.saveDraft(id, rev(ifMatch), body);
  }

  @Post('posts/:id/publish')
  @Can('cms:publish')
  @HttpCode(200)
  publishPost(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(publishSchema)) body: PublishInput): Promise<CmsPublishResponse> {
    return this.posts.publish(id, body);
  }
}

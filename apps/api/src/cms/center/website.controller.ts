/**
 * «الموقع الإلكتروني» — the builder's API on a center host (API.website.*; DTOs @ecms/shared site/center-dto.ts).
 * p3-0 SKELETON: every route exists with its final path, method and permission and answers 501 `not_implemented` until
 * A5 replaces the BODIES (A5 owns this file from now on: keep the paths and the @Can permissions; a route that needs a
 * second permission — the teacher tab teacher:update, the group tab group:update — checks it in the body with
 * assertCan()). Writes are untagged: blocked in `read_only` like any other write («اشتراك المركز», §4.3); the reads
 * stay open. Teacher-limited users are refused by canEditSite / canPublishSite whatever their roles grant.
 */
import { Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Put } from '@nestjs/common';
import { Can } from '../../auth/decorators.js';
import { apiError } from '../../core/http/errors.js';

const notImplemented = () => apiError(501, 'not_implemented', { ar: 'هذه الخدمة غير متاحة بعد', en: 'Not implemented yet' });

@Controller('api/website')
export class WebsiteController {
  @Get('status') @Can('site:edit') status(): never { throw notImplemented(); }
  @Get('settings') @Can('site:edit') settings(): never { throw notImplemented(); }
  @Put('settings') @Can('site:edit') saveSettings(): never { throw notImplemented(); }
  @Post('publish') @HttpCode(200) @Can('site:publish') publishSite(): never { throw notImplemented(); }
  @Post('starter') @HttpCode(200) @Can('site:edit') starter(): never { throw notImplemented(); }

  @Get('pages') @Can('site:edit') pages(): never { throw notImplemented(); }
  @Post('pages') @Can('site:edit') createPage(): never { throw notImplemented(); }
  @Delete('pages/:id') @HttpCode(204) @Can('site:edit') archivePage(@Param('id', ParseIntPipe) _id: number): never { throw notImplemented(); }
  @Get('pages/:id/draft') @Can('site:edit') pageDraft(@Param('id', ParseIntPipe) _id: number): never { throw notImplemented(); }
  @Put('pages/:id/draft') @Can('site:edit') savePageDraft(@Param('id', ParseIntPipe) _id: number): never { throw notImplemented(); }
  @Post('pages/:id/publish') @HttpCode(200) @Can('site:publish') publishPage(@Param('id', ParseIntPipe) _id: number): never { throw notImplemented(); }
  @Get('pages/:id/versions') @Can('site:edit') pageVersions(@Param('id', ParseIntPipe) _id: number): never { throw notImplemented(); }
  @Post('pages/:id/versions/:versionNo/restore') @HttpCode(200) @Can('site:edit')
  restorePage(@Param('id', ParseIntPipe) _id: number, @Param('versionNo', ParseIntPipe) _versionNo: number): never { throw notImplemented(); }
  @Post('pages/:id/preview-token') @HttpCode(200) @Can('site:edit') previewToken(@Param('id', ParseIntPipe) _id: number): never { throw notImplemented(); }
  @Post('pages/:id/share-link') @HttpCode(200) @Can('site:edit') shareLink(@Param('id', ParseIntPipe) _id: number): never { throw notImplemented(); }

  @Get('media') @Can('site:edit') media(): never { throw notImplemented(); }
  @Post('media') @Can('site:edit') upload(): never { throw notImplemented(); }
  @Post('media/youtube-poster') @HttpCode(200) @Can('site:edit') youtubePoster(): never { throw notImplemented(); }
  @Patch('media/:id') @Can('site:edit') updateMedia(@Param('id', ParseIntPipe) _id: number): never { throw notImplemented(); }
  @Delete('media/:id') @HttpCode(204) @Can('site:edit') deleteMedia(@Param('id', ParseIntPipe) _id: number): never { throw notImplemented(); }

  @Get('teachers') @Can('site:edit') teachers(): never { throw notImplemented(); }
  @Get('teachers/:id') @Can('site:edit') teacher(@Param('id', ParseIntPipe) _id: number): never { throw notImplemented(); }
  @Put('teachers/:id') @Can('site:edit') saveTeacher(@Param('id', ParseIntPipe) _id: number): never { throw notImplemented(); }
  @Get('groups') @Can('site:edit') groups(): never { throw notImplemented(); }
  @Get('groups/:id') @Can('site:edit') group(@Param('id', ParseIntPipe) _id: number): never { throw notImplemented(); }
  @Put('groups/:id') @Can('site:edit') saveGroup(@Param('id', ParseIntPipe) _id: number): never { throw notImplemented(); }
}

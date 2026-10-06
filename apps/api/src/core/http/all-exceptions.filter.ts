/** Global exception filter: every error leaves as an ApiError JSON body (see error-mapping.ts). */
import { type ArgumentsHost, Catch, type ExceptionFilter, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { maybeCtx } from '../tenancy/tenant-context.js';
import { mapError } from './error-mapping.js';
import { redactPath } from './request-log.js';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('error');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<Request>();
    const { body, unexpected } = mapError(exception);
    const c = maybeCtx() ?? req.ecms;
    if (unexpected) {
      const err = exception instanceof Error ? exception : new Error(String(exception));
      this.logger.error({ msg: err.message, rid: c?.requestId, tenant: c?.tenant?.slug, path: redactPath(req.originalUrl), stack: err.stack });
      if (c?.requestId) body.details = { ...body.details, requestId: c.requestId };
    }
    if (res.headersSent) {
      res.end();
      return;
    }
    res.status(body.statusCode).json(body);
  }
}

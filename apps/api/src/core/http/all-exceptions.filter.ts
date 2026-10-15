/** Global exception filter: every error leaves as an ApiError JSON body (see error-mapping.ts). */
import { type ArgumentsHost, Catch, type ExceptionFilter, Logger } from '@nestjs/common';
import { DrizzleQueryError } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { maybeCtx } from '../tenancy/tenant-context.js';
import { mapError } from './error-mapping.js';
import { EXPECTED_ERROR_LOCAL, redactPath } from './request-log.js';

/**
 * What an unexpected error logs. Never a query's bound parameters (a receipt link's token, a phone number…):
 * DrizzleQueryError carries them in its message (`Failed query: …\nparams: …`) and so in its stack too. The query
 * text and the driver's own message stay, they are what a failure is diagnosed with.
 */
export function loggableError(err: Error): { msg: string; stack?: string } {
  if (!(err instanceof DrizzleQueryError)) return { msg: err.message, stack: err.stack };
  // the driver's message may quote a parameter's value (`invalid input syntax for type integer: "…"`): never that either
  const cause = err.cause instanceof Error ? scrubValues(err.cause.message, err.params) : undefined;
  const msg = `Failed query: ${err.query}${cause ? ` (${cause})` : ''}`;
  const frames = (err.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line));
  return { msg, stack: [`${err.name}: ${msg}`, ...frames].join('\n') };
}

/** `text` without the values of `params` (strings ≥ 4 characters) and without any `access_token=…`. */
function scrubValues(text: string, params: readonly unknown[] | undefined): string {
  let out = text;
  for (const p of params ?? []) {
    const v = typeof p === 'string' ? p : null;
    if (v && v.length >= 4 && out.includes(v)) out = out.split(v).join('[param]');
  }
  return out.replace(/(access_token=)[^\s"'&]+/gi, '$1[redacted]');
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('error');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<Request>();
    const { body, unexpected, expected } = mapError(exception);
    const c = maybeCtx() ?? req.ecms;
    if (unexpected) {
      const err = exception instanceof Error ? exception : new Error(String(exception));
      const { msg, stack } = loggableError(err);
      this.logger.error({ msg, rid: c?.requestId, tenant: c?.tenant?.slug, path: redactPath(req.originalUrl), stack });
      if (c?.requestId) body.details = { ...body.details, requestId: c.requestId };
    } else if (expected) {
      // a state of the service (codes off, a budget spent: error-mapping.ts EXPECTED_UNAVAILABLE), not a fault: a warning,
      // no stack; the request log's line for it is a warning too
      this.logger.warn({ msg: 'expected unavailable', code: body.code, rid: c?.requestId, tenant: c?.tenant?.slug, path: redactPath(req.originalUrl) });
      if (res.locals) res.locals[EXPECTED_ERROR_LOCAL] = true;
    }
    if (res.headersSent) {
      res.end();
      return;
    }
    res.status(body.statusCode).json(body);
  }
}

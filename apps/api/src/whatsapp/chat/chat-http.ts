/** OWNER: C1. The inbox's own 422 answers, shaped like ZodPipe's (`validation` + issues): the client shows its usual text. */
import { UnprocessableEntityException } from '@nestjs/common';

/** 422 `validation` with one issue (`path`, `code`). */
export const invalid = (path: string, code: string): UnprocessableEntityException =>
  new UnprocessableEntityException({ code: 'validation', issues: [{ path, code }] });

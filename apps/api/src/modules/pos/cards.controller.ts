/** GET /api/students/cards?ids=1,2,3 | ?groupId= — the data the student cards «بطاقة الطالب» print (cards.ts). */
import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { POS_ERRORS, POS_LIMITS, type StudentCardsResponse } from '@ecms/shared';
import { Can } from '../../auth/decorators.js';
import { tableError } from '../../core/http/errors.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { tdb } from '../../core/tenancy/tenant-context.js';
import { teacherScope } from '../billing/access.js';
import { studentCardsData } from './cards.js';

/** ids are int4 in the database: a larger one is a malformed request (422), never a database error */
const INT4_MAX = 2_147_483_647;

export const StudentCardsQuerySchema = z.object({
  /** comma-separated student ids, at most POS_LIMITS.cardsMax */
  ids: z.string().trim().regex(/^\d{1,10}(,\d{1,10})*$/).optional()
    .transform((v) => (v === undefined ? undefined : v.split(',').map(Number)))
    .refine((v) => v === undefined || v.length <= POS_LIMITS.cardsMax, { message: 'too_many' })
    .refine((v) => v === undefined || v.every((id) => id >= 1 && id <= INT4_MAX), { message: 'id_out_of_range' }),
  groupId: z.coerce.number().int().positive().optional(),
});

@Controller('api/students/cards')
export class StudentCardsController {
  /** student:read; a teacher-limited user: their own groups only. Exactly one of ids / groupId (else 400). */
  @Get()
  @Can('student', 'read')
  cards(@Query(new ZodPipe(StudentCardsQuerySchema)) q: z.infer<typeof StudentCardsQuerySchema>): Promise<StudentCardsResponse> {
    if ((q.ids === undefined) === (q.groupId === undefined)) throw tableError(POS_ERRORS, 'cards_selection_invalid');
    return studentCardsData(tdb(), q, teacherScope());
  }
}

/**
 * «بيانات الدخول إلى التعلّم» (L-A2): @LearningStaff() — 404 learn_disabled until the platform lists the center. No
 * @Can: the permission is an OR the decorator cannot express — learning:manage OR portal:access, checked by the handler
 * (403 `forbidden`; the route inventory lists both routes as handler-checked). Untagged writes: 402 in read_only.
 *   POST   students/:id/credential  → 200 LrnCredentialIssued {code, pin, loginUrl} — the PIN shown ONCE; a reset ends
 *                                     the code identity's sessions; 404 learn_item_not_found for a missing student
 *   DELETE students/:id/credential  → 204 «إيقاف بيانات الدخول» (the PIN and the identity disabled, sessions ended)
 */
import { Controller, Delete, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import type { LrnCredentialIssued } from '@ecms/shared';
import { LearningStaff } from '../../auth/decorators.js';
import { disableCredential, issueCredential } from './credentials.service.js';

@LearningStaff()
@Controller('api/learning/students')
export class LearningCredentialsController {
  @Post(':id/credential')
  @HttpCode(200)
  issue(@Param('id', ParseIntPipe) id: number): Promise<LrnCredentialIssued> {
    return issueCredential(id);
  }

  @Delete(':id/credential')
  @HttpCode(204)
  disable(@Param('id', ParseIntPipe) id: number): Promise<void> {
    return disableCredential(id);
  }
}

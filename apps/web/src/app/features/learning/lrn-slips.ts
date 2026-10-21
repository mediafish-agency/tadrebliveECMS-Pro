import { Injectable } from '@angular/core';
import { correction, generate } from 'lean-qr';
import { toSvgDataURL } from 'lean-qr/extras/svg';
import type { LrnCredentialIssued } from '@ecms/shared';

/** A sign-in slip: the student, the code and the PIN (shown once), the login link. */
export interface LrnSlip extends LrnCredentialIssued {
  studentId: number;
  name: string;
}

/**
 * OWNER: L-W2. The PINs just issued, in memory only (never in a URL, storage or a log), for «طباعة» right after: the
 * student tab hands its slip to /print/learning/credentials (same tab, router navigation), which prints it and forgets
 * it. A reload loses them by design — reprinting means issuing new PINs.
 */
@Injectable({ providedIn: 'root' })
export class LrnSlipStore {
  private slips = new Map<number, LrnSlip>();

  keep(slip: LrnSlip): void {
    this.slips.set(slip.studentId, slip);
  }

  take(ids: number[]): LrnSlip[] {
    const out = ids.map((id) => this.slips.get(id)).filter((s): s is LrnSlip => !!s);
    for (const id of ids) this.slips.delete(id);
    return out;
  }
}

/** The slip's QR: the login link (code prefilled), error correction M; NEVER the PIN. An SVG data URL (img-src data:). */
export function slipQr(loginUrl: string): string {
  return toSvgDataURL(generate(loginUrl, { minCorrectionLevel: correction.M }), { on: 'black', off: 'white', pad: 4 });
}

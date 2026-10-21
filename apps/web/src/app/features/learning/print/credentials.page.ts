import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { LRN_TID, type M2O } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { AppContext } from '../../../core/context/app-context';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { ConfirmService } from '../../../shared/ui/confirm-dialog';
import { LearningApi } from '../learning-api';
import { LEARNING_SCOPE } from '../learning.scope';
import { LrnSlipStore, slipQr, type LrnSlip } from '../lrn-slips';

/** The ids of `?ids=1,2,3` (positive integers, ≤ 200, without duplicates). */
export function slipIds(raw: string | null): number[] {
  const out: number[] = [];
  for (const s of (raw ?? '').split(',')) {
    const n = Number(s.trim());
    if (Number.isInteger(n) && n > 0 && !out.includes(n)) out.push(n);
  }
  return out.slice(0, 200);
}

/**
 * OWNER: L-W2. /print/learning/credentials?ids= — the students' sign-in slips «بيانات الدخول إلى التعلّم» (§9.1): the
 * center, the student, the code, the PIN, the portal's address and the QR of the login link with the code prefilled
 * (the PIN is never in the QR). A PIN exists in clear only in the answer that issued it, so the slips come from the
 * student tab's in-memory hand-over (LrnSlipStore); for students without one the page offers to issue NEW PINs (each
 * reset ends that student's code sessions) — after a confirmation. Eight slips a page (A4), cut lines.
 */
@Component({
  selector: 'ecms-learning-credentials-print',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon],
  providers: [LEARNING_SCOPE],
  styles: `
    :host { display: block; background: var(--ecms-canvas); min-block-size: 100dvh; }
    .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3); padding: var(--ecms-space-4); }
    .toolbar h1 { margin: 0; font: var(--ecms-font-title); flex: 1; }
    .sheet { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0; max-inline-size: 210mm; margin-inline: auto; background: #fff; color: #000; }
    .slip { display: flex; gap: 12px; align-items: center; padding: 10mm 8mm; border: 1px dashed #999; break-inside: avoid; min-block-size: 64mm; box-sizing: border-box; }
    .slip img { inline-size: 30mm; block-size: 30mm; flex: none; image-rendering: pixelated; }
    .slip .center { font-weight: 700; font-size: 13pt; margin: 0 0 4px; }
    .slip .name { font-size: 12pt; margin: 0 0 6px; }
    .slip dl { display: grid; grid-template-columns: max-content auto; gap: 2px 8px; margin: 0 0 6px; }
    .slip dt { color: #444; font-size: 10pt; }
    .slip dd { margin: 0; font: 700 14pt / 1.3 ui-monospace, Menlo, Consolas, monospace; letter-spacing: 0.06em; }
    .slip .how { font-size: 9pt; color: #333; margin: 0; }
    .missing { max-inline-size: 720px; margin: var(--ecms-space-4) auto; }
    @media (max-width: 599.98px) { .sheet { grid-template-columns: minmax(0, 1fr); } }
    @media print {
      :host { background: #fff; }
      .no-print { display: none !important; }
      .sheet { max-inline-size: none; }
    }
  `,
  template: `
    <nav class="toolbar no-print" [attr.aria-label]="'learning.print.slipsToolbar' | transloco">
      <h1>{{ 'learning.print.slipsTitle' | transloco }}</h1>
      <button tuiButton type="button" appearance="accent" iconStart="@tui.printer" [disabled]="!slips().length" (click)="print()" [attr.data-testid]="LRN_TID.print.slipsPrint">{{ 'common.print' | transloco }}</button>
      <button tuiButton type="button" appearance="secondary" iconStart="@tui.languages" (click)="i18n.toggle()">{{ i18n.lang() === 'ar' ? 'English' : 'العربية' }}</button>
      <a tuiButton appearance="flat" routerLink="/learning">{{ 'learning.print.close' | transloco }}</a>
    </nav>
    @if (missing().length) {
      <div class="notice warn missing no-print" role="status" [attr.data-testid]="LRN_TID.print.slipsMissing">
        <tui-icon icon="@tui.key-round" />
        <div class="stack">
          <span>{{ 'learning.print.slipsMissing' | transloco: { n: missing().length } }}</span>
          <div><button tuiButton type="button" size="s" appearance="accent" [loading]="busy()" (click)="issueMissing()" [attr.data-testid]="LRN_TID.print.slipsIssue">{{ 'learning.print.slipsIssue' | transloco }}</button></div>
        </div>
      </div>
    }
    <main class="sheet" [attr.data-testid]="LRN_TID.print.slips" [attr.lang]="i18n.lang() === 'ar' ? 'ar-EG' : 'en'">
      @for (s of slips(); track s.studentId) {
        <section class="slip" [attr.data-testid]="LRN_TID.print.slip">
          <img [src]="qr(s)" [alt]="'learning.studentTab.qrAlt' | transloco" />
          <div>
            <p class="center">{{ center() }}</p>
            <p class="name">{{ s.name }}</p>
            <dl>
              <dt>{{ 'learning.studentTab.code' | transloco }}</dt><dd><bdi dir="ltr">{{ s.code }}</bdi></dd>
              <dt>{{ 'learning.studentTab.pin' | transloco }}</dt><dd><bdi dir="ltr">{{ s.pin }}</bdi></dd>
            </dl>
            <p class="how">{{ 'learning.print.slipHow' | transloco }} <bdi dir="ltr">{{ portalUrl(s) }}</bdi></p>
          </div>
        </section>
      }
    </main>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningCredentialsPrintPage {
  protected readonly LRN_TID = LRN_TID;
  protected readonly i18n = inject(I18nService);
  private readonly ctx = inject(AppContext);
  private readonly api = inject(LearningApi);
  private readonly models = inject(ModelApi);
  private readonly toast = inject(Toast);
  private readonly confirm = inject(ConfirmService);
  private readonly ids = slipIds(inject(ActivatedRoute).snapshot.queryParamMap.get('ids'));
  protected readonly slips = signal<LrnSlip[]>(inject(LrnSlipStore).take(this.ids));
  protected readonly missing = computed(() => this.ids.filter((id) => !this.slips().some((s) => s.studentId === id)));
  protected readonly busy = signal(false);
  protected readonly center = computed(() => this.i18n.l(this.ctx.displayName()));

  constructor() {
    void this.names();
  }

  /** the students' names (the engine's name_search) */
  private async names(): Promise<void> {
    if (!this.ids.length) return;
    try {
      const found = await firstValueFrom(this.models.nameSearch('student', { domain: ['id', 'in', this.ids] as never, limit: this.ids.length }));
      const by = new Map(found.map((m: M2O) => [m.id, m.display]));
      this.slips.update((list) => list.map((s) => ({ ...s, name: by.get(s.studentId) ?? s.name })));
      this.nameMap = by;
    } catch {
      /* the slips print without names */
    }
  }
  private nameMap = new Map<number, string>();

  protected qr(s: LrnSlip): string {
    return slipQr(s.loginUrl);
  }

  /** the portal's address shown in words (the login link without its query) */
  protected portalUrl(s: LrnSlip): string {
    try {
      const u = new URL(s.loginUrl);
      return `${u.host}${u.pathname}`;
    } catch {
      return s.loginUrl;
    }
  }

  protected async issueMissing(): Promise<void> {
    if (!(await this.confirm.ask({ title: this.i18n.t('learning.print.slipsIssueTitle'), message: this.i18n.t('learning.print.slipsIssueMessage', { n: this.missing().length }) }))) return;
    this.busy.set(true);
    try {
      for (const id of this.missing()) {
        const c = await this.api.issueCredential(id);
        this.slips.update((list) => [...list, { ...c, studentId: id, name: this.nameMap.get(id) ?? '' }]);
      }
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  protected print(): void {
    window.print();
  }
}

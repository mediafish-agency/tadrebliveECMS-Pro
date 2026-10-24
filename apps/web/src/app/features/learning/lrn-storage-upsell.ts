import { ChangeDetectionStrategy, Component, Injectable, computed, effect, inject, input, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { type TuiPortalContext } from '@taiga-ui/cdk';
import { TuiButton, TuiIcon, TuiLink, type TuiNotificationOptions, TuiNotificationService } from '@taiga-ui/core';
import { PolymorpheusComponent, injectContext } from '@taiga-ui/polymorpheus';
import type { LrnUsageMeter } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { CenterSubscriptionStore } from '../subscription/subscription.store';
import { quotaUpsellTarget, storageUpsell } from '../subscription/plans.view';
import { quotaRefusal, reservedNote, upsellAction, type UpsellAction } from './lrn-quota';
import { storageText } from '../subscription/plan-format';

/**
 * Phase 10's upsell on the «التعلّم» pages (docs/PHASE10-PLANS-PLAN.md §3.6 flow 10, decision 7: nothing is ever
 * deleted). OWNER: W1 (the upsell hunks of features/learning).
 *  - `quotaRefusal(err)`: an upload refused with 409 `learn_quota_exceeded` and its details (B2: `upsell` addon | upgrade
 *    | contact, `owner`).
 *  - `LrnQuotaToast.show(err)`: that refusal as «امتلأت مساحة التعلّم، فلم يُرفع الملف…» with the way out — the owner:
 *    «زيادة المساحة» (the change dialog, `/subscription?change=storage`), «ترقية إلى باقة التعلّم وزيادة المساحة»
 *    (`?change=upgrade-storage`: the upgrade with one more pack — the second review, F2 item 6: the upgrade alone frees no
 *    room), «اختيار الباقة والمساحة» (a trial: the checkout — and the sentence that packs bought now apply from the
 *    trial's end, D13), founding: «تواصل مع فريق ECMS Pro»; everyone else: «اطلب من مالك المركز زيادة المساحة». Q1: when
 *    videos being processed hold part of the room, «مساحة محجوزة لفيديوهات قيد المعالجة: …، وتُحرَّر عند اكتمالها.»
 *    (the 409's `videoReserved`). Any other error is left to the caller (false).
 *  - `<ecms-lrn-storage-upsell>`: under the storage meter (the overview, the media page) — the plan's part and the packs'
 *    (the owner's `planState`), «اقتربت مساحة التعلّم من الامتلاء» from 90 % / «امتلأت مساحة التعلّم» at 100 %, and the
 *    same way out.
 */

interface QuotaToastData {
  body: string;
  action: UpsellAction;
  text: string;
}

/** The toast's body: the refusal, then the link (the owner) or the sentence (the others). */
@Component({
  selector: 'ecms-lrn-quota-toast',
  imports: [TuiLink],
  template: `
    <span class="body">{{ ctx.data.body }}</span>
    @if (ctx.data.action.kind === 'link') {
      <button tuiLink type="button" class="go" (click)="go()" data-testid="lrn-quota-upsell">{{ ctx.data.text }}</button>
    } @else {
      <span class="hint" data-testid="lrn-quota-upsell">{{ ctx.data.text }}</span>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
    .body { overflow-wrap: anywhere; }
    .go { font-weight: 500; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class LrnQuotaToastBody {
  protected readonly ctx = injectContext<TuiPortalContext<TuiNotificationOptions<QuotaToastData>, void>>();
  private readonly router = inject(Router);

  go(): void {
    void this.router.navigate(['/subscription'], { queryParams: this.ctx.data.action.query ?? {} });
    this.ctx.$implicit.complete();
  }
}

/** Shows an upload's 409 learn_quota_exceeded with its upsell (true), or leaves any other error to the caller (false). */
@Injectable({ providedIn: 'root' })
export class LrnQuotaToast {
  private readonly notify = inject(TuiNotificationService);
  private readonly i18n = inject(I18nService);
  private readonly auth = inject(AuthService);
  private readonly subscription = inject(CenterSubscriptionStore);
  private readonly date = new AppDatePipe();

  show(err: unknown): boolean {
    const r = quotaRefusal(err);
    if (!r) return false;
    const owner = r.owner ?? !!this.auth.user()?.isOwner;
    const view = owner ? this.subscription.view() : null;
    const action = upsellAction(quotaUpsellTarget(r.upsell, view), owner, view?.state === 'trialing' ? view.trialEndsAt : null);
    const note = action.note ? ` ${this.i18n.t(action.note.key, { date: this.date.transform(action.note.date) })}` : '';
    const held = reservedNote(r, this.i18n.lang(), this.i18n.numerals());
    const reserved = held ? ` ${this.i18n.t(held.key, held.params)}` : '';
    const data: QuotaToastData = { body: this.i18n.t('learning.storage.refused') + reserved + note, action, text: this.i18n.t(action.label) };
    this.notify
      .open(new PolymorpheusComponent(LrnQuotaToastBody), { label: this.i18n.t('learning.storage.fullTitle'), data, appearance: 'warning', icon: '@tui.hard-drive', autoClose: 12_000, closable: true } as never)
      .subscribe();
    return true;
  }
}

/**
 * Under a storage meter: the plan's and the packs' parts (the owner), the warning from 90 %, and the way out. Renders
 * nothing below 90 % for staff (only the owner gets «زيادة المساحة» all the time).
 */
@Component({
  selector: 'ecms-lrn-storage-upsell',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!onlyWhenNear()) {
      @if (split(); as s) { <span class="split" data-testid="lrn-storage-split">{{ s }}</span> }
    }
    @if (level() !== 'ok') {
      <div class="notice" [class.warn]="level() === 'warn'" [class.bad]="level() === 'full'" role="status" data-testid="lrn-storage-level" [attr.data-level]="level()">
        <tui-icon icon="@tui.hard-drive" /><span>{{ (level() === 'full' ? 'learning.storage.full' : 'learning.storage.near') | transloco }}</span>
      </div>
    }
    @if ((owner() && !onlyWhenNear()) || level() !== 'ok') {
      @switch (action().kind) {
        @case ('link') {
          <a tuiButton size="s" [appearance]="level() === 'ok' ? 'secondary' : 'accent'" iconStart="@tui.hard-drive-upload" class="go" routerLink="/subscription"
             [queryParams]="action().query" data-testid="lrn-storage-more">{{ action().label | transloco }}</a>
        }
        @default { <p class="hint" data-testid="lrn-storage-more">{{ action().label | transloco }}</p> }
      }
      @if (note(); as n) { <p class="hint" data-testid="lrn-storage-note">{{ n }}</p> }
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; align-items: flex-start; gap: var(--ecms-space-2); }
    :host:empty { display: none; }
    .split { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .notice { align-self: stretch; }
    .hint { margin: 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); }
  `,
})
export class LrnStorageUpsell {
  private readonly auth = inject(AuthService);
  private readonly i18n = inject(I18nService);
  private readonly subscription = inject(CenterSubscriptionStore);
  readonly meter = input.required<LrnUsageMeter>();
  /** the media page: nothing until the storage is 90 % used */
  readonly onlyWhenNear = input(false);

  protected readonly owner = computed(() => !!this.auth.user()?.isOwner);
  protected readonly level = computed<'ok' | 'warn' | 'full'>(() => {
    const m = this.meter();
    const used = m.used + (m.reserved ?? 0);
    if (!(m.limit > 0)) return 'ok';
    return used >= m.limit ? 'full' : used / m.limit >= 0.9 ? 'warn' : 'ok';
  });
  private readonly date = new AppDatePipe();
  /** a full or nearly full storage on Basic / in the grace: the upgrade comes with a pack (F2 item 6) */
  protected readonly action = computed(() => {
    const v = this.owner() ? this.subscription.view() : null;
    const t = storageUpsell(v);
    return upsellAction(t === 'upgrade' && this.level() !== 'ok' ? 'upgradeStorage' : t, this.owner(), v?.state === 'trialing' ? v.trialEndsAt : null);
  });
  /** a trial's packs apply from its end (D13) — said under the link */
  protected readonly note = computed(() => {
    const n = this.action().note;
    return n ? this.i18n.t(n.key, { date: this.date.transform(n.date) }) : null;
  });
  /** «5 جيجابايت من الباقة + 10 جيجابايت مساحة إضافية» — the owner's plan state knows the parts */
  protected readonly split = computed(() => {
    const s = this.owner() ? this.subscription.view()?.planState?.learningStorage : null;
    if (!s || !(s.addonBytes > 0)) return null;
    const lang = this.i18n.lang();
    return this.i18n.t('learning.storage.split', { base: storageText(s.baseBytes, lang), extra: storageText(s.addonBytes, lang) });
  });

  constructor() {
    // the owner's plan state (the shell's banner loads it too: one request per sign-in)
    effect(() => {
      if (this.owner()) untracked(() => void this.subscription.ensure());
    });
  }
}

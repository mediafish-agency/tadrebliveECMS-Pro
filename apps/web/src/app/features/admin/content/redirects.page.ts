import { ChangeDetectionStrategy, Component, Injector, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSegmented } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { CMS_REDIRECT_CODES, CMS_REDIRECT_LIMITS, cmsRedirectFrom, isSafeRedirectTo, type CmsRedirectCode, type L } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { ModelApi } from '../../../core/api/model-api.service';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { EcmsDialogs, dialogContext } from '../../../core/ui/dialogs';
import { PageHeader } from '../../../core/ui/page-header';
import { ListView } from '../../../engine/list/list-view';
import { httpStatus } from '../../../shared/site-editor/draft-saver';
import { CMS_TID } from './cms-tid';
import { LabelFor } from '../../../shared/site-editor/label-for';

export const REDIRECT_MODEL = 'cms-redirect';

/** The editable fields of a `cms_redirects` row. */
export interface RedirectRow {
  id?: number;
  fromPath: string;
  toPath: string;
  code: CmsRedirectCode;
  auto?: boolean;
}

/** What keeps a redirect from being saved: the API's rules (cms.ts cmsRedirectFrom / isSafeRedirectTo), checked first here. */
export function redirectProblems(r: Pick<RedirectRow, 'fromPath' | 'toPath'>): { from?: string; to?: string } {
  const out: { from?: string; to?: string } = {};
  const from = cmsRedirectFrom(r.fromPath);
  if (!r.fromPath.trim()) out.from = 'required';
  else if (from === null) out.from = 'invalid';
  else if (from === '/' || from === '/en') out.from = 'home';
  const to = r.toPath.trim();
  if (!to) out.to = 'required';
  else if (!isSafeRedirectTo(to)) out.to = 'invalid';
  else if (from !== null && cmsRedirectFrom(to) === from) out.to = 'same';
  return out;
}

/**
 * A stored path as the owner typed it: the API keeps redirects in their WHATWG serialization (`/مقال` →
 * `/%D9%85%D9%82%D8%A7%D9%84`), which the dialog shows decoded; saving serializes it again to the same value.
 */
export function displayPath(stored: string): string {
  try {
    return decodeURI(stored);
  } catch {
    return stored;
  }
}

/** The API's own refusals of a redirect (422 `issues`: a duplicate source, a loop through other redirects…) by field. */
export function redirectServerErrors(err: unknown): { from?: L; to?: L } | null {
  const issues = (err as { error?: { issues?: unknown } } | null)?.error?.issues;
  if (httpStatus(err) !== 422 || !Array.isArray(issues)) return null;
  const out: { from?: L; to?: L } = {};
  for (const i of issues as { path?: unknown; message?: unknown }[]) {
    const m = i.message as L | undefined;
    if (!m || typeof m.ar !== 'string') continue;
    if (i.path === 'fromPath') out.from ??= m;
    else if (i.path === 'toPath') out.to ??= m;
  }
  return out.from || out.to ? out : null;
}

/** «إعادة توجيه جديدة» / «تعديل إعادة التوجيه»: from a path on this site to a path or an https address; 301 or 302. */
@Component({
  selector: 'ecms-redirect-dialog',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiError, TuiIcon, TuiInput, TuiLabel, LabelFor, TuiSegmented, TuiTextfield],
  template: `
    <div class="dialog-form">
      @if (row().auto) { <p class="notice"><tui-icon icon="@tui.sparkles" /><span>{{ 'cms.redirects.autoNote' | transloco }}</span></p> }
      <div class="field">
        <tui-textfield iconStart="@tui.corner-down-left" [invalid]="touched() && !!problems().from">
          <label tuiLabel>{{ 'cms.redirects.from' | transloco }}</label>
          <input tuiInput dir="ltr" autocomplete="off" spellcheck="false" placeholder="/old-page" [maxlength]="limits.fromMax" [ngModel]="row().fromPath"
                 (ngModelChange)="patch({ fromPath: $event })" (blur)="touched.set(true)" data-testid="cms-redirect-from" />
        </tui-textfield>
        @if (touched() && problems().from) { <tui-error [error]="('cms.redirects.fromError.' + problems().from) | transloco" /> }
        @else if (server()?.from; as m) { <tui-error [error]="i18n.l(m)" data-testid="cms-redirect-from-error" /> }
        @else { <small class="field-hint">{{ 'cms.redirects.fromHint' | transloco }}</small> }
      </div>
      <div class="field">
        <tui-textfield iconStart="@tui.corner-up-right" [invalid]="touched() && !!problems().to">
          <label tuiLabel>{{ 'cms.redirects.to' | transloco }}</label>
          <input tuiInput dir="ltr" autocomplete="off" spellcheck="false" placeholder="/pricing" [maxlength]="limits.toMax" [ngModel]="row().toPath"
                 (ngModelChange)="patch({ toPath: $event })" (blur)="touched.set(true)" data-testid="cms-redirect-to" />
        </tui-textfield>
        @if (touched() && problems().to) { <tui-error [error]="('cms.redirects.toError.' + problems().to) | transloco" /> }
        @else if (server()?.to; as m) { <tui-error [error]="i18n.l(m)" data-testid="cms-redirect-to-error" /> }
        @else { <small class="field-hint">{{ 'cms.redirects.toHint' | transloco }}</small> }
      </div>
      <div class="field">
        <span class="label">{{ 'cms.redirects.code' | transloco }}</span>
        <tui-segmented size="s" class="codes" [activeItemIndex]="codes.indexOf(row().code)" (activeItemIndexChange)="patch({ code: codes[$event]! })">
          @for (c of codes; track c) { <button type="button"><bdi dir="ltr">{{ c }}</bdi>&nbsp;{{ ('cms.redirects.codeName.' + c) | transloco }}</button> }
        </tui-segmented>
        <small class="field-hint">{{ ('cms.redirects.codeHint.' + row().code) | transloco }}</small>
      </div>
      <div class="dialog-actions">
        @if (row().id && canDelete) {
          <button tuiButton type="button" appearance="secondary-destructive" class="del" [disabled]="busy()" (click)="ctx.close({ deleted: true })">{{ 'common.delete' | transloco }}</button>
        }
        <button tuiButton type="button" appearance="secondary" [disabled]="busy()" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="button" appearance="accent" [loading]="busy()" [disabled]="!valid()" (click)="save()" data-testid="cms-redirect-save">{{ 'common.save' | transloco }}</button>
      </div>
    </div>
  `,
  styles: `
    .label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .codes { align-self: flex-start; }
    .del { margin-inline-end: auto; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RedirectDialog {
  protected readonly ctx = dialogContext<{ row: RedirectRow; canDelete: boolean }, { saved: true } | { deleted: true }>();
  private readonly model = inject(ModelApi);
  private readonly toast = inject(Toast);
  protected readonly i18n = inject(I18nService);
  protected readonly limits = CMS_REDIRECT_LIMITS;
  protected readonly codes = CMS_REDIRECT_CODES;
  protected readonly canDelete = this.ctx.data.canDelete;
  protected readonly row = signal<RedirectRow>({
    ...this.ctx.data.row, fromPath: displayPath(this.ctx.data.row.fromPath), toPath: displayPath(this.ctx.data.row.toPath),
  });
  /** what the API refused in the last save, shown under its field until that field changes */
  protected readonly server = signal<{ from?: L; to?: L } | null>(null);
  protected readonly touched = signal(!!this.ctx.data.row.id);
  protected readonly busy = signal(false);
  protected readonly problems = computed(() => redirectProblems(this.row()));
  protected readonly valid = computed(() => !this.problems().from && !this.problems().to);

  protected patch(p: Partial<RedirectRow>): void {
    this.row.set({ ...this.row(), ...p });
    const s = this.server();
    if (s && ('fromPath' in p || 'toPath' in p)) {
      const left = { from: 'fromPath' in p ? undefined : s.from, to: 'toPath' in p ? undefined : s.to };
      this.server.set(left.from || left.to ? left : null);
    }
  }

  protected async save(): Promise<void> {
    if (!this.valid() || this.busy()) return;
    const r = this.row();
    const values = { fromPath: cmsRedirectFrom(r.fromPath)!, toPath: r.toPath.trim(), code: r.code };
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      if (r.id) await firstValueFrom(this.model.update(REDIRECT_MODEL, r.id, values));
      else await firstValueFrom(this.model.create(REDIRECT_MODEL, values));
      this.ctx.close({ saved: true });
    } catch (e) {
      const server = redirectServerErrors(e);
      this.server.set(server);
      if (!server) this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}

/**
 * /admin/content/redirects «إعادة التوجيه»: the site's redirects (the engine model `cms-redirect`): old addresses sent
 * to new ones with 301 (permanent) or 302 (temporary). Changing the address of a published page or post adds a 301
 * by itself («تلقائية»). A row opens the dialog to edit or delete it.
 */
@Component({
  selector: 'ecms-cms-redirects-page',
  imports: [TranslocoPipe, TuiButton, TuiIcon, PageHeader, ListView],
  providers: [provideTranslocoScope('cms')],
  template: `
    <section class="page">
      <ecms-page-header [title]="'cms.redirects.title' | transloco" [subtitle]="'cms.redirects.subtitle' | transloco">
        @if (canCreate()) {
          <button tuiButton type="button" appearance="accent" iconStart="@tui.plus" [attr.data-testid]="CMS_TID.newRedirect" (click)="open(null)">{{ 'cms.redirects.new' | transloco }}</button>
        }
      </ecms-page-header>
      <p class="notice"><tui-icon icon="@tui.info" /><span>{{ 'cms.redirects.autoHint' | transloco }}</span></p>
      <div class="card flush">
        <ecms-list-view [model]="model" [embedded]="true" [createAction]="false" [refresh]="version()" [columns]="columns" (rowOpen)="open($event)" />
      </div>
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CmsRedirectsPage {
  protected readonly CMS_TID = CMS_TID;
  protected readonly model = REDIRECT_MODEL;
  protected readonly columns = ['fromPath', 'toPath', 'code', 'auto', 'createdAt'];
  private readonly auth = inject(AuthService);
  private readonly api = inject(ModelApi);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  private readonly injector = inject(Injector);
  protected readonly version = signal(0);
  protected readonly canCreate = computed(() => (this.auth.user(), this.auth.can(`${REDIRECT_MODEL}:create`)));
  private readonly canUpdate = computed(() => (this.auth.user(), this.auth.can(`${REDIRECT_MODEL}:update`)));
  private readonly canDelete = computed(() => (this.auth.user(), this.auth.can(`${REDIRECT_MODEL}:delete`)));

  protected async open(rec: Record<string, unknown> | null): Promise<void> {
    if (rec && !this.canUpdate()) return;
    const row: RedirectRow = rec
      ? { id: rec['id'] as number, fromPath: String(rec['fromPath'] ?? ''), toPath: String(rec['toPath'] ?? ''), code: rec['code'] === 302 ? 302 : 301, auto: !!rec['auto'] }
      : { fromPath: '', toPath: '', code: 301 };
    const res = await this.dialogs.open<{ saved: true } | { deleted: true }>(RedirectDialog, {
      data: { row, canDelete: this.canDelete() }, label: this.i18n.t(rec ? 'cms.redirects.editTitle' : 'cms.redirects.newTitle'), size: 'm', injector: this.injector,
    });
    if (!res) return;
    if ('deleted' in res && row.id) {
      const ok = await this.confirm.ask({
        title: this.i18n.t('cms.redirects.deleteTitle'), message: displayPath(row.fromPath), danger: true, icon: 'trash-2', confirmText: this.i18n.t('common.delete'),
      });
      if (!ok) return;
      try {
        await firstValueFrom(this.api.remove(REDIRECT_MODEL, row.id));
        this.toast.success(this.i18n.t('cms.redirects.deleted'));
      } catch (e) {
        this.toast.error(e);
      }
    } else this.toast.success(this.i18n.t('common.saved'));
    this.version.update((n) => n + 1);
  }
}

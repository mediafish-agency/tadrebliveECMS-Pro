import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TuiButton, TuiDataList, TuiDropdown, TuiHint } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiProgress, TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TID } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { PageTitle } from '../../core/layout/page-title.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LabelPipe, NumPipe } from '../../core/i18n/pipes';
import { ConfirmService } from '../../shared/ui/confirm-dialog';
import { EmptyState } from '../../shared/ui/empty-state';
import { statusField } from '../domain/model-meta';
import { RecordNav } from '../domain/record-nav';
import { decodeJson } from '../domain/url-state';
import { FormStore } from './form-store';
import { Statusbar } from './statusbar';

/** Reuse a FormStore provided by the custom form itself (so it can inject it), else create one. */
export function provideFormStore() {
  return { provide: FormStore, useFactory: () => inject(FormStore, { skipSelf: true, optional: true }) ?? new FormStore() };
}

/**
 * OWNER: F2. Frame for custom forms: breadcrumbs › .signal-title, record pager, Discard (secondary) / Save (the accent CTA),
 * ⋮ archive/delete, statusbar. Add class="sectioned" when the content brings its own section cards.
 * PUBLIC CONTRACT (used by F3):
 *   <ecms-form-shell model="student" [recordId]="recordId()">
 *     <div formHeader>…stat buttons…</div>
 *     …<ecms-field name="nameAr" /> inside your own layout (tabs etc.)…
 *   </ecms-form-shell>
 * Provides FormStore to its content (reusing one the parent provides). New-record defaults come from [defaults] and
 * the route's ?defaults=base64url(JSON) (embedded lists' "New").
 */
@Component({
  selector: 'ecms-form-shell',
  imports: [
    RouterLink, TuiBadge, TuiButton, TuiButtonLoading, TuiDataList, TuiDropdown, TuiHint, TuiProgress, TuiSkeleton,
    TranslocoDirective, LabelPipe, NumPipe, EmptyState, Statusbar,
  ],
  // FormStore is shared with the projected content; the 'engine' i18n scope is for the shell's own view only —
  // as a plain provider it would shadow the scope of custom forms (groups, students…) for their projected parts.
  providers: [provideFormStore()],
  viewProviders: [provideTranslocoScope('engine')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ecms-canvas enter', '(document:keydown)': 'onKey($event)' },
  styleUrl: './form-shell.scss',
  templateUrl: './form-shell.html',
})
export class FormShell {
  readonly model = input.required<string>();
  readonly recordId = input.required<string>();
  readonly defaults = input<Record<string, unknown> | null>(null);

  protected readonly store = inject(FormStore);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private nav = inject(RecordNav);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly tid = TID;

  protected readonly position = computed(() => this.nav.position(this.store.model(), this.store.recordId()));
  protected readonly hasStatus = computed(() => {
    const m = this.store.meta();
    return !!m && !!statusField(m);
  });
  protected readonly showSave = computed(() => this.store.canWrite() && (this.store.isNew() || this.store.dirty()));
  /** first load of an existing record: skeleton instead of empty fields */
  protected readonly loadingFirst = computed(() => this.store.loading() && !this.store.record() && !this.store.isNew());
  protected readonly skeleton = [0, 1, 2, 3, 4, 5];
  protected readonly moreOpen = signal(false);

  constructor() {
    effect(() => {
      const model = this.model();
      const raw = this.recordId();
      const defaults = this.defaults();
      untracked(() => {
        const id = raw === 'new' || !raw ? 'new' : Number(raw);
        if (id !== 'new' && !Number.isFinite(id)) {
          this.store.notFound.set(true);
          return;
        }
        void this.store.init(model, id, id === 'new' ? { ...this.routeDefaults(), ...defaults } : undefined);
      });
    });
    // the record's name is the tab title («أحمد علي · …»), as on a page with a header; until it loads (and for a new
    // record) the menu's title stays — which a page opened directly (reload, link) does not get from the shell
    const pageTitle = inject(PageTitle);
    effect(() => {
      const name = this.store.record() ? this.store.displayName() : '';
      if (name) untracked(() => pageTitle.set(name));
    });
  }

  private routeDefaults(): Record<string, unknown> {
    const v = decodeJson(this.route.snapshot.queryParamMap.get('defaults'));
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  }

  protected listLink(): string[] {
    return ['/m', this.model()];
  }

  protected async save(): Promise<void> {
    await this.store.save();
  }

  protected discard(): void {
    if (this.store.isNew()) {
      this.store.discard();
      void this.router.navigate(this.listLink());
      return;
    }
    this.store.discard();
  }

  protected async remove(): Promise<void> {
    this.moreOpen.set(false);
    const ok = await this.confirm.ask({
      title: this.i18n.t('engine.form.confirmDelete'),
      message: this.store.displayName(),
      danger: true,
      confirmText: this.i18n.t('common.delete'),
    });
    if (!ok) return;
    try {
      await this.store.remove();
      this.toast.success(this.i18n.t(this.store.meta()?.archivable ? 'engine.form.archived' : 'engine.form.deleted'));
      void this.router.navigate(this.listLink());
    } catch (e) {
      this.toast.error(e);
    }
  }

  protected async setActive(active: boolean): Promise<void> {
    this.moreOpen.set(false);
    try {
      await this.store.setActive(active);
      this.toast.success(this.i18n.t(active ? 'engine.form.unarchived' : 'engine.form.archived'));
    } catch (e) {
      this.toast.error(e);
    }
  }

  protected async step(dir: 1 | -1): Promise<void> {
    const id = this.store.recordId();
    if (id === null) return;
    const next = await this.nav.neighbour(this.store.model(), id, dir);
    if (next !== null && next !== id) void this.router.navigate(['/m', this.store.model(), next]);
  }

  protected retry(): void {
    void this.store.reload();
  }

  /** Alt+S save · Alt+←/→ previous/next record (mirrored in RTL). event.code = layout independent. */
  protected onKey(e: KeyboardEvent): void {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
    if (e.code === 'KeyS') {
      e.preventDefault();
      if (this.store.canWrite()) void this.save();
      return;
    }
    if ((e.code === 'ArrowLeft' || e.code === 'ArrowRight') && this.position()) {
      e.preventDefault();
      const forward = (e.code === 'ArrowLeft') === (this.i18n.dir() === 'rtl');
      void this.step(forward ? 1 : -1);
    }
  }
}

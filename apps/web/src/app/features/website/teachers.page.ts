import { ChangeDetectionStrategy, Component, Injector, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiSwitch } from '@taiga-ui/kit';
import { catchError, firstValueFrom, map, of } from 'rxjs';
import { TID, type TeacherProfileDto } from '@ecms/shared';
import { ModelApi } from '../../core/api/model-api.service';
import { initialsOf } from '../../core/layout/user-menu';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { LabelPipe } from '../../core/i18n/pipes';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { EmptyState } from '../../shared/ui/empty-state';
import { teacherPhotoShown, teacherProblems, teacherWrite } from './profile-model';
import { TeacherDialog, type TeacherDialogData } from './teacher.dialog';
import { WebsiteApi } from './website-api';

/**
 * «المدرسون» on the website (docs/SAAS-DESIGN.md §6): every teacher of the center with its public profile — shown or
 * not on /teachers, the public name and address, the photo only with the teacher's consent. teacher:update + site:edit
 * (the tab is hidden otherwise); the API checks both again.
 */
@Component({
  selector: 'ecms-website-teachers',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiIcon, TuiLoader, TuiSwitch, LabelPipe, EmptyState],
  template: `
    <section class="card">
      <header class="section-header">
        <span class="section-icon"><tui-icon icon="@tui.book-user" /></span>
        <div class="heads"><h2>{{ 'website.nav.teachers' | transloco }}</h2><div class="hint">{{ 'website.teachers.hint' | transloco }}</div></div>
      </header>
      <tui-loader [loading]="loading()" [overlay]="true">
        @if (error()) {
          <ecms-empty-state icon="cloud-off" [title]="'website.teachers.loadError' | transloco" [message]="'errors.generic' | transloco">
            <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" (click)="load()">{{ 'common.retry' | transloco }}</button>
          </ecms-empty-state>
        } @else if (!loading() && !rows().length) {
          <ecms-empty-state icon="book-user" [title]="'website.teachers.empty' | transloco" [message]="'website.teachers.emptyHint' | transloco" />
        } @else {
          <ul class="list" role="list">
            @for (r of rows(); track r.p.teacherId) {
              <li class="row" [attr.data-testid]="TID.website.teacherRow(r.p.teacherId)">
                <span class="avatar" aria-hidden="true">{{ initials(r.name) }}</span>
                <div class="who">
                  <span class="name">{{ (r.p.displayName | l) || r.name }}</span>
                  <span class="meta">
                    @if (r.name && r.name !== (r.p.displayName | l)) { <bdi>{{ r.name }}</bdi> · }
                    <bdi dir="ltr">{{ r.p.slug ? '/teachers/' + r.p.slug : ('website.teachers.noAddress' | transloco) }}</bdi>
                    @if (r.p.photoMediaId) { · <tui-icon [icon]="r.photo ? '@tui.image' : '@tui.image-off'" class="mini" />{{ (r.photo ? 'website.teachers.photoShown' : 'website.teachers.photoHiddenShort') | transloco }} }
                  </span>
                </div>
                <label class="vis">
                  <input tuiSwitch type="checkbox" [ngModel]="shown(r.p)" [disabled]="busy() === r.p.teacherId" (ngModelChange)="setVisible(r.p, !!$event)"
                         [attr.data-testid]="TID.website.teacherVisible(r.p.teacherId)" />
                  <span>{{ (r.p.visible ? 'website.shown' : 'website.hidden') | transloco }}</span>
                </label>
                <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.pencil" (click)="edit(r.p, r.name)">{{ 'common.edit' | transloco }}</button>
              </li>
            }
          </ul>
        }
      </tui-loader>
    </section>
  `,
  styles: `
    .list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .row { display: flex; align-items: center; gap: var(--ecms-space-3); padding: var(--ecms-space-3) 0; border-block-end: 1px solid var(--ecms-border); }
    .row:last-child { border-block-end: 0; }
    .avatar { display: grid; place-items: center; inline-size: 40px; block-size: 40px; border-radius: 50%; background: var(--ecms-ink); color: var(--ecms-on-ink);
      font: var(--ecms-font-label); flex: none; }
    .who { flex: 1; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .name { font-weight: 500; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .meta { font: var(--ecms-font-caption); color: var(--ecms-text-2); overflow-wrap: anywhere; }
    .mini { font-size: 14px; vertical-align: middle; margin-inline-end: 2px; }
    .vis { display: inline-flex; align-items: center; gap: 6px; font: var(--ecms-font-caption); color: var(--ecms-text-2); cursor: pointer; flex: none; }
    @media (max-width: 479.98px) { .vis span { display: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WebsiteTeachersPage {
  protected readonly TID = TID;
  private readonly api = inject(WebsiteApi);
  private readonly models = inject(ModelApi);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  private readonly injector = inject(Injector);
  protected readonly loading = signal(true);
  protected readonly error = signal(false);
  protected readonly busy = signal<number | null>(null);
  private readonly profiles = signal<TeacherProfileDto[]>([]);
  private readonly names = signal<ReadonlyMap<number, string>>(new Map());

  protected readonly rows = computed(() =>
    this.profiles().map((p) => ({ p, name: this.names().get(p.teacherId) ?? '', photo: teacherPhotoShown(p) }))
      .sort((a, b) => a.p.sort - b.p.sort || a.name.localeCompare(b.name, 'ar')));

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(false);
    try {
      const profiles = await firstValueFrom(this.api.teachers());
      // A5's rows carry the teacher's own name; an older answer without it falls back to the teacher records
      const names = new Map(profiles.filter((p) => p.name).map((p) => [p.teacherId, typeof p.name === 'string' ? p.name : this.i18n.l(p.name)] as const));
      if (names.size < profiles.length) {
        const rows = await firstValueFrom(this.models.search<{ nameAr: string }>('teacher', { fields: ['nameAr'], limit: 200 }).pipe(
          map((r) => r.records), catchError(() => of([] as { id: number; nameAr: string }[])),
        ));
        for (const t of rows) if (!names.has(t.id)) names.set(t.id, t.nameAr);
      }
      this.profiles.set(profiles);
      this.names.set(names);
    } catch {
      this.error.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  protected readonly initials = initialsOf;

  /** the switch as shown: what was just switched while it saves, else the stored state */
  private readonly switched = signal<ReadonlyMap<number, boolean>>(new Map());
  protected shown(p: TeacherProfileDto): boolean {
    return this.switched().get(p.teacherId) ?? p.visible;
  }
  private show(id: number, v: boolean | null): void {
    this.switched.update((m) => { const n = new Map(m); if (v === null) n.delete(id); else n.set(id, v); return n; });
  }

  protected async setVisible(p: TeacherProfileDto, visible: boolean): Promise<void> {
    this.show(p.teacherId, visible);
    // a profile without its address or public name opens the dialog first
    if (visible && teacherProblems(p).length) {
      await this.edit({ ...p, visible: true }, this.names().get(p.teacherId) ?? '');
      return;
    }
    this.busy.set(p.teacherId);
    try {
      this.replace(await firstValueFrom(this.api.saveTeacher(p.teacherId, { ...teacherWrite(p), visible })));
      this.show(p.teacherId, null);
    } catch (err) {
      this.toast.error(err);
      // back to the stored state (a value change, so the switch is redrawn)
      this.show(p.teacherId, p.visible);
    } finally {
      this.busy.set(null);
    }
  }

  protected async edit(p: TeacherProfileDto, name: string): Promise<void> {
    const saved = await this.dialogs.open<TeacherProfileDto, TeacherDialogData>(TeacherDialog, {
      data: { profile: p, name }, label: this.i18n.t('website.teachers.editTitle', { name: name || this.i18n.l(p.displayName) }), size: 'l', injector: this.injector,
    });
    if (saved) this.replace(saved);
    // the switch shows what is stored again (cancelled: off as before)
    this.show(p.teacherId, saved ? null : this.profiles().find((x) => x.teacherId === p.teacherId)?.visible ?? false);
  }

  private replace(p: TeacherProfileDto): void {
    this.profiles.update((list) => list.map((x) => (x.teacherId === p.teacherId ? p : x)));
  }
}

import { ChangeDetectionStrategy, Component, Injector, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiBadge, TuiStatus, TuiSwitch } from '@taiga-ui/kit';
import { catchError, firstValueFrom, map, of } from 'rxjs';
import { SEAT_BUCKET_LABELS, TID, type GroupPublicDto, type SeatBucket } from '@ecms/shared';
import { ModelApi } from '../../core/api/model-api.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LabelPipe } from '../../core/i18n/pipes';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { EmptyState } from '../../shared/ui/empty-state';
import { GroupDialog, type GroupDialogData } from './group.dialog';
import { feeShown, groupProblems, groupPublished, groupWrite, m2oText, seatsShown } from './profile-model';
import { WebsiteApi } from './website-api';
import { WebsiteStore } from './website.store';

interface GroupInfo {
  name: string;
  subject: string;
  grade: string;
  teacher: string;
  active: boolean;
  enrolled: number | null;
  capacity: number | null;
}

const SEAT_APPEARANCE: Record<SeatBucket, string> = { available: 'positive', limited: 'warning', full: 'negative' };

/**
 * «المجموعات الدراسية» on the website (docs/SAAS-DESIGN.md §6): which groups are published courses (each by its own
 * switch, or every active one under «نشر المجموعات النشطة تلقائيًا»), their public text and address, and what visitors
 * read about the fee (hidden by default) and the seats (only a bucket: «متاح» / «أماكن محدودة» / «مكتمل», never the
 * numbers). group:update + site:edit (the tab is hidden otherwise).
 */
@Component({
  selector: 'ecms-website-groups',
  imports: [FormsModule, TranslocoPipe, TuiBadge, TuiButton, TuiIcon, TuiLoader, TuiStatus, TuiSwitch, LabelPipe, EmptyState],
  template: `
    <section class="card">
      <header class="section-header">
        <span class="section-icon"><tui-icon icon="@tui.users" /></span>
        <div class="heads"><h2>{{ 'website.nav.groups' | transloco }}</h2><div class="hint">{{ 'website.groups.hint' | transloco }}</div></div>
      </header>
      <div class="explain" [attr.data-testid]="TID.website.area('groups-rules')">
        <p><tui-icon icon="@tui.wallet" /><span>{{ (settings()?.showFees ? 'website.groups.feesOn' : 'website.groups.feesOff') | transloco }}</span></p>
        <p><tui-icon icon="@tui.armchair" /><span>{{ (settings()?.showSeats ? 'website.groups.seatsOn' : 'website.groups.seatsOff') | transloco }}</span></p>
        @if (settings()?.autoPublishGroups) { <p><tui-icon icon="@tui.zap" /><span>{{ 'website.groups.autoOn' | transloco }}</span></p> }
      </div>
      <tui-loader [loading]="loading()" [overlay]="true">
        @if (error()) {
          <ecms-empty-state icon="cloud-off" [title]="'website.groups.loadError' | transloco" [message]="'errors.generic' | transloco">
            <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" (click)="load()">{{ 'common.retry' | transloco }}</button>
          </ecms-empty-state>
        } @else if (!loading() && !rows().length) {
          <ecms-empty-state icon="users" [title]="'website.groups.empty' | transloco" [message]="'website.groups.emptyHint' | transloco" />
        } @else {
          <ul class="list" role="list" [attr.data-testid]="TID.website.area('groups')">
            @for (r of rows(); track r.g.groupId) {
              <li class="row" [attr.data-testid]="TID.website.groupRow(r.g.groupId)">
                <div class="what">
                  <span class="name">{{ (r.g.title | l) || r.info.name }}</span>
                  <span class="meta">
                    @if (r.info.name && r.info.name !== (r.g.title | l)) { <bdi>{{ r.info.name }}</bdi> · }
                    @if (r.info.subject) { <bdi>{{ r.info.subject }}</bdi> · }@if (r.info.grade) { <bdi>{{ r.info.grade }}</bdi> · }
                    <bdi dir="ltr">{{ r.g.slug ? '/courses/' + r.g.slug : ('website.teachers.noAddress' | transloco) }}</bdi>
                  </span>
                  <span class="chips">
                    @if (r.published) { <span tuiBadge tuiStatus size="s" appearance="positive">{{ 'website.groups.published' | transloco }}</span> }
                    @else { <span tuiBadge tuiStatus size="s" appearance="neutral">{{ 'website.groups.notPublished' | transloco }}</span> }
                    <span tuiBadge size="s" appearance="neutral"><tui-icon icon="@tui.wallet" class="mini" />{{ (r.fee ? 'website.groups.feeShown' : 'website.groups.feeHidden') | transloco }}</span>
                    @if (r.seats; as s) { <span tuiBadge tuiStatus size="s" [appearance]="seatLook[s.bucket]">{{ s.label | l }}</span> }
                  </span>
                </div>
                <label class="vis" [attr.data-testid]="TID.website.rowShow">
                  <input tuiSwitch type="checkbox" [ngModel]="shown(r.g)" [disabled]="busy() === r.g.groupId" (ngModelChange)="setVisible(r.g, !!$event)"
                         [attr.data-testid]="TID.website.groupVisible(r.g.groupId)" />
                  <span>{{ (r.g.visible ? 'website.shown' : 'website.hidden') | transloco }}</span>
                </label>
                <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.pencil" (click)="edit(r.g, r.info.name)" [attr.data-testid]="TID.website.rowEdit">{{ 'common.edit' | transloco }}</button>
              </li>
            }
          </ul>
        }
      </tui-loader>
    </section>
  `,
  styles: `
    .explain { display: flex; flex-direction: column; gap: 4px; margin-block-end: var(--ecms-space-3); padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface-2); }
    .explain p { display: flex; align-items: flex-start; gap: 8px; margin: 0; font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .explain tui-icon { font-size: 16px; flex: none; }
    .list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .row { display: flex; align-items: center; gap: var(--ecms-space-3); padding: var(--ecms-space-3) 0; border-block-end: 1px solid var(--ecms-border); }
    .row:last-child { border-block-end: 0; }
    .what { flex: 1; min-inline-size: 0; display: flex; flex-direction: column; gap: 4px; }
    .name { font-weight: 500; }
    .meta { font: var(--ecms-font-caption); color: var(--ecms-text-2); overflow-wrap: anywhere; }
    .chips { display: flex; flex-wrap: wrap; gap: 4px; }
    .mini { font-size: 12px; margin-inline-end: 4px; }
    .vis { display: inline-flex; align-items: center; gap: 6px; font: var(--ecms-font-caption); color: var(--ecms-text-2); cursor: pointer; flex: none; }
    @media (max-width: 479.98px) { .vis span { display: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WebsiteGroupsPage {
  protected readonly TID = TID;
  protected readonly seatLook = SEAT_APPEARANCE;
  protected readonly seatLabels = SEAT_BUCKET_LABELS;
  private readonly api = inject(WebsiteApi);
  private readonly store = inject(WebsiteStore);
  private readonly models = inject(ModelApi);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  private readonly injector = inject(Injector);
  protected readonly settings = this.store.settings;
  protected readonly loading = signal(true);
  protected readonly error = signal(false);
  protected readonly busy = signal<number | null>(null);
  private readonly groups = signal<GroupPublicDto[]>([]);
  private readonly infos = signal<ReadonlyMap<number, GroupInfo>>(new Map());

  protected readonly rows = computed(() => {
    const s = this.settings();
    return this.groups().map((g) => {
      const info = this.infos().get(g.groupId) ?? { name: '', subject: '', grade: '', teacher: '', active: true, enrolled: null, capacity: null };
      return { g, info, published: groupPublished(g, info.active, s), fee: feeShown(g, s), seats: seatsShown(info.enrolled, info.capacity, s) };
    }).sort((a, b) => Number(b.published) - Number(a.published) || a.g.sort - b.g.sort || a.info.name.localeCompare(b.info.name, 'ar'));
  });

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(false);
    try {
      const fields = ['name', 'subjectId', 'gradeId', 'teacherId', 'state', 'capacity', 'enrolledCount'];
      const [groups, infos] = await Promise.all([
        firstValueFrom(this.api.groups()),
        firstValueFrom(this.models.search<Record<string, unknown>>('group', { fields, limit: 200 }).pipe(
          map((r) => new Map(r.records.map((g) => [g.id, {
            name: String(g['name'] ?? ''), subject: m2oText(g['subjectId']), grade: m2oText(g['gradeId']), teacher: m2oText(g['teacherId']),
            active: g['state'] === 'active', enrolled: typeof g['enrolledCount'] === 'number' ? g['enrolledCount'] : null,
            capacity: typeof g['capacity'] === 'number' ? g['capacity'] : null,
          } satisfies GroupInfo] as const))),
          catchError(() => of(new Map<number, GroupInfo>())),
        )),
      ]);
      // the rows carry the group's own name (GroupPublicDto.name; the engine's fields add the subject, grade and seats)
      for (const g of groups) if (g.name && !infos.has(g.groupId)) infos.set(g.groupId, { name: g.name, subject: '', grade: '', teacher: '', active: true, enrolled: null, capacity: null });
      this.groups.set(groups);
      this.infos.set(infos);
    } catch {
      this.error.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  /** the switch as shown: what was just switched while it saves, else the stored state */
  private readonly switched = signal<ReadonlyMap<number, boolean>>(new Map());
  protected shown(g: GroupPublicDto): boolean {
    return this.switched().get(g.groupId) ?? g.visible;
  }
  private show(id: number, v: boolean | null): void {
    this.switched.update((m) => { const n = new Map(m); if (v === null) n.delete(id); else n.set(id, v); return n; });
  }

  protected async setVisible(g: GroupPublicDto, visible: boolean): Promise<void> {
    this.show(g.groupId, visible);
    if (visible && groupProblems(g).length) {
      await this.edit({ ...g, visible: true }, this.infos().get(g.groupId)?.name ?? '');
      return;
    }
    this.busy.set(g.groupId);
    try {
      this.replace(await firstValueFrom(this.api.saveGroup(g.groupId, { ...groupWrite(g), visible })));
      this.show(g.groupId, null);
    } catch (err) {
      this.toast.error(err);
      this.show(g.groupId, g.visible);
    } finally {
      this.busy.set(null);
    }
  }

  protected async edit(g: GroupPublicDto, name: string): Promise<void> {
    const saved = await this.dialogs.open<GroupPublicDto, GroupDialogData>(GroupDialog, {
      data: { group: g, name, siteShowsFees: this.settings()?.showFees ?? false },
      label: this.i18n.t('website.groups.editTitle', { name: name || this.i18n.l(g.title) }), size: 'l', injector: this.injector,
    });
    if (saved) this.replace(saved);
    this.show(g.groupId, saved ? null : this.groups().find((x) => x.groupId === g.groupId)?.visible ?? false);
  }

  private replace(g: GroupPublicDto): void {
    this.groups.update((list) => list.map((x) => (x.groupId === g.groupId ? g : x)));
  }
}

import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiHint, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiSkeleton } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { LMS_ENVIRONMENT_LABELS, TID, cairoToday, firstOfMonth, type ApiError, type LmsMappingsResponse } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../core/ui/page-header';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { EmptyState } from '../../shared/ui/empty-state';
import { openCoursePicker } from './course-picker.dialog';
import { LmsApi } from './lms-api';
import { LmsStatusService } from './lms-status.service';
import { buildGrid, chipText, type GridCell, type GridGrade, type GridSubjectRow } from './lms-grid';

/**
 * /lms/courses «ربط الدورات بالصفوف»: grades (rows) × the academic year's months (columns) of the current environment
 * and instance. A cell is the course a paid month of that grade subscribes to (chip: short name · group), «بدون دورة»,
 * or «اختيار دورة»; a badge counts the paid months waiting for it. A grade expands into «تخصيص حسب المادة» rows (one
 * per subject taught in the grade) whose own course wins over the grade's. Editing needs lms:manage (lms:sync reads).
 */
@Component({
  selector: 'ecms-lms-mapping-page',
  imports: [NgTemplateOutlet, RouterLink, TranslocoDirective, TuiBadge, TuiButton, TuiHint, TuiIcon, TuiSkeleton, PageHeader, EmptyState, ...I18N_PIPES],
  providers: [provideTranslocoScope('lms')],
  templateUrl: './lms-mapping.page.html',
  styleUrl: './lms-mapping.page.scss',
  host: { class: 'ecms-canvas' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LmsMappingPage {
  protected readonly TID = TID;
  protected readonly lms = inject(LmsStatusService);
  private api = inject(LmsApi);
  private dialogs = inject(EcmsDialogs);
  private toast = inject(Toast);
  private i18n = inject(I18nService);

  readonly data = signal<LmsMappingsResponse | null>(null);
  readonly loading = signal(false);
  /** 'not_configured' (no keys / instance yet) or 'error' */
  readonly failure = signal<'not_configured' | 'error' | null>(null);
  /** grade ids whose «تخصيص حسب المادة» rows are open */
  readonly expanded = signal<ReadonlySet<number>>(new Set());

  readonly grid = computed(() => {
    const d = this.data();
    return d ? buildGrid(d) : null;
  });
  readonly currentMonth = firstOfMonth(cairoToday())!;
  readonly canEdit = this.lms.canManage;
  readonly subtitle = computed(() => {
    const d = this.data();
    const s = this.lms.status();
    if (!d) return this.i18n.t('lms.mapping.subtitle');
    const env = this.i18n.l(LMS_ENVIRONMENT_LABELS[d.environment].label);
    const inst = s?.instanceId === d.instanceId && s.instanceName ? s.instanceName : `#${d.instanceId}`;
    return `${env} · ${inst}`;
  });
  /** paid months waiting for a course, over the whole grid */
  readonly waitingTotal = computed(() => this.grid()?.grades.reduce((n, g) => n + g.waiting, 0) ?? 0);

  constructor() {
    if (this.lms.allowed()) void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.failure.set(null);
    try {
      const d = await firstValueFrom(this.api.mappings());
      const first = !this.data();
      this.data.set(d);
      // open the grades that already have subject overrides (first load only: keep what the user opened/closed)
      if (first) this.expanded.set(new Set(buildGrid(d).grades.filter((g) => g.hasOverrides).map((g) => g.id)));
    } catch (e) {
      const code = (e as { error?: ApiError })?.error?.code;
      this.failure.set(code === 'lms_not_configured' ? 'not_configured' : 'error');
      if (code !== 'lms_not_configured') this.toast.error(e);
    } finally {
      this.loading.set(false);
    }
  }

  toggle(g: GridGrade): void {
    this.expanded.update((s) => {
      const next = new Set(s);
      if (next.has(g.id)) next.delete(g.id);
      else next.add(g.id);
      return next;
    });
  }

  protected monthName(m: string): string {
    return new Intl.DateTimeFormat(this.i18n.locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${m.slice(0, 10)}T12:00:00Z`));
  }
  protected monthShort(m: string): string {
    return new Intl.DateTimeFormat(this.i18n.locale(), { month: 'long', timeZone: 'UTC' }).format(new Date(`${m.slice(0, 10)}T12:00:00Z`));
  }
  protected year(m: string): string {
    return new Intl.DateTimeFormat(this.i18n.locale(), { year: 'numeric', timeZone: 'UTC' }).format(new Date(`${m.slice(0, 10)}T12:00:00Z`));
  }

  protected gradeName(g: { nameAr: string; nameEn: string | null }): string {
    return (this.i18n.lang() === 'en' && g.nameEn) || g.nameAr;
  }
  protected subjectName(s: GridSubjectRow): string {
    return (this.i18n.lang() === 'en' && s.nameEn) || s.nameAr || this.i18n.t('lms.mapping.otherSubject', { id: s.id });
  }

  protected chip(c: GridCell) {
    return c.mapping ? chipText(c.mapping) : null;
  }

  /** full text of a cell for its hint and its accessible name */
  protected cellTitle(c: GridCell, g: GridGrade, s: GridSubjectRow | null): string {
    const where = [this.gradeName(g), s ? this.subjectName(s) : null, this.monthName(c.key.periodMonth)].filter(Boolean).join('، ');
    let what: string;
    if (c.state === 'mapped') what = [c.mapping!.courseName, c.mapping!.groupName].filter(Boolean).join(' · ');
    else if (c.state === 'none') what = this.i18n.t('lms.cell.none');
    else if (c.state === 'inherited') what = this.i18n.t('lms.cell.inheritedHint');
    else what = this.i18n.t('lms.cell.pick');
    const wait = c.waiting ? ` (${this.i18n.t('lms.cell.waiting', { count: c.waiting })})` : '';
    return `${where}: ${what}${wait}`;
  }

  async open(c: GridCell, g: GridGrade, s: GridSubjectRow | null): Promise<void> {
    const grid = this.grid();
    const d = this.data();
    if (!grid || !d || !this.canEdit()) return;
    const r = await openCoursePicker(this.dialogs, this.i18n.t(c.mapping ? 'lms.picker.titleChange' : 'lms.picker.title'), {
      grid,
      cell: c.key,
      gradeName: this.gradeName(g),
      subjectName: s ? this.subjectName(s) : null,
      monthLabel: this.monthName(c.key.periodMonth),
      catalogScope: `${d.environment}:${d.instanceId}`,
    });
    if (!r) return;
    this.toast.success(this.i18n.t('lms.mapping.saved'));
    if (r.activeUnchanged > 0) this.toast.info(this.i18n.t('lms.mapping.activeUnchanged', { count: r.activeUnchanged }));
    void this.load();
    void this.lms.reload();
  }
}

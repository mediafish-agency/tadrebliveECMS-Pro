import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CdkDrag, CdkDragPlaceholder, CdkDropList, CdkDropListGroup, type CdkDragDrop } from '@angular/cdk/drag-drop';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiDataList, TuiDropdown, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChip, TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { LEAD_KIND_OPTIONS, LEAD_STATUS_OPTIONS, SIGNUP_STATUS_OPTIONS, cairoToday, type Domain, type LeadStatus } from '@ecms/shared';
import { ModelApi, saveBlob } from '../../../core/api/model-api.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { StatusBadge } from '../../../shared/ui/status-badge';
import { ADMIN_TID } from '../admin-tid';
import { PLATFORM_SCOPE } from '../platform-api';
import { PlatformAccess } from '../platform-access';
import { PlatformBadgesStore } from '../platform-badges';
import { LEAD_CARD_FIELDS, boardColumns, filterCards, followUpState, moveCard, type BoardColumn, type LeadCard } from './leads-board';
import { LabelFor } from '../../../engine/form/label-for';

/** Leads the board loads (the latest contact first, so a reopened lead is always among them); the rest stay in the list view. */
const BOARD_LIMIT = 200;
/** The CSV export's columns (registry/platform.ts `lead`, exportable). */
const EXPORT_FIELDS = ['number', 'name', 'phoneE164', 'email', 'centerName', 'kind', 'status', 'governorate', 'studentsRange', 'assignedTo', 'nextFollowUpAt', 'sourcePath', 'createdAt', 'lastInboundAt', 'signupStage'];

/**
 * /admin/leads/board «لوحة متابعة العملاء المحتملين» (docs/SAAS-DESIGN.md §5.6): one column per lead status; a card is
 * dragged (CDK drag and drop) to another column — or moved with its «نقل إلى» menu from the keyboard — and the status
 * is saved through the engine (`lead:update`), undone if the API refuses. Search, «المسندة إليّ», CSV export of what
 * the board shows, and a link to the list view. A card opens the lead page (activities, follow-up, conversion).
 */
@Component({
  selector: 'ecms-leads-board-page',
  imports: [
    RouterLink, TranslocoPipe, CdkDropListGroup, CdkDropList, CdkDrag, CdkDragPlaceholder, TuiButton, TuiButtonLoading, TuiChip,
    TuiDataList, TuiDropdown, TuiIcon, TuiInput, TuiLabel, LabelFor, TuiSkeleton, TuiTextfield, PageHeader, StatusBadge, ...I18N_PIPES,
  ],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './leads-board.page.html',
  styleUrl: './leads-board.page.scss',
})
export class LeadsBoardPage {
  protected readonly TID = ADMIN_TID;
  protected readonly statusOptions = LEAD_STATUS_OPTIONS;
  protected readonly kindOptions = LEAD_KIND_OPTIONS;
  protected readonly stageOptions = SIGNUP_STATUS_OPTIONS;
  private models = inject(ModelApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private access = inject(PlatformAccess);
  private badges = inject(PlatformBadgesStore);

  readonly loading = signal(false);
  readonly failed = signal(false);
  readonly exporting = signal(false);
  readonly columns = signal<BoardColumn[]>(boardColumns([]));
  readonly query = signal('');
  readonly mine = signal(false);
  /** the «نقل إلى» menu that is open (card id) */
  readonly menuFor = signal<number | null>(null);
  readonly total = signal(0);
  protected readonly canMove = computed(() => this.access.can('lead:update'));
  /** the engine export (`lead:export`): the content role reads leads but may not export them */
  protected readonly canExport = computed(() => this.access.can('lead:export'));
  protected readonly shown = computed(() => {
    const q = this.query();
    return this.columns().map((c) => ({ ...c, cards: filterCards(c.cards, q) }));
  });
  protected readonly now = signal(new Date());
  protected readonly today = cairoToday();

  constructor() {
    void this.load();
  }

  private domain(): Domain | undefined {
    const uid = this.access.userId();
    return this.mine() && uid ? ['assignedTo', '=', uid] : undefined;
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.failed.set(false);
    try {
      const r = await firstValueFrom(this.models.search<Omit<LeadCard, 'id'>>('lead', {
        domain: this.domain(), fields: LEAD_CARD_FIELDS, order: 'lastInboundAt desc, id desc', limit: BOARD_LIMIT,
      }));
      this.columns.set(boardColumns(r.records));
      this.total.set(r.total);
      this.now.set(new Date());
    } catch {
      this.failed.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  protected toggleMine(): void {
    this.mine.update((m) => !m);
    void this.load();
  }

  protected follow(card: LeadCard) {
    return followUpState(card.nextFollowUpAt, this.now(), this.today);
  }

  protected onDrop(e: CdkDragDrop<LeadStatus, LeadStatus, LeadCard>): void {
    if (e.previousContainer === e.container) return;
    void this.move(e.item.data, e.container.data);
  }

  async move(card: LeadCard, to: LeadStatus): Promise<void> {
    this.menuFor.set(null);
    if (card.status === to || !this.canMove()) return;
    const before = this.columns();
    this.columns.set(moveCard(before, card.id, to));
    try {
      await firstValueFrom(this.models.update('lead', card.id, { status: to }));
      this.toast.success(this.i18n.t('platform.leads.moved', { status: this.i18n.l(LEAD_STATUS_OPTIONS.find((o) => o.value === to)?.label) }));
      if (card.status === 'new' || to === 'new') void this.badges.refresh();
    } catch (e) {
      this.columns.set(before);
      this.toast.error(e);
    }
  }

  async exportCsv(): Promise<void> {
    if (!this.canExport()) return;
    this.exporting.set(true);
    try {
      const file = await firstValueFrom(this.models.exportFile('lead', {
        format: 'csv', lang: this.i18n.lang(), fields: EXPORT_FIELDS, domain: this.domain(), search: this.query().trim() || undefined, order: 'lastInboundAt desc, id desc',
      }));
      saveBlob(file);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.exporting.set(false);
    }
  }

  protected trackCard = (_: number, c: LeadCard) => c.id;
}

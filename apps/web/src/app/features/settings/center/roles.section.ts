import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TuiButton, TuiCheckbox, TuiIcon } from '@taiga-ui/core';
import { TuiChip, TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { CRUD_ACTIONS, MODELS, PEOPLE_TID, SPECIAL_PERMS, roleMatrixActions, type CrudAction, type L, type ModelDef } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { AppContext } from '../../../core/context/app-context';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { RoleCreateDialog } from './role-create.dialog';
import { ROLE_FIELDS, type RoleRow, isOwnerRole, roleLabel } from './roles.model';
import { SettingsSection } from './settings-section';

interface MatrixRow {
  model: string;
  label: L;
  /** actions that make sense for the model (others are disabled) */
  enabled: ReadonlySet<CrudAction>;
}

const MATRIX: readonly MatrixRow[] = Object.values(MODELS).map((m) => ({ model: m.name, label: m.label.many, enabled: applicableActions(m) }));

function applicableActions(m: ModelDef): ReadonlySet<CrudAction> {
  return new Set(roleMatrixActions(m));
}

/** `student:*` → every CRUD permission of student (so the matrix can show and edit it). */
function expandWildcards(perms: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const p of perms) {
    const [model, action] = p.split(':');
    if (action === '*' && model) for (const a of CRUD_ACTIONS) out.add(`${model}:${a}`);
    else out.add(p);
  }
  return out;
}

/**
 * Roles & permissions matrix (models × CRUD actions + special permissions). The owner role is read-only.
 * Every tuiCheckbox is bound through [ngModel]: without an NgControl Taiga renders it disabled.
 */
@Component({
  selector: 'ecms-roles-section',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiCheckbox, TuiIcon, TuiChip, TuiSkeleton, SettingsSection],
  templateUrl: './roles.section.html',
  styleUrl: './roles.section.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RolesSection {
  protected readonly PTID = PEOPLE_TID.roles;
  protected readonly i18n = inject(I18nService);
  private models = inject(ModelApi);
  private toast = inject(Toast);
  private dialogs = inject(EcmsDialogs);
  protected readonly actions = CRUD_ACTIONS;
  protected readonly matrix = MATRIX;
  private ctx = inject(AppContext);
  /**
   * The special permissions; the portal's (`portal:*`, Phase 4) only once the platform made the portal available to the
   * center (AppContext.portal), WhatsApp Business's (`whatsapp:manage`, `chat:*`, Phase 5) only once it made WhatsApp
   * available (AppContext.whatsapp), «التعلّم»'s (`learning:*`, `quiz:grade`, Phase 9) only once it made learning
   * available (AppContext.learning) — before that the roles editor looks exactly as it did. A role keeps what it holds
   * either way.
   */
  protected readonly special = computed(() => Object.entries(SPECIAL_PERMS)
    .filter(([key]) => !key.startsWith('portal:') || this.ctx.portal().available)
    .filter(([key]) => !(key.startsWith('chat:') || key.startsWith('whatsapp:')) || this.ctx.whatsapp() !== null)
    .filter(([key]) => !(key.startsWith('learning:') || key === 'quiz:grade') || this.ctx.learning() !== null)
    .map(([key, label]) => ({ key, label })));
  protected readonly roleLabel = roleLabel;
  protected readonly isOwner = isOwnerRole;

  readonly roles = signal<RoleRow[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly selectedId = signal<number | null>(null);
  readonly draft = signal<ReadonlySet<string>>(new Set());
  readonly selected = computed(() => this.roles().find((r) => r.id === this.selectedId()) ?? null);
  readonly readOnly = computed(() => { const r = this.selected(); return !r || isOwnerRole(r); });
  readonly original = computed(() => expandWildcards(this.selected()?.permissions ?? []));
  readonly dirty = computed(() => {
    const a = this.draft(), b = this.original();
    return a.size !== b.size || [...a].some((p) => !b.has(p));
  });

  constructor() {
    void this.load();
  }

  async load() {
    this.loading.set(true);
    try {
      const r = await firstValueFrom(this.models.search<Omit<RoleRow, 'id'>>('role', { fields: ROLE_FIELDS, limit: 200 }));
      this.roles.set(r.records.map((x) => ({ ...x, permissions: x.permissions ?? [] })));
      const keep = this.roles().find((x) => x.id === this.selectedId()) ?? this.roles().find((x) => !isOwnerRole(x)) ?? this.roles()[0];
      if (keep) this.select(keep);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.loading.set(false);
    }
  }

  select(r: RoleRow) {
    this.selectedId.set(r.id);
    this.draft.set(isOwnerRole(r) ? new Set(['*']) : expandWildcards(r.permissions));
  }

  has(perm: string): boolean {
    const d = this.draft();
    return d.has('*') || d.has(perm);
  }

  toggle(perm: string, on: boolean) {
    if (this.readOnly()) return;
    this.draft.update((d) => {
      const next = new Set(d);
      if (on) next.add(perm);
      else next.delete(perm);
      return next;
    });
  }

  /** Row header checkbox: all / none / `null` = some (shown indeterminate). */
  rowState(row: MatrixRow): boolean | null {
    const n = [...row.enabled].filter((a) => this.has(`${row.model}:${a}`)).length;
    return n === 0 ? false : n === row.enabled.size ? true : null;
  }

  toggleRow(row: MatrixRow, on: boolean) {
    for (const a of row.enabled) this.toggle(`${row.model}:${a}`, on);
  }

  /** Column header checkbox: all / none / `null` = some (shown indeterminate). */
  columnState(action: CrudAction): boolean | null {
    const rows = MATRIX.filter((r) => r.enabled.has(action));
    const n = rows.filter((r) => this.has(`${r.model}:${action}`)).length;
    return n === 0 ? false : n === rows.length ? true : null;
  }

  toggleColumn(action: CrudAction, on: boolean) {
    for (const r of MATRIX) if (r.enabled.has(action)) this.toggle(`${r.model}:${action}`, on);
  }

  discard() {
    const r = this.selected();
    if (r) this.select(r);
  }

  async save() {
    const r = this.selected();
    if (!r || this.readOnly()) return;
    const permissions = [...this.draft()].sort();
    this.saving.set(true);
    try {
      await firstValueFrom(this.models.update('role', r.id, { permissions }));
      this.roles.update((list) => list.map((x) => (x.id === r.id ? { ...x, permissions } : x)));
      this.toast.success(this.i18n.t('settings.saved'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.saving.set(false);
    }
  }

  async create() {
    const role = await this.dialogs.open<RoleRow>(RoleCreateDialog, { label: this.i18n.t('settings.center.roles.add'), size: 's' });
    if (!role) return;
    this.roles.update((list) => [...list, role]);
    this.select(role);
    this.toast.success(this.i18n.t('settings.center.roles.created'));
  }
}

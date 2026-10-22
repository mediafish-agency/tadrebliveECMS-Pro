import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiLink, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiPassword, TuiSelect } from '@taiga-ui/kit';
import { catchError, debounceTime, distinctUntilChanged, firstValueFrom, map, of, switchMap } from 'rxjs';
import { GOVERNORATES, SIGNUP_LIMITS, STUDENTS_RANGES, TID, cleanName, type StudentsRange } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { checkPassword } from './password-strength';
import { SignupApi } from './signup-api';
import { formTick } from './form-tick';
import { SignupStore } from './signup.store';
import { localSlugProblem, slugAlternatives, suggestSlug } from './slug-suggest';

/** The live check's verdict on the slug field. */
type SlugState = 'empty' | 'checking' | 'ok' | 'slug_invalid' | 'slug_reserved' | 'slug_taken' | 'unchecked';

const SLUG_DEBOUNCE_MS = 400;

/**
 * Step 3 «بيانات مركزك»: the Arabic name (English optional), «رابط مركزك» — suggested from the name until the
 * visitor types their own, checked live (`GET API.saas.signup.slug`, debounced; the shape and the reserved list are
 * checked here first), shown as `slug.<platform host>`, with a free alternative offered when it is taken — the
 * governorate, the students range and the password with its strength meter.
 */
@Component({
  selector: 'ecms-signup-center',
  imports: [
    ReactiveFormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiChevron, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiLink,
    TuiPassword, TuiSelect, TuiTextfield,
  ],
  template: `
    <h2 class="step-title" id="signup-step-title" tabindex="-1">{{ 'signup.steps.center' | transloco }}</h2>
    @if (store.capsSwitched()) {
      <div class="notice" role="status"><tui-icon icon="@tui.info" /><span>{{ 'signup.center.capsNotice' | transloco }}</span></div>
    }
    <!-- every label names its field by id (Taiga's tuiLabel resolves its own «for» before the field has an id) -->
    <form class="form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <div class="field">
        <tui-textfield iconStart="@tui.building-2">
          <label tuiLabel for="signup-center-name-ar">{{ 'signup.center.nameAr' | transloco }}</label>
          <input tuiInput id="signup-center-name-ar" formControlName="centerNameAr" maxlength="120" autocomplete="organization" [placeholder]="'signup.center.nameArPlaceholder' | transloco"
                 [attr.data-testid]="TID.signup.centerNameAr" />
        </tui-textfield>
        @if (shows('centerNameAr')) { <tui-error [error]="'signup.center.errorNameAr' | transloco" /> }
      </div>
      <div class="field">
        <tui-textfield>
          <label tuiLabel for="signup-center-name-en">{{ 'signup.center.nameEn' | transloco }}</label>
          <input tuiInput id="signup-center-name-en" formControlName="centerNameEn" maxlength="120" dir="ltr" class="ltr" [placeholder]="'signup.center.nameEnPlaceholder' | transloco"
                 [attr.data-testid]="TID.signup.centerNameEn" />
        </tui-textfield>
      </div>

      <div class="field">
        <tui-textfield iconStart="@tui.link">
          <label tuiLabel for="signup-slug">{{ 'signup.center.slug' | transloco }}</label>
          <input tuiInput id="signup-slug" formControlName="slug" dir="ltr" class="ltr" maxlength="31" autocomplete="off" autocapitalize="off" spellcheck="false"
                 (input)="onSlugInput($event)" aria-describedby="signup-slug-status signup-slug-hint" [attr.data-testid]="TID.signup.slug" />
        </tui-textfield>
        <p class="slug-status" id="signup-slug-status" role="status" [attr.data-state]="slugState()" [attr.data-testid]="TID.signup.slugStatus">
          @switch (slugState()) {
            @case ('checking') { <tui-icon icon="@tui.loader" />{{ 'signup.center.slugChecking' | transloco }} }
            @case ('ok') { <tui-icon icon="@tui.circle-check" />{{ 'signup.center.slugOk' | transloco }} }
            @case ('slug_taken') { <tui-icon icon="@tui.circle-x" />{{ (raced() ? 'signup.center.slugRace' : 'signup.center.slugTaken') | transloco }} }
            @case ('slug_reserved') { <tui-icon icon="@tui.circle-x" />{{ 'signup.center.slugReserved' | transloco }} }
            @case ('slug_invalid') { <tui-icon icon="@tui.circle-x" />{{ 'signup.center.slugShape' | transloco }} }
            @case ('unchecked') { <tui-icon icon="@tui.info" />{{ 'signup.center.slugUnchecked' | transloco }} }
          }
        </p>
        @if (alternative(); as alt) {
          <p class="slug-alt">
            <span>{{ 'signup.center.slugSuggestion' | transloco }}</span>
            <button tuiLink type="button" (click)="useSlug(alt)" [attr.aria-label]="'signup.center.slugUse' | transloco: { slug: alt }" data-testid="signup-slug-alt">
              <bdi dir="ltr">{{ alt }}</bdi>
            </button>
          </p>
        }
        <small class="field-hint" id="signup-slug-hint">{{ 'signup.center.slugHint' | transloco }}</small>
        @if (slug()) {
          <p class="slug-preview">{{ 'signup.center.slugPreview' | transloco: { url: '' } }}<bdi dir="ltr" class="host">{{ host() }}</bdi></p>
        }
      </div>

      <div class="field">
        <tui-textfield tuiChevron [stringify]="govName">
          <label tuiLabel for="signup-governorate">{{ 'signup.center.governorate' | transloco }}</label>
          <input tuiSelect id="signup-governorate" formControlName="governorate" [attr.data-testid]="TID.signup.governorate" />
          <tui-data-list *tuiDropdown>
            @for (g of governorates; track g.value) {
              <button tuiOption type="button" [value]="g.value">{{ i18n.l(g.label) }}</button>
            }
          </tui-data-list>
        </tui-textfield>
        @if (shows('governorate')) { <tui-error [error]="'signup.center.errorGovernorate' | transloco" /> }
      </div>
      <div class="field">
        <tui-textfield tuiChevron [stringify]="rangeName">
          <label tuiLabel for="signup-students">{{ 'signup.center.students' | transloco }}</label>
          <input tuiSelect id="signup-students" formControlName="studentsRange" [attr.data-testid]="TID.signup.studentsRange" />
          <tui-data-list *tuiDropdown>
            @for (r of ranges; track r) {
              <button tuiOption type="button" [value]="r">{{ 'signup.center.studentsRanges.' + r | transloco }}</button>
            }
          </tui-data-list>
        </tui-textfield>
        @if (shows('studentsRange')) { <tui-error [error]="'signup.center.errorStudents' | transloco" /> }
      </div>

      <div class="field">
        <tui-textfield iconStart="@tui.lock">
          <label tuiLabel for="signup-password">{{ 'signup.center.password' | transloco }}</label>
          <input tuiInput id="signup-password" type="password" formControlName="password" dir="ltr" class="ltr" autocomplete="new-password" [attr.maxlength]="limits.passwordMax"
                 aria-describedby="signup-password-meter signup-password-hint signup-password-error" [attr.aria-invalid]="!!passwordError() || null"
                 [attr.data-testid]="TID.signup.password" />
          <tui-icon tuiPassword />
        </tui-textfield>
        @if (password().level; as level) {
          <div class="meter" id="signup-password-meter" [attr.data-level]="level" data-testid="signup-password-meter">
            <span class="bars" aria-hidden="true">
              @for (i of [1, 2, 3]; track i) { <span class="bar" [class.on]="i <= password().score"></span> }
            </span>
            <span class="meter-text">{{ 'signup.center.strength' | transloco: { level: ('signup.center.levels.' + level | transloco) } }}</span>
          </div>
        }
        @if (passwordError(); as key) {
          <tui-error id="signup-password-error" [error]="key | transloco" />
        } @else {
          <small class="field-hint" id="signup-password-hint">{{ 'signup.center.passwordHint' | transloco }}</small>
        }
      </div>

      @if (store.error(); as err) {
        @if (err.code !== 'slug_taken') {
          <div class="notice bad" role="alert"><tui-icon icon="@tui.circle-alert" /><span>{{ err.key | transloco: err.params }}</span></div>
        }
      }

      <div class="actions">
        @if (store.state().flow === 'assisted') {
          <button tuiButton type="button" appearance="flat" size="l" (click)="back()">{{ 'signup.back' | transloco }}</button>
        }
        <button tuiButton type="submit" appearance="accent" size="l" class="primary" [loading]="store.busy()" [attr.data-testid]="TID.signup.complete">
          {{ (store.state().flow === 'assisted' ? 'signup.center.submitAssisted' : 'signup.center.submit') | transloco }}
        </button>
      </div>
    </form>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CenterStep {
  protected readonly TID = TID;
  protected readonly store = inject(SignupStore);
  protected readonly i18n = inject(I18nService);
  private api = inject(SignupApi);
  private ctx = inject(AppContext);
  protected readonly governorates = GOVERNORATES;
  protected readonly ranges = STUDENTS_RANGES;
  protected readonly limits = SIGNUP_LIMITS;
  private fb = inject(NonNullableFormBuilder);
  private draft = this.store.centerDraft();

  readonly form = this.fb.group({
    centerNameAr: [this.draft?.centerNameAr ?? '', [Validators.required, Validators.maxLength(120)]],
    centerNameEn: [this.draft?.centerNameEn ?? '', [Validators.maxLength(120)]],
    slug: [this.draft?.slug ?? '', [Validators.required]],
    governorate: this.fb.control<string | null>(this.draft?.governorate ?? null, [Validators.required]),
    studentsRange: this.fb.control<StudentsRange | null>(this.draft?.studentsRange ?? null, [Validators.required]),
    password: ['', [Validators.required]],
  });
  /** the visitor typed their own slug: stop following the name */
  private slugEdited = this.draft?.slugEdited ?? false;

  private readonly tick = formTick(this.form);
  private readonly values = toSignal(this.form.valueChanges, { initialValue: this.form.getRawValue() });
  readonly slug = computed(() => this.values().slug ?? '');
  readonly host = computed(() => this.checkedHost() ?? `${this.slug()}.${this.ctx.platformHost()}`);
  readonly password = computed(() => checkPassword(this.values().password ?? '', { phone: this.store.details()?.phone, slug: this.slug() }));
  readonly passwordError = computed(() => {
    this.tick();
    const c = this.form.controls.password;
    if (!c.touched && !this.submitted()) return null;
    if (!c.value) return 'signup.center.errorPasswordShort';
    const p = this.password().problem;
    return p === 'short' ? 'signup.center.errorPasswordShort' : p === 'long' ? 'signup.center.errorPasswordLong' : p === 'guessable' ? 'signup.center.errorPasswordWeak' : null;
  });

  readonly slugState = signal<SlugState>('empty');
  /** the server said `slug_taken` on submit: someone took it between the check and the request */
  readonly raced = signal(false);
  readonly alternative = signal<string | null>(null);
  private readonly checkedHost = signal<string | null>(null);
  private readonly submitted = signal(false);

  readonly govName = (v: string | null): string => {
    const g = GOVERNORATES.find((x) => x.value === v);
    return g ? this.i18n.l(g.label) : '';
  };
  readonly rangeName = (v: StudentsRange | null): string => (v ? this.i18n.t(`signup.center.studentsRanges.${v}`) : '');

  constructor() {
    const destroyRef = inject(DestroyRef);
    // the slug follows the names until the visitor edits it
    const follow = () => {
      if (this.slugEdited) return;
      const { centerNameAr, centerNameEn } = this.form.getRawValue();
      this.form.controls.slug.setValue(suggestSlug(centerNameAr, centerNameEn));
    };
    this.form.controls.centerNameAr.valueChanges.pipe(takeUntilDestroyed()).subscribe(follow);
    this.form.controls.centerNameEn.valueChanges.pipe(takeUntilDestroyed()).subscribe(follow);

    // the live check: local rules first, then the server (debounced; a newer value cancels the older request)
    this.form.controls.slug.valueChanges
      .pipe(
        map((s) => s.trim()),
        distinctUntilChanged(),
        switchMap((s) => {
          this.raced.set(false);
          this.alternative.set(null);
          this.checkedHost.set(null);
          const local = s ? localSlugProblem(s) : null;
          if (!s) return of({ s, state: 'empty' as SlugState });
          if (local) return of({ s, state: local as SlugState });
          this.slugState.set('checking');
          return of(s).pipe(
            debounceTime(SLUG_DEBOUNCE_MS),
            // with the signup's id: an available slug is held for this signup (30 minutes)
            switchMap(() => this.api.slug(s, this.store.state().signupId)),
            map((r) => {
              this.checkedHost.set(r.host || null);
              return { s, state: (r.available ? 'ok' : r.problem ?? 'slug_taken') as SlugState };
            }),
            catchError(() => of({ s, state: 'unchecked' as SlugState })),
          );
        }),
        takeUntilDestroyed(),
      )
      // the checked value itself: a local verdict arrives while the control emits, before the form's own value (and
      // so `slug()`) has caught up
      .subscribe(({ s, state }) => {
        this.slugState.set(state);
        if (state === 'slug_taken' || state === 'slug_reserved') void this.offerAlternative(s);
      });

    // what was typed survives «السابق» (assisted) and a session that expired; the password never does
    const keep = () => {
      const { password: _password, ...rest } = this.form.getRawValue();
      this.store.centerDraft.set({ ...rest, slugEdited: this.slugEdited });
    };
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(keep);
    destroyRef.onDestroy(keep);

    if (this.form.controls.slug.value) this.form.controls.slug.updateValueAndValidity({ emitEvent: true });
  }

  shows(name: 'centerNameAr' | 'governorate' | 'studentsRange'): boolean {
    this.tick();
    const c = this.form.controls[name];
    return (c.touched || this.submitted()) && c.invalid;
  }

  onSlugInput(ev: Event): void {
    this.slugEdited = true;
    const el = ev.target as HTMLInputElement;
    const clean = el.value.toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (clean !== el.value) this.form.controls.slug.setValue(clean);
  }

  useSlug(slug: string): void {
    this.slugEdited = true;
    this.form.controls.slug.setValue(slug);
  }

  /** The first free alternative (governorate, then a number), checked with the same endpoint; at most three requests. */
  private async offerAlternative(base: string): Promise<void> {
    for (const candidate of slugAlternatives(base, this.form.controls.governorate.value)) {
      try {
        const r = await firstValueFrom(this.api.slug(candidate));
        if (this.form.controls.slug.value.trim() !== base) return; // the visitor moved on
        if (r.available) {
          this.alternative.set(candidate);
          return;
        }
      } catch {
        return;
      }
    }
  }

  back(): void {
    this.store.back();
  }

  async submit(): Promise<void> {
    if (this.store.busy()) return;
    this.submitted.set(true);
    this.form.markAllAsTouched();
    const v = this.form.getRawValue();
    const problem = this.password().problem;
    const slugBad = this.slugState() !== 'ok' && this.slugState() !== 'unchecked' && this.slugState() !== 'checking';
    if (this.form.invalid || problem || !v.password || slugBad) return;
    this.store.clearError();
    const ok = await this.store.complete({
      centerNameAr: cleanName(v.centerNameAr),
      centerNameEn: cleanName(v.centerNameEn) || null,
      slug: v.slug.trim(),
      governorate: v.governorate!,
      studentsRange: v.studentsRange!,
      password: v.password,
    });
    if (!ok && this.store.error()?.code === 'slug_taken') {
      this.slugState.set('slug_taken');
      this.raced.set(true);
      void this.offerAlternative(this.form.controls.slug.value.trim());
    }
  }
}

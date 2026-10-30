import { ChangeDetectionStrategy, Component, DOCUMENT, computed, inject } from '@angular/core';
import { BreakpointObserver } from '@angular/cdk/layout';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiHint, TuiIcon, TuiLink } from '@taiga-ui/core';
import { TuiBadge, TuiSkeleton } from '@taiga-ui/kit';
import { map } from 'rxjs';
import { TID } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { IS_DESKTOP_APP } from '../../core/context/desktop-shell';
import { AuthService } from '../../core/auth/auth.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { PageTitle } from '../../core/layout/page-title.service';
import { UserPrefs } from '../../core/prefs/user-prefs.service';
import { ThemeService } from '../../core/theme/theme.service';
import { Toast } from '../../core/feedback/toast.service';
import { CopyButton } from '../../core/ui/copy-button';
import { AppWindowMock } from './app-window-mock';
import {
  KIND_EXT,
  MANIFEST_URL,
  alternativeFile,
  centerInstallerName,
  ctaKey,
  detectOs,
  fileKeys,
  groupByOs,
  hasUnsigned,
  parseManifest,
  primaryFile,
  shortSha,
  sizeParts,
  type DesktopFile,
  type DesktopOs,
  type NavigatorLike,
} from './desktop-manifest';

type PageState = 'loading' | 'ready' | 'soon' | 'error';

const OS_ICON: Readonly<Record<DesktopOs, string>> = { windows: 'monitor', macos: 'laptop', linux: 'terminal' };

/**
 * Public «تطبيق الكمبيوتر» page (/download, no sign-in, every host): hero with the app window, the installer for the
 * visitor's OS on the one accent button, every other installer with its size and SHA-256, install notes per OS and how
 * the app works. Reads /downloads/manifest.json (scripts/publish-desktop.sh); no manifest yet → a friendly «قريباً».
 */
@Component({
  selector: 'ecms-download-page',
  imports: [RouterLink, TranslocoDirective, TuiBadge, TuiButton, TuiHint, TuiIcon, TuiLink, TuiSkeleton, CopyButton, AppWindowMock, ...I18N_PIPES],
  providers: [provideTranslocoScope('download')],
  host: { class: 'ecms-canvas' },
  templateUrl: './download.page.html',
  styleUrl: './download.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DownloadPage {
  protected readonly TID = TID;
  protected readonly osIcon = OS_ICON;
  protected readonly ext = KIND_EXT;
  /** the big button's label: `download.cta.<windows|macos|deb|appimage>` */
  protected readonly ctaKey = ctaKey;
  protected readonly i18n = inject(I18nService);
  protected readonly theme = inject(ThemeService);
  protected readonly ctx = inject(AppContext);
  protected readonly auth = inject(AuthService);
  protected readonly inDesktopApp = inject(IS_DESKTOP_APP);
  private http = inject(HttpClient);
  private prefs = inject(UserPrefs);
  private toast = inject(Toast);
  private readonly win = inject(DOCUMENT).defaultView;

  /** ≤ 599px: the top bar's «Sign in» / «Back to the system» is an icon button (with a hint) */
  protected readonly phone = toSignal(inject(BreakpointObserver).observe('(max-width: 599.98px)').pipe(map((r) => r.matches)), { initialValue: false });
  /** the visitor's device, read once (it doesn't change while the page is open) */
  readonly os = detectOs(this.win?.navigator as NavigatorLike | undefined);

  /** `no-cache` revalidates (ETag → 304), so a freshly published version shows up at once despite Caddy's max-age */
  readonly manifest = rxResource({
    stream: () => this.http.get<unknown>(MANIFEST_URL, { headers: new HttpHeaders({ 'Cache-Control': 'no-cache' }) }).pipe(map(parseManifest)),
  });

  readonly state = computed<PageState>(() => {
    if (this.manifest.isLoading()) return 'loading';
    const err = this.manifest.error();
    if (err) {
      // 404 (nothing published yet) or a non-JSON answer (an SPA fallback) mean «not yet», not «broken»
      const status = err instanceof HttpErrorResponse ? err.status : -1;
      return status === 404 || status === 200 ? 'soon' : 'error';
    }
    return this.manifest.value() ? 'ready' : 'soon';
  });
  readonly data = computed(() => (this.manifest.hasValue() ? this.manifest.value() : null));
  readonly primary = computed(() => primaryFile(this.data(), this.os));
  /** Linux: the AppImage (any distribution) under the Ubuntu/Debian button */
  readonly alternative = computed(() => alternativeFile(this.data(), this.primary()));
  readonly groups = computed(() => groupByOs(this.data(), this.os));
  /** test-id key per installer URL: `dmg-aarch64`, `dmg-x64`… */
  readonly fileKey = computed(() => fileKeys(this.data()?.files ?? []));
  readonly firstOf = computed(() => {
    const files = this.data()?.files ?? [];
    const of = (kind: DesktopFile['kind']) => files.find((f) => f.kind === kind) ?? null;
    return { exe: of('exe') ?? of('msi'), dmg: of('dmg'), deb: of('deb'), appimage: of('appimage') };
  });
  /** install notes in the same order as the downloads (the visitor's OS first) */
  readonly noteOrder = computed(() => this.groups().map((g) => g.os));
  /** the page warns about the first-run prompt only while a listed installer really has no signature */
  readonly unsigned = computed(() => hasUnsigned(this.data()?.files ?? []));
  readonly unsignedOf = (os: DesktopOs): boolean => hasUnsigned((this.data()?.files ?? []).filter((f) => f.os === os));
  /** a center host: the same installer, saved under a name that ties the app to this center */
  readonly centerName = computed(() => {
    const t = this.ctx.tenant();
    return t ? this.i18n.l({ ar: t.nameAr, en: t.nameEn ?? t.nameAr }) : null;
  });
  readonly saveAs = (f: DesktopFile): string => centerInstallerName(this.ctx.tenant()?.slug, f.kind);
  /** a center host: its address, to type into the app's picker */
  readonly centerHost = computed(() => (this.ctx.tenant() ? (this.win?.location.hostname ?? null) : null));

  constructor() {
    inject(PageTitle).setKey('nav.desktopApp');
  }

  size(f: DesktopFile): string {
    const { value, unit } = sizeParts(f.bytes);
    const n = new Intl.NumberFormat(this.i18n.locale(), { maximumFractionDigits: 1 }).format(value);
    return `${n} ${this.i18n.t('download.unit.' + unit)}`;
  }

  short(sha: string): string {
    return shortSha(sha);
  }

  /** «نسخ أخرى» → the list (a plain `#all` link would resolve against <base href="/"> and leave the page) */
  scrollToAll() {
    const reduce = this.win?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    this.win?.document.getElementById('all')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }

  reload() {
    this.manifest.reload();
  }

  toggleLang() {
    this.i18n.toggle();
    if (this.auth.isLoggedIn()) this.prefs.save({ lang: this.i18n.lang() }).catch((e) => this.toast.error(e));
  }

  toggleTheme() {
    this.theme.toggle().catch((e) => this.toast.error(e));
  }
}

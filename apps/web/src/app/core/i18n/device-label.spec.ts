/**
 * Q1: a device's label in the READER's language on every screen that shows it — the portal's «الأجهزة», the student
 * page's «البوابة» sessions and «التعلّم» devices, «الأمان والمشاهدة», the player's device-limit refusal. The portal
 * stored «Chrome على Windows» once, in the language of the sign-in; staff on the English UI saw Arabic. The API answers
 * in the request's language; the web says it again at render time, so a language switch without a reload follows.
 */
import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { readFileSync } from 'node:fs';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import type { Lang } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { DeviceLabelPipe, I18N_PIPES } from './pipes';

function pipe(lang: Lang) {
  const injector = Injector.create({ providers: [{ provide: I18nService, useValue: { lang: signal(lang) } }] });
  return runInInjectionContext(injector, () => new DeviceLabelPipe());
}

describe('{{ label | deviceLabel }}', () => {
  it('a label stored in either language reads in the reader\'s', () => {
    expect(pipe('en').transform('Chrome على Windows')).toBe('Chrome on Windows');
    expect(pipe('ar').transform('Chrome on Windows')).toBe('Chrome على Windows');
    expect(pipe('en').transform('تطبيق ECMS Pro على Android')).toBe('ECMS Pro app on Android');
    expect(pipe('en').transform('متصفح')).toBe('Browser');
    // a model, the app's «ECMS Pro · iOS», nothing: as stored
    expect(pipe('en').transform('Samsung SM-A546E')).toBe('Samsung SM-A546E');
    expect(pipe('ar').transform('ECMS Pro · iOS')).toBe('ECMS Pro · iOS');
    expect(pipe('en').transform(null)).toBeNull();
    expect(I18N_PIPES).toContain(DeviceLabelPipe);
  });

  const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
  it('every screen that shows a device\'s label passes it through the pipe (or the shared function)', () => {
    expect(src('../../features/portal/devices/portal-devices.page.ts')).toMatch(/\(d\.deviceLabel \| deviceLabel\) \|\| t\('portal\.devices\.unknown'\)/);
    expect(src('../../features/portal-admin/student-portal-panel.ts')).toMatch(/\(s\.deviceLabel \| deviceLabel\) \|\| \('portalAdmin\.sessions\.unknownDevice' \| transloco\)/);
    const tab = src('../../features/learning/student-learning-panel.ts');
    expect(tab).toMatch(/\(d\.label \| deviceLabel\) \?\? \('learning\.studentTab\.device' \| transloco\)/);
    expect(tab).toMatch(/releaseDevice\(d\.id, d\.label\)[\s\S]*localizeDeviceLabel\(label, this\.i18n\.lang\(\)\)/);
    expect(src('../../features/learning/security.page.ts')).toMatch(/\{\{ s\.device\.label \| deviceLabel \}\}/);
    expect(src('../../shared/learning-player/lrn-player.ts')).toMatch(/localizeDeviceLabel\(String\(d\.label \?\? ''\), this\.i18n\.lang\(\)\)/);
    // no screen shows the stored label raw any more
    for (const f of ['../../features/portal/devices/portal-devices.page.ts', '../../features/portal-admin/student-portal-panel.ts', '../../features/learning/student-learning-panel.ts', '../../features/learning/security.page.ts']) {
      expect(src(f), f).not.toMatch(/\{\{ ?(?:d|s)\.(?:deviceLabel|label|device\.label) ?(?:\|\||\?\?|\}\})/);
    }
  });
});

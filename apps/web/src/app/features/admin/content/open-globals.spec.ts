import '@angular/compiler';
import { describe, expect, it, vi } from 'vitest';
import { Injector, runInInjectionContext } from '@angular/core';
import { Router, type ActivatedRouteSnapshot, type RouterStateSnapshot } from '@angular/router';
import type { CmsGlobalKey } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { I18nService } from '../../../core/i18n/i18n.service';
import { cmsEditGuard } from './content.routes';
import type { GlobalEditorState } from './global-editor.state';
import { OpenGlobalEditors, leaveGlobalsGuard } from './open-globals';

/** The part of a global editor the registry uses. */
function editor(unsaved: boolean, saves: boolean) {
  const calls: string[] = [];
  const state = {
    saver: {
      unsaved: () => unsaved,
      flush: async () => {
        calls.push('flush');
        if (saves) unsaved = false;
        return saves;
      },
    },
  };
  return { state: state as unknown as GlobalEditorState<CmsGlobalKey>, calls };
}

describe('OpenGlobalEditors (what a content screen must save before it closes)', () => {
  it('nothing open, or nothing unsaved: leaving needs no save', async () => {
    const open = new OpenGlobalEditors();
    expect(open.unsaved()).toBe(false);
    expect(await open.flushAll()).toBe(true);
    const clean = editor(false, true);
    open.add(clean.state);
    expect(await open.flushAll()).toBe(true);
    expect(clean.calls).toEqual([]);
  });

  it('saves every editor with pending changes; false when one of them could not save', async () => {
    const open = new OpenGlobalEditors();
    const a = editor(true, true);
    const b = editor(true, false);
    open.add(a.state);
    open.add(b.state);
    expect(open.unsaved()).toBe(true);
    expect(await open.flushAll()).toBe(false);
    expect(a.calls).toEqual(['flush']);
    expect(b.calls).toEqual(['flush']);
    open.remove(b.state);
    expect(await open.flushAll()).toBe(true);
  });
});

describe('leaveGlobalsGuard (canDeactivate of the content screens)', () => {
  const route = {} as ActivatedRouteSnapshot;
  const state = {} as RouterStateSnapshot;
  function run(open: OpenGlobalEditors | null, answer: boolean) {
    const ask = vi.fn(async () => answer);
    const providers = [
      { provide: ConfirmService, useValue: { ask } },
      { provide: I18nService, useValue: { t: (k: string) => k } },
      ...(open ? [{ provide: OpenGlobalEditors, useValue: open }] : []),
    ];
    const injector = Injector.create({ providers });
    const out = runInInjectionContext(injector, () => leaveGlobalsGuard(null, route, state, state)) as Promise<boolean>;
    return { out, ask };
  }

  it('leaves at once when everything is saved (or no registry is provided)', async () => {
    const open = new OpenGlobalEditors();
    open.add(editor(true, true).state);
    const a = run(open, false);
    expect(await a.out).toBe(true);
    expect(a.ask).not.toHaveBeenCalled();
    const b = run(null, false);
    expect(await b.out).toBe(true);
  });

  it('a change that cannot be saved: the owner is asked, and staying keeps the screen', async () => {
    const open = new OpenGlobalEditors();
    open.add(editor(true, false).state);
    const stay = run(open, false);
    expect(await stay.out).toBe(false);
    expect(stay.ask).toHaveBeenCalledWith(expect.objectContaining({ title: 'cms.editor.leaveTitle', danger: true }));
    const leave = run(open, true);
    expect(await leave.out).toBe(true);
  });
});

describe('cmsEditGuard (who reaches /admin/content)', () => {
  function run(perms: readonly string[]) {
    const auth = { can: (p: string) => perms.includes('*') || perms.includes(p) };
    const router = { parseUrl: (u: string) => `tree:${u}` };
    const injector = Injector.create({ providers: [{ provide: AuthService, useValue: auth }, { provide: Router, useValue: router }] });
    return runInInjectionContext(injector, () => cmsEditGuard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot));
  }

  it('the owner and the content role enter; sales (no cms:edit) goes to the console start page', () => {
    expect(run(['*'])).toBe(true);
    expect(run(['cms:edit', 'cms:publish', 'media:manage'])).toBe(true);
    expect(run(['dashboard:read', 'lead:*'])).toBe('tree:/');
  });
});

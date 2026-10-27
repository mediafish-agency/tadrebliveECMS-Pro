/**
 * «الصورة الشخصية»'s rules on screen (avatar-editor.ts; user-avatar.ts): the consent switch only for a user linked to a
 * teacher while the portal is on; no new photo while read-only; «الملف الشخصي» in the users list only with user:update;
 * the avatar shows the photo (64 or 256 px, on the CDN) or the initials.
 */
import '@angular/compiler';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import type { MyProfile, PermUser } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { UserAvatar, avatarPxFor } from '../ui/user-avatar';
import { canEditProfiles, showsConsent, uploadAllowed } from './avatar-editor';

const HEX = 'ab'.repeat(32);
const PATH = `/files/t1/u/ab/${HEX}-256.webp`;
const profile = (p: Partial<MyProfile> = {}): MyProfile => ({ id: 3, name: 'هالة سمير', login: '01000000003', avatar: null, teacherLinked: false, portalOn: true, portalPhoto: null, ...p });

describe('the avatar editor', () => {
  it('the consent switch: only for a user linked to a teacher, while the center\'s portal is on', () => {
    expect(showsConsent(profile())).toBe(false);
    expect(showsConsent(profile({ teacherLinked: true }))).toBe(true);
    expect(showsConsent(profile({ teacherLinked: true, portalOn: false }))).toBe(false);
  });

  it('read-only: no new photo (the remove and the consent stay)', () => {
    expect(uploadAllowed('full')).toBe(true);
    expect(uploadAllowed('read_only')).toBe(false);
    expect(uploadAllowed('billing_only')).toBe(false);
  });

  it('«الملف الشخصي» in the users list: user:update (the owner has it)', () => {
    const u = (perms: string[], isOwner = false): PermUser => ({ isOwner, roles: [], perms });
    expect(canEditProfiles(u(['user:read', 'users:manage']))).toBe(false);
    expect(canEditProfiles(u(['user:update']))).toBe(true);
    expect(canEditProfiles(u(['user:*']))).toBe(true);
    expect(canEditProfiles(u([], true))).toBe(true);
    expect(canEditProfiles(null)).toBe(false);
  });
});

describe('ecms-user-avatar', () => {
  const make = (mediaBase: string | null) => {
    const injector = Injector.create({ providers: [{ provide: AppContext, useValue: { mediaBase: signal(mediaBase) } }] });
    return runInInjectionContext(injector, () => new UserAvatar());
  };
  /** an input's value as Angular sets it (its signal node; no TestBed in these node tests) */
  const set = (c: UserAvatar, k: 'name' | 'src' | 'size', v: unknown) => {
    const fn = c[k] as unknown as Record<symbol, { applyValueToInputSignal(node: unknown, v: unknown): void }>;
    const node = fn[Object.getOwnPropertySymbols(fn).find((s) => String(s) === 'Symbol(SIGNAL)')!]!;
    node.applyValueToInputSignal(node, v);
  };

  it('the photo when there is one (64 px up to `s`, 256 px from `m`, on the CDN), else the initials', () => {
    expect([avatarPxFor('xs'), avatarPxFor('s'), avatarPxFor('m'), avatarPxFor('xl')]).toEqual([64, 64, 256, 256]);
    const a = make('https://cdn.example');
    set(a, 'name', 'أ. سمير علي');
    expect(a.letters()).toBe('س');
    expect(a.url()).toBeNull();
    set(a, 'src', PATH);
    expect(a.url()).toBe(`https://cdn.example/files/t1/u/ab/${HEX}-64.webp`);
    set(a, 'size', 'l');
    expect(a.url()).toBe(`https://cdn.example${PATH}`);
    // never anything that is not an avatar's path
    set(a, 'src', 'https://evil.example/x.webp');
    expect(a.url()).toBeNull();
    const b = make(null);
    set(b, 'src', PATH);
    expect(b.url()).toBe(`/files/t1/u/ab/${HEX}-64.webp`);
    expect(b.letters()).toBeNull();
  });
});

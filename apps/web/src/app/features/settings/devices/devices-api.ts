import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { DEVICE_PATHS, type KioskPairingCreateResponse, type StaffDeviceDto } from '@ecms/shared';

/**
 * OWNER: P8-W (Phase 8). The device calls of «أجهزتي» and of a user's «الأجهزة» (DEVICE_PATHS — lazy, never in `API`;
 * the API is P8-A1's: `auth/devices.controller.ts`, `modules/users/user-devices.controller.ts`). Center hosts only; the
 * staff token through the app's interceptor. Imported by lazy chunks only (my-settings, the users dialog, the pairing).
 */
@Injectable({ providedIn: 'root' })
export class DevicesApi {
  private http = inject(HttpClient);

  /** The signed-in user's web sessions and app devices (GET /api/auth/devices). */
  mine(): Promise<StaffDeviceDto[]> {
    return firstValueFrom(this.http.get<StaffDeviceDto[]>(DEVICE_PATHS.mine));
  }

  /** «تسجيل الخروج» of one of my devices (a public id or `web:<sessionId>`). */
  endMine(id: string): Promise<unknown> {
    return firstValueFrom(this.http.delete(DEVICE_PATHS.mineOne(id)));
  }

  /** «تسجيل الخروج من الأجهزة الأخرى»: every family but this one. */
  endOthers(): Promise<unknown> {
    return firstValueFrom(this.http.delete(DEVICE_PATHS.mineOthers));
  }

  /** A user's devices (users:manage). */
  user(userId: number): Promise<StaffDeviceDto[]> {
    return firstValueFrom(this.http.get<StaffDeviceDto[]>(DEVICE_PATHS.user(userId)));
  }

  /** «تسجيل الخروج» of one device of a user. */
  endUserDevice(userId: number, deviceId: string): Promise<unknown> {
    return firstValueFrom(this.http.delete(DEVICE_PATHS.userOne(userId, deviceId)));
  }

  /** «تسجيل الخروج من كل الأجهزة»: every app device and every session of the user. */
  endUserAll(userId: number): Promise<unknown> {
    return firstValueFrom(this.http.delete(DEVICE_PATHS.user(userId)));
  }

  /** «ربط جهاز حضور ذاتي»: a new pairing code (shown once; 409 pairing_not_kiosk for any other account). */
  createPairing(userId: number): Promise<KioskPairingCreateResponse> {
    return firstValueFrom(this.http.post<KioskPairingCreateResponse>(DEVICE_PATHS.kioskPairing(userId), {}));
  }

  /** The dialog closed before the tablet paired: the open code ends at once. */
  cancelPairing(userId: number): Promise<unknown> {
    return firstValueFrom(this.http.delete(DEVICE_PATHS.kioskPairing(userId)));
  }
}

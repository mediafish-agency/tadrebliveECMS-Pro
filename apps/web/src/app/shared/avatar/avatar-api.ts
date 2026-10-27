import type { HttpClient } from '@angular/common/http';
import type { Observable } from 'rxjs';
import { API, type MyProfile, type MyProfilePatch } from '@ecms/shared';

/**
 * «الصورة الشخصية» endpoints of one person (@ecms/shared people.ts): the signed-in user's own («إعداداتي»: API.me.*) or
 * another user's, by an admin with user:update («الملف الشخصي»: API.users.avatar(id)). Every answer is the MyProfile after.
 */
export interface AvatarEndpoints {
  /** PUT the two sizes (avatar-prepare.ts avatarFormData) */
  upload(form: FormData): Observable<MyProfile>;
  remove(): Observable<MyProfile>;
  /** the portal consent: the user's own «اعرض صورتي…», or an admin's «بموافقة المدرس» */
  consent(on: boolean): Observable<MyProfile>;
}

export const myAvatarEndpoints = (http: HttpClient): AvatarEndpoints => ({
  upload: (form) => http.put<MyProfile>(API.me.avatar, form),
  remove: () => http.delete<MyProfile>(API.me.avatar),
  consent: (on) => http.patch<MyProfile>(API.me.profile, { portalPhotoConsent: on } satisfies MyProfilePatch),
});

export const userAvatarEndpoints = (http: HttpClient, userId: number): AvatarEndpoints => ({
  upload: (form) => http.put<MyProfile>(API.users.avatar(userId), form),
  remove: () => http.delete<MyProfile>(API.users.avatar(userId)),
  consent: (on) => http.put<MyProfile>(API.users.avatarConsent(userId), { consent: on }),
});

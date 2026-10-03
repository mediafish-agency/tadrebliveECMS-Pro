import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'ecms:public';
export const PERMISSION = 'ecms:permission';
export const ROUTE_KIND = 'ecms:route-kind';

/** No authentication required. */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Require permission `${model}:${action}` (or any string like 'payment:collect'). Enforced by the global PermissionsGuard. */
export const Can = (modelOrPerm: string, action?: string) => SetMetadata(PERMISSION, action ? `${modelOrPerm}:${action}` : modelOrPerm);
/** Only on the platform host (ecms.tadreb.live). Default for controllers is tenant hosts only. */
export const PlatformApi = () => SetMetadata(ROUTE_KIND, 'platform');
/** Served on any host (platform, tenant, or public context). */
export const AnyHost = () => SetMetadata(ROUTE_KIND, 'any');

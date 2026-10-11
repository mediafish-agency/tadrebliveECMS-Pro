/** The p4-0 skeletons' answer until a work package replaces a body: 501 `not_implemented`. */
import { apiError } from '../core/http/errors.js';

export const portalNotImplemented = () => apiError(501, 'not_implemented', { ar: 'هذه الخدمة غير متاحة بعد', en: 'Not implemented yet' });

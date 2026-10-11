/** The database the portal specs CREATE / DROP their throw-away databases through, read BEFORE platform-test-db.ts points PLATFORM_DB elsewhere. */
import '../core/test-env.js';

export const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';

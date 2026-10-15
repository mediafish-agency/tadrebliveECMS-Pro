/**
 * Q5 — import FIRST in every Phase 5 QA spec (before anything reads env()): the database CREATE / DROP go through the
 * current PLATFORM_DB (the run's migrated admin database), then PLATFORM_DB points at this file's own throw-away
 * platform database `ecms_platform_q5w_<run>` (every Q5 database carries the `q5w` prefix: `ecms_t_q5w<run>a|b`),
 * an Odoo URL + secret key + instance id (the central OTP route counts as available only with ODOO_API_URL set; the
 * in-process fake Odoo's real URL is set with setOdooClientOptionsForTests once it listens).
 */
import '../../core/test-env.js';
import { randomBytes } from 'node:crypto';

export const QA_RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
/** the database CREATE / DROP go through (read before PLATFORM_DB is pointed at the throw-away one) */
export const QA_ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
export const QA_PLATFORM_DB = `ecms_platform_q5w_${QA_RUN}`;
process.env.PLATFORM_DB = QA_PLATFORM_DB;
process.env.PUBLIC_IP ??= '203.0.113.7';
process.env.ODOO_API_URL ??= 'http://127.0.0.1:9/ecms/api/v1';
process.env.ECMS_SECRET_KEY ??= randomBytes(32).toString('base64');
process.env.ECMS_INSTANCE_ID ??= 'q5w';

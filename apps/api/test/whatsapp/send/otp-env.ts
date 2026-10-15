/**
 * Import FIRST in an M2 OTP spec (before the world): an Odoo URL (and the secret key env() then requires) is configured
 * before anything reads env() — the central route counts as available only with ODOO_API_URL set. The in-process
 * fake's real URL is set with setOdooClientOptionsForTests once it listens; the world seals with its own test key.
 */
import { randomBytes } from 'node:crypto';

process.env.ODOO_API_URL ??= 'http://127.0.0.1:9/ecms/api/v1';
process.env.ECMS_SECRET_KEY ??= randomBytes(32).toString('base64');
process.env.ECMS_INSTANCE_ID ??= 'test-m2';

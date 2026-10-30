/** Every seeded page, in the order the editor's list and the tests show them. */
import type { SeedPage } from '../types.js';
import { AUDIENCE_PAGES } from './audiences.js';
import { ABOUT_PAGE, CONTACT_PAGE, DEMO_PAGE } from './company.js';
import { FEATURE_PAGES } from './features.js';
import { HOME_PAGE } from './home.js';
import { LANDING_PAGES } from './landing.js';
import { LEGAL_PAGES } from './legal.js';
import { PRICING_PAGE } from './pricing.js';
import { NOT_FOUND_PAGE, SERVER_ERROR_PAGE } from './system.js';

export const SEED_PAGES: readonly SeedPage[] = [
  HOME_PAGE, ...FEATURE_PAGES, ...AUDIENCE_PAGES, PRICING_PAGE, DEMO_PAGE, CONTACT_PAGE, ABOUT_PAGE, ...LEGAL_PAGES, ...LANDING_PAGES, NOT_FOUND_PAGE, SERVER_ERROR_PAGE,
];

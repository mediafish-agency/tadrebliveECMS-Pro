/**
 * What A5's website API answers beyond the p3-0 contracts (A5 = branch saas-a5), kept in this light module so the
 * inquiry form and the domain section do not load the builder's code. Every item is a contract request in W5's
 * report: the integrator moves them to @ecms/shared (routes.ts, site/center-dto.ts) and these become re-exports.
 */
import type { CenterSiteStatus, GroupPublicDto, L, TeacherProfileDto } from '@ecms/shared';

/**
 * A5's routes that are not in `API.website` yet (the integrator adds them to packages/shared/src/routes.ts).
 * TODO(integration): replace with API.website.inquiryPrefill(id) once routes.ts has it.
 */
export const WEBSITE_ROUTES_PENDING = {
  /** GET (SiteInquiryStudentPrefill): «تسجيل طالب جديد بهذه البيانات»; site-inquiry:read */
  inquiryPrefill: (id: number) => `/api/website/inquiries/${id}/prefill`,
} as const;

/** Why a center's site answers the 503 page (A5's availability.ts). */
export type CenterSiteUnavailableReason = 'suspended' | 'locked';

/**
 * GET API.website.status as A5 answers it: CenterSiteStatus plus whether visitors can reach the site (a suspended or
 * locked center's site answers the 503 page) and the live canonical domain. TODO(integration): fold into
 * CenterSiteStatus (site/center-dto.ts).
 */
export type CenterSiteStatusView = CenterSiteStatus & {
  availability?: { available: boolean; reason: CenterSiteUnavailableReason | null };
  canonicalDomain?: string | null;
};

/**
 * A teacher / group of the builder's lists: A5 adds the record's own name — a teacher's as `L` (Arabic and English), a
 * group's as its one name. TODO(integration): into center-dto.ts.
 */
export type TeacherProfileRow = TeacherProfileDto & { name?: L | string };
export type GroupPublicRow = GroupPublicDto & { name?: string };

/** GET inquiries/:id/prefill (A5's SiteInquiryStudentPrefill): the student form's values from an inquiry. */
export interface SiteInquiryStudentPrefill {
  inquiryId: number;
  values: {
    nameAr: string;
    phone: string | null;
    guardianName: string | null;
    guardianPhone: string | null;
    gradeId: number | null;
    source: 'other';
    notes: string | null;
  };
  /** the requested course's group, and its subject */
  groupId: number | null;
  subjectId: number | null;
}

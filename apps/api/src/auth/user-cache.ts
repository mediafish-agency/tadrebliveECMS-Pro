/**
 * OWNER: A2. In-process cache of {perms, tokenVersion, teacherId, active} per tenant user (60 s TTL).
 * Contract used by A3 (users/roles changes): call invalidateUserCache after changing a user's roles,
 * a role's permissions (userId omitted = whole tenant), deactivation or password change.
 */
export function invalidateUserCache(_tenantId: number, _userId?: number): void {
  /* stub — A2 implements */
}

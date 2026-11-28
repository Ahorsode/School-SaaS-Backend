/**
 * Who a database transaction runs for. The API builds this only from a verified token and a
 * membership check (P02). Never fill it from raw request input.
 */
export interface TenantContext {
  /** The signed-in person (app.app_user.id). */
  userId: string;
  /** The school being worked in. Omit it for user-only work, such as listing your schools. */
  schoolId?: string | null;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class InvalidTenantContextError extends Error {
  constructor(field: keyof TenantContext) {
    super(`Tenant context ${field} must be a UUID`);
    this.name = 'InvalidTenantContextError';
  }
}

/** Rejects anything that is not a UUID before it reaches the database. */
export function assertTenantContext(ctx: TenantContext): void {
  if (typeof ctx.userId !== 'string' || !UUID_PATTERN.test(ctx.userId)) {
    throw new InvalidTenantContextError('userId');
  }
  if (
    ctx.schoolId !== undefined &&
    ctx.schoolId !== null &&
    (typeof ctx.schoolId !== 'string' || !UUID_PATTERN.test(ctx.schoolId))
  ) {
    throw new InvalidTenantContextError('schoolId');
  }
}

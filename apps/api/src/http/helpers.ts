import type { Context, MiddlewareHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AuthClaims, Authenticator, Role } from '../auth/claims.js';
import { MFA_REQUIRED_CODE, MfaRequiredError } from '../auth/mfa.js';
import { MfaError } from '../modules/mfa/errors.js';
import { DataAccessError } from '../config/dynamodb.js';
import { AccessDeniedError } from './errors.js';
import { setRequestActor } from '../modules/audit/context.js';
import { CoreError } from '../modules/core/service.js';
import { DocumentError } from '../modules/documents/errors.js';
import { FinanceError } from '../modules/finance/service.js';
import { PeriodClosedError } from '../modules/finance/periodLock.js';
import { ClosingBlockedError, PeriodError } from '../modules/finance/periodLock.js';
import { MeterError } from '../modules/meters/errors.js';
import { BulkJobError } from '../modules/bulkjobs/errors.js';
import { TicketError } from '../modules/tickets/errors.js';
import { PollError } from '../modules/polls/errors.js';
import { PaymentsError } from '../modules/payments/service.js';
import { PortalError } from '../modules/portal/service.js';
import type { TableKeys } from '../modules/core/types.js';
import { ValidationError } from '../modules/core/validation.js';
import { FeatureDisabledError, featureDisabledBody } from '../modules/features/guard.js';
import { EntitlementError, entitlementErrorBody } from '../modules/subscriptions/entitlements.js';
import { SubscriptionError } from '../modules/subscriptions/errors.js';
import { InviteError } from '../modules/resident-invites/errors.js';
import { PrivacyError } from '../modules/privacy/errors.js';

/** Modul rotalarinin ortak Hono ortami: dogrulanmis claim'ler `claims` altinda. */
export type Env = { Variables: { claims: AuthClaims } };

/** Istemciye ic DynamoDB anahtarlarini (PK/SK) gostermeyiz. */
export function publicView<T extends object>(item: T): Omit<T, 'PK' | 'SK'> {
  const { PK: _pk, SK: _sk, ...rest } = item as T & Partial<TableKeys>;
  return rest as Omit<T, 'PK' | 'SK'>;
}

export async function readJson(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new ValidationError('Gecersiz JSON govdesi');
  }
}

/** Kimlik dogrulanamazsa 401; basariliysa claim'leri `c.var.claims`'e koyar. */
export function authenticateWith(authenticate: Authenticator): MiddlewareHandler<Env> {
  return async (c, next) => {
    const claims = await authenticate(c);
    if (!claims) return c.json({ error: 'unauthorized' }, 401);
    c.set('claims', claims);
    // Denetim kayitlari aktoru istek baglamindan okur (destek oturumunda gercek rol platform_admin).
    setRequestActor({
      userId: claims.userId,
      role: claims.supportSessionId ? 'platform_admin' : claims.role,
      ...(claims.supportSessionId ? { supportSessionId: claims.supportSessionId } : {}),
    });
    await next();
  };
}

export function requireRole(roles: readonly Role[]): MiddlewareHandler<Env> {
  return async (c, next) => {
    if (!roles.includes(c.get('claims').role)) {
      return c.json({ error: 'forbidden', message: 'Bu islem icin yetkiniz yok' }, 403);
    }
    await next();
  };
}

export function handleError(err: Error, c: Context) {
  if (err instanceof MfaRequiredError) {
    c.header('cache-control', 'no-store');
    return c.json(
      { error: MFA_REQUIRED_CODE, message: err.message, ...(err.graceUntil ? { graceUntil: err.graceUntil } : {}) },
      403,
    );
  }
  if (err instanceof MfaError) {
    if (err.httpStatus >= 500) console.error(err);
    return c.json({ error: err.code, message: err.message }, err.httpStatus);
  }
  if (err instanceof FeatureDisabledError) {
    return c.json(featureDisabledBody(err.feature), 403);
  }
  if (err instanceof EntitlementError) {
    c.header('cache-control', 'no-store');
    return c.json(entitlementErrorBody(err), err.httpStatus);
  }
  if (err instanceof SubscriptionError) {
    return c.json({ error: err.code, message: err.message }, err.httpStatus);
  }
  if (err instanceof ValidationError) {
    return c.json({ error: 'validation_error', message: err.message, field: err.field }, 400);
  }
  if (err instanceof CoreError) {
    return c.json({ error: err.code, message: err.message }, err.httpStatus);
  }
  if (err instanceof ClosingBlockedError) {
    return c.json({ error: err.code, message: err.message, blockers: err.blockers, warnings: err.warnings }, 422);
  }
  if (err instanceof PeriodError) {
    return c.json({ error: err.code, message: err.message }, err.httpStatus);
  }
  if (err instanceof PeriodClosedError) {
    return c.json({ error: err.code, message: err.message, ...(err.lockedThrough ? { lockedThrough: err.lockedThrough } : {}) }, 409);
  }
  if (err instanceof FinanceError) {
    return c.json({ error: err.code, message: err.message }, err.httpStatus);
  }
  if (err instanceof TicketError) {
    return c.json({ error: err.code, message: err.message }, err.httpStatus);
  }
  if (err instanceof PollError) {
    return c.json({ error: err.code, message: err.message }, err.httpStatus);
  }
  if (err instanceof BulkJobError) {
    return c.json({ error: err.code, message: err.message, ...err.details }, err.httpStatus);
  }
  if (err instanceof MeterError) {
    return c.json({ error: err.code, message: err.message, ...err.details }, err.httpStatus);
  }
  if (err instanceof PaymentsError) {
    if (err.httpStatus >= 500) console.error(err);
    return c.json({ error: err.code, message: err.message }, err.httpStatus);
  }
  if (err instanceof InviteError) {
    return c.json({ error: err.code, message: err.message }, err.httpStatus);
  }
  if (err instanceof PrivacyError) {
    if (err.code === 'rate_limited') c.header('retry-after', '3600');
    return c.json({ error: err.code, message: err.message, ...err.details }, err.httpStatus);
  }
  if (err instanceof AccessDeniedError) {
    return c.json({ error: 'forbidden', message: err.message }, 403);
  }
  if (err instanceof PortalError) {
    return c.json({ error: err.code, message: err.message, ...err.details }, err.httpStatus);
  }
  if (err instanceof DocumentError) {
    if (err.httpStatus >= 500) console.error(err);
    return c.json({ error: err.code, message: err.message }, err.httpStatus);
  }
  if (err instanceof DataAccessError) {
    if (err.httpStatus >= 500) console.error(err);
    return c.json({ error: err.code, message: err.message }, err.httpStatus as ContentfulStatusCode);
  }
  console.error(err);
  return c.json({ error: 'internal_error' }, 500);
}

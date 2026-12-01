/** Adim 8: KVKK hatalari (http/helpers handleError ayni bicimde dondurur). */
export type PrivacyErrorCode =
  | 'legal_version_outdated'
  | 'not_required'
  | 'no_context'
  | 'not_found'
  | 'conflict'
  | 'blocked'
  | 'confirm_mismatch'
  | 'rate_limited'
  | 'storage_unavailable';

export class PrivacyError extends Error {
  constructor(
    readonly code: PrivacyErrorCode,
    message: string,
    readonly httpStatus: 400 | 403 | 404 | 409 | 429 | 503,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'PrivacyError';
  }
}

/** Adim 6-5: davet hatalari (http/helpers handleError ayni bicimde dondurur). */
export class InviteError extends Error {
  constructor(
    readonly code: 'whatsapp_unavailable' | 'attestation_required',
    message: string,
    readonly httpStatus: 400 | 503,
  ) {
    super(message);
    this.name = 'InviteError';
  }
}

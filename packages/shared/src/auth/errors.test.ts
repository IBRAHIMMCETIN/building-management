import { describe, expect, it } from 'vitest';
import { AuthFlowError, RESET_MESSAGES, toAuthFlowError, toPasswordResetError } from './errors';

const cognitoError = (name: string, message: string) => Object.assign(new Error(message), { name });

describe('toPasswordResetError (Sifremi unuttum)', () => {
  it.each([
    ['InvalidParameterException', 'Cannot reset password for the user as there is no registered/verified email or phone_number', 'ResetNoVerifiedEmail', RESET_MESSAGES.noVerifiedEmail],
    ['NotAuthorizedException', 'User password cannot be reset in the current state.', 'ResetNotActivated', RESET_MESSAGES.notActivated],
    ['LimitExceededException', 'Exceeded daily email limit for the operation or the account. If a higher limit is required, please configure your user pool to use your own Amazon SES configuration for sending email.', 'ResetDailyEmailLimit', RESET_MESSAGES.dailyEmailLimit],
    ['LimitExceededException', 'Attempt limit exceeded, please try after some time.', 'LimitExceededException', RESET_MESSAGES.attemptLimit],
    ['TooManyRequestsException', 'Too many requests', 'TooManyRequestsException', RESET_MESSAGES.attemptLimit],
    ['CodeDeliveryFailureException', 'Unable to deliver message', 'CodeDeliveryFailureException', RESET_MESSAGES.deliveryFailed],
  ])('%s (%s) -> %s', (name, message, code, text) => {
    const out = toPasswordResetError(cognitoError(name, message));
    expect(out).toBeInstanceOf(AuthFlowError);
    expect(out.code).toBe(code);
    expect(out.message).toBe(text);
  });

  it('sifirlama baglaminda "E-posta veya şifre hatalı" demez', () => {
    const out = toPasswordResetError(cognitoError('NotAuthorizedException', 'User password cannot be reset in the current state.'));
    expect(out.message).not.toBe(toAuthFlowError(cognitoError('NotAuthorizedException', 'Incorrect username or password.')).message);
  });

  it('taninmayan hatalarda genel ceviriye duser', () => {
    expect(toPasswordResetError(cognitoError('InvalidParameterException', 'Username should be either an email or a phone number.')).message).toBe('Girilen bilgiler geçersiz.');
    expect(toPasswordResetError(new Error('x')).code).toBe('Error');
  });

  it('zaten cevrilmis hatayi oldugu gibi birakir', () => {
    const e = new AuthFlowError('NetworkError', 'ag yok');
    expect(toPasswordResetError(e)).toBe(e);
  });
});

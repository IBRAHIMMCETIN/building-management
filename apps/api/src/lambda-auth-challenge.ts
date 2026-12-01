import {
  createCreateAuthChallengeHandler,
  createCustomAuthDepsFromEnv,
  createDefineAuthChallengeHandler,
  createVerifyAuthChallengeHandler,
  type CustomAuthDeps,
} from './auth/customAuth/triggers.js';
import { installLogMasking } from './observability/pii.js';

// Adim 8-3: loglarda kisisel veri maskelenir (giris numarasi dahil).
installLogMasking();

/**
 * Adim 5a - Cognito ozel dogrulama tetikleyicileri (Terraform: `infra/auth_otp.tf`).
 * Tek paket, uc Lambda: `auth-challenge.define`, `auth-challenge.create`, `auth-challenge.verify`.
 * Bagimliliklar ilk cagrida kurulur (Define icin KMS / WhatsApp yapilandirmasi gerekmez).
 */

let deps: CustomAuthDeps | undefined;
const getDeps = () => (deps ??= createCustomAuthDepsFromEnv());

let define: ReturnType<typeof createDefineAuthChallengeHandler> | undefined;
let create: ReturnType<typeof createCreateAuthChallengeHandler> | undefined;
let verify: ReturnType<typeof createVerifyAuthChallengeHandler> | undefined;

export const defineHandler: ReturnType<typeof createDefineAuthChallengeHandler> = (event) => (define ??= createDefineAuthChallengeHandler(getDeps()))(event);
export const createHandler: ReturnType<typeof createCreateAuthChallengeHandler> = (event) => (create ??= createCreateAuthChallengeHandler(getDeps()))(event);
export const verifyHandler: ReturnType<typeof createVerifyAuthChallengeHandler> = (event) => (verify ??= createVerifyAuthChallengeHandler(getDeps()))(event);

export { defineHandler as define, createHandler as create, verifyHandler as verify };

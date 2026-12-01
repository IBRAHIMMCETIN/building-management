import { createPreTokenHandler } from './auth/preTokenGeneration.js';
import { installLogMasking } from './observability/pii.js';

// Adim 8-3: loglarda kisisel veri maskelenir.
installLogMasking();

/** Cognito Pre Token Generation V2 tetikleyicisi (Terraform: `infra/cognito.tf`). */
export const handler = createPreTokenHandler();

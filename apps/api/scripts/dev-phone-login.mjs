/**
 * Adim 5a - telefon + WhatsApp kodu ile giris akisini uctan uca deneme betigi (gelistirme / dev ortami).
 *
 * Akis: POST /api/public/auth/phone/start -> Cognito InitiateAuth (CUSTOM_AUTH, SRP'siz) ->
 *       bilet cevabi -> WhatsApp'a gelen (mock'ta OTP_DEV_FIXED_CODE) kod -> token.
 *
 * Kullanim (apps/api icinde, Terraform ciktilariyla):
 *   export AWS_REGION=eu-north-1
 *   export API_BASE_URL=$(terraform -chdir=../../infra output -raw api_url)
 *   export COGNITO_CLIENT_ID=$(terraform -chdir=../../infra output -raw cognito_user_pool_client_id)
 *
 *   npm run dev:phone-login -- --phone "0532 123 45 67"
 *   npm run dev:phone-login -- --phone "0532 123 45 67" --code 111111   # sabit gelistirme kodu
 *
 * Yalnizca token'larin alindigini ve claim'leri yazar; token'larin kendisini yazdirmaz (--show-tokens
 * verilmedikce). Gizli anahtar istemez: web istemcisi gizli anahtarsizdir.
 */
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { CognitoIdentityProviderClient, InitiateAuthCommand, RespondToAuthChallengeCommand } from '@aws-sdk/client-cognito-identity-provider';

/** @type {Record<string, string>} */
const MESSAGES = {
  unavailable: 'Bu numarayla telefonla giriş yapılamıyor. E-posta ile giriş yapın.',
  rate_limited: 'Çok fazla kod istendi. Bir süre sonra tekrar deneyin.',
  error: 'Kod gönderilemedi. Biraz sonra tekrar deneyin.',
};

/** @param {string | undefined} jwt */
function decodeClaims(jwt) {
  if (!jwt) return {};
  const [, payload] = jwt.split('.');
  return payload ? JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) : {};
}

async function main() {
  const { values } = parseArgs({
    options: {
      phone: { type: 'string' },
      code: { type: 'string' },
      'api-base-url': { type: 'string' },
      'client-id': { type: 'string' },
      'show-tokens': { type: 'boolean', default: false },
    },
  });
  const apiBase = (values['api-base-url'] ?? process.env.API_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
  const clientId = values['client-id'] ?? process.env.COGNITO_CLIENT_ID;
  if (!values.phone) throw new Error('--phone zorunlu');
  if (!clientId) throw new Error('COGNITO_CLIENT_ID (veya --client-id) zorunlu');

  // 1. Baslatma bileti (IP siniri burada).
  const res = await fetch(`${apiBase}/api/public/auth/phone/start`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ phone: values.phone }),
  });
  /** @type {{ username?: string; ticket?: string; message?: string }} */
  const start = await res.json();
  if (!res.ok || !start.username || !start.ticket) throw new Error(`Baslatma basarisiz (${res.status}): ${start.message ?? 'bilinmeyen hata'}`);
  console.log(`Bilet alindi: ${start.username.slice(0, 4)}******${start.username.slice(-2)}`);

  const cognito = new CognitoIdentityProviderClient({});
  /** @param {{ Session?: string; ChallengeParameters?: Record<string, string> }} step @param {string} answer */
  const respond = async (step, answer) =>
    cognito.send(
      new RespondToAuthChallengeCommand({
        ClientId: clientId,
        ChallengeName: 'CUSTOM_CHALLENGE',
        Session: step.Session,
        ChallengeResponses: { USERNAME: step.ChallengeParameters?.USERNAME ?? start.username, ANSWER: answer },
      }),
    );

  // 2. CUSTOM_AUTH (SRP'siz): ilk challenge bilet.
  let step = await cognito.send(
    new InitiateAuthCommand({ ClientId: clientId, AuthFlow: 'CUSTOM_AUTH', AuthParameters: { USERNAME: start.username } }),
  );
  if (step.ChallengeParameters?.step !== 'ticket') throw new Error(`Beklenmeyen ilk adim: ${JSON.stringify(step.ChallengeParameters)}`);
  step = await respond(step, start.ticket);

  // 3. Kod adimi.
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    let fixed = values.code;
    while (!step.AuthenticationResult) {
      const p = step.ChallengeParameters ?? {};
      if (p.step !== 'otp') throw new Error(`Beklenmeyen adim: ${JSON.stringify(p)}`);
      if (p.delivery !== 'whatsapp') {
        console.log(MESSAGES[p.delivery ?? ''] ?? `Kod gonderilmedi (${p.delivery})`);
        process.exitCode = 1;
        return;
      }
      console.log(`WhatsApp'a ${p.codeLength} haneli kod gonderildi (kalan hak: ${p.attemptsLeft}, sure: ${p.expiresInSeconds} sn).`);
      const code = fixed ?? (await rl.question('Kod: ')).trim();
      fixed = undefined;
      try {
        step = await respond(step, code);
      } catch (err) {
        if (err instanceof Error && err.name === 'NotAuthorizedException') {
          console.log('Giris basarisiz (yanlis kod / sure doldu / hak bitti). Bastan baslayin.');
          process.exitCode = 1;
          return;
        }
        throw err;
      }
    }
  } finally {
    rl.close();
  }

  const id = decodeClaims(step.AuthenticationResult?.IdToken);
  console.log('Giris basarili. ID token claimleri:', { sub: id.sub, phone_number: id.phone_number, role: id.role, apartmentId: id.apartmentId });
  if (values['show-tokens']) console.log(JSON.stringify(step.AuthenticationResult, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? `${err.name}: ${err.message}` : err);
  process.exitCode = 1;
});

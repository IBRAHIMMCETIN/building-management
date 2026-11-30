import {
  AdminCreateUserCommand,
  AdminGetUserCommand,
  AdminSetUserPasswordCommand,
  AdminUpdateUserAttributesCommand,
  AdminUserGlobalSignOutCommand,
  CognitoIdentityProviderClient,
  UserNotFoundException,
} from '@aws-sdk/client-cognito-identity-provider';
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import type { AuthIdentity } from '../src/auth/claims.js';
import { createMockAuthenticator, encodeMockToken } from '../src/auth/authenticators.js';
import { OTP_DEFAULTS, type OtpConfig } from '../src/auth/customAuth/config.js';
import { createLocalOtpMacer } from '../src/auth/customAuth/mac.js';
import { createMemoryOtpStore } from '../src/auth/customAuth/store.js';
import { DataAccessError, resetDynamoCache } from '../src/config/dynamodb.js';
import type { ApartmentRoleRepository } from '../src/modules/apartment-roles/repository.js';
import { createApartmentRoleService } from '../src/modules/apartment-roles/service.js';
import type { ApartmentRole } from '../src/modules/apartment-roles/types.js';
import type { CoreRepository } from '../src/modules/core/repository.js';
import type { Site, Unit } from '../src/modules/core/types.js';
import { FEATURE_CATALOG } from '../src/modules/features/catalog.js';
import { staticSiteFeatureReader } from '../src/modules/features/guard.js';
import { resolveAccount } from '../src/modules/identity/accounts.js';
import {
  PhoneInUseError,
  createDynamoPhoneIdentityStore,
  createMemoryPhoneIdentityStore,
  phoneIdentityKeys,
} from '../src/modules/identity/phoneIdentity.js';
import { PhoneChangeError, createLazyPhoneChangeService, createMemoryPendingPhoneStore, createPhoneChangeService } from '../src/modules/me/phoneChange.js';
import { meRoutes } from '../src/modules/me/routes.js';
import { type MembershipRepository, membershipKeys } from '../src/modules/memberships/repository.js';
import { createMembershipService } from '../src/modules/memberships/service.js';
import type { UnitMembership } from '../src/modules/portal/types.js';
import { createCognitoDirectory, randomPermanentPassword, type UserDirectory } from '../src/modules/residents/directory.js';
import type { Person, PersonRepository } from '../src/modules/residents/repository.js';
import { createResidentsService } from '../src/modules/residents/service.js';
import { createMemoryWhatsAppQuota } from '../src/modules/whatsapp/quota.js';

/**
 * Adim 5b - telefon kimligi (`PHONE#`), telefonla davet, yonetici numara duzeltmesi ve kullanicinin
 * kendi numara degisikligi (WhatsApp koduyla).
 */

const NOW = new Date('2026-11-29T09:00:00.000Z');
const APT = 'apt-1';
const OTHER_APT = 'apt-2';
const ts = NOW.toISOString();
const stamp = { createdAt: ts, createdBy: 'seed', updatedAt: ts, updatedBy: 'seed', version: 1 };
const quiet = { info: () => {}, error: () => {} };

// ---------------------------------------------------------------------------
// Ortak sahteler
// ---------------------------------------------------------------------------

type FakeDirectory = UserDirectory & {
  created: { email?: string; phone?: string; passwordless?: boolean; sendInvitation?: boolean }[];
  cognitoPhones: Map<string, string>;
  signOuts: string[];
  failSetPhone: boolean;
};

function fakeDirectory(seed: Record<string, string> = {}): FakeDirectory {
  const byEmail = new Map(Object.entries(seed));
  let n = 0;
  const dir: FakeDirectory = {
    kind: 'cognito',
    created: [],
    cognitoPhones: new Map(),
    signOuts: [],
    failSetPhone: false,
    async findOrCreate({ email, phone, passwordless, sendInvitation }) {
      const found = byEmail.get(email);
      if (found) return { userId: found, created: false };
      const userId = `user-${++n}`;
      byEmail.set(email, userId);
      if (phone) dir.cognitoPhones.set(userId, phone);
      dir.created.push({ email, phone, passwordless, sendInvitation });
      return { userId, created: true };
    },
    async findByEmail(email) {
      return byEmail.get(email);
    },
    async createWithPhone({ phone }) {
      const userId = `user-${++n}`;
      dir.cognitoPhones.set(userId, phone);
      dir.created.push({ phone, passwordless: true });
      return { userId, created: true };
    },
    async getPhone(userId) {
      return dir.cognitoPhones.get(userId);
    },
    async setPhone(userId, phone) {
      if (dir.failSetPhone) throw new Error('cognito down');
      dir.cognitoPhones.set(userId, phone);
    },
    async signOut(userId) {
      dir.signOuts.push(userId);
    },
    async resendInvitation() {
      return 'sent';
    },
  };
  return dir;
}

function memoryPeople() {
  const people = new Map<string, Person>();
  const repo: PersonRepository = {
    get: async (apt, user) => people.get(`${apt}|${user}`),
    list: async (apt) => [...people.values()].filter((p) => p.apartmentId === apt),
    create: async (p) => {
      if (people.has(`${p.apartmentId}|${p.userId}`)) throw new DataAccessError('conflict', 'var');
      people.set(`${p.apartmentId}|${p.userId}`, p);
    },
    update: async (p, v) => {
      if (people.get(`${p.apartmentId}|${p.userId}`)?.version !== v) throw new DataAccessError('conflict', 'surum');
      people.set(`${p.apartmentId}|${p.userId}`, p);
    },
  };
  return { people, repo };
}

const person = (apartmentId: string, userId: string, over: Partial<Person> = {}): Person => ({
  PK: `APT#${apartmentId}`,
  SK: `PERSON#${userId}`,
  entityType: 'PERSON',
  apartmentId,
  userId,
  fullName: 'Ayşe Yılmaz',
  ...stamp,
  ...over,
});

const unit = (id: string): Unit => ({
  PK: `APT#${APT}`,
  SK: `UNIT#${id}`,
  entityType: 'UNIT',
  status: 'active',
  ...stamp,
  unitId: id,
  siteId: APT,
  blockId: 'b1',
  number: id,
  type: 'flat',
  grossAreaTenthsM2: 1000,
  exemptions: [],
});

function residentsWorld(opts: { phoneLogin?: boolean; seedEmails?: Record<string, string>; directory?: UserDirectory } = {}) {
  const memberships = new Map<string, UnitMembership>();
  const membershipRepo: MembershipRepository = {
    get: async (apt, user, u) => memberships.get(`${apt}|${user}|${u}`),
    list: async (apt, f = {}) => [...memberships.values()].filter((m) => m.apartmentId === apt && (!f.unitId || m.unitId === f.unitId)),
    create: async (m) => {
      const k = `${m.apartmentId}|${m.userId}|${m.unitId}`;
      if (memberships.has(k)) throw new DataAccessError('conflict', 'var');
      memberships.set(k, m);
    },
    update: async (m) => void memberships.set(`${m.apartmentId}|${m.userId}|${m.unitId}`, m),
  };
  const units = [unit('u1'), unit('u2'), unit('u3')];
  const core: Pick<CoreRepository, 'getUnit' | 'getBlock' | 'getSite'> = {
    getUnit: async (apt, id) => units.find((u) => u.siteId === apt && u.unitId === id),
    getBlock: async () => undefined,
    getSite: async () => undefined,
  };
  const { people, repo } = memoryPeople();
  // Gercek Cognito dizini (aws-sdk-client-mock) verilebilir; sahte dizinin alanlari o durumda kullanilmaz.
  const directory = (opts.directory ?? fakeDirectory(opts.seedEmails)) as FakeDirectory;
  const phones = createMemoryPhoneIdentityStore(() => NOW);
  const membershipService = createMembershipService({ repository: membershipRepo, core, now: () => NOW });
  const service = createResidentsService({
    people: repo,
    core,
    memberships: membershipService,
    directory,
    phones,
    phoneLoginEnabled: async () => opts.phoneLogin ?? false,
    now: () => NOW,
    log: quiet,
  });
  const app = createApp({ version: 'test', authenticate: createMockAuthenticator(), membershipService, residentsService: service });
  const call = async (method: string, path: string, body?: unknown, role = 'apartment_manager', apartmentId = APT) => {
    const res = await app.request(`/api/residents${path}`, {
      method,
      headers: { authorization: `Bearer ${encodeMockToken({ sub: 'mgr-1', role, apartmentId })}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  return { service, call, people, memberships, directory, phones };
}

// ---------------------------------------------------------------------------
// Telefon kimligi deposu
// ---------------------------------------------------------------------------

describe('Adim 5b: PHONE# telefon kimligi', () => {
  it('bellek deposu: tekil talep, ayni kullaniciya idempotent, baskasina 409; tasima eskiyi siler', async () => {
    const s = createMemoryPhoneIdentityStore(() => NOW);
    expect(await s.claim('+905321112233', 'u1', 'mgr', { action: 'phone_identity.claim', apartmentId: APT })).toEqual({ created: true });
    expect(await s.claim('+905321112233', 'u1', 'mgr')).toEqual({ created: false });
    await expect(s.claim('+905321112233', 'u2', 'mgr')).rejects.toBeInstanceOf(PhoneInUseError);
    await s.move({ userId: 'u1', from: '+905321112233', to: '+905339998877', actorId: 'u1', audit: { action: 'auth.phone_changed' } });
    expect(await s.get('+905321112233')).toBeUndefined();
    expect((await s.get('+905339998877'))?.userId).toBe('u1');
    await expect(s.move({ userId: 'u2', to: '+905339998877', actorId: 'u2', audit: { action: 'auth.phone_changed' } })).rejects.toBeInstanceOf(PhoneInUseError);
    expect(s.audits.map((a) => [a.action, a.target])).toEqual([
      ['phone_identity.claim', { type: 'user', id: 'u1' }],
      ['auth.phone_changed', { type: 'user', id: 'u1' }],
    ]);
    expect(await s.getMany(['+905339998877', '+905000000000'])).toEqual(new Map([['+905339998877', 'u1']]));
  });

  describe('DynamoDB', () => {
    const ddb = mockClient(DynamoDBDocumentClient);
    beforeEach(() => {
      ddb.reset();
      resetDynamoCache();
      process.env.DYNAMODB_TABLE_NAME = 'bm-test-table';
      process.env.AWS_REGION = 'eu-north-1';
      delete process.env.AUDIT_TABLE_NAME;
    });

    it('talep: attribute_not_exists kosullu yazim; yaris kaybedilirse 409', async () => {
      const s = createDynamoPhoneIdentityStore(() => NOW);
      ddb.on(GetCommand).resolves({});
      ddb.on(TransactWriteCommand).resolves({});
      expect(await s.claim('+905321112233', 'u1', 'mgr')).toEqual({ created: true });
      const put = ddb.commandCalls(TransactWriteCommand)[0]!.args[0].input.TransactItems![0]!.Put!;
      expect(put).toMatchObject({
        Item: { ...phoneIdentityKeys.identity('+905321112233'), userId: 'u1', entityType: 'PHONE_IDENTITY', status: 'active' },
        ConditionExpression: 'attribute_not_exists(PK) OR #status = :released',
        ExpressionAttributeValues: { ':released': 'released' },
      });

      ddb.reset();
      ddb.on(GetCommand).resolvesOnce({}).resolves({ Item: { userId: 'u9', phone: '+905321112233' } });
      ddb.on(TransactWriteCommand).rejects(new TransactionCanceledException({ message: 'x', $metadata: {}, CancellationReasons: [{ Code: 'ConditionalCheckFailed' }] }));
      await expect(s.claim('+905321112233', 'u1', 'mgr')).rejects.toBeInstanceOf(PhoneInUseError);
    });

    it('birakilmis (released) kayit okumada yok sayilir; numara yeniden talep edilebilir', async () => {
      const s = createDynamoPhoneIdentityStore(() => NOW);
      ddb.on(GetCommand).resolves({ Item: { ...phoneIdentityKeys.identity('+905321112233'), userId: 'eski', phone: '+905321112233', status: 'released' } });
      ddb.on(TransactWriteCommand).resolves({});
      expect(await s.get('+905321112233')).toBeUndefined();
      expect(await s.claim('+905321112233', 'u1', 'mgr')).toEqual({ created: true });
    });

    it('tasima: silme yok; eski kayit (bu kullaniciya aitse) released + TTL, yeni kayit kosullu; tek islem', async () => {
      const s = createDynamoPhoneIdentityStore(() => NOW);
      ddb.on(GetCommand).resolves({ Item: { ...phoneIdentityKeys.identity('+905321112233'), userId: 'u1', phone: '+905321112233', status: 'active' } });
      ddb.on(TransactWriteCommand).resolves({});
      await s.move({ userId: 'u1', from: '+905321112233', to: '+905339998877', actorId: 'u1', audit: { action: 'auth.phone_changed' } });
      const items = ddb.commandCalls(TransactWriteCommand)[0]!.args[0].input.TransactItems!;
      expect(items.some((i) => 'Delete' in i)).toBe(false);
      expect(items[0]!.Update).toMatchObject({
        Key: phoneIdentityKeys.identity('+905321112233'),
        UpdateExpression: 'SET #status = :released, releasedAt = :at, releasedBy = :by, #ttl = :ttl',
        ConditionExpression: 'userId = :u AND (attribute_not_exists(#status) OR #status = :active)',
        ExpressionAttributeValues: { ':u': 'u1', ':released': 'released', ':ttl': Math.floor(NOW.getTime() / 1000) + 90 * 86_400 },
      });
      expect(items[1]!.Put).toMatchObject({ Item: { PK: 'PHONE#+905339998877', userId: 'u1', status: 'active' }, ConditionExpression: 'attribute_not_exists(PK) OR #status = :released' });

      // Eski numara baskasina aitse ona dokunulmaz (yalnizca yeni kayit).
      ddb.reset();
      ddb.on(GetCommand).resolves({ Item: { ...phoneIdentityKeys.identity('+905321112233'), userId: 'baska', phone: '+905321112233' } });
      ddb.on(TransactWriteCommand).resolves({});
      await s.move({ userId: 'u1', from: '+905321112233', to: '+905339998877', actorId: 'u1', audit: { action: 'auth.phone_changed' } });
      expect(ddb.commandCalls(TransactWriteCommand)[0]!.args[0].input.TransactItems!.map((i) => Object.keys(i)[0])).toEqual(['Put']);

      ddb.reset();
      ddb.on(GetCommand).resolves({ Item: { ...phoneIdentityKeys.identity('+905321112233'), userId: 'u1', phone: '+905321112233', status: 'active' } });

      ddb.on(TransactWriteCommand).rejects(new TransactionCanceledException({ message: 'x', $metadata: {}, CancellationReasons: [{ Code: 'None' }, { Code: 'ConditionalCheckFailed' }] }));
      await expect(s.move({ userId: 'u1', from: '+905321112233', to: '+905339998877', actorId: 'u1', audit: { action: 'auth.phone_changed' } })).rejects.toBeInstanceOf(PhoneInUseError);
    });
  });
});

// ---------------------------------------------------------------------------
// Cognito dizini
// ---------------------------------------------------------------------------

describe('Adim 5b: Cognito telefon hesabi', () => {
  it('yalnizca telefonla hesap: mesaj gonderilmez, dogrulanmis telefon, gorunmeyen kalici sifre', async () => {
    const cognito = mockClient(CognitoIdentityProviderClient);
    cognito.on(AdminCreateUserCommand).resolves({ User: { Attributes: [{ Name: 'sub', Value: 'sub-tel' }] } });
    cognito.on(AdminSetUserPasswordCommand).resolves({});
    const dir = createCognitoDirectory('pool', new CognitoIdentityProviderClient({}), () => 'uuid-tel');
    expect(await dir.createWithPhone!({ phone: '+905321112233', fullName: 'Ali Kapıcı' })).toEqual({ userId: 'sub-tel', created: true });
    const create = cognito.commandCalls(AdminCreateUserCommand)[0]!.args[0].input;
    expect(create).toMatchObject({ Username: 'uuid-tel', MessageAction: 'SUPPRESS' });
    expect(create.UserAttributes).toEqual([
      { Name: 'name', Value: 'Ali Kapıcı' },
      { Name: 'phone_number', Value: '+905321112233' },
      { Name: 'phone_number_verified', Value: 'true' },
    ]);
    expect(create).not.toHaveProperty('DesiredDeliveryMediums');
    const pwd = cognito.commandCalls(AdminSetUserPasswordCommand)[0]!.args[0].input;
    expect(pwd).toMatchObject({ Username: 'uuid-tel', Permanent: true });
    expect(pwd.Password).toHaveLength(32);
    cognito.restore();
  });

  it('e-posta + telefonla giris hesabi: e-posta gitmez (SUPPRESS), kalici sifre; numara guncelleme', async () => {
    const cognito = mockClient(CognitoIdentityProviderClient);
    cognito.on(AdminGetUserCommand).rejects(new UserNotFoundException({ message: 'yok', $metadata: {} }));
    cognito.on(AdminCreateUserCommand).resolves({ User: { Attributes: [{ Name: 'sub', Value: 'sub-1' }] } });
    cognito.on(AdminSetUserPasswordCommand).resolves({});
    cognito.on(AdminUpdateUserAttributesCommand).resolves({});
    const dir = createCognitoDirectory('pool', new CognitoIdentityProviderClient({}), () => 'uuid-1');
    expect(await dir.findOrCreate({ email: 'ayse@site.com', fullName: 'Ayşe', phone: '+905321112233', passwordless: true })).toEqual({ userId: 'sub-1', created: true });
    const create = cognito.commandCalls(AdminCreateUserCommand)[0]!.args[0].input;
    expect(create).toMatchObject({ Username: 'uuid-1', MessageAction: 'SUPPRESS' });
    expect(create.UserAttributes).toContainEqual({ Name: 'phone_number', Value: '+905321112233' });
    expect(cognito.commandCalls(AdminSetUserPasswordCommand)[0]!.args[0].input).toMatchObject({ Username: 'uuid-1', Permanent: true });

    await dir.setPhone!('sub-1', '+905339998877');
    expect(cognito.commandCalls(AdminUpdateUserAttributesCommand)[0]!.args[0].input).toEqual({
      UserPoolId: 'pool',
      Username: 'sub-1',
      UserAttributes: [
        { Name: 'phone_number', Value: '+905339998877' },
        { Name: 'phone_number_verified', Value: 'true' },
      ],
    });
    cognito.restore();
  });

  it('setPhone: kullanici havuzda yoksa kisi bilgisiyle yeni havuzda acar ve yeni sub doner; oturum kapatma sessiz', async () => {
    const userNotFound = () => new UserNotFoundException({ message: 'User does not exist.', $metadata: {} });
    const cognito = mockClient(CognitoIdentityProviderClient);
    try {
      cognito.on(AdminUpdateUserAttributesCommand, { Username: 'old-sub' }).rejects(userNotFound());
      cognito.on(AdminUpdateUserAttributesCommand, { Username: 'sub-existing' }).resolves({});
      cognito.on(AdminGetUserCommand).rejects(userNotFound());
      cognito.on(AdminGetUserCommand, { Username: 'var@site.com' }).resolves({ Username: 'u-var', UserAttributes: [{ Name: 'sub', Value: 'sub-existing' }] });
      cognito.on(AdminCreateUserCommand).resolves({ User: { Attributes: [{ Name: 'sub', Value: 'sub-tel' }] } });
      cognito.on(AdminSetUserPasswordCommand).resolves({});
      cognito.on(AdminUserGlobalSignOutCommand).rejects(userNotFound());
      const dir = createCognitoDirectory('pool', new CognitoIdentityProviderClient({}), () => 'uuid-x');

      // Kisi bilgisi yoksa eski davranis: hata yukari cikar.
      await expect(dir.setPhone!('old-sub', '+905321112233')).rejects.toBeInstanceOf(UserNotFoundException);

      // E-postasiz kisi: yalnizca telefonla hesap (ad bossa 'Sakin').
      expect(await dir.setPhone!('old-sub', '+905321112233', { fullName: '  ' })).toBe('sub-tel');
      expect(cognito.commandCalls(AdminCreateUserCommand).at(-1)!.args[0].input.UserAttributes).toEqual([
        { Name: 'name', Value: 'Sakin' },
        { Name: 'phone_number', Value: '+905321112233' },
        { Name: 'phone_number_verified', Value: 'true' },
      ]);

      // E-postasi yeni havuzda zaten olan kisi: o hesabin telefonu guncellenir, sub'i doner.
      const creates = cognito.commandCalls(AdminCreateUserCommand).length;
      expect(await dir.setPhone!('old-sub', '+905321112233', { email: 'var@site.com', fullName: 'Var' })).toBe('sub-existing');
      expect(cognito.commandCalls(AdminCreateUserCommand)).toHaveLength(creates);
      expect(cognito.commandCalls(AdminUpdateUserAttributesCommand).at(-1)!.args[0].input).toMatchObject({ Username: 'sub-existing' });

      // Havuzda olmayan kullanicinin oturumu yoktur: hata yutulur.
      await expect(dir.signOut!('old-sub')).resolves.toBeUndefined();
    } finally {
      cognito.restore();
    }
  });

  it('rastgele kalici sifre havuz politikasini karsilar ve tekrar etmez', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const p = randomPermanentPassword();
      expect(p).toHaveLength(32);
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/[A-Z]/);
      expect(p).toMatch(/\d/);
      seen.add(p);
    }
    expect(seen.size).toBe(50);
  });
});

// ---------------------------------------------------------------------------
// Hesap cozumleme
// ---------------------------------------------------------------------------

describe('Adim 5b: hesap cozumleme (e-posta / telefon)', () => {
  const base = { fullName: 'Ayşe Yılmaz', sendInvitation: true, apartmentId: APT, actorId: 'mgr-1' };

  it('numara baskasina aitse e-posta icin hesap acilmadan 409', async () => {
    const directory = fakeDirectory();
    const phones = createMemoryPhoneIdentityStore();
    await phones.claim('+905321112233', 'baska', 'seed');
    await expect(resolveAccount({ directory, phones }, { ...base, email: 'yeni@site.com', phone: '+905321112233', phoneLogin: true })).rejects.toBeInstanceOf(PhoneInUseError);
    expect(directory.created).toEqual([]);
  });

  it('e-postayla bulunan kisinin farkli giris numarasi varsa phone_mismatch (sessizce degismez)', async () => {
    const directory = fakeDirectory({ 'ayse@site.com': 'u-ayse' });
    directory.cognitoPhones.set('u-ayse', '+905330000000');
    const phones = createMemoryPhoneIdentityStore();
    await expect(resolveAccount({ directory, phones }, { ...base, email: 'ayse@site.com', phone: '+905321112233', phoneLogin: false })).rejects.toMatchObject({
      code: 'phone_mismatch',
      httpStatus: 409,
    });
    expect(await phones.get('+905321112233')).toBeUndefined();
  });

  it('var olan kisiye numara eklenir: PHONE# + Cognito; Cognito hatasinda PHONE# geri alinir', async () => {
    const directory = fakeDirectory({ 'ayse@site.com': 'u-ayse' });
    const phones = createMemoryPhoneIdentityStore();
    directory.failSetPhone = true;
    await expect(resolveAccount({ directory, phones }, { ...base, email: 'ayse@site.com', phone: '+905321112233', phoneLogin: false })).rejects.toThrow('cognito down');
    expect(await phones.get('+905321112233')).toBeUndefined();
    directory.failSetPhone = false;
    const r = await resolveAccount({ directory, phones }, { ...base, email: 'ayse@site.com', phone: '+905321112233', phoneLogin: false });
    expect(r).toMatchObject({ userId: 'u-ayse', created: false, invitation: 'existing_user' });
    expect(directory.cognitoPhones.get('u-ayse')).toBe('+905321112233');
    expect((await phones.get('+905321112233'))?.userId).toBe('u-ayse');
  });
});

// ---------------------------------------------------------------------------
// Sakin daveti
// ---------------------------------------------------------------------------

describe('Adim 5b: POST /api/residents/invite (telefon)', () => {
  it('yalnizca telefonla davet: e-postasiz hesap, mesaj yok, PHONE# yazilir, kisi kaydinda telefon', async () => {
    const t = residentsWorld();
    const res = await t.call('POST', '/invite', { unitId: 'u1', phone: '0532 111 22 33', fullName: 'Ayşe Yılmaz', relation: 'tenant' });
    expect(res.status).toBe(201);
    expect(res.body.invitation).toBe('phone');
    expect(res.body.person).toMatchObject({ fullName: 'Ayşe Yılmaz', phone: '+905321112233' });
    expect(res.body.person).not.toHaveProperty('email');
    expect(t.directory.created).toEqual([{ phone: '+905321112233', passwordless: true }]);
    const owner = await t.phones.get('+905321112233');
    expect(owner?.userId).toBe(res.body.person.userId);
    expect(t.phones.audits[0]).toMatchObject({ action: 'phone_identity.claim', apartmentId: APT, details: { phone: '+90 5** *** 22 33', newAccount: true } });
  });

  it('e-posta veya telefon zorunlu; gecersiz telefon 400', async () => {
    const t = residentsWorld();
    const none = await t.call('POST', '/invite', { unitId: 'u1', fullName: 'Ayşe Yılmaz', relation: 'tenant' });
    expect(none).toMatchObject({ status: 400, body: { field: 'phone' } });
    const bad = await t.call('POST', '/invite', { unitId: 'u1', phone: '0212 123 45 67', fullName: 'Ayşe Yılmaz', relation: 'tenant' });
    expect(bad).toMatchObject({ status: 400, body: { field: 'phone' } });
    expect(t.directory.created).toEqual([]);
  });

  it('e-posta + telefon: sitede telefonla giris aciksa e-posta gitmez; kapaliysa e-posta daveti', async () => {
    const on = residentsWorld({ phoneLogin: true });
    const a = await on.call('POST', '/invite', { unitId: 'u1', email: 'ayse@site.com', phone: '05321112233', fullName: 'Ayşe Yılmaz', relation: 'tenant' });
    expect(a.body.invitation).toBe('phone');
    expect(on.directory.created[0]).toEqual({ email: 'ayse@site.com', phone: '+905321112233', passwordless: true, sendInvitation: true });

    const off = residentsWorld({ phoneLogin: false });
    const b = await off.call('POST', '/invite', { unitId: 'u1', email: 'ayse@site.com', phone: '05321112233', fullName: 'Ayşe Yılmaz', relation: 'tenant' });
    expect(b.body.invitation).toBe('sent');
    expect(off.directory.created[0]).toEqual({ email: 'ayse@site.com', phone: '+905321112233', passwordless: false, sendInvitation: true });
  });

  it('ayni kisi baska daireye ayni numarayla: cakisma degil; baska kisinin numarasi 409 phone_in_use', async () => {
    const t = residentsWorld();
    const first = await t.call('POST', '/invite', { unitId: 'u1', phone: '0532 111 22 33', fullName: 'Ayşe Yılmaz', relation: 'tenant' });
    const second = await t.call('POST', '/invite', { unitId: 'u2', phone: '+90 532 111 22 33', fullName: 'Ayşe Yılmaz', relation: 'owner' });
    expect(second.status).toBe(201);
    expect(second.body).toMatchObject({ invitation: 'existing_user', person: { userId: first.body.person.userId } });
    const clash = await t.call('POST', '/invite', { unitId: 'u3', email: 'baska@site.com', phone: '0532 111 22 33', fullName: 'Mehmet Kaya', relation: 'owner' });
    expect(clash).toMatchObject({ status: 409, body: { error: 'phone_in_use' } });
    expect(t.directory.created).toHaveLength(1);
  });

  it('denetci kisilerin telefonunu maskeli gorur', async () => {
    const t = residentsWorld();
    await t.call('POST', '/invite', { unitId: 'u1', phone: '0532 111 22 33', fullName: 'Ayşe Yılmaz', relation: 'tenant' });
    // `GET /api/residents` -> { items: PersonView[] }
    const list = await t.call('GET', '', undefined, 'observer');
    expect(list.status).toBe(200);
    expect(list.body.items[0].phone).toBe('+90 5** *** 22 33');
    const mgr = await t.call('GET', '');
    expect(mgr.body.items[0].phone).toBe('+905321112233');
  });
});

// ---------------------------------------------------------------------------
// Yonetici numara duzeltmesi
// ---------------------------------------------------------------------------

describe('Adim 5b: PATCH /api/residents/:userId/phone', () => {
  async function withResident() {
    const t = residentsWorld();
    const res = await t.call('POST', '/invite', { unitId: 'u1', phone: '0532 111 22 33', fullName: 'Ayşe Yılmaz', relation: 'tenant' });
    return { ...t, userId: res.body.person.userId as string };
  }

  it('gerekceyle duzeltir: PHONE# tasinir (denetim ayni islemde), Cognito guncellenir, oturumlar dusurulur', async () => {
    const t = await withResident();
    const res = await t.call('PATCH', `/${t.userId}/phone`, { phone: '0533 999 88 77', reason: 'Sakin numarasını değiştirdi' });
    expect(res.status).toBe(200);
    expect(res.body.person.phone).toBe('+905339998877');
    expect(await t.phones.get('+905321112233')).toBeUndefined();
    expect((await t.phones.get('+905339998877'))?.userId).toBe(t.userId);
    expect(t.directory.cognitoPhones.get(t.userId)).toBe('+905339998877');
    expect(t.directory.signOuts).toEqual([t.userId]);
    expect(t.phones.audits.at(-1)).toMatchObject({
      action: 'person.phone_change',
      apartmentId: APT,
      actorId: 'mgr-1',
      reason: 'Sakin numarasını değiştirdi',
      target: { type: 'user', id: t.userId },
      details: { from: '+90 5** *** 22 33', to: '+90 5** *** 88 77', by: 'manager' },
    });
  });

  it('gerekce zorunlu; numara baskasina aitse 409; denetci / sakin yapamaz', async () => {
    const t = await withResident();
    expect((await t.call('PATCH', `/${t.userId}/phone`, { phone: '0533 999 88 77' })).status).toBe(400);
    expect((await t.call('PATCH', `/${t.userId}/phone`, { phone: '0533 999 88 77', reason: 'kısa' })).status).toBe(400);
    await t.phones.claim('+905339998877', 'baska', 'seed');
    expect(await t.call('PATCH', `/${t.userId}/phone`, { phone: '0533 999 88 77', reason: 'Numara değişti' })).toMatchObject({ status: 409, body: { error: 'phone_in_use' } });
    expect((await t.call('PATCH', `/${t.userId}/phone`, { phone: '0533 111 11 11', reason: 'Numara değişti' }, 'observer')).status).toBe(403);
    expect((await t.call('PATCH', `/${t.userId}/phone`, { phone: '0533 111 11 11', reason: 'Numara değişti' }, 'resident')).status).toBe(403);
  });

  it('tenant izolasyonu: baska sitenin yoneticisi bu kisinin numarasini degistiremez (404)', async () => {
    const t = await withResident();
    const res = await t.call('PATCH', `/${t.userId}/phone`, { phone: '0533 999 88 77', reason: 'Başka siteden deneme' }, 'apartment_manager', OTHER_APT);
    expect(res.status).toBe(404);
    expect((await t.phones.get('+905321112233'))?.userId).toBe(t.userId);
    expect(t.directory.cognitoPhones.get(t.userId)).toBe('+905321112233');
  });

  it('eski havuzdan kalan kisi (Cognito\'da yok): yeni havuzda olusturulur; PHONE#, uyelik ve kisi kaydi yeni sub\'a tasinir', async () => {
    const userNotFound = () => new UserNotFoundException({ message: 'User does not exist.', $metadata: {} });
    const cognito = mockClient(CognitoIdentityProviderClient);
    cognito.on(AdminGetUserCommand).rejects(userNotFound());
    cognito.on(AdminUpdateUserAttributesCommand).rejects(userNotFound());
    cognito.on(AdminCreateUserCommand).resolves({ User: { Attributes: [{ Name: 'sub', Value: 'sub-new' }] } });
    cognito.on(AdminSetUserPasswordCommand).resolves({});
    cognito.on(AdminUserGlobalSignOutCommand).resolves({});
    try {
      const directory = createCognitoDirectory('pool', new CognitoIdentityProviderClient({}), () => 'uuid-new');
      const t = residentsWorld({ directory });
      // Eski havuzdan kalan kayitlar: kisi, aktif uyelik ve PHONE# eski sub'a bagli.
      t.people.set(`${APT}|legacy-sub`, person(APT, 'legacy-sub', { email: 'ayse@site.com', phone: '+905321112233' }));
      t.memberships.set(`${APT}|legacy-sub|u1`, {
        ...membershipKeys.membership(APT, 'legacy-sub', 'u1'),
        entityType: 'UNIT_MEMBERSHIP',
        userId: 'legacy-sub',
        apartmentId: APT,
        unitId: 'u1',
        relation: 'tenant',
        residesInUnit: true,
        status: 'active',
        startDate: '2026-01-01',
        ...stamp,
      });
      await t.phones.claim('+905321112233', 'legacy-sub', 'seed');

      const res = await t.call('PATCH', '/legacy-sub/phone', { phone: '0533 999 88 77', reason: 'Yeni havuza geçiş, numara teyit edildi' });
      expect(res.status).toBe(200);
      expect(res.body.person).toMatchObject({ userId: 'sub-new', phone: '+905339998877', email: 'ayse@site.com', fullName: 'Ayşe Yılmaz' });

      // Cognito: yeni havuzda e-posta + dogrulanmis telefonla, mesaj gondermeden, kalici sifreyle.
      const create = cognito.commandCalls(AdminCreateUserCommand)[0]!.args[0].input;
      expect(create).toMatchObject({ UserPoolId: 'pool', Username: 'uuid-new', MessageAction: 'SUPPRESS' });
      expect(create.UserAttributes).toEqual(
        expect.arrayContaining([
          { Name: 'email', Value: 'ayse@site.com' },
          { Name: 'phone_number', Value: '+905339998877' },
          { Name: 'phone_number_verified', Value: 'true' },
        ]),
      );
      expect(cognito.commandCalls(AdminSetUserPasswordCommand)[0]!.args[0].input).toMatchObject({ Username: 'uuid-new', Permanent: true });
      expect(cognito.commandCalls(AdminUserGlobalSignOutCommand).map((c) => c.args[0].input.Username)).toEqual(['sub-new']);

      // PHONE#: eski numara ve eski kimlik birakildi, yeni numara yeni sub'da; denetim yeni kimlik icin.
      expect(await t.phones.get('+905321112233')).toBeUndefined();
      expect((await t.phones.get('+905339998877'))?.userId).toBe('sub-new');
      expect(t.phones.audits.at(-1)).toMatchObject({
        action: 'person.phone_change',
        apartmentId: APT,
        reason: 'Yeni havuza geçiş, numara teyit edildi',
        target: { type: 'user', id: 'sub-new' },
        details: { to: '+90 5** *** 88 77', by: 'manager', migratedFrom: 'legacy-sub' },
      });

      // Uyelik: eski iptal (silme yok), yeni sub ayni alanlarla aktif.
      expect(t.memberships.get(`${APT}|legacy-sub|u1`)).toMatchObject({ status: 'inactive' });
      expect(t.memberships.get(`${APT}|sub-new|u1`)).toMatchObject({ status: 'active', relation: 'tenant', residesInUnit: true, startDate: '2026-01-01' });

      // Kisi: eski kaydin telefonu temizlendi, yeni kayit e-posta + telefonla.
      expect(t.people.get(`${APT}|legacy-sub`)?.phone).toBeUndefined();
      expect(t.people.get(`${APT}|sub-new`)).toMatchObject({ email: 'ayse@site.com', phone: '+905339998877' });
    } finally {
      cognito.restore();
    }
  });

  it('Cognito yazilamazsa PHONE# eski haline doner', async () => {
    const t = await withResident();
    t.directory.failSetPhone = true;
    const res = await t.call('PATCH', `/${t.userId}/phone`, { phone: '0533 999 88 77', reason: 'Numara değişti' });
    expect(res.status).toBe(500);
    expect(await t.phones.get('+905339998877')).toBeUndefined();
    expect((await t.phones.get('+905321112233'))?.userId).toBe(t.userId);
  });
});

// ---------------------------------------------------------------------------
// Ekip daveti
// ---------------------------------------------------------------------------

describe('Adim 5b: ekip daveti (telefon)', () => {
  const site = { PK: `APT#${APT}`, SK: 'SITE', entityType: 'SITE', siteId: APT, tenantId: 'org-1', name: APT } as unknown as Site;
  const mgr: ApartmentRole = {
    PK: `APT#${APT}`,
    SK: 'ROLE#mgr-1#apartment_manager',
    entityType: 'APARTMENT_ROLE',
    userId: 'mgr-1',
    apartmentId: APT,
    role: 'apartment_manager',
    status: 'active',
    startDate: '2026-01-01',
    ...stamp,
  };

  function teamWorld() {
    const items = new Map<string, ApartmentRole>([['mgr-1|apartment_manager', mgr]]);
    const repo: ApartmentRoleRepository = {
      get: async (_a, u, r) => items.get(`${u}|${r}`),
      list: async () => [...items.values()],
      create: async (r) => {
        if (items.has(`${r.userId}|${r.role}`)) throw new DataAccessError('conflict', 'var');
        items.set(`${r.userId}|${r.role}`, r);
      },
      update: async (r) => void items.set(`${r.userId}|${r.role}`, r),
    };
    const directory = fakeDirectory();
    const phones = createMemoryPhoneIdentityStore();
    const service = createApartmentRoleService({ repository: repo, core: { getSite: async () => site }, directory, phones, now: () => NOW });
    const app = createApp({ version: 'test', authenticate: createMockAuthenticator(), apartmentRoleService: service });
    const call = async (body: unknown, role = 'apartment_manager') => {
      const res = await app.request('/api/apartment-roles/invite', {
        method: 'POST',
        headers: { authorization: `Bearer ${encodeMockToken({ sub: 'mgr-1', role, apartmentId: APT })}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: (await res.json()) as Record<string, any> };
    };
    return { call, items, directory, phones, app };
  }

  it.each(['building_staff', 'security_guard'])('%s yalnizca telefonla davet edilebilir (mesaj yok)', async (role) => {
    const t = teamWorld();
    const res = await t.call({ phone: '0532 444 55 66', fullName: 'Ali Kapıcı', role });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ invitation: 'phone', role: { role, phone: '+905324445566', fullName: 'Ali Kapıcı' } });
    expect(res.body.role).not.toHaveProperty('email');
    expect(t.directory.created).toEqual([{ phone: '+905324445566', passwordless: true }]);
  });

  it.each(['apartment_manager', 'observer'])('%s icin e-posta zorunlu; telefon kabul edilmez', async (role) => {
    const t = teamWorld();
    expect(await t.call({ phone: '0532 444 55 66', fullName: 'Veli Yönetici', role })).toMatchObject({ status: 400, body: { field: 'phone' } });
    expect(await t.call({ fullName: 'Veli Yönetici', role })).toMatchObject({ status: 400, body: { field: 'email' } });
    expect(await t.call({ email: 'veli@x.com', phone: '0532 444 55 66', fullName: 'Veli Yönetici', role })).toMatchObject({ status: 400, body: { field: 'phone' } });
    expect(t.directory.created).toEqual([]);
  });

  it('kayitli numarayla telefonla davet o kisiyi baglar; e-postasi farkli kisiyse 409 phone_in_use; denetci telefonu maskeli gorur', async () => {
    const t = teamWorld();
    await t.phones.claim('+905324445566', 'mevcut-kisi', 'seed');
    // Numaranin sahibi zaten platformda: ayni kisi bu siteye gorevli olarak eklenir (yeni hesap yok).
    expect(await t.call({ phone: '0532 444 55 66', fullName: 'Ali Kapıcı', role: 'building_staff' })).toMatchObject({
      status: 201,
      body: { invitation: 'existing_user', role: { userId: 'mevcut-kisi' } },
    });
    expect(await t.call({ email: 'baska@x.com', phone: '0532 444 55 66', fullName: 'Başka Biri', role: 'security_guard' })).toMatchObject({
      status: 409,
      body: { error: 'phone_in_use' },
    });
    expect(t.directory.created).toEqual([]);
    await t.call({ phone: '0532 777 88 99', fullName: 'Can Güvenlik', role: 'security_guard' });
    const res = await t.app.request('/api/apartment-roles', { headers: { authorization: `Bearer ${encodeMockToken({ sub: 'o-1', role: 'observer', apartmentId: APT })}` } });
    const items = ((await res.json()) as { items: { role: string; phone?: string }[] }).items;
    expect(items.find((i) => i.role === 'security_guard')?.phone).toBe('+90 5** *** 88 99');
  });
});

// ---------------------------------------------------------------------------
// Kullanicinin kendi numara degisikligi
// ---------------------------------------------------------------------------

describe('Adim 5b: /api/me/phone (WhatsApp koduyla numara degisikligi)', () => {
  const USER = 'u-ayse';
  /** `null`: aktif apartman baglami olmayan oturum (secim yapilmamis). */
  const identity = (apartmentId: string | null = APT, userId = USER): AuthIdentity => ({
    userId,
    groups: [],
    claims: apartmentId ? { userId, role: 'resident', apartmentId } : null,
  });

  function phoneWorld(opts: { phoneOtp?: boolean; sendResult?: 'sent' | 'error'; config?: Partial<OtpConfig> } = {}) {
    const clock = { now: NOW };
    const directory = fakeDirectory();
    directory.cognitoPhones.set(USER, '+905321112233');
    const phones = createMemoryPhoneIdentityStore(() => clock.now);
    const { people, repo } = memoryPeople();
    people.set(`${APT}|${USER}`, person(APT, USER, { phone: '+905321112233' }));
    people.set(`${OTHER_APT}|${USER}`, person(OTHER_APT, USER, { phone: '+905321112233' }));
    const sent: { to: string; code: string }[] = [];
    const audits: { action: string; details?: Record<string, unknown> }[] = [];
    const metrics = { emit: vi.fn() };
    const pending = createMemoryPendingPhoneStore();
    const service = createPhoneChangeService({
      config: { ...OTP_DEFAULTS, ...opts.config },
      macer: createLocalOtpMacer('test-key'),
      counters: createMemoryOtpStore(),
      pending,
      sender: {
        enabled: true,
        async send(to, code) {
          if (opts.sendResult === 'error') return 'error';
          sent.push({ to, code });
          return 'sent';
        },
      },
      quota: createMemoryWhatsAppQuota({ dailyLimit: 250, otpReserve: 50 }),
      directory,
      phones,
      people: repo,
      apartmentsOf: async () => [APT, OTHER_APT],
      audit: async (d) => void audits.push(d as { action: string; details?: Record<string, unknown> }),
      metrics,
      now: () => clock.now,
      log: quiet,
      generateCode: () => '482913',
    });
    let current = identity();
    const app = meRoutes({
      identify: () => current,
      service: { contexts: async () => ({}) } as never,
      features: staticSiteFeatureReader({ 'auth.phoneOtp': opts.phoneOtp ?? true }),
      phone: service,
    });
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await app.request(path, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: res.status, body: (await res.json()) as Record<string, any>, headers: res.headers };
    };
    return { call, service, directory, phones, people, sent, audits, metrics, pending, clock, setIdentity: (i: AuthIdentity) => void (current = i) };
  }

  it('OTP_MODE=test: baslatma yaniti debugOtp icerir; production yanitinda yoktur', async () => {
    const prod = phoneWorld();
    await prod.phones.claim('+905321112233', USER, 'seed');
    expect((await prod.call('POST', '/phone/start', { phone: '0533 999 88 77' })).body).not.toHaveProperty('debugOtp');
    const dev = phoneWorld({ config: { mode: 'test' } });
    await dev.phones.claim('+905321112233', USER, 'seed');
    const start = await dev.call('POST', '/phone/start', { phone: '0533 999 88 77' });
    expect(start).toMatchObject({ status: 200, body: { debugOtp: '482913' } });
    expect((await dev.call('POST', '/phone/verify', { code: start.body.debugOtp })).status).toBe(200);
  });

  it('baslat -> yeni numaraya kod -> dogrula: PHONE# tasinir, Cognito ve kisi kayitlari guncellenir', async () => {
    const w = phoneWorld();
    await w.phones.claim('+905321112233', USER, 'seed');
    const start = await w.call('POST', '/phone/start', { phone: '0533 999 88 77' });
    expect(start).toMatchObject({ status: 200, body: { phone: '+90 5** *** 88 77', codeLength: 6, expiresInSeconds: 300, attemptsLeft: 3 } });
    expect(start.headers.get('cache-control')).toBe('no-store');
    expect(w.sent).toEqual([{ to: '+905339998877', code: '482913' }]);
    // Kod duz metin saklanmaz.
    expect(JSON.stringify([...w.pending.items.values()])).not.toContain('482913');

    const status = await w.call('GET', '/phone');
    expect(status.body).toMatchObject({ phone: '+90 5** *** 22 33', pending: { phone: '+90 5** *** 88 77', attemptsLeft: 3 } });

    const verify = await w.call('POST', '/phone/verify', { code: '482913' });
    expect(verify).toMatchObject({ status: 200, body: { phone: '+90 5** *** 88 77' } });
    expect(await w.phones.get('+905321112233')).toBeUndefined();
    expect((await w.phones.get('+905339998877'))?.userId).toBe(USER);
    expect(w.directory.cognitoPhones.get(USER)).toBe('+905339998877');
    expect(w.people.get(`${APT}|${USER}`)?.phone).toBe('+905339998877');
    expect(w.people.get(`${OTHER_APT}|${USER}`)?.phone).toBe('+905339998877');
    expect(w.phones.audits.at(-1)).toMatchObject({ action: 'auth.phone_changed', actorId: USER, details: { from: '+90 5** *** 22 33', to: '+90 5** *** 88 77', by: 'self' } });
    expect(w.phones.audits.at(-1)).not.toHaveProperty('apartmentId');
    expect(w.audits.map((a) => a.action)).toEqual(['auth.otp_sent']);
    // Kod tek kullanimlik.
    expect((await w.call('POST', '/phone/verify', { code: '482913' })).body.error).toBe('otp_expired');
  });

  it('yanlis kod: kalan hak doner; 3. yanlista kilit ve yeni kod gerekir', async () => {
    const w = phoneWorld();
    await w.call('POST', '/phone/start', { phone: '0533 999 88 77' });
    expect(await w.call('POST', '/phone/verify', { code: '000000' })).toMatchObject({ status: 400, body: { error: 'otp_invalid', attemptsLeft: 2 } });
    expect(await w.call('POST', '/phone/verify', { code: '000001' })).toMatchObject({ status: 400, body: { error: 'otp_invalid', attemptsLeft: 1 } });
    expect(await w.call('POST', '/phone/verify', { code: '000002' })).toMatchObject({ status: 429, body: { error: 'otp_locked', attemptsLeft: 0 } });
    // Dogru kod artik gecmez.
    expect((await w.call('POST', '/phone/verify', { code: '482913' })).body.error).toBe('otp_expired');
    expect(w.directory.cognitoPhones.get(USER)).toBe('+905321112233');
    expect(w.audits.map((a) => a.action)).toEqual(['auth.otp_sent', 'auth.otp_failed', 'auth.otp_failed', 'auth.otp_locked']);
    expect(JSON.stringify(w.audits)).not.toContain('9998877');
  });

  it('suresi dolan kod kabul edilmez; bicim disi kod 400', async () => {
    const w = phoneWorld();
    await w.call('POST', '/phone/start', { phone: '0533 999 88 77' });
    expect((await w.call('POST', '/phone/verify', { code: '12ab56' })).status).toBe(400);
    w.clock.now = new Date(NOW.getTime() + 301_000);
    expect(await w.call('POST', '/phone/verify', { code: '482913' })).toMatchObject({ status: 400, body: { error: 'otp_expired' } });
  });

  it('numara baskasina kayitliysa kod gonderilmez (409); ayni numara 409 phone_unchanged', async () => {
    const w = phoneWorld();
    await w.phones.claim('+905339998877', 'baska', 'seed');
    expect(await w.call('POST', '/phone/start', { phone: '0533 999 88 77' })).toMatchObject({ status: 409, body: { error: 'phone_in_use' } });
    expect(await w.call('POST', '/phone/start', { phone: '0532 111 22 33' })).toMatchObject({ status: 409, body: { error: 'phone_unchanged' } });
    expect((await w.call('POST', '/phone/start', { phone: '0212 111 22 33' })).status).toBe(400);
    expect(w.sent).toEqual([]);
  });

  it('numara basina sinir: 15 dk icinde 4. kod istemi 429 (giris kodlariyla ortak sayac)', async () => {
    const w = phoneWorld();
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await w.call('POST', '/phone/start', { phone: '0533 999 88 77' })).status);
    expect(statuses).toEqual([200, 200, 200, 429]);
    expect(w.sent).toHaveLength(3);
    expect(w.metrics.emit).toHaveBeenCalledWith({ OtpRateLimited: 1 }, expect.objectContaining({ scope: 'phone_window', purpose: 'phone_change' }));
  });

  it('gonderim hatasi 503 ve auth.otp_failed denetimi', async () => {
    const w = phoneWorld({ sendResult: 'error' });
    expect(await w.call('POST', '/phone/start', { phone: '0533 999 88 77' })).toMatchObject({ status: 503, body: { error: 'otp_send_failed' } });
    expect(w.audits).toMatchObject([{ action: 'auth.otp_failed', details: { reason: 'send_failed', purpose: 'phone_change' } }]);
  });

  it('auth.phoneOtp kapali sitede ve baglamsiz oturumda 403 feature_disabled', async () => {
    const off = phoneWorld({ phoneOtp: false });
    expect(await off.call('POST', '/phone/start', { phone: '0533 999 88 77' })).toMatchObject({ status: 403, body: { error: 'feature_disabled', feature: 'auth.phoneOtp' } });
    expect((await off.call('GET', '/phone')).status).toBe(403);
    const w = phoneWorld();
    w.setIdentity(identity(null));
    expect(await w.call('POST', '/phone/start', { phone: '0533 999 88 77' })).toMatchObject({ status: 403, body: { error: 'feature_disabled', feature: 'auth.phoneOtp' } });
    expect(await w.call('POST', '/phone/verify', { code: '482913' })).toMatchObject({ status: 403, body: { error: 'feature_disabled' } });
    expect((await w.call('GET', '/phone')).status).toBe(403);
    expect(w.sent).toEqual([]);
  });

  it('tembel kurulum: yapilandirma eksikse (OTP_MAC_KEY_ID yok) acilis bozulmaz, uclar 503', async () => {
    let calls = 0;
    const lazy = createLazyPhoneChangeService(
      {},
      () => {
        calls++;
        throw new Error('OTP_MAC_KEY_ID gerekli');
      },
      quiet,
    );
    expect(calls).toBe(0);
    await expect(lazy.status(identity())).rejects.toMatchObject({ code: 'phone_change_unavailable', httpStatus: 503 });
    await expect(lazy.start(identity(), { phone: '0533 999 88 77' })).rejects.toBeInstanceOf(PhoneChangeError);
    expect(calls).toBe(2);
    const app = meRoutes({ identify: () => identity(), service: { contexts: async () => ({}) } as never, features: staticSiteFeatureReader({ 'auth.phoneOtp': true }), phone: lazy });
    const res = await app.request('/phone/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: '0533 999 88 77' }) });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: 'phone_change_unavailable' });
  });

  it('kullanilan / kilitlenen kod silinmez, consumed olarak kalir (silme yazimi yok)', async () => {
    const w = phoneWorld();
    await w.call('POST', '/phone/start', { phone: '0533 999 88 77' });
    await w.call('POST', '/phone/verify', { code: '482913' });
    expect(w.pending.items.get(USER)).toMatchObject({ status: 'consumed' });
    expect(await w.pending.get(USER)).toBeUndefined();
  });

  it('bekleyen kod kullaniciya baglidir: baska kullanici ayni kodla dogrulayamaz', async () => {
    const w = phoneWorld();
    await w.call('POST', '/phone/start', { phone: '0533 999 88 77' });
    w.setIdentity(identity(APT, 'u-mehmet'));
    expect(await w.call('POST', '/phone/verify', { code: '482913' })).toMatchObject({ status: 400, body: { error: 'otp_expired' } });
    expect(await w.phones.get('+905339998877')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Ozellik anahtari
// ---------------------------------------------------------------------------

describe('Adim 5b: auth.phoneOtp ozellik anahtari', () => {
  it('"Yakinda" isareti kalkti; Sade ve Tam modda varsayilan kapali', () => {
    const def = FEATURE_CATALOG['auth.phoneOtp'];
    expect(def.upcoming).toBeUndefined();
    expect(def.defaults).toEqual({ legacy: false, simple: false });
    expect(def.description).toMatch(/WhatsApp/);
  });
});

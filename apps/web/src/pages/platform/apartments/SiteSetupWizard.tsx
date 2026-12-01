import { TURKEY_PROVINCES, districtsOf, findDistrict, findProvince } from '@bm/shared/geo/turkey';
import { CheckCircle2, ChevronLeft, ChevronRight, ToggleRight, Wrench } from 'lucide-react';
import { useState } from 'react';
import { Alert, Button, Dialog, FormField, Input, Select, Textarea } from '@/components/ui';
import { useCreateSiteSetup } from '@/hooks/usePlatform';
import { useSwitchContext } from '@/hooks/useContexts';
import { errorMessage } from '@/lib/api/errors';
import { SITE_TYPE_LABELS, type SiteSetupResult } from '@/lib/api/platform';
import {
  SETUP_STEPS,
  SETUP_STEP_LABELS,
  type SetupDraft,
  type SetupErrors,
  type SetupStep,
  emptySetupDraft,
  letterBlocks,
  parseBlockNames,
  toSetupInput,
  validateStep,
} from './siteSetupModel';

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

const newRequestId = () => crypto.randomUUID();

/**
 * Adim 6-1: platform "Yeni site kur" sihirbazi. Site, bloklar ve istege bagli ilk yonetici daveti
 * tek istekte acilir; platform yoneticisi o sitede gecici kurulum yoneticisi olur. Ozellik anahtarlari
 * ve daire / kisi / bakiye / aidat kurulumu sonraki adimlardir ("Özellikleri ayarla", "Kuruluma geç").
 * Tekrar denemede ayni `requestId` gider: ag hatasinda ikinci site acilmaz.
 */
export function SiteSetupWizard({ open, onClose, onOpenFeatures }: { open: boolean; onClose: () => void; onOpenFeatures: (site: { siteId: string; name: string }) => void }) {
  const [step, setStep] = useState<SetupStep>('site');
  const [draft, setDraft] = useState<SetupDraft>(emptySetupDraft);
  const [errors, setErrors] = useState<SetupErrors>({});
  const [requestId, setRequestId] = useState(newRequestId);
  const [blockCount, setBlockCount] = useState('4');
  const create = useCreateSiteSetup();
  const switcher = useSwitchContext();
  const result: SiteSetupResult | undefined = create.data;

  const set = <K extends keyof SetupDraft>(key: K, value: SetupDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const districts = districtsOf(draft.city);
  const index = SETUP_STEPS.indexOf(step);

  const reset = () => {
    setStep('site');
    setDraft(emptySetupDraft());
    setErrors({});
    setRequestId(newRequestId());
    create.reset();
    switcher.reset();
  };
  const close = () => {
    if (create.isPending || switcher.isPending) return;
    reset();
    onClose();
  };

  const next = () => {
    const e = validateStep(step, draft);
    setErrors(e);
    if (Object.keys(e).length > 0) return;
    const following = SETUP_STEPS[index + 1];
    if (following) setStep(following);
  };
  const back = () => {
    const prev = SETUP_STEPS[index - 1];
    if (prev) setStep(prev);
  };
  const submit = () => {
    const e = validateStep('review', draft);
    setErrors(e);
    if (Object.keys(e).length > 0) return;
    create.mutate(toSetupInput(draft, requestId));
  };

  const blocks = parseBlockNames(draft.blocksText);

  if (result) {
    const site = { siteId: result.site.siteId, name: result.site.name };
    return (
      <Dialog open={open} onClose={close} title="Site oluşturuldu">
        <div className="flex flex-col gap-4">
          <Alert tone="success">
            <strong>{result.site.name}</strong> kurulum aşamasında açıldı ({result.blocks.length} blok). Platform yöneticisi olarak bu sitede geçici
            kurulum yöneticisisiniz; kurulum bitince bu yetki kapanır.
          </Alert>
          {result.manager.status === 'invited' && (
            <Alert tone="info">İlk yönetici davet edildi ({result.manager.invitation === 'existing_user' ? 'mevcut hesap, siteye eklendi' : 'geçici şifre e-postası gönderildi'}).</Alert>
          )}
          {result.manager.status === 'failed' && (
            <Alert tone="danger">Yönetici daveti gönderilemedi: {result.manager.message} Kurulum sırasında Ekip ekranından tekrar davet edebilirsiniz.</Alert>
          )}
          {switcher.isError && <Alert tone="danger">{errorMessage(switcher.error)}</Alert>}
          <p className="text-small text-muted">Sıradaki adımlar: özellik anahtarları, ardından kurulum modunda daireler, kişiler, açılış bakiyeleri, aidat planı ve banka hesabı.</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={close}>
              Kapat
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                close();
                onOpenFeatures(site);
              }}
            >
              <ToggleRight className="size-4" aria-hidden="true" />
              Özellikleri ayarla
            </Button>
            <Button loading={switcher.isPending} onClick={() => switcher.mutate({ apartmentId: site.siteId, role: 'apartment_manager' })}>
              <Wrench className="size-4" aria-hidden="true" />
              Kuruluma geç
            </Button>
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onClose={close} title="Yeni site kur">
      <div className="flex flex-col gap-4">
        <ol className="flex flex-wrap gap-2 text-small" aria-label="Adımlar">
          {SETUP_STEPS.map((s, i) => (
            <li key={s} aria-current={s === step ? 'step' : undefined} className={i === index ? 'font-semibold text-text' : 'text-muted'}>
              {i + 1}. {SETUP_STEP_LABELS[s]}
              {i < SETUP_STEPS.length - 1 && <span aria-hidden="true"> ›</span>}
            </li>
          ))}
        </ol>

        {step === 'site' && (
          <div className="flex flex-col gap-3">
            <FormField label="Site adı" error={errors.name}>
              <Input value={draft.name} onChange={(e) => set('name', e.target.value)} placeholder="Örn. Lale Sitesi" autoFocus />
            </FormField>
            <FormField label="Tür">
              <Select value={draft.type} onChange={(e) => set('type', e.target.value as SetupDraft['type'])}>
                {Object.entries(SITE_TYPE_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </FormField>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="İl" error={errors.city} hint="Listede harf yazarak arayabilirsiniz.">
                <Select
                  aria-label="İl"
                  value={findProvince(draft.city)?.name ?? ''}
                  invalid={Boolean(errors.city)}
                  // Il degisince onceki ilin ilcesi gecersiz kalir: sifirlanir.
                  onChange={(e) => setDraft((d) => ({ ...d, city: e.target.value, district: '' }))}
                >
                  <option value="">İl seçin</option>
                  {TURKEY_PROVINCES.map((p) => (
                    <option key={p.code} value={p.name}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="İlçe" error={errors.district}>
                <Select
                  aria-label="İlçe"
                  value={findDistrict(draft.city, draft.district) ?? ''}
                  invalid={Boolean(errors.district)}
                  disabled={districts.length === 0}
                  onChange={(e) => set('district', e.target.value)}
                >
                  <option value="">{districts.length === 0 ? 'Önce il seçin' : 'İlçe seçin'}</option>
                  {districts.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
            <FormField label="Adres" error={errors.line1}>
              <Input value={draft.line1} onChange={(e) => set('line1', e.target.value)} placeholder="Mahalle, cadde, no" />
            </FormField>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Posta kodu (isteğe bağlı)" error={errors.postalCode}>
                <Input inputMode="numeric" value={draft.postalCode} onChange={(e) => set('postalCode', e.target.value)} />
              </FormField>
              <FormField label="Mali yıl başlangıcı" hint="Bütçe ve dönem raporları bu aydan başlar.">
                <Select value={String(draft.fiscalYearStartMonth)} onChange={(e) => set('fiscalYearStartMonth', Number(e.target.value))}>
                  {MONTHS.map((m, i) => (
                    <option key={m} value={i + 1}>
                      {m}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
          </div>
        )}

        {step === 'blocks' && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end gap-2">
              <FormField label="Blok sayısı (A, B, C…)">
                <Input type="number" min={1} max={29} value={blockCount} onChange={(e) => setBlockCount(e.target.value)} className="w-28" />
              </FormField>
              <Button variant="secondary" onClick={() => set('blocksText', letterBlocks(Number(blockCount) || 1).join('\n'))}>
                Harfle oluştur
              </Button>
            </div>
            <FormField label="Blok adları (her satıra bir blok)" error={errors.blocks} hint="Daireler toplu aktarımda bu blok adlarıyla eşleşir.">
              <Textarea rows={8} value={draft.blocksText} onChange={(e) => set('blocksText', e.target.value)} />
            </FormField>
            <p className="text-small text-muted">{blocks.length} blok</p>
          </div>
        )}

        {step === 'manager' && (
          <div className="flex flex-col gap-3">
            <label className="flex items-center gap-2 text-small">
              <input type="checkbox" checked={draft.inviteManager} onChange={(e) => set('inviteManager', e.target.checked)} />
              İlk yöneticiyi şimdi davet et (e-posta ile geçici şifre; ilk girişte iki adımlı doğrulama kurulur)
            </label>
            {draft.inviteManager && (
              <>
                <FormField label="Adı soyadı" error={errors.managerName}>
                  <Input value={draft.managerName} onChange={(e) => set('managerName', e.target.value)} />
                </FormField>
                <FormField label="E-posta" error={errors.managerEmail}>
                  <Input type="email" value={draft.managerEmail} onChange={(e) => set('managerEmail', e.target.value)} />
                </FormField>
              </>
            )}
            {!draft.inviteManager && <p className="text-small text-muted">Yöneticiyi kurulum sırasında Ekip ekranından davet edebilirsiniz.</p>}
          </div>
        )}

        {step === 'review' && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-small">
            <dt className="text-muted">Site</dt>
            <dd>
              {draft.name} · {SITE_TYPE_LABELS[draft.type]}
            </dd>
            <dt className="text-muted">Adres</dt>
            <dd>
              {draft.line1}, {draft.district} / {draft.city}
            </dd>
            <dt className="text-muted">Mali yıl</dt>
            <dd>{MONTHS[draft.fiscalYearStartMonth - 1]}</dd>
            <dt className="text-muted">Bloklar</dt>
            <dd>{blocks.join(', ')}</dd>
            <dt className="text-muted">İlk yönetici</dt>
            <dd>{draft.inviteManager ? `${draft.managerName} <${draft.managerEmail}>` : 'Şimdi davet edilmeyecek'}</dd>
            <dt className="text-muted">Mod</dt>
            <dd>Sade mod (özellikler sonra açılır)</dd>
          </dl>
        )}

        {create.isError && <Alert tone="danger">{errorMessage(create.error)}</Alert>}

        <div className="flex flex-wrap justify-between gap-2">
          <Button variant="ghost" onClick={index === 0 ? close : back} disabled={create.isPending}>
            {index === 0 ? (
              'Vazgeç'
            ) : (
              <>
                <ChevronLeft className="size-4" aria-hidden="true" />
                Geri
              </>
            )}
          </Button>
          {step === 'review' ? (
            <Button loading={create.isPending} onClick={submit}>
              <CheckCircle2 className="size-4" aria-hidden="true" />
              Siteyi oluştur
            </Button>
          ) : (
            <Button onClick={next}>
              İleri
              <ChevronRight className="size-4" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}

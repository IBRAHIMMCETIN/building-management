import { BellRing } from 'lucide-react';
import { useId } from 'react';
import { Alert, Card, CardTitle, Skeleton } from '@/components/ui';
import { useFeature, useSiteFeatures } from '@/context/SiteFeaturesContext';
import { useAuth } from '@/hooks/useAuth';
import { useSubscriptionStatus } from '@/hooks/useSubscriptions';
import { useMyDevices, useNotificationPreferences, useSaveNotificationPreferences } from '@/hooks/useTeam';
import { errorMessage } from '@/lib/api/errors';
import { BRAND_NAME } from '@/lib/brand';
import {
  type AnyNotificationCategory,
  type ChannelPreferencesInput,
  MANAGEMENT_NOTIFICATION_CATEGORIES,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CATEGORY_META,
  type NotificationPreferences,
  WHATSAPP_CATEGORIES,
  categoryEnabled,
  channelEnabled,
  visibleNotificationCategories,
} from '@/lib/api/notificationPreferences';
import type { Role } from '@/types/roles';

/** Abonelik / lisans bildirimleri (billing) yalnizca apartmani yoneten rollere gider. */
const MANAGING_ROLES: readonly Role[] = ['apartment_manager', 'management_company'];

/**
 * Hesabim - bildirim tercihleri (`/api/me/notification-preferences`): e-posta ana anahtari ve kategori
 * bazli e-posta (aidat / tahsilat, duyuru, ariza, ziyaretci / kurye, rezervasyon, anket, genel kurul). Tercih
 * kullanici genelidir (tum apartmanlar); her degisiklik YALNIZCA degisen alani gonderir, sunucu
 * digerlerine dokunmaz (iki cihaz / eski sekme birbirini ezmez). Yonetim paneli ve sakin portali ayni
 * karti kullanir. Erisilebilirlik: ad sarmalayan <label>'dan, aciklama `aria-describedby` ile.
 *
 * Mobil bildirim (push): kullanicinin en az bir aktif telefonu varsa (`GET /api/me/devices`) e-posta
 * bolumunun altinda ayni yapida ana anahtar + kategoriler (yalnizca `push` alani gider); yoksa mobil
 * uygulamanin actigini soyleyen kisa not. Mobil uygulamanin Hesabım > Mobil bildirim karti ile ayni metinler.
 *
 * Abonelik: yonetici ve yonetim firmasina, abonelik sistemi platformda aciksa her iki bolumde de
 * "Abonelik ve faturalar" konusu (ayni satir bicimi, en sonda).
 *
 * WhatsApp (Adim 4): site `channels.whatsapp` acik ve kullanici acik riza vermisse en altta yalnizca
 * WhatsApp sablonu olan konular (`WHATSAPP_CATEGORIES`: aidat, duyuru); abonelik konusu WhatsApp'ta yoktur.
 */
export function NotificationPreferencesCard() {
  const prefs = useNotificationPreferences();
  const save = useSaveNotificationPreferences();
  // Mobil bildirim bolumu yalnizca kayitli (aktif) bir telefon varsa; yukleniyor / hata: bolum yok, e-posta etkilenmez.
  const devices = useMyDevices();
  const id = useId();
  const { user } = useAuth();
  const managing = !!user?.role && MANAGING_ROLES.includes(user.role);
  const billing = useSubscriptionStatus();
  // Adim 4b: kapali opsiyonel modullerin konulari (rezervasyon, anket, genel kurul, ihale, ziyaretci) gizli.
  const { isEnabled } = useSiteFeatures();
  const categories: readonly AnyNotificationCategory[] = visibleNotificationCategories(
    managing && billing.data?.enabled === true ? [...NOTIFICATION_CATEGORIES, ...MANAGEMENT_NOTIFICATION_CATEGORIES] : NOTIFICATION_CATEGORIES,
    isEnabled,
  );
  const emailEnabled = prefs.data?.email.enabled ?? true;
  // Adim 4: WhatsApp konulari yalnizca site ozelligi acik ve sakin izin vermisse.
  const whatsappOn = useFeature('channels.whatsapp');
  const whatsappEnabled = prefs.data?.whatsapp?.enabled === true;

  return (
    <Card className="flex flex-col gap-3">
      <CardTitle className="flex items-center gap-2">
        <BellRing className="size-5 text-muted" aria-hidden="true" />
        Bildirimler
      </CardTitle>
      {prefs.isPending && <Skeleton className="h-8" />}
      {prefs.isError && <Alert tone="danger">{errorMessage(prefs.error)}</Alert>}
      {prefs.data && (
        <>
          <label className="flex items-start gap-3 text-small">
            <input
              type="checkbox"
              className="mt-0.5"
              name="enabled"
              checked={emailEnabled}
              disabled={save.isPending}
              onChange={(e) => save.mutate({ email: { enabled: e.target.checked } })}
              aria-describedby={`${id}-email-desc`}
            />
            <span>
              <span className="font-medium">E-posta bildirimleri</span>
              <span id={`${id}-email-desc`} className="block text-muted">
                Aşağıdaki konulardaki e-postaların tümü. Güvenlik ve davet e-postaları her zaman gönderilir.
              </span>
            </span>
          </label>
          <div role="group" aria-label="E-posta konuları" className={`flex flex-col gap-3 pl-6 ${emailEnabled ? '' : 'opacity-60'}`}>
            {categories.map((category) => {
              const meta = NOTIFICATION_CATEGORY_META[category];
              const descId = `${id}-${category}-desc`;
              return (
                <label key={category} className="flex items-start gap-3 text-small">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    name={category}
                    checked={emailEnabled && categoryEnabled(prefs.data, category)}
                    disabled={save.isPending || !emailEnabled}
                    onChange={(e) => save.mutate({ email: { [category]: e.target.checked } })}
                    aria-describedby={descId}
                  />
                  <span>
                    <span className="font-medium">{meta.label}</span>
                    <span id={descId} className="block text-muted">
                      {meta.description}
                    </span>
                  </span>
                </label>
              );
            })}
            {!emailEnabled && <p className="text-small text-muted">E-posta bildirimleri kapalıyken bu konularda e-posta gönderilmez.</p>}
          </div>
          {devices.data &&
            (devices.data.devices.length > 0 ? (
              <PushSection id={id} prefs={prefs.data} categories={categories} saving={save.isPending} onChange={(push) => save.mutate({ push })} />
            ) : (
              <p className="text-small text-muted">
                Mobil bildirimler, {BRAND_NAME} mobil uygulamasında giriş yapıp bildirimlere izin verdiğinizde açılır; konularını sonra buradan da seçebilirsiniz.
              </p>
            ))}
          {/* Adim 4: izin verilmisse WhatsApp konulari (yalnizca sakin kategorileri; billing yok). Izin / numara "WhatsApp bildirimleri" kartindan. */}
          {whatsappOn && whatsappEnabled && (
            <div role="group" aria-label="WhatsApp konuları" className="flex flex-col gap-3 border-t border-border pt-3">
              <p className="text-small font-medium">WhatsApp bildirimleri</p>
              {WHATSAPP_CATEGORIES.map((category) => (
                <label key={category} className="flex items-start gap-3 pl-6 text-small">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    name={`whatsapp-${category}`}
                    checked={categoryEnabled(prefs.data, category, 'whatsapp')}
                    disabled={save.isPending}
                    onChange={(e) => save.mutate({ whatsapp: { [category]: e.target.checked } })}
                  />
                  <span className="font-medium">{NOTIFICATION_CATEGORY_META[category].label}</span>
                </label>
              ))}
            </div>
          )}
        </>
      )}
      {save.isError && <Alert tone="danger">{errorMessage(save.error)}</Alert>}
      {save.isSuccess && (
        <p role="status" className="text-small text-success">
          Tercihiniz kaydedildi.
        </p>
      )}
    </Card>
  );
}

/**
 * Mobil bildirim bolumu: e-posta bolumuyle ayni yapi (ana anahtar + aciklama, girintili konu grubu, kapaliyken
 * not). Konu kutularinin ekran okuyucu adi "<konu>, mobil bildirim": ayni konular e-posta bolumunde de var.
 */
function PushSection({
  id,
  prefs,
  categories,
  saving,
  onChange,
}: {
  id: string;
  prefs: NotificationPreferences;
  /** E-posta bolumuyle ayni konular (abonelik satiri dahil, ayni kuralla). */
  categories: readonly AnyNotificationCategory[];
  saving: boolean;
  onChange: (push: ChannelPreferencesInput) => void;
}) {
  const pushEnabled = channelEnabled(prefs, 'push');
  return (
    <>
      <label className="flex items-start gap-3 text-small">
        <input
          type="checkbox"
          className="mt-0.5"
          name="push.enabled"
          checked={pushEnabled}
          disabled={saving}
          onChange={(e) => onChange({ enabled: e.target.checked })}
          aria-describedby={`${id}-push-desc`}
        />
        <span>
          <span className="font-medium">Mobil bildirimler</span>
          <span id={`${id}-push-desc`} className="block text-muted">
            Mobil uygulamanın kayıtlı olduğu telefonlara giden bildirimlerin tümü. E-posta tercihinden bağımsızdır.
          </span>
        </span>
      </label>
      <div role="group" aria-label="Mobil bildirim konuları" className={`flex flex-col gap-3 pl-6 ${pushEnabled ? '' : 'opacity-60'}`}>
        {categories.map((category) => {
          const meta = NOTIFICATION_CATEGORY_META[category];
          const descId = `${id}-push-${category}-desc`;
          return (
            <label key={category} className="flex items-start gap-3 text-small">
              <input
                type="checkbox"
                className="mt-0.5"
                name={`push.${category}`}
                checked={pushEnabled && categoryEnabled(prefs, category, 'push')}
                disabled={saving || !pushEnabled}
                onChange={(e) => onChange({ [category]: e.target.checked })}
                aria-label={`${meta.label}, mobil bildirim`}
                aria-describedby={descId}
              />
              <span>
                <span className="font-medium">{meta.label}</span>
                <span id={descId} className="block text-muted">
                  {meta.description}
                </span>
              </span>
            </label>
          );
        })}
        {!pushEnabled && <p className="text-small text-muted">Mobil bildirimler kapalıyken bu konularda telefona bildirim gönderilmez.</p>}
      </div>
    </>
  );
}

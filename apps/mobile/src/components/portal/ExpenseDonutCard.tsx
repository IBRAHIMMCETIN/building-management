import { type ExpenseBreakdown, type ExpenseCategory, recentMonths } from '@bm/shared/api/portal';
import { formatTRY } from '@bm/shared/money';
import {
  EXPENSE_CATEGORY_ICON,
  EXPENSE_CATEGORY_SERIES,
  type ExpenseIconName,
  displayAmount,
  donutArcs,
  expenseChartSummary,
  formatPermille,
  lastCompletedIstanbulMonth,
  monthLabel,
  sharePermilles,
} from '@bm/shared/portal/expenseChart';
import { useMemo, useState } from 'react';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import {
  ChartPie,
  ChevronLeft,
  ChevronRight,
  Droplets,
  Ellipsis,
  Flame,
  type LucideIcon,
  Shield,
  Sparkles,
  Trees,
  Wrench,
  Zap,
} from '@/components/icons';
import { AppText, Button, Card, CardTitle, Skeleton } from '@/components/ui';
import { useFeature } from '@/context/SiteFeaturesProvider';
import { useExpenseBreakdown } from '@/hooks/usePortal';
import { MIN_TOUCH, radii, space } from '@/theme/tokens';
import { useTheme } from '@/theme/useTheme';
import { RefetchErrorBanner } from './RefetchErrorBanner';

/** Ikon adi ortak pakette (web ayni eslemeyi kullanir); burada mobil bileseni. */
const ICONS: Record<ExpenseIconName, LucideIcon> = {
  zap: Zap,
  droplets: Droplets,
  flame: Flame,
  sparkles: Sparkles,
  wrench: Wrench,
  shield: Shield,
  trees: Trees,
  ellipsis: Ellipsis,
};

const SIZE = 200;
const STROKE = 28;
const R = (SIZE - STROKE) / 2;
const C = 2 * Math.PI * R;
/** Ekranda cizilen halka (web size-48). */
const DRAWN = 192;
const MONTHS_BACK = 12;

function useCategoryColor() {
  const { colors } = useTheme();
  return (c: ExpenseCategory) => colors[EXPENSE_CATEGORY_SERIES[c]];
}

/**
 * Halka (react-native-svg, BarTrack gibi): renk kategoriye bagli, dilimler arasi 2 birim yuzey boslugu.
 * Ekran okuyucu tek oge olarak ozeti okur (ay, toplam, en buyuk kalem); her kalem ayrica listede.
 */
function Donut({ data }: { data: ExpenseBreakdown }) {
  const colorOf = useCategoryColor();
  const arcs = donutArcs(data.items, C);
  return (
    <View
      style={styles.donut}
      accessible
      accessibilityRole="image"
      accessibilityLabel={`${expenseChartSummary(data)} Her kalem aşağıdaki listede yazılı.`}
      testID="expense-donut"
    >
      {/* Ilk dilim saat 12'den baslar: cizim gorunumu -90 derece doner (SVG `rotation` / `origin` web'de
          gecersiz `transform-origin` ozniteligi uretir); ortadaki yazi donmez. */}
      <View style={styles.rotated}>
        <Svg width={DRAWN} height={DRAWN} viewBox={`0 0 ${SIZE} ${SIZE}`}>
          {arcs.map((a) => (
            <Circle
              key={a.category}
              testID={`donut-segment-${a.category}`}
              cx={SIZE / 2}
              cy={SIZE / 2}
              r={R}
              fill="none"
              stroke={colorOf(a.category)}
              strokeWidth={STROKE}
              strokeDasharray={[a.length, C - a.length]}
              strokeDashoffset={-a.offset}
            />
          ))}
        </Svg>
      </View>
      <View style={styles.center}>
        <AppText variant="small" tone="muted">
          {data.unit ? 'Payınız' : 'Toplam'}
        </AppText>
        <AppText weight="bold" tabular>
          {formatTRY(data.unit ? data.unit.total : data.total)}
        </AppText>
      </View>
    </View>
  );
}

/** Kalem listesi: renk kutusu + ikon + ad | tutar (kalin) ve yuzde. Renk tek basina anlam tasimaz. */
function ItemList({ data }: { data: ExpenseBreakdown }) {
  const { colors } = useTheme();
  const colorOf = useCategoryColor();
  // Adim 4b: yuzdeler Largest Remainder ile (web ile ayni); listenin toplami tam %100,0.
  const permilles = sharePermilles(data.items);
  const permilleTotal = permilles.reduce((a, b) => a + b, 0);
  const total = data.unit ? data.unit.total : data.total;
  const totalLabel = data.unit ? 'Payınıza düşen' : 'Toplam';
  return (
    <View>
      {data.items.map((i, idx) => {
        const amount = displayAmount(data, i);
        const share = formatPermille(permilles[idx] ?? 0, amount);
        const Icon = ICONS[EXPENSE_CATEGORY_ICON[i.category]];
        return (
          <View
            key={i.category}
            testID={`expense-row-${i.category}`}
            accessible
            accessibilityLabel={`${i.label}: ${formatTRY(amount)}, ${share}`}
            style={[styles.itemRow, idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth * 2, borderTopColor: colors.border }]}
          >
            <View style={[styles.swatch, { backgroundColor: colorOf(i.category) }]} />
            <Icon size={18} color={colors.muted} aria-hidden />
            <AppText weight="medium" style={styles.flex}>
              {i.label}
            </AppText>
            <View style={styles.amount}>
              <AppText weight="semibold" tabular>
                {formatTRY(amount)}
              </AppText>
              <AppText variant="small" tone="muted" tabular>
                {share}
              </AppText>
            </View>
          </View>
        );
      })}
      <View
        style={[styles.totalRow, { borderTopColor: colors.border }]}
        accessible
        accessibilityLabel={`${totalLabel}: ${formatTRY(total)}${permilleTotal > 0 ? `, ${formatPermille(permilleTotal, undefined, true)}` : ''}`}
      >
        <AppText tone="muted">{totalLabel}</AppText>
        <View style={styles.amount}>
          <AppText weight="semibold" tabular>
            {formatTRY(total)}
          </AppText>
          {permilleTotal > 0 && (
            <AppText variant="small" tone="muted" tabular testID="expense-total-share">
              {formatPermille(permilleTotal, undefined, true)}
            </AppText>
          )}
        </View>
      </View>
    </View>
  );
}

/**
 * Onceki / sonraki ay (DateField takvimindeki ay dugmeleriyle ayni: yuvarlak, 44 pt, sinirda soluk).
 * Ay adi degisince ekran okuyucuya okunur (Android canli bolge; iOS'ta VoiceOver duyurusu).
 */
function MonthStepper({ months, month, onChange }: { months: string[]; month: string; onChange: (m: string) => void }) {
  const { colors } = useTheme();
  const idx = months.indexOf(month);
  const older = months[idx + 1];
  const newer = idx > 0 ? months[idx - 1] : undefined;
  const go = (target: string) => {
    onChange(target);
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(monthLabel(target));
  };
  const arrow = (label: string, Icon: LucideIcon, target: string | undefined) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !target }}
      disabled={!target}
      onPress={() => target && go(target)}
      style={({ pressed }) => [styles.arrow, pressed && { backgroundColor: colors.surfaceMuted }, !target && styles.dim]}
    >
      <Icon size={20} color={colors.text} aria-hidden />
    </Pressable>
  );
  return (
    <View style={styles.stepper}>
      {arrow('Önceki ay', ChevronLeft, older)}
      <AppText weight="semibold" accessibilityLiveRegion="polite" style={styles.monthLabel}>
        {monthLabel(month)}
      </AppText>
      {arrow('Sonraki ay', ChevronRight, newer)}
    </View>
  );
}

/**
 * Adim 3 - "Aidatınız nereye gidiyor?" (web: components/portal/ExpenseDonutCard.tsx). `resident.expenseChart`
 * kapaliysa hic cizilmez ve istek atilmaz. Varsayilan son tamamlanan ay (acik ay yok); son 12 tamamlanmis
 * ay onceki / sonraki ay dugmeleriyle gezilir (web: ay secici). Halka ve liste dairenin payidir (her gider
 * yoneticinin sectigi anahtarla dairelere bolunur); ustte o ayin aidati, altta sitenin toplam gideri.
 * Eski API (daire payi yok) site toplamini gosterir. Sade kategoriler (kisi / firma adi yok).
 */
export function ExpenseDonutCard({ now }: { now?: Date }) {
  const on = useFeature('resident.expenseChart');
  const { colors } = useTheme();
  const latest = lastCompletedIstanbulMonth(now);
  const months = useMemo(() => recentMonths(latest, MONTHS_BACK), [latest]);
  const [month, setMonth] = useState(latest);
  const q = useExpenseBreakdown(month);

  if (!on) return null;
  const data = q.data;
  const switching = !!q.isPlaceholderData;
  // Cevrimdisi ay degisimi (istek bekliyor): onceki ayin grafigi yeni ayin adiyla soluk kalmasin; not yazar.
  const waitingOffline = q.fetchStatus === 'paused' && (switching || !data);

  return (
    <Card>
      <View style={styles.titleBlock}>
        <CardTitle icon={<ChartPie size={20} color={colors.accent} aria-hidden />}>Aidatınız nereye gidiyor?</CardTitle>
        <AppText variant="small" tone="muted">
          {data?.unit ? 'Aylık giderlerden dairenize düşen pay.' : 'Sitenin aylık giderleri.'}
        </AppText>
      </View>
      <MonthStepper months={months} month={month} onChange={setMonth} />
      {!!data?.unit && data.unit.dues > 0 && !switching && (
        <View
          style={[styles.duesRow, { backgroundColor: colors.surfaceMuted }]}
          accessible
          accessibilityLabel={`${monthLabel(data.month)} aidatınız: ${formatTRY(data.unit.dues)}`}
          testID="expense-unit-dues"
        >
          <AppText variant="small" tone="muted">{`${monthLabel(data.month)} aidatınız`}</AppText>
          <AppText weight="semibold" tabular>
            {formatTRY(data.unit.dues)}
          </AppText>
        </View>
      )}

      {q.isError && data && !switching && <RefetchErrorBanner error={q.error} onRetry={() => void q.refetch()} />}
      {waitingOffline ? (
        <AppText variant="small" tone="muted" style={[styles.empty, { backgroundColor: colors.surfaceMuted }]} accessibilityLiveRegion="polite">
          {`İnternet bağlantısı yok. ${monthLabel(month)} giderleri bağlantı gelince gösterilir.`}
        </AppText>
      ) : q.isPending ? (
        <View accessible accessibilityRole="progressbar" accessibilityLabel="Gider dağılımı yükleniyor" style={styles.loading}>
          <Skeleton height={DRAWN} width={DRAWN} style={{ borderRadius: radii.full }} />
          <Skeleton height={16} width="70%" />
        </View>
      ) : !data ? (
        <View style={styles.gap2}>
          <AppText variant="small" tone="muted">
            Gider bilgisi şu an gösterilemiyor.
          </AppText>
          <Button variant="secondary" label="Tekrar dene" onPress={() => void q.refetch()} />
        </View>
      ) : data.empty ? (
        <AppText variant="small" tone="muted" style={[styles.empty, { backgroundColor: colors.surfaceMuted }]}>
          {`${monthLabel(data.month)} için henüz gider girilmedi.`}
        </AppText>
      ) : (
        // Ay degisirken onceki ayin grafigi soluk kalir (mesgul); yeni ay gelince tam renk.
        <View style={[styles.gap4, switching && styles.switching]} accessibilityState={{ busy: switching }}>
          <Donut data={data} />
          <ItemList data={data} />
          {!!data.unit && (
            <AppText variant="small" tone="muted" testID="expense-site-total">
              {`Sitenin ${monthLabel(data.month)} toplam gideri ${formatTRY(data.total)}; ${data.unit.unitCount} daireye bölündü.`}
            </AppText>
          )}
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  gap2: { gap: space(2), alignItems: 'flex-start' },
  gap4: { gap: space(4) },
  titleBlock: { gap: space(1) },
  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space(2) },
  arrow: { width: MIN_TOUCH, height: MIN_TOUCH, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
  dim: { opacity: 0.5 },
  monthLabel: { flex: 1, textAlign: 'center' },
  loading: { alignItems: 'center', gap: space(3) },
  empty: { borderRadius: radii.md, paddingHorizontal: space(4), paddingVertical: space(6), textAlign: 'center' },
  switching: { opacity: 0.6 },
  donut: { width: DRAWN, height: DRAWN, alignSelf: 'center' },
  rotated: { transform: [{ rotate: '-90deg' }] },
  center: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: space(3), minHeight: MIN_TOUCH, paddingVertical: space(2) },
  // Web `size-3 rounded-sm`: 12 pt yuvarlak renk kutusu.
  swatch: { width: space(3), height: space(3), borderRadius: radii.sm },
  amount: { alignItems: 'flex-end' },
  duesRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space(3), borderRadius: radii.md, paddingHorizontal: space(4), paddingVertical: space(3) },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth * 2, paddingTop: space(2) },
});

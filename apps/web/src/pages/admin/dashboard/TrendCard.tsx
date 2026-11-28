import { ChartColumn } from 'lucide-react';
import { useState } from 'react';
import { Card, CardTitle, FilterChips } from '@/components/ui';
import { type FinanceDashboard, formatPeriod } from '@/lib/api/financePeriods';
import { COLLECTION_SERIES, INCOME_EXPENSE_SERIES, collectionRows, formatPct, incomeExpenseRows } from '@/lib/dashboard/chart';
import { formatTRY } from '@/lib/money';
import { MonthlyBarsChart } from './MonthlyBarsChart';

type View = 'collection' | 'income';
const VIEWS: readonly { value: View; label: string }[] = [
  { value: 'collection', label: 'Tahakkuk ve tahsilat' },
  { value: 'income', label: 'Gelir ve gider' },
];

const signed = (n: number) => (n < 0 ? `−${formatTRY(-n)}` : formatTRY(n));
const money = (n: number | null) => (n === null ? '—' : formatTRY(n));

/** Son 12 ay: tahakkuk / tahsilat (varsayilan) ve gelir / gider; ayni eksen ve ayni grafik. */
export function TrendCard({ data }: { data: Pick<FinanceDashboard, 'collectionSeries' | 'series'> }) {
  const [view, setView] = useState<View>('collection');
  const rates = new Map(data.collectionSeries.map((c) => [c.period, c.collectionRatePct]));
  const results = new Map(data.series.map((s) => [s.period, s.result]));
  const hasData = data.collectionSeries.some((c) => c.charged > 0 || (c.collected ?? 0) > 0) || data.series.some((s) => s.income > 0 || s.expense > 0);
  // Ay ozeti hazir olmayan sitede kapali aylarin tahsilati okunmaz (API `collected` gondermez).
  const unknown = data.collectionSeries.some((c) => c.collected === undefined);

  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle className="flex items-center gap-2">
          <ChartColumn className="size-5 text-muted" aria-hidden="true" />
          Son 12 ay
        </CardTitle>
        <FilterChips<View> label="Grafik görünümü" value={view} onChange={setView} options={VIEWS} />
      </div>
      {!hasData ? (
        <p className="text-small text-muted">Son 12 ayda tahakkuk veya tahsilat kaydı yok. İlk aidat tahakkukundan sonra grafik burada görünür.</p>
      ) : view === 'collection' ? (
        <>
          <MonthlyBarsChart
            rows={collectionRows(data)}
            series={COLLECTION_SERIES}
            label="Son 12 ay aylık tahakkuk ve tahsilat"
            readout={(r) => {
              const rate = rates.get(r.period);
              return `${formatPeriod(r.period)} · tahakkuk ${money(r.values.charged)} · tahsilat ${money(r.values.collected)}${rate === undefined ? '' : ` (${formatPct(rate)})`}`;
            }}
            extraColumns={[{ header: 'Oran', value: (r) => (rates.get(r.period) === undefined ? '—' : formatPct(rates.get(r.period) as number)) }]}
          />
          {unknown && <p className="text-xs text-muted">Kapatılmış ayların tahsilatı bu sitede henüz hesaplanmıyor (—); hesap-ay özeti hazırlandığında görünür.</p>}
        </>
      ) : (
        <MonthlyBarsChart
          rows={incomeExpenseRows(data)}
          series={INCOME_EXPENSE_SERIES}
          label="Son 12 ay aylık gelir ve gider"
          readout={(r) => `${formatPeriod(r.period)} · gelir ${money(r.values.income)} · gider ${money(r.values.expense)}`}
          extraColumns={[{ header: 'Sonuç', value: (r) => signed(results.get(r.period) ?? 0) }]}
        />
      )}
    </Card>
  );
}

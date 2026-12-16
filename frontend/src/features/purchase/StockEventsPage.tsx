import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  formatPaisa,
  getUnitStep,
  isValidEntryQty,
  stockEventSchema,
  type InventoryMovement,
  type Product,
  type ProductStockSummary,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import { getLocalIsoDate } from '@/lib/date';
import { createRequestId } from '@/lib/utils';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { FormField } from '@/components/common/FormField';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { SearchCombobox, type ComboboxOption } from '@/components/ui/combobox';
import { Select } from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

export function StockEventsPage() {
  const { t, i18n } = useTranslation();
  const businessDate = useAppStore(
    (s) => s.settings?.businessDate ?? getLocalIsoDate(s.settings?.timezone),
  );
  const showToast = useAppStore((s) => s.showToast);
  const isUrdu = i18n.language === 'ur';

  const [products, setProducts] = React.useState<Product[]>([]);
  const [summaries, setSummaries] = React.useState<ProductStockSummary[]>([]);
  const [movements, setMovements] = React.useState<InventoryMovement[]>([]);

  const [productId, setProductId] = React.useState('');
  const [eventType, setEventType] = React.useState<'foc_in' | 'expiry' | 'breakage'>('foc_in');
  const [qty, setQty] = React.useState('');
  const [date, setDate] = React.useState(businessDate);
  const [note, setNote] = React.useState('');
  const [search, setSearch] = React.useState('');
  const [formError, setFormError] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);

  const loadData = React.useCallback(async () => {
    const [prodRes, sumRes, movRes] = await Promise.all([
      erpService.listProducts(),
      erpService.listProductStockSummaries(),
      erpService.listInventoryMovements(['foc_in', 'expiry', 'breakage']),
    ]);
    if (prodRes.ok) setProducts(prodRes.data);
    if (sumRes.ok) setSummaries(sumRes.data);
    if (movRes.ok) setMovements(movRes.data);
  }, []);

  React.useEffect(() => {
    setDate(businessDate);
    void loadData();
  }, [businessDate, loadData]);

  const summaryMap = React.useMemo(() => {
    const map = new Map<string, ProductStockSummary>();
    for (const s of summaries) map.set(s.productId, s);
    return map;
  }, [summaries]);

  const productMap = React.useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) map.set(p.id, p);
    return map;
  }, [products]);

  const productOptions = React.useMemo<ComboboxOption[]>(() => {
    return products
      .filter((p) => p.active)
      .map((p) => {
        const sum = summaryMap.get(p.id);
        return {
          value: p.id,
          label: isUrdu && p.nameUr ? `${p.nameUr} (${p.name})` : p.name,
          code: p.sku,
          meta: `${sum?.onHandQty ?? '0'} ${p.unit} · ${p.barcode}`,
        };
      });
  }, [isUrdu, products, summaryMap]);

  const selectedProduct = React.useMemo(
    () => products.find((p) => p.id === productId) ?? null,
    [productId, products],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const payload = {
      productId,
      eventType,
      qty: qty.trim(),
      date,
      note,
    };

    const parsed = stockEventSchema.safeParse(payload);
    if (!parsed.success) {
      setFormError(t(parsed.error.issues[0]?.message ?? 'validation.invalidMeasurePrecision'));
      return;
    }

    if (!selectedProduct || !isValidEntryQty(parsed.data.qty, selectedProduct.unit, false)) {
      setFormError(t('validation.invalidMeasurePrecision'));
      return;
    }

    setSubmitting(true);
    const res = await erpService.postStockEvent(parsed.data, {
      requestId: createRequestId(),
    });
    setSubmitting(false);

    if (!res.ok) {
      setFormError(t(res.error.message));
      return;
    }

    showToast(t('stockEvents.savedSuccess', { ref: res.data.ref }), 'success');
    setProductId('');
    setQty('');
    setNote('');
    await loadData();
  };

  const filteredMovements = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return movements;
    return movements.filter((m) => {
      const p = productMap.get(m.productId);
      return (
        m.ref.toLowerCase().includes(q) ||
        m.reason.toLowerCase().includes(q) ||
        (p?.name.toLowerCase().includes(q) ?? false) ||
        (p?.sku.toLowerCase().includes(q) ?? false)
      );
    });
  }, [movements, productMap, search]);

  const columns: Array<DataTableColumn<InventoryMovement>> = [
    {
      key: 'ref',
      header: t('opening.ref'),
      sortValue: (m) => m.ref,
      render: (m) => (
        <span className="font-semibold text-navy">
          <bdi dir="ltr">{m.ref}</bdi>
        </span>
      ),
    },
    {
      key: 'date',
      header: t('stockEvents.date'),
      sortValue: (m) => m.date,
      render: (m) => (
        <span className="num text-muted">
          <bdi dir="ltr">{m.date}</bdi>
        </span>
      ),
    },
    {
      key: 'product',
      header: t('stockEvents.product'),
      render: (m) => {
        const p = productMap.get(m.productId);
        if (!p) return m.productId;
        return isUrdu && p.nameUr ? p.nameUr : p.name;
      },
    },
    {
      key: 'kind',
      header: t('stockEvents.type'),
      render: (m) =>
        m.kind === 'foc_in' ? (
          <Badge variant="paid">{t('stockEvents.focIn')}</Badge>
        ) : m.kind === 'expiry' ? (
          <Badge variant="due">{t('stockEvents.expiry')}</Badge>
        ) : (
          <Badge variant="danger">{t('stockEvents.breakage')}</Badge>
        ),
    },
    {
      key: 'qty',
      header: t('stockEvents.qtyChange'),
      align: 'end',
      render: (m) => (
        <span className="num font-medium">
          <bdi dir="ltr">
            {m.qtyChange} {m.unit}
          </bdi>
        </span>
      ),
    },
    {
      key: 'cost',
      header: t('stockEvents.costValue'),
      align: 'end',
      sortValue: (m) => m.costPaisa,
      render: (m) => (
        <span className="num font-semibold text-navy">
          <bdi dir="ltr">{formatPaisa(m.costPaisa)}</bdi>
        </span>
      ),
    },
    {
      key: 'reason',
      header: t('stockEvents.note'),
      render: (m) => <span>{m.reason}</span>,
    },
  ];

  const availableQty = productId ? (summaryMap.get(productId)?.onHandQty ?? '0') : null;

  return (
    <div>
      <PageHeader title={t('stockEvents.title')} subtitle={t('stockEvents.subtitle')} />

      <Panel title={t('stockEvents.title')} padded>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-3.5 md:grid-cols-2 lg:grid-cols-3">
            <FormField label={t('stockEvents.product')} required className="lg:col-span-2">
              <SearchCombobox
                options={productOptions}
                value={productId}
                onChange={(v) => {
                  setProductId(v);
                  setFormError('');
                }}
                placeholder={t('opening.selectProduct')}
                emptyText={t('common.noRecords')}
                ariaLabel={t('stockEvents.product')}
              />
            </FormField>

            <FormField
              label={t('stockEvents.stockUnit')}
              hint={
                selectedProduct && availableQty !== null
                  ? `${t('purchase.availableStock')}: ${availableQty} ${selectedProduct.unit}`
                  : undefined
              }
            >
              <Input
                type="text"
                readOnly
                value={
                  selectedProduct
                    ? t(`units.names.${selectedProduct.unit}`, { defaultValue: selectedProduct.unit })
                    : '-'
                }
              />
            </FormField>

            <FormField label={t('stockEvents.eventType')} required>
              <Select
                value={eventType}
                onChange={(e) => setEventType(e.target.value as 'foc_in' | 'expiry' | 'breakage')}
              >
                <option value="foc_in">{t('stockEvents.focIn')}</option>
                <option value="expiry">{t('stockEvents.expiry')}</option>
                <option value="breakage">{t('stockEvents.breakage')}</option>
              </Select>
            </FormField>

            <FormField label={t('stockEvents.measure')} required>
              <Input
                type="number"
                dir="ltr"
                min="0"
                step={selectedProduct ? getUnitStep(selectedProduct.unit) : '0.001'}
                value={qty}
                onChange={(e) => setQty(e.target.value)}
              />
            </FormField>

            <FormField label={t('stockEvents.date')} required>
              <Input
                type="date"
                max={businessDate}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </FormField>

            <FormField label={t('stockEvents.note')} required className="md:col-span-2 lg:col-span-3">
              <Input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t('stockEvents.note')}
              />
            </FormField>
          </div>

          <div className="rounded-[6px] border border-[#dce6f2] bg-[#f4f8fc] px-3.5 py-2.5 text-[12.5px] text-navy">
            {t('stockEvents.callout')}
          </div>

          {formError ? (
            <div
              role="alert"
              className="rounded-[5px] border border-[#f5c2c7] bg-[#fef2f2] px-3 py-2 text-[12.5px] text-danger"
            >
              {formError}
            </div>
          ) : null}

          <div>
            <Button type="submit" variant="primary" disabled={submitting}>
              {t('stockEvents.saveEvent')}
            </Button>
          </div>
        </form>
      </Panel>

      <Panel title={t('stockEvents.registerTitle')}>
        <DataTable
          columns={columns}
          rows={filteredMovements}
          getRowKey={(m) => m.id}
          emptyText={t('common.noRecords')}
          toolbar={
            <div className="w-full max-w-[340px]">
              <Input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('common.searchPlaceholder')}
              />
            </div>
          }
        />
      </Panel>
    </div>
  );
}

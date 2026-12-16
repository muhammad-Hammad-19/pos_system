import * as React from 'react';
import Decimal from 'decimal.js';
import { useTranslation } from 'react-i18next';
import {
  formatPaisa,
  qtyRound,
  type Product,
  type ProductLedgerReport,
  type StockReport,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import type { ExportColumnDef, ReportExportPayload } from '@/lib/reportExport';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { DateRangeFilter } from '@/components/common/DateRangeFilter';
import { ReportExportBar } from '@/components/common/ReportExportBar';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Button } from '@/components/ui/button';

export interface InventoryReportsPageProps {
  kind: 'stockReport' | 'productLedger' | 'productList';
}

export function InventoryReportsPage({ kind }: InventoryReportsPageProps) {
  const { t, i18n } = useTranslation();
  const isUrdu = i18n.language === 'ur';
  const settings = useAppStore((s) => s.settings);
  const businessDate = settings?.businessDate ?? new Date().toISOString().slice(0, 10);

  const [products, setProducts] = React.useState<Product[]>([]);
  const [stockReport, setStockReport] = React.useState<StockReport | null>(null);
  const [ledgerReport, setLedgerReport] = React.useState<ProductLedgerReport | null>(null);
  const [loading, setLoading] = React.useState(true);

  const [from, setFrom] = React.useState(businessDate);
  const [to, setTo] = React.useState(businessDate);
  const [search, setSearch] = React.useState('');
  const [productFilter, setProductFilter] = React.useState('');
  const [selectedProductId, setSelectedProductId] = React.useState<string | null>(null);
  const savedDirRef = React.useRef<{ from: string; to: string; search: string } | null>(null);

  React.useEffect(() => {
    setSelectedProductId(null);
    setProductFilter('');
    setSearch('');
    setFrom(businessDate);
    setTo(businessDate);
  }, [kind, businessDate]);

  React.useEffect(() => {
    let active = true;
    erpService.listProducts().then((pRes) => {
      if (active && pRes.ok) setProducts(pRes.data);
    });
    return () => {
      active = false;
    };
  }, []);

  const invalidDateRange = Boolean(kind === 'productLedger' && selectedProductId && from && to && from > to);

  React.useEffect(() => {
    if (invalidDateRange) return;
    let active = true;
    setLoading(true);
    if (kind === 'productLedger' && selectedProductId) {
      erpService
        .getProductLedgerReport({
          productId: selectedProductId,
          fromDate: from || undefined,
          toDate: to || undefined,
        })
        .then((res) => {
          if (active && res.ok) setLedgerReport(res.data);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    } else {
      const asOf = kind === 'productList' ? businessDate : to || businessDate;
      erpService
        .getStockReport({
          asOfDate: asOf || undefined,
          search: search.trim() || undefined,
        })
        .then((res) => {
          if (active && res.ok) setStockReport(res.data);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }
    return () => {
      active = false;
    };
  }, [kind, selectedProductId, from, to, search, businessDate, invalidDateRange]);

  const productById = React.useMemo(() => {
    const map = new Map<string, Product>();
    products.forEach((p) => map.set(p.id, p));
    return map;
  }, [products]);

  const stockRows = React.useMemo(() => {
    const rows = stockReport?.rows ?? [];
    return rows
      .filter((r) => !productFilter || r.productId === productFilter)
      .map((r) => {
        const master = productById.get(r.productId);
        const product: Product = master ?? {
          id: r.productId,
          sku: r.sku,
          name: r.name,
          nameUr: r.nameUr ?? '',
          category: r.category,
          measureCategory: 'Count',
          unit: r.unit,
          packing: '',
          barcode: r.barcode ?? '',
          pictureDataUrl: '',
          minStock: r.minStockQty,
          cost: (r.avgCostPaisa / 100).toFixed(2),
          wholesale: r.wholesalePrice ?? '0.00',
          retail: r.retailPrice ?? '0.00',
          packRatios: {},
          openingStock: '0',
          active: r.active ?? true,
          hasActivity: true,
          createdAt: '',
          updatedAt: '',
        };
        return {
          product,
          qtyDec: new Decimal(r.onHandQty || '0'),
          qtyText: r.onHandQty,
          valuePaisa: r.totalValuePaisa,
          costRatePaisa: r.avgCostPaisa,
        };
      });
  }, [stockReport, productFilter, productById]);

  const filteredProducts = React.useMemo(
    () => stockRows.map((r) => r.product),
    [stockRows],
  );

  const totalStockValuePaisa = React.useMemo(
    () =>
      productFilter
        ? stockRows.reduce((acc, r) => acc + r.valuePaisa, 0)
        : (stockReport?.totalValuePaisa ?? 0),
    [stockRows, stockReport, productFilter],
  );

  const selectedProduct = React.useMemo(
    () => products.find((p) => p.id === selectedProductId) ?? null,
    [products, selectedProductId],
  );

  const productLedgerData = React.useMemo(() => {
    if (!ledgerReport || invalidDateRange) {
      return { openingQty: '0', closingQty: '0', totalInQty: '0', totalOutQty: '0', rows: [] };
    }
    const q = search.trim().toLowerCase();
    let inDec = new Decimal(0);
    let outDec = new Decimal(0);
    const rows: Array<{
      id: string;
      date: string;
      reason: string;
      ref: string;
      unit: string;
      inQty: string;
      outQty: string;
      balanceQty: string;
    }> = [];

    for (const m of ledgerReport.rows) {
      if (q && !`${m.ref} ${m.reason}`.toLowerCase().includes(q)) continue;
      const ch = new Decimal(m.qtyChange || '0');
      const qtyIn = ch.gt(0) ? qtyRound(ch) : new Decimal(0);
      const qtyOut = ch.lt(0) ? qtyRound(ch.neg()) : new Decimal(0);
      inDec = qtyRound(inDec.plus(qtyIn));
      outDec = qtyRound(outDec.plus(qtyOut));
      rows.push({
        id: m.id,
        date: m.date,
        reason: m.reason,
        ref: m.ref,
        unit: ledgerReport.product.unit,
        inQty: qtyIn.toString(),
        outQty: qtyOut.toString(),
        balanceQty: m.runningQty,
      });
    }

    return {
      openingQty: ledgerReport.openingQty,
      closingQty: ledgerReport.closingQty,
      totalInQty: inDec.toString(),
      totalOutQty: outDec.toString(),
      rows,
    };
  }, [ledgerReport, invalidDateRange, search]);

  const routeKey =
    kind === 'stockReport'
      ? 'stockReport'
      : kind === 'productLedger'
        ? 'productLedger24'
        : 'productList24';
  const title = t(`routes.${routeKey}`);

  function openProductDetail(pid: string) {
    savedDirRef.current = { from, to, search };
    setFrom('');
    setTo(to || businessDate);
    setSearch('');
    setSelectedProductId(pid);
  }

  function backToDirectory() {
    setSelectedProductId(null);
    if (savedDirRef.current) {
      setFrom(savedDirRef.current.from);
      setTo(savedDirRef.current.to);
      setSearch(savedDirRef.current.search);
    }
  }

  function buildExportPayload(): ReportExportPayload {
    const businessName = settings?.businessName ?? 'iSysware ERP';
    const periodLabel =
      kind === 'productList'
        ? t('reports.currentMaster')
        : kind === 'stockReport'
          ? `${t('reports.asOf')} ${to || businessDate}`
          : `${from || t('reports.allHistory')} — ${to || businessDate}`;

    if (kind === 'stockReport') {
      const cols: ExportColumnDef[] = [
        { label: t('products.sku'), kind: 'text' },
        { label: t('purchase.itemCol'), kind: 'text' },
        { label: t('products.packing'), kind: 'text' },
        { label: t('products.stockUnit'), kind: 'text' },
        { label: t('reports.costRate'), kind: 'currency', align: 'right' },
        { label: t('reports.inStock'), kind: 'qty', align: 'right' },
        { label: t('reports.stockAmount'), kind: 'currency', align: 'right' },
      ];
      return {
        title,
        businessName,
        periodLabel,
        filterSummary: search || t('reports.allRecords'),
        filenameBase: 'Stock_Report',
        sections: [
          {
            columns: cols,
            rows: stockRows.map((r) => [
              { text: r.product.sku },
              { text: isUrdu && r.product.nameUr ? r.product.nameUr : r.product.name },
              { text: r.product.packing || '—' },
              { text: r.product.unit },
              { text: formatPaisa(r.costRatePaisa), numeric: r.costRatePaisa / 100 },
              { text: r.qtyText, numeric: Number(r.qtyText) },
              { text: formatPaisa(r.valuePaisa), numeric: r.valuePaisa / 100 },
            ]),
            totals: [
              { text: t('common.total') },
              { text: '' },
              { text: '' },
              { text: '' },
              { text: '' },
              { text: '' },
              { text: formatPaisa(totalStockValuePaisa), numeric: totalStockValuePaisa / 100 },
            ],
          },
        ],
      };
    }

    if (kind === 'productList') {
      const cols: ExportColumnDef[] = [
        { label: t('products.sku'), kind: 'text' },
        { label: t('purchase.itemCol'), kind: 'text' },
        { label: t('products.packing'), kind: 'text' },
        { label: t('products.stockUnit'), kind: 'text' },
        { label: t('products.cost'), kind: 'currency', align: 'right' },
        { label: t('products.wholesale'), kind: 'currency', align: 'right' },
        { label: t('products.retail'), kind: 'currency', align: 'right' },
      ];
      return {
        title,
        businessName,
        periodLabel,
        filterSummary: search || t('reports.allRecords'),
        filenameBase: 'Product_List',
        sections: [
          {
            columns: cols,
            rows: filteredProducts.map((p) => [
              { text: p.sku },
              { text: isUrdu && p.nameUr ? p.nameUr : p.name },
              { text: p.packing || '—' },
              { text: p.unit },
              { text: p.cost, numeric: Number(p.cost) },
              { text: p.wholesale, numeric: Number(p.wholesale) },
              { text: p.retail, numeric: Number(p.retail) },
            ]),
          },
        ],
      };
    }

    if (!selectedProduct) {
      const cols: ExportColumnDef[] = [
        { label: t('products.sku'), kind: 'text' },
        { label: t('purchase.itemCol'), kind: 'text' },
        { label: t('products.stockUnit'), kind: 'text' },
        { label: t('reports.inStock'), kind: 'qty', align: 'right' },
        { label: t('reports.stockAmount'), kind: 'currency', align: 'right' },
      ];
      return {
        title,
        businessName,
        periodLabel,
        filterSummary: search || t('reports.allRecords'),
        filenameBase: 'Product_Ledger_Directory',
        sections: [
          {
            columns: cols,
            rows: stockRows.map((r) => [
              { text: r.product.sku },
              { text: isUrdu && r.product.nameUr ? r.product.nameUr : r.product.name },
              { text: r.product.unit },
              { text: r.qtyText, numeric: Number(r.qtyText) },
              { text: formatPaisa(r.valuePaisa), numeric: r.valuePaisa / 100 },
            ]),
            totals: [
              { text: t('common.total') },
              { text: '' },
              { text: '' },
              { text: '' },
              { text: formatPaisa(totalStockValuePaisa), numeric: totalStockValuePaisa / 100 },
            ],
          },
        ],
      };
    }

    const pName = `${selectedProduct.sku} · ${isUrdu && selectedProduct.nameUr ? selectedProduct.nameUr : selectedProduct.name}`;
    const cols: ExportColumnDef[] = [
      { label: t('common.date'), kind: 'text' },
      { label: t('accounts.narration'), kind: 'text' },
      { label: t('reports.sourceInvoiceRef'), kind: 'text' },
      { label: t('products.stockUnit'), kind: 'text' },
      { label: t('reports.stockIn'), kind: 'qty', align: 'right' },
      { label: t('reports.stockOut'), kind: 'qty', align: 'right' },
      { label: t('reports.balanceQty'), kind: 'qty', align: 'right' },
    ];
    return {
      title: `${title} - ${pName}`,
      businessName,
      periodLabel,
      filterSummary: pName,
      filenameBase: `Product_Ledger_${selectedProduct.sku}`,
      sections: [
        {
          title: t('reports.stockMovements'),
          columns: cols,
          rows: [
            [
              { text: '—' },
              { text: t('accounts.balanceForward') },
              { text: '—' },
              { text: selectedProduct.unit },
              { text: '0', numeric: 0 },
              { text: '0', numeric: 0 },
              { text: productLedgerData.openingQty, numeric: Number(productLedgerData.openingQty) },
            ],
            ...productLedgerData.rows.map((r) => [
              { text: r.date },
              { text: r.reason },
              { text: r.ref },
              { text: r.unit },
              { text: r.inQty, numeric: Number(r.inQty) },
              { text: r.outQty, numeric: Number(r.outQty) },
              { text: r.balanceQty, numeric: Number(r.balanceQty) },
            ]),
          ],
          totals: [
            { text: t('common.total') },
            { text: '' },
            { text: '' },
            { text: selectedProduct.unit },
            { text: productLedgerData.totalInQty, numeric: Number(productLedgerData.totalInQty) },
            { text: productLedgerData.totalOutQty, numeric: Number(productLedgerData.totalOutQty) },
            { text: productLedgerData.closingQty, numeric: Number(productLedgerData.closingQty) },
          ],
        },
      ],
    };
  }

  return (
    <div>
      <PageHeader
        title={title}
        subtitle={
          kind === 'stockReport'
            ? t('reports.stockReportSubtitle')
            : kind === 'productList'
              ? t('reports.currentMaster')
              : t('reports.readOnlyLedgerSubtitle')
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {kind === 'productLedger' && selectedProduct ? (
              <Button type="button" size="sm" onClick={backToDirectory}>
                {t('reports.backToList')}
              </Button>
            ) : null}
            <ReportExportBar buildPayload={buildExportPayload} disabled={invalidDateRange} />
          </div>
        }
      />

      <Panel
        title={
          selectedProduct
            ? `${selectedProduct.sku} · ${isUrdu && selectedProduct.nameUr ? selectedProduct.nameUr : selectedProduct.name}`
            : title
        }
      >
        <div className="space-y-4">
          {kind === 'productList' ? (
            <div className="flex flex-wrap items-end gap-4">
              <div className="grid min-w-[200px] gap-1.5">
                <Label>{t('products.title')}</Label>
                <Select value={productFilter} onChange={(e) => setProductFilter(e.target.value)}>
                  <option value="">{t('reports.allProducts')}</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {`${p.sku} · ${isUrdu && p.nameUr ? p.nameUr : p.name}`}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="grid w-full min-w-[200px] sm:w-[250px] gap-1.5">
                <Label>{t('common.search')}</Label>
                <Input
                  value={search}
                  placeholder={t('common.searchPlaceholder')}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setProductFilter('');
                  }}
                >
                  {t('common.resetFilters')}
                </Button>
              </div>
            </div>
          ) : (
            <DateRangeFilter
              from={from}
              to={to}
              search={search}
              asOfOnly={kind === 'stockReport' || !selectedProduct}
              onFromChange={setFrom}
              onToChange={setTo}
              onSearchChange={setSearch}
              onToday={() => {
                setFrom(businessDate);
                setTo(businessDate);
              }}
              onReset={() => {
                setFrom(selectedProduct ? '' : businessDate);
                setTo(businessDate);
                setSearch('');
                setProductFilter('');
              }}
              extraControls={
                !selectedProduct ? (
                  <div className="grid min-w-[200px] gap-1.5">
                    <Label>{t('products.title')}</Label>
                    <Select value={productFilter} onChange={(e) => setProductFilter(e.target.value)}>
                      <option value="">{t('reports.allProducts')}</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {`${p.sku} · ${isUrdu && p.nameUr ? p.nameUr : p.name}`}
                        </option>
                      ))}
                    </Select>
                  </div>
                ) : null
              }
            />
          )}

          {invalidDateRange ? (
            <div className="rounded-[6px] border border-danger/30 bg-[#fef2f2] p-3 text-[13px] font-medium text-danger">
              {t('reports.invalidDateRange')}
            </div>
          ) : loading ? (
            <div className="py-10 text-center text-[13px] text-muted">{t('common.loading')}</div>
          ) : kind === 'stockReport' ? (
            <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-table-head text-table-head-text">
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('products.sku')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('purchase.itemCol')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('products.packing')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('products.stockUnit')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.costRate')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.inStock')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.stockAmount')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-center font-semibold">{t('products.picture')}</th>
                  </tr>
                </thead>
                <tbody>
                  {stockRows.map((r) => (
                    <tr key={r.product.id} className="border-t border-line-soft even:bg-row-alt hover:bg-brand-tint/50">
                      <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink"><bdi className="num-ltr">{r.product.sku}</bdi></td>
                      <td className="px-3 py-2.5">{isUrdu && r.product.nameUr ? r.product.nameUr : r.product.name}</td>
                      <td className="px-3 py-2.5 text-muted">{r.product.packing || '—'}</td>
                      <td className="whitespace-nowrap px-3 py-2.5">{r.product.unit}</td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(r.costRatePaisa)}</bdi></td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{r.qtyText}</bdi></td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold"><bdi dir="ltr">{formatPaisa(r.valuePaisa)}</bdi></td>
                      <td className="px-3 py-2.5 text-center">
                        {r.product.pictureDataUrl ? (
                          <img
                            src={r.product.pictureDataUrl}
                            alt={r.product.name}
                            className="erp-logo-unframed mx-auto max-h-9 max-w-[44px]"
                          />
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-line bg-row-total font-semibold text-ink">
                    <td colSpan={6} className="px-3 py-2.5">{t('common.total')}</td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(totalStockValuePaisa)}</bdi></td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : kind === 'productList' ? (
            <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-table-head text-table-head-text">
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('products.sku')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('purchase.itemCol')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('products.packing')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('products.stockUnit')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('products.cost')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('products.wholesale')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('products.retail')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-center font-semibold">{t('products.picture')}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredProducts.map((p) => (
                    <tr key={p.id} className="border-t border-line-soft even:bg-row-alt hover:bg-brand-tint/50">
                      <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink"><bdi className="num-ltr">{p.sku}</bdi></td>
                      <td className="px-3 py-2.5">{isUrdu && p.nameUr ? p.nameUr : p.name}</td>
                      <td className="px-3 py-2.5 text-muted">{p.packing || '—'}</td>
                      <td className="whitespace-nowrap px-3 py-2.5">{p.unit}</td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{p.cost}</bdi></td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{p.wholesale}</bdi></td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{p.retail}</bdi></td>
                      <td className="px-3 py-2.5 text-center">
                        {p.pictureDataUrl ? (
                          <img
                            src={p.pictureDataUrl}
                            alt={p.name}
                            className="erp-logo-unframed mx-auto max-h-9 max-w-[44px]"
                          />
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : !selectedProduct ? (
            <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-table-head text-table-head-text">
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('products.sku')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('purchase.itemCol')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('products.stockUnit')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.inStock')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.stockAmount')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-center font-semibold">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {stockRows.map((r) => (
                    <tr key={r.product.id} className="border-t border-line-soft even:bg-row-alt hover:bg-brand-tint/50">
                      <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink"><bdi className="num-ltr">{r.product.sku}</bdi></td>
                      <td className="px-3 py-2.5">{isUrdu && r.product.nameUr ? r.product.nameUr : r.product.name}</td>
                      <td className="whitespace-nowrap px-3 py-2.5">{r.product.unit}</td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{r.qtyText}</bdi></td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold"><bdi dir="ltr">{formatPaisa(r.valuePaisa)}</bdi></td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-center">
                        <Button type="button" size="sm" onClick={() => openProductDetail(r.product.id)}>
                          {t('accounts.openLedgerBtn')}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-line bg-row-total font-semibold text-ink">
                    <td colSpan={4} className="px-3 py-2.5">{t('common.total')}</td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(totalStockValuePaisa)}</bdi></td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : (
            <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-table-head text-table-head-text">
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('common.date')}</th>
                    <th className="px-3 py-2.5 text-start font-semibold">{t('accounts.narration')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('reports.sourceInvoiceRef')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('products.stockUnit')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.stockIn')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.stockOut')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.balanceQty')}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-t border-line-soft bg-brand-tint/60 font-medium text-ink">
                    <td className="px-3 py-2.5">—</td>
                    <td className="px-3 py-2.5">{t('accounts.balanceForward')}</td>
                    <td className="px-3 py-2.5">—</td>
                    <td className="whitespace-nowrap px-3 py-2.5">{selectedProduct.unit}</td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">0</bdi></td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">0</bdi></td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{productLedgerData.openingQty}</bdi></td>
                  </tr>
                  {productLedgerData.rows.map((r) => (
                    <tr key={r.id} className="border-t border-line-soft even:bg-row-alt hover:bg-brand-tint/50">
                      <td className="num whitespace-nowrap px-3 py-2.5"><bdi dir="ltr">{r.date}</bdi></td>
                      <td className="px-3 py-2.5">{r.reason}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink"><bdi className="num-ltr">{r.ref}</bdi></td>
                      <td className="whitespace-nowrap px-3 py-2.5">{r.unit}</td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{r.inQty}</bdi></td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{r.outQty}</bdi></td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end font-medium"><bdi dir="ltr">{r.balanceQty}</bdi></td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-line bg-row-total font-semibold text-ink">
                    <td colSpan={3} className="px-3 py-2.5">{t('common.total')}</td>
                    <td className="whitespace-nowrap px-3 py-2.5">{selectedProduct.unit}</td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{productLedgerData.totalInQty}</bdi></td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{productLedgerData.totalOutQty}</bdi></td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{productLedgerData.closingQty}</bdi></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      </Panel>
    </div>
  );
}

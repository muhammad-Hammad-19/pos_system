import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  formatPaisa,
  type AccountLedgerReport,
  type AccountWithBalance,
  type Contact,
  type ExpensesDetailReport,
  type Product,
  type ProductProfitabilityReport,
  type ProfitAndLossReport,
  type PurchaseSummaryReport,
  type RecoveryReport,
  type SalesSummaryReport,
  type TradeDocument,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import type { ExportColumnDef, ReportExportPayload } from '@/lib/reportExport';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { DateRangeFilter } from '@/components/common/DateRangeFilter';
import { ReportExportBar } from '@/components/common/ReportExportBar';
import { TradeDocumentModal } from '@/features/trade/TradeDocumentModal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

export interface TradingReportsPageProps {
  kind: 'profit' | 'salesSummary' | 'purchaseSummary' | 'recovery' | 'expenseDetail' | 'customerList';
}

export function TradingReportsPage({ kind }: TradingReportsPageProps) {
  const { t, i18n } = useTranslation();
  const isUrdu = i18n.language === 'ur';
  const settings = useAppStore((s) => s.settings);
  const businessDate = settings?.businessDate ?? new Date().toISOString().slice(0, 10);

  const [accounts, setAccounts] = React.useState<AccountWithBalance[]>([]);
  const [contacts, setContacts] = React.useState<Contact[]>([]);
  const [products, setProducts] = React.useState<Product[]>([]);
  const [pnlReport, setPnlReport] = React.useState<ProfitAndLossReport | null>(null);
  const [prodProfReport, setProdProfReport] = React.useState<ProductProfitabilityReport | null>(null);
  const [salesReport, setSalesReport] = React.useState<SalesSummaryReport | null>(null);
  const [purchaseReport, setPurchaseReport] = React.useState<PurchaseSummaryReport | null>(null);
  const [recoveryReport, setRecoveryReport] = React.useState<RecoveryReport | null>(null);
  const [expenseReport, setExpenseReport] = React.useState<ExpensesDetailReport | null>(null);
  const [expenseLedgerReport, setExpenseLedgerReport] = React.useState<AccountLedgerReport | null>(null);
  const [loading, setLoading] = React.useState(true);

  const [from, setFrom] = React.useState(businessDate);
  const [to, setTo] = React.useState(businessDate);
  const [search, setSearch] = React.useState('');
  const [contactFilter, setContactFilter] = React.useState('');
  const [categoryFilter, setCategoryFilter] = React.useState('');
  const [productFilter, setProductFilter] = React.useState('');
  const [saleTypeFilter, setSaleTypeFilter] = React.useState('');
  const [payAccountFilter, setPayAccountFilter] = React.useState('');
  const [expenseAccountCode, setExpenseAccountCode] = React.useState('');
  const [selectedExpenseCode, setSelectedExpenseCode] = React.useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = React.useState<TradeDocument | null>(null);
  const savedDirRef = React.useRef<{ from: string; to: string; search: string } | null>(null);

  React.useEffect(() => {
    setFrom(businessDate);
    setTo(businessDate);
    setSearch('');
    setContactFilter('');
    setCategoryFilter('');
    setProductFilter('');
    setSaleTypeFilter('');
    setPayAccountFilter('');
    setExpenseAccountCode('');
    setSelectedExpenseCode(null);
  }, [kind, businessDate]);

  React.useEffect(() => {
    let active = true;
    Promise.all([erpService.listAccounts(), erpService.listContacts(), erpService.listProducts()]).then(([accRes, cRes, pRes]) => {
      if (!active) return;
      if (accRes.ok) setAccounts(accRes.data);
      if (cRes.ok) setContacts(cRes.data);
      if (pRes.ok) setProducts(pRes.data);
    });
    return () => {
      active = false;
    };
  }, []);

  const invalidDateRange = Boolean(kind !== 'customerList' && from && to && from > to);

  React.useEffect(() => {
    if (invalidDateRange) return;
    let active = true;
    setLoading(true);
    const range = { fromDate: from || undefined, toDate: to || undefined };
    let req: Promise<unknown>;
    if (kind === 'profit') {
      req = Promise.all([
        erpService.getProfitAndLossReport(range),
        erpService.getProductProfitabilityReport({
          ...range,
          category: categoryFilter || undefined,
          productId: productFilter || undefined,
        }),
      ]).then(([pnlRes, profRes]) => {
        if (!active) return;
        if (pnlRes.ok) setPnlReport(pnlRes.data);
        if (profRes.ok) setProdProfReport(profRes.data);
      });
    } else if (kind === 'salesSummary') {
      req = erpService
        .getSalesSummaryReport({
          ...range,
          saleType: (saleTypeFilter as 'Retail' | 'Wholesale') || undefined,
          contactId: contactFilter || undefined,
          search: search.trim() || undefined,
          page: 1,
          pageSize: 200,
        })
        .then((res) => {
          if (active && res.ok) setSalesReport(res.data);
        });
    } else if (kind === 'purchaseSummary') {
      req = erpService
        .getPurchaseSummaryReport({
          ...range,
          contactId: contactFilter || undefined,
          search: search.trim() || undefined,
          page: 1,
          pageSize: 200,
        })
        .then((res) => {
          if (active && res.ok) setPurchaseReport(res.data);
        });
    } else if (kind === 'recovery') {
      req = erpService
        .getRecoveryReport({
          ...range,
          contactId: contactFilter || undefined,
        })
        .then((res) => {
          if (active && res.ok) setRecoveryReport(res.data);
        });
    } else if (kind === 'expenseDetail') {
      if (selectedExpenseCode) {
        req = erpService
          .getGeneralLedgerReport({ accountCode: selectedExpenseCode, ...range })
          .then((res) => {
            if (active && res.ok) setExpenseLedgerReport(res.data);
          });
      } else {
        req = erpService
          .getExpensesDetailReport({
            ...range,
            accountCode: expenseAccountCode || undefined,
          })
          .then((res) => {
            if (active && res.ok) setExpenseReport(res.data);
          });
      }
    } else {
      req = Promise.resolve();
    }
    req.finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [
    kind,
    from,
    to,
    saleTypeFilter,
    contactFilter,
    categoryFilter,
    productFilter,
    search,
    expenseAccountCode,
    selectedExpenseCode,
    invalidDateRange,
  ]);

  const contactById = React.useMemo(() => {
    const map = new Map<string, Contact>();
    contacts.forEach((c) => map.set(c.id, c));
    return map;
  }, [contacts]);

  const cashBankAccounts = React.useMemo(
    () => accounts.filter((a) => a.isCashBank),
    [accounts],
  );
  const expenseAccounts = React.useMemo(
    () => accounts.filter((a) => a.type === 'Expense'),
    [accounts],
  );

  // 1) Profit & Loss (accrual) — from /api/reports/profit-loss
  const pnlRows = React.useMemo(() => {
    if (!pnlReport || invalidDateRange) return [];
    const items: Array<{ label: string; amountPaisa: number; bold?: boolean }> = [
      { label: t('reports.retailSalesNet'), amountPaisa: pnlReport.retailSalesPaisa },
      { label: t('reports.wholesaleSalesNet'), amountPaisa: pnlReport.wholesaleSalesPaisa },
      { label: t('reports.netSales'), amountPaisa: pnlReport.netSalesPaisa, bold: true },
      { label: t('reports.cogsLine'), amountPaisa: -pnlReport.cogsPaisa },
      { label: t('reports.grossProfit'), amountPaisa: pnlReport.grossProfitPaisa, bold: true },
      { label: t('reports.otherOperatingIncome'), amountPaisa: pnlReport.otherOperatingIncomePaisa },
      ...pnlReport.operatingExpenseLines
        .filter((e) => e.code !== '6000')
        .map((e) => ({ label: e.name, amountPaisa: -e.amountPaisa })),
      ...pnlReport.operatingExpenseLines
        .filter((e) => e.code === '6000')
        .map((e) => ({ label: t('reports.generalOperatingExpenses'), amountPaisa: -e.amountPaisa })),
      { label: t('reports.totalOperatingExpenses'), amountPaisa: -pnlReport.operatingExpensesPaisa, bold: true },
      { label: t('reports.operatingProfit'), amountPaisa: pnlReport.operatingProfitPaisa, bold: true },
      { label: t('reports.nonOperatingIncome'), amountPaisa: pnlReport.nonOperatingIncomePaisa },
      { label: t('reports.financeCosts'), amountPaisa: -pnlReport.financeCostsPaisa },
      { label: t('accounts.netProfitLoss'), amountPaisa: pnlReport.netProfitPaisa, bold: true },
    ];
    return items;
  }, [pnlReport, invalidDateRange, t]);

  // 2) Sale Summary & Stock Purchase — from /api/reports/sales-summary & /api/reports/purchase-summary
  const tradeDocs = React.useMemo(() => {
    if (invalidDateRange) return [];
    if (kind === 'salesSummary') {
      return (salesReport?.rows ?? []).map((r) => ({
        doc: {
          id: r.id,
          ref: r.ref,
          date: r.date,
          saleType: (r.saleType as 'Retail' | 'Wholesale') ?? undefined,
          contactId: r.contactId ?? '',
          printName: '',
          totalPaisa: r.totalPaisa,
          paidPaisa: r.paidPaisa,
        },
        paidThroughEndDate: r.paidPaisa,
      }));
    }
    if (kind === 'purchaseSummary') {
      return (purchaseReport?.rows ?? []).map((r) => ({
        doc: {
          id: r.id,
          ref: r.ref,
          date: r.date,
          saleType: undefined,
          contactId: r.contactId ?? '',
          printName: '',
          totalPaisa: r.totalPaisa,
          paidPaisa: r.paidPaisa,
        },
        paidThroughEndDate: r.paidPaisa,
      }));
    }
    return [];
  }, [invalidDateRange, kind, salesReport, purchaseReport]);

  async function openTradePreview(docId: string, docKind: 'sale' | 'purchase') {
    const res = await erpService.listTradeDocuments(docKind);
    if (res.ok) {
      const found = res.data.find((d) => d.id === docId) ?? null;
      setPreviewDoc(found);
    }
  }

  // 3) Cash Recovery — from /api/reports/recovery
  const recoveryRows = React.useMemo(() => {
    if (kind !== 'recovery' || invalidDateRange || !recoveryReport) return [];
    const q = search.trim().toLowerCase();
    const buckets = new Map<
      string,
      {
        key: string;
        name: string;
        address: string;
        phone: string;
        counterCashPaisa: number;
        creditRecoveryPaisa: number;
        cashPaisa: number;
        bankPaisa: number;
      }
    >();

    const ensureBucket = (key: string, contact?: Contact | null) => {
      let existing = buckets.get(key);
      if (!existing) {
        existing = {
          key,
          name: contact ? (isUrdu && contact.nameUr ? contact.nameUr : contact.name) : t('sale.walkIn'),
          address: contact?.address ?? '—',
          phone: contact?.phone ?? '—',
          counterCashPaisa: 0,
          creditRecoveryPaisa: 0,
          cashPaisa: 0,
          bankPaisa: 0,
        };
        buckets.set(key, existing);
      }
      return existing;
    };

    for (const r of recoveryReport.rows) {
      if (payAccountFilter && r.accountCode !== payAccountFilter) continue;
      const c = r.contactId ? contactById.get(r.contactId) ?? null : null;
      const isDirectCheckout = !r.contactId || r.ref.startsWith('INV-');
      const b = ensureBucket(r.contactId || '__COUNTER__', c);
      if (isDirectCheckout) b.counterCashPaisa += r.amountPaisa;
      else b.creditRecoveryPaisa += r.amountPaisa;
      if (r.accountCode === '1000') b.cashPaisa += r.amountPaisa;
      else b.bankPaisa += r.amountPaisa;
    }

    return Array.from(buckets.values()).filter((r) => {
      if (r.cashPaisa + r.bankPaisa <= 0) return false;
      if (q && !`${r.name} ${r.address} ${r.phone}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [kind, invalidDateRange, recoveryReport, search, payAccountFilter, contactById, isUrdu, t]);

  // 4) Expenses Detail — from /api/reports/expenses-detail & /api/reports/general-ledger
  const expenseLines = React.useMemo(() => {
    if (kind !== 'expenseDetail' || invalidDateRange || !selectedExpenseCode || !expenseLedgerReport) {
      return [];
    }
    const q = search.trim().toLowerCase();
    return expenseLedgerReport.rows
      .filter((r) => !q || `${r.ref} ${r.description} ${r.actorName}`.toLowerCase().includes(q))
      .map((r) => ({
        id: `${r.entryId}_${r.debitPaisa}_${r.creditPaisa}`,
        date: r.date,
        ref: r.ref,
        accountCode: expenseLedgerReport.account.code,
        accountName: expenseLedgerReport.account.name,
        description: r.description,
        paymentAccount: r.actorName,
        debitPaisa: r.debitPaisa,
        creditPaisa: r.creditPaisa,
        netPaisa: r.debitPaisa - r.creditPaisa,
      }));
  }, [kind, invalidDateRange, selectedExpenseCode, expenseLedgerReport, search]);

  const expenseDirectoryRows = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    const byCode = new Map((expenseReport?.operatingExpenseLines ?? []).map((l) => [l.code, l.amountPaisa]));
    return expenseAccounts
      .filter(
        (a) =>
          (!expenseAccountCode || a.code === expenseAccountCode) &&
          (!q || `${a.code} ${a.name}`.toLowerCase().includes(q)),
      )
      .map((acc) => {
        const netPaisa = byCode.get(acc.code) ?? 0;
        return {
          account: acc,
          debitPaisa: Math.max(netPaisa, 0),
          creditPaisa: Math.max(-netPaisa, 0),
          netPaisa,
        };
      });
  }, [expenseAccounts, expenseAccountCode, search, expenseReport]);

  // 5) Customer List (current customer master)
  const customerListRows = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return contacts.filter((c) => {
      if (!c.isCustomer) return false;
      if (contactFilter && c.id !== contactFilter) return false;
      if (q && !`${c.code} ${c.name} ${c.nameUr} ${c.phone} ${c.address}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [contacts, contactFilter, search]);

  const routeKey =
    kind === 'profit'
      ? 'profit'
      : kind === 'salesSummary'
        ? 'salesReport24'
        : kind === 'purchaseSummary'
          ? 'purchaseReport24'
          : kind === 'recovery'
            ? 'recovery24'
            : kind === 'expenseDetail'
              ? 'expenseDetail24'
              : 'customerList24';
  const title = t(`routes.${routeKey}`);

  function buildExportPayload(): ReportExportPayload {
    const businessName = settings?.businessName ?? 'iSysware ERP';
    const periodLabel =
      kind === 'customerList'
        ? t('reports.currentMaster')
        : `${from || t('reports.allHistory')} — ${to || businessDate}`;

    if (kind === 'profit') {
      const cols: ExportColumnDef[] = [
        { label: t('reports.statementLine'), kind: 'text' },
        { label: t('payments.amount'), kind: 'currency', align: 'right' },
      ];
      return {
        title,
        businessName,
        periodLabel,
        filterSummary: t('reports.accrualSubtitle'),
        filenameBase: 'Profit_And_Loss',
        sections: [
          {
            columns: cols,
            rows: pnlRows.map((r) => [
              { text: r.label },
              { text: formatPaisa(r.amountPaisa), numeric: r.amountPaisa / 100 },
            ]),
          },
        ],
      };
    }

    if (kind === 'salesSummary' || kind === 'purchaseSummary') {
      const cols: ExportColumnDef[] = [
        { label: t('reports.sourceInvoiceRef'), kind: 'text' },
        { label: t('common.date'), kind: 'text' },
        { label: t('common.contact'), kind: 'text' },
        { label: t('accounts.entryType'), kind: 'text' },
        { label: t('reports.invoiceTotal'), kind: 'currency', align: 'right' },
        { label: t('reports.paidThroughEnd'), kind: 'currency', align: 'right' },
      ];
      const totalInv =
        kind === 'salesSummary' && salesReport
          ? salesReport.totals.grossSalesPaisa - salesReport.totals.discountsPaisa + salesReport.totals.chargesPaisa
          : kind === 'purchaseSummary' && purchaseReport
            ? purchaseReport.totals.netPurchasesPaisa + purchaseReport.totals.returnsPaisa
            : tradeDocs.reduce((a, x) => a + x.doc.totalPaisa, 0);
      const totalPaid =
        kind === 'salesSummary' && salesReport
          ? salesReport.totals.paidPaisa
          : kind === 'purchaseSummary' && purchaseReport
            ? purchaseReport.totals.paidPaisa
            : tradeDocs.reduce((a, x) => a + x.paidThroughEndDate, 0);
      return {
        title,
        businessName,
        periodLabel,
        filterSummary: [saleTypeFilter, search].filter(Boolean).join(' | ') || t('reports.allRecords'),
        filenameBase: kind === 'salesSummary' ? 'Sale_Summary' : 'Stock_Purchase_Summary',
        sections: [
          {
            columns: cols,
            rows: tradeDocs.map(({ doc, paidThroughEndDate }) => {
              const c = contactById.get(doc.contactId);
              const name = c ? (isUrdu && c.nameUr ? c.nameUr : c.name) : doc.printName || t('sale.walkIn');
              return [
                { text: doc.ref },
                { text: doc.date },
                { text: name },
                { text: doc.saleType || t('routes.purchase') },
                { text: formatPaisa(doc.totalPaisa), numeric: doc.totalPaisa / 100 },
                { text: formatPaisa(paidThroughEndDate), numeric: paidThroughEndDate / 100 },
              ];
            }),
            totals: [
              { text: t('common.total') },
              { text: '' },
              { text: '' },
              { text: '' },
              { text: formatPaisa(totalInv), numeric: totalInv / 100 },
              { text: formatPaisa(totalPaid), numeric: totalPaid / 100 },
            ],
          },
        ],
      };
    }

    if (kind === 'recovery') {
      const cols: ExportColumnDef[] = [
        { label: t('reports.nameBusiness'), kind: 'text' },
        { label: t('contacts.address'), kind: 'text' },
        { label: t('contacts.phone'), kind: 'text' },
        { label: t('reports.counterCash'), kind: 'currency', align: 'right' },
        { label: t('reports.creditRecovery'), kind: 'currency', align: 'right' },
        { label: t('reports.cashReceived'), kind: 'currency', align: 'right' },
        { label: t('reports.bankReceived'), kind: 'currency', align: 'right' },
        { label: t('reports.totalAmount'), kind: 'currency', align: 'right' },
      ];
      const totCounter = recoveryRows.reduce((a, r) => a + r.counterCashPaisa, 0);
      const totCredit = recoveryRows.reduce((a, r) => a + r.creditRecoveryPaisa, 0);
      const totCash = recoveryRows.reduce((a, r) => a + r.cashPaisa, 0);
      const totBank = recoveryRows.reduce((a, r) => a + r.bankPaisa, 0);
      return {
        title,
        businessName,
        periodLabel,
        filterSummary: search || t('reports.allRecords'),
        filenameBase: 'Cash_Recovery',
        sections: [
          {
            columns: cols,
            rows: recoveryRows.map((r) => [
              { text: r.name },
              { text: r.address },
              { text: r.phone },
              { text: formatPaisa(r.counterCashPaisa), numeric: r.counterCashPaisa / 100 },
              { text: formatPaisa(r.creditRecoveryPaisa), numeric: r.creditRecoveryPaisa / 100 },
              { text: formatPaisa(r.cashPaisa), numeric: r.cashPaisa / 100 },
              { text: formatPaisa(r.bankPaisa), numeric: r.bankPaisa / 100 },
              { text: formatPaisa(r.cashPaisa + r.bankPaisa), numeric: (r.cashPaisa + r.bankPaisa) / 100 },
            ]),
            totals: [
              { text: t('common.total') },
              { text: '' },
              { text: '' },
              { text: formatPaisa(totCounter), numeric: totCounter / 100 },
              { text: formatPaisa(totCredit), numeric: totCredit / 100 },
              { text: formatPaisa(totCash), numeric: totCash / 100 },
              { text: formatPaisa(totBank), numeric: totBank / 100 },
              { text: formatPaisa(totCash + totBank), numeric: (totCash + totBank) / 100 },
            ],
          },
        ],
      };
    }

    if (kind === 'expenseDetail') {
      if (!selectedExpenseCode) {
        const cols: ExportColumnDef[] = [
          { label: t('accounts.accountCode'), kind: 'text' },
          { label: t('accounts.accountName'), kind: 'text' },
          { label: t('accounts.debit'), kind: 'currency', align: 'right' },
          { label: t('accounts.credit'), kind: 'currency', align: 'right' },
          { label: t('reports.netExpense'), kind: 'currency', align: 'right' },
        ];
        const td = expenseDirectoryRows.reduce((a, r) => a + r.debitPaisa, 0);
        const tc = expenseDirectoryRows.reduce((a, r) => a + r.creditPaisa, 0);
        return {
          title,
          businessName,
          periodLabel,
          filterSummary: search || t('reports.allRecords'),
          filenameBase: 'Expenses_Directory',
          sections: [
            {
              columns: cols,
              rows: expenseDirectoryRows.map((r) => [
                { text: r.account.code },
                { text: r.account.name },
                { text: formatPaisa(r.debitPaisa), numeric: r.debitPaisa / 100 },
                { text: formatPaisa(r.creditPaisa), numeric: r.creditPaisa / 100 },
                { text: formatPaisa(r.netPaisa), numeric: r.netPaisa / 100 },
              ]),
              totals: [
                { text: t('common.total') },
                { text: '' },
                { text: formatPaisa(td), numeric: td / 100 },
                { text: formatPaisa(tc), numeric: tc / 100 },
                { text: formatPaisa(td - tc), numeric: (td - tc) / 100 },
              ],
            },
          ],
        };
      }
      const cols: ExportColumnDef[] = [
        { label: t('accounts.accountCode'), kind: 'text' },
        { label: t('common.date'), kind: 'text' },
        { label: t('accounts.accountName'), kind: 'text' },
        { label: t('accounts.narration'), kind: 'text' },
        { label: t('purchase.paymentAccount'), kind: 'text' },
        { label: t('accounts.debit'), kind: 'currency', align: 'right' },
        { label: t('accounts.credit'), kind: 'currency', align: 'right' },
        { label: t('accounts.voucherRef'), kind: 'text' },
      ];
      const td = expenseLines.reduce((a, r) => a + r.debitPaisa, 0);
      const tc = expenseLines.reduce((a, r) => a + r.creditPaisa, 0);
      return {
        title: `${title} - ${selectedExpenseCode}`,
        businessName,
        periodLabel,
        filterSummary: selectedExpenseCode,
        filenameBase: `Expenses_${selectedExpenseCode}`,
        sections: [
          {
            columns: cols,
            rows: expenseLines.map((r) => [
              { text: r.accountCode },
              { text: r.date },
              { text: r.accountName },
              { text: r.description },
              { text: r.paymentAccount },
              { text: formatPaisa(r.debitPaisa), numeric: r.debitPaisa / 100 },
              { text: formatPaisa(r.creditPaisa), numeric: r.creditPaisa / 100 },
              { text: r.ref },
            ]),
            totals: [
              { text: t('common.total') },
              { text: '' },
              { text: '' },
              { text: '' },
              { text: '' },
              { text: formatPaisa(td), numeric: td / 100 },
              { text: formatPaisa(tc), numeric: tc / 100 },
              { text: '' },
            ],
          },
        ],
      };
    }

    const cols: ExportColumnDef[] = [
      { label: t('reports.nameBusiness'), kind: 'text' },
      { label: t('contacts.address'), kind: 'text' },
      { label: t('contacts.phone'), kind: 'text' },
    ];
    return {
      title,
      businessName,
      periodLabel,
      filterSummary: search || t('reports.allRecords'),
      filenameBase: 'Customer_List',
      sections: [
        {
          columns: cols,
          rows: customerListRows.map((c) => [
            { text: `${c.code} · ${isUrdu && c.nameUr ? c.nameUr : c.name}` },
            { text: c.address || '—' },
            { text: c.phone || '—' },
          ]),
        },
      ],
    };
  }

  return (
    <div>
      <PageHeader
        title={title}
        subtitle={
          kind === 'profit'
            ? t('reports.accrualSubtitle')
            : kind === 'recovery'
              ? t('reports.cashRecoverySubtitle')
              : kind === 'customerList'
                ? t('reports.currentMaster')
                : t(`routeSummaries.${routeKey}`)
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {kind === 'expenseDetail' && selectedExpenseCode ? (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setSelectedExpenseCode(null);
                  if (savedDirRef.current) {
                    setFrom(savedDirRef.current.from);
                    setTo(savedDirRef.current.to);
                    setSearch(savedDirRef.current.search);
                  }
                }}
              >
                {t('reports.backToList')}
              </Button>
            ) : null}
            <ReportExportBar buildPayload={buildExportPayload} disabled={invalidDateRange} />
          </div>
        }
      />

      <Panel title={selectedExpenseCode ? `${selectedExpenseCode} · ${expenseAccounts.find((a) => a.code === selectedExpenseCode)?.name ?? ''}` : title}>
        <div className="space-y-4">
          {kind === 'profit' ? (
            <div className="flex flex-wrap items-end gap-4">
              <div className="grid min-w-[150px] gap-1.5">
                <Label>{t('common.from')}</Label>
                <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </div>
              <div className="grid min-w-[150px] gap-1.5">
                <Label>{t('common.to')}</Label>
                <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
              </div>
              <div className="grid min-w-[160px] gap-1.5">
                <Label>{t('products.category')}</Label>
                <Select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                  <option value="">{t('reports.allRecords')}</option>
                  {Array.from(new Set(products.map((p) => p.category).filter(Boolean))).sort().map((cat) => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </Select>
              </div>
              <div className="grid min-w-[180px] gap-1.5">
                <Label>{t('reports.product')}</Label>
                <Select value={productFilter} onChange={(e) => setProductFilter(e.target.value)}>
                  <option value="">{t('reports.allRecords')}</option>
                  {products
                    .filter((p) => !categoryFilter || p.category === categoryFilter)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {`${p.sku} · ${isUrdu && p.nameUr ? p.nameUr : p.name}`}
                      </option>
                    ))}
                </Select>
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" onClick={() => { setFrom(businessDate); setTo(businessDate); }}>
                  {t('common.today')}
                </Button>
                <Button type="button" onClick={() => { setFrom(businessDate); setTo(businessDate); setCategoryFilter(''); setProductFilter(''); }}>
                  {t('common.resetFilters')}
                </Button>
              </div>
            </div>
          ) : kind === 'customerList' ? (
            <div className="flex flex-wrap items-end gap-4">
              <div className="grid min-w-[200px] gap-1.5">
                <Label>{t('sale.customer')}</Label>
                <Select value={contactFilter} onChange={(e) => setContactFilter(e.target.value)}>
                  <option value="">{t('reports.allRecords')}</option>
                  {contacts.filter((c) => c.isCustomer).map((c) => (
                    <option key={c.id} value={c.id}>
                      {`${c.code} · ${isUrdu && c.nameUr ? c.nameUr : c.name}`}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="grid w-full min-w-[200px] sm:w-[250px] gap-1.5">
                <Label>{t('common.search')}</Label>
                <Input value={search} placeholder={t('common.searchPlaceholder')} onChange={(e) => setSearch(e.target.value)} />
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" onClick={() => { setContactFilter(''); setSearch(''); }}>
                  {t('common.resetFilters')}
                </Button>
              </div>
            </div>
          ) : (
            <DateRangeFilter
              from={from}
              to={to}
              search={search}
              onFromChange={setFrom}
              onToChange={setTo}
              onSearchChange={setSearch}
              onToday={() => {
                setFrom(businessDate);
                setTo(businessDate);
              }}
              onReset={() => {
                setFrom(businessDate);
                setTo(businessDate);
                setSearch('');
                setContactFilter('');
                setSaleTypeFilter('');
                setPayAccountFilter('');
                setExpenseAccountCode('');
              }}
              extraControls={
                <>
                  {kind === 'salesSummary' || kind === 'purchaseSummary' || kind === 'recovery' ? (
                    <div className="grid min-w-[185px] gap-1.5">
                      <Label>{t('common.contact')}</Label>
                      <Select value={contactFilter} onChange={(e) => setContactFilter(e.target.value)}>
                        <option value="">{t('reports.allRecords')}</option>
                        {contacts
                          .filter((c) => (kind === 'purchaseSummary' ? c.isSupplier : c.isCustomer))
                          .map((c) => (
                            <option key={c.id} value={c.id}>
                              {`${c.code} · ${isUrdu && c.nameUr ? c.nameUr : c.name}`}
                            </option>
                          ))}
                      </Select>
                    </div>
                  ) : null}
                  {kind === 'salesSummary' ? (
                    <div className="grid min-w-[135px] gap-1.5">
                      <Label>{t('sale.priceType')}</Label>
                      <Select value={saleTypeFilter} onChange={(e) => setSaleTypeFilter(e.target.value)}>
                        <option value="">{t('reports.allRecords')}</option>
                        <option value="Retail">{t('sale.retail')}</option>
                        <option value="Wholesale">{t('sale.wholesale')}</option>
                      </Select>
                    </div>
                  ) : null}
                  {kind === 'recovery' ? (
                    <div className="grid min-w-[175px] gap-1.5">
                      <Label>{t('purchase.paymentAccount')}</Label>
                      <Select value={payAccountFilter} onChange={(e) => setPayAccountFilter(e.target.value)}>
                        <option value="">{t('reports.allRecords')}</option>
                        {cashBankAccounts.map((a) => (
                          <option key={a.code} value={a.code}>
                            {`${a.code} · ${a.name}`}
                          </option>
                        ))}
                      </Select>
                    </div>
                  ) : null}
                  {kind === 'expenseDetail' && !selectedExpenseCode ? (
                    <div className="grid min-w-[185px] gap-1.5">
                      <Label>{t('payments.expenseAccount')}</Label>
                      <Select value={expenseAccountCode} onChange={(e) => setExpenseAccountCode(e.target.value)}>
                        <option value="">{t('reports.allRecords')}</option>
                        {expenseAccounts.map((a) => (
                          <option key={a.code} value={a.code}>
                            {`${a.code} · ${a.name}`}
                          </option>
                        ))}
                      </Select>
                    </div>
                  ) : null}
                </>
              }
            />
          )}

          {invalidDateRange ? (
            <div className="rounded-[6px] border border-danger/30 bg-[#fef2f2] p-3 text-[13px] font-medium text-danger">
              {t('reports.invalidDateRange')}
            </div>
          ) : loading ? (
            <div className="py-10 text-center text-[13px] text-muted">{t('common.loading')}</div>
          ) : kind === 'profit' ? (
            <div className="space-y-6">
              <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
                <table className="w-full border-collapse text-[13px]">
                  <thead>
                    <tr className="bg-table-head text-table-head-text">
                      <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('reports.statementLine')}</th>
                      <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('payments.amount')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pnlRows.map((row, idx) => (
                      <tr
                        key={idx}
                        className={`border-t border-line-soft ${row.bold ? 'bg-row-total font-semibold text-ink' : 'even:bg-row-alt'}`}
                      >
                        <td className="px-3 py-2.5">{row.label}</td>
                        <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                          <bdi dir="ltr">{formatPaisa(row.amountPaisa)}</bdi>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {prodProfReport ? (
                <div className="space-y-2">
                  <h3 className="text-[13px] font-semibold text-ink">
                    {t('reports.productProfitabilityTitle', 'Product & Category Profitability (FIFO Gross Margin)')}
                  </h3>
                  <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
                    <table className="w-full border-collapse text-[12.5px]">
                      <thead>
                        <tr className="bg-table-head text-table-head-text">
                          <th className="whitespace-nowrap px-3 py-2 text-start font-semibold">{t('reports.product')}</th>
                          <th className="whitespace-nowrap px-3 py-2 text-start font-semibold">{t('products.category')}</th>
                          <th className="num whitespace-nowrap px-3 py-2 text-end font-semibold">{t('reports.soldQty', 'Sold')}</th>
                          <th className="num whitespace-nowrap px-3 py-2 text-end font-semibold">{t('reports.returnedQty', 'Returned')}</th>
                          <th className="num whitespace-nowrap px-3 py-2 text-end font-semibold">{t('reports.netQty', 'Net Qty')}</th>
                          <th className="num whitespace-nowrap px-3 py-2 text-end font-semibold">{t('reports.netSales', 'Net Sales')}</th>
                          <th className="num whitespace-nowrap px-3 py-2 text-end font-semibold">{t('reports.fifoCogs', 'FIFO COGS')}</th>
                          <th className="num whitespace-nowrap px-3 py-2 text-end font-semibold">{t('reports.grossProfit', 'Gross Profit')}</th>
                          <th className="num whitespace-nowrap px-3 py-2 text-end font-semibold">{t('reports.grossMargin', 'Margin %')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {prodProfReport.rows.length === 0 ? (
                          <tr>
                            <td colSpan={9} className="px-3 py-4 text-center text-muted">
                              {t('common.noRecords')}
                            </td>
                          </tr>
                        ) : (
                          prodProfReport.rows.map((r) => (
                            <tr key={r.productId} className="border-t border-line-soft even:bg-row-alt">
                              <td className="px-3 py-2 font-medium">{`${r.sku} · ${isUrdu && r.nameUr ? r.nameUr : r.name}`}</td>
                              <td className="px-3 py-2 text-muted">{r.category}</td>
                              <td className="num px-3 py-2 text-end"><bdi dir="ltr">{r.soldQty}</bdi></td>
                              <td className="num px-3 py-2 text-end"><bdi dir="ltr">{r.returnedQty}</bdi></td>
                              <td className="num px-3 py-2 text-end font-medium"><bdi dir="ltr">{r.netSoldQty}</bdi></td>
                              <td className="num px-3 py-2 text-end"><bdi dir="ltr">{formatPaisa(r.netSalesPaisa)}</bdi></td>
                              <td className="num px-3 py-2 text-end"><bdi dir="ltr">{formatPaisa(r.fifoCogsPaisa)}</bdi></td>
                              <td className="num px-3 py-2 text-end font-semibold"><bdi dir="ltr">{formatPaisa(r.grossProfitPaisa)}</bdi></td>
                              <td className="num px-3 py-2 text-end">
                                <bdi dir="ltr">{r.grossMarginPct !== null ? `${r.grossMarginPct.toFixed(2)}%` : '—'}</bdi>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                      {prodProfReport.rows.length > 0 ? (
                        <tfoot>
                          <tr className="border-t border-line bg-row-total font-semibold text-ink">
                            <td colSpan={5} className="px-3 py-2">{t('common.total')}</td>
                            <td className="num px-3 py-2 text-end"><bdi dir="ltr">{formatPaisa(prodProfReport.totals.netSalesPaisa)}</bdi></td>
                            <td className="num px-3 py-2 text-end"><bdi dir="ltr">{formatPaisa(prodProfReport.totals.fifoCogsPaisa)}</bdi></td>
                            <td className="num px-3 py-2 text-end"><bdi dir="ltr">{formatPaisa(prodProfReport.totals.grossProfitPaisa)}</bdi></td>
                            <td className="num px-3 py-2 text-end">
                              <bdi dir="ltr">
                                {prodProfReport.totals.netSalesPaisa > 0
                                  ? `${((prodProfReport.totals.grossProfitPaisa / prodProfReport.totals.netSalesPaisa) * 100).toFixed(2)}%`
                                  : '—'}
                              </bdi>
                            </td>
                          </tr>
                        </tfoot>
                      ) : null}
                    </table>
                  </div>
                </div>
              ) : null}
            </div>
          ) : kind === 'salesSummary' || kind === 'purchaseSummary' ? (
            <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-table-head text-table-head-text">
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('reports.sourceInvoiceRef')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('common.date')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('common.contact')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('common.items', 'Items')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.entryType')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.invoiceTotal')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.paidThroughEnd')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-center font-semibold">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {tradeDocs.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-3 py-6 text-center text-muted">{t('common.noRecords')}</td>
                    </tr>
                  ) : (
                    tradeDocs.map(({ doc, paidThroughEndDate }) => {
                      const c = contactById.get(doc.contactId);
                      const name = c ? (isUrdu && c.nameUr ? c.nameUr : c.name) : doc.printName || t('sale.walkIn');
                      return (
                        <tr key={doc.id} className="border-t border-line-soft even:bg-row-alt hover:bg-brand-tint/50">
                          <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink"><bdi className="num-ltr">{doc.ref}</bdi></td>
                          <td className="num whitespace-nowrap px-3 py-2.5"><bdi dir="ltr">{doc.date}</bdi></td>
                          <td className="px-3 py-2.5">{name}</td>
                          <td className="px-3 py-2.5 text-muted">{('lines' in doc ? (doc as { lines?: Array<{ productName?: string }> }).lines?.map((l) => l.productName).filter(Boolean).join(', ') : '') || '—'}</td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-muted">{doc.saleType ? t(`sale.${doc.saleType.toLowerCase()}`) : t('routes.purchase')}</td>
                          <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(doc.totalPaisa)}</bdi></td>
                          <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(paidThroughEndDate)}</bdi></td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-center">
                            <Button
                              type="button"
                              size="sm"
                              onClick={() =>
                                void openTradePreview(
                                  doc.id,
                                  kind === 'salesSummary' ? 'sale' : 'purchase',
                                )
                              }
                            >
                              {t('common.view')}
                            </Button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                <tfoot>
                  <tr className="border-t border-line bg-row-total font-semibold text-ink">
                    <td colSpan={5} className="px-3 py-2.5">{t('common.total')}</td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                      <bdi dir="ltr">
                        {formatPaisa(
                          kind === 'salesSummary' && salesReport
                            ? salesReport.totals.grossSalesPaisa -
                                salesReport.totals.discountsPaisa +
                                salesReport.totals.chargesPaisa
                            : kind === 'purchaseSummary' && purchaseReport
                              ? purchaseReport.totals.netPurchasesPaisa +
                                purchaseReport.totals.returnsPaisa
                              : tradeDocs.reduce((a, x) => a + x.doc.totalPaisa, 0),
                        )}
                      </bdi>
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                      <bdi dir="ltr">
                        {formatPaisa(
                          kind === 'salesSummary' && salesReport
                            ? salesReport.totals.paidPaisa
                            : kind === 'purchaseSummary' && purchaseReport
                              ? purchaseReport.totals.paidPaisa
                              : tradeDocs.reduce((a, x) => a + x.paidThroughEndDate, 0),
                        )}
                      </bdi>
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : kind === 'recovery' ? (
            <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-table-head text-table-head-text">
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('reports.nameBusiness')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('contacts.address')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('contacts.phone')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.counterCash')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.creditRecovery')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.cashReceived')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.bankReceived')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.totalAmount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {recoveryRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-3 py-6 text-center text-muted">{t('common.noRecords')}</td>
                    </tr>
                  ) : (
                    recoveryRows.map((r) => (
                      <tr key={r.key} className="border-t border-line-soft even:bg-row-alt hover:bg-brand-tint/50">
                        <td className="px-3 py-2.5 font-medium text-ink">{r.name}</td>
                        <td className="px-3 py-2.5 text-muted">{r.address}</td>
                        <td className="whitespace-nowrap px-3 py-2.5"><bdi className="num-ltr">{r.phone}</bdi></td>
                        <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(r.counterCashPaisa)}</bdi></td>
                        <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(r.creditRecoveryPaisa)}</bdi></td>
                        <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(r.cashPaisa)}</bdi></td>
                        <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(r.bankPaisa)}</bdi></td>
                        <td className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold"><bdi dir="ltr">{formatPaisa(r.cashPaisa + r.bankPaisa)}</bdi></td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot>
                  <tr className="border-t border-line bg-row-total font-semibold text-ink">
                    <td colSpan={3} className="px-3 py-2.5">{t('common.total')}</td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                      <bdi dir="ltr">{formatPaisa(recoveryRows.reduce((a, r) => a + r.counterCashPaisa, 0))}</bdi>
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                      <bdi dir="ltr">{formatPaisa(recoveryRows.reduce((a, r) => a + r.creditRecoveryPaisa, 0))}</bdi>
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                      <bdi dir="ltr">{formatPaisa(recoveryRows.reduce((a, r) => a + r.cashPaisa, 0))}</bdi>
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                      <bdi dir="ltr">{formatPaisa(recoveryRows.reduce((a, r) => a + r.bankPaisa, 0))}</bdi>
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                      <bdi dir="ltr">{formatPaisa(recoveryRows.reduce((a, r) => a + r.cashPaisa + r.bankPaisa, 0))}</bdi>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : kind === 'expenseDetail' && !selectedExpenseCode ? (
            <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-table-head text-table-head-text">
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.accountCode')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.accountName')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.debit')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.credit')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.netExpense')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-center font-semibold">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {expenseDirectoryRows.map((r) => (
                    <tr key={r.account.code} className="border-t border-line-soft even:bg-row-alt hover:bg-brand-tint/50">
                      <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink"><bdi className="num-ltr">{r.account.code}</bdi></td>
                      <td className="px-3 py-2.5">{r.account.name}</td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(r.debitPaisa)}</bdi></td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(r.creditPaisa)}</bdi></td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold"><bdi dir="ltr">{formatPaisa(r.netPaisa)}</bdi></td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-center">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            savedDirRef.current = { from, to, search };
                            setSelectedExpenseCode(r.account.code);
                          }}
                        >
                          {t('accounts.openLedgerBtn')}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-line bg-row-total font-semibold text-ink">
                    <td colSpan={2} className="px-3 py-2.5">{t('common.total')}</td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                      <bdi dir="ltr">{formatPaisa(expenseDirectoryRows.reduce((a, r) => a + r.debitPaisa, 0))}</bdi>
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                      <bdi dir="ltr">{formatPaisa(expenseDirectoryRows.reduce((a, r) => a + r.creditPaisa, 0))}</bdi>
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                      <bdi dir="ltr">{formatPaisa(expenseDirectoryRows.reduce((a, r) => a + r.netPaisa, 0))}</bdi>
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : kind === 'expenseDetail' ? (
            <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-table-head text-table-head-text">
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.accountCode')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('common.date')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.accountName')}</th>
                    <th className="px-3 py-2.5 text-start font-semibold">{t('accounts.narration')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('purchase.paymentAccount')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.debit')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.credit')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.voucherRef')}</th>
                  </tr>
                </thead>
                <tbody>
                  {expenseLines.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-3 py-6 text-center text-muted">{t('common.noRecords')}</td>
                    </tr>
                  ) : (
                    expenseLines.map((r) => (
                      <tr key={r.id} className="border-t border-line-soft even:bg-row-alt hover:bg-brand-tint/50">
                        <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink"><bdi className="num-ltr">{r.accountCode}</bdi></td>
                        <td className="num whitespace-nowrap px-3 py-2.5"><bdi dir="ltr">{r.date}</bdi></td>
                        <td className="px-3 py-2.5">{r.accountName}</td>
                        <td className="px-3 py-2.5">{r.description}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-muted">{r.paymentAccount}</td>
                        <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(r.debitPaisa)}</bdi></td>
                        <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(r.creditPaisa)}</bdi></td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-medium"><bdi className="num-ltr">{r.ref}</bdi></td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot>
                  <tr className="border-t border-line bg-row-total font-semibold text-ink">
                    <td colSpan={5} className="px-3 py-2.5">{t('common.total')}</td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                      <bdi dir="ltr">{formatPaisa(expenseLines.reduce((a, r) => a + r.debitPaisa, 0))}</bdi>
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                      <bdi dir="ltr">{formatPaisa(expenseLines.reduce((a, r) => a + r.creditPaisa, 0))}</bdi>
                    </td>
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
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('reports.nameBusiness')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('contacts.address')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('contacts.phone')}</th>
                  </tr>
                </thead>
                <tbody>
                  {customerListRows.map((c) => (
                    <tr key={c.id} className="border-t border-line-soft even:bg-row-alt hover:bg-brand-tint/50">
                      <td className="px-3 py-2.5 font-medium text-ink">
                        <div>{isUrdu && c.nameUr ? c.nameUr : c.name}</div>
                        <div className="text-[11px] font-normal text-muted"><bdi dir="ltr">{c.code}</bdi></div>
                      </td>
                      <td className="px-3 py-2.5 text-muted">{c.address || '—'}</td>
                      <td className="whitespace-nowrap px-3 py-2.5"><bdi className="num-ltr">{c.phone || '—'}</bdi></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Panel>

      <TradeDocumentModal
        doc={previewDoc}
        contact={previewDoc?.contactId ? contactById.get(previewDoc.contactId) ?? null : null}
        accounts={accounts}
        open={Boolean(previewDoc)}
        onOpenChange={(open) => {
          if (!open) setPreviewDoc(null);
        }}
      />
    </div>
  );
}

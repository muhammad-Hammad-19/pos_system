import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  formatPaisa,
  type BalanceSheetReport,
  type TrialBalanceReport,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import type { ExportColumnDef, ReportExportPayload } from '@/lib/reportExport';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { DateRangeFilter } from '@/components/common/DateRangeFilter';
import { ReportExportBar } from '@/components/common/ReportExportBar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export interface FinancialStatementsPageProps {
  kind: 'tb' | 'bs';
}

export function FinancialStatementsPage({ kind }: FinancialStatementsPageProps) {
  const { t, i18n } = useTranslation();
  const isUrdu = i18n.language === 'ur';
  const settings = useAppStore((s) => s.settings);
  const businessDate = settings?.businessDate ?? new Date().toISOString().slice(0, 10);

  const [tbData, setTbData] = React.useState<TrialBalanceReport | null>(null);
  const [bsData, setBsData] = React.useState<BalanceSheetReport | null>(null);
  const [loading, setLoading] = React.useState(true);

  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState(businessDate);
  const [search, setSearch] = React.useState('');
  const [showDetails, setShowDetails] = React.useState(false);

  React.useEffect(() => {
    setFrom('');
    setTo(businessDate);
    setSearch('');
    setShowDetails(false);
  }, [kind, businessDate]);

  const invalidDateRange = Boolean(showDetails && from && to && from > to);

  React.useEffect(() => {
    if (invalidDateRange) return;
    let active = true;
    setLoading(true);
    const filters =
      kind === 'bs' && !showDetails
        ? { toDate: to || undefined }
        : { fromDate: from || undefined, toDate: to || undefined };
    const req =
      kind === 'tb'
        ? erpService.getTrialBalanceReport(filters).then((res) => {
            if (active && res.ok) setTbData(res.data);
          })
        : erpService.getBalanceSheetReport(filters).then((res) => {
            if (active && res.ok) setBsData(res.data);
          });
    req.finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [kind, showDetails, from, to, invalidDateRange]);

  const tbReport = React.useMemo<TrialBalanceReport>(() => {
    const raw: TrialBalanceReport = tbData ?? {
      rows: [],
      totals: {
        openingDrPaisa: 0,
        openingCrPaisa: 0,
        periodDrPaisa: 0,
        periodCrPaisa: 0,
        closingDrPaisa: 0,
        closingCrPaisa: 0,
      },
      isBalanced: true,
    };
    const q = search.trim().toLowerCase();
    if (!q) return raw;
    const rows = raw.rows.filter((r) => `${r.code} ${r.name} ${r.subGroup}`.toLowerCase().includes(q));
    const totals = rows.reduce(
      (acc, r) => ({
        openingDrPaisa: acc.openingDrPaisa + r.openingDrPaisa,
        openingCrPaisa: acc.openingCrPaisa + r.openingCrPaisa,
        periodDrPaisa: acc.periodDrPaisa + r.periodDrPaisa,
        periodCrPaisa: acc.periodCrPaisa + r.periodCrPaisa,
        closingDrPaisa: acc.closingDrPaisa + r.closingDrPaisa,
        closingCrPaisa: acc.closingCrPaisa + r.closingCrPaisa,
      }),
      {
        openingDrPaisa: 0,
        openingCrPaisa: 0,
        periodDrPaisa: 0,
        periodCrPaisa: 0,
        closingDrPaisa: 0,
        closingCrPaisa: 0,
      },
    );
    return {
      rows,
      totals,
      isBalanced:
        totals.openingDrPaisa === totals.openingCrPaisa &&
        totals.periodDrPaisa === totals.periodCrPaisa &&
        totals.closingDrPaisa === totals.closingCrPaisa,
    };
  }, [tbData, search]);

  const bsReport = React.useMemo<BalanceSheetReport>(
    () =>
      bsData ?? {
        assets: { type: 'Asset', groups: [], totalPaisa: 0 },
        liabilities: { type: 'Liability', groups: [], totalPaisa: 0 },
        equity: { type: 'Equity', groups: [], totalPaisa: 0 },
        priorProfitPaisa: 0,
        periodProfitPaisa: 0,
        netProfitPaisa: 0,
        totalAssetsPaisa: 0,
        totalLiabilitiesPaisa: 0,
        totalEquityIncludingProfitPaisa: 0,
        totalLiabilitiesAndEquityPaisa: 0,
        balanceDifferencePaisa: 0,
        isBalanced: true,
      },
    [bsData],
  );

  const summarySections = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    const filterGroups = (sec: BalanceSheetReport['assets']) =>
      sec.groups
        .map((grp) => ({
          ...grp,
          rows: grp.rows.filter((r) => {
            const matchesSearch =
              !q || `${r.code} ${r.name} ${grp.subGroup}`.toLowerCase().includes(q);
            return matchesSearch && r.netBalancePaisa !== 0;
          }),
        }))
        .filter((grp) => grp.rows.length > 0);

    return {
      assetGroups: filterGroups(bsReport.assets),
      liabilityGroups: filterGroups(bsReport.liabilities),
      equityGroups: filterGroups(bsReport.equity),
    };
  }, [bsReport, search]);

  const title = kind === 'tb' ? t('routes.tb') : t('routes.bs');
  const subtitle = kind === 'tb' ? t('routeSummaries.tb') : t('routeSummaries.bs');
  const asOfLabel = `${t('reports.asOf')} ${to || businessDate}`;

  function buildExportPayload(): ReportExportPayload {
    const businessName = settings?.businessName ?? 'iSysware ERP';
    const periodLabel =
      kind === 'bs' && !showDetails
        ? asOfLabel
        : `${from || t('reports.allHistory')} — ${to || businessDate}`;
    if (kind === 'tb') {
      const cols: ExportColumnDef[] = [
        { label: t('accounts.accountCode'), kind: 'text' },
        { label: t('accounts.accountName'), kind: 'text' },
        { label: t('accounts.openingDr'), kind: 'currency', align: 'right' },
        { label: t('accounts.openingCr'), kind: 'currency', align: 'right' },
        { label: t('accounts.periodDr'), kind: 'currency', align: 'right' },
        { label: t('accounts.periodCr'), kind: 'currency', align: 'right' },
        { label: t('accounts.closingDr'), kind: 'currency', align: 'right' },
        { label: t('accounts.closingCr'), kind: 'currency', align: 'right' },
      ];
      return {
        title,
        businessName,
        periodLabel,
        filterSummary: search || t('reports.allRecords'),
        isRtl: isUrdu,
        filenameBase: 'Trial_Balance',
        sections: [
          {
            columns: cols,
            rows: tbReport.rows.map((r) => [
              { text: r.code },
              { text: r.name },
              { text: formatPaisa(r.openingDrPaisa), numeric: r.openingDrPaisa / 100 },
              { text: formatPaisa(r.openingCrPaisa), numeric: r.openingCrPaisa / 100 },
              { text: formatPaisa(r.periodDrPaisa), numeric: r.periodDrPaisa / 100 },
              { text: formatPaisa(r.periodCrPaisa), numeric: r.periodCrPaisa / 100 },
              { text: formatPaisa(r.closingDrPaisa), numeric: r.closingDrPaisa / 100 },
              { text: formatPaisa(r.closingCrPaisa), numeric: r.closingCrPaisa / 100 },
            ]),
            totals: [
              { text: t('common.total') },
              { text: '' },
              { text: formatPaisa(tbReport.totals.openingDrPaisa), numeric: tbReport.totals.openingDrPaisa / 100 },
              { text: formatPaisa(tbReport.totals.openingCrPaisa), numeric: tbReport.totals.openingCrPaisa / 100 },
              { text: formatPaisa(tbReport.totals.periodDrPaisa), numeric: tbReport.totals.periodDrPaisa / 100 },
              { text: formatPaisa(tbReport.totals.periodCrPaisa), numeric: tbReport.totals.periodCrPaisa / 100 },
              { text: formatPaisa(tbReport.totals.closingDrPaisa), numeric: tbReport.totals.closingDrPaisa / 100 },
              { text: formatPaisa(tbReport.totals.closingCrPaisa), numeric: tbReport.totals.closingCrPaisa / 100 },
            ],
          },
        ],
      };
    }

    if (!showDetails) {
      const cols: ExportColumnDef[] = [
        { label: t('accounts.accountName'), kind: 'text' },
        { label: t('accounts.closingBalance'), kind: 'currency', align: 'right' },
      ];
      const rows: Array<Array<{ text: string; numeric?: number }>> = [];

      rows.push([{ text: t('accounts.groupAsset').toUpperCase() }, { text: '' }]);
      for (const grp of summarySections.assetGroups) {
        rows.push([{ text: grp.subGroup }, { text: '' }]);
        for (const r of grp.rows) {
          rows.push([
            { text: r.name },
            { text: formatPaisa(r.netBalancePaisa), numeric: r.netBalancePaisa / 100 },
          ]);
        }
        rows.push([
          { text: `${t('common.total')} · ${grp.subGroup}` },
          { text: formatPaisa(grp.netSubtotalPaisa), numeric: grp.netSubtotalPaisa / 100 },
        ]);
      }
      rows.push([
        { text: t('accounts.totalAssets') },
        { text: formatPaisa(bsReport.totalAssetsPaisa), numeric: bsReport.totalAssetsPaisa / 100 },
      ]);

      rows.push([{ text: t('accounts.groupLiability').toUpperCase() }, { text: '' }]);
      for (const grp of summarySections.liabilityGroups) {
        rows.push([{ text: grp.subGroup }, { text: '' }]);
        for (const r of grp.rows) {
          rows.push([
            { text: r.name },
            { text: formatPaisa(r.netBalancePaisa), numeric: r.netBalancePaisa / 100 },
          ]);
        }
        rows.push([
          { text: `${t('common.total')} · ${grp.subGroup}` },
          { text: formatPaisa(grp.netSubtotalPaisa), numeric: grp.netSubtotalPaisa / 100 },
        ]);
      }
      rows.push([
        { text: t('accounts.totalLiabilities') },
        {
          text: formatPaisa(bsReport.totalLiabilitiesPaisa),
          numeric: bsReport.totalLiabilitiesPaisa / 100,
        },
      ]);

      rows.push([{ text: t('accounts.capitalOwnerEquity').toUpperCase() }, { text: '' }]);
      for (const grp of summarySections.equityGroups) {
        for (const r of grp.rows) {
          rows.push([
            { text: r.name },
            { text: formatPaisa(r.netBalancePaisa), numeric: r.netBalancePaisa / 100 },
          ]);
        }
      }
      rows.push([
        { text: t('accounts.netProfitLoss') },
        { text: formatPaisa(bsReport.netProfitPaisa), numeric: bsReport.netProfitPaisa / 100 },
      ]);
      rows.push([
        { text: t('accounts.totalEquity') },
        {
          text: formatPaisa(bsReport.totalEquityIncludingProfitPaisa),
          numeric: bsReport.totalEquityIncludingProfitPaisa / 100,
        },
      ]);

      rows.push([
        { text: t('accounts.totalLiabilitiesEquity') },
        {
          text: formatPaisa(bsReport.totalLiabilitiesAndEquityPaisa),
          numeric: bsReport.totalLiabilitiesAndEquityPaisa / 100,
        },
      ]);
      rows.push([
        { text: t('accounts.balanceDifference') },
        {
          text: formatPaisa(bsReport.balanceDifferencePaisa),
          numeric: bsReport.balanceDifferencePaisa / 100,
        },
      ]);

      return {
        title,
        businessName,
        periodLabel,
        filterSummary: search || t('reports.allRecords'),
        isRtl: isUrdu,
        filenameBase: 'Balance_Sheet_Summary',
        sections: [{ columns: cols, rows }],
      };
    }

    const q = search.trim().toLowerCase();
    const cols: ExportColumnDef[] = [
      { label: t('accounts.accountCode'), kind: 'text' },
      { label: t('accounts.accountName'), kind: 'text' },
      { label: t('accounts.previousDr'), kind: 'currency', align: 'right' },
      { label: t('accounts.previousCr'), kind: 'currency', align: 'right' },
      { label: t('accounts.currentDr'), kind: 'currency', align: 'right' },
      { label: t('accounts.currentCr'), kind: 'currency', align: 'right' },
      { label: t('accounts.currentBalance'), kind: 'currency', align: 'right' },
      { label: t('accounts.netBalance'), kind: 'currency', align: 'right' },
    ];
    const bsRows: Array<Array<{ text: string; numeric?: number }>> = [];
    for (const sec of [bsReport.assets, bsReport.liabilities, bsReport.equity]) {
      const secLabel =
        sec.type === 'Asset'
          ? t('accounts.groupAsset')
          : sec.type === 'Liability'
            ? t('accounts.groupLiability')
            : t('accounts.capitalOwnerEquity');
      bsRows.push([
        { text: '' },
        { text: secLabel },
        { text: '' },
        { text: '' },
        { text: '' },
        { text: '' },
        { text: '' },
        { text: '' },
      ]);
      for (const grp of sec.groups) {
        const filteredRows = grp.rows.filter(
          (r) => !q || `${r.code} ${r.name} ${grp.subGroup}`.toLowerCase().includes(q),
        );
        if (filteredRows.length === 0) continue;
        bsRows.push([
          { text: '' },
          { text: grp.subGroup },
          { text: '' },
          { text: '' },
          { text: '' },
          { text: '' },
          { text: '' },
          { text: '' },
        ]);
        for (const r of filteredRows) {
          bsRows.push([
            { text: r.code },
            { text: r.name },
            { text: formatPaisa(r.previousDrPaisa), numeric: r.previousDrPaisa / 100 },
            { text: formatPaisa(r.previousCrPaisa), numeric: r.previousCrPaisa / 100 },
            { text: formatPaisa(r.currentDrPaisa), numeric: r.currentDrPaisa / 100 },
            { text: formatPaisa(r.currentCrPaisa), numeric: r.currentCrPaisa / 100 },
            { text: formatPaisa(r.currentBalancePaisa), numeric: r.currentBalancePaisa / 100 },
            { text: formatPaisa(r.netBalancePaisa), numeric: r.netBalancePaisa / 100 },
          ]);
        }
        bsRows.push([
          { text: '' },
          { text: `${t('common.total')} · ${grp.subGroup}` },
          { text: '' },
          { text: '' },
          { text: '' },
          { text: '' },
          { text: formatPaisa(grp.currentSubtotalPaisa), numeric: grp.currentSubtotalPaisa / 100 },
          { text: formatPaisa(grp.netSubtotalPaisa), numeric: grp.netSubtotalPaisa / 100 },
        ]);
      }
      bsRows.push([
        { text: '' },
        { text: `${t('common.total')} · ${secLabel}` },
        { text: '' },
        { text: '' },
        { text: '' },
        { text: '' },
        { text: '' },
        { text: formatPaisa(sec.totalPaisa), numeric: sec.totalPaisa / 100 },
      ]);
    }
    bsRows.push(
      [
        { text: '' },
        { text: t('accounts.netProfitLoss') },
        {
          text: formatPaisa(Math.max(-bsReport.priorProfitPaisa, 0)),
          numeric: Math.max(-bsReport.priorProfitPaisa, 0) / 100,
        },
        {
          text: formatPaisa(Math.max(bsReport.priorProfitPaisa, 0)),
          numeric: Math.max(bsReport.priorProfitPaisa, 0) / 100,
        },
        { text: '' },
        { text: '' },
        { text: formatPaisa(bsReport.periodProfitPaisa), numeric: bsReport.periodProfitPaisa / 100 },
        { text: formatPaisa(bsReport.netProfitPaisa), numeric: bsReport.netProfitPaisa / 100 },
      ],
      [
        { text: '' },
        { text: t('accounts.totalLiabilitiesEquity') },
        { text: '' },
        { text: '' },
        { text: '' },
        { text: '' },
        { text: '' },
        {
          text: formatPaisa(bsReport.totalLiabilitiesAndEquityPaisa),
          numeric: bsReport.totalLiabilitiesAndEquityPaisa / 100,
        },
      ],
      [
        { text: '' },
        { text: t('accounts.balanceCheck') },
        { text: '' },
        { text: '' },
        { text: '' },
        { text: '' },
        { text: '' },
        {
          text: formatPaisa(bsReport.balanceDifferencePaisa),
          numeric: bsReport.balanceDifferencePaisa / 100,
        },
      ],
    );

    return {
      title,
      businessName,
      periodLabel,
      filterSummary: search || t('reports.allRecords'),
      isRtl: isUrdu,
      filenameBase: 'Balance_Sheet_Detailed',
      sections: [{ columns: cols, rows: bsRows }],
    };
  }

  const qDetailed = search.trim().toLowerCase();

  return (
    <div>
      <PageHeader
        title={title}
        subtitle={subtitle}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {kind === 'tb' ? (
              <Badge variant={tbReport.isBalanced ? 'paid' : 'danger'}>
                {tbReport.isBalanced ? t('accounts.balancedEquation') : t('accounts.unbalanced')}
              </Badge>
            ) : (
              <>
                <Badge variant={bsReport.isBalanced ? 'paid' : 'danger'}>
                  {bsReport.isBalanced ? t('accounts.balancedEquation') : t('accounts.notBalanced')}
                </Badge>
                <Button type="button" size="sm" onClick={() => setShowDetails((v) => !v)}>
                  {showDetails ? t('accounts.summaryView') : t('accounts.showDetails')}
                </Button>
              </>
            )}
            <ReportExportBar buildPayload={buildExportPayload} disabled={invalidDateRange} />
          </div>
        }
      />

      <Panel title={title}>
        <div className="space-y-4">
          <DateRangeFilter
            from={from}
            to={to}
            search={search}
            asOfOnly={kind === 'bs' && !showDetails}
            onFromChange={setFrom}
            onToChange={setTo}
            onSearchChange={setSearch}
            onToday={() => {
              setFrom(businessDate);
              setTo(businessDate);
            }}
            onReset={() => {
              setFrom('');
              setTo(businessDate);
              setSearch('');
            }}
          />

          {invalidDateRange ? (
            <div className="rounded-[6px] border border-danger/30 bg-[#fef2f2] p-3 text-[13px] font-medium text-danger">
              {t('reports.invalidDateRange')}
            </div>
          ) : loading ? (
            <div className="py-10 text-center text-[13px] text-muted">{t('common.loading')}</div>
          ) : kind === 'tb' ? (
            <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-table-head text-table-head-text">
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.accountCode')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.accountName')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.openingDr')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.openingCr')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.periodDr')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.periodCr')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.closingDr')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.closingCr')}</th>
                  </tr>
                </thead>
                <tbody>
                  {tbReport.rows.map((r) => (
                    <tr key={r.code} className="border-t border-line-soft even:bg-row-alt hover:bg-brand-tint/50">
                      <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink">
                        <bdi className="num-ltr">{r.code}</bdi>
                      </td>
                      <td className="px-3 py-2.5">{r.name}</td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(r.openingDrPaisa)}</bdi></td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(r.openingCrPaisa)}</bdi></td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(r.periodDrPaisa)}</bdi></td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(r.periodCrPaisa)}</bdi></td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end font-medium"><bdi dir="ltr">{formatPaisa(r.closingDrPaisa)}</bdi></td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end font-medium"><bdi dir="ltr">{formatPaisa(r.closingCrPaisa)}</bdi></td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-line bg-row-total font-semibold text-ink">
                    <td colSpan={2} className="px-3 py-2.5">{t('common.total')}</td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(tbReport.totals.openingDrPaisa)}</bdi></td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(tbReport.totals.openingCrPaisa)}</bdi></td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(tbReport.totals.periodDrPaisa)}</bdi></td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(tbReport.totals.periodCrPaisa)}</bdi></td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(tbReport.totals.closingDrPaisa)}</bdi></td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(tbReport.totals.closingCrPaisa)}</bdi></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : !showDetails ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-line bg-brand-tint px-3.5 py-2 text-[12.5px]">
                <span className="font-medium text-ink">{asOfLabel}</span>
                <span className="font-semibold text-table-head-text">
                  {bsReport.isBalanced ? t('accounts.balancedEquation') : t('accounts.notBalanced')}
                </span>
              </div>

              <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
                <table className="w-full border-collapse text-[13px]">
                  <thead>
                    <tr className="bg-table-head text-table-head-text">
                      <th className="px-4 py-2.5 text-start font-semibold">{t('accounts.accountName')}</th>
                      <th className="num whitespace-nowrap px-4 py-2.5 text-end font-semibold">{t('accounts.closingBalance')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {/* ASSETS */}
                    <tr className="border-t border-line bg-brand-soft font-semibold text-table-head-text">
                      <td colSpan={2} className="px-4 py-2.5 uppercase">{t('accounts.groupAsset')}</td>
                    </tr>
                    {summarySections.assetGroups.map((grp) => (
                      <React.Fragment key={`asset-${grp.subGroup}`}>
                        <tr className="border-t border-line-soft bg-brand-tint font-semibold text-brand-hover">
                          <td colSpan={2} className="px-4 py-2">{grp.subGroup}</td>
                        </tr>
                        {grp.rows.map((r) => (
                          <tr key={r.code} className="border-t border-line-soft even:bg-row-alt">
                            <td className="px-6 py-2.5 text-ink">{r.name}</td>
                            <td
                              className={`num whitespace-nowrap px-4 py-2.5 text-end font-medium ${
                                r.netBalancePaisa < 0 ? 'text-danger' : 'text-ink'
                              }`}
                            >
                              <bdi dir="ltr">{formatPaisa(r.netBalancePaisa)}</bdi>
                            </td>
                          </tr>
                        ))}
                        <tr className="border-t border-line-soft bg-row-alt font-semibold text-ink">
                          <td className="px-4 py-2">{t('common.total')} · {grp.subGroup}</td>
                          <td className="num whitespace-nowrap px-4 py-2 text-end">
                            <bdi dir="ltr">{formatPaisa(grp.netSubtotalPaisa)}</bdi>
                          </td>
                        </tr>
                      </React.Fragment>
                    ))}
                    <tr className="border-t border-line bg-row-total font-semibold text-ink">
                      <td className="px-4 py-2.5">{t('accounts.totalAssets')}</td>
                      <td className="num whitespace-nowrap px-4 py-2.5 text-end">
                        <bdi dir="ltr">{formatPaisa(bsReport.totalAssetsPaisa)}</bdi>
                      </td>
                    </tr>

                    {/* LIABILITIES */}
                    <tr className="border-t border-line bg-brand-soft font-semibold text-table-head-text">
                      <td colSpan={2} className="px-4 py-2.5 uppercase">{t('accounts.groupLiability')}</td>
                    </tr>
                    {summarySections.liabilityGroups.map((grp) => (
                      <React.Fragment key={`liab-${grp.subGroup}`}>
                        <tr className="border-t border-line-soft bg-brand-tint font-semibold text-brand-hover">
                          <td colSpan={2} className="px-4 py-2">{grp.subGroup}</td>
                        </tr>
                        {grp.rows.map((r) => (
                          <tr key={r.code} className="border-t border-line-soft even:bg-row-alt">
                            <td className="px-6 py-2.5 text-ink">{r.name}</td>
                            <td className="num whitespace-nowrap px-4 py-2.5 text-end font-medium text-ink">
                              <bdi dir="ltr">{formatPaisa(r.netBalancePaisa)}</bdi>
                            </td>
                          </tr>
                        ))}
                        <tr className="border-t border-line-soft bg-row-alt font-semibold text-ink">
                          <td className="px-4 py-2">{t('common.total')} · {grp.subGroup}</td>
                          <td className="num whitespace-nowrap px-4 py-2 text-end">
                            <bdi dir="ltr">{formatPaisa(grp.netSubtotalPaisa)}</bdi>
                          </td>
                        </tr>
                      </React.Fragment>
                    ))}
                    <tr className="border-t border-line bg-row-total font-semibold text-ink">
                      <td className="px-4 py-2.5">{t('accounts.totalLiabilities')}</td>
                      <td className="num whitespace-nowrap px-4 py-2.5 text-end">
                        <bdi dir="ltr">{formatPaisa(bsReport.totalLiabilitiesPaisa)}</bdi>
                      </td>
                    </tr>

                    {/* OWNER EQUITY */}
                    <tr className="border-t border-line bg-brand-soft font-semibold text-table-head-text">
                      <td colSpan={2} className="px-4 py-2.5 uppercase">{t('accounts.capitalOwnerEquity')}</td>
                    </tr>
                    {summarySections.equityGroups.map((grp) =>
                      grp.rows.map((r) => (
                        <tr key={r.code} className="border-t border-line-soft even:bg-row-alt">
                          <td className="px-6 py-2.5 text-ink">{r.name}</td>
                          <td className="num whitespace-nowrap px-4 py-2.5 text-end font-medium text-ink">
                            <bdi dir="ltr">{formatPaisa(r.netBalancePaisa)}</bdi>
                          </td>
                        </tr>
                      )),
                    )}
                    <tr className="border-t border-line-soft">
                      <td className="px-6 py-2.5 font-medium text-ink">{t('accounts.netProfitLoss')}</td>
                      <td className="num whitespace-nowrap px-4 py-2.5 text-end font-semibold text-ink">
                        <bdi dir="ltr">{formatPaisa(bsReport.netProfitPaisa)}</bdi>
                      </td>
                    </tr>
                    <tr className="border-t border-line bg-row-total font-semibold text-ink">
                      <td className="px-4 py-2.5">{t('accounts.totalEquity')}</td>
                      <td className="num whitespace-nowrap px-4 py-2.5 text-end">
                        <bdi dir="ltr">{formatPaisa(bsReport.totalEquityIncludingProfitPaisa)}</bdi>
                      </td>
                    </tr>

                    {/* TOTALS & EQUATION CHECK */}
                    <tr className="border-t-2 border-line bg-row-total font-semibold text-navy">
                      <td className="px-4 py-2.5">{t('accounts.totalLiabilitiesEquity')}</td>
                      <td className="num whitespace-nowrap px-4 py-2.5 text-end">
                        <bdi dir="ltr">{formatPaisa(bsReport.totalLiabilitiesAndEquityPaisa)}</bdi>
                      </td>
                    </tr>
                    <tr className="border-t border-line bg-brand-soft font-semibold text-table-head-text">
                      <td className="px-4 py-2.5">{t('accounts.balanceDifference')}</td>
                      <td className="num whitespace-nowrap px-4 py-2.5 text-end">
                        <bdi dir="ltr">{formatPaisa(bsReport.balanceDifferencePaisa)}</bdi>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-table-head text-table-head-text">
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.accountCode')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.accountName')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.previousDr')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.previousCr')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.currentDr')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.currentCr')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.currentBalance')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.netBalance')}</th>
                  </tr>
                </thead>
                <tbody>
                  {[bsReport.assets, bsReport.liabilities, bsReport.equity].map((sec) => {
                    const secTitle =
                      sec.type === 'Asset'
                        ? t('accounts.groupAsset')
                        : sec.type === 'Liability'
                          ? t('accounts.groupLiability')
                          : t('accounts.capitalOwnerEquity');
                    return (
                      <React.Fragment key={sec.type}>
                        <tr className="border-t border-line bg-brand-soft font-semibold text-table-head-text">
                          <td colSpan={8} className="px-3 py-2.5">{secTitle}</td>
                        </tr>
                        {sec.groups.map((grp) => {
                          const filteredRows = grp.rows.filter(
                            (r) =>
                              !qDetailed ||
                              `${r.code} ${r.name} ${grp.subGroup}`.toLowerCase().includes(qDetailed),
                          );
                          if (filteredRows.length === 0) return null;
                          return (
                            <React.Fragment key={grp.subGroup}>
                              <tr className="border-t border-line-soft bg-brand-tint font-semibold text-brand-hover">
                                <td colSpan={8} className="px-3 py-2">{grp.subGroup}</td>
                              </tr>
                              {filteredRows.map((r) => (
                                <tr key={r.code} className="border-t border-line-soft">
                                  <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink">
                                    <bdi className="num-ltr">{r.code}</bdi>
                                  </td>
                                  <td className="px-3 py-2.5">{r.name}</td>
                                  <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(r.previousDrPaisa)}</bdi></td>
                                  <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(r.previousCrPaisa)}</bdi></td>
                                  <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(r.currentDrPaisa)}</bdi></td>
                                  <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(r.currentCrPaisa)}</bdi></td>
                                  <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(r.currentBalancePaisa)}</bdi></td>
                                  <td className="num whitespace-nowrap px-3 py-2.5 text-end font-medium"><bdi dir="ltr">{formatPaisa(r.netBalancePaisa)}</bdi></td>
                                </tr>
                              ))}
                              <tr className="border-t border-line-soft bg-row-alt font-semibold text-ink">
                                <td colSpan={6} className="px-3 py-2.5">{t('common.total')} · {grp.subGroup}</td>
                                <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(grp.currentSubtotalPaisa)}</bdi></td>
                                <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(grp.netSubtotalPaisa)}</bdi></td>
                              </tr>
                            </React.Fragment>
                          );
                        })}
                        <tr className="border-t border-line bg-row-total font-semibold text-ink">
                          <td colSpan={7} className="px-3 py-2.5">{t('common.total')} · {secTitle}</td>
                          <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(sec.totalPaisa)}</bdi></td>
                        </tr>
                      </React.Fragment>
                    );
                  })}

                  <tr className="border-t border-line">
                    <td className="px-3 py-2.5" />
                    <td className="px-3 py-2.5 font-medium text-ink">{t('accounts.netProfitLoss')}</td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(Math.max(-bsReport.priorProfitPaisa, 0))}</bdi></td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(Math.max(bsReport.priorProfitPaisa, 0))}</bdi></td>
                    <td className="px-3 py-2.5" />
                    <td className="px-3 py-2.5" />
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(bsReport.periodProfitPaisa)}</bdi></td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold"><bdi dir="ltr">{formatPaisa(bsReport.netProfitPaisa)}</bdi></td>
                  </tr>
                  <tr className="border-t border-line bg-row-total font-semibold text-ink">
                    <td colSpan={7} className="px-3 py-2.5">{t('accounts.totalLiabilitiesEquity')}</td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(bsReport.totalLiabilitiesAndEquityPaisa)}</bdi></td>
                  </tr>
                  <tr className="border-t border-line bg-brand-soft font-semibold text-table-head-text">
                    <td colSpan={7} className="px-3 py-2.5">{t('accounts.balanceCheck')}</td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(bsReport.balanceDifferencePaisa)}</bdi></td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Panel>
    </div>
  );
}

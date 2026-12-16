import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  formatPaisa,
  type ContactBalancesReport,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import {
  formatPositionPaisa,
  getPositionParts,
  type ExportColumnDef,
  type ReportExportPayload,
} from '@/lib/reportExport';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { DateRangeFilter } from '@/components/common/DateRangeFilter';
import { ReportExportBar } from '@/components/common/ReportExportBar';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

export interface BalancesReportPageProps {
  kind: 'customer' | 'supplier' | 'party';
}

export function BalancesReportPage({ kind }: BalancesReportPageProps) {
  const { t, i18n } = useTranslation();
  const isUrdu = i18n.language === 'ur';
  const settings = useAppStore((s) => s.settings);
  const businessDate = settings?.businessDate ?? new Date().toISOString().slice(0, 10);

  const [report, setReport] = React.useState<ContactBalancesReport | null>(null);
  const [loading, setLoading] = React.useState(true);

  const [asOfDate, setAsOfDate] = React.useState(businessDate);
  const [search, setSearch] = React.useState('');
  const [contactId, setContactId] = React.useState('');

  React.useEffect(() => {
    setAsOfDate(businessDate);
    setSearch('');
    setContactId('');
  }, [kind, businessDate]);

  const roleScope = kind === 'customer' ? 'client' : kind === 'supplier' ? 'supplier' : 'party';

  React.useEffect(() => {
    let active = true;
    setLoading(true);
    erpService
      .getContactBalancesReport({
        roleScope,
        asOfDate: asOfDate || undefined,
        search: search.trim() || undefined,
      })
      .then((res) => {
        if (active && res.ok) setReport(res.data);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [roleScope, asOfDate, search]);

  const posLabels = React.useMemo(
    () => ({
      receivable: t('reports.receivable'),
      payable: t('reports.payable'),
      balanced: t('reports.balanced'),
    }),
    [t],
  );

  const eligibleContacts = React.useMemo(
    () =>
      (report?.rows ?? []).map((r) => ({
        id: r.contactId,
        code: r.code,
        name: r.name,
        nameUr: r.nameUr ?? '',
        phone: r.phone,
        address: r.address ?? '',
      })),
    [report],
  );

  const rows = React.useMemo(() => {
    const base = report?.rows ?? [];
    return base
      .filter((r) => !contactId || r.contactId === contactId)
      .map((r) => ({
        contact: {
          id: r.contactId,
          code: r.code,
          name: r.name,
          nameUr: r.nameUr ?? '',
          phone: r.phone,
          address: r.address ?? '',
        },
        receivablePaisa: r.receivablePaisa,
        payablePaisa: r.payablePaisa,
        netPositionPaisa: r.receivablePaisa - r.payablePaisa,
      }));
  }, [report, contactId]);

  const totals = React.useMemo(
    () =>
      rows.reduce(
        (acc, r) => ({
          receivablePaisa: acc.receivablePaisa + r.receivablePaisa,
          payablePaisa: acc.payablePaisa + r.payablePaisa,
          netPositionPaisa: acc.netPositionPaisa + r.netPositionPaisa,
        }),
        { receivablePaisa: 0, payablePaisa: 0, netPositionPaisa: 0 },
      ),
    [rows],
  );

  const routeKey =
    kind === 'customer'
      ? 'customerBalances24'
      : kind === 'supplier'
        ? 'supplierBalances24'
        : 'partyBalances24';
  const title = t(`routes.${routeKey}`);

  function buildExportPayload(): ReportExportPayload {
    const cols: ExportColumnDef[] = [
      { label: t('reports.nameBusiness'), kind: 'text' },
      { label: t('contacts.address'), kind: 'text' },
      { label: t('contacts.phone'), kind: 'text' },
      { label: t('reports.receivable'), kind: 'currency', align: 'right' },
      { label: t('reports.payable'), kind: 'currency', align: 'right' },
      { label: t('reports.outstandingBalance'), kind: 'text', align: 'right' },
    ];
    return {
      title,
      businessName: settings?.businessName ?? 'iSysware ERP',
      periodLabel: `${t('reports.asOf')} ${asOfDate || businessDate}`,
      filterSummary: [contactId ? eligibleContacts.find((c) => c.id === contactId)?.name : '', search]
        .filter(Boolean)
        .join(' | ') || t('reports.allRecords'),
      filenameBase: title.replace(/\s+/g, '_'),
      sections: [
        {
          columns: cols,
          rows: rows.map((r) => [
            { text: `${r.contact.code} · ${isUrdu && r.contact.nameUr ? r.contact.nameUr : r.contact.name}` },
            { text: r.contact.address || '—' },
            { text: r.contact.phone || '—' },
            { text: formatPaisa(r.receivablePaisa), numeric: r.receivablePaisa / 100 },
            { text: formatPaisa(r.payablePaisa), numeric: r.payablePaisa / 100 },
            { text: formatPositionPaisa(r.netPositionPaisa, posLabels) },
          ]),
          totals: [
            { text: t('common.total') },
            { text: '' },
            { text: '' },
            { text: formatPaisa(totals.receivablePaisa), numeric: totals.receivablePaisa / 100 },
            { text: formatPaisa(totals.payablePaisa), numeric: totals.payablePaisa / 100 },
            { text: formatPositionPaisa(totals.netPositionPaisa, posLabels) },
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
          kind === 'party' ? t('reports.partyBalancesSubtitle') : t('reports.sideBalancesSubtitle')
        }
        actions={<ReportExportBar buildPayload={buildExportPayload} />}
      />

      <Panel title={title}>
        <div className="space-y-4">
          <DateRangeFilter
            from={asOfDate}
            to={asOfDate}
            search={search}
            asOfOnly
            onFromChange={setAsOfDate}
            onToChange={setAsOfDate}
            onSearchChange={setSearch}
            onToday={() => setAsOfDate(businessDate)}
            onReset={() => {
              setAsOfDate(businessDate);
              setSearch('');
              setContactId('');
            }}
            extraControls={
              <div className="grid min-w-[200px] gap-1.5">
                <Label>{t('common.contact')}</Label>
                <Select value={contactId} onChange={(e) => setContactId(e.target.value)}>
                  <option value="">{t('reports.allRecords')}</option>
                  {eligibleContacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {`${c.code} · ${isUrdu && c.nameUr ? c.nameUr : c.name}`}
                    </option>
                  ))}
                </Select>
              </div>
            }
          />

          {loading ? (
            <div className="py-10 text-center text-[13px] text-muted">{t('common.loading')}</div>
          ) : (
            <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-table-head text-table-head-text">
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('reports.nameBusiness')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('contacts.address')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('contacts.phone')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.receivable')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.payable')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.outstandingBalance')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-muted">
                        {t('common.noRecords')}
                      </td>
                    </tr>
                  ) : (
                    rows.map((r) => {
                      const posParts = getPositionParts(r.netPositionPaisa, posLabels);
                      return (
                        <tr
                          key={r.contact.id}
                          className="border-t border-line-soft even:bg-row-alt hover:bg-brand-tint/50"
                        >
                          <td className="px-3 py-2.5 align-middle font-medium text-ink">
                            <div>{isUrdu && r.contact.nameUr ? r.contact.nameUr : r.contact.name}</div>
                            <div className="text-[11px] font-normal text-muted">
                              <bdi dir="ltr">{r.contact.code}</bdi>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 align-middle text-muted">{r.contact.address || '—'}</td>
                          <td className="whitespace-nowrap px-3 py-2.5 align-middle">
                            <bdi className="num-ltr">{r.contact.phone || '—'}</bdi>
                          </td>
                          <td className="num whitespace-nowrap px-3 py-2.5 text-end align-middle">
                            <bdi dir="ltr">{formatPaisa(r.receivablePaisa)}</bdi>
                          </td>
                          <td className="num whitespace-nowrap px-3 py-2.5 text-end align-middle">
                            <bdi dir="ltr">{formatPaisa(r.payablePaisa)}</bdi>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-end align-middle font-semibold">
                            <span className="inline-flex items-baseline justify-end gap-1.5">
                              <bdi className="num-ltr">{posParts.amountText}</bdi>
                              <span className="text-[11px] font-medium text-muted">
                                {posParts.statusLabel}
                              </span>
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                <tfoot>
                  {(() => {
                    const totParts = getPositionParts(totals.netPositionPaisa, posLabels);
                    return (
                      <tr className="border-t border-line bg-row-total font-semibold text-ink">
                        <td colSpan={3} className="px-3 py-2.5">{t('common.total')}</td>
                        <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                          <bdi dir="ltr">{formatPaisa(totals.receivablePaisa)}</bdi>
                        </td>
                        <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                          <bdi dir="ltr">{formatPaisa(totals.payablePaisa)}</bdi>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-end">
                          <span className="inline-flex items-baseline justify-end gap-1.5">
                            <bdi className="num-ltr">{totParts.amountText}</bdi>
                            <span className="text-[11px] font-medium text-muted">
                              {totParts.statusLabel}
                            </span>
                          </span>
                        </td>
                      </tr>
                    );
                  })()}
                </tfoot>
              </table>
            </div>
          )}
        </div>
      </Panel>
    </div>
  );
}

import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  composeLedgerNarration,
  formatPaisa,
  type AccountWithBalance,
  type Contact,
  type Employee,
  type JournalEntry,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import type { ExportColumnDef } from '@/lib/reportExport';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { DateRangeFilter } from '@/components/common/DateRangeFilter';
import { ReportExportBar } from '@/components/common/ReportExportBar';
import { Select } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { JournalVoucherModal } from './JournalVoucherModal';

export function DailyTransactionsPage() {
  const { t } = useTranslation();
  const settings = useAppStore((s) => s.settings);
  const businessDate = settings?.businessDate ?? new Date().toISOString().slice(0, 10);

  const [accounts, setAccounts] = React.useState<AccountWithBalance[]>([]);
  const [reportRows, setReportRows] = React.useState<JournalEntry[]>([]);
  const [totalDebitPaisa, setTotalDebitPaisa] = React.useState(0);
  const [totalCreditPaisa, setTotalCreditPaisa] = React.useState(0);
  const [contacts, setContacts] = React.useState<Contact[]>([]);
  const [employees, setEmployees] = React.useState<Employee[]>([]);
  const [loading, setLoading] = React.useState(true);

  const [from, setFrom] = React.useState(businessDate);
  const [to, setTo] = React.useState(businessDate);
  const [search, setSearch] = React.useState('');
  const [typeFilter, setTypeFilter] = React.useState('');
  const [modalEntry, setModalEntry] = React.useState<JournalEntry | null>(null);

  React.useEffect(() => {
    let active = true;
    Promise.all([erpService.listAccounts(), erpService.listContacts(), erpService.listEmployees()]).then(
      ([accRes, conRes, empRes]) => {
        if (!active) return;
        if (accRes.ok) setAccounts(accRes.data);
        if (conRes.ok) setContacts(conRes.data);
        if (empRes.ok) setEmployees(empRes.data);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const invalidDateRange = Boolean(from && to && from > to);

  React.useEffect(() => {
    if (invalidDateRange) {
      setReportRows([]);
      setTotalDebitPaisa(0);
      setTotalCreditPaisa(0);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    erpService
      .getDailyTransactionsReport({
        fromDate: from || undefined,
        toDate: to || undefined,
        entryType: typeFilter || undefined,
        search: search.trim() || undefined,
        page: 1,
        pageSize: 200,
      })
      .then((res) => {
        if (!active) return;
        if (res.ok) {
          setReportRows(res.data.rows);
          setTotalDebitPaisa(res.data.totalDebitPaisa);
          setTotalCreditPaisa(res.data.totalCreditPaisa);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [from, to, typeFilter, search, invalidDateRange]);

  const contactNameById = React.useMemo(() => {
    const map = new Map<string, string>();
    contacts.forEach((c) => map.set(c.id, c.name));
    employees.forEach((e) => map.set(e.id, e.name));
    return map;
  }, [contacts, employees]);

  const filteredRows = React.useMemo(() => {
    if (invalidDateRange) return [];
    return reportRows.map((j) => ({
      entry: j,
      contactName: j.contactId ? contactNameById.get(j.contactId) ?? '' : '',
      debitPaisa: j.lines.reduce((acc, l) => acc + l.debitPaisa, 0),
      creditPaisa: j.lines.reduce((acc, l) => acc + l.creditPaisa, 0),
    }));
  }, [invalidDateRange, reportRows, contactNameById]);

  const totals = React.useMemo(
    () => ({ debitPaisa: totalDebitPaisa, creditPaisa: totalCreditPaisa }),
    [totalDebitPaisa, totalCreditPaisa],
  );

  function buildExportPayload() {
    const cols: ExportColumnDef[] = [
      { label: t('common.date'), kind: 'text' },
      { label: t('accounts.voucherRef'), kind: 'text' },
      { label: t('accounts.entryType'), kind: 'text' },
      { label: t('accounts.narration'), kind: 'text' },
      { label: t('accounts.debit'), kind: 'currency', align: 'right' },
      { label: t('accounts.credit'), kind: 'currency', align: 'right' },
    ];
    return {
      title: t('routes.daily24'),
      businessName: settings?.businessName ?? 'iSysware ERP',
      periodLabel: `${from || t('reports.allHistory')} — ${to || businessDate}`,
      filterSummary: [typeFilter, search].filter(Boolean).join(' | ') || t('reports.allRecords'),
      filenameBase: 'Daily_Transactions',
      sections: [
        {
          columns: cols,
          rows: filteredRows.map((r) => [
            { text: r.entry.date },
            { text: r.entry.ref },
            { text: r.entry.type },
            { text: composeLedgerNarration(r.entry.desc, r.contactName) },
            { text: formatPaisa(r.debitPaisa), numeric: r.debitPaisa / 100 },
            { text: formatPaisa(r.creditPaisa), numeric: r.creditPaisa / 100 },
          ]),
          totals: [
            { text: t('common.total') },
            { text: '' },
            { text: '' },
            { text: '' },
            { text: formatPaisa(totals.debitPaisa), numeric: totals.debitPaisa / 100 },
            { text: formatPaisa(totals.creditPaisa), numeric: totals.creditPaisa / 100 },
          ],
        },
      ],
    };
  }

  return (
    <div>
      <PageHeader
        title={t('routes.daily24')}
        subtitle={t('routeSummaries.daily24')}
        actions={<ReportExportBar buildPayload={buildExportPayload} disabled={invalidDateRange} />}
      />

      <Panel title={t('routes.daily24')}>
        <div className="space-y-4">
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
              setFrom('');
              setTo(businessDate);
              setSearch('');
              setTypeFilter('');
            }}
            extraControls={
              <div className="grid min-w-[165px] gap-1.5">
                <Label>{t('accounts.entryType')}</Label>
                <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                  <option value="">{t('reports.allRecords')}</option>
                  {['Opening', 'Purchase', 'Invoice', 'Payment', 'Receipt', 'Refund', 'Credit note', 'Debit note', 'JV', 'Adjustment'].map(
                    (tp) => (
                      <option key={tp} value={tp}>
                        {tp}
                      </option>
                    ),
                  )}
                </Select>
              </div>
            }
          />

          {invalidDateRange ? (
            <div className="rounded-[6px] border border-danger/30 bg-[#fef2f2] p-3 text-[13px] font-medium text-danger">
              {t('reports.invalidDateRange')}
            </div>
          ) : loading ? (
            <div className="py-10 text-center text-[13px] text-muted">{t('common.loading')}</div>
          ) : (
            <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-table-head text-table-head-text">
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('common.date')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.voucherRef')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.entryType')}</th>
                    <th className="px-3 py-2.5 text-start font-semibold">{t('accounts.narration')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.debit')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.credit')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-center font-semibold">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-6 text-center text-muted">
                        {t('common.noRecords')}
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((row) => (
                      <tr key={row.entry.id} className="border-t border-line-soft even:bg-row-alt hover:bg-brand-tint/50">
                        <td className="num whitespace-nowrap px-3 py-2.5">
                          <bdi dir="ltr">{row.entry.date}</bdi>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink">
                          <bdi className="num-ltr">{row.entry.ref}</bdi>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-muted">{row.entry.type}</td>
                        <td className="max-w-[380px] px-3 py-2.5">
                          {composeLedgerNarration(row.entry.desc, row.contactName)}
                        </td>
                        <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                          <bdi dir="ltr">{formatPaisa(row.debitPaisa)}</bdi>
                        </td>
                        <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                          <bdi dir="ltr">{formatPaisa(row.creditPaisa)}</bdi>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-center">
                          <Button type="button" size="sm" onClick={() => setModalEntry(row.entry)}>
                            {t('common.view')}
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot>
                  <tr className="border-t border-line bg-row-total font-semibold text-ink">
                    <td colSpan={4} className="px-3 py-2.5">
                      {t('common.total')}
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                      <bdi dir="ltr">{formatPaisa(totals.debitPaisa)}</bdi>
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                      <bdi dir="ltr">{formatPaisa(totals.creditPaisa)}</bdi>
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      </Panel>

      <JournalVoucherModal
        entry={modalEntry}
        accounts={accounts}
        contactName={modalEntry?.contactId ? contactNameById.get(modalEntry.contactId) : undefined}
        open={Boolean(modalEntry)}
        onOpenChange={(open) => {
          if (!open) setModalEntry(null);
        }}
      />
    </div>
  );
}

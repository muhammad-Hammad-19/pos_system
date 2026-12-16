import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import {
  formatPaisa,
  isRouteAllowed,
  type ContactBalancesReport,
  type ContactLedgerReport,
  type Employee,
  type EmployeeLedgerReport,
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
import { Button } from '@/components/ui/button';
import { LedgerPaymentModal } from './LedgerPaymentModal';

export interface ContactLedgersReportPageProps {
  role: 'client' | 'supplier' | 'party' | 'employee';
}

function controlCodesForRole(role: ContactLedgersReportPageProps['role']): string[] {
  if (role === 'client') return ['1100', '2010'];
  if (role === 'supplier') return ['2000', '1110'];
  if (role === 'employee') return ['1120', '2040'];
  return ['1100', '2000', '1110', '2010'];
}

export function ContactLedgersReportPage({ role }: ContactLedgersReportPageProps) {
  const { t, i18n } = useTranslation();
  const isUrdu = i18n.language === 'ur';
  const settings = useAppStore((s) => s.settings);
  const session = useAppStore((s) => s.session);
  const businessDate = settings?.businessDate ?? new Date().toISOString().slice(0, 10);

  const canReceiveMoney = React.useMemo(() => {
    if (role === 'client') return isRouteAllowed(session, 'cashReceipt');
    if (role === 'supplier') return isRouteAllowed(session, 'supplierRefund');
    if (role === 'party') return isRouteAllowed(session, 'partyReceipt');
    return false;
  }, [role, session]);

  const canPayMoney = React.useMemo(() => {
    if (role === 'client') return isRouteAllowed(session, 'customerPay');
    if (role === 'supplier') return isRouteAllowed(session, 'cashPayment');
    if (role === 'party') return isRouteAllowed(session, 'partyPayment');
    return false;
  }, [role, session]);

  const [employees, setEmployees] = React.useState<Employee[]>([]);
  const [balancesReport, setBalancesReport] = React.useState<ContactBalancesReport | null>(null);
  const [contactLedger, setContactLedger] = React.useState<ContactLedgerReport | null>(null);
  const [employeeLedger, setEmployeeLedger] = React.useState<EmployeeLedgerReport | null>(null);
  const [loading, setLoading] = React.useState(true);

  const [from, setFrom] = React.useState(businessDate);
  const [to, setTo] = React.useState(businessDate);
  const [search, setSearch] = React.useState('');
  const [entityFilter, setEntityFilter] = React.useState('');
  const [searchParams] = useSearchParams();
  const initialContactId = searchParams.get('contactId');
  const [selectedEntityId, setSelectedEntityId] = React.useState<string | null>(initialContactId);
  const [paymentModalDir, setPaymentModalDir] = React.useState<'receive' | 'pay' | null>(null);
  const [refreshTick, setRefreshTick] = React.useState(0);
  const savedDirRef = React.useRef<{ from: string; to: string; search: string } | null>(null);

  React.useEffect(() => {
    setSelectedEntityId(searchParams.get('contactId'));
    setEntityFilter('');
    setSearch('');
    setFrom(businessDate);
    setTo(businessDate);
  }, [role, businessDate]);

  React.useEffect(() => {
    if (role !== 'employee') return;
    let active = true;
    erpService.listEmployees().then((eRes) => {
      if (active && eRes.ok) setEmployees(eRes.data);
    });
    return () => {
      active = false;
    };
  }, [role]);

  const invalidDateRange = Boolean(from && to && from > to);

  React.useEffect(() => {
    if (invalidDateRange) return;
    let active = true;
    setLoading(true);
    if (role === 'employee') {
      erpService
        .getEmployeeLedgerReport({
          employeeId: selectedEntityId ?? undefined,
          fromDate: from || undefined,
          toDate: to || undefined,
        })
        .then((res) => {
          if (active && res.ok) setEmployeeLedger(res.data);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    } else if (selectedEntityId) {
      erpService
        .getContactLedgerReport({
          contactId: selectedEntityId,
          roleScope: role,
          fromDate: from || undefined,
          toDate: to || undefined,
        })
        .then((res) => {
          if (active && res.ok) setContactLedger(res.data);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    } else {
      erpService
        .getContactBalancesReport({
          roleScope: role,
          asOfDate: to || undefined,
          search: search.trim() || undefined,
        })
        .then((res) => {
          if (active && res.ok) setBalancesReport(res.data);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }
    return () => {
      active = false;
    };
  }, [role, selectedEntityId, from, to, search, invalidDateRange, refreshTick]);

  const posLabels = React.useMemo(
    () => ({
      receivable: t('reports.receivable'),
      payable: t('reports.payable'),
      balanced: t('reports.balanced'),
    }),
    [t],
  );

  const people = React.useMemo(() => {
    if (role === 'employee') {
      const empById = new Map(employees.map((e) => [e.id, e]));
      return (employeeLedger?.summaries ?? []).map((s) => {
        const emp = empById.get(s.employeeId);
        return {
          id: s.employeeId,
          code: s.code,
          name: s.name,
          nameUr: '',
          address: emp?.address ?? '',
          phone: emp?.phone ?? '',
          designation: emp?.designation ?? '',
        };
      });
    }
    return (balancesReport?.rows ?? []).map((r) => ({
      id: r.contactId,
      code: r.code,
      name: r.name,
      nameUr: r.nameUr ?? '',
      address: r.address ?? '',
      phone: r.phone,
      designation: '',
    }));
  }, [role, employees, employeeLedger, balancesReport]);

  const directoryRows = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    if (role === 'employee') {
      const empById = new Map(employees.map((e) => [e.id, e]));
      return (employeeLedger?.summaries ?? [])
        .filter((s) => {
          if (entityFilter && s.employeeId !== entityFilter) return false;
          if (q) {
            const emp = empById.get(s.employeeId);
            const text = `${s.code} ${s.name} ${emp?.phone ?? ''} ${emp?.address ?? ''}`.toLowerCase();
            if (!text.includes(q)) return false;
          }
          return true;
        })
        .map((s) => {
          const emp = empById.get(s.employeeId);
          return {
            person: {
              id: s.employeeId,
              code: s.code,
              name: s.name,
              nameUr: '',
              address: emp?.address ?? '',
              phone: emp?.phone ?? '',
              designation: emp?.designation ?? '',
            },
            receivablePaisa: s.staffAdvancePaisa,
            payablePaisa: s.salaryPayablePaisa,
            netPositionPaisa: s.staffAdvancePaisa - s.salaryPayablePaisa,
          };
        });
    }
    return (balancesReport?.rows ?? [])
      .filter((r) => !entityFilter || r.contactId === entityFilter)
      .map((r) => ({
        person: {
          id: r.contactId,
          code: r.code,
          name: r.name,
          nameUr: r.nameUr ?? '',
          address: r.address ?? '',
          phone: r.phone,
          designation: '',
        },
        receivablePaisa: r.receivablePaisa,
        payablePaisa: r.payablePaisa,
        netPositionPaisa: r.receivablePaisa - r.payablePaisa,
      }));
  }, [role, employees, employeeLedger, balancesReport, entityFilter, search]);

  const directoryTotals = React.useMemo(
    () =>
      directoryRows.reduce(
        (acc, r) => ({
          receivablePaisa: acc.receivablePaisa + r.receivablePaisa,
          payablePaisa: acc.payablePaisa + r.payablePaisa,
          netPositionPaisa: acc.netPositionPaisa + r.netPositionPaisa,
        }),
        { receivablePaisa: 0, payablePaisa: 0, netPositionPaisa: 0 },
      ),
    [directoryRows],
  );

  const selectedPerson = React.useMemo(() => {
    if (!selectedEntityId) return null;
    if (role !== 'employee' && contactLedger && contactLedger.contact.id === selectedEntityId) {
      return {
        id: contactLedger.contact.id,
        code: contactLedger.contact.code,
        name: contactLedger.contact.name,
        nameUr: contactLedger.contact.nameUr ?? '',
        address: contactLedger.contact.address ?? '',
        phone: contactLedger.contact.phone ?? '',
        designation: '',
      };
    }
    return people.find((p) => p.id === selectedEntityId) ?? null;
  }, [selectedEntityId, role, contactLedger, people]);

  const detailStatement = React.useMemo(() => {
    if (!selectedEntityId || invalidDateRange) {
      return { openingPaisa: 0, closingPaisa: 0, periodDrPaisa: 0, periodCrPaisa: 0, rows: [] };
    }
    const q = search.trim().toLowerCase();

    if (role === 'employee') {
      if (!employeeLedger) {
        return { openingPaisa: 0, closingPaisa: 0, periodDrPaisa: 0, periodCrPaisa: 0, rows: [] };
      }
      const codes = controlCodesForRole('employee');
      const summary = employeeLedger.summaries.find((s) => s.employeeId === selectedEntityId);
      const closingPaisa = summary ? summary.staffAdvancePaisa - summary.salaryPayablePaisa : 0;
      const mapped = employeeLedger.entries
        .filter((j) => j.lines.some((l) => codes.includes(l.accountCode)))
        .map((j) => ({
          id: j.id,
          date: j.date,
          ref: j.ref,
          sourceRefs: j.ref,
          description: j.desc,
          debitPaisa: j.lines
            .filter((l) => codes.includes(l.accountCode))
            .reduce((acc, l) => acc + l.debitPaisa, 0),
          creditPaisa: j.lines
            .filter((l) => codes.includes(l.accountCode))
            .reduce((acc, l) => acc + l.creditPaisa, 0),
        }))
        .filter((r) => !q || `${r.ref} ${r.description}`.toLowerCase().includes(q));

      const periodDrPaisa = mapped.reduce((s, r) => s + r.debitPaisa, 0);
      const periodCrPaisa = mapped.reduce((s, r) => s + r.creditPaisa, 0);
      const openingPaisa = closingPaisa - (periodDrPaisa - periodCrPaisa);
      let running = openingPaisa;
      const rows = mapped.map((r) => {
        running += r.debitPaisa - r.creditPaisa;
        return { ...r, runningPaisa: running };
      });
      return { openingPaisa, closingPaisa, periodDrPaisa, periodCrPaisa, rows };
    }

    if (!contactLedger || contactLedger.contact.id !== selectedEntityId) {
      return { openingPaisa: 0, closingPaisa: 0, periodDrPaisa: 0, periodCrPaisa: 0, rows: [] };
    }
    const openingPaisa = contactLedger.opening.netPositionPaisa;
    const closingPaisa = contactLedger.closing.netPositionPaisa;
    let running = openingPaisa;
    let periodDrPaisa = 0;
    let periodCrPaisa = 0;
    const rows: Array<{
      id: string;
      date: string;
      ref: string;
      sourceRefs: string;
      description: string;
      debitPaisa: number;
      creditPaisa: number;
      runningPaisa: number;
    }> = [];
    for (const r of contactLedger.rows) {
      running += r.debitPaisa - r.creditPaisa;
      const desc = r.returnReason
        ? `${r.description} — ${t('purchase.returnReason')}: ${r.returnReason}`
        : r.description;
      if (q && !`${r.ref} ${desc} ${r.accountCode}`.toLowerCase().includes(q)) continue;
      periodDrPaisa += r.debitPaisa;
      periodCrPaisa += r.creditPaisa;
      rows.push({
        id: `${r.entryId}_${r.accountCode}_${r.debitPaisa}_${r.creditPaisa}`,
        date: r.date,
        ref: r.ref,
        sourceRefs:
          r.sourceRefs ||
          (/^(INV|PUR|SR|PR)-/i.test(r.ref) ? r.ref : '-'),
        description: desc,
        debitPaisa: r.debitPaisa,
        creditPaisa: r.creditPaisa,
        runningPaisa: running,
      });
    }
    return { openingPaisa, closingPaisa, periodDrPaisa, periodCrPaisa, rows };
  }, [selectedEntityId, invalidDateRange, role, employeeLedger, contactLedger, search, t]);

  const routeKey =
    role === 'client'
      ? 'clientLedger'
      : role === 'supplier'
        ? 'supplierLedger'
        : role === 'party'
          ? 'partyLedger'
          : 'employeeLedger24';
  const title = t(`routes.${routeKey}`);

  function openDetail(personId: string) {
    savedDirRef.current = { from, to, search };
    setFrom('');
    setTo(to || businessDate);
    setSearch('');
    setSelectedEntityId(personId);
  }

  function backToDirectory() {
    setSelectedEntityId(null);
    if (savedDirRef.current) {
      setFrom(savedDirRef.current.from);
      setTo(savedDirRef.current.to);
      setSearch(savedDirRef.current.search);
    }
  }

  function buildExportPayload(): ReportExportPayload {
    const businessName = settings?.businessName ?? 'iSysware ERP';
    const periodLabel = `${from || t('reports.allHistory')} — ${to || businessDate}`;
    if (!selectedPerson) {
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
        businessName,
        periodLabel,
        filterSummary: search || t('reports.allRecords'),
        filenameBase: `${title.replace(/\s+/g, '_')}_Directory`,
        sections: [
          {
            columns: cols,
            rows: directoryRows.map((r) => [
              { text: `${r.person.code} · ${isUrdu && r.person.nameUr ? r.person.nameUr : r.person.name}` },
              { text: r.person.address || '—' },
              { text: r.person.phone || '—' },
              { text: formatPaisa(r.receivablePaisa), numeric: r.receivablePaisa / 100 },
              { text: formatPaisa(r.payablePaisa), numeric: r.payablePaisa / 100 },
              { text: formatPositionPaisa(r.netPositionPaisa, posLabels) },
            ]),
            totals: [
              { text: t('common.total') },
              { text: '' },
              { text: '' },
              { text: formatPaisa(directoryTotals.receivablePaisa), numeric: directoryTotals.receivablePaisa / 100 },
              { text: formatPaisa(directoryTotals.payablePaisa), numeric: directoryTotals.payablePaisa / 100 },
              { text: formatPositionPaisa(directoryTotals.netPositionPaisa, posLabels) },
            ],
          },
        ],
      };
    }

    const dirRow = directoryRows.find((r) => r.person.id === selectedPerson.id);
    const pos =
      role !== 'employee' && contactLedger
        ? contactLedger.closing
        : {
            receivablePaisa: dirRow?.receivablePaisa ?? 0,
            payablePaisa: dirRow?.payablePaisa ?? 0,
            netPositionPaisa: dirRow?.netPositionPaisa ?? 0,
          };
    const displayName = isUrdu && selectedPerson.nameUr ? selectedPerson.nameUr : selectedPerson.name;
    const summaryCols: ExportColumnDef[] = [
      { label: t('reports.nameBusiness'), kind: 'text' },
      { label: t('contacts.address'), kind: 'text' },
      { label: t('contacts.phone'), kind: 'text' },
      { label: t('reports.receivable'), kind: 'currency', align: 'right' },
      { label: t('reports.payable'), kind: 'currency', align: 'right' },
      { label: t('reports.outstandingBalance'), kind: 'text', align: 'right' },
    ];
    const txCols: ExportColumnDef[] = [
      { label: t('common.date'), kind: 'text' },
      { label: t('accounts.voucherRef'), kind: 'text' },
      { label: t('reports.sourceInvoiceRef'), kind: 'text' },
      { label: t('accounts.narration'), kind: 'text' },
      { label: t('accounts.debit'), kind: 'currency', align: 'right' },
      { label: t('accounts.credit'), kind: 'currency', align: 'right' },
      { label: t('accounts.runningBalance'), kind: 'text', align: 'right' },
    ];
    return {
      title: `${title} - ${displayName}`,
      businessName,
      periodLabel,
      filterSummary: displayName,
      filenameBase: `${title.replace(/\s+/g, '_')}_${selectedPerson.code}`,
      sections: [
        {
          columns: summaryCols,
          rows: [
            [
              { text: displayName },
              { text: selectedPerson.address || '—' },
              { text: selectedPerson.phone || '—' },
              { text: formatPaisa(pos.receivablePaisa), numeric: pos.receivablePaisa / 100 },
              { text: formatPaisa(pos.payablePaisa), numeric: pos.payablePaisa / 100 },
              { text: formatPositionPaisa(pos.netPositionPaisa, posLabels) },
            ],
          ],
        },
        {
          title: t('payments.transactionHistory'),
          columns: txCols,
          rows: [
            [
              { text: '—' },
              { text: '—' },
              { text: '—' },
              { text: t('accounts.balanceForward') },
              { text: formatPaisa(0), numeric: 0 },
              { text: formatPaisa(0), numeric: 0 },
              { text: formatPositionPaisa(detailStatement.openingPaisa, posLabels) },
            ],
            ...detailStatement.rows.map((r) => [
              { text: r.date },
              { text: r.ref },
              { text: r.sourceRefs },
              { text: r.description },
              { text: formatPaisa(r.debitPaisa), numeric: r.debitPaisa / 100 },
              { text: formatPaisa(r.creditPaisa), numeric: r.creditPaisa / 100 },
              { text: formatPositionPaisa(r.runningPaisa, posLabels) },
            ]),
          ],
          totals: [
            { text: t('common.total') },
            { text: '' },
            { text: '' },
            { text: t('accounts.closingBalance') },
            { text: formatPaisa(detailStatement.periodDrPaisa), numeric: detailStatement.periodDrPaisa / 100 },
            { text: formatPaisa(detailStatement.periodCrPaisa), numeric: detailStatement.periodCrPaisa / 100 },
            { text: formatPositionPaisa(detailStatement.closingPaisa, posLabels) },
          ],
        },
      ],
    };
  }

  return (
    <div>
      <PageHeader
        title={title}
        subtitle={selectedPerson ? t('reports.readOnlyLedgerSubtitle') : t('reports.selectLedgerPrompt')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {selectedPerson && role !== 'employee' ? (
              <>
                {canReceiveMoney ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    onClick={() => setPaymentModalDir('receive')}
                  >
                    {t('payments.receiveMoney')}
                  </Button>
                ) : null}
                {canPayMoney ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setPaymentModalDir('pay')}
                  >
                    {t('payments.payMoney')}
                  </Button>
                ) : null}
              </>
            ) : null}
            {selectedPerson ? (
              <Button type="button" size="sm" onClick={backToDirectory}>
                {t('reports.backToList')}
              </Button>
            ) : null}
            <ReportExportBar buildPayload={buildExportPayload} disabled={invalidDateRange} />
          </div>
        }
      />

      {!selectedPerson ? (
        <Panel title={title}>
          <div className="space-y-4">
            <DateRangeFilter
              from={from}
              to={to}
              search={search}
              asOfOnly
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
                setEntityFilter('');
              }}
              extraControls={
                <div className="grid min-w-[210px] gap-1.5">
                  <Label>{role === 'employee' ? t('reports.employee') : t('common.contact')}</Label>
                  <Select value={entityFilter} onChange={(e) => setEntityFilter(e.target.value)}>
                    <option value="">{t('reports.allRecords')}</option>
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {`${p.code} · ${isUrdu && p.nameUr ? p.nameUr : p.name}`}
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
                      <th className="whitespace-nowrap px-3 py-2.5 text-center font-semibold">{t('common.actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {directoryRows.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-3 py-6 text-center text-muted">
                          {t('common.noRecords')}
                        </td>
                      </tr>
                    ) : (
                      directoryRows.map((row) => {
                        const posParts = getPositionParts(row.netPositionPaisa, posLabels);
                        return (
                          <tr
                            key={row.person.id}
                            className="border-t border-line-soft even:bg-row-alt hover:bg-brand-tint/60"
                          >
                            <td className="px-3 py-2.5 align-middle font-medium text-ink">
                              <div>{isUrdu && row.person.nameUr ? row.person.nameUr : row.person.name}</div>
                              <div className="text-[11px] font-normal text-muted">
                                <bdi dir="ltr">{row.person.code}</bdi>
                              </div>
                            </td>
                            <td className="px-3 py-2.5 align-middle text-muted">{row.person.address || '—'}</td>
                            <td className="whitespace-nowrap px-3 py-2.5 align-middle">
                              <bdi className="num-ltr">{row.person.phone || '—'}</bdi>
                            </td>
                            <td className="num whitespace-nowrap px-3 py-2.5 text-end align-middle">
                              <bdi dir="ltr">{formatPaisa(row.receivablePaisa)}</bdi>
                            </td>
                            <td className="num whitespace-nowrap px-3 py-2.5 text-end align-middle">
                              <bdi dir="ltr">{formatPaisa(row.payablePaisa)}</bdi>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-end align-middle font-semibold">
                              <span className="inline-flex items-baseline justify-end gap-1.5">
                                <bdi className="num-ltr">{posParts.amountText}</bdi>
                                <span className="text-[11px] font-medium text-muted">
                                  {posParts.statusLabel}
                                </span>
                              </span>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-center align-middle">
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => openDetail(row.person.id)}
                              >
                                {t('accounts.openLedgerBtn')}
                              </Button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  <tfoot>
                    {(() => {
                      const totParts = getPositionParts(directoryTotals.netPositionPaisa, posLabels);
                      return (
                        <tr className="border-t border-line bg-row-total font-semibold text-ink">
                          <td colSpan={3} className="px-3 py-2.5">{t('common.total')}</td>
                          <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                            <bdi dir="ltr">{formatPaisa(directoryTotals.receivablePaisa)}</bdi>
                          </td>
                          <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                            <bdi dir="ltr">{formatPaisa(directoryTotals.payablePaisa)}</bdi>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-end">
                            <span className="inline-flex items-baseline justify-end gap-1.5">
                              <bdi className="num-ltr">{totParts.amountText}</bdi>
                              <span className="text-[11px] font-medium text-muted">
                                {totParts.statusLabel}
                              </span>
                            </span>
                          </td>
                          <td />
                        </tr>
                      );
                    })()}
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </Panel>
      ) : (
        <Panel
          padded
          title={`${selectedPerson.code} · ${isUrdu && selectedPerson.nameUr ? selectedPerson.nameUr : selectedPerson.name}`}
        >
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
              }}
            />

            {(() => {
              const dirRow = directoryRows.find((r) => r.person.id === selectedPerson.id);
              const summaryPos =
                role !== 'employee' && contactLedger
                  ? contactLedger.closing
                  : {
                      receivablePaisa: dirRow?.receivablePaisa ?? 0,
                      payablePaisa: dirRow?.payablePaisa ?? 0,
                      netPositionPaisa: dirRow?.netPositionPaisa ?? 0,
                    };
              const netParts = getPositionParts(summaryPos.netPositionPaisa, posLabels);
              return (
                <div className="grid gap-3 rounded-[7px] border border-line bg-brand-tint p-3.5 text-[12.5px] sm:grid-cols-2 lg:grid-cols-4">
                  <div className="min-w-0">
                    <div className="text-[11px] text-muted">{t('reports.nameBusiness')}</div>
                    <div className="truncate font-semibold text-ink">
                      {isUrdu && selectedPerson.nameUr ? selectedPerson.nameUr : selectedPerson.name}
                    </div>
                    <div className="text-[11.5px] text-muted">
                      <bdi className="num-ltr">{selectedPerson.phone || '—'}</bdi>
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-muted">{t('reports.receivable')}</div>
                    <div className="mt-0.5 font-semibold text-ink">
                      <bdi className="num-ltr">{formatPaisa(summaryPos.receivablePaisa)}</bdi>
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-muted">{t('reports.payable')}</div>
                    <div className="mt-0.5 font-semibold text-ink">
                      <bdi className="num-ltr">{formatPaisa(summaryPos.payablePaisa)}</bdi>
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-muted">{t('reports.outstandingBalance')}</div>
                    <div className="mt-0.5 flex flex-wrap items-baseline gap-1.5 font-semibold text-brand">
                      <bdi className="num-ltr">{netParts.amountText}</bdi>
                      <span className="text-[11.5px] font-medium text-muted">
                        {netParts.statusLabel}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })()}

            {invalidDateRange ? (
              <div className="rounded-[6px] border border-danger/30 bg-[#fef2f2] p-3 text-[13px] font-medium text-danger">
                {t('reports.invalidDateRange')}
              </div>
            ) : (
              <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
                <table className="w-full border-collapse text-[12.5px]">
                  <thead>
                    <tr className="bg-table-head text-table-head-text">
                      <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('common.date')}</th>
                      <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.voucherRef')}</th>
                      <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('reports.sourceInvoiceRef')}</th>
                      <th className="px-3 py-2.5 text-start font-semibold">{t('accounts.narration')}</th>
                      <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.debit')}</th>
                      <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.credit')}</th>
                      <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.runningBalance')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(() => {
                      const openParts = getPositionParts(detailStatement.openingPaisa, posLabels);
                      return (
                        <tr className="border-t border-line-soft bg-brand-tint/60 font-medium text-ink">
                          <td className="whitespace-nowrap px-3 py-2.5">—</td>
                          <td className="whitespace-nowrap px-3 py-2.5">—</td>
                          <td className="whitespace-nowrap px-3 py-2.5">—</td>
                          <td className="px-3 py-2.5">{t('accounts.balanceForward')}</td>
                          <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(0)}</bdi></td>
                          <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(0)}</bdi></td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-end">
                            <span className="inline-flex items-baseline justify-end gap-1.5">
                              <bdi className="num-ltr">{openParts.amountText}</bdi>
                              <span className="text-[11px] font-medium text-muted">{openParts.statusLabel}</span>
                            </span>
                          </td>
                        </tr>
                      );
                    })()}
                    {detailStatement.rows
                      .filter(
                        (r) =>
                          !search.trim() ||
                          `${r.ref} ${r.sourceRefs} ${r.description}`
                            .toLowerCase()
                            .includes(search.trim().toLowerCase()),
                      )
                      .map((row) => {
                        const runParts = getPositionParts(row.runningPaisa, posLabels);
                        return (
                          <tr
                            key={row.id}
                            className="border-t border-line-soft even:bg-row-alt hover:bg-brand-tint/50"
                          >
                            <td className="num whitespace-nowrap px-3 py-2.5 align-top"><bdi dir="ltr">{row.date}</bdi></td>
                            <td className="whitespace-nowrap px-3 py-2.5 align-top font-medium text-ink">
                              <bdi className="num-ltr">{row.ref}</bdi>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 align-top text-muted">
                              <bdi className="num-ltr">{row.sourceRefs}</bdi>
                            </td>
                            <td className="min-w-[200px] max-w-[420px] px-3 py-2.5 align-top whitespace-normal">
                              {row.description}
                            </td>
                            <td className="num whitespace-nowrap px-3 py-2.5 text-end align-top">
                              <bdi dir="ltr">{formatPaisa(row.debitPaisa)}</bdi>
                            </td>
                            <td className="num whitespace-nowrap px-3 py-2.5 text-end align-top">
                              <bdi dir="ltr">{formatPaisa(row.creditPaisa)}</bdi>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-end align-top font-medium">
                              <span className="inline-flex items-baseline justify-end gap-1.5">
                                <bdi className="num-ltr">{runParts.amountText}</bdi>
                                <span className="text-[11px] font-medium text-muted">
                                  {runParts.statusLabel}
                                </span>
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                  <tfoot>
                    {(() => {
                      const closeParts = getPositionParts(detailStatement.closingPaisa, posLabels);
                      return (
                        <tr className="border-t border-line bg-row-total font-semibold text-ink">
                          <td colSpan={4} className="px-3 py-2.5">{t('accounts.closingBalance')}</td>
                          <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                            <bdi dir="ltr">{formatPaisa(detailStatement.periodDrPaisa)}</bdi>
                          </td>
                          <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                            <bdi dir="ltr">{formatPaisa(detailStatement.periodCrPaisa)}</bdi>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-end">
                            <span className="inline-flex items-baseline justify-end gap-1.5">
                              <bdi className="num-ltr">{closeParts.amountText}</bdi>
                              <span className="text-[11px] font-medium text-muted">
                                {closeParts.statusLabel}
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
      )}

      {selectedPerson && role !== 'employee' && paymentModalDir ? (
        <LedgerPaymentModal
          open={Boolean(paymentModalDir)}
          onClose={() => setPaymentModalDir(null)}
          onSaved={() => setRefreshTick((v) => v + 1)}
          role={role}
          direction={paymentModalDir}
          contactId={selectedPerson.id}
          contactName={isUrdu && selectedPerson.nameUr ? selectedPerson.nameUr : selectedPerson.name}
          businessDate={businessDate}
        />
      ) : null}
    </div>
  );
}

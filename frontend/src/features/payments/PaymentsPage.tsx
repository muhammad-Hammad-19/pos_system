import * as React from 'react';
import Decimal from 'decimal.js';
import { useTranslation } from 'react-i18next';
import {
  allocatePaymentOldestFirst,
  formatPaisa,
  getDocumentOpenPaisa,
  postPartySetoffSchema,
  postPaymentBatchSchema,
  postSalaryAccrualSchema,
  toMinorUnits,
  type AccountWithBalance,
  type Contact,
  type ContactSideBalances,
  type Employee,
  type JournalEntry,
  type PaymentAllocationResult,
  type PaymentRouteKind,
  type PaymentTransactionType,
  type StaffBalanceSummary,
  type StaffSalaryAccrual,
  type TradeDocument,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import { getLocalIsoDate } from '@/lib/date';
import { createRequestId } from '@/lib/utils';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { FormField } from '@/components/common/FormField';
import { EditableGrid, type EditableGridColumn } from '@/components/common/EditableGrid';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { DateRangeFilter } from '@/components/common/DateRangeFilter';
import { SearchCombobox, type ComboboxOption } from '@/components/ui/combobox';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Button } from '@/components/ui/button';

export interface PaymentsPageProps {
  routeKind: PaymentRouteKind;
}

interface PaymentDraftRow {
  rowKey: string;
  targetId: string;
  transactionType: PaymentTransactionType;
  narration: string;
  amount: string;
}

const TITLE_KEY_BY_KIND: Record<PaymentRouteKind, string> = {
  cashReceipt: 'routes.cashReceipt',
  customerPay: 'routes.customerPay',
  expenses: 'routes.expenses',
  cashPayment: 'routes.cashPayment',
  staffPay: 'routes.staffPay',
  partyReceipt: 'routes.partyReceipt',
  partyPayment: 'routes.partyPayment',
  supplierRefund: 'routes.supplierRefund',
};

const ALLOWED_TYPES_BY_KIND: Record<PaymentRouteKind, PaymentTransactionType[]> = {
  cashReceipt: ['sale', 'clientAdvance'],
  customerPay: ['clientRefund'],
  expenses: ['expense'],
  cashPayment: ['purchase', 'supplierAdvance'],
  staffPay: ['salary', 'staffAdvance', 'staffAdvanceOffset'],
  partyReceipt: ['sale', 'clientAdvance', 'supplierRefund'],
  partyPayment: ['purchase', 'supplierAdvance', 'clientRefund'],
  supplierRefund: ['supplierRefund'],
};

function makeEmptyRow(routeKind: PaymentRouteKind): PaymentDraftRow {
  return {
    rowKey: createRequestId(),
    targetId: '',
    transactionType: ALLOWED_TYPES_BY_KIND[routeKind][0]!,
    narration: '',
    amount: '',
  };
}

function safeMoneyPaisa(val: string): number {
  try {
    const trimmed = val.trim();
    if (!trimmed) return 0;
    const d = new Decimal(trimmed);
    if (!d.isFinite() || d.lte(0)) return 0;
    return toMinorUnits(d);
  } catch {
    return 0;
  }
}

export function PaymentsPage({ routeKind }: PaymentsPageProps) {
  const { t, i18n } = useTranslation();
  const businessDate = useAppStore(
    (s) => s.settings?.businessDate ?? getLocalIsoDate(s.settings?.timezone),
  );
  const showToast = useAppStore((s) => s.showToast);
  const isUrdu = i18n.language === 'ur';

  const [contacts, setContacts] = React.useState<Contact[]>([]);
  const [contactBalances, setContactBalances] = React.useState<ContactSideBalances[]>([]);
  const [employees, setEmployees] = React.useState<Employee[]>([]);
  const [staffBalances, setStaffBalances] = React.useState<StaffBalanceSummary[]>([]);
  const [salaryAccruals, setSalaryAccruals] = React.useState<StaffSalaryAccrual[]>([]);
  const [accounts, setAccounts] = React.useState<AccountWithBalance[]>([]);
  const [saleDocs, setSaleDocs] = React.useState<TradeDocument[]>([]);
  const [purchaseDocs, setPurchaseDocs] = React.useState<TradeDocument[]>([]);
  const [historyJournals, setHistoryJournals] = React.useState<JournalEntry[]>([]);

  const [date, setDate] = React.useState(businessDate);
  const [paymentAccountCode, setPaymentAccountCode] = React.useState('1000');
  const [rows, setRows] = React.useState<PaymentDraftRow[]>(() => [makeEmptyRow(routeKind)]);
  const [formError, setFormError] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);

  // History filters & modal
  const [histFrom, setHistFrom] = React.useState('');
  const [histTo, setHistTo] = React.useState('');
  const [histSearch, setHistSearch] = React.useState('');
  const [viewedVoucher, setViewedVoucher] = React.useState<JournalEntry | null>(null);

  // Staff salary accrual modal
  const [accrualModalOpen, setAccrualModalOpen] = React.useState(false);
  const [accrualEmpId, setAccrualEmpId] = React.useState('');
  const [accrualDate, setAccrualDate] = React.useState(businessDate);
  const [accrualAmount, setAccrualAmount] = React.useState('');
  const [accrualNote, setAccrualNote] = React.useState('');
  const [accrualError, setAccrualError] = React.useState('');
  const [accrualSubmitting, setAccrualSubmitting] = React.useState(false);

  // Party set-off modal
  const [setoffModalOpen, setSetoffModalOpen] = React.useState(false);
  const [setoffContactId, setSetoffContactId] = React.useState('');
  const [setoffDate, setSetoffDate] = React.useState(businessDate);
  const [setoffAmount, setSetoffAmount] = React.useState('');
  const [setoffNote, setSetoffNote] = React.useState('');
  const [setoffError, setSetoffError] = React.useState('');
  const [setoffSubmitting, setSetoffSubmitting] = React.useState(false);

  const loadData = React.useCallback(async () => {
    const contactView =
      routeKind === 'partyReceipt' || routeKind === 'partyPayment'
        ? 'party'
        : routeKind === 'cashReceipt' || routeKind === 'customerPay'
          ? 'customer'
          : routeKind === 'cashPayment' || routeKind === 'supplierRefund'
            ? 'supplier'
            : undefined;

    const [
      accRes,
      histRes,
      conRes,
      balRes,
      saleRes,
      purRes,
      empRes,
      staffBalRes,
      salRes,
    ] = await Promise.all([
      erpService.listAccounts(),
      erpService.listPaymentJournals(routeKind),
      contactView ? erpService.listContacts(contactView) : Promise.resolve({ ok: true as const, data: [] as Contact[] }),
      contactView ? erpService.getContactSideBalances() : Promise.resolve({ ok: true as const, data: [] as ContactSideBalances[] }),
      contactView ? erpService.listTradeDocuments('sale', { includeOpening: true }) : Promise.resolve({ ok: true as const, data: [] as TradeDocument[] }),
      contactView ? erpService.listTradeDocuments('purchase', { includeOpening: true }) : Promise.resolve({ ok: true as const, data: [] as TradeDocument[] }),
      routeKind === 'staffPay' ? erpService.listEmployees() : Promise.resolve({ ok: true as const, data: [] as Employee[] }),
      routeKind === 'staffPay' ? erpService.listStaffBalances() : Promise.resolve({ ok: true as const, data: [] as StaffBalanceSummary[] }),
      routeKind === 'staffPay' ? erpService.listSalaryAccruals() : Promise.resolve({ ok: true as const, data: [] as StaffSalaryAccrual[] }),
    ]);

    if (accRes.ok) {
      setAccounts(accRes.data);
      const cashBank = accRes.data.filter((a) => a.isCashBank && a.active);
      if (cashBank.length > 0 && !cashBank.some((a) => a.code === paymentAccountCode)) {
        setPaymentAccountCode(cashBank[0]!.code);
      }
    }
    if (histRes.ok) setHistoryJournals(histRes.data);
    if (conRes.ok) setContacts(conRes.data);
    if (balRes.ok) setContactBalances(balRes.data);
    if (saleRes.ok) setSaleDocs(saleRes.data);
    if (purRes.ok) setPurchaseDocs(purRes.data);
    if (empRes.ok) setEmployees(empRes.data);
    if (staffBalRes.ok) setStaffBalances(staffBalRes.data);
    if (salRes.ok) setSalaryAccruals(salRes.data);
  }, [paymentAccountCode, routeKind]);

  React.useEffect(() => {
    setDate(businessDate);
    setRows([makeEmptyRow(routeKind)]);
    setFormError('');
    setHistFrom('');
    setHistTo('');
    setHistSearch('');
    void loadData();
  }, [businessDate, loadData, routeKind]);

  const cashAccounts = React.useMemo(
    () => accounts.filter((a) => a.isCashBank && a.active),
    [accounts],
  );

  const expenseAccounts = React.useMemo(
    () => accounts.filter((a) => a.type === 'Expense' && !a.isProtectedControl && a.active),
    [accounts],
  );

  const accountMap = React.useMemo(() => {
    const map = new Map<string, AccountWithBalance>();
    for (const a of accounts) map.set(a.code, a);
    return map;
  }, [accounts]);

  const contactMap = React.useMemo(() => {
    const map = new Map<string, Contact>();
    for (const c of contacts) map.set(c.id, c);
    return map;
  }, [contacts]);

  const employeeMap = React.useMemo(() => {
    const map = new Map<string, Employee>();
    for (const e of employees) map.set(e.id, e);
    return map;
  }, [employees]);

  const contactBalanceMap = React.useMemo(() => {
    const map = new Map<string, ContactSideBalances>();
    for (const b of contactBalances) map.set(b.contactId, b);
    return map;
  }, [contactBalances]);

  const staffBalanceMap = React.useMemo(() => {
    const map = new Map<string, StaffBalanceSummary>();
    for (const s of staffBalances) map.set(s.employeeId, s);
    return map;
  }, [staffBalances]);

  const targetOptions = React.useMemo<ComboboxOption[]>(() => {
    if (routeKind === 'expenses') {
      return expenseAccounts.map((a) => ({
        value: a.code,
        label: a.name,
        code: a.code,
        meta: a.subGroup,
      }));
    }
    if (routeKind === 'staffPay') {
      return employees
        .filter((e) => e.active)
        .map((e) => {
          const bal = staffBalanceMap.get(e.id);
          return {
            value: e.id,
            label: e.name,
            code: e.code,
            meta: `${t('payments.types.salary')}: ${formatPaisa(bal?.salaryPayablePaisa ?? 0)}`,
          };
        });
    }
    return contacts
      .filter((c) => c.active)
      .map((c) => ({
        value: c.id,
        label: isUrdu && c.nameUr ? `${c.nameUr} (${c.name})` : c.name,
        code: c.code,
        meta: c.phone || c.address || undefined,
      }));
  }, [contacts, employees, expenseAccounts, isUrdu, routeKind, staffBalanceMap, t]);

  interface RowPreview {
    availablePaisa: number | null;
    allocation: PaymentAllocationResult | null;
    exceeds: boolean;
  }

  const rowPreviews = React.useMemo<RowPreview[]>(() => {
    const shadowDocs = new Map<string, number>();
    const shadowSalaries = new Map<string, number>();

    return rows.map((row) => {
      if (!row.targetId) return { availablePaisa: null, allocation: null, exceeds: false };
      const amtPaisa = safeMoneyPaisa(row.amount);

      if (row.transactionType === 'sale' || row.transactionType === 'purchase') {
        const docs = (row.transactionType === 'sale' ? saleDocs : purchaseDocs)
          .filter(
            (d) =>
              d.contactId === row.targetId &&
              !d.returned &&
              d.date <= date &&
              getDocumentOpenPaisa(d) > 0,
          )
          .sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));

        const items = docs.map((d) => ({
          docId: d.id,
          ref: d.ref,
          date: d.date,
          openPaisa: getDocumentOpenPaisa(d),
          isOpening: d.isOpening,
        }));
        const availablePaisa = items.reduce(
          (acc, it) => acc + Math.max(0, it.openPaisa - (shadowDocs.get(it.docId) ?? 0)),
          0,
        );
        const allocation = allocatePaymentOldestFirst(items, amtPaisa, shadowDocs);
        return {
          availablePaisa,
          allocation,
          exceeds: amtPaisa > 0 && allocation.unallocatedPaisa > 0,
        };
      }

      if (row.transactionType === 'salary' || row.transactionType === 'staffAdvanceOffset') {
        const accruals = salaryAccruals
          .filter(
            (s) => s.employeeId === row.targetId && s.date <= date && s.amountPaisa > s.paidPaisa,
          )
          .sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));
        const items = accruals.map((s) => ({
          docId: s.id,
          ref: s.ref,
          date: s.date,
          openPaisa: s.amountPaisa - s.paidPaisa,
          isOpening: false,
        }));
        const availablePaisa = items.reduce(
          (acc, it) => acc + Math.max(0, it.openPaisa - (shadowSalaries.get(it.docId) ?? 0)),
          0,
        );
        const allocation = allocatePaymentOldestFirst(items, amtPaisa, shadowSalaries);
        return {
          availablePaisa,
          allocation,
          exceeds: amtPaisa > 0 && allocation.unallocatedPaisa > 0,
        };
      }

      if (row.transactionType === 'clientRefund') {
        const avail = contactBalanceMap.get(row.targetId)?.customerAdvancePaisa ?? 0;
        return { availablePaisa: avail, allocation: null, exceeds: amtPaisa > avail };
      }

      if (row.transactionType === 'supplierRefund') {
        const avail = contactBalanceMap.get(row.targetId)?.supplierAdvancePaisa ?? 0;
        return { availablePaisa: avail, allocation: null, exceeds: amtPaisa > avail };
      }

      if (row.transactionType === 'staffAdvance') {
        const avail = staffBalanceMap.get(row.targetId)?.staffAdvancePaisa ?? 0;
        return { availablePaisa: avail, allocation: null, exceeds: false };
      }

      return { availablePaisa: null, allocation: null, exceeds: false };
    });
  }, [
    contactBalanceMap,
    date,
    purchaseDocs,
    rows,
    salaryAccruals,
    saleDocs,
    staffBalanceMap,
  ]);

  const totalBatchPaisa = React.useMemo(
    () => rows.reduce((acc, r) => acc + safeMoneyPaisa(r.amount), 0),
    [rows],
  );

  const handleSaveBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const nonEmptyRows = rows.filter(
      (r) => r.targetId || r.amount.trim() || r.narration.trim(),
    );
    if (nonEmptyRows.length === 0) {
      setFormError(t('payments.rowsRequired'));
      return;
    }

    const parsed = postPaymentBatchSchema.safeParse({
      routeKind,
      date,
      paymentAccountCode,
      rows: nonEmptyRows.map((r) => ({
        targetId: r.targetId,
        transactionType: r.transactionType,
        narration: r.narration,
        amount: r.amount.trim(),
      })),
    });

    if (!parsed.success) {
      setFormError(t(parsed.error.issues[0]?.message ?? 'payments.positiveAmountRequired'));
      return;
    }

    setSubmitting(true);
    const res = await erpService.postPaymentBatch(parsed.data, {
      requestId: createRequestId(),
    });
    setSubmitting(false);

    if (!res.ok) {
      setFormError(t(res.error.message));
      return;
    }

    showToast(t('payments.savedSuccess', { count: res.data.length }), 'success');
    setRows([makeEmptyRow(routeKind)]);
    await loadData();
  };

  const handlePostSalaryAccrual = async (e: React.FormEvent) => {
    e.preventDefault();
    setAccrualError('');

    const parsed = postSalaryAccrualSchema.safeParse({
      employeeId: accrualEmpId,
      date: accrualDate,
      amount: accrualAmount.trim(),
      note: accrualNote,
    });
    if (!parsed.success) {
      setAccrualError(t(parsed.error.issues[0]?.message ?? 'payments.positiveAmountRequired'));
      return;
    }

    setAccrualSubmitting(true);
    const res = await erpService.postSalaryAccrual(parsed.data, {
      requestId: createRequestId(),
    });
    setAccrualSubmitting(false);

    if (!res.ok) {
      setAccrualError(t(res.error.message));
      return;
    }

    showToast(t('payments.accrualSaved', { ref: res.data.ref }), 'success');
    setAccrualModalOpen(false);
    setAccrualAmount('');
    setAccrualNote('');
    await loadData();
  };

  const selectedSetoffBalances = setoffContactId
    ? contactBalanceMap.get(setoffContactId)
    : undefined;
  const maxSetoffPaisa = selectedSetoffBalances
    ? Math.min(selectedSetoffBalances.receivableArPaisa, selectedSetoffBalances.payableApPaisa)
    : 0;

  const handlePostPartySetoff = async (e: React.FormEvent) => {
    e.preventDefault();
    setSetoffError('');

    const parsed = postPartySetoffSchema.safeParse({
      contactId: setoffContactId,
      date: setoffDate,
      amount: setoffAmount.trim(),
      note: setoffNote,
    });
    if (!parsed.success) {
      setSetoffError(t(parsed.error.issues[0]?.message ?? 'payments.positiveAmountRequired'));
      return;
    }

    setSetoffSubmitting(true);
    const res = await erpService.postPartySetoff(parsed.data, {
      requestId: createRequestId(),
    });
    setSetoffSubmitting(false);

    if (!res.ok) {
      setSetoffError(t(res.error.message));
      return;
    }

    showToast(t('payments.setoffSaved', { ref: res.data.ref }), 'success');
    setSetoffModalOpen(false);
    setSetoffAmount('');
    setSetoffNote('');
    await loadData();
  };

  const targetColHeader =
    routeKind === 'expenses'
      ? t('payments.expenseCol')
      : routeKind === 'staffPay'
        ? t('payments.staffCol')
        : routeKind === 'partyReceipt' || routeKind === 'partyPayment'
          ? t('payments.partyCol')
          : routeKind === 'cashReceipt' || routeKind === 'customerPay'
            ? t('payments.customerCol')
            : t('payments.supplierCol');

  const allowedTypes = ALLOWED_TYPES_BY_KIND[routeKind];

  const gridColumns: Array<EditableGridColumn<PaymentDraftRow>> = [
    {
      key: 'target',
      header: targetColHeader,
      width: '24%',
      renderCell: (row, idx) => (
        <SearchCombobox
          options={targetOptions}
          value={row.targetId}
          onChange={(val) => {
            setRows((prev) =>
              prev.map((item, i) => (i === idx ? { ...item, targetId: val } : item)),
            );
            setFormError('');
          }}
          placeholder={targetColHeader}
          emptyText={t('common.noRecords')}
          ariaLabel={`${targetColHeader} ${idx + 1}`}
        />
      ),
      footer: t('common.total'),
    },
    {
      key: 'type',
      header: t('payments.typeCol'),
      width: '18%',
      renderCell: (row, idx) =>
        allowedTypes.length === 1 ? (
          <span className="text-[12px] text-muted">
            {t(`payments.types.${allowedTypes[0]}`)}
          </span>
        ) : (
          <Select
            value={row.transactionType}
            onChange={(e) => {
              const nextType = e.target.value as PaymentTransactionType;
              setRows((prev) =>
                prev.map((item, i) =>
                  i === idx ? { ...item, transactionType: nextType } : item,
                ),
              );
              setFormError('');
            }}
          >
            {allowedTypes.map((tp) => (
              <option key={tp} value={tp}>
                {t(`payments.types.${tp}`)}
              </option>
            ))}
          </Select>
        ),
    },
    {
      key: 'narration',
      header: t('payments.narrationCol'),
      width: '19%',
      renderCell: (row, idx) => (
        <Input
          type="text"
          value={row.narration}
          onChange={(e) => {
            const nextVal = e.target.value;
            setRows((prev) =>
              prev.map((item, i) => (i === idx ? { ...item, narration: nextVal } : item)),
            );
          }}
          placeholder={t('payments.narrationCol')}
        />
      ),
    },
    {
      key: 'balance',
      header: t('payments.balanceCol'),
      width: '12%',
      align: 'end',
      renderCell: (_row, idx) => {
        const preview = rowPreviews[idx];
        if (preview?.availablePaisa == null) {
          return <span className="text-muted">-</span>;
        }
        return (
          <span className="num font-medium text-navy">
            <bdi dir="ltr">{formatPaisa(preview.availablePaisa)}</bdi>
          </span>
        );
      },
    },
    {
      key: 'allocation',
      header: t('payments.allocCol'),
      width: '15%',
      renderCell: (_row, idx) => {
        const preview = rowPreviews[idx];
        if (!preview?.allocation) {
          return <span className="text-muted">-</span>;
        }
        if (preview.allocation.allocations.length === 0 && !preview.exceeds) {
          return <span className="text-[11.5px] text-muted">{t('payments.oldestFirst')}</span>;
        }
        return (
          <div className="space-y-0.5 text-[11px]">
            {preview.allocation.allocations.map((al) => (
              <div key={al.docId} dir="ltr" className="text-ink">
                {al.ref} · {formatPaisa(al.allocatedPaisa)}{' '}
                <span className="text-muted">
                  ({t('payments.afterDue', { amount: formatPaisa(al.openAfterPaisa) })})
                </span>
              </div>
            ))}
            {preview.exceeds ? (
              <div className="font-medium text-danger">{t('payments.exceedsOutstanding')}</div>
            ) : null}
          </div>
        );
      },
    },
    {
      key: 'amount',
      header: t('payments.amountCol'),
      width: '12%',
      align: 'end',
      renderCell: (row, idx) => (
        <Input
          type="number"
          dir="ltr"
          min="0"
          step="0.01"
          value={row.amount}
          onChange={(e) => {
            const nextAmt = e.target.value;
            setRows((prev) =>
              prev.map((item, i) => (i === idx ? { ...item, amount: nextAmt } : item)),
            );
            setFormError('');
          }}
          placeholder="0.00"
          aria-label={`${t('payments.amountCol')} ${idx + 1}`}
        />
      ),
      footer: <bdi dir="ltr">{formatPaisa(totalBatchPaisa)}</bdi>,
    },
  ];

  const filteredHistory = React.useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    return historyJournals.filter((j) => {
      if (histFrom && j.date < histFrom) return false;
      if (histTo && j.date > histTo) return false;
      if (!q) return true;
      const conName = j.contactId
        ? (contactMap.get(j.contactId)?.name ?? employeeMap.get(j.contactId)?.name ?? '')
        : '';
      return (
        j.ref.toLowerCase().includes(q) ||
        j.desc.toLowerCase().includes(q) ||
        conName.toLowerCase().includes(q)
      );
    });
  }, [contactMap, employeeMap, histFrom, histSearch, histTo, historyJournals]);

  const cashCodeSet = React.useMemo(
    () => new Set(cashAccounts.map((a) => a.code)),
    [cashAccounts],
  );

  const historyTotals = React.useMemo(() => {
    let rec = 0;
    let paid = 0;
    for (const j of filteredHistory) {
      for (const l of j.lines) {
        if (cashCodeSet.has(l.accountCode)) {
          rec += l.debitPaisa;
          paid += l.creditPaisa;
        }
      }
    }
    return { rec, paid };
  }, [cashCodeSet, filteredHistory]);

  const historyColumns: Array<DataTableColumn<JournalEntry>> = [
    {
      key: 'date',
      header: t('payments.date'),
      sortValue: (j) => j.date,
      render: (j) => (
        <span className="num text-muted">
          <bdi dir="ltr">{j.date}</bdi>
        </span>
      ),
      footer: t('common.total'),
    },
    {
      key: 'ref',
      header: t('opening.ref'),
      sortValue: (j) => j.ref,
      render: (j) => (
        <span className="font-semibold text-navy">
          <bdi dir="ltr">{j.ref}</bdi>
        </span>
      ),
    },
    {
      key: 'contact',
      header: t('payments.contactCol'),
      render: (j) => {
        if (!j.contactId) return <span className="text-muted">-</span>;
        const c = contactMap.get(j.contactId);
        if (c) return <span>{isUrdu && c.nameUr ? c.nameUr : c.name}</span>;
        const e = employeeMap.get(j.contactId);
        return <span>{e?.name ?? j.contactId}</span>;
      },
    },
    {
      key: 'desc',
      header: t('payments.narrationCol'),
      render: (j) => <span>{j.desc}</span>,
    },
    {
      key: 'account',
      header: t('payments.accountCol'),
      render: (j) => {
        const cashLine = j.lines.find((l) => cashCodeSet.has(l.accountCode));
        if (!cashLine) return <span className="text-muted">JV / Set-off</span>;
        return <span>{accountMap.get(cashLine.accountCode)?.name ?? cashLine.accountCode}</span>;
      },
    },
    {
      key: 'received',
      header: t('payments.receivedCol'),
      align: 'end',
      render: (j) => {
        const val = j.lines
          .filter((l) => cashCodeSet.has(l.accountCode))
          .reduce((acc, l) => acc + l.debitPaisa, 0);
        return (
          <span className="num">
            <bdi dir="ltr">{val > 0 ? formatPaisa(val) : '-'}</bdi>
          </span>
        );
      },
      footer: <bdi dir="ltr">{formatPaisa(historyTotals.rec)}</bdi>,
    },
    {
      key: 'paid',
      header: t('payments.paidCol'),
      align: 'end',
      render: (j) => {
        const val = j.lines
          .filter((l) => cashCodeSet.has(l.accountCode))
          .reduce((acc, l) => acc + l.creditPaisa, 0);
        return (
          <span className="num">
            <bdi dir="ltr">{val > 0 ? formatPaisa(val) : '-'}</bdi>
          </span>
        );
      },
      footer: <bdi dir="ltr">{formatPaisa(historyTotals.paid)}</bdi>,
    },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'end',
      render: (j) => (
        <Button type="button" size="sm" onClick={() => setViewedVoucher(j)}>
          {t('payments.viewVoucher')}
        </Button>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title={t(TITLE_KEY_BY_KIND[routeKind])}
        subtitle={t('payments.subtitle')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {routeKind === 'staffPay' ? (
              <Button
                type="button"
                onClick={() => {
                  const firstEmp = employees.find((e) => e.active);
                  setAccrualEmpId(firstEmp?.id ?? '');
                  setAccrualAmount(firstEmp?.salary ?? '');
                  setAccrualDate(businessDate);
                  setAccrualNote('');
                  setAccrualError('');
                  setAccrualModalOpen(true);
                }}
              >
                {t('payments.accrueSalary')}
              </Button>
            ) : null}
            {routeKind === 'partyReceipt' || routeKind === 'partyPayment' ? (
              <Button
                type="button"
                onClick={() => {
                  const firstParty = contacts.find((c) => c.active && c.isCustomer && c.isSupplier);
                  setSetoffContactId(firstParty?.id ?? '');
                  setSetoffDate(businessDate);
                  setSetoffAmount('');
                  setSetoffNote('');
                  setSetoffError('');
                  setSetoffModalOpen(true);
                }}
              >
                {t('payments.partySetoff')}
              </Button>
            ) : null}
          </div>
        }
      />

      <Panel title={t(TITLE_KEY_BY_KIND[routeKind])} padded>
        <form onSubmit={handleSaveBatch} className="space-y-4">
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            <FormField label={t('payments.date')} required>
              <Input
                type="date"
                max={businessDate}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </FormField>

            <FormField label={t('payments.paymentAccount')} required>
              <Select
                value={paymentAccountCode}
                onChange={(e) => setPaymentAccountCode(e.target.value)}
              >
                {cashAccounts.map((acc) => (
                  <option key={acc.code} value={acc.code}>
                    {acc.code} · {acc.name} ({formatPaisa(acc.balancePaisa)})
                  </option>
                ))}
              </Select>
            </FormField>
          </div>

          <EditableGrid
            columns={gridColumns}
            rows={rows}
            getRowKey={(r) => r.rowKey}
            onAddRow={() => setRows((prev) => [...prev, makeEmptyRow(routeKind)])}
            onRemoveRow={(idx) =>
              setRows((prev) => {
                const next = prev.filter((_, i) => i !== idx);
                return next.length > 0 ? next : [makeEmptyRow(routeKind)];
              })
            }
            addRowLabel={t('common.addRow')}
            removeRowLabel={t('common.remove')}
            minHeightClass="min-h-[200px] max-h-[45vh]"
            tableMinWidthClass="min-w-[880px]"
          />

          {formError ? (
            <div
              role="alert"
              className="rounded-[5px] border border-[#f5c2c7] bg-[#fef2f2] px-3 py-2 text-[12.5px] text-danger"
            >
              {formError}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" disabled={submitting}>
              {t('payments.saveBatch')}
            </Button>
            <Button
              type="button"
              onClick={() => {
                setRows([makeEmptyRow(routeKind)]);
                setFormError('');
              }}
            >
              {t('payments.newBatch')}
            </Button>
          </div>
        </form>
      </Panel>

      <Panel title={t('payments.historyTitle')}>
        <DataTable
          columns={historyColumns}
          rows={filteredHistory}
          getRowKey={(j) => j.id}
          emptyText={t('common.noRecords')}
          toolbar={
            <DateRangeFilter
              from={histFrom}
              to={histTo}
              search={histSearch}
              onFromChange={setHistFrom}
              onToChange={setHistTo}
              onSearchChange={setHistSearch}
              onToday={() => {
                setHistFrom(businessDate);
                setHistTo(businessDate);
              }}
              onReset={() => {
                setHistFrom('');
                setHistTo('');
                setHistSearch('');
              }}
            />
          }
        />
      </Panel>

      <Dialog open={accrualModalOpen} onOpenChange={setAccrualModalOpen}>
        <DialogContent className="w-[min(520px,94vw)]">
          <DialogHeader>
            <DialogTitle>{t('payments.accrueSalaryTitle')}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handlePostSalaryAccrual}>
            <DialogBody className="space-y-3">
              <FormField label={t('payments.staffCol')} required>
                <Select
                  value={accrualEmpId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setAccrualEmpId(nextId);
                    const found = employeeMap.get(nextId);
                    if (found) setAccrualAmount(found.salary);
                  }}
                >
                  {employees
                    .filter((e) => e.active)
                    .map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.code} · {emp.name}
                      </option>
                    ))}
                </Select>
              </FormField>

              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label={t('payments.date')} required>
                  <Input
                    type="date"
                    max={businessDate}
                    value={accrualDate}
                    onChange={(e) => setAccrualDate(e.target.value)}
                  />
                </FormField>
                <FormField label={t('payments.salaryAmount')} required>
                  <Input
                    type="number"
                    dir="ltr"
                    min="0.01"
                    step="0.01"
                    value={accrualAmount}
                    onChange={(e) => setAccrualAmount(e.target.value)}
                  />
                </FormField>
              </div>

              <FormField label={t('payments.narrationCol')}>
                <Input
                  type="text"
                  value={accrualNote}
                  onChange={(e) => setAccrualNote(e.target.value)}
                  placeholder={t('payments.narrationCol')}
                />
              </FormField>

              {accrualError ? (
                <div
                  role="alert"
                  className="rounded-[5px] border border-[#f5c2c7] bg-[#fef2f2] px-3 py-2 text-[12px] text-danger"
                >
                  {accrualError}
                </div>
              ) : null}
            </DialogBody>
            <DialogFooter>
              <Button type="button" onClick={() => setAccrualModalOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" variant="primary" disabled={accrualSubmitting}>
                {t('payments.postAccrual')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={setoffModalOpen} onOpenChange={setSetoffModalOpen}>
        <DialogContent className="w-[min(560px,94vw)]">
          <DialogHeader>
            <DialogTitle>{t('payments.partySetoffTitle')}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handlePostPartySetoff}>
            <DialogBody className="space-y-3">
              <div className="rounded-[6px] border border-[#dce6f2] bg-[#f4f8fc] px-3 py-2 text-[12px] text-navy">
                {t('payments.setoffCallout')}
              </div>

              <FormField label={t('payments.partyCol')} required>
                <SearchCombobox
                  options={targetOptions}
                  value={setoffContactId}
                  onChange={(val) => {
                    setSetoffContactId(val);
                    setSetoffError('');
                  }}
                  placeholder={t('payments.partyCol')}
                  emptyText={t('common.noRecords')}
                  ariaLabel={t('payments.partyCol')}
                />
              </FormField>

              {selectedSetoffBalances ? (
                <div className="grid grid-cols-3 gap-2 rounded-[6px] border border-line bg-brand-tint p-2.5 text-[12px]">
                  <div>
                    <div className="text-[11px] text-muted">{t('payments.receivableSide')}</div>
                    <div className="num font-semibold text-navy">
                      <bdi dir="ltr">{formatPaisa(selectedSetoffBalances.receivableArPaisa)}</bdi>
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-muted">{t('payments.payableSide')}</div>
                    <div className="num font-semibold text-navy">
                      <bdi dir="ltr">{formatPaisa(selectedSetoffBalances.payableApPaisa)}</bdi>
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-muted">{t('payments.maxSetoff')}</div>
                    <div className="num font-semibold text-brand">
                      <bdi dir="ltr">{formatPaisa(maxSetoffPaisa)}</bdi>
                    </div>
                  </div>
                </div>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label={t('payments.date')} required>
                  <Input
                    type="date"
                    max={businessDate}
                    value={setoffDate}
                    onChange={(e) => setSetoffDate(e.target.value)}
                  />
                </FormField>
                <FormField label={t('payments.setoffAmount')} required>
                  <Input
                    type="number"
                    dir="ltr"
                    min="0.01"
                    step="0.01"
                    value={setoffAmount}
                    onChange={(e) => setSetoffAmount(e.target.value)}
                  />
                </FormField>
              </div>

              <FormField label={t('payments.narrationCol')}>
                <Input
                  type="text"
                  value={setoffNote}
                  onChange={(e) => setSetoffNote(e.target.value)}
                  placeholder={t('payments.narrationCol')}
                />
              </FormField>

              {setoffError ? (
                <div
                  role="alert"
                  className="rounded-[5px] border border-[#f5c2c7] bg-[#fef2f2] px-3 py-2 text-[12px] text-danger"
                >
                  {setoffError}
                </div>
              ) : null}
            </DialogBody>
            <DialogFooter>
              <Button type="button" onClick={() => setSetoffModalOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" variant="primary" disabled={setoffSubmitting}>
                {t('payments.postSetoff')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!viewedVoucher} onOpenChange={(open) => !open && setViewedVoucher(null)}>
        <DialogContent className="w-[min(640px,95vw)]">
          <DialogHeader>
            <DialogTitle>
              {t('payments.voucherTitle', { ref: viewedVoucher?.ref ?? '' })}
            </DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-3">
            {viewedVoucher ? (
              <>
                <div className="text-[12.5px] text-muted">
                  <bdi dir="ltr">{viewedVoucher.date}</bdi> · {viewedVoucher.desc}
                </div>
                <table className="w-full border-collapse rounded-[6px] border border-line text-[12.5px] tabular-nums">
                  <thead>
                    <tr className="border-b border-line bg-table-head text-table-head-text">
                      <th className="px-3 py-2.5 text-start">{t('payments.accountCol')}</th>
                      <th className="num px-3 py-2.5 text-end">{t('opening.debitTotal')}</th>
                      <th className="num px-3 py-2.5 text-end">{t('opening.creditTotal')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {viewedVoucher.lines.map((l, idx) => (
                      <tr key={idx} className="border-b border-line-soft last:border-b-0">
                        <td className="px-3 py-2.5">
                          <bdi dir="ltr">{l.accountCode}</bdi> ·{' '}
                          {accountMap.get(l.accountCode)?.name ?? l.accountCode}
                        </td>
                        <td className="num px-3 py-2.5 text-end">
                          <bdi dir="ltr">{l.debitPaisa > 0 ? formatPaisa(l.debitPaisa) : '-'}</bdi>
                        </td>
                        <td className="num px-3 py-2.5 text-end">
                          <bdi dir="ltr">{l.creditPaisa > 0 ? formatPaisa(l.creditPaisa) : '-'}</bdi>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="primary" onClick={() => setViewedVoucher(null)}>
              {t('common.close')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

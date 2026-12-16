import * as React from 'react';
import Decimal from 'decimal.js';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  PROTECTED_CONTROL_CODES,
  formatPaisa,
  toMinorUnits,
  type AccountWithBalance,
  type VoucherType,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import { createRequestId } from '@/lib/utils';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { FormField } from '@/components/common/FormField';
import { EditableGrid, type EditableGridColumn } from '@/components/common/EditableGrid';
import { SearchCombobox, type ComboboxOption } from '@/components/ui/combobox';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Button } from '@/components/ui/button';

export interface VoucherEntryPageProps {
  voucherType: VoucherType;
}

interface VoucherDraftRow {
  rowKey: string;
  accountCode: string;
  note: string;
  debit: string;
  credit: string;
}

const ROUTE_KEY_BY_TYPE: Record<VoucherType, string> = {
  JV: 'jv24',
  CPV: 'cpv24',
  CRV: 'crv24',
  BPV: 'bpv24',
  BRV: 'brv24',
};

function makeEmptyRow(): VoucherDraftRow {
  return {
    rowKey: `vrow_${createRequestId().slice(0, 8)}`,
    accountCode: '',
    note: '',
    debit: '',
    credit: '',
  };
}

function parseMoneySafe(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  try {
    const d = new Decimal(trimmed);
    if (!d.isFinite() || d.lt(0) || d.decimalPlaces() > 2) return 0;
    return toMinorUnits(d);
  } catch {
    return 0;
  }
}

export function VoucherEntryPage({ voucherType }: VoucherEntryPageProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const settings = useAppStore((s) => s.settings);
  const showToast = useAppStore((s) => s.showToast);
  const setUnsavedDraft = useAppStore((s) => s.setUnsavedDraft);

  const isJv = voucherType === 'JV';
  const isCash = voucherType === 'CPV' || voucherType === 'CRV';
  const isPay = voucherType === 'CPV' || voucherType === 'BPV';
  const defaultDate = settings?.businessDate ?? new Date().toISOString().slice(0, 10);

  const [accounts, setAccounts] = React.useState<AccountWithBalance[]>([]);
  const [voucherDate, setVoucherDate] = React.useState(defaultDate);
  const [cashBankAccountCode, setCashBankAccountCode] = React.useState('1000');
  const [narration, setNarration] = React.useState('');
  const [rows, setRows] = React.useState<VoucherDraftRow[]>(() =>
    isJv ? [makeEmptyRow(), makeEmptyRow()] : [makeEmptyRow()],
  );
  const [formError, setFormError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [requestId, setRequestId] = React.useState(() => createRequestId());

  const loadAccounts = React.useCallback(async () => {
    const res = await erpService.listAccounts();
    if (res.ok) setAccounts(res.data);
  }, []);

  React.useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  React.useEffect(() => {
    const dirty = rows.some((r) => Boolean(r.accountCode || r.debit.trim() || r.credit.trim() || r.note.trim()));
    setUnsavedDraft(dirty);
    return () => setUnsavedDraft(false);
  }, [rows, setUnsavedDraft]);

  React.useEffect(() => {
    setVoucherDate(settings?.businessDate ?? new Date().toISOString().slice(0, 10));
    setFormError(null);
    setNarration('');
    setRows(voucherType === 'JV' ? [makeEmptyRow(), makeEmptyRow()] : [makeEmptyRow()]);
    setRequestId(createRequestId());
  }, [voucherType, settings?.businessDate]);

  const cashBankOptions = React.useMemo(() => {
    const list = accounts.filter(
      (a) => a.active && a.isCashBank && (isCash ? a.code === '1000' : a.code !== '1000'),
    );
    return list;
  }, [accounts, isCash]);

  React.useEffect(() => {
    if (!isJv && cashBankOptions.length > 0) {
      if (!cashBankOptions.some((a) => a.code === cashBankAccountCode)) {
        setCashBankAccountCode(cashBankOptions[0]!.code);
      }
    }
  }, [isJv, cashBankOptions, cashBankAccountCode]);

  const manualAccountOptions: ComboboxOption[] = React.useMemo(() => {
    return accounts
      .filter(
        (a) =>
          a.active &&
          !a.isProtectedControl &&
          !PROTECTED_CONTROL_CODES.has(a.code) &&
          a.code !== '6000' &&
          (isJv || !a.isCashBank),
      )
      .map((a) => ({
        value: a.code,
        label: `${a.code} · ${a.name}`,
        code: a.code,
        meta: a.subGroup,
      }));
  }, [accounts, isJv]);

  const totalDebitPaisa = React.useMemo(() => {
    if (!isJv && !isPay) {
      return rows.reduce((acc, r) => acc + parseMoneySafe(r.credit), 0);
    }
    return rows.reduce((acc, r) => acc + parseMoneySafe(r.debit), 0);
  }, [rows, isJv, isPay]);

  const totalCreditPaisa = React.useMemo(() => {
    if (!isJv) return totalDebitPaisa;
    return rows.reduce((acc, r) => acc + parseMoneySafe(r.credit), 0);
  }, [rows, isJv, totalDebitPaisa]);

  const jvDiffPaisa = totalDebitPaisa - totalCreditPaisa;

  function resetForm() {
    setVoucherDate(settings?.businessDate ?? new Date().toISOString().slice(0, 10));
    setNarration('');
    setRows(isJv ? [makeEmptyRow(), makeEmptyRow()] : [makeEmptyRow()]);
    setFormError(null);
    setRequestId(createRequestId());
  }

  function updateRow(idx: number, patch: Partial<VoucherDraftRow>) {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    const nonEmpty = rows.filter(
      (r) => r.accountCode || r.note.trim() || r.debit.trim() || r.credit.trim(),
    );
    if (nonEmpty.length === 0) {
      setFormError(t('accounts.rowsRequired'));
      return;
    }

    setSaving(true);
    try {
      const res = await erpService.postVoucher(
        {
          voucherType,
          date: voucherDate,
          cashBankAccountCode: isJv ? undefined : cashBankAccountCode,
          narration: narration.trim(),
          rows: nonEmpty.map((r) => ({
            accountCode: r.accountCode,
            note: r.note.trim(),
            debit: isJv || isPay ? r.debit.trim() || '0' : '0',
            credit: isJv || !isPay ? r.credit.trim() || '0' : '0',
          })),
        },
        { requestId },
      );

      if (!res.ok) {
        setFormError(t(res.error.message, res.error.message));
        return;
      }

      showToast(`${t('common.savedSuccess')} · ${res.data.ref}`, 'success');
      resetForm();
      await loadAccounts();
    } finally {
      setSaving(false);
    }
  }

  const columns: Array<EditableGridColumn<VoucherDraftRow>> = [
    {
      key: 'account',
      header: t('accounts.accountName'),
      width: '32%',
      renderCell: (row, idx) => (
        <SearchCombobox
          options={manualAccountOptions}
          value={row.accountCode}
          placeholder={t('accounts.selectAccountPlaceholder')}
          emptyText={t('common.noRecords')}
          onChange={(val) => updateRow(idx, { accountCode: val })}
        />
      ),
      footer: <span>{t('common.total')}</span>,
    },
    {
      key: 'note',
      header: t('accounts.lineNote'),
      width: '28%',
      renderCell: (row, idx) => (
        <Input
          value={row.note}
          placeholder={t('accounts.lineNote')}
          onChange={(e) => updateRow(idx, { note: e.target.value })}
        />
      ),
    },
    ...(isJv
      ? [
          {
            key: 'debit',
            header: t('accounts.debitDr'),
            width: '18%',
            align: 'end' as const,
            renderCell: (row: VoucherDraftRow, idx: number) => (
              <Input
                type="number"
                min="0"
                step="0.01"
                value={row.debit}
                placeholder="0.00"
                onChange={(e) =>
                  updateRow(idx, {
                    debit: e.target.value,
                    credit: Number(e.target.value) > 0 ? '' : row.credit,
                  })
                }
              />
            ),
            footer: <bdi dir="ltr">{formatPaisa(totalDebitPaisa)}</bdi>,
          },
          {
            key: 'credit',
            header: t('accounts.creditCr'),
            width: '18%',
            align: 'end' as const,
            renderCell: (row: VoucherDraftRow, idx: number) => (
              <Input
                type="number"
                min="0"
                step="0.01"
                value={row.credit}
                placeholder="0.00"
                onChange={(e) =>
                  updateRow(idx, {
                    credit: e.target.value,
                    debit: Number(e.target.value) > 0 ? '' : row.debit,
                  })
                }
              />
            ),
            footer: <bdi dir="ltr">{formatPaisa(totalCreditPaisa)}</bdi>,
          },
        ]
      : [
          {
            key: 'amount',
            header: isPay ? t('accounts.paidDr') : t('accounts.receivedCr'),
            width: '28%',
            align: 'end' as const,
            renderCell: (row: VoucherDraftRow, idx: number) => (
              <Input
                type="number"
                min="0.01"
                step="0.01"
                value={isPay ? row.debit : row.credit}
                placeholder="0.00"
                onChange={(e) =>
                  updateRow(
                    idx,
                    isPay ? { debit: e.target.value, credit: '' } : { credit: e.target.value, debit: '' },
                  )
                }
              />
            ),
            footer: <bdi dir="ltr">{formatPaisa(totalDebitPaisa)}</bdi>,
          },
        ]),
  ];

  const routeKey = ROUTE_KEY_BY_TYPE[voucherType];

  return (
    <div>
      <PageHeader
        title={t(`routes.${routeKey}`)}
        subtitle={t(`routeSummaries.${routeKey}`)}
        actions={
          <Button type="button" size="sm" onClick={() => navigate('/accounts/daily-transactions')}>
            {t('routes.daily24')}
          </Button>
        }
      />

      <Panel title={t(`routes.${routeKey}`)}>
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-4">
            <FormField label={t('common.date')} htmlFor="vch-date" required>
              <Input
                id="vch-date"
                type="date"
                value={voucherDate}
                max={defaultDate}
                onChange={(e) => setVoucherDate(e.target.value)}
              />
            </FormField>

            <FormField label={t('accounts.voucherRef')} htmlFor="vch-ref">
              <Input
                id="vch-ref"
                value={t('purchase.autoNumber')}
                readOnly
              />
            </FormField>

            {!isJv ? (
              <FormField
                label={isCash ? t('accounts.cashAccount') : t('accounts.bankAccount')}
                htmlFor="vch-pay-acc"
                required
              >
                <Select
                  id="vch-pay-acc"
                  value={cashBankAccountCode}
                  onChange={(e) => setCashBankAccountCode(e.target.value)}
                >
                  {cashBankOptions.map((a) => (
                    <option key={a.code} value={a.code}>
                      {`${a.code} · ${a.name} (${formatPaisa(a.balancePaisa)})`}
                    </option>
                  ))}
                </Select>
              </FormField>
            ) : null}

            <FormField
              label={t('accounts.narration')}
              htmlFor="vch-narration"
              required
              className={isJv ? 'md:col-span-2' : undefined}
            >
              <Input
                id="vch-narration"
                value={narration}
                placeholder={t(`routes.${routeKey}`)}
                onChange={(e) => setNarration(e.target.value)}
              />
            </FormField>
          </div>

          <EditableGrid
            columns={columns}
            rows={rows}
            getRowKey={(r) => r.rowKey}
            onAddRow={() => setRows((prev) => [...prev, makeEmptyRow()])}
            onRemoveRow={(idx) =>
              setRows((prev) => {
                const next = prev.filter((_, i) => i !== idx);
                if (next.length === 0) return isJv ? [makeEmptyRow(), makeEmptyRow()] : [makeEmptyRow()];
                return next;
              })
            }
            addRowLabel={t('common.addRow')}
            removeRowLabel={t('common.delete')}
          />

          {formError ? (
            <div role="alert" className="text-[12.5px] font-medium text-danger">
              {formError}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button type="button" onClick={resetForm}>
              {t('accounts.newVoucher')}
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {t('common.save')}
            </Button>
            <Button type="button" onClick={resetForm}>
              {t('common.cancel')}
            </Button>
            {isJv ? (
              <span
                className={`text-[12.5px] font-medium ${jvDiffPaisa === 0 ? 'text-muted' : 'text-danger'}`}
              >
                {t('accounts.difference')}:{' '}
                <bdi dir="ltr">{formatPaisa(Math.abs(jvDiffPaisa))}</bdi>
                {jvDiffPaisa !== 0 ? ` · ${t('accounts.unbalanced')}` : ''}
              </span>
            ) : null}
            <span className="ms-auto text-[12px] text-muted">{t('accounts.postedReadOnlyHint')}</span>
          </div>
        </form>
      </Panel>
    </div>
  );
}

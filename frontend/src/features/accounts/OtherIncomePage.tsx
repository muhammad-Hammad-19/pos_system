import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  PROTECTED_CONTROL_CODES,
  formatPaisa,
  type AccountWithBalance,
  type Contact,
  type JournalEntry,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import { createRequestId } from '@/lib/utils';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { FormField } from '@/components/common/FormField';
import { SearchCombobox, type ComboboxOption } from '@/components/ui/combobox';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { JournalVoucherModal } from './JournalVoucherModal';

export function OtherIncomePage() {
  const { t } = useTranslation();
  const settings = useAppStore((s) => s.settings);
  const showToast = useAppStore((s) => s.showToast);
  const businessDate = settings?.businessDate ?? new Date().toISOString().slice(0, 10);

  const [accounts, setAccounts] = React.useState<AccountWithBalance[]>([]);
  const [contacts, setContacts] = React.useState<Contact[]>([]);
  const [journals, setJournals] = React.useState<JournalEntry[]>([]);

  const [date, setDate] = React.useState(businessDate);
  const [incomeAccountCode, setIncomeAccountCode] = React.useState('4100');
  const [receiptMode, setReceiptMode] = React.useState<'cash_bank' | 'receivable'>('cash_bank');
  const [cashBankAccountCode, setCashBankAccountCode] = React.useState('1000');
  const [contactId, setContactId] = React.useState('');
  const [amount, setAmount] = React.useState('');
  const [note, setNote] = React.useState('');
  const [formError, setFormError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [modalEntry, setModalEntry] = React.useState<JournalEntry | null>(null);

  const loadData = React.useCallback(async () => {
    const [accRes, conRes, jrnRes] = await Promise.all([
      erpService.listAccounts(),
      erpService.listContacts('customer'),
      erpService.listJournalEntries(),
    ]);
    if (accRes.ok) setAccounts(accRes.data);
    if (conRes.ok) setContacts(conRes.data);
    if (jrnRes.ok) setJournals(jrnRes.data);
  }, []);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  const incomeAccounts = React.useMemo(
    () =>
      accounts.filter(
        (a) =>
          a.active &&
          a.type === 'Income' &&
          !a.isProtectedControl &&
          !PROTECTED_CONTROL_CODES.has(a.code),
      ),
    [accounts],
  );

  const cashBankAccounts = React.useMemo(
    () => accounts.filter((a) => a.active && a.isCashBank),
    [accounts],
  );

  const customerOptions: ComboboxOption[] = React.useMemo(
    () =>
      contacts
        .filter((c) => c.active && c.isCustomer)
        .map((c) => ({
          value: c.id,
          label: `${c.code} · ${c.name}`,
          code: c.code,
          meta: c.phone,
        })),
    [contacts],
  );

  const incomeHistory = React.useMemo(
    () =>
      journals
        .filter((j) => j.ref.startsWith('INC-'))
        .slice()
        .reverse(),
    [journals],
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      const res = await erpService.postOtherIncome(
        {
          date,
          incomeAccountCode,
          receiptMode,
          cashBankAccountCode: receiptMode === 'cash_bank' ? cashBankAccountCode : undefined,
          contactId: receiptMode === 'receivable' ? contactId : undefined,
          amount,
          note: note.trim(),
        },
        { requestId: createRequestId() },
      );
      if (!res.ok) {
        setFormError(t(res.error.message, res.error.message));
        return;
      }
      showToast(`${t('common.savedSuccess')} · ${res.data.ref}`, 'success');
      setAmount('');
      setNote('');
      await loadData();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <PageHeader title={t('routes.otherIncome')} subtitle={t('routeSummaries.otherIncome')} />

      <Panel title={t('routes.otherIncome')}>
        <form onSubmit={handleSubmit} className="grid gap-4 md:grid-cols-3">
          <FormField label={t('common.date')} htmlFor="inc-date" required>
            <Input
              id="inc-date"
              type="date"
              value={date}
              max={businessDate}
              onChange={(e) => setDate(e.target.value)}
            />
          </FormField>

          <FormField label={t('accounts.incomeAccount')} htmlFor="inc-acc" required>
            <Select
              id="inc-acc"
              value={incomeAccountCode}
              onChange={(e) => setIncomeAccountCode(e.target.value)}
            >
              {incomeAccounts.map((a) => (
                <option key={a.code} value={a.code}>
                  {`${a.code} · ${a.name}`}
                </option>
              ))}
            </Select>
          </FormField>

          <FormField label={t('accounts.receiptMode')} htmlFor="inc-mode" required>
            <Select
              id="inc-mode"
              value={receiptMode}
              onChange={(e) => setReceiptMode(e.target.value as 'cash_bank' | 'receivable')}
            >
              <option value="cash_bank">{t('accounts.directCashBank')}</option>
              <option value="receivable">{t('accounts.customerReceivableMode')}</option>
            </Select>
          </FormField>

          {receiptMode === 'cash_bank' ? (
            <FormField label={t('purchase.paymentAccount')} htmlFor="inc-cash" required>
              <Select
                id="inc-cash"
                value={cashBankAccountCode}
                onChange={(e) => setCashBankAccountCode(e.target.value)}
              >
                {cashBankAccounts.map((a) => (
                  <option key={a.code} value={a.code}>
                    {`${a.code} · ${a.name} (${formatPaisa(a.balancePaisa)})`}
                  </option>
                ))}
              </Select>
            </FormField>
          ) : (
            <FormField label={t('sale.customer')} htmlFor="inc-customer" required>
              <SearchCombobox
                options={customerOptions}
                value={contactId}
                placeholder={t('payments.selectContactPlaceholder')}
                emptyText={t('common.noRecords')}
                onChange={setContactId}
              />
            </FormField>
          )}

          <FormField label={t('payments.amount')} htmlFor="inc-amt" required>
            <Input
              id="inc-amt"
              type="number"
              min="0.01"
              step="0.01"
              value={amount}
              placeholder="0.00"
              onChange={(e) => setAmount(e.target.value)}
            />
          </FormField>

          <FormField label={t('accounts.narration')} htmlFor="inc-note" required>
            <Input
              id="inc-note"
              value={note}
              placeholder={t('accounts.narration')}
              onChange={(e) => setNote(e.target.value)}
            />
          </FormField>

          {formError ? (
            <div role="alert" className="md:col-span-3 text-[12.5px] font-medium text-danger">
              {formError}
            </div>
          ) : null}

          <div className="md:col-span-3">
            <Button type="submit" variant="primary" disabled={saving}>
              {t('common.save')}
            </Button>
          </div>
        </form>
      </Panel>

      <Panel title={t('accounts.otherIncomeHistory')}>
        <div className="overflow-auto rounded-[6px] border border-line">
          <table className="w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-table-head text-table-head-text">
                <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('common.date')}</th>
                <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.voucherRef')}</th>
                <th className="px-3 py-2.5 text-start font-semibold">{t('accounts.narration')}</th>
                <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('payments.amount')}</th>
                <th className="whitespace-nowrap px-3 py-2.5 text-center font-semibold">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {incomeHistory.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-muted">
                    {t('common.noRecords')}
                  </td>
                </tr>
              ) : (
                incomeHistory.map((j) => (
                  <tr key={j.id} className="border-t border-line-soft even:bg-row-alt hover:bg-brand-tint/50">
                    <td className="num whitespace-nowrap px-3 py-2.5"><bdi dir="ltr">{j.date}</bdi></td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink"><bdi dir="ltr">{j.ref}</bdi></td>
                    <td className="px-3 py-2.5">{j.desc}</td>
                    <td className="num px-3 py-2.5 text-end">
                      <bdi dir="ltr">{formatPaisa(j.lines.reduce((acc, l) => acc + l.debitPaisa, 0))}</bdi>
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <Button type="button" size="sm" onClick={() => setModalEntry(j)}>
                        {t('common.view')}
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Panel>

      <JournalVoucherModal
        entry={modalEntry}
        accounts={accounts}
        open={Boolean(modalEntry)}
        onOpenChange={(open) => {
          if (!open) setModalEntry(null);
        }}
      />
    </div>
  );
}

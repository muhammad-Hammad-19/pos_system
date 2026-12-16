import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRightLeft } from 'lucide-react';
import { formatPaisa, type AccountWithBalance, type JournalEntry } from '@shared/index';
import { erpService } from '@/services/erpService';
import { createRequestId } from '@/lib/utils';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { FormField } from '@/components/common/FormField';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { JournalVoucherModal } from './JournalVoucherModal';

export function BankAccountsPage() {
  const { t } = useTranslation();
  const settings = useAppStore((s) => s.settings);
  const showToast = useAppStore((s) => s.showToast);
  const businessDate = settings?.businessDate ?? new Date().toISOString().slice(0, 10);

  const [accounts, setAccounts] = React.useState<AccountWithBalance[]>([]);
  const [journals, setJournals] = React.useState<JournalEntry[]>([]);
  const [loading, setLoading] = React.useState(true);

  const [transferDate, setTransferDate] = React.useState(businessDate);
  const [fromCode, setFromCode] = React.useState('1000');
  const [toCode, setToCode] = React.useState('1010');
  const [amount, setAmount] = React.useState('');
  const [note, setNote] = React.useState('');
  const [formError, setFormError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [modalEntry, setModalEntry] = React.useState<JournalEntry | null>(null);
  const [historyAccountCode, setHistoryAccountCode] = React.useState<string | null>(null);

  const loadData = React.useCallback(async () => {
    setLoading(true);
    try {
      const [accRes, jrnRes] = await Promise.all([
        erpService.listAccounts(),
        erpService.listJournalEntries(),
      ]);
      if (accRes.ok) setAccounts(accRes.data);
      if (jrnRes.ok) setJournals(jrnRes.data);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  const cashBankAccounts = React.useMemo(
    () => accounts.filter((a) => a.isCashBank && a.active),
    [accounts],
  );

  const transfers = React.useMemo(
    () =>
      journals
        .filter((j) => j.ref.startsWith('TRF-'))
        .slice()
        .reverse(),
    [journals],
  );

  const historyAccount = React.useMemo(
    () => (historyAccountCode ? accounts.find((a) => a.code === historyAccountCode) ?? null : null),
    [accounts, historyAccountCode],
  );

  const historyRows = React.useMemo(() => {
    if (!historyAccount) return [];
    let runningBalance = 0;
    return journals
      .filter((j) => j.lines.some((l) => l.accountCode === historyAccount.code))
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))
      .map((j) => {
        const lines = j.lines.filter((l) => l.accountCode === historyAccount.code);
        const receivedPaisa = lines.reduce((sum, l) => sum + l.debitPaisa, 0);
        const paidPaisa = lines.reduce((sum, l) => sum + l.creditPaisa, 0);
        runningBalance += receivedPaisa - paidPaisa;
        return {
          id: j.id,
          date: j.date,
          ref: j.ref,
          desc: j.desc,
          receivedPaisa,
          paidPaisa,
          runningBalance,
        };
      });
  }, [historyAccount, journals]);

  async function handleTransfer(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      const res = await erpService.postAccountTransfer(
        {
          date: transferDate,
          fromAccountCode: fromCode,
          toAccountCode: toCode,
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
      <PageHeader
        title={t('routes.bankAccounts24')}
        subtitle={t('routeSummaries.bankAccounts24')}
      />

      {historyAccount ? (
        <Panel
          title={`${historyAccount.name} — ${t('accounts.transactionHistory')}`}
          className="mb-5"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="text-[13px] font-semibold text-ink">
              {t('accounts.currentBalance')}:{' '}
              <span className={historyAccount.balancePaisa < 0 ? 'text-danger' : 'text-ink'}>
                <bdi dir="ltr">{formatPaisa(historyAccount.balancePaisa)}</bdi>
              </span>
            </div>
            <Button type="button" size="sm" onClick={() => setHistoryAccountCode(null)}>
              {t('common.close')}
            </Button>
          </div>
          <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
            <table className="w-full border-collapse text-[12.5px]">
              <thead>
                <tr className="bg-table-head text-table-head-text">
                  <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('common.date')}</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.voucherRef')}</th>
                  <th className="px-3 py-2.5 text-start font-semibold">{t('accounts.narration')}</th>
                  <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.moneyReceived')}</th>
                  <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.moneyPaid')}</th>
                  <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.runningBalance')}</th>
                </tr>
              </thead>
              <tbody>
                {historyRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-muted">
                      {t('common.noRecords')}
                    </td>
                  </tr>
                ) : (
                  historyRows.map((row) => (
                    <tr key={row.id} className="border-t border-line-soft even:bg-row-alt">
                      <td className="num whitespace-nowrap px-3 py-2"><bdi dir="ltr">{row.date}</bdi></td>
                      <td className="whitespace-nowrap px-3 py-2 font-medium text-ink"><bdi dir="ltr">{row.ref}</bdi></td>
                      <td className="px-3 py-2">{row.desc}</td>
                      <td className="num px-3 py-2 text-end"><bdi dir="ltr">{formatPaisa(row.receivedPaisa)}</bdi></td>
                      <td className="num px-3 py-2 text-end"><bdi dir="ltr">{formatPaisa(row.paidPaisa)}</bdi></td>
                      <td className={`num px-3 py-2 text-end font-semibold ${row.runningBalance < 0 ? 'text-danger' : 'text-ink'}`}>
                        <bdi dir="ltr">{formatPaisa(row.runningBalance)}</bdi>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        <Panel title={t('accounts.cashBankDirectory')}>
          {loading ? (
            <div className="py-8 text-center text-[13px] text-muted">{t('common.loading')}</div>
          ) : (
            <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-table-head text-table-head-text">
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.accountCode')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.accountName')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.currentBalance')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-center font-semibold">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {cashBankAccounts.map((a) => (
                    <tr key={a.code} className="border-t border-line-soft even:bg-row-alt hover:bg-brand-tint/50">
                      <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink">
                        <bdi className="num-ltr">{a.code}</bdi>
                      </td>
                      <td className="px-3 py-2.5">{a.name}</td>
                      <td className="num px-3 py-2.5 text-end font-semibold">
                        <div className={a.balancePaisa < 0 ? 'text-danger' : ''}>
                          <bdi dir="ltr">{formatPaisa(a.balancePaisa)}</bdi>
                        </div>
                        {a.code === '1000' && a.balancePaisa < 0 ? (
                          <div className="text-xs font-medium text-danger">
                            {t('accounts.recordedCashDeficit')}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => setHistoryAccountCode(a.code)}
                        >
                          {t('accounts.openLedgerBtn')}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel title={t('accounts.transferFunds')}>
          <form onSubmit={handleTransfer} className="space-y-4">
            <FormField label={t('common.date')} htmlFor="trf-date" required>
              <Input
                id="trf-date"
                type="date"
                value={transferDate}
                max={businessDate}
                onChange={(e) => setTransferDate(e.target.value)}
              />
            </FormField>

            <FormField label={t('accounts.fromAccount')} htmlFor="trf-from" required>
              <Select id="trf-from" value={fromCode} onChange={(e) => setFromCode(e.target.value)}>
                {cashBankAccounts.map((a) => (
                  <option key={a.code} value={a.code}>
                    {`${a.code} · ${a.name} (${formatPaisa(a.balancePaisa)})`}
                  </option>
                ))}
              </Select>
            </FormField>

            <FormField label={t('accounts.toAccount')} htmlFor="trf-to" required>
              <Select id="trf-to" value={toCode} onChange={(e) => setToCode(e.target.value)}>
                {cashBankAccounts.map((a) => (
                  <option key={a.code} value={a.code}>
                    {`${a.code} · ${a.name} (${formatPaisa(a.balancePaisa)})`}
                  </option>
                ))}
              </Select>
            </FormField>

            <FormField label={t('payments.amount')} htmlFor="trf-amt" required>
              <Input
                id="trf-amt"
                type="number"
                min="0.01"
                step="0.01"
                value={amount}
                placeholder="0.00"
                onChange={(e) => setAmount(e.target.value)}
              />
            </FormField>

            <FormField label={t('accounts.narration')} htmlFor="trf-note">
              <Input
                id="trf-note"
                value={note}
                placeholder={t('accounts.transferNotePlaceholder')}
                onChange={(e) => setNote(e.target.value)}
              />
            </FormField>

            {formError ? (
              <div role="alert" className="text-[12.5px] font-medium text-danger">
                {formError}
              </div>
            ) : null}

            <Button type="submit" variant="primary" disabled={saving}>
              <ArrowRightLeft className="h-4 w-4" />
              <span>{t('accounts.postTransfer')}</span>
            </Button>
          </form>
        </Panel>
      </div>

      <Panel title={t('accounts.transferHistory')}>
        <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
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
              {transfers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-muted">
                    {t('common.noRecords')}
                  </td>
                </tr>
              ) : (
                transfers.map((j) => (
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

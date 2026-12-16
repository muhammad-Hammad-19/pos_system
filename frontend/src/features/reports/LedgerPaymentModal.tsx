import React from 'react';
import Decimal from 'decimal.js';
import { useTranslation } from 'react-i18next';
import {
  allocatePaymentOldestFirst,
  formatPaisa,
  getDocumentOpenPaisa,
  isRouteAllowed,
  toMinorUnits,
  type ChartAccount,
  type PaymentBatchRowInput,
  type PaymentRouteKind,
  type TradeDocument,
} from '@shared/index';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FormField } from '@/components/common/FormField';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { createRequestId } from '@/lib/utils';
import { erpService } from '@/services/erpService';
import { useAppStore } from '@/store/useAppStore';

export interface LedgerPaymentModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  role: 'client' | 'supplier' | 'party';
  direction: 'receive' | 'pay';
  contactId: string;
  contactName: string;
  businessDate: string;
}

type TxTypeOption =
  | 'sale'
  | 'clientAdvance'
  | 'clientRefund'
  | 'purchase'
  | 'supplierAdvance'
  | 'supplierRefund';

interface OpenDocRow {
  docId: string;
  ref: string;
  date: string;
  openPaisa: number;
  isOpening: boolean;
}

export function LedgerPaymentModal({
  open,
  onClose,
  onSaved,
  role,
  direction,
  contactId,
  contactName,
  businessDate,
}: LedgerPaymentModalProps) {
  const { t } = useTranslation();
  const session = useAppStore((s) => s.session);

  const txOptions = React.useMemo<Array<{ value: TxTypeOption; label: string }>>(() => {
    if (role === 'client') {
      return direction === 'receive'
        ? [
            { value: 'sale', label: t('payments.types.sale') },
            { value: 'clientAdvance', label: t('payments.types.clientAdvance') },
          ]
        : [{ value: 'clientRefund', label: t('payments.types.clientRefund') }];
    }
    if (role === 'supplier') {
      return direction === 'pay'
        ? [
            { value: 'purchase', label: t('payments.types.purchase') },
            { value: 'supplierAdvance', label: t('payments.types.supplierAdvance') },
          ]
        : [{ value: 'supplierRefund', label: t('payments.types.supplierRefund') }];
    }
    return direction === 'receive'
      ? [
          { value: 'sale', label: t('payments.types.sale') },
          { value: 'clientAdvance', label: t('payments.types.clientAdvance') },
          { value: 'supplierRefund', label: t('payments.types.supplierRefund') },
        ]
      : [
          { value: 'purchase', label: t('payments.types.purchase') },
          { value: 'supplierAdvance', label: t('payments.types.supplierAdvance') },
          { value: 'clientRefund', label: t('payments.types.clientRefund') },
        ];
  }, [direction, role, t]);

  const [txType, setTxType] = React.useState<TxTypeOption>(txOptions[0]!.value);
  const [date, setDate] = React.useState(businessDate);
  const [accountCode, setAccountCode] = React.useState('1000');
  const [amount, setAmount] = React.useState('');
  const [allocationMode, setAllocationMode] = React.useState<'oldest_first' | 'individual'>('oldest_first');
  const [selectedDocId, setSelectedDocId] = React.useState('');
  const [narration, setNarration] = React.useState('');
  const [accounts, setAccounts] = React.useState<ChartAccount[]>([]);
  const [openDocs, setOpenDocs] = React.useState<OpenDocRow[]>([]);
  const [error, setError] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    setTxType(txOptions[0]!.value);
    setDate(businessDate);
    setAmount('');
    setAllocationMode('oldest_first');
    setSelectedDocId('');
    setNarration('');
    setError('');
  }, [open, txOptions, businessDate]);

  React.useEffect(() => {
    if (!open) return;
    let active = true;
    (async () => {
      const accRes = await erpService.listAccounts();
      if (active && accRes.ok) {
        const cashBank = accRes.data.filter((a) => a.isCashBank && a.active);
        setAccounts(cashBank);
        if (cashBank.length > 0 && !cashBank.some((a) => a.code === accountCode)) {
          setAccountCode(cashBank[0]!.code);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [open, accountCode]);

  const supportsAllocation = txType === 'sale' || txType === 'purchase';

  React.useEffect(() => {
    if (!open || !supportsAllocation) {
      setOpenDocs([]);
      return;
    }
    let active = true;
    const side = txType === 'sale' ? 'sale' : 'purchase';
    (async () => {
      const res = await erpService.listTradeDocuments(side, { includeOpening: true });
      if (active && res.ok) {
        const mapped = (res.data as TradeDocument[])
          .filter((d) => d.contactId === contactId)
          .map((d) => ({
            docId: d.id,
            ref: d.ref,
            date: d.date,
            openPaisa: getDocumentOpenPaisa(d),
            isOpening: d.isOpening,
          }))
          .filter((d) => d.openPaisa > 0);
        setOpenDocs(mapped);
        if (mapped.length > 0) {
          setSelectedDocId((prev) => (mapped.some((d) => d.docId === prev) ? prev : mapped[0]!.docId));
        } else {
          setSelectedDocId('');
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [open, supportsAllocation, txType, contactId]);

  const amountPaisa = React.useMemo(() => {
    try {
      const d = new Decimal(amount || '0');
      return d.isFinite() && d.gt(0) ? toMinorUnits(d) : 0;
    } catch {
      return 0;
    }
  }, [amount]);

  const sortedOpenDocs = React.useMemo(() => {
    return [...openDocs].sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.ref.localeCompare(b.ref) ||
        a.docId.localeCompare(b.docId),
    );
  }, [openDocs]);

  const previewAllocations = React.useMemo(() => {
    if (!supportsAllocation || sortedOpenDocs.length === 0) return [];
    const targetDocs =
      allocationMode === 'individual'
        ? sortedOpenDocs.filter((d) => d.docId === selectedDocId)
        : sortedOpenDocs;
    if (amountPaisa <= 0) {
      return targetDocs.map((d) => ({
        docId: d.docId,
        ref: d.ref,
        date: d.date,
        openPaisa: d.openPaisa,
        allocatedPaisa: 0,
        remainingPaisa: d.openPaisa,
      }));
    }
    const res = allocatePaymentOldestFirst(targetDocs, amountPaisa);
    const allocMap = new Map(res.allocations.map((a) => [a.docId, a.allocatedPaisa]));
    return targetDocs.map((d) => {
      const paid = allocMap.get(d.docId) ?? 0;
      return {
        docId: d.docId,
        ref: d.ref,
        date: d.date,
        openPaisa: d.openPaisa,
        allocatedPaisa: paid,
        remainingPaisa: Math.max(0, d.openPaisa - paid),
      };
    });
  }, [supportsAllocation, sortedOpenDocs, allocationMode, selectedDocId, amountPaisa]);

  const routeKind = React.useMemo<PaymentRouteKind>(() => {
    if (role === 'client') return direction === 'receive' ? 'cashReceipt' : 'customerPay';
    if (role === 'supplier') return direction === 'pay' ? 'cashPayment' : 'supplierRefund';
    return direction === 'receive' ? 'partyReceipt' : 'partyPayment';
  }, [role, direction]);

  const canSubmitAction = isRouteAllowed(session, routeKind);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!canSubmitAction) {
      setError(t('common.accessDenied'));
      return;
    }
    if (amountPaisa <= 0) {
      setError(t('payments.positiveAmountRequired'));
      return;
    }
    if (supportsAllocation && allocationMode === 'individual' && !selectedDocId) {
      setError(t('payments.selectBill'));
      return;
    }

    const row: PaymentBatchRowInput = {
      targetId: contactId,
      ...(supportsAllocation && allocationMode === 'individual' ? { targetDocId: selectedDocId } : {}),
      transactionType: txType,
      narration: narration.trim(),
      amount: amount.trim(),
    };

    setSubmitting(true);
    const res = await erpService.postPaymentBatch(
      {
        routeKind,
        date,
        paymentAccountCode: accountCode,
        rows: [row],
      },
      { requestId: createRequestId() },
    );
    setSubmitting(false);

    if (!res.ok) {
      setError(t(res.error.message));
      return;
    }
    onSaved();
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {direction === 'receive' ? t('payments.receiveMoney') : t('payments.payMoney')} · {contactName}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={t('payments.typeCol')}>
              <Select value={txType} onChange={(e) => setTxType(e.target.value as TxTypeOption)}>
                {txOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </FormField>

            <FormField label={t('common.date')}>
              <Input type="date" value={date} max={businessDate} onChange={(e) => setDate(e.target.value)} />
            </FormField>

            <FormField label={t('payments.paymentAccount')}>
              <Select value={accountCode} onChange={(e) => setAccountCode(e.target.value)}>
                {accounts.map((acc) => (
                  <option key={acc.code} value={acc.code}>
                    {acc.code} · {acc.name}
                  </option>
                ))}
              </Select>
            </FormField>

            <FormField label={t('payments.amountCol')}>
              <Input
                type="number"
                dir="ltr"
                min="0.01"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
              />
            </FormField>

            {supportsAllocation ? (
              <>
                <FormField label={t('payments.allocationMode')}>
                  <Select
                    value={allocationMode}
                    onChange={(e) => setAllocationMode(e.target.value as 'oldest_first' | 'individual')}
                  >
                    <option value="oldest_first">{t('payments.oldestFirst')}</option>
                    <option value="individual">{t('payments.individualBill')}</option>
                  </Select>
                </FormField>

                {allocationMode === 'individual' ? (
                  <FormField label={t('payments.selectBill')}>
                    <Select value={selectedDocId} onChange={(e) => setSelectedDocId(e.target.value)}>
                      {openDocs.map((d) => (
                        <option key={d.docId} value={d.docId}>
                          {d.ref} ({d.date}) — {formatPaisa(d.openPaisa)}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                ) : null}
              </>
            ) : null}

            <FormField label={t('accounts.narration')} className="sm:col-span-2">
              <Input
                type="text"
                value={narration}
                onChange={(e) => setNarration(e.target.value)}
                placeholder={t('accounts.narration')}
              />
            </FormField>
          </div>

          {supportsAllocation && previewAllocations.length > 0 ? (
            <div className="rounded-[6px] border border-line">
              <div className="border-b border-line bg-brand-tint px-3 py-1.5 text-[12px] font-semibold text-ink">
                {t('payments.allocationPreview')}
              </div>
              <div className="max-h-48 overflow-y-auto">
                <table className="w-full border-collapse text-[12px]">
                  <thead>
                    <tr className="bg-table-head text-table-head-text">
                      <th className="px-2.5 py-1.5 text-start">{t('accounts.voucherRef')}</th>
                      <th className="px-2.5 py-1.5 text-start">{t('common.date')}</th>
                      <th className="px-2.5 py-1.5 text-end">{t('reports.outstandingBalance')}</th>
                      <th className="px-2.5 py-1.5 text-end">{t('payments.amountCol')}</th>
                      <th className="px-2.5 py-1.5 text-end">{t('payments.remainingAfter')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewAllocations.map((row) => (
                      <tr key={row.docId} className="border-t border-line-soft">
                        <td className="px-2.5 py-1.5 font-medium">{row.ref}</td>
                        <td className="px-2.5 py-1.5">{row.date}</td>
                        <td className="num px-2.5 py-1.5 text-end">
                          <bdi dir="ltr">{formatPaisa(row.openPaisa)}</bdi>
                        </td>
                        <td className="num px-2.5 py-1.5 text-end font-semibold text-brand">
                          <bdi dir="ltr">{formatPaisa(row.allocatedPaisa)}</bdi>
                        </td>
                        <td className="num px-2.5 py-1.5 text-end">
                          <bdi dir="ltr">{formatPaisa(row.remainingPaisa)}</bdi>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {error ? (
            <div role="alert" className="rounded-[5px] border border-[#f5c2c7] bg-[#fef2f2] px-3 py-2 text-[12.5px] font-medium text-danger">
              {error}
            </div>
          ) : null}

          <div className="flex justify-end gap-2">
            <Button type="button" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={submitting}>
              {t('common.save')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

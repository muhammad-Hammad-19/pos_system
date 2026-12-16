import * as React from 'react';
import Decimal from 'decimal.js';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  formatPaisa,
  getDocumentOpenPaisa,
  getDocumentReturnedLineEntryQty,
  getDocumentReturnedLineTotalPaisa,
  getUnitStep,
  isValidEntryQty,
  postPurchaseReturnSchema,
  qtyRound,
  type AccountWithBalance,
  type Contact,
  type TradeDocument,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import { createRequestId } from '@/lib/utils';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { FormField } from '@/components/common/FormField';
import { EditableGrid, type EditableGridColumn } from '@/components/common/EditableGrid';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { SearchCombobox, type ComboboxOption } from '@/components/ui/combobox';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { PurchaseDocumentModal } from '@/features/purchase/PurchaseDocumentModal';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

interface ReturnRowState {
  lineIndex: number;
  productName: string;
  productNameUr: string;
  entryUnit: string;
  purchasedQty: string;
  paidQty: string;
  bonusQty: string;
  prevReturnedQty: string;
  remainingQty: string;
  origLineTotalPaisa: number;
  prevReturnedPaisa: number;
  returnEntryQty: string;
}

interface ReturnRegisterRow {
  id: string;
  docId: string;
  returnRef: string;
  returnDate: string;
  billRef: string;
  supplierName: string;
  reason: string;
  totalPaisa: number;
  refundPaisa: number;
  refundMode: 'account' | 'credit_only';
}

function calcLineReturnPreviewPaisa(row: ReturnRowState): number {
  const raw = row.returnEntryQty.trim();
  if (!raw) return 0;
  try {
    const retDec = new Decimal(raw);
    if (!retDec.isFinite() || retDec.lte(0)) return 0;
    const remDec = new Decimal(row.remainingQty);
    if (retDec.gt(remDec)) return 0;
    const origTotalDec = new Decimal(row.purchasedQty);
    if (origTotalDec.lte(0)) return 0;
    if (retDec.eq(remDec)) {
      return Math.max(0, row.origLineTotalPaisa - row.prevReturnedPaisa);
    }
    const prevQty = new Decimal(row.prevReturnedQty);
    const cumulative = new Decimal(row.origLineTotalPaisa)
      .mul(prevQty.plus(retDec))
      .div(origTotalDec)
      .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      .toNumber();
    return Math.max(0, cumulative - row.prevReturnedPaisa);
  } catch {
    return 0;
  }
}

export function StockReturnPage() {
  const { t, i18n } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const showToast = useAppStore((s) => s.showToast);
  const isUrdu = i18n.language === 'ur';

  const [docs, setDocs] = React.useState<TradeDocument[]>([]);
  const [contacts, setContacts] = React.useState<Contact[]>([]);
  const [productSkus, setProductSkus] = React.useState<Map<string, string>>(() => new Map());
  const [cashAccounts, setCashAccounts] = React.useState<AccountWithBalance[]>([]);

  const [selectedDocId, setSelectedDocId] = React.useState('');
  const [returnInputs, setReturnInputs] = React.useState<Record<number, string>>({});
  const [reason, setReason] = React.useState('');
  const [refundMode, setRefundMode] = React.useState<'account' | 'credit_only'>('account');
  const [refundAccountCode, setRefundAccountCode] = React.useState('');
  const [browseOpen, setBrowseOpen] = React.useState(false);
  const [browseSearch, setBrowseSearch] = React.useState('');
  const [browseFromDate, setBrowseFromDate] = React.useState('');
  const [browseToDate, setBrowseToDate] = React.useState('');
  const [browseContactId, setBrowseContactId] = React.useState('');
  const [previewTarget, setPreviewTarget] = React.useState<{ doc: TradeDocument; returnId: string } | null>(null);
  const [formError, setFormError] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);

  const loadData = React.useCallback(async (): Promise<TradeDocument[]> => {
    const [docRes, conRes, accRes, prodRes] = await Promise.all([
      erpService.listTradeDocuments('purchase', { includeOpening: false }),
      erpService.listContacts('supplier'),
      erpService.listAccounts(),
      erpService.listProducts(),
    ]);
    if (docRes.ok) setDocs(docRes.data);
    if (conRes.ok) setContacts(conRes.data);
    if (prodRes.ok) {
      setProductSkus(new Map(prodRes.data.map((p) => [p.id, `${p.sku} ${p.barcode}`.toLowerCase()])));
    }
    if (accRes.ok) {
      setCashAccounts(accRes.data.filter((a) => a.isCashBank && a.active));
    }
    return docRes.ok ? docRes.data : [];
  }, []);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  const queryDocId = searchParams.get('doc') ?? '';
  React.useEffect(() => {
    if (queryDocId && docs.some((d) => d.id === queryDocId)) {
      setSelectedDocId(queryDocId);
      setReturnInputs({});
      setFormError('');
    }
  }, [docs, queryDocId]);

  const contactMap = React.useMemo(() => {
    const map = new Map<string, Contact>();
    for (const c of contacts) map.set(c.id, c);
    return map;
  }, [contacts]);

  const eligibleDocs = React.useMemo(
    () => docs.filter((d) => !d.returned && d.offsetPaisa === 0 && d.lines.length > 0),
    [docs],
  );

  const billOptions = React.useMemo<ComboboxOption[]>(() => {
    return eligibleDocs.map((d) => {
      const sup = contactMap.get(d.contactId);
      const supName = sup ? (isUrdu && sup.nameUr ? sup.nameUr : sup.name) : d.contactId;
      return {
        value: d.id,
        label: `${d.ref} · ${supName}`,
        code: d.date,
        meta: `${t('common.total')}: ${formatPaisa(d.totalPaisa)} · ${t('purchase.due')}: ${formatPaisa(getDocumentOpenPaisa(d))}`,
      };
    });
  }, [contactMap, eligibleDocs, isUrdu, t]);

  const selectedDoc = React.useMemo(
    () => docs.find((d) => d.id === selectedDocId) ?? null,
    [docs, selectedDocId],
  );

  const selectedSupplier = selectedDoc ? (contactMap.get(selectedDoc.contactId) ?? null) : null;

  const returnRows = React.useMemo<ReturnRowState[]>(() => {
    if (!selectedDoc) return [];
    return selectedDoc.lines.map((line, index) => {
      const prevReturned = getDocumentReturnedLineEntryQty(selectedDoc, index);
      const origTotal = new Decimal(line.totalEntryQty);
      const rem = qtyRound(origTotal.minus(prevReturned));
      return {
        lineIndex: index,
        productName: line.productName,
        productNameUr: line.productNameUr,
        entryUnit: line.entryUnit,
        purchasedQty: line.totalEntryQty,
        paidQty: line.paidEntryQty,
        bonusQty: line.bonusEntryQty,
        prevReturnedQty: prevReturned.toString(),
        remainingQty: rem.gt(0) ? rem.toString() : '0',
        origLineTotalPaisa: line.totalPaisa,
        prevReturnedPaisa: getDocumentReturnedLineTotalPaisa(selectedDoc, index),
        returnEntryQty: returnInputs[index] ?? '',
      };
    });
  }, [returnInputs, selectedDoc]);

  const totalReturnPaisa = React.useMemo(
    () => returnRows.reduce((acc, r) => acc + calcLineReturnPreviewPaisa(r), 0),
    [returnRows],
  );

  const openPayablePaisa = selectedDoc ? getDocumentOpenPaisa(selectedDoc) : 0;
  const payableAdjustedPaisa = Math.min(totalReturnPaisa, openPayablePaisa);
  const excessOverPayablePaisa = Math.max(0, totalReturnPaisa - openPayablePaisa);

  const handleSelectBill = (docId: string) => {
    setSelectedDocId(docId);
    setReturnInputs({});
    setReason('');
    setRefundAccountCode('');
    setFormError('');
    if (docId) {
      setSearchParams({ doc: docId }, { replace: true });
    } else {
      setSearchParams({}, { replace: true });
    }
  };

  const handleFullReturn = () => {
    if (!selectedDoc) return;
    const next: Record<number, string> = {};
    for (const row of returnRows) {
      if (new Decimal(row.remainingQty).gt(0)) {
        next[row.lineIndex] = row.remainingQty;
      }
    }
    setReturnInputs(next);
    setFormError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (!selectedDoc) {
      setFormError(t('purchaseReturn.originalRequired'));
      return;
    }

    const itemsPayload = returnRows
      .filter((r) => r.returnEntryQty.trim() !== '' && new Decimal(r.returnEntryQty.trim() || '0').gt(0))
      .map((r) => ({
        lineIndex: r.lineIndex,
        returnEntryQty: r.returnEntryQty.trim(),
      }));

    if (itemsPayload.length === 0) {
      setFormError(t('purchaseReturn.enterQuantity'));
      return;
    }

    for (const item of itemsPayload) {
      const row = returnRows[item.lineIndex];
      if (!row || !isValidEntryQty(item.returnEntryQty, row.entryUnit, false)) {
        setFormError(t('validation.invalidMeasurePrecision'));
        return;
      }
      if (new Decimal(item.returnEntryQty).gt(new Decimal(row.remainingQty))) {
        setFormError(t('purchaseReturn.exceedsRemaining'));
        return;
      }
    }

    const parsed = postPurchaseReturnSchema.safeParse({
      purchaseDocId: selectedDoc.id,
      reason,
      refundMode: excessOverPayablePaisa > 0 ? refundMode : 'account',
      refundAccountCode:
        excessOverPayablePaisa > 0 && refundMode === 'account' ? refundAccountCode : '',
      items: itemsPayload,
    });

    if (!parsed.success) {
      setFormError(t(parsed.error.issues[0]?.message ?? 'purchaseReturn.reasonRequired'));
      return;
    }

    setSubmitting(true);
    const res = await erpService.postPurchaseReturn(parsed.data, {
      requestId: createRequestId(),
    });
    setSubmitting(false);

    if (!res.ok) {
      setFormError(t(res.error.message));
      return;
    }

    showToast(t('purchaseReturn.savedSuccess', { ref: res.data.returnRef }), 'success');
    setReturnInputs({});
    setReason('');
    const nextDocs = await loadData();
    const updatedDoc = nextDocs.find((d) => d.id === selectedDoc.id);
    if (updatedDoc) {
      setPreviewTarget({ doc: updatedDoc, returnId: res.data.id });
    }
  };

  const gridColumns: Array<EditableGridColumn<ReturnRowState>> = [
    {
      key: 'item',
      header: t('purchase.itemCol'),
      width: '24%',
      renderCell: (row) => (
        <div className="font-medium text-ink">
          {isUrdu && row.productNameUr ? row.productNameUr : row.productName}
        </div>
      ),
      footer: t('common.total'),
    },
    {
      key: 'purchased',
      header: t('purchaseReturn.purchasedCol'),
      width: '14%',
      align: 'end',
      renderCell: (row) => (
        <span className="num">
          <bdi dir="ltr">
            {row.purchasedQty} {row.entryUnit}
          </bdi>
        </span>
      ),
    },
    {
      key: 'returned',
      header: t('purchaseReturn.alreadyReturnedCol'),
      width: '13%',
      align: 'end',
      renderCell: (row) => (
        <span className="num text-muted">
          <bdi dir="ltr">
            {row.prevReturnedQty} {row.entryUnit}
          </bdi>
        </span>
      ),
    },
    {
      key: 'remaining',
      header: t('purchaseReturn.availableCol'),
      width: '13%',
      align: 'end',
      renderCell: (row) => (
        <span className="num font-semibold text-navy">
          <bdi dir="ltr">
            {row.remainingQty} {row.entryUnit}
          </bdi>
        </span>
      ),
    },
    {
      key: 'rate',
      header: t('purchaseReturn.unitRateCol'),
      width: '12%',
      align: 'end',
      renderCell: (row) => {
        const unitVal = new Decimal(row.origLineTotalPaisa)
          .div(100)
          .div(new Decimal(row.purchasedQty).gt(0) ? row.purchasedQty : 1)
          .toFixed(2);
        return (
          <span className="num text-muted">
            <bdi dir="ltr">{unitVal}</bdi>
          </span>
        );
      },
    },
    {
      key: 'returnQty',
      header: t('purchaseReturn.returnQtyCol'),
      width: '12%',
      align: 'end',
      renderCell: (row) => {
        const remZero = new Decimal(row.remainingQty).lte(0);
        return (
          <Input
            type="number"
            dir="ltr"
            min="0"
            max={row.remainingQty}
            step={getUnitStep(row.entryUnit)}
            disabled={remZero}
            value={row.returnEntryQty}
            onChange={(e) => {
              setReturnInputs((prev) => ({
                ...prev,
                [row.lineIndex]: e.target.value,
              }));
              setFormError('');
            }}
            aria-label={`${t('purchaseReturn.returnQtyCol')} ${row.productName}`}
          />
        );
      },
    },
    {
      key: 'returnVal',
      header: t('purchaseReturn.returnValCol'),
      width: '12%',
      align: 'end',
      renderCell: (row) => (
        <span className="num font-semibold text-navy">
          <bdi dir="ltr">{formatPaisa(calcLineReturnPreviewPaisa(row))}</bdi>
        </span>
      ),
      footer: <bdi dir="ltr">{formatPaisa(totalReturnPaisa)}</bdi>,
    },
  ];

  const returnRegister = React.useMemo<ReturnRegisterRow[]>(() => {
    const out: ReturnRegisterRow[] = [];
    for (const doc of docs) {
      const sup = contactMap.get(doc.contactId);
      const supName = sup ? (isUrdu && sup.nameUr ? sup.nameUr : sup.name) : doc.contactId;
      for (const ret of doc.returns) {
        out.push({
          id: ret.id,
          docId: doc.id,
          returnRef: ret.returnRef,
          returnDate: ret.returnDate,
          billRef: doc.ref,
          supplierName: supName,
          reason: ret.reason,
          totalPaisa: ret.totalPaisa,
          refundPaisa: ret.refundPaisa,
          refundMode: ret.refundMode,
        });
      }
    }
    out.sort(
      (a, b) =>
        b.returnDate.localeCompare(a.returnDate) || b.returnRef.localeCompare(a.returnRef),
    );
    return out;
  }, [contactMap, docs, isUrdu]);

  const registerColumns: Array<DataTableColumn<ReturnRegisterRow>> = [
    {
      key: 'returnRef',
      header: t('opening.ref'),
      sortValue: (r) => r.returnRef,
      render: (r) => (
        <span className="font-semibold text-navy">
          <bdi dir="ltr">{r.returnRef}</bdi>
        </span>
      ),
    },
    {
      key: 'date',
      header: t('purchaseReturn.returnDate'),
      sortValue: (r) => r.returnDate,
      render: (r) => (
        <span className="num text-muted">
          <bdi dir="ltr">{r.returnDate}</bdi>
        </span>
      ),
    },
    {
      key: 'billRef',
      header: t('purchase.invoiceNo'),
      render: (r) => (
        <span className="font-medium">
          <bdi dir="ltr">{r.billRef}</bdi>
        </span>
      ),
    },
    {
      key: 'supplier',
      header: t('purchaseReturn.supplier'),
      render: (r) => <span>{r.supplierName}</span>,
    },
    {
      key: 'reason',
      header: t('purchaseReturn.reason'),
      render: (r) => <span>{r.reason}</span>,
    },
    {
      key: 'total',
      header: t('purchaseReturn.returnTotal'),
      align: 'end',
      render: (r) => (
        <span className="num font-semibold text-navy">
          <bdi dir="ltr">{formatPaisa(r.totalPaisa)}</bdi>
        </span>
      ),
    },
    {
      key: 'refund',
      header: t('purchaseReturn.refundModeLabel'),
      render: (r) =>
        r.refundPaisa > 0 ? (
          <Badge variant="paid">
            {t('purchaseReturn.refundToAccount')} · <bdi dir="ltr">{formatPaisa(r.refundPaisa)}</bdi>
          </Badge>
        ) : (
          <Badge variant="default">{t('purchaseReturn.creditOnly')}</Badge>
        ),
    },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'end',
      render: (r) => {
        const parentDoc = docs.find((d) => d.id === r.docId) ?? null;
        return parentDoc ? (
          <Button
            type="button"
            size="sm"
            onClick={() => setPreviewTarget({ doc: parentDoc, returnId: r.id })}
          >
            {t('common.view')}
          </Button>
        ) : null;
      },
    },
  ];

  const browseFilteredBills = React.useMemo(() => {
    const q = browseSearch.trim().toLowerCase();
    return eligibleDocs.filter((d) => {
      if (browseFromDate && d.date < browseFromDate) return false;
      if (browseToDate && d.date > browseToDate) return false;
      if (browseContactId && d.contactId !== browseContactId) return false;
      if (!q) return true;
      const sup = contactMap.get(d.contactId);
      const lineMatch = d.lines.some(
        (l) =>
          l.productName.toLowerCase().includes(q) ||
          l.productNameUr.toLowerCase().includes(q) ||
          (productSkus.get(l.productId)?.includes(q) ?? false),
      );
      return (
        d.ref.toLowerCase().includes(q) ||
        (d.supplierRef ?? '').toLowerCase().includes(q) ||
        (sup?.name.toLowerCase().includes(q) ?? false) ||
        (sup?.nameUr?.toLowerCase().includes(q) ?? false) ||
        d.date.includes(q) ||
        lineMatch
      );
    });
  }, [browseContactId, browseFromDate, browseSearch, browseToDate, contactMap, eligibleDocs, productSkus]);

  return (
    <div>
      <PageHeader title={t('purchaseReturn.title')} subtitle={t('purchaseReturn.subtitle')} />

      <Panel title={t('purchaseReturn.title')} padded>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-3.5 md:grid-cols-2 lg:grid-cols-4">
            <FormField label={t('purchaseReturn.selectBill')} required className="lg:col-span-2">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <SearchCombobox
                    options={billOptions}
                    value={selectedDocId}
                    onChange={handleSelectBill}
                    placeholder={t('purchaseReturn.selectBillPlaceholder')}
                    emptyText={t('common.noRecords')}
                    ariaLabel={t('purchaseReturn.selectBill')}
                  />
                </div>
                <Button type="button" onClick={() => setBrowseOpen(true)}>
                  {t('purchaseReturn.browseBills')}
                </Button>
              </div>
            </FormField>

            <FormField label={t('purchaseReturn.supplier')}>
              <Input
                type="text"
                readOnly
                value={
                  selectedSupplier
                    ? isUrdu && selectedSupplier.nameUr
                      ? selectedSupplier.nameUr
                      : selectedSupplier.name
                    : '-'
                }
              />
            </FormField>

            <FormField label={t('purchaseReturn.openAmount')}>
              <Input
                type="text"
                readOnly
                dir="ltr"
                value={selectedDoc ? formatPaisa(openPayablePaisa) : '-'}
                className="font-semibold text-navy"
              />
            </FormField>
          </div>

          {selectedDoc ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                <span className="text-muted">
                  {t('purchaseReturn.billDate')}: <bdi dir="ltr">{selectedDoc.date}</bdi> ·{' '}
                  {t('purchase.netTotal')}: <bdi dir="ltr">{formatPaisa(selectedDoc.totalPaisa)}</bdi>
                </span>
                <Button type="button" size="sm" onClick={handleFullReturn}>
                  {t('purchaseReturn.fullReturn')}
                </Button>
              </div>

              <EditableGrid
                columns={gridColumns}
                rows={returnRows}
                getRowKey={(row) => String(row.lineIndex)}
                minHeightClass="min-h-[160px] max-h-[42vh]"
                tableMinWidthClass="min-w-[820px]"
              />

              <div className="grid gap-4 lg:grid-cols-2">
                <div className="space-y-3">
                  <FormField label={t('purchaseReturn.reason')} required>
                    <Input
                      type="text"
                      value={reason}
                      onChange={(e) => {
                        setReason(e.target.value);
                        setFormError('');
                      }}
                      placeholder={t('purchaseReturn.reasonPlaceholder')}
                    />
                  </FormField>

                  {excessOverPayablePaisa > 0 ? (
                    <div className="grid gap-3 rounded-[6px] border border-[#dce6f2] bg-[#f4f8fc] p-3 sm:grid-cols-2">
                      <FormField label={t('purchaseReturn.refundModeLabel')}>
                        <Select
                          value={refundMode}
                          onChange={(e) =>
                            setRefundMode(e.target.value as 'account' | 'credit_only')
                          }
                        >
                          <option value="account">{t('purchaseReturn.refundToAccount')}</option>
                          <option value="credit_only">{t('purchaseReturn.creditOnly')}</option>
                        </Select>
                      </FormField>

                      {refundMode === 'account' ? (
                        <FormField label={t('purchaseReturn.refundAccount')} required>
                          <Select
                            value={refundAccountCode}
                            onChange={(e) => setRefundAccountCode(e.target.value)}
                          >
                            <option value="">{t('purchaseReturn.selectRefundAccount')}</option>
                            {cashAccounts.map((acc) => (
                              <option key={acc.code} value={acc.code}>
                                {acc.code} · {acc.name}
                              </option>
                            ))}
                          </Select>
                        </FormField>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div className="space-y-2 rounded-[7px] border border-line bg-brand-tint p-3.5 text-[13px] tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-muted">{t('purchaseReturn.returnTotal')}</span>
                    <span className="num font-semibold text-navy">
                      <bdi dir="ltr">{formatPaisa(totalReturnPaisa)}</bdi>
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">{t('purchaseReturn.payableAdjusted')}</span>
                    <span className="num">
                      <bdi dir="ltr">{formatPaisa(payableAdjustedPaisa)}</bdi>
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-line pt-2 font-semibold text-brand">
                    <span>{t('purchaseReturn.excessCredit')}</span>
                    <span className="num">
                      <bdi dir="ltr">{formatPaisa(excessOverPayablePaisa)}</bdi>
                    </span>
                  </div>
                </div>
              </div>
            </>
          ) : null}

          {formError ? (
            <div
              role="alert"
              className="rounded-[5px] border border-[#f5c2c7] bg-[#fef2f2] px-3 py-2 text-[12.5px] text-danger"
            >
              {formError}
            </div>
          ) : null}

          <div>
            <Button type="submit" variant="primary" disabled={submitting || !selectedDoc}>
              {t('purchaseReturn.saveReturn')}
            </Button>
          </div>
        </form>
      </Panel>

      <Panel title={t('purchaseReturn.historyTitle')}>
        <DataTable
          columns={registerColumns}
          rows={returnRegister}
          getRowKey={(r) => r.id}
          emptyText={t('common.noRecords')}
        />
      </Panel>

      <Dialog open={browseOpen} onOpenChange={setBrowseOpen}>
        <DialogContent className="w-[min(780px,95vw)]">
          <DialogHeader>
            <DialogTitle>{t('purchaseReturn.browseBills')}</DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-4">
              <Input
                type="text"
                className="sm:col-span-2"
                value={browseSearch}
                onChange={(e) => setBrowseSearch(e.target.value)}
                placeholder={t('purchaseReturn.selectBillPlaceholder')}
              />
              <Input
                type="date"
                aria-label={t('common.from')}
                value={browseFromDate}
                onChange={(e) => setBrowseFromDate(e.target.value)}
              />
              <Input
                type="date"
                aria-label={t('common.to')}
                value={browseToDate}
                onChange={(e) => setBrowseToDate(e.target.value)}
              />
              <Select
                className="sm:col-span-2"
                aria-label={t('purchaseReturn.supplier')}
                value={browseContactId}
                onChange={(e) => setBrowseContactId(e.target.value)}
              >
                <option value="">{t('reports.allRecords')}</option>
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} · {isUrdu && c.nameUr ? c.nameUr : c.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="thin-scroll max-h-[52vh] overflow-auto rounded-[6px] border border-line">
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="border-b border-line bg-table-head text-table-head-text">
                    <th className="px-3 py-2.5 text-start">{t('purchase.invoiceNo')}</th>
                    <th className="px-3 py-2.5 text-start">{t('purchase.date')}</th>
                    <th className="px-3 py-2.5 text-start">{t('purchaseReturn.supplier')}</th>
                    <th className="num px-3 py-2.5 text-end">{t('common.total')}</th>
                    <th className="num px-3 py-2.5 text-end">{t('purchase.due')}</th>
                  </tr>
                </thead>
                <tbody>
                  {browseFilteredBills.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-muted">
                        {t('common.noRecords')}
                      </td>
                    </tr>
                  ) : (
                    browseFilteredBills.map((doc) => {
                      const sup = contactMap.get(doc.contactId);
                      return (
                        <tr
                          key={doc.id}
                          className="cursor-pointer border-b border-line-soft hover:bg-brand-tint"
                          onClick={() => {
                            handleSelectBill(doc.id);
                            setBrowseOpen(false);
                          }}
                        >
                          <td className="px-3 py-2.5 font-semibold text-navy">
                            <bdi dir="ltr">{doc.ref}</bdi>
                          </td>
                          <td className="num px-3 py-2.5 text-muted">
                            <bdi dir="ltr">{doc.date}</bdi>
                          </td>
                          <td className="px-3 py-2.5">
                            {sup ? (isUrdu && sup.nameUr ? sup.nameUr : sup.name) : doc.contactId}
                          </td>
                          <td className="num px-3 py-2.5 text-end">
                            <bdi dir="ltr">{formatPaisa(doc.totalPaisa)}</bdi>
                          </td>
                          <td className="num px-3 py-2.5 text-end font-semibold text-navy">
                            <bdi dir="ltr">{formatPaisa(getDocumentOpenPaisa(doc))}</bdi>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </DialogBody>
        </DialogContent>
      </Dialog>

      <PurchaseDocumentModal
        doc={previewTarget?.doc ?? null}
        contact={previewTarget?.doc.contactId ? contactMap.get(previewTarget.doc.contactId) ?? null : null}
        accounts={cashAccounts}
        open={Boolean(previewTarget)}
        initialReturnId={previewTarget?.returnId}
        onOpenChange={(open) => {
          if (!open) setPreviewTarget(null);
        }}
      />
    </div>
  );
}

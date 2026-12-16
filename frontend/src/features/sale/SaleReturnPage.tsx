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
  postSaleReturnSchema,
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
import { TradeDocumentModal } from '@/features/trade/TradeDocumentModal';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

export interface SaleReturnPageProps {
  mode: 'item' | 'invoice';
}

interface ReturnRowState {
  lineIndex: number;
  productName: string;
  productNameUr: string;
  entryUnit: string;
  soldQty: string;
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
  invoiceRef: string;
  customerName: string;
  reason: string;
  disposition: 'resellable' | 'damaged';
  totalPaisa: number;
  refundPaisa: number;
}

function calcLineReturnPreviewPaisa(row: ReturnRowState): number {
  const raw = row.returnEntryQty.trim();
  if (!raw) return 0;
  try {
    const retDec = new Decimal(raw);
    if (!retDec.isFinite() || retDec.lte(0)) return 0;
    const remDec = new Decimal(row.remainingQty);
    if (retDec.gt(remDec)) return 0;
    const origTotalDec = new Decimal(row.soldQty);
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

export function SaleReturnPage({ mode }: SaleReturnPageProps) {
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
  const [disposition, setDisposition] = React.useState<'resellable' | 'damaged'>('resellable');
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
      erpService.listTradeDocuments('sale', { includeOpening: false }),
      erpService.listContacts('customer'),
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

  const invoiceOptions = React.useMemo<ComboboxOption[]>(() => {
    return eligibleDocs.map((d) => {
      const cus = d.contactId ? contactMap.get(d.contactId) : null;
      const cusName = cus
        ? isUrdu && cus.nameUr
          ? cus.nameUr
          : cus.name
        : d.printName || t('sale.walkIn');
      return {
        value: d.id,
        label: `${d.ref} · ${cusName}`,
        code: d.date,
        meta: `${t('common.total')}: ${formatPaisa(d.totalPaisa)} · ${t('purchase.due')}: ${formatPaisa(getDocumentOpenPaisa(d))}`,
      };
    });
  }, [contactMap, eligibleDocs, isUrdu, t]);

  const selectedDoc = React.useMemo(
    () => docs.find((d) => d.id === selectedDocId) ?? null,
    [docs, selectedDocId],
  );

  const selectedCustomer = selectedDoc?.contactId
    ? (contactMap.get(selectedDoc.contactId) ?? null)
    : null;

  const isWalkInDoc = Boolean(selectedDoc && !selectedDoc.contactId);

  React.useEffect(() => {
    if (isWalkInDoc) {
      setRefundMode('account');
    }
  }, [isWalkInDoc]);

  const returnRows = React.useMemo<ReturnRowState[]>(() => {
    if (!selectedDoc) return [];
    return selectedDoc.lines.map((line, index) => {
      const prevReturned = getDocumentReturnedLineEntryQty(selectedDoc, index);
      const origTotal = new Decimal(line.totalEntryQty);
      const rem = qtyRound(origTotal.minus(prevReturned));
      const remainingStr = rem.gt(0) ? rem.toString() : '0';
      return {
        lineIndex: index,
        productName: line.productName,
        productNameUr: line.productNameUr,
        entryUnit: line.entryUnit,
        soldQty: line.totalEntryQty,
        prevReturnedQty: prevReturned.toString(),
        remainingQty: remainingStr,
        origLineTotalPaisa: line.totalPaisa,
        prevReturnedPaisa: getDocumentReturnedLineTotalPaisa(selectedDoc, index),
        returnEntryQty: mode === 'invoice' ? remainingStr : (returnInputs[index] ?? ''),
      };
    });
  }, [mode, returnInputs, selectedDoc]);

  const totalReturnPaisa = React.useMemo(
    () => returnRows.reduce((acc, r) => acc + calcLineReturnPreviewPaisa(r), 0),
    [returnRows],
  );

  const openReceivablePaisa = selectedDoc ? getDocumentOpenPaisa(selectedDoc) : 0;
  const arReducedPaisa =
    selectedDoc && selectedDoc.contactId ? Math.min(totalReturnPaisa, openReceivablePaisa) : 0;
  const excessCreditPaisa = Math.max(0, totalReturnPaisa - arReducedPaisa);

  const handleSelectInvoice = (docId: string) => {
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
      setFormError(t('saleReturn.originalRequired'));
      return;
    }

    const itemsPayload = returnRows
      .filter(
        (r) =>
          r.returnEntryQty.trim() !== '' && new Decimal(r.returnEntryQty.trim() || '0').gt(0),
      )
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

    const effectiveRefundMode = isWalkInDoc ? 'account' : refundMode;
    const parsed = postSaleReturnSchema.safeParse({
      saleDocId: selectedDoc.id,
      reason,
      disposition,
      refundMode: excessCreditPaisa > 0 ? effectiveRefundMode : 'account',
      refundAccountCode:
        excessCreditPaisa > 0 && effectiveRefundMode === 'account' ? refundAccountCode : '',
      items: itemsPayload,
    });

    if (!parsed.success) {
      setFormError(t(parsed.error.issues[0]?.message ?? 'purchaseReturn.reasonRequired'));
      return;
    }

    setSubmitting(true);
    const res = await erpService.postSaleReturn(parsed.data, {
      requestId: createRequestId(),
    });
    setSubmitting(false);

    if (!res.ok) {
      setFormError(t(res.error.message));
      return;
    }

    showToast(t('saleReturn.savedSuccess', { ref: res.data.returnRef }), 'success');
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
      key: 'sold',
      header: t('saleReturn.soldQtyCol'),
      width: '14%',
      align: 'end',
      renderCell: (row) => (
        <span className="num">
          <bdi dir="ltr">
            {row.soldQty} {row.entryUnit}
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
          .div(new Decimal(row.soldQty).gt(0) ? row.soldQty : 1)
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
            readOnly={mode === 'invoice'}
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
      const cus = doc.contactId ? contactMap.get(doc.contactId) : null;
      const cusName = cus
        ? isUrdu && cus.nameUr
          ? cus.nameUr
          : cus.name
        : doc.printName || t('sale.walkIn');
      for (const ret of doc.returns) {
        out.push({
          id: ret.id,
          docId: doc.id,
          returnRef: ret.returnRef,
          returnDate: ret.returnDate,
          invoiceRef: doc.ref,
          customerName: cusName,
          reason: ret.reason,
          disposition: ret.disposition ?? 'resellable',
          totalPaisa: ret.totalPaisa,
          refundPaisa: ret.refundPaisa,
        });
      }
    }
    out.sort(
      (a, b) =>
        b.returnDate.localeCompare(a.returnDate) || b.returnRef.localeCompare(a.returnRef),
    );
    return out;
  }, [contactMap, docs, isUrdu, t]);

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
      header: t('saleReturn.returnDate'),
      sortValue: (r) => r.returnDate,
      render: (r) => (
        <span className="num text-muted">
          <bdi dir="ltr">{r.returnDate}</bdi>
        </span>
      ),
    },
    {
      key: 'invoiceRef',
      header: t('purchase.invoiceNo'),
      render: (r) => (
        <span className="font-medium">
          <bdi dir="ltr">{r.invoiceRef}</bdi>
        </span>
      ),
    },
    {
      key: 'customer',
      header: t('saleReturn.customer'),
      render: (r) => <span>{r.customerName}</span>,
    },
    {
      key: 'disposition',
      header: t('saleReturn.dispositionLabel'),
      render: (r) =>
        r.disposition === 'damaged' ? (
          <Badge variant="danger">{t('saleReturn.damaged')}</Badge>
        ) : (
          <Badge variant="paid">{t('saleReturn.resellable')}</Badge>
        ),
    },
    {
      key: 'reason',
      header: t('purchaseReturn.reason'),
      render: (r) => <span>{r.reason}</span>,
    },
    {
      key: 'total',
      header: t('saleReturn.returnTotal'),
      align: 'end',
      render: (r) => (
        <span className="num font-semibold text-navy">
          <bdi dir="ltr">{formatPaisa(r.totalPaisa)}</bdi>
        </span>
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

  const browseFilteredInvoices = React.useMemo(() => {
    const q = browseSearch.trim().toLowerCase();
    return eligibleDocs.filter((d) => {
      if (browseFromDate && d.date < browseFromDate) return false;
      if (browseToDate && d.date > browseToDate) return false;
      if (browseContactId && d.contactId !== browseContactId) return false;
      if (!q) return true;
      const cus = d.contactId ? contactMap.get(d.contactId) : null;
      const lineMatch = d.lines.some(
        (l) =>
          l.productName.toLowerCase().includes(q) ||
          l.productNameUr.toLowerCase().includes(q) ||
          (productSkus.get(l.productId)?.includes(q) ?? false),
      );
      return (
        d.ref.toLowerCase().includes(q) ||
        (cus?.name.toLowerCase().includes(q) ?? false) ||
        (cus?.nameUr?.toLowerCase().includes(q) ?? false) ||
        (d.printName ?? '').toLowerCase().includes(q) ||
        d.date.includes(q) ||
        lineMatch
      );
    });
  }, [browseContactId, browseFromDate, browseSearch, browseToDate, contactMap, eligibleDocs, productSkus]);

  const title = mode === 'invoice' ? t('saleReturn.invoiceTitle') : t('saleReturn.itemTitle');

  return (
    <div>
      <PageHeader title={title} subtitle={t('saleReturn.subtitle')} />

      <Panel title={title} padded>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-3.5 md:grid-cols-2 lg:grid-cols-4">
            <FormField label={t('saleReturn.selectInvoice')} required className="lg:col-span-2">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <SearchCombobox
                    options={invoiceOptions}
                    value={selectedDocId}
                    onChange={handleSelectInvoice}
                    placeholder={t('saleReturn.selectInvoicePlaceholder')}
                    emptyText={t('common.noRecords')}
                    ariaLabel={t('saleReturn.selectInvoice')}
                  />
                </div>
                <Button type="button" onClick={() => setBrowseOpen(true)}>
                  {t('saleReturn.browseInvoices')}
                </Button>
              </div>
            </FormField>

            <FormField label={t('saleReturn.customer')}>
              <Input
                type="text"
                readOnly
                value={
                  selectedDoc
                    ? selectedCustomer
                      ? isUrdu && selectedCustomer.nameUr
                        ? selectedCustomer.nameUr
                        : selectedCustomer.name
                      : selectedDoc.printName || t('sale.walkIn')
                    : '-'
                }
              />
            </FormField>

            <FormField label={t('saleReturn.openAmount')}>
              <Input
                type="text"
                readOnly
                dir="ltr"
                value={selectedDoc ? formatPaisa(openReceivablePaisa) : '-'}
                className="font-semibold text-navy"
              />
            </FormField>
          </div>

          {selectedDoc ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                <span className="text-muted">
                  {t('saleReturn.invoiceDate')}: <bdi dir="ltr">{selectedDoc.date}</bdi> ·{' '}
                  {t('purchase.netTotal')}: <bdi dir="ltr">{formatPaisa(selectedDoc.totalPaisa)}</bdi>
                  {mode === 'invoice' ? ` · ${t('saleReturn.fullInvoiceHint')}` : ''}
                </span>
                {mode === 'item' ? (
                  <Button type="button" size="sm" onClick={handleFullReturn}>
                    {t('purchaseReturn.fullReturn')}
                  </Button>
                ) : null}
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
                  <div className="grid gap-3 sm:grid-cols-2">
                    <FormField label={t('saleReturn.dispositionLabel')}>
                      <Select
                        value={disposition}
                        onChange={(e) =>
                          setDisposition(e.target.value as 'resellable' | 'damaged')
                        }
                      >
                        <option value="resellable">{t('saleReturn.resellable')}</option>
                        <option value="damaged">{t('saleReturn.damaged')}</option>
                      </Select>
                    </FormField>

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
                  </div>

                  {excessCreditPaisa > 0 ? (
                    <div className="grid gap-3 rounded-[6px] border border-[#dce6f2] bg-[#f4f8fc] p-3 sm:grid-cols-2">
                      <FormField label={t('saleReturn.refundModeLabel')}>
                        <Select
                          value={isWalkInDoc ? 'account' : refundMode}
                          disabled={isWalkInDoc}
                          onChange={(e) =>
                            setRefundMode(e.target.value as 'account' | 'credit_only')
                          }
                        >
                          <option value="account">{t('saleReturn.refundToAccount')}</option>
                          <option value="credit_only">{t('saleReturn.creditOnly')}</option>
                        </Select>
                      </FormField>

                      {(isWalkInDoc || refundMode === 'account') ? (
                        <FormField label={t('saleReturn.refundAccount')} required>
                          <Select
                            value={refundAccountCode}
                            onChange={(e) => setRefundAccountCode(e.target.value)}
                          >
                            <option value="">{t('saleReturn.selectRefundAccount')}</option>
                            {cashAccounts.map((acc) => (
                              <option key={acc.code} value={acc.code}>
                                {acc.code} · {acc.name} ({formatPaisa(acc.balancePaisa)})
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
                    <span className="text-muted">{t('saleReturn.returnTotal')}</span>
                    <span className="num font-semibold text-navy">
                      <bdi dir="ltr">{formatPaisa(totalReturnPaisa)}</bdi>
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">{t('saleReturn.arReduced')}</span>
                    <span className="num">
                      <bdi dir="ltr">{formatPaisa(arReducedPaisa)}</bdi>
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-line pt-2 font-semibold text-brand">
                    <span>{t('saleReturn.excessCredit')}</span>
                    <span className="num">
                      <bdi dir="ltr">{formatPaisa(excessCreditPaisa)}</bdi>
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
              {t('saleReturn.saveReturn')}
            </Button>
          </div>
        </form>
      </Panel>

      <Panel title={t('saleReturn.historyTitle')}>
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
            <DialogTitle>{t('saleReturn.browseInvoices')}</DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-4">
              <Input
                type="text"
                className="sm:col-span-2"
                value={browseSearch}
                onChange={(e) => setBrowseSearch(e.target.value)}
                placeholder={t('saleReturn.selectInvoicePlaceholder')}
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
                aria-label={t('saleReturn.customer')}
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
                    <th className="px-3 py-2.5 text-start">{t('saleReturn.invoiceDate')}</th>
                    <th className="px-3 py-2.5 text-start">{t('saleReturn.customer')}</th>
                    <th className="num px-3 py-2.5 text-end">{t('common.total')}</th>
                    <th className="num px-3 py-2.5 text-end">{t('purchase.due')}</th>
                  </tr>
                </thead>
                <tbody>
                  {browseFilteredInvoices.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-muted">
                        {t('common.noRecords')}
                      </td>
                    </tr>
                  ) : (
                    browseFilteredInvoices.map((doc) => {
                      const cus = doc.contactId ? contactMap.get(doc.contactId) : null;
                      return (
                        <tr
                          key={doc.id}
                          className="cursor-pointer border-b border-line-soft hover:bg-brand-tint"
                          onClick={() => {
                            handleSelectInvoice(doc.id);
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
                            {cus
                              ? isUrdu && cus.nameUr
                                ? cus.nameUr
                                : cus.name
                              : doc.printName || t('sale.walkIn')}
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

      <TradeDocumentModal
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

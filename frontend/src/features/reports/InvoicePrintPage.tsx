import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Eye, Printer } from 'lucide-react';
import {
  formatPaisa,
  getDocumentOpenPaisa,
  prepareInvoicePrintData,
  type AccountWithBalance,
  type Contact,
  type InvoicePrintFormat,
  type TradeDocument,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import { CashMemoSheet } from '@/components/common/CashMemoSheet';
import { buildCashMemoHtml, getCashMemoLabels } from '@/lib/cashMemo';
import { printReportHtml } from '@/lib/reportExport';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { FormField } from '@/components/common/FormField';
import { DateRangeFilter } from '@/components/common/DateRangeFilter';
import { TradeDocumentModal } from '@/features/trade/TradeDocumentModal';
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

function extractRefNumber(ref: string): number {
  const m = /(\d+)$/.exec(ref);
  return m ? Number(m[1]) : 0;
}

export function InvoicePrintPage() {
  const { t, i18n } = useTranslation();
  const isUrdu = i18n.language === 'ur';
  const settings = useAppStore((s) => s.settings);
  const showToast = useAppStore((s) => s.showToast);
  const businessDate = settings?.businessDate ?? new Date().toISOString().slice(0, 10);

  const [saleDocs, setSaleDocs] = React.useState<TradeDocument[]>([]);
  const [purchaseDocs, setPurchaseDocs] = React.useState<TradeDocument[]>([]);
  const [contacts, setContacts] = React.useState<Contact[]>([]);
  const [accounts, setAccounts] = React.useState<AccountWithBalance[]>([]);
  const [loading, setLoading] = React.useState(true);

  const [docKind, setDocKind] = React.useState<'sale' | 'purchase' | 'sale_return' | 'purchase_return'>('sale');
  const [paperSize, setPaperSize] = React.useState<InvoicePrintFormat>('80mm');
  const [refFrom, setRefFrom] = React.useState('');
  const [refTo, setRefTo] = React.useState('');
  const [copies, setCopies] = React.useState<number>(1);
  const [singleDocId, setSingleDocId] = React.useState('');
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState(businessDate);
  const [search, setSearch] = React.useState('');

  const [singlePreviewDoc, setSinglePreviewDoc] = React.useState<TradeDocument | null>(null);
  const [batchPreviewOpen, setBatchPreviewOpen] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      erpService.listTradeDocuments('sale'),
      erpService.listTradeDocuments('purchase'),
      erpService.listContacts(),
      erpService.listAccounts(),
    ])
      .then(([sRes, pRes, cRes, aRes]) => {
        if (!active) return;
        if (sRes.ok) setSaleDocs(sRes.data);
        if (pRes.ok) setPurchaseDocs(pRes.data);
        if (cRes.ok) setContacts(cRes.data);
        if (aRes.ok) setAccounts(aRes.data);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const contactById = React.useMemo(() => {
    const map = new Map<string, Contact>();
    contacts.forEach((c) => map.set(c.id, c));
    return map;
  }, [contacts]);

  const kindDocs = React.useMemo(() => {
    const base = docKind === 'sale' || docKind === 'sale_return' ? saleDocs : purchaseDocs;
    const nonOpening = base.filter((d) => !d.isOpening);
    if (docKind === 'sale_return' || docKind === 'purchase_return') {
      return nonOpening.filter((d) => d.returns.length > 0);
    }
    return nonOpening;
  }, [docKind, saleDocs, purchaseDocs]);

  const matchedDocs = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    const lo = refFrom.trim() ? extractRefNumber(refFrom.trim()) : 0;
    const hi = refTo.trim() ? extractRefNumber(refTo.trim()) : Infinity;

    return kindDocs
      .filter((d) => {
        if (singleDocId && d.id !== singleDocId) return false;
        if (from && d.date < from) return false;
        if (to && d.date > to) return false;
        const n = extractRefNumber(d.ref);
        if (n < lo || n > hi) return false;
        if (q) {
          const c = contactById.get(d.contactId);
          const text = `${d.ref} ${c?.name ?? ''} ${c?.nameUr ?? ''} ${d.printName ?? ''}`.toLowerCase();
          if (!text.includes(q)) return false;
        }
        return true;
      })
      .slice()
      .sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true }));
  }, [kindDocs, singleDocId, from, to, refFrom, refTo, search, contactById]);

  const cashMemoLabels = React.useMemo(() => getCashMemoLabels(t), [t]);
  const isReturnMode = docKind === 'sale_return' || docKind === 'purchase_return';

  function buildBatchHtml(docs: TradeDocument[]): string {
    if (!settings) return '';
    return docs
      .flatMap((doc) => {
        const contact = doc.contactId ? contactById.get(doc.contactId) ?? null : null;
        if (isReturnMode) {
          return doc.returns.flatMap((ret) => {
            const payload = prepareInvoicePrintData(
              doc,
              settings,
              contact,
              paperSize,
              isUrdu ? 'ur' : 'en',
              { accounts, returnEvent: ret },
            );
            return Array.from({ length: copies }, () => buildCashMemoHtml(payload, cashMemoLabels));
          });
        }
        const payload = prepareInvoicePrintData(
          doc,
          settings,
          contact,
          paperSize,
          isUrdu ? 'ur' : 'en',
          { accounts },
        );
        return Array.from({ length: copies }, () => buildCashMemoHtml(payload, cashMemoLabels));
      })
      .join('');
  }

  function handlePrintBatch() {
    if (matchedDocs.length === 0) {
      showToast(t('reports.noMatchingInvoices'), 'error');
      return;
    }
    const contentHtml = buildBatchHtml(matchedDocs);
    printReportHtml({
      title: t('routes.invoicePrint24'),
      businessName: settings?.businessName ?? 'iSysware ERP',
      periodLabel: `${from || t('reports.allHistory')} — ${to || businessDate}`,
      filterSummary: `${matchedDocs.length} · ${paperSize}`,
      contentHtml,
      isRtl: isUrdu,
      paperSize,
      thermalHeightMm: 220,
      rawDocument: true,
    });
  }

  return (
    <div>
      <PageHeader
        title={t('routes.invoicePrint24')}
        subtitle={t('routeSummaries.invoicePrint24')}
      />

      <Panel title={t('reports.printInvoices')}>
        <div className="space-y-4">
          <div className="grid gap-3 md:grid-cols-3">
            <FormField label={t('reports.invoiceType')} htmlFor="ip-kind">
              <Select
                id="ip-kind"
                value={docKind}
                onChange={(e) => {
                  setDocKind(e.target.value as 'sale' | 'purchase' | 'sale_return' | 'purchase_return');
                  setRefFrom('');
                  setRefTo('');
                  setSingleDocId('');
                }}
              >
                <option value="sale">{t('reports.salesInvoice')}</option>
                <option value="purchase">{t('reports.purchaseBill')}</option>
                <option value="sale_return">{t('cashMemo.saleReturn', { defaultValue: 'Sales Return' })}</option>
                <option value="purchase_return">{t('cashMemo.purchaseReturn', { defaultValue: 'Purchase Return' })}</option>
              </Select>
            </FormField>

            <FormField label={t('reports.paperSize')} htmlFor="ip-paper">
              <Select
                id="ip-paper"
                value={paperSize}
                onChange={(e) => setPaperSize(e.target.value as InvoicePrintFormat)}
              >
                <option value="80mm">{t('sale.thermalFormat')}</option>
                <option value="A4">{t('sale.a4Format')}</option>
                <option value="A5">{t('sale.a5Format')}</option>
              </Select>
            </FormField>

            <FormField label={t('reports.copies')} htmlFor="ip-copies">
              <Select
                id="ip-copies"
                value={String(copies)}
                onChange={(e) => setCopies(Number(e.target.value))}
              >
                <option value="1">1</option>
                <option value="2">2</option>
                <option value="3">3</option>
              </Select>
            </FormField>

            <FormField label={t('reports.invoiceNoFrom')} htmlFor="ip-from">
              <Input
                id="ip-from"
                value={refFrom}
                placeholder="0001"
                onChange={(e) => setRefFrom(e.target.value)}
              />
            </FormField>

            <FormField label={t('reports.invoiceNoTo')} htmlFor="ip-to">
              <Input
                id="ip-to"
                value={refTo}
                placeholder="0099"
                onChange={(e) => setRefTo(e.target.value)}
              />
            </FormField>

            <FormField label={t('reports.singleInvoice')} htmlFor="ip-single">
              <Select
                id="ip-single"
                value={singleDocId}
                onChange={(e) => setSingleDocId(e.target.value)}
              >
                <option value="">{t('reports.allMatchingInvoices')}</option>
                {kindDocs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.ref}
                  </option>
                ))}
              </Select>
            </FormField>
          </div>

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
              setRefFrom('');
              setRefTo('');
              setSingleDocId('');
            }}
          />

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              disabled={matchedDocs.length === 0}
              onClick={() => setBatchPreviewOpen(true)}
            >
              <Eye className="h-4 w-4" />
              <span>{t('reports.previewBatch')}</span>
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={matchedDocs.length === 0}
              onClick={handlePrintBatch}
            >
              <Printer className="h-4 w-4" />
              <span>{t('reports.printPdf')}</span>
            </Button>
            <span className="text-[12.5px] text-muted">
              <bdi dir="ltr">{matchedDocs.length}</bdi> {t('reports.matchingCount')}
            </span>
          </div>

          {loading ? (
            <div className="py-10 text-center text-[13px] text-muted">{t('common.loading')}</div>
          ) : (
            <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-table-head text-table-head-text">
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('reports.sourceInvoiceRef')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('common.date')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('common.contact')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.invoiceTotal')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('reports.outstanding')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-center font-semibold">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {matchedDocs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-muted">
                        {t('reports.noMatchingInvoices')}
                      </td>
                    </tr>
                  ) : (
                    matchedDocs.map((d) => {
                      const c = contactById.get(d.contactId);
                      const party = c
                        ? isUrdu && c.nameUr
                          ? c.nameUr
                          : c.name
                        : d.printName || t('sale.walkIn');
                      return (
                        <tr key={d.id} className="border-t border-line-soft even:bg-row-alt hover:bg-brand-tint/50">
                          <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink"><bdi className="num-ltr">{d.ref}</bdi></td>
                          <td className="num whitespace-nowrap px-3 py-2.5"><bdi dir="ltr">{d.date}</bdi></td>
                          <td className="px-3 py-2.5">{party}</td>
                          <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(d.totalPaisa)}</bdi></td>
                          <td className="num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(getDocumentOpenPaisa(d))}</bdi></td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-center">
                            <Button type="button" size="sm" onClick={() => setSinglePreviewDoc(d)}>
                              {t('common.view')}
                            </Button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Panel>

      <TradeDocumentModal
        doc={singlePreviewDoc}
        contact={singlePreviewDoc?.contactId ? contactById.get(singlePreviewDoc.contactId) ?? null : null}
        accounts={accounts}
        open={Boolean(singlePreviewDoc)}
        initialFormat={paperSize}
        initialReturnId={
          isReturnMode && singlePreviewDoc?.returns.length
            ? singlePreviewDoc.returns[singlePreviewDoc.returns.length - 1]?.id
            : undefined
        }
        onOpenChange={(open) => {
          if (!open) setSinglePreviewDoc(null);
        }}
      />

      <Dialog open={batchPreviewOpen} onOpenChange={setBatchPreviewOpen}>
        <DialogContent className="w-[min(880px,95vw)]">
          <DialogHeader>
            <DialogTitle>
              {t('routes.invoicePrint24')} ({paperSize} × {copies})
            </DialogTitle>
          </DialogHeader>
          <DialogBody className="max-h-[65vh] space-y-4 overflow-auto bg-[#f3f3f3] p-4">
            {settings ? (
              <div className="space-y-4">
                {matchedDocs.flatMap((doc) => {
                  const contact = doc.contactId ? contactById.get(doc.contactId) ?? null : null;
                  if (isReturnMode) {
                    return doc.returns.flatMap((ret) => {
                      const payload = prepareInvoicePrintData(
                        doc,
                        settings,
                        contact,
                        paperSize,
                        isUrdu ? 'ur' : 'en',
                        { accounts, returnEvent: ret },
                      );
                      return Array.from({ length: copies }, (_, copyIdx) => (
                        <CashMemoSheet key={`${doc.id}-${ret.id}-${copyIdx}`} payload={payload} />
                      ));
                    });
                  }
                  const payload = prepareInvoicePrintData(
                    doc,
                    settings,
                    contact,
                    paperSize,
                    isUrdu ? 'ur' : 'en',
                    { accounts },
                  );
                  return Array.from({ length: copies }, (_, copyIdx) => (
                    <CashMemoSheet key={`${doc.id}-${copyIdx}`} payload={payload} />
                  ));
                })}
              </div>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="primary" onClick={handlePrintBatch}>
              <Printer className="h-4 w-4" />
              <span>{t('reports.printPdf')}</span>
            </Button>
            <Button type="button" onClick={() => setBatchPreviewOpen(false)}>
              {t('common.close')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

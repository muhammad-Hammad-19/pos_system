import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ROUTE_DEFINITIONS,
  isRouteAllowed,
  prepareInvoicePrintData,
  type AccountWithBalance,
  type Contact,
  type InvoicePrintFormat,
  type TradeDocument,
} from '@shared/index';
import { useAppStore } from '@/store/useAppStore';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { CashMemoSheet } from '@/components/common/CashMemoSheet';
import { buildCashMemoHtml, getCashMemoLabels } from '@/lib/cashMemo';
import { getElectronDesktop } from '@/lib/desktopBridge';
import { printReportHtml } from '@/lib/reportExport';
import { RevisionHistoryModal } from '@/features/trade/RevisionHistoryModal';
import { FileDown, History, Pencil, Printer } from 'lucide-react';

export interface TradeDocumentModalProps {
  doc: TradeDocument | null;
  contact?: Contact | null;
  accounts?: AccountWithBalance[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRequestReturn?: (doc: TradeDocument) => void;
  initialReturnId?: string;
  initialFormat?: InvoicePrintFormat;
}

export function TradeDocumentModal({
  doc,
  contact,
  accounts = [],
  open,
  onOpenChange,
  onRequestReturn,
  initialReturnId,
  initialFormat = 'A5',
}: TradeDocumentModalProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const settings = useAppStore((s) => s.settings);
  const session = useAppStore((s) => s.session);
  const isUrdu = i18n.language === 'ur';
  const [viewFormat, setViewFormat] = React.useState<InvoicePrintFormat>(initialFormat);
  const [selectedReturnId, setSelectedReturnId] = React.useState<string>(initialReturnId ?? '');
  const [historyOpen, setHistoryOpen] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setViewFormat(initialFormat);
      setSelectedReturnId(initialReturnId ?? '');
    }
  }, [doc?.id, open, initialReturnId, initialFormat]);

  if (!doc) return null;

  const isSale = doc.kind === 'sale';
  const isCreditSale = isSale && doc.paidPaisa < doc.totalPaisa;
  const canEditInvoice =
    !doc.returned &&
    !doc.isOpening &&
    isRouteAllowed(session, isSale ? 'editSalesInvoice' : 'editPurchaseInvoice');
  const canViewRevisionHistory =
    !doc.isOpening && isRouteAllowed(session, 'viewInvoiceRevisionHistory');
  const editTargetUrl = isSale
    ? `${isCreditSale ? ROUTE_DEFINITIONS.creditSale.path : ROUTE_DEFINITIONS.cashSale.path}?edit=${encodeURIComponent(doc.id)}`
    : `${ROUTE_DEFINITIONS.purchase.path}?edit=${encodeURIComponent(doc.id)}`;
  const activeReturn = selectedReturnId
    ? doc.returns.find((r) => r.id === selectedReturnId)
    : undefined;

  const printPayload = settings
    ? prepareInvoicePrintData(doc, settings, contact, viewFormat, isUrdu ? 'ur' : 'en', {
        accounts,
        returnEvent: activeReturn,
      })
    : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(880px,95vw)]">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pe-3">
            <DialogTitle>
              {activeReturn
                ? `${activeReturn.returnRef} (${doc.ref})`
                : isSale
                  ? t('sale.modalTitle', { ref: doc.ref })
                  : t('purchase.modalTitle', { ref: doc.ref })}
            </DialogTitle>
            <div className="flex flex-wrap items-center gap-1">
              {doc.returns.length > 0 ? (
                <select
                  aria-label={t('purchase.returnsRecorded')}
                  className="h-7 rounded-[4px] border border-line bg-white px-2 text-[12px] text-ink"
                  value={selectedReturnId}
                  onChange={(e) => setSelectedReturnId(e.target.value)}
                >
                  <option value="">{doc.ref}</option>
                  {doc.returns
                    .slice()
                    .reverse()
                    .map((ret) => (
                      <option key={ret.id} value={ret.id}>
                        {ret.returnRef} ({ret.returnDate})
                      </option>
                    ))}
                </select>
              ) : null}
              {(['80mm', 'A5', 'A4'] as const).map((fmt) => (
                <Button
                  key={fmt}
                  type="button"
                  size="sm"
                  variant={viewFormat === fmt ? 'primary' : 'default'}
                  onClick={() => setViewFormat(fmt)}
                >
                  {fmt === '80mm'
                    ? t('sale.thermalFormat')
                    : fmt === 'A5'
                      ? t('sale.a5Format')
                      : t('sale.a4Format')}
                </Button>
              ))}
            </div>
          </div>
        </DialogHeader>
        <DialogBody className="max-h-[72vh] overflow-auto bg-[#f3f3f3] p-4">
          {printPayload ? <CashMemoSheet payload={printPayload} /> : null}
        </DialogBody>
        <DialogFooter>
          {printPayload ? (
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                const contentHtml = buildCashMemoHtml(printPayload, getCashMemoLabels(t));
                printReportHtml({
                  title: printPayload.ref,
                  businessName: printPayload.businessName,
                  periodLabel: printPayload.date,
                  filterSummary: printPayload.format,
                  contentHtml,
                  isRtl: isUrdu,
                  paperSize: printPayload.format,
                  rawDocument: true,
                });
              }}
            >
              <Printer className="h-4 w-4" />
              <span>{t('reports.printPdf')}</span>
            </Button>
          ) : null}
          {printPayload && getElectronDesktop() ? (
            <Button
              type="button"
              onClick={() => {
                const desktop = getElectronDesktop();
                if (!desktop) return;
                const contentHtml = buildCashMemoHtml(printPayload, getCashMemoLabels(t));
                void desktop.exportHtmlToPdf({
                  html: `<div dir="${isUrdu ? 'rtl' : 'ltr'}">${contentHtml}</div>`,
                  paperSize: printPayload.format,
                  defaultFileName: `${printPayload.ref}_${printPayload.format}.pdf`,
                  title: printPayload.ref,
                });
              }}
            >
              <FileDown className="h-4 w-4" />
              <span>PDF</span>
            </Button>
          ) : null}
          {canEditInvoice && !activeReturn ? (
            <Button
              type="button"
              onClick={() => {
                onOpenChange(false);
                navigate(editTargetUrl);
              }}
            >
              <Pencil className="h-4 w-4" />
              <span>{t('trade.editInvoice', 'Edit Invoice')}</span>
            </Button>
          ) : null}
          {canViewRevisionHistory ? (
            <Button type="button" onClick={() => setHistoryOpen(true)}>
              <History className="h-4 w-4" />
              <span>{t('trade.revisionHistory', 'Revision History')}</span>
            </Button>
          ) : null}
          {onRequestReturn && !doc.returned && !activeReturn ? (
            <Button
              type="button"
              onClick={() => {
                onOpenChange(false);
                onRequestReturn(doc);
              }}
            >
              {t('purchase.returnAction')}
            </Button>
          ) : null}
          <Button type="button" onClick={() => onOpenChange(false)}>
            {t('common.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
      <RevisionHistoryModal doc={doc} open={historyOpen} onOpenChange={setHistoryOpen} />
    </Dialog>
  );
}

import { useTranslation } from 'react-i18next';
import { formatPaisa, type InvoicePrintData } from '@shared/index';
import {
  formatDisplayDate,
  formatUnitSummaries,
  getCashMemoLabels,
  getCashMemoSummaryRows,
  getInvoiceDigits,
} from '@/lib/cashMemo';

export interface CashMemoSheetProps {
  payload: InvoicePrintData;
}

export function CashMemoSheet({ payload }: CashMemoSheetProps) {
  const { t } = useTranslation();
  const labels = getCashMemoLabels(t);
  const docTypeLabel = labels.docTypeLabels[payload.docType];
  const summaryRows = getCashMemoSummaryRows(payload, labels);
  const unitSummaryText = formatUnitSummaries(payload.unitSummaries);
  const digits = getInvoiceDigits(payload.ref);
  const dateDisplay = formatDisplayDate(payload.date);

  return (
    <article className={`erp-inv-sheet erp-cash-memo erp-cash-memo--${payload.format}`}>
      <div className="erp-cm-header">
        <div>
          {payload.logoDataUrl ? (
            <img
              src={payload.logoDataUrl}
              alt={payload.businessName}
              className="erp-cm-logo"
            />
          ) : null}
        </div>
        <div className="erp-cm-center">
          <div className="erp-cm-biz-name">{payload.businessName}</div>
          <div className="erp-cm-biz-meta font-bold">{docTypeLabel}</div>
          {payload.businessEmail ? (
            <div className="erp-cm-biz-meta">
              {labels.email}: {payload.businessEmail}
            </div>
          ) : null}
          {payload.businessAddress ? (
            <div className="erp-cm-biz-meta">{payload.businessAddress}</div>
          ) : null}
          {payload.businessPhone ? (
            <div className="erp-cm-biz-meta">
              {labels.phone}: <bdi dir="ltr">{payload.businessPhone}</bdi>
            </div>
          ) : null}
        </div>
        <div />
      </div>

      <div className="erp-cm-heading-row">
        <div className="erp-cm-heading">{labels.invoiceHeading}</div>
        <div className="erp-cm-date-right">
          <bdi dir="ltr">{dateDisplay}</bdi>
        </div>
      </div>

      <div className="erp-cm-meta-list">
        <div className="erp-cm-meta-row">
          <span className="erp-cm-meta-label">{labels.invoiceNo}</span>
          <span className="erp-cm-digit-boxes" dir="ltr">
            {digits.map((d, idx) => (
              <span key={idx} className="erp-cm-digit-box">
                {d}
              </span>
            ))}
          </span>
          {payload.originalRef ? (
            <span className="ms-auto text-[0.9em]">
              {labels.originalInvoice}:{' '}
              <strong>
                <bdi dir="ltr">{payload.originalRef}</bdi>
              </strong>
            </span>
          ) : null}
        </div>
        <div className="erp-cm-meta-row">
          <span className="erp-cm-meta-label">{labels.name}</span>
          <strong>
            {payload.partyName}
            {payload.partyPhone ? (
              <span>
                {' '}
                (<bdi dir="ltr">{payload.partyPhone}</bdi>)
              </span>
            ) : null}
          </strong>
        </div>
        <div className="erp-cm-meta-row">
          <span className="erp-cm-meta-label">{labels.address}</span>
          <span>{payload.partyAddress || 'N/A'}</span>
        </div>
        {payload.kind === 'purchase' && (payload.supplierRef || payload.supplierPurchaseRef) ? (
          <div className="erp-cm-meta-row">
            <span className="erp-cm-meta-label">
              {payload.supplierRef ? labels.externalSupplierInvoice : labels.systemSupplierRef}:
            </span>
            <strong>
              <bdi dir="ltr">{payload.supplierRef || payload.supplierPurchaseRef}</bdi>
            </strong>
          </div>
        ) : null}
      </div>

      <table className="erp-cm-table">
        <thead>
          <tr>
            <th>{labels.itemName}</th>
            <th className="num">{labels.rate}</th>
            <th className="num">{labels.qty}</th>
            {payload.kind !== 'purchase' ||
            payload.lines.some((line) => Number(line.lineDiscountPct || 0) > 0) ? (
              <th className="num">{labels.discPct}</th>
            ) : null}
            <th className="num">{labels.amount}</th>
          </tr>
        </thead>
        <tbody>
          {payload.lines.map((line, i) => {
            const showItemDiscountCol =
              payload.kind !== 'purchase' ||
              payload.lines.some((l) => Number(l.lineDiscountPct || 0) > 0);
            const qtyText =
              Number(line.bonusQty) > 0
                ? `${line.paidQty} ${line.unit} (+${line.bonusQty} ${labels.bonus})`
                : `${line.paidQty} ${line.unit}`;
            return (
              <tr key={i}>
                <td>{line.name}</td>
                <td className="num">
                  <bdi dir="ltr">{line.rate}</bdi>
                </td>
                <td className="num">
                  <bdi dir="ltr">{qtyText}</bdi>
                </td>
                {showItemDiscountCol ? (
                  <td className="num">
                    <bdi dir="ltr">{line.lineDiscountPct || '0.00'}</bdi>
                  </td>
                ) : null}
                <td className="num">
                  <bdi dir="ltr">{formatPaisa(line.totalPaisa)}</bdi>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="erp-cm-bottom">
        <div className="erp-cm-left-summary">
          <table className="erp-cm-qty-table">
            <tbody>
              <tr>
                <td>{labels.totalItems}</td>
                <td>
                  <strong>
                    <bdi dir="ltr">{payload.itemCount}</bdi>
                  </strong>
                </td>
              </tr>
              <tr>
                <td>{labels.totalQty}</td>
                <td>
                  <strong>
                    <bdi dir="ltr">{unitSummaryText}</bdi>
                  </strong>
                </td>
              </tr>
            </tbody>
          </table>
          {payload.returnReason ? (
            <div className="mt-1">
              {labels.reason}: {payload.returnReason}
            </div>
          ) : payload.note ? (
            <div className="mt-1">{payload.note}</div>
          ) : null}
        </div>
        <div className="erp-cm-right-summary">
          {summaryRows.map((row, idx) => {
            const cls =
              row.variant === 'total'
                ? 'erp-cm-sum-row erp-cm-sum-row--total'
                : row.variant === 'strong'
                  ? 'erp-cm-sum-row erp-cm-sum-row--strong'
                  : 'erp-cm-sum-row';
            return (
              <div key={idx} className={cls}>
                <span>{row.label}</span>
                <span className="num">
                  <bdi dir="ltr">{row.value}</bdi>
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="erp-cm-thanks" dir="rtl">
        ہمارے دکان میں آنے کا شکریہ
      </div>
      <div className="erp-cm-footer">
        <div>
          Contact for Billing Software: iSysware · <bdi dir="ltr">+92 314 8843707</bdi>
        </div>
      </div>
    </article>
  );
}

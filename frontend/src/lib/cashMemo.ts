import { formatPaisa, type InvoicePrintData } from '@shared/index';
import type { TFunction } from 'i18next';
import { escapeHtml } from '@/lib/reportExport';

export interface CashMemoLabels {
  cashMemoTitle: string;
  invoiceHeading: string;
  docTypeLabels: Record<InvoicePrintData['docType'], string>;
  date: string;
  invoiceNo: string;
  originalInvoice: string;
  name: string;
  address: string;
  phone: string;
  email: string;
  itemName: string;
  rate: string;
  qty: string;
  discPct: string;
  amount: string;
  bonus: string;
  totalItems: string;
  totalQty: string;
  grossTotal: string;
  discount: string;
  charges: string;
  totalCurrentBill: string;
  cashTendered: string;
  netPayment: string;
  amountReceived: string;
  amountPaid: string;
  creditAdjusted: string;
  previousBalance: string;
  outstandingBalance: string;
  changeReturned: string;
  refundPaid: string;
  paymentAccount: string;
  creditUnpaid: string;
  creditAdjustmentOnly: string;
  reason: string;
  externalSupplierInvoice: string;
  systemSupplierRef: string;
}

export function getCashMemoLabels(t: TFunction): CashMemoLabels {
  return {
    cashMemoTitle: t('cashMemo.cashMemoTitle', { defaultValue: 'CASH MEMO' }),
    invoiceHeading: t('cashMemo.invoiceHeading', { defaultValue: 'INVOICE' }),
    docTypeLabels: {
      paid_sale: t('cashMemo.paidSale', { defaultValue: 'Cash Memo / Paid Sale' }),
      credit_sale: t('cashMemo.creditSale', { defaultValue: 'Credit Sale' }),
      purchase: t('cashMemo.purchase', { defaultValue: 'Purchase Bill' }),
      sale_return: t('cashMemo.saleReturn', { defaultValue: 'Sales Return' }),
      purchase_return: t('cashMemo.purchaseReturn', { defaultValue: 'Purchase Return' }),
    },
    date: t('common.date', { defaultValue: 'Date' }),
    invoiceNo: t('cashMemo.invNoShort', { defaultValue: 'Inv. No:' }),
    originalInvoice: t('cashMemo.originalInvoice', { defaultValue: 'Orig. Inv #' }),
    name: t('cashMemo.nameLabel', { defaultValue: 'Name:' }),
    address: t('cashMemo.addressLabel', { defaultValue: 'Address:' }),
    phone: t('common.phone', { defaultValue: 'Phone' }),
    email: t('common.email', { defaultValue: 'Email' }),
    itemName: t('cashMemo.itemName', { defaultValue: 'Item Name' }),
    rate: t('cashMemo.rate', { defaultValue: 'Rate' }),
    qty: t('cashMemo.qty', { defaultValue: 'QTY' }),
    discPct: t('cashMemo.discPct', { defaultValue: 'Dis%' }),
    amount: t('cashMemo.amount', { defaultValue: 'Amount' }),
    bonus: t('purchase.bonusCol', { defaultValue: 'Bonus' }),
    totalItems: t('cashMemo.totalItems', { defaultValue: 'T. Item:' }),
    totalQty: t('cashMemo.totalQty', { defaultValue: 'T. qty:' }),
    grossTotal: t('cashMemo.grossTotal', { defaultValue: 'Gross Total' }),
    discount: t('cashMemo.discShort', { defaultValue: 'Disc' }),
    charges: t('cashMemo.anyCharges', { defaultValue: 'Any Charges' }),
    totalCurrentBill: t('cashMemo.totalCurrentBill', { defaultValue: 'Total Current Bill' }),
    cashTendered: t('cashMemo.cashTendered', { defaultValue: 'Cash Tendered' }),
    netPayment: t('cashMemo.netPayment', { defaultValue: 'Net Payment' }),
    amountReceived: t('cashMemo.amountReceived', { defaultValue: 'Amount Received' }),
    amountPaid: t('cashMemo.amountPaid', { defaultValue: 'Amount Paid' }),
    creditAdjusted: t('cashMemo.creditAdjusted', { defaultValue: 'Credit Adjusted' }),
    previousBalance: t('cashMemo.previousBalance', { defaultValue: 'Previous Balance' }),
    outstandingBalance: t('cashMemo.outstandingBalance', { defaultValue: 'Outstanding Balance' }),
    changeReturned: t('cashMemo.changeReturned', { defaultValue: 'Change Returned' }),
    refundPaid: t('cashMemo.refundPaid', { defaultValue: 'Refund Paid' }),
    paymentAccount: t('cashMemo.paymentAccount', { defaultValue: 'Payment Account' }),
    creditUnpaid: t('cashMemo.creditUnpaid', { defaultValue: 'Credit (Unpaid)' }),
    creditAdjustmentOnly: t('cashMemo.creditAdjustmentOnly', { defaultValue: 'Credit Adjustment' }),
    reason: t('purchase.returnReason', { defaultValue: 'Reason' }),
    externalSupplierInvoice: t('cashMemo.externalSupplierInvoice', { defaultValue: 'Supplier Inv #' }),
    systemSupplierRef: t('cashMemo.systemSupplierRef', { defaultValue: 'Supplier Ref #' }),
  };
}

export interface CashMemoSummaryRow {
  label: string;
  value: string;
  variant?: 'normal' | 'total' | 'strong';
}

export function getInvoiceDigits(ref: string): string[] {
  const m = /(\d+)$/.exec(ref.trim());
  const core = m ? m[1]! : ref.trim();
  return core.split('');
}

export function formatDisplayDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return isoDate;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function getCashMemoSummaryRows(
  payload: InvoicePrintData,
  labels: CashMemoLabels,
): CashMemoSummaryRow[] {
  const isReturn = payload.docType === 'sale_return' || payload.docType === 'purchase_return';
  const isSale = payload.kind === 'sale';

  const rows: CashMemoSummaryRow[] = [
    { label: labels.grossTotal, value: formatPaisa(payload.grossPaisa), variant: 'strong' },
    { label: labels.discount, value: formatPaisa(payload.totalDiscountPaisa) },
    { label: labels.charges, value: formatPaisa(payload.chargesPaisa) },
    ...(payload.chargesPaisa > 0 && payload.chargesReason
      ? [{ label: 'Reason', value: payload.chargesReason }]
      : []),
    {
      label: labels.totalCurrentBill,
      value: formatPaisa(payload.totalPaisa),
      variant: 'total',
    },
  ];

  if (isReturn) {
    rows.push({
      label: labels.creditAdjusted,
      value: formatPaisa(payload.returnCreditAdjustedPaisa),
    });
    if (payload.refundedPaisa > 0) {
      rows.push({
        label: labels.refundPaid,
        value: formatPaisa(payload.refundedPaisa),
      });
    }
  } else if (isSale && payload.changePaisa > 0 && payload.tenderPaisa > payload.paidPaisa) {
    rows.push({
      label: labels.cashTendered,
      value: formatPaisa(payload.tenderPaisa),
    });
  } else {
    rows.push({
      label: isSale ? labels.amountReceived : labels.amountPaid,
      value: formatPaisa(payload.paidPaisa),
    });
  }

  if (payload.kind === 'purchase') {
    const currentBillOutstanding = Math.max(0, payload.totalPaisa - payload.paidPaisa);
    rows.push({
      label: 'Current Bill Outstanding',
      value: formatPaisa(currentBillOutstanding),
    });
    rows.push({
      label: 'Previous Supplier Balance',
      value: formatPaisa(payload.previousBalancePaisa),
    });
    rows.push({
      label: 'Total Outstanding Balance',
      value: formatPaisa(payload.outstandingBalancePaisa),
      variant: 'strong',
    });
  } else {
    rows.push({
      label: labels.previousBalance,
      value: formatPaisa(payload.previousBalancePaisa),
    });
    rows.push({
      label: labels.outstandingBalance,
      value: formatPaisa(payload.outstandingBalancePaisa),
      variant: 'strong',
    });
  }

  if (!isReturn && payload.changePaisa > 0) {
    rows.push({
      label: labels.changeReturned,
      value: formatPaisa(payload.changePaisa),
      variant: 'strong',
    });
    if (isSale && payload.tenderPaisa > payload.paidPaisa) {
      rows.push({
        label: labels.netPayment,
        value: formatPaisa(payload.paidPaisa),
        variant: 'strong',
      });
    }
  }

  const acctText = payload.paymentAccountCode
    ? payload.paymentAccountName && payload.paymentAccountName !== payload.paymentAccountCode
      ? `${payload.paymentAccountName} (${payload.paymentAccountCode})`
      : payload.paymentAccountCode
    : isReturn
      ? labels.creditAdjustmentOnly
      : labels.creditUnpaid;

  rows.push({
    label: labels.paymentAccount,
    value: acctText,
  });

  return rows;
}

export function formatUnitSummaries(unitSummaries: InvoicePrintData['unitSummaries']): string {
  if (unitSummaries.length === 0) return '0';
  return unitSummaries.map((u) => `${u.qty} ${u.unit}`).join(', ');
}

export function buildCashMemoHtml(payload: InvoicePrintData, labels: CashMemoLabels): string {
  const docTypeLabel = labels.docTypeLabels[payload.docType];
  const summaryRows = getCashMemoSummaryRows(payload, labels);
  const unitSummaryText = formatUnitSummaries(payload.unitSummaries);
  const digits = getInvoiceDigits(payload.ref);
  const dateDisplay = formatDisplayDate(payload.date);

  const logoHtml = payload.logoDataUrl
    ? `<img src="${escapeHtml(payload.logoDataUrl)}" alt="${escapeHtml(payload.businessName)}" class="erp-cm-logo" />`
    : '<div></div>';

  const digitBoxesHtml = digits
    .map((d) => `<span class="erp-cm-digit-box">${escapeHtml(d)}</span>`)
    .join('');

  const showItemDiscountCol =
    payload.kind !== 'purchase' ||
    payload.lines.some((line) => Number(line.lineDiscountPct || 0) > 0);
  const rowsHtml = payload.lines
    .map((line) => {
      const qtyText =
        Number(line.bonusQty) > 0
          ? `${line.paidQty} ${line.unit} (+${line.bonusQty} ${labels.bonus})`
          : `${line.paidQty} ${line.unit}`;
      return `<tr>
        <td>${escapeHtml(line.name)}</td>
        <td class="num"><bdi dir="ltr">${escapeHtml(line.rate)}</bdi></td>
        <td class="num"><bdi dir="ltr">${escapeHtml(qtyText)}</bdi></td>
        ${showItemDiscountCol ? `<td class="num"><bdi dir="ltr">${escapeHtml(line.lineDiscountPct || '0.00')}</bdi></td>` : ''}
        <td class="num"><bdi dir="ltr">${escapeHtml(formatPaisa(line.totalPaisa))}</bdi></td>
      </tr>`;
    })
    .join('');

  const summaryHtml = summaryRows
    .map((row) => {
      const cls =
        row.variant === 'total'
          ? 'erp-cm-sum-row erp-cm-sum-row--total'
          : row.variant === 'strong'
            ? 'erp-cm-sum-row erp-cm-sum-row--strong'
            : 'erp-cm-sum-row';
      return `<div class="${cls}"><span>${escapeHtml(row.label)}</span><span class="num"><bdi dir="ltr">${escapeHtml(row.value)}</bdi></span></div>`;
    })
    .join('');

  return `<article class="erp-inv-sheet erp-cash-memo erp-cash-memo--${escapeHtml(payload.format)}">
    <div class="erp-cm-header">
      <div>${logoHtml}</div>
      <div class="erp-cm-center">
        <div class="erp-cm-biz-name">${escapeHtml(payload.businessName)}</div>
        <div class="erp-cm-biz-meta" style="font-weight:700;">${escapeHtml(docTypeLabel)}</div>
        ${payload.businessEmail ? `<div class="erp-cm-biz-meta">${escapeHtml(labels.email)}: ${escapeHtml(payload.businessEmail)}</div>` : ''}
        ${payload.businessAddress ? `<div class="erp-cm-biz-meta">${escapeHtml(payload.businessAddress)}</div>` : ''}
        ${payload.businessPhone ? `<div class="erp-cm-biz-meta">${escapeHtml(labels.phone)}: <bdi dir="ltr">${escapeHtml(payload.businessPhone)}</bdi></div>` : ''}
      </div>
      <div></div>
    </div>

    <div class="erp-cm-heading-row">
      <div class="erp-cm-heading">${escapeHtml(labels.invoiceHeading)}</div>
      <div class="erp-cm-date-right"><bdi dir="ltr">${escapeHtml(dateDisplay)}</bdi></div>
    </div>

    <div class="erp-cm-meta-list">
      <div class="erp-cm-meta-row">
        <span class="erp-cm-meta-label">${escapeHtml(labels.invoiceNo)}</span>
        <span class="erp-cm-digit-boxes" dir="ltr">${digitBoxesHtml}</span>
        ${payload.originalRef ? `<span style="margin-inline-start:auto;font-size:0.9em;">${escapeHtml(labels.originalInvoice)}: <strong><bdi dir="ltr">${escapeHtml(payload.originalRef)}</bdi></strong></span>` : ''}
      </div>
      <div class="erp-cm-meta-row">
        <span class="erp-cm-meta-label">${escapeHtml(labels.name)}</span>
        <strong>${escapeHtml(payload.partyName)}${payload.partyPhone ? ` (<bdi dir="ltr">${escapeHtml(payload.partyPhone)}</bdi>)` : ''}</strong>
      </div>
      <div class="erp-cm-meta-row">
        <span class="erp-cm-meta-label">${escapeHtml(labels.address)}</span>
        <span>${escapeHtml(payload.partyAddress || 'N/A')}</span>
      </div>
      ${payload.kind === 'purchase' && (payload.supplierRef || payload.supplierPurchaseRef) ? `<div class="erp-cm-meta-row">
        <span class="erp-cm-meta-label">${escapeHtml(payload.supplierRef ? labels.externalSupplierInvoice : labels.systemSupplierRef)}:</span>
        <strong><bdi dir="ltr">${escapeHtml(payload.supplierRef || payload.supplierPurchaseRef || '')}</bdi></strong>
      </div>` : ''}
    </div>

    <table class="erp-cm-table">
      <thead>
        <tr>
          <th>${escapeHtml(labels.itemName)}</th>
          <th class="num">${escapeHtml(labels.rate)}</th>
          <th class="num">${escapeHtml(labels.qty)}</th>
          ${showItemDiscountCol ? `<th class="num">${escapeHtml(labels.discPct)}</th>` : ''}
          <th class="num">${escapeHtml(labels.amount)}</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>

    <div class="erp-cm-bottom">
      <div class="erp-cm-left-summary">
        <table class="erp-cm-qty-table">
          <tbody>
            <tr>
              <td>${escapeHtml(labels.totalItems)}</td>
              <td><strong><bdi dir="ltr">${payload.itemCount}</bdi></strong></td>
            </tr>
            <tr>
              <td>${escapeHtml(labels.totalQty)}</td>
              <td><strong><bdi dir="ltr">${escapeHtml(unitSummaryText)}</bdi></strong></td>
            </tr>
          </tbody>
        </table>
        ${payload.returnReason ? `<div style="margin-top:4px;">${escapeHtml(labels.reason)}: ${escapeHtml(payload.returnReason)}</div>` : ''}
        ${!payload.returnReason && payload.note ? `<div style="margin-top:4px;">${escapeHtml(payload.note)}</div>` : ''}
      </div>
      <div class="erp-cm-right-summary">
        ${summaryHtml}
      </div>
    </div>

    <div class="erp-cm-thanks" dir="rtl">ہمارے دکان میں آنے کا شکریہ</div>
    <div class="erp-cm-footer">
      <div>Contact for Billing Software: iSysware · <bdi dir="ltr">+92 314 8843707</bdi></div>
    </div>
  </article>`;
}

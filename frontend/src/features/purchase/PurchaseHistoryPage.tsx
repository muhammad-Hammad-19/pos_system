import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ROUTE_DEFINITIONS,
  formatPaisa,
  getDocumentOpenPaisa,
  isRouteAllowed,
  type AccountWithBalance,
  type Contact,
  type TradeDocument,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import { getLocalIsoDate } from '@/lib/date';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { DateRangeFilter } from '@/components/common/DateRangeFilter';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { PurchaseDocumentModal } from '@/features/purchase/PurchaseDocumentModal';
import { RevisionHistoryModal } from '@/features/trade/RevisionHistoryModal';

type BillStatusFilter = 'all' | 'paid' | 'partial' | 'credit' | 'returned';

function getDocStatus(doc: TradeDocument): Exclude<BillStatusFilter, 'all'> {
  if (doc.returned) return 'returned';
  const open = getDocumentOpenPaisa(doc);
  if (open === 0) return 'paid';
  if (doc.paidPaisa > 0) return 'partial';
  return 'credit';
}

export function PurchaseHistoryPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const businessDate = useAppStore(
    (s) => s.settings?.businessDate ?? getLocalIsoDate(s.settings?.timezone),
  );
  const session = useAppStore((s) => s.session);
  const canEditPurchase = isRouteAllowed(session, 'editPurchaseInvoice');
  const canViewRevisions = isRouteAllowed(session, 'viewInvoiceRevisionHistory');
  const isUrdu = i18n.language === 'ur';

  const [docs, setDocs] = React.useState<TradeDocument[]>([]);
  const [contacts, setContacts] = React.useState<Contact[]>([]);
  const [accounts, setAccounts] = React.useState<AccountWithBalance[]>([]);

  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [search, setSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<BillStatusFilter>('all');
  const [viewedDoc, setViewedDoc] = React.useState<TradeDocument | null>(null);
  const [historyDoc, setHistoryDoc] = React.useState<TradeDocument | null>(null);

  const loadData = React.useCallback(async () => {
    const [docRes, conRes, accRes] = await Promise.all([
      erpService.listTradeDocuments('purchase', { includeOpening: false }),
      erpService.listContacts('supplier'),
      erpService.listAccounts(),
    ]);
    if (docRes.ok) setDocs(docRes.data);
    if (conRes.ok) setContacts(conRes.data);
    if (accRes.ok) setAccounts(accRes.data);
  }, []);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  const contactMap = React.useMemo(() => {
    const map = new Map<string, Contact>();
    for (const c of contacts) map.set(c.id, c);
    return map;
  }, [contacts]);

  const filteredDocs = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return docs.filter((doc) => {
      if (from && doc.date < from) return false;
      if (to && doc.date > to) return false;
      if (statusFilter !== 'all' && getDocStatus(doc) !== statusFilter) return false;
      if (!q) return true;
      const supplier = contactMap.get(doc.contactId);
      return (
        doc.ref.toLowerCase().includes(q) ||
        (doc.supplierRef?.toLowerCase().includes(q) ?? false) ||
        (doc.supplierPurchaseRef?.toLowerCase().includes(q) ?? false) ||
        (supplier?.name.toLowerCase().includes(q) ?? false) ||
        (supplier?.nameUr.toLowerCase().includes(q) ?? false) ||
        (supplier?.code.toLowerCase().includes(q) ?? false)
      );
    });
  }, [contactMap, docs, from, search, statusFilter, to]);

  const totals = React.useMemo(() => {
    return filteredDocs.reduce(
      (acc, doc) => {
        const retCredit = doc.returns.reduce((s, r) => s + r.totalPaisa, 0);
        acc.totalPaisa += doc.totalPaisa;
        acc.returnPaisa += retCredit;
        acc.paidPaisa += doc.paidPaisa;
        acc.offsetPaisa += doc.offsetPaisa;
        acc.openPaisa += getDocumentOpenPaisa(doc);
        return acc;
      },
      { totalPaisa: 0, returnPaisa: 0, paidPaisa: 0, offsetPaisa: 0, openPaisa: 0 },
    );
  }, [filteredDocs]);

  const columns: Array<DataTableColumn<TradeDocument>> = [
    {
      key: 'ref',
      header: t('purchase.invoiceNo'),
      sortValue: (d) => d.ref,
      render: (d) => (
        <span className="font-semibold text-navy">
          <bdi dir="ltr">{d.ref}</bdi>
        </span>
      ),
      footer: t('common.total'),
    },
    {
      key: 'date',
      header: t('purchase.date'),
      sortValue: (d) => d.date,
      render: (d) => (
        <span className="num text-muted">
          <bdi dir="ltr">{d.date}</bdi>
        </span>
      ),
    },
    {
      key: 'supplier',
      header: t('purchase.supplier'),
      render: (d) => {
        const c = contactMap.get(d.contactId);
        const name = c ? (isUrdu && c.nameUr ? c.nameUr : c.name) : d.contactId;
        return (
          <div>
            <div className="font-medium text-ink">{name}</div>
            {d.supplierRef ? (
              <div className="text-[11px] text-muted">
                {t('purchase.externalRefShort')}: <bdi dir="ltr">{d.supplierRef}</bdi>
              </div>
            ) : null}
            {d.supplierPurchaseRef ? (
              <div className="text-[11px] text-brand">
                {t('purchase.systemRefShort')}: <bdi dir="ltr">{d.supplierPurchaseRef}</bdi>
              </div>
            ) : null}
          </div>
        );
      },
    },
    {
      key: 'total',
      header: t('common.total'),
      align: 'end',
      sortValue: (d) => d.totalPaisa,
      render: (d) => (
        <span className="num font-medium">
          <bdi dir="ltr">{formatPaisa(d.totalPaisa)}</bdi>
        </span>
      ),
      footer: <bdi dir="ltr">{formatPaisa(totals.totalPaisa)}</bdi>,
    },
    {
      key: 'returnCredit',
      header: t('purchase.returnCredit'),
      align: 'end',
      render: (d) => {
        const ret = d.returns.reduce((acc, r) => acc + r.totalPaisa, 0);
        return (
          <span className="num text-muted">
            <bdi dir="ltr">{formatPaisa(ret)}</bdi>
          </span>
        );
      },
      footer: <bdi dir="ltr">{formatPaisa(totals.returnPaisa)}</bdi>,
    },
    {
      key: 'paid',
      header: t('purchase.paidAmount'),
      align: 'end',
      sortValue: (d) => d.paidPaisa,
      render: (d) => (
        <span className="num">
          <bdi dir="ltr">{formatPaisa(d.paidPaisa)}</bdi>
        </span>
      ),
      footer: <bdi dir="ltr">{formatPaisa(totals.paidPaisa)}</bdi>,
    },
    {
      key: 'due',
      header: t('purchase.due'),
      align: 'end',
      sortValue: (d) => getDocumentOpenPaisa(d),
      render: (d) => (
        <span className="num font-semibold text-navy">
          <bdi dir="ltr">{formatPaisa(getDocumentOpenPaisa(d))}</bdi>
        </span>
      ),
      footer: <bdi dir="ltr">{formatPaisa(totals.openPaisa)}</bdi>,
    },
    {
      key: 'status',
      header: t('purchase.status'),
      render: (d) => {
        const st = getDocStatus(d);
        if (st === 'returned') return <Badge variant="void">{t('purchase.statusReturned')}</Badge>;
        if (st === 'paid') return <Badge variant="paid">{t('purchase.statusPaid')}</Badge>;
        if (st === 'partial') return <Badge variant="due">{t('purchase.statusPartial')}</Badge>;
        return <Badge variant="danger">{t('purchase.statusCredit')}</Badge>;
      },
    },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'end',
      render: (d) => (
        <div className="inline-flex items-center justify-end gap-1.5">
          <Button type="button" size="sm" onClick={() => setViewedDoc(d)}>
            {t('purchase.viewInvoice')}
          </Button>
          {canEditPurchase && !d.returned && !d.isOpening ? (
            <Button
              type="button"
              size="sm"
              onClick={() => navigate(`${ROUTE_DEFINITIONS.purchase.path}?edit=${encodeURIComponent(d.id)}`)}
            >
              {t('trade.editInvoice', 'Edit')}
            </Button>
          ) : null}
          {canViewRevisions && !d.isOpening ? (
            <Button type="button" size="sm" onClick={() => setHistoryDoc(d)}>
              {t('trade.historyShort', 'History')}
            </Button>
          ) : null}
          {!d.returned ? (
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={() => navigate(`/purchase/returns?doc=${encodeURIComponent(d.id)}`)}
            >
              {t('purchase.returnAction')}
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title={t('purchase.historyTitle')}
        subtitle={t('purchase.subtitle')}
        actions={
          <Button type="button" variant="primary" onClick={() => navigate('/purchase/new')}>
            {t('routes.purchase')}
          </Button>
        }
      />

      <Panel title={t('purchase.historyRegister')}>
        <DataTable
          columns={columns}
          rows={filteredDocs}
          getRowKey={(d) => d.id}
          emptyText={t('common.noRecords')}
          toolbar={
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
                setTo('');
                setSearch('');
                setStatusFilter('all');
              }}
              extraControls={
                <div className="grid min-w-[140px] gap-1">
                  <Label>{t('purchase.status')}</Label>
                  <Select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as BillStatusFilter)}
                  >
                    <option value="all">{t('master.allStatuses')}</option>
                    <option value="paid">{t('purchase.statusPaid')}</option>
                    <option value="partial">{t('purchase.statusPartial')}</option>
                    <option value="credit">{t('purchase.statusCredit')}</option>
                    <option value="returned">{t('purchase.statusReturned')}</option>
                  </Select>
                </div>
              }
            />
          }
        />
      </Panel>

      <PurchaseDocumentModal
        doc={viewedDoc}
        contact={viewedDoc ? contactMap.get(viewedDoc.contactId) : undefined}
        accounts={accounts}
        open={!!viewedDoc}
        onOpenChange={(open) => {
          if (!open) setViewedDoc(null);
        }}
        onRequestReturn={(doc) => navigate(`/purchase/returns?doc=${encodeURIComponent(doc.id)}`)}
      />
      <RevisionHistoryModal
        doc={historyDoc}
        open={!!historyDoc}
        onOpenChange={(open) => {
          if (!open) setHistoryDoc(null);
        }}
      />
    </div>
  );
}

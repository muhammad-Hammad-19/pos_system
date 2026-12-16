import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  formatPaisa,
  type InvoiceRevisionRecord,
  type TradeDocument,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

export interface RevisionHistoryModalProps {
  doc: TradeDocument | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function RevisionHistoryModal({
  doc,
  open,
  onOpenChange,
}: RevisionHistoryModalProps) {
  const { t } = useTranslation();
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState('');
  const [revisions, setRevisions] = React.useState<InvoiceRevisionRecord[]>([]);

  React.useEffect(() => {
    if (!open || !doc) return;
    let active = true;
    setLoading(true);
    setError('');
    erpService
      .listInvoiceRevisions(doc.kind, doc.id)
      .then((res) => {
        if (!active) return;
        if (!res.ok) {
          setError(t(res.error.message));
          setRevisions([]);
        } else {
          setRevisions(res.data);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [doc, open, t]);

  if (!doc) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(860px,95vw)]">
        <DialogHeader>
          <DialogTitle>
            {t('trade.revisionHistoryTitle', {
              defaultValue: 'Invoice Revision History — {{ref}}',
              ref: doc.ref,
            })}
          </DialogTitle>
        </DialogHeader>
        <DialogBody className="max-h-[70vh] space-y-3 overflow-auto">
          {loading ? (
            <div className="py-6 text-center text-[13px] text-muted">
              {t('common.loading', 'Loading...')}
            </div>
          ) : error ? (
            <div className="rounded-[6px] border border-danger/30 bg-danger-tint px-3 py-2 text-[13px] text-danger">
              {error}
            </div>
          ) : (() => {
            const earliestRev = revisions.length > 0 ? revisions[revisions.length - 1] : null;
            let origSnap: Record<string, unknown> | null = null;
            if (earliestRev?.previousSnapshotJson) {
              try {
                origSnap = JSON.parse(earliestRev.previousSnapshotJson);
              } catch {
                origSnap = null;
              }
            }
            const origTotalPaisa = earliestRev ? earliestRev.previousTotalPaisa : doc.totalPaisa;
            const origDate = String(origSnap?.businessDate ?? doc.date);
            const origChargesPaisa = Number(origSnap?.chargesPaisa ?? doc.chargesPaisa);
            const origChargesReason = String(origSnap?.chargesReason ?? doc.chargesReason ?? '');
            const origItemsSummary = Array.isArray(origSnap?.lines)
              ? origSnap.lines
                  .map(
                    (l: { productName?: string; paidEntryQty?: string; ratePerEnteredUnit?: string }) =>
                      `${l.productName ?? ''} x${l.paidEntryQty ?? ''} @${l.ratePerEnteredUnit ?? ''}`,
                  )
                  .join(', ')
              : doc.lines
                  .map((l) => `${l.productName} x${l.paidEntryQty} @${l.ratePerEnteredUnit}`)
                  .join(', ');

            const originalBaselineCard = (
              <div
                key={`${doc.id}_rev_1`}
                className="rounded-[7px] border border-line bg-canvas p-3.5 text-[13px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
                  <div className="flex items-center gap-2">
                    <Badge variant="paid">Rev #1</Badge>
                    <span className="font-semibold text-ink">
                      {t('trade.originalInvoice', 'Original Posted Invoice')}
                    </span>
                  </div>
                  <div className="text-[12px] text-muted">
                    {doc.actorName} · {new Date(doc.createdAt).toLocaleString()}
                  </div>
                </div>
                <div className="mt-2 grid gap-2 rounded-[5px] bg-surface p-2.5 text-[12px] sm:grid-cols-2">
                  <div>
                    <span className="text-muted">Total: </span>
                    <strong className="num">
                      <bdi dir="ltr">{formatPaisa(origTotalPaisa)}</bdi>
                    </strong>
                    <div>Date: {origDate}</div>
                  </div>
                  <div>
                    <div>
                      Charges: <bdi dir="ltr">{formatPaisa(origChargesPaisa)}</bdi>
                      {origChargesReason ? ` (${origChargesReason})` : ''}
                    </div>
                    <div>Items: {origItemsSummary || '-'}</div>
                  </div>
                </div>
              </div>
            );

            if (revisions.length === 0) {
              return (
                <>
                  {originalBaselineCard}
                  <div className="rounded-[6px] border border-line bg-canvas px-4 py-4 text-center text-[13px] text-muted">
                    {t('trade.noRevisions', 'No edits have been recorded for this invoice.')}
                  </div>
                </>
              );
            }

            return (
              <>
                {revisions.map((rev) => {
                  const delta = rev.revisedTotalPaisa - rev.previousTotalPaisa;
                  let prevSnap: Record<string, unknown> | null = null;
                  let updSnap: Record<string, unknown> | null = null;
                  try {
                    if (rev.previousSnapshotJson) prevSnap = JSON.parse(rev.previousSnapshotJson);
                    if (rev.updatedSnapshotJson) updSnap = JSON.parse(rev.updatedSnapshotJson);
                  } catch {
                    // ignore malformed JSON
                  }
                  return (
                    <div
                      key={rev.id}
                      className="rounded-[7px] border border-line bg-surface p-3.5 text-[13px]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
                        <div className="flex items-center gap-2">
                          <Badge variant="due">Rev #{rev.revisionNumber}</Badge>
                          <span className="font-semibold text-ink">{rev.editReason}</span>
                        </div>
                        <div className="text-[12px] text-muted">
                          {rev.editedByName} · {new Date(rev.createdAt).toLocaleString()}
                        </div>
                      </div>
                      <div className="mt-2 grid gap-2 sm:grid-cols-3 tabular-nums">
                        <div>
                          <span className="text-muted">Original Total: </span>
                          <strong className="num">
                            <bdi dir="ltr">{formatPaisa(rev.previousTotalPaisa)}</bdi>
                          </strong>
                        </div>
                        <div>
                          <span className="text-muted">Revised Total: </span>
                          <strong className="num">
                            <bdi dir="ltr">{formatPaisa(rev.revisedTotalPaisa)}</bdi>
                          </strong>
                        </div>
                        <div>
                          <span className="text-muted">Net Change: </span>
                          <strong className="num">
                            <bdi dir="ltr">
                              {delta >= 0 ? '+' : ''}
                              {formatPaisa(delta)}
                            </bdi>
                          </strong>
                        </div>
                      </div>
                      {prevSnap && updSnap ? (
                        <div className="mt-2 grid gap-2 rounded-[5px] bg-canvas p-2.5 text-[12px] sm:grid-cols-2">
                          <div>
                            <div className="font-semibold text-muted">Original Snapshot</div>
                            <div>Date: {String(prevSnap.businessDate ?? '-')}</div>
                            <div>
                              Charges: <bdi dir="ltr">{formatPaisa(Number(prevSnap.chargesPaisa ?? 0))}</bdi>
                              {prevSnap.chargesReason ? ` (${String(prevSnap.chargesReason)})` : ''}
                            </div>
                            <div>
                              Items:{' '}
                              {Array.isArray(prevSnap.lines)
                                ? prevSnap.lines
                                    .map(
                                      (l: { productName?: string; paidEntryQty?: string; ratePerEnteredUnit?: string }) =>
                                        `${l.productName ?? ''} x${l.paidEntryQty ?? ''} @${l.ratePerEnteredUnit ?? ''}`,
                                    )
                                    .join(', ')
                                : '-'}
                            </div>
                          </div>
                          <div>
                            <div className="font-semibold text-muted">Revised Snapshot</div>
                            <div>Date: {String(updSnap.businessDate ?? '-')}</div>
                            <div>
                              Charges: <bdi dir="ltr">{formatPaisa(Number(updSnap.chargesPaisa ?? 0))}</bdi>
                              {updSnap.chargesReason ? ` (${String(updSnap.chargesReason)})` : ''}
                            </div>
                            <div>
                              Items:{' '}
                              {Array.isArray(updSnap.lines)
                                ? updSnap.lines
                                    .map(
                                      (l: { productName?: string; paidEntryQty?: string; ratePerEnteredUnit?: string }) =>
                                        `${l.productName ?? ''} x${l.paidEntryQty ?? ''} @${l.ratePerEnteredUnit ?? ''}`,
                                    )
                                    .join(', ')
                                : '-'}
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
                {originalBaselineCard}
              </>
            );
          })()}
        </DialogBody>
        <DialogFooter>
          <Button type="button" onClick={() => onOpenChange(false)}>
            {t('common.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarCheck2, Printer } from 'lucide-react';
import {
  formatPaisa,
  toMinorUnits,
  type DayClosingRecord,
  type OpenDaySummary,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import { createRequestId } from '@/lib/utils';
import { formatBusinessDate, formatLocalDateTime, getLocalIsoDate, resolveTimezone } from '@/lib/date';
import { buildSimpleHtmlTable, printReportHtml } from '@/lib/reportExport';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export function DayEndPage() {
  const { t, i18n } = useTranslation();
  const isUrdu = i18n.language === 'ur';
  const settings = useAppStore((s) => s.settings);
  const hasUnsavedDraft = useAppStore((s) => s.hasUnsavedDraft);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const showToast = useAppStore((s) => s.showToast);

  const [openDay, setOpenDay] = React.useState<OpenDaySummary | null>(null);
  const [history, setHistory] = React.useState<DayClosingRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [closing, setClosing] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [viewClosing, setViewClosing] = React.useState<DayClosingRecord | null>(null);
  const [actualCashInput, setActualCashInput] = React.useState('0.00');
  const [varianceReason, setVarianceReason] = React.useState('');
  const [now, setNow] = React.useState(() => new Date());

  React.useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const loadState = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await erpService.getDayEndState();
      if (res.ok) {
        setOpenDay(res.data.openDay);
        setHistory(res.data.history);
        const cashAcc = res.data.openDay.accounts.find((a) => a.accountCode === '1000');
        const expected = cashAcc ? cashAcc.closingPaisa : 0;
        setActualCashInput((expected / 100).toFixed(2));
        setVarianceReason('');
      } else {
        setErrorMsg(t(res.error.message, res.error.message));
      }
    } finally {
      setLoading(false);
    }
  }, [t]);

  React.useEffect(() => {
    void loadState();
  }, [loadState]);

  const tz = resolveTimezone(settings?.timezone);
  const osLocalDate = getLocalIsoDate(tz, now);
  const clockDiscrepancy = Boolean(openDay && openDay.businessDate !== osLocalDate);

  const expectedCashPaisa = React.useMemo(() => {
    const cashAcc = openDay?.accounts.find((a) => a.accountCode === '1000');
    return cashAcc ? cashAcc.closingPaisa : 0;
  }, [openDay]);

  const parsedActualCashPaisa = React.useMemo(() => {
    const trimmed = actualCashInput.trim();
    if (!trimmed) return null;
    try {
      const paisa = toMinorUnits(trimmed);
      return Number.isInteger(paisa) && paisa >= 0 ? paisa : null;
    } catch {
      return null;
    }
  }, [actualCashInput]);

  const cashVariancePaisa =
    parsedActualCashPaisa !== null ? parsedActualCashPaisa - expectedCashPaisa : 0;
  const needsVarianceReason = parsedActualCashPaisa !== null && cashVariancePaisa !== 0;

  function handleOpenCloseConfirm() {
    setErrorMsg(null);
    if (parsedActualCashPaisa === null) {
      setErrorMsg(t('utilities.invalidPhysicalCashAmount'));
      return;
    }
    if (cashVariancePaisa !== 0 && !varianceReason.trim()) {
      setErrorMsg(t('utilities.cashVarianceReasonRequired'));
      return;
    }
    setConfirmOpen(true);
  }

  async function handleConfirmCloseDay() {
    if (!openDay) return;
    if (parsedActualCashPaisa === null) {
      setErrorMsg(t('utilities.invalidPhysicalCashAmount'));
      setConfirmOpen(false);
      return;
    }
    if (cashVariancePaisa !== 0 && !varianceReason.trim()) {
      setErrorMsg(t('utilities.cashVarianceReasonRequired'));
      setConfirmOpen(false);
      return;
    }
    setClosing(true);
    setErrorMsg(null);
    try {
      const res = await erpService.closeBusinessDay(
        {
          businessDate: openDay.businessDate,
          hasActiveDraft: hasUnsavedDraft,
          createAutoBackup: true,
          actualCashPaisa: parsedActualCashPaisa,
          ...(varianceReason.trim() ? { varianceReason: varianceReason.trim() } : {}),
        },
        { requestId: createRequestId() },
      );
      if (!res.ok) {
        setErrorMsg(t(res.error.message, res.error.message));
        setConfirmOpen(false);
        return;
      }

      setConfirmOpen(false);
      await bootstrap();
      await loadState();

      if (res.data.closedRecord.autoBackupStatus === 'failed') {
        showToast(t('utilities.dayClosedBackupFailed'), 'error');
      } else {
        showToast(t('utilities.dayClosedSuccess', { next: res.data.nextBusinessDate }), 'success');
      }
    } finally {
      setClosing(false);
    }
  }

  function printClosingSheet(record: DayClosingRecord) {
    const sectionHtml = buildSimpleHtmlTable({
      title: `${t('routes.dayEnd')} · ${formatBusinessDate(record.date)}`,
      columns: [
        { label: t('accounts.accountName'), kind: 'text' },
        { label: t('utilities.openingCol'), kind: 'currency', align: 'right' },
        { label: t('payments.receivedCol'), kind: 'currency', align: 'right' },
        { label: t('payments.paidCol'), kind: 'currency', align: 'right' },
        { label: t('utilities.closingCol'), kind: 'currency', align: 'right' },
      ],
      rows: record.accounts.map((a) => [
        { text: `${a.accountCode} · ${a.accountName}` },
        { text: formatPaisa(a.openingPaisa), numeric: a.openingPaisa / 100 },
        { text: formatPaisa(a.receivedPaisa), numeric: a.receivedPaisa / 100 },
        { text: formatPaisa(a.paidPaisa), numeric: a.paidPaisa / 100 },
        { text: formatPaisa(a.closingPaisa), numeric: a.closingPaisa / 100 },
      ]),
    });

    printReportHtml({
      title: `${t('routes.dayEnd')} · ${record.date}`,
      businessName: settings?.businessName ?? 'iSysware ERP',
      periodLabel: formatBusinessDate(record.date),
      filterSummary: `${t('utilities.closedBy')}: ${record.closedBy}`,
      contentHtml: sectionHtml,
      isRtl: isUrdu,
    });
  }

  return (
    <div className="space-y-4">
      <PageHeader title={t('routes.dayEnd')} subtitle={t('routeSummaries.dayEnd')} />

      <Panel title={t('utilities.openBusinessDay')} padded>
        {loading || !openDay ? (
          <div className="py-10 text-center text-[13px] text-muted">{t('common.loading')}</div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 rounded-[7px] border border-line bg-brand-tint p-3.5 text-[12.5px] sm:grid-cols-3">
              <div>
                <div className="text-[11px] text-muted">{t('app.businessDate')}</div>
                <div className="text-[15px] font-semibold text-ink">
                  <bdi dir="ltr">{formatBusinessDate(openDay.businessDate)}</bdi>
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted">{t('utilities.systemDateTime')}</div>
                <div className="font-medium text-ink">
                  <bdi dir="ltr">{formatLocalDateTime(tz, now)}</bdi>
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted">{t('utilities.nextBusinessDate')}</div>
                <div className="font-semibold text-brand">
                  <bdi dir="ltr">{formatBusinessDate(openDay.nextBusinessDate)}</bdi>
                </div>
              </div>
            </div>

            {clockDiscrepancy ? (
              <div className="rounded-[6px] border border-[#facc15]/60 bg-[#fefce8] px-3 py-2 text-[12px] text-[#854d0e]">
                {t('utilities.clockDiscrepancyHint', {
                  open: openDay.businessDate,
                  system: osLocalDate,
                })}
              </div>
            ) : null}

            {openDay.hasFutureEntries ? (
              <div className="rounded-[6px] border border-danger/30 bg-[#fef2f2] px-3 py-2 text-[12.5px] font-medium text-danger">
                {t('utilities.futureEntriesBeforeClose')}
              </div>
            ) : null}

            <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-table-head text-table-head-text">
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('utilities.salesCountCol')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('utilities.purchasesCountCol')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('utilities.returnsCountCol')}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('utilities.vouchersCountCol')}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-t border-line-soft font-semibold text-ink">
                    <td className="num px-3 py-2.5"><bdi dir="ltr">{openDay.salesCount}</bdi></td>
                    <td className="num px-3 py-2.5"><bdi dir="ltr">{openDay.purchasesCount}</bdi></td>
                    <td className="num px-3 py-2.5"><bdi dir="ltr">{openDay.returnsCount}</bdi></td>
                    <td className="num px-3 py-2.5"><bdi dir="ltr">{openDay.voucherCount}</bdi></td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-table-head text-table-head-text">
                    <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.accountName')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('utilities.openingCol')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('payments.receivedCol')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('payments.paidCol')}</th>
                    <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('utilities.closingCol')}</th>
                  </tr>
                </thead>
                <tbody>
                  {openDay.accounts.map((acc) => (
                    <tr key={acc.accountCode} className="border-t border-line-soft even:bg-row-alt">
                      <td className="px-3 py-2.5 font-medium text-navy">
                        <bdi dir="ltr">{acc.accountCode}</bdi> · {acc.accountName}
                      </td>
                      <td className="num px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(acc.openingPaisa)}</bdi></td>
                      <td className="num px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(acc.receivedPaisa)}</bdi></td>
                      <td className="num px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(acc.paidPaisa)}</bdi></td>
                      <td className="num px-3 py-2.5 text-end font-semibold"><bdi dir="ltr">{formatPaisa(acc.closingPaisa)}</bdi></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="space-y-3 rounded-[7px] border border-line bg-brand-tint p-3.5 text-[12.5px]">
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <div className="text-[11px] text-muted">{t('utilities.expectedClosingCash')}</div>
                  <div className="mt-1 text-[15px] font-semibold text-ink">
                    <bdi dir="ltr">{formatPaisa(expectedCashPaisa)}</bdi>
                  </div>
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="dayend-actual-cash">{t('utilities.actualPhysicalCash')}</Label>
                  <Input
                    id="dayend-actual-cash"
                    type="number"
                    step="0.01"
                    min="0"
                    value={actualCashInput}
                    onChange={(e) => {
                      setActualCashInput(e.target.value);
                      setErrorMsg(null);
                    }}
                  />
                </div>
                <div>
                  <div className="text-[11px] text-muted">{t('utilities.cashVariance')}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <span className="text-[15px] font-semibold text-ink">
                      <bdi dir="ltr">
                        {parsedActualCashPaisa !== null ? formatPaisa(cashVariancePaisa) : '—'}
                      </bdi>
                    </span>
                    {parsedActualCashPaisa !== null ? (
                      <Badge
                        variant={
                          cashVariancePaisa === 0
                            ? 'paid'
                            : cashVariancePaisa < 0
                              ? 'danger'
                              : 'void'
                        }
                      >
                        {cashVariancePaisa === 0
                          ? t('utilities.cashMatched')
                          : cashVariancePaisa < 0
                            ? t('utilities.cashShortage')
                            : t('utilities.cashExcess')}
                      </Badge>
                    ) : null}
                  </div>
                </div>
              </div>

              {needsVarianceReason ? (
                <div className="grid gap-1.5">
                  <Label htmlFor="dayend-variance-reason">
                    {t('utilities.varianceReason')} <span className="text-danger">*</span>
                  </Label>
                  <Input
                    id="dayend-variance-reason"
                    maxLength={240}
                    placeholder={t('utilities.varianceReasonPlaceholder')}
                    value={varianceReason}
                    onChange={(e) => {
                      setVarianceReason(e.target.value);
                      setErrorMsg(null);
                    }}
                  />
                </div>
              ) : null}
            </div>

            {errorMsg ? (
              <div role="alert" className="text-[12.5px] font-medium text-danger">
                {errorMsg}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-[12px] text-muted">{t('utilities.dayEndRuleHint')}</p>
              <Button
                type="button"
                variant="primary"
                disabled={closing || openDay.hasFutureEntries}
                onClick={handleOpenCloseConfirm}
              >
                <CalendarCheck2 className="h-4 w-4" />
                <span>{t('utilities.closeDayBtn')}</span>
              </Button>
            </div>
          </div>
        )}
      </Panel>

      <Panel title={t('utilities.closedBusinessDays')}>
        <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
          <table className="w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-table-head text-table-head-text">
                <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('common.date')}</th>
                <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('utilities.closedBy')}</th>
                <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('utilities.closedAt')}</th>
                <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('utilities.vouchersCountCol')}</th>
                <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('utilities.cashVariance')}</th>
                <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('utilities.autoBackup')}</th>
                <th className="whitespace-nowrap px-3 py-2.5 text-center font-semibold">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {history.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-muted">
                    {t('common.noRecords')}
                  </td>
                </tr>
              ) : (
                history.map((item) => (
                  <tr key={item.id} className="border-t border-line-soft even:bg-row-alt">
                    <td className="num px-3 py-2.5 font-medium text-navy">
                      <bdi dir="ltr">{formatBusinessDate(item.date)}</bdi>
                    </td>
                    <td className="px-3 py-2.5">{item.closedBy}</td>
                    <td className="num px-3 py-2.5 text-muted">
                      <bdi dir="ltr">{formatLocalDateTime(tz, new Date(item.closedAt))}</bdi>
                    </td>
                    <td className="num px-3 py-2.5 text-end"><bdi dir="ltr">{item.voucherCount}</bdi></td>
                    <td className="num px-3 py-2.5 text-end">
                      <bdi dir="ltr">{formatPaisa(item.variancePaisa ?? 0)}</bdi>
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge
                        variant={
                          item.autoBackupStatus === 'saved'
                            ? 'paid'
                            : item.autoBackupStatus === 'failed'
                              ? 'danger'
                              : 'void'
                        }
                      >
                        {item.autoBackupStatus}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <Button type="button" size="sm" onClick={() => setViewClosing(item)}>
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

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="w-[min(460px,95vw)]">
          <DialogHeader>
            <DialogTitle>{t('utilities.closeDayBtn')}</DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-2 text-[13px] text-ink">
            <p>{t('utilities.closeDayConfirm', { date: openDay?.businessDate, next: openDay?.nextBusinessDate })}</p>
            <div className="rounded-[6px] border border-line bg-brand-tint p-2.5 text-[12px] space-y-1">
              <div className="flex justify-between gap-2">
                <span className="text-muted">{t('utilities.expectedClosingCash')}</span>
                <span className="font-semibold"><bdi dir="ltr">{formatPaisa(expectedCashPaisa)}</bdi></span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted">{t('utilities.actualPhysicalCash')}</span>
                <span className="font-semibold">
                  <bdi dir="ltr">{parsedActualCashPaisa !== null ? formatPaisa(parsedActualCashPaisa) : '—'}</bdi>
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted">{t('utilities.cashVariance')}</span>
                <span className="font-semibold"><bdi dir="ltr">{formatPaisa(cashVariancePaisa)}</bdi></span>
              </div>
              {varianceReason.trim() ? (
                <div className="pt-1 text-muted">
                  {t('utilities.varianceReason')}: <span className="text-ink">{varianceReason.trim()}</span>
                </div>
              ) : null}
            </div>
            {hasUnsavedDraft ? (
              <p className="font-medium text-danger">{t('utilities.activeDraftBeforeDayEnd')}</p>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button type="button" onClick={() => setConfirmOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={closing || hasUnsavedDraft}
              onClick={() => void handleConfirmCloseDay()}
            >
              {t('common.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(viewClosing)} onOpenChange={(o) => !o && setViewClosing(null)}>
        <DialogContent className="w-[min(700px,95vw)]">
          <DialogHeader>
            <DialogTitle>
              {viewClosing
                ? `${t('utilities.closedBusinessDay')} · ${formatBusinessDate(viewClosing.date)}`
                : ''}
            </DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-3">
            {viewClosing ? (
              <>
                <div className="grid gap-3 rounded-[6px] border border-line bg-brand-tint p-3 text-[12px] sm:grid-cols-3">
                  <div>
                    <div className="text-[11px] text-muted">{t('utilities.expectedClosingCash')}</div>
                    <div className="font-semibold text-ink">
                      <bdi dir="ltr">{formatPaisa(viewClosing.expectedCashPaisa ?? 0)}</bdi>
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-muted">{t('utilities.actualPhysicalCash')}</div>
                    <div className="font-semibold text-ink">
                      <bdi dir="ltr">{formatPaisa(viewClosing.actualCashPaisa ?? viewClosing.expectedCashPaisa ?? 0)}</bdi>
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-muted">{t('utilities.cashVariance')}</div>
                    <div className="font-semibold text-ink">
                      <bdi dir="ltr">{formatPaisa(viewClosing.variancePaisa ?? 0)}</bdi>
                    </div>
                  </div>
                  {viewClosing.varianceReason ? (
                    <div className="sm:col-span-3 text-muted">
                      {t('utilities.varianceReason')}: <span className="text-ink">{viewClosing.varianceReason}</span>
                    </div>
                  ) : null}
                </div>
                <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
                <table className="w-full border-collapse text-[12.5px]">
                  <thead>
                    <tr className="bg-table-head text-table-head-text">
                      <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.accountName')}</th>
                      <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('utilities.openingCol')}</th>
                      <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('payments.receivedCol')}</th>
                      <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('payments.paidCol')}</th>
                      <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('utilities.closingCol')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {viewClosing.accounts.map((acc) => (
                      <tr key={acc.accountCode} className="border-t border-line-soft even:bg-row-alt">
                        <td className="px-3 py-2.5 font-medium text-navy">
                          <bdi dir="ltr">{acc.accountCode}</bdi> · {acc.accountName}
                        </td>
                        <td className="num px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(acc.openingPaisa)}</bdi></td>
                        <td className="num px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(acc.receivedPaisa)}</bdi></td>
                        <td className="num px-3 py-2.5 text-end"><bdi dir="ltr">{formatPaisa(acc.paidPaisa)}</bdi></td>
                        <td className="num px-3 py-2.5 text-end font-semibold"><bdi dir="ltr">{formatPaisa(acc.closingPaisa)}</bdi></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            ) : null}
          </DialogBody>
          <DialogFooter>
            {viewClosing ? (
              <Button type="button" variant="primary" onClick={() => printClosingSheet(viewClosing)}>
                <Printer className="h-4 w-4" />
                <span>{t('reports.printPdf')}</span>
              </Button>
            ) : null}
            <Button type="button" onClick={() => setViewClosing(null)}>
              {t('common.close')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

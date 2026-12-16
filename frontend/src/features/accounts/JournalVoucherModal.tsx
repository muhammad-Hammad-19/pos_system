import { useTranslation } from 'react-i18next';
import { formatPaisa, type ChartAccount, type JournalEntry } from '@shared/index';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';

export interface JournalVoucherModalProps {
  entry: JournalEntry | null;
  accounts: ChartAccount[];
  contactName?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function JournalVoucherModal({
  entry,
  accounts,
  contactName,
  open,
  onOpenChange,
}: JournalVoucherModalProps) {
  const { t } = useTranslation();

  if (!entry) return null;

  const totalDr = entry.lines.reduce((acc, l) => acc + l.debitPaisa, 0);
  const totalCr = entry.lines.reduce((acc, l) => acc + l.creditPaisa, 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(780px,95vw)]">
        <DialogHeader>
          <DialogTitle>
            {t('accounts.voucherDetailTitle', { ref: entry.ref })}
          </DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div className="grid gap-3 rounded-[7px] border border-line bg-brand-tint p-3.5 text-[12.5px] sm:grid-cols-2 md:grid-cols-4">
            <div>
              <div className="text-[11px] text-muted">{t('accounts.voucherRef')}</div>
              <div className="font-semibold text-ink">
                <bdi dir="ltr">{entry.ref}</bdi>
              </div>
            </div>
            <div>
              <div className="text-[11px] text-muted">{t('common.date')}</div>
              <div className="num font-medium text-ink">
                <bdi dir="ltr">{entry.date}</bdi>
              </div>
            </div>
            <div>
              <div className="text-[11px] text-muted">{t('accounts.entryType')}</div>
              <div className="font-medium text-ink">{entry.type}</div>
            </div>
            <div>
              <div className="text-[11px] text-muted">{t('accounts.postedBy')}</div>
              <div className="font-medium text-ink">{entry.actorName}</div>
            </div>
            <div className="sm:col-span-2 md:col-span-4">
              <div className="text-[11px] text-muted">{t('accounts.narration')}</div>
              <div className="font-medium text-ink">
                {entry.desc}
                {contactName ? ` · ${contactName}` : ''}
              </div>
            </div>
          </div>

          <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
            <table className="w-full border-collapse text-[12.5px]">
              <thead>
                <tr className="bg-table-head text-table-head-text">
                  <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.accountCode')}</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('accounts.accountName')}</th>
                  <th className="px-3 py-2.5 text-start font-semibold">{t('accounts.lineNote')}</th>
                  <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.debit')}</th>
                  <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('accounts.credit')}</th>
                </tr>
              </thead>
              <tbody>
                {entry.lines.map((line, i) => {
                  const acc = accounts.find((a) => a.code === line.accountCode);
                  return (
                    <tr key={`${line.accountCode}-${i}`} className="border-t border-line-soft even:bg-row-alt">
                      <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink">
                        <bdi dir="ltr">{line.accountCode}</bdi>
                      </td>
                      <td className="px-3 py-2.5">{acc?.name ?? line.accountCode}</td>
                      <td className="px-3 py-2.5 text-muted">{line.note || '—'}</td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                        <bdi dir="ltr">{formatPaisa(line.debitPaisa)}</bdi>
                      </td>
                      <td className="num whitespace-nowrap px-3 py-2.5 text-end">
                        <bdi dir="ltr">{formatPaisa(line.creditPaisa)}</bdi>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-line bg-row-total font-semibold text-ink">
                  <td colSpan={3} className="px-3 py-2.5">
                    {t('common.total')}
                  </td>
                  <td className="num px-3 py-2.5 text-end">
                    <bdi dir="ltr">{formatPaisa(totalDr)}</bdi>
                  </td>
                  <td className="num px-3 py-2.5 text-end">
                    <bdi dir="ltr">{formatPaisa(totalCr)}</bdi>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="primary" onClick={() => onOpenChange(false)}>
            {t('common.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

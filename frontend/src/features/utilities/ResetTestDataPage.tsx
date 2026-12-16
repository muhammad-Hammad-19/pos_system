import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Download, RotateCcw, Trash2 } from 'lucide-react';
import type { ResetDemoMode } from '@shared/index';
import { erpService } from '@/services/erpService';
import { createRequestId } from '@/lib/utils';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { FormField } from '@/components/common/FormField';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export function ResetTestDataPage() {
  const { t } = useTranslation();
  const bootstrap = useAppStore((s) => s.bootstrap);
  const showToast = useAppStore((s) => s.showToast);
  // The real SQLite database never bulk-deletes posted records; only the isolated test double can reset.
  const resetSupported = useAppStore((s) => s.storageBackend) !== 'sqlite';

  const [pendingMode, setPendingMode] = React.useState<ResetDemoMode | null>(null);
  const [confirmText, setConfirmText] = React.useState('');
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function handleDownloadBackup() {
    setBusy(true);
    try {
      const res = await erpService.createBackupSnapshot('Manual', { requestId: createRequestId() });
      if (!res.ok) {
        showToast(t(res.error.message, res.error.message), 'error');
        return;
      }
      if (!res.data.meta) {
        showToast(t('utilities.backupDownloadFailed'), 'error');
        return;
      }
      const file = await erpService.downloadBackupFile(res.data.meta.id);
      if (!file.ok) {
        showToast(t(file.error.message, file.error.message), 'error');
        return;
      }
      const url = URL.createObjectURL(file.data.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.data.fileName || res.data.meta.fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1200);
      showToast(t('utilities.backupCreatedDownload'), 'success');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmReset(e: React.FormEvent) {
    e.preventDefault();
    if (!pendingMode) return;
    setErrorMsg(null);
    if (confirmText.trim() !== 'CLEAR') {
      setErrorMsg(t('utilities.resetConfirmationRequired'));
      return;
    }

    setBusy(true);
    try {
      const res = await erpService.resetDemoWorkspace(
        { mode: pendingMode, confirmation: 'CLEAR' },
        { requestId: createRequestId() },
      );
      if (!res.ok) {
        setErrorMsg(t(res.error.message, res.error.message));
        return;
      }
      setPendingMode(null);
      setConfirmText('');
      await bootstrap();
      showToast(t('utilities.resetSuccess'), 'success');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader title={t('routes.reset27')} subtitle={t('utilities.resetSubtitle')} />

      <Panel title={t('utilities.dataControls')}>
        <div className="max-w-[780px] space-y-4">
          <div className="flex items-start gap-2.5 rounded-[7px] border border-[#facc15]/60 bg-[#fefce8] p-3.5 text-[12.5px] text-[#854d0e]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {resetSupported ? t('utilities.resetWarningText') : t('utilities.resetNotAvailable')}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button type="button" disabled={busy} onClick={() => void handleDownloadBackup()}>
              <Download className="h-4 w-4" />
              <span>{t('utilities.downloadBackupFirst')}</span>
            </Button>

            {resetSupported ? (
              <>
            <Button
              type="button"
              variant="danger"
              disabled={busy}
              onClick={() => {
                setPendingMode('transactions');
                setConfirmText('');
                setErrorMsg(null);
              }}
            >
              <Trash2 className="h-4 w-4" />
              <span>{t('utilities.clearTransactionsKeepMasters')}</span>
            </Button>

            <Button
              type="button"
              variant="danger"
              disabled={busy}
              onClick={() => {
                setPendingMode('all');
                setConfirmText('');
                setErrorMsg(null);
              }}
            >
              <RotateCcw className="h-4 w-4" />
              <span>{t('utilities.restoreSampleData')}</span>
            </Button>
              </>
            ) : null}
          </div>
        </div>
      </Panel>

      <Dialog open={Boolean(pendingMode)} onOpenChange={(o) => !o && setPendingMode(null)}>
        <DialogContent className="w-[min(450px,95vw)]">
          <DialogHeader>
            <DialogTitle>{t('routes.reset27')}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleConfirmReset}>
            <DialogBody className="space-y-3 text-[13px]">
              <p className="text-ink">
                {pendingMode === 'transactions'
                  ? t('utilities.confirmTransactionsDesc')
                  : t('utilities.confirmFullResetDesc')}
              </p>
              <FormField label={t('utilities.typeClearLabel')} htmlFor="reset-clear-input" required>
                <Input
                  id="reset-clear-input"
                  value={confirmText}
                  data-ltr="true"
                  placeholder="CLEAR"
                  onChange={(e) => setConfirmText(e.target.value)}
                />
              </FormField>
              {errorMsg ? (
                <div role="alert" className="text-[12.5px] font-medium text-danger">
                  {errorMsg}
                </div>
              ) : null}
            </DialogBody>
            <DialogFooter>
              <Button type="button" onClick={() => setPendingMode(null)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" variant="danger" disabled={busy}>
                {t('common.confirm')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

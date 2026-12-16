import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { FileSpreadsheet, FileText, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  buildSimpleHtmlTable,
  exportReportCsv,
  exportReportXlsx,
  printReportHtml,
  type ReportExportPayload,
} from '@/lib/reportExport';
import { useAppStore } from '@/store/useAppStore';

export interface ReportExportBarProps {
  buildPayload: () => ReportExportPayload;
  extraContentHtml?: () => string;
  disabled?: boolean;
}

export function ReportExportBar({
  buildPayload,
  extraContentHtml,
  disabled = false,
}: ReportExportBarProps) {
  const { t, i18n } = useTranslation();
  const showToast = useAppStore((s) => s.showToast);
  const [busy, setBusy] = React.useState(false);

  async function handleXlsx() {
    setBusy(true);
    try {
      const payload = buildPayload();
      await exportReportXlsx({ ...payload, isRtl: i18n.language === 'ur' });
      showToast(t('reports.exportReady'), 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('common.error'), 'error');
    } finally {
      setBusy(false);
    }
  }

  function handleCsv() {
    try {
      const payload = buildPayload();
      exportReportCsv({ ...payload, isRtl: i18n.language === 'ur' });
      showToast(t('reports.exportReady'), 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('common.error'), 'error');
    }
  }

  function handlePrint() {
    try {
      const payload = buildPayload();
      const contentHtml = extraContentHtml
        ? extraContentHtml()
        : payload.sections.map(buildSimpleHtmlTable).join('');
      printReportHtml({
        title: payload.title,
        businessName: payload.businessName,
        periodLabel: payload.periodLabel,
        filterSummary: payload.filterSummary,
        contentHtml,
        isRtl: i18n.language === 'ur',
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('common.error'), 'error');
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" disabled={disabled || busy} onClick={handleXlsx}>
        <FileSpreadsheet className="h-3.5 w-3.5" />
        <span>{t('reports.exportXlsx')}</span>
      </Button>
      <Button type="button" size="sm" disabled={disabled || busy} onClick={handleCsv}>
        <FileText className="h-3.5 w-3.5" />
        <span>{t('reports.exportCsv')}</span>
      </Button>
      <Button type="button" size="sm" variant="primary" disabled={disabled || busy} onClick={handlePrint}>
        <Printer className="h-3.5 w-3.5" />
        <span>{t('reports.printPdf')}</span>
      </Button>
    </div>
  );
}

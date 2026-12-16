import * as React from 'react';
import Decimal from 'decimal.js';
import { useTranslation } from 'react-i18next';
import {
  ALL_UNITS,
  formatMoney,
  formatPkr,
  getMeasurementGroups,
  type BulkImportRowInput,
  type MeasurementCategory,
  type Product,
} from '@shared/index';
import { useAppStore } from '@/store/useAppStore';
import { erpService } from '@/services/erpService';
import { createRequestId } from '@/lib/utils';
import {
  downloadCsvImportTemplate,
  downloadXlsxImportTemplate,
  parseAndValidateBulkImportFile,
} from '@/lib/spreadsheet';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/common/FormField';
import { Select } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';

export interface BulkImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existingProducts: Product[];
  onImported: () => Promise<void>;
}

export function BulkImportDialog({
  open,
  onOpenChange,
  existingProducts,
  onImported,
}: BulkImportDialogProps) {
  const { t } = useTranslation();
  const unitSettings = useAppStore((s) => s.unitSettings);
  const showToast = useAppStore((s) => s.showToast);

  const enabledUnits = React.useMemo(
    () =>
      unitSettings?.mode === 'selected' ? unitSettings.enabledUnits : ALL_UNITS,
    [unitSettings],
  );
  const groups = React.useMemo(() => getMeasurementGroups(enabledUnits), [enabledUnits]);

  const [category, setCategory] = React.useState<MeasurementCategory>(
    groups[0]?.category ?? 'Weight',
  );
  const [fileName, setFileName] = React.useState('');
  const [previewRows, setPreviewRows] = React.useState<BulkImportRowInput[]>([]);
  const [errors, setErrors] = React.useState<string[]>([]);
  const [importing, setImporting] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setCategory(groups[0]?.category ?? 'Weight');
      setFileName('');
      setPreviewRows([]);
      setErrors([]);
    }
  }, [groups, open]);

  const categoryUnits = React.useMemo(
    () => groups.find((g) => g.category === category)?.units ?? [],
    [category, groups],
  );

  const handleCategoryChange = (nextCategory: MeasurementCategory) => {
    setCategory(nextCategory);
    setFileName('');
    setPreviewRows([]);
    setErrors([]);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFileName(file.name);
    const result = await parseAndValidateBulkImportFile(
      file,
      category,
      categoryUnits,
      existingProducts,
    );
    setPreviewRows(result.rows);
    setErrors(result.errors);
  };

  const totalOpeningValue = React.useMemo(() => {
    return previewRows
      .reduce(
        (acc, row) => acc.plus(new Decimal(row.openingQty).mul(new Decimal(row.cost))),
        new Decimal(0),
      )
      .toFixed(2);
  }, [previewRows]);

  const handleCommitImport = async () => {
    if (previewRows.length === 0 || errors.length > 0) return;
    setImporting(true);
    try {
      const res = await erpService.bulkImportProducts(previewRows, {
        requestId: createRequestId(),
      });
      if (!res.ok) {
        setErrors([t(res.error.message)]);
        return;
      }
      await onImported();
      onOpenChange(false);
      showToast(t('import.importedSuccess', { count: res.data.importedCount }), 'success');
    } finally {
      setImporting(false);
    }
  };

  const previewColumns: Array<DataTableColumn<BulkImportRowInput>> = [
    {
      key: 'name',
      header: t('products.name'),
      render: (r) => <bdi dir="auto">{r.name}</bdi>,
    },
    {
      key: 'unit',
      header: t('products.stockUnit'),
      render: (r) => t(`units.names.${r.unit}`, { defaultValue: r.unit }),
    },
    {
      key: 'openingQty',
      header: 'Opening qty',
      align: 'end',
      render: (r) => <span className="num-ltr">{r.openingQty}</span>,
    },
    {
      key: 'cost',
      header: t('products.cost'),
      align: 'end',
      render: (r) => <span className="num-ltr">{formatMoney(r.cost)}</span>,
    },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(780px,95vw)]">
        <DialogHeader>
          <DialogTitle>{t('import.title')}</DialogTitle>
        </DialogHeader>
        <DialogBody className="grid gap-4">
          <p className="text-[12.5px] leading-relaxed text-muted">{t('import.subtitle')}</p>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label={t('import.category')} htmlFor="bulk-category">
              <Select
                id="bulk-category"
                value={category}
                onChange={(e) => handleCategoryChange(e.target.value as MeasurementCategory)}
              >
                {groups.map((g) => (
                  <option key={g.category} value={g.category}>
                    {t(`units.categories.${g.category}`)}
                  </option>
                ))}
              </Select>
            </FormField>

            <div className="grid gap-1">
              <span className="text-[12.5px] font-medium text-ink">
                {t('import.compatibleUnits')}
              </span>
              <div className="flex min-h-[37px] items-center rounded-[6px] border border-line bg-canvas px-2.5 text-[12px] text-muted">
                {categoryUnits
                  .map((u) => t(`units.names.${u}`, { defaultValue: u }))
                  .join(', ')}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              type="button"
              onClick={() => void downloadXlsxImportTemplate(category, categoryUnits)}
            >
              {t('import.downloadXlsx')}
            </Button>
            <Button
              type="button"
              onClick={() => downloadCsvImportTemplate(category, categoryUnits)}
            >
              {t('import.downloadCsv')}
            </Button>
          </div>

          <FormField label={t('import.uploadLabel')} htmlFor="bulk-upload-input">
            <input
              id="bulk-upload-input"
              type="file"
              accept=".xlsx,.csv"
              onChange={(e) => void handleFileUpload(e)}
              className="block w-full rounded-[6px] border border-line bg-surface px-2.5 py-2 text-[12.5px] text-ink file:me-3 file:rounded-[4px] file:border-0 file:bg-brand-soft file:px-2.5 file:py-1 file:text-[12px] file:font-medium file:text-brand"
            />
          </FormField>

          {fileName ? <div className="text-[12px] text-muted">{fileName}</div> : null}

          {errors.length > 0 ? (
            <div
              role="alert"
              className="max-h-[180px] overflow-y-auto rounded-[6px] border border-[#fecaca] bg-[#fef2f2] p-3 text-[12px] text-danger"
            >
              {errors.map((err, idx) => (
                <div key={idx}>{err}</div>
              ))}
            </div>
          ) : null}

          {errors.length === 0 && previewRows.length > 0 ? (
            <div className="grid gap-2">
              <div className="text-[13px] font-medium text-navy">
                {t('import.validSummary', {
                  count: previewRows.length,
                  value: formatPkr(totalOpeningValue),
                })}
              </div>
              <div className="max-h-[240px] overflow-auto rounded-[6px] border border-line">
                <DataTable
                  columns={previewColumns}
                  rows={previewRows.slice(0, 50)}
                  getRowKey={(r) => String(r.rowNumber)}
                />
              </div>
              {previewRows.length > 50 ? (
                <p className="text-[11.5px] text-muted">{t('import.previewLimit')}</p>
              ) : null}
            </div>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button type="button" onClick={() => onOpenChange(false)} disabled={importing}>
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={importing || previewRows.length === 0 || errors.length > 0}
            onClick={() => void handleCommitImport()}
          >
            {t('import.importButton')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

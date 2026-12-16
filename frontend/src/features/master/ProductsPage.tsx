import * as React from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ALL_UNITS,
  PACKAGING_UNITS,
  formatMoney,
  getMeasurementGroups,
  getUnitStep,
  isSingleCountUnit,
  productUpsertSchema,
  type MeasurementCategory,
  type Product,
  type ProductUpsertInput,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import { createRequestId } from '@/lib/utils';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { FormField } from '@/components/common/FormField';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { ImageUploadBox } from '@/components/common/ImageUploadBox';
import { BarcodePreview } from '@/components/common/BarcodePreview';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { BulkImportDialog } from '@/features/master/BulkImportDialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export function ProductsPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const unitSettings = useAppStore((s) => s.unitSettings);
  const showToast = useAppStore((s) => s.showToast);

  const [products, setProducts] = React.useState<Product[]>([]);
  const [editing, setEditing] = React.useState<Product | null>(null);
  const [search, setSearch] = React.useState('');
  const [categoryFilter, setCategoryFilter] = React.useState('');
  const [unitFilter, setUnitFilter] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<'active' | 'all' | 'inactive'>('active');
  const [submitError, setSubmitError] = React.useState('');

  const [bulkImportOpen, setBulkImportOpen] = React.useState(false);
  const [printProduct, setPrintProduct] = React.useState<Product | null>(null);
  const [packModalProduct, setPackModalProduct] = React.useState<Product | null>(null);
  const [packDraft, setPackDraft] = React.useState<Record<string, string>>({});
  const [packError, setPackError] = React.useState('');
  const [deleteTarget, setDeleteTarget] = React.useState<Product | null>(null);

  const isUrdu = i18n.language === 'ur';

  const enabledUnits = React.useMemo(
    () =>
      unitSettings?.mode === 'selected' ? unitSettings.enabledUnits : ALL_UNITS,
    [unitSettings],
  );
  const groups = React.useMemo(() => getMeasurementGroups(enabledUnits), [enabledUnits]);

  const loadProducts = React.useCallback(async () => {
    const res = await erpService.listProducts();
    if (res.ok) {
      setProducts(res.data);
    } else {
      showToast(t(res.error.message), 'error');
    }
  }, [showToast, t]);

  React.useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  const defaultCategory = groups[0]?.category ?? 'Weight';
  const defaultUnit = groups[0]?.units[0] ?? 'Kg';

  const {
    register,
    watch,
    setValue,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ProductUpsertInput>({
    resolver: zodResolver(productUpsertSchema),
    defaultValues: {
      name: '',
      nameUr: '',
      category: 'Metal utensils',
      measureCategory: defaultCategory,
      unit: defaultUnit,
      packing: '',
      barcode: '',
      pictureDataUrl: '',
      minStock: '0',
      cost: '0',
      wholesale: '0',
      retail: '0',
      packRatios: {},
    },
  });

  const nextPreviewSku = React.useMemo(() => {
    if (editing) return editing.sku;
    const maxNum = products.reduce((max, p) => {
      const m = /^BT-(\d+)$/i.exec(p.sku);
      return m ? Math.max(max, Number(m[1])) : max;
    }, 100);
    return `BT-${String(maxNum + 1).padStart(3, '0')}`;
  }, [editing, products]);

  React.useEffect(() => {
    if (editing) {
      reset({
        id: editing.id,
        name: editing.name,
        nameUr: editing.nameUr,
        category: editing.category,
        measureCategory: editing.measureCategory as MeasurementCategory,
        unit: editing.unit,
        packing: editing.packing,
        barcode: editing.barcode || editing.sku,
        pictureDataUrl: editing.pictureDataUrl,
        minStock: editing.minStock,
        cost: editing.cost,
        wholesale: editing.wholesale,
        retail: editing.retail,
        packRatios: editing.packRatios,
      });
    } else {
      reset({
        id: undefined,
        name: '',
        nameUr: '',
        category: 'Metal utensils',
        measureCategory: defaultCategory,
        unit: defaultUnit,
        packing: '',
        barcode: nextPreviewSku,
        pictureDataUrl: '',
        minStock: '0',
        cost: '0',
        wholesale: '0',
        retail: '0',
        packRatios: {},
      });
    }
  }, [defaultCategory, defaultUnit, editing, nextPreviewSku, reset]);

  const watchedMeasureCategory = watch('measureCategory');
  const watchedUnit = watch('unit');
  const watchedBarcode = watch('barcode');
  const watchedPicture = watch('pictureDataUrl');
  const watchedPackRatios = watch('packRatios');

  const availableUnitsForForm = React.useMemo(() => {
    if (editing) return [editing.unit];
    return groups.find((g) => g.category === watchedMeasureCategory)?.units ?? [];
  }, [editing, groups, watchedMeasureCategory]);

  const handleCategorySelectChange = (nextCat: MeasurementCategory) => {
    setValue('measureCategory', nextCat);
    const firstUnit = groups.find((g) => g.category === nextCat)?.units[0] ?? '';
    setValue('unit', firstUnit);
    setValue('packRatios', {});
  };

  const handleUnitSelectChange = (nextUnit: string) => {
    setValue('unit', nextUnit);
    if (!isSingleCountUnit(nextUnit)) {
      setValue('packRatios', {});
    }
  };

  const onSubmit = async (values: ProductUpsertInput) => {
    setSubmitError('');
    const res = await erpService.upsertProduct(values, { requestId: createRequestId() });
    if (!res.ok) {
      setSubmitError(t(res.error.message));
      return;
    }
    setEditing(null);
    await loadProducts();
    showToast(t('master.saved'), 'success');
  };

  const openPackageSizesModal = (product: Product) => {
    setPackModalProduct(product);
    const initial: Record<string, string> = {};
    for (const u of PACKAGING_UNITS) {
      const val = product.packRatios[u];
      initial[u] = val ? String(val) : '';
    }
    setPackDraft(initial);
    setPackError('');
  };

  const savePackageSizes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!packModalProduct) return;
    setPackError('');
    const parsedRatios: Record<string, number> = {};
    for (const [unit, raw] of Object.entries(packDraft)) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const num = Number(trimmed);
      if (!Number.isSafeInteger(num) || num < 1) {
        setPackError(t('products.invalidPackageSize'));
        return;
      }
      parsedRatios[unit] = num;
    }

    const res = await erpService.updateProductPackageSizes(
      { productId: packModalProduct.id, packRatios: parsedRatios },
      { requestId: createRequestId() },
    );
    if (!res.ok) {
      setPackError(t(res.error.message));
      return;
    }
    setPackModalProduct(null);
    await loadProducts();
    showToast(t('master.saved'), 'success');
  };

  const handleToggleActive = async (row: Product) => {
    const res = await erpService.setProductActive(row.id, !row.active, {
      requestId: createRequestId(),
    });
    if (!res.ok) {
      showToast(t(res.error.message), 'error');
      return;
    }
    await loadProducts();
    showToast(t(row.active ? 'master.deactivated' : 'master.activated'), 'success');
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    const res = await erpService.deleteProduct(deleteTarget.id, {
      requestId: createRequestId(),
    });
    if (!res.ok) {
      showToast(t(res.error.message), 'error');
      return;
    }
    if (editing?.id === deleteTarget.id) setEditing(null);
    await loadProducts();
    showToast(t('master.deleted'), 'success');
  };

  // Scanning-ready search: pressing Enter on exact SKU or barcode opens that product for quick edit/inspection
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    const q = search.trim().toLowerCase();
    if (!q) return;
    const exact = products.find(
      (p) => p.barcode.toLowerCase() === q || p.sku.toLowerCase() === q,
    );
    if (exact) {
      e.preventDefault();
      setEditing(exact);
    }
  };

  const distinctFilterCategories = React.useMemo(
    () => Array.from(new Set(products.map((p) => p.measureCategory))),
    [products],
  );

  const distinctFilterUnits = React.useMemo(
    () =>
      Array.from(
        new Set(
          products
            .filter((p) => !categoryFilter || p.measureCategory === categoryFilter)
            .map((p) => p.unit),
        ),
      ),
    [categoryFilter, products],
  );

  const filteredProducts = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (statusFilter === 'active' && !p.active) return false;
      if (statusFilter === 'inactive' && p.active) return false;
      if (categoryFilter && p.measureCategory !== categoryFilter) return false;
      if (unitFilter && p.unit !== unitFilter) return false;
      if (!q) return true;
      return [p.sku, p.barcode, p.name, p.nameUr, p.category, p.unit, p.packing]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [categoryFilter, products, search, statusFilter, unitFilter]);

  const columns: Array<DataTableColumn<Product>> = [
    {
      key: 'sku',
      header: t('contacts.code'),
      sortValue: (r) => r.sku,
      render: (r) => <bdi className="num-ltr font-medium text-navy">{r.sku}</bdi>,
    },
    {
      key: 'name',
      header: t('products.name'),
      sortValue: (r) => (isUrdu ? r.nameUr || r.name : r.name),
      render: (r) => {
        const display = isUrdu ? r.nameUr || r.name : r.name;
        return (
          <div className="min-w-0">
            <bdi dir="auto" className="font-medium text-ink">
              {display}
            </bdi>
            {r.nameUr && !isUrdu ? (
              <div className="text-[11px] text-muted">
                <bdi dir="rtl">{r.nameUr}</bdi>
              </div>
            ) : null}
          </div>
        );
      },
    },
    {
      key: 'packing',
      header: t('products.packing'),
      render: (r) => <bdi dir="auto">{r.packing || '—'}</bdi>,
    },
    {
      key: 'unit',
      header: t('products.stockUnit'),
      render: (r) => t(`units.names.${r.unit}`, { defaultValue: r.unit }),
    },
    {
      key: 'cost',
      header: t('products.cost'),
      align: 'end',
      sortValue: (r) => Number(r.cost),
      render: (r) => <span className="num-ltr">{formatMoney(r.cost)}</span>,
    },
    {
      key: 'wholesale',
      header: t('products.wholesale'),
      align: 'end',
      sortValue: (r) => Number(r.wholesale),
      render: (r) => <span className="num-ltr">{formatMoney(r.wholesale)}</span>,
    },
    {
      key: 'retail',
      header: t('products.retail'),
      align: 'end',
      sortValue: (r) => Number(r.retail),
      render: (r) => <span className="num-ltr">{formatMoney(r.retail)}</span>,
    },
    {
      key: 'barcode',
      header: t('products.barcode'),
      render: (r) => <bdi className="num-ltr">{r.barcode || r.sku}</bdi>,
    },
    {
      key: 'picture',
      header: t('products.picture'),
      render: (r) =>
        r.pictureDataUrl ? (
          <img
            src={r.pictureDataUrl}
            alt={r.name}
            className="erp-logo-unframed max-h-[34px] max-w-[38px]"
          />
        ) : (
          '—'
        ),
    },
    {
      key: 'status',
      header: t('master.status'),
      render: (r) => (
        <Badge variant={r.active ? 'paid' : 'void'}>
          {r.active ? t('master.active') : t('master.inactive')}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: t('common.actions'),
      render: (r) => (
        <div className="flex flex-nowrap items-center gap-1.5">
          <Button size="sm" onClick={() => setEditing(r)}>
            {t('master.edit')}
          </Button>
          <Button size="sm" onClick={() => setPrintProduct(r)}>
            {t('products.printBarcode')}
          </Button>
          {isSingleCountUnit(r.unit) ? (
            <Button size="sm" onClick={() => openPackageSizesModal(r)}>
              {t('products.packageSizes')}
            </Button>
          ) : null}
          <Button size="sm" onClick={() => void handleToggleActive(r)}>
            {r.active ? t('master.deactivate') : t('master.activate')}
          </Button>
          {!r.hasActivity ? (
            <Button size="sm" variant="danger" onClick={() => setDeleteTarget(r)}>
              {t('master.delete')}
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title={t('products.title')}
        subtitle={t('products.subtitle')}
        actions={
          <>
            <Button onClick={() => setBulkImportOpen(true)}>{t('products.bulkImport')}</Button>
            <Button onClick={() => navigate('/reports/stock-report')}>
              {t('products.stockReport')}
            </Button>
          </>
        }
      />

      <Panel title={t('products.title')} padded>
        <form onSubmit={handleSubmit(onSubmit)} className="mx-auto max-w-[1140px]" noValidate>
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_190px]">
            <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
              <FormField label={t('products.sku')} htmlFor="prod-sku">
                <Input id="prod-sku" value={nextPreviewSku} readOnly forceLtr />
              </FormField>

              <FormField
                label={t('products.name')}
                htmlFor="prod-name"
                required
                error={errors.name?.message ? t(errors.name.message) : undefined}
              >
                <Input id="prod-name" {...register('name')} />
              </FormField>

              <FormField label={t('products.nameUr')} htmlFor="prod-name-ur">
                <Input id="prod-name-ur" dir="rtl" {...register('nameUr')} />
              </FormField>

              <FormField
                label={t('products.category')}
                htmlFor="prod-category"
                required
                error={errors.category?.message ? t(errors.category.message) : undefined}
              >
                <Input id="prod-category" {...register('category')} />
              </FormField>

              <FormField label={t('products.measureCategory')} htmlFor="prod-measure-cat">
                {editing ? (
                  <Input
                    id="prod-measure-cat"
                    value={t(`units.categories.${editing.measureCategory}`, {
                      defaultValue: editing.measureCategory,
                    })}
                    readOnly
                  />
                ) : (
                  <Select
                    id="prod-measure-cat"
                    value={watchedMeasureCategory}
                    onChange={(e) =>
                      handleCategorySelectChange(e.target.value as MeasurementCategory)
                    }
                  >
                    {groups.map((g) => (
                      <option key={g.category} value={g.category}>
                        {t(`units.categories.${g.category}`)}
                      </option>
                    ))}
                  </Select>
                )}
              </FormField>

              <FormField
                label={t('products.stockUnit')}
                htmlFor="prod-unit"
                error={errors.unit?.message ? t(errors.unit.message) : undefined}
              >
                {editing ? (
                  <Input
                    id="prod-unit"
                    value={t(`units.names.${editing.unit}`, { defaultValue: editing.unit })}
                    readOnly
                  />
                ) : (
                  <Select
                    id="prod-unit"
                    value={watchedUnit}
                    onChange={(e) => handleUnitSelectChange(e.target.value)}
                  >
                    {availableUnitsForForm.map((u) => (
                      <option key={u} value={u}>
                        {t(`units.names.${u}`, { defaultValue: u })}
                      </option>
                    ))}
                  </Select>
                )}
              </FormField>

              <FormField label={t('products.packing')} htmlFor="prod-packing">
                <Input id="prod-packing" {...register('packing')} />
              </FormField>

              <FormField
                label={t('products.minStock')}
                htmlFor="prod-min"
                error={errors.minStock?.message ? t(errors.minStock.message) : undefined}
              >
                <Input
                  id="prod-min"
                  type="number"
                  min="0"
                  step={getUnitStep(watchedUnit)}
                  {...register('minStock')}
                />
              </FormField>

              <FormField
                label={t('products.cost')}
                htmlFor="prod-cost"
                required
                error={errors.cost?.message ? t(errors.cost.message) : undefined}
              >
                <Input id="prod-cost" type="number" min="0" step="0.01" {...register('cost')} />
              </FormField>

              <FormField
                label={t('products.wholesale')}
                htmlFor="prod-wholesale"
                required
                error={errors.wholesale?.message ? t(errors.wholesale.message) : undefined}
              >
                <Input
                  id="prod-wholesale"
                  type="number"
                  min="0"
                  step="0.01"
                  {...register('wholesale')}
                />
              </FormField>

              <FormField
                label={t('products.retail')}
                htmlFor="prod-retail"
                required
                error={errors.retail?.message ? t(errors.retail.message) : undefined}
              >
                <Input
                  id="prod-retail"
                  type="number"
                  min="0"
                  step="0.01"
                  {...register('retail')}
                />
              </FormField>

              <FormField label={t('products.barcode')} htmlFor="prod-barcode">
                <div className="flex gap-1.5">
                  <Input id="prod-barcode" forceLtr {...register('barcode')} />
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setValue('barcode', nextPreviewSku, { shouldDirty: true })}
                  >
                    {t('products.generateBarcode')}
                  </Button>
                </div>
                <div className="mt-1.5 rounded-[5px] border border-line bg-white p-1.5">
                  <BarcodePreview value={watchedBarcode || nextPreviewSku} />
                </div>
              </FormField>

              {isSingleCountUnit(watchedUnit) ? (
                <details className="rounded-[7px] border border-line bg-canvas p-3 md:col-span-2">
                  <summary className="cursor-pointer text-[12.5px] font-medium text-navy">
                    {t('products.packageConversions')}
                  </summary>
                  <p className="mt-1.5 text-[11.5px] text-muted">{t('products.packageHint')}</p>
                  <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {PACKAGING_UNITS.filter((u) => enabledUnits.includes(u)).map((pkgUnit) => (
                      <label key={pkgUnit} className="grid gap-1 text-[11.5px] text-ink">
                        <span>
                          {t(`units.names.${pkgUnit}`, { defaultValue: pkgUnit })} ·{' '}
                          {t('products.piecesPerPackage')}
                        </span>
                        <Input
                          type="number"
                          min="1"
                          step="1"
                          placeholder="—"
                          value={watchedPackRatios[pkgUnit] ?? ''}
                          onChange={(e) => {
                            const raw = e.target.value.trim();
                            const next = { ...watchedPackRatios };
                            if (!raw) {
                              delete next[pkgUnit];
                            } else {
                              const num = Number(raw);
                              if (Number.isInteger(num) && num > 0) {
                                next[pkgUnit] = num;
                              }
                            }
                            setValue('packRatios', next, { shouldDirty: true });
                          }}
                        />
                      </label>
                    ))}
                  </div>
                </details>
              ) : null}
            </div>

            <ImageUploadBox
              label={t('products.picture')}
              value={watchedPicture}
              onChange={(dataUrl) => setValue('pictureDataUrl', dataUrl, { shouldDirty: true })}
            />
          </div>

          <p className="mt-3 text-[12px] text-muted">{t('products.openingNote')}</p>

          {submitError ? (
            <div role="alert" className="mt-2 text-[12px] font-medium text-danger">
              {submitError}
            </div>
          ) : null}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              onClick={() => {
                setEditing(null);
                setSubmitError('');
              }}
            >
              {t('master.addNew')}
            </Button>
            <Button type="submit" variant="primary" disabled={isSubmitting}>
              {t('common.save')}
            </Button>
            <Button
              type="button"
              onClick={() => {
                setEditing(null);
                setSubmitError('');
              }}
            >
              {t('common.cancel')}
            </Button>
          </div>
        </form>
      </Panel>

      <Panel title={t('products.catalogueTitle')}>
        <DataTable
          columns={columns}
          rows={filteredProducts}
          getRowKey={(r) => r.id}
          emptyText={t('common.noRecords')}
          toolbar={
            <div className="flex w-full flex-wrap items-end gap-3">
              <FormField label={t('common.search')} className="w-full min-w-[200px] sm:w-[270px]">
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder={t('products.searchPlaceholder')}
                />
              </FormField>
              <FormField label={t('products.measureCategory')} className="min-w-[155px]">
                <Select
                  value={categoryFilter}
                  onChange={(e) => {
                    setCategoryFilter(e.target.value);
                    setUnitFilter('');
                  }}
                >
                  <option value="">{t('products.allCategories')}</option>
                  {distinctFilterCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {t(`units.categories.${cat}`, { defaultValue: cat })}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label={t('products.stockUnit')} className="min-w-[140px]">
                <Select value={unitFilter} onChange={(e) => setUnitFilter(e.target.value)}>
                  <option value="">{t('products.allUnits')}</option>
                  {distinctFilterUnits.map((u) => (
                    <option key={u} value={u}>
                      {t(`units.names.${u}`, { defaultValue: u })}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label={t('master.status')} className="min-w-[130px]">
                <Select
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as 'active' | 'all' | 'inactive')
                  }
                >
                  <option value="active">{t('master.active')}</option>
                  <option value="all">{t('master.allStatuses')}</option>
                  <option value="inactive">{t('master.inactive')}</option>
                </Select>
              </FormField>
              <Button
                type="button"
                onClick={() => {
                  setSearch('');
                  setCategoryFilter('');
                  setUnitFilter('');
                  setStatusFilter('active');
                }}
              >
                {t('common.resetFilters')}
              </Button>
            </div>
          }
        />
      </Panel>

      <BulkImportDialog
        open={bulkImportOpen}
        onOpenChange={setBulkImportOpen}
        existingProducts={products}
        onImported={loadProducts}
      />

      {/* Print Barcode Preview Dialog */}
      <Dialog
        open={Boolean(printProduct)}
        onOpenChange={(open) => {
          if (!open) setPrintProduct(null);
        }}
      >
        <DialogContent className="w-[min(420px,94vw)]">
          <DialogHeader>
            <DialogTitle>{t('products.barcodePrintTitle')}</DialogTitle>
          </DialogHeader>
          <DialogBody className="flex flex-col items-center gap-3 text-center">
            {printProduct ? (
              <>
                <div className="text-[14px] font-semibold text-navy">
                  <bdi dir="auto">{isUrdu ? printProduct.nameUr || printProduct.name : printProduct.name}</bdi>
                </div>
                <div className="rounded-[6px] border border-line bg-white p-3">
                  <BarcodePreview value={printProduct.barcode || printProduct.sku} />
                </div>
                <div className="num-ltr text-[12px] text-muted">
                  {printProduct.sku} · Rs. {formatMoney(printProduct.retail)}
                </div>
              </>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button onClick={() => setPrintProduct(null)}>{t('common.close')}</Button>
            <Button variant="primary" onClick={() => window.print()}>
              {t('products.printBarcode')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Package Sizes Dialog */}
      <Dialog
        open={Boolean(packModalProduct)}
        onOpenChange={(open) => {
          if (!open) setPackModalProduct(null);
        }}
      >
        <DialogContent className="w-[min(620px,94vw)]">
          <DialogHeader>
            <DialogTitle>{t('products.packageSizes')}</DialogTitle>
          </DialogHeader>
          <form onSubmit={savePackageSizes}>
            <DialogBody className="grid gap-3">
              {packModalProduct ? (
                <div className="font-semibold text-navy">
                  <bdi dir="auto">{packModalProduct.name}</bdi>
                </div>
              ) : null}
              <p className="text-[12px] text-muted">{t('products.packageFutureNote')}</p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {PACKAGING_UNITS.filter((u) => enabledUnits.includes(u)).map((pkgUnit) => (
                  <label key={pkgUnit} className="grid gap-1 text-[12px] text-ink">
                    <span>
                      {t(`units.names.${pkgUnit}`, { defaultValue: pkgUnit })} ·{' '}
                      {t('products.piecesPerPackage')}
                    </span>
                    <Input
                      type="number"
                      min="1"
                      step="1"
                      placeholder="—"
                      value={packDraft[pkgUnit] ?? ''}
                      onChange={(e) =>
                        setPackDraft((prev) => ({ ...prev, [pkgUnit]: e.target.value }))
                      }
                    />
                  </label>
                ))}
              </div>
              {packError ? (
                <div role="alert" className="text-[12px] text-danger">
                  {packError}
                </div>
              ) : null}
            </DialogBody>
            <DialogFooter>
              <Button type="button" onClick={() => setPackModalProduct(null)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" variant="primary">
                {t('common.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={t('master.confirmDeleteTitle')}
        description={t('master.confirmDeleteDesc')}
        confirmLabel={t('master.delete')}
        cancelLabel={t('common.cancel')}
        variant="danger"
        onConfirm={handleDeleteConfirm}
      />
    </div>
  );
}

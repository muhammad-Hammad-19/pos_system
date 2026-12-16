import * as React from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { ImageOff, Upload } from 'lucide-react';
import { companyProfileSchema, type CompanyProfileInput } from '@shared/index';
import { processUploadedImage } from '@/lib/image';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { FormField } from '@/components/common/FormField';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

export function CompanyProfilePage() {
  const { t } = useTranslation();
  const settings = useAppStore((s) => s.settings);
  const saveCompanyProfile = useAppStore((s) => s.saveCompanyProfile);
  const showToast = useAppStore((s) => s.showToast);

  const [submitError, setSubmitError] = React.useState('');
  const [logoError, setLogoError] = React.useState('');
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const {
    register,
    watch,
    setValue,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<CompanyProfileInput>({
    resolver: zodResolver(companyProfileSchema),
    defaultValues: {
      businessName: settings?.businessName ?? '',
      businessNameUr: settings?.businessNameUr ?? '',
      address: settings?.address ?? '',
      addressUr: settings?.addressUr ?? '',
      phone: settings?.phone ?? '',
      email: settings?.email ?? '',
      logoDataUrl: settings?.logoDataUrl ?? '',
    },
  });

  React.useEffect(() => {
    if (settings) {
      reset({
        businessName: settings.businessName,
        businessNameUr: settings.businessNameUr,
        address: settings.address,
        addressUr: settings.addressUr,
        phone: settings.phone,
        email: settings.email,
        logoDataUrl: settings.logoDataUrl,
      });
    }
  }, [reset, settings]);

  const currentLogo = watch('logoDataUrl');

  const handleLogoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setLogoError('');
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await processUploadedImage(file);
      setValue('logoDataUrl', dataUrl, { shouldDirty: true, shouldValidate: true });
    } catch (err) {
      const msgKey = err instanceof Error ? err.message : 'company.invalidLogoError';
      setLogoError(t(msgKey));
    } finally {
      e.target.value = '';
    }
  };

  const handleRemoveLogo = () => {
    setLogoError('');
    setValue('logoDataUrl', '', { shouldDirty: true, shouldValidate: true });
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const onSubmit = async (values: CompanyProfileInput) => {
    setSubmitError('');
    const res = await saveCompanyProfile(values);
    if (!res.ok) {
      setSubmitError(t(res.message));
      return;
    }
    showToast(t('company.saved'), 'success');
  };

  return (
    <div>
      <PageHeader title={t('company.title')} subtitle={t('company.subtitle')} />

      <Panel title={t('company.panelTitle')} padded>
        <form onSubmit={handleSubmit(onSubmit)} className="mx-auto max-w-[1040px]" noValidate>
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_220px]">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <FormField
                label={t('company.businessName')}
                htmlFor="company-name"
                required
                error={errors.businessName?.message ? t(errors.businessName.message) : undefined}
              >
                <Input id="company-name" {...register('businessName')} />
              </FormField>

              <FormField
                label={t('company.businessNameUr')}
                htmlFor="company-name-ur"
                error={
                  errors.businessNameUr?.message ? t(errors.businessNameUr.message) : undefined
                }
              >
                <Input id="company-name-ur" dir="rtl" {...register('businessNameUr')} />
              </FormField>

              <FormField
                label={t('company.address')}
                htmlFor="company-address"
                error={errors.address?.message ? t(errors.address.message) : undefined}
              >
                <Input id="company-address" {...register('address')} />
              </FormField>

              <FormField
                label={t('company.addressUr')}
                htmlFor="company-address-ur"
                error={errors.addressUr?.message ? t(errors.addressUr.message) : undefined}
              >
                <Input id="company-address-ur" dir="rtl" {...register('addressUr')} />
              </FormField>

              <FormField
                label={t('company.phone')}
                htmlFor="company-phone"
                error={errors.phone?.message ? t(errors.phone.message) : undefined}
              >
                <Input id="company-phone" type="tel" {...register('phone')} />
              </FormField>

              <FormField
                label={t('company.email')}
                htmlFor="company-email"
                error={errors.email?.message ? t(errors.email.message) : undefined}
              >
                <Input id="company-email" type="email" {...register('email')} />
              </FormField>
            </div>

            <div className="grid gap-2">
              <span className="text-[12.5px] font-medium text-ink">{t('company.logoLabel')}</span>
              <div className="flex min-h-[128px] items-center justify-center rounded-[7px] border border-line bg-brand-tint p-3">
                {currentLogo ? (
                  <img
                    src={currentLogo}
                    alt={t('company.logoLabel')}
                    className="erp-logo-unframed max-h-[88px] max-w-[180px]"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-1.5 text-center text-[12px] text-muted">
                    <ImageOff className="h-5 w-5" />
                    <span>{t('company.noLogo')}</span>
                  </div>
                )}
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleLogoChange}
                className="sr-only"
                id="company-logo-input"
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex-1"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{t('company.uploadLogo')}</span>
                </Button>
                {currentLogo ? (
                  <Button type="button" size="sm" variant="danger" onClick={handleRemoveLogo}>
                    {t('company.removeLogo')}
                  </Button>
                ) : null}
              </div>
              <span className="text-[11px] leading-snug text-muted">{t('company.logoHint')}</span>
              {logoError ? (
                <span role="alert" className="text-[12px] text-danger">
                  {logoError}
                </span>
              ) : null}
            </div>
          </div>

          {submitError ? (
            <div role="alert" className="mt-3 text-[12px] font-medium text-danger">
              {submitError}
            </div>
          ) : null}

          <div className="mt-5 flex items-center gap-2.5">
            <Button type="submit" variant="primary" disabled={isSubmitting}>
              {t('common.save')}
            </Button>
            <Button
              type="button"
              onClick={() => {
                if (settings) {
                  reset({
                    businessName: settings.businessName,
                    businessNameUr: settings.businessNameUr,
                    address: settings.address,
                    addressUr: settings.addressUr,
                    phone: settings.phone,
                    email: settings.email,
                    logoDataUrl: settings.logoDataUrl,
                  });
                }
              }}
            >
              {t('common.cancel')}
            </Button>
          </div>
        </form>
      </Panel>
    </div>
  );
}

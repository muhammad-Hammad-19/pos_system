import * as React from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { ownerSetupSchema, type OwnerSetupInput } from '@shared/index';
import { useAppStore } from '@/store/useAppStore';
import { WorkspaceBrand } from '@/components/common/WorkspaceBrand';
import { FormField } from '@/components/common/FormField';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

/**
 * First-run screen shown only while the installation has no protected Owner.
 * The Owner chooses their own credentials; nothing is pre-filled or defaulted.
 */
export function OwnerSetupPage() {
  const { t } = useTranslation();
  const setupOwner = useAppStore((s) => s.setupOwner);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const showToast = useAppStore((s) => s.showToast);
  const [showPassword, setShowPassword] = React.useState(false);
  const [formError, setFormError] = React.useState('');

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<OwnerSetupInput>({
    resolver: zodResolver(ownerSetupSchema),
    defaultValues: { displayName: '', username: '', password: '', confirmPassword: '' },
  });

  const onSubmit = async (values: OwnerSetupInput) => {
    setFormError('');
    const result = await setupOwner(values);
    if (!result.ok) {
      setFormError(t(result.message));
      // Another window may have completed setup first: re-read the real state.
      await bootstrap();
      return;
    }
    showToast(t('setup.created'), 'success');
  };

  return (
    <div className="flex min-h-screen flex-col justify-between bg-canvas px-[5%] py-7">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <WorkspaceBrand maxLogoClassName="max-h-[60px] max-w-[150px]" />
        <span className="inline-flex items-center gap-1.5 rounded-[5px] border border-brand-border bg-brand-soft px-2.5 py-1 text-[11px] font-medium text-[#892426]">
          <span className="h-[7px] w-[7px] rounded-full bg-[#16a34a]" />
          <span>{t('setup.firstRun')}</span>
        </span>
      </header>

      <main className="mx-auto my-auto w-full max-w-[420px] py-8">
        <div className="rounded-[10px] border border-line bg-surface p-6 sm:p-7">
          <div className="mb-6">
            <h1 className="text-[26px] font-semibold leading-tight text-ink">{t('setup.title')}</h1>
            <p className="mt-1.5 text-[13px] text-muted">{t('setup.subtitle')}</p>
          </div>

          <form onSubmit={handleSubmit(onSubmit)} className="grid gap-3.5" noValidate>
            <FormField
              label={t('setup.displayName')}
              htmlFor="setup-display-name"
              required
              error={errors.displayName?.message ? t(errors.displayName.message) : undefined}
            >
              <Input
                id="setup-display-name"
                type="text"
                autoComplete="name"
                {...register('displayName')}
                className="min-h-[43px]"
              />
            </FormField>

            <FormField
              label={t('setup.username')}
              htmlFor="setup-username"
              required
              error={errors.username?.message ? t(errors.username.message) : undefined}
            >
              <Input
                id="setup-username"
                type="text"
                forceLtr
                autoComplete="username"
                {...register('username')}
                className="min-h-[43px]"
              />
            </FormField>

            <FormField
              label={t('setup.password')}
              htmlFor="setup-password"
              required
              error={errors.password?.message ? t(errors.password.message) : undefined}
            >
              <Input
                id="setup-password"
                type={showPassword ? 'text' : 'password'}
                forceLtr
                autoComplete="new-password"
                {...register('password')}
                className="min-h-[43px]"
              />
            </FormField>

            <FormField
              label={t('setup.confirmPassword')}
              htmlFor="setup-confirm-password"
              required
              error={
                errors.confirmPassword?.message ? t(errors.confirmPassword.message) : undefined
              }
            >
              <Input
                id="setup-confirm-password"
                type={showPassword ? 'text' : 'password'}
                forceLtr
                autoComplete="new-password"
                {...register('confirmPassword')}
                className="min-h-[43px]"
              />
            </FormField>

            <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-ink">
              <input
                type="checkbox"
                checked={showPassword}
                onChange={(e) => setShowPassword(e.target.checked)}
                className="h-4 w-4 accent-brand"
              />
              <span>{t('login.showPassword')}</span>
            </label>

            <p className="text-[12px] leading-relaxed text-muted">{t('setup.passwordHint')}</p>

            {formError ? (
              <div role="alert" className="text-[12px] font-medium text-danger">
                {formError}
              </div>
            ) : null}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              disabled={isSubmitting}
              className="mt-1 w-full"
            >
              {isSubmitting ? t('setup.creating') : t('setup.createOwner')}
            </Button>
          </form>
        </div>
      </main>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-[11px] text-muted">
        <span>{t('app.copyright')}</span>
        <span>{t('app.clientPrototype')}</span>
      </footer>
    </div>
  );
}

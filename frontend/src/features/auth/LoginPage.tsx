import * as React from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { loginSchema, type LoginInput } from '@shared/index';
import { useAppStore } from '@/store/useAppStore';
import { WorkspaceBrand } from '@/components/common/WorkspaceBrand';
import { FormField } from '@/components/common/FormField';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

export function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const login = useAppStore((s) => s.login);
  const [showPassword, setShowPassword] = React.useState(false);
  const [authError, setAuthError] = React.useState('');

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      username: '',
      password: '',
    },
  });

  const onSubmit = async (values: LoginInput) => {
    setAuthError('');
    const result = await login(values);
    if (!result.ok) {
      setAuthError(t(result.message));
      return;
    }
    navigate('/', { replace: true });
  };

  return (
    <div className="flex min-h-screen flex-col justify-between bg-canvas px-[5%] py-7">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <WorkspaceBrand maxLogoClassName="max-h-[60px] max-w-[150px]" />
        <span className="inline-flex items-center gap-1.5 rounded-[5px] border border-brand-border bg-brand-soft px-2.5 py-1 text-[11px] font-medium text-[#892426]">
          <span className="h-[7px] w-[7px] rounded-full bg-[#16a34a]" />
          <span>{t('app.offlineDesktopDemo')}</span>
        </span>
      </header>

      <main className="mx-auto my-auto w-full max-w-[420px] py-8">
        <div className="rounded-[10px] border border-line bg-surface p-6 sm:p-7">
          <div className="mb-6">
            <h1 className="text-[26px] font-semibold leading-tight text-ink">
              {t('login.welcomeBack')}
            </h1>
            <p className="mt-1.5 text-[13px] text-muted">{t('login.subtitle')}</p>
          </div>

          <form onSubmit={handleSubmit(onSubmit)} className="grid gap-3.5" noValidate>
            <FormField
              label={t('login.username')}
              htmlFor="login-username"
              required
              error={errors.username?.message ? t(errors.username.message) : undefined}
            >
              <Input
                id="login-username"
                type="text"
                forceLtr
                autoComplete="username"
                {...register('username')}
                className="min-h-[43px]"
              />
            </FormField>

            <FormField
              label={t('login.password')}
              htmlFor="login-password"
              required
              error={errors.password?.message ? t(errors.password.message) : undefined}
            >
              <Input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                forceLtr
                autoComplete="current-password"
                {...register('password')}
                className="min-h-[43px]"
              />
            </FormField>

            <div className="flex items-center justify-between gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-ink">
                <input
                  type="checkbox"
                  checked={showPassword}
                  onChange={(e) => setShowPassword(e.target.checked)}
                  className="h-4 w-4 accent-brand"
                />
                <span>{t('login.showPassword')}</span>
              </label>
              <span className="text-[12px] text-muted">{t('login.singleWorkspace')}</span>
            </div>

            {authError ? (
              <div role="alert" className="text-[12px] font-medium text-danger">
                {authError}
              </div>
            ) : null}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              disabled={isSubmitting}
              className="mt-1 w-full"
            >
              {isSubmitting ? t('login.signingIn') : t('login.logIn')}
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

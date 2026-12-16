import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/store/useAppStore';
import { cn } from '@/lib/utils';

export interface WorkspaceBrandProps {
  compact?: boolean;
  inverse?: boolean;
  maxLogoClassName?: string;
  className?: string;
}

export function WorkspaceBrand({
  compact = false,
  inverse = false,
  maxLogoClassName = 'max-h-[44px] max-w-[78px]',
  className,
}: WorkspaceBrandProps) {
  const { t, i18n } = useTranslation();
  const settings = useAppStore((s) => s.settings);

  const isUrdu = i18n.language === 'ur';
  const hasLogo = Boolean(settings?.logoDataUrl);
  const displayTitle = hasLogo
    ? isUrdu
      ? settings?.businessNameUr || settings?.businessName || t('app.name')
      : settings?.businessName || t('app.name')
    : t('app.name');

  const logoSizingClass = compact
    ? 'max-h-[40px] max-w-[40px]'
    : maxLogoClassName;

  return (
    <div
      className={cn(
        'flex min-w-0 items-center',
        compact ? 'w-full justify-center' : 'gap-2.5',
        className,
      )}
    >
      {hasLogo && settings?.logoDataUrl ? (
        <div
          className={cn(
            'shrink-0',
            inverse && 'erp-sidebar-logo-container',
          )}
        >
          <img
            src={settings.logoDataUrl}
            alt={displayTitle}
            className={cn('erp-logo-unframed', logoSizingClass)}
          />
        </div>
      ) : (
        <div
          aria-hidden="true"
          className={cn(
            'grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[9px] font-sans text-[15px] font-semibold text-white',
            inverse ? 'border border-gold/50 bg-brand' : 'bg-brand',
          )}
        >
          iS
        </div>
      )}
      {!compact ? (
        <div className="min-w-0 leading-tight">
          <div
            className={cn(
              'brand-title truncate text-[15px] font-semibold',
              inverse ? 'text-white' : 'text-ink',
            )}
          >
            <bdi dir="auto">{displayTitle}</bdi>
          </div>
          <div
            className={cn(
              'text-[11.5px] font-normal',
              inverse ? 'text-white/75' : 'text-muted',
            )}
          >
            {t('app.subtitle')}
          </div>
        </div>
      ) : null}
    </div>
  );
}

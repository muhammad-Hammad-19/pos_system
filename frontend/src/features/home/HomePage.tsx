import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { HOME_SHORTCUTS, isRouteAllowed } from '@shared/index';
import { useAppStore } from '@/store/useAppStore';
import { RouteIcon } from '@/components/common/RouteIcon';

export function HomePage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const settings = useAppStore((s) => s.settings);
  const session = useAppStore((s) => s.session);

  const isUrdu = i18n.language === 'ur';
  const businessName = isUrdu
    ? settings?.businessNameUr || settings?.businessName || t('app.name')
    : settings?.businessName || t('app.name');

  const visibleShortcuts = HOME_SHORTCUTS.filter((item) =>
    isRouteAllowed(session, item.routeId),
  );

  return (
    <section className="rounded-[9px] border border-line bg-surface px-6 py-5 lg:py-6">
      <div className="mx-auto flex max-w-[780px] flex-wrap items-center justify-center gap-3.5 border-b border-line pb-4 pt-1">
        {settings?.logoDataUrl ? (
          <img
            src={settings.logoDataUrl}
            alt={businessName}
            className="erp-logo-unframed max-h-[58px] max-w-[84px]"
          />
        ) : (
          <div
            aria-hidden="true"
            className="grid h-[46px] w-[46px] shrink-0 place-items-center rounded-[9px] bg-brand font-sans text-[20px] font-semibold text-white"
          >
            iS
          </div>
        )}
        <h1 className="text-center text-[25px] font-semibold tracking-tight text-ink sm:text-[27px]">
          <bdi dir="auto">{businessName}</bdi>
        </h1>
      </div>

      <div className="classic-shortcuts">
        {visibleShortcuts.map((shortcut) => (
          <button
            key={shortcut.id}
            type="button"
            onClick={() => navigate(shortcut.path)}
            className="classic-shortcut-last-centered group flex w-full min-w-0 flex-col items-center gap-2 rounded-[8px] border-0 bg-transparent px-1 py-1 text-center font-semibold text-ink outline-none focus-visible:ring-2 focus-visible:ring-[#B33132]/40"
          >
            <span className="erp-shortcut-circle grid h-[64px] w-[64px] place-items-center rounded-full transition-colors duration-150">
              <RouteIcon name={shortcut.iconName} className="h-7 w-7 text-white" />
            </span>
            <span className="text-[13px] leading-snug">{t(shortcut.labelKey)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

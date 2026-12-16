import * as React from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  ChevronRight,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  NAVIGATION_GROUPS,
  ROUTE_DEFINITIONS,
  findRouteByPath,
  isRouteAllowed,
} from '@shared/index';
import { useAppStore } from '@/store/useAppStore';
import { WorkspaceBrand } from '@/components/common/WorkspaceBrand';
import { RouteIcon } from '@/components/common/RouteIcon';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatBusinessDate, formatLocalDateTime, resolveTimezone } from '@/lib/date';
import { cn } from '@/lib/utils';

export function AppShell() {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();

  const settings = useAppStore((s) => s.settings);
  const session = useAppStore((s) => s.session);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const mobileNavOpen = useAppStore((s) => s.mobileNavOpen);
  const expandedGroup = useAppStore((s) => s.expandedGroup);
  const toggleSidebarCollapsed = useAppStore((s) => s.toggleSidebarCollapsed);
  const setMobileNavOpen = useAppStore((s) => s.setMobileNavOpen);
  const toggleNavGroup = useAppStore((s) => s.toggleNavGroup);
  const setExpandedGroup = useAppStore((s) => s.setExpandedGroup);
  const logout = useAppStore((s) => s.logout);
  const hasUnsavedDraft = useAppStore((s) => s.hasUnsavedDraft);
  const showToast = useAppStore((s) => s.showToast);

  const [now, setNow] = React.useState(() => new Date());
  const [confirmExitOpen, setConfirmExitOpen] = React.useState(false);

  React.useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const currentRoute = React.useMemo(
    () => findRouteByPath(location.pathname),
    [location.pathname],
  );

  // Sync expanded sidebar group with active route
  React.useEffect(() => {
    if (currentRoute && currentRoute.groupId !== 'home') {
      setExpandedGroup(currentRoute.groupId);
    }
  }, [currentRoute, setExpandedGroup]);

  // Close mobile drawer on route change
  React.useEffect(() => {
    setMobileNavOpen(false);
  }, [location.pathname, setMobileNavOpen]);

  // Enforce permission-aware route guard on direct navigation
  React.useEffect(() => {
    if (session && currentRoute && !isRouteAllowed(session, currentRoute.id)) {
      showToast(t('common.accessDenied'), 'error');
      navigate('/', { replace: true });
    }
  }, [currentRoute, navigate, session, showToast, t]);

  const routeDenied = Boolean(session && currentRoute && !isRouteAllowed(session, currentRoute.id));

  const isUrdu = i18n.language === 'ur';
  const businessDisplayName = isUrdu
    ? settings?.businessNameUr || settings?.businessName || t('app.name')
    : settings?.businessName || t('app.name');

  const tz = resolveTimezone(settings?.timezone);
  const clockDisplay = formatLocalDateTime(tz, now);
  const businessDateDisplay = settings?.businessDate
    ? formatBusinessDate(settings.businessDate)
    : '—';

  const breadcrumbParts: string[] = [t('app.workspace')];
  if (currentRoute) {
    if (currentRoute.groupId !== 'home') {
      breadcrumbParts.push(t(`navGroups.${currentRoute.groupId}`));
    }
    breadcrumbParts.push(t(currentRoute.labelKey));
  }

  const performLogout = async () => {
    setConfirmExitOpen(false);
    await logout();
    navigate('/login', { replace: true });
  };

  const handleLogout = async () => {
    if (hasUnsavedDraft) {
      setConfirmExitOpen(true);
      return;
    }
    await performLogout();
  };

  return (
    <div
      className={cn(
        'grid min-h-screen bg-canvas',
        sidebarCollapsed
          ? 'lg:grid-cols-[68px_minmax(0,1fr)]'
          : 'lg:grid-cols-[240px_minmax(0,1fr)]',
      )}
    >
      {/* Mobile backdrop */}
      {mobileNavOpen ? (
        <button
          type="button"
          aria-label={t('app.closeMenu')}
          onClick={() => setMobileNavOpen(false)}
          className="fixed inset-0 z-30 bg-[#262626]/45 lg:hidden"
        />
      ) : null}

      {/* Sidebar (V35 Deep Red) */}
      <aside
        className={cn(
          'erp-sidebar fixed inset-y-0 start-0 z-40 flex h-dvh w-[260px] flex-col px-3 py-4 text-white transition-transform lg:sticky lg:top-0 lg:w-auto lg:translate-x-0 lg:py-4',
          mobileNavOpen
            ? 'translate-x-0'
            : 'ltr:-translate-x-full rtl:translate-x-full lg:ltr:translate-x-0 lg:rtl:translate-x-0',
        )}
      >
        <div
          className={cn(
            'flex items-center pb-3',
            sidebarCollapsed
              ? 'justify-between gap-2 px-1.5 lg:justify-center lg:px-0'
              : 'justify-between gap-2 px-1.5',
          )}
        >
          <WorkspaceBrand compact={sidebarCollapsed} inverse />
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label={t('app.closeMenu')}
            className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-white/25 text-white hover:bg-white/10 lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!sidebarCollapsed ? (
          <div className="erp-sidebar-group-label px-2.5 py-1.5 text-[10px] font-medium tracking-[0.08em]">
            {t('app.workspaceGroup')}
          </div>
        ) : null}

        <nav className="thin-scroll flex-1 overflow-y-auto overflow-x-hidden pe-0.5">
          <NavLink
            to="/"
            end
            title={t('routes.home')}
            className={({ isActive }) =>
              cn(
                'nav-item my-0.5 flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-2.5 text-start text-[13px] transition-colors',
                sidebarCollapsed && 'justify-center px-2',
                isActive ? 'erp-sidebar-item-active' : 'erp-sidebar-item',
              )
            }
          >
            <RouteIcon name="home" className="h-[18px] w-[18px] shrink-0 text-white" />
            {!sidebarCollapsed ? <span className="truncate">{t('routes.home')}</span> : null}
          </NavLink>

          {NAVIGATION_GROUPS.map((group) => {
            const visibleItems = group.items.filter((itemId) =>
              isRouteAllowed(session, itemId),
            );
            if (visibleItems.length === 0) return null;

            const isExpanded = !sidebarCollapsed && expandedGroup === group.id;
            const hasSelectedChild = visibleItems.some(
              (itemId) => currentRoute?.id === itemId,
            );

            return (
              <div key={group.id} className="my-0.5">
                <button
                  type="button"
                  title={t(group.labelKey)}
                  aria-expanded={isExpanded}
                  onClick={() => {
                    if (sidebarCollapsed) {
                      toggleSidebarCollapsed();
                      setExpandedGroup(group.id);
                    } else {
                      toggleNavGroup(group.id);
                    }
                  }}
                  className={cn(
                    'nav-item flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-2.5 text-start text-[13px] transition-colors',
                    sidebarCollapsed && 'justify-center px-2',
                    hasSelectedChild ? 'erp-sidebar-item-active' : 'erp-sidebar-item',
                  )}
                >
                  <RouteIcon name={group.iconName} className="h-[18px] w-[18px] shrink-0 text-white" />
                  {!sidebarCollapsed ? (
                    <>
                      <span className="flex-1 leading-snug">{t(group.labelKey)}</span>
                      <ChevronRight
                        className={cn(
                          'h-3.5 w-3.5 shrink-0 text-white/80 transition-transform duration-150 rtl:rotate-180',
                          isExpanded && 'rotate-90 rtl:rotate-90',
                        )}
                      />
                    </>
                  ) : null}
                </button>

                {isExpanded ? (
                  <div className="my-1 ms-[19px] border-s border-white/25 ps-2.5">
                    {visibleItems.map((itemId) => {
                      const def = ROUTE_DEFINITIONS[itemId];
                      return (
                        <NavLink
                          key={itemId}
                          to={def.path}
                          className={({ isActive }) =>
                            cn(
                              'subnav-item flex w-full items-center gap-1.5 rounded-[5px] px-2 py-2 text-start text-[12px] leading-snug transition-colors',
                              isActive ? 'erp-sidebar-subitem-active' : 'erp-sidebar-subitem',
                            )
                          }
                        >
                          <span className="flex-1">{t(def.labelKey)}</span>
                        </NavLink>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}

          <button
            type="button"
            onClick={handleLogout}
            title={t('app.exit')}
            className={cn(
              'nav-item erp-sidebar-item my-1 flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-2.5 text-start text-[13px] transition-colors',
              sidebarCollapsed && 'justify-center px-2',
            )}
          >
            <RouteIcon name="logout" className="h-[18px] w-[18px] shrink-0 text-white" />
            {!sidebarCollapsed ? <span>{t('app.exit')}</span> : null}
          </button>
        </nav>

        {!sidebarCollapsed ? (
          <div className="mt-auto shrink-0 border-t border-white/15 px-2.5 pt-2.5">
            <div className="flex items-center gap-2">
              <span className="h-[7px] w-[7px] shrink-0 rounded-full bg-[#22c55e]" />
              <span className="text-[12.5px] font-medium text-white">{t('app.localWorkspace')}</span>
            </div>
            <small className="mt-0.5 block text-[11px] text-white/80">
              {t('app.demoBrowserNote')}
            </small>
          </div>
        ) : null}
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-20 flex h-[65px] items-center justify-between gap-3 border-b border-line bg-surface px-4 lg:px-7">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label={t('app.openMenu')}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[7px] border border-line bg-surface text-ink lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              aria-label={
                sidebarCollapsed ? t('app.expandSidebar') : t('app.collapseSidebar')
              }
              title={sidebarCollapsed ? t('app.expandSidebar') : t('app.collapseSidebar')}
              className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-line bg-surface text-muted hover:bg-brand-tint hover:text-ink lg:inline-flex"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="h-4 w-4 rtl:rotate-180" />
              ) : (
                <PanelLeftClose className="h-4 w-4 rtl:rotate-180" />
              )}
            </button>
            <div className="truncate text-[13px] text-muted">
              {breadcrumbParts.map((part, index) => (
                <React.Fragment key={`${part}-${index}`}>
                  {index > 0 ? <span className="mx-1.5 text-muted/70">/</span> : null}
                  <span
                    className={cn(
                      index === breadcrumbParts.length - 1 && 'font-medium text-ink',
                    )}
                  >
                    {part}
                  </span>
                </React.Fragment>
              ))}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2.5 sm:gap-3.5">
            <div className="hidden items-center gap-2 text-[11.5px] text-muted xl:flex">
              <span>{t('app.businessDate')}:</span>
              <bdi className="num-ltr font-medium text-ink">{businessDateDisplay}</bdi>
              <span className="text-line">|</span>
              <bdi className="num-ltr">{clockDisplay}</bdi>
            </div>
            <span className="hidden items-center gap-1.5 rounded-[5px] bg-brand-soft px-2 py-1 text-[11px] font-medium text-[#892426] sm:inline-flex">
              {t('app.demoMode')}
            </span>
            {session ? (
              <span className="hidden text-[12.5px] text-muted md:inline">
                <bdi dir="auto">{session.displayName}</bdi>
              </span>
            ) : null}
            <span className="hidden text-[13px] font-medium text-navy sm:inline">
              <bdi dir="auto">{businessDisplayName}</bdi>
            </span>
            <Button variant="default" size="sm" onClick={handleLogout}>
              {t('app.logout')}
            </Button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1560px] flex-1 p-4 sm:p-6">
          <React.Suspense
            fallback={<div className="p-6 text-[13px] text-muted">{t('common.loading')}</div>}
          >
            {/* A screen the user may not open is never mounted, so it cannot request data. */}
            {routeDenied ? null : <Outlet />}
          </React.Suspense>
        </main>
      </div>

      <Dialog open={confirmExitOpen} onOpenChange={setConfirmExitOpen}>
        <DialogContent className="w-[min(440px,95vw)]">
          <DialogHeader>
            <DialogTitle>{t('app.exitConfirmTitle')}</DialogTitle>
          </DialogHeader>
          <DialogBody className="text-[13px] text-ink">
            {t('app.exitConfirmBody')}
          </DialogBody>
          <DialogFooter>
            <Button type="button" onClick={() => setConfirmExitOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="button" variant="danger" onClick={() => void performLogout()}>
              {t('app.exitConfirmAction')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

import * as React from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { REMOVED_TECHNICAL_ROUTES, ROUTE_DEFINITIONS, type RouteDefinition } from '@shared/index';
import { useAppStore } from '@/store/useAppStore';
import { AppShell } from '@/layouts/AppShell';
import { LoginPage } from '@/features/auth/LoginPage';
import { OwnerSetupPage } from '@/features/auth/OwnerSetupPage';
import { Button } from '@/components/ui/button';
import { HomePage } from '@/features/home/HomePage';
import { NotFoundPage } from '@/pages/PendingRoutePage';
import { ToastBanner } from '@/components/common/ToastBanner';

const CompanyProfilePage = React.lazy(() =>
  import('@/features/settings/CompanyProfilePage').then((m) => ({ default: m.CompanyProfilePage })),
);
const LanguageSettingsPage = React.lazy(() =>
  import('@/features/settings/LanguageSettingsPage').then((m) => ({ default: m.LanguageSettingsPage })),
);
const ContactsPage = React.lazy(() =>
  import('@/features/master/ContactsPage').then((m) => ({ default: m.ContactsPage })),
);
const EmployeesPage = React.lazy(() =>
  import('@/features/master/EmployeesPage').then((m) => ({ default: m.EmployeesPage })),
);
const UnitsPage = React.lazy(() =>
  import('@/features/master/UnitsPage').then((m) => ({ default: m.UnitsPage })),
);
const ProductsPage = React.lazy(() =>
  import('@/features/master/ProductsPage').then((m) => ({ default: m.ProductsPage })),
);
const OpeningBalancesPage = React.lazy(() =>
  import('@/features/opening/OpeningBalancesPage').then((m) => ({ default: m.OpeningBalancesPage })),
);
const StockPurchasePage = React.lazy(() =>
  import('@/features/purchase/StockPurchasePage').then((m) => ({ default: m.StockPurchasePage })),
);
const StockReturnPage = React.lazy(() =>
  import('@/features/purchase/StockReturnPage').then((m) => ({ default: m.StockReturnPage })),
);
const StockEventsPage = React.lazy(() =>
  import('@/features/purchase/StockEventsPage').then((m) => ({ default: m.StockEventsPage })),
);
const PurchaseHistoryPage = React.lazy(() =>
  import('@/features/purchase/PurchaseHistoryPage').then((m) => ({ default: m.PurchaseHistoryPage })),
);
const SaleEntryPage = React.lazy(() =>
  import('@/features/sale/SaleEntryPage').then((m) => ({ default: m.SaleEntryPage })),
);
const SaleReturnPage = React.lazy(() =>
  import('@/features/sale/SaleReturnPage').then((m) => ({ default: m.SaleReturnPage })),
);
const SaleHistoryPage = React.lazy(() =>
  import('@/features/sale/SaleHistoryPage').then((m) => ({ default: m.SaleHistoryPage })),
);
const PaymentsPage = React.lazy(() =>
  import('@/features/payments/PaymentsPage').then((m) => ({ default: m.PaymentsPage })),
);
const FinancialStatementsPage = React.lazy(() =>
  import('@/features/accounts/FinancialStatementsPage').then((m) => ({ default: m.FinancialStatementsPage })),
);
const BankAccountsPage = React.lazy(() =>
  import('@/features/accounts/BankAccountsPage').then((m) => ({ default: m.BankAccountsPage })),
);
const OtherIncomePage = React.lazy(() =>
  import('@/features/accounts/OtherIncomePage').then((m) => ({ default: m.OtherIncomePage })),
);
const ContactLedgersReportPage = React.lazy(() =>
  import('@/features/reports/ContactLedgersReportPage').then((m) => ({ default: m.ContactLedgersReportPage })),
);
const BalancesReportPage = React.lazy(() =>
  import('@/features/reports/BalancesReportPage').then((m) => ({ default: m.BalancesReportPage })),
);
const InventoryReportsPage = React.lazy(() =>
  import('@/features/reports/InventoryReportsPage').then((m) => ({ default: m.InventoryReportsPage })),
);
const TradingReportsPage = React.lazy(() =>
  import('@/features/reports/TradingReportsPage').then((m) => ({ default: m.TradingReportsPage })),
);
const InvoicePrintPage = React.lazy(() =>
  import('@/features/reports/InvoicePrintPage').then((m) => ({ default: m.InvoicePrintPage })),
);
const DayEndPage = React.lazy(() =>
  import('@/features/utilities/DayEndPage').then((m) => ({ default: m.DayEndPage })),
);
const UsersPage = React.lazy(() =>
  import('@/features/utilities/UsersPage').then((m) => ({ default: m.UsersPage })),
);
const PrivilegesPage = React.lazy(() =>
  import('@/features/utilities/PrivilegesPage').then((m) => ({ default: m.PrivilegesPage })),
);
const DataBackupPage = React.lazy(() =>
  import('@/features/utilities/DataBackupPage').then((m) => ({ default: m.DataBackupPage })),
);
const ResetTestDataPage = React.lazy(() =>
  import('@/features/utilities/ResetTestDataPage').then((m) => ({ default: m.ResetTestDataPage })),
);
const AboutPage = React.lazy(() =>
  import('@/features/utilities/AboutPage').then((m) => ({ default: m.AboutPage })),
);

function RequireAuth({ children }: { children: React.ReactNode }) {
  const session = useAppStore((s) => s.session);
  if (!session) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

function PublicOnlyLogin() {
  const session = useAppStore((s) => s.session);
  const requiresOwnerSetup = useAppStore((s) => s.requiresOwnerSetup);
  if (requiresOwnerSetup) {
    return <OwnerSetupPage />;
  }
  if (session) {
    return <Navigate to="/" replace />;
  }
  return <LoginPage />;
}

function renderRouteElement(def: RouteDefinition): React.ReactNode {
  switch (def.id) {
    case 'home':
      return <HomePage />;
    case 'company':
      return <CompanyProfilePage />;
    case 'customers':
      return <ContactsPage roleView="customer" />;
    case 'suppliers':
      return <ContactsPage roleView="supplier" />;
    case 'parties':
      return <ContactsPage roleView="party" />;
    case 'employees':
      return <EmployeesPage />;
    case 'units':
      return <UnitsPage />;
    case 'products':
      return <ProductsPage />;
    case 'language':
      return <LanguageSettingsPage />;
    case 'openCustomer':
      return <OpeningBalancesPage mode="customer" />;
    case 'openSupplier':
      return <OpeningBalancesPage mode="supplier" />;
    case 'openParty':
      return <OpeningBalancesPage mode="party" />;
    case 'openStock':
      return <OpeningBalancesPage mode="stock" />;
    case 'openCash':
      return <OpeningBalancesPage mode="cash" />;
    case 'purchase':
      return <StockPurchasePage />;
    case 'purchaseReturns':
      return <StockReturnPage />;
    case 'stockEvents':
      return <StockEventsPage />;
    case 'purchaseHistory':
      return <PurchaseHistoryPage />;
    case 'cashSale':
      return <SaleEntryPage key="sale-cash" mode="cash" />;
    case 'creditSale':
      return <SaleEntryPage key="sale-credit" mode="credit" />;
    case 'returnItem22':
      return <SaleReturnPage mode="item" />;
    case 'returnInvoice22':
      return <SaleReturnPage mode="invoice" />;
    case 'saleHistory':
      return <SaleHistoryPage />;
    case 'cashReceipt':
      return <PaymentsPage routeKind="cashReceipt" />;
    case 'customerPay':
      return <PaymentsPage routeKind="customerPay" />;
    case 'expenses':
      return <PaymentsPage routeKind="expenses" />;
    case 'cashPayment':
      return <PaymentsPage routeKind="cashPayment" />;
    case 'staffPay':
      return <PaymentsPage routeKind="staffPay" />;
    case 'partyReceipt':
      return <PaymentsPage routeKind="partyReceipt" />;
    case 'partyPayment':
      return <PaymentsPage routeKind="partyPayment" />;
    case 'supplierRefund':
      return <PaymentsPage routeKind="supplierRefund" />;
    case 'bs':
      return <FinancialStatementsPage kind="bs" />;
    case 'bankAccounts24':
      return <BankAccountsPage />;
    case 'otherIncome':
      return <OtherIncomePage />;
    case 'clientLedger':
      return <ContactLedgersReportPage role="client" />;
    case 'supplierLedger':
      return <ContactLedgersReportPage role="supplier" />;
    case 'partyLedger':
      return <ContactLedgersReportPage role="party" />;
    case 'employeeLedger24':
      return <ContactLedgersReportPage role="employee" />;
    case 'customerBalances24':
      return <BalancesReportPage kind="customer" />;
    case 'supplierBalances24':
      return <BalancesReportPage kind="supplier" />;
    case 'partyBalances24':
      return <BalancesReportPage kind="party" />;
    case 'stockReport':
      return <InventoryReportsPage kind="stockReport" />;
    case 'productLedger24':
      return <InventoryReportsPage kind="productLedger" />;
    case 'productList24':
      return <InventoryReportsPage kind="productList" />;
    case 'profit':
      return <TradingReportsPage kind="profit" />;
    case 'salesReport24':
      return <TradingReportsPage kind="salesSummary" />;
    case 'purchaseReport24':
      return <TradingReportsPage kind="purchaseSummary" />;
    case 'recovery24':
      return <TradingReportsPage kind="recovery" />;
    case 'expenseDetail24':
      return <TradingReportsPage kind="expenseDetail" />;
    case 'customerList24':
      return <TradingReportsPage kind="customerList" />;
    case 'invoicePrint24':
      return <InvoicePrintPage />;
    case 'backup':
      return <DataBackupPage />;
    case 'users':
      return <UsersPage />;
    case 'privileges':
      return <PrivilegesPage />;
    case 'dayEnd':
      return <DayEndPage />;
    case 'reset27':
      return <ResetTestDataPage />;
    case 'about':
      return <AboutPage />;
    default:
      return <NotFoundPage />;
  }
}

export function AppRoutes() {
  const allRoutes = Object.values(ROUTE_DEFINITIONS).filter(
    (r) =>
      r.id !== 'home' &&
      r.id !== 'purchaseAddOwnCash' &&
      !REMOVED_TECHNICAL_ROUTES.has(r.id),
  );

  return (
    <Routes>
      <Route path="/login" element={<PublicOnlyLogin />} />
      <Route
        path="/"
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route index element={<HomePage />} />
        {allRoutes.map((def) => (
          <Route key={def.id} path={def.path} element={renderRouteElement(def)} />
        ))}
        <Route path="/payments/party" element={<Navigate to="/payments/receipt-from-party" replace />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export function App() {
  const { t } = useTranslation();
  const initialized = useAppStore((s) => s.initialized);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const bootstrapError = useAppStore((s) => s.bootstrapError);
  const [retrying, setRetrying] = React.useState(false);

  React.useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  if (!initialized) {
    return (
      <div className="grid min-h-screen place-items-center bg-canvas p-6 text-center">
        <div className="rounded-[8px] border border-line bg-surface px-6 py-5 text-[13px] text-muted shadow-sm">
          {t('common.loading')}
        </div>
      </div>
    );
  }

  if (bootstrapError) {
    // The backend is the only data source. When it is unreachable nothing else is rendered.
    return (
      <div className="grid min-h-screen place-items-center bg-canvas p-6">
        <div
          role="alert"
          className="w-full max-w-[460px] rounded-[10px] border border-line bg-surface p-6 text-center shadow-sm"
        >
          <h1 className="text-[18px] font-semibold text-ink">{t('api.unavailableTitle')}</h1>
          <p className="mt-2 text-[13px] leading-relaxed text-muted">{t('api.unavailableBody')}</p>
          <p className="mt-2 text-[12.5px] font-medium text-danger">{t(bootstrapError)}</p>
          <Button
            type="button"
            variant="primary"
            className="mt-4"
            disabled={retrying}
            onClick={() => {
              setRetrying(true);
              void bootstrap().finally(() => setRetrying(false));
            }}
          >
            {t('api.retry')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <HashRouter>
      <AppRoutes />
      <ToastBanner />
    </HashRouter>
  );
}

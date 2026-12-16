import { isRouteAllowed, type AuthSession, type RouteId } from '../../shared';
import { READ_ACCESS } from './readAccess';

type Viewer = Pick<AuthSession, 'isProtectedOwner' | 'privileges'>;

/**
 * Cost of goods and profit are visible only to the Owner and to users holding the Profit & Loss page.
 * Being able to read sales documents (to sell, return or collect) does not imply seeing their cost.
 */
export function canSeeCostAndProfit(viewer: Viewer): boolean {
  return isRouteAllowed(viewer as AuthSession, 'profit');
}

/** Pages that legitimately display general-ledger balances. */
const LEDGER_BALANCE_ROUTES: ReadonlyArray<RouteId> = Array.from(
  new Set<RouteId>([
    ...READ_ACCESS.journals,
    'coa',
    'openCustomer',
    'openSupplier',
    'openParty',
    'openStock',
    'openCash',
  ]),
);

export function canSeeLedgerBalances(viewer: Viewer): boolean {
  return LEDGER_BALANCE_ROUTES.some((id) => isRouteAllowed(viewer as AuthSession, id));
}

const COST_KEYS = new Set(['costPaisa', 'cogsPaisa', 'grossProfitPaisa', 'netProfitPaisa']);

/** Returns a deep copy of a response payload with every cost/profit figure removed. */
export function withoutCostFigures<T>(payload: T): T {
  if (Array.isArray(payload)) {
    return payload.map((item) => withoutCostFigures(item)) as unknown as T;
  }
  if (payload && typeof payload === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
      if (COST_KEYS.has(key)) continue;
      out[key] = withoutCostFigures(value);
    }
    return out as T;
  }
  return payload;
}

export function forCostViewer<T>(viewer: Viewer, payload: T): T {
  return canSeeCostAndProfit(viewer) ? payload : withoutCostFigures(payload);
}

/**
 * Account pickers need every account's name, and entry screens need cash/bank balances.
 * Other balances (receivables, payables, capital, income, cost of goods, expenses) are withheld
 * from users who hold no accounting or reporting page.
 */
export function redactAccountBalances<
  T extends { isCashBank: boolean; balancePaisa: number },
>(viewer: Viewer, accounts: T[]): Array<T & { balanceHidden?: true }> {
  if (canSeeLedgerBalances(viewer)) return accounts;
  return accounts.map((account) =>
    account.isCashBank ? account : { ...account, balancePaisa: 0, balanceHidden: true as const },
  );
}

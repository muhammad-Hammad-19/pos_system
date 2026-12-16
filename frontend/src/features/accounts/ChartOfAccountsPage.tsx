import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronRight, Lock, Plus } from 'lucide-react';
import {
  COA_SUBGROUPS,
  PROTECTED_CONTROL_CODES,
  getCoaClassification,
  type AccountWithBalance,
  type CoaClassification,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import { createRequestId, cn } from '@/lib/utils';
import { formatAccountSignedPaisa } from '@/lib/reportExport';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { FormField } from '@/components/common/FormField';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

const GROUP_ORDER: Array<{ key: CoaClassification; titleKey: string }> = [
  { key: 'Asset', titleKey: 'accounts.groupAsset' },
  { key: 'Liability', titleKey: 'accounts.groupLiability' },
  { key: 'Income', titleKey: 'accounts.groupIncome' },
  { key: 'Equity', titleKey: 'accounts.groupEquity' },
  { key: 'Expense', titleKey: 'accounts.groupExpense' },
];

export function ChartOfAccountsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const showToast = useAppStore((s) => s.showToast);

  const [accounts, setAccounts] = React.useState<AccountWithBalance[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [expandedGroup, setExpandedGroup] = React.useState<CoaClassification>('Expense');
  const [selectedCode, setSelectedCode] = React.useState<string>('');

  const [name, setName] = React.useState('');
  const [classification, setClassification] = React.useState<CoaClassification>('Expense');
  const [subGroup, setSubGroup] = React.useState<string>(COA_SUBGROUPS.Expense[0] ?? 'Operating Expenses');
  const [isCashBank, setIsCashBank] = React.useState(false);
  const [active, setActive] = React.useState(true);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const loadData = React.useCallback(async () => {
    setLoading(true);
    try {
      const accRes = await erpService.listAccounts();
      if (accRes.ok) setAccounts(accRes.data);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  const selectedAccount = React.useMemo(
    () => accounts.find((a) => a.code === selectedCode) ?? null,
    [accounts, selectedCode],
  );

  const isSelectedProtected = Boolean(
    selectedAccount &&
      (selectedAccount.isProtectedControl ||
        PROTECTED_CONTROL_CODES.has(selectedAccount.code) ||
        selectedAccount.code === '6000'),
  );

  function startNewAccount(group: CoaClassification) {
    setSelectedCode('');
    setExpandedGroup(group);
    setClassification(group);
    setSubGroup(COA_SUBGROUPS[group][0] ?? '');
    setName('');
    setIsCashBank(false);
    setActive(true);
    setFormError(null);
  }

  function selectAccount(acc: AccountWithBalance) {
    const group = getCoaClassification(acc.type);
    setSelectedCode(acc.code);
    setExpandedGroup(group);
    setClassification(group);
    setSubGroup(acc.subGroup);
    setName(acc.name);
    setIsCashBank(acc.isCashBank);
    setActive(acc.active);
    setFormError(null);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!name.trim()) {
      setFormError(t('accounts.nameRequired'));
      return;
    }
    setSaving(true);
    try {
      const res = await erpService.upsertAccount(
        {
          code: selectedAccount?.code || undefined,
          name: name.trim(),
          type: classification,
          subGroup,
          isCashBank: classification === 'Asset' && subGroup === 'Current Assets' ? isCashBank : false,
          active,
        },
        { requestId: createRequestId() },
      );
      if (!res.ok) {
        setFormError(t(res.error.message, res.error.message));
        return;
      }
      showToast(t('common.savedSuccess'), 'success');
      await loadData();
      setSelectedCode(res.data.code);
    } finally {
      setSaving(false);
    }
  }

  const subgroupChoices = React.useMemo(() => {
    const base = COA_SUBGROUPS[classification] ?? [];
    if (selectedAccount && selectedAccount.subGroup && !base.includes(selectedAccount.subGroup)) {
      return [...base, selectedAccount.subGroup];
    }
    return base;
  }, [classification, selectedAccount]);

  return (
    <div>
      <PageHeader title={t('routes.coa')} subtitle={t('routeSummaries.coa')} />

      <div className="grid gap-5 lg:grid-cols-[minmax(280px,43%)_1fr]">
        <Panel title={t('accounts.coaStructure')}>
          {loading ? (
            <div className="py-10 text-center text-[13px] text-muted">{t('common.loading')}</div>
          ) : (
            <div className="space-y-2">
              {GROUP_ORDER.map((group, idx) => {
                const isOpen = expandedGroup === group.key;
                const groupAccounts = accounts.filter((a) => getCoaClassification(a.type) === group.key);
                const subGroups = Array.from(new Set(groupAccounts.map((a) => a.subGroup)));

                return (
                  <div key={group.key} className="rounded-[6px] border border-line bg-white">
                    <button
                      type="button"
                      onClick={() => setExpandedGroup(group.key)}
                      className="flex w-full items-center justify-between bg-table-head px-3 py-2 text-start text-[13px] font-semibold text-table-head-text"
                    >
                      <span>
                        <bdi dir="ltr">{idx + 1}</bdi> · {t(group.titleKey)}
                      </span>
                      {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    </button>

                    {isOpen ? (
                      <div className="space-y-2.5 p-2.5">
                        {subGroups.map((sg) => {
                          const items = groupAccounts.filter((a) => a.subGroup === sg);
                          return (
                            <div key={sg} className="space-y-1">
                              <div className="px-1.5 text-[11.5px] font-semibold text-muted">{sg}</div>
                              <div className="space-y-0.5">
                                {items.map((acc) => {
                                  const isProtected =
                                    acc.isProtectedControl ||
                                    PROTECTED_CONTROL_CODES.has(acc.code) ||
                                    acc.code === '6000';
                                  const selected = acc.code === selectedCode;
                                  return (
                                    <button
                                      key={acc.code}
                                      type="button"
                                      onClick={() => selectAccount(acc)}
                                      className={cn(
                                        'flex w-full items-center justify-between gap-2 rounded-[4px] px-2.5 py-2 text-start text-[12.5px] transition-colors',
                                        selected
                                          ? 'bg-brand-soft font-semibold text-table-head-text ring-1 ring-brand-border'
                                          : 'text-ink hover:bg-brand-tint',
                                        !acc.active && 'opacity-60',
                                      )}
                                    >
                                      <span className="flex min-w-0 items-center gap-1.5">
                                        <bdi dir="ltr" className="font-mono text-[11.5px] text-muted">
                                          {acc.code}
                                        </bdi>
                                        <span className="truncate">{acc.name}</span>
                                        {isProtected ? (
                                          <Lock className="h-3 w-3 shrink-0 text-muted" />
                                        ) : null}
                                      </span>
                                      <span className="num shrink-0 text-[11.5px] text-muted">
                                        <bdi dir="ltr">{formatAccountSignedPaisa(acc.balancePaisa)}</bdi>
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}

                        <Button
                          type="button"
                          size="sm"
                          onClick={() => startNewAccount(group.key)}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>{t('accounts.addAccount')}</span>
                        </Button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </Panel>

        <Panel title={selectedAccount ? t('accounts.accountDetails') : t('accounts.addNewAccount')}>
          <form onSubmit={handleSave} className="max-w-[560px] space-y-4">
            <FormField label={t('accounts.accountCode')} htmlFor="coa-code">
              <Input
                id="coa-code"
                value={selectedAccount?.code ?? t('purchase.autoNumber')}
                readOnly
                data-ltr="true"
              />
            </FormField>

            <FormField label={t('accounts.accountName')} htmlFor="coa-name" required>
              <Input
                id="coa-name"
                value={name}
                disabled={isSelectedProtected}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('accounts.accountNamePlaceholder')}
              />
            </FormField>

            <FormField label={t('accounts.classification')} htmlFor="coa-type">
              <Select
                id="coa-type"
                value={classification}
                disabled={Boolean(selectedAccount)}
                onChange={(e) => {
                  const nextType = e.target.value as CoaClassification;
                  setClassification(nextType);
                  setSubGroup(COA_SUBGROUPS[nextType][0] ?? '');
                  if (nextType !== 'Asset') setIsCashBank(false);
                }}
              >
                {GROUP_ORDER.map((g) => (
                  <option key={g.key} value={g.key}>
                    {t(g.titleKey)}
                  </option>
                ))}
              </Select>
            </FormField>

            <FormField label={t('accounts.accountGroup')} htmlFor="coa-subgroup">
              <Select
                id="coa-subgroup"
                value={subGroup}
                disabled={Boolean(selectedAccount)}
                onChange={(e) => {
                  setSubGroup(e.target.value);
                  if (e.target.value !== 'Current Assets') setIsCashBank(false);
                }}
              >
                {subgroupChoices.map((sg) => (
                  <option key={sg} value={sg}>
                    {sg}
                  </option>
                ))}
              </Select>
            </FormField>

            {classification === 'Asset' && subGroup === 'Current Assets' ? (
              <label className="flex items-center gap-2 text-[12.5px] text-ink">
                <input
                  type="checkbox"
                  checked={isCashBank}
                  disabled={Boolean(selectedAccount)}
                  onChange={(e) => setIsCashBank(e.target.checked)}
                />
                <span>{t('accounts.cashBankFlag')}</span>
              </label>
            ) : null}

            {selectedAccount ? (
              <div className="space-y-2 rounded-[6px] border border-line bg-brand-tint p-3 text-[12.5px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted">{t('accounts.currentBalance')}</span>
                  <span className="num font-semibold text-navy">
                    <bdi dir="ltr">{formatAccountSignedPaisa(selectedAccount.balancePaisa)}</bdi>
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isSelectedProtected ? (
                    <Badge variant="due">{t('accounts.protectedBadge')}</Badge>
                  ) : (
                    <Badge variant="default">{t('accounts.usedLabelOnlyBadge')}</Badge>
                  )}
                </div>
                {!isSelectedProtected ? (
                  <label className="flex items-center gap-2 pt-1 text-[12.5px]">
                    <input
                      type="checkbox"
                      checked={active}
                      onChange={(e) => setActive(e.target.checked)}
                    />
                    <span>{t('common.active')}</span>
                  </label>
                ) : null}
              </div>
            ) : null}

            {formError ? (
              <div role="alert" className="text-[12.5px] font-medium text-danger">
                {formError}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button type="submit" variant="primary" disabled={saving || isSelectedProtected}>
                {t('common.save')}
              </Button>
              <Button type="button" onClick={() => startNewAccount(classification)}>
                {t('accounts.addNewBtn')}
              </Button>
              {selectedAccount ? (
                <Button
                  type="button"
                  onClick={() =>
                    navigate('/accounts/ledger-details', {
                      state: { accountCode: selectedAccount.code },
                    })
                  }
                >
                  {t('accounts.openLedgerBtn')}
                </Button>
              ) : null}
            </div>

            <p className="text-[12px] text-muted">{t('accounts.coaHint')}</p>
          </form>
        </Panel>
      </div>
    </div>
  );
}

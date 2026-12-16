import * as React from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ASSIGNABLE_PERMISSION_GROUPS,
  ASSIGNABLE_PERMISSION_IDS,
  ASSIGNABLE_PERMISSION_SET,
  ROUTE_DEFINITIONS,
  type DemoUser,
  type RouteId,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import { createRequestId } from '@/lib/utils';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { FormField } from '@/components/common/FormField';
import { Select } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

export function PrivilegesPage() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const requestedUserId = searchParams.get('userId') ?? '';
  const showToast = useAppStore((s) => s.showToast);

  const [users, setUsers] = React.useState<DemoUser[]>([]);
  const [selectedUserId, setSelectedUserId] = React.useState('');
  const [selectedRoutes, setSelectedRoutes] = React.useState<Set<RouteId>>(new Set());
  const [savedRoutes, setSavedRoutes] = React.useState<Set<RouteId>>(new Set());
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{ tone: 'success' | 'error'; text: string } | null>(
    null,
  );

  const selectableUsers = React.useMemo(
    () => users.filter((u) => !u.isProtectedOwner && u.id !== 'owner'),
    [users],
  );

  const assignableGroups = ASSIGNABLE_PERMISSION_GROUPS;
  const totalAssignableCount = ASSIGNABLE_PERMISSION_IDS.length;

  const selectedUser = React.useMemo(
    () => selectableUsers.find((u) => u.id === selectedUserId) ?? null,
    [selectableUsers, selectedUserId],
  );

  const isDirty = React.useMemo(() => {
    if (selectedRoutes.size !== savedRoutes.size) return true;
    for (const id of selectedRoutes) {
      if (!savedRoutes.has(id)) return true;
    }
    return false;
  }, [selectedRoutes, savedRoutes]);

  const loadData = React.useCallback(
    async (preferredId?: string) => {
      setLoading(true);
      try {
        const res = await erpService.listUsers();
        if (res.ok) {
          setUsers(res.data);
          const nonOwners = res.data.filter((u) => !u.isProtectedOwner && u.id !== 'owner');
          if (nonOwners.length > 0) {
            setSelectedUserId((prev) => {
              const targetId = preferredId || prev || requestedUserId;
              const target = nonOwners.find((u) => u.id === targetId) ?? nonOwners[0]!;
              const normalized = new Set(
                target.privileges.filter((id) => ASSIGNABLE_PERMISSION_SET.has(id)),
              );
              setSelectedRoutes(new Set(normalized));
              setSavedRoutes(new Set(normalized));
              return target.id;
            });
          } else {
            setSelectedUserId('');
            setSelectedRoutes(new Set());
            setSavedRoutes(new Set());
          }
        }
      } finally {
        setLoading(false);
      }
    },
    [requestedUserId],
  );

  React.useEffect(() => {
    void loadData(requestedUserId || undefined);
  }, [loadData, requestedUserId]);

  function handleUserChange(uid: string) {
    setSelectedUserId(uid);
    setFeedback(null);
    const found = selectableUsers.find((u) => u.id === uid);
    const normalized = new Set(
      (found?.privileges ?? []).filter((id) => ASSIGNABLE_PERMISSION_SET.has(id)),
    );
    setSelectedRoutes(new Set(normalized));
    setSavedRoutes(new Set(normalized));
  }

  function toggleRoute(routeId: RouteId) {
    setFeedback(null);
    setSelectedRoutes((prev) => {
      const next = new Set(prev);
      if (next.has(routeId)) next.delete(routeId);
      else next.add(routeId);
      return next;
    });
  }

  function selectGroup(items: RouteId[]) {
    setFeedback(null);
    setSelectedRoutes((prev) => {
      const next = new Set(prev);
      for (const id of items) next.add(id);
      return next;
    });
  }

  function clearGroup(items: RouteId[]) {
    setFeedback(null);
    setSelectedRoutes((prev) => {
      const next = new Set(prev);
      for (const id of items) next.delete(id);
      return next;
    });
  }

  function selectAll() {
    setFeedback(null);
    setSelectedRoutes(new Set(ASSIGNABLE_PERMISSION_IDS));
  }

  function clearAll() {
    setFeedback(null);
    setSelectedRoutes(new Set());
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedUserId) return;
    setFeedback(null);
    setSaving(true);
    try {
      const res = await erpService.saveUserPrivileges(
        {
          userId: selectedUserId,
          privileges: Array.from(selectedRoutes),
        },
        { requestId: createRequestId() },
      );
      if (!res.ok) {
        const msg = t(res.error.message, res.error.message);
        setFeedback({ tone: 'error', text: msg });
        showToast(msg, 'error');
        return;
      }
      const successMsg = t('common.savedSuccess');
      setFeedback({ tone: 'success', text: successMsg });
      showToast(successMsg, 'success');
      await loadData(selectedUserId);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <PageHeader title={t('routes.privileges')} subtitle={t('utilities.privilegesSubtitle')} />

      <Panel title={t('routes.privileges')}>
        {loading ? (
          <div className="py-10 text-center text-[13px] text-muted">{t('common.loading')}</div>
        ) : selectableUsers.length === 0 ? (
          <div className="py-8 text-center text-[13px] text-muted">{t('utilities.createUserFirst')}</div>
        ) : (
          <form onSubmit={handleSave} className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <FormField label={t('utilities.selectUser')} htmlFor="priv-user" className="min-w-[260px]">
                <Select
                  id="priv-user"
                  value={selectedUserId}
                  onChange={(e) => handleUserChange(e.target.value)}
                >
                  {selectableUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {`${u.displayName} (@${u.username})`}
                    </option>
                  ))}
                </Select>
              </FormField>

              <div className="flex flex-wrap items-center gap-2">
                {selectedUser ? (
                  <>
                    <Badge variant={selectedUser.active ? 'paid' : 'void'}>
                      {selectedUser.active ? t('common.active') : t('utilities.inactive')}
                    </Badge>
                    <Badge variant="default">
                      {t('utilities.selectedCount', {
                        selected: selectedRoutes.size,
                        total: totalAssignableCount,
                      })}
                    </Badge>
                    {isDirty ? (
                      <Badge variant="due">{t('utilities.unsavedChanges')}</Badge>
                    ) : null}
                  </>
                ) : null}
                <Button type="button" size="sm" onClick={selectAll}>
                  {t('utilities.selectAll')}
                </Button>
                <Button type="button" size="sm" onClick={clearAll}>
                  {t('utilities.clearAll')}
                </Button>
              </div>
            </div>

            {feedback ? (
              <div
                role={feedback.tone === 'error' ? 'alert' : 'status'}
                className={
                  feedback.tone === 'error'
                    ? 'rounded-[6px] border border-[#f5c2c7] bg-[#fef2f2] px-3 py-2 text-[12.5px] font-medium text-danger'
                    : 'rounded-[6px] border border-[#bbf7d0] bg-[#f0fdf4] px-3 py-2 text-[12.5px] font-medium text-[#166534]'
                }
              >
                {feedback.text}
              </div>
            ) : null}

            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {assignableGroups.map((group) => {
                const groupSelectedCount = group.items.filter((id) => selectedRoutes.has(id)).length;
                return (
                  <fieldset key={group.id} className="rounded-[6px] border border-line bg-brand-tint p-3">
                    <div className="flex items-center justify-between gap-2 border-b border-line-soft pb-2">
                      <legend className="text-[12.5px] font-semibold text-table-head-text">
                        {t(group.labelKey)}{' '}
                        <span className="text-[11px] font-normal text-muted">
                          ({groupSelectedCount}/{group.items.length})
                        </span>
                      </legend>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => selectGroup(group.items)}
                          className="rounded border border-line bg-surface px-1.5 py-0.5 text-[11px] font-medium text-ink hover:bg-brand-soft"
                        >
                          {t('utilities.groupSelectAll')}
                        </button>
                        <button
                          type="button"
                          onClick={() => clearGroup(group.items)}
                          className="rounded border border-line bg-surface px-1.5 py-0.5 text-[11px] font-medium text-muted hover:bg-brand-soft"
                        >
                          {t('utilities.groupClearAll')}
                        </button>
                      </div>
                    </div>
                    <div className="mt-2 space-y-1.5">
                      {group.items.map((routeId) => {
                        const def = ROUTE_DEFINITIONS[routeId];
                        const checked = selectedRoutes.has(routeId);
                        return (
                          <label
                            key={routeId}
                            className="flex cursor-pointer items-center gap-2 text-[12.5px] text-ink"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleRoute(routeId)}
                            />
                            <span>{t(def.labelKey)}</span>
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>
                );
              })}
            </div>

            <div className="flex items-center gap-3">
              <Button type="submit" variant="primary" disabled={saving}>
                {t('utilities.savePrivileges')}
              </Button>
            </div>
          </form>
        )}
      </Panel>
    </div>
  );
}

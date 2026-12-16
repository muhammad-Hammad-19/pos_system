import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { KeyRound, ShieldCheck, UserPlus } from 'lucide-react';
import type { DemoUser, Employee } from '@shared/index';
import { erpService } from '@/services/erpService';
import { createRequestId } from '@/lib/utils';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { FormField } from '@/components/common/FormField';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

export function UsersPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const showToast = useAppStore((s) => s.showToast);

  const [users, setUsers] = React.useState<DemoUser[]>([]);
  const [employees, setEmployees] = React.useState<Employee[]>([]);
  const [loading, setLoading] = React.useState(true);

  const [editId, setEditId] = React.useState<string>('');
  const [displayName, setDisplayName] = React.useState('');
  const [username, setUsername] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [confirmPassword, setConfirmPassword] = React.useState('');
  const [linkedEmployeeId, setLinkedEmployeeId] = React.useState('');
  const [active, setActive] = React.useState(true);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [recentlyCreatedUser, setRecentlyCreatedUser] = React.useState<DemoUser | null>(null);
  const [saving, setSaving] = React.useState(false);

  const [currentPassword, setCurrentPassword] = React.useState('');
  const [newOwnPassword, setNewOwnPassword] = React.useState('');
  const [confirmOwnPassword, setConfirmOwnPassword] = React.useState('');
  const [ownPassError, setOwnPassError] = React.useState<string | null>(null);
  const [changingOwnPass, setChangingOwnPass] = React.useState(false);

  const loadData = React.useCallback(async () => {
    setLoading(true);
    try {
      const [uRes, eRes] = await Promise.all([erpService.listUsers(), erpService.listEmployees()]);
      if (uRes.ok) setUsers(uRes.data);
      if (eRes.ok) setEmployees(eRes.data);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  function resetForm() {
    setEditId('');
    setDisplayName('');
    setUsername('');
    setPassword('');
    setConfirmPassword('');
    setLinkedEmployeeId('');
    setActive(true);
    setFormError(null);
  }

  function startEdit(user: DemoUser) {
    if (user.isProtectedOwner) return;
    setRecentlyCreatedUser(null);
    setEditId(user.id);
    setDisplayName(user.displayName);
    setUsername(user.username);
    setPassword('');
    setConfirmPassword('');
    setLinkedEmployeeId(user.linkedEmployeeId ?? '');
    setActive(user.active);
    setFormError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setRecentlyCreatedUser(null);
    setSaving(true);
    try {
      const isCreate = !editId;
      const res = await erpService.upsertUser(
        {
          id: editId || undefined,
          displayName: displayName.trim(),
          username: username.trim().toLowerCase(),
          password,
          confirmPassword,
          active,
          linkedEmployeeId,
        },
        { requestId: createRequestId() },
      );
      if (!res.ok) {
        setFormError(t(res.error.message, res.error.message));
        return;
      }
      showToast(t('common.savedSuccess'), 'success');
      if (isCreate) {
        setRecentlyCreatedUser(res.data);
      }
      resetForm();
      await loadData();
    } finally {
      setSaving(false);
    }
  }

  async function handleChangeOwnPassword(e: React.FormEvent) {
    e.preventDefault();
    setOwnPassError(null);
    setChangingOwnPass(true);
    try {
      const res = await erpService.changePassword(
        {
          currentPassword,
          newPassword: newOwnPassword,
          confirmPassword: confirmOwnPassword,
        },
        { requestId: createRequestId() },
      );
      if (!res.ok) {
        setOwnPassError(t(res.error.message, res.error.message));
        return;
      }
      setCurrentPassword('');
      setNewOwnPassword('');
      setConfirmOwnPassword('');
      showToast(t('utilities.passwordChangedSuccess'), 'success');
    } finally {
      setChangingOwnPass(false);
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader title={t('routes.users')} subtitle={t('utilities.usersSubtitle')} />

      <Panel title={t('utilities.changeMyPassword')} padded>
        <form onSubmit={handleChangeOwnPassword} className="space-y-4">
          <div className="rounded-[6px] border border-brand-border bg-brand-tint px-3 py-2 text-[12px] text-table-head-text">
            {t('utilities.changeOwnPasswordBanner')}
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <FormField label={t('utilities.currentPassword')} htmlFor="own-cur-pass" required>
              <Input
                id="own-cur-pass"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
            </FormField>

            <FormField label={t('utilities.newPassword')} htmlFor="own-new-pass" required>
              <Input
                id="own-new-pass"
                type="password"
                autoComplete="new-password"
                value={newOwnPassword}
                placeholder={t('utilities.passwordMinHint')}
                onChange={(e) => setNewOwnPassword(e.target.value)}
                required
              />
            </FormField>

            <FormField label={t('utilities.confirmNewPassword')} htmlFor="own-confirm-pass" required>
              <Input
                id="own-confirm-pass"
                type="password"
                autoComplete="new-password"
                value={confirmOwnPassword}
                onChange={(e) => setConfirmOwnPassword(e.target.value)}
                required
              />
            </FormField>
          </div>

          {ownPassError ? (
            <div role="alert" className="text-[12.5px] font-medium text-danger">
              {ownPassError}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" disabled={changingOwnPass}>
              <KeyRound className="h-4 w-4" />
              <span>{t('utilities.changePasswordBtn')}</span>
            </Button>
          </div>
        </form>
      </Panel>

      <Panel title={editId ? t('utilities.editUser') : t('utilities.createNewUser')} padded>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="rounded-[6px] border border-brand-border bg-brand-tint px-3 py-2 text-[12px] text-table-head-text">
            {t('utilities.demoUsersBanner')}
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <FormField label={t('utilities.userDisplayName')} htmlFor="usr-name" required>
              <Input
                id="usr-name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
              />
            </FormField>

            <FormField label={t('login.username')} htmlFor="usr-username" required>
              <Input
                id="usr-username"
                value={username}
                data-ltr="true"
                onChange={(e) => setUsername(e.target.value)}
                required
              />
            </FormField>

            <FormField label={t('utilities.linkedStaff')} htmlFor="usr-staff">
              <Select
                id="usr-staff"
                value={linkedEmployeeId}
                onChange={(e) => setLinkedEmployeeId(e.target.value)}
              >
                <option value="">{t('utilities.noLinkedStaff')}</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {`${emp.code} · ${emp.name}`}
                  </option>
                ))}
              </Select>
            </FormField>

            <FormField label={t('login.password')} htmlFor="usr-pass" required={!editId}>
              <Input
                id="usr-pass"
                type="password"
                autoComplete="new-password"
                value={password}
                placeholder={
                  editId ? t('utilities.passwordLeaveBlank') : t('utilities.passwordMinHint')
                }
                onChange={(e) => setPassword(e.target.value)}
                required={!editId}
              />
            </FormField>

            <FormField label={t('utilities.confirmPassword')} htmlFor="usr-pass-confirm" required={!editId || Boolean(password)}>
              <Input
                id="usr-pass-confirm"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required={!editId || Boolean(password)}
              />
            </FormField>

            <FormField label={t('purchase.status')} htmlFor="usr-active">
              <Select
                id="usr-active"
                value={active ? 'yes' : 'no'}
                onChange={(e) => setActive(e.target.value === 'yes')}
              >
                <option value="yes">{t('common.active')}</option>
                <option value="no">{t('utilities.inactive')}</option>
              </Select>
            </FormField>
          </div>

          {formError ? (
            <div role="alert" className="text-[12.5px] font-medium text-danger">
              {formError}
            </div>
          ) : null}

          {recentlyCreatedUser ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#bbf7d0] bg-[#f0fdf4] px-3.5 py-2.5 text-[12.5px] text-[#166534]"
            >
              <span>
                {t('utilities.userCreatedNoPrivileges', {
                  name: `${recentlyCreatedUser.displayName} (@${recentlyCreatedUser.username})`,
                })}
              </span>
              <Button
                type="button"
                size="sm"
                variant="primary"
                onClick={() =>
                  navigate(`/utilities/privileges?userId=${encodeURIComponent(recentlyCreatedUser.id)}`)
                }
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>{t('utilities.assignPrivilegesNow')}</span>
              </Button>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" onClick={resetForm}>
              <UserPlus className="h-4 w-4" />
              <span>{t('master.addNew')}</span>
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {t('common.save')}
            </Button>
          </div>
        </form>
      </Panel>

      <Panel title={t('utilities.usersList')}>
        {loading ? (
          <div className="py-8 text-center text-[13px] text-muted">{t('common.loading')}</div>
        ) : (
          <div className="thin-scroll overflow-x-auto rounded-[6px] border border-line">
            <table className="w-full border-collapse text-[12.5px]">
              <thead>
                <tr className="bg-table-head text-table-head-text">
                  <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('utilities.userDisplayName')}</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('login.username')}</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('utilities.linkedStaff')}</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{t('purchase.status')}</th>
                  <th className="num whitespace-nowrap px-3 py-2.5 text-end font-semibold">{t('utilities.pageAccess')}</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-center font-semibold">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => {
                  const staff = u.linkedEmployeeId
                    ? employees.find((e) => e.id === u.linkedEmployeeId)
                    : undefined;
                  return (
                    <tr key={u.id} className="border-t border-line-soft even:bg-row-alt">
                      <td className="px-3 py-2.5 font-medium text-navy">{u.displayName}</td>
                      <td className="px-3 py-2.5"><bdi dir="ltr">{u.username}</bdi></td>
                      <td className="px-3 py-2.5 text-muted">{staff ? `${staff.code} · ${staff.name}` : '—'}</td>
                      <td className="px-3 py-2.5">
                        <Badge variant={u.active ? 'paid' : 'void'}>
                          {u.active ? t('common.active') : t('utilities.inactive')}
                        </Badge>
                      </td>
                      <td className="num px-3 py-2.5 text-end">
                        {u.isProtectedOwner ? (
                          t('utilities.allPages')
                        ) : (
                          <bdi dir="ltr">{u.privileges.length}</bdi>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        {u.isProtectedOwner ? (
                          <Badge variant="due">
                            <ShieldCheck className="h-3 w-3" />
                            <span>{t('utilities.protectedAdmin')}</span>
                          </Badge>
                        ) : (
                          <div className="inline-flex items-center justify-center gap-1.5">
                            <Button type="button" size="sm" onClick={() => startEdit(u)}>
                              {t('utilities.editBtn')}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() =>
                                navigate(`/utilities/privileges?userId=${encodeURIComponent(u.id)}`)
                              }
                            >
                              <KeyRound className="h-3.5 w-3.5" />
                              <span>{t('utilities.assignPrivilegesBtn')}</span>
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

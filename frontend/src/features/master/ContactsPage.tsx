import * as React from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  contactUpsertSchema,
  formatPaisa,
  type Contact,
  type ContactBalancesReport,
  type ContactRoleView,
  type ContactUpsertInput,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import { createRequestId } from '@/lib/utils';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { FormField } from '@/components/common/FormField';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

export interface ContactsPageProps {
  roleView: ContactRoleView;
}

const TITLE_KEY_BY_VIEW: Record<ContactRoleView, string> = {
  customer: 'routes.customers',
  supplier: 'routes.suppliers',
  party: 'routes.parties',
};

const PROFILE_KEY_BY_VIEW: Record<ContactRoleView, string> = {
  customer: 'contacts.customerProfile',
  supplier: 'contacts.supplierProfile',
  party: 'contacts.partyProfile',
};

const LEDGER_PATH_BY_VIEW: Record<ContactRoleView, string> = {
  customer: '/reports/customer-ledger',
  supplier: '/reports/supplier-ledger',
  party: '/reports/party-ledger',
};

export function ContactsPage({ roleView }: ContactsPageProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const showToast = useAppStore((s) => s.showToast);
  const [contacts, setContacts] = React.useState<Contact[]>([]);
  const [balancesById, setBalancesById] = React.useState<Record<string, ContactBalancesReport['rows'][number]>>({});
  const [editingContact, setEditingContact] = React.useState<Contact | null>(null);
  const [search, setSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<'active' | 'all' | 'inactive'>('active');
  const [submitError, setSubmitError] = React.useState('');
  const [dualRolePrompt, setDualRolePrompt] = React.useState<{
    pendingValues: ContactUpsertInput;
    existing: Contact;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<Contact | null>(null);

  const isUrdu = i18n.language === 'ur';

  const loadContacts = React.useCallback(async () => {
    const [res, balRes] = await Promise.all([
      erpService.listContacts(roleView),
      erpService.getContactBalancesReport({
        roleScope: roleView === 'customer' ? 'client' : roleView,
      }),
    ]);
    if (res.ok) {
      setContacts(res.data);
    } else {
      showToast(t(res.error.message), 'error');
    }
    if (balRes.ok) {
      const map: Record<string, ContactBalancesReport['rows'][number]> = {};
      for (const row of balRes.data.rows) {
        map[row.contactId] = row;
      }
      setBalancesById(map);
    }
  }, [roleView, showToast, t]);

  React.useEffect(() => {
    setEditingContact(null);
    setSearch('');
    setSubmitError('');
    void loadContacts();
  }, [loadContacts]);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ContactUpsertInput>({
    resolver: zodResolver(contactUpsertSchema),
    defaultValues: {
      roleView,
      name: '',
      nameUr: '',
      phone: '',
      address: '',
      email: '',
      accountName: '',
      accountTitle: '',
      ibanNumber: '',
      accountNo: '',
    },
  });

  React.useEffect(() => {
    if (editingContact) {
      reset({
        id: editingContact.id,
        roleView,
        name: editingContact.name,
        nameUr: editingContact.nameUr,
        phone: editingContact.phone,
        address: editingContact.address,
        email: editingContact.email,
        accountName: (editingContact as Contact & { accountName?: string }).accountName ?? '',
        accountTitle: (editingContact as Contact & { accountTitle?: string }).accountTitle ?? '',
        ibanNumber: (editingContact as Contact & { ibanNumber?: string }).ibanNumber ?? '',
        accountNo: (editingContact as Contact & { accountNo?: string }).accountNo ?? '',
      });
    } else {
      reset({
        id: undefined,
        roleView,
        name: '',
        nameUr: '',
        phone: '',
        address: '',
        email: '',
      accountName: '',
      accountTitle: '',
      ibanNumber: '',
      accountNo: '',
      });
    }
  }, [editingContact, reset, roleView]);

  const previewCode = React.useMemo(() => {
    if (editingContact) return editingContact.code;
    const maxNum = contacts.reduce((max, c) => {
      const m = /^C-(\d+)$/.exec(c.code);
      return m ? Math.max(max, Number(m[1])) : max;
    }, 0);
    return `C-${String(maxNum + 1).padStart(3, '0')} (Auto)`;
  }, [contacts, editingContact]);

  const submitSave = async (values: ContactUpsertInput) => {
    setSubmitError('');
    const res = await erpService.upsertContact(values, { requestId: createRequestId() });
    if (!res.ok) {
      setSubmitError(t(res.error.message));
      return;
    }

    if (res.data.status === 'needs_dual_role_confirmation') {
      setDualRolePrompt({
        pendingValues: values,
        existing: res.data.existingContact,
      });
      return;
    }

    setEditingContact(null);
    reset({
      id: undefined,
      roleView,
      name: '',
      nameUr: '',
      phone: '',
      address: '',
      email: '',
      accountName: '',
      accountTitle: '',
      ibanNumber: '',
      accountNo: '',
    });
    await loadContacts();
    showToast(t('master.saved'), 'success');
  };

  const confirmDualRoleUpgrade = async () => {
    if (!dualRolePrompt) return;
    await submitSave({ ...dualRolePrompt.pendingValues, confirmDualRole: true });
    setDualRolePrompt(null);
  };

  const handleToggleActive = async (row: Contact) => {
    const res = await erpService.setContactActive(row.id, !row.active, {
      requestId: createRequestId(),
    });
    if (!res.ok) {
      showToast(t(res.error.message), 'error');
      return;
    }
    await loadContacts();
    showToast(t(row.active ? 'master.deactivated' : 'master.activated'), 'success');
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    const res = await erpService.deleteContact(deleteTarget.id, {
      requestId: createRequestId(),
    });
    if (!res.ok) {
      showToast(t(res.error.message), 'error');
      return;
    }
    if (editingContact?.id === deleteTarget.id) {
      setEditingContact(null);
    }
    await loadContacts();
    showToast(t('master.deleted'), 'success');
  };

  const filteredContacts = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return contacts.filter((c) => {
      if (statusFilter === 'active' && !c.active) return false;
      if (statusFilter === 'inactive' && c.active) return false;
      if (!q) return true;
      return [c.code, c.name, c.nameUr, c.phone, c.normalizedPhone, c.address, c.email]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [contacts, search, statusFilter]);

  const roleLabel = (c: Contact) => {
    if (c.isCustomer && c.isSupplier) return t('contacts.roleParty');
    if (c.isCustomer) return t('contacts.roleCustomer');
    return t('contacts.roleSupplier');
  };

  const columns: Array<DataTableColumn<Contact>> = [
    {
      key: 'code',
      header: t('contacts.code'),
      sortValue: (r) => r.code,
      render: (r) => <bdi className="num-ltr font-medium text-navy">{r.code}</bdi>,
    },
    {
      key: 'name',
      header: t('contacts.name'),
      sortValue: (r) => (isUrdu ? r.nameUr || r.name : r.name),
      render: (r) => {
        const display = isUrdu ? r.nameUr || r.name : r.name;
        return (
          <div className="min-w-0">
            <bdi dir="auto" className="font-medium text-ink">
              {display}
            </bdi>
            {r.nameUr && !isUrdu ? (
              <div className="text-[11px] text-muted">
                <bdi dir="rtl">{r.nameUr}</bdi>
              </div>
            ) : null}
          </div>
        );
      },
    },
    {
      key: 'address',
      header: t('contacts.address'),
      render: (r) => <bdi dir="auto">{r.address || '—'}</bdi>,
    },
    {
      key: 'phone',
      header: t('contacts.phone'),
      render: (r) => <bdi className="num-ltr">{r.phone || '—'}</bdi>,
    },
    {
      key: 'email',
      header: t('contacts.email'),
      render: (r) => <bdi dir="ltr">{r.email || '—'}</bdi>,
    },
    {
      key: 'role',
      header: t('contacts.role'),
      render: (r) => (
        <Badge variant={r.isCustomer && r.isSupplier ? 'default' : 'void'}>
          {roleLabel(r)}
        </Badge>
      ),
    },
    {
      key: 'status',
      header: t('master.status'),
      render: (r) => (
        <Badge variant={r.active ? 'paid' : 'void'}>
          {r.active ? t('master.active') : t('master.inactive')}
        </Badge>
      ),
    },
    {
      key: 'receivable',
      header: 'Receivable',
      render: (r) => {
        const bal = balancesById[r.id];
        return <bdi dir="ltr" className="num">{formatPaisa(bal?.receivablePaisa ?? 0)}</bdi>;
      },
    },
    {
      key: 'payable',
      header: 'Payable',
      render: (r) => {
        const bal = balancesById[r.id];
        return <bdi dir="ltr" className="num">{formatPaisa(bal?.payablePaisa ?? 0)}</bdi>;
      },
    },
    {
      key: 'outstanding',
      header: 'Outstanding',
      render: (r) => {
        const bal = balancesById[r.id];
        const net = (bal?.receivablePaisa ?? 0) - (bal?.payablePaisa ?? 0);
        const label = net > 0 ? 'Receivable' : net < 0 ? 'Payable' : 'Balanced';
        return (
          <span className={net > 0 ? 'font-semibold text-emerald-700' : net < 0 ? 'font-semibold text-danger' : 'text-muted'}>
            <bdi dir="ltr" className="num">{formatPaisa(Math.abs(net))}</bdi>{' '}
            <span className="text-[11px] font-normal">{label}</span>
          </span>
        );
      },
    },
    {
      key: 'actions',
      header: t('common.actions'),
      render: (r) => (
        <div className="flex flex-nowrap items-center gap-1.5">
          <Button size="sm" onClick={() => setEditingContact(r)}>
            {t('master.edit')}
          </Button>
          <Button
            size="sm"
            onClick={() => navigate(`${LEDGER_PATH_BY_VIEW[roleView]}?contactId=${encodeURIComponent(r.id)}`)}
          >
            {t('master.ledger')}
          </Button>
          <Button size="sm" onClick={() => void handleToggleActive(r)}>
            {r.active ? t('master.deactivate') : t('master.activate')}
          </Button>
          {!r.hasActivity ? (
            <Button size="sm" variant="danger" onClick={() => setDeleteTarget(r)}>
              {t('master.delete')}
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader title={t(TITLE_KEY_BY_VIEW[roleView])} subtitle={t('navGroups.master')} />

      <Panel title={t(PROFILE_KEY_BY_VIEW[roleView])} padded>
        <form onSubmit={handleSubmit(submitSave)} className="mx-auto max-w-[1060px]" noValidate>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <FormField label={t('contacts.code')} htmlFor="contact-code">
              <Input id="contact-code" value={previewCode} readOnly forceLtr />
            </FormField>

            <FormField
              label={t('contacts.name')}
              htmlFor="contact-name"
              required
              error={errors.name?.message ? t(errors.name.message) : undefined}
            >
              <Input id="contact-name" {...register('name')} />
            </FormField>

            <FormField
              label={t('contacts.nameUr')}
              htmlFor="contact-name-ur"
              error={errors.nameUr?.message ? t(errors.nameUr.message) : undefined}
            >
              <Input id="contact-name-ur" dir="rtl" {...register('nameUr')} />
            </FormField>

            <FormField
              label={t('contacts.phone')}
              htmlFor="contact-phone"
              error={errors.phone?.message ? t(errors.phone.message) : undefined}
            >
              <Input
                id="contact-phone"
                type="tel"
                placeholder="0300 0000000"
                {...register('phone')}
              />
            </FormField>

            <FormField
              label={t('contacts.address')}
              htmlFor="contact-address"
              error={errors.address?.message ? t(errors.address.message) : undefined}
            >
              <Input id="contact-address" {...register('address')} />
            </FormField>

            <FormField
              label={t('contacts.email')}
              htmlFor="contact-email"
              error={errors.email?.message ? t(errors.email.message) : undefined}
            >
              <Input id="contact-email" type="email" {...register('email')} />
            </FormField>

            {roleView === 'supplier' || roleView === 'party' ? (
              <>
                <FormField label="Account Name" htmlFor="contact-account-name">
                  <Input id="contact-account-name" placeholder="e.g. Meezan Bank" {...register('accountName')} />
                </FormField>
                <FormField label="Account Title" htmlFor="contact-account-title">
                  <Input id="contact-account-title" placeholder="e.g. Ahmed Traders" {...register('accountTitle')} />
                </FormField>
                <FormField label="IBAN Number" htmlFor="contact-iban-number">
                  <Input id="contact-iban-number" placeholder="e.g. PK36MEZN0002..." {...register('ibanNumber')} />
                </FormField>
                <FormField label="Account No" htmlFor="contact-account-no">
                  <Input id="contact-account-no" placeholder="e.g. 0201010456789" {...register('accountNo')} />
                </FormField>
              </>
            ) : null}
          </div>

          {submitError ? (
            <div role="alert" className="mt-3 text-[12px] font-medium text-danger">
              {submitError}
            </div>
          ) : null}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              onClick={() => {
                setEditingContact(null);
                setSubmitError('');
              }}
            >
              {t('master.addNew')}
            </Button>
            <Button type="submit" variant="primary" disabled={isSubmitting}>
              {t('common.save')}
            </Button>
            <Button
              type="button"
              onClick={() => {
                setEditingContact(null);
                setSubmitError('');
              }}
            >
              {t('common.cancel')}
            </Button>
          </div>
        </form>
      </Panel>

      <Panel title={t(TITLE_KEY_BY_VIEW[roleView])}>
        <DataTable
          columns={columns}
          rows={filteredContacts}
          getRowKey={(r) => r.id}
          emptyText={t('common.noRecords')}
          toolbar={
            <div className="flex w-full flex-wrap items-end gap-3">
              <FormField label={t('common.search')} className="w-full min-w-[200px] sm:w-[280px]">
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t('common.searchPlaceholder')}
                />
              </FormField>
              <FormField label={t('master.status')} className="min-w-[150px]">
                <Select
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as 'active' | 'all' | 'inactive')
                  }
                >
                  <option value="active">{t('master.active')}</option>
                  <option value="all">{t('master.allStatuses')}</option>
                  <option value="inactive">{t('master.inactive')}</option>
                </Select>
              </FormField>
            </div>
          }
        />
      </Panel>

      <ConfirmDialog
        open={Boolean(dualRolePrompt)}
        onOpenChange={(open) => {
          if (!open) setDualRolePrompt(null);
        }}
        title={t('contacts.dualRoleTitle')}
        description={
          dualRolePrompt
            ? t('contacts.dualRoleConfirm', { name: dualRolePrompt.existing.name })
            : ''
        }
        confirmLabel={t('contacts.dualRoleButton')}
        cancelLabel={t('common.cancel')}
        onConfirm={confirmDualRoleUpgrade}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={t('master.confirmDeleteTitle')}
        description={t('master.confirmDeleteDesc')}
        confirmLabel={t('master.delete')}
        cancelLabel={t('common.cancel')}
        variant="danger"
        onConfirm={handleDeleteConfirm}
      />
    </div>
  );
}

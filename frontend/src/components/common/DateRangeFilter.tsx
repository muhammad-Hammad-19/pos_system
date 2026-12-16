import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface DateRangeFilterProps {
  from: string;
  to: string;
  search: string;
  onFromChange: (value: string) => void;
  onToChange: (value: string) => void;
  onSearchChange: (value: string) => void;
  onToday: () => void;
  onReset: () => void;
  asOfOnly?: boolean;
  extraControls?: React.ReactNode;
}

export function DateRangeFilter({
  from,
  to,
  search,
  onFromChange,
  onToChange,
  onSearchChange,
  onToday,
  onReset,
  asOfOnly = false,
  extraControls,
}: DateRangeFilterProps) {
  const { t } = useTranslation();

  return (
    <div className="flex w-full flex-wrap items-end gap-4">
      {extraControls}
      {!asOfOnly ? (
        <div className="grid min-w-[150px] gap-1.5">
          <Label>{t('common.from')}</Label>
          <Input type="date" value={from} onChange={(e) => onFromChange(e.target.value)} />
        </div>
      ) : null}
      <div className="grid min-w-[150px] gap-1.5">
        <Label>{t('common.to')}</Label>
        <Input type="date" value={to} onChange={(e) => onToChange(e.target.value)} />
      </div>
      <div className="grid w-full min-w-[200px] sm:w-[250px] gap-1.5">
        <Label>{t('common.search')}</Label>
        <Input
          type="text"
          value={search}
          placeholder={t('common.searchPlaceholder')}
          onChange={(e) => onSearchChange(e.target.value)}
        />
      </div>
      <div className="flex items-center gap-2">
        <Button type="button" onClick={onToday}>
          {t('common.today')}
        </Button>
        <Button type="button" onClick={onReset}>
          {t('common.resetFilters')}
        </Button>
      </div>
    </div>
  );
}

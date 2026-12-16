import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { ALL_UNITS, UOM_GROUPS, type UnitSelectionMode } from '@shared/index';
import { useAppStore } from '@/store/useAppStore';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { Button } from '@/components/ui/button';

export function UnitsPage() {
  const { t } = useTranslation();
  const unitSettings = useAppStore((s) => s.unitSettings);
  const saveUnitSettings = useAppStore((s) => s.saveUnitSettings);
  const showToast = useAppStore((s) => s.showToast);

  const [mode, setMode] = React.useState<UnitSelectionMode>(unitSettings?.mode ?? 'all');
  const [selectedUnits, setSelectedUnits] = React.useState<string[]>(
    unitSettings?.enabledUnits ?? ALL_UNITS,
  );
  const [error, setError] = React.useState('');
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (unitSettings) {
      setMode(unitSettings.mode);
      setSelectedUnits(
        unitSettings.mode === 'all' ? ALL_UNITS : unitSettings.enabledUnits,
      );
    }
  }, [unitSettings]);

  const handleModeChange = (nextMode: UnitSelectionMode) => {
    setError('');
    setMode(nextMode);
    if (nextMode === 'all') {
      setSelectedUnits(ALL_UNITS);
    }
  };

  const toggleUnit = (unitName: string) => {
    if (mode === 'all') return;
    setError('');
    setSelectedUnits((prev) =>
      prev.includes(unitName) ? prev.filter((u) => u !== unitName) : [...prev, unitName],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const res = await saveUnitSettings({
        mode,
        enabledUnits: mode === 'all' ? ALL_UNITS : selectedUnits,
      });
      if (!res.ok) {
        setError(t(res.message));
        return;
      }
      showToast(t('units.saved'), 'success');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader title={t('units.title')} subtitle={t('units.subtitle')} />

      <Panel title={t('units.panelTitle')} padded>
        <form onSubmit={handleSubmit} className="max-w-[1100px]">
          <div className="mb-3 flex flex-wrap gap-5">
            <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-medium text-ink">
              <input
                type="radio"
                name="unitMode"
                value="all"
                checked={mode === 'all'}
                onChange={() => handleModeChange('all')}
                className="h-4 w-4 accent-brand"
              />
              <span>{t('units.allUnits')}</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-medium text-ink">
              <input
                type="radio"
                name="unitMode"
                value="selected"
                checked={mode === 'selected'}
                onChange={() => handleModeChange('selected')}
                className="h-4 w-4 accent-brand"
              />
              <span>{t('units.selectedOnly')}</span>
            </label>
          </div>

          <p className="text-[12.5px] text-muted">{t('units.helperText')}</p>

          <div className="my-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {UOM_GROUPS.map((group) => (
              <section
                key={group.category}
                className="flex flex-col gap-2 rounded-[8px] border border-line bg-surface p-3"
              >
                <h3 className="text-[14px] font-semibold text-navy">
                  {t(`units.categories.${group.category}`)}
                </h3>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                  {group.units.map((u) => {
                    const checked = mode === 'all' || selectedUnits.includes(u.name);
                    return (
                      <label
                        key={u.name}
                        className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-ink"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={mode === 'all'}
                          onChange={() => toggleUnit(u.name)}
                          className="h-4 w-4 accent-brand disabled:opacity-60"
                        />
                        <span>{t(`units.names.${u.name}`, { defaultValue: u.name })}</span>
                      </label>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>

          <div className="mb-4 border-s-[3px] border-[#7098c1] bg-[#f0f5fa] px-3.5 py-2.5 text-[12px] leading-relaxed text-[#445d79]">
            {t('units.callout')}
          </div>

          {error ? (
            <div role="alert" className="mb-3 text-[12px] font-medium text-danger">
              {error}
            </div>
          ) : null}

          <Button type="submit" variant="primary" disabled={saving}>
            {t('units.saveUnits')}
          </Button>
        </form>
      </Panel>
    </div>
  );
}

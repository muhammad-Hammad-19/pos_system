import * as React from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { ChevronDown, Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface ComboboxOption {
  value: string;
  label: string;
  code?: string;
  meta?: string;
  badge?: string;
  badgeVariant?: 'brand' | 'muted' | 'warn';
}

export interface SearchComboboxProps {
  options: ComboboxOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  emptyText?: string;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}

function filterComboboxOptions(options: ComboboxOption[], query: string): ComboboxOption[] {
  const q = query.trim().toLowerCase();
  if (!q) return options;
  return options.filter(
    (o) =>
      o.label.toLowerCase().includes(q) ||
      (o.code && o.code.toLowerCase().includes(q)) ||
      (o.meta && o.meta.toLowerCase().includes(q)) ||
      (o.badge && o.badge.toLowerCase().includes(q)),
  );
}

/**
 * Viewport-aware, portal-rendered searchable combobox matching PRD/TRD dropdown rules:
 * anchored to input width, keyboard navigable (ArrowUp/ArrowDown/Enter/Escape), no scroll-container clipping.
 */
export function SearchCombobox({
  options,
  value,
  onChange,
  placeholder = 'Select...',
  emptyText = 'No matching records',
  disabled = false,
  className,
  ariaLabel,
}: SearchComboboxProps) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [highlightIndex, setHighlightIndex] = React.useState(0);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const [triggerWidth, setTriggerWidth] = React.useState<number>(280);

  const selectedOption = React.useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value],
  );

  const filtered = React.useMemo(
    () => filterComboboxOptions(options, query),
    [options, query],
  );

  React.useEffect(() => {
    setHighlightIndex(0);
  }, [query, open]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen && triggerRef.current) {
      setTriggerWidth(Math.max(triggerRef.current.getBoundingClientRect().width, 240));
    }
    setOpen(nextOpen);
    if (!nextOpen) {
      setQuery('');
    }
  };

  const selectOption = (opt: ComboboxOption) => {
    onChange(opt.value);
    setOpen(false);
    setQuery('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIndex((i) => Math.min(filtered.length - 1, i + 1));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIndex((i) => Math.max(0, i - 1));
      return;
    }
    if (e.key === 'Enter' && filtered[highlightIndex]) {
      e.preventDefault();
      selectOption(filtered[highlightIndex]);
    }
  };

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      <PopoverPrimitive.Trigger asChild>
        <button
          ref={triggerRef}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn(
            'flex h-10 min-h-[40px] w-full items-center justify-between gap-2 rounded-[6px] border border-line bg-surface px-3 py-1.5 text-start text-[13px] text-ink outline-none focus:border-brand focus:ring-2 focus:ring-[#B33132]/15 disabled:cursor-not-allowed disabled:bg-canvas disabled:text-muted',
            className,
          )}
        >
          <span className={cn('truncate', !selectedOption && 'text-muted')}>
            {selectedOption ? (
              <bdi dir="auto">
                {selectedOption.code ? `${selectedOption.code} · ${selectedOption.label}` : selectedOption.label}
              </bdi>
            ) : (
              placeholder
            )}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted" />
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          style={{ width: triggerWidth, maxWidth: 'calc(100vw - 16px)' }}
          className="z-50 overflow-hidden rounded-[6px] border border-brand-border bg-surface shadow-[0_6px_18px_rgba(137,36,38,0.14)]"
        >
          <div className="flex items-center gap-2 border-b border-line bg-brand-tint px-2.5 py-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-muted" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={placeholder}
              className="w-full bg-transparent text-[12.5px] text-ink outline-none placeholder:text-muted"
            />
          </div>
          <div role="listbox" className="thin-scroll max-h-[240px] overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center text-[12px] text-muted">{emptyText}</div>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === highlightIndex;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => selectOption(opt)}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 border-b border-line-soft px-3 py-2 text-start text-[12.5px] last:border-b-0',
                      isHighlighted || isSelected ? 'bg-brand-soft text-[#731E20]' : 'bg-surface text-ink hover:bg-brand-tint',
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {opt.code ? (
                        <bdi className="num-ltr shrink-0 text-[11.5px] font-medium text-brand">
                          {opt.code}
                        </bdi>
                      ) : null}
                      <bdi dir="auto" className="truncate">
                        {opt.label}
                      </bdi>
                    </span>
                    {opt.meta ? <span className="shrink-0 text-[11px] text-muted">{opt.meta}</span> : null}
                  </button>
                );
              })
            )}
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

export interface SearchInputComboboxProps {
  options: ComboboxOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  emptyText?: string;
  customHintText?: (query: string) => string;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  clearLabel?: string;
  toggleLabel?: string;
  activeBadge?: string;
  selectOnAutoFocus?: boolean;
  forceLtr?: boolean;
  id?: string;
}

/**
 * Editable searchable combobox supporting both dynamic selection from existing records
 * and manual text entry for new references without portal overflow clipping.
 */
export function SearchInputCombobox({
  options,
  value,
  onChange,
  placeholder = 'Select or type...',
  emptyText = 'No matching records',
  customHintText,
  disabled = false,
  invalid = false,
  className,
  ariaLabel,
  ariaDescribedBy,
  clearLabel = 'Clear',
  toggleLabel = 'Toggle options',
  activeBadge,
  selectOnAutoFocus = false,
  forceLtr = false,
  id,
}: SearchInputComboboxProps) {
  const [open, setOpen] = React.useState(false);
  const [filterActive, setFilterActive] = React.useState(false);
  const [highlightIndex, setHighlightIndex] = React.useState(-1);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [triggerWidth, setTriggerWidth] = React.useState<number>(280);
  const listboxId = React.useId();

  const filtered = React.useMemo(
    () => (filterActive ? filterComboboxOptions(options, value) : options),
    [filterActive, options, value],
  );

  const trimmedValue = value.trim();
  const hasExactMatch = React.useMemo(
    () => options.some((opt) => opt.value.trim().toLowerCase() === trimmedValue.toLowerCase()),
    [options, trimmedValue],
  );

  React.useEffect(() => {
    setHighlightIndex(-1);
  }, [value, open, options]);

  const measureAndOpen = (withFilter: boolean) => {
    if (disabled) return;
    if (containerRef.current) {
      setTriggerWidth(Math.max(containerRef.current.getBoundingClientRect().width, 320));
    }
    setFilterActive(withFilter);
    setOpen(true);
  };

  const selectOption = (opt: ComboboxOption) => {
    onChange(opt.value);
    setFilterActive(false);
    setOpen(false);
    setHighlightIndex(-1);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen && containerRef.current) {
      setTriggerWidth(Math.max(containerRef.current.getBoundingClientRect().width, 320));
    }
    setOpen(nextOpen);
    if (!nextOpen) {
      setFilterActive(false);
      setHighlightIndex(-1);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        setOpen(false);
        setFilterActive(false);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        measureAndOpen(false);
        setHighlightIndex(options.length > 0 ? 0 : -1);
      } else if (filtered.length > 0) {
        setHighlightIndex((i) => Math.min(filtered.length - 1, i + 1));
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (open) {
        setHighlightIndex((i) => Math.max(-1, i - 1));
      }
      return;
    }
    if (e.key === 'Enter' && open) {
      e.preventDefault();
      if (highlightIndex >= 0 && filtered[highlightIndex]) {
        selectOption(filtered[highlightIndex]);
      } else {
        setOpen(false);
        setFilterActive(false);
      }
    }
  };

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      <PopoverPrimitive.Anchor asChild>
        <div
          ref={containerRef}
          className={cn(
            'flex h-10 min-h-[40px] w-full items-center rounded-[6px] border bg-surface text-ink transition-shadow focus-within:border-brand focus-within:ring-2 focus-within:ring-[#B33132]/15',
            invalid
              ? 'border-danger ring-1 ring-danger/40 focus-within:border-danger focus-within:ring-danger/30'
              : 'border-line',
            disabled && 'cursor-not-allowed bg-canvas text-muted',
            className,
          )}
        >
          <input
            ref={inputRef}
            id={id}
            size={1}
            type="text"
            role="combobox"
            dir={forceLtr ? 'ltr' : 'auto'}
            data-ltr={forceLtr ? 'true' : undefined}
            aria-expanded={open}
            aria-autocomplete="list"
            aria-controls={open ? listboxId : undefined}
            aria-label={ariaLabel}
            aria-invalid={invalid}
            aria-describedby={ariaDescribedBy}
            disabled={disabled}
            value={value}
            placeholder={placeholder}
            onFocus={(e) => {
              if (selectOnAutoFocus && e.currentTarget.value) {
                e.currentTarget.select();
              }
              if (!open) measureAndOpen(false);
            }}
            onClick={() => {
              if (!open) measureAndOpen(false);
            }}
            onChange={(e) => {
              onChange(e.target.value);
              if (!open) {
                measureAndOpen(true);
              } else {
                setFilterActive(true);
              }
            }}
            onKeyDown={handleKeyDown}
            className="h-full w-0 min-w-0 flex-1 bg-transparent ps-2.5 pe-1 py-2 text-[13px] text-ink outline-none placeholder:text-muted/80 disabled:cursor-not-allowed disabled:text-muted"
          />
          {activeBadge && !invalid ? (
            <span className="me-1 shrink-0 rounded-[4px] bg-brand-soft px-1.5 py-0.5 text-[10px] font-semibold text-brand">
              {activeBadge}
            </span>
          ) : null}
          {value && !disabled ? (
            <button
              type="button"
              tabIndex={-1}
              aria-label={clearLabel}
              onClick={() => {
                onChange('');
                setHighlightIndex(-1);
                measureAndOpen(false);
                inputRef.current?.focus();
              }}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] text-muted hover:bg-brand-tint hover:text-ink"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            aria-label={toggleLabel}
            onClick={() => {
              if (open) {
                setOpen(false);
                setFilterActive(false);
              } else {
                measureAndOpen(false);
                inputRef.current?.focus();
              }
            }}
            className="me-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] text-muted hover:bg-brand-tint hover:text-ink disabled:pointer-events-none"
          >
            <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} />
          </button>
        </div>
      </PopoverPrimitive.Anchor>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="end"
          sideOffset={4}
          collisionPadding={12}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => {
            if (containerRef.current?.contains(e.target as Node)) {
              e.preventDefault();
            }
          }}
          style={{ width: triggerWidth, maxWidth: 'calc(100vw - 24px)' }}
          className="z-50 overflow-hidden rounded-[6px] border border-brand-border bg-surface shadow-[0_6px_18px_rgba(137,36,38,0.14)]"
        >
          <div id={listboxId} role="listbox" className="thin-scroll max-h-[240px] overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="px-3 py-3 text-center text-[12px] text-muted">{emptyText}</div>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected =
                  opt.value.trim().toLowerCase() === trimmedValue.toLowerCase() &&
                  trimmedValue.length > 0;
                const isHighlighted = idx === highlightIndex;
                return (
                  <button
                    key={`${opt.code ?? ''}-${opt.value}-${idx}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => selectOption(opt)}
                    className={cn(
                      'flex w-full flex-col gap-0.5 border-b border-line-soft px-3 py-2 text-start text-[12.5px] last:border-b-0',
                      isHighlighted || isSelected
                        ? 'bg-brand-soft text-[#731E20]'
                        : 'bg-surface text-ink hover:bg-brand-tint',
                    )}
                  >
                    <span className="flex w-full items-center justify-between gap-2">
                      <bdi dir="ltr" className="num-ltr whitespace-nowrap font-semibold text-ink">
                        {opt.label}
                      </bdi>
                      {opt.code ? (
                        <bdi dir="auto" className="whitespace-nowrap text-[11.5px] font-medium text-brand">
                          {opt.code}
                        </bdi>
                      ) : null}
                    </span>
                    {opt.badge || opt.meta ? (
                      <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                        {opt.badge ? (
                          <span
                            className={cn(
                              'shrink-0 whitespace-nowrap rounded-[4px] px-1.5 py-0.5 text-[10px] font-semibold',
                              opt.badgeVariant === 'brand'
                                ? 'bg-brand text-white'
                                : opt.badgeVariant === 'warn'
                                  ? 'border border-amber-300 bg-amber-50 text-amber-800'
                                  : 'border border-line bg-canvas text-muted',
                            )}
                          >
                            {opt.badge}
                          </span>
                        ) : null}
                        {opt.meta ? <bdi dir="auto">{opt.meta}</bdi> : null}
                      </span>
                    ) : null}
                  </button>
                );
              })
            )}
            {trimmedValue && !hasExactMatch && customHintText ? (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setFilterActive(false);
                }}
                className="flex w-full items-center gap-2 border-t border-line bg-brand-tint px-3 py-2 text-start text-[12px] font-medium text-brand hover:bg-brand-soft"
              >
                <bdi dir="auto">{customHintText(trimmedValue)}</bdi>
              </button>
            ) : null}
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

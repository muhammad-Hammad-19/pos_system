import * as React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface EditableGridColumn<T> {
  key: string;
  header: string;
  width?: string;
  align?: 'start' | 'end';
  renderCell: (row: T, index: number) => React.ReactNode;
  footer?: React.ReactNode;
}

export interface EditableGridProps<T> {
  columns: Array<EditableGridColumn<T>>;
  rows: T[];
  getRowKey: (row: T, index: number) => string;
  onAddRow?: () => void;
  onRemoveRow?: (index: number) => void;
  addRowLabel?: string;
  removeRowLabel?: string;
  minHeightClass?: string;
  tableMinWidthClass?: string;
  className?: string;
}

/**
 * Reusable editable transaction grid matching V34 pale-blue sticky header and compact cell geometry.
 * Used as foundation for F2–F5 purchase, sales, payment, and voucher entry grids.
 */
export function EditableGrid<T>({
  columns,
  rows,
  getRowKey,
  onAddRow,
  onRemoveRow,
  addRowLabel = '+ Add row',
  removeRowLabel = 'Remove row',
  minHeightClass = 'min-h-[220px] max-h-[48vh]',
  tableMinWidthClass = 'min-w-[650px]',
  className,
}: EditableGridProps<T>) {
  const showFooter = columns.some((c) => c.footer !== undefined);

  return (
    <div className={cn('erp-grid-compact overflow-hidden rounded-[6px] border border-line bg-surface', className)}>
      <div className={cn('thin-scroll overflow-auto', minHeightClass)}>
        <table className={cn('w-full table-fixed border-collapse', tableMinWidthClass)}>
          <thead>
            <tr>
              {columns.map((col) => (
                <th
                  key={col.key}
                  style={col.width ? { width: col.width } : undefined}
                  className={cn(
                    'sticky top-0 z-10 border-b border-line border-e border-e-line-soft bg-table-head px-2 py-2 text-[12px] font-semibold text-table-head-text last:border-e-0',
                    col.align === 'end' ? 'text-end' : 'text-start',
                  )}
                >
                  {col.header}
                </th>
              ))}
              {onRemoveRow ? (
                <th className="sticky top-0 z-10 w-[44px] border-b border-line bg-table-head px-1.5 py-2 text-center text-[12px] font-semibold text-table-head-text" />
              ) : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) => (
              <tr
                key={getRowKey(row, idx)}
                className="border-b border-line-soft even:bg-row-alt last:border-b-0"
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={cn(
                      'border-e border-e-line-soft px-2 py-1.5 align-middle text-[12px] last:border-e-0',
                      col.align === 'end' ? 'num text-end' : 'text-start',
                    )}
                  >
                    {col.renderCell(row, idx)}
                  </td>
                ))}
                {onRemoveRow ? (
                  <td className="px-1.5 py-1.5 text-center align-middle">
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      aria-label={removeRowLabel}
                      onClick={() => onRemoveRow(idx)}
                      className="h-7 w-7 px-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
          {showFooter ? (
            <tfoot>
              <tr className="border-t border-line bg-row-total">
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={cn(
                      'px-2 py-2 text-[12.5px] font-semibold text-ink',
                      col.align === 'end' ? 'num text-end' : 'text-start',
                    )}
                  >
                    {col.footer ?? ''}
                  </td>
                ))}
                {onRemoveRow ? <td /> : null}
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      {onAddRow ? (
        <div className="border-t border-line bg-brand-tint px-2.5 py-2">
          <Button type="button" variant="default" size="sm" onClick={onAddRow}>
            <Plus className="h-3.5 w-3.5" />
            <span>{addRowLabel.replace(/^\+\s*/, '')}</span>
          </Button>
        </div>
      ) : null}
    </div>
  );
}

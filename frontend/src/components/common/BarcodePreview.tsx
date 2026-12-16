import * as React from 'react';
import JsBarcode from 'jsbarcode';

export interface BarcodePreviewProps {
  value: string;
  className?: string;
}

/**
 * Generates an internal Code 128 barcode SVG offline using JsBarcode.
 */
export function BarcodePreview({ value, className }: BarcodePreviewProps) {
  const svgRef = React.useRef<SVGSVGElement>(null);
  const [failed, setFailed] = React.useState(false);

  const trimmed = value.trim();

  React.useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    if (!trimmed) {
      svg.replaceChildren();
      setFailed(false);
      return;
    }

    try {
      JsBarcode(svg, trimmed, {
        format: 'CODE128',
        width: 1.7,
        height: 40,
        displayValue: true,
        fontSize: 11,
        font: 'Inter, Arial, sans-serif',
        margin: 4,
        background: '#ffffff',
        lineColor: '#111827',
      });
      setFailed(false);
    } catch {
      svg.replaceChildren();
      setFailed(true);
    }
  }, [trimmed]);

  if (!trimmed) {
    return <span className="text-[11.5px] text-muted">—</span>;
  }

  if (failed) {
    return (
      <span className="text-[11.5px] text-danger">
        Code 128 supports standard ASCII characters.
      </span>
    );
  }

  return (
    <div dir="ltr" className={className}>
      <svg
        ref={svgRef}
        role="img"
        aria-label={trimmed}
        className="block max-h-[62px] max-w-[220px]"
      />
    </div>
  );
}

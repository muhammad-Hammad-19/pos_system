import * as React from 'react';
import { ImageOff, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { getElectronDesktop } from '@/lib/desktopBridge';
import { processUploadedImage } from '@/lib/image';

export interface ImageUploadBoxProps {
  label: string;
  value: string;
  onChange: (dataUrl: string) => void;
  emptyLabel?: string;
}

export function ImageUploadBox({
  label,
  value,
  onChange,
  emptyLabel,
}: ImageUploadBoxProps) {
  const { t } = useTranslation();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [error, setError] = React.useState('');

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setError('');
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await processUploadedImage(file);
      onChange(dataUrl);
    } catch (err) {
      const key = err instanceof Error ? err.message : 'company.invalidLogoError';
      setError(t(key));
    } finally {
      e.target.value = '';
    }
  };

  const handleRemove = () => {
    setError('');
    onChange('');
    if (inputRef.current) inputRef.current.value = '';
  };

  return (
    <div className="grid gap-2">
      <span className="text-[12.5px] font-medium text-ink">{label}</span>
      <div className="flex min-h-[132px] items-center justify-center rounded-[7px] border border-line bg-brand-tint p-3">
        {value ? (
          <img
            src={value}
            alt={label}
            className="erp-logo-unframed max-h-[104px] max-w-[180px]"
          />
        ) : (
          <div className="flex flex-col items-center gap-1.5 text-center text-[12px] text-muted">
            <ImageOff className="h-5 w-5" />
            <span>{emptyLabel ?? t('master.noPicture')}</span>
          </div>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={handleFileChange}
        className="sr-only"
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          onClick={async () => {
            const desktop = getElectronDesktop();
            if (desktop) {
              setError('');
              try {
                const picked = await desktop.openImageFile();
                if (!picked.canceled && picked.dataUrl) {
                  onChange(picked.dataUrl);
                }
              } catch (err) {
                setError(err instanceof Error ? err.message : t('company.invalidLogoError'));
              }
              return;
            }
            inputRef.current?.click();
          }}
          className="flex-1"
        >
          <Upload className="h-3.5 w-3.5" />
          <span>{t('master.uploadPicture')}</span>
        </Button>
        {value ? (
          <Button type="button" size="sm" variant="danger" onClick={handleRemove}>
            {t('master.removePicture')}
          </Button>
        ) : null}
      </div>
      {error ? (
        <span role="alert" className="text-[12px] text-danger">
          {error}
        </span>
      ) : null}
    </div>
  );
}

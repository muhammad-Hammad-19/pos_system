import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { Button } from '@/components/ui/button';

export function NotFoundPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return (
    <div>
      <PageHeader title={t('common.notFoundTitle')} subtitle={t('app.workspace')} />
      <Panel title={t('common.notFoundTitle')} padded>
        <div className="flex max-w-[540px] items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-danger" />
          <div className="space-y-3">
            <p className="text-[13px] text-ink">{t('common.notFoundDesc')}</p>
            <Button variant="primary" onClick={() => navigate('/')}>
              {t('pending.backHome')}
            </Button>
          </div>
        </div>
      </Panel>
    </div>
  );
}

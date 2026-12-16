import { useTranslation } from 'react-i18next';
import { Phone } from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { Panel } from '@/components/common/Panel';
import { Badge } from '@/components/ui/badge';

export function AboutPage() {
  const { t } = useTranslation();

  return (
    <div>
      <PageHeader title={t('about.title')} subtitle={t('about.subtitle')} />

      <Panel title={t('about.panelTitle')} padded>
        <div className="grid max-w-[780px] gap-5">
          <div className="space-y-2">
            <Badge variant="default">{t('about.edition')}</Badge>
            <p className="text-[13px] leading-relaxed text-ink">{t('about.description')}</p>
          </div>

          <section className="space-y-1.5 rounded-[7px] border border-line bg-canvas p-4">
            <h3 className="text-[14px] font-semibold text-navy">{t('about.companyHeading')}</h3>
            <p className="text-[13px] leading-relaxed text-ink">{t('about.companyDescription')}</p>
          </section>

          <section className="space-y-2 rounded-[7px] border border-line bg-canvas p-4">
            <h3 className="text-[14px] font-semibold text-navy">{t('about.contactHeading')}</h3>
            <p className="text-[13px] leading-relaxed text-ink">{t('about.contactDescription')}</p>
            <div className="inline-flex items-center gap-2 font-semibold text-brand">
              <Phone className="h-4 w-4" />
              <bdi dir="ltr">{t('about.contactPhone')}</bdi>
            </div>
          </section>
        </div>
      </Panel>
    </div>
  );
}

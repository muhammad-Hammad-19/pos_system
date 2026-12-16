import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '@/locales/en.json';
import ur from '@/locales/ur.json';
import type { AppLanguage } from '@shared/index';

export const resources = {
  en: { translation: en },
  ur: { translation: ur },
} as const;

if (!i18n.isInitialized) {
  void i18n.use(initReactI18next).init({
    resources,
    lng: 'en',
    fallbackLng: 'en',
    interpolation: {
      escapeValue: false,
    },
  });
}

export function applyDocumentLanguage(language: AppLanguage): void {
  document.documentElement.lang = language === 'ur' ? 'ur' : 'en';
  document.documentElement.dir = language === 'ur' ? 'rtl' : 'ltr';
  if (i18n.language !== language) {
    void i18n.changeLanguage(language);
  }
}

export default i18n;

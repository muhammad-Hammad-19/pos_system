import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { DEFAULT_TIMEZONE, RECOMMENDED_TIMEZONES, isValidIanaTimezone } from '@shared/index';

dayjs.extend(utc);
dayjs.extend(timezone);

export function resolveTimezone(tz?: string): string {
  if (tz && isValidIanaTimezone(tz)) {
    return tz;
  }
  return DEFAULT_TIMEZONE;
}

export function formatBusinessDate(businessDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) return businessDate;
  return dayjs(`${businessDate}T00:00:00Z`).utc().format('DD MMM YYYY');
}

export function formatLocalDateTime(tz: string, date: Date = new Date()): string {
  const safeTz = resolveTimezone(tz);
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: safeTz,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(date);
  } catch {
    return dayjs(date).format('DD MMM YYYY, hh:mm A');
  }
}

export function getLocalIsoDate(tz?: string, date: Date = new Date()): string {
  const safeTz = resolveTimezone(tz);
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: safeTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return dayjs(date).format('YYYY-MM-DD');
  }
}

export function getTimezoneOptions(currentZone?: string): Array<{ value: string; label: string }> {
  const intlWithSupported = Intl as typeof Intl & {
    supportedValuesOf?: (key: 'timeZone') => string[];
  };
  const supported =
    typeof intlWithSupported.supportedValuesOf === 'function'
      ? intlWithSupported.supportedValuesOf('timeZone')
      : [];
  const zones = Array.from(
    new Set([
      ...RECOMMENDED_TIMEZONES,
      ...(currentZone && isValidIanaTimezone(currentZone) ? [currentZone] : []),
      ...supported,
    ]),
  );

  return zones.map((zone) => {
    let offset = '';
    try {
      offset =
        new Intl.DateTimeFormat('en', {
          timeZone: zone,
          timeZoneName: 'shortOffset',
        })
          .formatToParts()
          .find((part) => part.type === 'timeZoneName')?.value ?? '';
    } catch {
      offset = '';
    }
    return {
      value: zone,
      label: offset ? `${zone.replaceAll('_', ' ')} (${offset})` : zone.replaceAll('_', ' '),
    };
  });
}

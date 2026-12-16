export interface FontAvailabilityReport {
  interAvailable: boolean;
  jameelNooriAvailable: boolean;
  checkedAt: string;
}

/**
 * Checks whether local Inter and Jameel Noori Nastaleeq fonts are available in the browser.
 * Never substitutes another Urdu font; reports unavailability explicitly as required by TRD/AGENTS.
 */
export async function checkLocalFontAvailability(): Promise<FontAvailabilityReport> {
  if (typeof document === 'undefined' || !('fonts' in document)) {
    return {
      interAvailable: false,
      jameelNooriAvailable: false,
      checkedAt: new Date().toISOString(),
    };
  }

  try {
    await document.fonts.ready;
  } catch {
    // Continue to font checks
  }

  let interAvailable = false;
  let jameelNooriAvailable = false;

  try {
    interAvailable = document.fonts.check('13px "Inter"');
    jameelNooriAvailable =
      document.fonts.check('14px "Jameel Noori Nastaleeq"') ||
      document.fonts.check('14px "Jameel Noori Nastaleeq Kasheeda"');
  } catch {
    // jsdom or restricted environment
  }

  return {
    interAvailable,
    jameelNooriAvailable,
    checkedAt: new Date().toISOString(),
  };
}

import type { IErpService } from '@shared/index';
import { HttpErpService } from '@/services/httpErpService';

/**
 * The application talks only to the local backend (SQLite). There is no mock or browser-storage
 * fallback at runtime: when the backend is unavailable every call fails and the UI reports it.
 * Automated component tests substitute this module with the isolated in-memory test double
 * (see src/tests/setup.ts); that double is never imported from production code.
 */
export const erpService: IErpService = new HttpErpService();

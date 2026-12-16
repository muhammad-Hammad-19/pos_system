import crypto from 'node:crypto';
import cors from 'cors';
import express, { Express } from 'express';
import helmet from 'helmet';
import path from 'path';
import pinoHttp from 'pino-http';
import swaggerJsdoc from 'swagger-jsdoc';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env';
import { consistentReadForGet } from './middleware/consistentRead';
import { logger } from './lib/logger';
import { errorHandler } from './middleware/errorHandler';
import { notFound } from './middleware/notFound';
import { accountsRouter } from './modules/accounts/accounts.routes';
import { auditRouter } from './modules/audit/audit.routes';
import { backupRouter } from './modules/backup/backup.routes';
import { createAuthRouter } from './modules/auth/auth.routes';
import { contactsRouter } from './modules/contacts/contacts.routes';
import { dayEndRouter } from './modules/day-end/dayEnd.routes';
import { employeesRouter } from './modules/employees/employees.routes';
import { healthRouter } from './modules/health/health.routes';
import { inventoryRouter } from './modules/inventory/inventory.routes';
import { openingBalancesRouter } from './modules/opening-balances/openingBalances.routes';
import { paymentsRouter } from './modules/payments/payments.routes';
import { permissionsRouter } from './modules/permissions/permissions.routes';
import { productsRouter } from './modules/products/products.routes';
import { purchasesRouter } from './modules/purchases/purchases.routes';
import { reportsRouter } from './modules/reports/reports.routes';
import { salesRouter } from './modules/sales/sales.routes';
import { systemRouter } from './modules/system/system.routes';
import { unitsRouter } from './modules/units/units.routes';
import { usersRouter } from './modules/users/users.routes';
import { vouchersRouter } from './modules/vouchers/vouchers.routes';
import { rootRouter } from './route/root.routes';

const swaggerSpec = swaggerJsdoc({
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'Junaid POS / iSysware ERP Backend API',
      version: '1.0.0',
      description: 'Offline Desktop ERP Backend API (B1 Foundation, Auth, RBAC & Audit)',
    },
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
    },
  },
  apis: [
    path.resolve(__dirname, 'route', '*.{ts,js}'),
    path.resolve(__dirname, 'modules', '**', '*.routes.{ts,js}'),
  ],
});

const ALLOWED_ORIGIN_PATTERNS = [
  /^http:\/\/localhost(:\d+)?$/,
  /^http:\/\/127\.0\.0\.1(:\d+)?$/,
  /^file:\/\//,
];

export interface CreateAppOptions {
  loginRateLimitWindowMs?: number;
  loginRateLimitMax?: number;
  desktopToken?: string;
  allowedOrigin?: string;
}

function timingSafeTokenEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createApp(options: CreateAppOptions = {}): Express {
  const application = express();
  if (env.ERP_CLOUD_UAT_MODE) {
    application.set('trust proxy', 1);
  }
  const desktopToken = options.desktopToken ?? env.ERP_DESKTOP_TOKEN;
  const allowedOrigin = options.allowedOrigin ?? env.ERP_ALLOWED_ORIGIN;

  application.use(helmet());
  application.use(
    cors({
      origin(origin, callback) {
        if (allowedOrigin) {
          if (!origin || origin === allowedOrigin) {
            callback(null, true);
            return;
          }
          callback(new Error('Not allowed by CORS'));
          return;
        }
        if (!origin || ALLOWED_ORIGIN_PATTERNS.some((pattern) => pattern.test(origin))) {
          callback(null, true);
          return;
        }
        callback(new Error('Not allowed by CORS'));
      },
      exposedHeaders: ['Content-Disposition', 'X-Backup-Checksum-Sha256', 'X-Refreshed-Token'],
    }),
  );

  // When running inside the Electron desktop shell, require the per-launch process-scoped
  // desktop token on all API routes so unauthorized local web content cannot access the API.
  if (desktopToken) {
    application.use('/api', (req, res, next) => {
      if (req.method === 'OPTIONS') {
        next();
        return;
      }
      const provided = req.header('x-desktop-token') ?? '';
      if (!provided || !timingSafeTokenEqual(provided, desktopToken)) {
        res.status(403).json({
          code: 'FORBIDDEN',
          message: 'Desktop session token required',
        });
        return;
      }
      next();
    });
  }
  // Restore uploads carry a whole SQLite file. Their (large) body is parsed inside the backup router,
  // only after the caller is authenticated as the protected Owner; nothing else may exceed 1 MB.
  const defaultJsonParser = express.json({ limit: '1mb' });
  application.use((req, res, next) => {
    if (req.method === 'POST' && /^\/api\/backups\/restore(\/validate)?\/?$/.test(req.path)) {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });
  application.use(pinoHttp({ logger }));

  // Interactive API documentation is a development aid; it is not served by the production build.
  if (env.NODE_ENV !== 'production') {
    application.use('/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));
  }
  application.use('/', rootRouter);
  application.use('/api/health', healthRouter);
  application.use('/health', healthRouter);
  application.use('/api/system', systemRouter);
  application.use(
    '/api/auth',
    createAuthRouter({
      loginRateLimitWindowMs: options.loginRateLimitWindowMs ?? env.LOGIN_RATE_LIMIT_WINDOW_MS,
      loginRateLimitMax: options.loginRateLimitMax ?? env.LOGIN_RATE_LIMIT_MAX,
    }),
  );
  application.use('/api/users', usersRouter);
  application.use('/api/permissions', permissionsRouter);
  application.use('/api/audit', auditRouter);
  application.use('/api/contacts', consistentReadForGet, contactsRouter);
  application.use('/api/employees', consistentReadForGet, employeesRouter);
  application.use('/api/units', unitsRouter);
  application.use('/api/products', consistentReadForGet, productsRouter);
  application.use('/api/accounts', consistentReadForGet, accountsRouter);
  application.use('/api/opening-balances', openingBalancesRouter);
  application.use('/api/inventory', consistentReadForGet, inventoryRouter);
  application.use('/api/purchases', consistentReadForGet, purchasesRouter);
  application.use('/api/sales', consistentReadForGet, salesRouter);
  application.use('/api/payments', consistentReadForGet, paymentsRouter);
  application.use('/api/vouchers', consistentReadForGet, vouchersRouter);
  application.use('/api/reports', reportsRouter);
  application.use('/api/day-end', dayEndRouter);
  application.use('/api/backups', backupRouter);

  application.use(notFound);
  application.use(errorHandler);

  return application;
}

export const app = createApp();

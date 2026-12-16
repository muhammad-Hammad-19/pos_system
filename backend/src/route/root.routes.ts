import { Router } from 'express';
import { getRootStatus } from '../controllers/root.controller';

export const rootRouter = Router();

/**
 * @openapi
 * /:
 *   get:
 *     summary: Root server status
 *     description: Confirms that the ERP backend server is running.
 *     responses:
 *       200:
 *         description: Server is running
 */
rootRouter.get('/', getRootStatus);

import { Request, Response } from 'express';
import { env } from '../config/env';

export function getRootStatus(_req: Request, res: Response): void {
  res.status(200).json({
    status: 'ok',
    message: 'ERP Backend server is running',
    ...(env.NODE_ENV !== 'production' ? { docs: '/docs' } : {}),
    health: '/health',
  });
}

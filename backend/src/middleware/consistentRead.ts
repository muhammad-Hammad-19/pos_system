import type { NextFunction, Request, Response } from 'express';
import { runConsistentRead } from '../common/transactions/transactionManager';

/**
 * Holds the shared read lock for the whole lifetime of a GET request.
 *
 * List endpoints issue several SELECT statements (headers, lines, balances). Without the lock a
 * financial write could commit between two of those statements and the response would mix the
 * state before and after it. With the lock, writers wait until the response is finished, so every
 * response is entirely pre-commit or entirely post-commit.
 *
 * Mount only on routers whose GET handlers neither write through the transaction manager nor take
 * the read lock themselves (the lock is not re-entrant).
 */
export function consistentReadForGet(req: Request, res: Response, next: NextFunction): void {
  if (req.method !== 'GET') {
    next();
    return;
  }
  void runConsistentRead(
    () =>
      new Promise<void>((resolve) => {
        res.once('close', resolve);
        next();
      }),
  );
}

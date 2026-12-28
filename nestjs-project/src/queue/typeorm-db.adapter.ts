import type PgBoss from 'pg-boss';
import type { EntityManager } from 'typeorm';

/**
 * Lets pg-boss run its insert on the connection of an open TypeORM
 * transaction, so the job is committed or rolled back with the rows around it.
 */
export function typeOrmDb(manager: EntityManager): PgBoss.Db {
  return {
    async executeSql(text: string, values: unknown[]) {
      const runner = manager.queryRunner;
      if (!runner?.isTransactionActive) {
        throw new Error('typeOrmDb requires an active TypeORM transaction');
      }
      // The third argument makes TypeORM return the rows of any statement in
      // `records`; without it UPDATE and DELETE return `[rows, count]`.
      const result = await runner.query(text, values, true);
      return { rows: result.records ?? [] };
    },
  };
}

import PgBoss from 'pg-boss';
import type { DataSource } from 'typeorm';
import { createTestDataSource } from '../test/create-test-data-source';
import { typeOrmDb } from './typeorm-db.adapter';

const QUEUE = 'typeorm-adapter-spec';
const TABLE = 'typeorm_adapter_spec';

describe('typeOrmDb (integration)', () => {
  let dataSource: DataSource;
  let boss: PgBoss;

  const countRows = async (): Promise<number> => {
    const [{ count }] = await dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM ${TABLE}`,
    );
    return count;
  };
  const countJobs = async (): Promise<number> => {
    const [{ count }] = await dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM pgboss.job WHERE name = $1`,
      [QUEUE],
    );
    return count;
  };

  beforeAll(async () => {
    dataSource = createTestDataSource([], { synchronize: false });
    await dataSource.initialize();
    await dataSource.query(`CREATE TABLE IF NOT EXISTS ${TABLE} (id text)`);

    const { host, port, username, password, database } =
      dataSource.options as unknown as Record<string, string>;
    boss = new PgBoss({
      host,
      port: Number(port),
      user: username,
      password,
      database,
    });
    boss.on('error', (error) => console.error(error));
    await boss.start();
    await boss.createQueue(QUEUE, { policy: 'exclusive' });
  }, 30_000);

  afterAll(async () => {
    await boss.deleteQueue(QUEUE);
    await boss.stop({ graceful: false });
    await dataSource.query(`DROP TABLE IF EXISTS ${TABLE}`);
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await dataSource.query(`DELETE FROM ${TABLE}`);
    await dataSource.query(`DELETE FROM pgboss.job WHERE name = $1`, [QUEUE]);
  });

  it('should persist the row and the job when the transaction commits', async () => {
    await dataSource.transaction(async (manager) => {
      await manager.query(`INSERT INTO ${TABLE} VALUES ('a')`);
      const id = await boss.send(
        QUEUE,
        {},
        { singletonKey: 'a', db: typeOrmDb(manager) },
      );
      expect(id).not.toBeNull();
    });

    expect(await countRows()).toBe(1);
    expect(await countJobs()).toBe(1);
  });

  it('should discard the row and the job when the transaction rolls back', async () => {
    await expect(
      dataSource.transaction(async (manager) => {
        await manager.query(`INSERT INTO ${TABLE} VALUES ('a')`);
        await boss.send(
          QUEUE,
          {},
          { singletonKey: 'a', db: typeOrmDb(manager) },
        );
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');

    expect(await countRows()).toBe(0);
    expect(await countJobs()).toBe(0);
  });

  it('should return null for a repeated singletonKey on an exclusive queue', async () => {
    await boss.send(QUEUE, {}, { singletonKey: 'a' });

    const duplicate = await dataSource.transaction((manager) =>
      boss.send(QUEUE, {}, { singletonKey: 'a', db: typeOrmDb(manager) }),
    );

    expect(duplicate).toBeNull();
    expect(await countJobs()).toBe(1);
  });

  it('should refuse a manager without an active transaction', async () => {
    await expect(
      typeOrmDb(dataSource.manager).executeSql('SELECT 1', []),
    ).rejects.toThrow('requires an active TypeORM transaction');
  });
});

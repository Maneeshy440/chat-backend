import { createPool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';
import { config } from '../config';

export const pool = createPool({
  uri: config.DATABASE_URL,
  connectionLimit: 10,
  timezone: 'Z', // JS <-> MySQL Date conversion in UTC
});

// Make CURRENT_TIMESTAMP defaults UTC too, so everything is consistent.
pool.pool.on('connection', (conn) => {
  conn.query("SET time_zone = '+00:00'");
});

/** Anything we can run a query on: the pool itself or a transaction connection. */
export type Queryable = Pick<PoolConnection, 'query'>;

/** Run a SELECT. Arrays in params expand for `IN (?)`; nested arrays expand for `VALUES ?`. */
export async function query<T extends object>(sql: string, params: unknown[] = [], db: Queryable = pool): Promise<T[]> {
  const [rows] = await db.query<RowDataPacket[]>(sql, params);
  return rows as unknown as T[];
}

/** Run INSERT / UPDATE / DELETE. */
export async function execute(sql: string, params: unknown[] = [], db: Queryable = pool): Promise<ResultSetHeader> {
  const [result] = await db.query<ResultSetHeader>(sql, params);
  return result;
}

export async function withTransaction<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

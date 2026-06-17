// Copyright (c) 2026 Roshni. All rights reserved.
import 'dotenv/config';

import process from 'node:process';
import { Pool, type PoolConfig, type QueryResult, type QueryResultRow } from 'pg';

const toBoolean = (value: string | undefined): boolean =>
  value === 'true' || value === '1';

const pmsDbConfig: PoolConfig = process.env.PMS_DATABASE_URL
  ? {
      connectionString: process.env.PMS_DATABASE_URL,
      ssl: toBoolean(process.env.PMS_DB_SSL) ? { rejectUnauthorized: false } : false,
      application_name: process.env.PMS_DB_APPLICATION_NAME ?? 'nl2sql-pms',
    }
  : {
      host: process.env.PMS_DB_HOST ?? 'localhost',
      port: Number(process.env.PMS_DB_PORT ?? 5432),
      database: process.env.PMS_DB_NAME ?? 'project_management',
      user: process.env.PMS_DB_USER ?? 'postgres',
      password: process.env.PMS_DB_PASSWORD ?? 'postgres',
      ssl: toBoolean(process.env.PMS_DB_SSL) ? { rejectUnauthorized: false } : false,
      application_name: process.env.PMS_DB_APPLICATION_NAME ?? 'nl2sql-pms',
      max: Number(process.env.PMS_DB_POOL_MAX ?? 10),
      idleTimeoutMillis: Number(process.env.PMS_DB_IDLE_TIMEOUT_MS ?? 30_000),
      connectionTimeoutMillis: Number(process.env.PMS_DB_CONNECTION_TIMEOUT_MS ?? 5_000),
    };

// External PMS database for operational entities like projects and tasks.
export const pmsDb = new Pool(pmsDbConfig);

export const queryPmsDb = async <T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<QueryResult<T>> => pmsDb.query<T>(text, params);

export const closePmsDb = async (): Promise<void> => {
  await pmsDb.end();
};

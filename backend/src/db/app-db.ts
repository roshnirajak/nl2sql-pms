// Copyright (c) 2026 Roshni. All rights reserved.
import 'dotenv/config';

import process from 'node:process';
import { Pool, type PoolConfig, type QueryResult, type QueryResultRow } from 'pg';

const toBoolean = (value: string | undefined): boolean =>
  value === 'true' || value === '1';

const appDbConfig: PoolConfig = process.env.APP_DATABASE_URL
  ? {
      connectionString: process.env.APP_DATABASE_URL,
      ssl: toBoolean(process.env.APP_DB_SSL) ? { rejectUnauthorized: false } : false,
      application_name: process.env.APP_DB_APPLICATION_NAME ?? 'nl2sql-app',
    }
  : {
      host: process.env.APP_DB_HOST ?? 'localhost',
      port: Number(process.env.APP_DB_PORT ?? 5432),
      database: process.env.APP_DB_NAME ?? 'nl2sql_app',
      user: process.env.APP_DB_USER ?? 'postgres',
      password: process.env.APP_DB_PASSWORD ?? 'postgres',
      ssl: toBoolean(process.env.APP_DB_SSL) ? { rejectUnauthorized: false } : false,
      application_name: process.env.APP_DB_APPLICATION_NAME ?? 'nl2sql-app',
      max: Number(process.env.APP_DB_POOL_MAX ?? 10),
      idleTimeoutMillis: Number(process.env.APP_DB_IDLE_TIMEOUT_MS ?? 30_000),
      connectionTimeoutMillis: Number(process.env.APP_DB_CONNECTION_TIMEOUT_MS ?? 5_000),
    };

// Primary application database for auth and user-owned query metadata.
export const appDb = new Pool(appDbConfig);

export const queryAppDb = async <T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<QueryResult<T>> => appDb.query<T>(text, params);

export const initAppDb = async (): Promise<void> => {
  const schemaQuery = `
    CREATE TABLE IF NOT EXISTS chat_messages (
      id VARCHAR(50) PRIMARY KEY,
      project_id INTEGER,
      sender VARCHAR(20) NOT NULL,
      text TEXT NOT NULL,
      timestamp TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      sql TEXT,
      regenerated_sql TEXT,
      rows JSONB,
      source VARCHAR(50),
      error TEXT,
      analysis JSONB
    );
    CREATE INDEX IF NOT EXISTS idx_chat_messages_project_id ON chat_messages(project_id);
    CREATE INDEX IF NOT EXISTS idx_chat_messages_timestamp ON chat_messages(timestamp ASC);
  `;
  try {
    await appDb.query(schemaQuery);
    console.log('Database tables and indexes initialized successfully.');
  } catch (err) {
    console.error('Failed to initialize database tables:', err);
    throw err;
  }
};

export const closeAppDb = async (): Promise<void> => {
  await appDb.end();
};

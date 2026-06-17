// Copyright (c) 2026 Roshni. All rights reserved.

const blockedStatements = [
  'DELETE',
  'DROP',
  'TRUNCATE',
  'ALTER',
  'UPDATE',
  'INSERT',
] as const;

const normalizeSql = (sql: string): string => sql.trim().replace(/;+\s*$/, '');
const blockedStatementPattern = /\b(DELETE|DROP|TRUNCATE|ALTER|UPDATE|INSERT)\b/i;

export type SqlValidationResult = {
  safe: boolean;
  reason?: string;
};

export const validate = (sql: string): SqlValidationResult => {
  const normalizedSql = normalizeSql(sql);
  const upperSql = normalizedSql.toUpperCase();

  const blockedStatementMatch = upperSql.match(blockedStatementPattern);

  if (blockedStatementMatch) {
    return {
      safe: false,
      reason: `${blockedStatementMatch[1]} statements are not allowed.`,
    };
  }

  if (upperSql.startsWith('SELECT')) {
    return { safe: true };
  }

  if (upperSql.startsWith('WITH') && upperSql.includes('SELECT')) {
    return { safe: true };
  }

  return {
    safe: false,
    reason: 'Only read-only SELECT queries are allowed.',
  };
};

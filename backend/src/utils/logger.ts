// Copyright (c) 2026 Roshni. All rights reserved.
import process from 'node:process';

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const levelOrder: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const configuredLevel = (process.env.LOG_LEVEL as LogLevel | undefined) ?? 'info';

const shouldLog = (level: LogLevel): boolean => {
  const currentLevel = levelOrder[configuredLevel] ?? levelOrder.info;
  return levelOrder[level] >= currentLevel;
};

const serializeError = (value: unknown) => {
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack,
    };
  }

  return value;
};

const writeLog = (level: LogLevel, message: string, context?: Record<string, unknown>) => {
  if (!shouldLog(level)) {
    return;
  }

  const payload = {
    level,
    message,
    timestamp: new Date().toISOString(),
    ...(context ? { context: Object.fromEntries(
      Object.entries(context).map(([key, value]) => [key, serializeError(value)]),
    ) } : {}),
  };

  const line = JSON.stringify(payload);

  if (level === 'error') {
    console.error(line);
    return;
  }

  if (level === 'warn') {
    console.warn(line);
    return;
  }

  console.log(line);
};

export const logger = {
  debug: (message: string, context?: Record<string, unknown>) =>
    writeLog('debug', message, context),
  info: (message: string, context?: Record<string, unknown>) =>
    writeLog('info', message, context),
  warn: (message: string, context?: Record<string, unknown>) =>
    writeLog('warn', message, context),
  error: (message: string, context?: Record<string, unknown>) =>
    writeLog('error', message, context),
};

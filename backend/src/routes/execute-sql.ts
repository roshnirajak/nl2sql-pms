// Copyright (c) 2026 Roshni. All rights reserved.
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';

import { queryAppDb } from '../db/app-db.js';
import { queryPmsDb } from '../db/pms-db.js';
import { validate } from '../services/sqlValidator.js';

import { analyzeData } from '../services/dataAnalyzer.js';

const bodySchema = z.object({
  sql: z.string().trim().min(1, 'SQL is required.'),
  question: z.string().optional(),
  messageId: z.string().optional(),
});

const normalizeForExecution = (sql: string): string => sql.replace(/;+$|\s+$/g, '');

const executeSqlRoute: FastifyPluginAsync = async (fastify) => {
  fastify.post('/execute-sql', async (request, reply) => {
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid request body.' });
    }

    const rawSql = parsed.data.sql;
    const validationResult = validate(rawSql);

    if (!validationResult.safe) {
      return reply.code(422).send({ error: validationResult.reason ?? 'Only read-only SELECT queries are allowed.', sql: rawSql, rows: [] });
    }

    const executableSql = normalizeForExecution(rawSql);
    const questionText = parsed.data.question ?? 'Analyze query results';

    try {
      const result = await queryAppDb(executableSql);
      const analysis = await analyzeData(questionText, result.rows as Record<string, unknown>[]);

      if (parsed.data.messageId) {
        try {
          await queryAppDb(
            `UPDATE chat_messages SET
              rows = $1,
              source = $2,
              analysis = $3,
              error = NULL
             WHERE id = $4`,
            [JSON.stringify(result.rows), 'app_db', JSON.stringify(analysis), parsed.data.messageId]
          );
        } catch (dbErr) {
          fastify.log.error({ dbErr }, 'Failed to save successful execution to database');
        }
      }

      return { sql: executableSql, rows: result.rows, executedAgainst: 'app_db', analysis };
    } catch (appErr) {
      fastify.log.warn({ appErr }, 'Execution on app DB failed, trying PMS DB');
      try {
        const pmsResult = await queryPmsDb(executableSql);
        const analysis = await analyzeData(questionText, pmsResult.rows as Record<string, unknown>[]);

        if (parsed.data.messageId) {
          try {
            await queryAppDb(
              `UPDATE chat_messages SET
                rows = $1,
                source = $2,
                analysis = $3,
                error = NULL
               WHERE id = $4`,
              [JSON.stringify(pmsResult.rows), 'pms_db', JSON.stringify(analysis), parsed.data.messageId]
            );
          } catch (dbErr) {
            fastify.log.error({ dbErr }, 'Failed to save successful PMS fallback execution to database');
          }
        }

        return { sql: executableSql, rows: pmsResult.rows, executedAgainst: 'pms_db', analysis };
      } catch (pmsErr) {
        fastify.log.error({ pmsErr }, 'Execution failed on both DBs');
        const e = pmsErr as { message?: string };
        const errorMsg = e.message ?? 'Failed to execute query on both app and PMS databases';

        if (parsed.data.messageId) {
          try {
            await queryAppDb(
              `UPDATE chat_messages SET
                rows = NULL,
                source = NULL,
                analysis = NULL,
                error = $1
               WHERE id = $2`,
              [errorMsg, parsed.data.messageId]
            );
          } catch (dbErr) {
            fastify.log.error({ dbErr }, 'Failed to save execution error to database');
          }
        }

        return reply.code(500).send({ error: errorMsg, detail: e.message, sql: executableSql, rows: [] });
      }
    }
  });
};

export default executeSqlRoute;

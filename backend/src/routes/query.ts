// Copyright (c) 2026 Roshni. All rights reserved.
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';

import { generateWithOllama } from '../ai/ollama.js';
import { buildPrompt, type Mention } from '../ai/promptBuilder.js';
import { isWriteOrModifyQuery } from '../ai/intentDetector.js';
import { queryPmsDb } from '../db/pms-db.js';
import { queryAppDb } from '../db/app-db.js';
import { formatSchema, type SchemaMap } from '../prompts/schemaFormatter.js';
import { readFile } from 'node:fs/promises';
import { validate } from '../services/sqlValidator.js';
import {
  rewriteSql,
  resolveIdentifierComparisons,
  autoCorrectMissingColumns,
} from '../services/sqlRewriter.js';
import { analyzeData } from '../services/dataAnalyzer.js';

type SchemaRow = {
  table_name: string;
  column_name: string;
  data_type: string;
};

const schemaQuery = `
  SELECT
    table_name,
    column_name,
    data_type
  FROM information_schema.columns
  WHERE table_schema = 'public'
  ORDER BY table_name;
`;

const mentionSchema = z.object({
  type: z.enum(['task', 'user']),
  id: z.coerce.number(),
  name: z.string(),
});

const bodySchema = z.object({
  question: z.string().trim().min(1, 'Question is required.'),
  projectId: z.coerce.number().optional(),
  projectName: z.string().optional(),
  projectIdentifier: z.string().optional(),
  mentions: z.array(mentionSchema).optional(),
  userMessageId: z.string().optional(),
  assistantMessageId: z.string().optional(),
});

const buildSchemaMap = (rows: SchemaRow[]): SchemaMap =>
  rows.reduce<SchemaMap>((schema, row) => {
    const columns = schema[row.table_name] ?? [];
    columns.push(row.column_name);
    schema[row.table_name] = columns;
    return schema;
  }, {});

const sanitizeSqlResponse = (response: string): string =>
  response
    .replace(/^```sql\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

const extractSqlStatement = (response: string): string => {
  const sanitizedResponse = sanitizeSqlResponse(response);
  const sqlStartMatch = sanitizedResponse.match(/\b(SELECT|WITH)\b/i);

  if (!sqlStartMatch || sqlStartMatch.index === undefined) {
    return sanitizedResponse;
  }

  const candidateSql = sanitizedResponse.slice(sqlStartMatch.index).trim();
  const statementMatch = candidateSql.match(/^[\s\S]*?;/);

  if (statementMatch) {
    return statementMatch[0].trim();
  }

  return candidateSql;
};

const normalizeForExecution = (sql: string): string => sql.replace(/;+$|\s+$/g, '');

const saveChatMessage = async (
  id: string,
  projectId: number | null,
  sender: 'user' | 'assistant',
  text: string,
  sql: string | null = null,
  regeneratedSql: string | null = null,
  rows: unknown[] | null = null,
  source: string | null = null,
  error: string | null = null,
  analysis: unknown | null = null,
) => {
  const query = `
    INSERT INTO chat_messages (
      id, project_id, sender, text, sql, regenerated_sql, rows, source, error, analysis
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    ON CONFLICT (id) DO UPDATE SET
      text = EXCLUDED.text,
      sql = EXCLUDED.sql,
      regenerated_sql = EXCLUDED.regenerated_sql,
      rows = EXCLUDED.rows,
      source = EXCLUDED.source,
      error = EXCLUDED.error,
      analysis = EXCLUDED.analysis;
  `;
  const params = [
    id,
    projectId ?? null,
    sender,
    text,
    sql,
    regeneratedSql,
    rows ? JSON.stringify(rows) : null,
    source,
    error,
    analysis ? JSON.stringify(analysis) : null,
  ];
  await queryAppDb(query, params);
};

const queryRoute: FastifyPluginAsync = async (fastify) => {
  fastify.post('/query', async (request, reply) => {
    const parsed = bodySchema.safeParse(request.body);

    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid request body.',
      });
    }

    const { question, projectId, userMessageId, assistantMessageId } = parsed.data;
    const uMsgId = userMessageId ?? Math.random().toString(36).substring(7);
    const aMsgId = assistantMessageId ?? Math.random().toString(36).substring(7);
    const pId = projectId ? Number(projectId) : null;

    // Save user message immediately
    try {
      await saveChatMessage(uMsgId, pId, 'user', question);
    } catch (dbErr) {
      request.log.error({ dbErr }, 'Failed to save user chat message');
    }

    if (isWriteOrModifyQuery(question)) {
      const resp = {
        sql: '',
        rows: [],
        executedAgainst: null,
        analysis: {
          summary: 'Modifying, updating, or deleting data is not allowed. Only read-only queries are supported.',
          chart: {
            type: 'none',
            xKey: '',
            yKeys: [],
            title: '',
          },
        },
      };
      try {
        await saveChatMessage(
          aMsgId,
          pId,
          'assistant',
          resp.analysis.summary,
          resp.sql,
          null,
          resp.rows,
          resp.executedAgainst,
          null,
          resp.analysis,
        );
      } catch (dbErr) {
        request.log.error({ dbErr }, 'Failed to save assistant write rejection to DB');
      }
      return resp;
    }

    const runAnalysis = (rows: unknown[]) =>
      analyzeData(question, rows as Record<string, unknown>[]);

    try {
      const schemaResult = await queryPmsDb<SchemaRow>(schemaQuery);
      const schema = buildSchemaMap(schemaResult.rows);
      const schemaText = formatSchema(schema);

      // Load inferred relationships from data file so the model can use them.
      const relationshipsFileUrl = new URL(
        '../data/inferred_foreign_keys.json',
        import.meta.url,
      );

      let relationshipsText = '';

      try {
        const relFile = await readFile(relationshipsFileUrl, 'utf8');
        const rels = JSON.parse(relFile) as Array<{
          table: string;
          column: string;
          references: string;
        }>;

        relationshipsText = rels
          .map((r) => `${r.table}.${r.column} -> ${r.references}`)
          .slice(0, 500)
          .join('\n');
      } catch (err) {
        fastify.log.debug({ err }, 'Failed to read inferred relationships');
      }

      const promptSchema = `${schemaText}\n\nINFERRED_RELATIONSHIPS:\n${relationshipsText}`;

      const rawModelResponse = await generateWithOllama({
        prompt: buildPrompt(
          promptSchema,
          parsed.data.question,
          parsed.data.projectId,
          parsed.data.projectName,
          parsed.data.projectIdentifier,
          parsed.data.mentions as Mention[] | undefined,
        ),
        temperature: 0,
        maxTokens: 400,
      });

      const sql = extractSqlStatement(rawModelResponse);

      const validationResult = validate(sql);

      if (!validationResult.safe) {
        fastify.log.warn(
          {
            question: parsed.data.question,
            rawModelResponse,
            extractedSql: sql,
          },
          'Generated SQL failed validation',
        );

        const errorText =
          validationResult.reason ??
          'Generated SQL was rejected because only safe SELECT queries are allowed.';
        try {
          await saveChatMessage(
            aMsgId,
            pId,
            'assistant',
            errorText,
            sql,
            null,
            [],
            null,
            errorText,
            null,
          );
        } catch (dbErr) {
          request.log.error({ dbErr }, 'Failed to save assistant validation rejection to DB');
        }

        return reply.code(422).send({
          error: errorText,
          sql: sql,
          rows: [],
          raw: rawModelResponse,
        });
      }

      const executableSql = normalizeForExecution(sql);

      // ── SQL Rewrite Pipeline ──────────────────────────────────────────
      // Stage 1–4 (synchronous): table/column mappings, user subquery
      //   consolidation, entity_type normalization, general sanitization.
      const rewriteResult = rewriteSql(executableSql, schema);
      if (rewriteResult.notes.length > 0) {
        fastify.log.info(
          { notes: rewriteResult.notes, original: executableSql, rewritten: rewriteResult.sql },
          'SQL rewrite pipeline applied',
        );
      }

      // Stage 5 (async): resolve string identifiers to numeric IDs via DB.
      const idResolved = await resolveIdentifierComparisons(
        rewriteResult.sql,
        queryPmsDb,
      );
      if (idResolved.notes.length > 0) {
        fastify.log.info({ notes: idResolved.notes }, 'Resolved identifier comparisons');
      }

      const finalSql = idResolved.sql;

      // ── Validate references on the fully-rewritten SQL ────────────────
      const { missingRefs } = rewriteResult;

      if (missingRefs.length > 0) {
        fastify.log.warn(
          { missingRefs, question: parsed.data.question },
          'Generated SQL references missing columns or tables',
        );

        // Attempt to auto-correct missing column names using the discovered schema
        const autoResult = autoCorrectMissingColumns(finalSql, schema, missingRefs);
        if (autoResult) {
          fastify.log.info({ notes: autoResult.notes }, 'Auto-corrected missing columns');

          const reRewritten = rewriteSql(autoResult.sql, schema);
          const finalAutoSql = reRewritten.sql;
          const finalAutoNotes = [...autoResult.notes, ...reRewritten.notes];

          // Try executing auto-corrected SQL against app DB then PMS DB
          try {
            const r = await queryAppDb(finalAutoSql);
            const analysis = await runAnalysis(r.rows);
            const resp = {
              sql: finalAutoSql,
              rows: r.rows,
              executedAgainst: 'app_db_auto_correct',
              note: finalAutoNotes.join('; '),
              analysis,
            };
            try {
              await saveChatMessage(
                aMsgId,
                pId,
                'assistant',
                analysis.summary,
                resp.sql,
                null,
                resp.rows,
                resp.executedAgainst,
                null,
                resp.analysis,
              );
            } catch (dbErr) {
              request.log.error({ dbErr }, 'Failed to save assistant auto-correct app DB response');
            }
            return resp;
          } catch (appErr) {
            fastify.log.warn({ appErr }, 'Auto-corrected SQL failed on app DB, trying PMS DB');
            try {
              const pr = await queryPmsDb(finalAutoSql);
              const analysis = await runAnalysis(pr.rows);
              const resp = {
                sql: finalAutoSql,
                rows: pr.rows,
                executedAgainst: 'pms_db_auto_correct',
                note: finalAutoNotes.join('; '),
                analysis,
              };
              try {
                await saveChatMessage(
                  aMsgId,
                  pId,
                  'assistant',
                  analysis.summary,
                  resp.sql,
                  null,
                  resp.rows,
                  resp.executedAgainst,
                  null,
                  resp.analysis,
                );
              } catch (dbErr) {
                request.log.error({ dbErr }, 'Failed to save assistant auto-correct PMS DB response');
              }
              return resp;
            } catch (pErr) {
              fastify.log.debug({ pErr }, 'Auto-corrected SQL failed on PMS DB');
            }
          }
        }

        const errorText = 'Generated SQL references missing columns or tables.';
        try {
          await saveChatMessage(
            aMsgId,
            pId,
            'assistant',
            errorText,
            finalSql,
            null,
            [],
            null,
            errorText,
            { missing: missingRefs },
          );
        } catch (dbErr) {
          request.log.error({ dbErr }, 'Failed to save assistant missing columns rejection');
        }

        return reply.code(422).send({
          error: errorText,
          missing: missingRefs,
          sql: finalSql,
          rows: [],
          raw: rawModelResponse,
        });
      }

      // ── Execute ───────────────────────────────────────────────────────
      try {
        const result = await queryAppDb(finalSql);
        const analysis = await runAnalysis(result.rows);
        const resp = {
          sql: finalSql,
          rows: result.rows,
          executedAgainst: 'app_db',
          analysis,
        };
        try {
          await saveChatMessage(
            aMsgId,
            pId,
            'assistant',
            analysis.summary,
            resp.sql,
            null,
            resp.rows,
            resp.executedAgainst,
            null,
            resp.analysis,
          );
        } catch (dbErr) {
          request.log.error({ dbErr }, 'Failed to save assistant app DB response');
        }
        return resp;
      } catch (execError: unknown) {
        fastify.log.warn({ execError }, 'Execution against app DB failed, attempting PMS DB');

        const ee = execError as { code?: string; message?: string };
        const errMsg = String(ee.message ?? '');

        // If a column does not exist, try to auto-correct and retry.
        const columnMissingMatch = errMsg.match(/column\s+([\w\.\"]+)\s+does not exist/i);

        if (columnMissingMatch) {
          try {
            const aliasMap: Record<string, string> = {};
            const aliasRegex =
              /\bFROM\s+([\w\.]+)(?:\s+AS)?\s+([a-zA-Z_][\w]*)|\bJOIN\s+([\w\.]+)(?:\s+AS)?\s+([a-zA-Z_][\w]*)/gi;
            let m: RegExpExecArray | null;
            while ((m = aliasRegex.exec(finalSql))) {
              if (m[1] && m[2]) aliasMap[m[2]] = m[1].split('.').pop() as string;
              if (m[3] && m[4]) aliasMap[m[4]] = m[3].split('.').pop() as string;
            }

            const fullColRaw = columnMissingMatch[1];
            if (!fullColRaw) return;

            const fullCol = fullColRaw.replace(/"/g, '');
            const parts = fullCol.split('.');
            const alias = parts.length === 2 ? (parts[0] || null) : null;
            const missingCol = parts.length === 2 ? parts[1] : parts[0];
            if (!missingCol) return;

            const tableName = alias ? aliasMap[alias] : null;

            if (tableName && schema[tableName]) {
              const candidates = schema[tableName] as string[];

              const score = (col: string) => {
                const lc = col.toLowerCase();
                let s = 0;
                if (lc === missingCol.toLowerCase()) s += 100;
                if (lc.includes(missingCol.toLowerCase())) s += 20;
                if (missingCol.toLowerCase().includes('date') && lc.includes('date')) s += 15;
                if (missingCol.toLowerCase().includes('start') && lc.includes('start')) s += 15;
                if (missingCol.toLowerCase().includes('start') && lc.includes('spent')) s += 10;
                if (
                  missingCol.toLowerCase().includes('duration') &&
                  (lc.includes('hours') || lc.includes('duration'))
                )
                  s += 15;
                if (lc.includes('id')) s += 1;
                return s;
              };

              let best = '';
              let bestScore = 0;
              for (const c of candidates) {
                const s = score(c);
                if (s > bestScore) {
                  bestScore = s;
                  best = c;
                }
              }

              if (best && bestScore > 0 && best.toLowerCase() !== missingCol.toLowerCase()) {
                const correctedSql = finalSql.replace(
                  new RegExp(fullCol.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&'), 'g'),
                  `${alias ? alias + '.' : ''}${best}`,
                );
                fastify.log.info(
                  { missingCol, tableName, best, correctedSql },
                  'Attempting corrected SQL',
                );

                const reRewritten = rewriteSql(correctedSql, schema);
                const finalCorrectedSql = reRewritten.sql;
                const finalCorrectedNotes = [`Replaced ${fullCol} -> ${best}`, ...reRewritten.notes];

                try {
                  const correctedResult = await queryAppDb(finalCorrectedSql);
                  const analysis = await runAnalysis(correctedResult.rows);
                  const resp = {
                    sql: finalCorrectedSql,
                    rows: correctedResult.rows,
                    executedAgainst: 'app_db_corrected',
                    note: finalCorrectedNotes.join('; '),
                    raw: rawModelResponse,
                    analysis,
                  };
                  try {
                    await saveChatMessage(
                      aMsgId,
                      pId,
                      'assistant',
                      analysis.summary,
                      resp.sql,
                      null,
                      resp.rows,
                      resp.executedAgainst,
                      null,
                      resp.analysis,
                    );
                  } catch (dbErr) {
                    request.log.error({ dbErr }, 'Failed to save assistant manually-corrected app DB response');
                  }
                  return resp;
                } catch (corrErr) {
                  fastify.log.warn(
                    { corrErr },
                    'Corrected SQL execution failed against app DB',
                  );
                }
              }
            }
          } catch (autoErr) {
            fastify.log.debug({ autoErr }, 'Auto-correction failed');
          }
        }

        // If table(s) do not exist in app DB, try executing against PMS DB as a fallback.
        if (ee.code === '42P01' || /does not exist/i.test(errMsg)) {
          try {
            const pmsResult = await queryPmsDb(finalSql);
            const analysis = await runAnalysis(pmsResult.rows);
            const resp = {
              sql: finalSql,
              rows: pmsResult.rows,
              executedAgainst: 'pms_db',
              analysis,
            };
            try {
              await saveChatMessage(
                aMsgId,
                pId,
                'assistant',
                analysis.summary,
                resp.sql,
                null,
                resp.rows,
                resp.executedAgainst,
                null,
                resp.analysis,
              );
            } catch (dbErr) {
              request.log.error({ dbErr }, 'Failed to save assistant PMS DB fallback response');
            }
            return resp;
          } catch (pmsErr: unknown) {
            fastify.log.error({ pmsErr }, 'Execution against PMS DB also failed');
            const pe = pmsErr as { message?: string };
            const errorText = 'Failed to execute query on both app and PMS databases';
            try {
              await saveChatMessage(
                aMsgId,
                pId,
                'assistant',
                errorText,
                finalSql,
                null,
                [],
                null,
                errorText,
                { detail: pe.message },
              );
            } catch (dbErr) {
              request.log.error({ dbErr }, 'Failed to save assistant both DBs execution failure');
            }
            return reply.code(500).send({
              error: errorText,
              detail: pe.message,
              raw: rawModelResponse,
            });
          }
        }

        const e2 = execError as { message?: string };
        const errorText = 'Failed to execute query';
        try {
          await saveChatMessage(
            aMsgId,
            pId,
            'assistant',
            errorText,
            finalSql,
            null,
            [],
            null,
            errorText,
            { detail: e2.message },
          );
        } catch (dbErr) {
          request.log.error({ dbErr }, 'Failed to save assistant execution failure');
        }
        return reply.code(500).send({
          error: errorText,
          detail: e2.message,
          raw: rawModelResponse,
        });
      }
    } catch (error: unknown) {
      fastify.log.error(error);

      const e = error as { code?: string; message?: string };
      const errorText =
        e.code === '3D000'
          ? 'App database not found. Create the `nl2sql_app` database or set `APP_DATABASE_URL` to a valid database.'
          : 'Failed to execute query';

      try {
        await saveChatMessage(
          aMsgId,
          pId,
          'assistant',
          errorText,
          null,
          null,
          [],
          null,
          errorText,
          { detail: e.message },
        );
      } catch (dbErr) {
        request.log.error({ dbErr }, 'Failed to save assistant outer catch error');
      }

      if (e.code === '3D000') {
        return reply.code(500).send({
          error: errorText,
        });
      }

      return reply.code(500).send({
        error: errorText,
        detail: e.message,
      });
    }
  });

  // GET /chats?projectId=...
  fastify.get('/chats', async (request, reply) => {
    const query = request.query as { projectId?: string };
    const projectIdStr = query.projectId;

    let projectId: number | null = null;
    if (projectIdStr && projectIdStr !== 'global') {
      projectId = Number(projectIdStr);
    }

    try {
      const sql =
        projectId !== null
          ? 'SELECT * FROM chat_messages WHERE project_id = $1 ORDER BY timestamp ASC'
          : 'SELECT * FROM chat_messages WHERE project_id IS NULL ORDER BY timestamp ASC';
      const params = projectId !== null ? [projectId] : [];

      const result = await queryAppDb(sql, params);

      const messages = result.rows.map((row) => ({
        id: row.id,
        sender: row.sender,
        text: row.text,
        timestamp: row.timestamp,
        sql: row.sql,
        regeneratedSql: row.regenerated_sql,
        rows: row.rows,
        source: row.source,
        error: row.error,
        analysis: row.analysis,
      }));

      return { messages };
    } catch (err) {
      fastify.log.error(err);
      return reply.code(500).send({ error: 'Failed to load chat history' });
    }
  });

  // DELETE /chats?projectId=...
  fastify.delete('/chats', async (request, reply) => {
    const query = request.query as { projectId?: string };
    const projectIdStr = query.projectId;

    let projectId: number | null = null;
    if (projectIdStr && projectIdStr !== 'global') {
      projectId = Number(projectIdStr);
    }

    try {
      const sql =
        projectId !== null
          ? 'DELETE FROM chat_messages WHERE project_id = $1'
          : 'DELETE FROM chat_messages WHERE project_id IS NULL';
      const params = projectId !== null ? [projectId] : [];

      await queryAppDb(sql, params);
      return { success: true };
    } catch (err) {
      fastify.log.error(err);
      return reply.code(500).send({ error: 'Failed to clear chat history' });
    }
  });
};

export default queryRoute;

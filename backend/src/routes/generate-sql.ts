// Copyright (c) 2026 Roshni. All rights reserved.
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';

import { generateWithOllama } from '../ai/ollama.js';
import { buildPrompt, type Mention } from '../ai/promptBuilder.js';
import { queryPmsDb } from '../db/pms-db.js';
import { queryAppDb } from '../db/app-db.js';
import { formatSchema, type SchemaMap } from '../prompts/schemaFormatter.js';
import { validate } from '../services/sqlValidator.js';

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

const generateSqlBodySchema = z.object({
  question: z.string().trim().min(1, 'Question is required.'),
  projectId: z.coerce.number().optional(),
  projectName: z.string().optional(),
  projectIdentifier: z.string().optional(),
  mentions: z.array(mentionSchema).optional(),
  messageId: z.string().optional(),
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

const generateSqlRoute: FastifyPluginAsync = async (fastify) => {
  fastify.post('/generate-sql', async (request, reply) => {
    const parsedBody = generateSqlBodySchema.safeParse(request.body);

    if (!parsedBody.success) {
      return reply.code(400).send({
        error: parsedBody.error.issues[0]?.message ?? 'Invalid request body.',
      });
    }

    try {
      const schemaResult = await queryPmsDb<SchemaRow>(schemaQuery);
      const schema = buildSchemaMap(schemaResult.rows);
      const schemaText = formatSchema(schema);

      const rawModelResponse = await generateWithOllama({
        prompt: buildPrompt(
          schemaText,
          parsedBody.data.question,
          parsedBody.data.projectId,
          parsedBody.data.projectName,
          parsedBody.data.projectIdentifier,
          parsedBody.data.mentions as Mention[] | undefined,
        ),
        temperature: 0,
        maxTokens: 400,
      });

      const sql = extractSqlStatement(rawModelResponse);

      const validationResult = validate(sql);

      if (!validationResult.safe) {
        fastify.log.warn(
          {
            question: parsedBody.data.question,
            rawModelResponse,
            extractedSql: sql,
          },
          'Generated SQL failed validation',
        );

        return reply.code(422).send({
          error:
            validationResult.reason ??
            'Generated SQL was rejected because only safe SELECT queries are allowed.',
          raw: rawModelResponse,
        });
      }

      if (parsedBody.data.messageId) {
        try {
          await queryAppDb(
            'UPDATE chat_messages SET regenerated_sql = $1 WHERE id = $2',
            [sql, parsedBody.data.messageId],
          );
        } catch (dbErr) {
          fastify.log.error({ dbErr }, 'Failed to update regenerated_sql in database');
        }
      }

      return {
        sql,
      };
    } catch (error) {
      fastify.log.error(error);
      return reply.code(500).send({
        error: 'Failed to generate SQL',
      });
    }
  });
};

export default generateSqlRoute;

// Copyright (c) 2026 Roshni. All rights reserved.
import type { FastifyPluginAsync } from 'fastify';

import { queryPmsDb } from '../db/pms-db.js';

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

const schemaRoute: FastifyPluginAsync = async (fastify) => {
  fastify.get('/schema', async (_request, reply) => {
    try {
      const result = await queryPmsDb<SchemaRow>(schemaQuery);

      return {
        schema: result.rows,
      };
    } catch (error) {
      fastify.log.error(error);
      return reply.code(500).send({
        error: 'Failed to fetch schema',
      });
    }
  });
};

export default schemaRoute;

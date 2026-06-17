// Copyright (c) 2026 Roshni. All rights reserved.
import type { FastifyPluginAsync } from 'fastify';
import { queryPmsDb } from '../db/pms-db.js';

type ProjectRow = {
  id: number;
  name: string;
  identifier: string;
  description: string;
};

const projectsQuery = `
  SELECT
    id,
    name,
    identifier,
    description
  FROM projects
  ORDER BY name;
`;

const projectsRoute: FastifyPluginAsync = async (fastify) => {
  fastify.get('/projects', async (_request, reply) => {
    try {
      const result = await queryPmsDb<ProjectRow>(projectsQuery);

      return {
        projects: result.rows,
      };
    } catch (error) {
      fastify.log.error(error);
      return reply.code(500).send({
        error: 'Failed to fetch projects',
      });
    }
  });
};

export default projectsRoute;

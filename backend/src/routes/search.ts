// Copyright (c) 2026 Roshni. All rights reserved.
import type { FastifyPluginAsync } from 'fastify';
import { queryPmsDb } from '../db/pms-db.js';

type TaskRow = {
  id: number;
  subject: string;
  type_name: string | null;
  status_name: string | null;
};

type UserRow = {
  id: number;
  firstname: string;
  lastname: string;
  login: string;
};

const searchRoute: FastifyPluginAsync = async (fastify) => {
  /**
   * GET /search/tasks?projectId=<id>&q=<query>
   *
   * Searches work packages by subject within a project.
   * Returns up to 15 matches ordered by relevance.
   */
  fastify.get('/search/tasks', async (request, reply) => {
    const { projectId, q } = request.query as {
      projectId?: string;
      q?: string;
    };

    if (!projectId) {
      return reply.code(400).send({
        error: 'projectId query parameter is required.',
      });
    }

    const pid = Number(projectId);
    if (Number.isNaN(pid)) {
      return reply.code(400).send({
        error: 'projectId must be a number.',
      });
    }

    const searchTerm = (q ?? '').trim();

    try {
      // When no query text, return recent tasks for the project.
      // When query text is provided, filter by subject ILIKE.
      const sql = searchTerm
        ? `
          SELECT
            wp.id,
            wp.subject,
            t.name  AS type_name,
            s.name  AS status_name
          FROM work_packages wp
          LEFT JOIN types    t ON t.id = wp.type_id
          LEFT JOIN statuses s ON s.id = wp.status_id
          WHERE wp.project_id = $1
            AND wp.subject ILIKE $2
          ORDER BY
            CASE WHEN wp.subject ILIKE $3 THEN 0 ELSE 1 END,
            wp.updated_at DESC NULLS LAST
          LIMIT 15;
        `
        : `
          SELECT
            wp.id,
            wp.subject,
            t.name  AS type_name,
            s.name  AS status_name
          FROM work_packages wp
          LEFT JOIN types    t ON t.id = wp.type_id
          LEFT JOIN statuses s ON s.id = wp.status_id
          WHERE wp.project_id = $1
          ORDER BY wp.updated_at DESC NULLS LAST
          LIMIT 15;
        `;

      const params = searchTerm
        ? [pid, `%${searchTerm}%`, `${searchTerm}%`]
        : [pid];

      const result = await queryPmsDb<TaskRow>(sql, params);

      return { tasks: result.rows };
    } catch (error) {
      fastify.log.error(error);
      return reply.code(500).send({
        error: 'Failed to search tasks.',
      });
    }
  });

  /**
   * GET /search/users?q=<query>
   *
   * Searches users by firstname, lastname, or login.
   * Returns up to 15 matches.
   */
  fastify.get('/search/users', async (request, reply) => {
    const { q } = request.query as { q?: string };

    const searchTerm = (q ?? '').trim();

    try {
      const sql = searchTerm
        ? `
          SELECT
            id,
            firstname,
            lastname,
            login
          FROM users
          WHERE status = 1
            AND type = 'User'
            AND (
              firstname ILIKE $1
              OR lastname ILIKE $1
              OR login ILIKE $1
              OR (firstname || ' ' || lastname) ILIKE $1
            )
          ORDER BY
            CASE WHEN firstname ILIKE $2 OR lastname ILIKE $2 THEN 0 ELSE 1 END,
            firstname, lastname
          LIMIT 15;
        `
        : `
          SELECT
            id,
            firstname,
            lastname,
            login
          FROM users
          WHERE status = 1
            AND type = 'User'
          ORDER BY firstname, lastname
          LIMIT 15;
        `;

      const params = searchTerm
        ? [`%${searchTerm}%`, `${searchTerm}%`]
        : [];

      const result = await queryPmsDb<UserRow>(sql, params);

      return { users: result.rows };
    } catch (error) {
      fastify.log.error(error);
      return reply.code(500).send({
        error: 'Failed to search users.',
      });
    }
  });
};

export default searchRoute;

// Copyright (c) 2026 Roshni. All rights reserved.
import { readFile } from 'node:fs/promises';
import type { FastifyPluginAsync } from 'fastify';

type Relationship = {
  table: string;
  column: string;
  references: string;
};

const relationshipsFileUrl = new URL(
  '../data/inferred_foreign_keys.json',
  import.meta.url,
);

const relationshipsRoute: FastifyPluginAsync = async (fastify) => {
  fastify.get('/relationships', async (_request, reply) => {
    try {
      const fileContents = await readFile(relationshipsFileUrl, 'utf8');
      const relationships = JSON.parse(fileContents) as Relationship[];

      return {
        relationships,
      };
    } catch (error) {
      fastify.log.error(error);
      return reply.code(500).send({
        error: 'Failed to fetch relationships',
      });
    }
  });
};

export default relationshipsRoute;

// Copyright (c) 2026 Roshni. All rights reserved.
import 'dotenv/config';

import process from 'node:process';
import Fastify from 'fastify';
import cors from '@fastify/cors';

import generateSqlRoute from './routes/generate-sql.js';
import queryRoute from './routes/query.js';
import executeSqlRoute from './routes/execute-sql.js';
import healthRoute from './routes/health.js';
import relationshipsRoute from './routes/relationships.js';
import schemaRoute from './routes/schema.js';
import projectsRoute from './routes/projects.js';
import searchRoute from './routes/search.js';
import { logger } from './utils/logger.js';
import { initAppDb } from './db/app-db.js';

const buildServer = () => {
  const fastify = Fastify({
    logger: true,
  });

  // Enable CORS for local development. Adjust origin in production.
  void fastify.register(cors, {
    origin: true,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE'],
  });

  fastify.register(generateSqlRoute);
  fastify.register(queryRoute);
  fastify.register(executeSqlRoute);
  fastify.register(healthRoute);
  fastify.register(relationshipsRoute);
  fastify.register(schemaRoute);
  fastify.register(projectsRoute);
  fastify.register(searchRoute);

  return fastify;
};

const start = async () => {
  try {
    await initAppDb();
    logger.info('Database initialized successfully');
  } catch (dbErr) {
    logger.error('Database initialization failed', { error: dbErr });
    process.exit(1);
  }

  const fastify = buildServer();
  const port = Number(process.env.PORT ?? 4000);
  const host = process.env.HOST ?? '0.0.0.0';

  try {
    await fastify.listen({ port, host });
    logger.info('Backend server started', { host, port });
  } catch (error) {
    logger.error('Backend server failed to start', { error, host, port });
    process.exit(1);
  }
};

void start();

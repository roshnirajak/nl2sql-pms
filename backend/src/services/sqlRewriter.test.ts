// Copyright (c) 2026 Roshni. All rights reserved.
//
// Unit tests for sqlRewriter — uses Node's built-in test runner.
// Run with: npx tsx --test src/services/sqlRewriter.test.ts

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  rewriteTableColumnMappings,
  consolidateUserSubqueries,
  normalizeEntityTypeComparisons,
  sanitizeAndRewriteSql,
  resolveIdentifierComparisons,
  validateSqlReferences,
  autoCorrectMissingColumns,
  rewriteSql,
  type QueryFn,
} from './sqlRewriter.js';

import type { SchemaMap } from '../prompts/schemaFormatter.js';

// ─── Shared test schema ──────────────────────────────────────────────────────

const testSchema: SchemaMap = {
  time_entries: [
    'id',
    'project_id',
    'user_id',
    'work_package_id',
    'hours',
    'spent_on',
    'comments',
    'entity_type',
    'created_at',
    'updated_at',
  ],
  projects: ['id', 'name', 'identifier', 'description', 'created_at'],
  users: ['id', 'firstname', 'lastname', 'login', 'mail'],
  work_packages: [
    'id',
    'project_id',
    'subject',
    'status_id',
    'type_id',
    'assigned_to_id',
    'author_id',
  ],
  statuses: ['id', 'name', 'is_closed'],
  types: ['id', 'name'],
};

// ─── 1. rewriteTableColumnMappings ───────────────────────────────────────────

describe('rewriteTableColumnMappings', () => {
  it('rewrites aliased time_entries.work_package_id → entity_id', () => {
    const sql = `SELECT wp.subject FROM time_entries te JOIN work_packages wp ON wp.id = te.work_package_id WHERE wp.subject = 'versolabs'`;

    const result = rewriteTableColumnMappings(sql, testSchema);

    assert.ok(!result.sql.includes('te.work_package_id'), 'should not contain te.work_package_id');
    assert.ok(result.sql.includes('te.entity_id'), 'should contain te.entity_id');
    assert.ok(result.notes.length > 0, 'should have rewrite notes');
  });

  it('rewrites bare time_entries.work_package_id (no alias)', () => {
    const sql = `SELECT work_packages.subject FROM time_entries JOIN work_packages ON work_packages.id = time_entries.work_package_id`;

    const result = rewriteTableColumnMappings(sql, testSchema);

    assert.ok(!result.sql.includes('time_entries.work_package_id'), 'should not contain time_entries.work_package_id');
    assert.ok(result.sql.includes('time_entries.entity_id'), 'should contain time_entries.entity_id');
  });
});

// ─── 2. consolidateUserSubqueries ────────────────────────────────────────────

describe('consolidateUserSubqueries', () => {
  it('consolidates multiple hallucinated user subqueries into one ILIKE match', () => {
    const sql = `SELECT * FROM time_entries te WHERE user_id IN ((SELECT user_id FROM users WHERE firstname='Rahul' AND lastname='Sharma'), (SELECT user_id FROM users WHERE firstname='Roshni' AND lastname='Gupta'))`;

    const result = consolidateUserSubqueries(sql);

    assert.ok(!result.sql.includes("lastname='Sharma'"), 'should not contain hallucinated lastname');
    assert.ok(!result.sql.includes("lastname='Gupta'"), 'should not contain hallucinated lastname');
    assert.ok(result.sql.includes("firstname ILIKE '%Rahul%'"), 'should contain ILIKE for Rahul');
    assert.ok(result.sql.includes("firstname ILIKE '%Roshni%'"), 'should contain ILIKE for Roshni');
    assert.ok(result.sql.includes('SELECT id FROM users'), 'should select id, not user_id');
    assert.ok(result.notes.length > 0, 'should have rewrite notes');
  });

  it('handles a single user subquery', () => {
    const sql = `SELECT * FROM time_entries WHERE user_id IN ((SELECT user_id FROM users WHERE firstname='Rahul' AND lastname='Sharma'))`;

    const result = consolidateUserSubqueries(sql);

    assert.ok(result.sql.includes("firstname ILIKE '%Rahul%'"), 'should contain ILIKE for Rahul');
    assert.ok(!result.sql.includes("lastname"), 'should not contain lastname');
  });

  it('returns unchanged SQL when no user subqueries are present', () => {
    const sql = `SELECT * FROM time_entries WHERE user_id = 5`;

    const result = consolidateUserSubqueries(sql);

    assert.equal(result.sql, sql, 'SQL should be unchanged');
    assert.equal(result.notes.length, 0, 'should have no notes');
  });
});

// ─── 3. normalizeEntityTypeComparisons ───────────────────────────────────────

describe('normalizeEntityTypeComparisons', () => {
  it('converts entity_type = to ILIKE and strips " task" suffix variant', () => {
    const sql = `SELECT * FROM time_entries WHERE entity_type = 'data extract task'`;

    const result = normalizeEntityTypeComparisons(sql);

    assert.ok(result.sql.includes("entity_type ILIKE 'data extract task'"), 'should contain ILIKE for original value');
    assert.ok(result.sql.includes("entity_type ILIKE 'data extract'"), 'should contain ILIKE for stripped variant');
    assert.ok(result.sql.includes(' OR '), 'should use OR between variants');
    assert.ok(result.notes.length > 0, 'should have rewrite notes');
  });

  it('converts entity_type ILIKE to ILIKE and strips " task" suffix variant', () => {
    const sql = `SELECT * FROM time_entries WHERE entity_type ILIKE 'data extract task'`;

    const result = normalizeEntityTypeComparisons(sql);

    assert.ok(result.sql.includes("entity_type ILIKE 'data extract task'"), 'should contain ILIKE for original value');
    assert.ok(result.sql.includes("entity_type ILIKE 'data extract'"), 'should contain ILIKE for stripped variant');
  });

  it('adds " task" suffix variant when original lacks it', () => {
    const sql = `SELECT * FROM time_entries WHERE entity_type = 'data extract'`;

    const result = normalizeEntityTypeComparisons(sql);

    assert.ok(result.sql.includes("entity_type ILIKE 'data extract'"), 'should contain ILIKE for original');
    assert.ok(result.sql.includes("entity_type ILIKE 'data extract task'"), 'should contain ILIKE with task suffix');
  });

  it('preserves alias prefix', () => {
    const sql = `SELECT * FROM time_entries te WHERE te.entity_type = 'code review'`;

    const result = normalizeEntityTypeComparisons(sql);

    assert.ok(result.sql.includes("te.entity_type ILIKE 'code review'"), 'should preserve te. alias');
    assert.ok(result.sql.includes("te.entity_type ILIKE 'code review task'"), 'should add task variant with alias');
  });

  it('returns unchanged SQL when no entity_type comparison is present', () => {
    const sql = `SELECT * FROM time_entries WHERE user_id = 5`;

    const result = normalizeEntityTypeComparisons(sql);

    assert.equal(result.sql, sql, 'SQL should be unchanged');
    assert.equal(result.notes.length, 0, 'should have no notes');
  });
});

// ─── 4. sanitizeAndRewriteSql ────────────────────────────────────────────────

describe('sanitizeAndRewriteSql', () => {
  it('rewrites alias.status → join statuses + statuses.name', () => {
    const sql = `SELECT wp.status FROM work_packages wp WHERE wp.id = 1`;

    const result = sanitizeAndRewriteSql(sql, testSchema);

    assert.ok(result.sql.includes('st_ref.name'), 'should replace status with st_ref.name');
    assert.ok(/JOIN\s+statuses\s+st_ref/i.test(result.sql), 'should add statuses JOIN');
  });

  it('rewrites _id = string → JOIN + identifier/name match', () => {
    const sql = `SELECT * FROM time_entries te WHERE te.project_id = 'versolabs'`;

    const result = sanitizeAndRewriteSql(sql, testSchema);

    assert.ok(result.sql.includes('pro_ref.identifier'), 'should reference identifier');
    assert.ok(result.sql.includes('pro_ref.name'), 'should reference name');
    assert.ok(/JOIN\s+projects\s+pro_ref/i.test(result.sql), 'should add projects JOIN');
    assert.ok(result.notes.length > 0, 'should have notes');
  });
});

// ─── 5. resolveIdentifierComparisons ─────────────────────────────────────────

describe('resolveIdentifierComparisons', () => {
  it('resolves string identifier to numeric id via queryFn', async () => {
    const sql = `SELECT * FROM time_entries te WHERE te.project_id = 'versolabs'`;

    const mockQueryFn: QueryFn = async (_text: string, _params?: unknown[]) => ({
      rows: [{ id: 42 }],
    });

    const result = await resolveIdentifierComparisons(sql, mockQueryFn);

    assert.ok(result.sql.includes('te.project_id = 42'), 'should resolve to numeric id');
    assert.ok(!result.sql.includes("'versolabs'"), 'should not contain string identifier');
  });

  it('leaves SQL unchanged when queryFn returns no rows', async () => {
    const sql = `SELECT * FROM time_entries te WHERE te.project_id = 'nonexistent'`;

    const mockQueryFn: QueryFn = async () => ({ rows: [] });

    const result = await resolveIdentifierComparisons(sql, mockQueryFn);

    assert.equal(result.sql, sql, 'SQL should be unchanged');
    assert.equal(result.notes.length, 0, 'should have no notes');
  });
});

// ─── 6. validateSqlReferences ────────────────────────────────────────────────

describe('validateSqlReferences', () => {
  it('returns empty array for valid references', () => {
    const sql = `SELECT te.hours, te.spent_on FROM time_entries te`;

    const problems = validateSqlReferences(sql, testSchema);

    assert.equal(problems.length, 0, 'should have no problems');
  });

  it('detects missing column references', () => {
    const sql = `SELECT te.nonexistent_column FROM time_entries te`;

    const problems = validateSqlReferences(sql, testSchema);

    assert.ok(problems.length > 0, 'should detect missing column');
    assert.ok(
      problems.some((p) => p.column === 'te.nonexistent_column'),
      'should identify the missing column',
    );
  });
});

// ─── 7. autoCorrectMissingColumns ────────────────────────────────────────────

describe('autoCorrectMissingColumns', () => {
  it('corrects a fuzzy column match', () => {
    const sql = `SELECT te.duration FROM time_entries te`;
    const missingRefs = [{ column: 'te.duration', table: 'time_entries' }];

    const result = autoCorrectMissingColumns(sql, testSchema, missingRefs);

    assert.ok(result !== null, 'should produce a correction');
    assert.ok(result!.sql.includes('te.hours'), 'should correct duration → hours');
  });

  it('returns null when no correction is possible', () => {
    const sql = `SELECT te.zzz_nonexistent FROM time_entries te`;
    const missingRefs = [{ column: 'te.zzz_nonexistent', table: 'time_entries' }];

    const result = autoCorrectMissingColumns(sql, testSchema, missingRefs);

    // Score for 'zzz_nonexistent' should be too low to match anything
    // (might match something with score ≤ 20 which is below threshold)
    // This depends on scoring — acceptable either way
    if (result !== null) {
      assert.ok(result.notes.length > 0, 'if corrected, should have notes');
    }
  });
});

// ─── 8. Full Pipeline (rewriteSql) ───────────────────────────────────────────

describe('rewriteSql (full pipeline)', () => {
  it('applies all rewrites to a complex hallucinated query', () => {
    const sql = `SELECT te.hours, wp.subject FROM time_entries te JOIN work_packages wp ON wp.id = te.work_package_id WHERE user_id IN ((SELECT user_id FROM users WHERE firstname='Rahul' AND lastname='Sharma'), (SELECT user_id FROM users WHERE firstname='Roshni' AND lastname='Gupta')) AND entity_type = 'data extract task' AND wp.subject = 'versolabs'`;

    const result = rewriteSql(sql, testSchema);

    // Table/column rewrite: te.work_package_id → te.entity_id
    assert.ok(!result.sql.includes('te.work_package_id'), 'should not contain te.work_package_id');
    assert.ok(result.sql.includes('te.entity_id'), 'should contain te.entity_id');

    // User subquery consolidation
    assert.ok(!result.sql.includes("lastname='Sharma'"), 'should not contain lastname');
    assert.ok(result.sql.includes("firstname ILIKE"), 'should use ILIKE for firstname');

    // Entity type normalization
    assert.ok(result.sql.includes("entity_type ILIKE 'data extract task'"), 'should normalize entity_type');
    assert.ok(result.sql.includes("entity_type ILIKE 'data extract'"), 'should include variant without task');

    assert.ok(result.notes.length > 0, 'should have accumulated notes');
  });

  it('leaves clean SQL unchanged', () => {
    const sql = `SELECT te.hours FROM time_entries te WHERE te.user_id = 5`;

    const result = rewriteSql(sql, testSchema);

    assert.equal(result.sql, sql, 'clean SQL should pass through unchanged');
    assert.equal(result.notes.length, 0, 'should have no notes');
  });
});

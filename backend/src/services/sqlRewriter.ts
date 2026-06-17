// Copyright (c) 2026 Roshni. All rights reserved.
//
// SQL Rewrite Pipeline — fixes common LLM hallucination patterns before execution.
//
// Pipeline order:
//   1. rewriteTableColumnMappings   — static table/column corrections
//   2. consolidateUserSubqueries    — fix hallucinated user subqueries
//   3. normalizeEntityTypeComparisons — ILIKE + variant matching
//   4. sanitizeAndRewriteSql        — boolean-in-SELECT, id-string, status rewrites
//   5. resolveIdentifierComparisons — async DB lookup to resolve strings → numeric ids
//
// Each stage is exported individually for unit testing.

import type { SchemaMap } from '../prompts/schemaFormatter.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export type RewriteResult = {
  sql: string;
  notes: string[];
};

/** Signature for a function that can execute a read-only query against the PMS DB. */
export type QueryFn = (
  text: string,
  params?: unknown[],
) => Promise<{ rows: Array<Record<string, unknown>> }>;

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Build alias → table map from FROM and JOIN clauses in a SQL string. */
export const buildAliasMap = (sql: string): Record<string, string> => {
  const aliasRegex =
    /\bFROM\s+([\w\.]+)(?:\s+AS)?\s+([a-zA-Z_][\w]*)|\bJOIN\s+([\w\.]+)(?:\s+AS)?\s+([a-zA-Z_][\w]*)/gi;
  const map: Record<string, string> = {};
  let m: RegExpExecArray | null;
  while ((m = aliasRegex.exec(sql))) {
    if (m[1] && m[2]) map[m[2]] = m[1].split('.').pop() as string;
    if (m[3] && m[4]) map[m[4]] = m[3].split('.').pop() as string;
  }
  return map;
};

// ─── 1. Table / Column Mapping Rewrites ───────────────────────────────────────

/**
 * Rewrite known wrong table/column references.
 *
 * Currently handles:
 *   - `time_entries.work_package_id` → `time_entries.entity_id`
 */
export const rewriteTableColumnMappings = (
  sql: string,
  _schema: SchemaMap,
): RewriteResult => {
  let rewritten = sql;
  const notes: string[] = [];
  const aliasMap = buildAliasMap(rewritten);

  // Collect all aliases (and the bare table name) that refer to time_entries
  const teIdentifiers: string[] = Object.entries(aliasMap)
    .filter(([, t]) => t === 'time_entries')
    .map(([a]) => a);
  teIdentifiers.push('time_entries');

  let rewrittenPackageId = false;
  for (const teId of teIdentifiers) {
    const escapedId = teId.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
    const regex = new RegExp(`\\b${escapedId}\\.work_package_id\\b`, 'gi');
    if (regex.test(rewritten)) {
      rewritten = rewritten.replace(regex, `${teId}.entity_id`);
      rewrittenPackageId = true;
    }
  }

  if (rewrittenPackageId) {
    notes.push('Rewrote time_entries.work_package_id → entity_id');
  }

  return { sql: rewritten, notes };
};

// ─── 2. Consolidate User Subqueries ──────────────────────────────────────────

/**
 * Detect model-generated `user_id IN ((SELECT user_id FROM users WHERE
 * firstname='X' AND lastname='Y'), (...))` patterns and replace with a single
 * consolidated subquery using `users.id` and case-insensitive firstname
 * matching.
 *
 * The original implementation had a critical bug: the regex instance was
 * exhausted by the while-loop and then reused for `sql.search()`, which
 * always returned -1. This version uses fresh regex instances.
 */
export const consolidateUserSubqueries = (sql: string): RewriteResult => {
  let rewritten = sql;
  const notes: string[] = [];

  try {
    // Use a fresh regex for scanning individual subqueries
    const scanRegex =
      /\(\s*SELECT\s+(?:user_id|id)\s+FROM\s+users\s+WHERE\s+([^\)]+)\s*\)/gi;
    const conditions: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = scanRegex.exec(sql))) {
      if (m[1]) conditions.push(m[1]);
    }

    if (conditions.length === 0) return { sql, notes };

    // Extract firstnames from each WHERE clause (discard lastnames)
    const firstnames: string[] = [];
    for (const cond of conditions) {
      const fnMatch = cond.match(/firstname\s*(?:=|\bLIKE\b|\bILIKE\b)\s*'([^']+)'/i);
      if (fnMatch?.[1]) firstnames.push(fnMatch[1]);
    }

    if (firstnames.length === 0) return { sql, notes };

    // Build the replacement clause
    const fnameConds = firstnames
      .map((f) => {
        const escaped = f.replace(/'/g, "''");
        const withWildcards = (escaped.startsWith('%') || escaped.endsWith('%')) ? escaped : `%${escaped}%`;
        return `firstname ILIKE '${withWildcards}'`;
      })
      .join(' OR ');
    const replacement = `user_id IN (SELECT id FROM users WHERE ${fnameConds})`;

    // Use a FRESH regex to find the first subquery match position
    const freshRegex =
      /\(\s*SELECT\s+(?:user_id|id)\s+FROM\s+users\s+WHERE\s+[^\)]+\s*\)/gi;
    const firstMatchResult = freshRegex.exec(sql);
    if (!firstMatchResult) return { sql, notes };

    const firstMatchIndex = firstMatchResult.index;
    const preSpan = sql.slice(0, firstMatchIndex);

    // Find the `user_id IN (` that precedes the first subquery
    // Check for both `user_id IN (` and `user_id IN(` patterns
    const userInPatterns = ['user_id IN (', 'user_id IN('];
    let userInIndex = -1;
    for (const pattern of userInPatterns) {
      const idx = preSpan.lastIndexOf(pattern);
      if (idx > userInIndex) userInIndex = idx;
    }

    // Also try case-insensitive search
    if (userInIndex === -1) {
      const lowerPre = preSpan.toLowerCase();
      for (const pattern of ['user_id in (', 'user_id in(']) {
        const idx = lowerPre.lastIndexOf(pattern);
        if (idx > userInIndex) userInIndex = idx;
      }
    }

    if (userInIndex === -1) {
      // Fallback: replace each individual subquery with an id-based firstname ILIKE
      const fallbackRegex =
        /\(\s*SELECT\s+(?:user_id|id)\s+FROM\s+users\s+WHERE\s+[^\)]+\s*\)/gi;
      rewritten = rewritten.replace(
        fallbackRegex,
        `(SELECT id FROM users WHERE ${fnameConds})`,
      );
      notes.push(
        `Consolidated ${firstnames.length} user subqueries (fallback: individual replacement)`,
      );
      return { sql: rewritten, notes };
    }

    // Find the matching closing parenthesis for the outer `user_id IN (...)`
    let depth = 0;
    let endIndex = -1;
    // Start scanning from the opening '(' of `IN (`
    const openParenIdx = sql.indexOf('(', userInIndex + 'user_id IN'.length);
    if (openParenIdx === -1) return { sql, notes };

    for (let i = openParenIdx; i < sql.length; i++) {
      const ch = sql[i];
      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) {
          endIndex = i + 1;
          break;
        }
      }
    }

    if (endIndex === -1) return { sql, notes };

    rewritten = sql.slice(0, userInIndex) + replacement + sql.slice(endIndex);
    notes.push(
      `Consolidated ${firstnames.length} user subqueries → firstname ILIKE match`,
    );
  } catch {
    return { sql, notes };
  }

  return { sql: rewritten, notes };
};

// ─── 3. Normalize Entity Type Comparisons ────────────────────────────────────

/**
 * Make `entity_type` comparisons case-insensitive (ILIKE) and add a variant
 * without the trailing " task" suffix (and vice versa). This handles the common
 * hallucination where the model generates `'data extract task'` when the DB
 * stores `'data extract'`, or the reverse.
 */
export const normalizeEntityTypeComparisons = (sql: string): RewriteResult => {
  let rewritten = sql;
  const notes: string[] = [];

  try {
    const etRegex = /([a-zA-Z_][\w]*)?\.?entity_type\s*(?:=|\bLIKE\b|\bILIKE\b)\s*'([^']+)'/gi;
    let matched = false;

    rewritten = rewritten.replace(etRegex, (_full, alias: string | undefined, val: string) => {
      matched = true;
      const a = alias ? `${alias}.` : '';
      const v = val.trim();
      const escaped = v.replace(/'/g, "''");
      const parts: string[] = [];

      // Primary case-insensitive match
      parts.push(`${a}entity_type ILIKE '${escaped}'`);

      const lower = v.toLowerCase();
      if (lower.endsWith(' task')) {
        // Strip trailing " task" as an alternative
        const alt = v.slice(0, -5).trim();
        if (alt) parts.push(`${a}entity_type ILIKE '${alt.replace(/'/g, "''")}'`);
      } else {
        // Add " task" suffix as an alternative
        parts.push(`${a}entity_type ILIKE '${escaped} task'`);
      }

      return `(${parts.join(' OR ')})`;
    });

    if (matched) {
      notes.push('Normalized entity_type comparisons to ILIKE with variants');
    }
  } catch {
    return { sql, notes };
  }

  return { sql: rewritten, notes };
};

// ─── 4. Sanitize & Rewrite (boolean-in-SELECT, id-string, status) ────────────

/**
 * Clean up common model mistakes:
 *   - Boolean expressions inside SELECT → moved to WHERE
 *   - Comparisons of `_id` columns to string identifiers → JOIN + name match
 *   - `alias.status` references → JOIN statuses + `statuses.name`
 */
export const sanitizeAndRewriteSql = (
  sql: string,
  schema: SchemaMap,
): RewriteResult => {
  let rewritten = sql;
  const notes: string[] = [];

  // ── Move boolean expressions from SELECT into WHERE ──
  const selectMatch = rewritten.match(/SELECT\s+([\s\S]*?)\bFROM\b/i);
  if (selectMatch?.[1]) {
    const selectList = selectMatch[1];
    const exprRegex = /([\w\.\"]+\s*(?:=|IN)\s*\(?[^,\)]+\)?)/gi;
    const exprs: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = exprRegex.exec(selectList))) {
      if (m[1]) exprs.push(m[1].trim());
    }

    if (exprs.length > 0) {
      let newSelect: string = selectList;
      for (const e of exprs) {
        newSelect = newSelect.replace(e, '');
      }
      newSelect = newSelect
        .replace(/,+/g, ',')
        .replace(/\(,|,\)/g, (s) => s.replace(',', ''));
      rewritten = rewritten.replace(selectList, newSelect);

      const whereMatch = rewritten.match(/\bWHERE\b([\s\S]*)/i);
      const whereAppend = exprs.join(' AND ');
      if (whereMatch) {
        rewritten = rewritten.replace(
          /\bWHERE\b([\s\S]*)/i,
          (full) => `${full.trim()} AND ${whereAppend}`,
        );
      } else {
        rewritten = rewritten.replace(
          /(ORDER\s+BY|LIMIT|$)/i,
          (full) => `WHERE ${whereAppend} ${full}`,
        );
      }

      notes.push('Moved boolean expressions from SELECT into WHERE');
    }
  }

  // ── Replace _id = 'string' with JOIN + name/identifier match ──
  const idCompareRegex = /([\w]+)\.([\w]+)\s*(?:=|\bLIKE\b|\bILIKE\b)\s*'([^']+)'/gi;
  const idMap: Record<string, string> = {
    project_id: 'projects',
    user_id: 'users',
    work_package_id: 'work_packages',
    journal_id: 'journals',
    version_id: 'versions',
    status_id: 'statuses',
    type_id: 'types',
  };

  const joinsToAdd: Record<string, string> = {};
  rewritten = rewritten.replace(idCompareRegex, (full, alias: string, col: string, val: string) => {
    if (!col.endsWith('_id')) return full;
    const refTable = idMap[col];
    if (!refTable) return full;

    const refAlias = `${refTable.slice(0, 3)}_ref`;
    if (!new RegExp(`JOIN\\s+${refTable}`, 'i').test(rewritten)) {
      joinsToAdd[refAlias] =
        `JOIN ${refTable} ${refAlias} ON ${refAlias}.id = ${alias}.${col}`;
    }

    notes.push(
      `Rewrote ${alias}.${col}='${val}' to ${refAlias}.identifier/name match`,
    );
    return `(${refAlias}.identifier = '${val}' OR ${refAlias}.name = '${val}')`;
  });

  // Inject joins after the main FROM clause if needed
  if (Object.keys(joinsToAdd).length > 0) {
    rewritten = rewritten.replace(
      /\bFROM\b([\s\S]*?)(\bWHERE\b|\bORDER\b|\bLIMIT\b|$)/i,
      (_full, fromPart: string, tail: string) => {
        const joinText = '\n' + Object.values(joinsToAdd).join('\n');
        return `FROM${fromPart}${joinText} ${tail}`;
      },
    );
  }

  // ── Detect alias.status → JOIN statuses + statuses.name ──
  const aliasMap = buildAliasMap(rewritten);
  for (const aliasKey of Object.keys(aliasMap)) {
    const tableName = aliasMap[aliasKey];
    if (!tableName) continue;

    if (new RegExp(`\\b${aliasKey}\\.status\\b`, 'i').test(rewritten)) {
      if (
        schema[tableName] &&
        (schema[tableName] as string[]).includes('status_id')
      ) {
        const statusAlias = 'st_ref';
        if (!/JOIN\s+statuses/i.test(rewritten)) {
          rewritten = rewritten.replace(
            /\bFROM\b([\s\S]*?)(\bWHERE\b|\bORDER\b|\bLIMIT\b|$)/i,
            (_full, fromPart: string, tail: string) =>
              `FROM${fromPart}\nJOIN statuses ${statusAlias} ON ${statusAlias}.id = ${aliasKey}.status_id ${tail}`,
          );
        }

        rewritten = rewritten.replace(
          new RegExp(`${aliasKey}\\.status`, 'gi'),
          `${statusAlias}.name`,
        );
        notes.push('Rewrote alias.status → join statuses and use statuses.name');
      }
    }
  }

  return { sql: rewritten, notes };
};

// ─── 5. Resolve Identifier Comparisons (async, DB-dependent) ──────────────────

/**
 * Query the PMS DB to resolve string identifier comparisons to numeric IDs.
 * Accepts a `queryFn` so it can be tested without a live database.
 */
export const resolveIdentifierComparisons = async (
  sql: string,
  queryFn: QueryFn,
): Promise<RewriteResult> => {
  let rewritten = sql;
  const notes: string[] = [];

  const idCompareRegex = /([\w]+)\.([\w]+)\s*(?:=|\bLIKE\b|\bILIKE\b)\s*'([^']+)'/gi;
  const idMap: Record<string, string> = {
    project_id: 'projects',
    user_id: 'users',
    work_package_id: 'work_packages',
    journal_id: 'journals',
    version_id: 'versions',
    status_id: 'statuses',
    type_id: 'types',
  };

  let m: RegExpExecArray | null;
  const replacements: Array<{ original: string; replacement: string }> = [];
  while ((m = idCompareRegex.exec(sql))) {
    const alias = m[1];
    const col = m[2];
    const val = m[3];
    if (!alias || !col || !val) continue;
    if (!col.endsWith('_id')) continue;
    const refTable = idMap[col];
    if (!refTable) continue;

    try {
      const res = await queryFn(
        `SELECT id FROM ${refTable} WHERE identifier = $1 OR name = $1 LIMIT 1`,
        [val],
      );
      if (res.rows.length > 0) {
        const id = res.rows[0]!['id'];
        replacements.push({
          original: m[0],
          replacement: `${alias}.${col} = ${id}`,
        });
        notes.push(`Resolved ${alias}.${col}='${val}' → ${id}`);
      }
    } catch {
      // Identifier resolution query failed — skip silently
    }
  }

  for (const r of replacements) {
    rewritten = rewritten.replace(r.original, r.replacement);
  }

  return { sql: rewritten, notes };
};

// ─── 6. Validate SQL References Against Schema ───────────────────────────────

export type MissingRef = {
  column: string;
  table?: string;
  suggestion?: string;
};

/**
 * Check that every `alias.column` reference in the SQL actually exists in the
 * discovered schema. Returns a list of missing references with suggestions.
 */
export const validateSqlReferences = (
  sql: string,
  schemaMap: SchemaMap,
): MissingRef[] => {
  const problems: MissingRef[] = [];
  const aliasMap = buildAliasMap(sql);

  const colRegex = /([a-zA-Z_][\w]*)\.([a-zA-Z_][\w]*)/g;
  let m: RegExpExecArray | null;
  while ((m = colRegex.exec(sql))) {
    const left = m[1];
    const col = m[2];
    if (!left || !col) continue;
    const table = aliasMap[left] ?? left;
    const cols = schemaMap[table];
    if (!cols || !cols.includes(col)) {
      const ref: MissingRef = { column: `${left}.${col}`, table };
      if (col === 'status' && schemaMap[table]?.includes('status_id')) {
        ref.suggestion = `Join \`statuses\` and use \`statuses.name\` or \`statuses.is_closed\` (e.g., JOIN statuses s ON s.id = ${left}.status_id)`;
      } else if (col.endsWith('_id')) {
        const refTable = col.replace(/_id$/, 's');
        if (schemaMap[refTable])
          ref.suggestion = `Did you mean to join \`${refTable}\`? (e.g., JOIN ${refTable} r ON r.id = ${left}.${col})`;
      }
      problems.push(ref);
    }
  }

  return problems;
};

// ─── 7. Auto-Correct Missing Columns ─────────────────────────────────────────

/**
 * Fuzzy-match missing column names against the schema and return corrected SQL
 * if all missing references can be resolved. Returns null if correction fails.
 */
export const autoCorrectMissingColumns = (
  sql: string,
  schema: SchemaMap,
  missingRefs: MissingRef[],
): { sql: string; notes: string[] } | null => {
  let corrected = sql;
  const notes: string[] = [];

  const synonyms: Record<string, string[]> = {
    description: ['comments', 'notes', 'description', 'details'],
    username: ['login', 'firstname', 'lastname', 'mail', 'email'],
    name: ['subject', 'title', 'name'],
    start_date: ['spent_on', 'start_date', 'created_on', 'spent_on_date'],
    end_date: ['spent_on', 'end_date', 'updated_on'],
    duration: ['hours', 'spent_hours', 'duration', 'estimated_hours', 'time'],
  };

  const findBest = (
    missing: string,
    candidates: string[],
  ): { best: string | null; score: number } => {
    const mlc = missing.toLowerCase();
    let best: string | null = null;
    let bestScore = 0;

    for (const c of candidates) {
      const lc = c.toLowerCase();
      let s = 0;
      if (lc === mlc) s += 100;
      if (lc.includes(mlc) || mlc.includes(lc)) s += 40;
      if (mlc.includes('date') && lc.includes('date')) s += 20;
      if (mlc.includes('start') && lc.includes('spent')) s += 20;
      if (
        mlc.includes('duration') &&
        (lc.includes('hours') || lc.includes('duration'))
      )
        s += 30;

      for (const [k, syns] of Object.entries(synonyms)) {
        if (mlc.includes(k)) {
          for (const syn of syns) {
            if (lc.includes(syn)) s += 25;
          }
        }
      }
      if (lc.endsWith('_id')) s += 1;

      if (s > bestScore) {
        bestScore = s;
        best = c;
      }
    }

    return { best, score: bestScore };
  };

  for (const miss of missingRefs) {
    try {
      const parts = miss.column.split('.');
      const left = parts[0]!;
      const col = parts[1];
      if (!col) continue;
      const table = miss.table;
      if (!table) continue;
      const candidates = schema[table] ?? [];
      if (candidates.length === 0) continue;

      const { best, score } = findBest(col, candidates);
      if (best && score > 20 && best.toLowerCase() !== col.toLowerCase()) {
        const pattern = new RegExp(
          `${left.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}\\.${col.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}`,
          'g',
        );
        corrected = corrected.replace(pattern, `${left}.${best}`);
        notes.push(`Replaced ${left}.${col} → ${left}.${best}`);
      }
    } catch {
      // Skip single-column correction failures
    }
  }

  if (notes.length === 0) return null;

  // Re-validate corrected SQL
  const newMissing = validateSqlReferences(corrected, schema);
  if (newMissing.length > 0) return null;

  return { sql: corrected, notes };
};

// ─── Orchestrated Pipeline ───────────────────────────────────────────────────

export type FullRewriteResult = {
  sql: string;
  notes: string[];
  missingRefs: MissingRef[];
};

/**
 * Run the full SQL rewrite pipeline (synchronous stages only).
 * The caller should run `resolveIdentifierComparisons` separately if DB access
 * is available.
 *
 * Returns the rewritten SQL, accumulated notes, and any remaining missing refs.
 */
export const rewriteSql = (
  rawSql: string,
  schema: SchemaMap,
): FullRewriteResult => {
  const allNotes: string[] = [];

  // Stage 1: Table/column mapping rewrites
  const step1 = rewriteTableColumnMappings(rawSql, schema);
  allNotes.push(...step1.notes);

  // Stage 2: Consolidate user subqueries
  const step2 = consolidateUserSubqueries(step1.sql);
  allNotes.push(...step2.notes);

  // Stage 3: Normalize entity_type comparisons
  const step3 = normalizeEntityTypeComparisons(step2.sql);
  allNotes.push(...step3.notes);

  // Stage 4: General sanitization (boolean-in-SELECT, id-string, status)
  const step4 = sanitizeAndRewriteSql(step3.sql, schema);
  allNotes.push(...step4.notes);

  // Validate references on the fully rewritten SQL
  const missingRefs = validateSqlReferences(step4.sql, schema);

  return {
    sql: step4.sql,
    notes: allNotes,
    missingRefs,
  };
};

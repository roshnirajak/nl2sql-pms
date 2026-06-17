// Copyright (c) 2026 Roshni. All rights reserved.
import { detectIntent, type SqlIntent } from './intentDetector.js';

const businessDomainSection = `The database belongs to an OpenProject-based project management system.

Important entities:
- projects: software projects
- work_packages: tasks, bugs, stories, and features
- journals: comments, updates, and activity history
- work_package_journals: historical changes for work packages
- users: team members
- statuses: current state of work packages
- types: work package categories such as bug, story, or feature
- versions: milestones, releases, or target versions
- time_entries: logged work and effort`;

const businessRulesSection = `- projects is the parent entity for most operational reporting.
- work_packages is the main task table and usually contains current task state.
- work_packages.subject is the human-readable title, name, or subject of the task/work package.
- work_packages.project_id joins to projects.id.
- work_packages.status_id joins to statuses.id.
- work_packages.type_id joins to types.id.
- work_packages.version_id joins to versions.id.
- work_packages.assigned_to_id, work_packages.responsible_id, and work_packages.author_id refer to users.
- work_packages.parent_id refers to the parent work package. Use this to find child tasks: SELECT * FROM work_packages WHERE parent_id = <parent_wp_id>.
- work_package_journals stores historical snapshots of work package fields such as subject, status_id, assigned_to_id, version_id, author_id, done_ratio, due_date, start_date, remaining_hours, and story_points.
- journals stores comments and activity records.
  - CRITICAL: The join columns are journals.journable_type and journals.journable_id (NOT journalized_type or journalized_id).
  - For work package activity: journals.journable_type = 'WorkPackage' AND journals.journable_id = work_packages.id.
- journals.user_id refers to the user who created the activity or comment, and journals.notes contains comment text.
- statuses.name is the human-readable workflow state and statuses.is_closed indicates closed/completed style states.
- users.firstname, users.lastname, users.login, and users.mail are the main user identity columns.
- versions belongs to a project through versions.project_id and can represent milestones or releases.
- time_entries links logged effort through time_entries.project_id, time_entries.user_id, and time_entries.entity_id (which joins to work_packages.id where time_entries.entity_type = 'WorkPackage'). Note: time_entries.work_package_id is empty/NULL, so ALWAYS use time_entries.entity_id instead of time_entries.work_package_id.
- time_entries.hours contains the number of hours logged, time_entries.spent_on is the date.
- For project-level reporting, prefer project name matching on projects.name and also consider projects.identifier when the question uses a project code.
- Prefer created_at, updated_at, due_date, spent_on, effective_date, and journal created_at columns for time-based filters depending on the table involved.`;

const sqlRulesSection = `- PostgreSQL only
- Return ONLY SQL
- No markdown
- No explanations
- No code fences
- Generate a single query
- Prefer explicit JOINs
- Use LIMIT 50 unless the user requests otherwise
- Never generate DROP, DELETE, UPDATE, INSERT, ALTER, or TRUNCATE
- SELECT statements only
- If the user asks to delete, update, insert, drop, alter, or truncate data, do not generate a write query
- For destructive requests, return a safe SELECT query that shows the rows the user appears to be referring to`;

// Additional strict rules to avoid common model mistakes
const sqlSafetyAddendum = `
- STRICT: Never use implicit or convenience shorthand columns or assumptions.
  - Do NOT reference shortcut columns such as "wp.status" or any column that is not explicitly listed in the provided SCHEMA section.
  - If you need a task's status, always JOIN the \`statuses\` table (e.g. \`JOIN statuses s ON s.id = work_packages.status_id\`) and use \`s.name\` or \`s.is_closed\`.

- CRITICAL column name rules for journals:
  - The correct columns are \`journals.journable_type\` and \`journals.journable_id\`.
  - Do NOT use \`journalized_type\`, \`journalized_id\`, or any other variant.
  - For work package journals: \`journals.journable_type = 'WorkPackage' AND journals.journable_id = wp.id\`.

- Time Entries and Task/Work Package filtering:
  - \`time_entries.entity_type\` is NOT the subject, title, or type of the task. It is a polymorphic type column that always contains the string literal value 'WorkPackage'. Never compare \`time_entries.entity_type\` to user-specified task names or subjects.
  - When the question asks for time entries of a specific task, work package, or subject (e.g., "data extract task", "bug fix", or specific task descriptions), you MUST JOIN the \`work_packages\` table (e.g., \`JOIN work_packages wp ON te.entity_id = wp.id\`) and compare the task name against the \`work_packages.subject\` column (e.g., \`wp.subject ILIKE '%data extract%'\`).

- Case-Insensitive Matching (ILIKE):
  - Always use case-insensitive comparisons (\`ILIKE\`) for all human-readable string filters like project names, user names, statuses, or category/entity types. Do NOT use exact-case comparison (\`=\`).
  - For user names (firstname, lastname), ALWAYS use wildcard matching with the \`%\` character before and after the name (e.g., \`users.firstname ILIKE '%rahul%'\`).
  - EXCEPTION: If the ENTITY CONTEXT section provides an exact numeric ID for an entity, use that ID directly (e.g., \`users.id = 44\`). Do NOT use ILIKE when an exact ID is provided.

- Logical OR for Multiple Entities (e.g. "User A and User B"):
  - When filtering by multiple alternatives (e.g. "time entries of rahul and roshni"), since a single record only belongs to one user/project/status, this is a logical OR.
  - JOIN the target table ONCE and use OR (e.g., \`JOIN users u ON te.user_id = u.id WHERE (u.firstname ILIKE '%rahul%' OR u.firstname ILIKE '%roshni%')\`).
  - NEVER join the target table multiple times (e.g., as \`u1\` and \`u2\` with an \`AND\` condition on their names) because a single entry cannot have two different users, which yields zero results.

- IDs vs names:
  - Never compare an "*_id" column to a human-readable string. Do NOT generate SQL like "projects.id = 'versolabs'" or "work_packages.project_id = 'my-project'".
  - Instead, JOIN the referenced table and compare against its human fields (\`projects.identifier\` or \`projects.name\`), or resolve the identifier to a numeric id before comparing.

- SELECT list rules:
  - Do NOT put boolean/filter expressions (e.g., "col = 'x'", "col IN (...)") inside the SELECT list. Filters belong in WHERE.

- Schema safety:
  - Always use the SCHEMA section as the source of truth. If a column or table is not present in SCHEMA, do not reference it.
  - Prefer explicit JOINs and fully-qualified column names (\`table.column\`) using tables listed in the SCHEMA.

- If you are uncertain about how to join to a referenced entity, prefer returning a conservative SELECT that lists the primary keys so the caller can inspect the schema and request a refined query.
`;

const genericSpecialRules = `- Use the schema exactly as provided.
- Map user words like task, bug, story, and feature to work_packages when appropriate.
- When filtering by a specific task name, subject, category, title, or description (e.g., "data extract task"), always compare against work_packages.subject (e.g., wp.subject ILIKE '%data extract%'). Do NOT compare task names/subjects against projects.name or time_entries.entity_type.
- When joining \`time_entries\` to \`work_packages\`, always use \`time_entries.entity_id = work_packages.id\` instead of \`time_entries.work_package_id = work_packages.id\`.
- Map user words like comment, update, history, activity, and note to journals or work_package_journals when appropriate.
- Prefer accurate filtering, sorting, and joins over broad SELECT * queries unless the user explicitly wants everything.
- Use real OpenProject join paths instead of guessing shortcut relationships.`;

const intentInstructions: Record<SqlIntent, string> = {
  TASK_UPDATE: `- This is a TASK UPDATE query. The user wants a comprehensive update about a specific task (work package).
- You MUST include ALL of the following in the query using UNION ALL to combine different update types:

  SECTION 1 — Comments/Notes:
  SELECT 'Comment' AS update_type, j.created_at AS update_time, u.firstname || ' ' || u.lastname AS updated_by, j.notes AS detail
  FROM journals j
  JOIN users u ON u.id = j.user_id
  WHERE j.journable_type = 'WorkPackage' AND j.journable_id = <task_id>
    AND j.notes IS NOT NULL AND j.notes != ''

  SECTION 2 — Time Entries:
  SELECT 'Time Entry' AS update_type, te.created_at AS update_time, u.firstname || ' ' || u.lastname AS updated_by, 'Logged ' || te.hours || ' hours on ' || te.spent_on AS detail
  FROM time_entries te
  JOIN users u ON u.id = te.user_id
  WHERE te.entity_id = <task_id>

  SECTION 3 — Status Changes (via work_package_journals):
  SELECT 'Status Change' AS update_type, j.created_at AS update_time, u.firstname || ' ' || u.lastname AS updated_by, 'Status changed to ' || s.name AS detail
  FROM journals j
  JOIN work_package_journals wpj ON wpj.journal_id = j.id
  JOIN statuses s ON s.id = wpj.status_id
  JOIN users u ON u.id = j.user_id
  WHERE j.journable_type = 'WorkPackage' AND j.journable_id = <task_id>
    AND wpj.status_id IS NOT NULL

- Combine these with UNION ALL, ORDER BY update_time DESC, LIMIT 50.
- If a specific user is mentioned (via ENTITY CONTEXT), add a filter on the user's ID: u.id = <user_id> or j.user_id = <user_id> in each section.
- Use the ENTITY CONTEXT IDs directly. Do NOT use ILIKE matching for entities that have been resolved.
- CRITICAL: Use journals.journable_type and journals.journable_id (NOT journalized_type or journalized_id).`,

  PROJECT_UPDATE: `- This is a project update query.
- Prioritize projects JOIN work_packages JOIN journals JOIN statuses JOIN users.
- Also consider work_package_journals when the query is about field changes, status history, assignment history, or progress history.
- Retrieve recent work package updates, recent comments, recent status changes, and recent activity history.
- Sort by newest activity first.
- If the project name is mentioned, filter to that project.
- Use journals.created_at as the primary activity timestamp for comments and updates.
- CRITICAL: Use journals.journable_type and journals.journable_id (NOT journalized_type or journalized_id).
- When you need the current task status, read work_packages.status_id -> statuses.id.
- When you need historical task field values, use work_package_journals.
- Prefer selecting project name, work package id, work package subject, status name, journal notes, activity author, and activity timestamp.`,

  PROJECT_PROGRESS: `- This is a project progress query.
- Prioritize projects, work_packages, statuses, versions, and users.
- Focus on overall project state, completion progress, current statuses, due dates, and active work packages.
- Use work_packages.done_ratio, derived_done_ratio, remaining_hours, estimated_hours, due_date, and statuses.is_closed when relevant.
- If useful, aggregate work packages by status or type.`,

  OVERDUE_TASKS: `- This is an overdue work query.
- Prioritize work_packages, projects, statuses, users, and versions.
- Look for work_packages.due_date earlier than CURRENT_DATE and exclude completed or closed work when the schema supports it.
- Prefer filtering with statuses.is_closed = false when that join is available.`,

  USER_WORKLOAD: `- This is a user workload query.
- Prioritize users, work_packages, statuses, projects, and time_entries.
- Focus on assignments, open work, counts, due dates, estimated hours, remaining hours, and logged effort by user.
- Use time_entries.hours and time_entries.spent_on for effort-based questions.`,

  GENERIC: genericSpecialRules,
};

const buildTaskUpdateInstructions = (mentions?: Mention[]): string => {
  const taskMention = mentions?.find((m) => m.type === 'task');
  const userMention = mentions?.find((m) => m.type === 'user');

  const taskIdPlaceholder = taskMention ? String(taskMention.id) : '<task_id>';
  const userFilterPlaceholder = userMention ? `AND u.id = ${userMention.id}` : '';

  return `- This is a TASK UPDATE query. The user wants a comprehensive update about a specific task (work package).
- You MUST include ALL of the following in the query using UNION ALL to combine different update types:

  SECTION 1 — Comments/Notes:
  SELECT 'Comment' AS update_type, j.created_at AS update_time, u.firstname || ' ' || u.lastname AS updated_by, j.notes AS detail
  FROM journals j
  JOIN users u ON u.id = j.user_id
  WHERE j.journable_type = 'WorkPackage' AND j.journable_id = ${taskIdPlaceholder}
    ${userFilterPlaceholder}
    AND j.notes IS NOT NULL AND j.notes != ''

  SECTION 2 — Time Entries:
  SELECT 'Time Entry' AS update_type, te.created_at AS update_time, u.firstname || ' ' || u.lastname AS updated_by, 'Logged ' || te.hours || ' hours on ' || te.spent_on AS detail
  FROM time_entries te
  JOIN users u ON u.id = te.user_id
  WHERE te.entity_id = ${taskIdPlaceholder}
    ${userFilterPlaceholder}

  SECTION 3 — Status Changes (via work_package_journals):
  SELECT 'Status Change' AS update_type, j.created_at AS update_time, u.firstname || ' ' || u.lastname AS updated_by, 'Status changed to ' || s.name AS detail
  FROM journals j
  JOIN work_package_journals wpj ON wpj.id = j.data_id
  JOIN statuses s ON s.id = wpj.status_id
  JOIN users u ON u.id = j.user_id
  WHERE j.journable_type = 'WorkPackage' AND j.journable_id = ${taskIdPlaceholder}
    ${userFilterPlaceholder}
    AND wpj.status_id IS NOT NULL

- Combine these with UNION ALL, ORDER BY update_time DESC, LIMIT 50.
- Use the exact IDs provided in the template above. Do NOT use ILIKE matching or subqueries for tasks or users.
- CRITICAL: Use journals.journable_type and journals.journable_id (NOT journalized_type or journalized_id).
- CRITICAL: Join work_package_journals on wpj.id = j.data_id (NOT wpj.journal_id = j.id).`;
};

const buildSpecialRulesSection = (intent: SqlIntent, mentions?: Mention[]): string => {
  if (intent === 'GENERIC') {
    return genericSpecialRules;
  }

  if (intent === 'TASK_UPDATE') {
    return `${genericSpecialRules}
${buildTaskUpdateInstructions(mentions)}`;
  }

  return `${genericSpecialRules}
${intentInstructions[intent]}`;
};

export type Mention = {
  type: 'task' | 'user';
  id: number;
  name: string;
};

export const buildPrompt = (
  schemaText: string,
  question: string,
  projectId?: number,
  projectName?: string,
  projectIdentifier?: string,
  mentions?: Mention[],
): string => {
  const intent = detectIntent(question);

  const projectContextSection = projectId
    ? `
PROJECT CONTEXT:
The user is asking a question specific to the following project:
- ID: ${projectId}
- Name: ${projectName ?? ''}
- Identifier: ${projectIdentifier ?? ''}

STRICT RULE:
Because this is a project-specific workspace/chat, you MUST filter the query to return only records belonging to this project.
- Always use the exact numeric ID \`${projectId}\` for the project filter.
- For tables containing a \`project_id\` column (e.g., \`work_packages\`, \`time_entries\`, \`versions\`), filter directly using: \`project_id = ${projectId}\` or \`<alias>.project_id = ${projectId}\`.
- Alternatively, if you join the \`projects\` table, filter using \`projects.id = ${projectId}\` (or \`<alias>.id = ${projectId}\`).
- DO NOT use fuzzy string matching or \`ILIKE\` filters on project name or identifier (e.g., \`projects.name ILIKE '%${projectName}%'\`). Instead, ALWAYS use the precise numeric ID: \`${projectId}\`.
`
    : '';

  // Build entity context from @mentions so the model uses exact IDs.
  // This section is placed BEFORE the schema to maximize visibility to the model.
  let entityContextSection = '';
  if (mentions && mentions.length > 0) {
    const lines = mentions.map((m) => {
      if (m.type === 'task') {
        return `- TASK: "${m.name}" has work_packages.id = ${m.id}. Filter with: work_packages.id = ${m.id} (or alias.id = ${m.id}).`;
      }
      return `- USER: "${m.name}" has users.id = ${m.id}. Filter with: users.id = ${m.id} (or j.user_id = ${m.id} or te.user_id = ${m.id}).`;
    });

    entityContextSection = `
ENTITY CONTEXT (HIGHEST PRIORITY — resolved @mentions):
The following entities have been resolved to exact database IDs. You MUST use these IDs directly in your SQL.
${lines.join('\n')}

CRITICAL RULES FOR ENTITY CONTEXT:
- Use the exact numeric IDs above. For example: WHERE work_packages.id = ${mentions.find(m => m.type === 'task')?.id ?? 'X'} or WHERE users.id = ${mentions.find(m => m.type === 'user')?.id ?? 'X'}.
- Do NOT use ILIKE, LIKE, or fuzzy string matching for any entity listed above.
- Do NOT compare names or subjects when you already have the exact ID.
`;
  }

  return `You are a PostgreSQL expert.

BUSINESS DOMAIN:
${businessDomainSection}

BUSINESS RULES:
${businessRulesSection}
${projectContextSection}
${entityContextSection}

SCHEMA:
${schemaText}

SPECIAL RULES:
${buildSpecialRulesSection(intent, mentions)}

SQL RULES:
${sqlRulesSection}

SQL SAFETY:
${sqlSafetyAddendum}

QUESTION:
${question}

Return only SQL.`;
};

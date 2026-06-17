// Copyright (c) 2026 Roshni. All rights reserved.

export type SqlIntent =
  | 'TASK_UPDATE'
  | 'PROJECT_UPDATE'
  | 'PROJECT_PROGRESS'
  | 'OVERDUE_TASKS'
  | 'USER_WORKLOAD'
  | 'GENERIC';

const matchesAny = (question: string, patterns: RegExp[]): boolean =>
  patterns.some((pattern) => pattern.test(question));

// Task-level update patterns — must come before project-level
const taskUpdatePatterns = [
  /\bupdate[s]?\s+(of|on|in|for)\b/i,
  /\bgive\s+me\s+update/i,
  /\bwhat.*update[s]?\b.*\btask\b/i,
  /\bupdate[s]?\b.*\btask\b/i,
  /\btask\s+update/i,
  /\bactivity\s+(of|on|in|for)\b/i,
  /\bwhat happened\s+(with|to|on|in)\b/i,
  /\bshow\s+(me\s+)?changes?\s+(to|on|in|for)\b/i,
  /\bhistory\s+(of|for)\b/i,
  /\bcomments?\s+(on|for|in)\b/i,
  /\bnotes?\s+(on|for|in)\b/i,
];

const projectUpdatePatterns = [
  /\bproject update\b/i,
  /\blatest updates?\b/i,
  /\bwhat happened in project\b/i,
  /\bupdates? on project\b/i,
  /\bstatus of project\b/i,
];

const projectProgressPatterns = [
  /\bproject progress\b/i,
  /\bprogress of project\b/i,
  /\bprogress on project\b/i,
  /\bhow is project\b/i,
];

const overdueTaskPatterns = [
  /\boverdue\b/i,
  /\bpast due\b/i,
  /\bdue date\b/i,
];

const userWorkloadPatterns = [
  /\bworkload\b/i,
  /\bassigned to\b/i,
  /\btask[s]?\s+for user\b/i,
  /\bhow many tasks\b/i,
  /\bwho is working on\b/i,
];

export const detectIntent = (question: string): SqlIntent => {
  const normalizedQuestion = question.trim().toLowerCase();

  // Task-level updates take priority when the question mentions a specific
  // task or uses generic "update of/on" phrasing.
  if (matchesAny(normalizedQuestion, taskUpdatePatterns)) {
    return 'TASK_UPDATE';
  }

  if (matchesAny(normalizedQuestion, projectUpdatePatterns)) {
    return 'PROJECT_UPDATE';
  }

  if (matchesAny(normalizedQuestion, projectProgressPatterns)) {
    return 'PROJECT_PROGRESS';
  }

  if (matchesAny(normalizedQuestion, overdueTaskPatterns)) {
    return 'OVERDUE_TASKS';
  }

  if (matchesAny(normalizedQuestion, userWorkloadPatterns)) {
    return 'USER_WORKLOAD';
  }

  return 'GENERIC';
};

export const isWriteOrModifyQuery = (question: string): boolean => {
  const q = question.toLowerCase().trim();

  // Words that clearly indicate destructive write actions:
  // e.g. "delete @Roshni...", "remove task 123", "drop table", "truncate time_entries", "erase comments"
  if (/\b(delete|remove|clear|drop|truncate|erase|insert|add)\b/i.test(q)) {
    // Exclude passive/analytical questions like "how many tasks were deleted", "deleted tasks", "who deleted", "how to delete"
    // "who removed", "was it cleared", "how to clear", "sum/add up hours"
    const isPassiveOrInquiry = /\b(how|who|what|why|when|where|was|were|show|list|get|view|search|count|sum)\b/i.test(q) &&
      (q.includes('deleted') || q.includes('removed') || q.includes('cleared') || q.includes('add up') || q.includes('added'));
      
    if (!isPassiveOrInquiry) {
      return true;
    }
  }

  // "update" or "change" or "set" actions that modify state
  // E.g. "update status to...", "change assignee to...", "set priority to..."
  // But allow read queries like "give me updates on...", "what is the latest update", "assignee changes"
  if (/\b(update|change|set)\b/i.test(q)) {
    const isModification = /\b(to|value|field|status|assignee|priority|hours|description|subject|title|name|project|user)\b/i.test(q) &&
      !/\b(updates\s+(of|on|in|for)|updates\b|changes\b|history|logs|activity)\b/i.test(q);

    // If it's something like "update task 13731 to closed" or "change status"
    if (isModification && (q.includes(' to ') || q.includes(' = ') || /\b(set|change|update)\b.*\b(status|assignee|user|name|title|hours)\b/i.test(q))) {
      return true;
    }
  }

  return false;
};


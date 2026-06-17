// Copyright (c) 2026 Roshni. All rights reserved.
import { generateWithOllama } from '../ai/ollama.js';

export interface ChartConfig {
  type: 'bar' | 'line' | 'pie' | 'none';
  xKey: string;
  yKeys: string[];
  title: string;
}

export interface DataAnalysis {
  summary: string;
  chart: ChartConfig;
  isActivityData?: boolean;
}

const NONE_CHART: ChartConfig = { type: 'none', xKey: '', yKeys: [], title: '' };

/**
 * Detect if the result set is activity/journal/update data.
 * If so, chart must always be "none" — we show a timeline instead.
 */
const isActivityDataset = (columns: string[]): boolean => {
  const cols = columns.map((c) => c.toLowerCase());
  // Strong signal: has both an event-type column and a person column
  const hasEventType = cols.some((c) => ['update_type', 'event_type', 'activity_type', 'change_type'].includes(c));
  const hasPerson = cols.some((c) => ['updated_by', 'user_name', 'author', 'changed_by'].includes(c));
  const hasTimestamp = cols.some((c) => c.includes('time') || c.includes('date') || c.includes('_at'));
  return hasEventType && hasPerson && hasTimestamp;
};

export const analyzeData = async (
  question: string,
  rows: Record<string, unknown>[],
): Promise<DataAnalysis> => {
  if (!rows || rows.length === 0) {
    return {
      summary: 'No data returned to analyze.',
      chart: NONE_CHART,
      isActivityData: false,
    };
  }

  const columns = Object.keys(rows[0] || {});
  const activityData = isActivityDataset(columns);
  const sampleRows = rows.slice(0, 20);
  const totalRows = rows.length;

  const prompt = `You are an expert project management data analyst. Analyze the database query results and respond with a structured JSON object.

User Question: "${question}"
Total Rows: ${totalRows}
Columns: ${columns.join(', ')}

Full Dataset (${totalRows} rows):
${JSON.stringify(sampleRows, null, 2)}

INSTRUCTIONS:

1. "summary": Write a thorough, professional project status narrative. STRICT RULES:
   - Process rows CHRONOLOGICALLY from oldest to newest (rows come sorted newest-first, so read bottom-to-top).
   - Cover EVERY row — do not skip any events or people.
   - For COMMENTS: You MUST copy the exact text from the "detail" column word-for-word. Do NOT paraphrase, summarize, or generalize. If the detail says "Hi Roshni, wireframes look good but sections A and B are placeholders — please update before client review", write exactly that in the summary.
   - For STATUS CHANGES: state the exact status name that was set, and who set it.
   - For TIME ENTRIES: say "logged X hours on [date]" with the exact hour value.
   - Attribution MUST be per-row exact: every action belongs to the person in "updated_by" or "user_name" for THAT specific row only.
   - Include all URLs/links found in any detail column verbatim.
   - Do NOT write vague summaries like "the team worked on wireframes". Be specific and factual.
   - Format: Write flowing prose, not bullet points.
   - CRITICAL: Read-only system — ONLY IF the question asked to delete/modify data, note that no data was changed.

2. "chart": Recommended chart type.
${activityData ? '   - This dataset is activity/update data — you MUST use "none". Do not suggest any chart.' : `   - "bar": comparing categories (workload per user, tasks per status, hours per task).
   - "line": trends over time (tasks per month, hours over days).
   - "pie": proportions of a whole (share by status/category).
   - "none": activity logs, comments, journals, update lists.
   - "xKey": exact column name for labels. "yKeys": array of numeric column names. Empty if "none".
   - "title": short chart title.`}

Respond with ONLY a valid JSON object. No markdown, no extra text.

{
  "summary": "...",
  "chart": {
    "type": "${activityData ? 'none' : 'bar" | "line" | "pie" | "none'}",
    "xKey": "${activityData ? '' : 'exact_column_name'}",
    "yKeys": ${activityData ? '[]' : '["exact_column_name"]'},
    "title": "${activityData ? '' : 'Chart Title'}"
  }
}
`;

  try {
    const rawResponse = await generateWithOllama({
      prompt,
      temperature: 0,
      maxTokens: 1500,
    });

    // Clean markdown code block wraps if LLM still output them
    const cleanResponse = rawResponse
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    const analysis = JSON.parse(cleanResponse) as DataAnalysis;

    // Hard override: if this is activity data, chart is always none
    if (activityData) {
      analysis.chart = NONE_CHART;
    } else if (analysis.chart && analysis.chart.type !== 'none') {
      // Validate chart keys are real columns
      const { xKey, yKeys } = analysis.chart;
      const validX = columns.includes(xKey);
      const validY = yKeys.every((k) => columns.includes(k));
      if (!validX || !validY || yKeys.length === 0) {
        analysis.chart = NONE_CHART;
      }
    }

    analysis.isActivityData = activityData;
    return analysis;
  } catch (error) {
    console.error('Data analysis generation failed:', error);
    return {
      summary: `Found ${totalRows} results matching your request.`,
      chart: NONE_CHART,
      isActivityData: activityData,
    };
  }
};


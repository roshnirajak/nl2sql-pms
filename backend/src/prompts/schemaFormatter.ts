// Copyright (c) 2026 Roshni. All rights reserved.

export type SchemaMap = Record<string, string[]>;

export const formatSchema = (schema: SchemaMap): string =>
  Object.entries(schema)
    .map(([tableName, columns]) => {
      const formattedColumns = columns.map((column) => `- ${column}`).join('\n');

      return `Table: ${tableName}\n${formattedColumns}`;
    })
    .join('\n\n');

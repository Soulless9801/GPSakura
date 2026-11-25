import type { PGlite } from '@electric-sql/pglite';
import { is, SQL } from 'drizzle-orm';
import type { SQLChunk } from 'drizzle-orm';
import { getTableConfig, PgColumn } from 'drizzle-orm/pg-core';
import type { PgTable } from 'drizzle-orm/pg-core';
import { games, players } from '../../db/schema';

const supported_types = new Set(['PgSerial', 'PgInteger', 'PgDoublePrecision', 'PgBoolean', 'PgText']);
const default_tables = [players, games];

function quoteIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

function expressionColumns(chunk: SQLChunk): string[] {
  if (is(chunk, PgColumn)) {
    return [chunk.name];
  }
  if (is(chunk, SQL)) {
    return chunk.queryChunks.flatMap(expressionColumns);
  }
  if (Array.isArray(chunk)) {
    return chunk.flatMap(expressionColumns);
  }
  return [];
}

export function schemaDDL(tables: PgTable[]): string[] {
  return tables.map((table) => {
    const config = getTableConfig(table);
    const unsupported = (feature: string, names: string[] = []) => {
      // Raw SQL expressions may have no structured column references.
      const columns = names.length ? names : config.columns.map((column) => column.name);
      const location = columns.length ? `, columns ${[...new Set(columns)].map(quoteIdentifier).join(', ')}` : '';
      throw new Error(`Unsupported ${feature} in table ${quoteIdentifier(config.name)}${location}`);
    };

    if (config.schema !== undefined) {
      unsupported('named schema');
    }
    if (config.enableRLS || config.policies.length) {
      unsupported('row-level security');
    }
    for (const key of config.primaryKeys) {
      unsupported('table-level primary key', key.columns.map((column) => column.name));
    }
    const inline_keys = config.columns.filter((column) => column.primary);
    if (inline_keys.length > 1) {
      unsupported('multiple primary key columns', inline_keys.map((column) => column.name));
    }
    for (const key of config.foreignKeys) {
      unsupported('foreign key', key.reference().columns.map((column) => column.name));
    }
    for (const constraint of config.uniqueConstraints) {
      unsupported('unique constraint', constraint.columns.map((column) => column.name));
    }
    for (const constraint of config.checks) {
      unsupported(`check constraint ${quoteIdentifier(constraint.name)}`, expressionColumns(constraint.value));
    }
    for (const index of config.indexes) {
      const names = index.config.columns.flatMap((column) => {
        if (is(column, SQL)) {
          return expressionColumns(column);
        }
        return 'name' in column && column.name !== undefined ? [column.name] : [];
      });
      unsupported('index', names);
    }

    const definitions = config.columns.map((column) => {
      const names = [column.name];
      if (!supported_types.has(column.columnType)) {
        unsupported(`column type ${column.columnType}`, names);
      }
      if (column.isUnique) {
        unsupported('unique column', names);
      }
      if (column.generated || column.generatedIdentity) {
        unsupported('generated column', names);
      }
      if (column.defaultFn || column.onUpdateFn) {
        unsupported('runtime default or update function', names);
      }

      const parts = [quoteIdentifier(column.name), column.getSQLType()];
      if (column.notNull) {
        parts.push('NOT NULL');
      }
      if (column.primary) {
        parts.push('PRIMARY KEY');
      }

      const value: unknown = column.default;
      if (column.hasDefault && (column.columnType !== 'PgSerial' || value !== undefined)) {
        if (is(value, SQL)) {
          unsupported('SQL expression default', names);
        }
        if (column.columnType === 'PgSerial') {
          unsupported('explicit serial default', names);
        }
        if (typeof value === 'string') {
          const escaped = value.replaceAll('\\', '\\\\').replaceAll("'", "''");
          parts.push(`DEFAULT E'${escaped}'`);
        } else if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
          parts.push(`DEFAULT ${String(value)}`);
        } else {
          unsupported('non-literal default', names);
        }
      }
      return parts.join(' ');
    });

    return `CREATE TABLE ${quoteIdentifier(config.name)} (\n  ${definitions.join(',\n  ')}\n);`;
  });
}

export async function createSchema(db: PGlite, tables: PgTable[] = default_tables): Promise<void> {
  await db.exec(schemaDDL(tables).join('\n'));
}

export function truncateSchemaSQL(tables: PgTable[] = default_tables): string | undefined {
  if (tables.length) {
    const names = tables.map((table) => quoteIdentifier(getTableConfig(table).name));
    return `TRUNCATE ${names.join(', ')} RESTART IDENTITY CASCADE`;
  }
}

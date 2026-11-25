import { PGlite } from '@electric-sql/pglite';
import { getTableName, sql } from 'drizzle-orm';
import { check, doublePrecision, index, integer, pgSchema, pgTable, primaryKey, serial, text, unique, varchar } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createSchema, schemaDDL } from './schema';

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await createSchema(db);
});

afterAll(async () => {
  await db.close();
});

test.each([
  {
    table: 'players',
    columns: [
      ['id', 'integer', 'NO', "nextval('players_id_seq'::regclass)"],
      ['username', 'text', 'NO', null],
      ['money', 'double precision', 'NO', null],
    ],
  },
  {
    table: 'games',
    columns: [
      ['id', 'integer', 'NO', "nextval('games_id_seq'::regclass)"],
      ['player_id', 'integer', 'NO', null],
      ['bet_amount', 'double precision', 'NO', null],
      ['player_cards', 'integer', 'NO', null],
      ['dealer_cards', 'integer', 'NO', null],
      ['deck_seed', 'integer', 'NO', null],
      ['settled', 'boolean', 'NO', 'false'],
    ],
  },
])('creates the expected columns and primary key for $table', async ({ table, columns }) => {
  const result = await db.query(
    `SELECT column_name, data_type, is_nullable, column_default
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1
     ORDER BY ordinal_position`,
    [table],
  );
  expect(result.rows).toEqual(columns.map(([name, type, nullable, defaultValue]) => ({
    column_name: name,
    data_type: type,
    is_nullable: nullable,
    column_default: defaultValue,
  })));

  const primary_key = await db.query(
    `SELECT key_columns.column_name
     FROM information_schema.table_constraints AS constraints
     JOIN information_schema.key_column_usage AS key_columns
       USING (constraint_catalog, constraint_schema, constraint_name, table_catalog, table_schema, table_name)
     WHERE constraints.table_schema = 'public' AND constraints.table_name = $1
       AND constraints.constraint_type = 'PRIMARY KEY'
     ORDER BY key_columns.ordinal_position`,
    [table],
  );
  expect(primary_key.rows).toEqual([{ column_name: 'id' }]);
});

test('applies the settled default and increments game IDs starting at one', async () => {
  const result = await db.query(
    `INSERT INTO games (player_id, bet_amount, player_cards, dealer_cards, deck_seed)
     VALUES (1, 10, 2, 3, 4), (1, 20, 2, 3, 5)
     RETURNING id, settled`,
  );

  expect(result.rows).toEqual([{ id: 1, settled: false }, { id: 2, settled: false }]);
});

test('generates statements in the supplied table order', () => {
  const first = pgTable('first', { id: integer() });
  const second = pgTable('second', { id: integer() });

  expect(schemaDDL([second, first])).toEqual([
    'CREATE TABLE "second" (\n  "id" integer\n);',
    'CREATE TABLE "first" (\n  "id" integer\n);',
  ]);
});

test('quotes identifiers and preserves numeric and text defaults', async () => {
  const defaults = pgTable('quoted"table', {
    amount: doublePrecision('amount').default(-1.25),
    label: text('quoted"label').default("it's \\ text"),
  });

  await createSchema(db, [defaults]);

  const result = await db.query('INSERT INTO "quoted""table" DEFAULT VALUES RETURNING *');
  expect(result.rows).toEqual([{ amount: -1.25, 'quoted"label': "it's \\ text" }]);
});

const parent = pgTable('parent', { id: integer().primaryKey() });

test.each([
  [pgTable('unsupported_type', { value: varchar() }), 'column type PgVarchar', '"value"'],
  [pgTable('sql_default', { value: text().default(sql`now()`) }), 'SQL expression default', '"value"'],
  [
    pgTable('runtime_default', { value: integer().$defaultFn(() => 1) }),
    'runtime default or update function',
    '"value"',
  ],
  [
    pgTable('generated', { value: integer().generatedAlwaysAs(sql`1`) }),
    'generated column',
    '"value"',
  ],
  [
    pgSchema('other').table('named_schema', { value: integer() }),
    'named schema',
    '"value"',
  ],
  [
    pgTable('protected', { value: integer() }).enableRLS(),
    'row-level security',
    '"value"',
  ],
  [pgTable('non_finite_default', { value: integer().default(Infinity) }), 'non-literal default', '"value"'],
  [pgTable('serial_default', { value: serial().default(10) }), 'explicit serial default', '"value"'],
  [pgTable('column_unique', { value: text().unique() }), 'unique column', '"value"'],
  [pgTable('foreign_key', { value: integer().references(() => parent.id) }), 'foreign key', '"value"'],
  [pgTable('indexed', { value: integer() }, (cols) => [index().on(cols.value)]), 'index', '"value"'],
  [
    pgTable('table_unique', { value: integer() }, (cols) => [unique().on(cols.value)]),
    'unique constraint',
    '"value"',
  ],
  [
    pgTable('checked', { value: integer() }, (cols) => [check('positive', sql`${cols.value} > 0`)]),
    'check constraint "positive"',
    '"value"',
  ],
  [
    pgTable('multiple_inline_keys', { first: integer().primaryKey(), second: integer().primaryKey() }),
    'multiple primary key columns',
    '"first", "second"',
  ],
  [
    pgTable('composite_key', { first: integer(), second: integer() }, (cols) => [
      primaryKey({ columns: [cols.first, cols.second] }),
    ]),
    'table-level primary key',
    '"first", "second"',
  ],
] as const)('rejects unsupported feature %# and names its table and columns', (table, feature, columns) => {
  const name = getTableName(table);
  expect(() => schemaDDL([table])).toThrow(`Unsupported ${feature} in table "${name}", columns ${columns}`);
});

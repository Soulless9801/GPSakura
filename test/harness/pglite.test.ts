import { PGlite, types } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, test } from 'vitest';

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.waitReady;
});

afterAll(async () => {
  await db.close();
});

test('runs an in-memory Postgres query and returns field metadata', async () => {
  const result = await db.query<{ one: number }>('select 1 as one');

  expect(result.rows).toEqual([{ one: 1 }]);
  expect(result.fields).toEqual([{ name: 'one', dataTypeID: types.INT4 }]);
});

test('binds a text parameter and returns raw double precision text', async () => {
  const parameterized = await db.query<{ n: number }>('select $1::int + 1 as n', ['41']);
  expect(parameterized.rows).toEqual([{ n: 42 }]);

  const raw = await db.query<{ value: string }>('select 1.25::double precision as value', [], {
    parsers: { [types.FLOAT8]: (value) => value },
  });
  expect(raw.rows).toEqual([{ value: '1.25' }]);
  expect(raw.fields).toEqual([{ name: 'value', dataTypeID: types.FLOAT8 }]);
});

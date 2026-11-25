import { neon, neonConfig, NeonDbError } from '@neondatabase/serverless';
import { and, asc, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/neon-http';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { games, players } from '../../db/schema';
import { createNeonHarness, TEST_DATABASE_URL } from './neon';

// Production modules can construct their Neon client before the hook is installed.
const db = drizzle(neon(TEST_DATABASE_URL));

describe('Neon HTTP on PGlite', () => {
  let harness: Awaited<ReturnType<typeof createNeonHarness>>;

  beforeAll(async () => {
    harness = await createNeonHarness();
    return () => harness.close();
  });

  test('round-trips the schema through insert returning and preserves SQL null', async () => {
    const player = { username: 'O\'Brien said "桜 🌸"', money: 1000.5 };
    const [inserted] = await db.insert(players).values(player).returning();
    expect(inserted).toMatchObject(player);
    expect(Number.isInteger(inserted.id)).toBe(true);
    expect(inserted.id).toBeGreaterThan(0);

    const game = {
      player_id: inserted.id,
      bet_amount: 21.5,
      player_cards: 19,
      dealer_cards: 17,
      deck_seed: -42,
      settled: true,
    };
    const [inserted_game] = await db.insert(games).values(game).returning();
    expect(inserted_game).toMatchObject(game);
    expect(Number.isInteger(inserted_game.id)).toBe(true);
    expect(inserted_game.id).toBeGreaterThan(0);

    const result = await db.execute<{ absent: string | null }>(sql`select ${null}::text as absent`);
    expect(result).toMatchObject({ command: 'SELECT', rowCount: 1, rowAsArray: false, rows: [{ absent: null }] });
  });

  test('supports updates, atomic expressions and filtered, limited selects', async () => {
    const [player] = await harness.drizzle.insert(players).values({ username: 'Ada', money: 1.5 }).returning();
    const [other] = await harness.drizzle.insert(players).values({ username: 'Grace', money: 10 }).returning();
    const updated = await db.update(players).set({ money: 1000.5 }).where(eq(players.id, player.id));
    expect(updated).toMatchObject({ command: 'UPDATE', rowCount: 1, rowAsArray: false, rows: [] });

    const no_match = await db.update(players).set({ money: 0 }).where(eq(players.id, -1));
    expect(no_match).toMatchObject({ command: 'UPDATE', rowCount: 0, rows: [] });

    const incremented = await db.update(players).set({ money: sql`${players.money} + 1000` })
      .where(eq(players.id, player.id)).returning({ money: players.money });
    expect(incremented).toEqual([{ money: 2000.5 }]);
    expect(await harness.drizzle.select().from(players).where(eq(players.id, player.id)))
      .toEqual([{ ...player, money: 2000.5 }]);

    const game = { player_id: player.id, bet_amount: 10.5, player_cards: 14, dealer_cards: 16, deck_seed: 9 };
    const [, , first_match] = await harness.drizzle.insert(games).values([
      { ...game, player_id: other.id },
      { ...game, settled: true },
      game,
      { ...game, bet_amount: 11.5 },
    ]).returning();
    expect(await db.select().from(games)
      .where(and(eq(games.player_id, player.id), eq(games.settled, false)))
      .orderBy(asc(games.id)).limit(1))
      .toEqual([{ id: first_match.id, ...game, settled: false }]);
  });

  test('passes Postgres text and field metadata to the Neon type parsers', async () => {
    const [player] = await harness.drizzle.insert(players).values({ username: 'metadata', money: 0 }).returning();
    const result = await db.$client.query(
      'select id, $1::jsonb as document, $2::text[] as tags, $3::bool as flag, $4::varchar(12) as label from players where id = $5',
      [{ count: 3 }, ['桜', null], true, 'test', player.id],
      { fullResults: true, arrayMode: true, types: { getTypeParser: () => (value: string) => value } },
    );
    expect(result).toMatchObject({
      command: 'SELECT', rowCount: 1, rowAsArray: true, rows: [[String(player.id), '{"count": 3}', '{桜,NULL}', 't', 'test']],
    });
    expect(result.fields[0]).toMatchObject({
      name: 'id', columnID: 1, dataTypeID: 23,
      dataTypeSize: 4, dataTypeModifier: -1, format: 'text',
    });
    expect(result.fields[0].tableID).toBeGreaterThan(0);
    expect(result.fields[4]).toEqual({
      name: 'label', tableID: 0, columnID: 0, dataTypeID: 1043,
      dataTypeSize: -1, dataTypeModifier: 16, format: 'text',
    });
  });

  test('preserves Postgres diagnostics on NeonDbError', async () => {
    await harness.pg.exec('create unique index harness_unique_username on players (username)');
    await db.insert(players).values({ username: 'duplicate', money: 0 });

    const duplicate = db.insert(players).values({ username: 'duplicate', money: 1 }).execute();
    await expect(duplicate).rejects.toHaveProperty('cause', expect.any(NeonDbError));
    await expect(duplicate).rejects.toMatchObject({
      cause: {
        code: '23505', severity: 'ERROR', detail: 'Key (username)=(duplicate) already exists.',
        schema: 'public', table: 'players', constraint: 'harness_unique_username',
      },
    });

    const invalid = db.execute(sql`select from where`).execute();
    await expect(invalid).rejects.toHaveProperty('cause', expect.any(NeonDbError));
    await expect(invalid).rejects.toMatchObject({ cause: { code: '42601', position: '13' } });
  });

  test('refuses a different connection string or HTTP target', async () => {
    const wrong_database = neon(TEST_DATABASE_URL.replace('/neondb', '/otherdb'));
    await expect(wrong_database`select 1`).rejects.toThrow(/refused Neon-Connection-String for neon\.harness\.local\/otherdb/);
    const wrong_password = neon(TEST_DATABASE_URL.replace(':harness@', ':wrong@'));
    await expect(wrong_password`select 1`).rejects.toThrow(/refused Neon-Connection-String/);
    const wrong_host = neon(TEST_DATABASE_URL.replace('neon.harness.local', 'neon.other.invalid'));
    await expect(wrong_host`select 1`).rejects.toThrow(/https:\/\/api\.other\.invalid\/sql/);
    await expect(db.$client.query('select 1', [], { fetchOptions: { method: 'PUT' } }))
      .rejects.toThrow(/refused HTTP target PUT https:\/\/api\.harness\.local\/sql/);
    await expect(db.$client.query('select 1', [], { fetchOptions: { method: 'GET' } }))
      .rejects.toThrow(/refused HTTP target GET https:\/\/api\.harness\.local\/sql/);

    const previous_endpoint = neonConfig.fetchEndpoint;
    try {
      neonConfig.fetchEndpoint = 'https://api.harness.local/elsewhere';
      await expect(db.$client`select 1`).rejects.toThrow(/refused HTTP target POST https:\/\/api\.harness\.local\/elsewhere/);
    } finally {
      neonConfig.fetchEndpoint = previous_endpoint;
    }
  });

  test('rejects HTTP batches and multiple statements in one query', async () => {
    await expect(db.$client.transaction([db.$client`select 1`]))
      .rejects.toThrow(/expects one SQL statement/);
    await expect(db.$client.query('select 1; select 2')).rejects.toMatchObject({ code: '42601' });
  });
});

test('restores the previous fetch hook on close', async () => {
  const original_fetch: unknown = neonConfig.fetchFunction;
  const previous_fetch = vi.fn<typeof fetch>();
  neonConfig.fetchFunction = previous_fetch;
  try {
    const harness = await createNeonHarness();
    try {
      expect(neonConfig.fetchFunction).not.toBe(previous_fetch);
    } finally {
      await harness.close();
    }
    expect(neonConfig.fetchFunction).toBe(previous_fetch);
    expect(harness.pg.closed).toBe(true);
    expect(previous_fetch).not.toHaveBeenCalled();
  } finally {
    neonConfig.fetchFunction = original_fetch;
  }
});

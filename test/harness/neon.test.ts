import { neon, neonConfig, NeonDbError } from '@neondatabase/serverless';
import { and, asc, eq, gte, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/neon-http';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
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

  beforeEach(() => harness.reset());

  test('reset empties both tables, restarts identities, and clears the log and failAll', async () => {
    const insert_player = () => db.insert(players).values({ username: 'reset', money: 0 }).returning();
    const [player] = await insert_player();
    const insert_game = () => db.insert(games).values({
      player_id: player.id, bet_amount: 1, player_cards: 18, dealer_cards: 17, deck_seed: 1,
    }).returning();
    await insert_game();
    await insert_game();
    harness.failAll({ network: 'offline' });

    await harness.reset();

    expect(harness.queries).toEqual([]);
    expect(await db.select().from(players)).toEqual([]);
    expect(await db.select().from(games)).toEqual([]);
    expect(await insert_player()).toMatchObject([{ id: 1 }]);
    expect(await insert_game()).toMatchObject([{ id: 1 }]);
  });

  test('logs driver statements with text parameters and batch indices', async () => {
    const client = db.$client;
    const queries = harness.queries;
    await harness.pg.exec('select 0');
    await client`select ${5}::int`;
    await client.transaction([client`select ${null}::text`, client`select ${'桜'}::text`]);
    await client`select 1`;
    await client.transaction([client`select 2`]);

    expect(queries).toEqual([
      { query: 'select $1::int', params: ['5'], batch: null },
      { query: 'select $1::text', params: [null], batch: 0 },
      { query: 'select $1::text', params: ['桜'], batch: 0 },
      { query: 'select 1', params: [], batch: null },
      { query: 'select 2', params: [], batch: 1 },
    ]);
  });

  test('consumes overlapping one-shot failures in order and preserves Postgres diagnostics', async () => {
    const client = db.$client;
    const postgres = { code: '23505', message: 'injected duplicate', detail: 'injected key detail' };
    harness.failNext('select', { postgres });
    harness.failNext(/^select 1 as value$/g, { http: { status: 503, body: 'unavailable' } });
    harness.failNext(({ params }) => params[0] === 'offline', { network: 'connection refused' });

    const first = Promise.resolve(client`select 1 as value`);
    await expect(first).rejects.toBeInstanceOf(NeonDbError);
    await expect(first).rejects.toMatchObject(postgres);
    await expect(client`select 1 as value`).rejects.toThrow('Server error (HTTP status 503): unavailable');
    await expect(client`select ${'offline'}::text`).rejects.toThrow('Error connecting to database: TypeError: connection refused');
    expect(await client`select 1 as value`).toEqual([{ value: 1 }]);
    harness.assertNoPendingFailures();
  });

  test('rolls back an injected batch failure and logs the entire received batch', async () => {
    const client = db.$client;
    harness.failNext(({ params }) => params[0] === 'second', { http: { status: 503 } });
    await expect(client.transaction([
      client`insert into players (username, money) values (${'first'}, 1)`,
      client`insert into players (username, money) values (${'second'}, 2)`,
      client`select username from players`,
    ])).rejects.toThrow('Server error (HTTP status 503)');

    expect(harness.queries).toEqual([
      { query: 'insert into players (username, money) values ($1, 1)', params: ['first'], batch: 0 },
      { query: 'insert into players (username, money) values ($1, 2)', params: ['second'], batch: 0 },
      { query: 'select username from players', params: [], batch: 0 },
    ]);
    expect(await client`select username from players`).toEqual([]);
  });

  test('failAll persists until clearFailures', async () => {
    const client = db.$client;
    harness.failAll({ network: 'offline' });
    await expect(client`select 1`).rejects.toThrow('Error connecting to database');
    await expect(client`select 1`).rejects.toThrow('Error connecting to database');
    harness.clearFailures();
    expect(await client`select 1 as value`).toEqual([{ value: 1 }]);
  });

  test('reset reports all unused one-shot failures', async () => {
    harness.failNext('select missing', { network: 'offline' });
    harness.failNext(/insert missing/, { network: 'offline' });
    expect(() => { harness.assertNoPendingFailures(); }).toThrow('"select missing", /insert missing/');
    await expect(harness.reset()).rejects.toThrow('"select missing", /insert missing/');
    // The failed reset still cleared everything, so the leftover does not reach later tests.
    expect(() => { harness.assertNoPendingFailures(); }).not.toThrow();
    await harness.reset();
  });

  const money_columns = { money: players.money };

  async function seedPlayer(username: string): Promise<number> {
    const [player] = await db.insert(players).values({ username, money: 1000 }).returning({ id: players.id });
    return player.id;
  }

  async function readMoney(id: number): Promise<number> {
    const [player] = await db.select(money_columns).from(players).where(eq(players.id, id));
    return player.money;
  }

  test('reproduces a lost read-modify-write update on every run', async () => {
    for (let iteration = 0; iteration < 5; iteration++) {
      const id = await seedPlayer(`hold-lost-update-${String(iteration)}`);
      async function add(amount: number) {
        const money = await readMoney(id);
        await db.update(players).set({ money: money + amount }).where(eq(players.id, id));
      }

      const reads = harness.hold('select "money" from "players"', { count: 2 });
      const adds = Promise.all([add(1000), add(1000)]);
      await reads.reached;
      reads.release();
      await adds;

      expect(await readMoney(id)).toBe(2000);
    }
  });

  test('preserves both concurrent increments with atomic updates', async () => {
    const id = await seedPlayer('hold-increment');
    const add = (amount: number) => db.update(players).set({ money: sql`${players.money} + ${amount}` })
      .where(eq(players.id, id)).execute();

    const updates = harness.hold(/^update "players"/g, { count: 2 });
    const adds = Promise.all([add(1000), add(1000)]);
    await updates.reached;
    updates.release();
    await adds;

    expect(await readMoney(id)).toBe(3000);
  });

  test('allows only one concurrent conditional spend', async () => {
    const id = await seedPlayer('hold-spend');
    const spend = (amount: number) => db.update(players).set({ money: sql`${players.money} - ${amount}` })
      .where(and(eq(players.id, id), gte(players.money, amount))).returning(money_columns).execute();

    const updates = harness.hold('update "players"', { count: 2 });
    const spends = Promise.all([spend(600), spend(600)]);
    await updates.reached;
    updates.release();

    const results = await spends;
    expect(results.map((rows) => rows.length).sort()).toEqual([0, 1]);
    expect(results.flat()).toEqual([{ money: 400 }]);
    expect(await readMoney(id)).toBe(400);
  });

  test('lets an unrelated query overtake a batch held by one of its statements', async () => {
    const hold = harness.hold('select "username" from "players"');
    const batch = db.batch([
      db.insert(players).values({ username: 'held-batch', money: 10 }).returning(money_columns),
      db.select({ username: players.username }).from(players),
    ]);
    await hold.reached;
    expect(harness.queries).toEqual([]);
    expect(await db.select(money_columns).from(players)).toEqual([]);
    hold.release();

    expect(await batch).toEqual([[{ money: 10 }], [{ username: 'held-batch' }]]);
    expect(harness.queries.map(({ batch }) => batch)).toEqual([null, 0, 0]);
  });

  test('uses the first pending match and releases its requests in arrival order', async () => {
    const first_hold = harness.hold(({ query }) => query.startsWith('update "players"'), { count: 2 });
    const second_hold = harness.hold('update "players"');
    const id = await seedPlayer('hold-order');
    const update = (money: number) => db.update(players).set({ money }).where(eq(players.id, id)).execute();

    const first_two = Promise.all([update(1), update(2)]);
    await first_hold.reached;
    const third = update(3);
    await second_hold.reached;
    await update(4);

    first_hold.release();
    first_hold.release();
    await first_two;
    second_hold.release();
    await third;
    await update(5);

    expect(harness.queries.filter(({ query }) => query.startsWith('update')).map(({ params }) => params[0]))
      .toEqual(['4', '1', '2', '3', '5']);
  });

  test('reset reports a hold that never reached its count and settles reached', async () => {
    const hold = harness.hold('select "money" from "players"');

    await expect(harness.reset()).rejects.toThrow('unreleased hold registrations: "select \\"money\\" from \\"players\\"" (0/1 reached)');
    await expect(hold.reached).rejects.toThrow('released before reaching 1 matching requests');
    expect(await db.select(money_columns).from(players)).toEqual([]);
    await harness.reset();
  });

  test('reset reports an unreleased hold and drains its request before truncating', async () => {
    const hold = harness.hold(/^insert into "players"/);
    const insert = db.insert(players).values({ username: 'held-at-reset', money: 10 }).returning(money_columns).execute();
    await hold.reached;

    await expect(harness.reset()).rejects.toThrow('unreleased hold registrations: /^insert into "players"/ (1/1 reached)');
    expect(await insert).toEqual([{ money: 10 }]);
    expect(harness.queries).toEqual([]);
    expect(await db.select(money_columns).from(players)).toEqual([]);
    await harness.reset();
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

  test('returns one full Neon result per batch statement and commits both inserts', async () => {
    const client = db.$client;
    const usernames = ['neon-batch-a', 'neon-batch-b'];
    const results = await client.transaction([
      client`insert into players (username, money) values (${usernames[0]}, ${1.5}) returning username`,
      client`insert into players (username, money) values (${usernames[1]}, ${2.5}) returning username`,
      client`select username, money from players where username = any(${usernames}::text[]) order by username`,
    ], { fullResults: true, arrayMode: true });

    expect(results).toHaveLength(3);
    expect(results).toMatchObject([
      { command: 'INSERT', rowCount: 1, rowAsArray: true, rows: [[usernames[0]]] },
      { command: 'INSERT', rowCount: 1, rowAsArray: true, rows: [[usernames[1]]] },
      { command: 'SELECT', rowCount: 2, rowAsArray: true, rows: [[usernames[0], 1.5], [usernames[1], 2.5]] },
    ]);
    expect(results[2].fields).toMatchObject([
      { name: 'username', dataTypeID: 25, format: 'text' },
      { name: 'money', dataTypeID: 701, format: 'text' },
    ]);
    expect(await client`select username from players where username = any(${usernames}::text[]) order by username`)
      .toEqual(usernames.map((username) => ({ username })));
  });

  test('maps double precision and boolean values through Drizzle batch', async () => {
    const [player] = await harness.drizzle.insert(players).values({ username: 'drizzle-batch', money: 0 }).returning();
    const game = { player_id: player.id, bet_amount: 4.25, player_cards: 18, dealer_cards: 17, deck_seed: 33, settled: true };
    const returning = { bet_amount: games.bet_amount, settled: games.settled };
    const select_games = () => db.select(returning).from(games).where(eq(games.player_id, player.id)).orderBy(asc(games.id));
    const first = { bet_amount: 4.25, settled: true };
    const second = { bet_amount: 8.75, settled: false };
    expect(await db.batch([
      db.insert(games).values(game).returning(returning),
      db.insert(games).values({ ...game, ...second }).returning(returning),
      select_games(),
    ])).toEqual([[first], [second], [first, second]]);
    expect(await select_games()).toEqual([first, second]);
  });

  test('rolls back a failed batch and leaves the session usable for single queries', async () => {
    await harness.pg.exec("create unique index harness_unique_batch_username on players (lower(username)) where lower(username) = 'rollback-batch'");
    const client = db.$client;
    const batch = client.transaction([
      client`insert into players (username, money) values ('rollback-batch', 1)`,
      client`insert into players (username, money) values ('ROLLBACK-BATCH', 2)`,
    ]);
    await expect(batch).rejects.toBeInstanceOf(NeonDbError);
    await expect(batch).rejects.toMatchObject({ code: '23505', constraint: 'harness_unique_batch_username' });
    expect(await client`select username from players where lower(username) = 'rollback-batch'`).toEqual([]);
  });

  test('applies read-only serializable batch options and rejects writes', async () => {
    const client = db.$client;
    const options = { isolationLevel: 'Serializable', readOnly: true, deferrable: true } as const;
    expect(await client.transaction([
      client`select current_setting('transaction_isolation') as isolation,
        current_setting('transaction_read_only') as read_only,
        current_setting('transaction_deferrable') as deferrable`,
    ], options)).toEqual([[{ isolation: 'serializable', read_only: 'on', deferrable: 'on' }]]);
    await expect(client.transaction([
      client`insert into players (username, money) values ('read-only-batch', 0)`,
    ], options)).rejects.toMatchObject({ code: '25006' });
  });

  test.each([
    [undefined, 'read committed'],
    ['ReadUncommitted', 'read uncommitted'],
    ['ReadCommitted', 'read committed'],
    ['RepeatableRead', 'repeatable read'],
  ] as const)('applies batch isolation %s and explicit false flags', async (isolationLevel, isolation) => {
    const client = db.$client;
    expect(await client.transaction([
      client`select current_setting('transaction_isolation') as isolation,
        current_setting('transaction_read_only') as read_only,
        current_setting('transaction_deferrable') as deferrable`,
    ], { isolationLevel, readOnly: false, deferrable: false }))
      .toEqual([[{ isolation, read_only: 'off', deferrable: 'off' }]]);
  });

  test.each([
    ['Neon-Batch-Isolation-Level', 'invalid'],
    ['Neon-Batch-Read-Only', 'on'],
    ['Neon-Batch-Deferrable', 'off'],
  ])('refuses invalid batch header %s', async (header, value) => {
    const fetch_query = neonConfig.fetchFunction as typeof fetch;
    await expect(fetch_query('https://api.harness.local/sql', {
      method: 'POST',
      headers: {
        'Neon-Connection-String': TEST_DATABASE_URL,
        'Neon-Raw-Text-Output': 'true',
        'Neon-Array-Mode': 'true',
        [header]: value,
      },
      body: JSON.stringify({ queries: [{ query: 'select 1', params: [] }] }),
    })).rejects.toThrow(`Neon harness refused ${header} value "${value}"`);
  });

  test('preserves the Drizzle neon-http interactive transaction error', async () => {
    const transaction = db.transaction(async (tx) => tx.select().from(players));
    await expect(transaction).rejects.toHaveProperty('message', 'No transactions support in neon-http driver');
  });

  test('rejects multiple statements in one query, including inside batches', async () => {
    const client = db.$client;
    await expect(client.query('select 1; select 2')).rejects.toMatchObject({ code: '42601' });
    await expect(client.transaction([client.query('select 1; select 2')])).rejects.toMatchObject({ code: '42601' });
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

// @neondatabase/serverless 1.2.0 reads neonConfig.fetchFunction at execution.
// It sends a POST with the resolved Neon-Connection-String, raw-text and array-mode
// headers, and { query, params } with text/null parameters. It parses text rows by
// field OID, sets rowAsArray to the caller's mode, and maps HTTP 400 to NeonDbError.
import { Buffer } from 'node:buffer';
import { PGlite, parse, protocol } from '@electric-sql/pglite';
import { neonConfig } from '@neondatabase/serverless';
import type { PgTable } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/pglite';
import { createSchema, truncateSchemaSQL } from './schema';

export const TEST_DATABASE_URL = 'postgresql://harness:harness@neon.harness.local/neondb';

const SQL_ENDPOINTS = new Set(['https://api.harness.local/sql', 'https://apiauth.harness.local/sql']);
const ERROR_FIELDS = [
  'severity', 'code', 'detail', 'hint', 'position', 'internalPosition', 'internalQuery', 'where',
  'schema', 'table', 'column', 'dataType', 'constraint', 'file', 'line', 'routine',
] as const;

const BATCH_ISOLATION_LEVELS = new Map([
  ['ReadUncommitted', 'READ UNCOMMITTED'],
  ['ReadCommitted', 'READ COMMITTED'],
  ['RepeatableRead', 'REPEATABLE READ'],
  ['Serializable', 'SERIALIZABLE'],
]);

const { serialize, messages } = protocol;
let harness_active = false;

type QueryRequest = { query: string; params: (string | null)[] };

type BatchRequest = { queries: QueryRequest[]; begin: string };

export type NeonHarnessQuery = {
  readonly query: string;
  readonly params: readonly (string | null)[];
  readonly batch: number | null;
};
export type NeonHarnessMatch = string | RegExp | ((statement: QueryRequest) => boolean);
export type Hold = {
  /** Resolves at the requested count. Rejects if released before that count is reached. */
  readonly reached: Promise<void>;
  /** Releases the paused requests in arrival order and removes this hold. Safe to call again. */
  release: () => void;
};
export type NeonHarnessFailure =
  | { postgres: { code: string; message: string } & Partial<Record<typeof ERROR_FIELDS[number], string>> }
  | { http: { status: number; body?: string } }
  | { network: string };

type PendingHold = {
  match: NeonHarnessMatch;
  count: number;
  arrived: number;
  released: Promise<void>;
  markReached(): void;
  release: () => void;
};

function matchesStatement(match: NeonHarnessMatch, { query, params }: QueryRequest): boolean {
  if (typeof match === 'string') {
    return query.includes(match);
  }
  if (match instanceof RegExp) {
    // Test from the start without changing the caller's lastIndex.
    return new RegExp(match).test(query);
  }
  return match({ query, params: [...params] });
}

function matchLabel(match: NeonHarnessMatch): string {
  return typeof match === 'string' ? JSON.stringify(match) : String(match);
}

class InjectedFailure extends Error {
  constructor(readonly failure: NeonHarnessFailure) {
    super('Injected Neon harness failure');
  }
}

function isQueryRequest(body: unknown): body is QueryRequest {
  return typeof body === 'object' && body !== null && !('queries' in body)
    && 'query' in body && typeof body.query === 'string'
    && 'params' in body && Array.isArray(body.params)
    && body.params.every((value: unknown) => typeof value === 'string' || value === null);
}

function batchMode(headers: Headers, name: string, enabled: string, disabled: string): string {
  const value = headers.get(name);
  switch (value) {
    case null: return '';
    case 'true': return ` ${enabled}`;
    case 'false': return ` ${disabled}`;
    default: throw new Error(`Neon harness refused ${name} value ${JSON.stringify(value)}`);
  }
}

function batchBegin(headers: Headers): string {
  const value = headers.get('Neon-Batch-Isolation-Level');
  // @neondatabase/serverless CONFIG.md and README.md specify no HTTP default,
  // so use the Postgres default, READ COMMITTED.
  const level = value === null ? 'READ COMMITTED' : BATCH_ISOLATION_LEVELS.get(value);
  if (level === undefined) {
    throw new Error(`Neon harness refused Neon-Batch-Isolation-Level value ${JSON.stringify(value)}`);
  }
  const access = batchMode(headers, 'Neon-Batch-Read-Only', 'READ ONLY', 'READ WRITE');
  const deferrable = batchMode(headers, 'Neon-Batch-Deferrable', 'DEFERRABLE', 'NOT DEFERRABLE');
  return `BEGIN ISOLATION LEVEL ${level}${access}${deferrable}`;
}

async function readQueryRequest(request: Request): Promise<QueryRequest | BatchRequest> {
  const target = `${request.method} ${request.url}`;
  const header = request.headers.get('Neon-Connection-String');
  const connection = header === null ? null : URL.parse(header);
  connection?.searchParams.delete('application_name'); // Added by the driver on normal requests.
  if (connection?.href !== TEST_DATABASE_URL) {
    const database = connection ? `${connection.host}${connection.pathname}` : 'missing or invalid URL';
    throw new Error(`Neon harness refused Neon-Connection-String for ${database} at ${target}. Use TEST_DATABASE_URL.`);
  }

  if (request.method !== 'POST' || !SQL_ENDPOINTS.has(request.url)) {
    throw new Error(`Neon harness refused HTTP target ${target}`);
  }

  if (request.headers.get('Neon-Raw-Text-Output') !== 'true' || request.headers.get('Neon-Array-Mode') !== 'true') {
    throw new Error(`Neon harness requires raw-text array mode at ${target}`);
  }

  const body: unknown = await request.json().catch(() => undefined);
  if (isQueryRequest(body)) {
    return body;
  }
  if (typeof body === 'object' && body !== null && 'queries' in body
    && Array.isArray(body.queries) && body.queries.every(isQueryRequest)) {
    return { queries: body.queries, begin: batchBegin(request.headers) };
  }
  throw new Error(`Neon harness expects a query or batch with text or null parameters at ${target}`);
}

// The caller holds the exclusive lock through Sync, including after a query error.
async function executeStatement(pg: PGlite, { query, params }: QueryRequest) {
  // Parse without type hints and bind the driver's values in text format. This
  // also preserves the full RowDescription, which PGlite.query() projects down.
  const backend = await pg.execProtocolStream(Buffer.concat([
    serialize.parse({ text: query }),
    serialize.bind({ values: params }),
    serialize.describe({ type: 'P' }),
    serialize.execute(),
  ]), { syncToFs: false }).finally(async () => {
    await pg.execProtocolStream(serialize.sync(), { syncToFs: false });
  });

  const description = backend.find((message) => message instanceof messages.RowDescriptionMessage);
  const fields = description?.fields ?? [];
  // Register an identity parser for every actual result OID, including arrays and
  // user-defined types. PGlite's result parser preserves null before calling these.
  const parsers = Object.fromEntries(fields.map(({ dataTypeID }) => [dataTypeID, (value: string) => value]));
  const [result] = parse.parseResults(backend, parsers, { rowMode: 'array' });
  return {
    fields: fields.map(({ name, tableID, columnID, dataTypeID, dataTypeSize, dataTypeModifier }) => ({
      name, tableID, columnID, dataTypeID, dataTypeSize, dataTypeModifier,
      format: 'text', // Bind requests text (wire format 0).
    })),
    rows: result.rows,
    command: result.command ?? null,
    rowCount: result.rowCount ?? null, // Postgres only reports counts for some command tags.
    rowAsArray: true,
  };
}

async function executeBatch(
  pg: PGlite,
  { queries, begin }: BatchRequest,
  execute: (statement: QueryRequest) => ReturnType<typeof executeStatement>,
) {
  await executeStatement(pg, { query: begin, params: [] });
  try {
    const results = [];
    for (const query of queries) {
      results.push(await execute(query));
    }
    await executeStatement(pg, { query: 'COMMIT', params: [] });
    return { results };
  } catch (error) {
    await executeStatement(pg, { query: 'ROLLBACK', params: [] });
    throw error;
  }
}

async function executeRequest(execute: () => Promise<unknown>): Promise<Response> {
  try {
    return Response.json(await execute());
  } catch (error) {
    if (error instanceof InjectedFailure) {
      const { failure } = error;
      if ('postgres' in failure) {
        return Response.json(failure.postgres, { status: 400 });
      }
      if ('http' in failure) {
        return new Response(failure.http.body ?? null, { status: failure.http.status });
      }
      throw new TypeError(failure.network);
    }
    if (!(error instanceof messages.DatabaseError)) {
      throw error;
    }
    const fields = Object.fromEntries(ERROR_FIELDS.map((field) => [field, error[field]]));
    return Response.json({ message: error.message, ...fields }, { status: 400 });
  }
}

export async function createNeonHarness(options: { tables?: PgTable[] } = {}) {
  if (harness_active) {
    throw new Error('Close the active Neon harness before creating another one in this test worker');
  }

  const previous_fetch: unknown = neonConfig.fetchFunction;
  const truncate = truncateSchemaSQL(options.tables);
  const pg = new PGlite();
  const ready = createSchema(pg, options.tables);
  const query_log: NeonHarnessQuery[] = [];
  const pending: { match: NeonHarnessMatch; failure: NeonHarnessFailure }[] = [];
  const holds = new Set<PendingHold>();
  let batch_index = 0;
  let persistent_failure: NeonHarnessFailure | undefined;
  let closing: Promise<void> | undefined;

  /** Pauses matching HTTP requests before locking. A match anywhere in a batch holds the whole batch. */
  function hold(match: NeonHarnessMatch, { count = 1 }: { count?: number } = {}): Hold {
    if (!Number.isSafeInteger(count) || count < 1) {
      throw new Error('Neon harness hold count must be a positive safe integer');
    }
    let resolve_reached!: () => void;
    let reject_reached!: (error: Error) => void;
    let release_requests!: () => void;
    const reached = new Promise<void>((resolve, reject) => {
      resolve_reached = resolve;
      reject_reached = reject;
    });
    // A test can leave a registration unused without ever awaiting reached.
    void reached.catch(() => {});
    const released = new Promise<void>((resolve) => { release_requests = resolve; });
    const registration: PendingHold = {
      match, count, arrived: 0, released, markReached: resolve_reached,
      release: () => {
        if (!holds.delete(registration)) {
          return;
        }
        if (registration.arrived < count) {
          reject_reached(new Error(
            `Neon harness hold ${matchLabel(match)} was released before reaching ${String(count)} matching requests`,
          ));
        }
        release_requests();
      },
    };
    holds.add(registration);
    return { reached, release: registration.release };
  }

  function pauseRequest(statements: readonly QueryRequest[]): Promise<void> | undefined {
    for (const registration of holds) {
      if (registration.arrived < registration.count
        && statements.some((statement) => matchesStatement(registration.match, statement))) {
        if (++registration.arrived === registration.count) {
          registration.markReached();
        }
        return registration.released;
      }
    }
  }

  function releaseHolds(): void {
    for (const registration of holds) {
      registration.release();
    }
  }

  function failNext(match: NeonHarnessMatch, failure: NeonHarnessFailure): void {
    pending.push({ match, failure });
  }

  function failAll(failure: NeonHarnessFailure): void {
    persistent_failure = failure;
  }

  function clearFailures(): void {
    pending.length = 0;
    persistent_failure = undefined;
  }

  function assertNoPendingFailures(): void {
    if (pending.length) {
      const labels = pending.map(({ match }) => matchLabel(match));
      throw new Error(`Neon harness has unconsumed failNext registrations: ${labels.join(', ')}`);
    }
  }

  async function reset(): Promise<void> {
    const unfinished_holds = [...holds].map(({ match, arrived, count }) =>
      `${matchLabel(match)} (${String(arrived)}/${String(count)} reached)`,
    );
    releaseHolds();
    // Let released requests queue for the lock before truncating their effects.
    await Promise.resolve();
    await pg.runExclusive(async () => {
      // Report leftover registrations after cleanup so the next test starts clean.
      const leftovers: string[] = [];
      try {
        assertNoPendingFailures();
      } catch (error) {
        leftovers.push(error instanceof Error ? error.message : String(error));
      }
      if (unfinished_holds.length) {
        leftovers.push(`Neon harness has unreleased hold registrations: ${unfinished_holds.join(', ')}`);
      }
      if (truncate !== undefined) {
        await executeStatement(pg, { query: truncate, params: [] });
      }
      clearFailures();
      query_log.length = 0;
      batch_index = 0;
      if (leftovers.length) {
        throw new Error(leftovers.join('\n'));
      }
    });
  }

  function execute(statement: QueryRequest) {
    const index = pending.findIndex(({ match }) => matchesStatement(match, statement));
    const failure = index === -1 ? persistent_failure : pending.splice(index, 1)[0].failure;
    if (failure) {
      throw new InjectedFailure(failure);
    }
    return executeStatement(pg, statement);
  }

  const fetch_query: typeof fetch = async (input, init) => {
    let request: Request;
    try {
      request = new Request(input, init);
    } catch (cause) {
      const url = input instanceof Request ? input.url : String(input);
      const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
      throw new Error(`Neon harness refused HTTP target ${method} ${url}`, { cause });
    }
    const body = await readQueryRequest(request);
    await ready;
    if (!closing) {
      const paused = pauseRequest('queries' in body ? body.queries : [body]);
      if (paused) {
        // Waiters on the same gate queue for the database lock in arrival order.
        await paused;
      }
    }
    if (closing) {
      throw new Error(`Neon harness is closed for ${request.url}`);
    }
    return executeRequest(() => pg.runExclusive(async () => {
      // Log execution order. A batch logs all its submitted statements when it starts.
      if ('queries' in body) {
        const batch = batch_index++;
        for (const { query, params } of body.queries) {
          query_log.push({ query, params: [...params], batch });
        }
        return executeBatch(pg, body, execute);
      }
      query_log.push({ query: body.query, params: [...body.params], batch: null });
      return execute(body);
    }));
  };

  function close(): Promise<void> {
    if (!closing) {
      neonConfig.fetchFunction = previous_fetch;
      closing = pg.close().finally(() => { harness_active = false; });
      releaseHolds();
    }
    return closing;
  }

  harness_active = true;
  neonConfig.fetchFunction = fetch_query;
  try {
    await ready;
    const queries: readonly NeonHarnessQuery[] = query_log;
    return { pg, drizzle: drizzle(pg), close, reset, queries, hold, failNext, failAll, clearFailures, assertNoPendingFailures };
  } catch (error) {
    await close();
    throw error;
  }
}

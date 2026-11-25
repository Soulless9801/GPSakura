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
export type NeonHarnessFailure =
  | { postgres: { code: string; message: string } & Partial<Record<typeof ERROR_FIELDS[number], string>> }
  | { http: { status: number; body?: string } }
  | { network: string };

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
  let batch_index = 0;
  let persistent_failure: NeonHarnessFailure | undefined;
  let closing: Promise<void> | undefined;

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
      const labels = pending.map(({ match }) => typeof match === 'string' ? JSON.stringify(match) : String(match));
      throw new Error(`Neon harness has unconsumed failNext registrations: ${labels.join(', ')}`);
    }
  }

  async function reset(): Promise<void> {
    await pg.runExclusive(async () => {
      // Report a leftover failure only after a clean reset, so it fails one test, not every later one.
      let leftover: Error | undefined;
      try {
        assertNoPendingFailures();
      } catch (error) {
        leftover = error instanceof Error ? error : new Error(String(error));
      }
      if (truncate !== undefined) {
        await executeStatement(pg, { query: truncate, params: [] });
      }
      clearFailures();
      query_log.length = 0;
      batch_index = 0;
      if (leftover) {
        throw leftover;
      }
    });
  }

  function execute(statement: QueryRequest) {
    const { query, params } = statement;
    const index = pending.findIndex(({ match }) => {
      if (typeof match === 'string') {
        return query.includes(match);
      }
      if (match instanceof RegExp) {
        // Test from the start without changing the caller's lastIndex.
        return new RegExp(match).test(query);
      }
      return match({ query, params: [...params] });
    });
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
    if (closing) {
      throw new Error(`Neon harness is closed for ${request.url}`);
    }
    return executeRequest(() => pg.runExclusive(async () => {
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
    }
    return closing;
  }

  harness_active = true;
  neonConfig.fetchFunction = fetch_query;
  try {
    await ready;
    const queries: readonly NeonHarnessQuery[] = query_log;
    return { pg, drizzle: drizzle(pg), close, reset, queries, failNext, failAll, clearFailures, assertNoPendingFailures };
  } catch (error) {
    await close();
    throw error;
  }
}

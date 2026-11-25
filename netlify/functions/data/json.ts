import { DrizzleQueryError } from 'drizzle-orm';
import { serialize } from '../../../src/utils/serial.ts';

// drizzle wraps every database error in a DrizzleQueryError whose message is the failed SQL
// and its parameters; report the database error it wraps instead.
export function errorMessage(error: unknown): string {
    const reported = error instanceof DrizzleQueryError && error.cause instanceof Error ? error.cause : error;
    return reported instanceof Error ? reported.message : String(reported);
}

export function errorJSON(message: string, code = 400): Response {
    return new Response(serialize({ error: message }), {
        status: code,
        headers: { "Content-Type": "application/json" },
    });
}

export function successJSON(payload: object | null): Response {
    // Preserve the shared Map encoding used by the game clients.
    return new Response(serialize(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
    });
}

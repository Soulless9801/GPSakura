import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { errorJSON } from './data/json.ts';

dotenv.config();

const { SPREADSHEET_ID } = process.env;

export default async function handler(_request: Request): Promise<Response> {

    let tsv;

    try {

        const SHEET_ID : string = '0';
        const url : string = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/export?format=tsv&gid=${SHEET_ID}`;

        const res = await fetch(url);

        if (!res.ok) {throw new Error();}

        tsv = await res.text();

    } catch {
        try {
            const filePath = path.resolve('./netlify/functions/data/cfProblems.tsv');
            tsv = fs.readFileSync(filePath, 'utf8');
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            return errorJSON(`codeforces-sheet-data: Internal server error ${message}`, 500);
        }
    }

    return new Response(tsv, {
        status: 200,
        headers: { 'Content-Type': 'text/tab-separated-values' },
    });
}

import dotenv from 'dotenv';

dotenv.config();

import fs from 'node:fs';
import path from 'node:path';

import * as firebase from 'firebase/app';
import * as fireStore from 'firebase/firestore/lite'; // one read per request needs no realtime connection

import { errorJSON, errorMessage, successJSON } from './data/json.ts';

export const firebaseConfig = {
    get apiKey() { return process.env.FIREBASE_API_KEY; },
    get authDomain() { return process.env.FIREBASE_AUTH_DOMAIN; },
    get databaseURL() { return process.env.FIREBASE_DATABASE_URL; },
    get projectId() { return process.env.FIREBASE_PROJECT_ID; },
    get storageBucket() { return process.env.FIREBASE_STORAGE_BUCKET; },
    get messagingSenderId() { return process.env.FIREBASE_MESSAGING_SENDER_ID; },
    get appId() { return process.env.FIREBASE_APP_ID; },
    get measurementId() { return process.env.FIREBASE_MEASUREMENT_ID; },
};

export default async function handler(request: Request): Promise<Response> {

    let body;
    try {
        body = JSON.parse((await request.text()) || '{}');
        if (body === null || typeof body !== "object" || Array.isArray(body)) {return errorJSON("Invalid request body", 400);}
    } catch {
        return errorJSON("Invalid JSON", 400);
    }

    const firebaseApp = firebase.getApps().length ? firebase.getApp() : firebase.initializeApp({ ...firebaseConfig });

    const col : string = String(body.col || "").trim();
    const loc : string = String(body.loc || "").trim();
    const id : string = String(body.id || "").trim();

    let collection;

    try {

        const db = fireStore.getFirestore(firebaseApp);

        const snap = await fireStore.getDocs(fireStore.collection(db, col));

        if (snap.empty) {throw new Error();}

        collection = snap.docs.map((doc) => Object.fromEntries(
            Object.entries<unknown>({ id: doc.id, ...doc.data() }).map(([key, value]) =>
                [key, value instanceof fireStore.Timestamp ? value.toDate().toISOString() : value]),
        ));

    } catch {
        // `loc` names a file in the data directory. Allow only a bare name so it cannot
        // contain a separator or `..` and walk out of that directory.
        if (!/^[A-Za-z0-9_-]+$/.test(loc)) {return errorJSON("firebase-collection-query: Invalid loc", 400);}

        try {
            const filePath = path.join(path.resolve('./netlify/functions/data'), `${loc}.json`);
            collection = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            // Timestamps should already be in ISO format
        } catch (error) {
            return errorJSON(`firebase-collection-query: Error fetching collection from Firestore and local fallback: ${errorMessage(error)}`, 500);
        }   
    }

    if (id) {return successJSON(collection.find((doc: { id?: string }) => doc.id === id) || null);}

    return successJSON(collection);
}

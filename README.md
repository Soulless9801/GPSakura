# GPSakura

A passion project manifested

- [Netlify](https://gpsakura.netlify.app) build

## Testing

```bash
npm run test:run   # run every test once
npm test           # watch mode
npm run coverage   # tests + coverage, enforces the floors in vitest.config.ts
```

Database tests run the real Neon driver against an in-process Postgres
([PGlite](https://github.com/electric-sql/pglite)) through `test/harness/neon.ts`. They
need no network or database account. In a test file:

```ts
const harness = await createNeonHarness();       // beforeAll: Postgres with db/schema.ts tables
await harness.reset();                           // beforeEach: empty tables, ids from 1
await harness.drizzle.insert(players).values(…); // seed or read state directly
harness.failNext('insert', { network: 'offline' }); // make the next matching query fail
const hold = harness.hold('select', { count: 2 });  // pause two callers at a query…
await hold.reached; hold.release();                 // …then let them race
await harness.close();                           // afterAll
```

## Credits

### Core Framework

- [React](https://github.com/facebook/react) 
- [React DOM](https://github.com/facebook/react)
- [React Router](https://github.com/remix-run/react-router)
- [Vite](https://github.com/vitejs/vite)

### Mathematical Typesetting & Syntax Highlighting

- [Katex](https://github.com/KaTeX/KaTeX)
- [Shiki](https://github.com/AVGVSTVS96/react-shiki)

### UI, Animations, Icons
- [Bootstrap](https://github.com/twbs/bootstrap)
- [Motion (formerly Framer Motion)](https://github.com/motiondivision/motion)
- [Font Awesome Free](https://github.com/FortAwesome/Font-Awesome)
- [Three.js](https://github.com/mrdoob/three.js)

### Utilities
- [jQuery](https://jquery.com)
- [Datatables](https://github.com/DataTables/DataTables)
- [datatables.net-dt](https://github.com/DataTables/Dist-DataTables-DataTables)

### APIs

- [Firebase](https://github.com/firebase/firebase-js-sdk)
- [dotenv](https://github.com/motdotla/dotenv)

### Services

- [Ably](https://github.com/ably/ably-js)
- [Upstash Redis](https://github.com/upstash/redis-js)

### Tools

- [ESLint](https://github.com/eslint/eslint)
- [PGlite](https://github.com/electric-sql/pglite)
- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react)

All third-party software are used in accordance with their respective licenses as listed on project websites or repositories.

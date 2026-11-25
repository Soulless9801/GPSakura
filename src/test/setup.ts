import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";
import { TEST_DATABASE_URL } from "../../test/harness/env";

process.env.NEON_DATABASE_URL = TEST_DATABASE_URL;

// Testing Library only registers its own cleanup when `afterEach` is a global; this project
// imports test functions explicitly, so unmount rendered trees here. A no-op in node tests.
afterEach(() => {
    cleanup();
});

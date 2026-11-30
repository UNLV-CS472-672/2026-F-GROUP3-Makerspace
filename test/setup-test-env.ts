import { installGlobals } from "@remix-run/node";
import "@testing-library/jest-dom/vitest";

installGlobals();
process.env.SESSION_SECRET ??= "test-secret";
import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/react";
import { afterEach } from "vitest";

// Pages are lazy-loaded, so a screen's first render waits on a module import; the 1s default is too tight when
// test files run in parallel. Stays under Vitest's 5s test timeout so real failures keep their descriptive error.
configure({ asyncUtilTimeout: 4000 });

afterEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});

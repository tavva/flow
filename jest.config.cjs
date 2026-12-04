// ABOUTME: Jest configuration for Flow's test suite.
// ABOUTME: Runs every test in one fixed time zone so local-date behaviour is the same on any machine.

// Tests that check local dates near midnight need a zone ahead of UTC. Set here, before Jest
// starts its workers, because Jest ignores changes to process.env.TZ made inside a test.
process.env.TZ = "Europe/London";

module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  roots: ["<rootDir>/src", "<rootDir>/tests"],
  testMatch: ["**/__tests__/**/*.ts", "**/?(*.)+(spec|test).ts", "**/?(*.)+(spec|test).tsx"],
  setupFilesAfterEnv: ["<rootDir>/tests/setup.ts"],
  testTimeout: 10000,
  transform: {
    "^.+\\.tsx?$": [
      "ts-jest",
      {
        tsconfig: "<rootDir>/tsconfig.test.json",
      },
    ],
    "^.+\\.jsx?$": [
      "ts-jest",
      {
        tsconfig: "<rootDir>/tsconfig.test.json",
      },
    ],
  },
  transformIgnorePatterns: [],
  collectCoverageFrom: ["src/**/*.ts", "src/**/*.tsx", "!src/**/*.d.ts", "!src/**/index.ts"],
  coverageThreshold: {
    global: {
      branches: 80,
      functions: 80,
      lines: 80,
      statements: 80,
    },
  },
  moduleFileExtensions: ["ts", "tsx", "js", "json"],
  // Use manual mocks from tests/__mocks__/ for ESM packages that Jest can't handle
  moduleNameMapper: {
    "^ink$": "<rootDir>/tests/__mocks__/ink.tsx",
    "^ink-testing-library$": "<rootDir>/tests/__mocks__/ink-testing-library/index.ts",
  },
};

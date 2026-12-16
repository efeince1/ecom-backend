// Tests run in UTC like Render, whatever the time zone of the machine.
// Set before Jest starts its workers, so every worker inherits it.
process.env.TZ = 'UTC'

/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['**/**/__tests__/**.test.ts'],
  setupFiles: ['<rootDir>/tests/setup-env.ts'],
};

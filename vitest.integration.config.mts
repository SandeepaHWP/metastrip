import { defineConfig } from 'vitest/config'

// Integration tests may call independent tools (exiftool, c2patool).
// They must run with network access denied. See docs/testing.md.
export default defineConfig({
  test: {
    include: ['tests/integration/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
  },
})

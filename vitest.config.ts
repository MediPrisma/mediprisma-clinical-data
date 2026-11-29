import { defineConfig } from 'vitest/config'

// Medication dates are read in Taipei, as in 醫析 (CI sets TZ too).
process.env.TZ = 'Asia/Taipei'

// Tests run against src, not the built dist.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
  },
})

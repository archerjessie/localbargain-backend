import { defineConfig } from 'vitest/config';

// End-to-end smoke test against the deployed stack (task 8.2). Not run in CI: it needs AWS credentials and a stack
// deployed with EnableSmokeTestAuth=true. Set SMOKE_STACK to pick a stack other than localbargain-dev.
export default defineConfig({
  test: {
    include: ['test/smoke/**/*.test.ts'],
    // Cold Lambdas plus Cognito and CloudFront round trips.
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});

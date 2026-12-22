import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

// Loading the config and typescript-eslint cold takes ~5 s under full parallel load, so warm it once.
const TIMEOUT = 30_000;
let eslint: ESLint;
beforeAll(async () => {
  eslint = new ESLint({ cwd: fileURLToPath(new URL('../..', import.meta.url)) });
  await eslint.lintText('export {};\n', { filePath: 'src/domain/warmup.ts' });
}, TIMEOUT);

// Lints a snippet as if it lived at `filePath`, using the real eslint.config.js (design D12).
const lint = async (filePath: string, code: string) => {
  const results = await eslint.lintText(`${code}\nexport {};\n`, { filePath });
  return results.flatMap((r) => r.messages).filter((m) => m.ruleId?.startsWith('no-restricted')).map((m) => m.message);
};

describe('hexagonal dependency rule (design D12)', () => {
  it.each([
    ['src/domain/x.ts', "import '@aws-sdk/client-dynamodb';", /Domain code must not use the AWS SDK/],
    ['src/domain/x.ts', "import type { APIGatewayProxyEvent } from 'aws-lambda';", /HTTP types/],
    ['src/domain/x.ts', "import 'zod';", /zod/],
    ['src/domain/x.ts', "import '../application/ports/identity.js';", /Domain code imports only from src\/domain/],
    ['src/domain/x.ts', "import '../../local/users.json';", /Domain code imports only from src\/domain/],
    ['src/domain/reference/x.ts', "import '../../adapters/inbound/http/responses.js';", /Domain code imports only/],
    ['src/domain/x.ts', 'const a = process.env.A;', /process\.env/],
    ['src/application/x.ts', "import '../adapters/outbound/dynamodb/offers.js';", /define a port/],
    ['src/application/ports/x.ts', "import '../../main/adapters.js';", /define a port/],
    ['src/application/x.ts', "import '@aws-sdk/client-s3';", /define a port/],
    ['src/application/x.ts', "import 'aws-lambda';", /HTTP types/],
    ['src/application/x.ts', 'isLocalMode();', /isLocalMode/],
    ['src/adapters/inbound/http/x.ts', "import '../../outbound/s3/images.js';", /call a use case/],
    ['src/adapters/inbound/http/x.ts', "import '../../../main/adapters.js';", /call a use case/],
    ['src/adapters/inbound/http/x.ts', "import '@aws-sdk/client-ssm';", /call a use case/],
    ['src/adapters/outbound/dynamodb/x.ts', "import '../s3/images.js';", /another outbound adapter/],
    ['src/adapters/outbound/dynamodb/x.ts', "import '../../inbound/http/responses.js';", /inbound adapters or main/],
    ['src/adapters/outbound/dynamodb/x.ts', "import '../../../main/adapters.js';", /inbound adapters or main/],
    ['src/main/x.ts', "import '@aws-sdk/client-dynamodb';", /src\/adapters\/outbound/],
  ])('%s rejects %s', async (filePath, code, message) => {
    const messages = await lint(filePath, code);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatch(message);
  }, TIMEOUT);

  it.each([
    ['src/domain/x.ts', "import './types.js'; import 'node:crypto';"],
    ['src/domain/reference/x.ts', "import '../types.js'; import './categories.js';"],
    ['src/application/ports/x.ts', "import '../../domain/types.js'; import '../admin.js';"],
    ['src/adapters/inbound/http/x.ts', "import '../../../application/admin.js'; import 'aws-lambda'; import 'zod';"],
    ['src/adapters/outbound/s3/x.ts', "import './client.js'; import '../../../application/ports/images.js'; import '@aws-sdk/client-s3';"],
    ['src/main/x.ts', "import '../adapters/outbound/s3/client.js'; const a = process.env.A; isLocalMode();"],
  ])('%s allows %s', async (filePath, code) => {
    expect(await lint(filePath, code)).toEqual([]);
  }, TIMEOUT);
});

import 'dotenv/config';
import { defineConfig } from 'vitest/config';

/**
 * Los e2e corren contra una base propia (`<base>_test`) en el mismo Postgres local, que se vacía en
 * cada archivo. Nunca contra otra cosa: si la URL no es local, se cortan antes de empezar.
 */
function testDatabaseUrl() {
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (!['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error(`Los e2e solo corren contra una base local, no contra ${url.hostname}`);
  }
  url.pathname = `${url.pathname.replace(/_test$/, '')}_test`;
  return url.toString();
}

const DATABASE_URL = testDatabaseUrl();
// Para globalSetup, que corre en este proceso y no recibe `test.env`.
process.env.DATABASE_URL = DATABASE_URL;
process.env.DIRECT_DATABASE_URL = DATABASE_URL;

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/**/*.e2e-spec.ts'],
    env: { DATABASE_URL, DIRECT_DATABASE_URL: DATABASE_URL },
    globalSetup: ['test/global-setup.ts'],
    // Todos los archivos comparten la misma base.
    fileParallelism: false,
    hookTimeout: 60_000,
  },
});

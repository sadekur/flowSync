// Which Postgres database the backend tests use. They wipe it before every
// test, so it must be throwaway: local, with a name ending in `_test`.
// Override with TEST_DATABASE_URL; anything else is refused.

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function testDatabaseUrl(): string {
  const value = process.env.TEST_DATABASE_URL ?? "postgresql://flowsync:flowsync@127.0.0.1:5432/flowsync_test";
  const url = new URL(value);
  const name = url.pathname.replace(/^\//, "");
  // `?host=` would override the host checked here.
  const local = LOCAL_HOSTS.has(url.hostname) && !url.searchParams.has("host");
  if (!/^postgres(ql)?:$/.test(url.protocol) || !local || !name.endsWith("_test")) {
    throw new Error(
      `Refusing to run tests against ${url.host}/${name}: TEST_DATABASE_URL must be a local postgresql:// URL whose database name ends in "_test".`,
    );
  }
  return value;
}

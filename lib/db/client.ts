import "server-only";
import postgres, { type Sql } from "postgres";

const shared = globalThis as typeof globalThis & { invoxaSql?: Sql };

export function db() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
  if (shared.invoxaSql) return shared.invoxaSql;

  const url = new URL(process.env.DATABASE_URL);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const poolSize = Number(process.env.DATABASE_POOL_SIZE || "4");
  if (!Number.isInteger(poolSize) || poolSize < 1 || poolSize > 20) {
    throw new Error("DATABASE_POOL_SIZE must be an integer between 1 and 20.");
  }
  const certificate = process.env.DATABASE_CA_CERT?.replaceAll("\\n", "\n");
  shared.invoxaSql = postgres(url.toString(), {
    ssl: local ? false : { rejectUnauthorized: true, ca: certificate },
    max: poolSize,
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: false,
    connection: { statement_timeout: 10000 },
  });
  return shared.invoxaSql;
}

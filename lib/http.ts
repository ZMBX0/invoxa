import "server-only";
import { isIP } from "node:net";
import { NextResponse } from "next/server";
import type { ZodType } from "zod";
import { appConfig } from "@/lib/config";
import { db } from "@/lib/db/client";

export class AppError extends Error {
  constructor(public status: number, public code: string, message: string, public field?: string) {
    super(message);
  }
}

export function json(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

export function endpoint<C>(handler: (request: Request, context: C) => Promise<Response>) {
  return async (request: Request, context: C) => {
    try {
      const config = appConfig();
      if (request.method !== "GET" && request.headers.get("origin") !== config.url.origin) {
        throw new AppError(403, "origin_mismatch", "This request must come from INVOXA.");
      }
      if (!config.databaseConfigured) throw new AppError(503, "setup_required", "INVOXA is waiting for database setup.");
      return await handler(request, context);
    } catch (error) {
      if (error instanceof AppError) {
        const response = json({ error: { code: error.code, message: error.message, field: error.field } }, error.status);
        if (error.status === 429) response.headers.set("Retry-After", "600");
        return response;
      }
      console.error("INVOXA request failed", error instanceof Error ? error.name : "UnknownError");
      return json({ error: { code: "internal", message: "Something went wrong. Please try again." } }, 500);
    }
  };
}

export async function readJson<T>(request: Request, schema: ZodType<T>): Promise<T> {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    throw new AppError(415, "content_type", "Send JSON for this request.");
  }
  const reader = request.body?.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let raw = "";
  let value: unknown;
  try {
    if (!reader) throw new Error("Missing body");
    for (;;) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      bytes += chunk.byteLength;
      if (bytes > 32_768) {
        await reader.cancel();
        throw new AppError(413, "body_too_large", "Request is too large.");
      }
      raw += decoder.decode(chunk, { stream: true });
    }
    value = JSON.parse(raw + decoder.decode());
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(400, "invalid_json", "Send a valid JSON object.");
  } finally {
    reader?.releaseLock();
  }
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new AppError(400, "validation", issue.message, issue.path[0]?.toString());
  }
  return result.data;
}

export function requestBucket(request: Request) {
  const header = process.env.TRUSTED_CLIENT_IP_HEADER;
  const ip = header ? request.headers.get(header) : null;
  return ip && isIP(ip) ? ip : "shared";
}

export async function throttle(scope: string, key: string, limit: number) {
  const sql = db();
  const [allowed] = await sql<{ hits: number }[]>`
    insert into invoxa.rate_limits (scope, key, bucket, hits)
    values (${scope}, ${key}, date_bin('10 minutes', now(), '2000-01-01'::timestamptz), 1)
    on conflict (scope, key, bucket) do update set hits = invoxa.rate_limits.hits + 1
    where invoxa.rate_limits.hits < ${limit}
    returning hits
  `;
  if (!allowed) throw new AppError(429, "rate_limited", "Too many requests. Try again in a few minutes.");
}

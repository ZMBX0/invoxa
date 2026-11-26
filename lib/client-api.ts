export class RequestError extends Error {
  constructor(message: string, public field?: string) {
    super(message);
  }
}

export async function mutate<T>(url: string, body?: unknown, method = "POST"): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new RequestError("Unable to reach INVOXA. Check your connection and try again.");
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw new RequestError(result?.error?.message ?? "Something went wrong. Please try again.", result?.error?.field);
  }
  return result;
}

import { invoiceFilter } from "@/lib/validation/schemas";

export type Param = string | string[] | undefined;
type Params = Record<string, Param>;

export function pageNumber(param: Param) {
  return typeof param === "string" && /^\d{1,5}$/.test(param) ? Math.max(1, Number(param)) : 1;
}

export function readFilters(params: Params) {
  const search = typeof params.q === "string" ? params.q.trim().slice(0, 100) : "";
  const status = invoiceFilter.safeParse(params.status);
  return { search, status: status.success ? status.data : undefined, page: pageNumber(params.page) };
}

export function listHref(path: string, page: number, filters?: ReturnType<typeof readFilters>) {
  const query = new URLSearchParams();
  if (filters?.search) query.set("q", filters.search);
  if (filters?.status) query.set("status", filters.status);
  if (page > 1) query.set("page", String(page));
  return query.size ? path + "?" + query : path;
}

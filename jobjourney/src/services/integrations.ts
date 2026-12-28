import { request, tenantUrl } from "./apiService";

export type Credential = { id: string; name: string; canPropose: boolean; createdAt: string;
  lastUsedAt: string | null; expiresAt: string; revokedAt: string | null };
type Event = { id: string; keyId: string | null; createdAt: string; operation: string;
  result: string; jobId: string | null; requestId: string };
export type Dashboard = { credentials: Credential[]; events: Event[];
  batches: { id: string; createdAt: string; keyId: string | null; expiresAt: string }[] };
export type Row = { index: number; result: "pending" | "duplicate" | "rejected" | "created" | "dismissed";
  reason?: string; jobId?: string; match?: { company: string; role: string; status: string; id: string };
  job?: Record<string, string | number | null> };
export type Batch = { id: string; key: { name: string } | null; items: Row[]; decidedAt: string | null; expiresAt: string };
type Options = { name: string; canPropose: boolean; days: number };

const call = <T>(suffix: string, body?: object, method = body ? "POST" : "GET") =>
  request<T>(tenantUrl("/integrations" + suffix), { method, body, fallback: "Could not update integrations." });

export const integrations = {
  async page() {
    const data = await call<Dashboard>("");
    if (!Array.isArray(data?.batches) || !Array.isArray(data?.events) || !Array.isArray(data?.credentials)) {
      throw new Error("The server did not return integration settings. Check the API version and retry.");
    }
    return data;
  },
  issue: (data: Options, replace?: string) => call<{ token: string; credential: Credential }>(
    replace ? "/keys/" + replace + "/rotate" : "/keys", data),
  revoke: (id: string) => call("/keys/" + id, undefined, "DELETE"),
  get: (id: string) => call<Batch>("/batches/" + encodeURIComponent(id)),
  decide: (id: string, selected: number[]) => call("/batches/" + id, { selected }),
  import: (jobs: unknown[]) => call<{ batchId: string }>("/import", { jobs }),
  research: (jobId: string) => call<Record<string, string | number | null>>("/research/" + jobId),
};

import { QUOTA_EXCEEDED_EVENT } from "./billing-events";
import type {
  Architecture,
  ArchitectureListItem,
  ComparisonListItem,
  ComparisonResult,
  EventPage,
  ExampleBundle,
  ExamplesResponse,
  Overview,
  ReportDocument,
  ReportListItem,
  RequestPage,
  Scenario,
  SimulationDetail,
  SimulationListItem,
  SimulationMeta,
  ValidationIssue,
  ValidationReport,
} from "./types";

const configuredBase = process.env.NEXT_PUBLIC_FAULTLINE_API?.trim();

export const API_BASE = (configuredBase || "http://localhost:8000").replace(/\/+$/, "");

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface HealthResponse {
  status: string;
  service: string;
  version: string;
  database: string;
  engine: {
    name: string;
    model: string;
    simulated_data: boolean;
  };
  time: string;
}

export interface ListResponse<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface ArchitectureResponse {
  architecture: Architecture;
  validation: ValidationReport;
}

export interface ArchitecturePayload {
  name: string;
  description: string;
  nodes: Architecture["nodes"];
  edges: Architecture["edges"];
}

export interface SimulationCreatePayload {
  architecture_id?: string;
  architecture?: ArchitecturePayload;
  scenario: Scenario;
  name?: string;
}

export interface SimulationCreateResponse {
  simulation: SimulationMeta;
  warnings: ValidationIssue[];
  poll: string;
  events: string;
}

export interface ComparePayload {
  architecture_a_id?: string;
  architecture_b_id?: string;
  architecture_a?: ArchitecturePayload;
  architecture_b?: ArchitecturePayload;
  scenario: Scenario;
  name?: string;
}

export interface CompareResponse {
  comparison: ComparisonResult;
  id: string;
}

export interface ComparisonDetailResponse {
  comparison: ComparisonResult;
  id: string;
  created_at: string;
}

function errorFromDetail(detail: unknown): { code: string; message: string; details?: unknown } | null {
  if (typeof detail === "string") {
    return { code: "request_failed", message: detail };
  }
  if (detail && typeof detail === "object") {
    const record = detail as Record<string, unknown>;
    return {
      code: typeof record.code === "string" ? record.code : "request_failed",
      message: typeof record.message === "string" ? record.message : "Request failed",
      details: record.errors ?? record.details,
    };
  }
  return null;
}

async function parseError(response: Response): Promise<ApiError> {
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    // Non-JSON error body; fall back to status text.
  }
  const envelope =
    payload && typeof payload === "object" && "error" in payload
      ? (payload as { error?: unknown }).error
      : null;
  const fromError = errorFromDetail(envelope);
  if (fromError) {
    return new ApiError(response.status, fromError.code, fromError.message, fromError.details);
  }
  const detail =
    payload && typeof payload === "object" && "detail" in payload
      ? (payload as { detail?: unknown }).detail
      : null;
  const fromDetail = errorFromDetail(detail);
  if (fromDetail) {
    return new ApiError(response.status, fromDetail.code, fromDetail.message, fromDetail.details);
  }
  return new ApiError(
    response.status,
    `http_${response.status}`,
    response.statusText || `Request failed with status ${response.status}`,
  );
}

function authHeaders(): Record<string, string> {
  // Cloud builds set this after sign-in. The OSS build never has a token, so
  // it sends exactly the same request as before billing existed.
  if (typeof window === "undefined") return {};
  try {
    const token = window.localStorage.getItem("faultline_token");
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      cache: "no-store",
      headers: {
        Accept: "application/json",
        ...authHeaders(),
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
    });
  } catch (error) {
    throw new ApiError(
      0,
      "network_error",
      `Cannot reach the FAULTLINE API at ${API_BASE}. Is the backend running?`,
      error,
    );
  }
  if (!response.ok) {
    const error = await parseError(response);
    if (response.status === 402 && typeof window !== "undefined") {
      // Let the upgrade dialog react without every caller handling 402.
      window.dispatchEvent(
        new CustomEvent(QUOTA_EXCEEDED_EVENT, { detail: error.details }),
      );
    }
    throw error;
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

/** Shared request helper for modules, such as billing, that own their types. */
export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  return request<T>(path, init);
}

async function requestText(path: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      cache: "no-store",
      headers: authHeaders(),
    });
  } catch (error) {
    throw new ApiError(0, "network_error", `Cannot reach the FAULTLINE API at ${API_BASE}.`, error);
  }
  if (!response.ok) {
    throw await parseError(response);
  }
  return response.text();
}

function query(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : "";
}

export const api = {
  baseUrl: API_BASE,

  health: () => request<HealthResponse>("/api/health"),

  overview: () => request<Overview>("/api/overview"),

  examples: () => request<ExamplesResponse>("/api/examples"),

  examplesOne: (key: string) => request<ExampleBundle>(`/api/examples/${encodeURIComponent(key)}`),

  architectures: {
    list: (limit = 100) =>
      request<ListResponse<ArchitectureListItem>>(`/api/architectures${query({ limit })}`),
    get: (id: string) =>
      request<ArchitectureResponse>(`/api/architectures/${encodeURIComponent(id)}`),
    create: (payload: ArchitecturePayload) =>
      request<ArchitectureResponse>("/api/architectures", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    update: (id: string, payload: ArchitecturePayload) =>
      request<ArchitectureResponse>(`/api/architectures/${encodeURIComponent(id)}`, {
        method: "PUT",
        body: JSON.stringify(payload),
      }),
    remove: (id: string) =>
      request<void>(`/api/architectures/${encodeURIComponent(id)}`, { method: "DELETE" }),
    validate: (architecture: ArchitecturePayload, injections: Scenario["injections"] = []) =>
      request<ValidationReport>("/api/architectures/validate", {
        method: "POST",
        body: JSON.stringify({ architecture, injections }),
      }),
  },

  simulations: {
    list: (params: { limit?: number; offset?: number; status?: string } = {}) =>
      request<ListResponse<SimulationListItem>>(
        `/api/simulations${query({
          limit: params.limit,
          offset: params.offset,
          status: params.status,
        })}`,
      ),
    get: (
      id: string,
      options: { includeTimeline?: boolean; includeRequests?: boolean } = {},
    ) =>
      request<SimulationDetail>(
        `/api/simulations/${encodeURIComponent(id)}${query({
          include_timeline: options.includeTimeline,
          include_requests: options.includeRequests,
        })}`,
      ),
    create: (payload: SimulationCreatePayload) =>
      request<SimulationCreateResponse>("/api/simulations", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    events: (
      id: string,
      params: {
        limit?: number;
        offset?: number;
        nodeId?: string;
        requestId?: number;
        types?: string;
        severity?: string;
      } = {},
    ) =>
      request<EventPage>(
        `/api/simulations/${encodeURIComponent(id)}/events${query({
          limit: params.limit,
          offset: params.offset,
          node_id: params.nodeId,
          request_id: params.requestId,
          types: params.types,
          severity: params.severity,
        })}`,
      ),
    requests: (
      id: string,
      params: { limit?: number; offset?: number; success?: boolean; failedNode?: string } = {},
    ) =>
      request<RequestPage>(
        `/api/simulations/${encodeURIComponent(id)}/requests${query({
          limit: params.limit,
          offset: params.offset,
          success: params.success,
          failed_node: params.failedNode,
        })}`,
      ),
    comparisons: (limit = 20) =>
      request<{ items: ComparisonListItem[] }>(
        `/api/simulations/comparisons${query({ limit })}`,
      ),
    comparison: (id: string) =>
      request<ComparisonDetailResponse>(
        `/api/simulations/comparisons/${encodeURIComponent(id)}`,
      ),
    compare: (payload: ComparePayload) =>
      request<CompareResponse>("/api/simulations/compare", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
  },

  reports: {
    list: (limit = 100) => request<ListResponse<ReportListItem>>(`/api/reports${query({ limit })}`),
    get: (id: string) =>
      request<ReportDocument>(`/api/reports/${encodeURIComponent(id)}${query({ format: "json" })}`),
    markdown: (id: string) =>
      requestText(`/api/reports/${encodeURIComponent(id)}${query({ format: "markdown" })}`),
    downloadUrl: (id: string, format: "json" | "markdown") =>
      `${API_BASE}/api/reports/${encodeURIComponent(id)}${query({
        format,
        download: true,
      })}`,
  },
};

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "Unexpected error";
}

export function errorDetails(error: unknown): ValidationIssue[] {
  if (error instanceof ApiError && Array.isArray(error.details)) {
    return error.details as ValidationIssue[];
  }
  return [];
}

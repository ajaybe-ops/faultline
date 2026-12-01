/**
 * Cloud billing client.
 *
 * Every entry point is inert when the API is local: `loadUsage()` returns
 * `null` without making a request, and the billing components render nothing.
 * That is what keeps the open-source install identical to before billing
 * existed.
 */

import { API_BASE, ApiError, apiRequest } from "./api";

export interface Usage {
  account_id: string;
  plan: string;
  lane: string;
  credits_used: number;
  credits_total: number | null;
  period_start: string | null;
  period_end: string | null;
}

export interface AccountInfo {
  account_id: string;
  plan: string;
  lane: string;
  email: string | null;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** True when the configured API is the local OSS backend. */
export function isLocalApi(base: string = API_BASE): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(base).hostname);
  } catch {
    return false;
  }
}

/**
 * Load the current account's usage, or `null` when billing is not active.
 *
 * A 404 means the OSS backend or an auth-disabled deployment; a 401 means the
 * caller is signed out. Both hide billing UI instead of surfacing an error.
 */
export async function loadUsage(base: string = API_BASE): Promise<Usage | null> {
  if (isLocalApi(base)) return null;
  try {
    return await apiRequest<Usage>("/api/account/usage");
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.status === 404 || error.status === 401 || error.status === 0)
    ) {
      return null;
    }
    throw error;
  }
}

export async function loadAccount(): Promise<AccountInfo | null> {
  if (isLocalApi()) return null;
  try {
    return await apiRequest<AccountInfo>("/api/account");
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.status === 404 || error.status === 401 || error.status === 0)
    ) {
      return null;
    }
    throw error;
  }
}

/** Create a Stripe Checkout session and return its redirect URL. */
export async function startCheckout(plan: "pro" | "team" = "pro"): Promise<string> {
  const result = await apiRequest<{ url: string }>(
    `/api/billing/checkout?plan=${encodeURIComponent(plan)}`,
    { method: "POST" },
  );
  return result.url;
}

/** Open the Stripe Customer Portal and return its redirect URL. */
export async function startPortal(): Promise<string> {
  const result = await apiRequest<{ url: string }>("/api/billing/portal", {
    method: "POST",
  });
  return result.url;
}

export function formatCredits(value: number): string {
  return value.toLocaleString("en-US");
}

export function planLabel(plan: string): string {
  switch (plan) {
    case "pro":
      return "Pro";
    case "team":
      return "Team";
    case "enterprise":
      return "Enterprise";
    default:
      return "Free";
  }
}

/** True when the plan can spend money, i.e. checkout is not the next step. */
export function isPaidPlan(plan: string): boolean {
  return plan === "pro" || plan === "team" || plan === "enterprise";
}

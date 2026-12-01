/**
 * Billing event names shared by the API client and the UI.
 *
 * Kept in their own module so `lib/api.ts` and `lib/billing.ts` do not import
 * each other just to agree on a string.
 */

export const QUOTA_EXCEEDED_EVENT = "faultline:quota-exceeded";
export const OPEN_UPGRADE_EVENT = "faultline:open-upgrade";

export interface QuotaExceededDetail {
  upgrade_url?: string;
  credits_used?: number;
  credits_included?: number;
  credits_required?: number;
}

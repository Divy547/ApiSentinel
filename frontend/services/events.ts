import { apiClient } from "./apiClient";

/**
 * The address of the API itself, for the live event stream only. The stream cannot go through
 * the Next.js proxy (a host may cut a response that stays open for hours), so the browser opens
 * it directly. Unset means live updates are off and the pages poll instead.
 */
export const STREAM_BASE_URL = (process.env.NEXT_PUBLIC_STREAM_URL ?? "").replace(/\/+$/, "");

/** What the server pushes. The account id never reaches the browser. */
export type LiveMessage =
  | {
      type: "check";
      apiConfigId: string;
      isUp: boolean;
      statusCode: number | null;
      responseTime: number;
      error: string | null;
      checkedAt: string;
    }
  | { type: "incident"; apiConfigId: string; incidentId: string; action: "opened" | "resolved" }
  /** Events may have been missed (the server lost its Redis link, or this tab reconnected): fetch again. */
  | { type: "resync" };

/** A one-time ticket that lets the browser open the stream without cookies. */
export async function getStreamTicket(): Promise<string> {
  return (await apiClient.post("/api/events/ticket")).data.ticket;
}

export function streamUrl(ticket: string): string {
  return `${STREAM_BASE_URL}/api/events/stream?ticket=${encodeURIComponent(ticket)}`;
}

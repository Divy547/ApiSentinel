"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/context/AuthProvider";
import { getStreamTicket, STREAM_BASE_URL, streamUrl } from "@/services/events";
import type { LiveMessage } from "@/services/events";

/** Pages fetch at most this often because of events, however many arrive. */
const THROTTLE_MS = 1000;
/** While the stream is live, the polling safety net runs this many times less often. */
const LIVE_POLL_SLOWDOWN = 10;
const MAX_RETRY_MS = 30_000;

export interface RefreshOptions {
  /** Polling period while the stream is down. */
  pollSec: number;
  /** Only events for this monitor trigger a fetch (incident-less events like "resync" always do). */
  monitorId?: string | (() => string | undefined);
  /** Which kinds of events matter to the page. Default: all. */
  kinds?: Array<"check" | "incident">;
}

type LiveContextValue = {
  /** True while the stream is connected. */
  live: boolean;
  /**
   * Calls `load` when something relevant happens, and on a timer as a safety net (every
   * `pollSec` while the stream is down, much less often while it is up). Returns a cleanup.
   */
  refreshOn: (load: () => void | Promise<void>, options: RefreshOptions) => () => void;
};

const LiveContext = createContext<LiveContextValue | null>(null);

/**
 * Holds the one event stream of the signed-in user. It asks the API for a one-time ticket,
 * opens the stream with it, reconnects (with a new ticket) after any failure, and tells the
 * pages to fetch again after every reconnect, so nothing missed while offline stays missing.
 * Without NEXT_PUBLIC_STREAM_URL, or when the stream cannot be opened, the pages poll as before.
 */
export function LiveProvider({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  const [live, setLive] = useState(false);
  const liveRef = useRef(false);
  const listeners = useRef(new Set<(message: LiveMessage) => void>());

  const emit = useCallback((message: LiveMessage) => {
    for (const listener of listeners.current) listener(message);
  }, []);

  useEffect(() => {
    if (status !== "authenticated" || !STREAM_BASE_URL || typeof EventSource === "undefined") return;

    let stopped = false;
    let source: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;

    const setConnected = (value: boolean) => {
      liveRef.current = value;
      setLive(value);
    };

    function scheduleRetry() {
      if (stopped) return;
      const delay = Math.min(MAX_RETRY_MS, 1000 * 2 ** attempt) + Math.random() * 500;
      attempt++;
      retryTimer = setTimeout(connect, delay);
    }

    async function connect() {
      let ticket: string;
      try {
        ticket = await getStreamTicket();
      } catch {
        return scheduleRetry(); // logged out (the auth provider handles that), or the API is down
      }
      if (stopped) return;

      const es = new EventSource(streamUrl(ticket));
      source = es;
      es.addEventListener("ready", () => {
        attempt = 0;
        setConnected(true);
        // Whatever happened while we were not connected is not in the pages yet.
        emit({ type: "resync" });
      });
      for (const type of ["check", "incident", "resync"] as const) {
        es.addEventListener(type, (event) => {
          try {
            emit({ ...JSON.parse((event as MessageEvent).data), type } as LiveMessage);
          } catch {
            /* ignore a malformed message */
          }
        });
      }
      // A ticket works once, so the browser's own automatic reconnect would fail: close and start over.
      es.onerror = () => {
        es.close();
        if (source === es) source = null;
        setConnected(false);
        scheduleRetry();
      };
    }

    void connect();
    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      source?.close();
      setConnected(false);
    };
  }, [status, emit]);

  const refreshOn = useCallback<LiveContextValue["refreshOn"]>(
    (load, { pollSec, monitorId, kinds }) => {
      let last = 0;
      let pending: ReturnType<typeof setTimeout> | undefined;
      let quietTicks = 0;

      const run = () => {
        pending = undefined;
        last = Date.now();
        void load();
      };
      // Leading edge when quiet, otherwise one fetch at the end of the throttle window.
      const schedule = () => {
        if (pending) return;
        pending = setTimeout(run, Math.max(0, THROTTLE_MS - (Date.now() - last)));
      };

      const listener = (message: LiveMessage) => {
        if (message.type !== "resync") {
          if (kinds && !kinds.includes(message.type)) return;
          const wanted = typeof monitorId === "function" ? monitorId() : monitorId;
          if (wanted && message.apiConfigId !== wanted) return;
        }
        schedule();
      };
      listeners.current.add(listener);

      const timer = setInterval(() => {
        quietTicks++;
        if (liveRef.current && quietTicks < LIVE_POLL_SLOWDOWN) return;
        quietTicks = 0;
        schedule();
      }, Math.max(1, pollSec) * 1000);

      return () => {
        listeners.current.delete(listener);
        clearInterval(timer);
        clearTimeout(pending);
      };
    },
    []
  );

  const value = useMemo(() => ({ live, refreshOn }), [live, refreshOn]);
  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}

export function useLive() {
  const ctx = useContext(LiveContext);
  if (!ctx) throw new Error("useLive must be used inside <LiveProvider>");
  return ctx;
}

"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DependencyList,
} from "react";

import { api } from "./api";
import type { SimulationDetail } from "./types";

export interface AsyncState<T> {
  data: T | null;
  error: unknown;
  loading: boolean;
  reload: () => void;
  setData: (data: T | null) => void;
}

export function useAsync<T>(loader: () => Promise<T>, deps: DependencyList = []): AsyncState<T> {
  const loaderRef = useRef(loader);
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    loaderRef.current = loader;
  });

  useEffect(() => {
    let active = true;
    loaderRef
      .current()
      .then((value) => {
        if (!active) return;
        setData(value);
        setLoading(false);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setError(cause);
        setLoading(false);
      });
    return () => {
      active = false;
    };
    // The caller owns the dependency list; loader is read through a ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);

  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    setNonce((value) => value + 1);
  }, []);

  return { data, error, loading, reload, setData };
}

export interface HealthState {
  online: boolean | null;
  version: string | null;
  database: string | null;
  error: unknown;
}

export function useHealth(): HealthState {
  const [state, setState] = useState<HealthState>({
    online: null,
    version: null,
    database: null,
    error: null,
  });

  useEffect(() => {
    let active = true;
    const check = () => {
      api
        .health()
        .then((health) => {
          if (!active) return;
          setState({
            online: health.status === "ok",
            version: health.version,
            database: health.database,
            error: null,
          });
        })
        .catch((error: unknown) => {
          if (!active) return;
          setState({ online: false, version: null, database: null, error });
        });
    };
    check();
    const timer = window.setInterval(check, 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  return state;
}

export interface SimulationPollState {
  detail: SimulationDetail | null;
  error: unknown;
  loading: boolean;
  refresh: () => void;
}

export function useSimulationPoll(
  id: string | null,
  options: { timeline?: boolean; requests?: boolean } = {},
): SimulationPollState {
  const [detail, setDetail] = useState<SimulationDetail | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(Boolean(id));
  const [nonce, setNonce] = useState(0);
  const { timeline = false, requests = false } = options;

  useEffect(() => {
    if (!id) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = () => {
      api.simulations
        .get(id, { includeTimeline: timeline, includeRequests: requests })
        .then((value) => {
          if (!active) return;
          setDetail(value);
          setError(null);
          setLoading(false);
          if (value.simulation.status === "queued" || value.simulation.status === "running") {
            timer = setTimeout(tick, 1_000);
          }
        })
        .catch((cause: unknown) => {
          if (!active) return;
          setError(cause);
          setLoading(false);
        });
    };

    tick();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [id, timeline, requests, nonce]);

  const refresh = useCallback(() => {
    setLoading(true);
    setNonce((value) => value + 1);
  }, []);

  return {
    detail: id ? detail : null,
    error,
    loading: id ? loading : false,
    refresh,
  };
}

export function useDebouncedValue<T>(value: T, delay = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

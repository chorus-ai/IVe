import { useLayoutEffect, useRef, useState } from 'react';
import axios, { type InternalAxiosRequestConfig } from 'axios';

export interface LoggedRequest {
  id: number;
  method: string;
  url: string;
  body?: string;
  status: 'pending' | number | 'error';
}

// Deferred-cache status polls and the session check are plumbing, not data sources.
const IGNORED = /\/api\/(status|auth)\//;

const LOG_ID = Symbol('apiRequestLogId');
type Tagged = InternalAxiosRequestConfig & { [LOG_ID]?: number };

let nextId = 1;

const bodyOf = (data: unknown) => {
  if (data == null || data === '') return undefined;
  if (typeof data === 'string') {
    try {
      return JSON.stringify(JSON.parse(data), null, 2);
    } catch {
      return data;
    }
  }
  return JSON.stringify(data, null, 2);
};

/**
 * Records the /api requests made while `scopeKey` is current — i.e. the data
 * the panel on screen was built from. Installed in a layout effect so it is in
 * place before sibling widgets' passive effects fire their first fetches, and
 * the scope is read from a ref updated during render so requests a new
 * subject's widgets make are tagged with that subject, not the previous one.
 */
export function useApiRequestLog(scopeKey: string): LoggedRequest[] {
  const scope = useRef(scopeKey);
  scope.current = scopeKey;
  const [log, setLog] = useState<{ scope: string; req: LoggedRequest }[]>([]);

  useLayoutEffect(() => {
    const update = (id: number, status: LoggedRequest['status']) =>
      setLog((l) => l.map((e) => (e.req.id === id ? { ...e, req: { ...e.req, status } } : e)));

    const reqId = axios.interceptors.request.use((config: Tagged) => {
      const url = axios.getUri(config);
      if (url.includes('/api/') && !IGNORED.test(url)) {
        const id = nextId++;
        config[LOG_ID] = id;
        const entry = { id, method: (config.method ?? 'get').toUpperCase(), url, body: bodyOf(config.data), status: 'pending' as const };
        const at = scope.current;
        const same = (r: LoggedRequest) => r.method === entry.method && r.url === entry.url && r.body === entry.body;
        // Keep only this scope, and only the latest of a repeated request.
        setLog((l) => [...l.filter((e) => e.scope === at && !same(e.req)), { scope: at, req: entry }]);
      }
      return config;
    });
    const resId = axios.interceptors.response.use(
      (res) => {
        const id = (res.config as Tagged)[LOG_ID];
        if (id) update(id, res.status);
        return res;
      },
      (err) => {
        const id = (err?.config as Tagged | undefined)?.[LOG_ID];
        if (id) update(id, err?.response?.status ?? 'error');
        return Promise.reject(err);
      }
    );
    return () => {
      axios.interceptors.request.eject(reqId);
      axios.interceptors.response.eject(resId);
    };
  }, []);

  return log.filter((e) => e.scope === scopeKey).map((e) => e.req);
}

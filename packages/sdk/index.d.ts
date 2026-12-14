// 旅さき SDK の型（#377）。応答の中身の形は docs/api.md・docs/cli-usage.md の「出力」。

export declare const SDK_VERSION: string;
export declare const API_VERSION: 1;

export declare class TabisakiError extends Error {
  readonly status: number;
  /** docs/api.md の code。通信の失敗は "network"・"timeout" */
  readonly code: string;
  readonly requestId: string | null;
  readonly retryAfter: number | null;
  readonly retryable: boolean;
}

export interface PlanRequest {
  wish: string;
  from: string;
  date?: string;
  days?: number;
  depart?: string;
  arriveBy?: string;
  transport?: "transit" | "car" | "walk";
  lang?: string;
  [key: string]: unknown;
}

export interface ClientOptions {
  baseUrl: string;
  token?: string;
  timeoutMs?: number;
  retries?: number;
  backoffMs?: number;
  fetch?: typeof fetch;
}

export interface TabisakiClient {
  plan(request: PlanRequest, opts?: { chaosTest?: boolean; compileFallback?: boolean; opt?: "light" }): Promise<{ ok: true; plan: unknown; [k: string]: unknown }>;
  merge(q: { merge: string; with: string; area?: string }): Promise<{ ok: true; merge: unknown }>;
  gap(q: { at: string; min: number; time?: string }): Promise<{ ok: true; gap: unknown }>;
  health(): Promise<{ ok: true; api: number; [k: string]: unknown }>;
  data(path: string, query?: Record<string, string | number | boolean>): Promise<unknown>;
}

export declare function createClient(options: ClientOptions): TabisakiClient;

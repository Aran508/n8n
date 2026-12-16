/**
 * Client for the local SRI AI worker (sri/ai). Plain fetch, injectable for tests.
 * The worker runs on this computer; see AI_ENGINE_SPEC.md.
 */
import type { QualityRating } from '../core/types';

export const DEFAULT_AI_URL = 'http://127.0.0.1:8765';

export interface AiHealth {
  ok: boolean;
  version: string;
  device: 'cpu' | 'cuda';
  gpu: string | null;
  torch: string;
  threads: number;
  busy: boolean;
  loaded_models: string[];
  token_required: boolean;
  processing: string;
}

export interface AiModel {
  id: string;
  name: string;
  version: string;
  outputs: string[];
  weights_mb: number;
  code_licence: string;
  weights_licence: string;
  commercial_ok: 'yes' | 'no' | 'review';
  training_data: string;
  notes: string;
  experimental: boolean;
  downloaded: boolean;
}

export interface StemReport {
  rms_dbfs: number;
  peak: number;
  share_db: number;
  near_silent: boolean;
  rating: QualityRating;
  note: string;
}

export type AiJobState = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface AiJobStatus {
  id: string;
  model: string;
  model_version: string;
  stems: string[];
  state: AiJobState;
  progress: number;
  stage: string;
  error: string | null;
  report: { model: string; model_version: string; stems: Record<string, StemReport>; reconstruction_residual_db: number | null } | null;
  outputs: string[];
  sample_rate: number;
  channels: number;
  frames: number;
  elapsed: number;
}

export class AiError extends Error {
  constructor(message: string, readonly status = 0) {
    super(message);
  }
}

/** True for addresses on this computer. Anything else needs the user's explicit consent before audio is sent. */
export function isLocalUrl(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return h === '127.0.0.1' || h === 'localhost' || h === '[::1]' || h === '::1';
  } catch {
    return false;
  }
}

export class AiClient {
  constructor(
    readonly baseUrl: string,
    private token: string | null = null,
    private fetchImpl: typeof fetch = (...a) => fetch(...a),
  ) {}

  private async call<T>(path: string, init: RequestInit = {}, timeoutMs = 15000): Promise<T> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
    if (this.token) headers['X-SRI-Token'] = this.token;
    let res: Response;
    try {
      res = await this.fetchImpl(this.baseUrl.replace(/\/$/, '') + path, { ...init, headers, signal: ctrl.signal });
    } catch (e) {
      throw new AiError(
        (e as Error).name === 'AbortError'
          ? 'The AI worker did not answer in time.'
          : 'Cannot reach the AI worker. Start it on this computer (see the steps on this page).',
      );
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      let detail = res.statusText;
      try {
        detail = ((await res.json()) as { detail?: string }).detail ?? detail;
      } catch {
        /* not JSON */
      }
      throw new AiError(detail || `HTTP ${res.status}`, res.status);
    }
    const type = res.headers.get('content-type') || '';
    return (type.includes('application/json') ? await res.json() : await res.arrayBuffer()) as T;
  }

  health() {
    return this.call<AiHealth>('/v1/health', {}, 4000);
  }
  async models() {
    return (await this.call<{ models: AiModel[] }>('/v1/models')).models;
  }
  submit(wav: ArrayBuffer | Uint8Array, stems: string[], model?: string) {
    const q = new URLSearchParams({ stems: stems.join(',') });
    if (model) q.set('model', model);
    return this.call<AiJobStatus>(`/v1/jobs?${q}`, { method: 'POST', body: wav as BodyInit, headers: { 'Content-Type': 'audio/wav' } }, 120000);
  }
  status(id: string) {
    return this.call<AiJobStatus>(`/v1/jobs/${encodeURIComponent(id)}`);
  }
  cancel(id: string) {
    return this.call<AiJobStatus>(`/v1/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
  }
  stem(id: string, name: string) {
    return this.call<ArrayBuffer>(`/v1/jobs/${encodeURIComponent(id)}/stems/${encodeURIComponent(name)}`, {}, 120000);
  }
  remove(id: string) {
    return this.call<unknown>(`/v1/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
}

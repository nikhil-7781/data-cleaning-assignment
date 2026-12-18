// a trailing slash would turn "/upload" into "//upload", which the Lambda treats as an unknown path
const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/$/, "");

export type Report = {
  rows_in: number;
  rows_out: number;
  unparseable_timestamp: number;
  converted_offset: number;
  converted_epoch: number;
  off_slot_timestamp: number;
  blank_latency: number;
  unknown_latency_unit: number;
  invalid_latency: number;
  negative_latency: number;
  invalid_status: number;
  exact_duplicates: number;
  slot_merged: number;
  slot_conflict: number;
  date_range: { min: string; max: string } | null;
  services: Record<string, { slots_seen: number; slots_expected: number }>;
  new_services: string[];
  new_agents: string[];
};

export type Upload = {
  id: number;
  filename: string;
  uploaded_at: string;
  range_start: string | null;
  range_end: string | null;
};

export type UploadResult = {
  upload_id: number;
  already_uploaded: boolean;
  report?: Report;
};

export type MonthStat = {
  service_id: string;
  month: string;
  checks: number;
  up: number;
  down: number;
  unknown: number;
  availability_pct: number | null;
  downtime_minutes: number;
  allowed_downtime_minutes: number;
  meets_sla: boolean | null;
  days_covered: number;
  days_in_month: number;
  partial_month: boolean;
  p50_latency_ms: number | null;
  p95_latency_ms: number | null;
};

type ErrorCodeCount = {
  service_id: string;
  status_code: number;
  checks: number;
};

export type Incident = {
  service_id: string;
  started_at: string;
  ended_at: string;
  slots: number;
  duration_minutes: number;
  down_slots: number;
  slow_only_slots: number;
  peak_latency_ms: number | null;
};

export type StatsResponse = {
  upload: Upload & { report: Report };
  months: MonthStat[];
  error_codes: ErrorCodeCount[];
  incidents: Incident[];
  incident_rule: { slow_factor: number; min_slots: number };
};

export type LogRow = {
  service_id: string;
  service_name: string;
  ts_utc: string;
  status_code: number | null;
  latency_ms: number | null;
  agent: string;
  region: string;
  is_down: boolean | null;
  agents_seen: string[];
  note: string | null;
};

export type LogsResponse = {
  total: number;
  limit: number;
  offset: number;
  rows: LogRow[];
};

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, init);
  } catch {
    throw new Error("Could not reach the API. Check your connection or the API URL.");
  }
  // an AWS-level failure can return a non-JSON body, so a parse error must not hide the status code
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(body?.error ?? `The API returned status ${response.status}.`);
  }
  return body as T;
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

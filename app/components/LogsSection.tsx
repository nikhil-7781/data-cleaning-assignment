"use client";

import { useEffect, useState } from "react";
import { apiFetch, errorMessage, LogsResponse } from "../lib/api";
import { formatNumber, formatUtc } from "../lib/format";
import { Card, ErrorBanner, Loading, Pill } from "./ui";

const PAGE_SIZE = 100;

type Filters = { mode: "single" | "range"; day: string; from: string; to: string; serviceId: string };

export default function LogsSection({
  uploadId,
  firstDay,
  lastDay,
  services,
}: {
  uploadId: number;
  firstDay: string;
  lastDay: string;
  services: string[];
}) {
  // empty dates mean "no limit", so the first page loads before the upload's date range is known
  const initial: Filters = { mode: "range", day: "", from: "", to: "", serviceId: "" };

  const [draft, setDraft] = useState<Filters>(initial);
  const [applied, setApplied] = useState<Filters>(initial);
  const [logs, setLogs] = useState<LogsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadLogs(filters: Filters, offset: number) {
    const params = new URLSearchParams({ upload_id: String(uploadId), limit: String(PAGE_SIZE), offset: String(offset) });
    const from = filters.mode === "single" ? filters.day : filters.from;
    const to = filters.mode === "single" ? filters.day : filters.to;
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (filters.serviceId) params.set("service_id", filters.serviceId);

    setLoading(true);
    setError("");
    try {
      setLogs(await apiFetch<LogsResponse>(`/logs?${params}`));
      // paging reuses the filters of the table on screen, not whatever is typed in the inputs
      setApplied(filters);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadLogs(initial, 0);
  }, []);

  const total = logs?.total ?? 0;
  const offset = logs?.offset ?? 0;
  const shownFrom = total === 0 ? 0 : offset + 1;
  const shownTo = Math.min(offset + PAGE_SIZE, total);

  return (
    <Card
      title="Logs"
      description="The cleaned check records stored for this upload. Times are UTC; leave the dates empty to see the whole upload."
    >
      <div className="flex flex-wrap items-end gap-4 rounded-lg bg-slate-50 p-4">
        <div>
          <p className="mb-1 text-xs font-medium text-slate-500">Filter by</p>
          <div className="flex rounded-lg bg-slate-200/70 p-1 text-sm">
            {(["single", "range"] as const).map((mode) => (
              <button
                key={mode}
                onClick={() => setDraft({ ...draft, mode })}
                className={`rounded-md px-3 py-1 font-medium ${
                  draft.mode === mode ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-900"
                }`}
              >
                {mode === "single" ? "Single date" : "Date range"}
              </button>
            ))}
          </div>
        </div>

        {draft.mode === "single" ? (
          <DateInput label="Date" value={draft.day} min={firstDay} max={lastDay} onChange={(day) => setDraft({ ...draft, day })} />
        ) : (
          <>
            <DateInput label="From" value={draft.from} min={firstDay} max={lastDay} onChange={(from) => setDraft({ ...draft, from })} />
            <DateInput label="To" value={draft.to} min={firstDay} max={lastDay} onChange={(to) => setDraft({ ...draft, to })} />
          </>
        )}

        <label className="text-xs font-medium text-slate-500">
          Service
          <select
            value={draft.serviceId}
            onChange={(event) => setDraft({ ...draft, serviceId: event.target.value })}
            className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
          >
            <option value="">All services</option>
            {services.map((service) => (
              <option key={service} value={service}>
                {service}
              </option>
            ))}
          </select>
        </label>

        <button
          onClick={() => loadLogs(draft, 0)}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-500"
        >
          Apply
        </button>
      </div>

      <div className="mt-5">
        {error && <ErrorBanner message={error} />}
        {loading && !logs && <Loading label="Loading logs…" />}

        {logs && (
          <>
            <div className="mb-3 flex items-center justify-between text-sm text-slate-500">
              <span>
                {total === 0
                  ? "No checks match these filters."
                  : `Showing ${formatNumber(shownFrom)}–${formatNumber(shownTo)} of ${formatNumber(total)} checks`}
              </span>
              {loading && <span className="text-xs">Updating…</span>}
            </div>

            <div className={`overflow-x-auto rounded-lg border border-slate-200 ${loading ? "opacity-60" : ""}`}>
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="whitespace-nowrap px-4 py-2 font-medium">Time (UTC)</th>
                    <th className="px-4 py-2 font-medium">Service</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="whitespace-nowrap px-4 py-2 text-right font-medium">Latency</th>
                    <th className="px-4 py-2 font-medium">Agents</th>
                    <th className="px-4 py-2 font-medium">State</th>
                    <th className="px-4 py-2 font-medium">Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {logs.rows.map((row) => (
                    <tr key={`${row.service_id}-${row.ts_utc}`} className={row.is_down ? "bg-red-50/70" : ""}>
                      <td className="whitespace-nowrap px-4 py-2 tabular-nums">{formatUtc(row.ts_utc)}</td>
                      <td className="whitespace-nowrap px-4 py-2 font-medium">{row.service_id}</td>
                      <td className="px-4 py-2 tabular-nums">{row.status_code ?? "—"}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">
                        {row.latency_ms === null ? "—" : `${formatNumber(row.latency_ms)} ms`}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 text-slate-600">{row.agents_seen.join(", ")}</td>
                      <td className="px-4 py-2">
                        {row.is_down === null ? (
                          <Pill tone="slate">unknown</Pill>
                        ) : row.is_down ? (
                          <Pill tone="red">down</Pill>
                        ) : (
                          <Pill tone="green">up</Pill>
                        )}
                      </td>
                      <td className="max-w-md px-4 py-2 text-xs text-slate-500">{row.note ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                onClick={() => loadLogs(applied, offset - PAGE_SIZE)}
                disabled={offset === 0 || loading}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                ← Previous
              </button>
              <button
                onClick={() => loadLogs(applied, offset + PAGE_SIZE)}
                disabled={offset + PAGE_SIZE >= total || loading}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Next →
              </button>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

function DateInput({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: string;
  min: string;
  max: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="text-xs font-medium text-slate-500">
      {label}
      <input
        type="date"
        value={value}
        min={min}
        max={max}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
      />
    </label>
  );
}

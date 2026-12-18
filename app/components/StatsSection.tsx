"use client";

import { useState } from "react";
import { StatsResponse } from "../lib/api";
import { formatMinutes, formatNumber, formatUtc } from "../lib/format";
import ReportTable from "./ReportTable";
import { Card, ErrorBanner, Loading, Pill, StatTile } from "./ui";

export default function StatsSection({
  stats,
  loading,
  error,
}: {
  stats: StatsResponse | null;
  loading: boolean;
  error: string;
}) {
  const [expanded, setExpanded] = useState(true);

  const months = stats?.months ?? [];
  const passing = months.filter((month) => month.meets_sla).length;
  const totalDowntime = months.reduce((sum, month) => sum + month.downtime_minutes, 0);
  const unknownChecks = months.reduce((sum, month) => sum + month.unknown, 0);

  return (
    <Card
      title="Stats"
      description="Availability per service per UTC calendar month. Unknown checks are left out of availability."
      action={
        <button
          onClick={() => setExpanded(!expanded)}
          className="shrink-0 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium hover:bg-slate-50"
        >
          {expanded ? "Hide" : "Show"}
        </button>
      }
    >
      {expanded && (
        <div className="space-y-8">
          {loading && <Loading label="Loading stats…" />}
          {error && <ErrorBanner message={error} />}

          {stats && (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <StatTile
                  label="Meeting 99.9%"
                  value={`${passing} / ${months.length}`}
                  hint="Service-months at or above target"
                  tone={passing === months.length ? "green" : "red"}
                />
                <StatTile label="Downtime" value={formatMinutes(totalDowntime)} hint="All services, 15 min per down check" />
                <StatTile
                  label="Incidents"
                  value={stats.incidents.length}
                  hint="Sustained outages or slowdowns"
                  tone={stats.incidents.length > 0 ? "amber" : "green"}
                />
                <StatTile label="Unknown checks" value={unknownChecks} hint="Excluded from availability" />
              </div>

              <div>
                <h3 className="mb-3 text-sm font-semibold text-slate-700">Monthly availability</h3>
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full whitespace-nowrap text-sm">
                    <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="px-4 py-2 font-medium">Service</th>
                        <th className="px-4 py-2 font-medium">Month</th>
                        <th className="px-4 py-2 text-right font-medium">Availability</th>
                        <th className="px-4 py-2 text-right font-medium">Downtime / allowed</th>
                        <th className="px-4 py-2 font-medium">Meets 99.9%</th>
                        <th className="px-4 py-2 text-right font-medium">Up / down / unknown</th>
                        <th className="px-4 py-2 text-right font-medium">Coverage</th>
                        <th className="px-4 py-2 text-right font-medium">p95 latency</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {months.map((month) => (
                        <tr key={`${month.service_id}-${month.month}`}>
                          <td className="px-4 py-2 font-medium">{month.service_id}</td>
                          <td className="px-4 py-2">
                            {month.month} {month.partial_month && <Pill tone="amber">provisional</Pill>}
                          </td>
                          <td className="px-4 py-2 text-right tabular-nums">
                            {month.availability_pct === null ? "—" : `${month.availability_pct.toFixed(3)}%`}
                          </td>
                          <td className="px-4 py-2 text-right tabular-nums">
                            {formatNumber(month.downtime_minutes)} / {month.allowed_downtime_minutes} min
                          </td>
                          <td className="px-4 py-2">
                            {month.meets_sla === null ? (
                              <Pill tone="slate">no data</Pill>
                            ) : month.meets_sla ? (
                              <Pill tone="green">yes</Pill>
                            ) : (
                              <Pill tone="red">no</Pill>
                            )}
                          </td>
                          <td className="px-4 py-2 text-right tabular-nums">
                            {formatNumber(month.up)} / <span className="text-red-600">{month.down}</span> /{" "}
                            <span className="text-slate-500">{month.unknown}</span>
                          </td>
                          <td className="px-4 py-2 text-right tabular-nums">
                            {month.days_covered} / {month.days_in_month} days
                          </td>
                          <td className="px-4 py-2 text-right tabular-nums">
                            {month.p95_latency_ms === null ? "—" : `${Math.round(month.p95_latency_ms)} ms`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-2 text-xs text-slate-500">
                  Provisional: the data covers only part of the month, so this is not a full billing month.
                </p>
              </div>

              <div>
                <h3 className="text-sm font-semibold text-slate-700">Incidents</h3>
                <p className="mb-3 mt-0.5 text-xs text-slate-500">
                  {stats.incident_rule.min_slots} or more consecutive 15-minute checks that are down or slower than{" "}
                  {stats.incident_rule.slow_factor}× the service&apos;s median latency.
                </p>
                {stats.incidents.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-200 px-4 py-6 text-center text-sm text-slate-500">
                    No incidents in this upload.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full whitespace-nowrap text-sm">
                      <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                        <tr>
                          <th className="px-4 py-2 font-medium">Service</th>
                          <th className="px-4 py-2 font-medium">Started (UTC)</th>
                          <th className="px-4 py-2 font-medium">Ended (UTC)</th>
                          <th className="px-4 py-2 text-right font-medium">Duration</th>
                          <th className="px-4 py-2 text-right font-medium">Down / slow checks</th>
                          <th className="px-4 py-2 text-right font-medium">Peak latency</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {stats.incidents.map((incident) => (
                          <tr key={`${incident.service_id}-${incident.started_at}`}>
                            <td className="px-4 py-2 font-medium">{incident.service_id}</td>
                            <td className="px-4 py-2 tabular-nums">{formatUtc(incident.started_at)}</td>
                            <td className="px-4 py-2 tabular-nums">{formatUtc(incident.ended_at)}</td>
                            <td className="px-4 py-2 text-right tabular-nums">{formatMinutes(incident.duration_minutes)}</td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              <span className="text-red-600">{incident.down_slots}</span> / {incident.slow_only_slots}
                            </td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {incident.peak_latency_ms === null ? "—" : `${Math.round(incident.peak_latency_ms)} ms`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div>
                <h3 className="mb-3 text-sm font-semibold text-slate-700">Data quality</h3>
                <ReportTable report={stats.upload.report} />
              </div>
            </>
          )}
        </div>
      )}
    </Card>
  );
}

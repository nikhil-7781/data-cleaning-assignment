import { Report } from "../lib/api";
import { formatNumber } from "../lib/format";
import { Pill, StatTile } from "./ui";

const COUNTERS = [
  { key: "unparseable_timestamp", label: "Timestamp could not be read", action: "Dropped", tone: "red" },
  { key: "exact_duplicates", label: "Row repeated exactly", action: "Dropped", tone: "red" },
  { key: "slot_merged", label: "Several readings for one service and slot", action: "Merged", tone: "indigo" },
  { key: "slot_conflict", label: "Agents disagree on up or down", action: "Marked unknown", tone: "amber" },
  { key: "invalid_status", label: "Status code outside 100–599 (e.g. 999)", action: "Marked unknown", tone: "amber" },
  { key: "blank_latency", label: "Latency left blank", action: "Set to null", tone: "amber" },
  { key: "negative_latency", label: "Negative latency", action: "Set to null", tone: "amber" },
  { key: "invalid_latency", label: "Latency is not a number", action: "Set to null", tone: "amber" },
  { key: "unknown_latency_unit", label: "Latency unit not ms or s", action: "Set to null", tone: "amber" },
  { key: "converted_offset", label: "Timestamp with a +hh:mm offset", action: "Converted to UTC", tone: "sky" },
  { key: "converted_epoch", label: "Timestamp in epoch seconds", action: "Converted to UTC", tone: "sky" },
  { key: "off_slot_timestamp", label: "Timestamp between 15-minute marks", action: "Moved to slot", tone: "sky" },
] as const;

export default function ReportTable({ report }: { report: Report }) {
  const removed = report.rows_in - report.rows_out;

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile label="Rows in file" value={formatNumber(report.rows_in)} />
        <StatTile label="Rows stored" value={formatNumber(report.rows_out)} hint="One per service per 15-minute slot" />
        <StatTile label="Removed or merged" value={formatNumber(removed)} hint="Duplicates and extra readings" tone="indigo" />
      </div>

      {(report.new_services.length > 0 || report.new_agents.length > 0) && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Not seen before: {[...report.new_services, ...report.new_agents].join(", ")}
        </div>
      )}

      <div className="overflow-hidden rounded-lg border border-slate-200">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-2 font-medium">Issue found</th>
              <th className="px-4 py-2 font-medium">What cleaning did</th>
              <th className="px-4 py-2 text-right font-medium">Rows</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {COUNTERS.map((counter) => {
              const count = report[counter.key];
              return (
                <tr key={counter.key} className={count === 0 ? "text-slate-400" : ""}>
                  <td className="px-4 py-2">{counter.label}</td>
                  <td className="px-4 py-2">
                    {count === 0 ? "—" : <Pill tone={counter.tone}>{counter.action}</Pill>}
                  </td>
                  <td className="px-4 py-2 text-right font-medium tabular-nums">{formatNumber(count)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

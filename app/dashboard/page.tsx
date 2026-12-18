"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import LogsSection from "../components/LogsSection";
import StatsSection from "../components/StatsSection";
import { Card, ErrorBanner, Loading } from "../components/ui";
import { apiFetch, errorMessage, StatsResponse, Upload } from "../lib/api";
import { formatDay, formatUtc } from "../lib/format";

export default function DashboardPage() {
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [uploadsLoading, setUploadsLoading] = useState(true);
  const [uploadsError, setUploadsError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState("");

  async function loadStats(id: number) {
    setStats(null);
    setStatsError("");
    setStatsLoading(true);
    try {
      setStats(await apiFetch<StatsResponse>(`/stats?upload_id=${id}`));
    } catch (err) {
      setStatsError(errorMessage(err));
    } finally {
      setStatsLoading(false);
    }
  }

  async function loadUploads(requested: number | null) {
    try {
      const data = await apiFetch<{ uploads: Upload[] }>("/uploads");
      setUploads(data.uploads);
      if (requested !== null && data.uploads.some((upload) => upload.id === requested)) return;
      if (requested !== null) setNotice(`Upload #${requested} was not found, so the newest upload is shown.`);
      if (data.uploads.length > 0) {
        setSelectedId(data.uploads[0].id);
        loadStats(data.uploads[0].id);
      }
    } catch (err) {
      setUploadsError(errorMessage(err));
    } finally {
      setUploadsLoading(false);
    }
  }

  useEffect(() => {
    const fromUrl = Number(new URLSearchParams(window.location.search).get("upload_id"));
    const requested = Number.isInteger(fromUrl) && fromUrl > 0 ? fromUrl : null;
    // a link that names an upload can load its stats and logs without waiting for the upload list
    if (requested !== null) {
      setSelectedId(requested);
      loadStats(requested);
    }
    loadUploads(requested);
  }, []);

  function selectUpload(id: number) {
    setSelectedId(id);
    setNotice("");
    // keep the address bar in step so this view can be bookmarked or shared
    window.history.replaceState(null, "", `/dashboard?upload_id=${id}`);
    loadStats(id);
  }

  const selected = uploads.find((upload) => upload.id === selectedId);
  // the date range comes from whichever answer arrives first: the upload list or the stats
  const range = selected ?? stats?.upload;
  // jsonb does not keep key order, so sort the service names for the dropdown
  const services = stats ? Object.keys(stats.upload.report.services).sort() : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
          <p className="mt-1 text-sm text-slate-500">Service availability and the check records behind it, for one uploaded file.</p>
        </div>
        <Link href="/" className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium shadow-sm hover:bg-slate-50">
          ← Upload a file
        </Link>
      </div>

      {uploadsLoading && <Loading label="Loading uploads…" />}
      {uploadsError && <ErrorBanner message={uploadsError} />}

      {!uploadsLoading && !uploadsError && uploads.length === 0 && (
        <Card
          title="No uploads yet"
          description="Upload a monitoring CSV to see its availability and logs here."
          action={
            <Link href="/" className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-500">
              Upload a file
            </Link>
          }
        />
      )}

      {selectedId !== null && (
        <>
          {selected && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-6 py-4 shadow-sm">
              <label className="text-xs font-medium text-slate-500">
                Upload
                <select
                  value={selected.id}
                  onChange={(event) => selectUpload(Number(event.target.value))}
                  className="mt-1 block min-w-80 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {uploads.map((upload) => (
                    <option key={upload.id} value={upload.id}>
                      #{upload.id} · {upload.filename} · {formatDay(upload.range_start)} → {formatDay(upload.range_end)}
                    </option>
                  ))}
                </select>
              </label>
              <p className="text-sm text-slate-500">
                Covers{" "}
                <span className="font-medium text-slate-900">
                  {formatDay(selected.range_start)} → {formatDay(selected.range_end)}
                </span>{" "}
                · uploaded {formatUtc(selected.uploaded_at)} UTC
              </p>
            </div>
          )}

          {notice && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">{notice}</div>
          )}

          <StatsSection stats={stats} loading={statsLoading} error={statsError} />
          <LogsSection
            key={selectedId}
            uploadId={selectedId}
            firstDay={range?.range_start?.slice(0, 10) ?? ""}
            lastDay={range?.range_end?.slice(0, 10) ?? ""}
            services={services}
          />
        </>
      )}
    </div>
  );
}

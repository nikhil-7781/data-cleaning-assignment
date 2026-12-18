"use client";

import Link from "next/link";
import { useState } from "react";
import ReportTable from "./components/ReportTable";
import { Card, ErrorBanner, Spinner } from "./components/ui";
import { apiFetch, errorMessage, Report, StatsResponse, UploadResult } from "./lib/api";

type Result = { uploadId: number; alreadyUploaded: boolean; report: Report };

export default function UploadPage() {
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);

  function chooseFile(chosen: File | undefined) {
    setResult(null);
    setError("");
    if (!chosen) return;
    if (!chosen.name.toLowerCase().endsWith(".csv")) {
      setFile(null);
      setError("Please choose a .csv file.");
      return;
    }
    setFile(chosen);
  }

  async function upload() {
    if (!file) return;
    setUploading(true);
    setError("");
    setResult(null);
    try {
      const text = await file.text();
      const uploaded = await apiFetch<UploadResult>(`/upload?filename=${encodeURIComponent(file.name)}`, {
        method: "POST",
        headers: { "content-type": "text/csv" },
        body: text,
      });
      // a repeat upload returns only the id, so read the report stored the first time
      const report =
        uploaded.report ?? (await apiFetch<StatsResponse>(`/stats?upload_id=${uploaded.upload_id}`)).upload.report;
      setResult({ uploadId: uploaded.upload_id, alreadyUploaded: uploaded.already_uploaded, report });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Upload monitoring checks</h1>
        <p className="mt-1 text-sm text-slate-500">
          The file is cleaned in the cloud function, stored in Postgres, and summarised on the dashboard.
        </p>
      </div>

      <Card title="CSV file" description="Health-check logs with one row per check.">
        <label
          // without preventDefault the browser opens a dropped file itself instead of handing it to the page
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            chooseFile(event.dataTransfer.files[0]);
          }}
          className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 px-6 py-10 text-center hover:border-indigo-300 hover:bg-slate-50"
        >
          <input
            type="file"
            accept=".csv"
            className="hidden"
            onChange={(event) => chooseFile(event.target.files?.[0])}
          />
          {file ? (
            <>
              <span className="text-sm font-medium text-slate-900">{file.name}</span>
              <span className="mt-1 text-xs text-slate-500">{Math.ceil(file.size / 1024)} KB · click to change</span>
            </>
          ) : (
            <>
              <span className="text-sm font-medium text-slate-900">Drop a CSV here or click to choose</span>
              <span className="mt-1 text-xs text-slate-500">Up to 6 MB</span>
            </>
          )}
        </label>

        <div className="mt-4 flex items-center justify-end">
          <button
            onClick={upload}
            disabled={!file || uploading}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-500 disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            {uploading && <Spinner />}
            {uploading ? "Processing…" : "Upload"}
          </button>
        </div>
      </Card>

      {error && <ErrorBanner message={error} />}

      {result && (
        <Card
          title={result.alreadyUploaded ? "This file was already uploaded" : "Upload complete"}
          description={
            result.alreadyUploaded
              ? `Nothing new was stored. Showing the report from upload #${result.uploadId}.`
              : `Stored as upload #${result.uploadId}. Here is what cleaning found.`
          }
          action={
            <Link
              href={`/dashboard?upload_id=${result.uploadId}`}
              className="shrink-0 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium hover:bg-slate-50"
            >
              Open dashboard →
            </Link>
          }
        >
          <ReportTable report={result.report} />
        </Card>
      )}
    </div>
  );
}

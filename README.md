# SLA Monitoring Dashboard

Upload a CSV of health-check logs, clean it in a cloud function, store it in Postgres, and review availability,
incidents and the underlying checks on one dashboard.

- **App:** https://data-cleaning-assignment-app.vercel.app
- **API (Lambda Function URL):** https://x6lbxekzwwix4npqez2jmiat6u0hocaj.lambda-url.ap-southeast-2.on.aws
- **Last verified live:** 19 December 2026

---

## 1. Architecture

```
Browser (Next.js on Vercel)
   │  POST /upload  (raw CSV body)          GET /uploads, /stats, /logs
   ▼
AWS Lambda + Function URL  (Python 3.13, arm64, ap-southeast-2 / Sydney)
   │  clean_csv() → validated, deduplicated rows + a report of every fix
   ▼
Neon Postgres  (aws-ap-southeast-2 / Sydney)
   uploads  (one row per file, with the cleaning report as JSON)
   checks   (one row per service per 15-minute slot)
```

| Piece | Choice | Why | Trade-off accepted |
|---|---|---|---|
| Upload UI and dashboard | Next.js (App Router, TypeScript) + Tailwind on Vercel | One app for both screens; Vercel's free tier deploys from `main` with no server to run | Client-side data fetching only; no server rendering of data |
| Processing | AWS Lambda behind a **Function URL** | A real stateless cloud function, free tier, no API Gateway to configure; the URL handles CORS | One function serves every route; request bodies are capped at 6 MB (largest file here is ~1.2 MB) |
| Cleaning code | Plain Python standard library (`csv`, `datetime`, `re`, `collections`) | Small, fast cold start, nothing to vendor except the database driver | More hand-written parsing than pandas, but every rule is explicit and testable |
| Database | Neon Postgres (free plan) | Real SQL for monthly aggregates and incident detection; constraints enforce the cleaning guarantees | Free compute pauses after ~5 minutes idle, so the first request after a pause takes 1–3 s longer |
| Driver | `psycopg` 3 (binary) | Supports `COPY` for bulk loading and parameterised queries; no ORM needed for 10 queries | Needs a Linux arm64 build in the Lambda zip (see `scripts/package_lambda.sh`) |
| Region | Lambda **and** database both in Sydney | Every database round trip stays inside one region |  |

### Why both pieces are in the same region
The first deployment had the Lambda in Sydney and the database in Ohio. Each request opens a fresh database
connection, and every round trip crossed the Pacific. Measured from India:

| Request | Lambda Sydney → DB Ohio | Both in Sydney |
|---|---|---|
| `GET /uploads` | 2.2 s | 0.6 s |
| `GET /stats` | 2.6 s | 0.6 s |
| `GET /logs` (100 rows) | 3.1 s | 1.0 s |
| `POST /upload` (9-day file) | 5.8 s | 3.4 s |

The dashboard also starts `/uploads`, `/stats` and `/logs` in parallel when the link names an upload, so a full
dashboard load takes about 1 second.

### Alternatives considered

**Database**

| Option | Why not |
|---|---|
| DynamoDB | Free and native to AWS, but built for lookups by key. Monthly aggregates, percentiles and date ranges would mean scanning everything and adding up in Python. |
| Firestore | The same problem, plus a second cloud provider to set up. |
| MongoDB Atlas | A document store with the same weakness: aggregates over time and constraints are harder than in SQL. |
| SQLite | A Lambda has no persistent disk, so the file would be lost between invocations. The brief requires the data to be queryable later. |

**Other hosted Postgres**

| Option | Why not |
|---|---|
| Supabase | Also free Postgres, and a fine alternative. It adds auth, storage and generated APIs this project doesn't use; Neon is plain serverless Postgres with nothing else to configure. |
| AWS RDS | Keeps everything in AWS, but runs continuously and is billed by the hour. |
| CockroachDB | Postgres-compatible, but built for global scale this project doesn't need. |

**SQLite-based, but hosted**

| Option | Why not |
|---|---|
| Cloudflare D1 | Designed to be used from Cloudflare Workers, not from Lambda. |
| Turso | SQLite over HTTP. SQLite has no built-in percentile function and weaker constraints, and Postgres is the more common choice for this kind of query. |

**Time-series and analytics stores**

| Option | Why not |
|---|---|
| TimescaleDB, InfluxDB | Built for exactly this kind of data (readings over time), but overkill for at most 14,400 rows per upload, and a new query style. The natural step at much larger scale. |
| S3 + Athena, DuckDB on S3 | Stores cleaned data as files and queries them. Cheap at scale, but too slow and clunky for a dashboard that needs filtered rows in about a second. |

**Cloud function**

| Option | Why not |
|---|---|
| GCP Cloud Functions, Azure Functions | Both would have worked equally well. AWS Lambda offers Python 3.13 on arm64 and an always-free allowance, and a Function URL keeps the setup to one resource. |
| Cloudflare Workers | Workers' Python runtime cannot load psycopg's compiled database driver, so connecting to Postgres would need a different driver or an HTTP proxy. |
| Vercel Functions (Python) | Would put everything on one platform, but keeps the processing inside the UI's deployment. A separate Lambda makes the stateless processing step the brief asks for explicit, and it deploys on its own. |

**How the upload reaches the function**

| Option | Why not |
|---|---|
| API Gateway in front of Lambda | Adds a second service to configure for no benefit here. A Function URL gives the same HTTPS endpoint and handles CORS. It would add value with auth, throttling or many functions. |
| Upload to S3, which then triggers Lambda | The usual pattern for large files, but more setup, and the browser can't simply wait for the cleaning report. The fix if files grow past Lambda's 6 MB request limit. |
| Process asynchronously through a queue | Better for huge files; unnecessary when the largest file is about 1.2 MB and the whole upload finishes in a few seconds. |

**Processing and data access**

| Option | Why not |
|---|---|
| pandas inside the Lambda | A much larger package and slower cold start, for rules that work row by row and read more clearly in plain Python. pandas is used only in the notebook. |
| An ORM such as SQLAlchemy | Ten fixed queries, `COPY` for bulk loading and plain parameterised SQL are easier to read and to check than generated queries. |

**Frontend**

| Option | Why not |
|---|---|
| Netlify, Cloudflare Pages, AWS Amplify | All would work. Vercel is built by the Next.js team and deploys this app from `main` with no configuration. |
| Plain React with Vite | Would also work. Next.js gives two routed pages and a production build with no extra setup, and Vercel hosts it natively. |
| Streamlit (Python) | Fastest to build in Python, but it isn't a real web frontend. |

---

## 2. Data findings

Every finding below comes from `notebooks/eda.ipynb`, which runs the same checks over all five files.

### What was wrong with the data

| Issue | How it shows up | How it is handled |
|---|---|---|
| Three timestamp formats | `…Z`, `…+05:30` (India offset), and epoch seconds | All converted to UTC; offset and epoch conversions are counted |
| Duplicated rows | 6–24 exact copies per file | Dropped and counted |
| The same reading in two formats | e.g. `2025-05-09T14:30:00Z` and `2025-05-09T20:00:00+05:30` from the same agent | Not caught by exact-duplicate matching; merged at the slot step |
| Two agents per slot | `agent-2` reports ~7–8 % of slots alongside `agent-1` | One canonical row per service per slot (rules below) |
| Blank latency | ~1.2 % of rows, mostly on `200`s, some on `5xx` | Stored as null; a blank latency says nothing about up/down |
| Negative latency | One per file | Stored as null |
| Invalid status `999` | One per file | Status stored as null, check counted as **unknown** |
| Mixed latency units | `svc-search` reports seconds (`s`), every other service milliseconds | Converted per row; checked that every service lands in a plausible ms range |
| Rows out of order | No file is sorted | Output sorted by time, then service |
| Every timestamp on a 15-minute boundary after UTC conversion | 0 exceptions in all files | Confirms slot grouping is safe; any future off-grid time is moved to its slot and counted |
| No coverage gaps | After dedup every service has all 96 slots of every day | Coverage is still reported per service |
| `service_id` ↔ `service_name`, region, agents | One-to-one, one region (`ap-south-1`), two agents | Carried through; unknown services/agents are reported as new |

### Counts per file (rows in → rows stored)

| File | Rows in | Offset / epoch converted | Blank latency | Exact duplicates | Slots merged | Rows stored |
|---|---|---|---|---|---|---|
| 9 days | 4,672 | 32 / 70 | 56 | 6 | 346 | 4,320 |
| 12 days | 6,230 | 43 / 93 | 74 | 8 | 462 | 5,760 |
| 14 days | 7,269 | 50 / 109 | 87 | 10 | 539 | 6,720 |
| 21 days | 10,904 | 76 / 163 | 130 | 18 | 806 | 10,080 |
| 30 days | 15,577 | 109 / 233 | 186 | 24 | 1,153 | 14,400 |

Every file also has exactly one negative latency and one `999` status. No file has an unparseable timestamp, an
unknown unit, or two agents disagreeing on up/down for the same slot.

### Things the data told me that shaped the design
- **Latency splits into two clean groups.** No check falls between 1.5× and 2× its service's median latency.
  Everything above 2× sits inside an outage. That is the evidence for the incident rule.
- **Outages mix errors and slowness.** Inside every outage, `5xx` responses are interleaved with slow `200`s.
- **The provided incident log is incomplete.** My detection finds all 8 logged incidents (same start, same length
  in all but one), plus a 45-minute `svc-search` outage on 16 May (9-day file) that the log does not list.
- **Every service-month is below 99.9 %**, including services with no incident: a handful of isolated `5xx`
  blips is already more than 0.1 % of a window this short.
- **Overlapping files disagree.** The 12-, 21- and 30-day files cover overlapping April dates but report different
  latencies for almost every shared slot and a different up/down result for up to 216 of them. They are separate
  simulated histories, not the same checks seen twice.

---

## 3. How the cleaning works (`api/cleaning.py`)

`clean_csv(text)` is a pure function: CSV text in, cleaned rows and a report out. No I/O.

1. **Required columns:** if any of the eight columns is missing, the whole file is rejected with a message naming
   them (the API returns `400`).
2. **Timestamp:** accepts ISO with `Z`, ISO with a numeric offset, and exactly 10-digit epoch seconds. Anything else
   is dropped and counted. Ten digits is deliberate: a compact date like `20250410` would otherwise be read as
   seconds after 1970 and silently become a 1970 date.
3. **Latency:** blank, unknown unit, non-numeric or negative values become null and are counted. The row is kept.
4. **Status:** codes 100–599 are valid; anything else (the `999`) becomes null, meaning *unknown*.
5. **Exact duplicates:** dropped.
6. **One row per service per slot:** unknown-status readings are dropped if a valid one exists. If the remaining
   readings agree on up/down, the lowest agent id is kept. If they disagree, the slot becomes unknown (the latency shown is the first agent's) and every
   reading is written into the row's `note`. `agents_seen` lists every agent that reported the slot.
7. **Sorted** by time, then service.

Every change leaves a trace: a counter in the report, and usually a `note` on the row (for example
`discarded agent-1 reading (invalid status '999')`).

**Judgement calls**
- **Same agent twice in one slot:** the rule says "lowest agent id", which ties. I keep the reading that has a
  latency, then the first in the file. In the 14-day file two such pairs differ only in one copy's blank latency.
- **Naive timestamps** (no timezone) are rejected rather than assumed to be UTC.
- **Two extra counters** (`invalid_latency`, `off_slot_timestamp`) are zero in this data but stop a bad cell from
  crashing the upload or silently creating an extra slot.

---

## 4. Assumptions and why

| Assumption | Why | Alternative considered |
|---|---|---|
| **Down = a valid `5xx` status.** Slow `200`s count as **up**. | The SLA is about availability; latency never decides down. | Counting slow checks as down. Rejected: it would mix a performance target into a billing number. |
| **Availability = up ÷ (up + down)**; unknown checks are excluded. | An unknown check is neither evidence of up nor of down. Only 4 checks across all files are unknown. | Unknown as down (strict to the customer) or as up (lenient). The choice changes almost nothing here but is stated because it affects a credit. |
| **One down check = 15 minutes down.** | That is the check interval. | Real downtime may be shorter; the data cannot tell. |
| **Months are UTC calendar months.** | Billing months need one fixed timezone; all timestamps are converted to UTC. | Local time months. Rejected: ambiguous across agents. |
| **Every month in this data is partial** and is marked *provisional*. | No file covers a whole month; `meets_sla` for a partial month describes the covered days only. | Hiding partial months. Rejected: they are all the data there is. |
| **Each upload is a separate dataset**; uploads are never merged. | Overlapping files disagree (see findings); merging would let the last upload overwrite the others. | One shared timeline keyed on service and time. Right for a real monitoring system, wrong for these simulated files. |
| **Duplicate uploads are detected by a SHA-256 of the raw bytes.** | An identical file is recognised and returns the existing upload. | Hashing after normalising line endings. The same data saved with different line endings counts as a new upload; rare, and harmless because uploads are separate. |
| **The incident log is not used** by any code. | It is incomplete (misses one outage) and the brief says the data decides. It was used only in the notebook as a sanity check. | — |

### Why these stats
The brief asks what someone **in billing** or **on call** would want. The stats section shows:

- **For billing:** availability per service per month, downtime against the allowed downtime
  (0.1 % of the month: 43.2 min for 30 days, 44.64 min for 31), pass/fail against 99.9 %, and coverage
  (days covered / days in month) so a partial month is never mistaken for a full one.
- **For on call:** an incidents list (when it started and ended, how long, how many checks were down or slow,
  peak latency), the service with the most downtime, `5xx` counts by status code, and median and p95 latency.
- **For trust in the data:** the cleaning report for the upload, the same one shown after uploading.

**The incident rule:** a slot is *bad* if it is down **or** slower than **2×** its service's median latency in that
upload. An **incident** is **3 or more consecutive** bad slots for one service.
- *2×*: no check in any file sits between 1.5× and 2× the median, so the cut is clean.
- *Consecutive (15-minute gap)*: with strict consecutiveness every logged incident already comes out as one run starting
  at the logged time. Allowing a gap only glued isolated blips together.
- *3 slots*: a judgement call, not a clean gap in the data. At a 15-minute gap, a cut-off of 2 gives 12 incidents,
  3 gives 9, and 4–6 give the log's 8. Matching the log would hide the 45-minute `svc-search` outage it misses
  (3 checks in a row, all `5xx`). The three 2-slot runs are 30-minute outages; 45 minutes of consecutive failure
  is where I draw the line for an on-call incident. Shorter outages still count fully in availability and
  downtime; the cut-off only decides the incidents list.
- Slowness counts for incidents but never for availability: incidents describe what on-call experienced,
  availability is what billing uses.

**Stats I considered and left out**
- **Error budget used (%).** Under a single 99.9 % threshold the pass/fail and availability columns already decide
  the credit. It would matter if credits were tiered (for example 10 % / 25 % / 100 %).
- **Longest incident tile.** The incidents table already shows every duration, and each upload has 1–2 incidents.

---

## 5. Design decisions

### Database (`db/schema.sql`)
- **Two tables.** `uploads` holds one row per file, with its SHA-256, filename, date range and the full cleaning
  report as `jsonb` (always read whole, never queried by field). `checks` holds one row per service per slot.
- **Primary key `(upload_id, service_id, ts_utc)`** enforces cleaning rule 6 in the database: a bug that produced two rows for one slot would fail the insert instead of double-counting availability.
- **`is_down` is a generated column** (`status_code >= 500`). The definition of down lives in exactly one place and
  can never disagree with the status code. It is computed once at write time and read many times, though at this
  data size the reason is consistency, not speed.
- **Check constraints** repeat the cleaning guarantees: status 100–599, latency ≥ 0, every timestamp on a 15-minute
  boundary. If the cleaning code ever regressed, the upload would fail loudly.
- **`agents_seen` is `text[]`**, a real list rather than comma-joined text.
- **`bigint` identity ids.** The modern default for surrogate keys; widening an `int` later is a painful migration.
- **Index on `(upload_id, ts_utc)`** serves the logs date filter; the primary key serves the service filter.
- **Stats are computed when read, not stored.** The monthly query takes about 11 ms on the largest upload, and
  computing fresh means a change to a stat's definition applies to every upload at once. A stored summary table
  would only pay off if the data grew enough for the query to become slow.

### API (`api/lambda_function.py`, `api/db.py`)
| Route | What it does |
|---|---|
| `POST /upload?filename=` | Body is the CSV. Hash → if already stored, return that id. Otherwise clean, insert the upload row and bulk-load all checks with `COPY`, in one transaction. `201` new, `200` already uploaded, `400` with the reason for a bad file. |
| `GET /uploads` | All uploads, newest first. The bare API URL (`GET /`) returns the same list. |
| `GET /stats?upload_id=` | The upload and its report; per service per UTC month: checks, up/down/unknown, availability, downtime vs allowed, `meets_sla`, coverage, p50/p95 latency; `5xx` counts by code; incidents and the rule used. |
| `GET /logs?upload_id=&from=&to=&service_id=&limit=&offset=` | Cleaned checks, sorted by time then service. `from`/`to` are inclusive UTC dates; a single date is `from=to`. `limit` 1–1000 (default 200), plus a total for paging. |

- **All SQL is plain parameterised strings** in `api/db.py`; routing, validation and responses are in
  `lambda_function.py`. No ORM, no framework.
- **Every query parameter is validated.** Unknown names, malformed numbers (more than 18 digits, so nothing can
  overflow Postgres), impossible dates and unsafe service ids get a `400` with a clear message, never a `500`.
- **Two identical uploads at the same moment** (a double-clicked button) both pass the "already stored?" check; the
  unique hash plus `on conflict do nothing` lets only one store the file, and the other returns the same id with
  `already_uploaded: true`.
- **Monthly boundaries are computed in UTC inside SQL** (`at time zone 'UTC'`), so results do not depend on the
  database session's timezone.
- **`meets_sla` compares whole numbers** (`up * 1000 >= 999 * (up + down)`), so 99.8996 % cannot round up to a pass.
- **Logging:** one line per request and response, one per upload outcome, and the full traceback for unexpected
  errors, which return a JSON `500` instead of a bare `502`.

### Frontend (`app/`)
- Two pages: upload (`app/page.tsx`) and dashboard (`app/dashboard/page.tsx`). The dashboard has a collapsible stats section and a logs view filterable by a single date or a date range, plus service, with paging.
- **Every fetch goes through `apiFetch`** (`app/lib/api.ts`), which turns network failures and API errors into the
  message shown on screen.
- **Fetches happen when something happens** (page load, a click) through plain `load…` functions; each page has one
  "run once on load" effect. This keeps the data flow easy to follow.
- **Logs filters are applied on *Apply*.** The inputs edit a draft; paging reuses the filters of the table on screen.
- No UI, state or chart libraries.

---

## 6. Running and redeploying

The CSVs are not committed (`data/` is git-ignored). Put the five `monitoring_checks_*.csv` files and
`dataset_incident_log.json` in `data/` to run the notebook.

### Frontend locally
```bash
npm install
echo "NEXT_PUBLIC_API_URL=<Function URL>" > .env.local
npm run dev
```

### Python (notebook)
```bash
python3.13 -m venv .venv
.venv/bin/pip install -r requirements.txt -r requirements-dev.txt
.venv/bin/jupyter notebook notebooks/eda.ipynb
```

### Redeploy from scratch
1. **Database:** create a Neon project, run `db/schema.sql` once (Neon's SQL Editor works).
2. **Lambda package:** `scripts/package_lambda.sh` builds `api/function.zip` with psycopg for Linux arm64.
3. **Lambda function:** Python 3.13, **arm64**, handler `lambda_function.handler`, timeout 30 s, memory 512 MB,
   environment variable `DATABASE_URL` (the pooled Neon connection string). Upload the zip.
4. **Function URL:** auth type `NONE`; CORS allow origin = the app's URL, methods `GET, POST`, header `content-type`.
5. **Vercel:** set `NEXT_PUBLIC_API_URL` to the Function URL and redeploy (the value is built into the app).

### Keeping it live
Both free tiers stay up indefinitely. Neon pauses compute after ~5 minutes without traffic, so the first request
after a quiet period is 1–3 s slower; it does not lose data. If the app is ever down, the steps above rebuild it
in about 20 minutes.

---

## 7. What I'd do differently with more time

- **Authentication and role-based access (RBAC).** Out of scope here; the Function URL is public. I'd add sign-in
  and check a token in the Lambda on every request, with roles: a *viewer* who can only read the dashboard, an
  *uploader* who can also add files, and an *admin* who can delete uploads and manage users. Uploads would belong to a team, and every query would filter by it, so one team never sees another's data.
- **More cleaning rules.** Today the rules cover exactly the problems found in these five files. Next I'd add:
  more timestamp formats and latency units (`us`, `min`); case-insensitive column names and common aliases
  (`service` for `service_id`); a flag for latencies far outside a service's usual range, without changing them;
  a check for agents whose clocks disagree; and keeping each rejected raw row with its reason, so it can be
  reviewed or downloaded instead of only counted.
- **Make it generic, not tied to these files.** The column names, known services, known agents, the 15-minute slot
  and the 99.9% target are constants in `api/cleaning.py` and the queries. I'd move them into per-source settings
  (column mapping, slot length, SLA target per service), so any monitoring export can be uploaded without a code
  change, and new services are added from the UI rather than the code.
- **Make the incident cut-off a setting.** The 3-slot cut-off is a judgement call (see section 4); on-call teams
  set it to suit their tolerance, so I'd let them choose it per service instead of fixing it in the code.

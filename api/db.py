import os

import psycopg
from psycopg.rows import dict_row

FIND_UPLOAD_BY_HASH = "select id from uploads where file_hash = %s"

UPLOAD_EXISTS = "select 1 from uploads where id = %s"

INSERT_UPLOAD = """
insert into uploads (file_hash, filename, range_start, range_end, report)
values (%s, %s, %s, %s, %s)
on conflict (file_hash) do nothing
returning id
"""

COPY_CHECKS = """
copy checks (upload_id, service_id, service_name, ts_utc, status_code, latency_ms,
             agent, region, agents_seen, note)
from stdin
"""

LIST_UPLOADS = """
select id, filename, uploaded_at, range_start, range_end
from uploads
order by uploaded_at desc, id desc
"""

GET_UPLOAD = """
select id, filename, uploaded_at, range_start, range_end, report
from uploads
where id = %s
"""

MONTHLY_STATS = """
with monthly as (
    select
        service_id,
        date_trunc('month', ts_utc at time zone 'UTC') as month_start,
        count(*) as checks,
        count(*) filter (where is_down = false) as up,
        count(*) filter (where is_down = true) as down,
        count(*) filter (where is_down is null) as unknown,
        count(distinct (ts_utc at time zone 'UTC')::date) as days_covered,
        percentile_cont(0.5) within group (order by latency_ms) as p50_latency_ms,
        percentile_cont(0.95) within group (order by latency_ms) as p95_latency_ms
    from checks
    where upload_id = %s
    group by service_id, month_start
),
sized as (
    select
        *,
        extract(day from month_start + interval '1 month' - interval '1 day')::int as days_in_month
    from monthly
)
select
    service_id,
    to_char(month_start, 'YYYY-MM') as month,
    checks,
    up,
    down,
    unknown,
    round(100.0 * up / nullif(up + down, 0), 3)::float8 as availability_pct,
    down * 15 as downtime_minutes,
    (0.001 * days_in_month * 24 * 60)::float8 as allowed_downtime_minutes,
    -- compared in whole numbers so that e.g. 99.8996 percent is not rounded up to a pass
    case when up + down = 0 then null else up * 1000 >= 999 * (up + down) end as meets_sla,
    days_covered,
    days_in_month,
    days_covered < days_in_month as partial_month,
    round(p50_latency_ms::numeric, 3)::float8 as p50_latency_ms,
    round(p95_latency_ms::numeric, 3)::float8 as p95_latency_ms
from sized
order by service_id, month
"""

ERROR_CODES = """
select service_id, status_code, count(*) as checks
from checks
where upload_id = %s and is_down
group by service_id, status_code
order by service_id, status_code
"""

INCIDENTS = """
with medians as (
    select service_id, percentile_cont(0.5) within group (order by latency_ms) as median_ms
    from checks
    where upload_id = %(upload_id)s
    group by service_id
),
bad_slots as (
    select
        c.service_id,
        c.ts_utc,
        c.is_down,
        c.latency_ms,
        -- back-to-back bad slots all give the same value here, so it labels each run
        c.ts_utc - row_number() over (partition by c.service_id order by c.ts_utc) * interval '15 minutes' as run_label
    from checks c
    join medians m on m.service_id = c.service_id
    where c.upload_id = %(upload_id)s
      and (c.is_down or c.latency_ms > %(slow_factor)s * m.median_ms)
)
select
    service_id,
    min(ts_utc) as started_at,
    max(ts_utc) + interval '15 minutes' as ended_at,
    count(*) as slots,
    count(*) * 15 as duration_minutes,
    count(*) filter (where is_down) as down_slots,
    count(*) filter (where is_down is not true) as slow_only_slots,
    max(latency_ms) as peak_latency_ms
from bad_slots
group by service_id, run_label
having count(*) >= %(min_slots)s
order by started_at, service_id
"""

LOGS_FILTER = """
from checks
where upload_id = %(upload_id)s
  and ts_utc >= coalesce(%(from_start)s::timestamptz, '-infinity')
  and ts_utc < coalesce(%(to_start)s::timestamptz + interval '1 day', 'infinity')
  and (%(service_id)s::text is null or service_id = %(service_id)s)
"""

COUNT_LOGS = "select count(*) as total" + LOGS_FILTER

SELECT_LOGS = """
select service_id, service_name, ts_utc, status_code, latency_ms, agent, region, is_down, agents_seen, note
""" + LOGS_FILTER + """
order by ts_utc, service_id
limit %(limit)s offset %(offset)s
"""


def connect():
    return psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row)

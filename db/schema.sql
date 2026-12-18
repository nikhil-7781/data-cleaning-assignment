create table uploads (
    id bigint generated always as identity primary key,
    file_hash text not null unique,
    filename text not null,
    uploaded_at timestamptz not null default now(),
    range_start timestamptz,
    range_end timestamptz,
    report jsonb not null
);

create table checks (
    upload_id bigint not null references uploads (id) on delete cascade,
    service_id text not null,
    service_name text not null,
    ts_utc timestamptz not null check (extract(epoch from ts_utc) % 900 = 0),
    status_code int check (status_code between 100 and 599),
    latency_ms double precision check (latency_ms >= 0),
    agent text not null,
    region text not null,
    -- the one definition of down: null status stays null (unknown), 5xx is down
    is_down boolean generated always as (status_code >= 500) stored,
    agents_seen text[] not null,
    note text,
    primary key (upload_id, service_id, ts_utc)
);

create index checks_upload_ts on checks (upload_id, ts_utc);

import csv
import io
import re
from collections import defaultdict, namedtuple
from datetime import datetime, timedelta, timezone

REQUIRED_COLUMNS = [
    "service_id", "service_name", "timestamp", "status_code",
    "latency", "latency_unit", "agent", "region",
]
KNOWN_SERVICES = {"svc-auth", "svc-notify", "svc-payments", "svc-reports", "svc-search"}
KNOWN_AGENTS = {"agent-1", "agent-2"}
UNIT_TO_MS = {"ms": 1, "s": 1000}
SLOT = timedelta(minutes=15)

ISO_Z = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z")
ISO_OFFSET = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}")
# 10 digits covers 2001-2286; shorter digit strings such as 20250410 are not epoch seconds
EPOCH = re.compile(r"\d{10}")
NUMBER = re.compile(r"-?\d+(\.\d+)?")
STATUS = re.compile(r"\d+")

COUNTERS = [
    "unparseable_timestamp",
    "converted_offset",
    "converted_epoch",
    "off_slot_timestamp",
    "blank_latency",
    "unknown_latency_unit",
    "invalid_latency",
    "negative_latency",
    "invalid_status",
    "exact_duplicates",
    "slot_merged",
    "slot_conflict",
]

CleanResult = namedtuple("CleanResult", ["rows", "report"])


def parse_timestamp(raw):
    if EPOCH.fullmatch(raw):
        kind = "epoch"
    elif ISO_OFFSET.fullmatch(raw):
        kind = "offset"
    elif ISO_Z.fullmatch(raw):
        kind = "z"
    else:
        return None, None
    try:
        if kind == "epoch":
            dt = datetime.fromtimestamp(int(raw), tz=timezone.utc)
        else:
            dt = datetime.fromisoformat(raw).astimezone(timezone.utc)
    except (ValueError, OverflowError, OSError):
        return None, None
    return dt, kind


def parse_latency(raw, unit, counts, notes):
    if raw == "":
        counts["blank_latency"] += 1
        notes.append("blank latency")
        return None
    if unit not in UNIT_TO_MS:
        counts["unknown_latency_unit"] += 1
        notes.append(f"unknown latency unit {unit!r}")
        return None
    if not NUMBER.fullmatch(raw):
        counts["invalid_latency"] += 1
        notes.append(f"invalid latency {raw!r}")
        return None
    # rounding removes float noise such as 0.51 * 1000 = 510.00000000000006
    ms = round(float(raw) * UNIT_TO_MS[unit], 3)
    if ms < 0:
        counts["negative_latency"] += 1
        notes.append(f"negative latency {raw}{unit}")
        return None
    return ms


def parse_status(raw, counts, notes):
    if STATUS.fullmatch(raw) and 100 <= int(raw) <= 599:
        return int(raw)
    counts["invalid_status"] += 1
    notes.append(f"invalid status {raw!r}")
    return None


def clean_reading(values, counts):
    dt, kind = parse_timestamp(values["timestamp"])
    if dt is None:
        counts["unparseable_timestamp"] += 1
        return None
    if kind == "offset":
        counts["converted_offset"] += 1
    elif kind == "epoch":
        counts["converted_epoch"] += 1

    notes = []
    slot = dt.replace(minute=dt.minute - dt.minute % 15, second=0, microsecond=0)
    if slot != dt:
        counts["off_slot_timestamp"] += 1
        notes.append(f"timestamp {values['timestamp']} moved to its 15-minute slot")
    latency_ms = parse_latency(values["latency"], values["latency_unit"], counts, notes)
    status_code = parse_status(values["status_code"], counts, notes)

    return {
        "service_id": values["service_id"],
        "service_name": values["service_name"],
        "slot": slot,
        "status_code": status_code,
        "latency_ms": latency_ms,
        "agent": values["agent"],
        "region": values["region"],
        "notes": notes,
    }


def merge_slot(readings, counts):
    valid = [r for r in readings if r["status_code"] is not None]
    # same-agent tie: prefer the reading that has a latency; sorted() keeps file order after that
    candidates = sorted(valid or readings, key=lambda r: (r["agent"], r["latency_ms"] is None))
    kept = candidates[0]
    notes = list(kept["notes"])
    status_code = kept["status_code"]

    for r in readings:
        if r["status_code"] is None and valid:
            reasons = "; ".join(r["notes"])
            notes.append(f"discarded {r['agent']} reading ({reasons})")

    if len({r["status_code"] >= 500 for r in valid}) > 1:
        counts["slot_conflict"] += 1
        status_code = None
        by_agent = sorted(readings, key=lambda r: r["agent"])
        details = ", ".join(f"{r['agent']} status {r['status_code']} latency {r['latency_ms']}" for r in by_agent)
        notes.append(f"conflict: {details}")
    elif len(readings) > 1:
        counts["slot_merged"] += 1

    return {
        "service_id": kept["service_id"],
        "service_name": kept["service_name"],
        "ts_utc": kept["slot"].strftime("%Y-%m-%dT%H:%M:%SZ"),
        "status_code": status_code,
        "latency_ms": kept["latency_ms"],
        "agent": kept["agent"],
        "region": kept["region"],
        "is_down": None if status_code is None else status_code >= 500,
        "agents_seen": sorted({r["agent"] for r in readings}),
        "note": "; ".join(notes) or None,
    }


def clean_csv(text):
    # a UTF-8 byte-order mark would otherwise become part of the first column name
    reader = csv.DictReader(io.StringIO(text.removeprefix("\ufeff"), newline=""))
    columns = reader.fieldnames or []
    missing = [c for c in REQUIRED_COLUMNS if c not in columns]
    if missing:
        raise ValueError(f"missing required columns: {', '.join(missing)}")

    counts = dict.fromkeys(COUNTERS, 0)
    rows_in = 0
    services, agents = set(), set()
    seen_raw = set()
    slots = defaultdict(list)

    for row in reader:
        rows_in += 1
        # short rows give None for missing cells
        values = {c: row[c] or "" for c in columns}
        services.add(values["service_id"])
        agents.add(values["agent"])
        reading = clean_reading(values, counts)
        if reading is None:
            continue
        raw_key = tuple(values.values())
        if raw_key in seen_raw:
            counts["exact_duplicates"] += 1
            continue
        seen_raw.add(raw_key)
        slots[(reading["service_id"], reading["slot"])].append(reading)

    rows = [merge_slot(readings, counts) for readings in slots.values()]
    rows.sort(key=lambda r: (r["ts_utc"], r["service_id"]))

    report = {"rows_in": rows_in, "rows_out": len(rows), **counts, "date_range": None, "services": {}}
    if slots:
        first = min(slot for _, slot in slots)
        last = max(slot for _, slot in slots)
        slots_expected = (last - first) // SLOT + 1
        report["date_range"] = {"min": first.strftime("%Y-%m-%dT%H:%M:%SZ"), "max": last.strftime("%Y-%m-%dT%H:%M:%SZ")}
        seen = defaultdict(int)
        for service_id, _ in slots:
            seen[service_id] += 1
        report["services"] = {s: {"slots_seen": seen[s], "slots_expected": slots_expected} for s in sorted(seen)}
    report["new_services"] = sorted(services - KNOWN_SERVICES)
    report["new_agents"] = sorted(agents - KNOWN_AGENTS)
    return CleanResult(rows, report)

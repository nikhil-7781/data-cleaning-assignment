import base64
import hashlib
import json
import logging
import re
from datetime import date, datetime, timezone

from psycopg.types.json import Jsonb

import db
from cleaning import clean_csv

logger = logging.getLogger()
logger.setLevel(logging.INFO)

DEFAULT_LIMIT = 200
MAX_LIMIT = 1000
MAX_FILENAME_LENGTH = 255
SLOW_FACTOR = 2
MIN_INCIDENT_SLOTS = 3
# at most 18 digits, so bad input gets a 400 instead of a number too big for Postgres
WHOLE_NUMBER = re.compile(r"[0-9]{1,18}")
DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
SERVICE_ID = re.compile(r"[A-Za-z0-9_.-]{1,64}")


class BadRequest(Exception):
    pass


def json_value(value):
    if isinstance(value, datetime):
        return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    raise TypeError(f"cannot turn {type(value).__name__} into JSON")


def respond(status, body):
    return {
        "statusCode": status,
        "headers": {"content-type": "application/json"},
        "body": json.dumps(body, default=json_value),
    }


def check_params(params, allowed):
    unknown = sorted(set(params) - set(allowed))
    if unknown:
        raise BadRequest(f"unknown query parameter: {', '.join(unknown)}")


def int_param(params, name, minimum, default=None):
    raw = params.get(name)
    if raw is None:
        if default is None:
            raise BadRequest(f"{name} is required")
        return default
    if not WHOLE_NUMBER.fullmatch(raw) or int(raw) < minimum:
        raise BadRequest(f"{name} must be a whole number of at most 18 digits, at least {minimum}")
    return int(raw)


def day_start_param(params, name):
    raw = params.get(name)
    if raw is None:
        return None
    if not DATE.fullmatch(raw):
        raise BadRequest(f"{name} must be a date written as YYYY-MM-DD")
    try:
        day = date.fromisoformat(raw)
    except ValueError:
        raise BadRequest(f"{name} is not a real date: {raw}") from None
    # midnight UTC; a plain date would be read in the database session's time zone
    return datetime(day.year, day.month, day.day, tzinfo=timezone.utc)


def read_body(event):
    # body is always text: either the CSV itself, or base64 text when isBase64Encoded is true
    body = event.get("body") or ""
    if event.get("isBase64Encoded"):
        try:
            # base64 text -> the file's original bytes
            data = base64.b64decode(body, validate=True)
        except ValueError:
            raise BadRequest("the request body is not valid base64") from None
    else:
        # CSV text -> bytes, the same bytes the browser would have sent as base64
        data = body.encode("utf-8")
    # from here on data is bytes in both cases
    if not data:
        raise BadRequest("the request body is empty; send the CSV file as the body")
    try:
        # returns bytes (for the hash) and bytes -> text (for clean_csv)
        return data, data.decode("utf-8")
    except UnicodeDecodeError:
        raise BadRequest("the file is not UTF-8 text") from None


def upload(event, params):
    check_params(params, ["filename"])
    filename = params.get("filename", "")
    if not filename or len(filename) > MAX_FILENAME_LENGTH:
        raise BadRequest(f"filename is required and must be at most {MAX_FILENAME_LENGTH} characters")
    data, text = read_body(event)
    file_hash = hashlib.sha256(data).hexdigest()

    logger.info("upload %s: %d bytes, sha256 %s", filename, len(data), file_hash)

    with db.connect() as conn:
        existing = conn.execute(db.FIND_UPLOAD_BY_HASH, (file_hash,)).fetchone()
        if existing:
            logger.info("upload %s: same file already stored as upload %s", filename, existing["id"])
            return respond(200, {"upload_id": existing["id"], "already_uploaded": True})

        try:
            result = clean_csv(text)
        except ValueError as error:
            raise BadRequest(str(error)) from error

        date_range = result.report["date_range"] or {}
        values = (file_hash, filename, date_range.get("min"), date_range.get("max"), Jsonb(result.report))
        inserted = conn.execute(db.INSERT_UPLOAD, values).fetchone()
        if inserted is None:
            # another request stored the same file between the check above and this insert
            existing = conn.execute(db.FIND_UPLOAD_BY_HASH, (file_hash,)).fetchone()
            logger.info("upload %s: stored concurrently as upload %s", filename, existing["id"])
            return respond(200, {"upload_id": existing["id"], "already_uploaded": True})

        upload_id = inserted["id"]
        with conn.cursor() as cur, cur.copy(db.COPY_CHECKS) as copy:
            for row in result.rows:
                copy.write_row((
                    upload_id,
                    row["service_id"],
                    row["service_name"],
                    row["ts_utc"],
                    row["status_code"],
                    row["latency_ms"],
                    row["agent"],
                    row["region"],
                    row["agents_seen"],
                    row["note"],
                ))

    logger.info(
        "upload %s: stored as upload %s, %d rows in, %d rows out, report %s",
        filename, upload_id, result.report["rows_in"], result.report["rows_out"], json.dumps(result.report),
    )
    return respond(201, {"upload_id": upload_id, "already_uploaded": False, "report": result.report})


def list_uploads(event, params):
    check_params(params, [])
    with db.connect() as conn:
        uploads = conn.execute(db.LIST_UPLOADS).fetchall()
    return respond(200, {"uploads": uploads})


def stats(event, params):
    check_params(params, ["upload_id"])
    upload_id = int_param(params, "upload_id", 1)
    with db.connect() as conn:
        upload_row = conn.execute(db.GET_UPLOAD, (upload_id,)).fetchone()
        if upload_row is None:
            return respond(404, {"error": f"upload {upload_id} not found"})
        months = conn.execute(db.MONTHLY_STATS, (upload_id,)).fetchall()
        error_codes = conn.execute(db.ERROR_CODES, (upload_id,)).fetchall()
        incident_rule = {"slow_factor": SLOW_FACTOR, "min_slots": MIN_INCIDENT_SLOTS}
        incidents = conn.execute(db.INCIDENTS, {"upload_id": upload_id, **incident_rule}).fetchall()
    body = {
        "upload": upload_row,
        "months": months,
        "error_codes": error_codes,
        "incidents": incidents,
        "incident_rule": incident_rule,
    }
    return respond(200, body)


def logs(event, params):
    check_params(params, ["upload_id", "from", "to", "service_id", "limit", "offset"])
    upload_id = int_param(params, "upload_id", 1)
    from_start = day_start_param(params, "from")
    to_start = day_start_param(params, "to")
    if from_start and to_start and from_start > to_start:
        raise BadRequest("from must be on or before to")
    service_id = params.get("service_id")
    if service_id is not None and not SERVICE_ID.fullmatch(service_id):
        raise BadRequest("service_id must be 1 to 64 letters, digits, '-', '_' or '.'")
    limit = int_param(params, "limit", 1, default=DEFAULT_LIMIT)
    if limit > MAX_LIMIT:
        raise BadRequest(f"limit must be at most {MAX_LIMIT}")
    offset = int_param(params, "offset", 0, default=0)

    sql_params = {
        "upload_id": upload_id,
        "from_start": from_start,
        "to_start": to_start,
        "service_id": service_id,
        "limit": limit,
        "offset": offset,
    }
    with db.connect() as conn:
        if conn.execute(db.UPLOAD_EXISTS, (upload_id,)).fetchone() is None:
            return respond(404, {"error": f"upload {upload_id} not found"})
        total = conn.execute(db.COUNT_LOGS, sql_params).fetchone()["total"]
        rows = conn.execute(db.SELECT_LOGS, sql_params).fetchall()
    return respond(200, {"total": total, "limit": limit, "offset": offset, "rows": rows})


ROUTES = {
    "/": ("GET", list_uploads),
    "/upload": ("POST", upload),
    "/uploads": ("GET", list_uploads),
    "/stats": ("GET", stats),
    "/logs": ("GET", logs),
}


def route_request(method, path, event, params):
    if path not in ROUTES:
        return respond(404, {"error": f"unknown path {path}"})
    allowed_method, route = ROUTES[path]
    if method != allowed_method:
        return respond(405, {"error": f"{path} only accepts {allowed_method}"})
    try:
        return route(event, params)
    except BadRequest as error:
        return respond(400, {"error": str(error)})


def handler(event, context):
    method = event["requestContext"]["http"]["method"]
    path = event["rawPath"]
    params = event.get("queryStringParameters") or {}
    logger.info("request %s %s %s", method, path, params)
    try:
        response = route_request(method, path, event, params)
    except Exception:
        # the traceback is logged with the request so CloudWatch shows which call failed
        logger.exception("failed %s %s %s", method, path, params)
        response = respond(500, {"error": "internal error, see the function logs"})
    if response["statusCode"] >= 400:
        logger.warning("response %s %s %s: %s", method, path, response["statusCode"], response["body"])
    else:
        logger.info("response %s %s %s", method, path, response["statusCode"])
    return response

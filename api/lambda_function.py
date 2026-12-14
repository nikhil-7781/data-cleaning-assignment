import json
import os

import psycopg


def handler(event, context):
    with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
        now = conn.execute("select now()").fetchone()[0]
    return {
        "statusCode": 200,
        "headers": {"content-type": "application/json"},
        "body": json.dumps({"db_time": now.isoformat()}),
    }
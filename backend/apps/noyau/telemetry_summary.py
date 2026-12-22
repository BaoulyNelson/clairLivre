import hashlib
import hmac
import logging
import os
import time
from datetime import datetime, timezone

from django.db import DatabaseError, connection
from django.http import JsonResponse
from django.views.decorators.http import require_GET

logger = logging.getLogger(__name__)

PROJECT = {
    "code": "CLAIRLIVRE",
    "name": "ClairLivre",
    "type": "accounting_saas",
    "environment": "production",
}


@require_GET
def telemetry_summary(request):
    configured_hashes = [
        value.strip().lower()
        for value in os.environ.get("TELEMETRY_TOKEN_SHA256", "").split(",")
        if value.strip()
    ]
    if not configured_hashes:
        return JsonResponse({"detail": "Not found."}, status=404)

    scheme, separator, token = request.headers.get("Authorization", "").partition(" ")
    if not separator or scheme.lower() != "bearer" or not token.strip():
        return JsonResponse({"detail": "Authentication credentials were not provided."}, status=401)

    token_hash = hashlib.sha256(token.strip().encode("utf-8")).hexdigest()
    token_matches = False
    for configured_hash in configured_hashes:
        token_matches |= hmac.compare_digest(token_hash, configured_hash)
    if not token_matches:
        return JsonResponse({"detail": "Invalid telemetry token."}, status=401)

    started_at = time.perf_counter()
    database_ok = True
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
            cursor.fetchone()
    except DatabaseError:
        database_ok = False
        logger.exception("Telemetry database health check failed.")
    db_latency_ms = round((time.perf_counter() - started_at) * 1000, 2)

    response = JsonResponse(
        {
            "schema_version": "1.0",
            "generated_at": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace(
                "+00:00", "Z"
            ),
            "project": {
                **PROJECT,
                "app_version": os.environ.get("APP_VERSION") or None,
            },
            "capabilities": ["health"],
            "health": {
                "status": "ok" if database_ok else "down",
                "database_ok": database_ok,
                "db_latency_ms": db_latency_ms,
            },
        }
    )
    response["Cache-Control"] = "no-store"
    return response

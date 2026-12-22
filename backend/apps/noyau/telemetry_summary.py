import hashlib
import hmac
import logging
import os
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone

from django.contrib.auth import get_user_model
from django.db import DatabaseError, connection
from django.db.models import Count, Q, Sum
from django.http import JsonResponse
from django.utils import timezone as django_timezone
from django.views.decorators.http import require_GET

from .models import AbonnementEntreprise, Entreprise, PaiementAbonnement

logger = logging.getLogger(__name__)

PROJECT = {
    "code": "CLAIRLIVRE",
    "name": "ClairLivre",
    "type": "accounting_saas",
    "environment": "production",
}


def _collect_business_metrics(now):
    month_ago = now - timedelta(days=30)
    seven_days = now + timedelta(days=7)
    active_tenants = Entreprise.objects.filter(is_deleted=False)
    tenant_subscriptions = AbonnementEntreprise.objects.filter(
        entreprise__is_deleted=False
    )
    paid_subscriptions = tenant_subscriptions.filter(
        status=AbonnementEntreprise.Statut.ACTIF,
        modality=AbonnementEntreprise.Modalite.ACHAT,
    ).filter(Q(current_period_end__isnull=True) | Q(current_period_end__gt=now))
    running_trials = tenant_subscriptions.filter(
        status=AbonnementEntreprise.Statut.ESSAI,
        trial_end_at__gt=now,
    )

    mrr_by_currency = defaultdict(int)
    for row in paid_subscriptions.values("currency_snapshot", "billing_cycle").annotate(
        total_cents=Sum("unit_price_cents_snapshot")
    ):
        divisor = 12 if row["billing_cycle"] == AbonnementEntreprise.Frequence.ANNUEL else 1
        currency = (row["currency_snapshot"] or "").upper()
        mrr_by_currency[currency] += round(int(row["total_cents"] or 0) / divisor)

    successful_payments = PaiementAbonnement.objects.filter(
        entreprise__is_deleted=False,
        status=PaiementAbonnement.Statut.REUSSI,
        paid_at__gte=month_ago,
        paid_at__lte=now,
    )
    collected_by_currency = defaultdict(int)
    for row in successful_payments.values("currency").annotate(
        total_cents=Sum("amount_cents")
    ):
        collected_by_currency[(row["currency"] or "").upper()] += int(row["total_cents"] or 0)

    user_model = get_user_model()
    users = user_model.objects.all()
    user_counts = users.aggregate(
        total=Count("id"),
        active_30d=Count(
            "id",
            filter=Q(is_active=True, last_login__gte=month_ago),
        ),
        mfa_enabled=Count("id", filter=Q(two_factor_enabled=True)),
    )
    mfa_adoption = (
        round(user_counts["mfa_enabled"] * 100 / user_counts["total"], 1)
        if user_counts["total"]
        else 0
    )

    return {
        "tenants": {
            "total": active_tenants.count(),
            "active": active_tenants.filter(is_suspended=False).count(),
            "trial": running_trials.count(),
            "suspended": active_tenants.filter(is_suspended=True).count(),
            "free": tenant_subscriptions.filter(
                status=AbonnementEntreprise.Statut.GRATUIT
            ).count(),
            "created_last_30d": active_tenants.filter(created_at__gte=month_ago).count(),
        },
        "subscriptions": {
            "paid_active": paid_subscriptions.count(),
            "trials_running": running_trials.filter(trial_end_at__gt=now).count(),
            "trials_expiring_7d": running_trials.filter(
                trial_end_at__gte=now,
                trial_end_at__lte=seven_days,
            ).count(),
            "pending_payments": PaiementAbonnement.objects.filter(
                entreprise__is_deleted=False,
                status__in=[
                    PaiementAbonnement.Statut.EN_ATTENTE,
                    PaiementAbonnement.Statut.EN_VERIFICATION,
                ],
            ).count(),
            "overdue": tenant_subscriptions.filter(
                status=AbonnementEntreprise.Statut.EXPIRE,
                modality=AbonnementEntreprise.Modalite.ACHAT,
            ).count(),
            "mrr": [
                {"currency": currency, "amount_minor": amount}
                for currency, amount in sorted(mrr_by_currency.items())
            ],
            "collected_last_30d": [
                {"currency": currency, "amount_minor": amount}
                for currency, amount in sorted(collected_by_currency.items())
            ],
        },
        "users": {
            **user_counts,
            "mfa_adoption_pct": mfa_adoption,
        },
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

    now = django_timezone.now()
    payload = {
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
    if database_ok:
        try:
            payload.update(_collect_business_metrics(now))
        except DatabaseError:
            logger.exception("Telemetry business metrics query failed.")
            payload["health"]["status"] = "down"
            payload["health"]["database_ok"] = False
        else:
            payload["capabilities"].extend(["tenants", "subscriptions", "users"])

    response = JsonResponse(payload)
    response["Cache-Control"] = "no-store"
    return response

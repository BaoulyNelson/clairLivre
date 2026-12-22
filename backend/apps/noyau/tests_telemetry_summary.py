import hashlib
import os
from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.db import DatabaseError
from django.test import TestCase
from django.utils import timezone

from apps.noyau.models import (
    AbonnementEntreprise,
    Entreprise,
    PaiementAbonnement,
    PlanAbonnement,
)

TOKEN = "test-telemetry-token"
TOKEN_HASH = hashlib.sha256(TOKEN.encode("utf-8")).hexdigest()
ENDPOINT = "/api/superadmin/telemetry/summary/"


class TelemetrySummaryTests(TestCase):
    def setUp(self):
        self.env = patch.dict(os.environ, {"TELEMETRY_TOKEN_SHA256": TOKEN_HASH})
        self.env.start()
        self.addCleanup(self.env.stop)

    def test_requires_a_valid_bearer_token(self):
        response = self.client.get(ENDPOINT)
        self.assertEqual(response.status_code, 401)

        response = self.client.get(
            ENDPOINT,
            HTTP_AUTHORIZATION="Bearer wrong-token",
        )
        self.assertEqual(response.status_code, 401)

    def test_returns_hub_schema_for_authenticated_request(self):
        response = self.client.get(
            ENDPOINT,
            HTTP_AUTHORIZATION=f"Bearer {TOKEN}",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "application/json")
        self.assertEqual(response["Cache-Control"], "no-store")
        self.assertEqual(response.json()["schema_version"], "1.0")
        self.assertEqual(response.json()["project"]["code"], "CLAIRLIVRE")
        self.assertEqual(response.json()["project"]["type"], "accounting_saas")
        self.assertTrue(response.json()["health"]["database_ok"])
        self.assertTrue(response.json()["generated_at"].endswith("Z"))

    def test_reports_business_metrics_from_current_database_records(self):
        now = timezone.now()
        plan = PlanAbonnement.objects.create(code="telemetry", name="Telemetry")
        paid_monthly = Entreprise.objects.create(name="Paid monthly")
        paid_annual = Entreprise.objects.create(name="Paid annual")
        trial = Entreprise.objects.create(name="Trial")
        free = Entreprise.objects.create(name="Free")
        Entreprise.objects.create(name="Suspended", is_suspended=True)

        monthly_subscription = AbonnementEntreprise.objects.create(
            entreprise=paid_monthly,
            plan=plan,
            plan_code=plan.code,
            plan_name_snapshot=plan.name,
            status=AbonnementEntreprise.Statut.ACTIF,
            modality=AbonnementEntreprise.Modalite.ACHAT,
            unit_price_cents_snapshot=2500,
            currency_snapshot="USD",
            current_period_end=now + timedelta(days=30),
        )
        AbonnementEntreprise.objects.create(
            entreprise=paid_annual,
            plan=plan,
            plan_code=plan.code,
            plan_name_snapshot=plan.name,
            status=AbonnementEntreprise.Statut.ACTIF,
            modality=AbonnementEntreprise.Modalite.ACHAT,
            billing_cycle=AbonnementEntreprise.Frequence.ANNUEL,
            unit_price_cents_snapshot=12000,
            currency_snapshot="USD",
            current_period_end=now + timedelta(days=365),
        )
        AbonnementEntreprise.objects.create(
            entreprise=trial,
            plan=plan,
            plan_code=plan.code,
            plan_name_snapshot=plan.name,
            status=AbonnementEntreprise.Statut.ESSAI,
            modality=AbonnementEntreprise.Modalite.ESSAI,
            trial_end_at=now + timedelta(days=3),
        )
        AbonnementEntreprise.objects.create(
            entreprise=free,
            plan=plan,
            plan_code=plan.code,
            plan_name_snapshot=plan.name,
            status=AbonnementEntreprise.Statut.GRATUIT,
            modality=AbonnementEntreprise.Modalite.GRATUIT,
        )
        PaiementAbonnement.objects.create(
            entreprise=paid_monthly,
            abonnement=monthly_subscription,
            plan_code=plan.code,
            plan_name_snapshot=plan.name,
            billing_cycle=AbonnementEntreprise.Frequence.MENSUEL,
            amount_cents=500,
            currency="USD",
            status=PaiementAbonnement.Statut.REUSSI,
            transaction_reference="telemetry-paid",
            paid_at=now - timedelta(days=2),
        )
        PaiementAbonnement.objects.create(
            entreprise=paid_monthly,
            abonnement=monthly_subscription,
            plan_code=plan.code,
            plan_name_snapshot=plan.name,
            billing_cycle=AbonnementEntreprise.Frequence.MENSUEL,
            amount_cents=700,
            currency="USD",
            status=PaiementAbonnement.Statut.EN_ATTENTE,
            transaction_reference="telemetry-pending",
        )
        user = get_user_model().objects.create_user(
            email="telemetry@example.com",
            password="test-password",
            full_name="Telemetry User",
            two_factor_enabled=True,
        )
        user.last_login = now
        user.save(update_fields=["last_login"])

        response = self.client.get(
            ENDPOINT,
            HTTP_AUTHORIZATION=f"Bearer {TOKEN}",
        )
        data = response.json()

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            data["capabilities"],
            ["health", "tenants", "subscriptions", "users"],
        )
        self.assertEqual(
            data["tenants"],
            {
                "total": 5,
                "active": 4,
                "trial": 1,
                "suspended": 1,
                "free": 1,
                "created_last_30d": 5,
            },
        )
        self.assertEqual(data["subscriptions"]["paid_active"], 2)
        self.assertEqual(data["subscriptions"]["trials_running"], 1)
        self.assertEqual(data["subscriptions"]["trials_expiring_7d"], 1)
        self.assertEqual(data["subscriptions"]["pending_payments"], 1)
        self.assertEqual(
            data["subscriptions"]["mrr"],
            [{"currency": "USD", "amount_minor": 3500}],
        )
        self.assertEqual(
            data["subscriptions"]["collected_last_30d"],
            [{"currency": "USD", "amount_minor": 500}],
        )
        self.assertEqual(data["users"]["total"], 1)
        self.assertEqual(data["users"]["active_30d"], 1)
        self.assertEqual(data["users"]["mfa_adoption_pct"], 100)

    def test_returns_not_found_when_token_is_not_configured(self):
        with patch.dict(os.environ, {"TELEMETRY_TOKEN_SHA256": ""}):
            response = self.client.get(
                ENDPOINT,
                HTTP_AUTHORIZATION=f"Bearer {TOKEN}",
            )

        self.assertEqual(response.status_code, 404)

    def test_reports_database_failure_without_leaking_exception(self):
        with patch(
            "apps.noyau.telemetry_summary.connection.cursor",
            side_effect=DatabaseError("database failure"),
        ):
            response = self.client.get(
                ENDPOINT,
                HTTP_AUTHORIZATION=f"Bearer {TOKEN}",
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["health"]["status"], "down")
        self.assertFalse(response.json()["health"]["database_ok"])
        self.assertNotIn("database failure", response.content.decode())

from datetime import timedelta
from django.core import mail
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase, APIClient

from apps.noyau.models import (
    AbonnementEntreprise,
    Entreprise,
    HistoriqueAbonnement,
    PaiementAbonnement,
    PlanAbonnement,
)
from apps.noyau.services_abonnement import envoyer_email_bienvenue_entreprise
from apps.utilisateurs.models import MembreEntreprise, Utilisateur


class MonAbonnementPrivacyTests(APITestCase):
    def setUp(self):
        self.entreprise = Entreprise.objects.create(name="Entreprise Vie Privée", primary_currency="USD")
        self.plan = PlanAbonnement.objects.create(
            code="vie-privee",
            name="Vie privée",
            currency="USD",
            monthly_price_cents=2500,
            annual_price_cents=25000,
        )
        self.abonnement = AbonnementEntreprise.objects.create(
            entreprise=self.entreprise,
            plan=self.plan,
            plan_code=self.plan.code,
            plan_name_snapshot=self.plan.name,
            status=AbonnementEntreprise.Statut.ACTIF,
            modality=AbonnementEntreprise.Modalite.ACHAT,
            billing_cycle=AbonnementEntreprise.Frequence.MENSUEL,
            unit_price_cents_snapshot=2500,
            currency_snapshot="USD",
            current_period_end=timezone.now() + timedelta(days=30),
        )
        self.paiement = PaiementAbonnement.objects.create(
            entreprise=self.entreprise,
            abonnement=self.abonnement,
            plan_code=self.plan.code,
            plan_name_snapshot=self.plan.name,
            billing_cycle=AbonnementEntreprise.Frequence.MENSUEL,
            amount_cents=2500,
            currency="USD",
            transaction_reference="PAY-PRIVACY-TEST",
            proof_reference="REF-SECRET-123",
            proof_note="Note confidentielle",
            checkout_url="https://checkout.example.test/private",
            idempotency_key="IDEM-SECRET-123",
        )
        self.owner = Utilisateur.objects.create_user(
            email="owner.privacy@audit.test",
            password="PrivacyOwner!2026",
            full_name="Owner Privacy",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.owner,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )
        self.employee = Utilisateur.objects.create_user(
            email="employee.privacy@audit.test",
            password="PrivacyEmployee!2026",
            full_name="Employee Privacy",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.employee,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.EMPLOYE,
            is_active=True,
        )

    def _get(self, user):
        client = APIClient()
        client.force_authenticate(user=user)
        client.credentials(HTTP_X_COMPANY_ID=str(self.entreprise.id))
        return client.get("/api/v1/abonnements/mon-espace/")

    def test_employee_receives_reduced_subscription_without_payment_data(self):
        response = self._get(self.employee)
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("payments", response.data)
        self.assertNotIn("history", response.data)
        self.assertNotIn("paymentMethods", response.data)
        self.assertNotIn("gateway", response.data)
        subscription_text = str(response.data["subscription"]).lower()
        for secret in (
            "proof-",
            "checkout",
            "idem-",
            "pay-privacy",
            "note confidentielle",
            "ref-secret",
        ):
            self.assertNotIn(secret, subscription_text)

    def test_owner_receives_payment_fields(self):
        response = self._get(self.owner)
        self.assertEqual(response.status_code, 200)
        self.assertIn("payments", response.data)
        payment = response.data["payments"][0]
        for field in ("proofNote", "checkoutUrl", "idempotencyKey"):
            self.assertIn(field, payment)

    @override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
    def test_company_welcome_email_includes_expiry_and_is_sent_once(self):
        date_echeance = self.abonnement.current_period_end.date().isoformat()

        nombre_envoye = envoyer_email_bienvenue_entreprise(
            self.entreprise,
            self.owner.email,
            self.owner.full_name,
        )

        self.assertEqual(nombre_envoye, 1)
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn(self.entreprise.name, mail.outbox[0].subject)
        self.assertIn(date_echeance, mail.outbox[0].body)
        self.assertTrue(
            HistoriqueAbonnement.objects.filter(
                entreprise=self.entreprise,
                abonnement=self.abonnement,
                action="email_bienvenue_envoye",
            ).exists()
        )
        self.assertEqual(
            envoyer_email_bienvenue_entreprise(
                self.entreprise,
                self.owner.email,
                self.owner.full_name,
            ),
            0,
        )
        self.assertEqual(len(mail.outbox), 1)

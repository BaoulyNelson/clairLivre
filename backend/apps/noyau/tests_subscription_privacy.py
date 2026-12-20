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
from apps.noyau.services_abonnement import (
    assurer_forfaits_par_defaut,
    calculer_devis_souscription,
    est_abonnement_entreprise_verrouille,
    envoyer_email_bienvenue_entreprise,
    obtenir_alerte_pre_expiration,
    _restaurer_statut_apres_annulation_attente,
)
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

    def _get_for_company(self, user, company):
        client = APIClient()
        client.force_authenticate(user=user)
        client.credentials(HTTP_X_COMPANY_ID=str(company.id))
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

    def test_missing_subscription_starts_the_configured_free_trial(self):
        plans = assurer_forfaits_par_defaut()
        plan_gratuit = next(plan for plan in plans if plan.code == "gratuit_limite")
        plan_gratuit.trial_duration_days = 1
        plan_gratuit.save(update_fields=["trial_duration_days"])
        company = Entreprise.objects.create(name="Nouvelle entreprise", primary_currency="USD")
        MembreEntreprise.objects.create(
            utilisateur=self.owner,
            entreprise=company,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )

        response = self._get_for_company(self.owner, company)

        self.assertEqual(response.status_code, 200)
        subscription = AbonnementEntreprise.objects.get(entreprise=company)
        self.assertEqual(subscription.plan_code, "gratuit_limite")
        self.assertEqual(subscription.status, AbonnementEntreprise.Statut.ESSAI)
        self.assertEqual(subscription.trial_days_snapshot, 1)
        self.assertEqual(
            subscription.trial_end_at - subscription.trial_start_at,
            timedelta(days=1),
        )

    def test_missing_subscription_does_not_restart_an_owner_trial(self):
        now = timezone.now()
        self.abonnement.status = AbonnementEntreprise.Statut.ESSAI
        self.abonnement.modality = AbonnementEntreprise.Modalite.ESSAI
        self.abonnement.trial_start_at = now - timedelta(days=31)
        self.abonnement.trial_end_at = now - timedelta(days=1)
        self.abonnement.save()
        company = Entreprise.objects.create(name="Second dossier", primary_currency="USD")
        MembreEntreprise.objects.create(
            utilisateur=self.owner,
            entreprise=company,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )

        response = self._get_for_company(self.owner, company)

        self.assertEqual(response.status_code, 200)
        subscription = AbonnementEntreprise.objects.get(entreprise=company)
        self.assertEqual(subscription.plan_code, "gratuit_limite")
        self.assertEqual(subscription.status, AbonnementEntreprise.Statut.EXPIRE)
        self.assertEqual(subscription.trial_days_snapshot, 0)
        self.assertEqual(response.data["trialEligibility"]["eligible"], False)

    def test_pro_plan_rejects_trial_quotes(self):
        plan_pro = next(plan for plan in assurer_forfaits_par_defaut() if plan.code == "pro")

        with self.assertRaisesRegex(ValueError, "ne propose pas de période d'essai"):
            calculer_devis_souscription(
                plan=plan_pro,
                modality="essai",
                billing_cycle="mensuel",
            )

    def test_expiry_alert_does_not_assume_a_thirty_day_trial(self):
        self.abonnement.status = AbonnementEntreprise.Statut.ESSAI
        self.abonnement.trial_end_at = timezone.now() - timedelta(minutes=1)

        alert = obtenir_alerte_pre_expiration(self.abonnement)

        self.assertTrue(alert["isWarning"])
        self.assertEqual(alert["daysRemaining"], 0)
        self.assertNotIn("30", alert["message"])

    def test_configured_one_day_trial_expires_and_locks_at_its_saved_deadline(self):
        now = timezone.now()
        self.abonnement.status = AbonnementEntreprise.Statut.ESSAI
        self.abonnement.modality = AbonnementEntreprise.Modalite.GRATUIT
        self.abonnement.trial_days_snapshot = 1
        self.abonnement.trial_start_at = now - timedelta(days=1, minutes=1)
        self.abonnement.trial_end_at = now - timedelta(minutes=1)
        self.abonnement.current_period_end = self.abonnement.trial_end_at
        self.abonnement.save()

        locked, updated_subscription = est_abonnement_entreprise_verrouille(self.entreprise)

        self.assertTrue(locked)
        self.assertEqual(updated_subscription.status, AbonnementEntreprise.Statut.EXPIRE)
        history = HistoriqueAbonnement.objects.get(
            abonnement=self.abonnement,
            action="essai_expire",
        )
        self.assertIn("1 jour expirée", history.reason)

    def test_restoring_free_limited_without_trial_deadline_expires_instead_of_granting_free_access(self):
        self.abonnement.plan_code = "gratuit_limite"
        self.abonnement.status = AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT
        self.abonnement.modality = AbonnementEntreprise.Modalite.GRATUIT
        self.abonnement.trial_end_at = None
        self.abonnement.current_period_end = None
        self.abonnement.save()
        self.paiement.status = PaiementAbonnement.Statut.ECHOUE
        self.paiement.save(update_fields=["status"])

        _restaurer_statut_apres_annulation_attente(self.abonnement, timezone.now())

        self.abonnement.refresh_from_db()
        self.assertEqual(self.abonnement.status, AbonnementEntreprise.Statut.EXPIRE)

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

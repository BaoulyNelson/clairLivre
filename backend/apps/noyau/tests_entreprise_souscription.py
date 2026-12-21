from django.utils import timezone
from rest_framework.test import APIClient, APITestCase

from apps.noyau.models import (
    AbonnementEntreprise,
    Entreprise,
    PaiementAbonnement,
    PlanAbonnement,
)
from apps.noyau.services_abonnement import assurer_forfaits_par_defaut
from apps.utilisateurs.models import MembreEntreprise, Utilisateur


class CreationEntrepriseSouscriptionTests(APITestCase):
    def setUp(self):
        self.owner = Utilisateur.objects.create_user(
            email="owner.new-company@audit.test",
            password="NewCompany!2026",
            full_name="Owner New Company",
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.owner)

    def _creer_entreprise(self, name, **subscription):
        return self.client.post(
            "/api/v1/noyau/entreprises/",
            {
                "name": name,
                "primaryCurrency": "USD",
                **subscription,
            },
            format="json",
        )

    def _creer_entreprise_payante(self, name, status):
        PlanAbonnement.objects.create(
            code="offre-payante-test",
            name="Formule Pro PME",
            currency="USD",
            monthly_price_cents=2500,
            annual_price_cents=25000,
        )
        response = self._creer_entreprise(
            name,
            planCode="offre-payante-test",
            modality="achat",
            billingCycle="mensuel",
        )
        self.assertEqual(response.status_code, 201, response.data)

        company = Entreprise.objects.get(pk=response.data["companyId"])
        subscription = AbonnementEntreprise.objects.get(entreprise=company)
        payment = PaiementAbonnement.objects.get(entreprise=company)
        payment.status = PaiementAbonnement.Statut.REUSSI
        payment.paid_at = timezone.now()
        payment.save(update_fields=["status", "paid_at"])
        subscription.status = status
        subscription.save(update_fields=["status"])
        return company, subscription

    def test_creation_refuse_si_aucun_forfait_n_est_choisi(self):
        response = self._creer_entreprise("Entreprise sans formule")

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["code"], "plan_required")
        self.assertFalse(
            Entreprise.objects.filter(name="Entreprise sans formule").exists()
        )

    def test_selected_paid_plan_creates_pending_subscription_and_payment(self):
        PlanAbonnement.objects.create(
            code="offre-personnalisee",
            name="Offre personnalisée",
            currency="USD",
            monthly_price_cents=2500,
            annual_price_cents=25000,
        )

        response = self._creer_entreprise(
            "Nouvelle entreprise payante",
            planCode="offre-personnalisee",
            modality="achat",
            billingCycle="mensuel",
        )

        self.assertEqual(response.status_code, 201, response.data)
        company = Entreprise.objects.get(pk=response.data["companyId"])
        subscription = AbonnementEntreprise.objects.get(entreprise=company)
        payment = PaiementAbonnement.objects.get(entreprise=company)
        self.assertEqual(subscription.plan_code, "offre-personnalisee")
        self.assertEqual(
            subscription.status,
            AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT,
        )
        self.assertEqual(payment.amount_cents, 2500)
        self.assertEqual(response.data["nextRoute"], "abonnement")
        self.assertEqual(
            response.data["workspace"]["companies"][str(company.id)]["subscription"]["planCode"],
            "offre-personnalisee",
        )

    def test_paid_company_does_not_consume_trial_for_a_second_company(self):
        self._creer_entreprise_payante(
            "Maison Handal",
            AbonnementEntreprise.Statut.EXPIRE,
        )
        self.owner.refresh_from_db()
        self.assertFalse(self.owner.has_used_free_trial)

        response = self._creer_entreprise(
            "Deuxième entreprise avec essai",
            planCode="gratuit_limite",
            modality="gratuit",
            billingCycle="aucun",
        )

        self.assertEqual(response.status_code, 201, response.data)
        second_company = Entreprise.objects.get(pk=response.data["companyId"])
        second_subscription = AbonnementEntreprise.objects.get(entreprise=second_company)
        free_plan = next(
            plan for plan in assurer_forfaits_par_defaut() if plan.code == "gratuit_limite"
        )
        self.assertEqual(second_subscription.status, AbonnementEntreprise.Statut.ESSAI)
        self.assertEqual(
            second_subscription.trial_days_snapshot,
            free_plan.trial_duration_days,
        )
        self.owner.refresh_from_db()
        self.assertTrue(self.owner.has_used_free_trial)

    def test_paid_company_cannot_start_a_trial_on_the_same_dossier(self):
        company, _ = self._creer_entreprise_payante(
            "Maison Handal",
            AbonnementEntreprise.Statut.ACTIF,
        )
        self.client.credentials(HTTP_X_COMPANY_ID=str(company.id))

        response = self.client.post(
            "/api/v1/abonnements/changer/",
            {"companyId": str(company.id), "planCode": "gratuit_limite"},
            format="json",
        )

        self.assertEqual(response.status_code, 403, response.data)
        eligibility = response.data["trialEligibility"]
        self.assertEqual(eligibility["reason"], "paid_subscription")
        self.assertFalse(eligibility["alreadyUsed"])

    def test_owner_with_used_trial_cannot_create_another_free_trial_company(self):
        plan = next(
            plan
            for plan in assurer_forfaits_par_defaut()
            if plan.code == "gratuit_limite"
        )
        existing_company = Entreprise.objects.create(
            name="Entreprise avec essai",
            primary_currency="USD",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.owner,
            entreprise=existing_company,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )
        AbonnementEntreprise.objects.create(
            entreprise=existing_company,
            plan=plan,
            plan_code=plan.code,
            plan_name_snapshot=plan.name,
            status=AbonnementEntreprise.Statut.ESSAI,
            modality=AbonnementEntreprise.Modalite.GRATUIT,
            billing_cycle=AbonnementEntreprise.Frequence.AUCUN,
            trial_start_at=timezone.now(),
            trial_end_at=timezone.now(),
        )

        response = self._creer_entreprise(
            "Entreprise sans second essai",
            planCode="gratuit_limite",
            modality="gratuit",
            billingCycle="aucun",
        )

        self.assertEqual(response.status_code, 403)
        self.assertFalse(
            Entreprise.objects.filter(name="Entreprise sans second essai").exists()
        )

    def test_owner_remains_blocked_after_deleting_first_trial_company(self):
        first = self._creer_entreprise(
            "Première entreprise essai",
            nif="123-456-789-0",
            planCode="gratuit_limite",
            modality="gratuit",
            billingCycle="aucun",
        )
        self.assertEqual(first.status_code, 201, first.data)
        self.owner.refresh_from_db()
        self.assertTrue(self.owner.has_used_free_trial)
        self.assertIsNotNone(self.owner.free_trial_used_at)

        Entreprise.objects.filter(pk=first.data["companyId"]).delete()

        second = self._creer_entreprise(
            "Deuxième entreprise après suppression",
            planCode="gratuit_limite",
            modality="gratuit",
            billingCycle="aucun",
        )
        self.assertEqual(second.status_code, 403)
        self.assertFalse(
            Entreprise.objects.filter(name="Deuxième entreprise après suppression").exists()
        )

    def test_other_user_with_same_nif_cannot_reuse_free_trial(self):
        first = self._creer_entreprise(
            "Société NIF Unique",
            nif="HT-998877-66",
            planCode="gratuit_limite",
            modality="gratuit",
            billingCycle="aucun",
        )
        self.assertEqual(first.status_code, 201, first.data)

        other_user = Utilisateur.objects.create_user(
            email="other.owner@audit.test",
            password="OtherOwner!2026",
            full_name="Other Owner",
        )
        other_client = APIClient()
        other_client.force_authenticate(user=other_user)
        second = other_client.post(
            "/api/v1/noyau/entreprises/",
            {
                "name": "Clone NIF",
                "primaryCurrency": "USD",
                "nif": "ht 99887766",
                "planCode": "gratuit_limite",
                "modality": "gratuit",
                "billingCycle": "aucun",
            },
            format="json",
        )
        self.assertEqual(second.status_code, 403)

    def test_invited_collaborator_keeps_own_free_trial(self):
        first = self._creer_entreprise(
            "Entreprise Cliente",
            planCode="gratuit_limite",
            modality="gratuit",
            billingCycle="aucun",
        )
        self.assertEqual(first.status_code, 201, first.data)

        accountant = Utilisateur.objects.create_user(
            email="accountant.invited@audit.test",
            password="Accountant!2026",
            full_name="Accountant Invited",
        )
        MembreEntreprise.objects.create(
            utilisateur=accountant,
            entreprise_id=first.data["companyId"],
            role=MembreEntreprise.Role.COMPTABLE_EXTERNE,
            is_active=True,
        )
        accountant.refresh_from_db()
        self.assertFalse(accountant.has_used_free_trial)

        acc_client = APIClient()
        acc_client.force_authenticate(user=accountant)
        own = acc_client.post(
            "/api/v1/noyau/entreprises/",
            {
                "name": "Cabinet du Comptable",
                "primaryCurrency": "USD",
                "planCode": "gratuit_limite",
                "modality": "gratuit",
                "billingCycle": "aucun",
            },
            format="json",
        )
        self.assertEqual(own.status_code, 201, own.data)
        accountant.refresh_from_db()
        self.assertTrue(accountant.has_used_free_trial)


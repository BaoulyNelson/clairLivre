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

"""Tests API et régressions : périodes fiscales, équilibre débit/crédit, extournes et immutabilité."""
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import status
from rest_framework.test import APIClient, APITestCase

from apps.comptabilite.models import (
    CompteComptable,
    EcritureComptable,
    LigneBudget,
    VueRapportEnregistree,
)
from apps.noyau.models import Entreprise, PeriodeFiscale
from apps.utilisateurs.models import MembreEntreprise, Utilisateur


class ComptabilitePeriodesEtImmutabiliteTests(APITestCase):
    def setUp(self):
        self.client = APIClient()
        self.ent_a = Entreprise.objects.create(name="Compta Alpha", primary_currency="HTG")
        self.ent_b = Entreprise.objects.create(name="Compta Beta", primary_currency="USD")

        self.comptable = Utilisateur.objects.create_user(email="chef@compta.test", full_name="Chef Comptable")
        MembreEntreprise.objects.create(
            utilisateur=self.comptable, entreprise=self.ent_a, role=MembreEntreprise.Role.COMPTABLE
        )
        self.client.force_authenticate(user=self.comptable)
        self.client.credentials(HTTP_X_COMPANY_ID=str(self.ent_a.id))

        self.c_banque = CompteComptable.objects.create(
            entreprise=self.ent_a, code="1110", name="Banque", type="actif", nature="actif"
        )
        self.c_ventes = CompteComptable.objects.create(
            entreprise=self.ent_a, code="4100", name="Ventes", type="produit", nature="produits"
        )
        self.c_autre_ent = CompteComptable.objects.create(
            entreprise=self.ent_b, code="1110", name="Banque Beta", type="actif", nature="actif"
        )

    def _payload_ecriture(self, entry_number="OD-001", date_str="2026-11-15", debit=10_000, credit=10_000, account_debit=None):
        return {
            "entry_number": entry_number,
            "date": date_str,
            "journal": "OD",
            "reference": "REF-1",
            "memo": "Test comptabilisation",
            "created_by": "Chef Comptable",
            "lines": [
                {
                    "account": str((account_debit or self.c_banque).id),
                    "description": "Débit",
                    "debit_cents": debit,
                    "credit_cents": 0,
                    "currency": "HTG",
                },
                {
                    "account": str(self.c_ventes.id),
                    "description": "Crédit",
                    "debit_cents": 0,
                    "credit_cents": credit,
                    "currency": "HTG",
                },
            ],
        }

    def test_refus_ecriture_sans_periode_hors_periode_et_periode_verrouillee(self):
        # 1. Aucune période fiscale configurée -> 400
        resp_no_period = self.client.post(
            "/api/v1/comptabilite/ecritures/",
            self._payload_ecriture("OD-NO-PER", "2026-11-15"),
            format="json",
        )
        self.assertEqual(resp_no_period.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(EcritureComptable.objects.count(), 0)

        # 2. Période ouverte 2026-01-01..2026-12-31 configurée
        periode = PeriodeFiscale.objects.create(
            entreprise=self.ent_a,
            name="Exercice 2026",
            start_date="2026-01-01",
            end_date="2026-12-31",
            is_locked=False,
        )

        # Date hors période -> 400
        resp_outside = self.client.post(
            "/api/v1/comptabilite/ecritures/",
            self._payload_ecriture("OD-OUT", "2025-12-31"),
            format="json",
        )
        self.assertEqual(resp_outside.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(EcritureComptable.objects.count(), 0)

        # Écriture valide en période ouverte -> 201 + chaîne scellée SHA-256
        resp_ok = self.client.post(
            "/api/v1/comptabilite/ecritures/",
            self._payload_ecriture("OD-OK-1", "2026-11-15"),
            format="json",
        )
        self.assertEqual(resp_ok.status_code, status.HTTP_201_CREATED)
        ecriture_id = resp_ok.data["id"]
        self.assertTrue(bool(resp_ok.data["hash"]))

        # Verrouillage via endpoint réel
        resp_lock = self.client.post(f"/api/v1/noyau/periodes-fiscales/{periode.id}/verrouiller/", {}, format="json")
        self.assertEqual(resp_lock.status_code, status.HTTP_200_OK)
        self.assertTrue(resp_lock.data["is_locked"])

        # Création en période verrouillée refusée -> 400
        resp_locked = self.client.post(
            "/api/v1/comptabilite/ecritures/",
            self._payload_ecriture("OD-LOCKED", "2026-11-20"),
            format="json",
        )
        self.assertEqual(resp_locked.status_code, status.HTTP_400_BAD_REQUEST)

        # Extourne vers une date en période verrouillée également refusée -> 400
        resp_ext_locked = self.client.post(
            f"/api/v1/comptabilite/ecritures/{ecriture_id}/extourner/",
            {"reversal_date": "2026-11-25", "reason": "Test période verrouillée"},
            format="json",
        )
        self.assertEqual(resp_ext_locked.status_code, status.HTTP_400_BAD_REQUEST)

        # Ouverture de 2027 puis extourne valide sur 2027-01-05 -> 201
        PeriodeFiscale.objects.create(
            entreprise=self.ent_a,
            name="Exercice 2027",
            start_date="2027-01-01",
            end_date="2027-12-31",
            is_locked=False,
        )
        resp_ext_ok = self.client.post(
            f"/api/v1/comptabilite/ecritures/{ecriture_id}/extourner/",
            {"reversal_date": "2027-01-05", "reason": "Correction 2027"},
            format="json",
        )
        self.assertEqual(resp_ext_ok.status_code, status.HTTP_201_CREATED)
        originale = EcritureComptable.objects.get(id=ecriture_id)
        self.assertEqual(originale.status, EcritureComptable.Statut.EXTOURNEE)

    def test_creation_par_code_compte_est_projete_dans_le_journal_frontend(self):
        PeriodeFiscale.objects.create(
            entreprise=self.ent_a,
            name="Exercice 2026",
            start_date="2026-01-01",
            end_date="2026-12-31",
            is_locked=False,
        )
        payload = self._payload_ecriture("OD-CODE-LOOKUP")
        payload["lines"][0].pop("account")
        payload["lines"][0]["account_code"] = self.c_banque.code
        payload["lines"][1].pop("account")
        payload["lines"][1]["account_code"] = self.c_ventes.code

        response = self.client.post(
            "/api/v1/comptabilite/ecritures/",
            payload,
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        espace = self.client.get("/api/v1/noyau/espace/")
        self.assertEqual(espace.status_code, status.HTTP_200_OK, espace.data)
        ecritures = espace.data["workspace"]["companies"][str(self.ent_a.id)]["journalEntries"]
        projection = next(item for item in ecritures if item["id"] == response.data["id"])
        self.assertEqual(projection["entryNumber"], "OD-CODE-LOOKUP")
        self.assertEqual(sum(ligne["debitCents"] for ligne in projection["lines"]), 10_000)
        self.assertEqual(sum(ligne["creditCents"] for ligne in projection["lines"]), 10_000)

    def test_equilibre_compte_inter_entreprise_et_immutabilite_scellee(self):
        PeriodeFiscale.objects.create(
            entreprise=self.ent_a,
            name="Exercice 2026",
            start_date="2026-01-01",
            end_date="2026-12-31",
            is_locked=False,
        )

        with self.assertRaises(DjangoValidationError):
            EcritureComptable.objects.create(
                entreprise=self.ent_a,
                entry_number="OD-ORM-DIRECT",
                date="2026-11-15",
                journal=EcritureComptable.Journal.OD,
                created_by=self.comptable.email,
            )

        # Écriture déséquilibrée -> 400
        resp_unbalanced = self.client.post(
            "/api/v1/comptabilite/ecritures/",
            self._payload_ecriture("OD-DESEQ", "2026-11-15", debit=10_000, credit=9_000),
            format="json",
        )
        self.assertEqual(resp_unbalanced.status_code, status.HTTP_400_BAD_REQUEST)

        # Compte d'une autre entreprise -> 400
        resp_cross_acc = self.client.post(
            "/api/v1/comptabilite/ecritures/",
            self._payload_ecriture("OD-CROSS", "2026-11-15", account_debit=self.c_autre_ent),
            format="json",
        )
        self.assertEqual(resp_cross_acc.status_code, status.HTTP_400_BAD_REQUEST)

        # Budget sur compte d'une autre entreprise -> 400
        resp_budget_cross = self.client.post(
            "/api/v1/comptabilite/budgets/",
            {"fiscal_year": "2026", "account": str(self.c_autre_ent.id), "monthly_amounts_cents": [0] * 12},
            format="json",
        )
        self.assertEqual(resp_budget_cross.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(LigneBudget.objects.count(), 0)

        # Création valide puis vérification d'immutabilité API (405) et ORM (ValidationError)
        resp_ok = self.client.post(
            "/api/v1/comptabilite/ecritures/",
            self._payload_ecriture("OD-SEALED", "2026-11-15"),
            format="json",
        )
        self.assertEqual(resp_ok.status_code, status.HTTP_201_CREATED)
        ecriture_id = resp_ok.data["id"]

        self.assertEqual(
            self.client.patch(f"/api/v1/comptabilite/ecritures/{ecriture_id}/", {"memo": "Altéré"}, format="json").status_code,
            status.HTTP_405_METHOD_NOT_ALLOWED,
        )
        self.assertEqual(
            self.client.delete(f"/api/v1/comptabilite/ecritures/{ecriture_id}/").status_code,
            status.HTTP_405_METHOD_NOT_ALLOWED,
        )

        ecriture = EcritureComptable.objects.get(id=ecriture_id)
        ecriture.memo = "Modification ORM directe"
        with self.assertRaises(DjangoValidationError):
            ecriture.save()
        with self.assertRaises(DjangoValidationError):
            ecriture.delete()

        ligne = ecriture.lines.first()
        ligne.debit_cents = 999_999
        with self.assertRaises(DjangoValidationError):
            ligne.save()
        with self.assertRaises(DjangoValidationError):
            ligne.delete()

    def test_balance_et_vues_rapports_sont_isolees_par_entreprise(self):
        compte_ventes_beta = CompteComptable.objects.create(
            entreprise=self.ent_b,
            code="4100",
            name="Ventes Beta",
            type="produit",
            nature="produits",
        )
        PeriodeFiscale.objects.create(
            entreprise=self.ent_b,
            name="Exercice Beta",
            start_date="2026-01-01",
            end_date="2026-12-31",
        )
        EcritureComptable.comptabiliser_avec_lignes(
            entreprise=self.ent_b,
            entry_number="OD-BETA-001",
            date="2026-11-15",
            journal=EcritureComptable.Journal.OD,
            created_by="QA Beta",
            lignes_data=[
                {
                    "account": self.c_autre_ent,
                    "account_code": self.c_autre_ent.code,
                    "account_name": self.c_autre_ent.name,
                    "debit_cents": 10_000,
                    "credit_cents": 0,
                    "currency": "USD",
                },
                {
                    "account": compte_ventes_beta,
                    "account_code": compte_ventes_beta.code,
                    "account_name": compte_ventes_beta.name,
                    "debit_cents": 0,
                    "credit_cents": 10_000,
                    "currency": "USD",
                },
            ],
        )
        VueRapportEnregistree.objects.create(
            entreprise=self.ent_a,
            name="Rapport Alpha",
            report_tab="grand_livre",
            start_date="2026-01-01",
            end_date="2026-12-31",
        )
        VueRapportEnregistree.objects.create(
            entreprise=self.ent_b,
            name="Rapport Beta secret",
            report_tab="grand_livre",
            start_date="2026-01-01",
            end_date="2026-12-31",
        )

        balance = self.client.get("/api/v1/comptabilite/balance-generale/")
        self.assertEqual(balance.status_code, status.HTTP_200_OK)
        self.assertTrue(balance.data["equilibree"])
        self.assertEqual(balance.data["lignes"], [])

        rapports = self.client.get("/api/v1/comptabilite/vues-rapports/")
        self.assertEqual(rapports.status_code, status.HTTP_200_OK)
        self.assertEqual(
            [rapport["name"] for rapport in rapports.data["results"]],
            ["Rapport Alpha"],
        )

        anonyme = APIClient().get("/api/v1/comptabilite/balance-generale/")
        self.assertEqual(anonyme.status_code, status.HTTP_401_UNAUTHORIZED)


class ComptesImmobilisationsBudgetsAPITests(APITestCase):
    def setUp(self):
        from datetime import date
        from django.utils import timezone
        from apps.banque.models import CompteBancaire

        self.client = APIClient()
        self.ent_a = Entreprise.objects.create(name="Immos Alpha", primary_currency="HTG")
        self.ent_b = Entreprise.objects.create(name="Immos Beta", primary_currency="USD")
        self.comptable = Utilisateur.objects.create_user(email="immos@compta.test", full_name="Comptable Immos")
        self.autre_user = Utilisateur.objects.create_user(email="autre@compta.test", full_name="Autre Comptable")
        MembreEntreprise.objects.create(
            utilisateur=self.comptable, entreprise=self.ent_a, role=MembreEntreprise.Role.COMPTABLE
        )
        MembreEntreprise.objects.create(
            utilisateur=self.autre_user, entreprise=self.ent_b, role=MembreEntreprise.Role.COMPTABLE
        )
        annee = timezone.localdate().year
        PeriodeFiscale.objects.create(
            entreprise=self.ent_a,
            name="Exercice Ouvert",
            start_date=date(min(2025, annee), 1, 1),
            end_date=date(max(2028, annee), 12, 31),
            is_locked=False,
        )
        self.c_banque = CompteComptable.objects.create(
            entreprise=self.ent_a, code="1110", name="Banque", type="actif_courant", nature="actif"
        )
        self.c_actif = CompteComptable.objects.create(
            entreprise=self.ent_a, code="2180", name="Matériel informatique", type="immobilisation", nature="actif"
        )
        self.c_amort = CompteComptable.objects.create(
            entreprise=self.ent_a, code="2818", name="Amortissements matériel", type="immobilisation", nature="actif", normal_balance="credit"
        )
        self.c_dot = CompteComptable.objects.create(
            entreprise=self.ent_a, code="6811", name="Dotations aux amortissements", type="charges_exploitation", nature="charges"
        )
        self.c_plus_value = CompteComptable.objects.create(
            entreprise=self.ent_a, code="7750", name="Produits des cessions", type="produits", nature="produits", normal_balance="credit"
        )
        self.c_moins_value = CompteComptable.objects.create(
            entreprise=self.ent_a, code="6750", name="VNC des actifs cédés", type="charges_exploitation", nature="charges"
        )
        self.c_charge = CompteComptable.objects.create(
            entreprise=self.ent_a, code="6200", name="Fournitures", type="charges_exploitation", nature="charges"
        )
        self.banque_a = CompteBancaire.objects.create(
            entreprise=self.ent_a,
            name="Banque Principale",
            bank_name="Sogebank",
            account_number_masked="****1001",
            currency="HTG",
            gl_account_id=self.c_banque.id,
        )
        self.client.force_authenticate(user=self.comptable)
        self.client.credentials(HTTP_X_COMPANY_ID=str(self.ent_a.id))

    def test_comptes_enregistrer_fusionner_et_refus_si_mouvemente(self):
        # Création compte temporaire + fusion vers 6200
        resp_c = self.client.post(
            "/api/v1/comptabilite/comptes/enregistrer/",
            {"code": "6209", "name": "Fournitures diverses", "nature": "charges"},
            format="json",
        )
        self.assertEqual(resp_c.status_code, status.HTTP_201_CREATED, resp_c.data)
        c_temp_id = resp_c.data["id"]

        # Mise à jour idempotente par code
        resp_u = self.client.post(
            "/api/v1/comptabilite/comptes/enregistrer/",
            {"code": "6209", "name": "Fournitures diverses MAJ", "nature": "charges"},
            format="json",
        )
        self.assertEqual(resp_u.status_code, status.HTTP_200_OK, resp_u.data)
        self.assertEqual(resp_u.data["name"], "Fournitures diverses MAJ")

        # Budget rattaché au compte temporaire doit suivre la fusion
        resp_b = self.client.post(
            "/api/v1/comptabilite/budgets/enregistrer/",
            {"fiscalYear": "2026", "accountId": c_temp_id, "monthlyAmountsCents": [1000] * 12},
            format="json",
        )
        self.assertEqual(resp_b.status_code, status.HTTP_200_OK, resp_b.data)

        resp_merge = self.client.post(
            f"/api/v1/comptabilite/comptes/{c_temp_id}/fusionner/",
            {"targetId": str(self.c_charge.id)},
            format="json",
        )
        self.assertEqual(resp_merge.status_code, status.HTTP_200_OK, resp_merge.data)
        self.assertFalse(CompteComptable.objects.filter(pk=c_temp_id).exists())
        budget = LigneBudget.objects.get(entreprise=self.ent_a, fiscal_year="2026")
        self.assertEqual(budget.account_id, self.c_charge.id)

        # Un compte mouvementé ne peut pas être fusionné
        from django.utils import timezone
        EcritureComptable.comptabiliser_avec_lignes(
            entreprise=self.ent_a,
            entry_number="OD-FUS-001",
            date=timezone.localdate(),
            journal=EcritureComptable.Journal.OD,
            created_by="QA",
            lignes_data=[
                {"account": self.c_charge, "account_code": "6200", "account_name": "Fournitures", "debit_cents": 5000, "credit_cents": 0, "currency": "HTG"},
                {"account": self.c_banque, "account_code": "1110", "account_name": "Banque", "debit_cents": 0, "credit_cents": 5000, "currency": "HTG"},
            ],
        )
        resp_refus = self.client.post(
            f"/api/v1/comptabilite/comptes/{self.c_charge.id}/fusionner/",
            {"targetId": str(self.c_dot.id)},
            format="json",
        )
        self.assertEqual(resp_refus.status_code, status.HTTP_400_BAD_REQUEST)

    def test_immobilisation_amortir_ceder_et_isolation_entreprise(self):
        from django.utils import timezone
        from apps.comptabilite.models import Immobilisation

        today_str = timezone.localdate().isoformat()
        resp_create = self.client.post(
            "/api/v1/comptabilite/immobilisations/",
            {
                "code": "IMM-001",
                "name": "Serveur Dell",
                "category": "Informatique",
                "acquisitionDate": today_str,
                "acquisitionCostCents": 1_200_000,
                "residualValueCents": 0,
                "usefulLifeYears": 5,
                "assetAccountId": str(self.c_actif.id),
                "accumulatedDepAccountId": str(self.c_amort.id),
                "expenseDepAccountId": str(self.c_dot.id),
            },
            format="json",
        )
        self.assertEqual(resp_create.status_code, status.HTTP_201_CREATED, resp_create.data)
        immo_id = resp_create.data["id"]

        # Amortissement mensuel (1 200 000 / 60 = 20 000 cts)
        resp_amort = self.client.post(
            f"/api/v1/comptabilite/immobilisations/{immo_id}/amortir/",
            {"date": today_str},
            format="json",
        )
        self.assertEqual(resp_amort.status_code, status.HTTP_200_OK, resp_amort.data)
        self.assertEqual(resp_amort.data["accumulated_dep_cents"], 20_000)

        # Cession avec plus-value (VNC = 1 180 000, prix cession = 1 250 000 -> +70 000)
        resp_ceder = self.client.post(
            f"/api/v1/comptabilite/immobilisations/{immo_id}/ceder/",
            {
                "disposalDate": today_str,
                "disposalAmountCents": 1_250_000,
                "bankAccountId": str(self.banque_a.id),
            },
            format="json",
        )
        self.assertEqual(resp_ceder.status_code, status.HTTP_200_OK, resp_ceder.data)
        self.assertEqual(resp_ceder.data["status"], "cédée")
        self.assertEqual(resp_ceder.data["disposal_amount_cents"], 1_250_000)

        # Suppression interdite après amortissement/cession
        resp_del = self.client.delete(f"/api/v1/comptabilite/immobilisations/{immo_id}/")
        self.assertEqual(resp_del.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertTrue(Immobilisation.objects.filter(pk=immo_id).exists())

        # Isolation inter-entreprise
        client_b = APIClient()
        client_b.force_authenticate(user=self.autre_user)
        client_b.credentials(HTTP_X_COMPANY_ID=str(self.ent_b.id))
        self.assertEqual(
            client_b.post(f"/api/v1/comptabilite/immobilisations/{immo_id}/amortir/", {}, format="json").status_code,
            status.HTTP_404_NOT_FOUND,
        )


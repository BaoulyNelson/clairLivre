"""Tests API banque : catégorisation, ventilation, règles automatiques, virements, dépôts, rapprochements et chèques."""
from datetime import date

from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient, APITestCase

from apps.comptabilite.models import CompteComptable, EcritureComptable
from apps.noyau.models import Entreprise, PeriodeFiscale, TauxTaxe
from apps.utilisateurs.models import MembreEntreprise, Utilisateur
from .models import (
    ChequeEmis,
    CompteBancaire,
    RapprochementBancaire,
    RegleBancaire,
    TransactionBancaire,
)


class BanqueRapprochementChequesAPITests(APITestCase):
    def setUp(self):
        self.client = APIClient()
        self.ent_a = Entreprise.objects.create(name="Banque Alpha", primary_currency="HTG")
        self.ent_b = Entreprise.objects.create(name="Banque Beta", primary_currency="USD")
        self.user_a = Utilisateur.objects.create_user(email="tresor@banque.test", full_name="Trésorier Alpha")
        self.user_b = Utilisateur.objects.create_user(email="autre@banque.test", full_name="Trésorier Beta")
        MembreEntreprise.objects.create(
            utilisateur=self.user_a, entreprise=self.ent_a, role=MembreEntreprise.Role.COMPTABLE
        )
        MembreEntreprise.objects.create(
            utilisateur=self.user_b, entreprise=self.ent_b, role=MembreEntreprise.Role.PROPRIETAIRE
        )

        annee = timezone.localdate().year
        PeriodeFiscale.objects.create(
            entreprise=self.ent_a,
            name="Exercice Ouvert",
            start_date=date(min(2025, annee), 1, 1),
            end_date=date(max(2028, annee), 12, 31),
            is_locked=False,
        )

        self.gl_banque_1 = CompteComptable.objects.create(
            entreprise=self.ent_a, code="1110", name="Banque Courante", type="actif_courant", nature="actif"
        )
        self.gl_banque_2 = CompteComptable.objects.create(
            entreprise=self.ent_a, code="1120", name="Caisse Coffre", type="actif_courant", nature="actif"
        )
        self.gl_ventes = CompteComptable.objects.create(
            entreprise=self.ent_a, code="4100", name="Ventes", type="produits", nature="produits", normal_balance="credit"
        )
        self.gl_frais = CompteComptable.objects.create(
            entreprise=self.ent_a, code="6200", name="Frais bancaires et loyer", type="charges_exploitation", nature="charges"
        )
        self.gl_fourn = CompteComptable.objects.create(
            entreprise=self.ent_a, code="2100", name="Fournisseurs", type="passif_courant", nature="passif", normal_balance="credit"
        )
        self.gl_taxe_col = CompteComptable.objects.create(
            entreprise=self.ent_a, code="2410", name="TCA collectée", type="passif_courant", nature="passif", normal_balance="credit"
        )
        self.gl_taxe_ded = CompteComptable.objects.create(
            entreprise=self.ent_a, code="1410", name="TCA déductible", type="actif_courant", nature="actif"
        )

        self.tva = TauxTaxe.objects.create(
            entreprise=self.ent_a,
            code="TCA10",
            name="TCA 10%",
            rate_percent=10,
            scope=TauxTaxe.Portee.LES_DEUX,
            category=TauxTaxe.Categorie.TVA,
            collected_account_code="2410",
            deductible_account_code="1410",
            is_active=True,
        )

        self.banque_1 = CompteBancaire.objects.create(
            entreprise=self.ent_a,
            name="Compte Principal",
            bank_name="Unibank",
            account_number_masked="****4401",
            type=CompteBancaire.TypeCompte.COURANT,
            currency="HTG",
            gl_account_id=self.gl_banque_1.id,
            opening_balance_cents=100_000,
        )
        self.banque_2 = CompteBancaire.objects.create(
            entreprise=self.ent_a,
            name="Caisse Coffre",
            bank_name="Interne",
            account_number_masked="COFFRE-1",
            type=CompteBancaire.TypeCompte.CAISSE,
            currency="HTG",
            gl_account_id=self.gl_banque_2.id,
            opening_balance_cents=50_000,
        )

        self.client.force_authenticate(user=self.user_a)
        self.client.credentials(HTTP_X_COMPANY_ID=str(self.ent_a.id))

    def test_categoriser_ventiler_exclure_et_virement(self):
        today = timezone.localdate()
        tx_in = TransactionBancaire.objects.create(
            entreprise=self.ent_a,
            bank_account=self.banque_1,
            date=today,
            description="Encaissement client studio",
            amount_cents=110_000,
            currency="HTG",
        )
        tx_split = TransactionBancaire.objects.create(
            entreprise=self.ent_a,
            bank_account=self.banque_1,
            date=today,
            description="Achat mixte bureau",
            amount_cents=-50_000,
            currency="HTG",
        )
        tx_excl = TransactionBancaire.objects.create(
            entreprise=self.ent_a,
            bank_account=self.banque_1,
            date=today,
            description="Doublon relevé",
            amount_cents=-5_000,
            currency="HTG",
        )

        # Catégoriser entrée avec taxe
        resp_cat = self.client.post(
            f"/api/v1/banque/transactions/{tx_in.id}/categoriser/",
            {"accountId": str(self.gl_ventes.id), "taxRateId": str(self.tva.id)},
            format="json",
        )
        self.assertEqual(resp_cat.status_code, status.HTTP_200_OK, resp_cat.data)
        self.assertEqual(resp_cat.data["status"], TransactionBancaire.Statut.CATEGORISEE)
        self.assertIsNotNone(resp_cat.data["journal_entry_id"])

        # Refus ventilation déséquilibrée
        resp_split_bad = self.client.post(
            f"/api/v1/banque/transactions/{tx_split.id}/ventiler/",
            {
                "splits": [
                    {"accountId": str(self.gl_frais.id), "amountCents": 30_000},
                    {"accountId": str(self.gl_frais.id), "amountCents": 10_000},
                ]
            },
            format="json",
        )
        self.assertEqual(resp_split_bad.status_code, status.HTTP_400_BAD_REQUEST)

        # Ventilation équilibrée -> 200 + écriture BQ
        resp_split_ok = self.client.post(
            f"/api/v1/banque/transactions/{tx_split.id}/ventiler/",
            {
                "splits": [
                    {"accountId": str(self.gl_frais.id), "amountCents": 30_000, "description": "Fournitures"},
                    {"accountId": str(self.gl_frais.id), "amountCents": 20_000, "description": "Frais port"},
                ]
            },
            format="json",
        )
        self.assertEqual(resp_split_ok.status_code, status.HTTP_200_OK, resp_split_ok.data)
        self.assertIsNotNone(resp_split_ok.data["journal_entry_id"])

        # Exclure
        resp_excl = self.client.post(f"/api/v1/banque/transactions/{tx_excl.id}/exclure/", {}, format="json")
        self.assertEqual(resp_excl.status_code, status.HTTP_200_OK)
        self.assertEqual(resp_excl.data["status"], TransactionBancaire.Statut.EXCLUE)

        # Virement interne
        resp_vir = self.client.post(
            "/api/v1/banque/transactions/virement/",
            {
                "fromId": str(self.banque_1.id),
                "toId": str(self.banque_2.id),
                "amountBaseCents": 25_000,
                "date": today.isoformat(),
                "memo": "Approvisionnement coffre",
            },
            format="json",
        )
        self.assertEqual(resp_vir.status_code, status.HTTP_201_CREATED, resp_vir.data)
        self.assertEqual(len(resp_vir.data["transactions"]), 2)

    def test_regles_import_rapprochement_et_cheques(self):
        today = timezone.localdate()

        # Règle auto + bascule + import
        resp_regle = self.client.post(
            "/api/v1/banque/regles/",
            {
                "name": "Frais Digicel",
                "direction": "sortie",
                "matchField": "description",
                "matchOperator": "contient",
                "matchValue": "DIGICEL",
                "assignAccountId": str(self.gl_frais.id),
                "autoApply": True,
                "isActive": True,
            },
            format="json",
        )
        self.assertEqual(resp_regle.status_code, status.HTTP_201_CREATED, resp_regle.data)
        regle_id = resp_regle.data["id"]

        resp_imp = self.client.post(
            "/api/v1/banque/transactions/importer/",
            {
                "bankAccountId": str(self.banque_1.id),
                "transactions": [
                    {
                        "date": today.isoformat(),
                        "description": "Facture DIGICEL fibre",
                        "payeeName": "Digicel",
                        "amountCents": -15_000,
                    }
                ],
            },
            format="json",
        )
        self.assertEqual(resp_imp.status_code, status.HTTP_201_CREATED, resp_imp.data)
        tx_imported = resp_imp.data["transactions"][0]
        self.assertEqual(tx_imported["status"], TransactionBancaire.Statut.CATEGORISEE)

        resp_toggle = self.client.post(f"/api/v1/banque/regles/{regle_id}/basculer/", {}, format="json")
        self.assertEqual(resp_toggle.status_code, status.HTTP_200_OK)
        self.assertFalse(resp_toggle.data["is_active"])

        # Rapprochement bancaire : ouverture = 100 000, tx = -15 000 -> solde attendu = 85 000
        resp_rec = self.client.post(
            "/api/v1/banque/rapprochements/",
            {
                "bankAccountId": str(self.banque_1.id),
                "statementDate": today.isoformat(),
                "statementEndingBalanceCents": 90_000,
                "clearedTransactionIds": [tx_imported["id"]],
            },
            format="json",
        )
        self.assertEqual(resp_rec.status_code, status.HTTP_201_CREATED, resp_rec.data)
        rec_id = resp_rec.data["id"]

        # Clôture refusée si écart != 0
        resp_cl_bad = self.client.post(
            f"/api/v1/banque/rapprochements/{rec_id}/cloturer/",
            {"clearedTransactionIds": [tx_imported["id"]]},
            format="json",
        )
        self.assertEqual(resp_cl_bad.status_code, status.HTTP_400_BAD_REQUEST)

        # Ajuster solde final relevé à 85 000 -> clôture acceptée
        self.assertEqual(
            self.client.patch(
                f"/api/v1/banque/rapprochements/{rec_id}/",
                {"statementEndingBalanceCents": 85_000},
                format="json",
            ).status_code,
            status.HTTP_200_OK,
        )
        resp_cl_ok = self.client.post(
            f"/api/v1/banque/rapprochements/{rec_id}/cloturer/",
            {"clearedTransactionIds": [tx_imported["id"]]},
            format="json",
        )
        self.assertEqual(resp_cl_ok.status_code, status.HTTP_200_OK, resp_cl_ok.data)
        self.assertEqual(resp_cl_ok.data["status"], RapprochementBancaire.Statut.CLOTURE)

        # Réouverture
        resp_reopen = self.client.post(f"/api/v1/banque/rapprochements/{rec_id}/rouvrir/", {}, format="json")
        self.assertEqual(resp_reopen.status_code, status.HTTP_200_OK, resp_reopen.data)
        self.assertEqual(resp_reopen.data["status"], RapprochementBancaire.Statut.EN_COURS)

        # Émission et annulation d'un chèque
        resp_chq = self.client.post(
            "/api/v1/banque/cheques/",
            {
                "checkNumber": "001245",
                "bankAccountId": str(self.banque_1.id),
                "date": today.isoformat(),
                "payeeName": "EdH",
                "amountCents": 12_000,
                "memo": "Électricité mensuelle",
            },
            format="json",
        )
        self.assertEqual(resp_chq.status_code, status.HTTP_201_CREATED, resp_chq.data)
        chq_id = resp_chq.data["id"]
        self.assertIsNotNone(resp_chq.data["journal_entry_id"])

        resp_chq_ann = self.client.post(f"/api/v1/banque/cheques/{chq_id}/annuler/", {}, format="json")
        self.assertEqual(resp_chq_ann.status_code, status.HTTP_200_OK, resp_chq_ann.data)
        self.assertEqual(resp_chq_ann.data["status"], ChequeEmis.Statut.ANNULE)
        self.assertTrue(
            EcritureComptable.objects.filter(entreprise=self.ent_a, source_type="extourne").exists()
        )

        # Isolation inter-entreprise
        client_b = APIClient()
        client_b.force_authenticate(user=self.user_b)
        client_b.credentials(HTTP_X_COMPANY_ID=str(self.ent_b.id))
        self.assertEqual(
            client_b.post(f"/api/v1/banque/cheques/{chq_id}/annuler/", {}, format="json").status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertTrue(RegleBancaire.objects.filter(pk=regle_id).exists())

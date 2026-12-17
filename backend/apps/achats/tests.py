"""Tests API et régressions sécurité : achats, approbations hiérarchiques, seuils et verrouillages."""
import uuid
from rest_framework import status
from rest_framework.test import APIClient, APITestCase

from apps.achats.models import DocumentAchat, Fournisseur, NoteFraisEmploye, PaiementFournisseur
from apps.banque.models import CompteBancaire
from apps.comptabilite.models import CompteComptable, EcritureComptable
from apps.noyau.models import Entreprise, EspaceSnapshot, PeriodeFiscale
from apps.paie_projets.models import Employe
from apps.utilisateurs.models import MembreEntreprise, Utilisateur


class AchatsApprobationsAPITests(APITestCase):
    def setUp(self):
        self.client = APIClient()
        self.ent_a = Entreprise.objects.create(
            name="Alpha SA",
            primary_currency="HTG",
            country_pack_code="HT_PCGH",
            expense_approval_threshold_cents=500_000,
        )
        self.ent_b = Entreprise.objects.create(
            name="Beta SA",
            primary_currency="USD",
            country_pack_code="US_GAAP",
            expense_approval_threshold_cents=100_000,
        )

        self.owner = Utilisateur.objects.create_user(email="owner@alpha.test", full_name="Owner Alpha")
        self.comptable = Utilisateur.objects.create_user(email="comptable@alpha.test", full_name="Comptable Alpha")
        self.acheteur = Utilisateur.objects.create_user(email="acheteur@alpha.test", full_name="Acheteur Alpha")
        self.lecture = Utilisateur.objects.create_user(email="lecture@alpha.test", full_name="Lecture Alpha")
        self.employe_user = Utilisateur.objects.create_user(email="employe@alpha.test", full_name="Employe Alpha")

        MembreEntreprise.objects.create(
            utilisateur=self.owner, entreprise=self.ent_a, role=MembreEntreprise.Role.PROPRIETAIRE
        )
        MembreEntreprise.objects.create(
            utilisateur=self.comptable, entreprise=self.ent_a, role=MembreEntreprise.Role.COMPTABLE
        )
        MembreEntreprise.objects.create(
            utilisateur=self.acheteur,
            entreprise=self.ent_a,
            role=MembreEntreprise.Role.GESTIONNAIRE_ACHATS,
            approval_limit_cents=200_000,
        )
        MembreEntreprise.objects.create(
            utilisateur=self.lecture, entreprise=self.ent_a, role=MembreEntreprise.Role.LECTURE_SEULE
        )
        MembreEntreprise.objects.create(
            utilisateur=self.employe_user, entreprise=self.ent_a, role=MembreEntreprise.Role.EMPLOYE
        )

        self.fourn_a = Fournisseur.objects.create(entreprise=self.ent_a, code="FRN-A1", name="Fournisseur Alpha")
        self.fourn_a2 = Fournisseur.objects.create(entreprise=self.ent_a, code="FRN-A2", name="Fournisseur Alpha 2")
        self.fourn_b = Fournisseur.objects.create(entreprise=self.ent_b, code="FRN-B1", name="Fournisseur Beta")

        self.compte_charge_a = CompteComptable.objects.create(
            entreprise=self.ent_a, code="6140", name="Fournitures", type="charge", nature="charges"
        )
        self.compte_charge_b = CompteComptable.objects.create(
            entreprise=self.ent_b, code="6140", name="Fournitures B", type="charge", nature="charges"
        )
        self.compte_banque_a = CompteComptable.objects.create(
            entreprise=self.ent_a, code="5120", name="Banque Alpha", type="actif", nature="actif"
        )
        self.compte_banque_b = CompteComptable.objects.create(
            entreprise=self.ent_b, code="5120", name="Banque Beta", type="actif", nature="actif"
        )
        self.banque_a = CompteBancaire.objects.create(
            entreprise=self.ent_a,
            name="Banque Alpha",
            bank_name="Unibank",
            account_number_masked="****1001",
            currency="HTG",
            gl_account_id=self.compte_banque_a.id,
        )
        self.banque_b = CompteBancaire.objects.create(
            entreprise=self.ent_b,
            name="Banque Beta",
            bank_name="Chase",
            account_number_masked="****2002",
            currency="USD",
            gl_account_id=self.compte_banque_b.id,
        )
        self.emp_a = Employe.objects.create(
            entreprise=self.ent_a, code="EMP-A1", first_name="Jean", last_name="Dupont", role_title="Technicien"
        )
        self.emp_b = Employe.objects.create(
            entreprise=self.ent_b, code="EMP-B1", first_name="Jane", last_name="Doe", role_title="Manager"
        )

    def _auth(self, user, company=None):
        self.client.force_authenticate(user=user)
        ent = company or self.ent_a
        self.client.credentials(HTTP_X_COMPANY_ID=str(ent.id))

    def _payload_document(self, number="FFR-001", total_cents=100_000, doc_status=None, vendor=None):
        data = {
            "type": "facture_fournisseur",
            "number": number,
            "vendor": str((vendor or self.fourn_a).id),
            "date": "2026-11-10",
            "due_date": "2026-12-10",
            "currency": "HTG",
            "exchange_rate": "1.000000",
            "subtotal_cents": total_cents,
            "tax_total_cents": 0,
            "withholding_cents": 0,
            "total_cents": total_cents,
            "lines": [
                {
                    "description": "Prestation fournisseur",
                    "quantity": "1.000",
                    "unit_price_cents": total_cents,
                    "discount_percent": "0.00",
                    "account_id": str(self.compte_charge_a.id),
                    "subtotal_cents": total_cents,
                    "tax_cents": 0,
                    "total_cents": total_cents,
                }
            ],
        }
        if doc_status is not None:
            data["status"] = doc_status
        return data

    def test_seuil_approbation_modifiable_uniquement_par_administration(self):
        url = f"/api/v1/noyau/entreprises/{self.ent_a.id}/"
        for role_user in (self.comptable, self.acheteur, self.lecture, self.employe_user):
            self._auth(role_user)
            resp = self.client.patch(url, {"expense_approval_threshold_cents": 99_999_999}, format="json")
            self.assertEqual(resp.status_code, status.HTTP_403_FORBIDDEN)

        self.ent_a.refresh_from_db()
        self.assertEqual(self.ent_a.expense_approval_threshold_cents, 500_000)

        self._auth(self.owner)
        resp_ok = self.client.patch(url, {"expense_approval_threshold_cents": 250_000}, format="json")
        self.assertEqual(resp_ok.status_code, status.HTTP_200_OK)
        self.ent_a.refresh_from_db()
        self.assertEqual(self.ent_a.expense_approval_threshold_cents, 250_000)

    def test_creation_et_patch_direct_ne_peuvent_contourner_approbation_ni_comptabilisation(self):
        self._auth(self.acheteur)

        # Création directe en statut approuvée ou payée interdite
        for statut_interdit in ("approuvée", "payée", "partiellement_payée", "annulée"):
            resp = self.client.post(
                "/api/v1/achats/documents/",
                self._payload_document(number=f"FFR-{statut_interdit}", doc_status=statut_interdit),
                format="json",
            )
            self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)

        self.assertEqual(DocumentAchat.objects.filter(entreprise=self.ent_a).count(), 0)

        # Montant au-dessus du seuil (500_000) par gestionnaire d'achats => forcé à "à_approuver"
        resp_high = self.client.post(
            "/api/v1/achats/documents/",
            self._payload_document(number="FFR-SEUIL-1", total_cents=900_000, doc_status="brouillon"),
            format="json",
        )
        self.assertEqual(resp_high.status_code, status.HTTP_201_CREATED)
        self.assertEqual(resp_high.data["status"], DocumentAchat.Statut.A_APPROUVER)
        doc_id = resp_high.data["id"]

        # PATCH direct vers approuvée ou injection de paid_cents / journal_entry_id interdits
        resp_patch_status = self.client.patch(
            f"/api/v1/achats/documents/{doc_id}/", {"status": "approuvée"}, format="json"
        )
        self.assertEqual(resp_patch_status.status_code, status.HTTP_400_BAD_REQUEST)

        resp_patch_paid = self.client.patch(
            f"/api/v1/achats/documents/{doc_id}/", {"paid_cents": 900_000}, format="json"
        )
        self.assertEqual(resp_patch_paid.status_code, status.HTTP_400_BAD_REQUEST)

        resp_patch_je = self.client.patch(
            f"/api/v1/achats/documents/{doc_id}/", {"journal_entry_id": str(uuid.uuid4())}, format="json"
        )
        self.assertEqual(resp_patch_je.status_code, status.HTTP_400_BAD_REQUEST)

    def test_api_refuse_montants_incoherents_et_date_dans_periode_verrouillee(self):
        self._auth(self.comptable)
        url = "/api/v1/achats/documents/"

        payload_quantite_nulle = self._payload_document(number="FFR-QTY-0")
        payload_quantite_nulle["lines"][0]["quantity"] = "0"
        self.assertEqual(
            self.client.post(url, payload_quantite_nulle, format="json").status_code,
            status.HTTP_400_BAD_REQUEST,
        )

        payload_total_incoherent = self._payload_document(number="FFR-TOTAL-INC")
        payload_total_incoherent["total_cents"] += 1
        self.assertEqual(
            self.client.post(url, payload_total_incoherent, format="json").status_code,
            status.HTTP_400_BAD_REQUEST,
        )
        self.assertFalse(DocumentAchat.objects.filter(entreprise=self.ent_a).exists())

        PeriodeFiscale.objects.create(
            entreprise=self.ent_a,
            name="Période verrouillée",
            start_date="2026-11-01",
            end_date="2026-11-30",
            is_locked=True,
        )
        payload_date_verrouillee = self._payload_document(number="FFR-LOCKED-DATE")
        self.assertEqual(
            self.client.post(url, payload_date_verrouillee, format="json").status_code,
            status.HTTP_400_BAD_REQUEST,
        )
        self.assertFalse(DocumentAchat.objects.filter(entreprise=self.ent_a).exists())

    def test_document_a_approuver_refuse_paiement_avant_approbation_explicite(self):
        PeriodeFiscale.objects.create(
            entreprise=self.ent_a,
            name="Exercice 2026",
            start_date="2026-01-01",
            end_date="2026-12-31",
            is_locked=False,
        )
        CompteComptable.objects.create(
            entreprise=self.ent_a,
            code="2100",
            name="Fournisseurs",
            type="passif",
            nature="passif",
        )
        self._auth(self.acheteur)
        resp_doc = self.client.post(
            "/api/v1/achats/documents/",
            self._payload_document(number="FFR-APPRO-1", total_cents=800_000),
            format="json",
        )
        self.assertEqual(resp_doc.status_code, status.HTTP_201_CREATED)
        doc_id = resp_doc.data["id"]

        # Tentative de paiement avant approbation
        resp_pay_early = self.client.post(
            "/api/v1/achats/paiements/",
            {
                "number": "PFR-EARLY-1",
                "vendor": str(self.fourn_a.id),
                "date": "2026-11-12",
                "bank_account_id": str(self.banque_a.id),
                "method": "virement",
                "currency": "HTG",
                "exchange_rate": "1.000000",
                "amount_cents": 800_000,
                "allocations": [{"documentId": doc_id, "amountCents": 800_000}],
            },
            format="json",
        )
        self.assertEqual(resp_pay_early.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(PaiementFournisseur.objects.count(), 0)
        doc = DocumentAchat.objects.get(id=doc_id)
        self.assertEqual(doc.paid_cents, 0)
        self.assertEqual(doc.status, DocumentAchat.Statut.A_APPROUVER)

        # Le gestionnaire d'achats dépasse le seuil et son plafond -> 403 sur approuver
        resp_approve_denied = self.client.post(f"/api/v1/achats/documents/{doc_id}/approuver/", {}, format="json")
        self.assertEqual(resp_approve_denied.status_code, status.HTTP_403_FORBIDDEN)

        # Lecture seule -> 403 sur approuver
        self._auth(self.lecture)
        resp_lecture_approve = self.client.post(f"/api/v1/achats/documents/{doc_id}/approuver/", {}, format="json")
        self.assertEqual(resp_lecture_approve.status_code, status.HTTP_403_FORBIDDEN)

        # Comptable approuve -> 200 puis paiement accepté -> 201
        self._auth(self.comptable)
        resp_approve_ok = self.client.post(f"/api/v1/achats/documents/{doc_id}/approuver/", {}, format="json")
        self.assertEqual(resp_approve_ok.status_code, status.HTTP_200_OK)
        self.assertEqual(resp_approve_ok.data["status"], DocumentAchat.Statut.APPROUVEE)

        resp_overpayment = self.client.post(
            "/api/v1/achats/paiements/",
            {
                "number": "PFR-OVERPAY-1",
                "vendor": str(self.fourn_a.id),
                "date": "2026-11-12",
                "bank_account_id": str(self.banque_a.id),
                "method": "virement",
                "currency": "HTG",
                "exchange_rate": "1.000000",
                "amount_cents": 800_001,
                "allocations": [{"documentId": doc_id, "amountCents": 800_001}],
            },
            format="json",
        )
        self.assertEqual(resp_overpayment.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(PaiementFournisseur.objects.count(), 0)
        doc.refresh_from_db()
        self.assertEqual(doc.paid_cents, 0)

        resp_pay_ok = self.client.post(
            "/api/v1/achats/paiements/",
            {
                "number": "PFR-OK-1",
                "vendor": str(self.fourn_a.id),
                "date": "2026-11-12",
                "bank_account_id": str(self.banque_a.id),
                "method": "virement",
                "currency": "HTG",
                "exchange_rate": "1.000000",
                "amount_cents": 800_000,
                "allocations": [{"documentId": doc_id, "amountCents": 800_000}],
            },
            format="json",
        )
        self.assertEqual(resp_pay_ok.status_code, status.HTTP_201_CREATED)
        doc.refresh_from_db()
        self.assertEqual(doc.paid_cents, 800_000)
        self.assertEqual(doc.status, DocumentAchat.Statut.PAYEE)

    def test_creation_et_comptabilisation_achat_sont_atomiques_et_projetees(self):
        self._auth(self.comptable)
        PeriodeFiscale.objects.create(
            entreprise=self.ent_a,
            name="Exercice 2026",
            start_date="2026-01-01",
            end_date="2026-12-31",
            is_locked=False,
        )
        compte_fournisseurs = CompteComptable.objects.create(
            entreprise=self.ent_a,
            code="2100",
            name="Fournisseurs",
            type="passif",
            nature="passif",
        )
        legacy_vendor_id = "vendor_legacy_qa"
        legacy_account_id = "acc_6140_legacy"
        EspaceSnapshot.objects.create(
            id=1,
            payload={
                "companies": {
                    str(self.ent_a.id): {
                        "vendors": [
                            {
                                "id": legacy_vendor_id,
                                "code": "FRN-LEGACY-QA",
                                "name": "Fournisseur hérité QA",
                                "currency": "HTG",
                                "isActive": True,
                            }
                        ],
                        "accounts": [
                            {
                                "id": legacy_account_id,
                                "code": self.compte_charge_a.code,
                                "name": self.compte_charge_a.name,
                            }
                        ],
                        "taxRates": [],
                    }
                }
            },
        )
        payload = self._payload_document(number="FFR-LEGACY-POST", total_cents=100_000)
        payload["vendor"] = legacy_vendor_id
        payload["lines"][0]["account_id"] = legacy_account_id
        payload["post_now"] = True

        response = self.client.post("/api/v1/achats/documents/", payload, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        self.assertEqual(response.data["status"], DocumentAchat.Statut.APPROUVEE)
        self.assertTrue(response.data["journal_entry_id"])
        ecriture = EcritureComptable.objects.get(source_id=response.data["id"])
        self.assertEqual(sum(ligne.debit_cents for ligne in ecriture.lines.all()), 100_000)
        self.assertEqual(sum(ligne.credit_cents for ligne in ecriture.lines.all()), 100_000)
        self.assertEqual(
            ecriture.lines.get(account=compte_fournisseurs).credit_cents,
            100_000,
        )

        espace = self.client.get("/api/v1/noyau/espace/")
        compagnie = espace.data["workspace"]["companies"][str(self.ent_a.id)]
        achat_snapshot = next(
            doc for doc in compagnie["purchaseDocuments"] if doc["id"] == response.data["id"]
        )
        ecriture_snapshot = next(
            entry for entry in compagnie["journalEntries"] if entry["id"] == str(ecriture.id)
        )
        self.assertEqual(achat_snapshot["journalEntryId"], str(ecriture.id))
        self.assertEqual(ecriture_snapshot["entryNumber"], ecriture.entry_number)

    def test_verrouillage_document_approuve_paye_et_creation_avoir_fournisseur(self):
        PeriodeFiscale.objects.create(
            entreprise=self.ent_a,
            name="Exercice 2026",
            start_date="2026-01-01",
            end_date="2026-12-31",
            is_locked=False,
        )
        CompteComptable.objects.create(
            entreprise=self.ent_a,
            code="2100",
            name="Fournisseurs",
            type="passif",
            nature="passif",
        )
        self._auth(self.comptable)
        resp_doc = self.client.post(
            "/api/v1/achats/documents/",
            self._payload_document(number="FFR-LOCK-1", total_cents=120_000),
            format="json",
        )
        self.assertEqual(resp_doc.status_code, status.HTTP_201_CREATED)
        doc_id = resp_doc.data["id"]

        self.assertEqual(
            self.client.post(f"/api/v1/achats/documents/{doc_id}/approuver/", {}, format="json").status_code,
            status.HTTP_200_OK,
        )

        # Toute modification, annulation ou suppression directe est refusée
        self.assertEqual(
            self.client.patch(f"/api/v1/achats/documents/{doc_id}/", {"notes": "modif"}, format="json").status_code,
            status.HTTP_400_BAD_REQUEST,
        )
        self.assertEqual(
            self.client.post(f"/api/v1/achats/documents/{doc_id}/annuler/", {}, format="json").status_code,
            status.HTTP_400_BAD_REQUEST,
        )
        self.assertEqual(
            self.client.delete(f"/api/v1/achats/documents/{doc_id}/").status_code,
            status.HTTP_400_BAD_REQUEST,
        )

        # Un document comptabilisé (journal_entry_id renseigné) même en brouillon reste verrouillé
        doc_posted = DocumentAchat.objects.create(
            entreprise=self.ent_a,
            type=DocumentAchat.TypeDocument.DEPENSE,
            number="DEP-POSTED-1",
            vendor=self.fourn_a,
            total_cents=50_000,
            subtotal_cents=50_000,
            status=DocumentAchat.Statut.BROUILLON,
            journal_entry_id=uuid.uuid4(),
        )
        self.assertEqual(
            self.client.patch(f"/api/v1/achats/documents/{doc_posted.id}/", {"notes": "x"}, format="json").status_code,
            status.HTTP_400_BAD_REQUEST,
        )
        self.assertEqual(
            self.client.delete(f"/api/v1/achats/documents/{doc_posted.id}/").status_code,
            status.HTTP_400_BAD_REQUEST,
        )

        # La correction passe par la création d'un avoir fournisseur
        payload_avoir = self._payload_document(number="AVF-CORR-1", total_cents=120_000)
        payload_avoir["type"] = "avoir_fournisseur"
        resp_avoir = self.client.post("/api/v1/achats/documents/", payload_avoir, format="json")
        self.assertEqual(resp_avoir.status_code, status.HTTP_201_CREATED)
        self.assertEqual(resp_avoir.data["type"], "avoir_fournisseur")

    def test_isolation_multi_entreprises_achats_et_notes_frais(self):
        self._auth(self.comptable)

        # Fournisseur d'une autre entreprise => 400
        resp_cross_vendor = self.client.post(
            "/api/v1/achats/documents/",
            self._payload_document(number="FFR-CROSS-1", vendor=self.fourn_b),
            format="json",
        )
        self.assertEqual(resp_cross_vendor.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(DocumentAchat.objects.filter(number="FFR-CROSS-1").count(), 0)

        # Paiement utilisant une banque d'une autre entreprise => 400
        resp_cross_bank = self.client.post(
            "/api/v1/achats/paiements/",
            {
                "number": "PFR-CROSS-BK",
                "vendor": str(self.fourn_a.id),
                "date": "2026-11-12",
                "bank_account_id": str(self.banque_b.id),
                "method": "virement",
                "currency": "HTG",
                "exchange_rate": "1.000000",
                "amount_cents": 10_000,
                "allocations": [],
            },
            format="json",
        )
        self.assertEqual(resp_cross_bank.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(PaiementFournisseur.objects.filter(number="PFR-CROSS-BK").count(), 0)

        # Note de frais : employé ou compte d'une autre entreprise => 400
        resp_note_cross_emp = self.client.post(
            "/api/v1/achats/notes-frais/",
            {
                "number": "NDF-CROSS-1",
                "employee_id": str(self.emp_b.id),
                "employee_name": "Jane Doe",
                "date": "2026-11-12",
                "category_account_id": str(self.compte_charge_a.id),
                "description": "Déplacement",
                "subtotal_cents": 5_000,
                "tax_cents": 0,
                "total_cents": 5_000,
            },
            format="json",
        )
        self.assertEqual(resp_note_cross_emp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(NoteFraisEmploye.objects.count(), 0)

        resp_note_cross_acc = self.client.post(
            "/api/v1/achats/notes-frais/",
            {
                "number": "NDF-CROSS-2",
                "employee_id": str(self.emp_a.id),
                "employee_name": "Jean Dupont",
                "date": "2026-11-12",
                "category_account_id": str(self.compte_charge_b.id),
                "description": "Déplacement",
                "subtotal_cents": 5_000,
                "tax_cents": 0,
                "total_cents": 5_000,
            },
            format="json",
        )
        self.assertEqual(resp_note_cross_acc.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(NoteFraisEmploye.objects.count(), 0)

    def test_cycle_complet_bc_reception_cmup_facture_grni_et_paiement(self):
        from decimal import Decimal
        from apps.achats.models import BonCommandeAchat, ReceptionMarchandise
        from apps.banque.models import TransactionBancaire
        from apps.ventes.models import MouvementStock, Produit

        PeriodeFiscale.objects.create(
            entreprise=self.ent_a,
            name="Exercice 2026",
            start_date="2026-01-01",
            end_date="2026-12-31",
            is_locked=False,
        )
        acc_stock = CompteComptable.objects.create(
            entreprise=self.ent_a, code="1300", name="Stocks", type="actif", nature="actif"
        )
        CompteComptable.objects.create(
            entreprise=self.ent_a, code="2180", name="Factures à recevoir", type="passif", nature="passif"
        )
        CompteComptable.objects.create(
            entreprise=self.ent_a, code="2100", name="Fournisseurs", type="passif", nature="passif"
        )
        produit = Produit.objects.create(
            entreprise=self.ent_a,
            sku="ART-ACH-1",
            name="Riz Premium",
            type=Produit.TypeProduit.PRODUIT,
            sale_price_cents=18_000,
            purchase_cost_cents=10_000,
            inventory_account_id=acc_stock.id,
            track_inventory=True,
            stock_qty=Decimal("5.000"),
        )
        self._auth(self.comptable)

        resp_bc = self.client.post(
            "/api/v1/achats/bons-commande/enregistrer/",
            {
                "id": "po_local_1",
                "number": "BC-2026-0100",
                "vendorId": str(self.fourn_a.id),
                "date": "2026-11-10",
                "expectedDate": "2026-11-20",
                "currency": "HTG",
                "exchangeRate": 1,
                "subtotalCents": 70_000,
                "taxTotalCents": 0,
                "totalCents": 70_000,
                "status": "brouillon",
                "lines": [
                    {
                        "productId": str(produit.id),
                        "description": produit.name,
                        "qtyOrdered": 5,
                        "qtyReceived": 0,
                        "unitCostCents": 14_000,
                        "accountId": str(acc_stock.id),
                    }
                ],
            },
            format="json",
        )
        self.assertEqual(resp_bc.status_code, status.HTTP_201_CREATED, resp_bc.data)
        po_id = resp_bc.data["id"]
        po_line_id = resp_bc.data["lines"][0]["id"]

        resp_env = self.client.post(f"/api/v1/achats/bons-commande/{po_id}/envoyer/", {}, format="json")
        self.assertEqual(resp_env.status_code, status.HTTP_200_OK, resp_env.data)

        resp_rec = self.client.post(
            "/api/v1/achats/receptions/",
            {
                "poId": po_id,
                "date": "2026-11-12",
                "receivedByLine": {po_line_id: 5},
            },
            format="json",
        )
        self.assertEqual(resp_rec.status_code, status.HTTP_201_CREATED, resp_rec.data)
        produit.refresh_from_db()
        self.assertEqual(produit.stock_qty, Decimal("10.000"))
        self.assertEqual(produit.purchase_cost_cents, 12_000)
        self.assertEqual(ReceptionMarchandise.objects.filter(entreprise=self.ent_a).count(), 1)
        self.assertEqual(MouvementStock.objects.filter(entreprise=self.ent_a, product=produit).count(), 1)

        resp_conv = self.client.post(
            f"/api/v1/achats/bons-commande/{po_id}/convertir-en-facture/",
            {"date": "2026-11-14"},
            format="json",
        )
        self.assertEqual(resp_conv.status_code, status.HTTP_201_CREATED, resp_conv.data)
        po = BonCommandeAchat.objects.get(pk=po_id)
        self.assertEqual(po.status, BonCommandeAchat.Statut.FACTURE)
        bill_id = resp_conv.data["billId"]
        bill_number = resp_conv.data["billNumber"]

        resp_pmt = self.client.post(
            "/api/v1/achats/paiements/",
            {
                "number": "PFR-2026-0100",
                "vendorId": str(self.fourn_a.id),
                "date": "2026-11-15",
                "bankAccountId": str(self.banque_a.id),
                "method": "virement",
                "currency": "HTG",
                "exchangeRate": 1,
                "amountCents": 70_000,
                "allocations": [
                    {
                        "documentId": bill_id,
                        "documentNumber": bill_number,
                        "amountCents": 70_000,
                    }
                ],
                "reference": "VIR-BC-100",
            },
            format="json",
        )
        self.assertEqual(resp_pmt.status_code, status.HTTP_201_CREATED, resp_pmt.data)
        bill = DocumentAchat.objects.get(pk=bill_id)
        self.assertEqual(bill.status, DocumentAchat.Statut.PAYEE)
        self.assertEqual(bill.paid_cents, 70_000)
        self.assertEqual(TransactionBancaire.objects.filter(entreprise=self.ent_a).count(), 1)


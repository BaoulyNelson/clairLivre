from decimal import Decimal

from rest_framework import status
from rest_framework.test import APIClient, APITestCase

from apps.banque.models import CompteBancaire, TransactionBancaire
from apps.comptabilite.models import CompteComptable, EcritureComptable
from apps.noyau.models import Entrepot, Entreprise, EspaceSnapshot, PeriodeFiscale, TauxTaxe
from apps.utilisateurs.models import MembreEntreprise, Utilisateur
from .models import Client, DocumentVente, EncaissementClient, Produit, SessionCaisse


class DocumentsVenteValidationAPITests(APITestCase):
    def setUp(self):
        self.client = APIClient()
        self.entreprise = Entreprise.objects.create(
            name="Entreprise ventes QA",
            primary_currency="HTG",
            country_pack_code="HT_PCGH",
        )
        self.user = Utilisateur.objects.create_user(
            email="owner@ventes-qa.test",
            full_name="Owner QA",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.user,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.PROPRIETAIRE,
        )
        self.customer = Client.objects.create(
            entreprise=self.entreprise,
            code="CLI-001",
            name="Client QA",
        )
        self.client.force_authenticate(user=self.user)
        self.client.credentials(HTTP_X_COMPANY_ID=str(self.entreprise.id))

    def _payload(self, number="DEV-001"):
        return {
            "type": "devis",
            "number": number,
            "customer": str(self.customer.id),
            "date": "2026-11-10",
            "due_date": "2026-12-10",
            "currency": "HTG",
            "exchange_rate": "1.000000",
            "subtotal_cents": 10_000,
            "discount_total_cents": 0,
            "tax_total_cents": 0,
            "withholding_cents": 0,
            "total_cents": 10_000,
            "lines": [
                {
                    "description": "Service QA",
                    "quantity": "1.000",
                    "unit_price_cents": 10_000,
                    "discount_percent": "0.00",
                    "subtotal_cents": 10_000,
                    "tax_cents": 0,
                    "total_cents": 10_000,
                }
            ],
        }

    def test_facture_preserve_la_designation_complete_sur_une_ligne(self):
        designation = "Désignation complète du produit " * 14
        designation += "X" * (500 - len(designation))
        self.assertEqual(len(designation), 500)
        self.assertGreater(len(designation), 255)
        payload = self._payload("FAC-DESIGNATION-LONGUE")
        payload["type"] = DocumentVente.TypeDocument.FACTURE
        payload["lines"][0]["description"] = designation

        response = self.client.post("/api/v1/ventes/documents/", payload, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        self.assertEqual(response.data["lines"][0]["description"], designation)
        document = DocumentVente.objects.get(pk=response.data["id"])
        self.assertEqual(document.lines.get().description, designation)

    def test_api_refuse_quantite_nulle_totaux_falsifies_et_statut_direct(self):
        url = "/api/v1/ventes/documents/"
        payload = self._payload("DEV-QTY-NEG")
        payload["lines"][0]["quantity"] = "-1"
        payload["lines"][0]["unit_price_cents"] = -100
        payload["lines"][0]["subtotal_cents"] = 100
        payload["subtotal_cents"] = 100
        payload["total_cents"] = 100
        self.assertEqual(self.client.post(url, payload, format="json").status_code, status.HTTP_400_BAD_REQUEST)

        payload = self._payload("DEV-QTY-0")
        payload["lines"][0]["quantity"] = "0"
        self.assertEqual(self.client.post(url, payload, format="json").status_code, status.HTTP_400_BAD_REQUEST)

        payload = self._payload("DEV-TOTAL-INC")
        payload["total_cents"] = 10_001
        self.assertEqual(self.client.post(url, payload, format="json").status_code, status.HTTP_400_BAD_REQUEST)

        payload = self._payload("DEV-PAID")
        payload["status"] = DocumentVente.Statut.PAYEE
        self.assertEqual(self.client.post(url, payload, format="json").status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(DocumentVente.objects.filter(entreprise=self.entreprise).exists())

    def test_api_refuse_document_date_en_periode_verrouillee(self):
        PeriodeFiscale.objects.create(
            entreprise=self.entreprise,
            name="Période verrouillée",
            start_date="2026-11-01",
            end_date="2026-11-30",
            is_locked=True,
        )
        response = self.client.post("/api/v1/ventes/documents/", self._payload(), format="json")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(DocumentVente.objects.filter(entreprise=self.entreprise).exists())

    def test_brouillon_facture_reste_editable_et_peut_etre_comptabilise(self):
        PeriodeFiscale.objects.create(
            entreprise=self.entreprise,
            name="Exercice ouvert",
            start_date="2026-01-01",
            end_date="2026-12-31",
            is_locked=False,
        )
        CompteComptable.objects.create(
            entreprise=self.entreprise,
            code="1200",
            name="Clients",
            type="actif",
            nature="actif",
        )
        CompteComptable.objects.create(
            entreprise=self.entreprise,
            code="4100",
            name="Ventes",
            type="produits",
            nature="produits",
            normal_balance="credit",
        )

        payload = self._payload("FAC-001")
        payload["type"] = DocumentVente.TypeDocument.FACTURE
        payload["status"] = DocumentVente.Statut.BROUILLON
        payload["lines"][0].update(
            discount_percent="10.00",
            subtotal_cents=9_000,
            total_cents=9_000,
        )
        payload["subtotal_cents"] = 9_000
        payload["discount_total_cents"] = 1_000
        payload["shipping_cents"] = 500
        payload["total_cents"] = 9_500
        response = self.client.post("/api/v1/ventes/documents/", payload, format="json")
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        document_id = response.data["id"]

        update = dict(payload)
        update["notes"] = "Conditions mises à jour"
        update["lines"] = [dict(payload["lines"][0], description="Service corrigé")]
        response = self.client.patch(
            f"/api/v1/ventes/documents/{document_id}/",
            update,
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)

        espace = self.client.get("/api/v1/noyau/espace/")
        self.assertEqual(espace.status_code, status.HTTP_200_OK, espace.data)
        document_snapshot = espace.data["workspace"]["companies"][str(self.entreprise.id)]["salesDocuments"][0]
        self.assertEqual(document_snapshot["lines"][0]["description"], "Service corrigé")

        response = self.client.post(f"/api/v1/ventes/documents/{document_id}/valider/", {}, format="json")
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.assertEqual(response.data["status"], DocumentVente.Statut.ENVOYEE)
        self.assertTrue(response.data["journal_entry_id"])
        self.assertEqual(DocumentVente.objects.filter(entreprise=self.entreprise).count(), 1)
        ecriture = EcritureComptable.objects.get(source_id=document_id)
        self.assertEqual(sum(ligne.debit_cents for ligne in ecriture.lines.all()), 9_500)
        self.assertEqual(sum(ligne.credit_cents for ligne in ecriture.lines.all()), 9_500)
        espace_apres_validation = self.client.get("/api/v1/noyau/espace/")
        projections_ecritures = espace_apres_validation.data["workspace"]["companies"][
            str(self.entreprise.id)
        ]["journalEntries"]
        projection_facture = next(
            item for item in projections_ecritures if item["id"] == str(ecriture.id)
        )
        self.assertEqual(projection_facture["entryNumber"], f"VE-{response.data['number']}")
        self.assertEqual(sum(ligne["debitCents"] for ligne in projection_facture["lines"]), 9_500)

        response = self.client.patch(
            f"/api/v1/ventes/documents/{document_id}/",
            {"status": DocumentVente.Statut.BROUILLON},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

        payload["number"] = "FAC-DRAFT-2"
        payload["status"] = DocumentVente.Statut.BROUILLON
        response = self.client.post("/api/v1/ventes/documents/", payload, format="json")
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        self.assertEqual(response.data["status"], DocumentVente.Statut.BROUILLON)
        self.assertIsNone(response.data["journal_entry_id"])
        self.assertEqual(DocumentVente.objects.filter(entreprise=self.entreprise).count(), 2)

    def test_comptabilisation_refusee_ne_la_creation_pas_en_base(self):
        payload = self._payload("FAC-SANS-COMPTES")
        payload["type"] = DocumentVente.TypeDocument.FACTURE
        payload["status"] = DocumentVente.Statut.ENVOYEE

        response = self.client.post("/api/v1/ventes/documents/", payload, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(DocumentVente.objects.filter(entreprise=self.entreprise).exists())

    def test_pos_refuse_vente_sans_ecriture_et_rollback_si_comptabilisation_impossible(self):
        produit = Produit.objects.create(
            entreprise=self.entreprise,
            sku="POS-SERVICE-QA",
            name="Service POS QA",
            type=Produit.TypeProduit.SERVICE,
            sale_price_cents=1_000,
            track_inventory=False,
        )
        session_pos = SessionCaisse.objects.create(
            entreprise=self.entreprise,
            cashier_id=str(self.user.id),
            cashier_name=self.user.full_name or self.user.email,
            currency=self.entreprise.primary_currency,
            status=SessionCaisse.Statut.OUVERTE,
        )
        payload = {
            "posTxId": "posqa0001",
            "date": "2026-11-15",
            "sessionId": str(session_pos.id),
            "customerId": str(self.customer.id),
            "customerName": self.customer.name,
            "paymentMethod": "especes",
            "amountTenderedCents": 1_000,
            "lines": [
                {
                    "productId": str(produit.id),
                    "description": produit.name,
                    "quantity": 1,
                    "unitPriceCents": 1_000,
                    "discountPercent": 0,
                }
            ],
        }

        sans_comptes = self.client.post(
            "/api/v1/ventes/pos/encaisser/",
            payload,
            format="json",
        )
        self.assertEqual(sans_comptes.status_code, status.HTTP_400_BAD_REQUEST, sans_comptes.data)
        self.assertEqual(sans_comptes.data["code"], "comptabilite_non_configuree")
        self.assertFalse(DocumentVente.objects.filter(entreprise=self.entreprise).exists())
        self.assertFalse(EcritureComptable.objects.filter(entreprise=self.entreprise).exists())

        CompteComptable.objects.create(
            entreprise=self.entreprise,
            code="1010",
            name="Caisse",
            type="banque_caisse",
            nature="actif",
        )
        CompteComptable.objects.create(
            entreprise=self.entreprise,
            code="4100",
            name="Ventes",
            type="produits",
            nature="produits",
        )
        sans_periode = self.client.post(
            "/api/v1/ventes/pos/encaisser/",
            {**payload, "posTxId": "posqa0002"},
            format="json",
        )
        self.assertEqual(sans_periode.status_code, status.HTTP_400_BAD_REQUEST, sans_periode.data)
        self.assertFalse(DocumentVente.objects.filter(entreprise=self.entreprise).exists())
        self.assertFalse(EcritureComptable.objects.filter(entreprise=self.entreprise).exists())

        PeriodeFiscale.objects.create(
            entreprise=self.entreprise,
            name="Exercice POS ouvert",
            start_date="2026-01-01",
            end_date="2026-12-31",
            is_locked=False,
        )
        avec_periode = self.client.post(
            "/api/v1/ventes/pos/encaisser/",
            {**payload, "posTxId": "posqa0003"},
            format="json",
        )
        self.assertEqual(avec_periode.status_code, status.HTTP_201_CREATED, avec_periode.data)
        document = DocumentVente.objects.get(entreprise=self.entreprise)
        self.assertIsNotNone(document.journal_entry_id)
        ecriture = EcritureComptable.objects.get(pk=document.journal_entry_id)
        self.assertEqual(sum(ligne.debit_cents for ligne in ecriture.lines.all()), document.total_cents)
        self.assertEqual(sum(ligne.credit_cents for ligne in ecriture.lines.all()), document.total_cents)

    def test_pos_refuse_et_rollback_si_le_compte_de_taxe_collectee_manque(self):
        PeriodeFiscale.objects.create(
            entreprise=self.entreprise,
            name="Exercice POS ouvert",
            start_date="2026-01-01",
            end_date="2026-12-31",
            is_locked=False,
        )
        CompteComptable.objects.create(
            entreprise=self.entreprise,
            code="1010",
            name="Caisse",
            type="banque_caisse",
            nature="actif",
        )
        CompteComptable.objects.create(
            entreprise=self.entreprise,
            code="4100",
            name="Ventes",
            type="produits",
            nature="produits",
        )
        taux = TauxTaxe.objects.create(
            entreprise=self.entreprise,
            code="TCA10",
            name="TCA 10 %",
            rate_percent=10,
            collected_account_code="2410",
            is_active=True,
        )
        produit = Produit.objects.create(
            entreprise=self.entreprise,
            sku="POS-TAX-QA",
            name="Service taxable POS QA",
            type=Produit.TypeProduit.SERVICE,
            sale_price_cents=1_000,
            tax_rate_id=taux.id,
            track_inventory=False,
        )

        session_pos = SessionCaisse.objects.create(
            entreprise=self.entreprise,
            cashier_id=str(self.user.id),
            cashier_name=self.user.full_name or self.user.email,
            currency=self.entreprise.primary_currency,
            status=SessionCaisse.Statut.OUVERTE,
        )
        response = self.client.post(
            "/api/v1/ventes/pos/encaisser/",
            {
                "posTxId": "pos-tax-missing-account",
                "date": "2026-11-15",
                "sessionId": str(session_pos.id),
                "customerId": str(self.customer.id),
                "customerName": self.customer.name,
                "paymentMethod": "especes",
                "amountTenderedCents": 1_100,
                "lines": [
                    {
                        "productId": str(produit.id),
                        "description": produit.name,
                        "quantity": 1,
                        "unitPriceCents": 1_000,
                        "discountPercent": 0,
                    }
                ],
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.data)
        self.assertEqual(response.data["code"], "compte_taxe_non_configure")
        self.assertFalse(DocumentVente.objects.filter(entreprise=self.entreprise).exists())
        self.assertFalse(EcritureComptable.objects.filter(entreprise=self.entreprise).exists())

    def test_pos_refuse_et_rollback_si_les_comptes_de_stock_manquent(self):
        PeriodeFiscale.objects.create(
            entreprise=self.entreprise,
            name="Exercice POS ouvert",
            start_date="2026-01-01",
            end_date="2026-12-31",
            is_locked=False,
        )
        CompteComptable.objects.create(
            entreprise=self.entreprise,
            code="1010",
            name="Caisse",
            type="banque_caisse",
            nature="actif",
        )
        CompteComptable.objects.create(
            entreprise=self.entreprise,
            code="4100",
            name="Ventes",
            type="produits",
            nature="produits",
        )
        produit = Produit.objects.create(
            entreprise=self.entreprise,
            sku="POS-STOCK-QA",
            name="Produit stocké POS QA",
            sale_price_cents=1_000,
            purchase_cost_cents=200,
            track_inventory=True,
            stock_qty=3,
        )

        session_pos = SessionCaisse.objects.create(
            entreprise=self.entreprise,
            cashier_id=str(self.user.id),
            cashier_name=self.user.full_name or self.user.email,
            currency=self.entreprise.primary_currency,
            status=SessionCaisse.Statut.OUVERTE,
        )
        response = self.client.post(
            "/api/v1/ventes/pos/encaisser/",
            {
                "posTxId": "pos-stock-missing-accounts",
                "date": "2026-11-15",
                "sessionId": str(session_pos.id),
                "customerId": str(self.customer.id),
                "customerName": self.customer.name,
                "paymentMethod": "especes",
                "amountTenderedCents": 1_000,
                "lines": [
                    {
                        "productId": str(produit.id),
                        "description": produit.name,
                        "quantity": 1,
                        "unitPriceCents": 1_000,
                        "discountPercent": 0,
                    }
                ],
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.data)
        self.assertEqual(response.data["code"], "comptes_stock_non_configures")
        self.assertFalse(DocumentVente.objects.filter(entreprise=self.entreprise).exists())
        self.assertFalse(EcritureComptable.objects.filter(entreprise=self.entreprise).exists())
        produit.refresh_from_db()
        self.assertEqual(str(produit.stock_qty), "3.000")

    def test_client_legacy_est_converti_en_client_sql_uuid_avant_creation_facture(self):
        legacy_id = "cust_mxawbfgd_3_k9ia"
        EspaceSnapshot.objects.create(
            id=1,
            payload={
                "companies": {
                    str(self.entreprise.id): {
                        "customers": [
                            {
                                "id": legacy_id,
                                "code": "CLI-LEGACY",
                                "name": "Client hérité",
                                "email": "client@example.test",
                                "phone": "+509 0000-0000",
                                "currency": "HTG",
                                "isActive": True,
                            }
                        ]
                    }
                }
            },
        )
        payload = self._payload("FAC-LEGACY")
        payload["type"] = DocumentVente.TypeDocument.FACTURE
        payload["customer"] = legacy_id

        response = self.client.post("/api/v1/ventes/documents/", payload, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        document = DocumentVente.objects.get(pk=response.data["id"])
        self.assertNotEqual(str(document.customer_id), legacy_id)
        self.assertEqual(document.customer.name, "Client hérité")
        self.assertEqual(Client.objects.filter(entreprise=self.entreprise, code="CLI-LEGACY").count(), 1)
        snapshot = EspaceSnapshot.objects.get(pk=1).payload
        client_snapshot = snapshot["companies"][str(self.entreprise.id)]["customers"][0]
        self.assertEqual(client_snapshot["id"], str(document.customer_id))

    def test_pos_resout_les_identifiants_herités_et_conserve_client_et_stock(self):
        PeriodeFiscale.objects.create(
            entreprise=self.entreprise,
            name="Exercice ouvert",
            start_date="2026-01-01",
            end_date="2026-12-31",
            is_locked=False,
        )
        compte_treso = CompteComptable.objects.create(
            entreprise=self.entreprise,
            code="1110",
            name="Caisse",
            type="banque_caisse",
            nature="actif",
        )
        CompteComptable.objects.create(
            entreprise=self.entreprise,
            code="4100",
            name="Ventes",
            type="produits",
            nature="produits",
        )
        CompteComptable.objects.create(
            entreprise=self.entreprise,
            code="5100",
            name="Coût des ventes",
            type="charges",
            nature="charges",
        )
        CompteComptable.objects.create(
            entreprise=self.entreprise,
            code="1300",
            name="Stocks",
            type="actif",
            nature="actif",
        )
        compte_bancaire = CompteBancaire.objects.create(
            entreprise=self.entreprise,
            name="Caisse principale",
            bank_name="Caisse",
            account_number_masked="****0001",
            type=CompteBancaire.TypeCompte.CAISSE,
            currency="HTG",
            gl_account_id=compte_treso.id,
        )
        produit = Produit.objects.create(
            entreprise=self.entreprise,
            sku="POS-LEGACY-1",
            name="Produit POS",
            sale_price_cents=1_000,
            purchase_cost_cents=200,
            track_inventory=True,
            stock_qty=10,
        )
        legacy_customer_id = "cust_legacy_qa"
        legacy_product_id = "prod_legacy_qa"
        EspaceSnapshot.objects.create(
            id=1,
            payload={
                "companies": {
                    str(self.entreprise.id): {
                        "settings": {"primaryCurrency": "HTG"},
                        "customers": [
                            {
                                "id": legacy_customer_id,
                                "code": "CLI-POS-LEGACY",
                                "name": "Client POS QA",
                                "currency": "HTG",
                                "isActive": True,
                            }
                        ],
                        "products": [
                            {
                                "id": legacy_product_id,
                                "sku": produit.sku,
                                "name": produit.name,
                                "type": Produit.TypeProduit.PRODUIT,
                                "salePriceCents": 1_000,
                                "purchaseCostCents": 200,
                                "trackInventory": True,
                                "stockQty": 10,
                                "isActive": True,
                            }
                        ],
                        "bankAccounts": [],
                        "salesDocuments": [],
                    }
                }
            },
        )

        session_pos = SessionCaisse.objects.create(
            entreprise=self.entreprise,
            cashier_id=str(self.user.id),
            cashier_name=self.user.full_name or self.user.email,
            currency=self.entreprise.primary_currency,
            status=SessionCaisse.Statut.OUVERTE,
        )
        response = self.client.post(
            "/api/v1/ventes/pos/encaisser/",
            {
                "posTxId": "pos-legacy-qa-001",
                "date": "2026-11-15",
                "sessionId": str(session_pos.id),
                "customerId": legacy_customer_id,
                "customerName": "Client POS QA",
                "paymentMethod": "especes",
                "amountTenderedCents": 2_000,
                "lines": [
                    {
                        "productId": legacy_product_id,
                        "description": "Produit POS",
                        "quantity": 2,
                        "unitPriceCents": 1_000,
                        "discountPercent": 0,
                    }
                ],
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        client_id = response.data["customerId"]
        self.assertNotEqual(client_id, legacy_customer_id)
        produit.refresh_from_db()
        self.assertEqual(str(produit.stock_qty), "8.000")

        snapshot_apres_pos = EspaceSnapshot.objects.get(pk=1).payload
        company_snapshot = snapshot_apres_pos["companies"][str(self.entreprise.id)]
        client_snapshot = next(c for c in company_snapshot["customers"] if c["name"] == "Client POS QA")
        produit_snapshot = next(p for p in company_snapshot["products"] if p["sku"] == produit.sku)
        self.assertEqual(client_snapshot["id"], client_id)
        self.assertEqual(produit_snapshot["id"], str(produit.id))
        self.assertEqual(produit_snapshot["stockQty"], 8.0)

        espace = self.client.get("/api/v1/noyau/espace/")
        recu = espace.data["workspace"]["companies"][str(self.entreprise.id)]["salesDocuments"][0]
        self.assertEqual(recu["customerId"], client_id)

    def test_encaissement_partiel_met_a_jour_facture_journal_et_banque(self):
        PeriodeFiscale.objects.create(
            entreprise=self.entreprise,
            name="Exercice ouvert",
            start_date="2026-01-01",
            end_date="2026-12-31",
            is_locked=False,
        )
        compte_treso = CompteComptable.objects.create(
            entreprise=self.entreprise,
            code="1110",
            name="Banque",
            type="banque_caisse",
            nature="actif",
        )
        CompteComptable.objects.create(
            entreprise=self.entreprise,
            code="1200",
            name="Clients",
            type="creances_clients",
            nature="actif",
        )
        CompteComptable.objects.create(
            entreprise=self.entreprise,
            code="4100",
            name="Ventes",
            type="produits",
            nature="produits",
        )
        banque = CompteBancaire.objects.create(
            entreprise=self.entreprise,
            name="Banque QA",
            bank_name="Banque QA",
            account_number_masked="****1234",
            currency="HTG",
            gl_account_id=compte_treso.id,
        )
        payload = self._payload("FAC-PARTIELLE")
        payload["type"] = DocumentVente.TypeDocument.FACTURE
        payload["status"] = DocumentVente.Statut.BROUILLON
        facture_response = self.client.post("/api/v1/ventes/documents/", payload, format="json")
        self.assertEqual(facture_response.status_code, status.HTTP_201_CREATED, facture_response.data)
        facture_id = facture_response.data["id"]
        validation = self.client.post(f"/api/v1/ventes/documents/{facture_id}/valider/", {}, format="json")
        self.assertEqual(validation.status_code, status.HTTP_200_OK, validation.data)

        paiement_response = self.client.post(
            "/api/v1/ventes/encaissements/",
            {
                "number": "ENC-2026-PARTIEL",
                "customer": str(self.customer.id),
                "date": "2026-11-15",
                "bank_account_id": str(banque.id),
                "method": "virement",
                "currency": "HTG",
                "exchange_rate": "1.000000",
                "amount_cents": 4_000,
                "is_deposit": False,
                "allocations": [
                    {
                        "documentId": facture_id,
                        "documentNumber": "FAC-PARTIELLE",
                        "amountCents": 4_000,
                    }
                ],
                "reference": "VIR-QA",
            },
            format="json",
        )

        self.assertEqual(paiement_response.status_code, status.HTTP_201_CREATED, paiement_response.data)
        facture = DocumentVente.objects.get(pk=facture_id)
        self.assertEqual(facture.paid_cents, 4_000)
        self.assertEqual(facture.status, DocumentVente.Statut.PARTIELLEMENT_PAYEE)
        ecriture = EcritureComptable.objects.get(source_id=paiement_response.data["id"])
        self.assertEqual(sum(ligne.debit_cents for ligne in ecriture.lines.all()), 4_000)
        self.assertEqual(sum(ligne.credit_cents for ligne in ecriture.lines.all()), 4_000)
        self.assertEqual(EncaissementClient.objects.count(), 1)
        self.assertEqual(TransactionBancaire.objects.count(), 1)

        espace = self.client.get("/api/v1/noyau/espace/")
        compagnie = espace.data["workspace"]["companies"][str(self.entreprise.id)]
        paiement_snapshot = compagnie["customerPayments"][0]
        self.assertEqual(paiement_snapshot["id"], paiement_response.data["id"])
        self.assertEqual(paiement_snapshot["journalEntryId"], str(ecriture.id))
        facture_snapshot = next(doc for doc in compagnie["salesDocuments"] if doc["id"] == facture_id)
        self.assertEqual(facture_snapshot["paidCents"], 4_000)

    def test_facture_legacy_produit_et_taxe_est_resolue_a_la_creation_et_a_la_mise_a_jour(self):
        PeriodeFiscale.objects.create(
            entreprise=self.entreprise,
            name="Exercice ouvert",
            start_date="2026-01-01",
            end_date="2026-12-31",
            is_locked=False,
        )
        EspaceSnapshot.objects.create(
            id=1,
            payload={
                "companies": {
                    str(self.entreprise.id): {
                        "products": [
                            {
                                "id": "prod_legacy_1",
                                "sku": "ART-101",
                                "name": "Huile QA",
                                "description": "Article hérité",
                                "type": Produit.TypeProduit.PRODUIT,
                                "category": "Général",
                                "unit": "Unité",
                                "salePriceCents": 1_500_000,
                                "purchaseCostCents": 900_000,
                                "stockQty": 2,
                                "taxRateId": "tax_tca10",
                                "trackInventory": True,
                                "isActive": True,
                            }
                        ],
                        "taxRates": [
                            {
                                "id": "tax_tca10",
                                "code": "TCA10",
                                "name": "TCA 10 %",
                                "ratePercent": 10,
                                "scope": TauxTaxe.Portee.LES_DEUX,
                                "category": TauxTaxe.Categorie.TCA,
                                "isActive": True,
                            }
                        ],
                        "accounts": [
                            {
                                "code": "1200",
                                "name": "Clients",
                                "type": "creances_clients",
                                "nature": CompteComptable.Nature.ACTIF,
                                "normalBalance": "debit",
                                "isActive": True,
                            },
                            {
                                "code": "4100",
                                "name": "Ventes de marchandises",
                                "type": "produits",
                                "nature": CompteComptable.Nature.PRODUITS,
                                "normalBalance": "credit",
                                "isActive": True,
                            },
                            {
                                "code": "2410",
                                "name": "TCA collectée",
                                "type": "dettes_fiscales_sociales",
                                "nature": CompteComptable.Nature.PASSIF,
                                "normalBalance": "credit",
                                "isActive": True,
                            },
                        ],
                    }
                }
            },
        )
        payload = self._payload("FAC-LEGACY")
        payload.update(
            {
                "type": DocumentVente.TypeDocument.FACTURE,
                "status": DocumentVente.Statut.ENVOYEE,
                "subtotal_cents": 1_500_000,
                "tax_total_cents": 150_000,
                "total_cents": 1_650_000,
            }
        )
        payload["lines"][0].update(
            {
                "product": "prod_legacy_1",
                "tax_rate_id": "tax_tca10",
                "unit_price_cents": 1_500_000,
                "subtotal_cents": 1_500_000,
                "tax_cents": 150_000,
                "total_cents": 1_650_000,
            }
        )

        response = self.client.post("/api/v1/ventes/documents/", payload, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        document_id = response.data["id"]
        document = DocumentVente.objects.get(pk=document_id)
        line = document.lines.get()
        self.assertEqual(line.product.sku, "ART-101")
        self.assertNotEqual(str(line.tax_rate_id), "tax_tca10")
        self.assertTrue(document.journal_entry_id)
        self.assertEqual(Produit.objects.filter(entreprise=self.entreprise, sku="ART-101").count(), 1)
        self.assertEqual(TauxTaxe.objects.filter(entreprise=self.entreprise, code="TCA10").count(), 1)
        self.assertEqual(CompteComptable.objects.filter(entreprise=self.entreprise).count(), 3)

        payload["number"] = "FAC-LEGACY-DRAFT"
        payload["status"] = DocumentVente.Statut.BROUILLON
        response = self.client.post("/api/v1/ventes/documents/", payload, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        brouillon = DocumentVente.objects.get(pk=response.data["id"])
        self.assertEqual(brouillon.status, DocumentVente.Statut.BROUILLON)
        self.assertIsNone(brouillon.journal_entry_id)
        self.assertEqual(DocumentVente.objects.filter(entreprise=self.entreprise).count(), 2)

        response = self.client.patch(
            f"/api/v1/ventes/documents/{brouillon.id}/",
            payload,
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        brouillon.refresh_from_db()
        self.assertNotEqual(str(brouillon.lines.get().tax_rate_id), "tax_tca10")

        response = self.client.post(
            f"/api/v1/ventes/documents/{brouillon.id}/valider/",
            {},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        brouillon.refresh_from_db()
        self.assertEqual(brouillon.status, DocumentVente.Statut.ENVOYEE)
        self.assertIsNotNone(brouillon.journal_entry_id)
        self.assertEqual(EcritureComptable.objects.filter(entreprise=self.entreprise).count(), 2)
        from .services import construire_projection_document_vente

        self.assertEqual(construire_projection_document_vente(brouillon)["lines"][0]["taxRateCode"], "TCA10")


class VentesPosStockCentraliseAPITests(APITestCase):
    def setUp(self):
        self.client = APIClient()
        self.entreprise = Entreprise.objects.create(
            name="Boutique Centralisée QA",
            primary_currency="HTG",
            country_pack_code="HT_PCGH",
        )
        self.user = Utilisateur.objects.create_user(
            email="pos-qa@ventes.test",
            full_name="Caissier QA",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.user,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.PROPRIETAIRE,
        )
        PeriodeFiscale.objects.create(
            entreprise=self.entreprise,
            name="Exercice 2026",
            start_date="2026-01-01",
            end_date="2026-12-31",
            is_locked=False,
        )
        self.client_def = Client.objects.create(
            entreprise=self.entreprise,
            code="CLI-POS",
            name="Client Comptoir QA",
            currency="HTG",
        )
        self.acc_clients = CompteComptable.objects.create(
            entreprise=self.entreprise, code="1200", name="Clients", type="actif", nature="actif"
        )
        self.acc_stock = CompteComptable.objects.create(
            entreprise=self.entreprise, code="1300", name="Stocks", type="actif", nature="actif"
        )
        self.acc_ventes = CompteComptable.objects.create(
            entreprise=self.entreprise, code="4100", name="Ventes", type="produits", nature="produits"
        )
        self.acc_cogs = CompteComptable.objects.create(
            entreprise=self.entreprise, code="5100", name="Coût des ventes", type="charge", nature="charges"
        )
        self.acc_caisse = CompteComptable.objects.create(
            entreprise=self.entreprise, code="5120", name="Caisse", type="actif", nature="actif"
        )
        self.banque = CompteBancaire.objects.create(
            entreprise=self.entreprise,
            name="Caisse Principale",
            bank_name="Caisse",
            account_number_masked="CAISSE-1",
            currency="HTG",
            gl_account_id=self.acc_caisse.id,
        )
        self.client.force_authenticate(user=self.user)
        self.client.credentials(HTTP_X_COMPANY_ID=str(self.entreprise.id))

    def test_creation_produit_accepte_une_designation_de_plus_de_180_caracteres(self):
        designation = "D" * 250

        response = self.client.post(
            "/api/v1/ventes/produits/enregistrer/",
            {"sku": "PROD-NOM-LONG", "name": designation, "type": "service"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        self.assertEqual(response.data["product"]["name"], designation)
        self.assertEqual(Produit.objects.get(pk=response.data["product"]["id"]).name, designation)

    def test_pos_encaisser_deduit_stock_sql_et_facture_annulation_restaure(self):
        from decimal import Decimal
        from .models import MouvementStock

        resp_prod = self.client.post(
            "/api/v1/ventes/produits/enregistrer/",
            {
                "id": "prod_local_qa",
                "sku": "ART-POS-1",
                "name": "Savon QA",
                "type": "produit",
                "category": "Hygiène",
                "unit": "Pièce",
                "salePriceCents": 20_000,
                "purchaseCostCents": 12_000,
                "salesAccountId": str(self.acc_ventes.id),
                "cogsAccountId": str(self.acc_cogs.id),
                "inventoryAccountId": str(self.acc_stock.id),
                "trackInventory": True,
                "stockQty": 10,
                "reorderPoint": 2,
                "isActive": True,
            },
            format="json",
        )
        self.assertEqual(resp_prod.status_code, status.HTTP_201_CREATED, resp_prod.data)
        prod_id = resp_prod.data["product"]["id"]

        session_pos = SessionCaisse.objects.create(
            entreprise=self.entreprise,
            cashier_id=str(self.user.id),
            cashier_name=self.user.full_name or self.user.email,
            currency=self.entreprise.primary_currency,
            status=SessionCaisse.Statut.OUVERTE,
        )
        resp_pos = self.client.post(
            "/api/v1/ventes/pos/encaisser/",
            {
                "posTxId": "POS_QA_00001",
                "date": "2026-11-15",
                "sessionId": str(session_pos.id),
                "paymentMethod": "especes",
                "bankAccountId": str(self.banque.id),
                "customerId": str(self.client_def.id),
                "lines": [{"productId": prod_id, "quantity": 3, "discountPercent": 0}],
            },
            format="json",
        )
        self.assertEqual(resp_pos.status_code, status.HTTP_201_CREATED, resp_pos.data)
        produit = Produit.objects.get(pk=prod_id)
        self.assertEqual(produit.stock_qty, Decimal("7.000"))
        self.assertEqual(MouvementStock.objects.filter(entreprise=self.entreprise, product=produit).count(), 1)

        resp_fac = self.client.post(
            "/api/v1/ventes/documents/",
            {
                "type": "facture",
                "number": "FAC-STK-001",
                "customer": str(self.client_def.id),
                "date": "2026-11-16",
                "due_date": "2026-12-16",
                "currency": "HTG",
                "exchange_rate": "1.000000",
                "subtotal_cents": 40_000,
                "discount_total_cents": 0,
                "tax_total_cents": 0,
                "withholding_cents": 0,
                "total_cents": 40_000,
                "status": "envoyée",
                "lines": [
                    {
                        "product": prod_id,
                        "description": "Savon QA",
                        "quantity": "2.000",
                        "unit_price_cents": 20_000,
                        "discount_percent": "0.00",
                        "account_id": str(self.acc_ventes.id),
                        "subtotal_cents": 40_000,
                        "tax_cents": 0,
                        "total_cents": 40_000,
                    }
                ],
            },
            format="json",
        )
        self.assertEqual(resp_fac.status_code, status.HTTP_201_CREATED, resp_fac.data)
        produit.refresh_from_db()
        self.assertEqual(produit.stock_qty, Decimal("5.000"))

        resp_ann = self.client.post(
            f"/api/v1/ventes/documents/{resp_fac.data['id']}/annuler/",
            {},
            format="json",
        )
        self.assertEqual(resp_ann.status_code, status.HTTP_200_OK, resp_ann.data)
        self.assertEqual(resp_ann.data["status"], DocumentVente.Statut.ANNULEE)
        produit.refresh_from_db()
        self.assertEqual(produit.stock_qty, Decimal("7.000"))
        self.assertTrue(
            EcritureComptable.objects.filter(
                entreprise=self.entreprise,
                source_type="extourne",
                source_id=str(resp_fac.data["id"]),
            ).exists()
        )


class PosVariantesCaisseRetourEtCrmTests(APITestCase):
    def setUp(self):
        from datetime import date
        from django.utils import timezone

        self.client = APIClient()
        self.entreprise = Entreprise.objects.create(
            name="Boutique Variantes & POS QA",
            primary_currency="HTG",
            country_pack_code="HT_PCGH",
        )
        self.autre_entreprise = Entreprise.objects.create(
            name="Boutique Voisine",
            primary_currency="USD",
        )
        self.user = Utilisateur.objects.create_user(
            email="caissier-var@ventes.test",
            full_name="Caissier Variantes",
        )
        self.autre_user = Utilisateur.objects.create_user(
            email="autre-caissier@ventes.test",
            full_name="Autre Caissier",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.user,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.PROPRIETAIRE,
        )
        MembreEntreprise.objects.create(
            utilisateur=self.autre_user,
            entreprise=self.autre_entreprise,
            role=MembreEntreprise.Role.PROPRIETAIRE,
        )
        annee = timezone.localdate().year
        PeriodeFiscale.objects.create(
            entreprise=self.entreprise,
            name="Exercice Ouvert QA",
            start_date=date(min(2025, annee), 1, 1),
            end_date=date(max(2028, annee), 12, 31),
            is_locked=False,
        )
        self.client_def = Client.objects.create(
            entreprise=self.entreprise,
            code="CLI-VAR",
            name="Client Variantes",
            currency="HTG",
        )
        self.acc_clients = CompteComptable.objects.create(
            entreprise=self.entreprise, code="1200", name="Clients", type="actif", nature="actif"
        )
        self.acc_stock = CompteComptable.objects.create(
            entreprise=self.entreprise, code="1300", name="Stocks", type="actif", nature="actif"
        )
        self.acc_ventes = CompteComptable.objects.create(
            entreprise=self.entreprise, code="4100", name="Ventes", type="produit", nature="produits"
        )
        self.acc_taxes = CompteComptable.objects.create(
            entreprise=self.entreprise, code="2410", name="TCA collectée", type="passif", nature="passif"
        )
        self.acc_cogs = CompteComptable.objects.create(
            entreprise=self.entreprise, code="5100", name="Coût des ventes", type="charge", nature="charges"
        )
        self.acc_caisse = CompteComptable.objects.create(
            entreprise=self.entreprise, code="1010", name="Caisse comptoir", type="actif", nature="actif"
        )
        self.acc_manquant = CompteComptable.objects.create(
            entreprise=self.entreprise, code="6780", name="Manquants de caisse", type="charge", nature="charges"
        )
        self.acc_excedent = CompteComptable.objects.create(
            entreprise=self.entreprise, code="7780", name="Excédents de caisse", type="produit", nature="produits"
        )
        self.banque_caisse = CompteBancaire.objects.create(
            entreprise=self.entreprise,
            name="Caisse Tiroir 1",
            bank_name="Caisse",
            account_number_masked="POS-1",
            type=CompteBancaire.TypeCompte.CAISSE,
            currency="HTG",
            gl_account_id=self.acc_caisse.id,
        )
        self.tva = TauxTaxe.objects.create(
            entreprise=self.entreprise,
            code="TCA10",
            name="TCA 10%",
            rate_percent=10,
            scope=TauxTaxe.Portee.VENTES,
            category=TauxTaxe.Categorie.TVA,
            collected_account_code="2410",
            is_active=True,
        )
        self.client.force_authenticate(user=self.user)
        self.client.credentials(HTTP_X_COMPANY_ID=str(self.entreprise.id))

    def test_ouverture_session_resout_entrepot_snapshot_vers_sql(self):
        from .models import SessionCaisse

        identifiant_snapshot = f"wh_{self.entreprise.id}_1"
        EspaceSnapshot.objects.create(
            id=1,
            payload={
                "companies": {
                    str(self.entreprise.id): {
                        "warehouses": []
                    }
                }
            },
        )

        response = self.client.post(
            "/api/v1/ventes/pos/sessions/ouvrir/",
            {
                "openingFloatCents": 0,
                "bankAccountId": str(self.banque_caisse.id),
                "warehouseId": identifiant_snapshot,
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        warehouse = Entrepot.objects.get(entreprise=self.entreprise, code="ENT-01")
        session = SessionCaisse.objects.get(pk=response.data["session"]["id"])
        self.assertEqual(session.warehouse_id, warehouse.id)
        self.assertEqual(response.data["session"]["warehouseId"], str(warehouse.id))
        snapshot = EspaceSnapshot.objects.get(id=1)
        warehouse_snapshot = snapshot.payload["companies"][str(self.entreprise.id)]["warehouses"][0]
        self.assertEqual(warehouse_snapshot["id"], str(warehouse.id))

    def test_variantes_session_caisse_vente_retour_partiel_et_cloture_z(self):
        from decimal import Decimal
        from django.utils import timezone
        from .models import LigneDocumentVente, SessionCaisse

        today_str = timezone.localdate().isoformat()

        # 1. Création produit avec variantes et code-barres EAN-13 valide sur une variante
        resp_prod = self.client.post(
            "/api/v1/ventes/produits/enregistrer/",
            {
                "sku": "TSHIRT-01",
                "name": "T-Shirt Coton",
                "type": "produit",
                "category": "Textile",
                "unit": "Pièce",
                "salePriceCents": 100_000,
                "purchaseCostCents": 50_000,
                "taxRateId": str(self.tva.id),
                "salesAccountId": str(self.acc_ventes.id),
                "cogsAccountId": str(self.acc_cogs.id),
                "inventoryAccountId": str(self.acc_stock.id),
                "trackInventory": True,
                "stockQty": 10,
                "variants": [
                    {
                        "id": "var_m_rouge",
                        "label": "Taille M / Rouge",
                        "sku": "TSHIRT-01-M-R",
                        "barcode": "4006381333931",
                        "barcodeType": "EAN13",
                        "salePriceCents": 120_000,
                        "purchaseCostCents": 60_000,
                        "stockQty": 6,
                        "isActive": True,
                    },
                    {
                        "id": "var_l_bleu",
                        "label": "Taille L / Bleu",
                        "sku": "TSHIRT-01-L-B",
                        "barcode": "5901234123457",
                        "barcodeType": "EAN13",
                        "salePriceCents": 130_000,
                        "purchaseCostCents": 65_000,
                        "stockQty": 4,
                        "isActive": True,
                    },
                ],
            },
            format="json",
        )
        self.assertEqual(resp_prod.status_code, status.HTTP_201_CREATED, resp_prod.data)
        prod_id = resp_prod.data["product"]["id"]

        # Lookup par code-barres de variante retourne matchedVariant
        resp_scan = self.client.get("/api/v1/ventes/produits/par-code-barre/4006381333931/")
        self.assertEqual(resp_scan.status_code, status.HTTP_200_OK, resp_scan.data)
        self.assertEqual(resp_scan.data["id"], prod_id)
        self.assertEqual(resp_scan.data["matchedVariant"]["id"], "var_m_rouge")

        # 2. Ouverture session de caisse (fond initial 50 000 cts) + refus de double ouverture
        resp_open = self.client.post(
            "/api/v1/ventes/pos/sessions/ouvrir/",
            {
                "openingFloatCents": 50_000,
                "bankAccountId": str(self.banque_caisse.id),
                "notes": "Ouverture matin",
            },
            format="json",
        )
        self.assertEqual(resp_open.status_code, status.HTTP_201_CREATED, resp_open.data)
        session_id = resp_open.data["session"]["id"]

        resp_double = self.client.post(
            "/api/v1/ventes/pos/sessions/ouvrir/",
            {"openingFloatCents": 10_000, "bankAccountId": str(self.banque_caisse.id)},
            format="json",
        )
        self.assertEqual(resp_double.status_code, status.HTTP_400_BAD_REQUEST)

        # 3. Encaissement POS espèces sur la variante M/Rouge (qté 2 -> 2 * 120 000 HT + 10% = 264 000 cts)
        resp_pos = self.client.post(
            "/api/v1/ventes/pos/encaisser/",
            {
                "posTxId": "POS_VAR_001",
                "date": today_str,
                "paymentMethod": "especes",
                "bankAccountId": str(self.banque_caisse.id),
                "sessionId": session_id,
                "customerId": str(self.client_def.id),
                "amountTenderedCents": 300_000,
                "lines": [
                    {
                        "productId": prod_id,
                        "variantId": "var_m_rouge",
                        "variantLabel": "Taille M / Rouge",
                        "quantity": 2,
                        "discountPercent": 0,
                    }
                ],
            },
            format="json",
        )
        self.assertEqual(resp_pos.status_code, status.HTTP_201_CREATED, resp_pos.data)
        self.assertEqual(resp_pos.data["totalCents"], 264_000)
        self.assertEqual(resp_pos.data["changeDueCents"], 36_000)
        doc_id = resp_pos.data["documentId"]

        produit = Produit.objects.get(pk=prod_id)
        self.assertEqual(produit.stock_qty, Decimal("8.000"))
        var_m = next(v for v in produit.variants if v["id"] == "var_m_rouge")
        self.assertEqual(Decimal(str(var_m["stockQty"])), Decimal("4"))

        session_sql = SessionCaisse.objects.get(pk=session_id)
        self.assertEqual(session_sql.cash_sales_cents, 264_000)
        self.assertEqual(session_sql.expected_cash_cents, 314_000)  # 50 000 + 264 000
        self.assertEqual(session_sql.tickets_count, 1)

        # 4. Retour partiel (1 pièce sur 2) -> remboursement 132 000 cts, stock remonte à 9 (variante à 5)
        ligne_orig = LigneDocumentVente.objects.get(document_id=doc_id)
        resp_ret_partiel = self.client.post(
            f"/api/v1/ventes/pos/tickets/{doc_id}/retour/",
            {
                "date": today_str,
                "paymentMethod": "especes",
                "bankAccountId": str(self.banque_caisse.id),
                "reason": "Taille inadaptée",
                "lines": [{"lineId": str(ligne_orig.id), "quantity": 1}],
            },
            format="json",
        )
        self.assertEqual(resp_ret_partiel.status_code, status.HTTP_201_CREATED, resp_ret_partiel.data)
        self.assertEqual(resp_ret_partiel.data["totalRefundedCents"], 132_000)
        produit.refresh_from_db()
        self.assertEqual(produit.stock_qty, Decimal("9.000"))
        var_m_apres = next(v for v in produit.variants if v["id"] == "var_m_rouge")
        self.assertEqual(Decimal(str(var_m_apres["stockQty"])), Decimal("5"))

        # Refus d'un retour supérieur à la quantité restante (2 alors qu'il ne reste que 1)
        resp_over_ret = self.client.post(
            f"/api/v1/ventes/pos/tickets/{doc_id}/retour/",
            {
                "date": today_str,
                "paymentMethod": "especes",
                "lines": [{"lineId": str(ligne_orig.id), "quantity": 2}],
            },
            format="json",
        )
        self.assertEqual(resp_over_ret.status_code, status.HTTP_400_BAD_REQUEST)

        session_sql.refresh_from_db()
        self.assertEqual(session_sql.refunds_cash_cents, 132_000)
        self.assertEqual(session_sql.expected_cash_cents, 182_000)  # 314 000 - 132 000

        # 5. Isolation inter-entreprise sur session POS
        client_autre = APIClient()
        client_autre.force_authenticate(user=self.autre_user)
        client_autre.credentials(HTTP_X_COMPANY_ID=str(self.autre_entreprise.id))
        resp_iso = client_autre.post(
            f"/api/v1/ventes/pos/sessions/{session_id}/cloturer/",
            {"countedCashCents": 182_000},
            format="json",
        )
        self.assertEqual(resp_iso.status_code, status.HTTP_404_NOT_FOUND)

        # 6. Clôture Z avec manquant de 2 000 cts (compté 180 000 vs attendu 182 000) -> écriture OD écart
        resp_close = self.client.post(
            f"/api/v1/ventes/pos/sessions/{session_id}/cloturer/",
            {"countedCashCents": 180_000, "notes": "Clôture soir"},
            format="json",
        )
        self.assertEqual(resp_close.status_code, status.HTTP_200_OK, resp_close.data)
        self.assertEqual(resp_close.data["session"]["status"], "fermee")
        self.assertEqual(resp_close.data["session"]["varianceCents"], -2_000)
        self.assertIsNotNone(resp_close.data["journalEntry"])
        self.assertEqual(
            sum(l["debitCents"] for l in resp_close.data["journalEntry"]["lines"]),
            2_000,
        )

    def test_crm_opportunite_conversion_devis_contrat_et_avis(self):
        # Création opportunité CRM -> conversion en devis -> contrat -> avis client + bascule publication
        resp_opp = self.client.post(
            "/api/v1/ventes/opportunites/",
            {
                "title": "Déploiement POS Magasin",
                "customerId": str(self.client_def.id),
                "prospectName": self.client_def.name,
                "estimatedAmountCents": 500_000,
                "currency": "HTG",
                "stage": "qualification",
            },
            format="json",
        )
        self.assertEqual(resp_opp.status_code, status.HTTP_201_CREATED, resp_opp.data)
        opp_id = resp_opp.data["id"]

        resp_conv = self.client.post(
            f"/api/v1/ventes/opportunites/{opp_id}/convertir_en_devis/",
            {},
            format="json",
        )
        self.assertEqual(resp_conv.status_code, status.HTTP_201_CREATED, resp_conv.data)
        self.assertEqual(resp_conv.data["type"], DocumentVente.TypeDocument.DEVIS)
        self.assertEqual(resp_conv.data["subtotal_cents"], 500_000)

        resp_ctr = self.client.post(
            "/api/v1/ventes/contrats/",
            {
                "title": "Maintenance annuelle POS",
                "customerId": str(self.client_def.id),
                "valueCents": 240_000,
                "billingFrequency": "mensuel",
            },
            format="json",
        )
        self.assertEqual(resp_ctr.status_code, status.HTTP_201_CREATED, resp_ctr.data)

        resp_avis = self.client.post(
            "/api/v1/ventes/avis/",
            {
                "customerId": str(self.client_def.id),
                "rating": 5,
                "comment": "Service rapide au comptoir",
                "isPublished": True,
            },
            format="json",
        )
        self.assertEqual(resp_avis.status_code, status.HTTP_201_CREATED, resp_avis.data)
        avis_id = resp_avis.data["id"]
        resp_toggle = self.client.post(
            f"/api/v1/ventes/avis/{avis_id}/basculer-publication/",
            {},
            format="json",
        )
        self.assertEqual(resp_toggle.status_code, status.HTTP_200_OK, resp_toggle.data)
        self.assertFalse(resp_toggle.data["is_published"])


class PosEnterpriseFeaturesAPITests(APITestCase):
    def setUp(self):
        from datetime import date
        from django.utils import timezone
        from apps.noyau.models import TauxChange

        self.entreprise = Entreprise.objects.create(
            name="POS Enterprise QA",
            primary_currency="HTG",
            country_pack_code="HT_PCGH",
        )
        self.owner = Utilisateur.objects.create_user(
            email="owner-pos-ent@ventes.test",
            full_name="Owner POS",
        )
        self.cashier = Utilisateur.objects.create_user(
            email="cashier-pos-ent@ventes.test",
            full_name="Caissier POS",
        )
        self.cashier2 = Utilisateur.objects.create_user(
            email="cashier2-pos-ent@ventes.test",
            full_name="Caissier 2 POS",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.owner,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.PROPRIETAIRE,
        )
        MembreEntreprise.objects.create(
            utilisateur=self.cashier,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.CAISSIER,
        )
        MembreEntreprise.objects.create(
            utilisateur=self.cashier2,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.CAISSIER,
        )
        annee = timezone.localdate().year
        PeriodeFiscale.objects.create(
            entreprise=self.entreprise,
            name="Exercice Ouvert POS",
            start_date=date(min(2025, annee), 1, 1),
            end_date=date(max(2028, annee), 12, 31),
            is_locked=False,
        )
        TauxChange.objects.create(entreprise=self.entreprise, currency="USD", rate_to_base=130)

        self.acc_clients = CompteComptable.objects.create(
            entreprise=self.entreprise, code="1200", name="Clients", type="actif", nature="actif"
        )
        self.acc_stock = CompteComptable.objects.create(
            entreprise=self.entreprise, code="1300", name="Stocks", type="actif", nature="actif"
        )
        self.acc_ventes = CompteComptable.objects.create(
            entreprise=self.entreprise, code="4100", name="Ventes", type="produit", nature="produits"
        )
        self.acc_cogs = CompteComptable.objects.create(
            entreprise=self.entreprise, code="5100", name="Coût des ventes", type="charge", nature="charges"
        )
        self.acc_caisse = CompteComptable.objects.create(
            entreprise=self.entreprise, code="1010", name="Caisse", type="actif", nature="actif"
        )
        self.banque_caisse = CompteBancaire.objects.create(
            entreprise=self.entreprise,
            name="Caisse 1",
            bank_name="Caisse",
            account_number_masked="POS-1",
            type=CompteBancaire.TypeCompte.CAISSE,
            currency="HTG",
            gl_account_id=self.acc_caisse.id,
        )
        self.produit = Produit.objects.create(
            entreprise=self.entreprise,
            sku="CAF-01",
            name="Café 500g",
            type=Produit.TypeProduit.PRODUIT,
            sale_price_cents=100_000,
            purchase_cost_cents=40_000,
            sales_account_id=self.acc_ventes.id,
            cogs_account_id=self.acc_cogs.id,
            inventory_account_id=self.acc_stock.id,
            track_inventory=True,
            stock_qty=10,
        )
        self.client_credit = Client.objects.create(
            entreprise=self.entreprise,
            code="CLI-CRED",
            name="Client Crédit Limité",
            currency="HTG",
            credit_limit_cents=150_000,
        )
        self.client_comptoir = Client.objects.create(
            entreprise=self.entreprise,
            code="CPT-POS",
            name="Client au comptoir",
            currency="HTG",
        )
        self.client_owner = APIClient()
        self.client_owner.force_authenticate(user=self.owner)
        self.client_owner.credentials(HTTP_X_COMPANY_ID=str(self.entreprise.id))

        self.client_cashier = APIClient()
        self.client_cashier.force_authenticate(user=self.cashier)
        self.client_cashier.credentials(HTTP_X_COMPANY_ID=str(self.entreprise.id))

        self.client_cashier2 = APIClient()
        self.client_cashier2.force_authenticate(user=self.cashier2)
        self.client_cashier2.credentials(HTTP_X_COMPANY_ID=str(self.entreprise.id))

    def test_pos_refuse_vente_superieure_au_stock(self):
        from django.utils import timezone

        response_open = self.client_cashier.post(
            "/api/v1/ventes/pos/sessions/ouvrir/",
            {"openingFloatCents": 0, "bankAccountId": str(self.banque_caisse.id)},
            format="json",
        )
        self.assertEqual(response_open.status_code, status.HTTP_201_CREATED, response_open.data)

        response = self.client_cashier.post(
            "/api/v1/ventes/pos/encaisser/",
            {
                "posTxId": "POS_STOCK_001",
                "date": timezone.localdate().isoformat(),
                "paymentMethod": "especes",
                "bankAccountId": str(self.banque_caisse.id),
                "sessionId": response_open.data["session"]["id"],
                "customerId": str(self.client_comptoir.id),
                "amountTenderedCents": 1_100_000,
                "lines": [
                    {
                        "productId": str(self.produit.id),
                        "quantity": 11,
                    }
                ],
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.data)
        self.assertEqual(response.data["code"], "stock_insufficient")
        self.produit.refresh_from_db()
        self.assertEqual(self.produit.stock_qty, Decimal("10.000"))
        self.assertFalse(DocumentVente.objects.filter(entreprise=self.entreprise).exists())

    def test_pos_exige_session_ouverte_du_caissier(self):
        from django.utils import timezone

        today_str = timezone.localdate().isoformat()
        # Session fermée du caissier 1
        session_fermee = SessionCaisse.objects.create(
            entreprise=self.entreprise,
            cashier_id=str(self.cashier.id),
            cashier_name=self.cashier.full_name or self.cashier.email,
            currency="HTG",
            status=SessionCaisse.Statut.FERMEE,
        )
        # Session ouverte appartenant au caissier 1
        resp_open = self.client_cashier.post(
            "/api/v1/ventes/pos/sessions/ouvrir/",
            {"openingFloatCents": 0, "bankAccountId": str(self.banque_caisse.id)},
            format="json",
        )
        self.assertEqual(resp_open.status_code, status.HTTP_201_CREATED, resp_open.data)
        s1_id = resp_open.data["session"]["id"]

        # Caissier 2 ne doit pas voir la session ouverte de Caissier 1 comme sa session courante
        resp_courante_2 = self.client_cashier2.get("/api/v1/ventes/pos/sessions/courante/")
        self.assertEqual(resp_courante_2.status_code, status.HTTP_200_OK)
        self.assertIsNone(resp_courante_2.data["session"])

        # 1. Refus sans sessionId (400), même si s1 est ouverte dans l'entreprise
        resp_sans = self.client_cashier2.post(
            "/api/v1/ventes/pos/encaisser/",
            {
                "posTxId": "POS_NO_SESSION",
                "date": today_str,
                "paymentMethod": "especes",
                "bankAccountId": str(self.banque_caisse.id),
                "customerId": str(self.client_comptoir.id),
                "amountTenderedCents": 100_000,
                "lines": [{"productId": str(self.produit.id), "quantity": 1}],
            },
            format="json",
        )
        self.assertEqual(resp_sans.status_code, status.HTTP_400_BAD_REQUEST, resp_sans.data)
        self.assertEqual(resp_sans.data.get("code"), "session_caisse_requise")

        # 2. Refus avec session fermée (400)
        resp_fermee = self.client_cashier.post(
            "/api/v1/ventes/pos/encaisser/",
            {
                "posTxId": "POS_CLOSED_SESSION",
                "date": today_str,
                "sessionId": str(session_fermee.id),
                "paymentMethod": "especes",
                "bankAccountId": str(self.banque_caisse.id),
                "customerId": str(self.client_comptoir.id),
                "amountTenderedCents": 100_000,
                "lines": [{"productId": str(self.produit.id), "quantity": 1}],
            },
            format="json",
        )
        self.assertEqual(resp_fermee.status_code, status.HTTP_400_BAD_REQUEST, resp_fermee.data)
        self.assertEqual(resp_fermee.data.get("code"), "session_caisse_fermee")

        # 3. Refus avec session ouverte d'un autre caissier (403)
        resp_autre = self.client_cashier2.post(
            "/api/v1/ventes/pos/encaisser/",
            {
                "posTxId": "POS_OTHER_CASHIER",
                "date": today_str,
                "sessionId": s1_id,
                "paymentMethod": "especes",
                "bankAccountId": str(self.banque_caisse.id),
                "customerId": str(self.client_comptoir.id),
                "amountTenderedCents": 100_000,
                "lines": [{"productId": str(self.produit.id), "quantity": 1}],
            },
            format="json",
        )
        self.assertEqual(resp_autre.status_code, status.HTTP_403_FORBIDDEN, resp_autre.data)
        self.assertEqual(resp_autre.data.get("code"), "session_caisse_autre_caissier")
        self.assertFalse(DocumentVente.objects.filter(entreprise=self.entreprise).exists())

        # 4. Autorisé sur la propre session ouverte du caissier (201)
        resp_ok = self.client_cashier.post(
            "/api/v1/ventes/pos/encaisser/",
            {
                "posTxId": "POS_OWN_SESSION_OK",
                "date": today_str,
                "sessionId": s1_id,
                "paymentMethod": "especes",
                "bankAccountId": str(self.banque_caisse.id),
                "customerId": str(self.client_comptoir.id),
                "amountTenderedCents": 100_000,
                "lines": [{"productId": str(self.produit.id), "quantity": 1}],
            },
            format="json",
        )
        self.assertEqual(resp_ok.status_code, status.HTTP_201_CREATED, resp_ok.data)

    def test_split_multi_devises_credit_plafond_promos_rbac_mouvements_et_annulation(self):
        from decimal import Decimal
        from django.utils import timezone
        from .models import SessionCaisse

        today_str = timezone.localdate().isoformat()

        # 1. RBAC : un caissier ne peut pas créer de promotion POS (403)
        resp_promo_403 = self.client_cashier.post(
            "/api/v1/ventes/pos/promotions/",
            {"code": "VIP10", "name": "VIP 10%", "type": "PERCENTAGE", "value": 10},
            format="json",
        )
        self.assertEqual(resp_promo_403.status_code, status.HTTP_403_FORBIDDEN)

        # Propriétaire crée une promo 10%
        resp_promo = self.client_owner.post(
            "/api/v1/ventes/pos/promotions/",
            {
                "code": "VIP10",
                "name": "VIP 10%",
                "type": "PERCENTAGE",
                "value": 10,
                "currency": "HTG",
                "minSubtotalCents": 50_000,
                "isActive": True,
            },
            format="json",
        )
        self.assertEqual(resp_promo.status_code, status.HTTP_201_CREATED, resp_promo.data)

        # 2. Ouverture de 2 sessions POS pour tester les transferts inter-caisses
        resp_s1 = self.client_cashier.post(
            "/api/v1/ventes/pos/sessions/ouvrir/",
            {"openingFloatCents": 20_000, "bankAccountId": str(self.banque_caisse.id)},
            format="json",
        )
        self.assertEqual(resp_s1.status_code, status.HTTP_201_CREATED, resp_s1.data)
        s1_id = resp_s1.data["session"]["id"]

        resp_s2 = self.client_cashier2.post(
            "/api/v1/ventes/pos/sessions/ouvrir/",
            {"openingFloatCents": 10_000, "bankAccountId": str(self.banque_caisse.id)},
            format="json",
        )
        self.assertEqual(resp_s2.status_code, status.HTTP_201_CREATED, resp_s2.data)
        s2_id = resp_s2.data["session"]["id"]

        # 3. Mouvements de caisse : entrée +30 000, sortie -5 000, transfert 10 000 de s1 -> s2
        self.assertEqual(
            self.client_cashier.post(
                "/api/v1/ventes/pos/mouvements/",
                {"sessionId": s1_id, "type": "entree", "amountCents": 30_000, "reason": "Apport monnaie"},
                format="json",
            ).status_code,
            status.HTTP_201_CREATED,
        )
        self.assertEqual(
            self.client_cashier.post(
                "/api/v1/ventes/pos/mouvements/",
                {"sessionId": s1_id, "type": "sortie", "amountCents": 5_000, "reason": "Dépôt coffre"},
                format="json",
            ).status_code,
            status.HTTP_201_CREATED,
        )
        resp_tr = self.client_cashier.post(
            "/api/v1/ventes/pos/mouvements/",
            {
                "sessionId": s1_id,
                "type": "transfert",
                "amountCents": 10_000,
                "reason": "Renfort caisse 2",
                "targetSessionId": s2_id,
            },
            format="json",
        )
        self.assertEqual(resp_tr.status_code, status.HTTP_201_CREATED, resp_tr.data)
        self.assertEqual(resp_tr.data["session"]["expectedCashCents"], 35_000)  # 20k + 30k - 5k - 10k
        self.assertEqual(SessionCaisse.objects.get(pk=s2_id).expected_cash_cents, 20_000)  # 10k + 10k

        # 4. RBAC modification de prix unitaire POS : 403 pour Caissier
        resp_override_403 = self.client_cashier.post(
            "/api/v1/ventes/pos/encaisser/",
            {
                "posTxId": "POS_OVR_403",
                "date": today_str,
                "paymentMethod": "especes",
                "sessionId": s1_id,
                "lines": [{"productId": str(self.produit.id), "quantity": 1, "unitPriceCents": 80_000}],
            },
            format="json",
        )
        self.assertEqual(resp_override_403.status_code, status.HTTP_403_FORBIDDEN)

        # 5. Vente fractionnée multi-devises + promo VIP10 :
        # 2 * 100 000 = 200 000 ; promo 10% = 20 000 => net = 180 000 HTG
        # Règlement : 10.00 USD (1000 cts * 130 = 130 000 HTG espèces) + 50 000 HTG crédit client
        resp_split = self.client_cashier.post(
            "/api/v1/ventes/pos/encaisser/",
            {
                "posTxId": "POS_SPLIT_FX_01",
                "date": today_str,
                "customerId": str(self.client_credit.id),
                "sessionId": s1_id,
                "promoCode": "VIP10",
                "payments": [
                    {
                        "method": "especes",
                        "channelLabel": "Espèces USD",
                        "currency": "USD",
                        "originalAmountCents": 1_000,
                    },
                    {
                        "method": "credit_client",
                        "channelLabel": "Crédit client",
                        "currency": "HTG",
                        "originalAmountCents": 50_000,
                    },
                ],
                "lines": [{"productId": str(self.produit.id), "quantity": 2, "discountPercent": 0}],
            },
            format="json",
        )
        self.assertEqual(resp_split.status_code, status.HTTP_201_CREATED, resp_split.data)
        self.assertEqual(resp_split.data["promoDiscountCents"], 20_000)
        self.assertEqual(resp_split.data["totalCents"], 180_000)
        self.assertEqual(resp_split.data["creditBalanceCents"], 50_000)
        doc_split_id = resp_split.data["documentId"]

        self.produit.refresh_from_db()
        self.assertEqual(self.produit.stock_qty, Decimal("8.000"))

        # 6. Refus crédit client pour client générique CPT-POS (400)
        resp_cpt_pos = self.client_cashier.post(
            "/api/v1/ventes/pos/encaisser/",
            {
                "posTxId": "POS_CRED_CPT",
                "date": today_str,
                "customerId": str(self.client_comptoir.id),
                "paymentMethod": "credit_client",
                "sessionId": s1_id,
                "lines": [{"productId": str(self.produit.id), "quantity": 1}],
            },
            format="json",
        )
        self.assertEqual(resp_cpt_pos.status_code, status.HTTP_400_BAD_REQUEST)

        # 7. Plafond de crédit dépassé (encours 50 000 + nouveau 110 000 = 160 000 > 150 000 -> 409)
        resp_s_owner = self.client_owner.post(
            "/api/v1/ventes/pos/sessions/ouvrir/",
            {"openingFloatCents": 0, "bankAccountId": str(self.banque_caisse.id)},
            format="json",
        )
        self.assertEqual(resp_s_owner.status_code, status.HTTP_201_CREATED, resp_s_owner.data)
        resp_over_limit = self.client_owner.post(
            "/api/v1/ventes/pos/encaisser/",
            {
                "posTxId": "POS_CRED_LIMIT",
                "date": today_str,
                "customerId": str(self.client_credit.id),
                "paymentMethod": "credit_client",
                "sessionId": resp_s_owner.data["session"]["id"],
                "lines": [
                    {"productId": str(self.produit.id), "quantity": 1, "unitPriceCents": 110_000}
                ],
            },
            format="json",
        )
        self.assertEqual(resp_over_limit.status_code, status.HTTP_409_CONFLICT, resp_over_limit.data)
        self.assertEqual(resp_over_limit.data["code"], "credit_limit_exceeded")

        # 8. Annulation directe : 403 pour Caissier, 200 pour Propriétaire + restauration stock & caisse
        resp_void_403 = self.client_cashier.post(
            f"/api/v1/ventes/pos/tickets/{doc_split_id}/annuler/",
            {"reason": "Test caissier"},
            format="json",
        )
        self.assertEqual(resp_void_403.status_code, status.HTTP_403_FORBIDDEN)

        resp_void_ok = self.client_owner.post(
            f"/api/v1/ventes/pos/tickets/{doc_split_id}/annuler/",
            {"reason": "Erreur de saisie"},
            format="json",
        )
        self.assertEqual(resp_void_ok.status_code, status.HTTP_200_OK, resp_void_ok.data)
        self.assertEqual(
            DocumentVente.objects.get(pk=doc_split_id).status,
            DocumentVente.Statut.ANNULEE,
        )
        self.produit.refresh_from_db()
        self.assertEqual(self.produit.stock_qty, Decimal("10.000"))
        # Caisse s1 revient à 35 000 (les 130 000 HTG espèces de la vente annulée sont extournés)
        self.assertEqual(SessionCaisse.objects.get(pk=s1_id).expected_cash_cents, 35_000)

    def test_promotion_suppression_transferts_et_inventaire_physique(self):
        from apps.noyau.models import Entrepot
        from apps.comptabilite.models import EcritureComptable
        from .models import Promotion, TransfertStock, CampagneInventaire

        # 1. Création + édition + suppression d'une promotion POS (interdit caissier, autorisé propriétaire)
        resp_p = self.client_owner.post(
            "/api/v1/ventes/pos/promotions/",
            {
                "code": "ETE20",
                "name": "Promo Été 20%",
                "type": "PERCENTAGE",
                "value": 20,
                "minSubtotalCents": 0,
            },
            format="json",
        )
        self.assertEqual(resp_p.status_code, status.HTTP_201_CREATED, resp_p.data)
        promo_id = resp_p.data["promotion"]["id"]

        resp_del_403 = self.client_cashier.delete(f"/api/v1/ventes/pos/promotions/{promo_id}/")
        self.assertEqual(resp_del_403.status_code, status.HTTP_403_FORBIDDEN)

        resp_del_ok = self.client_owner.delete(f"/api/v1/ventes/pos/promotions/{promo_id}/")
        self.assertEqual(resp_del_ok.status_code, status.HTTP_200_OK)
        self.assertFalse(Promotion.objects.filter(pk=promo_id).exists())

        # 2. Transfert inter-entrepôts : création en transit -> réception -> stock_by_warehouse mis à jour
        wh_src = Entrepot.objects.create(
            entreprise=self.entreprise, code="ENT-A", name="Entrepôt Principal", is_default=True
        )
        wh_dst = Entrepot.objects.create(
            entreprise=self.entreprise, code="ENT-B", name="Annexe Nord", is_default=False
        )
        CompteComptable.objects.create(
            entreprise=self.entreprise, code="6185", name="Écarts d'inventaire (-)", type="charge", nature="charges"
        )
        CompteComptable.objects.create(
            entreprise=self.entreprise, code="7180", name="Écarts d'inventaire (+)", type="produit", nature="produits"
        )

        resp_tr = self.client_owner.post(
            "/api/v1/ventes/transferts-stock/",
            {
                "sourceWarehouseId": str(wh_src.id),
                "destWarehouseId": str(wh_dst.id),
                "lines": [{"productId": str(self.produit.id), "quantity": 4}],
                "notes": "Réappro annexe",
            },
            format="json",
        )
        self.assertEqual(resp_tr.status_code, status.HTTP_201_CREATED, resp_tr.data)
        tr_id = resp_tr.data["transfer"]["id"]
        self.assertEqual(resp_tr.data["transfer"]["status"], TransfertStock.Statut.EN_TRANSIT)
        self.produit.refresh_from_db()
        self.assertEqual(float(self.produit.stock_by_warehouse[str(wh_src.id)]), 6.0)

        resp_rec = self.client_owner.post(f"/api/v1/ventes/transferts-stock/{tr_id}/recevoir/", {}, format="json")
        self.assertEqual(resp_rec.status_code, status.HTTP_200_OK, resp_rec.data)
        self.assertEqual(resp_rec.data["transfer"]["status"], TransfertStock.Statut.RECU)
        self.produit.refresh_from_db()
        self.assertEqual(float(self.produit.stock_by_warehouse[str(wh_src.id)]), 6.0)
        self.assertEqual(float(self.produit.stock_by_warehouse[str(wh_dst.id)]), 4.0)
        self.assertEqual(self.produit.stock_qty, Decimal("10.000"))

        # 3. Campagne d'inventaire physique sur ENT-A (attendu 6, compté 5 -> -1 + écriture comptable)
        resp_inv = self.client_owner.post(
            "/api/v1/ventes/inventaires-physiques/",
            {
                "warehouseId": str(wh_src.id),
                "lines": [{"productId": str(self.produit.id), "countedQty": 5}],
                "notes": "Inventaire mensuel ENT-A",
            },
            format="json",
        )
        self.assertEqual(resp_inv.status_code, status.HTTP_201_CREATED, resp_inv.data)
        inv_id = resp_inv.data["campaign"]["id"]

        resp_reconc = self.client_owner.post(
            f"/api/v1/ventes/inventaires-physiques/{inv_id}/reconcilier/",
            {},
            format="json",
        )
        self.assertEqual(resp_reconc.status_code, status.HTTP_200_OK, resp_reconc.data)
        self.assertEqual(resp_reconc.data["campaign"]["status"], CampagneInventaire.Statut.RECONCILIE)
        self.assertIsNotNone(resp_reconc.data["journalEntryId"])
        self.produit.refresh_from_db()
        self.assertEqual(float(self.produit.stock_by_warehouse[str(wh_src.id)]), 5.0)
        self.assertEqual(self.produit.stock_qty, Decimal("9.000"))
        self.assertTrue(EcritureComptable.objects.filter(pk=resp_reconc.data["journalEntryId"]).exists())





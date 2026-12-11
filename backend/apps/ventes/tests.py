from rest_framework import status
from rest_framework.test import APIClient, APITestCase

from apps.banque.models import CompteBancaire, TransactionBancaire
from apps.comptabilite.models import CompteComptable, EcritureComptable
from apps.noyau.models import Entreprise, EspaceSnapshot, PeriodeFiscale, TauxTaxe
from apps.utilisateurs.models import MembreEntreprise, Utilisateur
from .models import Client, DocumentVente, EncaissementClient, Produit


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

        response = self.client.post(
            "/api/v1/ventes/pos/encaisser/",
            {
                "posTxId": "pos-legacy-qa-001",
                "date": "2026-11-15",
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

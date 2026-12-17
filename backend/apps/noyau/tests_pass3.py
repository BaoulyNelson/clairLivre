from concurrent.futures import ThreadPoolExecutor
from django.core.management import call_command
from django.test import override_settings, TransactionTestCase
from io import StringIO
from rest_framework import status
from rest_framework.test import APIClient, APITestCase
from rest_framework_simplejwt.tokens import AccessToken, RefreshToken

from apps.noyau.models import EspaceSnapshot, Entreprise, JournalAudit, PeriodeFiscale
from apps.utilisateurs.models import MembreEntreprise, Utilisateur
from apps.ventes.models import Client, DocumentVente
from apps.comptabilite.models import CompteComptable, EcritureComptable


@override_settings(ALLOWED_HOSTS=["localhost", "127.0.0.1", "testserver"])
class SecuriteEtIntegritePasse3Tests(APITestCase):
    def setUp(self):
        self.ent_a = Entreprise.objects.create(name="QA Alpha Passe 3", primary_currency="HTG")
        self.ent_b = Entreprise.objects.create(name="QA Beta Passe 3", primary_currency="USD")

        self.owner_a = Utilisateur.objects.create_user(
            email="owner.a.pass3@qa.test", password="OwnerPass3!2026", full_name="Owner A"
        )
        self.reader_b = Utilisateur.objects.create_user(
            email="reader.b.pass3@qa.test", password="ReaderPass3!2026", full_name="Reader B"
        )
        MembreEntreprise.objects.create(
            utilisateur=self.owner_a,
            entreprise=self.ent_a,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )
        MembreEntreprise.objects.create(
            utilisateur=self.reader_b,
            entreprise=self.ent_b,
            role=MembreEntreprise.Role.LECTURE_SEULE,
            is_active=True,
        )
        EspaceSnapshot.objects.create(
            id=1,
            payload={
                "version": 3,
                "schemaVersion": 3,
                "activeCompanyId": str(self.ent_a.id),
                "companies": {
                    str(self.ent_a.id): {"settings": {"name": self.ent_a.name}, "users": [], "invitations": []},
                    str(self.ent_b.id): {"settings": {"name": self.ent_b.name}, "users": [], "invitations": []},
                },
            },
        )
        self.client_a = APIClient()
        self.client_a.force_authenticate(user=self.owner_a)
        self.headers_a = {"HTTP_X_COMPANY_ID": str(self.ent_a.id), "REMOTE_ADDR": "203.0.113.10"}

        self.client_b = APIClient()
        self.client_b.force_authenticate(user=self.reader_b)
        self.headers_b = {"HTTP_X_COMPANY_ID": str(self.ent_b.id), "REMOTE_ADDR": "203.0.113.20"}

    def test_seed_p4_and_oracle_are_replayable_and_balanced(self):
        Entreprise.objects.create(
            name="QA Alpha",
            primary_currency="HTG",
            country_pack_code="HT_PCGH",
        )
        call_command("seed_financier_pass4", verbosity=0)
        output = StringIO()
        call_command("oracle_reconciliation", entreprise="QA Alpha", stdout=output)
        text = output.getvalue()
        self.assertIn("'ledger_balanced': True", text)
        self.assertIn("'ledger_debit_cents': 1000000", text)
        self.assertIn("'ledger_credit_cents': 1000000", text)

    def test_import_snapshot_historical_invoice_dry_run_then_execute(self):
        PeriodeFiscale.objects.create(
            entreprise=self.ent_a,
            name="Exercice import QA",
            start_date=date(2026, 7, 1),
            end_date=date(2027, 6, 30),
            is_locked=False,
        )
        account_client = CompteComptable.objects.create(
            entreprise=self.ent_a,
            code="1200",
            name="Clients",
            type="actif",
            nature="actif",
            normal_balance="debit",
        )
        account_sales = CompteComptable.objects.create(
            entreprise=self.ent_a,
            code="4100",
            name="Ventes",
            type="produits",
            nature="produits",
            normal_balance="credit",
        )
        customer = Client.objects.create(
            entreprise=self.ent_a,
            code="CLI-HIST",
            name="Client historique",
        )
        snap = EspaceSnapshot.objects.get(pk=1)
        payload = snap.payload
        cid = str(self.ent_a.id)
        payload["companies"][cid]["salesDocuments"] = [
            {
                "id": "snapshot-only-historical",
                "number": "FAC-HIST-0001",
                "customerId": str(customer.id),
                "date": "2026-11-10",
                "dueDate": "2026-12-10",
                "currency": "HTG",
                "subtotalCents": 10000,
                "taxTotalCents": 1000,
                "totalCents": 11000,
                "paidCents": 5000,
                "status": "partiellement_payée",
            }
        ]
        snap.payload = payload
        snap.save(update_fields=["payload"])

        dry_output = StringIO()
        call_command("importer_snapshot_vers_sql", stdout=dry_output)
        self.assertIn("FAC-HIST-0001", dry_output.getvalue())
        self.assertFalse(DocumentVente.objects.filter(number="FAC-HIST-0001").exists())

        execute_output = StringIO()
        call_command(
            "importer_snapshot_vers_sql",
            execute=True,
            confirm_company_id=cid,
            stdout=execute_output,
        )
        document = DocumentVente.objects.filter(
            entreprise=self.ent_a,
            number="FAC-HIST-0001",
        ).first()
        self.assertIsNotNone(document)
        self.assertEqual(document.total_cents, 11000)
        self.assertEqual(document.paid_cents, 5000)
        self.assertIsNotNone(document.journal_entry_id)
        entry = EcritureComptable.objects.get(pk=document.journal_entry_id)
        from apps.comptabilite.models import LigneEcriture
        debit = sum(line.debit_cents for line in LigneEcriture.objects.filter(ecriture=entry))
        credit = sum(line.credit_cents for line in LigneEcriture.objects.filter(ecriture=entry))
        self.assertEqual(debit, 11000)
        self.assertEqual(debit, credit)

    def test_expired_access_refreshes_with_valid_refresh_token(self):
        refresh = RefreshToken.for_user(self.owner_a)
        refresh["credential_version"] = int(self.owner_a.credential_version)

        expired = AccessToken.for_user(self.owner_a)
        expired["credential_version"] = int(self.owner_a.credential_version)
        expired.set_exp(from_time=None, lifetime=None)
        expired["exp"] = 1

        expired_client = APIClient()
        expired_client.credentials(
            HTTP_AUTHORIZATION=f"Bearer {str(expired)}",
            HTTP_X_COMPANY_ID=str(self.ent_a.id),
        )
        expired_response = expired_client.get("/api/v1/noyau/espace/")
        self.assertIn(expired_response.status_code, (401, 403))

        refresh_response = APIClient().post(
            "/api/v1/auth/jeton/rafraichir/",
            {"refresh": str(refresh)},
            format="json",
        )
        self.assertEqual(refresh_response.status_code, 200)
        self.assertTrue(refresh_response.data.get("access") or refresh_response.data.get("sessionToken"))

    def test_route_matrix_401_403_404(self):
        routes = [
            "/api/v1/noyau/espace/",
            "/api/v1/comptabilite/balance-generale/",
            "/api/v1/comptabilite/vues-rapports/",
            "/api/v1/ventes/documents/",
            "/api/v1/achats/documents/",
            "/api/v1/banque/comptes/",
            "/api/v1/paie-projets/cycles-paie/",
        ]
        anonymous = APIClient()
        for route in routes:
            with self.subTest(route=route, case="anonymous"):
                self.assertEqual(anonymous.get(route).status_code, status.HTTP_401_UNAUTHORIZED)

        reader = self.client_b
        for route in routes:
            with self.subTest(route=route, case="reader"):
                read_response = reader.get(route, **self.headers_b)
                self.assertIn(
                    read_response.status_code,
                    (status.HTTP_200_OK, status.HTTP_404_NOT_FOUND),
                )
                write_response = reader.post(route, {}, format="json", **self.headers_b)
                self.assertIn(
                    write_response.status_code,
                    (
                        status.HTTP_400_BAD_REQUEST,
                        status.HTTP_403_FORBIDDEN,
                        status.HTTP_404_NOT_FOUND,
                        status.HTTP_405_METHOD_NOT_ALLOWED,
                    ),
                )

        foreign_client = Client.objects.create(
            entreprise=self.ent_a,
            code="CLI-A",
            name="Client A",
        )
        response = self.client_b.get(
            f"/api/v1/ventes/clients/{foreign_client.id}/",
            **self.headers_b,
        )
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_audit_before_after_ip_and_validated_sales_document(self):
        customer = Client.objects.create(
            entreprise=self.ent_a,
            code="CLI-AUDIT",
            name="Before Name",
        )
        response = self.client_a.patch(
            f"/api/v1/ventes/clients/{customer.id}/",
            {"name": "After Name"},
            format="json",
            **self.headers_a,
        )
        self.assertEqual(response.status_code, 200, response.data)
        audit = JournalAudit.objects.filter(
            entreprise=self.ent_a,
            entity_type="Client",
            action=JournalAudit.Action.MODIFICATION,
        ).first()
        self.assertIsNotNone(audit)
        self.assertEqual(audit.before_values_json.get("name"), "Before Name")
        self.assertEqual(audit.after_values_json.get("name"), "After Name")
        self.assertEqual(str(audit.ip_address), "203.0.113.10")

        doc = DocumentVente.objects.create(
            entreprise=self.ent_a,
            type=DocumentVente.TypeDocument.FACTURE,
            number="FAC-PASS3-0001",
            customer=customer,
            status=DocumentVente.Statut.ENVOYEE,
            total_cents=10000,
            journal_entry_id="9d6de6a1-0a4f-4c2e-ae32-f9f4c7bd2d11",
        )
        response = self.client_a.patch(
            f"/api/v1/ventes/documents/{doc.id}/",
            {"notes": "Tentative interdite"},
            format="json",
            **self.headers_a,
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        response = self.client_a.delete(
            f"/api/v1/ventes/documents/{doc.id}/",
            **self.headers_a,
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_snapshot_cannot_inject_financial_or_role_changes(self):
        snap = EspaceSnapshot.objects.get(pk=1)
        payload = snap.payload
        cid = str(self.ent_a.id)
        company = payload["companies"][cid]
        modified = {
            "workspace": {
                "activeCompanyId": str(self.ent_b.id),
                "companies": {
                    cid: {
                        **company,
                        "journalEntries": [
                            {
                                "id": "injected-imbalance",
                                "date": "2026-12-06",
                                "lines": [{"debitCents": 100, "creditCents": 0}],
                            }
                        ],
                        "salesDocuments": [
                            {
                                "id": "injected-sale",
                                "number": "FAC-FAKE",
                                "status": "payée",
                                "totalCents": -1,
                            }
                        ],
                        "users": [
                            {
                                "id": str(self.owner_a.id),
                                "email": self.owner_a.email,
                                "role": "Propriétaire",
                            }
                        ],
                    }
                },
            }
        }
        response = self.client_a.put(
            "/api/v1/noyau/espace/",
            modified,
            format="json",
            **self.headers_a,
        )
        self.assertIn(
            response.status_code,
            (status.HTTP_400_BAD_REQUEST, status.HTTP_403_FORBIDDEN),
        )
        audit = JournalAudit.objects.filter(
            entreprise=self.ent_a,
            entity_type="Snapshot financier",
        ).first()
        self.assertIsNotNone(audit)

    def test_parallel_numbers_on_mariadb_qa(self):
        from django.conf import settings
        from django.db import close_old_connections, transaction
        if settings.DATABASES["default"]["ENGINE"] != "django.db.backends.mysql":
            self.skipTest("MariaDB concurrency test is only run on a MySQL QA/test database.")

        customer = Client.objects.create(
            entreprise=self.ent_a,
            code="CLI-PARALLEL",
            name="Client parallèle",
        )

        def create_one(index):
            for attempt in range(5):
                close_old_connections()
                try:
                    with transaction.atomic():
                        from apps.ventes.services import generer_prochain_numero_document_vente
                        number = generer_prochain_numero_document_vente(
                            self.ent_a,
                            prefixe="FAC",
                            annee=2026,
                        )
                        DocumentVente.objects.create(
                            entreprise=self.ent_a,
                            type=DocumentVente.TypeDocument.DEVIS,
                            number=number,
                            customer=customer,
                            status=DocumentVente.Statut.BROUILLON,
                        )
                        return number
                except Exception:
                    if attempt == 4:
                        raise

        with ThreadPoolExecutor(max_workers=8) as pool:
            numbers = list(pool.map(create_one, range(50)))
        self.assertEqual(len(numbers), len(set(numbers)))
        sequences = sorted(int(number.rsplit("-", 1)[1]) for number in numbers)
        self.assertEqual(sequences, list(range(min(sequences), min(sequences) + 50)))

    def test_number_generation_is_unique_under_sequential_requests(self):
        from apps.ventes.services import generer_prochain_numero_document_vente

        customer = Client.objects.create(
            entreprise=self.ent_a,
            code="CLI-NUM",
            name="Client Numerotation",
        )
        numbers = []
        for _ in range(20):
            number = generer_prochain_numero_document_vente(
                self.ent_a,
                prefixe="FAC",
                annee=2026,
            )
            DocumentVente.objects.create(
                entreprise=self.ent_a,
                type=DocumentVente.TypeDocument.DEVIS,
                number=number,
                customer=customer,
                status=DocumentVente.Statut.BROUILLON,
            )
            numbers.append(number)
        self.assertEqual(len(numbers), len(set(numbers)))


class ConcurrentInvoiceSequenceTransactionTests(TransactionTestCase):
    reset_sequences = True

    def test_50_concurrent_allocations_without_duplicates_or_lock_timeout(self):
        from django.conf import settings
        from django.db import close_old_connections, transaction
        if settings.DATABASES["default"]["ENGINE"] != "django.db.backends.mysql":
            self.skipTest("Concurrent lock test requires MySQL/MariaDB.")

        entreprise = Entreprise.objects.create(name="Concurrency Invoice", primary_currency="USD")
        customer = Client.objects.create(
            entreprise=entreprise,
            code="CLI-CONCURRENT",
            name="Concurrent Customer",
        )
        from apps.ventes.models import SequenceDocument
        SequenceDocument.objects.create(
            entreprise=entreprise,
            prefix="FAC",
            year=2026,
            last_sequence=0,
        )

        def create_one(index):
            close_old_connections()
            with transaction.atomic():
                from apps.ventes.services import generer_prochain_numero_document_vente
                number = generer_prochain_numero_document_vente(
                    entreprise,
                    prefixe="FAC",
                    annee=2026,
                )
                DocumentVente.objects.create(
                    entreprise=entreprise,
                    type=DocumentVente.TypeDocument.DEVIS,
                    number=number,
                    customer=customer,
                    status=DocumentVente.Statut.BROUILLON,
                )
                return number

        with ThreadPoolExecutor(max_workers=8) as pool:
            numbers = list(pool.map(create_one, range(50)))
        self.assertEqual(len(numbers), len(set(numbers)))
        sequences = sorted(int(number.rsplit("-", 1)[1]) for number in numbers)
        self.assertEqual(sequences, list(range(1, 51)))


@override_settings(ALLOWED_HOSTS=["localhost", "127.0.0.1", "testserver"])
class TauxTaxeEnregistrementTests(APITestCase):
    def setUp(self):
        from apps.noyau.models import TauxTaxe

        self.ent_a = Entreprise.objects.create(name="QA Taxes Alpha", primary_currency="HTG")
        self.owner_a = Utilisateur.objects.create_user(
            email="owner.taxes@qa.test", password="OwnerPass3!2026", full_name="Owner Taxes"
        )
        self.reader_a = Utilisateur.objects.create_user(
            email="reader.taxes@qa.test", password="ReaderPass3!2026", full_name="Reader Taxes"
        )
        MembreEntreprise.objects.create(
            utilisateur=self.owner_a,
            entreprise=self.ent_a,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )
        MembreEntreprise.objects.create(
            utilisateur=self.reader_a,
            entreprise=self.ent_a,
            role=MembreEntreprise.Role.LECTURE_SEULE,
            is_active=True,
        )
        TauxTaxe.objects.create(
            entreprise=self.ent_a,
            code="TCA10",
            name="TCA 10 % (Standard)",
            rate_percent=10,
            scope="les_deux",
            category="tca",
            is_withholding=False,
            is_active=True,
        )
        EspaceSnapshot.objects.create(
            id=1,
            payload={
                "version": 3,
                "schemaVersion": 3,
                "activeCompanyId": str(self.ent_a.id),
                "companies": {
                    str(self.ent_a.id): {
                        "settings": {"id": str(self.ent_a.id), "name": self.ent_a.name},
                        "accounts": [
                            {"id": "acc_2410", "code": "2410", "name": "TCA collectée"},
                            {"id": "acc_1410", "code": "1410", "name": "TCA déductible"},
                        ],
                        "taxRates": [
                            {
                                "id": "tax_tca10",
                                "code": "TCA10",
                                "name": "TCA 10 % (Standard)",
                                "ratePercent": 10,
                                "scope": "les_deux",
                                "category": "tca",
                                "isCompound": False,
                                "isWithholding": False,
                                "collectedAccountId": "acc_2410",
                                "deductibleAccountId": "acc_1410",
                                "isActive": True,
                            }
                        ],
                        "auditLogs": [],
                    }
                },
            },
        )
        self.client_owner = APIClient()
        self.client_owner.force_authenticate(user=self.owner_a)
        self.client_reader = APIClient()
        self.client_reader.force_authenticate(user=self.reader_a)
        self.headers = {"HTTP_X_COMPANY_ID": str(self.ent_a.id), "REMOTE_ADDR": "203.0.113.30"}

    def test_creer_modifier_et_verifier_rbac_taux_taxe(self):
        from apps.noyau.models import TauxTaxe

        # 1. Edition d'un taux existant en conservant son ID legacy dans le snapshot + MAJ SQL
        resp_edit = self.client_owner.post(
            "/api/v1/noyau/taxes/enregistrer/",
            {
                "id": "tax_tca10",
                "code": "TCA12",
                "name": "TCA révisée 12 %",
                "ratePercent": 12,
                "scope": "ventes",
                "category": "tca",
                "isWithholding": False,
                "collectedAccountId": "acc_2410",
                "deductibleAccountId": "acc_1410",
                "isActive": False,
            },
            format="json",
            **self.headers,
        )
        self.assertEqual(resp_edit.status_code, status.HTTP_200_OK)
        self.assertEqual(resp_edit.data["taxRate"]["id"], "tax_tca10")
        self.assertEqual(resp_edit.data["taxRate"]["ratePercent"], 12)
        self.assertFalse(resp_edit.data["taxRate"]["isActive"])

        sql_tca = TauxTaxe.objects.get(entreprise=self.ent_a, code="TCA12")
        self.assertEqual(float(sql_tca.rate_percent), 12.0)
        self.assertEqual(sql_tca.scope, "ventes")
        self.assertFalse(sql_tca.is_active)

        snap = EspaceSnapshot.objects.get(pk=1)
        snap_rates = snap.payload["companies"][str(self.ent_a.id)]["taxRates"]
        self.assertEqual(len(snap_rates), 1)
        self.assertEqual(snap_rates[0]["code"], "TCA12")

        # 2. Création d'un nouveau taux personnalisé
        resp_create = self.client_owner.post(
            "/api/v1/noyau/taxes/enregistrer/",
            {
                "id": "tax_new_custom",
                "code": "TVA5",
                "name": "Taxe locale 5 %",
                "ratePercent": 5,
                "scope": "les_deux",
                "category": "taxe_vente",
                "isWithholding": False,
                "isActive": True,
            },
            format="json",
            **self.headers,
        )
        self.assertEqual(resp_create.status_code, status.HTTP_201_CREATED)
        self.assertEqual(TauxTaxe.objects.filter(entreprise=self.ent_a).count(), 2)

        # 3. Rejet de code en doublon
        resp_dup = self.client_owner.post(
            "/api/v1/noyau/taxes/enregistrer/",
            {
                "id": "tax_other_dup",
                "code": "TVA5",
                "name": "Doublon",
                "ratePercent": 5,
            },
            format="json",
            **self.headers,
        )
        self.assertEqual(resp_dup.status_code, status.HTTP_400_BAD_REQUEST)

        # 4. RBAC Lecture seule bloqué
        resp_rbac = self.client_reader.post(
            "/api/v1/noyau/taxes/enregistrer/",
            {
                "code": "LECT1",
                "name": "Interdit",
                "ratePercent": 1,
            },
            format="json",
            **self.headers,
        )
        self.assertEqual(resp_rbac.status_code, status.HTTP_403_FORBIDDEN)


@override_settings(ALLOWED_HOSTS=["localhost", "127.0.0.1", "testserver"])
class DeclarationTaxePreparationTests(APITestCase):
    def setUp(self):
        self.entreprise = Entreprise.objects.create(
            name="QA Déclarations fiscales",
            primary_currency="HTG",
        )
        self.user = Utilisateur.objects.create_user(
            email="owner.declarations@qa.test",
            full_name="Owner declarations",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.user,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )
        self.customer = Client.objects.create(
            entreprise=self.entreprise,
            code="CLI-DECL-001",
            name="Client déclarations",
        )
        self.document = DocumentVente.objects.create(
            entreprise=self.entreprise,
            customer=self.customer,
            type=DocumentVente.TypeDocument.RECU_VENTE,
            number="POS-DECL-001",
            date="2026-12-10",
            due_date="2026-12-10",
            currency="HTG",
            subtotal_cents=19_543_420,
            tax_total_cents=0,
            total_cents=19_543_420,
            status=DocumentVente.Statut.PAYEE,
        )
        EspaceSnapshot.objects.create(
            id=1,
            payload={
                "companies": {
                    str(self.entreprise.id): {
                        "settings": {"id": str(self.entreprise.id), "name": self.entreprise.name},
                        "salesDocuments": [],
                        "purchaseDocuments": [],
                    }
                }
            },
        )
        self.client_owner = APIClient()
        self.client_owner.force_authenticate(user=self.user)
        self.headers = {"HTTP_X_COMPANY_ID": str(self.entreprise.id)}
        self.payload = {
            "startDate": "2026-12-01",
            "endDate": "2026-12-31",
            "dueDate": "2027-01-15",
            "periodLabel": "Décembre 2026",
        }

    def test_preparer_meme_periode_actualise_le_brouillon_sans_doublon(self):
        from apps.noyau.models import DeclarationTaxe

        premier = self.client_owner.post(
            "/api/v1/noyau/declarations-taxes/preparer/",
            self.payload,
            format="json",
            **self.headers,
        )
        self.assertEqual(premier.status_code, status.HTTP_201_CREATED, premier.data)
        self.assertEqual(premier.data["taxable_sales_cents"], 19_543_420)

        self.document.subtotal_cents = 20_000_000
        self.document.total_cents = 20_000_000
        self.document.save(update_fields=["subtotal_cents", "total_cents"])

        second = self.client_owner.post(
            "/api/v1/noyau/declarations-taxes/preparer/",
            self.payload,
            format="json",
            **self.headers,
        )

        self.assertEqual(second.status_code, status.HTTP_200_OK, second.data)
        self.assertEqual(second.data["id"], premier.data["id"])
        self.assertEqual(DeclarationTaxe.objects.filter(entreprise=self.entreprise).count(), 1)
        self.assertEqual(second.data["taxable_sales_cents"], 20_000_000)
        audit_actualisation = JournalAudit.objects.filter(
            entreprise=self.entreprise,
            entity_type="Déclaration fiscale",
            entity_id=second.data["id"],
        ).latest("chain_index")
        self.assertEqual(audit_actualisation.action, JournalAudit.Action.MODIFICATION)
        self.assertEqual(audit_actualisation.before_values_json["taxableSalesCents"], 19_543_420)
        self.assertEqual(audit_actualisation.after_values_json["taxableSalesCents"], 20_000_000)

        declaration = DeclarationTaxe.objects.get(entreprise=self.entreprise)
        declaration.status = DeclarationTaxe.Statut.DECLAREE
        declaration.save(update_fields=["status"])
        apres_declaration = self.client_owner.post(
            "/api/v1/noyau/declarations-taxes/preparer/",
            self.payload,
            format="json",
            **self.headers,
        )
        self.assertEqual(apres_declaration.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(DeclarationTaxe.objects.filter(entreprise=self.entreprise).count(), 1)

    def test_refuser_preparation_declaration_et_paiement_si_periode_dupliquee(self):
        from apps.noyau.models import DeclarationTaxe

        declarations = [
            DeclarationTaxe.objects.create(
                entreprise=self.entreprise,
                period_label="Décembre 2026",
                start_date="2026-12-01",
                end_date="2026-12-31",
                due_date="2027-01-15",
            )
            for _ in range(2)
        ]

        preparation = self.client_owner.post(
            "/api/v1/noyau/declarations-taxes/preparer/",
            self.payload,
            format="json",
            **self.headers,
        )
        declaration = self.client_owner.post(
            f"/api/v1/noyau/declarations-taxes/{declarations[0].id}/declarer/",
            {},
            format="json",
            **self.headers,
        )
        paiement = self.client_owner.post(
            f"/api/v1/noyau/declarations-taxes/{declarations[0].id}/payer/",
            {},
            format="json",
            **self.headers,
        )

        self.assertEqual(preparation.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(declaration.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(paiement.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(DeclarationTaxe.objects.filter(entreprise=self.entreprise).count(), 2)
        self.assertFalse(DeclarationTaxe.objects.filter(entreprise=self.entreprise).exclude(status=DeclarationTaxe.Statut.PREPAREE).exists())
        self.assertFalse(DeclarationTaxe.objects.filter(entreprise=self.entreprise, journal_entry_id__isnull=False).exists())

    def test_refuser_paiement_declaration_sans_montant_positif(self):
        from apps.noyau.models import DeclarationTaxe

        declaration = DeclarationTaxe.objects.create(
            entreprise=self.entreprise,
            period_label="Décembre 2026",
            start_date="2026-12-01",
            end_date="2026-12-31",
            due_date="2027-01-15",
        )

        response = self.client_owner.post(
            f"/api/v1/noyau/declarations-taxes/{declaration.id}/payer/",
            {"date": "2026-12-17"},
            format="json",
            **self.headers,
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("Aucun montant positif", response.data["detail"])
        declaration.refresh_from_db()
        self.assertEqual(declaration.status, DeclarationTaxe.Statut.PREPAREE)
        self.assertIsNone(declaration.paid_at)
        self.assertIsNone(declaration.journal_entry_id)

    def test_paiement_impute_les_acomptes_et_regle_le_net_exact(self):
        from apps.banque.models import CompteBancaire, TransactionBancaire
        from apps.comptabilite.models import CompteComptable, EcritureComptable
        from apps.noyau.models import DeclarationTaxe, PeriodeFiscale

        PeriodeFiscale.objects.create(
            entreprise=self.entreprise,
            name="Exercice fiscal QA",
            start_date="2026-01-01",
            end_date="2026-12-31",
            is_locked=False,
        )
        specs = (
            ("1110", "Banque", "actif_courant", "actif", "debit"),
            ("1410", "TCA déductible", "actif_courant", "actif", "debit"),
            ("2410", "TCA collectée", "passif_courant", "passif", "credit"),
            ("2420", "Retenues à reverser", "passif_courant", "passif", "credit"),
        )
        comptes = {}
        for code, name, account_type, nature, normal_balance in specs:
            comptes[code] = CompteComptable.objects.create(
                entreprise=self.entreprise,
                code=code,
                name=name,
                type=account_type,
                nature=nature,
                normal_balance=normal_balance,
                currency="HTG",
            )
        banque = CompteBancaire.objects.create(
            entreprise=self.entreprise,
            name="Banque QA",
            bank_name="Banque de test",
            account_number_masked="****0001",
            currency="HTG",
            gl_account_id=comptes["1110"].id,
        )
        declaration = DeclarationTaxe.objects.create(
            entreprise=self.entreprise,
            period_label="Décembre 2026",
            start_date="2026-12-01",
            end_date="2026-12-31",
            due_date="2027-01-15",
            tca_collected_cents=120_000,
            tca_deductible_cents=30_000,
            withholding_cents=20_000,
            acomptes_verses_cents=40_000,
            net_payable_cents=80_000,
        )
        endpoint = f"/api/v1/noyau/declarations-taxes/{declaration.id}/payer/"
        payload = {"bankAccountId": str(banque.id), "date": "2026-12-17"}

        incoherent = self.client_owner.post(endpoint, payload, format="json", **self.headers)
        self.assertEqual(incoherent.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("ne correspond plus", incoherent.data["detail"])
        self.assertFalse(EcritureComptable.objects.filter(entreprise=self.entreprise).exists())
        self.assertFalse(TransactionBancaire.objects.filter(entreprise=self.entreprise).exists())

        declaration.net_payable_cents = 70_000
        declaration.save(update_fields=["net_payable_cents"])
        compte_retenue_subie = self.client_owner.post(endpoint, payload, format="json", **self.headers)
        self.assertEqual(compte_retenue_subie.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("compte 1420", compte_retenue_subie.data["detail"])
        self.assertFalse(EcritureComptable.objects.filter(entreprise=self.entreprise).exists())
        self.assertFalse(TransactionBancaire.objects.filter(entreprise=self.entreprise).exists())

        comptes["1420"] = CompteComptable.objects.create(
            entreprise=self.entreprise,
            code="1420",
            name="Retenues subies",
            type="actif_courant",
            nature="actif",
            normal_balance="debit",
            currency="HTG",
        )
        response = self.client_owner.post(endpoint, payload, format="json", **self.headers)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        ecriture = EcritureComptable.objects.get(pk=response.data["journal_entry_id"])
        lines = {
            line.account_code: (line.debit_cents, line.credit_cents)
            for line in ecriture.lines.all()
        }
        self.assertEqual(lines["2410"], (120_000, 0))
        self.assertEqual(lines["2420"], (20_000, 0))
        self.assertEqual(lines["1410"], (0, 30_000))
        self.assertEqual(lines["1420"], (0, 40_000))
        self.assertEqual(lines["1110"], (0, 70_000))
        self.assertEqual(sum(debit for debit, _ in lines.values()), 140_000)
        self.assertEqual(sum(credit for _, credit in lines.values()), 140_000)
        transaction = TransactionBancaire.objects.get(journal_entry_id=ecriture.id)
        self.assertEqual(transaction.amount_cents, -70_000)
        declaration.refresh_from_db()
        self.assertEqual(declaration.status, DeclarationTaxe.Statut.PAYEE)
from datetime import date
from concurrent.futures import ThreadPoolExecutor


"""Tests API et régressions : isolation multi-entreprises, intégrité paie et facturation projets."""
from decimal import Decimal
from datetime import date
import uuid
from rest_framework import status
from rest_framework.test import APIClient, APITestCase

from apps.banque.models import CompteBancaire
from apps.comptabilite.models import CompteComptable
from apps.noyau.models import EspaceSnapshot, Entreprise, JournalAudit, PeriodeFiscale
from apps.paie_projets.models import BulletinPaie, CyclePaie, DemandeConge, Employe, Projet, SaisieTemps, TacheProjet
from apps.paie_projets.services_paie import calculer_montants_bulletin_paie
from apps.utilisateurs.models import MembreEntreprise, Utilisateur
from apps.ventes.models import Client, DocumentVente


class PaieProjetsIntegriteAPITests(APITestCase):
    def setUp(self):
        self.client = APIClient()
        self.ent_a = Entreprise.objects.create(
            name="Studio Alpha",
            primary_currency="HTG",
            country_pack_code="HT_PCGH",
            invoice_prefix="FAC",
        )
        self.ent_b = Entreprise.objects.create(
            name="Studio Beta",
            primary_currency="USD",
            country_pack_code="US_GAAP",
            invoice_prefix="INV",
        )

        self.comptable = Utilisateur.objects.create_user(email="compta@alpha.test", full_name="Compta Alpha")
        self.employe_user = Utilisateur.objects.create_user(email="emp@alpha.test", full_name="Employe Alpha")
        MembreEntreprise.objects.create(
            utilisateur=self.comptable, entreprise=self.ent_a, role=MembreEntreprise.Role.COMPTABLE
        )
        MembreEntreprise.objects.create(
            utilisateur=self.employe_user, entreprise=self.ent_a, role=MembreEntreprise.Role.EMPLOYE
        )

        self.emp_a = Employe.objects.create(
            entreprise=self.ent_a,
            code="EMP-01",
            first_name="Marc",
            last_name="Jean",
            role_title="Développeur",
            base_salary_cents=3_000_000,
            transport_allowance_cents=500_000,
        )
        self.emp_b = Employe.objects.create(
            entreprise=self.ent_b,
            code="EMP-B1",
            first_name="Bob",
            last_name="Smith",
            role_title="Designer",
            base_salary_cents=400_000,
            transport_allowance_cents=0,
        )

        self.client_a = Client.objects.create(
            entreprise=self.ent_a, code="CLI-A1", name="Client Alpha", currency="HTG"
        )
        self.client_b = Client.objects.create(
            entreprise=self.ent_b, code="CLI-B1", name="Client Beta", currency="USD"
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
            bank_name="Sogebank",
            account_number_masked="****1111",
            currency="HTG",
            gl_account_id=self.compte_banque_a.id,
        )
        self.banque_b = CompteBancaire.objects.create(
            entreprise=self.ent_b,
            name="Banque Beta",
            bank_name="Chase",
            account_number_masked="****2222",
            currency="USD",
            gl_account_id=self.compte_banque_b.id,
        )

        self.projet_a = Projet.objects.create(
            entreprise=self.ent_a,
            code="PRJ-A1",
            name="Refonte ERP",
            customer_id=self.client_a.id,
            hourly_rate_cents=3333,
        )
        self.tache_a = TacheProjet.objects.create(project=self.projet_a, title="Développement API")

        self.projet_b = Projet.objects.create(
            entreprise=self.ent_b,
            code="PRJ-B1",
            name="Audit Beta",
            customer_id=self.client_b.id,
            hourly_rate_cents=10_000,
        )
        self.tache_b = TacheProjet.objects.create(project=self.projet_b, title="Tâche Beta")

    def _auth(self, user=None):
        self.client.force_authenticate(user=user or self.comptable)
        self.client.credentials(HTTP_X_COMPANY_ID=str(self.ent_a.id))

    def _creer_snapshot_paie(self):
        EspaceSnapshot.objects.create(
            id=1,
            payload={
                "companies": {
                    str(self.ent_a.id): {
                        "employees": [
                            {
                                "id": "emp-snapshot-1",
                                "firstName": "Marie",
                                "lastName": "Jean",
                                "baseSalaryCents": 3_000_000,
                                "transportAllowanceCents": 500_000,
                                "isActive": True,
                            }
                        ],
                        "accounts": [
                            {"id": "a6410", "code": "6410", "name": "Salaires", "currency": "HTG"},
                            {"id": "a6420", "code": "6420", "name": "Charges patronales", "currency": "HTG"},
                            {"id": "a2310", "code": "2310", "name": "Salaires à payer", "currency": "HTG"},
                            {"id": "a2430", "code": "2430", "name": "Impôt à payer", "currency": "HTG"},
                            {"id": "a2440", "code": "2440", "name": "Cotisations à payer", "currency": "HTG"},
                        ],
                        "bankAccounts": [],
                        "fiscalPeriods": [
                            {"startDate": "2026-01-01", "endDate": "2026-12-31", "isLocked": False}
                        ],
                        "payRuns": [],
                        "journalEntries": [],
                    }
                }
            },
        )

    def _creer_donnees_paie_sql(self):
        PeriodeFiscale.objects.create(
            entreprise=self.ent_a,
            name="Exercice 2026",
            start_date=date(2026, 1, 1),
            end_date=date(2026, 12, 31),
        )
        for code, name, nature, account_type in (
            ("6410", "Salaires SQL", "charges", "charge"),
            ("6420", "Charges patronales SQL", "charges", "charge"),
            ("2310", "Salaires à payer SQL", "passif", "passif"),
            ("2430", "Impôt à payer SQL", "passif", "passif"),
            ("2440", "Cotisations à payer SQL", "passif", "passif"),
        ):
            CompteComptable.objects.create(
                entreprise=self.ent_a,
                code=code,
                name=name,
                type=account_type,
                nature=nature,
                currency="HTG",
            )

    def test_executer_cycle_snapshot_calcule_et_persiste_l_ecriture_equilibree(self):
        self._creer_donnees_paie_sql()
        self._creer_snapshot_paie()
        snapshot = EspaceSnapshot.objects.get(pk=1)
        company = snapshot.payload["companies"][str(self.ent_a.id)]
        company["fiscalPeriods"][0]["isLocked"] = True
        company["payRuns"] = [
            {"periodLabel": "Novembre 2026", "payDate": "2026-11-30"}
        ]
        company["journalEntries"] = [{"chainIndex": 12, "hash": "stale"}]
        snapshot.payload["companies"][str(self.ent_a.id)] = company
        snapshot.save(update_fields=["payload", "updated_at"])
        self._auth()

        response = self.client.post(
            "/api/v1/paie-projets/cycles-paie/executer-snapshot/",
            {
                "periodLabel": "Novembre 2026",
                "payDate": "2026-11-30",
                "payImmediately": False,
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        pay_run = response.data["payRun"]
        entry = response.data["journalEntry"]
        self.assertEqual(pay_run["payslips"][0]["employeeName"], "Marc Jean")
        self.assertEqual(pay_run["status"], "validé")
        self.assertEqual(len(pay_run["payslips"]), 1)
        self.assertEqual(entry["sourceId"], pay_run["id"])
        self.assertEqual(entry["chainIndex"], 0)
        self.assertEqual(entry["entryNumber"], "PA-2026-0001")
        self.assertIn("Salaires SQL", [line["accountName"] for line in entry["lines"]])
        self.assertEqual(
            sum(line["debitCents"] for line in entry["lines"]),
            sum(line["creditCents"] for line in entry["lines"]),
        )
        self.assertTrue(CyclePaie.objects.filter(pk=pay_run["id"], entreprise=self.ent_a).exists())
        snapshot = EspaceSnapshot.objects.get(pk=1)
        company = snapshot.payload["companies"][str(self.ent_a.id)]
        self.assertEqual(company["payRuns"][0]["id"], pay_run["id"])
        self.assertEqual(company["journalEntries"][0]["id"], entry["id"])
        self.assertIn("Salaires SQL", [account["name"] for account in company["accounts"]])
        self.assertTrue(
            JournalAudit.objects.filter(
                entreprise=self.ent_a,
                entity_type="Cycle de paie",
                entity_id=pay_run["id"],
            ).exists()
        )

    def test_executer_cycle_refuse_les_employes_presents_uniquement_dans_le_snapshot(self):
        self.emp_a.delete()
        PeriodeFiscale.objects.create(
            entreprise=self.ent_a,
            name="Exercice 2026",
            start_date=date(2026, 1, 1),
            end_date=date(2026, 12, 31),
        )
        self._creer_snapshot_paie()
        self._auth()

        response = self.client.post(
            "/api/v1/paie-projets/cycles-paie/executer-snapshot/",
            {
                "periodLabel": "Novembre 2026",
                "payDate": "2026-11-30",
                "payImmediately": False,
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("Aucune fiche active", response.data["detail"])
        self.assertFalse(CyclePaie.objects.filter(entreprise=self.ent_a).exists())

    def test_executer_cycle_snapshot_refuse_anonyme_et_employe(self):
        self._creer_snapshot_paie()
        url = "/api/v1/paie-projets/cycles-paie/executer-snapshot/"
        payload = {
            "periodLabel": "Novembre 2026",
            "payDate": "2026-11-30",
            "payImmediately": False,
        }

        self.assertEqual(self.client.post(url, payload, format="json").status_code, status.HTTP_401_UNAUTHORIZED)
        self._auth(self.employe_user)
        response = self.client.post(url, payload, format="json")
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        company = EspaceSnapshot.objects.get(pk=1).payload["companies"][str(self.ent_a.id)]
        self.assertEqual(company["payRuns"], [])
        self.assertEqual(company["journalEntries"], [])

    def test_import_masse_employes_utilise_entreprise_active(self):
        self._auth()

        response = self.client.post(
            "/api/v1/paie-projets/import-masse/",
            {
                "type": "employes",
                "rows": [{"firstName": "Marie", "lastName": "Jean", "baseSalary": "30000"}],
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data["createdCount"], 1)
        employe = Employe.objects.get(code="EMP-002")
        self.assertEqual(employe.entreprise, self.ent_a)

    def test_refus_relations_inter_entreprises_http_400_sans_creation(self):
        self._auth()

        # Employé d'une autre entreprise dans un cycle de paie => 400 et 0 cycle/bulletin créé
        resp_cycle = self.client.post(
            "/api/v1/paie-projets/cycles-paie/",
            {
                "period_label": "Novembre 2026",
                "pay_date": "2026-11-30",
                "start_date": "2026-11-01",
                "end_date": "2026-11-30",
                "payslips": [{"employee": str(self.emp_b.id)}],
            },
            format="json",
        )
        self.assertEqual(resp_cycle.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(CyclePaie.objects.count(), 0)
        self.assertEqual(BulletinPaie.objects.count(), 0)

        # Compte bancaire d'une autre entreprise sur un cycle => 400
        resp_cycle_bank = self.client.post(
            "/api/v1/paie-projets/cycles-paie/",
            {
                "period_label": "Novembre 2026",
                "pay_date": "2026-11-30",
                "start_date": "2026-11-01",
                "end_date": "2026-11-30",
                "bank_account_id": str(self.banque_b.id),
                "payslips": [{"employee": str(self.emp_a.id)}],
            },
            format="json",
        )
        self.assertEqual(resp_cycle_bank.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(CyclePaie.objects.count(), 0)

        # Employé d'une autre entreprise dans une demande de congé => 400
        resp_conge = self.client.post(
            "/api/v1/paie-projets/conges/",
            {
                "employee": str(self.emp_b.id),
                "type": "annuel",
                "start_date": "2026-12-01",
                "end_date": "2026-12-03",
                "days_count": "3.0",
            },
            format="json",
        )
        self.assertEqual(resp_conge.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(DemandeConge.objects.count(), 0)

        # Client d'une autre entreprise pour un projet => 400
        resp_projet = self.client.post(
            "/api/v1/paie-projets/projets/",
            {
                "code": "PRJ-CROSS",
                "name": "Projet Inter-Entreprises",
                "customer_id": str(self.client_b.id),
                "start_date": "2026-11-01",
                "end_date": "2026-12-31",
            },
            format="json",
        )
        self.assertEqual(resp_projet.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(Projet.objects.filter(code="PRJ-CROSS").count(), 0)

        # Projet d'une autre entreprise sur une saisie de temps => 400
        resp_ts_proj = self.client.post(
            "/api/v1/paie-projets/saisies-temps/",
            {
                "project": str(self.projet_b.id),
                "employee": str(self.emp_a.id),
                "hours": "2.00",
                "hourly_rate_cents": 3333,
                "description": "Temps inter-entreprise",
            },
            format="json",
        )
        self.assertEqual(resp_ts_proj.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(SaisieTemps.objects.count(), 0)

        # Employé d'une autre entreprise sur une saisie de temps => 400
        resp_ts_emp = self.client.post(
            "/api/v1/paie-projets/saisies-temps/",
            {
                "project": str(self.projet_a.id),
                "employee": str(self.emp_b.id),
                "hours": "2.00",
                "hourly_rate_cents": 3333,
                "description": "Employé inter-entreprise",
            },
            format="json",
        )
        self.assertEqual(resp_ts_emp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(SaisieTemps.objects.count(), 0)

        # Tâche d'un autre projet/entreprise sur une saisie de temps => 400
        resp_ts_task = self.client.post(
            "/api/v1/paie-projets/saisies-temps/",
            {
                "project": str(self.projet_a.id),
                "employee": str(self.emp_a.id),
                "task_id": str(self.tache_b.id),
                "hours": "2.00",
                "hourly_rate_cents": 3333,
                "description": "Tâche inter-entreprise",
            },
            format="json",
        )
        self.assertEqual(resp_ts_task.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(SaisieTemps.objects.count(), 0)

    def test_recalcul_bulletin_serveur_et_protection_statuts_totaux_cycle(self):
        self._auth()

        # Refus salaire / indemnité incohérents avec la fiche employé ou négatifs
        for bad_payslip in (
            {"employee": str(self.emp_a.id), "base_salary_cents": 100},
            {"employee": str(self.emp_a.id), "allowance_cents": 100},
            {"employee": str(self.emp_a.id), "overtime_cents": -50},
            {"employee": str(self.emp_a.id), "other_deductions_cents": 50_000_000},
        ):
            resp_bad = self.client.post(
                "/api/v1/paie-projets/cycles-paie/",
                {
                    "period_label": "Novembre 2026",
                    "pay_date": "2026-11-30",
                    "start_date": "2026-11-01",
                    "end_date": "2026-11-30",
                    "payslips": [bad_payslip],
                },
                format="json",
            )
            self.assertEqual(resp_bad.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(CyclePaie.objects.count(), 0)

        # Refus falsification de statut ou journal_entry_id à la création
        for forged in (
            {"status": "validé"},
            {"status": "payé"},
            {"journal_entry_id": str(uuid.uuid4())},
        ):
            payload = {
                "period_label": "Novembre 2026",
                "pay_date": "2026-11-30",
                "start_date": "2026-11-01",
                "end_date": "2026-11-30",
                "payslips": [{"employee": str(self.emp_a.id)}],
                **forged,
            }
            resp_forged = self.client.post("/api/v1/paie-projets/cycles-paie/", payload, format="json")
            self.assertEqual(resp_forged.status_code, status.HTTP_400_BAD_REQUEST)

        # Envoi de montants/totaux falsifiés : le serveur recalcule et ignore les totaux clients
        resp_ok = self.client.post(
            "/api/v1/paie-projets/cycles-paie/",
            {
                "period_label": "Novembre 2026",
                "pay_date": "2026-11-30",
                "start_date": "2026-11-01",
                "end_date": "2026-11-30",
                "total_gross_cents": 999_999_999,
                "total_net_cents": 999_999_999,
                "total_employer_cost_cents": 999_999_999,
                "payslips": [
                    {
                        "employee": str(self.emp_a.id),
                        "overtime_cents": 200_000,
                        "bonus_cents": 100_000,
                        "gross_salary_cents": 1,
                        "net_payable_cents": 1,
                        "ona_employee_cents": 0,
                        "iri_tax_cents": 0,
                    }
                ],
            },
            format="json",
        )
        self.assertEqual(resp_ok.status_code, status.HTTP_201_CREATED)
        cycle_id = resp_ok.data["id"]

        attendu = calculer_montants_bulletin_paie(
            base_salary_cents=self.emp_a.base_salary_cents,
            overtime_cents=200_000,
            bonus_cents=100_000,
            allowance_cents=self.emp_a.transport_allowance_cents,
            country_pack_code=self.ent_a.country_pack_code,
            base_currency=self.ent_a.primary_currency,
        )
        cycle = CyclePaie.objects.get(id=cycle_id)
        bulletin = cycle.payslips.get()
        self.assertEqual(cycle.status, CyclePaie.Statut.BROUILLON)
        self.assertEqual(bulletin.gross_salary_cents, attendu["gross_salary_cents"])
        self.assertEqual(bulletin.ona_employee_cents, attendu["ona_employee_cents"])
        self.assertEqual(bulletin.iri_tax_cents, attendu["iri_tax_cents"])
        self.assertEqual(bulletin.net_payable_cents, attendu["net_payable_cents"])
        self.assertEqual(cycle.total_gross_cents, attendu["gross_salary_cents"])
        self.assertEqual(cycle.total_net_cents, attendu["net_payable_cents"])
        self.assertEqual(cycle.total_employer_cost_cents, attendu["total_employer_cost_cents"])

        # Transition via actions dédiées valider -> payer puis verrouillage
        self.assertEqual(
            self.client.patch(f"/api/v1/paie-projets/cycles-paie/{cycle_id}/", {"status": "validé"}, format="json").status_code,
            status.HTTP_400_BAD_REQUEST,
        )
        resp_valider = self.client.post(f"/api/v1/paie-projets/cycles-paie/{cycle_id}/valider/", {}, format="json")
        self.assertEqual(resp_valider.status_code, status.HTTP_200_OK)
        self.assertEqual(resp_valider.data["status"], CyclePaie.Statut.VALIDE)

        # Cycle validé verrouillé contre PATCH et DELETE
        self.assertEqual(
            self.client.patch(f"/api/v1/paie-projets/cycles-paie/{cycle_id}/", {"period_label": "Tampered"}, format="json").status_code,
            status.HTTP_400_BAD_REQUEST,
        )
        self.assertEqual(
            self.client.delete(f"/api/v1/paie-projets/cycles-paie/{cycle_id}/").status_code,
            status.HTTP_400_BAD_REQUEST,
        )

        resp_payer = self.client.post(
            f"/api/v1/paie-projets/cycles-paie/{cycle_id}/payer/",
            {"bank_account_id": str(self.banque_a.id)},
            format="json",
        )
        self.assertEqual(resp_payer.status_code, status.HTTP_200_OK)
        self.assertEqual(resp_payer.data["status"], CyclePaie.Statut.PAYE)
        bulletin.refresh_from_db()
        self.assertEqual(bulletin.status, BulletinPaie.Statut.PAYE)

    def test_facturation_heures_evite_collision_numero_intermediaire_et_double_facturation(self):
        self._auth()
        from django.utils import timezone

        annee = timezone.localdate().year
        # Pré-créer une facture avec un trou intermédiaire (0001 et 0003 existantes => count() == 2 -> count()+1 produirait 0003 en collision !)
        DocumentVente.objects.create(
            entreprise=self.ent_a,
            type=DocumentVente.TypeDocument.FACTURE,
            number=f"FAC-{annee}-0001",
            customer=self.client_a,
            currency="HTG",
            subtotal_cents=10_000,
            total_cents=10_000,
        )
        DocumentVente.objects.create(
            entreprise=self.ent_a,
            type=DocumentVente.TypeDocument.FACTURE,
            number=f"FAC-{annee}-0003",
            customer=self.client_a,
            currency="HTG",
            subtotal_cents=20_000,
            total_cents=20_000,
        )

        # 1.50 * 3333 = 4999.5 -> arrondi Decimal ROUND_HALF_UP = 5000
        s1 = SaisieTemps.objects.create(
            entreprise=self.ent_a,
            project=self.projet_a,
            task_id=self.tache_a.id,
            employee=self.emp_a,
            hours=Decimal("1.50"),
            hourly_rate_cents=3333,
            description="Sprint 1",
            is_billable=True,
            is_billed=False,
        )
        s2 = SaisieTemps.objects.create(
            entreprise=self.ent_a,
            project=self.projet_a,
            task_id=self.tache_a.id,
            employee=self.emp_a,
            hours=Decimal("2.00"),
            hourly_rate_cents=3333,
            description="Sprint 2",
            is_billable=True,
            is_billed=False,
        )

        resp = self.client.post(f"/api/v1/paie-projets/projets/{self.projet_a.id}/facturer_heures/", {}, format="json")
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual(resp.data["invoice_number"], f"FAC-{annee}-0004")
        self.assertEqual(resp.data["total_cents"], 5000 + 6666)
        self.assertEqual(resp.data["billed_entries"], 2)

        s1.refresh_from_db()
        s2.refresh_from_db()
        self.assertTrue(s1.is_billed)
        self.assertTrue(s2.is_billed)
        self.assertEqual(str(s1.invoice_id), resp.data["invoice_id"])

        # Double facturation impossible
        resp_second = self.client.post(
            f"/api/v1/paie-projets/projets/{self.projet_a.id}/facturer_heures/", {}, format="json"
        )
        self.assertEqual(resp_second.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(DocumentVente.objects.filter(entreprise=self.ent_a).count(), 3)

        # Saisie facturée verrouillée
        self.assertEqual(
            self.client.patch(f"/api/v1/paie-projets/saisies-temps/{s1.id}/", {"hours": "5.00"}, format="json").status_code,
            status.HTTP_400_BAD_REQUEST,
        )
        self.assertEqual(
            self.client.delete(f"/api/v1/paie-projets/saisies-temps/{s1.id}/").status_code,
            status.HTTP_400_BAD_REQUEST,
        )

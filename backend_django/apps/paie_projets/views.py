"""Vues DRF paie & projets : employés, cycles de paie validés, congés et facturation d'heures."""
import hashlib
import json
import uuid
from copy import deepcopy
from datetime import date
from django.db import transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from apps.banque.models import CompteBancaire
from apps.noyau.models import EspaceSnapshot, Entreprise, JournalAudit
from apps.noyau.permissions import ROLES_PAIE_RH, ROLES_VENTES
from apps.noyau.views import BaseEntrepriseViewSet
from apps.ventes.models import Client, DocumentVente, LigneDocumentVente
from apps.ventes.services import (
    calculer_montant_temps_decimal,
    generer_prochain_numero_document_vente,
)
from .models import BulletinPaie, CyclePaie, DemandeConge, Employe, Projet, SaisieTemps, TacheInterne
from .permissions import PeutGererPaieRH, PeutGererTempsEtProjets
from .serializers import (
    CyclePaieSerializer,
    DemandeCongeSerializer,
    EmployeSerializer,
    ProjetSerializer,
    SaisieTempsSerializer,
    TacheInterneSerializer,
)


class EmployeViewSet(BaseEntrepriseViewSet):
    queryset = Employe.objects.all()
    serializer_class = EmployeSerializer
    permission_classes = [PeutGererPaieRH]
    roles_autorises = ROLES_PAIE_RH
    search_fields = ["code", "first_name", "last_name", "department"]


class CyclePaieViewSet(BaseEntrepriseViewSet):
    queryset = CyclePaie.objects.prefetch_related("payslips")
    serializer_class = CyclePaieSerializer
    permission_classes = [PeutGererPaieRH]
    roles_autorises = ROLES_PAIE_RH
    filterset_fields = ["status", "period_label"]

    @action(detail=False, methods=["post"], url_path="executer-snapshot")
    @transaction.atomic
    def executer_snapshot(self, request):
        """Calcule puis comptabilise un cycle depuis les fiches de paie du snapshot tenant."""
        entreprise = request.membre_entreprise.entreprise
        snapshot = EspaceSnapshot.objects.select_for_update().filter(pk=1).first()
        cid = str(entreprise.id)
        payload = deepcopy(snapshot.payload) if snapshot and isinstance(snapshot.payload, dict) else {}
        companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        company = companies.get(cid)
        if not isinstance(company, dict):
            return Response({"detail": "Espace de l'entreprise introuvable."}, status=status.HTTP_404_NOT_FOUND)

        period_label = str(request.data.get("periodLabel") or "").strip()
        pay_date_raw = str(request.data.get("payDate") or "").strip()
        if not period_label:
            return Response({"detail": "La période de paie est obligatoire."}, status=status.HTTP_400_BAD_REQUEST)
        try:
            pay_date = date.fromisoformat(pay_date_raw)
        except ValueError:
            return Response({"detail": "La date de paiement doit être au format AAAA-MM-JJ."}, status=status.HTTP_400_BAD_REQUEST)
        immediate_value = request.data.get("payImmediately", False)
        if not isinstance(immediate_value, bool):
            return Response({"detail": "payImmediately doit être un booléen."}, status=status.HTTP_400_BAD_REQUEST)
        immediate = immediate_value

        pay_runs = company.get("payRuns") if isinstance(company.get("payRuns"), list) else []
        if any(
            isinstance(run, dict)
            and str(run.get("periodLabel") or "").strip().casefold() == period_label.casefold()
            and str(run.get("payDate") or "")[:10] == pay_date.isoformat()
            for run in pay_runs
        ):
            return Response({"detail": "Un cycle existe déjà pour cette période et cette date."}, status=status.HTTP_409_CONFLICT)

        periods = company.get("fiscalPeriods") if isinstance(company.get("fiscalPeriods"), list) else []
        fiscal_period = next(
            (
                period for period in periods
                if isinstance(period, dict)
                and str(period.get("startDate") or "")[:10] <= pay_date.isoformat()
                and str(period.get("endDate") or "")[:10] >= pay_date.isoformat()
            ),
            None,
        )
        if fiscal_period is None:
            return Response({"detail": "Aucune période fiscale ne couvre la date de paiement."}, status=status.HTTP_400_BAD_REQUEST)
        if fiscal_period.get("isLocked"):
            return Response({"detail": "La période fiscale est verrouillée."}, status=status.HTTP_400_BAD_REQUEST)

        employees = company.get("employees") if isinstance(company.get("employees"), list) else []
        employees = [
            employee for employee in employees
            if isinstance(employee, dict) and employee.get("isActive", True)
        ]
        if not employees:
            return Response({"detail": "Aucune fiche active dans « Paie et employés »."}, status=status.HTTP_400_BAD_REQUEST)

        from .services_paie import calculer_montants_bulletin_paie

        cycle_id = str(uuid.uuid4())
        bulletins = []
        try:
            for employee in employees:
                base_salary = int(employee.get("baseSalaryCents") or 0)
                allowance = int(employee.get("transportAllowanceCents") or 0)
                calcul = calculer_montants_bulletin_paie(
                    base_salary_cents=base_salary,
                    allowance_cents=allowance,
                    country_pack_code=entreprise.country_pack_code or "HT_PCGH",
                    base_currency=entreprise.primary_currency or "HTG",
                )
                bulletins.append(
                    {
                        "id": str(uuid.uuid4()),
                        "payRunId": cycle_id,
                        "employeeId": str(employee.get("id") or ""),
                        "employeeName": f"{employee.get('firstName', '')} {employee.get('lastName', '')}".strip(),
                        "periodLabel": period_label,
                        "baseSalaryCents": base_salary,
                        "overtimeCents": 0,
                        "bonusCents": 0,
                        "allowanceCents": allowance,
                        "grossSalaryCents": calcul["gross_salary_cents"],
                        "onaEmployeeCents": calcul["ona_employee_cents"],
                        "iriTaxCents": calcul["iri_tax_cents"],
                        "otherDeductionsCents": 0,
                        "netPayableCents": calcul["net_payable_cents"],
                        "onaEmployerCents": calcul["ona_employer_cents"],
                        "ofatmaEmployerCents": calcul["ofatma_employer_cents"],
                        "totalEmployerCostCents": calcul["total_employer_cost_cents"],
                        "status": "payé" if immediate else "calculé",
                    }
                )
        except (TypeError, ValueError) as exc:
            return Response({"detail": f"Fiche employé invalide : {exc}"}, status=status.HTTP_400_BAD_REQUEST)

        total_gross = sum(item["grossSalaryCents"] for item in bulletins)
        total_net = sum(item["netPayableCents"] for item in bulletins)
        total_employer_cost = sum(item["totalEmployerCostCents"] for item in bulletins)
        if total_net < 0:
            return Response({"detail": "Le net à payer ne peut pas être négatif."}, status=status.HTTP_400_BAD_REQUEST)

        bank_account_id = str(request.data.get("bankAccountId") or "").strip()
        bank_accounts = company.get("bankAccounts") if isinstance(company.get("bankAccounts"), list) else []
        bank_account = next(
            (account for account in bank_accounts if isinstance(account, dict) and str(account.get("id")) == bank_account_id),
            None,
        )
        if immediate and (not bank_account_id or bank_account is None):
            return Response({"detail": "Un compte bancaire de l'entreprise est requis pour le décaissement immédiat."}, status=status.HTTP_400_BAD_REQUEST)

        accounts = company.get("accounts") if isinstance(company.get("accounts"), list) else []

        def find_account(primary, fallback):
            for candidate in (primary, fallback):
                account = next(
                    (
                        item for item in accounts
                        if isinstance(item, dict)
                        and candidate
                        and (str(item.get("id")) == str(candidate) or str(item.get("code")) == str(candidate))
                    ),
                    None,
                )
                if account:
                    return account
            return None

        bank_gl_id = bank_account.get("glAccountId") if bank_account else None
        payroll_accounts = [
            find_account("6410", "6400"),
            find_account("6420", "6400"),
            find_account(bank_gl_id, "1110") if immediate else find_account("2310", "2300"),
            find_account("2430", "2410"),
            find_account("2440", "2410"),
        ]
        if any(account is None for account in payroll_accounts):
            return Response({"detail": "Le plan comptable ne contient pas les comptes nécessaires à la paie."}, status=status.HTTP_400_BAD_REQUEST)

        gross = sum(item["grossSalaryCents"] for item in bulletins)
        employer_charges = sum(item["onaEmployerCents"] + item["ofatmaEmployerCents"] for item in bulletins)
        net = sum(item["netPayableCents"] for item in bulletins)
        income_tax = sum(item["iriTaxCents"] for item in bulletins)
        social_charges = sum(
            item["onaEmployeeCents"] + item["onaEmployerCents"] + item["ofatmaEmployerCents"]
            + item["otherDeductionsCents"]
            for item in bulletins
        )
        currency = str(entreprise.primary_currency or "HTG")
        labels = [
            f"Salaires bruts — {period_label}",
            f"Cotisations patronales — {period_label}",
            f"{'Paiement salaires nets' if immediate else 'Salaires nets à payer'} — {period_label}",
            f"Impôt sur le revenu — {period_label}",
            f"Cotisations sociales à verser — {period_label}",
        ]
        amounts = [(gross, 0), (employer_charges, 0), (0, net), (0, income_tax), (0, social_charges)]
        lines = [
            {
                "id": str(uuid.uuid4()),
                "accountId": str(account.get("id") or ""),
                "accountCode": str(account.get("code") or ""),
                "accountName": str(account.get("name") or ""),
                "description": label,
                "debitCents": debit,
                "creditCents": credit,
                "currency": currency,
            }
            for account, label, (debit, credit) in zip(payroll_accounts, labels, amounts)
        ]
        entry_id = str(uuid.uuid4())
        cycle = {
            "id": cycle_id,
            "periodLabel": period_label,
            "payDate": pay_date.isoformat(),
            "startDate": pay_date.replace(day=1).isoformat(),
            "endDate": pay_date.isoformat(),
            "payslips": bulletins,
            "totalGrossCents": total_gross,
            "totalNetCents": total_net,
            "totalEmployerCostCents": total_employer_cost,
            "status": "payé" if immediate else "validé",
            "bankAccountId": bank_account_id or None,
            "journalEntryId": entry_id,
        }
        existing_entries = company.get("journalEntries") if isinstance(company.get("journalEntries"), list) else []
        entry_number = f"PA-{pay_date.year}-{len(existing_entries) + 1:04d}"
        ordered_entries = sorted(
            (item for item in existing_entries if isinstance(item, dict)),
            key=lambda item: item.get("chainIndex") if isinstance(item.get("chainIndex"), int) else 2**53,
        )
        previous_entry = ordered_entries[-1] if ordered_entries else None
        chain_index = (
            previous_entry["chainIndex"] + 1
            if previous_entry and isinstance(previous_entry.get("chainIndex"), int)
            else len(ordered_entries)
        )
        previous_hash = (previous_entry or {}).get("hash") or (
            "0" * 64
        )
        created_at = timezone.now().isoformat()
        entry = {
            "id": entry_id,
            "chainIndex": chain_index,
            "previousHash": previous_hash,
            "entryNumber": entry_number,
            "date": pay_date.isoformat(),
            "journal": "PA",
            "reference": f"PAIE-{cycle_id[-6:].upper()}",
            "memo": f"Comptabilisation paie — {period_label}",
            "lines": lines,
            "status": "validée",
            "sourceType": "paie",
            "sourceId": cycle_id,
            "createdBy": request.user.full_name or request.user.email,
            "createdAt": created_at,
        }
        charge = {
            "id": entry["id"],
            "chainIndex": chain_index,
            "previousHash": previous_hash,
            "entryNumber": entry["entryNumber"],
            "date": entry["date"],
            "journal": entry["journal"],
            "reference": entry["reference"],
            "memo": entry["memo"],
            "lines": [
                {
                    key: line[key]
                    for key in (
                        "id", "accountId", "accountCode", "accountName", "description",
                        "debitCents", "creditCents", "currency",
                    )
                }
                for line in lines
            ],
            "sourceType": entry["sourceType"],
            "sourceId": entry["sourceId"],
            "createdBy": entry["createdBy"],
            "createdAt": entry["createdAt"],
        }
        canonical = json.dumps(charge, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        entry["hash"] = hashlib.sha256(canonical.encode("utf-8")).hexdigest()

        company["payRuns"] = [cycle, *pay_runs]
        company["journalEntries"] = [entry, *existing_entries]
        companies[cid] = company
        payload["companies"] = companies
        snapshot.payload = payload
        snapshot.save(update_fields=["payload", "updated_at"])
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Cycle de paie",
            entity_id=cycle_id,
            entity_label=period_label,
            after_summary=f"{len(bulletins)} bulletin(s), {total_net} centimes nets comptabilisés",
        )
        return Response({"ok": True, "payRun": cycle, "journalEntry": entry}, status=status.HTTP_201_CREATED)

    def perform_destroy(self, instance):
        if instance.status in {CyclePaie.Statut.VALIDE, CyclePaie.Statut.PAYE}:
            raise ValidationError("Un cycle de paie validé ou payé est verrouillé et ne peut pas être supprimé.")
        super().perform_destroy(instance)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def valider(self, request, pk=None):
        cycle = CyclePaie.objects.select_for_update().get(pk=self.get_object().pk)
        if cycle.status != CyclePaie.Statut.BROUILLON:
            return Response({"detail": "Seul un cycle brouillon peut être validé."}, status=status.HTTP_400_BAD_REQUEST)

        bulletins = list(cycle.payslips.select_for_update().all())
        if not bulletins:
            return Response(
                {"detail": "Impossible de valider un cycle de paie sans bulletin."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        cycle.total_gross_cents = sum(b.gross_salary_cents for b in bulletins)
        cycle.total_net_cents = sum(b.net_payable_cents for b in bulletins)
        cycle.total_employer_cost_cents = sum(b.total_employer_cost_cents for b in bulletins)
        cycle.status = CyclePaie.Statut.VALIDE
        cycle.save(update_fields=["status", "total_gross_cents", "total_net_cents", "total_employer_cost_cents"])

        JournalAudit.enregistrer_scelle(
            entreprise=cycle.entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Cycle de paie",
            entity_id=str(cycle.id),
            entity_label=cycle.period_label,
            after_summary=f"Paie validée ({cycle.total_net_cents} centimes nets)",
        )
        return Response(CyclePaieSerializer(cycle).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def payer(self, request, pk=None):
        cycle = CyclePaie.objects.select_for_update().get(pk=self.get_object().pk)
        if cycle.status != CyclePaie.Statut.VALIDE:
            return Response(
                {"detail": "Seul un cycle validé peut être marqué comme payé."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        bank_account_id = request.data.get("bank_account_id") or cycle.bank_account_id
        if bank_account_id:
            banque = CompteBancaire.objects.filter(entreprise=cycle.entreprise, id=bank_account_id).first()
            if banque is None:
                return Response(
                    {"detail": "Compte bancaire introuvable dans l'entreprise active."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            cycle.bank_account_id = banque.id

        cycle.status = CyclePaie.Statut.PAYE
        cycle.save(update_fields=["status", "bank_account_id"])
        cycle.payslips.update(status=BulletinPaie.Statut.PAYE)

        JournalAudit.enregistrer_scelle(
            entreprise=cycle.entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Cycle de paie",
            entity_id=str(cycle.id),
            entity_label=cycle.period_label,
            after_summary=f"Paie marquée payée ({cycle.total_net_cents} centimes nets)",
        )
        return Response(CyclePaieSerializer(cycle).data)


class DemandeCongeViewSet(BaseEntrepriseViewSet):
    queryset = DemandeConge.objects.select_related("employee")
    serializer_class = DemandeCongeSerializer
    permission_classes = [PeutGererTempsEtProjets]
    filterset_fields = ["status", "type", "employee"]

    def perform_destroy(self, instance):
        if instance.status in {DemandeConge.Statut.APPROUVE, DemandeConge.Statut.REFUSE}:
            raise ValidationError("Une demande de congé déjà décidée est verrouillée.")
        super().perform_destroy(instance)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def approuver(self, request, pk=None):
        if request.membre_entreprise.role not in ROLES_PAIE_RH:
            return Response({"detail": "Rôle insuffisant pour approuver un congé."}, status=status.HTTP_403_FORBIDDEN)
        demande = DemandeConge.objects.select_for_update().get(pk=self.get_object().pk)
        if demande.status != DemandeConge.Statut.EN_ATTENTE:
            return Response(
                {"detail": f"Cette demande ne peut pas être approuvée depuis le statut « {demande.status} »."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        demande.status = DemandeConge.Statut.APPROUVE
        demande.save(update_fields=["status"])
        return Response(DemandeCongeSerializer(demande).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def refuser(self, request, pk=None):
        if request.membre_entreprise.role not in ROLES_PAIE_RH:
            return Response({"detail": "Rôle insuffisant pour refuser un congé."}, status=status.HTTP_403_FORBIDDEN)
        demande = DemandeConge.objects.select_for_update().get(pk=self.get_object().pk)
        if demande.status != DemandeConge.Statut.EN_ATTENTE:
            return Response(
                {"detail": f"Cette demande ne peut pas être refusée depuis le statut « {demande.status} »."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        demande.status = DemandeConge.Statut.REFUSE
        demande.save(update_fields=["status"])
        return Response(DemandeCongeSerializer(demande).data)


class ProjetViewSet(BaseEntrepriseViewSet):
    queryset = Projet.objects.prefetch_related("tasks")
    serializer_class = ProjetSerializer
    permission_classes = [PeutGererTempsEtProjets]
    filterset_fields = ["status"]

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def facturer_heures(self, request, pk=None):
        if request.membre_entreprise.role not in (ROLES_VENTES | ROLES_PAIE_RH):
            return Response({"detail": "Rôle insuffisant pour facturer les heures du projet."}, status=status.HTTP_403_FORBIDDEN)

        Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        projet = Projet.objects.select_for_update().get(pk=self.get_object().pk)

        qs_saisies = SaisieTemps.objects.select_for_update().filter(
            entreprise=projet.entreprise,
            project=projet,
            is_billable=True,
            is_billed=False,
        )

        ids_demandes = request.data.get("time_entry_ids") if isinstance(request.data, dict) else None
        if ids_demandes is not None:
            if not isinstance(ids_demandes, list) or not ids_demandes:
                return Response(
                    {"detail": "La liste time_entry_ids doit contenir au moins un identifiant valide."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            try:
                uuids_demandes = [uuid.UUID(str(val)) for val in ids_demandes]
            except (ValueError, TypeError):
                return Response({"detail": "Identifiant de saisie invalide dans time_entry_ids."}, status=status.HTTP_400_BAD_REQUEST)
            qs_saisies = qs_saisies.filter(id__in=uuids_demandes)

        saisies = list(qs_saisies.order_by("date", "created_at"))
        if not saisies:
            return Response({"detail": "Aucune saisie d'heures facturables en attente."}, status=status.HTTP_400_BAD_REQUEST)

        client = Client.objects.filter(entreprise=projet.entreprise, id=projet.customer_id).first()
        if not client:
            return Response({"detail": "Client du projet introuvable dans l'entreprise active."}, status=status.HTTP_400_BAD_REQUEST)

        prefixe = projet.entreprise.invoice_prefix or "FAC"
        numero = generer_prochain_numero_document_vente(projet.entreprise, prefixe=prefixe)

        try:
            lignes_calculees = [(s, calculer_montant_temps_decimal(s.hours, s.hourly_rate_cents)) for s in saisies]
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        total_ht = sum(montant for _, montant in lignes_calculees)
        facture = DocumentVente.objects.create(
            entreprise=projet.entreprise,
            type=DocumentVente.TypeDocument.FACTURE,
            number=numero,
            customer=client,
            date=timezone.localdate(),
            due_date=timezone.localdate(),
            currency=client.currency,
            subtotal_cents=total_ht,
            total_cents=total_ht,
            status=DocumentVente.Statut.BROUILLON,
            notes=f"Facturation heures projet {projet.code} - {projet.name}",
        )
        for s, montant in lignes_calculees:
            LigneDocumentVente.objects.create(
                document=facture,
                description=f"{s.date} — {s.description}",
                quantity=s.hours,
                unit_price_cents=s.hourly_rate_cents,
                project_id=projet.id,
                subtotal_cents=montant,
                total_cents=montant,
            )
            s.is_billed = True
            s.invoice_id = facture.id
            s.save(update_fields=["is_billed", "invoice_id"])

        JournalAudit.enregistrer_scelle(
            entreprise=projet.entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Facture projet",
            entity_id=str(facture.id),
            entity_label=facture.number,
            after_summary=f"{len(saisies)} saisies facturées depuis {projet.code}",
        )
        return Response(
            {"invoice_id": str(facture.id), "invoice_number": facture.number, "total_cents": total_ht, "billed_entries": len(saisies)},
            status=status.HTTP_201_CREATED,
        )


class SaisieTempsViewSet(BaseEntrepriseViewSet):
    queryset = SaisieTemps.objects.select_related("project", "employee")
    serializer_class = SaisieTempsSerializer
    permission_classes = [PeutGererTempsEtProjets]
    filterset_fields = ["project", "employee", "is_billable", "is_billed"]

    def perform_destroy(self, instance):
        if instance.is_billed:
            raise ValidationError("Une saisie d'heures déjà facturée est verrouillée et ne peut pas être supprimée.")
        super().perform_destroy(instance)


class TacheInterneViewSet(BaseEntrepriseViewSet):
    queryset = TacheInterne.objects.all()
    serializer_class = TacheInterneSerializer
    permission_classes = [PeutGererTempsEtProjets]
    filterset_fields = ["status", "priority", "linked_type"]
    search_fields = ["title", "description", "assignee_name", "linked_label"]


from datetime import date as dt_date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from rest_framework.views import APIView
from apps.achats.models import Fournisseur, NoteFraisEmploye
from apps.comptabilite.models import CompteComptable
from apps.noyau.models import TauxTaxe
from apps.noyau.permissions import EstMembreEntreprise, ROLES_COMPTABILITE


class ImportMassePaieView(APIView):
    """Import massif transactionnel d'employés, prestataires ou notes de frais."""

    permission_classes = [EstMembreEntreprise]

    @transaction.atomic
    def post(self, request):
        membre = request.membre_entreprise
        entreprise = membre.entreprise
        if membre.role not in (ROLES_PAIE_RH | ROLES_COMPTABILITE):
            return Response(
                {"detail": "Rôle insuffisant pour effectuer un import massif."},
                status=status.HTTP_403_FORBIDDEN,
            )

        payload = request.data if isinstance(request.data, dict) else {}
        type_import = str(payload.get("type") or "").strip()
        rows = payload.get("rows")
        confirm_duplicate_expenses = bool(payload.get("confirmDuplicateExpenses"))
        if type_import not in {"employes", "prestataires", "notes_frais"}:
            return Response({"detail": "Type d'import massif invalide."}, status=status.HTTP_400_BAD_REQUEST)
        if not isinstance(rows, list) or not rows or len(rows) > 500:
            return Response(
                {"detail": "Veuillez fournir entre 1 et 500 lignes valides."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        cle_requises = {
            "employes": {"firstName", "first_name", "prenom", "lastName", "last_name", "nom"},
            "prestataires": {"name", "nom", "prestataire", "fournisseur"},
            "notes_frais": {"employeeRef", "employee_ref", "employe", "matricule", "date", "description", "amountHt", "amount_ht", "montant"},
        }[type_import]
        if not any(
            isinstance(row, dict) and cle_requises.intersection(row.keys())
            for row in rows
        ):
            return Response(
                {
                    "code": "missing_columns",
                    "detail": "Colonnes manquantes : le fichier ne contient pas les colonnes attendues pour cet import.",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        def to_cents(val) -> int:
            try:
                dec = Decimal(str(val or "0").replace(",", ".").strip())
            except (InvalidOperation, ValueError):
                return -1
            return int((dec * Decimal("100")).quantize(Decimal("1"), rounding=ROUND_HALF_UP))

        created_ids: list[str] = []
        rejected: list[dict] = []

        if type_import == "employes":
            existing_codes = set(
                c.upper() for c in Employe.objects.filter(entreprise=entreprise).values_list("code", flat=True)
            )
            seq = Employe.objects.filter(entreprise=entreprise).count() + 1
            for idx, r in enumerate(rows, start=1):
                if not isinstance(r, dict):
                    rejected.append({"rowIndex": idx, "reason": "Ligne invalide"})
                    continue
                first_name = str(r.get("firstName") or r.get("first_name") or "").strip()
                last_name = str(r.get("lastName") or r.get("last_name") or "").strip()
                base_cents = to_cents(r.get("baseSalary") or r.get("base_salary"))
                allow_cents = to_cents(r.get("transportAllowance") or r.get("transport_allowance") or "0")
                if not first_name or not last_name or base_cents <= 0 or allow_cents < 0:
                    rejected.append({"rowIndex": idx, "reason": "Nom/prénom ou salaire invalide"})
                    continue
                code = str(r.get("code") or "").strip().upper()
                if not code:
                    while True:
                        code = f"EMP-{seq:03d}"
                        seq += 1
                        if code not in existing_codes:
                            break
                elif code in existing_codes:
                    rejected.append({"rowIndex": idx, "reason": f"Matricule en double ({code})"})
                    continue
                existing_codes.add(code)
                hire_raw = str(r.get("hireDate") or r.get("hire_date") or "").strip()
                try:
                    hire_dt = dt_date.fromisoformat(hire_raw) if hire_raw else timezone.localdate()
                except ValueError:
                    rejected.append({"rowIndex": idx, "reason": "Date d'embauche invalide"})
                    continue
                emp = Employe.objects.create(
                    entreprise=entreprise,
                    code=code,
                    first_name=first_name,
                    last_name=last_name,
                    role_title=str(r.get("roleTitle") or r.get("role_title") or "Collaborateur").strip(),
                    department=str(r.get("department") or "Opérations").strip(),
                    email=str(r.get("email") or "").strip().lower(),
                    phone=str(r.get("phone") or "").strip(),
                    nif=str(r.get("nif") or "").strip(),
                    cin=str(r.get("cin") or "").strip(),
                    hire_date=hire_dt,
                    contract_type=str(r.get("contractType") or r.get("contract_type") or "CDI")[:16],
                    base_salary_cents=base_cents,
                    transport_allowance_cents=allow_cents,
                    payment_method=str(r.get("paymentMethod") or r.get("payment_method") or "virement")[:16],
                )
                created_ids.append(str(emp.id))

        elif type_import == "prestataires":
            existing_codes = set(
                c.upper() for c in Fournisseur.objects.filter(entreprise=entreprise).values_list("code", flat=True)
            )
            seq = Fournisseur.objects.filter(entreprise=entreprise).count() + 1
            for idx, r in enumerate(rows, start=1):
                if not isinstance(r, dict):
                    rejected.append({"rowIndex": idx, "reason": "Ligne invalide"})
                    continue
                name = str(r.get("name") or "").strip()
                if not name:
                    rejected.append({"rowIndex": idx, "reason": "Nom du prestataire requis"})
                    continue
                code = str(r.get("code") or "").strip().upper()
                if not code:
                    while True:
                        code = f"PRES-{seq:03d}"
                        seq += 1
                        if code not in existing_codes:
                            break
                elif code in existing_codes:
                    rejected.append({"rowIndex": idx, "reason": f"Code en double ({code})"})
                    continue
                existing_codes.add(code)
                try:
                    delai = max(0, min(365, int(str(r.get("paymentTermsDays") or r.get("payment_terms_days") or 30).strip())))
                except (TypeError, ValueError):
                    rejected.append({"rowIndex": idx, "reason": "Délai de paiement invalide"})
                    continue
                vendor = Fournisseur.objects.create(
                    entreprise=entreprise,
                    code=code,
                    name=name,
                    email=str(r.get("email") or "").strip().lower(),
                    phone=str(r.get("phone") or "").strip(),
                    address=str(r.get("address") or "").strip(),
                    city=str(r.get("city") or entreprise.city or "").strip(),
                    nif=str(r.get("nif") or "").strip(),
                    payment_terms_days=delai,
                    currency=str(r.get("currency") or entreprise.primary_currency or "USD").strip().upper()[:3],
                    subject_to_withholding=str(r.get("subjectToWithholding") or "oui").lower() != "non",
                    is_contractor=True,
                )
                created_ids.append(str(vendor.id))

        else:
            employees = list(Employe.objects.filter(entreprise=entreprise))
            accounts = list(CompteComptable.objects.filter(entreprise=entreprise, nature="charges"))
            default_acc = next((a for a in accounts if a.code == "6150"), accounts[0] if accounts else None)
            taxes = list(TauxTaxe.objects.filter(entreprise=entreprise, is_withholding=False))
            seq = NoteFraisEmploye.objects.filter(entreprise=entreprise).count() + 16
            cle_vues: set[tuple] = set()
            for idx, r in enumerate(rows, start=1):
                if not isinstance(r, dict):
                    rejected.append({"rowIndex": idx, "reason": "Ligne invalide"})
                    continue
                emp_ref = str(r.get("employeeRef") or r.get("employee_ref") or "").strip().lower()
                emp = next(
                    (
                        e
                        for e in employees
                        if e.code.lower() == emp_ref
                        or e.email.lower() == emp_ref
                        or f"{e.first_name} {e.last_name}".strip().lower() == emp_ref
                    ),
                    None,
                )
                if emp is None:
                    rejected.append({"rowIndex": idx, "reason": "Employé introuvable"})
                    continue
                acc_code = str(r.get("accountCode") or r.get("account_code") or "").strip().lower()
                acc = next((a for a in accounts if a.code.lower() == acc_code), default_acc) if acc_code else default_acc
                if acc is None:
                    rejected.append({"rowIndex": idx, "reason": "Compte de charge inconnu"})
                    continue
                sub_cents = to_cents(r.get("amountHt") or r.get("amount_ht"))
                desc = str(r.get("description") or "").strip()
                if sub_cents <= 0 or len(desc) < 2:
                    rejected.append({"rowIndex": idx, "reason": "Montant HT ou description invalide"})
                    continue
                tax_ref = str(r.get("taxRateRef") or r.get("tax_rate") or "0").strip().replace("%", "").lower()
                tax_obj = next(
                    (t for t in taxes if t.name.lower() == tax_ref or str(t.rate_percent) == tax_ref),
                    None,
                )
                rate = tax_obj.rate_percent if tax_obj else Decimal("0")
                tax_cents = int((Decimal(sub_cents) * rate / Decimal("100")).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
                try:
                    dt_val = dt_date.fromisoformat(str(r.get("date") or timezone.localdate().isoformat())[:10])
                except ValueError:
                    rejected.append({"rowIndex": idx, "reason": "Date invalide"})
                    continue
                cle = (
                    dt_val.isoformat(),
                    str(emp.id),
                    str(acc.id),
                    sub_cents,
                    desc.lower(),
                )
                doublon_fichier = cle in cle_vues
                cle_vues.add(cle)
                doublon_base = NoteFraisEmploye.objects.filter(
                    entreprise=entreprise,
                    date=dt_val,
                    employee_id=emp.id,
                    category_account_id=acc.id,
                    subtotal_cents=sub_cents,
                    description__iexact=desc,
                ).exists()
                if (doublon_fichier or doublon_base) and not confirm_duplicate_expenses:
                    rejected.append(
                        {
                            "rowIndex": idx,
                            "reason": "Doublon possible : confirmez explicitement cette ligne avant l’import.",
                        }
                    )
                    continue
                note = NoteFraisEmploye.objects.create(
                    entreprise=entreprise,
                    number=f"NDF-{dt_val.year}-{seq:03d}",
                    employee_id=emp.id,
                    employee_name=f"{emp.first_name} {emp.last_name}",
                    date=dt_val,
                    category_account_id=acc.id,
                    tax_rate_id=tax_obj.id if tax_obj else None,
                    description=desc[:255],
                    subtotal_cents=sub_cents,
                    tax_cents=tax_cents,
                    total_cents=sub_cents + tax_cents,
                    status=NoteFraisEmploye.Statut.SOUMISE,
                )
                seq += 1
                created_ids.append(str(note.id))

        if created_ids:
            JournalAudit.enregistrer_scelle(
                entreprise=entreprise,
                user_id=str(request.user.id),
                user_name=request.user.full_name or request.user.email,
                user_role=membre.role,
                action=JournalAudit.Action.CREATION,
                entity_type=f"Import massif ({type_import})",
                entity_id=str(entreprise.id),
                entity_label=f"{len(created_ids)} créé(s)",
                after_summary=f"Créés={len(created_ids)}, Rejetés={len(rejected)}",
            )

        return Response(
            {
                "ok": True,
                "type": type_import,
                "createdCount": len(created_ids),
                "rejectedCount": len(rejected),
                "createdIds": created_ids,
                "rejected": rejected,
            },
            status=status.HTTP_201_CREATED if created_ids else status.HTTP_200_OK,
        )

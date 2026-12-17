"""Vues DRF paie & projets : employés, cycles de paie validés, congés et facturation d'heures."""
import uuid
from copy import deepcopy
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from apps.banque.models import CompteBancaire
from apps.comptabilite.models import CompteComptable, EcritureComptable
from apps.noyau.models import Entreprise, JournalAudit, PeriodeFiscale, TauxTaxe
from apps.noyau.permissions import ROLES_PAIE_RH, ROLES_VENTES
from apps.noyau.services_snapshot import _projeter_ecriture_comptable, synchroniser_entreprise_snapshot_depuis_sql
from apps.noyau.views import BaseEntrepriseViewSet
from apps.ventes.models import Client, DocumentVente, LigneDocumentVente
from apps.ventes.services import (
    calculer_montant_temps_decimal,
    generer_prochain_numero_document_vente,
)
from apps.ventes.services_stock import arrondir_centimes, parse_date_iso, parse_uuid
from .models import BulletinPaie, CyclePaie, DemandeConge, Employe, Projet, SaisieTemps, TacheInterne, TacheProjet
from .permissions import PeutGererPaieRH, PeutGererTempsEtProjets
from .serializers import (
    CyclePaieSerializer,
    DemandeCongeSerializer,
    EmployeSerializer,
    ProjetSerializer,
    SaisieTempsSerializer,
    TacheInterneSerializer,
    TacheProjetSerializer,
)


class EmployeViewSet(BaseEntrepriseViewSet):
    queryset = Employe.objects.all()
    serializer_class = EmployeSerializer
    permission_classes = [PeutGererPaieRH]
    roles_autorises = ROLES_PAIE_RH
    search_fields = ["code", "first_name", "last_name", "department"]

    @staticmethod
    def _normaliser_donnees(brut, entreprise):
        data = deepcopy(brut) if isinstance(brut, dict) else {}
        mapping = {
            "firstName": "first_name",
            "lastName": "last_name",
            "roleTitle": "role_title",
            "hireDate": "hire_date",
            "contractType": "contract_type",
            "baseSalaryCents": "base_salary_cents",
            "transportAllowanceCents": "transport_allowance_cents",
            "paymentMethod": "payment_method",
            "bankAccountInfo": "bank_account_info",
            "leaveBalanceDays": "leave_balance_days",
            "isActive": "is_active",
        }
        for camel, snake in mapping.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)
        if not str(data.get("code") or "").strip():
            seq = Employe.objects.filter(entreprise=entreprise).count() + 1
            while Employe.objects.filter(entreprise=entreprise, code=f"EMP-{seq:03d}").exists():
                seq += 1
            data["code"] = f"EMP-{seq:03d}"
        else:
            data["code"] = str(data["code"]).strip().upper()[:32]
        if data.get("email"):
            data["email"] = str(data["email"]).strip().lower()
        return data

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        donnees = self._normaliser_donnees(request.data, entreprise)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        employe = serializer.save(entreprise=entreprise)
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Employé",
            entity_id=str(employe.id),
            entity_label=f"{employe.first_name} {employe.last_name}".strip(),
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(EmployeSerializer(employe).data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        donnees = self._normaliser_donnees(request.data, entreprise)
        serializer = self.get_serializer(instance, data=donnees, partial=partial)
        serializer.is_valid(raise_exception=True)
        employe = serializer.save()
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Employé",
            entity_id=str(employe.id),
            entity_label=f"{employe.first_name} {employe.last_name}".strip(),
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(EmployeSerializer(employe).data)

    @transaction.atomic
    def perform_destroy(self, instance):
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        id_suppr = str(instance.id)
        super().perform_destroy(instance)
        synchroniser_entreprise_snapshot_depuis_sql(
            entreprise,
            supprimer_cles={"employees": {id_suppr}},
        )


class CyclePaieViewSet(BaseEntrepriseViewSet):
    queryset = CyclePaie.objects.prefetch_related("payslips")
    serializer_class = CyclePaieSerializer
    permission_classes = [PeutGererPaieRH]
    roles_autorises = ROLES_PAIE_RH
    filterset_fields = ["status", "period_label"]

    @action(detail=False, methods=["post"], url_path="executer-snapshot")
    @transaction.atomic
    def executer_snapshot(self, request):
        """Calcule puis comptabilise un cycle à partir des données SQL de l'entreprise."""
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)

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

        cycles_sql_qs = CyclePaie.objects.filter(entreprise=entreprise)
        if cycles_sql_qs.filter(period_label__iexact=period_label, pay_date=pay_date).exists():
            return Response({"detail": "Un cycle existe déjà pour cette période et cette date."}, status=status.HTTP_409_CONFLICT)

        periodes_sql_qs = PeriodeFiscale.objects.filter(entreprise=entreprise)
        periode_sql = periodes_sql_qs.filter(start_date__lte=pay_date, end_date__gte=pay_date).first()
        if periode_sql is None:
            return Response({"detail": "Aucune période fiscale ne couvre la date de paiement."}, status=status.HTTP_400_BAD_REQUEST)
        if periode_sql.is_locked:
            return Response({"detail": "La période fiscale est verrouillée."}, status=status.HTTP_400_BAD_REQUEST)

        employes_sql_tous = list(Employe.objects.filter(entreprise=entreprise).order_by("last_name", "first_name"))
        employees_sources = [
            {
                "sql_obj": emp,
                "id": str(emp.id),
                "firstName": emp.first_name,
                "lastName": emp.last_name,
                "baseSalaryCents": int(emp.base_salary_cents or 0),
                "transportAllowanceCents": int(emp.transport_allowance_cents or 0),
            }
            for emp in employes_sql_tous
            if emp.is_active
        ]
        if not employees_sources:
            return Response({"detail": "Aucune fiche active dans « Paie et employés »."}, status=status.HTTP_400_BAD_REQUEST)

        from .services_paie import calculer_montants_bulletin_paie

        cycle_uuid = uuid.uuid4()
        cycle_id = str(cycle_uuid)
        bulletins = []
        try:
            for employee in employees_sources:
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
                        "employeeObj": employee.get("sql_obj"),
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
        banques_sql = list(CompteBancaire.objects.filter(entreprise=entreprise))
        bank_uid = parse_uuid(bank_account_id)
        bank_account_sql = (
            next((b for b in banques_sql if b.id == bank_uid), None)
            if bank_uid is not None
            else None
        )
        if bank_account_id and bank_account_sql is None:
            return Response(
                {"detail": "Le compte bancaire sélectionné n'appartient pas à l'entreprise active."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if immediate and (not bank_account_id or bank_account_sql is None):
            return Response({"detail": "Un compte bancaire de l'entreprise est requis pour le décaissement immédiat."}, status=status.HTTP_400_BAD_REQUEST)

        comptes_sql = list(CompteComptable.objects.filter(entreprise=entreprise))

        def find_account(primary, fallback):
            for candidate in (primary, fallback):
                if not candidate:
                    continue
                cand_str = str(candidate)
                cand_uid = parse_uuid(cand_str)
                acc_sql = next(
                    (
                        c
                        for c in comptes_sql
                        if (cand_uid is not None and c.id == cand_uid) or str(c.code) == cand_str
                    ),
                    None,
                )
                if acc_sql is not None:
                    return {
                        "sql_obj": acc_sql,
                        "id": str(acc_sql.id),
                        "code": acc_sql.code,
                        "name": acc_sql.name,
                    }
            return None

        bank_gl_id = (
            str(bank_account_sql.gl_account_id)
            if bank_account_sql and bank_account_sql.gl_account_id
            else None
        )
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
                "sql_obj": account["sql_obj"],
                "accountId": account["id"],
                "accountCode": account["code"],
                "accountName": account["name"],
                "description": label,
                "debitCents": debit,
                "creditCents": credit,
                "currency": currency,
            }
            for account, label, (debit, credit) in zip(payroll_accounts, labels, amounts)
        ]

        entry_uuid = uuid.uuid4()
        entry_id = str(entry_uuid)
        ecritures_sql_count = EcritureComptable.objects.filter(entreprise=entreprise).count()
        entry_number = f"PA-{pay_date.year}-{ecritures_sql_count + 1:04d}"

        lignes_comptables = [
            {
                "account": line["sql_obj"],
                "account_code": line["accountCode"],
                "account_name": line["accountName"],
                "description": line["description"],
                "debit_cents": line["debitCents"],
                "credit_cents": line["creditCents"],
                "currency": line["currency"],
            }
            for line in lines
        ]
        try:
            ecriture_sql = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                lignes_data=lignes_comptables,
                id=entry_uuid,
                entry_number=entry_number,
                date=pay_date,
                journal=EcritureComptable.Journal.PA,
                reference=f"PAIE-{cycle_id[-6:].upper()}",
                memo=f"Comptabilisation paie — {period_label}",
                status=EcritureComptable.Statut.VALIDEE,
                source_type="paie",
                source_id=cycle_id,
                created_by=(request.user.full_name or request.user.email)[:120],
            )
        except DjangoValidationError as exc:
            return Response({"detail": exc.messages}, status=status.HTTP_400_BAD_REQUEST)
        entry = _projeter_ecriture_comptable(
            EcritureComptable.objects.prefetch_related("lines").get(pk=ecriture_sql.pk)
        )

        clean_bulletins = [
            {k: v for k, v in item.items() if k != "employeeObj"}
            for item in bulletins
        ]
        cycle_sql = CyclePaie.objects.create(
            id=cycle_uuid,
            entreprise=entreprise,
            period_label=period_label,
            pay_date=pay_date,
            start_date=pay_date.replace(day=1),
            end_date=pay_date,
            total_gross_cents=total_gross,
            total_net_cents=total_net,
            total_employer_cost_cents=total_employer_cost,
            status=CyclePaie.Statut.PAYE if immediate else CyclePaie.Statut.VALIDE,
            bank_account_id=bank_account_sql.id if bank_account_sql else None,
            journal_entry_id=entry_uuid,
        )
        for item in bulletins:
            BulletinPaie.objects.create(
                id=uuid.UUID(item["id"]),
                pay_run=cycle_sql,
                employee=item["employeeObj"],
                employee_name=item["employeeName"],
                period_label=item["periodLabel"],
                base_salary_cents=item["baseSalaryCents"],
                overtime_cents=item["overtimeCents"],
                bonus_cents=item["bonusCents"],
                allowance_cents=item["allowanceCents"],
                gross_salary_cents=item["grossSalaryCents"],
                ona_employee_cents=item["onaEmployeeCents"],
                iri_tax_cents=item["iriTaxCents"],
                other_deductions_cents=item["otherDeductionsCents"],
                net_payable_cents=item["netPayableCents"],
                ona_employer_cents=item["onaEmployerCents"],
                ofatma_employer_cents=item["ofatmaEmployerCents"],
                total_employer_cost_cents=item["totalEmployerCostCents"],
                status=BulletinPaie.Statut.PAYE if immediate else BulletinPaie.Statut.CALCULE,
            )

        cycle = {
            "id": cycle_id,
            "periodLabel": period_label,
            "payDate": pay_date.isoformat(),
            "startDate": pay_date.replace(day=1).isoformat(),
            "endDate": pay_date.isoformat(),
            "payslips": clean_bulletins,
            "totalGrossCents": total_gross,
            "totalNetCents": total_net,
            "totalEmployerCostCents": total_employer_cost,
            "status": "payé" if immediate else "validé",
            "bankAccountId": str(bank_account_sql.id) if bank_account_sql else None,
            "journalEntryId": entry_id,
        }

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Cycle de paie",
            entity_id=cycle_id,
            entity_label=period_label,
            after_summary=f"{len(clean_bulletins)} bulletin(s), {total_net} centimes nets comptabilisés",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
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
        synchroniser_entreprise_snapshot_depuis_sql(cycle.entreprise)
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
        synchroniser_entreprise_snapshot_depuis_sql(cycle.entreprise)
        return Response(CyclePaieSerializer(cycle).data)


class DemandeCongeViewSet(BaseEntrepriseViewSet):
    queryset = DemandeConge.objects.select_related("employee")
    serializer_class = DemandeCongeSerializer
    permission_classes = [PeutGererTempsEtProjets]
    filterset_fields = ["status", "type", "employee"]

    @staticmethod
    def _normaliser_donnees(brut):
        data = deepcopy(brut) if isinstance(brut, dict) else {}
        mapping = {
            "employeeId": "employee",
            "startDate": "start_date",
            "endDate": "end_date",
            "daysCount": "days_count",
        }
        for camel, snake in mapping.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)
        return data

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        donnees = self._normaliser_donnees(request.data)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        demande = serializer.save(entreprise=entreprise)
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(DemandeCongeSerializer(demande).data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def perform_destroy(self, instance):
        if instance.status in {DemandeConge.Statut.APPROUVE, DemandeConge.Statut.REFUSE}:
            raise ValidationError("Une demande de congé déjà décidée est verrouillée.")
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        id_suppr = str(instance.id)
        super().perform_destroy(instance)
        synchroniser_entreprise_snapshot_depuis_sql(
            entreprise,
            supprimer_cles={"leaveRequests": {id_suppr}},
        )

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def approuver(self, request, pk=None):
        if request.membre_entreprise.role not in ROLES_PAIE_RH:
            return Response({"detail": "Rôle insuffisant pour approuver un congé."}, status=status.HTTP_403_FORBIDDEN)
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        demande = DemandeConge.objects.select_for_update().get(pk=self.get_object().pk)
        if demande.status != DemandeConge.Statut.EN_ATTENTE:
            return Response(
                {"detail": f"Cette demande ne peut pas être approuvée depuis le statut « {demande.status} »."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        employe = Employe.objects.select_for_update().get(pk=demande.employee_id)
        demande.status = DemandeConge.Statut.APPROUVE
        demande.save(update_fields=["status"])
        if demande.type == DemandeConge.TypeConge.ANNUEL:
            solde_actuel = Decimal(str(employe.leave_balance_days or 0))
            jours = Decimal(str(demande.days_count or 0))
            employe.leave_balance_days = max(Decimal("0"), solde_actuel - jours)
            employe.save(update_fields=["leave_balance_days"])
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Demande de congé",
            entity_id=str(demande.id),
            entity_label=f"{employe.first_name} {employe.last_name}".strip(),
            after_summary=f"Approuvée ({demande.days_count} j)",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(DemandeCongeSerializer(demande).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def refuser(self, request, pk=None):
        if request.membre_entreprise.role not in ROLES_PAIE_RH:
            return Response({"detail": "Rôle insuffisant pour refuser un congé."}, status=status.HTTP_403_FORBIDDEN)
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        demande = DemandeConge.objects.select_for_update().get(pk=self.get_object().pk)
        if demande.status != DemandeConge.Statut.EN_ATTENTE:
            return Response(
                {"detail": f"Cette demande ne peut pas être refusée depuis le statut « {demande.status} »."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        demande.status = DemandeConge.Statut.REFUSE
        demande.save(update_fields=["status"])
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.REFUS,
            entity_type="Demande de congé",
            entity_id=str(demande.id),
            entity_label=str(demande.employee),
            after_summary="Refusée",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(DemandeCongeSerializer(demande).data)


class ProjetViewSet(BaseEntrepriseViewSet):
    queryset = Projet.objects.prefetch_related("tasks")
    serializer_class = ProjetSerializer
    permission_classes = [PeutGererTempsEtProjets]
    filterset_fields = ["status"]

    @staticmethod
    def _normaliser_donnees(brut, entreprise):
        data = deepcopy(brut) if isinstance(brut, dict) else {}
        mapping = {
            "customerId": "customer_id",
            "startDate": "start_date",
            "endDate": "end_date",
            "budgetRevenueCents": "budget_revenue_cents",
            "budgetCostCents": "budget_cost_cents",
            "hourlyRateCents": "hourly_rate_cents",
            "progressPercent": "progress_percent",
        }
        for camel, snake in mapping.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)
        if data.get("code"):
            data["code"] = str(data["code"]).strip().upper()[:32]
        if data.get("customer_id") and not parse_uuid(data.get("customer_id")):
            from apps.ventes.views import DocumentVenteViewSet

            data["customer_id"] = DocumentVenteViewSet()._resoudre_client_legacy(data["customer_id"], entreprise)
        if isinstance(data.get("tasks"), list):
            taches_norm = []
            for t in data["tasks"]:
                if not isinstance(t, dict):
                    continue
                tn = dict(t)
                if "assigneeName" in tn and "assignee_name" not in tn:
                    tn["assignee_name"] = tn.pop("assigneeName")
                if "estimatedHours" in tn and "estimated_hours" not in tn:
                    tn["estimated_hours"] = tn.pop("estimatedHours")
                if "loggedHours" in tn and "logged_hours" not in tn:
                    tn["logged_hours"] = tn.pop("loggedHours")
                taches_norm.append(tn)
            data["tasks"] = taches_norm
        return data

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        donnees = self._normaliser_donnees(request.data, entreprise)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        projet = serializer.save(entreprise=entreprise)
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Projet",
            entity_id=str(projet.id),
            entity_label=f"{projet.code} — {projet.name}",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(ProjetSerializer(projet).data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        donnees = self._normaliser_donnees(request.data, entreprise)
        serializer = self.get_serializer(instance, data=donnees, partial=partial)
        serializer.is_valid(raise_exception=True)
        projet = serializer.save()
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(ProjetSerializer(projet).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def taches(self, request, pk=None):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        projet = Projet.objects.select_for_update().get(pk=self.get_object().pk)
        brut = deepcopy(request.data) if isinstance(request.data, dict) else {}
        if "assigneeName" in brut and "assignee_name" not in brut:
            brut["assignee_name"] = brut.pop("assigneeName")
        if "estimatedHours" in brut and "estimated_hours" not in brut:
            brut["estimated_hours"] = brut.pop("estimatedHours")
        if "loggedHours" in brut and "logged_hours" not in brut:
            brut["logged_hours"] = brut.pop("loggedHours")
        serializer = TacheProjetSerializer(data=brut)
        serializer.is_valid(raise_exception=True)
        tache = TacheProjet.objects.create(project=projet, **serializer.validated_data)
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(TacheProjetSerializer(tache).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def facturer_heures(self, request, pk=None):
        if request.membre_entreprise.role not in (ROLES_VENTES | ROLES_PAIE_RH):
            return Response({"detail": "Rôle insuffisant pour facturer les heures du projet."}, status=status.HTTP_403_FORBIDDEN)

        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        projet = Projet.objects.select_for_update().get(pk=self.get_object().pk)

        qs_saisies = SaisieTemps.objects.select_for_update().filter(
            entreprise=projet.entreprise,
            project=projet,
            is_billable=True,
            is_billed=False,
        )

        payload_req = request.data if isinstance(request.data, dict) else {}
        ids_demandes = (
            payload_req.get("time_entry_ids")
            if "time_entry_ids" in payload_req
            else payload_req.get("timeEntryIds")
        )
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

        mode = str(payload_req.get("mode") or "brouillon").strip().lower()
        est_validee = mode == "validee"
        prefixe = projet.entreprise.invoice_prefix or "FAC"
        numero = generer_prochain_numero_document_vente(projet.entreprise, prefixe=prefixe)

        try:
            lignes_calculees = [(s, calculer_montant_temps_decimal(s.hours, s.hourly_rate_cents)) for s in saisies]
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        taux_taxe = (
            TauxTaxe.objects.filter(entreprise=entreprise, id=client.default_tax_id, is_active=True).first()
            if client.default_tax_id
            else None
        )
        taux_pct = Decimal(str(taux_taxe.rate_percent)) if (taux_taxe and not taux_taxe.is_withholding) else Decimal("0")

        total_ht = 0
        total_taxes = 0
        lignes_a_creer = []
        for s, montant in lignes_calculees:
            tax_ligne = arrondir_centimes((Decimal(montant) * taux_pct) / Decimal("100")) if taux_pct > 0 else 0
            total_ht += montant
            total_taxes += tax_ligne
            lignes_a_creer.append((s, montant, tax_ligne, montant + tax_ligne))

        dt_fact = parse_date_iso(payload_req.get("date"))
        dt_ech = dt_fact + timedelta(days=max(0, int(client.payment_terms_days or 30)))

        facture = DocumentVente.objects.create(
            entreprise=projet.entreprise,
            type=DocumentVente.TypeDocument.FACTURE,
            number=numero,
            customer=client,
            date=dt_fact,
            due_date=dt_ech,
            currency=client.currency,
            subtotal_cents=total_ht,
            tax_total_cents=total_taxes,
            total_cents=total_ht + total_taxes,
            status=DocumentVente.Statut.ENVOYEE if est_validee else DocumentVente.Statut.BROUILLON,
            notes=f"Facturation heures projet {projet.code} - {projet.name}",
        )
        for s, montant, tax_ligne, total_ligne in lignes_a_creer:
            LigneDocumentVente.objects.create(
                document=facture,
                description=f"{projet.code} — {s.description} ({s.hours} h · {s.date})"[:255],
                quantity=s.hours,
                unit_price_cents=s.hourly_rate_cents,
                tax_rate_id=taux_taxe.id if taux_taxe else None,
                project_id=projet.id,
                subtotal_cents=montant,
                tax_cents=tax_ligne,
                total_cents=total_ligne,
            )
            s.is_billed = True
            s.invoice_id = facture.id
            s.save(update_fields=["is_billed", "invoice_id"])

        if est_validee:
            from apps.ventes.views import DocumentVenteViewSet

            DocumentVenteViewSet()._comptabiliser_document(facture, request)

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
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(
            {
                "ok": True,
                "invoice_id": str(facture.id),
                "invoiceId": str(facture.id),
                "invoice_number": facture.number,
                "invoiceNumber": facture.number,
                "status": facture.status,
                "total_cents": facture.total_cents,
                "totalCents": facture.total_cents,
                "billed_entries": len(saisies),
            },
            status=status.HTTP_201_CREATED,
        )


class SaisieTempsViewSet(BaseEntrepriseViewSet):
    queryset = SaisieTemps.objects.select_related("project", "employee")
    serializer_class = SaisieTempsSerializer
    permission_classes = [PeutGererTempsEtProjets]
    filterset_fields = ["project", "employee", "is_billable", "is_billed"]

    @staticmethod
    def _normaliser_donnees(brut, entreprise):
        data = deepcopy(brut) if isinstance(brut, dict) else {}
        mapping = {
            "projectId": "project",
            "taskId": "task_id",
            "employeeId": "employee",
            "hourlyRateCents": "hourly_rate_cents",
            "isBillable": "is_billable",
        }
        for camel, snake in mapping.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)
        if data.get("task_id") == "":
            data["task_id"] = None
        if "hourly_rate_cents" not in data and data.get("project"):
            proj = Projet.objects.filter(entreprise=entreprise, id=parse_uuid(data["project"])).first()
            if proj is not None:
                data["hourly_rate_cents"] = int(proj.hourly_rate_cents or 0)
        return data

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        donnees = self._normaliser_donnees(request.data, entreprise)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        saisie = serializer.save(entreprise=entreprise)
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Saisie de temps",
            entity_id=str(saisie.id),
            entity_label=f"{saisie.project.code} ({saisie.hours} h)",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(SaisieTempsSerializer(saisie).data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=["post"], url_path="feuille-hebdo")
    @transaction.atomic
    def feuille_hebdo(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        brut = request.data if isinstance(request.data, dict) else {}
        proj_id = parse_uuid(brut.get("projectId") or brut.get("project_id"))
        emp_id = parse_uuid(brut.get("employeeId") or brut.get("employee_id"))
        projet = Projet.objects.filter(entreprise=entreprise, id=proj_id).first() if proj_id else None
        employe = Employe.objects.filter(entreprise=entreprise, id=emp_id).first() if emp_id else None
        if projet is None or employe is None:
            return Response({"detail": "Projet ou employé introuvable dans l'entreprise active."}, status=status.HTTP_400_BAD_REQUEST)

        entries = brut.get("entries") or []
        if not isinstance(entries, list):
            return Response({"detail": "Format des entrées hebdomadaires invalide."}, status=status.HTTP_400_BAD_REQUEST)

        creees = []
        for item in entries:
            if not isinstance(item, dict):
                continue
            try:
                heures = Decimal(str(item.get("hours") or "0").replace(",", "."))
            except (InvalidOperation, ValueError):
                continue
            if heures <= 0:
                continue
            dt_saisie = parse_date_iso(item.get("date"))
            desc = str(item.get("description") or "Feuille de temps hebdomadaire").strip()[:255]
            saisie = SaisieTemps.objects.create(
                entreprise=entreprise,
                project=projet,
                employee=employe,
                date=dt_saisie,
                hours=heures.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP),
                hourly_rate_cents=int(projet.hourly_rate_cents or 0),
                description=desc or "Feuille de temps hebdomadaire",
                is_billable=bool(item.get("isBillable", item.get("is_billable", True))),
            )
            creees.append(saisie)

        if not creees:
            return Response(
                {"detail": "Saisissez au moins une journée avec un nombre d'heures supérieur à 0."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Feuille de temps hebdomadaire",
            entity_id=str(projet.id),
            entity_label=f"{projet.code} ({len(creees)} jour(s))",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(
            {"ok": True, "createdCount": len(creees), "entries": SaisieTempsSerializer(creees, many=True).data},
            status=status.HTTP_201_CREATED,
        )

    @transaction.atomic
    def perform_destroy(self, instance):
        if instance.is_billed:
            raise ValidationError("Une saisie d'heures déjà facturée est verrouillée et ne peut pas être supprimée.")
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        id_suppr = str(instance.id)
        super().perform_destroy(instance)
        synchroniser_entreprise_snapshot_depuis_sql(
            entreprise,
            supprimer_cles={"timeEntries": {id_suppr}},
        )


class TacheInterneViewSet(BaseEntrepriseViewSet):
    queryset = TacheInterne.objects.all()
    serializer_class = TacheInterneSerializer
    permission_classes = [PeutGererTempsEtProjets]
    filterset_fields = ["status", "priority", "linked_type"]
    search_fields = ["title", "description", "assignee_name", "linked_label"]

    @staticmethod
    def _normaliser_donnees(brut):
        data = deepcopy(brut) if isinstance(brut, dict) else {}
        mapping = {
            "dueDate": "due_date",
            "assigneeName": "assignee_name",
            "linkedType": "linked_type",
            "linkedLabel": "linked_label",
        }
        for camel, snake in mapping.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)
        return data

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        serializer = self.get_serializer(data=self._normaliser_donnees(request.data))
        serializer.is_valid(raise_exception=True)
        tache = serializer.save(entreprise=entreprise)
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(TacheInterneSerializer(tache).data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        serializer = self.get_serializer(instance, data=self._normaliser_donnees(request.data), partial=partial)
        serializer.is_valid(raise_exception=True)
        tache = serializer.save()
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(TacheInterneSerializer(tache).data)

    @transaction.atomic
    def perform_destroy(self, instance):
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        id_suppr = str(instance.id)
        super().perform_destroy(instance)
        synchroniser_entreprise_snapshot_depuis_sql(
            entreprise,
            supprimer_cles={"internalTasks": {id_suppr}},
        )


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
            synchroniser_entreprise_snapshot_depuis_sql(entreprise)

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

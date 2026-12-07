"""Vues DRF paie & projets : employés, cycles de paie validés, congés et facturation d'heures."""
import uuid
from django.db import transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from apps.banque.models import CompteBancaire
from apps.noyau.models import Entreprise, JournalAudit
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
    search_fields = ["code", "first_name", "last_name", "department"]


class CyclePaieViewSet(BaseEntrepriseViewSet):
    queryset = CyclePaie.objects.prefetch_related("payslips")
    serializer_class = CyclePaieSerializer
    permission_classes = [PeutGererPaieRH]
    filterset_fields = ["status", "period_label"]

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

"""Modèles comptables : plan comptable, écritures scellées SHA-256, immobilisations, budgets et étalements."""
from datetime import date as dt_date
import hashlib
import json
import uuid
from django.core.exceptions import ValidationError
from django.db import models, transaction
from apps.noyau.devises import valider_code_devise_iso
from apps.noyau.models import Entreprise, ModeleEntreprise, PeriodeFiscale


class CompteComptable(ModeleEntreprise):
    class Nature(models.TextChoices):
        ACTIF = "actif", "Actif"
        PASSIF = "passif", "Passif"
        CAPITAUX = "capitaux", "Capitaux propres"
        PRODUITS = "produits", "Produits"
        CHARGES = "charges", "Charges"

    code = models.CharField(max_length=20)
    name = models.CharField(max_length=160)
    type = models.CharField(max_length=32)
    nature = models.CharField(max_length=16, choices=Nature.choices)
    normal_balance = models.CharField(max_length=8, default="debit")
    parent_code = models.CharField(max_length=20, blank=True, default="")
    currency = models.CharField(max_length=3, default="USD", validators=[valider_code_devise_iso])
    is_active = models.BooleanField(default=True)
    is_system = models.BooleanField(default=False)
    description = models.TextField(blank=True, default="")

    class Meta:
        unique_together = [("entreprise", "code")]
        ordering = ["code"]


class EcritureComptable(ModeleEntreprise):
    class Journal(models.TextChoices):
        VE = "VE", "Ventes"
        AC = "AC", "Achats"
        BQ = "BQ", "Banque & Caisse"
        OD = "OD", "Opérations Diverses"
        PA = "PA", "Paie"
        IM = "IM", "Immobilisations & Stocks"
        AN = "AN", "À-Nouveaux"

    class Statut(models.TextChoices):
        VALIDEE = "validée", "Validée"
        EXTOURNEE = "extournée", "Extournée"

    entry_number = models.CharField(max_length=40)
    date = models.DateField()
    journal = models.CharField(max_length=4, choices=Journal.choices)
    reference = models.CharField(max_length=120, blank=True, default="")
    memo = models.TextField(blank=True, default="")
    status = models.CharField(max_length=16, choices=Statut.choices, default=Statut.VALIDEE)
    reversed_by_id = models.UUIDField(null=True, blank=True)
    reverses_entry_id = models.UUIDField(null=True, blank=True)
    source_type = models.CharField(max_length=40, default="ecriture_manuelle")
    source_id = models.CharField(max_length=64, blank=True, default="")
    is_recurring = models.BooleanField(default=False)
    recurring_frequency = models.CharField(max_length=24, blank=True, default="")
    created_by = models.CharField(max_length=120)
    chain_index = models.PositiveIntegerField(default=0)
    previous_hash = models.CharField(max_length=64, default="GENESIS")
    hash = models.CharField(max_length=64, blank=True, default="")

    class Meta:
        unique_together = [("entreprise", "entry_number")]
        ordering = ["-date", "-chain_index"]

    @classmethod
    def verifier_periode_ouverte(cls, entreprise: Entreprise, date_ecriture):
        if isinstance(date_ecriture, str):
            try:
                date_ecriture = dt_date.fromisoformat(date_ecriture[:10])
            except ValueError as exc:
                raise ValidationError("Date d'écriture comptable invalide.") from exc

        periodes = PeriodeFiscale.objects.filter(entreprise=entreprise)
        if not periodes.exists():
            raise ValidationError(
                "Écriture refusée : aucune période fiscale n'est configurée pour cette entreprise."
            )
        couvrantes = periodes.filter(start_date__lte=date_ecriture, end_date__gte=date_ecriture)
        if not couvrantes.exists():
            raise ValidationError(
                f"Écriture refusée : la date {date_ecriture} est hors de toute période fiscale configurée."
            )
        periode_bloquee = couvrantes.filter(is_locked=True).first()
        if periode_bloquee:
            raise ValidationError(f"Écriture refusée : la période « {periode_bloquee.name} » est verrouillée.")

    @classmethod
    @transaction.atomic
    def comptabiliser_avec_lignes(cls, *, entreprise: Entreprise, lignes_data: list[dict], **kwargs) -> "EcritureComptable":
        cls.verifier_periode_ouverte(entreprise, kwargs["date"])

        lignes_actives = []
        for ligne in lignes_data:
            debit = int(ligne.get("debit_cents", 0) or 0)
            credit = int(ligne.get("credit_cents", 0) or 0)
            if debit < 0 or credit < 0:
                raise ValidationError("Les montants débit et crédit d'une ligne ne peuvent pas être négatifs.")
            if debit > 0 and credit > 0:
                raise ValidationError("Une même ligne comptable ne peut pas porter simultanément un débit et un crédit.")
            compte = ligne.get("account")
            if compte is not None and str(compte.entreprise_id) != str(entreprise.id):
                raise ValidationError("Un compte comptable utilisé n'appartient pas à l'entreprise active.")
            if debit > 0 or credit > 0:
                lignes_actives.append(ligne)

        if len(lignes_actives) < 2:
            raise ValidationError("Une écriture comptable valide doit comporter au moins deux lignes non nulles.")
        total_debit = sum(int(l.get("debit_cents", 0)) for l in lignes_actives)
        total_credit = sum(int(l.get("credit_cents", 0)) for l in lignes_actives)
        if total_debit <= 0 or total_debit != total_credit:
            raise ValidationError(f"Écriture déséquilibrée : débit={total_debit} cts, crédit={total_credit} cts.")

        dernier = cls.objects.select_for_update().filter(entreprise=entreprise).order_by("-chain_index").first()
        index_suivant = (dernier.chain_index + 1) if dernier else 0
        prev_hash = dernier.hash if dernier and dernier.hash else "GENESIS"

        ecriture = cls(
            entreprise=entreprise,
            chain_index=index_suivant,
            previous_hash=prev_hash,
            **kwargs,
        )
        ecriture._creation_via_service = True
        ecriture.save(force_insert=True)
        for line_index, ligne in enumerate(lignes_actives):
            LigneEcriture.objects.create(ecriture=ecriture, line_index=line_index, **ligne)

        charge = json.dumps(
            {
                "chain_index": index_suivant,
                "previous_hash": prev_hash,
                "entry_number": ecriture.entry_number,
                "date": str(ecriture.date),
                "journal": ecriture.journal,
                "lines": [
                    {
                        "account_code": l["account_code"],
                        "debit_cents": int(l.get("debit_cents", 0)),
                        "credit_cents": int(l.get("credit_cents", 0)),
                    }
                    for l in lignes_actives
                ],
            },
            sort_keys=True,
            ensure_ascii=False,
        )
        ecriture.hash = hashlib.sha256(charge.encode("utf-8")).hexdigest()
        ecriture.save(update_fields=["hash"])
        return ecriture

    def save(self, *args, **kwargs):
        if self._state.adding and not getattr(self, "_creation_via_service", False):
            raise ValidationError(
                "Une écriture comptable doit être créée par le service de comptabilisation afin de vérifier son équilibre."
            )
        if not self._state.adding:
            update_fields = set(kwargs.get("update_fields") or [])
            actuelle = EcritureComptable.objects.filter(pk=self.pk).values("hash", "status").first()
            if actuelle:
                if update_fields == {"hash"} and not actuelle["hash"] and self.hash:
                    return super().save(*args, **kwargs)
                if (
                    update_fields
                    and update_fields <= {"status", "reversed_by_id"}
                    and actuelle["status"] == self.Statut.VALIDEE
                    and self.status == self.Statut.EXTOURNEE
                ):
                    return super().save(*args, **kwargs)
                raise ValidationError(
                    "Une écriture comptable scellée est immuable et ne peut pas être modifiée ; utilisez une extourne."
                )
        return super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValidationError(
            "Une écriture comptable scellée est immuable et ne peut pas être supprimée ; utilisez une extourne."
        )


class LigneEcriture(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    ecriture = models.ForeignKey(EcritureComptable, on_delete=models.CASCADE, related_name="lines")
    account = models.ForeignKey(CompteComptable, on_delete=models.PROTECT)
    line_index = models.PositiveSmallIntegerField(default=0)
    account_code = models.CharField(max_length=20)
    account_name = models.CharField(max_length=160)
    description = models.CharField(max_length=255, blank=True, default="")
    debit_cents = models.BigIntegerField(default=0)
    credit_cents = models.BigIntegerField(default=0)
    currency = models.CharField(max_length=3, default="USD", validators=[valider_code_devise_iso])
    foreign_amount_cents = models.BigIntegerField(null=True, blank=True)
    exchange_rate = models.DecimalField(max_digits=14, decimal_places=6, null=True, blank=True)
    contact_id = models.CharField(max_length=64, blank=True, default="")
    contact_name = models.CharField(max_length=160, blank=True, default="")
    cost_center_id = models.CharField(max_length=64, blank=True, default="")
    location_id = models.CharField(max_length=64, blank=True, default="")
    project_id = models.CharField(max_length=64, blank=True, default="")
    tax_rate_id = models.CharField(max_length=64, blank=True, default="")

    class Meta:
        ordering = ["line_index", "id"]
        constraints = [
            models.CheckConstraint(
                check=(
                    models.Q(debit_cents__gte=0)
                    & models.Q(credit_cents__gte=0)
                    & ~(
                        models.Q(debit_cents__gt=0)
                        & models.Q(credit_cents__gt=0)
                    )
                ),
                name="compta_ligne_un_sens_montant",
            )
        ]

    def save(self, *args, **kwargs):
        if not self._state.adding:
            raise ValidationError("Une ligne d'écriture comptable scellée est immuable.")
        if self.ecriture_id and self.ecriture.hash:
            raise ValidationError("Impossible d'ajouter une ligne à une écriture comptable déjà scellée.")
        return super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValidationError("Impossible de supprimer une ligne d'écriture comptable scellée.")


class Immobilisation(ModeleEntreprise):
    code = models.CharField(max_length=32)
    name = models.CharField(max_length=160)
    category = models.CharField(max_length=80)
    acquisition_date = models.DateField()
    acquisition_cost_cents = models.BigIntegerField()
    residual_value_cents = models.BigIntegerField(default=0)
    useful_life_years = models.PositiveSmallIntegerField()
    method = models.CharField(max_length=16, default="lineaire")
    asset_account_id = models.CharField(max_length=64)
    accumulated_dep_account_id = models.CharField(max_length=64)
    expense_dep_account_id = models.CharField(max_length=64)
    accumulated_dep_cents = models.BigIntegerField(default=0)
    status = models.CharField(max_length=16, default="en_service")
    disposal_date = models.DateField(null=True, blank=True)
    disposal_amount_cents = models.BigIntegerField(null=True, blank=True)


class LigneBudget(ModeleEntreprise):
    fiscal_year = models.CharField(max_length=32)
    account = models.ForeignKey(CompteComptable, on_delete=models.CASCADE)
    cost_center_id = models.CharField(max_length=64, blank=True, default="")
    project_id = models.CharField(max_length=64, blank=True, default="")
    monthly_amounts_cents = models.JSONField(default=list)


class CalendrierEtalement(ModeleEntreprise):
    code = models.CharField(max_length=40)
    kind = models.CharField(max_length=32)
    label = models.CharField(max_length=180)
    source_doc_number = models.CharField(max_length=64, blank=True, default="")
    total_amount_cents = models.BigIntegerField()
    start_date = models.DateField()
    months_count = models.PositiveSmallIntegerField()
    balance_account_id = models.CharField(max_length=64)
    recognition_account_id = models.CharField(max_length=64)
    installments = models.JSONField(default=list)
    status = models.CharField(max_length=16, default="en_cours")


class TacheRevisionComptable(ModeleEntreprise):
    category = models.CharField(max_length=64)
    title = models.CharField(max_length=200)
    is_completed = models.BooleanField(default=False)
    assigned_to = models.CharField(max_length=120)
    due_date = models.DateField()


class CommentaireComptable(ModeleEntreprise):
    target_type = models.CharField(max_length=64)
    target_id = models.CharField(max_length=64)
    target_label = models.CharField(max_length=160)
    author_name = models.CharField(max_length=120)
    message = models.TextField()
    is_resolved = models.BooleanField(default=False)


class VueRapportEnregistree(ModeleEntreprise):
    name = models.CharField(max_length=160)
    report_tab = models.CharField(max_length=32)
    start_date = models.DateField()
    end_date = models.DateField()
    cost_center_id = models.CharField(max_length=64, blank=True, default="")
    location_id = models.CharField(max_length=64, blank=True, default="")
    compare_prior = models.BooleanField(default=False)
    show_percent_of_revenue = models.BooleanField(default=False)

    class Meta:
        ordering = ["name", "id"]

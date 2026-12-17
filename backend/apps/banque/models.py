"""Modèles banque : comptes, transactions importées, règles d'imputation, rapprochement et chèques."""
from django.db import models
from django.utils import timezone

from apps.noyau.devises import valider_code_devise_iso
from apps.noyau.models import ModeleEntreprise


class CompteBancaire(ModeleEntreprise):
    class TypeCompte(models.TextChoices):
        COURANT = "courant", "Compte courant"
        EPARGNE = "epargne", "Compte épargne"
        CAISSE = "caisse", "Caisse / Coffre"
        MOBILE_MONEY = "mobile_money", "Mobile Money / Portefeuille électronique"

    name = models.CharField(max_length=140)
    bank_name = models.CharField(max_length=140)
    account_number_masked = models.CharField(max_length=64)
    type = models.CharField(max_length=20, choices=TypeCompte.choices, default=TypeCompte.COURANT)
    currency = models.CharField(max_length=3, default="USD", validators=[valider_code_devise_iso])
    gl_account_id = models.UUIDField()
    opening_balance_cents = models.BigIntegerField(default=0)
    last_synced_at = models.DateTimeField(default=timezone.now)
    is_simulated_connected = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]

    def __str__(self) -> str:
        return f"{self.name} ({self.currency})"


class TransactionBancaire(ModeleEntreprise):
    class Statut(models.TextChoices):
        A_CATEGORISER = "à_catégoriser", "À catégoriser"
        CATEGORISEE = "catégorisée", "Catégorisée"
        RAPPROCHEE = "rapprochée", "Rapprochée"
        EXCLUE = "exclue", "Exclue"

    bank_account = models.ForeignKey(CompteBancaire, on_delete=models.CASCADE, related_name="transactions")
    date = models.DateField(default=timezone.localdate)
    description = models.CharField(max_length=255)
    payee_name = models.CharField(max_length=180, blank=True, default="")
    amount_cents = models.BigIntegerField()  # positif = entrée, négatif = sortie
    currency = models.CharField(max_length=3, default="USD", validators=[valider_code_devise_iso])
    status = models.CharField(max_length=20, choices=Statut.choices, default=Statut.A_CATEGORISER)
    suggested_account_id = models.UUIDField(null=True, blank=True)
    suggested_contact_id = models.UUIDField(null=True, blank=True)
    suggested_tax_rate_id = models.UUIDField(null=True, blank=True)
    matched_doc_id = models.UUIDField(null=True, blank=True)
    matched_doc_type = models.CharField(max_length=32, blank=True, default="")
    category_account_id = models.UUIDField(null=True, blank=True)
    tax_rate_id = models.UUIDField(null=True, blank=True)
    journal_entry_id = models.UUIDField(null=True, blank=True)
    reconciliation_id = models.UUIDField(null=True, blank=True)
    reference = models.CharField(max_length=120, blank=True, default="")

    class Meta:
        ordering = ["-date", "-created_at"]


class RegleBancaire(ModeleEntreprise):
    class Direction(models.TextChoices):
        ENTREE = "entrée", "Entrée"
        SORTIE = "sortie", "Sortie"
        LES_DEUX = "les_deux", "Entrée et sortie"

    class ChampCible(models.TextChoices):
        DESCRIPTION = "description", "Description"
        PAYEE = "payee", "Bénéficiaire / Payeur"

    class Operateur(models.TextChoices):
        CONTIENT = "contient", "Contient"
        COMMENCE_PAR = "commence_par", "Commence par"
        EGAL = "egal", "Est égal à"

    name = models.CharField(max_length=140)
    priority = models.PositiveIntegerField(default=10)
    direction = models.CharField(max_length=16, choices=Direction.choices, default=Direction.LES_DEUX)
    match_field = models.CharField(max_length=16, choices=ChampCible.choices, default=ChampCible.DESCRIPTION)
    match_operator = models.CharField(max_length=16, choices=Operateur.choices, default=Operateur.CONTIENT)
    match_value = models.CharField(max_length=180)
    assign_account_id = models.UUIDField()
    assign_tax_rate_id = models.UUIDField(null=True, blank=True)
    assign_contact_id = models.UUIDField(null=True, blank=True)
    auto_apply = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["priority", "name"]


class RapprochementBancaire(ModeleEntreprise):
    class Statut(models.TextChoices):
        EN_COURS = "en_cours", "En cours"
        CLOTURE = "clôturé", "Clôturé"

    bank_account = models.ForeignKey(CompteBancaire, on_delete=models.PROTECT, related_name="rapprochements")
    statement_date = models.DateField(default=timezone.localdate)
    opening_balance_cents = models.BigIntegerField(default=0)
    statement_ending_balance_cents = models.BigIntegerField(default=0)
    cleared_transaction_ids = models.JSONField(default=list, blank=True)
    status = models.CharField(max_length=16, choices=Statut.choices, default=Statut.EN_COURS)
    closed_at = models.DateTimeField(null=True, blank=True)
    closed_by = models.CharField(max_length=140, blank=True, default="")

    class Meta:
        ordering = ["-statement_date", "-created_at"]


class ChequeEmis(ModeleEntreprise):
    class Statut(models.TextChoices):
        EMIS = "émis", "Émis"
        ENCAISSE = "encaissé", "Encaissé"
        ANNULE = "annulé", "Annulé"

    check_number = models.CharField(max_length=48)
    bank_account = models.ForeignKey(CompteBancaire, on_delete=models.PROTECT, related_name="cheques")
    date = models.DateField(default=timezone.localdate)
    payee_name = models.CharField(max_length=180)
    vendor_id = models.UUIDField(null=True, blank=True)
    amount_cents = models.BigIntegerField()
    memo = models.CharField(max_length=255, blank=True, default="")
    status = models.CharField(max_length=16, choices=Statut.choices, default=Statut.EMIS)
    journal_entry_id = models.UUIDField(null=True, blank=True)

    class Meta:
        unique_together = [("entreprise", "check_number")]
        ordering = ["-date", "-created_at"]

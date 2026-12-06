"""Modèles achats : fournisseurs, bons de commande, réceptions, factures fournisseurs, dépenses et notes de frais."""
import uuid
from django.db import models
from django.utils import timezone

from apps.noyau.devises import valider_code_devise_iso
from apps.noyau.models import ModeleEntreprise


class Fournisseur(ModeleEntreprise):
    code = models.CharField(max_length=32)
    name = models.CharField(max_length=180)
    email = models.EmailField(blank=True, default="")
    phone = models.CharField(max_length=60, blank=True, default="")
    address = models.TextField(blank=True, default="")
    city = models.CharField(max_length=80, blank=True, default="")
    nif = models.CharField(max_length=60, blank=True, default="")
    payment_terms_days = models.PositiveSmallIntegerField(default=30)
    currency = models.CharField(max_length=3, default="USD", validators=[valider_code_devise_iso])
    default_expense_account_id = models.UUIDField(null=True, blank=True)
    default_tax_id = models.UUIDField(null=True, blank=True)
    subject_to_withholding = models.BooleanField(default=False)
    is_contractor = models.BooleanField(default=False)
    notes = models.TextField(blank=True, default="")
    custom_fields = models.JSONField(default=dict, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        unique_together = [("entreprise", "code")]
        ordering = ["name"]

    def __str__(self) -> str:
        return f"{self.code} - {self.name}"


class BonCommandeAchat(ModeleEntreprise):
    class Statut(models.TextChoices):
        BROUILLON = "brouillon", "Brouillon"
        ENVOYE = "envoyé", "Envoyé"
        PARTIELLEMENT_RECU = "partiellement_reçu", "Partiellement reçu"
        RECU = "reçu", "Reçu"
        FACTURE = "facturé", "Facturé"
        ANNULE = "annulé", "Annulé"

    number = models.CharField(max_length=48)
    vendor = models.ForeignKey(Fournisseur, on_delete=models.PROTECT, related_name="bons_commande")
    warehouse_id = models.UUIDField(null=True, blank=True)
    location_id = models.UUIDField(null=True, blank=True)
    date = models.DateField(default=timezone.localdate)
    expected_date = models.DateField(default=timezone.localdate)
    currency = models.CharField(max_length=3, default="USD", validators=[valider_code_devise_iso])
    exchange_rate = models.DecimalField(max_digits=14, decimal_places=6, default=1)
    subtotal_cents = models.BigIntegerField(default=0)
    tax_total_cents = models.BigIntegerField(default=0)
    total_cents = models.BigIntegerField(default=0)
    status = models.CharField(max_length=24, choices=Statut.choices, default=Statut.BROUILLON)
    converted_bill_id = models.UUIDField(null=True, blank=True)
    notes = models.TextField(blank=True, default="")

    class Meta:
        unique_together = [("entreprise", "number")]
        ordering = ["-date", "-created_at"]


class LigneBonCommande(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    purchase_order = models.ForeignKey(BonCommandeAchat, on_delete=models.CASCADE, related_name="lines")
    product_id = models.UUIDField(null=True, blank=True)
    description = models.CharField(max_length=255)
    qty_ordered = models.DecimalField(max_digits=14, decimal_places=3, default=1)
    qty_received = models.DecimalField(max_digits=14, decimal_places=3, default=0)
    unit_cost_cents = models.BigIntegerField(default=0)
    tax_rate_id = models.UUIDField(null=True, blank=True)
    account_id = models.UUIDField(null=True, blank=True)


class ReceptionMarchandise(ModeleEntreprise):
    number = models.CharField(max_length=48)
    purchase_order = models.ForeignKey(BonCommandeAchat, on_delete=models.PROTECT, related_name="receptions")
    purchase_order_number = models.CharField(max_length=48)
    vendor = models.ForeignKey(Fournisseur, on_delete=models.PROTECT, related_name="receptions")
    warehouse_id = models.UUIDField(null=True, blank=True)
    date = models.DateField(default=timezone.localdate)
    items = models.JSONField(default=list, blank=True)
    total_value_base_cents = models.BigIntegerField(default=0)
    journal_entry_id = models.UUIDField(null=True, blank=True)

    class Meta:
        unique_together = [("entreprise", "number")]
        ordering = ["-date", "-created_at"]


class DocumentAchat(ModeleEntreprise):
    class TypeDocument(models.TextChoices):
        BON_COMMANDE = "bon_commande", "Bon de commande"
        FACTURE_FOURNISSEUR = "facture_fournisseur", "Facture fournisseur"
        DEPENSE = "depense", "Dépense"
        AVOIR_FOURNISSEUR = "avoir_fournisseur", "Avoir fournisseur"

    class Statut(models.TextChoices):
        BROUILLON = "brouillon", "Brouillon"
        A_APPROUVER = "à_approuver", "À approuver"
        APPROUVEE = "approuvée", "Approuvée"
        PARTIELLEMENT_PAYEE = "partiellement_payée", "Partiellement payée"
        PAYEE = "payée", "Payée"
        EN_RETARD = "en_retard", "En retard"
        ANNULEE = "annulée", "Annulée"

    type = models.CharField(max_length=24, choices=TypeDocument.choices, default=TypeDocument.FACTURE_FOURNISSEUR)
    number = models.CharField(max_length=48)
    vendor = models.ForeignKey(Fournisseur, on_delete=models.PROTECT, related_name="documents_achat")
    date = models.DateField(default=timezone.localdate)
    due_date = models.DateField(default=timezone.localdate)
    currency = models.CharField(max_length=3, default="USD", validators=[valider_code_devise_iso])
    exchange_rate = models.DecimalField(max_digits=14, decimal_places=6, default=1)
    payment_method = models.CharField(max_length=20, blank=True, default="")
    bank_account_id = models.UUIDField(null=True, blank=True)
    subtotal_cents = models.BigIntegerField(default=0)
    tax_total_cents = models.BigIntegerField(default=0)
    withholding_cents = models.BigIntegerField(default=0)
    total_cents = models.BigIntegerField(default=0)
    paid_cents = models.BigIntegerField(default=0)
    status = models.CharField(max_length=24, choices=Statut.choices, default=Statut.BROUILLON)
    is_billable_to_customer = models.BooleanField(default=False)
    billable_customer_id = models.UUIDField(null=True, blank=True)
    purchase_order_id = models.UUIDField(null=True, blank=True)
    location_id = models.UUIDField(null=True, blank=True)
    cost_center_id = models.UUIDField(null=True, blank=True)
    custom_fields = models.JSONField(default=dict, blank=True)
    is_recurring = models.BooleanField(default=False)
    recurring_interval = models.CharField(max_length=20, blank=True, default="")
    attachment_id = models.UUIDField(null=True, blank=True)
    notes = models.TextField(blank=True, default="")
    journal_entry_id = models.UUIDField(null=True, blank=True)

    class Meta:
        unique_together = [("entreprise", "number")]
        ordering = ["-date", "-created_at"]
        constraints = [
            models.CheckConstraint(
                check=(
                    models.Q(subtotal_cents__gte=0)
                    & models.Q(tax_total_cents__gte=0)
                    & models.Q(withholding_cents__gte=0)
                    & models.Q(total_cents__gte=0)
                    & models.Q(paid_cents__gte=0)
                    & models.Q(paid_cents__lte=models.F("total_cents"))
                ),
                name="achats_document_montants_valides",
            )
        ]


class LigneDocumentAchat(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    document = models.ForeignKey(DocumentAchat, on_delete=models.CASCADE, related_name="lines")
    product_id = models.UUIDField(null=True, blank=True)
    description = models.CharField(max_length=255)
    quantity = models.DecimalField(max_digits=14, decimal_places=3, default=1)
    unit_price_cents = models.BigIntegerField(default=0)
    discount_percent = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    tax_rate_id = models.UUIDField(null=True, blank=True)
    account_id = models.UUIDField(null=True, blank=True)
    cost_center_id = models.UUIDField(null=True, blank=True)
    location_id = models.UUIDField(null=True, blank=True)
    project_id = models.UUIDField(null=True, blank=True)
    billable_customer_id = models.UUIDField(null=True, blank=True)
    subtotal_cents = models.BigIntegerField(default=0)
    tax_cents = models.BigIntegerField(default=0)
    total_cents = models.BigIntegerField(default=0)

    class Meta:
        constraints = [
            models.CheckConstraint(
                check=(
                    models.Q(quantity__gt=0)
                    & models.Q(unit_price_cents__gte=0)
                    & models.Q(discount_percent__gte=0)
                    & models.Q(discount_percent__lte=100)
                    & models.Q(subtotal_cents__gte=0)
                    & models.Q(tax_cents__gte=0)
                    & models.Q(total_cents__gte=0)
                ),
                name="achats_ligne_montants_valides",
            )
        ]


class PaiementFournisseur(ModeleEntreprise):
    class ModePaiement(models.TextChoices):
        VIREMENT = "virement", "Virement bancaire"
        ESPECES = "especes", "Espèces"
        CHEQUE = "cheque", "Chèque"
        MOBILE_MONEY = "mobile_money", "Mobile Money"

    number = models.CharField(max_length=48)
    vendor = models.ForeignKey(Fournisseur, on_delete=models.PROTECT, related_name="paiements")
    date = models.DateField(default=timezone.localdate)
    bank_account_id = models.UUIDField()
    method = models.CharField(max_length=20, choices=ModePaiement.choices, default=ModePaiement.VIREMENT)
    currency = models.CharField(max_length=3, default="USD", validators=[valider_code_devise_iso])
    exchange_rate = models.DecimalField(max_digits=14, decimal_places=6, default=1)
    amount_cents = models.BigIntegerField()
    allocations = models.JSONField(default=list, blank=True)
    reference = models.CharField(max_length=120, blank=True, default="")
    journal_entry_id = models.UUIDField(null=True, blank=True)

    class Meta:
        unique_together = [("entreprise", "number")]
        ordering = ["-date", "-created_at"]


class NoteFraisEmploye(ModeleEntreprise):
    class Statut(models.TextChoices):
        BROUILLON = "brouillon", "Brouillon"
        SOUMISE = "soumise", "Soumise"
        APPROUVEE = "approuvée", "Approuvée"
        REMBOURSEE = "remboursée", "Remboursée"
        REFUSEE = "refusée", "Refusée"

    number = models.CharField(max_length=48)
    employee_id = models.UUIDField()
    employee_name = models.CharField(max_length=180)
    date = models.DateField(default=timezone.localdate)
    category_account_id = models.UUIDField()
    tax_rate_id = models.UUIDField(null=True, blank=True)
    project_id = models.UUIDField(null=True, blank=True)
    description = models.CharField(max_length=255)
    subtotal_cents = models.BigIntegerField(default=0)
    tax_cents = models.BigIntegerField(default=0)
    total_cents = models.BigIntegerField(default=0)
    status = models.CharField(max_length=20, choices=Statut.choices, default=Statut.SOUMISE)
    accrual_entry_id = models.UUIDField(null=True, blank=True)
    reimbursement_entry_id = models.UUIDField(null=True, blank=True)
    reimbursed_bank_account_id = models.UUIDField(null=True, blank=True)
    reimbursed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        unique_together = [("entreprise", "number")]
        ordering = ["-date", "-created_at"]

"""Modèles ventes : clients, catalogue produits/kits, mouvements de stock, facturation et encaissements."""
import uuid
from django.db import models
from django.utils import timezone

from apps.noyau.devises import valider_code_devise_iso
from apps.noyau.models import Entreprise, ModeleEntreprise


class Client(ModeleEntreprise):
    class Categorie(models.TextChoices):
        COMMERCE = "commerce", "Commerce"
        SERVICES = "services", "Services"
        ONG = "ong", "ONG"
        ECOLE = "ecole", "École"
        CONSTRUCTION = "construction", "Construction"
        PARTICULIER = "particulier", "Particulier"

    class Segment(models.TextChoices):
        RETAIL = "RETAIL", "Détail"
        B2B = "B2B", "B2B / Entreprise"
        VIP = "VIP", "VIP / Privilège"

    code = models.CharField(max_length=32)
    name = models.CharField(max_length=180)
    company_name = models.CharField(max_length=180, blank=True, default="")
    email = models.EmailField(blank=True, default="")
    phone = models.CharField(max_length=60, blank=True, default="")
    address = models.TextField(blank=True, default="")
    city = models.CharField(max_length=80, blank=True, default="")
    nif = models.CharField(max_length=60, blank=True, default="")
    payment_terms_days = models.PositiveSmallIntegerField(default=30)
    currency = models.CharField(max_length=3, default="USD", validators=[valider_code_devise_iso])
    default_tax_id = models.UUIDField(null=True, blank=True)
    category = models.CharField(max_length=24, choices=Categorie.choices, default=Categorie.COMMERCE)
    segment = models.CharField(max_length=16, choices=Segment.choices, default=Segment.RETAIL)
    loyalty_points = models.PositiveIntegerField(default=0)
    credit_limit_cents = models.BigIntegerField(null=True, blank=True)
    notes = models.TextField(blank=True, default="")
    custom_fields = models.JSONField(default=dict, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        unique_together = [("entreprise", "code")]
        ordering = ["name"]

    def __str__(self) -> str:
        return f"{self.code} - {self.name}"


class Produit(ModeleEntreprise):
    class TypeProduit(models.TextChoices):
        PRODUIT = "produit", "Produit stocké"
        SERVICE = "service", "Service"
        LOT = "lot", "Lot / Kit assemblé"

    sku = models.CharField(max_length=48)
    barcode = models.CharField(max_length=64, blank=True, default="", db_index=True)
    name = models.CharField(max_length=500)
    description = models.TextField(blank=True, default="")
    type = models.CharField(max_length=16, choices=TypeProduit.choices, default=TypeProduit.PRODUIT)
    category = models.CharField(max_length=80, blank=True, default="Général")
    brand = models.CharField(max_length=80, blank=True, default="")
    image_url = models.TextField(blank=True, default="")
    unit = models.CharField(max_length=32, default="Unité")
    sale_price_cents = models.BigIntegerField(default=0)
    purchase_cost_cents = models.BigIntegerField(default=0)
    tax_rate_id = models.UUIDField(null=True, blank=True)
    sales_account_id = models.UUIDField(null=True, blank=True)
    cogs_account_id = models.UUIDField(null=True, blank=True)
    inventory_account_id = models.UUIDField(null=True, blank=True)
    track_inventory = models.BooleanField(default=True)
    track_batches = models.BooleanField(default=False)
    track_serials = models.BooleanField(default=False)
    stock_qty = models.DecimalField(max_digits=14, decimal_places=3, default=0)
    reserved_qty = models.DecimalField(max_digits=14, decimal_places=3, default=0)
    reorder_point = models.DecimalField(max_digits=14, decimal_places=3, default=0)
    kit_items = models.JSONField(default=list, blank=True)
    stock_by_warehouse = models.JSONField(default=dict, blank=True)
    reserved_by_warehouse = models.JSONField(default=dict, blank=True)
    variants = models.JSONField(default=list, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        unique_together = [("entreprise", "sku")]
        ordering = ["-created_at", "-id"]

    def __str__(self) -> str:
        return f"{self.sku} - {self.name}"


class CompteurCodeBarre(ModeleEntreprise):
    """Compteur séquentiel par entreprise pour les codes-barres internes EAN-13 (préfixe 20)."""

    entreprise = models.ForeignKey(
        "noyau.Entreprise",
        on_delete=models.CASCADE,
        related_name="%(class)s_elements",
    )
    dernier_numero = models.BigIntegerField(default=0)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["entreprise"],
                name="ventes_compteur_cb_entreprise_uniq",
            ),
            models.CheckConstraint(
                check=models.Q(dernier_numero__gte=0),
                name="ventes_compteur_cb_positif",
            ),
        ]

    def __str__(self) -> str:
        return f"Compteur CB {self.entreprise_id} : {self.dernier_numero}"


class CodeBarreProduit(ModeleEntreprise):
    """Codes-barres associés à un produit (un ou plusieurs par produit, uniques par entreprise)."""

    entreprise = models.ForeignKey(
        "noyau.Entreprise",
        on_delete=models.CASCADE,
        related_name="%(class)s_elements",
    )

    class TypeCodeBarre(models.TextChoices):
        EAN13 = "EAN13", "EAN-13"
        UPC_A = "UPC_A", "UPC-A (12 chiffres)"
        ISBN13 = "ISBN13", "ISBN-13"
        CODE128 = "CODE128", "Code 128"
        INTERNE = "INTERNE", "Code interne libre"

    class SourceCodeBarre(models.TextChoices):
        FABRICANT = "FABRICANT", "Fabricant / Éditeur"
        GENERE = "GENERE", "Généré par ClairLivre"

    produit = models.ForeignKey(Produit, on_delete=models.CASCADE, related_name="codes_barres")
    code = models.CharField(max_length=64, db_index=True)
    type = models.CharField(
        max_length=16,
        choices=TypeCodeBarre.choices,
        default=TypeCodeBarre.EAN13,
    )
    source = models.CharField(
        max_length=16,
        choices=SourceCodeBarre.choices,
        default=SourceCodeBarre.FABRICANT,
    )
    principal = models.BooleanField(default=False)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-principal", "created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["entreprise", "code"],
                name="ventes_codebarre_entreprise_code_uniq",
            ),
        ]
        indexes = [
            models.Index(fields=["entreprise", "produit"], name="ventes_cb_ent_prod_idx"),
            models.Index(fields=["entreprise", "code"], name="ventes_cb_ent_code_idx"),
        ]

    def clean(self):
        from django.core.exceptions import ValidationError as DjangoValidationError
        from .services_codes_barres import ErreurCodeBarre, valider_et_normaliser_code_barre

        if self.produit_id and self.entreprise_id and self.produit.entreprise_id != self.entreprise_id:
            raise DjangoValidationError("Le produit et le code-barres doivent appartenir à la même entreprise.")
        try:
            res = valider_et_normaliser_code_barre(self.code, type_demande=self.type, source=self.source)
        except ErreurCodeBarre as exc:
            raise DjangoValidationError({"code": str(exc)}) from exc
        self.code = res.code
        self.type = res.type_code
        self.source = res.source

    def __str__(self) -> str:
        return f"{self.code} ({self.type}) — {self.produit_id}"


class MouvementStock(ModeleEntreprise):
    class TypeMouvement(models.TextChoices):
        ENTREE = "entrée", "Entrée"
        SORTIE = "sortie", "Sortie"
        AJUSTEMENT = "ajustement", "Ajustement"
        ASSEMBLAGE = "assemblage", "Assemblage"

    date = models.DateField(default=timezone.localdate)
    product = models.ForeignKey(Produit, on_delete=models.CASCADE, related_name="mouvements")
    warehouse_id = models.UUIDField(null=True, blank=True)
    type = models.CharField(max_length=16, choices=TypeMouvement.choices)
    qty = models.DecimalField(max_digits=14, decimal_places=3)
    unit_cost_cents = models.BigIntegerField(default=0)
    total_cost_cents = models.BigIntegerField(default=0)
    reference = models.CharField(max_length=80, blank=True, default="")
    reason = models.CharField(max_length=255, blank=True, default="")
    journal_entry_id = models.UUIDField(null=True, blank=True)

    class Meta:
        ordering = ["-date", "-created_at"]


class SequenceDocument(ModeleEntreprise):
    prefix = models.CharField(max_length=16)
    year = models.PositiveIntegerField()
    last_sequence = models.PositiveIntegerField(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["entreprise", "prefix", "year"],
                name="ventes_sequence_entreprise_prefix_year",
            )
        ]


class DocumentVente(ModeleEntreprise):
    class TypeDocument(models.TextChoices):
        DEVIS = "devis", "Devis"
        PREFACTURE = "prefacture", "Préfacture / Proforma"
        COMMANDE = "commande", "Commande client"
        FACTURE = "facture", "Facture"
        NOTE_CREDIT = "note_credit", "Note de crédit"
        RECU_VENTE = "recu_vente", "Reçu de vente"
        BON_LIVRAISON = "bon_livraison", "Bon de livraison"

    class Statut(models.TextChoices):
        BROUILLON = "brouillon", "Brouillon"
        ENVOYEE = "envoyée", "Envoyée"
        VUE = "vue", "Vue"
        PARTIELLEMENT_PAYEE = "partiellement_payée", "Partiellement payée"
        PAYEE = "payée", "Payée"
        EN_RETARD = "en_retard", "En retard"
        ANNULEE = "annulée", "Annulée"
        ACCEPTE = "accepté", "Accepté"
        CONVERTI = "converti", "Converti"

    class StyleModele(models.TextChoices):
        CLASSIQUE = "classique", "Classique"
        MODERNE = "moderne", "Moderne"
        MINIMAL = "minimal", "Minimal"

    type = models.CharField(max_length=24, choices=TypeDocument.choices, default=TypeDocument.FACTURE)
    number = models.CharField(max_length=48)
    customer = models.ForeignKey(Client, on_delete=models.PROTECT, related_name="documents_vente")
    date = models.DateField(default=timezone.localdate)
    due_date = models.DateField(default=timezone.localdate)
    currency = models.CharField(max_length=3, default="USD", validators=[valider_code_devise_iso])
    exchange_rate = models.DecimalField(max_digits=14, decimal_places=6, default=1)
    shipping_cents = models.BigIntegerField(default=0)
    deposit_applied_cents = models.BigIntegerField(default=0)
    subtotal_cents = models.BigIntegerField(default=0)
    discount_total_cents = models.BigIntegerField(default=0)
    tax_total_cents = models.BigIntegerField(default=0)
    withholding_cents = models.BigIntegerField(default=0)
    total_cents = models.BigIntegerField(default=0)
    paid_cents = models.BigIntegerField(default=0)
    status = models.CharField(max_length=24, choices=Statut.choices, default=Statut.BROUILLON)
    notes = models.TextField(blank=True, default="")
    legal_mentions = models.TextField(blank=True, default="")
    template_style = models.CharField(max_length=16, choices=StyleModele.choices, default=StyleModele.MODERNE)
    location_id = models.UUIDField(null=True, blank=True)
    cost_center_id = models.UUIDField(null=True, blank=True)
    custom_fields = models.JSONField(default=dict, blank=True)
    is_recurring = models.BooleanField(default=False)
    recurring_interval = models.CharField(max_length=20, blank=True, default="")
    next_recurring_date = models.DateField(null=True, blank=True)
    converted_from_id = models.UUIDField(null=True, blank=True)
    share_token = models.UUIDField(default=uuid.uuid4, unique=True)
    sent_at = models.DateTimeField(null=True, blank=True)
    viewed_at = models.DateTimeField(null=True, blank=True)
    journal_entry_id = models.UUIDField(null=True, blank=True)

    class Meta:
        unique_together = [("entreprise", "number")]
        ordering = ["-date", "-created_at"]
        constraints = [
            models.CheckConstraint(
                check=(
                    models.Q(shipping_cents__gte=0)
                    & models.Q(deposit_applied_cents__gte=0)
                    & models.Q(subtotal_cents__gte=0)
                    & models.Q(discount_total_cents__gte=0)
                    & models.Q(tax_total_cents__gte=0)
                    & models.Q(withholding_cents__gte=0)
                    & models.Q(total_cents__gte=0)
                    & models.Q(paid_cents__gte=0)
                    & models.Q(paid_cents__lte=models.F("total_cents"))
                    & models.Q(deposit_applied_cents__lte=models.F("total_cents"))
                ),
                name="ventes_document_montants_valides",
            )
        ]

    def __str__(self) -> str:
        return f"{self.number} ({self.get_type_display()})"


class LigneDocumentVente(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    document = models.ForeignKey(DocumentVente, on_delete=models.CASCADE, related_name="lines")
    product = models.ForeignKey(Produit, null=True, blank=True, on_delete=models.SET_NULL)
    description = models.CharField(max_length=500)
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
                name="ventes_ligne_montants_valides",
            )
        ]


class EncaissementClient(ModeleEntreprise):
    class ModePaiement(models.TextChoices):
        VIREMENT = "virement", "Virement bancaire"
        ESPECES = "especes", "Espèces"
        CHEQUE = "cheque", "Chèque"
        CARTE = "carte", "Carte bancaire"
        MOBILE_MONEY = "mobile_money", "Mobile Money / Portefeuille électronique"

    number = models.CharField(max_length=48)
    customer = models.ForeignKey(Client, on_delete=models.PROTECT, related_name="encaissements")
    date = models.DateField(default=timezone.localdate)
    bank_account_id = models.UUIDField()
    method = models.CharField(max_length=20, choices=ModePaiement.choices, default=ModePaiement.VIREMENT)
    currency = models.CharField(max_length=3, default="USD", validators=[valider_code_devise_iso])
    exchange_rate = models.DecimalField(max_digits=14, decimal_places=6, default=1)
    amount_cents = models.BigIntegerField()
    is_deposit = models.BooleanField(default=False)
    allocations = models.JSONField(default=list, blank=True)
    reference = models.CharField(max_length=120, blank=True, default="")
    notes = models.TextField(blank=True, default="")
    journal_entry_id = models.UUIDField(null=True, blank=True)

    class Meta:
        unique_together = [("entreprise", "number")]
        ordering = ["-date", "-created_at"]


class OpportuniteCrm(ModeleEntreprise):
    class Etape(models.TextChoices):
        PROSPECT = "prospect", "Prospect"
        QUALIFICATION = "qualification", "Qualification"
        OFFRE_ENVOYEE = "offre_envoyee", "Offre envoyée"
        NEGOCIATION = "negociation", "Négociation"
        GAGNEE = "gagnee", "Gagnée"
        PERDUE = "perdue", "Perdue"

    code = models.CharField(max_length=40)
    title = models.CharField(max_length=200)
    customer = models.ForeignKey(Client, null=True, blank=True, on_delete=models.SET_NULL, related_name="opportunites")
    prospect_name = models.CharField(max_length=180)
    prospect_email = models.EmailField(blank=True, default="")
    prospect_phone = models.CharField(max_length=60, blank=True, default="")
    stage = models.CharField(max_length=24, choices=Etape.choices, default=Etape.QUALIFICATION)
    estimated_amount_cents = models.BigIntegerField(default=0)
    currency = models.CharField(max_length=3, default="USD", validators=[valider_code_devise_iso])
    probability_percent = models.PositiveSmallIntegerField(default=50)
    expected_close_date = models.DateField(default=timezone.localdate)
    notes = models.TextField(blank=True, default="")
    converted_doc_id = models.UUIDField(null=True, blank=True)

    class Meta:
        unique_together = [("entreprise", "code")]
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.code} - {self.title}"


class ContratClient(ModeleEntreprise):
    class Frequence(models.TextChoices):
        MENSUEL = "mensuel", "Mensuel"
        TRIMESTRIEL = "trimestriel", "Trimestriel"
        ANNUEL = "annuel", "Annuel"
        PONCTUEL = "ponctuel", "Ponctuel"

    class Statut(models.TextChoices):
        ACTIF = "actif", "Actif"
        A_RENOUVELER = "a_renouveler", "À renouveler"
        EXPIRE = "expire", "Expiré"
        RESILIE = "resilie", "Résilié"

    number = models.CharField(max_length=48)
    title = models.CharField(max_length=200)
    customer = models.ForeignKey(Client, on_delete=models.PROTECT, related_name="contrats")
    start_date = models.DateField(default=timezone.localdate)
    end_date = models.DateField(default=timezone.localdate)
    value_cents = models.BigIntegerField(default=0)
    currency = models.CharField(max_length=3, default="USD", validators=[valider_code_devise_iso])
    billing_frequency = models.CharField(max_length=16, choices=Frequence.choices, default=Frequence.MENSUEL)
    auto_renew = models.BooleanField(default=True)
    status = models.CharField(max_length=20, choices=Statut.choices, default=Statut.ACTIF)
    notes = models.TextField(blank=True, default="")

    class Meta:
        unique_together = [("entreprise", "number")]
        ordering = ["-start_date", "-created_at"]

    def __str__(self) -> str:
        return f"{self.number} - {self.title}"


class AvisClient(ModeleEntreprise):
    class Source(models.TextChoices):
        PORTAIL = "portail", "Portail client"
        MANUEL = "manuel", "Saisie manuelle"
        COURRIEL = "courriel", "Courriel"

    customer = models.ForeignKey(Client, on_delete=models.CASCADE, related_name="avis")
    customer_name = models.CharField(max_length=180)
    rating = models.PositiveSmallIntegerField(default=5)
    comment = models.TextField(blank=True, default="")
    source = models.CharField(max_length=16, choices=Source.choices, default=Source.MANUEL)
    date = models.DateField(default=timezone.localdate)
    is_published = models.BooleanField(default=True)

    class Meta:
        ordering = ["-date", "-created_at"]

    def __str__(self) -> str:
        return f"{self.customer_name} ({self.rating}/5)"


class SessionCaisse(ModeleEntreprise):
    class Statut(models.TextChoices):
        OUVERTE = "ouverte", "Ouverte"
        FERMEE = "fermee", "Fermée"

    cashier_id = models.CharField(max_length=64, blank=True, default="")
    cashier_name = models.CharField(max_length=120, blank=True, default="")
    register_id = models.UUIDField(null=True, blank=True)
    register_name = models.CharField(max_length=120, blank=True, default="")
    blind_close = models.BooleanField(default=False)
    bank_account_id = models.UUIDField(null=True, blank=True)
    warehouse_id = models.UUIDField(null=True, blank=True)
    status = models.CharField(max_length=16, choices=Statut.choices, default=Statut.OUVERTE, db_index=True)
    opened_at = models.DateTimeField(default=timezone.now)
    closed_at = models.DateTimeField(null=True, blank=True)
    opening_float_cents = models.BigIntegerField(default=0)
    expected_cash_cents = models.BigIntegerField(default=0)
    counted_cash_cents = models.BigIntegerField(null=True, blank=True)
    variance_cents = models.BigIntegerField(default=0)
    cash_sales_cents = models.BigIntegerField(default=0)
    other_sales_cents = models.BigIntegerField(default=0)
    refunds_cash_cents = models.BigIntegerField(default=0)
    cash_in_cents = models.BigIntegerField(default=0)
    cash_out_cents = models.BigIntegerField(default=0)
    cash_transfers_out_cents = models.BigIntegerField(default=0)
    cash_transfers_in_cents = models.BigIntegerField(default=0)
    balances_by_currency = models.JSONField(default=dict, blank=True)
    tickets_count = models.PositiveIntegerField(default=0)
    notes = models.TextField(blank=True, default="")
    variance_journal_entry_id = models.UUIDField(null=True, blank=True)
    reconciled_at = models.DateTimeField(null=True, blank=True)
    reconciled_by_name = models.CharField(max_length=120, blank=True, default="")
    reconciled_notes = models.TextField(blank=True, default="")

    class Meta:
        ordering = ["-opened_at", "-created_at"]
        constraints = [
            models.CheckConstraint(
                check=(
                    models.Q(opening_float_cents__gte=0)
                    & models.Q(cash_sales_cents__gte=0)
                    & models.Q(other_sales_cents__gte=0)
                    & models.Q(refunds_cash_cents__gte=0)
                    & models.Q(cash_in_cents__gte=0)
                    & models.Q(cash_out_cents__gte=0)
                    & models.Q(cash_transfers_out_cents__gte=0)
                    & models.Q(cash_transfers_in_cents__gte=0)
                ),
                name="ventes_sessioncaisse_montants_positifs",
            )
        ]

    def __str__(self) -> str:
        return f"Caisse {self.cashier_name or self.id} ({self.status})"


class MouvementCaisse(ModeleEntreprise):
    class TypeMouvement(models.TextChoices):
        ENTREE = "entree", "Entrée de fonds"
        SORTIE = "sortie", "Sortie / Prélèvement coffre"
        TRANSFERT = "transfert", "Transfert inter-caisses"

    session = models.ForeignKey(SessionCaisse, on_delete=models.CASCADE, related_name="mouvements_caisse")
    target_session = models.ForeignKey(
        SessionCaisse,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="mouvements_caisse_recus",
    )
    type = models.CharField(max_length=16, choices=TypeMouvement.choices)
    amount_cents = models.BigIntegerField()
    currency = models.CharField(max_length=3, default="USD", validators=[valider_code_devise_iso])
    reason = models.CharField(max_length=300)
    reference = models.CharField(max_length=80, blank=True, default="")
    cashier_id = models.CharField(max_length=64, blank=True, default="")
    cashier_name = models.CharField(max_length=120, blank=True, default="")

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.CheckConstraint(
                check=models.Q(amount_cents__gt=0),
                name="ventes_mouvementcaisse_montant_positif",
            )
        ]


class Promotion(ModeleEntreprise):
    class TypePromo(models.TextChoices):
        PERCENTAGE = "PERCENTAGE", "Pourcentage (%)"
        FIXED_AMOUNT = "FIXED_AMOUNT", "Montant fixe"

    code = models.CharField(max_length=40)
    name = models.CharField(max_length=120)
    type = models.CharField(max_length=16, choices=TypePromo.choices, default=TypePromo.PERCENTAGE)
    value = models.DecimalField(max_digits=14, decimal_places=2)
    currency = models.CharField(max_length=3, default="USD", validators=[valider_code_devise_iso])
    min_subtotal_cents = models.BigIntegerField(default=0)
    valid_from = models.DateField(null=True, blank=True)
    valid_to = models.DateField(null=True, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        unique_together = [("entreprise", "code")]
        ordering = ["-created_at"]
        constraints = [
            models.CheckConstraint(
                check=models.Q(value__gt=0) & models.Q(min_subtotal_cents__gte=0),
                name="ventes_promotion_valeurs_positives",
            )
        ]

    def __str__(self) -> str:
        return f"{self.code} ({self.name})"


class TransfertStock(ModeleEntreprise):
    class Statut(models.TextChoices):
        BROUILLON = "brouillon", "Brouillon"
        EN_TRANSIT = "en_transit", "En transit"
        RECU = "recu", "Reçu"
        ANNULE = "annule", "Annulé"

    number = models.CharField(max_length=40)
    date = models.DateField(default=timezone.localdate)
    source_warehouse_id = models.UUIDField()
    dest_warehouse_id = models.UUIDField()
    status = models.CharField(
        max_length=16,
        choices=Statut.choices,
        default=Statut.EN_TRANSIT,
        db_index=True,
    )
    lines = models.JSONField(default=list, blank=True)
    notes = models.TextField(blank=True, default="")
    created_by = models.CharField(max_length=120, blank=True, default="")
    dispatched_at = models.DateTimeField(null=True, blank=True)
    received_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        unique_together = [("entreprise", "number")]
        ordering = ["-date", "-created_at"]

    def __str__(self) -> str:
        return f"{self.number} ({self.status})"


class CampagneInventaire(ModeleEntreprise):
    class Statut(models.TextChoices):
        EN_COURS = "en_cours", "En cours"
        RECONCILIE = "reconcilie", "Réconcilié"
        ANNULE = "annule", "Annulé"

    number = models.CharField(max_length=40)
    date = models.DateField(default=timezone.localdate)
    warehouse_id = models.UUIDField(null=True, blank=True)
    status = models.CharField(
        max_length=16,
        choices=Statut.choices,
        default=Statut.EN_COURS,
        db_index=True,
    )
    lines = models.JSONField(default=list, blank=True)
    notes = models.TextField(blank=True, default="")
    created_by = models.CharField(max_length=120, blank=True, default="")
    reconciled_at = models.DateTimeField(null=True, blank=True)
    journal_entry_id = models.UUIDField(null=True, blank=True)

    class Meta:
        unique_together = [("entreprise", "number")]
        ordering = ["-date", "-created_at"]

    def __str__(self) -> str:
        return f"{self.number} ({self.status})"


class GrilleTarifaire(ModeleEntreprise):
    """Grille tarifaire POS par segment client (RETAIL / B2B / VIP) et devise."""

    name = models.CharField(max_length=120)
    customer_segment = models.CharField(max_length=16, blank=True, default="")
    currency = models.CharField(max_length=3, default="USD", validators=[valider_code_devise_iso])
    discount_percent = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    item_prices = models.JSONField(default=dict, blank=True)
    valid_from = models.DateField(null=True, blank=True)
    valid_to = models.DateField(null=True, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.CheckConstraint(
                check=models.Q(discount_percent__gte=0) & models.Q(discount_percent__lte=100),
                name="ventes_grilletarifaire_remise_valide",
            )
        ]

    def __str__(self) -> str:
        return f"{self.name} ({self.customer_segment or 'Tous'} · {self.currency})"


class PosteCaisse(ModeleEntreprise):
    """Poste / terminal de caisse nommé avec entrepôt, compte caisse et clôture aveugle."""

    code = models.CharField(max_length=32)
    name = models.CharField(max_length=120)
    warehouse_id = models.UUIDField(null=True, blank=True)
    bank_account_id = models.UUIDField(null=True, blank=True)
    blind_close_default = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)

    class Meta:
        unique_together = [("entreprise", "code")]
        ordering = ["code", "name"]

    def __str__(self) -> str:
        return f"{self.code} - {self.name}"


class LotStock(ModeleEntreprise):
    """Lots et dates de péremption par produit et entrepôt (FEFO)."""

    product = models.ForeignKey(Produit, on_delete=models.CASCADE, related_name="lots")
    warehouse_id = models.UUIDField(null=True, blank=True)
    batch_number = models.CharField(max_length=64)
    expiry_date = models.DateField(null=True, blank=True)
    qty = models.DecimalField(max_digits=14, decimal_places=3, default=0)
    unit_cost_cents = models.BigIntegerField(default=0)
    notes = models.TextField(blank=True, default="")

    class Meta:
        unique_together = [("entreprise", "product", "warehouse_id", "batch_number")]
        ordering = ["expiry_date", "created_at"]
        constraints = [
            models.CheckConstraint(
                check=models.Q(qty__gte=0) & models.Q(unit_cost_cents__gte=0),
                name="ventes_lotstock_positif",
            )
        ]

    def __str__(self) -> str:
        return f"{self.batch_number} ({self.qty})"


class ConfigPasserelleFacturesEntreprise(ModeleEntreprise):
    """Configuration chiffrée des passerelles d'encaissement en ligne (Stripe & PayPal) propre à chaque entreprise."""

    entreprise = models.ForeignKey(
        Entreprise,
        on_delete=models.CASCADE,
        related_name="%(class)s_elements",
    )
    updated_at = models.DateTimeField(auto_now=True)

    class EnvPayPal(models.TextChoices):
        SANDBOX = "sandbox", "Sandbox (Test)"
        LIVE = "live", "Production (Live)"

    stripe_enabled = models.BooleanField(default=False)
    stripe_publishable_key = models.CharField(max_length=255, blank=True, default="")
    stripe_secret_key_encrypted = models.TextField(blank=True, default="")
    stripe_secret_hint = models.CharField(max_length=16, blank=True, default="")
    stripe_webhook_secret_encrypted = models.TextField(blank=True, default="")
    stripe_webhook_hint = models.CharField(max_length=16, blank=True, default="")

    paypal_enabled = models.BooleanField(default=False)
    paypal_env = models.CharField(
        max_length=16,
        choices=EnvPayPal.choices,
        default=EnvPayPal.SANDBOX,
    )
    paypal_client_id = models.CharField(max_length=255, blank=True, default="")
    paypal_client_secret_encrypted = models.TextField(blank=True, default="")
    paypal_secret_hint = models.CharField(max_length=16, blank=True, default="")
    paypal_webhook_id = models.CharField(max_length=128, blank=True, default="")

    default_bank_account_id = models.UUIDField(null=True, blank=True)
    supported_currencies = models.JSONField(default=list, blank=True)

    class Meta:
        verbose_name = "Configuration passerelle factures"
        verbose_name_plural = "Configurations passerelles factures"
        constraints = [
            models.UniqueConstraint(
                fields=["entreprise"],
                name="ventes_config_passerelle_entreprise_uniq",
            ),
        ]

    def __str__(self) -> str:
        return f"Passerelles factures ({self.entreprise_id})"


class PaiementEnLigneFacture(ModeleEntreprise):
    """Tentative et règlement d'une facture client via Stripe Payment Element ou PayPal Orders v2."""

    entreprise = models.ForeignKey(
        Entreprise,
        on_delete=models.CASCADE,
        related_name="%(class)s_elements",
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Statut(models.TextChoices):
        EN_ATTENTE = "EN_ATTENTE", "En attente"
        REUSSI = "REUSSI", "Réussi"
        ECHOUE = "ECHOUE", "Échoué"
        REMBOURSE = "REMBOURSE", "Remboursé"

    document = models.ForeignKey(
        DocumentVente,
        on_delete=models.PROTECT,
        related_name="paiements_en_ligne",
    )
    customer = models.ForeignKey(
        Client,
        on_delete=models.PROTECT,
        related_name="paiements_en_ligne",
    )
    transaction_reference = models.CharField(max_length=80, unique=True, db_index=True)
    idempotency_key = models.CharField(max_length=128, blank=True, default="", db_index=True)
    payment_method = models.CharField(max_length=32, default="carte_en_ligne")
    gateway_code = models.CharField(max_length=32, default="stripe", db_index=True)
    provider_transaction_id = models.CharField(max_length=160, blank=True, default="", db_index=True)
    checkout_url = models.TextField(blank=True, default="")
    amount_cents = models.BigIntegerField()
    currency = models.CharField(max_length=3, default="USD", validators=[valider_code_devise_iso])
    status = models.CharField(
        max_length=16,
        choices=Statut.choices,
        default=Statut.EN_ATTENTE,
        db_index=True,
    )
    payment_sub_brand = models.CharField(max_length=32, blank=True, default="")
    payment_last4 = models.CharField(max_length=8, blank=True, default="")
    wallet_type = models.CharField(max_length=32, blank=True, default="")
    encaissement_id = models.UUIDField(null=True, blank=True, db_index=True)
    refund_journal_entry_id = models.UUIDField(null=True, blank=True)
    failure_reason = models.TextField(blank=True, default="")
    refund_reason = models.TextField(blank=True, default="")
    paid_at = models.DateTimeField(null=True, blank=True)
    refunded_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        verbose_name = "Paiement en ligne facture"
        verbose_name_plural = "Paiements en ligne factures"
        ordering = ["-created_at"]
        constraints = [
            models.CheckConstraint(
                check=models.Q(amount_cents__gt=0),
                name="ventes_paiement_en_ligne_montant_positif",
            )
        ]

    def __str__(self) -> str:
        return f"{self.transaction_reference} · {self.document_id} ({self.status})"


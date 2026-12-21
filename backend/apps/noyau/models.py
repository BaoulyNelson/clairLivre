"""Modèles noyau : plateforme, entreprises, fiscalité, devises, dimensions et audit SHA-256."""
import uuid
from django.conf import settings
from django.db import models
from django.utils import timezone
from .devises import valider_code_devise_iso
from .services_audit import calculer_empreinte_audit


class CodeDevise(models.TextChoices):
    HTG = "HTG", "Gourde haïtienne (HTG)"
    USD = "USD", "Dollar américain (USD)"
    EUR = "EUR", "Euro (EUR)"
    CAD = "CAD", "Dollar canadien (CAD)"


class PlateformeConfig(models.Model):
    """Configuration globale de la plateforme (logo, identité publique, footer, accès)."""

    id = models.PositiveSmallIntegerField(primary_key=True, default=1, editable=False)
    platform_name = models.CharField(max_length=120, default="ClairLivre")
    tagline = models.CharField(max_length=255, default="Comptabilité & gestion d'entreprise")
    description = models.TextField(
        default="Plateforme complète de comptabilité en partie double, facturation multi-devises, rapprochement bancaire, stocks et paie multi-pays pour PME."
    )
    logo_data_url = models.TextField(blank=True, default="")
    accent_color = models.CharField(max_length=16, default="#059669")
    support_email = models.EmailField(default="contact@clairlivre.example")
    support_phone = models.CharField(max_length=60, blank=True, default="")
    city_country = models.CharField(max_length=120, blank=True, default="")
    default_currency = models.CharField(
        max_length=3, default="USD", validators=[valider_code_devise_iso]
    )
    copyright_text = models.CharField(max_length=255, default="© 2026 ClairLivre. Tous droits réservés.")
    legal_notice = models.CharField(max_length=255, default="Stockage sécurisé · Empreintes SHA-256")
    allow_public_signup = models.BooleanField(default=True)
    maintenance_notice = models.TextField(blank=True, default="")
    default_trial_days = models.PositiveSmallIntegerField(default=30)
    sender_email = models.EmailField(default="noreply@clairlivre.com")
    maintenance_mode = models.BooleanField(default=False)
    require_platform_2fa = models.BooleanField(default=True)
    data_retention_days = models.PositiveSmallIntegerField(default=30)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Configuration plateforme"
        verbose_name_plural = "Configurations plateforme"


class EspaceSnapshot(models.Model):
    """Instantané JSON consolidé de l'espace de travail ClairLivre persisté en base MySQL."""

    id = models.PositiveSmallIntegerField(primary_key=True, default=1, editable=False)
    schema_version = models.PositiveSmallIntegerField(default=3)
    payload = models.JSONField(default=dict, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Instantané espace ClairLivre"
        verbose_name_plural = "Instantanés espace ClairLivre"


class DemandeContact(models.Model):
    """Demande de présentation guidée / prise de contact soumise depuis la page publique."""

    class Statut(models.TextChoices):
        NOUVELLE = "nouvelle", "Nouvelle"
        CONTACTEE = "contactee", "Contactée"
        PLANIFIEE = "planifiee", "Présentation planifiée"
        ARCHIVEE = "archivee", "Archivée"

    name = models.CharField(max_length=160)
    email = models.EmailField()
    sector = models.CharField(max_length=80, default="commerce")
    message = models.TextField(blank=True, default="")
    language = models.CharField(max_length=8, blank=True, default="fr")
    status = models.CharField(max_length=20, choices=Statut.choices, default=Statut.NOUVELLE, db_index=True)
    source_ip = models.GenericIPAddressField(null=True, blank=True)
    email_notified = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Demande de présentation"
        verbose_name_plural = "Demandes de présentation"
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.name} <{self.email}> ({self.sector})"


class Entreprise(models.Model):
    """Dossier entreprise isolé (ParametresEntreprise)."""

    class Secteur(models.TextChoices):
        COMMERCE = "commerce", "Commerce & distribution"
        SERVICES = "services", "Prestations de services"
        ONG = "ong", "ONG & associations"
        ECOLE = "ecole", "Écoles & universités"
        CONSTRUCTION = "construction", "Construction & BTP"
        RESTAURANT = "restaurant", "Restauration & hôtellerie"

    class ValorisationStock(models.TextChoices):
        CMUP = "CMUP", "Coût Moyen Unitaire Pondéré (CMUP)"
        FIFO = "FIFO", "Premier Entré, Premier Sorti (FIFO)"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=180)
    sector = models.CharField(max_length=24, choices=Secteur.choices, default=Secteur.COMMERCE)
    country_code = models.CharField(max_length=8, blank=True, default="")
    country = models.CharField(max_length=80, blank=True, default="")
    city = models.CharField(max_length=80, blank=True, default="")
    address = models.TextField(blank=True, default="")
    phone = models.CharField(max_length=60, blank=True, default="")
    email = models.EmailField(blank=True, default="")
    nif = models.CharField(max_length=60, blank=True, default="")
    registre_commerce = models.CharField(max_length=60, blank=True, default="")
    primary_currency = models.CharField(
        max_length=3, default="USD", validators=[valider_code_devise_iso]
    )
    secondary_currencies = models.JSONField(default=list, blank=True)
    locale = models.CharField(max_length=16, blank=True, default="fr-FR")
    language = models.CharField(max_length=8, blank=True, default="fr")
    timezone = models.CharField(max_length=64, blank=True, default="UTC")
    date_format = models.CharField(max_length=16, blank=True, default="DD/MM/YYYY")
    country_pack_code = models.CharField(max_length=32, blank=True, default="INTL_IFRS")
    accounting_standard = models.CharField(max_length=32, blank=True, default="IFRS_SME")
    tax_id_label = models.CharField(max_length=40, blank=True, default="Tax ID / NIF")
    indirect_tax_label = models.CharField(max_length=40, blank=True, default="TVA")
    tax_authority_name = models.CharField(max_length=80, blank=True, default="Administration fiscale")
    fiscal_year_start_month = models.PositiveSmallIntegerField(default=1)
    fiscal_year_label = models.CharField(max_length=80, default="Exercice 2026")
    costing_method = models.CharField(max_length=8, choices=ValorisationStock.choices, default=ValorisationStock.CMUP)
    invoice_prefix = models.CharField(max_length=16, default="FAC")
    quote_prefix = models.CharField(max_length=16, default="DEV")
    bill_prefix = models.CharField(max_length=16, default="ACH")
    default_invoice_terms = models.TextField(blank=True, default="Paiement net à 30 jours.")
    default_legal_mentions = models.TextField(blank=True, default="")
    expense_approval_threshold_cents = models.BigIntegerField(default=5000000)
    brand_color = models.CharField(max_length=16, default="#059669")
    logo_data_url = models.TextField(blank=True, default="")
    onboarding_completed = models.BooleanField(default=False)
    onboarding_steps = models.JSONField(default=dict, blank=True)
    pos_payment_methods_config = models.JSONField(default=list, blank=True)
    notification_preferences = models.JSONField(default=dict, blank=True)
    is_suspended = models.BooleanField(default=False, db_index=True)
    suspended_at = models.DateTimeField(null=True, blank=True)
    suspension_reason = models.TextField(blank=True, default="")
    is_deleted = models.BooleanField(default=False, db_index=True)
    deleted_at = models.DateTimeField(null=True, blank=True)
    deletion_scheduled_purge_at = models.DateTimeField(null=True, blank=True)
    deletion_reason = models.TextField(blank=True, default="")
    deleted_by_id = models.CharField(max_length=64, blank=True, default="")
    last_activity_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Entreprise"
        verbose_name_plural = "Entreprises"
        ordering = ["name"]

    def save(self, *args, **kwargs):
        from .compat_schema import sauvegarder_avec_compat_colonnes_legacy_mysql

        libelle_taxe = (self.indirect_tax_label or "").strip() or "TVA"
        devise_principale = (self.primary_currency or "").strip().upper() or "USD"
        valeurs_legacy = {
            "indirect_tax_name": libelle_taxe,
            "tax_label": libelle_taxe,
            "regional_currency": devise_principale,
            "secondary_currency": devise_principale,
            "currency": devise_principale,
            "country_pack": (self.country_pack_code or "").strip() or "INTL_IFRS",
        }
        return sauvegarder_avec_compat_colonnes_legacy_mysql(
            self,
            super().save,
            *args,
            valeurs_connues=valeurs_legacy,
            **kwargs,
        )

    def __str__(self) -> str:
        return self.name


class ModeleEntreprise(models.Model):
    """Classe abstraite rattachant chaque entité comptable à une entreprise."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    entreprise = models.ForeignKey(Entreprise, on_delete=models.CASCADE, related_name="%(class)s_set")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        abstract = True


class Etablissement(ModeleEntreprise):
    code = models.CharField(max_length=32)
    name = models.CharField(max_length=120)
    city = models.CharField(max_length=80, blank=True, default="")
    address = models.TextField(blank=True, default="")
    is_default = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)

    class Meta:
        unique_together = [("entreprise", "code")]


class Entrepot(ModeleEntreprise):
    code = models.CharField(max_length=32)
    name = models.CharField(max_length=120)
    location = models.ForeignKey(Etablissement, null=True, blank=True, on_delete=models.SET_NULL)
    city = models.CharField(max_length=80, blank=True, default="")
    is_default = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)

    class Meta:
        unique_together = [("entreprise", "code")]


class CentreCout(ModeleEntreprise):
    class TypeCentre(models.TextChoices):
        DEPARTEMENT = "departement", "Département"
        BOUTIQUE = "boutique", "Boutique"
        PROJET = "projet", "Projet"

    code = models.CharField(max_length=32)
    name = models.CharField(max_length=120)
    type = models.CharField(max_length=20, choices=TypeCentre.choices, default=TypeCentre.DEPARTEMENT)
    is_active = models.BooleanField(default=True)

    class Meta:
        unique_together = [("entreprise", "code")]


class TauxChange(ModeleEntreprise):
    currency = models.CharField(max_length=3, validators=[valider_code_devise_iso])
    rate_to_base = models.DecimalField(max_digits=14, decimal_places=6)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = [("entreprise", "currency")]


class PeriodeFiscale(ModeleEntreprise):
    name = models.CharField(max_length=120)
    start_date = models.DateField()
    end_date = models.DateField()
    is_locked = models.BooleanField(default=False)
    locked_at = models.DateTimeField(null=True, blank=True)
    locked_by = models.CharField(max_length=120, blank=True, default="")

    class Meta:
        ordering = ["start_date"]


class TauxTaxe(ModeleEntreprise):
    class Portee(models.TextChoices):
        VENTES = "ventes", "Ventes"
        ACHATS = "achats", "Achats"
        LES_DEUX = "les_deux", "Ventes et achats"

    class Categorie(models.TextChoices):
        TCA = "tca", "TCA"
        TVA = "tva", "TVA / VAT"
        TAXE_VENTE = "taxe_vente", "Taxe de vente / Sales Tax"
        ITBIS = "itbis", "ITBIS"
        RETENUE = "retenue_source", "Retenue à la source"
        ACOMPTE = "acompte", "Acompte"
        EXONERE = "exonere", "Exonéré"

    code = models.CharField(max_length=32)
    name = models.CharField(max_length=120)
    rate_percent = models.DecimalField(max_digits=6, decimal_places=3)
    scope = models.CharField(max_length=16, choices=Portee.choices, default=Portee.LES_DEUX)
    category = models.CharField(max_length=24, choices=Categorie.choices, default=Categorie.TCA)
    is_compound = models.BooleanField(default=False)
    is_withholding = models.BooleanField(default=False)
    collected_account_code = models.CharField(max_length=20, default="2410")
    deductible_account_code = models.CharField(max_length=20, default="1410")
    is_active = models.BooleanField(default=True)

    class Meta:
        unique_together = [("entreprise", "code")]


class DeclarationTaxe(ModeleEntreprise):
    class Statut(models.TextChoices):
        PREPAREE = "préparée", "Préparée"
        DECLAREE = "déclarée", "Déclarée"
        PAYEE = "payée", "Payée"

    period_label = models.CharField(max_length=80)
    start_date = models.DateField()
    end_date = models.DateField()
    due_date = models.DateField()
    taxable_sales_cents = models.BigIntegerField(default=0)
    tca_collected_cents = models.BigIntegerField(default=0)
    taxable_purchases_cents = models.BigIntegerField(default=0)
    tca_deductible_cents = models.BigIntegerField(default=0)
    withholding_cents = models.BigIntegerField(default=0)
    acomptes_verses_cents = models.BigIntegerField(default=0)
    net_payable_cents = models.BigIntegerField(default=0)
    status = models.CharField(max_length=16, choices=Statut.choices, default=Statut.PREPAREE)
    filed_at = models.DateTimeField(null=True, blank=True)
    paid_at = models.DateTimeField(null=True, blank=True)
    journal_entry_id = models.UUIDField(null=True, blank=True)


class JournalAudit(ModeleEntreprise):
    """Journal d'audit immuable chaîné par empreinte SHA-256."""

    class Action(models.TextChoices):
        CREATION = "création", "Création"
        MODIFICATION = "modification", "Modification"
        EXTOURNE = "extourne", "Extourne"
        SUPPRESSION = "suppression", "Suppression"
        VALIDATION = "validation", "Validation"
        VERROUILLAGE = "verrouillage", "Verrouillage"
        CONNEXION = "connexion", "Connexion"

    timestamp = models.DateTimeField(default=timezone.now)
    user_id = models.CharField(max_length=64)
    user_name = models.CharField(max_length=120)
    user_role = models.CharField(max_length=60)
    action = models.CharField(max_length=24, choices=Action.choices)
    entity_type = models.CharField(max_length=80)
    entity_id = models.CharField(max_length=64)
    entity_label = models.CharField(max_length=180)
    before_summary = models.TextField(blank=True, default="")
    after_summary = models.TextField(blank=True, default="")
    before_values_json = models.JSONField(default=dict, blank=True)
    after_values_json = models.JSONField(default=dict, blank=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=255, blank=True, default="")
    chain_index = models.PositiveIntegerField(default=0)
    previous_hash = models.CharField(max_length=64, default="GENESIS")
    hash = models.CharField(max_length=64, blank=True, default="")

    class Meta:
        ordering = ["-chain_index", "-timestamp"]

    @classmethod
    def enregistrer_scelle(cls, *, entreprise: Entreprise, **kwargs) -> "JournalAudit":
        dernier = cls.objects.filter(entreprise=entreprise).order_by("-chain_index").first()
        index_suivant = (dernier.chain_index + 1) if dernier else 0
        prev_hash = dernier.hash if dernier and dernier.hash else "GENESIS"
        horodatage = kwargs.pop("timestamp", timezone.now())
        empreinte = calculer_empreinte_audit(
            chain_index=index_suivant,
            previous_hash=prev_hash,
            timestamp=horodatage.isoformat(),
            user_id=kwargs.get("user_id", ""),
            action=kwargs.get("action", ""),
            entity_type=kwargs.get("entity_type", ""),
            entity_id=kwargs.get("entity_id", ""),
            entity_label=kwargs.get("entity_label", ""),
            after_summary=kwargs.get("after_summary", ""),
            before_values=kwargs.get("before_values_json", {}),
            after_values=kwargs.get("after_values_json", {}),
            ip_address=str(kwargs.get("ip_address") or ""),
        )
        return cls.objects.create(
            entreprise=entreprise,
            timestamp=horodatage,
            chain_index=index_suivant,
            previous_hash=prev_hash,
            hash=empreinte,
            **kwargs,
        )


class PieceJointe(ModeleEntreprise):
    file_name = models.CharField(max_length=255)
    file_type = models.CharField(max_length=100)
    size_bytes = models.BigIntegerField(default=0)
    fiscal_year = models.CharField(max_length=32)
    uploaded_by = models.CharField(max_length=120)
    linked_type = models.CharField(max_length=64, blank=True, default="")
    linked_id = models.CharField(max_length=64, blank=True, default="")
    linked_label = models.CharField(max_length=180, blank=True, default="")
    extracted_vendor = models.CharField(max_length=180, blank=True, default="")
    extracted_date = models.DateField(null=True, blank=True)
    extracted_amount_cents = models.BigIntegerField(null=True, blank=True)
    extracted_tax_cents = models.BigIntegerField(null=True, blank=True)
    file = models.FileField(upload_to="pieces_jointes/", null=True, blank=True)


class IntegrationExterne(ModeleEntreprise):
    name = models.CharField(max_length=120)
    category = models.CharField(max_length=32)
    description = models.TextField(blank=True, default="")
    status = models.CharField(max_length=24, default="déconnectée")
    mode = models.CharField(max_length=16, default="simulation")
    endpoint_url = models.TextField(blank=True, default="")
    encrypted_api_key = models.TextField(blank=True, default="")
    api_key_hint = models.CharField(max_length=16, blank=True, default="")
    sync_frequency = models.CharField(max_length=24, default="manuel")
    sandbox_mode = models.BooleanField(default=True)
    last_sync_at = models.DateTimeField(null=True, blank=True)
    last_test_at = models.DateTimeField(null=True, blank=True)
    last_test_status = models.CharField(max_length=16, blank=True, default="")
    last_test_message = models.TextField(blank=True, default="")
    sync_logs = models.JSONField(default=list, blank=True)


class RegleAutomatisation(ModeleEntreprise):
    name = models.CharField(max_length=180)
    trigger = models.CharField(max_length=48)
    threshold_value = models.IntegerField(default=0)
    action_label = models.CharField(max_length=180)
    notify_email = models.EmailField(blank=True, default="")
    is_active = models.BooleanField(default=True)
    last_triggered_count = models.IntegerField(default=0)


class PlanAbonnement(models.Model):
    """Catalogue des forfaits commerciaux ClairLivre (tarifs et limites configurés côté serveur/Admin)."""

    code = models.CharField(max_length=40, unique=True, db_index=True)
    name = models.CharField(max_length=120)
    tagline = models.CharField(max_length=180, blank=True, default="")
    description = models.TextField(blank=True, default="")
    currency = models.CharField(
        max_length=3, default="USD", validators=[valider_code_devise_iso]
    )
    monthly_price_cents = models.BigIntegerField(default=0)
    annual_price_cents = models.BigIntegerField(default=0)
    allows_monthly = models.BooleanField(default=True)
    allows_annual = models.BooleanField(default=True)
    trial_eligible = models.BooleanField(default=False)
    trial_duration_days = models.PositiveSmallIntegerField(default=0)
    is_free = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    display_order = models.PositiveSmallIntegerField(default=1)
    features = models.JSONField(default=list, blank=True)
    limits = models.JSONField(default=dict, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Forfait d'abonnement"
        verbose_name_plural = "Forfaits d'abonnement"
        ordering = ["display_order", "code"]

    def __str__(self) -> str:
        return f"{self.name} ({self.code})"


class AbonnementEntreprise(models.Model):
    """Abonnement actif ou en essai d'une entreprise avec instantané tarifaire au moment de la souscription."""

    class Statut(models.TextChoices):
        GRATUIT = "gratuit", "Gratuit"
        ESSAI = "essai", "Essai gratuit"
        EN_ATTENTE_PAIEMENT = "en_attente_paiement", "En attente de paiement"
        ACTIF = "actif", "Actif"
        SUSPENDU = "suspendu", "Suspendu"
        EXPIRE = "expire", "Expiré"
        ANNULE = "annule", "Annulé"

    class Modalite(models.TextChoices):
        GRATUIT = "gratuit", "Gratuit"
        ESSAI = "essai", "Essai gratuit"
        ACHAT = "achat", "Souscription payante"

    class Frequence(models.TextChoices):
        AUCUN = "aucun", "Aucune"
        MENSUEL = "mensuel", "Mensuelle"
        ANNUEL = "annuel", "Annuelle"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    entreprise = models.OneToOneField(Entreprise, on_delete=models.CASCADE, related_name="abonnement")
    plan = models.ForeignKey(PlanAbonnement, on_delete=models.PROTECT, related_name="abonnements")
    plan_code = models.CharField(max_length=40)
    plan_name_snapshot = models.CharField(max_length=120)
    status = models.CharField(max_length=24, choices=Statut.choices, default=Statut.ESSAI, db_index=True)
    modality = models.CharField(max_length=16, choices=Modalite.choices, default=Modalite.ESSAI)
    billing_cycle = models.CharField(max_length=16, choices=Frequence.choices, default=Frequence.MENSUEL)
    unit_price_cents_snapshot = models.BigIntegerField(default=0)
    currency_snapshot = models.CharField(
        max_length=3, default="USD", validators=[valider_code_devise_iso]
    )
    trial_days_snapshot = models.PositiveSmallIntegerField(default=0)
    started_at = models.DateTimeField(default=timezone.now)
    trial_start_at = models.DateTimeField(null=True, blank=True)
    trial_end_at = models.DateTimeField(null=True, blank=True, db_index=True)
    current_period_start = models.DateTimeField(null=True, blank=True)
    current_period_end = models.DateTimeField(null=True, blank=True, db_index=True)
    next_billing_at = models.DateTimeField(null=True, blank=True)
    auto_renew = models.BooleanField(default=False)
    cancel_at_period_end = models.BooleanField(default=False)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    expiration_notified_at = models.DateTimeField(null=True, blank=True)
    pending_upgrade_plan_code = models.CharField(max_length=40, blank=True, default="")
    pending_upgrade_cycle = models.CharField(max_length=16, blank=True, default="")
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Abonnement entreprise"
        verbose_name_plural = "Abonnements entreprises"

    def __str__(self) -> str:
        return f"{self.entreprise.name} — {self.plan_name_snapshot} ({self.status})"


class PaiementAbonnement(models.Model):
    """Transaction de paiement d'abonnement vérifiée côté serveur via référence et signature webhook."""

    class Statut(models.TextChoices):
        EN_ATTENTE = "EN_ATTENTE", "En attente"
        EN_VERIFICATION = "EN_VERIFICATION", "En vérification"
        REUSSI = "REUSSI", "Réussi"
        ECHOUE = "ECHOUE", "Échoué"
        REMBOURSE = "REMBOURSE", "Remboursé"

    class CibleAction(models.TextChoices):
        INITIAL = "initial", "Souscription initiale"
        UPGRADE = "upgrade", "Changement de forfait"
        RENEWAL = "renewal", "Renouvellement"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    entreprise = models.ForeignKey(Entreprise, on_delete=models.CASCADE, related_name="paiements_abonnement")
    abonnement = models.ForeignKey(AbonnementEntreprise, on_delete=models.CASCADE, related_name="paiements")
    initiated_by_id = models.CharField(max_length=64, blank=True, default="")
    initiated_by_name = models.CharField(max_length=160, blank=True, default="")
    plan_code = models.CharField(max_length=40)
    plan_name_snapshot = models.CharField(max_length=120)
    billing_cycle = models.CharField(max_length=16, choices=AbonnementEntreprise.Frequence.choices)
    amount_cents = models.BigIntegerField()
    currency = models.CharField(
        max_length=3, default="USD", validators=[valider_code_devise_iso]
    )
    status = models.CharField(max_length=16, choices=Statut.choices, default=Statut.EN_ATTENTE, db_index=True)
    gateway_code = models.CharField(max_length=40, default="non_configuree")
    payment_method = models.CharField(max_length=32, blank=True, default="")
    payment_sub_brand = models.CharField(max_length=32, blank=True, default="")
    payment_last4 = models.CharField(max_length=8, blank=True, default="")
    wallet_type = models.CharField(max_length=32, blank=True, default="")
    exchange_rate_applied = models.DecimalField(max_digits=14, decimal_places=6, null=True, blank=True)
    converted_amount_cents = models.BigIntegerField(null=True, blank=True)
    converted_currency = models.CharField(max_length=3, blank=True, default="")
    proof_reference = models.CharField(max_length=120, blank=True, default="")
    proof_note = models.TextField(blank=True, default="")
    proof_image_data_url = models.TextField(blank=True, default="")
    proof_submitted_at = models.DateTimeField(null=True, blank=True)
    transaction_reference = models.CharField(max_length=80, unique=True, db_index=True)
    provider_transaction_id = models.CharField(max_length=120, blank=True, default="")
    checkout_url = models.TextField(blank=True, default="")
    idempotency_key = models.CharField(max_length=120, null=True, blank=True, default=None, db_index=True)
    target_action = models.CharField(max_length=24, choices=CibleAction.choices, default=CibleAction.INITIAL)
    failure_reason = models.TextField(blank=True, default="")
    reviewed_by_id = models.CharField(max_length=64, blank=True, default="")
    reviewed_by_name = models.CharField(max_length=160, blank=True, default="")
    reviewed_at = models.DateTimeField(null=True, blank=True)
    refunded_by_id = models.CharField(max_length=64, blank=True, default="")
    refunded_by_name = models.CharField(max_length=160, blank=True, default="")
    refunded_at = models.DateTimeField(null=True, blank=True)
    refund_reason = models.TextField(blank=True, default="")
    paid_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Paiement d'abonnement"
        verbose_name_plural = "Paiements d'abonnement"
        ordering = ["-created_at"]
        unique_together = [("entreprise", "idempotency_key")]

    def __str__(self) -> str:
        return f"{self.transaction_reference} — {self.amount_cents} {self.currency} ({self.status})"


class EvenementWebhookPaiement(models.Model):
    """Journal d'idempotence et de déduplication sur (provider, event_id) pour les webhooks paiement."""

    class StatutTraitement(models.TextChoices):
        TRAITE = "TRAITE", "Traité"
        IGNORE = "IGNORE", "Ignoré"
        REJETE = "REJETE", "Rejeté"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    provider = models.CharField(max_length=40, db_index=True)
    event_id = models.CharField(max_length=160)
    event_type = models.CharField(max_length=120, blank=True, default="")
    target_type = models.CharField(max_length=32, default="subscription", db_index=True)
    transaction_reference = models.CharField(max_length=80, blank=True, default="", db_index=True)
    entreprise = models.ForeignKey(
        Entreprise,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="evenements_webhook_paiement",
    )
    payload_sha256 = models.CharField(max_length=64, blank=True, default="")
    status = models.CharField(
        max_length=16,
        choices=StatutTraitement.choices,
        default=StatutTraitement.TRAITE,
    )
    error_detail = models.TextField(blank=True, default="")
    processed_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Événement webhook paiement"
        verbose_name_plural = "Événements webhook paiement"
        ordering = ["-processed_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["provider", "event_id"],
                name="uniq_webhook_provider_event",
            )
        ]

    def __str__(self) -> str:
        return f"{self.provider}:{self.event_id} ({self.event_type or self.status})"


class HistoriqueAbonnement(models.Model):
    """Historique immuable des créations, essais, changements de forfait, renouvellements et annulations."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    entreprise = models.ForeignKey(Entreprise, on_delete=models.CASCADE, related_name="historiques_abonnement")
    abonnement = models.ForeignKey(AbonnementEntreprise, on_delete=models.CASCADE, related_name="historiques")
    action = models.CharField(max_length=40)
    previous_plan_code = models.CharField(max_length=40, blank=True, default="")
    new_plan_code = models.CharField(max_length=40, blank=True, default="")
    previous_status = models.CharField(max_length=24, blank=True, default="")
    new_status = models.CharField(max_length=24, blank=True, default="")
    previous_cycle = models.CharField(max_length=16, blank=True, default="")
    new_cycle = models.CharField(max_length=16, blank=True, default="")
    amount_cents = models.BigIntegerField(default=0)
    currency = models.CharField(
        max_length=3, default="USD", validators=[valider_code_devise_iso]
    )
    actor_user_id = models.CharField(max_length=64, blank=True, default="")
    actor_name = models.CharField(max_length=160, blank=True, default="")
    reason = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Historique d'abonnement"
        verbose_name_plural = "Historiques d'abonnement"
        ordering = ["-created_at"]


class NotificationLue(models.Model):
    """Enregistre par utilisateur les alertes de la cloche marquées comme lues."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    utilisateur = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="notifications_lues",
    )
    notification_key = models.CharField(max_length=120, db_index=True)
    read_at = models.DateTimeField(default=timezone.now)

    class Meta:
        verbose_name = "Notification lue"
        verbose_name_plural = "Notifications lues"
        unique_together = [("utilisateur", "notification_key")]
        ordering = ["-read_at"]

    def __str__(self) -> str:
        return f"{self.utilisateur_id} · {self.notification_key}"


class AuditPlateforme(models.Model):
    """Journal d'audit immuable et consultable en lecture seule des actions d'administration plateforme."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    actor_user_id = models.CharField(max_length=64, db_index=True)
    actor_email = models.EmailField(blank=True, default="")
    actor_name = models.CharField(max_length=160)
    actor_role = models.CharField(max_length=60, default="Superutilisateur plateforme")
    action = models.CharField(max_length=64, db_index=True)
    target_type = models.CharField(max_length=64, db_index=True)
    target_id = models.CharField(max_length=64, blank=True, default="")
    target_label = models.CharField(max_length=200, blank=True, default="")
    company_id = models.CharField(max_length=64, blank=True, default="", db_index=True)
    company_name = models.CharField(max_length=180, blank=True, default="")
    reason = models.TextField(blank=True, default="")
    ip_address = models.CharField(max_length=64, blank=True, default="")
    metadata_json = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        verbose_name = "Audit plateforme"
        verbose_name_plural = "Audits plateforme"
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.created_at} · {self.actor_name} · {self.action}"


class CouponPlateforme(models.Model):
    """Code promo / remise commerciale applicable aux forfaits SaaS."""

    class TypeRemise(models.TextChoices):
        POURCENT = "percent", "Pourcentage (%)"
        MONTANT_FIXE = "fixed_cents", "Montant fixe"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    code = models.CharField(max_length=40, unique=True, db_index=True)
    description = models.CharField(max_length=255, blank=True, default="")
    discount_type = models.CharField(max_length=16, choices=TypeRemise.choices, default=TypeRemise.POURCENT)
    discount_value = models.BigIntegerField(default=10)
    currency = models.CharField(max_length=3, default="USD", validators=[valider_code_devise_iso])
    applicable_plan_code = models.CharField(max_length=40, blank=True, default="")
    max_redemptions = models.PositiveIntegerField(null=True, blank=True)
    redemptions_count = models.PositiveIntegerField(default=0)
    valid_from = models.DateTimeField(null=True, blank=True)
    valid_until = models.DateTimeField(null=True, blank=True)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Coupon plateforme"
        verbose_name_plural = "Coupons plateforme"
        ordering = ["-created_at"]


class FeatureFlagPlateforme(models.Model):
    """Drapeau fonctionnel activable globalement, par forfait ou par entreprise."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    key = models.CharField(max_length=64, unique=True, db_index=True)
    name = models.CharField(max_length=120)
    description = models.TextField(blank=True, default="")
    enabled_globally = models.BooleanField(default=False)
    plan_codes = models.JSONField(default=list, blank=True)
    company_ids = models.JSONField(default=list, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Feature flag plateforme"
        verbose_name_plural = "Feature flags plateforme"
        ordering = ["key"]


class TicketSupportPlateforme(models.Model):
    """Ticket de support SaaS (métadonnées et suivi, sans accès aux pièces comptables)."""

    class Priorite(models.TextChoices):
        BASSE = "basse", "Basse"
        NORMALE = "normale", "Normale"
        HAUTE = "haute", "Haute"
        URGENTE = "urgente", "Urgente"

    class Statut(models.TextChoices):
        OUVERT = "ouvert", "Ouvert"
        EN_COURS = "en_cours", "En cours"
        EN_ATTENTE = "en_attente", "En attente client"
        RESOLU = "resolu", "Résolu"
        FERME = "ferme", "Fermé"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    reference = models.CharField(max_length=32, unique=True, db_index=True)
    entreprise = models.ForeignKey(Entreprise, null=True, blank=True, on_delete=models.SET_NULL, related_name="tickets_support")
    company_name = models.CharField(max_length=180, blank=True, default="")
    requester_email = models.EmailField()
    subject = models.CharField(max_length=200)
    description = models.TextField(blank=True, default="")
    category = models.CharField(max_length=40, default="general")
    priority = models.CharField(max_length=16, choices=Priorite.choices, default=Priorite.NORMALE, db_index=True)
    status = models.CharField(max_length=16, choices=Statut.choices, default=Statut.OUVERT, db_index=True)
    assigned_to_user_id = models.CharField(max_length=64, blank=True, default="")
    assigned_to_name = models.CharField(max_length=160, blank=True, default="")
    resolution_note = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Ticket support"
        verbose_name_plural = "Tickets support"
        ordering = ["-created_at"]


class AnnonceGlobalePlateforme(models.Model):
    """Annonce globale affichée en bannière et/ou envoyée par courriel aux propriétaires."""

    class Severite(models.TextChoices):
        INFO = "info", "Information"
        AVERTISSEMENT = "warning", "Avertissement"
        MAINTENANCE = "maintenance", "Maintenance"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    title = models.CharField(max_length=160)
    message = models.TextField()
    severity = models.CharField(max_length=20, choices=Severite.choices, default=Severite.INFO)
    is_active = models.BooleanField(default=True, db_index=True)
    show_banner = models.BooleanField(default=True)
    send_email_to_owners = models.BooleanField(default=False)
    emails_sent_count = models.PositiveIntegerField(default=0)
    starts_at = models.DateTimeField(null=True, blank=True)
    ends_at = models.DateTimeField(null=True, blank=True)
    created_by_name = models.CharField(max_length=160, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Annonce globale"
        verbose_name_plural = "Annonces globales"
        ordering = ["-created_at"]


class DemandeRGPDPlateforme(models.Model):
    """Traçabilité des demandes RGPD (export de données / suppression d'entreprise)."""

    class TypeDemande(models.TextChoices):
        EXPORT = "export", "Export de données"
        SUPPRESSION = "suppression", "Suppression de dossier"

    class Statut(models.TextChoices):
        EN_ATTENTE = "en_attente", "En attente"
        EN_COURS = "en_cours", "En cours"
        TERMINEE = "terminee", "Terminée"
        REFUSEE = "refusee", "Refusée"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    entreprise = models.ForeignKey(Entreprise, null=True, blank=True, on_delete=models.SET_NULL, related_name="demandes_rgpd")
    company_name = models.CharField(max_length=180, blank=True, default="")
    request_type = models.CharField(max_length=20, choices=TypeDemande.choices, default=TypeDemande.EXPORT)
    requester_email = models.EmailField()
    status = models.CharField(max_length=20, choices=Statut.choices, default=Statut.EN_ATTENTE, db_index=True)
    reason = models.TextField(blank=True, default="")
    processed_by_name = models.CharField(max_length=160, blank=True, default="")
    processed_at = models.DateTimeField(null=True, blank=True)
    trace_summary = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Demande RGPD"
        verbose_name_plural = "Demandes RGPD"
        ordering = ["-created_at"]


class ModeleEmailPlateforme(models.Model):
    """Modèles d'e-mails transactionnels configurables depuis la console plateforme."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    key = models.CharField(max_length=48, unique=True, db_index=True)
    name = models.CharField(max_length=120)
    subject = models.CharField(max_length=200)
    body_text = models.TextField()
    variables_help = models.CharField(max_length=255, blank=True, default="")
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Modèle d'e-mail plateforme"
        verbose_name_plural = "Modèles d'e-mails plateforme"
        ordering = ["key"]


class AccesSupportExceptionnel(models.Model):
    """Autorisation temporaire, désactivée par défaut, justifiée et journalisée d'accès support métadonnées."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    entreprise = models.ForeignKey(Entreprise, on_delete=models.CASCADE, related_name="acces_support_exceptionnels")
    granted_by_id = models.CharField(max_length=64)
    granted_by_name = models.CharField(max_length=160)
    target_staff_id = models.CharField(max_length=64)
    target_staff_name = models.CharField(max_length=160)
    reason = models.TextField()
    is_active = models.BooleanField(default=False, db_index=True)
    expires_at = models.DateTimeField()
    revoked_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Accès support exceptionnel"
        verbose_name_plural = "Accès support exceptionnels"
        ordering = ["-created_at"]


class DonPlateforme(models.Model):
    """Don ou soutien à la plateforme ClairLivre (7 moyens manuels + Stripe Payment Element + PayPal Orders v2)."""

    class Statut(models.TextChoices):
        EN_ATTENTE = "EN_ATTENTE", "En attente"
        EN_VERIFICATION = "EN_VERIFICATION", "En vérification"
        REUSSI = "REUSSI", "Réussi"
        ECHOUE = "ECHOUE", "Échoué"
        REMBOURSE = "REMBOURSE", "Remboursé"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    entreprise = models.ForeignKey(
        Entreprise,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="dons_plateforme",
    )
    utilisateur = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="dons_plateforme",
    )
    donor_name = models.CharField(max_length=160, blank=True, default="")
    donor_email = models.EmailField(blank=True, default="")
    company_name = models.CharField(max_length=180, blank=True, default="")
    message = models.CharField(max_length=300, blank=True, default="")
    amount_cents = models.BigIntegerField()
    currency = models.CharField(
        max_length=3, default="USD", validators=[valider_code_devise_iso]
    )
    status = models.CharField(
        max_length=20,
        choices=Statut.choices,
        default=Statut.EN_ATTENTE,
        db_index=True,
    )
    gateway_code = models.CharField(max_length=40, default="non_configuree")
    payment_method = models.CharField(max_length=32, blank=True, default="")
    payment_sub_brand = models.CharField(max_length=32, blank=True, default="")
    payment_last4 = models.CharField(max_length=8, blank=True, default="")
    wallet_type = models.CharField(max_length=32, blank=True, default="")
    exchange_rate_applied = models.DecimalField(
        max_digits=14, decimal_places=6, null=True, blank=True
    )
    converted_amount_cents = models.BigIntegerField(null=True, blank=True)
    converted_currency = models.CharField(max_length=3, blank=True, default="")
    proof_reference = models.CharField(max_length=120, blank=True, default="")
    transaction_reference = models.CharField(max_length=80, unique=True, db_index=True)
    provider_transaction_id = models.CharField(max_length=120, blank=True, default="")
    failure_reason = models.TextField(blank=True, default="")
    refund_reason = models.TextField(blank=True, default="")
    source_ip = models.CharField(max_length=64, blank=True, default="")
    paid_at = models.DateTimeField(null=True, blank=True)
    refunded_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Don plateforme"
        verbose_name_plural = "Dons plateforme"
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.transaction_reference} — {self.amount_cents} {self.currency} ({self.status})"


class RegistreEmpreinteEssai(models.Model):
    """Registre permanent d'empreintes hachées empêchant de relancer un essai gratuit après suppression ou transfert."""

    class TypeEmpreinte(models.TextChoices):
        ENTREPRISE = "company", "Entreprise"
        PROPRIETAIRE = "owner_user", "Compte propriétaire"
        EMAIL = "email", "Adresse e-mail canonique"
        TELEPHONE = "phone", "Téléphone E.164"
        GOOGLE_SUB = "google_sub", "Identifiant Google"
        NIF = "nif", "Identifiant fiscal (NIF)"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    fingerprint_hash = models.CharField(max_length=64, unique=True, db_index=True)
    fingerprint_type = models.CharField(max_length=24, choices=TypeEmpreinte.choices, db_index=True)
    first_trial_at = models.DateTimeField(default=timezone.now)
    source_company_id = models.CharField(max_length=64, blank=True, default="")
    source_user_id = models.CharField(max_length=64, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Empreinte d'essai gratuit"
        verbose_name_plural = "Registre des empreintes d'essai gratuit"
        ordering = ["-first_trial_at"]

    def __str__(self) -> str:
        return f"{self.fingerprint_type}:{self.fingerprint_hash[:12]}"




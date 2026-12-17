from django.db import migrations, models
import django.db.models.deletion
import uuid
import apps.noyau.devises


class Migration(migrations.Migration):
    dependencies = [
        ("noyau", "0011_evenement_webhook_target_type"),
        ("ventes", "0013_sessioncaisse_reconciliation"),
    ]

    operations = [
        migrations.CreateModel(
            name="ConfigPasserelleFacturesEntreprise",
            fields=[
                (
                    "id",
                    models.UUIDField(
                        default=uuid.uuid4,
                        editable=False,
                        primary_key=True,
                        serialize=False,
                    ),
                ),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("stripe_enabled", models.BooleanField(default=False)),
                ("stripe_publishable_key", models.CharField(blank=True, default="", max_length=255)),
                ("stripe_secret_key_encrypted", models.TextField(blank=True, default="")),
                ("stripe_secret_hint", models.CharField(blank=True, default="", max_length=16)),
                ("stripe_webhook_secret_encrypted", models.TextField(blank=True, default="")),
                ("stripe_webhook_hint", models.CharField(blank=True, default="", max_length=16)),
                ("paypal_enabled", models.BooleanField(default=False)),
                (
                    "paypal_env",
                    models.CharField(
                        choices=[("sandbox", "Sandbox (Test)"), ("live", "Production (Live)")],
                        default="sandbox",
                        max_length=16,
                    ),
                ),
                ("paypal_client_id", models.CharField(blank=True, default="", max_length=255)),
                ("paypal_client_secret_encrypted", models.TextField(blank=True, default="")),
                ("paypal_secret_hint", models.CharField(blank=True, default="", max_length=16)),
                ("paypal_webhook_id", models.CharField(blank=True, default="", max_length=128)),
                ("default_bank_account_id", models.UUIDField(blank=True, null=True)),
                ("supported_currencies", models.JSONField(blank=True, default=list)),
                (
                    "entreprise",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="%(class)s_elements",
                        to="noyau.entreprise",
                    ),
                ),
            ],
            options={
                "verbose_name": "Configuration passerelle factures",
                "verbose_name_plural": "Configurations passerelles factures",
            },
        ),
        migrations.AddConstraint(
            model_name="configpasserellefacturesentreprise",
            constraint=models.UniqueConstraint(
                fields=("entreprise",),
                name="ventes_config_passerelle_entreprise_uniq",
            ),
        ),
        migrations.CreateModel(
            name="PaiementEnLigneFacture",
            fields=[
                (
                    "id",
                    models.UUIDField(
                        default=uuid.uuid4,
                        editable=False,
                        primary_key=True,
                        serialize=False,
                    ),
                ),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("transaction_reference", models.CharField(db_index=True, max_length=80, unique=True)),
                ("idempotency_key", models.CharField(blank=True, db_index=True, default="", max_length=128)),
                ("payment_method", models.CharField(default="carte_en_ligne", max_length=32)),
                ("gateway_code", models.CharField(db_index=True, default="stripe", max_length=32)),
                ("provider_transaction_id", models.CharField(blank=True, db_index=True, default="", max_length=160)),
                ("checkout_url", models.TextField(blank=True, default="")),
                ("amount_cents", models.BigIntegerField()),
                (
                    "currency",
                    models.CharField(
                        default="USD",
                        max_length=3,
                        validators=[apps.noyau.devises.valider_code_devise_iso],
                    ),
                ),
                (
                    "status",
                    models.CharField(
                        choices=[
                            ("EN_ATTENTE", "En attente"),
                            ("REUSSI", "Réussi"),
                            ("ECHOUE", "Échoué"),
                            ("REMBOURSE", "Remboursé"),
                        ],
                        db_index=True,
                        default="EN_ATTENTE",
                        max_length=16,
                    ),
                ),
                ("payment_sub_brand", models.CharField(blank=True, default="", max_length=32)),
                ("payment_last4", models.CharField(blank=True, default="", max_length=8)),
                ("wallet_type", models.CharField(blank=True, default="", max_length=32)),
                ("encaissement_id", models.UUIDField(blank=True, db_index=True, null=True)),
                ("refund_journal_entry_id", models.UUIDField(blank=True, null=True)),
                ("failure_reason", models.TextField(blank=True, default="")),
                ("refund_reason", models.TextField(blank=True, default="")),
                ("paid_at", models.DateTimeField(blank=True, null=True)),
                ("refunded_at", models.DateTimeField(blank=True, null=True)),
                (
                    "customer",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="paiements_en_ligne",
                        to="ventes.client",
                    ),
                ),
                (
                    "document",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="paiements_en_ligne",
                        to="ventes.documentvente",
                    ),
                ),
                (
                    "entreprise",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="%(class)s_elements",
                        to="noyau.entreprise",
                    ),
                ),
            ],
            options={
                "verbose_name": "Paiement en ligne facture",
                "verbose_name_plural": "Paiements en ligne factures",
                "ordering": ["-created_at"],
            },
        ),
        migrations.AddConstraint(
            model_name="paiementenlignefacture",
            constraint=models.CheckConstraint(
                check=models.Q(("amount_cents__gt", 0)),
                name="ventes_paiement_en_ligne_montant_positif",
            ),
        ),
    ]

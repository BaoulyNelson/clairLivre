from django.db import migrations, models
import django.db.models.deletion
import uuid


class Migration(migrations.Migration):
    dependencies = [
        ("noyau", "0009_pos_payments_and_notification_prefs"),
    ]

    operations = [
        migrations.AddField(
            model_name="paiementabonnement",
            name="payment_sub_brand",
            field=models.CharField(blank=True, default="", max_length=32),
        ),
        migrations.AddField(
            model_name="paiementabonnement",
            name="payment_last4",
            field=models.CharField(blank=True, default="", max_length=8),
        ),
        migrations.AddField(
            model_name="paiementabonnement",
            name="wallet_type",
            field=models.CharField(blank=True, default="", max_length=32),
        ),
        migrations.CreateModel(
            name="EvenementWebhookPaiement",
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
                ("provider", models.CharField(db_index=True, max_length=40)),
                ("event_id", models.CharField(max_length=160)),
                ("event_type", models.CharField(blank=True, default="", max_length=120)),
                (
                    "transaction_reference",
                    models.CharField(blank=True, db_index=True, default="", max_length=80),
                ),
                ("payload_sha256", models.CharField(blank=True, default="", max_length=64)),
                (
                    "status",
                    models.CharField(
                        choices=[
                            ("TRAITE", "Traité"),
                            ("IGNORE", "Ignoré"),
                            ("REJETE", "Rejeté"),
                        ],
                        default="TRAITE",
                        max_length=16,
                    ),
                ),
                ("error_detail", models.TextField(blank=True, default="")),
                ("processed_at", models.DateTimeField(auto_now_add=True)),
                (
                    "entreprise",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="evenements_webhook_paiement",
                        to="noyau.entreprise",
                    ),
                ),
            ],
            options={
                "verbose_name": "Événement webhook paiement",
                "verbose_name_plural": "Événements webhook paiement",
                "ordering": ["-processed_at"],
            },
        ),
        migrations.AddConstraint(
            model_name="evenementwebhookpaiement",
            constraint=models.UniqueConstraint(
                fields=("provider", "event_id"),
                name="uniq_webhook_provider_event",
            ),
        ),
    ]

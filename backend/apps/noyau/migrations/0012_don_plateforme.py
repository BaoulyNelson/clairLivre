from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion
import uuid
import apps.noyau.models


class Migration(migrations.Migration):
    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
        ("noyau", "0011_evenement_webhook_target_type"),
    ]

    operations = [
        migrations.CreateModel(
            name="DonPlateforme",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("donor_name", models.CharField(blank=True, default="", max_length=160)),
                ("donor_email", models.EmailField(blank=True, default="", max_length=254)),
                ("company_name", models.CharField(blank=True, default="", max_length=180)),
                ("message", models.CharField(blank=True, default="", max_length=300)),
                ("amount_cents", models.BigIntegerField()),
                ("currency", models.CharField(default="USD", max_length=3, validators=[apps.noyau.models.valider_code_devise_iso])),
                ("status", models.CharField(choices=[("EN_ATTENTE", "En attente"), ("EN_VERIFICATION", "En vérification"), ("REUSSI", "Réussi"), ("ECHOUE", "Échoué"), ("REMBOURSE", "Remboursé")], db_index=True, default="EN_ATTENTE", max_length=20)),
                ("gateway_code", models.CharField(default="non_configuree", max_length=40)),
                ("payment_method", models.CharField(blank=True, default="", max_length=32)),
                ("payment_sub_brand", models.CharField(blank=True, default="", max_length=32)),
                ("payment_last4", models.CharField(blank=True, default="", max_length=8)),
                ("wallet_type", models.CharField(blank=True, default="", max_length=32)),
                ("exchange_rate_applied", models.DecimalField(blank=True, decimal_places=6, max_digits=14, null=True)),
                ("converted_amount_cents", models.BigIntegerField(blank=True, null=True)),
                ("converted_currency", models.CharField(blank=True, default="", max_length=3)),
                ("proof_reference", models.CharField(blank=True, default="", max_length=120)),
                ("transaction_reference", models.CharField(db_index=True, max_length=80, unique=True)),
                ("provider_transaction_id", models.CharField(blank=True, default="", max_length=120)),
                ("failure_reason", models.TextField(blank=True, default="")),
                ("refund_reason", models.TextField(blank=True, default="")),
                ("source_ip", models.CharField(blank=True, default="", max_length=64)),
                ("paid_at", models.DateTimeField(blank=True, null=True)),
                ("refunded_at", models.DateTimeField(blank=True, null=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("entreprise", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="dons_plateforme", to="noyau.entreprise")),
                ("utilisateur", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="dons_plateforme", to=settings.AUTH_USER_MODEL)),
            ],
            options={
                "verbose_name": "Don plateforme",
                "verbose_name_plural": "Dons plateforme",
                "ordering": ["-created_at"],
            },
        ),
    ]

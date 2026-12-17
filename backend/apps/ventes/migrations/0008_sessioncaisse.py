import uuid
from django.db import migrations, models
import django.db.models.deletion
import django.utils.timezone


class Migration(migrations.Migration):
    dependencies = [
        ("noyau", "0001_initial"),
        ("ventes", "0007_migrer_codes_barres_produits_existants"),
    ]

    operations = [
        migrations.CreateModel(
            name="SessionCaisse",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("cashier_id", models.CharField(blank=True, default="", max_length=64)),
                ("cashier_name", models.CharField(blank=True, default="", max_length=120)),
                ("bank_account_id", models.UUIDField(blank=True, null=True)),
                ("warehouse_id", models.UUIDField(blank=True, null=True)),
                (
                    "status",
                    models.CharField(
                        choices=[("ouverte", "Ouverte"), ("fermee", "Fermée")],
                        db_index=True,
                        default="ouverte",
                        max_length=16,
                    ),
                ),
                ("opened_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("closed_at", models.DateTimeField(blank=True, null=True)),
                ("opening_float_cents", models.BigIntegerField(default=0)),
                ("expected_cash_cents", models.BigIntegerField(default=0)),
                ("counted_cash_cents", models.BigIntegerField(blank=True, null=True)),
                ("variance_cents", models.BigIntegerField(default=0)),
                ("cash_sales_cents", models.BigIntegerField(default=0)),
                ("other_sales_cents", models.BigIntegerField(default=0)),
                ("refunds_cash_cents", models.BigIntegerField(default=0)),
                ("tickets_count", models.PositiveIntegerField(default=0)),
                ("notes", models.TextField(blank=True, default="")),
                ("variance_journal_entry_id", models.UUIDField(blank=True, null=True)),
                (
                    "entreprise",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="%(class)s_set",
                        to="noyau.entreprise",
                    ),
                ),
            ],
            options={
                "ordering": ["-opened_at", "-created_at"],
                "constraints": [
                    models.CheckConstraint(
                        check=(
                            models.Q(opening_float_cents__gte=0)
                            & models.Q(cash_sales_cents__gte=0)
                            & models.Q(other_sales_cents__gte=0)
                            & models.Q(refunds_cash_cents__gte=0)
                        ),
                        name="ventes_sessioncaisse_montants_positifs",
                    )
                ],
            },
        ),
    ]

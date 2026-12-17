import uuid
from django.db import migrations, models
import django.db.models.deletion

from apps.noyau.devises import valider_code_devise_iso


class Migration(migrations.Migration):
    dependencies = [
        ("noyau", "0008_plateforme_console_enrichissement"),
        ("ventes", "0011_stock_transferts_et_inventaires"),
    ]

    operations = [
        migrations.AddField(
            model_name="client",
            name="segment",
            field=models.CharField(
                choices=[("RETAIL", "Détail"), ("B2B", "B2B / Entreprise"), ("VIP", "VIP / Privilège")],
                default="RETAIL",
                max_length=16,
            ),
        ),
        migrations.AddField(
            model_name="client",
            name="loyalty_points",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="produit",
            name="brand",
            field=models.CharField(blank=True, default="", max_length=80),
        ),
        migrations.AddField(
            model_name="produit",
            name="image_url",
            field=models.TextField(blank=True, default=""),
        ),
        migrations.AddField(
            model_name="produit",
            name="track_batches",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="produit",
            name="track_serials",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="produit",
            name="reserved_qty",
            field=models.DecimalField(decimal_places=3, default=0, max_digits=14),
        ),
        migrations.AddField(
            model_name="produit",
            name="reserved_by_warehouse",
            field=models.JSONField(blank=True, default=dict),
        ),
        migrations.AddField(
            model_name="sessioncaisse",
            name="register_id",
            field=models.UUIDField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="sessioncaisse",
            name="register_name",
            field=models.CharField(blank=True, default="", max_length=120),
        ),
        migrations.AddField(
            model_name="sessioncaisse",
            name="blind_close",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="sessioncaisse",
            name="balances_by_currency",
            field=models.JSONField(blank=True, default=dict),
        ),
        migrations.CreateModel(
            name="GrilleTarifaire",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("name", models.CharField(max_length=120)),
                ("customer_segment", models.CharField(blank=True, default="", max_length=16)),
                (
                    "currency",
                    models.CharField(default="USD", max_length=3, validators=[valider_code_devise_iso]),
                ),
                ("discount_percent", models.DecimalField(decimal_places=2, default=0, max_digits=5)),
                ("item_prices", models.JSONField(blank=True, default=dict)),
                ("valid_from", models.DateField(blank=True, null=True)),
                ("valid_to", models.DateField(blank=True, null=True)),
                ("is_active", models.BooleanField(default=True)),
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
                "ordering": ["-created_at"],
            },
        ),
        migrations.AddConstraint(
            model_name="grilletarifaire",
            constraint=models.CheckConstraint(
                check=models.Q(discount_percent__gte=0) & models.Q(discount_percent__lte=100),
                name="ventes_grilletarifaire_remise_valide",
            ),
        ),
        migrations.CreateModel(
            name="PosteCaisse",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("code", models.CharField(max_length=32)),
                ("name", models.CharField(max_length=120)),
                ("warehouse_id", models.UUIDField(blank=True, null=True)),
                ("bank_account_id", models.UUIDField(blank=True, null=True)),
                ("blind_close_default", models.BooleanField(default=False)),
                ("is_active", models.BooleanField(default=True)),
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
                "ordering": ["code", "name"],
                "unique_together": {("entreprise", "code")},
            },
        ),
        migrations.CreateModel(
            name="LotStock",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("warehouse_id", models.UUIDField(blank=True, null=True)),
                ("batch_number", models.CharField(max_length=64)),
                ("expiry_date", models.DateField(blank=True, null=True)),
                ("qty", models.DecimalField(decimal_places=3, default=0, max_digits=14)),
                ("unit_cost_cents", models.BigIntegerField(default=0)),
                ("notes", models.TextField(blank=True, default="")),
                (
                    "entreprise",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="%(class)s_elements",
                        to="noyau.entreprise",
                    ),
                ),
                (
                    "product",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="lots",
                        to="ventes.produit",
                    ),
                ),
            ],
            options={
                "ordering": ["expiry_date", "created_at"],
                "unique_together": {("entreprise", "product", "warehouse_id", "batch_number")},
            },
        ),
        migrations.AddConstraint(
            model_name="lotstock",
            constraint=models.CheckConstraint(
                check=models.Q(qty__gte=0) & models.Q(unit_cost_cents__gte=0),
                name="ventes_lotstock_positif",
            ),
        ),
    ]

import uuid
from django.db import migrations, models
import django.db.models.deletion
import apps.noyau.devises


class Migration(migrations.Migration):
    dependencies = [
        ("noyau", "0008_plateforme_console_enrichissement"),
        ("ventes", "0009_produit_variants"),
    ]

    operations = [
        migrations.AddField(
            model_name="client",
            name="credit_limit_cents",
            field=models.BigIntegerField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="sessioncaisse",
            name="cash_in_cents",
            field=models.BigIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="sessioncaisse",
            name="cash_out_cents",
            field=models.BigIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="sessioncaisse",
            name="cash_transfers_in_cents",
            field=models.BigIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="sessioncaisse",
            name="cash_transfers_out_cents",
            field=models.BigIntegerField(default=0),
        ),
        migrations.RemoveConstraint(
            model_name="sessioncaisse",
            name="ventes_sessioncaisse_montants_positifs",
        ),
        migrations.AddConstraint(
            model_name="sessioncaisse",
            constraint=models.CheckConstraint(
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
            ),
        ),
        migrations.CreateModel(
            name="MouvementCaisse",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "type",
                    models.CharField(
                        choices=[
                            ("entree", "Entrée de fonds"),
                            ("sortie", "Sortie / Prélèvement coffre"),
                            ("transfert", "Transfert inter-caisses"),
                        ],
                        max_length=16,
                    ),
                ),
                ("amount_cents", models.BigIntegerField()),
                (
                    "currency",
                    models.CharField(
                        default="USD",
                        max_length=3,
                        validators=[apps.noyau.devises.valider_code_devise_iso],
                    ),
                ),
                ("reason", models.CharField(max_length=300)),
                ("reference", models.CharField(blank=True, default="", max_length=80)),
                ("cashier_id", models.CharField(blank=True, default="", max_length=64)),
                ("cashier_name", models.CharField(blank=True, default="", max_length=120)),
                (
                    "entreprise",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="%(class)s_elements",
                        to="noyau.entreprise",
                    ),
                ),
                (
                    "session",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="mouvements_caisse",
                        to="ventes.sessioncaisse",
                    ),
                ),
                (
                    "target_session",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="mouvements_caisse_recus",
                        to="ventes.sessioncaisse",
                    ),
                ),
            ],
            options={
                "ordering": ["-created_at"],
            },
        ),
        migrations.AddConstraint(
            model_name="mouvementcaisse",
            constraint=models.CheckConstraint(
                check=models.Q(amount_cents__gt=0),
                name="ventes_mouvementcaisse_montant_positif",
            ),
        ),
        migrations.CreateModel(
            name="Promotion",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("code", models.CharField(max_length=40)),
                ("name", models.CharField(max_length=120)),
                (
                    "type",
                    models.CharField(
                        choices=[("PERCENTAGE", "Pourcentage (%)"), ("FIXED_AMOUNT", "Montant fixe")],
                        default="PERCENTAGE",
                        max_length=16,
                    ),
                ),
                ("value", models.DecimalField(decimal_places=2, max_digits=14)),
                (
                    "currency",
                    models.CharField(
                        default="USD",
                        max_length=3,
                        validators=[apps.noyau.devises.valider_code_devise_iso],
                    ),
                ),
                ("min_subtotal_cents", models.BigIntegerField(default=0)),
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
                "unique_together": {("entreprise", "code")},
            },
        ),
        migrations.AddConstraint(
            model_name="promotion",
            constraint=models.CheckConstraint(
                check=models.Q(value__gt=0) & models.Q(min_subtotal_cents__gte=0),
                name="ventes_promotion_valeurs_positives",
            ),
        ),
    ]

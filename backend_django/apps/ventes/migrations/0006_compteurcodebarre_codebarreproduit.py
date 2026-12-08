import uuid
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [
        ("noyau", "0001_initial"),
        ("ventes", "0005_produit_barcode"),
    ]

    operations = [
        migrations.CreateModel(
            name="CompteurCodeBarre",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("dernier_numero", models.BigIntegerField(default=0)),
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
                "constraints": [
                    models.UniqueConstraint(
                        fields=("entreprise",),
                        name="ventes_compteur_cb_entreprise_uniq",
                    ),
                    models.CheckConstraint(
                        check=models.Q(("dernier_numero__gte", 0)),
                        name="ventes_compteur_cb_positif",
                    ),
                ],
            },
        ),
        migrations.CreateModel(
            name="CodeBarreProduit",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("code", models.CharField(db_index=True, max_length=64)),
                (
                    "type",
                    models.CharField(
                        choices=[
                            ("EAN13", "EAN-13"),
                            ("UPC_A", "UPC-A (12 chiffres)"),
                            ("ISBN13", "ISBN-13"),
                            ("CODE128", "Code 128"),
                            ("INTERNE", "Code interne libre"),
                        ],
                        default="EAN13",
                        max_length=16,
                    ),
                ),
                (
                    "source",
                    models.CharField(
                        choices=[
                            ("FABRICANT", "Fabricant / Éditeur"),
                            ("GENERE", "Généré par ClairLivre"),
                        ],
                        default="FABRICANT",
                        max_length=16,
                    ),
                ),
                ("principal", models.BooleanField(default=False)),
                (
                    "entreprise",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="%(class)s_elements",
                        to="noyau.entreprise",
                    ),
                ),
                (
                    "produit",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="codes_barres",
                        to="ventes.produit",
                    ),
                ),
            ],
            options={
                "ordering": ["-principal", "created_at"],
                "indexes": [
                    models.Index(fields=["entreprise", "produit"], name="ventes_cb_ent_prod_idx"),
                    models.Index(fields=["entreprise", "code"], name="ventes_cb_ent_code_idx"),
                ],
                "constraints": [
                    models.UniqueConstraint(
                        fields=("entreprise", "code"),
                        name="ventes_codebarre_entreprise_code_uniq",
                    ),
                ],
            },
        ),
    ]

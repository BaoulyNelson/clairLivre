import uuid
from django.db import migrations, models
import django.db.models.deletion
import django.utils.timezone


class Migration(migrations.Migration):
    dependencies = [
        ("noyau", "0008_plateforme_console_enrichissement"),
        ("ventes", "0010_pos_enrichissements"),
    ]

    operations = [
        migrations.CreateModel(
            name="TransfertStock",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("number", models.CharField(max_length=40)),
                ("date", models.DateField(default=django.utils.timezone.localdate)),
                ("source_warehouse_id", models.UUIDField()),
                ("dest_warehouse_id", models.UUIDField()),
                (
                    "status",
                    models.CharField(
                        choices=[
                            ("brouillon", "Brouillon"),
                            ("en_transit", "En transit"),
                            ("recu", "Reçu"),
                            ("annule", "Annulé"),
                        ],
                        db_index=True,
                        default="en_transit",
                        max_length=16,
                    ),
                ),
                ("lines", models.JSONField(blank=True, default=list)),
                ("notes", models.TextField(blank=True, default="")),
                ("created_by", models.CharField(blank=True, default="", max_length=120)),
                ("dispatched_at", models.DateTimeField(blank=True, null=True)),
                ("received_at", models.DateTimeField(blank=True, null=True)),
                ("cancelled_at", models.DateTimeField(blank=True, null=True)),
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
                "ordering": ["-date", "-created_at"],
                "unique_together": {("entreprise", "number")},
            },
        ),
        migrations.CreateModel(
            name="CampagneInventaire",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("number", models.CharField(max_length=40)),
                ("date", models.DateField(default=django.utils.timezone.localdate)),
                ("warehouse_id", models.UUIDField(blank=True, null=True)),
                (
                    "status",
                    models.CharField(
                        choices=[
                            ("en_cours", "En cours"),
                            ("reconcilie", "Réconcilié"),
                            ("annule", "Annulé"),
                        ],
                        db_index=True,
                        default="en_cours",
                        max_length=16,
                    ),
                ),
                ("lines", models.JSONField(blank=True, default=list)),
                ("notes", models.TextField(blank=True, default="")),
                ("created_by", models.CharField(blank=True, default="", max_length=120)),
                ("reconciled_at", models.DateTimeField(blank=True, null=True)),
                ("journal_entry_id", models.UUIDField(blank=True, null=True)),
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
                "ordering": ["-date", "-created_at"],
                "unique_together": {("entreprise", "number")},
            },
        ),
    ]

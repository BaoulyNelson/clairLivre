# Generated manually for ClairLivre platform admin console enrichment, audit, coupons, feature flags, support & GDPR.

import uuid
from django.db import migrations, models
import django.db.models.deletion
import apps.noyau.devises


class Migration(migrations.Migration):

    dependencies = [
        ("noyau", "0007_integrationexterne_secure_config"),
    ]

    operations = [
        migrations.AddField(
            model_name="plateformeconfig",
            name="data_retention_days",
            field=models.PositiveSmallIntegerField(default=30),
        ),
        migrations.AddField(
            model_name="plateformeconfig",
            name="default_trial_days",
            field=models.PositiveSmallIntegerField(default=30),
        ),
        migrations.AddField(
            model_name="plateformeconfig",
            name="maintenance_mode",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="plateformeconfig",
            name="require_platform_2fa",
            field=models.BooleanField(default=True),
        ),
        migrations.AddField(
            model_name="plateformeconfig",
            name="sender_email",
            field=models.EmailField(default="noreply@clairlivre.com", max_length=254),
        ),
        migrations.AddField(
            model_name="entreprise",
            name="deleted_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="entreprise",
            name="deleted_by_id",
            field=models.CharField(blank=True, default="", max_length=64),
        ),
        migrations.AddField(
            model_name="entreprise",
            name="deletion_reason",
            field=models.TextField(blank=True, default=""),
        ),
        migrations.AddField(
            model_name="entreprise",
            name="deletion_scheduled_purge_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="entreprise",
            name="is_deleted",
            field=models.BooleanField(db_index=True, default=False),
        ),
        migrations.AddField(
            model_name="entreprise",
            name="is_suspended",
            field=models.BooleanField(db_index=True, default=False),
        ),
        migrations.AddField(
            model_name="entreprise",
            name="last_activity_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="entreprise",
            name="suspended_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="entreprise",
            name="suspension_reason",
            field=models.TextField(blank=True, default=""),
        ),
        migrations.AlterField(
            model_name="abonnemententreprise",
            name="status",
            field=models.CharField(
                choices=[
                    ("gratuit", "Gratuit"),
                    ("essai", "Essai 30 jours"),
                    ("en_attente_paiement", "En attente de paiement"),
                    ("actif", "Actif"),
                    ("suspendu", "Suspendu"),
                    ("expire", "Expiré"),
                    ("annule", "Annulé"),
                ],
                db_index=True,
                default="essai",
                max_length=24,
            ),
        ),
        migrations.AddField(
            model_name="paiementabonnement",
            name="proof_image_data_url",
            field=models.TextField(blank=True, default=""),
        ),
        migrations.AddField(
            model_name="paiementabonnement",
            name="refund_reason",
            field=models.TextField(blank=True, default=""),
        ),
        migrations.AddField(
            model_name="paiementabonnement",
            name="refunded_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="paiementabonnement",
            name="refunded_by_id",
            field=models.CharField(blank=True, default="", max_length=64),
        ),
        migrations.AddField(
            model_name="paiementabonnement",
            name="refunded_by_name",
            field=models.CharField(blank=True, default="", max_length=160),
        ),
        migrations.AddField(
            model_name="paiementabonnement",
            name="reviewed_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="paiementabonnement",
            name="reviewed_by_id",
            field=models.CharField(blank=True, default="", max_length=64),
        ),
        migrations.AddField(
            model_name="paiementabonnement",
            name="reviewed_by_name",
            field=models.CharField(blank=True, default="", max_length=160),
        ),
        migrations.CreateModel(
            name="AuditPlateforme",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("actor_user_id", models.CharField(db_index=True, max_length=64)),
                ("actor_email", models.EmailField(blank=True, default="", max_length=254)),
                ("actor_name", models.CharField(max_length=160)),
                ("actor_role", models.CharField(default="Superutilisateur plateforme", max_length=60)),
                ("action", models.CharField(db_index=True, max_length=64)),
                ("target_type", models.CharField(db_index=True, max_length=64)),
                ("target_id", models.CharField(blank=True, default="", max_length=64)),
                ("target_label", models.CharField(blank=True, default="", max_length=200)),
                ("company_id", models.CharField(blank=True, db_index=True, default="", max_length=64)),
                ("company_name", models.CharField(blank=True, default="", max_length=180)),
                ("reason", models.TextField(blank=True, default="")),
                ("ip_address", models.CharField(blank=True, default="", max_length=64)),
                ("metadata_json", models.JSONField(blank=True, default=dict)),
                ("created_at", models.DateTimeField(auto_now_add=True, db_index=True)),
            ],
            options={
                "verbose_name": "Audit plateforme",
                "verbose_name_plural": "Audits plateforme",
                "ordering": ["-created_at"],
            },
        ),
        migrations.CreateModel(
            name="CouponPlateforme",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("code", models.CharField(db_index=True, max_length=40, unique=True)),
                ("description", models.CharField(blank=True, default="", max_length=255)),
                (
                    "discount_type",
                    models.CharField(
                        choices=[("percent", "Pourcentage (%)"), ("fixed_cents", "Montant fixe")],
                        default="percent",
                        max_length=16,
                    ),
                ),
                ("discount_value", models.BigIntegerField(default=10)),
                (
                    "currency",
                    models.CharField(
                        default="USD",
                        max_length=3,
                        validators=[apps.noyau.devises.valider_code_devise_iso],
                    ),
                ),
                ("applicable_plan_code", models.CharField(blank=True, default="", max_length=40)),
                ("max_redemptions", models.PositiveIntegerField(blank=True, null=True)),
                ("redemptions_count", models.PositiveIntegerField(default=0)),
                ("valid_from", models.DateTimeField(blank=True, null=True)),
                ("valid_until", models.DateTimeField(blank=True, null=True)),
                ("is_active", models.BooleanField(default=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
            ],
            options={
                "verbose_name": "Coupon plateforme",
                "verbose_name_plural": "Coupons plateforme",
                "ordering": ["-created_at"],
            },
        ),
        migrations.CreateModel(
            name="FeatureFlagPlateforme",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("key", models.CharField(db_index=True, max_length=64, unique=True)),
                ("name", models.CharField(max_length=120)),
                ("description", models.TextField(blank=True, default="")),
                ("enabled_globally", models.BooleanField(default=False)),
                ("plan_codes", models.JSONField(blank=True, default=list)),
                ("company_ids", models.JSONField(blank=True, default=list)),
                ("updated_at", models.DateTimeField(auto_now=True)),
            ],
            options={
                "verbose_name": "Feature flag plateforme",
                "verbose_name_plural": "Feature flags plateforme",
                "ordering": ["key"],
            },
        ),
        migrations.CreateModel(
            name="AnnonceGlobalePlateforme",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("title", models.CharField(max_length=160)),
                ("message", models.TextField()),
                (
                    "severity",
                    models.CharField(
                        choices=[("info", "Information"), ("warning", "Avertissement"), ("maintenance", "Maintenance")],
                        default="info",
                        max_length=20,
                    ),
                ),
                ("is_active", models.BooleanField(db_index=True, default=True)),
                ("show_banner", models.BooleanField(default=True)),
                ("send_email_to_owners", models.BooleanField(default=False)),
                ("emails_sent_count", models.PositiveIntegerField(default=0)),
                ("starts_at", models.DateTimeField(blank=True, null=True)),
                ("ends_at", models.DateTimeField(blank=True, null=True)),
                ("created_by_name", models.CharField(blank=True, default="", max_length=160)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
            ],
            options={
                "verbose_name": "Annonce globale",
                "verbose_name_plural": "Annonces globales",
                "ordering": ["-created_at"],
            },
        ),
        migrations.CreateModel(
            name="ModeleEmailPlateforme",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("key", models.CharField(db_index=True, max_length=48, unique=True)),
                ("name", models.CharField(max_length=120)),
                ("subject", models.CharField(max_length=200)),
                ("body_text", models.TextField()),
                ("variables_help", models.CharField(blank=True, default="", max_length=255)),
                ("updated_at", models.DateTimeField(auto_now=True)),
            ],
            options={
                "verbose_name": "Modèle d'e-mail plateforme",
                "verbose_name_plural": "Modèles d'e-mails plateforme",
                "ordering": ["key"],
            },
        ),
        migrations.CreateModel(
            name="TicketSupportPlateforme",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("reference", models.CharField(db_index=True, max_length=32, unique=True)),
                ("company_name", models.CharField(blank=True, default="", max_length=180)),
                ("requester_email", models.EmailField(max_length=254)),
                ("subject", models.CharField(max_length=200)),
                ("description", models.TextField(blank=True, default="")),
                ("category", models.CharField(default="general", max_length=40)),
                (
                    "priority",
                    models.CharField(
                        choices=[("basse", "Basse"), ("normale", "Normale"), ("haute", "Haute"), ("urgente", "Urgente")],
                        db_index=True,
                        default="normale",
                        max_length=16,
                    ),
                ),
                (
                    "status",
                    models.CharField(
                        choices=[
                            ("ouvert", "Ouvert"),
                            ("en_cours", "En cours"),
                            ("en_attente", "En attente client"),
                            ("resolu", "Résolu"),
                            ("ferme", "Fermé"),
                        ],
                        db_index=True,
                        default="ouvert",
                        max_length=16,
                    ),
                ),
                ("assigned_to_user_id", models.CharField(blank=True, default="", max_length=64)),
                ("assigned_to_name", models.CharField(blank=True, default="", max_length=160)),
                ("resolution_note", models.TextField(blank=True, default="")),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                (
                    "entreprise",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="tickets_support",
                        to="noyau.entreprise",
                    ),
                ),
            ],
            options={
                "verbose_name": "Ticket support",
                "verbose_name_plural": "Tickets support",
                "ordering": ["-created_at"],
            },
        ),
        migrations.CreateModel(
            name="DemandeRGPDPlateforme",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("company_name", models.CharField(blank=True, default="", max_length=180)),
                (
                    "request_type",
                    models.CharField(
                        choices=[("export", "Export de données"), ("suppression", "Suppression de dossier")],
                        default="export",
                        max_length=20,
                    ),
                ),
                ("requester_email", models.EmailField(max_length=254)),
                (
                    "status",
                    models.CharField(
                        choices=[
                            ("en_attente", "En attente"),
                            ("en_cours", "En cours"),
                            ("terminee", "Terminée"),
                            ("refusee", "Refusée"),
                        ],
                        db_index=True,
                        default="en_attente",
                        max_length=20,
                    ),
                ),
                ("reason", models.TextField(blank=True, default="")),
                ("processed_by_name", models.CharField(blank=True, default="", max_length=160)),
                ("processed_at", models.DateTimeField(blank=True, null=True)),
                ("trace_summary", models.TextField(blank=True, default="")),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "entreprise",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="demandes_rgpd",
                        to="noyau.entreprise",
                    ),
                ),
            ],
            options={
                "verbose_name": "Demande RGPD",
                "verbose_name_plural": "Demandes RGPD",
                "ordering": ["-created_at"],
            },
        ),
        migrations.CreateModel(
            name="AccesSupportExceptionnel",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("granted_by_id", models.CharField(max_length=64)),
                ("granted_by_name", models.CharField(max_length=160)),
                ("target_staff_id", models.CharField(max_length=64)),
                ("target_staff_name", models.CharField(max_length=160)),
                ("reason", models.TextField()),
                ("is_active", models.BooleanField(db_index=True, default=False)),
                ("expires_at", models.DateTimeField()),
                ("revoked_at", models.DateTimeField(blank=True, null=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "entreprise",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="acces_support_exceptionnels",
                        to="noyau.entreprise",
                    ),
                ),
            ],
            options={
                "verbose_name": "Accès support exceptionnel",
                "verbose_name_plural": "Accès support exceptionnels",
                "ordering": ["-created_at"],
            },
        ),
    ]

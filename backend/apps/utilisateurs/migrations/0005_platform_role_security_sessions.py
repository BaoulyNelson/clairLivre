# Generated manually for ClairLivre platform RBAC, 2FA, active sessions and failed logins.

import uuid
from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion
import django.utils.timezone


class Migration(migrations.Migration):

    dependencies = [
        ("utilisateurs", "0004_rename_utilisateur_verif_user_idx_utilisateur_utilisa_9f438b_idx"),
    ]

    operations = [
        migrations.AddField(
            model_name="utilisateur",
            name="platform_role",
            field=models.CharField(
                blank=True,
                choices=[("", "Aucun"), ("support", "Support"), ("finance", "Finance"), ("technique", "Technique")],
                db_index=True,
                default="",
                max_length=24,
            ),
        ),
        migrations.AddField(
            model_name="utilisateur",
            name="require_2fa_setup",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="utilisateur",
            name="two_factor_enrolled_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="utilisateur",
            name="two_factor_method",
            field=models.CharField(blank=True, default="email_otp", max_length=16),
        ),
        migrations.CreateModel(
            name="SessionActivePlateforme",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("session_token_id", models.CharField(db_index=True, max_length=80, unique=True)),
                ("ip_address", models.CharField(blank=True, default="", max_length=64)),
                ("user_agent", models.CharField(blank=True, default="", max_length=255)),
                ("is_active", models.BooleanField(db_index=True, default=True)),
                ("last_seen_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("revoked_at", models.DateTimeField(blank=True, null=True)),
                ("revoked_by_name", models.CharField(blank=True, default="", max_length=160)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "utilisateur",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="sessions_actives",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={
                "verbose_name": "Session active",
                "verbose_name_plural": "Sessions actives",
                "ordering": ["-last_seen_at"],
            },
        ),
        migrations.CreateModel(
            name="TentativeConnexionEchouee",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("email", models.EmailField(db_index=True, max_length=254)),
                ("ip_address", models.CharField(blank=True, default="", max_length=64)),
                ("user_agent", models.CharField(blank=True, default="", max_length=255)),
                ("reason", models.CharField(default="Identifiants invalides", max_length=160)),
                ("created_at", models.DateTimeField(auto_now_add=True, db_index=True)),
                (
                    "utilisateur",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="tentatives_echouees",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={
                "verbose_name": "Tentative de connexion échouée",
                "verbose_name_plural": "Tentatives de connexion échouées",
                "ordering": ["-created_at"],
            },
        ),
    ]

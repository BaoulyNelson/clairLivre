import uuid
from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


def marquer_comptes_existants_verifies(apps, schema_editor):
    Utilisateur = apps.get_model("utilisateurs", "Utilisateur")
    for user in Utilisateur.objects.filter(email_verified_at__isnull=True).only("id", "date_joined"):
        Utilisateur.objects.filter(pk=user.pk).update(
            email_verified=True,
            email_verified_at=user.date_joined,
        )


class Migration(migrations.Migration):

    dependencies = [
        ("utilisateurs", "0002_utilisateur_password_updated_at_and_more"),
    ]

    operations = [
        migrations.AddField(
            model_name="utilisateur",
            name="email_verified",
            field=models.BooleanField(db_index=True, default=True),
        ),
        migrations.AddField(
            model_name="utilisateur",
            name="email_verified_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.CreateModel(
            name="JetonVerificationEmail",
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
                ("email", models.EmailField(max_length=254)),
                ("token_hash", models.CharField(db_index=True, max_length=64, unique=True)),
                ("expires_at", models.DateTimeField(db_index=True)),
                ("used_at", models.DateTimeField(blank=True, null=True)),
                ("invalidated_at", models.DateTimeField(blank=True, null=True)),
                ("resend_available_at", models.DateTimeField()),
                ("request_ip", models.CharField(blank=True, default="", max_length=64)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "utilisateur",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="jetons_verification_email",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={
                "verbose_name": "Jeton de vérification e-mail",
                "verbose_name_plural": "Jetons de vérification e-mail",
                "ordering": ["-created_at"],
                "indexes": [
                    models.Index(
                        fields=["utilisateur", "created_at"],
                        name="utilisateur_verif_user_idx",
                    )
                ],
            },
        ),
        migrations.RunPython(
            marquer_comptes_existants_verifies,
            reverse_code=migrations.RunPython.noop,
        ),
    ]

"""Commande Django d'initialisation de la plateforme et du superutilisateur optionnel."""
import os

from django.contrib.auth import get_user_model, password_validation
from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone

from django.db import DatabaseError, connection

from apps.noyau.compat_schema import auditer_schema_mysql
from apps.noyau.models import PlateformeConfig
from apps.utilisateurs.services_mot_de_passe import revoquer_jetons_utilisateur


class Command(BaseCommand):
    help = "Crée la configuration initiale et, si demandé via variables d'environnement, le superutilisateur ClairLivre."

    def _verifier_schema_mysql(self) -> None:
        if connection.vendor != "mysql":
            return
        try:
            rapport = auditer_schema_mysql(connection)
        except DatabaseError:
            return
        legacy = rapport["legacy_sans_defaut"]
        manquantes = rapport["colonnes_manquantes"]
        if legacy:
            noms = ", ".join(f"{c.table_name}.{c.column_name}" for c in legacy[:8])
            suite = f" (+{len(legacy) - 8} autre(s))" if len(legacy) > 8 else ""
            self.stdout.write(
                self.style.WARNING(
                    f"Attention : {len(legacy)} colonne(s) MySQL historique(s) NOT NULL sans défaut "
                    f"détectée(s) ({noms}{suite}). Exécutez "
                    f"« python manage.py reconcilier_schema_mysql --appliquer »."
                )
            )
        if manquantes:
            noms = ", ".join(f"{t}.{c}" for t, c in manquantes[:8])
            suite = f" (+{len(manquantes) - 8} autre(s))" if len(manquantes) > 8 else ""
            self.stdout.write(
                self.style.WARNING(
                    f"Attention : {len(manquantes)} colonne(s) attendue(s) absente(s) en base "
                    f"({noms}{suite}). Exécutez « python manage.py makemigrations && python manage.py migrate »."
                )
            )

    def handle(self, *args, **options):
        _, created = PlateformeConfig.objects.get_or_create(id=1)
        if created:
            self.stdout.write(self.style.SUCCESS("Configuration plateforme initialisée."))
        else:
            self.stdout.write("La configuration plateforme existe déjà; aucune modification effectuée.")

        email = os.environ.get("DJANGO_BOOTSTRAP_SUPERUSER_EMAIL", "").strip().lower()
        password = os.environ.get("DJANGO_BOOTSTRAP_SUPERUSER_PASSWORD", "")
        reset_password = os.environ.get("DJANGO_BOOTSTRAP_SUPERUSER_RESET_PASSWORD", "").strip().lower() in {
            "1",
            "true",
            "yes",
            "on",
        }
        if not email and not password and not reset_password:
            self._verifier_schema_mysql()
            return

        if not email or not password:
            raise CommandError(
                "Les variables DJANGO_BOOTSTRAP_SUPERUSER_EMAIL et "
                "DJANGO_BOOTSTRAP_SUPERUSER_PASSWORD doivent être définies ensemble."
            )

        user_model = get_user_model()
        existing_user = user_model.objects.filter(email=email).first()
        if existing_user:
            if existing_user.is_superuser:
                if reset_password:
                    password_validation.validate_password(password, user=existing_user)
                    existing_user.set_password(password)
                    existing_user.password_updated_at = timezone.now()
                    existing_user.must_change_password = False
                    existing_user.credential_version = (
                        int(getattr(existing_user, "credential_version", 0) or 0) + 1
                    )
                    existing_user.save(
                        update_fields=[
                            "password",
                            "password_updated_at",
                            "must_change_password",
                            "credential_version",
                        ]
                    )
                    revoquer_jetons_utilisateur(existing_user)
                    self.stdout.write(
                        self.style.SUCCESS(
                            "Mot de passe administrateur mis à jour et anciennes sessions révoquées."
                        )
                    )
                    self._verifier_schema_mysql()
                    return
                self.stdout.write("Le superutilisateur existe déjà; aucune modification effectuée.")
                self._verifier_schema_mysql()
                return
            raise CommandError(
                "Un compte non-superutilisateur utilise déjà cette adresse; aucun privilège n'a été modifié."
            )

        from apps.utilisateurs.models import generer_username_depuis_email

        full_name = os.environ.get("DJANGO_BOOTSTRAP_SUPERUSER_NAME", "").strip() or "Administrateur ClairLivre"
        username_final = generer_username_depuis_email(user_model, email)
        candidate = user_model(email=email, username=username_final, full_name=full_name)
        password_validation.validate_password(password, user=candidate)
        user_model.objects.create_superuser(
            email=email,
            username=username_final,
            password=password,
            full_name=full_name,
            password_updated_at=timezone.now(),
        )
        self.stdout.write(self.style.SUCCESS("Superutilisateur initialisé."))
        self._verifier_schema_mysql()

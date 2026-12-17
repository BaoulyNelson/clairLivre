"""Normalise prudemment les anciens numéros (phone -> phone_e164) sans jamais les marquer vérifiés."""
from django.core.management.base import BaseCommand
from apps.utilisateurs.models import Utilisateur
from apps.utilisateurs.services_telephone import normaliser_telephone_e164


class Command(BaseCommand):
    help = (
        "Normalise les numéros legacy Utilisateur.phone vers phone_e164 (E.164) "
        "lorsqu'ils sont valides et uniques, en conservant phone_verified=False."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--region",
            default="",
            help="Code pays ISO optionnel pour les numéros sans indicatif (ex. HT, US, FR, CA).",
        )
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Affiche les modifications envisagées sans écrire en base.",
        )

    def handle(self, *args, **options):
        region = (str(options["region"]) or "").strip().upper() or None
        dry_run = bool(options["dry_run"])
        migres = 0
        ignores = 0
        conflits = 0

        for user in Utilisateur.objects.exclude(phone="").order_by("date_joined"):
            if user.phone_e164:
                continue
            try:
                e164 = normaliser_telephone_e164(user.phone, region_par_defaut=region)
            except ValueError:
                ignores += 1
                self.stdout.write(self.style.WARNING(f"Ignoré (format invalide) : {user.email} -> {user.phone!r}"))
                continue

            if Utilisateur.objects.filter(phone_e164=e164).exclude(id=user.id).exists():
                conflits += 1
                self.stdout.write(self.style.WARNING(f"Conflit d'unicité E.164 : {user.email} -> {e164}"))
                continue

            if not dry_run:
                user.phone_e164 = e164
                user.phone_verified = False
                user.phone_verified_at = None
                user.save(update_fields=["phone_e164", "phone_verified", "phone_verified_at"])
            migres += 1

        mode = "SIMULATION" if dry_run else "TERMINÉ"
        self.stdout.write(
            self.style.SUCCESS(
                f"[{mode}] Normalisés (non vérifiés) : {migres} | Ignorés : {ignores} | Conflits : {conflits}"
            )
        )

"""Commande de gestion réservée au développement pour réinitialiser l'espace de démo."""
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from apps.noyau.models import EspaceSnapshot


class Command(BaseCommand):
    help = "Réinitialise l'espace de démonstration (réservé exclusivement au développement)."

    def add_arguments(self, parser):
        parser.add_argument(
            "--confirmer-dev",
            action="store_true",
            help="Confirme la réinitialisation locale des données de démonstration.",
        )

    def handle(self, *args, **options):
        if not settings.DEBUG:
            raise CommandError(
                "Interdit hors développement : DJANGO_DEBUG doit être activé pour réinitialiser l'espace."
            )
        if not options["confirmer_dev"]:
            raise CommandError("Ajoutez --confirmer-dev pour confirmer la réinitialisation locale.")

        EspaceSnapshot.objects.filter(id=1).delete()
        self.stdout.write(
            self.style.SUCCESS("Instantané démo réinitialisé (commande de développement uniquement).")
        )

"""Commande Django : génère des codes-barres EAN-13 internes (préfixe 20) pour les produits sans code."""
import uuid
from django.core.management.base import BaseCommand, CommandError

from apps.noyau.models import Entreprise
from apps.ventes.services_codes_barres import generer_codes_barres_manquants


class Command(BaseCommand):
    help = "Génère automatiquement des codes-barres EAN-13 internes (préfixe 20) pour les articles sans code-barres."

    def add_arguments(self, parser):
        parser.add_argument(
            "--entreprise",
            dest="entreprise_id",
            default=None,
            help="UUID d'une entreprise spécifique (sinon toutes les entreprises sont traitées).",
        )
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Simule l'opération sans écrire en base de données.",
        )

    def handle(self, *args, **options):
        entreprise_id = options.get("entreprise_id")
        dry_run = bool(options.get("dry_run"))

        if entreprise_id:
            try:
                uid = uuid.UUID(str(entreprise_id))
            except ValueError as exc:
                raise CommandError(f"Identifiant d'entreprise invalide : {entreprise_id}") from exc
            entreprises = list(Entreprise.objects.filter(pk=uid))
            if not entreprises:
                raise CommandError(f"Aucune entreprise trouvée pour l'identifiant {entreprise_id}.")
        else:
            entreprises = list(Entreprise.objects.all().order_by("name"))

        total_generes = 0
        for ent in entreprises:
            resultats = generer_codes_barres_manquants(ent, dry_run=dry_run)
            total_generes += len(resultats)
            if resultats:
                prefixe = "[SIMULATION] " if dry_run else ""
                self.stdout.write(
                    self.style.SUCCESS(
                        f"{prefixe}{ent.name} ({ent.id}) : {len(resultats)} code(s)-barres généré(s)."
                    )
                )

        if total_generes == 0:
            self.stdout.write("Tous les produits disposent déjà d'un code-barres.")
        elif dry_run:
            self.stdout.write(self.style.WARNING(f"Simulation terminée : {total_generes} produit(s) à compléter."))
        else:
            self.stdout.write(self.style.SUCCESS(f"Terminé : {total_generes} code(s)-barres interne(s) généré(s)."))

"""Dry-run or guarded cleanup for the previously identified real-MySQL TEST data."""
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.achats.models import Fournisseur
from apps.noyau.models import Entreprise
from apps.paie_projets.models import Employe
from apps.ventes.models import Client, Produit


class Command(BaseCommand):
    help = "Dry-run or remove the explicitly listed ClairLivre TEST QA entities."

    def add_arguments(self, parser):
        parser.add_argument("--execute", action="store_true")
        parser.add_argument(
            "--confirm-company-id",
            default="",
            help="Required with --execute: d633edf6-53c5-4753-b90c-6100ff4b730c",
        )

    def handle(self, *args, **options):
        company_id = "d633edf6-53c5-4753-b90c-6100ff4b730c"
        customer_names = ["TEST QA E2E 20261205-1825"]
        product_names = ["TEST QA E2E Service 20261205-1825"]
        vendor_names = ["TEST QA E2E Fournisseur 20261205-1825"]
        employee_names = ["TEST QA E2E 20261205"]

        entreprise = Entreprise.objects.filter(id=company_id).first()
        if entreprise is None:
            entreprise = Entreprise.objects.filter(name="TEST ClairLivre QA 20261205-1547").first()

        if entreprise is None:
            raise CommandError("The TEST company was not found. Nothing was deleted.")

        targets = {
            "entreprise": Entreprise.objects.filter(id=entreprise.id),
            "clients": Client.objects.filter(entreprise=entreprise, name__in=customer_names),
            "produits": Produit.objects.filter(entreprise=entreprise, name__in=product_names),
            "fournisseurs": Fournisseur.objects.filter(entreprise=entreprise, name__in=vendor_names),
            "employes": Employe.objects.filter(
                entreprise=entreprise,
            ).filter(
                first_name__icontains="TEST QA E2E"
            ) | Employe.objects.filter(
                entreprise=entreprise,
                last_name__icontains="20261205",
            ),
        }

        for label, queryset in targets.items():
            rows = list(queryset.values_list("id", "name") if label not in {"employes", "entreprise"} else queryset.values_list("id", "name") if label == "entreprise" else queryset.values_list("id", "first_name", "last_name"))
            self.stdout.write(f"{label}: {rows}")

        if not options["execute"]:
            self.stdout.write(self.style.WARNING("DRY-RUN: no data was deleted."))
            return

        if options["confirm_company_id"] != company_id:
            raise CommandError(
                "Refused: --confirm-company-id must equal d633edf6-53c5-4753-b90c-6100ff4b730c"
            )
        if str(entreprise.id) != company_id:
            raise CommandError("Refused: the resolved company ID does not match the TEST company ID.")

        with transaction.atomic():
            for label in ("employes", "fournisseurs", "produits", "clients"):
                deleted, _ = targets[label].delete()
                self.stdout.write(f"deleted {label}: {deleted}")
            deleted, _ = Entreprise.objects.filter(id=entreprise.id).delete()
            self.stdout.write(f"deleted entreprise: {deleted}")

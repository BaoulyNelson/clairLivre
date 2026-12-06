"""Read-only snapshot/SQL diagnostic; safe to run on MySQL with no writes."""
from django.core.management.base import BaseCommand, CommandError

from apps.noyau.models import Entreprise, EspaceSnapshot
from apps.utilisateurs.models import MembreEntreprise
from apps.ventes.models import Client, DocumentVente, Produit
from apps.achats.models import Fournisseur, DocumentAchat


class Command(BaseCommand):
    help = "Read-only compare of SQL entities and EspaceSnapshot company payload."

    def add_arguments(self, parser):
        parser.add_argument("--entreprise", default="")

    def handle(self, *args, **options):
        snap = EspaceSnapshot.objects.filter(pk=1).first()
        payload = snap.payload if (snap and isinstance(snap.payload, dict)) else {}
        companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        qs = Entreprise.objects.all()
        if options["entreprise"]:
            qs = qs.filter(name__icontains=options["entreprise"])
        if not qs.exists():
            raise CommandError("No entreprise matched.")

        for entreprise in qs.order_by("name"):
            cid = str(entreprise.id)
            comp = companies.get(cid) or {}
            sql_users = list(
                MembreEntreprise.objects.filter(entreprise=entreprise, is_active=True)
                .select_related("utilisateur")
                .values_list("utilisateur__email", flat=True)
            )
            snap_users = [
                str(u.get("email") or "").strip().lower()
                for u in (comp.get("users") or [])
                if isinstance(u, dict)
            ]
            sql_counts = {
                "users": len(sql_users),
                "clients": Client.objects.filter(entreprise=entreprise).count(),
                "vendors": Fournisseur.objects.filter(entreprise=entreprise).count(),
                "products": Produit.objects.filter(entreprise=entreprise).count(),
                "sales_documents": DocumentVente.objects.filter(entreprise=entreprise).count(),
                "purchase_documents": DocumentAchat.objects.filter(entreprise=entreprise).count(),
            }
            snap_counts = {
                "users": len(snap_users),
                "clients": len(comp.get("customers") or []) if isinstance(comp, dict) else 0,
                "vendors": len(comp.get("vendors") or []) if isinstance(comp, dict) else 0,
                "products": len(comp.get("products") or []) if isinstance(comp, dict) else 0,
                "sales_documents": len(comp.get("salesDocuments") or []) if isinstance(comp, dict) else 0,
                "purchase_documents": len(comp.get("purchaseDocuments") or []) if isinstance(comp, dict) else 0,
            }
            mismatches = {
                key: {"sql": sql_counts[key], "snapshot": snap_counts[key]}
                for key in sql_counts
                if sql_counts[key] != snap_counts[key]
            }
            snapshot_only_sales = []
            sql_sales_numbers = set(
                str(number).strip().upper()
                for number in DocumentVente.objects.filter(entreprise=entreprise).values_list("number", flat=True)
            )
            for item in comp.get("salesDocuments") or []:
                if isinstance(item, dict):
                    number = str(item.get("number") or "").strip().upper()
                    if number and number not in sql_sales_numbers:
                        snapshot_only_sales.append(number)
            self.stdout.write(
                str({
                    "entreprise": entreprise.name,
                    "company_id": cid,
                    "sql_users": sorted(sql_users),
                    "snapshot_users": sorted(snap_users),
                    "counts": {"sql": sql_counts, "snapshot": snap_counts},
                    "mismatches": mismatches,
                    "snapshot_only_sales": snapshot_only_sales,
                    "snapshot_only_sales_count": len(snapshot_only_sales),
                })
            )

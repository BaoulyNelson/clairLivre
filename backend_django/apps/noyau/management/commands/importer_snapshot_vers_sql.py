"""Guarded snapshot-to-SQL importer for historical snapshot-only financial entities."""
from copy import deepcopy
from decimal import Decimal

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_date

from apps.noyau.models import Entreprise, EspaceSnapshot, JournalAudit
from apps.comptabilite.models import CompteComptable, EcritureComptable
from apps.ventes.models import Client, DocumentVente, LigneDocumentVente, Produit
from apps.achats.models import Fournisseur


class Command(BaseCommand):
    help = "Compare historical snapshot entities with SQL and import only valid snapshot-only records."

    def add_arguments(self, parser):
        parser.add_argument("--execute", action="store_true")
        parser.add_argument("--confirm-company-id", default="")

    def handle(self, *args, **options):
        snap = EspaceSnapshot.objects.filter(pk=1).first()
        payload = snap.payload if (snap and isinstance(snap.payload, dict)) else {}
        companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        report = []

        for entreprise in Entreprise.objects.all().order_by("name"):
            cid = str(entreprise.id)
            company = companies.get(cid)
            if not isinstance(company, dict):
                continue

            company_report = {
                "company": entreprise.name,
                "company_id": cid,
                "clients": {"import": [], "ignore": []},
                "vendors": {"import": [], "ignore": []},
                "products": {"import": [], "ignore": []},
                "sales": {"import": [], "ignore": []},
                "purchases": {"import": [], "ignore": []},
            }

            sql_clients = {
                str(item.code).strip().upper(): item
                for item in Client.objects.filter(entreprise=entreprise)
            }
            for item in company.get("customers") or []:
                if not isinstance(item, dict):
                    continue
                code = str(item.get("code") or "").strip().upper()
                label = str(item.get("name") or item.get("email") or code or "(sans nom)")
                if code and code in sql_clients:
                    company_report["clients"]["ignore"].append({"code": code, "reason": "déjà présent en SQL"})
                elif not code:
                    company_report["clients"]["ignore"].append({"label": label, "reason": "code manquant"})
                else:
                    company_report["clients"]["import"].append({"code": code, "name": label})

            sql_vendors = {
                str(item.code).strip().upper(): item
                for item in Fournisseur.objects.filter(entreprise=entreprise)
            }
            for item in company.get("vendors") or []:
                if not isinstance(item, dict):
                    continue
                code = str(item.get("code") or "").strip().upper()
                label = str(item.get("name") or item.get("email") or code)
                if code and code in sql_vendors:
                    company_report["vendors"]["ignore"].append({"code": code, "reason": "déjà présent en SQL"})
                elif not code:
                    company_report["vendors"]["ignore"].append({"label": label, "reason": "code manquant"})
                else:
                    company_report["vendors"]["import"].append({"code": code, "name": label})

            sql_products = {
                str(item.sku).strip().upper(): item
                for item in Produit.objects.filter(entreprise=entreprise)
            }
            for item in company.get("products") or []:
                if not isinstance(item, dict):
                    continue
                sku = str(item.get("sku") or "").strip().upper()
                label = str(item.get("name") or sku)
                if sku and sku in sql_products:
                    company_report["products"]["ignore"].append({"sku": sku, "reason": "déjà présent en SQL"})
                elif not sku:
                    company_report["products"]["ignore"].append({"label": label, "reason": "SKU manquant"})
                else:
                    company_report["products"]["import"].append({"sku": sku, "name": label})

            sql_sales = set(
                str(number).strip().upper()
                for number in DocumentVente.objects.filter(entreprise=entreprise).values_list("number", flat=True)
            )
            for item in company.get("salesDocuments") or []:
                if not isinstance(item, dict):
                    continue
                number = str(item.get("number") or "").strip().upper()
                total = int(item.get("totalCents") or 0)
                paid = int(item.get("paidCents") or 0)
                if number in sql_sales:
                    company_report["sales"]["ignore"].append({"number": number, "reason": "déjà présent en SQL"})
                elif not number:
                    company_report["sales"]["ignore"].append({"reason": "numéro manquant"})
                elif total < 0 or paid < 0 or paid > total:
                    company_report["sales"]["ignore"].append(
                        {"number": number, "reason": "montants invalides"}
                    )
                else:
                    company_report["sales"]["import"].append(
                        {"number": number, "total_cents": total, "paid_cents": paid}
                    )

            report.append(company_report)

        self.stdout.write(str(report))
        if not options["execute"]:
            self.stdout.write(self.style.WARNING("DRY-RUN: aucune donnée SQL créée."))
            return

        selected = options["confirm_company_id"].strip()
        if not selected:
            raise CommandError("--confirm-company-id is required with --execute.")
        entreprise = Entreprise.objects.filter(id=selected).first()
        if entreprise is None:
            raise CommandError("Company ID not found in SQL.")

        selected_report = next((row for row in report if row["company_id"] == selected), None)
        if selected_report is None:
            raise CommandError("No snapshot company matched this company ID.")

        cid = str(entreprise.id)
        company = companies.get(cid) or {}
        with transaction.atomic():
            for item in company.get("customers") or []:
                code = str(item.get("code") or "").strip().upper()
                if not code or Client.objects.filter(entreprise=entreprise, code__iexact=code).exists():
                    continue
                Client.objects.create(
                    entreprise=entreprise,
                    code=code,
                    name=str(item.get("name") or code)[:180],
                    email=str(item.get("email") or "")[:254],
                    currency=str(item.get("currency") or entreprise.primary_currency or "USD")[:3],
                    is_active=bool(item.get("isActive", True)),
                )

            for item in company.get("vendors") or []:
                code = str(item.get("code") or "").strip().upper()
                if not code or Fournisseur.objects.filter(entreprise=entreprise, code__iexact=code).exists():
                    continue
                Fournisseur.objects.create(
                    entreprise=entreprise,
                    code=code,
                    name=str(item.get("name") or code)[:180],
                    email=str(item.get("email") or "")[:254],
                    currency=str(item.get("currency") or entreprise.primary_currency or "USD")[:3],
                    is_active=bool(item.get("isActive", True)),
                )

            for item in company.get("products") or []:
                sku = str(item.get("sku") or "").strip().upper()
                if not sku or Produit.objects.filter(entreprise=entreprise, sku__iexact=sku).exists():
                    continue
                Produit.objects.create(
                    entreprise=entreprise,
                    sku=sku,
                    name=str(item.get("name") or sku)[:180],
                    type="service" if item.get("type") == "service" else "produit",
                    sale_price_cents=int(item.get("salePriceCents") or 0),
                    purchase_cost_cents=int(item.get("purchaseCostCents") or 0),
                    track_inventory=bool(item.get("trackInventory", True)),
                    stock_qty=Decimal(str(item.get("stockQty") or 0)),
                    reorder_point=Decimal(str(item.get("reorderPoint") or 0)),
                    is_active=bool(item.get("isActive", True)),
                )

            for item in company.get("salesDocuments") or []:
                number = str(item.get("number") or "").strip().upper()
                total = int(item.get("totalCents") or 0)
                paid = int(item.get("paidCents") or 0)
                if not number or DocumentVente.objects.filter(entreprise=entreprise, number__iexact=number).exists():
                    continue
                if total < 0 or paid < 0 or paid > total:
                    continue
                customer_id = item.get("customerId")
                customer = None
                if customer_id:
                    customer = Client.objects.filter(entreprise=entreprise, id=customer_id).first()
                if customer is None:
                    customer = Client.objects.filter(entreprise=entreprise).first()
                if customer is None:
                    continue
                date_value = parse_date(str(item.get("date") or "")[:10]) or timezone.now().date()
                doc = DocumentVente.objects.create(
                    entreprise=entreprise,
                    type=DocumentVente.TypeDocument.FACTURE,
                    number=number,
                    customer=customer,
                    date=date_value,
                    due_date=date_value,
                    currency=str(item.get("currency") or entreprise.primary_currency or "USD")[:3],
                    subtotal_cents=int(item.get("subtotalCents") or 0),
                    discount_total_cents=int(item.get("discountTotalCents") or 0),
                    tax_total_cents=int(item.get("taxTotalCents") or 0),
                    withholding_cents=int(item.get("withholdingCents") or 0),
                    total_cents=total,
                    paid_cents=paid,
                    status="payée" if paid >= total and total > 0 else "partiellement_payée" if paid > 0 else "envoyée",
                )
                LigneDocumentVente.objects.create(
                    document=doc,
                    description=f"Import historique {number}",
                    quantity=Decimal("1"),
                    unit_price_cents=total,
                    subtotal_cents=total,
                    tax_cents=0,
                    total_cents=total,
                )
                compte_client = CompteComptable.objects.filter(
                    entreprise=entreprise,
                    code__in=("P4-1200", "1200"),
                ).order_by("-code").first()
                compte_vente = CompteComptable.objects.filter(
                    entreprise=entreprise,
                    code__in=("P4-4100", "4100"),
                ).order_by("-code").first()
                compte_taxe = CompteComptable.objects.filter(
                    entreprise=entreprise,
                    code__in=("P4-2410", "2410"),
                ).order_by("-code").first()
                if compte_client and compte_vente:
                    tax = int(item.get("taxTotalCents") or 0)
                    subtotal = int(item.get("subtotalCents") or max(0, total - tax))
                    if tax and compte_taxe is None:
                        subtotal = total
                    lines = [
                        {
                            "account": compte_client,
                            "account_code": compte_client.code,
                            "account_name": compte_client.name,
                            "description": f"Import snapshot {doc.number}",
                            "debit_cents": total,
                            "credit_cents": 0,
                            "currency": doc.currency,
                            "contact_id": str(customer.id),
                            "contact_name": customer.name,
                        },
                        {
                            "account": compte_vente,
                            "account_code": compte_vente.code,
                            "account_name": compte_vente.name,
                            "description": f"Import snapshot ventes {doc.number}",
                            "debit_cents": 0,
                            "credit_cents": subtotal,
                            "currency": doc.currency,
                            "contact_id": str(customer.id),
                            "contact_name": customer.name,
                        },
                    ]
                    if tax and compte_taxe:
                        lines.append(
                            {
                                "account": compte_taxe,
                                "account_code": compte_taxe.code,
                                "account_name": compte_taxe.name,
                                "description": f"Import snapshot taxe {doc.number}",
                                "debit_cents": 0,
                                "credit_cents": tax,
                                "currency": doc.currency,
                            }
                        )
                    entry = EcritureComptable.comptabiliser_avec_lignes(
                        entreprise=entreprise,
                        entry_number=f"IMP-{doc.number}",
                        date=doc.date,
                        journal="VE",
                        reference=doc.number,
                        memo="Import historique depuis snapshot",
                        source_type="import_snapshot",
                        source_id=str(doc.id),
                        created_by="importer_snapshot_vers_sql",
                        lignes_data=lines,
                    )
                    doc.journal_entry_id = entry.id
                    doc.save(update_fields=["journal_entry_id"])
                JournalAudit.enregistrer_scelle(
                    entreprise=entreprise,
                    user_id="import_snapshot",
                    user_name="Import snapshot vers SQL",
                    user_role="Migration",
                    action=JournalAudit.Action.CREATION,
                    entity_type="Facture historique importée",
                    entity_id=str(doc.id),
                    entity_label=doc.number,
                    before_summary="Présente uniquement dans EspaceSnapshot",
                    after_summary=f"Créée en SQL avec total {total} cents",
                    before_values_json=deepcopy(item),
                    after_values_json={"number": doc.number, "total_cents": total, "paid_cents": paid},
                )

        self.stdout.write(self.style.SUCCESS("Snapshot import completed for " + entreprise.name))

"""Rejouable P4 financial QA dataset: accounts, tiers, products, bank, employees, taxes."""
from datetime import date

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.achats.models import Fournisseur
from apps.banque.models import CompteBancaire
from apps.comptabilite.models import CompteComptable, EcritureComptable
from apps.noyau.models import Entreprise, EspaceSnapshot, PeriodeFiscale, TauxTaxe
from apps.paie_projets.models import Employe
from apps.ventes.models import Client, Produit


class Command(BaseCommand):
    help = "Seed or reset the complete P4 financial dataset in SQLite QA."

    def handle(self, *args, **options):
        engine = settings.DATABASES["default"]["ENGINE"]
        if engine == "django.db.backends.sqlite3":
            pass
        elif (
            engine == "django.db.backends.mysql"
            and settings.DATABASES["default"].get("PORT") == "3307"
        ):
            pass
        else:
            raise CommandError("seed_financier_pass4 refuses any non-QA database.")

        with transaction.atomic():
            entreprise = Entreprise.objects.filter(name="QA Alpha").first()
            if entreprise is None:
                raise CommandError("Run seed_qa first.")

            periode, _ = PeriodeFiscale.objects.update_or_create(
                entreprise=entreprise,
                name="Exercice P4 2026",
                defaults={
                    "start_date": date(2026, 7, 1),
                    "end_date": date(2027, 6, 30),
                    "is_locked": False,
                    "locked_at": None,
                    "locked_by": "",
                },
            )

            EcritureComptable.objects.filter(
                entreprise=entreprise,
                source_type="seed_pass4",
            ).delete()
            Fournisseur.objects.filter(entreprise=entreprise, code__startswith="P4-V").delete()
            Client.objects.filter(entreprise=entreprise, code__startswith="P4-C").delete()
            Produit.objects.filter(entreprise=entreprise, sku__startswith="P4-P").delete()
            Employe.objects.filter(entreprise=entreprise, code__startswith="P4-E").delete()
            CompteBancaire.objects.filter(entreprise=entreprise, name__startswith="P4-").delete()
            TauxTaxe.objects.filter(entreprise=entreprise, code__startswith="P4-").delete()
            CompteComptable.objects.filter(entreprise=entreprise, code__startswith="P4-").delete()

            plan = [
                ("P4-1110", "Banque principale", "actif", "actif", "debit"),
                ("P4-1120", "Banque secondaire", "actif", "actif", "debit"),
                ("P4-1130", "Caisse", "actif", "actif", "debit"),
                ("P4-1200", "Clients", "actif", "actif", "debit"),
                ("P4-1300", "Stocks", "actif", "actif", "debit"),
                ("P4-1410", "TCA déductible", "actif", "actif", "debit"),
                ("P4-2100", "Fournisseurs", "passif", "passif", "credit"),
                ("P4-2410", "TCA collectée", "passif", "passif", "credit"),
                ("P4-3000", "Capital", "capitaux", "capitaux", "credit"),
                ("P4-4100", "Ventes", "produits", "produits", "credit"),
                ("P4-5100", "Achats", "charges", "charges", "debit"),
                ("P4-6100", "Charges de personnel", "charges", "charges", "debit"),
                ("P4-6200", "Cotisations sociales", "charges", "charges", "debit"),
                ("P4-7100", "Produits financiers", "produits", "produits", "credit"),
                ("P4-8100", "Charges financières", "charges", "charges", "debit"),
            ]
            accounts = {}
            for code, name, type_name, nature, normal in plan:
                accounts[code] = CompteComptable.objects.create(
                    entreprise=entreprise,
                    code=code,
                    name=name,
                    type=type_name,
                    nature=nature,
                    normal_balance=normal,
                    currency="HTG",
                    is_active=True,
                )

            taux_tva = TauxTaxe.objects.create(
                entreprise=entreprise,
                code="P4-TVA10",
                name="TCA 10 %",
                rate_percent="10.000",
                scope=TauxTaxe.Portee.LES_DEUX,
                category=TauxTaxe.Categorie.TCA,
                collected_account_code="P4-2410",
                deductible_account_code="P4-1410",
                is_active=True,
            )

            for index in range(1, 11):
                Client.objects.create(
                    entreprise=entreprise,
                    code=f"P4-C{index:02d}",
                    name=f"P4 Client {index:02d}",
                    email=f"p4.client{index:02d}@qa.invalid",
                    currency="HTG",
                    default_tax_id=taux_tva.id,
                    is_active=True,
                )

            for index in range(1, 7):
                Fournisseur.objects.create(
                    entreprise=entreprise,
                    code=f"P4-V{index:02d}",
                    name=f"P4 Fournisseur {index:02d}",
                    email=f"p4.vendor{index:02d}@qa.invalid",
                    currency="HTG",
                    default_tax_id=taux_tva.id,
                    is_active=True,
                )

            for index in range(1, 16):
                stocked = index <= 10
                Produit.objects.create(
                    entreprise=entreprise,
                    sku=f"P4-P{index:02d}",
                    name=f"P4 {'Produit stocké' if stocked else 'Service'} {index:02d}",
                    type=Produit.TypeProduit.PRODUIT if stocked else Produit.TypeProduit.SERVICE,
                    sale_price_cents=10000 + index * 500,
                    purchase_cost_cents=6000 + index * 300,
                    tax_rate_id=taux_tva.id,
                    sales_account_id=accounts["P4-4100"].id,
                    cogs_account_id=accounts["P4-5100"].id,
                    inventory_account_id=accounts["P4-1300"].id,
                    track_inventory=stocked,
                    stock_qty=25 if stocked else 0,
                    reorder_point=5 if stocked else 0,
                    is_active=True,
                )

            bank_specs = [
                ("P4-Banque principale", "P4-1110"),
                ("P4-Banque secondaire", "P4-1120"),
                ("P4-Caisse", "P4-1130"),
            ]
            for index, (name, gl_code) in enumerate(bank_specs, start=1):
                CompteBancaire.objects.create(
                    entreprise=entreprise,
                    name=name,
                    bank_name="Banque QA P4",
                    account_number_masked=f"****{index:04d}",
                    type=CompteBancaire.TypeCompte.COURANT if index < 3 else CompteBancaire.TypeCompte.CAISSE,
                    currency="HTG",
                    gl_account_id=accounts[gl_code].id,
                    opening_balance_cents=1000000 if index == 1 else 500000 if index == 2 else 100000,
                    is_simulated_connected=True,
                )

            for index in range(1, 4):
                Employe.objects.create(
                    entreprise=entreprise,
                    code=f"P4-E{index:02d}",
                    first_name=f"P4Employe",
                    last_name=f"{index:02d}",
                    role_title="Employé QA",
                    base_salary_cents=2500000 + index * 250000,
                    transport_allowance_cents=50000,
                    is_active=True,
                )

            EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number="P4-ANO-0001",
                date=periode.start_date,
                journal="AN",
                reference="Seed P4",
                memo="Capital initial P4",
                source_type="seed_pass4",
                source_id="P4",
                created_by="seed_financier_pass4",
                lignes_data=[
                    {
                        "account": accounts["P4-1110"],
                        "account_code": "P4-1110",
                        "account_name": "Banque principale",
                        "debit_cents": 1000000,
                        "credit_cents": 0,
                        "currency": "HTG",
                    },
                    {
                        "account": accounts["P4-3000"],
                        "account_code": "P4-3000",
                        "account_name": "Capital",
                        "debit_cents": 0,
                        "credit_cents": 1000000,
                        "currency": "HTG",
                    },
                ],
            )

            snap, _ = EspaceSnapshot.objects.get_or_create(id=1)
            payload = dict(snap.payload) if isinstance(snap.payload, dict) else {}
            companies = dict(payload.get("companies") or {})
            cid = str(entreprise.id)
            company = dict(companies.get(cid) or {})
            company["customers"] = [
                {
                    "id": str(client.id),
                    "code": client.code,
                    "name": client.name,
                    "email": client.email,
                    "currency": client.currency,
                    "isActive": client.is_active,
                }
                for client in Client.objects.filter(entreprise=entreprise, code__startswith="P4-C").order_by("code")
            ]
            company["vendors"] = [
                {
                    "id": str(vendor.id),
                    "code": vendor.code,
                    "name": vendor.name,
                    "email": vendor.email,
                    "currency": vendor.currency,
                    "isActive": vendor.is_active,
                }
                for vendor in Fournisseur.objects.filter(entreprise=entreprise, code__startswith="P4-V").order_by("code")
            ]
            company["products"] = [
                {
                    "id": str(product.id),
                    "sku": product.sku,
                    "name": product.name,
                    "type": product.type,
                    "salePriceCents": product.sale_price_cents,
                    "purchaseCostCents": product.purchase_cost_cents,
                    "trackInventory": product.track_inventory,
                    "stockQty": float(product.stock_qty),
                    "reorderPoint": float(product.reorder_point),
                    "isActive": product.is_active,
                }
                for product in Produit.objects.filter(entreprise=entreprise, sku__startswith="P4-P").order_by("sku")
            ]
            company["bankAccounts"] = [
                {
                    "id": str(bank.id),
                    "name": bank.name,
                    "bankName": bank.bank_name,
                    "accountNumberMasked": bank.account_number_masked,
                    "currency": bank.currency,
                    "openingBalanceCents": bank.opening_balance_cents,
                    "isSimulatedConnected": bank.is_simulated_connected,
                }
                for bank in CompteBancaire.objects.filter(entreprise=entreprise, name__startswith="P4-").order_by("name")
            ]
            company["employees"] = [
                {
                    "id": str(employee.id),
                    "code": employee.code,
                    "firstName": employee.first_name,
                    "lastName": employee.last_name,
                    "baseSalaryCents": employee.base_salary_cents,
                    "transportAllowanceCents": employee.transport_allowance_cents,
                    "isActive": employee.is_active,
                }
                for employee in Employe.objects.filter(entreprise=entreprise, code__startswith="P4-E").order_by("code")
            ]
            company["taxRates"] = [
                {
                    "id": str(taux_tva.id),
                    "code": taux_tva.code,
                    "name": taux_tva.name,
                    "ratePercent": float(taux_tva.rate_percent),
                    "scope": taux_tva.scope,
                    "isActive": taux_tva.is_active,
                }
            ]
            companies[cid] = company
            payload["companies"] = companies
            snap.payload = payload
            snap.save(update_fields=["payload", "updated_at"])

        self.stdout.write(
            self.style.SUCCESS(
                "P4 seed reset: plan 15 accounts, 10 clients, 6 vendors, 15 products/services, "
                "3 banks, 3 employees, 1 tax, 1 opening balance entry."
            )
        )

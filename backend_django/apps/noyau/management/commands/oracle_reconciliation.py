"""Independent accounting reconciliation oracle for QA: direct reads, no app calculators."""
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import connection

from apps.noyau.models import Entreprise


class Command(BaseCommand):
    help = "Recalculate financial totals directly from ledger line SQL, independently of app services."

    def add_arguments(self, parser):
        parser.add_argument("--entreprise", default="QA Alpha")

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
            raise CommandError("The oracle is restricted to QA SQLite or QA MariaDB 3307.")

        name = (options["entreprise"] or "").strip()
        entreprise = Entreprise.objects.filter(name=name).first()
        if entreprise is None:
            raise CommandError(f"QA entreprise not found: {name}")

        company_id = str(entreprise.id)
        company_id_sqlite = company_id.replace("-", "")
        with connection.cursor() as cursor:
            cursor.execute(
                """
                SELECT l.account_code,
                       SUM(l.debit_cents) AS debit_cents,
                       SUM(l.credit_cents) AS credit_cents,
                       SUM(l.debit_cents) - SUM(l.credit_cents) AS net_cents
                FROM comptabilite_ligneecriture l
                JOIN comptabilite_ecriturecomptable e ON e.id = l.ecriture_id
                WHERE e.entreprise_id = %s
                  AND e.status = 'validée'
                GROUP BY l.account_code
                ORDER BY l.account_code
                """,
                [company_id_sqlite],
            )
            balance_rows = cursor.fetchall()

            cursor.execute(
                """
                SELECT COALESCE(SUM(total_cents - paid_cents), 0)
                FROM ventes_documentvente
                WHERE entreprise_id = %s
                  AND type = 'facture'
                  AND status != 'annulée'
                """,
                [company_id_sqlite],
            )
            clients_due = int(cursor.fetchone()[0] or 0)

            cursor.execute(
                """
                SELECT COALESCE(SUM(total_cents - paid_cents), 0)
                FROM achats_documentachat
                WHERE entreprise_id = %s
                  AND type = 'facture_fournisseur'
                  AND status != 'annulée'
                """,
                [company_id_sqlite],
            )
            vendors_due = int(cursor.fetchone()[0] or 0)

            cursor.execute(
                """
                SELECT COALESCE(SUM(opening_balance_cents), 0)
                FROM banque_comptebancaire
                WHERE entreprise_id = %s
                """,
                [company_id_sqlite],
            )
            bank_opening = int(cursor.fetchone()[0] or 0)

            cursor.execute(
                """
                SELECT COALESCE(SUM(amount_cents), 0)
                FROM banque_transactionbancaire
                WHERE entreprise_id = %s
                """,
                [company_id_sqlite],
            )
            bank_transactions = int(cursor.fetchone()[0] or 0)

            cursor.execute(
                """
                SELECT COALESCE(SUM(tax_total_cents), 0)
                FROM ventes_documentvente
                WHERE entreprise_id = %s
                  AND status != 'annulée'
                """,
                [company_id_sqlite],
            )
            tax_collected = int(cursor.fetchone()[0] or 0)

            cursor.execute(
                """
                SELECT COALESCE(SUM(tax_total_cents), 0)
                FROM achats_documentachat
                WHERE entreprise_id = %s
                  AND status != 'annulée'
                """,
                [company_id_sqlite],
            )
            tax_deductible = int(cursor.fetchone()[0] or 0)

        debit_total = sum(int(row[1] or 0) for row in balance_rows)
        credit_total = sum(int(row[2] or 0) for row in balance_rows)
        result = {
            "entreprise": name,
            "balance": [
                {
                    "account_code": row[0],
                    "debit_cents": int(row[1] or 0),
                    "credit_cents": int(row[2] or 0),
                    "net_cents": int(row[3] or 0),
                }
                for row in balance_rows
            ],
            "ledger_debit_cents": debit_total,
            "ledger_credit_cents": credit_total,
            "ledger_balanced": debit_total == credit_total,
            "client_receivables_cents": clients_due,
            "vendor_payables_cents": vendors_due,
            "bank_opening_cents": bank_opening,
            "bank_transactions_cents": bank_transactions,
            "bank_book_cents": bank_opening + bank_transactions,
            "tax_collected_cents": tax_collected,
            "tax_deductible_cents": tax_deductible,
            "tax_payable_cents": tax_collected - tax_deductible,
        }
        self.stdout.write(self.style.SUCCESS(str(result)))

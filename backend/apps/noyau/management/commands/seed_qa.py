"""Create a reproducible, non-production two-company QA dataset."""
from datetime import date

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from apps.noyau.models import Entreprise, EspaceSnapshot, PeriodeFiscale
from apps.noyau.services_snapshot import enregistrer_entreprise_dans_snapshot
from apps.utilisateurs.models import MembreEntreprise, Utilisateur


class Command(BaseCommand):
    help = "Create the isolated ClairLivre QA companies and RBAC users."

    def add_arguments(self, parser):
        parser.add_argument(
            "--password",
            default="ClairLivre-QA-only-2026!",
            help="Password assigned to the synthetic QA users.",
        )

    def handle(self, *args, **options):
        module = getattr(settings, "SETTINGS_MODULE", "")
        if module not in {"config.settings_qa", "config.settings_qa_mysql"}:
            raise CommandError("seed_qa refuses to run outside settings_qa or settings_qa_mysql.")

        password = options["password"]
        if len(password) < 8:
            raise CommandError("The QA password must contain at least 8 characters.")

        alpha, _ = Entreprise.objects.update_or_create(
            name="QA Alpha",
            defaults={
                "primary_currency": "HTG",
                "country_code": "HT",
                "country_pack_code": "HT_PCGH",
                "accounting_standard": "PCGH",
            },
        )
        beta, _ = Entreprise.objects.update_or_create(
            name="QA Beta",
            defaults={
                "primary_currency": "USD",
                "country_code": "US",
                "country_pack_code": "US_GAAP",
                "accounting_standard": "US_GAAP",
            },
        )
        for entreprise in (alpha, beta):
            PeriodeFiscale.objects.update_or_create(
                entreprise=entreprise,
                name="Exercice QA 2026-2027",
                defaults={
                    "start_date": date(2026, 7, 1),
                    "end_date": date(2027, 6, 30),
                    "is_locked": False,
                    "locked_at": None,
                    "locked_by": "",
                },
            )

        users = (
            ("owner.alpha@qa.invalid", "QA Owner Alpha", alpha, MembreEntreprise.Role.PROPRIETAIRE),
            ("accountant.alpha@qa.invalid", "QA Accountant Alpha", alpha, MembreEntreprise.Role.COMPTABLE),
            ("reader.alpha@qa.invalid", "QA Read-only Alpha", alpha, MembreEntreprise.Role.LECTURE_SEULE),
            ("outsider.beta@qa.invalid", "QA Owner Beta", beta, MembreEntreprise.Role.PROPRIETAIRE),
        )
        from apps.utilisateurs.models import generer_username_depuis_email

        for email, full_name, entreprise, role in users:
            utilisateur, _ = Utilisateur.objects.get_or_create(
                email=email,
                defaults={
                    "full_name": full_name,
                    "username": generer_username_depuis_email(Utilisateur, email),
                },
            )
            utilisateur.full_name = full_name
            utilisateur.set_password(password)
            utilisateur.save(update_fields=["full_name", "password"])
            MembreEntreprise.objects.update_or_create(
                utilisateur=utilisateur,
                entreprise=entreprise,
                defaults={"role": role, "is_active": True},
            )

        owner_alpha = Utilisateur.objects.get(email="owner.alpha@qa.invalid")
        owner_beta = Utilisateur.objects.get(email="outsider.beta@qa.invalid")
        enregistrer_entreprise_dans_snapshot(alpha, owner_alpha, role=MembreEntreprise.Role.PROPRIETAIRE)
        enregistrer_entreprise_dans_snapshot(beta, owner_beta, role=MembreEntreprise.Role.PROPRIETAIRE)
        snapshot, _ = EspaceSnapshot.objects.get_or_create(id=1)
        payload = dict(snapshot.payload) if isinstance(snapshot.payload, dict) else {}
        companies = dict(payload.get("companies") or {})
        for entreprise in (alpha, beta):
            company_id = str(entreprise.id)
            company_snapshot = dict(companies.get(company_id) or {})
            company_snapshot["fiscalPeriods"] = [
                {
                    "id": str(period.id),
                    "name": period.name,
                    "startDate": period.start_date.isoformat(),
                    "endDate": period.end_date.isoformat(),
                    "isLocked": period.is_locked,
                }
                for period in PeriodeFiscale.objects.filter(entreprise=entreprise).order_by("-start_date")[:12]
            ]
            companies[company_id] = company_snapshot
        payload["companies"] = companies
        snapshot.payload = payload
        snapshot.save(update_fields=["payload", "updated_at"])
        self.stdout.write(
            self.style.SUCCESS(
                "QA seed ready: 2 companies, 4 users (owner, accountant, read-only, separate-company owner)."
            )
        )

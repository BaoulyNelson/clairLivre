"""Observed HTTP matrix for exposed API routes (GET-only, non-destructive)."""
import re

from django.core.management.base import BaseCommand
from django.urls import URLPattern, URLResolver, get_resolver
from rest_framework.test import APIClient

from apps.noyau.models import Entreprise
from apps.utilisateurs.models import MembreEntreprise, Utilisateur


class Command(BaseCommand):
    help = "Generate an observed route x auth matrix without mutating data."

    def flatten(self, patterns, prefix=""):
        rows = []
        for pattern in patterns:
            route = prefix + str(pattern.pattern)
            if isinstance(pattern, URLResolver):
                rows.extend(self.flatten(pattern.url_patterns, route))
            elif isinstance(pattern, URLPattern):
                if "api/v1/" in route and not re.search(r"<[^>]+>", route):
                    rows.append("/" + route.lstrip("/").replace("^", "").replace("$", ""))
        return rows

    def handle(self, *args, **options):
        routes = sorted(set(self.flatten(get_resolver().url_patterns)))
        owner = Utilisateur.objects.filter(email="owner.alpha@qa.invalid").first()
        reader = Utilisateur.objects.filter(email="reader.alpha@qa.invalid").first()
        alpha = Entreprise.objects.filter(name="QA Alpha").first()
        beta = Entreprise.objects.filter(name="QA Beta").first()

        owner_client = APIClient()
        reader_client = APIClient()
        if owner:
            owner_client.force_authenticate(owner)
        if reader:
            reader_client.force_authenticate(reader)

        matrix = []
        for route in routes:
            if route in {"/api/v1/schema/", "/api/v1/docs/"}:
                continue
            anon = APIClient().get(route)
            owner_headers = {"HTTP_X_COMPANY_ID": str(alpha.id)} if alpha else {}
            reader_headers = {"HTTP_X_COMPANY_ID": str(beta.id)} if beta else {}
            owner_status = owner_client.get(route, **owner_headers).status_code if owner else 401
            reader_status = reader_client.get(route, **reader_headers).status_code if reader else 401
            matrix.append({
                "route": route,
                "anonymous": anon.status_code,
                "owner_alpha": owner_status,
                "reader_beta": reader_status,
            })
        self.stdout.write(str(matrix))

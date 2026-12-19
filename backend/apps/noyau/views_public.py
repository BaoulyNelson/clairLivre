import re
from decimal import Decimal

from django.views.generic import TemplateView

from .services_abonnement import assurer_forfaits_par_defaut


class PageTarifsView(TemplateView):
    template_name = "tarifs.html"

    def get_context_data(self, **kwargs):
        context = super().get_context_data(**kwargs)
        plans = assurer_forfaits_par_defaut()
        plans_publics = []
        for plan in plans:
            if not plan.is_active:
                continue
            tagline = plan.tagline
            description = plan.description
            if plan.code == "gratuit_limite":
                jours = max(1, int(plan.trial_duration_days))
                if (
                    tagline in {
                        "Démarrage simplifié sans facturation",
                        "Fonctionnalités réduites pendant l'essai gratuit",
                    }
                    or re.fullmatch(r"Essai gratuit \d+ jours aux fonctionnalités réduites", tagline)
                ):
                    tagline = f"Essai gratuit de {jours} jour{'s' if jours != 1 else ''} aux fonctionnalités réduites"
                if (
                    description
                    in {
                        "Démarrage comptable essentiel en partie double pour un utilisateur unique.",
                        "Accès limité aux fonctions comptables essentielles (un seul utilisateur, une seule fois).",
                    }
                    or re.fullmatch(
                        r"Accès limité aux fonctions comptables essentielles pendant \d+ jours "
                        r"\(un seul utilisateur, une seule fois\)\.",
                        description,
                    )
                ):
                    description = (
                        "Accès limité aux fonctions comptables essentielles "
                        f"pendant {jours} jour{'s' if jours != 1 else ''} "
                        "(un seul utilisateur, une seule fois)."
                    )
            plans_publics.append(
                {
                    "name": plan.name,
                    "tagline": tagline,
                    "description": description,
                    "currency": plan.currency,
                    "monthly_price_cents": plan.monthly_price_cents,
                    "annual_price_cents": plan.annual_price_cents,
                    "monthly_price": Decimal(plan.monthly_price_cents) / Decimal(100),
                    "annual_price": Decimal(plan.annual_price_cents) / Decimal(100),
                    "allows_monthly": plan.allows_monthly,
                    "allows_annual": plan.allows_annual,
                    "trial_eligible": plan.trial_eligible,
                    "trial_duration_days": plan.trial_duration_days,
                    "is_free": plan.is_free,
                    "features": plan.features,
                }
            )
        context["plans"] = plans_publics
        return context


class PageFonctionnalitesView(TemplateView):
    template_name = "fonctionnalites.html"


class PageMentionsLegalesView(TemplateView):
    template_name = "mentions_legales.html"


class PageGuidesView(TemplateView):
    template_name = "guides.html"


class PageBlogView(TemplateView):
    template_name = "blog.html"

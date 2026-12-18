from decimal import Decimal

from django.views.generic import TemplateView

from .services_abonnement import assurer_forfaits_par_defaut


class PageTarifsView(TemplateView):
    template_name = "tarifs.html"

    def get_context_data(self, **kwargs):
        context = super().get_context_data(**kwargs)
        plans = assurer_forfaits_par_defaut()
        context["plans"] = [
            {
                "name": plan.name,
                "tagline": plan.tagline,
                "description": plan.description,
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
            for plan in plans
            if plan.is_active
        ]
        return context


class PageFonctionnalitesView(TemplateView):
    template_name = "fonctionnalites.html"


class PageMentionsLegalesView(TemplateView):
    template_name = "mentions_legales.html"


class PageGuidesView(TemplateView):
    template_name = "guides.html"


class PageBlogView(TemplateView):
    template_name = "blog.html"

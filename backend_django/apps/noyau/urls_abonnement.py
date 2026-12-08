"""Routage de l'API abonnements & forfaits (/api/v1/abonnements/)."""
from django.urls import path
from .views_abonnement import (
    AnnulerChangementEnAttenteView,
    AnnulerRenouvellementView,
    ChangerAbonnementView,
    ConfirmerPaiementDevView,
    DevisSouscriptionView,
    InitierPaiementAbonnementView,
    MonAbonnementView,
    PlanAdminDetailView,
    PlansCatalogueView,
    SoumettrePreuvePaiementView,
    ValiderPaiementAdminView,
    WebhookPaiementAbonnementView,
)

urlpatterns = [
    path("plans/", PlansCatalogueView.as_view(), name="abonnements-plans"),
    path("plans/<str:code>/", PlanAdminDetailView.as_view(), name="abonnements-plan-admin"),
    path("devis/", DevisSouscriptionView.as_view(), name="abonnements-devis"),
    path("mon-espace/", MonAbonnementView.as_view(), name="abonnements-mon-espace"),
    path("changer/", ChangerAbonnementView.as_view(), name="abonnements-changer"),
    path("annuler-changement/", AnnulerChangementEnAttenteView.as_view(), name="abonnements-annuler-changement"),
    path("annuler-renouvellement/", AnnulerRenouvellementView.as_view(), name="abonnements-annuler-renouvellement"),
    path("initier-paiement/", InitierPaiementAbonnementView.as_view(), name="abonnements-initier-paiement"),
    path("paiements/soumettre-preuve/", SoumettrePreuvePaiementView.as_view(), name="abonnements-soumettre-preuve"),
    path("paiements/valider-admin/", ValiderPaiementAdminView.as_view(), name="abonnements-valider-admin"),
    path("paiements/webhook/", WebhookPaiementAbonnementView.as_view(), name="abonnements-webhook"),
    path("paiements/confirmer-dev/", ConfirmerPaiementDevView.as_view(), name="abonnements-confirmer-dev"),
]

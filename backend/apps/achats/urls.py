from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import (
    BonCommandeAchatViewSet,
    DocumentAchatViewSet,
    FournisseurViewSet,
    NoteFraisEmployeViewSet,
    PaiementFournisseurViewSet,
    ReceptionMarchandiseViewSet,
)

router = DefaultRouter()
router.register("fournisseurs", FournisseurViewSet, basename="fournisseurs")
router.register("bons-commande", BonCommandeAchatViewSet, basename="bons-commande")
router.register("receptions", ReceptionMarchandiseViewSet, basename="receptions")
router.register("documents", DocumentAchatViewSet, basename="documents-achat")
router.register("paiements", PaiementFournisseurViewSet, basename="paiements-fournisseurs")
router.register("notes-frais", NoteFraisEmployeViewSet, basename="notes-frais")

urlpatterns = [path("", include(router.urls))]

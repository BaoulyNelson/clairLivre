from django.urls import include, path
from rest_framework.routers import DefaultRouter
from .views import (
    BalanceGeneraleView,
    CalendrierEtalementViewSet,
    CommentaireComptableViewSet,
    CompteComptableViewSet,
    EcritureComptableViewSet,
    ImmobilisationViewSet,
    LigneBudgetViewSet,
    TacheRevisionViewSet,
    VueRapportViewSet,
)

router = DefaultRouter()
router.register("comptes", CompteComptableViewSet, basename="compte-comptable")
router.register("ecritures", EcritureComptableViewSet, basename="ecriture-comptable")
router.register("immobilisations", ImmobilisationViewSet, basename="immobilisation")
router.register("budgets", LigneBudgetViewSet, basename="budget")
router.register("etalements", CalendrierEtalementViewSet, basename="etalement")
router.register("taches-revision", TacheRevisionViewSet, basename="tache-revision")
router.register("commentaires", CommentaireComptableViewSet, basename="commentaire-comptable")
router.register("vues-rapports", VueRapportViewSet, basename="vue-rapport")

urlpatterns = [
    path("balance-generale/", BalanceGeneraleView.as_view(), name="balance-generale"),
    path("", include(router.urls)),
]

from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import (
    ChequeEmisViewSet,
    CompteBancaireViewSet,
    RapprochementBancaireViewSet,
    RegleBancaireViewSet,
    TransactionBancaireViewSet,
)

router = DefaultRouter()
router.register("comptes", CompteBancaireViewSet, basename="comptes-bancaires")
router.register("transactions", TransactionBancaireViewSet, basename="transactions-bancaires")
router.register("regles", RegleBancaireViewSet, basename="regles-bancaires")
router.register("rapprochements", RapprochementBancaireViewSet, basename="rapprochements")
router.register("cheques", ChequeEmisViewSet, basename="cheques")

urlpatterns = [path("", include(router.urls))]

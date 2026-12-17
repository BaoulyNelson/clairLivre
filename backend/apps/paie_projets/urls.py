from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import (
    CyclePaieViewSet,
    DemandeCongeViewSet,
    EmployeViewSet,
    ImportMassePaieView,
    ProjetViewSet,
    SaisieTempsViewSet,
    TacheInterneViewSet,
)

router = DefaultRouter()
router.register("employes", EmployeViewSet, basename="employes")
router.register("cycles-paie", CyclePaieViewSet, basename="cycles-paie")
router.register("conges", DemandeCongeViewSet, basename="conges")
router.register("projets", ProjetViewSet, basename="projets")
router.register("saisies-temps", SaisieTempsViewSet, basename="saisies-temps")
router.register("taches-internes", TacheInterneViewSet, basename="taches-internes")

urlpatterns = [
    path("import-masse/", ImportMassePaieView.as_view(), name="paie-import-masse"),
    path("", include(router.urls)),
]

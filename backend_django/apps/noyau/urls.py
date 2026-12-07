from django.urls import include, path
from rest_framework.routers import DefaultRouter
from .views import (
    CentreCoutViewSet,
    DeclarationTaxeViewSet,
    DemandeContactView,
    EntrepotViewSet,
    EntrepriseActiveView,
    EntrepriseViewSet,
    EspaceSnapshotView,
    EtablissementViewSet,
    GeoDefaultsView,
    IntegrationExterneViewSet,
    JournalAuditViewSet,
    PeriodeFiscaleViewSet,
    PieceJointeViewSet,
    PlateformeConfigView,
    RegleAutomatisationViewSet,
    ReinitialiserEspaceView,
    TauxChangeViewSet,
    TauxTaxeViewSet,
)
from .views_notifications import (
    NotificationsEtatView,
    NotificationsMarquerLuesView,
)
from .views_plateforme_admin import (
    PlateformeAdminApercuView,
    PlateformeAdminEntrepriseAbonnementView,
    PlateformeAdminMonProfilView,
    PlateformeAdminUtilisateurReinitialiserMdpView,
    PlateformeAdminUtilisateurView,
)

router = DefaultRouter()
router.register("entreprises", EntrepriseViewSet, basename="entreprise")
router.register("etablissements", EtablissementViewSet, basename="etablissement")
router.register("entrepots", EntrepotViewSet, basename="entrepot")
router.register("centres-couts", CentreCoutViewSet, basename="centre-cout")
router.register("taux-change", TauxChangeViewSet, basename="taux-change")
router.register("periodes-fiscales", PeriodeFiscaleViewSet, basename="periode-fiscale")
router.register("taxes", TauxTaxeViewSet, basename="taxe")
router.register("declarations-taxes", DeclarationTaxeViewSet, basename="declaration-taxe")
router.register("journal-audit", JournalAuditViewSet, basename="journal-audit")
router.register("pieces-jointes", PieceJointeViewSet, basename="piece-jointe")
router.register("integrations", IntegrationExterneViewSet, basename="integration")
router.register("regles-automatisation", RegleAutomatisationViewSet, basename="regle-automatisation")

urlpatterns = [
    path("geo-defaults/", GeoDefaultsView.as_view(), name="noyau-geo-defaults"),
    path("contact/demandes/", DemandeContactView.as_view(), name="noyau-contact-demandes"),
    path("plateforme/", PlateformeConfigView.as_view(), name="plateforme-config"),
    path("plateforme-admin/apercu/", PlateformeAdminApercuView.as_view(), name="plateforme-admin-apercu"),
    path(
        "plateforme-admin/entreprises/<uuid:company_id>/abonnement/",
        PlateformeAdminEntrepriseAbonnementView.as_view(),
        name="plateforme-admin-entreprise-abonnement",
    ),
    path(
        "plateforme-admin/utilisateurs/<uuid:user_id>/",
        PlateformeAdminUtilisateurView.as_view(),
        name="plateforme-admin-utilisateur",
    ),
    path(
        "plateforme-admin/utilisateurs/<uuid:user_id>/reinitialiser-mot-de-passe/",
        PlateformeAdminUtilisateurReinitialiserMdpView.as_view(),
        name="plateforme-admin-utilisateur-reinitialiser-mdp",
    ),
    path(
        "plateforme-admin/mon-profil/",
        PlateformeAdminMonProfilView.as_view(),
        name="plateforme-admin-mon-profil",
    ),
    path("espace/", EspaceSnapshotView.as_view(), name="espace-snapshot"),
    path("espace/reinitialiser/", ReinitialiserEspaceView.as_view(), name="espace-reinitialiser"),
    path("entreprise-active/", EntrepriseActiveView.as_view(), name="entreprise-active"),
    path("notifications/", NotificationsEtatView.as_view(), name="noyau-notifications"),
    path("notifications/lues/", NotificationsMarquerLuesView.as_view(), name="noyau-notifications-lues"),
    path("", include(router.urls)),
]

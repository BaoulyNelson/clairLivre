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
    PreferencesOperationnellesView,
    RegleAutomatisationViewSet,
    ReinitialiserEspaceView,
    TauxChangeViewSet,
    TauxTaxeViewSet,
)
from .views_dons import (
    DonPlateformeCapturerPayPalView,
    DonPlateformeCreerView,
    DonPlateformePasserellesView,
    DonPlateformeSessionEnLigneView,
    DonPlateformeStatutView,
    WebhookPayPalDonsView,
    WebhookStripeDonsView,
)
from .views_notifications import (
    NotificationsEtatView,
    NotificationsMarquerLuesView,
)
from .views_plateforme_admin import (
    AnnoncesActivesPubliquesView,
    PlateformeAdminAccesSupportView,
    PlateformeAdminAnnoncesView,
    PlateformeAdminApercuView,
    PlateformeAdminAuditView,
    PlateformeAdminCouponDetailView,
    PlateformeAdminCouponsView,
    PlateformeAdminEntrepriseAbonnementView,
    PlateformeAdminEntrepriseProprietaireView,
    PlateformeAdminEntrepriseRelancerView,
    PlateformeAdminEntreprisesExportCsvView,
    PlateformeAdminEntreprisesGroupeesView,
    PlateformeAdminFeatureFlagsView,
    PlateformeAdminModelesEmailsView,
    PlateformeAdminMonProfilView,
    PlateformeAdminRgpdView,
    PlateformeAdminTicketsView,
    PlateformeAdminUtilisateurDeconnecterView,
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
    path("plateforme/dons/passerelles/", DonPlateformePasserellesView.as_view(), name="plateforme-dons-passerelles"),
    path("plateforme/dons/webhook/stripe/", WebhookStripeDonsView.as_view(), name="plateforme-dons-webhook-stripe"),
    path("plateforme/dons/webhook/paypal/", WebhookPayPalDonsView.as_view(), name="plateforme-dons-webhook-paypal"),
    path("plateforme/dons/", DonPlateformeCreerView.as_view(), name="plateforme-dons-creer"),
    path("plateforme/dons/<str:tx_ref>/", DonPlateformeStatutView.as_view(), name="plateforme-dons-statut"),
    path("plateforme/dons/<str:tx_ref>/session-en-ligne/", DonPlateformeSessionEnLigneView.as_view(), name="plateforme-dons-session-en-ligne"),
    path("plateforme/dons/<str:tx_ref>/paypal/capturer/", DonPlateformeCapturerPayPalView.as_view(), name="plateforme-dons-paypal-capturer"),
    path("annonces-actives/", AnnoncesActivesPubliquesView.as_view(), name="annonces-actives"),
    path("plateforme-admin/apercu/", PlateformeAdminApercuView.as_view(), name="plateforme-admin-apercu"),
    path(
        "plateforme-admin/entreprises/<uuid:company_id>/abonnement/",
        PlateformeAdminEntrepriseAbonnementView.as_view(),
        name="plateforme-admin-entreprise-abonnement",
    ),
    path(
        "plateforme-admin/entreprises/<uuid:company_id>/proprietaire/",
        PlateformeAdminEntrepriseProprietaireView.as_view(),
        name="plateforme-admin-entreprise-proprietaire",
    ),
    path(
        "plateforme-admin/entreprises/<uuid:company_id>/relancer/",
        PlateformeAdminEntrepriseRelancerView.as_view(),
        name="plateforme-admin-entreprise-relancer",
    ),
    path(
        "plateforme-admin/entreprises/actions-groupees/",
        PlateformeAdminEntreprisesGroupeesView.as_view(),
        name="plateforme-admin-entreprises-groupees",
    ),
    path(
        "plateforme-admin/entreprises/export-csv/",
        PlateformeAdminEntreprisesExportCsvView.as_view(),
        name="plateforme-admin-entreprises-export-csv",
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
        "plateforme-admin/utilisateurs/<uuid:user_id>/deconnecter/",
        PlateformeAdminUtilisateurDeconnecterView.as_view(),
        name="plateforme-admin-utilisateur-deconnecter",
    ),
    path("plateforme-admin/audit/", PlateformeAdminAuditView.as_view(), name="plateforme-admin-audit"),
    path("plateforme-admin/coupons/", PlateformeAdminCouponsView.as_view(), name="plateforme-admin-coupons"),
    path(
        "plateforme-admin/coupons/<uuid:coupon_id>/",
        PlateformeAdminCouponDetailView.as_view(),
        name="plateforme-admin-coupon-detail",
    ),
    path(
        "plateforme-admin/feature-flags/",
        PlateformeAdminFeatureFlagsView.as_view(),
        name="plateforme-admin-feature-flags",
    ),
    path("plateforme-admin/tickets/", PlateformeAdminTicketsView.as_view(), name="plateforme-admin-tickets"),
    path("plateforme-admin/annonces/", PlateformeAdminAnnoncesView.as_view(), name="plateforme-admin-annonces"),
    path("plateforme-admin/rgpd/", PlateformeAdminRgpdView.as_view(), name="plateforme-admin-rgpd"),
    path(
        "plateforme-admin/modeles-emails/",
        PlateformeAdminModelesEmailsView.as_view(),
        name="plateforme-admin-modeles-emails",
    ),
    path(
        "plateforme-admin/acces-support/",
        PlateformeAdminAccesSupportView.as_view(),
        name="plateforme-admin-acces-support",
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
    path("preferences-operationnelles/", PreferencesOperationnellesView.as_view(), name="noyau-preferences-operationnelles"),
    path("", include(router.urls)),
]

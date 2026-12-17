from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import (
    AvisClientViewSet,
    ClientViewSet,
    ContratClientViewSet,
    DocumentVenteViewSet,
    EncaissementClientViewSet,
    MouvementStockViewSet,
    OpportuniteCrmViewSet,
    ProduitViewSet,
)
from .views_pos import (
    PosAnnulerTicketView,
    PosEncaisserView,
    PosEnvoyerRecuEmailView,
    PosGrilleTarifaireDetailView,
    PosGrilleTarifaireView,
    PosMouvementCaisseView,
    PosPaiementEnLigneCapturerPayPalView,
    PosPaiementEnLigneConfigView,
    PosPaiementEnLigneSessionView,
    PosPosteCaisseDetailView,
    PosPosteCaisseView,
    PosPromotionDetailView,
    PosPromotionView,
    PosRetourTicketView,
    PosSessionViewSet,
)
from .views_portail_factures import (
    ConfigPasserellesFacturesView,
    PortailFactureCapturerPayPalView,
    PortailFacturePubliqueView,
    PortailFactureSessionEnLigneView,
    WebhookPayPalFacturesView,
    WebhookStripeFacturesView,
)
from .views_stocks_avances import (
    CampagneInventaireViewSet,
    LotStockViewSet,
    ReserverStockView,
    TransfertStockViewSet,
)

router = DefaultRouter()
router.register("clients", ClientViewSet, basename="clients")
router.register("produits", ProduitViewSet, basename="produits")
router.register("mouvements-stock", MouvementStockViewSet, basename="mouvements-stock")
router.register("transferts-stock", TransfertStockViewSet, basename="transferts-stock")
router.register("inventaires-physiques", CampagneInventaireViewSet, basename="inventaires-physiques")
router.register("lots-stock", LotStockViewSet, basename="lots-stock")
router.register("documents", DocumentVenteViewSet, basename="documents-vente")
router.register("encaissements", EncaissementClientViewSet, basename="encaissements")
router.register("opportunites", OpportuniteCrmViewSet, basename="opportunites-crm")
router.register("contrats", ContratClientViewSet, basename="contrats-clients")
router.register("avis", AvisClientViewSet, basename="avis-clients")
router.register("pos/sessions", PosSessionViewSet, basename="pos-sessions")

urlpatterns = [
    path("passerelles-factures/", ConfigPasserellesFacturesView.as_view(), name="ventes-passerelles-factures"),
    path("portail/webhook/stripe/<uuid:company_id>/", WebhookStripeFacturesView.as_view(), name="ventes-portail-webhook-stripe"),
    path("portail/webhook/paypal/<uuid:company_id>/", WebhookPayPalFacturesView.as_view(), name="ventes-portail-webhook-paypal"),
    path("portail/<uuid:share_token>/", PortailFacturePubliqueView.as_view(), name="ventes-portail-facture"),
    path("portail/<uuid:share_token>/session-en-ligne/", PortailFactureSessionEnLigneView.as_view(), name="ventes-portail-session-en-ligne"),
    path("portail/<uuid:share_token>/paypal/capturer/", PortailFactureCapturerPayPalView.as_view(), name="ventes-portail-paypal-capturer"),
    path("pos/paiement-en-ligne/config/", PosPaiementEnLigneConfigView.as_view(), name="pos-paiement-en-ligne-config"),
    path("pos/paiement-en-ligne/session/", PosPaiementEnLigneSessionView.as_view(), name="pos-paiement-en-ligne-session"),
    path("pos/paiement-en-ligne/paypal/capturer/", PosPaiementEnLigneCapturerPayPalView.as_view(), name="pos-paiement-en-ligne-paypal-capturer"),
    path("pos/encaisser/", PosEncaisserView.as_view(), name="pos-encaisser"),
    path("pos/tickets/<uuid:pk>/retour/", PosRetourTicketView.as_view(), name="pos-retour-ticket"),
    path("pos/tickets/<uuid:pk>/annuler/", PosAnnulerTicketView.as_view(), name="pos-annuler-ticket"),
    path("pos/tickets/envoyer-email/", PosEnvoyerRecuEmailView.as_view(), name="pos-envoyer-recu-email"),
    path("pos/mouvements/", PosMouvementCaisseView.as_view(), name="pos-mouvements-caisse"),
    path("pos/promotions/", PosPromotionView.as_view(), name="pos-promotions"),
    path("pos/promotions/<uuid:pk>/", PosPromotionDetailView.as_view(), name="pos-promotion-detail"),
    path("pos/grilles-tarifaires/", PosGrilleTarifaireView.as_view(), name="pos-grilles-tarifaires"),
    path("pos/grilles-tarifaires/<uuid:pk>/", PosGrilleTarifaireDetailView.as_view(), name="pos-grille-tarifaire-detail"),
    path("pos/postes/", PosPosteCaisseView.as_view(), name="pos-postes"),
    path("pos/postes/<uuid:pk>/", PosPosteCaisseDetailView.as_view(), name="pos-poste-detail"),
    path("stocks/reserver/", ReserverStockView.as_view(), name="stocks-reserver"),
    path("", include(router.urls)),
]

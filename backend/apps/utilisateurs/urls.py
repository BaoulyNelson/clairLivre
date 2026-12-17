from django.urls import include, path
from rest_framework.routers import DefaultRouter
from .views import (
    AccepterInvitationView,
    AdminCreerMembreDirectView,
    AdminReinitialiserMotDePasseMembreView,
    ClairLivreTokenRefreshView,
    ConnexionGoogleView,
    ConnexionJwtView,
    ConnexionRapideView,
    ConnexionTelephoneView,
    DeconnexionJwtView,
    DefinirMotDePasseView,
    InscriptionEspaceView,
    InvitationViewSet,
    MembreEntrepriseViewSet,
    MesInvitationsView,
    MotDePasseOublieDemanderView,
    MotDePasseOublieRenvoyerView,
    ProfilUtilisateurView,
    ProfilTelephoneDemanderOtpView,
    ProfilTelephoneVerifierOtpView,
    ReinitialiserMotDePasseView,
    RenvoyerOtpTelephoneView,
    RenvoyerVerificationEmailView,
    RepondreInvitationView,
    VerifierEmailView,
    VerifierInvitationView,
    VerifierOtpTelephoneView,
)

router = DefaultRouter()
router.register("membres", MembreEntrepriseViewSet, basename="membre-entreprise")
router.register("invitations", InvitationViewSet, basename="invitation")

urlpatterns = [
    path("connexion/", ConnexionJwtView.as_view(), name="auth-connexion"),
    path("connexion-rapide/", ConnexionRapideView.as_view(), name="auth-connexion-rapide"),
    path("telephone/connexion/", ConnexionTelephoneView.as_view(), name="auth-telephone-connexion"),
    path("telephone/verifier-otp/", VerifierOtpTelephoneView.as_view(), name="auth-telephone-verifier-otp"),
    path("telephone/renvoyer-otp/", RenvoyerOtpTelephoneView.as_view(), name="auth-telephone-renvoyer-otp"),
    path("deconnexion/", DeconnexionJwtView.as_view(), name="auth-deconnexion"),
    path("inscription/", InscriptionEspaceView.as_view(), name="auth-inscription"),
    path("email/verifier/", VerifierEmailView.as_view(), name="auth-email-verifier"),
    path("email/renvoyer/", RenvoyerVerificationEmailView.as_view(), name="auth-email-renvoyer"),
    path("invitation/", AccepterInvitationView.as_view(), name="auth-invitation"),
    path("invitation/verifier/", VerifierInvitationView.as_view(), name="auth-invitation-verifier"),
    path("accepter-invitation/", AccepterInvitationView.as_view(), name="auth-accepter-invitation"),
    path("mes-invitations/", MesInvitationsView.as_view(), name="auth-mes-invitations"),
    path(
        "mes-invitations/<str:identifiant>/repondre/",
        RepondreInvitationView.as_view(),
        name="auth-mes-invitations-repondre",
    ),
    path("google/", ConnexionGoogleView.as_view(), name="auth-google"),
    path("mot-de-passe/", DefinirMotDePasseView.as_view(), name="auth-mot-de-passe"),
    path("mot-de-passe/oublie/", MotDePasseOublieDemanderView.as_view(), name="auth-mot-de-passe-oublie"),
    path("mot-de-passe/oublie/renvoyer/", MotDePasseOublieRenvoyerView.as_view(), name="auth-mot-de-passe-oublie-renvoyer"),
    path("mot-de-passe/reinitialiser/", ReinitialiserMotDePasseView.as_view(), name="auth-mot-de-passe-reinitialiser"),
    path("membres/creer/", AdminCreerMembreDirectView.as_view(), name="auth-membres-creer"),
    path(
        "membres/<str:membre_id>/reinitialiser-mot-de-passe/",
        AdminReinitialiserMotDePasseMembreView.as_view(),
        name="auth-membres-reinitialiser-mdp",
    ),
    path("jeton/rafraichir/", ClairLivreTokenRefreshView.as_view(), name="auth-refresh"),
    path("profil/", ProfilUtilisateurView.as_view(), name="auth-profil"),
    path(
        "profil/telephone/demander-otp/",
        ProfilTelephoneDemanderOtpView.as_view(),
        name="auth-profil-telephone-demander-otp",
    ),
    path(
        "profil/telephone/verifier-otp/",
        ProfilTelephoneVerifierOtpView.as_view(),
        name="auth-profil-telephone-verifier-otp",
    ),
    path("", include(router.urls)),
]

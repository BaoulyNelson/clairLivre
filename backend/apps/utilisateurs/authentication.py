"""Authentification JWT (Bearer ou cookie HttpOnly) avec révocation globale via credential_version."""
from urllib.parse import urlparse
from django.conf import settings
from django.contrib.auth import get_user_model
from rest_framework.exceptions import AuthenticationFailed, PermissionDenied
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import InvalidToken, TokenError
from rest_framework_simplejwt.serializers import TokenRefreshSerializer
from rest_framework_simplejwt.tokens import RefreshToken


def _lire_version_jeton(jeton) -> int:
    try:
        return int(jeton.get("credential_version", 0))
    except (TypeError, ValueError) as exc:
        raise AuthenticationFailed(
            "Le jeton de session est invalide.",
            code="token_not_valid",
        ) from exc


def verifier_origine_cookie_csrf(request) -> None:
    """Protège les mutations authentifiées par cookie contre les requêtes inter-sites (Origin/X-Requested-With)."""
    methode = (request.method or "GET").upper()
    if methode in {"GET", "HEAD", "OPTIONS"}:
        return
    origin = (request.headers.get("Origin") or "").strip().rstrip("/")
    if not origin:
        if request.headers.get("X-Requested-With"):
            return
        referer = (request.headers.get("Referer") or "").strip()
        if referer:
            parsed_ref = urlparse(referer)
            origin = f"{parsed_ref.scheme}://{parsed_ref.netloc}".rstrip("/")
        else:
            # Requêtes non-navigateur / same-origin sans Origin explicite
            return

    parsed = urlparse(origin)
    if not parsed.scheme or not parsed.netloc:
        raise AuthenticationFailed("En-tête Origin invalide.", code="invalid_origin")

    def _normaliser_hote(h: str) -> str:
        val_norm = h.strip().lower()
        if val_norm.endswith(":443"):
            return val_norm[:-4]
        if val_norm.endswith(":80"):
            return val_norm[:-3]
        return val_norm

    hotes_autorises = set()
    for entete in ("X-Forwarded-Host", "Host"):
        val = (request.headers.get(entete) or "").strip()
        if val:
            hotes_autorises.add(_normaliser_hote(val.split(",")[0]))
    try:
        hotes_autorises.add(_normaliser_hote(request.get_host()))
    except Exception:
        pass

    if _normaliser_hote(parsed.netloc) in hotes_autorises:
        return

    origines_confiance = {
        o.strip().rstrip("/").lower()
        for o in (
            list(getattr(settings, "CORS_ALLOWED_ORIGINS", []) or [])
            + list(getattr(settings, "CSRF_TRUSTED_ORIGINS", []) or [])
        )
        if o and isinstance(o, str)
    }
    if origin.lower() in origines_confiance:
        return

    raise AuthenticationFailed("Origine de requête non autorisée.", code="invalid_origin")


class ClairLivreJWTAuthentication(JWTAuthentication):
    """Supporte Bearer et cookie HttpOnly cl_access, vérifie credential_version et mot de passe temporaire."""

    CHEMINS_PUBLICS_IGNORER_COOKIE = {
        "/api/v1/auth/connexion/",
        "/api/v1/auth/connexion-rapide/",
        "/api/v1/auth/telephone/connexion/",
        "/api/v1/auth/telephone/verifier-otp/",
        "/api/v1/auth/telephone/renvoyer-otp/",
        "/api/v1/auth/inscription/",
        "/api/v1/auth/email/verifier/",
        "/api/v1/auth/email/renvoyer/",
        "/api/v1/auth/invitation/",
        "/api/v1/auth/accepter-invitation/",
        "/api/v1/auth/invitation/verifier/",
        "/api/v1/auth/google/",
        "/api/v1/auth/deconnexion/",
        "/api/v1/auth/jeton/rafraichir/",
        "/api/v1/auth/mot-de-passe/oublie/",
        "/api/v1/auth/mot-de-passe/oublie/renvoyer/",
        "/api/v1/auth/mot-de-passe/reinitialiser/",
        "/api/v1/contact/demandes/",
        "/api/v1/noyau/contact/demandes/",
        "/api/v1/geo-defaults/",
        "/api/v1/noyau/geo-defaults/",
        "/api/v1/sante/",
    }

    CHEMINS_GET_TOLERANT_COOKIE_EXPIRE = {
        "/api/v1/noyau/espace/",
        "/api/v1/noyau/plateforme/",
        "/api/v1/abonnements/plans/",
    }

    def authenticate(self, request):
        chemin = (request.path_info or "").rstrip("/") + "/"
        methode = (request.method or "GET").upper()
        via_cookie = False

        if methode == "POST" and chemin == "/api/v1/auth/connexion/":
            return None

        header = self.get_header(request)
        if header is not None:
            raw_token = self.get_raw_token(header)
            if raw_token is None:
                return None
            validated_token = self.get_validated_token(raw_token)
            utilisateur = self.get_user(validated_token)
        else:
            if chemin in self.CHEMINS_PUBLICS_IGNORER_COOKIE and not (
                methode == "GET" and chemin.endswith("/contact/demandes/")
            ):
                return None
            cookie_name = getattr(settings, "JWT_AUTH_COOKIE", "cl_access")
            raw_cookie = (request.COOKIES.get(cookie_name) or "").strip()
            if not raw_cookie:
                return None
            via_cookie = True
            try:
                validated_token = self.get_validated_token(raw_cookie)
                utilisateur = self.get_user(validated_token)
            except (InvalidToken, TokenError, AuthenticationFailed):
                if methode == "GET" and chemin in self.CHEMINS_GET_TOLERANT_COOKIE_EXPIRE:
                    request._cl_jwt_cookie_invalid = True
                    return None
                raise

        version_jeton = _lire_version_jeton(validated_token)
        version_courante = int(getattr(utilisateur, "credential_version", 0) or 0)
        if version_jeton != version_courante:
            if via_cookie and methode == "GET" and chemin in self.CHEMINS_GET_TOLERANT_COOKIE_EXPIRE:
                request._cl_jwt_cookie_revoked = True
                return None
            raise AuthenticationFailed(
                "La session a été révoquée après une modification du mot de passe.",
                code="session_revoked",
            )

        if via_cookie:
            verifier_origine_cookie_csrf(request)

        if (
            getattr(settings, "REQUIRE_EMAIL_VERIFICATION", False)
            and not getattr(utilisateur, "is_superuser", False)
            and not getattr(utilisateur, "email_verified", True)
        ):
            if via_cookie and methode == "GET" and chemin in self.CHEMINS_GET_TOLERANT_COOKIE_EXPIRE:
                return None
            raise AuthenticationFailed(
                "Veuillez confirmer votre adresse e-mail avant d'accéder à l'application.",
                code="email_not_verified",
            )

        if getattr(utilisateur, "must_change_password", False) and not self._chemin_autorise_pour_mot_de_passe(
            request
        ):
            raise PermissionDenied(
                "Vous devez changer votre mot de passe temporaire avant de continuer.",
                code="password_change_required",
            )
        return (utilisateur, validated_token)

    @staticmethod
    def _chemin_autorise_pour_mot_de_passe(request) -> bool:
        chemin = (request.path_info or "").rstrip("/") + "/"
        chemins_autorises = {
            "/api/v1/auth/mot-de-passe/",
            "/api/v1/auth/deconnexion/",
            "/api/v1/auth/jeton/rafraichir/",
        }
        return chemin in chemins_autorises or (
            request.method == "GET"
            and chemin
            in {
                "/api/v1/auth/profil/",
                "/api/v1/noyau/espace/",
                "/api/v1/noyau/plateforme/",
            }
        )


class ClairLivreTokenRefreshSerializer(TokenRefreshSerializer):
    """Empêche le renouvellement d'un refresh token révoqué par credential_version ou mot de passe expiré."""

    def validate(self, attrs):
        user_model = get_user_model()
        try:
            refresh = RefreshToken(attrs["refresh"])
            utilisateur = user_model.objects.get(pk=refresh["user_id"], is_active=True)
            version_jeton = int(refresh.get("credential_version", 0))
        except (KeyError, TypeError, ValueError, user_model.DoesNotExist) as exc:
            raise InvalidToken("Le jeton de session est invalide.") from exc

        version_courante = int(getattr(utilisateur, "credential_version", 0) or 0)
        if version_jeton != version_courante:
            raise InvalidToken("La session a été révoquée après une modification du mot de passe.")
        if (
            getattr(settings, "REQUIRE_EMAIL_VERIFICATION", False)
            and not getattr(utilisateur, "is_superuser", False)
            and not getattr(utilisateur, "email_verified", True)
        ):
            raise InvalidToken(
                "Veuillez confirmer votre adresse e-mail avant de continuer.",
                code="email_not_verified",
            )
        if getattr(utilisateur, "must_change_password", False):
            raise InvalidToken(
                "Vous devez changer votre mot de passe temporaire.",
                code="password_change_required",
            )
        return super().validate(attrs)

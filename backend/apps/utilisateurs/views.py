"""Vues d'authentification JWT, e-mail/username, téléphone + OTP SMS, Google OAuth et profil."""
from datetime import timedelta
import logging
import uuid
from urllib.parse import urlencode, urlsplit
from django.conf import settings
from django.contrib.auth import login, logout
from django.contrib.auth.password_validation import validate_password
from django.contrib.sessions.backends.base import UpdateError
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core import signing
from django.core.validators import validate_email
from django.db import DatabaseError, transaction
from django.db.models import Q
from django.http import HttpResponseRedirect
from django.urls import reverse
from django.utils import timezone
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token
import requests as http_requests
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError as DrfValidationError
from rest_framework.parsers import JSONParser
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import InvalidToken, TokenError
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenRefreshView

from apps.noyau.compat_schema import message_erreur_schema_mysql
from apps.noyau.devises import normaliser_code_devise
from apps.noyau.isolation import MixinIsolationEntreprise
from apps.noyau.models import Entreprise, EspaceSnapshot, JournalAudit, PeriodeFiscale, PlateformeConfig
from apps.noyau.packs_pays import resoudre_geo_depuis_requete, resoudre_pack_pays
from apps.noyau.serializers import AbonnementEntrepriseSerializer, PaiementAbonnementSerializer
from apps.noyau.services_snapshot import (
    assurer_entreprises_utilisateur_dans_snapshot,
    construire_superuser_snapshot,
    construire_workspace_minimal_superuser,
    enregistrer_entreprise_dans_snapshot,
)
from apps.noyau.services_snapshot import valider_avatar_data_url
from apps.noyau.utils_timezone import (
    calculer_periode_fiscale_initiale,
    normaliser_langue,
    resoudre_langue_requete,
)
from apps.noyau.services_abonnement import (
    assurer_forfaits_par_defaut,
    calculer_devis_souscription,
    creer_abonnement_initial_entreprise,
    resoudre_choix_depuis_legacy,
    synchroniser_expiration_abonnement,
    verifier_absence_falsification_montant,
)
from .authentication import ClairLivreTokenRefreshSerializer, verifier_origine_cookie_csrf
from .fournisseurs_sms import ErreurFournisseurNonConfigure, ErreurFournisseurSMS
from .models import (
    CodeVerificationSMS,
    DefiReinitialisationMotDePasse,
    InvitationUtilisateur,
    MembreEntreprise,
    SessionActivePlateforme,
    TentativeConnexionEchouee,
    Utilisateur,
    generer_username_depuis_email,
)
from .permissions import PeutGererEquipe
from .serializers import (
    AccepterInvitationSerializer,
    AdminCreerMembreDirectSerializer,
    AdminReinitialiserMotDePasseMembreSerializer,
    ConfirmerReinitialisationMotDePasseSerializer,
    ConnexionSerializer,
    ConnexionTelephoneSerializer,
    DemanderOtpEmailInscriptionSerializer,
    DefinirMotDePasseSerializer,
    DemanderReinitialisationMotDePasseSerializer,
    GoogleAuthSerializer,
    InscriptionEspaceSerializer,
    InvitationSerializer,
    MembreEntrepriseSerializer,
    ProfilTelephoneDemanderOtpSerializer,
    ProfilTelephoneVerifierOtpSerializer,
    RenvoyerOtpTelephoneSerializer,
    RenvoyerReinitialisationMotDePasseSerializer,
    RepondreInvitationSerializer,
    UtilisateurSerializer,
    VerifierInvitationSerializer,
    VerifierOtpEmailInscriptionSerializer,
    VerifierOtpTelephoneSerializer,
)
from .services_invitations import (
    collecter_invitations_en_attente_utilisateur,
    construire_nom_defaut_invitation,
    envoyer_email_invitation,
    formater_invitation_sql,
    parser_datetime_iso,
    rechercher_invitation,
    resoudre_membre_entreprise_par_identifiant,
    synchroniser_invitation_vers_snapshot,
)
from .services_mot_de_passe import (
    creer_et_envoyer_defi_reinitialisation,
    revoquer_jetons_utilisateur,
    synchroniser_champs_mdp_snapshot,
    valider_defi_reinitialisation,
)
from .services_inscription_email import (
    ErreurCooldownOtpEmail,
    ErreurEmailInscriptionDejaUtilise,
    ErreurEnvoiOtpEmail,
    ErreurFournisseurEmailNonConfigure,
    creer_et_envoyer_otp_email_inscription,
    valider_otp_email_inscription,
    verrouiller_preuve_email_inscription,
)
from .services_otp import (
    ErreurLimiteDebit,
    creer_et_envoyer_otp,
    enregistrer_evenement_limite,
    valider_code_otp,
    verifier_limite,
)
from .services_telephone import (
    extraire_ip_cliente,
    masquer_telephone,
    normaliser_telephone_e164,
)
from .services_verification_email import (
    consommer_jeton_verification_email,
    creer_et_envoyer_verification_email,
    verification_email_requise,
)

logger = logging.getLogger("clairlivre.auth")

GOOGLE_OAUTH_STATE_SALT = "clairlivre.google.oauth.state"
GOOGLE_OAUTH_STATE_TTL_SECONDS = 600


def _synchroniser_session_admin(request, utilisateur: Utilisateur) -> None:
    """Ouvre la session cookie Django pour /clairLivre/ aux comptes staff/superutilisateurs."""
    if utilisateur.is_active and (utilisateur.is_staff or utilisateur.is_superuser):
        login(request, utilisateur, backend="django.contrib.auth.backends.ModelBackend")


def _parametres_cookie_jwt(request) -> dict:
    """Calcule les attributs sûrs (HttpOnly, Secure, SameSite, Domain) des cookies JWT."""
    est_https = bool(
        request.is_secure()
        or "https" in (request.headers.get("X-Forwarded-Proto") or "").lower()
    )
    secure = bool(getattr(settings, "JWT_COOKIE_SECURE", not settings.DEBUG) or est_https)
    samesite = (getattr(settings, "JWT_COOKIE_SAMESITE", "Lax") or "Lax").strip()
    # Les navigateurs rejettent SameSite=None sans Secure (ex. tests HTTP locaux)
    if samesite.lower() == "none" and not secure:
        samesite = "Lax"
    domain = getattr(settings, "JWT_COOKIE_DOMAIN", None) or None
    params = {
        "httponly": True,
        "secure": secure,
        "samesite": samesite,
        "path": "/",
    }
    if domain:
        params["domain"] = domain
    return params


def _poser_cookies_jwt(response: Response, request, access: str | None, refresh: str | None = None) -> Response:
    """Attache les cookies HttpOnly access/refresh à la réponse API pour conserver la session au refresh (F5)."""
    params = _parametres_cookie_jwt(request)
    simple_jwt = getattr(settings, "SIMPLE_JWT", {}) or {}
    access_ttl = simple_jwt.get("ACCESS_TOKEN_LIFETIME")
    refresh_ttl = simple_jwt.get("REFRESH_TOKEN_LIFETIME")
    access_max_age = int(access_ttl.total_seconds()) if access_ttl else 1800
    refresh_max_age = int(refresh_ttl.total_seconds()) if refresh_ttl else 14 * 24 * 3600

    if access:
        response.set_cookie(
            getattr(settings, "JWT_AUTH_COOKIE", "cl_access"),
            str(access),
            max_age=access_max_age,
            **params,
        )
    if refresh:
        response.set_cookie(
            getattr(settings, "JWT_AUTH_REFRESH_COOKIE", "cl_refresh"),
            str(refresh),
            max_age=refresh_max_age,
            **params,
        )
    return response


def _supprimer_cookies_jwt(response: Response, request) -> Response:
    """Supprime proprement les cookies HttpOnly JWT lors de la déconnexion ou d'une révocation."""
    params = _parametres_cookie_jwt(request)
    delete_kwargs = {
        "path": params["path"],
        "samesite": params["samesite"],
    }
    if "domain" in params:
        delete_kwargs["domain"] = params["domain"]
    response.delete_cookie(getattr(settings, "JWT_AUTH_COOKIE", "cl_access"), **delete_kwargs)
    response.delete_cookie(getattr(settings, "JWT_AUTH_REFRESH_COOKIE", "cl_refresh"), **delete_kwargs)
    return response


def _reponse_auth_avec_cookies(request, payload: dict, *, status_code: int = status.HTTP_200_OK) -> Response:
    resp = Response(payload, status=status_code)
    return _poser_cookies_jwt(
        resp,
        request,
        payload.get("access") or payload.get("sessionToken"),
        payload.get("refresh"),
    )


class ClairLivreTokenRefreshView(TokenRefreshView):
    """Vue SimpleJWT vérifiant credential_version, supportant le cookie HttpOnly cl_refresh et renouvelant les cookies."""

    serializer_class = ClairLivreTokenRefreshSerializer
    authentication_classes = []
    permission_classes = [permissions.AllowAny]

    def post(self, request, *args, **kwargs):
        data = dict(request.data) if isinstance(request.data, dict) else {}
        via_cookie = False
        if not data.get("refresh"):
            cookie_refresh_name = getattr(settings, "JWT_AUTH_REFRESH_COOKIE", "cl_refresh")
            cookie_refresh = (request.COOKIES.get(cookie_refresh_name) or "").strip()
            if cookie_refresh:
                verifier_origine_cookie_csrf(request)
                data["refresh"] = cookie_refresh
                via_cookie = True

        serializer = self.get_serializer(data=data)
        try:
            serializer.is_valid(raise_exception=True)
        except (TokenError, InvalidToken) as exc:
            codes_err = exc.get_codes() if hasattr(exc, "get_codes") else None
            detail_err = exc.detail if hasattr(exc, "detail") else exc
            est_mdp_requis = (
                codes_err == "password_change_required"
                or (isinstance(codes_err, dict) and "password_change_required" in codes_err.values())
                or (isinstance(detail_err, dict) and detail_err.get("code") == "password_change_required")
            )
            if isinstance(detail_err, dict) and detail_err.get("detail"):
                detail_str = str(detail_err["detail"])
            else:
                detail_str = str(detail_err)
            if est_mdp_requis:
                return Response(
                    {
                        "ok": False,
                        "detail": detail_str,
                        "code": "password_change_required",
                    },
                    status=status.HTTP_403_FORBIDDEN,
                )
            resp_err = Response(
                {"ok": False, "detail": detail_str, "code": "token_not_valid"},
                status=status.HTTP_401_UNAUTHORIZED,
            )
            if via_cookie:
                _supprimer_cookies_jwt(resp_err, request)
            return resp_err

        resultat = dict(serializer.validated_data)
        access_nouveau = resultat.get("access")
        refresh_nouveau = resultat.get("refresh")
        if access_nouveau:
            resultat.setdefault("sessionToken", access_nouveau)
        resultat["ok"] = True
        resp = Response(resultat, status=status.HTTP_200_OK)
        return _poser_cookies_jwt(resp, request, access_nouveau, refresh_nouveau)


def _generer_reponse_tokens(
    utilisateur: Utilisateur,
    *,
    role_override: str | None = None,
    workspace: dict | None = None,
) -> dict:
    refresh = RefreshToken.for_user(utilisateur)
    refresh["credential_version"] = int(getattr(utilisateur, "credential_version", 0) or 0)
    access_str = str(refresh.access_token)
    membres_qs = list(
        utilisateur.appartenances.select_related("entreprise").filter(is_active=True)
    )
    appartenances = [
        {
            "entreprise_id": str(m.entreprise_id),
            "entreprise_nom": m.entreprise.name,
            "role": m.role,
            "plan_tier": m.plan_tier,
        }
        for m in membres_qs
    ]
    membre_actif = None
    if getattr(utilisateur, "last_active_company_id", None):
        membre_actif = next(
            (m for m in membres_qs if m.entreprise_id == utilisateur.last_active_company_id),
            None,
        )
    if membre_actif is None and membres_qs:
        membre_actif = membres_qs[0]
    role_courant = role_override or (
        membre_actif.role
        if membre_actif is not None
        else (
            "Superutilisateur plateforme"
            if utilisateur.is_superuser
            else ("Propriétaire" if not appartenances else "Employé")
        )
    )
    a_acces_plateforme = bool(utilisateur.is_superuser or (getattr(utilisateur, "platform_role", "") or ""))
    if a_acces_plateforme and not appartenances:
        next_route = "admin-plateforme"
    elif not appartenances:
        next_route = "creer-entreprise"
    else:
        next_route = "tableau-de-bord"

    reponse = {
        "ok": True,
        "sessionToken": access_str,
        "access": access_str,
        "refresh": str(refresh),
        "currentUserId": str(utilisateur.id),
        "currentUserName": utilisateur.full_name or utilisateur.email,
        "currentUserEmail": utilisateur.email or "",
        "currentUserAvatarDataUrl": (utilisateur.avatar_data_url or "").strip(),
        "currentUserGooglePictureUrl": (utilisateur.google_picture_url or "").strip(),
        "currentUserRole": role_courant,
        "utilisateur": UtilisateurSerializer(utilisateur).data,
        "entreprises": appartenances,
        "isSuperuser": bool(utilisateur.is_superuser),
        "isStaff": bool(utilisateur.is_staff),
        "platformRole": getattr(utilisateur, "platform_role", "") or "",
        "twoFactorEnabled": bool(getattr(utilisateur, "two_factor_enabled", False)),
        "require2faSetup": bool(
            (utilisateur.is_superuser or bool(getattr(utilisateur, "platform_role", "")))
            and not bool(getattr(utilisateur, "two_factor_enabled", False))
        ),
        "attachedCompaniesCount": len(appartenances),
        "nextRoute": next_route,
        "mustChangePassword": bool(getattr(utilisateur, "must_change_password", False)),
        "passwordUpdatedAt": (
            utilisateur.password_updated_at.isoformat() if utilisateur.password_updated_at else None
        ),
        "pendingInvitations": collecter_invitations_en_attente_utilisateur(utilisateur.email),
    }
    if workspace is not None:
        reponse["workspace"] = workspace
    return reponse


def _normaliser_url_photo_google(valeur: object) -> str:
    if not isinstance(valeur, str):
        return ""
    url = valeur.strip()
    if not url or len(url) > 2048:
        return ""
    try:
        parsed = urlsplit(url)
    except ValueError:
        return ""
    hote = (parsed.hostname or "").lower()
    if (
        parsed.scheme.lower() != "https"
        or not hote.endswith(".googleusercontent.com")
        or parsed.netloc.lower() != hote
    ):
        return ""
    return url


def _charger_workspace_connexion(utilisateur: Utilisateur) -> dict | None:
    """Assure les entreprises SQL de l'utilisateur et ne lui expose que celles-ci."""
    appartenances = list(
        utilisateur.appartenances.select_related("entreprise").filter(is_active=True)
    )
    payload = assurer_entreprises_utilisateur_dans_snapshot(utilisateur, appartenances)
    companies_source = payload.get("companies") if isinstance(payload, dict) else None
    if not isinstance(companies_source, dict) or not appartenances:
        if utilisateur.is_superuser:
            return construire_workspace_minimal_superuser(utilisateur, source=payload if isinstance(payload, dict) else None)
        return None
    company_ids = {str(m.entreprise_id) for m in appartenances}
    companies = {
        company_id: companies_source[company_id]
        for company_id in company_ids
        if isinstance(companies_source.get(company_id), dict)
    }
    if not companies:
        if utilisateur.is_superuser:
            return construire_workspace_minimal_superuser(utilisateur, source=payload if isinstance(payload, dict) else None)
        return None
    active_company_id = str(utilisateur.last_active_company_id or "")
    if active_company_id not in companies:
        active_company_id = str(appartenances[0].entreprise_id)
    resultat = {**payload, "companies": companies, "activeCompanyId": active_company_id}
    if utilisateur.is_superuser:
        resultat["platformSuperusers"] = [construire_superuser_snapshot(utilisateur)]
    return resultat


def _enregistrer_audit_utilisateur(
    utilisateur: Utilisateur,
    *,
    action_audit: str,
    entity_type: str,
    after_summary: str,
) -> None:
    membre = (
        utilisateur.appartenances.select_related("entreprise")
        .filter(is_active=True)
        .order_by("-entreprise_id")
        .first()
    )
    entreprise = utilisateur.last_active_company or (membre.entreprise if membre else None)
    if not entreprise:
        return
    role = membre.role if membre else MembreEntreprise.Role.EMPLOYE
    JournalAudit.enregistrer_scelle(
        entreprise=entreprise,
        user_id=str(utilisateur.id),
        user_name=utilisateur.full_name,
        user_role=role,
        action=action_audit,
        entity_type=entity_type,
        entity_id=str(utilisateur.id),
        entity_label=utilisateur.full_name,
        after_summary=after_summary,
    )


def _creer_entreprise_multi_pays(
    *,
    data: dict,
    request,
    cfg: PlateformeConfig,
    email: str,
    nom_societe: str,
) -> tuple[Entreprise, int]:
    """Construit une entreprise SQL complète à partir des choix client et du pack pays résolu."""
    geo = resoudre_geo_depuis_requete(request)
    company_cc = (
        data.get("company_country_code")
        or data.get("companyCountryCode")
        or data.get("country_code")
        or data.get("countryCode")
        or ""
    ).strip().upper()
    pack_hint = (
        data.get("country_pack_code")
        or data.get("countryPackCode")
        or company_cc
        or (data.get("country") or "").strip()
        or geo["countryPackCode"]
    )
    pack = resoudre_pack_pays(pack_hint)

    country_code = company_cc or pack.get("countryCode") or geo["countryCode"]
    country_name = (data.get("country") or "").strip() or pack.get("countryName") or geo["countryName"]
    city = (data.get("city") or "").strip() or pack.get("defaultCity") or ""
    primary_currency = normaliser_code_devise(
        data.get("primary_currency") or "",
        repli=pack.get("primaryCurrency") or cfg.default_currency or geo["defaultCurrency"] or "USD",
    )
    mois_raw = data.get("fiscal_year_start_month")
    try:
        mois = int(mois_raw) if mois_raw is not None else int(pack.get("fiscalYearStartMonth") or 1)
    except (TypeError, ValueError):
        mois = int(pack.get("fiscalYearStartMonth") or 1)
    if mois < 1 or mois > 12:
        mois = 1

    langue = normaliser_langue(
        data.get("language") or resoudre_langue_requete(request) or pack.get("defaultLanguage"),
        repli=pack.get("defaultLanguage") or "fr",
    )
    timezone_ent = (data.get("timezone") or "").strip() or pack.get("defaultTimezone") or geo["defaultTimezone"] or "UTC"
    locale_ent = (data.get("locale") or "").strip() or pack.get("defaultLocale") or geo["defaultLocale"] or "fr-FR"
    date_fmt = (data.get("date_format") or data.get("dateFormat") or "").strip() or pack.get("dateFormat") or "DD/MM/YYYY"
    accounting_std = (
        data.get("accounting_standard") or data.get("accountingStandard") or ""
    ).strip() or pack.get("accountingStandard") or "IFRS_SME"
    tax_id_label = (data.get("tax_id_label") or data.get("taxIdLabel") or "").strip() or pack.get("taxIdLabel") or "Tax ID / NIF"
    indirect_tax_label = (
        data.get("indirect_tax_label") or data.get("indirectTaxLabel") or ""
    ).strip() or pack.get("indirectTaxName") or "TVA"
    tax_authority_name = (
        data.get("tax_authority_name") or data.get("taxAuthorityName") or ""
    ).strip() or pack.get("taxAuthorityName") or "Administration fiscale"

    entreprise = Entreprise(
        name=nom_societe,
        sector=data.get("sector", Entreprise.Secteur.COMMERCE),
        country_code=country_code[:8],
        country=country_name[:80],
        city=city[:80],
        primary_currency=primary_currency,
        nif=(data.get("nif") or "").strip()[:60],
        locale=locale_ent[:16],
        language=langue[:8],
        timezone=timezone_ent[:64],
        date_format=date_fmt[:16],
        country_pack_code=str(pack.get("code") or "INTL_IFRS")[:32],
        accounting_standard=accounting_std[:32],
        tax_id_label=tax_id_label[:40],
        indirect_tax_label=indirect_tax_label[:40],
        tax_authority_name=tax_authority_name[:80],
        fiscal_year_start_month=mois,
        email=email,
    )
    libelle_periode, _, _ = calculer_periode_fiscale_initiale(mois, entreprise=entreprise)
    entreprise.fiscal_year_label = libelle_periode
    entreprise.save()
    return entreprise, mois


class ConnexionJwtView(APIView):
    """Connexion par adresse e-mail ou nom d'utilisateur + mot de passe (sans création automatique)."""

    permission_classes = [permissions.AllowAny]

    def post(self, request):
        ip = extraire_ip_cliente(request)
        serializer = ConnexionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        identifiant = serializer.validated_data["identifier"].strip()
        password = serializer.validated_data["password"]
        ident_norm = identifiant.lower()

        try:
            verifier_limite("auth_ip", ip, int(getattr(settings, "AUTH_RATE_LIMIT_IP_15M", 20)))
            verifier_limite("auth_ident", ident_norm, int(getattr(settings, "AUTH_RATE_LIMIT_IDENT_15M", 10)))
        except ErreurLimiteDebit as exc:
            return Response(
                {
                    "ok": False,
                    "error": str(exc),
                    "detail": str(exc),
                    "retryAfterSeconds": exc.retry_after_seconds,
                    "retry_after_seconds": exc.retry_after_seconds,
                },
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        if "@" in identifiant:
            correspondances = list(Utilisateur.objects.filter(email__iexact=identifiant)[:2])
            mode_ident = "e-mail"
        else:
            correspondances = list(Utilisateur.objects.filter(username__iexact=identifiant)[:2])
            mode_ident = "nom d'utilisateur"

        if len(correspondances) > 1:
            logger.warning("Ambiguïté de compte détectée pour l'identifiant (%s).", mode_ident)
            enregistrer_evenement_limite("auth_ip", ip)
            enregistrer_evenement_limite("auth_ident", ident_norm)
            return Response(
                {"detail": "Identifiant ou mot de passe incorrect."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        utilisateur = correspondances[0] if correspondances else None
        if (
            utilisateur
            and utilisateur.is_active
            and utilisateur.auth_provider == Utilisateur.FournisseurAuth.GOOGLE
            and not utilisateur.has_usable_password()
        ):
            enregistrer_evenement_limite("auth_ip", ip)
            enregistrer_evenement_limite("auth_ident", ident_norm)
            msg_google = (
                "Ce compte a été créé avec Google et n'a pas encore de mot de passe. "
                "Cliquez sur « Continuer avec Google » pour vous connecter "
                "(vous pourrez ensuite définir un mot de passe dans « Mon profil »)."
            )
            return Response(
                {
                    "ok": False,
                    "code": "GOOGLE_ACCOUNT_ONLY",
                    "authProvider": "google",
                    "detail": msg_google,
                    "error": msg_google,
                },
                status=status.HTTP_401_UNAUTHORIZED,
            )

        if (
            not utilisateur
            or not utilisateur.is_active
            or not utilisateur.has_usable_password()
            or not utilisateur.check_password(password)
        ):
            enregistrer_evenement_limite("auth_ip", ip)
            enregistrer_evenement_limite("auth_ident", ident_norm)
            try:
                TentativeConnexionEchouee.objects.create(
                    email=(utilisateur.email if utilisateur else identifiant)[:254],
                    utilisateur=utilisateur,
                    ip_address=ip[:64],
                    user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
                    reason=(
                        "Compte désactivé"
                        if (utilisateur and not utilisateur.is_active)
                        else "Identifiants invalides"
                    ),
                )
            except Exception:
                pass
            return Response(
                {"detail": "Identifiant ou mot de passe incorrect."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        if (
            verification_email_requise()
            and not utilisateur.is_superuser
            and not getattr(utilisateur, "email_verified", True)
        ):
            return Response(
                {
                    "ok": False,
                    "code": "EMAIL_NOT_VERIFIED",
                    "requiresEmailVerification": True,
                    "email": utilisateur.email,
                    "detail": (
                        "Votre adresse e-mail n'est pas encore confirmée. "
                        "Cliquez sur le lien reçu par e-mail ou demandez un nouvel envoi."
                    ),
                    "error": (
                        "Votre adresse e-mail n'est pas encore confirmée. "
                        "Cliquez sur le lien reçu par e-mail ou demandez un nouvel envoi."
                    ),
                },
                status=status.HTTP_403_FORBIDDEN,
            )

        utilisateur.last_login = timezone.now()
        utilisateur.save(update_fields=["last_login"])
        try:
            SessionActivePlateforme.objects.create(
                utilisateur=utilisateur,
                session_token_id=str(uuid.uuid4()),
                ip_address=ip[:64],
                user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
                is_active=True,
                last_seen_at=timezone.now(),
            )
        except Exception:
            pass
        _synchroniser_session_admin(request, utilisateur)
        _enregistrer_audit_utilisateur(
            utilisateur,
            action_audit=JournalAudit.Action.CONNEXION,
            entity_type="Session utilisateur",
            after_summary=f"Connexion API par {mode_ident}",
        )
        workspace = _charger_workspace_connexion(utilisateur)
        return _reponse_auth_avec_cookies(
            request,
            _generer_reponse_tokens(utilisateur, workspace=workspace),
        )


class ConnexionRapideView(APIView):
    """Connexion démo rapide réservée au développement local (désactivée en production)."""

    permission_classes = [permissions.AllowAny]

    def post(self, request):
        if not (getattr(settings, "DEBUG", False) and getattr(settings, "ALLOW_DEMO_QUICK_LOGIN", False)):
            return Response(
                {
                    "ok": False,
                    "error": "Connexion indisponible.",
                    "detail": "Cette méthode de connexion n’est pas disponible.",
                },
                status=status.HTTP_403_FORBIDDEN,
            )

        ip = extraire_ip_cliente(request)
        try:
            verifier_limite("auth_ip", ip, int(getattr(settings, "AUTH_RATE_LIMIT_IP_15M", 20)))
        except ErreurLimiteDebit as exc:
            return Response(
                {
                    "ok": False,
                    "error": str(exc),
                    "detail": str(exc),
                    "retryAfterSeconds": exc.retry_after_seconds,
                    "retry_after_seconds": exc.retry_after_seconds,
                },
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        body = request.data if isinstance(request.data, dict) else {}
        utilisateur_id = str(body.get("utilisateurId") or body.get("userId") or "").strip()

        base_qs = Utilisateur.objects.filter(is_active=True, is_superuser=False, is_staff=False)
        utilisateur = None
        if utilisateur_id:
            try:
                parsed_uuid = uuid.UUID(utilisateur_id)
                utilisateur = base_qs.filter(id=parsed_uuid).first()
            except ValueError:
                snap = EspaceSnapshot.objects.filter(id=1).first()
                payload_snap = snap.payload if (snap and isinstance(snap.payload, dict)) else {}
                for comp in (payload_snap.get("companies") or {}).values():
                    if not isinstance(comp, dict):
                        continue
                    for u_snap in comp.get("users") or []:
                        if isinstance(u_snap, dict) and str(u_snap.get("id") or "") == utilisateur_id:
                            email_cible = str(u_snap.get("email") or "").strip().lower()
                            if email_cible:
                                utilisateur = base_qs.filter(email__iexact=email_cible).first()
                            break
                    if utilisateur is not None:
                        break

        if utilisateur is None:
            utilisateur = base_qs.filter(appartenances__is_active=True).distinct().order_by("date_joined").first()

        if utilisateur is None:
            return Response(
                {
                    "ok": False,
                    "error": (
                        "Aucun compte de démonstration non-administrateur disponible en base. "
                        "Créez d'abord un espace depuis l'onglet Inscription."
                    ),
                },
                status=status.HTTP_404_NOT_FOUND,
            )

        utilisateur.last_login = timezone.now()
        utilisateur.save(update_fields=["last_login"])
        enregistrer_evenement_limite("auth_ip", ip)
        _enregistrer_audit_utilisateur(
            utilisateur,
            action_audit=JournalAudit.Action.CONNEXION,
            entity_type="Session utilisateur",
            after_summary="Connexion rapide démo locale (DEBUG)",
        )
        workspace = _charger_workspace_connexion(utilisateur)
        return _reponse_auth_avec_cookies(
            request,
            _generer_reponse_tokens(utilisateur, workspace=workspace),
        )


class ConnexionTelephoneView(APIView):
    """Étape 1 : vérifie téléphone vérifié + mot de passe puis envoie un code OTP SMS (aucun JWT émis ici)."""

    permission_classes = [permissions.AllowAny]

    def post(self, request):
        ip = extraire_ip_cliente(request)
        serializer = ConnexionTelephoneSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        phone_brut = serializer.validated_data["phone"]
        region = (
            serializer.validated_data.get("countryCode")
            or serializer.validated_data.get("country_code")
            or getattr(settings, "DEFAULT_PHONE_REGION", "")
            or ""
        ).strip().upper() or None
        password = serializer.validated_data["password"]

        try:
            phone_e164 = normaliser_telephone_e164(phone_brut, region_par_defaut=region)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        try:
            verifier_limite("auth_ip", ip, int(getattr(settings, "AUTH_RATE_LIMIT_IP_15M", 20)))
            verifier_limite("auth_ident", phone_e164, int(getattr(settings, "AUTH_RATE_LIMIT_IDENT_15M", 10)))
        except ErreurLimiteDebit as exc:
            return Response(
                {
                    "ok": False,
                    "error": str(exc),
                    "detail": str(exc),
                    "retryAfterSeconds": exc.retry_after_seconds,
                    "retry_after_seconds": exc.retry_after_seconds,
                },
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        correspondances = list(Utilisateur.objects.filter(phone_e164=phone_e164)[:2])
        if len(correspondances) > 1:
            logger.warning("Ambiguïté phone_e164 détectée.")
            enregistrer_evenement_limite("auth_ip", ip)
            enregistrer_evenement_limite("auth_ident", phone_e164)
            return Response(
                {"detail": "Numéro de téléphone ou mot de passe incorrect."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        utilisateur = correspondances[0] if correspondances else None
        if (
            utilisateur
            and utilisateur.phone_verified
            and utilisateur.is_active
            and utilisateur.auth_provider == Utilisateur.FournisseurAuth.GOOGLE
            and not utilisateur.has_usable_password()
        ):
            enregistrer_evenement_limite("auth_ip", ip)
            enregistrer_evenement_limite("auth_ident", phone_e164)
            msg_google = (
                "Ce compte a été créé avec Google et n'a pas encore de mot de passe. "
                "Connectez-vous avec Google, puis définissez un mot de passe dans « Mon profil » "
                "pour activer la connexion par téléphone."
            )
            return Response(
                {
                    "ok": False,
                    "code": "GOOGLE_ACCOUNT_ONLY",
                    "authProvider": "google",
                    "detail": msg_google,
                    "error": msg_google,
                },
                status=status.HTTP_401_UNAUTHORIZED,
            )

        if (
            not utilisateur
            or not utilisateur.phone_verified
            or not utilisateur.is_active
            or not utilisateur.has_usable_password()
            or not utilisateur.check_password(password)
        ):
            enregistrer_evenement_limite("auth_ip", ip)
            enregistrer_evenement_limite("auth_ident", phone_e164)
            return Response(
                {"detail": "Numéro de téléphone ou mot de passe incorrect."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        try:
            defi = creer_et_envoyer_otp(
                utilisateur=utilisateur,
                phone_e164=phone_e164,
                purpose=CodeVerificationSMS.Objectif.CONNEXION,
                request_ip=ip,
                language=resoudre_langue_requete(request, utilisateur=utilisateur),
            )
        except ErreurLimiteDebit as exc:
            return Response(
                {"detail": str(exc), "retry_after_seconds": exc.retry_after_seconds},
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )
        except ErreurFournisseurNonConfigure as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
        except ErreurFournisseurSMS as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)

        ttl = int(getattr(settings, "OTP_TTL_SECONDS", 300))
        cooldown = int(getattr(settings, "OTP_RESEND_COOLDOWN_SECONDS", 60))
        masque = masquer_telephone(phone_e164)
        return Response(
            {
                "ok": True,
                "requires_phone_otp": True,
                "requiresPhoneOtp": True,
                "challenge_id": str(defi.challenge_id),
                "challengeId": str(defi.challenge_id),
                "masked_phone": masque,
                "maskedPhone": masque,
                "expires_in_seconds": ttl,
                "expiresInSeconds": ttl,
                "resend_cooldown_seconds": cooldown,
                "resendCooldownSeconds": cooldown,
            },
            status=status.HTTP_200_OK,
        )


class VerifierOtpTelephoneView(APIView):
    """Étape 2 : valide le code SMS OTP et ouvre la session JWT uniquement après validation."""

    permission_classes = [permissions.AllowAny]

    def post(self, request):
        ip = extraire_ip_cliente(request)
        try:
            verifier_limite("auth_ip", ip, int(getattr(settings, "AUTH_RATE_LIMIT_IP_15M", 20)))
        except ErreurLimiteDebit as exc:
            return Response(
                {
                    "ok": False,
                    "error": str(exc),
                    "detail": str(exc),
                    "retryAfterSeconds": exc.retry_after_seconds,
                    "retry_after_seconds": exc.retry_after_seconds,
                },
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        serializer = VerifierOtpTelephoneSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        challenge_id = serializer.validated_data["challenge_id"]
        code = serializer.validated_data["code"]

        ok, msg_err, defi = valider_code_otp(
            challenge_id=challenge_id,
            code=code,
            purpose=CodeVerificationSMS.Objectif.CONNEXION,
        )
        if not ok or defi is None:
            enregistrer_evenement_limite("auth_ip", ip)
            code_http = (
                status.HTTP_429_TOO_MANY_REQUESTS
                if defi is not None and defi.attempts_count >= defi.max_attempts
                else status.HTTP_400_BAD_REQUEST
            )
            return Response({"detail": msg_err}, status=code_http)

        utilisateur = defi.utilisateur
        if not utilisateur.is_active or not utilisateur.phone_verified or utilisateur.phone_e164 != defi.phone_e164:
            return Response(
                {"detail": "Ce compte n'est plus autorisé à se connecter avec ce numéro."},
                status=status.HTTP_403_FORBIDDEN,
            )

        utilisateur.last_login = timezone.now()
        utilisateur.save(update_fields=["last_login"])
        _synchroniser_session_admin(request, utilisateur)
        _enregistrer_audit_utilisateur(
            utilisateur,
            action_audit=JournalAudit.Action.CONNEXION,
            entity_type="Session utilisateur",
            after_summary=f"Connexion API par téléphone + OTP SMS ({masquer_telephone(defi.phone_e164)})",
        )
        workspace = _charger_workspace_connexion(utilisateur)
        return _reponse_auth_avec_cookies(
            request,
            _generer_reponse_tokens(utilisateur, workspace=workspace),
            status_code=status.HTTP_200_OK,
        )


class RenvoyerOtpTelephoneView(APIView):
    """Renvoie un nouveau code OTP SMS en invalidant le précédent et en respectant le cooldown."""

    permission_classes = [permissions.AllowAny]

    def post(self, request):
        ip = extraire_ip_cliente(request)
        serializer = RenvoyerOtpTelephoneSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        challenge_id = serializer.validated_data["challenge_id"]

        defi_actuel = (
            CodeVerificationSMS.objects.select_related("utilisateur")
            .filter(challenge_id=challenge_id, purpose=CodeVerificationSMS.Objectif.CONNEXION)
            .first()
        )
        if not defi_actuel or defi_actuel.used_at is not None or defi_actuel.invalidated_at is not None:
            return Response(
                {"detail": "Session de vérification expirée ou déjà utilisée. Recommencez la connexion."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        utilisateur = defi_actuel.utilisateur
        if not utilisateur.is_active or not utilisateur.phone_verified or utilisateur.phone_e164 != defi_actuel.phone_e164:
            return Response(
                {"detail": "Compte inactif ou numéro modifié."},
                status=status.HTTP_403_FORBIDDEN,
            )

        maintenant = timezone.now()
        if maintenant < defi_actuel.resend_available_at:
            attente = max(1, int((defi_actuel.resend_available_at - maintenant).total_seconds()))
            return Response(
                {
                    "detail": f"Veuillez patienter {attente} seconde(s) avant de demander un nouveau code.",
                    "retry_after_seconds": attente,
                },
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        try:
            nouveau = creer_et_envoyer_otp(
                utilisateur=utilisateur,
                phone_e164=defi_actuel.phone_e164,
                purpose=CodeVerificationSMS.Objectif.CONNEXION,
                request_ip=ip,
                language=resoudre_langue_requete(request, utilisateur=utilisateur),
            )
        except ErreurLimiteDebit as exc:
            return Response(
                {"detail": str(exc), "retry_after_seconds": exc.retry_after_seconds},
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )
        except ErreurFournisseurNonConfigure as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
        except ErreurFournisseurSMS as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)

        ttl = int(getattr(settings, "OTP_TTL_SECONDS", 300))
        cooldown = int(getattr(settings, "OTP_RESEND_COOLDOWN_SECONDS", 60))
        masque = masquer_telephone(nouveau.phone_e164)
        return Response(
            {
                "ok": True,
                "challenge_id": str(nouveau.challenge_id),
                "challengeId": str(nouveau.challenge_id),
                "masked_phone": masque,
                "maskedPhone": masque,
                "expires_in_seconds": ttl,
                "expiresInSeconds": ttl,
                "resend_cooldown_seconds": cooldown,
                "resendCooldownSeconds": cooldown,
            },
            status=status.HTTP_200_OK,
        )


class ProfilTelephoneDemanderOtpView(APIView):
    """Permet à un utilisateur connecté d'enregistrer un numéro E.164 et de demander un SMS de vérification."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        ip = extraire_ip_cliente(request)
        serializer = ProfilTelephoneDemanderOtpSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        phone_brut = serializer.validated_data["phone"]
        region = (
            serializer.validated_data.get("countryCode")
            or serializer.validated_data.get("country_code")
            or getattr(settings, "DEFAULT_PHONE_REGION", "")
            or ""
        ).strip().upper() or None

        try:
            phone_e164 = normaliser_telephone_e164(phone_brut, region_par_defaut=region)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        utilisateur: Utilisateur = request.user
        if Utilisateur.objects.filter(phone_e164=phone_e164).exclude(id=utilisateur.id).exists():
            return Response(
                {"detail": "Ce numéro de téléphone est déjà associé à un autre compte."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        utilisateur.phone = phone_e164
        utilisateur.phone_e164 = phone_e164
        utilisateur.phone_verified = False
        utilisateur.phone_verified_at = None
        utilisateur.save(update_fields=["phone", "phone_e164", "phone_verified", "phone_verified_at"])

        try:
            defi = creer_et_envoyer_otp(
                utilisateur=utilisateur,
                phone_e164=phone_e164,
                purpose=CodeVerificationSMS.Objectif.VERIFICATION_PROFIL,
                request_ip=ip,
                language=resoudre_langue_requete(request, utilisateur=utilisateur),
            )
        except ErreurLimiteDebit as exc:
            return Response(
                {"detail": str(exc), "retry_after_seconds": exc.retry_after_seconds},
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )
        except ErreurFournisseurNonConfigure as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
        except ErreurFournisseurSMS as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)

        ttl = int(getattr(settings, "OTP_TTL_SECONDS", 300))
        cooldown = int(getattr(settings, "OTP_RESEND_COOLDOWN_SECONDS", 60))
        masque = masquer_telephone(phone_e164)
        return Response(
            {
                "ok": True,
                "challenge_id": str(defi.challenge_id),
                "challengeId": str(defi.challenge_id),
                "masked_phone": masque,
                "maskedPhone": masque,
                "expires_in_seconds": ttl,
                "expiresInSeconds": ttl,
                "resend_cooldown_seconds": cooldown,
                "resendCooldownSeconds": cooldown,
                "utilisateur": UtilisateurSerializer(utilisateur).data,
            },
            status=status.HTTP_200_OK,
        )


class ProfilTelephoneVerifierOtpView(APIView):
    """Confirme le code SMS saisi dans le profil et marque le numéro comme vérifié."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        serializer = ProfilTelephoneVerifierOtpSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        challenge_id = serializer.validated_data["challenge_id"]
        code = serializer.validated_data["code"]

        defi_cible = CodeVerificationSMS.objects.filter(
            challenge_id=challenge_id,
            utilisateur=request.user,
            purpose=CodeVerificationSMS.Objectif.VERIFICATION_PROFIL,
        ).first()
        if not defi_cible:
            return Response(
                {"detail": "Demande de vérification introuvable pour ce compte."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        ok, msg_err, defi = valider_code_otp(
            challenge_id=challenge_id,
            code=code,
            purpose=CodeVerificationSMS.Objectif.VERIFICATION_PROFIL,
        )
        if not ok or defi is None:
            code_http = (
                status.HTTP_429_TOO_MANY_REQUESTS
                if defi is not None and defi.attempts_count >= defi.max_attempts
                else status.HTTP_400_BAD_REQUEST
            )
            return Response({"detail": msg_err}, status=code_http)

        utilisateur: Utilisateur = request.user
        utilisateur.phone = defi.phone_e164
        utilisateur.phone_e164 = defi.phone_e164
        utilisateur.phone_verified = True
        utilisateur.phone_verified_at = timezone.now()
        utilisateur.save(update_fields=["phone", "phone_e164", "phone_verified", "phone_verified_at"])
        _enregistrer_audit_utilisateur(
            utilisateur,
            action_audit=JournalAudit.Action.MODIFICATION,
            entity_type="Profil utilisateur",
            after_summary=f"Numéro de téléphone vérifié par SMS ({masquer_telephone(defi.phone_e164)})",
        )
        return Response({"ok": True, "utilisateur": UtilisateurSerializer(utilisateur).data})


class DeconnexionJwtView(APIView):
    permission_classes = [permissions.AllowAny]
    authentication_classes = []

    def post(self, request):
        cookie_refresh_name = getattr(settings, "JWT_AUTH_REFRESH_COOKIE", "cl_refresh")
        refresh_token = (
            (request.data.get("refresh") if isinstance(request.data, dict) else None)
            or request.COOKIES.get(cookie_refresh_name)
        )
        if refresh_token:
            try:
                token = RefreshToken(refresh_token)
                token.blacklist()
            except Exception:
                pass
        logout(request)
        resp = Response({"ok": True, "detail": "Session fermée."})
        return _supprimer_cookies_jwt(resp, request)


class DemanderOtpEmailInscriptionView(APIView):
    """Envoie un OTP e-mail à usage unique avant la création d'un compte d'entreprise."""

    permission_classes = [permissions.AllowAny]
    authentication_classes = []

    def post(self, request):
        ip = extraire_ip_cliente(request)
        serializer = DemanderOtpEmailInscriptionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        email = data["email"]

        try:
            resultat = creer_et_envoyer_otp_email_inscription(
                email=email,
                full_name=data.get("full_name") or data.get("fullName") or "",
                request_ip=ip,
                language=data.get("language") or "fr",
            )
        except ErreurLimiteDebit as exc:
            return Response(
                {
                    "ok": False,
                    "retryAfterSeconds": exc.retry_after_seconds,
                    "error": str(exc),
                    "detail": str(exc),
                },
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )
        except ErreurEmailInscriptionDejaUtilise:
            return Response(
                {
                    "ok": False,
                    "code": "EMAIL_ALREADY_EXISTS",
                    "error": "Un compte utilise déjà cette adresse courriel. Connectez-vous ou utilisez un autre courriel.",
                },
                status=status.HTTP_409_CONFLICT,
            )
        except ErreurCooldownOtpEmail as exc:
            attente = exc.retry_after_seconds
            return Response(
                {
                    "ok": False,
                    "code": "RESEND_COOLDOWN",
                    "challengeId": exc.challenge_id,
                    "retryAfterSeconds": attente,
                    "error": f"Veuillez patienter {attente} seconde(s) avant de demander un nouveau code.",
                },
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )
        except ErreurFournisseurEmailNonConfigure:
            return Response(
                {
                    "ok": False,
                    "error": "L'envoi des e-mails n'est pas configuré sur le serveur.",
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        except ErreurEnvoiOtpEmail:
            return Response(
                {
                    "ok": False,
                    "error": "Impossible d'envoyer le code de vérification pour le moment. Réessayez plus tard.",
                },
                status=status.HTTP_502_BAD_GATEWAY,
            )

        email_local, email_domain = email.split("@", 1)
        masque = f"{email_local[:1]}{'*' * min(max(len(email_local) - 1, 2), 8)}@{email_domain}"
        envoi = bool(resultat["emailSent"])
        response_data = {
            "ok": True,
            **resultat,
            "email": email,
            "destinationMasked": masque,
            "message": (
                f"Un code de vérification à 6 chiffres a été envoyé à {email}."
                if envoi
                else "Aucun fournisseur d'e-mail n'est configuré; utilisez le code de développement affiché."
            ),
        }
        return Response(response_data, status=status.HTTP_200_OK)


class VerifierOtpEmailInscriptionView(APIView):
    """Valide le code OTP et délivre une preuve à usage unique pour l'inscription."""

    permission_classes = [permissions.AllowAny]
    authentication_classes = []

    def post(self, request):
        ip = extraire_ip_cliente(request)
        serializer = VerifierOtpEmailInscriptionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        try:
            ok, message, defi, preuve = valider_otp_email_inscription(
                challenge_id=data["challenge_id"],
                email=data["email"],
                code=data["code"],
                request_ip=ip,
            )
        except ErreurLimiteDebit as exc:
            return Response(
                {
                    "ok": False,
                    "retryAfterSeconds": exc.retry_after_seconds,
                    "error": str(exc),
                    "detail": str(exc),
                },
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        if not ok or not defi or not preuve:
            code_http = (
                status.HTTP_429_TOO_MANY_REQUESTS
                if defi is not None and defi.attempts_count >= defi.max_attempts
                else status.HTTP_400_BAD_REQUEST
            )
            return Response({"ok": False, "error": message, "detail": message}, status=code_http)

        return Response(
            {
                "ok": True,
                "email": data["email"],
                "emailVerified": True,
                "challengeId": str(defi.challenge_id),
                "emailVerificationProof": preuve,
                "message": "Adresse courriel vérifiée avec succès.",
            },
            status=status.HTTP_200_OK,
        )


class InscriptionEspaceView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        try:
            with transaction.atomic():
                return self._creer_espace(request)
        except DatabaseError as exc:
            msg_schema = message_erreur_schema_mysql(exc, debug=bool(settings.DEBUG))
            if msg_schema:
                logger.exception("Erreur de schéma MySQL lors de l'inscription d'un espace.")
                return Response(
                    {"ok": False, "error": msg_schema, "detail": msg_schema},
                    status=status.HTTP_500_INTERNAL_SERVER_ERROR,
                )
            raise

    def _creer_espace(self, request):
        cfg, _ = PlateformeConfig.objects.get_or_create(id=1)
        if not cfg.allow_public_signup:
            return Response(
                {"detail": "L'inscription publique est désactivée par l'administrateur de la plateforme."},
                status=status.HTTP_403_FORBIDDEN,
            )

        serializer = InscriptionEspaceSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        email = data["email"].strip().lower()
        username = (data.get("username") or "").strip()
        preuve_email = (data.get("email_verification_proof") or "").strip()
        challenge_email = data.get("email_verification_challenge_id")
        phone_brut = (data.get("phone") or "").strip()
        region = (
            data.get("countryCode")
            or data.get("country_code")
            or getattr(settings, "DEFAULT_PHONE_REGION", "")
            or ""
        ).strip().upper() or None

        if Utilisateur.objects.filter(email__iexact=email).exists():
            return Response(
                {"detail": "Un compte utilise déjà cette adresse courriel."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        defi_preuve_email = verrouiller_preuve_email_inscription(
            challenge_id=str(challenge_email or ""),
            email=email,
            preuve=preuve_email,
        )
        if not defi_preuve_email:
            message = "Vérifiez votre adresse courriel avant de créer votre entreprise."
            return Response(
                {
                    "ok": False,
                    "code": "EMAIL_VERIFICATION_REQUIRED",
                    "error": message,
                    "detail": message,
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        if username and Utilisateur.objects.filter(username__iexact=username).exists():
            return Response(
                {"detail": "Ce nom d'utilisateur est déjà pris."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        phone_e164 = None
        if phone_brut:
            try:
                phone_e164 = normaliser_telephone_e164(phone_brut, region_par_defaut=region)
            except ValueError as exc:
                return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
            if Utilisateur.objects.filter(phone_e164=phone_e164).exists():
                return Response(
                    {"detail": "Ce numéro de téléphone est déjà associé à un autre compte."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        plans = assurer_forfaits_par_defaut()
        plan_code, modality, billing_cycle = resoudre_choix_depuis_legacy(
            plan_code=data.get("plan_code") or data.get("planCode"),
            plan_tier=data.get("plan_tier"),
            modality=data.get("modality"),
            billing_cycle=data.get("billing_cycle") or data.get("billingCycle"),
        )
        plan_choisi = next((p for p in plans if p.code.lower() == plan_code.lower() and p.is_active), None)
        if not plan_choisi:
            return Response(
                {"detail": "Le forfait sélectionné est introuvable ou inactif."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            devis = calculer_devis_souscription(
                plan=plan_choisi,
                modality=modality,
                billing_cycle=billing_cycle,
            )
            verifier_absence_falsification_montant(request.data, devis["immediateAmountCents"])
            if devis["modality"] == "achat" and not devis["pricingConfigured"]:
                raise ValueError(
                    "Le tarif commercial de l'achat immédiat n'est pas encore configuré par l'administrateur. "
                    "Choisissez le forfait Gratuit limité ou configurez un tarif."
                )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        plan_tier_legacy = (
            MembreEntreprise.Formule.GRATUIT_LIMITE
            if plan_choisi.is_free
            else (
                MembreEntreprise.Formule.ESSAI_30J
                if devis["modality"] == "essai"
                else MembreEntreprise.Formule.PRO
            )
        )

        entreprise, mois = _creer_entreprise_multi_pays(
            data=data,
            request=request,
            cfg=cfg,
            email=email,
            nom_societe=data["company_name"].strip(),
        )
        maintenant_inscription = timezone.now()
        username_final = username or generer_username_depuis_email(Utilisateur, email)
        utilisateur = Utilisateur.objects.create_user(
            email=email,
            username=username_final,
            password=data["password"],
            full_name=data["full_name"].strip(),
            phone=phone_e164 or "",
            phone_e164=phone_e164,
            phone_verified=False,
            email_verified=True,
            email_verified_at=maintenant_inscription,
            two_factor_enabled=data["two_factor_enabled"],
            preferred_language=entreprise.language,
            password_updated_at=maintenant_inscription,
            last_active_company=entreprise,
        )
        MembreEntreprise.objects.create(
            utilisateur=utilisateur,
            entreprise=entreprise,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            plan_tier=plan_tier_legacy,
        )
        idem_key = (
            data.get("idempotency_key")
            or data.get("idempotencyKey")
            or request.headers.get("X-Idempotency-Key")
            or ""
        ).strip() or None
        abonnement, paiement, devis_final = creer_abonnement_initial_entreprise(
            entreprise=entreprise,
            plan=plan_choisi,
            modality=devis["modality"],
            billing_cycle=devis["billingCycle"],
            actor_user_id=str(utilisateur.id),
            actor_name=utilisateur.full_name,
            customer_email=email,
            idempotency_key=idem_key,
        )
        nom_periode, date_deb, date_fin = calculer_periode_fiscale_initiale(mois, entreprise=entreprise)
        periode_initiale = PeriodeFiscale.objects.create(
            entreprise=entreprise,
            name=nom_periode,
            start_date=date_deb,
            end_date=date_fin,
        )
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(utilisateur.id),
            user_name=utilisateur.full_name,
            user_role=MembreEntreprise.Role.PROPRIETAIRE,
            action=JournalAudit.Action.CREATION,
            entity_type="Espace entreprise",
            entity_id=str(entreprise.id),
            entity_label=entreprise.name,
            after_summary=f"Création initiale ({plan_choisi.name} — {devis_final['modality']}/{devis_final['billingCycle']})",
        )
        workspace = enregistrer_entreprise_dans_snapshot(
            entreprise,
            utilisateur,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            plan_tier=plan_tier_legacy,
            abonnement=abonnement,
            paiement=paiement,
            periode=periode_initiale,
            set_active=True,
        )
        defi_preuve_email.proof_used_at = timezone.now()
        defi_preuve_email.save(update_fields=["proof_used_at"])
        return _reponse_auth_avec_cookies(
            request,
            {
                **_generer_reponse_tokens(
                    utilisateur,
                    role_override=MembreEntreprise.Role.PROPRIETAIRE,
                    workspace=workspace,
                ),
                "subscription": AbonnementEntrepriseSerializer(abonnement).data,
                "quote": devis_final,
                "payment": PaiementAbonnementSerializer(paiement).data if paiement else None,
            },
            status_code=status.HTTP_201_CREATED,
        )


class VerifierEmailView(APIView):
    """Confirme une adresse e-mail à partir d'un jeton à usage unique (POST uniquement)."""

    permission_classes = [permissions.AllowAny]

    def post(self, request):
        ip = extraire_ip_cliente(request)
        try:
            verifier_limite("email_verify_ip", ip, 20)
        except ErreurLimiteDebit as exc:
            return Response(
                {
                    "ok": False,
                    "error": str(exc),
                    "detail": str(exc),
                    "retryAfterSeconds": exc.retry_after_seconds,
                },
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        body = request.data if isinstance(request.data, dict) else {}
        token = str(body.get("token") or "").strip()
        if not token:
            return Response(
                {
                    "ok": False,
                    "code": "INVALID_TOKEN",
                    "error": "Jeton de confirmation manquant.",
                    "detail": "Jeton de confirmation manquant.",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        enregistrer_evenement_limite("email_verify_ip", ip)
        res = consommer_jeton_verification_email(token)
        if not res.get("ok"):
            code_http = (
                status.HTTP_503_SERVICE_UNAVAILABLE
                if res.get("code") == "SCHEMA_NOT_READY"
                else status.HTTP_400_BAD_REQUEST
            )
            return Response(
                {
                    **res,
                    "detail": res.get("error") or "Lien de confirmation invalide.",
                },
                status=code_http,
            )
        return Response(res, status=status.HTTP_200_OK)


class RenvoyerVerificationEmailView(APIView):
    """Renvoie un lien de confirmation à usage unique (protégé par limite de débit et anti-énumération)."""

    permission_classes = [permissions.AllowAny]

    def post(self, request):
        ip = extraire_ip_cliente(request)
        body = request.data if isinstance(request.data, dict) else {}
        email_norm = str(body.get("email") or "").strip().lower()
        if not email_norm or "@" not in email_norm or "." not in email_norm.split("@")[-1] or len(email_norm) > 254:
            return Response(
                {
                    "ok": False,
                    "error": "Veuillez saisir une adresse e-mail valide.",
                    "detail": "Veuillez saisir une adresse e-mail valide.",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            verifier_limite("email_resend_ip", ip, 10)
            verifier_limite("email_resend_addr", email_norm, 5)
        except ErreurLimiteDebit as exc:
            return Response(
                {
                    "ok": False,
                    "error": str(exc),
                    "detail": str(exc),
                    "retryAfterSeconds": exc.retry_after_seconds,
                },
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        enregistrer_evenement_limite("email_resend_ip", ip)
        enregistrer_evenement_limite("email_resend_addr", email_norm)

        cooldown_defaut = max(
            15, int(getattr(settings, "EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS", 60) or 60)
        )
        msg_generique = (
            "Si un compte en attente de confirmation correspond à cette adresse, "
            "un nouvel e-mail de confirmation vient d'être envoyé."
        )

        try:
            utilisateur = Utilisateur.objects.filter(email__iexact=email_norm).first()
            if not utilisateur or not utilisateur.is_active or getattr(utilisateur, "email_verified", True):
                return Response(
                    {
                        "ok": True,
                        "message": msg_generique,
                        "resendCooldownSeconds": cooldown_defaut,
                    },
                    status=status.HTTP_200_OK,
                )

            envoi = creer_et_envoyer_verification_email(
                utilisateur,
                request_ip=ip,
                language=resoudre_langue_requete(request),
                forcer=False,
            )
        except DatabaseError:
            return Response(
                {
                    "ok": False,
                    "error": "La table de vérification e-mail n'est pas encore migrée (python manage.py migrate).",
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        if envoi.get("cooldownActive"):
            restant = int(envoi.get("retryAfterSeconds") or cooldown_defaut)
            return Response(
                {
                    "ok": False,
                    "code": "RESEND_COOLDOWN",
                    "retryAfterSeconds": restant,
                    "error": f"Veuillez patienter {restant} seconde(s) avant de demander un nouvel envoi.",
                    "detail": f"Veuillez patienter {restant} seconde(s) avant de demander un nouvel envoi.",
                },
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        reponse = {
            "ok": True,
            "emailSent": bool(envoi.get("sent")),
            "resendCooldownSeconds": int(envoi.get("resendCooldownSeconds", cooldown_defaut)),
            "message": (
                msg_generique
                if envoi.get("sent")
                else (
                    "Impossible d'envoyer l'e-mail car le serveur SMTP n'est pas encore configuré. "
                    "Contactez l'administrateur de la plateforme."
                )
            ),
        }
        if envoi.get("devVerificationUrl"):
            reponse["devVerificationUrl"] = envoi["devVerificationUrl"]
        return Response(reponse, status=status.HTTP_200_OK)


class VerifierInvitationView(APIView):
    """Pré-vérification strictement en lecture seule d'une invitation (ne consomme jamais le code)."""

    permission_classes = [permissions.AllowAny]

    def _verifier(self, cle: str):
        inv, inv_snap, msg_err, reason = rechercher_invitation(cle)
        if msg_err:
            return Response(
                {
                    "ok": False,
                    "detail": msg_err,
                    **({"reason": reason} if settings.DEBUG else {}),
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        if inv is not None:
            return Response({"ok": True, "invitation": formater_invitation_sql(inv)})
        if inv_snap is not None:
            item = inv_snap["inv"]
            return Response(
                {
                    "ok": True,
                    "invitation": {
                        "id": str(item.get("id") or item.get("code") or ""),
                        "code": str(item.get("code") or "").strip().upper(),
                        "email": str(item.get("email") or "").strip().lower(),
                        "recipientName": str(item.get("recipientName") or ""),
                        "role": str(item.get("role") or ""),
                        "companyId": inv_snap["company_id"],
                        "companyName": inv_snap["company_name"],
                        "invitedByName": str(item.get("invitedByName") or ""),
                        "expiresAt": str(item.get("expiresAt") or ""),
                        "status": str(item.get("status") or "en_attente"),
                    },
                }
            )
        return Response(
            {"ok": False, "detail": "Invitation introuvable, expirée ou déjà utilisée."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    def get(self, request):
        cle = (
            request.query_params.get("code_or_email")
            or request.query_params.get("codeOrEmail")
            or request.query_params.get("code")
            or ""
        ).strip()
        return self._verifier(cle)

    def post(self, request):
        serializer = VerifierInvitationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return self._verifier(serializer.validated_data["code_or_email"])


class AccepterInvitationView(APIView):
    permission_classes = [permissions.AllowAny]

    @transaction.atomic
    def post(self, request):
        ip = extraire_ip_cliente(request)
        serializer = AccepterInvitationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        cle = data["code_or_email"].strip()
        email_fourni = (data.get("email") or "").strip().lower()
        username = (data.get("username") or "").strip()

        try:
            verifier_limite("auth_ip", ip, int(getattr(settings, "AUTH_RATE_LIMIT_IP_15M", 20)))
            verifier_limite("auth_ident", cle.lower(), int(getattr(settings, "AUTH_RATE_LIMIT_IDENT_15M", 10)))
        except ErreurLimiteDebit as exc:
            return Response(
                {
                    "ok": False,
                    "detail": str(exc),
                    "error": str(exc),
                    "retryAfterSeconds": exc.retry_after_seconds,
                },
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        inv, inv_snap, msg_err, reason = rechercher_invitation(cle, email_utilisateur=email_fourni or None)
        if msg_err or (inv is None and inv_snap is None):
            enregistrer_evenement_limite("auth_ip", ip)
            enregistrer_evenement_limite("auth_ident", cle.lower())
            if settings.DEBUG:
                logger.debug(
                    "[AccepterInvitation] Échec verification cle=%r email=%r raison=%s",
                    cle,
                    email_fourni,
                    reason,
                )
            return Response(
                {
                    "detail": msg_err or "Invitation introuvable, expirée ou déjà utilisée.",
                    **({"reason": reason} if settings.DEBUG and reason else {}),
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        if inv is not None:
            # Verrouiller la ligne pour prévenir toute double consommation concurrente (ex. double appel React StrictMode)
            inv = InvitationUtilisateur.objects.select_for_update().select_related("entreprise").get(id=inv.id)
            if inv.status != InvitationUtilisateur.Statut.EN_ATTENTE or inv.est_expiree():
                if settings.DEBUG:
                    logger.debug(
                        "[AccepterInvitation] Conflit concurrence ou expiration id=%s status=%s",
                        inv.id,
                        inv.status,
                    )
                return Response(
                    {"detail": "Invitation introuvable, expirée ou déjà utilisée."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            email = email_fourni or (inv.email or "").strip().lower()
            nom_complet = (data.get("full_name") or "").strip() or construire_nom_defaut_invitation(
                inv.recipient_name, email
            )
        else:
            item_snap = inv_snap["inv"]
            email = email_fourni or str(item_snap.get("email") or "").strip().lower()
            nom_complet = (data.get("full_name") or "").strip() or construire_nom_defaut_invitation(
                str(item_snap.get("recipientName") or ""), email
            )

        if not email or "@" not in email:
            return Response(
                {"detail": "Aucun courriel valide n'est associé à cette invitation."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if request.user and request.user.is_authenticated:
            email_connecte = (request.user.email or "").strip().lower()
            if email_connecte and email_connecte != email:
                return Response(
                    {
                        "detail": (
                            f"Vous êtes actuellement connecté avec {email_connecte}, mais cette invitation "
                            f"est réservée à {email}. Déconnectez-vous d'abord pour l'accepter."
                        ),
                        "code": "invitation_email_mismatch",
                    },
                    status=status.HTTP_403_FORBIDDEN,
                )

        utilisateur_existant = Utilisateur.objects.filter(email__iexact=email).first()
        statut_http = status.HTTP_201_CREATED
        payload_snap = None

        if utilisateur_existant:
            est_connecte_meme_email = bool(
                request.user
                and request.user.is_authenticated
                and request.user.email.strip().lower() == email
            )
            if not est_connecte_meme_email:
                if (
                    utilisateur_existant.is_active
                    and utilisateur_existant.auth_provider == Utilisateur.FournisseurAuth.GOOGLE
                    and not utilisateur_existant.has_usable_password()
                ):
                    enregistrer_evenement_limite("auth_ip", ip)
                    enregistrer_evenement_limite("auth_ident", email)
                    msg_inv_google = (
                        "Ce compte a été créé avec Google et n'a pas encore de mot de passe. "
                        "Cliquez sur « Continuer avec Google » pour accepter cette invitation."
                    )
                    return Response(
                        {
                            "ok": False,
                            "code": "GOOGLE_ACCOUNT_ONLY",
                            "authProvider": "google",
                            "detail": msg_inv_google,
                            "error": msg_inv_google,
                        },
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                if not utilisateur_existant.has_usable_password() or not utilisateur_existant.check_password(data["password"]):
                    enregistrer_evenement_limite("auth_ip", ip)
                    enregistrer_evenement_limite("auth_ident", email)
                    if settings.DEBUG:
                        logger.debug(
                            "[AccepterInvitation] Compte existant pour %s mais mot de passe non concordant",
                            email,
                        )
                    return Response(
                        {
                            "detail": "Un compte existe déjà avec ce courriel. Connectez-vous ou saisissez votre mot de passe actuel pour accepter l'invitation."
                        },
                        status=status.HTTP_400_BAD_REQUEST,
                    )
            utilisateur = utilisateur_existant
            if not utilisateur.is_active:
                return Response({"detail": "Ce compte est désactivé."}, status=status.HTTP_403_FORBIDDEN)
            statut_http = status.HTTP_200_OK
        else:
            if len(data["password"]) < 8:
                return Response(
                    {"detail": "Le mot de passe doit contenir au moins 8 caractères pour créer votre compte."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if username and Utilisateur.objects.filter(username__iexact=username).exists():
                return Response(
                    {"detail": "Ce nom d'utilisateur est déjà pris."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            phone_brut = (data.get("phone") or "").strip()
            region = (
                data.get("countryCode")
                or data.get("country_code")
                or getattr(settings, "DEFAULT_PHONE_REGION", "")
                or ""
            ).strip().upper() or None
            phone_e164 = None
            if phone_brut:
                try:
                    phone_e164 = normaliser_telephone_e164(phone_brut, region_par_defaut=region)
                except ValueError as exc:
                    return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
                if Utilisateur.objects.filter(phone_e164=phone_e164).exists():
                    return Response(
                        {"detail": "Ce numéro de téléphone est déjà associé à un autre compte."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

            username_final = username or generer_username_depuis_email(Utilisateur, email)
            try:
                validate_password(
                    data["password"],
                    user=Utilisateur(email=email, username=username_final, full_name=nom_complet),
                )
            except DjangoValidationError as exc:
                return Response({"detail": " ".join(exc.messages)}, status=status.HTTP_400_BAD_REQUEST)

            lang_inv = normaliser_langue(
                data.get("language") or resoudre_langue_requete(request, entreprise=inv.entreprise if inv else None)
            )
            utilisateur = Utilisateur.objects.create_user(
                email=email,
                username=username_final,
                password=data["password"],
                full_name=nom_complet,
                phone=phone_e164 or "",
                phone_e164=phone_e164,
                phone_verified=False,
                two_factor_enabled=data["two_factor_enabled"],
                preferred_language=lang_inv,
                password_updated_at=timezone.now(),
                last_active_company=inv.entreprise if inv else None,
            )

        maintenant = timezone.now()
        if inv is not None:
            MembreEntreprise.objects.update_or_create(
                utilisateur=utilisateur,
                entreprise=inv.entreprise,
                defaults={
                    "role": inv.role,
                    "is_active": True,
                    "plan_tier": MembreEntreprise.Formule.INVITATION,
                },
            )
            utilisateur.last_active_company = inv.entreprise
            utilisateur.last_login = maintenant
            utilisateur.save(update_fields=["last_active_company", "last_login"])

            inv.status = InvitationUtilisateur.Statut.ACCEPTEE
            inv.accepted_at = maintenant
            inv.save(update_fields=["status", "accepted_at"])

            payload_snap = synchroniser_invitation_vers_snapshot(
                inv, utilisateur=utilisateur, set_active_company=True
            )
            JournalAudit.enregistrer_scelle(
                entreprise=inv.entreprise,
                user_id=str(utilisateur.id),
                user_name=utilisateur.full_name,
                user_role=inv.role,
                action=JournalAudit.Action.CREATION,
                entity_type="Accès sur invitation",
                entity_id=str(utilisateur.id),
                entity_label=utilisateur.full_name,
                after_summary=f"Invitation {inv.code} acceptée",
            )
            role_attribue = inv.role
        else:
            # Invitation uniquement présente dans EspaceSnapshot (compagnie démo)
            snap, _ = EspaceSnapshot.objects.get_or_create(id=1)
            payload_snap = dict(snap.payload or {})
            companies = dict(payload_snap.get("companies") or {})
            cid = inv_snap["company_id"]
            comp = dict(companies.get(cid) or {})
            item = inv_snap["inv"]
            role_attribue = str(item.get("role") or MembreEntreprise.Role.EMPLOYE)
            comp["invitations"] = [
                {**i, "status": "acceptée", "acceptedAt": maintenant.isoformat()}
                if isinstance(i, dict)
                and str(i.get("code") or "").strip().upper() == str(item.get("code") or "").strip().upper()
                else i
                for i in (comp.get("invitations") or [])
            ]
            users_comp = list(comp.get("users") or [])
            uid_str = str(utilisateur.id)
            if not any(isinstance(u, dict) and (str(u.get("id") or "") == uid_str or str(u.get("email") or "").strip().lower() == email) for u in users_comp):
                users_comp.append(
                    {
                        "id": uid_str,
                        "name": utilisateur.full_name,
                        "email": email,
                        "username": utilisateur.username,
                        "role": role_attribue,
                        "isActive": True,
                        "hasUsablePassword": utilisateur.has_usable_password(),
                        "lastLoginAt": maintenant.isoformat(),
                        "planTier": "invitation",
                    }
                )
            comp["users"] = users_comp
            companies[cid] = comp
            payload_snap["companies"] = companies
            payload_snap["activeCompanyId"] = cid
            snap.payload = payload_snap
            snap.save(update_fields=["payload", "updated_at"])

        _synchroniser_session_admin(request, utilisateur)
        return _reponse_auth_avec_cookies(
            request,
            _generer_reponse_tokens(
                utilisateur,
                role_override=role_attribue,
                workspace=payload_snap if payload_snap else _charger_workspace_connexion(utilisateur),
            ),
            status_code=statut_http,
        )


class MesInvitationsView(APIView):
    """Liste les invitations en attente destinées à l'utilisateur authentifié."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        invitations = collecter_invitations_en_attente_utilisateur(request.user.email)
        return Response({"ok": True, "invitations": invitations})


class RepondreInvitationView(APIView):
    """Permet à un utilisateur connecté d'accepter ou refuser une invitation depuis ses notifications."""

    permission_classes = [permissions.IsAuthenticated]

    @transaction.atomic
    def post(self, request, identifiant: str):
        serializer = RepondreInvitationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        action_choisie = serializer.validated_data["action"]
        email_user = (request.user.email or "").strip().lower()
        ident_net = (identifiant or "").strip()

        inv = None
        try:
            import uuid as _uuid

            uid = _uuid.UUID(ident_net)
            inv = (
                InvitationUtilisateur.objects.select_for_update()
                .select_related("entreprise")
                .filter(id=uid)
                .first()
            )
        except (ValueError, TypeError):
            inv = None

        if inv is None:
            inv = (
                InvitationUtilisateur.objects.select_for_update()
                .select_related("entreprise")
                .filter(code__iexact=ident_net.upper())
                .order_by("-created_at")
                .first()
            )

        if inv is not None:
            if inv.email.strip().lower() != email_user:
                if settings.DEBUG:
                    logger.debug(
                        "[RepondreInvitation] EMAIL_MISMATCH id=%s invited=%r user=%r",
                        inv.id,
                        inv.email,
                        email_user,
                    )
                return Response(
                    {"detail": "Cette invitation n'est pas destinée à votre compte."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            if inv.status != InvitationUtilisateur.Statut.EN_ATTENTE or inv.est_expiree():
                if settings.DEBUG:
                    logger.debug(
                        "[RepondreInvitation] INVALID_STATE id=%s status=%s expired=%s",
                        inv.id,
                        inv.status,
                        inv.est_expiree(),
                    )
                return Response(
                    {"detail": "Invitation introuvable, expirée ou déjà traitée."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            maintenant = timezone.now()
            if action_choisie == "refuser":
                inv.status = InvitationUtilisateur.Statut.REFUSEE
                inv.save(update_fields=["status"])
                payload_snap = synchroniser_invitation_vers_snapshot(inv)
                return Response(
                    {
                        "ok": True,
                        "action": "refuser",
                        **({"workspace": payload_snap} if payload_snap else {}),
                        "pendingInvitations": collecter_invitations_en_attente_utilisateur(email_user),
                    }
                )

            MembreEntreprise.objects.update_or_create(
                utilisateur=request.user,
                entreprise=inv.entreprise,
                defaults={
                    "role": inv.role,
                    "is_active": True,
                    "plan_tier": MembreEntreprise.Formule.INVITATION,
                },
            )
            request.user.last_active_company = inv.entreprise
            request.user.save(update_fields=["last_active_company"])
            inv.status = InvitationUtilisateur.Statut.ACCEPTEE
            inv.accepted_at = maintenant
            inv.save(update_fields=["status", "accepted_at"])
            payload_snap = synchroniser_invitation_vers_snapshot(
                inv, utilisateur=request.user, set_active_company=True
            )
            JournalAudit.enregistrer_scelle(
                entreprise=inv.entreprise,
                user_id=str(request.user.id),
                user_name=request.user.full_name or email_user,
                user_role=inv.role,
                action=JournalAudit.Action.CREATION,
                entity_type="Invitation acceptée",
                entity_id=str(request.user.id),
                entity_label=request.user.full_name or email_user,
                after_summary=f"Invitation {inv.code} acceptée depuis les notifications",
            )
            nb_dossiers = request.user.appartenances.filter(is_active=True).count()
            return Response(
                {
                    "ok": True,
                    "action": "accepter",
                    "companyId": str(payload_snap.get("activeCompanyId") if payload_snap else inv.entreprise_id),
                    "companyName": inv.entreprise.name,
                    "currentUserRole": inv.role,
                    "attachedCompaniesCount": nb_dossiers,
                    "nextRoute": "tableau-de-bord",
                    **({"workspace": payload_snap} if payload_snap else {}),
                    "pendingInvitations": collecter_invitations_en_attente_utilisateur(email_user),
                }
            )

        # Fallback snapshot uniquement
        snap, _ = EspaceSnapshot.objects.get_or_create(id=1)
        payload_snap = dict(snap.payload or {})
        companies = dict(payload_snap.get("companies") or {})
        cible_cid = None
        cible_item = None
        for cid, comp_val in companies.items():
            if not isinstance(comp_val, dict):
                continue
            for item in comp_val.get("invitations") or []:
                if not isinstance(item, dict):
                    continue
                if (
                    str(item.get("id") or "") == ident_net
                    or str(item.get("code") or "").strip().upper() == ident_net.upper()
                ):
                    cible_cid = cid
                    cible_item = item
                    break
            if cible_item is not None:
                break

        if not cible_item or not cible_cid:
            return Response(
                {"detail": "Invitation introuvable, expirée ou déjà traitée."},
                status=status.HTTP_404_NOT_FOUND,
            )
        if str(cible_item.get("email") or "").strip().lower() != email_user:
            return Response(
                {"detail": "Cette invitation n'est pas destinée à votre compte."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if cible_item.get("status") != "en_attente":
            return Response(
                {"detail": "Cette invitation a déjà été traitée."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        exp_dt = parser_datetime_iso(cible_item.get("expiresAt"))
        if exp_dt and timezone.now() > exp_dt:
            return Response(
                {"detail": "Cette invitation est expirée."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        comp = dict(companies[cible_cid])
        maintenant = timezone.now().isoformat()
        nouveau_statut = "refusée" if action_choisie == "refuser" else "acceptée"
        comp["invitations"] = [
            {
                **i,
                "status": nouveau_statut,
                **({"acceptedAt": maintenant} if action_choisie == "accepter" else {}),
            }
            if isinstance(i, dict) and str(i.get("code") or "").strip().upper() == str(cible_item.get("code") or "").strip().upper()
            else i
            for i in (comp.get("invitations") or [])
        ]
        role_attribue = str(cible_item.get("role") or MembreEntreprise.Role.EMPLOYE)
        if action_choisie == "accepter":
            users_comp = list(comp.get("users") or [])
            uid_str = str(request.user.id)
            if not any(isinstance(u, dict) and (str(u.get("id") or "") == uid_str or str(u.get("email") or "").strip().lower() == email_user) for u in users_comp):
                users_comp.append(
                    {
                        "id": uid_str,
                        "name": request.user.full_name or email_user,
                        "email": email_user,
                        "role": role_attribue,
                        "isActive": True,
                        "lastLoginAt": maintenant,
                        "planTier": "invitation",
                    }
                )
            comp["users"] = users_comp
            payload_snap["activeCompanyId"] = cible_cid

        companies[cible_cid] = comp
        payload_snap["companies"] = companies
        snap.payload = payload_snap
        snap.save(update_fields=["payload", "updated_at"])

        return Response(
            {
                "ok": True,
                "action": action_choisie,
                "companyId": cible_cid,
                "companyName": str((comp.get("settings") or {}).get("name") or cible_cid),
                "currentUserRole": role_attribue,
                "workspace": payload_snap,
                "pendingInvitations": collecter_invitations_en_attente_utilisateur(email_user),
            }
        )


class ConnexionGoogleView(APIView):
    """Vérifie le jeton Google OAuth côté serveur puis gère les 3 parcours multi-dossiers."""

    permission_classes = [permissions.AllowAny]

    @transaction.atomic
    def post(self, request):
        client_id = getattr(settings, "GOOGLE_CLIENT_ID", "") or getattr(settings, "GOOGLE_OAUTH_CLIENT_ID", "")
        if not client_id:
            return Response(
                {"detail": "GOOGLE_CLIENT_ID non configuré sur le serveur."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        serializer = GoogleAuthSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        token_brut = data["id_token"]
        flow = data.get("flow", "login")

        try:
            infos = google_id_token.verify_oauth2_token(
                token_brut,
                google_requests.Request(),
                client_id,
            )
        except Exception:
            return Response({"detail": "Jeton Google invalide ou expiré."}, status=status.HTTP_401_UNAUTHORIZED)

        if infos.get("aud") != client_id:
            return Response({"detail": "Audience du jeton Google invalide."}, status=status.HTTP_401_UNAUTHORIZED)

        if infos.get("email_verified") is not True:
            return Response({"detail": "Adresse Google non vérifiée."}, status=status.HTTP_401_UNAUTHORIZED)

        google_sub = str(infos.get("sub") or "").strip()
        email = str(infos.get("email") or "").strip().lower()
        if not google_sub or not email:
            return Response({"detail": "Identité Google incomplète (sub ou email manquant)."}, status=status.HTTP_401_UNAUTHORIZED)

        nom = str(infos.get("name") or email.split("@")[0]).strip()
        google_picture_url = _normaliser_url_photo_google(infos.get("picture"))

        def _trouver_utilisateur():
            par_sub = Utilisateur.objects.filter(google_sub=google_sub).first()
            if par_sub:
                return par_sub
            return Utilisateur.objects.filter(Q(email=email) | Q(google_email=email)).first()

        if flow == "login":
            utilisateur = _trouver_utilisateur()
            if not utilisateur:
                cfg, _ = PlateformeConfig.objects.get_or_create(id=1)
                invitations_en_attente = collecter_invitations_en_attente_utilisateur(email)
                if not cfg.allow_public_signup and not invitations_en_attente:
                    return Response(
                        {"detail": "L'inscription publique est désactivée. Demandez une invitation."},
                        status=status.HTTP_403_FORBIDDEN,
                    )
                utilisateur = Utilisateur.objects.create_user(
                    email=email,
                    password=None,
                    full_name=nom,
                    phone="",
                    phone_e164=None,
                    phone_verified=False,
                    email_verified=True,
                    email_verified_at=timezone.now(),
                    preferred_language=resoudre_langue_requete(request),
                    auth_provider=Utilisateur.FournisseurAuth.GOOGLE,
                    google_sub=google_sub,
                    google_email=email,
                    google_picture_url=google_picture_url,
                    last_active_company=None,
                )
                utilisateur.last_login = timezone.now()
                utilisateur.save(update_fields=["last_login"])
                _synchroniser_session_admin(request, utilisateur)
                return _reponse_auth_avec_cookies(
                    request,
                    {
                        "ok": True,
                        "status": "onboarding_required",
                        "mode": "new_user_onboarding",
                        "email": email,
                        "name": nom,
                        "google_sub": google_sub,
                        **_generer_reponse_tokens(
                            utilisateur,
                            role_override=MembreEntreprise.Role.PROPRIETAIRE,
                            workspace=None,
                        ),
                        "nextRoute": "creer-entreprise",
                    },
                    status_code=status.HTTP_200_OK,
                )

            if not utilisateur.is_active:
                return Response({"detail": "Compte désactivé."}, status=status.HTTP_403_FORBIDDEN)

            utilisateur.auth_provider = Utilisateur.FournisseurAuth.GOOGLE
            utilisateur.google_sub = google_sub
            utilisateur.google_email = email
            champs_maj = ["auth_provider", "google_sub", "google_email", "last_login"]
            if google_picture_url:
                utilisateur.google_picture_url = google_picture_url
                champs_maj.append("google_picture_url")
            if not getattr(utilisateur, "email_verified", True):
                utilisateur.email_verified = True
                utilisateur.email_verified_at = timezone.now()
                champs_maj.extend(["email_verified", "email_verified_at"])
            utilisateur.last_login = timezone.now()
            utilisateur.save(update_fields=champs_maj)
            _synchroniser_session_admin(request, utilisateur)
            workspace = _charger_workspace_connexion(utilisateur)
            return _reponse_auth_avec_cookies(
                request,
                {
                    "status": "authenticated",
                    "mode": "existing",
                    **_generer_reponse_tokens(utilisateur, workspace=workspace),
                },
            )

        if flow == "register":
            cfg, _ = PlateformeConfig.objects.get_or_create(id=1)
            if not cfg.allow_public_signup:
                return Response(
                    {"detail": "L'inscription publique est désactivée. Demandez une invitation."},
                    status=status.HTTP_403_FORBIDDEN,
                )

            utilisateur_existant = _trouver_utilisateur()
            if utilisateur_existant and utilisateur_existant.appartenances.filter(is_active=True).exists():
                return Response(
                    {
                        "detail": "Un compte ClairLivre existe déjà avec ce compte Google. Utilisez l'onglet Se connecter.",
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )

            nom_societe = (data.get("company_name") or "").strip()
            if not nom_societe:
                return Response(
                    {"detail": "La raison sociale de votre entreprise est obligatoire."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            phone_brut = (data.get("phone") or "").strip()
            region = (
                data.get("countryCode")
                or data.get("country_code")
                or getattr(settings, "DEFAULT_PHONE_REGION", "")
                or ""
            ).strip().upper() or None
            phone_e164 = None
            if phone_brut:
                try:
                    phone_e164 = normaliser_telephone_e164(phone_brut, region_par_defaut=region)
                except ValueError as exc:
                    return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
                qs_tel = Utilisateur.objects.filter(phone_e164=phone_e164)
                if utilisateur_existant:
                    qs_tel = qs_tel.exclude(id=utilisateur_existant.id)
                if qs_tel.exists():
                    return Response(
                        {"detail": "Ce numéro de téléphone est déjà associé à un autre compte."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

            plans = assurer_forfaits_par_defaut()
            plan_code, modality, billing_cycle = resoudre_choix_depuis_legacy(
                plan_code=data.get("plan_code") or data.get("planCode"),
                plan_tier=data.get("plan_tier"),
                modality=data.get("modality"),
                billing_cycle=data.get("billing_cycle") or data.get("billingCycle"),
            )
            plan_choisi = next((p for p in plans if p.code.lower() == plan_code.lower() and p.is_active), None)
            if not plan_choisi:
                return Response(
                    {"detail": "Le forfait sélectionné est introuvable ou inactif."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            try:
                devis = calculer_devis_souscription(
                    plan=plan_choisi,
                    modality=modality,
                    billing_cycle=billing_cycle,
                )
                verifier_absence_falsification_montant(request.data, devis["immediateAmountCents"])
                if devis["modality"] == "achat" and not devis["pricingConfigured"]:
                    raise ValueError(
                        "Le tarif commercial de l'achat immédiat n'est pas encore configuré par l'administrateur."
                    )
            except ValueError as exc:
                return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

            plan_tier_legacy = (
                MembreEntreprise.Formule.GRATUIT_LIMITE
                if plan_choisi.is_free
                else (
                    MembreEntreprise.Formule.ESSAI_30J
                    if devis["modality"] == "essai"
                    else MembreEntreprise.Formule.PRO
                )
            )

            entreprise, mois = _creer_entreprise_multi_pays(
                data=data,
                request=request,
                cfg=cfg,
                email=email,
                nom_societe=nom_societe,
            )
            if utilisateur_existant:
                utilisateur = utilisateur_existant
                if not utilisateur.is_active:
                    return Response({"detail": "Compte désactivé."}, status=status.HTTP_403_FORBIDDEN)
                utilisateur.full_name = nom or utilisateur.full_name
                if phone_e164:
                    utilisateur.phone = phone_e164
                    utilisateur.phone_e164 = phone_e164
                    utilisateur.phone_verified = False
                utilisateur.email_verified = True
                utilisateur.email_verified_at = utilisateur.email_verified_at or timezone.now()
                utilisateur.two_factor_enabled = bool(
                    data.get("two_factor_enabled", utilisateur.two_factor_enabled)
                )
                utilisateur.preferred_language = entreprise.language
                utilisateur.auth_provider = Utilisateur.FournisseurAuth.GOOGLE
                utilisateur.google_sub = google_sub
                utilisateur.google_email = email
                if google_picture_url:
                    utilisateur.google_picture_url = google_picture_url
                utilisateur.last_active_company = entreprise
                utilisateur.last_login = timezone.now()
                utilisateur.save()
            else:
                utilisateur = Utilisateur.objects.create_user(
                    email=email,
                    password=None,
                    full_name=nom,
                    phone=phone_e164 or "",
                    phone_e164=phone_e164,
                    phone_verified=False,
                    email_verified=True,
                    email_verified_at=timezone.now(),
                    two_factor_enabled=bool(data.get("two_factor_enabled", False)),
                    preferred_language=entreprise.language,
                    auth_provider=Utilisateur.FournisseurAuth.GOOGLE,
                    google_sub=google_sub,
                    google_email=email,
                    google_picture_url=google_picture_url,
                    last_active_company=entreprise,
                )
            MembreEntreprise.objects.create(
                utilisateur=utilisateur,
                entreprise=entreprise,
                role=MembreEntreprise.Role.PROPRIETAIRE,
                plan_tier=plan_tier_legacy,
            )
            idem_key = (
                data.get("idempotency_key")
                or data.get("idempotencyKey")
                or request.headers.get("X-Idempotency-Key")
                or ""
            ).strip() or None
            abonnement, paiement, devis_final = creer_abonnement_initial_entreprise(
                entreprise=entreprise,
                plan=plan_choisi,
                modality=devis["modality"],
                billing_cycle=devis["billingCycle"],
                actor_user_id=str(utilisateur.id),
                actor_name=utilisateur.full_name,
                customer_email=email,
                idempotency_key=idem_key,
            )
            nom_periode, date_deb, date_fin = calculer_periode_fiscale_initiale(mois, entreprise=entreprise)
            periode_initiale = PeriodeFiscale.objects.create(
                entreprise=entreprise,
                name=nom_periode,
                start_date=date_deb,
                end_date=date_fin,
            )
            JournalAudit.enregistrer_scelle(
                entreprise=entreprise,
                user_id=str(utilisateur.id),
                user_name=utilisateur.full_name,
                user_role=MembreEntreprise.Role.PROPRIETAIRE,
                action=JournalAudit.Action.CREATION,
                entity_type="Espace entreprise",
                entity_id=str(entreprise.id),
                entity_label=entreprise.name,
                after_summary=f"Création Google OAuth ({plan_choisi.name} — {devis_final['modality']}/{devis_final['billingCycle']})",
            )
            workspace = enregistrer_entreprise_dans_snapshot(
                entreprise,
                utilisateur,
                role=MembreEntreprise.Role.PROPRIETAIRE,
                plan_tier=plan_tier_legacy,
                abonnement=abonnement,
                paiement=paiement,
                periode=periode_initiale,
                set_active=True,
            )
            return _reponse_auth_avec_cookies(
                request,
                {
                    "status": "authenticated",
                    "mode": "created",
                    **_generer_reponse_tokens(
                        utilisateur,
                        role_override=MembreEntreprise.Role.PROPRIETAIRE,
                        workspace=workspace,
                    ),
                    "subscription": AbonnementEntrepriseSerializer(abonnement).data,
                    "quote": devis_final,
                    "payment": PaiementAbonnementSerializer(paiement).data if paiement else None,
                },
                status_code=status.HTTP_201_CREATED,
            )

        code_inv = (data.get("invitation_code") or "").strip()
        cle_recherche = code_inv or email
        inv, _, msg_err, _reason = rechercher_invitation(cle_recherche, email_utilisateur=email)
        if msg_err or not inv:
            if _reason == "EMAIL_MISMATCH":
                inv_brut, _, _, _ = rechercher_invitation(cle_recherche)
                if inv_brut:
                    return Response(
                        {
                            "detail": f"Cette invitation a été envoyée à {inv_brut.email}, mais vous êtes connecté avec {email}.",
                            "code": "google_email_mismatch",
                            "invited_email": inv_brut.email,
                            "google_email": email,
                        },
                        status=status.HTTP_400_BAD_REQUEST,
                    )
            return Response(
                {"detail": msg_err or "Invitation introuvable, expirée ou déjà utilisée."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        utilisateur = _trouver_utilisateur()
        if utilisateur:
            if not utilisateur.is_active:
                return Response({"detail": "Compte désactivé."}, status=status.HTTP_403_FORBIDDEN)
            utilisateur.auth_provider = Utilisateur.FournisseurAuth.GOOGLE
            utilisateur.google_sub = google_sub
            utilisateur.google_email = email
            utilisateur.last_active_company = inv.entreprise
            utilisateur.last_login = timezone.now()
            champs_maj = ["auth_provider", "google_sub", "google_email", "last_active_company", "last_login"]
            if google_picture_url:
                utilisateur.google_picture_url = google_picture_url
                champs_maj.append("google_picture_url")
            utilisateur.save(
                update_fields=champs_maj
            )
            MembreEntreprise.objects.update_or_create(
                utilisateur=utilisateur,
                entreprise=inv.entreprise,
                defaults={"role": inv.role, "is_active": True, "plan_tier": MembreEntreprise.Formule.INVITATION},
            )
            statut_http = status.HTTP_200_OK
        else:
            phone_brut = (data.get("phone") or "").strip()
            region = (
                data.get("countryCode")
                or data.get("country_code")
                or getattr(settings, "DEFAULT_PHONE_REGION", "")
                or ""
            ).strip().upper() or None
            phone_e164 = None
            if phone_brut:
                try:
                    phone_e164 = normaliser_telephone_e164(phone_brut, region_par_defaut=region)
                except ValueError as exc:
                    return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
                if Utilisateur.objects.filter(phone_e164=phone_e164).exists():
                    return Response(
                        {"detail": "Ce numéro de téléphone est déjà associé à un autre compte."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
            utilisateur = Utilisateur.objects.create_user(
                email=email,
                password=None,
                full_name=nom,
                phone=phone_e164 or "",
                phone_e164=phone_e164,
                phone_verified=False,
                email_verified=True,
                email_verified_at=timezone.now(),
                two_factor_enabled=bool(data.get("two_factor_enabled", False)),
                preferred_language=resoudre_langue_requete(request, entreprise=inv.entreprise),
                auth_provider=Utilisateur.FournisseurAuth.GOOGLE,
                google_sub=google_sub,
                google_email=email,
                google_picture_url=google_picture_url,
                last_active_company=inv.entreprise,
            )
            MembreEntreprise.objects.create(
                utilisateur=utilisateur,
                entreprise=inv.entreprise,
                role=inv.role,
                plan_tier=MembreEntreprise.Formule.INVITATION,
            )
            statut_http = status.HTTP_201_CREATED

        inv.status = InvitationUtilisateur.Statut.ACCEPTEE
        inv.accepted_at = timezone.now()
        inv.save(update_fields=["status", "accepted_at"])
        payload_snap = synchroniser_invitation_vers_snapshot(
            inv, utilisateur=utilisateur, set_active_company=True
        )
        JournalAudit.enregistrer_scelle(
            entreprise=inv.entreprise,
            user_id=str(utilisateur.id),
            user_name=utilisateur.full_name,
            user_role=inv.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Accès Google sur invitation",
            entity_id=str(utilisateur.id),
            entity_label=utilisateur.full_name,
            after_summary=f"Invitation {inv.code} acceptée via Google ({email})",
        )
        _synchroniser_session_admin(request, utilisateur)
        return _reponse_auth_avec_cookies(
            request,
            {
                "status": "authenticated",
                "mode": "invitation",
                **_generer_reponse_tokens(
                    utilisateur,
                    role_override=inv.role,
                    workspace=payload_snap if payload_snap else _charger_workspace_connexion(utilisateur),
                ),
            },
            status_code=statut_http,
        )


def _rediriger_frontend_google_erreur(message: str) -> HttpResponseRedirect:
    base = getattr(settings, "PUBLIC_APP_URL", "").strip().rstrip("/") or "/"
    url = f"{base}/#/?{urlencode({'google_error': message})}"
    return HttpResponseRedirect(url)


def _rediriger_frontend_google_succes(
    request,
    auth_response: Response,
) -> HttpResponseRedirect:
    payload = auth_response.data if isinstance(auth_response.data, dict) else {}
    route = str(payload.get("nextRoute") or "tableau-de-bord").strip()
    if route not in {"tableau-de-bord", "creer-entreprise", "admin-plateforme"}:
        route = "tableau-de-bord"

    base = getattr(settings, "PUBLIC_APP_URL", "").strip().rstrip("/") or "/"
    redirect = HttpResponseRedirect(f"{base}/#/{route}")
    redirect["Cache-Control"] = "no-store"

    for cookie_name, morsel in auth_response.cookies.items():
        redirect.cookies[cookie_name] = morsel

    if getattr(request, "session", None) and request.session.session_key:
        try:
            request.session.save()
        except UpdateError:
            logger.warning(
                "Session Django absente pendant le callback Google; renouvellement de la clé."
            )
            request.session.cycle_key()
        redirect.set_cookie(
            settings.SESSION_COOKIE_NAME,
            request.session.session_key,
            secure=settings.SESSION_COOKIE_SECURE,
            httponly=settings.SESSION_COOKIE_HTTPONLY,
            samesite=settings.SESSION_COOKIE_SAMESITE,
            domain=settings.SESSION_COOKIE_DOMAIN,
        )

    return redirect


def _appeler_connexion_google(request, payload: dict) -> Response:
    django_request = request._request if isinstance(request, Request) else request
    drf_request = Request(django_request, parsers=[JSONParser()])
    drf_request._full_data = payload
    return ConnexionGoogleView().post(drf_request)


class GoogleOAuthLoginView(APIView):
    """Démarre l'autorisation OAuth 2.0 Google avec redirection directe."""

    permission_classes = [permissions.AllowAny]

    def get(self, request):
        client_id = getattr(settings, "GOOGLE_CLIENT_ID", "") or getattr(settings, "GOOGLE_OAUTH_CLIENT_ID", "")
        client_secret = getattr(settings, "GOOGLE_CLIENT_SECRET", "")
        if not client_id or not client_secret:
            return _rediriger_frontend_google_erreur(
                "Connexion Google indisponible : identifiants OAuth serveur manquants."
            )

        flow = (request.query_params.get("flow") or "login").strip().lower()
        if flow not in {"login", "register", "invite"}:
            return _rediriger_frontend_google_erreur("Parcours Google invalide.")

        invitation_code = (request.query_params.get("invitation_code") or "").strip()
        if flow == "invite" and not invitation_code:
            return _rediriger_frontend_google_erreur("Code d'invitation Google manquant.")

        redirect_uri = (
            getattr(settings, "GOOGLE_OAUTH_REDIRECT_URI", "").strip()
            or request.build_absolute_uri(reverse("auth-google-callback"))
        )
        state = signing.dumps(
            {
                "flow": "login" if flow == "register" else flow,
                "invitation_code": invitation_code,
            },
            salt=GOOGLE_OAUTH_STATE_SALT,
        )
        params = urlencode(
            {
                "client_id": client_id,
                "redirect_uri": redirect_uri,
                "response_type": "code",
                "scope": "openid email profile",
                "state": state,
                "prompt": "select_account",
                "access_type": "online",
                "include_granted_scopes": "true",
            }
        )
        return HttpResponseRedirect(f"https://accounts.google.com/o/oauth2/v2/auth?{params}")


class GoogleOAuthCallbackView(APIView):
    """Échange le code Google, valide l'identité puis ouvre la session ClairLivre."""

    permission_classes = [permissions.AllowAny]

    def get(self, request):
        error = (request.query_params.get("error") or "").strip()
        if error:
            return _rediriger_frontend_google_erreur("Connexion Google annulée ou refusée.")

        state = (request.query_params.get("state") or "").strip()
        code = (request.query_params.get("code") or "").strip()
        if not state or not code:
            return _rediriger_frontend_google_erreur("Réponse OAuth Google incomplète.")

        try:
            state_data = signing.loads(
                state,
                salt=GOOGLE_OAUTH_STATE_SALT,
                max_age=GOOGLE_OAUTH_STATE_TTL_SECONDS,
            )
        except signing.BadSignature:
            return _rediriger_frontend_google_erreur("État OAuth Google invalide ou expiré.")

        flow = str(state_data.get("flow") or "login").strip()
        invitation_code = str(state_data.get("invitation_code") or "").strip()
        if flow not in {"login", "invite"}:
            return _rediriger_frontend_google_erreur("Parcours OAuth Google invalide.")

        client_id = getattr(settings, "GOOGLE_CLIENT_ID", "") or getattr(settings, "GOOGLE_OAUTH_CLIENT_ID", "")
        client_secret = getattr(settings, "GOOGLE_CLIENT_SECRET", "")
        redirect_uri = (
            getattr(settings, "GOOGLE_OAUTH_REDIRECT_URI", "").strip()
            or request.build_absolute_uri(reverse("auth-google-callback"))
        )
        if not client_id or not client_secret:
            return _rediriger_frontend_google_erreur(
                "Connexion Google indisponible : identifiants OAuth serveur manquants."
            )

        try:
            token_response = http_requests.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "code": code,
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "redirect_uri": redirect_uri,
                    "grant_type": "authorization_code",
                },
                timeout=10,
            )
        except http_requests.RequestException:
            return _rediriger_frontend_google_erreur("Impossible de joindre Google pour finaliser la connexion.")

        if token_response.status_code != status.HTTP_200_OK:
            try:
                token_error_payload = token_response.json()
            except ValueError:
                token_error_payload = {}
            google_error = (
                token_error_payload.get("error")
                if isinstance(token_error_payload, dict)
                else None
            )
            logger.warning(
                "Échange du code OAuth Google refusé (HTTP %s, erreur=%s).",
                token_response.status_code,
                google_error or "inconnue",
            )
            return _rediriger_frontend_google_erreur("Google a refusé le code de connexion.")

        try:
            token_payload = token_response.json()
        except ValueError:
            return _rediriger_frontend_google_erreur("Réponse OAuth Google invalide.")

        id_token = str(token_payload.get("id_token") or "").strip()
        if not id_token:
            return _rediriger_frontend_google_erreur("Google n'a pas fourni de jeton d'identité.")

        payload = {"id_token": id_token, "flow": flow}
        if flow == "invite":
            payload["invitation_code"] = invitation_code

        auth_response = _appeler_connexion_google(request, payload)
        if auth_response.status_code not in {status.HTTP_200_OK, status.HTTP_201_CREATED}:
            detail = auth_response.data.get("detail") if isinstance(auth_response.data, dict) else None
            return _rediriger_frontend_google_erreur(
                str(detail or "Connexion Google refusée.")
            )

        return _rediriger_frontend_google_succes(request, auth_response)


class DefinirMotDePasseView(APIView):
    """Permet à un utilisateur Google/sans mot de passe d'en définir un (sans ancien mot de passe),
    ou à un utilisateur existant de modifier son mot de passe après vérification de l'actuel."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        serializer = DefinirMotDePasseSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        current_password = serializer.validated_data.get("current_password") or ""
        new_password = serializer.validated_data["new_password"]
        revoke_other = bool(serializer.validated_data.get("revoke_other_sessions"))

        utilisateur: Utilisateur = request.user
        avait_mdp = utilisateur.has_usable_password()
        if avait_mdp:
            if not current_password or not utilisateur.check_password(current_password):
                return Response(
                    {"detail": "Le mot de passe actuel est incorrect."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        try:
            validate_password(new_password, user=utilisateur)
        except DjangoValidationError as exc:
            return Response({"detail": " ".join(exc.messages)}, status=status.HTTP_400_BAD_REQUEST)

        maintenant = timezone.now()
        utilisateur.set_password(new_password)
        utilisateur.password_updated_at = maintenant
        utilisateur.must_change_password = False
        utilisateur.credential_version = int(getattr(utilisateur, "credential_version", 0) or 0) + 1
        utilisateur.save(
            update_fields=["password", "password_updated_at", "must_change_password", "credential_version"]
        )
        revoquer_jetons_utilisateur(utilisateur)
        nouveau_refresh = RefreshToken.for_user(utilisateur)
        nouveau_refresh["credential_version"] = utilisateur.credential_version
        nouvel_access = str(nouveau_refresh.access_token)
        payload_snap = synchroniser_champs_mdp_snapshot(utilisateur)
        _enregistrer_audit_utilisateur(
            utilisateur,
            action_audit=JournalAudit.Action.MODIFICATION,
            entity_type="Sécurité utilisateur",
            after_summary=(
                "Mot de passe modifié (anciennes sessions révoquées)"
                if avait_mdp
                else "Mot de passe local défini (anciennes sessions révoquées)"
            ),
        )
        return _reponse_auth_avec_cookies(
            request,
            {
                "ok": True,
                "sessionToken": nouvel_access,
                "access": nouvel_access,
                "refresh": str(nouveau_refresh),
                "has_usable_password": True,
                "mustChangePassword": False,
                "passwordUpdatedAt": maintenant.isoformat(),
                **({"workspace": payload_snap} if payload_snap else {}),
            },
        )


def _rechercher_utilisateur_par_identifiant(identifiant: str, country_code: str | None = None) -> Utilisateur | None:
    ident = (identifiant or "").strip()
    if not ident:
        return None
    if "@" in ident:
        correspondances = list(Utilisateur.objects.filter(email__iexact=ident)[:2])
        return correspondances[0] if len(correspondances) == 1 else None
    # Tenter nom d'utilisateur d'abord, puis numéro E.164
    correspondances_user = list(Utilisateur.objects.filter(username__iexact=ident)[:2])
    if len(correspondances_user) == 1:
        return correspondances_user[0]
    try:
        phone_e164 = normaliser_telephone_e164(ident, region_par_defaut=country_code)
    except ValueError:
        return None
    correspondances_tel = list(Utilisateur.objects.filter(phone_e164=phone_e164)[:2])
    return correspondances_tel[0] if len(correspondances_tel) == 1 else None


class MotDePasseOublieDemanderView(APIView):
    """Étape 1 de récupération : envoie un code OTP par courriel ou SMS sans divulguer l'existence du compte."""

    permission_classes = [permissions.AllowAny]

    def post(self, request):
        ip = extraire_ip_cliente(request)
        serializer = DemanderReinitialisationMotDePasseSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        identifiant = serializer.validated_data["identifier"]
        canal = serializer.validated_data.get("channel") or "auto"
        country_code = (
            serializer.validated_data.get("country_code")
            or getattr(settings, "DEFAULT_PHONE_REGION", "")
            or ""
        ).strip().upper() or None

        try:
            verifier_limite("pwd_reset_ip", ip, 12, fenetre_secondes=900)
        except ErreurLimiteDebit as exc:
            return Response(
                {"detail": str(exc), "retry_after_seconds": exc.retry_after_seconds},
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        utilisateur = _rechercher_utilisateur_par_identifiant(identifiant, country_code=country_code)
        ttl = int(getattr(settings, "PASSWORD_RESET_TTL_SECONDS", 900))
        cooldown = int(getattr(settings, "OTP_RESEND_COOLDOWN_SECONDS", 60))

        if not utilisateur or not utilisateur.is_active:
            enregistrer_evenement_limite("pwd_reset_ip", ip)
            return Response(
                {
                    "ok": True,
                    "challengeId": str(uuid.uuid4()),
                    "channel": "sms" if canal == "sms" else "email",
                    "expiresInSeconds": ttl,
                    "resendCooldownSeconds": cooldown,
                    "message": "Si un compte actif correspond à cet identifiant, un code de réinitialisation vient d'être envoyé.",
                },
                status=status.HTTP_200_OK,
            )

        canal_resolu = canal
        if canal == "auto":
            if "@" not in identifiant and utilisateur.phone_verified and utilisateur.phone_e164:
                try:
                    if normaliser_telephone_e164(identifiant, region_par_defaut=country_code) == utilisateur.phone_e164:
                        canal_resolu = "sms"
                    else:
                        canal_resolu = "email"
                except ValueError:
                    canal_resolu = "email"
            else:
                canal_resolu = "email"

        try:
            defi = creer_et_envoyer_defi_reinitialisation(
                utilisateur=utilisateur,
                channel=canal_resolu,
                request_ip=ip,
                language=resoudre_langue_requete(request, utilisateur=utilisateur),
            )
        except ErreurLimiteDebit as exc:
            return Response(
                {"detail": str(exc), "retry_after_seconds": exc.retry_after_seconds},
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )
        except ErreurFournisseurNonConfigure as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
        except Exception as exc:
            logger.warning("Échec d'envoi du code de réinitialisation : %s", exc)
            return Response(
                {"detail": "Impossible d'envoyer le code de réinitialisation pour le moment."},
                status=status.HTTP_502_BAD_GATEWAY,
            )

        return Response(
            {
                "ok": True,
                "challengeId": str(defi.challenge_id),
                "channel": defi.channel,
                "expiresInSeconds": ttl,
                "resendCooldownSeconds": cooldown,
                "message": "Si un compte actif correspond à cet identifiant, un code de réinitialisation vient d'être envoyé.",
            },
            status=status.HTTP_200_OK,
        )


class MotDePasseOublieRenvoyerView(APIView):
    """Renvoie un code de réinitialisation en respectant le cooldown."""

    permission_classes = [permissions.AllowAny]

    def post(self, request):
        ip = extraire_ip_cliente(request)
        serializer = RenvoyerReinitialisationMotDePasseSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        challenge_id = serializer.validated_data["challenge_id"]

        try:
            challenge_uuid = uuid.UUID(challenge_id)
        except (ValueError, TypeError):
            return Response(
                {"detail": "Session de réinitialisation introuvable ou expirée."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        defi_actuel = (
            DefiReinitialisationMotDePasse.objects.select_related("utilisateur")
            .filter(challenge_id=challenge_uuid)
            .first()
        )
        if not defi_actuel or defi_actuel.used_at is not None or defi_actuel.invalidated_at is not None:
            return Response(
                {"detail": "Session de réinitialisation expirée ou déjà utilisée. Recommencez la demande."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        maintenant = timezone.now()
        if maintenant < defi_actuel.resend_available_at:
            attente = max(1, int((defi_actuel.resend_available_at - maintenant).total_seconds()))
            return Response(
                {
                    "detail": f"Veuillez patienter {attente} seconde(s) avant de demander un nouveau code.",
                    "retry_after_seconds": attente,
                },
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        try:
            nouveau = creer_et_envoyer_defi_reinitialisation(
                utilisateur=defi_actuel.utilisateur,
                channel=defi_actuel.channel,
                request_ip=ip,
                language=resoudre_langue_requete(request, utilisateur=defi_actuel.utilisateur),
            )
        except ErreurLimiteDebit as exc:
            return Response(
                {"detail": str(exc), "retry_after_seconds": exc.retry_after_seconds},
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )
        except Exception:
            return Response(
                {"detail": "Impossible de renvoyer le code de réinitialisation."},
                status=status.HTTP_502_BAD_GATEWAY,
            )

        ttl = int(getattr(settings, "PASSWORD_RESET_TTL_SECONDS", 900))
        cooldown = int(getattr(settings, "OTP_RESEND_COOLDOWN_SECONDS", 60))
        return Response(
            {
                "ok": True,
                "challengeId": str(nouveau.challenge_id),
                "channel": nouveau.channel,
                "expiresInSeconds": ttl,
                "resendCooldownSeconds": cooldown,
            },
            status=status.HTTP_200_OK,
        )


class ReinitialiserMotDePasseView(APIView):
    """Étape 2 : vérifie le code de récupération et définit le nouveau mot de passe avec révocation des anciens jetons."""

    permission_classes = [permissions.AllowAny]

    @transaction.atomic
    def post(self, request):
        ip = extraire_ip_cliente(request)
        try:
            verifier_limite("auth_ip", ip, int(getattr(settings, "AUTH_RATE_LIMIT_IP_15M", 20)))
        except ErreurLimiteDebit as exc:
            return Response(
                {"detail": str(exc), "retry_after_seconds": exc.retry_after_seconds},
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        serializer = ConfirmerReinitialisationMotDePasseSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        challenge_id = serializer.validated_data["challenge_id"]
        code = serializer.validated_data["code"]
        new_password = serializer.validated_data["new_password"]

        try:
            challenge_uuid = uuid.UUID(str(challenge_id))
        except (ValueError, TypeError):
            return Response({"detail": "Code de réinitialisation invalide ou expiré."}, status=status.HTTP_400_BAD_REQUEST)

        defi_pre = DefiReinitialisationMotDePasse.objects.select_related("utilisateur").filter(challenge_id=challenge_uuid).first()
        if defi_pre:
            if not defi_pre.utilisateur.is_active:
                return Response({"detail": "Ce compte est désactivé."}, status=status.HTTP_403_FORBIDDEN)
            try:
                validate_password(new_password, user=defi_pre.utilisateur)
            except DjangoValidationError as exc:
                return Response({"detail": " ".join(exc.messages)}, status=status.HTTP_400_BAD_REQUEST)

        ok, msg_err, defi = valider_defi_reinitialisation(challenge_id=challenge_id, code=code)
        if not ok or defi is None:
            enregistrer_evenement_limite("auth_ip", ip)
            code_http = (
                status.HTTP_429_TOO_MANY_REQUESTS
                if defi is not None and defi.attempts_count >= defi.max_attempts
                else status.HTTP_400_BAD_REQUEST
            )
            return Response({"detail": msg_err}, status=code_http)

        utilisateur = defi.utilisateur
        if not utilisateur.is_active:
            return Response(
                {"detail": "Ce compte est désactivé."},
                status=status.HTTP_403_FORBIDDEN,
            )

        maintenant = timezone.now()
        utilisateur.set_password(new_password)
        utilisateur.password_updated_at = maintenant
        utilisateur.must_change_password = False
        utilisateur.credential_version = int(getattr(utilisateur, "credential_version", 0) or 0) + 1
        utilisateur.save(
            update_fields=["password", "password_updated_at", "must_change_password", "credential_version"]
        )
        revoquer_jetons_utilisateur(utilisateur)
        synchroniser_champs_mdp_snapshot(utilisateur)
        _enregistrer_audit_utilisateur(
            utilisateur,
            action_audit=JournalAudit.Action.MODIFICATION,
            entity_type="Sécurité utilisateur",
            after_summary=f"Mot de passe réinitialisé par code ({defi.channel})",
        )
        return Response(
            {
                "ok": True,
                "message": "Votre mot de passe a été réinitialisé. Vous pouvez maintenant vous connecter.",
            },
            status=status.HTTP_200_OK,
        )


class ProfilUtilisateurView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        return Response(UtilisateurSerializer(request.user).data)

    def patch(self, request):
        data = dict(request.data)
        alias_map = {
            "name": "full_name",
            "jobTitle": "job_title",
            "avatarDataUrl": "avatar_data_url",
            "phoneE164": "phone_e164",
            "preferredLanguage": "preferred_language",
            "twoFactorEnabled": "two_factor_enabled",
            "authProvider": "auth_provider",
            "googleEmail": "google_email",
        }
        for camel, snake in alias_map.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)
        if "avatar_data_url" in data:
            ok_avatar, avatar_valide, err_avatar = valider_avatar_data_url(data.get("avatar_data_url"))
            if not ok_avatar:
                return Response({"detail": err_avatar}, status=status.HTTP_400_BAD_REQUEST)
            data["avatar_data_url"] = avatar_valide
        with transaction.atomic():
            serializer = UtilisateurSerializer(request.user, data=data, partial=True)
            serializer.is_valid(raise_exception=True)
            utilisateur = serializer.save()

            snap = EspaceSnapshot.objects.select_for_update().filter(id=1).first()
            snap_payload = dict(snap.payload) if snap and isinstance(snap.payload, dict) else {}
            if snap is not None:
                uid_str = str(utilisateur.id)
                email_norm = (utilisateur.email or "").strip().lower()
                modifie_snap = False

                def _maj_entree_snap(entree: dict) -> dict:
                    maj = dict(entree)
                    maj["name"] = (utilisateur.full_name or utilisateur.email or "").strip()
                    if utilisateur.username:
                        maj["username"] = utilisateur.username
                    maj["twoFactorEnabled"] = bool(utilisateur.two_factor_enabled)
                    if utilisateur.phone_e164:
                        maj["phoneE164"] = utilisateur.phone_e164
                    else:
                        maj.pop("phoneE164", None)
                    maj["phoneVerified"] = bool(utilisateur.phone_verified)
                    if utilisateur.avatar_data_url:
                        maj["avatarDataUrl"] = utilisateur.avatar_data_url
                    else:
                        maj.pop("avatarDataUrl", None)
                    if utilisateur.job_title:
                        maj["jobTitle"] = utilisateur.job_title
                    else:
                        maj.pop("jobTitle", None)
                    if utilisateur.bio:
                        maj["bio"] = utilisateur.bio
                    else:
                        maj.pop("bio", None)
                    return maj

                if isinstance(snap_payload.get("platformSuperusers"), list) or utilisateur.is_superuser:
                    su_list = list(snap_payload.get("platformSuperusers") or [])
                    su_trouve = False
                    for i_su, su in enumerate(su_list):
                        if isinstance(su, dict) and (
                            str(su.get("id") or "") == uid_str
                            or (email_norm and str(su.get("email") or "").strip().lower() == email_norm)
                        ):
                            su_list[i_su] = _maj_entree_snap(su)
                            su_trouve = True
                            modifie_snap = True
                    if utilisateur.is_superuser and not su_trouve:
                        su_list.append(construire_superuser_snapshot(utilisateur))
                        modifie_snap = True
                    if modifie_snap:
                        snap_payload["platformSuperusers"] = su_list

                if isinstance(snap_payload.get("unattachedUsers"), list):
                    uu_list = list(snap_payload["unattachedUsers"])
                    for i_uu, uu in enumerate(uu_list):
                        if isinstance(uu, dict) and (
                            str(uu.get("id") or "") == uid_str
                            or (email_norm and str(uu.get("email") or "").strip().lower() == email_norm)
                        ):
                            uu_list[i_uu] = _maj_entree_snap(uu)
                            modifie_snap = True
                    if modifie_snap:
                        snap_payload["unattachedUsers"] = uu_list

                if modifie_snap:
                    snap.payload = snap_payload
                    snap.save(update_fields=["payload", "updated_at"])

            appartenances = list(
                utilisateur.appartenances.select_related("entreprise").filter(is_active=True)
            )
            workspace = assurer_entreprises_utilisateur_dans_snapshot(utilisateur, appartenances)
            if workspace is not None and utilisateur.is_superuser:
                workspace = dict(workspace)
                workspace["platformSuperusers"] = [construire_superuser_snapshot(utilisateur)]
            elif workspace is None and utilisateur.is_superuser:
                workspace = construire_workspace_minimal_superuser(utilisateur, source=snap_payload)

        payload = dict(serializer.data)
        payload["avatarDataUrl"] = utilisateur.avatar_data_url
        payload["ok"] = True
        if workspace:
            payload["workspace"] = workspace
        return Response(payload)


def _verifier_limite_utilisateurs_entreprise(entreprise: Entreprise) -> None:
    abonnement = getattr(entreprise, "abonnement", None)
    if abonnement is not None:
        abonnement = synchroniser_expiration_abonnement(abonnement)
        statut = abonnement.status
        limits = (abonnement.plan.limits or {}) if abonnement.plan_id else {}
        if statut == "expire":
            raise DrfValidationError(
                {
                    "detail": "Votre essai gratuit est expiré. Passez à la Formule Pro PME ou au forfait Gratuit limité avant d'ajouter de nouveaux utilisateurs."
                }
            )
        max_users = limits.get("maxUsers")
        if max_users is not None:
            actifs = entreprise.membres.filter(is_active=True).count()
            if actifs >= int(max_users):
                raise DrfValidationError(
                    {
                        "detail": f"Votre forfait actuel limite ce dossier à {max_users} utilisateur(s) actif(s). Passez à la Formule Pro PME pour inviter votre équipe."
                    }
                )


class MembreEntrepriseViewSet(MixinIsolationEntreprise, viewsets.ModelViewSet):
    queryset = MembreEntreprise.objects.select_related("utilisateur")
    serializer_class = MembreEntrepriseSerializer
    permission_classes = [PeutGererEquipe]

    def get_queryset(self):
        return (
            super()
            .get_queryset()
            .filter(is_active=True)
            .order_by("joined_at", "id")
        )

    def perform_create(self, serializer):
        _verifier_limite_utilisateurs_entreprise(self.request.membre_entreprise.entreprise)
        serializer.save(entreprise=self.request.membre_entreprise.entreprise)

    def _synchroniser_snapshot(self):
        appartenances = list(
            self.request.user.appartenances.select_related("entreprise").filter(is_active=True)
        )
        assurer_entreprises_utilisateur_dans_snapshot(self.request.user, appartenances)

    def perform_update(self, serializer):
        membre = serializer.save()
        if not membre.is_active:
            membre.utilisateur.last_active_company = None
            membre.utilisateur.save(update_fields=["last_active_company"])
        self._synchroniser_snapshot()

    def perform_destroy(self, instance):
        utilisateur = instance.utilisateur
        instance.is_active = False
        instance.save(update_fields=["is_active"])
        if not utilisateur.appartenances.filter(is_active=True).exists():
            utilisateur.is_active = False
            utilisateur.save(update_fields=["is_active"])
        self._synchroniser_snapshot()


class AdminCreerMembreDirectView(APIView):
    """Création directe d'un membre d'équipe avec mot de passe initial sécurisé et option de changement obligatoire."""

    permission_classes = [PeutGererEquipe]

    @transaction.atomic
    def post(self, request):
        entreprise = request.membre_entreprise.entreprise
        _verifier_limite_utilisateurs_entreprise(entreprise)
        serializer = AdminCreerMembreDirectSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        email = data["email"]
        username = data.get("username") or ""
        temp_password = data["temporary_password"]
        must_change = bool(data.get("must_change_password", True))

        if Utilisateur.objects.filter(email__iexact=email).exists():
            return Response(
                {"detail": "Un compte ClairLivre existe déjà avec ce courriel. Utilisez l'invitation par code."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if username and Utilisateur.objects.filter(username__iexact=username).exists():
            return Response(
                {"detail": "Ce nom d'utilisateur est déjà utilisé."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        username_final = username or generer_username_depuis_email(Utilisateur, email)
        utilisateur = Utilisateur(
            email=email,
            username=username_final,
            full_name=data["full_name"],
            must_change_password=must_change,
            last_active_company=entreprise,
        )
        try:
            validate_password(temp_password, user=utilisateur)
        except DjangoValidationError as exc:
            return Response({"detail": " ".join(exc.messages)}, status=status.HTTP_400_BAD_REQUEST)

        maintenant = timezone.now()
        utilisateur.set_password(temp_password)
        utilisateur.password_updated_at = maintenant
        utilisateur.save()

        membre = MembreEntreprise.objects.create(
            utilisateur=utilisateur,
            entreprise=entreprise,
            role=data["role"],
            plan_tier=MembreEntreprise.Formule.PRO,
        )

        # Synchroniser vers le snapshot JSON principal si présent
        snap = EspaceSnapshot.objects.filter(id=1).first()
        payload_snap = None
        if snap and isinstance(snap.payload, dict):
            payload_snap = dict(snap.payload)
            companies = dict(payload_snap.get("companies") or {})
            comp = dict(companies.get(str(entreprise.id)) or {})
            if comp:
                users = list(comp.get("users") or [])
                users.append(
                    {
                        "id": str(utilisateur.id),
                        "name": utilisateur.full_name,
                        "email": utilisateur.email,
                        "username": utilisateur.username,
                        "role": membre.role,
                        "twoFactorEnabled": False,
                        "lastLoginAt": maintenant.isoformat(),
                        "isActive": True,
                        "hasUsablePassword": True,
                        "mustChangePassword": must_change,
                        "passwordUpdatedAt": maintenant.isoformat(),
                        "planTier": "pro",
                        "authProvider": "local",
                    }
                )
                comp["users"] = users
                companies[str(entreprise.id)] = comp
                payload_snap["companies"] = companies
                snap.payload = payload_snap
                snap.save(update_fields=["payload", "updated_at"])

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Utilisateur",
            entity_id=str(utilisateur.id),
            entity_label=utilisateur.full_name,
            after_summary=f"Création directe ({membre.role}) avec mot de passe initial{' (renouvellement requis)' if must_change else ''}",
        )
        return Response(
            {
                "ok": True,
                "membre": MembreEntrepriseSerializer(membre).data,
                "mustChangePassword": must_change,
                **({"workspace": payload_snap} if payload_snap else {}),
            },
            status=status.HTTP_201_CREATED,
        )


class AdminReinitialiserMotDePasseMembreView(APIView):
    """Permet à un Propriétaire ou Administrateur de réinitialiser le mot de passe d'un membre de son entreprise."""

    permission_classes = [PeutGererEquipe]

    def post(self, request, membre_id: str):
        entreprise = request.membre_entreprise.entreprise
        acteur = request.user
        role_acteur = request.membre_entreprise.role

        membre, err_msg, err_status = resoudre_membre_entreprise_par_identifiant(entreprise, membre_id)
        if err_msg or membre is None:
            return Response(
                {"ok": False, "detail": err_msg or "Membre introuvable dans cette entreprise."},
                status=err_status,
            )

        cible = membre.utilisateur
        if cible.is_superuser and not acteur.is_superuser:
            return Response(
                {"detail": "Seul un superutilisateur plateforme peut modifier les identifiants d'un superutilisateur."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if membre.role == MembreEntreprise.Role.PROPRIETAIRE and role_acteur != MembreEntreprise.Role.PROPRIETAIRE and not acteur.is_superuser:
            return Response(
                {"detail": "Seul le propriétaire du dossier peut réinitialiser le mot de passe du propriétaire."},
                status=status.HTTP_403_FORBIDDEN,
            )

        serializer = AdminReinitialiserMotDePasseMembreSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        mode = data["mode"]

        if mode == "send_reset":
            try:
                defi = creer_et_envoyer_defi_reinitialisation(
                    utilisateur=cible,
                    channel=data.get("channel") or "auto",
                    request_ip=extraire_ip_cliente(request),
                    language=resoudre_langue_requete(request, utilisateur=cible, entreprise=entreprise),
                )
            except ErreurLimiteDebit as exc:
                return Response(
                    {"detail": str(exc), "retry_after_seconds": exc.retry_after_seconds},
                    status=status.HTTP_429_TOO_MANY_REQUESTS,
                )
            except Exception:
                return Response(
                    {"detail": "Impossible d'envoyer le code de réinitialisation à ce membre."},
                    status=status.HTTP_502_BAD_GATEWAY,
                )
            JournalAudit.enregistrer_scelle(
                entreprise=entreprise,
                user_id=str(acteur.id),
                user_name=acteur.full_name or acteur.email,
                user_role=role_acteur,
                action=JournalAudit.Action.MODIFICATION,
                entity_type="Sécurité utilisateur",
                entity_id=str(cible.id),
                entity_label=cible.full_name,
                after_summary=f"Code de réinitialisation envoyé par administrateur ({defi.channel})",
            )
            return Response(
                {
                    "ok": True,
                    "mode": "send_reset",
                    "channel": defi.channel,
                    "resolvedUserId": str(cible.id),
                    "message": f"Un code de réinitialisation a été envoyé à {cible.full_name}.",
                }
            )

        temp_password = data["temporary_password"]
        must_change = bool(data.get("must_change_password", True))
        revoke_sessions = bool(data.get("revoke_sessions", True))
        try:
            validate_password(temp_password, user=cible)
        except DjangoValidationError as exc:
            return Response({"detail": " ".join(exc.messages)}, status=status.HTTP_400_BAD_REQUEST)

        maintenant = timezone.now()
        with transaction.atomic():
            cible.set_password(temp_password)
            cible.password_updated_at = maintenant
            cible.must_change_password = must_change
            cible.credential_version = int(getattr(cible, "credential_version", 0) or 0) + 1
            cible.save(
                update_fields=["password", "password_updated_at", "must_change_password", "credential_version"]
            )
            if revoke_sessions:
                revoquer_jetons_utilisateur(cible)
            payload_snap = synchroniser_champs_mdp_snapshot(cible)
            JournalAudit.enregistrer_scelle(
                entreprise=entreprise,
                user_id=str(acteur.id),
                user_name=acteur.full_name or acteur.email,
                user_role=role_acteur,
                action=JournalAudit.Action.MODIFICATION,
                entity_type="Sécurité utilisateur",
                entity_id=str(cible.id),
                entity_label=cible.full_name,
                after_summary=f"Mot de passe temporaire défini par administrateur{' (renouvellement imposé)' if must_change else ''}",
            )
        return Response(
            {
                "ok": True,
                "mode": "temp_password",
                "resolvedUserId": str(cible.id),
                "mustChangePassword": must_change,
                "passwordUpdatedAt": maintenant.isoformat(),
                **({"workspace": payload_snap} if payload_snap else {}),
                "message": f"Mot de passe temporaire enregistré pour {cible.full_name}.",
            }
        )


class InvitationViewSet(MixinIsolationEntreprise, viewsets.ModelViewSet):
    queryset = InvitationUtilisateur.objects.all()
    serializer_class = InvitationSerializer
    permission_classes = [PeutGererEquipe]

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        inv, email_envoye = self._creer_invitation_atomique(serializer)
        out = dict(self.get_serializer(inv).data)
        out["ok"] = True
        out["invitation"] = formater_invitation_sql(inv)
        out["emailSent"] = email_envoye
        headers = self.get_success_headers(out)
        return Response(out, status=status.HTTP_201_CREATED, headers=headers)

    @transaction.atomic
    def _creer_invitation_atomique(self, serializer) -> tuple[InvitationUtilisateur, bool]:
        entreprise = self.request.membre_entreprise.entreprise
        _verifier_limite_utilisateurs_entreprise(entreprise)
        email_norm = (serializer.validated_data.get("email") or "").strip().lower()
        if not email_norm:
            raise DrfValidationError({"email": "L'adresse courriel est obligatoire."})
        if MembreEntreprise.objects.filter(
            entreprise=entreprise, utilisateur__email__iexact=email_norm, is_active=True
        ).exists():
            raise DrfValidationError(
                {"email": f"Un membre actif utilise déjà le courriel {email_norm} sur ce dossier."}
            )
        en_attente_existante = InvitationUtilisateur.objects.filter(
            entreprise=entreprise,
            email__iexact=email_norm,
            status=InvitationUtilisateur.Statut.EN_ATTENTE,
        )
        if any(not existing.est_expiree() for existing in en_attente_existante):
            raise DrfValidationError(
                {"email": f"Une invitation en attente existe déjà pour {email_norm}."}
            )

        nom_dest = (serializer.validated_data.get("recipient_name") or "").strip() or construire_nom_defaut_invitation(
            None, email_norm
        )
        code_fourni = (serializer.validated_data.get("code") or "").strip().upper()
        if not code_fourni or InvitationUtilisateur.objects.filter(code__iexact=code_fourni).exists():
            code_fourni = InvitationUtilisateur.generer_code()
        expires_at = serializer.validated_data.get("expires_at") or (timezone.now() + timedelta(days=30))
        if timezone.is_naive(expires_at):
            expires_at = timezone.make_aware(expires_at, timezone.get_current_timezone())

        inv = serializer.save(
            entreprise=entreprise,
            code=code_fourni,
            email=email_norm,
            recipient_name=nom_dest,
            invited_by_name=self.request.user.full_name or self.request.user.email,
            expires_at=expires_at,
            status=InvitationUtilisateur.Statut.EN_ATTENTE,
        )
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(self.request.user.id),
            user_name=self.request.user.full_name or self.request.user.email,
            user_role=self.request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Invitation collaborateur",
            entity_id=str(inv.id),
            entity_label=inv.code,
            after_summary=f"{inv.recipient_name} ({inv.email}) · Rôle : {inv.role}",
        )
        if settings.DEBUG:
            logger.debug(
                "[Invitation] CREATED id=%s code=%s email=%s role=%s company=%s expires_at=%s",
                inv.id,
                inv.code,
                inv.email,
                inv.role,
                entreprise.name,
                inv.expires_at.isoformat(),
            )
        synchroniser_invitation_vers_snapshot(inv)
        langue = resoudre_langue_requete(self.request, entreprise=entreprise)
        email_envoye = envoyer_email_invitation(inv, language=langue)
        return inv, email_envoye

    @action(detail=True, methods=["post"])
    def revoquer(self, request, pk=None):
        inv = self.get_object()
        if inv.status == InvitationUtilisateur.Statut.EN_ATTENTE:
            inv.status = InvitationUtilisateur.Statut.REVOQUEE
            inv.save(update_fields=["status"])
            JournalAudit.enregistrer_scelle(
                entreprise=inv.entreprise,
                user_id=str(request.user.id),
                user_name=request.user.full_name or request.user.email,
                user_role=request.membre_entreprise.role,
                action=JournalAudit.Action.MODIFICATION,
                entity_type="Invitation collaborateur",
                entity_id=str(inv.id),
                entity_label=inv.code,
                after_summary=f"Invitation révoquée pour {inv.email}",
            )
            if settings.DEBUG:
                logger.debug("[Invitation] REVOKED id=%s code=%s email=%s", inv.id, inv.code, inv.email)
            synchroniser_invitation_vers_snapshot(inv)
        out = dict(InvitationSerializer(inv).data)
        out["ok"] = True
        out["invitation"] = formater_invitation_sql(inv)
        return Response(out)

    @action(detail=False, methods=["post"], url_path="lot")
    def lot(self, request):
        entreprise = request.membre_entreprise.entreprise
        body = request.data if isinstance(request.data, dict) else {}
        items = body.get("items") or []
        if not isinstance(items, list) or len(items) == 0:
            raise DrfValidationError({"items": "Aucun destinataire fourni."})
        if len(items) > 200:
            raise DrfValidationError({"items": "Maximum 200 invitations par lot."})

        default_role = str(body.get("defaultRole") or body.get("default_role") or MembreEntreprise.Role.EMPLOYE).strip()
        roles_valides = {c[0] for c in MembreEntreprise.Role.choices}
        if default_role not in roles_valides:
            raise DrfValidationError({"defaultRole": "Rôle par défaut invalide."})

        try:
            jours = max(1, min(90, int(body.get("expiresInDays") or 30)))
        except (TypeError, ValueError):
            jours = 30

        actifs_count = entreprise.membres.filter(is_active=True).count()
        max_users = None
        sub = getattr(entreprise, "abonnement", None)
        if sub and getattr(sub, "plan", None) and isinstance(sub.plan.limits, dict):
            max_users = sub.plan.limits.get("maxUsers")

        membres_emails = {
            (m.utilisateur.email or "").strip().lower()
            for m in entreprise.membres.filter(is_active=True).select_related("utilisateur")
        }
        attente_emails = {
            (i.email or "").strip().lower()
            for i in InvitationUtilisateur.objects.filter(
                entreprise=entreprise, status=InvitationUtilisateur.Statut.EN_ATTENTE
            )
            if not i.est_expiree()
        }

        created_invs = []
        rejected = []
        vus = set()
        now = timezone.now()
        expires_at = now + timedelta(days=jours)
        langue = resoudre_langue_requete(request, entreprise=entreprise)

        with transaction.atomic():
            for raw in items:
                if not isinstance(raw, dict):
                    continue
                email_norm = str(raw.get("email") or "").strip().lower()
                try:
                    validate_email(email_norm)
                except (DjangoValidationError, TypeError):
                    rejected.append({"email": email_norm or "—", "reason": "Adresse e-mail invalide."})
                    continue
                if email_norm in vus:
                    rejected.append({"email": email_norm, "reason": "Doublon dans la liste."})
                    continue
                vus.add(email_norm)
                if email_norm in membres_emails:
                    rejected.append({"email": email_norm, "reason": "Déjà membre actif de cette entreprise."})
                    continue
                if email_norm in attente_emails:
                    rejected.append({"email": email_norm, "reason": "Une invitation en attente existe déjà."})
                    continue
                if max_users is not None and actifs_count + len(created_invs) >= max_users:
                    rejected.append(
                        {"email": email_norm, "reason": f"Quota utilisateurs atteint ({max_users} max)."}
                    )
                    continue
                role = str(raw.get("role") or default_role).strip()
                if role not in roles_valides:
                    rejected.append({"email": email_norm, "reason": f"Rôle invalide ({role})."})
                    continue

                nom_dest = (
                    str(raw.get("recipientName") or raw.get("recipient_name") or "").strip()
                    or construire_nom_defaut_invitation(None, email_norm)
                )
                code = InvitationUtilisateur.generer_code()
                while InvitationUtilisateur.objects.filter(code__iexact=code).exists():
                    code = InvitationUtilisateur.generer_code()

                inv = InvitationUtilisateur.objects.create(
                    entreprise=entreprise,
                    code=code,
                    email=email_norm,
                    recipient_name=nom_dest,
                    role=role,
                    invited_by_name=request.user.full_name or request.user.email,
                    expires_at=expires_at,
                    status=InvitationUtilisateur.Statut.EN_ATTENTE,
                )
                synchroniser_invitation_vers_snapshot(inv)
                envoyer_email_invitation(inv, language=langue)
                created_invs.append(inv)
                attente_emails.add(email_norm)

            if created_invs:
                JournalAudit.enregistrer_scelle(
                    entreprise=entreprise,
                    user_id=str(request.user.id),
                    user_name=request.user.full_name or request.user.email,
                    user_role=request.membre_entreprise.role,
                    action=JournalAudit.Action.CREATION,
                    entity_type="Invitation collaborateur (lot)",
                    entity_id=str(created_invs[0].id),
                    entity_label=f"{len(created_invs)} invitation(s)",
                    after_summary=f"{len(created_invs)} invitation(s) émise(s) · Rôle : {default_role}",
                )

        created_data = [
            {
                **formater_invitation_sql(i),
                "activationUrl": f"/?invitation={i.code}#acces-espace",
            }
            for i in created_invs
        ]
        status_code = status.HTTP_201_CREATED if created_invs else status.HTTP_400_BAD_REQUEST
        return Response(
            {
                "ok": bool(created_invs),
                "created": created_data,
                "rejected": rejected,
                "summary": {
                    "total": len(items),
                    "createdCount": len(created_invs),
                    "rejectedCount": len(rejected),
                },
                **({} if created_invs else {"error": (rejected[0]["reason"] if rejected else "Aucune invitation créée.")}),
            },
            status=status_code,
        )

    @action(detail=True, methods=["post"], url_path="renvoyer")
    def renvoyer(self, request, pk=None):
        inv = self.get_object()
        if inv.status != InvitationUtilisateur.Statut.EN_ATTENTE:
            return Response(
                {"ok": False, "detail": "Seules les invitations en attente ou expirées peuvent être renvoyées."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        inv.expires_at = timezone.now() + timedelta(days=30)
        inv.save(update_fields=["expires_at"])
        JournalAudit.enregistrer_scelle(
            entreprise=inv.entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Invitation collaborateur",
            entity_id=str(inv.id),
            entity_label=inv.code,
            after_summary=f"Invitation renvoyée à {inv.email}",
        )
        synchroniser_invitation_vers_snapshot(inv)
        langue = resoudre_langue_requete(request, entreprise=inv.entreprise)
        email_envoye = envoyer_email_invitation(inv, language=langue)
        payload_inv = formater_invitation_sql(inv)
        payload_inv["activationUrl"] = f"/?invitation={inv.code}#acces-espace"
        return Response(
            {
                "ok": True,
                "invitation": payload_inv,
                "activationUrl": payload_inv["activationUrl"],
                "emailSent": email_envoye,
            }
        )

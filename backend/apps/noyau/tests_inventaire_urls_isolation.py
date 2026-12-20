"""Audit automatisé d'inventaire d'URLs et garde-fous d'isolation multi-tenant.

Ce module parcourt dynamiquement TOUTES les routes déclarées dans ``config.urls``
(y compris les routes générées par les ``DefaultRouter`` DRF) afin d'échouer
immédiatement si une nouvelle route API est ajoutée sans protection explicite
d'isolation des tenants (``EstMembreEntreprise`` + ``MixinIsolationEntreprise``),
d'administration plateforme, ou d'exception explicitement revue et documentée.

Exécution :
    python manage.py test apps.noyau.tests_inventaire_urls_isolation
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Iterable

from django.test import SimpleTestCase
from django.urls import URLPattern, URLResolver, get_resolver
from rest_framework import exceptions, permissions, viewsets
from rest_framework.generics import GenericAPIView
from rest_framework.test import APIClient, APIRequestFactory, APITestCase

from apps.noyau.isolation import MixinIsolationEntreprise
from apps.noyau.models import Entreprise, EspaceSnapshot
from apps.noyau.permissions import (
    EstMembreEntreprise,
    EstStaffPlateforme,
    EstSuperutilisateurPlateforme,
)
from apps.utilisateurs.models import MembreEntreprise, Utilisateur


@dataclass(frozen=True)
class RouteInventoriee:
    motif: str
    nom: str | None
    callback: object
    cls_vue: type | None
    est_drf: bool


# Routes techniques / documentation exclues de l'inventaire métier.
NOMS_ROUTES_EXCLUES = frozenset(
    {
        "schema-openapi",
        "swagger-ui",
        "api-root",
    }
)

# 1) Routes volontairement publiques (AllowAny ou vue Django simple sans données tenant).
#    Toute nouvelle route publique NON listée ici fait échouer la suite de tests.
ALLOWLIST_ROUTES_PUBLIQUES = frozenset(
    {
        # Santé et recherche catalogue externe (aucune donnée d'entreprise)
        "api/v1/sante/",
        "api/products/search",
        "api/products/barcode/(?P<code>[^/]+)",
        "api/v1/geo-defaults/",
        "api/v1/noyau/geo-defaults/",
        "api/v1/contact/demandes/",
        "api/v1/noyau/contact/demandes/",
        "api/v1/noyau/plateforme/",  # GET vitrine publique ; écritures vérifiées superuser
        "api/v1/noyau/annonces-actives/",
        "api/v1/assistant/plateforme/",
        # Authentification, inscription, OTP, OAuth et réinitialisation de mot de passe
        "api/v1/auth/connexion/",
        "api/v1/auth/connexion-rapide/",
        "api/v1/auth/telephone/connexion/",
        "api/v1/auth/telephone/verifier-otp/",
        "api/v1/auth/telephone/renvoyer-otp/",
        "api/v1/auth/deconnexion/",
        "api/v1/auth/inscription/",
        "api/v1/auth/email/verifier/",
        "api/v1/auth/email/renvoyer/",
        "api/v1/auth/invitation/",
        "api/v1/auth/invitation/verifier/",
        "api/v1/auth/accepter-invitation/",
        "api/v1/auth/google/",
        "api/v1/auth/google/login/",
        "api/v1/auth/google/callback/",
        "api/v1/auth/mot-de-passe/oublie/",
        "api/v1/auth/mot-de-passe/oublie/renvoyer/",
        "api/v1/auth/mot-de-passe/reinitialiser/",
        "api/v1/auth/jeton/rafraichir/",
        # Catalogue public des forfaits et webhooks signés d'abonnements
        "api/v1/abonnements/plans/",
        "api/v1/abonnements/devis/",
        "api/v1/abonnements/paiements/webhook/",
        "api/v1/abonnements/paiements/webhook/stripe/",
        "api/v1/abonnements/paiements/webhook/paypal/",
        # Portail public des dons à la plateforme et webhooks signés
        "api/v1/plateforme/dons/",
        "api/v1/plateforme/dons/passerelles/",
        "api/v1/plateforme/dons/webhook/stripe/",
        "api/v1/plateforme/dons/webhook/paypal/",
        "api/v1/plateforme/dons/<str:tx_ref>/",
        "api/v1/plateforme/dons/<str:tx_ref>/session-en-ligne/",
        "api/v1/plateforme/dons/<str:tx_ref>/paypal/capturer/",
        "api/v1/noyau/plateforme/dons/",
        "api/v1/noyau/plateforme/dons/passerelles/",
        "api/v1/noyau/plateforme/dons/webhook/stripe/",
        "api/v1/noyau/plateforme/dons/webhook/paypal/",
        "api/v1/noyau/plateforme/dons/<str:tx_ref>/",
        "api/v1/noyau/plateforme/dons/<str:tx_ref>/session-en-ligne/",
        "api/v1/noyau/plateforme/dons/<str:tx_ref>/paypal/capturer/",
        # Portail public de paiement de factures (jeton UUID partageable) + webhooks signés
        "api/v1/ventes/portail/webhook/stripe/<uuid:company_id>/",
        "api/v1/ventes/portail/webhook/paypal/<uuid:company_id>/",
        "api/v1/ventes/portail/<uuid:share_token>/",
        "api/v1/ventes/portail/<uuid:share_token>/session-en-ligne/",
        "api/v1/ventes/portail/<uuid:share_token>/paypal/capturer/",
        # Snapshot : GET renvoie 401 si anonyme, PUT/PATCH exigent IsAuthenticated et filtrent par tenant
        "api/v1/noyau/espace/",
    }
)

# 2) Routes authentifiées (IsAuthenticated) dont le périmètre n'est pas un ViewSet
#    d'une seule entreprise (profil utilisateur, changement de tenant, abonnements
#    accessibles pour renouvellement quand le tenant est expiré, etc.).
#    Toute nouvelle route IsAuthenticated sans EstMembreEntreprise DOIT être
#    explicitement justifiée ici après revue de sécurité.
ALLOWLIST_AUTH_UTILISATEUR = frozenset(
    {
        # Profil personnel & gestion des invitations reçues par l'utilisateur
        "api/v1/auth/profil/",
        "api/v1/auth/profil/telephone/demander-otp/",
        "api/v1/auth/profil/telephone/verifier-otp/",
        "api/v1/auth/mot-de-passe/",
        "api/v1/auth/mes-invitations/",
        "api/v1/auth/mes-invitations/<str:identifiant>/repondre/",
        # Sélection / changement de tenant actif & notifications personnelles
        "api/v1/noyau/entreprise-active/",
        "api/v1/noyau/notifications/",
        "api/v1/noyau/notifications/lues/",
        # Réinitialisation globale réservée au super-administrateur (contrôle dans la vue)
        "api/v1/noyau/espace/reinitialiser/",
        # Assistant IA (vérifie l'appartenance au tenant explicitement dans la vue)
        "api/v1/assistant/question/",
        # Abonnements & régularisation de paiement (accessibles même si le dossier est expiré/bloqué,
        # chaque vue résout et vérifie l'appartenance via _resoudre_entreprise_et_membre)
        "api/v1/abonnements/changer/",
        "api/v1/abonnements/annuler-changement/",
        "api/v1/abonnements/annuler-renouvellement/",
        "api/v1/abonnements/initier-paiement/",
        "api/v1/abonnements/paiements/session-en-ligne/",
        "api/v1/abonnements/paiements/paypal/capturer/",
        "api/v1/abonnements/paiements/soumettre-preuve/",
        "api/v1/abonnements/paiements/confirmer-dev/",
    }
)

# 3) ViewSets / GenericAPIView adossés à un modèle qui isolent manuellement au lieu
#    d'hériter de MixinIsolationEntreprise (liste maintenue la plus courte possible).
ALLOWLIST_VIEWSETS_SANS_MIXIN = {
    # Filtre via la table de liaison membres__utilisateur=request.user ; action create ouverte aux auth.
    "EntrepriseViewSet",
}

# 4) Vues autorisées à surcharger get_permissions() après audit explicite.
ALLOWLIST_GET_PERMISSIONS_OVERRIDE = {
    "DemandeContactView",
    "PlateformeConfigView",
    "EspaceSnapshotView",
    "EntrepriseViewSet",
}


def _normaliser_motif(motif: str) -> str:
    """Nettoie les ancres regex/DRF pour comparer proprement les motifs d'URL."""
    propre = motif.lstrip("^").replace("/^", "/").rstrip("$")
    if propre.endswith("(?P<format>[a-z0-9]+)/?"):
        return ""
    propre = propre.replace("\\.(?P<format>[a-z0-9]+)/?", "")
    propre = propre.replace("/?", "/")
    propre = re.sub(r"\(\?P<pk>[^)]+\)", "<pk>", propre)
    return propre.lstrip("/")


def _parcourir_patterns(
    patterns: Iterable,
    prefixe: str = "",
) -> list[RouteInventoriee]:
    """Parcourt récursivement toutes les routes déclarées dans config.urls."""
    routes: list[RouteInventoriee] = []
    for entry in patterns:
        if isinstance(entry, URLResolver):
            nouveau_prefixe = f"{prefixe}{entry.pattern}"
            routes.extend(_parcourir_patterns(entry.url_patterns, nouveau_prefixe))
            continue
        if not isinstance(entry, URLPattern):
            continue

        brut = f"{prefixe}{entry.pattern}"
        motif = _normaliser_motif(brut)
        if not motif or not motif.startswith("api/"):
            continue
        if entry.name in NOMS_ROUTES_EXCLUES or "(?P<format>" in brut:
            continue

        cb = entry.callback
        cls_vue = getattr(cb, "cls", None) or getattr(cb, "view_class", None)
        est_drf = cls_vue is not None
        routes.append(
            RouteInventoriee(
                motif=motif,
                nom=entry.name,
                callback=cb,
                cls_vue=cls_vue,
                est_drf=est_drf,
            )
        )
    return routes


def _contient_permission(perms: Iterable, classe_cible: type) -> bool:
    return any(isinstance(cls, type) and issubclass(cls, classe_cible) for cls in (perms or ()))


class InventaireUrlsIsolationTests(SimpleTestCase):
    """Vérifie statiquement 100 % des routes /api/* déclarées dans le projet."""

    def setUp(self):
        self.routes = _parcourir_patterns(get_resolver().url_patterns)

    def test_inventaire_non_vide(self):
        self.assertGreater(len(self.routes), 50, "Le scanner d'URLs doit détecter les routes /api/*.")

    def test_chaque_route_api_a_une_protection_explicite_et_auditee(self):
        erreurs: list[str] = []

        for route in self.routes:
            motif = route.motif
            cls_vue = route.cls_vue

            # Les vues Django non-DRF (ex: @require_GET) doivent être explicitement allowlistées.
            if not route.est_drf:
                if motif not in ALLOWLIST_ROUTES_PUBLIQUES:
                    erreurs.append(
                        f"Route non-DRF non classée : {motif} (callback={route.callback!r}). "
                        "Ajoutez-la à une vue DRF protégée par EstMembreEntreprise ou documentez-la "
                        "dans ALLOWLIST_ROUTES_PUBLIQUES."
                    )
                continue

            perms = getattr(cls_vue, "permission_classes", ()) or ()
            est_membre = _contient_permission(perms, EstMembreEntreprise)
            est_plateforme = _contient_permission(perms, EstStaffPlateforme) or _contient_permission(
                perms, EstSuperutilisateurPlateforme
            )
            est_allow_any = _contient_permission(perms, permissions.AllowAny)
            est_is_auth = _contient_permission(perms, permissions.IsAuthenticated)

            # Interdit de mélanger AllowAny et EstMembreEntreprise sur la même vue.
            if est_membre and est_allow_any:
                erreurs.append(
                    f"Contradiction de permissions sur {motif} ({cls_vue.__name__}) : "
                    "AllowAny ne doit jamais coexister avec EstMembreEntreprise."
                )
                continue

            # Vérifie que get_permissions() n'est pas surchargé silencieusement.
            if "get_permissions" in cls_vue.__dict__ and cls_vue.__name__ not in ALLOWLIST_GET_PERMISSIONS_OVERRIDE:
                erreurs.append(
                    f"Surcharge non auditée de get_permissions() sur {motif} ({cls_vue.__name__}). "
                    "Ajoutez-la à ALLOWLIST_GET_PERMISSIONS_OVERRIDE après vérification."
                )

            if est_membre:
                # Tout ViewSet / GenericAPIView adossé à un modèle doit hériter du Mixin obligatoire.
                est_vue_modele = issubclass(
                    cls_vue, (viewsets.ModelViewSet, viewsets.ReadOnlyModelViewSet, GenericAPIView)
                )
                if (
                    est_vue_modele
                    and not issubclass(cls_vue, MixinIsolationEntreprise)
                    and cls_vue.__name__ not in ALLOWLIST_VIEWSETS_SANS_MIXIN
                ):
                    erreurs.append(
                        f"ViewSet métier sans MixinIsolationEntreprise : {motif} ({cls_vue.__name__}). "
                        "Faites-la hériter de BaseEntrepriseViewSet ou MixinIsolationEntreprise."
                    )
                continue

            if est_plateforme:
                continue

            if motif in ALLOWLIST_ROUTES_PUBLIQUES:
                continue

            if est_is_auth and motif in ALLOWLIST_AUTH_UTILISATEUR:
                continue

            if not perms:
                erreurs.append(
                    f"Route API sans permission_classes explicite : {motif} ({cls_vue.__name__})."
                )
            elif est_allow_any:
                erreurs.append(
                    f"Nouvelle route publique (AllowAny) non auditée : {motif} ({cls_vue.__name__}). "
                    "Remplacez par EstMembreEntreprise ou documentez-la dans ALLOWLIST_ROUTES_PUBLIQUES."
                )
            else:
                erreurs.append(
                    f"Route API sans protection tenant (EstMembreEntreprise) ni revue explicite : "
                    f"{motif} ({cls_vue.__name__}, perms={[p.__name__ for p in perms]})."
                )

        if erreurs:
            self.fail(
                "Des routes API échappent aux garde-fous d'isolation multi-tenant :\n- "
                + "\n- ".join(sorted(set(erreurs)))
            )

    def test_allowlists_ne_contiennent_pas_de_routes_obsoletes(self):
        motifs_actuels = {r.motif for r in self.routes}
        obsoletes_pub = sorted(ALLOWLIST_ROUTES_PUBLIQUES - motifs_actuels)
        obsoletes_auth = sorted(ALLOWLIST_AUTH_UTILISATEUR - motifs_actuels)
        self.assertEqual(
            obsoletes_pub,
            [],
            f"Routes publiques obsolètes à retirer de ALLOWLIST_ROUTES_PUBLIQUES : {obsoletes_pub}",
        )
        self.assertEqual(
            obsoletes_auth,
            [],
            f"Routes authentifiées obsolètes à retirer de ALLOWLIST_AUTH_UTILISATEUR : {obsoletes_auth}",
        )


class IsolationDynamiqueRoutesTests(APITestCase):
    """Vérifie en conditions réelles le blocage anonyme et cross-tenant sur les routes statiques."""

    def setUp(self):
        self.ent_a = Entreprise.objects.create(name="Scanner Tenant A", primary_currency="USD")
        self.ent_b = Entreprise.objects.create(name="Scanner Tenant B", primary_currency="USD")
        self.user_a = Utilisateur.objects.create_user(
            email="scanner.a@audit.test",
            full_name="Scanner A",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.user_a,
            entreprise=self.ent_a,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )

    def _routes_tenant_sans_parametres(self) -> list[str]:
        vues_vues: set[str] = set()
        for route in _parcourir_patterns(get_resolver().url_patterns):
            if not route.est_drf or route.cls_vue is None:
                continue
            if "<" in route.motif or "(" in route.motif:
                continue
            perms = getattr(route.cls_vue, "permission_classes", ()) or ()
            if _contient_permission(perms, EstMembreEntreprise):
                vues_vues.add("/" + route.motif)
        return sorted(vues_vues)

    def test_routes_tenant_refusent_anonyme_et_tenant_etranger(self):
        client_anon = APIClient()
        client_a = APIClient()
        client_a.force_authenticate(user=self.user_a)
        client_a.credentials(HTTP_X_COMPANY_ID=str(self.ent_b.id))

        routes = self._routes_tenant_sans_parametres()
        self.assertGreater(len(routes), 15)

        for url in routes:
            res_anon = client_anon.get(url)
            self.assertIn(
                res_anon.status_code,
                (401, 403, 405),
                f"GET anonyme sur {url} a renvoyé HTTP {res_anon.status_code}",
            )

            res_cross = client_a.get(url)
            self.assertIn(
                res_cross.status_code,
                (403, 404, 405),
                f"GET cross-tenant (X-Company-Id=B) sur {url} a renvoyé HTTP {res_cross.status_code}",
            )

    def test_reinitialiser_espace_est_reserve_au_superadministrateur(self):
        snapshot = EspaceSnapshot.objects.create(
            id=1,
            payload={"companies": {"sentinel": {"settings": {"name": "à préserver"}}}},
        )
        client = APIClient()
        client.force_authenticate(user=self.user_a)

        response = client.post("/api/v1/noyau/espace/reinitialiser/", {}, format="json")

        self.assertEqual(response.status_code, 403)
        snapshot.refresh_from_db()
        self.assertEqual(
            snapshot.payload,
            {"companies": {"sentinel": {"settings": {"name": "à préserver"}}}},
        )

    def test_mixin_isolation_entreprise_est_fail_closed(self):
        """Même si une future vue oublie EstMembreEntreprise, le mixin refuse l'accès."""

        class VueMalConfiguree(MixinIsolationEntreprise, viewsets.ReadOnlyModelViewSet):
            permission_classes = [permissions.AllowAny]
            queryset = Entreprise.objects.all()

        factory = APIRequestFactory()
        request = factory.get("/")
        request.user = self.user_a
        vue = VueMalConfiguree()
        vue.request = request
        vue.format_kwarg = None

        with self.assertRaises(exceptions.PermissionDenied):
            vue.get_queryset()

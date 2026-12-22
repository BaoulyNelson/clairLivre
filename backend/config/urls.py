"""Routage racine de l'API ClairLivre (/api/v1/) et service PWA optionnel (PythonAnywhere)."""
import mimetypes
from pathlib import Path
from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.http import FileResponse, Http404, HttpResponse, JsonResponse
from django.middleware.csrf import get_token
from django.urls import include, path, re_path
from django.views.decorators.cache import never_cache
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView
from apps.noyau.views import DemandeContactView, GeoDefaultsView
from apps.noyau.views_legales import PolitiqueConfidentialiteView
from apps.noyau.views_public import (
    PageBlogView,
    PageFonctionnalitesView,
    PageGuidesView,
    PageMentionsLegalesView,
    PageTarifsView,
)
from apps.noyau.views_pwa import servir_icone_pwa, servir_logo_plateforme, servir_manifest_pwa
from apps.noyau.views_assistant import AssistantComptableView, AssistantPlateformePubliqueView
from apps.noyau.telemetry_summary import telemetry_summary
from apps.noyau.views_dons import (
    DonPlateformeCapturerPayPalView,
    DonPlateformeCreerView,
    DonPlateformePasserellesView,
    DonPlateformeSessionEnLigneView,
    DonPlateformeStatutView,
    WebhookPayPalDonsView,
    WebhookStripeDonsView,
)
from apps.ventes.views_recherche_en_ligne import (
    rechercher_produit_par_code_barres_en_ligne,
    rechercher_produits_en_ligne,
)


admin.site.site_header = "ClairLivre — Administration"
admin.site.site_title = "ClairLivre Admin"
admin.site.index_title = "Administration générale de la plateforme"

_FICHIERS_RACINE_PWA = {
    "manifest.webmanifest": ("application/manifest+json; charset=utf-8", "no-cache"),
    "site.webmanifest": ("application/manifest+json; charset=utf-8", "no-cache"),
    "sw.js": ("application/javascript; charset=utf-8", "no-cache, no-store, must-revalidate"),
    "registerSW.js": ("application/javascript; charset=utf-8", "no-cache, no-store, must-revalidate"),
    "offline.html": ("text/html; charset=utf-8", "no-cache"),
    "favicon.ico": ("image/x-icon", "public, max-age=86400"),
    "favicon.svg": ("image/svg+xml", "public, max-age=86400"),
    "favicon-16x16.png": ("image/png", "public, max-age=86400"),
    "favicon-32x32.png": ("image/png", "public, max-age=86400"),
    "apple-touch-icon.png": ("image/png", "public, max-age=86400"),
    "pwa-192x192.png": ("image/png", "public, max-age=86400"),
    "pwa-512x512.png": ("image/png", "public, max-age=86400"),
    "pwa-maskable-192x192.png": ("image/png", "public, max-age=86400"),
    "pwa-maskable-512x512.png": ("image/png", "public, max-age=86400"),
    "og-cover.jpg": ("image/jpeg", "public, max-age=86400"),
    "og-cover.png": ("image/png", "public, max-age=86400"),
    "carte-en-ligne.svg": ("image/svg+xml", "public, max-age=86400"),
    "visa.svg": ("image/svg+xml", "public, max-age=86400"),
    "mastercard.svg": ("image/svg+xml", "public, max-age=86400"),
    "amex.svg": ("image/svg+xml", "public, max-age=86400"),
    "paypal.svg": ("image/svg+xml", "public, max-age=86400"),
    "apple-pay.svg": ("image/svg+xml", "public, max-age=86400"),
    "google-pay.svg": ("image/svg+xml", "public, max-age=86400"),
    "moncash.svg": ("image/svg+xml", "public, max-age=86400"),
    "natcash.svg": ("image/svg+xml", "public, max-age=86400"),
    "sogebank-gds.svg": ("image/svg+xml", "public, max-age=86400"),
    "sogebank-usd.svg": ("image/svg+xml", "public, max-age=86400"),
    "unibank-gds.svg": ("image/svg+xml", "public, max-age=86400"),
    "unibank-usd.svg": ("image/svg+xml", "public, max-age=86400"),
    "zelle-usd.svg": ("image/svg+xml", "public, max-age=86400"),
    "robots.txt": ("text/plain; charset=utf-8", "public, max-age=3600"),
    "sitemap.xml": ("application/xml; charset=utf-8", "public, max-age=3600"),
}


def racine_api_introuvable(_request):
    return JsonResponse(
        {"detail": "Ressource introuvable. Utilisez /api/v1/ ou /clairLivre/."},
        status=404,
    )


def sante_api(_request):
    return JsonResponse({"service": "clairlivre-django", "statut": "ok"})


def _resoudre_fichier_dist(rel_path: str) -> Path:
    dist_dir = Path(getattr(settings, "FRONTEND_DIST_DIR", settings.BASE_DIR.parent / "dist")).resolve()
    cible = (dist_dir / rel_path).resolve()
    try:
        cible.relative_to(dist_dir)
    except ValueError as exc:
        raise Http404("Chemin invalide.") from exc
    if not cible.is_file():
        raise Http404("Fichier introuvable.")
    return cible


def servir_fichier_pwa(_request, filename: str):
    """Sert en toute sécurité les fichiers racine PWA (manifest, sw.js, workbox-*.js, icônes)."""
    if filename in _FICHIERS_RACINE_PWA:
        content_type, cache_control = _FICHIERS_RACINE_PWA[filename]
    elif filename.startswith("workbox-") and filename.endswith(".js") and "/" not in filename:
        content_type = "application/javascript; charset=utf-8"
        cache_control = "public, max-age=31536000, immutable"
    else:
        raise Http404("Fichier PWA inconnu.")

    if filename in {"manifest.webmanifest", "site.webmanifest"}:
        cible = _resoudre_fichier_dist("site.webmanifest")
        return servir_manifest_pwa(_request, cible)

    cible = _resoudre_fichier_dist(filename)
    response = FileResponse(cible.open("rb"), content_type=content_type)
    response["Cache-Control"] = cache_control
    if filename == "sw.js":
        response["Service-Worker-Allowed"] = "/"
    return response


def servir_asset_dist(_request, asset_path: str):
    """Repli WSGI pour /assets/* si non mappé directement dans l'onglet Static files de PythonAnywhere."""
    cible = _resoudre_fichier_dist(f"assets/{asset_path}")
    guessed, _ = mimetypes.guess_type(str(cible))
    response = FileResponse(cible.open("rb"), content_type=guessed or "application/octet-stream")
    response["Cache-Control"] = "public, max-age=31536000, immutable"
    return response


@never_cache
def servir_spa_index(request):
    """Sert dist/index.html sans cache et initialise le cookie csrftoken pour le mode standalone."""
    cible = _resoudre_fichier_dist("index.html")
    get_token(request)
    contenu = cible.read_bytes()
    response = HttpResponse(contenu, content_type="text/html; charset=utf-8")
    response["Cache-Control"] = "no-cache, no-store, must-revalidate"
    return response


urlpatterns = [
    path("clairLivre/", admin.site.urls),
    path(
        "api/superadmin/telemetry/summary/",
        telemetry_summary,
        name="superadmin-telemetry-summary",
    ),
    path("platform-logo.png", servir_logo_plateforme, name="platform-logo"),
    re_path(
        r"^(?P<filename>visa\.svg|mastercard\.svg|amex\.svg|paypal\.svg|"
        r"apple-pay\.svg|google-pay\.svg|moncash\.svg|natcash\.svg|"
        r"sogebank-gds\.svg|unibank-usd\.svg|zelle-usd\.svg)$",
        servir_fichier_pwa,
        name="moyens-paiement-svg",
    ),
    re_path(
        r"^confidentialite/?$",
        PolitiqueConfidentialiteView.as_view(),
        name="politique-confidentialite",
    ),
    re_path(r"^tarifs/?$", PageTarifsView.as_view(), name="page-tarifs"),
    re_path(
        r"^fonctionnalites/?$",
        PageFonctionnalitesView.as_view(),
        name="page-fonctionnalites",
    ),
    re_path(
        r"^mentions-legales/?$",
        PageMentionsLegalesView.as_view(),
        name="page-mentions-legales",
    ),
    re_path(r"^blog/?$", PageBlogView.as_view(), name="page-blog"),
    re_path(r"^guides/?$", PageGuidesView.as_view(), name="page-guides"),
    path("api/v1/sante/", sante_api, name="sante-api"),
    path("api/products/search", rechercher_produits_en_ligne, name="recherche-produits-en-ligne"),
    re_path(
        r"^api/products/barcode/(?P<code>[^/]+)$",
        rechercher_produit_par_code_barres_en_ligne,
        name="recherche-produit-code-barres-en-ligne",
    ),
    path("api/v1/geo-defaults/", GeoDefaultsView.as_view(), name="geo-defaults"),
    path("api/v1/contact/demandes/", DemandeContactView.as_view(), name="contact-demandes"),
    path(
        "api/v1/assistant/plateforme/",
        AssistantPlateformePubliqueView.as_view(),
        name="assistant-plateforme",
    ),
    path("api/v1/assistant/question/", AssistantComptableView.as_view(), name="assistant-question"),
    path(
        "api/v1/plateforme/dons/",
        include(
            [
                path("", DonPlateformeCreerView.as_view()),
                path("passerelles/", DonPlateformePasserellesView.as_view()),
                path("webhook/stripe/", WebhookStripeDonsView.as_view()),
                path("webhook/paypal/", WebhookPayPalDonsView.as_view()),
                path("<str:tx_ref>/", DonPlateformeStatutView.as_view()),
                path("<str:tx_ref>/session-en-ligne/", DonPlateformeSessionEnLigneView.as_view()),
                path("<str:tx_ref>/paypal/capturer/", DonPlateformeCapturerPayPalView.as_view()),
            ]
        ),
    ),
    path("api/v1/noyau/", include("apps.noyau.urls")),
    path("api/v1/abonnements/", include("apps.noyau.urls_abonnement")),
    path("api/v1/auth/", include("apps.utilisateurs.urls")),
    path("api/v1/comptabilite/", include("apps.comptabilite.urls")),
    path("api/v1/ventes/", include("apps.ventes.urls")),
    path("api/v1/achats/", include("apps.achats.urls")),
    path("api/v1/banque/", include("apps.banque.urls")),
    path("api/v1/paie-projets/", include("apps.paie_projets.urls")),
]

if getattr(settings, "ENABLE_API_DOCS", settings.DEBUG):
    urlpatterns += [
        path("api/v1/schema/", SpectacularAPIView.as_view(), name="schema-openapi"),
        path("api/v1/docs/", SpectacularSwaggerView.as_view(url_name="schema-openapi"), name="swagger-ui"),
    ]

if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)

if getattr(settings, "SERVE_FRONTEND_DIST", False):
    urlpatterns += [
        path("", servir_spa_index, name="pwa-index"),
        re_path(
            r"^pwa-icons/(?P<revision>[a-f0-9]{16})/(?P<taille>192|512)(?P<maskable>-maskable)?\.png$",
            servir_icone_pwa,
            name="pwa-logo-icon",
        ),
        re_path(
            r"^(?P<filename>(?:manifest\.webmanifest|site\.webmanifest|sw\.js|registerSW\.js|workbox-[A-Za-z0-9_.-]+\.js|offline\.html|favicon\.ico|favicon\.svg|favicon-16x16\.png|favicon-32x32\.png|apple-touch-icon\.png|pwa-192x192\.png|pwa-512x512\.png|pwa-maskable-192x192\.png|pwa-maskable-512x512\.png|og-cover\.jpg|og-cover\.png|carte-en-ligne\.svg|sogebank-usd\.svg|unibank-gds\.svg|robots\.txt|sitemap\.xml))$",
            servir_fichier_pwa,
            name="pwa-root-file",
        ),
        re_path(r"^assets/(?P<asset_path>.+)$", servir_asset_dist, name="pwa-assets"),
        re_path(
            r"^(?!api/|admin/|clairLivre/|static/|media/|assets/).*$",
            servir_spa_index,
            name="pwa-spa-fallback",
        ),
    ]
else:
    urlpatterns.insert(0, path("", racine_api_introuvable, name="racine-404"))

import base64
import binascii
import hashlib
import json
from functools import lru_cache
from io import BytesIO
from pathlib import Path

from django.conf import settings
from django.http import Http404, HttpResponse
from PIL import Image, ImageOps

from .models import PlateformeConfig
from .services_snapshot import valider_avatar_data_url


def obtenir_logo_data_url() -> str:
    config = PlateformeConfig.objects.only("logo_data_url").filter(pk=1).first()
    return (config.logo_data_url or "").strip() if config else ""


def _revision_logo(logo_data_url: str) -> str:
    return hashlib.sha256(logo_data_url.encode("utf-8")).hexdigest()[:16]


def servir_manifest_pwa(_request, manifest_path: Path) -> HttpResponse:
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    logo_data_url = obtenir_logo_data_url()
    if logo_data_url:
        revision = _revision_logo(logo_data_url)
        manifest["icons"] = [
            {
                "src": f"/pwa-icons/{revision}/192.png",
                "sizes": "192x192",
                "type": "image/png",
                "purpose": "any",
            },
            {
                "src": f"/pwa-icons/{revision}/512.png",
                "sizes": "512x512",
                "type": "image/png",
                "purpose": "any",
            },
            {
                "src": f"/pwa-icons/{revision}/192-maskable.png",
                "sizes": "192x192",
                "type": "image/png",
                "purpose": "maskable",
            },
            {
                "src": f"/pwa-icons/{revision}/512-maskable.png",
                "sizes": "512x512",
                "type": "image/png",
                "purpose": "maskable",
            },
        ]

    response = HttpResponse(
        json.dumps(manifest, ensure_ascii=False, separators=(",", ":")),
        content_type="application/manifest+json; charset=utf-8",
    )
    response["Cache-Control"] = "no-cache"
    return response


@lru_cache(maxsize=8)
def _generer_icone_png(logo_data_url: str, taille: int, maskable: bool) -> bytes:
    valide, data_url, erreur = valider_avatar_data_url(logo_data_url)
    if not valide or not data_url:
        raise Http404(erreur or "Logo de plateforme invalide.")

    encoded = data_url.partition(",")[2]
    try:
        contenu = base64.b64decode(encoded, validate=True)
        with Image.open(BytesIO(contenu)) as image_source:
            image_source.load()
            logo = image_source.convert("RGBA")
    except (binascii.Error, OSError, ValueError) as exc:
        raise Http404("Le fichier du logo de plateforme n'est pas une image valide.") from exc

    limite = int(taille * 0.8) if maskable else taille
    logo = ImageOps.contain(
        logo,
        (limite, limite),
        method=Image.Resampling.LANCZOS,
    )
    canevas = Image.new("RGBA", (taille, taille), (255, 255, 255, 255))
    canevas.alpha_composite(
        logo,
        ((taille - logo.width) // 2, (taille - logo.height) // 2),
    )

    sortie = BytesIO()
    canevas.save(sortie, format="PNG")
    return sortie.getvalue()


def servir_icone_pwa(_request, revision: str, taille: str, maskable: str | None = None) -> HttpResponse:
    logo_data_url = obtenir_logo_data_url()
    if not logo_data_url or _revision_logo(logo_data_url) != revision:
        raise Http404("Version de logo inconnue.")

    contenu = _generer_icone_png(logo_data_url, int(taille), bool(maskable))
    response = HttpResponse(contenu, content_type="image/png")
    response["Cache-Control"] = "public, max-age=31536000, immutable"
    return response


def servir_logo_plateforme(_request) -> HttpResponse:
    logo_data_url = obtenir_logo_data_url()
    if logo_data_url:
        contenu = _generer_icone_png(logo_data_url, 192, False)
        revision = _revision_logo(logo_data_url)
    else:
        chemin_repli = Path(settings.FRONTEND_DIST_DIR) / "pwa-192x192.png"
        if not chemin_repli.is_file():
            raise Http404("Aucun logo de plateforme n'est disponible.")
        contenu = chemin_repli.read_bytes()
        revision = hashlib.sha256(contenu).hexdigest()[:16]

    response = HttpResponse(contenu, content_type="image/png")
    response["Cache-Control"] = "no-cache, no-store, must-revalidate"
    response["ETag"] = f'"{revision}"'
    return response

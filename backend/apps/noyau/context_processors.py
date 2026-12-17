"""Processeurs de contexte Django pour afficher l'identité et le logo ClairLivre dans Django Admin."""
import re
from .models import PlateformeConfig

_MOTIF_DATA_URL_IMAGE = re.compile(
    r"^data:image/(png|jpeg|jpg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$"
)


def plateforme_admin_branding(_request) -> dict[str, str]:
    nom = "ClairLivre"
    logo_data_url = ""
    accent_color = "#059669"

    try:
        cfg = PlateformeConfig.objects.filter(id=1).first()
        if cfg:
            nom = (cfg.platform_name or "ClairLivre").strip() or "ClairLivre"
            accent_color = (cfg.accent_color or "#059669").strip() or "#059669"
            brut_logo = (cfg.logo_data_url or "").strip()
            if brut_logo and _MOTIF_DATA_URL_IMAGE.match(brut_logo):
                logo_data_url = brut_logo
    except Exception:
        # Ne jamais bloquer Django Admin ou les migrations si la table n'est pas encore prête
        pass

    return {
        "clairlivre_platform_name": nom,
        "clairlivre_logo_data_url": logo_data_url,
        "clairlivre_accent_color": accent_color,
    }

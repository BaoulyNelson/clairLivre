"""Utilitaires de langue, fuseau horaire par entreprise et périodes fiscales."""
from datetime import date, datetime, timezone as dt_timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

LANGUES_SUPPORTEES = {"fr", "en", "ht", "es"}


def normaliser_langue(code: str | None, repli: str = "fr") -> str:
    court = (code or "").strip().lower().split("-")[0].split("_")[0]
    return court if court in LANGUES_SUPPORTEES else repli


def resoudre_langue_requete(request=None, utilisateur=None, entreprise=None) -> str:
    if request is not None:
        hdr = (request.headers.get("X-ClairLivre-Language") or "").strip()
        if hdr:
            return normaliser_langue(hdr)
    if entreprise is not None:
        lang_ent = getattr(entreprise, "language", "") or ""
        if lang_ent:
            return normaliser_langue(lang_ent)
    if utilisateur is not None:
        pref = getattr(utilisateur, "preferred_language", "") or ""
        if pref:
            return normaliser_langue(pref)
        ent = getattr(utilisateur, "last_active_company", None)
        if ent is not None and getattr(ent, "language", ""):
            return normaliser_langue(ent.language)
    if request is not None:
        accept = (request.headers.get("Accept-Language") or "").strip()
        if accept:
            premier = accept.split(",")[0].split(";")[0]
            return normaliser_langue(premier)
    return "fr"


def obtenir_zoneinfo_entreprise(entreprise=None) -> ZoneInfo:
    tz_nom = (getattr(entreprise, "timezone", "") or "").strip() or "UTC"
    try:
        return ZoneInfo(tz_nom)
    except ZoneInfoNotFoundError:
        return ZoneInfo("UTC")


def maintenant_entreprise(entreprise=None) -> datetime:
    tz = obtenir_zoneinfo_entreprise(entreprise)
    return datetime.now(dt_timezone.utc).astimezone(tz)


def date_du_jour_entreprise(entreprise=None) -> date:
    return maintenant_entreprise(entreprise).date()


def calculer_periode_fiscale_initiale(mois_debut: int, entreprise=None) -> tuple[str, date, date]:
    """Calcule (libellé, date de début, date de fin) selon le fuseau de l'entreprise."""
    try:
        mois = int(mois_debut)
    except (TypeError, ValueError):
        mois = 1
    if mois < 1 or mois > 12:
        mois = 1

    aujourdhui = date_du_jour_entreprise(entreprise)
    if mois == 1:
        annee = aujourdhui.year
        return (
            f"Exercice {annee}",
            date(annee, 1, 1),
            date(annee, 12, 31),
        )

    annee_debut = aujourdhui.year if aujourdhui.month >= mois else aujourdhui.year - 1
    annee_fin = annee_debut + 1
    mois_fin = mois - 1
    # Dernier jour de mois_fin
    if mois_fin in {1, 3, 5, 7, 8, 10, 12}:
        jour_fin = 31
    elif mois_fin in {4, 6, 9, 11}:
        jour_fin = 30
    else:
        est_bissextile = (annee_fin % 4 == 0 and annee_fin % 100 != 0) or (annee_fin % 400 == 0)
        jour_fin = 29 if est_bissextile else 28

    return (
        f"Exercice {annee_debut}-{annee_fin}",
        date(annee_debut, mois, 1),
        date(annee_fin, mois_fin, jour_fin),
    )

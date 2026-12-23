import re
import unicodedata
from django.db import migrations


MOTIF_INTERDITS = re.compile(r"[^a-zA-Z0-9._-]+")
LONGUEUR_MAX = 50
LONGUEUR_MIN = 3


def _normaliser_base(valeur: str) -> str:
    local = (valeur or "").split("@", 1)[0].strip().lower()
    sans_accents = unicodedata.normalize("NFKD", local).encode("ascii", "ignore").decode("ascii")
    nettoye = MOTIF_INTERDITS.sub("", sans_accents).strip("._-")
    if not nettoye:
        return "user"
    if len(nettoye) < LONGUEUR_MIN:
        return nettoye.ljust(LONGUEUR_MIN, "0")
    return nettoye[:LONGUEUR_MAX]


def nettoyer_usernames_emails(apps, schema_editor):
    database = schema_editor.connection.alias
    Utilisateur = apps.get_model("utilisateurs", "Utilisateur")
    EspaceSnapshot = apps.get_model("noyau", "EspaceSnapshot")

    tous_users = list(
        Utilisateur.objects.using(database)
        .all()
        .order_by("date_joined", "id")
    )
    reserves = {
        (u.username or "").strip().lower()
        for u in tous_users
        if u.username and "@" not in u.username and len(u.username.strip()) >= LONGUEUR_MIN
    }

    remplacements_par_id = {}
    for user in tous_users:
        actuel = (user.username or "").strip()
        if actuel and "@" not in actuel and len(actuel) >= LONGUEUR_MIN:
            continue
        base = _normaliser_base(user.email or actuel)
        candidat = base
        suffix = 1
        while candidat.lower() in reserves:
            suffix_str = str(suffix)
            candidat = f"{base[: LONGUEUR_MAX - len(suffix_str)]}{suffix_str}"
            suffix += 1
        reserves.add(candidat.lower())
        if candidat != user.username:
            user.username = candidat
            user.save(update_fields=["username"])
        remplacements_par_id[str(user.id)] = candidat

    if not remplacements_par_id:
        return

    snap = EspaceSnapshot.objects.using(database).filter(id=1).first()
    if not snap or not isinstance(snap.payload, dict):
        return

    payload = dict(snap.payload)
    modifie = False

    superusers = payload.get("platformSuperusers")
    if isinstance(superusers, list):
        nouveaux_su = []
        for entry in superusers:
            if isinstance(entry, dict) and str(entry.get("id")) in remplacements_par_id:
                nouveau_username = remplacements_par_id[str(entry.get("id"))]
                if entry.get("username") != nouveau_username:
                    entry = {**entry, "username": nouveau_username}
                    modifie = True
            nouveaux_su.append(entry)
        payload["platformSuperusers"] = nouveaux_su

    companies = payload.get("companies")
    if isinstance(companies, dict):
        nouvelles_comps = {}
        for comp_id, comp in companies.items():
            if isinstance(comp, dict) and isinstance(comp.get("users"), list):
                nouveaux_users = []
                comp_mod = False
                for entry in comp["users"]:
                    if isinstance(entry, dict) and str(entry.get("id")) in remplacements_par_id:
                        nouveau_username = remplacements_par_id[str(entry.get("id"))]
                        if entry.get("username") != nouveau_username:
                            entry = {**entry, "username": nouveau_username}
                            comp_mod = True
                            modifie = True
                    nouveaux_users.append(entry)
                if comp_mod:
                    comp = {**comp, "users": nouveaux_users}
            nouvelles_comps[comp_id] = comp
        payload["companies"] = nouvelles_comps

    if modifie:
        snap.payload = payload
        snap.save(update_fields=["payload"])


class Migration(migrations.Migration):
    dependencies = [
        ("utilisateurs", "0009_corriger_flags_essai_abonnement_paye"),
        ("noyau", "0001_initial"),
    ]

    operations = [
        migrations.RunPython(nettoyer_usernames_emails, migrations.RunPython.noop),
    ]

"""Services centralisés de gestion, vérification et synchronisation des invitations."""
from datetime import datetime, timedelta
import logging
import re
import uuid
from django.conf import settings
from django.core.mail import send_mail
from django.db.models import Q
from django.utils import timezone
from apps.noyau.models import Entreprise, EspaceSnapshot
from .models import InvitationUtilisateur, MembreEntreprise

logger = logging.getLogger("clairlivre.auth")

STATUTS_VALIDES = {
    InvitationUtilisateur.Statut.EN_ATTENTE,
    InvitationUtilisateur.Statut.ACCEPTEE,
    InvitationUtilisateur.Statut.REFUSEE,
    InvitationUtilisateur.Statut.REVOQUEE,
}


def parser_datetime_iso(valeur: str | None) -> datetime | None:
    """Analyse une chaîne ISO-8601 et garantit un datetime conscient du fuseau horaire."""
    brut = (valeur or "").strip()
    if not brut:
        return None
    if brut.endswith("Z"):
        brut = brut[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(brut)
    except ValueError:
        return None
    if timezone.is_naive(dt):
        dt = timezone.make_aware(dt, timezone.get_current_timezone())
    return dt


def _est_datetime_expiree(exp: datetime | None) -> bool:
    if exp is None:
        return False
    if timezone.is_naive(exp):
        exp = timezone.make_aware(exp, timezone.get_current_timezone())
    return timezone.now() > exp


def _trouver_entreprise_pour_snapshot(cid: str, comp_val: dict) -> Entreprise | None:
    try:
        uid = uuid.UUID(str(cid))
        ent = Entreprise.objects.filter(id=uid).first()
        if ent:
            return ent
    except (ValueError, TypeError):
        pass
    nom = str((comp_val.get("settings") or {}).get("name") or "").strip()
    if nom:
        return Entreprise.objects.filter(name__iexact=nom).first()
    return None


def _trouver_cle_comp_snapshot(payload: dict, entreprise: Entreprise) -> tuple[str | None, dict | None]:
    companies = payload.get("companies") if isinstance(payload, dict) else None
    if not isinstance(companies, dict):
        return None, None
    cid_str = str(entreprise.id)
    if cid_str in companies and isinstance(companies[cid_str], dict):
        return cid_str, companies[cid_str]
    nom_lower = (entreprise.name or "").strip().lower()
    for cid, comp_val in companies.items():
        if not isinstance(comp_val, dict):
            continue
        nom_snap = str((comp_val.get("settings") or {}).get("name") or "").strip().lower()
        if nom_lower and nom_snap == nom_lower:
            return cid, comp_val
    return None, None


def formater_invitation_sql(inv: InvitationUtilisateur, company_id_snap: str | None = None) -> dict:
    has_active_membership = MembreEntreprise.objects.filter(
        entreprise=inv.entreprise,
        utilisateur__email__iexact=inv.email,
        is_active=True,
    ).exists()
    return {
        "id": str(inv.id),
        "code": inv.code,
        "email": inv.email,
        "recipientName": inv.recipient_name,
        "role": inv.role,
        "companyId": company_id_snap or str(inv.entreprise_id),
        "companyName": inv.entreprise.name,
        "invitedByName": inv.invited_by_name,
        "createdAt": inv.created_at.isoformat() if inv.created_at else timezone.now().isoformat(),
        "expiresAt": inv.expires_at.isoformat() if inv.expires_at else "",
        "status": inv.status,
        "hasActiveMembership": has_active_membership,
        **({"acceptedAt": inv.accepted_at.isoformat()} if inv.accepted_at else {}),
    }


def rechercher_invitation(
    cle: str,
    email_utilisateur: str | None = None,
) -> tuple[InvitationUtilisateur | None, dict | None, str | None, str | None]:
    """
    Recherche une invitation par code ou courriel.
    Retourne (inv_sql, inv_snapshot_tuple, message_erreur, code_raison).
    inv_snapshot_tuple vaut {'company_id': str, 'company_name': str, 'inv': dict} si uniquement en snapshot.
    Loggue la raison exacte côté serveur lorsque DEBUG=True.
    """
    cle_net = (cle or "").strip()
    cle_upper = cle_net.upper()
    cle_lower = cle_net.lower()
    email_norm = (email_utilisateur or "").strip().lower()

    if not cle_net:
        if settings.DEBUG:
            logger.debug("[Invitation] Rejet: cle vide (email_utilisateur=%r)", email_norm)
        return None, None, "Invitation introuvable, expirée ou déjà utilisée.", "EMPTY_KEY"

    correspondances = list(
        InvitationUtilisateur.objects.select_related("entreprise")
        .filter(Q(code__iexact=cle_upper) | Q(email__iexact=cle_lower))
        .order_by("-created_at")
    )

    if correspondances:
        en_attente = [i for i in correspondances if i.status == InvitationUtilisateur.Statut.EN_ATTENTE]
        if not en_attente:
            dernier = correspondances[0]
            if settings.DEBUG:
                logger.debug(
                    "[Invitation] Rejet ALREADY_USED_OR_REVOKED (SQL): cle=%r id=%s code=%s email=%s status=%s accepted_at=%s",
                    cle_net,
                    dernier.id,
                    dernier.code,
                    dernier.email,
                    dernier.status,
                    dernier.accepted_at.isoformat() if dernier.accepted_at else None,
                )
            return None, None, "Invitation introuvable, expirée ou déjà utilisée.", "ALREADY_USED_OR_REVOKED"

        inv = en_attente[0]
        if inv.est_expiree():
            if settings.DEBUG:
                logger.debug(
                    "[Invitation] Rejet EXPIRED (SQL): cle=%r id=%s code=%s email=%s now=%s expires_at=%s",
                    cle_net,
                    inv.id,
                    inv.code,
                    inv.email,
                    timezone.now().isoformat(),
                    inv.expires_at.isoformat() if inv.expires_at else None,
                )
            return None, None, "Invitation introuvable, expirée ou déjà utilisée.", "EXPIRED"

        if email_norm and inv.email.strip().lower() != email_norm:
            if settings.DEBUG:
                logger.debug(
                    "[Invitation] Rejet EMAIL_MISMATCH (SQL): cle=%r id=%s code=%s invited_email=%r submitted_email=%r",
                    cle_net,
                    inv.id,
                    inv.code,
                    inv.email,
                    email_norm,
                )
            return (
                None,
                None,
                f"Cette invitation a été envoyée à {inv.email}, et ne correspond pas au courriel {email_norm}.",
                "EMAIL_MISMATCH",
            )

        if settings.DEBUG:
            logger.debug(
                "[Invitation] Valide (SQL): id=%s code=%s email=%s entreprise=%s",
                inv.id,
                inv.code,
                inv.email,
                inv.entreprise.name,
            )
        return inv, None, None, None

    # Repli : vérifier aussi dans EspaceSnapshot si l'invitation y a été enregistrée sans correspondance Entreprise SQL
    snap = EspaceSnapshot.objects.filter(id=1).first()
    companies = snap.payload.get("companies") if (snap and isinstance(snap.payload, dict)) else None
    trouve_snap_tous: list[tuple[str, str, dict]] = []
    if isinstance(companies, dict):
        for cid, comp_val in companies.items():
            if not isinstance(comp_val, dict):
                continue
            comp_name = str((comp_val.get("settings") or {}).get("name") or cid)
            for item in comp_val.get("invitations") or []:
                if not isinstance(item, dict):
                    continue
                item_code = str(item.get("code") or "").strip().upper()
                item_email = str(item.get("email") or "").strip().lower()
                if item_code == cle_upper or item_email == cle_lower:
                    trouve_snap_tous.append((cid, comp_name, item))

    if not trouve_snap_tous:
        if settings.DEBUG:
            logger.debug(
                "[Invitation] Rejet NOT_FOUND (SQL + Snapshot): cle=%r email_utilisateur=%r total_sql=%d",
                cle_net,
                email_norm,
                InvitationUtilisateur.objects.count(),
            )
        return None, None, "Invitation introuvable, expirée ou déjà utilisée.", "NOT_FOUND"

    en_attente_snap = [t for t in trouve_snap_tous if t[2].get("status") == "en_attente"]
    if not en_attente_snap:
        _, _, dernier_snap = trouve_snap_tous[0]
        if settings.DEBUG:
            logger.debug(
                "[Invitation] Rejet ALREADY_USED_OR_REVOKED (Snapshot): cle=%r code=%s status=%s",
                cle_net,
                dernier_snap.get("code"),
                dernier_snap.get("status"),
            )
        return None, None, "Invitation introuvable, expirée ou déjà utilisée.", "ALREADY_USED_OR_REVOKED"

    cid, comp_name, item = en_attente_snap[0]
    exp_dt = parser_datetime_iso(item.get("expiresAt"))
    if _est_datetime_expiree(exp_dt):
        if settings.DEBUG:
            logger.debug(
                "[Invitation] Rejet EXPIRED (Snapshot): cle=%r code=%s now=%s expires_at=%s",
                cle_net,
                item.get("code"),
                timezone.now().isoformat(),
                item.get("expiresAt"),
            )
        return None, None, "Invitation introuvable, expirée ou déjà utilisée.", "EXPIRED"

    item_email_norm = str(item.get("email") or "").strip().lower()
    if email_norm and item_email_norm != email_norm:
        if settings.DEBUG:
            logger.debug(
                "[Invitation] Rejet EMAIL_MISMATCH (Snapshot): cle=%r code=%s invited_email=%r submitted_email=%r",
                cle_net,
                item.get("code"),
                item_email_norm,
                email_norm,
            )
        return (
            None,
            None,
            f"Cette invitation a été envoyée à {item.get('email')}, et ne correspond pas au courriel {email_norm}.",
            "EMAIL_MISMATCH",
        )

    if settings.DEBUG:
        logger.debug(
            "[Invitation] Valide (Snapshot): code=%s email=%s company=%s",
            item.get("code"),
            item_email_norm,
            comp_name,
        )
    return None, {"company_id": cid, "company_name": comp_name, "inv": item}, None, None


def synchroniser_invitations_snapshot_vers_db(payload: dict) -> None:
    """Synchronise les invitations créées/révoquées dans l'instantané vers InvitationUtilisateur SQL."""
    companies = payload.get("companies") if isinstance(payload, dict) else None
    if not isinstance(companies, dict):
        return

    roles_valides = {choice[0] for choice in MembreEntreprise.Role.choices}
    for cid, comp_val in companies.items():
        if not isinstance(comp_val, dict):
            continue
        invitations = comp_val.get("invitations")
        if not isinstance(invitations, list) or not invitations:
            continue
        entreprise = _trouver_entreprise_pour_snapshot(cid, comp_val)
        if not entreprise:
            continue

        for item in invitations:
            if not isinstance(item, dict):
                continue
            code = str(item.get("code") or "").strip().upper()
            email = str(item.get("email") or "").strip().lower()
            if not code or not email:
                continue

            statut_raw = str(item.get("status") or InvitationUtilisateur.Statut.EN_ATTENTE).strip()
            statut = statut_raw if statut_raw in STATUTS_VALIDES else InvitationUtilisateur.Statut.EN_ATTENTE
            role_raw = str(item.get("role") or MembreEntreprise.Role.EMPLOYE).strip()
            role = role_raw if role_raw in roles_valides else MembreEntreprise.Role.EMPLOYE
            exp_dt = parser_datetime_iso(item.get("expiresAt")) or (timezone.now() + timedelta(days=30))
            acc_dt = parser_datetime_iso(item.get("acceptedAt"))

            existant = InvitationUtilisateur.objects.filter(code__iexact=code).first()
            if not existant:
                InvitationUtilisateur.objects.create(
                    entreprise=entreprise,
                    code=code,
                    email=email,
                    recipient_name=str(item.get("recipientName") or email).strip()[:160],
                    role=role,
                    invited_by_name=str(item.get("invitedByName") or "Administrateur").strip()[:160],
                    expires_at=exp_dt,
                    status=statut,
                    accepted_at=acc_dt,
                )
            elif (
                existant.status == InvitationUtilisateur.Statut.EN_ATTENTE
                and statut != InvitationUtilisateur.Statut.EN_ATTENTE
            ):
                existant.status = statut
                if acc_dt and not existant.accepted_at:
                    existant.accepted_at = acc_dt
                existant.save(update_fields=["status", "accepted_at"])


def synchroniser_invitation_vers_snapshot(
    inv: InvitationUtilisateur,
    utilisateur=None,
    *,
    set_active_company: bool = False,
) -> dict | None:
    """Met à jour EspaceSnapshot lorsqu'une invitation SQL est créée, révoquée, acceptée ou refusée."""
    snap, _ = EspaceSnapshot.objects.get_or_create(id=1)
    if not isinstance(snap.payload, dict) or not snap.payload.get("companies"):
        return None

    payload = dict(snap.payload)
    companies = dict(payload.get("companies") or {})
    snap_cid, comp = _trouver_cle_comp_snapshot(payload, inv.entreprise)
    if not snap_cid or not isinstance(comp, dict):
        return payload

    comp = dict(comp)
    inv_dict = formater_invitation_sql(inv, company_id_snap=snap_cid)
    invitations_actuelles = list(comp.get("invitations") or [])
    remplace = False
    nouvelles_invs = []
    for item in invitations_actuelles:
        if isinstance(item, dict) and (
            str(item.get("code") or "").strip().upper() == inv.code
            or str(item.get("id") or "") == str(inv.id)
        ):
            nouvelles_invs.append(inv_dict)
            remplace = True
        else:
            nouvelles_invs.append(item)
    if not remplace:
        nouvelles_invs.insert(0, inv_dict)
    comp["invitations"] = nouvelles_invs

    if inv.status == InvitationUtilisateur.Statut.ACCEPTEE and utilisateur is not None:
        users = list(comp.get("users") or [])
        uid_str = str(utilisateur.id)
        email_u = (utilisateur.email or "").strip().lower()
        trouve_u = False
        maj_users = []
        for u in users:
            if isinstance(u, dict) and (
                str(u.get("id") or "") == uid_str
                or str(u.get("email") or "").strip().lower() == email_u
            ):
                maj_users.append(
                    {
                        **u,
                        "id": uid_str,
                        "name": utilisateur.full_name or u.get("name") or email_u,
                        "email": email_u,
                        "role": inv.role,
                        "isActive": True,
                        "lastLoginAt": timezone.now().isoformat(),
                    }
                )
                trouve_u = True
            else:
                maj_users.append(u)
        if not trouve_u:
            maj_users.append(
                {
                    "id": uid_str,
                    "name": utilisateur.full_name or email_u,
                    "email": email_u,
                    "username": utilisateur.username,
                    "phone": utilisateur.phone or "",
                    "phoneE164": utilisateur.phone_e164 or "",
                    "phoneVerified": bool(utilisateur.phone_verified),
                    "role": inv.role,
                    "twoFactorEnabled": bool(utilisateur.two_factor_enabled),
                    "lastLoginAt": timezone.now().isoformat(),
                    "isActive": True,
                    "hasUsablePassword": utilisateur.has_usable_password(),
                    "planTier": "invitation",
                }
            )
        comp["users"] = maj_users

    companies[snap_cid] = comp
    payload["companies"] = companies
    if set_active_company:
        payload["activeCompanyId"] = snap_cid

    snap.payload = payload
    snap.save(update_fields=["payload", "updated_at"])
    return payload


def collecter_invitations_en_attente_utilisateur(email: str) -> list[dict]:
    """Retourne toutes les invitations en attente (non expirées) destinées au courriel donné."""
    email_norm = (email or "").strip().lower()
    if not email_norm:
        return []

    resultat: list[dict] = []
    codes_vus: set[str] = set()
    snap = EspaceSnapshot.objects.filter(id=1).first()
    payload = snap.payload if (snap and isinstance(snap.payload, dict)) else {}

    invs_sql = (
        InvitationUtilisateur.objects.select_related("entreprise")
        .filter(email__iexact=email_norm, status=InvitationUtilisateur.Statut.EN_ATTENTE)
        .order_by("-created_at")
    )
    for inv in invs_sql:
        if inv.est_expiree():
            continue
        code_upper = (inv.code or "").strip().upper()
        if code_upper in codes_vus:
            continue
        codes_vus.add(code_upper)
        snap_cid, _ = _trouver_cle_comp_snapshot(payload, inv.entreprise)
        resultat.append(formater_invitation_sql(inv, company_id_snap=snap_cid))

    companies = payload.get("companies") if isinstance(payload, dict) else None
    if isinstance(companies, dict):
        for cid, comp_val in companies.items():
            if not isinstance(comp_val, dict):
                continue
            comp_name = str((comp_val.get("settings") or {}).get("name") or cid)
            for item in comp_val.get("invitations") or []:
                if not isinstance(item, dict):
                    continue
                if item.get("status") != "en_attente":
                    continue
                if str(item.get("email") or "").strip().lower() != email_norm:
                    continue
                code_upper = str(item.get("code") or "").strip().upper()
                if not code_upper or code_upper in codes_vus:
                    continue
                exp_dt = parser_datetime_iso(item.get("expiresAt"))
                if _est_datetime_expiree(exp_dt):
                    continue
                codes_vus.add(code_upper)
                resultat.append(
                    {
                        "id": str(item.get("id") or code_upper),
                        "code": code_upper,
                        "email": email_norm,
                        "recipientName": str(item.get("recipientName") or email_norm),
                        "role": str(item.get("role") or MembreEntreprise.Role.EMPLOYE),
                        "companyId": cid,
                        "companyName": str(item.get("companyName") or comp_name),
                        "invitedByName": str(item.get("invitedByName") or "Administrateur"),
                        "createdAt": str(item.get("createdAt") or ""),
                        "expiresAt": str(item.get("expiresAt") or ""),
                        "status": "en_attente",
                    }
                )
    return resultat


_REGEX_ID_HISTORIQUE_VALIDE = re.compile(r"^[A-Za-z0-9_.\-]{2,120}$")


def construire_nom_defaut_invitation(recipient_name: str | None, email: str | None) -> str:
    """Fournit un nom complet propre lorsque le destinataire n'en a pas saisi lors de l'acceptation."""
    nom = (recipient_name or "").strip()
    if nom and "@" not in nom:
        return nom[:160]
    adresse = (email or "").strip().lower()
    if "@" in adresse:
        local = adresse.split("@", 1)[0]
        morceaux = [p for p in re.split(r"[._\-+]+", local) if p]
        if morceaux:
            return " ".join(m.capitalize() for m in morceaux)[:160]
        return local[:160]
    return (nom or "Collaborateur")[:160]


def envoyer_email_invitation(inv: InvitationUtilisateur, *, language: str = "fr") -> bool:
    """Envoie le courriel d'invitation via le backend Django configuré (SMTP, console ou locmem)."""
    destinataire = (inv.email or "").strip().lower()
    if not destinataire or "@" not in destinataire:
        return False
    email_backend = (getattr(settings, "EMAIL_BACKEND", "") or "").strip()
    email_host = (getattr(settings, "EMAIL_HOST", "") or "").strip()
    est_backend_test = email_backend in {
        "django.core.mail.backends.console.EmailBackend",
        "django.core.mail.backends.locmem.EmailBackend",
    }
    if not (email_host or est_backend_test):
        return False

    nom_dest = inv.recipient_name or destinataire
    nom_ent = inv.entreprise.name if inv.entreprise_id else "ClairLivre"
    est_externe = inv.role == MembreEntreprise.Role.COMPTABLE_EXTERNE
    note_role = (
        "Accès limité à la révision comptable (sans accès à la gestion des utilisateurs ni à la facturation)."
        if est_externe
        else f"Rôle attribué : {inv.role}."
    )
    lang = (language or "fr").strip().lower()
    if lang == "en":
        sujet = f"ClairLivre — Invitation to join {nom_ent}"
        corps = (
            f"Hello {nom_dest},\n\n"
            f"You have been invited by {inv.invited_by_name} to join {nom_ent} on ClairLivre.\n"
            f"Role: {inv.role}\n"
            f"Invitation code: {inv.code}\n\n"
            f"Sign in or open the Invitation tab using your code or email ({destinataire}) and choose your password.\n"
        )
    else:
        sujet = f"ClairLivre — Invitation à rejoindre {nom_ent}"
        corps = (
            f"Bonjour {nom_dest},\n\n"
            f"{inv.invited_by_name} vous invite à rejoindre le dossier « {nom_ent} » sur ClairLivre.\n"
            f"{note_role}\n"
            f"Code d'invitation : {inv.code}\n\n"
            f"Rendez-vous dans l'onglet « Rejoindre sur invitation », saisissez ce code (ou votre courriel {destinataire}) "
            f"et votre mot de passe pour activer votre accès.\n"
        )
    try:
        nb = send_mail(
            subject=sujet,
            message=corps,
            from_email=getattr(settings, "DEFAULT_FROM_EMAIL", "ClairLivre <noreply@clairlivre.local>"),
            recipient_list=[destinataire],
            fail_silently=False,
        )
        return bool(nb and nb > 0)
    except Exception as exc:
        logger.warning("Envoi e-mail d'invitation échoué (code=%s): %s", inv.code, exc)
        return False


def resoudre_membre_entreprise_par_identifiant(
    entreprise: Entreprise,
    membre_id: str,
) -> tuple[MembreEntreprise | None, str | None, int]:
    """
    Résout un identifiant de membre (UUID MembreEntreprise/Utilisateur OU identifiant historique snapshot `usr_...`)
    strictement dans le périmètre de `entreprise`.
    Ne lève jamais ValidationError sur les champs UUID ; retourne `(membre, message_erreur, http_status)`.
    """
    ident = (membre_id or "").strip()
    if not ident or len(ident) > 160 or any(ord(ch) < 32 for ch in ident):
        return None, "Identifiant de membre invalide.", 400

    # 1. Essai UUID standard (MembreEntreprise.id ou Utilisateur.id)
    try:
        uid = uuid.UUID(ident)
    except (ValueError, TypeError, AttributeError):
        uid = None

    if uid is not None:
        membre = (
            MembreEntreprise.objects.select_related("utilisateur")
            .filter(entreprise=entreprise)
            .filter(Q(id=uid) | Q(utilisateur_id=uid))
            .first()
        )
        if membre is None:
            return None, "Membre introuvable dans cette entreprise.", 404
        return membre, None, 200

    # 2. Validation stricte du format d'identifiant historique (ex. usr_..., mem_...)
    if not _REGEX_ID_HISTORIQUE_VALIDE.fullmatch(ident):
        return None, "Format d'identifiant de membre invalide (UUID ou identifiant historique attendu).", 400

    # 3. Résolution strictement bornée à l'entreprise active dans EspaceSnapshot
    snap = EspaceSnapshot.objects.filter(id=1).first()
    payload = snap.payload if (snap and isinstance(snap.payload, dict)) else None
    _, comp_snap = _trouver_cle_comp_snapshot(payload, entreprise) if payload else (None, None)
    if not isinstance(comp_snap, dict):
        return None, "Membre introuvable dans cette entreprise.", 404

    entrees_match = [
        u
        for u in (comp_snap.get("users") or [])
        if isinstance(u, dict) and str(u.get("id") or "").strip() == ident
    ]
    if len(entrees_match) != 1:
        return None, "Membre introuvable dans cette entreprise.", 404

    entree = entrees_match[0]
    email_cible = str(entree.get("email") or "").strip().lower()
    username_cible = str(entree.get("username") or "").strip()

    if email_cible:
        membres_email = list(
            MembreEntreprise.objects.select_related("utilisateur")
            .filter(entreprise=entreprise, utilisateur__email__iexact=email_cible)[:2]
        )
        if len(membres_email) == 1:
            return membres_email[0], None, 200
        if len(membres_email) > 1:
            return None, "Identifiant de membre ambigu dans cette entreprise.", 400

    if username_cible:
        membres_user = list(
            MembreEntreprise.objects.select_related("utilisateur")
            .filter(entreprise=entreprise, utilisateur__username__iexact=username_cible)[:2]
        )
        if len(membres_user) == 1:
            return membres_user[0], None, 200

    return None, "Membre introuvable dans cette entreprise.", 404


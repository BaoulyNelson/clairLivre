"""Services de synchronisation et d'initialisation de EspaceSnapshot (compatibilité frontend)."""
from __future__ import annotations

import json
import re
from typing import Any

from django.utils import timezone

from .models import (
    AbonnementEntreprise,
    Entreprise,
    EspaceSnapshot,
    PeriodeFiscale,
    PlateformeConfig,
)
from apps.utilisateurs.models import InvitationUtilisateur, MembreEntreprise
from .serializers import (
    AbonnementEntrepriseSerializer,
    PaiementAbonnementSerializer,
    PlateformeConfigSerializer,
)
from .utils_timezone import normaliser_langue


def calculer_octets_snapshot(payload: dict[str, Any] | None) -> int:
    """Calcule la taille UTF-8 approximative (en octets) d'un instantané workspace."""
    if not isinstance(payload, dict):
        return 0
    return len(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))


def construire_utilisateur_snapshot(
    utilisateur: Any,
    *,
    role: str,
    plan_tier: str = "essai_30j",
    langue_defaut: str = "fr",
) -> dict[str, Any]:
    """Formate un Utilisateur Django au format CompteUtilisateur attendu par le frontend."""
    now_iso = timezone.now().isoformat()
    pref_lang = normaliser_langue(getattr(utilisateur, "preferred_language", "") or langue_defaut, repli="fr")
    entry: dict[str, Any] = {
        "id": str(utilisateur.id),
        "name": (getattr(utilisateur, "full_name", "") or getattr(utilisateur, "email", "") or "").strip(),
        "email": (getattr(utilisateur, "email", "") or "").strip().lower(),
        "role": role,
        "isActive": bool(getattr(utilisateur, "is_active", True)),
        "twoFactorEnabled": bool(getattr(utilisateur, "two_factor_enabled", False)),
        "preferredLanguage": pref_lang,
        "hasUsablePassword": bool(utilisateur.has_usable_password()),
        "mustChangePassword": bool(getattr(utilisateur, "must_change_password", False)),
        "lastLoginAt": (
            utilisateur.last_login.isoformat() if getattr(utilisateur, "last_login", None) else now_iso
        ),
        "planTier": plan_tier,
        "authProvider": getattr(utilisateur, "auth_provider", "local") or "local",
    }
    username = (getattr(utilisateur, "username", "") or "").strip()
    if username:
        entry["username"] = username
    phone = (getattr(utilisateur, "phone_e164", "") or getattr(utilisateur, "phone", "") or "").strip()
    if phone:
        entry["phone"] = phone
        entry["phoneE164"] = getattr(utilisateur, "phone_e164", None) or phone
    entry["phoneVerified"] = bool(getattr(utilisateur, "phone_verified", False))
    if getattr(utilisateur, "phone_verified_at", None):
        entry["phoneVerifiedAt"] = utilisateur.phone_verified_at.isoformat()
    if getattr(utilisateur, "password_updated_at", None):
        entry["passwordUpdatedAt"] = utilisateur.password_updated_at.isoformat()
    if getattr(utilisateur, "avatar_data_url", ""):
        entry["avatarDataUrl"] = utilisateur.avatar_data_url
    if getattr(utilisateur, "job_title", ""):
        entry["jobTitle"] = utilisateur.job_title
    if getattr(utilisateur, "bio", ""):
        entry["bio"] = utilisateur.bio
    if getattr(utilisateur, "google_email", ""):
        entry["googleEmail"] = utilisateur.google_email
    if getattr(utilisateur, "google_sub", ""):
        entry["googleSub"] = utilisateur.google_sub
    if getattr(utilisateur, "is_superuser", False):
        entry["isSuperuser"] = True
    if getattr(utilisateur, "is_staff", False):
        entry["isStaff"] = True
    return entry


_RE_AVATAR_DATA_URL = re.compile(
    r"^data:image/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$"
)
_MAX_AVATAR_DATA_URL_LEN = 700_000


def valider_avatar_data_url(brut: Any) -> tuple[bool, str, str]:
    """Valide une image profil en data URL base64 (PNG/JPEG/WebP/GIF, max ~500 Ko)."""
    if brut is None or brut == "":
        return True, "", ""
    if not isinstance(brut, str):
        return False, "", "Valeur avatarDataUrl invalide."
    propre = brut.strip()
    if not propre:
        return True, "", ""
    if len(propre) > _MAX_AVATAR_DATA_URL_LEN:
        return False, "", "Image trop volumineuse (max 500 Ko encodé)."
    if not _RE_AVATAR_DATA_URL.match(propre):
        return (
            False,
            "",
            "Format d’image non pris en charge (PNG, JPEG, WebP ou GIF requis).",
        )
    return True, propre, ""


def construire_superuser_snapshot(utilisateur: Any) -> dict[str, Any]:
    """Formate un superutilisateur Django au format SuperutilisateurPlateforme attendu par le frontend."""
    now_iso = timezone.now().isoformat()
    entry: dict[str, Any] = {
        "id": str(utilisateur.id),
        "name": (getattr(utilisateur, "full_name", "") or getattr(utilisateur, "email", "") or "").strip(),
        "email": (getattr(utilisateur, "email", "") or "").strip().lower(),
        "role": "Superutilisateur plateforme",
        "isSuperuser": bool(getattr(utilisateur, "is_superuser", False)),
        "isStaff": bool(getattr(utilisateur, "is_staff", False)),
        "isActive": bool(getattr(utilisateur, "is_active", True)),
        "authProvider": getattr(utilisateur, "auth_provider", "local") or "local",
        "hasUsablePassword": bool(utilisateur.has_usable_password()),
        "mustChangePassword": bool(getattr(utilisateur, "must_change_password", False)),
        "lastLoginAt": (
            utilisateur.last_login.isoformat() if getattr(utilisateur, "last_login", None) else now_iso
        ),
    }
    username = (getattr(utilisateur, "username", "") or "").strip()
    if username:
        entry["username"] = username
    avatar = (getattr(utilisateur, "avatar_data_url", "") or "").strip()
    if avatar:
        entry["avatarDataUrl"] = avatar
    job_title = (getattr(utilisateur, "job_title", "") or "").strip()
    if job_title:
        entry["jobTitle"] = job_title
    bio = (getattr(utilisateur, "bio", "") or "").strip()
    if bio:
        entry["bio"] = bio
    google_email = (getattr(utilisateur, "google_email", "") or "").strip()
    if google_email:
        entry["googleEmail"] = google_email
    if getattr(utilisateur, "password_updated_at", None):
        entry["passwordUpdatedAt"] = utilisateur.password_updated_at.isoformat()
    return entry


def construire_workspace_minimal_superuser(
    utilisateur: Any,
    source: dict[str, Any] | None = None,
    plateforme_data: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Construit un conteneur workspace léger pour un superutilisateur sans entreprise rattachée."""
    src = source if isinstance(source, dict) else {}
    version = max(3, int(src.get("schemaVersion") or src.get("version") or 3))
    workspace: dict[str, Any] = {
        "version": version,
        "schemaVersion": version,
        "activeCompanyId": "",
        "darkMode": bool(src.get("darkMode", False)),
        "companies": {},
        "platformSuperusers": [construire_superuser_snapshot(utilisateur)],
    }
    if isinstance(plateforme_data, dict):
        workspace["platform"] = plateforme_data
    elif isinstance(src.get("platform"), dict):
        workspace["platform"] = src["platform"]
    if isinstance(src.get("plans"), list):
        workspace["plans"] = src["plans"]
    return workspace


def construire_invitations_snapshot_depuis_sql(entreprise: Entreprise) -> list[dict[str, Any]]:
    invitations = (
        InvitationUtilisateur.objects.select_related("entreprise")
        .filter(entreprise=entreprise)
        .order_by("-created_at")
    )
    return [
        {
            "id": str(invitation.id),
            "code": invitation.code,
            "email": invitation.email,
            "recipientName": invitation.recipient_name,
            "role": invitation.role,
            "companyId": str(entreprise.id),
            "companyName": entreprise.name,
            "invitedByName": invitation.invited_by_name,
            "createdAt": (
                invitation.created_at.isoformat()
                if invitation.created_at
                else timezone.now().isoformat()
            ),
            "expiresAt": invitation.expires_at.isoformat() if invitation.expires_at else "",
            "status": invitation.status,
            "hasActiveMembership": MembreEntreprise.objects.filter(
                entreprise=entreprise,
                utilisateur__email__iexact=invitation.email,
                is_active=True,
            ).exists(),
            **({"acceptedAt": invitation.accepted_at.isoformat()} if invitation.accepted_at else {}),
        }
        for invitation in invitations
    ]


def construire_dossier_snapshot_depuis_sql(
    entreprise: Entreprise,
    utilisateur: Any | None = None,
    *,
    role: str = "Propriétaire",
    plan_tier: str = "essai_30j",
    abonnement: AbonnementEntreprise | None = None,
    paiement: Any | None = None,
    periode: PeriodeFiscale | None = None,
) -> dict[str, Any]:
    """Construit un DossierEntreprise minimal compatible avec migrerInstantaneEspace côté frontend."""
    cid = str(entreprise.id)
    periodes_list: list[dict[str, Any]] = []
    periodes_sql = (
        [periode]
        if periode is not None
        else list(PeriodeFiscale.objects.filter(entreprise=entreprise).order_by("-start_date")[:12])
    )
    for per in periodes_sql:
        start_iso = per.start_date.isoformat() if hasattr(per.start_date, "isoformat") else str(per.start_date)
        end_iso = per.end_date.isoformat() if hasattr(per.end_date, "isoformat") else str(per.end_date)
        locked_iso = (
            per.locked_at.isoformat() if hasattr(per.locked_at, "isoformat") else str(per.locked_at)
        ) if per.locked_at else None
        periodes_list.append(
            {
                "id": str(per.id),
                "name": per.name,
                "startDate": start_iso,
                "endDate": end_iso,
                "isLocked": bool(per.is_locked),
                **({"lockedAt": locked_iso} if locked_iso else {}),
            }
        )

    users_list: list[dict[str, Any]] = []
    membres_sql = list(entreprise.membres.select_related("utilisateur").filter(is_active=True))
    seen_ids: set[str] = set()
    for m in membres_sql:
        uid = str(m.utilisateur_id)
        seen_ids.add(uid)
        users_list.append(
            construire_utilisateur_snapshot(
                m.utilisateur,
                role=m.role,
                plan_tier=m.plan_tier or plan_tier,
                langue_defaut=entreprise.language or "fr",
            )
        )
    if utilisateur is not None and str(utilisateur.id) not in seen_ids:
        users_list.append(
            construire_utilisateur_snapshot(
                utilisateur,
                role=role,
                plan_tier=plan_tier,
                langue_defaut=entreprise.language or "fr",
            )
        )

    sub_obj = abonnement
    if sub_obj is None:
        sub_obj = AbonnementEntreprise.objects.filter(entreprise=entreprise).first()
    sub_data = AbonnementEntrepriseSerializer(sub_obj).data if sub_obj is not None else None
    peut_gerer_facturation = bool(
        getattr(utilisateur, "is_superuser", False)
        or role in {"Propriétaire", "Administrateur"}
    )
    payments_data = (
        [PaiementAbonnementSerializer(paiement).data]
        if paiement is not None and peut_gerer_facturation
        else []
    )

    secondaires = list(entreprise.secondary_currencies or [])
    if not secondaires:
        secondaires = ["USD"] if (entreprise.primary_currency or "USD") != "USD" else ["EUR"]

    settings_dict: dict[str, Any] = {
        "id": cid,
        "name": entreprise.name,
        "sector": entreprise.sector or "commerce",
        "countryCode": entreprise.country_code or "",
        "country": entreprise.country or "",
        "city": entreprise.city or "",
        "address": entreprise.address or "",
        "phone": entreprise.phone or "",
        "email": entreprise.email or "",
        "nif": entreprise.nif or "",
        "registreCommerce": getattr(entreprise, "registre_commerce", "") or "",
        "primaryCurrency": entreprise.primary_currency or "USD",
        "secondaryCurrencies": secondaires,
        "locale": entreprise.locale or "fr-FR",
        "language": normaliser_langue(entreprise.language or "fr", repli="fr"),
        "timezone": entreprise.timezone or "UTC",
        "dateFormat": entreprise.date_format or "DD/MM/YYYY",
        "countryPackCode": entreprise.country_pack_code or "INTL_IFRS",
        "accountingStandard": entreprise.accounting_standard or "IFRS_SME",
        "taxIdLabel": entreprise.tax_id_label or "Tax ID / NIF",
        "indirectTaxLabel": entreprise.indirect_tax_label or "TVA",
        "taxAuthorityName": entreprise.tax_authority_name or "Administration fiscale",
        "fiscalYearStartMonth": int(entreprise.fiscal_year_start_month or 1),
        "fiscalYearLabel": entreprise.fiscal_year_label or "",
        "costingMethod": getattr(entreprise, "costing_method", "FIFO") or "FIFO",
        "expenseApprovalThresholdCents": int(getattr(entreprise, "expense_approval_threshold_cents", 0) or 0),
        "invoicePrefix": getattr(entreprise, "invoice_prefix", "FAC") or "FAC",
        "quotePrefix": getattr(entreprise, "quote_prefix", "DEV") or "DEV",
        "billPrefix": getattr(entreprise, "bill_prefix", "ACH") or "ACH",
        "defaultInvoiceTerms": getattr(entreprise, "default_invoice_terms", "") or "",
        "defaultLegalMentions": getattr(entreprise, "default_legal_mentions", "") or "",
        "brandColor": getattr(entreprise, "brand_color", "#2563EB") or "#2563EB",
        "logoDataUrl": getattr(entreprise, "logo_data_url", "") or "",
        "onboardingCompleted": bool(getattr(entreprise, "onboarding_completed", False)),
        "onboardingSteps": (
            entreprise.onboarding_steps
            if isinstance(getattr(entreprise, "onboarding_steps", None), dict)
            else {
                "identity": True,
                "taxes": False,
                "bank": False,
                "firstInvoice": False,
                "firstExpense": False,
            }
        ),
    }

    dossier: dict[str, Any] = {
        "settings": settings_dict,
        **({"subscription": sub_data} if sub_data is not None else {}),
        "payments": payments_data,
        "subscriptionHistory": [],
        "accounts": [],
        "journalEntries": [],
        "fiscalPeriods": periodes_list,
        "invitations": (
            construire_invitations_snapshot_depuis_sql(entreprise)
            if role in {"Propriétaire", "Administrateur"}
            or getattr(utilisateur, "is_superuser", False)
            else []
        ),
        "taxRates": [],
        "taxDeclarations": [],
        "customers": [],
        "vendors": [],
        "products": [],
        "inventoryMovements": [],
        "salesDocuments": [],
        "customerPayments": [],
        "purchaseDocuments": [],
        "vendorPayments": [],
        "bankAccounts": [],
        "bankTransactions": [],
        "bankRules": [],
        "bankReconciliations": [],
        "checks": [],
        "employees": [],
        "payRuns": [],
        "leaveRequests": [],
        "projects": [],
        "timeEntries": [],
        "fixedAssets": [],
        "budgets": [],
        "costCenters": [],
        "locations": [
            {
                "id": f"loc_{cid}_1",
                "code": "SUC-01",
                "name": "Siège Principal",
                "city": entreprise.city or "",
                "isDefault": True,
                "isActive": True,
            }
        ],
        "warehouses": [
            {
                "id": f"wh_{cid}_1",
                "code": "ENT-01",
                "name": "Entrepôt Principal",
                "city": entreprise.city or "",
                "isDefault": True,
                "isActive": True,
            }
        ],
        "customFieldDefs": [],
        "recurringTemplates": [],
        "purchaseOrders": [],
        "goodsReceipts": [],
        "deferredSchedules": [],
        "workflowRules": [],
        "expenseClaims": [],
        "savedReports": [],
        "attachments": [],
        "integrations": [],
        "users": users_list,
        "invitations": [],
        "auditLogs": [],
        "exchangeRates": [],
        "accountantChecklist": [],
        "accountantComments": [],
        "crmOpportunities": [],
        "crmContracts": [],
        "customerReviews": [],
        "internalTasks": [],
    }
    return dossier


def enregistrer_entreprise_dans_snapshot(
    entreprise: Entreprise,
    utilisateur: Any | None = None,
    *,
    role: str = "Propriétaire",
    plan_tier: str = "essai_30j",
    abonnement: AbonnementEntreprise | None = None,
    paiement: Any | None = None,
    periode: PeriodeFiscale | None = None,
    set_active: bool = True,
) -> dict[str, Any]:
    """Ajoute ou met à jour l'entreprise dans EspaceSnapshot(id=1) sans écraser les autres dossiers."""
    snap, _ = EspaceSnapshot.objects.get_or_create(id=1)
    payload = dict(snap.payload) if isinstance(snap.payload, dict) else {}
    companies = dict(payload.get("companies") or {}) if isinstance(payload.get("companies"), dict) else {}
    cid = str(entreprise.id)
    if cid not in companies or not isinstance(companies.get(cid), dict):
        companies[cid] = construire_dossier_snapshot_depuis_sql(
            entreprise,
            utilisateur,
            role=role,
            plan_tier=plan_tier,
            abonnement=abonnement,
            paiement=paiement,
            periode=periode,
        )
    elif utilisateur is not None:
        comp = dict(companies[cid])
        users_comp = list(comp.get("users") or [])
        uid_str = str(utilisateur.id)
        email_u = (getattr(utilisateur, "email", "") or "").strip().lower()
        if not any(
            isinstance(u, dict)
            and (str(u.get("id") or "") == uid_str or (email_u and str(u.get("email") or "").strip().lower() == email_u))
            for u in users_comp
        ):
            users_comp.append(
                construire_utilisateur_snapshot(
                    utilisateur,
                    role=role,
                    plan_tier=plan_tier,
                    langue_defaut=entreprise.language or "fr",
                )
            )
            comp["users"] = users_comp
            companies[cid] = comp

    cfg, _ = PlateformeConfig.objects.get_or_create(id=1)
    payload.setdefault("version", 3)
    payload.setdefault("schemaVersion", 3)
    payload.setdefault("darkMode", False)
    payload["platform"] = PlateformeConfigSerializer(cfg).data
    payload["companies"] = companies
    if set_active or not payload.get("activeCompanyId"):
        payload["activeCompanyId"] = cid

    snap.schema_version = int(payload.get("schemaVersion") or 3)
    snap.payload = payload
    snap.save(update_fields=["schema_version", "payload", "updated_at"])
    return payload


def assurer_entreprises_utilisateur_dans_snapshot(
    utilisateur: Any,
    appartenances: list[Any],
) -> dict[str, Any] | None:
    """Garantit que toutes les entreprises SQL d'un utilisateur existent dans EspaceSnapshot."""
    if not appartenances:
        return None

    snap, _ = EspaceSnapshot.objects.get_or_create(id=1)
    payload = dict(snap.payload) if isinstance(snap.payload, dict) else {}
    companies = dict(payload.get("companies") or {}) if isinstance(payload.get("companies"), dict) else {}
    modifie = False

    for m in appartenances:
        cid = str(m.entreprise_id)
        if cid not in companies:
            companies[cid] = construire_dossier_snapshot_depuis_sql(
                m.entreprise,
                utilisateur,
                role=m.role,
                plan_tier=m.plan_tier or "essai_30j",
            )
            modifie = True
        else:
            comp = dict(companies[cid]) if isinstance(companies[cid], dict) else {}
            users_sql = [
                construire_utilisateur_snapshot(
                    membre.utilisateur,
                    role=membre.role,
                    plan_tier=membre.plan_tier or "essai_30j",
                    langue_defaut=m.entreprise.language or "fr",
                )
                for membre in m.entreprise.membres.select_related("utilisateur")
                .filter(is_active=True)
                .order_by("joined_at", "id")
                if getattr(membre.utilisateur, "is_active", True)
            ]
            if comp.get("users") != users_sql:
                comp["users"] = users_sql
                companies[cid] = comp
                modifie = True
            invitations_sql = construire_invitations_snapshot_depuis_sql(m.entreprise)
            if comp.get("invitations") != invitations_sql:
                comp["invitations"] = invitations_sql
                companies[cid] = comp
                modifie = True
            from apps.ventes.models import DocumentVente
            sales_sql = [
                {
                    "id": str(document.id),
                    "type": document.type,
                    "number": document.number,
                    "customerId": str(document.customer_id),
                    "date": document.date.isoformat(),
                    "dueDate": document.due_date.isoformat(),
                    "currency": document.currency,
                    "exchangeRate": float(document.exchange_rate),
                    "subtotalCents": document.subtotal_cents,
                    "discountTotalCents": document.discount_total_cents,
                    "taxTotalCents": document.tax_total_cents,
                    "withholdingCents": document.withholding_cents,
                    "shippingCents": document.shipping_cents,
                    "totalCents": document.total_cents,
                    "paidCents": document.paid_cents,
                    "status": document.status,
                    "notes": document.notes,
                    "journalEntryId": str(document.journal_entry_id) if document.journal_entry_id else None,
                }
                for document in DocumentVente.objects.filter(entreprise=m.entreprise).order_by("-date", "-created_at")
            ]
            if comp.get("salesDocuments") != sales_sql:
                comp["salesDocuments"] = sales_sql
                companies[cid] = comp
                modifie = True

    if not companies:
        return None

    if modifie:
        cfg, _ = PlateformeConfig.objects.get_or_create(id=1)
        payload.setdefault("version", 3)
        payload.setdefault("schemaVersion", 3)
        payload.setdefault("darkMode", False)
        payload["platform"] = PlateformeConfigSerializer(cfg).data
        payload["companies"] = companies
        if not payload.get("activeCompanyId") or payload["activeCompanyId"] not in companies:
            if getattr(utilisateur, "last_active_company_id", None) and str(utilisateur.last_active_company_id) in companies:
                payload["activeCompanyId"] = str(utilisateur.last_active_company_id)
            else:
                payload["activeCompanyId"] = next(iter(companies))
        snap.schema_version = int(payload.get("schemaVersion") or 3)
        snap.payload = payload
        snap.save(update_fields=["schema_version", "payload", "updated_at"])
        return payload

    return payload


def synchroniser_langue_utilisateur_depuis_snapshot(utilisateur: Any, payload: dict[str, Any]) -> None:
    """Reporte la langue préférée choisie dans le snapshot vers Utilisateur.preferred_language."""
    if not utilisateur or not getattr(utilisateur, "is_authenticated", False):
        return
    companies = payload.get("companies")
    if not isinstance(companies, dict):
        return
    uid_str = str(utilisateur.id)
    email_u = (getattr(utilisateur, "email", "") or "").strip().lower()
    active_cid = str(payload.get("activeCompanyId") or "")
    ordre = [active_cid] + [cid for cid in companies if cid != active_cid]
    for cid in ordre:
        comp = companies.get(cid)
        if not isinstance(comp, dict):
            continue
        for u in comp.get("users") or []:
            if not isinstance(u, dict):
                continue
            if str(u.get("id") or "") == uid_str or (
                email_u and str(u.get("email") or "").strip().lower() == email_u
            ):
                pref = str(u.get("preferredLanguage") or "").strip().lower()
                if pref in {"fr", "en", "ht", "es"} and getattr(utilisateur, "preferred_language", "") != pref:
                    utilisateur.preferred_language = pref
                    utilisateur.save(update_fields=["preferred_language"])
                return

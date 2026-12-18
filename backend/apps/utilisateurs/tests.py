"""Tests isolés (sans e-mails réels) pour les invitations, le RBAC et la réinitialisation de mot de passe."""
import uuid
from datetime import timedelta

from django.core import mail
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient, APITestCase

from apps.noyau.models import Entreprise, EspaceSnapshot
from apps.utilisateurs.models import InvitationUtilisateur, MembreEntreprise, Utilisateur


@override_settings(
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
    DEFAULT_FROM_EMAIL="noreply@clairlivre.test",
)
class InvitationsEtRbacTests(APITestCase):
    def setUp(self):
        self.entreprise_a = Entreprise.objects.create(
            name="Société Alpha",
            primary_currency="USD",
        )
        self.entreprise_b = Entreprise.objects.create(
            name="Société Beta",
            primary_currency="USD",
        )

        self.owner = Utilisateur.objects.create_user(
            email="owner@alpha.test",
            password="OwnerPassword!2026",
            full_name="Alice Propriétaire",
        )
        self.membre_owner = MembreEntreprise.objects.create(
            utilisateur=self.owner,
            entreprise=self.entreprise_a,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )

        self.admin = Utilisateur.objects.create_user(
            email="admin@alpha.test",
            password="AdminPassword!2026",
            full_name="Bruno Admin",
        )
        self.membre_admin = MembreEntreprise.objects.create(
            utilisateur=self.admin,
            entreprise=self.entreprise_a,
            role=MembreEntreprise.Role.ADMINISTRATEUR,
            is_active=True,
        )

        self.employe = Utilisateur.objects.create_user(
            email="employe@alpha.test",
            password="EmployePassword!2026",
            full_name="Claire Employée",
        )
        self.membre_employe = MembreEntreprise.objects.create(
            utilisateur=self.employe,
            entreprise=self.entreprise_a,
            role=MembreEntreprise.Role.EMPLOYE,
            is_active=True,
        )

        self.autre_user = Utilisateur.objects.create_user(
            email="membre@beta.test",
            password="BetaPassword!2026",
            full_name="David Beta",
        )
        self.membre_autre = MembreEntreprise.objects.create(
            utilisateur=self.autre_user,
            entreprise=self.entreprise_b,
            role=MembreEntreprise.Role.EMPLOYE,
            is_active=True,
        )

        # Snapshot initial avec un identifiant historique usr_... pour l'employé d'Alpha
        self.legacy_emp_id = "usr_legacy_alpha_001"
        self.legacy_beta_id = "usr_legacy_beta_999"
        EspaceSnapshot.objects.update_or_create(
            id=1,
            defaults={
                "schema_version": 3,
                "payload": {
                    "version": 3,
                    "schemaVersion": 3,
                    "activeCompanyId": str(self.entreprise_a.id),
                    "darkMode": False,
                    "companies": {
                        str(self.entreprise_a.id): {
                            "settings": {"id": str(self.entreprise_a.id), "name": "Société Alpha"},
                            "users": [
                                {
                                    "id": str(self.owner.id),
                                    "name": self.owner.full_name,
                                    "email": self.owner.email,
                                    "role": "Propriétaire",
                                    "isActive": True,
                                },
                                {
                                    "id": self.legacy_emp_id,
                                    "name": self.employe.full_name,
                                    "email": self.employe.email,
                                    "role": "Employé",
                                    "isActive": True,
                                },
                            ],
                            "invitations": [],
                            "salesDocuments": [],
                            "accountantComments": [],
                            "accountantChecklist": [],
                            "auditLogs": [],
                        },
                        str(self.entreprise_b.id): {
                            "settings": {"id": str(self.entreprise_b.id), "name": "Société Beta"},
                            "users": [
                                {
                                    "id": self.legacy_beta_id,
                                    "name": self.autre_user.full_name,
                                    "email": self.autre_user.email,
                                    "role": "Employé",
                                    "isActive": True,
                                }
                            ],
                            "invitations": [],
                            "salesDocuments": [],
                            "accountantComments": [],
                            "accountantChecklist": [],
                            "auditLogs": [],
                        },
                    },
                },
            },
        )

        self.client_owner = APIClient()
        self.client_owner.force_authenticate(user=self.owner)
        self.headers_a = {"HTTP_X_COMPANY_ID": str(self.entreprise_a.id)}

    def test_connexion_ne_renvoie_que_les_entreprises_rattachees(self):
        response = APIClient().post(
            "/api/v1/auth/connexion/",
            {"identifier": self.owner.email, "password": "OwnerPassword!2026"},
            format="json",
        )

        self.assertEqual(response.status_code, 200)
        workspace = response.data["workspace"]
        self.assertEqual(set(workspace["companies"]), {str(self.entreprise_a.id)})
        self.assertEqual(workspace["activeCompanyId"], str(self.entreprise_a.id))

    def test_connexion_locale_ignore_un_ancien_jeton_bearer_invalide(self):
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION="Bearer stale-session-token")

        response = client.post(
            "/api/v1/auth/connexion/",
            {"identifier": self.owner.email, "password": "OwnerPassword!2026"},
            format="json",
        )

        self.assertEqual(response.status_code, 200)

    def test_invitation_cabinet_persistee_email_locmem_et_doublon_bloque(self):
        mail.outbox.clear()
        res = self.client_owner.post(
            "/api/v1/auth/invitations/",
            {"email": "cabinet.cpa@example.test", "role": "Comptable externe"},
            format="json",
            **self.headers_a,
        )
        self.assertEqual(res.status_code, 201)
        self.assertTrue(res.data.get("ok"))
        inv_data = res.data.get("invitation") or {}
        self.assertEqual(inv_data.get("role"), "Comptable externe")
        self.assertTrue(
            InvitationUtilisateur.objects.filter(
                entreprise=self.entreprise_a,
                email="cabinet.cpa@example.test",
                role="Comptable externe",
                status="en_attente",
            ).exists()
        )
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("cabinet.cpa@example.test", mail.outbox[0].to)

        # Doublon en attente refusé (400)
        res_dup = self.client_owner.post(
            "/api/v1/auth/invitations/",
            {"email": "cabinet.cpa@example.test", "role": "Comptable externe"},
            format="json",
            **self.headers_a,
        )
        self.assertEqual(res_dup.status_code, 400)

    def test_acceptation_invitation_simplifiee_2_champs_et_rbac_comptable_externe(self):
        res_inv = self.client_owner.post(
            "/api/v1/auth/invitations/",
            {
                "email": "cpa.externe@example.test",
                "recipientName": "Cabinet Révision",
                "role": "Comptable externe",
            },
            format="json",
            **self.headers_a,
        )
        self.assertEqual(res_inv.status_code, 201)
        code = res_inv.data["invitation"]["code"]

        anon = APIClient()
        # Mot de passe trop court (< 8 car.) refusé pour un nouveau compte
        res_short = anon.post(
            "/api/v1/auth/invitation/",
            {"codeOrEmail": code, "password": "Ab1!"},
            format="json",
        )
        self.assertEqual(res_short.status_code, 400)

        # Acceptation valide avec UNIQUEMENT codeOrEmail + password
        res_ok = anon.post(
            "/api/v1/auth/invitation/",
            {"codeOrEmail": code, "password": "CabinetSecure!2026"},
            format="json",
        )
        self.assertIn(res_ok.status_code, (200, 201))
        self.assertTrue(res_ok.data.get("ok"))

        cpa = Utilisateur.objects.get(email="cpa.externe@example.test")
        membre_cpa = MembreEntreprise.objects.get(utilisateur=cpa, entreprise=self.entreprise_a)
        self.assertEqual(membre_cpa.role, MembreEntreprise.Role.COMPTABLE_EXTERNE)

        client_cpa = APIClient()
        client_cpa.force_authenticate(user=cpa)

        # Comptable externe ne peut PAS inviter un utilisateur
        res_forbid_inv = client_cpa.post(
            "/api/v1/auth/invitations/",
            {"email": "intrus@example.test", "role": "Administrateur"},
            format="json",
            **self.headers_a,
        )
        self.assertEqual(res_forbid_inv.status_code, 403)

        # Comptable externe ne peut PAS modifier salesDocuments ni users via snapshot PUT
        snapshot_response = client_cpa.get("/api/v1/noyau/espace/", **self.headers_a)
        self.assertEqual(snapshot_response.status_code, 200, snapshot_response.data)
        snap = snapshot_response.data["workspace"]
        snap_facture = {
            **snap,
            "companies": {
                str(self.entreprise_a.id): {
                    **snap["companies"][str(self.entreprise_a.id)],
                    "salesDocuments": [{"id": "inv_hack", "number": "FAC-HACK"}],
                },
            },
        }
        res_forbid_sales = client_cpa.put(
            "/api/v1/noyau/espace/",
            {"workspace": snap_facture},
            format="json",
            **self.headers_a,
        )
        self.assertEqual(res_forbid_sales.status_code, 400)

        # Comptable externe PEUT ajouter un commentaire de révision
        snap_comment = {
            **snap,
            "companies": {
                str(self.entreprise_a.id): {
                    **snap["companies"][str(self.entreprise_a.id)],
                    "accountantComments": [
                        {
                            "id": "acm_1",
                            "targetType": "Transaction",
                            "targetId": "FAC-1",
                            "targetLabel": "FAC-1",
                            "authorName": "Cabinet Révision",
                            "message": "Pièce justificative demandée.",
                            "isResolved": False,
                        }
                    ],
                },
            },
        }
        res_allow_comment = client_cpa.put(
            "/api/v1/noyau/espace/",
            {"workspace": snap_comment},
            format="json",
            **self.headers_a,
        )
        self.assertEqual(
            res_allow_comment.status_code,
            200,
            res_allow_comment.data,
        )

    def test_reinitialisation_mdp_uuid_et_identifiant_historique_usr(self):
        # 1. Par identifiant historique usr_... résolu dans l'entreprise active
        cv_avant = self.employe.credential_version
        res_legacy = self.client_owner.post(
            f"/api/v1/auth/membres/{self.legacy_emp_id}/reinitialiser-mot-de-passe/",
            {
                "mode": "temp_password",
                "temporaryPassword": "TempLegacy!2026",
                "mustChangePassword": True,
            },
            format="json",
            **self.headers_a,
        )
        self.assertEqual(res_legacy.status_code, 200)
        self.employe.refresh_from_db()
        self.assertTrue(self.employe.check_password("TempLegacy!2026"))
        self.assertEqual(self.employe.credential_version, cv_avant + 1)

        # 2. Par UUID de MembreEntreprise
        res_uuid = self.client_owner.post(
            f"/api/v1/auth/membres/{self.membre_employe.id}/reinitialiser-mot-de-passe/",
            {"mode": "temp_password", "temporaryPassword": "TempMemberUuid!2026"},
            format="json",
            **self.headers_a,
        )
        self.assertEqual(res_uuid.status_code, 200)
        self.employe.refresh_from_db()
        self.assertTrue(self.employe.check_password("TempMemberUuid!2026"))

        # 3. Par UUID d'Utilisateur
        res_user_uuid = self.client_owner.post(
            f"/api/v1/auth/membres/{self.employe.id}/reinitialiser-mot-de-passe/",
            {"mode": "temp_password", "temporaryPassword": "TempUserUuid!2026"},
            format="json",
            **self.headers_a,
        )
        self.assertEqual(res_user_uuid.status_code, 200)
        self.employe.refresh_from_db()
        self.assertTrue(self.employe.check_password("TempUserUuid!2026"))

    def test_reinitialisation_mdp_echecs_sans_500_ni_alteration(self):
        hash_emp_avant = self.employe.password
        cv_emp_avant = self.employe.credential_version
        hash_beta_avant = self.autre_user.password
        cv_beta_avant = self.autre_user.credential_version
        hash_owner_avant = self.owner.password
        cv_owner_avant = self.owner.credential_version

        # Identifiant malformé -> 400 (jamais 500)
        res_bad = self.client_owner.post(
            "/api/v1/auth/membres/bad$id!chars/reinitialiser-mot-de-passe/",
            {"mode": "temp_password", "temporaryPassword": "ValidPass!2026"},
            format="json",
            **self.headers_a,
        )
        self.assertEqual(res_bad.status_code, 400)

        # Identifiant usr_... inconnu -> 404 (jamais 500)
        res_unknown = self.client_owner.post(
            "/api/v1/auth/membres/usr_inexistant_123/reinitialiser-mot-de-passe/",
            {"mode": "temp_password", "temporaryPassword": "ValidPass!2026"},
            format="json",
            **self.headers_a,
        )
        self.assertEqual(res_unknown.status_code, 404)

        # Isolation multi-entreprises : UUID et usr_... de Beta refusés depuis Alpha -> 404
        res_cross_uuid = self.client_owner.post(
            f"/api/v1/auth/membres/{self.membre_autre.id}/reinitialiser-mot-de-passe/",
            {"mode": "temp_password", "temporaryPassword": "ValidPass!2026"},
            format="json",
            **self.headers_a,
        )
        self.assertEqual(res_cross_uuid.status_code, 404)

        res_cross_legacy = self.client_owner.post(
            f"/api/v1/auth/membres/{self.legacy_beta_id}/reinitialiser-mot-de-passe/",
            {"mode": "temp_password", "temporaryPassword": "ValidPass!2026"},
            format="json",
            **self.headers_a,
        )
        self.assertEqual(res_cross_legacy.status_code, 404)

        # UUID aléatoire -> 404
        res_rand = self.client_owner.post(
            f"/api/v1/auth/membres/{uuid.uuid4()}/reinitialiser-mot-de-passe/",
            {"mode": "temp_password", "temporaryPassword": "ValidPass!2026"},
            format="json",
            **self.headers_a,
        )
        self.assertEqual(res_rand.status_code, 404)

        # RBAC : un Administrateur ne peut pas réinitialiser le Propriétaire -> 403
        client_admin = APIClient()
        client_admin.force_authenticate(user=self.admin)
        res_admin_owner = client_admin.post(
            f"/api/v1/auth/membres/{self.owner.id}/reinitialiser-mot-de-passe/",
            {"mode": "temp_password", "temporaryPassword": "HackOwner!2026"},
            format="json",
            **self.headers_a,
        )
        self.assertEqual(res_admin_owner.status_code, 403)

        # RBAC : un Employé ne peut réinitialiser personne -> 403
        client_emp = APIClient()
        client_emp.force_authenticate(user=self.employe)
        res_emp = client_emp.post(
            f"/api/v1/auth/membres/{self.admin.id}/reinitialiser-mot-de-passe/",
            {"mode": "temp_password", "temporaryPassword": "HackAdmin!2026"},
            format="json",
            **self.headers_a,
        )
        self.assertEqual(res_emp.status_code, 403)

        # Mot de passe faible -> 400
        res_weak = self.client_owner.post(
            f"/api/v1/auth/membres/{self.legacy_emp_id}/reinitialiser-mot-de-passe/",
            {"mode": "temp_password", "temporaryPassword": "123"},
            format="json",
            **self.headers_a,
        )
        self.assertEqual(res_weak.status_code, 400)

        # Aucun mot de passe ni credential_version n'a changé
        self.employe.refresh_from_db()
        self.autre_user.refresh_from_db()
        self.owner.refresh_from_db()
        self.assertEqual(self.employe.password, hash_emp_avant)
        self.assertEqual(self.employe.credential_version, cv_emp_avant)
        self.assertEqual(self.autre_user.password, hash_beta_avant)
        self.assertEqual(self.autre_user.credential_version, cv_beta_avant)
        self.assertEqual(self.owner.password, hash_owner_avant)
        self.assertEqual(self.owner.credential_version, cv_owner_avant)

    def test_creation_directe_temporaire_login_et_changement_obligatoire(self):
        res_create = self.client_owner.post(
            "/api/v1/auth/membres/creer/",
            {
                "fullName": "Nouveau Membre QA",
                "email": "temp.member@alpha.test",
                "username": "temp_member_alpha",
                "role": MembreEntreprise.Role.EMPLOYE,
                "temporaryPassword": "Temporaire!2026",
                "mustChangePassword": True,
            },
            format="json",
            **self.headers_a,
        )
        self.assertEqual(res_create.status_code, 201, res_create.data)
        membre = Utilisateur.objects.get(email="temp.member@alpha.test")
        self.assertTrue(membre.must_change_password)
        self.assertTrue(membre.check_password("Temporaire!2026"))

        login = APIClient()
        res_login = login.post(
            "/api/v1/auth/connexion/",
            {"identifier": membre.email, "password": "Temporaire!2026"},
            format="json",
        )
        self.assertEqual(res_login.status_code, 200, res_login.data)
        self.assertTrue(res_login.data["mustChangePassword"])
        access = res_login.data.get("sessionToken") or res_login.data.get("access")
        self.assertTrue(access)

        login.credentials(HTTP_AUTHORIZATION=f"Bearer {access}")
        res_change = login.post(
            "/api/v1/auth/mot-de-passe/",
            {
                "currentPassword": "Temporaire!2026",
                "newPassword": "NouveauMotDePasse!2026",
                "revokeOtherSessions": True,
            },
            format="json",
        )
        self.assertEqual(res_change.status_code, 200, res_change.data)
        membre.refresh_from_db()
        self.assertFalse(membre.must_change_password)
        self.assertTrue(membre.check_password("NouveauMotDePasse!2026"))

    def test_reinitialisation_temporaire_membre_uuid_actuel(self):
        res_reset = self.client_owner.post(
            f"/api/v1/auth/membres/{self.membre_employe.id}/reinitialiser-mot-de-passe/",
            {
                "mode": "temp_password",
                "temporaryPassword": "GestionMdp!2026",
                "mustChangePassword": True,
                "revokeSessions": True,
            },
            format="json",
            **self.headers_a,
        )
        self.assertEqual(res_reset.status_code, 200, res_reset.data)
        self.employe.refresh_from_db()
        self.assertTrue(self.employe.check_password("GestionMdp!2026"))
        self.assertTrue(self.employe.must_change_password)

    def test_invitations_snapshot_reconciliees_depuis_sql(self):
        inv = InvitationUtilisateur.objects.create(
            entreprise=self.entreprise_a,
            code="INV-SQL-CANONIQUE",
            email="invite.snapshot@alpha.test",
            recipient_name="Invite SQL",
            role=MembreEntreprise.Role.COMPTABLE,
            invited_by_name=self.owner.full_name,
            expires_at=timezone.now() + timedelta(days=7),
            status=InvitationUtilisateur.Statut.ACCEPTEE,
        )
        snap = EspaceSnapshot.objects.get(pk=1)
        cid = str(self.entreprise_a.id)
        company = snap.payload["companies"][cid]
        company["invitations"] = [
            {
                "id": str(inv.id),
                "code": inv.code,
                "email": inv.email,
                "recipientName": inv.recipient_name,
                "role": inv.role,
                "status": InvitationUtilisateur.Statut.EN_ATTENTE,
            }
        ]
        snap.save(update_fields=["payload"])

        response = self.client_owner.get(
            "/api/v1/noyau/espace/",
            format="json",
            **self.headers_a,
        )
        self.assertEqual(response.status_code, 200)
        invitations = response.data["workspace"]["companies"][cid]["invitations"]
        invitation = next((item for item in invitations if item.get("code") == inv.code), None)
        self.assertIsNotNone(invitation)
        self.assertEqual(invitation["status"], InvitationUtilisateur.Statut.ACCEPTEE)
        self.assertFalse(invitation["hasActiveMembership"])
        self.assertNotIn(
            inv.email,
            [
                utilisateur.get("email")
                for utilisateur in response.data["workspace"]["companies"][cid].get("users", [])
                if isinstance(utilisateur, dict)
            ],
        )

    def test_suppression_membre_reconcilie_snapshot_et_rafraichissement_espace(self):
        snap = EspaceSnapshot.objects.get(pk=1)
        cid = str(self.entreprise_a.id)
        company = snap.payload["companies"][cid]
        company.setdefault("users", [])
        company["users"].append(
            {
                "id": str(self.employe.id),
                "name": self.employe.full_name,
                "email": self.employe.email,
                "role": "Employé",
                "isActive": True,
            }
        )
        snap.save(update_fields=["payload"])

        res_delete = self.client_owner.delete(
            f"/api/v1/auth/membres/{self.membre_employe.id}/",
            format="json",
            **self.headers_a,
        )
        self.assertIn(res_delete.status_code, (200, 204), res_delete.data)

        self.membre_employe.refresh_from_db()
        self.assertFalse(self.membre_employe.is_active)

        res_members = self.client_owner.get(
            "/api/v1/auth/membres/",
            format="json",
            **self.headers_a,
        )
        self.assertEqual(res_members.status_code, 200)
        member_ids = {
            str(item.get("id"))
            for item in (res_members.data.get("results", res_members.data) if isinstance(res_members.data, dict) else res_members.data)
        }
        self.assertNotIn(str(self.membre_employe.id), member_ids)

        res_space = self.client_owner.get(
            "/api/v1/noyau/espace/",
            format="json",
            **self.headers_a,
        )
        self.assertEqual(res_space.status_code, 200)
        users = res_space.data["workspace"]["companies"][cid]["users"]
        self.assertNotIn(self.employe.email, [u.get("email") for u in users])

        res_space_again = self.client_owner.get(
            "/api/v1/noyau/espace/",
            format="json",
            **self.headers_a,
        )
        users_again = res_space_again.data["workspace"]["companies"][cid]["users"]
        self.assertNotIn(self.employe.email, [u.get("email") for u in users_again])

    def test_acceptation_invitation_compte_existant_exige_bon_mot_de_passe(self):
        inv = InvitationUtilisateur.objects.create(
            entreprise=self.entreprise_a,
            code="INV-EXIST-2026",
            email=self.autre_user.email,
            recipient_name=self.autre_user.full_name,
            role=MembreEntreprise.Role.COMPTABLE_EXTERNE,
            invited_by_name=self.owner.full_name,
            expires_at=timezone.now() + timedelta(days=7),
            status="en_attente",
        )
        anon = APIClient()
        res_wrong = anon.post(
            "/api/v1/auth/invitation/",
            {"codeOrEmail": inv.code, "password": "MauvaisPassword!2026"},
            format="json",
        )
        self.assertEqual(res_wrong.status_code, 400)
        self.assertFalse(
            MembreEntreprise.objects.filter(
                utilisateur=self.autre_user, entreprise=self.entreprise_a
            ).exists()
        )
        res_right = anon.post(
            "/api/v1/auth/invitation/",
            {"codeOrEmail": inv.code, "password": "BetaPassword!2026"},
            format="json",
        )
        self.assertIn(res_right.status_code, (200, 201))
        self.assertTrue(
            MembreEntreprise.objects.filter(
                utilisateur=self.autre_user,
                entreprise=self.entreprise_a,
                role=MembreEntreprise.Role.COMPTABLE_EXTERNE,
            ).exists()
        )

    @override_settings(DEBUG=False, ALLOW_DEMO_QUICK_LOGIN=False)
    def test_connexion_rapide_indisponible_ne_revele_pas_les_parametres_debug(self):
        response = self.client.post(
            "/api/v1/auth/connexion-rapide/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.data["error"], "Connexion indisponible.")
        self.assertNotIn("DJANGO_DEBUG", response.data["error"])
        self.assertNotIn("ALLOW_DEMO_QUICK_LOGIN", response.data["error"])

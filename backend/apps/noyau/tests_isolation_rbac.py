"""Regression tests for snapshot tenant isolation, RBAC, and assistant authentication."""
from copy import deepcopy
from datetime import date
from unittest.mock import patch

from django.test import override_settings
from rest_framework import status
from rest_framework.test import APIClient, APITestCase
from rest_framework_simplejwt.tokens import AccessToken

from apps.noyau.models import Entreprise, EspaceSnapshot, PeriodeFiscale
from apps.utilisateurs.models import MembreEntreprise, Utilisateur


class IsolationSessionEtRbacTests(APITestCase):
    def setUp(self):
        self.ent_a = Entreprise.objects.create(name="Entreprise Alpha", primary_currency="HTG")
        self.ent_b = Entreprise.objects.create(name="Entreprise Beta", primary_currency="USD")

        self.proprio_a = Utilisateur.objects.create_user(
            email="proprio@alpha.test", full_name="Propriétaire Alpha"
        )
        MembreEntreprise.objects.create(
            utilisateur=self.proprio_a,
            entreprise=self.ent_a,
            role=MembreEntreprise.Role.PROPRIETAIRE,
        )

        self.lecture_a = Utilisateur.objects.create_user(
            email="lecture@alpha.test", full_name="Lecteur Alpha"
        )
        MembreEntreprise.objects.create(
            utilisateur=self.lecture_a,
            entreprise=self.ent_a,
            role=MembreEntreprise.Role.LECTURE_SEULE,
        )

        self.caissier_a = Utilisateur.objects.create_user(
            email="caissier@alpha.test", full_name="Caissier Alpha"
        )
        MembreEntreprise.objects.create(
            utilisateur=self.caissier_a,
            entreprise=self.ent_a,
            role=MembreEntreprise.Role.CAISSIER,
        )

        EspaceSnapshot.objects.create(
            id=1,
            payload={
                "version": 3,
                "schemaVersion": 3,
                "activeCompanyId": str(self.ent_b.id),
                "companies": {
                    str(self.ent_a.id): {
                        "settings": {"name": self.ent_a.name, "city": "Port-au-Prince"},
                        "users": [
                            {
                                "id": str(self.proprio_a.id),
                                "email": self.proprio_a.email,
                                "role": MembreEntreprise.Role.PROPRIETAIRE,
                                "isActive": True,
                            }
                        ],
                    },
                    str(self.ent_b.id): {
                        "settings": {"name": self.ent_b.name, "privateMarker": "beta-only"},
                        "users": [
                            {
                                "id": str(self.proprio_a.id),
                                "email": self.proprio_a.email,
                                "role": MembreEntreprise.Role.PROPRIETAIRE,
                                "isActive": True,
                            }
                        ],
                    },
                },
            },
        )

    def _client_as(self, user, company=None):
        client = APIClient()
        client.force_authenticate(user=user)
        if company is not None:
            client.credentials(HTTP_X_COMPANY_ID=str(company.id))
        return client

    def test_snapshot_get_filters_global_snapshot_and_rejects_foreign_company(self):
        client = self._client_as(self.proprio_a)
        response = client.get("/api/v1/noyau/espace/")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        companies = response.data["workspace"]["companies"]
        self.assertEqual(set(companies), {str(self.ent_a.id)})
        self.assertNotIn("beta-only", str(response.data))
        self.assertEqual(response.data["workspace"]["activeCompanyId"], str(self.ent_a.id))

        foreign = client.get(f"/api/v1/noyau/espace/?entreprise={self.ent_b.id}")
        self.assertEqual(foreign.status_code, status.HTTP_404_NOT_FOUND)

    def test_snapshot_put_cannot_mutate_foreign_company(self):
        client = self._client_as(self.proprio_a)
        before = EspaceSnapshot.objects.get(pk=1).payload
        response = client.put(
            "/api/v1/noyau/espace/",
            {
                "workspace": {
                    "companies": {
                        str(self.ent_b.id): {
                            "settings": {"name": "Overwritten by Alpha"},
                            "users": [],
                        }
                    }
                }
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(EspaceSnapshot.objects.get(pk=1).payload, before)

    def test_scoped_snapshot_update_preserves_other_company(self):
        client = self._client_as(self.proprio_a)
        alpha = EspaceSnapshot.objects.get(pk=1).payload["companies"][str(self.ent_a.id)]
        alpha["settings"]["city"] = "Cap-Haïtien"
        response = client.put(
            "/api/v1/noyau/espace/",
            {
                "workspace": {
                    "version": 3,
                    "schemaVersion": 3,
                    "activeCompanyId": str(self.ent_a.id),
                    "companies": {str(self.ent_a.id): alpha},
                }
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        payload = EspaceSnapshot.objects.get(pk=1).payload
        self.assertEqual(payload["companies"][str(self.ent_a.id)]["settings"]["city"], "Cap-Haïtien")
        self.assertEqual(
            payload["companies"][str(self.ent_b.id)]["settings"]["privateMarker"],
            "beta-only",
        )

    def test_revoked_membership_cannot_be_restored_by_stale_snapshot_user(self):
        client = self._client_as(self.proprio_a)
        response = client.post(
            "/api/v1/assistant/question/",
            {"question": "Quel est mon solde ?", "companyId": str(self.ent_b.id)},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_cross_company_company_resource_is_hidden_for_read_update_delete(self):
        client = self._client_as(self.proprio_a, self.ent_a)
        url = f"/api/v1/noyau/entreprises/{self.ent_b.id}/"

        self.assertEqual(client.get(url).status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(
            client.patch(url, {"name": "Compromised"}, format="json").status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(client.delete(url).status_code, status.HTTP_404_NOT_FOUND)
        self.assertTrue(Entreprise.objects.filter(pk=self.ent_b.id).exists())

    def test_read_only_cannot_write_and_cashier_cannot_change_company_settings(self):
        readonly_client = self._client_as(self.lecture_a, self.ent_a)
        response = readonly_client.put(
            "/api/v1/noyau/espace/",
            {
                "workspace": {
                    "companies": {
                        str(self.ent_a.id): {
                            "settings": {"name": self.ent_a.name, "city": "Changed"},
                            "users": [
                                {
                                    "id": str(self.lecture_a.id),
                                    "email": self.lecture_a.email,
                                    "role": MembreEntreprise.Role.LECTURE_SEULE,
                                    "isActive": True,
                                }
                            ],
                        }
                    }
                }
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

        cashier_client = self._client_as(self.caissier_a, self.ent_a)
        response = cashier_client.patch(
            f"/api/v1/noyau/entreprises/{self.ent_a.id}/",
            {"expense_approval_threshold_cents": 1},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_snapshot_put_cannot_unlock_period_and_post_into_it_in_one_request(self):
        period = PeriodeFiscale.objects.create(
            entreprise=self.ent_a,
            name="Exercice verrouillé",
            start_date=date(2026, 7, 1),
            end_date=date(2027, 6, 30),
            is_locked=True,
        )
        snapshot = EspaceSnapshot.objects.get(pk=1)
        company_id = str(self.ent_a.id)
        company = snapshot.payload["companies"][company_id]
        company["fiscalPeriods"] = [
            {
                "id": str(period.id),
                "name": period.name,
                "startDate": period.start_date.isoformat(),
                "endDate": period.end_date.isoformat(),
                "isLocked": True,
            }
        ]
        snapshot.save(update_fields=["payload", "updated_at"])
        company_modified = deepcopy(company)
        company_modified["fiscalPeriods"][0]["isLocked"] = False
        company_modified["journalEntries"] = [
            {
                "id": "entry-locked-period",
                "date": "2026-12-06",
                "lines": [
                    {"debitCents": 100, "creditCents": 0},
                    {"debitCents": 0, "creditCents": 100},
                ],
            }
        ]

        response = self._client_as(self.proprio_a, self.ent_a).put(
            "/api/v1/noyau/espace/",
            {"workspace": {"companies": {company_id: company_modified}}},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("données financières", str(response.data))
        persisted = EspaceSnapshot.objects.get(pk=1).payload["companies"][company_id]
        self.assertEqual(persisted["fiscalPeriods"][0]["isLocked"], True)
        self.assertEqual(persisted.get("journalEntries", []), [])

        company_locked = deepcopy(company)
        company_locked["journalEntries"] = [
            {
                "id": "entry-in-locked-period",
                "date": "2026-12-06",
                "lines": [
                    {"debitCents": 100, "creditCents": 0},
                    {"debitCents": 0, "creditCents": 100},
                ],
            }
        ]
        company_locked["journalEntries"] = deepcopy(company_modified["journalEntries"])
        response = self._client_as(self.proprio_a, self.ent_a).put(
            "/api/v1/noyau/espace/",
            {"workspace": {"companies": {company_id: company_locked}}},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("données financières", str(response.data))

    def test_owner_unlock_endpoint_updates_database_and_snapshot(self):
        period = PeriodeFiscale.objects.create(
            entreprise=self.ent_a,
            name="Exercice à déverrouiller",
            start_date=date(2026, 7, 1),
            end_date=date(2027, 6, 30),
            is_locked=True,
        )
        company_id = str(self.ent_a.id)
        snapshot = EspaceSnapshot.objects.get(pk=1)
        company = snapshot.payload["companies"][company_id]
        company["fiscalPeriods"] = [
            {
                "id": str(period.id),
                "name": period.name,
                "startDate": period.start_date.isoformat(),
                "endDate": period.end_date.isoformat(),
                "isLocked": True,
            }
        ]
        snapshot.save(update_fields=["payload", "updated_at"])

        response = self._client_as(self.proprio_a, self.ent_a).post(
            f"/api/v1/noyau/periodes-fiscales/{period.id}/verrouiller/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertFalse(PeriodeFiscale.objects.get(pk=period.id).is_locked)
        self.assertFalse(
            EspaceSnapshot.objects.get(pk=1).payload["companies"][company_id]["fiscalPeriods"][0]["isLocked"]
        )

    def test_cashier_cannot_change_fiscal_periods_through_snapshot(self):
        period = PeriodeFiscale.objects.create(
            entreprise=self.ent_a,
            name="Exercice ouvert",
            start_date=date(2026, 7, 1),
            end_date=date(2027, 6, 30),
            is_locked=False,
        )
        snapshot = EspaceSnapshot.objects.get(pk=1)
        company_id = str(self.ent_a.id)
        company = snapshot.payload["companies"][company_id]
        company["fiscalPeriods"] = [
            {
                "id": str(period.id),
                "name": period.name,
                "startDate": period.start_date.isoformat(),
                "endDate": period.end_date.isoformat(),
                "isLocked": False,
            }
        ]
        snapshot.save(update_fields=["payload", "updated_at"])
        company_modified = deepcopy(company)
        company_modified["fiscalPeriods"][0]["isLocked"] = True

        response = self._client_as(self.caissier_a, self.ent_a).put(
            "/api/v1/noyau/espace/",
            {"workspace": {"companies": {company_id: company_modified}}},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertIn("seuls les rôles comptables", str(response.data))

    def test_snapshot_and_assistant_require_authentication(self):
        anonymous = APIClient()
        self.assertEqual(
            anonymous.get("/api/v1/noyau/espace/").status_code,
            status.HTTP_401_UNAUTHORIZED,
        )
        self.assertEqual(
            anonymous.post(
                "/api/v1/assistant/question/",
                {"question": "Quel est mon solde ?"},
                format="json",
            ).status_code,
            status.HTTP_401_UNAUTHORIZED,
        )

    @override_settings(GEMINI_API_KEY="qa-test-key")
    def test_assistant_accepts_valid_bearer_and_httponly_cookie_sessions(self):
        for auth_transport in ("bearer", "cookie"):
            client = APIClient()
            token = AccessToken.for_user(self.proprio_a)
            token["credential_version"] = self.proprio_a.credential_version
            if auth_transport == "bearer":
                client.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
            else:
                client.cookies["cl_access"] = str(token)

            with patch("apps.noyau.views_assistant._appeler_gemini_rest", return_value="Réponse QA"):
                response = client.post(
                    "/api/v1/assistant/question/",
                    {"question": "Quel est mon solde ?", "companyId": str(self.ent_a.id)},
                    format="json",
                )

            self.assertEqual(response.status_code, status.HTTP_200_OK, auth_transport)
            self.assertEqual(response.data["answer"], "Réponse QA")

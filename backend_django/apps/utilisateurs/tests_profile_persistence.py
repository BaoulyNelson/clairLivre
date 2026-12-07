from rest_framework.test import APITestCase, APIClient

from apps.noyau.models import EspaceSnapshot, Entreprise
from apps.noyau.services_snapshot import assurer_entreprises_utilisateur_dans_snapshot
from apps.utilisateurs.models import MembreEntreprise, Utilisateur


class ProfileAvatarPersistenceTests(APITestCase):
    def setUp(self):
        self.entreprise = Entreprise.objects.create(name="Profil Avatar", primary_currency="USD")
        self.user = Utilisateur.objects.create_user(
            email="avatar.persist@audit.test",
            password="AvatarPersist!2026",
            full_name="Avatar Persist",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.user,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.EMPLOYE,
            is_active=True,
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)
        self.client.credentials(HTTP_X_COMPANY_ID=str(self.entreprise.id))

    def test_avatar_persists_in_database_profile_and_snapshot(self):
        avatar = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gJ/n7WZqAAAAABJRU5ErkJggg=="
        response = self.client.patch(
            "/api/v1/auth/profil/",
            {"avatarDataUrl": avatar, "name": "Avatar Persist"},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.user.refresh_from_db()
        self.assertEqual(self.user.avatar_data_url, avatar)

        get_response = self.client.get("/api/v1/auth/profil/")
        self.assertEqual(get_response.status_code, 200)
        self.assertEqual(get_response.data["avatar_data_url"], avatar)

        workspace = assurer_entreprises_utilisateur_dans_snapshot(
            self.user,
            list(self.user.appartenances.select_related("entreprise").filter(is_active=True)),
        )
        company = (workspace or {}).get("companies", {}).get(str(self.entreprise.id), {})
        found = next((u for u in company.get("users", []) if u.get("id") == str(self.user.id)), {})
        self.assertEqual(found.get("avatarDataUrl"), avatar)

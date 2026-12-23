# Backend Django & MySQL — ClairLivre

Backend **Django 5 + Django REST Framework + MySQL** de la plateforme **ClairLivre** (comptabilité en partie double, facturation multi-devises, gestion commerciale, stocks, achats, rapprochement bancaire, paie et projets pour PME).

Cette API REST stateless (`/api/v1/`) est conçue pour alimenter simultanément :
- l'application **Web** (React + Vite / serveur Express proxy),
- la version **PWA** installable,
- les applications **Bureau** (Electron / Tauri),
- les applications **Mobile** (Capacitor / React Native).

---

## 1. Pile technique

- **Langage & Framework** : Python 3.11+, Django `5.1`, Django REST Framework `3.15`
- **Base de données** : MySQL (`django.db.backends.mysql`) via `PyMySQL` + `cryptography` (`utf8mb4`, `STRICT_TRANS_TABLES`)
- **Authentification** : JWT Bearer (`djangorestframework-simplejwt` avec rotation et liste noire des refresh tokens) + vérification Google OAuth (`google-auth`)
- **Sécurité & Filtrage** : `django-cors-headers`, `django-filter`, isolation multi-entreprises (`X-Company-Id`), RBAC sur 9 rôles
- **Documentation API** : OpenAPI 3 & Swagger UI (`drf-spectacular`)
- **Serveur WSGI de production** : `gunicorn`

---

## 2. Arborescence du dossier `backend_django/`

```text
backend_django/
├── manage.py                     # CLI d'administration Django
├── requirements.txt              # Dépendances Python (Django, DRF, PyMySQL, JWT, etc.)
├── README.md                     # Documentation du backend
├── static/images/logo.png        # Logo statique de la plateforme
├── templates/admin/              # Gabarit d'administration Django
├── config/
│   ├── __init__.py               # Enregistrement automatique de PyMySQL comme MySQLdb
│   ├── settings.py               # Configuration MySQL, DRF, SimpleJWT, CORS/CSRF, médias
│   ├── urls.py                   # Routage racine (/clairLivre/, /api/v1/...)
│   ├── wsgi.py                   # Point d'entrée WSGI (Gunicorn)
│   └── asgi.py                   # Point d'entrée ASGI
└── apps/
    ├── noyau/                    # Plateforme, entreprises, snapshot, validations_dates, assistant IA, initialiser_plateforme
    ├── utilisateurs/             # Utilisateurs, 9 rôles RBAC, invitations, JWT révocable (credential_version), OTP SMS & Google OAuth
    ├── comptabilite/             # Plan comptable, écritures scellées, extourne, balance, budgets
    ├── ventes/                   # Clients, produits/kits, stocks, devis/factures, encaissements
    ├── achats/                   # Fournisseurs, commandes, réceptions 3-voies, dépenses, notes de frais
    ├── banque/                   # Comptes bancaires/caisses/Mobile Money, règles, rapprochements
    └── paie_projets/             # Employés, bulletins (ONA/OFATMA/IRI), congés, projets & temps
```

---

## 3. Prérequis & Base de données MySQL (`ClairLivre`)

Assurez-vous d'avoir installé **Python 3.11+** et un serveur **MySQL 8.0+** (ou MariaDB 10.6+) actif sur `127.0.0.1:3306`.

Créez la base de données MySQL en UTF-8 complet :

```sql
CREATE DATABASE IF NOT EXISTS ClairLivre
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;
```

---

## 4. Installation et lancement en local

### Linux / macOS

```bash
cd backend_django
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

### Windows (PowerShell)

```powershell
cd backend_django
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

### Configuration du fichier `.env`

Django charge `backend_django/.env` puis le `.env` à la racine du dépôt. Utilisez le `.env` racine commun au frontend et au backend, puis vérifiez et complétez les réglages nécessaires :

```env
DJANGO_DEBUG=true
DJANGO_SECRET_KEY=remplacez-par-une-cle-secrete-longue-et-aleatoire
DJANGO_ALLOWED_HOSTS=localhost,127.0.0.1

# Base de données MySQL
DB_ENGINE=django.db.backends.mysql
DB_NAME=ClairLivre
DB_USER=root
DB_PASSWORD=
DB_HOST=127.0.0.1
DB_PORT=3306

# Sécurité JWT & CORS (Web, PWA, Electron/Tauri, Mobile)
JWT_SIGNING_KEY=remplacez-par-une-autre-cle-secrete-jwt
CORS_ALLOWED_ORIGINS=http://localhost:3000,http://127.0.0.1:3000,capacitor://localhost,tauri://localhost
CSRF_TRUSTED_ORIGINS=http://localhost:3000,http://127.0.0.1:3000

# OAuth Google (optionnel pour vérification id_token côté serveur)
GOOGLE_CLIENT_ID=
```

### Génération des migrations, création de l'admin et démarrage

```bash
python manage.py makemigrations noyau utilisateurs comptabilite ventes achats banque paie_projets
python manage.py migrate
python manage.py initialiser_plateforme
# Ou manuellement : python manage.py createsuperuser
python manage.py runserver 0.0.0.0:8000
```

La commande `initialiser_plateforme` initialise `PlateformeConfig` et crée (ou réinitialise si `DJANGO_BOOTSTRAP_SUPERUSER_RESET_PASSWORD=true`) le superutilisateur lorsque `DJANGO_BOOTSTRAP_SUPERUSER_EMAIL` et `DJANGO_BOOTSTRAP_SUPERUSER_PASSWORD` sont renseignés dans le `.env` racine.

Le serveur API est accessible sur `http://127.0.0.1:8000` (santé : `GET /api/v1/sante/`).

### Lancement en production (Gunicorn)

```bash
export DJANGO_DEBUG=false
python manage.py collectstatic --noinput
gunicorn config.wsgi:application --bind 0.0.0.0:8000 --workers 4
```

---

## 5. Connexion avec le frontend ClairLivre

À la racine du dépôt, utilisez le même fichier `.env` pour relier l'application React à ce backend Django :

- **Via le proxy intégré (recommandé en dev)** :
  ```env
  DJANGO_API_TARGET=http://127.0.0.1:8000
  ```
- **Ou en appel direct cross-origin (Web / PWA / Tauri / Capacitor)** :
  ```env
  VITE_API_URL=http://127.0.0.1:8000
  ```

Lancez ensuite le serveur frontend (`npm run dev` sur le port `3000`). Toutes les requêtes `/api/v1/*` transiteront vers Django et MySQL `ClairLivre`.

Pour Google OAuth en local, gardez le même hôte dans `PUBLIC_APP_URL`, `GOOGLE_OAUTH_REDIRECT_URI` et l’URL du navigateur. `localhost` et `127.0.0.1` sont des hôtes distincts : un changement entre les deux empêche le navigateur d’envoyer les cookies de session après le retour OAuth.

---

## 6. Référence des endpoints API (`/api/v1/`)

### Système & Documentation
| Méthode | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/v1/sante/` | État de santé de l'API (`{"service": "clairlivre-django", "statut": "ok"}`) |
| `GET` | `/api/v1/geo-defaults/` | Valeurs régionales initiales détectées |
| `POST` | `/api/v1/assistant/question/` | Assistant comptable IA Gemini (authentifié, isolé par entreprise) |
| `GET` | `/api/v1/schema/` | Schéma OpenAPI 3 (JSON/YAML) |
| `GET` | `/api/v1/docs/` | Interface interactive Swagger UI |

### Authentification & Équipe (`/api/v1/auth/`)
| Méthode | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/v1/auth/connexion/` | Connexion par adresse e-mail **ou** nom d'utilisateur + mot de passe (JWT `access` / `refresh`) |
| `POST` | `/api/v1/auth/connexion-rapide/` | Connexion démo rapide (strictement si `DJANGO_DEBUG=true` et `ALLOW_DEMO_QUICK_LOGIN=true`, comptes non-admin) |
| `POST` | `/api/v1/auth/telephone/connexion/` | Étape 1 téléphone : vérifie téléphone vérifié + mot de passe, envoie OTP SMS et retourne `challenge_id` |
| `POST` | `/api/v1/auth/telephone/verifier-otp/` | Étape 2 téléphone : valide le code SMS à 6 chiffres et émet les jetons JWT |
| `POST` | `/api/v1/auth/telephone/renvoyer-otp/` | Renvoie un nouveau code OTP SMS (cooldown 60 s, invalide le précédent) |
| `POST` | `/api/v1/auth/email/envoyer-otp-inscription/` | Envoie le code de vérification e-mail avant l'inscription (SMTP Django, cooldown et limites de débit) |
| `POST` | `/api/v1/auth/email/verifier-otp-inscription/` | Vérifie le code et délivre la preuve à usage unique exigée pour l'inscription |
| `POST` | `/api/v1/auth/deconnexion/` | Mise sur liste noire du refresh token |
| `POST` | `/api/v1/auth/inscription/` | Création d'un compte et d'une nouvelle entreprise |
| `POST` | `/api/v1/auth/invitation/` | Acceptation d'invitation par code ou e-mail (`accepter-invitation/` alias) |
| `POST` | `/api/v1/auth/invitation/verifier/` | Vérification d'un code d'invitation |
| `GET` | `/api/v1/auth/mes-invitations/` | Liste des invitations en attente (`POST .../{id}/repondre/` pour accepter/refuser) |
| `POST` | `/api/v1/auth/google/` | Authentification Google OAuth (`id_token` vérifié serveur) |
| `POST` | `/api/v1/auth/mot-de-passe/` | Changement / définition de mot de passe (incrémente `credential_version`, révoque les anciens JWT et émet un jeton neuf) |
| `POST` | `/api/v1/auth/mot-de-passe/oublie/` | Demande de code OTP de réinitialisation (`.../renvoyer/` pour renvoyer) |
| `POST` | `/api/v1/auth/mot-de-passe/reinitialiser/` | Validation du code et nouveau mot de passe (révocation globale des JWT) |
| `POST` | `/api/v1/auth/jeton/rafraichir/` | Renouvellement du jeton JWT (vérifie `credential_version` et `must_change_password`) |
| `GET` / `PATCH` | `/api/v1/auth/profil/` | Lecture et mise à jour du profil (`username`, photo, téléphone, bio, 2FA) |
| `POST` | `/api/v1/auth/profil/telephone/demander-otp/` | Enregistre un numéro E.164 (`phone_verified=False`) et envoie un SMS de vérification |
| `POST` | `/api/v1/auth/profil/telephone/verifier-otp/` | Valide le code SMS reçu et active `phone_verified=True` sur le profil |
| `POST` | `/api/v1/auth/membres/creer/` | Création directe d'un membre par un administrateur |
| `POST` | `/api/v1/auth/membres/{id}/reinitialiser-mot-de-passe/` | Réinitialisation / mot de passe temporaire d'un membre (incrémente `credential_version`) |
| CRUD | `/api/v1/auth/membres/` | Gestion des membres et rôles d'entreprise |
| CRUD | `/api/v1/auth/invitations/` | Envoi et révocation (`POST .../revoquer/`) des invitations |

### Fournisseurs SMS & Déploiement sur PythonAnywhere

1. **Choix du fournisseur SMS (`SMS_PROVIDER`)** :
   - **`twilio` (recommandé sur PythonAnywhere)** : `https://api.twilio.com` figure dans la liste blanche HTTPS de PythonAnywhere (même en offre gratuite). Configurez `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`.
   - **`vonage`** : via `https://rest.nexmo.com/sms/json` (`VONAGE_API_KEY`, `VONAGE_API_SECRET`, `VONAGE_FROM_NAME`) sur offre PythonAnywhere autorisant les appels sortants.
   - **`webhook`** : passerelle HTTPS JSON personnalisée (`SMS_WEBHOOK_URL`, `SMS_WEBHOOK_BEARER_TOKEN`).
   - **`console`** : **autorisé uniquement quand `DJANGO_DEBUG=true`** (jamais en production).
2. **Migration des comptes existants** :
   ```bash
   pip install -r requirements.txt
   python manage.py makemigrations utilisateurs
   python manage.py migrate
   python manage.py normaliser_telephones_existants --region HT --dry-run
   python manage.py normaliser_telephones_existants --region HT
   ```
   Les numéros existants normalisés restent `phone_verified=False` tant que l'utilisateur n'a pas validé un code SMS depuis son profil.
3. **Sécurité OTP** : les codes sont hachés avec HMAC-SHA256 + sel (`OTP_HMAC_SECRET`), valables 5 minutes, limités à 5 tentatives et protégés par limitation de débit en base (`JournalLimiteAuth`).

### Noyau, Multi-entreprises & Paramétrage (`/api/v1/noyau/`)
| Méthode | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` / `PATCH` | `/api/v1/noyau/plateforme/` | Configuration globale (logo, nom, slogan, devise, footer, inscription) |
| `GET` / `PUT` | `/api/v1/noyau/espace/` | Instantané consolidé persisté dans MySQL |
| `POST` | `/api/v1/noyau/espace/reinitialiser/` | Réinitialisation de l'instantané consolidé |
| CRUD | `/api/v1/noyau/entreprises/` | Dossiers entreprises accessibles à l'utilisateur |
| CRUD | `/api/v1/noyau/etablissements/` | Succursales & établissements |
| CRUD | `/api/v1/noyau/entrepots/` | Entrepôts de stockage |
| CRUD | `/api/v1/noyau/centres-couts/` | Centres de coûts analytiques |
| CRUD | `/api/v1/noyau/taux-change/` | Taux de change multi-devises (`HTG`, `USD`, `EUR`, `CAD`) |
| CRUD | `/api/v1/noyau/periodes-fiscales/` | Exercices/périodes et verrouillage (`POST .../verrouiller/`) |
| CRUD | `/api/v1/noyau/taxes/` & `/declarations-taxes/` | Paramétrage TCA/retenues et déclarations fiscales |
| `GET` | `/api/v1/noyau/journal-audit/` | Journal d'audit immuable chaîné SHA-256 |
| CRUD | `/api/v1/noyau/pieces-jointes/`, `/integrations/`, `/regles-automatisation/` | Pièces justificatives, connecteurs et règles d'alerte |

### Comptabilité (`/api/v1/comptabilite/`)
- `CRUD /api/v1/comptabilite/comptes/` — Plan comptable
- `GET / POST /api/v1/comptabilite/ecritures/` — Grand livre immuable (aucun `PUT`/`DELETE` autorisé)
- `POST /api/v1/comptabilite/ecritures/{id}/extourner/` — Création d'une écriture d'extourne datée en période ouverte
- `GET /api/v1/comptabilite/balance-generale/` — Balance générale agrégée directement en SQL (`SUM`)
- `CRUD /immobilisations/`, `/budgets/`, `/etalements/`, `/taches-revision/`, `/commentaires/`, `/vues-rapports/`

### Ventes, Achats, Banque, Paie & Projets
- **Ventes (`/api/v1/ventes/`)** : `/clients/`, `/produits/`, `/mouvements-stock/`, `/documents/` (+ `POST .../convertir_en_facture/`), `/encaissements/`
- **Achats (`/api/v1/achats/`)** : `/fournisseurs/`, `/bons-commande/`, `/receptions/`, `/documents/` (+ `POST .../approuver/` avec contrôle du plafond d'approbation), `/paiements/`, `/notes-frais/` (+ `.../approuver/` et `.../rembourser/`)
- **Banque (`/api/v1/banque/`)** : `/comptes/`, `/transactions/` (+ `POST .../categoriser/`), `/regles/`, `/rapprochements/` (+ `POST .../cloturer/` vérifiant l'écart nul), `/cheques/`
- **Paie & Projets (`/api/v1/paie-projets/`)** : `/employes/`, `/cycles-paie/` (+ `POST .../valider/`), `/conges/` (+ `POST .../approuver/`), `/projets/` (+ `POST .../facturer_heures/`), `/saisies-temps/`

---

## 7. Sécurité, Isolation & Intégrité comptable

1. **Isolation multi-entreprises (`X-Company-Id`)** : chaque requête métier passe par la permission `EstMembreEntreprise`, qui vérifie que l'utilisateur authentifié possède un `MembreEntreprise` actif pour l'entreprise demandée (`X-Company-Id` ou `?entreprise=`).
2. **Contrôle d'accès RBAC (9 rôles)** : `Propriétaire`, `Administrateur`, `Comptable`, `Gestionnaire de ventes`, `Gestionnaire d'achats`, `Caissier`, `Employé`, `Lecture seule`, `Comptable externe`.
3. **Montants exacts en centimes** : tous les montants comptables sont stockés en `BigIntegerField` (centimes) afin d'éliminer toute erreur d'arrondi flottant.
4. **Invariants comptables serveur (`validations_dates.py` & modèles)** :
   - Impossibilité de poster ou d'extourner dans une `PeriodeFiscale` verrouillée ou hors période configurée (vérifié aussi sur `PUT /api/v1/noyau/espace/`).
   - Équilibre strict `débit == crédit` exigé sur chaque écriture en centimes entiers positifs (minimum 2 lignes non nulles).
   - Unicité des numéros de documents, ordre chronologique devis → facture → paiement, et seuils d'approbation d'achats contrôlés selon le rôle SQL serveur.
   - Immutabilité des écritures et documents validés (correction uniquement par extourne / contre-passation) et chaînage cryptographique **SHA-256** (`chain_index`, `previous_hash`, `hash`) sur les écritures et le `JournalAudit`.
5. **Révocation globale des JWT (`credential_version`)** : `ClairLivreJWTAuthentication` et `ClairLivreTokenRefreshSerializer` invalident immédiatement tous les jetons existants dès qu'un mot de passe est modifié ou réinitialisé, et bloquent les comptes avec mot de passe temporaire (`must_change_password=True`) hors routes de renouvellement.

## Télémétrie du Hub Super-Admin

`GET /api/superadmin/telemetry/summary/` rapporte, en plus de la santé, les entreprises non supprimées, leurs statuts d'abonnement, les comptes utilisateurs, les essais et les paiements. Le MRR est calculé à partir du prix instantané de chaque abonnement actif; les cycles annuels sont ramenés au mois. Les encaissements couvrent les paiements réussis des 30 derniers jours, regroupés par devise. L'activité utilisateur est basée sur la dernière connexion, et l'adoption MFA sur les comptes avec 2FA activée.

Le jeton de télémétrie reste dédié et son hash SHA-256 est configuré dans `TELEMETRY_TOKEN_SHA256` côté Django. Ne stockez le jeton en clair que dans le Hub. Quand la base n'est pas disponible, l'endpoint ne publie pas de métriques métier.

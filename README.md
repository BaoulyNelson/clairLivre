# ClairLivre — Comptabilité en partie double & gestion PME

Application web complète de comptabilité en partie double, facturation multi-devises, gestion des achats et stocks, rapprochement bancaire, paie, projets, fiscalité et rapports financiers pour PME et cabinets.

Toutes les données applicatives transitent exclusivement par l'API REST `/api/v1/` (**aucun `localStorage` navigateur**).

---

## 1. Architecture & pile technique

- **Frontend** (`src/`, `public/`, `index.html`) : React 19, TypeScript, Vite 8, Tailwind CSS 4, Zustand, Recharts, jsPDF, SheetJS (`xlsx`), multilingue (`fr`, `en`, `ht`, `es`).
- **Serveur / Proxy Node** (`server.ts`) : Express 4 sur le port `3000`. Peut servir d'API locale de démonstration ou relayer `/api/v1/*` vers Django via `DJANGO_API_TARGET`.
- **Backend API isolé** (`backend_django/`) : Python 3.11+, **Django 5.1**, Django REST Framework 3.15, **MySQL 8+ / MariaDB 10.6+** (`PyMySQL` en `utf8mb4`), JWT Bearer (`djangorestframework-simplejwt` avec rotation, liste noire et révocation globale via `credential_version`), Google OAuth (`google-auth`), OTP SMS (`phonenumbers`, Twilio / Vonage / webhook), documentation OpenAPI / Swagger (`drf-spectacular`), Gunicorn.

---

## 2. Arborescence du projet

```text
.
├── index.html                    # Entrée HTML (SEO, OpenGraph, Twitter Cards, favicons, manifest)
├── public/                       # Icônes PWA/favicon, og-cover.png, site.webmanifest, robots.txt, sitemap.xml
├── server.ts                     # Serveur Express (dev Vite + proxy Django optionnel + build prod)
├── package.json                  # Scripts & dépendances Node/React
├── README.md                     # Documentation générale du dépôt
├── src/                          # Application React (pages, composants, état Zustand, moteur comptable, traductions)
└── backend_django/               # Backend Django 5 / DRF / MySQL isolé
    ├── manage.py
    ├── requirements.txt
    ├── README.md                 # Documentation détaillée du backend
    ├── static/images/logo.png    # Logo statique de la plateforme
    ├── templates/admin/          # Gabarit d'administration Django
    ├── config/                   # settings.py, urls.py, wsgi.py, asgi.py
    └── apps/
        ├── noyau/                # Plateforme, entreprises, packs pays, snapshot, validations fiscales, assistant IA, abonnements
        ├── utilisateurs/         # Comptes, 9 rôles RBAC, invitations, JWT révocable (credential_version), OTP SMS, Google OAuth
        ├── comptabilite/         # Plan comptable, écritures scellées SHA-256, extourne, balance, immobilisations, budgets
        ├── ventes/               # Clients, produits, stocks, devis/factures/avoirs, encaissements, CRM
        ├── achats/               # Fournisseurs, commandes, réceptions, dépenses, approbations, notes de frais
        ├── banque/               # Comptes bancaires/caisses, transactions, règles, rapprochements, chèques
        └── paie_projets/         # Employés, bulletins de paie, congés, projets & feuilles de temps
```

---

## 3. Démarrage rapide en local

### Étape A — Base de données MySQL (`ClairLivre`)

Créez la base MySQL en UTF-8 complet (ou utilisez temporairement SQLite via `DB_ENGINE=django.db.backends.sqlite3` et `DB_NAME=db.sqlite3` dans le `.env` à la racine) :

```sql
CREATE DATABASE IF NOT EXISTS ClairLivre
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;
```

### Étape B — Backend Django (`backend_django/`)

#### Linux / macOS
```bash
cd backend_django
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

#### Windows (PowerShell)
```powershell
cd backend_django
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

Django lit `backend_django/.env`, puis le `.env` à la racine. Utilisez le `.env` racine commun au frontend et au backend; renseignez au minimum `DJANGO_SECRET_KEY`, `JWT_SIGNING_KEY`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_HOST`, `DB_PORT`, ainsi que `CORS_ALLOWED_ORIGINS` et `CSRF_TRUSTED_ORIGINS`.

Générez puis appliquez les migrations, initialisez la plateforme et lancez l'API :

```bash
python manage.py makemigrations noyau utilisateurs comptabilite ventes achats banque paie_projets
python manage.py migrate
python manage.py initialiser_plateforme
python manage.py runserver 0.0.0.0:8000
```

> **Note sur `initialiser_plateforme`** : crée `PlateformeConfig` (`id=1`) de manière idempotente. Si vous définissez `DJANGO_BOOTSTRAP_SUPERUSER_EMAIL` et `DJANGO_BOOTSTRAP_SUPERUSER_PASSWORD` (et éventuellement `DJANGO_BOOTSTRAP_SUPERUSER_NAME`) dans le `.env` racine, la commande crée aussi le superutilisateur initial (sans jamais élever un compte non-administrateur existant). Avec `DJANGO_BOOTSTRAP_SUPERUSER_RESET_PASSWORD=true`, elle met à jour son mot de passe et révoque ses anciens jetons JWT. Vous pouvez également utiliser `python manage.py createsuperuser`.

Vérifiez la disponibilité de l'API sur `http://127.0.0.1:8000/api/v1/sante/` (`{"service": "clairlivre-django", "statut": "ok"}`).

### Étape C — Frontend React & serveur Express (racine du dépôt)

Dans un second terminal à la racine du projet :

```bash
npm install
```

Reliez le frontend au backend Django dans le même `.env` racine selon l'un des deux modes :

- **Via le proxy Express intégré (recommandé en local)** :
  ```env
  DJANGO_API_TARGET=http://127.0.0.1:8000
  ```
- **Ou en appel direct cross-origin** :
  ```env
  VITE_API_URL=http://127.0.0.1:8000
  ```

Lancez le serveur frontend (port `3000`) :

```bash
npm run dev
```

Application disponible sur `http://localhost:3000`.

---

## 4. Variables d'environnement principales (`.env` à la racine)

Les variables à définir dépendent des fonctionnalités activées :

| Groupe | Variables clés |
| :--- | :--- |
| **Django & hôtes** | `DJANGO_DEBUG`, `DJANGO_SECRET_KEY`, `DJANGO_ALLOWED_HOSTS`, `ALLOWED_HOSTS` |
| **MySQL** | `DB_ENGINE`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_HOST`, `DB_PORT` |
| **JWT & CORS/CSRF** | `JWT_SIGNING_KEY`, `CORS_ALLOWED_ORIGINS`, `CSRF_TRUSTED_ORIGINS` |
| **Bootstrap admin** | `DJANGO_BOOTSTRAP_SUPERUSER_EMAIL`, `DJANGO_BOOTSTRAP_SUPERUSER_NAME`, `DJANGO_BOOTSTRAP_SUPERUSER_PASSWORD`, `DJANGO_BOOTSTRAP_SUPERUSER_RESET_PASSWORD` |
| **Régionalisation** | `DEFAULT_PHONE_REGION`, `DEFAULT_PLATFORM_CURRENCY` |
| **Google OAuth** | `GOOGLE_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_ID` |
| **Assistant IA Gemini** | `GEMINI_API_KEY`, `GEMINI_MODEL_ASSISTANT` (défaut : `gemini-4-hydrogen`, strictement côté serveur) |
| **Options dev uniquement** | `ALLOW_DEMO_QUICK_LOGIN`, `ALLOW_SIMULATED_BANK_FEED`, `ALLOW_DEV_PAYMENT_SIMULATION` (toutes désactivées hors `DJANGO_DEBUG=true`) |
| **OTP SMS** | `SMS_PROVIDER` (`console` en dev, `twilio`, `vonage`, `webhook`), `OTP_HMAC_SECRET`, `TWILIO_*`, `VONAGE_*`, `SMS_WEBHOOK_*` |
| **E-mails SMTP** | `EMAIL_BACKEND`, `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, `EMAIL_USE_TLS`, `DEFAULT_FROM_EMAIL` |
| **Abonnements** | `CLAIRLIVRE_PRO_MONTHLY_PRICE_CENTS`, `CLAIRLIVRE_PRO_ANNUAL_PRICE_CENTS`, `PAYMENT_GATEWAY`, `PAYMENT_WEBHOOK_SECRET`, `PAYMENT_CHECKOUT_BASE_URL` |

*Le backend fonctionne en mode synchrone : **Redis et Celery ne sont pas requis**.*

---

## 5. Référence des endpoints API (`/api/v1/`)

### Système, santé & assistant
| Méthode | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/v1/sante/` | État de santé de l'API Django |
| `GET` | `/api/v1/geo-defaults/` | Valeurs régionales initiales détectées (pays, devise, fuseau, langue, pack pays) |
| `POST` | `/api/v1/assistant/plateforme/` | Assistant public anonyme : questions générales uniquement, sans accès ni enregistrement des données d’entreprise, limité par IP |
| `POST` | `/api/v1/assistant/question/` | Assistant comptable IA (authentifié, isolé par entreprise, limité par fréquence) |
| `GET` | `/api/v1/schema/` | Schéma OpenAPI 3 |
| `GET` | `/api/v1/docs/` | Interface interactive Swagger UI |

### Authentification & équipe (`/api/v1/auth/`)
| Méthode | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/v1/auth/connexion/` | Connexion e-mail ou nom d'utilisateur + mot de passe (JWT `access` / `refresh`) |
| `POST` | `/api/v1/auth/connexion-rapide/` | Connexion démo rapide (**uniquement si `DJANGO_DEBUG=true` et `ALLOW_DEMO_QUICK_LOGIN=true`**, comptes non-admin) |
| `POST` | `/api/v1/auth/telephone/connexion/` | Étape 1 téléphone (mot de passe + envoi OTP SMS) |
| `POST` | `/api/v1/auth/telephone/verifier-otp/` | Étape 2 téléphone (validation OTP 6 chiffres → JWT) |
| `POST` | `/api/v1/auth/telephone/renvoyer-otp/` | Renvoi OTP SMS (délai de refroidissement) |
| `POST` | `/api/v1/auth/google/` | Authentification / inscription / acceptation d'invitation via `id_token` Google vérifié serveur |
| `POST` | `/api/v1/auth/inscription/` | Création de compte et d'entreprise (initialise le snapshot SQL) |
| `POST` | `/api/v1/auth/deconnexion/` | Mise sur liste noire du refresh token |
| `POST` | `/api/v1/auth/jeton/rafraichir/` | Renouvellement JWT (vérifie `credential_version` et `must_change_password`) |
| `POST` | `/api/v1/auth/mot-de-passe/` | Changement / définition de mot de passe (incrémente `credential_version`, révoque les anciens JWT et retourne un jeton renouvelé) |
| `POST` | `/api/v1/auth/mot-de-passe/oublie/` | Demande de code OTP de réinitialisation (e-mail ou SMS) |
| `POST` | `/api/v1/auth/mot-de-passe/oublie/renvoyer/` | Renvoi du code OTP de réinitialisation |
| `POST` | `/api/v1/auth/mot-de-passe/reinitialiser/` | Validation du code et nouveau mot de passe (révocation globale des JWT) |
| `GET` / `PATCH` | `/api/v1/auth/profil/` | Lecture / mise à jour du profil utilisateur |
| `POST` | `/api/v1/auth/profil/telephone/demander-otp/` | Vérification d'un numéro E.164 (envoi OTP) |
| `POST` | `/api/v1/auth/profil/telephone/verifier-otp/` | Validation OTP du numéro de profil |
| `POST` | `/api/v1/auth/invitation/` | Acceptation d'invitation (`accepter-invitation/` alias) |
| `POST` | `/api/v1/auth/invitation/verifier/` | Vérification d'un code d'invitation |
| `GET` | `/api/v1/auth/mes-invitations/` | Invitations en attente de l'utilisateur |
| `POST` | `/api/v1/auth/mes-invitations/{id}/repondre/` | Accepter ou refuser une invitation |
| `POST` | `/api/v1/auth/membres/creer/` | Création directe d'un membre par un administrateur |
| `POST` | `/api/v1/auth/membres/{id}/reinitialiser-mot-de-passe/` | Réinitialisation / mot de passe temporaire d'un membre (révocation globale des JWT) |
| CRUD | `/api/v1/auth/membres/`, `/api/v1/auth/invitations/` | Gestion des membres et invitations |

### Noyau, abonnements & modules métier
- **Noyau (`/api/v1/noyau/`)** : `GET/PATCH /plateforme/`, `GET/PUT /espace/` (avec validation serveur stricte `validations_dates.py`), `POST /espace/reinitialiser/`, `POST /entreprise-active/`, `GET /geo-defaults/`, `POST /contact/`, `CRUD /entreprises/`, `/etablissements/`, `/entrepots/`, `/centres-couts/`, `/taux-change/`, `/periodes-fiscales/`, `/taxes/`, `/declarations-taxes/`, `GET /journal-audit/`, `CRUD /pieces-jointes/`, `/integrations/`, `/regles-automatisation/`, routes super-admin `/plateforme-admin/*`.
- **Abonnements (`/api/v1/abonnements/`)** : catalogue des forfaits, souscription, changement de forfait, historique et webhook de paiement signé.
- **Comptabilité (`/api/v1/comptabilite/`)** : `/comptes/`, `/ecritures/` (immuables, `POST .../extourner/`), `/balance-generale/`, `/immobilisations/`, `/budgets/`, `/etalements/`, `/taches-revision/`, `/commentaires/`, `/vues-rapports/`.
- **Ventes (`/api/v1/ventes/`)** : `/clients/`, `/produits/`, `/mouvements-stock/`, `/documents/`, `/encaissements/`.
- **Achats (`/api/v1/achats/`)** : `/fournisseurs/`, `/bons-commande/`, `/receptions/`, `/documents/`, `/paiements/`, `/notes-frais/`.
- **Banque (`/api/v1/banque/`)** : `/comptes/`, `/transactions/`, `/regles/`, `/rapprochements/`, `/cheques/`.
- **Paie & Projets (`/api/v1/paie-projets/`)** : `/employes/`, `/cycles-paie/`, `/conges/`, `/projets/`, `/saisies-temps/`.

---

## 6. Sécurité & intégrité comptable

- **Révocation globale immédiate des JWT (`credential_version`)** : `ClairLivreJWTAuthentication` et `ClairLivreTokenRefreshSerializer` comparent le compteur `credential_version` du jeton avec celui stocké en base. Tout changement ou réinitialisation de mot de passe incrémente le compteur et invalide aussitôt tous les jetons existants.
- **Restriction des mots de passe temporaires** : un compte marqué `must_change_password=True` ne peut accéder qu'au changement de mot de passe, à la déconnexion et à la lecture de son profil/espace jusqu'à renouvellement.
- **Validation stricte des sauvegardes de snapshot (`apps/noyau/validations_dates.py`)** : contrôle serveur des périodes fiscales (dates valides et non verrouillées), ordre chronologique devis → facture → paiement, équilibre strict `débit == crédit` en centimes entiers positifs, unicité des numéros de documents, immutabilité des pièces/écritures validées (seule la contre-passation est autorisée), seuils d'approbation d'achats vérifiés selon le rôle serveur SQL, et blocage des transactions bancaires simulées hors mode debug.
- **Isolation multi-entreprises & RBAC** : en-tête `X-Company-Id`, 9 rôles métier, et protection des champs d'abonnement/facturation sur `PUT /api/v1/noyau/espace/`.
- **Build & production** :
  - Frontend autonome : `npm run build` puis `npm start` (`node server.ts`).
  - PythonAnywhere avec Django : `npm run build` localement, puis inclure le dossier racine `dist/` dans le commit; Django le sert avec `SERVE_FRONTEND_DIST=true`.
  - Backend Django : `DJANGO_DEBUG=false`, `python manage.py collectstatic --noinput`, puis `gunicorn config.wsgi:application --bind 0.0.0.0:8000 --workers 4`.

Pour plus de détails spécifiques au backend (fournisseurs SMS, migration des téléphones existants, déploiement), consultez [`backend_django/README.md`](backend_django/README.md).

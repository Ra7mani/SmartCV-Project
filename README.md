# SmartCV AI

Plateforme web de recrutement assistée par l'IA, réalisée dans le cadre du **projet d'intégration (4IA)**.
SmartCV analyse les CV des candidats et mesure leur compatibilité avec des offres d'emploi grâce à un modèle de machine learning.

- **Candidats** : déposent leur CV, reçoivent une analyse détaillée (sections, compétences, qualité, recommandations), consultent des offres classées par compatibilité et identifient les compétences qui leur manquent.
- **Recruteurs** : publient des offres et obtiennent un classement des candidatures pour prioriser la lecture des dossiers.

> Le score affiché est un indice de compatibilité tiré du modèle, **pas une probabilité d'embauche** ni une décision automatique.

## Architecture

```
┌──────────────────┐   JWT Supabase   ┌─────────────────────┐  service_role  ┌──────────────────────────┐
│ Angular (SmartCV)│ ───────────────► │ FastAPI (API-SmartCV)│ ─────────────► │ Supabase                 │
│  front-end       │                  │  analyse + matching  │                │ Postgres · Auth · Storage│
└────────┬─────────┘                  └──────────┬──────────┘                └──────────────────────────┘
         │ auth, CRUD (RLS)                      │
         └───────────────────────────────────────┼──► Supabase
                                                 └── modèle SmartCVPredictor (.joblib)
```

Le front Angular utilise Supabase directement pour l'authentification et les données ; il appelle l'API Python uniquement pour l'analyse de CV et le calcul de compatibilité.

## Contenu du dépôt

| Dossier / fichier | Rôle |
|---|---|
| [`SmartCV/`](SmartCV/) | Application web **Angular 19** (SSR, Supabase, Lucide) |
| [`API-SmartCV/`](API-SmartCV/) | Service ML **FastAPI** (Python 3.13) : extraction PDF/DOCX, analyse de CV, matching CV × offre |
| [`SmartCV_Model.ipynb`](SmartCV_Model.ipynb) | Notebook d'entraînement et d'évaluation du modèle de classification |

## Fonctionnalités

**Espace candidat** : tableau de bord, gestion des CV, analyse de CV, offres d'emploi, matching avec une offre (y compris une offre collée), rapport de compatibilité, recommandations d'offres, analyse des compétences manquantes (skill gap), suivi des candidatures.

**Espace recruteur** : tableau de bord, gestion des offres, liste des candidats classés par compatibilité, détail d'une candidature.

**Commun** : inscription, connexion, mot de passe oublié, profil, paramètres. Les pages sont protégées par rôle (`candidate` / `recruiter`).

## Le modèle

Le modèle classe chaque paire (CV, offre) en **Good Fit**, **Potential Fit** ou **No Fit**. Il combine :

- des similarités entre CV et offre : cosinus TF-IDF, LSA et embeddings `all-MiniLM-L6-v2` (sentence-transformers) ;
- la couverture des termes et des compétences de l'offre par le CV ;
- un classifieur entraîné avec scikit-learn.

L'évaluation utilise un double hold-out (CV **et** offres jamais vus pendant l'entraînement), pour refléter l'usage réel avec de nouveaux CV et de nouvelles offres.

Score affiché : `score = round(100 × (0,5 × P(Potential Fit) + P(Good Fit)))`.

## Démarrage rapide

### Prérequis

- Node.js 18+ et npm
- Python **3.13** (requis pour recharger le modèle entraîné)
- Un projet Supabase (base, authentification, bucket de stockage `resumes`)

### 1. API (FastAPI)

```bash
cd API-SmartCV
python -m venv .venv
# Windows : .venv\Scripts\activate    macOS/Linux : source .venv/bin/activate
pip install torch --index-url https://download.pytorch.org/whl/cpu
pip install -r requirements.txt
```

Placez le modèle entraîné dans `API-SmartCV/models/smartcv_model.joblib` (à côté de `smartcv_predictor.py`). Il n'est pas versionné.

Créez un fichier `API-SmartCV/.env` (il n'est jamais commité) :

```env
SUPABASE_URL=https://<votre-projet>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<clé service_role>
CORS_ORIGINS=http://localhost:4200
```

Lancez le service :

```bash
uvicorn app.main:app --reload --port 8000
```

- http://localhost:8000/health : état du service et du modèle
- http://localhost:8000/docs : documentation Swagger

### 2. Front-end (Angular)

```bash
cd SmartCV
npm install
npm start
```

L'application est servie sur http://localhost:4200. L'URL Supabase, la clé publique et l'URL de l'API se règlent dans `SmartCV/src/environments/environment.ts`.

## Routes de l'API

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/health` | État du service et du modèle (public) |
| POST | `/resumes/{resume_id}/analyze` | Analyse un CV et enregistre le résultat |
| POST | `/match` | Calcule la compatibilité entre un CV et une offre |
| GET | `/recommendations` | Offres publiées classées par compatibilité pour un CV |
| GET | `/jobs/{job_id}/candidates` | Candidatures d'une offre classées par compatibilité (recruteur) |

Toutes les routes sauf `/health` exigent l'en-tête `Authorization: Bearer <access_token>` de la session Supabase. Voir [`API-SmartCV/README.md`](API-SmartCV/README.md) pour le détail des règles d'accès et des erreurs.

## Tests

```bash
# API : faux Supabase et faux modèle, aucun accès réseau
cd API-SmartCV
pip install pytest reportlab
pytest -q

# Front-end
cd SmartCV
npm test
```

## Technologies

Angular 19 · TypeScript · Supabase (PostgreSQL, Auth, Storage) · FastAPI · Python 3.13 · scikit-learn · sentence-transformers · pdfminer.six · python-docx

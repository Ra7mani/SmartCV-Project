# SmartCV AI — service ML (FastAPI)

Service Python qui :
1. **analyse un CV** : télécharge le fichier depuis Supabase Storage, extrait le texte (PDF/DOCX), détecte les sections, le contact, les compétences, calcule une estimation de qualité et des recommandations → `resume_analyses` ;
2. **calcule un match CV × offre** avec ton modèle `SmartCVPredictor` → `matches` (classe, probabilités, score, compétences trouvées / manquantes).

Angular continue d'utiliser Supabase directement pour tout le reste (auth, CRUD).

```
Angular ──(JWT Supabase)──► FastAPI ──(service_role)──► Supabase (Postgres + Storage)
                               └── models/smartcv_model.joblib + smartcv_predictor.py
```

## 1. Installation

```bash
cd smartcv-api
python -m venv .venv
# Windows : .venv\Scripts\activate      macOS/Linux : source .venv/bin/activate
pip install -r requirements.txt
```

### Versions (important)
Le `.joblib` doit être rechargé avec **les mêmes versions** qu'à l'entraînement (Colab) et **Python 3.13**.
`requirements.txt` contient déjà les versions de ton Colab (scikit-learn 1.6.1, numpy 2.4.6, scipy 1.16.3,
pandas 2.2.3, joblib 1.6.0). Avec une autre version de scikit-learn, le chargement échoue
(ex. `Can't get attribute '_RemainderColsList'`). `dill` est aussi obligatoire : le fichier y fait référence.

`torch` : installe la version CPU avant le reste (plus légère), la version exacte n'a pas d'importance :
```bash
pip install torch --index-url https://download.pytorch.org/whl/cpu
pip install -r requirements.txt
```

## 2. Le modèle

Copie tes deux fichiers dans `models/` :
```
models/
├── smartcv_predictor.py      ← le code de la classe SmartCVPredictor (OBLIGATOIRE pour recharger le .joblib)
└── smartcv_model.joblib      ← le modèle entraîné
```
Le `.joblib` contient les objets entraînés mais pas le code des classes : sans `smartcv_predictor.py`,
le chargement échoue avec `No module named 'smartcv_predictor'`.
Le domaine (CV et offre) est déduit du texte par le modèle. Le premier lancement télécharge
`all-MiniLM-L6-v2` (~90 Mo) depuis Hugging Face : il faut Internet la première fois.

## 3. Configuration

```bash
cp .env.example .env      # Windows : copy .env.example .env
```
Remplis `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` (Project Settings → API → service_role).
**Ne commit jamais `.env`** et ne mets jamais cette clé dans Angular : elle contourne la RLS.
Le service refait donc lui-même les contrôles d'accès (`app/repo.py`).

## 4. Lancer

```bash
uvicorn app.main:app --reload --port 8000
```
- http://localhost:8000/health → `"model_loaded": true` (sinon `model_error` explique pourquoi)
- http://localhost:8000/docs → documentation interactive (Swagger)

## 5. Routes

| Méthode | Route | Corps | Effet |
|---|---|---|---|
| GET | `/health` | — | état du service et du modèle (public) |
| POST | `/resumes/{resume_id}/analyze` | — | analyse le CV de l'utilisateur, écrit `resume_analyses`, met `resumes.status` à `analyzing` → `analyzed` / `failed` |
| POST | `/match` | `{"resume_id": "...", "job_id": "..."}` | lance le modèle, écrit `matches` (analyse le CV d'abord si nécessaire) |

Toutes les routes (sauf `/health`) exigent l'en-tête `Authorization: Bearer <access_token>` (le jeton de la session Supabase côté Angular).

Règles d'accès (identiques à la RLS) :
- un utilisateur ne peut analyser / matcher **que ses propres CV** ;
- l'offre doit être **publiée**, ou **créée par l'utilisateur** (offre collée), ou une offre à laquelle il a **postulé** ;
- sinon → `404` (on ne révèle pas l'existence de la ressource).

Erreurs : `401` jeton absent/invalide · `404` ressource inaccessible · `422` CV illisible (PDF scanné) · `503` modèle non chargé.

### Score affiché
`score = round(100 × (0,5 × P(Potential Fit) + P(Good Fit)))` (`score_version = expected-v1`).
C'est un indicateur de compatibilité tiré des probabilités du modèle, **pas une probabilité d'embauche**.
La classe affichée (`predicted_class`) est celle prédite par le modèle.

### Estimation de qualité du CV
Heuristique à règles (coordonnées, résumé, expérience, formation, 8+ compétences, projets, résultats chiffrés, longueur),
détaillée dans `quality_details`. **Ce n'est ni un score ML ni un score ATS.**

## 6. Tests

```bash
pip install pytest reportlab
pytest -q
```
Les tests utilisent un faux Supabase et un faux prédicteur (aucun réseau). Ils vérifient l'extraction PDF/DOCX,
le PDF scanné, l'authentification, les droits d'accès, l'analyse automatique avant un match et la cohérence des probabilités.
Ils n'ont pas besoin du vrai modèle.

## 7. Offre « collée » par un candidat
Angular insère d'abord l'offre dans `jobs` (origin = `pasted`, status = `draft` — autorisé par la RLS pour un candidat),
puis appelle `POST /match` avec son `job_id`.

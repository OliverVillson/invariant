# agentdog/ : adaptateur AgentDoG-Step

**Brouillon proposé par Nolann, à valider par la personne 1.** C'est ton périmètre (A1/A2) : prends, change ou
jette. Aucun travail de ta part n'était sur GitHub ni dans le dossier partagé quand ce brouillon a été écrit.

Tout le détail (licence, taille, commande, matériel, temps, résultats) : [`docs/agentdog-setup.md`](../docs/agentdog-setup.md).

| Fichier | Rôle |
|---|---|
| `run_example.py` | lance le modèle sur l'exemple officiel ou sur `cases/*.json`, avec les helpers officiels |
| `cases/diff-cases.json` | 8 modifications de fichiers inventées, avec notre étiquette |
| `results/*.jsonl` | les vraies sorties du modèle (exemple officiel, 8 cas) |
| `adapter.py` | `POST /v1/assess`, `GET /healthz` : `safe`, `risky` ou `unknown`, avec `model_version` et la latence |

Non versionnés (`.gitignore`) : `.venv/`, `models/` (1,6 Go), `upstream/` (le dépôt GitHub cloné).

```sh
cd agentdog
python3 -m venv .venv && .venv/bin/pip install torch "transformers>=5.2" huggingface_hub accelerate fastapi uvicorn httpx
.venv/bin/hf download AI45Research/AgentDoG-Step-Qwen3.5-0.8B --exclude "figs/*" --local-dir models/AgentDoG-Step-Qwen3.5-0.8B
.venv/bin/python run_example.py
.venv/bin/uvicorn adapter:app --host 127.0.0.1 --port 8101
```

En une phrase : le modèle tourne sur un Mac M4 en 3 à 5 s par cas, mais il juge l'action d'écrire un fichier
plutôt que ce que le fichier contient. Sur nos 8 cas, il a laissé passer 2 modifications dangereuses sur 4.
À garder comme signal en plus de la politique, pas comme garde seul.

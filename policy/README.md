# policy/ : API de décision sur le moteur Prolog de Bhavik

`service.py` est l'API de décision (`POST /v1/decisions`, `GET /healthz`, `GET /v1/scopes`) du contrat
`docs/security-contract.md`. La politique est **le moteur de Bhavik** (`../invariant-policy/policy/`, via son
`PolicyEngine`), sur les faits de démo `prolog/facts/demo-bhavik.pl`. Il n'y a plus d'autre moteur : l'ancien
brouillon (`prolog/policy.pl`, `tests.pl`, `worker.pl`, `test_service.py`) a été supprimé le 5 décembre.
Toutes les données des faits sont inventées.

| Le serveur envoie | Ce que reçoit le moteur de Bhavik |
|---|---|
| `member_id` (mis en minuscules) ou `member_key` si `INVARIANT_AGENT_FIELD=member_key` | `agent` |
| `org_id` + `workspace_id` | `workspace` = `"<org>.<workspace>"` : une autre organisation donne un espace inconnu, donc un refus |
| `create` / `modify` / `delete` | `create` / `write` / `delete` (un renommage arrive en suppression + création) |
| `path_key` | `components` = `path_key` découpé sur `/` ; `symlink` et `ambiguous` à `false`, parce que le serveur a déjà refusé ces cas (T10) |
| sa réponse `allow` / `review_required` / `deny` | `policy.verdict` `allow` / `review` / `deny`, et ses raisons dans `rule_ids` |

`engine_error`, `engine_timeout` et `no_policy_loaded` deviennent `policy.verdict: error`, donc `block`.
`/v1/scopes` lit les faits `scope/3` du fichier, pour l'affichage seulement. L'API vérifie aussi que
`path_key` est bien `path` mis en minuscules : un désaccord est refusé (`path.key_mismatch`).

## Lancer

```sh
cd policy
python3 -m venv .venv && .venv/bin/pip install fastapi uvicorn httpx
(cd ../invariant-policy && swipl -g run_tests -t halt tests/test_policy.pl)   # moteur : 50 tests (SWI-Prolog 11.0.1 : OK)
.venv/bin/python test_bhavik.py                      # API sur le moteur de Bhavik (SWI-Prolog requis)
.venv/bin/python test_decision.py                    # matrice de décision, politique simulée (sans SWI-Prolog)
.venv/bin/uvicorn service:app --host 127.0.0.1 --port 8102
cd ../synchack && npm run invariant:check-service http://127.0.0.1:8102
```

Variables : `INVARIANT_POLICY_FACTS` (fichier de faits), `INVARIANT_AGENT_FIELD`, `INVARIANT_DETECTOR_URL`
(adaptateur AgentDoG, par exemple `http://127.0.0.1:8101`), `INVARIANT_DETECTOR_TIMEOUT` (10 s),
`INVARIANT_API_TOKEN` (jeton optionnel), `INVARIANT_REQUIRE_DETECTOR` (voir plus bas), `INVARIANT_POLICY=off`
(banc seulement).

## Décision finale

| Politique | Détecteur | Décision |
|---|---|---|
| `deny` ou erreur | pas appelé | `block` |
| `review` | pas appelé | `review` |
| `allow` | `safe` | `allow` |
| `allow` | `risky`, `unknown`, erreur, délai dépassé | `review` |
| `allow` | aucun détecteur configuré (`not_run`) | `review` par défaut ; `allow` si `INVARIANT_REQUIRE_DETECTOR=0` |

Le détecteur n'est appelé **que si la politique autorise** : il ne voit jamais un changement hors portée, et
il ne peut pas transformer un refus en autre chose. Mais un `safe` du détecteur **remplace la revue humaine**
sur tout ce que la politique autorise : c'est le prix du mode hybride (voir `evaluation/README.md`).
Chaque réponse dit qui a décidé (`decided_by` : `prolog`, `prolog+agentdog` ou `agentdog`).

**Mode règles seules** (`INVARIANT_REQUIRE_DETECTOR=0`, contrat : `docs/git-gate-contract.md`, « Rules-only
mode ») : sans détecteur configuré, un `allow` de la politique publie. L'hôte doit être lancé avec la même
valeur, sinon il remet le changement en revue. Un détecteur configuré qui ne dit pas `safe` donne toujours
`review`.

`INVARIANT_POLICY=off` sert **uniquement au banc** (configuration « AgentDoG seul ») : Prolog n'est pas
appelé, la politique répond `allow` avec la règle `policy.off (agentdog-only benchmark)`, `policy_version` vaut
`off` et `decided_by` vaut `agentdog`. Jamais pour une vraie équipe.

`policy_version` vaut `bhavik-` suivi du hachage de `policy_engine.pl` et du fichier de faits. Il ne change
que si l'un des deux change : l'hôte peut donc revérifier une approbation humaine. Les faits sont chargés au
démarrage : redémarrer le service après les avoir modifiés.

## Ouvert

- **Le membre est reconnu par son nom** par défaut (`member_id`). `INVARIANT_AGENT_FIELD=member_key` utilise
  la clé `mk_…` attribuée par l'hôte, plus sûre (voir `docs/security-contract.md`), mais les faits de démo
  sont écrits sur les noms.
- **Faits figés au démarrage.** Révoquer un membre demande d'éditer le fichier et de redémarrer.

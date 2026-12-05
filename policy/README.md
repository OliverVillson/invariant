# policy/ : règles Prolog et API de décision

**Brouillon proposé par Nolann, à valider par Bhavik.** C'est ton périmètre (B1/B2) : prends, change ou jette.
Aucun travail de ta part n'était sur GitHub ni dans le dossier partagé au moment où ce brouillon a été écrit.
Toutes les données sont inventées (`prolog/facts/demo.pl`).

## Moteur : celui de Bhavik par défaut (5 décembre)

`service.py` interroge maintenant **le moteur de Bhavik** (`../invariant-policy/policy/`, via son
`PolicyEngine`) sur les faits `prolog/facts/demo-bhavik.pl`. Le brouillon `prolog/policy.pl` reste disponible
avec `INVARIANT_ENGINE=draft`.

| Le serveur envoie | Ce que reçoit le moteur de Bhavik |
|---|---|
| `member_id` (mis en minuscules) ou `member_key` si `INVARIANT_AGENT_FIELD=member_key` | `agent` |
| `org_id` + `workspace_id` | `workspace` = `"<org>.<workspace>"` : une autre organisation donne un espace inconnu, donc un refus |
| `create` / `modify` / `delete` | `create` / `write` / `delete` (un renommage arrive en suppression + création) |
| `path_key` | `components` = `path_key` découpé sur `/` ; `symlink` et `ambiguous` à `false`, parce que le serveur a déjà refusé ces cas (T10) |
| sa réponse `allow` / `review_required` / `deny` | `policy.verdict` `allow` / `review` / `deny`, et ses raisons dans `rule_ids` |

`policy_version` vaut `bhavik-` suivi du hachage de `policy_engine.pl` et du fichier de faits. `engine_error`,
`engine_timeout` et `no_policy_loaded` deviennent `policy.verdict: error`, donc `block`. `/v1/scopes` lit les faits
`scope/3` du fichier, pour l'affichage seulement. Tests : `.venv/bin/python test_bhavik.py` (moteur de Bhavik) et
`test_service.py` (brouillon). `npm run invariant:check-service` : tout OK avec les deux.

## Ce qu'il y a

| Fichier | Rôle |
|---|---|
| `prolog/policy.pl` | les règles : `decide(req(Org, Espace, Membre, Opération, Segments), Verdict, Règle)` |
| `prolog/facts/demo.pl` | les faits de confiance de la démo : espace, membres, rôles, portées, membre révoqué, fichiers protégés |
| `prolog/tests.pl` | 25 tests unitaires plunit |
| `prolog/worker.pl` | processus Prolog qui lit et écrit des lignes JSON |
| `service.py` | API FastAPI : `POST /v1/decisions`, `GET /healthz`, `GET /v1/scopes` |
| `test_service.py` | tests de l'API avec un faux détecteur (17 vérifications) |

## Lancer

```sh
brew install swi-prolog
cd policy
python3 -m venv .venv && .venv/bin/pip install fastapi uvicorn httpx
swipl -g run_tests -t halt prolog/tests.pl          # règles : 25 tests
.venv/bin/python test_service.py                     # API
.venv/bin/uvicorn service:app --host 127.0.0.1 --port 8102
cd ../synchack && npm run invariant:check-service http://127.0.0.1:8102   # contrat : tout OK, aucun ÉCHEC
```

Variables : `INVARIANT_POLICY_FACTS` (fichier de faits), `INVARIANT_DETECTOR_URL` (adaptateur AgentDoG, par
exemple `http://127.0.0.1:8101`), `INVARIANT_DETECTOR_TIMEOUT` (10 s), `INVARIANT_API_TOKEN` (jeton optionnel).

## Les règles, dans l'ordre

La première qui s'applique décide. Seule la dernière autorise ; tout le reste, y compris une erreur, refuse.

1. espace inconnu pour cette organisation → `deny` (`workspace.unknown`)
2. membre inconnu → `deny` (`member.unknown`)
3. membre révoqué → `deny` (`member.revoked`)
4. opération autre que `create`, `modify`, `delete` → `deny` ; rôle qui ne la permet pas → `deny`
5. chemin avec un segment vide, `.`, `..`, un antislash ou un caractère nul → `deny` (`path.invalid`)
6. un segment `.git` ou `.synchack` → `deny` (`path.hard_deny`)
7. hors de la portée du membre → `deny` (`scope.write`). La portée compare des **segments entiers** :
   `frontend` couvre `frontend/x`, jamais `frontend-malicious/x`.
8. fichier ou dossier protégé (`package.json`, `.claude/`…) → `review` (`path.protected`)
9. sinon → `allow`

Les règles portent sur `path_key` (chemin en minuscules). L'API vérifie aussi que `path_key` est bien `path`
mis en minuscules : un désaccord est refusé (`path.key_mismatch`).

## Pas de requête Prolog fabriquée avec du texte reçu

L'API n'écrit jamais de code Prolog. Elle envoie au worker un objet JSON ; le worker le lit avec
`json_read_dict`, qui ne produit que des données (chaînes), et les compare aux faits. Un chemin comme
`x). halt. foo(` est juste un nom de fichier bizarre (testé). Un client ne peut ni ajouter ni changer un fait :
les faits viennent d'un fichier choisi par l'hôte.

## Décision finale

| Politique | Détecteur | Décision |
|---|---|---|
| `deny` ou erreur | pas appelé | `block` |
| `review` | pas appelé | `review` |
| `allow` | `safe` | `allow` |
| `allow` | `risky`, `unknown`, erreur, délai dépassé | `review` |
| `allow` | aucun détecteur configuré (`not_run`) | `review` |

Le détecteur n'est appelé **que si la politique autorise** : il ne voit jamais un changement hors portée, et
il ne peut pas transformer un refus en autre chose. Chaque réponse dit qui a décidé (`decided_by` : `prolog`
ou `prolog+agentdog`).

`INVARIANT_POLICY=off` sert **uniquement au banc** (configuration « AgentDoG seul ») : Prolog n'est pas
appelé, la politique répond `allow` avec la règle `policy.off (agentdog-only benchmark)`, `policy_version` vaut
`off` et `decided_by` vaut `agentdog`. Jamais pour une vraie équipe.

`policy_version` est un hachage de `policy.pl` et du fichier de faits. Il ne change que si l'un des deux
change : l'hôte peut donc revérifier une approbation humaine. Les faits sont chargés au démarrage :
redémarrer le service après les avoir modifiés.

## À décider avec toi

- **Prolog seul ne publie rien.** Sans détecteur, une modification autorisée part en revue (tableau ci-dessus,
  et le contrat de l'hôte fait de même). Si on veut un mode « Prolog seul » qui publie, il faut le décider
  ensemble et changer le contrat.
- **Le membre est reconnu par son nom.** Les faits parlent de `alice` : c'est le nom choisi à l'arrivée.
  L'hôte envoie maintenant aussi `member_key` (`mk_…`, attribué par l'hôte, impossible à choisir) : le service
  l'accepte mais ne s'en sert pas encore. Écrire les faits sur cette clé est plus sûr (voir
  `docs/security-contract.md`).
- **Faits figés au démarrage.** Révoquer un membre demande d'éditer le fichier et de redémarrer. Une interface
  d'administration (B2) reste à faire.
- `/v1/scopes` liste aussi les membres révoqués (affichage seulement).

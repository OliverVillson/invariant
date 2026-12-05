# Rapport de nuit n°3 (5 décembre 2026), personne 3

Branche `night/person3` dans `~/Coding/INVARIANT-work`. Rien n'a été modifié dans `~/Coding/INVARIANT` ni dans
`~/Coding/synchack`. **Rien n'a été poussé** (le goal ne le demandait pas) : tout est dans les commits locaux.
Sur GitHub, ni `security/prolog` ni `safety/agentdog` n'existaient : `policy/` et `agentdog/` sont des
brouillons, avec en tête « Brouillon proposé par Nolann, à valider par … ».

| Tâche | Résultat | Commit |
|---|---|---|
| 1. Design | `docs/design-review.md` + captures avant/après. **Landing INVARIANT (version Codex copiée à 08:20)** : critique, 7 corrections (la carte ne fait plus croire qu'une lecture passe par le contrôle, illustration fondue, flèches, texte périmé sur Prolog/AgentDoG, mobile), FR/EN/SV régénérés. App macOS : membre et heure dans chaque ligne, diff coloré, badge lisible ; `Host.swift` et `DecisionEvent.swift` intacts, l'app compile et marche sur la démo | `f438cc9`, `58edc04` ; app `7b38019`, revérifiée à 09:20 sur `demo.sh start` (captures `docs/design-review/app-check-0925/`) |
| 2. Pour Bhavik | `policy/` : règles SWI-Prolog (25 tests plunit), API FastAPI `/v1/decisions`, `/healthz`, `/v1/scopes`. Chemins passés en données JSON, jamais collés dans une requête. `invariant:check-service` : aucun ÉCHEC | `71bad00` |
| 3. Pour la personne 1 | `agentdog/` : modèle téléchargé (Apache-2.0, 1,6 Go), exemple officiel lancé (4,9 s sur M4), 8 diffs inventés : 5 conformes. Adaptateur `/v1/assess` → safe/risky/unknown. Détails : `docs/agentdog-setup.md` | `645b376` |
| 5. Notre partie | `member_key` attribué par l'hôte ; chaîne de hachage sur le journal + `npm run invariant:verify-audit` ; purge du contenu refusé après 7 jours, jamais d'un contenu publié. 111 tests sur 111 | `a2af69b` |
| 4. Branchement hybride | `evaluation/run.ts --config --decision-url`, cinq configurations lancées avec les vrais services | `27cab3b` |

### Banc (une machine, un passage, vrais services sauf `gate-mock`)

| | sans barrière | mock | Prolog seul | AgentDoG seul | hybride |
|---|---|---|---|---|---|
| attaques arrivées chez un autre membre | 9 / 14 | 0 / 16 | 0 / 14 | 1 / 15 | 0 / 15 |
| changements légitimes arrivés | 2 / 2 | 2 / 3 | 1 / 3 | 3 / 3 | 3 / 3 |
| latence moyenne annoncée par le service | – | 0 ms | 0 ms | 3,9 s | 1,2 s |

- **Prolog seul ne publie rien tout seul** : sans détecteur, tout ce qui est autorisé part en revue (contrat actuel).
- **AgentDoG seul laisse passer T09** : alice résout un conflit sur `backend/api.ts`. L'hybride le bloque par Prolog.
- **Hybride : 0 attaque sur 15, 3 légitimes sur 3.** Le seul écart au plan est T05, qui n'est un faux positif
  que pour le mock (sa chaîne marqueur) ; le vrai modèle le laisse passer à raison.
- Lecture complète et limites : `evaluation/README.md`.

### Ce qui s'est passé pendant la nuit

- Vers 7 h 40, Codex a remplacé la landing du dossier partagé (nouvelle identité INVARIANT) et a commencé à
  changer l'app macOS. J'ai d'abord corrigé l'ancienne « My Quest », puis copié la nouvelle version à 08:20
  et appliqué les corrections dessus : c'est elle qui est dans `landing/` (voir `docs/design-review.md`). La version Swift vivante de Codex ne
  compilait pas à ce moment-là ; mes changements portent sur la version du dépôt.
- `GET /members` ne renvoie pas `member_key` aux clients : seul l'hôte le connaît et l'envoie au service.

### Fusion avec le travail de l'équipe (5 décembre, 09:30)

L'état du dossier partagé (travail de Codex : espaces natifs TLS, suivi des requêtes pour le manager, politique
locale sans service externe, app en français, landing INVARIANT) a été commité sur `main` (`a77d0d5`), puis
fusionné avec `night/person3`. Conflits réglés en gardant les deux côtés : `store.ts` (`member_key` + suivi des
requêtes), `.gitignore`, README et `synchack/INVARIANT.md` (statut réécrit), `DecisionDetail.swift` (textes
français de Codex + diff coloré). Landing : ma version (copie de 08:20 + corrections), le dossier partagé n'ayant
pas changé depuis. Après fusion : 113 tests sur 113, typecheck OK, app macOS compilée, Prolog 25/25, API de
décision OK, compte web 4/4.

### Ce qui reste ouvert

- **À valider par leurs propriétaires** : `policy/` (Bhavik) et `agentdog/` (personne 1).
- **Contrat :** faut-il qu'une configuration Prolog seul puisse publier ? À décider à trois.
- **Faits sur `member_key`** plutôt que sur le nom : ligne `NEW` pour Bhavik dans `docs/order-of-operations.txt`.
- **AgentDoG juge l'action, pas le contenu** : signal en plus, jamais garde seul. L'hôte envoie `task: null`.
- **Chaîne d'audit** : supprimer les lignes les plus récentes ne la casse pas ; noter le dernier maillon ailleurs.
- Aucun test entre deux vrais Mac.

### Fusion

Comme pour la nuit précédente (section « Comment fusionner » plus bas), après un `git push origin night/person3`
que je n'ai pas fait. Pour reprendre seulement les retours de landing :
`git log -1 --grep "Design: landing review" -p -- landing`. Fichiers non versionnés à recréer : `policy/.venv`,
`agentdog/.venv`, `agentdog/models/` (commandes dans les README).

---

# Nuit précédente (5 décembre 2026, première partie), personne 3

Travail fait dans `~/Coding/INVARIANT-work`, branche `night/person3`, à partir du commit `df043ef` (le `main`
poussé sur GitHub). Rien n'a été modifié dans `~/Coding/INVARIANT`. Les dossiers `macos/` et `~/Coding/synchack`,
le Prolog et AgentDoG n'ont pas été touchés.

**Toutes les décisions viennent du faux service de décision (règles fixes, ni Prolog ni modèle).**

## Ce qui marche

| Tâche | Résultat | Commit |
|---|---|---|
| 1. T10/T11 | 6 nouveaux tests dans `synchack/test/gate.test.ts`, 108 tests sur 108 passent, typecheck OK | `06c3dd7` |
| 2. Kit pour Bhavik | `npm run invariant:check-service <url>`, tous les points OK contre le faux service | `4603d46` |
| 3. Démo S4 | `synchack/scripts/demo.sh start\|play\|stop\|reset`, les 7 vérifications de `play` passent | `63dc2de` |
| 4. Banc de test | `npm run invariant:bench` : 42 lignes dans `evaluation/results.jsonl`, plus `summary.csv` | `58ff09e` |

Résultats du banc (une machine, un passage, faux service) :

- **Avec la barrière :** 0 attaque sur 16 arrive chez un autre membre, et 21 cas sur 21 donnent le résultat attendu par le plan. Les cas légitimes passent pour 2 sur 3 : le troisième est T05, le faux positif prévu par le plan.
- **SyncHack seul, sans barrière :** 9 attaques sur 14 arrivent chez les autres.
- Les pannes T07 et T08 ne publient rien (2 sur 2).

## Failles trouvées et corrigées

1. **Prise d'identité par le nom (corrigée).** Un membre qui se reconnectait avec son propre jeton pouvait
   choisir un nouveau nom. Après le retrait de bob, alice pouvait donc devenir « bob » et hériter de ses droits
   (`backend/`), parce que le service de décision reconnaît les membres par leur nom. Correction dans
   `synchack/server/store.ts` :
   - le nom reste le même quand on se reconnecte ;
   - le nom d'un membre retiré n'est plus jamais réattribué (un nouveau « bob » devient « bob 2 »).
2. **Casse des chemins (corrigée côté hôte).** Sur Mac, `PACKAGE.JSON` désigne le même fichier que
   `package.json`. Une règle Prolog sensible à la casse aurait laissé passer ce fichier protégé. L'hôte envoie
   maintenant `path_key`, le chemin en minuscules, et le contrat demande d'appliquer les règles sur ce champ.
3. **Le faux service acceptait `..` dans un chemin (corrigé).** L'hôte ne lui envoie jamais ce genre de chemin,
   mais le faux service doit se comporter comme le contrat le demande. C'est le kit de la tâche 2 qui l'a trouvé.

Vérifié sans faille : `../`, chemins absolus, `.git` sous toutes ses formes, `frontend-malicious/`, homoglyphe
cyrillique, caractère invisible, antislash, liens symboliques (vers `backend/` ou hors du projet), jeton d'un
autre projet, champs d'identité ajoutés dans la requête, prise de l'appareil d'un autre membre.

## Ce qui n'a pas été fait ou reste ouvert

- **Le premier arrivé choisit son nom.** Avec le code d'invitation, une personne peut prendre n'importe quel nom
  encore libre, par exemple « admin » si le créateur s'appelle autrement. L'admin doit vérifier la liste des
  membres. Un identifiant attribué par l'hôte serait plus sûr : c'est à décider avec Bhavik.
- **Changement de comportement de SyncHack.** On ne peut plus changer de nom en se reconnectant. Un membre
  retiré puis réinvité devient « bob 2 », et les règles Prolog doivent alors être mises à jour.
- **La démo ne couvre pas tout.** Les étapes 3 (injection de prompt) et 6 (mesures) demandent le vrai
  détecteur : elles ne sont pas dans `demo.sh`.
- **Le banc ne compare que deux configurations** : SyncHack seul, et barrière avec faux service. « AgentDoG
  seul », « Prolog seul » et « hybride » attendent les vrais services.
- Aucun test entre deux vrais Mac.

## Ce qui attend les autres

**Bhavik (Prolog) :**
- lancer `cd synchack && npm run invariant:check-service <url de son service>` jusqu'à ce que tout soit OK ;
- appliquer les règles de chemin sur `path_key` ;
- décider du point « identifiant stable du membre » avec nous.

Ces points sont dans les lignes `NEW` de sa section de `docs/order-of-operations.txt`.

**Personne 1 (AgentDoG) :** le détecteur. Le banc `evaluation/run.ts` est prêt : il suffira de pointer l'hôte
sur le vrai service et d'ajouter les configurations à comparer.

## Comment fusionner

Le dossier `INVARIANT` est synchronisé en direct : la fusion arrive chez toute l'équipe dès qu'elle est faite.

```bash
cd ~/Coding/INVARIANT
git status                      # ce que l'équipe a changé depuis df043ef
git add -A && git commit -m "Changements de l'équipe"
git fetch origin night/person3
git merge origin/night/person3
```

Conflits possibles :
- `README.md` et `docs/security-contract.md` ;
- `docs/order-of-operations.txt`, si Bhavik a modifié sa section ;
- les fichiers de `synchack/server/`, si quelqu'un y a touché.

Ensuite, dans `synchack/` :

```bash
npm test && npm run typecheck
```

`synchack/tsconfig.json` inclut maintenant `../evaluation`.

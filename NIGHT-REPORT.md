# Rapport de nuit (5 décembre 2026), personne 3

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

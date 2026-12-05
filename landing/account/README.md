# Compte web INVARIANT

Le compte web gère une inscription, une connexion et une session individuelle. Les droits sur les espaces et les fichiers restent dans l’app macOS et utilisent les invitations TLS de SyncHack.

## Démarrage local

Depuis la racine du projet, avec Node.js 24 ou supérieur.

```sh
node landing/account/server.mjs
node --test landing/account/server.test.mjs
```

Le serveur écoute sur `http://127.0.0.1:4173`. La page `/account/` accepte `?lang=fr`, `?lang=en` et `?lang=sv`. Les pages, les illustrations ainsi que les téléchargements de la landing sont servis sur la même origine. Sur un hébergement statique, la page indique que le service de compte est indisponible.

## Déploiement privé

Sur l’hôte, configure `PORT` et `INVARIANT_ACCOUNT_DIR`. Le répertoire est privé (`0700`) et situé hors de `landing`. Par défaut, la base est créée dans `~/Library/Application Support/INVARIANT/WebAccount` sur macOS ou dans l’espace d’état utilisateur sur Linux. Sauvegarde ce répertoire avec les données privées de l’hôte.

Définis `INVARIANT_ACCOUNT_ORIGIN` à l’origine HTTPS exacte de la page, par exemple `https://invariant.example.com`. Le serveur écoute sur `127.0.0.1`. Le reverse proxy termine TLS et transmet l’en-tête `Host` public. Applique une limite par client au proxy pour les routes de connexion et d’inscription. `INVARIANT_ACCOUNT_SIGNUP=0` ferme les inscriptions et laisse les comptes existants se connecter. Les adresses utilisées ici servent d’identifiants. La vérification d’adresse et la récupération de compte nécessitent un service e-mail à connecter.

L’application reprend de l’API de connexion ORVECT la séparation entre identité et droits métier ainsi que le modèle de session révocable stockée côté serveur. Les mots de passe utilisent scrypt avec un sel individuel. Seule l’empreinte du jeton de session est conservée dans SQLite. Le navigateur reçoit un cookie `HttpOnly`, `SameSite=Strict`, `Secure` en mode HTTPS. Les sessions expirent après 12 heures et sont révoquées à la déconnexion.

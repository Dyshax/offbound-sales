# Offbound Sales

Extension Chrome pour suivre les appels commerciaux. Le prompteur suggère la prochaine question. Le mémo reprend les questions posées et les réponses du prospect. Après l’appel, tu peux relire le débrief ou analyser une vidéo.

## Utiliser l’extension

Pour une première installation, ouvre `chrome://extensions` dans Chrome 124 ou une version plus récente. Active le mode développeur, puis clique sur **Charger l’extension non empaquetée**. Sélectionne le dossier `extension`, ou le dossier extrait du ZIP qui contient `manifest.json`.

Pour mettre à jour une installation existante, garde le même chemin et clique sur **Actualiser** sur sa fiche Chrome. Les bilans et vidéos sont liés au profil Chrome et à l’identifiant de l’extension. Désinstaller l’extension peut effacer ces données.

Connecte ton fournisseur IA dans **Mon compte**. Pour le direct audio, autorise le microphone et partage le son de la visio. Tu peux aussi utiliser les sous-titres de Google Meet. Préviens les participants avant de démarrer. L’audio à transcrire est envoyé à OpenAI et le texte à analyser au fournisseur du coach.

## Travailler dans le projet

| Dossier | Contenu |
|---|---|
| `extension/` | Code chargé par Chrome, visuels, méthode et prompt R1 |
| `tests/` | Tests du coach, des pistes audio, de la fenêtre flottante et des bilans |
| `docs/` | Charte graphique et guide de closing pour le commercial |
| `scripts/` | Construction du ZIP et liste des fichiers distribués |
| `dist/` | ZIP généré localement, exclu de Git |

Le coach lit `extension/prompt-r1.md` et `extension/method.json`. Le guide `docs/closing.md` sert de référence humaine.

## Vérifier et livrer

Depuis la racine du dépôt, lance les tests unitaires avec Node.js 24 et crée le ZIP avec Python 3.11 ou plus récent.

```sh
node --test tests/live-coach.cjs tests/live-audio.cjs
python scripts/build.py
```

Les tests Chrome nécessitent Playwright Core et Chrome for Testing. Renseigne `PLAYWRIGHT_CORE_PATH` et `CHROME_FOR_TESTING` si nécessaire. Pour le test vidéo, installe aussi le module Python `av`. Les services IA sont simulés.

```sh
node tests/extension-smoke.cjs
node tests/extension-space.cjs
```

Pour publier une nouvelle version, ajuste `version` dans `extension/manifest.json`. Ajoute chaque nouvelle ressource nécessaire à `scripts/fichiers.txt`. Le script vérifie chaque fichier du ZIP avant de le placer dans `dist/`.

<p align="center">
  <img src="docs/images/banner.webp" alt="Wiki Masters QoL, avec une collection triée par prix et le panneau de l'extension" width="100%">
</p>

<h1 align="center">Wiki Masters QoL</h1>

<p align="center">
  <strong>Le prix moyen du marché sur chaque carte, et ta collection triée par prix.</strong><br>
  Extension pour Chrome, Opera GX, Brave, Edge et Firefox.
</p>

<p align="center">
  <a href="https://github.com/Kitsoune/wm-qol/releases/latest"><img src="https://img.shields.io/github/v/release/Kitsoune/wm-qol?color=34d399" alt="Dernière version"></a>
  <img src="https://img.shields.io/badge/Chrome-Manifest%20V3-12382b?logo=googlechrome&logoColor=white" alt="Chrome Manifest V3">
  <img src="https://img.shields.io/badge/Firefox-compatible-12382b?logo=firefoxbrowser&logoColor=white" alt="Firefox compatible">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-12382b" alt="Licence MIT"></a>
</p>

Petite extension de confort pour [Wiki Masters](https://www.wiki-masters.com/). Elle **mémorise le prix moyen du marché** de tes cartes et **trie toute ta collection**, toutes pages confondues.

<p align="center">
  <img src="docs/images/vue.webp" alt="La collection triée par prix, avec le panneau de l'extension ouvert" width="100%">
</p>

<p align="center"><sub>Les cartes et les prix de ces images sont des données de démonstration.</sub></p>

## Elle ne fait que lire

- **Aucun clic automatique**, aucune vente, aucune enchère.
- Le scan, lancé par toi, envoie les mêmes requêtes de lecture que le site, à cadence modérée.
- Seules **tes** cartes sont lues. Rien n'est enregistré ni affiché sur la collection d'un ami.

## Ce que tu vois

| Top prix | Stats |
| :---: | :---: |
| ![Le classement des cartes les plus chères](docs/images/top.webp) | ![La valeur du compte et son évolution](docs/images/stats.webp) |

## Installation

Rends-toi sur l'onglet [**Releases**](https://github.com/Kitsoune/wm-qol/releases) et télécharge la version correspondant à ton navigateur :

* **Chrome, Opera GX, Brave, Edge** : `wm-qol-chrome-vX.X.X.zip`
* **Mozilla Firefox** : `wm-qol-firefox-vX.X.X.zip` ou `wm-qol-firefox-vX.X.X.xpi`

### Google Chrome, Opera GX, Brave, Edge (Chromium)

1. Télécharge et **dézippe** l'archive `wm-qol-chrome-vX.X.X.zip`.
2. Ouvre la page des extensions de ton navigateur :
   * **Chrome / Brave** : tape `chrome://extensions` dans la barre d'adresse
   * **Opera GX** : tape `opera://extensions`
   * **Edge** : tape `edge://extensions`
3. Active le **Mode développeur** (interrupteur en haut à droite).
4. Clique sur **« Charger l'extension non empaquetée »** (ou glisse-dépose le dossier).
5. Sélectionne le dossier dézippé.
6. Ouvre ou rafraîchis ta page [Wiki Masters Collection](https://www.wiki-masters.com/collection) !

### Mozilla Firefox

Firefox utilise une architecture différente pour les scripts d'arrière-plan (`background.scripts` au lieu de `service_worker`). Une version dédiée est donc fournie.

1. Télécharge `wm-qol-firefox-vX.X.X.zip` (ou le fichier `.xpi`).
2. Ouvre un nouvel onglet et colle dans la barre d'adresse :
   ```text
   about:debugging#/runtime/this-firefox
   ```
3. Clique sur le bouton **« Charger un module temporaire… »** (Load Temporary Add-on).
4. Sélectionne directement le fichier `.zip` ou `.xpi` téléchargé (pas besoin de le dézipper !), ou choisis le `manifest.json` à l'intérieur du dossier dézippé.
5. L'extension s'installe et s'active immédiatement.
6. Ouvre ou rafraîchis la page [Wiki Masters Collection](https://www.wiki-masters.com/collection).

> [!NOTE]
> **Remarque pour Firefox standard :** Mozilla n'autorise l'installation d'extensions non publiées sur le store officiel qu'en mode temporaire. L'extension reste active tant que Firefox est ouvert. Si tu redémarres Firefox, il te suffit de la recharger en un clic depuis `about:debugging`.

## Utilisation

Le bouton rond en bas à droite ouvre le panneau (raccourci : `Alt+Maj+Q`).

* **Scanner les nouvelles** (`Alt+Maj+S`) : relève le prix des cartes jamais vérifiées, avec barre de progression et temps restant. **Tout rafraîchir** relit ta collection et redemande les prix de plus de 10 min.
* **Prix manquants** : redemande le prix des cartes qui n'en ont pas, y compris celles déjà vérifiées sans résultat. Les cartes affichées sur ta page Collection passent en premier, dans l'ordre de la page (sauf celles vérifiées depuis moins de 24 h), puis les nouvelles cartes (jamais vérifiées), puis les plus anciennement vérifiées. **Réglages → Cartes max par scan** limite le nombre de prix demandés par scan (pour étaler sur plusieurs jours).
* **Vue → Toute la collection** : tri par prix (plus chères / moins chères), filtre par rareté, doublons seulement. Clique sur **Appliquer** : la page se recharge et le site affiche lui-même tes vraies cartes dans le nouvel ordre, toutes pages confondues. Les cartes sans prix sont placées à la fin.
* **Vue → Page affichée** : réordonne seulement les cartes à l'écran, sans rechargement.
* **Badges** : `⌀ 508` sur chaque carte dont le prix est connu, `▲`/`▼` si le prix a bougé depuis le relevé précédent, `×3` sur les doublons. Un badge grisé a plus de 7 jours.
* **Top prix / Doublons** : classements de toute la collection, avec filtres par nom, étiquette (ou « Sans étiquette ») et rareté.
* **Étiqueter** : règle d'abord les filtres du site (rareté, « Sans étiquette », tri…), puis choisis une de tes étiquettes (ou une nouvelle) et une plage de pages (ex. 1 à 20) : l'extension étiquette les cartes de ces pages. Favoris ★ et shiny (version brillante, toutes raretés) ignorés par défaut. Une confirmation résume tout avant modification ; « Arrêter » interrompt. **Relire les étiquettes** relit seulement la liste des cartes (1 requête par page de 50), sans toucher aux prix ; l'export CSV contient une colonne « Étiquettes ».
* **Stats** : valeur du compte, moyenne, médiane, courbe d'évolution (un relevé par jour de scan), détail par rareté.
* **Limites apprises** : séparément pour les pages de collection et pour les prix (ce ne sont pas les mêmes limites). À chaque refus du serveur (HTTP 403/429), l'extension note le nombre de requêtes faites juste avant (sur 10 s, 1 min, 5 min, 15 min) et la durée du blocage. Après 3 blocages (un seul peut venir de ta navigation manuelle), elle prend la valeur médiane, reste à 80 % de cette limite, attend directement la durée habituelle d'un blocage au lieu de réessayer toutes les 10 s, et estime la durée des scans. Détail et remise à zéro dans **Réglages**.
* **Réglages** : badges, prix abrégés, scan doux, panneau à gauche, surlignage des cartes au-dessus d'un prix, export CSV, effacement des prix.
* **Prix retenu** : la moyenne de la dernière semaine avec des ventes, pour chaque rareté (la même que « Prix moyen de la semaine » dans l'onglet Marché d'une carte et dans « Mettre aux enchères »).
* **Mémorisation manuelle** : ouvre une de tes cartes puis son onglet « Marché » ou « Mettre aux enchères » : le prix moyen affiché est enregistré.

## Développement

Si tu souhaites cloner le dépôt et générer toi-même les packages :

```bash
npm run build
```

Les archives prêtes pour les deux navigateurs seront créées dans `dist/` :
* `dist/wm-qol-chrome-vX.X.X.zip`
* `dist/wm-qol-firefox-vX.X.X.zip`
* `dist/wm-qol-firefox-vX.X.X.xpi`

`npm test` vérifie la logique de tri et de fusion des prix (`lib.js`).

## Licence

[MIT](LICENSE). Projet indépendant, sans lien avec l'équipe de Wiki Masters.

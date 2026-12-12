# Charte visuelle Offbound

Relevé de la page d’accueil du 3 décembre 2026. Les dimensions sont en pixels CSS. Le relevé mobile correspond à une fenêtre de 390 px. [Page de référence](https://offbound.fr/)

## Couleurs

| Usage | Valeur |
| --- | --- |
| Fond de page, carte Structure, texte sur boutons bleus | `#E9E3D2` |
| Bouton principal, mots accentués dans les titres, fond de la carte Scale | `#2424E0` |
| Titres sur fond clair | `#141414` |
| Texte courant, fond de la carte Mastermind et du pied de page | `#1A1A1A` |
| Sous-titre d’introduction | `#404040` |
| Bordures neutres | `#D5D0C3` |

## Typographie

ZT Nature. Regular 400 pour lire, Medium 500 pour agir, SemiBold 600 pour les titres. Les titres combinent texte sombre et quelques mots bleus sur la même ligne.

| Élément | Ordinateur · taille / interligne | Mobile · taille / interligne | Graisse |
| --- | --- | --- | --- |
| Titre d’ouverture | 72 / 72 | 40 / 41,6 | 600 |
| Titre des offres | 48 / 48 | 30 / 37,5 | 600 |
| Introduction | 18 / 28 | 18 / 28 | 400 |
| Texte courant | 16 / 24 | 16 / 24 | 400 |
| Navigation ordinateur | 14 / 20 | Menu compact | 400 |
| Bouton de navigation ordinateur | 14 / 20 | — | 500 |

Espacement des lettres des deux titres : `-0.025em`. Le titre d’ouverture prévoit aussi un palier à 96 px sur les très grands écrans.

## Disposition

| Bloc | Construction |
| --- | --- |
| Navigation | Capsule centrée, collante à 12 px du haut. Logo à gauche, liens au centre, action à droite. Sable à 80 % d’opacité, flou d’arrière-plan de 12 px et ombre douce. |
| Ouverture | Une colonne centrée. Avatars et preuve sociale, grand titre, introduction, vidéo, puis bouton. 24 px entre les éléments du groupe de texte. Introduction limitée à 768 px. |
| Marges d’ouverture | 80 px en haut sur ordinateur, 56 px sur mobile. 16 px sur les côtés et 64 px en bas. |
| Offres | Titre centré puis trois cartes de même largeur sur grand écran. Une colonne sur petit écran. Écart de 20 px entre cartes, rayon de 16 px, espace intérieur de 32 px sur ordinateur et 28 px sur mobile. |
| Hiérarchie des cartes | Structure en sable avec un contour bleu de 2 px et un halo. Scale en bleu avec texte sable. Mastermind en anthracite avec texte sable. Contenu aligné à gauche et même ordre de lecture dans les trois cartes. |
| Rythme vertical | La section des offres utilise 112 px en haut et en bas sur ordinateur, 80 px sur mobile. |
| Suite de page | Chiffres et photos, résultats clients en vidéo, retours d’accompagnement, guides du blog, rappel du diagnostic, témoignages filtrables, puis pied de page sombre organisé par familles de liens. |
| Bouton principal | Capsule bleue, texte sable, flèche à droite. Dans la navigation, 10 px de marge interne verticale, 20 px horizontale, 8 px entre texte et flèche. Au survol, le bouton grossit de 3 % et la flèche avance. |

## Base CSS à copier

```css
:root {
  --sable: #e9e3d2;
  --bleu: #2424e0;
  --titre: #141414;
  --texte: #1a1a1a;
  --secondaire: #404040;
  --bordure: #d5d0c3;
  --police: "ZT Nature", -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
  --rayon-carte: 16px;
  --rayon-bouton: 9999px;
  --approche-titre: -0.025em;
}
```

## Dans Offbound Sales

Le formulaire reprend l’introduction centrée et le bouton bleu. Dans le coach, les réponses du prospect et la prochaine question se lisent côte à côte. Sur une fenêtre étroite, la question passe en premier. Les panneaux de lecture utilisent une teinte plus claire dérivée du sable.

# Standards UX/UI — niveau studio senior

## Fondations
- Grille d'espacement : multiples de 4 px (4, 8, 12, 16, 24, 32, 48, 64…). Aucune valeur arbitraire.
- Typographie : une famille principale de qualité (ex. Inter, Geist, Manrope, ou une police de caractère adaptée à la marque), 5 à 7 tailles maximum, interlignage 1,4–1,6 pour le texte, 1,1–1,25 pour les titres, longueur de ligne 60–75 caractères.
- Couleur : 1 couleur de marque + neutres + couleurs sémantiques (succès, alerte, erreur, info). Contraste WCAG AA minimum (4,5:1 texte normal, 3:1 grands textes et éléments d'interface). Mode sombre conçu, pas inversé.
- Profondeur : ombres douces et cohérentes (2–3 niveaux), rayons cohérents (une seule échelle).
- Icônes : une seule bibliothèque (ex. Lucide), taille et trait cohérents.

## Hiérarchie et lisibilité
- Un seul objectif principal par écran, un seul bouton primaire visible.
- Hiérarchie par taille, graisse et couleur — pas uniquement par la couleur.
- Alignements stricts, beaucoup d'espace blanc, regroupement par proximité (loi de proximité).
- Loi de Hick : limiter les choix. Loi de Fitts : cibles larges (≥ 44×44 px sur mobile), actions fréquentes à portée.

## États obligatoires
Chaque écran et composant gère : chargement (squelettes plutôt que spinners plein écran), vide (explication + action), erreur (message humain + comment s'en sortir), succès (retour visible), désactivé, focus clavier visible.

## Interactions
- Retour immédiat à chaque action (< 100 ms perçus), mises à jour optimistes quand c'est sûr.
- Animations courtes (150–250 ms), easing naturel, respect de prefers-reduced-motion.
- Formulaires : labels visibles, validation au bon moment (à la sortie du champ), messages d'erreur précis à côté du champ, autocomplete correct.

## Contenu
- Textes courts, verbes d'action sur les boutons ("Créer ma facture", pas "Valider").
- Jamais de lorem ipsum en production. Données d'exemple réalistes.

## Responsive et accessibilité
- Mobile d'abord. Tester 390 px, 768 px, 1440 px.
- HTML sémantique, navigation complète au clavier, attributs ARIA seulement si nécessaire, textes alternatifs, langue déclarée.

## À éviter (signes d'une UI "générée")
Dégradés violets génériques, ombres lourdes partout, emojis comme icônes, cartes identiques en grille sans hiérarchie, textes centrés partout, boutons de 5 couleurs différentes, polices système par défaut sans intention.

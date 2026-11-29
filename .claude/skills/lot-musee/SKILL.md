---
name: lot-musee
description: Mener un lot de travail sur le musée virtuel de bout en bout (moteur, Musée des Horizons ou musée d'un client) en suivant les règles du projet - lecture de l'état du projet, accord du porteur, tests avant et après, captures ordinateur et téléphone, aperçu, mise à jour de docs/etat-du-projet.md, commit et envoi. À utiliser dès que le porteur demande de lancer, faire, reprendre ou terminer un lot (par exemple « lance le lot P4 », « corrige les cartels », « fais le lot suivant »), ou toute modification du moteur ou d'un musée.
---

# Mener un lot sur le musée virtuel

Un **lot** est un travail de 1 à 3 jours qui se termine par un aperçu montré au porteur. Le porteur n'est pas développeur : tout ce qui lui est destiné est en français simple, avec des commandes exactes à copier sur Mac, chacune dans son propre bloc `bash`.

Suivre les étapes dans l'ordre. Ne pas en sauter : si l'une est impossible (pas de Blender, pas de vrai téléphone), le dire dans le compte rendu.

## 1. Avant de toucher à quoi que ce soit

1. Lire `CLAUDE.md`, puis dans `docs/etat-du-projet.md` les sections 1, 2, 4, 5 et 8 en entier, et dans la section 3 les rubriques qui concernent le lot (chercher par titre).
2. Si le lot vient de l'audit du 27 novembre 2026 (codes P1 à P13, V1 à V11), relire sa fiche dans la page d'audit (lien dans la rubrique « Audit complet des deux musées ») : contenu, constats liés, et ce que le lot attend du porteur.
3. Vérifier que le porteur a donné son accord **pour ce lot précis**. Un accord donné pour un autre lot ne compte pas.
4. **Identité visuelle** : si le lot change ce que le visiteur voit du style (couleurs, typographie, cadres, décors, mise en page, page de choix…), ne rien appliquer sans l'avis du porteur. Préparer d'abord un aperçu avant/après (étape 4), le montrer, attendre sa réponse.
5. Respecter les décisions de la section 2 (Three.js, Vercel en pause, vraies œuvres…). Pour en contester une, le dire au porteur, ne pas passer outre.
6. Vérifier la branche : travailler sur la branche de travail de la session, jamais directement sur `main`, et ne rien envoyer sur `main` sans accord explicite.

## 2. Musée d'un client : règles de confidentialité

Le dépôt du moteur est **public**. Le musée d'un client (aujourd'hui `120-ans`) vit dans son propre dépôt privé, rangé dans `public/museums/<musée>/` et ignoré par le dépôt du moteur.

- Rien du musée client ne va dans le dépôt du moteur : ni image, ni texte, ni cartel, ni capture, ni note sur l'exposition, ni nom de personne. **Pas même dans `docs/`.** Dans `docs/etat-du-projet.md`, décrire le travail en termes génériques (« trois fiches corrigées dans la chambre forte »).
- Pour travailler dessus dans une session cloud : joindre le dépôt privé à la session, puis `npm run musee -- relier <musée> <adresse>`. Enregistrer et envoyer les changements **dans le dépôt du musée** (`git -C public/museums/<musée> …`), puis dire au porteur de lancer `npm run musee -- synchroniser`.
- Ne jamais lancer `npm run licences -- <musée client>` : la commande écrit dans `docs/licences.md`, fichier public.
- Une page d'aperçu publiée ne montre **aucun** contenu client. Pour le musée client, l'aperçu est un fichier local envoyé au porteur, marqué « privé, ne pas publier ».
- Ne jamais écrire de fichier de travail à la racine du dépôt : tout fichier temporaire va dans le dossier temporaire de la session.

## 3. État de départ, puis travail

1. Avant toute modification :
   - `npm run check` (contrôle du code et tests unitaires, 10 s environ) ;
   - `npm run test:e2e` (tests dans un navigateur, 15 min environ). **Attention** : ces tests effacent les musées `essai-…`. Le test « l'eau de la fontaine » échoue parfois quand la machine est chargée : le relancer seul avant de conclure (`npx playwright test tests/e2e/demo.spec.ts -g "eau de la fontaine" --trace off --workers 1`).
   - Noter les résultats : ils servent de comparaison.
2. Prendre les captures « avant » (étape 4), pour les vues que le lot va changer.
3. Faire le travail. Règles :
   - commentaires du code en français ;
   - tout nouveau comportement reçoit un test ;
   - dans les tests navigateur, attendre une condition que le moteur expose, jamais un délai fixe (section 8 de l'état du projet : `controls.gliding`, `holdClock`, `walkUntilBlocked`…) ;
   - si la géométrie d'une salle change (murs, portes, œuvres, mobilier, hauteur d'accrochage), la lumière précalculée de cette salle est périmée : `npm run lumiere -- <musée> --salle <salle>` (Blender requis, voir `docs/lumiere.md`). Si Blender n'est pas disponible, le dire et donner la commande au porteur.

## 4. Vérifier le rendu par des captures

Après les tests, **toujours** regarder le résultat en images, sur ordinateur et sur téléphone.

1. Lancer le musée : `npm run dev` (en arrière-plan), puis attendre que http://localhost:5173 réponde.
2. Lancer le script de captures fourni avec cette skill :

   ```bash
   node .claude/skills/lot-musee/captures.mjs --musee demo --sortie <dossier-temporaire>/apres
   ```

   Options : `--appareils ordi,portrait,paysage` (par défaut : les trois), `--salles atrium,cabinet` (par défaut : toutes), `--oeuvres id1,id2` (gros plans à 2,4 m), `--requete "&q=low"` (ajoutée à l'adresse), `--port 5173`. Il produit, pour chaque appareil, l'entrée, une vue par salle, les gros plans demandés et une planche de contact `planche.jpg`. Le faire avant (étape 3.2) et après, avec les mêmes options.
3. Regarder les planches, puis en pleine taille ce qui compte. Comparer avant et après.
4. Prudence : le navigateur d'ici dessine la 3D sans carte graphique. Une erreur de géométrie, d'échelle ou de mise en page se voit de façon fiable ; le grain fin d'une texture et la fluidité, non. Ce qui ne se vérifie qu'en vrai (Mac, iPhone, casque, VoiceOver) est noté « à vérifier par le porteur ».

## 5. Après le travail

1. Relancer `npm run check`, puis `npm run test:e2e`. Comparer avec l'état de départ. Un échec nouveau se corrige avant de continuer ; ne jamais désactiver ni affaiblir un test pour le faire passer.
2. Si le code livré au visiteur a changé : `npm run build`, et vérifier l'avertissement de taille et le poids de `dist/`.

## 6. Aperçu pour le porteur

1. Préparer une page simple : ce qui a changé, en quelques phrases, puis les captures avant/après côte à côte, ordinateur et téléphone, avec une légende par image.
2. Musée des Horizons ou moteur : la publier comme page privée (outil Artifact). Musée client : fichier local envoyé au porteur, jamais publié.
3. Pour un lot d'identité visuelle : l'aperçu vient **avant** l'application définitive, avec les choix possibles clairement nommés.

## 7. Mettre à jour l'état du projet, enregistrer, envoyer

1. Dans `docs/etat-du-projet.md` :
   - la date d'en-tête ;
   - une rubrique datée dans la section 3 : ce qui a été fait, les chiffres vérifiés (tests, mesures), le lien de l'aperçu ;
   - en section 4, ce que le porteur doit faire (avec les commandes exactes pour son Mac), et rayer ce qui est réglé ;
   - en section 5, toute limite découverte ; en sections 6 et 7, tout fichier, commande ou option nouveaux ; le nombre de tests en section 6.
2. Enregistrer avec un message en français qui dit ce qui change pour le visiteur ou le porteur, puis envoyer sur la branche de travail. Pour un musée client : un enregistrement dans son dépôt privé, un autre (générique) dans le moteur si le moteur a changé.
3. Ne jamais relier l'hébergement (Vercel) sans l'accord du porteur.

## 8. Compte rendu au porteur

Court et en français simple :
- ce qui a changé, en deux ou trois phrases ;
- le lien de l'aperçu (ou le fichier privé) ;
- les tests : nombre réussis avant et après ;
- ce qui reste à vérifier par lui, et les commandes exactes à lancer sur son Mac (récupérer le travail : `cd ~/musee-virtuel`, puis `git pull` ; musée client : `npm run musee -- synchroniser` ; lumière si besoin) ;
- la question qu'il doit trancher, s'il y en a une.

Puis s'arrêter : le lot suivant ne démarre pas sans son accord.

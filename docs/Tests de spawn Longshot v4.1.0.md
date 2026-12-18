# Essais de spawn sur Longshot v4.1.0

Essais sur Longshot v4.1.0 stable avec une seule instance à la fois et une copie de sauvegarde. Les acteurs ont été essayés séparément avec Link enfant. Les ennemis du bestiaire ont été testés près de l’Arbre Mojo. Les mini-boss ont été testés au milieu de la plaine d’Hyrule, depuis le point vérifié au sol (X 60,01 m, Y 158,88 m, Z 215,00 m). Le relevé inclut les essais préliminaires au bord de la plaine et le premier essai du Lézalfos en forêt.

Un impact est compté quand le moteur attribue les dégâts reçus par Link à l’acteur testé ou à son projectile. Un contact qui inflige des dégâts compte aussi comme impact. Les actions offensives sans dégâts sont relevées à partir de l’état de comportement de l’acteur. Après l’apparition, chaque ennemi est observé pendant environ 5 à 8,5 secondes.

## Bilan

- **34** ont touché Link.
- **4** ont joué une action offensive sans impact attribué.
- **37** ont été créés sans attaque relevée pendant l’essai.
- **1 plantage reproductible** avec le Lézalfos. Le jeu a créé l’acteur puis s’est arrêté, près de l’Arbre Mojo comme au milieu de la plaine.

Un essai sans attaque vaut pour la position, le délai et l’état du jeu utilisés. Les conditions propres à un donjon ou à un combat peuvent changer le résultat.

## Acteurs ayant touché Link

- **Bestiaire** — Amy, la benjamine, Araknon bleu, Araknon rouge, Baba mojo, Bari, Bémol, Beth, la troisième, Dièse, Dinolfos, Dodongo, Dodongo junior, Esprit, Feu visqueux, Freezard, Grand Moblin, Grossbaffe, Jo, la cadette, Larve de Gohma, Octorok, Pot volant, Sentinelle, Skull Kid, Skulltula, Stalfos (2 variantes), Tailpasaran, Tetdoss blanche, Tetdoss bleue, Wolfos
- **Mini-boss et combats intermédiaires** — Bigocto, Link noir, Poignant, Voleuse gerudo, Wolfos blanc

## Ennemis du bestiaire

| Acteur | Identifiant | Résultat | Observation |
| --- | --- | --- | --- |
| Âme | `Enemy_Poe_Big` | Créé, attaque non observée | `Sleep` |
| Amy, la benjamine | `Enemy_Poe_Amy` | A touché Link | 1 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` · `BasicAttack` |
| Anubis | `Enemy_Anubis` | Créé, attaque non observée | Aucun état de comportement relevé |
| Araknon bleu | `Enemy_Tektite_Blue` | A touché Link | 3 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` |
| Araknon rouge | `Enemy_Tektite_Red` | A touché Link | 3 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` |
| Armos | `Enemy_Amos` | Créé, attaque non observée | `Sleep` |
| Baba mojo | `Enemy_Dekubaba` | A touché Link | 2 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` · `BasicAttack` |
| Bari | `Enemy_Bari` | A touché Link | 2 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` · `BasicAttack` |
| Bémol | `Enemy_Poe_Flat` | A touché Link | 1 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` · `BasicAttack` |
| Beth, la troisième | `Enemy_Poe_Beth` | A touché Link | 1 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` · `BasicAttack` |
| Biri | `Enemy_Biri` | Créé, attaque non observée | `Walk` |
| Bulld'O | `Enemy_Shabom` | Créé, attaque non observée | Aucun état de comportement relevé |
| Chauve-souris | `Enemy_Keese` | Créé, attaque non observée | `Turn`, `Walk` |
| Chauve-souris de feu | `Enemy_Keese_Fire` | Créé, attaque non observée | `Turn`, `Walk` |
| Chauve-souris de glace | `Enemy_Keese_Ice` | Créé, attaque non observée | `Turn`, `Walk` |
| Coquillos | `Enemy_ShellBlade` | Créé, attaque non observée | `GetAngry`, `Provoke`, `Reaction`, `Turn`, `Wait` |
| Dalle volante | `Enemy_CrazyFloorTile` | Créé, attaque non observée | Aucun état de comportement relevé |
| Dièse | `Enemy_Poe_Sharp` | A touché Link | 1 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` · `BasicAttack` |
| Dinolfos | `Enemy_Dinolfos` | A touché Link | 3 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` · `BasicAttack` |
| Dodongo | `Enemy_Dodongo` | A touché Link | 1 impact(s) relevé(s), 2 quart(s) de cœur par coup · `fire` · `BasicAttack` |
| Dodongo junior | `Enemy_BabyDodongo` | A touché Link | 2 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` · `BasicAttack` |
| Effroi | `Enemy_ReDead` | Action offensive observée | `BasicAttack` |
| Esprit | `Enemy_Poe` | A touché Link | 2 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` · `BasicAttack` |
| Esprit | `Enemy_Poe_Hyrule` | Créé, attaque non observée | `GetUp`, `Strafe` |
| Fausse porte | `Enemy_TrickyDoor` | Créé, attaque non observée | Aucun état de comportement relevé |
| Fausse porte | `Enemy_TrickyDoor_SpiritTemple` | Créé, attaque non observée | Aucun état de comportement relevé |
| Feu visqueux | `Enemy_TorchSlug` | A touché Link | 1 impact(s) relevé(s), 4 quart(s) de cœur par coup · `body` · `BasicAttack` |
| Freezard | `Enemy_Freezard` | A touché Link | 1 impact(s) relevé(s), 1 quart(s) de cœur par coup · `body` |
| Gibdo | `Enemy_Gibdo` | Action offensive observée | `BasicAttack` |
| Grand Moblin | `Enemy_Moblin_Club` | A touché Link | 2 impact(s) relevé(s), 4 quart(s) de cœur par coup · `body`, `shockwave` · `BasicAttack` |
| Grossbaffe | `Enemy_Floormaster` | A touché Link | 1 impact(s) relevé(s), 4 quart(s) de cœur par coup · `body` · `RushAttack` |
| Hache-viande | `Enemy_IronKnuckle_Black` | Créé, attaque non observée | `Sit` |
| Hache-viande | `Enemy_IronKnuckle_Silver` | Créé, attaque non observée | `Sit` |
| Hache-viande | `Enemy_IronKnuckle_White` | Créé, attaque non observée | `Sit` |
| Jo, la cadette | `Enemy_Poe_Joelle` | A touché Link | 1 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` · `BasicAttack` |
| La Main | `Enemy_Wallmaster` | Créé, attaque non observée | `Wait` |
| Larve de Gohma | `Enemy_Gohma_Larva` | A touché Link | 1 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` · `BasicAttack` |
| Larve de Peahat | `Enemy_Peahat_Larva` | Action offensive observée | `BasicAttack` |
| Leever | `Enemy_Leever` | Créé, attaque non observée | `Appear`, `Disappear` |
| Leever | `Enemy_Leever_Big` | Créé, attaque non observée | `Appear`, `Disappear` |
| Like like | `Enemy_LikeLike` | Action offensive observée | `BasicAttack` |
| Manta | `Enemy_Stinger` | Créé, attaque non observée | `JumpOut`, `Walk` |
| Moblin | `Enemy_Moblin` | Créé, attaque non observée | `Wait` |
| Octorok | `Enemy_Octorok` | A touché Link | 1 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` · `BasicAttack` |
| Peahat | `Enemy_Peahat` | Créé, attaque non observée | `Wait`, `WakeUp` |
| Peste dingo | `Enemy_Scrub_Mad` | Créé, attaque non observée | `Wait` |
| Peste marchande | `Enemy_Scrub_Business` | Créé, attaque non observée | `Wait` |
| Peste mojo | `Enemy_Scrub_Deku` | Créé, attaque non observée | `Wait` |
| Pot volant | `Enemy_FlyingPot` | A touché Link | 1 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` |
| Sakdoss | `Enemy_Stalchild` | Créé, attaque non observée | `Appear`, `Disappear` |
| Sentinelle | `Enemy_Beamos` | A touché Link | 3 impact(s) relevé(s), 2 quart(s) de cœur par coup · `beam` |
| Skull Kid | `Enemy_SkullKid` | A touché Link | 1 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` · `BasicAttack` |
| Skulltula | `Enemy_Skulltula` | A touché Link | 1 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` · `BasicAttack` |
| Skulltula d'or | `Enemy_Skulltula_Gold` | Créé, attaque non observée | `Wait` |
| Skullwalltula | `Enemy_Skullwalltula` | Créé, attaque non observée | `Wait` |
| Spike | `Enemy_Spike` | Créé, attaque non observée | Aucun état de comportement relevé |
| Stalfos | `Enemy_Stalfos` | A touché Link | 1 impact(s) relevé(s), 4 quart(s) de cœur par coup · `smallWeapon` · `BasicAttack` |
| Stalfos | `Enemy_Stalfos_Weak` | A touché Link | 1 impact(s) relevé(s), 2 quart(s) de cœur par coup · `smallWeapon` · `ConsecutiveAttack` |
| Tailpasaran | `Enemy_Tailpasaran` | A touché Link | 1 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` |
| Tetdoss blanche | `Enemy_Bubble_White` | A touché Link | 1 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` · `BasicAttack` |
| Tetdoss bleue | `Enemy_Bubble_Blue` | A touché Link | 1 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` · `BasicAttack` |
| Tetdoss rouge | `Enemy_Bubble_Red` | Créé, attaque non observée | `Wait` |
| Tetdoss verte | `Enemy_Bubble_Green` | Créé, attaque non observée | `Walk` |
| Tetdoss verte | `Enemy_Bubble_Green_Big` | Créé, attaque non observée | `Walk` |
| Toukor | `Enemy_Guay` | Créé, attaque non observée | `Turn` |
| Wolfos | `Enemy_Wolfos` | A touché Link | 2 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` · `BasicAttack` |
| Œuf de Gohma | `Enemy_Gohma_Egg` | Créé, attaque non observée | Aucun état de comportement relevé |

## Mini-boss et combats intermédiaires

| Acteur | Identifiant | Résultat | Observation |
| --- | --- | --- | --- |
| Lézalfos | `Enemy_MiddleBoss_Lizalfos` | Plantage pendant l’essai | Acteur créé avant l’arrêt du jeu |
| Bigocto | `Enemy_MiddleBoss_BigOcto` | A touché Link | 1 impact(s) relevé(s), 2 quart(s) de cœur par coup · `body` |
| Meg, l'aînée | `Enemy_MiddleBoss_Poe_Meg` | Créé, attaque non observée | `Appear`, `Cower`, `Strafe`, `Wait` |
| Danse-flamme | `Enemy_MiddleBoss_FlareDancer` | Créé, attaque non observée | `Appear`, `Jump`, `Run` |
| Link noir | `Enemy_MiddleBoss_DarkLink` | A touché Link | 3 impact(s) relevé(s), 4 quart(s) de cœur par coup · `smallWeapon` · `BasicAttack` · après provocation |
| Poignant | `Enemy_DeadHand` | A touché Link | 1 impact(s) relevé(s), 8 quart(s) de cœur par coup · `body` · `BasicAttack` |
| Voleuse gerudo | `Enemy_MiddleBoss_GerudoThief` | A touché Link | 5 impact(s) relevé(s), 4 quart(s) de cœur par coup · `smallWeapon` · `BasicAttack` |
| Hache-viande | `Enemy_MiddleBoss_IronKnuckle_Nabooru` | Créé, attaque non observée | `Sit` |
| Wolfos blanc | `Enemy_Wolfos_White` | A touché Link | 3 impact(s) relevé(s), 4 quart(s) de cœur par coup · `body` · `BasicAttack` |

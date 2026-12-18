# Extension OLYCITY Livechat

Survole une vidéo, une image ou un GIF sur n'importe quel site : une pastille
**Livechat** à la roue OLYCITY apparaît en haut à droite. Un clic ouvre la page
livechat du site (`olycity.fr/livechat/`) avec ce média déjà prêt. Tu y
choisis le texte, le format, le destinataire et, pour une vidéo, le début et
la fin de l'extrait, puis tu envoies.

La connexion Discord se fait sur le site, avec le même compte que le tracker,
la musique et le bot : l'extension ne se connecte à rien elle-même.

- **Vidéos YouTube, clips et rediffusions Twitch/Kick, X, Reddit, TikTok,
  Instagram, Streamable, Vimeo, Dailymotion, Medal** : la pastille envoie le
  **lien**, et le moment où tu en es devient le début de l'extrait. Chaque
  OLYCITY Live lit ensuite la vidéo avec yt-dlp.
- **Toute autre image, GIF ou vidéo** (PNG, JPEG, WebP, GIF, MP4, WebM, MOV,
  500 Mo au plus) : l'extension récupère le fichier et le remet à la page
  livechat, comme si tu l'y avais déposé. Le site ne peut pas le télécharger
  lui-même, le navigateur l'en empêche.
- Un direct ne s'envoie pas (il ne se termine jamais), ni une vidéo protégée.
- Le bouton de l'extension, dans la barre du navigateur, ouvre aussi le
  livechat, avec la vidéo de l'onglet si c'est un site connu.

## Installation (Chrome, Edge, Brave, Opera)

1. Télécharge `olycity-livechat-extension.zip` depuis la page Live du
   tracker, puis dézippe-le dans un dossier que tu gardes.
2. Ouvre `chrome://extensions` (ou `edge://extensions`).
3. Active le **mode développeur** (en haut à droite).
4. Clique sur **Charger l'extension non empaquetée** et choisis le dossier.

Pour la mettre à jour : remplace le contenu du dossier par la nouvelle
version, puis clique sur ↻ dans `chrome://extensions`.

## Pour Liam

La réactivation du livechat chez les autres est sur la page livechat du site
(panneau « Réactiver le livechat »), et sur Discord : `/livechat-reactiver`.

L'identifiant de l'extension reste fixé par la clé publique de
`manifest.json` : `enlemeekfaobchkhfgealebaiabpmdgm`.

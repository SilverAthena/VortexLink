export type AppLanguage = 'fr' | 'en';

export const TRANSLATIONS = {
  fr: {
    // Navigation
    navMods: 'Mes mods',
    navCompare: 'Comparaison P2P',
    navCoopDownload: 'Télécharger ensemble',
    navDuplicates: 'Doublons',
    navGameDiag: 'Diagnostic & Bouclier',
    navFriends: 'Amis & Peer ID',
    navSettings: 'Paramètres',
    navPending: 'en attente',

    // Top bar & Sidebar
    vortexSource: 'Sources mods PC',
    noFolderLinked: 'Aucun dossier lié',
    clickToResync: 'Cliquer pour resynchroniser',
    scanOrImport: 'Scanner Vortex ou hors Vortex',
    connectVortex: 'Sources & dossiers',
    chat: 'Tchat',
    p2pReady: 'P2P prêt',
    reconnecting: 'Reconnexion',
    yourPrivatePeerId: 'Votre Peer ID privé',
    copy: 'Copier',
    copied: 'Copié',
    strictPrivacyNote:
      'Mode privé strict : personne ne peut vous voir sans cet identifiant exact.',
    editNicknameTitle: 'Modifier votre pseudo',
    retryConnectionTitle: 'Cliquer pour relancer la connexion au serveur P2P',
    updateBtnLabel: 'Mise à jour',
    updateAvailableBadge: 'Nouvelle version',
    checkingUpdate: 'Vérification...',

    // Tab titles
    tabMods: 'Bibliothèque de mods (Vortex & hors Vortex)',
    tabCompare: 'Comparaison P2P',
    tabCoopDownload: 'Télécharger des mods ensemble',
    tabDuplicates: 'Doublons & conflits',
    tabGameDiag: 'Diagnostic jeu, Bouclier MàJ & vérification',
    tabFriends: 'Amis & Peer ID privé',
    tabSettings: 'Paramètres & apparence',

    // Banners
    compareRequestFrom: 'souhaite comparer ses mods pour',
    decline: 'Refuser',
    acceptAndCompare: 'Accepter et comparer',
    accept: 'Accepter',
    privateInviteFrom: 'Invitation P2P privée de',
    close: 'Fermer',

    // Settings
    settingsTitle: 'Paramètres & personnalisation',
    settingsSubtitle:
      'Choisissez la langue, personnalisez librement les couleurs et la police avec prévisualisation en direct, et réglez vos préférences de synchronisation.',
    languageSection: 'Langue du logiciel',
    languageDesc: 'Basculer l’interface entre le français et l’anglais.',
    themeSection: 'Thème & palette de couleurs',
    themeDesc:
      'Choisissez un thème prédéfini ou composez vos propres couleurs avec les sélecteurs ci-dessous. L’aperçu se met à jour en direct avant application.',
    colorAccent: 'Couleur d’accent',
    colorBg: 'Arrière-plan',
    colorSurface: 'Panneaux / cartes',
    colorElevated: 'Surfaces secondaires',
    colorText: 'Texte principal',
    fontSection: 'Police & taille du texte',
    fontFamilyLabel: 'Police de l’interface',
    densityLabel: 'Taille d’affichage',
    densityCompact: 'Compacte',
    densityNormal: 'Normale',
    densityComfortable: 'Confortable',
    previewTitle: 'Prévisualisation en direct',
    previewSubtitle: 'Vérifiez le rendu avant d’appliquer vos changements.',
    applyThemeBtn: 'Appliquer cette apparence',
    resetThemeBtn: 'Réinitialiser par défaut',
    themeApplied: 'Apparence appliquée et enregistrée.',

    // Notifications & Updates settings
    notificationsEnabledLabel: 'Activer les notifications Windows / bureau (messages, images, demandes P2P, mods reçus)',
    autoReceiveCoopDownloadsLabel: 'Télécharger automatiquement les mods partagés dans « Télécharger ensemble » dans mon Vortex',
    updateSectionTitle: 'Mises à jour du logiciel (Wispbyte)',
    updateSectionDesc:
      'Vérifiez si une nouvelle version de VortexLink est disponible sur votre serveur Wispbyte et remplacez votre logiciel automatiquement sans manipulation.',
    currentVersionLabel: 'Version installée',
    checkUpdatesBtn: 'Vérifier les mises à jour',
    installUpdateBtn: 'Télécharger et remplacer automatiquement',
    upToDateMsg: 'Votre logiciel est déjà à jour.',
    updateReadyTitle: 'Mise à jour disponible',
    updateWebNote:
      'La mise à jour automatique s’effectue directement depuis l’extension VortexLink dans Vortex. Vous pouvez aussi télécharger la dernière version manuellement ci-dessous.',

    // Sync & Automation settings
    syncPrefsSection: 'Notifications, téléchargement & comparaison',
    nexusApiKeyLabel: 'Clé API personnelle Nexus Mods (optionnelle, stockée uniquement sur ce PC)',
    nexusApiKeyHelp:
      'Permet de télécharger automatiquement les archives de mods directement dans votre dossier Vortex sans ouvrir de pages web (gratuit sur Nexus Mods → Paramètres du site → API).',
    autoSyncModeLabel: 'Mode de téléchargement automatique préféré',
    autoSyncApiFirst: 'Téléchargement direct (API Nexus si clé présente, sinon file Vortex nxm://)',
    autoSyncNxmQueue: 'File d’attente Vortex automatique (nxm://)',
    autoSyncLinks: 'Ouverture des pages Nexus nettoyées',
    ignoreClientDefault: 'Ignorer les mods Client-side (textures/HUD) par défaut en comparaison',
    chatSoundsLabel: 'Activer un son discret lors d’un nouveau message ou demande P2P',
    autoOpenChatLabel: 'Ouvrir automatiquement le panneau de tchat à la réception d’un message',
    gameTestDurationLabel: 'Durée de test de stabilité du jeu avant fermeture automatique (secondes)',
    keepGameOpenDefaultLabel: 'Activer « Lancer sans fermer » par défaut dans le diagnostic jeu',

    // Bug report
    bugReportSection: 'Signaler un bug',
    bugReportDesc:
      'Décrivez le souci rencontré. Le signalement est envoyé discrètement sur votre serveur privé sans encombrer l’écran de qui que ce soit.',
    bugCategoryLabel: 'Type de problème',
    bugSummaryLabel: 'Description du bug',
    bugSummaryPlaceholder:
      'Ex : Tel mod ne se télécharge pas, la comparaison affiche un doublon erroné, le jeu crash...',
    bugIncludeTech: 'Joindre les informations techniques (jeu actif, nombre de mods, état P2P)',
    bugSendBtn: 'Envoyer le signalement',
    bugSending: 'Envoi en cours...',
    bugSentSuccess: 'Signalement envoyé discrètement. Merci !',

    // Game Launch Diagnostic
    gameDiagTitle: 'Test de lancement & détecteur de mod coupable',
    gameDiagSubtitle:
      'Lance votre jeu pour vérifier qu’il démarre sans crash avec vos mods Vortex, lit les logs d’erreur, puis referme le jeu automatiquement (ou le laisse ouvert si vous voulez jouer).',
    gameExeLabel: 'Exécutable du jeu (.exe / lanceur SKSE, SMAPI, etc.)',
    detectExeBtn: 'Détecter automatiquement',
    pickExeBtn: 'Choisir le .exe',
    keepOpenToggle: 'Lancer sans fermer (garder le jeu ouvert s’il démarre bien)',
    launchTestBtn: 'Tester le lancement du jeu',
    stopGameBtn: 'Fermer le jeu maintenant',
    bisectBtn: 'Trouver le mod coupable (test 50/50)',
    restoreAllModsBtn: 'Restaurer tous mes mods',
    desktopOnlyDiagNote:
      'Le lancement réel du jeu et le test 50/50 fonctionnent directement dans l’extension VortexLink (dans Vortex).',

    // Comparison refresh
    refreshComparisonBtn: 'Actualiser la comparaison',
    refreshingComparison: 'Actualisation...',
  },
  en: {
    // Navigation
    navMods: 'My Mods',
    navCompare: 'P2P Comparison',
    navCoopDownload: 'Download Together',
    navDuplicates: 'Duplicates',
    navGameDiag: 'Diagnostic & Guard',
    navFriends: 'Friends & Peer ID',
    navSettings: 'Settings',
    navPending: 'pending',

    // Top bar & Sidebar
    vortexSource: 'PC Mod Sources',
    noFolderLinked: 'No folder linked',
    clickToResync: 'Click to resync',
    scanOrImport: 'Scan Vortex or external folder',
    connectVortex: 'Mod Sources',
    chat: 'Chat',
    p2pReady: 'P2P ready',
    reconnecting: 'Reconnecting',
    yourPrivatePeerId: 'Your Private Peer ID',
    copy: 'Copy',
    copied: 'Copied',
    strictPrivacyNote:
      'Strict private mode: nobody can see or find you without this exact ID.',
    editNicknameTitle: 'Edit your display name',
    retryConnectionTitle: 'Click to retry P2P server connection',
    updateBtnLabel: 'Update',
    updateAvailableBadge: 'New version',
    checkingUpdate: 'Checking...',

    // Tab titles
    tabMods: 'Mod Library (Vortex & Outside Vortex)',
    tabCompare: 'P2P Comparison',
    tabCoopDownload: 'Download Mods Together',
    tabDuplicates: 'Duplicates & Conflicts',
    tabGameDiag: 'Game Diagnostic, Safe Update & In-Game Guard',
    tabFriends: 'Friends & Private Peer ID',
    tabSettings: 'Settings & Appearance',

    // Banners
    compareRequestFrom: 'wants to compare mods for',
    decline: 'Decline',
    acceptAndCompare: 'Accept & compare',
    accept: 'Accept',
    privateInviteFrom: 'Private P2P invite from',
    close: 'Close',

    // Settings
    settingsTitle: 'Settings & Customization',
    settingsSubtitle:
      'Switch language, customize your own color palette and font with a live preview before applying, and configure sync behavior.',
    languageSection: 'Application Language',
    languageDesc: 'Switch the interface between French and English.',
    themeSection: 'Theme & Custom Color Palette',
    themeDesc:
      'Pick a preset or craft your own colors using the color menus below. The live preview updates immediately before you apply.',
    colorAccent: 'Accent color',
    colorBg: 'Background',
    colorSurface: 'Panels / cards',
    colorElevated: 'Secondary surfaces',
    colorText: 'Primary text',
    fontSection: 'Typography & Scale',
    fontFamilyLabel: 'Interface font',
    densityLabel: 'Display scale',
    densityCompact: 'Compact',
    densityNormal: 'Normal',
    densityComfortable: 'Comfortable',
    previewTitle: 'Live Preview',
    previewSubtitle: 'Preview your palette and font before applying.',
    applyThemeBtn: 'Apply appearance',
    resetThemeBtn: 'Reset to default',
    themeApplied: 'Appearance applied and saved.',

    // Notifications & Updates settings
    notificationsEnabledLabel: 'Enable Windows / desktop notifications (chat, images, P2P requests, received mods)',
    autoReceiveCoopDownloadsLabel: 'Automatically download shared mods from "Download Together" into my Vortex',
    updateSectionTitle: 'Software Updates (Wispbyte)',
    updateSectionDesc:
      'Check if a newer VortexLink version is available and update automatically in one click.',
    currentVersionLabel: 'Installed version',
    checkUpdatesBtn: 'Check for updates',
    installUpdateBtn: 'Download & update automatically',
    upToDateMsg: 'VortexLink is already up to date.',
    updateReadyTitle: 'Update available',
    updateWebNote:
      'Automatic updates run directly inside the VortexLink extension in Vortex. You can also download the latest package manually below.',

    // Sync & Automation settings
    syncPrefsSection: 'Notifications, Auto-Download & Comparison',
    nexusApiKeyLabel: 'Personal Nexus Mods API Key (optional, stored locally on this PC only)',
    nexusApiKeyHelp:
      'Enables automatic background mod archive downloads directly into your Vortex downloads folder without opening browser tabs (free in Nexus Mods → Site Preferences → API).',
    autoSyncModeLabel: 'Preferred automatic download mode',
    autoSyncApiFirst: 'Direct background download (Nexus API if key set, else Vortex nxm:// queue)',
    autoSyncNxmQueue: 'Automatic Vortex queue (nxm://)',
    autoSyncLinks: 'Open cleaned Nexus download pages',
    ignoreClientDefault: 'Ignore Client-side mods (textures/HUD) by default during comparisons',
    chatSoundsLabel: 'Play subtle chime on incoming P2P chat message or comparison request',
    autoOpenChatLabel: 'Automatically open chat panel when receiving a new message',
    gameTestDurationLabel: 'Game stability verification duration before auto-close (seconds)',
    keepGameOpenDefaultLabel: 'Enable "Launch without closing" by default in Game Diagnostic',

    // Bug report
    bugReportSection: 'Report a Bug',
    bugReportDesc:
      'Describe the issue you ran into. Reports are sent quietly to your private server without cluttering anyone’s screen.',
    bugCategoryLabel: 'Issue category',
    bugSummaryLabel: 'Bug description',
    bugSummaryPlaceholder:
      'Example: A mod fails to auto-download, comparison flagged an identical base mod, game crashed...',
    bugIncludeTech: 'Attach technical context (active game, mod count, P2P state)',
    bugSendBtn: 'Send bug report',
    bugSending: 'Sending...',
    bugSentSuccess: 'Bug report sent quietly. Thank you!',

    // Game Launch Diagnostic
    gameDiagTitle: 'Game Launch Tester & Crashing Mod Finder',
    gameDiagSubtitle:
      'Launches your game to verify it boots cleanly with your Vortex mods, inspects crash logs, then closes the game automatically (or keeps it running so you can play).',
    gameExeLabel: 'Game executable (.exe / SKSE, SMAPI, launcher)',
    detectExeBtn: 'Auto-detect',
    pickExeBtn: 'Choose .exe',
    keepOpenToggle: 'Launch without closing (keep game running if launch succeeds)',
    launchTestBtn: 'Test game launch',
    stopGameBtn: 'Close game now',
    bisectBtn: 'Find crashing mod (50/50 bisect)',
    restoreAllModsBtn: 'Restore all mods',
    desktopOnlyDiagNote:
      'Real game launching and 50/50 mod bisection run directly inside the VortexLink extension in Vortex.',

    // Comparison refresh
    refreshComparisonBtn: 'Refresh comparison',
    refreshingComparison: 'Refreshing...',
  },
} as const;

export type TranslationKey = keyof typeof TRANSLATIONS.fr;

/** Shell chrome and General-nav dictionaries; feature rows own their copy. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'trigger': '设置',
  'shortcut.open': '打开设置',
  'title': '设置',
  'close': '关闭',
  'openDocument': '打开配置文件',
  'openDocument.error': '无法打开配置文件',
  'general.nav': '通用设置',
  'general.group.general': '常规',
  'general.group.display': '会话偏好',
  'general.group.interaction': '交互与快捷键',
  'general.group.notifications': '通知',
  'general.group.data': '数据管理',
  'connection.error': '连接异常，刷新重试',
  'connection.connecting': '重新连接中',
  'connection.connected': '连接成功',
  'connection.reconnect': '连接异常，点击立即重连',
  'connection.restart': '连接中断，正在重试，点击立即重连',
} satisfies Record<string, string>

/** The settings namespace key union. */
export type SettingsKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'trigger': 'Settings',
  'shortcut.open': 'Open settings',
  'title': 'Settings',
  'close': 'Close',
  'openDocument': 'Open configuration file',
  'openDocument.error': 'Could not open configuration file',
  'general.nav': 'General',
  'general.group.general': 'Preferences',
  'general.group.display': 'Chat experience',
  'general.group.interaction': 'Interaction and shortcuts',
  'general.group.notifications': 'Notifications',
  'general.group.data': 'Data management',
  'connection.error': 'Disconnected',
  'connection.connecting': 'Reconnecting',
  'connection.connected': 'Connected',
  'connection.reconnect': 'Disconnected, reconnect now',
  'connection.restart': 'Reconnecting, reconnect now',
} satisfies Record<SettingsKey, string>

/** Japanese copy, checked against the English keys. */
export const ja = {
  'trigger': '設定',
  'shortcut.open': '設定を開く',
  'title': '設定',
  'close': '閉じる',
  'openDocument': '設定ファイルを開く',
  'openDocument.error': '設定ファイルを開けませんでした',
  'general.nav': '一般',
  'general.group.general': '環境設定',
  'general.group.display': 'チャット体験',
  'general.group.interaction': '操作とキーボードショートカット',
  'general.group.notifications': '通知',
  'general.group.data': 'データ管理',
  'connection.error': '切断済み',
  'connection.connecting': '再接続中',
  'connection.connected': '接続済み',
  'connection.reconnect': '切断されました。今すぐ再接続',
  'connection.restart': '再接続中、今すぐ再接続',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  'trigger': 'Configuración',
  'shortcut.open': 'Abrir configuración',
  'title': 'Configuración',
  'close': 'Cerrar',
  'openDocument': 'Abrir archivo de configuración',
  'openDocument.error': 'No se pudo abrir el archivo de configuración',
  'general.nav': 'General',
  'general.group.general': 'Preferencias',
  'general.group.display': 'Experiencia de chat',
  'general.group.interaction': 'Interacción y atajos de teclado',
  'general.group.notifications': 'Notificaciones',
  'general.group.data': 'Gestión de datos',
  'connection.error': 'desconectado',
  'connection.connecting': 'Reconectando',
  'connection.connected': 'Conectado',
  'connection.reconnect': 'Desconectado, vuelve a conectarte ahora',
  'connection.restart': 'Reconectándonos, reconectándonos ahora',
} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  'trigger': 'Paramètres',
  'shortcut.open': 'Ouvrir les paramètres',
  'title': 'Paramètres',
  'close': 'Fermer',
  'openDocument': 'Ouvrir le fichier de configuration',
  'openDocument.error': "Impossible d'ouvrir le fichier de configuration",
  'general.nav': 'Général',
  'general.group.general': 'Préférences',
  'general.group.display': 'Expérience de chat',
  'general.group.interaction': 'Interaction et raccourcis clavier',
  'general.group.notifications': 'Notifications',
  'general.group.data': 'Gestion des données',
  'connection.error': 'Déconnecté',
  'connection.connecting': 'Reconnexion',
  'connection.connected': 'Connecté',
  'connection.reconnect': 'Déconnecté, reconnectez-vous maintenant',
  'connection.restart': 'Reconnexion, reconnectez-vous maintenant',
} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  'trigger': 'Einstellungen',
  'shortcut.open': 'Einstellungen öffnen',
  'title': 'Einstellungen',
  'close': 'Schließen',
  'openDocument': 'Konfigurationsdatei öffnen',
  'openDocument.error': 'Die Konfigurationsdatei konnte nicht geöffnet werden',
  'general.nav': 'Allgemein',
  'general.group.general': 'Voreinstellungen',
  'general.group.display': 'Chat-Erlebnis',
  'general.group.interaction': 'Interaktion und Tastaturkürzel',
  'general.group.notifications': 'Benachrichtigungen',
  'general.group.data': 'Datenverwaltung',
  'connection.error': 'Nicht verbunden',
  'connection.connecting': 'Wieder verbinden',
  'connection.connected': 'Verbunden',
  'connection.reconnect': 'Verbindung getrennt, jetzt erneut verbinden',
  'connection.restart': 'Verbindung wiederherstellen, jetzt erneut verbinden',
} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  'trigger': 'Настройки',
  'shortcut.open': 'Открыть настройки',
  'title': 'Настройки',
  'close': 'Закрыть',
  'openDocument': 'Открыть файл конфигурации',
  'openDocument.error': 'Не удалось открыть файл конфигурации',
  'general.nav': 'Общие',
  'general.group.general': 'Предпочтения',
  'general.group.display': 'Работа с чатом',
  'general.group.interaction': 'Взаимодействие и сочетания клавиш',
  'general.group.notifications': 'Уведомления',
  'general.group.data': 'Управление данными',
  'connection.error': 'Отключено',
  'connection.connecting': 'Повторное подключение',
  'connection.connected': 'Подключено',
  'connection.reconnect': 'Соединение отключено, подключитесь снова сейчас',
  'connection.restart': 'Повторное подключение, повторное подключение сейчас',
} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  'trigger': 'Configurações',
  'shortcut.open': 'Abrir configurações',
  'title': 'Configurações',
  'close': 'Fechar',
  'openDocument': 'Abra o arquivo de configuração',
  'openDocument.error': 'Não foi possível abrir o arquivo de configuração',
  'general.nav': 'Geral',
  'general.group.general': 'Preferências',
  'general.group.display': 'Experiência de chat',
  'general.group.interaction': 'Interação e atalhos de teclado',
  'general.group.notifications': 'Notificações',
  'general.group.data': 'Gerenciamento de dados',
  'connection.error': 'Desconectado',
  'connection.connecting': 'Reconectando',
  'connection.connected': 'Conectado',
  'connection.reconnect': 'Desconectado, reconecte agora',
  'connection.restart': 'Reconectando, reconecte agora',
} satisfies Record<keyof typeof en, string>

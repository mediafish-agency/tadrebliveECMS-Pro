// Material Symbols name → Lucide name (Taiga UI's `@tui.*` icon set, node_modules/@taiga-ui/icons/src/<name>.svg).
// Used by scripts/codemod-lucide.mjs. Reviewed by meaning, not by spelling: pick the Lucide glyph that says the same
// thing in this app (student = graduation cap, payment = banknote, attendance = clipboard with a check …).
//
// Rules for edits:
//  - every value must exist as an SVG (the codemod asserts it);
//  - a value that is also a key must map to itself (keeps the codemod idempotent);
//  - directional glyphs keep their direction (arrow_back → arrow-left): the RTL mirroring classes stay as they are
//    (`.rtl-flip`, `.rtl-flip-icon`, `::before { transform: scaleX(var(--tui-inline, 1)) }`).
export default {
  // ── actions ───────────────────────────────────────────────────────────────────────────────────────────────────────
  add: 'plus',
  add_circle: 'circle-plus',
  add_link: 'link',
  remove: 'minus',
  edit: 'pencil',
  edit_note: 'notebook-pen',
  delete: 'trash-2',
  save: 'save',
  undo: 'undo-2',
  refresh: 'refresh-cw',
  sync: 'refresh-ccw',
  sync_problem: 'refresh-cw-off',
  restart_alt: 'rotate-ccw',
  close: 'x',
  check: 'check',
  done_all: 'check-check',
  search: 'search',
  search_off: 'search-x',
  travel_explore: 'search-x', // «not found» (record / center)
  person_search: 'user-search',
  filter_alt: 'funnel',
  filter_alt_off: 'funnel-x',
  tune: 'sliders-horizontal',
  download: 'download',
  upload_file: 'file-up',
  file_download_done: 'file-check',
  cloud_upload: 'cloud-upload',
  cloud_done: 'cloud-check',
  cloud_off: 'cloud-off',
  content_copy: 'copy',
  print: 'printer',
  send: 'send-horizontal', // Material's plane points along the reading direction; mirrored in RTL by .rtl-flip-icon
  archive: 'archive',
  unarchive: 'archive-restore',
  inventory_2: 'package',
  open_in_new: 'external-link',
  open_in_browser: 'app-window',
  link: 'link',
  link_off: 'unlink',
  login: 'log-in',
  logout: 'log-out',
  more_vert: 'ellipsis-vertical',
  drag_indicator: 'grip-vertical',
  select_all: 'square-dashed',
  bolt: 'zap', // bulk actions
  touch_app: 'pointer',
  rocket_launch: 'rocket',
  celebration: 'party-popper',
  playlist_play: 'list-video',
  playlist_add_check: 'list-todo',

  // ── navigation / layout ───────────────────────────────────────────────────────────────────────────────────────────
  menu: 'menu',
  menu_open: 'panel-left-close',
  home: 'house',
  space_dashboard: 'layout-dashboard',
  settings: 'settings',
  manage_accounts: 'user-cog',
  arrow_back: 'arrow-left',
  arrow_forward: 'arrow-right',
  arrow_upward: 'arrow-up',
  arrow_downward: 'arrow-down',
  chevron_left: 'chevron-left',
  chevron_right: 'chevron-right',
  expand_more: 'chevron-down',
  subdirectory_arrow_left: 'corner-down-left',
  swap_horiz: 'arrow-left-right',
  view_column: 'columns-3',
  view_list: 'list',
  table_view: 'table',
  list: 'list',
  checklist: 'list-checks',
  rule: 'list-check',
  account_tree: 'network',
  install_desktop: 'monitor-down',

  // ── domain: people, groups, attendance ───────────────────────────────────────────────────────────────────────────
  school: 'graduation-cap', // students
  groups: 'users', // study groups
  group: 'users-round', // staff users
  group_add: 'user-plus',
  group_off: 'user-x',
  person: 'user',
  person_add: 'user-plus',
  person_off: 'user-x',
  person_book: 'book-user', // teachers
  family_restroom: 'contact-round', // guardian
  how_to_reg: 'user-check', // enrollments
  badge: 'id-card',
  admin_panel_settings: 'shield-user', // roles
  shield_person: 'shield-user', // platform admins
  verified_user: 'shield-check',
  fingerprint: 'fingerprint',
  key: 'key-round',
  lock: 'lock',
  visibility: 'eye',
  visibility_off: 'eye-off',
  visibility_lock: 'lock-keyhole',
  menu_book: 'book-open', // subjects
  stairs: 'layers', // grades (levels)
  meeting_room: 'door-open', // rooms
  event_seat: 'armchair',
  fact_check: 'clipboard-check', // attendance
  qr_code_scanner: 'scan-line',
  assignment_late: 'clipboard-pen', // excused
  check_circle: 'circle-check', // present
  cancel: 'circle-x', // absent
  task_alt: 'circle-check-big', // session done
  radio_button_checked: 'circle-dot', // session live
  radio_button_unchecked: 'circle',
  circle: 'circle',
  check_box: 'square-check',
  task: 'file-check',
  description: 'file-text',
  contract: 'file-signature', // student plan
  csv: 'file-spreadsheet',
  image: 'image',

  // ── time ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  event: 'calendar', // sessions
  calendar_month: 'calendar-days',
  event_available: 'calendar-check',
  event_busy: 'calendar-x',
  event_note: 'calendar-range',
  event_repeat: 'calendar-sync',
  event_upcoming: 'calendar-clock',
  schedule: 'clock', // late / upcoming
  hourglass_empty: 'hourglass',
  hourglass_top: 'hourglass',
  pending_actions: 'clock-alert', // overdue
  history: 'history',

  // ── money ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  payments: 'banknote',
  receipt_long: 'receipt-text', // installments
  request_quote: 'hand-coins', // payment plans
  account_balance_wallet: 'wallet',
  add_card: 'credit-card',
  savings: 'piggy-bank',
  percent: 'percent',

  // ── communication ─────────────────────────────────────────────────────────────────────────────────────────────────
  chat: 'message-circle', // WhatsApp
  mark_chat_read: 'message-circle-check',
  call: 'phone',
  phone_disabled: 'phone-off',
  smartphone: 'smartphone',
  alternate_email: 'at-sign',
  translate: 'languages',
  language: 'globe', // domains / web
  public: 'globe',

  // ── status / feedback ─────────────────────────────────────────────────────────────────────────────────────────────
  info: 'info',
  help: 'circle-help',
  warning: 'triangle-alert',
  error: 'circle-alert',
  report: 'octagon-alert',
  block: 'ban',
  verified: 'badge-check',
  star: 'star',
  bookmark: 'bookmark',
  bookmarks: 'bookmark',
  bookmark_add: 'bookmark-plus',
  bookmark_added: 'bookmark-check',
  bookmark_remove: 'bookmark-minus',
  inbox: 'inbox',
  insights: 'chart-line',
  bar_chart: 'chart-column',
  wifi_off: 'wifi-off',
  construction: 'construction',
  pause_circle: 'circle-pause',
  play_circle: 'circle-play',
  monitor_heart: 'activity', // platform health
  policy: 'scroll-text', // audit log

  // ── platform / centers / devices ──────────────────────────────────────────────────────────────────────────────────
  domain: 'building-2', // centers
  add_business: 'house-plus', // new center
  storefront: 'store',
  dns: 'server',
  database: 'database',
  database_upload: 'database-zap', // run migrations
  schema: 'workflow', // migrations step
  grass: 'sprout', // seed step
  devices: 'monitor-smartphone',
  desktop_windows: 'monitor',
  laptop_mac: 'laptop',
  terminal: 'terminal',
  keyboard: 'keyboard',

  // ── appearance ────────────────────────────────────────────────────────────────────────────────────────────────────
  light_mode: 'sun',
  dark_mode: 'moon',
  contrast: 'contrast',
  palette: 'palette',
};

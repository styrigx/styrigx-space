/**
 * @fileoverview 终端的 man 页（终端统一 T5；v5 S5 一张表）：man.js 用 import() 懒加载，不进首包。
 * 格式照 man 手册规范 v1（Gray 2026-11-14，man-pages(7)）：页眉 / NAME / SYNOPSIS / DESCRIPTION（auth 并进末行 Requires:）/ OPTIONS / NOTES / EXAMPLES / SEE ALSO，在终端里的全屏阅读页显示（S9，less 式）。
 * 写法：<x> 是参数，阅读页画成下划线、不显示尖括号；[ ] 可选，| 二选一，... 可重复。opt = [[选项, 说明]]（说明译文在 manBody.opt），ex / see 不翻译。
 * 这里的文字是英文底：页面上 NAME 说明以 #sgx-i18n-frame 的 man 节为准（键 = 命令名），DESCRIPTION / AUTH / NOTES 以 manBody 节为准
 * （键 = 命令名，{ desc: [], auth: '', notes: [] }，行数和这里一一对应；中文页每一页都要有，tests/space/ui/shell/man-i18n.test.mjs 查）。命令写法不翻译。
 */
/** 命令 → { d: NAME 说明, syn: SYNOPSIS 各行, desc? / auth? / notes?: 正文，opt?: OPTIONS，ex?: EXAMPLES，see?: SEE ALSO（这个文件不 import，懒加载 chunk 不牵出共享代码）。v6 P4 起旧命令（sudo styrigx / sudo root / sudo -v、lock passwd / passkey / --all、share）的页删了或改成 v6 写法 } */
export const PAGES = Object.freeze({
  man: { d: 'read a command’s manual page', syn: ['man [<command>]'] },
  cd: { d: 'change the current directory (use open to go there)', syn: ['cd [blog | daymark | music | curio | book | account | proxy | ~ | ..]'], see: ['ls', 'open', 'pwd'] },
  ls: { d: 'list a directory', syn: ['ls [<path>]'], see: ['cd', 'open', 'pwd'] },
  cat: { d: 'print today’s daymark line', syn: ['cat daymark/today'] },
  sudo: { d: 'run one command as root with your own credentials (sudoers only; no ticket kept)', syn: ['sudo usermod | passwd <name>', 'sudo groups [<name>]', 'sudo who'], see: ['su', 'usermod'] },
  theme: { d: 'switch to a palette; without one, list the palettes', syn: ['theme [<palette>]'] },
  lock: { d: 'sign everything out and go back to visitor', syn: ['lock'], auth: 'no verification', see: ['exit', 'su'] },
  ask: { d: 'ask Gray AI a question', syn: ['ask <question>'], desc: ['opens the Gray AI window with your question. Visitors can ask only while the ai.ask switch is on; ai-manage members always can.'] },
  find: { d: 'search the four sites’ public pages by keyword', syn: ['find <keyword>'] },
  clear: { d: 'clear the screen', syn: ['clear | cls'] },
  pwd: { d: 'print the current directory', syn: ['pwd'], see: ['cd', 'ls'] },
  open: { d: 'open a path: a site, daymark/today or the account card', syn: ['open [<path>]'], see: ['cd', 'ls'] },
  history: { d: 'list this session’s commands', syn: ['history'] },
  exit: { d: 'leave one layer, or close the terminal', syn: ['exit'], see: ['lock', 'su'], desc: ['Back one layer (root → styrigx → signed out; a rescue session ends). Signed out: the terminal closes and the sign-in page shows.'] },
  /* R-34（稿 v3.11 第 8 节）：passwd 三种用法；passkey add、rm 先验证 */
  passwd: {
    d: 'change the account password', syn: ['passwd', 'passwd <name>'],
    desc: [
      'passwd: change your own password. root and styrigx first verify with the current password or a passkey; other users type the current password.',
      'passwd <name> (root, or sudo passwd <name>): one-time password for that user. styrigx’s credentials can’t be reset this way.',
      'In a rescue session: passwd resets root’s password; passwd styrigx gives the webmaster a one-time password.',
    ],
    auth: 'signed in; asks your current password first', see: ['passkey'],
  },
  passkey: { d: 'list, add or remove account passkeys', syn: ['passkey [add | rm <n>]'], auth: 'signed in; add and rm first ask for your password or a passkey', see: ['passwd', 'device'] },
  device: { d: 'list signed-in devices, or sign one out', syn: ['device [rm <n>]', 'device rm --all'], opt: [['--all', 'sign out every other device.']], auth: 'the list needs site-manage; signing a device out needs root', see: ['passkey'] },
  profile: {
    d: 'show or change your profile and photo', syn: ['profile [avatar]', 'profile set name | nick | sign | email <value>'],
    desc: ['profile: name, nickname, signature and email (a site default shows when you haven’t set one).', 'set: change one field; the whole site follows at once. Name up to 40, nickname up to 32, email checked for format.', 'avatar: pick a photo and crop it, or remove yours.'],
    auth: 'viewing needs no sign-in; changing needs site-manage',
  },
  /* 代理订阅（sub v1.13）：一条 sub + 子命令，root 档 */
  sub: {
    d: 'proxy subscription: status, urls, sources, node words, fingerprint, key and token',
    syn: ['sub', 'sub show [<name>]', 'sub add | upload | rm | on | off | update <name>', 'sub mv <old> <new>', 'sub map [<word> [<target>]]', 'sub map rm <word>', 'sub map ls <name>', 'sub fp [<value>]', 'sub key', 'sub token reset'],
    ex: ['sub add dishu', 'sub map 剩余流量', 'sub map 狮城 SG', 'sub map ls dishu', 'sub fp safari'],
    desc: [
      'sub: the public key (head and tail), the token state and each source: name · airport host or file · nodes · unmatched (airports) · enabled / disabled / error.',
      'show: print the token and every source url (or just one), each with copy; works any time.',
      'add: asks for the airport link (hidden). The same name again changes the link: it is fetched once first and replaces the old one only if that works.',
      'upload: pick a local YAML file; only proxies: is kept. The same name again overwrites it.',
      'mv: rename only, nothing is refreshed; the old path 404s at once. rm: asks y/N, then deletes link, nodes and output.',
      'on / off: an off source isn\'t fetched and 404s; its link or file and output are kept. on fetches once right away.',
      'update: fetch one airport now (airports only).',
      'map: list source words. map <word>: drop every node whose name has it. map <word> <target>: put the target\'s flag (ISO 3166-1 code, two or three letters) on nodes whose name has it; the same word again changes the target. map rm <word> removes it; map ls <name> lists that airport\'s nodes that got no flag.',
      'fp [<value>]: show or set the TLS fingerprint added to every airport node: chrome (default), firefox, safari, ios, android, edge, 360, qq, random, none.',
      'key: paste an age1… X25519 public key; every source is re-encrypted right after.',
      'token reset: makes a new token (asks y/N when one exists); every old url stops working at once.',
    ],
    auth: 'root only; show, key and token reset need no reauth',
    notes: [
      'Urls are https://proxy.styrigx.com/s/<token>/<name>; every output is age-encrypted to your public key.',
      'The server keeps the token sealed with its own key, so sub show can print it again.',
      'Adding, uploading, on, off, removing or changing the key refreshes once automatically; airports also refresh every 6 hours. Changing words or the fingerprint reprocesses airports from their stored nodes without fetching. Uploaded files are never processed.',
      'Names use A–Z a–z 0–9 _ - (1–32). At most 20 sources, 800 nodes each, 2 MB per file; at most 100 map words and 50 drop words. Post-quantum keys (age1pq1…) are not supported yet.',
    ],
  },
  /* v6 身份命令（P2b）：只给 v6 身份列；正文译文在 manBody */
  whoami: { d: 'print who you are (v6 identity)', syn: ['whoami'], see: ['groups', 'who'], desc: ['Prints the current user; after su root it also shows the path, e.g. root via styrigx.'] },
  su: {
    d: 'become root (wheel)', syn: ['su root'], see: ['exit', 'lock', 'whoami'],
    desc: ['su root: only members of wheel; asks for root’s credentials; at most 1 h, and 15 min idle in the foreground goes back.', 'exit leaves one layer; lock signs everything out.'],
    notes: ['Signing in is on the admin sign-in page, not in the terminal; root never signs in there.'],
  },
  groups: {
    d: 'list a user’s groups', syn: ['groups [<user>]'], see: ['usermod', 'whoami'],
    desc: ['Without a name, prints your own groups as <name> : <group> <group> …; with a name, that user’s groups.', 'Each product has one group, <product>-manage (manage it and see its private items; webmaster only). How far a product opens to visitors is set by its switches (see switch), not by groups.', 'console (Admin Panel): only lets you into the admin page, with no management rights; what you can manage depends on the manage groups. site-manage manages the site settings (avatar, profile, settings, device list); ai-manage manages AI private recall and model switching.'],
    auth: 'signed in; another user’s groups need root',
    notes: ['A group change takes effect after that user signs in again.'],
    ex: ['groups', 'groups alice'],
  },
  who: { d: 'list signed-in sessions with their identity path', syn: ['who'], see: ['whoami'], desc: ['Each session’s identity path (root via styrigx) and when it started; you see only your own unless you are root.'] },
  usermod: {
    d: 'add a user to groups or remove it from them', syn: ['usermod -aG | -rG <group>[,<group>]... <name>'],
    opt: [['-aG <group>[,<group>]...', 'add the user to these groups.'], ['-rG <group>[,<group>]...', 'remove the user from these groups.']],
    ex: ['usermod -aG music-manage styrigx', 'usermod -rG music-manage styrigx'],
    see: ['groups', 'switch'],
    desc: ['The user’s sessions end and it signs in again.'],
    auth: 'root, or sudo usermod (sudoers)',
    /* v6.5.4 第 5a 条：console 硬护栏；wheel / sudoers 两档（styrigx 不能自己退出，root 能移除，最后一个先问） */
    notes: ['console (Admin Panel): styrigx is always in it; nobody can remove styrigx from it.', 'styrigx can’t leave wheel or sudoers on its own; root can remove members, and removing the last one asks first.'],
  },
  /* v6.5.5 第 36 条、D6：权限变量 */
  switch: {
    d: 'list or set permission switches (how far each product opens to visitors)', syn: ['switch', 'switch <product>.<name> on | off'],
    ex: ['switch', 'switch music.listen on', 'switch daymark.today off'],
    see: ['groups'],
    desc: [
      'switch: list the switches you can set, each with its stored value; a child whose parent is off shows its effective value too.',
      'switch <product>.<name> on | off: on = visitors can use it (private items stay hidden); off = only members of that product’s manage group can, and visitors get 404.',
    ],
    auth: 'signed in; manage group members set their own product’s switches, root sets all',
    notes: [
      'A child switch is on only while its parent is on. Changes apply to the next request; copies cached at the edge or in a browser can take up to 60 s.',
      'Every change is audited as switch-set <product>.<name> <old>→<new>. A rescue session can’t set switches.',
    ],
  },
});

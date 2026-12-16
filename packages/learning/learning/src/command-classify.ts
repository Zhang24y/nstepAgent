/**
 * Whether a shell command, or a file a file tool is given, keeps to the working directory it starts in, read from
 * the words and not from watching it run. A command that reads or writes outside that directory, reaches the
 * network, or cannot be read with certainty is one the learner approves first. The review errs toward asking: a
 * word it cannot place, a program that runs whatever it is given, and code written inside the command all count as
 * not inside. What a program does on its own, with no word of the command naming it, is not seen: a script that is
 * run may read anywhere, and a program may open a connection.
 * @module @deepseek-ai/dsh-learning/command-classify
 */
import { basename, dirname, join, resolve, sep } from 'node:path'

/** What a command does that takes it out of its working directory. */
export type CommandCrossing =
  | { readonly kind: 'read'; readonly path: string }
  | { readonly kind: 'write'; readonly path: string }
  | { readonly kind: 'access'; readonly path: string }
  | { readonly kind: 'network'; readonly program: string }
  | { readonly kind: 'unknown'; readonly why: string; readonly unreadable: Unreadable }

/** What of a command its words do not tell. The learner is told it in their own language; `why` says it in detail. */
export type Unreadable =
  /** The command is written in a way that is not read here: a command nested in it, a quote that never closes. */
  | { readonly kind: 'written' }
  /** A word names a place that cannot be told: a variable, a pattern, the home of another user. */
  | { readonly kind: 'place' }
  /** A command is written inside an argument of another. */
  | { readonly kind: 'argument' }
  /** The command is written in a shell whose words are not read. */
  | { readonly kind: 'shell' }
  /** Code is run that is written in the command, or that the program reads from its input. */
  | { readonly kind: 'code'; readonly program: string }
  /** A program does what it is handed, or what it keeps, in a way the words of the command do not bound. */
  | { readonly kind: 'runner'; readonly program: string }
  /** Something is changed at a place the words of the command do not name. */
  | { readonly kind: 'elsewhere'; readonly program: string }
  /** A word of command may be one the user defined, and not one of the program. */
  | { readonly kind: 'alias'; readonly program: string }

/** Whether a command keeps to its working directory: `crossing` names the first thing that leaves it. */
export type CommandVerdict = { readonly inside: true } | { readonly inside: false; readonly crossing: CommandCrossing }

/** What the review needs to know about the machine a command runs on. */
export interface CommandScope {
  /** The working directory the command starts in. */
  readonly directory: string
  /** The home directory of the user, which a word beginning with `~` names. */
  readonly home: string
  /**
   * The path a file or directory really is at, once symbolic links are followed; null when nothing is there.
   * A link inside the working directory may lead out of it.
   * @param path - an absolute path.
   * @returns the real path, or null when nothing exists there.
   */
  readonly realPath: (path: string) => string | null
}

/**
 * What the shell puts into a word when the command runs: the value of a variable, which is only not known, or
 * the output of a command it runs.
 */
type Fill = 'value' | 'command'

/** One word of a command, as the shell hands it to a program. */
type Word = { readonly text: string; readonly fill: Fill | null }

/** A file a command reads from or writes to in place of its own input or output. */
type Redirect = { readonly way: 'read' | 'write'; readonly target: Word }

/** A here-document a command line opened; the lines after that command are its body. */
type Document = { readonly mark: string; readonly quoted: boolean; readonly dashes: boolean }

/** One command between two separators (`;`, `&&`, `|`, a new line). */
type Segment = {
  readonly words: readonly Word[]
  readonly redirects: readonly Redirect[]
  /** What the command reads in place of a file: a here-string, or the lines of a here-document the shell may run something in. */
  readonly inputs: readonly Word[]
  /**
   * Its output goes on to the next command through a pipe: it runs in a subshell, so where `cd` takes it is not
   * where the next command starts.
   */
  readonly piped: boolean
  /** What the review could not read in this command, when something stopped it. */
  readonly unknown: string | null
}

/** The review of one command between separators: whether it keeps to the directory, and where it leaves the next one. */
type Judged = { readonly verdict: CommandVerdict; readonly directory: Placed | null }

/** What the next word read belongs to. */
type Waiting = 'command' | 'read' | 'write' | 'descriptor' | 'string'

/**
 * The words being read for the command between separators; once they are read, the command itself while its
 * here-documents are still to be read.
 */
type Held = { words: Word[]; redirects: Redirect[]; inputs: Word[]; unknown: string | null }

/** A path on disk: as it is with its links followed, and as the words that name it write it. */
type Placed = { readonly real: string; readonly written: string }

/** Where a word is: a path, a place the review cannot name, or no file at all. */
type Place = { readonly kind: 'path'; readonly path: string } | { readonly kind: 'unclear' } | { readonly kind: 'none' }

/** A word made only of digits, which right before a redirect is the descriptor the redirect moves. */
const DIGITS = /^\d+$/u

/** An assignment that comes before the program; it is not a word of the command. */
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/u

/** A file on the network, as a program that fetches is given it. */
const ADDRESS = /[a-z][a-z0-9+.-]*:\/\/\S/iu

/** `user@host:path`, the way a copy or a fetch names a file on another machine. */
const REMOTE = /^[\w.-]+@[\w.-]+:/u

/** The devices a shell offers in place of a file; what goes to them is no file of the learner's. */
const DEVICES = new Set(['/dev/null', '/dev/stdin', '/dev/stdout', '/dev/stderr', '/dev/tty', '/dev/zero'])

/** The first wildcard of a pattern. */
const WILDCARD = /[*?\[]/u

/** What the shell runs in place of a word, wherever it is written in one. */
const COMMAND_RUN = /`|\$\(/u

/** Programs whose work is the network. */
const NETWORK = new Set([
  'curl', 'wget', 'nc', 'ncat', 'netcat', 'ssh', 'mosh', 'scp', 'sftp', 'ftp', 'tftp', 'rsync', 'sshfs', 'smbclient', 'ping', 'telnet',
  'dig', 'nslookup', 'host', 'whois', 'traceroute', 'tracepath', 'nmap', 'socat', 'ngrep', 'ngrok', 'http', 'https', 'aria2c', 'yt-dlp',
  'youtube-dl', 'npx', 'bunx', 'uvx', 'pipx', 'deno', 'nuget', 'certbot', 'ntpdate', 'swift', 'vagrant',
  'apt', 'apt-get', 'yum', 'dnf', 'pacman', 'brew', 'port', 'nix-env', 'choco', 'winget', 'scoop',
  'conda', 'mamba', 'poetry', 'uv', 'bundle', 'composer', 'gem',
  'gh', 'glab', 'hub', 'hg', 'heroku', 'vercel', 'netlify', 'surge', 'wrangler', 'aws', 'gcloud', 'az', 'ibmcloud', 'bluemix', 'cf',
  'ossutil', 'aliyun', 'tccli', 'kubectl', 'minikube', 'k9s', 'kustomize', 'istioctl', 'oc', 'helm', 'doctl', 'fly', 'flyctl', 'railway',
  'firebase', 'fastlane', 'ionic', 'cordova', 'expo', 'consul', 'etcdctl', 'nomad', 'twilio', 'stripe', 'square',
  'ssh-copy-id', 'sendmail', 'mailx', 'mail', 'mutt', 'msmtp', 'swaks',
])

/** Programs that write to the paths they are given: a path of theirs outside the directory is written, not only read. */
const WRITES = new Set([
  'rm', 'rmdir', 'unlink', 'mkdir', 'touch', 'chmod', 'chown', 'chgrp', 'chflags', 'truncate', 'dd', 'split', 'tee', 'xattr',
  'gzip', 'gunzip', 'bzip2', 'xz', 'zstd', 'lz4', 'brotli', 'zip', 'unzip', '7z', '7zz', 'shred', 'mktemp', 'sips', 'textutil',
  'plutil', 'sqlite3',
])

/** Programs that only say the words they are given: a path or an address among them is spoken of, not touched. */
const SAYS = new Set(['echo', 'printf', 'true', 'false', ':'])

/** Programs that take from the first path they are given and write to the last. */
const COPIES = new Set(['cp', 'mv', 'ln', 'install', 'ditto'])

/** Programs that only read the paths they are given. */
const READS = new Set([
  'cat', 'tac', 'head', 'tail', 'less', 'more', 'page', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'cut', 'tr', 'sort', 'uniq', 'wc', 'nl',
  'diff', 'cmp', 'comm', 'jq', 'yq', 'md5', 'md5sum', 'shasum', 'sha1sum', 'sha224sum', 'sha256sum', 'sha384sum', 'sha512sum', 'b2sum',
  'base64', 'xxd', 'hexdump', 'od', 'strings', 'file', 'stat', 'du', 'df', 'tree', 'ls', 'realpath', 'readlink', 'basename', 'dirname',
  'iconv', 'source', 'find', 'which', 'whereis', 'column', 'paste', 'fmt', 'fold', 'expand', 'unexpand', 'shuf', 'numfmt', 'join', 'rev',
  'seq', 'test', 'tar', 'zcat', 'zgrep', 'mdls', 'mdfind', 'qlmanage', 'sed',
])

/**
 * Programs that run whatever they are given, or what they find, in a way no reading of the words bounds: the
 * options they pass along, the scripts they find, or the files of the user's own settings.
 */
const UNBOUNDED = new Set([
  'sudo', 'doas', 'su', 'pkexec', 'eval', 'open', 'launchctl', 'crontab', 'defaults', 'dscl', 'osascript', 'security', 'codesign',
  'tmutil', 'softwareupdate', 'system_profiler', 'sysctl', 'scutil', 'networksetup', 'systemsetup', 'docker', 'podman', 'watch',
  'expect', 'script', 'strace', 'ltrace', 'env', 'xargs', 'timeout', 'nice', 'stdbuf', 'pushd', 'popd', 'ansible', 'ansible-playbook',
  'puppet', 'chef', 'salt', 'terraform', 'trap', 'tmux', 'screen', 'parallel', 'setsid', 'disown', 'arch', 'proxychains',
  'proxychains4', 'torsocks', 'tsocks', 'connect-proxy', 'flock', 'alias', 'unalias', 'shopt', 'bind', 'enable', 'fc', 'mount',
  'umount', 'diskutil', 'hdiutil', 'chroot', 'nsenter', 'unshare', 'ip', 'ifconfig', 'route', 'awk', 'gawk', 'ex', 'view', 'vi', 'vim',
  'gvim', 'mvim', 'vimdiff', 'nvim', 'pico', 'nano', 'micro', 'hx', 'helix', 'emacs', 'ed', 'code', 'subl', 'mate', 'ssh-keygen', 'ssh-add',
])

/** Programs that only start the one named after them, and take no word of it away. */
const STARTERS = new Set(['nohup', 'time', 'exec', 'command', 'builtin', 'caffeinate'])

/** The options of a starter that name nothing: every other option of one may name a file, a program, or a signal. */
const STARTER_OPTIONS: ReadonlyMap<string, readonly string[]> = new Map([
  ['command', ['-v', '-V']], ['time', ['-p']], ['exec', ['-c']], ['nohup', []], ['builtin', []], ['caffeinate', []],
])

/** The shells that read a script from a file or from their input. */
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'fish', 'csh', 'tcsh'])

/** Programs that run code: from a file named, or written in the command itself. */
const INTERPRETERS = new Set([
  'python', 'pypy', 'node', 'nodejs', 'perl', 'ruby', 'php', 'lua', 'luajit', 'tclsh', 'wish', 'Rscript', 'R', 'julia',
  'pwsh', 'powershell', 'java', 'javac', 'jshell', 'kotlin', 'kotlinc', 'scala', 'scalac', 'groovy',
])

/** The options of a program that runs code which only ask what it is, and run none. */
const INFO = new Set(['--version', '-version', '-V', '-v', '--help', '-h'])

/** The options of a program that runs code which hold the code in the command itself. */
const INLINE = new Set(['-c', '-e', '-p', '-s', '-r', '--eval', '--command', '-Command', '-EncodedCommand', '-Enc', '--stdin'])

/** The options that make an archive rather than read one. */
const MAKES_ARCHIVE = /^-[A-Za-z]*[cruA]/u

/** The work of a package manager's front end that reaches the network. */
const PACKAGE_WORK = [
  'install', 'i', 'ci', 'add', 'update', 'up', 'upgrade', 'exec', 'x', 'dlx', 'fetch', 'publish', 'login', 'logout', 'create', 'init',
  'link', 'config', 'view', 'outdated', 'audit', 'search', 'info', 'whoami', 'access', 'owner', 'team', 'profile', 'token', 'star',
  'deprecate', 'dist-tag', 'org', 'docs', 'fund', 'hook',
]
/** What installs or fetches packages with `pip` reaches the network. */
const PIP_WORK = ['install', 'download', 'upgrade']
/** What a version manager does that fetches what it installs. */
const VERSION_WORK = ['install', 'uninstall', 'reinstall', 'ls-remote', 'remote', 'upgrade', 'install-latest', 'update', 'self', 'toolchain']

/** Programs whose word of command says whether they reach the network, and those words. */
const SUBCOMMANDS: ReadonlyMap<string, readonly string[]> = new Map([
  ['pip', PIP_WORK],
  ['npm', PACKAGE_WORK],
  ['pnpm', PACKAGE_WORK],
  ['yarn', PACKAGE_WORK],
  ['bun', PACKAGE_WORK],
  ['cargo', ['build', 'run', 'test', 'check', 'doc', 'rustc', 'new', 'init', 'update', 'search', 'publish', 'install', 'fetch', 'bench',
    'add', 'info', 'remove', 'yank', 'owner', 'login', 'package']],
  ['go', ['get', 'install', 'mod', 'run', 'build', 'test', 'generate', 'work', 'vet', 'list']],
  ['dotnet', ['restore', 'add', 'tool', 'nuget', 'publish', 'new']],
  ['nvm', VERSION_WORK],
  ['pyenv', ['install', 'uninstall']],
  ['rustup', VERSION_WORK],
  ['helm', ['install', 'upgrade', 'pull', 'repo', 'dependency', 'search', 'show']],
  ['flutter', ['pub', 'upgrade', 'channel']],
  ['dart', ['pub']],
  ['pub', ['get', 'add', 'upgrade', 'global', 'cache']],
  ['mix', ['deps']],
  ['cabal', ['update', 'install', 'fetch', 'build']],
  ['snap', ['install', 'refresh', 'download']],
  ['apk', ['add', 'update', 'upgrade', 'fetch']],
  ['zypper', ['install', 'refresh', 'update', 'ar', 'dup']],
  ['pkg', ['install', 'update', 'upgrade', 'fetch']],
])

/** The words of command of `git` that reach the network. */
const GIT_REMOTE = new Set([
  'clone', 'fetch', 'pull', 'push', 'ls-remote', 'submodule', 'lfs', 'annex', 'svn', 'credential', 'send-email', 'daemon',
  'http-backend', 'http-fetch', 'http-push', 'imap-send', 'remote-ext', 'remote-upload', 'fetch-pack', 'upload-pack',
  'upload-archive', 'receive-pack',
])

/** The words of command of `git` that work on what lies in the directory alone; any other may be an alias the user wrote. */
const GIT_LOCAL = new Set([
  'add', 'am', 'apply', 'archive', 'bisect', 'blame', 'branch', 'checkout', 'cherry', 'cherry-pick', 'clean', 'commit', 'config',
  'describe', 'diff', 'difftool', 'format-patch', 'grep', 'hash-object', 'help', 'init', 'log', 'ls-files', 'ls-tree', 'merge',
  'merge-base', 'mergetool', 'mktag', 'mktree', 'mv', 'name-rev', 'notes', 'prune', 'range-diff', 'rebase', 'reflog', 'repack',
  'replace', 'reset', 'restore', 'revert', 'rev-list', 'rev-parse', 'rm', 'shortlog', 'show', 'show-branch', 'show-ref', 'stash',
  'status', 'stripspace', 'switch', 'symbolic-ref', 'tag', 'update-index', 'update-ref', 'var', 'verify-commit', 'verify-tag',
  'version', 'whatchanged', 'worktree', 'write-tree', 'cat-file', 'check-attr', 'check-ignore', 'check-mailmap', 'check-ref-format',
  'count-objects', 'diff-files', 'diff-index', 'diff-tree', 'for-each-ref', 'fsck', 'index-pack', 'merge-file', 'pack-objects',
  'patch-id', 'show-index', 'unpack-file', 'update-server-info',
])

/**
 * The options of `git` that may come before its word of command: those that take the next word as their value, and
 * the ones that take none.
 */
const GIT_OPTIONS: ReadonlyMap<string, 'value' | 'flag'> = new Map([
  ['-C', 'value'], ['-c', 'value'], ['--git-dir', 'value'], ['--work-tree', 'value'], ['--exec-path', 'value'],
  ['--namespace', 'value'], ['--config-env', 'value'],
  ['--bare', 'flag'], ['--no-replace-objects', 'flag'], ['--no-pager', 'flag'], ['--no-optional-locks', 'flag'],
  ['--literal-pathspecs', 'flag'],
])

/** The options of those programs that take the next word as their value, before the word of command. */
const TAKES_A_VALUE: ReadonlyMap<string, readonly string[]> = new Map([
  ['cargo', ['--manifest-path']],
  ['npm', ['--prefix', '-C', '-c']],
  ['pnpm', ['-C', '-c', '--dir']],
  ['go', ['-C', '-mod']],
])


/** The options of a program that make it write to the file named after them, where it would otherwise only read. */
const WRITING_OPTIONS: ReadonlyMap<string, readonly string[]> = new Map([
  ['unzip', ['-d']], ['sort', ['-o']], ['iconv', ['-o']], ['tar', ['-C']],
])

/** The words of a program that name a file by a key, and how the program treats that file. */
const KEYED: ReadonlyMap<string, ReadonlyMap<string, 'read' | 'write'>> = new Map([
  ['dd', new Map([['if', 'read'], ['of', 'write']])],
])

/** The builtins of the shell that move nothing out of the directory by themselves; their words are placed like any program's. */
const BUILTINS = new Set([
  'cd', 'chdir', 'export', 'unset', 'local', 'readonly', 'declare', 'typeset', 'shift', 'return', 'exit', 'pwd', 'type', 'hash',
  'caller', 'umask', 'ulimit', 'wait', 'jobs', 'bg', 'fg', 'set', 'history', 'getopts', 'read', 'let', '[',
])

/** Every program this review knows by name. */
const KNOWN = new Set([
  ...NETWORK, ...WRITES, ...SAYS, ...COPIES, ...READS, ...UNBOUNDED, ...STARTERS, ...SHELLS, ...INTERPRETERS, ...SUBCOMMANDS.keys(),
  ...BUILTINS, 'git', 'sed', 'make',
])

/** The programs whose name inside an argument marks the argument as a command that would run. */
const COMMAND_NAMED = new Set([...NETWORK, ...SHELLS, ...INTERPRETERS, ...UNBOUNDED, ...READS])

/**
 * Read a command as the shell would: its words, the files it redirects, the input handed to it, and the commands it is made of.
 * @param command - the whole command.
 * @returns one segment per command between separators.
 */
function readCommand(command: string): Segment[] {
  const segments: Segment[] = []
  let held: Held = { words: [], redirects: [], inputs: [], unknown: null }
  let text = ''
  let open = false
  let fill: Fill | null = null
  let waiting: Waiting = 'command'
  const documents: Document[] = []
  /** End the word being read and put it where the command has it go. */
  const take = (): Word | null => {
    if (!open) return null
    const word: Word = { text, fill }
    open = false
    text = ''
    fill = null
    if (waiting === 'command') held.words.push(word)
    else if (waiting === 'read' || waiting === 'write') {
      held.redirects.push({ way: waiting, target: word })
      waiting = 'command'
    } else if (waiting === 'string') {
      held.inputs.push(word)
      waiting = 'command'
    } else {
      // A descriptor repeats or closes one of the command's own; anything else is a file written to.
      if (!/^\d+$|^-$|^&\d+$/u.test(word.text)) held.redirects.push({ way: 'write', target: word })
      waiting = 'command'
    }
    return word
  }
  /** The shell puts something into the word being read; what a command of its own outputs is not known at all. */
  const expand = (kind: Fill): void => {
    open = true
    if (fill !== 'command') fill = kind
  }
  /** End the command being read, and keep what it reads where its here-documents are noted once they are read. */
  const end = (piped: boolean): Held & { piped: boolean } => {
    take()
    const segment = { ...held, piped }
    segments.push(segment)
    held = { words: [], redirects: [], inputs: [], unknown: null }
    return segment
  }
  /** Read the here-documents the command just ended opened; their lines come after the line the command was written on. */
  const documentsOf = (from: number, into: Held): number => {
    let at = from
    for (const opened of documents) {
      const read = readDocument(at, opened, into)
      at = read.at
      into.unknown ??= read.unknown
    }
    documents.length = 0
    return at
  }
  /** Note what a redirect takes; a word of digits right before it is the descriptor it moves. */
  const redirect = (what: Waiting): void => {
    const last = take()
    if (last !== null && waiting === 'command' && DIGITS.test(last.text) && !last.fill) held.words.pop()
    waiting = what
  }
  /**
   * Read the lines a here-document holds, once the command line that opened it is read: they are what the command
   * reads, and are looked at only for a command the shell would run in them.
   * @param from - where the lines of the document begin.
   * @param opened - the document, as its operator wrote it.
   * @param into - the command that reads it; a command the shell would run in the lines is noted there.
   * @returns where the command goes on after the document, and that the document never ends when it does not.
   */
  const readDocument = (from: number, opened: Document, into: Held): { readonly at: number; readonly unknown: string | null } => {
    let at = from
    let body = ''
    for (;;) {
      const lineEnd = command.indexOf('\n', at)
      const line = command.slice(at, lineEnd === -1 ? command.length : lineEnd)
      if ((opened.dashes ? line.replace(/^\t+/u, '') : line) === opened.mark) {
        if (!opened.quoted && COMMAND_RUN.test(body)) into.inputs.push({ text: body, fill: 'command' })
        return { at: lineEnd === -1 ? command.length : lineEnd + 1, unknown: null }
      }
      if (lineEnd === -1) return { at: command.length, unknown: 'a here-document that never ends' }
      body += `${line}\n`
      at = lineEnd + 1
    }
  }
  for (let at = 0; at < command.length;) {
    const char = command.charAt(at)
    if (char === ' ' || char === '\t' || char === '\r') {
      take()
      at += 1
    } else if (char === '\n') {
      at = documentsOf(at + 1, end(false))
    } else if (char === '#' && !open) {
      // A comment is not read.
      const lineEnd = command.indexOf('\n', at)
      at = lineEnd === -1 ? command.length : lineEnd
    } else if (char === "'" || char === '"') {
      open = true
      at += 1
      for (; at < command.length && command.charAt(at) !== char; at += 1) {
        const inner = command.charAt(at)
        const escaped = command.charAt(at + 1)
        if (char === '"' && inner === '\\' && escaped !== '' && '"\\$`\n'.includes(escaped)) {
          // Inside two quotes the shell removes a backslash from these, and a backslash before a new line joins the lines.
          if (escaped !== '\n') text += escaped
          at += 1
        } else {
          // Inside one quote the shell changes nothing; inside two it still fills in a variable or a command's output.
          if (char === '"' && inner === '$') expand(command.charAt(at + 1) === '(' ? 'command' : 'value')
          else if (char === '"' && inner === '`') expand('command')
          text += inner
        }
      }
      if (at >= command.length) held.unknown ??= 'a quote that never closes'
      else at += 1
    } else if (char === '\\') {
      const escaped = command.charAt(at + 1)
      if (at + 1 >= command.length) {
        held.unknown ??= 'a backslash at the very end'
        at += 1
        continue
      }
      open = true
      // A backslash before a new line joins the two lines; the shell puts nothing in their place.
      if (escaped !== '\n') text += escaped
      at += 2
    } else if (char === '$' || char === '`') {
      // The output of a command the shell runs is not read here; the value of a variable is only not known.
      expand(char === '`' || command.charAt(at + 1) === '(' ? 'command' : 'value')
      text += char
      at += 1
    } else if (command.startsWith('<<<', at)) {
      // A string handed to the command in place of a file is input, not a word of the command.
      take()
      waiting = 'string'
      at += 3
    } else if (command.startsWith('<<', at)) {
      const dashes = command.charAt(at + 2) === '-'
      let cursor = at + (dashes ? 3 : 2)
      while (command.charAt(cursor) === ' ' || command.charAt(cursor) === '\t') cursor += 1
      const found = command.slice(cursor).search(/[ \t\r\n;|&<>()]/u)
      const stop = found === -1 ? command.length : cursor + found
      const written = command.slice(cursor, stop)
      documents.push({
        mark: written.replace(/^['"`]|['"`]$/gu, '').replace(/^\\/u, ''),
        // Quoted, the shell fills nothing into the lines; the rest of the command line is still read after the mark.
        quoted: /^['"`\\]/u.test(written) || /['"`]$/u.test(written),
        dashes,
      })
      at = stop
      if (written === '') held.unknown ??= 'a here-document with no end mark'
      if (documents.length > 1) held.unknown ??= 'two here-documents in one command'
    } else if (['&>>', '&>', '>>', '<>', '>|', '>&', '<&', '>', '<'].some(operator => command.startsWith(operator, at))) {
      const operator = ['&>>', '&>', '>>', '<>', '>|', '>&', '<&'].find(candidate => command.startsWith(candidate, at)) ?? char
      redirect(operator === '<' ? 'read' : operator === '>&' || operator === '<&' ? 'descriptor' : 'write')
      at += operator.length
    } else if (['&&', '||', ';;', '|&', ';', '|', '&'].some(separator => command.startsWith(separator, at))) {
      const two = ['&&', '||', ';;', '|&'].some(candidate => command.startsWith(candidate, at))
      end(command.startsWith('|', at))
      at += two ? 2 : 1
    } else if (char === '(' || char === ')') {
      // A command run in place of a word, or a group of commands: what runs inside is read where it stands.
      take()
      held.unknown ??= 'a command run in place of a word, or a group of commands'
      at += 1
    } else {
      // A brace inside a word lists more words than are written; the shell fills them in. On its own it opens or
      // closes a group of commands.
      if (char === '{' || char === '}') {
        if (!open && (command.charAt(at + 1) === ' ' || command.charAt(at + 1) === '\t' || command.charAt(at + 1) === '')) {
          held.unknown ??= 'a group of commands'
          at += 1
          continue
        }
        expand('value')
      }
      open = true
      text += char
      at += 1
    }
  }
  documentsOf(command.length, end(false))
  return segments
}

/** Whether a path is the root or lies under it. */
function under(path: string, root: string): boolean {
  return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)
}

/**
 * The path a word names, made absolute the way it is written: `..` is not folded here, since a link met before it
 * changes where it goes.
 * @param directory - where the relative path starts.
 * @param path - the path as written; an absolute one is kept as it is.
 * @returns the absolute path, with every part still in it.
 */
function absolute(directory: string, path: string): string {
  if (path.startsWith(sep)) return path
  return directory.endsWith(sep) ? directory + path : directory + sep + path
}

/**
 * The path as it is on disk, walked from the root with every link followed as it is met: `..` is then the parent of
 * where the path has led so far, as it is for the system, and not of the name written.
 * @param path - an absolute path.
 * @param scope - the machine the command runs on.
 * @returns the path with every link that exists followed.
 */
function asOnDisk(path: string, scope: CommandScope): string {
  let current: string = sep
  for (const part of path.split(sep)) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      current = dirname(current)
      continue
    }
    const next = join(current, part)
    current = scope.realPath(next) ?? next
  }
  return current
}

/**
 * Place one word of a command as a path. An option carries a path as its value, after `=` or glued to its letters;
 * an option that carries none names no file. What a pattern stands for is not known past its first wildcard, so
 * only the part before it is placed. A bare name is placed where the command stands, as a link there may lead out
 * of the directory.
 * @param word - the word as the shell hands it to the program.
 * @param scope - the machine the command runs on.
 * @returns where the word is.
 */
function place(word: Word, scope: CommandScope): Place {
  let value = word.text.startsWith('-') ? word.text.replace(/^--?[A-Za-z][A-Za-z0-9_-]*=?/u, '') : word.text
  // Past a wildcard the shell lists what is there, and `..` after one could lead anywhere.
  const wildcard = value.search(WILDCARD)
  if (wildcard !== -1) {
    if (value.slice(wildcard).includes('..')) return { kind: 'unclear' }
    value = value.slice(0, wildcard)
  }
  if (value === '') return { kind: 'none' }
  if (value.startsWith('~/')) return { kind: 'path', path: absolute(scope.home, value.slice(2)) }
  if (value === '~') return { kind: 'path', path: scope.home }
  // `~user` names the home directory of another user.
  if (value.startsWith('~')) return { kind: 'unclear' }
  return { kind: 'path', path: value }
}

/**
 * Where a word is on disk.
 * @param word - the word as the shell hands it to the program.
 * @param base - where the command stands.
 * @param scope - the machine the command runs on.
 * @returns the path as it is and as it is written; `unclear` when the word names a place this review cannot tell;
 *   null when it names no file.
 */
function whereIs(word: Word, base: Placed, scope: CommandScope): Placed | 'unclear' | null {
  // A value the shell fills in may name anywhere.
  if (word.fill !== null) return 'unclear'
  const where = place(word, scope)
  if (where.kind === 'none') return null
  if (where.kind === 'unclear') return 'unclear'
  const full = absolute(base.written, where.path)
  return { real: asOnDisk(full, scope), written: resolve(full) }
}

/**
 * The path to tell of when a word leaves the directory: the one the command writes, unless that lies in the
 * directory by name and leaves it only through a link — then where the link leads.
 * @param path - the path as it is and as it is written.
 * @param scope - the machine the command runs on.
 * @returns the path for the learner.
 */
function told(path: Placed, scope: CommandScope): string {
  return under(path.written, resolve(scope.directory)) ? path.real : path.written
}

/**
 * Where a word is when it does not stay inside the directory.
 * @param word - the word as the shell hands it to the program.
 * @param base - where the command stands.
 * @param root - the working directory as it is on disk.
 * @param scope - the machine the command runs on.
 * @returns the path it names outside the directory, or that it cannot be placed; null when it stays inside or names no file.
 */
function leaves(word: Word, base: Placed, root: string, scope: CommandScope): Place | null {
  const path = whereIs(word, base, scope)
  if (path === 'unclear') return { kind: 'unclear' }
  if (path === null || DEVICES.has(path.real) || under(path.real, root)) return null
  return { kind: 'path', path: told(path, scope) }
}

/**
 * The name a program is known by here: the one written, or the one without the version written after it, as
 * `python3.12` is `python` and `pip3` is `pip`.
 * @param written - the name as the command writes it.
 * @returns the name the tables of this review hold.
 */
function knownName(written: string): string {
  if (KNOWN.has(written)) return written
  const plain = written.replace(/(?<=[A-Za-z])\d+(?:\.\d+)*$/u, '')
  return KNOWN.has(plain) ? plain : written
}

/** Whether a word of an argument is itself a program that would have to be asked about, with something after it. */
function namesACommand(text: string): boolean {
  const trimmed = text.trim()
  const first = /^[^\s;]+/u.exec(trimmed)?.[0]
  return first !== undefined && COMMAND_NAMED.has(knownName(basename(first))) && /[\s;]/u.test(trimmed)
}

/**
 * The word of command of `git`: the first word that is no option of its own, which all come before it. Every other
 * option met first is no command of `git` — a message may be any word — and is given back as one.
 * @param operands - the words after `git`.
 * @returns its word of command, or the option that is none of its own.
 */
function gitWordOf(operands: readonly Word[]): { readonly word: Word | undefined } | { readonly option: Word } {
  let value = false
  for (const word of operands) {
    if (value) {
      value = false
      continue
    }
    const takes = GIT_OPTIONS.get(word.text)
    if (takes === 'value') value = true
    else if (takes !== 'flag') return word.text.startsWith('-') ? { option: word } : { word }
  }
  return { word: undefined }
}

/**
 * The word of command of a program that has them: the first word that is neither an option nor the value one takes.
 * @param name - the program.
 * @param operands - the words after it.
 * @returns the word of command, when there is one.
 */
function subcommandOf(name: string, operands: readonly Word[]): Word | undefined {
  let value = false
  for (const word of operands) {
    if (value) {
      value = false
      continue
    }
    if ((TAKES_A_VALUE.get(name) ?? []).includes(word.text)) {
      value = true
      continue
    }
    if (!word.text.startsWith('-')) return word
  }
  return undefined
}

/**
 * Review one command between separators.
 * @param segment - the command as read.
 * @param directory - where the command stands.
 * @param root - the working directory as it is on disk.
 * @param scope - the machine the command runs on.
 * @returns whether the command keeps to the directory, and where it leaves the next one when it moves.
 */
function judge(segment: Segment, base: Placed, root: string, scope: CommandScope): Judged {
  const kept: Judged = { verdict: { inside: true }, directory: null }
  const out = (crossing: CommandCrossing): Judged => ({ verdict: { inside: false, crossing }, directory: null })
  const unclear = (why: string, unreadable: Unreadable): Judged => out({ kind: 'unknown', why, unreadable })
  if (segment.unknown !== null) return unclear(segment.unknown, { kind: 'written' })
  // A command the shell runs in place of a word, or inside what a command reads, is not read here.
  const everything = [...segment.words, ...segment.redirects.map(redirect => redirect.target), ...segment.inputs]
  const run = everything.find(word => word.fill === 'command')
  if (run !== undefined) return unclear(`the command the shell runs inside "${run.text}"`, { kind: 'written' })
  /** The first redirected file that leaves the directory; a command with no program at all may still redirect. */
  const redirected = (): Judged | null => {
    for (const redirect of segment.redirects) {
      const left = leaves(redirect.target, base, root, scope)
      if (left?.kind === 'unclear') return unclear(`where "${redirect.target.text}" is`, { kind: 'place' })
      if (left?.kind === 'path') return out({ kind: redirect.way, path: left.path })
    }
    return null
  }
  // Assignments before the program set something for it; they are not words of the command.
  let start = 0
  for (let word = segment.words[start]; word !== undefined && ASSIGNMENT.test(word.text); word = segment.words[start]) start += 1
  const rest = segment.words.slice(start)
  // A starter only starts the program named after it. What its options name — a file, a program, a signal — is not read here.
  for (let starter = rest[0]; starter !== undefined && STARTERS.has(starter.text); starter = rest[0]) {
    rest.shift()
    const option = rest[0]?.text ?? ''
    // v8 ignore next -- every starter has its entry
    if (option.startsWith('-') && !(STARTER_OPTIONS.get(starter.text) ?? []).includes(option)) {
      return unclear(`what is given to ${starter.text}`, { kind: 'runner', program: starter.text })
    }
  }
  const [program, ...operands] = rest
  if (program === undefined) return redirected() ?? kept
  if (program.fill !== null) return unclear(`the program "${program.text}"`, { kind: 'place' })
  const written = basename(program.text)
  const name = knownName(written)
  if (name === 'cd' || name === 'chdir') {
    const left = redirected()
    if (left !== null) return left
    // A dash alone goes back to wherever the command was before, which no word here names.
    const target = operands.find(word => !word.text.startsWith('-') || word.text === '-')
    // On its own, `cd` goes home; `-` goes wherever the command was before.
    // On its own, `cd` goes home; `-` goes wherever the command was before.
    if (target === undefined) return out({ kind: 'read', path: scope.home })
    const where = target.text === '-' ? 'unclear' : whereIs(target, base, scope)
    if (where === 'unclear') return unclear('where cd goes', { kind: 'place' })
    if (where === null) return kept
    // Through a pipe the change of directory stays in the subshell.
    return under(where.real, root)
      ? { verdict: { inside: true }, directory: segment.piped ? null : where }
      : out({ kind: 'read', path: told(where, scope) })
  }
  const keyed = KEYED.get(name)
  // What the program does to a path it is given is known: it writes the path, copies to or from it, reads it, or runs
  // it as code. A program known only by its name uses the paths it is given in a way this review cannot say.
  const placed = WRITES.has(name) || COPIES.has(name) || READS.has(name) || SHELLS.has(name) || INTERPRETERS.has(name)
    || name === 'make'
  /** Set when a program writes every path it is given, by what it was asked to do rather than by an option. */
  let writing = false
  const effect = (index: number): 'read' | 'write' | 'access' => {
    if (!placed) return 'access'
    if (WRITES.has(name) || writing) return 'write'
    // A copy takes from its first path and writes to its last; an archive is written when it is made.
    if (COPIES.has(name)) return operands.slice(0, index + 1).filter(word => !word.text.startsWith('-')).length > 1 ? 'write' : 'read'
    if (operands.slice(0, index).some(word => (WRITING_OPTIONS.get(name) ?? []).includes(word.text))) return 'write'
    // `sed` writes each file back when told to edit in place, alone or among the letters of its option.
    if (name === 'sed' && operands.slice(0, index).some(word => /^-[A-Za-z]*i|^--in-place/u.test(word.text))) return 'write'
    return name === 'tar' && operands.some(word => MAKES_ARCHIVE.test(word.text)) ? 'write' : 'read'
  }
  /** The first word of the program's that leaves the directory. */
  const leavesWith = (): Judged | null => {
    for (const [index, word] of operands.entries()) {
      // A program not known here may reach an address or run a command it is given; one known here only speaks of them.
      if (!KNOWN.has(name) && (ADDRESS.test(word.text) || REMOTE.test(word.text))) return out({ kind: 'network', program: written })
      if (SAYS.has(name)) continue
      if (keyed !== undefined) {
        // Only a file named by its key is a file: `if=` is read from, and `of=` is written to.
        const cut = word.text.indexOf('=')
        const way = cut === -1 ? undefined : keyed.get(word.text.slice(0, cut))
        if (way === undefined) continue
        const left = leaves({ text: word.text.slice(cut + 1), fill: word.fill }, base, root, scope)
        if (left?.kind === 'unclear') return unclear(`where "${word.text}" is`, { kind: 'place' })
        if (left?.kind === 'path') return out({ kind: way, path: left.path })
        continue
      }
      const left = leaves(word, base, root, scope)
      if (left?.kind === 'unclear') return unclear(`where "${word.text}" is`, { kind: 'place' })
      if (left?.kind === 'path') return out({ kind: effect(index), path: left.path })
    }
    return null
  }
  const left = redirected()
  if (left !== null) return left
  if (UNBOUNDED.has(name)) return unclear(`what ${written} is told to run`, { kind: 'runner', program: written })
  if (name === 'git') {
    const found = gitWordOf(operands)
    if ('option' in found) return unclear(`the option ${found.option.text} of git`, { kind: 'elsewhere', program: 'git' })
    const work = found.word?.text ?? ''
    if (GIT_REMOTE.has(work)) return out({ kind: 'network', program: `git ${work}` })
    if (work !== '' && !GIT_LOCAL.has(work)) return unclear(`the git word of command ${work}, which may be an alias`, { kind: 'alias', program: 'git' })
    // The user's own settings are kept outside the directory; an editor would open for the system's.
    if (work === 'config' && operands.some(word => word.text === '--global')) return out({ kind: 'write', path: join(scope.home, '.gitconfig') })
    if (work === 'config' && operands.some(word => ['--system', '-e', '--edit'].includes(word.text))) return unclear('where git writes its settings', { kind: 'elsewhere', program: 'git' })
  }
  const networkWords = SUBCOMMANDS.get(name)
  const wordOfCommand = subcommandOf(name, operands)?.text ?? ''
  if (networkWords?.includes(wordOfCommand)) return out({ kind: 'network', program: `${written} ${wordOfCommand}` })
  // A package removed is taken from where the interpreter keeps them, outside the directory.
  if (name === 'pip' && wordOfCommand === 'uninstall') return unclear('where pip uninstall takes the package from', { kind: 'elsewhere', program: written })
  if (NETWORK.has(name)) return out({ kind: 'network', program: written })
  if (SHELLS.has(name) || INTERPRETERS.has(name)) {
    // Only a file of code may be named, after the options that only ask what the program is: every other option may
    // hold code written in the command, read code from the input, or name a module to run. A module other than the
    // two known here runs code this review cannot see.
    let named = false
    for (const [index, word] of operands.entries()) {
      // A dash names the input: the code is read from what the command is handed.
      if (word.text === '-') return unclear(`the code ${written} reads from its input`, { kind: 'code', program: written })
      if (!word.text.startsWith('-')) {
        named = true
        break
      }
      if (word.text === '-m') {
        const module = operands[index + 1]?.text ?? ''
        if (module === 'pip') return out({ kind: 'network', program: `${written} -m pip` })
        // A virtual environment is made in the directory named after the module, which is written like any path;
        // with the packages of the interpreter upgraded, pip reaches the network.
        if (module !== 'venv') return unclear(`the module ${written} is told to run (${module === '' ? 'none' : module})`, { kind: 'code', program: written })
        if (operands.slice(index + 2).some(word => word.text === '--upgrade-deps')) {
          return out({ kind: 'network', program: `${written} -m venv --upgrade-deps` })
        }
        writing = true
        named = true
        break
      }
      if (INLINE.has(word.text)) return unclear(`the code ${written} is told to run (${word.text})`, { kind: 'code', program: written })
      if (!INFO.has(word.text)) return unclear(`the option ${word.text} of ${written}`, { kind: 'code', program: written })
    }
    // With no file named, the program reads its code from the input.
    if (!named && !(operands.length > 0 && operands.every(word => INFO.has(word.text)))) {
      return unclear(`the code ${written} reads from its input`, { kind: 'code', program: written })
    }
  }
  // `w` writes to the file the script names and `e` runs a command; a replacement may hold the same letters anywhere.
  if (name === 'sed' && operands.some(word => /(?:^|[,;$/%\d{}!])\s*[weE](?:\s|$|;|\})/u.test(word.text))) {
    return unclear('what the sed script writes or runs', { kind: 'runner', program: written })
  }
  if (name === 'find' && operands.some(word => /^-(?:exec|execdir|ok|okdir|delete)$/u.test(word.text))) {
    return unclear('what find is told to write or run', { kind: 'runner', program: written })
  }
  // A copy told to write into the directory named by an option takes every other path as what it copies.
  if (COPIES.has(name) && operands.some(word => word.text.startsWith('-t') || word.text.startsWith('--target-directory'))) {
    return unclear('where the copy is told to write', { kind: 'elsewhere', program: written })
  }
  // `make install` copies files to a place no word of the command names.
  if (name === 'make' && operands.some(word => word.text === 'install')) return unclear('where make install copies to', { kind: 'elsewhere', program: 'make' })
  // A program not known here may be handed a command to run.
  if (!KNOWN.has(name) && operands.some(word => namesACommand(word.text))) return unclear('a command written inside an argument', { kind: 'argument' })
  return leavesWith() ?? kept
}

/**
 * Whether a command keeps to the working directory.
 * @param command - the whole command, as a shell would read it.
 * @param scope - the machine the command runs on, and where the command starts.
 * @param workdir - a directory the command is started in in place of the working directory, when it is given one.
 * @returns whether the command keeps to the directory, and the first thing that leaves it when one does.
 */
export function classifyCommand(command: string, scope: CommandScope, workdir?: string): CommandVerdict {
  const root = asOnDisk(resolve(scope.directory), scope)
  let base: Placed = { real: root, written: resolve(scope.directory) }
  if (workdir !== undefined) {
    // A directory of its own is where every word of the command is read from. The tool joins a relative one to the
    // working directory as it is written: no `~` of it is read.
    const full = absolute(scope.directory, workdir)
    const own = { real: asOnDisk(full, scope), written: resolve(full) }
    if (!under(own.real, root)) return { inside: false, crossing: { kind: 'read', path: told(own, scope) } }
    base = own
  }
  for (const segment of readCommand(command)) {
    const judged = judge(segment, base, root, scope)
    if (!judged.verdict.inside) return judged.verdict
    if (judged.directory !== null) base = judged.directory
  }
  return { inside: true }
}

/**
 * Whether a file a file tool is given keeps to the working directory.
 * @param path - the path the tool is given, as written.
 * @param way - what the tool does to the file.
 * @param scope - the machine the tool runs on, and the directory a relative path is read from.
 * @returns whether the file lies in the directory, and the first thing that leaves it when one does.
 */
export function classifyFile(path: string, way: 'read' | 'write', scope: CommandScope): CommandVerdict {
  const crossing = fileCrossing(path, way, scope)
  return crossing === null ? { inside: true } : { inside: false, crossing }
}

/**
 * What a file tool is told to do outside the working directory.
 * @param path - the path the tool is given, as written.
 * @param way - what the tool does to the file.
 * @param scope - the machine the tool runs on, and the directory a relative path is read from.
 * @returns the first thing that leaves the directory, or null when the file lies in it.
 */
function fileCrossing(path: string, way: 'read' | 'write', scope: CommandScope): CommandCrossing | null {
  const written = path.trim()
  // What a variable, a pattern, or another user's home names is not known here.
  if (written === '' || /[$`*?{}\[\]]/u.test(written)) return { kind: 'unknown', why: `where "${written}" is`, unreadable: { kind: 'place' } }
  const root = asOnDisk(resolve(scope.directory), scope)
  const where = whereIs({ text: written, fill: null }, { real: root, written: resolve(scope.directory) }, scope)
  if (where === 'unclear') return { kind: 'unknown', why: `where "${written}" is`, unreadable: { kind: 'place' } }
  if (where === null || under(where.real, root)) return null
  return { kind: way, path: told(where, scope) }
}

/** The start of a line of a patch that names a file; the rest of the line is the name. */
const PATCH_HEADER = /^\*\*\* (?:Add File|Delete File|Update File|Move to): /u

/**
 * The files a patch names, as it writes them.
 * @param patch - the patch, as the tool is given it.
 * @returns every file the patch adds, changes, deletes, or moves to.
 */
export function patchFiles(patch: string): string[] {
  return patch.split('\n').filter(line => PATCH_HEADER.test(line)).map(line => line.replace(PATCH_HEADER, '').trim())
    .filter(file => file !== '')
}

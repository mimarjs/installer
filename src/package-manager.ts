// The package manager that installs the application: the one that ran the installer (`pnpm create mimar` sets
// npm_config_user_agent to `pnpm/…`), or the one --pm names. How each installs, runs a script and runs a binary.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun'

export const packageManagers: readonly PackageManager[] = ['npm', 'pnpm', 'yarn', 'bun']

/** The package manager in a user agent such as `pnpm/11.22.0 npm/? node/v26.14.0 darwin arm64`; npm when there is none. */
export function detect(userAgent: string | undefined): PackageManager {
    const name = userAgent?.split('/')[0]
    return packageManagers.includes(name as PackageManager) ? (name as PackageManager) : 'npm'
}

/** How a script is run, as a person types it: `npm run dev`, `pnpm dev`, `yarn dev`, `bun run dev`. */
export function runScript(manager: PackageManager, script: string): string {
    if (manager === 'npm' || manager === 'bun') return `${manager} run ${script}`
    return `${manager} ${script}`
}

/** How the application's `mimar` command is run, as a person types it. */
export function runBinary(manager: PackageManager, binary: string): string {
    return { npm: `npx ${binary}`, pnpm: `pnpm ${binary}`, yarn: `yarn ${binary}`, bun: `bunx ${binary}` }[manager]
}

/**
 * Yarn 2 and later install with Plug'n'Play unless told otherwise, and the application imports its own files through
 * node_modules (`app/…`) and runs its TypeScript with Node, so it gets node_modules. The empty yarn.lock makes the folder
 * a project of its own even inside another Yarn project. Yarn's own folder is ignored as Yarn recommends: its install
 * state stays on each machine, while patches, plugins and releases are shared. Returns the flags for the first install:
 * on a CI machine Yarn refuses to write the lockfile unless told it may.
 */
export async function prepareYarn(root: string, run: Runner): Promise<readonly string[]> {
    const version = await run('yarn', ['--version'], { cwd: root, quiet: true })
    const major = Number.parseInt(version.output, 10)
    if (version.code !== 0 || !(major >= 2)) return []
    writeFileSync(join(root, '.yarnrc.yml'), 'nodeLinker: node-modules\n')
    if (!existsSync(join(root, 'yarn.lock'))) writeFileSync(join(root, 'yarn.lock'), '')
    const ignore = join(root, '.gitignore')
    const ignored = existsSync(ignore) ? readFileSync(ignore, 'utf8') : ''
    if (!ignored.includes('.yarn/*')) {
        const yarn = ['.yarn/*', '!.yarn/patches', '!.yarn/plugins', '!.yarn/releases', '!.yarn/versions'].join('\n')
        writeFileSync(ignore, `${ignored.trim() === '' ? '' : `${ignored.replace(/\n*$/, '\n')}\n`}${yarn}\n`)
    }
    return ['--no-immutable']
}

export interface RunResult {
    readonly code: number
    /** What the command printed, when it ran quietly. */
    readonly output: string
}

export type Runner = (command: string, args: readonly string[], options: { cwd: string; quiet?: boolean }) => Promise<RunResult>

/**
 * Runs a command, printing its output unless `quiet`. A command that is not found answers code 127. On Windows, npm,
 * pnpm and yarn are .cmd files, which Node starts only through the shell, so the command line is built and quoted here,
 * and a missing command is looked for on the PATH first: cmd.exe exits with 1 for it, as for any failure.
 */
export const run: Runner = (command, args, { cwd, quiet = false }) =>
    new Promise((resolve) => {
        const windows = process.platform === 'win32' && command !== process.execPath
        if (windows && !onWindowsPath(command)) {
            resolve({ code: 127, output: `${command} is not on the PATH.\n` })
            return
        }
        const child = windows
            ? spawn([command, ...args].map(quoteForCmd).join(' '), { cwd, shell: true, stdio: quiet ? 'pipe' : 'inherit' })
            : spawn(command, args, { cwd, stdio: quiet ? 'pipe' : 'inherit' })
        let output = ''
        child.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()))
        child.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString()))
        child.on('error', (error: NodeJS.ErrnoException) => resolve({ code: error.code === 'ENOENT' ? 127 : 1, output: error.message }))
        child.on('close', (code) => resolve({ code: code ?? 1, output }))
    })

/** Whether cmd.exe would find `command`: a folder on the PATH holds it with one of the PATHEXT extensions, or none. */
export function onWindowsPath(command: string, env: NodeJS.ProcessEnv = process.env): boolean {
    const extensions = ['', ...(env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter((extension) => extension !== '')]
    const folders = /[\\/]/.test(command) ? [''] : (env.PATH ?? env.Path ?? '').split(';').filter((folder) => folder !== '')
    return folders.some((folder) => extensions.some((extension) => existsSync(join(folder, command + extension))))
}

function quoteForCmd(argument: string): string {
    return /^[\w./:=@-]+$/.test(argument) ? argument : `"${argument.replace(/"/g, '""')}"`
}

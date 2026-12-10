// `create-mimar [folder] [flags]`: unpacks the starter into a new folder, writes .env, installs the dependencies, runs
// the migrations, makes a Git repository and says what to do next. Each step that can fail on the user's machine (the
// package manager, the database server, Git) says what to run by hand instead of leaving a half-made application.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { styleText } from 'node:util'
import { type Database, databaseName, databases, dropStarterIgnores, useMimar, writeEnv } from './application.ts'
import { adaptDocker, versionFrom, versionIn } from './dockerfile.ts'
import { applyKitOptions, KitOptionsError, kitOptions } from './kit-options.ts'
import { help, type Options, parseOptions, UsageError } from './options.ts'
import { detect, prepareYarn, type Runner, run, runBinary, runScript } from './package-manager.ts'
import { defaults, type Prompter, terminal } from './prompt.ts'
import { download, githubHosts, type Hosts, latestRelease, readArchive, StarterError, type Starter, starters, unpack } from './starter.ts'
import { ArchiveError } from './tar.ts'

export interface Environment {
    readonly cwd: string
    readonly stdout: NodeJS.WritableStream
    readonly stderr: NodeJS.WritableStream
    /** Whether a person can answer questions: stdin is a terminal. */
    readonly interactive: boolean
    readonly prompter: Prompter
    readonly run: Runner
    readonly hosts: Hosts
    readonly userAgent: string | undefined
}

class CreateError extends Error {
    override readonly name = 'CreateError'
}

/** Folders may hold these and still count as empty. */
const ignorable = new Set(['.DS_Store', 'Thumbs.db', '.git'])

/** Runs the installer and answers the exit code. */
export async function main(argv: readonly string[], environment: Environment = processEnvironment()): Promise<number> {
    const out = (line = '') => environment.stdout.write(`${line}\n`)
    let options: Options
    try {
        options = parseOptions(argv)
    } catch (error) {
        if (!(error instanceof UsageError)) throw error
        environment.stderr.write(`${error.message}\n`)
        return 2
    }
    if (options.help) {
        out(help)
        return 0
    }
    if (options.version) {
        out(`create-mimar ${version()}`)
        return 0
    }
    const prompter = options.interaction && environment.interactive ? environment.prompter : defaults
    try {
        return await create(options, prompter, environment)
    } catch (error) {
        if (
            error instanceof CreateError ||
            error instanceof StarterError ||
            error instanceof ArchiveError ||
            error instanceof KitOptionsError
        ) {
            environment.stderr.write(`${styleText('red', 'Error:', { stream: environment.stderr })} ${error.message}\n`)
            return 1
        }
        throw error
    }
}

async function create(options: Options, ask: Prompter, environment: Environment): Promise<number> {
    const out = (line = '') => environment.stdout.write(`${line}\n`)
    const style = (format: Parameters<typeof styleText>[0], text: string) => styleText(format, text, { stream: environment.stdout })
    const step = (text: string) => out(`${style('cyan', '›')} ${text}`)
    const note = (text: string) => out(`${style('yellow', '!')} ${text}`)

    const answered = options.folder ?? (ask === defaults ? undefined : await ask.text('Where should the application go?', 'mimar-app'))
    if (answered === undefined) throw new CreateError('Name a folder for the application: npx create-mimar@latest my-app')
    const root = resolve(environment.cwd, answered)
    const folder = basename(root)
    if (!/^[A-Za-z0-9][\w.-]*$/.test(folder)) {
        throw new CreateError(
            `"${folder}" cannot name the application: use letters, digits, dashes, dots and underscores, starting with a letter or a digit.`,
        )
    }
    const existed = checkEmpty(root, environment.cwd)
    const starter = await chooseStarter(options, ask)
    const chosen = await chooseKitOptions(options, starter, ask)
    const database =
        options.database ??
        (await ask.select(
            'Which database will the application use?',
            databases.map((choice) => ({ value: choice.name, label: choice.label })),
            'sqlite' as Database,
        ))
    const manager = options.packageManager ?? detect(environment.userAgent)
    const shown = display(root, environment.cwd)

    out()
    out(`Creating a Mimar application in ${style('bold', shown)}`)
    out()
    let archive: Uint8Array
    if (options.from !== undefined) {
        step(`Unpacking ${options.from}`)
        archive = readArchive(resolve(environment.cwd, options.from))
    } else if (options.dev) {
        step(`Downloading ${starter.repository}, main branch`)
        archive = await download(starter.repository, { branch: 'main' }, environment.hosts)
    } else {
        const tag = await latestRelease(starter.repository, environment.hosts)
        step(`Downloading ${starter.repository} ${tag}`)
        archive = await download(starter.repository, { tag }, environment.hosts)
    }
    mkdirSync(root, { recursive: true })
    try {
        unpack(archive, root)
    } catch (error) {
        if (!existed) rmSync(root, { recursive: true, force: true })
        throw error
    }
    let hasOptions: boolean
    try {
        hasOptions = applyKitOptions(root, chosen)
    } catch (error) {
        if (!existed) rmSync(root, { recursive: true, force: true })
        throw error
    }
    if (hasOptions) {
        const kept = kitOptions.filter((option) => chosen.has(option.name)).map((option) => option.label)
        const left = kitOptions.filter((option) => !chosen.has(option.name)).map((option) => option.label)
        step(
            kept.length === 0
                ? `Leaving out ${list(left)}`
                : `Keeping ${list(kept)}${left.length === 0 ? '' : `; leaving out ${list(left)}`}`,
        )
    }
    step(
        `Writing .env with a new APP_KEY${database === 'sqlite' ? '' : ` and a ${databases.find((choice) => choice.name === database)!.label} connection`}`,
    )
    writeEnv(root, { folder, database })
    dropStarterIgnores(root)
    if (options.mimar !== undefined) step(`Using mimarjs ${useMimar(root, options.mimar, environment.cwd)}`)

    const later: string[] = []
    let installed = false
    if (options.install) {
        const flags = manager === 'yarn' ? await prepareYarn(root, environment.run) : []
        step(`Installing the dependencies with ${manager}`)
        const result = await environment.run(manager, ['install', ...flags], { cwd: root })
        installed = result.code === 0
        if (result.code === 127) note(`${manager} is not installed, so the dependencies are not either.`)
        else if (!installed) note(`${manager} install failed (exit code ${result.code}); its output is above.`)
        if (!installed) later.push(`${manager} install`)
    } else later.push(`${manager} install`)

    // After the install, which writes what the Dockerfile copies (.yarnrc.yml for Yarn 2 and later).
    if (manager !== 'npm' && existsSync(join(root, 'Dockerfile'))) {
        const version =
            versionIn(environment.userAgent, manager) ??
            versionFrom((await environment.run(manager, ['--version'], { cwd: root, quiet: true })).output)
        const docker = adaptDocker(root, manager, version)
        if (docker === 'adapted') step(`Writing the Dockerfile's install commands for ${manager}${version === null ? '' : ` ${version}`}`)
        else if (docker === 'unexpected') {
            note(
                `The Dockerfile is not the starter's, so it still installs with npm: change its install and build commands to ${manager}'s.`,
            )
        }
    }

    const migrateLater = `${runBinary(manager, 'mimar')} migrate`
    if (installed) {
        const migrate =
            options.migrate ??
            (database === 'sqlite' ||
                (await ask.confirm(`Run the migrations now? The database ${databaseName(folder)} must exist on the server.`, false)))
        if (migrate) {
            step('Running the migrations')
            const result = await environment.run(nodeCommand(), ['main.ts', 'migrate', '--no-interaction'], { cwd: root, quiet: true })
            if (result.code !== 0) {
                note(`The migrations did not run:\n${indent(result.output.trim())}`)
                later.push(migrateLater)
            }
        } else later.push(migrateLater)
    } else later.push(migrateLater)

    if (options.git) await makeRepository(root, environment.run, step, note)

    const before = database !== 'sqlite' && later.includes(migrateLater) ? `Create the database ${databaseName(folder)}, then:` : undefined
    out()
    out(`${style('green', 'Done.')} Your application is in ${shown}. Next:`)
    out()
    if (shown !== '.') out(`  cd ${shown}`)
    for (const command of later.filter((command) => command !== migrateLater)) out(`  ${command}`)
    if (before !== undefined) {
        out()
        out(`${before}`)
        out()
    }
    if (later.includes(migrateLater)) out(`  ${migrateLater}`)
    out(`  ${runScript(manager, 'dev')}`)
    out()
    out(`Then open http://localhost:8000. ${runBinary(manager, 'mimar')} docs lists the guides for this version.`)
    out(`For an API with bearer tokens beside the pages: ${runBinary(manager, 'mimar')} install:api`)
    return installed || !options.install ? 0 : 1
}

async function chooseStarter(options: Options, ask: Prompter): Promise<Starter> {
    const name =
        options.starter ??
        (await ask.select(
            'Which starter kit?',
            starters.map((starter) => ({ value: starter.name, label: starter.label })),
            starters[0]!.name,
        ))
    return starters.find((starter) => starter.name === name)!
}

/** The kit's options: those the flags chose, and a yes or no for each of the others when someone can answer. */
async function chooseKitOptions(options: Options, starter: Starter, ask: Prompter): Promise<ReadonlySet<string>> {
    if (starter.name === 'none') {
        if (options.kitOptions.size > 0) {
            const flags = kitOptions.filter((option) => options.kitOptions.has(option.name)).map((option) => `--${option.flag}`)
            throw new CreateError(
                `${flags.join(' and ')} need${flags.length === 1 ? 's' : ''} a starter kit: add --starter react, vue or svelte.`,
            )
        }
        return new Set()
    }
    const chosen = new Set(options.kitOptions)
    for (const option of kitOptions) {
        if (!chosen.has(option.name) && (await ask.confirm(option.question, false))) chosen.add(option.name)
    }
    return chosen
}

function list(items: readonly string[]): string {
    return items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`
}

/** Refuses a folder that holds files. Answers whether it existed. */
function checkEmpty(root: string, cwd: string): boolean {
    if (!existsSync(root)) return false
    if (!statSync(root).isDirectory()) throw new CreateError(`${display(root, cwd)} is a file, not a folder.`)
    const files = readdirSync(root).filter((name) => !ignorable.has(name))
    if (files.length > 0) {
        throw new CreateError(
            `${display(root, cwd)} is not empty (it holds ${files.slice(0, 3).join(', ')}${files.length > 3 ? ', …' : ''}). Choose a new folder.`,
        )
    }
    return true
}

async function makeRepository(root: string, runCommand: Runner, step: (text: string) => void, note: (text: string) => void): Promise<void> {
    const inside = await runCommand('git', ['rev-parse', '--is-inside-work-tree'], { cwd: dirname(root), quiet: true })
    if (inside.code === 127) return note('Git is not installed, so the application has no repository.')
    if (inside.code === 0 && inside.output.trim() === 'true') {
        return note('The folder is inside a Git repository already, so it was not made a repository of its own.')
    }
    step('Making a Git repository')
    const quiet = { cwd: root, quiet: true }
    if ((await runCommand('git', ['init', '--quiet'], quiet)).code !== 0)
        return note('git init failed, so the application has no repository.')
    await runCommand('git', ['add', '--all'], quiet)
    const commit = await runCommand('git', ['commit', '--quiet', '--message', 'Create the application'], quiet)
    if (commit.code !== 0) {
        note(
            'The first commit was not made: Git needs your name and email (git config --global user.name and user.email). The files are staged.',
        )
    }
}

/** The path as the user would type it: relative to where they are, unless that climbs out. */
function display(path: string, cwd: string): string {
    const shown = relative(cwd, path)
    if (shown === '') return '.'
    return shown.startsWith('..') || isAbsolute(shown) ? path : shown
}

function indent(text: string): string {
    return text
        .split('\n')
        .map((line) => `    ${line}`)
        .join('\n')
}

/** The application runs on Node. Under bun, process.execPath is bun's, so Node is found on the PATH. */
function nodeCommand(): string {
    return process.versions.bun === undefined ? process.execPath : 'node'
}

function version(): string {
    return (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version
}

function processEnvironment(): Environment {
    return {
        cwd: process.cwd(),
        stdout: process.stdout,
        stderr: process.stderr,
        interactive: process.stdin.isTTY === true && process.stdout.isTTY === true,
        prompter: terminal(),
        run,
        hosts: githubHosts,
        userAgent: process.env.npm_config_user_agent,
    }
}

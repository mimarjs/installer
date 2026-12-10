// The command line: `create-mimar [folder] [flags]`.
import { parseArgs } from 'node:util'
import { type Database, databases } from './application.ts'
import { kitOptions } from './kit-options.ts'
import { type PackageManager, packageManagers } from './package-manager.ts'
import { starters } from './starter.ts'

export interface Options {
    readonly folder: string | undefined
    readonly starter: string | undefined
    /** The kit options the flags chose: `teams`, `two-factor`, `social-login`. */
    readonly kitOptions: ReadonlySet<string>
    readonly database: Database | undefined
    readonly packageManager: PackageManager | undefined
    readonly git: boolean
    readonly install: boolean
    readonly migrate: boolean | undefined
    readonly interaction: boolean
    readonly dev: boolean
    readonly from: string | undefined
    readonly mimar: string | undefined
    readonly help: boolean
    readonly version: boolean
}

export class UsageError extends Error {
    override readonly name = 'UsageError'
}

const kits = starters
    .slice(1)
    .map((starter) => starter.name)
    .join(', ')

export const help = `Create a new Mimar application.

Usage: npx create-mimar@latest [folder] [flags]
       npm create mimar@latest [folder] -- [flags]
       pnpm create mimar [folder] [flags]   (also yarn create, bun create)

  --starter <name>     The starter kit: ${starters[0]!.name} (the base application, the default) or ${kits}
  --teams              With a kit: teams, with a personal team for each user, members and invitations
  --two-factor         With a kit: two-factor authentication with an authenticator app
  --social             With a kit: social login with GitHub, Google, Microsoft and others
  --db <name>          The database: ${databases.map((database) => database.name).join(', ')} (sqlite is the default)
  --pm <name>          Install with ${packageManagers.join(', ')} (the default is the one running this)
  --no-install         Leave the dependencies uninstalled (and the migrations unrun)
  --migrate            Run the migrations, also against a database server
  --no-migrate         Leave the migrations unrun
  --no-git             Make no Git repository
  --no-interaction     Ask nothing: every question takes its default (a kit without options)
  --dev                Start from the starter kit's main branch instead of its latest release

For testing the installer and unreleased versions:
  --from <file>        A starter archive on this machine, as git archive --prefix=mimar/ writes it
  --mimar <spec>       The mimarjs dependency to install: a version, or a packed framework (mimarjs-0.0.1.tgz)

  -h, --help           This text
  -v, --version        The installer's version`

/** Reads the arguments after the command's name. */
export function parseOptions(argv: readonly string[]): Options {
    let parsed: ReturnType<typeof parse>
    try {
        parsed = parse(argv)
    } catch (error) {
        throw new UsageError(`${(error as Error).message.replace(/\. To specify.*$/s, '.')} Run create-mimar --help for the flags.`)
    }
    const { values, positionals } = parsed
    if (positionals.length > 1) throw new UsageError(`Give one folder, not ${positionals.length}: ${positionals.join(' ')}.`)
    if (values.migrate && values['no-migrate']) throw new UsageError('Pass --migrate or --no-migrate, not both.')
    if (values.dev && values.from !== undefined) throw new UsageError('Pass --dev or --from, not both.')
    return {
        folder: positionals[0],
        starter: oneOf(
            '--starter',
            values.starter,
            starters.map((starter) => starter.name),
        ),
        kitOptions: new Set(kitOptions.filter((option) => values[option.flag as 'teams'] === true).map((option) => option.name)),
        database: oneOf(
            '--db',
            alias(values.db),
            databases.map((database) => database.name),
        ),
        packageManager: oneOf('--pm', values.pm, packageManagers),
        git: !values['no-git'],
        install: !values['no-install'],
        migrate: values.migrate ? true : values['no-migrate'] ? false : undefined,
        interaction: !values['no-interaction'],
        dev: values.dev ?? false,
        from: values.from,
        mimar: values.mimar,
        help: values.help ?? false,
        version: values.version ?? false,
    }
}

function parse(argv: readonly string[]) {
    return parseArgs({
        args: [...argv],
        allowPositionals: true,
        strict: true,
        options: {
            starter: { type: 'string' },
            teams: { type: 'boolean' },
            'two-factor': { type: 'boolean' },
            social: { type: 'boolean' },
            db: { type: 'string' },
            pm: { type: 'string' },
            'no-install': { type: 'boolean' },
            migrate: { type: 'boolean' },
            'no-migrate': { type: 'boolean' },
            'no-git': { type: 'boolean' },
            'no-interaction': { type: 'boolean', short: 'n' },
            dev: { type: 'boolean' },
            from: { type: 'string' },
            mimar: { type: 'string' },
            help: { type: 'boolean', short: 'h' },
            version: { type: 'boolean', short: 'v' },
        },
    })
}

/** The names people also use for the databases: postgres for pgsql. */
function alias(database: string | undefined): string | undefined {
    if (database === undefined) return undefined
    const lower = database.toLowerCase()
    return lower === 'postgres' || lower === 'postgresql' || lower === 'pg' ? 'pgsql' : lower
}

function oneOf<T extends string>(flag: string, value: string | undefined, allowed: readonly T[]): T | undefined {
    if (value === undefined) return undefined
    if (allowed.includes(value as T)) return value as T
    throw new UsageError(`${flag} takes ${allowed.join(', ')}, not "${value}".`)
}

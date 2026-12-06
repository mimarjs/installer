// What makes the unpacked starter this application: its name, a key and its database in .env (and the name and the
// database in .env.example, which the team shares), the starter repository's own lines taken out of .gitignore, and,
// for testing an unreleased framework, another `mimarjs` in package.json.
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

export type Database = 'sqlite' | 'pgsql' | 'mysql' | 'mariadb'

export const databases: readonly { readonly name: Database; readonly label: string }[] = [
    { name: 'sqlite', label: 'SQLite (no server needed)' },
    { name: 'pgsql', label: 'PostgreSQL' },
    { name: 'mysql', label: 'MySQL' },
    { name: 'mariadb', label: 'MariaDB' },
]

export interface Settings {
    /** The application's folder name: `my-shop`. */
    readonly folder: string
    readonly database: Database
}

/** `my-shop` → `My Shop`, for APP_NAME. */
export function appName(folder: string): string {
    const words = folder.split(/[-_.\s]+/).filter((word) => word !== '')
    return words.length === 0 ? 'Mimar' : words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
}

/** `my-shop` → `my_shop`, the database a server-based connection points at. */
export function databaseName(folder: string): string {
    const name = folder
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
    return name === '' ? 'mimar' : name
}

/** The connection for a database server on this machine, with each driver's default user and no password. */
export function databaseUrl(database: Exclude<Database, 'sqlite'>, name: string): string {
    if (database === 'pgsql') return `postgres://postgres@127.0.0.1:5432/${name}`
    return `${database}://root@127.0.0.1:3306/${name}`
}

/** A new APP_KEY, as `mimar key:generate` writes it: 32 random bytes. */
export function generateKey(): string {
    return `base64:${randomBytes(32).toString('base64')}`
}

/** Writes .env from .env.example, and puts the name and the database into .env.example as well. */
export function writeEnv(root: string, settings: Settings, key = generateKey()): void {
    const examplePath = join(root, '.env.example')
    if (!existsSync(examplePath)) throw new Error('The starter has no .env.example.')
    const example = configure(readFileSync(examplePath, 'utf8'), settings)
    writeFileSync(examplePath, example)
    writeFileSync(join(root, '.env'), setEnv(example, 'APP_KEY', key))
}

function configure(env: string, { folder, database }: Settings): string {
    let text = setEnv(env, 'APP_NAME', appName(folder))
    if (database !== 'sqlite') {
        text = setEnv(text, 'DB_CONNECTION', null, ['DATABASE_URL', databaseUrl(database, databaseName(folder))])
        text = setEnv(text, 'DB_DATABASE', null)
    }
    return text
}

/**
 * Sets `key` to `value` on its line, or removes the line when `value` is null. `replace` puts another key on the line
 * instead. A key the file does not have is added at the end.
 */
export function setEnv(env: string, key: string, value: string | null, replace?: [string, string]): string {
    const lines = env.split('\n')
    const index = lines.findIndex((line) => line.startsWith(`${key}=`))
    const line = replace === undefined ? (value === null ? null : `${key}=${envValue(value)}`) : `${replace[0]}=${envValue(replace[1])}`
    if (index === -1) {
        if (line === null) return env
        const end = lines.at(-1) === '' ? lines.length - 1 : lines.length
        lines.splice(end, 0, line)
    } else if (line === null) lines.splice(index, 1)
    else lines[index] = line
    return lines.join('\n')
}

/** A value as .env needs it: quoted when it holds spaces or characters .env reads specially. */
export function envValue(value: string): string {
    return /^[\w.:/@+=-]*$/.test(value) ? value : `"${value.replace(/["\\$]/g, (character) => `\\${character}`)}"`
}

/** Removes the block of .gitignore that the starter marks as its own: its comment says "create-mimar removes" it. */
export function dropStarterIgnores(root: string): void {
    const path = join(root, '.gitignore')
    if (!existsSync(path)) return
    const blocks = readFileSync(path, 'utf8')
        .replace(/\n+$/, '')
        .split(/\n{2,}/)
    const kept = blocks.filter((block) => !(block.startsWith('#') && block.includes('create-mimar removes')))
    writeFileSync(path, `${kept.join('\n\n')}\n`)
}

/**
 * Points the `mimarjs` dependency at `spec`: a version range, or a packed framework (`../mimarjs-0.0.1.tgz`), which is
 * written relative to the application so the path works on every system.
 */
export function useMimar(root: string, spec: string, cwd = process.cwd()): string {
    const path = join(root, 'package.json')
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as { dependencies?: Record<string, string> }
    const local = /\.(tgz|tar\.gz)$/.test(spec) || spec.startsWith('.') || isAbsolute(spec)
    const value = local
        ? `file:${relative(root, resolve(cwd, spec.replace(/^file:/, '')))
              .split(sep)
              .join('/')}`
        : spec
    manifest.dependencies = { ...manifest.dependencies, mimarjs: value }
    writeFileSync(path, `${JSON.stringify(manifest, null, 4)}\n`)
    return value
}

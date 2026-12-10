// Where a new application's files come from: the GitHub archive of the starter's latest release (or of its main branch
// with --dev, or a local archive with --from), unpacked into the new folder. A release archive is what `git archive`
// writes for the tag, so `export-ignore` in the starter's .gitattributes keeps its own CI out.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { ArchiveError, readTar } from './tar.ts'

export interface Starter {
    /** The option's value: `none`, `react`, `vue`, `svelte`. */
    readonly name: string
    readonly label: string
    /** The GitHub repository: `mimarjs/mimar`, `mimarjs/react-starter-kit`. */
    readonly repository: string
}

/** What every starter kit adds to the base application. */
const kitPages = 'sign-in, registration, email verification, password reset, a dashboard and settings'

/**
 * The base application and the starter kits, as `laravel new` offers them. `none` is the base application: Inertia and
 * React with the Welcome and Error pages, no authentication. A kit adds the authentication pages, a dashboard and
 * settings, with its pages in React, Vue or Svelte; the server code is the same in each. The first is the default.
 */
export const starters: readonly Starter[] = [
    { name: 'none', label: 'None: Inertia and React with the Welcome and Error pages', repository: 'mimarjs/mimar' },
    { name: 'react', label: `React: ${kitPages}`, repository: 'mimarjs/react-starter-kit' },
    { name: 'vue', label: `Vue: ${kitPages}`, repository: 'mimarjs/vue-starter-kit' },
    { name: 'svelte', label: `Svelte: ${kitPages}`, repository: 'mimarjs/svelte-starter-kit' },
]

export interface Hosts {
    /** Answers /<repository>/releases/latest with a redirect to the release's tag. */
    readonly github: string
    /** Serves /<repository>/tar.gz/<ref>. */
    readonly codeload: string
}

export const githubHosts: Hosts = { github: 'https://github.com', codeload: 'https://codeload.github.com' }

export class StarterError extends Error {
    override readonly name = 'StarterError'
}

/** The tag of the repository's latest release, read from the redirect GitHub answers, which needs no API token. */
export async function latestRelease(repository: string, hosts: Hosts = githubHosts): Promise<string> {
    const url = `${hosts.github}/${repository}/releases/latest`
    const response = await request(url, { method: 'HEAD', redirect: 'manual' })
    const location = response.headers.get('location') ?? ''
    const tag = /\/releases\/tag\/([^/?#]+)$/.exec(location)?.[1]
    if (response.status >= 300 && response.status < 400 && tag !== undefined) return decodeURIComponent(tag)
    if (response.status >= 300 && response.status < 500) {
        throw new StarterError(`${repository} has no release yet. Pass --dev to start from its main branch.`)
    }
    throw new StarterError(`GitHub answered ${url} with ${response.status}. Try again in a moment.`)
}

/** The gzipped archive of a tag (`v0.0.1`) or, with `branch`, of a branch. */
export async function download(
    repository: string,
    ref: { tag: string } | { branch: string },
    hosts: Hosts = githubHosts,
): Promise<Uint8Array> {
    const path = 'tag' in ref ? `refs/tags/${encodeURIComponent(ref.tag)}` : `refs/heads/${encodeURIComponent(ref.branch)}`
    const url = `${hosts.codeload}/${repository}/tar.gz/${path}`
    const response = await request(url)
    if (!response.ok) throw new StarterError(`GitHub answered ${url} with ${response.status}.`)
    return new Uint8Array(await response.arrayBuffer())
}

/** A gzipped archive from this machine: `--from starter.tar.gz`. */
export function readArchive(path: string): Uint8Array {
    try {
        return readFileSync(path)
    } catch (error) {
        throw new StarterError(`Cannot read ${path}: ${(error as Error).message}`)
    }
}

/**
 * Writes the archive's files into `target`, leaving out the archive's top folder (`mimar-0.0.1/`), as a release
 * archive has one. Returns how many files it wrote.
 */
export function unpack(gzipped: Uint8Array, target: string): number {
    let archive: Uint8Array
    try {
        archive = gunzipSync(gzipped)
    } catch {
        throw new ArchiveError('The starter archive is not a gzipped tar file.')
    }
    let files = 0
    for (const entry of readTar(archive)) {
        const parts = entry.path.split('/').filter((part) => part !== '' && part !== '.')
        parts.shift()
        if (parts.length === 0 || entry.type === 'other') continue
        if (parts.some((part) => part === '..' || /[\\:]/.test(part))) {
            throw new ArchiveError(`The starter archive holds the path "${entry.path}", which would be written outside the new folder.`)
        }
        const path = join(target, ...parts)
        if (entry.type === 'symlink')
            throw new ArchiveError(`The starter archive holds a symbolic link, ${parts.join('/')}, which the installer does not create.`)
        if (entry.type === 'directory') {
            mkdirSync(path, { recursive: true })
            continue
        }
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, entry.data, { mode: entry.mode & 0o111 ? 0o755 : 0o644 })
        files++
    }
    if (files === 0) throw new ArchiveError('The starter archive holds no files.')
    return files
}

async function request(url: string, init: RequestInit = {}): Promise<Response> {
    try {
        return await fetch(url, { ...init, headers: { 'user-agent': 'create-mimar' } })
    } catch (error) {
        const cause = (error as { cause?: { message?: string } }).cause?.message
        throw new StarterError(
            `Cannot reach ${new URL(url).host}${cause ? ` (${cause})` : ''}. Check the connection; behind a proxy, set HTTPS_PROXY and NODE_USE_ENV_PROXY=1.`,
        )
    }
}

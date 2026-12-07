// Helpers for the tests: starter archives made with `git archive`, as GitHub makes them, hand-built archives for the
// damaged cases, and captured output.
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Writable } from 'node:stream'
import { after } from 'node:test'
import { gzipSync } from 'node:zlib'

const folders: string[] = []

after(() => {
    for (const folder of folders) rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
})

/** A new empty folder, removed after the tests. */
export function temporary(prefix = 'create-mimar-'): string {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
    folders.push(folder)
    return folder
}

/** Git with an identity and LF line endings, whatever the machine's own settings are. */
export function git(cwd: string, ...args: string[]): string {
    return execFileSync(
        'git',
        [
            '-c',
            'core.autocrlf=false',
            '-c',
            'user.name=Test',
            '-c',
            'user.email=test@example.com',
            '-c',
            'init.defaultBranch=main',
            ...args,
        ],
        { cwd, encoding: 'utf8' },
    )
}

/** A gzipped archive of a repository holding `files`, as `git archive --prefix=mimar/` writes it (and GitHub serves it). */
export function archiveOf(files: Record<string, string>, executable: readonly string[] = []): string {
    const repository = temporary('create-mimar-repo-')
    for (const [path, content] of Object.entries(files)) {
        mkdirSync(dirname(join(repository, path)), { recursive: true })
        writeFileSync(join(repository, path), content)
    }
    git(repository, 'init', '--quiet')
    git(repository, 'add', '--all')
    for (const path of executable) git(repository, 'update-index', '--chmod=+x', path)
    git(repository, 'commit', '--quiet', '--message', 'Starter')
    const archive = join(temporary('create-mimar-archive-'), 'starter.tar.gz')
    git(repository, 'archive', '--prefix=mimar/', '--output', archive, 'HEAD')
    return archive
}

/** The smallest starter the installer can make an application from. */
export const starterFiles: Record<string, string> = {
    '.gitattributes': '* text=auto eol=lf\n/.github export-ignore\n',
    '.github/workflows/ci.yml': 'name: CI\n',
    '.gitignore': [
        '/node_modules',
        '/.env',
        '',
        '# The starter repository commits no lockfile. create-mimar removes this',
        '# block from a new application.',
        'package-lock.json',
        'pnpm-lock.yaml',
        '*.tgz',
        '',
    ].join('\n'),
    '.env.example': [
        'APP_NAME=Mimar',
        'APP_KEY=',
        '',
        '# SQLite in database/database.sqlite.',
        'DB_CONNECTION=sqlite',
        'DB_DATABASE=database/database.sqlite',
        '',
        // biome-ignore lint/suspicious/noTemplateCurlyInString: .env interpolation, written as the starter writes it
        'MAIL_FROM_NAME="${APP_NAME}"',
        '',
    ].join('\n'),
    'package.json': `${JSON.stringify({ name: 'app', private: true, type: 'module', dependencies: { mimar: '~0.0.1' } }, null, 4)}\n`,
    'main.ts': "console.log('main')\n",
    'bin/tool.sh': '#!/bin/sh\necho tool\n',
}

/** The starter's Dockerfile and .dockerignore, which install with npm. */
export const dockerFiles: Record<string, string> = {
    Dockerfile: [
        '# One image runs every process of the application: the web server (the default command), queue workers',
        '# (`node main.ts queue:work`) and the scheduler (`node main.ts schedule:work`). Its dependencies are installed with npm.',
        '',
        '# Build the frontend with every dependency.',
        'FROM node:26-slim AS build',
        'WORKDIR /app',
        'COPY package.json package-lock.json ./',
        'RUN npm ci',
        'COPY . .',
        'RUN npm run build',
        '',
        '# Run with the production dependencies, as a user that may write storage/ only.',
        'FROM node:26-slim',
        'WORKDIR /app',
        'ENV APP_ENV=production SERVER_HOST=0.0.0.0 SERVER_PORT=8000',
        'COPY package.json package-lock.json ./',
        'RUN npm ci --omit=dev',
        'COPY . .',
        'COPY --from=build /app/public/build public/build',
        'COPY --from=build /app/bootstrap/ssr bootstrap/ssr',
        'RUN node main.ts optimize && chown -R node:node storage',
        'USER node',
        'EXPOSE 8000',
        'CMD ["node", "main.ts"]',
        '',
    ].join('\n'),
    '.dockerignore': [
        '.git',
        'node_modules',
        '.env',
        '.env.backup',
        '.env.production',
        '.mimar',
        'public/build',
        'public/hot',
        'public/storage',
        'bootstrap/ssr',
        'bootstrap/cache',
        'database/*.sqlite*',
        'storage/app/private/*',
        'storage/app/public/*',
        'storage/framework/*',
        'storage/logs/*',
        '!storage/**/.gitignore',
        '',
    ].join('\n'),
}

export interface RawEntry {
    readonly path: string
    readonly content?: string
    /** The tar type flag: '0' a file, '2' a symbolic link, '5' a folder. */
    readonly flag?: string
}

/** A gzipped tar built by hand, for archives `git archive` would never write. */
export function rawArchive(entries: readonly RawEntry[], damage?: (archive: Uint8Array) => void): Uint8Array {
    const blocks: Uint8Array[] = []
    for (const entry of entries) {
        const data = new TextEncoder().encode(entry.content ?? '')
        const header = new Uint8Array(512)
        const put = (offset: number, text: string) => header.set(new TextEncoder().encode(text), offset)
        put(0, entry.path)
        put(100, '0000644\0')
        put(108, '0000000\0')
        put(116, '0000000\0')
        put(124, `${data.length.toString(8).padStart(11, '0')}\0`)
        put(136, '00000000000\0')
        put(156, entry.flag ?? '0')
        put(257, 'ustar\0')
        put(263, '00')
        put(148, '        ')
        const sum = header.reduce((total, byte) => total + byte, 0)
        put(148, `${sum.toString(8).padStart(6, '0')}\0 `)
        blocks.push(header)
        const padded = new Uint8Array(Math.ceil(data.length / 512) * 512)
        padded.set(data)
        blocks.push(padded)
    }
    blocks.push(new Uint8Array(1024))
    const archive = new Uint8Array(blocks.reduce((total, part) => total + part.length, 0))
    let offset = 0
    for (const part of blocks) {
        archive.set(part, offset)
        offset += part.length
    }
    damage?.(archive)
    return gzipSync(archive)
}

/** A stream that keeps what is written to it. */
export function capture(): { stream: NodeJS.WritableStream; text: () => string } {
    let text = ''
    const stream = new Writable({
        write(chunk: Buffer, _encoding, done) {
            text += chunk.toString()
            done()
        },
    })
    return { stream, text: () => text }
}

/** Makes a file executable where the system has such a bit. */
export function makeExecutable(path: string): void {
    if (process.platform !== 'win32') chmodSync(path, 0o755)
}

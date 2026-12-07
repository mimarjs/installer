// The starter's Dockerfile installs with npm. An application made with pnpm, Yarn or Bun gets that package manager's
// lockfile and commands instead, with the package manager pinned to the version that made the application, so the image
// installs what the lockfile describes. A Dockerfile without the lines the starter writes is left as it is.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PackageManager } from './package-manager.ts'

/** What the Dockerfile runs with one package manager. */
export interface DockerCommands {
    /** The package manager as the Dockerfile's comment names it. */
    readonly name: string
    /** The line that puts the package manager into each stage's image, which has npm only. */
    readonly setup: string
    /** What its install reads besides package.json. */
    readonly files: string
    readonly install: string
    readonly build: string
    /** The install of the production dependencies only. */
    readonly production: string
    /** Lines .dockerignore gains, so that the package manager's own state on this machine stays out of the image. */
    readonly ignore: readonly string[]
}

/** The version a user agent such as `pnpm/11.22.0 npm/? node/v26.14.0 linux x64` names for `manager`; null when it names none. */
export function versionIn(userAgent: string | undefined, manager: PackageManager): string | null {
    const match = /^([a-z]+)\/(\d+\.\d+\.\d+\S*)/.exec(userAgent ?? '')
    return match !== null && match[1] === manager ? match[2]! : null
}

/** The version `<manager> --version` printed; null for anything else. */
export function versionFrom(output: string): string | null {
    const version = output.trim()
    return /^\d+\.\d+\.\d+\S*$/.test(version) ? version : null
}

/**
 * The commands for `manager` at `version` (null: its latest), reading the application at `root` for the files the
 * install needs: Yarn 2 and later is told by its .yarnrc.yml, which the installer writes for it. Null for npm, whose
 * commands the Dockerfile already has.
 */
export function dockerCommands(manager: PackageManager, version: string | null, root: string): DockerCommands | null {
    const at = version === null ? '' : `@${version}`
    switch (manager) {
        case 'npm':
            return null
        case 'pnpm':
            return {
                name: 'pnpm',
                setup: `RUN npm install --global pnpm${at}`,
                files: existsSync(join(root, 'pnpm-workspace.yaml')) ? 'pnpm-lock.yaml pnpm-workspace.yaml' : 'pnpm-lock.yaml',
                install: 'RUN pnpm install --frozen-lockfile',
                build: 'RUN pnpm run build',
                production: 'RUN pnpm install --frozen-lockfile --prod',
                ignore: [],
            }
        case 'yarn': {
            const modern = existsSync(join(root, '.yarnrc.yml')) || Number.parseInt(version ?? '', 10) >= 2
            // --force: an image may carry Yarn 1 already, whose command this replaces.
            return modern
                ? {
                      name: 'Yarn',
                      setup: `RUN npm install --global --force @yarnpkg/cli-dist${at}`,
                      files: 'yarn.lock .yarnrc.yml',
                      install: 'RUN yarn install --immutable',
                      build: 'RUN yarn run build',
                      production: 'RUN yarn workspaces focus --all --production',
                      ignore: ['.yarn/*', '!.yarn/patches', '!.yarn/plugins', '!.yarn/releases', '!.yarn/versions'],
                  }
                : {
                      name: 'Yarn',
                      setup: `RUN npm install --global --force yarn${at}`,
                      files: 'yarn.lock',
                      install: 'RUN yarn install --frozen-lockfile',
                      build: 'RUN yarn run build',
                      production: 'RUN yarn install --frozen-lockfile --production',
                      ignore: [],
                  }
        }
        case 'bun':
            return {
                name: 'Bun',
                // Bun's own image carries the binary for each version; the application still runs on Node.
                setup: `COPY --from=oven/bun:${version ?? 'latest'} /usr/local/bin/bun /usr/local/bin/bun`,
                files: existsSync(join(root, 'bun.lockb')) && !existsSync(join(root, 'bun.lock')) ? 'bun.lockb' : 'bun.lock',
                install: 'RUN bun install --frozen-lockfile',
                build: 'RUN bun run build',
                production: 'RUN bun install --frozen-lockfile --production',
                ignore: [],
            }
    }
}

const npm = {
    copy: 'COPY package.json package-lock.json ./',
    install: 'RUN npm ci',
    build: 'RUN npm run build',
    production: 'RUN npm ci --omit=dev',
    comment: 'installed with npm.',
}

/**
 * The starter's Dockerfile with `commands` in place of npm's: the package manager and its lockfile before each
 * install, then its install, build and production install. Null when the text does not have the starter's npm lines,
 * one of each install and two copies of the lockfile, so that a changed Dockerfile is never half rewritten.
 */
export function adaptDockerfile(text: string, commands: DockerCommands): string | null {
    const lines = text.split('\n')
    const count = (line: string) => lines.filter((candidate) => candidate === line).length
    if (count(npm.copy) !== 2 || count(npm.install) !== 1 || count(npm.build) !== 1 || count(npm.production) !== 1) return null
    return lines
        .flatMap((line) => {
            if (line === npm.copy) return [commands.setup, `COPY package.json ${commands.files} ./`]
            if (line === npm.install) return [commands.install]
            if (line === npm.build) return [commands.build]
            if (line === npm.production) return [commands.production]
            return [line.replace(npm.comment, `installed with ${commands.name}.`)]
        })
        .join('\n')
}

/**
 * Writes the commands of `manager` into the application's Dockerfile, and its ignores into .dockerignore. Answers
 * `none` when there is nothing to change (npm, or no Dockerfile), `adapted`, or `unexpected` when the Dockerfile was
 * left as it is because it does not have the starter's lines.
 */
export function adaptDocker(root: string, manager: PackageManager, version: string | null): 'none' | 'adapted' | 'unexpected' {
    const path = join(root, 'Dockerfile')
    const commands = dockerCommands(manager, version, root)
    if (commands === null || !existsSync(path)) return 'none'
    const adapted = adaptDockerfile(readFileSync(path, 'utf8'), commands)
    if (adapted === null) return 'unexpected'
    writeFileSync(path, adapted)
    const ignore = join(root, '.dockerignore')
    if (commands.ignore.length > 0 && existsSync(ignore)) {
        const text = readFileSync(ignore, 'utf8')
        writeFileSync(ignore, `${text.replace(/\n*$/, '\n')}${commands.ignore.join('\n')}\n`)
    }
    return 'adapted'
}

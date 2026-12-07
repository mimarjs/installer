// The Dockerfile of an application made with pnpm, Yarn or Bun: the starter's npm lines become that package manager's,
// pinned to the version that made the application, and a Dockerfile without the starter's lines is left alone. The CI
// workflow builds the image with each package manager.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { adaptDocker, adaptDockerfile, dockerCommands, versionFrom, versionIn } from '../src/dockerfile.ts'
import { dockerFiles, temporary } from './support.ts'

const dockerfile = dockerFiles.Dockerfile!

function application(extra: Record<string, string> = {}): string {
    const root = temporary()
    for (const [path, text] of Object.entries({ ...dockerFiles, ...extra })) writeFileSync(join(root, path), text)
    return root
}

describe('the Dockerfile for the package manager', () => {
    test('pnpm: installed at its version in both stages, with its lockfile and commands', () => {
        const root = application()
        assert.equal(adaptDocker(root, 'pnpm', '11.22.0'), 'adapted')
        assert.equal(
            readFileSync(join(root, 'Dockerfile'), 'utf8'),
            dockerfile
                .replace('installed with npm.', 'installed with pnpm.')
                .replace(
                    'WORKDIR /app\nCOPY package.json package-lock.json ./\nRUN npm ci\n',
                    'WORKDIR /app\nRUN npm install --global pnpm@11.22.0\nCOPY package.json pnpm-lock.yaml ./\nRUN pnpm install --frozen-lockfile\n',
                )
                .replace('RUN npm run build', 'RUN pnpm run build')
                .replace(
                    'COPY package.json package-lock.json ./\nRUN npm ci --omit=dev\n',
                    'RUN npm install --global pnpm@11.22.0\nCOPY package.json pnpm-lock.yaml ./\nRUN pnpm install --frozen-lockfile --prod\n',
                ),
        )
        assert.equal(readFileSync(join(root, '.dockerignore'), 'utf8'), dockerFiles['.dockerignore'])
        const workspace = application({ 'pnpm-workspace.yaml': 'onlyBuiltDependencies: []\n' })
        assert.equal(adaptDocker(workspace, 'pnpm', '11.22.0'), 'adapted')
        assert.match(readFileSync(join(workspace, 'Dockerfile'), 'utf8'), /^COPY package\.json pnpm-lock\.yaml pnpm-workspace\.yaml \.\/$/m)
    })

    test('Yarn 2 and later, which the installer gives a .yarnrc.yml, and Yarn 1', () => {
        const modern = application({ '.yarnrc.yml': 'nodeLinker: node-modules\n' })
        assert.equal(adaptDocker(modern, 'yarn', '4.19.0'), 'adapted')
        const text = readFileSync(join(modern, 'Dockerfile'), 'utf8')
        assert.equal(text.match(/^RUN npm install --global --force @yarnpkg\/cli-dist@4\.19\.0$/gm)?.length, 2)
        assert.equal(text.match(/^COPY package\.json yarn\.lock \.yarnrc\.yml \.\/$/gm)?.length, 2)
        assert.match(text, /^RUN yarn install --immutable$/m)
        assert.match(text, /^RUN yarn run build$/m)
        assert.match(text, /^RUN yarn workspaces focus --all --production$/m)
        assert.match(text, /installed with Yarn\.$/m)
        assert.ok(
            readFileSync(join(modern, '.dockerignore'), 'utf8').endsWith(
                '!storage/**/.gitignore\n.yarn/*\n!.yarn/patches\n!.yarn/plugins\n!.yarn/releases\n!.yarn/versions\n',
            ),
        )

        const classic = application()
        assert.equal(adaptDocker(classic, 'yarn', '1.22.22'), 'adapted')
        const old = readFileSync(join(classic, 'Dockerfile'), 'utf8')
        assert.match(old, /^RUN npm install --global --force yarn@1\.22\.22$/m)
        assert.match(old, /^COPY package\.json yarn\.lock \.\/$/m)
        assert.match(old, /^RUN yarn install --frozen-lockfile$/m)
        assert.match(old, /^RUN yarn install --frozen-lockfile --production$/m)
        assert.equal(readFileSync(join(classic, '.dockerignore'), 'utf8'), dockerFiles['.dockerignore'])
    })

    test("Bun: its binary from Bun's image, with its lockfile and commands; the application still runs on Node", () => {
        const root = application()
        assert.equal(adaptDocker(root, 'bun', '1.3.4'), 'adapted')
        const text = readFileSync(join(root, 'Dockerfile'), 'utf8')
        assert.equal(text.match(/^COPY --from=oven\/bun:1\.3\.4 \/usr\/local\/bin\/bun \/usr\/local\/bin\/bun$/gm)?.length, 2)
        assert.equal(text.match(/^COPY package\.json bun\.lock \.\/$/gm)?.length, 2)
        assert.match(text, /^RUN bun install --frozen-lockfile$/m)
        assert.match(text, /^RUN bun run build$/m)
        assert.match(text, /^RUN bun install --frozen-lockfile --production$/m)
        assert.match(text, /^CMD \["node", "main\.ts"\]$/m)
        assert.doesNotMatch(text, /npm ci/)
    })

    test('an unknown version installs the latest; npm and a missing Dockerfile change nothing', () => {
        assert.match(adaptDockerfile(dockerfile, dockerCommands('pnpm', null, temporary())!)!, /^RUN npm install --global pnpm$/m)
        assert.match(adaptDockerfile(dockerfile, dockerCommands('bun', null, temporary())!)!, /^COPY --from=oven\/bun:latest /m)
        assert.equal(dockerCommands('npm', '11.0.0', temporary()), null)
        const root = application()
        assert.equal(adaptDocker(root, 'npm', '11.0.0'), 'none')
        assert.equal(readFileSync(join(root, 'Dockerfile'), 'utf8'), dockerfile)
        assert.equal(adaptDocker(temporary(), 'pnpm', '11.22.0'), 'none')
    })

    test('a Dockerfile without the starter npm lines is left as it is', () => {
        const changed = dockerfile.replace('RUN npm ci --omit=dev', 'RUN npm ci --omit=dev --ignore-scripts')
        const root = application({ Dockerfile: changed })
        assert.equal(adaptDocker(root, 'pnpm', '11.22.0'), 'unexpected')
        assert.equal(readFileSync(join(root, 'Dockerfile'), 'utf8'), changed)
        assert.equal(adaptDockerfile(`${dockerfile}COPY package.json package-lock.json ./\n`, dockerCommands('pnpm', null, root)!), null)
    })

    test('the version comes from the user agent of the same package manager, or from --version', () => {
        assert.equal(versionIn('pnpm/11.22.0 npm/? node/v26.14.0 linux x64', 'pnpm'), '11.22.0')
        assert.equal(versionIn('yarn/4.19.0 npm/? node/v26.14.0 linux x64', 'yarn'), '4.19.0')
        assert.equal(versionIn('bun/1.3.4 npm/? node/v24.3.0 linux x64', 'bun'), '1.3.4')
        assert.equal(versionIn('npm/11.21.3 node/v26.14.0 linux x64', 'pnpm'), null)
        assert.equal(versionIn(undefined, 'pnpm'), null)
        assert.equal(versionFrom('11.22.0\n'), '11.22.0')
        assert.equal(versionFrom('1.3.4-canary.1\n'), '1.3.4-canary.1')
        assert.equal(versionFrom('pnpm is not on the PATH.\n'), null)
        assert.equal(versionFrom(''), null)
    })
})

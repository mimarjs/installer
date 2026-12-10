// The installer from start to end, on real archives and real Git, with the package manager and the migrations
// recorded instead of run (the CI workflow runs them for real with each package manager).
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { type Environment, main } from '../src/main.ts'
import { type Runner, run } from '../src/package-manager.ts'
import { defaults, type Prompter } from '../src/prompt.ts'
import { archiveOf, capture, dockerFiles, git, starterFiles, temporary } from './support.ts'

// Git commits need a name; a CI machine has none configured.
Object.assign(process.env, {
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
})

const archive = archiveOf(starterFiles)
/** A kit: the starter with its options' manifest and marked lines. */
const kitArchive = archiveOf({
    ...starterFiles,
    'create-mimar.json': JSON.stringify({ options: { teams: ['app/models/team.ts'], 'two-factor': [], 'social-login': [] } }),
    'app/models/team.ts': 'export class Team {}\n',
    'routes/web.ts': [
        "import * as dashboard from 'app/http/handlers/dashboard'",
        "import * as teams from 'app/http/handlers/teams' // @teams",
        "import * as social from 'app/http/handlers/auth/social' // @social-login",
        '',
    ].join('\n'),
})
let server: Server
let hosts: Environment['hosts']
let released = true

before(async () => {
    const bytes = readFileSync(archive)
    const kitBytes = readFileSync(kitArchive)
    // The base application and each kit, as GitHub serves their releases and archives.
    const repository = 'mimarjs/(?:mimar|(?:react|vue|svelte)-starter-kit)'
    server = createServer((request, response) => {
        const latest = new RegExp(`^/(${repository})/releases/latest$`).exec(request.url ?? '')?.[1]
        if (latest !== undefined) {
            response.writeHead(302, { location: released ? `/${latest}/releases/tag/v0.0.1` : `/${latest}/releases` }).end()
        } else if (new RegExp(`^/${repository}/tar\\.gz/`).test(request.url ?? '')) {
            response.writeHead(200).end(request.url?.includes('-starter-kit/') ? kitBytes : bytes)
        } else response.writeHead(404).end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    hosts = { github: base, codeload: base }
})

after(() => server.close())

interface Session {
    readonly code: number
    readonly out: string
    readonly err: string
    /** The package manager and Node commands, with `node` for Node's own path. */
    readonly calls: string[]
}

async function create(
    argv: string,
    cwd: string,
    options: { answer?: (command: string) => number; output?: (command: string) => string; env?: Partial<Environment> } = {},
): Promise<Session> {
    const stdout = capture()
    const stderr = capture()
    const calls: string[] = []
    const runner: Runner = async (command, args, runOptions) => {
        if (command === 'git') return run(command, args, runOptions)
        const line = [command === process.execPath ? 'node' : command, ...args].join(' ')
        calls.push(line)
        const output = options.output?.(line) ?? (line.includes('migrate') ? 'Could not reach the server.\n' : '')
        return { code: options.answer?.(line) ?? 0, output }
    }
    const code = await main(argv === '' ? [] : argv.split(' '), {
        cwd,
        stdout: stdout.stream,
        stderr: stderr.stream,
        interactive: false,
        prompter: defaults,
        run: runner,
        hosts,
        userAgent: undefined,
        ...options.env,
    })
    return { code, out: stdout.text(), err: stderr.text(), calls }
}

describe('create-mimar', () => {
    test('from the latest release: files, .env, install, migrations, a first commit and the next steps', async () => {
        const cwd = temporary()
        const session = await create('shop --no-interaction', cwd)
        assert.equal(session.code, 0, session.err)
        const root = join(cwd, 'shop')
        assert.deepEqual(session.calls, ['npm install', 'node main.ts migrate --no-interaction'])
        assert.match(readFileSync(join(root, '.env'), 'utf8'), /^APP_NAME=Shop\nAPP_KEY=base64:[A-Za-z0-9+/]{43}=\n/)
        assert.match(readFileSync(join(root, '.env.example'), 'utf8'), /^APP_NAME=Shop\nAPP_KEY=\n/)
        assert.equal(readFileSync(join(root, '.gitignore'), 'utf8'), '/node_modules\n/.env\n')
        assert.equal(existsSync(join(root, '.github')), false)
        assert.equal(git(root, 'log', '--format=%s').trim(), 'Create the application')
        const tracked = git(root, 'ls-files').split('\n')
        assert.ok(tracked.includes('package.json') && tracked.includes('.env.example') && !tracked.includes('.env'))
        assert.equal(
            session.out,
            [
                '',
                'Creating a Mimar application in shop',
                '',
                '› Downloading mimarjs/mimar v0.0.1',
                '› Writing .env with a new APP_KEY',
                '› Installing the dependencies with npm',
                '› Running the migrations',
                '› Making a Git repository',
                '',
                'Done. Your application is in shop. Next:',
                '',
                '  cd shop',
                '  npm run dev',
                '',
                'Then open http://localhost:8000. npx mimar docs lists the guides for this version.',
                'For an API with bearer tokens beside the pages: npx mimar install:api',
                '',
            ].join('\n'),
        )
    })

    test('--starter picks the base application or a starter kit, each from its own repository', async () => {
        const cwd = temporary()
        const base = await create('shop --starter none --no-git --no-install', cwd)
        assert.equal(base.code, 0, base.err)
        assert.ok(base.out.includes('› Downloading mimarjs/mimar v0.0.1\n'))
        const react = await create('shop2 --starter react --no-git --no-install', cwd)
        assert.equal(react.code, 0, react.err)
        assert.ok(react.out.includes('› Downloading mimarjs/react-starter-kit v0.0.1\n'))
        const dev = await create('shop3 --starter react --dev --no-git --no-install', cwd)
        assert.ok(dev.out.includes('› Downloading mimarjs/react-starter-kit, main branch\n'))
        const vue = await create('shop4 --starter vue --no-git --no-install', cwd)
        assert.equal(vue.code, 0, vue.err)
        assert.ok(vue.out.includes('› Downloading mimarjs/vue-starter-kit v0.0.1\n'))
        const svelte = await create('shop5 --starter svelte --no-git --no-install', cwd)
        assert.equal(svelte.code, 0, svelte.err)
        assert.ok(svelte.out.includes('› Downloading mimarjs/svelte-starter-kit v0.0.1\n'))
    })

    test("a kit's options: chosen by flags or answers, the rest removed; none without a terminal; none on the base application", async () => {
        const cwd = temporary()
        const chosen = await create('shop --starter react --teams --social --no-git --no-install', cwd)
        assert.equal(chosen.code, 0, chosen.err)
        assert.ok(chosen.out.includes('› Keeping teams and social login; leaving out two-factor authentication\n'), chosen.out)
        assert.equal(
            readFileSync(join(cwd, 'shop', 'routes/web.ts'), 'utf8'),
            [
                "import * as dashboard from 'app/http/handlers/dashboard'",
                "import * as teams from 'app/http/handlers/teams'",
                "import * as social from 'app/http/handlers/auth/social'",
                '',
            ].join('\n'),
        )
        assert.ok(existsSync(join(cwd, 'shop', 'app/models/team.ts')))
        assert.equal(existsSync(join(cwd, 'shop', 'create-mimar.json')), false)

        const plain = await create('plain --starter vue --no-interaction --no-git --no-install', cwd)
        assert.ok(plain.out.includes('› Leaving out teams, two-factor authentication and social login\n'), plain.out)
        assert.equal(
            readFileSync(join(cwd, 'plain', 'routes/web.ts'), 'utf8'),
            "import * as dashboard from 'app/http/handlers/dashboard'\n",
        )
        assert.equal(existsSync(join(cwd, 'plain', 'app/models/team.ts')), false)

        const asked: string[] = []
        const prompter: Prompter = {
            ...defaults,
            confirm: async (question) => (asked.push(question), question.includes('two-factor')),
        }
        const answered = await create('answered --starter svelte --teams --no-git --no-install --db sqlite', cwd, {
            env: { interactive: true, prompter },
        })
        assert.equal(answered.code, 0, answered.err)
        assert.deepEqual(asked, [
            'Add two-factor authentication with an authenticator app?',
            'Add social login (GitHub, Google, Microsoft and others)?',
        ])
        assert.ok(answered.out.includes('› Keeping teams and two-factor authentication; leaving out social login\n'), answered.out)

        const base = await create('base --teams --two-factor --no-git --no-install', cwd)
        assert.deepEqual(
            [base.code, base.err],
            [1, 'Error: --teams and --two-factor need a starter kit: add --starter react, vue or svelte.\n'],
        )
        assert.equal(existsSync(join(cwd, 'base')), false)
    })

    test('the package manager that ran it installs; a database server is set up but migrated only when asked', async () => {
        const cwd = temporary()
        const pnpm = { env: { userAgent: 'pnpm/11.22.0 npm/? node/v26.14.0 linux x64' } }
        const session = await create(`shop --db pgsql --no-git --from ${archive}`, cwd, pnpm)
        assert.equal(session.code, 0, session.err)
        assert.deepEqual(session.calls, ['pnpm install'])
        assert.ok(readFileSync(join(cwd, 'shop', '.env'), 'utf8').includes('DATABASE_URL=postgres://postgres@127.0.0.1:5432/shop\n'))
        assert.ok(session.out.includes(`› Unpacking ${archive}\n› Writing .env with a new APP_KEY and a PostgreSQL connection\n`))
        assert.ok(session.out.includes('  cd shop\n\nCreate the database shop, then:\n\n  pnpm mimar migrate\n  pnpm dev\n'))
        assert.equal(existsSync(join(cwd, 'shop', '.git')), false)

        const migrated = await create('shop2 --db mysql --no-git --migrate --dev', cwd, {
            ...pnpm,
            answer: (line) => (line.includes('migrate') ? 1 : 0),
        })
        assert.deepEqual(migrated.calls, ['pnpm install', 'node main.ts migrate --no-interaction'])
        assert.ok(migrated.out.includes('› Downloading mimarjs/mimar, main branch\n'))
        assert.ok(migrated.out.includes('! The migrations did not run:\n    Could not reach the server.\n'))
        assert.ok(migrated.out.includes('Create the database shop2, then:\n\n  pnpm mimar migrate\n'))
        assert.equal(migrated.code, 0)
    })

    test('a failed install or a missing package manager leaves the application and says what to run', async () => {
        const cwd = temporary()
        const failed = await create('shop --no-git --pm yarn', cwd, { answer: (line) => (line === 'yarn install' ? 1 : 0) })
        assert.equal(failed.code, 1)
        assert.ok(failed.out.includes('! yarn install failed (exit code 1); its output is above.'))
        assert.ok(failed.out.includes('  cd shop\n  yarn install\n  yarn mimar migrate\n  yarn dev\n'))
        assert.ok(existsSync(join(cwd, 'shop', '.env')))
        const missing = await create('shop2 --no-git --pm bun', cwd, { answer: (line) => (line === 'bun install' ? 127 : 0) })
        assert.ok(missing.out.includes('! bun is not installed, so the dependencies are not either.'))
        const skipped = await create('shop3 --no-git --no-install', cwd)
        assert.equal(skipped.code, 0)
        assert.deepEqual(skipped.calls, [])
        assert.ok(skipped.out.includes('  cd shop3\n  npm install\n  npx mimar migrate\n  npm run dev\n'))
    })

    test('the Dockerfile installs with the package manager that made the application, at its version', async () => {
        const cwd = temporary()
        const docker = archiveOf({ ...starterFiles, ...dockerFiles })
        const pnpm = await create(`shop --no-git --from ${docker}`, cwd, {
            env: { userAgent: 'pnpm/11.22.0 npm/? node/v26.14.0 linux x64' },
        })
        assert.equal(pnpm.code, 0, pnpm.err)
        assert.deepEqual(pnpm.calls, ['pnpm install', 'node main.ts migrate --no-interaction'])
        assert.ok(
            pnpm.out.includes("› Installing the dependencies with pnpm\n› Writing the Dockerfile's install commands for pnpm 11.22.0\n"),
        )
        const dockerfile = readFileSync(join(cwd, 'shop', 'Dockerfile'), 'utf8')
        assert.equal(dockerfile.match(/^RUN npm install --global pnpm@11\.22\.0$/gm)?.length, 2)
        assert.doesNotMatch(dockerfile, /npm ci|package-lock/)

        // Yarn named with --pm: its version from `yarn --version`, and .yarnrc.yml, written for Yarn 2 and later, copied
        const yarn = await create(`shop2 --no-git --pm yarn --from ${docker}`, cwd, {
            output: (line) => (line === 'yarn --version' ? '4.19.0\n' : ''),
        })
        assert.equal(yarn.code, 0, yarn.err)
        assert.deepEqual(yarn.calls, [
            'yarn --version',
            'yarn install --no-immutable',
            'yarn --version',
            'node main.ts migrate --no-interaction',
        ])
        assert.ok(yarn.out.includes("› Writing the Dockerfile's install commands for yarn 4.19.0\n"))
        assert.match(readFileSync(join(cwd, 'shop2', 'Dockerfile'), 'utf8'), /^COPY package\.json yarn\.lock \.yarnrc\.yml \.\/$/m)
        assert.match(readFileSync(join(cwd, 'shop2', '.dockerignore'), 'utf8'), /^\.yarn\/\*$/m)

        const npm = await create(`shop3 --no-git --from ${docker}`, cwd)
        assert.deepEqual(npm.calls, ['npm install', 'node main.ts migrate --no-interaction'])
        assert.equal(readFileSync(join(cwd, 'shop3', 'Dockerfile'), 'utf8'), dockerFiles.Dockerfile)

        const changed = archiveOf({ ...starterFiles, ...dockerFiles, Dockerfile: 'FROM node:26-slim\nRUN npm ci\n' })
        const kept = await create(`shop4 --no-git --pm bun --from ${changed}`, cwd)
        assert.equal(kept.code, 0, kept.err)
        assert.ok(
            kept.out.includes(
                "! The Dockerfile is not the starter's, so it still installs with npm: change its install and build commands to bun's.\n",
            ),
        )
        assert.equal(readFileSync(join(cwd, 'shop4', 'Dockerfile'), 'utf8'), 'FROM node:26-slim\nRUN npm ci\n')
    })

    test('the answers to its questions, when a person is there to give them', async () => {
        const cwd = temporary()
        const asked: string[] = []
        const prompter: Prompter = {
            text: async (question) => (asked.push(question), 'answered'),
            select: async (question, choices) => (
                asked.push(`${question} ${choices.map((choice) => choice.value).join('/')}`),
                (question.includes('starter') ? 'react' : 'mariadb') as never
            ),
            confirm: async (question) => (asked.push(question), true),
        }
        const session = await create('--no-git', cwd, { env: { interactive: true, prompter } })
        assert.equal(session.code, 0, session.err)
        assert.deepEqual(asked, [
            'Where should the application go?',
            'Which starter kit? none/react/vue/svelte',
            'Add teams (a personal team for each user, members, invitations)?',
            'Add two-factor authentication with an authenticator app?',
            'Add social login (GitHub, Google, Microsoft and others)?',
            'Which database will the application use? sqlite/pgsql/mysql/mariadb',
            'Run the migrations now? The database answered must exist on the server.',
        ])
        assert.ok(session.out.includes('› Downloading mimarjs/react-starter-kit v0.0.1\n'))
        assert.ok(readFileSync(join(cwd, 'answered', '.env'), 'utf8').includes('DATABASE_URL=mariadb://root@127.0.0.1:3306/answered\n'))
        assert.deepEqual(session.calls, ['npm install', 'node main.ts migrate --no-interaction'])
        const quiet = await create('--no-interaction shop', cwd, { env: { interactive: true, prompter } })
        assert.equal(quiet.code, 0)
        assert.equal(asked.length, 7, '--no-interaction asks nothing')
        assert.ok(quiet.out.includes('› Downloading mimarjs/mimar v0.0.1\n'), 'and starts from the base application')
    })

    test('it refuses a folder with files, a file, a bad name, no name, and a starter without a release', async () => {
        const cwd = temporary()
        mkdirSync(join(cwd, 'full'))
        writeFileSync(join(cwd, 'full', 'notes.txt'), '')
        writeFileSync(join(cwd, 'file'), '')
        mkdirSync(join(cwd, 'empty', '.git'), { recursive: true })
        const refusal = async (argv: string, message: string) => {
            const session = await create(argv, cwd)
            assert.equal(session.code, 1)
            assert.equal(session.err, `Error: ${message}\n`)
        }
        await refusal('full', 'full is not empty (it holds notes.txt). Choose a new folder.')
        await refusal('file', 'file is a file, not a folder.')
        await refusal(
            '_shop',
            '"_shop" cannot name the application: use letters, digits, dashes, dots and underscores, starting with a letter or a digit.',
        )
        await refusal('', 'Name a folder for the application: npx create-mimar@latest my-app')
        released = false
        try {
            await refusal('later', 'mimarjs/mimar has no release yet. Pass --dev to start from its main branch.')
        } finally {
            released = true
        }
        assert.equal(existsSync(join(cwd, 'later')), false)
        assert.equal((await create('empty --no-git', cwd)).code, 0, 'a folder that holds only .git counts as empty')
    })

    test('inside a Git repository the application gets no repository of its own', async () => {
        const cwd = temporary()
        git(cwd, 'init', '--quiet')
        const session = await create('shop', cwd)
        assert.ok(session.out.includes('! The folder is inside a Git repository already, so it was not made a repository of its own.'))
        assert.equal(existsSync(join(cwd, 'shop', '.git')), false)
    })

    test('--help, --version and a wrong flag', async () => {
        const cwd = temporary()
        const helped = await create('--help', cwd)
        assert.equal(helped.code, 0)
        assert.ok(helped.out.startsWith('Create a new Mimar application.\n\nUsage: npx create-mimar@latest [folder]'))
        const version = await create('--version', cwd)
        assert.equal(
            version.out,
            `create-mimar ${(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version}\n`,
        )
        const wrong = await create('--db oracle', cwd)
        assert.deepEqual([wrong.code, wrong.err], [2, '--db takes sqlite, pgsql, mysql, mariadb, not "oracle".\n'])
    })
})

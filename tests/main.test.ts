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
import { archiveOf, capture, git, starterFiles, temporary } from './support.ts'

// Git commits need a name; a CI machine has none configured.
Object.assign(process.env, {
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
})

const archive = archiveOf(starterFiles)
let server: Server
let hosts: Environment['hosts']
let released = true

before(async () => {
    const bytes = readFileSync(archive)
    server = createServer((request, response) => {
        if (request.url === '/mimarjs/mimar/releases/latest') {
            response.writeHead(302, { location: released ? '/mimarjs/mimar/releases/tag/v0.0.1' : '/mimarjs/mimar/releases' }).end()
        } else if (request.url?.startsWith('/mimarjs/mimar/tar.gz/')) response.writeHead(200).end(bytes)
        else response.writeHead(404).end()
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
    options: { answer?: (command: string) => number; env?: Partial<Environment> } = {},
): Promise<Session> {
    const stdout = capture()
    const stderr = capture()
    const calls: string[] = []
    const runner: Runner = async (command, args, runOptions) => {
        if (command === 'git') return run(command, args, runOptions)
        const line = [command === process.execPath ? 'node' : command, ...args].join(' ')
        calls.push(line)
        return { code: options.answer?.(line) ?? 0, output: line.includes('migrate') ? 'Could not reach the server.\n' : '' }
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

    test('the answers to its questions, when a person is there to give them', async () => {
        const cwd = temporary()
        const asked: string[] = []
        const prompter: Prompter = {
            text: async (question) => (asked.push(question), 'answered'),
            select: async (question, choices) => (
                asked.push(`${question} ${choices.map((choice) => choice.value).join('/')}`), 'mariadb' as never
            ),
            confirm: async (question) => (asked.push(question), true),
        }
        const session = await create('--no-git', cwd, { env: { interactive: true, prompter } })
        assert.equal(session.code, 0, session.err)
        assert.deepEqual(asked, [
            'Where should the application go?',
            'Which database will the application use? sqlite/pgsql/mysql/mariadb',
            'Run the migrations now? The database answered must exist on the server.',
        ])
        assert.ok(readFileSync(join(cwd, 'answered', '.env'), 'utf8').includes('DATABASE_URL=mariadb://root@127.0.0.1:3306/answered\n'))
        assert.deepEqual(session.calls, ['npm install', 'node main.ts migrate --no-interaction'])
        const quiet = await create('--no-interaction shop', cwd, { env: { interactive: true, prompter } })
        assert.equal(quiet.code, 0)
        assert.equal(asked.length, 3, '--no-interaction asks nothing')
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

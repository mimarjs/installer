// The command line and the package managers.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { parseOptions, UsageError } from '../src/options.ts'
import { detect, onWindowsPath, prepareYarn, type Runner, run, runBinary, runScript } from '../src/package-manager.ts'
import { temporary } from './support.ts'

describe('flags', () => {
    test('defaults, and every flag', () => {
        assert.deepEqual(parseOptions([]), {
            folder: undefined,
            starter: undefined,
            kitOptions: new Set(),
            database: undefined,
            packageManager: undefined,
            git: true,
            install: true,
            migrate: undefined,
            interaction: true,
            dev: false,
            from: undefined,
            mimar: undefined,
            help: false,
            version: false,
        })
        const options = parseOptions(
            'shop --starter react --db postgres --pm pnpm --no-git --no-install --no-migrate -n --from a.tar.gz --mimar 0.0.2'.split(' '),
        )
        assert.equal(options.folder, 'shop')
        assert.equal(options.starter, 'react')
        assert.equal(parseOptions(['--starter', 'none']).starter, 'none')
        assert.equal(options.database, 'pgsql')
        assert.equal(options.packageManager, 'pnpm')
        assert.deepEqual([options.git, options.install, options.migrate, options.interaction], [false, false, false, false])
        assert.deepEqual([options.from, options.mimar], ['a.tar.gz', '0.0.2'])
        assert.equal(parseOptions(['--migrate', '--dev']).migrate, true)
        assert.equal(parseOptions(['--db=MySQL']).database, 'mysql')
        assert.deepEqual(
            parseOptions('--starter vue --teams --two-factor --social'.split(' ')).kitOptions,
            new Set(['teams', 'two-factor', 'social-login']),
        )
        assert.deepEqual(parseOptions(['--social']).kitOptions, new Set(['social-login']))
    })

    test('a wrong flag or value says what is allowed', () => {
        const refuse = (argv: string, message: string | RegExp) =>
            assert.throws(
                () => parseOptions(argv.split(' ')),
                (error) =>
                    error instanceof UsageError && (typeof message === 'string' ? error.message === message : message.test(error.message)),
            )
        refuse('--db oracle', '--db takes sqlite, pgsql, mysql, mariadb, not "oracle".')
        refuse('--pm deno', '--pm takes npm, pnpm, yarn, bun, not "deno".')
        refuse('--starter angular', '--starter takes none, react, vue, svelte, not "angular".')
        refuse('one two', 'Give one folder, not 2: one two.')
        refuse('--migrate --no-migrate', 'Pass --migrate or --no-migrate, not both.')
        refuse('--dev --from a.tar.gz', 'Pass --dev or --from, not both.')
        refuse('--force', /^Unknown option '--force'\. Run create-mimar --help for the flags\.$/)
    })
})

describe('package managers', () => {
    test('the one that ran the installer is in its user agent', () => {
        assert.equal(detect('pnpm/11.22.0 npm/? node/v26.14.0 darwin arm64'), 'pnpm')
        assert.equal(detect('yarn/4.19.0 npm/? node/v26.14.0 linux x64'), 'yarn')
        assert.equal(detect('bun/1.4.5 npm/? node/v24.3.0 linux x64'), 'bun')
        assert.equal(detect('npm/11.21.3 node/v26.14.0 win32 x64 workspaces/false'), 'npm')
        assert.equal(detect(undefined), 'npm')
        assert.equal(detect('deno/2.0'), 'npm')
    })

    test('scripts and binaries as each is typed', () => {
        assert.deepEqual(
            (['npm', 'pnpm', 'yarn', 'bun'] as const).map((manager) => [runScript(manager, 'dev'), runBinary(manager, 'mimar')]),
            [
                ['npm run dev', 'npx mimar'],
                ['pnpm dev', 'pnpm mimar'],
                ['yarn dev', 'yarn mimar'],
                ['bun run dev', 'bunx mimar'],
            ],
        )
    })

    test('Yarn 2 and later get node_modules, a lockfile and the ignore lines Yarn recommends; Yarn 1 gets nothing', async () => {
        const yarn =
            (version: string): Runner =>
            async () => ({ code: 0, output: `${version}\n` })
        const modern = temporary()
        writeFileSync(join(modern, '.gitignore'), '/node_modules\n')
        assert.deepEqual(await prepareYarn(modern, yarn('4.19.0')), ['--no-immutable'])
        assert.equal(readFileSync(join(modern, '.yarnrc.yml'), 'utf8'), 'nodeLinker: node-modules\n')
        assert.equal(readFileSync(join(modern, 'yarn.lock'), 'utf8'), '')
        assert.match(readFileSync(join(modern, '.gitignore'), 'utf8'), /^\/node_modules\n\n\.yarn\/\*\n!\.yarn\/patches\n/)
        const classic = temporary()
        assert.deepEqual(await prepareYarn(classic, yarn('1.22.22')), [])
        assert.deepEqual(
            ['.yarnrc.yml', 'yarn.lock'].map((name) => {
                try {
                    return readFileSync(join(classic, name), 'utf8')
                } catch {
                    return null
                }
            }),
            [null, null],
        )
    })

    test('run gives the exit code, the output when quiet, and 127 for a command that is not there', async () => {
        const cwd = temporary()
        assert.deepEqual(await run(process.execPath, ['-e', 'console.log("hi"); process.exit(3)'], { cwd, quiet: true }), {
            code: 3,
            output: 'hi\n',
        })
        assert.equal((await run('no-such-command-anywhere', ['--version'], { cwd, quiet: true })).code, 127)
        assert.equal((await run('git', ['--version'], { cwd, quiet: true })).code, 0)
    })

    test('on Windows a command is found on the PATH with one of the PATHEXT extensions', () => {
        // Windows matches names whatever their case; the file is named as PATHEXT spells it, for the tests on Linux.
        const bin = temporary()
        writeFileSync(join(bin, 'yarn.CMD'), '')
        const env = { PATH: `C:\\nowhere;${bin}`, PATHEXT: '.EXE;.CMD' }
        assert.equal(onWindowsPath('yarn', env), true)
        assert.equal(onWindowsPath('yarn.CMD', env), true)
        assert.equal(onWindowsPath('pnpm', env), false)
        assert.equal(onWindowsPath(join(bin, 'yarn'), env), true)
        assert.equal(onWindowsPath(join(bin, 'bun'), env), false)
    })
})

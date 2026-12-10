// A kit's options: the marked lines kept or removed in each comment syntax, @else blocks, the blank lines left behind,
// a kit's mistakes reported with the file and line, and whole files removed by the manifest.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { applyKitOptions, applyMarkers, KitOptionsError, manifestName } from '../src/kit-options.ts'
import { temporary } from './support.ts'

const only = (...names: string[]) => new Set(names)
const lines = (...items: string[]) => items.join('\n')

describe('marked lines', () => {
    const routes = lines(
        "import * as dashboard from 'app/http/handlers/dashboard'",
        "import * as teams from 'app/http/handlers/teams' // @teams",
        '',
        'export default (route: Router) => {',
        "    route.get('/dashboard', dashboard.show)",
        '    // @teams',
        '',
        "    route.get('/settings/teams', teams.index)",
        "    route.post('/settings/teams', teams.store)",
        '    // @end',
        '}',
        '',
    )

    test('a chosen option keeps its lines and loses its markers', () => {
        assert.equal(
            applyMarkers(routes, only('teams'), 'routes/web.ts'),
            lines(
                "import * as dashboard from 'app/http/handlers/dashboard'",
                "import * as teams from 'app/http/handlers/teams'",
                '',
                'export default (route: Router) => {',
                "    route.get('/dashboard', dashboard.show)",
                '',
                "    route.get('/settings/teams', teams.index)",
                "    route.post('/settings/teams', teams.store)",
                '}',
                '',
            ),
        )
    })

    test('an option left out loses its lines, and no blank line dangles', () => {
        assert.equal(
            applyMarkers(routes, only(), 'routes/web.ts'),
            lines(
                "import * as dashboard from 'app/http/handlers/dashboard'",
                '',
                'export default (route: Router) => {',
                "    route.get('/dashboard', dashboard.show)",
                '}',
                '',
            ),
        )
    })

    test('an @else block is commented out in the kit, and kept uncommented without the option', () => {
        const model = lines(
            '    email: column.string(),',
            '    // @social-login',
            '    password: column.password().nullable(),',
            '    // @else',
            '    // password: column.password(),',
            '    // @end',
            '    rememberToken: column.string().nullable().hidden(),',
        )
        assert.equal(
            applyMarkers(model, only('social-login'), 'app/models/user.ts'),
            lines(
                '    email: column.string(),',
                '    password: column.password().nullable(),',
                '    rememberToken: column.string().nullable().hidden(),',
            ),
        )
        assert.equal(
            applyMarkers(model, only(), 'app/models/user.ts'),
            lines(
                '    email: column.string(),',
                '    password: column.password(),',
                '    rememberToken: column.string().nullable().hidden(),',
            ),
        )
        const env = lines('# @social-login', 'GITHUB_CLIENT_ID=', '# @else', '#SOCIAL=off', '# @end', 'MAIL_MAILER=log')
        assert.equal(applyMarkers(env, only(), '.env.example'), lines('SOCIAL=off', 'MAIL_MAILER=log'))
    })

    test('an @else block can be one comment around its lines, for markup', () => {
        const jsx = lines(
            '        <>',
            '            {/* @social-login */}',
            '            {auth.hasPassword && (',
            '                <TextField label="Password" name="password" />',
            '            )}',
            '            {/* @else */}',
            '            {/*',
            '            <TextField label="Password" name="password" />',
            '            */}',
            '            {/* @end */}',
            '        </>',
        )
        assert.equal(
            applyMarkers(jsx, only('social-login'), 'Profile.tsx'),
            lines(
                '        <>',
                '            {auth.hasPassword && (',
                '                <TextField label="Password" name="password" />',
                '            )}',
                '        </>',
            ),
        )
        assert.equal(
            applyMarkers(jsx, only(), 'Profile.tsx'),
            lines('        <>', '            <TextField label="Password" name="password" />', '        </>'),
        )
        const vue = lines(
            '<!-- @teams -->',
            '<TeamSwitcher />',
            '<!-- @else -->',
            '<!--',
            '<span>{{ name }}</span>',
            '-->',
            '<!-- @end -->',
        )
        assert.equal(applyMarkers(vue, only(), 'AppLayout.vue'), '<span>{{ name }}</span>')
        assert.equal(applyMarkers(vue, only('teams'), 'AppLayout.vue'), '<TeamSwitcher />')
        assert.throws(
            () => applyMarkers(lines('// @teams', 'a', '// @else', '/*', 'b', '// @end'), only(), 'x.ts'),
            /x\.ts:6: @end inside a comment, before its \*\//,
        )
    })

    test('JSX, HTML and Markdown comments mark lines as well', () => {
        const page = lines(
            '        <nav>',
            '            <Link href="/dashboard">Dashboard</Link>',
            '            {/* @teams */}',
            '            <TeamSwitcher />',
            '            {/* @end */}',
            '        </nav>',
        )
        assert.equal(
            applyMarkers(page, only(), 'resources/js/layouts/app-layout.tsx'),
            lines('        <nav>', '            <Link href="/dashboard">Dashboard</Link>', '        </nav>'),
        )
        const vue = lines('<template>', '    <!-- @two-factor -->', '    <TwoFactorLink />', '    <!-- @end -->', '</template>')
        assert.equal(applyMarkers(vue, only('two-factor'), 'Settings.vue'), lines('<template>', '    <TwoFactorLink />', '</template>'))
    })

    test('regions nest: an inner option counts only inside an outer one that is kept', () => {
        const text = lines('a', '// @teams', 'b', '// @two-factor', 'c', '// @end', 'd', '// @end', 'e')
        assert.equal(applyMarkers(text, only('teams'), 'x.ts'), lines('a', 'b', 'd', 'e'))
        assert.equal(applyMarkers(text, only('two-factor'), 'x.ts'), lines('a', 'e'))
        assert.equal(applyMarkers(text, only('teams', 'two-factor'), 'x.ts'), lines('a', 'b', 'c', 'd', 'e'))
    })

    test('a file without markers, and markers of unknown names, are left alone', () => {
        assert.equal(applyMarkers('const a = 1\n', only(), 'a.ts'), null)
        assert.equal(applyMarkers('// @ts-expect-error: the reason\nconst a: string = 1\n', only(), 'a.ts'), null)
        assert.equal(applyMarkers('@media (width > 40rem) {}\n', only(), 'app.css'), null)
    })

    test("a kit's mistake names the file and the line", () => {
        const refused = (text: string, message: string) =>
            assert.throws(
                () => applyMarkers(text, only(), 'routes/web.ts'),
                (error: unknown) => {
                    assert.ok(error instanceof KitOptionsError)
                    assert.equal(error.message, message)
                    return true
                },
            )
        refused(lines('a', '// @end'), 'routes/web.ts:2: @end without an open option.')
        refused(lines('// @else'), 'routes/web.ts:1: @else without an open option.')
        refused(lines('x', '// @teams', 'y'), 'routes/web.ts:2: @teams has no @end.')
        refused(
            lines('// @teams', 'a', '// @else', 'b', '// @end'),
            'routes/web.ts:4: a line of an @else block must be commented out with // or #, or be inside a comment such as {/* … */}.',
        )
    })
})

describe('applyKitOptions()', () => {
    function kit(files: Record<string, string>): string {
        const root = temporary()
        for (const [path, content] of Object.entries(files)) {
            mkdirSync(dirname(join(root, path)), { recursive: true })
            writeFileSync(join(root, path), content)
        }
        return root
    }

    const manifest = JSON.stringify({
        options: {
            teams: ['app/models/team.ts', 'app/http/handlers/teams/'],
            'two-factor': ['resources/js/pages/Auth/TwoFactorChallenge.tsx'],
            'social-login': [],
        },
    })

    test('removes the files of the options left out, the marked lines, and the manifest', () => {
        const root = kit({
            [manifestName]: manifest,
            'app/models/team.ts': 'export class Team {}\n',
            'app/http/handlers/teams/index.ts': 'export {}\n',
            'resources/js/pages/Auth/TwoFactorChallenge.tsx': 'export {}\n',
            'routes/web.ts': lines("import * as teams from 'app/http/handlers/teams' // @teams", "import * as login from 'app/login'", ''),
            'public/favicon.ico': '\u0000@teams',
        })
        assert.equal(applyKitOptions(root, only('two-factor')), true)
        assert.equal(existsSync(join(root, 'app/models/team.ts')), false)
        assert.equal(existsSync(join(root, 'app/http/handlers/teams')), false)
        assert.equal(existsSync(join(root, 'resources/js/pages/Auth/TwoFactorChallenge.tsx')), true)
        assert.equal(readFileSync(join(root, 'routes/web.ts'), 'utf8'), "import * as login from 'app/login'\n")
        assert.equal(existsSync(join(root, manifestName)), false)
        assert.equal(readFileSync(join(root, 'public/favicon.ico'), 'utf8'), '\u0000@teams', 'binary files are not read')
    })

    test('a starter without a manifest has no options', () => {
        assert.equal(applyKitOptions(kit({ 'main.ts': '' }), only()), false)
        assert.throws(() => applyKitOptions(kit({ 'main.ts': '' }), only('teams')), /This starter has no options/)
    })

    test('a manifest that names an unknown option or a path outside the application is refused', () => {
        assert.throws(
            () => applyKitOptions(kit({ [manifestName]: JSON.stringify({ options: { billing: [] } }) }), only()),
            /names an option this installer does not know: billing/,
        )
        assert.throws(
            () => applyKitOptions(kit({ [manifestName]: JSON.stringify({ options: { teams: ['../outside.ts'] } }) }), only()),
            /lists a path outside the application: \.\.\/outside\.ts/,
        )
        assert.throws(() => applyKitOptions(kit({ [manifestName]: '{' }), only()), /is not valid JSON/)
    })
})

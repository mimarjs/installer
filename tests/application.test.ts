// What the installer writes into the unpacked starter: .env and .env.example, .gitignore, and the mimarjs dependency.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { appName, databaseName, databaseUrl, dropStarterIgnores, envValue, setEnv, useMimar, writeEnv } from '../src/application.ts'
import { starterFiles, temporary } from './support.ts'

function starter(): string {
    const root = temporary()
    for (const name of ['.env.example', '.gitignore', 'package.json']) writeFileSync(join(root, name), starterFiles[name]!)
    return root
}

describe('names', () => {
    test('the application and database names come from the folder', () => {
        assert.equal(appName('my-shop'), 'My Shop')
        assert.equal(appName('blog_2.0'), 'Blog 2 0')
        assert.equal(appName('Shop'), 'Shop')
        assert.equal(databaseName('My-Shop.app'), 'my_shop_app')
        assert.equal(databaseName('---'), 'mimar')
        assert.equal(databaseUrl('pgsql', 'shop'), 'postgres://postgres@127.0.0.1:5432/shop')
        assert.equal(databaseUrl('mysql', 'shop'), 'mysql://root@127.0.0.1:3306/shop')
        assert.equal(databaseUrl('mariadb', 'shop'), 'mariadb://root@127.0.0.1:3306/shop')
    })
})

describe('.env', () => {
    test('values are quoted only when .env would read them otherwise', () => {
        assert.equal(envValue('base64:abc+/=='), 'base64:abc+/==')
        assert.equal(envValue('postgres://postgres@127.0.0.1:5432/shop'), 'postgres://postgres@127.0.0.1:5432/shop')
        assert.equal(envValue('My Shop'), '"My Shop"')
        assert.equal(envValue('Say "$5"'), '"Say \\"\\$5\\""')
    })

    test('setEnv replaces a line, removes one, puts another key in its place, or adds one at the end', () => {
        const env = 'A=1\nB=2\n'
        assert.equal(setEnv(env, 'A', 'x'), 'A=x\nB=2\n')
        assert.equal(setEnv(env, 'A', null), 'B=2\n')
        assert.equal(setEnv(env, 'A', null, ['C', '3']), 'C=3\nB=2\n')
        assert.equal(setEnv(env, 'D', '4'), 'A=1\nB=2\nD=4\n')
        assert.equal(setEnv(env, 'D', null), env)
    })

    test('with SQLite: the name in both files, the key only in .env', () => {
        const root = starter()
        writeEnv(root, { folder: 'corner-shop', database: 'sqlite' }, 'base64:KEY')
        const example = readFileSync(join(root, '.env.example'), 'utf8')
        assert.equal(example, starterFiles['.env.example']!.replace('APP_NAME=Mimar', 'APP_NAME="Corner Shop"'))
        assert.equal(readFileSync(join(root, '.env'), 'utf8'), example.replace('APP_KEY=', 'APP_KEY=base64:KEY'))
    })

    test('with a database server: DATABASE_URL in place of the SQLite lines, in both files', () => {
        const root = starter()
        writeEnv(root, { folder: 'shop', database: 'pgsql' }, 'base64:KEY')
        const env = readFileSync(join(root, '.env'), 'utf8')
        assert.ok(env.includes('# SQLite in database/database.sqlite.\nDATABASE_URL=postgres://postgres@127.0.0.1:5432/shop\n\n'))
        assert.ok(!env.includes('DB_CONNECTION') && !env.includes('DB_DATABASE'))
        assert.ok(readFileSync(join(root, '.env.example'), 'utf8').includes('DATABASE_URL=postgres://'))
    })

    test('a starter without .env.example is refused', () => {
        assert.throws(() => writeEnv(temporary(), { folder: 'shop', database: 'sqlite' }), /no \.env\.example/)
    })
})

describe('.gitignore and package.json', () => {
    test("the starter's own block leaves .gitignore, the rest stays", () => {
        const root = starter()
        dropStarterIgnores(root)
        assert.equal(readFileSync(join(root, '.gitignore'), 'utf8'), '/node_modules\n/.env\n')
        dropStarterIgnores(temporary())
    })

    test('mimar becomes a version, or a packed framework by a path relative to the application', () => {
        const root = starter()
        assert.equal(useMimar(root, '0.0.2'), '0.0.2')
        assert.equal(
            (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }).dependencies.mimarjs,
            '0.0.2',
        )
        assert.equal(useMimar(root, '../mimarjs-0.0.0.tgz', join(root, 'sub')), 'file:mimarjs-0.0.0.tgz')
        assert.equal(useMimar(root, join(root, '..', 'packs', 'mimar.tgz')), 'file:../packs/mimar.tgz')
        const manifest = readFileSync(join(root, 'package.json'), 'utf8')
        assert.ok(manifest.startsWith('{\n    "name": "app",') && manifest.endsWith('}\n'))
    })
})

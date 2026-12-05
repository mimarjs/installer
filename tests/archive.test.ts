// Fetching and unpacking the starter: a real `git archive`, archives that must be refused, and the release lookup and
// download against a local server that answers as GitHub does.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { download, type Hosts, latestRelease, StarterError, unpack } from '../src/starter.ts'
import { ArchiveError } from '../src/tar.ts'
import { archiveOf, rawArchive, starterFiles, temporary } from './support.ts'

describe('unpack', () => {
    test('writes the archive without its top folder, leaves out what export-ignore marks, and keeps executables', () => {
        const long = `deep/${'a'.repeat(60)}/${'b'.repeat(60)}/file.txt`
        const target = temporary()
        const count = unpack(readFileSync(archiveOf({ ...starterFiles, [long]: 'far down\n' }, ['bin/tool.sh'])), target)
        assert.equal(count, Object.keys(starterFiles).length)
        assert.equal(readFileSync(join(target, '.env.example'), 'utf8'), starterFiles['.env.example'])
        assert.equal(readFileSync(join(target, long), 'utf8'), 'far down\n', 'a path over 100 characters comes from its pax header')
        assert.equal(existsSync(join(target, '.github')), false)
        assert.equal(existsSync(join(target, 'mimar')), false)
        if (process.platform !== 'win32') {
            assert.equal(statSync(join(target, 'bin/tool.sh')).mode & 0o777, 0o755)
            assert.equal(statSync(join(target, 'main.ts')).mode & 0o777, 0o644)
        }
    })

    test('refuses paths that leave the folder, symbolic links, damaged and empty archives, and other formats', () => {
        const refuse = (archive: Uint8Array, message: RegExp) => {
            const target = temporary()
            assert.throws(
                () => unpack(archive, target),
                (error) => error instanceof ArchiveError && message.test(error.message),
            )
        }
        refuse(rawArchive([{ path: 'mimar/../escaped.txt', content: 'x' }]), /outside the new folder/)
        refuse(rawArchive([{ path: 'mimar/C:/windows.txt', content: 'x' }]), /outside the new folder/)
        refuse(rawArchive([{ path: 'mimar/link', flag: '2' }]), /symbolic link, link/)
        refuse(rawArchive([{ path: 'mimar/', flag: '5' }]), /holds no files/)
        refuse(
            rawArchive([{ path: 'mimar/a.txt', content: 'x' }], (archive) => {
                archive[0] = 0x7a
            }),
            /does not match its checksum/,
        )
        refuse(new TextEncoder().encode('<html>not an archive</html>'), /not a gzipped tar file/)
        const target = temporary()
        unpack(rawArchive([{ path: 'mimar/a.txt', content: 'x' }]), target)
        assert.deepEqual(readdirSync(target), ['a.txt'])
    })
})

describe('the release on GitHub', () => {
    let server: Server
    let hosts: Hosts
    const archive = readFileSync(archiveOf(starterFiles))

    before(async () => {
        server = createServer((request, response) => {
            const url = request.url ?? ''
            if (url === '/mimarjs/mimar/releases/latest') {
                response.writeHead(302, { location: 'https://github.com/mimarjs/mimar/releases/tag/v0.0.3' }).end()
            } else if (url === '/mimarjs/empty/releases/latest') {
                response.writeHead(302, { location: 'https://github.com/mimarjs/empty/releases' }).end()
            } else if (url === '/mimarjs/mimar/tar.gz/refs/tags/v0.0.3' || url === '/mimarjs/mimar/tar.gz/refs/heads/main') {
                response.writeHead(200, { 'content-type': 'application/x-gzip' }).end(archive)
            } else response.writeHead(404).end()
        })
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
        const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
        hosts = { github: base, codeload: base }
    })

    after(() => server.close())

    test('the latest release is the tag GitHub redirects to, and its archive and the main branch download', async () => {
        assert.equal(await latestRelease('mimarjs/mimar', hosts), 'v0.0.3')
        assert.deepEqual(await download('mimarjs/mimar', { tag: 'v0.0.3' }, hosts), new Uint8Array(archive))
        assert.deepEqual(await download('mimarjs/mimar', { branch: 'main' }, hosts), new Uint8Array(archive))
    })

    test('a repository without a release, a missing tag and an unreachable host say what happened', async () => {
        await assert.rejects(latestRelease('mimarjs/empty', hosts), {
            name: 'StarterError',
            message: 'mimarjs/empty has no release yet. Pass --dev to start from its main branch.',
        })
        await assert.rejects(download('mimarjs/mimar', { tag: 'v9.9.9' }, hosts), /answered .*v9\.9\.9 with 404/)
        await assert.rejects(
            latestRelease('mimarjs/mimar', { github: 'http://127.0.0.1:1', codeload: 'http://127.0.0.1:1' }),
            (error) => error instanceof StarterError && /^Cannot reach 127\.0\.0\.1:1 .*HTTPS_PROXY/.test(error.message),
        )
    })
})

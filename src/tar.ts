// Reads a tar archive as `git archive` writes it, and so as GitHub serves a release: ustar headers, with pax headers for
// long paths and a global pax header that holds the commit. GNU long-name headers are read too. Nothing else is needed,
// so nothing else is supported.

export interface TarEntry {
    readonly path: string
    readonly type: 'file' | 'directory' | 'symlink' | 'other'
    /** The permission bits: 0o755 for an executable file. */
    readonly mode: number
    readonly data: Uint8Array
}

export class ArchiveError extends Error {
    override readonly name = 'ArchiveError'
}

const block = 512
const decoder = new TextDecoder()

/** The entries of an uncompressed tar archive, in order. */
export function* readTar(archive: Uint8Array): Generator<TarEntry> {
    let offset = 0
    let paxPath: string | undefined
    let longName: string | undefined
    while (offset + block <= archive.length) {
        const header = archive.subarray(offset, offset + block)
        if (header.every((byte) => byte === 0)) return
        if (checksum(header) !== octal(header, 148, 8)) {
            throw new ArchiveError(`The archive is damaged: the header at byte ${offset} does not match its checksum.`)
        }
        const size = octal(header, 124, 12)
        const flag = String.fromCharCode(header[156] ?? 0)
        const start = offset + block
        if (start + size > archive.length) throw new ArchiveError('The archive ends in the middle of a file: it was not downloaded whole.')
        const data = archive.subarray(start, start + size)
        offset = start + Math.ceil(size / block) * block
        if (flag === 'x') {
            paxPath = pax(data).get('path') ?? paxPath
            continue
        }
        if (flag === 'g') continue
        if (flag === 'L') {
            longName = text(data)
            continue
        }
        const prefix = text(header.subarray(345, 500))
        const name = text(header.subarray(0, 100))
        const path = longName ?? paxPath ?? (prefix === '' ? name : `${prefix}/${name}`)
        longName = undefined
        paxPath = undefined
        yield { path, type: kind(flag), mode: octal(header, 100, 8) & 0o777, data }
    }
}

function kind(flag: string): TarEntry['type'] {
    if (flag === '0' || flag === '\0' || flag === '7') return 'file'
    if (flag === '5') return 'directory'
    if (flag === '2') return 'symlink'
    return 'other'
}

/** The header's checksum: the sum of its bytes, with the checksum field itself counted as spaces. */
function checksum(header: Uint8Array): number {
    let sum = 0
    for (let index = 0; index < block; index++) sum += index >= 148 && index < 156 ? 32 : header[index]!
    return sum
}

function octal(header: Uint8Array, start: number, length: number): number {
    const field = text(header.subarray(start, start + length)).trim()
    if (field === '') return 0
    if (!/^[0-7]+$/.test(field)) throw new ArchiveError(`The archive is damaged: "${field}" is not a number.`)
    return Number.parseInt(field, 8)
}

/** Text up to the first NUL byte. */
function text(bytes: Uint8Array): string {
    const end = bytes.indexOf(0)
    return decoder.decode(end === -1 ? bytes : bytes.subarray(0, end))
}

/** A pax header's records: `<length> <key>=<value>\n`, the length counting the whole record. */
function pax(data: Uint8Array): Map<string, string> {
    const records = new Map<string, string>()
    let offset = 0
    while (offset < data.length) {
        const space = data.indexOf(0x20, offset)
        if (space === -1) break
        const length = Number.parseInt(decoder.decode(data.subarray(offset, space)), 10)
        if (!(length > 0)) break
        const record = decoder.decode(data.subarray(space + 1, offset + length - 1))
        const equals = record.indexOf('=')
        if (equals > 0) records.set(record.slice(0, equals), record.slice(equals + 1))
        offset += length
    }
    return records
}

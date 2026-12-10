// A starter kit's options: teams, two-factor authentication and social login. A kit's main branch is the application
// with every option. Its `create-mimar.json` lists each option's own files, and the lines an option adds to shared files
// sit between markers in the file's comment syntax:
//
//     // @teams                      {/* @teams */}             <!-- @teams -->            # @teams
//     …lines of the option…          …                          …                          …
//     // @else                       {/* @else */}              <!-- @else -->             # @else
//     // …the lines without it…      {/*                        <!--                       # …
//     // @end                        …the lines without it…     …the lines without it…     # @end
//                                    */}                        -->
//                                    {/* @end */}               <!-- @end -->
//
// or a single line ends in `// @teams`. An @else block holds the lines without the option, commented out: each with
// `//` or `#`, or all of them in one comment whose first and last lines are only `{/*` and `*/}`, `/*` and `*/`, or
// `<!--` and `-->`. They are kept, uncommented, when the option is left out. The installer removes what was not chosen, then every marker and the manifest,
// so the application holds no trace of them. It knows the options' names, not their files.
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, normalize, sep } from 'node:path'

export interface KitOption {
    /** The name in markers and in the manifest: `teams`, `two-factor`, `social-login`. */
    readonly name: string
    /** The flag that chooses it. */
    readonly flag: string
    /** What it is called in the installer's output. */
    readonly label: string
    readonly question: string
}

export const kitOptions: readonly KitOption[] = [
    { name: 'teams', flag: 'teams', label: 'teams', question: 'Add teams (a personal team for each user, members, invitations)?' },
    {
        name: 'two-factor',
        flag: 'two-factor',
        label: 'two-factor authentication',
        question: 'Add two-factor authentication with an authenticator app?',
    },
    { name: 'social-login', flag: 'social', label: 'social login', question: 'Add social login (GitHub, Google, Microsoft and others)?' },
]

/** The kit's list of each option's own files and folders (a folder ends in `/`), at the kit's root. */
export const manifestName = 'create-mimar.json'

export class KitOptionsError extends Error {
    override readonly name = 'KitOptionsError'
}

const names = kitOptions.map((option) => option.name).join('|')
/** A line that is only a marker: `// @teams`, `# @two-factor`, `<!-- @else -->`, or the JSX comment form. */
const markerLine = new RegExp(`^\\s*(?://|#|\\{/\\*|<!--)\\s*@(${names}|else|end)\\s*(?:\\*/\\}|-->)?\\s*$`)
/** A line that ends in its option's marker: `import * as teams from 'app/http/handlers/teams' // @teams`. */
const trailingMarker = new RegExp(`\\s*//\\s*@(${names})\\s*$`)
/** What an `@else` block's lines start with, after their indentation, in the repository: `// ` or `# `. */
const commentedOut = /^(\s*)(?:\/\/|#) ?/
/** The lines that open and close an `@else` block's comment: `{/*` and `*\/}`, `/*` and `*\/`, `<!--` and `-->`. */
const wrappers: Readonly<Record<string, string>> = { '{/*': '*/}', '/*': '*/', '<!--': '-->' }

interface Region {
    readonly option: string
    readonly line: number
    inElse: boolean
    /** Inside an @else block's comment: the line that closes it. */
    closer: string | null
}

/** Whether a line closes a block, so a blank line before it would be left dangling. */
function closes(line: string | undefined): boolean {
    return line !== undefined && /^\s*(?:[}\])]|<\/|\{\/\*\s*@end)/.test(line)
}

/** Whether a line opens a block, so a blank line after it would be left dangling. */
function opens(line: string | undefined): boolean {
    return line === undefined || /[{([>]\s*$/.test(line)
}

/**
 * The file's text with the options in `chosen` kept and the others removed, and no marker left. `path` is for errors.
 * Returns null when the file has no marker.
 */
export function applyMarkers(text: string, chosen: ReadonlySet<string>, path: string): string | null {
    if (!text.includes('@')) return null
    const lines = text.split('\n')
    const kept: string[] = []
    const stack: Region[] = []
    let touched = false
    /** Where a removal happened, to tidy the blank lines around it. */
    const removedAt = new Set<number>()
    const keeping = () => stack.every((region) => (chosen.has(region.option) ? !region.inElse : region.inElse))
    lines.forEach((line, index) => {
        const marker = markerLine.exec(line)?.[1]
        if (marker !== undefined) {
            touched = true
            if (marker === 'else') {
                const region = stack.at(-1)
                if (region === undefined || region.inElse) throw new KitOptionsError(`${path}:${index + 1}: @else without an open option.`)
                region.inElse = true
            } else if (marker === 'end') {
                const region = stack.pop()
                if (region === undefined) throw new KitOptionsError(`${path}:${index + 1}: @end without an open option.`)
                if (region.closer !== null)
                    throw new KitOptionsError(`${path}:${index + 1}: @end inside a comment, before its ${region.closer}.`)
            } else stack.push({ option: marker, line: index + 1, inElse: false, closer: null })
            removedAt.add(kept.length)
            return
        }
        const trailing = trailingMarker.exec(line)
        if (trailing !== null) {
            touched = true
            if (keeping() && chosen.has(trailing[1]!)) kept.push(line.slice(0, trailing.index))
            else removedAt.add(kept.length)
            return
        }
        const region = stack.at(-1)
        if (region?.inElse) {
            // The comment around an @else block's lines.
            const trimmed = line.trim()
            if (region.closer === null && wrappers[trimmed] !== undefined) {
                region.closer = wrappers[trimmed]!
                removedAt.add(kept.length)
                return
            }
            if (region.closer !== null && trimmed === region.closer) {
                region.closer = null
                removedAt.add(kept.length)
                return
            }
        }
        if (!keeping()) {
            removedAt.add(kept.length)
            return
        }
        // A kept @else line is the code without the option: it is commented out in the repository.
        if (region?.inElse) {
            if (region.closer !== null) {
                kept.push(line)
                return
            }
            const match = commentedOut.exec(line)
            if (match === null && line.trim() !== '') {
                throw new KitOptionsError(
                    `${path}:${index + 1}: a line of an @else block must be commented out with // or #, or be inside a comment such as {/* … */}.`,
                )
            }
            kept.push(match === null ? line : `${match[1]}${line.slice(match[0].length)}`)
            return
        }
        kept.push(line)
    })
    const open = stack.at(-1)
    if (open !== undefined) throw new KitOptionsError(`${path}:${open.line}: @${open.option} has no @end.`)
    if (!touched) return null
    // Tidy the blank lines where something was removed: never two in a row, none after an opening line or before a
    // closing one.
    const result: string[] = []
    kept.forEach((line, index) => {
        if (line.trim() === '' && (removedAt.has(index) || removedAt.has(index + 1))) {
            const previous = result.at(-1)
            const next = kept[index + 1]
            if (previous === undefined || previous.trim() === '' || opens(previous) || closes(next)) return
        }
        result.push(line)
    })
    return result.join('\n')
}

function* textFiles(root: string, folder = ''): Generator<string> {
    for (const entry of readdirSync(join(root, folder), { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue
        const path = folder === '' ? entry.name : `${folder}/${entry.name}`
        if (entry.isDirectory()) yield* textFiles(root, path)
        else if (entry.isFile() && !/\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|gz|tgz|zip|sqlite)$/i.test(entry.name)) yield path
    }
}

function readManifest(root: string): Record<string, readonly string[]> | null {
    const path = join(root, manifestName)
    if (!existsSync(path)) return null
    let manifest: unknown
    try {
        manifest = JSON.parse(readFileSync(path, 'utf8'))
    } catch {
        throw new KitOptionsError(`The starter kit's ${manifestName} is not valid JSON.`)
    }
    const options = (manifest as { options?: unknown })?.options
    if (typeof options !== 'object' || options === null) throw new KitOptionsError(`The starter kit's ${manifestName} has no "options".`)
    for (const [name, files] of Object.entries(options)) {
        if (!kitOptions.some((option) => option.name === name)) {
            throw new KitOptionsError(`The starter kit's ${manifestName} names an option this installer does not know: ${name}.`)
        }
        if (!Array.isArray(files) || files.some((file) => typeof file !== 'string')) {
            throw new KitOptionsError(`The starter kit's ${manifestName} lists the ${name} option's files as an array of paths.`)
        }
    }
    return options as Record<string, readonly string[]>
}

/** A manifest path inside the application, or an error: never `..`, never absolute. */
function inside(root: string, path: string): string {
    const relative = normalize(path)
    if (relative.startsWith('..') || relative.startsWith(sep) || /^[A-Za-z]:/.test(relative) || path.startsWith('/')) {
        throw new KitOptionsError(`The starter kit's ${manifestName} lists a path outside the application: ${path}.`)
    }
    return join(root, relative)
}

/**
 * Keeps the options in `chosen` and removes the others from the unpacked kit at `root`: their files, their marked
 * lines, then every marker and the manifest. A starter without a manifest has no options, and choosing one is an error.
 * Answers whether the starter has options.
 */
export function applyKitOptions(root: string, chosen: ReadonlySet<string>): boolean {
    const manifest = readManifest(root)
    if (manifest === null) {
        if (chosen.size > 0)
            throw new KitOptionsError(
                'This starter has no options: teams, two-factor and social login come with a kit (--starter react, vue or svelte).',
            )
        return false
    }
    for (const option of kitOptions) {
        if (chosen.has(option.name)) continue
        for (const path of manifest[option.name] ?? []) {
            const target = inside(root, path)
            if (existsSync(target)) rmSync(target, { recursive: statSync(target).isDirectory(), force: true })
        }
    }
    for (const path of textFiles(root)) {
        const full = join(root, path)
        const text = readFileSync(full, 'utf8')
        if (text.includes('\u0000')) continue
        const changed = applyMarkers(text, chosen, path)
        if (changed !== null) writeFileSync(full, changed)
    }
    rmSync(join(root, manifestName), { force: true })
    return true
}

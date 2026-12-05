#!/usr/bin/env node
// Checks the Node version before loading the installer, which the new application needs anyway. Under bun the check
// asks the `node` on the PATH, since the application runs on Node.
import { execFileSync } from 'node:child_process'

const required = [26, 14]
let found = process.versions.node
if (process.versions.bun !== undefined) {
    try {
        found = execFileSync('node', ['--version'], { encoding: 'utf8' }).trim().replace(/^v/, '')
    } catch {
        found = undefined
    }
}
const [major = 0, minor = 0] = (found ?? '').split('.').map(Number)
if (major < required[0] || (major === required[0] && minor < required[1])) {
    console.error(
        `Mimar needs Node.js ${required.join('.')} or newer, and ${found === undefined ? 'Node.js is not installed' : `this is ${found}`}. Install it from https://nodejs.org, then run this again.`,
    )
    process.exit(1)
}

const { main } = await import('../dist/main.js')
process.exitCode = await main(process.argv.slice(2))

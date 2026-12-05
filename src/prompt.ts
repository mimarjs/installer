// The installer's questions. Without a terminal, or with --no-interaction, nothing is asked and each answer is its
// default, so scripts never wait for input.
import { emitKeypressEvents } from 'node:readline'
import { createInterface } from 'node:readline/promises'
import { styleText } from 'node:util'

export interface Choice<T> {
    readonly value: T
    readonly label: string
}

export interface Prompter {
    text(question: string, fallback: string): Promise<string>
    select<T>(question: string, choices: readonly Choice<T>[], fallback: T): Promise<T>
    confirm(question: string, fallback: boolean): Promise<boolean>
}

/** Answers every question with its default. */
export const defaults: Prompter = {
    text: async (_question, fallback) => fallback,
    select: async (_question, _choices, fallback) => fallback,
    confirm: async (_question, fallback) => fallback,
}

/** Asks in the terminal. */
export function terminal(input: NodeJS.ReadStream = process.stdin, output: NodeJS.WriteStream = process.stdout): Prompter {
    const style = (format: Parameters<typeof styleText>[0], text: string) => styleText(format, text, { stream: output })
    const ask = async (question: string, hint: string): Promise<string> => {
        const reader = createInterface({ input, output })
        try {
            return (await reader.question(`${style('green', '?')} ${question} ${style('dim', hint)} `)).trim()
        } finally {
            reader.close()
        }
    }
    return {
        async text(question, fallback) {
            const answer = await ask(question, `(${fallback})`)
            return answer === '' ? fallback : answer
        },
        select(question, choices, fallback) {
            let selected = Math.max(
                0,
                choices.findIndex((choice) => choice.value === fallback),
            )
            const draw = (first: boolean) => {
                if (!first) output.write(`\x1b[${choices.length}A`)
                for (const [index, choice] of choices.entries()) {
                    const line = index === selected ? style('cyan', `❯ ${choice.label}`) : `  ${choice.label}`
                    output.write(`\x1b[2K${line}\n`)
                }
            }
            output.write(`${style('green', '?')} ${question} ${style('dim', '(arrow keys, then Enter)')}\n`)
            draw(true)
            return new Promise((resolve) => {
                emitKeypressEvents(input)
                const raw = input.isRaw
                input.setRawMode(true)
                input.resume()
                const finish = (value: (typeof choices)[number]['value']) => {
                    input.off('keypress', onKey)
                    input.setRawMode(raw)
                    input.pause()
                    output.write(`\x1b[${choices.length}A\x1b[0J${style('dim', `  ${choices[selected]!.label}`)}\n`)
                    resolve(value)
                }
                const onKey = (sequence: string | undefined, key: { name?: string; ctrl?: boolean } | undefined) => {
                    if (key?.ctrl && key.name === 'c') {
                        input.setRawMode(raw)
                        output.write('\n')
                        process.exit(130)
                    }
                    const number = Number.parseInt(sequence ?? '', 10)
                    if (number >= 1 && number <= choices.length) selected = number - 1
                    else if (key?.name === 'up' || key?.name === 'k') selected = (selected + choices.length - 1) % choices.length
                    else if (key?.name === 'down' || key?.name === 'j') selected = (selected + 1) % choices.length
                    else if (key?.name === 'return' || key?.name === 'enter') return finish(choices[selected]!.value)
                    else return
                    draw(false)
                }
                input.on('keypress', onKey)
            })
        },
        async confirm(question, fallback) {
            const answer = await ask(question, fallback ? '(Y/n)' : '(y/N)')
            return answer === '' ? fallback : /^y/i.test(answer)
        },
    }
}

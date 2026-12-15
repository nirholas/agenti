import { createInterface } from 'node:readline'

/** What the commands need from the terminal. Tests pass their own. */
export interface Terminal {
  interactive: boolean
  out(line: string): void
  ask(question: string): Promise<string>
  askHidden(question: string): Promise<string>
}

export const terminal: Terminal = {
  interactive: Boolean(process.stdin.isTTY && process.stderr.isTTY),
  out: (line) => process.stdout.write(line + '\n'),
  ask: (question) => read(question, false),
  askHidden: (question) => read(question, true),
}

function read(question: string, hidden: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true })
    let answered = false
    if (hidden) {
      // readline echoes through this method, so showing only the question hides what is typed.
      const visible = rl as unknown as { _writeToOutput: (text: string) => void }
      visible._writeToOutput = (text) => {
        if (text.includes(question)) process.stderr.write(question)
      }
    }
    rl.question(question, (answer) => {
      answered = true
      rl.close()
      if (hidden) process.stderr.write('\n')
      resolve(answer)
    })
    rl.on('close', () => {
      if (!answered) reject(new Error('Cancelled'))
    })
  })
}

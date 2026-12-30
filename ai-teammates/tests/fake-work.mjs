// What the stand-ins do in the project: the plan comes from a line `FAKE {json}` in the prompt, or from $FAKE_PLAN.
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
export const planIn = prompt => JSON.parse(/^FAKE (.*)$/m.exec(prompt)?.[1] || process.env.FAKE_PLAN || '{}')
export async function work(plan) {
  for (const file of plan.delete || []) fs.rmSync(file)
  for (const dir of plan.mkdir || []) fs.mkdirSync(dir)
  for (const [file, target] of Object.entries(plan.link || {})) fs.symlinkSync(target, file)
  for (const [file, content] of Object.entries(plan.write || {})) fs.writeFileSync(file, content)
  if (plan.git) execFileSync('git', plan.git)
  if (plan.child) {   // a program the teammate started, which must not outlive a stopped job
    const c = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' })
    fs.writeFileSync(plan.child, String(c.pid))
  }
  if (plan.sleep) await new Promise(r => setTimeout(r, plan.sleep))
}

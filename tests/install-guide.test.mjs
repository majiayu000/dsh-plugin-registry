import assert from 'node:assert/strict'
import test from 'node:test'
import { installGuide, installSource } from '../assets/install-guide.js'

const command = (profile, spec) => ({ id: 'acme/tool', profile, install: `dsh plugin --profile ${profile} add ${spec}` })
const commit = 'a'.repeat(40)

test('the source for the app is the command argument without shell quotes', () => {
  assert.equal(installSource(command('web', 'acme-tool')), 'acme-tool')
  assert.equal(installSource(command('web', `"github:acme/tool#${commit}&path:/plugins/a"`)), `github:acme/tool#${commit}&path:/plugins/a`)
  assert.equal(installSource({ install: '' }), '')
})

test('a web plugin can be added in the app or with a command that needs pnpm', () => {
  const guide = installGuide(command('web', 'acme-tool'), true)
  assert.match(guide.app.note, /web version and in the desktop app/)
  assert.match(guide.app.steps[0], /Add plugin/)
  assert.equal(guide.command.needsPnpm, true)
  assert.match(guide.command.steps[0], /pnpm/)
  assert.match(guide.command.steps[1], /npx @deepseek-ai\/dsh/)
  assert.match(guide.command.steps[2], /allowBuilds/)
  assert.match(guide.command.steps[3], /Restart DSH.*Plugins page/)
})

test('a desktop command names the only dsh that can change desktop plugins', () => {
  const { command: steps } = installGuide(command('desktop', 'acme-tool'))
  assert.equal(steps.needsPnpm, false)
  assert.match(steps.steps.join('\n'), /完全退出[\s\S]*桌面版自带的 dsh[\s\S]*重新打开/)
  assert.doesNotMatch(steps.steps.join('\n'), /npx/)
})

test('other profiles have no app page, so only the command is offered', () => {
  const guide = installGuide(command('tui', 'acme-tool'))
  assert.equal(guide.app, null)
  assert.match(guide.command.steps[3], /dsh plugin --profile tui list/)
})

test('both languages describe the same number of steps', () => {
  for (const profile of ['web', 'desktop', 'tui']) {
    const [zh, en] = [false, true].map(english => installGuide(command(profile, 'acme-tool'), english))
    assert.equal(zh.command.steps.length, en.command.steps.length)
    assert.equal(zh.app?.steps.length, en.app?.steps.length)
  }
})

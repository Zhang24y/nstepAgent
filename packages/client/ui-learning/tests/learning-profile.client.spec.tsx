// @vitest-environment jsdom
/** The learning profile assembled in a browser from its real roster: what a fresh installation opens on. */
import { describe, expect, it, onTestFinished } from 'vitest'
import { RemoteMock } from '@deepseek-ai/dsh-remote-mock'
import { TestClient, nstepApp, remoteDefaultResponses } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
// Type-only: the Session root standard-props merge.
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import { en } from '../src/client/locales.ts'

describe('the learning profile in a browser', () => {
  // Mounts the product's whole client roster, which takes longer than the default limit on a loaded machine.
  it('opens on the Today page of a fresh installation and asks for the model', { timeout: 30_000 }, async () => {
    const mock = RemoteMock.create().load(remoteDefaultResponses)
    const client = await TestClient.start({ roster: nstepApp }, mock, { mount: true })
    onTestFinished(() => client.dispose())
    const page = client.container!.querySelector<HTMLElement>('[data-learning-today]')
    expect(page).not.toBeNull()
    expect(page!.querySelector('h1')?.textContent).toBe(en['model.heading'])
    expect(page!.querySelector('button')?.textContent).toBe(en['model.open'])
    // The sidebar lists the two learning pages and the recent-learning region where the session browser was.
    const labels = Array.from(client.container!.querySelectorAll('nav button')).map(button => button.textContent?.trim())
    expect(labels).toContain(en['nav.today'])
    expect(labels).toContain(en['nav.goal'])
    const recent = client.container!.querySelector('[data-learning-recent]')
    // With no conversation to return to, the region names no list and does not say it is empty.
    expect(recent?.textContent).not.toContain(en['recent.title'])
    expect(recent?.querySelector('ul')).toBeNull()
  })
})

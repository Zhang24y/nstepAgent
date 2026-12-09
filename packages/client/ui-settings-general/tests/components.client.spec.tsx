// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { contextMenuHook, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { allowAllAccess, bindSnapshotSelector, RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import type { GeneralSectionComponentProps } from '../src/client/GeneralSection.tsx'
import { GeneralSection } from '../src/client/GeneralSection.tsx'
import {
  GeneralGroup, DisplayGroup, InteractionGroup, NotificationsGroup, DataGroup,
} from '../src/client/GeneralGroup.tsx'
import { CloseLabel, HeaderContent, TriggerContent } from '../src/client/chrome.tsx'
import type { TriggerContentProps } from '../src/client/chrome.tsx'
import { SettingsDocumentAction } from '../src/client/SettingsDocumentAction.tsx'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SettingsDescribeMirror } from '@deepseek-ai/dsh-client-ui-settings/src/client/settings-mirror.ts'
import { SettingsDocumentStore } from '../src/client/settings-document-store.ts'

// Every fixture carries the resource hook the resources plugin merges into GlobalStandardProps.
const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined, reload: () => {} })) as GlobalStandardProps['useResource']
const usePanelInfo: GlobalStandardProps['usePanelInfo'] = selector => selector({ activePanelId: null })

/** Store over a real mirror derived from the same scripted context. */
function derivedDocumentStore(remote: object) {
  const ctx = { remote } as never
  return new SettingsDocumentStore(ctx, new SettingsDescribeMirror(ctx))
}
import { en } from '../src/client/locales.ts'

afterEach(() => { cleanup(); vi.unstubAllEnvs() })

// The seat's key domain is settings ∪ common; the stub answers from the
// package dictionary and falls back to the key like the real chain.
const t: TriggerContentProps['t'] = key => (en as Record<string, string>)[key] ?? key

// Global standard kit stubs: none of these components consume the hooks.
const unusedHook = (() => { throw new Error('unused by settings-general components') }) as never
type AttentionSnapshot = Parameters<Parameters<TriggerContentProps['useSessionStatus']>[0]>[0]
const noAttention: AttentionSnapshot = new Map()
const useSessionStatus: TriggerContentProps['useSessionStatus'] = selector => selector(noAttention)
const kit = {
  useSessions: unusedHook, useSessionStatus,
  usePanelInfo, useSessionRetainInfo: () => undefined, useResource, useWorkspaces: unusedHook,
  ...allowAllAccess,
  useContextMenu: contextMenuHook(),
  ...responsiveHooks(), ...themeHooks(),
}


describe('chrome content', () => {
  it('TriggerContent renders the icon with the label in the wide column', () => {
    const { container } = render(<TriggerContent {...kit} wide t={t} />)
    expect(container.querySelector('svg')).toBeTruthy()
    expect(screen.getByText('Settings')).toBeTruthy()
  })

  it('TriggerContent drops the label in the rail state', () => {
    const { container } = render(<TriggerContent {...kit} wide={false} t={t} />)
    expect(container.querySelector('svg')).toBeTruthy()
    expect(screen.queryByText('Settings')).toBeNull()
  })

  it('HeaderContent and CloseLabel render their translated text', () => {
    render(<HeaderContent {...kit} t={t} />)
    render(<CloseLabel {...kit} t={t} />)
    expect(screen.getByText('Settings')).toBeTruthy()
    expect(screen.getByText('Close')).toBeTruthy()
  })
})

describe('General group bodies', () => {
  it.each([
    [GeneralGroup, 'settings.general.item'],
    [DisplayGroup, 'settings.general.group.display.item'],
    [InteractionGroup, 'settings.general.group.interaction.item'],
    [NotificationsGroup, 'settings.general.group.notifications.item'],
    [DataGroup, 'settings.general.group.data.item'],
  ] as const)('renders the declared child slot for %s', (Group, slotName) => {
    const renderSlot = vi.fn(() => 'Preference content')
    const view = render(<Group {...kit} renderSlot={renderSlot} />)
    expect(view.container.textContent).toBe('Preference content')
    expect(renderSlot).toHaveBeenCalledExactlyOnceWith(slotName, {})
  })
})

describe('GeneralSection', () => {
  function mount(groups: readonly { id: string; label: string }[]) {
    const source = createSnapshotStore(groups)
    const renderSlot = vi.fn(
      ((key: string, _owner: object, options?: { only?: string }) => <div data-testid={`slot-${key}-${options?.only}`} />) as GeneralSectionComponentProps['renderSlot'],
    )
    const props: GeneralSectionComponentProps = {
      ...kit, t, renderSlot, close: vi.fn(), useGroups: bindSnapshotSelector(source),
    }
    const view = render(<GeneralSection {...props} />)
    return { view, renderSlot, source }
  }

  it('renders supplied group labels and each group slot in ledger order', () => {
    const { renderSlot } = mount([
      { id: 'custom', label: 'Custom preferences' },
      { id: 'display', label: 'Chat experience' },
    ])
    expect(screen.getAllByRole('heading', { level: 3 }).map(heading => heading.textContent))
      .toEqual(['Custom preferences', 'Chat experience'])
    expect(renderSlot).toHaveBeenNthCalledWith(1, 'settings.general.group', {}, { only: 'custom' })
    expect(renderSlot).toHaveBeenNthCalledWith(2, 'settings.general.group', {}, { only: 'display' })
    expect(screen.getByTestId('slot-settings.general.group-custom')).toBeTruthy()
  })

  it('follows group additions, localized labels, and removal through its injected source', () => {
    const { source } = mount([{ id: 'custom', label: 'Custom preferences' }])
    act(() => {
      source.set([
        { id: 'display', label: '会话偏好' },
        { id: 'custom', label: '扩展偏好' },
      ])
    })
    expect(screen.getAllByRole('heading', { level: 3 }).map(heading => heading.textContent))
      .toEqual(['会话偏好', '扩展偏好'])
    act(() => { source.set([{ id: 'display', label: '会话偏好' }]) })
    expect(screen.queryByText('扩展偏好')).toBeNull()
    expect(screen.getByTestId('slot-settings.general.group-display')).toBeTruthy()
  })

  it('keeps a group accessible when its registered id contains whitespace', () => {
    const { renderSlot } = mount([{ id: 'plugin preferences', label: 'Plugin preferences' }])
    expect(screen.getByRole('region', { name: 'Plugin preferences' })).toBeTruthy()
    expect(renderSlot).toHaveBeenCalledWith('settings.general.group', {}, { only: 'plugin preferences' })
  })

  it('renders the page title without group headings when the ledger is empty', () => {
    const { renderSlot } = mount([])
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('General')
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull()
    expect(renderSlot).not.toHaveBeenCalled()
  })

  it('declares registration dividers without styling internal roots', () => {
    const css = readFileSync(
      resolve(import.meta.dirname, '../src/client/GeneralSection.module.css'), 'utf8',
    )
    expect(css).toContain(".card > [data-slot='settings.general.group'] > [data-slot-item] > [data-slot] > [data-slot-item] > :last-child,")
    expect(css).toContain('[data-slot-item]:where(:not(:has(~ [data-slot-error], ~ [data-slot-item] > *))) > :last-child,')
    expect(css).not.toContain(".section > [data-slot='settings.general.item']")
    expect(css).not.toContain(':global(')
  })
})

describe('SettingsDocumentAction', () => {
  it('appears only for a file-backed provider and requests its Host-owned document', async () => {
    const openDocument = vi.fn(() => Promise.resolve({
      ok: true as const, value: { opened: true as const },
    }))
    const controller = derivedDocumentStore({
      settings: {
        describe: vi.fn(() => Promise.resolve({
          ok: true as const,
          value: { writable: true, hasDocument: true, namespaces: [] },
        })),
        openSettingsDocument: openDocument,
      },
    })
    render(<SettingsDocumentAction
      {...kit}
      t={t}
      controller={controller}
      useSnapshot={bindSnapshotSelector(controller.store)}
    />)
    const action = await screen.findByRole('button', { name: 'Open configuration file' })
    fireEvent.click(action)
    await waitFor(() => { expect(openDocument).toHaveBeenCalledWith() })
  })

  it('stays absent without a document and follows a mirror refresh to available', async () => {
    const describe = vi.fn()
      .mockResolvedValueOnce({ ok: true as const, value: { writable: true, hasDocument: false, namespaces: [] } })
      .mockResolvedValueOnce({ ok: true as const, value: { writable: true, hasDocument: true, namespaces: [] } })
    const ctx = { remote: { settings: { describe, openSettingsDocument: vi.fn() } } } as never
    const mirror = new SettingsDescribeMirror(ctx)
    const controller = new SettingsDocumentStore(ctx, mirror)
    const first = render(<SettingsDocumentAction
      {...kit}
      t={t}
      controller={controller}
      useSnapshot={bindSnapshotSelector(controller.store)}
    />)
    await waitFor(() => { expect(controller.store.getSnapshot().status).toBe('unavailable') })
    expect(screen.queryByRole('button', { name: 'Open configuration file' })).toBeNull()
    first.unmount()
    render(<SettingsDocumentAction
      {...kit}
      t={t}
      controller={controller}
      useSnapshot={bindSnapshotSelector(controller.store)}
    />)
    // A remount alone re-reads nothing; availability moves with the mirror's
    // own refresh (a document commit or reconnect in production).
    await waitFor(() => { expect(controller.store.getSnapshot().status).toBe('unavailable') })
    expect(describe).toHaveBeenCalledTimes(1)
    await mirror.load()
    expect(await screen.findByRole('button', { name: 'Open configuration file' })).toBeTruthy()
    expect(describe).toHaveBeenCalledTimes(2)
  })

  it('keeps the action available and reports a native-open failure', async () => {
    const controller = derivedDocumentStore({
      settings: {
        describe: vi.fn(() => Promise.resolve({
          ok: true as const,
          value: { writable: true, hasDocument: true, namespaces: [] },
        })),
        openSettingsDocument: vi.fn(() => Promise.resolve({
          ok: false as const,
          error: new RemoteError('gateway/internal', 'xdg-open missing', {}),
        })),
      },
    })
    render(<SettingsDocumentAction
      {...kit}
      t={t}
      controller={controller}
      useSnapshot={bindSnapshotSelector(controller.store)}
    />)
    fireEvent.click(await screen.findByRole('button', { name: 'Open configuration file' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Could not open configuration file')
    expect(screen.getByRole('button', { name: 'Open configuration file' })).toBeTruthy()
  })
})

/** The main panels the learning product registers in the frame's `main` slot. */
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'

/** The page the product opens on: the next step, and where each conversation starts. */
export const TODAY_PANEL = 'today' as MainPanelId
/** The goal, its path, its knowledge, and its history. */
export const GOAL_PANEL = 'goal' as MainPanelId

/** The settings section that exports, restores, and clears the learning records. */
export const DATA_SECTION = 'learning-data'

/** The settings section that shows the product's license and its third-party notices. */
export const LICENSES_SECTION = 'licenses'

/**
 * The learning agent's deployment-varying choices and the value each takes when a deployment leaves it
 * unsaid. The Loader's schema declares the same defaults and fills them before the service is constructed;
 * a service constructed directly gets them from `resolveConfig`.
 */
import { dshPath } from '@deepseek-ai/dsh-home-paths'

/** Plugin config with every optional choice filled in. */
export interface ResolvedConfig {
  /** SQLite file holding the learning records; defaults to `data/learning/learning.sqlite` under the Harness home. */
  readonly databasePath: string
  /** Working directory of every learning conversation; defaults to `data/learning/workspace` under the Harness home. */
  readonly workspaceDirectory: string
  /** Days a demonstrated knowledge item goes unassessed before it is due for review. */
  readonly reviewIntervalDays: number
  /** Rejected submissions the next-step decision tolerates before it fails. */
  readonly maxDecisionRetries: number
  /** Longest wait for one next-step decision, in milliseconds. */
  readonly decisionTimeoutMs: number
  /** Run time `run_snippet` allows when the model asks for none, in seconds. */
  readonly codeTimeoutSeconds: number
  /** Longest run time `run_snippet` allows the model to ask for, in seconds. */
  readonly codeMaxTimeoutSeconds: number
  /** Most characters of stdout, and of stderr, that `run_snippet` returns. */
  readonly codeMaxOutputChars: number
  /** Longest wait for the gateway's answer to one connectivity probe, in milliseconds. */
  readonly probeTimeoutMs: number
  /** Time between two connectivity probes while the last one failed, in milliseconds. */
  readonly probeRetryMs: number
}

/**
 * Fill in what a deployment leaves unsaid.
 * @param config - the choices that were set.
 * @returns the configuration with every choice set.
 */
export function resolveConfig(config: Partial<ResolvedConfig>): ResolvedConfig {
  return {
    databasePath: config.databasePath ?? dshPath('data', 'learning', 'learning.sqlite'),
    workspaceDirectory: config.workspaceDirectory ?? dshPath('data', 'learning', 'workspace'),
    reviewIntervalDays: config.reviewIntervalDays ?? 7,
    maxDecisionRetries: config.maxDecisionRetries ?? 2,
    decisionTimeoutMs: config.decisionTimeoutMs ?? 600_000,
    codeTimeoutSeconds: config.codeTimeoutSeconds ?? 30,
    codeMaxTimeoutSeconds: config.codeMaxTimeoutSeconds ?? 120,
    codeMaxOutputChars: config.codeMaxOutputChars ?? 8000,
    probeTimeoutMs: config.probeTimeoutMs ?? 3_000,
    probeRetryMs: config.probeRetryMs ?? 30_000,
  }
}

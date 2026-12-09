/** Non-default package roles retained outside the experimental group. */

/** Product role that does not require a default runtime mount. */
export type ProductPackageCategory = 'optional' | 'build' | 'test' | 'fixture' | 'web-distribution' | 'declarations'

/**
 * One explicitly maintained package role and its reason. A `fixture` package exists for the tests of other
 * packages and is not mounted by any shipped profile.
 */
export interface ProductPackagePolicy {
  /** Why this package remains outside the experimental group. */
  readonly reason: string
  /** The supported product role checked against its directory. */
  readonly category: ProductPackageCategory
}

/**
 * Exceptions to default runtime reachability, keyed by repository-relative package directory.
 * Optional integrations may be reached by an optional bundle without becoming default capabilities.
 */
export const PRODUCT_PACKAGE_POLICY: Readonly<Record<string, ProductPackagePolicy>> = {
  'packages/host/authentication-desktop': { category: 'optional', reason: 'Mounted by the private Desktop Host with its parent-process credential, outside default Web profiles.' },
  'packages/typert/generator': { category: 'build', reason: 'Build-time generation of type metadata.' },
  'packages/test-support/agent-loop-testkit': { category: 'test', reason: 'Published agent-loop test harness.' },
  'packages/test-support/tool-testkit': { category: 'test', reason: 'Shared tool definition and execution fixtures for tests and benchmarks.' },
  'packages/test-support/client-runtime': { category: 'test', reason: 'Published browser plugin test harness.' },
  'packages/test-support/llm-mock-server': { category: 'test', reason: 'Published model-provider test server.' },
  'packages/test-support/loader-smoke': { category: 'test', reason: 'Published plugin Loader smoke-test harness.' },
  'packages/test-support/remote-mock': { category: 'test', reason: 'Published typed Remote test proxies.' },
  'packages/client/web': { category: 'web-distribution', reason: 'Browser boot kernel bundled into the Web distribution.' },
  'packages/client/ui-dockkit': { category: 'web-distribution', reason: 'Dock layout package composed into the Web distribution.' },
  'packages/llm/llm-deepseek': { category: 'fixture', reason: 'DeepSeek model adapter kept as the provider the tests of the core packages run on; the learning product reaches its models through llm-pi-ai.' },
  'packages/llm/llm-deepseek-api-key': { category: 'fixture', reason: 'API-key route of the DeepSeek adapter; used by the tests that run on it.' },
  'packages/llm/deepseek-llm-api-extensions': { category: 'fixture', reason: 'Request-extension seam the DeepSeek adapter declares.' },
  'packages/account/deepseek-auth': { category: 'fixture', reason: 'Request authentication the DeepSeek adapter declares.' },
  'packages/identity/anonymous-user-id': { category: 'fixture', reason: 'Anonymous user id the DeepSeek adapter sends in a request header.' },
  'packages/core/tool-registry-ptc': { category: 'fixture', reason: 'PTC tool registry; spill-policy pulls its type declarations and no shipped profile mounts it.' },
  'packages/ptc-runtime/ptc-runtime': { category: 'fixture', reason: 'Execution contract of the PTC tool registry.' },
  'packages/ptc-runtime/ptc-runtime-node': { category: 'fixture', reason: 'Node runtime the spill-policy tests run PTC programs on.' },
  'packages/jobs/jobs': { category: 'optional', reason: 'Background-job registry; the bash and pwsh tools register background runs with it when a profile mounts it, and the nstep profile does not.' },
  'packages/jobs/jobs-local': { category: 'optional', reason: 'In-process owner of the background-job registry.' },
  'packages/jobs/tool-jobs': { category: 'optional', reason: 'The job_* tools that list, read and stop background jobs.' },
  'packages/client/script-realm': { category: 'optional', reason: 'Script realm registry the Client module loader uses when a profile mounts it.' },
  'packages/util/package-manifest': { category: 'declarations', reason: 'Shared package metadata declarations have no runtime mount.' },
  'packages/client/config': { category: 'declarations', reason: 'Types of browser-synced plugin configuration; Client Modules implements them and plugins import them type-only.' },
}

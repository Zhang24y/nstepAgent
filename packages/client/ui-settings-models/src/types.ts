/** Models settings plugin configuration shared by the Host and Client faces; types only. */
import type { Volatile } from '@deepseek-ai/cordis'

/** Credential-onboarding choice; the browser receives it through its synced Config. */
export interface ModelsConfig {
  /** Offer the browser API-key step automatically when no native shell owns credential onboarding. */
  credentialOnboarding: Volatile<boolean>
  /**
   * Whether the product's preview notice is offered once on a new browser. Unset keeps it; a product that
   * ships without the notice sets false.
   */
  welcomeNotice?: Volatile<boolean>
}

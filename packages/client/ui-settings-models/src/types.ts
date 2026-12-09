/** Models settings plugin configuration shared by the Host and Client faces; types only. */
import type { Volatile } from '@deepseek-ai/cordis'

/** Welcome-notice choice; the browser receives it through its synced Config. */
export interface ModelsConfig {
  /**
   * Whether the product's preview notice is offered once on a new browser. Unset keeps it; a product that
   * ships without the notice sets false.
   */
  welcomeNotice?: Volatile<boolean>
}

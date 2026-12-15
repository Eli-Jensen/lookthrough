// One fixed color per asset class (color follows the class, never its rank). Validated as a
// categorical set against the card surface; four slots sit below 3:1 contrast, so every use
// pairs the swatch with the class name and amount in text.
import type { AssetClass } from "../../core/portfolio/types";

export const CLASS_COLORS: Record<AssetClass, string> = {
  cash: "#257de0",
  us_stocks: "#f47230",
  intl_stocks: "#00b894",
  bonds: "#f2a600",
  real_estate: "#ee7fac",
  crypto: "#008a17",
  private: "#6a4ce2",
  other: "#ec4647",
};

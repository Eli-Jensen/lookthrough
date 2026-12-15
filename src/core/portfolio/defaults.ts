// Shipped default classifications: what a ticker is, before the user overrides anything.
// Scope is what US investors commonly hold; exotica is left to user overrides. Leveraged/inverse ETFs and
// single-stock ETFs are left out on purpose (their exposure is not their holdings).
// Approximate by nature: fund allocations drift, so every mix below says where it came from and when.

import type { AssetClass, Mix } from "./types";

export const DEFAULTS_AS_OF = "2026-12-15";

/** Whitespace-separated tickers → array (keeps the lists dense and greppable). */
const t = (s: string): string[] => s.trim().split(/\s+/);

/** Build a mix from rough percentages; normalized so it sums to exactly 1 (within float error). */
function mix(parts: Mix): Mix {
  const total = Object.values(parts).reduce((a, b) => a + (b ?? 0), 0);
  const out: Mix = {};
  for (const [k, v] of Object.entries(parts) as [AssetClass, number][]) if (v > 0) out[k] = v / total;
  return out;
}

/** Tickers that map to a single class. Exported for tests (each ticker must appear in exactly one list). */
export const TICKER_LISTS: Readonly<Record<Exclude<AssetClass, "private">, readonly string[]>> = {
  cash: [
    // Plaid's ticker for a plain USD cash position, and Fidelity's core-cash placeholder.
    ...t("CUR:USD FCASH"),
    // Fidelity money market funds.
    ...t("SPAXX FDRXX FZFXX SPRXX FZDXX FTEXX FDLXX FIGXX"),
    // Vanguard money market funds (VYFXX = New York muni, VCTXX = California muni, VMSXX = national muni).
    ...t("VMFXX VMRXX VUSXX VMSXX VYFXX VCTXX"),
    // Schwab money funds (SWKXX = California muni, SWWXX = AMT tax-free).
    ...t("SWVXX SNAXX SNVXX SWGXX SNOXX SNSXX SWTXX SWWXX SWKXX"),
    // Other large money funds: T. Rowe Price government / US Treasury, Goldman Sachs Financial Square Government.
    ...t("PRRXX PRTXX FGTXX"),
    // Treasury-bill and floating-rate Treasury ETFs, maturities ≤ 1 year (2-year+ Treasuries are bonds).
    ...t("SGOV BIL VBIL SHV USFR TFLO TBIL BILS XBIL OBIL GBIL CLIP BILZ XHLF XONE TBLL"),
    // BOXX: box-spread options that synthesize a T-bill-like return; behaves like cash, not equity or bonds.
    "BOXX",
  ],
  us_stocks: [
    // Total market / large blend ETFs.
    ...t("VTI VOO SPY IVV SPLG SPYM ITOT SCHB SCHX SCHK IWB IWV VV VONE VTHR SPTM DFAU DFUS AVUS DFAC FNDX PRF ESGU ESGV SUSA"),
    ...t("RSP DIA OEF XLG MGC IWY QQQ QQQM ONEQ"),
    // Growth / value / size.
    ...t("VUG VTV SCHG SCHV IWF IWD IVW IVE SPYG SPYV VOOG VOOV MGK MGV VONG VONV IUSG IUSV FBCG AVLV DFLV DFUV"),
    ...t("VO VB VXF VBR VBK VOE VOT IWR IWM IWO IWN IJH IJR IJK IJJ IJS IJT MDY SPMD SPSM SCHA SCHM VTWO AVUV DFAS DFAT FNDA"),
    // Dividend / income / factor.
    ...t("SCHD VIG VYM DGRO DGRW DLN NOBL HDV DVY SDY SPHD SPYD JEPI JEPQ COWZ MOAT MTUM QUAL USMV VLUE SIZE SPLV SPHQ FDVV"),
    // Sector SPDRs (XLRE is real estate), Vanguard and Fidelity sector ETFs.
    ...t("XLK XLF XLV XLE XLI XLY XLP XLU XLB XLC"),
    ...t("VGT VHT VFH VDE VIS VCR VDC VPU VAW VOX FTEC FHLC FNCL FENY FIDU FDIS FSTA FUTY FMAT FCOM"),
    // Industry / theme ETFs that hold (almost entirely) US companies.
    ...t("SMH SOXX IGV IYW IYH IYF IBB XBI KRE KBE XHB ITB XOP OIH XRT IYT JETS PAVE CIBR HACK SKYY ARKK"),
    // Aerospace & defense (SHLD is Global X Defense Tech; classified US by product decision).
    ...t("ITA PPA XAR SHLD"),
    // Fidelity index and popular active US funds.
    ...t("FZROX FSKAX FXAIX FNILX FZIPX FSMDX FSSNX FSMAX FSPGX FLCOX FNCMX FCNTX FBGRX FDGRX FMAGX FSELX FSPTX"),
    // Vanguard index and popular active US funds.
    ...t("VTSAX VTSMX VITSX VFIAX VFINX VINIX VIIIX VIGAX VVIAX VLCAX VIMAX VSMAX VEXAX VSIAX VSGAX VMVAX VMGMX"),
    ...t("VDADX VHYAX VITAX VHCIX VPMAX VPMCX VWUSX VWNFX VWNDX VDIGX VTCLX VTMSX"),
    // Schwab index funds; T. Rowe Price Blue Chip Growth.
    ...t("SWTSX SWPPX SWLGX SWSSX SWMCX SNXFX SFLNX TRBCX"),
  ],
  intl_stocks: [
    // Total international / developed / emerging ETFs.
    ...t("VXUS IXUS VEU ACWX VEA IEFA EFA SCHF SPDW IDEV HEFA DBEF EFV EFG IQLT IMTM EFAV IVLU FNDF FNDC"),
    ...t("VSS SCZ SCHC AVDE AVDV DFAI DFIV DFIS VWO IEMG EEM SCHE SPEM AVEM DFAE DFEV EMXC EEMV FNDE"),
    // Regional.
    ...t("VGK IEUR EZU FEZ HEDJ VPL IPAC"),
    // International dividend.
    ...t("VIGI VYMI IDV SCHY DGS DLS"),
    // Single country.
    ...t("EWJ DXJ FLJP EWU EWG EWQ EWI EWP EWD EWN EWL EWO EWK EDEN NORW GREK EPOL TUR EIS KSA"),
    ...t("INDA INDY EPI SMIN MCHI FXI GXC ASHR KWEB CQQQ EWH EWS EWY EWT EWM THD EIDO EPHE VNM EWA ENZL"),
    ...t("EWC EWZ EWW ECH EPU ARGT EZA"),
    // Fidelity index funds.
    ...t("FZILX FTIHX FSPSX FSGGX FPADX"),
    // Vanguard index and popular active funds.
    ...t("VTIAX VGTSX VTSNX VFWAX VTMGX VEMAX VFSAX VEUSX VPADX VTRIX VWIGX VWILX VINEX"),
    // Schwab.
    ...t("SWISX SFNNX"),
  ],
  bonds: [
    // Total / aggregate (international bonds are still bonds).
    ...t("BND AGG IUSB SCHZ SPAB FBND BNDX IAGG BWX IGOV EMB VWOB EMLC PCY"),
    // Treasuries beyond one year.
    ...t("VGSH SCHO SHY SPTS UTWO UTHR VGIT SCHR IEI IEF SPTI UTEN GOVT VGLT SCHQ TLH TLT SPTL EDV ZROZ"),
    // Inflation-protected.
    ...t("TIP SCHP VTIP STIP SPIP"),
    // Corporate, mortgage, broad short/intermediate/long.
    ...t("VCSH VCIT VCLT LQD IGSB IGIB USIG SPSB SPIB SPLB SCHI SCHJ BSV BIV BLV ISTB VMBS MBB"),
    // High yield and loans.
    ...t("HYG JNK USHY SHYG SJNK SPHY ANGL FALN BKLN SRLN"),
    // Ultrashort credit / floating-rate corporate / CLO: bonds, not cash (credit risk, can lose value).
    ...t("JPST MINT ICSH FLOT FLRN NEAR GSY PULS VUSB JAAA"),
    // Municipal.
    ...t("MUB VTEB SUB SHM TFI HYD HYMB CMF NYF"),
    // Preferred stock: fixed-income-like hybrids; grouped with bonds.
    ...t("PFF PGX"),
    // Fidelity bond funds.
    ...t("FXNAX FUAMX FNBGX FUMBX FIPDX FTBFX FBNDX FTHRX"),
    // Vanguard bond funds.
    ...t("VBTLX VBMFX VBIRX VBILX VBLAX VTABX VFSUX VFIDX VWEAX VAIPX VIPSX VTAPX VFIRX VFIUX VUSUX"),
    ...t("VWIUX VWITX VWLUX VWSUX"),
    // Schwab.
    ...t("SWAGX SWRSX"),
  ],
  real_estate: [
    // REIT funds (VNQI, REET, RWO hold non-US property; still real estate).
    ...t("VNQ VNQI SCHH XLRE IYR FREL USRT RWR ICF REET RWO REM MORT"),
    ...t("FSRNX FRESX VGSLX VGSIX VGSNX"),
    // Largest REIT common stocks (equity and mortgage REITs).
    ...t("O PLD AMT EQIX SPG PSA WELL DLR VICI CCI EXR AVB EQR IRM SBAC VTR ARE INVH MAA ESS UDR CPT"),
    ...t("KIM REG FRT HST BXP GLPI WPC CUBE ELS SUI AMH LAMR NNN STAG REXR EGP COLD OHI ADC KRG VNO SLG EPR WY"),
    ...t("NLY AGNC STWD BXMT"),
  ],
  crypto: [
    // Spot bitcoin ETFs (BTC = Grayscale Bitcoin Mini Trust) and the futures-based BITO.
    ...t("IBIT FBTC GBTC BTC BITB ARKB HODL BRRR EZBC BTCO BTCW BITO"),
    // Spot ether ETFs (ETH = Grayscale Ethereum Mini Trust).
    ...t("ETHA FETH ETHE ETH ETHW EZET QETH ETHV"),
    // Crypto assets as "<code>-USD" (stablecoins are listed as crypto: issuer and depeg risk, not bank cash).
    ...t("BTC-USD ETH-USD XMR-USD SOL-USD XRP-USD ADA-USD DOGE-USD LTC-USD BCH-USD DOT-USD AVAX-USD LINK-USD"),
    ...t("ATOM-USD XLM-USD TRX-USD BNB-USD SHIB-USD ZEC-USD ALGO-USD USDC-USD USDT-USD"),
  ],
  other: [
    // Precious metals.
    ...t("GLD IAU GLDM SGOL AAAU BAR IAUM SLV SIVR PPLT PALL"),
    // Broad commodities and single commodities.
    ...t("PDBC DBC GSG BCI COMT DJP DBA USO UNG CPER"),
    // Managed futures.
    ...t("DBMF KMLM CTA WTMF"),
  ],
};

/** Approximate US share of global equity indexes (FTSE Global All Cap ~62%, MSCI ACWI ~64%, MSCI World ~72%; late 2025–2026). */
const GLOBAL_FTSE = mix({ us_stocks: 62, intl_stocks: 38 });
const GLOBAL_MSCI_ACWI = mix({ us_stocks: 64, intl_stocks: 36 });

/** Stock/bond fund with stocks split ~60% US / 40% international (Vanguard LifeStrategy policy; iShares AOx roughly the same). */
const stockBond = (stock: number) => mix({ us_stocks: stock * 0.6, intl_stocks: stock * 0.4, bonds: 100 - stock });

/** Funds that hold more than one class. Exported for tests. */
export const MIX_TICKERS: Readonly<Record<string, Mix>> = {
  // Global equity.
  VT: GLOBAL_FTSE,
  VTWAX: GLOBAL_FTSE,
  ACWI: GLOBAL_MSCI_ACWI,
  SPGM: GLOBAL_MSCI_ACWI,
  URTH: mix({ us_stocks: 72, intl_stocks: 28 }), // MSCI World: developed markets only.

  // Vanguard Target Retirement (Investor shares). Basis: holdings as of 2026-09-30 from the funds' N-CSR as tabulated at
  // https://www.crowdfundedwealth.com/articles/target-date-funds-2026-vanguard-target-retirement-glide-path-stock-bond-mix-by-year-n-csr
  // (Total Stock Market → US, Total International Stock → intl, remainder → bonds). Drifts quarterly along the glide path.
  VTINX: mix({ us_stocks: 18.6, intl_stocks: 12.7, bonds: 68.7 }), // Income
  VTWNX: mix({ us_stocks: 19.7, intl_stocks: 13.5, bonds: 66.8 }), // 2020
  VTTVX: mix({ us_stocks: 28.5, intl_stocks: 19.2, bonds: 52.3 }), // 2025
  VTHRX: mix({ us_stocks: 35.2, intl_stocks: 23.7, bonds: 41.1 }), // 2030
  VTTHX: mix({ us_stocks: 40.1, intl_stocks: 27.0, bonds: 32.9 }), // 2035
  VFORX: mix({ us_stocks: 44.7, intl_stocks: 29.9, bonds: 25.4 }), // 2040
  VTIVX: mix({ us_stocks: 49.1, intl_stocks: 33.0, bonds: 17.9 }), // 2045
  VFIFX: mix({ us_stocks: 53.7, intl_stocks: 36.0, bonds: 10.3 }), // 2050
  VFFVX: mix({ us_stocks: 54.6, intl_stocks: 36.4, bonds: 9.0 }), // 2055
  VTTSX: mix({ us_stocks: 54.6, intl_stocks: 36.4, bonds: 9.0 }), // 2060
  VLXVX: mix({ us_stocks: 54.6, intl_stocks: 36.4, bonds: 9.0 }), // 2065
  VSVNX: mix({ us_stocks: 54.7, intl_stocks: 36.3, bonds: 9.0 }), // 2070

  // Fidelity Freedom Index (Investor class). Basis: Fidelity quarterly fund reviews, 2026-06-30 (2040) and 2026-09-30
  // (2030, 2050). 2035 and 2045 are interpolated; 2055–2070 assumed equal to 2050 (glide path already at max equity).
  // Retirement (FIKFX), 2020 and 2025 left out: no current allocation found.
  FXIFX: mix({ us_stocks: 34.4, intl_stocks: 22.4, bonds: 43.2 }), // 2030
  FIHFX: mix({ us_stocks: 41.0, intl_stocks: 27.2, bonds: 31.8 }), // 2035 (interpolated)
  FBIFX: mix({ us_stocks: 47.5, intl_stocks: 31.9, bonds: 20.6 }), // 2040
  FIOFX: mix({ us_stocks: 51.6, intl_stocks: 34.1, bonds: 14.3 }), // 2045 (interpolated)
  FIPFX: mix({ us_stocks: 55.8, intl_stocks: 36.4, bonds: 7.8 }), // 2050
  FDEWX: mix({ us_stocks: 55.8, intl_stocks: 36.4, bonds: 7.8 }), // 2055
  FDKLX: mix({ us_stocks: 55.8, intl_stocks: 36.4, bonds: 7.8 }), // 2060
  FFIJX: mix({ us_stocks: 55.8, intl_stocks: 36.4, bonds: 7.8 }), // 2065
  FRBVX: mix({ us_stocks: 55.8, intl_stocks: 36.4, bonds: 7.8 }), // 2070

  // Schwab Target 2050 Index: ~89% equity / 10% fixed income / ~1% cash after the Feb 2026 annual reset;
  // US/intl split from AAII's fund summary (~60% / ~29.5%). Other Schwab Target Index vintages left out (no data found).
  SWYMX: mix({ us_stocks: 60, intl_stocks: 29, bonds: 10, cash: 1 }),

  // Vanguard LifeStrategy: fixed stock/bond targets (20/80, 40/60, 60/40, 80/20).
  VASIX: stockBond(20), // Income
  VSCGX: stockBond(40), // Conservative Growth
  VSMGX: stockBond(60), // Moderate Growth
  VASGX: stockBond(80), // Growth

  // Vanguard Balanced Index: 60% CRSP US Total Market / 40% US aggregate bonds.
  VBIAX: mix({ us_stocks: 60, bonds: 40 }),
  VBINX: mix({ us_stocks: 60, bonds: 40 }),
  // Vanguard Wellington (~65/35, small foreign-stock sleeve) and Wellesley Income (~38/62); approximate, 2025–2026.
  VWELX: mix({ us_stocks: 58, intl_stocks: 7, bonds: 35 }),
  VWENX: mix({ us_stocks: 58, intl_stocks: 7, bonds: 35 }),
  VWINX: mix({ us_stocks: 34, intl_stocks: 4, bonds: 62 }),
  VWIAX: mix({ us_stocks: 34, intl_stocks: 4, bonds: 62 }),

  // iShares Core allocation ETFs: 30/70, 40/60, 60/40, 80/20 stock/bond targets; stocks ~60% US / 40% intl.
  AOK: stockBond(30),
  AOM: stockBond(40),
  AOR: stockBond(60),
  AOA: stockBond(80),
};

/** Ticker → class (or mix). Covers what US investors commonly hold. Tickers normalized: upper case, "." for share classes. */
export const DEFAULT_TICKERS: Record<string, AssetClass | Mix> = (() => {
  const out: Record<string, AssetClass | Mix> = {};
  for (const [cls, list] of Object.entries(TICKER_LISTS) as [AssetClass, readonly string[]][]) for (const k of list) out[k] = cls;
  for (const [k, m] of Object.entries(MIX_TICKERS)) out[k] = m;
  return out;
})();

/**
 * US-listed common stocks / ADRs of companies headquartered or domiciled outside the US (so a plain "equity" defaults to
 * intl_stocks). S&P 500 members that are only re-domiciled abroad (Accenture, Medtronic, Linde, Chubb, Eaton, Aon, NXP…)
 * are left out: index providers count them as US, and so do most investors.
 */
export const FOREIGN_STOCKS: ReadonlySet<string> = new Set([
  // Europe and UK.
  ...t("ASML SAP NVO NVS AZN GSK SNY UL BUD DEO BTI HSBC BCS LYG NWG DB ING SAN BBVA UBS PHG STLA RACE NOK ERIC"),
  ...t("SHEL BP TTE EQNR E RELX ARGX GMAB ARM SPOT LOGI ALC NGG VOD TEF SNN AER ICLR FLUT"),
  // Japan.
  ...t("TM HMC SONY MUFG SMFG MFG NMR IX TAK"),
  // Greater China.
  ...t("TSM UMC ASX BABA PDD JD BIDU NTES TCOM LI NIO XPEV BEKE TME ZTO HTHT BILI FUTU TAL EDU"),
  // Korea, India, Southeast Asia.
  ...t("KB SHG PKX INFY WIT HDB IBN RDY MMYT SE GRAB"),
  // Canada.
  ...t("SHOP RY TD BNS BMO CM ENB TRP CNQ SU CVE CNI CP BN BAM MFC SLF NTR TRI CCJ FNV WPM AEM TECK BCE TU QSR"),
  // Australia.
  ...t("BHP RIO"),
  // Israel.
  ...t("TEVA CHKP NICE WIX MNDY"),
  // Latin America.
  ...t("MELI NU ITUB BBD PBR VALE ABEV ERJ SQM AMX FMX CX"),
]);

/** TSP: G → cash, F → bonds, C and S → US stocks, I → international stocks. */
const tsp = (g: number, f: number, c: number, s: number, i: number) => mix({ cash: g, bonds: f, us_stocks: c + s, intl_stocks: i });

/**
 * TSP funds. L Fund targets are for the quarter beginning October 2026 (L Funds reset quarterly: Jan/Apr/Jul/Oct).
 * Official source: https://www.tsp.gov/funds-lifecycle/ (refuses automated access); figures as transcribed from it at
 * https://www.crowdfundedwealth.com/articles/tsp-l-funds-2026-allocations-assets-frtib-data (read 2026-11-11), cross-checked
 * against fedratecalc.com's per-fund pages (L Income, L 2030, L 2040, L 2050, L 2055, L 2075 agree).
 */
export const TSP_FUNDS: Record<string, Mix> = {
  "TSP:G": { cash: 1 },
  "TSP:F": { bonds: 1 },
  "TSP:C": { us_stocks: 1 },
  "TSP:S": { us_stocks: 1 },
  "TSP:I": { intl_stocks: 1 },
  // L Funds: tsp(G, F, C, S, I) in percent.
  "TSP:LINCOME": tsp(66.37, 5.38, 14.69, 3.67, 9.89),
  "TSP:L2030": tsp(41.73, 5.77, 27.3, 6.82, 18.38),
  "TSP:L2035": tsp(27.89, 6.17, 34.29, 8.57, 23.08),
  "TSP:L2040": tsp(21.6, 6.65, 37.31, 9.33, 25.11),
  "TSP:L2045": tsp(16.34, 6.91, 39.91, 9.98, 26.86),
  "TSP:L2050": tsp(11.5, 6.75, 42.51, 10.63, 28.61),
  "TSP:L2055": tsp(0.57, 0.43, 51.48, 12.87, 34.65),
  "TSP:L2060": tsp(0.5, 0.5, 51.48, 12.87, 34.65),
  "TSP:L2065": tsp(0.44, 0.56, 51.48, 12.87, 34.65),
  "TSP:L2070": tsp(0.36, 0.64, 51.48, 12.87, 34.65),
  "TSP:L2075": tsp(0.36, 0.64, 51.48, 12.87, 34.65),
};

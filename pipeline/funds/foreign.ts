// Sectors for companies that don't file with the SEC, so have no industry code there: the
// largest ones by hand, the rest by plain words in the name ("… Bank", "… Pharmaceutical").
// A name whose words point to two different sectors stays unclassified.

import { normalizeName, type Sector } from "../../src/core/lookthrough/sectors";

const FORMS = new Set(
  "ASA AB SPA OYJ ABP AKTIENGESELLSCHAFT AKTIEBOLAG KGAA BHD PJSC SAB CV NYRT TBK PT PCL QPSC KSCP SAKP AS S ADA SCA PUBL ANO SME PPE BM UNITS H".split(
    " ",
  ),
);
/** normalizeName, minus the legal forms other countries use. */
export function foreignKey(name: string): string {
  const w = normalizeName(name).split(" ");
  while (w.length > 1 && (FORMS.has(w.at(-1)!) || ["A", "DE", "CO", "AND"].includes(w.at(-1)!))) w.pop();
  return normalizeName(w.join(" "));
}

const BY_HAND: Partial<Record<Sector, string>> = {
  tech: `Samsung Electronics; MediaTek; Tokyo Electron; Delta Electronics; Kioxia Holdings; Keyence; Hon Hai Precision Industry;
    Murata Manufacturing; SK Square; Xiaomi; Hoya; Nokia; ASM International; Constellation Software; Samsung Electro Mechanics; Elite Material;
    Fujitsu; NEC; TDK; STMicroelectronics; Renesas Electronics; Accton Technology; Disco; Unimicron Technology; Fujifilm Holdings;
    Telefonaktiebolaget LM Ericsson; Tata Consultancy Services; Ibiden; Yageo; Quanta Computer; Delta Electronics Thailand; Lenovo Group; Chroma ATE;
    Asia Vital Components; Hexagon; Capgemini; Halma; Lasertec; Wiwynn; Asustek Computer; BE Semiconductor Industries; Wistron; Samsung SDI;
    Dassault Systemes; Logitech International; Aspeed Technology; HCL Technologies; Nordic Semiconductor; Atea; Kitron; Link Mobility Group Holding; Bittium`,
  communication: `Tencent Holdings; SoftBank Group; Bharti Airtel; KDDI; Nintendo; SoftBank; Vodafone Group; NTT; Singapore Telecommunications;
    Publicis Groupe; Saudi Telecom; Naver; Emirates Telecommunications Group; Koninklijke KPN; Cellnex Telecom; Kuaishou Technology; Universal Music Group;
    Telefonica; BT Group; Telecom Italia; Informa`,
  health: `Roche Holding; EssilorLuxottica; Bayer; Lonza Group; CSL; Galderma Group; Sandoz Group; UCB; Otsuka Holdings; Daiichi Sankyo;
    Chugai Pharmaceutical; Astellas Pharma; Sun Pharmaceutical Industries; Merck KGaA; Terumo; Celltrion; Wuxi Biologics Cayman; Innovent Biologics;
    Siemens Healthineers`,
  staples: `Nestle; British American Tobacco; LOreal; Danone; Japan Tobacco; Alimentation Couche Tard; Reckitt Benckiser Group; Tesco;
    Koninklijke Ahold Delhaize; Woolworths Group; Ajinomoto; Imperial Brands; Seven and i Holdings; Loblaw; Heineken; Chocoladefabriken Lindt and Spruengli;
    Coles Group; Fomento Economico Mexicano; Aeon; Hindustan Unilever; Kao; Essity; Kweichow Moutai; Kerry Group; Asahi Group Holdings; Kirin Holdings;
    Pernod Ricard; Wal Mart de Mexico; Mowi; Orkla; Salmar; P F Bakkafrost; Leroy Seafood Group; Austevoll Seafood`,
  discretionary: `LVMH Moet Hennessy Louis Vuitton; Cie Financiere Richemont; Fast Retailing; Industria de Diseno Textil; Wesfarmers; Meituan;
    Panasonic Holdings; Hermes International; Prosus; Compass Group; BYD; Ferrari; Mercedes Benz Group; Naspers; Dollarama; Hyundai Motor;
    Mahindra and Mahindra; Adidas; Bridgestone; Cie Generale des Etablissements Michelin; Aristocrat Leisure; Kering; Suzuki Motor; Next;
    Bayerische Motoren Werke; Oriental Land; Kia; Denso; Asics; Maruti Suzuki India; Titan; Hyundai Mobis; Bandai Namco Holdings;
    Geely Automobile Holdings; Zomato; Pop Mart International Group; Amadeus IT Group; Europris; SATS`,
  industrials: `Siemens; Schneider Electric; Rolls Royce Holdings; Airbus; Safran; Siemens Energy; Recruit Holdings; Mitsubishi; BAE Systems; Atlas Copco;
    Itochu; Mitsubishi Heavy Industries; Mitsui; Mitsubishi Electric; Volvo; Deutsche Post; Rheinmetall; Marubeni; Cie de Saint Gobain; Sumitomo;
    DSV; Fujikura; Daikin Industries; Prysmian; Komatsu; Legrand; Sandvik; Fanuc; Assa Abloy; Experian; Contemporary Amperex Technology; Transurban Group;
    Ferrovial; Toyota Tsusho; Daimler Truck Holding; Larsen and Toubro; Leonardo; Leonardo Societa Per Azioni; Thales; CK Hutchison Holdings; Epiroc; Techtronic Industries;
    East Japan Railway; SMC; ACS Actividades de Construccion y Servicios; MTU Aero Engines; Geberit; Bombardier; Aena; Central Japan Railway;
    Hanwha Aerospace; Doosan Enerbility; VAT Group; SGS; Saab; Schindler Holding; Brambles; Samsung C and T; Wolters Kluwer; Kone; Secom;
    International Container Terminal Services; Kubota; Alfa Laval; WSP Global; IHI; Wartsila; Ebara; Computershare; Nippon Yusen; Nidec; Bharat Electronics;
    Kingspan Group; AP Moller Maersk; Kajima; Babcock International Group; Korea Aerospace Industries; LIG DefenseandAerospace; LIG Defense and Aerospace; Hensoldt;
    Dassault Aviation; Aselsan Elektronik Sanayi ve Ticaret Anonim Sirketi; Hanwha Systems; CSG; Qinetiq Group; TKMS; Chemring Group; Exail Technologies;
    Electro Optic Systems Holdings; Kraken Robotics; DroneShield; Austal; Tomra Systems; Kongsberg Maritime; Hoegh Autoliners; Wallenius Wilhelmsen;
    AutoStore Holdings; MPC Container Ships; Wilh Wilhelmsen Holding; Norconsult; Norwegian Air Shuttle; Stolt Nielsen; Cadeler; Odfjell; Norbit`,
  financials: `Banco Bilbao Vizcaya Argentaria; Allianz; UniCredit; BNP Paribas; DBS Group Holdings; Intesa Sanpaolo; Zurich Insurance Group; AIA Group;
    Investor; Brookfield; AXA; ANZ Group Holdings; Muenchener Rueckversicherungs Gesellschaft AG in Muenchen; Oversea Chinese Banking; Societe Generale;
    Hong Kong Exchanges and Clearing; Macquarie Group; Deutsche Boerse; Ping An Insurance Group Co of China; CaixaBank; London Stock Exchange Group;
    Standard Chartered; Swiss Re; Generali; Daiichi Life Group; 3i Group; Sompo Holdings; MS and AD Insurance Group Holdings; Power Corp of Canada;
    Skandinaviska Enskilda Banken; Bank Leumi Le Israel; Swiss Life Holding; KBC Group; Bank Hapoalim; FirstRand; Kuwait Finance House; Resona Holdings;
    Commerzbank; Adyen; Sampo; QBE Insurance Group; Sumitomo Mitsui Trust Group; AIB Group; NN Group; Japan Post Holdings; BOC Hong Kong Holdings;
    Svenska Handelsbanken; Legal and General Group; Helvetia Baloise Holding; Credit Agricole; Julius Baer Group; EQT; Partners Group Holding;
    Hannover Rueck; Samsung Life Insurance; CIMB Group Holdings; Euronext; Ageas; B3 SA Brasil Bolsa Balcao; BAWAG Group; Singapore Exchange;
    Industrivarden; Suncorp Group; T and D Holdings; PICC Property and Casualty; Storebrand; Aker; B2 Impact; Swedbank; Powszechna Kasa Oszczednosci Bank Polski`,
  materials: `Rio Tinto; Air Liquide; Shin Etsu Chemical; Anglo American; Vale; BASF; Holcim; Sika; Grupo Mexico; Zijin Mining Group; Givaudan;
    Heidelberg Materials; Nan Ya Plastics; Novonesis Novozymes; Saudi Arabian Mining; Fortescue; Nippon Steel; DSM Firmenich; Valterra Platinum;
    Northern Star Resources; First Quantum Minerals; Antofagasta; Lundin Mining; Tata Steel; Evolution Mining; UltraTech Cement; Hindalco Industries;
    Resonac Holdings; South32; Nitto Denko; Boliden; UPM Kymmene; Norsk Hydro; Elkem; Elopak`,
  energy: `Reliance Industries; Saudi Arabian Oil; Petroleo Brasileiro; Repsol; Orlen; Eneos Holdings; China Shenhua Energy; Inpex; Santos;
    Tourmaline Oil; Neste; China Petroleum and Chemical; PTT; Aker BP; Subsea 7; Var Energi; TGS; DOF Group; Aker Solutions; BlueNord; Odfjell Drilling;
    DNO; BW Offshore; Paratus Energy Services; BW Energy`,
  utilities: `Iberdrola; Enel; Engie; RWE; SSE; Fortis; Veolia Environnement; NTPC; Tenaga Nasional; Terna Rete Elettrica Nazionale; CLP Holdings;
    Naturgy Energy Group; EDP; Kansai Electric Power; Endesa; Axia Energia; Snam; Scatec`,
  realestate: `Goodman Group; Mitsubishi Estate; Mitsui Fudosan; Sun Hung Kai Properties; Emaar Properties; Segro; Vonovia; Daiwa House Industry;
    Unibail Rodamco Westfield; Sumitomo Realty and Development; Scentre Group; PPI Public Property Invest; Entra`,
};

const TABLE = new Map<string, Sector>();
for (const [s, names] of Object.entries(BY_HAND))
  for (const n of names.split(";")) if (n.trim()) TABLE.set(foreignKey(n.replace(/\s+/g, " ").trim()), s as Sector);

const WORDS: [Sector, RegExp][] = [
  [
    "financials",
    /\b(BANK|BANKING|BANCO|BANCA|BANQUE|SPAREBANK|FINANCIAL|FINANCE|INSURANCE|ASSURANCE|FORSIKRING|REINSURANCE|SECURITIES|TAKAFUL|LEASING)\b/,
  ],
  ["realestate", /\b(REIT|PROPERTIES|REAL ESTATE|REALTY|FUDOSAN|LOGISTICS TRUST|RESIDENTIAL)\b/],
  ["health", /\b(PHARMA\w*|BIOLOGICS|BIOTECH\w*|BIOPHARMA\w*|MEDICAL|HEALTHCARE|HOSPITALS?|LABORATORIES|THERAPEUTICS|DIAGNOSTICS)\b/],
  ["tech", /\b(SEMICONDUCTORS?|ELECTRONICS?|SOFTWARE|COMPUTERS?|MICROELECTRONICS|OPTOELECTRONICS)\b/],
  ["communication", /\b(TELECOM\w*|COMMUNICATIONS|MEDIA|ENTERTAINMENT|BROADCASTING|GAMES|GAMING)\b/],
  ["energy", /\b(PETROLEUM|PETROLEO|OIL|OILFIELD|COAL|DRILLING)\b/],
  ["utilities", /\b(ELECTRIC POWER|POWER GRID|WATER|UTILITIES|ENERGIA|POWER GENERATION|HYDROPOWER|TOKYO GAS|OSAKA GAS)\b/],
  [
    "materials",
    /\b(STEEL|CEMENT|CHEMICALS?|PETROCHEMICALS?|MINING|MINERALS|GOLD|METALS?|COPPER|LITHIUM|ALUMINI?UM|PAPER|FERTILI[SZ]ERS?)\b/,
  ],
  ["staples", /\b(FOODS?|BEVERAGES?|BREWER(Y|IES)|DAIRY|TOBACCO|SEAFOOD|SUPERMARKETS?|LIQUOR)\b/],
  ["discretionary", /\b(MOTORS?|AUTOMOBILES?|AUTOMOTIVE|HOTELS?|APPAREL|TEXTILES?|RESORTS?|JEWELL?ERY|TYRES?|RESTAURANTS?)\b/],
  [
    "industrials",
    /\b(CONSTRUCTION|ENGINEERING|AIRLINES?|AIRWAYS|RAILWAYS?|SHIPPING|LOGISTICS|HEAVY INDUSTRIES|MACHINERY|AIRPORTS?|AEROSPACE|DEFEN[CS]E|SHIPBUILDING|TRANSPORT\w*)\b/,
  ],
];

export function foreignSector(name: string): Sector {
  const hit = TABLE.get(foreignKey(name));
  if (hit) return hit;
  const n = normalizeName(name);
  const found = WORDS.filter(([, re]) => re.test(n));
  return found.length === 1 ? found[0][0] : "unknown";
}

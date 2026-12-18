# CSV fixtures

Every file here is **synthetic**. The layouts imitate the "positions" downloads from Fidelity,
E\*TRADE, Schwab, Vanguard and a generic HSA site, written from memory of those formats so the
parser can be tested. All values are made up: round quantities and prices, fake account numbers
(`X12345678`, `...123`), and placeholder disclaimer text. None of it is anyone's real data.

| File                        | Imitates                                                                                                       |
| --------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `fidelity-positions.csv`    | Fidelity "Portfolio_Positions" (BOM, two accounts, core money market `**` rows, Pending Activity, footer text) |
| `etrade-positions.csv`      | E\*TRADE portfolio download (account summary preamble, `CASH` and `TOTAL` rows)                                |
| `schwab-positions.csv`      | Schwab "All-Accounts" positions (one section per account, `Cash & Cash Investments`, `Account Total`)          |
| `vanguard-positions.csv`    | Vanguard download (positions table followed by a transactions table)                                           |
| `generic-hsa-positions.csv` | An unknown site: title lines, then a simple table                                                              |

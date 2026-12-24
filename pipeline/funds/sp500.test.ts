import { expect, test } from "bun:test";
import { parseSp500, withClasses } from "./sp500";

test("reads the members table only, and adds other share classes", () => {
  const wiki = `{| class="wikitable" id="constituents"
|-
|| {{NyseSymbol|ACME.A}}
|| [[Acme]]
|-
|| {{BZX link|CBOE}}
|-
|| {{NasdaqSymbol|BETA}}
|}
== Changes ==
|| {{NyseSymbol|GONE}}
|}`;
  expect(parseSp500(wiki)).toEqual(["ACME.A", "CBOE", "BETA"]);
  expect(parseSp500("nothing here")).toEqual([]);
  expect(withClasses(["ACME.A", "NEW"], new Map([["ACME.A", ["ACME.A", "ACME.B"]]]))).toEqual(["ACME.A", "ACME.B", "NEW"]);
});

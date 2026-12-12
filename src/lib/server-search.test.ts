import { describe, expect, it } from "vitest";
import { serverSearchFilters } from "./server-search";

describe("serverSearchFilters", () => {
  it("combines words across server fields and accepts Arabic and Persian numbers", () => {
    expect(serverSearchFilters("أحمد ۱۲ أحمد", ["name", "code"])).toEqual([
      'name.imatch."أحمد",code.imatch."أحمد"',
      'name.imatch."[1١۱][2٢۲]",code.imatch."[1١۱][2٢۲]"',
    ]);
    expect(serverSearchFilters("   ", ["name"])).toEqual([]);
  });

  it("quotes punctuation for PostgREST while escaping SQL regex metacharacters", () => {
    expect(serverSearchFilters('A,(B)*"C"\\D', ["notes"])).toEqual([
      String.raw`notes.imatch."A,\\(B\\)\\*\"C\"\\\\D"`,
    ]);
  });

  it("matches valid large bigint document numbers without rounding or overflow", () => {
    expect(serverSearchFilters("٠٩٢٢٣٣٧٢٠٣٦٨٥٤٧٧٥٨٠٧", ["display_number"], "number")[0]).toContain(
      "number.eq.9223372036854775807",
    );
    expect(
      serverSearchFilters("9223372036854775808", ["display_number"], "number")[0],
    ).not.toContain("number.eq.");
  });
});

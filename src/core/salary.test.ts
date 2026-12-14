import { describe, expect, it } from "vitest";
import { chooseSalary } from "@/core/salary";

const profile = {
  salary: {
    TRY: { net: 100000, gross: 130000 },
    USD: { net: 60000, gross: 90000 },
    EUR: { net: 55000, gross: 80000 },
  },
};

describe("chooseSalary", () => {
  it("TRY without basis uses net, monthly", () => {
    expect(chooseSalary(profile, { currency: "TRY" })).toEqual({
      ok: true,
      currency: "TRY",
      basis: "net",
      period: "monthly",
      amount: 100000,
    });
  });

  it("USD without basis uses gross, yearly", () => {
    expect(chooseSalary(profile, { currency: "USD" })).toEqual({
      ok: true,
      currency: "USD",
      basis: "gross",
      period: "yearly",
      amount: 90000,
    });
  });

  it("explicit net for USD uses net", () => {
    expect(chooseSalary(profile, { currency: "USD", basis: "net" })).toMatchObject({ basis: "net", amount: 60000 });
  });

  it("yearly USD asked monthly divides by 12", () => {
    expect(chooseSalary(profile, { currency: "USD", period: "monthly" })).toMatchObject({
      period: "monthly",
      amount: 7500,
    });
  });

  it("monthly TRY asked yearly multiplies by 12", () => {
    expect(chooseSalary(profile, { currency: "TRY", period: "yearly" })).toMatchObject({
      period: "yearly",
      amount: 1200000,
    });
  });

  it("rounds the converted amount to an integer", () => {
    expect(chooseSalary(profile, { currency: "EUR", period: "monthly" })).toMatchObject({ amount: 6667 });
  });

  it("range adds 15% on top", () => {
    expect(chooseSalary(profile, { currency: "USD", range: true })).toMatchObject({
      amount: 90000,
      min: 90000,
      max: 103500,
    });
  });

  it("country DE without currency gives EUR", () => {
    expect(chooseSalary(profile, { currency: null, country: "DE" })).toMatchObject({ currency: "EUR", amount: 80000 });
  });

  it("country TR without currency gives TRY", () => {
    expect(chooseSalary(profile, { currency: null, country: "TR" })).toMatchObject({ currency: "TRY" });
  });

  it("explicit currency wins over country", () => {
    expect(chooseSalary(profile, { currency: "USD", country: "DE" })).toMatchObject({ currency: "USD" });
  });

  it("GB without currency falls back to USD", () => {
    expect(chooseSalary(profile, { currency: null, country: "GB" })).toMatchObject({ currency: "USD" });
  });

  it("currency GBP is unsupported", () => {
    expect(chooseSalary(profile, { currency: "GBP" })).toEqual({ ok: false, code: "SALARY_CURRENCY_UNSUPPORTED" });
  });

  it("no currency and no country gives USD", () => {
    expect(chooseSalary(profile, { currency: null })).toMatchObject({ currency: "USD" });
  });
});

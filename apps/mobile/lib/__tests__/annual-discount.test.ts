import { annualDiscount } from "../monetization";

const price = (amount: number, currency = "TRY") => ({ amount, currency });
test("discount uses actual store amounts in the same currency", () => {
  expect(annualDiscount(price(99), price(999))).toBe(16);
  expect(annualDiscount(price(5, "USD"), price(45, "USD"))).toBe(25);
  expect(annualDiscount(price(99), price(45, "USD"))).toBe(0);
});
test("do not advertise missing, invalid or non-discounted prices", () => {
  expect(annualDiscount(null, price(999))).toBe(0);
  expect(annualDiscount(price(99), null)).toBe(0);
  for (const n of [0, -1, NaN, Infinity, 1200]) expect(annualDiscount(price(99), price(n))).toBe(0);
});

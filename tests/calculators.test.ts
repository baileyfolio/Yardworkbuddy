import { describe, expect, it } from "vitest";
import {
  GRAVEL_MATERIALS,
  MIX_RECIPES,
  bagsNeeded,
  calcGravel,
  calcMulch,
  calcRaisedBed,
  calcSod,
  calcTopsoil,
  normalizeCustomMix,
  volumeCuFt,
} from "../src/lib/calculators";

describe("volume helpers", () => {
  it("computes cubic feet from area and depth", () => {
    expect(volumeCuFt(108, 3)).toBe(27);
  });
  it("rounds bags up", () => {
    expect(bagsNeeded(27, 2)).toBe(14);
    expect(bagsNeeded(28, 2)).toBe(14);
    expect(bagsNeeded(4, 2)).toBe(2);
    expect(bagsNeeded(0, 2)).toBe(0);
    expect(bagsNeeded(10, 0)).toBe(0);
  });
});

describe("1. mulch", () => {
  it("computes bulk yards and 2 cu ft bags for 1,000 sq ft at 3 in", () => {
    const r = calcMulch({ beds: [{ name: "Bed", sqft: 1000 }], depthIn: 3, bagCuFt: 2 });
    expect(r.cuFt).toBeCloseTo(250, 6);
    expect(r.cuYd).toBeCloseTo(250 / 27, 6);
    expect(r.bags).toBe(125);
  });

  it("uses 3 cu ft bags", () => {
    const r = calcMulch({ beds: [{ name: "Bed", sqft: 1080 }], depthIn: 3, bagCuFt: 3 });
    expect(r.cuFt).toBeCloseTo(270, 6);
    expect(r.cuYd).toBeCloseTo(10, 6);
    expect(r.bags).toBe(90);
  });

  it("gives a per-bed breakdown and totals across beds", () => {
    const r = calcMulch({
      beds: [
        { name: "Front", sqft: 200 },
        { name: "Side", sqft: 100 },
      ],
      depthIn: 2,
      bagCuFt: 2,
    });
    expect(r.totalSqFt).toBe(300);
    expect(r.beds).toHaveLength(2);
    expect(r.beds[0]!.cuFt).toBeCloseTo(200 * 2 / 12, 6);
    expect(r.beds[1]!.bags).toBe(Math.ceil((100 * 2) / 12 / 2));
    expect(r.cuFt).toBeCloseTo(50, 6);
  });

  it("returns zeros for zero area or depth", () => {
    expect(calcMulch({ beds: [], depthIn: 3, bagCuFt: 2 }).cuYd).toBe(0);
    const r = calcMulch({ beds: [{ name: "x", sqft: 500 }], depthIn: 0, bagCuFt: 2 });
    expect(r.bags).toBe(0);
    expect(r.cuYd).toBe(0);
  });

  it("ignores negative inputs", () => {
    const r = calcMulch({ beds: [{ name: "x", sqft: -50 }], depthIn: 3, bagCuFt: 2 });
    expect(r.totalSqFt).toBe(0);
  });

  it("estimates bulk vs bagged cost", () => {
    const r = calcMulch({ beds: [{ name: "x", sqft: 1080 }], depthIn: 3, bagCuFt: 2, bulkPricePerCuYd: 40, bagPrice: 4 });
    expect(r.cuYd).toBeCloseTo(10, 6);
    expect(r.bulkCost).toBeCloseTo(400, 6);
    expect(r.bags).toBe(135);
    expect(r.baggedCost).toBe(540);
  });
});

describe("2. gravel", () => {
  it("has the spec material densities", () => {
    expect(GRAVEL_MATERIALS.map((m) => [m.id, m.tonsPerCuYd])).toEqual([
      ["pea", 1.4],
      ["57", 1.35],
      ["river", 1.45],
      ["dg", 1.5],
    ]);
  });

  it("computes tons, cubic yards, and loads", () => {
    // 540 sq ft at 6 in = 270 cu ft = 10 cu yd; pea gravel 1.4 t/yd³ = 14 tons
    const r = calcGravel({ areaSqFt: 540, depthIn: 6, tonsPerCuYd: 1.4 });
    expect(r.cuYd).toBeCloseTo(10, 6);
    expect(r.tons).toBeCloseTo(14, 6);
    expect(r.pickupLoads).toBe(5);
    expect(r.dumpTruckLoads).toBe(1);
  });

  it("rounds loads up", () => {
    const r = calcGravel({ areaSqFt: 100, depthIn: 2, tonsPerCuYd: 1.35 });
    // 100 * 2/12 = 16.667 cu ft = 0.617 cu yd
    expect(r.cuYd).toBeCloseTo(16.6667 / 27, 4);
    expect(r.pickupLoads).toBe(1);
    expect(r.dumpTruckLoads).toBe(1);
  });

  it("returns zeros for zero area", () => {
    const r = calcGravel({ areaSqFt: 0, depthIn: 3, tonsPerCuYd: 1.4 });
    expect(r).toMatchObject({ cuYd: 0, tons: 0, pickupLoads: 0, dumpTruckLoads: 0 });
  });

  it("computes cost per ton", () => {
    const r = calcGravel({ areaSqFt: 540, depthIn: 6, tonsPerCuYd: 1.5, pricePerTon: 50 });
    expect(r.cost).toBeCloseTo(750, 6);
  });
});

describe("3. topsoil & fill", () => {
  it("applies the 15% topsoil settling allowance", () => {
    // 810 sq ft at 4 in = 270 cu ft = 10 cu yd; +15% = 11.5 cu yd
    const r = calcTopsoil({ areaSqFt: 810, depthIn: 4, allowancePct: 15 });
    expect(r.baseCuYd).toBeCloseTo(10, 6);
    expect(r.adjustedCuYd).toBeCloseTo(11.5, 6);
    // 310.5 cu ft / 0.75 = 414 bags
    expect(r.bags).toBe(414);
  });

  it("applies the 20% fill dirt allowance", () => {
    const r = calcTopsoil({ areaSqFt: 810, depthIn: 4, allowancePct: 20 });
    expect(r.adjustedCuYd).toBeCloseTo(12, 6);
  });

  it("supports a custom allowance of 0", () => {
    const r = calcTopsoil({ areaSqFt: 810, depthIn: 4, allowancePct: 0 });
    expect(r.adjustedCuYd).toBeCloseTo(10, 6);
    expect(r.bags).toBe(360);
  });

  it("caps allowance at 100% and handles zero area", () => {
    expect(calcTopsoil({ areaSqFt: 270, depthIn: 12, allowancePct: 500 }).adjustedCuYd).toBeCloseTo(20, 6);
    const z = calcTopsoil({ areaSqFt: 0, depthIn: 4, allowancePct: 15 });
    expect(z.adjustedCuYd).toBe(0);
    expect(z.bags).toBe(0);
  });

  it("compares bulk and bagged cost", () => {
    const r = calcTopsoil({ areaSqFt: 810, depthIn: 4, allowancePct: 0, bulkPricePerCuYd: 35, bagPrice: 3 });
    expect(r.bulkCost).toBeCloseTo(350, 6);
    expect(r.baggedCost).toBe(1080);
  });
});

describe("4. sod", () => {
  it("adds default 10% waste and computes pallets and rolls", () => {
    const r = calcSod({ areaSqFt: 1000, wastePct: 10, palletSqFt: 450 });
    expect(r.sqFtWithWaste).toBeCloseTo(1100, 6);
    expect(r.palletsExact).toBeCloseTo(1100 / 450, 6);
    expect(r.pallets).toBe(3);
    expect(r.rolls).toBe(110);
  });

  it("supports 500 sq ft pallets", () => {
    const r = calcSod({ areaSqFt: 1000, wastePct: 10, palletSqFt: 500 });
    expect(r.pallets).toBe(3);
    expect(calcSod({ areaSqFt: 900, wastePct: 10, palletSqFt: 500 }).pallets).toBe(2);
  });

  it("does not round up an exact pallet", () => {
    const r = calcSod({ areaSqFt: 900, wastePct: 0, palletSqFt: 450 });
    expect(r.pallets).toBe(2);
    expect(r.rolls).toBe(90);
  });

  it("clamps waste to 5–? range bounds and handles zero", () => {
    expect(calcSod({ areaSqFt: 100, wastePct: -5, palletSqFt: 450 }).sqFtWithWaste).toBe(100);
    const z = calcSod({ areaSqFt: 0, wastePct: 10, palletSqFt: 450 });
    expect(z.pallets).toBe(0);
    expect(z.rolls).toBe(0);
  });
});

describe("5. raised bed", () => {
  it("computes a 4 × 8 ft bed, 12 in deep", () => {
    const r = calcRaisedBed([{ name: "Bed 1", sqft: 32, heightIn: 12 }], MIX_RECIPES.thirds);
    expect(r.totalCuFt).toBeCloseTo(32, 6);
    expect(r.totalCuYd).toBeCloseTo(32 / 27, 6);
  });

  it("splits the thirds recipe evenly", () => {
    const r = calcRaisedBed([{ name: "Bed 1", sqft: 81, heightIn: 12 }], MIX_RECIPES.thirds);
    expect(r.totalCuFt).toBeCloseTo(81, 6);
    expect(r.ingredients.map((i) => i.name)).toEqual(["Compost", "Peat / Coir", "Vermiculite"]);
    for (const i of r.ingredients) {
      expect(i.cuFt).toBeCloseTo(27, 6);
      expect(i.cuYd).toBeCloseTo(1, 6);
      expect(i.bags).toBe(18); // 27 / 1.5
    }
  });

  it("splits the 60/40 recipe", () => {
    const r = calcRaisedBed([{ name: "Bed", sqft: 100, heightIn: 12 }], MIX_RECIPES.sixtyforty);
    expect(r.ingredients[0]!.name).toBe("Topsoil");
    expect(r.ingredients[0]!.cuFt).toBeCloseTo(60, 6);
    expect(r.ingredients[1]!.cuFt).toBeCloseTo(40, 6);
  });

  it("normalizes a custom mix that does not total 100%", () => {
    const mix = normalizeCustomMix([
      { name: "Compost", pct: 2 },
      { name: "Topsoil", pct: 2 },
    ]);
    expect(mix[0]!.fraction).toBeCloseTo(0.5, 9);
    const r = calcRaisedBed([{ name: "Bed", sqft: 54, heightIn: 12 }], mix);
    expect(r.ingredients[0]!.cuFt).toBeCloseTo(27, 6);
  });

  it("sums multiple beds with different heights", () => {
    const r = calcRaisedBed(
      [
        { name: "A", sqft: 32, heightIn: 12 },
        { name: "B", sqft: 32, heightIn: 18 },
      ],
      MIX_RECIPES.sixtyforty,
    );
    expect(r.totalCuFt).toBeCloseTo(32 + 48, 6);
    expect(r.beds[1]!.cuFt).toBeCloseTo(48, 6);
  });

  it("returns zeros with no beds", () => {
    const r = calcRaisedBed([], MIX_RECIPES.thirds);
    expect(r.totalCuYd).toBe(0);
    expect(r.ingredients.every((i) => i.bags === 0)).toBe(true);
  });
});

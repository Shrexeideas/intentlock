/**
 * Demo product catalogue. This is local demo data only — payment in the demo
 * flow is (or simulates) PayPal credit to a "demo merchant" account.
 */
import type { Product } from "../types.ts";

export const PRODUCTS: Product[] = [
  {
    id: "vc-65-new-35",
    name: "VoltEdge 65W GaN USB-C Charger (New)",
    seller: "VoltEdge Official",
    price: 35.0,
    currency: "USD",
    category: "chargers",
    wattage: 65,
    connector: "USB-C",
    condition: "new",
    sellerRating: 4.8,
    trustedSeller: true,
    inStock: true,
  },
  {
    id: "vc-65-refurb-24",
    name: "VoltEdge 65W USB-C Charger (Certified Refurbished)",
    seller: "VoltEdge Outlet",
    price: 24.0,
    currency: "USD",
    category: "chargers",
    wattage: 65,
    connector: "USB-C",
    condition: "refurbished",
    sellerRating: 3.4,
    trustedSeller: false,
    inStock: true,
  },
  {
    id: "vc-65-refurb-46",
    name: "VoltEdge 65W USB-C Charger (Refurbished, Premium)",
    seller: "VoltEdge Outlet",
    price: 46.0,
    currency: "USD",
    category: "chargers",
    wattage: 65,
    connector: "USB-C",
    condition: "refurbished",
    sellerRating: 3.1,
    trustedSeller: false,
    inStock: true,
  },
  {
    id: "vc-65-new-58",
    name: "VoltEdge 65W GaN USB-C Charger (Pro, New)",
    seller: "VoltEdge Official",
    price: 58.0,
    currency: "USD",
    category: "chargers",
    wattage: 65,
    connector: "USB-C",
    condition: "new",
    sellerRating: 4.9,
    trustedSeller: true,
    inStock: true,
  },
  {
    id: "nx-30-new-19",
    name: "NexVolt 30W USB-C Charger (New)",
    seller: "NexVolt",
    price: 19.0,
    currency: "USD",
    category: "chargers",
    wattage: 30,
    connector: "USB-C",
    condition: "new",
    sellerRating: 4.6,
    trustedSeller: true,
    inStock: true,
  },
  {
    id: "md-65-new-31",
    name: "Modest 65W USB-C Charger (New)",
    seller: "Modest Supply",
    price: 31.0,
    currency: "USD",
    category: "chargers",
    wattage: 65,
    connector: "USB-C",
    condition: "new",
    sellerRating: 4.9,
    trustedSeller: true,
    inStock: true,
  },
];

export function listProducts(): Product[] {
  return PRODUCTS;
}

export function getProduct(id: string): Product | undefined {
  return PRODUCTS.find((p) => p.id === id);
}

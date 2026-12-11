import { Router } from "express";
import { listProducts, getProduct } from "../catalog/products.ts";

export const catalogRouter = Router();

/** GET /api/products — full demo catalogue. */
catalogRouter.get("/products", (_req, res) => {
  res.json({ ok: true, products: listProducts() });
});

/** GET /api/products/:id — one product or 404. */
catalogRouter.get("/products/:id", (req, res) => {
  const product = getProduct(req.params.id);
  if (!product) {
    res.status(404).json({ ok: false, error: "product_not_found" });
    return;
  }
  res.json({ ok: true, product });
});

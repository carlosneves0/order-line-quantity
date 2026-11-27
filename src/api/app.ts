import express from "express";
import type { ErrorCode, Order } from "./types";
import { createStore } from "./store";

export function createApp(store: Map<string, Order> = createStore()) {
  const app = express();
  app.use(express.json());

  app.get("/orders/:orderId", (req, res) => {
    const order = store.get(req.params.orderId);
    if (!order) {
      res.status(404).json({ error: "NOT_FOUND" });
      return;
    }
    res.json(order);
  });

  app.patch("/orders/:orderId/lines/:lineId", (req, res) => {
    const reject = (status: number, error: ErrorCode) => {
      res.status(status).json({ error });
    };

    // The order of these checks is defined in SPEC.md.
    const order = store.get(req.params.orderId);
    const line = order?.lines.find((l) => l.id === req.params.lineId);
    if (!order || !line) return reject(404, "NOT_FOUND");
    
    if (order.status !== "draft") return reject(409, "ORDER_NOT_EDITABLE");

    if (!isValidQuantity(req.body?.quantity)) return reject(422, "INVALID_QUANTITY");
    
    const quantity = (req.body as { quantity: number }).quantity
    if (quantity % line.packSize !== 0) return reject(422, "NOT_PACK_MULTIPLE");

    line.quantity = quantity;
    order.totalCents = order.lines.reduce((sum, l) => sum + l.quantity * l.unitPriceCents, 0);
    res.json(order);
  });

  return app;
}

function isValidQuantity(x: unknown): boolean {
  return typeof x === "number" && Number.isInteger(x) && x >= 1 && x <= 999
}